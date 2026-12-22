// Sign-in on a self-hosted instance (docs/architecture/auth-identity-people.md › Who may sign up, › Superadmins
// from config; docs/architecture/env.md › This instance):
//   • a provider with no client id or secret answers 503 `signin_unavailable`, never a redirect with an empty id;
//   • `TROV_SIGNUP_ALLOW` lets a NEW person in only by verified email at an exact domain, active GitHub organization
//     membership (fail closed) or a recent pending invitation from a working org; existing people always sign in;
//     unset is open sign-up and asks nothing;
//   • `TROV_ADMINS` makes a matching GitHub account id, Google sub or verified email a superadmin at sign-in, once,
//     never a bare login (ignored and logged), and never removes one;
//   • `GET /api/instance` says all of it, publicly.
import { describe, it, expect, vi } from "vitest";
import { env } from "cloudflare:test";
import { Hono } from "hono";
import type { Env } from "../src/env";
import { app } from "../src/routes";
import { buildAuthApp, SIGNUP_DENIED } from "../src/auth/routes";
import { sessionGate, type AppEnv } from "../src/auth/principal";
import { hmacSeal } from "../src/auth/crypto";
import { signupRules, inviteMaxAgeDays, DEFAULT_INVITE_MAX_AGE_DAYS, emailDomain, githubMember } from "../src/auth/signup";
import { envAdmins, matchesEnvAdmins, ENV_ADMIN_GRANTOR } from "../src/auth/admins";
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
type Email = { email: string; primary: boolean; verified: boolean };
/** How the fake GitHub answers the org checks, per org: `active` / `pending` (GET /user/memberships/orgs/{org} 200
 *  with that state), `public` (that call 403s, the public-members call says 204), `hidden` (403, not public),
 *  `error` (500), `throw` (a network failure), `redirect` (302), `other-org` (200 active, but for another org). */
type OrgAnswer = "active" | "pending" | "public" | "hidden" | "error" | "throw" | "redirect" | "other-org";
interface GhOpts { emails?: Email[]; orgs?: Record<string, OrgAnswer>; id?: number; created_at?: string }
/** A GitHub fake that also answers the org-membership checks, and records what was asked. */
function githubWithOrgs(login: string, o: GhOpts = {}, asked: string[] = []): typeof fetch {
  const base = fakeGithubFetch({ login, name: null, avatar_url: null, id: o.id, created_at: o.created_at }, o.emails ?? []);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const mine = /^https:\/\/api\.github\.com\/user\/memberships\/orgs\/([^/]+)$/.exec(url);
    const pub = /^https:\/\/api\.github\.com\/orgs\/([^/]+)\/public_members\/([^/]+)$/.exec(url);
    if (mine || pub) {
      asked.push(`${mine ? "membership" : "public"}:${(mine ?? pub)![1]}:${init?.redirect ?? "follow"}`);
      const a = o.orgs?.[(mine ?? pub)![1]];
      if (a === "throw") throw new TypeError("network down");
      if (pub) return new Response(null, { status: a === "public" && pub[2] === login ? 204 : 404 });
      if (a === "active" || a === "pending") return json(200, { state: a, role: "member", organization: { login: mine![1] } });
      if (a === "other-org") return json(200, { state: "active", role: "member", organization: { login: "someone-else" } });
      if (a === "public" || a === "hidden") return json(403, { message: "Forbidden" });
      if (a === "error") return json(500, { message: "boom" });
      if (a === "redirect") return new Response(null, { status: 302, headers: { location: "https://evil.test/" } });
      return json(404, { message: "Not Found" });
    }
    return base(input, init);
  }) as typeof fetch;
}
const githubAs = async (envOver: Env, login: string, o: GhOpts = {}, asked: string[] = []) =>
  authWith(githubWithOrgs(login, o, asked)).request("/auth/callback?code=c&state=st", { headers: { cookie: await tx() } }, envOver);
