#!/usr/bin/env node
// End-to-end check of the site's visit counting (web/src/site-analytics.ts; docs/architecture/web-ui.md › Site
// analytics) in a real browser, against the real built app. What it proves: the public pages count what they say,
// nobody's organization is ever counted, nothing personal is in a request, and nothing is kept in the browser.
//
//   node scripts/e2e/site-analytics.mjs                 everything, in a temporary folder that is deleted afterwards
//     --work <dir>      keep the copy, the build and the seeded database there, and reuse the database next time
//     --no-build        with --work: use the build that is already there
//     --only <text>     only the flows whose name contains <text>
//     --verbose         print every event as it arrives
//
// How:
//   • The working tree (uncommitted files too) is copied, `POSTHOG_KEY` is set to a made-up key in the COPY, and the copy
//     is built and served by `wrangler dev` on a free port, with its own state and no secret. web/dist is not touched.
//   • The browser thinks it is on https://trov.dev: Chromium resolves EVERY host name to one local TLS server (the
//     "front"), which passes trov.dev on to wrangler, records what is posted to us.i.posthog.com, and refuses and
//     reports any other host. Playwright's `context.route` is not used for this on purpose: it does not see a
//     `keepalive` request sent while the page goes away, nor the target of a redirect, and both would leave for the
//     real internet. For the same reason the browser is told to use no proxy.
//   • Every flow runs twice, with the key and with it emptied (the front edits the script on its way), and what the two
//     runs leave in the browser is compared.
//
// Needs `playwright` with a Chromium, and `openssl`. LOCAL ONLY. Exits 1 when a check fails, 2 when it could not run.
import { createRequire } from "node:module";
import { createHmac, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
if (argv.includes("--remote")) { console.error("site-analytics: refusing --remote."); process.exit(2); }
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] ?? "" : null; };
const ONLY = arg("--only"), VERBOSE = argv.includes("--verbose");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WORK = arg("--work") ? resolve(arg("--work")) : mkdtempSync(join(tmpdir(), "trov-site-analytics-"));
const TREE = join(WORK, "tree"), STATE = join(WORK, "state");
const say = (m) => console.log(`site-analytics: ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEY = "phc_test", PH = "us.i.posthog.com", SITE = "https://trov.dev";
const RUN = randomBytes(3).toString("hex");
const SECRET = { query: `plantedquery${RUN}`, hash: `plantedhash${RUN}`, referrer: `plantedreferrer${RUN}` };
const OWNER = "AnyaL512", ORG = "mossgrove"; // the seed's `team` scenario
const COOKIE_SECRET = randomBytes(32).toString("hex");
const seal = (value, secret) => `${value}.${createHmac("sha256", secret).update(value).digest("base64url")}`; // src/auth/crypto.ts

// ── what is stopped at the end: only what this started ───────────────────────
let server = null, browser = null, front = null;
function cleanup() {
  if (server?.pid) { try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ } server = null; }
  if (!arg("--work")) { try { rmSync(WORK, { recursive: true, force: true }); } catch { /* still closing */ } }
}
process.on("exit", cleanup);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));
const freePort = () => new Promise((done) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });

// ── 1. a copy of the tree, with a key, built ─────────────────────────────────
// No proxy, no telemetry, no location lookup: the server has nothing to reach out for.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(https?|all)_proxy$/i.test(k) && !/^(TROV_|CLOUDFLARE_|CF_|VITE_)/.test(k)));
Object.assign(ENV, { CI: "true", npm_config_loglevel: "error", WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false", CLOUDFLARE_CF_FETCH_ENABLED: "false" });
if (!argv.includes("--no-build") || !existsSync(join(TREE, "web/dist/index.html"))) {
  say(`copying the working tree to ${TREE}…`);
  rmSync(TREE, { recursive: true, force: true });
  mkdirSync(TREE, { recursive: true });
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0");
  for (const f of files) if (f && existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(TREE, f), { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(TREE, "node_modules"));
  const src = join(TREE, "web/src/site-analytics.ts");
  const text = readFileSync(src, "utf8"), re = /(export const POSTHOG_KEY(?:: string)? = )"[^"]*"/;
  if (!re.test(text)) { console.error("site-analytics: POSTHOG_KEY was not found in web/src/site-analytics.ts"); process.exit(2); }
  writeFileSync(src, text.replace(re, `$1"${KEY}"`));
  say("building the copy…");
  execFileSync("node", ["node_modules/vite/bin/vite.js", "build", "--config", "web/vite.config.ts", "--logLevel", "error"], { cwd: TREE, stdio: ["ignore", "ignore", "inherit"], env: ENV });
}
process.chdir(TREE); // localD1 and wrangler work in the current folder
Object.assign(process.env, ENV);
for (const k of Object.keys(process.env)) if (!(k in ENV)) delete process.env[k];
const { localD1 } = await import("../seed/local-d1.mjs"); // here, not above: it copies the environment when it is loaded

// ── 2. its database and its server ───────────────────────────────────────────
const wrangler = (args) => execFileSync("npx", ["wrangler", ...args], { stdio: ["ignore", "ignore", "inherit"], env: ENV });
if (!existsSync(join(STATE, "seeded"))) {
  say("migrating and seeding a throwaway local database…");
  rmSync(STATE, { recursive: true, force: true });
  mkdirSync(STATE, { recursive: true });
  wrangler(["d1", "migrations", "apply", "DB", "--local", `--persist-to=${STATE}`]);
  execFileSync("node", ["scripts/seed-dev.mjs", "--scenario", "team", "--reset", "--persist-to", STATE, "--server", "http://127.0.0.1:9"], { stdio: ["ignore", "ignore", "inherit"], env: ENV });
  writeFileSync(join(STATE, "seeded"), new Date().toISOString());
}
const SESSION = `site-analytics-${randomBytes(16).toString("hex")}`;
localD1({ persistTo: STATE, quiet: true }).apply("a session", [
  `INSERT INTO sessions (id, person, created_at, expires_at) VALUES ('${SESSION}', '${OWNER}', '${new Date().toISOString()}', '${new Date(Date.now() + 864e5).toISOString()}')`,
]);

const PORT = await freePort(), INSPECT = await freePort();
const BLANK = ["DEV_LOGIN", "ANTHROPIC_API_KEY", "TYPESAFE_API_KEY", "GITHUB_SERVICE_TOKEN", "RESEND_API_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PUBLISHABLE_KEY",
  "GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_WEBHOOK_SECRET", "SUPPORT_NOTIFY_EMAIL", "LOCAL_AI_PREVIEW", "LOCAL_UPSTREAM", "TROV_SELF_HOSTED"];
const vars = { ...Object.fromEntries(BLANK.map((k) => [k, ""])), COOKIE_SECRET, TROV_KEK: randomBytes(32).toString("base64"), NOTIFICATIONS_MODE: "local", PUBLIC_ORIGIN: SITE,
  GITHUB_CLIENT_ID: "e2e", GITHUB_CLIENT_SECRET: "e2e", GOOGLE_CLIENT_ID: "e2e", GOOGLE_CLIENT_SECRET: "e2e" };
say(`starting wrangler dev on :${PORT}…`);
let log = "";
server = spawn("npx", ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(PORT), "--inspector-port", String(INSPECT), "--persist-to", STATE,
  ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])], { detached: true, stdio: ["ignore", "pipe", "pipe"], env: ENV });
for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { log = (log + d).slice(-4000); });
for (let i = 0; ; i++) {
  try { if ((await fetch(`http://127.0.0.1:${PORT}/robots.txt`, { signal: AbortSignal.timeout(2000) })).ok) break; } catch { /* not up yet */ }
  if (i > 90) { console.error(`site-analytics: wrangler dev did not answer.\n${log}`); process.exit(2); }
  await sleep(1000);
}

