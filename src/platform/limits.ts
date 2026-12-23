// Abuse limits (docs/architecture/abuse-limits.md; 0042_organizations `abuse_counters`). Anyone with a GitHub account
// can sign in, so each action that sends mail, stores bytes or answers a lookup is capped PER PERSON —
// across every org they are in or create. Every number is in `LIMITS`; nothing else in src/ holds one.
//
// One unit is taken by ONE statement — an upsert that only counts while the window has room — so two
// racing requests cannot both take the last unit. D1 only: no Durable Object, no Queue. A superadmin
// is exempt. A refusal writes nothing, and a D1 failure here fails the request (closed), like any
// other statement of the route.
import type { Context } from "hono";
import type { AppEnv } from "../auth/principal";
import { isSuperadmin } from "../data/context";
import { type PlatformContext, first, run } from "../data/platform-sql";

export interface Limit { max: number; window: "day" | "hour" }

export const LIMITS = {
  /** Invites created or re-sent (the invite mail, and a pending invite on someone's sign-in screen). */
  invite: { max: 50, window: "day" },
  /** `POST …/notifications/test-send`: a digest mailed to the caller's own address. */
  test_send: { max: 20, window: "day" },
  /** A change of notification address (the caller's own, or a member's by their admin). */
  email_change: { max: 5, window: "day" },
  /** `POST …/people/me/avatar`: an image stored in R2. */
  avatar_upload: { max: 20, window: "day" },
  /** `POST /api/o/:slug/logo`: an org's image stored in R2 — the uploader's allowance, across their orgs. */
  org_logo_upload: { max: 20, window: "day" },
  /** A Stripe Checkout Session started (`GET /billing/start`, an org's renewal): a Stripe object and a row each. */
  checkout: { max: 10, window: "day" },
  /** `POST /api/support`: a bug report or support message — a stored row and a mail to the operator. */
  support: { max: 10, window: "day" },
  /** `POST /api/support/public`, signed out: per CLIENT ADDRESS (the subject is a keyed hash of the IP, never the IP). */
  support_anon_ip: { max: 3, window: "day" },
  /** …and every signed-out report together (one subject, `anonymous`): a flood from many addresses cannot fill the
   *  table or the operator's inbox. Past it the form says to write to the contact address instead. */
  support_anon_all: { max: 50, window: "day" },
  /** A daily limit on creating organizations: a Free one (`POST /api/orgs`) and a Sample workspace (`POST /api/orgs/sample`)
   *  share it. */
  org_create: { max: 5, window: "day" },
  /** `POST /api/instances/ping` and `…/report` (src/instances/routes.ts): what a self-hosted instance that opted in sends.
   *  Never by client address: requests from other people's Workers all arrive with one shared CF-Connecting-IP. So each
   *  is capped for everyone together FIRST (one subject), then per instance id. The ids are self-reported, and that
   *  order is what bounds the counter rows an invented id can make. */
  instance_ping_all: { max: 5000, window: "day" },
  instance_ping: { max: 4, window: "day" },
  instance_report_all: { max: 200, window: "day" },
  instance_report: { max: 20, window: "day" },
  /** `GET /api/o/:slug/export`: everything an organization holds, as one zip — thousands of reads each. The owner's own… */
  org_export: { max: 5, window: "day" },
  /** …and the organization's, whoever of its owners asks (the subject is `org:<id>`). */
  org_export_all: { max: 10, window: "day" },
  /** `GET /auth/handle-check`: is a handle taken. */
  handle_check: { max: 60, window: "hour" },
  /** `POST /api/o/:slug/imports`: a Markdown import started — up to 500 files and 50 MB of pages and doc images each. */
  doc_import: { max: 20, window: "day" },
  /** `POST /api/o/:slug/ai/filter`: a plain-language filter — one model call each, from the org's `ai_runs`. */
  ai_filter: { max: 60, window: "hour" },
  /** A note on an agent link (src/tools/links.ts) — an agent's, an Ask thread's or the person's own, one allowance. */
  link_note: { max: 60, window: "hour" },
  /** Taking or renewing a resource hold (src/tools/holds.ts `holdResource`): a long job renews every few minutes, in
   *  several sessions at once. */
  hold: { max: 240, window: "hour" },
} as const satisfies Record<string, Limit>;

