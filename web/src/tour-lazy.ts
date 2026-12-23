// The tour's eager part (web-ui.md › The tour): its state, the note that carries a start across a page load, and the
// chunk that holds the rest (tour.ts, tour-actions.ts), loaded the first time someone takes it.
import type * as TourChunk from "./tour-actions";
import type { AppState } from "./render";
import { lazyChunk } from "./lazy-chunk";

export interface TourAnchorBox { top: number; left: number; right: number; bottom: number }

/** The tour while it runs (`AppState.tour`; null otherwise). Never stored: a reload ends it. */
export interface TourState {
  /** The Sample workspace it runs in. Another organization on screen ends it. */
  org: string;
  /** 0 to 3 are the stops; 4 is the end card. */
  step: number;
  /** The drafted decision stop 3 points at, once Review's queue has shown one, and what became of it ("decided": it
   *  left the queue without this page seeing how). */
  adr: { id: string; title: string } | null;
  verdict: "ratified" | "rejected" | "decided" | null;
  /** The organization it was started from, and whether an agent is connected there (null: not known). */
  from: string | null;
  agent: boolean | null;
}

export const tourChunk = lazyChunk<typeof TourChunk>(() => import("./tour-actions"));
export const tourOverlay = (s: AppState): string => (s.tour ? tourChunk.get()?.tourView(s) ?? "" : "");

/** A start on its way to the sample's own page load: written just before it, read once on arrival. */
export const TOUR_NOTE_KEY = "trov.tour";
export interface TourNote { org: string; from: string | null; agent: boolean | null; at: number }
/** A start older than this was abandoned (the page never opened, or somebody came back later): not replayed. */
export const TOUR_NOTE_MS = 60_000;

/** The note in storage, if it is for this organization and fresh; anything else is null. */
export function parseTourNote(raw: string | null, slug: string, now: number): TourNote | null {
  if (!raw) return null;
  try {
    const n = JSON.parse(raw) as Partial<TourNote> | null;
    if (!n || n.org !== slug || typeof n.at !== "number" || now < n.at || now - n.at > TOUR_NOTE_MS) return null;
    return { org: slug, at: n.at, from: typeof n.from === "string" ? n.from : null, agent: typeof n.agent === "boolean" ? n.agent : null };
  } catch { return null; }
}