// ── 3. the front: every host name the browser asks for ───────────────────────
/** The run in progress: what the front sees goes here. One flow at a time. */
let now = null;
const readBody = async (req) => { const parts = []; for await (const c of req) parts.push(c); return Buffer.concat(parts); };
async function answer(req, res) {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  const url = new URL(req.url, `https://${host}`);
  const body = await readBody(req);
  const run = now;
  if (!run) return void res.writeHead(503).end();
  if (host === PH) {
    let event = null;
    try { event = JSON.parse(body.toString("utf8")); } catch { /* reported by the shape check */ }
    run.sent.push({ path: url.pathname, method: req.method, headers: req.headers, text: body.toString("utf8"), event });
    if (VERBOSE) console.log(`      → ${event?.event ?? "?"} ${JSON.stringify(event?.properties ?? body.toString("utf8"))}`);
    if (run.opts.block) return void req.socket.destroy();
    return void res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" }).end('{"status":1}');
  }
  if (!run.hosts.has(host)) { run.escaped.push(`${req.method} ${url.href}`); return void res.writeHead(502).end(); }
  if (url.pathname === "/auth/login" || url.pathname === "/auth/google/login") {
    run.auth.push(url.pathname);
    // No one goes to GitHub or Google. 204 keeps the page where it is; a flow may answer with a finished sign-in.
    return void (run.opts.signIn ? res.writeHead(302, run.opts.signIn(url.pathname)) : res.writeHead(204)).end();
  }
  // The billing route, which this server has no Stripe settings for: signed out it asks for a provider on the landing page
  // (`billingAskHref`), and with one picked (`via`, the dialog's Pro buttons) it goes on to that provider.
  if (url.pathname === "/billing/start") {
    if (!url.searchParams.has("via")) return void res.writeHead(302, { location: `/?start=${url.searchParams.get("plan")}` }).end();
    run.auth.push(`${url.pathname} ${url.searchParams.get("via")}`);
    return void res.writeHead(204).end();
  }
  const headers = { ...req.headers, host: `127.0.0.1:${PORT}`, "accept-encoding": "identity" };
  delete headers["if-none-match"];
  const up = http.request({ host: "127.0.0.1", port: PORT, path: req.url, method: req.method, headers }, async (r) => {
    let out = await readBody(r);
    const h = { ...r.headers };
    if (run.off && /javascript/.test(h["content-type"] ?? "")) {
      const js = out.toString("utf8"), edited = js.replace(new RegExp(`(["'\`])${KEY}\\1`, "g"), '""');
      if (edited !== js) { run.emptied = true; out = Buffer.from(edited); }
    }
    delete h["transfer-encoding"]; delete h.connection;
    h["content-length"] = String(out.length);
    if (h.location) h.location = h.location.replace(`http://127.0.0.1:${PORT}`, `https://${req.headers.host}`);
    if (r.statusCode === 204 || r.statusCode === 304) delete h["content-length"];
    res.writeHead(r.statusCode, h).end(out);
  });
  up.on("error", (e) => { run.escaped.push(`the local server failed: ${req.method} ${url.pathname} ${e.message}`); res.writeHead(502).end(); });
  up.end(body);
}
const pem = join(WORK, "front.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=site-analytics-e2e", "-keyout", pem, "-out", `${pem}.crt`], { stdio: "ignore" });
front = https.createServer({ key: readFileSync(pem), cert: readFileSync(`${pem}.crt`) }, (req, res) => { answer(req, res).catch(() => { try { res.writeHead(502).end(); } catch { /* gone */ } }); });
await new Promise((done) => front.listen(0, "127.0.0.1", done));
const FRONT = front.address().port;

