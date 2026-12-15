// Relay › Overview (`#relay`, the page the sidebar's Relay opens): the work moving between your sessions, as ONE
// picture and two lists (docs/architecture/handoffs-prompts.md › Relay › Overview).
//   • the status line: how many things need you and how many more are in flight (what Relay is, in one sentence,
//     only while nothing moves);
//   • the sessions line (`relayModel`, `relayMap`): you at the left, then a STATION per client — Claude Code, Web
//     chat, Ask Trov — always all three, so the line is also "your connections": connected and when it was last
//     used, or not connected (it opens Settings). ABOVE the line, a link between two of your own sessions is an arc
//     of moving dots between their stations, with its number, topic and notes at the top of the arc. ON the line,
//     a handoff you left for your own next session waits between you and the first station. BELOW the line, the
//     people (and "Anyone") you share work with: a dotted wire for a link, a dashed one for a handoff, each from
//     the station that holds it (from you when no session does); a request waiting for you has its Accept /
//     Decline under the picture;
//   • Held now: a strip under the picture — what agent sessions hold right now (resource holds, holds.ts), each
//     resource a chip with who holds it, when its lease ends and who waits; a station whose linked session holds
//     something says so. Not a pass and not a list of its own: a person starts no hold;
//   • Handoffs and Links: each a list of PASSES — who it goes from and to, what it is, the next step or the newest
//     note, and what it shares a branch with on the other side — with its New button and the way into its page.
//     Relay has no tab bar (the owner's call): these lists are the way in, and Handoffs and Links each have a back
//     button to Relay in the header.
// Pure: every count, station and row comes from the Relay reads main.ts already makes (handoffs, links, holds,
// grants, tokens, Ask's state). Unknown is "—" / a skeleton, never a guessed 0 (CLAUDE.md invariant 7).
import type { HandoffView } from "@shared/handoffs";
import { firstLine } from "@shared/handoffs";
import type { LinkView, LinkSideName } from "@shared/links";
import type { OAuthGrantSummary, McpTokenSummary } from "@shared/rows";
import type { AskState } from "@shared/ai-ask-core";
import type { HoldsBoard, HoldResourceView } from "@shared/holds";
import type { PersonSummary } from "./api";
import { handoffsForMe } from "./mywork";
import { anyoneAvatar } from "./handoffs";
import { holdEndsIn, holdsLiveCount } from "./holds";
import { clientIcon, heroModel, liveLinks, liveCardOrder, linkAboutHtml, linkTopicHtml, sideAsClient, noteWho, waitsForMe, CLIENT_WORD, KIND_ORDER, type ClientKind, type LinkBoxes } from "./links";
import { linkMark } from "./marks";
import { personChip } from "./people";
import { esc, attr, hitArea, HITBOX, relTime, surface } from "./ui";
import { skBox, skLine } from "./skeleton";

type Load<T> = { status: "idle" | "loading" | "ok" | "error"; data: T };

export interface RelayProps {
  me: string;
  orgSlug: string;
  handoffs: Load<HandoffView[]>;
  links: Load<LinkBoxes>;
  /** `GET /holds`, or null while it is read: what agent sessions hold right now. */
  holds: Load<HoldsBoard | null>;
  grants: Load<OAuthGrantSummary[]>;
  tokens: Load<McpTokenSummary[]>;
  /** Ask's `GET /ask/state` (enabled, eligibility), or null while it is read. */
  ask: Load<Pick<AskState, "enabled" | "eligibility"> | null>;
  /** The org's people, for names and photos (absent: handles and initials). */
  persons?: PersonSummary[];
  /** A link step (Accept / Decline) in flight: those buttons wait. */
  busy?: boolean;
  /** The clock a lease's "ends in" is read against (render passes Date.now(); tests a fixed time). */
  now?: number;
}

export const RELAY_LEAD = "Relay passes work between agent sessions: to whoever picks it up later, or live while two sessions work at once.";

const settled = (l: Load<unknown>): boolean => l.status === "ok";
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const personOf = (persons: PersonSummary[], h: string): PersonSummary | null => persons.find((p) => same(p.handle, h)) ?? null;
const nameOf = (persons: PersonSummary[], h: string): string => (h === "anyone" ? "Anyone" : personOf(persons, h)?.name || h);
const firstName = (persons: PersonSummary[], h: string): string => nameOf(persons, h).split(" ")[0];
const capFirst = (t: string): string => (t ? t[0].toUpperCase() + t.slice(1) : t);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The counts behind the status line; null while its read is out. */
export function relayCounts(p: Pick<RelayProps, "handoffs" | "links" | "me">): {
  handoffs: { forMe: number; sent: number } | null; links: { live: number; asking: number } | null;
} {
  const me = p.me.toLowerCase();
  return {
    handoffs: settled(p.handoffs)
      ? { forMe: handoffsForMe(p.handoffs.data, p.me).length, sent: p.handoffs.data.filter((h) => h.status === "pending" && h.sender.toLowerCase() === me && h.recipient.toLowerCase() !== me).length }
      : null,
    // "Live" is the OPEN links (a draft or a request waiting is not live yet); "asking" the requests sent to me.
    links: settled(p.links) ? { live: liveLinks(p.links.data).filter((l) => l.state === "open").length, asking: p.links.data.waiting.length } : null,
  };
}

/** The OAuth connections that act in this org: a repo-following one (it acts wherever its repository is connected)
 *  or a manual one this org is among. */
export const grantsHere = (grants: readonly OAuthGrantSummary[], orgSlug: string): OAuthGrantSummary[] =>
  grants.filter((g) => g.mode === "repo" || g.orgs.some((o) => o.slug === orgSlug));

const kindOf = (name: string): "code" | "chat" => (/code/i.test(name) ? "code" : "chat");
const used = (at: string | null): string => (at ? `Used ${relTime(at)}` : "Not used yet");
const newest = (xs: (string | null)[]): string | null => xs.filter((x): x is string => !!x).sort().pop() ?? null;

