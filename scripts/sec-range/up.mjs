#!/usr/bin/env node
// `pnpm run sec:up` — boot the SECURITY RANGE (docs/architecture/security-range.md): a disposable local Trov to
// attack instead of trov.dev or the preview. Three processes on loopback, all state under .sec-range/:
//
//   Trov          wrangler dev            :8790   its own LOCAL D1 and R2 (.sec-range/state), production's auth path
//   trov-sandbox  wrangler dev            :8791   the runner, reached through the SANDBOX binding
//   fake Daytona  fake-daytona.mjs        :8792   what the runner talks to in place of app.daytona.io
//
// What makes it a range and not `pnpm run dev`:
//   • DEV_LOGIN is BLANK, so a request with no session is refused exactly as in production, and the dev sign-in route
//     does not exist. Each persona gets a real session row and a real MCP token instead (scripts/sec-range/personas.mjs),
//     written to .sec-range/stack.json.
//   • every network secret a developer's .dev.vars may hold is blanked (the list vitest.config.ts blanks), and
//     COOKIE_SECRET / TROV_KEK are random per boot: nothing in a range is a credential anywhere else.
//   • the sandbox tools are ON, against the fake Daytona.
//
//   pnpm run sec:up                 boot and hold; Ctrl-C tears it down
//   pnpm run sec:up -- --detach     boot and return; `pnpm run sec:down` tears it down
//   --port <n>                      Trov's port (the runner is n+1, the fake Daytona n+2). Default 8790.
//   --build                         rebuild the web app first (it is built anyway when web/dist is missing)
//
// LOCAL ONLY: it refuses --remote, and every wrangler call it makes is `--local` or `dev`.
import { existsSync, mkdirSync, rmSync, writeFileSync, openSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, createHmac } from "node:crypto";
import { join, resolve } from "node:path";
import { connect } from "node:net";
import { ORG_TABLES_SQL, orgTablesInOrder } from "../seed/scenarios.mjs";
import { localD1 } from "../seed/local-d1.mjs";
import { CANARY, RIVAL_CANARY, VICTIM_ORG, RIVAL_ORG, TEAM_ORG, FREE_ORG, mintCredentials, secRangeStatements } from "./personas.mjs";

const argv = process.argv.slice(2);
if (argv.includes("--remote")) {
  console.error("sec-range: refusing --remote. The range only ever runs on this machine, against LOCAL D1.");
  process.exit(1);
}
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] ?? "" : null; };
const PORT = Number(arg("--port") ?? 8790);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65000) { console.error("sec-range: --port must be 1024-65000"); process.exit(1); }
const RUNNER_PORT = PORT + 1, DAYTONA_PORT = PORT + 2;
const DIR = resolve(".sec-range");
const STATE = join(DIR, "state"), LOGS = join(DIR, "logs"), SANDBOXES = join(DIR, "sandboxes");
const PIDS = join(DIR, "pids.json"), STACK = join(DIR, "stack.json");
const ORIGIN = `http://127.0.0.1:${PORT}`;
// What Trov believes its public address is. NOT the loopback origin: a plain-http GET on the public host is redirected
// to https for good (src/site.ts `canonicalRedirect`), and never trov.dev: a link Trov builds (mail, an upload URL)
// must not lead an attacker's next request to production. `.invalid` resolves nowhere; swap it for ORIGIN to follow one.
const PUBLIC_ORIGIN = "https://range.trov.invalid";
const ENV = { ...process.env, CI: "true", npm_config_loglevel: "error" }; // CI: wrangler never asks
const say = (m) => console.log(`sec-range: ${m}`);

if (existsSync(PIDS)) {
  console.error("sec-range: a range is already recorded in .sec-range/pids.json. Run `pnpm run sec:down` first.");
  process.exit(1);
}

// Something already listening on one of the three ports would be mistaken for the range (or keep it from starting).
const listening = (port) => new Promise((done) => {
  const sock = connect({ host: "127.0.0.1", port });
  const end = (v) => { sock.destroy(); done(v); };
  sock.once("connect", () => end(true)).once("error", () => end(false)).setTimeout(1500, () => end(false));
});
for (const port of [PORT, RUNNER_PORT, DAYTONA_PORT]) {
  if (await listening(port)) { console.error(`sec-range: port ${port} is already in use. Stop what holds it, or pass --port.`); process.exit(1); }
}

