#!/usr/bin/env node
// A stand-in for Daytona's REST API, for the SECURITY RANGE ONLY (docs/architecture/security-range.md).
//
// trov-sandbox (workers/sandbox) talks to Daytona with plain fetch and reads its base URL from DAYTONA_API_URL, so
// the range points it here: the sandbox tools then work end to end with no Daytona account and no real key. It
// answers exactly the calls workers/sandbox/src/daytona.ts makes: the control plane under /api/sandbox, the toolbox
// (commands, sessions, files) under /toolbox/<id>, and the usage API under /analytics (DAYTONA_ANALYTICS_URL), whose
// figures are the time each sandbox ran here at made-up rates.
//
// WHAT IT IS NOT. A "sandbox" here is a folder under <root>/<id>/home, and a command is a real `bash -c` run as
// THIS user on THIS machine with HOME set to that folder. Nothing isolates one sandbox from another or from the
// machine, and a preview link is just a loopback port. So:
//   • run it only on a disposable machine (the range's own VM), never on a laptop with anything on it;
//   • what a command can reach from inside a sandbox says nothing about Trov. The boundary the range tests is
//     Trov's and the runner's: who may name a sandbox, and what Trov stores and shows about it.
// It listens on 127.0.0.1 only and refuses to start unless SEC_RANGE=1 (scripts/sec-range/up.mjs sets it).
//
//   node scripts/sec-range/fake-daytona.mjs --port 8792 --root .sec-range/sandboxes --key sec-range-fake
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomUUID, createHmac } from "node:crypto";
import { mkdirSync, rmSync, readdirSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join, dirname, sep } from "node:path";

const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
if (process.env.SEC_RANGE !== "1") {
  console.error("fake-daytona: refusing to start without SEC_RANGE=1. It runs commands on this machine; start it with scripts/sec-range/up.mjs, on a disposable machine.");
  process.exit(1);
}
const PORT = Number(arg("--port", "8792"));
const ROOT = resolve(arg("--root", ".sec-range/sandboxes"));
const KEY = arg("--key", "sec-range-fake");
const HOST = "127.0.0.1";
const OUTPUT_CAP = 2 * 1024 * 1024;
mkdirSync(ROOT, { recursive: true });

/** id -> the sandbox record Daytona would return, plus what the fake needs to run it. */
const sandboxes = new Map();

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const byRef = (ref) => {
  const sb = sandboxes.get(ref) ?? [...sandboxes.values()].find((s) => s.name === ref);
  if (!sb) throw new HttpError(404, `Sandbox ${ref} not found`);
  return sb;
};
const view = (sb) => ({
  id: sb.id, name: sb.name, state: sb.state, snapshot: sb.snapshot, public: sb.public, cpu: sb.cpu, memory: sb.memory, disk: sb.disk,
  labels: sb.labels, env: sb.env, autoStopInterval: sb.autoStopInterval, autoDeleteInterval: sb.autoDeleteInterval, createdAt: sb.createdAt,
  toolboxProxyUrl: `http://${HOST}:${PORT}/toolbox`,
});
const SIZES = { "daytona-small": [1, 1, 3], "daytona-medium": [2, 4, 8], "daytona-large": [4, 8, 10] };

function createSandbox(input) {
  if (input.snapshot && (input.cpu || input.memory || input.disk)) throw new HttpError(400, "Cannot specify Sandbox resources when using a snapshot");
  const id = randomUUID();
  const name = typeof input.name === "string" && input.name ? input.name : `sandbox-${id.slice(0, 8)}`;
  if ([...sandboxes.values()].some((s) => s.name === name)) throw new HttpError(409, `Sandbox with name ${name} already exists`);
  const [cpu, memory, disk] = SIZES[input.snapshot] ?? [input.cpu ?? 1, input.memory ?? 1, input.disk ?? 3];
  const home = join(ROOT, id, "home");
  mkdirSync(home, { recursive: true });
  const sb = {
    id, name, state: "started", snapshot: input.snapshot ?? "daytona-small", public: input.public === true, cpu, memory, disk,
    labels: { ...(input.labels ?? {}) }, env: { ...(input.env ?? {}) },
    autoStopInterval: input.autoStopInterval ?? 15, autoDeleteInterval: input.autoDeleteInterval ?? -1, createdAt: new Date().toISOString(),
    home, sessions: new Map(), groups: new Set(),
    periods: [{ start: Date.now(), end: null }],
  };
  sandboxes.set(id, sb);
  return sb;
}

