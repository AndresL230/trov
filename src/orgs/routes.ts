// The org surface (docs/history/canopy-multitenancy.md §5.3, §6.2, §6.3), three sub-apps:
//   • `orgsApp`      /api/orgs      — my orgs + my invites, create an org        (session; no membership needed)
//   • `myInvitesApp` /api/invites   — my pending invites, accept / decline        (session; no membership needed)
//   • `orgTenantApp` /api/o/:slug   — me, settings, members, invites of ONE org   (session + `tenantGate`)
//
// Session-cookie only, and NEVER MCP: like artifact ratification, every route here refuses a request that
// carries an Authorization header outright, so no future change to `sessionGate` can turn a bearer token
// into a membership change. Role gates live in the repository (`requireRole`); a `RoleError` is a 403.
import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/principal";
import { RoleError, hasRole, selfHostedOf } from "../data/context";
import { listRepoRows } from "../integrations/settings";
import { ORG_LOGO_MAX_BYTES, type OrgLogoResponse, type OrgMeResponse } from "@shared/orgs";
import { importLogoForOrg } from "../integrations/logo";
import { PeopleError } from "../tools/people";
import { getOrgLogo, removeOrgLogo, setOrgLogo } from "./logo";
import { rateLimited } from "../platform/limits";
import { usableGrants, createOrgFromGrant } from "../plans/grants";
import { createFreeOrg, freeOrgState } from "../plans/free";
import { createSampleOrg, ownedSampleOrg } from "./sample";
import { orgPlanView } from "../plans/gate";
import { orgBillingView } from "../billing/view";
import type { MyOrgsResponse } from "@shared/orgs";
import {
  OrgError, ORG_ERROR_STATUS, checkNewOrg, myOrgs, orgSlugAvailable, listMyInvites, respondToInvite,
  orgMe, getOrgSettings, updateOrgSettings, listMembers, updateMember, removeMember,
  listOrgInvites, createInvite, revokeInvite, resendableInvite, getOrgInvite, neverJoined,
} from "./repo";
import { mailInvite, mailOrigin, welcomeFirstJoin } from "./mail";
import { confirmMismatch, deleteOrganization, deletionRefusal, orgDeletionPreview, orgForDeletion } from "../deletion/org";
import { confirms } from "@shared/deletion-core";
import { archiveOrg, archiveRefusal, restoreOrg } from "./archive";
import type { OrgArchiveResponse } from "@shared/orgs";

/** Refuse a bearer-shaped caller before anything else runs (the artifact-ratify rule). */
export const cookieOnly: MiddlewareHandler<AppEnv> = async (c, next) =>
  c.req.header("authorization")
    ? c.json({ error: "forbidden", message: "this is a signed-in person's action, never a token's" }, 403)
    : next();

/** `RoleError` → 403 `forbidden`; an `OrgError` → its status and code. Anything else is rethrown: a
 *  `PlanLimitError` to the app's one handler (src/routes.ts, 402 `plan_limit`), the rest a real 500. */
export function orgFail(c: Context<AppEnv>, e: unknown): Response {
  if (e instanceof RoleError) return c.json({ error: "forbidden" }, 403);
  if (e instanceof OrgError) return c.json({ error: e.code, message: e.message }, ORG_ERROR_STATUS[e.code]);
  throw e;
}

const body = async (c: Context<AppEnv>): Promise<Record<string, unknown> | null> => {
  const json: unknown = await c.req.json().catch(() => null);
  return json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
};
const invalid = (c: Context<AppEnv>) => c.json({ error: "invalid payload" }, 400);
const inviteId = (c: Context<AppEnv>): number | null => {
  const id = Number(c.req.param("id"));
  return Number.isInteger(id) && id > 0 ? id : null;
};
const me = (c: Context<AppEnv>): string => c.get("principal").handle;

// ── /api/orgs ────────────────────────────────────────────────────────────────
export const orgsApp = new Hono<AppEnv>();
orgsApp.use("*", cookieOnly);

// `grants` are what the person may still create an org WITH (0044_plans): one org per grant. `free` is the
// other way: a Free org of their own, one owned at a time (src/plans/free.ts).
orgsApp.get("/", async (c) => {
  const [mine, grants, free] = await Promise.all([myOrgs(c.var.p, me(c)), usableGrants(c.var.p, me(c)), freeOrgState(c.var.p, me(c))]);
  return c.json({ ...mine, grants, can_create: grants.length > 0 || free.can_create, free } satisfies MyOrgsResponse);
});

// Is this handle (slug) free? Orgs are global, so this answers "is there an org called X" — capped per
// person by the same allowance as the person-handle check.
orgsApp.get("/slug-check", async (c) => {
  const refused = await rateLimited(c, "handle_check");
  if (refused) return refused;
  return c.json(await orgSlugAvailable(c.var.p, c.req.query("slug") ?? ""));
});

