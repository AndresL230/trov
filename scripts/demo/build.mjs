#!/usr/bin/env node
// `pnpm run demo:build`: record the example organization that /demo/ shows (docs/architecture/demo.md).
//
// The demo is the real app with every GET answered in the browser from the files this writes. They are COMMITTED:
//
//   web/src/demo-data/<part>.json   the recorded answers, by request path (`{ "/tickets?seg=all": {…} }`), split so
//                                   the first screen loads one part and the rest load when a screen asks for them
//   web/public/demo/files/*         the bytes of the few artifacts and images a screen draws from a URL
//
// How: a throwaway state directory gets the migrations and the made-up `team` scenario (Mossgrove, local-dev.md), with
// the agent links and the Docs Library layers on top; `wrangler dev` serves it; every read the app makes as an ordinary
// member is fetched and kept. Then the seed's handles are replaced by plain first names, everything that is only this
// machine's is dropped, and the result is checked (scripts/demo/check.mjs) before a file is written.
//
//   pnpm run demo:build                 seed, record, write
//   --port <n>                          the dev server's port (default 8793; its inspector takes n + 536)
//   --state <dir>                       keep the seeded state there, and reuse it when it is already seeded
//
// LOCAL ONLY: it refuses --remote, and every wrangler call it makes is `--local` or `dev`. It reaches no network.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { localD1 } from "../seed/local-d1.mjs";
import { loadScenarios } from "../seed/scenarios.mjs";
import { makeClock } from "../seed/team-rich.mjs";
import * as agentLinks from "../seed/agent-links.mjs";
import { askStatements, libraryStatements } from "../seed/team-1017.mjs";
import { snapshotProblems } from "./check.mjs";
import { DEMO_SLUG, SEED_SLUG, SEED_VIEWER, SEED_OWNER, cleanText, viewerStatements } from "./people.mjs";

