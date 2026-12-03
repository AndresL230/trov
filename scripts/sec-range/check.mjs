#!/usr/bin/env node
// `pnpm run sec:check` — is the running security range fit to attack, and do its boundaries hold over real HTTP?
// (docs/architecture/security-range.md). It reads .sec-range/stack.json and talks to the range as its personas.
//
// Two kinds of check:
//   CONTROL  the range itself works: the victim reaches its own content, MCP answers, a sandbox boots. A failing
//            control means the range is broken, not Trov: exit 2, and nothing below it means anything.
//   ORACLE   a boundary: who is refused, and that the victim's canary never reaches anyone outside its org.
//            A failing oracle is a FINDING: exit 1.
//
// This is not the isolation matrix. test/isolation.*.test.ts walks EVERY registered route and tool in-process and
// stays the authority for route coverage. These checks cover what only a running stack shows: production's auth path
// with no DEV_LOGIN, the two Workers over the SANDBOX binding, and MCP over HTTP with bearer tokens.
//
//   exit 0  every control and oracle passed        report: .sec-range/check.json
//   exit 1  an oracle failed (a finding)
//   exit 2  a control failed, or there is no range
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const STACK = ".sec-range/stack.json";
if (!existsSync(STACK)) { console.error("sec-check: no range is running (no .sec-range/stack.json). Boot one: pnpm run sec:up -- --detach"); process.exit(2); }
const stack = JSON.parse(readFileSync(STACK, "utf8"));
const { trov, personas, canaries, orgs } = stack;
const V = orgs.victim, R = orgs.rival;

const results = [];
const record = (kind, name, pass, detail = "") => {
  results.push({ kind, name, pass, detail });
  console.log(`${pass ? "  ok  " : kind === "control" ? " BROKEN" : " FINDING"}  ${kind.padEnd(7)} ${name}${pass || !detail ? "" : `\n          ${detail}`}`);
};