/** A daily limit on creating organizations. None on a self-hosted instance, where a person may create as many as they
 *  like (`freeOrgState`, plans.md). */
const createLimited = async (c: Context<AppEnv>): Promise<Response | null> => (selfHostedOf(c.var.p) ? null : rateLimited(c, "org_create"));

// `{ slug, name, grant?, plan?, ai? }`: `grant` (an id) uses that grant; `plan: "free"` makes a Free org; neither
// uses the oldest grant, or — holding none — makes a Free org. `ai` (a boolean) is the AI switch the org starts with
// (`orgs.ai_automation`); absent is on, as it was before the dialog asked.
orgsApp.post("/", async (c) => {
  const b = await body(c);
  if (!b || (b.ai !== undefined && typeof b.ai !== "boolean")) return invalid(c);
  try {
    const firstJoin = await neverJoined(c.var.p, me(c));
    const input = { slug: b.slug as string, name: b.name as string, ai: b.ai as boolean | undefined };
    const wantsGrant = b.grant !== undefined && b.grant !== null;
    const free = !wantsGrant && (b.plan === "free" || (await usableGrants(c.var.p, me(c))).length === 0);
    // Counted only when it would be made: someone who may own no more (createFreeOrg's own refusal, below), and a bad
    // name or a taken handle (refused here), spend nothing.
    if (free && (await freeOrgState(c.var.p, me(c))).can_create) {
      await checkNewOrg(c.var.p, input);
      const refused = await createLimited(c);
      if (refused) return refused;
    }
    // A grant is consumed with the org it makes; Free takes none, and keeps to one owned at a time.
    const org = free ? await createFreeOrg(c.var.p, me(c), input) : await createOrgFromGrant(c.var.p, me(c), { ...input, grant: b.grant });
    await welcomeFirstJoin(c.env, c.var.p, org.id, me(c), firstJoin, mailOrigin(c.env, c.req.url));
    return c.json({ ok: true, org: { slug: org.slug, name: org.name, role: "owner" as const, logo_url: null } }, 201);
  } catch (e) { return orgFail(c, e); }
});

// The caller's Sample workspace (src/orgs/sample.ts; organizations.md › 1e) — for someone who signed up before it
// existed, or deleted theirs. One per person: if they own one, that one is the answer (200), else it is made (201).
// No welcome mail: the sample is not the person's first real org.
orgsApp.post("/sample", async (c) => {
  try {
    const owned = await ownedSampleOrg(c.var.p, me(c));
    const refused = owned ? null : await createLimited(c);
    if (refused) return refused;
    const org = owned ?? (await createSampleOrg(c.var.p, me(c)));
    return c.json({ ok: true, org: { slug: org.slug, name: org.name, role: "owner" as const, logo_url: null, sample: true } }, owned ? 200 : 201);
  } catch (e) { return orgFail(c, e); }
});

// ── /api/invites ─────────────────────────────────────────────────────────────
export const myInvitesApp = new Hono<AppEnv>();
myInvitesApp.use("*", cookieOnly);

myInvitesApp.get("/", async (c) => c.json({ invites: await listMyInvites(c.var.p, me(c)) }));

const respond = (accept: boolean) => async (c: Context<AppEnv>) => {
  const id = inviteId(c);
  if (id === null) return c.json({ error: "not_found" }, 404);
  try {
    const { org_id, first_join, ...answer } = await respondToInvite(c.var.p, me(c), id, accept);
    await welcomeFirstJoin(c.env, c.var.p, org_id, me(c), first_join, mailOrigin(c.env, c.req.url));
    return c.json({ ok: true, ...answer });
  } catch (e) { return orgFail(c, e); }
};
myInvitesApp.post("/:id/accept", respond(true));
myInvitesApp.post("/:id/decline", respond(false));

// ── /api/o/:slug ─────────────────────────────────────────────────────────────
// `tenantGate` (mounted on /api/o/:slug/* in src/routes.ts) has already resolved `c.var.ctx`.
export const orgTenantApp = new Hono<AppEnv>();
for (const path of ["/me", "/settings", "/plan", "/logo", "/logo/*", "/members", "/members/*", "/invites", "/invites/*", "/deletion", "/delete", "/archive", "/restore"]) orgTenantApp.use(path, cookieOnly);

