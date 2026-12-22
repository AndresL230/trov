// Resource holds — agent sessions telling each other what they are using (0095_resource_holds;
// docs/superpowers/specs/2026-12-15-resource-holds.md). A hold is one session's lease on a named resource: a build
// slot or a port on its person's own machine (`personal`: that person's sessions only), or something the
// organization shares (`shared`: every member's sessions).
//
// NOT the ingestion gate: a hold is not knowledge, so nothing here is staged, tagged, put in the feed or routed to
// the AI pass — and nothing imports src/ai/ (invariant 14). The writers are direct, like the link writers
// (./links.ts), with these rules:
//   · the actor is always the authenticated principal, passed in by the caller;
//   · an AGENT takes a hold by itself, while the org's switch allows it (`orgs.agent_holds`, an admin's). A person
//     never holds anything: on the web they release a hold, set a capacity and turn the switch;
//   · LIVE is one predicate (`holdLiveSql` / `waitLiveSql`, shared/holds.ts): a lease that ran out frees its
//     resource at once, before the cron flips the row;
//   · taking a hold is ONE guarded INSERT (`… WHERE <live holds> < <capacity>`), so a race has one winner;
//   · another person's `agent_session` never leaves this file (`toView`);
//   · caps: a key ≤ 120 characters, a note ≤ 280, 10 live holds and 10 live waits per person per org, and the
//     person's `hold` allowance (240 calls an hour, `LIMITS.hold`).

import { z } from "zod";
import { all, batch, first, run, stmt, type TenantContext } from "../data/sql";
import type { PlatformContext } from "../data/context";
import { hasRole, isSuperadmin } from "../data/context";
import { takeLimit } from "../platform/limits";
import { ASK_THREAD_SESSION_PREFIX } from "@shared/links";
import {
  HOLD_CAPACITY_DEFAULT, HOLD_CAPACITY_MAX, HOLD_LEASE_DEFAULT_MIN, HOLD_LEASE_MAX_MIN, HOLD_LEASE_MIN_MIN, HOLD_LIVE_MAX, HOLD_NOTE_MAX,
  HOLD_RESOURCE_MAX, HOLD_RESOURCE_RE, HOLD_TOLD_WINDOW_MS, HOLD_WAIT_MAX, HOLD_WAIT_TTL_MS, holdLiveSql, holdResourceLabel, waitLiveSql,
  type HoldAnswer, type HoldNotice, type HoldResourceView, type HoldScope, type HoldsBoard, type HoldView,
} from "@shared/holds";

export type HoldErrorCode = "not_found" | "bad_request" | "forbidden" | "limit";
export class HoldError extends Error {
  /** `retryAfter`: whole seconds, on a `limit` that is the hourly allowance. */
  constructor(readonly code: HoldErrorCode, message: string, readonly retryAfter?: number) {
    super(message);
    this.name = "HoldError";
  }
}
export const HOLD_ERROR_STATUS = { not_found: 404, bad_request: 400, forbidden: 403, limit: 429 } as const;

// ── input ─────────────────────────────────────────────────────────────────────

const Session = z.string().trim().min(1, "session required").max(128, "session over 128 characters")
  .refine((s) => !s.toLowerCase().startsWith(ASK_THREAD_SESSION_PREFIX), `a session starting with "${ASK_THREAD_SESSION_PREFIX}" belongs to an Ask thread; use your own session id`);
const Resource = z.string().trim().toLowerCase().min(1, "resource required").max(HOLD_RESOURCE_MAX, `resource over ${HOLD_RESOURCE_MAX} characters`)
  .regex(HOLD_RESOURCE_RE, "resource is a key of lowercase letters, digits and . _ : / @ - (e.g. mbp/heavy-job, staging-db)");
const Scope = z.enum(["personal", "shared"]).optional().transform((v): HoldScope => v ?? "personal");
const Note = z.string().trim().max(HOLD_NOTE_MAX, `note over ${HOLD_NOTE_MAX} characters`).nullish().transform((v) => v ?? "");

