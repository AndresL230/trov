// The self-host setup (`pnpm run setup`, SELF_HOSTING.md), without the machine: every command, prompt, file and random
// byte goes through `deps`, so the whole flow runs against a fake wrangler in test/setup-script.test.ts. The entry
// point that wires the real ones is scripts/setup.mjs. Nothing here imports a Node module.
//
// What a run does (`setup`):
//   1. checks wrangler is logged in and settles the account: --account-id, or CLOUDFLARE_ACCOUNT_ID (printed and
//      confirmed), or the only account the login has. With several and neither given, the operator must pick one;
//      there is no default;
//   2. asks for what it was not given: the instance name (the Worker; the D1 database and the R2 bucket are named
//      after it), the public origin (blank: the workers.dev address the first deploy prints), the sign-in
//      provider(s), the first admin (a GitHub login is looked up on GitHub's public API and stored as
//      `github:<id>`, which cannot change hands), who may sign up, and the two things this copy may tell trov.dev (SHARING:
//      both no unless the operator says yes). trov.dev's own names (RESERVED) are refused outright;
//   3. writes wrangler.self-host.toml from wrangler.example.toml (or edits the one already there, keeping the
//      operator's own changes);
//   4. looks before it touches anything: does the database exist, the bucket, the Worker, and (for a Worker that
//      exists) which secrets it has. Anything that exists and this instance's config did not already name is used
//      only with consent (a question, or --use-existing). Then a summary, confirmed unless --yes;
//   5. creates the database and the bucket that do not exist, and applies the migrations (a new database ends with no
//      organization: 0097_no_tenant_defaults removes the one an older migration seeds);
//   6. builds the web app with the instance's build settings, and deploys with COOKIE_SECRET and TROV_KEK made
//      here. Only on positive evidence the Worker never had them: it did not exist before this run, or its secret
//      list was read and they are not in it. A TROV_KEK that exists is never replaced, by any flag: a new one makes
//      every organization's stored integration secrets unreadable;
//   7. with no origin given, reads the workers.dev address from the deploy, writes it to the config and deploys
//      again so links, OAuth callbacks and the docs name it;
//   8. prints the OAuth callback URLs, takes the client id and secret, and stores them as Worker secrets.
// `upgrade` applies new migrations, rebuilds and deploys from the existing wrangler.self-host.toml.

export const SELF_HOST_TOML = "wrangler.self-host.toml";
export const EXAMPLE_TOML = "wrangler.example.toml";
export const DEFAULT_SOURCE_REPO = "https://github.com/AndresL230/trov";
/** The repo dashboard cron's subrequest budget on Workers Free (50 per invocation, minus headroom). */
export const FREE_PLAN_CRON_BUDGET = "45";
/** COOKIE_SECRET and TROV_KEK for one deploy; removed right after it. */
export const SECRETS_FILE = ".self-host-secrets.json";
export const PLACEHOLDER = "REPLACE_ME";
/** The instance name when none is given: the Worker, and the base of the database and bucket names. */
export const DEFAULT_INSTANCE = "trov-selfhost";

/**
 * trov.dev's own names (wrangler.toml: production, its previews, the `preview` env's Worker and the sandbox Worker).
 * Setup and upgrade refuse them outright, with no flag to override: deploying to them, or migrating them, would
 * replace the hosted service. test/setup-script.test.ts fails when wrangler.toml names one that is not here.
 */
export const RESERVED = Object.freeze({
  worker: Object.freeze(["trov", "trov-preview", "trov-sandbox"]),
  database: Object.freeze(["trov", "trov-preview"]),
  bucket: Object.freeze(["trov-artifacts", "trov-preview-artifacts"]),
  databaseId: Object.freeze(["6c71838c-18f7-4f68-8513-b58e86c237b9", "b8e88540-be00-4938-9f71-1eac4a8e7232"]),
});

/** The names an instance gets from its one name. */
export const instanceNames = (instance) => ({ name: instance, dbName: instance, bucket: `${instance}-artifacts` });

/** One message per name that is trov.dev's own. */
export function reservedNameErrors({ name, dbName, bucket }) {
  const out = [];
  if (name !== undefined && RESERVED.worker.includes(name)) out.push(`"${name}" is the name of trov.dev's own Worker. Choose another instance name (--name), such as ${DEFAULT_INSTANCE}.`);
  if (dbName !== undefined && RESERVED.database.includes(dbName)) out.push(`"${dbName}" is the name of trov.dev's own D1 database. Choose another (--db-name), such as ${DEFAULT_INSTANCE}.`);
  if (bucket !== undefined && RESERVED.bucket.includes(bucket)) out.push(`"${bucket}" is the name of trov.dev's own R2 bucket. Choose another (--bucket), such as ${DEFAULT_INSTANCE}-artifacts.`);
  return out;
}

const PROVIDERS = ["github", "google"];