orgTenantApp.get("/me", async (c) => {
  const [row, repos] = await Promise.all([orgMe(c.var.p, c.var.ctx), listRepoRows(c.var.ctx)]);
  if (!row) return c.json({ error: "not_found" }, 404);
  const names = repos.map((r) => r.repo_full_name); // primary first (listRepoRows' order)
  return c.json({ ...row, repos: { primary: repos.find((r) => r.is_primary === 1)?.repo_full_name ?? null, all: names } } satisfies OrgMeResponse);
});

orgTenantApp.get("/settings", async (c) => c.json({ org: await getOrgSettings(c.var.p, c.var.ctx), can_edit: hasRole(c.var.ctx, "admin") }));
orgTenantApp.put("/settings", async (c) => {
  const b = await body(c);
  if (!b) return invalid(c);
  try {
    return c.json({ ok: true, org: await updateOrgSettings(c.var.p, c.var.ctx, { name: b.name }) });
  } catch (e) { return orgFail(c, e); }
});

// The org's plan (0044_plans): what it is on, its limits and its use of each — any member reads it.
// `billing` says how a PAID org pays (0045_billing); its owner changes that through /billing/* (src/billing/routes.ts),
// a granted org's plan is changed by the superadmin, in Platform.
orgTenantApp.get("/plan", async (c) => {
  const [view, billing] = await Promise.all([orgPlanView(c.var.ctx), orgBillingView(c.var.p, c.env, c.var.ctx.orgId)]);
  return c.json({ ...view, billing });
});

// The org's image (0042_organizations, ./logo.ts) — admin+. Upload: multipart, field `file`, checked like a person's
// photo; a declared length past the cap (plus multipart framing) is refused before the body is read, and
// the uploader's daily allowance is taken after the role gate (a refused member spends nothing).
orgTenantApp.post("/logo", async (c) => {
  if (!hasRole(c.var.ctx, "admin")) return c.json({ error: "forbidden" }, 403);
  const tooLarge = `an org image is at most ${ORG_LOGO_MAX_BYTES} bytes`;
  const len = Number(c.req.header("content-length"));
  if (Number.isFinite(len) && len > ORG_LOGO_MAX_BYTES + 64 * 1024) return c.json({ error: "too_large", message: tooLarge }, 413);
  const refused = await rateLimited(c, "org_logo_upload");
  if (refused) return refused;
  let file: File | null = null;
  try {
    const v = (await c.req.raw.formData()).get("file");
    file = v && typeof v !== "string" ? (v as File) : null;
  } catch {
    return c.json({ error: "invalid_image", message: "the body must be multipart/form-data" }, 400);
  }
  try {
    return c.json({ ok: true, logo: await setOrgLogo(c.var.p, c.var.ctx, c.env.ARTIFACTS_BUCKET, file) } satisfies OrgLogoResponse);
  } catch (e) {
    if (e instanceof PeopleError) return e.code === "too_large" ? c.json({ error: "too_large", message: e.message }, 413) : c.json({ error: "invalid_image", message: e.message }, 400);
    return orgFail(c, e);
  }
});
// Remove: an UPLOADED image only. The org then has none, so the GitHub import applies again and is
// tried at once — the answer carries what shows now (the repository owner's avatar when there is a
// repository and GitHub answered, else nothing: the initial tile). The import cannot fail the removal.
orgTenantApp.post("/logo/remove", async (c) => {
  try {
    if (await removeOrgLogo(c.var.p, c.var.ctx)) await importLogoForOrg(c.env, c.var.p, c.var.ctx);
    return c.json({ ok: true, logo: await getOrgLogo(c.var.p, c.var.ctx.orgId) } satisfies OrgLogoResponse);
  } catch (e) { return orgFail(c, e); }
});

orgTenantApp.get("/members", async (c) => c.json({ members: await listMembers(c.var.p, c.var.ctx) }));
orgTenantApp.put("/members/:handle", async (c) => {
  const b = await body(c);
  if (!b) return invalid(c);
  try {
    await updateMember(c.var.p, c.var.ctx, c.req.param("handle"), { role: b.role, title: b.title, responsibilities: b.responsibilities });
    return c.json({ ok: true, members: await listMembers(c.var.p, c.var.ctx) });
  } catch (e) { return orgFail(c, e); }
});
orgTenantApp.delete("/members/:handle", async (c) => {
  try {
    return c.json({ ok: true, ...(await removeMember(c.var.p, c.var.ctx, c.req.param("handle"))) });
  } catch (e) { return orgFail(c, e); }
});

