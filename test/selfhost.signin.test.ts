// Sign-in on a self-hosted instance (docs/architecture/auth-identity-people.md › Who may sign up, › Superadmins
// from config; docs/architecture/env.md › This instance):
//   • a provider with no client id or secret answers 503 `signin_unavailable` — never a redirect with an empty id;
//   • `TROV_SIGNUP_ALLOW` lets a NEW person in only by verified email domain, GitHub organization or a pending
//     invitation; existing people always sign in; unset is open sign-up;
//   • `TROV_ADMINS` makes a matching GitHub login or verified email a superadmin at sign-in, once, and never removes one;
//   • `GET /api/instance` says all of it, publicly.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { Hono } from "hono";
import type { Env } from "../src/env";
import { app } from "../src/routes";
import { buildAuthApp, SIGNUP_DENIED } from "../src/auth/routes";
import { sessionGate, type AppEnv } from "../src/auth/principal";
import { hmacSeal } from "../src/auth/crypto";
import { signupRules } from "../src/auth/signup";
import { envAdmins, ENV_ADMIN_GRANTOR } from "../src/auth/admins";
import { signInPage } from "../src/auth/oauth-pages";
import { all, first, run } from "./helpers/db";
import { fakeGithubFetch } from "./helpers/github";
import { makeGoogleKeys, signIdToken, googleFetch, CLAIMS } from "./helpers/google";
import { ORG_B } from "./helpers/tenant";
import { HOSTED_INSTANCE_CONFIG, INSTANCE_CONFIG_PATH, type InstanceConfig } from "@shared/instance-config";

const e = env as unknown as Env;
const NOW = () => 1_800_000_100_000;
const tx = async () => `oauth_tx=${await hmacSeal("st.ver.signin", "test-cookie-secret")}`;
const cookieOf = (res: Response, name: string): string | null => new RegExp(`${name}=[^;,]+`).exec(res.headers.get("set-cookie") ?? "")?.[0] ?? null;
const VERIFIED = (email: string) => [{ email, primary: true, verified: true }];

function authWith(fetchImpl: typeof fetch): Hono<AppEnv> {
  const a = new Hono<AppEnv>();
  a.use("*", sessionGate);
  a.route("/auth", buildAuthApp({ fetchImpl, now: NOW }));
  return a;
}
/** A GitHub fake that also answers the org-membership check: 204 for `orgs`' members. */
function githubWithOrgs(login: string, emails: { email: string; primary: boolean; verified: boolean }[], orgs: string[] = []): typeof fetch {
  const base = fakeGithubFetch({ login, name: null, avatar_url: null }, emails);
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const m = /^https:\/\/api\.github\.com\/orgs\/([^/]+)\/members\/([^/]+)$/.exec(url);
    if (m) return new Response(null, { status: orgs.includes(m[1]) && m[2] === login ? 204 : 404 });
    return base(input, init);
  }) as typeof fetch;
}
const github = async (envOver: Env, login: string, emails: { email: string; primary: boolean; verified: boolean }[] = [], orgs: string[] = []) =>
  authWith(githubWithOrgs(login, emails, orgs)).request("/auth/callback?code=c&state=st", { headers: { cookie: await tx() } }, envOver);
const google = async (envOver: Env, claims: Record<string, unknown> = {}) => {
  const keys = await makeGoogleKeys();
  return authWith(googleFetch(keys, { idToken: await signIdToken(keys, { ...CLAIMS, ...claims }) }).fetchImpl)
    .request("/auth/google/callback?code=c&state=st", { headers: { cookie: await tx() } }, envOver);
};
async function onboard(envOver: Env, callback: Response, handle: string): Promise<void> {
  expect([callback.status, callback.headers.get("location")]).toEqual([302, "/#onboard"]);
  const res = await app.request("/auth/onboard", {
    method: "POST", headers: { cookie: cookieOf(callback, "onboard")!, "content-type": "application/json" },
    body: JSON.stringify({ handle, name: null, color: "sky" }),
  }, envOver);
  expect(res.status).toBe(200);
}
const isAdmin = async (handle: string) => !!(await first(env.DB, `SELECT 1 AS x FROM platform_admins WHERE person = ? COLLATE NOCASE`, handle));

