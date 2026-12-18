// One cron trigger, several cadences, dispatched here by the minute/hour of the
// fire time (cron expressions are static UTC — the cadence lives in code, not
// in wrangler.toml). This replaced the old "0 */6 * * *" progress-only
// trigger, so the trigger count stays at three (Cloudflare bills per Worker).
//
// Background work is PER ORG (docs/history/canopy-multitenancy.md §8.3): each cadence is a JOB, a job is a list of
// units — one per (org, environment) or one per org — and `handleRepoCron` serves them by rotation
// (./dispatch.ts). A unit reads its repo and environments from the org's rows (./config.ts) and its
// credentials through `resolveCredential`; nothing here reads `GITHUB_REPO` / `REPO_ENVIRONMENTS`.
import type { PollOutcome, RepoRefreshResult, UsagePollResult, UsagePollSource } from "@shared/repo";
import type { HostingPollOutcome } from "@shared/hosting";
import type { IntegrationKind } from "@shared/integrations";
import type { Env } from "../env";
import { pruneOAuth } from "../auth/oauth";
import { recomputeAllProgress } from "../tools/progress";
import { orgEnvironment, orgEnvironments, orgPrimaryRepo, type RepoEnvConfig } from "./config";
import { run } from "../data/sql";
import { platform, systemTenant, type TenantContext } from "../data/context";
import { type Revealed, type Secret, recordSecretOutcome, resolveCredential, scrub } from "../data/secrets";
import { jobTenant, listEnvUnits, listPartUnits, listRepoUnits } from "../platform/jobs";
import { resolveGithubCredential, type GithubCredential } from "../github-app/credential";
import { importLogoForOrg } from "../integrations/logo";
import { LOGO_IMPORT_COST } from "../orgs/logo";
import { cronSubrequestBudget, newBudget, serveJob, type Unit } from "./dispatch";
import { OPEN_PR_PAGES, OPEN_PR_SYNC_PAGES, PR_CLOSE_LOOKUPS, reconcileRepo, reconcileRequests, type ReconcileResult } from "./github";
import { INSTALLATION_RECHECK_COST, recheckInstallation } from "../github-app/repos";
import { SCAN_COST } from "./scan";
import { PR_FILES_REQUESTS, PR_FILES_SYNC_REQUESTS } from "./pr-files";
import { describeSources } from "./scan-store";
import { HEALTH_ON_DEMAND_BUCKET_MS, pingHealth, pollMetricsEndpoint } from "./poll";
import { getSnapshot } from "./store";
import { expireDueHandoffs, expireDueHolds, expireDueLinks, pruneEndedHolds, pruneHandoffUploadTokens, pruneRepoCapture } from "../platform/sweeps";
import { listAllParts } from "../hosting/parts";
import { type ProviderMap, hostingPollCost, pollPart, pollParts, providerPollCost } from "../hosting/poll";
import { PROVIDERS } from "../hosting/registry";
import { expireGifts } from "../plans/gifts";
import { runAiPass, type AiPassOpts } from "../ai/pass";
import { prewarmDigests } from "../notifications/cron";

export const REPO_CRON = "*/10 * * * *";

export type { RepoRefreshResult, UsagePollResult };

// ── credentials, and what may be logged ──────────────────────────────────────
// A job reads each credential through `resolveCredential` (src/data/secrets.ts): the org's stored
// secret, else null. This module is not reachable from src/mcp.ts
// (test/secrets.mcp.test.ts), so it may resolve one; the revealed VALUE goes down to the pollers and
// to src/repo/github.ts as a parameter.

/** What this module LOGS for an arm that threw: the error's MESSAGE — never the
 *  Error object, so no stack — with every credential the unit revealed scrubbed
 *  out of it. Literal replacement, and nothing
 *  downstream cuts the string, so no cut can leave half a token behind.
 *  "These arms never throw" was the argument for logging the raw error in
 *  src/repo/github.ts too, and it was wrong there: the progress arm fetches
 *  GitHub with the service token, and a thrown fetch can quote its own
 *  `authorization` header back. */
function scrubbedLog(e: unknown, revealed: Revealed = []): string {
  return scrub(e instanceof Error ? e.message : String(e), [revealed]);
}

/** Resolve one credential for a unit and remember it in `revealed`, so every later log line and
 *  stored `last_error` of that unit is scrubbed of it. A secret that cannot be read (no key, a row
 *  that does not decrypt) is logged by KIND — the error's text is fixed and value-free — and reads
 *  as not configured: it must not cost the unit's other sources. */
async function credential(ctx: TenantContext, env: Env, kind: IntegrationKind, scope: string, revealed: Revealed[]): Promise<Secret | null> {
  try {
    const secret = await resolveCredential(ctx, kind, scope);
    if (secret) revealed.push(secret);
    return secret;
  } catch (e) {
    console.error("repo cron", "credential", kind, scrubbedLog(e, revealed), `org=${ctx.orgId}`);
    return null;
  }
}

/** The org's GitHub credential for a unit (src/github-app/credential.ts): its App installation's token,
 *  else its stored `github_token`. Remembered in
 *  `revealed` like any other; a failure to resolve reads as not configured, logged by kind. `fetchImpl`
 *  is what a mint is requested through — the unit's own (budgeted) fetch. */
