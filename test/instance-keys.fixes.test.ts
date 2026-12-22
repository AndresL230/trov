// Platform › Instance › Keys, after the independent review (docs/architecture/organizations.md › 7; env.md › Keys
// saved in the app):
//   • M1: a provider counts as working only when its id and secret RESOLVE (the Worker's, or a stored row that opens);
//     a row that does not open lists as `unreadable`, and clearing the last WORKING provider is refused (the review's
//     probe, kept as a regression);
//   • M2: only a superadmin matched by TROV_ADMINS, on a sign-in from the last 15 minutes, may write; audit rows name
//     keys, actor and time only;
//   • a sign-in pair is checked with the provider before it is saved (stubbed at the Response level);
//   • TROV_KEK rotation: a key under TROV_KEK_PREVIOUS is flagged and re-encrypted on request;
//   • an unreadable row is logged once per isolate; a failed store read keeps the sign-in screen (no first-run page);
//   • the isolate cache: 60 s, dropped on save and clear in the isolate.
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { env, createExecutionContext } from "cloudflare:test";
import type { Env } from "../src/env";
import worker from "../src/index";
import { app } from "../src/routes";
import {
  INSTANCE_KEYS_CACHE_MS, resetInstanceKeysCache, resetInstanceKeysLog, saveInstanceKeys, withInstanceKeys,
} from "../src/data/instance-keys";
import { instanceKeyHint, normalizeInstanceKey, type InstanceKeyName, type InstanceKeysDTO } from "@shared/instance-keys-core";
import { checkSignInClient } from "../src/auth/client-check";
import { resetFirstRunLog } from "../src/first-run";
import { platformCtx } from "./helpers/tenant";
import { cookieFor } from "./helpers/persons";
import { SUPERADMIN, one, rows } from "./helpers/orgs";
import { hmacSeal } from "../src/auth/crypto";

const e = env as unknown as Env;
const BOSS_ID = "1001";
const SH: Env = {
  ...e, TROV_SELF_HOSTED: "true", TROV_ADMINS: `github:${BOSS_ID}`, PUBLIC_ORIGIN: "",
  ANTHROPIC_API_KEY: "", RESEND_API_KEY: "", MAIL_FROM: "", NOTIFICATIONS_MODE: undefined,
  GITHUB_APP_ID: "", GITHUB_APP_SLUG: "", GITHUB_APP_PRIVATE_KEY: "", GITHUB_APP_WEBHOOK_SECRET: "",
  GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "",
};
const OTHER_KEK = btoa("another-32-byte-key-for-the-test");
const V: Partial<Record<InstanceKeyName, string>> = {
  GITHUB_CLIENT_ID: "Iv1.storedclientid", GITHUB_CLIENT_SECRET: "stored-github-client-secret-0000",
  GOOGLE_CLIENT_ID: "stored-1234.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "GOCSPX-stored-google-secret",
  ANTHROPIC_API_KEY: "sk-ant-api03-STORED-anthropic-key-9z9z", RESEND_API_KEY: "re_STORED_resend_key_7y7y",
};
async function store(names: InstanceKeyName[], envOver: Env = SH) {
  await saveInstanceKeys(platformCtx(SUPERADMIN, envOver), "t", names.map((n) => { const v = normalizeInstanceKey(n, V[n]!); return { name: n, value: v, hint: instanceKeyHint(n, v) }; }));
}
const R = "/api/platform/instance/keys";
async function req(method: string, path: string, cookie: string, body?: unknown, envOver: Env = SH) {
  const res = await app.request(path, {
    method, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, envOver);
  const text = await res.text();
  return { status: res.status, text, json: (text ? JSON.parse(text) : null) as Record<string, unknown> & Partial<InstanceKeysDTO> & { keys?: InstanceKeysDTO } };
}
const keyOf = (dto: InstanceKeysDTO, name: string) => dto.groups.flatMap((g) => g.keys).find((k) => k.name === name)!;
const boss = () => cookieFor(SUPERADMIN);
/** A session issued `minutesAgo` minutes ago. */
async function oldCookie(handle: string, minutesAgo: number): Promise<string> {
  const id = `old-session-${handle}-${minutesAgo}`;
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  await env.DB.prepare(`INSERT INTO sessions (id, person, created_at, expires_at) VALUES (?, ?, ?, ?)`).bind(id, handle, at, new Date(Date.now() + 86_400_000).toISOString()).run();
  return `session=${await hmacSeal(id, "test-cookie-secret")}`;
}

/** Stub the providers' token endpoints at the Response level. `answer` per provider: what the dummy-code exchange says. */
function stubProviders(answer: { github?: string | "network" | 500; google?: string | "network" }) {
  const seen: { url: string; body: string }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push({ url, body: String(init?.body ?? "") });
    const a = url.startsWith("https://github.com/") ? answer.github : url.startsWith("https://oauth2.googleapis.com/") ? answer.google : undefined;
    if (a === undefined) throw new Error(`unexpected fetch ${url}`);
    if (a === "network") throw new TypeError("network down");
    if (a === 500) return new Response("oops", { status: 500 });
    return Response.json({ error: a }, { status: url.includes("google") ? (a === "invalid_grant" ? 400 : 401) : 200 });
  });
  return { seen, spy };
}

