// My Work — ported from the Claude Design `Canopy Restyled.dc.html` (the My Work
// bento). Trov's own fonts and vocabulary; the design's layout.
//
// Purely presentational: every tile takes pre-read data and renders to an HTML
// string. Interactions dispatch via data-act / data-arg in main.ts. Every tile is
// built on a read the app already has (My Work's DTO, the feed, handoffs, docs,
// artifacts, the Review counts) — nothing here invents a number: a slice that has
// not landed reads "Loading…", and one that failed says so.
//
// My Work is the PERSONAL page (the owner, 2026-10-18: it stays beside Home): your brief,
// your tickets, your sessions, your docs and the handoffs left for you. It does not repeat
// Home or Repo: the Repo tile is gone (Repo has it, Home lists the repositories), and the
// review queue is ONE line that opens Review with its count (Review is where verdicts are given).

import type { MyWorkTicket } from "@shared/dashboard";
import { TICKET_STATUS_LABEL } from "@shared/tickets-core";
import { ticketStatusIcon, kindMark, aiMark } from "./marks";
import type { HandoffView } from "@shared/handoffs";
import { CONNECT_AGENT, emptyLayout, skeleton, skBar, skLine, skList, skW, type EmptyAction } from "./skeleton";
import { esc, attr, relTime, surface } from "./ui";
import { AI_BRIEF_CITES_MAX, AI_BRIEF_LINE_MAX, AI_BRIEF_NEXT_MAX, AI_BRIEF_WHY_MAX, AI_NEXT_GROUP, aiItemRef, type AiBrief, type AiBriefNextItem, type AiLine } from "@shared/ai-core";
import { AI_EMPTY, AI_TIP, aiByline, aiCapped, aiCite, aiCites, aiDay, aiEmpty, aiFeedback, aiWrongBtn } from "./ai-ui";

/** A slice's readiness, collapsed to what a tile needs to say. */
export type MwLoad = "pending" | "ok" | "error";

/**
 * THE definition of "handoffs waiting on me" — the sidebar's Relay badge and My
 * Work's Your sessions tile both count this, so they can never disagree: PENDING
 * handoffs whose recipient is me (case-insensitive, like persons.handle). A
 * handoff I sent to MYSELF counts — handing off to your own fresh session is the
 * common case. One addressed to `anyone` does not: any session in the org can
 * claim it, so it is not waiting on me in particular (the Relay screen has it).
 */
export function handoffsForMe(handoffs: readonly HandoffView[], me: string): HandoffView[] {
  const m = me.toLowerCase();
  return m ? handoffs.filter((h) => h.status === "pending" && h.recipient.toLowerCase() === m) : [];
}

// ── shared tile anatomy ──────────────────────────────────────────────────────
// A tile: a surface card (ui.ts `surface()`), 14px title row with a quiet "→" link on the right, an
// optional one-line summary, then hairline-separated rows.
const TILE = "min-width:0;display:flex;flex-direction:column;overflow:hidden";
const ROW = "display:flex;align-items:flex-start;gap:12px;width:100%;text-align:left;padding:10px 16px;border-top:1px solid var(--border)";
const META = "display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:3px;font-size:13px;color:var(--fg-40)";
const ROW_TITLE = "display:block;font-size:14px;font-weight:500;color:var(--fg);line-height:1.4;text-wrap:pretty";
const ARROW = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M13 6l6 6-6 6"></path></svg>`;
const CHEV = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-40)" stroke-width="1.8" style="flex:none;margin-top:4px"><path d="M9 6l6 6-6 6"></path></svg>`;

const dot = (color: string, extra = ""): string =>
  `<span style="width:7px;height:7px;border-radius:50%;background:${color};flex:none${extra}"></span>`;
const sep = `<span>·</span>`;

