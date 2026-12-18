// The plan gate on the TENANT surface (docs/architecture/plans.md): the limits counted over an org's
// own tables — repositories, environments, stored artifact bytes, a person's agent connections — and
// the Plan block every member reads. Seats (platform-owned tables) are in ./state.ts.
//
// ONE entry point for a write path: `requirePlan(ctx, limit, adding)`. It reads the org's plan and its
// current use and throws `PlanLimitError` when shared/plans.ts `planRefusal` says no. A CAPABILITY a plan
// may not include is the other question, `requireFeature(ctx, feature)` — `PlanFeatureError` when no.
import { type TenantContext, first, run } from "../data/sql";
import { aiKeySet, selfHostedOf } from "../data/context";
import { FREE_PLAN, LIMIT_KEYS, monthStartDay, planRefusal, overLimits, planDef, planFeatureRefusal, resolveEntitlements, type FeatureKey, type LimitKey, type OrgPlanView } from "@shared/plans";
import { AI_RUN_METRIC_GLOB, METRIC_AI_CHAT, METRIC_AI_SUGGEST, METRIC_SUMMARY } from "../data/meter";
import { PLAN_COLS, PlanFeatureError, PlanLimitError, assertWithinPlan, planOf, type OrgPlan, type OrgPlanRow } from "./state";
import { nextMonthStart, type AiAllowanceKey } from "@shared/ai-core";

/** The limits this file counts (everything but seats). */
export type TenantLimit = Exclude<LimitKey, "seats">;

/** The org's plan, read through the caller's context (`orgs` is global: the row is the context's own org). */
export async function planFor(ctx: TenantContext): Promise<OrgPlan> {
  return planOf(await first<OrgPlanRow>(ctx, `SELECT ${PLAN_COLS} FROM orgs WHERE id = ?`, ctx.orgId), undefined, { selfHosted: selfHostedOf(ctx) });
}

/** How long a `sandbox_create`'s reservation counts (0092_sandbox_reservations). A create asks Daytona and has its
 *  answer within two minutes; a reservation older than this was left by a create that died, and counts no more. */
export const SANDBOX_RESERVATION_MS = 5 * 60_000;
export const sandboxReservationCutoff = (now: number = Date.now()): string => new Date(now - SANDBOX_RESERVATION_MS).toISOString();
/** SQL: what counts toward `sandboxes`. Binds ?1 = the org, ?2 = `sandboxReservationCutoff()`. */
const SANDBOXES_USED = `(SELECT COUNT(*) FROM org_sandboxes WHERE org_id = ?1 AND deleted_at IS NULL)
        + (SELECT COUNT(*) FROM sandbox_reservations WHERE org_id = ?1 AND created_at >= ?2)`;

// What counts toward each limit — the ONE definition (plans.md repeats it in words).
const count = async (ctx: TenantContext, sql: string, ...params: unknown[]): Promise<number> => (await first<{ n: number }>(ctx, sql, ...params))?.n ?? 0;
/** What a per-project limit is counted over (`project_pins`): the project's row id. Without one, the org's
 *  most-pinned live project (the Plan view's one number). */
