import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { resolveToken, listTokens, revokeToken } from "../src/auth/tokens";
import { sha256Hex } from "../src/auth/crypto";
import { app } from "../src/routes";
import { first } from "./helpers/db";
import { seedPerson, cookieFor } from "./helpers/persons";

import { platformCtx, tenantCtx, credentialOf, mintTokenFor, ORG_A, ORG_B, ensureMember } from "./helpers/tenant";
describe("mcp tokens", () => {
  it("mints a prefixed token, stores only its hash, and resolves it to the owner (bumping last_used_at)", async () => {
    await seedPerson("real-user");
    const { raw } = await mintTokenFor("real-user");
    expect(raw.startsWith("trov_mcp_")).toBe(true);

    expect(await resolveToken(platformCtx(), raw)).toEqual({ handle: "real-user", orgId: ORG_A });

    const row = await first<{ last_used_at: string | null; token_hash: string }>(
      env.DB, `SELECT last_used_at, token_hash FROM mcp_tokens WHERE person = ?`, "real-user");
    expect(row?.last_used_at).not.toBeNull();
    expect(row?.token_hash).not.toBe(raw); // never the raw token
  });

  it("last_used_at is written at most once a minute: a second call within the minute writes nothing", async () => {
    await seedPerson("real-user");
    const { raw } = await mintTokenFor("real-user");
    const used = async () => (await first<{ last_used_at: string | null }>(env.DB, `SELECT last_used_at FROM mcp_tokens WHERE person = ?`, "real-user"))?.last_used_at;
    const writes: string[] = [];
    const counting = platformCtx("test", { ...env, DB: new Proxy(env.DB, { get: (db, k) => k === "prepare" ? (q: string) => (q.startsWith("UPDATE") && writes.push(q), db.prepare(q)) : Reflect.get(db, k) }) } as never);

    expect(await resolveToken(counting, raw)).toEqual({ handle: "real-user", orgId: ORG_A });
    const firstUse = await used();
    expect(firstUse).not.toBeNull();
    expect(writes).toHaveLength(1);
    expect(await resolveToken(counting, raw)).toEqual({ handle: "real-user", orgId: ORG_A });
    expect(writes).toHaveLength(1); // within the minute: no write
    expect(await used()).toBe(firstUse);

    // Older than a minute: the next call bumps it again.
    await env.DB.prepare(`UPDATE mcp_tokens SET last_used_at = ? WHERE person = ?`).bind(new Date(Date.now() - 61_000).toISOString(), "real-user").run();
    expect(await resolveToken(counting, raw)).toEqual({ handle: "real-user", orgId: ORG_A });
    expect(writes).toHaveLength(2);
    expect(Date.parse((await used()) ?? "")).toBeGreaterThan(Date.now() - 10_000);
  });

  // The rename to Trov: new tokens start `trov_mcp_`, but a `canopy_mcp_` token already pasted into an
  // agent's config is the SAME lookup (the hash of the whole string) and must keep working.
  it("a token minted before the rename (`canopy_mcp_…`) still resolves, over /mcp's bearer path too", async () => {
    await seedPerson("real-user");
    const legacy = "canopy_mcp_minted-before-the-rename-0123456789";
    await env.DB.prepare(`INSERT INTO mcp_tokens (org_id, person, token_hash, created_at) VALUES ('org_saplinglearn', ?, ?, ?)`).bind("real-user", await sha256Hex(legacy), "2026-09-01T00:00:00.000Z").run();
    expect(await resolveToken(platformCtx(), legacy)).toEqual({ handle: "real-user", orgId: ORG_A });
    const req = new Request("https://trov.test/mcp", { headers: { authorization: `Bearer ${legacy}` } });
    expect(await credentialOf(req)).toEqual({ handle: "real-user", orgId: ORG_A });
  });

  it("rejects an unknown token", async () => {
    expect(await resolveToken(platformCtx(), "canopy_mcp_unknown")).toBeNull();
  });

  it("rejects a revoked token", async () => {
    await seedPerson("real-user");
    const { raw } = await mintTokenFor("real-user");
    await env.DB.prepare(`UPDATE mcp_tokens SET revoked = 1 WHERE person = ?`).bind("real-user").run();
    expect(await resolveToken(platformCtx(), raw)).toBeNull();
  });

  it("lists a person's live tokens by hint — never the hash, never the raw value — newest first", async () => {
    await seedPerson("real-user"); await seedPerson("other-user");
    const a = await mintTokenFor("real-user");
    await mintTokenFor("other-user");
    await env.DB.prepare(`UPDATE mcp_tokens SET created_at = '2026-01-01T00:00:00.000Z' WHERE person = 'real-user'`).run();
    const b = await mintTokenFor("real-user");

    const list = await listTokens(await tenantCtx("real-user"));
    expect(list.map((t) => t.hint)).toEqual([b.raw.slice(9, 13), a.raw.slice(9, 13)]);
    expect(Object.keys(list[0]).sort()).toEqual(["created_at", "hint", "id", "last_used_at"]);
    expect(list[0].last_used_at).toBeNull();
  });

  it("a token minted before the hint column lists with a null hint", async () => {
    await seedPerson("real-user");
    await env.DB.prepare(`INSERT INTO mcp_tokens (org_id, person, token_hash, created_at) VALUES ('org_saplinglearn', 'real-user', 'legacy-hash', '2026-01-01T00:00:00.000Z')`).run();
    expect((await listTokens(await tenantCtx("real-user")))[0].hint).toBeNull();
  });

  it("revokes only the caller's own token: it stops resolving and leaves the list; someone else's id is a miss that writes nothing", async () => {
    await seedPerson("real-user"); await seedPerson("other-user");
    const mine = await mintTokenFor("real-user");
    const theirs = await mintTokenFor("other-user");
    const [theirRow] = await listTokens(await tenantCtx("other-user"));
    const [myRow] = await listTokens(await tenantCtx("real-user"));

    expect(await revokeToken(await tenantCtx("real-user"), theirRow.id)).toBe(false);
    expect(await resolveToken(platformCtx(), theirs.raw)).toEqual({ handle: "other-user", orgId: ORG_A });

    expect(await revokeToken(await tenantCtx("real-user"), myRow.id)).toBe(true);
    expect(await resolveToken(platformCtx(), mine.raw)).toBeNull();
    expect(await listTokens(await tenantCtx("real-user"))).toEqual([]);
    expect(await revokeToken(await tenantCtx("real-user"), myRow.id)).toBe(true); // idempotent
  });
});