beforeEach(async () => {
  await env.DB.prepare(`UPDATE identities SET provider_uid = ? WHERE person = ?`).bind(BOSS_ID, SUPERADMIN).run();
  resetInstanceKeysLog();
});
afterEach(() => { vi.restoreAllMocks(); });

// ── M1 ────────────────────────────────────────────────────────────────────────

describe("M1: working means it resolves", () => {
  it("the review's probe: an unreadable Google row lists as unreadable and the last WORKING provider cannot be cleared", async () => {
    await store(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], { ...SH, TROV_KEK: OTHER_KEK }); // under a KEK the Worker no longer has
    await store(["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const m = await withInstanceKeys(SH);
    expect([m.GOOGLE_CLIENT_ID, m.GITHUB_CLIENT_ID]).toEqual(["", V.GITHUB_CLIENT_ID]);
    const cookie = await boss();
    const via = (method: string, path: string) =>
      worker.fetch(new Request(`https://trov.test${path}`, { method, headers: { cookie, accept: "application/json" } }), SH, createExecutionContext());
    const list = (await (await via("GET", R)).json()) as InstanceKeysDTO;
    expect(list.groups.find((g) => g.id === "google_signin")!.keys.map((k) => k.source)).toEqual(["unreadable", "unreadable"]);
    expect(keyOf(list, "GOOGLE_CLIENT_ID").hint).toBe("");
    const del = await via("DELETE", `${R}/github_signin`);
    expect([del.status, ((await del.json()) as { error: string }).error]).toEqual([409, "last_sign_in_provider"]);
    const after = await withInstanceKeys(SH, { fresh: true });
    expect(!!after.GITHUB_CLIENT_ID).toBe(true);
    const login = await worker.fetch(new Request("https://trov.test/auth/login", { headers: { accept: "application/json" } }), SH, createExecutionContext());
    expect(login.status).toBe(302);
    // The unreadable provider itself can always be cleared (it does not work now).
    expect((await via("DELETE", `${R}/google_signin`)).status).toBe(200);
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 2 });
  });

  it("clearing one of two WORKING providers is fine; a Worker-set provider counts as working", async () => {
    await store(["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    const cookie = await boss();
    expect((await req("DELETE", `${R}/github_signin`, cookie)).status).toBe(200);
    expect((await req("DELETE", `${R}/google_signin`, cookie)).json.error).toBe("last_sign_in_provider");
    expect((await req("DELETE", `${R}/google_signin`, cookie, undefined, { ...SH, GITHUB_CLIENT_ID: "w-id", GITHUB_CLIENT_SECRET: "w-secret" })).status).toBe(200);
  });
});

// ── M2 ────────────────────────────────────────────────────────────────────────

describe("M2: only a TROV_ADMINS operator on a recent sign-in may write", () => {
  const PUT_AI = { values: { ANTHROPIC_API_KEY: V.ANTHROPIC_API_KEY } };

  it("a superadmin not matched by TROV_ADMINS reads the list, read-only, and every write is 403 not_operator", async () => {
    await store(["ANTHROPIC_API_KEY"]);
    await env.DB.prepare(`INSERT INTO platform_admins (person, granted_at, granted_by) VALUES ('melina', '2026-12-01T00:00:00Z', 'AnyaL512')`).run();
    const other = await cookieFor("melina");
    const list = await req("GET", R, other);
    expect([list.status, list.json.write]).toEqual([200, { allowed: false, blocked: "not_operator" }]);
    for (const [m, p, b] of [["PUT", `${R}/ai`, PUT_AI], ["DELETE", `${R}/ai`, undefined], ["POST", `${R}/rewrap`, {}]] as const) {
      const r = await req(m, p, other, b);
      expect([r.status, r.json.error], m).toEqual([403, "not_operator"]);
      expect(String(r.json.message)).toContain("TROV_ADMINS");
    }
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 1 });
    // No TROV_ADMINS at all: nobody writes, the seeded superadmin included.
    expect((await req("PUT", `${R}/ai`, await boss(), PUT_AI, { ...SH, TROV_ADMINS: "" })).json.error).toBe("not_operator");
  });

  it("an operator matched by a Google sub or a verified email writes too", async () => {
    await env.DB.prepare(`INSERT INTO platform_admins (person, granted_at, granted_by) VALUES ('melina', '2026-12-01T00:00:00Z', 'AnyaL512')`).run();
    const melina = await cookieFor("melina");
    expect((await req("PUT", `${R}/ai`, melina, PUT_AI, { ...SH, TROV_ADMINS: "google:google-sub-melina" })).status).toBe(200);
    expect((await req("DELETE", `${R}/ai`, melina, undefined, { ...SH, TROV_ADMINS: "MELINA@mossgrove.example.org" })).status).toBe(200);
  });

  it("a sign-in older than 15 minutes is 403 sign_in_again, and the list says so; 14 minutes is fine", async () => {
    const stale = await oldCookie(SUPERADMIN, 16);
    const list = await req("GET", R, stale);
    expect(list.json.write).toEqual({ allowed: false, blocked: "sign_in_again" });
    const r = await req("PUT", `${R}/ai`, stale, PUT_AI);
    expect([r.status, r.json.error]).toEqual([403, "sign_in_again"]);
    expect(String(r.json.message)).toContain("15 minutes");
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 0 });
    expect((await req("PUT", `${R}/ai`, await oldCookie(SUPERADMIN, 14), PUT_AI)).status).toBe(200);
  });

  it("audit rows carry the key names, the actor and the time, never a value or a hint", async () => {
    const cookie = await boss();
    expect((await req("PUT", `${R}/ai`, cookie, PUT_AI)).status).toBe(200);
    expect((await req("DELETE", `${R}/ai`, cookie)).status).toBe(200);
    const audit = await rows<{ actor: string; action: string; target: string; detail: string; at: string }>(`SELECT actor, action, target, detail, at FROM org_admin_audit WHERE action LIKE 'instance.key.%' ORDER BY id`);
    expect(audit.map((a) => [a.actor, a.action, a.target, a.detail])).toEqual([
      [SUPERADMIN, "instance.key.set", "ai", JSON.stringify({ keys: ["ANTHROPIC_API_KEY"] })],
      [SUPERADMIN, "instance.key.clear", "ai", JSON.stringify({ keys: ["ANTHROPIC_API_KEY"] })],
    ]);
    for (const a of audit) expect(Number.isFinite(Date.parse(a.at))).toBe(true);
    expect(JSON.stringify(audit)).not.toContain("9z9z");
  });
});