/** Take, or renew, a hold. `wait`: when it is taken, leave a wait so `link_inbox` says when it frees up. */
export const HoldInput = z.object({
  resource: Resource, scope: Scope, session: Session, note: Note,
  minutes: z.number().int().min(HOLD_LEASE_MIN_MIN, `minutes is ${HOLD_LEASE_MIN_MIN} to ${HOLD_LEASE_MAX_MIN}`).max(HOLD_LEASE_MAX_MIN, `minutes is ${HOLD_LEASE_MIN_MIN} to ${HOLD_LEASE_MAX_MIN}`).optional(),
  wait: z.boolean().optional(),
  repo: z.string().trim().min(1).max(200).optional(),
});
export type HoldInput = z.input<typeof HoldInput>;
export const HoldReleaseInput = z.object({ resource: Resource, scope: Scope, session: Session });
export type HoldReleaseInput = z.input<typeof HoldReleaseInput>;
export const HoldCapacityInput = z.object({
  resource: Resource, scope: Scope,
  capacity: z.number().int().min(1, `capacity is 1 to ${HOLD_CAPACITY_MAX}`).max(HOLD_CAPACITY_MAX, `capacity is 1 to ${HOLD_CAPACITY_MAX}`),
});
export type HoldCapacityInput = z.input<typeof HoldCapacityInput>;

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw new HoldError("bad_request", r.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; "));
  return r.data;
}

// ── rows and views ────────────────────────────────────────────────────────────

interface HoldRow {
  id: string; scope: HoldScope; resource: string; state: "held" | "waiting"; holder: string; agent_session: string;
  note: string; repo: string | null; created_at: string; expires_at: string;
}
const COLS = `id, scope, resource, state, holder, agent_session, note, repo, created_at, expires_at`;

const at = (ms: number) => new Date(ms).toISOString();
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** A row as `actor` may see it: the session id only on their own. */
function toView(r: HoldRow, actor: string): HoldView {
  const mine = same(r.holder, actor);
  return {
    id: r.id, scope: r.scope, resource: r.resource, state: r.state, holder: r.holder, mine, session: mine ? r.agent_session : null,
    note: r.note, repo: r.repo, since: r.created_at, expires_at: r.expires_at,
  };
}