/** Tile header: title (+ an optional trailing bit, e.g. the repo name) and a quiet link. */
function tileHead(title: string, link: { act: string; label: string; arg?: string } | null, trail = ""): string {
  const go = link
    ? `<button data-act="${attr(link.act)}"${link.arg ? ` data-arg="${attr(link.arg)}"` : ""} class="mw-more" style="display:inline-flex;align-items:center;gap:4px;font-size:13px;color:var(--fg-40);white-space:nowrap;padding:0">${esc(link.label)}${ARROW}</button>`
    : "";
  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px 0">
    <span style="display:inline-flex;align-items:baseline;gap:8px;min-width:0;white-space:nowrap"><span style="font-size:14px;font-weight:500">${title}</span>${trail}</span>${go}
  </div>`;
}
const tileSub = (html: string): string => `<div style="font-size:13px;color:var(--fg-55);padding:2px 16px 10px">${html}</div>`;
/** A tile's body when it has no rows to show (loading, failed, empty). */
const tileNote = (text: string): string => `<div style="padding:12px 16px 14px;border-top:1px solid var(--border);font-size:13px;color:var(--fg-40);line-height:1.5">${text}</div>`;
/** A tile's rows while its read is out: `n` rows in the tile's own row box (a lead
 *  label, a title line over a meta line, a trailing stamp) — so the rows that land sit
 *  where the bars were. `key` names the tile. */
interface TileRowShape { lead?: number; trail?: number; pad?: string; top?: number }
/** The tile's rows as shapes — ONE builder for the loading skeleton and the empty layout. */
function tileRows(n: number, o: TileRowShape = {}): string {
  const row = (i: number) => `<div style="display:flex;align-items:flex-start;gap:12px;padding:${o.pad ?? "10px 16px"};border-top:1px solid var(--border)">
      ${o.lead ? skBar(o.lead, 9, "margin-top:6px") : ""}
      <span class="cnpy-skcol">${skLine(skW(i), 14, 1.4)}<span style="display:block;margin-top:3px">${skLine(skW(i + 1, ["42%", "34%", "50%"]), 13, 1.5)}</span></span>
      ${o.trail ? skBar(o.trail, 9, "margin-top:6px") : ""}
    </div>`;
  return skList(n, row);
}
function tileSkeleton(key: string, n: number, o: TileRowShape = {}): string {
  return skeleton(`mw-${key}`, "Loading&hellip;", tileRows(n, o), o.top ? `padding-top:${o.top}px` : "");
}
/** A tile that has loaded and holds nothing: its one sentence (and action) where the first
 *  row goes, then the rows it will have, drawn empty (skeleton.ts `emptyLayout`). */
function tileEmpty(key: string, text: string, action: EmptyAction | null, n: number, o: TileRowShape = {}): string {
  return emptyLayout(`mw-${key}`, { text, action, plain: true, shapes: tileRows(n, o), sayStyle: "padding:12px 16px 14px;border-top:1px solid var(--border)", style: o.top ? `padding-top:${o.top}px` : "" });
}
const tile = (area: string, span: number, label: string, inner: string, extra = ""): string =>
  `<section${surface(`${TILE};--span:${span}${extra}`, { cls: "mw-tile cnpy-rise" })} data-mw="${area}" data-screen-label="My Work · ${attr(label)}">${inner}</section>`;

/** Priority keeps Trov's monochrome rule (weight, not hue, carries it). */
const PRIO_COLOR: Record<MyWorkTicket["priority"], string> = { high: "var(--fg)", normal: "var(--fg-55)", low: "var(--fg-40)" };
const prioLabel = (text: string, color: string): string =>
  `<span style="font-family:var(--label);font-size:12px;font-weight:600;color:${color};flex:none;margin-top:2px;width:44px">${esc(text)}</span>`;

// ── rows ─────────────────────────────────────────────────────────────────────

/** A ticket's due date — its sprint's — and whether it falls within the next week, or has passed. */
export interface MwDue { label: string; soon: boolean; overdue?: boolean }

/** One ticket assigned to me. The row NAVIGATES (a ticket is a D1 row on this
 *  origin, never the GitHub issue itself — ADR-007), and shows no numeric id. */
export function mwTicketRow(t: MyWorkTicket, due: MwDue | null = null, beside = false): string {
  return `<button data-act="openTicket" data-arg="${t.id}" class="mw-row${beside ? " mw-side-row" : ""}" style="${ROW}">
    ${prioLabel(t.priority === "normal" ? "Normal" : t.priority === "high" ? "High" : "Low", PRIO_COLOR[t.priority])}
    <span style="flex:1;min-width:0;display:block">
      <span${beside ? ` class="mw-side-title"${sideTip(t.title)}` : ""} style="${ROW_TITLE}">${esc(t.title)}</span>
      <span${beside ? ` class="mw-side-meta"` : ""} style="${META}">
        <span style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap">${ticketStatusIcon(t.status, 12, false)}${esc(TICKET_STATUS_LABEL[t.status])}</span>
        ${sep}<span style="white-space:nowrap">${esc(t.sprint?.label ?? "Backlog")}</span>
        ${due ? `${sep}<span style="white-space:nowrap;color:${due.overdue ? "var(--red)" : due.soon ? "var(--amber)" : "var(--fg-40)"}">${due.overdue ? "overdue" : "due"} ${esc(due.label)}</span>` : ""}
      </span>
    </span>${CHEV}
  </button>`;
}

// ── tiles ────────────────────────────────────────────────────────────────────

/** `total` = the uncapped count when `rows` is a capped read (else rows.length). */
export interface MwListSlice<T> { load: MwLoad; rows: T[]; total?: number; expanded?: boolean }

/** The design's tile height: at most this many rows until the person asks for more. */
export const MW_ROWS = 3;

// ── with Your brief (owner, BR-OWNER-2) ──────────────────────────────────────
// With the brief, Tickets for you sits in the wide slot under it (trov.css `.mw-bento-brief`) and holds TWO rows in
// fixed boxes — a two-line title, one line under it — then its "N more" line, its place kept when there is none, and
// unused rows kept empty: so the tile is one height whatever it holds, and nothing scrolls. Without the brief it is
// exactly as before.
export const MW_BESIDE_ROWS = 2;
/** A title that may not fit its two-line box: its whole text is the tooltip. */
const sideTip = (title: string, fits = 40): string => (title.length > fits ? ` data-mtip="${attr(title)}"` : "");
const sidePads = (n: number): string =>
  Array.from({ length: Math.max(0, MW_BESIDE_ROWS - n) }, () => `<div class="mw-side-row mw-side-pad" aria-hidden="true"></div>`).join("");
/** The "N more" line's place: the line itself, or kept empty. */
const sideFoot = (line: string): string => line || `<div class="mw-side-foot mw-side-foot-pad" aria-hidden="true"></div>`;
const FOOT_BTN = "padding:8px 16px;font-size:13px;color:var(--fg-40);text-align:left";
/** "Show N more" reveals only rows already loaded (N is what a click can actually
 *  show); what lies past the capped read is a link to where it lives. */
function capped<T>(sl: MwListSlice<T>, area: string, row: (x: T) => string, beyond: { act: string; label: (n: number) => string } | null = null): string {
  const shown = sl.expanded ? sl.rows : sl.rows.slice(0, MW_ROWS);
  const extra = sl.rows.length - MW_ROWS;
  const past = Math.max(0, (sl.total ?? sl.rows.length) - sl.rows.length);
  const toggle = extra > 0
    ? `<button data-act="mwMore" data-arg="${area}" class="mw-more" style="${FOOT_BTN}">${sl.expanded ? "Show less" : `Show ${extra} more`}</button>`
    : "";
  const link = beyond && past > 0 && (sl.expanded || extra <= 0)
    ? `<button data-act="${attr(beyond.act)}" class="mw-more" style="${FOOT_BTN};display:inline-flex;align-items:center;gap:4px;margin-left:auto">${esc(beyond.label(past))}${ARROW}</button>`
    : "";
  const foot = toggle || link
    ? `<div style="display:flex;align-items:center;gap:8px;border-top:1px solid var(--border);margin-top:auto">${toggle}${link}</div>`
    : "";
  return `<div class="mw-scroll" style="display:flex;flex-direction:column;flex:1">${shown.map(row).join("")}${foot}</div>`;
}

/** My Work's empty sentences — each says what the tile shows (the Guide's own words for it,
 *  render.ts `guideView` › My Work) and how the first thing gets there. */
export const MW_EMPTY = {
  tickets: "No tickets are assigned to you. Your open tickets show here, with their sprint and when it is due.",
  sessions: "Nothing recorded yet. When you finish some work with your agent, tell it \"record this session\", and what you did shows here.",
} as const;

export function ticketsTile(sl: MwListSlice<MyWorkTicket>, degraded: boolean, span: number, dueOf: (t: MyWorkTicket) => MwDue | null = () => null, beside = false): string {
  const total = Math.max(sl.total ?? 0, sl.rows.length);
  const soon = sl.rows.filter((t) => dueOf(t)?.soon).length;
  const late = sl.rows.filter((t) => dueOf(t)?.overdue).length;
  const sub = total
    ? tileSub(`${total} open${soon ? ` · <span style="color:var(--amber)">${soon} due this week</span>` : ""}${late ? ` · <span style="color:var(--red)">${late} overdue</span>` : ""}`)
    : "";
  const body = degraded ? tileNote("Couldn't load your assigned tickets right now.")
    : sl.load === "pending" ? tileSkeleton("tickets", MW_ROWS, { lead: 32 })
    // Beside the brief its empty layout draws one row, so it fits the tile's one height (`.mw-side-body`).
    : sl.rows.length === 0 ? tileEmpty("tickets", MW_EMPTY.tickets, { label: "Submit a ticket", act: "newTicket" }, beside ? 1 : 2, { lead: 32 })
    : capped(sl, "tickets", (t) => mwTicketRow(t, dueOf(t)), { act: "mwAllTickets", label: (n) => `${n} more in the queue` });
  if (beside) {
    // Two rows, then "N more in the queue" (the queue, filtered to mine), as the capped list's own link reads.
    const shown = sl.rows.slice(0, MW_BESIDE_ROWS);
    const past = total - shown.length;
    const rows = degraded || sl.load === "pending" || !sl.rows.length ? body
      : `<div class="mw-side-rows">${shown.map((t) => mwTicketRow(t, dueOf(t), true)).join("")}${sidePads(shown.length)}${sideFoot(past > 0
        ? `<button data-act="mwAllTickets" class="mw-more mw-side-foot" style="${FOOT_BTN};display:flex;align-items:center;justify-content:flex-end;gap:4px;width:100%">${esc(`${past} more in the queue`)}${ARROW}</button>`
        : "")}</div>`;
    const line = sub ? sub.replace(`<div style="`, `<div class="mw-side-sub" style="`) : `<div class="mw-side-sub" aria-hidden="true"></div>`;
    return tile("tickets", span, "Tickets for you", `${tileHead("Tickets for you", { act: "goTickets", label: "Queue" })}<div class="mw-side-body" data-side="tickets">${line}${rows}</div>`);
  }
  return tile("tickets", span, "Tickets for you", `${tileHead("Tickets for you", { act: "goTickets", label: "Queue" })}${sub}${body}`);
}

/** Your sessions: what I recorded to the Feed lately (My Work's OWN read — never the
 *  Feed screen's filtered list), then the handoffs waiting on me (`handoffsForMe`). */
/** `trov`: a session digest Trov wrote about me (Q30) — drawn with the AI mark, as everything Trov wrote. */
export interface MwSession { id: number; summaryHtml: string; brief: string | null; at: string; trov?: boolean }
export interface MwHandoff { id: number; title: string; at: string }
export function sessionsTile(sessions: MwSession[], feedLoad: MwLoad, handoffs: MwHandoff[], span: number): string {
  // The line speaks only when a handoff IS waiting — "none" is the library strip's
  // Queued handoffs cell's to say, not a second time up here.
  const sub = handoffs.length
    ? tileSub(handoffs.length === 1 ? "1 handoff waiting for a fresh session" : `${handoffs.length} handoffs waiting for a fresh session`)
    : `<div style="height:12px"></div>`;
  const rows = sessions.map((x) => `<button data-act="goFeed" class="mw-row" style="${ROW};display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px">
      <span style="min-width:0;font-size:14px;font-weight:500;color:var(--fg);line-height:1.4;text-wrap:pretty" class="cnpy-md-inline">${x.trov ? `<span data-ai="session" style="display:inline-flex;vertical-align:-1px;margin-right:6px">${aiMark(12, AI_TIP.session)}</span>` : ""}${x.summaryHtml}</span>
      <span style="font-size:13px;color:var(--fg-40);white-space:nowrap;padding-top:2px">${relTime(x.at)}</span>
      ${x.brief ? `<span style="font-size:13px;line-height:1.5;color:var(--fg-40);grid-column:span 2;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.brief)}</span>` : ""}
    </button>`).join("");
  const body = feedLoad === "pending" && sessions.length === 0 ? tileSkeleton("sessions", 2, { trail: 40 })
    : feedLoad === "error" && sessions.length === 0 ? tileNote("Couldn't load your recent sessions.")
    : sessions.length === 0 ? tileEmpty("sessions", MW_EMPTY.sessions, CONNECT_AGENT, 2, { trail: 40 })
    : rows;
  const pills = handoffs.slice(0, 1).map((h) => `<button data-act="openHandoff" data-arg="${h.id}" class="mw-handoff" style="display:flex;align-items:flex-start;gap:8px;min-width:0;width:100%;text-align:left;padding:8px 10px;border-radius:7px;background:color-mix(in srgb,var(--blue) 6%,transparent);border:1px solid color-mix(in srgb,var(--blue) 25%,transparent)">
      ${dot("var(--blue)", ";margin-top:6px")}
      <span style="min-width:0;flex:1;font-size:13px;line-height:1.45;color:var(--fg);text-wrap:pretty"><span style="font-family:var(--label);font-size:13px;font-weight:500;color:var(--blue);margin-right:8px">For you</span>${esc(h.title)}</span>
      ${CHEV}
    </button>`).join("");
  const handoffBlock = pills ? `<div style="display:flex;flex-direction:column;gap:6px;padding:10px 16px 12px;border-top:1px solid var(--border);margin-top:auto">${pills}</div>` : "";
  return tile("sessions", span, "Your sessions", `${tileHead("Your sessions", { act: "goFeed", label: "Feed" })}${sub}<div class="mw-scroll" style="display:flex;flex-direction:column">${body}</div>${handoffBlock}`);
}

// ── library strip ────────────────────────────────────────────────────────────
/** What waits in Review, as counts (the sidebar badge's own: render.ts `triageCounts` / `requestCounts`). My Work
 *  shows them as ONE line that opens Review — the queue and its verdicts are Review's, never repeated here. */
export interface MwReview { load: MwLoad; docs: number; decisions: number; prompts: number; artifacts: number; unplaced: number }
/** "5 doc changes · 4 decisions · 2 prompts": the kinds that have something waiting, in Review's order. */
export function mwReviewParts(r: Pick<MwReview, "docs" | "decisions" | "prompts" | "artifacts" | "unplaced">): string {
  const n = (k: number, one: string, many = `${one}s`) => (k ? `${k} ${k === 1 ? one : many}` : "");
  return [n(r.docs, "doc change"), n(r.decisions, "decision"), n(r.prompts, "prompt"), n(r.artifacts, "artifact"), r.unplaced ? `${r.unplaced} unplaced` : ""].filter(Boolean).join(" · ");
}
export interface MwLibrary {
  /** The review queue's one line (`MwReview`). */
  review: MwReview;
  /** "Yours" = docs whose live version you last put there (promoted or edited). */
  docs: { load: MwLoad; total: number; stale: string[] };
  artifacts: { load: MwLoad; publishedThisWeek: number; latest: { slug: string; title: string; at: string } | null };
  /** Queued handoffs: `handoffsForMe` (the badge's definition), newest first. */
  handoffs: { load: MwLoad; count: number; newest: { id: number; title: string; at: string } | null };
}
/** The strip's parts — Waiting in Review, Docs you own, Artifacts, Queued handoffs — each a title, its link and a body. */
function libraryCells(lib: MwLibrary): { review: string; docs: string; arts: string; handoffs: string } {
  const cell = (title: string, link: { act: string; label: string }, body: string): string =>
    `<div style="min-width:0;display:flex;flex-direction:column;gap:6px;padding:14px 16px">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:2px 10px"><span style="font-size:14px;font-weight:500;white-space:nowrap">${title}</span><button data-act="${link.act}" class="mw-more" style="display:inline-flex;align-items:center;gap:4px;font-size:13px;color:var(--fg-40);white-space:nowrap;padding:0">${esc(link.label)}${ARROW}</button></div>${body}</div>`;
  const line = (html: string) => `<div style="font-size:13px;color:var(--fg-55)">${html}</div>`;
  const quiet = (html: string) => `<div style="font-size:13px;color:var(--fg-40);text-wrap:pretty">${html}</div>`;
  // A cell's two lines (the count, then the quiet detail) while its read is out.
  const pending = (l: MwLoad, key: string) => (l === "pending"
    ? skeleton(`mw-lib-${key}`, "Loading&hellip;", `${skLine("38%", 13, 1.5)}<span style="display:block;margin-top:6px">${skLine("64%", 13, 1.5)}</span>`)
    : line("Couldn't load."));

  // The review queue as one line: how many wait for a verdict, by kind. The whole cell's link opens Review.
  const r = lib.review;
  const waiting = r.docs + r.decisions + r.prompts + r.artifacts;
  const review = r.load !== "ok" ? (r.load === "pending" ? pending(r.load, "review") : line("Couldn't load the review queue."))
    : waiting + r.unplaced === 0 ? `${line("Nothing is waiting")}${quiet("Doc changes, decisions, prompts and artifacts that need a verdict are counted here.")}`
    : `${line(`${waiting} waiting for a verdict`)}${quiet(esc(mwReviewParts(r)))}`;
  const d = lib.docs;
  const docs = d.load !== "ok" ? pending(d.load, "docs")
    : d.total === 0 ? `${line("No docs yet")}${quiet("Docs you promote or edit show here.")}`
    : `${line(`${d.total} doc${d.total === 1 ? "" : "s"}${d.stale.length ? ` · <span style="color:var(--amber)">${d.stale.length} not updated in 30 days</span>` : ""}`)}${d.stale.length ? quiet(esc(d.stale.slice(0, 3).join(", "))) : quiet("Everything touched in the last month.")}`;
  const a = lib.artifacts;
  const arts = a.load !== "ok" ? pending(a.load, "arts")
    : `${line(`${a.publishedThisWeek} published this week`)}${a.latest ? `<button data-act="artOpen" data-arg="${attr(a.latest.slug)}" class="mw-more" style="text-align:left;padding:0;font-size:13px;color:var(--fg-40)">Latest: ${esc(a.latest.title)} · ${relTime(a.latest.at)}</button>` : quiet("No artifacts yet.")}`;
  const h = lib.handoffs;
  const handoffs = h.load !== "ok" ? pending(h.load, "handoffs")
    : h.newest
      ? `${line(`${h.count} for you`)}<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap"><button data-act="openHandoff" data-arg="${h.newest.id}" class="mw-more" style="min-width:0;flex:1;display:flex;flex-direction:column;text-align:left;padding:0"><span style="font-size:13px;color:var(--fg-55);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(h.newest.title)}</span><span style="font-size:13px;color:var(--fg-40)">Newest · ${relTime(h.newest.at)}</span></button><button data-act="mwHandoffClaim" data-arg="${h.newest.id}" title="Claim it — it is yours from then on — and copy it as a prompt to paste into a fresh session" class="cnpy-accentbtn" style="display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:7px;border:1px solid var(--accent);background:var(--accent);color:var(--accent-fg);font-size:13px;font-weight:500;white-space:nowrap;flex:none"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h10"></path></svg>Claim &amp; copy</button></div>`
      : quiet("No handoffs queued.")

  return {
    review: cell("Waiting in Review", { act: "goReview", label: "Review" }, review),
    docs: cell("Docs you own", { act: "goLibrary", label: "Library" }, docs),
    arts: cell("Artifacts", { act: "goArtifacts", label: "Library" }, arts),
    handoffs: cell("Queued handoffs", { act: "goHandoffs", label: "Handoffs" }, handoffs),
  };
}

