/**
 * Security audit 1203, phase 2: MCP org resolution and OAuth (docs/security/audit-1203/phase-2-mcp-oauth.md).
 *
 * Each OPEN finding is an `it.fails` that asserts the SECURE behaviour: the suite is green today and the test
 * flips (starts failing the run) when someone fixes the finding, which is the cue to turn it into a plain `it`.
 * Setup runs inside `arrange()`: a setup that throws returns null, the body returns early and "passes", and
 * `it.fails` then fails the run, so a broken harness is never mistaken for an open finding.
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
import { devSignInAllowed } from "../src/auth/dev-signin";
import { cookieFor } from "./helpers/persons";
import { platformCtx } from "./helpers/tenant";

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
    return null;
  }
}
const must = (cond: unknown, what: string): void => { if (!cond) throw new Error(`setup: ${what}`); };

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

// ── open findings ────────────────────────────────────────────────────────────

describe("AUD-T2 open findings (each asserts the secure behaviour and fails today)", () => {
  it.fails("AUD-T2-01: DEV_LOGIN signs nobody in on a deployed origin (the session gate holds the same three conditions as the dev sign-in)", async () => {
    const got = await arrange(async () => {
      const bad = misconfigured();
      // The dev sign-in route itself already refuses this env on this origin, on both counts.
      must(devSignInAllowed(bad, `${DEPLOYED}/auth/me`) === false, "devSignInAllowed refuses a deployed origin with a live key");
      // Control: without DEV_LOGIN the same request is the gate's 401.
      const control = await app.request(`${DEPLOYED}/auth/me`, {}, env);
      must(control.status === 401, `no cookie and no DEV_LOGIN is 401 (${control.status})`);
      return { bad };
    });
    if (!got) return;
    // No cookie, no token, nothing: a stranger's request to the deployed origin.
    const me = await app.request(`${DEPLOYED}/auth/me`, {}, got.bad);
    const platform = await app.request(`${DEPLOYED}/api/platform/orgs`, {}, got.bad);
    expect({ me: me.status, platformOrgs: platform.status }, "an anonymous request to a deployed origin").toEqual({ me: 401, platformOrgs: 401 });
  });

  it.fails("AUD-T2-01 (consent): DEV_LOGIN issues no OAuth token to an anonymous request on a deployed origin", async () => {
    const got = await arrange(async () => {
      const bad = misconfigured();
      must(devSignInAllowed(bad, `${DEPLOYED}/oauth/authorize`) === false, "devSignInAllowed refuses a deployed origin with a live key");
      // Control: without DEV_LOGIN an anonymous caller never sees a consent form.
      const control = await authorize(DEPLOYED, {}, e, [["mode", "repo"]]);
      must(control.token === null, "no cookie and no DEV_LOGIN gets no token");
      return { bad };
    });
    if (!got) return;
    const res = await authorize(DEPLOYED, {}, got.bad, [["mode", "repo"]]);
    const issuedFor = res.token ? (await lastGrant())?.person ?? "unknown" : null;
    expect(issuedFor, "the person an anonymous caller was issued a 90 day connection as").toBeNull();
  });

  it.fails("AUD-T2-02: every invariant 2 act refuses a request that carries an Authorization header (cookieOnly), not only some of them", async () => {
    const got = await arrange(async () => {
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
    });
    if (!got) return;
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