function newHoldId(): string {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

// ── the switch ────────────────────────────────────────────────────────────────

/** `orgs.agent_holds`: may an agent take a hold by itself in this organization. */
export async function agentHoldsOn(ctx: TenantContext): Promise<boolean> {
  const row = await first<{ agent_holds: number }>(ctx, `SELECT agent_holds FROM orgs WHERE id = ?`, ctx.orgId);
  return !!row && Number(row.agent_holds) !== 0;
}

/** Turn the switch, audited (`org.agent_holds`) in the same batch. The caller has checked the role. Off ends
 *  nothing: live holds run out by themselves, and a session may still release its own. */
export async function setAgentHolds(ctx: TenantContext, on: boolean, nowMs = Date.now()): Promise<void> {
  await batch(ctx, [
    stmt(ctx, `UPDATE orgs SET agent_holds = ? WHERE id = ?`, on ? 1 : 0, ctx.orgId),
    stmt(ctx, `INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) VALUES (?, ?, 'org.agent_holds', 'holds', ?, ?)`,
      ctx.orgId, ctx.userId, JSON.stringify({ agents: on }), at(nowMs)),
  ]);
}

// ── taking, renewing, releasing ───────────────────────────────────────────────

// Every statement below binds the same first six: ?1 org, ?2 scope, ?3 resource, ?4 the actor, ?5 the session, ?6 now.
/** This session's own row on the resource (each statement names `org_id = ?1` itself, beside it). */
const OWN = `scope = ?2 AND resource = ?3 AND holder = ?4 AND agent_session = ?5`;
/** How many live holds the resource has, as the actor counts them: a personal resource is the actor's own. */
const HOLDERS_NOW = `(SELECT COUNT(*) FROM resource_holds h WHERE h.org_id = ?1 AND h.scope = ?2 AND h.resource = ?3
     AND (?2 = 'shared' OR h.holder = ?4) AND ${holdLiveSql("h", "?6")})`;
/** The resource's capacity: 1 unless a person raised it. */
const CAPACITY = `COALESCE((SELECT c.capacity FROM resource_capacities c WHERE c.org_id = ?1 AND c.scope = ?2 AND c.resource = ?3
     AND c.owner = CASE WHEN ?2 = 'personal' THEN ?4 ELSE '' END), ${HOLD_CAPACITY_DEFAULT})`;

async function liveHolders(ctx: TenantContext, scope: HoldScope, resource: string, actor: string, now: string): Promise<HoldRow[]> {
  return all<HoldRow>(ctx,
    `SELECT ${COLS} FROM resource_holds h WHERE h.org_id = ?1 AND h.scope = ?2 AND h.resource = ?3 AND (?2 = 'shared' OR h.holder = ?4)
        AND ${holdLiveSql("h", "?5")} ORDER BY h.expires_at, h.id`,
    ctx.orgId, scope, resource, actor, now);
}

async function capacityOf(ctx: TenantContext, scope: HoldScope, resource: string, actor: string): Promise<number> {
  const row = await first<{ capacity: number }>(ctx,
    `SELECT capacity FROM resource_capacities WHERE org_id = ? AND scope = ? AND resource = ? AND owner = ?`,
    ctx.orgId, scope, resource, scope === "personal" ? actor : "");
  return row ? Number(row.capacity) : HOLD_CAPACITY_DEFAULT;
}

/**
 * Take a hold on a resource for `session`, or renew the one it already has. One batch, so a race has one winner:
 *   1. renew this session's live hold (a new lease; a new note when one is given);
 *   2. retire this session's hold whose lease already ran out (it knows now, so it is not told again);
 *   3. the guarded INSERT — only while the resource has room and the person is under their cap;
 *   4. a hold ends this session's own wait for the resource.
 * Held → `{ held: true }`. Taken → `{ held: false }` with who holds it and when the first lease ends; with
 * `wait`, a wait is left (or kept), and `link_inbox` tells the session when the resource has room.
 * `p` is the platform context the hourly allowance is taken on.
 */
export async function holdResource(
  ctx: TenantContext, p: PlatformContext, actor: string, input: HoldInput, nowMs = Date.now(),
): Promise<HoldAnswer> {
  const i = parse(HoldInput, input);
  if (!(await agentHoldsOn(ctx))) throw new HoldError("forbidden", "agents' holds are switched off in this organization (Relay › Holds, an admin's switch)");
  if (!(await isSuperadmin(p, actor))) {
    const retryAfter = await takeLimit(p, actor, "hold", nowMs);
    if (retryAfter !== null) throw new HoldError("limit", "too many hold calls this hour", retryAfter);
  }
  const now = at(nowMs);
  const until = at(nowMs + (i.minutes ?? HOLD_LEASE_DEFAULT_MIN) * 60_000);
  const key = [ctx.orgId, i.scope, i.resource, actor, i.session, now] as const;
  const res = await batch(ctx, [
    stmt(ctx,
      `UPDATE resource_holds SET expires_at = ?7, note = CASE WHEN ?8 = '' THEN note ELSE ?8 END, repo = COALESCE(?9, repo)
        WHERE org_id = ?1 AND ${OWN} AND ${holdLiveSql("resource_holds", "?6")}`,
      ...key, until, i.note, i.repo ?? null),
    stmt(ctx,
      `UPDATE resource_holds SET state = 'expired', ended_at = ?6, told_at = ?6 WHERE org_id = ?1 AND ${OWN} AND state = 'held' AND expires_at <= ?6`,
      ...key),
    stmt(ctx,
      `INSERT INTO resource_holds (org_id, id, scope, resource, holder, agent_session, state, note, repo, created_at, expires_at)
       SELECT ?1, ?7, ?2, ?3, ?4, ?5, 'held', ?8, ?9, ?6, ?10
        WHERE NOT EXISTS (SELECT 1 FROM resource_holds o WHERE o.org_id = ?1 AND o.scope = ?2 AND o.resource = ?3 AND o.holder = ?4
                AND o.agent_session = ?5 AND ${holdLiveSql("o", "?6")})
          AND ${HOLDERS_NOW} < ${CAPACITY}
          AND (SELECT COUNT(*) FROM resource_holds m WHERE m.org_id = ?1 AND m.holder = ?4 AND ${holdLiveSql("m", "?6")}) < ${HOLD_LIVE_MAX}`,
      ...key, newHoldId(), i.note, i.repo ?? null, until),
    stmt(ctx,
      `UPDATE resource_holds SET state = 'released', ended_at = ?6, ended_by = ?4
        WHERE org_id = ?1 AND ${OWN} AND state = 'waiting'
          AND EXISTS (SELECT 1 FROM resource_holds o WHERE o.org_id = ?1 AND o.scope = ?2 AND o.resource = ?3 AND o.holder = ?4
                AND o.agent_session = ?5 AND ${holdLiveSql("o", "?6")})`,
      ...key),
  ]);
  const renewed = (res[0].meta.changes ?? 0) > 0;
  const taken = (res[2].meta.changes ?? 0) > 0;
  const capacity = await capacityOf(ctx, i.scope, i.resource, actor);
  if (renewed || taken) {
    const own = await first<HoldRow>(ctx, `SELECT ${COLS} FROM resource_holds WHERE org_id = ?1 AND ${OWN} AND ${holdLiveSql("resource_holds", "?6")}`, ...key);
    if (own) return { held: true, renewed, hold: toView(own, actor), capacity };
  }

  const holders = await liveHolders(ctx, i.scope, i.resource, actor, now);
  // Room on the resource and still nothing taken: it was the person's own cap that refused the INSERT.
  if (holders.length < capacity) throw new HoldError("limit", `at most ${HOLD_LIVE_MAX} live holds per person: release one first`);
  let waiting = false;
  if (i.wait) {
    const lapse = at(nowMs + HOLD_WAIT_TTL_MS);
    const w = await batch(ctx, [
      stmt(ctx, `UPDATE resource_holds SET expires_at = ?7 WHERE org_id = ?1 AND ${OWN} AND ${waitLiveSql("resource_holds", "?6")}`, ...key, lapse),
      stmt(ctx,
        `INSERT INTO resource_holds (org_id, id, scope, resource, holder, agent_session, state, note, repo, created_at, expires_at)
         SELECT ?1, ?7, ?2, ?3, ?4, ?5, 'waiting', ?8, ?9, ?6, ?10
          WHERE NOT EXISTS (SELECT 1 FROM resource_holds o WHERE o.org_id = ?1 AND o.scope = ?2 AND o.resource = ?3 AND o.holder = ?4
                  AND o.agent_session = ?5 AND ${waitLiveSql("o", "?6")})
            AND (SELECT COUNT(*) FROM resource_holds m WHERE m.org_id = ?1 AND m.holder = ?4 AND ${waitLiveSql("m", "?6")}) < ${HOLD_WAIT_MAX}`,
        ...key, newHoldId(), i.note, i.repo ?? null, lapse),
    ]);
    waiting = (w[0].meta.changes ?? 0) > 0 || (w[1].meta.changes ?? 0) > 0;
  }
  return {
    held: false, scope: i.scope, resource: i.resource, capacity,
    holders: holders.map((r) => toView(r, actor)),
    free_at: holders.length ? holders[0].expires_at : null,
    waiting,
  };
}

/** Release this session's hold on a resource, and its wait for it. Works whatever the switch says. Returns whether
 *  anything was released — releasing nothing is not an error (the lease may have run out first). */
export async function releaseHold(ctx: TenantContext, actor: string, input: HoldReleaseInput, nowMs = Date.now()): Promise<{ released: boolean; scope: HoldScope; resource: string }> {
  const i = parse(HoldReleaseInput, input);
  const res = await run(ctx,
    `UPDATE resource_holds SET state = 'released', ended_at = ?6, ended_by = ?4 WHERE org_id = ?1 AND ${OWN} AND state IN ('held', 'waiting')`,
    ctx.orgId, i.scope, i.resource, actor, i.session, at(nowMs));
  return { released: (res.meta.changes ?? 0) > 0, scope: i.scope, resource: i.resource };
}

/**
 * A PERSON frees a hold or a wait, by its id (the web's `POST /holds/:id/release`): their own, or — a shared one —
 * an admin's call, for the hold a crashed or forgotten session left on something the team needs. Another person's
 * personal hold is `not_found`: it is not theirs to see.
 */
export async function releaseHoldById(ctx: TenantContext, actor: string, id: string, nowMs = Date.now()): Promise<void> {
  const now = at(nowMs);
  const row = await first<HoldRow>(ctx,
    `SELECT ${COLS} FROM resource_holds WHERE org_id = ?1 AND id = ?2 AND state IN ('held', 'waiting') AND expires_at > ?3`, ctx.orgId, id, now);
  if (!row || (row.scope === "personal" && !same(row.holder, actor))) throw new HoldError("not_found", "hold not found");
  if (!same(row.holder, actor) && !hasRole(ctx, "admin")) throw new HoldError("forbidden", "only its holder or an admin can release a shared hold");
  await run(ctx,
    `UPDATE resource_holds SET state = 'released', ended_at = ?3, ended_by = ?4 WHERE org_id = ?1 AND id = ?2 AND state IN ('held', 'waiting')`,
    ctx.orgId, id, now, actor);
}

// ── capacity ──────────────────────────────────────────────────────────────────

/** Set how many holds a resource takes at once: a person's own for a personal resource, an admin's for a shared one.
 *  1 is the default, so it is stored as no row. Lowering it ends no hold: the resource is simply full for longer. */
export async function setHoldCapacity(ctx: TenantContext, actor: string, input: HoldCapacityInput, nowMs = Date.now()): Promise<{ scope: HoldScope; resource: string; capacity: number }> {
  const i = parse(HoldCapacityInput, input);
  if (i.scope === "shared" && !hasRole(ctx, "admin")) throw new HoldError("forbidden", "only an admin sets a shared resource's capacity");
  const owner = i.scope === "personal" ? actor : "";
  if (i.capacity === HOLD_CAPACITY_DEFAULT) {
    await run(ctx, `DELETE FROM resource_capacities WHERE org_id = ? AND scope = ? AND owner = ? AND resource = ?`, ctx.orgId, i.scope, owner, i.resource);
  } else {
    await run(ctx,
      `INSERT INTO resource_capacities (org_id, scope, owner, resource, capacity, set_by, set_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT(org_id, scope, owner, resource) DO UPDATE SET capacity = excluded.capacity, set_by = excluded.set_by, set_at = excluded.set_at`,
      ctx.orgId, i.scope, owner, i.resource, i.capacity, actor, at(nowMs));
  }
  return { scope: i.scope, resource: i.resource, capacity: i.capacity };
}

// ── reads ─────────────────────────────────────────────────────────────────────

/**
 * What is live, as `actor` may see it: their own personal resources and the organization's shared ones — each with
 * its capacity, its holds, how many sessions wait for it, and the actor's own waits. A resource whose capacity a
 * person raised is listed even with nothing on it, so it can be seen and set back.
 */
export async function listHolds(ctx: TenantContext, actor: string, nowMs = Date.now()): Promise<Pick<HoldsBoard, "personal" | "shared">> {
  const [rows, caps] = await Promise.all([
    all<HoldRow>(ctx,
      `SELECT ${COLS} FROM resource_holds h WHERE h.org_id = ?1 AND h.state IN ('held', 'waiting') AND h.expires_at > ?2
          AND (h.scope = 'shared' OR h.holder = ?3) ORDER BY h.created_at, h.id`,
      ctx.orgId, at(nowMs), actor),
    all<{ scope: HoldScope; resource: string; capacity: number }>(ctx,
      `SELECT scope, resource, capacity FROM resource_capacities WHERE org_id = ?1 AND ((scope = 'shared' AND owner = '') OR (scope = 'personal' AND owner = ?2))`,
      ctx.orgId, actor),
  ]);
  const byKey = new Map<string, HoldResourceView>();
  const entry = (scope: HoldScope, resource: string): HoldResourceView => {
    const k = `${scope}\n${resource}`;
    let e = byKey.get(k);
    if (!e) byKey.set(k, e = { scope, resource, capacity: HOLD_CAPACITY_DEFAULT, holds: [], waiting: 0, mine_waiting: [] });
    return e;
  };
  for (const c of caps) entry(c.scope, c.resource).capacity = Number(c.capacity);
  for (const r of rows) {
    const e = entry(r.scope, r.resource);
    const v = toView(r, actor);
    if (r.state === "held") e.holds.push(v);
    else { e.waiting += 1; if (v.mine) e.mine_waiting.push(v); }
  }
  const sorted = [...byKey.values()].sort((a, b) => a.resource.localeCompare(b.resource));
  return { personal: sorted.filter((e) => e.scope === "personal"), shared: sorted.filter((e) => e.scope === "shared") };
}

/** `GET /holds`: the lists and the switch. */
export async function holdsBoard(ctx: TenantContext, actor: string, nowMs = Date.now()): Promise<HoldsBoard> {
  const [lists, agents] = await Promise.all([listHolds(ctx, actor, nowMs), agentHoldsOn(ctx)]);
  return { ...lists, agents };
}

// ── the inbox's notices ───────────────────────────────────────────────────────

/**
 * What `session` should hear about its own holds, each handed over ONCE (the `link_inbox` read, beside its link
 * notes):
 *   · `ran_out` — a hold of its own whose lease ended without a release (found live-but-lapsed here, or already
 *     flipped by the cron and not told yet, within `HOLD_TOLD_WINDOW_MS`);
 *   · `free` — a resource it waits for has room now. The wait ends (`notified`); nothing is reserved for it.
 * ONE UPDATE … RETURNING: two reads racing on the same session each get only the rows their own UPDATE changed.
 * For a session with no hold and no wait it changes nothing and returns nothing.
 */
export async function readHoldNotices(ctx: TenantContext, actor: string, session: string, nowMs = Date.now()): Promise<HoldNotice[]> {
  const now = at(nowMs);
  const rows = await all<{ scope: HoldScope; resource: string; state: "notified" | "expired"; expires_at: string }>(ctx,
    `UPDATE resource_holds
        SET state = CASE WHEN state = 'waiting' THEN 'notified' ELSE 'expired' END, ended_at = COALESCE(ended_at, ?4), told_at = ?4
      WHERE org_id = ?1 AND holder = ?2 AND agent_session = ?3 AND (
            (state = 'held' AND expires_at <= ?4)
         OR (state = 'expired' AND told_at IS NULL AND expires_at > ?5)
         OR (state = 'waiting' AND expires_at > ?4
             AND (SELECT COUNT(*) FROM resource_holds h WHERE h.org_id = ?1 AND h.scope = resource_holds.scope AND h.resource = resource_holds.resource
                    AND (h.scope = 'shared' OR h.holder = resource_holds.holder) AND ${holdLiveSql("h", "?4")})
               < COALESCE((SELECT c.capacity FROM resource_capacities c WHERE c.org_id = ?1 AND c.scope = resource_holds.scope
                    AND c.resource = resource_holds.resource
                    AND c.owner = CASE WHEN resource_holds.scope = 'personal' THEN resource_holds.holder ELSE '' END), ${HOLD_CAPACITY_DEFAULT})))
      RETURNING scope, resource, state, expires_at`,
    ctx.orgId, actor, session, now, at(nowMs - HOLD_TOLD_WINDOW_MS));
  return rows
    .map((r): HoldNotice => ({ kind: r.state === "notified" ? "free" : "ran_out", scope: r.scope, resource: r.resource, at: r.state === "notified" ? now : r.expires_at }))
    .sort((a, b) => a.resource.localeCompare(b.resource) || a.kind.localeCompare(b.kind));
}

/** `3:12 PM UTC`. */
function clock(iso: string, timeZone = "UTC"): string {
  const d = new Date(iso);
  try {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone, timeZoneName: "short" }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" }).format(d);
  }
}

