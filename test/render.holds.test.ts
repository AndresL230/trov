// Relay › Holds in the web app (web/src/holds.ts): the page's markup from props — the two sections and their empty
// sentences, a hold's row, who is offered Release and the capacity steps, the organization's switch, and that the
// screen is routable. Pure rendering: no D1, no network.
import { describe, it, expect } from "vitest";
import type { HoldResourceView, HoldsBoard, HoldView } from "@shared/holds";
import { holdsView, holdEndsIn, holdsLiveCount, HOLDS_EMPTY, HOLDS_LEAD, type HoldsProps } from "../web/src/holds";
import { parseHash, hashForRoute } from "../web/src/hash";
import { navKeyOf } from "../web/src/sidebar";
import mainSrc from "../web/src/main.ts?raw";

const NOW = Date.parse("2026-12-15T12:00:00.000Z");
const hold = (over: Partial<HoldView> = {}): HoldView => ({
  id: "ab12", scope: "personal", resource: "mbp/heavy-job", state: "held", holder: "andres", mine: true, session: "3f2a91c04d77aa10", note: "full test suite",
  repo: "team/app", since: "2026-12-15T11:57:00.000Z", expires_at: "2026-12-15T12:07:00.000Z", ...over,
});
const res = (over: Partial<HoldResourceView> = {}): HoldResourceView => ({ scope: "personal", resource: "mbp/heavy-job", capacity: 1, holds: [hold()], waiting: 0, mine_waiting: [], ...over });
const board = (over: Partial<HoldsBoard> = {}): HoldsBoard => ({ personal: [], shared: [], agents: true, ...over });
const props = (over: Partial<HoldsProps> = {}): HoldsProps => ({ status: "ok", board: board(), me: "andres", admin: false, persons: [], busy: false, now: NOW, ...over });
const acts = (html: string): string[] => [...html.matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);

