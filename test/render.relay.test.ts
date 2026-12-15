// Relay › Overview (web/src/relay.ts; docs/architecture/handoffs-prompts.md › Relay › Overview): the Relay screen's
// landing page — the status line, the sessions line (you, a station per client, link arcs above, people and their
// wires below) and the Handoffs and Links lists of passes — plus its route (`#relay`), the sidebar's Relay opening
// it, and no tab bar anywhere in Relay.
import { describe, it, expect } from "vitest";
import type { HandoffView } from "../shared/handoffs";
import type { LinkView, LinkSideView, LinkSideKind } from "../shared/links";
import type { OAuthGrantSummary } from "../shared/rows";
import type { HoldsBoard, HoldResourceView, HoldView } from "../shared/holds";
import { relayView, relayModel, relayMap, relayLists, relayCounts, relayStatusWords, relayHandoffRows, relayBranches, relayHeld, relayHoldsStrip, grantsHere, RELAY_LEAD, RELAY_EMPTY, RELAY_ROWS, HOLD_CHIPS, STATION_X, HUB_X, BASE_Y, PEER_MAX, type RelayProps } from "../web/src/relay";
import { NO_LINK_BOXES } from "../web/src/links";
import { parseHash, hashForRoute } from "../web/src/hash";
import { navKeyOf } from "../web/src/sidebar";
import mainSrc from "../web/src/main.ts?raw";
import cssSrc from "../web/src/trov.css?raw";

const T0 = "2026-10-18T09:00:00Z";
const side = (handle: string, kind: LinkSideKind | null = null, branch: string | null = null): LinkSideView => ({ handle, kind, session: kind ? `sess-${handle}-${kind}` : null, branch, seen_at: null });
const link = (id: number, state: LinkView["state"], from: LinkSideView | string, to: LinkSideView | string, over: Partial<LinkView> = {}): LinkView => {
  const a = typeof from === "string" ? side(from) : from, b = typeof to === "string" ? side(to) : to;
  return {
    id, state, repo: null, topic: { kind: "person", ref: b.handle }, reason: "", requester: a, recipient: b, self: a.handle === b.handle,
    created_at: T0, sent_at: T0, decided_at: null, closed_at: null, closed_by: null, close_reason: null, expires_at: "2026-10-19T09:00:00Z", ...over,
  } as LinkView;
};
const handoff = (id: number, sender: string, recipient: string, status: HandoffView["status"] = "pending", ctx: Partial<HandoffView["context"]> = {}): HandoffView => ({
  id, sender, recipient, status, created_at: `2026-10-18T09:0${id}:00Z`, claimed_at: null, claimed_by: null, claimed_by_session: null, prompt: null, body: `# Handoff ${id}`,
  context: { repo: "", branch: "", task: "", done: [], next: [], files: [], ...ctx },
});
const grant = (id: number, client_name: string, over: Partial<OAuthGrantSummary> = {}): OAuthGrantSummary => ({
  id, client_name, created_at: T0, last_used_at: T0, mode: "manual", org: null, orgs: [{ slug: "acme", name: "Acme" }], ...over,
});
const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const props = (over: Partial<RelayProps> = {}): RelayProps => ({
  me: "andres", orgSlug: "acme",
  handoffs: ok([handoff(1, "jose", "andres"), handoff(2, "mei", "anyone"), handoff(3, "andres", "jose"), handoff(4, "andres", "mei", "claimed")]),
  links: ok({ ...NO_LINK_BOXES, waiting: [link(9, "requested", "jose", "andres")], open: [link(7, "open", "andres", "mei")], mine: [link(8, "requested", "andres", "luke")] }),
  grants: ok([grant(1, "Claude Code"), grant(2, "Claude", { orgs: [{ slug: "other", name: "Other" }] }), grant(3, "Claude", { mode: "repo", orgs: [] })]),
  tokens: ok([{ id: 5, hint: "x7Qa", created_at: T0, last_used_at: null }]),
  ask: ok({ enabled: true, eligibility: "eligible" as never }),
  holds: ok(null),
  ...over,
});
const reading = (): RelayProps => props({
  handoffs: { status: "loading", data: [] }, links: { status: "loading", data: NO_LINK_BOXES }, holds: { status: "loading", data: null },
  grants: { status: "loading", data: [] }, tokens: { status: "loading", data: [] }, ask: { status: "loading", data: null },
});
/** One element, from its opening `<` through the first `close` after it, found by a data attribute. */
const cut = (html: string, marker: string, close: string): string => {
  const at = html.indexOf(marker);
  return at < 0 ? "" : html.slice(html.lastIndexOf("<", at), html.indexOf(close, at) + close.length);
};

