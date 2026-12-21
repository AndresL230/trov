import {
  REPO_RANGES, deployDots, envPartOf,
  type RepoActivity, type RepoBars, type RepoBranches, type RepoCiFailure, type RepoCodeStat, type RepoContributor,
  type RepoDashboard, type RepoDeployRow, type RepoDrift, type RepoEnv,
  type RepoHealth, type RepoLabels, type RepoPerson, type RepoPr, type RepoProductCount, type RepoProductEnv,
  type RepoProductGroup, type RepoProductTotal, type RepoRange, type RepoSection, type RepoSprint,
  type RepoStat, type RepoTodos, type RepoTone, type RepoTrend, type RepoUsageEnv, type RepoUsageMetric,
} from "@shared/repo";
import type { PersonColor } from "@shared/rows";
import {
  HOSTING_INTEGRATION_KIND, hostingMetricName, hostingRevokedReasonText, isDeployState, isHostingMetric, isHostingRevokedReason, metricsForRole,
  type DeployState, type HostingMetric, type HostingProviderId, type ProviderDeployDTO, type ProviderResources,
  type ProviderTrafficRange, type RepoProviderPart, type RepoProvidersSection,
} from "@shared/hosting";
import { hostingStatus, storedConnectionStatus } from "@shared/hosting-status-core";
import { ENV_PILL, ENV_PILL_TONE, envVerdictKey } from "@shared/env-verdict-core";
import { OPEN_STATUS_SQL } from "@shared/tickets-core";
import { type TenantContext, all, first, nowIso, ph } from "../data/sql";
import { ISSUE_GONE_ACTIONS } from "./issue-gone";
import { list_sprints } from "./sprints";
import { emptyRepoFacts, readRepoFacts } from "./repo-facts";
import {
  commitTouch, countIn, failureOf, prTouch, pushedCommits, readScope, scoped, scopedBars, scopedCi, scopedCodeStats, touchWire, type RunTouch,
} from "./repo-scope";
import { runRowsSince, runTouch } from "../repo/app-scope";
import { REPO_WIDE, type RepoFacts } from "@shared/repo-facts-core";
import type { RepoApp } from "@shared/repo-apps-core";
import { listRepoApps } from "../repo/apps-read";
import {
  approvedPrs, branchHeads, checkState, ciDailyRates, ciFailureRows, commitsByDay,
  hasCaptured, latestChecks, prStatesAsOf, pushRowsSince, recentPrRows, recordingSince, reviewRowsSince,
} from "../repo/reads";
import type { RepoEnvConfig } from "../repo/config";
import { PRODUCT_GROUPS, PRODUCT_PREFIX, type ProductFormat, compareProductKeys, parseProductMetric, productKeyInfo } from "../repo/product";
import {
  type HostingPollStateRow, type HostingReads, MIDNIGHT_TAIL, type MetricGroup, extraMetricsSince, getSnapshot, hostingReads, latestHealth, latestMetric, snapshotsByPrefix,
  metricSeries, metricsEver, metricsSince, productReadings,
} from "../repo/store";
import { familiesOf } from "@shared/usage-families-core";
import { APP_METRICS_SNAPSHOT_PREFIX, type AppMetricsDescriptor } from "../repo/poll";
import { type ExtraRow, familyReasons, projectExtras } from "./repo-extras";
import type { RepoEventRow, RepoPrRow } from "../repo/types";
// The hosting layer's READ side only: the parts list (tenant statements) and the provider registry (pure
// metadata — labels, capabilities, console links). Never src/hosting/poll.ts, which resolves credentials:
// this projection is reachable from src/mcp.ts (test/secrets.mcp.test.ts).
import { listAllParts, type PartRow } from "../hosting/parts";
import { PROVIDERS } from "../hosting/registry";
import type { HostingProvider } from "../hosting/types";
import { readRepoThemes } from "./themes";

// The Repo dashboard: a D1-ONLY read projection, in the same class as My Work —
// no live GitHub, no per-user token, nothing written. It reads what the webhook,
// the backfill and the repo cron (src/repo/cron.ts) already captured — deploys,
// checks, runs, branches, drift and environment health, from `repo_events` /
// `repo_snapshots` / `repo_metrics` — plus `events` (merged/closed PRs + issue
// snapshots), the ticket queue and the sprints. Coverage, bundle size and the
// TODO/FIXME count (Task 14) are ALSO `repo_metrics`, fed by the target repo's
// CI posting a commit status (`canopy/coverage` / `canopy/bundle-kb` /
// `canopy/todo`) that the webhook's `status` branch turns into a metric point
// (see `docs/superpowers/specs/2026-09-20-sapling-ci-metrics.md`) — never a
// live scan at render time.
//
// Everything a HOST says — every environment's parts (`org_environment_parts`,
// any provider: Cloudflare and Railway like the rest), their deploys
// (`hosting_deploys`), their last poll and covered interval
// (`hosting_poll_state`) and their hourly `hx_<metric>` points — is what the
// hosting job (src/hosting/poll.ts) stored. The environment cards, the deploy
// strips, the Usage tab's requests / error rate and the `providers` section all
// read it; nothing here reads a provider-specific series.
//
// Active users (Task 18) ride the Usage read: hourly `active_users_<range>`
// GAUGES the minute-0 tick asks Sapling's own backend for — Trov cannot compute
// them — shown only while the latest reading is current.
//
// Product metrics (contract v2) are the same poll's OTHER half: whatever
// `counts` / `totals` Sapling reports, stored generically as `sap_c_*` /
// `sap_t_*` gauges and read back in ONE more statement (`productReadings`) —
// their names are dynamic, so they cannot ride `metricsSince`'s named groups.
//
// Every SECTION now has a capture path, so the `UNCAPTURED` object that used to
// list the ones without is gone with its last entry. A section — or
// one metric inside the usage section, e.g. `users: null` while Sapling's
// endpoint is not built — whose capture has not landed yet is still
// `not_connected`, never guessed.

const DAY = 86_400_000;
const PR_LIMIT = 8;
/** Under one app, the PR list picks its 8 from this many most recently touched PRs (90 days). */
const SCOPED_PR_CANDIDATES = 100;
const ACTIVITY_LIMIT = 20;
const CONTRIBUTOR_LIMIT = 8;
const LABEL_LIMIT = 6;
const CI_FAILURE_LIMIT = 5;
const BAR_DAYS = 14; // = the two-week PR window below
const RECENT_PR_DAYS = 90; // recentPrRows' bound — a PR untouched this long need not be "recent"
/** A health row older than this means the cron (src/repo/cron.ts, every 10
 *  minutes) has stopped — never trust a stale "up"/"down" as current: treat it
 *  as absent, both for display and for the environment pill. */
const HEALTH_STALE_MS = 30 * 60_000;

/** Event time: the payload's own clock, else when Trov recorded it. */
const AT = `COALESCE(occurred_at, recorded_at)`;

const ok = <T>(data: T): RepoSection<T> => ({ status: "ok", data });
const EMPTY = { status: "empty" } as const;
const NOT_CONNECTED = { status: "not_connected" } as const;

export function emptyRepoDashboard(repo: string, degraded: boolean): RepoDashboard {
  return {
    repo, generatedAt: nowIso(), degraded, facts: emptyRepoFacts(repo),
    usage: NOT_CONNECTED, providers: NOT_CONNECTED, product: NOT_CONNECTED,
    environments: NOT_CONNECTED, deploys: NOT_CONNECTED, ciFailures: NOT_CONNECTED, drift: NOT_CONNECTED,
    branches: NOT_CONNECTED, health: NOT_CONNECTED, coverage: NOT_CONNECTED, bundle: NOT_CONNECTED, todos: NOT_CONNECTED,
    stats: EMPTY, codeStats: EMPTY, bars: EMPTY, prs: EMPTY, activity: EMPTY,
    sprint: EMPTY, contributors: EMPTY, labels: EMPTY,
  };
}

/** A hosting figure is shown as CURRENT, so it must be: the hosting poll
 *  (src/hosting/poll.ts) is hourly and stores complete hours only, so a healthy
 *  poller's newest point is 1–2 hours old. Past 3 hours the poll has stopped —
 *  the cell reads "—" rather than pass an old gauge off as now.
 *  The ONE staleness rule for an hourly gauge: active users (Task 18) reuse it
 *  — that poll stamps the current hour, so a healthy reading is under ~1h10m
 *  old and 3 hours forgives two missed ticks, no more. */
const HOSTING_STALE_MS = 3 * 3_600_000;

/** What the projection needs of an environment — the configuration's keys, labels, branch and public URLs.
 *  Nothing host-specific: an environment's hosts are its parts. */
export type RepoDashboardEnv = Pick<RepoEnvConfig, "key" | "label" | "note" | "branch" | "frontendUrl" | "apiUrl" | "healthPath">;

const PR_STATES = ["draft", "review", "approved", "merged", "closed"] as const;
const isKnownPrState = (s: string | null): s is RepoPr["state"] => (PR_STATES as readonly string[]).includes(s ?? "");

const REVIEW_TEXT: Record<string, string> = {
  approved: "approved", changes_requested: "requested changes on",
  commented: "commented on", dismissed: "dismissed a review on",
};

// ── people ───────────────────────────────────────────────────────────────────
type PersonMap = Map<string, RepoPerson>;

/** Every GitHub login this org attributes → its person, in ONE query (logins are case-insensitive):
 *  a member's own sign-in identity, then the org's attribution map (`org_login_map`), which wins. Both arms
 *  name MEMBERS only (`resolvePersonForLogin`'s rule): a mapped person who has since left the org reads as an
 *  unmapped login — the map row stays, so they are named again if they rejoin. */
async function personsByLogin(ctx: TenantContext): Promise<PersonMap> {
  const rows = await all<{ subject: string; handle: string; name: string | null; color: PersonColor }>(
    ctx,
    `SELECT i.subject, p.handle, p.name, p.color FROM identities i
       JOIN persons p ON p.handle = i.person
       JOIN memberships m ON m.user_id = p.handle AND m.org_id = ?
      WHERE i.provider = 'github'
      UNION ALL
     SELECT l.github_login AS subject, p.handle, p.name, p.color FROM org_login_map l
       JOIN persons p ON p.handle = l.person
       JOIN memberships m ON m.user_id = p.handle AND m.org_id = ?
      WHERE l.org_id = ?`,
    ctx.orgId, ctx.orgId, ctx.orgId
  );
  const out: PersonMap = new Map();
  for (const r of rows) out.set(r.subject.toLowerCase(), { login: r.subject, handle: r.handle, name: r.name, color: r.color });
  return out;
}
const personOf = (people: PersonMap, login: string): RepoPerson =>
  people.get(login.toLowerCase()) ?? { login, handle: null, name: null, color: null };

// ── issues: the latest snapshot per issue, as of a moment ────────────────────
interface OpenIssue { number: number; labels: string[] }

/** The issues whose LATEST captured snapshot at `asOf` says `open` (and is not a
 *  deleted / transferred delivery, whose snapshot still says open). Reads the
 *  state/labels with json_extract so the (large) issue bodies never leave D1. */
async function openIssuesAsOf(ctx: TenantContext, asOf: string): Promise<OpenIssue[]> {
  const rows = await all<{ ref_number: number; state: string | null; labels: string | null }>(
    ctx,
    `SELECT ref_number, state, labels FROM (
       SELECT ref_number,
              json_extract(raw, '$.issue.state')  AS state,
              json_extract(raw, '$.issue.labels') AS labels,
              json_extract(raw, '$.action')       AS action,
              ROW_NUMBER() OVER (PARTITION BY ref_number ORDER BY ${AT} DESC, id DESC) AS rn
         FROM events WHERE org_id = ? AND event_type = 'issue' AND ${AT} <= ?
     ) WHERE rn = 1 AND state = 'open' AND (action IS NULL OR action NOT IN (${ph(ISSUE_GONE_ACTIONS.length)}))`,
    ctx.orgId, asOf, ...ISSUE_GONE_ACTIONS
  );
  return rows.map((r) => ({ number: r.ref_number, labels: parseLabels(r.labels) }));
}

function parseLabels(json: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}
const isBug = (i: OpenIssue): boolean => i.labels.some((l) => l.toLowerCase() === "bug");

// ── tickets ──────────────────────────────────────────────────────────────────
/** Open tickets now, and the NET change over the window: filed − resolved + re-opened.
 *  NATIVE tickets only: the tile sits beside the open-ISSUE tiles, and a ticket
 *  mirrored from an issue (0032) is already counted there. */
async function ticketCounts(ctx: TenantContext, since: string): Promise<{ open: number; delta: number }> {
  const open = await first<{ n: number }>(ctx, `SELECT COUNT(*) AS n FROM tickets WHERE org_id = ? AND status IN ${OPEN_STATUS_SQL} AND source = 'canopy'`, ctx.orgId);
  const filed = await first<{ n: number }>(ctx, `SELECT COUNT(*) AS n FROM tickets WHERE org_id = ? AND created_at > ? AND source = 'canopy'`, ctx.orgId, since);
  const moves = await first<{ resolved: number | null; reopened: number | null }>(
    ctx,
    `SELECT SUM(CASE WHEN e.to_status IN ('done','declined') AND (e.from_status IS NULL OR e.from_status NOT IN ('done','declined')) THEN 1 ELSE 0 END) AS resolved,
            SUM(CASE WHEN e.from_status IN ('done','declined') AND e.to_status NOT IN ('done','declined') THEN 1 ELSE 0 END) AS reopened
       FROM ticket_events e JOIN tickets t ON t.id = e.ticket_id AND t.org_id = ? AND t.source = 'canopy'
      WHERE e.org_id = ? AND e.created_at > ?`,
    ctx.orgId, ctx.orgId, since
  );
  return { open: open?.n ?? 0, delta: (filed?.n ?? 0) - (moves?.resolved ?? 0) + (moves?.reopened ?? 0) };
}

