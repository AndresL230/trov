// The platform's view of BACKGROUND work (docs/history/canopy-multitenancy.md §8.3, §8.5): which orgs there are to
// run a job for, which org a webhook delivery belongs to, and where each job's rotation stands. These
// are the only cross-org reads a background entry point makes — they return ids and a repo name, never
// content and never a secret — and everything after them runs as ONE org's system tenant. The reads of
// `org_repos` / `org_environments` / `org_github_installations` / `org_environment_parts` /
// `org_hosting_connections` are declared in test/data-layer.static.test.ts (PLATFORM_ALLOW).
//
// A SUSPENDED org (0042_organizations) is absent from every list here: its crons do not run and its hooks read as
// unknown, exactly as it resolves for no member (src/data/context.ts). So is a SAMPLE workspace (0087_sample_orgs,
// src/orgs/sample.ts): its content is made up and stored once, so no job — digests, health pings, pollers, the
// reconcile, the hosting job, the AI pass — ever runs for it, and nothing calls GitHub, a host or the mail sender.
import type { Env } from "../env";
import { platform, systemTenant, type PlatformContext, type TenantContext } from "../data/context";
import { all, chunked, first, nowIso, ph, run } from "../data/platform-sql";
import { orgLive, orgSuspended } from "../data/suspension";
import { orgActive, orgArchived } from "../data/archive";

/** Every org that is WORKING — not suspended, not archived (0094_org_archive), not a sample — by id: the digest
 *  cron's list. An archived org is skipped by every job for the same reason a suspended one is: nothing may be
 *  written to it, and nobody is working in it. */
export async function listActiveOrgIds(p: PlatformContext): Promise<string[]> {
  return (await all<{ id: string }>(p, `SELECT id FROM orgs WHERE ${orgActive()} AND sample = 0 ORDER BY id`)).map((r) => r.id);
}

export interface EnvUnit { org_id: string; key: string }

/** One row per (org, environment) of every active org, each org's in `position` order: the units of
 *  the `health` and `usage` jobs. An org with no environment contributes nothing — it costs the cron
 *  no statement of its own. */
export function listEnvUnits(p: PlatformContext): Promise<EnvUnit[]> {
  return all<EnvUnit>(p,
    `SELECT e.org_id, e.key FROM org_environments e JOIN orgs o ON o.id = e.org_id
      WHERE ${orgActive("o")} AND o.sample = 0 ORDER BY e.org_id, e.position`);
}

export interface RepoUnit { org_id: string; envs: number }

/** One row per active org that has a PRIMARY repo: the units of the `progress` and `reconcile` jobs.
 *  `envs` is the org's environment count — what the reconcile's subrequest cost is sized by. */
export function listRepoUnits(p: PlatformContext): Promise<RepoUnit[]> {
  return all<RepoUnit>(p,
    `SELECT r.org_id, (SELECT COUNT(*) FROM org_environments e WHERE e.org_id = r.org_id) AS envs
       FROM org_repos r JOIN orgs o ON o.id = r.org_id
      WHERE r.is_primary = 1 AND ${orgActive("o")} AND o.sample = 0 ORDER BY r.org_id`);
}

export interface PartUnit { org_id: string; env_key: string; part_key: string; provider: string }

/** One row per STORED part (`org_environment_parts`, 0057_hosting_providers) of every active org — the
 *  units of the `hosting` job — in org, environment `position`, part `position` order, so the rotation
 *  is stable from tick to tick. A legacy Cloudflare / Railway part has no row here (it is the
 *  environment's own columns, polled by `usage`), so an org without a stored part contributes nothing.
 *  `provider` is what the cron sizes the unit's subrequest cost by (the registry's `pollCost`). */
export function listPartUnits(p: PlatformContext): Promise<PartUnit[]> {
  return all<PartUnit>(p,
    `SELECT pt.org_id, pt.env_key, pt.part_key, pt.provider FROM org_environment_parts pt
       JOIN org_environments e ON e.org_id = pt.org_id AND e.key = pt.env_key
       JOIN orgs o ON o.id = pt.org_id
      WHERE ${orgActive("o")} AND o.sample = 0 ORDER BY pt.org_id, e.position, pt.position, pt.part_key`);
}

export interface HookRepo { id: string; org_id: string; repo_full_name: string; is_primary: number }
const HOOK_COLS = `r.id, r.org_id, r.repo_full_name, r.is_primary`;

/** The repo a per-org webhook URL names (`/webhook/github/<org_repos.id>`), or null. */
export function hookRepo(p: PlatformContext, hookId: string): Promise<HookRepo | null> {
  return first<HookRepo>(p,
    `SELECT ${HOOK_COLS} FROM org_repos r JOIN orgs o ON o.id = r.org_id WHERE r.id = ? AND ${orgActive("o")} AND o.sample = 0`, hookId);
}