// ── the sessions line: its model ─────────────────────────────────────────────
// Geometry: x in PERCENT of the stage's width, y in px from its top. The wires are one SVG stretched over the
// stage (viewBox 1000 wide, so x × 10), everything else is placed over it by the same numbers.
export const HUB_X = 6;
export const STATION_X: Record<ClientKind, number> = { code: 33, chat: 57, ask: 81 };
/** The line's y: lower the higher the arcs above it rise (none, between neighbours, across a station). */
export const BASE_Y = { none: 62, near: 104, far: 150 } as const;
/** How far an arc rises above its stations' tops. */
const ARC_RISE = { near: 58, far: 110 } as const;
/** People sit this far under the line; the stage ends this far under the line (with people, without). */
export const PEER_DROP = 100;
export const STAGE_TAIL = { peers: 166, plain: 62 } as const;
export const PEER_MAX = 5;
const PEER_GAP = 13;
const farArc = (a: ClientKind, b: ClientKind): boolean => Math.abs(KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b)) > 1;

export interface RelayStation {
  kind: ClientKind;
  x: number;
  /** on: connected (or on a live link); off: not connected, or Ask off; unknown: its read is out. */
  state: "on" | "off" | "unknown";
  /** One short line under the name. */
  sub: string;
  /** How many of your sessions of this kind are on a live link. */
  sessions: number;
  /** What a session of yours of this kind holds right now (known only for a session on a link). */
  holding: string[];
}
/** A link between two of your own joined sessions: an arc above the line (a small loop when both are one kind). */
export interface RelayArc { a: ClientKind; b: ClientKind; links: LinkView[] }
/** Someone you share work with, below the line. `handle` is a person's, or `anyone`. */
export interface RelayPeer {
  handle: string;
  x: number;
  /** Where its wire leaves from: the station of your session on the link, else you. */
  from: "hub" | ClientKind;
  links: LinkView[];
  /** Pending handoffs they left for you, and ones you left for them. */
  forMe: HandoffView[];
  left: HandoffView[];
  /** A link request of theirs waits for your answer. */
  asking: boolean;
}
export interface RelayModel {
  stations: RelayStation[];
  arcs: RelayArc[];
  peers: RelayPeer[];
  /** People past PEER_MAX: they are in the lists below. */
  hidden: number;
  /** Handoffs you left for yourself: they wait on the line for your next session. */
  parked: HandoffView[];
  /** Link requests waiting for your answer. */
  asks: LinkView[];
  /** Things waiting on you, and everything else moving; null while handoffs or links are read. */
  needs: number | null;
  flight: number | null;
  /** Whether any agent is connected here; null while the connections are read. */
  connected: boolean | null;
  /** The line's y and the stage's height, in px (they follow what is drawn). */
  baseY: number;
  height: number;
}