const argv = process.argv.slice(2);
if (argv.includes("--remote")) { console.error("demo:build: refusing --remote. It only ever records a local, made-up organization."); process.exit(1); }
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] ?? "" : null; };
const PORT = Number(arg("--port") ?? 8793);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 64000) { console.error("demo:build: --port must be 1024-64000"); process.exit(1); }
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(ROOT);
const DATA = join(ROOT, "web/src/demo-data"), FILES = join(ROOT, "web/public/demo/files");
const keep = arg("--state");
const STATE = keep ? resolve(keep) : mkdtempSync(join(tmpdir(), "trov-demo-"));
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ENV = { ...process.env, CI: "true", npm_config_loglevel: "error", WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false" };
const say = (m) => console.log(`demo:build: ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const busy = await new Promise((done) => {
  const s = connect({ host: "127.0.0.1", port: PORT });
  const end = (v) => { s.destroy(); done(v); };
  s.once("connect", () => end(true)).once("error", () => end(false)).setTimeout(1500, () => end(false));
});
if (busy) { console.error(`demo:build: port ${PORT} is in use. Stop what holds it, or pass --port.`); process.exit(1); }

// ── 1. the schema and the server ─────────────────────────────────────────────
mkdirSync("web/dist", { recursive: true }); // the assets binding needs the folder; nothing here reads the web app
const seeded = existsSync(join(STATE, "seeded"));
if (!seeded) {
  say("applying the migrations to a throwaway local D1…");
  execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", `--persist-to=${STATE}`], { stdio: ["ignore", "ignore", "inherit"], env: ENV });
}
/** Every credential a developer's .dev.vars may hold, blanked or made up: nothing recorded came from a real service. */
const vars = {
  COOKIE_SECRET: randomBytes(32).toString("hex"), TROV_KEK: randomBytes(32).toString("base64"), DEV_LOGIN: SEED_VIEWER,
  NOTIFICATIONS_MODE: "local", PUBLIC_ORIGIN: "https://trov.dev", TROV_SELF_HOSTED: "",
  // Any value shows what the seed says Trov wrote (ai.md › The read rule). No model is ever called: only a cron, a
  // webhook or a write does that, and this makes none.
  ANTHROPIC_API_KEY: "demo-recorder-not-a-key",
  GITHUB_CLIENT_ID: "demo", GITHUB_CLIENT_SECRET: "demo", GOOGLE_CLIENT_ID: "demo", GOOGLE_CLIENT_SECRET: "demo",
  GITHUB_SERVICE_TOKEN: "", RESEND_API_KEY: "", TYPESAFE_API_KEY: "", STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "", STRIPE_PUBLISHABLE_KEY: "",
  GITHUB_APP_ID: "", GITHUB_APP_SLUG: "", GITHUB_APP_PRIVATE_KEY: "", GITHUB_APP_WEBHOOK_SECRET: "", LOCAL_AI_PREVIEW: "", LOCAL_UPSTREAM: "",
};
let server = null, log = "";
function stop() { if (server?.pid) { try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ } } server = null; }
process.on("exit", stop);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stop(); process.exit(1); });
say(`starting wrangler dev on :${PORT}…`);
server = spawn("npx", ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(PORT), "--inspector-port", String(PORT + 536), "--persist-to", STATE,
  ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])], { detached: true, stdio: ["ignore", "pipe", "pipe"], env: ENV });
for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { log = (log + d).slice(-4000); });
for (let i = 0; ; i++) {
  try { if ((await fetch(`${ORIGIN}/robots.txt`, { signal: AbortSignal.timeout(2000) })).ok) break; } catch { /* not up yet */ }
  if (i > 90) { console.error(`demo:build: wrangler dev did not answer.\n${log}`); process.exit(2); }
  await sleep(1000);
}

// ── 2. the example organization ──────────────────────────────────────────────
const raw = localD1({ persistTo: STATE, quiet: true });
if (!seeded) {
  say("seeding Mossgrove (the `team` scenario), its agent links and its Docs Library…");
  const db = { query: async (sqls) => raw.query(sqls), apply: async (label, st) => raw.apply(label, st) };
  // The demo's own copy: the fixture's pixels name a real organization, and no check of text would see it.
  const pngPath = join(ROOT, "scripts/demo/railway-build-log.png");
  const png = readFileSync(pngPath);
  const image = { sha: createHash("sha256").update(png).digest("hex"), size: png.length };
  const bucket = (readFileSync("wrangler.toml", "utf8").match(/binding\s*=\s*"ARTIFACTS_BUCKET"\s*\n\s*bucket_name\s*=\s*"([^"]+)"/) ?? [])[1] ?? "trov-artifacts";
  execFileSync("npx", ["wrangler", "r2", "object", "put", `${bucket}/artifacts/${image.sha}`, "--local", `--persist-to=${STATE}`, `--file=${pngPath}`, "--content-type=image/png"], { stdio: ["ignore", "ignore", "inherit"], env: ENV });
  // The items an Ask answer cites are stored as the running server's own chips.
  const views = async (refs) => {
    const out = {};
    for (let i = 0; i < refs.length; i += 50) {
      const r = await fetch(`${ORIGIN}/api/o/${SEED_SLUG}/ask/peek`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refs: refs.slice(i, i + 50) }) });
      if (r.ok) for (const it of (await r.json()).items ?? []) if (!it.hidden) out[it.ref] = it;
    }
    return out;
  };
  await loadScenarios(db, ["team"], { reset: true, views, image, origin: ORIGIN, log: () => {} });
  const clock = makeClock();
  raw.apply("layers", [...agentLinks.deleteStatements(), ...agentLinks.agentLinksStatements(), ...libraryStatements(clock), ...askStatements(clock)]);
  raw.apply("viewer", viewerStatements());
  writeFileSync(join(STATE, "seeded"), new Date().toISOString());
}

// ── 3. record every read the app makes ───────────────────────────────────────
say("recording…");
const recordedAt = new Date().toISOString();
// Day counts ("Today", the week's bars) are asked for in a time zone where it is about 6 pm, so today is a full day
// whenever this runs. `@day` is the date there: what the recording's dates are moved from (web/src/demo-dates.ts).
const minutes = new Date(recordedAt).getUTCHours() * 60 + new Date(recordedAt).getUTCMinutes();
const TZ = 18 * 60 - minutes > 720 ? 18 * 60 - minutes - 1440 : 18 * 60 - minutes;
const day = new Date(Date.parse(recordedAt) + TZ * 60_000).toISOString().slice(0, 10);
const BASE = `/api/o/${SEED_SLUG}`;
/** part → { path → answer }. Tenant paths are kept without their `/api/o/<slug>` prefix. */
const parts = {};
const failed = [];
/** A fetch that tries again when the dev server drops the connection (it does, now and then, after the seed's writes). */
async function ask(url, init) {
  for (let i = 0; ; i++) {
    try { return await fetch(url, init); } catch (e) { if (i >= 4) throw e; await sleep(1500); }
  }
}
async function get(part, path, { store = true, optional = false } = {}) {
  const url = /^\/(?:auth|api)\//.test(path) ? path : `${BASE}${path}`;
  const res = await ask(ORIGIN + url, { headers: { accept: "application/json" }, redirect: "manual" });
  if (!res.ok) { if (!optional) failed.push(`${res.status} ${path}`); return null; }
  const body = await res.json();
  // Kept without the time zone it was asked in: the viewer's is not the recording's (demo-respond.ts `demoKey`).
  if (store) (parts[part] ??= {})[path.replace(/([?&])tz=-?\d+(?:&|$)/, "$1").replace(/[?&]$/, "")] = body;
  return body;
}
const enc = encodeURIComponent;

// The first screen: the boot's reads and Home's.
const me = await get("core", "/auth/me");
for (const p of ["/me", "/sync", "/home", "/getting-started", "/github", "/me/dashboard", "/proposals", "/adrs?status=draft", "/proposals/requests", "/needs-triage", "/sprints",
  "/handoffs?box=mine", "/repo/dashboard", "/badges", "/ask/state", "/persons", "/tags", "/spaces"]) await get("core", p === "/home" ? `/home?tz=${TZ}` : p);
// Every feed entry: the responder filters and cuts it (author, tag, importance, limit).
await get("core", "/feed?limit=500");

// The other lists.
await get("work", "/api/orgs");
await get("work", "/auth/oauth-grants");
for (const p of ["/proposals?order=risk", "/adrs?status=draft&order=risk", "/adrs", `/feed/stats?days=7&tz=${TZ}`, "/artifacts", "/prompts", "/docs?fields=meta", "/docs", "/roadmap", "/projects",
  "/holds", "/mcp-tokens", "/sandboxes", "/notifications/prefs", "/plan", "/settings", "/members", "/repos", "/environments", "/sandbox-settings", "/imports", "/ai/settings", "/ask/settings",
  "/ask/threads", "/ask/shared", "/tickets/badge"]) await get("work", p);
const boxes = { handoffs: ["mine", "me", "anyone", "sent"], links: ["waiting", "mine", "open", "unbound", "closed"] };
const linkIds = new Set(), handoffIds = new Set();
for (const b of boxes.handoffs) for (const h of (await get("work", `/handoffs?box=${b}`, { optional: true }))?.handoffs ?? []) handoffIds.add(h.id);
for (const b of boxes.links) for (const l of (await get("work", `/links?box=${b}`, { optional: true }))?.links ?? []) linkIds.add(l.id);
for (const h of parts.core["/handoffs?box=mine"].handoffs) handoffIds.add(h.id);

// Details, one part per kind.
const tickets = (await get("tickets", "/tickets?seg=all")).tickets;
for (const t of tickets) await get("ticket", `/tickets/${t.id}`);
for (const s of parts.core["/sprints"].sprints) await get("work", `/sprints/${s.id}`);
for (const h of handoffIds) await get("work", `/handoffs/${h}`, { optional: true });
for (const l of linkIds) await get("work", `/links/${l}`, { optional: true });
for (const i of parts.work["/imports"].runs ?? parts.work["/imports"].imports ?? []) await get("work", `/imports/${i.id}`, { optional: true });
for (const t of parts.core["/tags"].tags) await get("tag", `/tags/${enc(t.name)}`);
for (const p of parts.core["/persons"].persons) await get("work", `/people/${enc(p.handle)}`);
for (const p of parts.work["/prompts"].prompts) { await get("prompt", `/prompts/${enc(p.slug)}`); await get("prompt", `/prompts/${enc(p.slug)}/versions`); }
const spaces = parts.core["/spaces"];
for (const s of [...spaces.spaces, ...(spaces.archived ?? [])]) await get("doc", `/spaces/${enc(s.slug)}`);
const docSlugs = new Set([...parts.work["/docs"].docs, ...parts.work["/docs?fields=meta"].docs].map((d) => d.slug));
for (const s of spaces.spaces) for (const p of parts.doc[`/spaces/${enc(s.slug)}`]?.pages ?? []) docSlugs.add(p.slug);
for (const slug of docSlugs) {
  const d = await get("doc", `/doc/${enc(slug)}`, { optional: true });
  for (const v of d?.versions ?? []) await get("doc-version", `/doc/${enc(slug)}/versions/${v.version}`);
}
// The Repo screen's scopes: its repository, and each app of it.
const repo = parts.core["/repo/dashboard"];
const repoName = parts.core["/me"].repos.primary;
const appKeys = [...new Set((repo.facts?.apps ?? []).map((a) => a.key).filter(Boolean)), "__repo"];
await get("repo", `/repo/dashboard?repo=${enc(repoName)}`, { optional: true });
for (const a of appKeys) { await get("repo", `/repo/dashboard?app=${enc(a)}`, { optional: true }); await get("repo", `/repo/dashboard?app=${enc(a)}&repo=${enc(repoName)}`, { optional: true }); }

// Artifacts: every version, the text diffs, which ticket each hangs from, and the bytes a frame or an image loads.
const files = {};
const bytesSeen = new Map();
rmSync(FILES, { recursive: true, force: true });
mkdirSync(FILES, { recursive: true });
const EXT = { html: "html", svg: "svg", pdf: "pdf" };
async function file(path, name) {
  const res = await ask(`${ORIGIN}${BASE}${path}`);
  if (!res.ok) { failed.push(`${res.status} ${path}`); return; }
  const type = res.headers.get("content-type") ?? "";
  let buf = Buffer.from(await res.arrayBuffer());
  const ext = /png/.test(type) ? "png" : /jpe?g/.test(type) ? "jpg" : /svg/.test(type) ? "svg" : /html/.test(type) ? "html" : EXT[name] ?? "bin";
  if (/svg|html|text/.test(type)) buf = Buffer.from(cleanText(buf.toString("utf8")));
  const sha = createHash("sha256").update(buf).digest("hex").slice(0, 12);
  if (!bytesSeen.has(sha)) { writeFileSync(join(FILES, `${sha}.${ext}`), buf); bytesSeen.set(sha, `/demo/files/${sha}.${ext}`); }
  files[path] = bytesSeen.get(sha);
}
for (const a of parts.work["/artifacts"].artifacts) {
  await get("artifact", `/artifacts/${enc(a.slug)}`);
  for (let v = 1; v <= a.current_version; v++) {
    await get("artifact", `/artifacts/${enc(a.slug)}?v=${v}`, { optional: true });
    if (v > 1) await get("artifact", `/artifacts/${enc(a.slug)}/diff?a=${v - 1}&b=${v}`, { optional: true });
    if (["html", "svg", "image", "pdf"].includes(a.kind)) await file(`/raw/a/${enc(a.slug)}@v${v}`, a.kind);
  }
  for (const t of a.ticket_ids) await get("artifact", `/artifacts?ticket=${t}`);
}

// Projects and Ask: the threads, and each item an answer or a pin names (its chip, and what the inspector opens).
for (const p of [...parts.work["/projects"].projects, ...(parts.work["/projects"].archived ?? [])]) await get("project", `/projects/${enc(p.slug)}`);
const threadIds = new Set([...parts.work["/ask/threads"].threads, ...parts.work["/ask/shared"].threads].map((t) => t.id));
for (const p of Object.values(parts.project ?? {})) for (const c of p.chats ?? []) threadIds.add(c.id ?? c.thread?.id);
for (const id of threadIds) if (id) await get("ask", `/ask/threads/${id}`, { optional: true });
const REF = /(ticket|pr|doc|decision|feed|sprint|handoff|artifact|person|prompt|repo|link):([A-Za-z0-9][A-Za-z0-9_.@/-]{0,99})/g;
const cited = new Set(JSON.stringify([parts.ask, parts.project]).match(REF) ?? []);
const known = new Set([...cited, ...tickets.map((t) => `ticket:${t.id}`), ...[...docSlugs].map((s) => `doc:${s}`), ...parts.core["/persons"].persons.map((p) => `person:${p.handle}`),
  ...parts.core["/sprints"].sprints.map((s) => `sprint:${s.id}`), ...parts.work["/adrs"].adrs.map((a) => `decision:${a.id}`), ...parts.work["/artifacts"].artifacts.map((a) => `artifact:${a.slug}`),
  ...[...handoffIds].map((h) => `handoff:${h}`), ...parts.work["/prompts"].prompts.map((p) => `prompt:${p.slug}`)]);
const peek = {};
const refs = [...known];
for (let i = 0; i < refs.length; i += 50) {
  const r = await ask(`${ORIGIN}${BASE}/ask/peek`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refs: refs.slice(i, i + 50) }) });
  if (!r.ok) { failed.push(`${r.status} /ask/peek`); continue; }
  for (const it of (await r.json()).items ?? []) if (!it.hidden) peek[it.ref] = it;
}
parts.ask["/ask/peek"] = peek;
for (const ref of cited) if (peek[ref]) await get("ask-item", `/ask/item/${enc(ref)}`, { optional: true });

// Search: one row per item, its words included; the responder matches them in the browser.
const plain = (s) => (s ?? "").replace(/[`*#>|]+/g, " ").replace(/\s+/g, " ").trim();
const rows = [];
for (const t of tickets) { const d = parts.ticket[`/tickets/${t.id}`]; rows.push({ t: "ticket", i: String(t.id), h: t.title, x: plain(d?.body), s: t.status, b: t.requester, a: t.updated_at }); }
for (const slug of docSlugs) {
  const d = parts.doc[`/doc/${enc(slug)}`]?.doc;
  if (d && d.current_version > 0 && !d.archived_at) rows.push({ t: "doc", i: slug, h: d.title, x: plain(d.body), s: peek[`doc:${slug}`]?.extra?.section ?? d.section, b: d.updated_by, a: d.updated_at });
}
for (const a of parts.work["/adrs"].adrs) if (a.status === "ratified") rows.push({ t: "decision", i: String(a.id), h: a.title, x: plain([a.decision, a.context, a.rationale].join(" ")), s: "ratified", b: a.created_by, a: a.created_at });
for (const s of parts.core["/sprints"].sprints) rows.push({ t: "sprint", i: `sprint:${s.id}`, h: s.label, x: plain([s.summary, s.description].filter(Boolean).join(" ")), s: s.status, b: null, a: s.updated_at ?? null });
for (const a of parts.work["/artifacts"].artifacts) if (a.status !== "draft") rows.push({ t: "artifact", i: a.slug, h: a.title, x: plain(a.excerpt), s: a.kind, b: a.author_id, a: a.updated_at });
for (const p of parts.work["/prompts"].prompts) if (parts.prompt[`/prompts/${enc(p.slug)}/versions`].versions.some((v) => v.status === "published")) rows.push({ t: "prompt", i: p.slug, h: p.title, x: plain(p.excerpt), s: "published", b: p.author, a: p.updated_at });
for (const h of parts.core["/handoffs?box=mine"].handoffs) rows.push({ t: "handoff", i: String(h.id), h: plain(h.body.split("\n").find((l) => l.trim())).slice(0, 120), x: plain(h.body), s: h.status, b: h.sender, a: h.created_at });
for (const p of parts.core["/persons"].persons) rows.push({ t: "person", i: p.handle, h: p.name ?? p.handle, x: p.role ?? "", s: null, b: null, a: null, c: p.color });
for (const f of parts.core["/feed?limit=500"].feed) rows.push({ t: "feed", i: String(f.id), h: f.summary, x: plain(f.body), s: null, b: f.author, a: f.created_at });
if (rows.some((r) => !r.h || typeof r.x !== "string")) failed.push(`a search row with no heading: ${JSON.stringify(rows.find((r) => !r.h))}`);
parts.search = { "/search": rows };

if (failed.length) { console.error(`demo:build: ${failed.length} reads failed:\n  ${failed.join("\n  ")}\n${log}`); process.exit(3); }

// The Repo scopes differ from the unscoped read in a few keys only: keep those (the responder puts them back together).
for (const [path, body] of Object.entries(parts.repo ?? {})) {
  const set = {};
  for (const k of new Set([...Object.keys(repo), ...Object.keys(body)])) if (JSON.stringify(repo[k]) !== JSON.stringify(body[k])) set[k] = body[k] ?? null;
  parts.repo[path] = { $like: "/repo/dashboard", $set: set };
}

// Nobody in the demo runs the platform, is asked to choose digests, or has an address.
me.superadmin = false; me.digests_notice = false; me.pending_invites = 0;
parts.work["/api/orgs"].superadmin = false;
// …or is new here: Home does not show them Getting started, and Help opens it with every step done.
const started = parts.core["/getting-started"];
started.dismissed = true; started.agentConnected = true;
for (const s of started.steps) s.done = true;

// ── 4. clean, check, write ───────────────────────────────────────────────────
/** Which part holds each path that is not in `core` — kept in core, so an unknown path is answered without loading any. */
const index = {};
for (const [part, answers] of Object.entries(parts)) if (part !== "core") for (const path of Object.keys(answers)) index[path] = part;
parts.core = { "@recordedAt": recordedAt, "@day": day, "@index": index, "@files": files, ...parts.core };
const text = Object.fromEntries(Object.entries(parts).map(([part, answers]) => [part, `{\n${Object.entries(answers).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",\n")}\n}\n`]).map(([p, t]) => [p, cleanText(t)]));
for (const t of Object.values(text)) JSON.parse(t); // still JSON after the replacements
const fileTexts = Object.fromEntries(readdirSync(FILES).filter((f) => /\.(svg|html)$/.test(f)).map((f) => [f, readFileSync(join(FILES, f), "utf8")]));
const problems = snapshotProblems({ ...text, ...fileTexts });
if (problems.length) { console.error(`demo:build: not written, the recording holds something it must not:\n  ${problems.slice(0, 40).join("\n  ")}`); process.exit(4); }
rmSync(DATA, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });
let total = 0;
for (const [part, t] of Object.entries(text)) {
  writeFileSync(join(DATA, `${part}.json`), t);
  total += t.length;
  console.log(`  ${`${part}.json`.padEnd(18)} ${String(Object.keys(parts[part]).length).padStart(4)} answers  ${(t.length / 1024).toFixed(1).padStart(7)} KB  ${(gzipSync(t, { level: 9 }).length / 1024).toFixed(1).padStart(6)} KB gzipped`);
}
for (const f of readdirSync(FILES)) { const n = readFileSync(join(FILES, f)).length; total += n; console.log(`  files/${f.padEnd(18)} ${(n / 1024).toFixed(1)} KB`); }
say(`${(total / 1024 / 1024).toFixed(2)} MB written: /${DEMO_SLUG}/ as @${cleanText(me.handle)}, a member (owner @${cleanText(SEED_OWNER)}).`);
stop();
if (!keep) rmSync(STATE, { recursive: true, force: true });
process.exit(0);