/** One strip across the page: Waiting in Review | Docs you own | Artifacts | Queued handoffs. */
export function libraryStrip(lib: MwLibrary, span: number): string {
  const c = libraryCells(lib);
  const div = `<div class="mw-libdiv" style="background:var(--border)"></div>`;
  return tile("library", span, "Your library", `<div class="mw-lib mw-lib-4">
    ${c.review}${div}
    ${c.docs}${div}
    ${c.arts}${div}
    ${c.handoffs}
  </div>`);
}

/** The same parts as small tiles of their own, for the bento with Your brief (`.mw-bento-brief`): Waiting in Review,
 *  Docs you own and Queued handoffs, stacked beside the brief. Artifacts is not one of them there (the owner's call,
 *  2026-10-15); the strip keeps it. */
export function libraryTiles(lib: MwLibrary): { review: string; docs: string; handoffs: string } {
  const c = libraryCells(lib);
  return {
    review: tile("review", 12, "Waiting in Review", `<div class="mw-scroll">${c.review}</div>`),
    docs: tile("docs", 12, "Docs you own", `<div class="mw-scroll">${c.docs}</div>`),
    handoffs: tile("handoffs", 12, "Queued handoffs", `<div class="mw-scroll">${c.handoffs}</div>`),
  };
}

/** The design's grid rule: the first two tiles 7/5 (or one full row), the rest in
 *  rows of up to three split evenly, then the strips sharing a last row. Returns each
 *  key's column span. */