async function githubCredential(ctx: TenantContext, env: Env, repo: string, revealed: Revealed[], fetchImpl: typeof fetch | undefined, now: number): Promise<GithubCredential | null> {
  try {
    const found = await resolveGithubCredential(ctx, env, { repo, fetchImpl, now });
    if (found) revealed.push(found.token);
    return found;
  } catch (e) {
    console.error("repo cron", "credential", "github", scrubbedLog(e, revealed), `org=${ctx.orgId}`);
    return null;
  }
}

/** Tell the org's integration row what a use of its credential came to (`last_used_at` /
 *  `last_error` — the Integrations screen). A `skipped` outcome used nothing; a no-op when the org
 *  has no row. Never throws — bookkeeping must not cost a job. */
async function recordOutcomes(ctx: TenantContext, kind: IntegrationKind, scope: string, outcomes: PollOutcome[], revealed: Revealed, now: number): Promise<void> {
  const failed = outcomes.find((o) => o.status === "failed");
  if (!failed && !outcomes.some((o) => o.status === "ok")) return;
  await recordSecretOutcome(ctx, kind, scope, failed ? { ok: false, message: failed.detail ?? "failed", revealed } : { ok: true }, now).catch(() => undefined);
}

/** What a source reports when its arm threw — the pollers never throw, so this
 *  should be unreachable; it names no cause on purpose (nothing unscrubbed may
 *  reach the response). */
const unexpected = (envKey: string): PollOutcome[] => [{ env: envKey, status: "failed", written: 0, detail: "unexpected error" }];

// ── the job functions: one per (org, environment), or one per org (§8.3) ─────

/**
 * The HOURLY usage poller for ONE environment of ONE org: the app's own metrics
 * endpoint (`pollMetricsEndpoint`). Its credential is `metrics_endpoint`, scope =
 * the environment key — ONE token per environment. Absent, the source
 * is `"not_configured"` and is not called (its sections stay `not_connected`);
 * otherwise it runs in a guarded arm — a throw (the poller never throws, so:
 * unreachable) is logged scrubbed and reported as `unexpected`.
 *
 * A HOST's usage (Cloudflare, Railway, Vercel, …) is not read here: every host is
 * a hosting provider, polled per part by the `:40` job (src/hosting/poll.ts).
 *
 * `now` may be ANY instant: the poller keys its window on the HOUR FLOOR of
 * `now`, and every write is `INSERT OR IGNORE` (`putMetric`, first-write-wins),
 * so an on-demand run at :37 writes the same rows the :00 tick of that hour did
 * — idempotent with the cron, in either order.
 *
 * Subrequests: at most 1.
 */
async function usageForEnv(env: Env, ctx: TenantContext, cfg: RepoEnvConfig, now: number, fetchImpl?: typeof fetch): Promise<UsagePollResult> {
  const revealed: Revealed[] = [];
  const arm = async (label: string, kind: IntegrationKind, scope: string, fn: () => Promise<PollOutcome[]>): Promise<UsagePollSource> => {
    let outcomes: PollOutcome[];
    try {
      outcomes = await fn();
    } catch (e) {
      console.error("repo cron", label, scrubbedLog(e, revealed), `org=${ctx.orgId}`);
      outcomes = unexpected(cfg.key);
    }
    await recordOutcomes(ctx, kind, scope, outcomes, revealed, now);
    return outcomes;
  };
  // The app's own metrics endpoint — active users AND product metrics (one response carries both).
  // Absent → not called, and Active users / the Product blocks stay "not connected".
  const appToken = await credential(ctx, env, "metrics_endpoint", cfg.key, revealed);
  const sapling = appToken
    ? await arm("sapling", "metrics_endpoint", cfg.key, () => pollMetricsEndpoint(ctx, appToken.reveal(), [cfg], now, fetchImpl))
    : "not_configured";
  return { sapling };
}

export type EnvJob = "health" | "usage";
export type OrgJob = "progress" | "reconcile";

/**
 * ONE (org, environment) job — the unit the cron dispatches by rotation, and what a queue consumer
 * would call unchanged. `health` = the environment's two pings (no credential); `usage` = its hourly
 * metrics poll (`usageForEnv`). An environment deleted since the dispatcher listed it is a no-op.
 * TOTAL: a failure is logged here, scrubbed, with the org id — it never reaches the dispatcher.
 */
export async function runEnvJob(env: Env, orgId: string, envKey: string, job: EnvJob, now: number, fetchImpl?: typeof fetch): Promise<void> {
  try {
    const ctx = systemTenant(platform(env, "system"), orgId, "system");
    const cfg = await orgEnvironment(ctx, envKey);
    if (!cfg) return;
    // A dead target costs one data point, never the cron — pingHealth itself never throws.
    if (job === "health") await pingHealth(ctx, [cfg], now, fetchImpl);
    else await usageForEnv(env, ctx, cfg, now, fetchImpl);
  } catch (e) {
    console.error("repo cron", job, scrubbedLog(e), `org=${orgId}`);
  }
}

/** What ONE org's on-demand refresh may spend on outbound `fetch` (D1 does not count) — `runRepoRefresh`'s ceiling.
 *  Trov runs on Workers Paid (1,000 subrequests an invocation; the cron budgets 900 — ./dispatch.ts); this was the
 *  free plan's 50 until repo setups' compares (the promotion chain, not shipped, out of step, releases) pushed a
 *  five-environment org past it. 100 keeps Poll now a tenth of the invocation's allowance and fits N ≤ 11. */