export interface LimitScope { project?: number }
const USE: Record<TenantLimit, (ctx: TenantContext, scope: LimitScope) => Promise<number>> = {
  repositories: (ctx) => count(ctx, `SELECT COUNT(*) AS n FROM org_repos WHERE org_id = ?`, ctx.orgId),
  environments: (ctx) => count(ctx, `SELECT COUNT(*) AS n FROM org_environments WHERE org_id = ?`, ctx.orgId),
  // Every stored version of every page, deleted pages included (their bytes are still held).
  artifact_bytes: (ctx) => count(ctx, `SELECT COALESCE(SUM(size_bytes), 0) AS n FROM artifact_versions WHERE org_id = ?`, ctx.orgId),
  // PER PERSON: the caller's own live MCP tokens for this org, and their connected apps that hold a
  // row for it (0051 `oauth_grant_orgs`): a manual connection ALLOWED to use this org — once in each org
  // it is allowed — and a connection that follows the repository once it has been USED here. A revoked
  // connection holds no row (the `oauth_grants_revoked_au` trigger).
  agent_connections: (ctx) => count(ctx,
    `SELECT (SELECT COUNT(*) FROM mcp_tokens WHERE org_id = ?1 AND person = ?2 COLLATE NOCASE AND revoked = 0)
          + (SELECT COUNT(*) FROM oauth_grant_orgs WHERE org_id = ?1 AND person = ?2 COLLATE NOCASE) AS n`, ctx.orgId, ctx.userId),
  // PER CALENDAR MONTH (UTC): summarizer calls ATTEMPTED since the 1st, by the webhook and by Sync.
  ai_summaries: (ctx) => summariesUsed(ctx),
  // PER CALENDAR MONTH (UTC): model calls the AI pass attempted since the 1st (docs/architecture/ai.md).
  ai_runs: (ctx) => aiRunsUsed(ctx),
  // PER CALENDAR MONTH (UTC): calls to Jev (the Sift run, src/ai/sift.ts).
  jev_checks: (ctx) => suggestionsUsed(ctx),
  // PER CALENDAR MONTH (UTC): Ask Trov's weighted units (`ai_chat`). Nothing writes the metric yet: 0.
  ai_chat: (ctx) => aiChatUsed(ctx),
  // The org's LIVE tags (0056_org_tags): a retired tag does not count.
  tags: (ctx) => count(ctx, `SELECT COUNT(*) AS n FROM org_tags WHERE org_id = ? AND retired_at IS NULL`, ctx.orgId),
  // Projects (0086_projects): the org's LIVE projects — an archived or deleted one does not count.
  projects: (ctx) => count(ctx, `SELECT COUNT(*) AS n FROM projects WHERE org_id = ? AND deleted_at IS NULL AND archived_at IS NULL`, ctx.orgId),
  // PER PROJECT: what one project pins (scoped); unscoped, the most any live project of the org pins.
  project_pins: (ctx, scope) => scope.project !== undefined
    ? count(ctx, `SELECT COUNT(*) AS n FROM project_pins WHERE org_id = ? AND project_id = ?`, ctx.orgId, scope.project)
    : count(ctx, `SELECT COALESCE(MAX(c), 0) AS n FROM (SELECT COUNT(*) AS c FROM project_pins pp JOIN projects p ON p.id = pp.project_id AND p.org_id = pp.org_id
                   WHERE pp.org_id = ? AND p.deleted_at IS NULL AND p.archived_at IS NULL GROUP BY pp.project_id)`, ctx.orgId),
  // Sandboxes (0089_sandboxes): the org's sandboxes that are not deleted, by a person or by Daytona — and each
  // create still waiting for Daytona, which holds its slot from before it asked (0092_sandbox_reservations).
  sandboxes: (ctx) => count(ctx, `SELECT ${SANDBOXES_USED} AS n`, ctx.orgId, sandboxReservationCutoff()),
};

/** Model calls for suggestions made for the org this calendar month (UTC). */
export const suggestionsUsed = (ctx: TenantContext, now: Date = new Date()): Promise<number> =>
  count(ctx, `SELECT COALESCE(SUM(count), 0) AS n FROM org_usage_daily WHERE org_id = ?1 AND day >= ?2 AND metric = '${METRIC_AI_SUGGEST}'`, ctx.orgId, monthStartDay(now));

/** `(org_id, day, metric, actor)` is the table's primary key, so this is one range read of the org's
 *  rows for the month's days. */
const SUMMARIES_USED = `SELECT COALESCE(SUM(count), 0) AS n FROM org_usage_daily WHERE org_id = ?1 AND day >= ?2 AND metric IN ('${METRIC_SUMMARY.pr}', '${METRIC_SUMMARY.issue}')`;

/** AI summaries attempted for the org this calendar month (UTC). */
export const summariesUsed = (ctx: TenantContext, now: Date = new Date()): Promise<number> =>
  count(ctx, SUMMARIES_USED, ctx.orgId, monthStartDay(now));

/** The org's plan, its AI switch (`orgs.ai_automation`, 0055 — it covers summaries as it covers every AI
 *  feature) AND its summaries this month, in ONE statement — what the summarizer choice reads
 *  (./summaries.ts), once per webhook delivery or Sync batch. An org that is not there reads as switched off. */
export async function planAndSummaries(ctx: TenantContext, now: Date = new Date()): Promise<{ plan: OrgPlan; enabled: boolean; used: number }> {
  const row = await first<OrgPlanRow & { ai_automation: number; used: number }>(ctx,
    `SELECT ${PLAN_COLS}, ai_automation, (${SUMMARIES_USED}) AS used FROM orgs WHERE id = ?1`, ctx.orgId, monthStartDay(now));
  return { plan: planOf(row, undefined, { selfHosted: selfHostedOf(ctx) }), enabled: !!row && Number(row.ai_automation) !== 0, used: Number(row?.used ?? 0) };
}

