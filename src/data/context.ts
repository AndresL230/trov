// The data layer's two contexts (docs/history/canopy-multitenancy.md §4.1). This is the ONLY module that sees
// D1Database: a repository reaches D1 through a context, and a context is only ever built by one of
// the constructors below — a TenantContext needs a membership check or an explicit system scope.
import type { Env } from "../env";
import { orgLive } from "./suspension";
import { orgActive } from "./archive";
import { selfHosted } from "../instance";

/** The D1 binding's type, for `Env` — the one place outside this directory that has to name it. */
export type Database = D1Database;

const DB = Symbol("db"); // module-private: nothing outside this file can read a context's D1 handle…
const ENV = Symbol("env");

export type OrgRole = "owner" | "admin" | "member";
/** How the caller reached us. `getSecret` (§8.7.5) refuses `bearer`; role gates refuse `system`. */
export type Via = "session" | "bearer" | "system";
export type SystemActor = "github-webhook" | "system";

export interface TenantContext {
  readonly orgId: string;
  readonly userId: string; // a person handle; the actor's name for a system context
  readonly role: OrgRole | "system";
  readonly via: Via;
  /** When the org was ARCHIVED (0094_org_archive), or null while it is live. A session context carries it so
   *  the read-only rule costs no query of its own: the gate's one statement reads it with the membership, and
   *  `archiveGuard` (src/routes.ts) refuses every write under /api/o/:slug while it is set. Always null on a
   *  bearer context — an archived org resolves nothing for a token (./bearer.ts, `orgActive`) — and on a
   *  system one, whose callers skip archived orgs before they build it (src/platform/jobs.ts). */
  readonly archivedAt: string | null;
  readonly [DB]: D1Database;
  readonly [ENV]: Env;
}

export interface PlatformContext {
  readonly actor: string;
  readonly [DB]: D1Database;
  readonly [ENV]: Env;
}

/** …except through this accessor, which is for `src/data/*` ONLY (sql.ts, platform-sql.ts, legacy.ts). */
export const d1Of = (ctx: TenantContext | PlatformContext): D1Database => ctx[DB];

/** The key-encryption keys, for src/data/secrets.ts and src/data/instance-keys.ts ONLY: a secret is sealed and
 *  opened with the KEK of the Env its context was built from, so no caller has to hand an Env to `getSecret` (§8.7).
 *  It returns those two values and nothing else — the rest of the Env stays out of a repository's reach. A platform
 *  context's is for the instance keys (0096_instance_keys), which belong to no org. */
export const kekOf = (ctx: TenantContext | PlatformContext): Pick<Env, "TROV_KEK" | "TROV_KEK_PREVIOUS"> =>
  ({ TROV_KEK: ctx[ENV].TROV_KEK, TROV_KEK_PREVIOUS: ctx[ENV].TROV_KEK_PREVIOUS });

/** Whether this deployment has an Anthropic key — a BOOLEAN, never the key — for THE read rule of every computed AI
 *  surface (src/plans/gate.ts `aiShown`; docs/architecture/ai.md › The read rule): no key reads exactly like the
 *  org's switch off. MCP's reads reach it, and it hands them that one bit and nothing else. */
export const aiKeySet = (ctx: TenantContext): boolean => !!ctx[ENV].ANTHROPIC_API_KEY;

/** Whether this deployment is a self-hosted copy (`TROV_SELF_HOSTED`, src/instance.ts): a BOOLEAN, never the Env,
 *  for the plan read (src/plans/state.ts `planOf`): on one, every org's plan reads as Enterprise. */
export const selfHostedOf = (ctx: TenantContext | PlatformContext): boolean => selfHosted(ctx[ENV]);

// A context holds the Env and reads `env.DB` at each use, as the code it replaces did: building one
// costs nothing and cannot throw, so a broken binding still fails inside the caller's own guarded read.
const tenant = (env: Env, orgId: string, userId: string, role: OrgRole | "system", via: Via, archivedAt: string | null = null): TenantContext =>
  Object.freeze({ orgId, userId, role, via, archivedAt, [ENV]: env, get [DB]() { return env.DB; } });

// ── constructors ─────────────────────────────────────────────────────────────

