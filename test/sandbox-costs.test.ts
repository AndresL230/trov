// What sandboxes cost (0091_sandbox_costs, docs/architecture/sandboxes.md › Costs): the hourly sync from the runner's
// account-wide `usage` and `fleet` ops into D1, Platform › Sandboxes' read and route, Monitor's running time and the
// size a create and a Refresh note. The runner is a stand-in Fetcher (the ops themselves: test/sandbox-runner.test.ts).
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/routes";
import type { Env } from "../src/env";
import { daysToRead, syncSandboxCosts } from "../src/sandboxes/costs";
import { platformSandboxCosts } from "../src/platform/sandbox-costs";
import { createSandbox } from "../src/tools/sandboxes";
import { ORG_TABLES } from "../src/deletion/tables";
import { SANDBOXES_ROUTE, type SandboxesPage } from "@shared/sandboxes-core";
import { formatRunTime, formatUsd, formatUsdHour, hourlyUsd, runSeconds, type PlatformSandboxCosts } from "@shared/sandbox-costs-core";
import { ORG_A, ORG_B, platformCtx, systemCtx } from "./helpers/tenant";
import { FIXTURE_ADMIN, cookieFor } from "./helpers/persons";
import { call, SUPERADMIN } from "./helpers/orgs";

const e = env as unknown as Env;
type Op = { org: string; actor: string; op: string; args: Record<string, unknown> };
type Day = { day: string; account: { sandboxes: number; cpu_s: number; ram_gib_s: number; disk_gib_s: number; price_usd: number }; sandboxes: { id: string; cpu_s: number; ram_gib_s: number; disk_gib_s: number; price_usd: number }[] };
type Fleet = { id: string; org: string; state: string | null; cpu: number | null; memory_gib: number | null; disk_gib: number | null };

const NOW = Date.parse("2026-12-03T10:00:00Z");
const TODAY = "2026-12-03", YESTERDAY = "2026-12-02";

function fakeRunner(o: { days?: (asked: string[]) => Day[]; fleet?: Fleet[]; complete?: boolean; fail?: boolean } = {}) {
  const calls: Op[] = [];
  const fetcher = {
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const body = (await new Request(input as RequestInfo, init).json()) as Op;
      calls.push(body);
      if (o.fail) return Response.json({ ok: false, code: "upstream", error: "Daytona is down" }, { status: 502 });
      if (body.op === "usage") return Response.json({ ok: true, result: { days: (o.days ?? (() => []))(body.args.days as string[]) } });
      if (body.op === "fleet") return Response.json({ ok: true, result: { sandboxes: o.fleet ?? [], complete: o.complete ?? true } });
      if (body.op === "list") return Response.json({ ok: true, result: { sandboxes: [] } });
      if (body.op === "create") return Response.json({ ok: true, result: { id: "sb-new", name: "sb-new", state: "started", public: false, created_by: body.actor, cpu: 2, memory_gib: 4, disk_gib: 8 } });
      return Response.json({ ok: false, code: "bad_request", error: "?" }, { status: 400 });
    },
  };
  return { fetcher: fetcher as unknown as Fetcher, calls };
}
const withRunner = (r: ReturnType<typeof fakeRunner>): Env => ({ ...e, SANDBOX: r.fetcher });

const fig = (id: string, cpu_s: number, price_usd: number) => ({ id, cpu_s, ram_gib_s: cpu_s * 2, disk_gib_s: cpu_s * 3, price_usd });
const acct = (price_usd: number, sandboxes = 3) => ({ sandboxes, cpu_s: 0, ram_gib_s: 0, disk_gib_s: 0, price_usd });

async function box(org: string, id: string, o: { name?: string; cpu?: number | null; memory?: number | null; disk?: number | null; state?: string | null; deleted?: boolean; profile?: string | null } = {}) {
  await e.DB.prepare(`INSERT INTO org_sandboxes (org_id, sandbox_id, created_by, created_at, name, profile_key, cpu, memory_gib, disk_gib, live_state, deleted_at)
    VALUES (?, ?, 'ana', '2026-12-01T00:00:00.000Z', ?, ?, ?, ?, ?, ?, ?)`)
    .bind(org, id, o.name ?? id, o.profile ?? null, o.cpu ?? null, o.memory ?? null, o.disk ?? null, o.state ?? null, o.deleted ? "2026-12-02T00:00:00.000Z" : null).run();
}
const usageRows = (org: string) => e.DB.prepare(`SELECT sandbox_id, day, cpu_s, price_usd FROM sandbox_usage_daily WHERE org_id = ? ORDER BY sandbox_id, day`).bind(org).all().then((r) => r.results);
const rowOf = (org: string, id: string) => e.DB.prepare(`SELECT cpu, memory_gib, disk_gib, live_state, live_at FROM org_sandboxes WHERE org_id = ? AND sandbox_id = ?`).bind(org, id).first<Record<string, unknown>>();

