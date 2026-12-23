#!/usr/bin/env node
// `pnpm run setup`: Trov on your own Cloudflare account (SELF_HOSTING.md). The flow is scripts/setup/core.mjs; this file
// only hands it the real machine: wrangler from node_modules, a terminal prompt, the files, crypto.randomBytes.
// `pnpm run setup -- --help` lists the options; `pnpm run self-host:upgrade` deploys a new version.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, rmSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { SECRETS_FILE, SetupError, USAGE, parseArgs, runSetup, runUpgrade } from "./setup/core.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);

const { command, opts, errors } = parseArgs(process.argv.slice(2));
if (opts.help) { console.log(USAGE); process.exit(0); }
if (errors.length) { for (const e of errors) console.error(`setup: ${e}`); console.error("Run `pnpm run setup -- --help` for the options."); process.exit(2); }

const WRANGLER = existsSync(join(ROOT, "node_modules", ".bin", "wrangler")) ? join(ROOT, "node_modules", ".bin", "wrangler") : null;
if (!WRANGLER) { console.error("setup: wrangler is not installed. Run `pnpm install` first."); process.exit(2); }

/** Runs a command, streaming its stderr when `show` (long steps: the build, the deploy, the migrations). */
function exec(cmd, args, { input, env, show = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", ...(env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
      shell: process.platform === "win32", // node_modules/.bin/wrangler and pnpm are .cmd shims there
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; if (show) process.stdout.write(d); });
    child.stderr.on("data", (d) => { stderr += d; if (show) process.stderr.write(d); });
    child.on("error", (e) => resolve({ code: 127, stdout, stderr: String(e) }));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
    if (input !== undefined) child.stdin.write(input);
    child.stdin.end();
  });
}

const LONG = new Set(["deploy", "migrations"]);
/** One question on the terminal. A secret is read without echo: readline draws into nothing, because it redraws the whole
 *  line (the answer included) on a backspace or a wrap. The interface lives for one question only: an open one holds the
 *  terminal in raw mode, where Ctrl-C would not stop a deploy. Ctrl-C or Ctrl-D at a question stops setup. */
function prompt(question, { default: def, secret = false } = {}) {
  const q = `${question}${def ? ` [${def}]` : ""}: `;
  const hide = secret && process.stdin.isTTY;
  if (hide) process.stdout.write(q);
  const output = hide ? new Writable({ write: (_chunk, _enc, done) => done() }) : process.stdout;
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  return new Promise((res, rej) => {
    let answer = null;
    rl.on("close", () => {
      if (hide || answer === null) process.stdout.write("\n");
      if (answer === null) rej(new SetupError("Stopped. Run `pnpm run setup` again to pick up where this left off."));
      else res(answer);
    });
    rl.question(hide ? "" : q, (a) => { answer = a; rl.close(); });
  });
}

const deps = {
  wrangler: (args, o = {}) => exec(WRANGLER, args, { ...o, show: LONG.has(args[0]) || LONG.has(args[1]) }),
  run: (cmd, args, o = {}) => exec(cmd, args, { ...o, show: true }),
  prompt,
  readFile: (p) => (existsSync(p) ? readFileSync(p, "utf8") : null),
  writeFile: (p, text, { mode } = {}) => { writeFileSync(p, text, mode ? { mode } : undefined); if (mode) chmodSync(p, mode); },
  removeFile: (p) => rmSync(p, { force: true }),
  exists: (p) => existsSync(p),
  random: (n, enc) => randomBytes(n).toString(enc),
  env: process.env,
  fetch: (url, init) => fetch(url, init), // GitHub's public API: a TROV_ADMINS login → its account id
  log: (s) => console.log(s),
};

// Piped: nobody can answer the questions, and the summary must not be confirmed for them. --yes says so explicitly.
if (!opts.yes && !process.stdin.isTTY && command === "setup") {
  console.error("setup: not running in a terminal, so nobody can answer its questions or confirm what it will do. Pass --yes (with the options it needs) to run without questions.");
  process.exit(2);
}

// Ctrl-C while a command runs (it gets the signal too): never leave the secrets file behind.
process.on("SIGINT", () => {
  rmSync(SECRETS_FILE, { force: true });
  console.error("\nsetup: Stopped. Run the same command again to pick up where this left off.");
  process.exit(130);
});

try {
  if (command === "upgrade") await runUpgrade(opts, deps);
  else await runSetup(opts, deps);
} catch (e) {
  console.error(`\nsetup: ${e instanceof SetupError ? e.message : e?.stack ?? e}`);
  process.exitCode = 1;
}