describe("sign-in providers", () => {
  it("GitHub unconfigured: /auth/login is a 503 with a clear error, not a redirect", async () => {
    for (const over of [{ GITHUB_CLIENT_ID: "" }, { GITHUB_CLIENT_SECRET: undefined }]) {
      const res = await app.request("/auth/login", {}, { ...e, ...over });
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: "signin_unavailable", provider: "github", message: "GitHub sign-in is not configured on this Trov instance." });
    }
  });
  it("Google unconfigured: the same 503 (a secret alone, or an id alone, is not configured)", async () => {
    for (const over of [{ GOOGLE_CLIENT_ID: "" }, { GOOGLE_CLIENT_SECRET: "" }]) {
      const res = await app.request("/auth/google/login", {}, { ...e, ...over });
      expect([res.status, ((await res.json()) as { provider: string }).provider]).toEqual([503, "google"]);
    }
  });
  it("configured: GitHub still redirects, asking only read:user user:email", async () => {
    const res = await app.request("/auth/login", {}, e);
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("scope")).toBe("read:user user:email");
  });
  it("a github-org: rule adds read:org to the GitHub request", async () => {
    const res = await app.request("/auth/login", {}, { ...e, TROV_SIGNUP_ALLOW: "github-org:acme" });
    expect(new URL(res.headers.get("location")!).searchParams.get("scope")).toBe("read:user user:email read:org");
  });
  it("the MCP sign-in page offers only the configured providers", () => {
    const both = signInPage("C");
    expect(both).toContain(`href="/auth/login"`);
    expect(both).toContain(`href="/auth/google/login"`);
    const googleOnly = signInPage("C", { github: false, google: true });
    expect(googleOnly).not.toContain(`href="/auth/login"`);
    expect(googleOnly).toContain(`class="btn primary" href="/auth/google/login"`);
    expect(signInPage("C", { github: false, google: false })).toContain("No sign-in provider is configured");
  });
});

describe("TROV_SIGNUP_ALLOW", () => {
  it("parses domains and GitHub orgs; ignores anything else; unset or blank is open", () => {
    expect(signupRules({ TROV_SIGNUP_ALLOW: " @Acme.com, github-org:Acme-Inc ,nonsense, @, github-org: " })).toEqual({ domains: ["acme.com"], githubOrgs: ["acme-inc"] });
    expect(signupRules({})).toBeNull();
    expect(signupRules({ TROV_SIGNUP_ALLOW: "  " })).toBeNull();
    // A set var with nothing usable is NOT open: it lets nobody new in.
    expect(signupRules({ TROV_SIGNUP_ALLOW: "acme.com" })).toEqual({ domains: [], githubOrgs: [] });
  });

  const RESTRICTED: Env = { ...e, TROV_SIGNUP_ALLOW: "@acme.test, github-org:acme" };

  it("unset: a new GitHub person reaches onboarding (open sign-up)", async () => {
    const res = await github(e, "stranger", VERIFIED("s@elsewhere.test"));
    expect(res.headers.get("location")).toBe("/#onboard");
  });
  it("a new person who matches nothing is refused, and nothing is written", async () => {
    const res = await github(RESTRICTED, "stranger", VERIFIED("s@elsewhere.test"));
    expect([res.status, res.headers.get("location")]).toEqual([302, SIGNUP_DENIED]);
    expect(cookieOf(res, "onboard")).toBeNull();
    expect(await first(env.DB, `SELECT 1 AS x FROM identities WHERE subject = 'stranger'`)).toBeNull();
    const g = await google(RESTRICTED, { email: "x@elsewhere.test", sub: "g-new-1" });
    expect(g.headers.get("location")).toBe(SIGNUP_DENIED);
  });
  it("lets in a verified email at an allowed domain (exactly that domain), by either provider", async () => {
    expect((await github(RESTRICTED, "acmedev", VERIFIED("dev@ACME.test"))).headers.get("location")).toBe("/#onboard");
    expect((await google(RESTRICTED, { email: "kim@acme.test", sub: "g-new-2" })).headers.get("location")).toBe("/#onboard");
    expect((await github(RESTRICTED, "subdev", VERIFIED("dev@eu.acme.test"))).headers.get("location")).toBe(SIGNUP_DENIED);
  });
  it("lets in a member of an allowed GitHub organization", async () => {
    expect((await github(RESTRICTED, "orgdev", [], ["acme"])).headers.get("location")).toBe("/#onboard");
    expect((await github(RESTRICTED, "otherdev", [], ["not-acme"])).headers.get("location")).toBe(SIGNUP_DENIED);
  });
  it("lets in an invitee: a pending invite to their verified email or their GitHub login", async () => {
    await run(env.DB, `INSERT INTO org_invites (org_id, github_login, email, role, invited_by, status, created_at) VALUES (?, NULL, 'guest@elsewhere.test', 'member', 'AndresL230', 'pending', '2026-12-01T00:00:00Z')`, ORG_B);
    await run(env.DB, `INSERT INTO org_invites (org_id, github_login, email, role, invited_by, status, created_at) VALUES (?, 'InvitedDev', NULL, 'member', 'AndresL230', 'pending', '2026-12-01T00:00:00Z')`, ORG_B);
    expect((await google(RESTRICTED, { email: "guest@elsewhere.test", sub: "g-new-3" })).headers.get("location")).toBe("/#onboard");
    expect((await github(RESTRICTED, "inviteddev", VERIFIED("i@elsewhere.test"))).headers.get("location")).toBe("/#onboard");
  });
  it("an existing person always signs in, whatever the list says", async () => {
    const res = await github(RESTRICTED, "AndresL230", VERIFIED("andres@saplinglearn.org"));
    expect([res.status, res.headers.get("location")]).toEqual([302, "/"]);
    expect(cookieOf(res, "session")).not.toBeNull();
  });
});

