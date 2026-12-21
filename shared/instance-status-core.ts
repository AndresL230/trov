// What a deployment tells its SUPERADMIN about itself (docs/architecture/organizations.md › The instance's status):
// which capabilities are configured, and how its background work is doing. Served at
// `GET /api/platform/instance` (src/platform/instance-status.ts), behind the superadmin gate.
//
// Facts only. A secret is reported as set or not, never its value, a part of it or its length; a var's value is
// reported only where it is already public (the origin, the source repository, the sending address) or is the
// operator's own list (who may sign up). Nothing here is read from an external service.
//
// Zod-free and pure: the SPA imports the path as a value.

/** The path, under `/api/platform`. */
export const INSTANCE_STATUS_ROUTE = "/instance";

export interface InstanceCapabilities {
  /** Each sign-in provider: both halves set (it works), one of the two (it does not), or neither. */
  sign_in: { github: ProviderState; google: ProviderState };
  /** `TROV_KEK`: set and 32 bytes of base64, absent, or set but not a key. `rotating` = `TROV_KEK_PREVIOUS` is set. */
  encryption_key: { state: "ready" | "missing" | "malformed"; rotating: boolean };
  /** `PUBLIC_ORIGIN` against the origin this request came to. `configured` null = the var is unset or not an origin. */
  address: { configured: string | null; seen: string; matches: boolean };
  /** Mail: the delivery mode, whether the Resend key is set, the sending address and whether `MAIL_FROM` names it,
   *  and whether support reports are mailed anywhere (`SUPPORT_NOTIFY_EMAIL`). */
  mail: { mode: "resend" | "local"; key: boolean; from: string; from_set: boolean; support_to: boolean };
  /** `ANTHROPIC_API_KEY` is set. */
  ai: boolean;
  /** `TYPESAFE_API_KEY` is set. */
  tag_suggestions: boolean;
  /** The GitHub App's four names, each set or not. */
  github_app: { id: boolean; private_key: boolean; slug: boolean; webhook_secret: boolean };
  /** The `SANDBOX` service binding is present. */
  sandboxes: boolean;
  /** The repo cron's subrequests per run, and whether `TROV_CRON_SUBREQUEST_BUDGET` set it (false = the default). */
  cron_budget: { value: number; set: boolean };
  /** Who may create an account: the entries of `TROV_SIGNUP_ALLOW` that are usable. `restricted` with both lists
   *  empty = the var is set and no entry is usable, so nobody new gets in. */
  signup: { policy: "open" | "restricted"; domains: string[]; github_orgs: string[] };
  /** The superadmins: how many there are (null = not read), and how many names `TROV_ADMINS` lists. */
  admins: { count: number | null; listed: number };
  /** Where this instance says its source is, and whether that is still the upstream repository. */
  source: { repo: string; upstream: boolean };
}
export type ProviderState = "ready" | "partial" | "not_set";

/** One block of Health: `null` = the read failed (the page says so); a `null` INSIDE = not recorded yet. */
export interface InstanceHealth {
  /** The newest time each scheduled job left a trace. The repo jobs write one before every unit they serve; a
   *  digest run writes one per person it considered. A run with nothing to do leaves none. */
  jobs: { repo: string | null; daily_digest: string | null; weekly_digest: string | null } | null;
  /** The newest repository event a GitHub webhook delivered. */
  webhook: { last_received_at: string | null } | null;
  /** The newest mail Trov sent, and the newest one that failed (digests, invitations, grants, support reports). */
  mail: { last_sent_at: string | null; last_failed_at: string | null } | null;
  /** Migrations D1 has applied, the newest one's file name, and the newest one this code ships. */
  migrations: { applied: number; latest: string | null; expected: string } | null;
  /** Bytes of artifact bodies recorded in the database, and the database's own size. */
  storage: { artifact_bytes: number | null; database_bytes: number | null } | null;
  /** True when any block above is null. */
  degraded: boolean;
}

export interface InstanceStatus {
  self_hosted: boolean;
  capabilities: InstanceCapabilities;
  health: InstanceHealth;
  /** When this was read. */
  at: string;
}