/**
 * The delivered text, one line per notice — factual, never imperative (the hook docs' advice). It carries no
 * one's words: a resource key is held to `HOLD_RESOURCE_RE`, and no note is quoted. Empty when there is none.
 */
export function formatHoldNotices(notices: HoldNotice[], opts: { timeZone?: string } = {}): string {
  return notices.map((n) => n.kind === "free"
    ? `Trov hold: ${holdResourceLabel(n.scope, n.resource)} has room now. This session waited for it; nothing is reserved, so the first session to call hold_resource gets it.`
    : `Trov hold: this session's hold on ${holdResourceLabel(n.scope, n.resource)} ran out at ${clock(n.at, opts.timeZone)} and no longer keeps other sessions off it. hold_resource takes it again if it is still in use.`,
  ).join("\n");
}

// ── the check before a heavy command ──────────────────────────────────────────

/** What the pre-command check found in one organization: how many personal holds this session has live, and the
 *  live personal holds of the person's OTHER sessions. */
export interface HeavyCheck { mine: number; others: { resource: string; expires_at: string }[] }

/** The person's live PERSONAL holds in this organization, split by whether `session` holds them — or nothing at
 *  all while the organization's switch is off. One statement. */
export async function heavyCheck(ctx: TenantContext, actor: string, session: string, nowMs = Date.now()): Promise<HeavyCheck> {
  const rows = await all<{ resource: string; agent_session: string; expires_at: string }>(ctx,
    `SELECT h.resource, h.agent_session, h.expires_at FROM resource_holds h
      WHERE h.org_id = ?1 AND h.holder = ?2 AND h.scope = 'personal' AND ${holdLiveSql("h", "?3")}
        AND (SELECT o.agent_holds FROM orgs o WHERE o.id = ?1) <> 0
      ORDER BY h.expires_at, h.resource`,
    ctx.orgId, actor, at(nowMs));
  return {
    mine: rows.filter((r) => r.agent_session === session).length,
    others: rows.filter((r) => r.agent_session !== session).map((r) => ({ resource: r.resource, expires_at: r.expires_at })),
  };
}