describe("TROV_ADMINS", () => {
  it("parses GitHub logins (a leading @ dropped) and emails; blank is null", () => {
    expect(envAdmins({ TROV_ADMINS: "@Octo, ops@Example.com , ,dev" })).toEqual({ logins: new Set(["octo", "dev"]), emails: new Set(["ops@example.com"]) });
    expect(envAdmins({ TROV_ADMINS: " , " })).toBeNull();
    expect(envAdmins({})).toBeNull();
  });

  it("unset: signing in grants nothing", async () => {
    const res = await github(e, "lpcooper-arch", VERIFIED("luke@x.test"));
    expect(res.headers.get("location")).toBe("/");
    expect(await isAdmin("lpcooper-arch")).toBe(false);
  });

  it("an existing person whose GitHub login is listed becomes a superadmin at sign-in, once, audited and idempotent", async () => {
    const ADMINS: Env = { ...e, TROV_ADMINS: "LPCooper-Arch" };
    expect(await isAdmin("lpcooper-arch")).toBe(false);
    await github(ADMINS, "lpcooper-arch", VERIFIED("luke@x.test"));
    expect(await first(env.DB, `SELECT person, granted_by FROM platform_admins WHERE person = 'lpcooper-arch'`)).toEqual({ person: "lpcooper-arch", granted_by: ENV_ADMIN_GRANTOR });
    await github(ADMINS, "lpcooper-arch", VERIFIED("luke@x.test"));
    expect(await all(env.DB, `SELECT actor, target FROM org_admin_audit WHERE action = 'platform.admin.grant' AND target = 'lpcooper-arch'`)).toEqual([{ actor: ENV_ADMIN_GRANTOR, target: "lpcooper-arch" }]);
  });

  it("a new person matched by verified email becomes a superadmin when onboarding creates them", async () => {
    const ADMINS: Env = { ...e, TROV_ADMINS: "ops@newco.test" };
    const cb = await google(ADMINS, { email: "ops@newco.test", sub: "g-ops" });
    await onboard(ADMINS, cb, "ops");
    expect(await isAdmin("ops")).toBe(true);
  });

  it("a Trov handle is never matched (only what the provider vouched for), and an unverified address is not either", async () => {
    // `newbie` is listed as a login; a Google sign-in that picks the HANDLE newbie does not count.
    const ADMINS: Env = { ...e, TROV_ADMINS: "newbie" };
    const cb = await google(ADMINS, { email: "x@y.test", sub: "g-handle" });
    await onboard(ADMINS, cb, "newbie");
    expect(await isAdmin("newbie")).toBe(false);
  });

  it("taking a name off the list removes nobody", async () => {
    await run(env.DB, `INSERT OR IGNORE INTO platform_admins (person, granted_at, granted_by) VALUES ('lpcooper-arch', '2026-12-01T00:00:00Z', 'TROV_ADMINS')`);
    await github({ ...e, TROV_ADMINS: "someone-else" }, "lpcooper-arch", VERIFIED("luke@x.test"));
    expect(await isAdmin("lpcooper-arch")).toBe(true);
  });
});

describe("GET /api/instance", () => {
  const get = async (over: Partial<Env> = {}, origin = "https://trov.test") => {
    const res = await app.request(`${origin}${INSTANCE_CONFIG_PATH}`, {}, { ...e, ...over });
    return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as InstanceConfig };
  };

  it("is public and, with today's trov.dev settings, answers the hosted config", async () => {
    const r = await get({ PUBLIC_ORIGIN: "https://trov.dev", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", SUPPORT_NOTIFY_EMAIL: "hello@trov.dev" });
    expect([r.status, r.cache]).toEqual([200, "no-store"]);
    expect(r.body).toEqual(HOSTED_INSTANCE_CONFIG);
  });

  it("self-hosted, one provider, restricted sign-up, no billing, its own names", async () => {
    const r = await get({
      TROV_SELF_HOSTED: "true", GITHUB_CLIENT_ID: "", TROV_SIGNUP_ALLOW: "@acme.test", PUBLIC_ORIGIN: "https://trov.acme.test/",
      TROV_SOURCE_REPO: "https://github.com/acme/trov/", LEGAL_ENTITY: "Acme Corp", MAIL_FROM: "Trov <trov@acme.test>", SANDBOX: undefined,
    });
    expect(r.body).toEqual({
      selfHosted: true, signIn: { github: false, google: true }, signup: "restricted", billing: false, sandboxes: false,
      publicOrigin: "https://trov.acme.test", sourceRepo: "https://github.com/acme/trov", legalEntity: "Acme Corp", legalPages: false,
      mailFrom: "trov@acme.test", contactEmail: "trov@acme.test",
    });
  });

  it("self-hosted with nothing named: no company, the request's origin, the upstream source", async () => {
    const r = await get({ TROV_SELF_HOSTED: "TRUE", PUBLIC_ORIGIN: "" }, "https://my-trov.workers.dev");
    expect(r.body).toMatchObject({ selfHosted: true, legalEntity: null, legalPages: false, publicOrigin: "https://my-trov.workers.dev", sourceRepo: HOSTED_INSTANCE_CONFIG.sourceRepo, contactEmail: "hello@trov.dev" });
    expect((await get({ TROV_SELF_HOSTED: "yes" })).body.selfHosted).toBe(false);
  });
});
