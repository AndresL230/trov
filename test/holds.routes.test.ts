// Resource holds' cookie routes (src/routes.ts, tenantApi): the PERSON side — the board, freeing a hold, a
// resource's capacity and the organization's switch. The rules are src/tools/holds.ts's (test/holds.test.ts); what is
// held here is the route's own part: the actor is always the session's person, a HoldError is its status and
// `{ error: <code>, message }`, the switch is an admin's, and one org never sees another's holds. Real D1 over the
// reset seed.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { app } from "../src/routes";
import { holdResource, type HoldInput } from "../src/tools/holds";
import type { HoldsBoard } from "@shared/holds";
import { cookieFor } from "./helpers/persons";
import { first } from "./helpers/db";
import { ensureMember, platformCtx, tenantCtx, ORG_A, ORG_B } from "./helpers/tenant";

const A = "AndresL230", J = "Jose-Gael-Cruz-Lopez", L = "lpcooper-arch";

async function call(who: string, method: "GET" | "POST" | "PUT", path: string, body?: unknown, slug = "saplinglearn"): Promise<Response> {
  const headers: Record<string, string> = { cookie: await cookieFor(who) };
  if (body !== undefined) headers["content-type"] = "application/json";
  return app.request(`/api/o/${slug}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }, env);
}
async function ok(res: Response | Promise<Response>): Promise<HoldsBoard> {
  const r = await res;
  expect(r.status, await r.clone().text()).toBe(200);
  return (await r.json()) as HoldsBoard;
}
async function refused(res: Response | Promise<Response>, status: number, error: string): Promise<void> {
  const r = await res;
  expect(r.status, await r.clone().text()).toBe(status);
  expect(((await r.json()) as { error: string }).error).toBe(error);
}
const board = (who: string, slug?: string) => ok(call(who, "GET", "/holds", undefined, slug));
/** An agent's hold (MCP `hold_resource`), through the domain layer. Returns its id. */
async function held(who: string, input: HoldInput, orgId = ORG_A): Promise<string> {
  const r = await holdResource(await tenantCtx(who, undefined, { orgId }), platformCtx(), who, input);
  if (!r.held) throw new Error("setup: the resource was taken");
  return r.hold.id;
}

describe("GET /holds", () => {
  it("your own machine's resources, the organization's shared ones and the switch — never another person's own", async () => {
    await held(A, { resource: "mbp/heavy-job", session: "a1", note: "full test suite" });
    await held(J, { resource: "mbp/heavy-job", session: "j1", note: "jose's own" });
    await held(J, { resource: "staging-db", scope: "shared", session: "j1", note: "migrating" });
    const b = await board(A);
    expect(b.agents).toBe(true);
    expect(b.personal.map((r) => [r.resource, r.capacity, r.holds.map((h) => [h.holder, h.note, h.session])])).toEqual([["mbp/heavy-job", 1, [[A, "full test suite", "a1"]]]]);
    expect(b.shared.map((r) => [r.resource, r.holds.map((h) => [h.holder, h.note, h.mine, h.session])])).toEqual([["staging-db", [[J, "migrating", false, null]]]]);
    expect(JSON.stringify(b)).not.toContain("jose's own");
  });

  it("one organization never sees another's", async () => {
    await held(A, { resource: "staging-db", scope: "shared", session: "a1" }, ORG_B);
    expect((await board(A)).shared).toEqual([]);
    expect((await board(A, "acme")).shared).toHaveLength(1);
  });
});

describe("POST /holds/:id/release", () => {
  it("frees your own hold and answers the refreshed board; a second time it is gone", async () => {
    const id = await held(A, { resource: "mbp/heavy-job", session: "a1" });
    expect((await ok(call(A, "POST", `/holds/${id}/release`, {}))).personal).toEqual([]);
    expect(await first(env.DB, `SELECT state, ended_by FROM resource_holds WHERE id = ?`, id)).toEqual({ state: "released", ended_by: A });
    await refused(call(A, "POST", `/holds/${id}/release`, {}), 404, "not_found");
  });

  it("a shared hold: its holder or an admin; a plain member is forbidden; another person's own hold is not found", async () => {
    const shared = await held(J, { resource: "staging-db", scope: "shared", session: "j1" });
    const own = await held(J, { resource: "mbp/heavy-job", session: "j1" });
    await ensureMember(L, "member", ORG_A);
    await refused(call(L, "POST", `/holds/${shared}/release`, {}), 403, "forbidden");
    await refused(call(A, "POST", `/holds/${own}/release`, {}), 404, "not_found");
    await refused(call(A, "POST", "/holds/not-an-id/release", {}), 404, "not_found");
    await ensureMember(A, "admin", ORG_A);
    expect((await ok(call(A, "POST", `/holds/${shared}/release`, {}))).shared).toEqual([]);
  });
});

describe("PUT /holds/capacity", () => {
  it("your own resource's capacity is yours; a shared one is an admin's; out of bounds is a 400", async () => {
    const b = await ok(call(J, "PUT", "/holds/capacity", { scope: "personal", resource: "mbp/heavy-job", capacity: 2 }));
    expect(b.personal).toEqual([{ scope: "personal", resource: "mbp/heavy-job", capacity: 2, holds: [], waiting: 0, mine_waiting: [] }]);
    await ensureMember(L, "member", ORG_A);
    await refused(call(L, "PUT", "/holds/capacity", { scope: "shared", resource: "staging-db", capacity: 2 }), 403, "forbidden");
    await refused(call(J, "PUT", "/holds/capacity", { scope: "personal", resource: "mbp/heavy-job", capacity: 99 }), 400, "bad_request");
    await ensureMember(A, "admin", ORG_A);
    expect((await ok(call(A, "PUT", "/holds/capacity", { scope: "shared", resource: "staging-db", capacity: 3 }))).shared[0]).toMatchObject({ resource: "staging-db", capacity: 3 });
  });
});

describe("PUT /holds/settings", () => {
  it("an admin turns agents' holds off and on; a member cannot; anything but a boolean is a 400", async () => {
    await ensureMember(L, "member", ORG_A);
    await refused(call(L, "PUT", "/holds/settings", { agents: false }), 403, "forbidden");
    await ensureMember(A, "admin", ORG_A);
    await refused(call(A, "PUT", "/holds/settings", { agents: "no" }), 400, "bad_request");
    expect((await ok(call(A, "PUT", "/holds/settings", { agents: false }))).agents).toBe(false);
    expect((await board(L)).agents).toBe(false);
    await expect(holdResource(await tenantCtx(L), platformCtx(), L, { resource: "mbp/heavy-job", session: "l1" })).rejects.toMatchObject({ code: "forbidden" });
    expect((await ok(call(A, "PUT", "/holds/settings", { agents: true }))).agents).toBe(true);
  });
});
