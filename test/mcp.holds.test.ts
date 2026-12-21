// Resource holds over MCP (0095_resource_holds; src/mcp.ts; docs/architecture/handoffs-prompts.md › Resource holds):
// the three org tools, the hold notices `link_inbox` now hands over, and the connection's `hold_check` — driven
// through the REAL Worker at POST /mcp with a pasted token and with OAuth grants, so what is under test is the
// registration, `resolveHoldSession` / `resolveHolderOrg` (src/data/bearer.ts) and the `hold_session` /
// `hold_person` filters (src/data/context.ts), not a re-implementation of them.
//
// The cast: `dana` — admin of Mossgrove (A), member of Acme (B) and of a third org (C); `bob` — member of A and B.
import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import worker from "../src/index";
import { app } from "../src/routes";
import type { Env } from "../src/env";
import { pkce } from "../src/auth/crypto";
import { registerClient } from "../src/auth/oauth";
import { removeMember } from "../src/orgs/repo";
import { acceptLink, joinLink, requestLink, sendLink, sendLinkNote } from "../src/tools/links";
import { setAgentHolds } from "../src/tools/holds";
import { cookieFor, seedPerson } from "./helpers/persons";
import { addOrgRepo } from "./helpers/org-config";
import { ORG_A, ORG_B, ensureMember, mintTokenFor, platformCtx, tenantCtx } from "./helpers/tenant";

const e = env as unknown as Env;
const ORG_C = "org_c";
const REDIRECT = "http://localhost:4444/callback";
const EMPTY_CHAT = "No new notes on Trov links for this session.";

const one = <T>(sql: string, ...p: unknown[]) => env.DB.prepare(sql).bind(...p).first<T>();
const rows = async <T>(sql: string, ...p: unknown[]) => (await env.DB.prepare(sql).bind(...p).all<T>()).results;

beforeEach(async () => {
  await env.DB.prepare(`INSERT OR IGNORE INTO orgs (id, slug, name, created_at, created_by) VALUES (?, 'third', 'Third', '2026-10-06T00:00:00.000Z', 'seed')`).bind(ORG_C).run();
  await env.DB.prepare(`INSERT OR IGNORE INTO org_counters (org_id, name, value) VALUES (?, 'link', 0)`).bind(ORG_C).run();
  await seedPerson("dana", { member: false });
  await seedPerson("bob", { member: false });
  await ensureMember("dana", "admin", ORG_A);
  await ensureMember("dana", "member", ORG_B);
  await ensureMember("dana", "member", ORG_C);
  await ensureMember("bob", "member", ORG_A);
  await ensureMember("bob", "member", ORG_B);
  await addOrgRepo("team/app", ORG_A);
  await addOrgRepo("dana/side", ORG_B);
});

// ── connections, as a client holds them ──────────────────────────────────────

const form = (o: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });
const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "";

/** An OAuth access token for `handle`, through the real consent page and token endpoint. */
async function connect(handle: string, fields: [string, string][]): Promise<string> {
  const c = await registerClient(platformCtx(), { client_name: "Claude Code", redirect_uris: [REDIRECT] }, Date.now());
  const { verifier, challenge } = await pkce();
  const qs = new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "st" });
  const cookie = await cookieFor(handle, { member: false });
  const body = new URLSearchParams(qs);
  body.set("csrf", csrfOf(await (await app.request(`/oauth/authorize?${qs}`, { headers: { cookie } }, env)).text()));
  body.set("decision", "allow");
  for (const [k, v] of fields) body.append(k, v);
  const r = await app.request("/oauth/authorize", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: body.toString() }, env);
  expect(r.status, await r.clone().text()).toBe(302);
  const code = new URL(r.headers.get("location")!).searchParams.get("code")!;
  const t = await app.request("/oauth/token", form({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: REDIRECT, client_id: c.client_id }), env);
  expect(t.status).toBe(200);
  return ((await t.json()) as { access_token: string }).access_token;
}
const followRepo = (handle: string) => connect(handle, [["mode", "repo"]]);
const manual = (handle: string, orgs: string[], current: string) => connect(handle, [["mode", "manual"], ...orgs.map((o): [string, string] => ["org", o]), ["current", current]]);
const pasted = async (handle: string, orgId: string) => (await mintTokenFor(handle, orgId)).raw;