export const SUBREQUEST_CAP = 100;
/** `runRepoRefresh`'s worst case for N environments: health 2N + usage N + reconcile (`reconcileRequests`:
 *  16 + 2N + max(2, N) + 6 + 2 + 9 — the promotion chain and the facts arms (repo setups Phase B), the releases
 *  arm (Phase F) and the PR-files arm (Phase E, three PRs' 3 pages)). 45 for two; 99 at N = 11; 105 at N = 12.
 *  (An org on the GitHub App may spend one more, minting its installation token: 100 at N = 11, still inside the
 *  cap.) */
export const refreshSubrequests = (n: number): number => 3 * n + reconcileRequests(n);
/** The one fixed phrase `github.failed` carries when the arm was not run — and every hosting part's
 *  `detail` when the hosting arm was not. */
export const BUDGET_SKIP = "skipped: would exceed the subrequest budget";

export interface ReconcileJobOpts {
  fetchImpl?: typeof fetch;
  /** A test seam: every arm of the real one is guarded, so the "unexpected error" path cannot be reached through it. */
  reconcile?: typeof reconcileRepo;
  /** The log prefix — which caller's run this was. */
  label?: string;
  /** "Poll now" only: skip (and say so, `BUDGET_SKIP`) when the whole refresh would not fit `SUBREQUEST_CAP`. */
  budgetSkip?: boolean;
  /** The repo scan arm (src/repo/scan.ts, ≤ `SCAN_COST`): on by default (the cron's `:20` unit, Sync GitHub); "Poll
   *  now" turns it off — an admin has Scan again, and the refresh's `SUBREQUEST_CAP` budget stays as it was. */
  scan?: boolean;
}

/**
 * The org's GitHub reconcile (`reconcileRepo`): its PRIMARY repo, read with its GitHub credential
 * (`githubCredential` — the App installation's token, else its `github_token`).
 * The cron's `:20` unit, "Poll now"'s GitHub arm and Sync GitHub's closing reconcile all call THIS.
 * `null` = not configured (no primary repo, or no credential): nothing was read and nothing is logged.
 * Never throws for a system or session caller: an unexpected throw is logged scrubbed and reported
 * as `failed: ["unexpected error"]` (reconcile's own arms never throw out of it — they land in
 * `failed` by NAME). `reconcileRequests(N)` subrequests worst case for N environments — plus ONE when the org is on
 * the App and its installation token has to be minted (at most once an hour per isolate; `GITHUB_MINT_COST`).
 */
export async function runReconcileJob(env: Env, caller: TenantContext, now: number = Date.now(), opts: ReconcileJobOpts = {}): Promise<ReconcileResult | null> {
  const ctx = jobTenant(env, caller);
  const label = opts.label ?? "repo cron";
  const revealed: Revealed[] = [];
  try {
    const repo = await orgPrimaryRepo(ctx);
    const gh = repo ? await githubCredential(ctx, env, repo.repo, revealed, opts.fetchImpl, now) : null;
    if (!repo || !gh) return null;
    const envs = await orgEnvironments(ctx);
    if (opts.budgetSkip && refreshSubrequests(envs.length) > SUBREQUEST_CAP) return { written: 0, unchanged: 0, failed: [BUDGET_SKIP] };
    // The scan's connected hosts are resolved lazily — only when the tree changed (`describeSources`, D1 only).
    const scan = opts.scan === false ? undefined : { describe: () => describeSources(env, ctx, opts.fetchImpl, now) };
    // The PR-files arm's allowance: Poll now keeps `reconcileRequests`' own (inside `SUBREQUEST_CAP`); the cron's
    // unit and Sync GitHub — the callers that scan — read up to ten PRs (`reconcileCost` counts the difference).
    // So do the open-PR pages and the closed-PR lookups (src/repo/github.ts `ReconcileLimits`).
    const limits = scan ? { prFiles: PR_FILES_SYNC_REQUESTS, openPrPages: OPEN_PR_SYNC_PAGES, prCloseLookups: PR_CLOSE_LOOKUPS } : {};
    const res = await (opts.reconcile ?? reconcileRepo)(ctx, { token: gh.token.reveal(), repo: repo.repo, fetchImpl: gh.fetch(opts.fetchImpl) }, envs, now, scan, limits);
    if (res.failed.length) console.error(`${label} reconcile: arms failed`, res.failed, `org=${ctx.orgId}`);
    // `failed` is arm NAMES — nothing an upstream wrote — so it is safe to keep as the last error.
    await gh.recordOutcome(res.failed.length ? { ok: false, message: `reconcile: arms failed: ${res.failed.join(", ")}`, revealed } : { ok: true }, now);
    return res;
  } catch (e) {
    console.error(label, "reconcile", scrubbedLog(e, revealed), `org=${ctx.orgId}`);
    return { written: 0, unchanged: 0, failed: ["unexpected error"] };
  }
}

/**
 * ONE org-level job. `progress` = the sprint-progress backstop (`recomputeAllProgress`); `reconcile`
 * = `runReconcileJob`. Both read the org's primary repo with its `github_token`; an org missing
 * either is skipped without a word. TOTAL, like `runEnvJob`.
 */