/** `ai_run:*` since the 1st — the same range read, for the AI pass's allowance. */
const AI_RUNS_USED = `SELECT COALESCE(SUM(count), 0) AS n FROM org_usage_daily WHERE org_id = ?1 AND day >= ?2 AND metric GLOB '${AI_RUN_METRIC_GLOB}'`;

/** AI runs attempted for the org this calendar month (UTC). */
export const aiRunsUsed = (ctx: TenantContext, now: Date = new Date()): Promise<number> =>
  count(ctx, AI_RUNS_USED, ctx.orgId, monthStartDay(now));

/** The org's plan, its AI switch (`orgs.ai_automation`, 0055) and its AI runs this month, in ONE statement —
 *  what `aiEligibility` reads (src/ai/eligibility.ts). An org that is not there reads as switched off. */
export async function planAndAiRuns(ctx: TenantContext, now: Date = new Date()): Promise<{ plan: OrgPlan; enabled: boolean; used: number }> {
  const row = await first<OrgPlanRow & { ai_automation: number; used: number }>(ctx,
    `SELECT ${PLAN_COLS}, ai_automation, (${AI_RUNS_USED}) AS used FROM orgs WHERE id = ?1`, ctx.orgId, monthStartDay(now));
  return { plan: planOf(row, undefined, { selfHosted: selfHostedOf(ctx) }), enabled: !!row && Number(row.ai_automation) !== 0, used: Number(row?.used ?? 0) };
}

/** What THE read rule answers for one org (`aiShown`). `shown` false = every computed AI field is ABSENT (never an
 *  "off" state); `capped` = the month's `ai_runs` are spent (or the plan ended): each surface shows its LAST version
 *  as `capped`, `resumesOn` the 1st of next month (`AiMeta`), `upgrade` on Free. */
export type AiShown =
  | { shown: false }
  | { shown: true; capped: boolean; resumesOn: string | null; upgrade: boolean };

/**
 * THE READ RULE of every computed AI surface (owner rulings 2026-10-16, Q17 / Q18 / Q13 / Q19; docs/architecture/ai.md
 * › The read rule) — the brief, the repo state, the themes, the Roadmap's notes, drift and suggestions, the ticket /
 * Unplaced / Review cards — and of every decision on one (Accept, Dismiss): a deployment with NO Anthropic key reads
 * EXACTLY like the org's switch off (nothing read: no statement), else ONE statement (`planAndAiRuns`). Ingested
 * records (Trov's feed entries, Sift's importance) are records, not computed surfaces: they keep showing.
 */
export async function aiShown(ctx: TenantContext, now: Date = new Date()): Promise<AiShown> {
  if (!aiKeySet(ctx)) return { shown: false };
  const { plan, enabled, used } = await planAndAiRuns(ctx, now);
  if (!enabled) return { shown: false };
  const refused = planRefusal(plan, "ai_runs", used, 1) !== null;
  return {
    shown: true,
    capped: refused,
    resumesOn: refused ? nextMonthStart(now) : null,
    upgrade: refused && plan.plan === FREE_PLAN,
  };
}

/** Ask Trov's questions since the 1st (a Thinking question counts as 5) — the same range read. */
const AI_CHAT_USED = `SELECT COALESCE(SUM(count), 0) AS n FROM org_usage_daily WHERE org_id = ?1 AND day >= ?2 AND metric = '${METRIC_AI_CHAT}'`;
/** `jev_checks`' count, as one subquery (what `suggestionsUsed` reads). */
const JEV_CHECKS_USED = `SELECT COALESCE(SUM(count), 0) AS n FROM org_usage_daily WHERE org_id = ?1 AND day >= ?2 AND metric = '${METRIC_AI_SUGGEST}'`;

/** Ask Trov's questions for the org this calendar month (UTC). */
export const aiChatUsed = (ctx: TenantContext, now: Date = new Date()): Promise<number> =>
  count(ctx, AI_CHAT_USED, ctx.orgId, monthStartDay(now));

/** Everything Org settings › AI reads, in ONE statement: the plan, both of the org's AI switches
 *  (`ai_automation`, 0055; `ai_chat_auto`, 0058; `ai_chat_github`, 0076) and this month's use of each AI allowance.
 *  An org that is not there reads as switched off. */
