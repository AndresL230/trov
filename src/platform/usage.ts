// Platform usage stats (docs/history/canopy-multitenancy.md §5.4) — `GET /api/platform/usage`, superadmin only.
//
// THIS IS THE ONE MODULE THAT READS TENANT TABLES ACROSS ORGS. Every statement below is a deliberate
// cross-org platform read: a `COUNT` / `SUM` `GROUP BY org_id` over a tenant table, with NO `org_id = ?`
// predicate, run through the PLATFORM query surface. It returns sizes and counts only — never a row's
// content — and nothing outside `requireSuperadmin` may call it. The data-layer static test (§4.4)
// allowlists exactly this file; do not write a cross-org tenant read anywhere else.
import { type PlatformContext, type Stmt, stmt, batch } from "../data/platform-sql";
import {
  METRIC_API_READ, METRIC_API_WRITE, METRIC_MCP_REQUEST, METRIC_MCP_TOOL_PREFIX, USAGE_RETENTION_DAYS,
  METRIC_SUMMARY, METRIC_SUMMARY_CAPPED, METRIC_SUMMARY_CHARS_IN, METRIC_SUMMARY_CHARS_OUT, METRIC_SUMMARY_FAILED,
  METRIC_SUMMARY_TOKENS_IN, METRIC_SUMMARY_TOKENS_OUT, SUMMARY_METRIC_GLOB,
  AI_METRIC_GLOB, METRIC_AI_RUN_CAPPED_PREFIX, METRIC_AI_RUN_FAILED_PREFIX, METRIC_AI_RUN_PREFIX,
  METRIC_AI_TOKENS_CACHED, METRIC_AI_TOKENS_IN, METRIC_AI_TOKENS_OUT, METRIC_AI_SUGGEST, METRIC_JEV_TOKENS_IN, METRIC_JEV_TOKENS_OUT,
} from "../data/meter";
import { acceptRate, type AiKindRate, type AiUsage } from "@shared/ai-core";
import { orgLogoSrc, type OrgUsage, type PlatformUsageResponse, type UsageActivity, type UsageCreated, type UsageDay, type UsageOnboarding, type UsageSizes, type UsageSummaries } from "@shared/orgs";
import { monthStartDay, resolveEntitlements, storedOverrides } from "@shared/plans";
import { SELF_HOSTED_PLAN } from "../plans/state";
import { selfHostedOf } from "../data/context";
import { TOMBSTONE_PREFIX } from "@shared/deletion-core";
import { HANDOFF_FEED_GLOB } from "../tools/handoffs";

export const USAGE_DEFAULT_DAYS = 30;
export const USAGE_MAX_DAYS = USAGE_RETENTION_DAYS;

/** `?days=` → a whole number of days in [1, USAGE_MAX_DAYS]; anything else is the default. */
export function usageDays(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= USAGE_MAX_DAYS ? n : USAGE_DEFAULT_DAYS;
}

const DAY_MS = 86_400_000;
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

// Sizes now: one row per org. Soft-deleted prompts and artifact pages are not counted.
const SIZE_SQL: Record<Exclude<keyof UsageSizes, "tickets_open" | "tickets_total">, string> = {
  members: `SELECT org_id, COUNT(*) AS n FROM memberships GROUP BY org_id`,
  docs: `SELECT org_id, COUNT(*) AS n FROM docs GROUP BY org_id`,
  feed_entries: `SELECT org_id, COUNT(*) AS n FROM feed GROUP BY org_id`,
  sprints: `SELECT org_id, COUNT(*) AS n FROM sprints GROUP BY org_id`,
  prompts: `SELECT org_id, COUNT(*) AS n FROM prompts WHERE deleted_at IS NULL GROUP BY org_id`,
  handoffs: `SELECT org_id, COUNT(*) AS n FROM handoffs GROUP BY org_id`,
  artifacts: `SELECT org_id, COUNT(*) AS n FROM artifact_pages WHERE deleted_at IS NULL GROUP BY org_id`,
  artifact_bytes: `SELECT org_id, COALESCE(SUM(size_bytes), 0) AS n FROM artifact_versions GROUP BY org_id`,
  repo_events: `SELECT org_id, COUNT(*) AS n FROM repo_events GROUP BY org_id`,
  mcp_tokens: `SELECT org_id, COUNT(*) AS n FROM mcp_tokens WHERE revoked = 0 GROUP BY org_id`,
  oauth_grants: `SELECT org_id, COUNT(*) AS n FROM oauth_grants WHERE revoked_at IS NULL GROUP BY org_id`,
};
const TICKETS_SQL = `SELECT org_id, COUNT(*) AS n, COALESCE(SUM(status NOT IN ('done', 'declined')), 0) AS open FROM tickets GROUP BY org_id`;