export async function runOrgJob(env: Env, orgId: string, job: OrgJob, now: number, fetchImpl?: typeof fetch): Promise<void> {
  const ctx = systemTenant(platform(env, "system"), orgId, "system");
  if (job === "reconcile") {
    // reconcileRepo already covers drift and branches as arms (and writes
    // env_heads) — calling refreshDrift/refreshBranches here too would double
    // the requests, not add coverage.
    // First, what the App's webhook may have left wrong (a suspension lifted, repositories changed in an order the
    // events could not say) — GitHub's own answer, at most `INSTALLATION_RECHECK_COST` requests. TOTAL.
    await recheckInstallation(ctx, env, { fetchImpl, now });
    await runReconcileJob(env, ctx, now, { fetchImpl });
    // The org's image follows its primary repository's owner (src/orgs/logo.ts): imported here so it
    // arrives for an org connected before the image existed, and refreshes when the owner changes
    // their avatar. Never over an uploaded one; TOTAL; at most `LOGO_IMPORT_COST` requests; and, like
    // the reconcile itself, nothing is asked for an org that has no GitHub token.
    await importLogoForOrg(env, platform(env, "system"), ctx, { fetchImpl, tokenOnly: true });
    return;
  }
  const revealed: Revealed[] = [];
  try {
    const repo = await orgPrimaryRepo(ctx);
    const gh = repo ? await githubCredential(ctx, env, repo.repo, revealed, fetchImpl, now) : null;
    if (!repo || !gh) return;
    await recomputeAllProgress(ctx, { token: gh.token.reveal(), repo: repo.repo, fetchImpl: gh.fetch(fetchImpl) });
    await gh.markUsed(now);
  } catch (e) {
    console.error("repo cron", job, scrubbedLog(e, revealed), `org=${orgId}`);
  }
}

/**
 * ONE (org, environment, part) job — the `hosting` unit the cron dispatches at `:40`, and what a
 * queue consumer would call unchanged. Re-reads the part as that org's system tenant (its settings and
 * provider as they are NOW — a part re-pointed or removed since the dispatcher listed it is polled as it
 * is, or not at all) and hands it to `pollPart` (src/hosting/poll.ts), which resolves the provider's
 * credential, polls, validates, stores and records the outcome. TOTAL, like `runEnvJob`: `pollPart` never
 * throws, and a failed read of the part is logged here, scrubbed, with the org id.
 */
export async function runPartJob(
  env: Env, orgId: string, envKey: string, partKey: string, now: number, fetchImpl?: typeof fetch, providers: ProviderMap = PROVIDERS,
): Promise<void> {
  try {
    const ctx = systemTenant(platform(env, "system"), orgId, "system");
    const part = (await listAllParts(ctx)).find((p) => p.env === envKey && p.key === partKey);
    if (!part) return;
    await pollPart(env, ctx, part, now, fetchImpl, providers);
  } catch (e) {
    console.error("repo cron", "hosting", scrubbedLog(e), `org=${orgId}`);
  }
}

// ── on demand, for ONE org (the admin routes) ────────────────────────────────

/** What an environment WITHOUT its own credential reads as once another environment of the org has
 *  one — the source is then configured, and this environment was skipped. */
const NO_TOKEN: Record<keyof UsagePollResult, string> = { sapling: "no metrics token" };

/**
 * The org's usage poller, on demand — the admin-only `POST /admin/poll-usage`
 * ("Poll usage now") and "Poll now"'s usage arm. It runs the cron's OWN `usage`
 * job (`usageForEnv`) for each of the org's environments in turn — ONE function,
 * so an on-demand run is the cron's own run, with its outcomes handed back
 * instead of only logged: per source, one `PollOutcome` per environment, or
 * `"not_configured"` when NO environment has that credential.
 *
 * `caller` names the org — an admin's session context, or a system one; the job runs as that org's
 * system tenant (`jobTenant`, which refuses a bearer context). The ROUTE decides who may ask.
 *
 * Subrequests: the app's metrics N for N environments (2 today), no health
 * pings. A host's usage is the `hosting` arm's (`runRepoRefresh`).
 *
 * The result carries outcomes and NEVER a token, a header or an account id: a
 * `detail` is a poller's scrubbed, truncated message, or a few fixed words.
 */
export async function runUsagePolls(env: Env, caller: TenantContext, now: number, fetchImpl?: typeof fetch): Promise<UsagePollResult> {
  const ctx = jobTenant(env, caller);
  const envs = await orgEnvironments(ctx);
  const per: UsagePollResult[] = [];
  for (const cfg of envs) per.push(await usageForEnv(env, ctx, cfg, now, fetchImpl));
  const merged = (source: keyof UsagePollResult): UsagePollSource => {
    if (per.every((r) => r[source] === "not_configured")) return "not_configured";
    return per.flatMap((r, i): PollOutcome[] => {
      const one = r[source];
      return one === "not_configured" ? [{ env: envs[i].key, status: "skipped", written: 0, detail: NO_TOKEN[source] }] : one;
    });
  };
  return { sapling: merged("sapling") };
}