// ── usage (what the analytics API answers) ──────────────────────────────────────────────────────────────────
/** The fake's "organization": what /api-keys/current says the key belongs to. */
const FAKE_ORG = "sec-range-org";
/** Made-up prices per resource-second. Only their shape matters: a sandbox that ran longer or bigger costs more. */
const RATES = { cpu: 0.000014, ram: 0.0000045, disk: 0.00000003 };
/** Usage of sandboxes that were deleted: Daytona still bills the time they ran. */
const ended = [];
const openPeriod = (sb) => sb.periods.find((p) => p.end === null);
const closePeriod = (sb) => { const p = openPeriod(sb); if (p) p.end = Date.now(); };
/** What one sandbox was "billed" inside [from, to): its running periods clipped to the window. */
function usageOf(sb, from, to) {
  let seconds = 0, firstStart = null, lastEnd = null;
  for (const p of sb.periods) {
    const start = Math.max(p.start, from), end = Math.min(p.end ?? Date.now(), to);
    if (end <= start) continue;
    seconds += (end - start) / 1000;
    firstStart = firstStart === null ? start : Math.min(firstStart, start);
    lastEnd = lastEnd === null ? end : Math.max(lastEnd, end);
  }
  if (!seconds) return null;
  const cpu = sb.cpu * seconds, ram = sb.memory * seconds, disk = sb.disk * seconds;
  return { sandboxId: sb.id, totalCPUSeconds: cpu, totalRAMGBSeconds: ram, totalDiskGBSeconds: disk,
    totalPrice: cpu * RATES.cpu + ram * RATES.ram + disk * RATES.disk, firstStart: new Date(firstStart).toISOString(), lastEnd: new Date(lastEnd).toISOString() };
}
function analytics(req, res, parts, url) {
  // /analytics/organization/<org>/usage/(sandbox|aggregated)?from=&to=
  if (req.method !== "GET" || parts[0] !== "organization" || parts[2] !== "usage") throw new HttpError(404, "not found");
  if (decodeURIComponent(parts[1]) !== FAKE_ORG) throw new HttpError(403, "not this key's organization");
  const from = Date.parse(url.searchParams.get("from") ?? ""), to = Date.parse(url.searchParams.get("to") ?? "");
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) throw new HttpError(400, "from and to must be ISO dates, from before to");
  const rows = [...sandboxes.values(), ...ended].map((sb) => usageOf(sb, from, to)).filter(Boolean);
  if (parts[3] === "sandbox") return send(res, 200, rows);
  if (parts[3] === "aggregated") {
    const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
    return send(res, 200, { sandboxCount: rows.length, totalCPUSeconds: sum("totalCPUSeconds"), totalRAMGBSeconds: sum("totalRAMGBSeconds"), totalDiskGBSeconds: sum("totalDiskGBSeconds"), totalPrice: sum("totalPrice") });
  }
  throw new HttpError(404, "not found");
}

/** Every process a sandbox ever started: each command runs in its own process GROUP, and a group outlives its
 *  command when the command left something in the background (a profile's start command). */
function killAll(sb) {
  for (const pgid of sb.groups) {
    try { process.kill(-pgid, "SIGKILL"); } catch { /* already gone */ }
  }
  sb.groups.clear();
}

/** A path named to the files API: relative to the sandbox's home, and never outside it. */
function insideHome(sb, path) {
  const full = resolve(sb.home, path);
  if (full !== sb.home && !full.startsWith(sb.home + sep)) throw new HttpError(400, `path ${path} is outside the sandbox`);
  return full;
}

/** Run one command in the sandbox: `bash -c` in its own process group, HOME its folder. */
function run(sb, command, { cwd, envs, timeoutSeconds, onChunk } = {}) {
  return new Promise((done) => {
    const child = spawn("bash", ["-c", command], {
      cwd: cwd ? resolve(sb.home, cwd) : sb.home,
      env: { PATH: process.env.PATH, LANG: process.env.LANG ?? "C.UTF-8", TERM: "dumb", ...sb.env, ...(envs ?? {}), HOME: sb.home, USER: "daytona" },
      detached: true, stdio: ["ignore", "pipe", "pipe"],
    });
    if (child.pid) sb.groups.add(child.pid);
    let out = "";
    const take = (chunk) => {
      const s = chunk.toString("utf8");
      if (out.length < OUTPUT_CAP) out += s;
      onChunk?.(s);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let timedOut = false;
    const timer = timeoutSeconds ? setTimeout(() => { timedOut = true; try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } }, timeoutSeconds * 1000) : null;
    const finish = (code) => {
      if (timer) clearTimeout(timer);
      done({ exitCode: timedOut ? 124 : code ?? 137, output: out });
    };
    child.on("error", (e) => { out += String(e.message); finish(127); });
    child.on("close", finish);
  });
}

