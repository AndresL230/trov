// Home's Getting started list (`GET /getting-started`, src/tools/getting-started.ts): the steps that make Trov useful to
// one person in one organization, each DERIVED from what Trov already knows. Zod-free: the SPA imports it as values.

/** In the order they are shown and best done. */
export const GETTING_STARTED_KEYS = ["repo", "history", "agent", "session", "review", "team"] as const;
export type GettingStartedKey = (typeof GETTING_STARTED_KEYS)[number];

export interface GettingStartedStep {
  key: GettingStartedKey;
  done: boolean;
  /** Offered, but the list is finished without it. */
  optional: boolean;
}

export interface GettingStartedDTO {
  /** The organization is a Sample workspace: it has no steps of its own. */
  sample: boolean;
  /** This person closed the list here. The steps are still answered, so it can be opened again. */
  dismissed: boolean;
  /** The steps THIS person can do here: `repo`, `history` and `team` are an owner's or admin's. */
  steps: GettingStartedStep[];
  /** They have a live connection that can work here — it may not have made a call yet (`agent` is the first call). */
  agentConnected: boolean;
}

export interface GettingStartedProgress { done: number; total: number; complete: boolean; next: GettingStartedKey | null }

/** How far along: only the steps that are not optional count. `next` is the first of those still to do. */
export function gettingStartedProgress(d: Pick<GettingStartedDTO, "steps">): GettingStartedProgress {
  const need = d.steps.filter((s) => !s.optional);
  const done = need.filter((s) => s.done).length;
  return { done, total: need.length, complete: done === need.length, next: need.find((s) => !s.done)?.key ?? null };
}

/** Does Home show it: a real organization, not closed, and something required still to do. */
export const gettingStartedShows = (d: GettingStartedDTO | null | undefined): boolean =>
  !!d && !d.sample && !d.dismissed && d.steps.length > 0 && !gettingStartedProgress(d).complete;

/** What to say to a coding agent the first time, and at the end of a session. */
export const FIRST_CALL_PROMPT = "Check my Trov connection: tell me which organization I'm in, and what's on my plate.";
export const RECORD_PROMPT = "Record this session in Trov.";