beforeEach(async () => {
  await box(ORG_A, "sb-a1", { name: "api-tests", cpu: 2, memory: 4, disk: 8, profile: "api" });
  await box(ORG_A, "sb-a2", { name: "old-one", deleted: true }); // size never seen
  await box(ORG_B, "sb-b1", { name: "acme-box", cpu: 1, memory: 1, disk: 3 });
});

describe("the rules (pure)", () => {
  it("cost per hour is the size at list rates; running time is CPU-seconds over CPUs, unknown size reads null", () => {
    expect(hourlyUsd({ cpu: 1, memory_gib: 1, disk_gib: 3 })).toBeCloseTo(0.0504 + 0.0162 + 3 * 0.000108, 9);
    expect(hourlyUsd(null)).toBeNull();
    expect(runSeconds(7200, 2)).toBe(3600);
    expect(runSeconds(7200, null)).toBeNull();
    expect(runSeconds(7200, 0)).toBeNull();
  });
  it("formats money, money per hour and running time", () => {
    expect([formatUsd(0), formatUsd(0.004), formatUsd(0.083), formatUsd(12.3), formatUsd(1234.5), formatUsd(null)]).toEqual(["$0.00", "<$0.01", "$0.08", "$12.30", "$1,235", "—"]);
    expect([formatUsdHour(0.0666), formatUsdHour(2.5), formatUsdHour(null)]).toEqual(["$0.067/h", "$2.50/h", "—"]);
    expect([formatRunTime(0), formatRunTime(30), formatRunTime(3720), formatRunTime(3600), formatRunTime(90_000), formatRunTime(null)]).toEqual(["0m", "<1m", "1h 2m", "1h", "25h", "—"]);
  });
  it("reads today and yesterday every time, then the newest days never read, at most eight more", () => {
    expect(daysToRead(NOW, new Set())).toEqual([TODAY, YESTERDAY, "2026-12-01", "2026-11-30", "2026-11-29", "2026-11-28", "2026-11-27", "2026-11-26", "2026-11-25", "2026-11-24"]);
    expect(daysToRead(NOW, new Set([TODAY, YESTERDAY, "2026-12-01", "2026-11-30"])).slice(0, 4)).toEqual([TODAY, YESTERDAY, "2026-11-29", "2026-11-28"]);
  });
});