export function mwSpans(order: string[], strips: string[]): Record<string, number> {
  const spans: Record<string, number> = {};
  const split = (keys: string[]) => {
    const w = Math.floor(12 / keys.length);
    keys.forEach((k, i) => { spans[k] = i === keys.length - 1 ? 12 - w * (keys.length - 1) : w; });
  };
  if (order.length === 1) spans[order[0]] = 12;
  else if (order.length > 1) { spans[order[0]] = 7; spans[order[1]] = 5; }
  for (let i = 2; i < order.length; i += 3) split(order.slice(i, i + 3));
  if (strips.length) split(strips);
  return spans;
}

// ── Your brief (written by Trov) ─────────────────────────────────────────────
// The lead bento tile, in Tickets' wide slot, shown ONLY when the dashboard carries `brief`
// (shared/ai-core.ts): with the field absent My Work is exactly the five tiles above. Now / Recently /
// Next, each line with its sources; a Next row is a real item (its title is the item's own, from its
// row) with the model's one muted "why". The kit's pieces (ai-ui.ts) say who wrote it and offer "Wrong?".

const BRIEF_LABEL = "font-family:var(--label);font-weight:600;color:var(--fg-55);font-size:14px;padding-top:1px";
const ARROW_MARK = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="flex:none"><path d="M4 12h12M12 6l6 6-6 6"></path></svg>`;
const TICKET_BOX = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="flex:none"><rect x="4" y="5" width="16" height="14" rx="2"></rect></svg>`;
const kindWord = (icon: string, word: string): string =>
  `<span style="display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--fg-70);white-space:nowrap">${icon}${esc(word)}</span>`;