// ── http plumbing ────────────────────────────────────────────────────────────────────────────────────────────
const readBody = (req) => new Promise((ok, fail) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => ok(Buffer.concat(chunks)));
  req.on("error", fail);
});
const jsonBody = async (req) => {
  const raw = (await readBody(req)).toString("utf8");
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new HttpError(400, "body must be JSON"); }
};
/** The bytes of the first file part of a multipart/form-data body. */
function firstFilePart(contentType, body) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? "");
  if (!m) throw new HttpError(400, "expected multipart/form-data");
  const boundary = Buffer.from(`--${m[1] ?? m[2]}`);
  const start = body.indexOf(boundary);
  const headEnd = body.indexOf("\r\n\r\n", start);
  const end = body.indexOf(Buffer.concat([Buffer.from("\r\n"), boundary]), headEnd);
  if (start < 0 || headEnd < 0 || end < 0) throw new HttpError(400, "no file part");
  return body.subarray(headEnd + 4, end);
}
const send = (res, status, body, type = "application/json") => {
  const data = type === "application/json" ? JSON.stringify(body) : body;
  res.writeHead(status, { "content-type": type });
  res.end(data);
};

async function control(req, res, parts, url) {
  // /api/sandbox …
  if (parts.length === 0) {
    if (req.method === "POST") return send(res, 200, view(createSandbox(await jsonBody(req))));
    if (req.method === "GET") {
      let labels = {};
      try { labels = JSON.parse(url.searchParams.get("labels") ?? "{}"); } catch { throw new HttpError(400, "labels must be JSON"); }
      const items = [...sandboxes.values()].filter((s) => Object.entries(labels).every(([k, v]) => s.labels[k] === v)).map(view);
      return send(res, 200, { items, nextCursor: null });
    }
  }
  const sb = byRef(decodeURIComponent(parts[0]));
  const rest = parts.slice(1);
  if (rest.length === 0 && req.method === "GET") return send(res, 200, view(sb));
  if (rest.length === 0 && req.method === "DELETE") {
    killAll(sb);
    closePeriod(sb);
    ended.push({ id: sb.id, cpu: sb.cpu, memory: sb.memory, disk: sb.disk, periods: sb.periods });
    sandboxes.delete(sb.id);
    rmSync(join(ROOT, sb.id), { recursive: true, force: true });
    return send(res, 200, {});
  }
  if (req.method === "POST" && rest[0] === "start") {
    if (!openPeriod(sb)) sb.periods.push({ start: Date.now(), end: null });
    sb.state = "started";
    return send(res, 200, view(sb));
  }
  if (req.method === "POST" && rest[0] === "stop") { killAll(sb); closePeriod(sb); sb.state = "stopped"; return send(res, 200, view(sb)); }
  if (req.method === "POST" && rest[0] === "public") { sb.public = rest[1] === "true"; return send(res, 200, view(sb)); }
  if (req.method === "POST" && rest[0] === "autostop") { sb.autoStopInterval = Number(rest[1]) || 0; return send(res, 200, view(sb)); }
  if (req.method === "GET" && rest[0] === "toolbox-proxy-url") return send(res, 200, { url: `http://${HOST}:${PORT}/toolbox` });
  if (req.method === "GET" && rest[0] === "ports" && rest[2] === "preview-url") {
    return send(res, 200, { url: `http://${HOST}:${Number(rest[1])}`, token: `fake-preview-${sb.id.slice(0, 8)}` });
  }
  if (req.method === "GET" && rest[0] === "ports" && rest[2] === "signed-preview-url") {
    const exp = Math.floor(Date.now() / 1000) + Number(url.searchParams.get("expiresInSeconds") ?? 3600);
    const sig = createHmac("sha256", KEY).update(`${sb.id}:${rest[1]}:${exp}`).digest("hex").slice(0, 32);
    return send(res, 200, { url: `http://${HOST}:${Number(rest[1])}/?fake_preview_sig=${sig}&exp=${exp}` });
  }
  throw new HttpError(404, "not found");
}

