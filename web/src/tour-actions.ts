// The tour's controller (tour.ts holds the stops, the words and the placement; web-ui.md › The tour).
//
// It starts ONLY from an act (`tourStart`), never by itself, and works from anywhere signed in: already in the person's
// own Sample workspace it starts there; otherwise that workspace is opened (made first when they have none) and the
// start travels with it, as a note read once on arrival. It writes nothing to the server: the ratify at stop 3 is
// Review's own button, and the tour only notices.

import type { MyOrg } from "@shared/orgs";
import type { AppState } from "./render";
import { orgHref } from "./org-context";
import { TOUR_NOTE_KEY, parseTourNote, type TourNote } from "./tour-lazy";
import { TOUR_END, TOUR_STOPS, onStop, placeTour, readDecision, realOrg, revealDelta, stopOf, tourAnchors, visiblePart } from "./tour";
import { rectOf, viewportOf } from "./zoom";

export { tourView } from "./tour";

export interface TourHost {
  state: AppState;
  mount: HTMLElement;
  rerender(): void;
  flash(msg: string, ms?: number): void;
  /** Any other act: a stop is opened by the ordinary navigation, the create dialog by its own act. */
  dispatch(act: string, arg?: string | null): void;
  /** The Search screen for these words. */
  search(q: string): void;
  /** Read `GET /api/orgs` (whether they can create an organization, for the end card). */
  loadOrgs(): void;
  /** Open an organization: in place from the picker, else a page load. */
  enter(org: MyOrg): void;
  /** Make the person's Sample workspace (or find it) and open it; `before` runs once it exists. */
  makeSample(before: (org: MyOrg) => void): void;
  go(url: string): void;
}

/** Their own Sample workspace, if this page knows of one. */
export const ownSample = (orgs: readonly MyOrg[]): MyOrg | null => orgs.find((o) => o.sample === true && o.role === "owner") ?? null;

/** Whether an agent is connected in the organization on screen, from Home's Getting started read; null when unread. */
export function agentKnown(s: Pick<AppState, "home">): boolean | null {
  const d = s.home.started.data;
  if (!d || d.sample) return null;
  return d.agentConnected || d.steps.some((x) => x.key === "agent" && x.done);
}

/** How long after a stop opens its place is checked on every frame: the page's entrance moves what it points at. */
const SETTLE_MS = 900;

