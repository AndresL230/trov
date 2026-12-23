/**
 * The tour (web/src/tour.ts, tour-actions.ts, tour-lazy.ts; docs/architecture/web-ui.md › The tour): what each stop
 * says, what it points at, where its card goes, and how it starts, moves and ends. Pure: string assertions over the
 * view, and the controller against a fake page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdrRow, FeedRow } from "@shared/rows";
import type { MyOrg } from "@shared/orgs";

vi.mock("../web/src/markdown", () => ({ renderMarkdown: (b: string) => b, renderMarkdownInline: (t: string) => t }));
import { initialState, render, type AppState } from "../web/src/render";
import * as tourModule from "../web/src/tour-actions";
import { agentKnown, createTour, ownSample, type TourHost } from "../web/src/tour-actions";
import { TOUR_NOTE_KEY, TOUR_NOTE_MS, parseTourNote, tourChunk, type TourState } from "../web/src/tour-lazy";
import { TOUR_END, TOUR_STOPS, onStop, placeTour, readDecision, realOrg, revealDelta, stopOf, tourAnchors, tourCard, tourView, visiblePart } from "../web/src/tour";
import { helpMenu } from "../web/src/help-menu";
import { demoAct } from "../web/src/demo";
import css from "../web/src/trov.css?raw";
import mainSrc from "../web/src/main.ts?raw";

const SAMPLE: MyOrg = { slug: "sample-robin", name: "Sample workspace", role: "owner", sample: true };
const REAL: MyOrg = { slug: "dayone", name: "Day One Labs", role: "owner" };
const adr = (id: number, title = `Decision ${id}`): AdrRow => ({ id, title, context: "c", decision: "d", rationale: "r", status: "draft", confidence: null, created_at: "2026-12-20T10:00:00Z", created_by: "robin", content_hash: null });
const tour = (over: Partial<TourState> = {}): TourState => ({ org: SAMPLE.slug, step: 0, adr: null, verdict: null, from: null, agent: null, ...over });
const WAITING = { adr: { id: "adr:13", title: "A streak day" }, verdict: null } as const;

function app(over: Partial<AppState> = {}): AppState {
  return {
    ...initialState(), view: "app", screen: "home", orgSlug: SAMPLE.slug,
    me: { handle: "robin", name: "Robin", avatar_url: null, color: "stone", identities: [], orgs: [REAL, SAMPLE], superadmin: false, pending_invites: 0 } as unknown as AppState["me"],
    tour: tour(), ...over,
  };
}
const withOrgs = (orgs: MyOrg[], over: Partial<AppState> = {}): AppState => { const s = app(over); s.me = { ...s.me!, orgs }; return s; };

// ── the stops ────────────────────────────────────────────────────────────────
describe("the stops", () => {
  it("are four, in the story's order, each opened by the ordinary navigation", () => {
    expect(TOUR_STOPS.map((s) => s.go)).toEqual(["goHome", "goFeed", "goReview", "goLibrary"]);
    expect(TOUR_END).toBe(4);
    for (const s of TOUR_STOPS) expect(mainSrc).toContain(`case "${s.go}":`);
  });

  it("a screen is its stop; Unplaced is not Review's; Search belongs to the last stop only", () => {
    const at = (screen: AppState["screen"], reviewView: AppState["reviewView"] = "queue") => ({ screen, reviewView });
    expect([at("home"), at("feed"), at("review"), at("library"), at("tickets"), at("review", "unplaced")].map(stopOf)).toEqual([0, 1, 2, 3, -1, -1]);
    expect(onStop(at("search"), 3)).toBe(true);
    expect(onStop(at("search"), 2)).toBe(false);
  });

  it("each card: a title, at most two sentences, its count, no em-dash", () => {
    const variants: Array<[TourState, Partial<AppState>]> = [
      [tour(), {}], [tour(WAITING), {}],
      [tour({ step: 1 }), { screen: "feed" }],
      [tour({ step: 2, ...WAITING }), { screen: "review" }],
      [tour({ step: 2, ...WAITING, verdict: "ratified" }), { screen: "review" }],
      [tour({ step: 2, ...WAITING, verdict: "rejected" }), { screen: "review" }],
      [tour({ step: 2 }), { screen: "review", draftAdrs: { status: "ok", data: [] } }],
      [tour({ step: 3 }), { screen: "library" }], [tour({ step: 3, ...WAITING, verdict: "ratified" }), { screen: "search" }],
      [tour({ step: 1 }), { screen: "tickets" }],
      [tour({ step: 4, from: REAL.slug, agent: false }), {}], [tour({ step: 4 }), {}],
    ];
    for (const [t, over] of variants) {
      const c = tourCard(t, app(over));
      expect(c.title.length, c.title).toBeLessThan(40);
      expect(c.body.match(/[.!?](\s|$)/g)!.length, c.body).toBeLessThanOrEqual(2);
      expect(`${c.title}${c.body}`).not.toContain("—");
      const html = tourView(app({ ...over, tour: t }));
      if (t.step < TOUR_END) expect(html).toContain(`>${t.step + 1} of 4<`); else expect(html).not.toContain("of 4");
    }
    expect(tourCard(tour(), app()).back).toBeUndefined();
    expect(tourCard(tour({ step: 1 }), app({ screen: "feed" })).back?.act).toBe("tourBack");
  });

  it("Home names the drafted decision only while one waits", () => {
    expect(tourCard(tour(WAITING), app()).body).toContain("a decision an agent drafted");
    expect(tourCard(tour(), app()).body).not.toContain("decision");
    expect(tourCard(tour({ ...WAITING, verdict: "ratified" }), app()).body).not.toContain("decision");
  });
});

// ── stop 3 ───────────────────────────────────────────────────────────────────
describe("stop 3: the person's own verdict", () => {
  const review = (over: Partial<AppState>) => app({ screen: "review", ...over });
  const none = { adr: null, verdict: null };

  it("asks for the press while a draft waits, and says it is safe; Next is there without it", () => {
    const c = tourCard(tour({ step: 2, ...WAITING }), review({}));
    expect(c.body).toContain("press Ratify");
    expect(c.body).toContain("safe");
    expect(c.primary).toEqual({ act: "tourNext", label: "Next" });
    // One pane (up to 900px): the decision is opened first.
    expect(tourCard(tour({ step: 2, ...WAITING }), review({ narrow: true })).body).toContain("Open it and press Ratify");
    expect(tourCard(tour({ step: 2, ...WAITING }), review({ narrow: true, reviewSel: "adr:13" })).body).toContain("Read it and press Ratify");
  });

  it("already decided (a replay, an older sample): explains Review and asks for nothing", () => {
    const c = tourCard(tour({ step: 2 }), review({ draftAdrs: { status: "ok", data: [] } }));
    expect(c.title).toBe("Where you decide");
    expect(c.body).toContain("already settled");
    expect(c.body).not.toContain("press Ratify");
    // Not known yet (the queue's read is still out): never claimed.
    expect(tourCard(tour({ step: 2 }), review({ draftAdrs: { status: "loading", data: [] } })).body).not.toContain("already settled");
  });

  it("notices the verdict, and takes it back when the write failed", () => {
    const q = (data: AdrRow[], reviewLeaving: AppState["reviewLeaving"] = {}, status: "ok" | "loading" = "ok") => ({ draftAdrs: { status, data }, reviewLeaving });
    const seen = readDecision(none, q([adr(13, "A streak day"), adr(12)]));
    expect(seen).toEqual(WAITING);
    const pressed = readDecision(seen, q([adr(13)], { "adr:13": { verdict: "ratified", gone: false } }));
    expect(pressed.verdict).toBe("ratified");
    expect(readDecision(pressed, q([adr(13)])).verdict).toBeNull();                      // refused: back in the queue
    expect(readDecision(pressed, q([])).verdict).toBe("ratified");                        // confirmed: gone from it
    expect(readDecision(seen, q([adr(13)], { "adr:13": { verdict: "rejected", gone: true } })).verdict).toBe("rejected");
    expect(readDecision(seen, q([])).verdict).toBe("decided");                            // decided in another tab
    expect(readDecision(seen, q([], {}, "loading"))).toEqual(seen);                       // unknown is not decided
    // The one picked stays the one, whatever joins the queue later.
    expect(readDecision(pressed, q([adr(14)])).adr).toEqual(WAITING.adr);
  });

  it("what became of it is said, and the last stop can find it", () => {
    expect(tourCard(tour({ step: 2, ...WAITING, verdict: "ratified" }), review({})).title).toBe("You settled it");
    expect(tourCard(tour({ step: 2, ...WAITING, verdict: "rejected" }), review({})).title).toBe("You turned it down");
    const last = (verdict: TourState["verdict"], screen: AppState["screen"] = "library") => tourCard(tour({ step: 3, ...WAITING, verdict }), app({ screen }));
    expect(last("ratified").link?.act).toBe("tourFind");
    expect(last(null).link).toBeUndefined();
    expect(last("ratified", "search").link).toBeUndefined();
  });

  it("the verdict goes through Review's own button: the tour calls no route", () => {
    const srcs = import.meta.glob("../web/src/tour*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(Object.keys(srcs)).toHaveLength(3);
    for (const [f, src] of Object.entries(srcs)) {
      expect(src, f).not.toMatch(/from "\.\/api"|fetch\(|reviewAccept|ratifyAdr/);
    }
  });
});

// ── the anchors ──────────────────────────────────────────────────────────────
describe("what a stop points at is there", () => {
  it("nothing to press, nothing to ring; the end card has no anchor", () => {
    expect(tourAnchors(tour({ step: 2 }), "review", false)).toEqual([]);
    expect(tourAnchors(tour({ step: 2, ...WAITING, verdict: "ratified" }), "review", false)).toEqual([]);
    expect(tourAnchors(tour({ step: 4 }), "library", false)).toEqual([]);
  });

  it("the selectors match the screens' own markup", () => {
    const home = render(app({ tour: null }));
    expect(home).toMatch(/class="hm-col [^>]*aria-label="For you"/);
    expect(home).toContain('class="hm-statusrow');
    const entry = { id: 1, author: "robin", summary: "s", brief: null, body: null, artifacts: null, created_at: "2026-12-20T10:00:00Z" } as FeedRow;
    const feed = render(app({ tour: null, screen: "feed", feed: { status: "ok", data: [entry] } }));
    expect(feed).toMatch(/class="[^"]*cnpy-feed-page/);
    expect(feed).toMatch(/<div class="cnpy-stagger"[^>]*>\s*<div class="cnpy-surface cnpy-card/);
    const review = render(app({ tour: null, screen: "review", draftAdrs: { status: "ok", data: [adr(13)] }, proposals: { status: "ok", data: [] } }));
    expect(tourAnchors(tour({ step: 2, ...WAITING }), "review", false)).toEqual(['.cnpy-rvp-foot[data-morph-key="rvf:adr:13"]', '[data-rv-card="adr:13"]']);
    expect(review).toContain('<div class="cnpy-rvp-foot" data-morph-key="rvf:adr:13">');
    expect(review).toContain('data-rv-card="adr:13"');
    expect(render(app({ tour: null, screen: "library" }))).toContain('class="cnpy-lib-grid');
  });
});

// ── placement ────────────────────────────────────────────────────────────────
describe("placeTour", () => {
  const card = { width: 344, height: 150 }, win = { width: 1440, height: 900 };
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  const place = (a: ReturnType<typeof box> | null, sides = TOUR_STOPS[0].sides, w = win, phone = false) => placeTour(a, card, w, phone, sides);

  it("docks with nothing to point at", () => {
    expect(place(null)).toBeNull();
    expect(place(null, TOUR_STOPS[0].sides, { width: 390, height: 844 }, true)).toBeNull();
  });
  it("takes the first side with room for the whole card, and stays inside the window", () => {
    expect(place(box(260, 85, 1024, 170))).toEqual({ left: 1038, top: 85 });              // right
    expect(place(box(1015, 329, 1336, 507))).toEqual({ left: 1015, top: 521 });           // no room right: below
    expect(place(box(1200, 700, 1430, 890))).toEqual({ left: 842, top: 700 });            // neither: left
    expect(place(box(799, 843, 1428, 900), TOUR_STOPS[2].sides)).toEqual({ left: 1084, top: 679 }); // over the verdict's right end
  });
  it("never over what it points at while any side has room", () => {
    for (const s of TOUR_STOPS) for (const a of [box(260, 85, 1024, 170), box(1015, 329, 1336, 507), box(799, 843, 1428, 900), box(240, 200, 1350, 510)]) {
      const at = place(a, s.sides)!;
      const apart = at.left >= a.right || at.left + card.width <= a.left || at.top >= a.bottom || at.top + card.height <= a.top;
      expect(apart, `${s.screen} ${JSON.stringify(a)}`).toBe(true);
    }
  });
  it("an anchor as big as the page: the corner that covers least of it", () => {
    expect(place(box(240, 60, 1430, 800))).toEqual({ left: 24, top: 726 });
    expect(place(box(240, 160, 1430, 890))).toEqual({ left: 1072, top: 24 });
  });
  it("on a phone it is the bottom card, lifted over an anchor it would cover", () => {
    const phone = { width: 390, height: 844 }, c = { width: 374, height: 172 };
    expect(placeTour(box(16, 180, 362, 300), c, phone, true, TOUR_STOPS[0].sides)).toBeNull();
    expect(placeTour(box(0, 761, 382, 844), c, phone, true, TOUR_STOPS[2].sides)).toEqual({ left: 8, top: 575 });
    // No room over it either: the bottom, rather than off the top.
    expect(placeTour(box(0, 100, 390, 844), c, phone, true, TOUR_STOPS[2].sides)).toBeNull();
  });
  it("visiblePart: what shows of the anchor in the page; scrolled out, nothing", () => {
    const page = box(228, 56, 1440, 900);
    expect(visiblePart(box(300, 100, 400, 200), page)).toEqual(box(300, 100, 400, 200));
    expect(visiblePart(box(300, 0, 400, 200), page)).toEqual(box(300, 56, 400, 200));
    expect(visiblePart(box(300, -200, 400, 60), page)).toBeNull();
    expect(visiblePart(box(300, 950, 400, 1000), page)).toBeNull();
  });
  it("revealDelta: only as far as it must", () => {
    expect(revealDelta({ top: 100, bottom: 200 }, 60, 600)).toBe(0);
    expect(revealDelta({ top: 566, bottom: 731 }, 73, 620)).toBe(111);
    expect(revealDelta({ top: -40, bottom: 80 }, 60, 600)).toBe(-100);
    expect(revealDelta({ top: 300, bottom: 1300 }, 60, 600)).toBe(240); // taller than the space: its top
  });
});

// ── the end card ─────────────────────────────────────────────────────────────
describe("the end card", () => {
  const orgs = (can_create: boolean): AppState["myOrgs"] => ({ status: "ok", data: { orgs: [], invites: [], superadmin: false, can_create, grants: [], free: { can_create, owned: null } } }) as AppState["myOrgs"];
  const end = (t: Partial<TourState>, s: AppState) => tourCard(tour({ step: TOUR_END, ...t }), s);

  it("a real organization: go there; to its agent step when it is known to have no agent", () => {
    const to = end({ from: REAL.slug, agent: null }, app());
    expect(to.primary).toEqual({ act: "tourGo", label: "Go to Day One Labs" });
    expect(to.link).toEqual({ act: "tourEnd", label: "Stay in the sample" });
    expect(end({ from: REAL.slug, agent: false }, app()).primary.label).toBe("Connect your agent");
    expect(end({ from: REAL.slug, agent: true }, app()).primary.label).toBe("Go to Day One Labs");
    expect(end({ from: null, agent: false }, app()).primary.label).toBe("Go to Day One Labs"); // known of no organization
  });
  it("none: the create dialog when they can, and just Done when they cannot", () => {
    expect(end({}, withOrgs([SAMPLE], { myOrgs: orgs(true) })).primary.act).toBe("tourCreate");
    const none = end({}, withOrgs([SAMPLE], { myOrgs: orgs(false) }));
    expect(none.primary.act).toBe("tourEnd");
    expect(none.link).toBeUndefined();
  });
  it("realOrg: the one they came from, never a sample or an archived one", () => {
    const other: MyOrg = { slug: "acme", name: "Acme", role: "member" };
    expect(realOrg([SAMPLE, other, REAL], "dayone")).toBe(REAL);
    expect(realOrg([SAMPLE, { ...other, archived: true }, REAL], "gone")).toBe(REAL);
    expect(realOrg([SAMPLE], SAMPLE.slug)).toBeNull();
  });
  it("an organization's name is escaped", () => {
    const html = tourView(withOrgs([{ ...REAL, name: "<b>x</b>" }], { tour: tour({ step: TOUR_END }) }));
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

// ── the view ─────────────────────────────────────────────────────────────────
describe("the view", () => {
  beforeEach(() => tourChunk.set(tourModule));
  afterEach(() => tourChunk.set(null));

  it("a labelled, non-modal dialog in one root overlay; the ring is script's; nothing before the chunk is in", () => {
    const html = render(app());
    const o = html.slice(html.indexOf('data-overlay="tour"'));
    expect(o).toMatch(/<section role="dialog" aria-labelledby="tour-t" aria-describedby="tour-b"/);
    expect(o).not.toContain("aria-modal");
    expect(o).not.toContain("aria-live");
    expect(o).toMatch(/<div data-tour-ring data-keep [^>]*aria-hidden="true"/);
    expect(o).toMatch(/data-act="tourEnd" class="cnpy-iconbtn cnpy-tour-x" aria-label="End the tour"/);
    expect(html.indexOf('data-overlay="tour"')).toBeGreaterThan(html.indexOf("</main>"));
    tourChunk.set(null);
    expect(render(app())).not.toContain('data-overlay="tour"');
  });
  it("only in the workspace it runs in, and not over the site or the guided setup", () => {
    expect(tourView(app({ tour: null }))).toBe("");
    for (const over of [{ orgSlug: "dayone" }, { view: "orgs" }, { view: "auth" }, { screen: "site" }, { screen: "welcome" }] as Partial<AppState>[]) expect(tourView(app(over)), JSON.stringify(over)).toBe("");
  });
  it("somewhere else mid-tour: the card waits, with the way back", () => {
    const html = tourView(app({ screen: "tickets", tour: tour({ step: 2 }) }));
    expect(html).toContain('data-morph-key="tour:away"');
    expect(html).toMatch(/data-act="tourResume"[^>]*>Back to Review</);
    expect(html).not.toContain('data-act="tourNext"');
  });
  it("the page stays usable under it: no scrim, and the layer takes no pointer; its own named layer; motion off", () => {
    const rule = (sel: string) => css.slice(css.indexOf(`\n${sel} {`), css.indexOf("}", css.indexOf(`\n${sel} {`)));
    expect(rule(".cnpy-tour-layer")).toMatch(/z-index:var\(--z-tour\); pointer-events:none/);
    expect(rule(".cnpy-tour-layer")).not.toContain("background");
    expect(rule(".cnpy-tour")).toContain("pointer-events:auto");
    const z = (n: string) => Number(css.match(new RegExp(`--z-${n}:(\\d+)`))![1]);
    expect(z("tour")).toBeGreaterThan(z("dropdown"));
    for (const over of ["overlay", "modal", "drawer", "menu", "palette"]) expect(z("tour"), over).toBeLessThan(z(over));
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .cnpy-tour, .cnpy-tour-ring[data-on] { animation:none; } }");
  });
});

// ── where it starts from ─────────────────────────────────────────────────────
describe("the ways in", () => {
  it("the Help menu's row, except in the demo, where the act is refused too", () => {
    const p = { open: true, screen: "home", theme: "system" as const };
    expect(helpMenu(p)).toMatch(/data-act="tourStart" data-help-item[^>]*>.*Take the tour/);
    expect(helpMenu({ ...p, demo: true })).not.toContain("tourStart");
    expect(demoAct("tourStart")).toBe("blocked");
  });
  it("main.ts: Escape ends it last, after every other layer", () => {
    const list = mainSrc.slice(mainSrc.indexOf("const ESCAPE_LAYERS"), mainSrc.indexOf("escapeTop(e, ESCAPE_LAYERS)"));
    expect(list.indexOf("state.tour !== null")).toBeGreaterThan(list.indexOf("state.drawer"));
  });
});

describe("parseTourNote", () => {
  const now = 1_800_000_000_000;
  const raw = (o: object) => JSON.stringify({ org: SAMPLE.slug, from: "dayone", agent: false, at: now - 1000, ...o });
  it("takes a fresh note for this workspace, and nothing else", () => {
    expect(parseTourNote(raw({}), SAMPLE.slug, now)).toEqual({ org: SAMPLE.slug, from: "dayone", agent: false, at: now - 1000 });
    expect(parseTourNote(raw({ from: 7, agent: "no" }), SAMPLE.slug, now)).toMatchObject({ from: null, agent: null });
    for (const bad of [null, "", "{", "null", "3", raw({ org: "dayone" }), raw({ at: now - TOUR_NOTE_MS - 1 }), raw({ at: now + 1 }), raw({ at: "x" })]) expect(parseTourNote(bad, SAMPLE.slug, now), String(bad)).toBeNull();
  });
});

describe("the controller", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    vi.stubGlobal("window", { addEventListener: () => undefined, innerWidth: 1440, innerHeight: 900 });
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("document", { addEventListener: () => undefined });
  });
  afterEach(() => vi.unstubAllGlobals());

  const SCREEN: Record<string, AppState["screen"]> = { goHome: "home", goFeed: "feed", goReview: "review", goLibrary: "library" };
  /** A page with no DOM to find: every anchor is missing, which the tour must bear. */
  function make(state: AppState) {
    const log: string[] = [];
    const ctl: { c: ReturnType<typeof createTour> } = {} as never;
    const paint = () => { ctl.c.beforePaint(); ctl.c.afterPaint(); };
    const host: TourHost = {
      state, mount: { querySelector: () => null, addEventListener: () => undefined } as unknown as HTMLElement,
      rerender: paint, flash: (m) => { log.push(`flash:${m}`); }, dispatch: (a) => { log.push(a); if (SCREEN[a]) state.screen = SCREEN[a]; paint(); },
      search: (q) => { log.push(`search:${q}`); state.screen = "search"; paint(); }, loadOrgs: () => { log.push("loadOrgs"); },
      enter: (o) => { log.push(`enter:${o.slug}`); }, makeSample: (before) => { before(SAMPLE); log.push("made"); }, go: (u) => { log.push(`go:${u}`); },
    };
    ctl.c = createTour(host);
    return { c: ctl.c, log, state };
  }

  it("in the sample: starts there, at Home", () => {
    const { c, log, state } = make(app({ tour: null, screen: "tickets" }));
    c.act("tourStart");
    expect(state.tour).toMatchObject({ org: SAMPLE.slug, step: 0 });
    expect(log).toEqual(["loadOrgs", "goHome"]);
  });

  it("in a real organization: carries the start to their sample, with what is known of the agent, and starts on arrival, once", () => {
    const s = app({ tour: null, orgSlug: REAL.slug });
    s.home = { ...s.home, started: { status: "ok", data: { sample: false, dismissed: false, agentConnected: false, steps: [{ key: "agent", done: false, optional: false }] } } };
    const { c, log, state } = make(s);
    c.act("tourStart");
    expect(log).toEqual([`enter:${SAMPLE.slug}`]);
    expect(state.tour).toBeNull();
    // The page load: another controller, the same storage.
    const there = make(app({ tour: null }));
    there.c.arrive(SAMPLE.slug);
    expect(there.state.tour).toMatchObject({ step: 0, from: REAL.slug, agent: false });
    expect(store.has(TOUR_NOTE_KEY)).toBe(false);
    const again = make(app({ tour: null }));
    again.c.arrive(SAMPLE.slug);
    expect(again.state.tour).toBeNull();
  });

  it("arriving anywhere else drops the start", () => {
    const { c } = make(app({ tour: null, orgSlug: REAL.slug }));
    c.act("tourStart");
    const there = make(app({ tour: null, orgSlug: REAL.slug }));
    there.c.arrive(REAL.slug);
    expect(there.state.tour).toBeNull();
    expect(store.size).toBe(0);
  });

  it("on the picker, and with no sample: one is made, then opened; in place it needs no storage", () => {
    vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => undefined });
    const { c, log, state } = make(withOrgs([], { tour: null, view: "orgs", orgSlug: null }));
    c.act("tourStart");
    expect(log).toEqual(["made"]);
    state.view = "app"; state.orgSlug = SAMPLE.slug;
    c.arrive(SAMPLE.slug);
    expect(state.tour).toMatchObject({ step: 0, from: null, agent: null });
  });

  it("their sample is archived: says so, and goes nowhere", () => {
    const { c, log, state } = make(withOrgs([REAL, { ...SAMPLE, archived: true }], { tour: null, orgSlug: REAL.slug }));
    c.act("tourStart");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^flash:.*archived/);
    expect(state.tour).toBeNull();
  });

  it("someone else's sample is not theirs", () => {
    expect(ownSample([{ ...SAMPLE, role: "member" }])).toBeNull();
    expect(ownSample([REAL, SAMPLE])).toBe(SAMPLE);
  });

  it("walks the four stops to the end card and back, with every anchor missing", () => {
    const { c, log, state } = make(app({ myOrgs: { status: "ok", data: {} as never } }));
    state.reviewFilter = "imports";
    for (const step of [1, 2, 3, 4, 4]) { c.act("tourNext"); expect(state.tour?.step).toBe(step); }
    expect(log).toEqual(["goFeed", "goReview", "goLibrary"]);
    expect(state.reviewFilter).toBe("all"); // or the decision could be filtered away
    c.act("tourBack"); c.act("tourBack");
    expect(state.tour?.step).toBe(2);
    expect(state.screen).toBe("review");
  });

  it("navigating by hand: another stop's screen is that stop; anywhere else waits; Back to … resumes", () => {
    const { c, state } = make(app());
    state.screen = "tickets"; c.beforePaint();
    expect(state.tour?.step).toBe(0);
    c.act("tourResume");
    expect(state.screen).toBe("home");
    state.screen = "library"; c.beforePaint();
    expect(state.tour?.step).toBe(3);
  });

  it("finds the ratified decision among decisions, and gives Search its filter back", () => {
    const { c, log, state } = make(app({ screen: "library", tour: tour({ step: 3, ...WAITING, verdict: "ratified" }), draftAdrs: { status: "ok", data: [] } }));
    c.act("tourFind");
    expect(log).toEqual(["search:A streak day"]);
    expect(state.searchType).toBe("decision");
    expect(state.tour?.step).toBe(3);
    state.screen = "tickets"; c.beforePaint();
    expect(state.searchType).toBe("all");
  });

  it("another organization, the picker or signing out ends it", () => {
    for (const over of [{ orgSlug: REAL.slug }, { view: "orgs" }, { view: "auth", orgSlug: null, me: null }] as Partial<AppState>[]) {
      const { c, state } = make(app());
      Object.assign(state, over);
      c.beforePaint(); c.afterPaint();
      expect(state.tour, JSON.stringify(over)).toBeNull();
    }
  });

  it("the end: go to the real organization (its agent step when it has none), create one, or stay", () => {
    const go = (t: Partial<TourState>) => { const m = make(app({ tour: tour({ step: TOUR_END, ...t }) })); m.c.act("tourGo"); return m.log; };
    expect(go({ from: REAL.slug, agent: false })).toEqual(["go:/dayone/#welcome/agent"]);
    expect(go({ from: REAL.slug, agent: true })).toEqual(["go:/dayone/"]);
    expect(go({})).toEqual(["go:/dayone/"]);
    const make2 = make(app({ tour: tour({ step: TOUR_END }) }));
    make2.c.act("tourCreate");
    expect(make2.log).toEqual(["orgsCreateOpen"]);
    expect(make2.state.tour).toBeNull();
    const stay = make(app({ tour: tour({ step: TOUR_END }) }));
    stay.c.act("tourEnd");
    expect(stay.state.tour).toBeNull();
    expect(stay.log).toEqual([]);
  });

  it("agentKnown: only what Home's read said", () => {
    const s = (data: unknown) => ({ home: { ...initialState().home, started: { status: "ok" as const, data } } }) as Pick<AppState, "home">;
    expect(agentKnown(s(null))).toBeNull();
    expect(agentKnown(s({ sample: true, steps: [], agentConnected: false }))).toBeNull();
    expect(agentKnown(s({ sample: false, steps: [{ key: "agent", done: true }], agentConnected: false }))).toBe(true);
    expect(agentKnown(s({ sample: false, steps: [], agentConnected: true }))).toBe(true);
    expect(agentKnown(s({ sample: false, steps: [{ key: "agent", done: false }], agentConnected: false }))).toBe(false);
  });
});