describe("the hourly sync", () => {
  it("does nothing without the SANDBOX binding", async () => {
    expect(await syncSandboxCosts({ ...e, SANDBOX: undefined }, NOW)).toBeNull();
  });

  it("writes the account's bill per day and each org's share, leaving out sandboxes Trov didn't create", async () => {
    const r = fakeRunner({
      days: (asked) => asked.map((day) => day === TODAY
        ? { day, account: acct(0.5), sandboxes: [fig("sb-a1", 1800, 0.03), fig("someone-elses", 9000, 0.4)] }
        : day === YESTERDAY
          ? { day, account: acct(0.2), sandboxes: [fig("sb-a1", 3600, 0.06), fig("sb-a2", 600, 0.01), fig("sb-b1", 600, 0.02)] }
          : { day, account: acct(0, 0), sandboxes: [] }),
    });
    const res = await syncSandboxCosts(withRunner(r), NOW);
    expect(res).toMatchObject({ trov_rows: 4 });
    // The account-wide ops are asked as the account, never as an org.
    expect(r.calls.map((c) => [c.org, c.actor, c.op])).toEqual([["*", "system", "usage"], ["*", "system", "fleet"]]);
    expect(r.calls[0].args.days).toHaveLength(10);
    expect(await usageRows(ORG_A)).toEqual([
      { sandbox_id: "sb-a1", day: YESTERDAY, cpu_s: 3600, price_usd: 0.06 },
      { sandbox_id: "sb-a1", day: TODAY, cpu_s: 1800, price_usd: 0.03 },
      { sandbox_id: "sb-a2", day: YESTERDAY, cpu_s: 600, price_usd: 0.01 },
    ]);
    expect(await usageRows(ORG_B)).toEqual([{ sandbox_id: "sb-b1", day: YESTERDAY, cpu_s: 600, price_usd: 0.02 }]);
    const acctRows = (await e.DB.prepare(`SELECT day, price_usd FROM sandbox_account_daily WHERE price_usd > 0 ORDER BY day`).all()).results;
    expect(acctRows).toEqual([{ day: YESTERDAY, price_usd: 0.2 }, { day: TODAY, price_usd: 0.5 }]);
    // Nothing of the sandbox Trov didn't create is stored but its share of the total.
    expect((await e.DB.prepare(`SELECT COUNT(*) AS n FROM sandbox_usage_daily WHERE sandbox_id = 'someone-elses'`).first<{ n: number }>())!.n).toBe(0);

    // The next hour: today's row grows in place; the days already read are not asked again.
    const r2 = fakeRunner({ days: (asked) => asked.map((day) => ({ day, account: acct(day === TODAY ? 0.9 : 0.2), sandboxes: day === TODAY ? [fig("sb-a1", 3600, 0.07)] : [] })) });
    await syncSandboxCosts(withRunner(r2), NOW + 3_600_000);
    expect((r2.calls[0].args.days as string[]).slice(0, 2)).toEqual([TODAY, YESTERDAY]);
    expect(r2.calls[0].args.days).not.toContain("2026-12-01");
    expect((await usageRows(ORG_A)).find((x) => x.day === TODAY)).toEqual({ sandbox_id: "sb-a1", day: TODAY, cpu_s: 3600, price_usd: 0.07 });
  });

  it("notes size and state only where Trov's row and the runner's label agree, and marks one no longer listed gone", async () => {
    await box(ORG_A, "sb-a3", { state: "started" }); // the last sync saw it running; Daytona no longer lists it
    const r = fakeRunner({
      fleet: [
        { id: "sb-a1", org: ORG_A, state: "started", cpu: 2, memory_gib: 4, disk_gib: 8 },
        { id: "sb-b1", org: ORG_A, state: "started", cpu: 4, memory_gib: 8, disk_gib: 10 }, // label says A, row says B
        { id: "unknown", org: ORG_A, state: "started", cpu: 1, memory_gib: 1, disk_gib: 3 },
      ],
    });
    await syncSandboxCosts(withRunner(r), NOW);
    expect(await rowOf(ORG_A, "sb-a1")).toMatchObject({ cpu: 2, memory_gib: 4, disk_gib: 8, live_state: "started" });
    expect(await rowOf(ORG_B, "sb-b1")).toMatchObject({ cpu: 1, memory_gib: 1, disk_gib: 3, live_state: null });
    expect(await rowOf(ORG_A, "sb-a3")).toMatchObject({ live_state: "gone" });
  });

  it("an incomplete fleet marks nothing gone; a runner that fails writes nothing", async () => {
    await box(ORG_A, "sb-a3", { state: "started" });
    await syncSandboxCosts(withRunner(fakeRunner({ fleet: [], complete: false })), NOW);
    expect(await rowOf(ORG_A, "sb-a3")).toMatchObject({ live_state: "started" });
    await syncSandboxCosts(withRunner(fakeRunner({ fail: true })), NOW);
    expect((await e.DB.prepare(`SELECT COUNT(*) AS n FROM sandbox_account_daily WHERE price_usd > 0`).first<{ n: number }>())!.n).toBe(0);
  });

  it("goes with the org: sandbox_usage_daily is in ORG_TABLES", () => {
    expect(ORG_TABLES).toContain("sandbox_usage_daily");
  });
});

async function seedBill() {
  await e.DB.prepare(`UPDATE org_sandboxes SET live_state = 'started' WHERE org_id = ? AND sandbox_id = 'sb-a1'`).bind(ORG_A).run();
  const r = fakeRunner({
    days: (asked) => asked.map((day) => day === TODAY
      ? { day, account: acct(1.0), sandboxes: [fig("sb-a1", 7200, 0.3), fig("sb-b1", 1800, 0.1)] }
      : day === YESTERDAY
        ? { day, account: acct(0.25), sandboxes: [fig("sb-a2", 600, 0.05)] }
        : { day, account: acct(0, 0), sandboxes: [] }),
    fleet: [{ id: "sb-a1", org: ORG_A, state: "started", cpu: 2, memory_gib: 4, disk_gib: 8 }],
  });
  await syncSandboxCosts(withRunner(r), NOW);
}