/**
 * What the Repo dashboard POLLS for, refreshed on demand for ONE org — the
 * function behind the admin's "Poll now" (`POST /admin/poll`). Four sources, in
 * this order, each in its OWN guarded arm (a failure in one never skips another):
 *
 *   health   `pingHealth`, stamped to the SECOND (see `HEALTH_ON_DEMAND_BUCKET_MS`
 *            — floored to the cron's bucket, or even to its minute, a
 *            first-write-wins reading is dropped). `"not_configured"` with no
 *            environment.
 *   usage    `runUsagePolls` — the app's metrics.
 *   hosting  the hosting providers (src/hosting/poll.ts `pollParts`): every
 *            part, one `HostingPollOutcome` each — the `:40` job's own
 *            function. The key is in the result ONLY when the org has a part.
 *            Budget below.
 *   github   `runReconcileJob`: checks, runs, branches, drift, open
 *            PRs, env heads, the `canopy/*` commit statuses and PR reviews.
 *            `"not_configured"` without a primary repo AND a `github_token`; an
 *            unexpected throw → `failed: ["unexpected error"]`.
 *
 * THE CRON DOES NOT CALL THIS. `handleRepoCron` below spreads one heavy job per
 * tick; this function fits one invocation only because it leaves the unbounded
 * one out. The on-demand budget, counted from the code: health 2N + usage N +
 * reconcile (`reconcileRequests(N)`) = **`refreshSubrequests(N)`** subrequests — 45 for two environments,
 * and `SUBREQUEST_CAP` (100) caps it at **N ≤ 11** (99; N = 12 is 105). Past that the
 * GITHUB arm is SKIPPED and says so (`BUDGET_SKIP`) rather than risk the whole
 * invocation dying half-way — health and usage (3N) still run. The formula is
 * the worst case on purpose: it does not discount an unconfigured poller.
 * The HOSTING arm costs Σ `pollCost` over the org's parts (each provider's
 * declared worst case; `DEFAULT_HOSTING_COST` = 5 when unusable), and runs
 * only when the WHOLE refresh still fits: refreshSubrequests(N) + 1 (a mint) + Σ pollCost ≤ `SUBREQUEST_CAP`.
 * GitHub keeps its reservation — its own check above is unchanged, so a
 * hosting part can never cost an org its reconcile — and otherwise EVERY part
 * reads `skipped` with `BUDGET_SKIP` (nothing is fetched). For two environments
 * that leaves 54 subrequests for hosting.
 *
 * Deliberately NOT here:
 *   `recomputeAllProgress`  UNBOUNDED — one request per issue number of every
 *                           array-ref sprint; it is the reason the cron gives it
 *                           a tick of its own, and it feeds the Roadmap, not
 *                           this dashboard.
 *   `pruneRepoCapture`      maintenance, not a refresh — nothing on screen
 *                           changes because old rows were deleted.
 *   `runBackfill`/summaries that is "Sync GitHub": My Work's capture, with its
 *                           own summary allowance. It is ALSO the only
 *                           non-webhook writer of the `events` issue snapshots,
 *                           so the Overview's Open issues / Open bugs tiles and
 *                           deltas, Planning's issues by label and the feed's
 *                           issue lines do NOT move on a poll — they refresh
 *                           with Sync GitHub. The button's title says so.
 *
 * The result carries outcomes and NEVER a token, a header or an account id:
 * health details are fixed words, usage details are the poller's scrubbed
 * messages, and `github.failed` is arm names or one of two fixed phrases.
 */
export async function runRepoRefresh(
  env: Env, caller: TenantContext, now: number, fetchImpl?: typeof fetch, reconcile: typeof reconcileRepo = reconcileRepo,
  providers: ProviderMap = PROVIDERS,
): Promise<RepoRefreshResult> {
  const ctx = jobTenant(env, caller);
  const envs = await orgEnvironments(ctx);

  let health: UsagePollSource = "not_configured";
  if (envs.length) {
    try {
      health = await pingHealth(ctx, envs, now, fetchImpl, HEALTH_ON_DEMAND_BUCKET_MS);
    } catch (e) {
      console.error("repo refresh", "health", scrubbedLog(e), `org=${ctx.orgId}`);
      health = unexpected("*");
    }
  }

  let usage: UsagePollResult;
  try {
    usage = await runUsagePolls(env, ctx, now, fetchImpl);
  } catch (e) {
    // Unreachable today (the usage arms scrub their own logs; only the environment read can throw)
    // — the message is logged with every secret scrubbed all the same.
    console.error("repo refresh", "usage", scrubbedLog(e), `org=${ctx.orgId}`);
    usage = { sapling: unexpected("*") };
  }

  // Hosting: present only when the org HAS a part. `pollPart` never throws, so the one thing that
  // can is the parts read itself — then there is no part to report on, and the key is left out (logged).
  let hosting: HostingPollOutcome[] | undefined;
  try {
    const parts = await listAllParts(ctx);
    if (parts.length) {
      hosting = refreshSubrequests(envs.length) + GITHUB_MINT_COST + hostingPollCost(parts, providers) > SUBREQUEST_CAP
        ? parts.map((p) => ({ env: p.env, part: p.key, provider: p.provider, status: "skipped" as const, written: 0, detail: BUDGET_SKIP }))
        : await pollParts(env, ctx, parts, now, fetchImpl, providers);
    }
  } catch (e) {
    console.error("repo refresh", "hosting", scrubbedLog(e), `org=${ctx.orgId}`);
  }

  const github = (await runReconcileJob(env, ctx, now, { fetchImpl, reconcile, label: "repo refresh", budgetSkip: true, scan: false })) ?? "not_configured";

  return { health, ...usage, ...(hosting ? { hosting } : {}), github };
}

