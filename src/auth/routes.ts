import { Hono, type Context } from "hono";
import { digestsOn, dismissDigestsNotice } from "../platform/email";
import { setCookie, getCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import { PERSON_COLORS } from "@shared/rows";
import { avatarSrc } from "@shared/people";
import type { AppEnv } from "./principal";
import { resolveSessionPrincipal } from "./principal";
import { hmacUnseal } from "./crypto";
import { OAUTH_TX_COOKIE, beginTx, callbackUrl, type TxMode } from "./tx";
import { connectReturn, installReturn, isInstallReturn } from "../github-app/connect";
import { buildAuthorizeUrl, exchangeCode, getUser, getPrimaryEmail } from "./github";
import { buildGoogleAuthorizeUrl, exchangeGoogleCode, verifyGoogleIdToken } from "./google";
import { devSignIn, devSignOut } from "./dev-signin";
import { createSession, setSessionCookie, readSessionCookie, deleteSession, clearSessionCookie } from "./session";
import { getPerson, listIdentities, findIdentity, handleAvailable, createPersonWithIdentity, HandleTakenError, IdentityTakenError, unlinkIdentity, updateProfile, renamePerson } from "./persons";
import { signInProviders } from "../instance";
import { signupAllowed, signupRules } from "./signup";
import { ensureEnvAdmin } from "./admins";
import { completeSignIn, linkSignIn, sealOnboard, openOnboard, ONBOARD_COOKIE, ONBOARD_TTL_S, type ProviderProfile, type ForkResult } from "./onboard";
import { takeOAuthPending } from "./oauth-routes";
import { listGrants, revokeGrant, setGrantOrg, setGrantCurrent, setGrantMode, requireOwnGrant, GrantScopeError, type GrantScopeCode } from "./oauth";
import { PlanLimitError, PLAN_LIMIT_STATUS } from "../plans/state";
import { platformContext } from "../data/gate";
import { isSuperadmin, platform, resolveTenant } from "../data/context";
import { listMyOrgs, listMyInvites } from "../orgs/repo";
import { createSampleOrgSafely } from "../orgs/sample";
import { rateLimited } from "../platform/limits";
import { cookieOnly } from "../orgs/routes";
import { accountDeletionPreview, deleteAccount } from "../deletion/person";
import { confirmMismatch, deletionRefusal } from "../deletion/org";
import { confirms } from "@shared/deletion-core";

export interface AuthDeps { fetchImpl?: typeof fetch; now?: () => number }

/** Where a NEW person `TROV_SIGNUP_ALLOW` refuses is sent (src/auth/signup.ts): the app draws the card. */
export const SIGNUP_DENIED = "/?denied=signup";

const PROVIDER_NAME = { github: "GitHub", google: "Google" } as const;
/** A sign-in provider this deployment has not configured (no client id or secret: src/instance.ts
 *  `signInProviders`): a clear 503, never a redirect to the provider with an empty client id. */
const signInUnavailable = (c: Context<AppEnv>, provider: keyof typeof PROVIDER_NAME) =>
  c.json({ error: "signin_unavailable", provider, message: `${PROVIDER_NAME[provider]} sign-in is not configured on this Trov instance.` }, 503);
export { callbackUrl }; // the transaction's own helpers live in ./tx.ts

export function buildAuthApp(deps: AuthDeps = {}): Hono<AppEnv> {
  const authApp = new Hono<AppEnv>();
  // Everything here is person-level: the global tables through `c.var.p`, never a tenant. Set here as
  // well as in src/routes.ts so the sub-app stands alone.
  authApp.use("*", platformContext);
  const f = deps.fetchImpl;

  /** Common tail after a provider profile is in hand. `github` is a GitHub sign-in's own token, what a
   *  `github-org:` entry of `TROV_SIGNUP_ALLOW` asks GitHub with, and its account's `created_at`, which a
   *  GitHub-login invitation is checked against (src/auth/signup.ts). */
  async function finish(c: Context<AppEnv>, mode: TxMode, profile: ProviderProfile, denied: string, github: { token: string; createdAt: string | null } | null = null) {
    if (mode === "link") {
      const me = await resolveSessionPrincipal(c);
      if (!me) return c.json({ error: "unauthorized" }, 403);
      const r = await linkSignIn(c.var.p, me.handle, profile);
      if (r === "linked") return c.redirect("/#settings", 302);
      // Two distinct conflict states: the identity belongs to someone else (real
      // conflict) vs. the caller already has an identity of this provider (their own,
      // just re-clicked) — surfaced as separate query values so the client can flash
      // the right message instead of one generic "conflict".
      return c.redirect(r === "provider_already_linked" ? "/?link=already#settings" : "/?link=conflict#settings", 302);
    }
    const rules = signupRules(c.env);
    const r: ForkResult = await completeSignIn(c.var.p, profile, rules ? {
      mayCreate: (pr) => signupAllowed(c.var.p, rules, pr, { githubToken: github?.token ?? null, githubCreatedAt: github?.createdAt ?? null, fetchImpl: f, now: deps.now }),
    } : {});
    if (r.kind === "denied") return c.redirect(r.reason === "signup" ? SIGNUP_DENIED : denied, 302);
    if (r.kind === "onboard") {
      setCookie(c, ONBOARD_COOKIE, await sealOnboard(r.payload, c.env.COOKIE_SECRET), { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: ONBOARD_TTL_S });
      return c.redirect("/#onboard", 302);
    }
    await ensureEnvAdmin(c.var.p, c.env, r.handle, profile); // `TROV_ADMINS` (src/auth/admins.ts); never throws
    const { id } = await createSession(c.var.p, r.handle);
    await setSessionCookie(c, id, c.env.COOKIE_SECRET);
    // Signed in from an MCP client's authorize link: go back to the consent screen.
    return c.redirect((await takeOAuthPending(c)) ?? "/", 302);
  }

  async function openTx(c: Context<AppEnv>) {
    const code = c.req.query("code"); const state = c.req.query("state");
    const sealedTx = getCookie(c, OAUTH_TX_COOKIE);
    deleteCookie(c, OAUTH_TX_COOKIE, { path: "/" });
    if (!code || !state || !sealedTx) return { error: c.json({ error: "invalid_request" }, 400) };
    const tx = await hmacUnseal(sealedTx, c.env.COOKIE_SECRET);
    if (!tx) return { error: c.json({ error: "bad_state" }, 403) };
    const [txState, verifier, mode] = tx.split(".");
    if (txState !== state) return { error: c.json({ error: "state_mismatch" }, 403) };
    return { code, verifier, mode: (mode === "link" || mode === "connect" ? mode : "signin") as TxMode };
  }

  // ── GitHub ──
  authApp.get("/login", async (c) => {
    if (!signInProviders(c.env).github) return signInUnavailable(c, "github");
    const mode: TxMode = c.req.query("link") === "1" && (await resolveSessionPrincipal(c)) ? "link" : "signin";
    const { state, challenge } = await beginTx(c, mode);
    const readOrg = (signupRules(c.env)?.githubOrgs.length ?? 0) > 0;
    return c.redirect(buildAuthorizeUrl({ clientId: c.env.GITHUB_CLIENT_ID ?? "", redirectUri: callbackUrl(c.req.url), state, challenge, readOrg }), 302);
  });
  authApp.get("/callback", async (c) => {
    // The GitHub App's INSTALL return (`installation_id` / `setup_action` — docs/architecture/github-app.md):
    // GitHub sends the person here after they install the App, because the App asks for user
    // authorization during installation. It is recognised by parameters a sign-in never carries and
    // handled apart; null = "not ours, and there IS a sign-in transaction for this state" — only then
    // does it continue as the sign-in below, which checks its own cookie, state and PKCE as ever.
    if (isInstallReturn(c)) {
      const answered = await installReturn(c, deps);
      if (answered) return answered;
    }
    const tx = await openTx(c);
    if ("error" in tx) return tx.error;
    // An org admin linking an installation that already exists: the same authorization, for another purpose.
    if (tx.mode === "connect") return connectReturn(c, deps, tx.code, tx.verifier);
    const token = await exchangeCode({ env: c.env, code: tx.code, redirectUri: callbackUrl(c.req.url), verifier: tx.verifier, fetchImpl: f });
    if (!token) return c.json({ error: "exchange_failed" }, 401);
    const gh = await getUser(token, f);
    if (!gh) return c.json({ error: "identity_failed" }, 401);
    // No org gate (§5.1): any GitHub account signs in. `email` is the primary VERIFIED address or null.
    const profile: ProviderProfile = { provider: "github", subject: gh.login, label: gh.login, email: await getPrimaryEmail(token, f), name: gh.name, avatar_url: gh.avatar_url, uid: gh.id };
    return finish(c, tx.mode, profile, "/?denied=1", { token, createdAt: gh.created_at });
  });

  // ── Google ──
  authApp.get("/google/login", async (c) => {
    if (!signInProviders(c.env).google) return signInUnavailable(c, "google");
    const mode: TxMode = c.req.query("link") === "1" && (await resolveSessionPrincipal(c)) ? "link" : "signin";
    const { state, challenge } = await beginTx(c, mode);
    return c.redirect(buildGoogleAuthorizeUrl({
      clientId: c.env.GOOGLE_CLIENT_ID ?? "", redirectUri: callbackUrl(c.req.url, "google"), state, challenge,
      loginHint: c.req.query("login_hint") || undefined, prompt: c.req.query("prompt") || undefined,
    }), 302);
  });
  authApp.get("/google/callback", async (c) => {
    const tx = await openTx(c);
    if ("error" in tx) return tx.error;
    const idToken = await exchangeGoogleCode({ env: c.env, code: tx.code, redirectUri: callbackUrl(c.req.url, "google"), verifier: tx.verifier, fetchImpl: f });
    if (!idToken) return c.json({ error: "exchange_failed" }, 401);
    const g = await verifyGoogleIdToken(idToken, { clientId: c.env.GOOGLE_CLIENT_ID ?? "", fetchImpl: f, now: deps.now });
    if (!g) return c.json({ error: "identity_failed" }, 401);
    // The one Google refusal: an address Google has not verified. Everything after this trusts the email
    // (completeSignIn links on it), so it never goes further.
    const denied = `/?denied=unverified&email=${encodeURIComponent(g.email)}`;
    if (!g.email_verified) return c.redirect(denied, 302);
    const profile: ProviderProfile = { provider: "google", subject: g.sub, label: g.email, email: g.email, name: g.name, avatar_url: g.picture };
    return finish(c, tx.mode, profile, denied);
  });

  // ── Onboarding (gated by the onboard cookie, not the session) ──
  async function onboardPayload(c: Context<AppEnv>) {
    const sealed = getCookie(c, ONBOARD_COOKIE);
    return sealed ? openOnboard(sealed, c.env.COOKIE_SECRET) : null;
  }
  authApp.get("/onboard", async (c) => {
    const p = await onboardPayload(c);
    if (!p) return c.json({ error: "unauthorized" }, 401);
    return c.json({ provider: p.provider, label: p.label, email: p.email, name: p.name, avatar_url: p.avatar_url, suggested_handle: p.suggested_handle });
  });
  authApp.get("/handle-check", async (c) => {
    // Onboarding (no session yet) OR a signed-in person checking a rename target — either
    // capability is enough. sessionGate lets this path through as public, so both branches
    // are checked here.
    const onboarding = await onboardPayload(c);
    const me = onboarding ? null : await resolveSessionPrincipal(c);
    if (!onboarding && !me) return c.json({ error: "unauthorized" }, 401);
    // Persons are global, so this answers "is there a person called X" — capped per caller: the
    // signed-in person, or the provider account an onboarding cookie was sealed for.
    if (me) c.set("principal", me);
    const refused = await rateLimited(c, "handle_check", onboarding ? `onboard:${onboarding.provider}:${onboarding.subject}` : undefined);
    if (refused) return refused;
    return c.json(await handleAvailable(c.var.p, (c.req.query("handle") ?? "").trim()));
  });
  const OnboardWrite = z.object({ handle: z.string().trim(), name: z.string().trim().max(120).nullable().optional(), color: z.enum(PERSON_COLORS) });
  authApp.post("/onboard", async (c) => {
    const p = await onboardPayload(c);
    if (!p) return c.json({ error: "unauthorized" }, 401);
    const parsed = OnboardWrite.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
    // A sealed onboard cookie is a capability, but it can be replayed (a second POST
    // with the same cookie and a different handle) — once the (provider, subject) pair
    // is actually linked, treat the cookie as spent (a replay racing past this is caught by the batch below).
    if (await findIdentity(c.var.p, p.provider, p.subject)) {
      deleteCookie(c, ONBOARD_COOKIE, { path: "/" });
      return c.json({ error: "already_onboarded" }, 409);
    }
    const avail = await handleAvailable(c.var.p, parsed.data.handle);
    if (!avail.available) return c.json({ error: avail.reason === "taken" ? "handle_taken" : `handle_${avail.reason}` }, avail.reason === "taken" ? 409 : 400);
    try {
      // The person and the sign-in that names them in ONE batch: the findIdentity pre-check above closes the
      // common replay window, and a second request racing past it collides on the (provider, subject) key and
      // writes nothing — never a persons row with no identity. `p.email` is provider-verified (completeSignIn's
      // contract) — recorded on the identity (Q1).
      await createPersonWithIdentity(c.var.p,
        { handle: parsed.data.handle, name: parsed.data.name ?? p.name, color: parsed.data.color, avatar_url: p.avatar_url, avatar_source: p.provider, email: p.email },
        { provider: p.provider, subject: p.subject, label: p.label, verifiedEmail: p.email, providerUid: p.uid });
    } catch (e) {
      if (e instanceof HandleTakenError) return c.json({ error: "handle_taken" }, 409);
      if (e instanceof IdentityTakenError) return c.json({ error: "already_onboarded" }, 409);
      throw e;
    }
    // A new person's one org is their Sample workspace (src/orgs/sample.ts; organizations.md › 1e) — made-up content
    // to try every tool with, and an org the MCP consent screen can offer. Created as THEM (its creator and owner),
    // before an MCP client's pending authorize is taken below. A failure is logged and sign-in carries on. Their
    // real org comes from an invite (`/api/invites`) or creating one (`/api/orgs`); the welcome mail goes out then
    // (src/orgs/mail.ts `welcomeFirstJoin`) — never for the sample.
    await createSampleOrgSafely(platform(c.env, parsed.data.handle), parsed.data.handle);
    await ensureEnvAdmin(c.var.p, c.env, parsed.data.handle, p); // `TROV_ADMINS` (src/auth/admins.ts); never throws
    deleteCookie(c, ONBOARD_COOKIE, { path: "/" });
    const { id } = await createSession(c.var.p, parsed.data.handle);
    await setSessionCookie(c, id, c.env.COOKIE_SECRET);
    // Signed up from an MCP client's authorize link: the SPA follows `redirect` back
    // to the consent screen instead of Get Started.
    const redirect = await takeOAuthPending(c);
    return c.json({ ok: true, handle: parsed.data.handle, ...(redirect ? { redirect } : {}) });
  });

  // ── LOCAL DEVELOPMENT ONLY: sign in as any seeded person (src/auth/dev-signin.ts; a bare 404 unless DEV_LOGIN is
  // set, the request came to a loopback origin and no live Stripe key is held) ──
  authApp.get("/dev/as", devSignIn);
  authApp.get("/dev/out", devSignOut);

  // ── Session-gated ──
  authApp.get("/me", async (c) => {
    const handle = c.get("principal").handle;
    // Every read below is independent of the others: ONE wait (`data-layer.md` › Round trips). The title is
    // read whether or not the person row is there, and used only when it is.
    // `avatar_url` goes out RESOLVED: an uploaded avatar (0036) outranks the provider's. §5.1: `orgs` (each with the caller's role), `superadmin` and `pending_invites` are what the SPA routes
    // on — an org picker when there is not exactly one.
    const [row, idRows, orgs, invites, superadmin] = await Promise.all([
      getPerson(c.var.p, handle), listIdentities(c.var.p, handle),
      listMyOrgs(c.var.p, handle, true), listMyInvites(c.var.p, handle), isSuperadmin(c.var.p, handle),
    ]);
    const identities = idRows.map((i) => ({ provider: i.provider, label: i.label, linked_at: i.linked_at }));
    return c.json({
      handle, name: row?.name ?? null, avatar_url: row ? avatarSrc(row) : null, color: row?.color ?? "stone", identities,
      orgs, superadmin, pending_invites: invites.length,
      // Told once that digests are off by default (0099_digests_opt_in). Asked further only of someone still to be told.
      digests_notice: row?.digests_notice === 1 && (await digestsOn(c.var.p)),
    });
  });
  authApp.post("/me/digests-notice/dismiss", async (c) => {
    await dismissDigestsNotice(c.var.p, c.get("principal").handle);
    return c.json({ ok: true });
  });
  const ProfileWrite = z.object({ name: z.string().trim().max(120).nullable().optional(), color: z.enum(PERSON_COLORS).optional() });
  authApp.put("/me", async (c) => {
    const parsed = ProfileWrite.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
    const row = await updateProfile(c.var.p, c.get("principal").handle, parsed.data);
    if (!row) return c.json({ error: "not found" }, 404);
    return c.json({ ok: true, name: row.name, color: row.color });
  });
  const HandleWrite = z.object({ handle: z.string().trim() });
  authApp.post("/me/handle", async (c) => {
    const parsed = HandleWrite.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid payload" }, 400);
    const oldHandle = c.get("principal").handle;
    const newHandle = parsed.data.handle;
    // Roles live on the membership and on `platform_admins`, both of which a rename carries
    // (HANDLE_COLUMNS) — there is no allowlist of handles left for a rename to fall out of.
    if (oldHandle.toLowerCase() === newHandle.toLowerCase()) return c.json({ error: "handle_same" }, 400);
    const r = await renamePerson(c.var.p, oldHandle, newHandle);
    if (!r.ok) {
      if (r.reason === "taken") return c.json({ error: "handle_taken" }, 409);
      // Defensive only — oldHandle always comes from a live session, so the person
      // is guaranteed to exist; this branch is unreachable from this route in practice.
      if (r.reason === "not_found") return c.json({ error: "not found" }, 404);
      return c.json({ error: `handle_${r.reason}` }, 400);
    }
    return c.json({ ok: true, handle: newHandle });
  });
  authApp.post("/identities/:provider/unlink", async (c) => {
    const provider = c.req.param("provider");
    if (provider !== "github" && provider !== "google") return c.json({ error: "unknown provider" }, 400);
    const r = await unlinkIdentity(c.var.p, c.get("principal").handle, provider);
    if (r === "last_identity") return c.json({ error: "last_identity" }, 409);
    if (r === "not_found") return c.json({ error: "not linked" }, 404);
    return c.json({ ok: true });
  });
  authApp.post("/logout", async (c) => {
    const id = await readSessionCookie(c, c.env.COOKIE_SECRET);
    if (id) await deleteSession(c.var.p, id);
    clearSessionCookie(c);
    return c.json({ ok: true });
  });
  // ── Deleting one's own account (src/deletion/person.ts; docs/architecture/organizations.md › What deletion
  // removes and what it keeps). A person's act — session cookie only, never a token's (invariant 2): the POST
  // refuses a request carrying an Authorization header, and nothing reachable from src/mcp.ts imports the
  // deletion core. The preview says what would happen and what stands in the way; the POST re-checks it.
  authApp.get("/me/deletion", async (c) => {
    const me = c.get("principal").handle;
    const preview = await accountDeletionPreview(c.var.p, me, { by: "self", actor: me });
    return preview ? c.json(preview, 200, { "cache-control": "no-store" }) : c.json({ error: "not_found" }, 404);
  });
  authApp.post("/me/delete", cookieOnly, async (c) => {
    const me = c.get("principal").handle;
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!confirms(b?.confirm, me)) return c.json(confirmMismatch("handle"), 400);
    try {
      await deleteAccount(c.env, c.var.p, me, { by: "self", actor: me }, f);
    } catch (e) {
      const refused = deletionRefusal(e);
      if (refused) return c.json(refused.body, refused.status);
      throw e;
    }
    // Every session of theirs is gone with the account; this browser's cookie goes too.
    clearSessionCookie(c);
    return c.json({ ok: true });
  });
  // Settings › Connected apps: the caller's OAuth connections — USER-level (every org the person
  // connected an app into; each row names its org). Session-cookie only, never MCP: dropping one refuses a
  // request carrying an Authorization header (`cookieOnly`). Someone else's id is the same 404 as an unknown one.
  authApp.get("/oauth-grants", async (c) => c.json({ grants: await listGrants(c.var.p, c.get("principal").handle) }));
  authApp.post("/oauth-grants/:id/revoke", cookieOnly, async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || !(await revokeGrant(c.var.p, c.get("principal").handle, id, Date.now()))) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  // Settings › MCP access: change what one of the caller's OWN connections can reach (0051). These are
  // a PERSON's acts — session cookie only, never an MCP tool (CLAUDE.md invariant 2; each refuses a request
  // carrying an Authorization header, `cookieOnly`): which organizations a manual connection
  // may use, which one it acts in, and whether it is manual or follows the repository. An organization
  // is named by slug and bound through `resolveTenant` (a live membership check), so someone else's
  // grant id, an unknown id, an org the caller is not in and a suspended one are all the same 404.
  // Every answer carries the caller's connections as they now stand.
  const GRANT_SCOPE_STATUS: Record<GrantScopeCode, 404 | 409> = { not_found: 404, not_allowed: 409, not_manual: 409, current_org: 409, last_org: 409 };
  const GRANT_SCOPE_MESSAGE: Record<GrantScopeCode, string> = {
    not_found: "not_found",
    not_allowed: "This connection is not allowed to use that organization. Turn it on first.",
    not_manual: "This connection follows the repository. Change it to manual to choose its organizations.",
    current_org: "That is the organization this connection is working in. Switch it to another one first.",
    last_org: "A connection needs at least one organization. Disconnect it instead.",
  };
  const grantScope = (path: string, act: (a: { handle: string; id: number; body: Record<string, unknown>; c: Context<AppEnv> }) => Promise<void>) =>
    authApp.post(path, cookieOnly, async (c) => {
      const handle = c.get("principal").handle;
      const id = Number(c.req.param("id"));
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!Number.isInteger(id) || !body || typeof body !== "object") return c.json({ error: "bad_request" }, 400);
      try {
        await act({ handle, id, body, c });
      } catch (e) {
        if (e instanceof GrantScopeError) return c.json({ error: e.code, message: GRANT_SCOPE_MESSAGE[e.code] }, GRANT_SCOPE_STATUS[e.code]);
        if (e instanceof PlanLimitError) return c.json(e.refusal, PLAN_LIMIT_STATUS);
        throw e;
      }
      return c.json({ ok: true, grants: await listGrants(c.var.p, handle) });
    });
  /** The caller's LIVE membership of the org a body names — or the 404 every miss shares. */
  const memberOrg = async (c: Context<AppEnv>, handle: string, slug: unknown) => {
    const ctx = typeof slug === "string" && slug ? await resolveTenant(c.env, handle, slug) : null;
    if (!ctx) throw new GrantScopeError("not_found");
    return ctx;
  };
  grantScope("/oauth-grants/:id/orgs", async ({ handle, id, body, c }) => {
    if (typeof body.on !== "boolean") throw new GrantScopeError("not_found");
    await setGrantOrg(c.var.p, await memberOrg(c, handle, body.org), id, body.on);
  });
  grantScope("/oauth-grants/:id/current", async ({ handle, id, body, c }) => {
    await requireOwnGrant(c.var.p, handle, id);
    await setGrantCurrent(await memberOrg(c, handle, body.org), id);
  });
  grantScope("/oauth-grants/:id/mode", async ({ handle, id, body, c }) => {
    if (body.mode === "repo") return setGrantMode(c.var.p, handle, id, { mode: "repo" });
    if (body.mode !== "manual") throw new GrantScopeError("not_found");
    await setGrantMode(c.var.p, handle, id, { mode: "manual", ctx: await memberOrg(c, handle, body.org) });
  });
  return authApp;
}

export const authApp = buildAuthApp();