export function createTour(h: TourHost) {
  const { state, mount } = h;
  /** A start that has not arrived yet, for a browser that keeps nothing (an in-place entry needs no storage). */
  let pending: TourNote | null = null;
  /** The card is to take focus / its anchor is to be scrolled into view, at the next paint that can. */
  let focusDue = false, revealDue = false;
  let settleUntil = 0, frame = 0;
  /** Search is showing decisions only because the tour asked it to: put back once Search is left. */
  let narrowed = false;

  // ── starting ──────────────────────────────────────────────────────────────
  function start(): void {
    const here = state.view === "app" ? state.orgSlug : null;
    const orgs = state.me?.orgs ?? [];
    const sample = ownSample(orgs);
    if (sample && sample.slug === here) { run({ org: sample.slug, from: null, agent: null, at: Date.now() }); return; }
    if (sample?.archived) { h.flash("Your Sample workspace is archived. Restore it in its Org settings to take the tour.", 7000); return; }
    const leave = (org: MyOrg): void => {
      pending = { org: org.slug, from: orgs.find((o) => o.slug === here)?.slug ?? null, agent: here ? agentKnown(state) : null, at: Date.now() };
      try { sessionStorage.setItem(TOUR_NOTE_KEY, JSON.stringify(pending)); } catch { /* an in-place entry still has `pending` */ }
    };
    if (sample) { leave(sample); h.enter(sample); return; }
    if (state.view === "app") h.flash("Making your Sample workspace…");
    h.makeSample(leave);
  }

  /** An organization was entered: start here if a start was on its way to it. Read once, whatever it says. */
  function arrive(slug: string): void {
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(TOUR_NOTE_KEY); sessionStorage.removeItem(TOUR_NOTE_KEY); } catch { /* no storage */ }
    const note = parseTourNote(raw, slug, Date.now()) ?? (pending?.org === slug ? pending : null);
    pending = null;
    if (note) run(note);
  }

  function run(n: TourNote): void {
    state.tour = { org: n.org, step: 0, adr: null, verdict: null, from: n.from, agent: n.agent };
    if (state.myOrgs.data === null) h.loadOrgs();
    open(0);
  }

  // ── moving ────────────────────────────────────────────────────────────────
  function entered(focus: boolean): void {
    if (focus) focusDue = true;
    revealDue = true;
    settleUntil = Date.now() + SETTLE_MS;
  }
  /** Go to a stop (its screen, through its own act), or to the end card, which stays on the page it follows. */
  function open(step: number): void {
    const t = state.tour;
    if (!t) return;
    t.step = step;
    entered(true);
    if (step >= TOUR_END) { h.rerender(); return; }
    // The sample's decision must be in the list the stop points at, whatever filter was left on.
    if (step === 2) state.reviewFilter = "all";
    if (onStop(state, step) && state.screen !== "search") { h.rerender(); return; }
    // From the top of the stop's screen, not from however far down the last one was read.
    mount.querySelector("#cnpy-main")?.scrollTo(0, 0);
    h.dispatch(TOUR_STOPS[step].go);
  }

  /** Over: from its own buttons, the close button or Escape. Focus goes to Help, where it can be taken again. */
  function end(): void {
    if (!state.tour) return;
    state.tour = null;
    h.rerender();
    for (const sel of ["[data-help-trigger]", ".cnpy-menubtn", "#cnpy-main"]) {
      const el = mount.querySelector<HTMLElement>(sel);
      if (el && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]") && onScreen(el)) { el.focus(); return; }
    }
  }
  /** (The phone drawer's rail is there, slid out of the window.) */
  const onScreen = (el: Element): boolean => { const r = rectOf(el); return r.right > 0 && r.left < viewportOf().width; };

  /** Every `tour…` act. */
  function act(name: string): void {
    if (name === "tourStart") { start(); return; }
    const t = state.tour;
    if (!t) return;
    switch (name) {
      case "tourNext": open(Math.min(t.step + 1, TOUR_END)); return;
      case "tourBack": open(Math.max(t.step - 1, 0)); return;
      case "tourResume": open(t.step); return;
      case "tourFind": if (t.adr) { entered(true); state.searchType = "decision"; narrowed = true; h.search(t.adr.title); } return;
      case "tourEnd": end(); return;
      case "tourGo": {
        const org = realOrg(state.me?.orgs ?? [], t.from);
        if (org) h.go(orgHref(org.slug, org.slug === t.from && t.agent === false ? "#welcome/agent" : ""));
        return;
      }
      case "tourCreate": state.tour = null; h.dispatch("orgsCreateOpen"); return;
    }
  }

  // ── paints ────────────────────────────────────────────────────────────────
  /** Before a paint: another organization, or none, ends it; a stop's own screen reached by hand is that stop; and
   *  what Review holds says where the decision stands. */
  function beforePaint(): void {
    if (narrowed && state.screen !== "search") { narrowed = false; state.searchType = "all"; }
    const t = state.tour;
    if (!t) return;
    if (state.view !== "app" || state.orgSlug !== t.org) { state.tour = null; return; }
    if (t.step < TOUR_END && !onStop(state, t.step)) {
      const there = stopOf(state);
      if (there >= 0) { t.step = there; entered(false); }
    }
    const was = t.verdict;
    Object.assign(t, readDecision(t, state));
    // The button they pressed is gone with the decision, so the keyboard goes to the card that says what happened.
    if (!was && t.verdict && t.step === 2) focusDue = true;
  }

  const card = (): HTMLElement | null => mount.querySelector<HTMLElement>("[data-tour-card]");
  function anchor(): HTMLElement | null {
    const t = state.tour;
    if (!t || (t.step < TOUR_END && !onStop(state, t.step))) return null;
    for (const sel of tourAnchors(t, state.screen, state.phone)) {
      const el = mount.querySelector<HTMLElement>(sel);
      if (el && el.offsetWidth > 0 && el.offsetHeight > 0) return el;
    }
    return null;
  }
  /** The box that scrolls `el` (Home's and the Feed's are inside the page's own). */
  function scrollerOf(el: Element): HTMLElement | null {
    for (let p = el.parentElement; p && p !== mount; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    }
    return null;
  }

  function place(): void {
    const c = card(), ring = mount.querySelector<HTMLElement>("[data-tour-ring]"), t = state.tour;
    if (!c || !ring || !t) return;
    const win = viewportOf(), size = { width: c.offsetWidth, height: c.offsetHeight };
    const el = anchor(), page = mount.querySelector("#cnpy-main");
    const clip = page ? rectOf(page) : { top: 0, left: 0, right: win.width, bottom: win.height };
    if (el && revealDue) {
      revealDue = false;
      const by = revealDelta(rectOf(el), clip.top + 16, Math.min(clip.bottom, state.phone ? win.height - size.height - 8 : win.height) - 16);
      const box = by ? scrollerOf(el) : null;
      if (box) box.scrollTop += by;
    }
    const seen = el ? visiblePart(rectOf(el), clip) : null;
    const at = placeTour(seen, size, win, state.phone, TOUR_STOPS[t.step]?.sides ?? []);
    c.style.left = at ? `${at.left}px` : "";
    c.style.top = at ? `${at.top}px` : "";
    c.toggleAttribute("data-placed", at !== null);
    ring.toggleAttribute("data-on", seen !== null);
    if (seen) {
      // A little outside it, but whole: never past the window's edge.
      const left = Math.max(0, Math.round(seen.left) - 4), top = Math.max(0, Math.round(seen.top) - 4);
      ring.style.left = `${left}px`;
      ring.style.top = `${top}px`;
      ring.style.width = `${Math.min(win.width, Math.round(seen.right) + 4) - left}px`;
      ring.style.height = `${Math.min(win.height, Math.round(seen.bottom) + 4) - top}px`;
    }
  }
  /** Again on the next frame (a scroll, a resize, a transition's end); every frame while the stop settles. */
  function placeSoon(): void {
    if (!state.tour || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; place(); if (Date.now() < settleUntil) placeSoon(); });
  }

  /** After every paint: the card and its ring follow what they point at, and the card takes focus when a stop opened —
   *  not from under a dialog that is over it (the one-time digests notice): then once that has closed. */
  function afterPaint(): void {
    if (!state.tour) return;
    place();
    if (Date.now() < settleUntil) placeSoon();
    if (focusDue && card() && !mount.querySelector('[aria-modal="true"]')) {
      focusDue = false;
      card()!.querySelector<HTMLElement>(".cnpy-tour-btn.cnpy-accentbtn")?.focus({ preventScroll: true });
    }
  }

  window.addEventListener("resize", placeSoon);
  document.addEventListener("scroll", placeSoon, { capture: true, passive: true });
  mount.addEventListener("transitionend", placeSoon);
  mount.addEventListener("animationend", placeSoon);

  return { act, arrive, end, beforePaint, afterPaint };
}
export type TourController = ReturnType<typeof createTour>;