/** A Next row's lead: Failing (the app's failing mark), Overdue (the danger tone: its date has passed), Due soon,
 *  Handoff (an arrow), or the ticket's `#N`. An older stored brief may carry `due` on an item already past its date
 *  (before the `overdue` kind, BR-OWNER-1): it still renders, as Due soon — the row carries no date to tell. */
export function briefNextMark(it: AiBriefNextItem): string {
  if (it.kind === "failing") return kindMark("Failing", "bad", 13, "Its last CI run failed.");
  if (it.kind === "overdue") return kindMark("Overdue", "bad", 13, "In a sprint whose date has passed.");
  if (it.kind === "due") return kindMark("Due soon", "warn", 13, "In a sprint that is due within the week.");
  if (it.kind === "handoff") return kindWord(ARROW_MARK, "Handoff");
  return kindWord(TICKET_BOX, it.cites[0]?.label ?? "Ticket");
}

// THE ONE SHAPE (owner, BR-OWNER-1; shared/ai-core.ts `AI_BRIEF_*`): Now, Recently and Next are ALWAYS drawn —
// a part with nothing in it says "Nothing new." in its own slot — each sentence in a two-line box with its one-line
// row of sources, and Next as three one-line-title / one-line-why rows (an unused row kept, empty). trov.css
// `.mw-brief-*` fixes those boxes at a desktop width, so the tile is the same height every time and never scrolls;
// at phone width they clamp instead. The producer holds the caps; the clamps are for anything older or longer,
// whose full text is then the box's tooltip (`data-mtip`).