// ── 4. the browser ───────────────────────────────────────────────────────────
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
/** The machine's own Playwright first (its browser is there), then the repository's. */
async function launch(options) {
  let why = null;
  for (const from of ["/", import.meta.url]) {
    try { return await createRequire(from === "/" ? join(tmpdir(), "x.js") : from)("playwright").chromium.launch(options); } catch (e) { why = e; }
  }
  console.error(`site-analytics: no Chromium could be started. ${why?.message ?? ""}`);
  process.exit(2);
}
browser = await launch({ args: [
  "--disable-blink-features=AutomationControlled", "--no-proxy-server", `--user-agent=${UA}`,
  `--host-resolver-rules=MAP * 127.0.0.1:${FRONT}, EXCLUDE 127.0.0.1, EXCLUDE localhost`,
] });

const results = [];
function check(name, pass, evidence = "") {
  results.push({ name, pass });
  console.log(`  ${pass ? "pass" : "FAIL"}  ${name}${pass || !evidence ? "" : `\n          ${String(evidence).slice(0, 1200)}`}`);
  return pass;
}
const until = async (test, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await test()) return true; return !!(await test()); };

/** One run of a flow in a browser of its own. */
async function runOnce(flow, off) {
  const run = { off, opts: flow.opts ?? {}, hosts: new Set(["trov.dev", "localhost", ...(flow.opts?.hosts ?? [])]), sent: [], escaped: [], auth: [], errors: [], writes: new Set(), kept: new Set(), webdriver: null, emptied: false, broke: null };
  now = run;
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, userAgent: UA, viewport: { width: 1280, height: 860 }, serviceWorkers: "block" });
  // Every write to the browser's storage, even one that is taken away again.
  await ctx.exposeBinding("__wrote", (_s, what) => { run.writes.add(what); });
  await ctx.addInitScript(({ gpc, dnt }) => {
    const wrote = window.__wrote;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { void wrote(`${this === window.localStorage ? "localStorage" : "sessionStorage"} ${k}`); return set.call(this, k, v); };
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...a) { void wrote(`indexedDB ${a[0]}`); return open.apply(this, a); };
    const jar = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
    Object.defineProperty(Document.prototype, "cookie", { ...jar, set(v) { void wrote(`cookie ${String(v).split("=")[0]}`); jar.set.call(this, v); } });
    if (gpc) Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { configurable: true, get: () => true });
    if (dnt) Object.defineProperty(Navigator.prototype, "doNotTrack", { configurable: true, get: () => "1" });
  }, { gpc: !!run.opts.gpc, dnt: !!run.opts.dnt });
  if (run.opts.session) await ctx.addCookies([{ name: "session", value: seal(SESSION, COOKIE_SECRET), domain: "trov.dev", path: "/", secure: true, httpOnly: true, sameSite: "Lax" }]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (e) => run.errors.push(`${page.url()}: ${e.message}`));
  const t = {
    run, page, ctx,
    events: (name) => run.sent.map((s) => s.event).filter((e) => e && (!name || e.event === name)),
    /** Wait for the n-th event of a name (with the key only: the other run sends none). */
    async sent(name, n = 1) { if (!off && !run.opts.silent) await until(() => t.events(name).length >= n, 5000); },
    async keep() {
      run.webdriver ??= await page.evaluate(() => navigator.webdriver);
      const found = await page.evaluate(async () => [
        ...Object.keys(localStorage).map((k) => `localStorage ${k}`), ...Object.keys(sessionStorage).map((k) => `sessionStorage ${k}`),
        ...(await indexedDB.databases()).map((d) => `indexedDB ${d.name}`),
        ...(await caches.keys()).map((k) => `cache ${k}`),
      ]);
      for (const f of [...found, ...(await ctx.cookies()).map((c) => `cookie ${c.name}`)]) run.kept.add(f);
    },
    async open(url, referer) {
      await page.goto(url.startsWith("http") ? url : `${SITE}${url}`, { waitUntil: "load", ...(referer ? { referer } : {}) });
      await page.waitForLoadState("networkidle").catch(() => undefined);
    },
    /** Move inside the app, and be sure it drew the screen. */
    async screen(hash, name = hash) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForSelector(`#app > [data-screen="${name}"]`);
      await sleep(400);
    },
    async leave() { await t.keep(); await page.goto("about:blank"); await sleep(500); },
  };
  try { await flow.steps(t); } catch (e) { run.broke = e; if (arg("--work")) await page.screenshot({ path: join(WORK, "broke.png") }).catch(() => undefined); }
  await sleep(700); // a late request belongs to this run
  if (page.url().startsWith("http")) await t.keep().catch(() => undefined);
  await ctx.close();
  await sleep(200);
  now = null;
  return t;
}

