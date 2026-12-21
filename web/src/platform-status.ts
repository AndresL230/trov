// Instance › Status: what this instance is configured to do, how its background work is doing, and what it is
// (docs/architecture/organizations.md › The instance's status). Someone's own instance only (platform-core.ts
// `platTabs`); the facts are `GET /api/platform/instance` (shared/instance-status-core.ts), the words are here.
//
//   STATUS — one row per capability: a mark and a word (marks.ts `kindMark`, never colour alone), one sentence on
//            what that means for the people using this instance, and how to change it. Configuration lives in the
//            operator's Cloudflare account (vars and secrets), so "how" is the exact command or var from
//            SELF_HOSTING.md; a secret's value never reaches this page, so there is nothing to show or copy back.
//   HEALTH — the newest trace each scheduled job left, the newest webhook event and mail, the migrations, the bytes
//            stored: "Fine" or one sentence. Unknown is said as "Not known yet", never 0 (CLAUDE.md invariant 7).
//   ABOUT  — version and commit as the build knew them, the licence, the source link the instance serves, the
//            third-party notices, the fork reminder (AGPL-3.0 section 13). No update check: nothing calls out.
//
// Purely presentational: state in, markup out. `now` is passed in so every "ago" is testable.
import type { InstanceCapabilities, InstanceHealth, InstanceStatus } from "@shared/instance-status-core";
import { NOTICES_PATH, SOURCE_PATH } from "@shared/legal-core";
import { esc, attr, surface, COPY_BTN_LOOK, COPY_GLYPH } from "./ui";
import { kindMark, type StateKind } from "./marks";
import { tabLead, leadFlag, O_HEAD } from "./org-ui";
import { skRows } from "./skeleton";
import { formatBytes } from "./platform-usage";
import { buildCommit } from "./instance";
import { LATEST_VERSION } from "./release-latest";
import type { PlatSlice } from "./platform-core";

// ── the commands (SELF_HOSTING.md, word for word) ────────────────────────────
const CONFIG = "wrangler.self-host.toml";
/** Set a Worker secret (SELF_HOSTING.md › Secrets). The value is typed at wrangler's prompt, never on the line. */
export const secretCommand = (name: string): string => `pnpm exec wrangler secret put ${name} -c ${CONFIG}`;
/** Apply a changed var: a deploy sets vars from the file (SELF_HOSTING.md › Vars, Upgrading). */
export const APPLY_COMMAND = "pnpm run self-host:upgrade";
const code = (t: string): string => `<code>${esc(t)}</code>`;
/** "Set X under [vars] in the config, then run:" — the sentence before `APPLY_COMMAND`. */
const setVar = (assign: string, lead = "Set"): string => `${lead} ${code(assign)} under ${code("[vars]")} in ${code(CONFIG)}, then run:`;

// ── rows ─────────────────────────────────────────────────────────────────────
export interface StatusRow {
  key: string;
  label: string;
  kind: StateKind;
  /** The state, one or two sentence-case words. */
  word: string;
  /** What the state means for the people using this instance (markup: escaped text and `<code>`). */
  say: string;
  /** How to change it: a line of words (markup) and the commands under it. Absent: nothing to do. */
  how?: { text: string; commands: string[] };
  /** Not in its ready state: counted in the lead. */
  attention: boolean;
}