// ── sign-in client check ──────────────────────────────────────────────────────

describe("a sign-in pair is checked with the provider before it is saved", () => {
  it("checkSignInClient: GitHub and Google, good, mismatched, callback, unreachable, timeout", async () => {
    const f = (status: number, body: unknown) => (async () => Response.json(body, { status })) as unknown as typeof fetch;
    const o = { redirectUri: "https://trov.test/auth/callback" };
    expect(await checkSignInClient("github", "id", "s", { ...o, fetchImpl: f(200, { error: "bad_verification_code" }) })).toEqual({ ok: true });
    expect(await checkSignInClient("github", "id", "s", { ...o, fetchImpl: f(200, { error: "incorrect_client_credentials" }) })).toEqual({ ok: false, why: "mismatch" });
    expect(await checkSignInClient("github", "id", "s", { ...o, fetchImpl: f(200, { error: "redirect_uri_mismatch" }) })).toEqual({ ok: false, why: "callback" });
    expect(await checkSignInClient("github", "id", "s", { ...o, fetchImpl: f(200, { access_token: "x" }) })).toEqual({ ok: false, why: "unreachable" });
    expect(await checkSignInClient("github", "id", "s", { ...o, fetchImpl: f(502, {}) })).toEqual({ ok: false, why: "unreachable" });
    expect(await checkSignInClient("google", "id", "s", { ...o, fetchImpl: f(400, { error: "invalid_grant" }) })).toEqual({ ok: true });
    expect(await checkSignInClient("google", "id", "s", { ...o, fetchImpl: f(401, { error: "invalid_client" }) })).toEqual({ ok: false, why: "mismatch" });
    expect(await checkSignInClient("google", "id", "s", { ...o, fetchImpl: (async () => { throw new TypeError("down"); }) as unknown as typeof fetch })).toEqual({ ok: false, why: "unreachable" });
    // A provider that never answers: refused after the timeout, not hung.
    const hang = ((_u: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch;
    expect(await checkSignInClient("google", "id", "s", { ...o, fetchImpl: hang, timeoutMs: 50 })).toEqual({ ok: false, why: "unreachable" });
  });

  it("GitHub: a good pair saves; a wrong secret, or no answer, saves nothing", async () => {
    const cookie = await boss();
    const pair = { values: { GITHUB_CLIENT_ID: V.GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET: V.GITHUB_CLIENT_SECRET } };
    let stub = stubProviders({ github: "incorrect_client_credentials" });
    let r = await req("PUT", `${R}/github_signin`, cookie, pair);
    expect([r.status, r.json.error]).toEqual([400, "client_rejected"]);
    expect(r.text).not.toContain(V.GITHUB_CLIENT_SECRET!);
    expect(stub.seen[0].url).toBe("https://github.com/login/oauth/access_token");
    stub.spy.mockRestore();
    stub = stubProviders({ github: "network" });
    r = await req("PUT", `${R}/github_signin`, cookie, pair);
    expect([r.status, r.json.error]).toEqual([502, "client_check_failed"]);
    stub.spy.mockRestore();
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 0 });
    stub = stubProviders({ github: "bad_verification_code" });
    r = await req("PUT", `${R}/github_signin`, cookie, pair);
    expect(r.status).toBe(200);
    expect(keyOf(r.json.keys!, "GITHUB_CLIENT_SECRET").source).toBe("stored");
    // Replacing ONE half checks it against the stored other half (the review's F2 probe: a wrong secret is refused).
    stub.spy.mockRestore();
    stub = stubProviders({ github: "incorrect_client_credentials" });
    r = await req("PUT", `${R}/github_signin`, cookie, { values: { GITHUB_CLIENT_SECRET: "wrongwrongwrong!x" } });
    expect([r.status, r.json.error]).toEqual([400, "client_rejected"]);
    expect(new URLSearchParams(stub.seen[0].body).get("client_id")).toBe(V.GITHUB_CLIENT_ID);
    expect((await withInstanceKeys(SH, { fresh: true })).GITHUB_CLIENT_SECRET).toBe(V.GITHUB_CLIENT_SECRET);
  });

  it("Google: invalid_client refuses, invalid_grant saves; one half alone (nothing to pair with) is not asked", async () => {
    const cookie = await boss();
    let stub = stubProviders({ google: "invalid_client" });
    let r = await req("PUT", `${R}/google_signin`, cookie, { values: { GOOGLE_CLIENT_ID: V.GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: V.GOOGLE_CLIENT_SECRET } });
    expect([r.status, r.json.error]).toEqual([400, "client_rejected"]);
    stub.spy.mockRestore();
    stub = stubProviders({ google: "invalid_grant" });
    r = await req("PUT", `${R}/google_signin`, cookie, { values: { GOOGLE_CLIENT_ID: V.GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: V.GOOGLE_CLIENT_SECRET } });
    expect(r.status).toBe(200);
    expect(new URLSearchParams(stub.seen[0].body).get("redirect_uri")).toBe("http://localhost/auth/google/callback"); // the same callback the login sends
    await env.DB.prepare(`DELETE FROM instance_keys`).run();
    stub.spy.mockRestore();
    stub = stubProviders({});
    expect((await req("PUT", `${R}/google_signin`, cookie, { values: { GOOGLE_CLIENT_ID: V.GOOGLE_CLIENT_ID } })).status).toBe(200);
    expect(stub.seen).toEqual([]);
  });
});

