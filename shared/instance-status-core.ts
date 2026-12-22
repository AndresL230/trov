// Platform › Instance (docs/architecture/organizations.md › Platform › Instance): a read-only status of a SELF-HOSTED
// instance's setup, for its superadmins. Served at `GET /api/platform/instance` (src/platform/instance-status.ts),
// behind the Platform gate (cookie, superadmin), and only when `TROV_SELF_HOSTED` is on: on trov.dev it is the same
// 404 as any unknown Platform path, and the tab is not shown.
//
// What it carries: vars as they are set (they are config, not secrets: the origin, the sign-up allowlist, the
// TROV_ADMINS entries, which superadmins already see as people in Platform › Admins) and, for every secret, ONLY
// whether it is present. Never a secret's value, length or fingerprint.
//
// Zod-free and pure: the SPA imports it as values.

/** Under `/api/platform`. */
export const INSTANCE_STATUS_ROUTE = "/instance";

export interface InstanceStatus {
  /** The public origin, and where it came from: `PUBLIC_ORIGIN` (`config`) or this request's own (`request`).
   *  `workersDev`: unset AND this request came in on a `*.workers.dev` name (the page recommends PUBLIC_ORIGIN). */
  origin: { value: string; source: "config" | "request"; workersDev: boolean };
  /** Which sign-in providers have both their client id and secret. */
  signIn: { github: boolean; google: boolean };
  /** `TROV_SIGNUP_ALLOW` as written, entry by entry; `open` when it is empty. */
  signup: { mode: "open" | "restricted"; entries: string[] };
  /** `TROV_ADMINS` as written, entry by entry (GitHub logins and email addresses). */
  admins: { count: number; entries: string[] };
  /** `NOTIFICATIONS_MODE`, the sending address, whether `RESEND_API_KEY` is present, and where support mail goes. */
  mail: { mode: "local" | "resend"; from: string; resendKey: boolean; supportInbox: string | null };
  /** `ANTHROPIC_API_KEY` is present: AI summaries, briefs and Ask Trov can run. */
  ai: boolean;
  /** The GitHub App is set up: its slug, id and private key are present. */
  githubApp: boolean;
  /** The `SANDBOX` service binding is present. */
  sandboxes: boolean;
  /** The repo cron's subrequest budget in force, and whether `TROV_CRON_SUBREQUEST_BUDGET` set it. */
  cron: { budget: number; fromVar: boolean };
  /** Present or not. Never a value. */
  secrets: { cookieSecret: boolean; kek: boolean };
  /** `TROV_SOURCE_REPO`, else the upstream repository. */
  sourceRepo: string;
  /** `LEGAL_ENTITY`, or null. */
  legalEntity: string | null;
  /** What this instance tells trov.dev (`TROV_SHARE_INSTANCE`, `TROV_SHARE_REPORTS`): off unless "true". */
  sharing: { instance: boolean; reports: boolean };
}

/** A comma-separated var's entries, trimmed, empties dropped: what the operator wrote, not what a parser kept. */
export const varEntries = (v: string | undefined): string[] => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
