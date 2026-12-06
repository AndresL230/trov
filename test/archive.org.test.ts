/**
 * ARCHIVING an organization (src/orgs/archive.ts, src/orgs/archive-guard.ts, src/data/archive.ts;
 * docs/architecture/organizations.md › 5b. Archiving): its OWNER puts it away, every member still READS it,
 * nothing can be written, its agents resolve nothing, the jobs skip it — and Restore puts it all back. Owner
 * only, cookie only, never MCP. Nothing is deleted either way, and no other organization is touched.
 */
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import type { MyOrgsResponse, OrgArchiveResponse, OrgSettings } from "@shared/orgs";
import { ORG_ARCHIVE_PAID } from "@shared/orgs";
import { call, exec, one, rows } from "./helpers/orgs";
import { cookieFor } from "./helpers/persons";
import { ensureMember, platformCtx, ORG_A } from "./helpers/tenant";
import { newOrg } from "./helpers/deletion";
import { liveTenants, resolveTenant, resolveTenantById, resolveSoleTenant } from "../src/data/context";
import { listActiveOrgIds } from "../src/platform/jobs";
import { listMyInvites, createInvite, respondToInvite } from "../src/orgs/repo";
import { ARCHIVED_REFUSAL, archivedWriteRefused } from "../src/orgs/archive-guard";

const e = env as unknown as Env;
const SLUG = "attic";
const OWNER = "olga";

const archiveState = (orgId: string) => one<{ archived_at: string | null; archived_by: string | null }>(`SELECT archived_at, archived_by FROM orgs WHERE id = ?`, orgId);
const actions = (orgId: string) => rows<{ actor: string; action: string }>(`SELECT actor, action FROM org_admin_audit WHERE org_id = ? ORDER BY id`, orgId);

/** A fresh org with `OWNER` as its owner, an admin and a member — nothing in this file touches the seed orgs. */
async function attic(): Promise<{ orgId: string; owner: string; admin: string; member: string }> {
  const orgId = await newOrg(OWNER, SLUG);
  await ensureMember("ada", "admin", orgId);
  await ensureMember("milo", "member", orgId);
  return { orgId, owner: await cookieFor(OWNER, { member: false }), admin: await cookieFor("ada", { member: false }), member: await cookieFor("milo", { member: false }) };
}
const archive = (cookie: string) => call<OrgArchiveResponse>("POST", `/api/o/${SLUG}/archive`, cookie);
const restore = (cookie: string) => call<OrgArchiveResponse>("POST", `/api/o/${SLUG}/restore`, cookie);