describe("Relay › Overview: the status line", () => {
  it("says what needs you (handoffs for you, link requests) and what else is in flight (live links, handoffs you left)", () => {
    // For me: addressed to me (handoffsForMe — My Work's and the badge's rule); live: the OPEN links only.
    expect(relayCounts(props())).toEqual({ handoffs: { forMe: 1, sent: 1 }, links: { live: 1, asking: 1 } });
    const m = relayModel(props());
    expect([m.needs, m.flight]).toEqual([2, 3]); // #1 and request #9; link #7, my request #8, handoff #3
    const html = relayView(props());
    expect(html).toContain('data-relay-needs="2" data-relay-flight="3"');
    expect(html).toContain("2 things need you.");
    expect(html).toContain("3 more are in flight.");
    expect(html).not.toContain(RELAY_LEAD);
  });

  it("words: one thing, nothing waiting, nothing at all (then it says what Relay is)", () => {
    expect(relayStatusWords(1, 1)).toEqual(["1 thing needs you.", "1 more is in flight."]);
    expect(relayStatusWords(0, 2)).toEqual(["Nothing needs you.", "2 things are in flight."]);
    expect(relayStatusWords(0, 0)).toEqual(["Nothing is moving between your sessions.", ""]);
    const quiet = relayView(props({ handoffs: ok([]), links: ok(NO_LINK_BOXES) }));
    expect(quiet).toContain("Nothing is moving between your sessions.");
    expect(quiet).toContain(RELAY_LEAD);
  });

  it("a read still out is unknown: a skeleton, never a guessed 0", () => {
    expect(relayCounts(reading())).toEqual({ handoffs: null, links: null });
    const m = relayModel(reading());
    expect([m.needs, m.flight, m.connected]).toEqual([null, null, null]);
    const html = relayView(reading());
    expect(html).toContain('class="cnpy-relay-status is-reading" aria-busy="true"');
    expect(html).not.toMatch(/data-relay-needs/);
    expect(html).not.toMatch(/\d+ things? need/);
    // One read out of two is still unknown.
    expect(relayModel(props({ links: { status: "loading", data: NO_LINK_BOXES } })).needs).toBeNull();
  });
});