// ── the refresh lock ─────────────────────────────────────────────────────────
/** A `repo_snapshots` row, NOT a dashboard section: `{ by, at }` while a refresh
 *  runs — one per ORG (the key is `(org_id, kind)`). Every write the refresh makes
 *  is idempotent, so two overlapping runs are CORRECT — the lock only stops a
 *  pile-up (two admins, a double click from two tabs) from spending the
 *  subrequest budget twice for nothing. */
export const REFRESH_LOCK = "refresh_lock";
/** How long a lock is honoured. It outlives the REALISTIC worst case — a
 *  refresh is seconds when GitHub answers, and even with every poller hanging
 *  to its timeout (≈ 64 s for two environments) plus a slow reconcile it stays
 *  well inside three minutes — but NOT the theoretical one: every fetch is
 *  bounded (8–15 s each), and 23 GitHub reads all timing out is ≈ 6 minutes.
 *  So a run CAN overrun its lock, and then a second run may start beside it.
 *  Correctness holds: every write is idempotent, and the overrun run's release
 *  is a no-op because the row's `json` is no longer its own. Only budget is
 *  wasted. A lock older than this is otherwise a run that died without its
 *  `finally`, and is ignored. */
export const REFRESH_LOCK_MS = 180_000;

export type LockedRefresh =
  | { ok: true; result: RepoRefreshResult }
  | { ok: false; since: string };

/**
 * `runRepoRefresh` behind the caller's ORG's lock. Taking it is ONE statement —
 * an upsert that only overwrites a row older than `REFRESH_LOCK_MS` — so two
 * callers racing cannot both win; `changes = 0` means a live lock stands, and
 * the caller gets its `since` without running anything. Released in a `finally`
 * (so a thrown arm cannot strand it), and only when the row is still OURS: a run
 * that outlived its own lock (see `REFRESH_LOCK_MS` — possible, merely wasteful)
 * must not delete the lock of the run that replaced it.
 */
export async function runLockedRepoRefresh(env: Env, caller: TenantContext, by: string, now: number, fetchImpl?: typeof fetch, refresh: typeof runRepoRefresh = runRepoRefresh): Promise<LockedRefresh> {
  const ctx = jobTenant(env, caller);
  const at = new Date(now).toISOString();
  const mine = JSON.stringify({ by, at });
  const staleBefore = new Date(now - REFRESH_LOCK_MS).toISOString();
  const took = await run(ctx,
    `INSERT INTO repo_snapshots (org_id, kind, json, computed_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(org_id, kind) DO UPDATE SET json = excluded.json, computed_at = excluded.computed_at
     WHERE repo_snapshots.computed_at <= ?`,
    ctx.orgId, REFRESH_LOCK, mine, at, staleBefore);
  if (!took.meta.changes) {
    const held = await getSnapshot<{ at?: unknown }>(ctx, REFRESH_LOCK);
    return { ok: false, since: held?.computedAt ?? at };
  }
  try {
    return { ok: true, result: await refresh(env, ctx, now, fetchImpl) };
  } finally {
    await run(ctx, `DELETE FROM repo_snapshots WHERE org_id = ? AND kind = ? AND json = ?`, ctx.orgId, REFRESH_LOCK, mine).catch(() => undefined);
  }
}

// ── the dispatcher ───────────────────────────────────────────────────────────

/** Worst-case subrequests of one unit, per job — what the rotation budgets with (./dispatch.ts). */
export const HEALTH_COST = 2;                                   // the two pings (a redirect costs one more: the budget's headroom)
export const USAGE_COST = 1;                                    // the app's metrics
/** An installation token's mint: one POST, when the isolate holds no fresh one (src/github-app/api.ts). */
export const GITHUB_MINT_COST = 1;
/** `reconcileRepo`'s `reconcileRequests(N)` (16 + 2N + the promotion chain's max(2, N) + the facts arms' 6 + the
 *  releases arm's `RELEASES_RECONCILE_COST` + the PR-files arm's `PR_FILES_REQUESTS`, widened here to
 *  `PR_FILES_SYNC_REQUESTS`; the open-PR list widened to `OPEN_PR_SYNC_PAGES` pages, and `PR_CLOSE_LOOKUPS`)
 *  and its repo scan (`SCAN_COST`, src/repo/scan.ts), plus the org image's import that rides the same unit
 *  (`runOrgJob`), a mint, and the App binding's recheck (`INSTALLATION_RECHECK_COST`, src/github-app/repos.ts). */
export const reconcileCost = (envs: number): number =>
  reconcileRequests(envs) + (PR_FILES_SYNC_REQUESTS - PR_FILES_REQUESTS) + (OPEN_PR_SYNC_PAGES - OPEN_PR_PAGES) + PR_CLOSE_LOOKUPS
  + SCAN_COST + LOGO_IMPORT_COST + GITHUB_MINT_COST + INSTALLATION_RECHECK_COST;
/** `recomputeAllProgress` is UNBOUNDED (one request per issue number of every array-ref sprint), so
 *  this is an ESTIMATE for deciding whether another org may start; what a unit really spent is
 *  counted (`Budget.spent`), so one large org shortens the slice instead of overrunning it. */
export const PROGRESS_COST_ESTIMATE = 40;

