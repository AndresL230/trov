/**
 * Security audit 1203, phase 2: MCP org resolution and OAuth (docs/security/audit-1203/phase-2-mcp-oauth.md).
 *
 * Each finding's test asserts the SECURE behaviour. Both findings here are FIXED, so each is a plain `it` (it was an
 * `it.fails` while the finding was open). Setup runs inside `arrange()`: a setup that throws returns null and the
 * test then fails on `ready()`, so a broken harness is never mistaken for a held finding.
 *
 * Nothing here leaves the test Worker: every request goes through `app.request` with the test env.
 * The "live key" below is the same obviously fake string test/seed-scenarios.test.ts uses.
 */
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { app } from "../src/routes";
import type { Env } from "../src/env";
import { pkce } from "../src/auth/crypto";
import { registerClient } from "../src/auth/oauth";
import { devSignInAllowed, devLogin, devLoginContext } from "../src/auth/dev-signin";
import { resolvePrincipalOrDev, type AppEnv } from "../src/auth/principal";
import { carriesSession } from "../src/site";
import { route_triage } from "../src/tools/writes";
import { savePrompt, PromptSaveInput } from "../src/tools/prompts";
import { Hono } from "hono";
import { cookieFor } from "./helpers/persons";
import { platformCtx, systemCtx } from "./helpers/tenant";

const e = env as unknown as Env;
const REDIRECT = "http://localhost:4444/callback";
/** A deployed origin: not loopback, https. */
const DEPLOYED = "https://trov.dev";
/** The seed's owner of SaplingLearn AND the seed's one superadmin (scripts/seed/reset.mjs). */
const SEEDED_SUPERADMIN = "AndresL230";
/** A Worker that (by mistake) holds DEV_LOGIN while deployed and holding a live Stripe key: the two things
 *  `devSignInAllowed` refuses on. */
const misconfigured = (): Env => ({ ...e, DEV_LOGIN: SEEDED_SUPERADMIN, STRIPE_SECRET_KEY: "sk_live_abc" });

async function arrange<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch (err) {
    console.error("audit-1203 setup failed:", err instanceof Error ? err.stack : String(err));
    throw err; // the findings are plain tests now: a broken setup must fail the test, not pass it
  }
}
const must = (cond: unknown, what: string): void => { if (!cond) throw new Error(`setup: ${what}`); };
/** The arranged setup, or a failed test: a plain `it` must never pass because its setup broke. */
function ready<T>(got: T | null): T {
  if (got === null) throw new Error("audit-1203 setup failed (its error is logged above)");
  return got;
}

const form = (o: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });
const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "";
const lastGrant = () => env.DB.prepare(`SELECT id, person, org_id FROM oauth_grants ORDER BY id DESC LIMIT 1`).first<{ id: number; person: string; org_id: string }>();

async function registered() {
  const c = await registerClient(platformCtx(), { client_name: "Audit client", redirect_uris: [REDIRECT] }, Date.now());
  const { verifier, challenge } = await pkce();
  const qs = new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "st-1" });
  return { c, verifier, qs };
}

/** The whole authorization-code flow against `origin` with `headers` (a cookie, or nothing at all) and `withEnv`.
 *  Returns the access token, or null with the step that refused. */