interface Rpc { status: number; isError: boolean; text: string; json: Record<string, unknown> | null; result: Record<string, unknown> | null }
async function rpc(token: string, method: string, params: unknown): Promise<Rpc> {
  const exec = createExecutionContext();
  const res = await worker.fetch(new Request("https://trov.test/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }) as Parameters<typeof worker.fetch>[0], e, exec);
  const raw = await res.text();
  await waitOnExecutionContext(exec);
  const data = raw.split("\n").find((l) => l.startsWith("data: "));
  const result = data ? ((JSON.parse(data.slice(6)) as { result?: Record<string, unknown> }).result ?? null) : null;
  const text = ((result?.content as { text: string }[] | undefined) ?? []).map((c) => c.text).join("\n");
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* plain text */ }
  return { status: res.status, isError: result?.isError === true, text, json, result };
}
const call = (token: string, name: string, args: Record<string, unknown> = {}) => rpc(token, "tools/call", { name, arguments: args });
const inbox = (token: string, session: string, event?: string) => call(token, "link_inbox", event === undefined ? { session } : { session, event });


const ctxOf = (h: string, orgId: string) => tenantCtx(h, undefined, { orgId });
const hold = (token: string, args: Record<string, unknown>) => call(token, "hold_resource", args);
/** Make every live hold on `resource` in `orgId` already past its lease, as if ten minutes had gone by. */
const lapse = (orgId: string, resource: string) =>
  env.DB.prepare(`UPDATE resource_holds SET expires_at = '2026-01-01T00:00:00.000Z' WHERE org_id = ? AND resource = ? AND state = 'held'`).bind(orgId, resource).run();
const states = (orgId: string) => rows<{ resource: string; agent_session: string; state: string }>(
  `SELECT resource, agent_session, state FROM resource_holds WHERE org_id = ? ORDER BY created_at, rowid`, orgId);

describe("the hold tools over MCP: an agent takes, renews and releases by itself", () => {
  it("the four tools are listed; capacity and the switch have none", async () => {
    const names = ((await rpc(await pasted("dana", ORG_A), "tools/list", {})).result!.tools as { name: string }[]).map((t) => t.name);
    expect(names.filter((n) => /hold/.test(n)).sort()).toEqual(["hold_check", "hold_resource", "list_holds", "release_hold"]);
  });

  it("hold_resource as the bearer's person; a second session is told who holds it; list_holds; release_hold frees it", async () => {
    const token = await pasted("dana", ORG_A);
    const first = await hold(token, { resource: "MBP/heavy-job", session: "s1", note: "full test suite", minutes: 15 });
    expect(first.isError, first.text).toBe(false);
    expect(first.json).toMatchObject({ held: true, renewed: false, capacity: 1, hold: { scope: "personal", resource: "mbp/heavy-job", holder: "dana", mine: true, session: "s1", note: "full test suite" } });

    const second = await hold(token, { resource: "mbp/heavy-job", session: "s2" });
    expect(second.json).toMatchObject({ held: false, waiting: false, holders: [{ holder: "dana", session: "s1", note: "full test suite" }] });

    const listed = (await call(token, "list_holds")).json as { personal: { resource: string; holds: unknown[] }[]; shared: unknown[]; agents: boolean };
    expect(listed.agents).toBe(true);
    expect(listed.personal.map((r) => [r.resource, r.holds.length])).toEqual([["mbp/heavy-job", 1]]);
    expect(listed.shared).toEqual([]);

    expect((await call(token, "release_hold", { resource: "mbp/heavy-job", session: "s2" })).json).toMatchObject({ released: false });
    expect((await call(token, "release_hold", { resource: "mbp/heavy-job", session: "s1" })).json).toMatchObject({ released: true });
    expect((await hold(token, { resource: "mbp/heavy-job", session: "s2" })).json).toMatchObject({ held: true });
  });

  it("a shared hold is the organization's: another member is blocked and never sees the holder's session", async () => {
    await hold(await pasted("dana", ORG_A), { resource: "staging-db", scope: "shared", session: "d1", note: "migrating" });
    const bob = await pasted("bob", ORG_A);
    const r = await hold(bob, { resource: "staging-db", scope: "shared", session: "b1" });
    expect(r.json).toMatchObject({ held: false, holders: [{ holder: "dana", mine: false, session: null, note: "migrating" }] });
    // Quoted: a random hold id can contain the letters d1.
    expect(r.text).not.toContain('"d1"');
    // dana's own machine things are not bob's to see.
    await hold(await pasted("dana", ORG_A), { resource: "mbp/heavy-job", session: "d1" });
    expect(((await call(bob, "list_holds")).json as { personal: unknown[] }).personal).toEqual([]);
  });

  it("refuses a bad key and an Ask thread's session with `bad_request`, and writes nothing", async () => {
    const token = await pasted("dana", ORG_A);
    for (const args of [{ resource: "has space", session: "s1" }, { resource: "ok", session: "ask-thread-3" }, { resource: "ok", session: "s1", minutes: 600 }]) {
      const r = await hold(token, args);
      expect(r.isError, r.text).toBe(true);
      expect(r.json).toMatchObject({ code: "bad_request" });
    }
    expect(await states(ORG_A)).toEqual([]);
  });

  it("the organization's switch off: hold_resource is `forbidden`, list_holds says so, release_hold still works", async () => {
    const token = await pasted("dana", ORG_A);
    await hold(token, { resource: "mbp/heavy-job", session: "s1" });
    await setAgentHolds(await tenantCtx("dana", "admin"), false);
    const r = await hold(token, { resource: "mbp/db:dev", session: "s1" });
    expect(r.isError).toBe(true);
    expect(r.json).toMatchObject({ code: "forbidden" });
    expect((await call(token, "list_holds")).json).toMatchObject({ agents: false });
    expect((await call(token, "release_hold", { resource: "mbp/heavy-job", session: "s1" })).json).toMatchObject({ released: true });
  });

  it("repo mode: the hold lands in the organization that has the repository, which is noted on it", async () => {
    const token = await followRepo("dana");
    expect((await hold(token, { resource: "mbp/heavy-job", session: "s1", repo: "dana/side" })).json).toMatchObject({ held: true, hold: { repo: "dana/side" } });
    expect(await states(ORG_B)).toEqual([{ resource: "mbp/heavy-job", agent_session: "s1", state: "held" }]);
    expect(await states(ORG_A)).toEqual([]);
    const none = await hold(token, { resource: "mbp/heavy-job", session: "s1" });
    expect(none.isError).toBe(true); // no `repo`: nothing is read or written
  });
});

describe("link_inbox also hands a session its hold notices", () => {
  it("a waiting session with no link hears once that the resource has room — repo mode, no `repo` needed", async () => {
    const token = await followRepo("dana");
    await hold(token, { resource: "mbp/heavy-job", session: "s1", repo: "team/app" });
    expect((await hold(token, { resource: "mbp/heavy-job", session: "s2", wait: true, repo: "team/app" })).json).toMatchObject({ held: false, waiting: true });
    expect((await inbox(token, "s2")).text).toBe(EMPTY_CHAT);
    await call(token, "release_hold", { resource: "mbp/heavy-job", session: "s1", repo: "team/app" });
    const got = await inbox(token, "s2");
    expect(got.isError).toBe(false);
    expect(got.text).toBe("Trov hold: `mbp/heavy-job` has room now. This session waited for it; nothing is reserved, so the first session to call hold_resource gets it.");
    expect((await inbox(token, "s2")).text).toBe(EMPTY_CHAT);
    expect((await inbox(token, "s1")).text).toBe(EMPTY_CHAT);
  });

  it("with `event` (the hook): hook JSON carrying the notice, or empty text; a lease that ran out is told once", async () => {
    const token = await pasted("dana", ORG_A);
    await hold(token, { resource: "mbp/heavy-job", session: "s1" });
    expect((await inbox(token, "s1", "UserPromptSubmit")).text).toBe("");
    await lapse(ORG_A, "mbp/heavy-job");
    const got = await inbox(token, "s1", "Stop");
    const out = JSON.parse(got.text) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
    expect(out.hookSpecificOutput.hookEventName).toBe("Stop");
    expect(out.hookSpecificOutput.additionalContext).toMatch(/^Trov hold: this session's hold on `mbp\/heavy-job` ran out at .+ and no longer keeps other sessions off it\./);
    expect((await inbox(token, "s1", "Stop")).text).toBe("");
    expect(await states(ORG_A)).toEqual([{ resource: "mbp/heavy-job", agent_session: "s1", state: "expired" }]);
  });

  it("a link note and a hold notice for the same session arrive in one read, the note first", async () => {
    const token = await followRepo("dana");
    const { id } = await requestLink(await ctxOf("dana", ORG_A), "dana", { target: { person: "bob" }, reason: "touching auth", session: "s2" }, { via: "mcp", origin: "https://trov.test" });
    await sendLink(await ctxOf("dana", ORG_A), "dana", id);
    await acceptLink(await ctxOf("bob", ORG_A), "bob", id);
    await joinLink(await ctxOf("bob", ORG_A), "bob", { id, session: "bob-a" }, "mcp");
    await sendLinkNote(await ctxOf("bob", ORG_A), platformCtx(), "bob", { id, session: "bob-a", body: "renaming authSession" }, "mcp");
    await hold(token, { resource: "mbp/heavy-job", session: "s2", repo: "team/app" });
    await lapse(ORG_A, "mbp/heavy-job");
    const text = (await inbox(token, "s2")).text;
    expect(text).toMatch(/^Trov link #\d+ with @bob/);
    expect(text).toContain("renaming authSession");
    expect(text.split("\n\n").at(-1)).toMatch(/^Trov hold: this session's hold on `mbp\/heavy-job` ran out/);
  });

  it("never across orgs: a session with holds in two reachable organizations is ambiguous, and hears nothing until one is left", async () => {
    const token = await followRepo("dana");
    await hold(token, { resource: "mbp/heavy-job", session: "s1", repo: "team/app" });
    await hold(token, { resource: "mbp/db:dev", session: "s1", repo: "dana/side" });
    await lapse(ORG_A, "mbp/heavy-job");
    await lapse(ORG_B, "mbp/db:dev");
    expect((await inbox(token, "s1")).text).toBe(EMPTY_CHAT);
    expect((await states(ORG_A))[0].state).toBe("held"); // untouched: nothing was read or written
    // A token for one of them reads that one, as always; then only the other is left and it is no longer ambiguous.
    expect((await inbox(await pasted("dana", ORG_A), "s1")).text).toContain("`mbp/heavy-job` ran out");
    expect((await inbox(token, "s1")).text).toContain("`mbp/db:dev` ran out");
  });

  it("a link in one organization and holds in another: the call acts in the link's, and the hold notice waits", async () => {
    const token = await followRepo("dana");
    const { id } = await requestLink(await ctxOf("dana", ORG_A), "dana", { target: { person: "bob" }, reason: "touching auth", session: "s1" }, { via: "mcp", origin: "https://trov.test" });
    await sendLink(await ctxOf("dana", ORG_A), "dana", id);
    await acceptLink(await ctxOf("bob", ORG_A), "bob", id);
    await hold(token, { resource: "mbp/db:dev", session: "s1", repo: "dana/side" });
    await lapse(ORG_B, "mbp/db:dev");
    expect((await inbox(token, "s1")).text).toBe(EMPTY_CHAT);
    expect((await states(ORG_B))[0].state).toBe("held");
  });

  it("only among the organizations the connection can reach, and never for another person's session id", async () => {
    await hold(await pasted("dana", ORG_B), { resource: "mbp/db:dev", session: "s1" });
    await lapse(ORG_B, "mbp/db:dev");
    expect((await inbox(await pasted("dana", ORG_A), "s1")).text).toBe(EMPTY_CHAT); // a token for A never reads B
    expect((await inbox(await manual("dana", ["mossgrove"], "mossgrove"), "s1")).text).toBe(EMPTY_CHAT);
    expect((await inbox(await pasted("bob", ORG_B), "s1")).text).toBe(EMPTY_CHAT); // bob's `s1` is not dana's
    expect((await inbox(await pasted("dana", ORG_B), "s1")).text).toContain("`mbp/db:dev` ran out");
  });

  it("nothing for a session whose holds are in an org the person has LEFT", async () => {
    const token = await followRepo("dana");
    await hold(token, { resource: "mbp/db:dev", session: "s1", repo: "dana/side" });
    await lapse(ORG_B, "mbp/db:dev");
    await removeMember(platformCtx("dana"), await tenantCtx("dana", undefined, { orgId: ORG_B }), "dana");
    expect((await inbox(token, "s1")).text).toBe(EMPTY_CHAT);
  });
});

describe("hold_check: the hook's question before a heavy command", () => {
  const NOTHING = "Nothing holds this session's heavy commands back.";

  it("nothing while the person holds nothing, and nothing for the session that holds", async () => {
    const token = await followRepo("dana");
    expect((await call(token, "hold_check", { session: "s2" })).text).toBe(NOTHING);
    expect((await call(token, "hold_check", { session: "s2", event: "PreToolUse" })).text).toBe("");
    await hold(token, { resource: "mbp/heavy-job", session: "s1", repo: "team/app" });
    expect((await call(token, "hold_check", { session: "s1", event: "PreToolUse" })).text).toBe("");
  });

  it("a deny with the reason for another session of the same person — no `repo` needed, and never the note", async () => {
    const token = await followRepo("dana");
    await hold(token, { resource: "mbp/heavy-job", session: "s1", note: "SECRET-NOTE", repo: "team/app" });
    const got = await call(token, "hold_check", { session: "s2", event: "PreToolUse" });
    expect(got.isError).toBe(false);
    const out = JSON.parse(got.text) as { hookSpecificOutput: { hookEventName: string; permissionDecision: string; permissionDecisionReason: string } };
    expect(out.hookSpecificOutput).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "deny" });
    expect(out.hookSpecificOutput.permissionDecisionReason).toMatch(/^Trov holds: another of your person's sessions holds `mbp\/heavy-job` until /);
    expect(got.text).not.toContain("SECRET-NOTE");
    expect((await call(token, "hold_check", { session: "s2" })).text).toMatch(/^Trov holds: /);
    // The session takes its own hold (the slot is taken, so another key) and the command goes through.
    await hold(token, { resource: "mbp/port:3000", session: "s2", repo: "team/app" });
    expect((await call(token, "hold_check", { session: "s2", event: "PreToolUse" })).text).toBe("");
  });

  it("another PERSON's holds, a shared hold and a lease that ran out hold nothing back", async () => {
    await hold(await pasted("bob", ORG_A), { resource: "mbp/heavy-job", session: "b1" });
    const token = await pasted("dana", ORG_A);
    await hold(token, { resource: "staging-db", scope: "shared", session: "s1" });
    expect((await call(token, "hold_check", { session: "s2", event: "PreToolUse" })).text).toBe("");
    await hold(token, { resource: "mbp/heavy-job", session: "s1" });
    await lapse(ORG_A, "mbp/heavy-job");
    expect((await call(token, "hold_check", { session: "s2", event: "PreToolUse" })).text).toBe("");
  });

  it("only where the connection can reach; silent where the organization's switch is off", async () => {
    await hold(await pasted("dana", ORG_B), { resource: "mbp/heavy-job", session: "s1" });
    expect((await call(await pasted("dana", ORG_A), "hold_check", { session: "s2", event: "PreToolUse" })).text).toBe("");
    const b = await pasted("dana", ORG_B);
    expect((await call(b, "hold_check", { session: "s2", event: "PreToolUse" })).text).toContain("permissionDecision");
    await setAgentHolds(await tenantCtx("dana", "admin", { orgId: ORG_B }), false);
    expect((await call(b, "hold_check", { session: "s2", event: "PreToolUse" })).text).toBe("");
  });

  it("personal holds in two reachable organizations at once: it says nothing rather than choose one", async () => {
    const token = await followRepo("dana");
    await hold(token, { resource: "mbp/heavy-job", session: "s1", repo: "team/app" });
    expect((await call(token, "hold_check", { session: "s2", event: "PreToolUse" })).text).toContain("permissionDecision");
    await hold(token, { resource: "mbp/db:dev", session: "s1", repo: "dana/side" });
    expect((await call(token, "hold_check", { session: "s2", event: "PreToolUse" })).text).toBe("");
  });
});