// ── the GitHub App: which orgs an installation is connected to (0043_github_app, 0053_installation_repos) ──

export interface InstallationOrg { org_id: string; org_slug: string; org_suspended: number; org_archived: number }

/**
 * The orgs that hold a LIVE binding of GitHub installation `installationId`, oldest binding first — the
 * App webhook's lookup, before any org is known. One installation is one GitHub account, and several
 * orgs may bind it (0053). It returns each org and whether it is
 * suspended, nothing else: the binding itself is then read as that org's tenant
 * (src/github-app/store.ts). A suspended org's binding IS returned (flagged): an uninstall on GitHub
 * must still end it — a delivery to CAPTURE is dropped by the caller. An ARCHIVED org's is returned and
 * flagged the same way (0094_org_archive): its bindings still have to be ended, and it captures nothing.
 */
export function installationOrgs(p: PlatformContext, installationId: number): Promise<InstallationOrg[]> {
  return all<InstallationOrg>(p,
    `SELECT i.org_id, o.slug AS org_slug, (${orgSuspended("o")}) AS org_suspended, (${orgArchived("o")}) AS org_archived
       FROM org_github_installations i JOIN orgs o ON o.id = i.org_id
      WHERE i.installation_id = ? AND i.removed_at IS NULL ORDER BY i.id`, installationId);
}

export interface InstallationRepoOrg extends InstallationOrg { repo_full_name: string; is_primary: number }

/**
 * The orgs a repository's delivery from installation `installationId` goes to, oldest binding first —
 * a delivery is routed by its REPOSITORY, to EVERY org that is bound to the installation, tracks
 * `repo`, and whose binding reaches it: an `all` binding, or a `selected` one that lists the repository
 * (0053). An org that merely typed the name of a repository its admin cannot read gets nothing.
 */
export function installationRepoOrgs(p: PlatformContext, installationId: number, repo: string): Promise<InstallationRepoOrg[]> {
  return all<InstallationRepoOrg>(p,
    `SELECT i.org_id, o.slug AS org_slug, (${orgSuspended("o")}) AS org_suspended, (${orgArchived("o")}) AS org_archived, r.repo_full_name, r.is_primary
       FROM org_github_installations i JOIN orgs o ON o.id = i.org_id JOIN org_repos r ON r.org_id = i.org_id
      WHERE i.installation_id = ? AND i.removed_at IS NULL AND r.repo_full_name = ?
        AND (i.repo_access = 'all' OR EXISTS (SELECT 1 FROM org_github_installation_repos a
              WHERE a.org_id = i.org_id AND a.binding_id = i.id AND a.repo_full_name = r.repo_full_name))
      ORDER BY i.id`, installationId, repo);
}

// ── hosting installations: which org holds one (0057_hosting_providers) ──────

/**
 * The orgs whose ACTIVE connection for hosting `provider` is the provider-side installation `externalId`,
 * with its scope — before any org is known: the provider's uninstall notice names only the installation
 * (src/hosting/webhook.ts), and the connect callback must see that an installation is already another org's
 * (`taken`, src/hosting/connections.ts — 0057's unique index says so again at the write). A SUSPENDED org's
 * row is returned too: its installation is still taken, and an uninstall must still end it. Org ids and a
 * scope only; the connection itself is then read as that org's tenant.
 */
export function connectionsForExternalId(p: PlatformContext, provider: string, externalId: string): Promise<{ org_id: string; scope: string }[]> {
  return all<{ org_id: string; scope: string }>(p,
    `SELECT c.org_id, c.scope FROM org_hosting_connections c
      WHERE c.provider = ? AND c.external_id = ? AND c.status = 'active' ORDER BY c.org_id, c.scope`, provider, externalId);
}

/**
 * The ACTIVE orgs whose ACTIVE install / OAuth connection for hosting `provider` is on the provider-side account
 * `accountId` (a Vercel team or user id) — before any org is known: a deployment or project event names the
 * account and the project, never a Trov org (src/hosting/webhook.ts). A suspended org is left out: nothing is
 * polled for it. Org ids only; its parts are then read as that org's system tenant.
 */
export function connectionsForAccount(p: PlatformContext, provider: string, accountId: string): Promise<{ org_id: string }[]> {
  return all<{ org_id: string }>(p,
    `SELECT DISTINCT c.org_id FROM org_hosting_connections c JOIN orgs o ON o.id = c.org_id
      WHERE c.provider = ? AND c.account_id = ? AND c.status = 'active' AND ${orgActive("o")} ORDER BY c.org_id LIMIT 5`, provider, accountId);
}