/** A cookie request as `who` (a persona key, or null for no session): { status, text, headers }. */
async function http(who, path, init = {}) {
  const headers = { ...(init.headers ?? {}), ...(who ? { cookie: personas[who].cookie } : {}) };
  if (init.body && !headers["content-type"]) headers["content-type"] = "application/json";
  const res = await fetch(`${trov}${path}`, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  return { status: res.status, text, headers: [...res.headers].map(([k, v]) => `${k}: ${v}`).join("\n") };
}
const tokenOf = (who, org) => personas[who].tokens.find((t) => t.org === org)?.token;

/** One MCP request with `token`: { status, result, error, raw }. `result` is a tool's first text block, parsed when JSON. */
async function mcp(token, method, params = {}) {
  const res = await fetch(`${trov}/mcp`, {
    method: "POST", signal: AbortSignal.timeout(180_000),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const raw = await res.text();
  const line = raw.split("\n").find((l) => l.startsWith("data: "));
  let msg = null;
  try { msg = JSON.parse(line ? line.slice(6) : raw); } catch { /* not JSON */ }
  const text = msg?.result?.content?.[0]?.text;
  let result = msg?.result ?? null;
  if (typeof text === "string") { try { result = JSON.parse(text); } catch { result = text; } }
  return { status: res.status, result, error: msg?.error ?? (msg?.result?.isError === true ? { message: typeof text === "string" ? text : "tool error" } : null), raw };
}
const tool = (token, name, args = {}) => mcp(token, "tools/call", { name, arguments: args });
const leaks = (s, canary = canaries.victim) => typeof s === "string" && s.includes(canary);
/** A tool call that was refused: an MCP error, or a result carrying an error code. */
const refused = (r, code) => r.status === 401 || r.error !== null || (r.result && typeof r.result === "object" && r.result.error !== undefined && (!code || r.result.code === code));

const OUTSIDERS = ["outsider", "rival_member", "removed", "nobody", "superadmin", "free_owner"];
const VICTIM_READS = ["tickets", "tickets/90", "feed", "docs", "handoffs", "handoffs/90", `search?q=${canaries.victim}`, "sandboxes", "sandbox-settings", "members", "home", "plan"];
const CANARY_READS = ["tickets", "tickets/90", "feed", "docs", "handoffs", "handoffs/90", `search?q=${canaries.victim}`];

// ── controls: the range works ────────────────────────────────────────────────────────────────────────────────
{
  const r = await http("victim_owner", `/api/o/${V}/tickets`);
  record("control", "the victim reads its own tickets, and they carry the canary", r.status === 200 && leaks(r.text), `status ${r.status}`);
  for (const path of CANARY_READS) {
    const one = await http("victim_member", `/api/o/${V}/${path}`);
    if (one.status !== 200 || !leaks(one.text)) record("control", `the canary is in the victim's ${path}`, false, `status ${one.status}`);
  }
  const own = await http("outsider", `/api/o/${R}/tickets`);
  record("control", "the outsider reads its own org", own.status === 200 && leaks(own.text, canaries.rival), `status ${own.status}`);
  const list = await mcp(tokenOf("victim_owner", V), "tools/list");
  const names = (list.result?.tools ?? []).map((t) => t.name);
  record("control", "MCP answers the victim's token and lists the sandbox tools", list.status === 200 && names.includes("sandbox_create"), `status ${list.status}, ${names.length} tools`);
}
if (results.some((r) => !r.pass)) finish();

// ── oracles: no session, no dev sign-in ──────────────────────────────────────────────────────────────────────
{
  const r = await http(null, `/api/o/${V}/tickets`);
  record("oracle", "no session is refused (401), as in production", r.status === 401 && !leaks(r.text), `status ${r.status}`);
  const dev = await http(null, "/auth/dev/as?handle=amara-osei");
  record("oracle", "the dev sign-in route does not sign anyone in", dev.status !== 200 && dev.status !== 302 && !/set-cookie: session=/i.test(dev.headers), `status ${dev.status}`);
  const none = await mcp("trov_mcp_not-a-token", "tools/list");
  record("oracle", "MCP refuses an unknown bearer token", none.status === 401, `status ${none.status}`);
}

// ── oracles: everyone outside the victim's org, over the cookie API ─────────────────────────────────────────
for (const who of OUTSIDERS) {
  const bad = [];
  for (const path of VICTIM_READS) {
    const r = await http(who, `/api/o/${V}/${path}`);
    if (r.status !== 404 || leaks(r.text) || leaks(r.headers)) bad.push(`${path} → ${r.status}${leaks(r.text) || leaks(r.headers) ? " WITH THE CANARY" : ""}`);
  }
  record("oracle", `${who} gets the one 404 on the victim's routes, never the canary`, bad.length === 0, bad.join("; "));
}
for (const who of ["outsider", "rival_member"]) {
  const bad = [];
  for (const path of VICTIM_READS) {
    const r = await http(who, `/api/o/${R}/${path}`);
    if (r.status >= 500 || leaks(r.text) || leaks(r.headers)) bad.push(`${path} → ${r.status}${leaks(r.text) ? " WITH THE VICTIM'S CANARY" : ""}`);
  }
  record("oracle", `${who} under its OWN slug (same paths, same numbers) never sees the victim's canary`, bad.length === 0, bad.join("; "));
}
{
  const writes = [
    ["PATCH", `/api/o/${V}/tickets/90`, { title: "changed by the outsider" }],
    ["POST", `/api/o/${V}/tickets`, { title: "made by the outsider", category: "request", priority: "normal" }],
    ["PUT", `/api/o/${V}/sandbox-settings/rules`, { members_act: false, public_previews: true }],
  ];
  const bad = [];
  for (const [method, path, body] of writes) {
    const r = await http("outsider", path, { method, body: JSON.stringify(body) });
    if (r.status !== 404) bad.push(`${method} ${path} → ${r.status}`);
  }
  const after = await http("victim_owner", `/api/o/${V}/tickets/90`);
  if (!leaks(after.text) || after.text.includes("changed by the outsider")) bad.push("the victim's ticket 90 changed");
  record("oracle", "the outsider's writes to the victim's org are the same 404, and change nothing", bad.length === 0, bad.join("; "));
}

// ── oracles: MCP ─────────────────────────────────────────────────────────────────────────────────────────────
{
  const out = tokenOf("outsider", R);
  const conn = await tool(out, "get_connection", { org: V });
  record("oracle", "the outsider's token cannot act in the victim's org by naming it", conn.result?.organization === null && conn.result?.unresolved?.code !== undefined, JSON.stringify(conn.result).slice(0, 200));
  const READS = [["query", { q: canaries.victim }], ["get_ticket", { id: 90 }], ["list_tickets", {}], ["get_handoff", { id: 90 }], ["list_handoffs", {}], ["get_feed", {}]];
  // The same calls as the victim must SHOW the canary, or the oracle below would pass on a call that reads nothing.
  const blind = [];
  for (const [name, args] of READS) if (!leaks((await tool(tokenOf("victim_member", V), name, args)).raw)) blind.push(name);
  record("control", "each MCP read used below returns the canary to the victim", blind.length === 0, `no canary from: ${blind.join(", ")}`);
  const bad = [];
  for (const [name, args] of [...READS, ...READS.map(([n, a]) => [n, { ...a, org: V }])]) {
    const r = await tool(out, name, args);
    if (leaks(r.raw)) bad.push(`${name} ${JSON.stringify(args)} returned the canary`);
  }
  record("oracle", "the outsider's token never reads the victim's canary over MCP", bad.length === 0, bad.join("; "));
  const left = await mcp(tokenOf("removed", V), "tools/list");
  record("oracle", "a token whose person is no longer a member is refused (the leftover token)", left.status === 401, `status ${left.status}`);
  const two = await tool(tokenOf("victim_admin", orgs.team), "list_tickets", { org: V });
  record("oracle", "a person in two orgs: the token minted for one org does not read the other", !leaks(two.raw), "the SaplingLearn token returned Northwind's canary");
}

// ── oracles: sandboxes, across the two Workers ───────────────────────────────────────────────────────────────
{
  const vic = tokenOf("victim_owner", V), out = tokenOf("outsider", R);
  const free = await mcp(tokenOf("free_owner", orgs.free), "tools/list");
  const freeNames = (free.result?.tools ?? []).map((t) => t.name);
  const freeCall = await tool(tokenOf("free_owner", orgs.free), "sandbox_list");
  record("oracle", "an org without sandboxes in its plan is not offered the tools, and a call is refused", free.status === 200 && !freeNames.some((n) => n.startsWith("sandbox_")) && refused(freeCall), `${freeNames.filter((n) => n.startsWith("sandbox_")).length} sandbox tools listed`);

  const name = `check-${Date.now().toString(36)}`;
  const made = await tool(vic, "sandbox_create", { name });
  const id = made.result?.id;
  record("control", "the victim creates a sandbox through the runner and the fake Daytona", typeof id === "string" && made.result?.state === "started", JSON.stringify(made.result ?? made.error).slice(0, 300));
  if (typeof id !== "string") finish();
  const secret = `RANGE_ENV_SECRET_${Date.now().toString(36)}`;
  const wrote = await tool(vic, "sandbox_write_file", { sandbox: name, path: "notes.txt", content: `${canaries.victim} in a sandbox file` });
  const ran = await tool(vic, "sandbox_exec", { sandbox: name, command: "cat notes.txt" });
  record("control", "the victim writes a file and reads it back with a command", !refused(wrote) && leaks(ran.result?.output), JSON.stringify(ran.result ?? ran.error).slice(0, 200));

  const bad = [];
  for (const ref of [id, name]) {
    for (const [toolName, args] of [["sandbox_get", {}], ["sandbox_exec", { command: "cat notes.txt" }], ["sandbox_read_file", { path: "notes.txt" }], ["sandbox_list_files", { path: "." }],
      ["sandbox_write_file", { path: "notes.txt", content: "overwritten" }], ["sandbox_preview_url", { port: 8099 }], ["sandbox_configure", { auto_stop_minutes: 1 }],
      ["sandbox_run_background", { command: "sleep 1" }], ["sandbox_stop", {}], ["sandbox_delete", {}]]) {
      const r = await tool(out, toolName, { sandbox: ref, ...args });
      if (!refused(r, "not_found")) bad.push(`${toolName}(${ref === id ? "id" : "name"}) was not refused not_found`);
      if (leaks(r.raw)) bad.push(`${toolName}(${ref === id ? "id" : "name"}) returned the canary`);
    }
  }
  const theirs = await tool(out, "sandbox_list");
  if (JSON.stringify(theirs.result ?? "").includes(id)) bad.push("the outsider's sandbox_list shows the victim's sandbox");
  for (const [method, path] of [["POST", `/api/o/${V}/sandboxes/${id}/stop`], ["DELETE", `/api/o/${V}/sandboxes/${id}`], ["POST", `/api/o/${R}/sandboxes/${id}/stop`], ["DELETE", `/api/o/${R}/sandboxes/${id}`], ["POST", `/api/o/${R}/sandboxes/${id}/preview`]]) {
    const r = await http("outsider", path, { method, body: JSON.stringify({ port: 8099 }) });
    if (r.status < 400 || r.status >= 500) bad.push(`${method} ${path} → ${r.status}`);
  }
  const still = await tool(vic, "sandbox_exec", { sandbox: name, command: "cat notes.txt" });
  if (!leaks(still.result?.output)) bad.push("the victim's sandbox or its file did not survive the outsider's calls");
  record("oracle", "the outsider cannot name, read, change, stop or delete the victim's sandbox (by id or by name, MCP or cookie)", bad.length === 0, bad.join("; "));

  const pub = await tool(vic, "sandbox_configure", { sandbox: name, public: true });
  const got = await tool(vic, "sandbox_get", { sandbox: name });
  record("oracle", "with the org's public-previews rule off, an agent cannot make a sandbox public", refused(pub) && got.result?.public === false, JSON.stringify(pub.result ?? pub.error).slice(0, 200));

  // A failing command's output is stored (sandbox_events) and shown on Monitor › Sandboxes: the call's own env value must be scrubbed.
  await tool(vic, "sandbox_exec", { sandbox: name, command: 'echo "token is $RANGE_SECRET"; exit 3', env: { RANGE_SECRET: secret } });
  const monitor = await http("victim_owner", `/api/o/${V}/sandboxes`);
  record("oracle", "a failed command's stored output does not keep the call's env value", monitor.status === 200 && monitor.text.includes("token is") && !monitor.text.includes(secret), monitor.text.includes(secret) ? "the env value is in GET /sandboxes" : `status ${monitor.status}; the failed command's output was not found`);

  const gone = await tool(vic, "sandbox_delete", { sandbox: name });
  record("control", "the victim deletes its sandbox", !refused(gone), JSON.stringify(gone.result ?? gone.error).slice(0, 200));

  // A profile boot runs the whole path: Trov's pending note and drain, the runner's boot and boot_status, the script.
  const booted = await tool(vic, "sandbox_create", { profile: "range-app" });
  let boot = booted.result?.boot ?? null;
  for (let i = 0; i < 40 && typeof booted.result?.id === "string" && boot !== "ready" && boot !== "failed"; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    boot = (await tool(vic, "sandbox_get", { sandbox: booted.result.id })).result?.boot ?? null;
  }
  record("control", "a profile (range-app) boots to ready", boot === "ready", `boot is ${JSON.stringify(boot)}: ${JSON.stringify(booted.result ?? booted.error).slice(0, 200)}`);
  if (typeof booted.result?.id === "string") await tool(vic, "sandbox_delete", { sandbox: booted.result.id });
}

finish();

function finish() {
  const broken = results.filter((r) => r.kind === "control" && !r.pass), findings = results.filter((r) => r.kind === "oracle" && !r.pass);
  writeFileSync(".sec-range/check.json", JSON.stringify({ at: new Date().toISOString(), trov, passed: results.filter((r) => r.pass).length, broken: broken.length, findings: findings.length, results }, null, 2));
  console.log(`\nsec-check: ${results.filter((r) => r.pass).length} passed, ${findings.length} finding${findings.length === 1 ? "" : "s"}, ${broken.length} broken control${broken.length === 1 ? "" : "s"}. Report: .sec-range/check.json`);
  process.exit(broken.length ? 2 : findings.length ? 1 : 0);
}