/** How many of the other sessions' holds a refusal names; the rest are counted. */
export const HEAVY_REASON_SHOWN = 3;

/**
 * Why a heavy command is held back, or "" when it is not: another of the person's sessions holds a personal
 * resource and this session holds none. It names the resources and when each lease ends — never a note (another
 * session's words do not belong in a hook's reason).
 */
export function heavyReason(checks: HeavyCheck[], opts: { timeZone?: string } = {}): string {
  if (checks.some((c) => c.mine > 0)) return "";
  const others = checks.flatMap((c) => c.others);
  if (!others.length) return "";
  const shown = others.slice(0, HEAVY_REASON_SHOWN).map((o) => `${holdResourceLabel("personal", o.resource)} until ${clock(o.expires_at, opts.timeZone)}`);
  const more = others.length - shown.length;
  return `Trov holds: another of your person's sessions holds ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}, and this session holds nothing. `
    + "Before a heavy command, take this machine's slot with hold_resource (the holds skill says which key), then run the command again. "
    + "If hold_resource says the slot is taken, wait for it or tell your person; a hold on a different machine does not block this one once this session has its own.";
}

/**
 * The hook answer for the pre-command check. On `PreToolUse` a reason is a `deny` with that reason, so the command
 * does not run and the session reads why; on any other event it is plain `additionalContext`. No reason → "" (the
 * hook adds nothing and the command runs).
 */
export function heavyHookOutput(event: string, reason: string): string {
  if (!reason) return "";
  if (event === "PreToolUse") {
    return JSON.stringify({ hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: reason } });
  }
  return JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: reason } });
}