// ── TROV_KEK rotation ─────────────────────────────────────────────────────────

describe("TROV_KEK rotation", () => {
  it("a key under TROV_KEK_PREVIOUS works, is flagged, and Re-encrypt moves it to the current key (audited)", async () => {
    const oldKek = SH.TROV_KEK!;
    await store(["ANTHROPIC_API_KEY", "RESEND_API_KEY"]); // under the old key
    const rotated = { ...SH, TROV_KEK: OTHER_KEK, TROV_KEK_PREVIOUS: oldKek };
    await store(["GITHUB_CLIENT_ID"], rotated); // already under the new one
    const cookie = await boss();
    const list = (await req("GET", R, cookie, undefined, rotated)).json as InstanceKeysDTO;
    expect([keyOf(list, "ANTHROPIC_API_KEY").source, keyOf(list, "ANTHROPIC_API_KEY").rewrap, keyOf(list, "GITHUB_CLIENT_ID").rewrap]).toEqual(["stored", true, false]);
    const r = await req("POST", `${R}/rewrap`, cookie, {}, rotated);
    expect([r.status, r.json.rewrapped, r.json.unreadable]).toEqual([200, ["ANTHROPIC_API_KEY", "RESEND_API_KEY"], []]);
    expect(r.json.keys!.groups.flatMap((g) => g.keys).some((k) => k.rewrap)).toBe(false);
    // Without TROV_KEK_PREVIOUS now: everything still opens.
    const after = await withInstanceKeys({ ...SH, TROV_KEK: OTHER_KEK }, { fresh: true });
    expect([after.ANTHROPIC_API_KEY, after.RESEND_API_KEY, after.GITHUB_CLIENT_ID]).toEqual([V.ANTHROPIC_API_KEY, V.RESEND_API_KEY, V.GITHUB_CLIENT_ID]);
    const audit = await rows<{ action: string; detail: string }>(`SELECT action, detail FROM org_admin_audit WHERE action = 'instance.key.rewrap'`);
    expect(audit).toEqual([{ action: "instance.key.rewrap", detail: JSON.stringify({ keys: ["ANTHROPIC_API_KEY", "RESEND_API_KEY"] }) }]);
    // Nothing left to do: no second audit row.
    expect((await req("POST", `${R}/rewrap`, cookie, {}, rotated)).json.rewrapped).toEqual([]);
    expect((await rows(`SELECT 1 FROM org_admin_audit WHERE action = 'instance.key.rewrap'`)).length).toBe(1);
  });

  it("a row neither key opens is left alone and named", async () => {
    await store(["ANTHROPIC_API_KEY"], { ...SH, TROV_KEK: btoa("a-third-32-byte-key-for-the-test") });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await req("POST", `${R}/rewrap`, await boss(), {});
    expect([r.json.rewrapped, r.json.unreadable]).toEqual([[], ["ANTHROPIC_API_KEY"]]);
    expect(keyOf(r.json.keys!, "ANTHROPIC_API_KEY").source).toBe("unreadable");
  });
});