const github = async (envOver: Env, login: string, emails: Email[] = [], orgs: string[] = []) =>
  githubAs(envOver, login, { emails, orgs: Object.fromEntries(orgs.map((org) => [org, "active" as const])) });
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
/** An ISO time `days` before the fake clock. */
const daysAgo = (days: number) => new Date(NOW() - days * 86_400_000).toISOString();
async function invite(to: { email?: string; login?: string }, o: { at?: string; status?: string; org?: string } = {}): Promise<void> {
  await run(env.DB, `INSERT INTO org_invites (org_id, github_login, email, role, invited_by, status, created_at) VALUES (?, ?, ?, 'member', 'AnyaL512', ?, ?)`,
    o.org ?? ORG_B, to.login ?? null, to.email ?? null, o.status ?? "pending", o.at ?? daysAgo(1));
}
const ONBOARD = "/#onboard";
const where = (res: Response) => res.headers.get("location");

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
    expect(signupRules({ TROV_SIGNUP_ALLOW: " @Acme.com, github-org:Acme-Inc ,nonsense, @, github-org: " })).toEqual({ domains: ["acme.com"], githubOrgs: ["acme-inc"], inviteMaxAgeDays: 14 });
    expect(signupRules({})).toBeNull();
    expect(signupRules({ TROV_SIGNUP_ALLOW: "  " })).toBeNull();
    // A set var with nothing usable is NOT open: it lets nobody new in.
    expect(signupRules({ TROV_SIGNUP_ALLOW: "acme.com" })).toEqual({ domains: [], githubOrgs: [], inviteMaxAgeDays: 14 });
    // No wildcard or suffix form is accepted as a domain entry.
    expect(signupRules({ TROV_SIGNUP_ALLOW: "@*.acme.com, @.acme.com, *@acme.com" })?.domains).toEqual([]);
  });
  it("TROV_INVITE_MAX_AGE_DAYS: a whole number of days from 0 up; anything else is the default 14", () => {
    expect(inviteMaxAgeDays({})).toBe(DEFAULT_INVITE_MAX_AGE_DAYS);
    expect(DEFAULT_INVITE_MAX_AGE_DAYS).toBe(14);
    expect(inviteMaxAgeDays({ TROV_INVITE_MAX_AGE_DAYS: " 30 " })).toBe(30);
    expect(inviteMaxAgeDays({ TROV_INVITE_MAX_AGE_DAYS: "0" })).toBe(0);
    for (const bad of ["-1", "1.5", "two", "99999", "1e3"]) expect(inviteMaxAgeDays({ TROV_INVITE_MAX_AGE_DAYS: bad })).toBe(14);
  });
  it("emailDomain is the exact part after the last @", () => {
    expect(emailDomain("Dev@ACME.test")).toBe("acme.test");
    expect(emailDomain(`"dev@acme.test"@evil.test`)).toBe("evil.test");
    expect([emailDomain(null), emailDomain("nope"), emailDomain("x@"), emailDomain("@acme.test")]).toEqual([null, null, null, null]);
  });

  it("domains compare ASCII-only: a non-ASCII entry is refused and logged, a non-ASCII address has no domain", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // "@acme.\u212Aom" would fold to "@acme.kom" under Unicode lowercasing.
      expect(signupRules({ TROV_SIGNUP_ALLOW: "@ACME.test, @acme.\u212Aom, github-org:\u212Aorp" })).toEqual({ domains: ["acme.test"], githubOrgs: [], inviteMaxAgeDays: 14 });
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("outside ASCII")).length).toBe(2);
    } finally { warn.mockRestore(); }
    expect(emailDomain("dev@acme.\u212Aom")).toBeNull();
    expect(emailDomain("dev@\u0130stanbul.test")).toBeNull(); // dotted capital I: Unicode folding would add a combining mark
    expect(emailDomain("Dev@ACME.Test")).toBe("acme.test");
  });

  const RESTRICTED: Env = { ...e, TROV_SIGNUP_ALLOW: "@acme.test, github-org:acme" };

  it("unset: a new GitHub person reaches onboarding (open sign-up)", async () => {
    const res = await github(e, "stranger", VERIFIED("s@elsewhere.test"));
    expect(where(res)).toBe(ONBOARD);
  });
  it("a new person who matches nothing is refused, and nothing is written", async () => {
    const res = await github(RESTRICTED, "stranger", VERIFIED("s@elsewhere.test"));
    expect([res.status, where(res)]).toEqual([302, SIGNUP_DENIED]);
    expect(cookieOf(res, "onboard")).toBeNull();
    expect(await first(env.DB, `SELECT 1 AS x FROM identities WHERE subject = 'stranger'`)).toBeNull();
    const g = await google(RESTRICTED, { email: "x@elsewhere.test", sub: "g-new-1" });
    expect(where(g)).toBe(SIGNUP_DENIED);
  });
  it("an existing person always signs in, whatever the list says", async () => {
    const res = await github(RESTRICTED, "AnyaL512", VERIFIED("anya@example.net"));
    expect([res.status, where(res)]).toEqual([302, "/"]);
    expect(cookieOf(res, "session")).not.toBeNull();
  });

  describe("@domain entries", () => {
    it("let in a verified email at exactly that domain, by either provider", async () => {
      expect(where(await github(RESTRICTED, "acmedev", VERIFIED("dev@ACME.test")))).toBe(ONBOARD);
      expect(where(await google(RESTRICTED, { email: "kim@acme.test", sub: "g-new-2" }))).toBe(ONBOARD);
    });
    it("refuse a subdomain, a longer name that ends in the domain, and one that only starts with it", async () => {
      for (const [login, email] of [["sub1", "dev@eu.acme.test"], ["suf1", "dev@evilacme.test"], ["pre1", "dev@acme.test.evil.io"], ["quo1", `"dev@acme.test"@evil.io`]]) {
        expect([email, where(await github(RESTRICTED, login, VERIFIED(email)))]).toEqual([email, SIGNUP_DENIED]);
      }
      expect(where(await google(RESTRICTED, { email: "kim@acme.test.evil.io", sub: "g-suf" }))).toBe(SIGNUP_DENIED);
      expect(where(await google(RESTRICTED, { email: "kim@notacme.test", sub: "g-pre" }))).toBe(SIGNUP_DENIED);
    });
    it("count only a VERIFIED address: GitHub's unverified or non-primary one, Google's unverified one, never", async () => {
      expect(where(await github(RESTRICTED, "unv1", [{ email: "dev@acme.test", primary: true, verified: false }]))).toBe(SIGNUP_DENIED);
      expect(where(await github(RESTRICTED, "unv2", [{ email: "dev@acme.test", primary: false, verified: true }, { email: "me@elsewhere.test", primary: true, verified: true }]))).toBe(SIGNUP_DENIED);
      // Google refuses an unverified address before the allowlist is asked (the `unverified` card).
      expect(where(await google(RESTRICTED, { email: "kim@acme.test", sub: "g-unv", email_verified: false }))).toMatch(/^\/\?denied=unverified/);
    });
  });

  describe("github-org: entries", () => {
    it("ask for read:org, then ask GitHub about the signer's own membership without following redirects", async () => {
      const asked: string[] = [];
      expect(where(await githubAs(RESTRICTED, "orgdev", { orgs: { acme: "active" } }, asked))).toBe(ONBOARD);
      expect(asked).toEqual(["membership:acme:manual"]);
    });
    it("let in an active (private or public) member; a member only GitHub's public list shows passes too", async () => {
      expect(where(await githubAs(RESTRICTED, "privdev", { orgs: { acme: "active" } }))).toBe(ONBOARD);
      const asked: string[] = [];
      expect(where(await githubAs(RESTRICTED, "pubdev", { orgs: { acme: "public" } }, asked))).toBe(ONBOARD);
      expect(asked).toEqual(["membership:acme:manual", "public:acme:manual"]);
    });
    it("deny when GitHub does not say yes: a pending invitation, another org, a hidden member, an error, a redirect, the network", async () => {
      const cases: OrgAnswer[] = ["pending", "other-org", "hidden", "error", "redirect", "throw"];
      for (const [i, a] of cases.entries()) {
        expect([a, where(await githubAs(RESTRICTED, `deny${i}`, { orgs: { acme: a } }))]).toEqual([a, SIGNUP_DENIED]);
      }
      expect(where(await github(RESTRICTED, "otherdev", [], ["not-acme"]))).toBe(SIGNUP_DENIED);
    });
    it("githubMember on its own: only 200 active for that org, or 204 public, is yes", async () => {
      const f = (o: Record<string, OrgAnswer>) => githubWithOrgs("me", { orgs: o });
      expect(await githubMember("acme", "me", "t", f({ acme: "active" }))).toBe(true);
      expect(await githubMember("acme", "me", "t", f({ acme: "public" }))).toBe(true);
      expect(await githubMember("acme", "me", "t", f({ acme: "pending" }))).toBe(false);
      expect(await githubMember("acme", "me", "t", f({ acme: "throw" }))).toBe(false);
      expect(await githubMember("acme", "me", "t", f({}))).toBe(false);
    });
  });

  describe("invitations", () => {
    it("a recent pending invitation to the signer's verified email lets them in (case ignored)", async () => {
      await invite({ email: "Guest@Elsewhere.test" });
      expect(where(await google(RESTRICTED, { email: "guest@elsewhere.TEST", sub: "g-new-3" }))).toBe(ONBOARD);
      expect(where(await github(RESTRICTED, "guestgh", VERIFIED("GUEST@elsewhere.test")))).toBe(ONBOARD);
    });
    it("an email invitation does not admit a different or unverified address", async () => {
      await invite({ email: "guest@elsewhere.test" });
      expect(where(await google(RESTRICTED, { email: "other@elsewhere.test", sub: "g-other" }))).toBe(SIGNUP_DENIED);
      expect(where(await github(RESTRICTED, "unvguest", [{ email: "guest@elsewhere.test", primary: true, verified: false }]))).toBe(SIGNUP_DENIED);
    });
    it("counts only while younger than TROV_INVITE_MAX_AGE_DAYS (default 14; 0 = never)", async () => {
      await invite({ email: "old@elsewhere.test" }, { at: daysAgo(15) });
      await invite({ email: "edge@elsewhere.test" }, { at: daysAgo(13.9) });
      expect(where(await google(RESTRICTED, { email: "old@elsewhere.test", sub: "g-old" }))).toBe(SIGNUP_DENIED);
      expect(where(await google(RESTRICTED, { email: "edge@elsewhere.test", sub: "g-edge" }))).toBe(ONBOARD);
      expect(where(await google({ ...RESTRICTED, TROV_INVITE_MAX_AGE_DAYS: "30" }, { email: "old@elsewhere.test", sub: "g-old" }))).toBe(ONBOARD);
      expect(where(await google({ ...RESTRICTED, TROV_INVITE_MAX_AGE_DAYS: "0" }, { email: "edge@elsewhere.test", sub: "g-edge" }))).toBe(SIGNUP_DENIED);
    });
    it("counts only while pending", async () => {
      for (const status of ["accepted", "declined", "revoked"]) await invite({ email: `${status}@elsewhere.test` }, { status });
      for (const status of ["accepted", "declined", "revoked"]) {
        expect([status, where(await google(RESTRICTED, { email: `${status}@elsewhere.test`, sub: `g-${status}` }))]).toEqual([status, SIGNUP_DENIED]);
      }
    });
    it("does not count from a suspended, archived or Sample org", async () => {
      await invite({ email: "inv@elsewhere.test" });
      await run(env.DB, `UPDATE orgs SET suspended_at = ? WHERE id = ?`, daysAgo(0), ORG_B);
      expect(where(await google(RESTRICTED, { email: "inv@elsewhere.test", sub: "g-susp" }))).toBe(SIGNUP_DENIED);
      await run(env.DB, `UPDATE orgs SET suspended_at = NULL, archived_at = ? WHERE id = ?`, daysAgo(0), ORG_B);
      expect(where(await google(RESTRICTED, { email: "inv@elsewhere.test", sub: "g-arch" }))).toBe(SIGNUP_DENIED);
      await run(env.DB, `UPDATE orgs SET archived_at = NULL, sample = 1 WHERE id = ?`, ORG_B);
      expect(where(await google(RESTRICTED, { email: "inv@elsewhere.test", sub: "g-samp" }))).toBe(SIGNUP_DENIED);
      await run(env.DB, `UPDATE orgs SET sample = 0 WHERE id = ?`, ORG_B);
      expect(where(await google(RESTRICTED, { email: "inv@elsewhere.test", sub: "g-back" }))).toBe(ONBOARD);
    });
    it("a GitHub-login invitation counts only for an account created before it was sent", async () => {
      await invite({ login: "InvitedDev" }, { at: daysAgo(2) });
      // The person it was meant for: an account years old.
      expect(where(await githubAs(RESTRICTED, "inviteddev", { emails: VERIFIED("i@elsewhere.test"), created_at: "2019-05-01T10:00:00Z" }))).toBe(ONBOARD);
      // The same login registered (or renamed into) by an account made after the invitation: refused.
      expect(where(await githubAs(RESTRICTED, "inviteddev", { created_at: daysAgo(1) }))).toBe(SIGNUP_DENIED);
      // GitHub did not say when the account was made: refused (fail closed).
      expect(where(await githubAs(RESTRICTED, "inviteddev", {}))).toBe(SIGNUP_DENIED);
      // A Google sign-in never matches a login invitation.
      expect(where(await google(RESTRICTED, { email: "inviteddev@elsewhere.test", sub: "g-login" }))).toBe(SIGNUP_DENIED);
    });
    it("off (no TROV_SIGNUP_ALLOW): nothing about invitations is asked, everyone new reaches onboarding", async () => {
      await invite({ email: "old@elsewhere.test" }, { at: daysAgo(400) });
      expect(where(await google(e, { email: "old@elsewhere.test", sub: "g-off" }))).toBe(ONBOARD);
      expect(where(await google({ ...e, TROV_INVITE_MAX_AGE_DAYS: "0" }, { email: "nobody@elsewhere.test", sub: "g-off2" }))).toBe(ONBOARD);
    });
  });
});