/** Everything the picture shows, from the Relay reads (pure; the tests read it). */
export function relayModel(p: RelayProps): RelayModel {
  const me = p.me;
  const linksOk = settled(p.links), handoffsOk = settled(p.handoffs);
  const boxes = linksOk ? p.links.data : { waiting: [], open: [], mine: [], closed: [] };
  const hero = heroModel(boxes, me);
  const live = liveLinks(boxes);
  const joined = new Map<ClientKind, { n: number; branch: string | null }>(hero.kinds.map((k) => [k.kind, { n: k.sessions.length, branch: k.sessions[0]?.branch ?? null }]));

  // Stations: always the three clients, in order.
  const connOk = settled(p.grants) && settled(p.tokens);
  const here = settled(p.grants) ? grantsHere(p.grants.data, p.orgSlug) : [];
  const stations: RelayStation[] = KIND_ORDER.map((kind) => {
    const j = joined.get(kind);
    const onLink = j ? (j.n === 1 ? (kind === "code" && j.branch ? `On ${j.branch}` : "On a link") : `${j.n} sessions on links`) : null;
    if (kind === "ask") {
      const a = p.ask.data;
      if (!settled(p.ask) || !a) return { kind, x: STATION_X.ask, state: j ? "on" : "unknown", sub: onLink ?? "—", sessions: j?.n ?? 0, holding: [] };
      if (a.eligibility === "no_key") return { kind, x: STATION_X.ask, state: "off", sub: "Not set up on this server", sessions: 0, holding: [] };
      if (!a.enabled) return { kind, x: STATION_X.ask, state: "off", sub: "Off for this organization", sessions: 0, holding: [] };
      return { kind, x: STATION_X.ask, state: "on", sub: onLink ?? "On", sessions: j?.n ?? 0, holding: [] };
    }
    const mine = here.filter((g) => kindOf(g.client_name) === kind);
    const on = !!j || mine.length > 0;
    const state = on ? "on" : connOk ? "off" : "unknown";
    const sub = onLink ?? (mine.length ? used(newest(mine.map((g) => g.last_used_at))) : state === "off" ? "Not connected" : "—");
    return { kind, x: STATION_X[kind], state, sub, sessions: j?.n ?? 0, holding: [] };
  });
  // A hold of yours whose session is one on a link: its station says what it holds. Another session's kind is not
  // known (a hold carries its session id, not its client), so the rest show only in the Held now strip.
  if (settled(p.holds) && p.holds.data) {
    const kindOfSession = new Map<string, ClientKind>(hero.kinds.flatMap((k) => k.sessions.map((x) => [x.session, k.kind] as [string, ClientKind])));
    for (const r of [...p.holds.data.personal, ...p.holds.data.shared]) for (const h of r.holds) {
      const k = h.mine && h.session ? kindOfSession.get(h.session) : undefined;
      const st = k ? stations.find((x) => x.kind === k) : undefined;
      if (st && !st.holding.includes(r.resource)) st.holding.push(r.resource);
    }
  }

  // Arcs: links between two of your own JOINED sessions, one per pair of kinds.
  const arcs: RelayArc[] = hero.lines.filter((x) => !x.quiet && x.a.t === "k" && x.b.t === "k").map((x) => {
    const ks = [(x.a as { kind: ClientKind }).kind, (x.b as { kind: ClientKind }).kind].sort((m, n) => KIND_ORDER.indexOf(m) - KIND_ORDER.indexOf(n));
    return { a: ks[0], b: ks[1], links: x.links };
  });

  // People: a teammate on a live link, or at the other end of a pending handoff.
  const peers = new Map<string, RelayPeer>();
  const peer = (handle: string, from: RelayPeer["from"]): RelayPeer => {
    const k = handle.toLowerCase();
    const have = peers.get(k);
    if (have) return have;
    const made: RelayPeer = { handle, x: 0, from, links: [], forMe: [], left: [], asking: false };
    peers.set(k, made);
    return made;
  };
  for (const l of live) {
    if (l.self) continue;
    const mine: LinkSideName = same(l.requester.handle, me) ? "requester" : "recipient";
    const s = l[mine];
    const q = peer(l[mine === "requester" ? "recipient" : "requester"].handle, s.kind && s.session ? (s.kind as ClientKind) : "hub");
    q.links.push(l);
    if (waitsForMe(l, me)) q.asking = true;
  }
  const pending = handoffsOk ? p.handoffs.data.filter((h) => h.status === "pending") : [];
  const parked: HandoffView[] = [];
  for (const h of pending) {
    const mineOut = same(h.sender, me), mineIn = same(h.recipient, me);
    if (mineOut && mineIn) parked.push(h);
    else if (mineIn) peer(h.sender, "hub").forMe.push(h);
    else if (mineOut) peer(h.recipient, "hub").left.push(h);
    // Someone else's handoff for anyone is in the list below; it is not between you and them.
  }
  const rank = (q: RelayPeer) => (q.asking ? 0 : q.forMe.length ? 1 : q.links.length ? 2 : 3);
  const all = [...peers.values()].sort((a, b) => rank(a) - rank(b) || a.handle.localeCompare(b.handle));
  const shown = all.slice(0, PEER_MAX);
  // Left to right by where each wire leaves from (you first, then the stations in order), so wires from different
  // origins never cross; each as near under its origin as the ones before it allow.
  const originX = (q: RelayPeer) => (q.from === "hub" ? HUB_X : STATION_X[q.from]);
  const row = [...shown].sort((a, b) => originX(a) - originX(b) || rank(a) - rank(b) || a.handle.localeCompare(b.handle));
  row.forEach((q, i) => { q.x = Math.max(q.from === "hub" ? HUB_X + 9 : STATION_X[q.from], i ? row[i - 1].x + PEER_GAP : 9); });
  for (let i = row.length - 1; i >= 0; i--) row[i].x = Math.min(row[i].x, i < row.length - 1 ? row[i + 1].x - PEER_GAP : 91);

  const asks = live.filter((l) => waitsForMe(l, me));
  const known = linksOk && handoffsOk;
  const left = pending.filter((h) => same(h.sender, me) && !same(h.recipient, me)).length;
  const baseY = arcs.some((a) => a.a !== a.b && farArc(a.a, a.b)) ? BASE_Y.far : arcs.length ? BASE_Y.near : BASE_Y.none;
  return {
    stations, arcs, peers: row, hidden: all.length - shown.length, parked, asks,
    needs: known ? handoffsForMe(p.handoffs.data, me).length + asks.length : null,
    flight: known ? live.length - asks.length + left : null,
    connected: connOk ? here.length > 0 || p.tokens.data.length > 0 || hero.kinds.length > 0 : hero.kinds.length > 0 ? true : null,
    baseY, height: baseY + (row.length ? STAGE_TAIL.peers : STAGE_TAIL.plain),
  };
}

/** What needs you and what else is moving, in words: `[the first sentence, the quiet second one]`. */
export function relayStatusWords(needs: number, flight: number): [string, string] {
  if (!needs && !flight) return ["Nothing is moving between your sessions.", ""];
  const a = needs ? `${plural(needs, "thing")} ${needs === 1 ? "needs" : "need"} you.` : "Nothing needs you.";
  const b = flight ? (needs ? `${flight} more ${flight === 1 ? "is" : "are"} in flight.` : `${plural(flight, "thing")} ${flight === 1 ? "is" : "are"} in flight.`) : "";
  return [a, b];
}

// ── the sessions line: its markup ────────────────────────────────────────────
const BTN_SM = "padding:5px 11px;border-radius:8px;font-size:12px;white-space:nowrap";
const ACCENT_SM = `${BTN_SM};background:var(--accent);color:var(--accent-fg);font-weight:600`;
const OUTLINE_SM = `${BTN_SM};border:1px solid var(--border-strong);font-weight:500;color:var(--fg-70)`;

/** A link's notes, in a few words, with how many wait for you. */
function notesWords(l: LinkView): string {
  const pv = l.preview;
  if (!pv) return "";
  const n = pv.notes ? plural(pv.notes, "note") : "no notes yet";
  return pv.waiting > 0 ? `${n}, ${pv.waiting} new` : n;
}

