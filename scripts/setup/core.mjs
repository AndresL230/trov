// The self-host setup (`pnpm run setup`, SELF_HOSTING.md), without the machine: every command, prompt, file and random
// byte goes through `deps`, so the whole flow runs against a fake wrangler in test/setup-script.test.ts. The entry
// point that wires the real ones is scripts/setup.mjs. Nothing here imports a Node module.
//
// What a run does (`setup`):
//   1. checks wrangler is logged in, and picks the account when the login has several;
//   2. asks for what it was not given: the Worker's name, the public origin (blank: the workers.dev address the
//      first deploy prints), the sign-in provider(s), the first admin, who may sign up;
//   3. writes wrangler.self-host.toml from wrangler.example.toml (or edits the one already there, keeping the
//      operator's own changes), creates the D1 database and the R2 bucket when they do not exist yet;
//   4. applies the migrations to the remote database, then, ONLY on a database this run created, the clean-seed
//      file (scripts/self-host/clean-seed.sql) when the repo has it;
//   5. builds the web app with the instance's build settings, and deploys with COOKIE_SECRET and TROV_KEK made
//      here (never replaced when the Worker already has them: a new TROV_KEK would lose every stored credential);
//   6. with no origin given, reads the workers.dev address from the deploy, writes it to the config and deploys
//      again so links, OAuth callbacks and the docs name it;
//   7. prints the OAuth callback URLs, takes the client id and secret, and stores them as Worker secrets.
// `upgrade` applies new migrations, rebuilds and deploys from the existing wrangler.self-host.toml.

export const SELF_HOST_TOML = "wrangler.self-host.toml";
export const EXAMPLE_TOML = "wrangler.example.toml";
export const CLEAN_SEED_SQL = "scripts/self-host/clean-seed.sql";
export const DEFAULT_SOURCE_REPO = "https://github.com/AndresL230/trov";
/** The repo dashboard cron's subrequest budget on Workers Free (50 per invocation, minus headroom). */
export const FREE_PLAN_CRON_BUDGET = "45";
export const PLACEHOLDER = "REPLACE_ME";

const PROVIDERS = ["github", "google"];

export const USAGE = `Usage: pnpm run setup [-- options]
       pnpm run self-host:upgrade   (the same as: pnpm run setup upgrade)

Sets up Trov on your own Cloudflare account (SELF_HOSTING.md). Asks for anything not given as an option.

Options:
  --name <worker>            Worker name (default: trov)
  --origin <url>             Public origin, e.g. https://trov.example.com. Omit to use the workers.dev address.
  --sign-in <github|google|both>   Sign-in provider(s) (default: github)
  --admin <who>              First instance admin: a GitHub handle or an email address (comma-separate several)
  --signup-allow <list>      Who may create an account: @example.com and/or github-org:<org>, comma-separated
                             (default: anyone; invited people are always let in)
  --account-id <id>          Cloudflare account, when your login has several
  --db-name <name>           D1 database name (default: trov)
  --bucket <name>            R2 bucket name (default: trov-artifacts)
  --location <hint>          D1 location hint: weur, eeur, apac, oc, wnam, enam
  --free-plan                You are on Workers Free: lower the cron's subrequest budget to ${FREE_PLAN_CRON_BUDGET}
  --source-repo <url>        Where your instance's source is, if you run a fork (AGPL-3.0)
  --legal-entity <name>      Who runs this instance, for the footer
  --github-client-id <id>    GitHub OAuth client id (the secret is read from GITHUB_CLIENT_SECRET or asked)
  --google-client-id <id>    Google OAuth client id (the secret is read from GOOGLE_CLIENT_SECRET or asked)
  --skip-oauth               Do not ask for OAuth credentials now; print the commands to set them later
  -y, --yes                  Never ask: use the options and defaults, fail on anything required that is missing
  -h, --help                 This text

upgrade: applies new migrations, rebuilds the web app and deploys, from ${SELF_HOST_TOML}.`;

// ── arguments ─────────────────────────────────────────────────────────────────

const VALUE_FLAGS = {
  "--name": "name", "--origin": "origin", "--sign-in": "signIn", "--admin": "admin", "--signup-allow": "signupAllow",
  "--account-id": "accountId", "--db-name": "dbName", "--bucket": "bucket", "--location": "location",
  "--source-repo": "sourceRepo", "--legal-entity": "legalEntity",
  "--github-client-id": "githubClientId", "--google-client-id": "googleClientId",
};
const BOOL_FLAGS = { "--free-plan": "freePlan", "--skip-oauth": "skipOauth", "--yes": "yes", "-y": "yes", "--help": "help", "-h": "help" };
const LOCATIONS = ["weur", "eeur", "apac", "oc", "wnam", "enam"];