describe("GET|POST /api/o/:slug/mcp-tokens · POST …/:id/revoke", () => {
  const base = (slug = "mossgrove") => `/api/o/${slug}`;
  const get = (cookie: string) => app.request(`${base()}/mcp-tokens`, { headers: { cookie } }, env);
  const post = (path: string, cookie: string) => app.request(path, { method: "POST", headers: { cookie } }, env);

  it("lists the caller's tokens, revokes one, 404s on another person's id and a junk id, 401s signed out", async () => {
    const me = await cookieFor("AnyaL512");
    const other = await cookieFor("priya");
    const { token } = await (await post(`${base()}/mcp-tokens`, me)).json() as { token: string };
    await post(`${base()}/mcp-tokens`, other);

    const { tokens } = await (await get(me)).json() as { tokens: { id: number; hint: string | null }[] };
    expect(tokens).toHaveLength(1);
    expect(tokens[0].hint).toBe(token.slice(9, 13)); // after `trov_mcp_`
    expect(JSON.stringify(tokens)).not.toContain(token);

    expect((await post(`${base()}/mcp-tokens/${tokens[0].id}/revoke`, other)).status).toBe(404);
    expect((await post(`${base()}/mcp-tokens/nope/revoke`, me)).status).toBe(404);
    expect(await resolveToken(platformCtx(), token)).toEqual({ handle: "AnyaL512", orgId: ORG_A });

    expect((await post(`${base()}/mcp-tokens/${tokens[0].id}/revoke`, me)).status).toBe(200);
    expect(await resolveToken(platformCtx(), token)).toBeNull();
    expect(((await (await get(me)).json()) as { tokens: unknown[] }).tokens).toEqual([]);
    expect((await get("")).status).toBe(401);
  });

  it("a token is minted for the org the path names; a non-member gets 404 and nothing is minted; the old /auth/mcp-token is gone", async () => {
    await seedPerson("acme-user", { member: false });
    await ensureMember("acme-user", "member", ORG_B);
    expect((await post(`${base("acme")}/mcp-tokens`, await cookieFor("acme-user", { member: false }))).status).toBe(200);
    expect((await post(`${base()}/mcp-tokens`, await cookieFor("priya"))).status).toBe(200);
    const rows = async () => (await env.DB.prepare(`SELECT person, org_id FROM mcp_tokens ORDER BY person`).all<{ person: string; org_id: string }>()).results;
    expect(await rows()).toEqual([{ person: "acme-user", org_id: ORG_B }, { person: "priya", org_id: ORG_A }]);

    expect((await post(`${base()}/mcp-tokens`, await cookieFor("drifter", { member: false }))).status).toBe(404);
    expect((await post("/auth/mcp-token", await cookieFor("priya"))).status).toBe(404);
    expect(await rows()).toHaveLength(2);
  });
});