describe("TROV_ADMINS", () => {
  it("parses github:<id>, google:<sub> and emails; a bare login (with or without @) is ignored and logged", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(envAdmins({ TROV_ADMINS: "GitHub:583231, google:1098765432109876543, Ops@Example.com , ,@octo-parse, dev-parse, github:abc" })).toEqual({
        githubIds: new Set(["583231"]), googleSubs: new Set(["1098765432109876543"]), emails: new Set(["ops@example.com"]),
        ignored: ["@octo-parse", "dev-parse", "github:abc"],
      });
      const logged = err.mock.calls.map((c) => String(c[0]));
      expect(logged.some((l) => l.includes(`"@octo-parse"`) && l.includes("github:<numeric id>"))).toBe(true);
      expect(logged.some((l) => l.includes(`"dev-parse"`))).toBe(true);
    } finally { err.mockRestore(); }
    expect(envAdmins({ TROV_ADMINS: " , " })).toBeNull();
    expect(envAdmins({})).toBeNull();
    // Only refused entries: nobody is made an admin.
    expect(envAdmins({ TROV_ADMINS: "octocat-only" })).toBeNull();
  });
  it("matchesEnvAdmins: the GitHub id, the Google sub, a verified email; never a GitHub login", () => {
    const list = envAdmins({ TROV_ADMINS: "github:42, google:g-sub-1, ops@example.com, octomatch" })!;
    expect(matchesEnvAdmins(list, { provider: "github", subject: "anyone", email: null, uid: "42" })).toBe(true);
    expect(matchesEnvAdmins(list, { provider: "github", subject: "octomatch", email: null, uid: "43" })).toBe(false);
    expect(matchesEnvAdmins(list, { provider: "github", subject: "x", email: null, uid: null })).toBe(false);
    expect(matchesEnvAdmins(list, { provider: "google", subject: "g-sub-1", email: null })).toBe(true);
    expect(matchesEnvAdmins(list, { provider: "google", subject: "G-SUB-1", email: null })).toBe(false); // a sub is exact
    expect(matchesEnvAdmins(list, { provider: "github", subject: "g-sub-1", email: null, uid: "1" })).toBe(false); // a sub only for Google
    expect(matchesEnvAdmins(list, { provider: "google", subject: "s", email: "OPS@example.com" })).toBe(true);
  });

  it("emails compare ASCII-only: a Kelvin sign (U+212A) is never folded to k, and a non-ASCII entry is refused and logged", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const list = envAdmins({ TROV_ADMINS: "kim@acme.test, \u212Aai@acme.test" })!;
      expect([...list.emails]).toEqual(["kim@acme.test"]);
      expect(list.ignored).toEqual(["\u212Aai@acme.test"]);
      expect(err.mock.calls.map((c) => String(c[0])).some((l) => l.includes("outside ASCII"))).toBe(true);
      // "\u212Aim" lowercases to "kim" under Unicode folding: never a match here.
      expect(matchesEnvAdmins(list, { provider: "google", subject: "s", email: "\u212Aim@acme.test" })).toBe(false);
      expect(matchesEnvAdmins(list, { provider: "google", subject: "s", email: "KIM@ACME.TEST" })).toBe(true);
      expect(envAdmins({ TROV_ADMINS: "\u212Aai@acme.test" })).toBeNull();
    } finally { err.mockRestore(); }
  });

  it("unset: signing in grants nothing", async () => {
    const res = await github(e, "lmhart-dev", VERIFIED("leah@x.test"));
    expect(where(res)).toBe("/");
    expect(await isAdmin("lmhart-dev")).toBe(false);
  });

  it("an existing person whose GitHub account id is listed becomes a superadmin at sign-in, once, audited and idempotent", async () => {
    const ADMINS: Env = { ...e, TROV_ADMINS: "github:4242" };
    expect(await isAdmin("lmhart-dev")).toBe(false);
    await githubAs(ADMINS, "lmhart-dev", { emails: VERIFIED("leah@x.test"), id: 4242 });
    expect(await first(env.DB, `SELECT person, granted_by FROM platform_admins WHERE person = 'lmhart-dev'`)).toEqual({ person: "lmhart-dev", granted_by: ENV_ADMIN_GRANTOR });
    await githubAs(ADMINS, "lmhart-dev", { emails: VERIFIED("leah@x.test"), id: 4242 });
    expect(await all(env.DB, `SELECT actor, target FROM org_admin_audit WHERE action = 'platform.admin.grant' AND target = 'lmhart-dev'`)).toEqual([{ actor: ENV_ADMIN_GRANTOR, target: "lmhart-dev" }]);
  });

  it("the claim race: a listed LOGIN grants nothing, and a listed id grants nothing to another account with that login", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // The operator wrote a login; whoever holds it (here a brand-new account) gets nothing.
      const byLogin: Env = { ...e, TROV_ADMINS: "future-admin" };
      await onboard(byLogin, await githubAs(byLogin, "future-admin", { id: 777 }), "future-admin");
      expect(await isAdmin("future-admin")).toBe(false);
    } finally { err.mockRestore(); }
    // The operator wrote the id of THEIR account; a different account signing in with any login is not it.
    const byId: Env = { ...e, TROV_ADMINS: "github:9001" };
    await onboard(byId, await githubAs(byId, "op-lookalike", { id: 9002 }), "op-lookalike");
    expect(await isAdmin("op-lookalike")).toBe(false);
  });

  it("a new person matched by GitHub id, Google sub or verified email becomes a superadmin when onboarding creates them", async () => {
    const ADMINS: Env = { ...e, TROV_ADMINS: "ops@newco.test, github:5150, google:g-root" };
    await onboard(ADMINS, await google(ADMINS, { email: "ops@newco.test", sub: "g-ops" }), "ops");
    expect(await isAdmin("ops")).toBe(true);
    await onboard(ADMINS, await githubAs(ADMINS, "newroot", { id: 5150 }), "newroot");
    expect(await isAdmin("newroot")).toBe(true);
    await onboard(ADMINS, await google(ADMINS, { email: "root@elsewhere.test", sub: "g-root" }), "groot");
    expect(await isAdmin("groot")).toBe(true);
  });

  it("an unverified address never matches", async () => {
    const ADMINS: Env = { ...e, TROV_ADMINS: "leah@x.test" };
    await githubAs(ADMINS, "lmhart-dev", { emails: [{ email: "leah@x.test", primary: true, verified: false }] });
    expect(await isAdmin("lmhart-dev")).toBe(false);
    await githubAs(ADMINS, "lmhart-dev", { emails: VERIFIED("leah@x.test") });
    expect(await isAdmin("lmhart-dev")).toBe(true);
  });

  it("a Trov handle is never matched (only what the provider vouched for)", async () => {
    const ADMINS: Env = { ...e, TROV_ADMINS: "newbie, github:newbie" };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await onboard(ADMINS, await google(ADMINS, { email: "x@y.test", sub: "g-handle" }), "newbie");
    } finally { err.mockRestore(); }
    expect(await isAdmin("newbie")).toBe(false);
  });

  it("taking a name off the list removes nobody", async () => {
    await run(env.DB, `INSERT OR IGNORE INTO platform_admins (person, granted_at, granted_by) VALUES ('lmhart-dev', '2026-12-01T00:00:00Z', 'TROV_ADMINS')`);
    await githubAs({ ...e, TROV_ADMINS: "github:1" }, "lmhart-dev", { emails: VERIFIED("leah@x.test"), id: 2 });
    expect(await isAdmin("lmhart-dev")).toBe(true);
  });
});