/**
 * What a self-hosted copy may tell trov.dev (shared/instance-sharing-core.ts), each off unless its var is "true". The
 * `sends` is printed above its question and says everything that is sent: change it with that file, SELF_HOSTING.md and
 * the Privacy Policy.
 */
export const SHARING = Object.freeze([
  Object.freeze({
    key: "TROV_SHARE_INSTANCE", opt: "shareInstance", short: "that this copy exists, and its version, once a day",
    question: "Tell trov.dev that this copy exists?",
    sends: "If you say yes, once a day it sends trov.dev a random id made for this copy and the version it runs. Nothing else.",
  }),
  Object.freeze({
    key: "TROV_SHARE_REPORTS", opt: "shareReports", short: "bug reports and feature requests",
    question: "Send bug reports and feature requests to the makers of Trov too?",
    sends: "If you say yes, each one sent in the app is also copied to trov.dev: its kind, subject and message, the version, this copy's random id, and your contact address (SUPPORT_NOTIFY_EMAIL, else MAIL_FROM) so they can reply to you. Never the name, email, organization, screen or browser of whoever wrote it. Questions are never copied.",
  }),
]);

export const USAGE = `Usage: pnpm run setup [-- options]
       pnpm run self-host:upgrade   (the same as: pnpm run setup upgrade)

Sets up Trov on your own Cloudflare account (SELF_HOSTING.md). Asks for anything not given as an option.

Options:
  --name <instance>          Instance name: the Worker's name, and the base of the database and bucket names
                             (default: ${DEFAULT_INSTANCE}). trov.dev's own names are refused.
  --origin <url>             Public origin, e.g. https://trov.example.com. Omit to use the workers.dev address.
  --sign-in <github|google|both>   Sign-in provider(s) (default: github)
  --admin <who>              First instance admin: a GitHub login, an email address, github:<id> or google:<sub>
                             (comma-separate several). A login is looked up on GitHub and stored as github:<id>
  --signup-allow <list>      Who may create an account: @example.com and/or github-org:<org>, comma-separated
                             (default: anyone; someone invited in the last TROV_INVITE_MAX_AGE_DAYS, 14, is let in)
  --account-id <id>          Cloudflare account. Required with --yes when your login has several.
  --db-name <name>           D1 database name (default: the instance name)
  --bucket <name>            R2 bucket name (default: <instance name>-artifacts)
  --use-existing             Use a database, bucket or Worker that already exists and this instance's config does
                             not name yet (without it, --yes stops there; an interactive run asks)
  --location <hint>          D1 location hint: weur, eeur, apac, oc, wnam, enam
  --free-plan                You are on Workers Free: lower the cron's subrequest budget to ${FREE_PLAN_CRON_BUDGET}
  --source-repo <url>        Where your instance's source is, if you run a fork (AGPL-3.0)
  --legal-entity <name>      Who runs this instance, for the footer
  --share-instance           Once a day, tell trov.dev this copy exists: a random id and the version (default: no)
  --share-reports            Copy bug reports and feature requests sent in the app to trov.dev: kind, subject, message,
                             version, the random id and your contact address, never who wrote it (default: no)
  --github-client-id <id>    GitHub OAuth client id (the secret is read from GITHUB_CLIENT_SECRET or asked)
  --google-client-id <id>    Google OAuth client id (the secret is read from GOOGLE_CLIENT_SECRET or asked)
  --skip-oauth               Do not ask for OAuth credentials now; print the commands to set them later
  -y, --yes                  Never ask: use the options and defaults, fail on anything required that is missing,
                             and skip the confirmation of the summary
  -h, --help                 This text

upgrade: applies new migrations, rebuilds the web app and deploys, from ${SELF_HOST_TOML}.`;

// ── arguments ─────────────────────────────────────────────────────────────────

const VALUE_FLAGS = {
  "--name": "name", "--origin": "origin", "--sign-in": "signIn", "--admin": "admin", "--signup-allow": "signupAllow",
  "--account-id": "accountId", "--db-name": "dbName", "--bucket": "bucket", "--location": "location",
  "--source-repo": "sourceRepo", "--legal-entity": "legalEntity",
  "--github-client-id": "githubClientId", "--google-client-id": "googleClientId",
};
const BOOL_FLAGS = { "--free-plan": "freePlan", "--skip-oauth": "skipOauth", "--use-existing": "useExisting", "--share-instance": "shareInstance", "--share-reports": "shareReports", "--yes": "yes", "-y": "yes", "--help": "help", "-h": "help" };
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
  errors.push(...reservedNameErrors({ name: opts.name, dbName: opts.dbName, bucket: opts.bucket }));
  if (opts.location !== undefined && !LOCATIONS.includes(opts.location)) errors.push(`--location must be one of ${LOCATIONS.join(", ")}`);
  if (opts.sourceRepo !== undefined && !/^https:\/\/\S+$/.test(opts.sourceRepo)) errors.push("--source-repo must be an https URL");
  if (opts.admin !== undefined && !isAdminList(opts.admin)) errors.push(`--admin takes email addresses, GitHub logins, github:<id> or google:<sub>, comma-separated (got "${opts.admin}")`);
  if (opts.signupAllow !== undefined && !isSignupAllow(opts.signupAllow)) errors.push(`--signup-allow takes @example.com and github-org:<org> entries (got "${opts.signupAllow}")`);
  return { command, opts, errors };
}