describe("Platform › Sandboxes", () => {
  it("never synced: no figures, no guesses", async () => {
    const c = await platformSandboxCosts(platformCtx(), 7, new Date(NOW));
    expect(c).toMatchObject({ synced_at: null, account_usd: null, other_usd: null, trov_usd: 0, running: [], orgs: [], top: [] });
    expect(c.series.every((d) => d.account_usd === null && d.trov_usd === 0)).toBe(true);
  });

  it("the bill, Trov's share, the rest of the account, what runs now, per org and the most expensive", async () => {
    await seedBill();
    const c = await platformSandboxCosts(platformCtx(), 7, new Date(NOW));
    expect(c.account_usd).toBeCloseTo(1.25, 9);
    expect(c.trov_usd).toBeCloseTo(0.45, 9);
    expect(c.other_usd).toBeCloseTo(0.8, 9);
    expect(c.trov_sandboxes).toBe(3);
    expect(c.series).toHaveLength(7);
    expect(c.series.at(-1)).toEqual({ day: TODAY, trov_usd: 0.4, account_usd: 1.0 });
    expect(c.running).toHaveLength(1);
    expect(c.running[0]).toMatchObject({ org_slug: "saplinglearn", id: "sb-a1", name: "api-tests", profile: "api", size: { cpu: 2, memory_gib: 4, disk_gib: 8 }, cost_usd: 0.3, run_s: 3600 });
    expect(c.running[0].usd_h).toBeCloseTo(hourlyUsd({ cpu: 2, memory_gib: 4, disk_gib: 8 })!, 9);
    expect(c.running_usd_h).toBeCloseTo(c.running[0].usd_h!, 9);
    const [a, b] = c.orgs;
    expect(a).toMatchObject({ slug: "saplinglearn", sandboxes: 2, running: 1, run_s: null }); // sb-a2's size was never seen
    expect(a.cost_usd).toBeCloseTo(0.35, 9);
    expect(b).toMatchObject({ slug: "acme", sandboxes: 1, running: 0, run_s: 1800, cost_usd: 0.1 });
    expect(c.top.map((t) => [t.id, t.deleted, t.run_s])).toEqual([["sb-a1", false, 3600], ["sb-b1", false, 1800], ["sb-a2", true, null]]);
  });

  it("GET /api/platform/sandbox-costs: a superadmin only, and the window is the usage page's", async () => {
    await seedBill();
    const ok = await call<PlatformSandboxCosts>("GET", "/api/platform/sandbox-costs?days=90", await cookieFor(SUPERADMIN));
    expect(ok.status).toBe(200);
    expect(ok.json.days).toBe(90);
    expect(ok.json.series).toHaveLength(90);
    expect((await call("GET", "/api/platform/sandbox-costs", await cookieFor(SUPERADMIN))).json).toMatchObject({ days: 30 });
    expect((await call("GET", "/api/platform/sandbox-costs", await cookieFor("meilin"))).status).toBe(404);
  });
});

describe("Monitor › Sandboxes: running time, never a price", () => {
  it("each sandbox's running time and this month's, null where a size is unknown", async () => {
    await seedBill();
    // The page lists a deleted sandbox only for a week after its delete, counted from the clock: pin it to the
    // day the bill is seeded for, or sb-a2 (deleted then) drops out once the real date moves on.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    let res: Response;
    try {
      res = await app.request(`/api/o/saplinglearn${SANDBOXES_ROUTE}`, { headers: { cookie: await cookieFor(FIXTURE_ADMIN) } }, withRunner(fakeRunner()));
    } finally {
      vi.useRealTimers();
    }
    expect(res.status).toBe(200);
    const page = (await res.json()) as SandboxesPage;
    expect(page.compute.synced_at).not.toBeNull();
    expect(page.compute.by_sandbox).toEqual({ "sb-a1": 3600, "sb-a2": null });
    expect(page.compute.month_sandboxes).toBe(2);
    expect(page.compute.month_run_s).toBeNull();
    // Another org's sandbox is not in it, and no dollar figure is anywhere in the answer.
    expect(JSON.stringify(page)).not.toContain("sb-b1");
    expect(JSON.stringify(page)).not.toMatch(/price|usd|cost/i);
  });

  it("a create notes the sandbox's size", async () => {
    const r = fakeRunner();
    await createSandbox(withRunner(r), systemCtx(ORG_A), {});
    expect(await rowOf(ORG_A, "sb-new")).toMatchObject({ cpu: 2, memory_gib: 4, disk_gib: 8, live_state: "started" });
  });
});