describe("the read-only rule is the METHOD, not a list of routes", () => {
  it("every write under /api/o/:slug is refused but the owner's three ways out", () => {
    for (const path of ["/settings", "/members/milo", "/invites", "/docs", "/tickets", "/integrations/github/org", "/sandboxes", "/anything-added-later"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect([method, path, archivedWriteRefused(method, path)]).toEqual([method, path, true]);
      for (const method of ["GET", "HEAD", "OPTIONS"]) expect([method, path, archivedWriteRefused(method, path)]).toEqual([method, path, false]);
    }
    for (const path of ["/restore", "/archive", "/delete"]) expect([path, archivedWriteRefused("POST", path)]).toEqual([path, false]);
    // …and only as a POST to that exact path: nothing longer slips through on the prefix.
    expect(archivedWriteRefused("POST", "/delete/all")).toBe(true);
    expect(archivedWriteRefused("DELETE", "/archive")).toBe(true);
  });
});

describe("POST /api/o/:slug/archive — who may, and what it records", () => {
  it("an owner archives it: the stamp, the audit row, and pressing again changes nothing", async () => {
    const { orgId, owner } = await attic();
    const r = await archive(owner);
    expect(r.status).toBe(200);
    expect(r.json.archived_by).toBe(OWNER);
    const stamped = await archiveState(orgId);
    expect(stamped?.archived_at).toEqual(r.json.archived_at);
    expect(r.json.archived_at).toMatch(/^\d{4}-/);
    expect((await actions(orgId)).filter((a) => a.action === "org.archive")).toEqual([{ actor: OWNER, action: "org.archive" }]);

    // Pressed again: the first archiving is the one that stands, and no second audit row is written.
    const again = await archive(owner);
    expect([again.status, again.json.archived_at]).toEqual([200, r.json.archived_at]);
    expect((await actions(orgId)).filter((a) => a.action === "org.archive").length).toBe(1);
    expect(await archiveState(orgId)).toEqual(stamped);
  });

  it("an admin and a member are refused, and nothing is stamped", async () => {
    const { orgId, admin, member } = await attic();
    for (const cookie of [admin, member]) {
      const r = await archive(cookie);
      expect([r.status, (r.json as unknown as { error: string }).error]).toEqual([403, "forbidden"]);
    }
    expect(await archiveState(orgId)).toEqual({ archived_at: null, archived_by: null });
    expect((await actions(orgId)).some((a) => a.action === "org.archive")).toBe(false);
  });

  it("cookie only: a request carrying an Authorization header is refused before anything runs", async () => {
    const { orgId, owner } = await attic();
    for (const path of ["archive", "restore"]) {
      const r = await call("POST", `/api/o/${SLUG}/${path}`, owner, undefined, { headers: { authorization: "Bearer trov_mcp_x" } });
      expect([path, r.status]).toEqual([path, 403]);
    }
    expect(await archiveState(orgId)).toEqual({ archived_at: null, archived_by: null });
  });

  it("a non-member gets the tenant gate's 404, not a 403", async () => {
    await attic();
    const stranger = await cookieFor("nomadic", { member: false });
    expect((await archive(stranger)).status).toBe(404);
  });

  it("a live subscription refuses it (409 blocked) and stamps nothing — cancel at Stripe first", async () => {
    const { orgId, owner } = await attic();
    // Paid through Stripe with no mirror row: Trov cannot say it ended, so it may still charge.
    await exec(`UPDATE orgs SET plan = 'team', plan_source = 'billing', plan_status = 'active', billing_subscription_id = 'sub_attic' WHERE id = ?`, orgId);
    const r = await archive(owner);
    expect([r.status, (r.json as unknown as { error: string; message: string }).error]).toEqual([409, "blocked"]);
    expect((r.json as unknown as { message: string }).message).toBe(ORG_ARCHIVE_PAID);
    expect(await archiveState(orgId)).toEqual({ archived_at: null, archived_by: null });

    // Cancelled since: the mirror says it ended, and archiving goes through.
    await exec(`INSERT INTO billing_subscriptions (subscription_id, customer_id, person, plan, stripe_status, plan_status, period_end, cancel_at_period_end, created_at, updated_at)
                VALUES ('sub_attic', 'cus_attic', ?, 'team', 'canceled', 'canceled', NULL, 0, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`, OWNER);
    expect((await archive(owner)).status).toBe(200);
    expect((await archiveState(orgId))?.archived_at).not.toBeNull();
  });
});

describe("while it is archived", () => {
  it("every member still reads it, and every write is 409 archived", async () => {
    const { owner, admin, member } = await attic();
    expect((await archive(owner)).status).toBe(200);

    // Reads: the settings (with the stamp on them), the member's own view, the members list.
    const settings = await call<{ org: OrgSettings }>("GET", `/api/o/${SLUG}/settings`, member);
    expect(settings.status).toBe(200);
    expect(settings.json.org.archived_by).toBe(OWNER);
    for (const path of ["/me", "/members", "/plan", "/feed", "/tickets"]) {
      expect([path, (await call("GET", `/api/o/${SLUG}${path}`, member)).status]).toEqual([path, 200]);
    }

    // Writes, whoever asks: the rename an admin could make, an invitation, a ticket.
    for (const [method, path, body] of [
      ["PUT", "/settings", { name: "Renamed" }],
      ["POST", "/invites", { github_login: "newbie", role: "member" }],
      ["POST", "/tickets", { title: "a ticket", category: "bug" }],
      ["DELETE", "/members/milo", undefined],
    ] as const) {
      const r = await call("POST" === method ? method : method, `/api/o/${SLUG}${path}`, admin, body);
      expect([path, r.status, (r.json as unknown as { error: string }).error]).toEqual([path, 409, "archived"]);
      expect((r.json as unknown as { message: string }).message).toBe(ARCHIVED_REFUSAL.message);
    }
    // The rename was refused, not applied.
    expect((await one<{ name: string }>(`SELECT name FROM orgs WHERE slug = ?`, SLUG))?.name).toBe(`${SLUG} org`);
  });

  it("its agents resolve nothing: a bearer context, the connection's reach, and the sole-org consent", async () => {
    const { orgId, owner } = await attic();
    expect(await resolveTenantById(e, OWNER, orgId, "bearer")).not.toBeNull();
    expect((await liveTenants(e, OWNER, { kind: "all" })).map((t) => t.ctx.orgId)).toContain(orgId);

    expect((await archive(owner)).status).toBe(200);
    // A token that names this org: nothing to act in.
    expect(await resolveTenantById(e, OWNER, orgId, "bearer")).toBeNull();
    expect((await liveTenants(e, OWNER, { kind: "all" })).map((t) => t.ctx.orgId)).not.toContain(orgId);
    // A session still resolves — that is what reading it rests on — and says the org is archived.
    const ctx = await resolveTenant(e, OWNER, SLUG);
    expect(ctx?.archivedAt).not.toBeNull();
    // Their ONE org being archived reads like no org at all at the MCP consent (`archived`, not `ok`).
    expect(await resolveSoleTenant(e, OWNER, "session")).toEqual({ ok: false, reason: "archived" });
  });

  it("the background jobs and digests skip it", async () => {
    const { orgId, owner } = await attic();
    expect(await listActiveOrgIds(platformCtx())).toContain(orgId);
    expect((await archive(owner)).status).toBe(200);
    const live = await listActiveOrgIds(platformCtx());
    expect(live).not.toContain(orgId);
    expect(live).toContain(ORG_A); // and no other org is affected
  });

  it("a pending invitation into it is neither offered nor acceptable, and comes back on restore", async () => {
    const { orgId, owner } = await attic();
    const p = platformCtx(OWNER);
    const ownerCtx = (await resolveTenant(e, OWNER, SLUG))!;
    const invite = await createInvite(p, ownerCtx, { github_login: "guest-hopeful", email: null, role: "member", name: null });
    await cookieFor("guesty", { member: false });
    await exec(`INSERT OR REPLACE INTO identities (provider, subject, person, label, linked_at, linked_by)
                VALUES ('github', 'guest-hopeful', 'guesty', 'guest-hopeful', '2026-01-01T00:00:00Z', 'seed')`);
    expect((await listMyInvites(p, "guesty")).map((i) => i.id)).toContain(invite.id);

    expect((await archive(owner)).status).toBe(200);
    expect(await listMyInvites(p, "guesty")).toEqual([]);
    await expect(respondToInvite(platformCtx("guesty"), "guesty", invite.id, true)).rejects.toThrow("not_found");
    expect(await one(`SELECT 1 AS ok FROM memberships WHERE org_id = ? AND user_id = 'guesty'`, orgId)).toBeNull();
    expect((await one<{ status: string }>(`SELECT status FROM org_invites WHERE id = ?`, invite.id))?.status).toBe("pending");

    expect((await restore(owner)).status).toBe(200);
    expect((await listMyInvites(p, "guesty")).map((i) => i.id)).toContain(invite.id);
  });

  it("the org picker still lists it, marked archived, and its settings carry the stamp", async () => {
    const { owner } = await attic();
    expect((await archive(owner)).status).toBe(200);
    const mine = await call<MyOrgsResponse>("GET", "/api/orgs", owner);
    expect(mine.json.orgs.find((o) => o.slug === SLUG)).toMatchObject({ slug: SLUG, role: "owner", archived: true });
    // Every other org of theirs reads as before (no `archived` key at all).
    for (const o of mine.json.orgs.filter((x) => x.slug !== SLUG)) expect(o.archived).toBeUndefined();
  });

  it("deleting it is still allowed: the one write the guard lets through besides Restore", async () => {
    const { orgId, owner } = await attic();
    expect((await archive(owner)).status).toBe(200);
    expect((await call("GET", `/api/o/${SLUG}/deletion`, owner)).status).toBe(200);
    // A wrong confirmation is refused by the DELETION rule (400), not by the archive guard (409).
    expect((await call("POST", `/api/o/${SLUG}/delete`, owner, { confirm: "not-the-slug" })).status).toBe(400);
    const r = await call("POST", `/api/o/${SLUG}/delete`, owner, { confirm: SLUG });
    expect(r.status).toBe(200);
    expect(await one(`SELECT 1 AS ok FROM orgs WHERE id = ?`, orgId)).toBeNull();
  });
});

describe("POST /api/o/:slug/restore", () => {
  it("an owner brings it back: the stamp cleared, the audit row, writes and agents working again", async () => {
    const { orgId, owner, admin } = await attic();
    expect((await archive(owner)).status).toBe(200);
    const r = await restore(owner);
    expect([r.status, r.json.archived_at, r.json.archived_by]).toEqual([200, null, null]);
    expect(await archiveState(orgId)).toEqual({ archived_at: null, archived_by: null });
    expect((await actions(orgId)).filter((a) => a.action === "org.restore")).toEqual([{ actor: OWNER, action: "org.restore" }]);

    // The writes work again…
    expect((await call("PUT", `/api/o/${SLUG}/settings`, admin, { name: "Back at it" })).status).toBe(200);
    // …and so do its agents.
    expect(await resolveTenantById(e, OWNER, orgId, "bearer")).not.toBeNull();
    expect(await listActiveOrgIds(platformCtx())).toContain(orgId);

    // Restoring one that is not archived is no error, and writes no row.
    const noop = await restore(owner);
    expect([noop.status, noop.json.archived_at]).toEqual([200, null]);
    expect((await actions(orgId)).filter((a) => a.action === "org.restore").length).toBe(1);
  });

  it("an admin cannot restore it — only an owner can", async () => {
    const { orgId, owner, admin } = await attic();
    expect((await archive(owner)).status).toBe(200);
    expect((await restore(admin)).status).toBe(403);
    expect((await archiveState(orgId))?.archived_at).not.toBeNull();
  });
});