/**
 * The slug of the org `handle` ADMINISTERS that holds the provider-side installation `externalId` — the
 * provider's "Configuration URL" (`GET /hosting/<provider>/configure`, src/hosting/routes.ts) names only the
 * installation. ONE statement that answers null for an installation nobody holds, for one held by an org the
 * person is not in, for a member who is not an admin and for a suspended org ALIKE — so the route's redirect
 * cannot be used to learn whether an installation is connected to Trov at all.
 */
export async function adminOrgForInstallation(p: PlatformContext, provider: string, externalId: string, handle: string): Promise<string | null> {
  const row = await first<{ slug: string }>(p,
    `SELECT o.slug FROM org_hosting_connections c JOIN orgs o ON o.id = c.org_id JOIN memberships m ON m.org_id = c.org_id
      WHERE c.provider = ? AND c.external_id = ? AND c.status = 'active' AND ${orgLive("o")}
        AND m.user_id = ? COLLATE NOCASE AND m.role IN ('owner', 'admin') ORDER BY o.slug LIMIT 1`, provider, externalId, handle);
  return row?.slug ?? null;
}

// ── the rotation cursor (`cron_cursor`, 0042_organizations) ──────────────────

/** The key of the last unit `job` served before it ran out of budget; `''` = it served them all. */
export async function readCursor(p: PlatformContext, job: string): Promise<string> {
  return (await first<{ last_key: string }>(p, `SELECT last_key FROM cron_cursor WHERE job = ?`, job))?.last_key ?? "";
}

export async function writeCursor(p: PlatformContext, job: string, lastKey: string): Promise<void> {
  await run(p,
    `INSERT INTO cron_cursor (job, last_key, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(job) DO UPDATE SET last_key = excluded.last_key, updated_at = excluded.updated_at`, job, lastKey, nowIso());
}

// ── the system tenant a job runs as ──────────────────────────────────────────

/** Thrown when a background job is asked to run for an MCP context: a job reads the org's
 *  credentials, and no bearer path may reach one (D14). */
export class JobAccessError extends Error {
  constructor() { super("background jobs are not available to a bearer context"); this.name = "JobAccessError"; }
}

/**
 * The context a background job runs as: the SYSTEM tenant of `ctx`'s org. The cron and the webhook
 * already hold one; an admin's on-demand run (Poll now, Sync GitHub) arrives with the admin's session
 * context and runs the SAME job, as system, for that admin's org — the route's own gate decides who
 * may ask. A bearer context is refused outright.
 */
export function jobTenant(env: Env, ctx: TenantContext): TenantContext {
  if (ctx.via === "bearer") throw new JobAccessError();
  return ctx.via === "system" ? ctx : systemTenant(platform(env, "system"), ctx.orgId, "system");
}

/** Sandboxes created from a profile whose boot has not been started (0090_sandbox_monitor, src/sandboxes/boot.ts):
 *  ids only, at most 20, of live, non-sample orgs. */
export function listPendingBoots(p: PlatformContext, orgId?: string): Promise<{ org_id: string; sandbox_id: string }[]> {
  return all<{ org_id: string; sandbox_id: string }>(p,
    `SELECT s.org_id, s.sandbox_id FROM org_sandboxes s JOIN orgs o ON o.id = s.org_id
      WHERE s.boot_state = 'pending' AND s.deleted_at IS NULL AND ${orgActive("o")} AND o.sample = 0 AND (? IS NULL OR s.org_id = ?)
      ORDER BY s.created_at LIMIT 20`, orgId ?? null, orgId ?? null);
}

/** The hourly cost sync (0091_sandbox_costs, src/sandboxes/costs.ts): which org each of these Daytona sandbox ids
 *  belongs to — ids only, any org (a suspended org's sandboxes still cost what they cost). An id Trov has no row
 *  for is not Trov's (the Daytona account runs other sandboxes too) and is left out. */
export async function sandboxOwners(p: PlatformContext, ids: readonly string[]): Promise<{ org_id: string; sandbox_id: string }[]> {
  const out: { org_id: string; sandbox_id: string }[] = [];
  for (const part of chunked([...new Set(ids)])) {
    out.push(...await all<{ org_id: string; sandbox_id: string }>(p,
      `SELECT org_id, sandbox_id FROM org_sandboxes WHERE sandbox_id IN (${ph(part.length)})`, ...part));
  }
  return out;
}

/** The sandboxes the last cost sync saw running (`live_state = 'started'`), so the next one can tell which Daytona
 *  no longer runs — ids only. */
export function listSeenRunning(p: PlatformContext): Promise<{ org_id: string; sandbox_id: string }[]> {
  return all<{ org_id: string; sandbox_id: string }>(p,
    `SELECT org_id, sandbox_id FROM org_sandboxes WHERE live_state = 'started' LIMIT 500`);
}
