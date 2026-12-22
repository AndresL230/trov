// Resource holds (0095_resource_holds) — the DTOs the Worker returns and the SPA renders, plus the fixed numbers.
// Types and constants only, zod-free: the browser bundle may import this module. The validators and every rule
// live server-side, in src/tools/holds.ts. Spec: docs/superpowers/specs/2026-12-15-resource-holds.md.

/** Whose a resource is: the person's own machine things, or something the organization shares. */
export type HoldScope = "personal" | "shared";
export const HOLD_SCOPES: readonly HoldScope[] = ["personal", "shared"];

/** `held` and `waiting` are live while their `expires_at` is ahead; every other state is an end. */
export type HoldState = "held" | "waiting" | "released" | "expired" | "notified" | "dropped";

/** Limits. The per-person hourly allowance is `LIMITS.hold`. */
export const HOLD_RESOURCE_MAX = 120;
export const HOLD_NOTE_MAX = 280;
/** A person's live holds, and their live waits, in one organization. */
export const HOLD_LIVE_MAX = 10;
export const HOLD_WAIT_MAX = 10;
/** How many holds a resource takes at once: 1 unless a person raised it, never past the max. */
export const HOLD_CAPACITY_DEFAULT = 1;
export const HOLD_CAPACITY_MAX = 8;
/** A lease, in minutes: what a hold gets when none is asked for, and the bounds of what may be asked. */
export const HOLD_LEASE_DEFAULT_MIN = 10;
export const HOLD_LEASE_MIN_MIN = 1;
export const HOLD_LEASE_MAX_MIN = 60;
/** How long a wait lasts before it is dropped unanswered. */
export const HOLD_WAIT_TTL_MS = 60 * 60 * 1000;
/** A lease that ran out is told to its session only this long after; past it the news is stale. */
export const HOLD_TOLD_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Ended rows are deleted this long after they ended (the cron's `pruneEndedHolds`). */
export const HOLD_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** A resource's key: lowercase letters, digits and `. _ : / @ -`, starting with a letter or a digit. */
export const HOLD_RESOURCE_RE = /^[a-z0-9][a-z0-9._:/@-]*$/;

/** SQL: hold row `a` is a LIVE hold at `now` (a bound ISO time). The ONE predicate every reader and writer uses,
 *  so a lease that ran out frees its resource before the cron flips the row. */
export const holdLiveSql = (a: string, now: string) => `(${a}.state = 'held' AND ${a}.expires_at > ${now})`;
/** SQL: hold row `a` is a LIVE wait at `now`. */
export const waitLiveSql = (a: string, now: string) => `(${a}.state = 'waiting' AND ${a}.expires_at > ${now})`;

/** One hold or wait, as its reader may see it. `session` is the row's agent session ONLY when the row is the
 *  reader's own (`mine`); another person's session id never leaves the Worker. */
export interface HoldView {
  id: string;
  scope: HoldScope;
  resource: string;
  state: "held" | "waiting";
  holder: string;
  mine: boolean;
  session: string | null;
  note: string;
  repo: string | null;
  since: string;
  expires_at: string;
}

/** A resource with what is live on it. */
export interface HoldResourceView {
  scope: HoldScope;
  resource: string;
  capacity: number;
  holds: HoldView[];
  /** Sessions waiting for it — a count; a wait is listed only to its own person (`mine_waiting`). */
  waiting: number;
  mine_waiting: HoldView[];
}

/** `GET /holds`: the reader's own machine resources, the organization's shared ones, and the switch. */
export interface HoldsBoard {
  personal: HoldResourceView[];
  shared: HoldResourceView[];
  /** `orgs.agent_holds`: an agent may take a hold by itself. */
  agents: boolean;
}

/** What `hold_resource` answers. */
export type HoldAnswer =
  | { held: true; renewed: boolean; hold: HoldView; capacity: number }
  | {
    held: false; scope: HoldScope; resource: string; capacity: number;
    /** Who holds it now. */
    holders: HoldView[];
    /** The earliest moment a lease on it ends by itself. */
    free_at: string | null;
    /** A wait was left: `link_inbox` tells this session when the resource has room. */
    waiting: boolean;
  };

/** A notice `link_inbox` hands a session about its own holds. */
export interface HoldNotice {
  kind: "free" | "ran_out";
  scope: HoldScope;
  resource: string;
  /** `ran_out`: when the lease ended. `free`: when the notice was read. */
  at: string;
}

/** How a resource reads in a sentence: `mbp/heavy-job` (yours) or `staging-db` (shared). */
export function holdResourceLabel(scope: HoldScope, resource: string): string {
  return scope === "shared" ? `\`${resource}\` (shared)` : `\`${resource}\``;
}
