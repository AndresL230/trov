// The tour (docs/architecture/web-ui.md › The tour): four stops in the person's own Sample workspace, telling one
// story from an agent's work to a person's decision, then one card that sends them to their own project. Pure: which
// stop is on screen, what it says, what it points at, where its card goes. tour-actions.ts is the controller; both are
// one lazy chunk (tour-lazy.ts).
//
// The card is NOT modal and nothing dims the page: stop 3 asks for a real press of Review's own Ratify button.

import type { MyOrg } from "@shared/orgs";
import type { AppState } from "./render";
import type { TourAnchorBox, TourState } from "./tour-lazy";
import { attr, esc } from "./ui";

// ── the stops ────────────────────────────────────────────────────────────────

/** The step after the four stops: the end card. */
export const TOUR_END = 4;

type Side = "right" | "below" | "left" | "above";
export interface TourStop {
  /** The act that opens the stop's screen (the ordinary navigation). */
  go: string;
  /** The screen's name, for "Back to …". */
  screen: string;
  /** Where the card is tried, in order, beside what the stop points at. */
  sides: readonly Side[];
}
export const TOUR_STOPS: readonly TourStop[] = [
  { go: "goHome", screen: "Home", sides: ["right", "below", "left", "above"] },
  { go: "goFeed", screen: "Feed", sides: ["right", "below", "left", "above"] },
  // Over the verdict's footer, near its buttons (which are at the pane's right edge).
  { go: "goReview", screen: "Review", sides: ["above", "below", "left", "right"] },
  { go: "goLibrary", screen: "Library", sides: ["below", "right", "left", "above"] },
];

type Where = Pick<AppState, "screen" | "reviewView">;
/** The stop whose screen this is, or -1. The Search screen belongs to the last stop, but only from it (`onStop`). */
export function stopOf(s: Where): number {
  if (s.screen === "review") return s.reviewView === "queue" ? 2 : -1;
  return ({ home: 0, feed: 1, library: 3 } as Record<string, number>)[s.screen] ?? -1;
}
/** Is the stop `step`'s own screen on show? The last stop's link to the decision opens Search: that is still the stop. */
export const onStop = (s: Where, step: number): boolean => stopOf(s) === step || (step === 3 && s.screen === "search");

// ── stop 3's decision ────────────────────────────────────────────────────────

type Queue = Pick<AppState, "draftAdrs" | "reviewLeaving">;
/** What Review holds now, folded into what the tour knows: the drafted decision it points at (the first one waiting)
 *  and, once that one has a verdict, which. A verdict whose write failed puts the draft back, and so does this. */
export function readDecision(t: Pick<TourState, "adr" | "verdict">, s: Queue): Pick<TourState, "adr" | "verdict"> {
  const { status, data } = s.draftAdrs;
  const id = (n: number): string => `adr:${n}`;
  if (!t.adr) {
    const first = data.find((a) => !s.reviewLeaving[id(a.id)]);
    return first ? { adr: { id: id(first.id), title: first.title }, verdict: null } : t;
  }
  const { adr } = t;
  const leaving = s.reviewLeaving[adr.id];
  if (leaving) return { adr, verdict: leaving.verdict === "rejected" ? "rejected" : "ratified" };
  if (data.some((a) => id(a.id) === adr.id)) return { adr, verdict: null };
  // Gone from the queue: the verdict it was seen to get, or one given somewhere else (another tab).
  return status === "ok" ? { adr, verdict: t.verdict ?? "decided" } : t;
}

// ── what a stop points at ────────────────────────────────────────────────────

/** Selectors inside the page, best first; the first one with a box is the anchor. Looked up again after every paint. */
export function tourAnchors(t: Pick<TourState, "step" | "adr" | "verdict">, screen: string, phone: boolean): string[] {
  switch (t.step) {
    case 0: return ['.hm-col[aria-label="For you"]', ".hm-statusrow"];
    case 1: return [".cnpy-feed-page .cnpy-stagger > .cnpy-card"];
    // The verdict's footer when the decision is open, else its card in the list (on a phone, the way to open it).
    case 2: return t.adr && !t.verdict ? [`.cnpy-rvp-foot[data-morph-key="rvf:${t.adr.id}"]`, `[data-rv-card="${t.adr.id}"]`] : [];
    case 3: return screen === "search" ? ["#cnpy-main .cnpy-stagger > .cnpy-surface"] : [phone ? ".cnpy-lib-card" : ".cnpy-lib-grid"];
    default: return [];
  }
}

// ── where the card goes ──────────────────────────────────────────────────────

