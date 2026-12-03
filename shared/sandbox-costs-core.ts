// What sandboxes cost (docs/architecture/sandboxes.md › Costs; 0091_sandbox_costs). Zod-free: the SPA imports it.
//
// The dollar figures are what DAYTONA BILLED Trov's account, copied hourly by src/sandboxes/costs.ts — never an
// estimate — except a running sandbox's cost PER HOUR, which is its size at Daytona's list rates (`hourlyUsd`),
// and is always labelled as such. Dollars are for the platform's superadmins (Platform › Sandboxes); an
// organization sees its sandboxes' running time only (Monitor › Sandboxes), never a price.

/** Daytona's published list rates, US dollars per hour (daytona.io/pricing, checked 2026-12-03). Used ONLY for a
 *  running sandbox's cost per hour; every total is Daytona's own billed price. */
export const DAYTONA_RATES = { vcpu_hour: 0.0504, ram_gib_hour: 0.0162, disk_gib_hour: 0.000108 } as const;

export interface SandboxSizeFigures { cpu: number; memory_gib: number; disk_gib: number }

/** A sandbox of this size, running for an hour, at the list rates. Null when the size is unknown. */
export function hourlyUsd(s: Partial<SandboxSizeFigures> | null | undefined): number | null {
  if (!s || typeof s.cpu !== "number" || typeof s.memory_gib !== "number") return null;
  return s.cpu * DAYTONA_RATES.vcpu_hour + s.memory_gib * DAYTONA_RATES.ram_gib_hour + (s.disk_gib ?? 0) * DAYTONA_RATES.disk_gib_hour;
}

/** Running seconds from billed CPU-seconds: a sandbox's size is fixed for its life, so CPU-seconds ÷ CPUs is the
 *  time it ran. Null when the size is unknown (a sandbox Trov never saw the size of) — never a guess. */
export function runSeconds(cpuSeconds: number, cpu: number | null | undefined): number | null {
  if (typeof cpu !== "number" || !(cpu > 0)) return null;
  return Math.round(cpuSeconds / cpu);
}

export const SANDBOX_COSTS_ROUTE = "/sandbox-costs";
export const SANDBOX_COST_WINDOWS = [7, 30, 90] as const;
export type SandboxCostWindow = (typeof SANDBOX_COST_WINDOWS)[number];
/** How far back the hourly sync fills in days it has never read (`sandbox_account_daily`). */
export const SANDBOX_COST_BACKFILL_DAYS = 90;

/** One day of the platform's sandbox bill. `account_usd` null = that day was never read from Daytona. */
export interface SandboxCostDay { day: string; trov_usd: number; account_usd: number | null }

export interface SandboxCostOrg {
  slug: string; name: string; logo_url: string | null;
  cost_usd: number;
  /** Sandboxes billed in the window. */
  sandboxes: number;
  /** Their running time, seconds; null when a billed sandbox's size is unknown (its time can't be told). */
  run_s: number | null;
  /** Running now (as of the last sync) and their cost per hour at list rates. */
  running: number;
  running_usd_h: number;
}

export interface SandboxCostRunning {
  org_slug: string; org_name: string;
  id: string; name: string; created_by: string; profile: string | null; created_at: string;
  size: SandboxSizeFigures | null;
  usd_h: number | null;
  /** Its billed cost over its whole life, as of the last sync. */
  cost_usd: number;
  run_s: number | null;
  seen_at: string | null;
}

export interface SandboxCostTop {
  org_slug: string; org_name: string;
  id: string; name: string; created_by: string; profile: string | null;
  deleted: boolean;
  cost_usd: number;
  run_s: number | null;
}

/** GET /api/platform/sandbox-costs?days= (superadmin). */
export interface PlatformSandboxCosts {
  days: number; since: string; until: string;
  /** When the hourly sync last read Daytona; null = never (no figures yet). */
  synced_at: string | null;
  /** The whole Daytona account in the window; null when no day of it was read. */
  account_usd: number | null;
  /** Trov's sandboxes in the window. */
  trov_usd: number;
  trov_sandboxes: number;
  /** account − Trov: sandboxes on the same Daytona account that Trov did not create. Null with `account_usd`. */
  other_usd: number | null;
  running: SandboxCostRunning[];
  running_usd_h: number;
  series: SandboxCostDay[];
  orgs: SandboxCostOrg[];
  top: SandboxCostTop[];
}

/** One org's running time, for Monitor › Sandboxes (no price). */
export interface SandboxComputeView {
  /** When the hourly sync last read Daytona; null = never. */
  synced_at: string | null;
  /** This calendar month (UTC): running time of every sandbox, and how many ran. `run_s` null = some size unknown. */
  month_run_s: number | null;
  month_sandboxes: number;
  /** Each listed sandbox's running time over its life. Absent = never billed; null = size unknown. */
  by_sandbox: Record<string, number | null>;
}

/** 0.0004 → "<$0.01"; 0.083 → "$0.08"; 12.3 → "$12.30"; 1234.5 → "$1,235". */
export function formatUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n === 0) return "$0.00";
  if (n > 0 && n < 0.01) return "<$0.01";
  if (n >= 1000) return `$${Math.round(n).toLocaleString("en-US")}`;
  return `$${n.toFixed(2)}`;
}

/** A cost per hour: 0.0666 → "$0.067/h" (three places: an hour of a small sandbox is under a dime). */
export function formatUsdHour(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}/h`;
}

/** Seconds as running time: 0 → "0m", 59 → "<1m", 3720 → "1h 2m", 90000 → "25h". Null → "—". */
export function formatRunTime(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return "—";
  if (s <= 0) return "0m";
  if (s < 60) return "<1m";
  const m = Math.round(s / 60);
  const h = Math.floor(m / 60);
  if (h === 0) return `${m}m`;
  if (h >= 24) return `${h}h`;
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}