// Items created in the window: one row per org, bound to the window's first instant.
const CREATED_SQL: Record<keyof UsageCreated, string> = {
  feed_entries: `SELECT org_id, COUNT(*) AS n FROM feed WHERE created_at >= ? GROUP BY org_id`,
  tickets: `SELECT org_id, COUNT(*) AS n FROM tickets WHERE created_at >= ? GROUP BY org_id`,
  doc_versions: `SELECT org_id, COUNT(*) AS n FROM doc_versions WHERE created_at >= ? GROUP BY org_id`,
  sprints: `SELECT org_id, COUNT(*) AS n FROM sprints WHERE created_at >= ? GROUP BY org_id`,
  prompts: `SELECT org_id, COUNT(*) AS n FROM prompts WHERE created_at >= ? GROUP BY org_id`,
  handoffs: `SELECT org_id, COUNT(*) AS n FROM handoffs WHERE created_at >= ? GROUP BY org_id`,
  artifacts: `SELECT org_id, COUNT(*) AS n FROM artifact_pages WHERE created_at >= ? GROUP BY org_id`,
};
const EMAILS_SQL = `SELECT org_id, COUNT(*) AS n FROM notification_outbox WHERE status = 'sent' AND created_at >= ? GROUP BY org_id`;

// Onboarding (`UsageOnboarding`): the people who signed up in the window and what they have done since, as ONE row of
// counts. ?1 is the window's first instant, ?2 its first day, ?3 now.
//   • `recent` normalises `created_at`: a time SQLite cannot read is NULL and is in no count, rather than guessed.
//   • The meter is by UTC day, and everyone here signed up inside the window, so its days hold every call they made.
//   • A session = a Feed entry an agent wrote (Trov's own digests are not one), less a handoff's own line (src/tools/handoffs.ts
//     `createHandoff`), which a person's New handoff writes too. Its time is exact, so the 7 days are, too.
// The two big tables are read once each, by their day / created_at index; the rest are probes by primary key or index.
const ONBOARD_DAYS = 7;
export const ONBOARDING_SQL = `WITH recent AS (
    SELECT handle, strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+${ONBOARD_DAYS} days') AS due FROM persons
     WHERE handle NOT IN ('github-webhook', 'trov') AND handle NOT GLOB '${TOMBSTONE_PREFIX}*'
       AND strftime('%Y-%m-%dT%H:%M:%fZ', created_at) >= ?1),
  called AS (
    SELECT DISTINCT p.handle FROM org_usage_daily u JOIN orgs o ON o.id = u.org_id AND o.sample = 0
      JOIN persons p ON p.handle = u.actor
     WHERE u.day >= ?2 AND u.metric GLOB '${METRIC_MCP_TOOL_PREFIX}*'),
  session AS (
    SELECT p.handle, MIN(f.created_at) AS at FROM feed f JOIN orgs o ON o.id = f.org_id AND o.sample = 0
      JOIN persons p ON p.handle = f.author AND f.created_at >= p.created_at
     WHERE f.created_at >= ?1 AND f.origin = 'agent' AND f.summary NOT GLOB '${HANDOFF_FEED_GLOB}'
     GROUP BY p.handle)
  SELECT COUNT(*) AS signed_up,
    COALESCE(SUM(EXISTS (SELECT 1 FROM memberships m JOIN orgs o ON o.id = m.org_id AND o.sample = 0 WHERE m.user_id = r.handle)), 0) AS in_org,
    COALESCE(SUM(EXISTS (SELECT 1 FROM memberships m JOIN orgs o ON o.id = m.org_id AND o.sample = 0
      JOIN org_repos g ON g.org_id = m.org_id WHERE m.user_id = r.handle)), 0) AS with_repo,
    COUNT(c.handle) AS agent_called, COUNT(s.handle) AS recorded,
    COALESCE(SUM(r.due <= ?3), 0) AS passed, COALESCE(SUM(r.due <= ?3 AND s.at < r.due), 0) AS recorded_in_time
  FROM recent r LEFT JOIN called c ON c.handle = r.handle LEFT JOIN session s ON s.handle = r.handle`;