/** The global tables (persons, identities, sessions, tokens, oauth, orgs, memberships). `actor` is a
 *  handle, or a label for a caller with no person ("anonymous", "system", "github-webhook"). */
export function platform(env: Env, actor: string): PlatformContext {
  return Object.freeze({ actor, [ENV]: env, get [DB]() { return env.DB; } });
}

/** HTTP (§5.2): the org named by `slug`, IF `userId` is a member of it and the org is not SUSPENDED
 *  (0042_organizations). One statement; null for an unknown slug, a non-member and a suspended org alike, so an
 *  org's existence — and its suspension — is never disclosed. An ARCHIVED org (0094_org_archive) still answers —
 *  its members read it — and the context says so (`archivedAt`), which is what refuses its writes. */
export async function resolveTenant(env: Env, userId: string, slug: string): Promise<TenantContext | null> {
  const row = await env.DB.prepare(
    `SELECT o.id, o.archived_at, m.role FROM orgs o JOIN memberships m ON m.org_id = o.id
      WHERE o.slug = ? AND m.user_id = ? COLLATE NOCASE AND ${orgLive("o")}`
  ).bind(slug, userId).first<{ id: string; archived_at: string | null; role: OrgRole }>();
  return row ? tenant(env, row.id, userId, row.role, "session", row.archived_at) : null;
}

/** What the session gate learns for a `/api/o/:slug/*` request in ONE statement (`resolveSessionTenant`). */
export interface SessionTenant {
  person: string;
  expiresAt: string;
  /** EXACTLY what `resolveTenant(env, person, slug)` answers: the context, or null for an unknown slug, a
   *  non-member and a suspended org alike. */
  ctx: TenantContext | null;
}

/**
 * The session row by id AND, joined to it, `resolveTenant`'s membership row for `slug` — so a tenant
 * request costs one round trip before its handler, not two (src/auth/principal.ts `sessionGate`, and
 * src/data/gate.ts `tenantGate`, which uses `ctx` only for the same person and slug). The tenant half is
 * `resolveTenant`'s statement verbatim with the session's `person` as the user: a LEFT JOIN, so a session
 * with no tenant still answers (the gate's 404 is `tenantGate`'s, after the session's 401 as before). null =
 * no such session. Whether the session has EXPIRED is the caller's (`sessionLive`), as for `getSessionUser`.
 */
export async function resolveSessionTenant(env: Env, sessionId: string, slug: string): Promise<SessionTenant | null> {
  const row = await env.DB.prepare(
    `SELECT s.person, s.expires_at, t.id, t.role, t.archived_at FROM sessions s
       LEFT JOIN (SELECT o.id, o.archived_at, m.role, m.user_id FROM orgs o JOIN memberships m ON m.org_id = o.id
                   WHERE o.slug = ? AND ${orgLive("o")}) t ON t.user_id = s.person COLLATE NOCASE
      WHERE s.id = ?`
  ).bind(slug, sessionId).first<{ person: string; expires_at: string; id: string | null; role: OrgRole | null; archived_at: string | null }>();
  if (!row) return null;
  return {
    person: row.person, expiresAt: row.expires_at,
    ctx: row.id !== null && row.role !== null ? tenant(env, row.id, row.person, row.role, "session", row.archived_at) : null,
  };
}

/** The same check by org ID, for a credential that names its org (an MCP token or OAuth grant —
 *  ./bearer.ts — or a signed download URL): `userId`'s LIVE membership of a non-suspended `orgId`, or null.
 *  A BEARER caller also gets nothing for an ARCHIVED org (0094_org_archive, `orgActive`): an archived org has no
 *  agents. A session caller still reads it, and its context carries `archivedAt`. */
export async function resolveTenantById(env: Env, userId: string, orgId: string, via: "session" | "bearer"): Promise<TenantContext | null> {
  const row = await env.DB.prepare(
    `SELECT o.archived_at, m.role FROM memberships m JOIN orgs o ON o.id = m.org_id
      WHERE m.org_id = ? AND m.user_id = ? COLLATE NOCASE AND ${via === "bearer" ? orgActive("o") : orgLive("o")}`
  ).bind(orgId, userId).first<{ archived_at: string | null; role: OrgRole }>();
  return row ? tenant(env, orgId, userId, row.role, via, row.archived_at) : null;
}