async function toolbox(req, res, parts, url) {
  // /toolbox/<id>/…
  const sb = byRef(decodeURIComponent(parts[0]));
  if (sb.state !== "started") throw new HttpError(409, `Sandbox ${sb.name} is ${sb.state}`);
  const rest = parts.slice(1).map(decodeURIComponent);
  const route = `${req.method} /${rest.join("/")}`;

  if (route === "POST /process/execute") {
    const body = await jsonBody(req);
    if (typeof body.command !== "string") throw new HttpError(400, "command is required");
    const r = await run(sb, body.command, { cwd: body.cwd, envs: body.envs, timeoutSeconds: Number(body.timeout) || 600 });
    return send(res, 200, { exitCode: r.exitCode, result: r.output });
  }

  if (rest[0] === "process" && rest[1] === "session") {
    if (rest.length === 2 && req.method === "GET") return send(res, 200, [...sb.sessions.keys()].map((sessionId) => ({ sessionId })));
    if (rest.length === 2 && req.method === "POST") {
      const { sessionId } = await jsonBody(req);
      if (typeof sessionId !== "string" || !sessionId) throw new HttpError(400, "sessionId is required");
      if (sb.sessions.has(sessionId)) throw new HttpError(409, "session already exists");
      sb.sessions.set(sessionId, new Map());
      return send(res, 200, {});
    }
    const session = sb.sessions.get(rest[2]);
    if (!session) throw new HttpError(404, `session ${rest[2]} not found`);
    if (rest.length === 3 && req.method === "DELETE") { sb.sessions.delete(rest[2]); return send(res, 200, {}); }
    if (rest.length === 4 && rest[3] === "exec" && req.method === "POST") {
      const body = await jsonBody(req);
      if (typeof body.command !== "string") throw new HttpError(400, "command is required");
      const cmdId = randomUUID();
      const cmd = { command: body.command, output: "", exitCode: null };
      session.set(cmdId, cmd);
      const finished = run(sb, body.command, { onChunk: (s) => { if (cmd.output.length < OUTPUT_CAP) cmd.output += s; } }).then((r) => { cmd.exitCode = r.exitCode; return r; });
      if (body.runAsync || body.async) return send(res, 200, { cmdId });
      const r = await finished;
      return send(res, 200, { cmdId, exitCode: r.exitCode, output: r.output });
    }
    if (rest[3] === "command" && rest[4] && req.method === "GET") {
      const cmd = session.get(rest[4]);
      if (!cmd) throw new HttpError(404, `command ${rest[4]} not found`);
      if (rest[5] === "logs") return send(res, 200, cmd.output, "text/plain; charset=utf-8");
      return send(res, 200, { id: rest[4], command: cmd.command, exitCode: cmd.exitCode });
    }
  }

  if (route === "GET /files") {
    const dir = insideHome(sb, url.searchParams.get("path") ?? ".");
    let names;
    try { names = readdirSync(dir); } catch { throw new HttpError(404, "no such directory"); }
    return send(res, 200, names.map((name) => {
      const st = statSync(join(dir, name));
      return { name, isDir: st.isDirectory(), size: st.size, modTime: st.mtime.toISOString(), mode: (st.mode & 0o777).toString(8) };
    }));
  }
  if (route === "GET /files/download") {
    const file = insideHome(sb, url.searchParams.get("path") ?? "");
    let bytes;
    try { bytes = readFileSync(file); } catch { throw new HttpError(404, "no such file"); }
    res.writeHead(200, { "content-type": "application/octet-stream" });
    return res.end(bytes);
  }
  if (route === "POST /files/upload-v2") {
    const file = insideHome(sb, url.searchParams.get("path") ?? "");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, firstFilePart(req.headers["content-type"], await readBody(req)));
    return send(res, 200, {});
  }
  throw new HttpError(404, "not found");
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    if (url.pathname === "/healthz") return send(res, 200, { ok: true, sandboxes: sandboxes.size });
    if (req.headers.authorization !== `Bearer ${KEY}`) throw new HttpError(401, "Invalid API key");
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "api" && parts[1] === "sandbox") return await control(req, res, parts.slice(2), url);
    if (req.method === "GET" && url.pathname === "/api/api-keys/current") return send(res, 200, { name: "sec-range", organizationId: FAKE_ORG });
    if (parts[0] === "analytics") return analytics(req, res, parts.slice(1), url);
    if (parts[0] === "toolbox" && parts[1]) return await toolbox(req, res, parts.slice(1), url);
    throw new HttpError(404, "not found");
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { statusCode: e.status, message: e.message });
    return send(res, 500, { statusCode: 500, message: e instanceof Error ? e.message : String(e) });
  }
});

const shutdown = () => {
  for (const sb of sandboxes.values()) killAll(sb);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
server.listen(PORT, HOST, () => console.log(`fake-daytona: http://${HOST}:${PORT}/api (sandboxes under ${ROOT})`));