describe("the Holds page", () => {
  it("says what a hold is, and each section's empty sentence when nothing is held", () => {
    const html = holdsView(props());
    expect(html).toContain('data-screen-label="Holds"');
    expect(html).toContain(HOLDS_LEAD.slice(0, 40));
    expect(html).toContain("Your machine");
    expect(html).toContain("Shared with the organization");
    expect(html).toContain(HOLDS_EMPTY.personal.slice(0, 40));
    expect(html).toContain(HOLDS_EMPTY.shared);
    expect(acts(html)).toEqual([]);
  });

  it("a skeleton while the first read is out, a sentence when it failed, and the last board kept on a later failure", () => {
    expect(holdsView(props({ status: "loading", board: null }))).toContain('data-skel="holds"');
    expect(holdsView(props({ status: "error", board: null }))).toContain("Couldn&#39;t load holds.");
    expect(holdsView(props({ status: "error", board: board({ personal: [res()] }) }))).toContain("mbp/heavy-job");
  });

  it("your own hold: the session's first characters, the note, the repository, how long it still runs, and Release", () => {
    const html = holdsView(props({ board: board({ personal: [res()] }) }));
    expect(html).toContain("Your session");
    expect(html).toContain("3f2a91c0…");
    expect(html).toContain("full test suite");
    expect(html).toContain("team/app");
    expect(html).toContain("ends in 7 min");
    expect(html).toContain('data-act="holdRelease" data-arg="ab12"');
    expect(html).toContain("1 at a time");
  });

  it("escapes a note: it is another session's words", () => {
    const html = holdsView(props({ board: board({ personal: [res({ holds: [hold({ note: `<img src=x onerror="x()">` })] })] }) }));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("a teammate's shared hold: their handle, no session, and Release only for an admin", () => {
    const shared = res({ scope: "shared", resource: "staging-db", holds: [hold({ id: "cd34", scope: "shared", resource: "staging-db", holder: "jose", mine: false, session: null, note: "migrating" })] });
    const member = holdsView(props({ board: board({ shared: [shared] }) }));
    expect(member).toContain("@jose");
    expect(member).not.toContain("Your session");
    expect(acts(member)).toEqual([]);
    const admin = holdsView(props({ admin: true, board: board({ shared: [shared] }) }));
    expect(admin).toContain('data-act="holdRelease" data-arg="cd34"');
  });

  it("capacity: your own resource steps down and up within 1 to 8; a shared one only for an admin", () => {
    const one = holdsView(props({ board: board({ personal: [res()] }) }));
    const steps = (html: string) => [...html.matchAll(/data-act="holdCapacity" data-arg="([^"]+)"( disabled)?/g)].map((m) => [JSON.parse(m[1].replace(/&quot;/g, '"')).capacity, !!m[2]]);
    expect(steps(one)).toEqual([[0, true], [2, false]]);
    expect(steps(holdsView(props({ board: board({ personal: [res({ capacity: 8 })] }) })))).toEqual([[7, false], [9, true]]);
    const shared = res({ scope: "shared", resource: "staging-db", holds: [] });
    expect(steps(holdsView(props({ board: board({ shared: [shared] }) })))).toEqual([]);
    expect(steps(holdsView(props({ admin: true, board: board({ shared: [shared] }) })))).toHaveLength(2);
  });

  it("a wait of your own is listed with Stop waiting; other sessions' waits are only counted", () => {
    const html = holdsView(props({ board: board({ personal: [res({ waiting: 2, mine_waiting: [hold({ id: "ef56", state: "waiting", session: "9c1", note: "" })] })] }) }));
    expect(html).toContain("2 waiting");
    expect(html).toContain("Waiting to be told when it has room");
    expect(html).toContain(">Stop waiting</button>");
    expect(html).toContain('data-hold-state="waiting"');
  });

  it("a raised resource with nothing on it reads Free", () => {
    expect(holdsView(props({ board: board({ personal: [res({ capacity: 2, holds: [] })] }) }))).toContain(">Free</div>");
  });

  it("while a write is in flight every button waits", () => {
    const html = holdsView(props({ busy: true, admin: true, board: board({ personal: [res()] }) }));
    expect([...html.matchAll(/data-act="hold(Release|Capacity)"[^>]*>/g)].every((m) => m[0].includes(" disabled"))).toBe(true);
  });
});

describe("the organization's switch", () => {
  it("an admin gets the On / Off switch; a member sees nothing while it is on, and is told when it is off", () => {
    const admin = holdsView(props({ admin: true }));
    expect(admin).toContain("data-holds-switch");
    expect(admin).toContain("Agents take holds on their own");
    expect(acts(admin)).toContain("holdsAgents");
    expect(holdsView(props())).not.toContain("holdsAgents");
    expect(holdsView(props())).not.toContain("switched off");
    const off = holdsView(props({ board: board({ agents: false }) }));
    expect(off).toContain("holds are switched off here by an admin.");
    expect(off).toContain("data-holds-off");
    expect(holdsView(props({ admin: true, board: board({ agents: false }) }))).toContain("data-holds-off");
  });
});

describe("helpers and the route", () => {
  it("how long a lease still runs, in words", () => {
    expect(holdEndsIn("2026-12-15T12:07:30.000Z", NOW)).toBe("in 7 min");
    expect(holdEndsIn("2026-12-15T12:00:20.000Z", NOW)).toBe("in under a minute");
    expect(holdEndsIn("2026-12-15T13:05:00.000Z", NOW)).toBe("in 1 h 5 min");
    expect(holdEndsIn("2026-12-15T13:00:00.000Z", NOW)).toBe("in 1 h");
    expect(holdEndsIn("2026-12-15T11:59:00.000Z", NOW)).toBe("ending now");
  });

  it("counts live holds for the Relay overview, null while unread", () => {
    expect(holdsLiveCount(null)).toBeNull();
    expect(holdsLiveCount(board({ personal: [res()], shared: [res({ scope: "shared", holds: [hold(), hold()] })] }))).toBe(3);
  });

  it("`#holds` is a Relay page: routable, under the Relay sidebar item, with its acts in main.ts", () => {
    expect(parseHash("#holds").screen).toBe("holds");
    expect(hashForRoute(parseHash("#holds"))).toBe("#holds");
    expect(navKeyOf("holds")).toBe("handoffs");
    for (const act of ["goHolds", "holdRelease", "holdCapacity", "holdsAgents"]) expect(mainSrc).toContain(`case "${act}":`);
  });
});