/** A title longer than this may not fit its one line in a narrower bento: its whole text is the row's tooltip. */
const BRIEF_TITLE_TIP = 40;
const NOTHING_NEW = "Nothing new.";
const tipIf = (text: string, max: number): string => (text.length > max ? ` data-mtip="${attr(text)}"` : "");

function briefLine(line: AiLine | null, i: number): string {
  const text = line
    ? `<p class="mw-brief-text"${tipIf(line.text, AI_BRIEF_LINE_MAX)}>${esc(line.text)}</p>`
    : `<p class="mw-brief-text mw-brief-none">${NOTHING_NEW}</p>`;
  // The short `#N` sources first, a worded one (a status note's title) last: the row is one line, and only its last
  // source gives way, ending in "…" (trov.css `.mw-brief-cites`).
  const shown = line?.cites.slice(0, AI_BRIEF_CITES_MAX) ?? [];
  const cites = shown.length ? aiCites([...shown.filter((c) => c.label.startsWith("#")), ...shown.filter((c) => !c.label.startsWith("#"))]) : "";
  return `<div class="mw-brief-line cnpy-rise" style="--i:${i};display:flex;flex-direction:column;gap:6px;min-width:0">
      ${text}<div class="mw-brief-cites"${cites ? "" : ` aria-hidden="true"`}>${cites}</div>
    </div>`;
}
function briefNextRow(it: AiBriefNextItem, i: number): string {
  const c = it.cites[0];
  const title = c ? aiCite({ ...c, label: it.title }, "color:var(--fg);font-weight:500") : `<span style="color:var(--fg);font-weight:500">${esc(it.title)}</span>`;
  return `<li class="mw-brief-next cnpy-rise" style="--i:${i}">
      <span class="mw-brief-mark">${briefNextMark(it)}</span>
      <div class="mw-brief-item"><span class="mw-brief-title"${tipIf(it.title, BRIEF_TITLE_TIP)}>${title}</span><span class="mw-brief-why"${tipIf(it.why, AI_BRIEF_WHY_MAX)}>${esc(it.why)}</span></div>
    </li>`;
}
/** Next: at most three rows, always three slots — "Nothing new." in the first when there is none, unused ones empty. */
function briefNext(items: AiBriefNextItem[], i: number): string {
  // At most one per kind's group and three in all (BR-OWNER-1) — the producer keeps both; an older brief may not.
  const groups = new Set<string>();
  const shown = items.filter((it) => {
    const g = AI_NEXT_GROUP[it.kind] ?? it.kind;
    if (groups.has(g)) return false;
    groups.add(g);
    return true;
  }).slice(0, AI_BRIEF_NEXT_MAX);
  const rows = shown.length ? shown.map((it, k) => briefNextRow(it, i + k)) : [`<li class="mw-brief-next cnpy-rise" style="--i:${i}"><span class="mw-brief-none">${NOTHING_NEW}</span></li>`];
  while (rows.length < AI_BRIEF_NEXT_MAX) rows.push(`<li class="mw-brief-next mw-brief-pad" aria-hidden="true"></li>`);
  return `<ol class="mw-brief-list">${rows.join("")}</ol>`;
}