// ── PR + issue event reads ───────────────────────────────────────────────────
interface PrRow { event_type: string; ref_number: number; subject_login: string; at: string; title: string | null; url: string | null; base: string | null }
interface IssueRow { ref_number: number; subject_login: string; at: string; action: string | null; title: string | null; url: string | null; author: string | null }

const PR_COLS = `event_type, ref_number, subject_login, ${AT} AS at,
  json_extract(raw, '$.pr.title') AS title, json_extract(raw, '$.pr.html_url') AS url,
  json_extract(raw, '$.pr.base.ref') AS base`;

const prOf = (people: PersonMap, r: PrRow): RepoPr => ({
  number: r.ref_number,
  title: r.title ?? `PR #${r.ref_number}`,
  url: r.url ?? "",
  author: personOf(people, r.subject_login),
  branch: r.base ? `→ ${r.base}` : null,
  state: r.event_type === "pr_merged" ? "merged" : "closed",
  checks: null, // the `events` fallback carries no head sha to look checks up by
  at: r.at,
});

/** A lower delta is good for a backlog count; a rising bug count is a warning. */
const backlogTone = (delta: number, warnOnRise: boolean): RepoTone =>
  delta < 0 ? "good" : delta > 0 && warnOnRise ? "warn" : "neutral";

// ── coverage / bundle / TODO metrics (Task 14) ───────────────────────────────
const SEVEN_DAYS = 7 * DAY;

/** A delta claims a trend only once the window holds ≥2 points whose first and
 *  last are ≥7 days apart — a single reading (or two readings a day apart)
 *  cannot support "over 30 days". `points` is ascending by `at` (metricSeries'
 *  own order), so `[0]`/`[length-1]` ARE the window's first and last. */
function windowDelta(points: { at: string; value: number }[]): number | null {
  if (points.length < 2) return null;
  const first = Date.parse(points[0].at);
  const last = Date.parse(points[points.length - 1].at);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last - first < SEVEN_DAYS) return null;
  return points[points.length - 1].value - points[0].value;
}

