// A self-hosted instance (`TROV_SELF_HOSTED = "true"`, src/instance.ts; docs/architecture/plans.md › Self-hosted):
// every org's plan reads as Enterprise through the ONE plan read (`planOf`, src/plans/state.ts), so every gate —
// `requirePlan`, `seatGate`, `sandboxAccess`, the Plan block — answers as for Enterprise; the org's own overrides
// still apply; a stored read is untouched; and a person may make more than one organization. Unset (trov.dev):
// nothing changes.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import { ORG_B, platformCtx, tenantCtx } from "./helpers/tenant";
import { run } from "./helpers/db";
import { planOf, orgPlan, seatGate, PlanLimitError, SELF_HOSTED_PLAN, type OrgPlanRow } from "../src/plans/state";
import { requirePlan, sandboxAccess, orgPlanView } from "../src/plans/gate";
import { createFreeOrg, freeOrgState } from "../src/plans/free";
import { listPlatformOrgs } from "../src/platform/repo";
import { seedPerson } from "./helpers/persons";

const e = env as unknown as Env;
const SELF: Env = { ...e, TROV_SELF_HOSTED: "true" };

const FREE_ROW: OrgPlanRow = {
  plan: "free", plan_overrides: "{}", plan_source: "granted", plan_status: "canceled", plan_period_end: null,
  billing_customer_id: null, billing_subscription_id: null, plan_gift_until: "2020-01-01T00:00:00.000Z", plan_members: 2,
};

/** Put Acme on Free (the seed has both orgs on Enterprise). */
const acmeOnFree = (overrides = "{}") => run(env.DB, `UPDATE orgs SET plan = 'free', plan_overrides = ? WHERE id = ?`, overrides, ORG_B);

describe("planOf: the one plan read", () => {
  it("self-hosted: Enterprise, active, no gift, whatever the row says; its overrides kept", () => {
    const p = planOf({ ...FREE_ROW, plan_overrides: JSON.stringify({ repositories: 25 }) }, "2026-12-18T00:00:00.000Z", { selfHosted: true });
    expect(p).toMatchObject({ plan: SELF_HOSTED_PLAN, status: "active", gift_until: null, overrides: { repositories: 25 }, members: 2 });
    expect(SELF_HOSTED_PLAN).toBe("enterprise");
  });
  it("hosted (the default): unchanged, a lapsed gift still reads as Free", () => {
    expect(planOf(FREE_ROW, "2026-12-18T00:00:00.000Z")).toMatchObject({ plan: "free", status: "active", gift_until: null });
    expect(planOf({ ...FREE_ROW, plan_gift_until: null }, "2026-12-18T00:00:00.000Z")).toMatchObject({ plan: "free", status: "canceled" });
  });
  it("a STORED read (what a plan write starts from) is the row as it is, self-hosted or not", () => {
    expect(planOf(FREE_ROW, null, { selfHosted: true })).toMatchObject({ plan: "free", status: "canceled", gift_until: FREE_ROW.plan_gift_until });
  });
});

describe("the gates on a Free org", () => {
  it("hosted: Free's limits apply (no sandboxes)", async () => {
    await acmeOnFree();
    const ctx = await tenantCtx("acme-dev", "owner", { orgId: ORG_B });
    await expect(requirePlan(ctx, "sandboxes", 1)).rejects.toBeInstanceOf(PlanLimitError);
    expect((await sandboxAccess(ctx)).status).toBe("not_included");
    expect((await orgPlanView(ctx)).plan).toBe("free");
  });

  it("self-hosted: the same org reads as Enterprise everywhere", async () => {
    await acmeOnFree();
    const ctx = await tenantCtx("acme-dev", "owner", { orgId: ORG_B, env: SELF });
    await expect(requirePlan(ctx, "sandboxes", 1)).resolves.toBeUndefined();
    await expect(requirePlan(ctx, "projects", 100)).resolves.toBeUndefined();
    expect(await sandboxAccess(ctx)).toEqual({ status: "on", cap: null, plan: "enterprise" });
    const view = await orgPlanView(ctx);
    expect([view.plan, view.status, view.entitlements.seats, view.entitlements.repositories]).toEqual(["enterprise", "active", null, 10]);
    expect((await orgPlan(platformCtx("test", SELF), ORG_B)).plan).toBe("enterprise");
    // Seats: Free's 3 do not apply.
    for (let i = 0; i < 4; i++) await run(env.DB, `INSERT INTO org_invites (org_id, email, role, invited_by, status, created_at) VALUES (?, ?, 'member', 'acme-dev', 'pending', '2026-12-01T00:00:00Z')`, ORG_B, `p${i}@acme.test`);
    await expect(seatGate(platformCtx("test", SELF), ORG_B, "reserve")).resolves.toMatchObject({ cap: null });
    await expect(seatGate(platformCtx("test", e), ORG_B, "reserve")).rejects.toBeInstanceOf(PlanLimitError);
  });

  it("self-hosted: the superadmin's overrides still bind (sandboxes off, a repository cap)", async () => {
    await acmeOnFree(JSON.stringify({ sandboxes: 0, repositories: 0 }));
    const ctx = await tenantCtx("acme-dev", "owner", { orgId: ORG_B, env: SELF });
    expect((await sandboxAccess(ctx)).status).toBe("off");
    await expect(requirePlan(ctx, "repositories", 1)).rejects.toBeInstanceOf(PlanLimitError);
  });

  it("Platform lists the plan every gate reads", async () => {
    await acmeOnFree();
    const [hosted] = await listPlatformOrgs(platformCtx("test", e), "acme");
    const [self] = await listPlatformOrgs(platformCtx("test", SELF), "acme");
    expect([hosted.plan?.plan, self.plan?.plan, self.plan?.entitlements.seats]).toEqual(["free", "enterprise", null]);
  });
});

describe("Free organizations", () => {
  it("hosted: one owned at a time; self-hosted: as many as a person likes", async () => {
    await seedPerson("maker");
    const hosted = platformCtx("maker", e);
    await createFreeOrg(hosted, "maker", { slug: "maker-one", name: "One" });
    expect((await freeOrgState(hosted, "maker")).can_create).toBe(false);
    await expect(createFreeOrg(hosted, "maker", { slug: "maker-two", name: "Two" })).rejects.toMatchObject({ code: "free_org_limit" });

    const self = platformCtx("maker", SELF);
    expect((await freeOrgState(self, "maker")).can_create).toBe(true);
    await expect(createFreeOrg(self, "maker", { slug: "maker-two", name: "Two" })).resolves.toMatchObject({ slug: "maker-two" });
  });
});