const list = (items: string[]): string => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function signInRow(c: InstanceCapabilities): StatusRow {
  const names = { github: "GitHub", google: "Google" } as const;
  const keys = ["github", "google"] as const;
  const ready = keys.filter((k) => c.sign_in[k] === "ready");
  const partial = keys.filter((k) => c.sign_in[k] === "partial");
  const unset = keys.filter((k) => c.sign_in[k] === "not_set");
  const secrets = (k: "github" | "google") => [secretCommand(`${k.toUpperCase()}_CLIENT_ID`), secretCommand(`${k.toUpperCase()}_CLIENT_SECRET`)];
  const base = { key: "sign_in", label: "Sign-in providers" };
  if (partial.length) {
    const who = list(partial.map((k) => names[k]));
    return { ...base, kind: "warn", word: "Incomplete", attention: true,
      say: `${esc(who)} sign-in has only one of its two secrets, so it is not offered.${ready.length ? ` People sign in with ${esc(list(ready.map((k) => names[k])))}.` : " Nobody can sign in."}`,
      how: { text: "Set both of its secrets:", commands: partial.flatMap(secrets) } };
  }
  if (!ready.length) {
    return { ...base, kind: "bad", word: "Not set", attention: true, say: "No sign-in provider is set up, so nobody can sign in once sessions end.",
      how: { text: "Set both secrets of GitHub or of Google:", commands: secrets("github") } };
  }
  return { ...base, kind: "good", word: "Ready", attention: false,
    say: `People sign in with ${esc(list(ready.map((k) => names[k])))}.${unset.length ? ` ${esc(names[unset[0]])} is not set up.` : ""}`,
    ...(unset.length ? { how: { text: `To add ${esc(names[unset[0]])} sign-in, create its OAuth app and set both secrets:`, commands: secrets(unset[0]) } } : {}) };
}

function keyRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "encryption_key", label: "Encryption key" };
  const k = c.encryption_key;
  if (k.state === "ready") {
    return { ...base, kind: "good", word: "Ready", attention: false,
      say: `Organizations can store GitHub tokens and hosting keys. Keep a copy of ${code("TROV_KEK")} outside Cloudflare and never replace it: a new one makes every stored secret unreadable.${k.rotating ? ` A rotation is under way (${code("TROV_KEK_PREVIOUS")} is set).` : ""}` };
  }
  const how = { text: `Generate one with ${code("openssl rand -base64 32")}, save a copy, then:`, commands: [secretCommand("TROV_KEK")] };
  return k.state === "missing"
    ? { ...base, kind: "bad", word: "Not set", attention: true, say: "Connecting a repository with a token or adding a hosting provider fails. Nothing is ever stored unencrypted instead.", how }
    : { ...base, kind: "bad", word: "Not a key", attention: true, say: `${code("TROV_KEK")} is set but is not 32 bytes of base64, so organizations cannot store or read a secret.`, how };
}

function addressRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "address", label: "Public address" };
  const a = c.address;
  const how = { text: setVar(`PUBLIC_ORIGIN = "${a.seen}"`), commands: [APPLY_COMMAND] };
  if (a.matches) return { ...base, kind: "good", word: "Ready", attention: false, say: `Links in mail and in agents' results, and the sign-in callbacks, use ${code(a.configured ?? a.seen)}.` };
  if (a.configured === null) {
    return { ...base, kind: "warn", word: "Not set", attention: true,
      say: `${code("PUBLIC_ORIGIN")} is not set, so links are built from the address each request came to, and digest mail carries relative links.`, how };
  }
  return { ...base, kind: "warn", word: "Differs", attention: true,
    say: `You opened this page at ${code(a.seen)}, but links and sign-in callbacks use ${code(a.configured)}. If people use this address, sign-in sends them to the other one.`, how };
}

function mailRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "mail", label: "Mail" };
  const m = c.mail;
  const support = m.support_to ? "" : ` Support reports are kept here and not mailed (${code("SUPPORT_NOTIFY_EMAIL")} is empty).`;
  if (m.mode === "resend" && m.key && !m.from_set) {
    return { ...base, kind: "warn", word: "Sender not set", attention: true, say: `${code("MAIL_FROM")} is not set, so mail leaves as ${code(m.from)}, an address your Resend account cannot send from.`,
      how: { text: setVar('MAIL_FROM = "trov@your-domain"'), commands: [APPLY_COMMAND] } };
  }
  if (m.mode === "resend" && m.key) {
    return { ...base, kind: "good", word: "Ready", attention: false, say: `Invitations, digests and notices are sent from ${code(m.from)}.${support}` };
  }
  if (m.mode === "resend") {
    return { ...base, kind: "bad", word: "Key missing", attention: true, say: `Mail is switched on but ${code("RESEND_API_KEY")} is not set, so every send fails.`,
      how: { text: "Set the Resend key:", commands: [secretCommand("RESEND_API_KEY")] } };
  }
  return { ...base, kind: "off", word: "Off", attention: true,
    say: "This instance sends no email. An invitation waits in Trov until the person signs in, so tell them the address; nobody gets a digest.",
    how: { text: `Verify a sending domain with Resend, set ${code('NOTIFICATIONS_MODE = "resend"')} and ${code('MAIL_FROM = "trov@your-domain"')} under ${code("[vars]")} in ${code(CONFIG)}, then:`,
      commands: [secretCommand("RESEND_API_KEY"), APPLY_COMMAND] } };
}

function aiRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "ai", label: "AI key" };
  return c.ai
    ? { ...base, kind: "good", word: "Ready", attention: false, say: "Summaries, the My Work brief, roadmap themes and Ask Trov work for every organization that keeps AI switched on. Your Anthropic key pays for them." }
    : { ...base, kind: "off", word: "Not set", attention: true, say: "Summaries, the My Work brief, roadmap themes and Ask Trov stay off for everyone.",
        how: { text: "Set your Anthropic API key:", commands: [secretCommand("ANTHROPIC_API_KEY")] } };
}

function tagsRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "tag_suggestions", label: "Tag suggestions key" };
  return c.tag_suggestions
    ? { ...base, kind: "good", word: "Ready", attention: false, say: "An organization's admin can have Trov suggest tags for existing items." }
    : { ...base, kind: "off", word: "Not set", attention: true, say: "Tag suggestions for existing items stay off. Nothing else is affected.",
        how: { text: "Set your TypeSafe AI key:", commands: [secretCommand("TYPESAFE_API_KEY")] } };
}

function githubAppRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "github_app", label: "GitHub App" };
  const g = c.github_app;
  const parts: [boolean, string][] = [[g.slug, "GITHUB_APP_SLUG"], [g.id, "GITHUB_APP_ID"], [g.private_key, "GITHUB_APP_PRIVATE_KEY"], [g.webhook_secret, "GITHUB_APP_WEBHOOK_SECRET"]];
  const missing = parts.filter(([set]) => !set).map(([, name]) => name);
  if (!missing.length) return { ...base, kind: "good", word: "Ready", attention: false, say: "Organizations connect their repositories by installing your GitHub App, with no pasted token." };
  const secrets = missing.filter((n) => n !== "GITHUB_APP_SLUG").map(secretCommand);
  const slug = missing.includes("GITHUB_APP_SLUG");
  if (missing.length === parts.length) {
    return { ...base, kind: "off", word: "Not set", attention: true, say: "Organizations connect a repository with a pasted token. Repository signals work the same once they do.",
      how: { text: `Register a GitHub App (${code("docs/architecture/github-app.md")} lists its permissions and events), set ${code("GITHUB_APP_SLUG")} under ${code("[vars]")} in ${code(CONFIG)}, then:`, commands: [...secrets, APPLY_COMMAND] } };
  }
  const connects = g.slug && g.id && g.private_key;
  return { ...base, kind: "warn", word: "Incomplete", attention: true,
    say: `${list(missing.map(code))} ${missing.length === 1 ? "is" : "are"} not set. ${connects ? "Organizations can install the App, but its webhook deliveries are refused." : "Organizations are offered only the pasted token."}`,
    how: { text: slug ? `Set ${code("GITHUB_APP_SLUG")} under ${code("[vars]")} in ${code(CONFIG)}${secrets.length ? ", set the missing secrets" : ""}, then:` : "Set the missing secrets:", commands: [...secrets, ...(slug ? [APPLY_COMMAND] : [])] } };
}

function sandboxesRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "sandboxes", label: "Sandboxes runner" };
  return c.sandboxes
    ? { ...base, kind: "good", word: "Ready", attention: false, say: "Agents can use the sandbox tools, and organizations see the Sandboxes screen. Your Daytona key pays for them." }
    : { ...base, kind: "off", word: "Off", attention: true, say: "No Sandboxes screen, tab or limit is shown, and agents are offered no sandbox tool.",
        how: { text: `Deploy the runner with your Daytona key, then uncomment the ${code("[[services]]")} block in ${code(CONFIG)} and run the upgrade:`,
          commands: ["pnpm run deploy:sandbox", "pnpm exec wrangler secret put DAYTONA_API_KEY -c workers/sandbox/wrangler.toml", APPLY_COMMAND] } };
}

function cronRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "cron_budget", label: "Cron budget" };
  const b = c.cron_budget;
  const n = b.value.toLocaleString("en-US");
  return b.value > 50
    ? { ...base, kind: "good", word: "Ready", attention: false, say: `Each run of the repository jobs may make up to ${n} requests, which needs Workers Paid. On the Free plan a run stops at 50.`,
        how: { text: setVar('TROV_CRON_SUBREQUEST_BUDGET = "45"', "On Workers Free, set"), commands: [APPLY_COMMAND] } }
    : { ...base, kind: "good", word: "Ready", attention: false, say: `Each run of the repository jobs may make up to ${n} requests, which fits Workers Free. Repository data refreshes more slowly at this budget.`,
        how: { text: setVar('TROV_CRON_SUBREQUEST_BUDGET = "900"', "On Workers Paid, set"), commands: [APPLY_COMMAND] } };
}

function signupRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "signup", label: "Sign-up policy" };
  const s = c.signup;
  const how = { text: setVar('TROV_SIGNUP_ALLOW = "@example.com, github-org:<org>"'), commands: [APPLY_COMMAND] };
  if (s.policy === "open") {
    return { ...base, kind: "waiting", word: "Open", attention: true, say: "Anyone who can reach this address can create an account. They see nothing of an organization until one invites them.", how };
  }
  const who = [
    ...(s.domains.length ? [`people with a verified ${s.domains.map((d) => code(`@${d}`)).join(" or ")} address`] : []),
    ...(s.github_orgs.length ? [`members of the GitHub ${s.github_orgs.length === 1 ? "organization" : "organizations"} ${list(s.github_orgs.map(code))}`] : []),
  ];
  return who.length
    ? { ...base, kind: "good", word: "Restricted", attention: false, say: `Only ${who.join(", and ")} can create an account. People with an account or an invitation always get in.`, how }
    : { ...base, kind: "bad", word: "Closed", attention: true, say: `${code("TROV_SIGNUP_ALLOW")} is set but has no usable entry, so nobody new can create an account. Invited people still can.`, how };
}

function adminsRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "admins", label: "Instance admins" };
  const a = c.admins;
  const listed = a.listed ? `${code("TROV_ADMINS")} lists ${plural(a.listed, "name")}: each becomes an admin when they sign in.` : `${code("TROV_ADMINS")} lists nobody.`;
  const how = { text: setVar('TROV_ADMINS = "<github login or email>"', "Add or remove an admin in People and admins. To name one before they have signed in, set"), commands: [APPLY_COMMAND] };
  if (a.count === null) return { ...base, kind: "waiting", word: "Not known yet", attention: false, say: `Trov couldn't count the admins just now. ${listed}`, how };
  return { ...base, kind: a.count === 1 ? "waiting" : "good", word: a.count === 1 ? "One admin" : "Ready", attention: false,
    say: `${a.count === 1 ? "1 person can" : `${a.count} people can`} open this area. ${listed} Removing a name from the list does not take admin away.${a.count === 1 ? " With one admin, nobody else can get in if that account is lost." : ""}`, how };
}

