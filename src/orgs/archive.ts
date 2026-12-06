// ARCHIVING an organization (0094_org_archive; docs/architecture/organizations.md › 5b. Archiving) — the one core
// its two routes use (src/orgs/routes.ts: `POST /api/o/:slug/archive` and `…/restore`).
//
// An OWNER's act, and the owner's alone: it stops the work of everyone in the organization and cuts off its agents,
// and an admin can neither remove an owner nor manage billing — the same reason deletion is an owner's (invariant 2:
// a person confirms, never an agent; both routes are cookie-only).
//
// What it does, in one statement each way:
//   ARCHIVE  — stamps `orgs.archived_at` / `archived_by`. From then on its members READ everything in it and write
//              nothing (409 `archived`, src/routes.ts `archiveGuard`), its bearer tokens and connected apps resolve
//              nothing (src/data/context.ts `liveTenants` / `resolveTenantById`, through `orgActive`), its pending
//              invitations are neither offered nor acceptable, and the background jobs and digests skip it.
//   RESTORE  — clears both columns, and all of that comes back as it was.
// Nothing is deleted either way, and no other organization is touched. Deletion is the irreversible one
// (./../deletion/org.ts); SUSPENSION is the superadmin's and hides the org altogether (src/data/suspension.ts).
//
// BILLING is the one refusal: an organization that still pays for Pro cannot be archived (409 `blocked`), because an
// archived organization is read-only and would go on being charged for what nobody can use. Its owner cancels in
// Manage billing first — Trov never cancels a subscription here, unlike deletion, which must. The check reads the
// subscriptions Trov already knows of (./../deletion/org.ts `orgSubscriptions`), no Stripe call.
import { type PlatformContext, batch, first, nowIso, stmt } from "../data/platform-sql";
import { requireRole, type TenantContext } from "../data/context";
import { ORG_ARCHIVE_PAID, type OrgArchiveErrorCode } from "@shared/orgs";
import { auditStmt } from "./audit";
import { orgForDeletion, orgSubscriptions } from "../deletion/org";

export class OrgArchiveError extends Error {
  constructor(readonly code: OrgArchiveErrorCode, message: string) {
    super(message);
    this.name = "OrgArchiveError";
  }
}
export const ORG_ARCHIVE_ERROR_STATUS: Record<OrgArchiveErrorCode, 403 | 404 | 409> = { blocked: 409, forbidden: 403, not_found: 404 };

/** A route's answer for an `OrgArchiveError` — `{ error, message }` with its status — or null for anything else
 *  (which the route rethrows: a `RoleError` to the org surface's 403, the rest a real 500). */
export function archiveRefusal(e: unknown): { status: 403 | 404 | 409; body: { error: OrgArchiveErrorCode; message: string } } | null {
  if (!(e instanceof OrgArchiveError)) return null;
  return { status: ORG_ARCHIVE_ERROR_STATUS[e.code], body: { error: e.code, message: e.message } };
}

export interface OrgArchiveState { archived_at: string | null; archived_by: string | null }

const state = async (p: PlatformContext, orgId: string): Promise<OrgArchiveState> =>
  (await first<OrgArchiveState>(p, `SELECT archived_at, archived_by FROM orgs WHERE id = ?`, orgId)) ?? { archived_at: null, archived_by: null };

/** Does a live subscription still pay for this organization? Trov's own mirror, no Stripe call — the same reading
 *  `orgSubscriptions` gives deletion, which cancels them; archiving refuses instead. */
export async function paysForPro(p: PlatformContext, orgId: string): Promise<boolean> {
  const org = await orgForDeletion(p, { id: orgId });
  if (!org) return false;
  return (await orgSubscriptions(p, org)).some((s) => s.live);
}

/**
 * Archive the organization the caller is an OWNER of. Already archived is no error: its stamp stands (the first
 * archiving is the one recorded), so a second press, or two owners pressing at once, changes nothing.
 * Throws `OrgArchiveError("blocked")` while a live subscription pays for it, and a `RoleError` (403) for anyone
 * but an owner.
 */
export async function archiveOrg(p: PlatformContext, ctx: TenantContext): Promise<OrgArchiveState> {
  requireRole(ctx, "owner");
  const now = await state(p, ctx.orgId);
  if (now.archived_at !== null) return now;
  if (await paysForPro(p, ctx.orgId)) throw new OrgArchiveError("blocked", ORG_ARCHIVE_PAID);
  const at = nowIso();
  await batch(p, [
    // Guarded by `archived_at IS NULL`, so of two owners archiving at once exactly one stamp is written…
    stmt(p, `UPDATE orgs SET archived_at = ?, archived_by = ? WHERE id = ? AND archived_at IS NULL`, at, ctx.userId, ctx.orgId),
    // …and the audit row follows only that one (the pattern of respondToInvite's rows).
    stmt(p, `INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) SELECT ?, ?, 'org.archive', ?, '{}', ? WHERE changes() > 0`,
      ctx.orgId, p.actor, ctx.orgId, at),
  ]);
  return state(p, ctx.orgId);
}

/** Bring it back: both columns cleared, and everything an archive stopped works again. Not archived is no error. */
export async function restoreOrg(p: PlatformContext, ctx: TenantContext): Promise<OrgArchiveState> {
  requireRole(ctx, "owner");
  const now = await state(p, ctx.orgId);
  if (now.archived_at === null) return now;
  await batch(p, [
    stmt(p, `UPDATE orgs SET archived_at = NULL, archived_by = NULL WHERE id = ?`, ctx.orgId),
    auditStmt(p, ctx.orgId, "org.restore", ctx.orgId, { archived_at: now.archived_at, archived_by: now.archived_by }),
  ]);
  return { archived_at: null, archived_by: null };
}