/** argv (without node and the script) → `{ command, opts, errors }`. `--flag value` and `--flag=value` both work. */
export function parseArgs(argv) {
  const opts = {};
  const errors = [];
  let command = "setup";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") continue;
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    if (flag in BOOL_FLAGS) {
      if (eq > 0) errors.push(`${flag} takes no value`);
      else opts[BOOL_FLAGS[flag]] = true;
    } else if (flag in VALUE_FLAGS) {
      const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined || (eq < 0 && value.startsWith("--"))) errors.push(`${flag} needs a value`);
      else opts[VALUE_FLAGS[flag]] = value.trim();
    } else if (!arg.startsWith("-") && argv.slice(0, i).every((x) => x === "--") && (arg === "setup" || arg === "upgrade")) {
      command = arg;
    } else if (/(secret|password|token|key)/i.test(flag) && flag.startsWith("--")) {
      errors.push(`${flag}: pass secrets through the environment or the prompt, never on the command line`);
      if (eq < 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith("-")) i++; // its value is not an option of its own
    } else {
      errors.push(`unknown option ${arg}`);
    }
  }
  if (opts.signIn !== undefined && !parseProviders(opts.signIn)) errors.push(`--sign-in must be github, google or both (got "${opts.signIn}")`);
  if (opts.origin !== undefined && opts.origin !== "" && !normalizeOrigin(opts.origin)) errors.push(`--origin must be an https address with no path, like https://trov.example.com (got "${opts.origin}")`);
  if (opts.name !== undefined && !isWorkerName(opts.name)) errors.push(`--name must be lowercase letters, digits and dashes (got "${opts.name}")`);
  if (opts.location !== undefined && !LOCATIONS.includes(opts.location)) errors.push(`--location must be one of ${LOCATIONS.join(", ")}`);
  if (opts.sourceRepo !== undefined && !/^https:\/\/\S+$/.test(opts.sourceRepo)) errors.push("--source-repo must be an https URL");
  if (opts.signupAllow !== undefined && !isSignupAllow(opts.signupAllow)) errors.push(`--signup-allow takes @example.com and github-org:<org> entries (got "${opts.signupAllow}")`);
  return { command, opts, errors };
}

/** TROV_SIGNUP_ALLOW (src/auth/signup.ts): blank, or `@domain` and `github-org:<org>` entries. */
export const isSignupAllow = (s) => String(s).split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
  .every((e) => /^@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e) || /^github-org:[a-z0-9](?:[a-z0-9-]{0,38})$/.test(e));

export const isWorkerName = (s) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s);

/** "github" | "google" | "both" (or "github,google") → the list, or null. */
export function parseProviders(s) {
  const v = String(s).trim().toLowerCase();
  if (v === "both") return [...PROVIDERS];
  const list = [...new Set(v.split(/[\s,]+/).filter(Boolean))];
  return list.length && list.every((p) => PROVIDERS.includes(p)) ? PROVIDERS.filter((p) => list.includes(p)) : null;
}

/** An https origin with no path, query or credentials, without a trailing slash; null otherwise.
 *  http is accepted for localhost only. */
export function normalizeOrigin(s) {
  let u;
  try { u = new URL(String(s).trim()); } catch { return null; }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
  if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return null;
  return u.origin;
}

export const isWorkersDev = (origin) => /\.workers\.dev$/i.test(new URL(origin).hostname);

// ── the config file ───────────────────────────────────────────────────────────