function sourceRow(c: InstanceCapabilities): StatusRow {
  const base = { key: "source", label: "Source repository" };
  const s = c.source;
  const how = { text: setVar('TROV_SOURCE_REPO = "https://github.com/<you>/<your-fork>"'), commands: [APPLY_COMMAND] };
  return s.upstream
    ? { ...base, kind: "waiting", word: "Upstream", attention: false, say: `${code(SOURCE_PATH)} and connected agents point to the upstream repository. If you changed the code, point this at your fork (AGPL-3.0 section 13).`, how }
    : { ...base, kind: "good", word: "Your repository", attention: false, say: `${code(SOURCE_PATH)} and connected agents point to ${code(s.repo)}.` };
}

/** One row per capability the Worker knows about, in the order an operator sets them up. */
export function statusRows(c: InstanceCapabilities): StatusRow[] {
  return [signInRow(c), keyRow(c), addressRow(c), mailRow(c), aiRow(c), tagsRow(c), githubAppRow(c), sandboxesRow(c), cronRow(c), signupRow(c), adminsRow(c), sourceRow(c)];
}

// ── health ───────────────────────────────────────────────────────────────────
export interface HealthLine { key: string; label: string; kind: StateKind | null; word: string; say: string; commands?: string[]; attention: boolean }