/** TROV_SIGNUP_ALLOW (src/auth/signup.ts): blank, or `@domain` and `github-org:<org>` entries. */
export const isSignupAllow = (s) => String(s).split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
  .every((e) => /^@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e) || /^github-org:[a-z0-9](?:[a-z0-9-]{0,38})$/.test(e));

// TROV_ADMINS (src/auth/admins.ts) matches only identities that cannot change hands: `github:<numeric id>`,
// `google:<sub>`, or a provider-verified email. The Worker ignores a bare GitHub login (someone else could register or
// rename into it), so setup turns each login it is given into `github:<id>` by asking GitHub's public API, once, here.
const ADMIN_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ADMIN_ID = /^(?:github:[1-9][0-9]{0,19}|google:[A-Za-z0-9_-]{1,255})$/i;
const ADMIN_LOGIN = /^@?[a-z0-9](?:[a-z0-9-]{0,38})$/i;
const adminEntries = (s) => String(s).split(",").map((e) => e.trim()).filter(Boolean);
/** A GitHub login in a TROV_ADMINS entry (a leading `@` dropped), or null when the entry is not one. */
export const adminLogin = (e) => (!ADMIN_EMAIL.test(e) && !ADMIN_ID.test(e) && ADMIN_LOGIN.test(e) ? e.replace(/^@/, "") : null);
/** Blank, or entries that are each an email, `github:<id>`, `google:<sub>` or a GitHub login (which setup converts). */
export const isAdminList = (s) => adminEntries(s).every((e) => ADMIN_EMAIL.test(e) || ADMIN_ID.test(e) || ADMIN_LOGIN.test(e));

/**
 * TROV_ADMINS with every GitHub login replaced by `github:<numeric id>` (GET https://api.github.com/users/<login>, no
 * token: public data). Emails, `github:` and `google:` entries are kept as written. `errors` names each entry that
 * could not be resolved (no such user, an organization, GitHub unreachable); `resolved` lists what was converted.
 */