export async function planAndAiSettings(ctx: TenantContext, now: Date = new Date()): Promise<{
  plan: OrgPlan; enabled: boolean; chatAuto: boolean; chatGithub: boolean; used: Record<AiAllowanceKey, number>;
}> {
  const row = await first<OrgPlanRow & { ai_automation: number; ai_chat_auto: number; ai_chat_github: number; s: number; r: number; j: number; c: number }>(ctx,
    `SELECT ${PLAN_COLS}, ai_automation, ai_chat_auto, ai_chat_github, (${SUMMARIES_USED}) AS s, (${AI_RUNS_USED}) AS r, (${JEV_CHECKS_USED}) AS j, (${AI_CHAT_USED}) AS c
       FROM orgs WHERE id = ?1`, ctx.orgId, monthStartDay(now));
  const n = (v: unknown): number => Number(v ?? 0);
  return {
    plan: planOf(row, undefined, { selfHosted: selfHostedOf(ctx) }), enabled: !!row && n(row.ai_automation) !== 0, chatAuto: !!row && n(row.ai_chat_auto) !== 0,
    chatGithub: !!row && n(row.ai_chat_github) !== 0,
    used: { ai_summaries: n(row?.s), ai_runs: n(row?.r), jev_checks: n(row?.j), ai_chat: n(row?.c) },
  };
}

export const limitUse = (ctx: TenantContext, limit: TenantLimit, scope: LimitScope = {}): Promise<number> => USE[limit](ctx, scope);

/**
 * THE enforcement call of a tenant write path: may `ctx`'s org add `adding` more of `limit` now?
 * Throws `PlanLimitError` (HTTP 402 / MCP `plan_limit`) when it may not. `adding` is 1 for a counted
 * thing and the byte size for `artifact_bytes`.
 */
export async function requirePlan(ctx: TenantContext, limit: TenantLimit, adding = 1, scope: LimitScope = {}): Promise<void> {
  const [state, used] = await Promise.all([planFor(ctx), limitUse(ctx, limit, scope)]);
  assertWithinPlan(state, limit, used, adding);
}

/**
 * `requirePlan(ctx, "sandboxes", 1)` for a create that is about to ask Daytona — which answers in up to 90 seconds,
 * so a check alone would let every create that starts in that time pass. This TAKES the slot: the same check for the
 * sentence, then ONE guarded INSERT whose condition is the same count (`SANDBOXES_USED`), so creates racing each
 * other cannot all take the last slot (what `SEAT_FREE` is to seats, ./state.ts). Throws `PlanLimitError` when the
 * org has no room. The slot is the row `id` in `sandbox_reservations`: the caller deletes it in the batch that
 * writes the sandbox's own row, or when Daytona did not create one (src/tools/sandboxes.ts `createSandbox`).
 */
export async function reserveSandboxSlot(ctx: TenantContext, id: string, now: number = Date.now()): Promise<void> {
  const cutoff = sandboxReservationCutoff(now);
  const [state, used] = await Promise.all([planFor(ctx), count(ctx, `SELECT ${SANDBOXES_USED} AS n`, ctx.orgId, cutoff)]);
  assertWithinPlan(state, "sandboxes", used, 1);
  const cap = state.status === "canceled" ? 0 : resolveEntitlements(state.plan, state.overrides, state.members).sandboxes;
  const took = await run(ctx,
    `INSERT INTO sandbox_reservations (org_id, id, created_at)
     SELECT ?1, ?3, ?4 WHERE ?5 IS NULL OR ${SANDBOXES_USED} < ?5`,
    ctx.orgId, cutoff, id, new Date(now).toISOString(), cap);
  // Another create took the last slot between the check and the INSERT: the refusal it would have read.
  if ((took.meta?.changes ?? 0) !== 1) throw new PlanLimitError(planRefusal(state, "sandboxes", cap ?? used, 1)!);
}

/**
 * `requirePlan(ctx, "ai_chat", adding)` for a question that is about to be answered — which takes the model seconds,
 * so a check alone lets every question that starts in that time pass (security audit 1203, AUD-T5-04). This TAKES
 * the units: ONE guarded upsert of the day's counter whose condition is the month's count itself (`AI_CHAT_USED`,
 * read by THE cap test, `capReached`), so questions racing each other cannot together pass the allowance (what
 * `reserveSandboxSlot` is to sandboxes). `state` is the plan the turn already read. False = no room: nothing was
 * written, and the caller answers as capped. A question that turns out not to count gives its units back with
 * `unmeterBy` (src/data/meter.ts: same actor, same instant).
 */