orgTenantApp.get("/invites", async (c) => {
  if (!hasRole(c.var.ctx, "admin")) return c.json({ error: "forbidden" }, 403);
  return c.json({ invites: await listOrgInvites(c.var.p, c.var.ctx.orgId) });
});
orgTenantApp.post("/invites", async (c) => {
  const b = await body(c);
  if (!b) return invalid(c);
  if (!hasRole(c.var.ctx, "admin")) return c.json({ error: "forbidden" }, 403);
  const refused = await rateLimited(c, "invite");
  if (refused) return refused;
  try {
    const invite = await createInvite(c.var.p, c.var.ctx, { github_login: b.github_login, email: b.email, role: b.role, name: b.name });
    // An e-mail invite is mailed now; a GitHub-login invite has no address and waits for the person's sign-in.
    await mailInvite(c.env, c.var.p, c.var.ctx.orgId, invite, mailOrigin(c.env, c.req.url));
    return c.json({ ok: true, invite: (await getOrgInvite(c.var.p, c.var.ctx.orgId, invite.id))! }, 201);
  } catch (e) { return orgFail(c, e); }
});
orgTenantApp.post("/invites/:id/resend", async (c) => {
  const id = inviteId(c);
  if (id === null) return c.json({ error: "not_found" }, 404);
  try {
    const invite = await resendableInvite(c.var.p, c.var.ctx, id);
    const refused = await rateLimited(c, "invite");
    if (refused) return refused;
    await mailInvite(c.env, c.var.p, c.var.ctx.orgId, invite, mailOrigin(c.env, c.req.url));
    return c.json({ ok: true, invite: (await getOrgInvite(c.var.p, c.var.ctx.orgId, id))! });
  } catch (e) { return orgFail(c, e); }
});
orgTenantApp.post("/invites/:id/revoke", async (c) => {
  const id = inviteId(c);
  if (id === null) return c.json({ error: "not_found" }, 404);
  try {
    await revokeInvite(c.var.p, c.var.ctx, id);
    return c.json({ ok: true });
  } catch (e) { return orgFail(c, e); }
});

// ── archiving the organization (./archive.ts) ───────────────────────────────
// An OWNER's, like deletion and for the same reason — it stops everyone's work in it — and reversible: nothing is
// deleted, its members still read it, and Restore brings the writes and the agents back. Cookie only (above), and
// both routes are among the few writes `archiveGuard` lets through while the org IS archived (src/routes.ts).
const archiveOwnerOnly = (c: Context<AppEnv>, what: "archive" | "restore") =>
  c.json({ error: "forbidden", message: `Only an owner can ${what} this organization.` }, 403);
const archiveRoute = (go: typeof archiveOrg, what: "archive" | "restore") => async (c: Context<AppEnv>) => {
  if (!hasRole(c.var.ctx, "owner")) return archiveOwnerOnly(c, what);
  try {
    const { archived_at, archived_by } = await go(c.var.p, c.var.ctx);
    return c.json({ ok: true, archived_at, archived_by } satisfies OrgArchiveResponse);
  } catch (e) {
    const refused = archiveRefusal(e);
    if (refused) return c.json(refused.body, refused.status);
    return orgFail(c, e);
  }
};
orgTenantApp.post("/archive", archiveRoute(archiveOrg, "archive"));
orgTenantApp.post("/restore", archiveRoute(restoreOrg, "restore"));

// ── deleting the organization (src/deletion/org.ts) ─────────────────────────────
// An OWNER's act: it ends the org for every member and cancels what it pays for, and an admin can neither
// remove an owner nor manage billing — so an admin cannot delete it either (403, like any role refusal; a
// non-member never gets here: `tenantGate`'s 404). Cookie only (above). The preview is what the confirmation
// says; the POST must carry the slug, typed, and deletes nothing unless Stripe agreed first.
const ownerOnly = (c: Context<AppEnv>) => c.json({ error: "forbidden", message: "Only an owner can delete this organization." }, 403);
orgTenantApp.get("/deletion", async (c) => {
  if (!hasRole(c.var.ctx, "owner")) return ownerOnly(c);
  const org = await orgForDeletion(c.var.p, { id: c.var.ctx.orgId });
  if (!org) return c.json({ error: "not_found" }, 404);
  return c.json(await orgDeletionPreview(c.env, c.var.p, org), 200, { "cache-control": "no-store" });
});
orgTenantApp.post("/delete", async (c) => {
  if (!hasRole(c.var.ctx, "owner")) return ownerOnly(c);
  const b = await body(c);
  const org = await orgForDeletion(c.var.p, { id: c.var.ctx.orgId });
  if (!org) return c.json({ error: "not_found" }, 404);
  if (!confirms(b?.confirm, org.slug)) return c.json(confirmMismatch("slug"), 400);
  try {
    await deleteOrganization(c.env, c.var.p, org, { by: "self", actor: c.get("principal").handle });
  } catch (e) {
    const refused = deletionRefusal(e);
    if (refused) return c.json(refused.body, refused.status);
    throw e;
  }
  return c.json({ ok: true, slug: org.slug });
});