describe("GET /api/instance", () => {
  const get = async (over: Partial<Env> = {}, origin = "https://trov.test") => {
    const res = await app.request(`${origin}${INSTANCE_CONFIG_PATH}`, {}, { ...e, ...over });
    return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as InstanceConfig };
  };

  it("is public and, with today's trov.dev settings, answers the hosted config", async () => {
    const r = await get({ PUBLIC_ORIGIN: "https://trov.dev", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", SUPPORT_NOTIFY_EMAIL: "hello@trov.dev", ANTHROPIC_API_KEY: "sk-ant-x" });
    expect([r.status, r.cache]).toEqual([200, "no-store"]);
    expect(r.body).toEqual(HOSTED_INSTANCE_CONFIG);
  });

  it("self-hosted, one provider, restricted sign-up, no billing, its own names", async () => {
    const r = await get({
      TROV_SELF_HOSTED: "true", GITHUB_CLIENT_ID: "", TROV_SIGNUP_ALLOW: "@acme.test", PUBLIC_ORIGIN: "https://trov.acme.test/",
      TROV_SOURCE_REPO: "https://github.com/acme/trov/", LEGAL_ENTITY: "Acme Corp", MAIL_FROM: "Trov <trov@acme.test>", SANDBOX: undefined,
    });
    expect(r.body).toEqual({
      selfHosted: true, signIn: { github: false, google: true }, signup: "restricted", billing: false, ai: false, sandboxes: false,
      publicOrigin: "https://trov.acme.test", sourceRepo: "https://github.com/acme/trov", legalEntity: "Acme Corp", legalPages: false,
      mailFrom: "trov@acme.test", contactEmail: "trov@acme.test", sharesReports: false,
    });
  });

  it("ai: whether an Anthropic key is set, as a boolean, never the key", async () => {
    const res = await app.request(`https://trov.test${INSTANCE_CONFIG_PATH}`, {}, { ...e, ANTHROPIC_API_KEY: "sk-ant-secret" });
    const body = await res.text();
    expect((JSON.parse(body) as InstanceConfig).ai).toBe(true);
    expect(body).not.toContain("sk-ant-secret");
    expect((await get({ ANTHROPIC_API_KEY: "" })).body.ai).toBe(false);
    expect((await get({ ANTHROPIC_API_KEY: undefined })).body.ai).toBe(false);
  });

  it("sharesReports: only a self-hosted copy with the var \"true\" (the support form then says so)", async () => {
    expect((await get({ TROV_SELF_HOSTED: "true", TROV_SHARE_REPORTS: "true" })).body.sharesReports).toBe(true);
    expect((await get({ TROV_SELF_HOSTED: "true", TROV_SHARE_REPORTS: "1" })).body.sharesReports).toBe(false);
    expect((await get({ TROV_SHARE_REPORTS: "true" })).body.sharesReports).toBe(false);
  });

  it("self-hosted with nothing named: no company, the request's origin, the upstream source", async () => {
    const r = await get({ TROV_SELF_HOSTED: "TRUE", PUBLIC_ORIGIN: "" }, "https://my-trov.workers.dev");
    expect(r.body).toMatchObject({ selfHosted: true, legalEntity: null, legalPages: false, publicOrigin: "https://my-trov.workers.dev", sourceRepo: HOSTED_INSTANCE_CONFIG.sourceRepo, contactEmail: "hello@trov.dev" });
    expect((await get({ TROV_SELF_HOSTED: "yes" })).body.selfHosted).toBe(false);
  });
});