async function authorize(origin: string, headers: Record<string, string>, withEnv: Env, fields: [string, string][]): Promise<{ token: string | null; stoppedAt: string }> {
  const { c, verifier, qs } = await registered();
  const page = await app.request(`${origin}/oauth/authorize?${qs}`, { headers }, withEnv);
  const csrf = csrfOf(await page.text());
  if (!csrf) return { token: null, stoppedAt: `consent page (${page.status}, no consent form)` };
  const body = new URLSearchParams(qs);
  body.set("csrf", csrf);
  body.set("decision", "allow");
  for (const [k, v] of fields) body.append(k, v);
  const allowed = await app.request(`${origin}/oauth/authorize`, { method: "POST", headers: { ...headers, "content-type": "application/x-www-form-urlencoded" }, body: body.toString() }, withEnv);
  const code = allowed.status === 302 ? new URL(allowed.headers.get("location")!).searchParams.get("code") : null;
  if (!code) return { token: null, stoppedAt: `consent POST (${allowed.status})` };
  const t = await app.request(`${origin}/oauth/token`, form({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: REDIRECT, client_id: c.client_id }), withEnv);
  if (t.status !== 200) return { token: null, stoppedAt: `token endpoint (${t.status})` };
  return { token: ((await t.json()) as { access_token: string }).access_token, stoppedAt: "" };
}

// ── the findings: both FIXED, so plain `it` (the describe keeps its original name) ──

describe("AUD-T2 findings, fixed (each asserts the secure behaviour)", () => {
  it("AUD-T2-01: DEV_LOGIN signs nobody in on a deployed origin (the session gate holds the same three conditions as the dev sign-in)", async () => {
    const got = ready(await arrange(async () => {
      const bad = misconfigured();
      // The dev sign-in route itself already refuses this env on this origin, on both counts.
      must(devSignInAllowed(bad, `${DEPLOYED}/auth/me`) === false, "devSignInAllowed refuses a deployed origin with a live key");
      // Control: without DEV_LOGIN the same request is the gate's 401.
      const control = await app.request(`${DEPLOYED}/auth/me`, {}, env);
      must(control.status === 401, `no cookie and no DEV_LOGIN is 401 (${control.status})`);
      return { bad };
    }));
    // No cookie, no token, nothing: a stranger's request to the deployed origin.
    const me = await app.request(`${DEPLOYED}/auth/me`, {}, got.bad);
    const platform = await app.request(`${DEPLOYED}/api/platform/orgs`, {}, got.bad);
    expect({ me: me.status, platformOrgs: platform.status }, "an anonymous request to a deployed origin").toEqual({ me: 401, platformOrgs: 401 });
  });

  it("AUD-T2-01 (consent): DEV_LOGIN issues no OAuth token to an anonymous request on a deployed origin", async () => {
    const got = ready(await arrange(async () => {
      const bad = misconfigured();
      must(devSignInAllowed(bad, `${DEPLOYED}/oauth/authorize`) === false, "devSignInAllowed refuses a deployed origin with a live key");
      // Control: without DEV_LOGIN an anonymous caller never sees a consent form.
      const control = await authorize(DEPLOYED, {}, e, [["mode", "repo"]]);
      must(control.token === null, "no cookie and no DEV_LOGIN gets no token");
      return { bad };
    }));
    const res = await authorize(DEPLOYED, {}, got.bad, [["mode", "repo"]]);
    const issuedFor = res.token ? (await lastGrant())?.person ?? "unknown" : null;
    expect(issuedFor, "the person an anonymous caller was issued a 90 day connection as").toBeNull();
  });

  it("AUD-T2-02: every invariant 2 act refuses a request that carries an Authorization header (cookieOnly), not only some of them", async () => {
    const got = ready(await arrange(async () => {
      const cookie = await cookieFor("aud2-pat"); // a plain member of SaplingLearn
      const made = await authorize("https://trov.test", { cookie }, e, [["mode", "repo"]]);
      must(made.token, `a connection for the probe (${made.stoppedAt})`);
      const grant = await lastGrant();
      must(grant && grant.person === "aud2-pat" && grant.org_id === "", "the probe's connection follows the repository");
      const headers = { cookie, authorization: `Bearer ${made.token}`, "content-type": "application/json" };
      // Control: a route that carries the guard answers 403 to exactly these headers.
      const guarded = await app.request("/api/o/saplinglearn/doc/aud2-nope/promote", { method: "POST", headers, body: "{}" }, env);
      must(guarded.status === 403, `the guarded promote route refuses these headers (${guarded.status})`);
      return { headers, id: grant!.id };
    }));
    const T = "/api/o/saplinglearn";
    const probes: [string, unknown][] = [
      // "which orgs a connection may use" (invariant 2), and dropping a connection
      [`/auth/oauth-grants/${got.id}/mode`, { mode: "manual", org: "saplinglearn" }],
      [`/auth/oauth-grants/${got.id}/orgs`, { org: "saplinglearn", on: true }],
      [`/auth/oauth-grants/${got.id}/current`, { org: "saplinglearn" }],
      // "triage assign & discard"
      [`${T}/needs-triage/999999/discard`, {}],
      [`${T}/needs-triage/999999/assign`, {}],
      // "every delete but a sprint's"
      [`${T}/prompts/aud2-nope/delete`, {}],
      [`${T}/tickets/999999/delete`, {}],
      // issuing a new bearer credential (not named by invariant 2; listed in the writeup)
      [`${T}/mcp-tokens`, {}],
      [`/auth/oauth-grants/${got.id}/revoke`, {}],
    ];
    const unguarded: string[] = [];
    for (const [path, body] of probes) {
      const r = await app.request(path, { method: "POST", headers: got.headers, body: JSON.stringify(body) }, env);
      if (r.status !== 403) unguarded.push(`POST ${path.replace(`/oauth-grants/${got.id}/`, "/oauth-grants/:id/")} -> ${r.status}`);
    }
    expect(unguarded, "routes that answered a cookie + Authorization request instead of refusing it").toEqual([]);
  });
});