export type LimitedAction = keyof typeof LIMITS;

/** Counters of past windows are deleted once they are this old (the daily cron, `pruneLimits`). */
export const LIMIT_RETENTION_DAYS = 2;

const HOUR_MS = 3_600_000;
const windowMs = (l: Limit): number => (l.window === "day" ? 24 * HOUR_MS : HOUR_MS);
/** The UTC start of the window `now` is in: 'YYYY-MM-DD' or 'YYYY-MM-DDTHH'. */
const bucketOf = (l: Limit, now: number): string => new Date(now).toISOString().slice(0, l.window === "day" ? 10 : 13);

/** Whole seconds until the window turns over, at least 1. */
const untilNext = (l: Limit, now: number): number => {
  const size = windowMs(l);
  return Math.max(1, Math.ceil((Math.floor(now / size) * size + size - now) / 1000));
};

/**
 * Take one unit of `action` for `subject`. Null = taken; otherwise the whole seconds until the window
 * turns over (at least 1) — the 429's `retry_after`.
 */
export async function takeLimit(p: PlatformContext, subject: string, action: LimitedAction, now: number = Date.now()): Promise<number | null> {
  const limit: Limit = LIMITS[action];
  const res = await run(p,
    `INSERT INTO abuse_counters (subject, action, bucket, count, last_at) VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(subject, action, bucket) DO UPDATE SET count = count + 1, last_at = excluded.last_at
     WHERE abuse_counters.count < ?`,
    subject, action, bucketOf(limit, now), new Date(now).toISOString(), limit.max);
  if ((res.meta.changes ?? 0) > 0) return null;
  return untilNext(limit, now);
}

/**
 * The route guard: null when the caller may go on, else the refusal to return —
 * 429 `{ error: "rate_limited", retry_after }` with a `Retry-After` header. `subject` defaults to the
 * session principal's handle; a superadmin is never limited (and never counted).
 */
export async function rateLimited(c: Context<AppEnv>, action: LimitedAction, subject?: string): Promise<Response | null> {
  const handle = c.get("principal")?.handle;
  if (handle && (await isSuperadmin(c.var.p, handle))) return null;
  const who = subject ?? handle;
  if (!who) return null;
  const retryAfter = await takeLimit(c.var.p, who, action);
  if (retryAfter === null) return null;
  return c.json({ error: "rate_limited", retry_after: retryAfter }, 429, { "retry-after": String(retryAfter) });
}

/** Would `rateLimited` refuse now? The seconds to wait, or null — and nothing is taken. For a question asked before the
 *  request that spends the unit (a download, which cannot show its own refusal). */
export async function limitWait(c: Context<AppEnv>, action: LimitedAction, subject: string, now: number = Date.now()): Promise<number | null> {
  if (await isSuperadmin(c.var.p, c.get("principal").handle)) return null;
  const limit: Limit = LIMITS[action];
  const row = await first<{ count: number }>(c.var.p, `SELECT count FROM abuse_counters WHERE subject = ? AND action = ? AND bucket = ?`, subject, action, bucketOf(limit, now));
  return (row?.count ?? 0) < limit.max ? null : untilNext(limit, now);
}

/** The daily cron: drop counters whose window is long over. */
export async function pruneLimits(p: PlatformContext, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - LIMIT_RETENTION_DAYS * 24 * HOUR_MS).toISOString();
  return (await run(p, `DELETE FROM abuse_counters WHERE last_at < ?`, cutoff)).meta.changes ?? 0;
}

