import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { app } from "../src/routes";
import { first, all } from "./helpers/db";
import { sealOnboard, ONBOARD_COOKIE, type OnboardPayload } from "../src/auth/onboard";
import { createPersonWithIdentity, HandleTakenError, IdentityTakenError } from "../src/auth/persons";
import type { PersonRow, IdentityRow } from "@shared/rows";

import { platformCtx } from "./helpers/tenant";
const PAYLOAD: OnboardPayload = { provider: "google", subject: "g-123", label: "priya.n@example.net", email: "priya.n@example.net", name: "Priya Natarajan", avatar_url: null, suggested_handle: "priya-n" };
const cookie = async (p = PAYLOAD) => `${ONBOARD_COOKIE}=${await sealOnboard(p, "test-cookie-secret")}`;
const post = (path: string, c: string, body: unknown) => app.request(path, { method: "POST", headers: { cookie: c, "content-type": "application/json" }, body: JSON.stringify(body) }, env);

describe("GET /auth/onboard", () => {
  it("returns the prefill without the subject; 401 without/with a bad cookie", async () => {
    const res = await app.request("/auth/onboard", { headers: { cookie: await cookie() } }, env);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body).toEqual({ provider: "google", label: "priya.n@example.net", email: "priya.n@example.net", name: "Priya Natarajan", avatar_url: null, suggested_handle: "priya-n" });
    expect((await app.request("/auth/onboard", {}, env)).status).toBe(401);
    expect((await app.request("/auth/onboard", { headers: { cookie: `${ONBOARD_COOKIE}=nope` } }, env)).status).toBe(401);
  });
});

describe("GET /auth/handle-check", () => {
  it("reports available / taken / invalid / reserved", async () => {
    const c = await cookie();
    const q = async (h: string) => (await (await app.request(`/auth/handle-check?handle=${h}`, { headers: { cookie: c } }, env)).json()) as { available: boolean; reason?: string };
    expect(await q("priya-n")).toEqual({ available: true });
    expect(await q("anyal512")).toEqual({ available: false, reason: "taken" });
    expect(await q("Bad")).toEqual({ available: false, reason: "invalid" });
    expect(await q("admin")).toEqual({ available: false, reason: "reserved" });
  });
});