// ── verified properties no other test pins (cheap, plain passing tests) ──────

describe("AUD-T2 pins (verified today)", () => {
  it("pin: the session gate's public prefixes lead to no handler that is not an OAuth route, and dot segments do not carry an app route past the gate", async () => {
    for (const path of ["/oauth/anything", "/oauth/authorize/extra", "/.well-known/oauth-anything"]) {
      const res = await app.request(`${DEPLOYED}${path}`, {}, env);
      expect(res.status, path).toBe(404);
    }
    // The URL parser folds the dot segments before the gate and the router read the path.
    for (const path of ["/oauth/../auth/me", "/oauth/%2e%2e/auth/me", "/.well-known/oauth-x/../../auth/me"]) {
      const res = await app.request(`${DEPLOYED}${path}`, {}, env);
      expect(res.status, path).toBe(401);
    }
  });

  it("pin: with DEV_LOGIN unset (every wrangler.toml section), a deployed origin gives an anonymous caller no consent form and no token", async () => {
    const res = await authorize(DEPLOYED, {}, e, [["mode", "repo"]]);
    expect(res.token).toBeNull();
    expect(res.stoppedAt).toMatch(/^consent page/);
  });
});

// ── the fixes keep what was legitimate ───────────────────────────────────────

describe("AUD-T2-01 fixed: DEV_LOGIN is still the local sign-in, and only that", () => {
  const LOCAL = "http://localhost:8787";
  /** `wrangler dev` with the `.dev.vars` a developer has: DEV_LOGIN set, no live Stripe key. */
  const local = (over: Partial<Env> = {}): Env => ({ ...e, DEV_LOGIN: SEEDED_SUPERADMIN, ...over });
  /** A route that reads the session itself (the hosting / GitHub App callbacks, /billing/start, the Contact form). */
  const who = new Hono<AppEnv>().use("*", devLoginContext).get("/who", async (c) => c.json({ principal: await resolvePrincipalOrDev(c) }));
  const whoAt = async (origin: string, withEnv: Env) => ((await (await who.request(`${origin}/who`, {}, withEnv)).json()) as { principal: { handle: string } | null }).principal;
  const handleAt = async (url: string, withEnv: Env, headers: Record<string, string> = {}) => {
    const res = await app.request(url, { headers }, withEnv);
    return res.status === 200 ? ((await res.json()) as { handle: string }).handle : res.status;
  };

  it("devLogin answers the handle only when devSignInAllowed holds: DEV_LOGIN set, a loopback http origin, no live Stripe key", () => {
    expect(devLogin({ DEV_LOGIN: "AndresL230", STRIPE_SECRET_KEY: "" }, `${LOCAL}/auth/me`)).toBe("AndresL230");
    expect(devLogin({ DEV_LOGIN: " AndresL230 ", STRIPE_SECRET_KEY: "sk_test_x" }, "http://127.0.0.1:8787/")).toBe("AndresL230");
    for (const [what, vars, url] of [
      ["unset", { STRIPE_SECRET_KEY: "" }, `${LOCAL}/auth/me`],
      ["blank", { DEV_LOGIN: "  ", STRIPE_SECRET_KEY: "" }, `${LOCAL}/auth/me`],
      ["a deployed origin", { DEV_LOGIN: "AndresL230", STRIPE_SECRET_KEY: "" }, `${DEPLOYED}/auth/me`],
      ["a preview's workers.dev address", { DEV_LOGIN: "AndresL230", STRIPE_SECRET_KEY: "" }, "https://trov-preview.example.workers.dev/auth/me"],
      ["https on a loopback host", { DEV_LOGIN: "AndresL230", STRIPE_SECRET_KEY: "" }, "https://localhost/auth/me"],
      ["http on a host that only starts with localhost", { DEV_LOGIN: "AndresL230", STRIPE_SECRET_KEY: "" }, "http://localhost.trov.dev/auth/me"],
      ["a live Stripe key on loopback", { DEV_LOGIN: "AndresL230", STRIPE_SECRET_KEY: "sk_live_abc" }, `${LOCAL}/auth/me`],
      ["a restricted live key on loopback", { DEV_LOGIN: "AndresL230", STRIPE_SECRET_KEY: "rk_live_abc" }, `${LOCAL}/auth/me`],
    ] as const) expect(devLogin(vars, url), what).toBeNull();
  });

  it("on a loopback origin with no live key DEV_LOGIN signs in as before, at all four sites — and a session cookie still wins", async () => {
    for (const withEnv of [local(), local({ STRIPE_SECRET_KEY: "sk_test_local_standin" })]) {
      // 1. the session gate: every cookie route, the platform ones included (the handle is the seed's superadmin)
      expect(await handleAt(`${LOCAL}/auth/me`, withEnv)).toBe(SEEDED_SUPERADMIN);
      expect(await handleAt("http://127.0.0.1:8787/auth/me", withEnv)).toBe(SEEDED_SUPERADMIN);
      expect((await app.request(`${LOCAL}/api/platform/orgs`, {}, withEnv)).status).toBe(200);
      expect((await app.request(`${LOCAL}/api/o/saplinglearn/docs`, {}, withEnv)).status).toBe(200);
      // 2. a route that reads the session itself
      expect(await whoAt(LOCAL, withEnv)).toEqual({ handle: SEEDED_SUPERADMIN });
      // 4. `/` is the app shell, never the landing page
      expect(carriesSession(new Request(`${LOCAL}/`), withEnv)).toBe(true);
    }
    // A request with no host of its own (`app.request("/path")`) is on http://localhost, as the suite's are.
    expect(await handleAt("/auth/me", local())).toBe(SEEDED_SUPERADMIN);
    // The local dev sign-in's cookie wins over DEV_LOGIN (`pnpm run dev:as`).
    const cookie = await cookieFor("aud2-devas");
    expect(await handleAt(`${LOCAL}/auth/me`, local(), { cookie })).toBe("aud2-devas");
    expect(await (await who.request(`${LOCAL}/who`, { headers: { cookie } }, local())).json()).toEqual({ principal: { handle: "aud2-devas" } });
    // The gate reads only what `devLoginContext` decided (src/routes.ts mounts it first): without it, nobody.
    const bare = new Hono<AppEnv>().get("/who", async (c) => c.json({ principal: await resolvePrincipalOrDev(c) }));
    expect(await (await bare.request(`${LOCAL}/who`, {}, local())).json()).toEqual({ principal: null });
    // 3. the OAuth consent page: the whole flow runs over `wrangler dev` with no sign-in, as DEV_LOGIN's person
    const res = await authorize(LOCAL, {}, local(), [["mode", "repo"]]);
    expect(res.stoppedAt).toBe("");
    expect(res.token).toMatch(/^trov_oat_/);
    expect((await lastGrant())?.person).toBe(SEEDED_SUPERADMIN);
  });

  it("beside a live Stripe key DEV_LOGIN signs nobody in, even on loopback — while a real session works as ever", async () => {
    const live = local({ STRIPE_SECRET_KEY: "sk_live_abc" });
    expect(await handleAt(`${LOCAL}/auth/me`, live)).toBe(401);
    expect((await app.request(`${LOCAL}/api/platform/orgs`, {}, live)).status).toBe(401);
    expect((await app.request(`${LOCAL}/api/o/saplinglearn/docs`, {}, live)).status).toBe(401);
    expect(await whoAt(LOCAL, live)).toBeNull();
    expect(carriesSession(new Request(`${LOCAL}/`), live)).toBe(false);
    const res = await authorize(LOCAL, {}, live, [["mode", "repo"]]);
    expect(res.token).toBeNull();
    expect(res.stoppedAt).toMatch(/^consent page/);
    const cookie = await cookieFor("aud2-real");
    expect(await handleAt(`${LOCAL}/auth/me`, live, { cookie })).toBe("aud2-real");
    expect(carriesSession(new Request(`${LOCAL}/`, { headers: { cookie } }), live)).toBe(true);
  });

  it("off loopback DEV_LOGIN signs nobody in, with or without a live key — each condition refuses on its own", async () => {
    for (const origin of [DEPLOYED, "https://trov-preview.example.workers.dev", "https://localhost", "http://[::1]:8787", "http://192.168.1.20:8787"]) {
      expect(await handleAt(`${origin}/auth/me`, local()), origin).toBe(401);
      expect((await app.request(`${origin}/api/platform/orgs`, {}, local())).status, origin).toBe(401);
      expect(await whoAt(origin, local()), origin).toBeNull();
      expect(carriesSession(new Request(`${origin}/`), local()), origin).toBe(false);
    }
    const res = await authorize(DEPLOYED, {}, local(), [["mode", "repo"]]);
    expect(res.token).toBeNull();
    expect(res.stoppedAt).toMatch(/^consent page/);
    // A real session is untouched by any of it.
    const cookie = await cookieFor("aud2-real");
    expect(await handleAt(`${DEPLOYED}/auth/me`, misconfigured(), { cookie })).toBe("aud2-real");
  });
});

