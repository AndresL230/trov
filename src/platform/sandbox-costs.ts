// Platform › Sandboxes — what sandboxes cost (docs/architecture/sandboxes.md › Costs; 0091_sandbox_costs).
// `GET /api/platform/sandbox-costs?days=`, superadmin only, and the hourly sync's account-day reads and writes.
//
// Like ./usage.ts, a deliberate CROSS-ORG platform read (allowlisted whole in test/data-layer.static.test.ts): it
// returns figures and a sandbox's Trov name, creator and profile key — never a command, a file, an env value or an
// event. Every figure is D1 (what the hourly sync copied from Daytona); nothing here calls the runner (invariant 7).
import { type PlatformContext, all, batch, stmt } from "../data/platform-sql";
import { orgLogoSrc } from "@shared/orgs";
import {
  hourlyUsd, runSeconds,
  type PlatformSandboxCosts, type SandboxCostDay, type SandboxCostOrg, type SandboxCostRunning, type SandboxCostTop,
} from "@shared/sandbox-costs-core";

const DAY_MS = 86_400_000;
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const TOP = 10;

/** The account days already read since `since` (the sync's backfill skips them). */
export async function accountDaysRead(p: PlatformContext, since: string): Promise<Set<string>> {
  return new Set((await all<{ day: string }>(p, `SELECT day FROM sandbox_account_daily WHERE day >= ?`, since)).map((r) => r.day));
}

export interface AccountDay { day: string; sandboxes: number; cpu_s: number; ram_gib_s: number; disk_gib_s: number; price_usd: number }

export async function writeAccountDays(p: PlatformContext, days: readonly AccountDay[], syncedAt: string): Promise<void> {
  if (!days.length) return;
  await batch(p, days.map((d) => stmt(p,
    `INSERT INTO sandbox_account_daily (day, sandboxes, cpu_s, ram_gib_s, disk_gib_s, price_usd, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (day) DO UPDATE SET sandboxes = excluded.sandboxes, cpu_s = excluded.cpu_s, ram_gib_s = excluded.ram_gib_s,
       disk_gib_s = excluded.disk_gib_s, price_usd = excluded.price_usd, synced_at = excluded.synced_at`,
    d.day, Math.round(d.sandboxes), Math.round(d.cpu_s), Math.round(d.ram_gib_s), Math.round(d.disk_gib_s), d.price_usd, syncedAt)));
}

interface OrgRow { id: string; slug: string; name: string; logo_sha: string | null }
interface BoxRow {
  org_id: string; sandbox_id: string; cost: number; cpu_s: number;
  name: string | null; created_by: string | null; profile_key: string | null; deleted_at: string | null; cpu: number | null;
}
interface RunningRow {
  org_id: string; sandbox_id: string; name: string | null; created_by: string; profile_key: string | null; created_at: string;
  cpu: number | null; memory_gib: number | null; disk_gib: number | null; live_at: string | null; cost: number | null; cpu_s: number | null;
}