const fixed = (n: number, d: number): string => (Math.round(n * 10 ** d) / 10 ** d).toString();
const signed = (n: number, d: number, unit = ""): string => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fixed(Math.abs(n), d)}${unit}`;

// ── usage (Task 16) ──────────────────────────────────────────────────────────
const HOUR = 3_600_000;
/** What the `metricsEver` existence check asks about for the Usage section: the web parts' hourly counts
 *  (`hx_requests` / `hx_errors`, any provider) and the `active_users_<range>` gauges `pollMetricsEndpoint`
 *  writes (src/repo/poll.ts) — one metric PER RANGE, because a 7-day distinct count is not derivable from
 *  24-hour ones. Every series is READ by `usageReadGroups`, each over its own bound. */
const USAGE_METRICS = [hostingMetricName("requests"), hostingMetricName("errors"), "active_users_24h", "active_users_7d", "active_users_30d"];
/** A range is its last N COMPLETE hours, cut into equal buckets that END at the
 *  last complete hour — so every bucket of a range covers the same span, and
 *  the newest one is never a half-finished UTC day drawn as a drop. */
const USAGE_RANGES: Record<RepoRange, { hours: number; step: number }> = {
  "24h": { hours: 24, step: HOUR }, "7d": { hours: 168, step: DAY }, "30d": { hours: 720, step: DAY },
};

/** The ONE Usage read's groups — each series bounded by what the projection
 *  below actually consumes, not by the widest range: the web parts' series need
 *  all 30 days (every range is sliced from them, and "capture predates the
 *  range" is read off their first point), each `active_users_<range>` gauge
 *  only its own trailing range, and the service gauges only the last 24 hours.
 *  Every row this leaves out is one the projection already filtered away. */
function usageReadGroups(usageEnd: number, now: number): MetricGroup[] {
  const since = (ms: number) => new Date(ms).toISOString();
  const rangeStart = (range: RepoRange) => since(usageEnd - USAGE_RANGES[range].hours * HOUR);
  return [
    // The web parts' series (`hx_requests` / `hx_errors` / `hx_bandwidth_bytes` / `hx_latency_p95_ms`) are
    // sliced into the three ranges, so they take the widest bound.
    { metrics: ["active_users_30d", ...HX_WEB], since: rangeStart("30d") },
    { metrics: ["active_users_7d"], since: rangeStart("7d") },
    { metrics: ["active_users_24h"], since: rangeStart("24h") },
    // The service gauges (`hx_cpu` / `hx_mem_mb`) over 24 hours: a figure is shown only while ≤
    // `HOSTING_STALE_MS` old, but the providers section draws each service part's last 24 hourly readings
    // (`ProviderResources.trend`). 24 rows per series per part.
    { metrics: HX_SERVICE, since: since(now - DAY) },
  ];
}

/** 1_234 → "1.2K", 2_500_000 → "2.50M", 2_500_000_000 → "2.50B". (999_950 up
 *  rounds to "1000.0K", so it is already an M — and likewise at each tier above.) */
function compact(n: number): string {
  if (n >= 999_995_000_000) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 999_995_000) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 999_950) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

interface UsagePoint { t: number; value: number }

/** An hourly gauge's trend, THINNED for the wider ranges — 720 hourly readings
 *  in a 100-unit sparkline is sub-pixel detail and ~8 KB of `points` text per
 *  line. Thinned, never truncated: a "30d" line that showed only its newest
 *  5 days would be mislabelled. 30d keeps the LAST reading of each UTC day
 *  (≤ 31 points); 7d the last of each 6-hour block, the blocks ENDING with the
 *  current hour (≤ 28); 24h stays hourly. `pts` is ascending, so a later
 *  reading overwrites an earlier one under the same key while the Map keeps the
 *  keys in first-seen — chronological — order. A block with no reading has no
 *  key: still never zero-filled, never summed. */
function thinGauge(pts: UsagePoint[], range: RepoRange, now: number): number[] {
  if (range === "24h") return pts.map((p) => p.value);
  const endHour = Math.floor(now / HOUR) * HOUR;
  const key = range === "30d" ? (t: number) => Math.floor(t / DAY) : (t: number) => Math.floor((endHour - t) / (6 * HOUR));
  const last = new Map<number, number>();
  for (const p of pts) last.set(key(p.t), p.value);
  return [...last.values()];
}

/** Where a DENSE series of one range may be drawn — `[drawFrom, fillToExcl)`, both hour-aligned — or null
 *  when nothing in the range is known. THE "never guess" rule for an hourly COUNT whose quiet hours have
 *  no row (the hosting providers' `hx_*` sums), stated once for the Usage compare and the providers section:
 *   - The fill starts at the first captured point in the range, or at the range's start when capture
 *     PREDATES it (a point before the range). Before capture began the value is unknown, not zero.
 *   - …unless that would cross a HOLE: an hour between there and the covered interval's `from` that holds
 *     no real point is one no poll ever looked at (an outage longer than the poll's window), so the series
 *     starts at `from` instead — the contiguous covered stretch only.
 *   - It ends at `max(covered to, the last real point + 1h)`, clamped to the last complete hour: "no row"
 *     means zero only for an hour a poll looked at, and a real point is always drawn.
 *  `coverageIsEvidence`: the provider's contract says an hour INSIDE its covered interval with no point is a
 *  true zero (src/hosting/types.ts), so coverage reaching into the range is itself something known — a
 *  freshly connected, quiet part reads "0", not unknown. It is `false` for a metric the provider does not
 *  read (its capabilities, minus what its last poll called unavailable): coverage then proves nothing about
 *  that metric. `pts` is ascending, complete hours only (`< endExcl`). PURE. */
function knownStretch(
  pts: UsagePoint[], range: RepoRange, endExcl: number, covered: { from: number; to: number } | null, coverageIsEvidence: boolean,
): { drawFrom: number; fillToExcl: number } | null {
  const start = endExcl - USAGE_RANGES[range].hours * HOUR;
  // The covered interval, snapped INWARD to whole hours; its end is clamped to
  // the last complete hour. −∞ / −∞ = no marker at all.
  const coveredFrom = covered ? Math.ceil(covered.from / HOUR) * HOUR : -Infinity;
  const polledExcl = covered ? Math.min(endExcl, Math.floor(covered.to / HOUR) * HOUR) : -Infinity;
  const inRange = pts.filter((p) => p.t >= start);
  const covStart = Math.max(start, coveredFrom);
  const coverageInRange = coverageIsEvidence && polledExcl > covStart;
  // `pts` is ascending: its first point predating the range means capture was
  // already running when the range began.
  const predates = (pts.length > 0 && pts[0].t < start) || (coverageInRange && coveredFrom < start);
  const firstSeen = Math.min(inRange.length ? inRange[0].t : Infinity, coverageInRange ? covStart : Infinity);
  const fillFrom = predates ? start : Number.isFinite(firstSeen) ? firstSeen : null;
  const fillToExcl = Math.max(polledExcl, inRange.length ? inRange[inRange.length - 1].t + HOUR : -Infinity);
  if (fillFrom === null || fillToExcl <= fillFrom) return null;
  // A HOLE: an hour between where the fill would begin and where the
  // covered interval begins that holds no real point — nothing ever looked
  // at it, so it may not be drawn as 0, and a dense array cannot draw
  // "unknown". The series then starts at the covered interval instead.
  // (Real points running right up to `coveredFrom` are no hole: a stored
  // point IS an hour a poll looked at.)
  const seenHours = new Set(inRange.map((p) => Math.floor(p.t / HOUR) * HOUR));
  let hole = false;
  for (let h = fillFrom; h < Math.min(coveredFrom, fillToExcl) && !hole; h += HOUR) hole = !seenHours.has(h);
  return { drawFrom: hole ? coveredFrom : fillFrom, fillToExcl };
}

/** `pts` (complete hours, inside the range) summed into the range's equal buckets, sliced to the stretch
 *  `knownStretch` allowed. `firstIdx` is the first bucket's index from the range start — its instant is
 *  `start + firstIdx × step`. PURE. */
function denseBuckets(
  pts: UsagePoint[], range: RepoRange, endExcl: number, stretch: { drawFrom: number; fillToExcl: number },
): { firstIdx: number; values: number[] } {
  const { hours, step } = USAGE_RANGES[range];
  const start = endExcl - hours * HOUR;
  const idx = (t: number) => Math.floor((t - start) / step);
  // The first bucket drawn is the first WHOLE one: when capture (or the
  // covered interval) begins mid-bucket, that bucket holds only part of its
  // span and would read as a dip beside full ones. `ceil` is the mirror of
  // the rule at the other end ("never a half-finished day drawn as a
  // drop"); hourly buckets are always whole. Totals are untouched.
  const firstIdx = Math.ceil((stretch.drawFrom - start) / step);
  const out = new Array<number>((hours * HOUR) / step).fill(0);
  for (const p of pts) if (p.t >= start && p.t < endExcl) out[idx(p.t)] += p.value;
  // The last bucket drawn is the one holding the last KNOWN hour.
  return { firstIdx, values: out.slice(firstIdx, idx(stretch.fillToExcl - HOUR) + 1) };
}

/**
 * The Usage tab's per-environment compare, derived IN MEMORY from the one Usage read (`rows`, ascending by
 * `at`). `endExcl` is the start of the current hour: only complete hours count, whatever the table holds.
 *
 * REQUESTS / ERROR RATE are the environment's WEB parts (`infos`, any provider) summed: their `hx_requests`
 * / `hx_errors` points, each part's covered interval from its last poll (`hosting_poll_state`). Never guess —
 * a provider returns NO row for a quiet hour, so a missing hour is drawn as 0 only where `knownStretch`
 * allows it for EVERY part summed:
 *  - A part counts in a range only when something about it is known there (`knownStretch` non-null: a real
 *    point, or covered hours of a metric its provider reads). A part with nothing known in the range is left
 *    out of the sum — it says nothing, it is not a zero. With no part known: `requests: null`.
 *  - The trend is drawn over the INTERSECTION of the counted parts' known stretches (the latest start, the
 *    earliest end): a bucket is a sum only where every summed part is known. Its first bucket is the first
 *    WHOLE one (`denseBuckets`). An empty intersection draws no trend; the total still stands.
 *  - Totals are sums of real points only; the stretches change which zero buckets may be drawn, never a
 *    number. `requests` is "0" for a range a covered, quiet part makes known.
 *  - `errorRate` needs a real request point in the range AND known errors for every counted part (its
 *    provider reads errors, or it has an error point): points summing to 0 requests read a true "0.00%";
 *    with NO request point, 0 of 0 is not a rate → null.
 *  - `seen.requests`: whether any of the environment's web parts has a request point anywhere in the
 *    30-day read — what lets the screen tell "connected, nothing recent" from "not connected".
 *
 * ACTIVE USERS are a different kind of series — an hourly GAUGE Sapling
 * computes at request time ("distinct users in the trailing 24h, as of now"),
 * one metric per range — so none of the above applies to them:
 *  - `users.value` for range R is the LATEST `active_users_R` reading, NEVER a
 *    sum of readings, and only while it is CURRENT: at most `HOSTING_STALE_MS`
 *    older than `now` (and not stamped ahead of it), else `users: null` — an
 *    old gauge is not passed off as now. With `seen.users` false that renders
 *    "not connected" under Active users; once a reading HAS landed, a stale one
 *    renders "no recent reading" instead.
 *  - `users.trend` is the readings inside the trailing range, oldest first
 *    (thinned for 7d / 30d — see `thinGauge`), and is NEVER zero-filled: a
 *    missing hour is a poll that did not land — unknown, not zero users.
 */
function projectUsage(
  rows: MetricRow[], envs: RepoDashboardEnv[], infos: PartInfo[], endExcl: number, now: number,
): { usage: Record<RepoRange, RepoUsageEnv[]>; anyUsage: boolean } {
  const usage = {} as Record<RepoRange, RepoUsageEnv[]>;
  for (const range of REPO_RANGES) usage[range] = [];
  let anyUsage = false;

  for (const cfg of envs) {
    const series = (metric: string, part: string): UsagePoint[] =>
      rows.filter((r) => r.metric === metric && r.env === cfg.key && r.part === part)
        .map((r) => ({ t: Date.parse(r.at), value: r.value })).filter((p) => Number.isFinite(p.t));
    const complete = (pts: UsagePoint[]) => pts.filter((p) => p.t < endExcl);
    const sources = infos.filter((i) => i.part.env === cfg.key && i.part.role === "web").map((i) => ({
      reqEvery: series(hx("requests"), i.part.key), err: complete(series(hx("errors"), i.part.key)),
      covered: i.covered, readsRequests: i.reads("requests"), readsErrors: i.reads("errors"),
    }));
    // KNOWN LIMIT: `seen` looks back the read's 30 days only. A source silent for longer reads "not
    // connected" per metric again, while the section-level `metricsEver` check (any age) still says `empty`.
    // A healthy Sapling poll writes all three `active_users_*` together, so any of them is evidence.
    const seen = {
      requests: sources.some((s) => s.reqEvery.length > 0),
      users: rows.some((r) => r.env === cfg.key && r.part === "" && r.metric.startsWith("active_users_")),
    };

    for (const range of REPO_RANGES) {
      const { hours } = USAGE_RANGES[range];
      const start = endExcl - hours * HOUR;
      const inRange = (pts: UsagePoint[]) => pts.filter((p) => p.t >= start && p.t < endExcl);
      // The gauge's window trails `now`, not the last complete hour: its
      // newest reading is stamped with the CURRENT hour (`endExcl` itself).
      const usr = series(`active_users_${range}`, "").filter((p) => p.t <= now && p.t > now - hours * HOUR);

      let requests: RepoUsageMetric | null = null;
      let errorRate: RepoUsageMetric | null = null;
      const known = sources.flatMap((s) => {
        const stretch = knownStretch(complete(s.reqEvery), range, endExcl, s.covered, s.readsRequests);
        return stretch ? [{ s, stretch }] : [];
      });
      if (known.length) {
        const req = known.flatMap((k) => inRange(complete(k.s.reqEvery)));
        const err = known.flatMap((k) => inRange(k.s.err));
        const stretch = {
          drawFrom: Math.max(...known.map((k) => k.stretch.drawFrom)),
          fillToExcl: Math.min(...known.map((k) => k.stretch.fillToExcl)),
        };
        const drawable = stretch.fillToExcl > stretch.drawFrom;
        const reqBuckets = drawable ? denseBuckets(req, range, endExcl, stretch).values : [];
        const errBuckets = drawable ? denseBuckets(err, range, endExcl, stretch).values : [];
        const total = req.reduce((n, p) => n + p.value, 0);
        const errors = err.reduce((n, p) => n + p.value, 0);
        requests = { value: compact(total), trend: reqBuckets, tone: "neutral" };
        const errorsKnown = known.every((k) => k.s.readsErrors || inRange(k.s.err).length > 0);
        if (req.length && errorsKnown) {
          const rate = total ? (errors / total) * 100 : 0;
          errorRate = {
            value: `${rate.toFixed(2)}%`, tone: rate >= 1 ? "warn" : "good",
            trend: errBuckets.map((e, i) => (reqBuckets[i] ? (e / reqBuckets[i]) * 100 : 0)),
          };
        }
      }
      const latestUsers = usr.length ? usr[usr.length - 1] : null; // `rows` is ascending by `at`
      const users: RepoUsageMetric | null = latestUsers && now - latestUsers.t <= HOSTING_STALE_MS
        ? { value: compact(latestUsers.value), trend: thinGauge(usr, range, now), tone: "neutral" }
        : null;
      if (requests || users) anyUsage = true;
      usage[range].push({ name: cfg.label, host: cfg.frontendUrl.replace(/^https?:\/\//, "").replace(/\/$/, ""), requests, errorRate, users, seen });
    }
  }
  return { usage, anyUsage };
}

// ── product metrics (Sapling contract v2) ────────────────────────────────────
/** The trend's reach: the 00:00 UTC readings of the last 30 days. */
const PRODUCT_TREND_DAYS = 30;

/** Integer cents as dollars — "$118.30"; from $10K up the cents are noise (and
 *  the screen's value cell is narrow): "$12.3K". */
const productValue = (v: number, format: ProductFormat): string =>
  format !== "cents" ? compact(v)
  : v >= 1_000_000 ? `$${compact(v / 100)}`
  : (v / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * The product section, derived IN MEMORY from `productReadings` (`rows`,
 * ascending by `at`): per configured environment — every one, in config order;
 * one that reported nothing has no groups — the `counts` keys grouped and
 * ordered by the registry (src/repo/product.ts; an unknown key → "Other",
 * labelled from the key) and the `totals` keys on their own.
 *
 * Never guess:
 *  - a figure is the LATEST reading of its own metric (`sap_c_<key>_<range>` /
 *    `sap_t_<key>`), shown only while CURRENT — at most `HOSTING_STALE_MS` (the
 *    one staleness rule of an hourly gauge) older than `now`, and not stamped
 *    ahead of it — else `null`, which the screen reads as "no recent reading".
 *    The key stays listed: it HAS been reported. A key with no row in the read
 *    (never reported, or silent past the 30-day trend) is simply absent.
 *  - the trend is the readings stamped exactly 00:00 UTC — the `24h` window for
 *    a count, i.e. the daily totals — oldest first, never zero-filled: a missed
 *    midnight is a poll that did not land, not a day on which nothing happened.
 *    One trend per key, the same whatever the range.
 * `anyProduct` = some figure is current somewhere (the caller's `ok`).
 */
function projectProduct(
  rows: { metric: string; env: string; at: string; value: number }[], envs: RepoDashboardEnv[], now: number,
  /** Contract v3: what each environment's last body DESCRIBED (`app_metrics:<env>` snapshots, src/repo/poll.ts). */
  descriptors: ReadonlyMap<string, AppMetricsDescriptor> = new Map(),
): { product: RepoProductEnv[]; anyProduct: boolean } {
  interface Reading { t: number; value: number }
  interface Series { latest: Partial<Record<RepoRange | "total", Reading>>; trend: number[] }
  const trendFrom = now - PRODUCT_TREND_DAYS * DAY;
  let anyProduct = false;
  const current = (r: Reading | undefined): number | null => (r && now - r.t <= HOSTING_STALE_MS ? r.value : null);

  const product = envs.map((cfg): RepoProductEnv => {
    const counts = new Map<string, Series>();
    const totals = new Map<string, Series>();
    for (const r of rows) {
      if (r.env !== cfg.key) continue;
      const name = parseProductMetric(r.metric);
      const t = Date.parse(r.at);
      // `t <= now`: a point stamped ahead of the clock is not a reading of now.
      if (!name || !Number.isFinite(t) || t > now) continue;
      const bucket = name.kind === "count" ? counts : totals;
      let series = bucket.get(name.key);
      if (!series) bucket.set(name.key, (series = { latest: {}, trend: [] }));
      series.latest[name.kind === "count" ? name.range : "total"] = { t, value: r.value }; // ascending: the last one wins
      if ((name.kind === "total" || name.range === "24h") && t >= trendFrom && r.at.endsWith(MIDNIGHT_TAIL)) series.trend.push(r.value);
    }

    // Contract v3 first: the groups the body described, in its order, each drawn by its own shape. A key it named
    // with no row in the read is absent (never reported, or silent past the trend); one with a row but no current
    // reading is listed with null figures ("no recent reading"). Every key a v3 group named leaves the v2 grouping.
    const desc = descriptors.get(cfg.key);
    const v3 = desc && desc.version === 3 ? desc : null;
    const named = new Set<string>();
    const v3Groups: RepoProductGroup[] = (v3?.groups ?? []).flatMap((g): RepoProductGroup[] => {
      const metrics = g.metrics.flatMap((m): RepoProductCount[] => {
        named.add(m.key);
        const series = g.window === "now" ? totals.get(m.key) : counts.get(m.key);
        if (!series) return [];
        const values = {} as Record<RepoRange, string | null>;
        const raw = {} as Record<RepoRange, number | null>;
        for (const range of REPO_RANGES) {
          raw[range] = current(g.window === "now" ? series.latest.total : series.latest[range]);
          values[range] = raw[range] === null ? null : productValue(raw[range], m.format);
          if (raw[range] !== null) anyProduct = true;
        }
        return [{ key: m.key, label: m.label, values, raw, trend: series.trend, ...(m.tone ? { tone: m.tone } : {}) }];
      });
      return metrics.length ? [{ id: g.id, title: g.label, metrics, shape: g.shape, ...(g.window === "now" ? { now: true } : {}), ...(g.note ? { note: g.note } : {}) }] : [];
    });

    const byGroup = new Map<string, RepoProductCount[]>();
    for (const key of [...counts.keys()].filter((k) => !named.has(k)).sort(compareProductKeys)) {
      const series = counts.get(key)!;
      const info = productKeyInfo(key);
      const values = {} as Record<RepoRange, string | null>;
      const raw = {} as Record<RepoRange, number | null>;
      for (const range of REPO_RANGES) {
        raw[range] = current(series.latest[range]);
        values[range] = raw[range] === null ? null : productValue(raw[range], info.format);
        if (raw[range] !== null) anyProduct = true;
      }
      const list = byGroup.get(info.group) ?? [];
      list.push({ key, label: info.label, values, raw, trend: series.trend, ...(info.note ? { note: info.note } : {}) });
      byGroup.set(info.group, list);
    }
    const groups: RepoProductGroup[] = [...v3Groups, ...PRODUCT_GROUPS.flatMap(([id, title]) => {
      const metrics = byGroup.get(id);
      return metrics ? [{ id, title, metrics }] : [];
    })];
    const totalRows: RepoProductTotal[] = [...totals.keys()].filter((k) => !named.has(k)).sort(compareProductKeys).map((key) => {
      const series = totals.get(key)!;
      const info = productKeyInfo(key);
      const raw = current(series.latest.total);
      if (raw !== null) anyProduct = true;
      return { key, label: info.label, value: raw === null ? null : productValue(raw, info.format), raw, trend: series.trend, ...(info.note ? { note: info.note } : {}) };
    });
    return { name: cfg.label, groups, totals: totalRows, ...(v3 ? { version: 3 as const, part: v3.part, label: v3.label } : {}) };
  });
  return { product, anyProduct };
}

// ── hosting providers: the provider-neutral section (#97) ────────────────────
/** The registry, or (tests) a map holding a fake. Spelled here rather than imported from
 *  src/hosting/poll.ts — that module resolves credentials and must stay unreachable from src/mcp.ts. */
type ProviderMap = Readonly<Partial<Record<HostingProviderId, HostingProvider>>>;
type MetricRow = { metric: string; env: string; part: string; at: string; value: number };

const hx = hostingMetricName;
/** The providers' WEB series this section reads — over the 30-day Usage bound. (`latency_p50_ms` is stored
 *  but no DTO field shows it yet, so it is not read.) */
const HX_WEB = [hx("requests"), hx("errors"), hx("bandwidth_bytes"), hx("latency_p95_ms")];
/** The providers' SERVICE gauges — over 24 hours (see `usageReadGroups`). */
const HX_SERVICE = [hx("cpu"), hx("mem_mb")];
/** Deploys: the newest `PROVIDER_DEPLOY_LIMIT` of each part, created in the last `PROVIDER_DEPLOY_DAYS`. */
const PROVIDER_DEPLOY_DAYS = 90;
const PROVIDER_DEPLOY_LIMIT = 10;
/** A web part's 24-hour error rate at or above these tones it — the Usage tab's own 1% warn, and 5% bad. */
const ERROR_RATE_WARN = 1;
const ERROR_RATE_BAD = 5;
/** One part with everything the projection derives from `hostingReads` for it — built ONCE per render and
 *  read by the environment cards, the deploy strips, the Usage compare and the providers section alike. */
interface PartInfo {
  part: PartRow;
  provider: HostingProvider | undefined;
  /** Its last poll — only when that poll names the part's CURRENT provider (a re-pointed part's old host's
   *  state is not this host's). */
  state: HostingPollStateRow | undefined;
  unavailable: { metric: HostingMetric; reason: string }[];
  /** Does the provider read metric `m` for this part: its capabilities, minus what the last poll called
   *  unavailable? A metric it does not read is never zero-filled. */
  reads: (m: HostingMetric) => boolean;
  /** The covered interval of its polls, as instants, or null. */
  covered: { from: number; to: number } | null;
  /** Newest first, ≤ `PROVIDER_DEPLOY_LIMIT`, the last `PROVIDER_DEPLOY_DAYS` — its CURRENT provider's only. */
  deploys: ProviderDeployDTO[];
}

function partInfos(parts: PartRow[], reads: HostingReads, providers: ProviderMap): PartInfo[] {
  return parts.map((part) => {
    const provider = providers[part.provider];
    const state = reads.states.find((st) => st.env === part.env && st.part === part.key && st.provider === part.provider);
    const unavailable = state ? parseUnavailable(state.unavailable) : [];
    const capabilities = new Set(provider?.capabilities.metrics ?? []);
    const deploys = reads.deploys.filter((d) => d.env === part.env && d.part === part.key && d.provider === part.provider && isDeployState(d.state))
      .slice(0, PROVIDER_DEPLOY_LIMIT)
      .map((d): ProviderDeployDTO => ({
        id: d.id, state: d.state as DeployState, target: d.target === "production" || d.target === "preview" ? d.target : null,
        sha: d.sha, branch: d.branch, message: d.message, by: d.by, at: d.at, ready_at: d.ready_at, url: d.url, inspect_url: d.inspect_url,
      }));
    return {
      part, provider, state, unavailable, deploys,
      reads: (m) => capabilities.has(m) && !unavailable.some((u) => u.metric === m),
      covered: state ? coveredOf(state.covered_from, state.covered_to) : null,
    };
  });
}

/** Two decimals — a percentage, a vCPU figure. */
const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * A WEB part's traffic, per range, from its hourly series (complete hours only, ascending). The three
 * ranges are the Usage tab's (`USAGE_RANGES`: the last 24 / 168 / 720 complete hours, 1-hour / 1-day
 * buckets ending at the last complete hour), and a missing hour is zero only where `knownStretch` says it
 * may be — inside the covered interval, never across a hole:
 *   requests        the sum of real points in the range, when the range holds anything KNOWN (a point, or
 *                   — `coverageIsEvidence` — covered hours of a metric the provider reads); else null.
 *   errors          the same sum over the error points, known exactly when requests are (and the provider
 *                   reads errors) or when an error point exists; else null.
 *   error_rate      errors ÷ requests × 100, two decimals — only with a REAL request point in the range
 *                   (0 of 0 is not a rate) and known errors; else null.
 *   latency_p95_ms  the LATEST point in the range — a gauge: the p95 of the newest complete hour is the
 *                   current figure, where a max would pin the range to its worst hour. Never zero-filled.
 *   bandwidth_bytes a sum, known like requests (its own points, or covered hours it is read for).
 *   trend           dense `{ at, requests, errors }` buckets over `knownStretch`'s stretch, oldest first;
 *                   `[]` when nothing is known or only one partial bucket is. Its `errors` mean something
 *                   only when the range's `errors` is non-null.
 * `reads(m)`: does the provider read metric `m` for this part (its capabilities, minus `unavailable`)? A
 * metric it does not read is never zero-filled — it is unknown, whatever the coverage says.
 */
function trafficOf(
  s: { req: UsagePoint[]; err: UsagePoint[]; bw: UsagePoint[]; lat: UsagePoint[] }, covered: { from: number; to: number } | null,
  reads: (m: HostingMetric) => boolean, coverageIsEvidence: boolean, endExcl: number,
): Record<RepoRange, ProviderTrafficRange> {
  const out = {} as Record<RepoRange, ProviderTrafficRange>;
  const coveredFrom = covered ? Math.ceil(covered.from / HOUR) * HOUR : -Infinity;
  const polledExcl = covered ? Math.min(endExcl, Math.floor(covered.to / HOUR) * HOUR) : -Infinity;
  for (const range of REPO_RANGES) {
    const { hours, step } = USAGE_RANGES[range];
    const start = endExcl - hours * HOUR;
    const inRange = (pts: UsagePoint[]) => pts.filter((p) => p.t >= start && p.t < endExcl);
    const sum = (pts: UsagePoint[]) => pts.reduce((n, p) => n + p.value, 0);
    const req = inRange(s.req), err = inRange(s.err), bw = inRange(s.bw), lat = inRange(s.lat);
    // Coverage of THIS range: some covered hour inside it.
    const coveredHere = coverageIsEvidence && polledExcl > Math.max(start, coveredFrom);
    const stretch = knownStretch(s.req, range, endExcl, covered, coverageIsEvidence && reads("requests"));
    const requests = stretch ? sum(req) : null;
    const errors = err.length || (requests !== null && reads("errors")) ? sum(err) : null;
    const bandwidth = bw.length || (coveredHere && reads("bandwidth_bytes")) ? sum(bw) : null;
    let trend: ProviderTrafficRange["trend"] = [];
    if (stretch) {
      const r = denseBuckets(req, range, endExcl, stretch);
      const e = denseBuckets(err, range, endExcl, stretch);
      trend = r.values.map((v, i) => ({ at: new Date(start + (r.firstIdx + i) * step).toISOString(), requests: v, errors: e.values[i] ?? 0 }));
    }
    out[range] = {
      requests, errors,
      error_rate: req.length && requests !== null && errors !== null ? round2(requests ? (errors / requests) * 100 : 0) : null,
      latency_p95_ms: lat.length ? lat[lat.length - 1].value : null,
      bandwidth_bytes: bandwidth,
      trend,
    };
  }
  return out;
}

/** A SERVICE part's resources from its hourly gauges: each figure the LATEST reading while it is at most
 *  `HOSTING_STALE_MS` old (and not stamped ahead of the clock) — the one staleness rule of an hourly gauge
 *  — else null; `at` the newer of the two shown; `trend` every hour of the last 24 with a reading, oldest
 *  first, NEVER zero-filled (a missing hour is a poll that did not land). */
function resourcesOf(cpu: UsagePoint[], mem: UsagePoint[], now: number): ProviderResources {
  const current = (pts: UsagePoint[]): UsagePoint | null => {
    const latest = pts.filter((p) => p.t <= now).at(-1) ?? null;
    return latest && now - latest.t <= HOSTING_STALE_MS ? latest : null;
  };
  const c = current(cpu), m = current(mem);
  const newest = Math.max(c?.t ?? -Infinity, m?.t ?? -Infinity);
  const hours = new Map<number, { cpu: number | null; mem_mb: number | null }>();
  const add = (pts: UsagePoint[], key: "cpu" | "mem_mb") => {
    for (const p of pts) {
      if (p.t > now || p.t <= now - DAY) continue;
      const h = Math.floor(p.t / HOUR) * HOUR;
      const row = hours.get(h) ?? { cpu: null, mem_mb: null };
      row[key] = p.value; // ascending: the last reading of an hour wins
      hours.set(h, row);
    }
  };
  add(cpu, "cpu");
  add(mem, "mem_mb");
  return {
    cpu: c ? round2(c.value) : null,
    mem_mb: m ? Math.round(m.value * 10) / 10 : null,
    at: Number.isFinite(newest) ? new Date(newest).toISOString() : null,
    trend: [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ at: new Date(t).toISOString(), ...v })),
  };
}

const isHttps = (u: string | null): u is string => {
  if (!u) return false;
  try { return new URL(u).protocol === "https:"; } catch { return false; }
};

/**
 * A part's provider's org-wide connection as EVERY surface says it — the ONE status function
 * (shared/hosting-status-core.ts `hostingStatus`), fed from `hostingReads`' metadata arms: the stored credential
 * (`org_secrets`, scope '', never its value) and the install / OAuth row.
 */
function partConnectionOf(info: PartInfo, reads: HostingReads): RepoProviderPart["connection"] {
  const label = info.provider?.label ?? info.part.provider;
  // A provider with no credential of its own (`github`) reads through the org's GitHub capture: live while the org's
  // App binding (or a repository's own webhook) delivers, never merely because the provider exists.
  if (info.provider?.credential === "github_app") return hostingStatus(null, label, true, reads.github).state;
  const secret = reads.secrets.get(HOSTING_INTEGRATION_KIND[info.part.provider] ?? "") ?? null;
  const row = reads.connections.get(info.part.provider) ?? null;
  const status = storedConnectionStatus(secret, row);
  const reason = status === "revoked" && isHostingRevokedReason(row?.revoked_reason) ? hostingRevokedReasonText(row!.revoked_reason, label) : null;
  return hostingStatus({ status, revoked_reason: reason }, label).state;
}

/**
 * The `providers` section: EVERY part of every environment (`listAllParts`, any provider), each as one
 * `RepoProviderPart`, derived IN MEMORY from reads the render already makes: the metric points ride the
 * Usage read (`metricsSince`, `hx_*`); deploys, every part's last poll and the org's provider settings are
 * `hostingReads` (`partInfos`).
 *
 * Per part:
 *   traffic     role `web` only (`trafficOf`); the part's covered interval is evidence for a zero. A web part
 *               whose provider reads no traffic metric at all (capabilities minus `unavailable`) and never
 *               reported one is `traffic: null` — the same null a service part carries — with `unavailable`
 *               naming why.
 *   resources   role `service` only (`resourcesOf`).
 *   deploys     newest first, ≤ 10, the last 90 days — of ITS CURRENT provider only (a part re-pointed to
 *               another host keeps the old host's rows until they age out; they are not this host's history).
 *   seen        whether each source reported at all inside its read: traffic in the 30-day read, resources
 *               in the 24-hour one, deploys in the 90-day one.
 *   last_poll / unavailable   the part's `hosting_poll_state` row — when it names the part's current provider.
 *   status      `ok` = a deploy, or any non-null figure (a known zero included); `empty` = the part was
 *               polled (a successful or FAILED poll on record — a poll `skipped` for want of a credential
 *               never looked) or reported before, but nothing is current; `not_connected` = neither.
 *   tone        `bad` when the newest deploy errored or the 24-hour error rate is ≥ 5%; else `warn` when
 *               the last poll failed or that rate is ≥ 1%; else `good` when the newest deploy is ready;
 *               else `neutral` (an in-flight or canceled newest deploy says nothing either way).
 *   console_url the provider's own `consoleUrl(part settings, org settings)`, https only, or null — the org
 *               settings come from `hostingReads` (scope ''), never through the secrets module.
 *   connection  the part's provider's org-wide connection, as Org settings › Hosting says it (`partConnectionOf`).
 * Section: `ok` when any part is ok; `empty` when parts exist but none is; `not_connected` with no part.
 */
function projectProviders(infos: PartInfo[], rows: MetricRow[], reads: HostingReads, endExcl: number, now: number, extraRows: readonly ExtraRow[] = []): RepoProvidersSection {
  if (!infos.length) return NOT_CONNECTED;
  const series = (metric: string, envKey: string, part: string): UsagePoint[] =>
    rows.filter((r) => r.metric === metric && r.env === envKey && r.part === part)
      .map((r) => ({ t: Date.parse(r.at), value: r.value })).filter((p) => Number.isFinite(p.t));
  const complete = (pts: UsagePoint[]) => pts.filter((p) => p.t < endExcl);

  const out: RepoProviderPart[] = infos.map((info) => {
    const { part, provider, state, unavailable, reads: reads_, covered, deploys } = info;
    let traffic: RepoProviderPart["traffic"] = null;
    let resources: RepoProviderPart["resources"] = null;
    let seenTraffic = false, seenResources = false;
    if (part.role === "web") {
      const s = { req: series(hx("requests"), part.env, part.key), err: series(hx("errors"), part.env, part.key),
        bw: series(hx("bandwidth_bytes"), part.env, part.key), lat: series(hx("latency_p95_ms"), part.env, part.key) };
      seenTraffic = s.req.length + s.err.length + s.bw.length + s.lat.length > 0;
      // A provider that reads NO traffic metric for this part (Vercel and Netlify have no public usage API —
      // their polls list every web metric in `unavailable`) has no traffic to show at all: `null`, with
      // `unavailable` saying why — never a block of unknowns. Real points, should one ever land, win.
      traffic = metricsForRole("web").some(reads_) || seenTraffic
        ? trafficOf({ req: complete(s.req), err: complete(s.err), bw: complete(s.bw), lat: complete(s.lat) }, covered, reads_, true, endExcl)
        : null;
    } else {
      const cpu = series(hx("cpu"), part.env, part.key), mem = series(hx("mem_mb"), part.env, part.key);
      seenResources = cpu.length + mem.length > 0;
      resources = resourcesOf(cpu, mem, now);
    }

    const anyFigure = (traffic !== null && REPO_RANGES.some((r) => {
      const t = traffic![r];
      return t.requests !== null || t.errors !== null || t.latency_p95_ms !== null || t.bandwidth_bytes !== null;
    })) || (resources !== null && (resources.cpu !== null || resources.mem_mb !== null));
    const polledOnce = state !== undefined && (state.last_ok_at !== null || state.status === "failed");
    const status: RepoProviderPart["status"] = deploys.length || anyFigure ? "ok"
      : polledOnce || seenTraffic || seenResources ? "empty" : "not_connected";

    const rate = traffic?.["24h"].error_rate ?? null;
    const newest = deploys[0]?.state ?? null;
    const tone: RepoProviderPart["tone"] = newest === "error" || (rate !== null && rate >= ERROR_RATE_BAD) ? "bad"
      : state?.status === "failed" || (rate !== null && rate >= ERROR_RATE_WARN) ? "warn"
      : newest === "ready" ? "good" : "neutral";

    const consoleUrl = consoleUrlOf(part, provider, reads);

    return {
      env: part.env, env_label: part.envLabel, part: part.key, label: part.label, role: part.role,
      provider: part.provider, provider_label: providerLabel(part, provider), console_url: consoleUrl,
      deploys, traffic, resources,
      seen: { traffic: seenTraffic, resources: seenResources, deploys: deploys.length > 0 },
      unavailable, status, tone,
      last_poll: state ? { at: state.polled_at, status: state.status, detail: state.detail } : null,
      connection: partConnectionOf(info, reads),
      // Repo setups, Phase G: the usage families the part's provider reads, and what its EXTRA families say.
      ...(provider ? { families: familiesOf(provider.capabilities) } : {}),
      ...extrasOf(info, extraRows, endExcl, now),
    };
  });
  return out.some((p) => p.status === "ok") ? ok(out) : EMPTY;
}

/** A part's console link on its provider: the provider's own `consoleUrl(part settings, org settings)`, https only,
 *  or null — the org settings come from `hostingReads` (scope ''), never through the secrets module. */
function consoleUrlOf(part: PartRow, provider: HostingProvider | undefined, reads: HostingReads): string | null {
  try {
    // Provider code, on the render path: a throw or a non-https answer is simply no link.
    const u = provider?.consoleUrl({ settings: part.settings }, reads.config.get(HOSTING_INTEGRATION_KIND[part.provider] ?? "") ?? {}) ?? null;
    return isHttps(u) ? u : null;
  } catch { return null; }
}

/** Does any of these parts' providers declare an extra usage family? (Only then is the extra read made.) */
const readsExtras = (infos: PartInfo[]): boolean => infos.some((i) => (i.provider?.capabilities.families ?? []).length > 0);

/** A part's `extras` — its provider's EXTRA families (src/tools/repo-extras.ts), or nothing when it declares none. */
function extrasOf(info: PartInfo, rows: readonly ExtraRow[], endExcl: number, now: number): { extras?: RepoProviderPart["extras"] } {
  const families = info.provider?.capabilities.families ?? [];
  if (!families.length) return {};
  const extras = projectExtras({
    env: info.part.env, part: info.part.key, families, covered: info.covered, reasons: familyReasons(info.state?.unavailable), settings: info.part.settings,
  }, rows, endExcl, now);
  return extras ? { extras } : {};
}

/** A part's host as the screen names it: the registry's label, else (a provider the registry lost) its id. */
const providerLabel = (part: PartRow, provider: HostingProvider | undefined): string => provider?.label ?? part.provider;

/** `hosting_poll_state.unavailable` (JSON), each entry checked — a malformed one is dropped, never shown. */
function parseUnavailable(json: string): { metric: HostingMetric; reason: string }[] {
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    return v.flatMap((x): { metric: HostingMetric; reason: string }[] => {
      const o = x as { metric?: unknown; reason?: unknown };
      return x && typeof x === "object" && isHostingMetric(o.metric) && typeof o.reason === "string" ? [{ metric: o.metric, reason: o.reason }] : [];
    });
  } catch { return []; }
}

/** A stored covered interval as instants, or null when it is not one. */
function coveredOf(from: string | null, to: string | null): { from: number; to: number } | null {
  const f = from ? Date.parse(from) : NaN, t = to ? Date.parse(to) : NaN;
  return Number.isFinite(f) && Number.isFinite(t) && f <= t ? { from: f, to: t } : null;
}

/** `YYYY-MM-DD` (UTC) for each of the last `n` days, oldest first. */
function lastDays(now: number, n: number): string[] {
  return Array.from({ length: n }, (_, i) => new Date(now - (n - 1 - i) * DAY).toISOString().slice(0, 10));
}

function activityOf(people: PersonMap, r: IssueRow): RepoActivity | null {
  const ref = `#${r.ref_number} “${r.title ?? ""}”`;
  const base = { url: r.url, at: r.at };
  switch (r.action) {
    // `opened` is the one issue action whose actor the snapshot names (the author).
    case "opened": return { kind: "issue", actor: personOf(people, r.author ?? r.subject_login), text: `opened ${ref}`, ...base };
    case "closed": return { kind: "close", actor: null, text: `${ref} was closed`, ...base };
    case "reopened": return { kind: "issue", actor: null, text: `${ref} was reopened`, ...base };
    // An assigned event is ABOUT the assignee (its subject_login), not by them.
    case "assigned": return { kind: "review", actor: null, text: `${ref} was assigned to @${personOf(people, r.subject_login).handle ?? r.subject_login}`, ...base };
    default: return null; // edited / unassigned / (de)milestoned — noise in a feed
  }
}

