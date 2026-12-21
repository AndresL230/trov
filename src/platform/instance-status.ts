// The instance's status, for its superadmin: `GET /api/platform/instance` (shared/instance-status-core.ts;
// docs/architecture/organizations.md › The instance's status). Two halves:
//
//   capabilities — what the Worker's vars, secrets and bindings make it able to do. Read from `env` here and
//                  nowhere stored. A SECRET is only ever tested for presence (and `TROV_KEK` for its shape): no
//                  value, no part of one and no length leaves this module, so the answer is safe to log and cache.
//   health       — what Trov's own database says about its background work: the newest trace each scheduled job
//                  left, the newest webhook event, the newest mail, the migrations D1 has applied, bytes stored.
//                  Each block is its own read; one that fails is `null` and the answer is `degraded` (never a 500).
//
// Nothing here calls an external service (CLAUDE.md invariant 7), and nothing here is recorded FOR this page: a
// figure nobody writes down today is `null` ("not known yet"), never 0. The cross-org reads select times and
// sizes only, no content; they are declared in test/data-layer.static.test.ts (PLATFORM_ALLOW).
import type { Env } from "../env";
import type { PlatformContext } from "../data/platform-sql";
import { first, all, run } from "../data/platform-sql";
import { configuredOrigin, mailFromAddress, selfHosted, sourceRepo } from "../instance";
import { signupRules } from "../auth/signup";
import { envAdmins } from "../auth/admins";
import { cronSubrequestBudget } from "../repo/dispatch";
import { TROV_SOURCE_REPO } from "@shared/legal-core";
import type { InstanceCapabilities, InstanceHealth, InstanceStatus, ProviderState } from "@shared/instance-status-core";

/** The newest file in `migrations/`. Kept by hand and pinned to the folder by test/platform.instance.test.ts, so a
 *  new migration's PR moves it; Health compares it with the newest name in D1's own `d1_migrations`. */
export const LATEST_MIGRATION = "0095_resource_holds.sql";

type StatusEnv = Pick<Env,
  "TROV_SELF_HOSTED" | "PUBLIC_ORIGIN" | "TROV_SOURCE_REPO" | "MAIL_FROM" | "SUPPORT_NOTIFY_EMAIL" | "NOTIFICATIONS_MODE"
  | "RESEND_API_KEY" | "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET"
  | "TROV_KEK" | "TROV_KEK_PREVIOUS" | "ANTHROPIC_API_KEY" | "TYPESAFE_API_KEY" | "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY"
  | "GITHUB_APP_SLUG" | "GITHUB_APP_WEBHOOK_SECRET" | "SANDBOX" | "TROV_CRON_SUBREQUEST_BUDGET" | "TROV_SIGNUP_ALLOW" | "TROV_ADMINS">;

const has = (v: string | undefined): boolean => !!v && v.trim() !== "";
const provider = (id: string | undefined, secret: string | undefined): ProviderState =>
  has(id) && has(secret) ? "ready" : has(id) || has(secret) ? "partial" : "not_set";

/** `TROV_KEK` as src/data/secrets.ts will judge it: 32 bytes of base64. Only its shape is tested. */
function kekState(value: string | undefined): "ready" | "missing" | "malformed" {
  if (!has(value)) return "missing";
  try { return atob(value!.trim()).length === 32 ? "ready" : "malformed"; } catch { return "malformed"; }
}

/** What the Worker is configured to do. Pure: `env` and the origin the request came to. */
export function instanceCapabilities(env: StatusEnv, requestOrigin: string, adminCount: number | null): InstanceCapabilities {
  const configured = configuredOrigin(env);
  const rules = signupRules(env);
  const listed = envAdmins(env);
  const repo = sourceRepo(env);
  return {
    sign_in: { github: provider(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET), google: provider(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET) },
    encryption_key: { state: kekState(env.TROV_KEK), rotating: has(env.TROV_KEK_PREVIOUS) },
    address: { configured, seen: requestOrigin, matches: configured !== null && configured === requestOrigin },
    mail: {
      mode: env.NOTIFICATIONS_MODE === "resend" ? "resend" : "local", key: has(env.RESEND_API_KEY),
      from: mailFromAddress(env), from_set: has(env.MAIL_FROM), support_to: has(env.SUPPORT_NOTIFY_EMAIL),
    },
    ai: has(env.ANTHROPIC_API_KEY),
    tag_suggestions: has(env.TYPESAFE_API_KEY),
    github_app: { id: has(env.GITHUB_APP_ID), private_key: has(env.GITHUB_APP_PRIVATE_KEY), slug: has(env.GITHUB_APP_SLUG), webhook_secret: has(env.GITHUB_APP_WEBHOOK_SECRET) },
    sandboxes: !!env.SANDBOX,
    cron_budget: { value: cronSubrequestBudget(env), set: has(env.TROV_CRON_SUBREQUEST_BUDGET) },
    signup: { policy: rules ? "restricted" : "open", domains: rules?.domains ?? [], github_orgs: rules?.githubOrgs ?? [] },
    admins: { count: adminCount, listed: listed ? listed.logins.size + listed.emails.size : 0 },
    source: { repo, upstream: repo === TROV_SOURCE_REPO },
  };
}