interface Size { width: number; height: number }
/** Between the card and what it points at; between the card and the window's edge; and from a corner. */
const GAP = 14, EDGE = 8, CORNER = 24;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi));
const overlap = (a: TourAnchorBox, b: TourAnchorBox): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** The part of `a` inside `clip` (the page's scroll box), or null when too little of it shows to point at. */
export function visiblePart(a: TourAnchorBox, clip: TourAnchorBox): TourAnchorBox | null {
  const top = Math.max(a.top, clip.top), bottom = Math.min(a.bottom, clip.bottom);
  const left = Math.max(a.left, clip.left), right = Math.min(a.right, clip.right);
  if (right - left < 24 || bottom - top < Math.min(24, a.bottom - a.top)) return null;
  return bottom > top ? { top, bottom, left, right } : null;
}

/** Where the card goes, in CSS px from the window's top left, or null: docked at the bottom, where the stylesheet has it.
 *  Beside the anchor on the first side with room for the whole card (so it never covers it), else in the corner that
 *  covers least of it. On a phone it is always the bottom card, lifted over an anchor it would cover. */
export function placeTour(a: TourAnchorBox | null, card: Size, win: Size, phone: boolean, sides: readonly Side[]): { left: number; top: number } | null {
  if (!a) return null;
  if (phone) {
    if (a.bottom <= win.height - EDGE - card.height) return null;
    const top = a.top - GAP - card.height;
    return top >= EDGE ? { left: EDGE, top: Math.round(top) } : null;
  }
  const maxLeft = win.width - EDGE - card.width, maxTop = win.height - EDGE - card.height;
  for (const side of sides) {
    const at = side === "right" ? { left: a.right + GAP, top: clamp(a.top, EDGE, maxTop) }
      : side === "left" ? { left: a.left - GAP - card.width, top: clamp(a.top, EDGE, maxTop) }
      : side === "below" ? { left: clamp(a.left, EDGE, maxLeft), top: a.bottom + GAP }
      // Over a wide footer, at its right end: that is where its buttons are.
      : { left: clamp(a.right - card.width, EDGE, maxLeft), top: a.top - GAP - card.height };
    if (at.left >= EDGE && at.left <= maxLeft && at.top >= EDGE && at.top <= maxTop) return { left: Math.round(at.left), top: Math.round(at.top) };
  }
  const right = win.width - CORNER - card.width, bottom = win.height - CORNER - card.height;
  const corners = [{ left: right, top: bottom }, { left: CORNER, top: bottom }, { left: right, top: CORNER }];
  const cost = (c: { left: number; top: number }): number => overlap(a, { ...c, right: c.left + card.width, bottom: c.top + card.height });
  return corners.reduce((best, c) => (cost(c) < cost(best) ? c : best));
}

/** How far to scroll the page so `a` stands between `top` and `bottom`: 0 when it does; its top wins when it is taller. */
export function revealDelta(a: Pick<TourAnchorBox, "top" | "bottom">, top: number, bottom: number): number {
  if (a.top < top) return a.top - top;
  if (a.bottom > bottom) return Math.min(a.bottom - bottom, a.top - top);
  return 0;
}

// ── the words ────────────────────────────────────────────────────────────────

/** The person's own project: the organization they came from, else the first real one. Never a sample or an archived one. */
export function realOrg(orgs: readonly MyOrg[], from: string | null): MyOrg | null {
  const real = orgs.filter((o) => o.sample !== true && o.archived !== true);
  return real.find((o) => o.slug === from) ?? real[0] ?? null;
}

interface Btn { act: string; label: string }
export interface TourCard { title: string; body: string; primary: Btn; back?: Btn; link?: Btn }

const NEXT: Btn = { act: "tourNext", label: "Next" };
const BACK: Btn = { act: "tourBack", label: "Back" };

type CardState = Pick<AppState, "screen" | "reviewView" | "draftAdrs" | "me" | "myOrgs" | "narrow" | "reviewSel">;
/** What the card says now. */
export function tourCard(t: TourState, s: CardState): TourCard {
  if (t.step >= TOUR_END) return endCard(t, s);
  if (!onStop(s, t.step)) {
    return { title: "The tour is waiting", body: "Look around as long as you like. It picks up where you left it.", primary: { act: "tourResume", label: `Back to ${TOUR_STOPS[t.step].screen}` } };
  }
  switch (t.step) {
    case 0: return {
      title: "Start with what needs you",
      body: `Home lists what is waiting on you today.${t.adr && !t.verdict ? " Here, that includes a decision an agent drafted." : ""}`,
      primary: NEXT,
    };
    case 1: return {
      title: "See what an agent did",
      body: "Ask an agent to record its session, and what it did shows up here. This is the newest entry.",
      primary: NEXT, back: BACK,
    };
    case 2: return { ...decisionCard(t, s), primary: NEXT, back: BACK };
    default: return {
      title: s.screen === "search" ? "The decision, settled" : "What agents read first",
      body: s.screen === "search"
        ? "An agent that searches gets this same record, marked as live. That is how the next session knows."
        : "Settled pages live here, for agents to read before they start. A decision has no page of its own: search finds it.",
      primary: NEXT, back: BACK,
      ...(t.verdict === "ratified" && t.adr && s.screen !== "search" ? { link: { act: "tourFind", label: "Find the one you ratified" } } : {}),
    };
  }
}

function decisionCard(t: TourState, s: Pick<AppState, "draftAdrs" | "narrow" | "reviewSel">): { title: string; body: string } {
  if (t.verdict === "ratified") return { title: "You settled it", body: "Agents that look it up now see a decision a person made. Until you pressed, it was only a draft." };
  if (t.verdict === "rejected") return { title: "You turned it down", body: "The draft is set aside, and no agent will take it as settled. That is always your call." };
  if (t.adr && !t.verdict) {
    // Up to 900px Review is one pane: the list, until an item is opened.
    const read = s.narrow && s.reviewSel !== t.adr.id ? "Open it" : "Read it";
    return { title: "Settle a decision", body: `An agent drafted this decision, but only a person can settle it. ${read} and press Ratify: this is the sample, so it is safe.` };
  }
  return {
    title: "Where you decide",
    body: `What an agent drafts waits here until a person decides.${s.draftAdrs.status === "ok" ? " The sample's decision is already settled, so there is nothing to press." : ""}`,
  };
}

function endCard(t: TourState, s: Pick<AppState, "me" | "myOrgs">): TourCard {
  const title = "Now do this with your own project";
  const stay: Btn = { act: "tourEnd", label: "Stay in the sample" };
  const org = realOrg(s.me?.orgs ?? [], t.from);
  if (org && org.slug === t.from && t.agent === false) {
    return { title, body: `${org.name} has no agent connected yet. Connect one, and its work takes the path you just saw.`, primary: { act: "tourGo", label: "Connect your agent" }, link: stay };
  }
  if (org) return { title, body: `In ${org.name}, your own agent's work takes the path you just saw.`, primary: { act: "tourGo", label: `Go to ${org.name}` }, link: stay };
  if (s.myOrgs.data?.can_create) {
    return { title, body: "Create an organization and connect your coding agent. Its work takes the path you just saw.", primary: { act: "tourCreate", label: "Create an organization" }, link: stay };
  }
  return { title: "That is the whole loop", body: "An agent records, a person decides, and the next agent reads it.", primary: { act: "tourEnd", label: "Done" } };
}

// ── the view ─────────────────────────────────────────────────────────────────

/** What makes the card another card (it is replaced, and enters again) rather than the same one saying something new. */
const cardKey = (t: TourState, s: CardState): string => (t.step < TOUR_END && !onStop(s, t.step) ? "away" : String(t.step));

/** The tour, at the app root; "" while it is not running, or over a page with no app around it (the site, the setup). */
export function tourView(s: AppState): string {
  const t = s.tour;
  if (!t || s.view !== "app" || s.orgSlug !== t.org || s.screen === "site" || s.screen === "welcome") return "";
  const c = tourCard(t, s);
  const btn = (b: Btn, cls: string, style: string): string => `<button type="button" data-act="${b.act}" class="${cls} cnpy-tour-btn" style="border-radius:8px;${style}">${esc(b.label)}</button>`;
  const end = t.step >= TOUR_END;
  const link = c.link ? `<button type="button" data-act="${c.link.act}" class="cnpy-mutelink cnpy-tour-link">${esc(c.link.label)}</button>` : "";
  return `<div data-overlay="tour" class="cnpy-tour-layer">
    <div data-tour-ring data-keep class="cnpy-tour-ring" aria-hidden="true" style="border-radius:11px"></div>
    <section role="dialog" aria-labelledby="tour-t" aria-describedby="tour-b" data-tour-card data-tour-step="${attr(cardKey(t, s))}" data-morph-key="tour:${attr(cardKey(t, s))}" class="cnpy-tour" style="border-radius:11px">
      <h2 id="tour-t" class="cnpy-tour-t">${esc(c.title)}</h2>
      <p id="tour-b" class="cnpy-tour-b">${esc(c.body)}</p>
      ${c.link && !end ? link : ""}
      <div class="cnpy-tour-foot">
        ${end ? `<span class="cnpy-tour-n">${link}</span>` : `<span class="cnpy-tour-n">${t.step + 1} of ${TOUR_END}</span>`}
        ${c.back ? btn(c.back, "cnpy-outlinebtn", "border:1px solid var(--border-strong);color:var(--fg-70)") : ""}
        ${btn(c.primary, "cnpy-accentbtn", "background:var(--accent);color:var(--accent-fg);border:1px solid var(--accent);font-weight:600")}
      </div>
      <button type="button" data-act="tourEnd" class="cnpy-iconbtn cnpy-tour-x" aria-label="End the tour" style="border-radius:8px"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg></button>
    </section>
  </div>`;
}