/** The dashboard read's skeleton (the Tickets tile's, `tileSkeleton("tickets")`): the brief comes in that read. */
export const BRIEF_SETTLE_WITH = "mw-tickets";

/** My Work's brief tile. `hidden` = this person pressed "Wrong?" on it: nothing is drawn.
 *  Motion (the app's own, web-ui.md "Sidebar & motion" / "Loading skeletons"): the tile rises with the bento's
 *  `.cnpy-stagger` on the page entrance, then its Now / Recently / Next rows (and each Next item, and the byline)
 *  rise in order (`.cnpy-rise` + `--i`) — all under `[data-enter]`, so a rerender joins the entrance and never
 *  replays it. Landing after the entrance, the tile takes the dashboard skeleton's one fade (`data-settle-with`,
 *  skeleton.ts `syncSkeletons`). Off under reduced motion. */
export function briefTile(b: AiBrief, hidden = false, span = 7): string {
  if (hidden) return "";
  const written = b.generatedAt !== null;
  const wrong = written && b.state !== "empty" ? aiWrongBtn(aiFeedback("brief", aiItemRef.brief(b.generatedAt ?? "brief"), "brief", b.model)) : "";
  const head = `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px 0">
      <h2 id="mw-brief-h" style="margin:0;font-size:14px;font-weight:500;white-space:nowrap">Your brief</h2>
    </div>`;
  let body: string;
  if (b.state === "empty" || (b.state !== "capped" && !b.now && !b.recently && !b.next.items.length)) body = aiEmpty(AI_EMPTY.brief);
  else if (b.state === "capped") body = `${b.now ? `<p class="mw-brief-text" style="color:var(--fg-70)"${tipIf(b.now.text, AI_BRIEF_LINE_MAX)}>${esc(b.now.text)}</p>` : ""}${aiCapped(b, `your brief resumes ${aiDay(b.resumesOn)}`)}`;
  else {
    // The one shape: all three parts, always. A part's label and its content rise together (one `--i`); Next's rows
    // follow one step apart, then the byline — the same steps for every brief.
    const label = (i: number, word: string) => `<div class="cnpy-rise" style="--i:${i};${BRIEF_LABEL}">${word}</div>`;
    body = `<div class="mw-brief-grid">${label(1, "Now")}${briefLine(b.now, 1)}${label(2, "Recently")}${briefLine(b.recently, 2)}${label(3, "Next")}${briefNext(b.next.items, 3)}</div>`;
  }
  // Empty and capped hold the ready brief's height (trov.css `.mw-brief-body`), so the tile never changes size.
  body = `<div class="mw-brief-body">${body}</div>`;
  const riseLast = 3 + AI_BRIEF_NEXT_MAX;
  const foot = written ? `<div class="cnpy-rise" style="--i:${riseLast};display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px 8px 16px;border-top:1px solid var(--border);margin-top:auto">${aiByline(b.generatedAt, AI_TIP.brief, { size: 12 })}${wrong}</div>`
    // Nothing written yet has no byline: its place is kept, so even this tile is the one height.
    : `<div class="mw-brief-footpad" aria-hidden="true"></div>`;
  return `<section${surface(`min-width:0;display:flex;flex-direction:column;overflow:hidden;--span:${span}`, { cls: "mw-tile mw-brief cnpy-rise" })} data-settle-with="${BRIEF_SETTLE_WITH}" data-mw="brief" data-ai="brief" data-ai-state="${b.state}" data-screen-label="My Work · Your brief" aria-labelledby="mw-brief-h">${head}<div class="mw-brief-main" style="display:flex;flex-direction:column;gap:8px;padding:10px 16px 14px;min-width:0">${body}</div>${foot}</section>`;
}