/** A TOML basic string. */
export const tomlString = (v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;

const keyLine = (key) => new RegExp(`^(${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*)"((?:[^"\\\\]|\\\\.)*)"[ \\t]*$`, "m");

/** The value of the first `KEY = "…"` line, or null. */
export function readTomlString(text, key) {
  const m = keyLine(key).exec(text);
  return m ? m[2].replace(/\\(["\\])/g, "$1").replace(/\\n/g, "\n") : null;
}

/** `text` with the first `KEY = "…"` line set to `value`. Throws when there is no such line: the template and the
 *  config must agree, and a silent no-op would deploy the wrong value. */
export function setTomlString(text, key, value) {
  const re = keyLine(key);
  if (!re.test(text)) throw new Error(`${key} is not in the config file`);
  return text.replace(re, (_m, head) => `${head}${tomlString(value)}`);
}

/** Inserts or replaces a top-level `KEY = "…"` line right after `name = …` (account_id). */
export function setTopLevelString(text, key, value) {
  if (keyLine(key).test(text)) return setTomlString(text, key, value);
  return text.replace(/^(name\s*=\s*"[^"]*"[ \t]*)$/m, `$1\n${key} = ${tomlString(value)}`);
}

const ROUTES_RE = /^#?\s*routes\s*=\s*\[.*\][ \t]*$/m;
/** The custom domain: an active `routes = [...]` line for `host`, or the line commented out again for none. */
export function setCustomDomain(text, host) {
  const line = host ? `routes = [{ pattern = ${tomlString(host)}, custom_domain = true }]` : `# routes = [{ pattern = "trov.example.com", custom_domain = true }]`;
  if (ROUTES_RE.test(text)) return text.replace(ROUTES_RE, line);
  if (!host) return text;
  return text.replace(/^(upload_source_maps\s*=.*)$/m, `$1\n${line}`);
}

/** The sandbox service binding, on (uncommented) or off (commented). */
export function setSandboxBinding(text, on) {
  const block = /^#?\s*\[\[services\]\]\s*\n#?\s*binding\s*=\s*"SANDBOX"\s*\n#?\s*service\s*=\s*"([^"]+)"[ \t]*$/m;
  const m = block.exec(text);
  if (!m) return text;
  const out = on ? `[[services]]\nbinding = "SANDBOX"\nservice = "${m[1]}"` : `# [[services]]\n# binding = "SANDBOX"\n# service = "${m[1]}"`;
  return text.replace(block, out);
}

/**
 * The self-host config: `base` (the existing wrangler.self-host.toml, or wrangler.example.toml) with the instance's
 * values. A value left undefined keeps what `base` says, so a re-run never undoes the operator's own edits.
 */
export function renderToml(base, v) {
  let t = base;
  if (v.name !== undefined) t = t.replace(/^name\s*=\s*"[^"]*"/m, `name = ${tomlString(v.name)}`);
  if (v.accountId) t = setTopLevelString(t, "account_id", v.accountId);
  if (v.origin !== undefined) t = setCustomDomain(t, v.origin && !isWorkersDev(v.origin) ? new URL(v.origin).hostname : null);
  if (v.dbName !== undefined) t = setTomlString(t, "database_name", v.dbName);
  if (v.databaseId !== undefined) t = setTomlString(t, "database_id", v.databaseId);
  if (v.bucket !== undefined) t = setTomlString(t, "bucket_name", v.bucket);
  const vars = {
    PUBLIC_ORIGIN: v.origin, TROV_SELF_HOSTED: v.selfHosted === undefined ? undefined : String(v.selfHosted),
    TROV_ADMINS: v.admins, TROV_SIGNUP_ALLOW: v.signupAllow, TROV_SOURCE_REPO: v.sourceRepo, LEGAL_ENTITY: v.legalEntity,
    TROV_CRON_SUBREQUEST_BUDGET: v.cronBudget,
  };
  for (const [key, value] of Object.entries(vars)) if (value !== undefined && value !== null) t = setTomlString(t, key, value);
  if (v.sandbox !== undefined) t = setSandboxBinding(t, v.sandbox);
  return t;
}

/** What the web build needs to know about the instance (web/instance-build.ts reads these). */
export function buildEnvFromToml(text, signIn) {
  const env = { TROV_SELF_HOSTED: readTomlString(text, "TROV_SELF_HOSTED") || "true" };
  const origin = readTomlString(text, "PUBLIC_ORIGIN");
  if (origin && !origin.includes(PLACEHOLDER)) env.TROV_PUBLIC_ORIGIN = origin;
  const repo = readTomlString(text, "TROV_SOURCE_REPO");
  if (repo) env.TROV_SOURCE_REPO = repo;
  const entity = readTomlString(text, "LEGAL_ENTITY");
  if (entity) env.TROV_LEGAL_ENTITY = entity;
  const contact = readTomlString(text, "SUPPORT_NOTIFY_EMAIL") || readTomlString(text, "MAIL_FROM");
  if (contact) env.TROV_CONTACT_EMAIL = contact;
  if (signIn && signIn.length) env.TROV_SIGN_IN = signIn.join(",");
  return env;
}

// ── reading wrangler's output ─────────────────────────────────────────────────

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The database id in `wrangler d1 create`'s output (a TOML or a JSON snippet), or null. */
export function parseD1CreateId(out) {
  const m = new RegExp(`"?database_id"?\\s*[=:]\\s*"(${UUID.source})"`, "i").exec(out);
  return m ? m[1] : null;
}

/** `wrangler d1 list --json` → the id of the database called `name`, or null. */
export function findD1Id(json, name) {
  try {
    const list = JSON.parse(json);
    const db = Array.isArray(list) ? list.find((d) => d && d.name === name) : null;
    return db ? db.uuid ?? db.id ?? null : null;
  } catch { return null; }
}

/** The workers.dev address in `wrangler deploy`'s output, or null. */
export function parseDeployUrl(out) {
  const m = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev/i.exec(out);
  return m ? m[0].toLowerCase() : null;
}

/** `wrangler secret list` (JSON) → the secret names, or [] when it could not be read. */
export function parseSecretNames(json) {
  try {
    const list = JSON.parse(json);
    return Array.isArray(list) ? list.map((s) => s && s.name).filter(Boolean) : [];
  } catch { return []; }
}

/** `wrangler whoami --json` → `{ email, accounts: [{id, name}] }`, or null when not logged in. */
export function parseWhoami(json) {
  try {
    const w = JSON.parse(json);
    if (!w || !w.loggedIn) return null;
    return { email: w.email ?? null, accounts: Array.isArray(w.accounts) ? w.accounts.map((a) => ({ id: a.id, name: a.name })) : [] };
  } catch { return null; }
}

export const callbackUrls = (origin) => ({
  github: `${origin}/auth/callback`,
  google: `${origin}/auth/google/callback`,
});

// ── the flow ──────────────────────────────────────────────────────────────────

export class SetupError extends Error {}

/**
 * deps:
 *   wrangler(args, { input?, env? }) → Promise<{ code, stdout, stderr }>   runs `wrangler <args>`
 *   run(cmd, args, { env? })        → Promise<{ code, stdout, stderr }>     any other command (the web build)
 *   prompt(question, { default?, secret?, choices? }) → Promise<string>     only called when interactive
 *   readFile(path) → string | null, writeFile(path, text, { mode? }), removeFile(path), exists(path) → boolean
 *   random(bytes, "hex" | "base64") → string
 *   env: Record<string, string | undefined>     the caller's environment (GITHUB_CLIENT_SECRET, …)
 *   log(line)
 */
export async function runSetup(opts, deps) {
  const interactive = !opts.yes;
  const log = deps.log;
  const ask = async (question, def, extra = {}) => {
    if (!interactive) return def ?? "";
    const a = (await deps.prompt(question, { default: def, ...extra })).trim();
    return a === "" ? def ?? "" : a;
  };
  const wenv = {};
  const wrangler = async (args, o = {}) => deps.wrangler(args, { ...o, env: { ...wenv, ...(o.env ?? {}) } });
  const must = async (what, args, o) => {
    const r = await wrangler(args, o);
    if (r.code !== 0) throw new SetupError(`${what} failed:\n${(r.stderr || r.stdout || "").trim()}`);
    return r;
  };

  // 1. logged in, and which account
  log("Checking your Cloudflare login…");
  const who = parseWhoami((await wrangler(["whoami", "--json"])).stdout);
  if (!who) throw new SetupError("wrangler is not logged in. Run `pnpm exec wrangler login`, then run this again.");
  let accountId = opts.accountId || deps.env.CLOUDFLARE_ACCOUNT_ID || null;
  if (!accountId && who.accounts.length === 1) accountId = who.accounts[0].id;
  if (!accountId && who.accounts.length > 1) {
    if (!interactive) throw new SetupError(`Your login has ${who.accounts.length} accounts. Pass --account-id (${who.accounts.map((a) => `${a.id} ${a.name}`).join("; ")}).`);
    log("Your login has several Cloudflare accounts:");
    who.accounts.forEach((a, i) => log(`  ${i + 1}. ${a.name} (${a.id})`));
    const pick = await ask("Which one should run Trov? Number or account id", "1");
    const n = Number(pick);
    accountId = Number.isInteger(n) && n >= 1 && n <= who.accounts.length ? who.accounts[n - 1].id : pick;
  }
  if (accountId) wenv.CLOUDFLARE_ACCOUNT_ID = accountId;
  log(`Logged in${who.email ? ` as ${who.email}` : ""}${accountId ? `, account ${accountId}` : ""}.`);

  // 2. what this instance is
  const existing = deps.readFile(SELF_HOST_TOML);
  const template = deps.readFile(EXAMPLE_TOML);
  if (!existing && !template) throw new SetupError(`${EXAMPLE_TOML} is missing. Run this from the root of the Trov repository.`);
  const base = existing ?? template;
  if (existing) log(`Found ${SELF_HOST_TOML}: keeping its values unless you change them.`);
  const was = (key) => {
    const v = existing ? readTomlString(existing, key) : null;
    return v && !v.includes(PLACEHOLDER) ? v : null;
  };

  const name = opts.name ?? (await askValid(ask, "Worker name", (existing && /^name\s*=\s*"([^"]+)"/m.exec(existing)?.[1]) || "trov", isWorkerName, "lowercase letters, digits and dashes", log));
  let origin = opts.origin !== undefined ? (opts.origin ? normalizeOrigin(opts.origin) : "") : null;
  if (origin === null) {
    const prior = was("PUBLIC_ORIGIN") ?? "";
    origin = await askValid(ask, "Public address (custom domain like https://trov.example.com, or blank for the workers.dev address)", prior, (s) => s === "" || normalizeOrigin(s) !== null, "an https address with no path", log, true);
    origin = origin ? normalizeOrigin(origin) : "";
  }
  const providers = opts.signIn ? parseProviders(opts.signIn) : parseProviders(await askValid(ask, "Sign-in with github, google or both", "github", (s) => parseProviders(s) !== null, "github, google or both", log));
  const admins = opts.admin ?? (await ask("Your GitHub handle or email address (becomes the instance admin)", was("TROV_ADMINS") ?? ""));
  if (!admins) log("No admin given: nobody will reach Platform until you set TROV_ADMINS in the config and deploy again.");
  const signupAllow = opts.signupAllow ?? (existing ? undefined : await askValid(ask, "Who may create an account? @example.com and/or github-org:<org>, comma-separated (blank: anyone who can reach it)", "", isSignupAllow, "entries like @example.com or github-org:acme", log, true));
  const dbName = opts.dbName ?? was("database_name") ?? "trov";
  const bucket = opts.bucket ?? was("bucket_name") ?? "trov-artifacts";

  const values = {
    name, accountId: accountId ?? undefined, dbName, bucket, selfHosted: true,
    origin: origin || undefined,
    admins, signupAllow,
    sourceRepo: opts.sourceRepo, legalEntity: opts.legalEntity,
    cronBudget: opts.freePlan ? FREE_PLAN_CRON_BUDGET : undefined,
  };
  let toml = renderToml(base, values);
  deps.writeFile(SELF_HOST_TOML, toml);
  log(`Wrote ${SELF_HOST_TOML}.`);
  const c = ["-c", SELF_HOST_TOML];

  // 3. the database and the bucket
  let databaseId = null;
  let createdDb = false;
  const list = await wrangler(["d1", "list", "--json", ...c]);
  if (list.code === 0) databaseId = findD1Id(list.stdout, dbName);
  if (databaseId) {
    log(`D1 database "${dbName}" already exists (${databaseId}).`);
  } else {
    log(`Creating the D1 database "${dbName}"…`);
    const made = await must("Creating the D1 database", ["d1", "create", dbName, "--binding", "DB", ...(opts.location ? ["--location", opts.location] : []), ...c]);
    databaseId = parseD1CreateId(made.stdout);
    if (!databaseId) {
      const again = await wrangler(["d1", "list", "--json", ...c]);
      databaseId = again.code === 0 ? findD1Id(again.stdout, dbName) : null;
    }
    if (!databaseId) throw new SetupError(`Created the database "${dbName}" but could not read its id. Copy it from \`pnpm exec wrangler d1 list\` into ${SELF_HOST_TOML} (database_id) and run this again.`);
    createdDb = true;
  }
  toml = renderToml(toml, { databaseId });
  deps.writeFile(SELF_HOST_TOML, toml);

  log(`Creating the R2 bucket "${bucket}"…`);
  const r2 = await wrangler(["r2", "bucket", "create", bucket, ...c]);
  if (r2.code !== 0) {
    const out = `${r2.stdout}\n${r2.stderr}`;
    if (/already exists/i.test(out)) log(`R2 bucket "${bucket}" already exists.`);
    else if (/enable R2|R2 is not enabled|10042/i.test(out)) throw new SetupError("R2 is not enabled on this account yet. Turn it on in the Cloudflare dashboard (R2 Object Storage), then run this again.");
    else throw new SetupError(`Creating the R2 bucket failed:\n${out.trim()}`);
  }

  // 4. migrations, then the demo rows out of a NEW database
  log("Applying the database migrations…");
  await must("Applying the migrations", ["d1", "migrations", "apply", "DB", "--remote", ...c], { env: { CI: "true" } });
  if (deps.exists(CLEAN_SEED_SQL)) {
    if (createdDb) {
      log("Removing the demo rows the migrations seed (new database only)…");
      await must("Cleaning the seed rows", ["d1", "execute", "DB", "--remote", "--file", CLEAN_SEED_SQL, ...c], { env: { CI: "true" } });
    } else {
      log(`Skipped ${CLEAN_SEED_SQL}: the database existed before this run. On a database nobody has signed in to yet, run it yourself:`);
      log(`  pnpm exec wrangler d1 execute DB --remote --file ${CLEAN_SEED_SQL} -c ${SELF_HOST_TOML}`);
    }
  }

  // 5. secrets made here, build, deploy
  // A Worker that does not exist yet has no secrets. Any OTHER failure to read them stops the run: guessing "none"
  // would replace a live TROV_KEK and lose every credential it encrypts.
  const listed = await wrangler(["secret", "list", "--format", "json", ...c]);
  if (listed.code !== 0 && !/does not exist|not found|10007/i.test(`${listed.stdout}\n${listed.stderr}`)) {
    throw new SetupError(`Could not read the Worker's secrets, so none were changed:\n${(listed.stderr || listed.stdout).trim()}`);
  }
  const have = new Set(listed.code === 0 ? parseSecretNames(listed.stdout) : []);
  const secrets = {};
  if (!have.has("COOKIE_SECRET")) secrets.COOKIE_SECRET = deps.random(32, "hex");
  let newKek = null;
  if (!have.has("TROV_KEK")) newKek = secrets.TROV_KEK = deps.random(32, "base64");

  let url = await buildAndDeploy(toml, providers, secrets, deps, wrangler, log);
  if (!origin) {
    if (!url) throw new SetupError(`Deployed, but could not read the workers.dev address from wrangler's output. Set PUBLIC_ORIGIN in ${SELF_HOST_TOML} and run \`pnpm run self-host:upgrade\`.`);
    origin = url;
    toml = renderToml(toml, { origin });
    deps.writeFile(SELF_HOST_TOML, toml);
    log(`Your instance is at ${origin}. Deploying again so its links use that address…`);
    await buildAndDeploy(toml, providers, {}, deps, wrangler, log);
  }

  // 6. sign-in credentials
  const cb = callbackUrls(origin);
  const oauth = {};
  const todo = [];
  for (const p of providers) {
    const label = p === "github" ? "GitHub" : "Google";
    const ID = p === "github" ? "GITHUB_CLIENT_ID" : "GOOGLE_CLIENT_ID";
    const SECRET = p === "github" ? "GITHUB_CLIENT_SECRET" : "GOOGLE_CLIENT_SECRET";
    log("");
    log(p === "github"
      ? `GitHub sign-in: create an OAuth App at https://github.com/settings/applications/new with\n  Homepage URL:               ${origin}\n  Authorization callback URL: ${cb.github}`
      : `Google sign-in: create an OAuth client (Web application) at https://console.cloud.google.com/apis/credentials with\n  Authorized redirect URI: ${cb.google}`);
    if (opts.skipOauth) { todo.push(ID, SECRET); continue; }
    const already = have.has(ID) && have.has(SECRET);
    const id = (p === "github" ? opts.githubClientId : opts.googleClientId) || deps.env[ID] || (await ask(`${label} client id${already ? " (blank: keep the one set)" : ""}`, ""));
    const secret = deps.env[SECRET] || (id ? await ask(`${label} client secret`, "", { secret: true }) : "");
    if (id && secret) { oauth[ID] = id; oauth[SECRET] = secret; }
    else if (!already) todo.push(ID, SECRET);
  }
  if (Object.keys(oauth).length) {
    log("Storing the sign-in credentials as Worker secrets…");
    await must("Storing the sign-in secrets", ["secret", "bulk", ...c], { input: JSON.stringify(oauth) });
  }

  // 7. what's left
  log("");
  log(`Trov is deployed at ${origin}`);
  if (newKek) {
    log("");
    log("TROV_KEK was generated and stored as a Worker secret. Save a copy somewhere safe (a password manager):");
    log(`  TROV_KEK=${newKek}`);
    log("Cloudflare never shows a secret again, and losing it loses every credential your organizations store in Trov.");
  }
  if (todo.length) {
    log("");
    log("Sign-in is not set up yet. Set these, then sign in:");
    for (const k of todo) log(`  pnpm exec wrangler secret put ${k} -c ${SELF_HOST_TOML}`);
  }
  log("");
  log(`Next: open ${origin}, sign in${admins ? ` as ${admins.split(",")[0].trim()}` : ""}, and create your organization.`);
  log(`Connect an agent: claude mcp add --transport http trov ${origin}/mcp`);
  if (origin && !isWorkersDev(origin)) log(`The deploy attached ${new URL(origin).hostname} as a custom domain. Its DNS zone must be on this Cloudflare account.`);
  return { origin, databaseId, createdDb, generated: Object.keys(secrets), oauthSet: Object.keys(oauth), todo };
}

/** `upgrade`: new migrations, a fresh web build, a deploy. Never touches a secret. */
export async function runUpgrade(opts, deps) {
  const toml = deps.readFile(SELF_HOST_TOML);
  if (!toml) throw new SetupError(`${SELF_HOST_TOML} is missing. Run \`pnpm run setup\` first.`);
  const wenv = opts.accountId ? { CLOUDFLARE_ACCOUNT_ID: opts.accountId } : {};
  const wrangler = (args, o = {}) => deps.wrangler(args, { ...o, env: { ...wenv, ...(o.env ?? {}) } });
  const c = ["-c", SELF_HOST_TOML];
  deps.log("Applying new database migrations…");
  const m = await wrangler(["d1", "migrations", "apply", "DB", "--remote", ...c], { env: { CI: "true" } });
  if (m.code !== 0) throw new SetupError(`Applying the migrations failed:\n${(m.stderr || m.stdout).trim()}`);
  const have = new Set(parseSecretNames((await wrangler(["secret", "list", "--format", "json", ...c])).stdout));
  const providers = ["github", "google"].filter((p) => have.has(p === "github" ? "GITHUB_CLIENT_ID" : "GOOGLE_CLIENT_ID"));
  await buildAndDeploy(toml, providers, {}, deps, wrangler, deps.log);
  deps.log(`Upgraded ${readTomlString(toml, "PUBLIC_ORIGIN") ?? "your instance"}.`);
}

async function buildAndDeploy(toml, providers, secrets, deps, wrangler, log) {
  log("Building the web app…");
  const b = await deps.run("pnpm", ["run", "build:web"], { env: buildEnvFromToml(toml, providers) });
  if (b.code !== 0) throw new SetupError(`The web build failed:\n${(b.stderr || b.stdout).trim()}`);
  log("Deploying…");
  const args = ["deploy"];
  let file = null;
  if (Object.keys(secrets).length) {
    file = ".self-host-secrets.json";
    deps.writeFile(file, JSON.stringify(secrets), { mode: 0o600 });
    args.push("--secrets-file", file);
  }
  args.push("-c", SELF_HOST_TOML);
  try {
    const d = await wrangler(args);
    if (d.code !== 0) {
      const out = `${d.stdout}\n${d.stderr}`;
      if (/workers\.dev subdomain|register a workers\.dev/i.test(out)) throw new SetupError("This account has no workers.dev subdomain yet. Open Workers & Pages in the Cloudflare dashboard once to pick one (or pass --origin with a custom domain), then run this again.");
      throw new SetupError(`The deploy failed:\n${out.trim()}`);
    }
    return parseDeployUrl(d.stdout);
  } finally {
    if (file) deps.removeFile(file);
  }
}

async function askValid(ask, question, def, ok, hint, log, allowEmpty = false) {
  for (let i = 0; i < 5; i++) {
    const a = await ask(question, def);
    if ((allowEmpty && a === "") || ok(a)) return a;
    log(`  That is not valid: ${hint}.`);
    def = undefined;
  }
  throw new SetupError(`${question}: no valid answer (${hint}).`);
}