describe("AUD-T2-02 fixed: the newly guarded acts are still a signed-in person's", () => {
  const T = "/api/o/saplinglearn";
  const post = (path: string, headers: Record<string, string>, body: unknown = {}) =>
    app.request(path, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }, env);

  it("each one works with a session cookie and no Authorization header", async () => {
    const ME = "aud2-cora"; // a plain member of SaplingLearn
    const h = { cookie: await cookieFor(ME) };
    const ok = async (what: string, res: Response) => {
      expect(res.status, `${what}: ${await res.clone().text()}`).toBe(200);
      return (await res.json()) as Record<string, unknown>;
    };

    // A connection: which organizations it may use, which one it works in, how it picks one — then dropping it.
    const made = await authorize("https://trov.test", h, e, [["mode", "repo"]]);
    expect(made.stoppedAt).toBe("");
    const grant = (await lastGrant())!;
    expect(grant.person).toBe(ME);
    await ok("oauth-grants mode", await post(`/auth/oauth-grants/${grant.id}/mode`, h, { mode: "manual", org: "saplinglearn" }));
    await ok("oauth-grants orgs", await post(`/auth/oauth-grants/${grant.id}/orgs`, h, { org: "saplinglearn", on: true }));
    await ok("oauth-grants current", await post(`/auth/oauth-grants/${grant.id}/current`, h, { org: "saplinglearn" }));
    await ok("oauth-grants revoke", await post(`/auth/oauth-grants/${grant.id}/revoke`, h));
    expect((await env.DB.prepare(`SELECT revoked_at FROM oauth_grants WHERE id = ?`).bind(grant.id).first<{ revoked_at: string | null }>())?.revoked_at).not.toBeNull();

    // A pasted token: mint, then revoke.
    const minted = await ok("mcp-tokens mint", await post(`${T}/mcp-tokens`, h));
    expect(minted.token).toMatch(/^trov_mcp_/);
    const { tokens } = (await (await app.request(`${T}/mcp-tokens`, { headers: h }, env)).json()) as { tokens: { id: number }[] };
    expect(tokens).toHaveLength(1);
    await ok("mcp-tokens revoke", await post(`${T}/mcp-tokens/${tokens[0].id}/revoke`, h));

    // Unplaced: discard, its undo, and placing an item.
    const loose = await route_triage(systemCtx(), { raw: "loose", reason: "agent unsure" });
    expect(await ok("needs-triage discard", await post(`${T}/needs-triage/${loose}/discard`, h))).toMatchObject({ ok: true });
    expect(await ok("needs-triage restore", await post(`${T}/needs-triage/${loose}/restore`, h))).toEqual({ ok: true, id: loose, restored: true });
    const held = await route_triage(systemCtx(), { raw: { slug: "aud2-placed", section: "reference", body: "b", change_summary: "s", confidence: "high" }, reason: "r" });
    expect(await ok("needs-triage assign", await post(`${T}/needs-triage/${held}/assign`, h, { type: "doc" }))).toMatchObject({ ok: true, resolution: "assigned" });

    // A prompt: delete (its author), and the way back.
    await savePrompt(systemCtx(), ME, PromptSaveInput.parse({ slug: "aud2-prompt", title: "Audit prompt", body: "Say {{thing}}.", status: "published" }), "human");
    await ok("prompts delete", await post(`${T}/prompts/aud2-prompt/delete`, h));
    expect((await app.request(`${T}/prompts/aud2-prompt`, { headers: h }, env)).status).toBe(404);
    await ok("prompts restore", await post(`${T}/prompts/aud2-prompt/restore`, h));
    expect((await app.request(`${T}/prompts/aud2-prompt`, { headers: h }, env)).status).toBe(200);

    // A ticket: the hard delete.
    const { ticket } = (await ok("tickets create", await post(`${T}/tickets`, h, { title: "Remove me" }))) as { ticket: { id: number } };
    await ok("tickets delete", await post(`${T}/tickets/${ticket.id}/delete`, h));
    expect((await app.request(`${T}/tickets/${ticket.id}`, { headers: h }, env)).status).toBe(404);
  });

  it("the acts guarded alongside the nine refuse an Authorization header too: a discard's and a deleted prompt's restore, a token's revoke", async () => {
    const headers = { cookie: await cookieFor("aud2-cora"), authorization: "Bearer trov_mcp_anything" };
    for (const path of [`${T}/needs-triage/999999/restore`, `${T}/prompts/aud2-nope/restore`, `${T}/mcp-tokens/999999/revoke`]) {
      const res = await post(path, headers);
      expect(res.status, path).toBe(403);
      expect(await res.json(), path).toMatchObject({ error: "forbidden" });
    }
    // Reading one's own token list is no act: it carries no guard, and still needs the session.
    expect((await app.request(`${T}/mcp-tokens`, { headers }, env)).status).toBe(200);
  });
});