// ── the page ─────────────────────────────────────────────────────────────────
export interface MyWorkLayout {
  greeting: string;
  /** "Thursday, October 15", top right. */
  date: string;
  /** "1 ticket open, 3 to review, …" under the greeting; "" draws nothing. */
  stat: string;
  tiles: string[];
  /** `brief`: the bento laid out by area around Your brief (trov.css `.mw-bento-brief`). */
  bento?: "brief";
}
export function myWorkLayout(p: MyWorkLayout): string {
  // With the brief the page is sized to fit one screen (trov.css `.mw-bento-brief`): tighter padding.
  const fit = p.bento === "brief";
  return `<div class="cnpy-scroll" style="max-width:var(--frame-dash);margin:0 auto;padding:${fit ? "20px 32px 16px" : "28px 32px 80px"}">
    <div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px 16px;margin-bottom:${fit ? 16 : 22}px;min-width:0">
      <div style="min-width:0">
        <h2 style="font-size:24px;font-weight:500;letter-spacing:-0.02em;margin:0;line-height:1.2">${p.greeting}</h2>
        ${p.stat ? `<div style="font-size:14px;color:var(--fg-55);margin-top:6px;text-wrap:balance">${p.stat}</div>` : ""}
      </div>
      <div style="font-size:14px;color:var(--fg-55);white-space:nowrap">${p.date}</div>
    </div>
    <div class="mw-main"><div class="mw-bento${p.bento === "brief" ? " mw-bento-brief" : ""} cnpy-stagger">${p.tiles.join("")}</div></div>
  </div>`;
}
