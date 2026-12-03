// The hourly sandbox cost sync (docs/architecture/sandboxes.md › Costs; 0091_sandbox_costs). From the DAILY trigger's
// hourly housekeeping in src/index.ts — never on a render path (invariant 7): screens read what this wrote.
//
//   1. Ask the runner's ACCOUNT-WIDE `usage` op what Daytona billed for today, yesterday and up to eight older days
//      never read (filling back SANDBOX_COST_BACKFILL_DAYS), and write each day's account total
//      (`sandbox_account_daily`).
//   2. Each billed sandbox Trov has a row for goes into its org's `sandbox_usage_daily`, written as that org's
//      system tenant. A sandbox Trov has no row for is someone else's on the same account: only in the total.
//   3. Ask the `fleet` op which Trov sandboxes exist now, and note each one's size and state on its row
//      (`org_sandboxes.cpu` / `memory_gib` / `disk_gib` / `live_state` / `live_at`) — only where the runner's org
//      label and Trov's row agree. A row last seen running that a complete fleet no longer lists is `gone`.
//
// A runner that cannot answer leaves everything as it was: the next hour tries again.
import type { Env } from "../env";
import { platform, systemTenant, type PlatformContext } from "../data/context";
import { batch, nowIso, run, stmt, type Stmt } from "../data/sql";
import { sizeStmt } from "../tools/sandboxes";
import { listSeenRunning, sandboxOwners } from "../platform/jobs";
import { accountDaysRead, writeAccountDays } from "../platform/sandbox-costs";
import { SANDBOX_COST_BACKFILL_DAYS } from "@shared/sandbox-costs-core";

const DAY_MS = 86_400_000;
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** Older days read per run, beside today and yesterday (the runner's op takes at most 10). */
const BACKFILL_PER_RUN = 8;

interface Figures { cpu_s: number; ram_gib_s: number; disk_gib_s: number; price_usd: number }
export interface UsageDayAnswer { day: string; account: Figures & { sandboxes: number }; sandboxes: (Figures & { id: string })[] }
export interface FleetEntry { id: string; org: string; state: string | null; cpu: number | null; memory_gib: number | null; disk_gib: number | null }

/** An account-wide op on the runner (`org: "*"`, actor `system`). Null when the runner can't answer. */
async function accountOp<T>(runner: Fetcher, op: string, args: Record<string, unknown> = {}): Promise<T | null> {
  try {
    const res = await runner.fetch("https://trov-sandbox/op", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: "*", actor: "system", op, args }),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; error?: string } | null;
    if (res.ok && body?.ok) return body.result as T;
    console.error("sandbox costs", op, res.status, typeof body?.error === "string" ? body.error.slice(0, 200) : "");
    return null;
  } catch (e) {
    console.error("sandbox costs", op, e instanceof Error ? e.name : "error");
    return null;
  }
}

/** Which days to read this run: today, yesterday (a day is final only once it is over), then the newest days in the
 *  backfill window that were never read. */
export function daysToRead(nowMs: number, known: ReadonlySet<string>): string[] {
  const days = [dayOf(nowMs), dayOf(nowMs - DAY_MS)];
  for (let i = 2; i < SANDBOX_COST_BACKFILL_DAYS && days.length < 2 + BACKFILL_PER_RUN; i++) {
    const d = dayOf(nowMs - i * DAY_MS);
    if (!known.has(d)) days.push(d);
  }
  return days;
}

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

export interface CostSyncResult { days: string[]; trov_rows: number; fleet: number | null }

export async function syncSandboxCosts(env: Env, nowMs = Date.now()): Promise<CostSyncResult | null> {
  if (!env.SANDBOX) return null;
  const p = platform(env, "system");
  const syncedAt = nowIso();

  // 1. the bill
  const known = await accountDaysRead(p, dayOf(nowMs - SANDBOX_COST_BACKFILL_DAYS * DAY_MS));
  const want = daysToRead(nowMs, known);
  const usage = await accountOp<{ days: UsageDayAnswer[] }>(env.SANDBOX, "usage", { days: want });
  let trovRows = 0;
  if (usage) {
    const days = usage.days.filter((d) => d && typeof d.day === "string" && want.includes(d.day));
    await writeAccountDays(p, days.map((d) => ({ day: d.day, sandboxes: n(d.account?.sandboxes), cpu_s: n(d.account?.cpu_s), ram_gib_s: n(d.account?.ram_gib_s), disk_gib_s: n(d.account?.disk_gib_s), price_usd: n(d.account?.price_usd) })), syncedAt);
    // 2. Trov's share, per org
    const owners = new Map((await sandboxOwners(p, days.flatMap((d) => (d.sandboxes ?? []).map((s) => s.id)))).map((o) => [o.sandbox_id, o.org_id]));
    const perOrg = new Map<string, { id: string; day: string; f: Figures }[]>();
    for (const d of days) {
      for (const s of d.sandboxes ?? []) {
        const org = owners.get(s.id);
        if (!org) continue;
        (perOrg.get(org) ?? perOrg.set(org, []).get(org)!).push({ id: s.id, day: d.day, f: s });
      }
    }
    for (const [orgId, rows] of perOrg) {
      const ctx = systemTenant(p, orgId, "system");
      const stmts: Stmt[] = rows.map((r) => stmt(ctx,
        `INSERT INTO sandbox_usage_daily (org_id, sandbox_id, day, cpu_s, ram_gib_s, disk_gib_s, price_usd, synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (org_id, sandbox_id, day) DO UPDATE SET cpu_s = excluded.cpu_s, ram_gib_s = excluded.ram_gib_s,
           disk_gib_s = excluded.disk_gib_s, price_usd = excluded.price_usd, synced_at = excluded.synced_at`,
        ctx.orgId, r.id, r.day, Math.round(n(r.f.cpu_s)), Math.round(n(r.f.ram_gib_s)), Math.round(n(r.f.disk_gib_s)), n(r.f.price_usd), syncedAt));
      await batch(ctx, stmts);
      trovRows += rows.length;
    }
  }

  // 3. what runs now, and each one's size
  const fleet = await accountOp<{ sandboxes: FleetEntry[]; complete: boolean }>(env.SANDBOX, "fleet");
  if (fleet) await noteFleet(p, fleet.sandboxes ?? [], fleet.complete === true, syncedAt);
  return { days: want, trov_rows: trovRows, fleet: fleet ? (fleet.sandboxes ?? []).length : null };
}

async function noteFleet(p: PlatformContext, fleet: FleetEntry[], complete: boolean, at: string): Promise<void> {
  const owners = new Map((await sandboxOwners(p, fleet.map((f) => f.id))).map((o) => [o.sandbox_id, o.org_id]));
  const perOrg = new Map<string, FleetEntry[]>();
  for (const f of fleet) {
    // Both must agree: Trov's row says whose it is, and the runner's label says the same.
    if (owners.get(f.id) !== f.org) continue;
    (perOrg.get(f.org) ?? perOrg.set(f.org, []).get(f.org)!).push(f);
  }
  if (complete) {
    const listed = new Set(fleet.map((f) => f.id));
    for (const r of await listSeenRunning(p)) {
      if (!listed.has(r.sandbox_id)) await run(systemTenant(p, r.org_id, "system"),
        `UPDATE org_sandboxes SET live_state = 'gone', live_at = ? WHERE org_id = ? AND sandbox_id = ?`, at, r.org_id, r.sandbox_id);
    }
  }
  for (const [orgId, rows] of perOrg) {
    const ctx = systemTenant(p, orgId, "system");
    await batch(ctx, rows.map((f) => sizeStmt(ctx, f.id, f, f.state, at)));
  }
}