// ── logging, D1 failure, cache ────────────────────────────────────────────────

describe("degraded paths", () => {
  it("an unreadable row is logged once per isolate, not on every request", async () => {
    await store(["ANTHROPIC_API_KEY", "RESEND_API_KEY"], { ...SH, TROV_KEK: OTHER_KEK });
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (let i = 0; i < 5; i++) await withInstanceKeys(SH, { fresh: true });
    const lines = err.mock.calls.filter((c) => String(c[0]).includes("could not be opened"));
    expect(lines.map((c) => c[1]).sort()).toEqual(["ANTHROPIC_API_KEY", "RESEND_API_KEY"]);
    expect(JSON.stringify(err.mock.calls)).not.toContain("STORED");
  });

  it("the store cannot be read: no first-run page for everyone, sign-in goes on with the Worker's own provider, logged once", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    resetFirstRunLog();
    const broken = { ...SH, DB: { prepare: () => { throw new Error("D1 down"); } } as unknown as Env["DB"] };
    const home = await worker.fetch(new Request("https://trov.test/", { headers: { accept: "text/html" } }), broken, createExecutionContext());
    expect(await home.text()).not.toContain("data-first-run");
    // The Worker itself sets a provider: sign-in starts as usual.
    const withGithub = { ...broken, GITHUB_CLIENT_ID: "w-id", GITHUB_CLIENT_SECRET: "w-secret" };
    const login = await worker.fetch(new Request("https://trov.test/auth/login", { redirect: "manual" }), withGithub, createExecutionContext());
    expect(login.status).toBe(302);
    for (let i = 0; i < 3; i++) await withInstanceKeys(broken);
    expect(err.mock.calls.filter((c) => String(c[0]).includes("the store could not be read")).length).toBe(1);
    // A store that reads and has no provider: the first-run page, as before.
    const fresh = await worker.fetch(new Request("https://trov.test/", { headers: { accept: "text/html" } }), SH, createExecutionContext());
    expect(await fresh.text()).toContain("data-first-run");
  });

  it("the cache: a read is reused for 60 s, then asked again; a save or clear in this isolate drops it", async () => {
    await store(["ANTHROPIC_API_KEY"]);
    const t0 = Date.now();
    expect((await withInstanceKeys(SH, { now: t0 })).ANTHROPIC_API_KEY).toBe(V.ANTHROPIC_API_KEY);
    // Another isolate's change (written straight to D1): not seen inside the TTL, seen after it.
    await env.DB.prepare(`DELETE FROM instance_keys`).run();
    expect((await withInstanceKeys(SH, { now: t0 + INSTANCE_KEYS_CACHE_MS - 1 })).ANTHROPIC_API_KEY).toBe(V.ANTHROPIC_API_KEY);
    expect((await withInstanceKeys(SH, { now: t0 + INSTANCE_KEYS_CACHE_MS })).ANTHROPIC_API_KEY).toBe("");
    // An empty store is remembered too: no read inside the TTL.
    await store(["RESEND_API_KEY"]); // drops the entry
    const t1 = Date.now();
    expect((await withInstanceKeys(SH, { now: t1 })).RESEND_API_KEY).toBe(V.RESEND_API_KEY);
    const cookie = await boss();
    expect((await req("DELETE", `${R}/mail`, cookie)).status).toBe(200); // a clear in this isolate
    expect((await withInstanceKeys(SH, { now: t1 + 1 })).RESEND_API_KEY).toBe("");
    resetInstanceKeysCache();
  });
});