/** A tenant a bearer connection can act in, with the org's slug and name (what a refusal, the
 *  `get_connection` tool and a link name it by). */
export interface OrgTenant { ctx: TenantContext; slug: string; name: string }

/** What narrows `liveTenants` — never anything but the person's own live memberships. */
export type TenantFilter =
  | { kind: "all" }
  /** The organizations an OAuth grant may use (`oauth_grant_orgs`, 0051). */
  | { kind: "grant"; grantId: number }
  /** The organizations that have this repository connected (`org_repos`: typed by hand or seen through
   *  the org's GitHub App installation — and not one the installation has since lost sight of). */
  | { kind: "repo"; repo: string }
  /** The organizations holding an OPEN agent link with this person's side bound to `session`
   *  (0078_agent_links) — how `link_inbox` finds its org with no `repo` (./bearer.ts `resolveLinkSession`). */
  | { kind: "link_session"; session: string }
  /** The organizations where `session` has something of this person's to hear about a resource hold
   *  (0095_resource_holds): a hold or a wait still to answer, or a lease that ran out untold — how `link_inbox`
   *  finds the one with no `repo` (./bearer.ts `resolveHoldSession`). */
  | { kind: "hold_session"; session: string }
  /** The organizations where this person has a PERSONAL hold in force — where the pre-command check looks
   *  (./bearer.ts `resolveHolderOrg`). `now` is an ISO time. */
  | { kind: "hold_person"; now: string };

/**
 * A bearer connection's reach (./bearer.ts, 0051): the organizations `userId` is a LIVE member of and
 * that are WORKING — neither suspended nor archived (`orgActive`: an archived org has no agents,
 * 0094_org_archive) — narrowed by `filter`. The membership JOIN is the statement's spine — no
 * filter can add an organization the person is not in today — and each context carries the role held
 * there now. Ordered by slug, so a list an agent is shown is stable.
 */
export async function liveTenants(env: Env, userId: string, filter: TenantFilter): Promise<OrgTenant[]> {
  const base = `SELECT o.id, o.slug, o.name, m.role FROM memberships m JOIN orgs o ON o.id = m.org_id
      WHERE m.user_id = ?1 COLLATE NOCASE AND ${orgActive("o")}`;
  const q = filter.kind === "grant"
    ? env.DB.prepare(`${base} AND EXISTS (SELECT 1 FROM oauth_grant_orgs a WHERE a.org_id = o.id AND a.grant_id = ?2) ORDER BY o.slug`).bind(userId, filter.grantId)
    : filter.kind === "repo"
      ? env.DB.prepare(`${base} AND EXISTS (SELECT 1 FROM org_repos r WHERE r.org_id = o.id AND r.repo_full_name = ?2 AND r.access_lost_at IS NULL) ORDER BY o.slug`).bind(userId, filter.repo)
      : filter.kind === "link_session"
        // `requester` / `recipient` are handles, like `m.user_id`: ?1 is the person on either side.
        ? env.DB.prepare(`${base} AND EXISTS (SELECT 1 FROM agent_links l WHERE l.org_id = o.id AND l.state = 'open'
            AND ((l.requester = ?1 COLLATE NOCASE AND l.requester_agent_session = ?2) OR (l.recipient = ?1 COLLATE NOCASE AND l.recipient_agent_session = ?2)))
            ORDER BY o.slug`).bind(userId, filter.session)
        : filter.kind === "hold_session"
          // `holder` is a handle, like `m.user_id`. A hold or a wait not yet ended (its time may be up: that is the
          // news), or an ended hold whose session was never told.
          ? env.DB.prepare(`${base} AND EXISTS (SELECT 1 FROM resource_holds h WHERE h.org_id = o.id AND h.holder = ?1 COLLATE NOCASE
              AND h.agent_session = ?2 AND (h.state IN ('held', 'waiting') OR (h.state = 'expired' AND h.told_at IS NULL)))
              ORDER BY o.slug`).bind(userId, filter.session)
          : filter.kind === "hold_person"
            ? env.DB.prepare(`${base} AND EXISTS (SELECT 1 FROM resource_holds h WHERE h.org_id = o.id AND h.holder = ?1 COLLATE NOCASE
                AND h.scope = 'personal' AND h.state = 'held' AND h.expires_at > ?2) ORDER BY o.slug`).bind(userId, filter.now)
            : env.DB.prepare(`${base} ORDER BY o.slug`).bind(userId);
  const { results } = await q.all<{ id: string; slug: string; name: string; role: OrgRole }>();
  return results.map((r) => ({ ctx: tenant(env, r.id, userId, r.role, "bearer"), slug: r.slug, name: r.name }));
}