/** A block's read, or null when it throws: Health degrades one block at a time. */
const guarded = <T>(read: () => Promise<T>): Promise<T | null> => read().catch(() => null);

/** How many superadmins there are, or null when it cannot be read. */
export const countAdmins = (p: PlatformContext): Promise<number | null> =>
  guarded(async () => (await first<{ n: number }>(p, `SELECT COUNT(*) AS n FROM platform_admins`))?.n ?? 0);

/** The repo jobs' cursor rows (`cron_cursor`): every job but the one-off doc-links backfill. */
const REPO_JOBS = ["health", "usage", "progress", "reconcile", "hosting"];

/** What Trov's own database says about its background work. Times and sizes only, never content. */
export async function instanceHealth(p: PlatformContext): Promise<InstanceHealth> {
  const [jobs, webhook, mail, migrations, storage] = await Promise.all([
    guarded(async () => {
      const repo = await first<{ at: string | null }>(p, `SELECT MAX(updated_at) AS at FROM cron_cursor WHERE job IN (${REPO_JOBS.map(() => "?").join(", ")})`, ...REPO_JOBS);
      const digests = await all<{ cadence: string; at: string | null }>(p, `SELECT cadence, MAX(created_at) AS at FROM notification_outbox WHERE cadence IN ('daily', 'weekly') GROUP BY cadence`);
      const of = (c: string) => digests.find((d) => d.cadence === c)?.at ?? null;
      return { repo: repo?.at ?? null, daily_digest: of("daily"), weekly_digest: of("weekly") };
    }),
    guarded(async () => ({
      last_received_at: (await first<{ at: string | null }>(p, `SELECT MAX(recorded_at) AS at FROM repo_events WHERE provenance = 'webhook'`))?.at ?? null,
    })),
    guarded(async () => {
      const rows = await all<{ status: string; at: string | null }>(p,
        `SELECT status, MAX(at) AS at FROM (
           SELECT status, COALESCE(sent_at, attempted_at, created_at) AS at FROM notification_outbox WHERE status IN ('sent', 'failed')
           UNION ALL SELECT mail_status, mail_at FROM org_invites WHERE mail_status IN ('sent', 'failed')
           UNION ALL SELECT mail_status, mail_at FROM org_grants WHERE mail_status IN ('sent', 'failed')
           UNION ALL SELECT mail_status, mail_at FROM support_reports WHERE mail_status IN ('sent', 'failed')
         ) GROUP BY status`);
      const of = (s: string) => rows.find((r) => r.status === s)?.at ?? null;
      return { last_sent_at: of("sent"), last_failed_at: of("failed") };
    }),
    guarded(async () => {
      const row = await first<{ n: number; latest: string | null }>(p, `SELECT COUNT(*) AS n, MAX(name) AS latest FROM d1_migrations`);
      return { applied: row?.n ?? 0, latest: row?.latest ?? null, expected: LATEST_MIGRATION };
    }),
    guarded(async () => {
      const bytes = await first<{ n: number | null }>(p, `SELECT SUM(size_bytes) AS n FROM artifact_versions`);
      // D1 reports the database's size with every statement's result; a runtime that does not is "not known".
      const size = (await run(p, `SELECT 1`)).meta?.size_after;
      return { artifact_bytes: bytes ? bytes.n ?? 0 : null, database_bytes: typeof size === "number" && size > 0 ? size : null };
    }),
  ]);
  return { jobs, webhook, mail, migrations, storage, degraded: [jobs, webhook, mail, migrations, storage].some((b) => b === null) };
}

/** `GET /api/platform/instance`. */
export async function instanceStatus(env: StatusEnv, p: PlatformContext, requestOrigin: string, now: Date = new Date()): Promise<InstanceStatus> {
  const [admins, health] = await Promise.all([countAdmins(p), instanceHealth(p)]);
  return { self_hosted: selfHosted(env), capabilities: instanceCapabilities(env, requestOrigin, admins), health, at: now.toISOString() };
}