/** What is between you and a peer, most pressing first: the words under their name and where the node opens. */
function peerWhat(q: RelayPeer, me: string): { words: string; href: string; hot: boolean; all: string[] } {
  const asking = q.links.find((l) => waitsForMe(l, me));
  const open = q.links.filter((l) => l.state === "open");
  const sent = q.links.filter((l) => l.state !== "open" && l !== asking);
  const bits: { words: string; href: string; hot: boolean }[] = [];
  if (asking) bits.push({ words: "Asks to link", href: `#links/${asking.id}`, hot: true });
  if (q.forMe.length) bits.push({ words: q.forMe.length === 1 ? `#${q.forMe[0].id} for you` : `${q.forMe.length} handoffs for you`, href: q.forMe.length === 1 ? `#handoffs/${q.forMe[0].id}` : "#handoffs", hot: true });
  if (open.length) bits.push({ words: open.length === 1 ? `Link #${open[0].id}` : `${open.length} links`, href: open.length === 1 ? `#links/${open[0].id}` : "#links", hot: false });
  if (sent.length) bits.push({ words: sent.length === 1 ? `Link #${sent[0].id} ${sent[0].state === "draft" ? "draft" : "requested"}` : `${sent.length} link requests`, href: sent.length === 1 ? `#links/${sent[0].id}` : "#links", hot: false });
  if (q.left.length) bits.push({ words: q.left.length === 1 ? `#${q.left[0].id} not picked up` : `${q.left.length} not picked up`, href: q.left.length === 1 ? `#handoffs/${q.left[0].id}` : "#handoffs", hot: false });
  const top = bits[0] ?? { words: "", href: "#relay", hot: false };
  return { ...top, all: bits.map((b) => b.words) };
}

/** A peer's wire: a link's moving dots win over a handoff's dashes; the accent when it waits on you. */
function peerWire(q: RelayPeer): string {
  if (q.links.some((l) => l.state === "open")) return "is-link is-live";
  if (q.forMe.length) return "is-handoff is-hot";
  if (q.links.length) return `is-link is-wait${q.asking ? " is-hot" : ""}`;
  return "is-handoff";
}

const ST_R = 19; // half a station's icon, so wires leave from its edge