export async function resolveAdmins(raw, fetchImpl) {
  const out = [];
  const resolved = [];
  const errors = [];
  for (const e of adminEntries(raw)) {
    const login = adminLogin(e);
    if (!login) {
      if (ADMIN_EMAIL.test(e) || ADMIN_ID.test(e)) out.push(e);
      else errors.push(`"${e}" is not an email address, github:<id>, google:<sub> or a GitHub login`);
      continue;
    }
    let res;
    try {
      res = await fetchImpl(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers: { accept: "application/vnd.github+json", "user-agent": "trov-setup" } });
    } catch (err) {
      errors.push(`could not reach GitHub to look up ${login} (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }
    if (res.status === 404) { errors.push(`GitHub has no user called ${login}`); continue; }
    if (!res.ok) { errors.push(`GitHub answered ${res.status} when looking up ${login}`); continue; }
    const u = await res.json().catch(() => null);
    if (!u || (typeof u.id !== "number" && typeof u.id !== "string") || !/^[1-9][0-9]*$/.test(String(u.id))) { errors.push(`GitHub gave no account id for ${login}`); continue; }
    if (u.type && u.type !== "User") { errors.push(`${login} is a GitHub ${String(u.type).toLowerCase()}, not a person`); continue; }
    out.push(`github:${u.id}`);
    resolved.push({ login: typeof u.login === "string" ? u.login : login, id: String(u.id) });
  }
  return { value: out.join(","), resolved, errors };
}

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

/** The `[vars]` table's body in `text`: `{ start, end }` offsets, or null when there is no such table. */
function varsRange(text) {
  const head = /^[ \t]*\[[ \t]*vars[ \t]*\][ \t]*(?:#.*)?$/m.exec(text);
  if (!head) return null;
  const start = head.index + head[0].length;
  const next = /^[ \t]*\[/m.exec(text.slice(start));
  return { start, end: next ? start + next.index : text.length };
}
const varLine = (key) => new RegExp(`^([ \\t]*(?:${key}|"${key}"|'${key}')[ \\t]*=[ \\t]*).*$`, "m");

/** Does `[vars]` have a line for `key`, whatever its value? A commented-out line is not one. */
export function hasVar(text, key) {
  const r = varsRange(text);
  return Boolean(r && varLine(key).test(text.slice(r.start, r.end)));
}

/** Is a `[vars]` switch on: `"true"`, however the operator wrote the line (quotes, a comment after it). */
export function varIsTrue(text, key) {
  const r = varsRange(text);
  const line = r && varLine(key).exec(text.slice(r.start, r.end));
  return Boolean(line && /^(?:"\s*true\s*"|'\s*true\s*'|true)\s*(?:#.*)?$/i.test(line[0].slice(line[1].length)));
}

/** `text` with `KEY = "value"` in `[vars]`: the line it has, rewritten, or a new one right under `[vars]`, for a config
 *  written before the var existed. Never a second line for the same key, which would make the file unreadable. */
export function setVar(text, key, value) {
  const r = varsRange(text);
  if (!r) throw new Error(`[vars] is not in the config file, so ${key} cannot be set`);
  const body = text.slice(r.start, r.end);
  const line = varLine(key);
  const next = line.test(body)
    ? body.replace(line, (_m, head) => `${head}${tomlString(value)}`)
    : `${text.includes("\r\n") ? "\r\n" : "\n"}${key} = ${tomlString(value)}${body}`;
  return text.slice(0, r.start) + next + text.slice(r.end);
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
  // Added after the first configs were written, so an older one may lack the line (setVar adds it).
  for (const { key, opt } of SHARING) if (v[opt] !== undefined) t = setVar(t, key, v[opt] ? "true" : "");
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
  const list = parseD1List(json);
  const db = list ? list.find((d) => d.name === name) : null;
  return db ? db.id : null;
}

/** `wrangler d1 list --json` → `[{ name, id }]`, or null when it is not a list of databases. */
export function parseD1List(json) {
  let list;
  try { list = JSON.parse(json); } catch { return null; }
  if (!Array.isArray(list) || !list.every((d) => d && typeof d === "object" && typeof d.name === "string")) return null;
  return list.map((d) => ({ name: d.name, id: d.uuid ?? d.id ?? null }));
}

/** Wrangler's own error code in a failed command's output (`... [code: 10007]`), or null. */
export const wranglerErrorCode = (r) => {
  const m = /\[code: (\d+)\]/.exec(`${r.stdout}\n${r.stderr}`);
  return m ? Number(m[1]) : null;
};
/** The API's "This Worker does not exist on your account." */
export const WORKER_NOT_FOUND = 10007;
/** The API's "The specified bucket does not exist." */
export const BUCKET_NOT_FOUND = 10006;

/** `wrangler deployments list --json` → true (the Worker exists), false (wrangler said 10007: it does not), or
 *  null (anything else: a failure, or output that is not a list of deployments). Only true and false are evidence. */
export function workerExists(r) {
  if (r.code === 0) {
    try { return Array.isArray(JSON.parse(r.stdout)) ? true : null; } catch { return null; }
  }
  return wranglerErrorCode(r) === WORKER_NOT_FOUND ? false : null;
}

/** `wrangler r2 bucket info <name> --json` → true, false (wrangler said 10006), or null (anything else). */
export function bucketExists(r, name) {
  if (r.code === 0) {
    try { const b = JSON.parse(r.stdout); return b && typeof b === "object" && b.name === name ? true : null; } catch { return null; }
  }
  return wranglerErrorCode(r) === BUCKET_NOT_FOUND ? false : null;
}

/** The workers.dev address in `wrangler deploy`'s output, or null. */
export function parseDeployUrl(out) {
  const m = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev/i.exec(out);
  return m ? m[0].toLowerCase() : null;
}

/** `wrangler secret list --format json` → the secret names, or null when the output is not exactly a list of
 *  `{ name }` objects. Null is never "no secrets": the caller must stop, because guessing "none" would generate a new
 *  TROV_KEK over the live one. */
export function parseSecretNames(json) {
  let list;
  try { list = JSON.parse(json); } catch { return null; }
  if (!Array.isArray(list) || !list.every((s) => s && typeof s === "object" && typeof s.name === "string" && s.name)) return null;
  return list.map((s) => s.name);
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

/** The first admin(s), as TROV_ADMINS will hold them: asked (again, after a lookup fails) in an interactive run,
 *  else from --admin or the config; every GitHub login converted to `github:<id>`. A lookup that fails with nothing
 *  to ask stops setup before anything is created. */
async function askAdmins(given, prior, { interactive, ask, log, fetchImpl }) {
  let raw = given ?? (await ask("Your GitHub login or email address (becomes the instance admin)", prior));
  for (;;) {
    if (!raw) return "";
    const bad = isAdminList(raw) ? null : `"${raw}" is not a list of email addresses, GitHub logins, github:<id> or google:<sub>`;
    const r = bad ? { value: "", resolved: [], errors: [bad] } : await resolveAdmins(raw, fetchImpl ?? fetch);
    for (const { login, id } of r.resolved) log(`GitHub login ${login} is account ${id}: TROV_ADMINS gets github:${id} (a login can change hands; the id cannot).`);
    if (!r.errors.length) return r.value;
    const why = r.errors.join("\n");
    if (given !== undefined || !interactive) throw new SetupError(`TROV_ADMINS: ${why}\nGive an email address or github:<id> instead (GET https://api.github.com/users/<login> shows the id). Nothing was created or deployed.`);
    log(why);
    raw = await ask("Your GitHub login or email address (becomes the instance admin)", "");
  }
}

/**
 * deps:
 *   wrangler(args, { input?, env? }) → Promise<{ code, stdout, stderr }>   runs `wrangler <args>`
 *   run(cmd, args, { env? })        → Promise<{ code, stdout, stderr }>     any other command (the web build)
 *   prompt(question, { default?, secret?, choices? }) → Promise<string>     only called when interactive
 *   readFile(path) → string | null, writeFile(path, text, { mode? }), removeFile(path), exists(path) → boolean
 *   random(bytes, "hex" | "base64") → string
 *   env: Record<string, string | undefined>     the caller's environment (GITHUB_CLIENT_SECRET, …)
 *   fetch(url, init) → Promise<Response>        GitHub's public API only: a TROV_ADMINS login → its account id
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

  // Yes or no. Only asked in an interactive run; anything but y/yes is no.
  const confirm = async (question) => /^y(es)?$/i.test((await deps.prompt(`${question} (y/N)`, {})).trim());

  // 1. logged in, and which account. Never a default when there is a choice.
  log("Checking your Cloudflare login…");
  const who = parseWhoami((await wrangler(["whoami", "--json"])).stdout);
  if (!who) throw new SetupError("wrangler is not logged in. Run `pnpm exec wrangler login`, then run this again.");
  const accountId = await chooseAccount(opts, who, deps, { interactive, ask, confirm, log });
  const account = who.accounts.find((a) => a.id === accountId);
  const accountLabel = account ? `${account.name} (${accountId})` : accountId;
  wenv.CLOUDFLARE_ACCOUNT_ID = accountId;
  log(`Logged in${who.email ? ` as ${who.email}` : ""}, account ${accountLabel}.`);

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
  const existingName = existing ? /^name\s*=\s*"([^"]+)"/m.exec(existing)?.[1] ?? null : null;

  const notReserved = (s) => isWorkerName(s) && !RESERVED.worker.includes(s) && !RESERVED.database.includes(s) && !RESERVED.bucket.includes(`${s}-artifacts`);
  const name = opts.name ?? (interactive
    ? await askValid(ask, "Instance name (the Worker; the database and bucket are named after it)", existingName && notReserved(existingName) ? existingName : DEFAULT_INSTANCE, notReserved, "lowercase letters, digits and dashes, and not one of trov.dev's own names (trov, trov-preview, trov-sandbox)", log)
    : existingName ?? DEFAULT_INSTANCE);
  let origin = opts.origin !== undefined ? (opts.origin ? normalizeOrigin(opts.origin) : "") : null;
  if (origin === null) {
    // Another instance name is another instance: the address in the config is the old one's, and a deploy would take its
    // custom domain over.
    const prior = existingName === name ? was("PUBLIC_ORIGIN") ?? "" : "";
    origin = await askValid(ask, "Public address (custom domain like https://trov.example.com, or blank for the workers.dev address)", prior, (s) => s === "" || normalizeOrigin(s) !== null, "an https address with no path", log, true);
    origin = origin ? normalizeOrigin(origin) : "";
  }
  const providers = opts.signIn ? parseProviders(opts.signIn) : parseProviders(await askValid(ask, "Sign-in with github, google or both", "github", (s) => parseProviders(s) !== null, "github, google or both", log));
  const admins = await askAdmins(opts.admin, was("TROV_ADMINS") ?? "", { interactive, ask, log, fetchImpl: deps.fetch });
  if (!admins) log("No admin given: nobody will reach Platform until you set TROV_ADMINS in the config and deploy again.");
  const signupAllow = opts.signupAllow ?? (existing ? undefined : await askValid(ask, "Who may create an account? @example.com and/or github-org:<org>, comma-separated (blank: anyone who can reach it)", "", isSignupAllow, "entries like @example.com or github-org:acme", log, true));
  // What this copy tells trov.dev: a flag says yes; otherwise asked once, when the config has no line for it yet, and no
  // when nobody can answer. A line already there is kept as it is.
  const sharing = {};
  for (const { key, opt, question, sends } of SHARING) {
    if (opts[opt]) { sharing[opt] = true; continue; }
    if (existing && hasVar(existing, key)) continue;
    if (interactive) { log(""); log(sends); }
    sharing[opt] = interactive ? await confirm(question) : false;
  }
  // The database and bucket follow the instance name; a config that already names this instance keeps its own.
  const same = existingName === name;
  const derived = instanceNames(name);
  const dbName = opts.dbName ?? (same ? was("database_name") : null) ?? derived.dbName;
  const bucket = opts.bucket ?? (same ? was("bucket_name") : null) ?? derived.bucket;
  const refused = reservedNameErrors({ name, dbName, bucket });
  if (refused.length) throw new SetupError(`${refused.join("\n")}\nNothing was created or deployed.`);

  const values = {
    name, accountId, dbName, bucket, selfHosted: true,
    origin: origin || undefined,
    admins, signupAllow,
    sourceRepo: opts.sourceRepo, legalEntity: opts.legalEntity,
    cronBudget: opts.freePlan ? FREE_PLAN_CRON_BUDGET : undefined,
    ...sharing,
  };
  // A config for another instance name keeps its vars, never its database id or its address: those are the other
  // instance's (an empty origin also comments its custom domain out).
  let toml = renderToml(base, same ? values : { ...values, origin, databaseId: PLACEHOLDER });
  deps.writeFile(SELF_HOST_TOML, toml);
  log(`Wrote ${SELF_HOST_TOML}.`);
  const c = ["-c", SELF_HOST_TOML];

  // 3. look before touching anything. Each answer must be positive evidence; anything unreadable stops the run.
  // "Ours" means the config this run started from had already finished a setup for this instance: it names the same
  // Worker and holds the found database's id (database_id is written only after consent, so a run stopped at a
  // question never makes its resources look like ours to the next one).
  const ownedId = same ? was("database_id") : null;
  const lists = await wrangler(["d1", "list", "--json", ...c]);
  const dbs = lists.code === 0 ? parseD1List(lists.stdout) : null;
  if (!dbs) throw new SetupError(`Could not list the account's D1 databases, so nothing was created or deployed:\n${(lists.stderr || lists.stdout || "").trim()}`);
  const foundDb = dbs.find((d) => d.name === dbName) ?? null;
  if (foundDb && !foundDb.id) throw new SetupError(`D1 lists a database "${dbName}" without an id. Check it with \`pnpm exec wrangler d1 list\`.`);
  if (foundDb && RESERVED.databaseId.includes(foundDb.id)) throw new SetupError(`The database "${dbName}" is trov.dev's own (${foundDb.id}). Nothing was created or deployed.`);

  const info = await wrangler(["r2", "bucket", "info", bucket, "--json", ...c]);
  const hasBucket = bucketExists(info, bucket);
  if (hasBucket === null) {
    const out = `${info.stdout}\n${info.stderr}`;
    if (/enable R2|R2 is not enabled|10042/i.test(out)) throw new SetupError("R2 is not enabled on this account yet. Turn it on in the Cloudflare dashboard (R2 Object Storage), then run this again.");
    throw new SetupError(`Could not tell whether the R2 bucket "${bucket}" exists, so nothing was created or deployed:\n${out.trim()}`);
  }

  const deployments = await wrangler(["deployments", "list", "--json", "--name", name, ...c]);
  const hadWorker = workerExists(deployments);
  if (hadWorker === null) throw new SetupError(`Could not tell whether the Worker "${name}" exists, so nothing was created or deployed:\n${(deployments.stderr || deployments.stdout || "").trim()}`);

  // Which secrets the Worker has. A new Worker has none (positive: wrangler said it does not exist). An existing one
  // must give a secret list that parses, or the run stops before anything changes.
  let have = new Set();
  if (hadWorker) {
    const listed = await wrangler(["secret", "list", "--format", "json", ...c]);
    const names = listed.code === 0 ? parseSecretNames(listed.stdout) : null;
    if (!names) {
      throw new SetupError([
        `Could not read the secrets of the Worker "${name}", so setup changed none and created or deployed nothing.`,
        `Check them by hand: pnpm exec wrangler secret list -c ${SELF_HOST_TOML}`,
        "If TROV_KEK is there, never replace it: a new TROV_KEK makes every organization's stored integration secrets unreadable.",
        `wrangler said (exit ${listed.code}):`,
        (listed.stderr || listed.stdout || "(nothing)").trim(),
      ].join("\n"));
    }
    have = new Set(names);
  }

  const dbOurs = Boolean(foundDb) && ownedId === foundDb.id;
  const bucketOurs = dbOurs && was("bucket_name") === bucket;
  const strangers = [];
  if (foundDb && !dbOurs) strangers.push(`the D1 database "${dbName}" (${foundDb.id}): the migrations would run on it`);
  if (hasBucket && !bucketOurs) strangers.push(`the R2 bucket "${bucket}": its files would be served by this instance`);
  if (hadWorker && !dbOurs) strangers.push(`the Worker "${name}" (secrets: ${[...have].join(", ") || "none"}): it would be deployed over`);
  if (strangers.length) {
    log("");
    log(`These already exist on account ${accountLabel}, and ${SELF_HOST_TOML} did not name them as this instance's:`);
    for (const s of strangers) log(`  - ${s}`);
    if (opts.useExisting) log("Using them (--use-existing).");
    else if (!interactive) throw new SetupError("Stopped: setup never adopts something that already exists without asking. Choose another --name, or pass --use-existing if they are this instance's. Nothing was created or deployed.");
    else if (!(await confirm("Are these this instance's, to use as they are?"))) throw new SetupError("Stopped. Nothing was created or deployed. Run setup again with another instance name.");
  }

  log("");
  log("Setup will now:");
  log(`  account   ${accountLabel}`);
  log(`  worker    ${name} (${hadWorker ? "exists: deploy over it" : "new"})`);
  log(`  database  ${dbName} (${foundDb ? `exists: ${foundDb.id}, apply migrations` : "new"})`);
  log(`  bucket    ${bucket} (${hasBucket ? "exists" : "new"})`);
  log(`  origin    ${origin || "the workers.dev address the first deploy prints"}`);
  const shared = SHARING.filter(({ key }) => varIsTrue(toml, key)).map((s) => s.short);
  log(`  sharing   ${shared.length ? `tells trov.dev ${shared.join("; and ")}` : "nothing is sent to trov.dev"}`);
  if (!interactive) log("Going ahead (--yes).");
  else if (!(await confirm("Go ahead?"))) throw new SetupError("Stopped. Nothing was created or deployed.");

  // 4. the database and the bucket
  let databaseId = foundDb ? foundDb.id : null;
  let createdDb = false;
  if (databaseId) {
    log(`Using the D1 database "${dbName}" (${databaseId}).`);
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

  if (hasBucket) {
    log(`Using the R2 bucket "${bucket}".`);
  } else {
    log(`Creating the R2 bucket "${bucket}"…`);
    await must("Creating the R2 bucket", ["r2", "bucket", "create", bucket, ...c]);
  }

  // 5. migrations (they leave a new database with no organization in it)
  log("Applying the database migrations…");
  await must("Applying the migrations", ["d1", "migrations", "apply", "DB", "--remote", ...c], { env: { CI: "true" } });

  // 6. secrets made here (only those step 3 showed absent), build, deploy. TROV_KEK is never replaced.
  const secrets = {};
  if (!have.has("COOKIE_SECRET")) secrets.COOKIE_SECRET = deps.random(32, "hex");
  let newKek = null;
  if (!have.has("TROV_KEK")) newKek = secrets.TROV_KEK = deps.random(32, "base64");
  // Shown BEFORE the deploy that stores it, and again at the end: a run that stops in between (a failed second deploy,
  // Ctrl-C at the client id) has already stored a key that no later run can show.
  if (newKek) {
    log("");
    log("This instance's encryption key. Save it in a password manager now; the deploy stores it and Cloudflare never shows it:");
    log(`  TROV_KEK=${newKek}`);
    log("");
  }

  let url = await buildAndDeploy(toml, providers, secrets, deps, wrangler, log);
  if (!origin) {
    if (!url) throw new SetupError(`Deployed, but could not read the workers.dev address from wrangler's output. Set PUBLIC_ORIGIN in ${SELF_HOST_TOML} and run \`pnpm run self-host:upgrade\`.`);
    origin = url;
    toml = renderToml(toml, { origin });
    deps.writeFile(SELF_HOST_TOML, toml);
    log(`Your instance is at ${origin}. Deploying again so its links use that address…`);
    await buildAndDeploy(toml, providers, {}, deps, wrangler, log);
  }

  // 8. sign-in credentials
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

  // 9. what's left
  log("");
  log(`Trov is deployed at ${origin}`);
  if (newKek) {
    log("");
    log("TROV_KEK (shown above too) is stored as a Worker secret. If you have not saved a copy in a password manager, do it now:");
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

/** A config from before TROV_ADMINS refused logins: convert them (written back, logged). A failed lookup changes
 *  nothing and does not stop the upgrade: the Worker ignores that entry and logs it. */
async function upgradeAdmins(toml, deps) {
  const raw = readTomlString(toml, "TROV_ADMINS") ?? "";
  if (!adminEntries(raw).some((e) => adminLogin(e))) return toml;
  const r = await resolveAdmins(raw, deps.fetch ?? fetch);
  if (r.errors.length) {
    deps.log(`TROV_ADMINS still lists a GitHub login, which the Worker ignores:\n${r.errors.join("\n")}\nReplace it with an email address or github:<id> in ${SELF_HOST_TOML}.`);
    return toml;
  }
  for (const { login, id } of r.resolved) deps.log(`TROV_ADMINS: GitHub login ${login} is now github:${id}.`);
  const next = setTomlString(toml, "TROV_ADMINS", r.value);
  deps.writeFile(SELF_HOST_TOML, next);
  return next;
}

/** `upgrade`: new migrations, a fresh web build, a deploy. Never touches a secret. */
export async function runUpgrade(opts, deps) {
  let toml = deps.readFile(SELF_HOST_TOML);
  if (!toml) throw new SetupError(`${SELF_HOST_TOML} is missing. Run \`pnpm run setup\` first.`);
  const refused = reservedNameErrors({
    name: /^name\s*=\s*"([^"]+)"/m.exec(toml)?.[1], dbName: readTomlString(toml, "database_name") ?? undefined, bucket: readTomlString(toml, "bucket_name") ?? undefined,
  });
  if (RESERVED.databaseId.includes(readTomlString(toml, "database_id") ?? "")) refused.push("Its database_id is trov.dev's own D1 database.");
  if (refused.length) throw new SetupError(`${SELF_HOST_TOML} points at trov.dev's own resources, so nothing was deployed:\n${refused.join("\n")}\nEdit it to name your instance's own Worker, database and bucket.`);
  const wenv = opts.accountId ? { CLOUDFLARE_ACCOUNT_ID: opts.accountId } : {};
  const wrangler = (args, o = {}) => deps.wrangler(args, { ...o, env: { ...wenv, ...(o.env ?? {}) } });
  const c = ["-c", SELF_HOST_TOML];
  // Which sign-in providers are set decides the sign-in screen the build shows. Read first: unreadable stops the
  // upgrade before the migrations, rather than building a screen with the wrong buttons.
  const listed = await wrangler(["secret", "list", "--format", "json", ...c]);
  const names = listed.code === 0 ? parseSecretNames(listed.stdout) : null;
  if (!names) throw new SetupError(`Could not read the Worker's secret list (to know which sign-in providers are set), so nothing was migrated or deployed. Check it with \`pnpm exec wrangler secret list -c ${SELF_HOST_TOML}\`:\n${(listed.stderr || listed.stdout || "(nothing)").trim()}`);
  const have = new Set(names);
  toml = await upgradeAdmins(toml, deps);
  deps.log("Applying new database migrations…");
  const m = await wrangler(["d1", "migrations", "apply", "DB", "--remote", ...c], { env: { CI: "true" } });
  if (m.code !== 0) throw new SetupError(`Applying the migrations failed:\n${(m.stderr || m.stdout).trim()}`);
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
    file = SECRETS_FILE;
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

/**
 * The account this run uses, chosen explicitly: --account-id, or CLOUDFLARE_ACCOUNT_ID (named and confirmed), or the
 * login's only account. Several accounts and neither given: the operator picks one (no default), or, with --yes, the
 * run stops and lists them.
 */
async function chooseAccount(opts, who, deps, { interactive, ask, confirm, log }) {
  const list = who.accounts;
  const label = (a) => `${a.name} (${a.id})`;
  const listing = list.map((a) => `  ${a.id}  ${a.name}`).join("\n");
  const visible = (id) => list.find((a) => a.id === id) ?? null;
  if (opts.accountId) {
    if (list.length && !visible(opts.accountId)) throw new SetupError(`--account-id ${opts.accountId} is not an account this login can see:\n${listing}`);
    return opts.accountId;
  }
  const fromEnv = deps.env.CLOUDFLARE_ACCOUNT_ID;
  if (fromEnv) {
    const a = visible(fromEnv);
    if (list.length && !a) throw new SetupError(`CLOUDFLARE_ACCOUNT_ID is ${fromEnv}, which is not an account this login can see:\n${listing}`);
    log(`CLOUDFLARE_ACCOUNT_ID is set in your environment. It names the account ${a ? label(a) : fromEnv}.`);
    if (interactive && !(await confirm("Set up Trov on that account?"))) throw new SetupError("Stopped. Pass --account-id, or unset CLOUDFLARE_ACCOUNT_ID, to choose another account.");
    return fromEnv;
  }
  if (list.length === 1) return list[0].id;
  if (list.length === 0) throw new SetupError("wrangler lists no account for this login. Pass --account-id.");
  if (!interactive) throw new SetupError(`Your login has ${list.length} accounts. Choose one with --account-id:\n${listing}`);
  log("Your login has several Cloudflare accounts:");
  list.forEach((a, i) => log(`  ${i + 1}. ${label(a)}`));
  for (let i = 0; i < 5; i++) {
    const pick = (await ask("Which one should run Trov? Its number or account id")).trim();
    const n = /^\d+$/.test(pick) ? Number(pick) : NaN;
    const a = Number.isInteger(n) && n >= 1 && n <= list.length ? list[n - 1] : visible(pick);
    if (a) return a.id;
    log(`  Pick one of the ${list.length} above, by number or id.`);
  }
  throw new SetupError("No account chosen. Pass --account-id.");
}

async function askValid(ask, question, def, ok, hint, log, allowEmpty = false) {
  for (let i = 0; i < 5; i++) {
    const a = await ask(question, def);
    if ((allowEmpty && a === "") || ok(a)) return a;
    log(`  That is not valid: ${hint}.`);
    if (def !== undefined && !ok(def)) def = undefined; // a default that is itself refused must not come back
  }
  throw new SetupError(`${question}: no valid answer (${hint}).`);
}