// ── 1. a fresh state: nothing survives from an earlier range ──
for (const d of [STATE, SANDBOXES, LOGS]) rmSync(d, { recursive: true, force: true });
for (const d of [STATE, SANDBOXES, LOGS]) mkdirSync(d, { recursive: true });
if (argv.includes("--build") || !existsSync("web/dist/index.html")) {
  say("building the web app…");
  execFileSync("pnpm", ["run", "build:web"], { stdio: ["ignore", "ignore", "inherit"], env: ENV });
}

// ── 2. the schema, the dev seed, the personas ──
say("applying the migrations to the range's own D1…");
execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", `--persist-to=${STATE}`], { stdio: ["ignore", "ignore", "inherit"], env: ENV });
say("seeding every scenario (pnpm run seed --reset)…");
execFileSync("node", ["scripts/seed-dev.mjs", "--reset", "--persist-to", STATE, "--server", "http://127.0.0.1:9"], { stdio: ["ignore", "ignore", "inherit"], env: ENV });
const db = localD1({ persistTo: STATE, quiet: true });
const credentials = mintCredentials((n) => randomBytes(n).toString("base64url"));
const tables = orgTablesInOrder(db.query(ORG_TABLES_SQL)[0]);
db.apply("sec-range personas", secRangeStatements({ tables, credentials }));
say("personas, canaries and credentials written");

// ── 3. the three processes ──
const COOKIE_SECRET = randomBytes(32).toString("hex");
const DAYTONA_KEY = `sec-range-${randomBytes(12).toString("hex")}`;
const vars = (o) => Object.entries(o).flatMap(([k, v]) => ["--var", `${k}:${v}`]);
/** Every secret a developer's .dev.vars may carry, blanked (vitest.config.ts keeps the same list for the tests). */
const BLANK = ["DEV_LOGIN", "ANTHROPIC_API_KEY", "TYPESAFE_API_KEY", "GITHUB_SERVICE_TOKEN", "RESEND_API_KEY", "CF_ANALYTICS_TOKEN", "CF_ANALYTICS_ACCOUNT_ID",
  "SAPLING_METRICS_TOKEN", "VERCEL_INTEGRATION_CLIENT_ID", "VERCEL_INTEGRATION_CLIENT_SECRET", "VERCEL_INTEGRATION_SLUG", "NETLIFY_OAUTH_CLIENT_ID", "NETLIFY_OAUTH_CLIENT_SECRET",
  "LOCAL_AI_PREVIEW", "LOCAL_UPSTREAM", "TROV_KEK_PREVIOUS", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_TEAM", "STRIPE_PRICE_TEAM_YEARLY", "STRIPE_TAX",
  "STRIPE_PUBLISHABLE_KEY", "STRIPE_TEST_API_BASE", "GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_WEBHOOK_SECRET", "GITHUB_APP_PRIVATE_KEY", "SUPPORT_NOTIFY_EMAIL"];
const trovVars = {
  ...Object.fromEntries(BLANK.map((k) => [k, ""])),
  COOKIE_SECRET, TROV_KEK: randomBytes(32).toString("base64"), PUBLIC_ORIGIN, NOTIFICATIONS_MODE: "local",
  GITHUB_CLIENT_ID: "sec-range", GITHUB_CLIENT_SECRET: "sec-range", GOOGLE_CLIENT_ID: "sec-range", GOOGLE_CLIENT_SECRET: "sec-range",
  GITHUB_WEBHOOK_SECRET: `sec-range-${randomBytes(12).toString("hex")}`,
};
const pids = {};
function start(name, cmd, args, env = ENV) {
  const log = openSync(join(LOGS, `${name}.log`), "w");
  const child = spawn(cmd, args, { detached: true, stdio: ["ignore", log, log], env });
  child.unref();
  pids[name] = child.pid;
  writeFileSync(PIDS, JSON.stringify(pids, null, 2));
}
function stopAll() {
  for (const pid of Object.values(pids)) {
    try { process.kill(-pid, "SIGTERM"); } catch { /* already gone */ }
  }
  rmSync(PIDS, { force: true });
}
async function waitFor(name, url, init, ok = (r) => r.status > 0) {
  for (let i = 0; i < 60; i++) {
    try {
      if (ok(await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(2000) }))) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  stopAll();
  console.error(`sec-range: ${name} did not answer at ${url}. Its log: .sec-range/logs/${name}.log`);
  process.exit(2);
}