export async function takeAiChat(ctx: TenantContext, state: OrgPlan, actor: string, adding: number, now: Date = new Date()): Promise<boolean> {
  const cap = state.status === "canceled" ? 0 : resolveEntitlements(state.plan, state.overrides, state.members).ai_chat;
  const at = now.toISOString();
  const took = await run(ctx,
    `INSERT INTO org_usage_daily (org_id, day, metric, actor, count, last_at)
     SELECT ?1, ?3, '${METRIC_AI_CHAT}', ?4, ?5, ?6 WHERE ?7 IS NULL OR (${AI_CHAT_USED}) + ?5 <= ?7
     ON CONFLICT(org_id, day, metric, actor) DO UPDATE SET count = count + excluded.count, last_at = excluded.last_at`,
    ctx.orgId, monthStartDay(now), at.slice(0, 10), actor, Math.round(adding), at, cap);
  return (took.meta?.changes ?? 0) === 1;
}

/**
 * THE enforcement call of a feature: does `ctx`'s org's plan include `feature` (shared/plans.ts
 * `PlanDef.features`)? Throws `PlanFeatureError` (HTTP 402 `plan_feature` / MCP `plan_feature`) when it
 * does not. Nothing calls it yet: no feature is gated (`FEATURE_KEYS` is empty).
 */
/** The org's resolved cap for `limit` (null = unlimited). A canceled plan reads as 0 here: it includes nothing new.
 *  For a limit that is also an on/off switch (`sandboxes`: 0 means the capability is off, not just full). */
export async function limitCap(ctx: TenantContext, limit: TenantLimit): Promise<number | null> {
  const state = await planFor(ctx);
  if (state.status === "canceled") return 0;
  return resolveEntitlements(state.plan, state.overrides, state.members)[limit];
}

/** Sandboxes for this org (docs/architecture/sandboxes.md › The switch): `off` when Trov turned them off (a Platform
 *  override of 0, whatever the plan), `not_included` when the plan includes none (Free, Personal), else `on` with the
 *  resolved cap (null = unlimited). A canceled plan includes nothing new. */
export type SandboxAccess = { status: "on" | "off" | "not_included"; cap: number | null; plan: string };
export async function sandboxAccess(ctx: TenantContext): Promise<SandboxAccess> {
  const state = await planFor(ctx);
  const plan = state.plan;
  if ((state.overrides as Partial<Record<TenantLimit, number | null>>).sandboxes === 0) return { status: "off", cap: 0, plan };
  const cap = state.status === "canceled" ? 0 : resolveEntitlements(state.plan, state.overrides, state.members).sandboxes;
  return cap === 0 ? { status: "not_included", cap: 0, plan } : { status: "on", cap, plan };
}

export async function requireFeature(ctx: TenantContext, feature: FeatureKey): Promise<void> {
  const refusal = planFeatureRefusal(await planFor(ctx), feature);
  if (refusal) throw new PlanFeatureError(refusal);
}

/** `GET /api/o/:slug/plan` — any member: the plan, what it includes, and the org's use of each limit. */
export async function orgPlanView(ctx: TenantContext): Promise<OrgPlanView> {
  const [state, ai_summaries, ai_runs, seats, repositories, environments, artifact_bytes, agent_connections, tags, jev_checks, ai_chat, projects, project_pins, sandboxes] = await Promise.all([
    planFor(ctx), limitUse(ctx, "ai_summaries"), limitUse(ctx, "ai_runs"),
    first<{ members: number; pending: number }>(ctx,
      `SELECT (SELECT COUNT(*) FROM memberships WHERE org_id = ?1) AS members,
              (SELECT COUNT(*) FROM org_invites WHERE org_id = ?1 AND status = 'pending') AS pending`, ctx.orgId),
    limitUse(ctx, "repositories"), limitUse(ctx, "environments"), limitUse(ctx, "artifact_bytes"), limitUse(ctx, "agent_connections"), limitUse(ctx, "tags"), limitUse(ctx, "jev_checks"), limitUse(ctx, "ai_chat"),
    limitUse(ctx, "projects"), limitUse(ctx, "project_pins"), limitUse(ctx, "sandboxes"),
  ]);
  const def = planDef(state.plan);
  const entitlements = resolveEntitlements(state.plan, state.overrides, seats?.members ?? state.members);
  const split = { members: seats?.members ?? 0, pending: seats?.pending ?? 0 };
  const usage = { seats: split.members + split.pending, repositories, environments, artifact_bytes, agent_connections, ai_summaries, ai_runs, jev_checks, ai_chat, tags, projects, project_pins, sandboxes };
  return {
    plan: def.id, name: def.name, description: def.description, status: state.status, source: state.source, period_end: state.period_end,
    gift_until: state.gift_until, entitlements, overridden: LIMIT_KEYS.filter((k) => k in state.overrides), usage, seats: split, over: overLimits(entitlements, usage),
  };
}