export type SoleTenant =
  | { ok: true; ctx: TenantContext }
  | { ok: false; reason: "no_membership" | "org_required" | "suspended" | "archived" };

/**
 * The caller's only org, for the one place that may pick it without being told: MCP OAuth's consent
 * (src/auth/oauth-routes.ts), when no org was named and the person has exactly one. A person
 * with no membership and a person with more than one are told apart, so a caller can answer each —
 * and so is a person whose one org is SUSPENDED (0042_organizations) or ARCHIVED (0094_org_archive): the same
 * statement reads both columns, and no context is built for either (each caller answers it as it answers an org
 * that is not there — an archived org has no agents, so there is nothing for a consent screen to offer).
 */
export async function resolveSoleTenant(env: Env, userId: string, via: "session" | "bearer"): Promise<SoleTenant> {
  const { results } = await env.DB.prepare(
    `SELECT m.org_id, m.role, o.suspended_at, o.archived_at FROM memberships m JOIN orgs o ON o.id = m.org_id
      WHERE m.user_id = ? COLLATE NOCASE LIMIT 2`
  ).bind(userId).all<{ org_id: string; role: OrgRole; suspended_at: string | null; archived_at: string | null }>();
  if (results.length === 0) return { ok: false, reason: "no_membership" };
  if (results.length > 1) return { ok: false, reason: "org_required" };
  if (results[0].suspended_at !== null) return { ok: false, reason: "suspended" };
  if (results[0].archived_at !== null) return { ok: false, reason: "archived" };
  return { ok: true, ctx: tenant(env, results[0].org_id, userId, results[0].role, via) };
}

/** Webhook / cron: act ON an org with no human member. Role and via are both "system" — it passes no
 *  human role gate, and system-only writers assert it. */
export function systemTenant(p: PlatformContext, orgId: string, actor: SystemActor): TenantContext {
  return tenant(p[ENV], orgId, actor, "system", "system");
}

/** NO organization and NO database: what a person in `role` is OFFERED, for describing the MCP tools
 *  (src/mcp-catalog.ts — the public tool reference, written at build time). Registering a tool reads
 *  nothing; a statement run through this context throws, so it can never reach a database. */
export function catalogTenant(role: OrgRole): TenantContext {
  return Object.freeze({
    orgId: "", userId: "", role, via: "bearer" as const, archivedAt: null, [ENV]: {} as Env,
    get [DB](): D1Database { throw new Error("catalogTenant: describes tools; it has no database"); },
  });
}

// ── gates ────────────────────────────────────────────────────────────────────

/** Thrown by the `require*` gates; a route maps it to 403 `{ error: "forbidden" }`. */
export class RoleError extends Error {
  readonly code = "forbidden" as const;
  constructor() { super("forbidden"); }
}

/** "admin" = admin or owner; "owner" = owner only. A system context never passes. */
export function hasRole(ctx: TenantContext, min: "admin" | "owner"): boolean {
  return ctx.role === "owner" || (min === "admin" && ctx.role === "admin");
}

export function requireRole(ctx: TenantContext, min: "admin" | "owner"): void {
  if (!hasRole(ctx, min)) throw new RoleError();
}

/** The platform-wide role (§5.4, `platform_admins`). NOT an org role: it grants nothing inside an org. */
export async function isSuperadmin(p: PlatformContext, handle: string): Promise<boolean> {
  const row = await p[DB].prepare(`SELECT 1 AS ok FROM platform_admins WHERE person = ? COLLATE NOCASE`).bind(handle).first<{ ok: number }>();
  return row !== null;
}

export async function requireSuperadmin(p: PlatformContext, handle: string): Promise<void> {
  if (!(await isSuperadmin(p, handle))) throw new RoleError();
}