type OnboardingRow = Record<"signed_up" | "in_org" | "with_repo" | "agent_called" | "recorded" | "passed" | "recorded_in_time", number>;
function onboardingOf(r: OnboardingRow | undefined): UsageOnboarding {
  const n = (k: keyof OnboardingRow) => Number(r?.[k] ?? 0);
  const passed = n("passed"), recorded = n("recorded_in_time");
  return {
    signed_up: n("signed_up"), in_org: n("in_org"), with_repo: n("with_repo"), agent_called: n("agent_called"), recorded: n("recorded"),
    within: { days: ONBOARD_DAYS, passed, recorded, waiting: n("signed_up") - passed, share: passed ? recorded / passed : null },
  };
}

type N = { org_id: string; n: number };
const byOrg = (rows: N[]): Map<string, number> => new Map(rows.map((r) => [r.org_id, Number(r.n) || 0]));

const zeroSizes = (): UsageSizes => ({
  members: 0, docs: 0, feed_entries: 0, tickets_open: 0, tickets_total: 0, sprints: 0, prompts: 0, handoffs: 0,
  artifacts: 0, artifact_bytes: 0, repo_events: 0, mcp_tokens: 0, oauth_grants: 0,
});
const zeroCreated = (): UsageCreated => ({ feed_entries: 0, tickets: 0, doc_versions: 0, sprints: 0, prompts: 0, handoffs: 0, artifacts: 0 });
const zeroActivity = (): UsageActivity => ({
  api_requests: 0, api_reads: 0, api_writes: 0, mcp_requests: 0, mcp_tool_calls: 0, active_people: 0,
  created: zeroCreated(), emails_sent: 0, top_tools: [],
});
// AI summaries: which counter each metric feeds (src/data/meter.ts). `succeeded` / `fell_back` are derived.
const zeroSummaries = (): UsageSummaries => ({ attempted: 0, succeeded: 0, failed: 0, capped: 0, fell_back: 0, chars_in: 0, chars_out: 0, tokens_in: 0, tokens_out: 0 });
const SUMMARY_FIELD: Record<string, "attempted" | "failed" | "capped" | "chars_in" | "chars_out" | "tokens_in" | "tokens_out"> = {
  [METRIC_SUMMARY.pr]: "attempted", [METRIC_SUMMARY.issue]: "attempted",
  [METRIC_SUMMARY_FAILED.pr]: "failed", [METRIC_SUMMARY_FAILED.issue]: "failed",
  [METRIC_SUMMARY_CAPPED.pr]: "capped", [METRIC_SUMMARY_CAPPED.issue]: "capped",
  [METRIC_SUMMARY_CHARS_IN]: "chars_in", [METRIC_SUMMARY_CHARS_OUT]: "chars_out",
  [METRIC_SUMMARY_TOKENS_IN]: "tokens_in", [METRIC_SUMMARY_TOKENS_OUT]: "tokens_out",
};
/**
 * Accept and dismiss rates per kind (#158), folded from `(kind, state, n)` rows. Busiest kind first — the one
 * with the most suggestions in the window — then by kind name, so the order is total and the table never
 * reshuffles between reads. A state this build does not know is counted in the total but in none of the four
 * buckets: an older row never invents a number here.
 */
export function aiKindRates(rows: { kind: string; state: string; n: number }[]): AiKindRate[] {
  const by = new Map<string, AiKindRate & { total: number }>();
  for (const r of rows) {
    const k = by.get(r.kind) ?? { kind: r.kind, accepted: 0, dismissed: 0, open: 0, superseded: 0, accept_rate: null, total: 0 };
    const n = Number(r.n) || 0;
    if (r.state === "accepted" || r.state === "dismissed" || r.state === "open" || r.state === "superseded") k[r.state] += n;
    k.total += n;
    by.set(r.kind, k);
  }
  return [...by.values()]
    .map((k) => ({ ...k, accept_rate: acceptRate(k.accepted, k.dismissed) }))
    .sort((a, b) => b.total - a.total || a.kind.localeCompare(b.kind))
    .map(({ total: _total, ...k }) => k);
}