const EVENTS = { $pageview: [], $pageleave: ["$prev_pageview_pathname", "$prev_pageview_duration", "$prev_pageview_max_content_percentage"], signup_opened: ["mode", "plan"],
  signup_provider_chosen: ["provider", "mode", "plan"], signup_completed: ["provider"], demo_screen_viewed: ["screen"], demo_signup_clicked: [] };
const COMMON = ["$cookieless_mode", "$process_person_profile", "$raw_user_agent", "$host", "$pathname", "$current_url", "$referrer", "$referring_domain", "$device_type", "$viewport_width", "$lib",
  "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
/** What is wrong with a request, or null: only the events and the fields site-analytics.ts names. */
function shapeProblem(s) {
  const e = s.event;
  if (s.method !== "POST" || s.path !== "/i/v0/e/") return `${s.method} ${s.path}`;
  if (!e) return `not JSON: ${s.text.slice(0, 200)}`;
  if (!(e.event in EVENTS)) return `unknown event ${e.event}`;
  const extra = Object.keys(e.properties).filter((k) => !COMMON.includes(k) && !EVENTS[e.event].includes(k));
  if (extra.length) return `${e.event} carries ${extra.join(", ")}`;
  if (e.api_key !== KEY || e.distinct_id !== "$posthog_cookieless" || e.properties.$cookieless_mode !== true) return `${e.event} is not cookieless`;
  if (s.headers.cookie || s.headers.referer) return `${e.event} was sent with a ${s.headers.cookie ? "cookie" : "referrer"}`;
  return null;
}

async function runFlow(flow) {
  if (ONLY && !flow.name.includes(ONLY)) return;
  console.log(`\n${flow.name}`);
  const c = (name, pass, evidence) => check(`${flow.name}: ${name}`, pass, evidence);
  const on = await runOnce(flow, false), without = await runOnce(flow, true);
  const { run } = on;
  c("the steps could be done", !run.broke && !without.run.broke, `with the key: ${run.broke?.message ?? "fine"}; without: ${without.run.broke?.message ?? "fine"}`);
  c("navigator.webdriver is false", run.webdriver === false, `it is ${run.webdriver}`);
  if (flow.checks) {
    try { flow.checks(on, c); } catch (e) { c("its checks could be read", false, e.message); }
  }
  if (run.opts.silent) c("zero requests to PostHog", run.sent.length === 0, run.sent.map((s) => s.text).join("\n"));
  else {
    const bad = run.sent.map(shapeProblem).filter(Boolean);
    c("every request is one of the known events, with known fields only", run.sent.length > 0 && bad.length === 0, run.sent.length ? bad.join("; ") : "nothing was sent");
    c("the empty key was in force in the comparison run", without.run.emptied, "no script carried the key");
  }
  c("zero requests with an empty key", without.run.sent.length === 0, without.run.sent.map((s) => s.text).join("\n"));
  const secrets = [...Object.values(SECRET), OWNER, ORG, ...(flow.secrets?.() ?? [])].map((s) => s.toLowerCase());
  const leaked = run.sent.flatMap((s) => { const all = decodeURIComponent(JSON.stringify([s.path, s.headers, s.text]).replace(/%(?![0-9a-f]{2})/gi, "%25")).toLowerCase(); return secrets.filter((x) => all.includes(x)).map((x) => `"${x}" in ${s.text}`); });
  if (!run.opts.silent) c("no name, handle, email, organization, query or hash in a request", leaked.length === 0, leaked.join("\n"));
  // A new person's handle is another in each run, and it may be in a key.
  const flat = (r) => [...new Set([...r.kept, ...[...r.writes].map((w) => `written: ${w}`)].map((k) => k.replace(/zorb[a-z]*-[0-9a-f]{6}-\d+/g, "<handle>")))].sort();
  const base = flat(without.run), extra = flat(run).filter((k) => !base.includes(k));
  c("no cookie or storage that is not there without counting", extra.length === 0, extra.join(", "));
  c("no uncaught error", run.errors.length === 0, run.errors.join("; "));
  c("nothing else tried to leave this machine", run.escaped.length + without.run.escaped.length === 0, [...run.escaped, ...without.run.escaped].join("; "));
}

// ── 5. the flows ─────────────────────────────────────────────────────────────
const only = (e, want) => !!e && Object.entries(want).every(([k, v]) => e.properties[k] === v);
const list = (t) => t.events().map((e) => `${e.event} ${JSON.stringify(e.properties)}`).join("\n          ") || "no events";
const names = (t) => t.events().map((e) => e.event);
const provider = (which) => `[role="dialog"] [data-act="${which === "google" ? "signInGoogle" : "signIn"}"]`;
const views = (t, path) => t.events("$pageview").filter((e) => e.properties.$pathname === path);
const leaves = (t, path) => t.events("$pageleave").filter((e) => e.properties.$pathname === path && e.properties.$prev_pageview_pathname === path);

/** A new person, another in each run: `/auth/login` answers as the callback does after GitHub or Google. */
let seq = 0;
const people = [];
function newPerson(which) {
  const n = `${RUN}-${++seq}`;
  const p = { provider: which, subject: which === "github" ? `zorblogin-${n}` : `1000${parseInt(RUN, 16)}${seq}`, label: which === "github" ? `zorblogin-${n}` : `quillon-${n}@example.com`,
    email: `quillon-${n}@example.com`, name: `Quillon Zorblatt ${n}`, avatar_url: null, uid: which === "github" ? `${parseInt(RUN, 16)}${seq}` : null, handle: `zorb-${n}` };
  people.push(p);
  return p;
}
const signInAs = (which) => () => {
  const { handle, ...p } = newPerson(which);
  const payload = Buffer.from(JSON.stringify({ ...p, suggested_handle: handle, exp: Date.now() + 600_000 })).toString("base64url");
  return { location: "/#onboard", "set-cookie": `onboard=${seal(payload, `onboard:${COOKIE_SECRET}`)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600` };
};
const personal = () => people.flatMap((p) => [p.handle, p.label, p.email, p.name, p.subject]).concat("quillon", "zorb");

const flows = [
  {
    name: "landing",
    async steps(t) {
      await t.open(`/?utm_source=hackernews&utm_medium=social&utm_campaign=launch&ref=showhn&token=${SECRET.query}#${SECRET.hash}`, `https://news.ycombinator.com/item?id=${SECRET.referrer}`);
      await t.sent("$pageview");
      await t.page.click('[data-field="navStart"]');
      await t.sent("signup_opened");
      await t.page.click(provider("github"));
      await until(() => t.run.auth.length === 1);
      await t.sent("signup_provider_chosen");
      await t.page.click(provider("google"));
      await until(() => t.run.auth.length === 2);
      await t.sent("signup_provider_chosen", 2);
      await t.keep();
      await t.page.keyboard.press("Escape");
      await t.page.waitForSelector('[role="dialog"]', { state: "detached" });
      await t.page.click('[data-field="navSignIn"]');
      await t.sent("signup_opened", 2);
      await t.leave();
      await t.sent("$pageleave");
    },
    checks(t, c) {
      const v = t.events("$pageview")[0];
      c("one $pageview", t.events("$pageview").length === 1, list(t));
      c("its campaign", only(v, { utm_source: "hackernews", utm_medium: "social", utm_campaign: "launch" }), list(t));
      c("its path and address: the campaign parameters and nothing else", only(v, { $pathname: "/", $current_url: `${SITE}/?utm_source=hackernews&utm_medium=social&utm_campaign=launch&ref=showhn` }), list(t));
      c("its referrer is the origin alone", only(v, { $referrer: "https://news.ycombinator.com/", $referring_domain: "news.ycombinator.com" }), list(t));
      const o = t.events("signup_opened"), p = t.events("signup_provider_chosen");
      c("opening Get started, then Sign in, sends signup_opened for each", o.length === 2 && only(o[0], { mode: "signup", plan: "free" }) && only(o[1], { mode: "signin", plan: "free" }), list(t));
      c("each provider pressed sends signup_provider_chosen", t.run.auth.join() === "/auth/login,/auth/google/login" && p.length === 2 && only(p[0], { provider: "github", mode: "signup", plan: "free" }) && only(p[1], { provider: "google", mode: "signup", plan: "free" }), `${t.run.auth}\n${list(t)}`);
      c("one $pageleave, last", leaves(t, "/").length === 1 && names(t).at(-1) === "$pageleave", list(t));
    },
  },
  {
    name: "pricing",
    async steps(t) {
      await t.open(`/pricing?utm_source=newsletter&token=${SECRET.query}`);
      await t.sent("$pageview");
      await t.page.mouse.wheel(0, 900);
      await sleep(300);
      await t.keep();
      await t.page.locator('a[href^="/billing/start?plan=team"]:visible').first().click();
      await t.page.waitForSelector('[data-field="signInProGithub"]');
      await t.sent("$pageview", 2);
      await t.sent("signup_opened");
      await t.page.click('[data-field="signInProGithub"]');
      await until(() => t.run.auth.length === 1);
      await t.sent("signup_provider_chosen");
      await t.page.click('[data-field="signInProGoogle"]');
      await until(() => t.run.auth.length === 2);
      await t.sent("signup_provider_chosen", 2);
      await t.leave();
      await t.sent("$pageleave", 2);
    },
    checks(t, c) {
      c("one $pageview, under /pricing, with its campaign", views(t, "/pricing").length === 1 && only(views(t, "/pricing")[0], { utm_source: "newsletter", $current_url: `${SITE}/pricing?utm_source=newsletter` }), list(t));
      c("one $pageleave from /pricing, with how far down it was read", leaves(t, "/pricing").length === 1 && leaves(t, "/pricing")[0].properties.$prev_pageview_max_content_percentage > 0, list(t));
      c("its Choose Pro opens the dialog on Pro, counted once", views(t, "/").length === 1 && t.events("signup_opened").length === 1 && only(t.events("signup_opened")[0], { mode: "signup", plan: "team" }), list(t));
      const p = t.events("signup_provider_chosen");
      c("each provider pressed on Pro sends signup_provider_chosen", t.run.auth.join() === "/billing/start github,/billing/start google" && p.length === 2 && only(p[0], { provider: "github", plan: "team" }) && only(p[1], { provider: "google", plan: "team" }), `went to ${t.run.auth.join(", ") || "nowhere"}; counted: ${names(t).join(", ")}`);
    },
  },
  {
    name: "demo",
    async steps(t) {
      await t.open("/demo/");
      await t.page.waitForSelector("#app > [data-screen]");
      await t.sent("$pageview");
      await t.sent("demo_screen_viewed");
      for (const s of ["tickets", "feed", "roadmap"]) await t.screen(s);
      await t.screen("tickets");
      await t.page.locator("#app").press("Escape").catch(() => undefined);
      await t.keep();
      await t.page.click('.demo-bar a[href="/?start=free"]');
      await t.page.waitForSelector(provider("github"));
      await t.sent("$pageview", 2);
      await t.sent("signup_opened");
      await t.leave();
      await t.sent("$pageleave", 2);
    },
    checks(t, c) {
      const seen = t.events("demo_screen_viewed").map((e) => e.properties.screen);
      c("one $pageview, under /demo/", views(t, "/demo/").length === 1, list(t));
      c("each screen is counted, by the app's name for it", ["tickets", "feed", "roadmap"].every((s) => seen.includes(s)) && seen.every((s) => /^[a-z]+$/.test(s)), seen.join(", ") || "none");
      c("no screen is counted twice in a row", seen.every((s, i) => s !== seen[i - 1]), seen.join(", "));
      c("Sign up sends demo_signup_clicked and one $pageleave before the landing page's own", t.events("demo_signup_clicked").length === 1 && leaves(t, "/demo/").length === 1, list(t));
      c("it lands on Get started, counted as the landing page", views(t, "/").length === 1 && only(t.events("signup_opened")[0], { mode: "signup", plan: "free" }), list(t));
    },
  },
  {
    name: "start=free",
    async steps(t) {
      await t.open(`/?start=free&utm_source=partner&token=${SECRET.query}`);
      await t.page.waitForSelector(provider("github"));
      await t.sent("signup_opened");
      await t.leave();
      await t.sent("$pageleave");
    },
    checks(t, c) {
      c("one $pageview, with the campaign", t.events("$pageview").length === 1 && only(views(t, "/")[0], { utm_source: "partner", $current_url: `${SITE}/?utm_source=partner` }), list(t));
      c("signup_opened once, on Free", t.events("signup_opened").length === 1 && only(t.events("signup_opened")[0], { mode: "signup", plan: "free" }), list(t));
    },
  },
  ...["github", "google"].map((which) => ({
    name: `sign-up (${which})`,
    opts: { signIn: signInAs(which) },
    secrets: personal,
    async steps(t) {
      await t.open(`/?token=${SECRET.query}`);
      await t.page.click('[data-field="navStart"]');
      await t.page.click(provider(which));
      await t.page.waitForSelector("#onb-handle");
      const me = people.at(-1);
      await t.sent("$pageview", 2);
      await t.page.fill("#onb-handle", me.handle);
      await t.page.fill("#onb-name", me.name);
      await t.page.click('[data-act="onbColor"] >> nth=2');
      await t.page.check("#onb-agree");
      await t.page.waitForSelector('[data-act="onbSubmit"]:not([disabled])');
      await t.keep();
      await t.page.click('[data-act="onbSubmit"]');
      await t.page.waitForSelector("#onb-handle", { state: "detached" });
      await t.sent("signup_completed");
      await sleep(500);
      t.done = t.events().length;
      // The new person's one organization is their Sample workspace: use it for a few screens.
      const orgs = await t.page.evaluate(() => fetch("/auth/me").then((r) => r.json()).then((m) => m.orgs.map((o) => o.slug)));
      people.at(-1).slug = orgs[0];
      await t.keep();
      await t.page.locator(`a[data-act="orgsSwitch"][data-arg="${orgs[0]}"]:visible`).first().click(); // no page load: the same page becomes the app
      await t.page.waitForSelector("#app > [data-screen]");
      await t.screen("tickets");
      for (const s of ["feed", "roadmap", "home"]) await t.screen(s);
      await t.leave();
    },
    checks(t, c) {
      c("the form is counted once, as /signup", views(t, "/signup").length === 1 && only(views(t, "/signup")[0], { $current_url: `${SITE}/signup` }), list(t));
      c("the provider and the page's end arrive although the page left", t.events("signup_provider_chosen").length === 1 && leaves(t, "/").length === 1, list(t));
      const done = t.events("signup_completed");
      c("completing it is counted exactly once, with its provider", done.length === 1 && only(done[0], { provider: which }), list(t));
      c("NOTHING is sent afterwards", done.length > 0 && names(t).at(-1) === "signup_completed" && t.events().length === t.done, list(t));
      const slugs = people.map((p) => p.slug).filter(Boolean);
      c("the new organization's address is in no request", slugs.length > 0 && !t.run.sent.some((s) => slugs.some((x) => s.text.includes(x))), slugs.join(", ") || "no organization was read");
    },
  })),
  {
    name: "sign-up form left unfinished",
    opts: { signIn: signInAs("github") },
    secrets: personal,
    async steps(t) {
      await t.open("/");
      await t.page.click('[data-field="navStart"]');
      await t.page.click(provider("github"));
      await t.page.waitForSelector("#onb-handle");
      await t.sent("$pageview", 2);
      await t.leave();
      await t.sent("$pageleave", 2);
    },
    checks(t, c) {
      c("the form and its end are counted, no completion", views(t, "/signup").length === 1 && leaves(t, "/signup").length === 1 && t.events("signup_completed").length === 0, list(t));
    },
  },
  {
    name: "signed in, using their organization",
    opts: { silent: true, session: true },
    async steps(t) {
      await t.open(`/${ORG}/?utm_source=hackernews`);
      await t.page.waitForSelector("#app > [data-screen]");
      for (const s of ["tickets", "feed", "roadmap", "library", "settings", "home"]) await t.screen(s);
      await t.keep();
      await t.open("/?utm_source=hackernews"); // the app shell, for someone with a session
      await t.page.waitForSelector("#app > [data-screen]");
      await t.page.evaluate(() => { location.hash = "site"; }); // the landing page, reopened inside the app
      await t.page.waitForSelector('[data-morph="landing"], [data-act="siteBack"]');
      await t.leave();
    },
  },
  ...[["/privacy", "h1"], ["/terms", "h1"], ["/docs/setup", "h1"], ["/no/such/page", "h1"]].map(([path, sel]) => ({
    name: `${path}${path === "/no/such/page" ? " (404)" : ""}`,
    opts: { silent: true },
    async steps(t) {
      await t.open(`${path}?utm_source=hackernews`);
      await t.page.waitForSelector(sel);
      await t.page.mouse.wheel(0, 600);
      await t.leave();
    },
  })),
  {
    name: "signed out at an organization's address",
    opts: { silent: true },
    async steps(t) {
      await t.open(`/${ORG}/?utm_source=hackernews#tickets`);
      await t.page.waitForSelector('[data-morph="landing"]');
      await t.page.click('[data-field="navStart"]');
      await t.page.click(provider("github"));
      await until(() => t.run.auth.length === 1);
      await t.leave();
    },
  },
  ...[
    ["on http://localhost", { base: () => `http://localhost:${PORT}` }],
    ["on https://localhost", { base: () => `https://localhost:${FRONT}` }],
    ["on https://trov.example.com", { base: () => "https://trov.example.com", hosts: ["trov.example.com"] }],
    ["with Do Not Track", { base: () => SITE, dnt: true }],
    ["with Global Privacy Control", { base: () => SITE, gpc: true }],
  ].map(([name, { base, ...opts }]) => ({
    name,
    opts: { silent: true, ...opts },
    async steps(t) {
      await t.open(`${base()}/?utm_source=hackernews`);
      if (!name.startsWith("on http:")) { // there the sign-in route is the real server's
        await t.page.click('[data-field="navStart"]');
        await t.page.click(provider("github"));
        await until(() => t.run.auth.length === 1);
      }
      await t.keep();
      await t.open(`${base()}/pricing`);
      await t.open(`${base()}/demo/`);
      await t.page.waitForSelector("#app > [data-screen]");
      await t.screen("tickets");
      await t.leave();
    },
  })),
  {
    name: "PostHog blocked",
    opts: { block: true, signIn: signInAs("github") },
    secrets: personal,
    async steps(t) {
      await t.open("/pricing");
      await t.open("/demo/");
      await t.page.waitForSelector("#app > [data-screen]");
      await t.screen("tickets");
      await t.keep();
      await t.page.click('.demo-bar a[href="/?start=free"]');
      await t.page.click(provider("github"));
      await t.page.waitForSelector("#onb-handle");
      await t.page.check("#onb-agree");
      await t.page.click('[data-act="onbSubmit"]:not([disabled])');
      await t.page.waitForSelector("#onb-handle", { state: "detached" });
      await t.leave();
    },
    checks(t, c) {
      c("the pages tried and were refused, and signing up still worked", t.events("$pageview").length >= 4 && t.events("signup_completed").length >= 1, list(t));
    },
  },
];

for (const flow of flows) await runFlow(flow);
await browser.close();
front.closeAllConnections?.();
front.close();
const failed = results.filter((r) => !r.pass);
console.log(`\nsite-analytics: ${results.length - failed.length} passed, ${failed.length} failed.${arg("--work") ? ` Kept in ${WORK}.` : ""}`);
for (const f of failed) console.log(`  FAIL  ${f.name}`);
process.exit(failed.length || !results.length ? 1 : 0);
