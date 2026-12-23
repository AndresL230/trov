// Platform › Instance (superadmin, self-hosted only): this instance's setup, read-only, over
// GET /api/platform/instance (shared/instance-status-core.ts). One card of rows, a setting's name and what it is.
// Below it, the Keys section (platform-keys.ts): the optional keys a superadmin may paste instead of Worker secrets.
// A state that needs attention carries a mark (marks.ts `kindMark`); the normal state and an optional feature that is
// simply off are plain words. A secret is only ever "Set" or missing: the Worker never sends more.
//
// Purely presentational: props in, markup out; Try again dispatches `platReload`.
import type { InstanceStatus } from "@shared/instance-status-core";
import { esc, attr, surface } from "./ui";
import { kindMark } from "./marks";
import { O_LABEL, tabLead } from "./org-ui";
import { skRows } from "./skeleton";
import { keysSection, type KeysUi } from "./platform-keys";

export interface InstanceTabProps { status: "idle" | "loading" | "ok" | "error"; data: InstanceStatus | null; keys?: KeysUi }

const QUIET = "font-size:12px;color:var(--fg-55);line-height:1.5";
const CODE = "font-family:var(--code);font-size:12px;color:var(--fg);overflow-wrap:anywhere";

const row = (key: string, label: string, value: string, note = ""): string =>
  `<div data-instance-row="${attr(key)}" style="display:flex;gap:16px;align-items:flex-start;padding:12px 20px;border-bottom:1px solid var(--border);margin-bottom:-1px;flex-wrap:wrap">
    <div style="${O_LABEL};flex:0 0 190px;padding-top:1px">${esc(label)}</div>
    <div style="flex:1 1 260px;min-width:0;font-size:13px;color:var(--fg);line-height:1.5"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${value}</div>${note ? `<div style="${QUIET};margin-top:3px">${note}</div>` : ""}</div>
  </div>`;

const code = (s: string): string => `<span style="${CODE}">${esc(s)}</span>`;
const list = (entries: string[]): string => entries.map(code).join(`<span aria-hidden="true" style="color:var(--fg-40)">, </span>`);
const providerWords = (s: InstanceStatus["signIn"]): string[] => [s.github ? "GitHub" : "", s.google ? "Google" : ""].filter(Boolean);