describe("POST /auth/onboard", () => {
  it("creates person + identity, sets a session, clears the cookie — in no org but their Sample workspace", async () => {
    const res = await post("/auth/onboard", await cookie(), { handle: "priya", name: "Priya N", color: "plum" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, handle: "priya" });
    const setCookies = res.headers.get("set-cookie") ?? "";
    expect(setCookies).toContain("session=");
    expect(setCookies).toMatch(/onboard=;|onboard=; Max-Age=0|onboard=.*Max-Age=0/);
    const p = (await first<PersonRow>(env.DB, `SELECT * FROM persons WHERE handle = 'priya'`))!;
    expect(p.name).toBe("Priya N"); expect(p.color).toBe("plum"); expect(p.email).toBe("priya.n@example.net");
    expect((await first<IdentityRow>(env.DB, `SELECT * FROM identities WHERE subject = 'g-123'`))?.person).toBe("priya");
    // A new person's one org is their Sample workspace (0087_sample_orgs, src/orgs/sample.ts) — owned, made up; a real
    // one comes from an invitation or creating one. The session works at once.
    expect(await all(env.DB, `SELECT m.role, o.sample, o.slug FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = 'priya'`))
      .toEqual([{ role: "owner", sample: 1, slug: "sample-priya" }]);
    const session = /session=[^;]+/.exec(setCookies)![0];
    expect((await app.request("/auth/me", { headers: { cookie: session } }, env)).status).toBe(200);
  });
  it("400 on an invalid handle/color; 409 on a taken handle (cookie kept)", async () => {
    const c = await cookie();
    expect((await post("/auth/onboard", c, { handle: "Bad", name: "x", color: "plum" })).status).toBe(400);
    expect((await post("/auth/onboard", c, { handle: "okay", name: "x", color: "neon" })).status).toBe(400);
    const taken = await post("/auth/onboard", c, { handle: "anyal512", name: "x", color: "plum" });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "handle_taken" });
    expect(taken.headers.get("set-cookie") ?? "").not.toContain("onboard=;");
  });
  it("a Google account needs no invite: it creates the person, in no org but their Sample workspace", async () => {
    const res = await post("/auth/onboard", await cookie(), { handle: "priya", name: "x", color: "plum" });
    expect(res.status).toBe(200);
    expect(await first(env.DB, `SELECT 1 AS x FROM persons WHERE handle = 'priya'`)).not.toBeNull();
    expect(await first(env.DB, `SELECT 1 AS x FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = 'priya' AND o.sample = 0`)).toBeNull();
  });
  it("a GitHub payload onboards without any invite", async () => {
    const res = await post("/auth/onboard", await cookie({ ...PAYLOAD, provider: "github", subject: "newdev", label: "newdev" }), { handle: "newdev", name: "New", color: "sky" });
    expect(res.status).toBe(200);
  });
  it("replaying a GitHub onboard cookie after success is refused; no orphan persons row", async () => {
    const ghCookie = await cookie({ ...PAYLOAD, provider: "github", subject: "replay-dev", label: "replay-dev" });
    const first1 = await post("/auth/onboard", ghCookie, { handle: "replaydev", name: "Replay", color: "sky" });
    expect(first1.status).toBe(200);
    const replay = await post("/auth/onboard", ghCookie, { handle: "replaydev2", name: "Replay2", color: "sky" });
    expect(replay.status).toBe(409);
    expect(await replay.json()).toEqual({ error: "already_onboarded" });
    expect(replay.headers.get("set-cookie") ?? "").toMatch(/onboard=;|onboard=.*Max-Age=0/);
    const rows = await all<PersonRow>(env.DB, `SELECT handle FROM persons WHERE handle IN ('replaydev','replaydev2')`);
    expect(rows).toEqual([{ handle: "replaydev" }]);
  });
});

describe("createPersonWithIdentity — the person and their sign-in are one batch", () => {
  const person = (handle: string) => ({ handle, name: "Race", color: "sky" as const, avatar_url: null, avatar_source: "github" as const, email: null });
  const sign = { provider: "github" as const, subject: "race-dev", label: "race-dev", verifiedEmail: null, providerUid: "42" };

  it("a replay that raced past the pre-check (the sign-in is linked already) writes no person at all", async () => {
    await env.DB.prepare(`INSERT INTO identities (provider, subject, label, person, linked_at, linked_by) VALUES ('github', 'race-dev', 'race-dev', 'AnyaL512', '2026-10-01T00:00:00Z', 'seed')`).run();
    await expect(createPersonWithIdentity(platformCtx(), person("racedev2"), sign)).rejects.toBeInstanceOf(IdentityTakenError);
    expect(await first(env.DB, `SELECT handle FROM persons WHERE handle = 'racedev2'`)).toBeNull();
  });

  it("a handle taken in the meantime writes no identity", async () => {
    await expect(createPersonWithIdentity(platformCtx(), person("anyal512"), sign)).rejects.toBeInstanceOf(HandleTakenError);
    expect(await first(env.DB, `SELECT person FROM identities WHERE provider = 'github' AND subject = 'race-dev'`)).toBeNull();
  });

  it("otherwise both, the identity naming the new person", async () => {
    await createPersonWithIdentity(platformCtx(), person("racedev"), sign);
    expect(await first(env.DB, `SELECT person, linked_by, provider_uid FROM identities WHERE provider = 'github' AND subject = 'race-dev'`)).toEqual({ person: "racedev", linked_by: "racedev", provider_uid: "42" });
  });
});