/**
 * The repo trigger's dispatcher. REPO_CRON gives six ticks an hour and the jobs
 * are spread ACROSS them — ONE heavy job per invocation, never stacked — and
 * each job runs for EVERY active org, a unit at a time, by rotation:
 *
 *   every tick   `health` — one unit per (org, environment): 2 pings
 *                (`pingHealth`), 4 for two environments — and the handoff
 *                and agent-link expiry sweeps (`expireDueHandoffs`,
 *                `expireDueLinks`, D1 only, cross-org), the resource holds'
 *                (`expireDueHolds`, `pruneEndedHolds`, the same way), and
 *                the end of gifted plans (`expireGifts`, D1 only: an org whose
 *                gift has lapsed moves to Free — src/plans/gifts.ts).
 *   :00          `usage` — one unit per (org, environment), and NOTHING else
 *                may run on this tick: the app's own metrics endpoint
 *                (`pollMetricsEndpoint`, 1 GET, `redirect: "manual"`, so never a
 *                second hop), skipped entirely when the org has no credential
 *                for it (`usageForEnv`). So this tick is 3 requests per
 *                environment with its pings: 6 for SaplingLearn's two. Wall
 *                clock, everything hanging: 8s health (concurrent) + 8s
 *                metrics per environment, all of it I/O wait, not CPU. A
 *                host's usage is the `:40` job's (below).
 *   :10 (h%6)    `progress` — one unit per org with a primary repo:
 *                `recomputeAllProgress`, UNBOUNDED (`fetchGithubRefProgress`
 *                issues one request per issue number of every array-ref
 *                sprint), so it gets an invocation to itself.
 *   :20 (h%6)    `reconcile` — one unit per org with a primary repo:
 *                `reconcileRepo`, worst case `reconcileRequests(N)` requests
 *                for N environments (28 for two): 2 PR lists + 1 pre-capture
 *                commit window + 1 workflow-run list + ≤5 job lookups + 1
 *                commit-status list + 1 GraphQL reviews + 5 GraphQL branch
 *                pages + 2 per environment (head commit, head checks) + the
 *                promotion chain's max(2, N) compares + the facts arms' 6
 *                (not shipped, out of step). With the tick's own pings: + 2N.
 *   :30 (h%6)    `pruneRepoCapture` + `pruneOAuth` — D1 only, cross-org sweeps.
 *   :40          `hosting` — one unit per (org, environment, part)
 *                (`listPartUnits`; key `<org>/<env>/<part>`), every hour: the
 *                hosting providers (src/hosting/poll.ts `pollPart` via
 *                `runPartJob`). A unit costs its provider's declared worst case,
 *                `pollCost` (`DEFAULT_HOSTING_COST` = 5 when unusable) — and
 *                nothing at all when the org has no credential for that provider
 *                (`pollPart` skips before any fetch). The tick that only pinged
 *                health before: the providers' own window settles 15 minutes
 *                after the hour (`pollWindow`, src/hosting/http.ts), so :40 reads
 *                hours that have closed, and it is the one hourly slot free of
 *                every other job. The part list is read FIRST: with no part
 *                anywhere there is no heavy job, and health keeps the whole tick.
 *
 * THE BUDGET. One invocation may spend `cronSubrequestBudget(env)` (900 unless `TROV_CRON_SUBREQUEST_BUDGET` says) outbound
 * requests (and `CRON_WALL_BUDGET_MS` of wall clock) — ./dispatch.ts. `health`
 * goes first and, on a tick that also has a heavy job, may use at most HALF, so
 * neither can starve the other (at :40 that half applies only when some org HAS
 * a part to poll); each job resumes after the unit its previous
 * invocation stopped at (`cron_cursor`). With one org and two environments every
 * tick serves every unit and the cursor is never written.
 *
 * ISOLATION. A unit runs as its own org's system tenant, with its own org's
 * credentials, in its own guarded arm: its failure is logged (scrubbed, with the
 * org id) and recorded on THAT org's integration row, and the loop moves on. An
 * org with no environment and no repo has no unit: it costs nothing and logs
 * nothing. A suspended org is not listed. Nothing throws out of here.
 *
 * THE AI PASS (src/ai/pass.ts) runs on every tick with no heavy job, after the
 * health pings, on what they left of the same budget.
 *
 * `limit` is the invocation's subrequest budget — a parameter only so a test can
 * make it small enough to watch the rotation; `aiPass` likewise hands the pass a
 * test's job registry, and `providers` lets a test run the hosting job against a
 * fake provider.
 */