/** The rows, in the order an operator sets them up. */
export function instanceRows(d: InstanceStatus): string {
  const providers = providerWords(d.signIn);
  return [
    row("mode", "Self-hosted mode", "On", `${code("TROV_SELF_HOSTED")}: no plans or billing; every organization has Enterprise limits.`),
    row("origin", "Public address", d.origin.source === "config"
      ? code(d.origin.value)
      : `${code(d.origin.value)}${kindMark("Not set", "warn", 12, "PUBLIC_ORIGIN is empty, so this is the address this page was opened on.")}`,
    d.origin.source === "config" ? `From ${code("PUBLIC_ORIGIN")}.`
      : d.origin.workersDev ? `You opened this on a workers.dev address. Set ${code("PUBLIC_ORIGIN")} to the instance's address, so links and sign-in callbacks don't follow whichever host a request used.`
      : `Set ${code("PUBLIC_ORIGIN")}: until then links follow the address each request came in on, and digest mail is sent without links.`),
    row("signin", "Sign-in providers", providers.length
      ? esc(providers.join(", "))
      : kindMark("None", "bad", 12, "Nobody can sign in until a provider's client id and secret are both set."),
    providers.length === 2 ? "" : `Another provider needs its two secrets: ${providers.includes("GitHub") ? `${code("GOOGLE_CLIENT_ID")}, ${code("GOOGLE_CLIENT_SECRET")}` : `${code("GITHUB_CLIENT_ID")}, ${code("GITHUB_CLIENT_SECRET")}`}.`),
    row("signup", "Who may sign up", d.signup.mode === "open" ? "Anyone" : `Restricted: ${list(d.signup.entries)}`,
      d.signup.mode === "open" ? `${code("TROV_SIGNUP_ALLOW")} is empty. Invited people and existing accounts always get in.` : `From ${code("TROV_SIGNUP_ALLOW")}. Invited people and existing accounts always get in.`),
    row("admins", "Instance admins from config", d.admins.count
      ? `${d.admins.count} ${d.admins.count === 1 ? "entry" : "entries"}: ${list(d.admins.entries)}`
      : kindMark("None", "warn", 12, "TROV_ADMINS is empty: superadmins are granted only here, in Admins."),
    `${code("TROV_ADMINS")}: each becomes a superadmin when they sign in. Removing one here does not take that away; do it in Admins.`),
    row("mail", "Mail", d.mail.mode === "resend"
      ? (d.mail.resendKey ? `Sent with Resend from ${code(d.mail.from)}` : `Resend ${kindMark("Key missing", "bad", 12, "NOTIFICATIONS_MODE is resend, but RESEND_API_KEY is not set: every send fails.")}`)
      : "Local: no mail is sent",
    `${code("NOTIFICATIONS_MODE")}. Support reports ${d.mail.mode === "resend" && d.mail.supportInbox ? `are mailed to ${code(d.mail.supportInbox)}` : "appear only in Support"}.`),
    row("ai", "AI summaries and Ask Trov", d.ai ? "On" : "Off", d.ai ? `${code("ANTHROPIC_API_KEY")} is set. Each organization can still turn AI off.` : `Set ${code("ANTHROPIC_API_KEY")} to turn them on.`),
    row("github-app", "GitHub App", d.githubApp ? "Set up" : "Not set up", d.githubApp ? "Organizations can connect repositories by installing it." : "Organizations connect repositories with a pasted token."),
    row("sandboxes", "Sandboxes", d.sandboxes ? "On" : "Off", d.sandboxes ? `The ${code("SANDBOX")} binding is present.` : `No ${code("SANDBOX")} binding: no sandbox tools or screens.`),
    row("cron", "Cron subrequest budget", esc(String(d.cron.budget)), d.cron.fromVar ? `From ${code("TROV_CRON_SUBREQUEST_BUDGET")}.` : "The default, for Workers Paid. On Workers Free set 45."),
    row("cookie-secret", "COOKIE_SECRET", d.secrets.cookieSecret ? "Set" : kindMark("Missing", "bad", 12, "Sessions cannot be signed: nobody can sign in."), "Signs sessions and sign-in cookies. Its value is never shown."),
    row("kek", "TROV_KEK", d.secrets.kek ? "Set" : kindMark("Missing", "warn", 12, "Stored credentials cannot be saved or read."), "Encrypts the credentials organizations store. Its value is never shown; keep your own copy."),
    row("share-instance", "Tell Trov this copy exists", d.sharing.instance ? "On" : "Off", `${code("TROV_SHARE_INSTANCE")}: ${d.sharing.instance ? "once a day, a random id and the version go to trov.dev, and nothing else." : `nothing is sent. Set it to ${code("true")} to send trov.dev a random id and the version once a day.`}`),
    row("share-reports", "Send reports to Trov", d.sharing.reports ? "On" : "Off", `${code("TROV_SHARE_REPORTS")}: ${d.sharing.reports ? "bug reports and feature requests are also copied to trov.dev, without who wrote them. Questions stay here." : `nothing is sent. Set it to ${code("true")} to copy bug reports and feature requests to trov.dev, without who wrote them.`}`),
    row("source", "Source", `<a href="${attr(d.sourceRepo)}" target="_blank" rel="noopener" style="${CODE};color:var(--fg-70)">${esc(d.sourceRepo)}</a>`, `${code("TROV_SOURCE_REPO")}, else upstream (AGPL-3.0 section 13).`),
    row("entity", "Run by", d.legalEntity ? esc(d.legalEntity) : "Nobody named", `${code("LEGAL_ENTITY")}: the footer's line.`),
  ].join("");
}

export function instanceTab(p: InstanceTabProps): string {
  const lead = tabLead("How this instance is set up, from its vars and secrets. Change them with wrangler or in the Cloudflare dashboard, then deploy. The optional keys can also be pasted under Keys, below.");
  if (!p.data) {
    return lead + (p.status === "error"
      ? `<div role="alert" style="font-size:13px;color:var(--fg-70);padding:10px 0">Couldn't load this instance's setup. <button type="button" data-act="platReload" class="cnpy-mutelink" style="padding:0;font-size:13px;font-weight:500;color:var(--accent)">Try again</button></div>`
      : skRows("plat-instance", "Loading this instance's setup…", 6, { trail: 120, pad: "14px 0" }));
  }
  return `${lead}<div data-instance-status${surface("overflow:hidden", { cls: "plat-table" })}>${instanceRows(p.data)}</div>${p.keys ? keysSection(p.keys) : ""}`;
}