// AI runs (docs/architecture/ai.md): `ai_run:*` / `ai_run_failed:*` / `ai_run_capped:*` by prefix, tokens by name.
// Jev's side (Phase B, per provider): its requests (`ai_suggest` — Sift's and the pass's) and its tokens.
const zeroAi = (): Required<AiUsage> => ({ runs: 0, failed: 0, capped: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, jevChecks: 0, jevTokensIn: 0, jevTokensOut: 0 });
const AI_TOKEN_FIELD: Record<string, "tokensIn" | "tokensOut" | "tokensCached" | "jevChecks" | "jevTokensIn" | "jevTokensOut"> = {
  [METRIC_AI_TOKENS_IN]: "tokensIn", [METRIC_AI_TOKENS_OUT]: "tokensOut", [METRIC_AI_TOKENS_CACHED]: "tokensCached",
  [METRIC_AI_SUGGEST]: "jevChecks", [METRIC_JEV_TOKENS_IN]: "jevTokensIn", [METRIC_JEV_TOKENS_OUT]: "jevTokensOut",
};
/** Each provider's figures stand on its own key (owner ruling Q7): Anthropic's with an Anthropic key, Sift's (TypeSafe
 *  AI) with a TypeSafe key — none at all with neither, so the field is left out, never a line of zeros. */
const ANTHROPIC_FIELDS = ["runs", "failed", "capped", "tokensIn", "tokensOut", "tokensCached"] as const;
const SIFT_FIELDS = ["jevChecks", "jevTokensIn", "jevTokensOut"] as const;
function byKeys(ai: Required<AiUsage>, opts: { aiEnabled?: boolean; siftEnabled?: boolean }): AiUsage | null {
  const fields = [...(opts.aiEnabled ? ANTHROPIC_FIELDS : []), ...(opts.siftEnabled ? SIFT_FIELDS : [])];
  return fields.length ? Object.fromEntries(fields.map((k) => [k, ai[k]])) as AiUsage : null;
}
const aiField = (metric: string): keyof Required<AiUsage> | null =>
  metric.startsWith(METRIC_AI_RUN_PREFIX) ? "runs" : metric.startsWith(METRIC_AI_RUN_FAILED_PREFIX) ? "failed"
    : metric.startsWith(METRIC_AI_RUN_CAPPED_PREFIX) ? "capped" : AI_TOKEN_FIELD[metric] ?? null;
const derived = (s: UsageSummaries): UsageSummaries => ({ ...s, succeeded: Math.max(0, s.attempted - s.failed), fell_back: s.failed + s.capped });
/** A metric that is a person's request: not a summary's, not the AI pass's. */
const PERSON_METRIC = `metric NOT GLOB '${SUMMARY_METRIC_GLOB}' AND metric NOT GLOB '${AI_METRIC_GLOB}'`;
const topTools = (m: Map<string, number>) =>
  [...m].map(([tool, count]) => ({ tool, count })).sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool)).slice(0, 10);

/**
 * Platform totals plus one row per org (suspended ones included), for the last `days` UTC days ending
 * today. One D1 batch. `series` is zero-filled, oldest first, exactly `days` long — in every org row and
 * in the totals.
 */