export function relayMap(p: RelayProps, m: RelayModel = relayModel(p)): string {
  const persons = p.persons ?? [];
  const H = m.height, BASE = m.baseY, PEER = m.baseY + PEER_DROP;
  const at = (x: number, y: number) => `left:${x}%;top:${y}px`;
  const sx = (x: number) => (x * 10).toFixed(0);

  // Wires: the line itself, an arc per pair of linked kinds, a drop to each peer.
  const lastX = STATION_X[KIND_ORDER[KIND_ORDER.length - 1]];
  const wires: string[] = [`<path class="cnpy-relay-wire is-base" d="M${sx(HUB_X)} ${BASE}H${sx(lastX)}"/>`];
  const arcChips: string[] = [];
  for (const a of m.arcs) {
    const loop = a.a === a.b;
    const xa = STATION_X[a.a], xb = STATION_X[a.b];
    const rise = !loop && farArc(a.a, a.b) ? ARC_RISE.far : ARC_RISE.near;
    const y0 = BASE - ST_R, top = y0 - rise;
    const [x0, x1] = loop ? [xa * 10 - 12, xa * 10 + 12] : [xa * 10, xb * 10];
    const [c0, c1] = loop ? [xa * 10 - 70, xa * 10 + 70] : [x0, x1];
    const liveNow = a.links.some((l) => l.state === "open");
    wires.push(`<path class="cnpy-relay-wire is-link ${liveNow ? "is-live" : "is-wait"}" data-relay-arc="${a.a}-${a.b}" d="M${x0} ${y0}C${c0} ${top} ${c1} ${top} ${x1} ${y0}"/>`);
    const one = a.links.length === 1 ? a.links[0] : null;
    const between = loop ? `two ${CLIENT_WORD[a.a]} sessions` : `${CLIENT_WORD[a.a]} and ${CLIENT_WORD[a.b]}`;
    const waiting = a.links.reduce((n, l) => n + (l.preview?.waiting ?? 0), 0);
    const inner = one
      ? `<span class="cnpy-relay-num">#${one.id}</span>${one.topic.kind === "person" ? "" : `<span>${capFirst(linkTopicHtml(one))}</span>`}${notesWords(one) ? `<span class="cnpy-relay-chip-q">${esc(notesWords(one))}</span>` : ""}`
      : `<span>${a.links.length} links</span>${waiting ? `<span class="cnpy-relay-chip-q">${waiting} new</span>` : ""}`;
    const label = one ? `Link #${one.id} between your ${between}${notesWords(one) ? `: ${notesWords(one)}` : ""}` : `${a.links.length} links between your ${between}`;
    arcChips.push(`<a class="cnpy-relay-chip" data-relay-arcchip="${a.a}-${a.b}" href="${one ? `#links/${one.id}` : "#links"}" aria-label="${attr(label)}" style="${loop ? at(xa - 4, Math.round(y0 - rise * 0.75) - 8) : at((xa + xb) / 2, Math.round(y0 - rise * 0.75))};border-radius:8px">${inner}</a>`); // a loop's chip sits left of its station, clear of an arc that leaves it
  }
  for (const q of m.peers) {
    const ox = q.from === "hub" ? HUB_X : STATION_X[q.from];
    const y0 = BASE + ST_R, y1 = PEER - 20, ym = Math.round((y0 + y1) / 2) + 8;
    wires.push(`<path class="cnpy-relay-wire ${peerWire(q)}" data-relay-wire="${attr(q.handle)}" d="M${sx(ox)} ${y0}C${sx(ox)} ${ym} ${sx(q.x)} ${ym} ${sx(q.x)} ${y1}"/>`);
  }

  const hub = `<div class="cnpy-relay-hub" aria-hidden="true" style="${at(HUB_X, BASE)}"><span class="cnpy-relay-you">You</span>${personChip(personOf(persons, p.me), 30, p.me || "?")}</div>`;

  const stations = m.stations.map((s) => {
    const word = s.kind === "ask" ? "Ask Trov" : CLIENT_WORD[s.kind];
    const inner = `<span class="cnpy-relay-st-ico" style="border-radius:8px">${clientIcon(s.kind)}</span><span class="cnpy-relay-st-txt"><span class="cnpy-relay-st-name">${esc(word)}</span><span class="cnpy-relay-st-sub">${esc(s.sub)}</span>${s.holding.length ? `<span class="cnpy-relay-st-hold" data-relay-st-hold>Holds ${esc(s.holding[0])}${s.holding.length > 1 ? ` +${s.holding.length - 1}` : ""}</span>` : ""}</span>`;
    const base = `class="cnpy-relay-st is-${s.state}" data-relay-station="${s.kind}" data-sessions="${s.sessions}" style="${at(s.x, BASE)}"`;
    if (s.state === "off" && s.kind !== "ask") return `<button type="button" data-act="goSettings" ${base} aria-label="${attr(`${word}: not connected. Connect it in Settings.`)}">${inner}</button>`;
    if (s.state === "on" && s.kind === "ask") return `<button type="button" data-act="goAsk" ${base} title="Ask Trov asks you before it sends or joins" aria-label="${attr(`Ask Trov: ${s.sub}. Open Ask.`)}">${inner}</button>`;
    return `<div ${base}>${inner}</div>`;
  }).join("");

  const parked = m.parked.length
    ? `<a class="cnpy-relay-chip is-hot" data-relay-parked="${m.parked.length}" href="${m.parked.length === 1 ? `#handoffs/${m.parked[0].id}` : "#handoffs"}" aria-label="${attr(m.parked.length === 1 ? `Handoff #${m.parked[0].id} waits for your next session` : `${m.parked.length} handoffs wait for your next session`)}" style="${at((HUB_X + STATION_X.code) / 2, BASE)};border-radius:8px">${m.parked.length === 1 ? `Handoff <span class="cnpy-relay-num">#${m.parked[0].id}</span> is waiting` : `${m.parked.length} handoffs waiting`}</a>`
    : "";

  const peers = m.peers.map((q) => {
    const what = peerWhat(q, p.me);
    const name = nameOf(persons, q.handle);
    const face = q.handle === "anyone" ? anyoneAvatar(28) : personChip(personOf(persons, q.handle), 28, q.handle);
    return `<a class="cnpy-relay-peer${what.hot ? " is-hot" : ""}" data-relay-peer="${attr(q.handle)}" data-from="${q.from}" href="${what.href}" aria-label="${attr(`${name}: ${what.all.join("; ")}.`)}" style="${at(q.x, PEER)}">${face}<span class="cnpy-relay-peer-name">${esc(q.handle === "anyone" ? "Anyone" : firstName(persons, q.handle))}</span><span class="cnpy-relay-peer-what">${esc(what.words)}${what.all.length > 1 ? ` <span class="cnpy-relay-peer-more">+${what.all.length - 1}</span>` : ""}</span></a>`;
  }).join("");

  // A request waiting for you: its answer sits under the picture, never on it.
  const dis = p.busy ? " disabled" : "";
  const asks = m.asks.map((l) => {
    const from = l.requester.handle;
    const about = l.topic.kind === "person" ? "with you" : `about ${linkTopicHtml(l)}`;
    return `<div class="cnpy-relay-ask" data-relay-ask="${l.id}">${personChip(personOf(persons, from), 22, from)}<span class="cnpy-relay-ask-t"><b>${esc(nameOf(persons, from))}</b> asks to link ${about}${l.reason ? `<span class="cnpy-relay-ask-why">${esc(l.reason)}</span>` : ""}</span><span class="cnpy-relay-ask-acts"><button type="button" data-act="linkDecline" data-arg="${l.id}" class="cnpy-outlinebtn" style="${OUTLINE_SM}"${dis}>Decline</button><button type="button" data-act="linkAccept" data-arg="${l.id}" class="cnpy-accentbtn" style="${ACCENT_SM}"${dis}>Accept</button></span></div>`;
  }).join("");

  const sample = (cls: string) => `<svg class="cnpy-relay-key" width="26" height="6" viewBox="0 0 26 6" aria-hidden="true" focusable="false"><path class="cnpy-relay-wire ${cls}" d="M1 3H25"/></svg>`;
  const tokens = settled(p.tokens) && p.tokens.data.length
    ? `<span class="cnpy-relay-tokens">${plural(p.tokens.data.length, "access token")}${newest(p.tokens.data.map((t) => t.last_used_at)) ? `, ${used(newest(p.tokens.data.map((t) => t.last_used_at))).toLowerCase()}` : ""}</span>`
    : "";
  const foot = m.connected === false
    ? `<div class="cnpy-relay-mapfoot is-none" data-relay-noconn><span class="cnpy-relay-none"><b>No agent connected yet.</b> Connect Claude Code or Claude.ai, and its sessions can send and pick up handoffs and join links.</span><button type="button" data-act="goSettings" class="cnpy-accentbtn" style="${ACCENT_SM};padding:7px 14px">Connect an agent</button></div>`
    : `<div class="cnpy-relay-mapfoot"><span class="cnpy-relay-legend"><span>${sample("is-link")}A link, live</span><span>${sample("is-handoff")}A handoff, waiting</span>${m.hidden > 0 ? `<span data-relay-hidden>+${m.hidden} more in the lists below</span>` : ""}</span><span class="cnpy-relay-conn">${tokens}<button type="button" data-act="goSettings" class="cnpy-link cnpy-relay-manage">Manage connections</button></span></div>`;

  const said = [
    `You and your agents: ${m.stations.map((s) => `${s.kind === "ask" ? "Ask Trov" : CLIENT_WORD[s.kind]} (${s.sub})`).join(", ")}.`,
    m.arcs.length ? `${plural(m.arcs.reduce((n, a) => n + a.links.length, 0), "link")} between your own sessions.` : "",
    m.parked.length ? `${plural(m.parked.length, "handoff")} waiting for your next session.` : "",
    m.peers.length ? `Shared with ${m.peers.map((q) => nameOf(persons, q.handle)).join(", ")}.` : "",
  ].filter(Boolean).join(" ");

  return `<section${surface("", { cls: "cnpy-relay-map" })} data-relay-map data-peers="${m.peers.length}" data-arcs="${m.arcs.length}" aria-label="${attr(said)}">
      <div class="cnpy-relay-scroll"><div class="cnpy-relay-stage" style="height:${H}px">
        <svg class="cnpy-relay-wires" viewBox="0 0 1000 ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${wires.join("")}</svg>
        ${hub}${stations}${arcChips.join("")}${parked}${peers}
      </div></div>
      ${relayHoldsStrip(p)}
      ${asks ? `<div class="cnpy-relay-asks">${asks}</div>` : ""}
      ${foot}
    </section>`;
}

// ── Held now: what agent sessions hold right now ─────────────────────────────
export const HOLD_CHIPS = 5;

/** The resources with something live on them (a hold, or a wait of yours), yours first, then the org's; most held
 *  first in each. Null while the board is read. */
export function relayHeld(board: HoldsBoard | null): HoldResourceView[] | null {
  if (!board) return null;
  const busy = (r: HoldResourceView) => r.holds.length > 0 || r.mine_waiting.length > 0;
  const order = (a: HoldResourceView, b: HoldResourceView) => b.holds.length - a.holds.length || a.resource.localeCompare(b.resource);
  return [...board.personal.filter(busy).sort(order), ...board.shared.filter(busy).sort(order)];
}

/** Who holds a resource, in a few words: "your session", "2 of your sessions", "Jonas", "Jonas and 1 more". */
function holdersWords(r: HoldResourceView, persons: PersonSummary[]): string {
  if (!r.holds.length) return "free";
  const mine = r.holds.filter((h) => h.mine).length;
  if (mine === r.holds.length) return mine === 1 ? "your session" : `${mine} of your sessions`;
  const first = r.holds.find((h) => !h.mine)!;
  const rest = r.holds.length - 1;
  return `${firstName(persons, first.holder)}${rest ? ` and ${rest} more` : ""}`;
}

const HOLD_ICO = `<svg class="cnpy-relay-hold-ico" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><rect x="1.5" y="5" width="9" height="6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3.5 5V3.6a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`;

/** The strip under the picture. "—" while unread, never a guessed nothing. */
export function relayHoldsStrip(p: Pick<RelayProps, "holds" | "persons" | "now">): string {
  const persons = p.persons ?? [];
  const now = p.now ?? Date.now();
  const board = settled(p.holds) ? p.holds.data : null;
  const held = relayHeld(board);
  const n = settled(p.holds) ? holdsLiveCount(board) : null;
  const open = `<button type="button" data-act="goHolds" class="cnpy-link cnpy-relay-manage">Open holds</button>`;
  const head = `<span class="cnpy-relay-holds-h">Held now</span>`;
  if (held === null || n === null) {
    return `<div class="cnpy-relay-holds" data-relay-holds="unknown">${head}<span class="cnpy-relay-holds-none">—</span>${open}</div>`;
  }
  const off = board && !board.agents ? `<span class="cnpy-relay-holds-none" data-relay-holds-off>Agents can't take holds in this organization.</span>` : "";
  if (!held.length) {
    return `<div class="cnpy-relay-holds" data-relay-holds="0">${head}<span class="cnpy-relay-holds-none">Nothing is held right now.</span>${off}${open}</div>`;
  }
  const chips = held.slice(0, HOLD_CHIPS).map((r) => {
    const ends = r.holds.length ? r.holds.map((h) => h.expires_at).sort()[0] : null;
    const bits = [
      holdersWords(r, persons),
      r.capacity > 1 ? `${r.holds.length} of ${r.capacity}` : "",
      ends ? `ends ${holdEndsIn(ends, now)}` : "",
      r.mine_waiting.length ? "you wait" : "",
      r.waiting > r.mine_waiting.length ? `${r.waiting - r.mine_waiting.length} waiting` : "",
    ].filter(Boolean);
    const hot = r.mine_waiting.length > 0 && r.holds.length > 0;
    const label = `${r.resource}${r.scope === "shared" ? ", shared with the organization" : ", on your machine"}: ${bits.join(", ")}`;
    return `<a class="cnpy-relay-hold${hot ? " is-hot" : ""}" data-relay-hold="${attr(r.resource)}" data-scope="${r.scope}" href="#holds" aria-label="${attr(label)}" style="border-radius:8px">${HOLD_ICO}<span class="cnpy-relay-code">${esc(r.resource)}</span>${r.scope === "shared" ? `<span class="cnpy-relay-hold-scope">shared</span>` : ""}<span class="cnpy-relay-hold-q">${esc(bits.join(" · "))}</span></a>`;
  }).join("");
  const more = held.length > HOLD_CHIPS ? `<span class="cnpy-relay-holds-none">+${held.length - HOLD_CHIPS} more</span>` : "";
  return `<div class="cnpy-relay-holds" data-relay-holds="${n}">${head}<span class="cnpy-relay-holds-list">${chips}${more}</span>${off}${open}</div>`;
}

// ── the two lists: every row is a pass, from someone to someone ──────────────
export const RELAY_ROWS = 4;

/** Which live links and pending handoffs sit on the same branch (lower-cased), so each side can name the other. */
export function relayBranches(handoffs: readonly HandoffView[], links: readonly LinkView[]): Map<string, { handoffs: HandoffView[]; links: LinkView[] }> {
  const map = new Map<string, { handoffs: HandoffView[]; links: LinkView[] }>();
  const slot = (b: string) => { const k = b.trim().toLowerCase(); let s = map.get(k); if (!s) { s = { handoffs: [], links: [] }; map.set(k, s); } return s; };
  for (const h of handoffs) if (h.status === "pending" && h.context?.branch?.trim()) slot(h.context.branch).handoffs.push(h);
  for (const l of links) for (const b of linkBranches(l)) slot(b).links.push(l);
  return map;
}
const linkBranches = (l: LinkView): string[] =>
  [...new Set([l.topic.kind === "branch" ? l.topic.ref : "", l.requester.branch ?? "", l.recipient.branch ?? ""].map((b) => b.trim()).filter(Boolean))];

const ARROW = `<svg class="cnpy-relay-pass-to" width="22" height="8" viewBox="0 0 22 8" aria-hidden="true" focusable="false"><path d="M1 4h15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="3 2.4"/><path d="M15.5 1l4 3-4 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const DOTS = (open: boolean) => `<svg class="cnpy-relay-pass-to${open ? " is-live" : ""}" width="22" height="8" viewBox="0 0 22 8" aria-hidden="true" focusable="false">${[3, 8.3, 13.6, 19].map((x) => `<circle cx="${x}" cy="4" r="1.3" fill="currentColor"/>`).join("")}</svg>`;
const code = (t: string) => `<span class="cnpy-relay-code">${esc(t)}</span>`;

interface RowCtx { me: string; persons: PersonSummary[]; busy: boolean; branches: Map<string, { handoffs: HandoffView[]; links: LinkView[] }> }

/** The pending handoffs in row order: for you (newest first), then for anyone, then the ones you left. */
export function relayHandoffRows(handoffs: readonly HandoffView[], me: string): HandoffView[] {
  const pend = handoffs.filter((h) => h.status === "pending");
  const byNew = (a: HandoffView, b: HandoffView) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : b.id - a.id);
  const mine = pend.filter((h) => same(h.recipient, me)).sort(byNew);
  const anyone = pend.filter((h) => h.recipient === "anyone" && !same(h.sender, me)).sort(byNew);
  const left = pend.filter((h) => same(h.sender, me) && !same(h.recipient, me)).sort(byNew);
  return [...mine, ...anyone, ...left];
}

function handoffRow(h: HandoffView, c: RowCtx): string {
  const forMe = same(h.recipient, c.me), fromMe = same(h.sender, c.me);
  const face = (handle: string) => (handle === "anyone" ? anyoneAvatar(20) : personChip(personOf(c.persons, handle), 20, handle));
  const who = (handle: string) => (same(handle, c.me) ? "you" : handle === "anyone" ? "anyone" : firstName(c.persons, handle));
  const between = forMe && fromMe ? "You left it for your next session" : forMe ? `From ${who(h.sender)}` : fromMe ? `You left it for ${who(h.recipient)}` : `From ${who(h.sender)}, for anyone`;
  const branch = h.context?.branch?.trim() ?? "";
  const shared = branch ? (c.branches.get(branch.toLowerCase())?.links ?? []) : [];
  const next = h.context?.next?.find((n) => n.trim()) ?? "";
  const side = forMe ? `<span class="cnpy-relay-for">For you</span>` : fromMe ? "Not picked up" : "Open to anyone";
  return `<div class="cnpy-relay-row${forMe ? " is-hot" : ""} ${HITBOX}" data-relay-handoff="${h.id}">
      <span class="cnpy-relay-pass" title="${attr(`${capFirst(who(h.sender))} to ${who(h.recipient)}`)}">${face(h.sender)}${ARROW}${face(h.recipient)}</span>
      <span class="cnpy-relay-rmain">
        <span class="cnpy-relay-rtitle"><span class="cnpy-relay-num">#${h.id}</span> ${esc(firstLine(h.body))}</span>
        <span class="cnpy-relay-rmeta">${esc(between)}${branch ? ` · ${code(branch)}` : ""} · ${esc(relTime(h.created_at))}${h.prompt ? " · with a prompt" : ""}</span>
        ${next ? `<span class="cnpy-relay-rnote"><b>Next</b> ${esc(next)}</span>` : ""}
        ${shared.length ? `<span class="cnpy-relay-shared" data-relay-shared>${shared.length === 1 ? `Link #${shared[0].id} is live on this branch` : `${shared.length} links are live on this branch`}</span>` : ""}
      </span>
      <span class="cnpy-relay-rside">${side}</span>
      ${hitArea("openHandoff", String(h.id), `Handoff #${h.id}: ${firstLine(h.body)}. ${between}.`)}
    </div>`;
}

function linkRow(l: LinkView, c: RowCtx): string {
  const asking = waitsForMe(l, c.me);
  const left = sideAsClient(l, "requester", c.me, c.persons), right = sideAsClient(l, "recipient", c.me, c.persons);
  const from = firstName(c.persons, l.requester.handle);
  const title = asking ? `${esc(from)} asks to link ${l.topic.kind === "person" ? "with you" : `about ${linkTopicHtml(l)}`}`
    : capFirst(l.topic.kind === "person" ? linkAboutHtml(l, c.me, c.persons) : linkTopicHtml(l));
  // A side of yours no session has joined reads as that, not as a bare "not joined".
  const sideHtml = (side: LinkSideName, x: { html: string }) => (same(l[side].handle, c.me) && !l[side].kind ? "a session of yours, not joined yet" : x.html);
  const pv = l.preview;
  const note = pv?.last ? `<span class="cnpy-relay-rnote"><b>${esc(capFirst(noteWho(pv.last, c.me, c.persons)))}</b> ${esc(pv.last.excerpt)} <span class="cnpy-relay-when">${esc(relTime(pv.last.created_at))}</span></span>` : "";
  const shared = [...new Map(linkBranches(l).flatMap((b) => c.branches.get(b.toLowerCase())?.handoffs ?? []).map((h) => [h.id, h])).values()];
  const dis = c.busy ? " disabled" : "";
  const side = asking
    ? `<span class="cnpy-relay-acts"><button type="button" data-act="linkDecline" data-arg="${l.id}" class="cnpy-outlinebtn cnpy-hitctl" style="${OUTLINE_SM}"${dis}>Decline</button><button type="button" data-act="linkAccept" data-arg="${l.id}" class="cnpy-accentbtn cnpy-hitctl" style="${ACCENT_SM}"${dis}>Accept</button></span>`
    : pv && pv.waiting > 0 ? `<span class="cnpy-relay-for" data-relay-new>${pv.waiting} new</span>` : linkMark(l.state);
  const label = `Link #${l.id}: ${asking ? `${from} asks to link with you` : `${left.text} and ${right.text}`}`;
  return `<div class="cnpy-relay-row${asking ? " is-hot" : ""} ${HITBOX}" data-relay-link="${l.id}" data-state="${l.state}">
      <span class="cnpy-relay-pass" title="${attr(`${left.text} and ${right.text}`)}">${left.face}${DOTS(l.state === "open")}${right.face}</span>
      <span class="cnpy-relay-rmain">
        <span class="cnpy-relay-rtitle"><span class="cnpy-relay-num">#${l.id}</span> ${title}</span>
        <span class="cnpy-relay-rmeta">${capFirst(sideHtml("requester", left))} and ${sideHtml("recipient", right)}${l.reason ? ` · ${esc(l.reason)}` : ""}</span>
        ${note}
        ${shared.length ? `<span class="cnpy-relay-shared" data-relay-shared>${shared.length === 1 ? `Handoff #${shared[0].id} waits on this branch` : `${shared.length} handoffs wait on this branch`}</span>` : ""}
      </span>
      <span class="cnpy-relay-rside">${side}</span>
      ${hitArea("openLink", String(l.id), label)}
    </div>`;
}

const skRows = (n: number): string => Array.from({ length: n }, (_, i) =>
  `<div class="cnpy-relay-row is-sk" aria-hidden="true"><span class="cnpy-relay-pass">${skBox(20, 20)}${skBox(20, 20)}</span><span class="cnpy-relay-rmain">${skLine(["72%", "58%", "66%"][i % 3], 13.5, 1.4)}${skLine(["44%", "52%", "38%"][i % 3], 12, 1.5)}</span></div>`).join("");

export const RELAY_EMPTY = {
  handoffs: "Nothing is waiting. When a session stops mid-task, its handoff shows here until the next one picks it up.",
  links: "No live links. Link two of your sessions and they leave each other notes while the work overlaps.",
} as const;

function column(o: { key: "handoffs" | "links"; title: string; what: string; newAct: string; newLabel: string; openAct: string; more: string; load: Load<unknown>; rows: string[]; empty: string }): string {
  const reading = !settled(o.load) && o.rows.length === 0 && o.load.status !== "error";
  const body = reading ? skRows(3)
    : o.load.status === "error" && o.rows.length === 0 ? `<div class="cnpy-relay-empty" data-relay-error>Couldn't load ${o.title.toLowerCase()}.</div>`
    : o.rows.length ? o.rows.slice(0, RELAY_ROWS).join("")
    : `<div class="cnpy-relay-empty" data-relay-empty="${o.key}">${esc(o.empty)}</div>`;
  const over = o.rows.length - RELAY_ROWS;
  return `<section data-relay-col="${o.key}"${surface("", { cls: "cnpy-relay-col" })} aria-labelledby="relay-${o.key}-h">
      <div class="cnpy-relay-colh"><div class="cnpy-relay-colt"><h2 id="relay-${o.key}-h">${esc(o.title)}</h2><p>${esc(o.what)}</p></div><button type="button" data-act="${o.newAct}" class="cnpy-outlinebtn cnpy-relay-new" style="${OUTLINE_SM}">${esc(o.newLabel)}</button></div>
      <div class="cnpy-relay-rows">${body}</div>
      <button type="button" data-act="${o.openAct}" class="cnpy-relay-more">${over > 0 ? `${over} more. ` : ""}${esc(o.more)} <span aria-hidden="true">→</span></button>
    </section>`;
}

export function relayLists(p: RelayProps): string {
  const live = settled(p.links) ? liveCardOrder(p.links.data, p.me) : [];
  const pending = relayHandoffRows(p.handoffs.data, p.me);
  const c: RowCtx = { me: p.me, persons: p.persons ?? [], busy: !!p.busy, branches: relayBranches(pending, live.filter((l) => l.state === "open")) };
  return `<div class="cnpy-relay-cols">
      ${column({ key: "handoffs", title: "Handoffs", what: "For whoever picks it up later", newAct: "newHandoff", newLabel: "New handoff", openAct: "goHandoffs", more: "All handoffs and history", load: p.handoffs, rows: pending.map((h) => handoffRow(h, c)), empty: RELAY_EMPTY.handoffs })}
      ${column({ key: "links", title: "Links", what: "Two sessions at once, leaving each other notes", newAct: "linkStartOpen", newLabel: "Start a link", openAct: "goLinks", more: "All links and past links", load: p.links, rows: live.map((l) => linkRow(l, c)), empty: RELAY_EMPTY.links })}
    </div>`;
}

export function relayView(p: RelayProps): string {
  const m = relayModel(p);
  const words = m.needs === null || m.flight === null ? null : relayStatusWords(m.needs, m.flight);
  const status = words
    ? `<h2 class="cnpy-relay-status" data-relay-needs="${m.needs}" data-relay-flight="${m.flight}">${esc(words[0])}${words[1] ? ` <span class="is-quiet">${esc(words[1])}</span>` : ""}</h2>${!m.needs && !m.flight ? `<p class="cnpy-relay-lead">${esc(RELAY_LEAD)}</p>` : ""}`
    : `<h2 class="cnpy-relay-status is-reading" aria-busy="true"><span class="cnpy-sr">Reading Relay…</span><span aria-hidden="true">${skLine(280, 22, 1.25)}</span></h2>`;
  return `<div data-screen-label="Relay" class="cnpy-relay-shell"><div class="cnpy-relay">
      ${status}
      ${relayMap(p, m)}
      ${relayLists(p)}
    </div></div>`;
}