export async function getRepoDashboard(
  ctx: TenantContext,
  repo: string,
  now: number = Date.now(),
  /** The org's environments (`org_environments`, in drift order). None configured → the
   *  environment / deploy / usage sections stay `not_connected`. */
  envs: RepoDashboardEnv[] = [],
  /** The hosting provider registry — a parameter only so a test can hand the `providers` section a fake. */
  providers: ProviderMap = PROVIDERS,
  /** `app`: the App menu's narrowing (an app key of `repo`, or `REPO_WIDE`; null / unknown = every app). It
   *  narrows the facts (`narrowFacts`) and the per-part sections — environments' parts, deploys, usage,
   *  providers: an app IS a part key. */
  opts: { app?: string | null } = {},
): Promise<RepoDashboard> {
  const nowAt = new Date(now).toISOString();
  const weekAgo = new Date(now - 7 * DAY).toISOString();
  const twoWeeksAgo = new Date(now - 14 * DAY).toISOString();
  const ninetyDaysAgo = new Date(now - RECENT_PR_DAYS * DAY).toISOString();

  // ── the reads: a dataflow, not a sequence ────────────────────────────────
  // Every read starts as soon as what it depends on is known (most depend on nothing), and they are awaited
  // together below — so the dashboard waits on its longest CHAIN of reads, not on their sum. The statements
  // are the same ones, with the same conditions, as when they ran one after the other; only the order moved.
  // test/perf.round-trips.test.ts pins the chain.

  // "Where the work went" (./themes.ts): a D1 aggregation, ABSENT when the switch is off or the repository has no
  // theme. It depends on nothing above, so it runs beside the rest; it fails ALONE: a throw leaves the field out and
  // the dashboard says it is degraded.
  const themesP = readRepoThemes(ctx, repo, now).then(
    (themes) => ({ themes, failed: false }),
    (e) => {
      console.error("repo dashboard", "themes", e instanceof Error ? e.name : "error", `org=${ctx.orgId}`);
      return { themes: undefined, failed: true };
    },
  );

  // Never on the render path: GitHub's GraphQL refs query is called off
  // reconcileRepo only — this only reads back the snapshot it wrote. No
  // snapshot yet → not_connected; a stale one is still shown, same as `drift`
  // below — and NOTHING on screen says how old it is (`computedAt` is stored
  // but never travels in the DTO).
  const branchSnapP = getSnapshot<RepoBranches>(ctx, "branches");

  // Two weeks of PR closes cover the week-over-week delta AND the 14-day bars.
  const recentPrsP = all<PrRow>(
    ctx, `SELECT ${PR_COLS} FROM events WHERE org_id = ? AND event_type IN ('pr_merged','pr_closed') AND ${AT} > ? ORDER BY ${AT} DESC, id DESC`,
    ctx.orgId, twoWeeksAgo
  );
  // The list and the feed are NOT window-scoped: a quiet fortnight still shows the last PRs.
  const latestPrsP = all<PrRow>(
    ctx, `SELECT ${PR_COLS} FROM events WHERE org_id = ? AND event_type IN ('pr_merged','pr_closed') ORDER BY ${AT} DESC, id DESC LIMIT ?`, ctx.orgId, ACTIVITY_LIMIT
  );

  // ── repo capture (sources A, B) ───────────────────────────────────────────
  // `prCaptured` is a COMPLETENESS marker (`prs_reconciled`, written by
  // reconcileRepo only after the open-PR list is fetched AND ingested), not
  // "any pr row exists" — a single webhook delivery must not claim a complete
  // open-PR count. Same field name/shape as before; only what it gates on
  // changed.
  // Every PR's latest state now — the open ones count once `prCaptured`; the facts' previews match branches to
  // them whatever the marker says (a captured PR row is a fact about its branch).
  // A delta is only real once capture was RECORDING for the whole comparison
  // window — otherwise "now vs a week ago" is really "now vs whenever capture
  // began", which reads as a spurious spike. `tickets` is the fallback tile's
  // own read, so skip it entirely once PR capture makes that tile unreachable.
  // The facts' Merged PRs figure compares this week with LAST week, so its delta needs PR capture recording since
  // before last week began (`twoWeeksAgo`), like the Commits tile's.
  const prStatesNowP = prStatesAsOf(ctx, nowAt);
  const prP = getSnapshot(ctx, "prs_reconciled").then(async (snap) => {
    if (snap === null) {
      const [tickets, latest] = await Promise.all([ticketCounts(ctx, weekAgo), latestPrsP]);
      return {
        prCaptured: false, prsThen: [] as RepoPrRow[], prRows: [] as RepoPrRow[], prRecordingSince: null as string | null,
        mergedSince: latest.length ? await recordingSince(ctx, "pr") : null, tickets,
      };
    }
    const [statesThen, recentRows, since] = await Promise.all([
      prStatesAsOf(ctx, weekAgo), recentPrRows(ctx, PR_LIMIT, ninetyDaysAgo), recordingSince(ctx, "pr"),
    ]);
    return {
      prCaptured: true, prsThen: statesThen.filter(isOpen),
      // The PR list: the latest state per PR, unknown states dropped (never guessed).
      prRows: recentRows.filter((r) => isKnownPrState(r.state)),
      prRecordingSince: since, mergedSince: since, tickets: { open: 0, delta: 0 },
    };
  });
  const isOpen = (r: RepoPrRow) => r.state === "draft" || r.state === "review";
  // ONE approval read for both consumers below — the listed PRs and the open-PR
  // tile. An approved PR is no longer "awaiting review".
  const approvedP = Promise.all([prP, prStatesNowP]).then(([pr, statesNow]) =>
    approvedPrs(ctx, [...(pr.prCaptured ? statesNow.filter(isOpen) : []), ...pr.prRows].filter((r) => r.state === "review").map((r) => r.number ?? 0)));

  // Commits once pushes are captured; merges (what `events` has always had) until then.
  const pushP = pushRowsSince(ctx, twoWeeksAgo).then(async (pushes) => {
    if (!pushes.length) return { pushes, pushRecordingSince: null as string | null, commitDays: null as Map<string, number> | null };
    const [since, commitDays] = await Promise.all([recordingSince(ctx, "push"), commitsByDay(ctx, twoWeeksAgo)]);
    return { pushes, pushRecordingSince: since, commitDays };
  });

  // ── environments: every PART of each, whoever hosts it ───────────────────
  // The org's parts (`listAllParts` — its environments and its stored parts, two statements; a part's
  // settings and label are not in the environments this function is handed) and `hostingReads` — every
  // part's last poll, the newest deploys and the org's provider settings in ONE statement — feed the cards,
  // the deploy strips, the Usage compare and the `providers` section alike. They fail ALONE: a throw there
  // (a database without 0057 yet, say) costs what they feed — no parts on the cards, `deploys` and
  // `providers` not_connected, and the dashboard says it is `degraded` — never every other section with it.
  // Batched on purpose: ONE branch-head read and ONE check read covering the environment heads AND the
  // listed PRs' heads together. N environments cost the same round-trips as one.
  const envKeys = new Set(envs.map((e) => e.key));
  let hostingFailed = false;
  const hostingRead = async (): Promise<readonly [PartRow[], HostingReads | null]> => {
    try {
      return await Promise.all([listAllParts(ctx), hostingReads(ctx, new Date(now - PROVIDER_DEPLOY_DAYS * DAY).toISOString(), PROVIDER_DEPLOY_LIMIT)]);
    } catch (e) {
      hostingFailed = true;
      console.error("repo dashboard", "providers", e instanceof Error ? e.message : String(e), `org=${ctx.orgId}`);
      return [[], null] as const;
    }
  };
  const hostingP = envs.length ? hostingRead() : Promise.resolve([[] as PartRow[], null] as const);
  // The repository's apps (an app IS a part key) — what the App menu narrows to, and the facts' apps. A failed
  // read costs the facts (and the narrowing), never the other sections.
  const repoAppsP = hostingP.then(([allParts]) => listRepoApps(ctx, repo, allParts)).catch((e: unknown): RepoApp[] | null => {
    console.error("repo dashboard", "apps", e instanceof Error ? e.message : String(e), `org=${ctx.orgId}`);
    return null;
  });
  // The App menu's narrowing: an app key of the repository, `REPO_WIDE`, or null (every app; an unknown key too).
  const narrowOf = (apps: RepoApp[] | null) =>
    opts.app == null ? null : opts.app === REPO_WIDE ? REPO_WIDE : apps?.some((a) => a.key === opts.app) ? opts.app : null;
  const inViewOf = (narrow: string | null, p: PartRow) => narrow === null || (narrow !== REPO_WIDE && p.key === narrow);
  // Only the environments this projection reports on: the parts list reads the org's rows, the rest of the
  // dashboard reads `envs` — in production they are the same rows (src/routes.ts, src/tools/repo-agent.ts).
  const infosP = Promise.all([hostingP, repoAppsP]).then(([[allParts, hosted], apps]) => {
    const narrow = narrowOf(apps);
    return hosted ? partInfos(allParts.filter((p) => envKeys.has(p.env) && inViewOf(narrow, p)), hosted, providers) : [];
  });
  const headsP = envs.length ? branchHeads(ctx, envs.map((e) => e.branch)) : Promise.resolve(new Map<string, string>());
  const checksP = Promise.all([headsP, prP]).then(([heads, pr]) => latestChecks(ctx, [...heads.values(), ...pr.prRows.map((r) => r.sha ?? "")]));
  // Environment health: ONE query for every environment half (read below).
  const healthP = envs.length ? latestHealth(ctx) : Promise.resolve(new Map<string, { at: string; value: number }>());

  // CI is `not_connected` until a workflow run has ever been captured; the seven-day rate waits for capture
  // to cover the week (both read below).
  const runsP = hasCaptured(ctx, "run").then(async (runCaptured) => {
    if (!runCaptured) return { runCaptured, runRecordingSince: null as string | null, ciRates: null, failureRows: [] as Awaited<ReturnType<typeof ciFailureRows>>, failureTotal: 0 };
    const [runRecordingSince, failureRows] = await Promise.all([recordingSince(ctx, "run"), ciFailureRows(ctx, weekAgo, CI_FAILURE_LIMIT)]);
    const [ciRates, failureTotal] = await Promise.all([
      runRecordingSince !== null && runRecordingSince <= weekAgo ? ciDailyRates(ctx, now) : null,
      // The list is capped; the COUNT is not. Same window and definition as
      // `ciFailureRows` (a failed/timed-out run after `weekAgo`), so "N failures"
      // never reads the cap off the list.
      failureRows.length < CI_FAILURE_LIMIT ? failureRows.length
        : first<{ n: number }>(ctx,
            `SELECT COUNT(*) AS n FROM repo_events WHERE org_id = ? AND kind = 'run' AND state IN ('failure', 'timed_out') AND occurred_at > ?`, ctx.orgId, weekAgo)
          .then((row) => row?.n ?? failureRows.length),
    ]);
    return { runCaptured, runRecordingSince, ciRates, failureRows, failureTotal };
  });

  const issueEventsP = all<IssueRow>(
    ctx,
    `SELECT ref_number, subject_login, ${AT} AS at,
            json_extract(raw, '$.action') AS action, json_extract(raw, '$.issue.title') AS title,
            json_extract(raw, '$.issue.html_url') AS url, json_extract(raw, '$.issue.user.login') AS author
       FROM events WHERE org_id = ? AND event_type = 'issue'
        AND json_extract(raw, '$.action') IN ('opened','closed','reopened','assigned')
      ORDER BY ${AT} DESC, id DESC LIMIT ?`,
    // Enough to fill the feed AND cover a busy week of opens/closes for the tiles.
    ctx.orgId, 200
  );

  // ── coverage / bundle / TODO count — repo_metrics, fed by the target repo's
  // CI posting a commit status that `handleGithubWebhook`'s `status` branch
  // (src/webhook.ts) turns into a metric point. Never a live scan at render time.
  const monthAgo = new Date(now - 30 * DAY).toISOString();
  // A wider window than coverage/bundle (90 days, not 30): the TODO count
  // moves slowly, so a 30-day window would too often hold only one point.
  const todoWindowStart = new Date(now - 90 * DAY).toISOString();
  // I2: a metric that has gone QUIET (nothing in the window) is not the same
  // as one that was never connected. `latestMetric` with no time bound answers
  // "has ANYTHING ever landed for this metric" — non-null → `empty` ("no
  // reading in the window"), null → `not_connected` ("nothing reports this at
  // all"). Only reached on the empty path, so it costs nothing once the
  // window already has points.
  const trendP = (metric: string, since: string) => metricSeries(ctx, metric, "", "", since).then(async (pts) => ({
    pts,
    ifEmpty: pts.length ? EMPTY : (await latestMetric(ctx, metric, "", "")) !== null ? EMPTY : NOT_CONNECTED,
  }));

  // ── usage — the web parts' hourly `hx_requests` / `hx_errors` (any provider; src/hosting/poll.ts) and the
  // app's `active_users_*` gauges. ONE statement for every range, environment, part and series; the 24h /
  // 7d / 30d views are sliced in memory, and each web part's covered interval comes from the hosting read
  // above (`hosting_poll_state`). Same three states as health and coverage: `ok` with something to show,
  // `empty` when a point has EVER landed but nothing is in the window (the polls have gone quiet),
  // `not_connected` when none ever did — and that existence read (`metricsEver`, one more statement) is only
  // made on the not-ok path. No environment configured → nothing to attribute a part to: not_connected.
  // The providers section's metric points (web and service) are named groups of the SAME read.
  const usageEnd = Math.floor(now / HOUR) * HOUR;
  // Product metrics (contract v2) are ONE more statement beside it —
  // `productReadings`: their names are dynamic, so they cannot be a named
  // `metricsSince` group. Its states are its own (a `sap_*` row says nothing
  // about whether usage is connected), but its "has anything EVER landed?"
  // question rides the SAME `metricsEver` statement, as a prefix family.
  const usageReadP = envs.length
    ? Promise.all([
        metricsSince(ctx, usageReadGroups(usageEnd, now)),
        // DISTINCT keys: the read joins against a `VALUES` list of them, so a key
        // listed twice in the environments would return every row twice — and
        // every midnight would be pushed into its trend twice.
        productReadings(ctx, [...envKeys], new Date(now - HOSTING_STALE_MS).toISOString(), new Date(now - PRODUCT_TREND_DAYS * DAY).toISOString()),
      ])
    : Promise.resolve([[], []] as [Awaited<ReturnType<typeof metricsSince>>, Awaited<ReturnType<typeof productReadings>>]);
  // Contract v3's descriptions — ONE statement, a key range over the environments' `app_metrics:<env>` snapshots;
  // a failed read costs only the v3 shapes (the values still show, grouped as v2 groups them).
  const descriptorsP = envs.length
    ? snapshotsByPrefix<AppMetricsDescriptor>(ctx, APP_METRICS_SNAPSHOT_PREFIX).catch(() => [])
    : Promise.resolve([]);
  // Repo setups, Phase G: the extra usage families (outcomes, runtime, storage, schedules) — ONE more statement, made
  // only when some part's provider declares one. 31 days back: the 30-day hourly ranges and the last 30 completed days.
  // A failed read costs only the extras (logged), never the section.
  const extraRowsP = Promise.all([hostingP, infosP]).then(([[, hosted], infos]) => hosted && readsExtras(infos)
    ? extraMetricsSince(ctx, new Date(Math.floor(now / DAY) * DAY - 31 * DAY).toISOString()).catch((e: unknown) => {
        console.error("repo dashboard", "extras", e instanceof Error ? e.message : String(e), `org=${ctx.orgId}`);
        return [] as ExtraRow[];
      })
    : [] as ExtraRow[]);
  const usageP = Promise.all([usageReadP, descriptorsP, infosP]).then(async ([[usageRows, productRows], snaps, infos]) => {
    const used = projectUsage(usageRows, envs, infos, usageEnd, now);
    const descriptors = new Map<string, AppMetricsDescriptor>();
    for (const s of snaps) {
      if (s.data && typeof s.data === "object") descriptors.set(s.kind.slice(APP_METRICS_SNAPSHOT_PREFIX.length), s.data);
    }
    const produced = projectProduct(productRows, envs, now, descriptors);
    const ever = envs.length && (!used.anyUsage || !produced.anyProduct)
      ? await metricsEver(ctx, USAGE_METRICS, [PRODUCT_PREFIX])
      : new Set<string>();
    return { usageRows, used, produced, ever };
  });

  const [
    branchSnap, people, recentPrs, latestPrs, openNow, openThen, prStatesNow, pr, approved, push,
    [allParts, hosted], repoApps, infos, heads, checks, healthRows, runs, reviews, issueEvents, sprints,
    // Never on the render path: GitHub's compare API is called off a push
    // webhook or reconcileRepo, never here — this only reads back what one of
    // those already wrote. No snapshot yet → not_connected; a stale one is
    // still shown, with nothing on screen saying how old it is (see `branches`).
    driftSnap, cov, bun, todo, extraRows, usage,
    // See the review gate below (Team & Planning).
    hasReviewCapture,
  ] = await Promise.all([
    branchSnapP, personsByLogin(ctx), recentPrsP, latestPrsP, openIssuesAsOf(ctx, nowAt), openIssuesAsOf(ctx, weekAgo),
    prStatesNowP, prP, approvedP, pushP, hostingP, repoAppsP, infosP, headsP, checksP, healthP, runsP,
    reviewRowsSince(ctx, twoWeeksAgo), issueEventsP, list_sprints(ctx), getSnapshot<RepoDrift>(ctx, "drift"),
    trendP("coverage", monthAgo), trendP("bundle_kb", monthAgo), trendP("todo_count", todoWindowStart), extraRowsP, usageP,
    hasCaptured(ctx, "review", "webhook"),
  ]);

  const listPrs = latestPrs.slice(0, PR_LIMIT);
  const merged = recentPrs.filter((p) => p.event_type === "pr_merged");
  const mergedThisWeek = merged.filter((p) => p.at > weekAgo);
  const mergedLastWeek = merged.filter((p) => p.at <= weekAgo && p.at > twoWeeksAgo);
  // A PR reopened since it was closed (its newest capture row is open, and newer than the close) is not closed now.
  const reopened = (p: PrRow) => prStatesNow.some((r) => r.number === p.ref_number && isOpen(r) && r.occurred_at > p.at);
  const closedUnmerged = recentPrs.filter((p) => p.event_type === "pr_closed" && p.at > weekAgo && !reopened(p));

  const { prCaptured, prsThen, prRows, prRecordingSince, mergedSince, tickets } = pr;
  const prsNow = prCaptured ? prStatesNow.filter(isOpen) : [];
  const awaiting = (rows: RepoPrRow[], done: Set<number> = new Set()) =>
    rows.filter((r) => r.state === "review" && !done.has(r.number ?? -1)).length;
  const prDeltaOk = prRecordingSince !== null && prRecordingSince <= weekAgo;
  const mergedDeltaOk = mergedSince !== null && mergedSince <= twoWeeksAgo;
  const { pushes, pushRecordingSince, commitDays } = push;
  const pushesThisWeek = pushes.filter((p) => p.occurred_at > weekAgo);
  const sum = (rows: RepoEventRow[]) => rows.reduce((n, r) => n + (r.count ?? 0), 0);
  const commitsThisWeek = sum(pushesThisWeek);
  const commitsLastWeek = sum(pushes.filter((p) => p.occurred_at <= weekAgo));
  const pushDeltaOk = pushRecordingSince !== null && pushRecordingSince <= twoWeeksAgo;
  const narrowTo = narrowOf(repoApps);

  // Environment health: 10-minute pings the repo cron writes (src/repo/poll.ts).
  // A row older than HEALTH_STALE_MS means the cron has stopped — never guess
  // "up" off a stale ping, so a stale (or missing) row is simply left out here,
  // which also keeps it out of the pill below (never guessed either). But a
  // stale row is still EVIDENCE THE PINGS EXIST, which is a different answer
  // from never having been set up: `healthEver` carries that apart, so the
  // block can read `empty` ("the last ping is old") rather than claiming
  // nothing pings these URLs. ONE query for every environment half.
  const health: RepoHealth[] = [];
  let healthEver = false;
  for (const cfg of envs) {
    for (const [part, label, url] of [["frontend", "web", cfg.frontendUrl], ["backend", "api", cfg.apiUrl + cfg.healthPath]] as const) {
      const up = healthRows.get(`health_up:${cfg.key}:${part}`);
      const ms = healthRows.get(`health_ms:${cfg.key}:${part}`);
      if (!up) continue;
      healthEver = true;
      if (now - Date.parse(up.at) <= HEALTH_STALE_MS) health.push({ env: `${cfg.label} · ${label}`, url, up: up.value === 1, ms: Math.round(ms?.value ?? 0) });
    }
  }

  const deployRows: RepoDeployRow[] = [];
  const cards = envs.map((cfg) => {
    const own = infos.filter((i) => i.part.env === cfg.key);
    const parts = own.map((i) => {
      const dots = deployDots(i.deploys);
      // A part with no settled deploy gets no dot strip at all — an empty one would
      // read as "nothing has deployed", which is not what is known.
      if (dots.length) deployRows.push({ env: cfg.key, part: i.part.key, label: `${cfg.label} · ${i.part.label}`, deploys: dots, envLabel: cfg.label, host: providerLabel(i.part, i.provider) });
      return envPartOf({ part: i.part.key, label: i.part.label, provider: i.part.provider, provider_label: providerLabel(i.part, i.provider) }, i.deploys);
    });
    // Deploy CAPTURE for this environment: a deploy on record (in flight included), or a part whose
    // provider reads deploys and was polled successfully — so "No deploys recorded" is something a poll
    // looked for and did not find, never a guess.
    const deployCapture = own.some((i) => i.deploys.length > 0 || (i.provider?.capabilities.deploys === true && i.state?.last_ok_at != null));
    const head = heads.get(cfg.branch);
    const onHead = (head ? checks.get(head) : undefined) ?? [];
    const failing = onHead.filter((c) => c.state === "failure" || c.state === "timed_out").map((c) => c.name);
    const settled = onHead.filter((c) => c.state !== "pending");
    const ci = !onHead.length ? "No checks captured"
      : failing.length ? `${failing.length} of ${onHead.length} checks failing — ${failing[0]}`
      : settled.length < onHead.length ? `${settled.length} of ${onHead.length} checks finished`
      : `All ${onHead.length} checks passing`;
    const envHealth = health.filter((h) => h.env.startsWith(`${cfg.label} ·`));
    const down = envHealth.some((h) => !h.up);
    // The card is CONNECTED once anything about the environment was captured —
    // a deploy (or a part's successful poll), a head check, or a health ping. That is a different
    // question from the pill, which is a verdict: HEALTHY is a claim about
    // CHECKS, so it needs checks captured on the head, none of them failing,
    // and no failed part — a health ping alone (up, but no deploys/checks) is
    // not enough to call it HEALTHY, only enough to call it connected. A part
    // that FAILED is a fact on its own, so FAILING does not wait for checks.
    // DOWN outranks everything: the site being unreachable is the headline,
    // whatever the checks say.
    // Two different questions, and the second is NOT the first: the card is
    // connected once ANYTHING about the environment landed (checks and health
    // included), but the DEPLOYS section's fallback must ignore both — a ping or
    // a check is not grounds to say "No deploys recorded" while no host was ever
    // asked for its deploys.
    const connected = deployCapture || onHead.length > 0 || envHealth.length > 0;
    const failed = parts.some((p) => p.result === "fail");
    // The verdict is ranked by the ONE function the Overview's pills use (shared/env-verdict-core.ts), from what this
    // render holds. Out of step is the facts' (the Overview's) alone: this projection does not read it.
    const verdict = envVerdictKey({
      down, allUnknown: own.every((i) => i.deploys.length === 0), failing: failed, outOfStep: false,
      ci: failing.length ? "fail" : onHead.length && settled.length === onHead.length ? "pass" : null,
    });
    const card: RepoEnv = {
      key: cfg.key, name: cfg.label, note: cfg.note, parts, url: cfg.frontendUrl, ci,
      ciTone: !onHead.length ? "neutral" : failing.length ? "bad" : "good",
      pill: ENV_PILL[verdict],
      tone: ENV_PILL_TONE[verdict],
    };
    return { card, connected, deployCapture };
  });
  const envCards: RepoEnv[] = cards.map((c) => c.card);
  const anyEnvCapture = cards.some((c) => c.connected);
  const anyDeployCapture = cards.some((c) => c.deployCapture);

  // CI is `not_connected` until a workflow run has ever been captured — a 0%
  // failure rate over nothing is a guess, not an answer. And the SEVEN-DAY rate
  // (and its per-day trend) waits for the same recording-window rule the PR and
  // commit deltas use: until `run` capture predates the whole week, a day with
  // no captured runs is a day capture was not running, not a green day. The
  // failures LIST is not gated — those rows are facts.
  const { runCaptured, runRecordingSince, ciRates, failureRows, failureTotal } = runs;

  const issuesThisWeek = issueEvents.filter((e) => e.at > weekAgo);
  const openedThisWeek = issuesThisWeek.filter((e) => e.action === "opened");
  const closedThisWeek = issuesThisWeek.filter((e) => e.action === "closed");

  // ── Overview tiles ────────────────────────────────────────────────────────
  const bugsNow = openNow.filter(isBug).length;
  const bugsThen = openThen.filter(isBug).length;
  const issueTiles: RepoStat[] = [
    { label: "Open issues", value: openNow.length, delta: openNow.length - openThen.length, tone: backlogTone(openNow.length - openThen.length, false) },
    { label: "Open bugs", value: bugsNow, delta: bugsNow - bugsThen, tone: backlogTone(bugsNow - bugsThen, true) },
  ];
  // Until PR state has been captured (or backfilled) an "Open PRs: 0" would be a lie.
  const stats: RepoStat[] = prCaptured
    ? [
        { label: "Open PRs", value: prsNow.length, delta: prDeltaOk ? prsNow.length - prsThen.length : 0, tone: "neutral" },
        // The week-ago value keeps the approval-blind form on purpose: which
        // PRs were approved a week ago is not knowable from today's reviews,
        // and the delta is suppressed anyway until capture predates the window.
        { label: "Awaiting review", value: awaiting(prsNow, approved), delta: prDeltaOk ? awaiting(prsNow, approved) - awaiting(prsThen) : 0, tone: "neutral" },
        ...issueTiles,
      ]
    : [
        { label: "Merged PRs", value: mergedThisWeek.length, delta: mergedThisWeek.length - mergedLastWeek.length, tone: "neutral" },
        ...issueTiles,
        { label: "Open tickets", value: tickets.open, delta: tickets.delta, tone: backlogTone(tickets.delta, false) },
      ];

  // ── Code ──────────────────────────────────────────────────────────────────
  const mergers = new Set(mergedThisWeek.map((p) => p.subject_login.toLowerCase())).size;
  const commitDelta = commitsThisWeek - commitsLastWeek;
  const codeStats: RepoCodeStat[] = [
    prCaptured
      ? { label: "Open PRs", value: prsNow.length, sub: `${awaiting(prsNow, approved)} awaiting review`, tone: "neutral" }
      : { label: "Closed unmerged", value: closedUnmerged.length, sub: "this week", tone: "neutral" },
    { label: "Merged this week", value: mergedThisWeek.length, sub: mergers === 0 ? "this week" : mergers === 1 ? "by 1 person" : `by ${mergers} people`, tone: "neutral" },
    pushes.length
      ? {
          label: "Commits this week", value: commitsThisWeek,
          sub: pushDeltaOk ? `${commitDelta >= 0 ? "▲" : "▼"} ${Math.abs(commitDelta)} vs last week` : "this week",
          tone: "neutral",
        }
      : { label: "Issues opened", value: openedThisWeek.length, sub: "this week", tone: "neutral" },
    // Never guess: the tile is "Active branches" only once a branches
    // snapshot exists; until then it keeps its previous content.
    branchSnap
      ? { label: "Active branches", value: branchSnap.data.active, sub: `${branchSnap.data.stale} stale`, tone: branchSnap.data.stale ? "warn" : "neutral" }
      : { label: "Issues closed", value: closedThisWeek.length, sub: "this week", tone: "neutral" },
  ];

  // Commits once pushes are captured (`commitDays`, read above); merges (what `events` has always had) until then.
  const perDay = new Map<string, number>();
  for (const p of merged) perDay.set(p.at.slice(0, 10), (perDay.get(p.at.slice(0, 10)) ?? 0) + 1);
  const days = lastDays(now, BAR_DAYS).map((date) => ({ date, count: (commitDays ?? perDay).get(date) ?? 0 }));
  const barTotal = days.reduce((n, d) => n + d.count, 0);
  const noun = commitDays ? "commit" : "merged PR";
  const bars: RepoBars = {
    title: `${commitDays ? "Commit" : "Merge"} activity — last ${BAR_DAYS} days`,
    note: `${barTotal} ${noun}${barTotal === 1 ? "" : "s"} · all branches`,
    days,
  };

  // ── Activity: PR closes + issue moves, one time-ordered feed ──────────────
  const prActivity: RepoActivity[] = latestPrs.map((p) => ({
    kind: p.event_type === "pr_merged" ? "merge" as const : "close" as const,
    // The capture names the PR's AUTHOR, not who pressed merge — so say whose it is.
    actor: null,
    text: `#${p.ref_number} “${p.title ?? ""}” by @${personOf(people, p.subject_login).handle ?? p.subject_login} was ${p.event_type === "pr_merged" ? "merged" : "closed unmerged"}`,
    url: p.url, at: p.at,
  }));
  const issueActivity = issueEvents.map((e) => activityOf(people, e)).filter((a): a is RepoActivity => a !== null);
  // A backfilled push is a synthetic count-1 row PER COMMIT (40 real commits
  // become 40 rows), so it would flood the feed with lines a real push never
  // produces — keep the feed to what the webhook actually saw.
  const pushActivity: RepoActivity[] = pushes.filter((p) => p.provenance === "webhook").slice(0, ACTIVITY_LIMIT).map((p) => ({
    kind: "push" as const, actor: p.actor_login ? personOf(people, p.actor_login) : null,
    text: `pushed ${p.count ?? 0} commit${p.count === 1 ? "" : "s"} to ${p.ref ?? "a branch"}`, url: p.url, at: p.occurred_at,
  }));
  const reviewActivity: RepoActivity[] = reviews.slice(0, ACTIVITY_LIMIT).map((r) => ({
    kind: "review" as const, actor: r.actor_login ? personOf(people, r.actor_login) : null,
    text: `${REVIEW_TEXT[r.state ?? "commented"] ?? "reviewed"} #${r.number ?? "?"}`, url: r.url, at: r.occurred_at,
  }));
  // A deploy line is worth a feed row only once it landed — a failed or
  // cancelled attempt belongs to the dot strip, not to "what happened".
  const deployActivity: RepoActivity[] = deployRows.flatMap((row) =>
    row.deploys.filter((d) => d.result === "ok").map((d) => ({
      // A provider that reports no sha (a Fly.io release) still landed something.
      kind: "deploy" as const, actor: null, text: d.sha ? `${d.sha} deployed to ${row.label}` : `a deploy landed on ${row.label}`, url: null, at: d.at,
    })));
  const activity = prActivity.concat(issueActivity, pushActivity, reviewActivity, deployActivity)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, ACTIVITY_LIMIT);

  // ── Team & Planning ───────────────────────────────────────────────────────
  const tally = new Map<string, { login: string; pushes: number; merged: number; reviews: number }>();
  const bump = (login: string, key: "pushes" | "merged" | "reviews") => {
    const k = login.toLowerCase();
    const row = tally.get(k) ?? { login, pushes: 0, merged: 0, reviews: 0 };
    row[key] += 1;
    tally.set(k, row);
  };
  // A bot's pushes are not a person's week; nor is a backfilled one — a
  // 40-commit backfilled push would tally P=40 for one person against a real
  // push's P=1 for the same 40 commits.
  for (const p of pushesThisWeek) if (p.actor_login && !p.actor_login.endsWith("[bot]") && p.provenance === "webhook") bump(p.actor_login, "pushes");
  for (const p of mergedThisWeek) bump(p.subject_login, "merged");
  // A tally of 0 would render as a real "0 reviews" column. Show the count only
  // once a `review` row has been captured BY THE WEBHOOK; until then it is
  // `null` (never guessed) — `reviews` in the window can legitimately be 0 for a
  // person. A polled row does not open the gate: reconcile's `reviews` arm sees
  // only the 30 most recently updated OPEN PRs × their last 10 reviews, so a
  // person whose one review sits on a PR merged before the poll would read a
  // hard `0` — a claim ("reviewed nothing") that arm cannot support. The
  // webhook, once subscribed, is complete going forward. With the gate open,
  // polled rows count like any other (they dedupe against the webhook's).
  // `approvedPrs` / "Awaiting review" above are NOT gated, and use polled rows
  // at once: they ask only about OPEN PRs — the set the arm reads — and act on
  // a POSITIVE fact (an approval or a change request exists). What the arm can
  // miss (an open PR past the 30th, an approval buried under 10 later reviews)
  // leaves that PR reading "awaiting review", which is what EVERY open PR read
  // before the arm existed: a polled row can only make that tile more right.
  // Tallied only with the gate open: a hidden count must not order the list or
  // add a row ("0 · 0 · —") for someone known only by a polled review. Same
  // rule as the pushes above: a review bot (CodeRabbit, Copilot) is not a
  // person having a week, and would dwarf every human column.
  if (hasReviewCapture) {
    for (const r of reviews) if (r.occurred_at > weekAgo && r.actor_login && !r.actor_login.endsWith("[bot]")) bump(r.actor_login, "reviews");
  }
  const contributors: RepoContributor[] = [...tally.values()]
    .sort((a, b) => (b.pushes + b.merged + b.reviews) - (a.pushes + a.merged + a.reviews) || a.login.localeCompare(b.login))
    .slice(0, CONTRIBUTOR_LIMIT)
    .map((t) => ({ person: personOf(people, t.login), pushes: t.pushes, merged: t.merged, reviews: hasReviewCapture ? t.reviews : null }));

  const byLabel = new Map<string, number>();
  for (const i of openNow) for (const l of i.labels) byLabel.set(l, (byLabel.get(l) ?? 0) + 1);
  const labels: RepoLabels = {
    total: openNow.length,
    rows: [...byLabel.entries()].map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, LABEL_LIMIT),
  };

  // The sprint a person marked active (roadmap order) — never inferred from dates.
  const current = sprints.find((sp) => sp.active) ?? null;
  const sprint: RepoSprint | null = current
    ? { id: current.id, label: current.label, due: current.due, closed: current.progress.closed, total: current.progress.total, pct: current.progress.pct }
    : null;

  // `prRows` was already read (and filtered to known states) above, so the
  // checks and approvals could be resolved for the whole page in one query each.
  const capturedPrs: RepoPr[] = prCaptured
    ? prRows.map((r) => ({
        number: r.number ?? 0, title: r.title ?? `PR #${r.number}`, url: r.url ?? "",
        author: personOf(people, r.actor_login ?? "unknown"), branch: r.ref,
        // An approval is a state the capture can prove; everything else is the
        // row's own state (an unrecognized one was dropped, never guessed).
        state: r.state === "review" && approved.has(r.number ?? -1) ? "approved" : (r.state as RepoPr["state"]),
        checks: checkState(checks.get(r.sha ?? "")), at: r.occurred_at,
      }))
    : listPrs.map((p) => prOf(people, p));

  const some = <T>(rows: T[]): RepoSection<T[]> => (rows.length ? ok(rows) : EMPTY);
  // ── coverage / bundle / TODO count (read above, in `trendP`).
  const [covPts, bunPts, todoPts] = [cov.pts, bun.pts, todo.pts];
  // windowDelta's baseline is the window's FIRST point — once a series holds
  // more than 10 readings, that baseline can lie to the LEFT of the 10-point
  // sparkline drawn below (`.slice(-10)`): the delta and the drawn trend may
  // legitimately start from different points.
  const covDelta = windowDelta(covPts);
  const coverage: RepoSection<RepoTrend> = covPts.length
    ? ok({
        value: `${fixed(covPts[covPts.length - 1].value, 1)}%`,
        trend: covPts.slice(-10).map((p) => p.value),
        delta: covDelta === null ? "" : signed(covDelta, 1),
        tone: covDelta === null ? "neutral" : covDelta >= 0 ? "good" : "warn",
        note: "over 30 days",
      })
    : cov.ifEmpty;
  const bunDelta = windowDelta(bunPts);
  const bundle: RepoSection<RepoTrend> = bunPts.length
    ? ok({
        value: `${fixed(bunPts[bunPts.length - 1].value, 0)} KB`,
        trend: bunPts.slice(-10).map((p) => p.value),
        delta: bunDelta === null ? "" : signed(bunDelta, 0, " KB"),
        tone: bunDelta === null ? "neutral" : bunDelta > 0 ? "warn" : "good",
        note: "over 30 days · gzip",
      })
    : bun.ifEmpty;
  const todoDelta = windowDelta(todoPts);
  const todos: RepoSection<RepoTodos> = todoPts.length
    ? ok({
        count: todoPts[todoPts.length - 1].value,
        delta: todoDelta,
        since: todoDelta === null ? "" : new Date(todoPts[0].at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
        trend: todoPts.slice(-10).map((p) => p.value),
      })
    : todo.ifEmpty;

  // ── usage (read above, in `usageP` — `metricsEver` only on the not-ok path).
  const { usageRows, used, produced, ever } = usage;
  const providerSection = hosted ? projectProviders(infos, usageRows, hosted, usageEnd, now, extraRows) : NOT_CONNECTED;
  const everAny = (metrics: string[]) => metrics.some((m) => ever.has(m));

  // ── the App menu's narrowing of Code and CI (Repo setups, Phase E — ./repo-scope.ts) ──────────────────────
  // Only in a repository with two or more apps. Under All apps each listed PR says which apps it touches and each
  // failure which apps its run belongs to; under one app (or "Repo-wide only") the tiles, the bars, the PR list and
  // the CI failures are that app's — what is unknown (files never read) is never counted into one. A throw here
  // costs the narrowing alone: the narrowed sections read empty and the dashboard says it is `degraded`.
  const multi = (repoApps?.length ?? 0) >= 2;
  let codeStatsOut = codeStats, barsOut: RepoBars | null = barTotal > 0 ? bars : null, prRowsOut = capturedPrs;
  let openCountOut: number | null = prCaptured ? prsNow.length : null;
  let failuresOut: RepoCiFailure[] = failureRows.map((r) => ({ workflow: r.name ?? "workflow", branch: r.ref ?? "", job: r.title ?? "—", at: r.occurred_at, url: r.url ?? "" }));
  let failureTotalOut = failureTotal, rateOut = ciRates?.rate ?? null, trendOut = ciRates?.days ?? [];
  let openPrsByApp: Record<string, number | null> | undefined;
  let packageUsedBy: Map<string, string[] | null> | undefined;
  let scopeFailed = false;
  if (multi && repoApps) {
    try {
      const apps = repoApps;
      const scopedList = narrowTo !== null && prCaptured
        ? (await recentPrRows(ctx, SCOPED_PR_CANDIDATES, ninetyDaysAgo)).filter((r) => isKnownPrState(r.state)) : [];
      const allCommits = pushes.flatMap(pushedCommits);
      const weekCommits = allCommits.filter((c) => c.at > weekAgo);
      const runs = runCaptured ? await runRowsSince(ctx, weekAgo) : [];
      const s = await readScope(ctx, repo, apps, {
        prs: [...prsNow, ...prRows, ...scopedList].map((r) => r.number ?? 0)
          .concat(recentPrs.map((p) => p.ref_number), latestPrs.map((p) => p.ref_number)),
        commits: allCommits.map((c) => c.sha ?? "").filter(Boolean),
        runs: runs.map((r) => r.sha ?? "").filter(Boolean),
      });
      packageUsedBy = s.users;
      const runTouches: RunTouch[] = runs.map((run) => ({ run, t: runTouch(run, run.sha ? s.runHeads.get(run.sha.toLowerCase()) : undefined, apps, allParts) }));
      const failedRuns = runTouches.filter((r) => r.run.state === "failure" || r.run.state === "timed_out");
      if (prCaptured) openPrsByApp = Object.fromEntries(apps.map((a) => [a.key, countIn(s, a.key, prsNow.map((r) => prTouch(s, r.number)))]));
      if (narrowTo === null) {
        prRowsOut = capturedPrs.map((pr) => ({ ...pr, ...touchWire(prTouch(s, pr.number)) }));
        failuresOut = failedRuns.slice(0, CI_FAILURE_LIMIT).map((r) => failureOf(r, true));
      } else {
        const app = narrowTo;
        const label = app === REPO_WIDE ? "" : apps.find((a) => a.key === app)?.label ?? app;
        codeStatsOut = scopedCodeStats(s, {
          app, prCaptured,
          open: prsNow.map((r) => ({ number: r.number, awaiting: r.state === "review" && !approved.has(r.number ?? -1) })),
          merged: mergedThisWeek.map((p) => ({ number: p.ref_number, author: p.subject_login })),
          closedUnmerged: closedUnmerged.map((p) => ({ number: p.ref_number })),
          commits: weekCommits, pushesCaptured: pushes.length > 0,
        }, openedThisWeek.length);
        const dayList = lastDays(now, BAR_DAYS);
        barsOut = pushes.length
          ? scopedBars(s, app, label, dayList, allCommits.map((c) => ({ at: c.at, t: commitTouch(s, c.sha) })), true)
          : scopedBars(s, app, label, dayList, merged.map((p) => ({ at: p.at, t: prTouch(s, p.ref_number) })), false);
        if (prCaptured) {
          // The app's PRs among the 90-day list, newest first — their checks and approvals read for just those.
          const mine = scopedList.filter((r) => scoped(s, app, prTouch(s, r.number)) === true).slice(0, PR_LIMIT);
          const [mineChecks, mineApproved] = await Promise.all([
            latestChecks(ctx, mine.map((r) => r.sha ?? "")),
            approvedPrs(ctx, mine.filter((r) => r.state === "review").map((r) => r.number ?? 0)),
          ]);
          prRowsOut = mine.map((r) => ({
            number: r.number ?? 0, title: r.title ?? `PR #${r.number}`, url: r.url ?? "",
            author: personOf(people, r.actor_login ?? "unknown"), branch: r.ref,
            state: r.state === "review" && mineApproved.has(r.number ?? -1) ? "approved" : (r.state as RepoPr["state"]),
            checks: checkState(mineChecks.get(r.sha ?? "")), at: r.occurred_at, ...touchWire(prTouch(s, r.number)),
          }));
          openCountOut = codeStatsOut[0]?.value ?? null;
        } else {
          prRowsOut = latestPrs.filter((p) => scoped(s, app, prTouch(s, p.ref_number)) === true).slice(0, PR_LIMIT)
            .map((p) => ({ ...prOf(people, p), ...touchWire(prTouch(s, p.ref_number)) }));
        }
        const ci = scopedCi(s, app, runTouches, weekAgo, now, CI_FAILURE_LIMIT, ciRates !== null);
        failuresOut = ci.rows; failureTotalOut = ci.total; rateOut = ci.rate; trendOut = ci.trend;
      }
    } catch (e) {
      scopeFailed = true;
      console.error("repo dashboard", "scope", e instanceof Error ? e.message : String(e), `org=${ctx.orgId}`);
      if (narrowTo !== null) { codeStatsOut = []; barsOut = null; prRowsOut = []; openCountOut = null; failuresOut = []; failureTotalOut = 0; rateOut = null; trendOut = []; }
    }
  }

  // ── the Overview's facts (src/tools/repo-facts.ts) — from the reads above; a throw there costs the facts
  // alone (the empty facts, and `degraded`), never the sections.
  let facts: RepoFacts = emptyRepoFacts(repo);
  let factsFailed = false;
  try {
    if (!repoApps) throw new Error("the apps read failed");
    facts = await readRepoFacts(ctx, {
      repo, app: opts.app ?? null, now, envs, parts: allParts, apps: repoApps, providers,
      pollState: (p) => hosted?.states.find((st) => st.env === p.env && st.part === p.key && st.provider === p.provider),
      connectionOf: (p) => (hosted ? partConnectionOf(partInfos([p], hosted, providers)[0], hosted) ?? "not_connected" : "not_connected"),
      consoleUrlOf: (p) => (hosted ? consoleUrlOf(p, providers[p.provider], hosted) : null),
      heads, checks, healthRows,
      pr: { captured: prCaptured, states: prStatesNow, openNow: prsNow.length, openThen: prsThen.length, deltaOk: prDeltaOk },
      merged: { any: latestPrs.length > 0, thisWeek: mergedThisWeek.length, lastWeek: mergedLastWeek.length, deltaOk: mergedDeltaOk },
      commits: { captured: pushes.length > 0, thisWeek: commitsThisWeek, lastWeek: commitsLastWeek, deltaOk: pushDeltaOk },
      runs: { captured: runCaptured, recordingSince: runRecordingSince },
      openPrsByApp, packageUsedBy,
    });
  } catch (e) {
    factsFailed = true;
    console.error("repo dashboard", "facts", e instanceof Error ? e.message : String(e), `org=${ctx.orgId}`);
  }

  const { themes, failed: themesFailed } = await themesP;

  return {
    repo, generatedAt: nowAt, degraded: hostingFailed || factsFailed || scopeFailed || themesFailed, facts,
    ...(themes ? { themes } : {}),
    usage: used.anyUsage ? ok(used.usage) : everAny(USAGE_METRICS) ? EMPTY : NOT_CONNECTED,
    providers: providerSection,
    product: produced.anyProduct ? ok(produced.product) : ever.has(`${PRODUCT_PREFIX}*`) ? EMPTY : NOT_CONNECTED,
    coverage, bundle, todos,
    drift: driftSnap ? ok(driftSnap.data) : NOT_CONNECTED,
    branches: branchSnap ? ok(branchSnap.data) : NOT_CONNECTED,
    // Three states, not two. Every row here is already fresh (stale ones were
    // filtered out above); readings that exist but have all gone stale mean the
    // PINGS STOPPED (`empty`), and only a target that was never pinged at all
    // is `not_connected`.
    health: health.length ? ok(health) : healthEver ? EMPTY : NOT_CONNECTED,
    // An environment card needs BOTH a configured environment and something
    // captured about it; a configured-but-silent environment is not connected.
    environments: envs.length && anyEnvCapture ? ok(envCards) : NOT_CONNECTED,
    // `anyDeployCapture`, NOT `anyEnvCapture`: checks and health say nothing about deploys. A failed
    // hosting read knows nothing about deploys either — never "No deploys recorded" off it.
    deploys: deployRows.length ? ok(deployRows) : envs.length && anyDeployCapture ? EMPTY : NOT_CONNECTED,
    ciFailures: runCaptured
      // null / [] until the week is covered — never a rate over a partial window (narrowed: nor over a window
      // with a run nobody can attribute).
      ? ok({ rate: rateOut, trend: trendOut, rows: failuresOut, total: failureTotalOut })
      : NOT_CONNECTED,
    stats: ok(stats),
    codeStats: codeStatsOut.length ? ok(codeStatsOut) : EMPTY,
    bars: barsOut ? ok(barsOut) : EMPTY,
    // `openCount` is the "Open PRs" tile's own figure (`prsNow`, narrowed: the app's), so the list's
    // consumers never count open PRs off the capped rows — and it is `null`
    // until the `prs_reconciled` marker makes it a complete count.
    prs: prRowsOut.length || prCaptured ? ok({ rows: prRowsOut, openCount: openCountOut }) : EMPTY,
    activity: some(activity),
    sprint: sprint ? ok(sprint) : EMPTY,
    contributors: some(contributors),
    labels: labels.rows.length ? ok(labels) : EMPTY,
  };
}