export async function handleRepoCron(
  env: Env, scheduledTime: number, fetchImpl?: typeof fetch, limit: number = cronSubrequestBudget(env), aiPass: AiPassOpts = {},
  providers: ProviderMap = PROVIDERS,
): Promise<void> {
  const when = new Date(scheduledTime);
  const minute = when.getUTCMinutes();
  const hour = when.getUTCHours();
  const p = platform(env, "system");
  const budget = newBudget(fetchImpl, limit);
  const safely = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      console.error("repo cron", label, scrubbedLog(e));
    }
  };
  // The :40 job's units are listed BEFORE health is served: whether the tick has a heavy job at all —
  // and so whether health is held to half the budget — depends on there being a part to poll.
  let partUnits: (Unit & { envKey: string; partKey: string })[] = [];
  if (minute === 40) {
    await safely("hosting units", async () => {
      partUnits = (await listPartUnits(p)).map((u) => ({
        key: `${u.org_id}/${u.env_key}/${u.part_key}`, orgId: u.org_id, envKey: u.env_key, partKey: u.part_key,
        cost: providerPollCost(providers, u.provider),
      }));
    });
  }
  const heavy: "usage" | "hosting" | OrgJob | null = minute === 0 ? "usage"
    : minute === 40 ? (partUnits.length ? "hosting" : null)
    : hour % 6 !== 0 ? null
    : minute === 10 ? "progress" : minute === 20 ? "reconcile" : null;

  // Every tick: the health pings of every (org, environment).
  let envUnits: (Unit & { envKey: string })[] = [];
  await safely("health", async () => {
    envUnits = (await listEnvUnits(p)).map((u) => ({ key: `${u.org_id}/${u.key}`, orgId: u.org_id, envKey: u.key, cost: HEALTH_COST }));
    await serveJob(p, "health", envUnits, budget, heavy ? limit / 2 : limit,
      (u) => runEnvJob(env, u.orgId, u.envKey, "health", scheduledTime, budget.fetch));
  });
  // Every tick: pending handoffs past their expires_at flip to expired — in EVERY org (a cross-org,
  // write-only sweep on the platform context, §4.4). D1 only (no subrequest), so it adds nothing to
  // any tick's budget, and it runs BEFORE the :00 early return so no hour is skipped.
  await safely("handoff expiry", () => expireDueHandoffs(p, scheduledTime));
  // …and agent links past their time, the same way (0078_agent_links: a draft 1 h, a request 24 h, an open link
  // 7 days or 12 h with neither side seen).
  await safely("link expiry", () => expireDueLinks(p, scheduledTime));
  // …and resource holds (0095_resource_holds): a lease that ran out, a wait past its hour; ended rows go after 7 days.
  await safely("hold expiry", () => expireDueHolds(p, scheduledTime));
  await safely("hold retention", () => pruneEndedHolds(p, scheduledTime));
  // And the handoff upload tokens whose 5 minutes are over (0080): each holds a pending handoff's text.
  await safely("handoff upload tokens", () => pruneHandoffUploadTokens(p, scheduledTime));
  // Every tick too: a plan given for free until a date ends (0048_plan_gifts, src/plans/gifts.ts) — each
  // org whose gift has lapsed moves to Free, nothing deleted. One read of `orgs`, then one guarded batch
  // per lapsed org; D1 only, and almost always nothing to do. It never throws and is safe to run late.
  await safely("plan gifts", async () => {
    const swept = await expireGifts(p, scheduledTime);
    if (swept.failed) console.error("repo cron", "plan gifts", `${swept.failed} failed; the next tick retries`);
  });
  // The tick before the hour (`:50`, never a heavy one): the brief pre-warm — the AI router marks, URGENT, the
  // `person` scope of everyone whose digest is due at the coming hour (src/notifications/cron.ts), so the pass
  // below writes their brief before the `:00` send. D1 only.
  if (minute === 50 && heavy === null) await safely("digest prewarm", () => prewarmDigests(env, when));
  // Every tick with no heavy job: the AI pass (src/ai/pass.ts, docs/architecture/ai.md), AFTER the health
  // pings and on what they left of the SAME budget — at most `AI_RUNS_PER_TICK` Haiku calls and
  // `JEV_CALLS_PER_TICK` Jev requests across every org. Its job registry is empty today, so it returns before
  // reading anything. A heavy tick (the usage polls, progress, reconcile) keeps its invocation to itself.
  if (heavy === null) await safely("ai pass", () => runAiPass(env, budget, { now: when, ...aiPass }));

  if (heavy === "usage") {
    // The hourly poll — and NOTHING else may join this tick: the slot exists
    // so it gets an invocation of its own. The outcomes are for the on-demand
    // route; the poller already logs every failure, so the cron logs nothing new.
    await safely("usage polls", () => serveJob(p, "usage", envUnits.map((u) => ({ ...u, cost: USAGE_COST })), budget, limit,
      (u) => runEnvJob(env, u.orgId, u.envKey, "usage", scheduledTime, budget.fetch)));
    return;
  }

  if (heavy === "hosting") {
    // The hosting providers, every hour at :40 — a unit per part, by rotation, after health's
    // half. Each unit logs its own failures (`pollPart`); nothing else runs on this tick.
    await safely("hosting polls", () => serveJob(p, "hosting", partUnits, budget, limit,
      (u) => runPartJob(env, u.orgId, u.envKey, u.partKey, scheduledTime, budget.fetch, providers)));
    return;
  }

  if (hour % 6 !== 0) return;

  // The progress backstop this trigger has always run (:10) and the GitHub reconcile (:20) — each on
  // its own invocation, for every org with a primary repo.
  if (heavy) {
    await safely(heavy, async () => {
      const units = (await listRepoUnits(p)).map((u) => ({ key: u.org_id, orgId: u.org_id, cost: heavy === "reconcile" ? reconcileCost(u.envs) : PROGRESS_COST_ESTIMATE }));
      await serveJob(p, heavy, units, budget, limit, (u) => runOrgJob(env, u.orgId, heavy, scheduledTime, budget.fetch));
    });
  }

  if (minute === 30) {
    // The two retention sweeps are, like the handoff expiry above, deliberately CROSS-ORG and
    // write-only (§4.4's allowlist): they take the platform context, not one org's.
    await safely("prune", () => pruneRepoCapture(p, scheduledTime));
    // MCP OAuth housekeeping rides the same D1-only tick: spent codes, dead tokens,
    // never-used client registrations. Grants are never deleted.
    await safely("oauth-prune", () => pruneOAuth(p, scheduledTime));
  }
}