export async function platformSandboxCosts(p: PlatformContext, days: number, now = new Date()): Promise<PlatformSandboxCosts> {
  const until = dayOf(now.getTime());
  const since = dayOf(now.getTime() - (days - 1) * DAY_MS);
  const res = await batch<Record<string, unknown>>(p, [
    stmt(p, `SELECT id, slug, name, logo_sha FROM orgs`),
    stmt(p, `SELECT day, price_usd FROM sandbox_account_daily WHERE day >= ? AND day <= ?`, since, until),
    stmt(p, `SELECT MAX(synced_at) AS at FROM sandbox_account_daily`),
    stmt(p, `SELECT day, SUM(price_usd) AS usd FROM sandbox_usage_daily WHERE day >= ? AND day <= ? GROUP BY day`, since, until),
    // Each Trov sandbox billed in the window, with what Trov knows of it.
    stmt(p, `SELECT u.org_id, u.sandbox_id, SUM(u.price_usd) AS cost, SUM(u.cpu_s) AS cpu_s,
                    s.name, s.created_by, s.profile_key, s.deleted_at, s.cpu
               FROM sandbox_usage_daily u LEFT JOIN org_sandboxes s ON s.org_id = u.org_id AND s.sandbox_id = u.sandbox_id
              WHERE u.day >= ? AND u.day <= ? GROUP BY u.org_id, u.sandbox_id`, since, until),
    // Running now, as the last sync saw it, with what each has cost over its life.
    stmt(p, `SELECT s.org_id, s.sandbox_id, s.name, s.created_by, s.profile_key, s.created_at, s.cpu, s.memory_gib, s.disk_gib, s.live_at,
                    t.cost, t.cpu_s
               FROM org_sandboxes s
               LEFT JOIN (SELECT org_id, sandbox_id, SUM(price_usd) AS cost, SUM(cpu_s) AS cpu_s FROM sandbox_usage_daily GROUP BY org_id, sandbox_id) t
                 ON t.org_id = s.org_id AND t.sandbox_id = s.sandbox_id
              WHERE s.live_state = 'started' AND s.deleted_at IS NULL ORDER BY s.created_at`),
  ]);
  const rows = <T>(i: number): T[] => (res[i].results ?? []) as T[];
  const orgs = new Map(rows<OrgRow>(0).map((o) => [o.id, o]));
  const accountDays = new Map(rows<{ day: string; price_usd: number }>(1).map((r) => [r.day, Number(r.price_usd) || 0]));
  const syncedAt = (rows<{ at: string | null }>(2)[0]?.at) ?? null;
  const trovDays = new Map(rows<{ day: string; usd: number }>(3).map((r) => [r.day, Number(r.usd) || 0]));
  const boxes = rows<BoxRow>(4);
  const running = rows<RunningRow>(5);

  const series: SandboxCostDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = dayOf(now.getTime() - i * DAY_MS);
    series.push({ day, trov_usd: trovDays.get(day) ?? 0, account_usd: accountDays.has(day) ? accountDays.get(day)! : null });
  }
  const accountUsd = accountDays.size ? [...accountDays.values()].reduce((a, v) => a + v, 0) : null;
  const trovUsd = boxes.reduce((a, b) => a + (Number(b.cost) || 0), 0);

  const orgOf = (id: string) => orgs.get(id) ?? { id, slug: id, name: id, logo_sha: null };
  const runningViews: SandboxCostRunning[] = running.map((r) => {
    const o = orgOf(r.org_id);
    const size = typeof r.cpu === "number" && typeof r.memory_gib === "number" ? { cpu: r.cpu, memory_gib: r.memory_gib, disk_gib: r.disk_gib ?? 0 } : null;
    return {
      org_slug: o.slug, org_name: o.name, id: r.sandbox_id, name: r.name ?? r.sandbox_id, created_by: r.created_by,
      profile: r.profile_key, created_at: r.created_at, size, usd_h: hourlyUsd(size),
      cost_usd: Number(r.cost) || 0, run_s: r.cpu_s === null ? 0 : runSeconds(Number(r.cpu_s) || 0, r.cpu), seen_at: r.live_at,
    };
  });

  const perOrg = new Map<string, SandboxCostOrg>();
  const orgEntry = (orgId: string): SandboxCostOrg => {
    let e = perOrg.get(orgId);
    if (!e) {
      const o = orgOf(orgId);
      e = { slug: o.slug, name: o.name, logo_url: orgLogoSrc(o), cost_usd: 0, sandboxes: 0, run_s: 0, running: 0, running_usd_h: 0 };
      perOrg.set(orgId, e);
    }
    return e;
  };
  for (const b of boxes) {
    const e = orgEntry(b.org_id);
    e.cost_usd += Number(b.cost) || 0;
    e.sandboxes += 1;
    const t = runSeconds(Number(b.cpu_s) || 0, b.cpu);
    e.run_s = e.run_s === null || t === null ? null : e.run_s + t;
  }
  for (const r of running) {
    const e = orgEntry(r.org_id);
    e.running += 1;
    e.running_usd_h += runningViews.find((v) => v.id === r.sandbox_id)?.usd_h ?? 0;
  }

  const top: SandboxCostTop[] = [...boxes].sort((a, b) => (Number(b.cost) || 0) - (Number(a.cost) || 0)).slice(0, TOP).map((b) => {
    const o = orgOf(b.org_id);
    return {
      org_slug: o.slug, org_name: o.name, id: b.sandbox_id, name: b.name ?? b.sandbox_id, created_by: b.created_by ?? "—",
      profile: b.profile_key, deleted: b.deleted_at !== null, cost_usd: Number(b.cost) || 0, run_s: runSeconds(Number(b.cpu_s) || 0, b.cpu),
    };
  });

  return {
    days, since, until, synced_at: syncedAt,
    account_usd: accountUsd,
    trov_usd: trovUsd,
    trov_sandboxes: boxes.length,
    // Trov's share can't be more than the bill; a rounding hair over reads as none.
    other_usd: accountUsd === null ? null : Math.max(0, accountUsd - trovUsd),
    running: runningViews,
    running_usd_h: runningViews.reduce((a, r) => a + (r.usd_h ?? 0), 0),
    series,
    orgs: [...perOrg.values()].sort((a, b) => b.cost_usd - a.cost_usd || b.running - a.running),
    top,
  };
}