describe("Relay › Overview: the sessions line", () => {
  it("always three stations, in order: Claude Code, Web chat, Ask Trov — connected ones say when they were last used", () => {
    expect(grantsHere(props().grants.data, "acme").map((g) => g.id)).toEqual([1, 3]);
    const m = relayModel(props());
    expect(m.stations.map((s) => [s.kind, s.state, s.x])).toEqual([["code", "on", STATION_X.code], ["chat", "on", STATION_X.chat], ["ask", "on", STATION_X.ask]]);
    expect(m.stations[0].sub).toMatch(/^Used /);
    expect(m.connected).toBe(true);
    const html = relayMap(props());
    expect(html.indexOf('data-relay-station="code"')).toBeLessThan(html.indexOf('data-relay-station="chat"'));
    expect(html.indexOf('data-relay-station="chat"')).toBeLessThan(html.indexOf('data-relay-station="ask"'));
    expect(html).toContain("1 access token");
    expect(html).toContain('data-act="goSettings" class="cnpy-link cnpy-relay-manage"');
  });

  it("a client that is not connected is a dashed station that opens Settings; Ask reads off, not set up, or unknown", () => {
    const m = relayModel(props({ grants: ok([grant(1, "Claude Code")]) }));
    expect(m.stations[1]).toMatchObject({ kind: "chat", state: "off", sub: "Not connected" });
    const html = relayMap(props({ grants: ok([grant(1, "Claude Code")]) }));
    expect(html).toMatch(/<button type="button" data-act="goSettings" class="cnpy-relay-st is-off" data-relay-station="chat"/);
    expect(html).toMatch(/<div class="cnpy-relay-st is-on" data-relay-station="code"/);
    expect(html).toMatch(/<button type="button" data-act="goAsk" class="cnpy-relay-st is-on" data-relay-station="ask"/);
    const ask = (a: RelayProps["ask"]) => relayModel(props({ ask: a })).stations[2];
    expect(ask(ok({ enabled: false, eligibility: "eligible" as never }))).toMatchObject({ state: "off", sub: "Off for this organization" });
    expect(ask(ok({ enabled: false, eligibility: "no_key" as never }))).toMatchObject({ state: "off", sub: "Not set up on this server" });
    expect(ask({ status: "loading", data: null })).toMatchObject({ state: "unknown", sub: "—" });
    // Connections still being read: unknown, never "Not connected".
    expect(relayModel(reading()).stations.map((s) => s.state)).toEqual(["unknown", "unknown", "unknown"]);
  });

  it("a link between two of your own joined sessions is an arc above the line, with its number, topic and notes", () => {
    const mine = link(12, "open", side("andres", "code", "fix/quiz"), side("andres", "chat"), {
      topic: { kind: "branch", ref: "fix/quiz" },
      preview: { last: { side: "recipient", author: "andres", author_kind: "agent", excerpt: "Schema fix is pushed.", created_at: T0 }, notes: 6, waiting: 2 },
    });
    const p = props({ handoffs: ok([]), links: ok({ ...NO_LINK_BOXES, open: [mine] }) });
    const m = relayModel(p);
    expect(m.arcs.map((a) => [a.a, a.b, a.links.map((l) => l.id)])).toEqual([["code", "chat", [12]]]);
    expect(m.baseY).toBe(BASE_Y.near);
    expect(m.stations[0]).toMatchObject({ sessions: 1, sub: "On fix/quiz" });
    const html = relayMap(p);
    expect(html).toContain('class="cnpy-relay-wire is-link is-live" data-relay-arc="code-chat"');
    const chip = cut(html, 'data-relay-arcchip="code-chat"', "</a>");
    expect(chip).toContain('href="#links/12"');
    expect(chip).toContain("6 notes, 2 new");
    expect(chip).toContain("fix/quiz");
    // An arc across a station (Claude Code to an Ask thread) rises higher, so the line sits lower.
    const far = link(13, "open", side("andres", "code"), side("andres", "ask"));
    expect(relayModel(props({ links: ok({ ...NO_LINK_BOXES, open: [far] }) })).baseY).toBe(BASE_Y.far);
    // A side no session has joined draws no arc: that link is only in the list.
    const half = link(14, "open", side("andres", "code"), side("andres"));
    expect(relayModel(props({ links: ok({ ...NO_LINK_BOXES, open: [half] }) })).arcs).toEqual([]);
    expect(relayModel(props({ handoffs: ok([]), links: ok(NO_LINK_BOXES) })).baseY).toBe(BASE_Y.none);
  });

  it("a handoff you left for yourself waits ON the line, for your next session", () => {
    const p = props({ handoffs: ok([handoff(5, "andres", "andres")]), links: ok(NO_LINK_BOXES) });
    const m = relayModel(p);
    expect(m.parked.map((h) => h.id)).toEqual([5]);
    expect(m.peers).toEqual([]);
    expect(m.needs).toBe(1);
    const chip = cut(relayMap(p), "data-relay-parked", "</a>");
    expect(chip).toContain('href="#handoffs/5"');
    expect(chip).toContain("waits for your next session");
    const two = relayMap(props({ handoffs: ok([handoff(5, "andres", "andres"), handoff(6, "andres", "andres")]), links: ok(NO_LINK_BOXES) }));
    expect(cut(two, "data-relay-parked", "</a>")).toMatch(/href="#handoffs"[\s\S]*2 handoffs waiting/);
  });

  it("the people you share work with sit below: a link from your session's station, a handoff from you; the most pressing words first", () => {
    const withMei = link(7, "open", side("andres", "chat"), side("mei", "code"));
    const p = props({ links: ok({ ...NO_LINK_BOXES, waiting: [link(9, "requested", "jose", "andres")], open: [withMei], mine: [link(8, "requested", "andres", "luke")] }) });
    const m = relayModel(p);
    const by = new Map(m.peers.map((q) => [q.handle, q]));
    expect([...by.keys()].sort()).toEqual(["jose", "luke", "mei"]);
    expect(by.get("mei")).toMatchObject({ from: "chat", asking: false });
    expect(by.get("jose")).toMatchObject({ from: "hub", asking: true });
    expect(by.get("jose")!.forMe.map((h) => h.id)).toEqual([1]);
    expect(by.get("jose")!.left.map((h) => h.id)).toEqual([3]);
    // Someone else's handoff for anyone (#2) is not between you and them: no node for mei from it, none for Anyone.
    expect(by.has("anyone")).toBe(false);
    // Left to right by where each wire leaves from (you, then the stations), so wires never cross.
    expect(m.peers.map((q) => q.x)).toEqual([...m.peers.map((q) => q.x)].sort((a, b) => a - b));
    expect(m.peers.map((q) => q.from)).toEqual(["hub", "hub", "chat"]);
    expect(m.peers[0].x).toBeGreaterThan(HUB_X);

    const html = relayMap(p);
    const jose = cut(html, 'data-relay-peer="jose"', "</a>");
    expect(jose).toContain('class="cnpy-relay-peer is-hot"');
    expect(jose).toContain('href="#links/9"');
    expect(jose).toContain("Asks to link");
    expect(jose).toContain("+2"); // and a handoff for you, and one you left
    expect(html).toContain('class="cnpy-relay-wire is-link is-live" data-relay-wire="mei"');
    expect(html).toContain('class="cnpy-relay-wire is-handoff is-hot" data-relay-wire="jose"');
    expect(html).toContain('class="cnpy-relay-wire is-link is-wait" data-relay-wire="luke"');
    expect(cut(html, 'data-relay-peer="mei"', "</a>")).toContain('href="#links/7"');
  });

  it("a handoff you left for anyone hangs from you as Anyone; past PEER_MAX people the rest are in the lists", () => {
    const p = props({ handoffs: ok([handoff(3, "andres", "anyone")]), links: ok(NO_LINK_BOXES) });
    expect(relayModel(p).peers.map((q) => [q.handle, q.from])).toEqual([["anyone", "hub"]]);
    const html = relayMap(p);
    expect(cut(html, 'data-relay-peer="anyone"', "</a>")).toMatch(/Anyone[\s\S]*#3 not picked up/);
    expect(html).toContain('class="cnpy-relay-wire is-handoff" data-relay-wire="anyone"');

    const many = props({ handoffs: ok(["a", "b", "c", "d", "e", "f", "g"].map((h, i) => handoff(i + 1, "andres", h))), links: ok(NO_LINK_BOXES) });
    const m = relayModel(many);
    expect(m.peers.length).toBe(PEER_MAX);
    expect(m.hidden).toBe(2);
    expect(Math.min(...m.peers.map((q) => q.x))).toBeGreaterThanOrEqual(9);
    expect(Math.max(...m.peers.map((q) => q.x))).toBeLessThanOrEqual(91);
    expect(relayMap(many)).toMatch(/data-relay-hidden>\+2 more in the lists below/);
  });

  it("a request waiting for you: Accept and Decline under the picture, waiting while a step is in flight", () => {
    const html = relayMap(props({ links: ok({ ...NO_LINK_BOXES, waiting: [link(9, "requested", "jose", "andres", { reason: "Same migration" })] }) }));
    const ask = cut(html, 'data-relay-ask="9"', "</span></div>");
    expect(ask).toContain("asks to link with you");
    expect(ask).toContain("Same migration");
    expect(ask).toMatch(/data-act="linkDecline" data-arg="9"[\s\S]*data-act="linkAccept" data-arg="9"/);
    expect(ask).not.toContain("disabled");
    expect(relayMap(props({ busy: true })).match(/data-act="linkAccept" data-arg="9"[^>]* disabled/g)?.length).toBe(1);
    expect(relayMap(props({ links: ok(NO_LINK_BOXES) }))).not.toContain("data-relay-ask");
  });

  it("no connection at all: the foot says what connecting gives and offers Connect an agent; not while reading", () => {
    const none = props({ grants: ok([]), tokens: ok([]), handoffs: ok([]), links: ok(NO_LINK_BOXES) });
    expect(relayModel(none).connected).toBe(false);
    const html = relayMap(none);
    expect(html).toContain("data-relay-noconn");
    expect(html).toContain("Connect an agent");
    expect(html).not.toContain("cnpy-relay-legend");
    expect(relayMap(reading())).not.toContain("data-relay-noconn");
    // A token alone is a connection.
    expect(relayModel(props({ grants: ok([]) })).connected).toBe(true);
  });

  it("the picture says itself to a screen reader, and its wires are decoration", () => {
    const html = relayMap(props());
    expect(html).toMatch(/<section class="cnpy-surface cnpy-relay-map" data-relay-map[^>]* aria-label="You and your agents: Claude Code \(Used [^)]*\), Web chat \([^)]*\), Ask Trov \(On\)\./);
    expect(html).toContain('<svg class="cnpy-relay-wires" viewBox="0 0 1000 ');
    expect(html).toMatch(/class="cnpy-relay-wires"[^>]* aria-hidden="true"/);
  });
});

describe("Relay › Overview: the lists", () => {
  it("Handoffs: what waits, in order — for you, for anyone, the ones you left — each a pass that opens its page", () => {
    expect(relayHandoffRows(props().handoffs.data, "andres").map((h) => h.id)).toEqual([1, 2, 3]);
    const html = relayLists(props());
    const col = cut(html, 'data-relay-col="handoffs"', "</section>");
    expect(col.indexOf('data-relay-handoff="1"')).toBeLessThan(col.indexOf('data-relay-handoff="2"'));
    expect(col).not.toContain('data-relay-handoff="4"'); // claimed: history, on its own page
    const row = cut(col, 'data-relay-handoff="1"', "</button>");
    expect(row).toContain('class="cnpy-relay-row is-hot cnpy-hitbox"');
    expect(row).toContain("For you");
    expect(row).toContain("From jose");
    expect(row).toContain('data-act="openHandoff" data-arg="1" class="cnpy-hit"');
    expect(cut(col, 'data-relay-handoff="2"', "</button>")).toContain("Open to anyone");
    expect(cut(col, 'data-relay-handoff="3"', "</button>")).toMatch(/You left it for jose[\s\S]*Not picked up/);
    expect(col).toContain('data-act="newHandoff" class="cnpy-outlinebtn cnpy-relay-new"');
    expect(col).toContain('data-act="goHandoffs" class="cnpy-relay-more"');
  });

  it("a handoff's next step shows under it; a handoff you left yourself says so", () => {
    const html = relayLists(props({ handoffs: ok([handoff(5, "andres", "andres", "pending", { next: ["", "Wire the retry budget"], branch: "fix/quiz" })]) }));
    const row = cut(html, 'data-relay-handoff="5"', "</button>");
    expect(row).toContain("<b>Next</b> Wire the retry budget");
    expect(row).toContain("You left it for your next session");
    expect(row).toContain("fix/quiz");
  });

  it("Links: every live one — a request for you first, with Accept and Decline above the row's hit", () => {
    const html = relayLists(props());
    const col = cut(html, 'data-relay-col="links"', "</section>");
    expect([...col.matchAll(/data-relay-link="(\d+)"/g)].map((m) => m[1])).toEqual(["9", "7", "8"]);
    const row = cut(col, 'data-relay-link="9"', "</button>\n    </div>");
    expect(row).toContain("jose asks to link with you");
    expect(row).toMatch(/data-act="linkAccept" data-arg="9" class="cnpy-accentbtn cnpy-hitctl"/);
    expect(row.indexOf('data-act="linkAccept"')).toBeLessThan(row.indexOf('class="cnpy-hit"')); // never inside the hit
    expect(row).toContain('data-act="openLink" data-arg="9" class="cnpy-hit"');
    expect(cut(col, 'data-relay-link="8"', "</button>")).toContain("Requested"); // its mark; an open link draws none
    expect(col).toContain('data-act="linkStartOpen" class="cnpy-outlinebtn cnpy-relay-new"');
    expect(col).toContain('data-act="goLinks" class="cnpy-relay-more"');
  });

  it("a link's newest note and how many are new; a side of yours with no session says so", () => {
    const l = link(12, "open", side("andres", "code", "fix/quiz"), side("andres"), {
      topic: { kind: "branch", ref: "fix/quiz" },
      preview: { last: { side: "requester", author: "andres", author_kind: "agent", excerpt: "Schema fix is pushed.", created_at: T0 }, notes: 3, waiting: 2 },
    });
    const row = cut(relayLists(props({ links: ok({ ...NO_LINK_BOXES, open: [l] }) })), 'data-relay-link="12"', "</button>");
    expect(row).toContain("<b>Your agent</b> Schema fix is pushed.");
    expect(row).toMatch(/data-relay-new>2 new/);
    expect(row).toContain("a session of yours, not joined yet");
  });

  it("shared work: a pending handoff and a live link on the same branch name each other", () => {
    const l = link(12, "open", side("andres", "code", "Fix/Quiz"), side("andres", "chat"));
    const hs = [handoff(5, "andres", "andres", "pending", { branch: "fix/quiz" }), handoff(6, "andres", "jose", "pending", { branch: "fix/quiz" }), handoff(7, "jose", "andres", "pending", { branch: "other" })];
    const map = relayBranches(hs, [l]);
    expect(map.get("fix/quiz")).toMatchObject({ handoffs: [{ id: 5 }, { id: 6 }], links: [{ id: 12 }] });
    const html = relayLists(props({ handoffs: ok(hs), links: ok({ ...NO_LINK_BOXES, open: [l] }) }));
    expect(cut(html, 'data-relay-handoff="5"', "</button>")).toMatch(/data-relay-shared>Link #12 is live on this branch/);
    expect(cut(html, 'data-relay-handoff="7"', "</button>")).not.toContain("data-relay-shared");
    expect(cut(html, 'data-relay-link="12"', "</button>")).toMatch(/data-relay-shared>2 handoffs wait on this branch/);
    // A request that is not open yet is not live: no handoff names it, though its own row still names the handoffs.
    const asked = relayLists(props({ handoffs: ok(hs), links: ok({ ...NO_LINK_BOXES, mine: [link(13, "requested", side("andres", "code", "fix/quiz"), "luke")] }) }));
    expect(cut(asked, 'data-relay-col="handoffs"', "</section>")).not.toContain("data-relay-shared");
    expect(cut(asked, 'data-relay-link="13"', "</button>")).toMatch(/data-relay-shared>2 handoffs wait on this branch/);
  });

  it("at most RELAY_ROWS rows each, then how many more; empty says what would show; reading is a skeleton", () => {
    const many = ok(Array.from({ length: RELAY_ROWS + 2 }, (_, i) => handoff(i + 1, "jose", "andres")));
    const col = cut(relayLists(props({ handoffs: many })), 'data-relay-col="handoffs"', "</section>");
    expect(col.match(/data-relay-handoff=/g)?.length).toBe(RELAY_ROWS);
    expect(col).toContain("2 more. All handoffs and history");

    const empty = relayLists(props({ handoffs: ok([]), links: ok(NO_LINK_BOXES) }));
    expect(empty).toContain(`data-relay-empty="handoffs">${RELAY_EMPTY.handoffs}`);
    expect(empty).toContain(`data-relay-empty="links">${RELAY_EMPTY.links}`);

    const wait = relayLists(reading());
    expect(wait.match(/class="cnpy-relay-row is-sk" aria-hidden="true"/g)?.length).toBe(6);
    expect(wait).not.toContain("data-relay-empty");
    expect(relayLists(props({ links: { status: "error", data: NO_LINK_BOXES } }))).toMatch(/data-relay-error>Couldn&#39;t load links\.|data-relay-error>Couldn't load links\./);
  });
});

describe("Relay › Overview: the page", () => {
  it("status, then the picture, then the lists", () => {
    const html = relayView(props());
    expect(html.indexOf("cnpy-relay-status")).toBeLessThan(html.indexOf("data-relay-map"));
    expect(html.indexOf("data-relay-map")).toBeLessThan(html.indexOf('data-relay-col="handoffs"'));
    expect(html.indexOf('data-relay-col="handoffs"')).toBeLessThan(html.indexOf('data-relay-col="links"'));
  });

  it("no tab bar: the lists are the way in", () => {
    const html = relayView(props());
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("handoffsTab");
    expect(mainSrc).not.toContain('case "handoffsTab"');
  });

  it("#relay is its route; the sidebar's Relay opens it and stays lit on every Relay screen", () => {
    expect(parseHash("#relay").screen).toBe("relay");
    expect(hashForRoute(parseHash("#relay"))).toBe("#relay");

    expect(navKeyOf("relay")).toBe("handoffs");
    expect(mainSrc).toContain('case "goRelay": state.screen = "relay";');
  });

  it("a live link's dots stop under reduced motion; two columns fold to one when narrow; the picture scrolls, never squeezes", () => {
    expect(cssSrc).toMatch(/prefers-reduced-motion: reduce\) \{ \.cnpy-relay-wire\.is-live \{ animation:none; \}/);
    expect(cssSrc).toMatch(/@media \(max-width:860px\) \{ \.cnpy-relay-cols \{ grid-template-columns:minmax\(0,1fr\); \}/);
    expect(cssSrc).toMatch(/\.cnpy-relay-scroll \{ overflow-x:auto; \}/);
    expect(cssSrc).toMatch(/\.cnpy-relay-stage \{ position:relative; min-width:760px; \}/);
  });
});

describe("Relay › Overview: Held now", () => {
  const NOW = Date.parse(T0);
  const in_ = (min: number) => new Date(NOW + min * 60_000).toISOString();
  const hold = (resource: string, over: Partial<HoldView> = {}): HoldView => ({
    id: `h-${resource}-${over.holder ?? "andres"}-${over.session ?? "s1"}`, scope: "personal", resource, state: "held", holder: "andres", mine: true,
    session: "s1", note: "", repo: null, since: T0, expires_at: in_(7), ...over,
  });
  const res = (resource: string, holds: HoldView[], over: Partial<HoldResourceView> = {}): HoldResourceView => ({
    scope: "personal", resource, capacity: 1, holds, waiting: 0, mine_waiting: [], ...over,
  });
  const board = (personal: HoldResourceView[], shared: HoldResourceView[] = [], agents = true): HoldsBoard => ({ personal, shared, agents });

  it("sits in the picture's card, under the line: each held resource a chip that opens Holds", () => {
    const b = board([res("mbp/heavy-job", [hold("mbp/heavy-job")])], [res("staging-db", [hold("staging-db", { scope: "shared", holder: "jose", mine: false, session: null, expires_at: in_(3) })], { scope: "shared", waiting: 2 })]);
    const html = relayView(props({ holds: ok(b), now: NOW }));
    const map = cut(html, "data-relay-map", "</section>");
    expect(map).toContain('data-relay-holds="2"');
    expect(map.indexOf("data-relay-holds")).toBeGreaterThan(map.indexOf("cnpy-relay-stage"));
    const mine = cut(map, 'data-relay-hold="mbp/heavy-job"', "</a>");
    expect(mine).toContain('href="#holds"');
    expect(mine).toContain("your session · ends in 7 min");
    expect(mine).toContain("on your machine");
    const shared = cut(map, 'data-relay-hold="staging-db"', "</a>");
    expect(shared).toContain(">shared<");
    expect(shared).toContain("jose · ends in 3 min · 2 waiting");
    // Yours first, then the organization's.
    expect(map.indexOf("mbp/heavy-job")).toBeLessThan(map.indexOf("staging-db"));
    expect(map).toContain('data-act="goHolds"');
  });

  it("capacity, your own wait, and several of your sessions", () => {
    expect(relayHeld(board([res("mbp/port:3000", [], { mine_waiting: [hold("mbp/port:3000", { state: "waiting" })] }), res("idle", [])]))!.map((r) => r.resource)).toEqual(["mbp/port:3000"]);
    const b = board([res("mbp/heavy-job", [hold("mbp/heavy-job", { session: "s1" }), hold("mbp/heavy-job", { session: "s2", expires_at: in_(2) })], { capacity: 2, mine_waiting: [hold("mbp/heavy-job", { state: "waiting", session: "s3" })], waiting: 1 })]);
    const chip = cut(relayHoldsStrip({ holds: ok(b), now: NOW }), 'data-relay-hold="mbp/heavy-job"', "</a>");
    expect(chip).toContain("2 of your sessions · 2 of 2 · ends in 2 min · you wait");
    expect(chip).toContain('class="cnpy-relay-hold is-hot"');
  });

  it("nothing held says so; the org's switch off says agents can't take holds; past HOLD_CHIPS the rest are counted", () => {
    expect(relayHoldsStrip({ holds: ok(board([])), now: NOW })).toMatch(/data-relay-holds="0"[\s\S]*Nothing is held right now\./);
    expect(relayHoldsStrip({ holds: ok(board([], [], false)), now: NOW })).toContain("data-relay-holds-off");
    const many = board(Array.from({ length: HOLD_CHIPS + 2 }, (_, i) => res(`mbp/r${i}`, [hold(`mbp/r${i}`)])));
    const strip = relayHoldsStrip({ holds: ok(many), now: NOW });
    expect(strip.match(/data-relay-hold="/g)?.length).toBe(HOLD_CHIPS);
    expect(strip).toContain("+2 more");
  });

  it("an unread board is a dash, never a guessed nothing; holds never move the status line's counts", () => {
    const strip = relayHoldsStrip({ holds: { status: "loading", data: null } });
    expect(strip).toContain('data-relay-holds="unknown"');
    expect(strip).toContain("—");
    expect(strip).not.toContain("Nothing is held");
    const b = board([res("mbp/heavy-job", [hold("mbp/heavy-job")])]);
    const withHolds = relayModel(props({ holds: ok(b) })), without = relayModel(props({ holds: { status: "loading", data: null } }));
    expect([withHolds.needs, withHolds.flight]).toEqual([without.needs, without.flight]);
  });

  it("a hold of yours whose session is on a link: that station says what it holds", () => {
    const l = link(12, "open", side("andres", "code", "fix/quiz"), side("andres", "chat"));
    const b = board([res("mbp/heavy-job", [hold("mbp/heavy-job", { session: "sess-andres-code" })])], [res("staging-db", [hold("staging-db", { scope: "shared", session: "sess-other" })], { scope: "shared" })]);
    const p = props({ links: ok({ ...NO_LINK_BOXES, open: [l] }), holds: ok(b), now: NOW });
    const m = relayModel(p);
    expect(m.stations.map((s) => [s.kind, s.holding])).toEqual([["code", ["mbp/heavy-job"]], ["chat", []], ["ask", []]]);
    expect(cut(relayMap(p), 'data-relay-station="code"', "</div>")).toMatch(/data-relay-st-hold>Holds mbp\/heavy-job</);
    // Another person's hold never lands on your station, even on a session id that matches.
    const theirs = board([], [res("staging-db", [hold("staging-db", { scope: "shared", holder: "jose", mine: false, session: "sess-andres-code" })], { scope: "shared" })]);
    expect(relayModel(props({ links: ok({ ...NO_LINK_BOXES, open: [l] }), holds: ok(theirs) })).stations[0].holding).toEqual([]);
  });
});