export async function platformUsage(p: PlatformContext, days: number = USAGE_DEFAULT_DAYS, now: Date = new Date(), opts: { summariesEnabled?: boolean; aiEnabled?: boolean; siftEnabled?: boolean } = {}): Promise<PlatformUsageResponse> {
  const until = dayOf(now.getTime());
  const since = dayOf(now.getTime() - (days - 1) * DAY_MS);
  const sinceIso = `${since}T00:00:00.000Z`;
  const dayList = Array.from({ length: days }, (_, i) => dayOf(now.getTime() - (days - 1 - i) * DAY_MS));

  const sizeKeys = Object.keys(SIZE_SQL) as (keyof typeof SIZE_SQL)[];
  const createdKeys = Object.keys(CREATED_SQL) as (keyof UsageCreated)[];
  const stmts: Stmt[] = [
    stmt(p, `SELECT id, slug, name, created_at, suspended_at, archived_at, logo_sha FROM orgs ORDER BY name COLLATE NOCASE ASC`),
    // The system persons (`github-webhook`, 0032; `trov`, 0061) are not people.
    stmt(p, `SELECT COUNT(*) AS n FROM persons WHERE handle NOT IN ('github-webhook', 'trov')`),
    stmt(p, TICKETS_SQL),
    stmt(p, EMAILS_SQL, sinceIso),
    stmt(p, `SELECT org_id, day, metric, SUM(count) AS n FROM org_usage_daily WHERE day >= ? GROUP BY org_id, day, metric`, since),
    // The summary and AI counters are the platform's own calls, not a person's requests: they are neither
    // "active people" nor an org's "last activity".
    stmt(p, `SELECT org_id, COUNT(DISTINCT lower(actor)) AS n FROM org_usage_daily WHERE day >= ? AND ${PERSON_METRIC} GROUP BY org_id`, since),
    stmt(p, `SELECT COUNT(DISTINCT lower(actor)) AS n FROM org_usage_daily WHERE day >= ? AND ${PERSON_METRIC}`, since),
    stmt(p, `SELECT org_id, MAX(last_at) AS at FROM org_usage_daily WHERE ${PERSON_METRIC} GROUP BY org_id`),
    ...sizeKeys.map((k) => stmt(p, SIZE_SQL[k])),
    ...createdKeys.map((k) => stmt(p, CREATED_SQL[k], sinceIso)),
    // AI summaries: each org's attempts this CALENDAR MONTH (what its allowance counts), and its plan.
    stmt(p, `SELECT org_id, SUM(count) AS n FROM org_usage_daily WHERE day >= ? AND metric IN ('${METRIC_SUMMARY.pr}', '${METRIC_SUMMARY.issue}') GROUP BY org_id`, monthStartDay(now)),
    stmt(p, `SELECT id AS org_id, plan, plan_overrides FROM orgs`),
    // What people did with what Trov suggested, per kind (#158). Over the suggestions CREATED in the window, by
    // the state they are in now, across every org: this is the platform's view of whether a kind is any good.
    stmt(p, `SELECT kind, state, COUNT(*) AS n FROM ai_suggestions WHERE created_at >= ? GROUP BY kind, state`, sinceIso),
    stmt(p, ONBOARDING_SQL, sinceIso, since, now.toISOString()),
  ];
  const res = await batch<Record<string, unknown>>(p, stmts);
  const rows = <T>(i: number): T[] => (res[i].results ?? []) as T[];

  const orgs = rows<{ id: string; slug: string; name: string; created_at: string; suspended_at: string | null; archived_at: string | null; logo_sha: string | null }>(0);
  const persons = Number(rows<{ n: number }>(1)[0]?.n ?? 0);
  const tickets = new Map(rows<{ org_id: string; n: number; open: number }>(2).map((r) => [r.org_id, r]));
  const emails = byOrg(rows<N>(3));
  const usage = rows<{ org_id: string; day: string; metric: string; n: number }>(4);
  const actors = byOrg(rows<N>(5));
  const totalActors = Number(rows<{ n: number }>(6)[0]?.n ?? 0);
  const lastAt = new Map(rows<{ org_id: string; at: string | null }>(7).map((r) => [r.org_id, r.at]));
  const sizes = new Map(sizeKeys.map((k, i) => [k, byOrg(rows<N>(8 + i))]));
  const created = new Map(createdKeys.map((k, i) => [k, byOrg(rows<N>(8 + sizeKeys.length + i))]));
  const tail = 8 + sizeKeys.length + createdKeys.length;
  const monthUsed = byOrg(rows<N>(tail));
  const selfHosted = selfHostedOf(p); // every org reads as Enterprise there (src/plans/state.ts `planOf`)
  const caps = new Map(rows<{ org_id: string; plan: string; plan_overrides: string }>(tail + 1)
    .map((r) => [r.org_id, resolveEntitlements(selfHosted ? SELF_HOSTED_PLAN : r.plan, storedOverrides(r.plan_overrides)).ai_summaries]));
  const kindRates = aiKindRates(rows<{ kind: string; state: string; n: number }>(tail + 2));
  const onboarding = onboardingOf(rows<OnboardingRow>(tail + 3)[0]);

  const out: OrgUsage[] = orgs.map((o) => {
    const s = zeroSizes();
    for (const k of sizeKeys) s[k] = sizes.get(k)!.get(o.id) ?? 0;
    s.tickets_total = Number(tickets.get(o.id)?.n ?? 0);
    s.tickets_open = Number(tickets.get(o.id)?.open ?? 0);
    const a = zeroActivity();
    for (const k of createdKeys) a.created[k] = created.get(k)!.get(o.id) ?? 0;
    a.emails_sent = emails.get(o.id) ?? 0;
    a.active_people = actors.get(o.id) ?? 0;
    const series = new Map<string, UsageDay>(dayList.map((day) => [day, { day, requests: 0, mcp_calls: 0 }]));
    const tools = new Map<string, number>();
    const sm = zeroSummaries();
    const ai = zeroAi();
    for (const u of usage) {
      if (u.org_id !== o.id) continue;
      const n = Number(u.n) || 0;
      const point = series.get(u.day);
      const field = SUMMARY_FIELD[u.metric];
      if (field) { sm[field] += n; continue; }
      const af = aiField(u.metric);
      if (af) { ai[af] += n; continue; }
      if (u.metric === METRIC_API_READ) a.api_reads += n;
      else if (u.metric === METRIC_API_WRITE) a.api_writes += n;
      else if (u.metric === METRIC_MCP_REQUEST) a.mcp_requests += n;
      else if (u.metric.startsWith(METRIC_MCP_TOOL_PREFIX)) {
        a.mcp_tool_calls += n;
        const tool = u.metric.slice(METRIC_MCP_TOOL_PREFIX.length);
        tools.set(tool, (tools.get(tool) ?? 0) + n);
        if (point) point.mcp_calls += n;
      }
      if (point && (u.metric === METRIC_API_READ || u.metric === METRIC_API_WRITE)) point.requests += n;
    }
    a.api_requests = a.api_reads + a.api_writes;
    a.top_tools = topTools(tools);
    return {
      slug: o.slug, name: o.name, logo_url: orgLogoSrc(o), status: o.suspended_at ? "suspended" : o.archived_at ? "archived" : "active", created_at: o.created_at,
      last_activity_at: lastAt.get(o.id) ?? null, sizes: s, activity: a, series: [...series.values()],
      summaries: { ...derived(sm), month_used: monthUsed.get(o.id) ?? 0, cap: caps.get(o.id) ?? null },
      // With no key nothing runs: the provider's figures are left out (and the field, with neither key), as
      // Platform says summaries are off (`summaries_enabled`).
      ...(byKeys(ai, opts) ? { ai: byKeys(ai, opts)! } : {}),
    };
  });
  const tAi = zeroAi();
  for (const o of out) if (o.ai) for (const k of Object.keys(tAi) as (keyof AiUsage)[]) tAi[k] += o.ai[k] ?? 0;
  const totalAi = byKeys(tAi, opts);
  const tSummaries = zeroSummaries();
  for (const o of out) for (const k of Object.keys(tSummaries) as (keyof UsageSummaries)[]) tSummaries[k] += o.summaries[k];

  // Totals: every number is the sum of the org rows, except the two that are not additive.
  const tSizes = zeroSizes();
  const tAct = zeroActivity();
  const tSeries = dayList.map((day) => ({ day, requests: 0, mcp_calls: 0 }));
  const tTools = new Map<string, number>();
  let last: string | null = null;
  for (const o of out) {
    for (const k of Object.keys(tSizes) as (keyof UsageSizes)[]) tSizes[k] += o.sizes[k];
    for (const k of createdKeys) tAct.created[k] += o.activity.created[k];
    tAct.api_reads += o.activity.api_reads;
    tAct.api_writes += o.activity.api_writes;
    tAct.mcp_requests += o.activity.mcp_requests;
    tAct.mcp_tool_calls += o.activity.mcp_tool_calls;
    tAct.emails_sent += o.activity.emails_sent;
    o.series.forEach((d, i) => { tSeries[i].requests += d.requests; tSeries[i].mcp_calls += d.mcp_calls; });
    if (o.last_activity_at && (!last || o.last_activity_at > last)) last = o.last_activity_at;
  }
  for (const u of usage) {
    if (!u.metric.startsWith(METRIC_MCP_TOOL_PREFIX)) continue;
    const tool = u.metric.slice(METRIC_MCP_TOOL_PREFIX.length);
    tTools.set(tool, (tTools.get(tool) ?? 0) + (Number(u.n) || 0));
  }
  tAct.api_requests = tAct.api_reads + tAct.api_writes;
  tAct.active_people = totalActors; // a person active in two orgs is ONE active person
  tAct.top_tools = topTools(tTools);

  return {
    summaries_enabled: opts.summariesEnabled === true, summaries: tSummaries,
    ...(totalAi ? { ai: totalAi } : {}),
    // Left out entirely when nothing was suggested in the window: the screen says so rather than drawing zeros.
    ...(kindRates.length ? { ai_kinds: kindRates } : {}),
    onboarding,
    days, since, until, generated_at: now.toISOString(),
    totals: {
      orgs: out.length, suspended_orgs: out.filter((o) => o.status === "suspended").length, persons,
      last_activity_at: last, sizes: tSizes, activity: tAct, series: tSeries,
    },
    orgs: out,
  };
}