/** "4 minutes ago", "3 hours ago", "2 days ago", then the date. */
export function ago(iso: string, now: number): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "at an unknown time";
  const mins = Math.max(0, Math.round((now - then) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${plural(mins, "minute")} ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${plural(hrs, "hour")} ago`;
  const days = Math.round(hrs / 24);
  if (days < 14) return `${plural(days, "day")} ago`;
  return `on ${new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
}
/** The repo jobs run every 10 minutes: half an hour without a trace is late. */
const REPO_LATE_MS = 30 * 60_000;
const NOT_READ = { kind: "warn" as const, word: "Not read", say: "Trov couldn't read this just now.", attention: true };
const unknown = (say: string) => ({ kind: "waiting" as const, word: "Not known yet", say, attention: false });
const fine = (say: string) => ({ kind: "good" as const, word: "Fine", say, attention: false });
const stem = (file: string): string => file.replace(/\.sql$/, "");

export function healthLines(h: InstanceHealth, c: InstanceCapabilities, now: number): HealthLine[] {
  const repo = { key: "repo", label: "Repository jobs" };
  const daily = { key: "daily_digest", label: "Daily digest" };
  const weekly = { key: "weekly_digest", label: "Weekly digest" };
  const digest = (at: string | null) => (at ? fine(`Last ran ${ago(at, now)}.`) : unknown("No run has left a trace. One does when somebody is due a digest."));
  const jobs: HealthLine[] = h.jobs === null
    ? [{ ...repo, ...NOT_READ }, { ...daily, ...NOT_READ }, { ...weekly, ...NOT_READ }]
    : [
        h.jobs.repo === null ? { ...repo, ...unknown("No run has left a trace. One does once an organization has a repository or an environment.") }
          : now - new Date(h.jobs.repo).getTime() > REPO_LATE_MS
            ? { ...repo, kind: "warn", word: "Late", attention: true, say: `Last ran ${ago(h.jobs.repo, now)}. They run every 10 minutes: check the Worker's cron triggers in the Cloudflare dashboard.` }
            : { ...repo, ...fine(`Last ran ${ago(h.jobs.repo, now)}.`) },
        { ...daily, ...digest(h.jobs.daily_digest) },
        { ...weekly, ...digest(h.jobs.weekly_digest) },
      ];

  const hook = { key: "webhook", label: "GitHub webhook" };
  const webhook: HealthLine = h.webhook === null ? { ...hook, ...NOT_READ }
    : h.webhook.last_received_at ? { ...hook, ...fine(`Last event received ${ago(h.webhook.last_received_at, now)}.`) }
    : { ...hook, ...unknown("No repository event has arrived by webhook.") };

  const m = { key: "mail", label: "Mail" };
  const mail: HealthLine = c.mail.mode !== "resend" ? { ...m, kind: "off", word: "Off", say: "This instance sends no email.", attention: false }
    : h.mail === null ? { ...m, ...NOT_READ }
    : h.mail.last_failed_at && (!h.mail.last_sent_at || h.mail.last_failed_at > h.mail.last_sent_at)
      ? { ...m, kind: "bad", word: "Failing", attention: true, say: `The last send failed ${ago(h.mail.last_failed_at, now)}. ${h.mail.last_sent_at ? `The last one that worked was ${ago(h.mail.last_sent_at, now)}.` : "None has worked yet."} Check the Resend key and that Resend may send from ${code(c.mail.from)}.` }
    : h.mail.last_sent_at ? { ...m, ...fine(`Last sent ${ago(h.mail.last_sent_at, now)}.`) }
    : { ...m, ...unknown("Nothing has been sent.") };

  const mg = { key: "migrations", label: "Migrations" };
  const g = h.migrations;
  const migrations: HealthLine = g === null ? { ...mg, ...NOT_READ }
    : g.latest === null ? { ...mg, ...unknown("The database lists no applied migration.") }
    : g.latest === g.expected ? { ...mg, ...fine(`All ${g.applied} are applied.`) }
    : g.latest < g.expected
      ? { ...mg, kind: "bad", word: "Behind", attention: true, commands: [APPLY_COMMAND], say: `The database is at ${code(stem(g.latest))} and this version needs ${code(stem(g.expected))}. Some screens will fail until the rest are applied:` }
      : { ...mg, kind: "warn", word: "Ahead", attention: true, say: `The database is at ${code(stem(g.latest))}, newer than this version's ${code(stem(g.expected))}. Deploy the version those migrations came from.` };

  const st = { key: "storage", label: "Storage" };
  const s = h.storage;
  const storage: HealthLine = s === null ? { ...st, ...NOT_READ } : {
    ...st, kind: null, word: "", attention: false,
    say: `Artifacts hold ${s.artifact_bytes === null ? "an amount not known yet" : esc(formatBytes(s.artifact_bytes))} in your R2 bucket. The database is ${s.database_bytes === null ? "a size not known yet" : esc(formatBytes(s.database_bytes))}.`,
  };
  return [...jobs, webhook, mail, migrations, storage];
}

// ── markup ───────────────────────────────────────────────────────────────────
/** A command in a box with Copy in its corner (the look of mcp-connect.ts `copyBox`; the act carries the text). */
function commandBox(command: string): string {
  return `<div class="plat-st-cmd" style="border-radius:8px"><pre>${esc(command)}</pre><button type="button" data-act="platCopy" data-arg="${attr(command)}" class="cnpy-copybtn" title="Copy" aria-label="${attr(`Copy the command ${command}`)}" style="position:absolute;top:5px;right:5px;${COPY_BTN_LOOK}">${COPY_GLYPH}</button></div>`;
}
const sectionHead = (title: string, aside = "", first = false): string =>
  `<div class="cnpy-sechead${first ? " is-first" : ""}"><h2 style="${O_HEAD};margin:0">${esc(title)}</h2>${aside ? `<span class="cnpy-sechead-a">${aside}</span>` : ""}</div>`;

function statusRow(r: StatusRow): string {
  return `<div class="plat-st-row" data-status="${attr(r.key)}" data-state="${attr(r.kind)}">
    <div class="plat-st-what"><div class="plat-st-name">${esc(r.label)}</div><div class="plat-st-state">${kindMark(r.word, r.kind, 13)}</div></div>
    <div class="plat-st-body"><p class="plat-st-say">${r.say}</p>${r.how ? `<p class="plat-st-how">${r.how.text}</p>${r.how.commands.map(commandBox).join("")}` : ""}</div>
  </div>`;
}
function healthRow(l: HealthLine): string {
  return `<div class="plat-st-row is-health" data-health="${attr(l.key)}"${l.kind ? ` data-state="${attr(l.kind)}"` : ""}>
    <div class="plat-st-what"><div class="plat-st-name">${esc(l.label)}</div></div>
    <div class="plat-st-body"><p class="plat-st-say">${l.kind ? `<span class="plat-st-inline">${kindMark(l.word, l.kind, 13)}</span>` : ""}${l.say}</p>${(l.commands ?? []).map(commandBox).join("")}</div>
  </div>`;
}

/** About: what this instance is. From the build and the instance config, so it draws without the read. */
export function aboutBlock(source: { repo: string; upstream: boolean } | null, version: string = LATEST_VERSION, commit: { sha: string; dirty: boolean } | null = buildCommit()): string {
  const row = (label: string, value: string): string => `<div class="plat-st-row is-health"><div class="plat-st-what"><div class="plat-st-name">${esc(label)}</div></div><div class="plat-st-body"><p class="plat-st-say">${value}</p></div></div>`;
  const link = (href: string, text: string): string => `<a href="${attr(href)}" target="_blank" rel="noopener" class="plat-st-link">${esc(text)}</a>`;
  const v = version === "Unreleased" ? "A build ahead of the last numbered release." : `Version ${esc(version)}.`;
  const c = commit
    ? ` Built from commit ${code(commit.sha.slice(0, 7))}${commit.dirty ? ", with local changes that commit does not hold" : ""}.`
    : " The build did not know its commit.";
  return `${sectionHead("About")}
    <div${surface("overflow:hidden", { cls: "plat-cq" })} data-status-about>
      ${row("Version", `${v}${c} Trov does not check for updates: to upgrade, run ${code("git pull")}, ${code("pnpm install")} and ${code(APPLY_COMMAND)}.`)}
      ${row("Licence", "Trov is free software under the GNU Affero General Public License, version 3 (AGPL-3.0). Everyone who uses this instance over the network may get its source.")}
      ${row("Source code", `${link(SOURCE_PATH, "The source this instance serves")}${source ? `, from ${code(source.repo)}` : ""}.${source?.upstream ? ` <span data-status-fork>This is still the upstream repository. If you changed the code, point ${code("TROV_SOURCE_REPO")} at your fork (AGPL-3.0 section 13).</span>` : ""}`)}
      ${row("Third-party notices", `${link(NOTICES_PATH, "The bundled software and fonts")}, with their licences.`)}
    </div>`;
}

/** Instance › Status. */
export function statusTab(slice: PlatSlice<InstanceStatus | null>, now: number = Date.now()): string {
  const s = slice.data;
  if (!s) {
    // No answer yet (or the read failed): the capability rows cannot be drawn, About still can.
    const top = slice.status === "error"
      ? `<div role="alert" class="plat-st-fail">Trov couldn't read this instance's status. <button type="button" data-act="platReload" class="cnpy-mutelink" style="padding:0;font-size:13px;font-weight:500;color:var(--accent)">Try again</button></div>`
      : skRows("plat-status", "Loading the instance's status…", 6, { trail: 72 });
    return `${top}${aboutBlock(null)}`;
  }
  const rows = statusRows(s.capabilities);
  const lines = healthLines(s.health, s.capabilities, now);
  const open = rows.filter((r) => r.attention).length;
  const ready = rows.length - open;
  const lead = tabLead(`<strong>${ready}</strong> of ${rows.length} capabilities are ready${open ? ` &middot; ${leadFlag(`${open} to decide`, "amber")}` : ""}. Configuration lives in your Cloudflare account, so each row gives the command that changes it. Secrets are never shown here.`);
  const retry = s.health.degraded ? `<button type="button" data-act="platReload" class="cnpy-mutelink" style="padding:0;font-size:12px;font-weight:500;color:var(--accent)">Try again</button>` : `read ${esc(ago(s.at, now))}`;
  return `${lead}
    ${sectionHead("Capabilities", "", true)}
    <div${surface("overflow:hidden", { cls: "plat-cq" })} data-status-rows>${rows.map(statusRow).join("")}</div>
    ${sectionHead("Health", retry)}
    <div${surface("overflow:hidden", { cls: "plat-cq" })} data-status-health${s.health.degraded ? ` data-degraded` : ""}>${lines.map(healthRow).join("")}</div>
    ${aboutBlock(s.capabilities.source)}`;
}