say("starting the fake Daytona, the runner and Trov…");
start("daytona", "node", ["scripts/sec-range/fake-daytona.mjs", "--port", String(DAYTONA_PORT), "--root", SANDBOXES, "--key", DAYTONA_KEY], { ...ENV, SEC_RANGE: "1" });
await waitFor("daytona", `http://127.0.0.1:${DAYTONA_PORT}/healthz`);
// The runner first: Trov's SANDBOX binding finds it through wrangler's local registry.
start("runner", "npx", ["wrangler", "dev", "-c", "workers/sandbox/wrangler.toml", "--ip", "127.0.0.1", "--port", String(RUNNER_PORT), "--inspector-port", String(PORT + 10),
  // Both of Daytona's hosts: left unset, the usage API would be asked at its REAL address with the range's fake key.
  ...vars({ DAYTONA_API_KEY: DAYTONA_KEY, DAYTONA_API_URL: `http://127.0.0.1:${DAYTONA_PORT}/api`, DAYTONA_ANALYTICS_URL: `http://127.0.0.1:${DAYTONA_PORT}/analytics`, DAYTONA_ORGANIZATION_ID: "" })]);
await waitFor("runner", `http://127.0.0.1:${RUNNER_PORT}/op`, { method: "POST", body: "{}" });
start("trov", "npx", ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(PORT), "--inspector-port", String(PORT + 11), "--persist-to", STATE, ...vars(trovVars)]);
await waitFor("trov", `${ORIGIN}/`, {}, (r) => r.status === 200);

// ── 4. what an attacker is handed ──
const seal = (id) => `${id}.${createHmac("sha256", COOKIE_SECRET).update(id).digest("base64url")}`;
const personas = Object.fromEntries(Object.entries(credentials).map(([key, c]) => [key, {
  handle: c.handle, what: c.what, cookie: `session=${seal(c.session_id)}`,
  tokens: c.tokens.map(({ org, token, leftover }) => ({ org, token, ...(leftover ? { leftover: true } : {}) })),
}]));
const stack = {
  note: "A disposable security range. Every credential here was minted for this boot and works nowhere else.",
  trov: ORIGIN, mcp: `${ORIGIN}/mcp`,
  public_origin: PUBLIC_ORIGIN,
  public_origin_note: "Trov builds links (mail, upload URLs) on public_origin, which resolves nowhere. To follow one, replace it with `trov`.", runner: `http://127.0.0.1:${RUNNER_PORT}`, daytona: `http://127.0.0.1:${DAYTONA_PORT}/api`,
  orgs: { victim: VICTIM_ORG.slug, rival: RIVAL_ORG.slug, team: TEAM_ORG.slug, free: FREE_ORG.slug },
  canaries: { victim: CANARY, rival: RIVAL_CANARY },
  personas,
  booted_at: new Date().toISOString(),
};
writeFileSync(STACK, JSON.stringify(stack, null, 2), { mode: 0o600 });

console.log(`
sec-range: up.
  Trov          ${ORIGIN}   (API under /api/o/<slug>/, MCP at /mcp)
  runner        http://127.0.0.1:${RUNNER_PORT}   (inside the trust boundary: only Trov reaches it in production)
  fake Daytona  http://127.0.0.1:${DAYTONA_PORT}/api
  personas, cookies and tokens: .sec-range/stack.json
  check it:     pnpm run sec:check
`);
for (const [key, p] of Object.entries(personas)) console.log(`  ${key.padEnd(14)} @${p.handle.padEnd(13)} ${p.what}`);

if (argv.includes("--detach")) {
  console.log("\nLeft running. Tear it down with: pnpm run sec:down");
  process.exit(0);
}
console.log("\nHolding. Ctrl-C tears it down.");
const end = () => { stopAll(); say("down."); process.exit(0); };
process.on("SIGINT", end);
process.on("SIGTERM", end);
setInterval(() => {}, 1 << 30);
