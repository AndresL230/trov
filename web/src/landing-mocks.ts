// ── The tour's dialog mockups: each screen, drawn at the dialog's size ───────
// The landing page's tour rows carry a small teaser mockup (landing.ts). When a row is opened
// (`featureDialog`), the dialog has room for the screen itself, so each of the nine gets a fuller
// drawing here, built from what the REAL screen shows — its header controls, its section titles,
// its chips and their wording. Where the product exports the words, they are imported (a rename
// then changes the mock, and the test that pins them); the rest is copied from the renderer named
// beside each mock, and must be changed with it:
//
//   review .... review.ts `reviewView`: the header's To review / Unplaced switch (render.ts `triageSwitch`), the intro
//               line and the All / Imports / Written by agents filter, a queue card (`reviewCard`: title, summary,
//               the author's avatar, kind, where, time) and the detail (`reviewDetail`: title, byline, Reject and
//               Promote, "What changed" with Unified / Side by side / Rendered, the diff's lines)
//   docs ...... render.ts `docTrail` (the header's Library › space › page), docs-pane.ts `docsPane` (PAGES and the
//               count, no head row; the nested rows, their guides and status shapes, the active page) and
//               doc-page.ts `docPageView` (the pending banner — "You're reading the live version…" / Open in
//               Review —, the title, the state line with History and Archive page, the body, and the rail:
//               Owner, Last edited by, Version, Tags with "+ Add tag", Linked from, On this page)
//   feed ...... render.ts `feedView`: Filter, For reading / For agents, an entry's brief, agent
//               mark and PR / commit / issue chips; the aside's This week and Waiting on review
//   tickets ... tickets.ts `boardView` / `boardCard` and `tableView` / `groupHeader` / `tableRow`
//   roadmap ... timeline.ts `timelineView`: legend, the summary strip, lanes by status, state tags
//   mywork .... mywork.ts `ticketsTile`, `reviewTile`, `sessionsTile`, `repoTile`
//   handoffs .. handoffs.ts `handoffsView` (the two sections, the row) and `handoffDetail`
//               ("Where it stands")
//   links ..... links.ts `linksView`: the arc diagram (`linksHero`: you at the left of the base line, your clients
//               as stations on it, a teammate under it, each link an arc of the line's dots, link-line.ts) over
//               the live link cards (`linkCard`: the two sides, #n and the topic, the why, the newest note and
//               "N new", the steps) and the PAST rows (`pastRow`, `linkEndWords`)
//   artifacts . artifacts.ts viewer: the version picker, Draft / Published / Ratified, New version,
//               the Org switch, Linked work; `diffView`'s "Compare versions"
//
// Rules: a mock shows NOTHING the product does not have; it is inert (the dialog wraps it in
// `aria-hidden`, and nothing here is a button, a link or carries `data-act`); it draws with the
// theme tokens only, so the dark theme shows the dark app; and its sample data is the page's own
// fictional team (Maya Chen, Leo Park, Sam Ortiz; tickets #209–#230; PR #142; ADR-0012).
// Layout lives in trov.css (`.fxm*`): one window that fills the dialog's stage, panes that fold
// under 640px (`.fxm-wide` is the pane a phone drops; `.fxm-hrow`, `.fxm-staged` and `.fxm-stats` are
// rows a phone re-lays in "the site on a phone", where every size under 11px is also raised to 11px).

import { TICKET_STATUSES, TICKET_STATUS_LABEL, type TicketStatus, type TicketPriority } from "@shared/tickets-core";
import { agentMark, authorityMark, handoffMark, linkMark, markShape, tagMark, ticketStatusIcon, ticketStatusMark, priorityMark } from "./marks";
import { stateTag as sprintStateMark, type TlState } from "./sprint-state";
import { ARTIFACT_STATUSES } from "@shared/artifacts-core";

export const MOCK_KEYS = ["review", "docs", "feed", "tickets", "roadmap", "handoffs", "links", "mywork", "artifacts"] as const;
export type MockKey = (typeof MOCK_KEYS)[number];

// ── shared pieces (the page's small mockups use these too) ───────────────────
const LBL = "font-family:var(--label);font-weight:500";
/** A person's initials tile. The page's people: MC (Maya Chen), LP (Leo Park), SO (Sam Ortiz). */
const PERSON_COLOR: Record<string, string> = { MC: "accent", LP: "blue", SO: "amber" };
export function initials(text: string, size = 26, font = "10px"): string {
  const c = PERSON_COLOR[text] ?? "accent";
  return `<span style="width:${size}px;height:${size}px;border-radius:50%;background:color-mix(in srgb, var(--${c}) 16%, transparent);color:var(--${c});font-size:${font};font-weight:600;display:grid;place-items:center;flex:none">${text}</span>`;
}
/** "An agent wrote this" as the Feed draws it (`agentMark`, marks.ts): the glyph and the word, no box. */
export const AGENT_TAG = agentMark(11);
const GH = `<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" style="flex:none;color:var(--fg-40)"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.19 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"></path></svg>`;
const ARROW = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M13 6l6 6-6 6"></path></svg>`;
/** The page tree's disclosure chevron as docs-pane.ts draws it: a stroked chevron pointing right, turned 90° when the
 *  page's children are open, muted (`--fg-40`) unless its row is the open page, which takes the accent. Static: a mock
 *  never moves. */
export const treeChev = (open: boolean, on = false) =>
  `<span style="flex:none;display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;color:var(--${on ? "accent" : "fg-40"})${open ? ";transform:rotate(90deg)" : ""}"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg></span>`;
const DOT = (c: string, size = 7) => `<span style="width:${size}px;height:${size}px;border-radius:2px;background:var(--${c});flex:none"></span>`;
const SEP = `<span style="color:var(--fg-40)">·</span>`;
const cap = (text: string, size = "11px", color = "fg-40") => `<span style="${LBL};font-size:${size};color:var(--${color})">${text}</span>`;
/** A header button as the app draws it: the accent one (Submit a ticket, New sprint) or the outline one. */
const hbtn = (label: string, accent = false) =>
  `<span style="display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 10px;border-radius:7px;font-size:12px;font-weight:600;white-space:nowrap;${accent ? "background:var(--accent);color:var(--accent-fg)" : "border:1px solid var(--border-strong);color:var(--fg-70)"}">${accent ? "+ " : ""}${label}</span>`;
/** A pick-one switch (segmented.ts), drawn still. */
const seg = (options: string[], on: number) =>
  `<span style="display:inline-flex;border:1px solid var(--border);border-radius:7px;padding:2px;gap:2px;font-size:11px;font-weight:500">${options.map((o, i) => `<span style="padding:3px 8px;border-radius:5px;white-space:nowrap;${i === on ? "background:var(--fill-active);color:var(--fg)" : "color:var(--fg-55)"}">${o}</span>`).join("")}</span>`;
/** One screen: its header line (the title and the screen's own controls), then its body. */
function win(title: string, right: string, body: string, grow = true): string {
  return `<div class="fxm" style="border-radius:12px${grow ? "" : ";flex:none"}">
    <div class="fxm-head"><span style="font-size:13px;font-weight:600">${title}</span><span style="margin-left:auto;display:flex;align-items:center;gap:8px">${right}</span></div>
    <div class="fxm-body">${body}</div>
  </div>`;
}
const SURF = "border:1px solid var(--border);background:var(--surface);border-radius:9px";

// ── Review: the queue beside the selected proposal's diff ────────────────────
/** One line of a proposal's diff as Review draws it (review.ts `diffLineStyle` / `diffPrefix`): removed in red, added
 *  in green, each behind a 2px rule, in the code face; `h` is a heading of the page, for context. */
export type DiffKind = "ctx" | "add" | "del" | "h";
/** `size` null: the line takes its container's size (the hero's diff, which steps down on a narrower window). */
export function diffLine(t: DiffKind, text: string, size: number | null = 12): string {
  const tone = t === "del" ? "red" : t === "add" ? "green" : "";
  const sign = t === "del" ? "−" : t === "add" ? "+" : "";
  return `<div style="display:flex;font-family:var(--code);${size === null ? "" : `font-size:${size}px;`}line-height:1.7;padding:2px 12px 2px 10px;border-left:2px solid ${tone ? `var(--${tone})` : "transparent"};${tone ? `background:color-mix(in srgb, var(--${tone}) 7%, transparent);` : ""}color:var(--${t === "h" ? "fg" : t === "add" ? "fg-70" : "fg-55"})${t === "h" ? ";font-weight:600" : ""}"><span style="width:16px;flex:none;color:var(--${tone || "fg-40"})">${sign}</span><span style="min-width:0;overflow-wrap:anywhere">${text}</span></div>`;
}
/** The hero's proposal: a change to the API's rate-limiting page, staged by Leo's agent and promoted by Maya. */
export const PROPOSAL = {
  title: "Rate limiting on the public API",
  summary: "Adds the per-organization budget and the Retry-After header.",
  where: "Engineering / API",
  diff: [
    ["h", "## Limits"],
    ["del", "Requests are limited per token."],
    ["add", "Each organization has a budget."],
    ["add", "A 429 carries Retry-After."],
    ["ctx", "The budget resets every minute."],
  ] as readonly (readonly [DiffKind, string])[],
} as const;
/** The proposal still waiting in the queue (the tour's Review, and the Library page's banner): Deploy process. */
export const WAITING = {
  title: "Deploy process",
  summary: "Says what to do when a deploy fails after a migration.",
  where: "Engineering",
  diff: [
    ["h", "## Rolling back"],
    ["ctx", "Redeploy the previous tag."],
    ["del", "Migrations only move forward."],
    ["add", "Migrations only move forward: after a failed deploy, fix forward."],
    ["add", "Page the on-call before a second rollback."],
  ] as readonly (readonly [DiffKind, string])[],
} as const;
/** A queue card's meta row (review.ts `reviewMetaRow`): the author's avatar, kind, where, time. */
export const reviewMeta = (who: string, kind: string, where: string, when: string, size = 12) =>
  `<span style="display:flex;align-items:center;gap:6px;min-width:0;font-size:${size}px;color:var(--fg-55);white-space:nowrap">${initials(who, 18, "7.5px")}<span>${kind}</span>${SEP}<span style="min-width:0;overflow:hidden;text-overflow:ellipsis">${where}</span>${SEP}<span style="color:var(--fg-40)">${when}</span></span>`;
/** The two verdict buttons of a proposal (review.ts `reviewDetail`), drawn still. */
export const verdictButtons = (accept = "Promote", h = 30) =>
  `<span style="display:inline-flex;align-items:center;height:${h}px;padding:0 12px;border:1px solid var(--border-strong);border-radius:8px;font-size:13px;font-weight:500;color:var(--fg-70)">Reject</span><span style="display:inline-flex;align-items:center;height:${h}px;padding:0 14px;border-radius:8px;background:var(--accent);color:var(--accent-fg);font-size:13px;font-weight:600">${accept}</span>`;

function reviewMock(): string {
  const qcard = (title: string, summary: string, meta: string, on = false) => `<div style="position:relative;${SURF};padding:12px 12px 10px;overflow:hidden${on ? ";background:var(--fill-active)" : ""}">
      ${on ? `<span style="position:absolute;left:0;top:0;bottom:0;width:2px;background:var(--accent)"></span>` : ""}
      <div style="font-size:13px;font-weight:600;line-height:1.35">${title}</div>
      <div style="margin-top:3px;font-size:12px;line-height:1.5;color:var(--fg-55)">${summary}</div>
      <div style="margin-top:8px">${meta}</div>
    </div>`;
  const list = `<div class="fxm-wide" style="width:244px;flex:none;border-right:1px solid var(--border);padding:14px 12px;display:flex;flex-direction:column;gap:8px;overflow:hidden">
      <div style="font-size:12px;line-height:1.5;color:var(--fg-55)">Agent-produced changes waiting for a verdict.</div>
      <div style="margin-bottom:4px">${seg(["All 2", "Imports 0", "Written by agents 2"], 0)}</div>
      ${qcard(WAITING.title, WAITING.summary, reviewMeta("MC", "Proposal", WAITING.where, "2h"), true)}
      ${qcard("Retry budget for webhook callers", "Three retries with backoff, then the delivery is dropped.", reviewMeta("LP", "Decision", `<span style="font-family:var(--label);font-size:11px">ADR-0012</span>`, "1d"))}
    </div>`;
  const detail = `<div style="flex:1;min-width:0;padding:18px 20px;overflow:hidden">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div style="min-width:0;flex:1 1 200px">
          <div style="font-size:20px;font-weight:600;letter-spacing:-0.02em;line-height:1.2">${WAITING.title}</div>
          <div style="margin-top:8px;display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:12px;color:var(--fg-55)"><span>Proposal</span>${SEP}<span>${WAITING.where}</span>${SEP}${initials("MC", 18, "7.5px")}<span style="color:var(--accent)">@maya</span>${AGENT_TAG}${SEP}<span style="color:var(--fg-40)">2h</span></div>
        </div>
        <span style="display:flex;gap:8px;flex:none">${verdictButtons("Promote", 32)}</span>
      </div>
      <div style="margin-top:20px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">${cap("What changed", "12px")}<span class="fxm-wide">${seg(["Unified", "Side by side", "Rendered"], 0)}</span></div>
      <div style="margin-top:10px;${SURF};overflow:hidden;padding:8px 0">
        ${diffLine("h", "## Migrations")}
        ${diffLine("ctx", "Merges to main deploy automatically.")}
        ${diffLine("ctx", "CI applies D1 migrations before the deploy step.")}
        <div style="height:10px;border-bottom:1px solid var(--border);margin-bottom:10px"></div>
        ${WAITING.diff.map(([t, text]) => diffLine(t, text)).join("")}
        ${diffLine("ctx", "See Rolling back a bad deploy.")}
      </div>
    </div>`;
  return win("Review", seg(["To review 2", "Unplaced 0"], 0), `<div style="display:flex;height:100%">${list}${detail}</div>`);
}

// ── Library: a doc page — the space's page tree, the page with its pending banner, the page's rail ──
/** The Library's doc page as the app draws it: the header's trail (render.ts `docTrail`: Library › the space › the page),
 *  the PAGES pane (docs-pane.ts: no head row of its own, the page count, a row per page with its guide lines, chevron and
 *  the status shape of a page that is not live), the article (doc-page.ts: the banner, the title, the state line with
 *  History and Archive page, the body) and the rail (Owner, Last edited by, Version, Tags, Linked from, On this page).
 *  The pane and the rail are the secondary panes a phone drops. The page's teaser on the landing (landing.ts) is drawn
 *  from the same parts. */
export const DOC_CRUMB = (size = 13) => `<span style="color:var(--fg-55)">Library</span><span style="color:var(--fg-40);margin:0 8px">›</span><span style="color:var(--fg-55)">Engineering</span><span style="color:var(--fg-40);margin:0 8px">›</span><span style="color:var(--fg);font-size:${size}px">Deploy process</span>`;
/** The doc page's two buttons (`cnpy-dpg-btn`): History's clock and Archive page's box. */
const CLOCK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path></svg>`;
const ARCHIVE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5h17v4h-17z"></path><path d="M5 9v10h14V9"></path><path d="M10 13h4"></path></svg>`;
const CHEV_R = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>`;
export const docBtn = (icon: string, label: string) =>
  `<span style="display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid var(--border);border-radius:7px;font-size:12px;font-weight:500;color:var(--fg-70);white-space:nowrap">${icon}${label}</span>`;
export const DOC_BUTTONS = { history: docBtn(CLOCK, "History"), archive: docBtn(ARCHIVE, "Archive page") };
/** The banner of a page with a change waiting in Review (doc-page.ts `banner`). */
export const docBanner = (size = 13) => `<div class="fxm-staged" style="${SURF};display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;padding:10px 12px">
    ${markShape("ring", "var(--amber)", 10)}
    <span style="flex:1 1 220px;min-width:0;font-size:${size}px;line-height:1.45;color:var(--fg-70)">You're reading the <b style="font-weight:600;color:var(--fg)">live</b> version. A change to this page is waiting for review.</span>
    <span style="margin-left:auto;display:inline-flex;align-items:center;gap:3px;font-size:${size}px;font-weight:500;color:var(--accent);white-space:nowrap">Open in Review${CHEV_R}</span>
  </div>`;
/** The state line: the page's mark ("Change pending review", marks.ts `authorityMark`) and who updated it. */
export const docState = (size = 13) => `<span style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:${size}px;color:var(--fg-55)">${authorityMark("staged_pending", size)}<span style="white-space:nowrap"><span style="color:var(--fg-40);margin-right:8px">·</span>Updated 2 days ago by Leo</span></span>`;
/** A page row of the PAGES pane: indented 14px a level, a guide line per level above it, the chevron when it has
 *  pages under it, the status shape of a page that is not live; the open page in the accent on its tint. */
export const paneRow = (t: string, depth: number, o: { on?: boolean; open?: boolean; kids?: boolean; pending?: boolean } = {}, size = 12) => {
  const pad = 6 + depth * 14;
  const guides = Array.from({ length: depth }, (_, l) => `<span style="position:absolute;top:0;bottom:0;left:${6 + l * 14 + 8}px;width:1px;background:var(--border)"></span>`).join("");
  return `<div style="position:relative;display:flex;align-items:center;gap:4px;height:26px;padding:0 6px 0 ${pad}px;font-size:${size}px;white-space:nowrap;${o.on ? "color:var(--accent);font-weight:500;background:var(--accent-soft);border-radius:5px" : depth === 0 ? "color:var(--fg-70);font-weight:500" : "color:var(--fg-55)"}">${guides}${o.kids ? treeChev(!!o.open, !!o.on) : `<span style="width:12px;flex:none"></span>`}<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis">${t}</span>${o.pending ? markShape("ring", "var(--amber)", 8) : ""}</div>`;
};
/** The pane's head: "PAGES" and the space's page count (docs-pane.ts; the space's name is the sidebar's and the trail's). */
export const paneHead = (n: number) => `<div style="display:flex;justify-content:space-between;padding:2px 6px 6px">${cap("Pages", "11px")}<span style="font-size:11px;color:var(--fg-40)">${n}</span></div>`;
/** The Engineering space's tree, open at Deploy process: one row each (the teaser reveals them in turn). */
export const paneRows = (size = 12): string[] => [
  paneRow("Getting started", 0, { kids: true }, size),
  paneRow("Deploy process", 0, { on: true, pending: true }, size),
  paneRow("Architecture", 0, { kids: true, open: true }, size),
  paneRow("Rate limiting on the public API", 1, {}, size),
  paneRow("Webhook delivery", 1, {}, size),
  paneRow("Runbooks", 0, { kids: true, open: true }, size),
  paneRow("Rolling back a bad deploy", 1, {}, size),
  paneRow("Paging and escalation", 1, {}, size),
  paneRow("Decision records", 0, { kids: true }, size),
];

function docsMock(): string {
  const pane = `<div class="fxm-wide" style="width:148px;flex:none;border-right:1px solid var(--border);padding:12px 8px;overflow:hidden">
      ${paneHead(12)}${paneRows(12).join("")}
    </div>`;
  const code = (t: string) => `<code style="font-family:var(--code);font-size:12px;padding:1px 4px;border-radius:5px;background:var(--hover);color:var(--fg)">${t}</code>`;
  const h2 = (t: string, top = 16) => `<div style="margin-top:${top}px;font-size:16px;font-weight:600;letter-spacing:-0.01em">${t}</div>`;
  const p = (html: string) => `<div style="margin-top:6px;font-size:13px;line-height:1.65;color:var(--fg-70)">${html}</div>`;
  const li = (html: string) => `<li style="margin-top:3px">${html}</li>`;
  const article = `<div style="flex:1;min-width:0;padding:16px 16px;overflow:hidden">
      ${docBanner(12)}
      <div style="margin-top:12px;font-size:24px;font-weight:600;letter-spacing:-0.022em;line-height:1.16">Deploy process</div>
      <div style="margin-top:10px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid var(--border)">
        ${docState(12)}<span style="display:flex;gap:6px">${DOC_BUTTONS.history}${DOC_BUTTONS.archive}</span>
      </div>
      ${h2("Before you merge")}
      ${p("Open a PR and get one review. CI runs typecheck and tests on every push; a red check blocks the merge.")}
      <ul style="margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.6;color:var(--fg-70)">${li(`Run ${code("npm test")} before you push`)}${li("Link the ticket in the PR's description")}</ul>
      ${h2("Migrations")}
      ${p(`Merges to main deploy automatically. CI runs ${code("npm run db:migrate:remote")} before the deploy step, so schema and code land together.`)}
      ${h2("Rolling back")}
      ${p(`Redeploy the previous tag. Migrations only move forward; see <span style="color:var(--accent);text-decoration:underline;text-decoration-color:color-mix(in srgb, var(--accent) 34%, transparent);text-underline-offset:2px">Rolling back a bad deploy</span>.`)}
    </div>`;
  const label = (t: string) => `<div style="font-size:11px;color:var(--fg-55)">${t}</div>`;
  const head = (t: string, n = "") => `<div style="font-size:12px;font-weight:600;color:var(--fg)">${t}${n ? `<span style="margin-left:4px;font-size:11px;font-weight:400;color:var(--fg-40)">${n}</span>` : ""}</div>`;
  const person = (who: string, name: string) => `<div style="display:flex;align-items:center;gap:8px;font-size:12px;white-space:nowrap">${initials(who, 18, "7.5px")}${name}</div>`;
  const note = (t: string) => `<div style="font-size:11px;color:var(--fg-55)">${t}</div>`;
  const field = (l: string, v: string, n = "") => `<div style="display:flex;flex-direction:column;gap:4px">${label(l)}${v}${n ? note(n) : ""}</div>`;
  const group = (inner: string) => `<div style="display:flex;flex-direction:column;gap:10px">${inner}</div>`;
  const toc = (t: string, on = false) => `<div style="position:relative;padding:3px 0 3px 10px;font-size:12px;line-height:1.4;${on ? "color:var(--accent);font-weight:500" : "color:var(--fg-55)"}">${on ? `<span style="position:absolute;left:0;top:3px;bottom:3px;width:2px;background:var(--accent)"></span>` : ""}${t}</div>`;
  const rail = `<div class="fxm-wide" style="width:136px;flex:none;padding:16px 14px 16px 0;display:flex;flex-direction:column;gap:16px;overflow:hidden">
      ${group(`${field("Owner", person("MC", "Maya Chen"))}${field("Last edited by", person("LP", "Leo Park"), "2 days ago")}${field("Version", `<div style="font-size:12px">Version 2 <span style="font-weight:500;color:var(--accent)">History</span></div>`, "Version 3 is waiting for review")}`)}
      ${group(`${head("Tags")}<div style="display:flex;flex-direction:column;gap:6px">${tagMark({ name: "deploys", color: "fern" }, { size: 12, link: false })}${tagMark({ name: "ci", color: "sky" }, { size: 12, link: false })}</div><div style="font-size:12px;font-weight:500;color:var(--accent)">+ Add tag</div>`)}
      ${group(`${head("Linked from", "1")}<div><div style="font-size:12px;color:var(--fg)">Rolling back a bad deploy</div><div style="font-size:11px;color:var(--fg-40)">Runbooks</div></div>`)}
      ${group(`${head("On this page")}<div style="margin-top:-4px">${toc("Before you merge", true)}${toc("Migrations")}${toc("Rolling back")}</div>`)}
    </div>`;
  return win(DOC_CRUMB(), "", `<div style="display:flex;height:100%">${pane}${article}${rail}</div>`);
}

// ── Feed: entries with their brief and links, beside This week and Waiting on review ──
function feedMock(): string {
  const ref = (kind: string, id: string) => `<span style="border:1px solid var(--border);border-radius:5px;padding:2px 8px;font-family:var(--label);font-size:11px;white-space:nowrap"><span style="color:var(--fg-40)">${kind}</span> <span style="color:var(--fg-70)">${id}</span></span>`;
  const entry = (who: string, handle: string, c: string, title: string, brief: string, when: string, agent: boolean, refs: string) => `<div style="${SURF};padding:12px 14px;display:flex;gap:12px">
      ${initials(who)}
      <div style="min-width:0;flex:1">
        <div style="font-size:13px;font-weight:600;line-height:1.35">${title}</div>
        <div style="margin-top:3px;font-size:12px;line-height:1.55;color:var(--fg-70)">${brief}</div>
        <div style="margin-top:6px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--fg-55)"><span style="color:var(--${c})">${handle}</span>${agent ? AGENT_TAG : ""}${SEP}${when}</div>
        <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);display:flex;gap:6px;flex-wrap:wrap">${refs}</div>
      </div>
    </div>`;
  const asideHead = (t: string, link: string) => `<div style="display:flex;align-items:baseline;gap:10px;padding:12px 12px 0"><span style="font-size:13px;font-weight:600;white-space:nowrap">${t}</span><span style="margin-left:auto;display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--fg-40);white-space:nowrap">${link} ${ARROW}</span></div>`;
  const waiting = (title: string, kind: string, who: string, when: string) => `<div style="padding:8px 12px;border-top:1px solid var(--border)"><div style="font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${title}</div><div style="margin-top:3px;display:flex;align-items:center;gap:4px;font-size:11px;color:var(--fg-55)">${kind}${SEP}${who}${SEP}${when}</div></div>`;
  const body = `<div style="display:flex;gap:12px;padding:14px;height:100%;box-sizing:border-box">
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:10px">
        ${entry("LP", "@leo", "blue", "Rate limiting shipped on the public API", "Each organization now has its own request budget. A caller that goes over is told when to try again.", "1d ago", true, `${ref("PR", "#142")}${ref("commit", "3f2a9c1")}${ref("issue", "#128")}`)}
        ${entry("SO", "@sam", "amber", "Tickets move freely on the board", "Drag a ticket to any column. The order you leave it in is saved for everyone.", "3d ago", false, `${ref("PR", "#139")}${ref("commit", "b81e04d")}`)}
        ${entry("MC", "@maya", "accent", "Email digests de-duplicate on Mondays", "The Monday digest no longer repeats Friday's entries.", "5d ago", true, `${ref("PR", "#137")}${ref("issue", "#218")}`)}
      </div>
      <div class="fxm-wide" style="width:244px;flex:none;display:flex;flex-direction:column;gap:10px">
        <div style="${SURF};overflow:hidden">${asideHead("This week", "Everything this week")}
          <div style="padding:3px 12px 10px;font-size:11px;color:var(--fg-55)">Whole team, last 7 days</div>
          <div style="display:flex;align-items:baseline;gap:6px;padding:0 12px 8px"><span style="font-size:20px;font-weight:500;line-height:1">6</span><span style="font-size:11px;color:var(--fg-55)">entries · 3 people</span></div>
          <div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;padding:0 12px 12px">${[0, 40, 100, 0, 60, 40, 60].map((h, i) => `<span style="display:flex;flex-direction:column;gap:4px"><span style="display:flex;align-items:flex-end;height:30px;background:var(--hover)">${h ? `<span style="display:block;width:100%;height:${h}%;background:var(--accent)"></span>` : ""}</span><span style="text-align:center;font-size:11px;line-height:1;color:var(--fg-40)">${"FSSMTWT"[i]}</span></span>`).join("")}</div>
          <div style="padding:8px 12px 10px;border-top:1px solid var(--border)"><div style="font-size:11px;font-weight:500;color:var(--fg-40);margin-bottom:6px">Top tags</div><div style="display:flex;gap:4px;flex-wrap:wrap">${[["api", 3], ["ui", 2], ["infra", 1]].map(([t, n]) => `<span style="border:1px solid var(--border);border-radius:5px;padding:2px 8px;font-size:11px;color:var(--fg-70)">${t} <span style="color:var(--fg-40)">${n}</span></span>`).join("")}</div></div>
        </div>
        <div style="${SURF};overflow:hidden">${asideHead("Waiting on review", "Review")}
          <div style="padding:3px 12px 10px;font-size:11px;color:var(--fg-55)"><b style="color:var(--fg);font-weight:600">2</b> waiting · 1 proposal, 1 decision</div>
          ${waiting("Deploy process", "Proposal", "@maya", "2h")}
          ${waiting("ADR-0012 · Retry budget", "Decision", "@leo", "1d")}
        </div>
      </div>
    </div>`;
  return win("Feed", `${hbtn("Filter")}${seg(["For reading", "For agents"], 0)}`, body);
}

// ── Tickets: the board (a column per status) over the table (grouped by sprint) ──
function ticketsMock(): string {
  const nobody = `<span style="font-size:11px;color:var(--fg-40);font-style:italic">Unassigned</span>`;
  const card = (title: string, id: number, prio: "" | "High" | "Low", who: string, mirrored = false) => `<div style="${SURF};padding:8px 8px">
      <div style="font-size:12px;font-weight:600;line-height:1.35">${title}</div>
      <div style="margin-top:8px;display:flex;align-items:center;flex-wrap:wrap;gap:4px 4px;font-size:11px;color:var(--fg-40);min-height:18px">#${id}${prio ? `${SEP}${priorityMark(prio === "High" ? "high" : "low", 11)}` : ""}${mirrored ? GH : ""}<span style="margin-left:auto;display:flex">${who ? initials(who, 18, "7.5px") : nobody}</span></div>
    </div>`;
  // The app's default view (All) hides declined tickets, so the mock's board has no Declined column (tickets.md).
  const cards: Record<Exclude<TicketStatus, "declined">, string[]> = {
    submitted: [card("Email digest lands twice on Mondays", 218, "", ""), card("Onboarding checklist is stale", 230, "Low", "SO", true)],
    in_progress: [card("Rate limiting on the public API", 212, "High", "LP")],
    testing: [card("Retry-After on 429 responses", 213, "", "MC")],
    done: [card("SSO step in the checklist", 209, "", "SO")],
  };
  const column = (s: Exclude<TicketStatus, "declined">, i: number) => `<div${i > 2 ? ` class="fxm-wide"` : ""} style="min-width:0;display:flex;flex-direction:column;gap:6px">
      <div style="display:flex;align-items:center;gap:6px;padding-bottom:4px;border-bottom:1px solid var(--border);font-size:11px;font-weight:600">${ticketStatusIcon(s, 12, false)}${TICKET_STATUS_LABEL[s]}<span style="margin-left:auto;font-size:11px;color:var(--fg-40)">${cards[s].length}</span></div>
      ${cards[s].join("")}
    </div>`;
  const board = `<div class="fxm-board">${TICKET_STATUSES.filter((s): s is Exclude<TicketStatus, "declined"> => s !== "declined").map(column).join("")}</div>`;

  const COLS = "minmax(0,2.3fr) 66px 96px minmax(0,1fr)";
  const group = (name: string, meta: string, count: string, active: boolean) => `<div style="display:flex;align-items:center;gap:8px;padding:10px 14px 4px">${DOT(active ? "accent" : "border-strong")}${cap(name, "11px", active ? "accent" : "fg-55")}<span style="font-size:11px;color:var(--fg-40);white-space:nowrap">${meta}</span><span style="flex:1;height:1px;background:var(--border)"></span><span style="font-size:11px;color:var(--fg-40);white-space:nowrap">${count}</span></div>`;
  const trow = (title: string, chip: string, prio: TicketPriority, s: TicketStatus, who: string) => `<div style="display:grid;grid-template-columns:${COLS};gap:10px;align-items:center;padding:6px 14px">
      <span style="display:flex;align-items:center;gap:8px;min-width:0"><span style="font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${title}</span>${chip ? `<span style="font-size:11px;color:var(--fg-55);white-space:nowrap;flex:none">${chip}</span>` : ""}</span>
      <span>${priorityMark(prio, 11)}</span>
      <span>${ticketStatusMark(s, 11)}</span>
      <span style="display:flex;align-items:center;gap:6px;min-width:0;font-size:12px;color:var(--fg-70)">${who ? `${initials(who, 18, "7.5px")}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${who === "LP" ? "Leo" : who === "MC" ? "Maya" : "Sam"}</span>` : nobody}</span>
    </div>`;
  const table = `<div style="${SURF};overflow:hidden;margin:0 12px 12px">
      <div style="display:grid;grid-template-columns:${COLS};gap:10px;padding:8px 14px 8px;border-bottom:1px solid var(--border)">${cap("Title", "11px")}${cap("Priority", "11px")}${cap("Status", "11px")}${cap("Assignee", "11px")}</div>
      ${group("Hardening the public API", "Sep 22 – Oct 12 · <span style=\"color:var(--accent);font-weight:600\">ACTIVE</span>", "2 tickets", true)}
      ${trow("Rate limiting on the public API", "1 sub", "high", "in_progress", "LP")}
      ${trow("Retry-After on 429 responses", "↳ sub-ticket", "normal", "testing", "MC")}
      ${group("Backlog", "NO SPRINT", "2 tickets", false)}
      ${trow("Email digest lands twice on Mondays", "", "normal", "submitted", "")}
      ${trow("Onboarding checklist is stale", "GitHub #230", "low", "submitted", "SO")}
    </div>`;
  const head = (on: number) => `${seg(["Board", "Table"], on)}${hbtn("Submit a ticket", true)}`;
  // Two views of ONE queue: the screen shows one at a time (its Board / Table switch).
  return `<div class="fxm-stack">${win("Tickets", head(0), board, false)}<div class="fxm-wide" style="display:flex;flex:1;min-height:0">${win("Tickets", head(1), `<div style="padding-top:12px">${table}</div>`)}</div></div>`;
}

// ── Roadmap › Timeline: sprints on the calendar, by status ───────────────────
function roadmapMock(): string {
  const stat = (n: string, label: string, c = "fg") => `<div><div style="font-size:20px;font-weight:600;line-height:1;color:var(--${c})">${n}</div><div style="margin-top:4px">${cap(label, "11px")}</div></div>`;
  const legend = (c: string, t: string) => `<span style="display:inline-flex;align-items:center;gap:4px">${DOT(c, 6)}${t}</span>`;
  const month = (label: string, left: number) => `<span style="position:absolute;left:${left}%;font-size:11px;font-weight:500;color:var(--fg-40)">${label}</span>`;
  const lane = (label: string, n: number, c: string) => `<div style="display:flex;align-items:center;gap:8px;margin-top:10px">${DOT(c, 6)}${cap(label, "11px", "fg-70")}<span style="font-size:11px;color:var(--fg-40)">${n}</span></div>`;
  const TONE: Record<string, [string, string]> = { Overdue: ["red", "red"], "In progress": ["accent", "accent"], Ready: ["accent", "accent"], Upcoming: ["fg-55", "fg-55"], Done: ["green", "green"] };
  /** The word on a row → the Timeline's state, whose mark (glyph + word) the row wears. */
  const STATE: Record<keyof typeof TONE & string, TlState> = { Overdue: "overdue", "In progress": "active", Ready: "ready", Upcoming: "upcoming", Done: "done" };
  const sprint = (who: string, tag: keyof typeof TONE & string, when: string, range: string, name: string, left: number, width: number, pct: number, count: string, side: "l" | "r" = "r") => {
    const [c] = TONE[tag];
    const label = `<span class="fxm-lab" style="position:absolute;top:0;bottom:0;display:flex;align-items:center;font-size:11px;font-weight:600;white-space:nowrap;${side === "r" ? `left:calc(${left + width}% + 7px)` : `right:calc(${100 - left}% + 7px)`}">${name}</span>`;
    return `<div class="fxm-sprint" style="display:flex;align-items:center;gap:10px;margin-top:8px">
      <div class="fxm-wide" style="width:150px;flex:none;display:flex;align-items:center;gap:8px">${initials(who, 20, "8px")}<div style="min-width:0"><div style="display:flex;align-items:center;gap:6px">${sprintStateMark(STATE[tag], tag, 11)}<span style="font-size:11px;font-weight:500;color:var(--${tag === "Overdue" ? "red" : "fg-70"});white-space:nowrap">${when}</span></div><div style="margin-top:3px;font-size:11px;color:var(--fg-40);white-space:nowrap">${range}</div></div></div>
      <div style="position:relative;flex:1;height:26px">
        <div style="position:absolute;left:${left}%;width:${width}%;top:0;bottom:0;border:1px solid color-mix(in srgb, var(--${c}) 50%, transparent);background:color-mix(in srgb, var(--${c}) 9%, transparent);border-radius:6px;overflow:hidden">
          <span style="position:absolute;left:0;top:0;bottom:0;width:${pct}%;background:color-mix(in srgb, var(--${c}) 26%, transparent)"></span>
          <span style="position:relative;display:flex;align-items:center;justify-content:center;height:100%;font-size:11px;font-weight:600;color:var(--fg-70)">${count}</span>
        </div>
        ${label}
      </div>
    </div>`;
  };
  const body = `<div style="padding:0 16px 14px">
      <div style="display:flex;gap:18px;border-bottom:1px solid var(--border);font-size:12px;font-weight:500"><span style="padding:10px 0;color:var(--fg-55)">Narrative</span><span style="padding:10px 0;color:var(--fg);box-shadow:0 2px 0 var(--accent);display:inline-flex;align-items:center;gap:6px">Timeline${DOT("red", 6)}</span></div>
      <div style="margin-top:12px;font-size:11px;color:var(--fg-55)">Timeline</div>
      <div style="margin-top:2px;font-size:16px;font-weight:500;letter-spacing:-0.01em">Sprints on the calendar</div>
      <div style="margin-top:8px;display:flex;gap:12px;flex-wrap:wrap;font-size:11px;color:var(--fg-55)">${legend("green", "Done")}${legend("accent", "In progress")}${legend("fg-55", "Upcoming")}${legend("red", "Overdue")}<span style="display:inline-flex;align-items:center;gap:4px"><span style="width:2px;height:10px;background:var(--red)"></span>Today</span></div>
      <div style="margin-top:12px;${SURF};display:flex;align-items:stretch;flex-wrap:wrap">
        <div class="fxm-stats" style="display:flex;gap:14px;padding:12px 12px">${stat("3", "In progress")}${stat("1", "Upcoming")}${stat("1", "Done")}${stat("1", "Overdue", "red")}</div>
        <div class="fxm-wide" style="padding:12px 12px;border-left:1px solid var(--border)">${cap("Next due", "11px")}<div style="margin-top:4px;font-size:13px;font-weight:600">Oct 12 <span style="font-size:11px;font-weight:400;color:var(--fg-55)">in 3d</span></div><div style="margin-top:2px;font-size:11px;color:var(--fg-55)">Hardening the public API</div></div>
        <div style="flex:1 1 190px;min-width:0;padding:12px 12px;border-left:1px solid var(--border);white-space:nowrap;overflow:hidden">${cap("Tickets done · scheduled sprints", "11px")}<div style="margin-top:4px;font-size:13px;font-weight:600">13/23 <span style="font-size:11px;font-weight:400;color:var(--fg-55)">57%</span></div><div style="margin-top:6px;height:3px;background:var(--border)"><div style="width:57%;height:100%;background:var(--accent)"></div></div></div>
      </div>
      <div class="fxm-lanes" style="position:relative;margin-top:12px">
        <span style="position:absolute;z-index:1;top:16px;bottom:0;width:1.5px;background:var(--red);opacity:.8;left:calc(var(--lab) + (100% - var(--lab)) * .57)"></span>
        <div style="display:flex;gap:10px"><div class="fxm-wide" style="width:150px;flex:none"></div><div style="position:relative;flex:1;height:14px">${month("Aug", 0)}${month("Sep", 25)}${month("Oct", 50)}${month("Nov", 75)}</div></div>
        ${lane("In progress", 3, "accent")}
        ${sprint("LP", "In progress", "due in 3d", "Sep 22 – Oct 12", "Hardening the public API", 43, 16, 66, "4/6")}
        ${sprint("SO", "Ready", "all tickets closed", "Sep 15 – Oct 10", "Digest preferences", 37, 20, 100, "3/3")}
        ${sprint("MC", "Overdue", "6d overdue", "Sep 1 – Oct 3", "Notifications and digests", 26, 26, 37, "3/8")}
        ${lane("Upcoming", 1, "fg-55")}
        ${sprint("SO", "Upcoming", "starts in 11d", "Oct 20 – Nov 14", "Self-host guide", 66, 20, 0, "0/3", "l")}
        ${lane("Done", 1, "green")}
        ${sprint("LP", "Done", "", "Aug 4 – Aug 29", "Token rotation and audit log", 2, 20, 100, "3/3")}
      </div>
    </div>`;
  return win("Roadmap", hbtn("New sprint", true), body);
}

// ── My Work: the four tiles ──────────────────────────────────────────────────
function myworkMock(): string {
  const tileHead = (title: string, link: string, dot = false) => `<div style="display:flex;align-items:baseline;padding:12px 12px 0"><span style="display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600">${dot ? DOT("accent", 6) : ""}${title}</span><span style="margin-left:auto;display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--fg-40);white-space:nowrap">${link} ${ARROW}</span></div>`;
  const sub = (html: string) => `<div style="padding:3px 12px 10px;font-size:11px;color:var(--fg-55)">${html}</div>`;
  const ticket = (prio: string, title: string, status: TicketStatus, sprint: string, due: string, c: string) => `<div style="display:flex;gap:10px;padding:8px 12px;border-top:1px solid var(--border)"><span style="width:38px;flex:none;font-size:11px;font-weight:${prio === "High" ? 600 : 500};color:var(--${prio === "High" ? "fg" : "fg-40"});padding-top:1px">${prio}</span><span style="min-width:0"><span style="display:block;font-size:12px;font-weight:600;line-height:1.35">${title}</span><span style="margin-top:3px;display:flex;align-items:center;gap:4px;flex-wrap:wrap;font-size:11px;color:var(--fg-55)">${ticketStatusIcon(status, 11, false)}${TICKET_STATUS_LABEL[status]}${SEP}${sprint}${SEP}<span style="color:var(--${c})">${due}</span></span></span></div>`;
  const review = (title: string, kind: string, when: string, accept: string) => `<div style="display:flex;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--border)"><span style="flex:1;min-width:0"><span style="display:block;font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${title}</span><span style="margin-top:3px;display:flex;align-items:center;gap:4px;font-size:11px;color:var(--fg-55)">${kind}${SEP}${when}</span></span><span style="height:22px;padding:0 8px;border:1px solid var(--border);border-radius:6px;font-size:11px;font-weight:500;color:var(--fg-70);display:inline-flex;align-items:center">Reject</span><span style="height:22px;padding:0 8px;border-radius:6px;background:var(--accent);color:var(--accent-fg);font-size:11px;font-weight:500;display:inline-flex;align-items:center">${accept}</span></div>`;
  const session = (title: string, when: string) => `<div style="display:flex;align-items:baseline;gap:10px;padding:8px 12px;border-top:1px solid var(--border)"><span style="flex:1;min-width:0;font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${title}</span><span style="font-size:11px;color:var(--fg-40);white-space:nowrap">${when}</span></div>`;
  const pr = (title: string, ref: string, when: string, c: string) => `<div style="display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:center;padding:8px 12px;border-top:1px solid var(--border)">${DOT(c, 6)}<span style="min-width:0;display:flex;align-items:baseline;gap:8px"><span style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${title}</span><span style="font-family:var(--label);font-size:11px;color:var(--fg-40);flex:none">${ref}</span></span><span style="font-size:11px;color:var(--fg-40);white-space:nowrap">${when}</span></div>`;
  const body = `<div class="fxm-mywork" style="padding:16px 16px 14px">
      <div style="font-size:20px;font-weight:600;letter-spacing:-0.015em">Good morning, Maya</div>
      <div style="margin-top:3px;font-size:12px;color:var(--fg-55)">Thursday, October 9 · 2 tickets open, 2 to review, 1 handoff waiting</div>
      <div class="fxm-tiles" style="margin-top:14px">
        <div style="${SURF};overflow:hidden">${tileHead("Tickets for you", "Queue")}${sub(`2 open · <span style="color:var(--amber)">1 due this week</span>`)}
          ${ticket("Normal", "Retry-After on 429 responses", "testing", "Hardening the public API", "due Oct 12", "amber")}
          ${ticket("High", "Digest de-dupe on Mondays", "in_progress", "Notifications and digests", "overdue Oct 3", "red")}
        </div>
        <div style="${SURF};overflow:hidden">${tileHead("Needs your review", "View all", true)}
          <div style="display:flex;align-items:baseline;gap:8px;padding:2px 12px 10px"><span style="font-size:24px;font-weight:600;line-height:1.1">2</span><span style="font-size:11px;color:var(--fg-55)">1 to promote, 1 to ratify</span></div>
          ${review("Deploy process", "Proposal", "2h", "Promote")}
          ${review("ADR-0012 · Retry budget", "Decision", "1d", "Ratify")}
        </div>
        <div style="${SURF};overflow:hidden">${tileHead("Your sessions", "Feed")}${sub("1 handoff waiting for a fresh session")}
          ${session("Email digests de-duplicate on Mondays", "Oct 4")}
          ${session("Digest preferences moved to Settings", "Oct 1")}
          <div style="margin:8px 12px 12px;border:1px solid color-mix(in srgb, var(--blue) 40%, transparent);background:color-mix(in srgb, var(--blue) 7%, transparent);border-radius:7px;padding:8px 10px;display:flex;gap:8px;font-size:12px;line-height:1.45"><span style="margin-top:4px">${DOT("blue", 6)}</span><span><span style="${LBL};font-size:11px;color:var(--blue)">For you</span> Retry-After is wired, the tests aren't</span></div>
        </div>
        <div class="fxm-wide" style="${SURF};overflow:hidden"><div style="display:flex;align-items:baseline;padding:12px 12px 0"><span style="font-size:13px;font-weight:600">Repo</span><span style="margin-left:8px;font-size:11px;color:var(--fg-40)">acme/api</span><span style="margin-left:auto;display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--fg-40)">Dashboard ${ARROW}</span></div>
          <div style="padding:8px 12px 10px">${seg(["PRs", "CI", "Deploys"], 0)}</div>
          ${pr("Retry-After on 429 responses", "#145", "2h", "green")}
          ${pr("Digest de-dupe on Mondays", "#144", "1d", "amber")}
        </div>
      </div>
    </div>`;
  return win("My Work", "", body);
}

// ── Handoffs: the list, and one opened to "Where it stands" ──────────────────
function handoffsMock(): string {
  const anyone = `<span style="width:18px;height:18px;border-radius:50%;border:1px dashed var(--border-strong);display:grid;place-items:center;font-size:11px;font-weight:600;color:var(--fg-40);flex:none">–</span>`;
  const state = (s: "pending" | "claimed" | "expired") => handoffMark(s, 11);
  const row = (id: number, title: string, prompt: boolean, dir: "From" | "To", who: string, name: string, s: "pending" | "claimed" | "expired", when: string) => `<div class="fxm-hrow" style="display:grid;grid-template-columns:minmax(0,2.4fr) minmax(0,1fr) auto 46px;gap:10px;align-items:center;padding:8px 12px;border-top:1px solid var(--border)">
      <span style="display:flex;align-items:center;gap:8px;min-width:0"><span style="font-family:var(--label);font-size:11px;font-weight:600;color:var(--fg-40);flex:none">#${id}</span><span style="font-size:12px;font-weight:${s === "pending" ? 600 : 500};color:var(--${s === "pending" ? "fg" : "fg-55"});overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${title}</span>${prompt ? `<span class="fxm-wide" style="font-size:11px;color:var(--fg-40);white-space:nowrap;flex:none">+ prompt</span>` : ""}</span>
      <span style="display:flex;align-items:center;gap:6px;min-width:0">${cap(dir, "11px")}${who ? initials(who, 18, "7.5px") : anyone}<span style="font-size:12px;color:var(--fg-70);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${name}</span></span>
      ${state(s)}
      <span style="font-size:11px;color:var(--fg-40);text-align:right;white-space:nowrap">${when}</span>
    </div>`;
  const head = (label: string, n: number, top: number) => `<div style="display:flex;align-items:center;padding:${top}px 2px 7px">${cap(label, "11px", "fg-55")}<span style="margin-left:auto;font-size:11px;color:var(--fg-40)">${n}</span></div>`;
  const check = (t: string, done: boolean) => `<div style="display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:1.5"><span style="width:12px;height:12px;border-radius:4px;flex:none;margin-top:3px;display:grid;place-items:center;box-sizing:border-box;${done ? "background:var(--accent)" : "border:1.5px solid var(--border-strong)"}">${done ? `<svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="var(--accent-fg)" stroke-width="4"><path d="M20 6 9 17l-5-5"></path></svg>` : ""}</span><span style="color:var(--${done ? "fg-40" : "fg-70"})">${t}</span></div>`;
  const body = `<div style="padding:12px 16px 14px">
      <div style="font-size:12px;color:var(--fg-55)">Handoffs you sent or that were left for you. A pending handoff waits until a session claims it.</div>
      ${head("Waiting to be claimed", 2, 12)}
      <div style="${SURF};overflow:hidden;margin-top:-1px"><div style="margin-top:-1px">
        ${row(17, "Retry-After is wired, the tests aren't", true, "From", "LP", "Leo", "pending", "14m ago")}
        ${row(16, "Digest preview needs a dark theme pass", false, "To", "", "Anyone", "pending", "3h ago")}
      </div></div>
      ${head("History", 2, 14)}
      <div style="${SURF};overflow:hidden"><div style="margin-top:-1px">
        ${row(15, "Limiter is merged, the dashboard tile is not", true, "To", "SO", "Sam", "claimed", "1d ago")}
        ${row(12, "Self-host guide: the secrets section is a stub", false, "From", "SO", "Sam", "expired", "Sep 30")}
      </div></div>
      <div style="margin-top:14px;${SURF};padding:12px 16px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${state("pending")}<span style="font-family:var(--label);font-size:11px;font-weight:600;color:var(--fg-40)">#17</span><span style="font-size:12px;color:var(--fg-55)">Leo Park → You · 14m ago</span><span style="margin-left:auto;height:24px;padding:0 12px;border-radius:7px;background:var(--accent);color:var(--accent-fg);font-size:11px;font-weight:600;display:inline-flex;align-items:center">Claim</span></div>
        <div style="display:flex;align-items:baseline;margin-top:12px">${cap("Where it stands", "11px", "accent")}<span style="margin-left:auto;font-family:var(--label);font-size:11px;font-weight:600;color:var(--fg-40)">1 of 3 done</span></div>
        <div style="height:3px;background:var(--border);margin-top:8px"><div style="width:33%;height:100%;background:var(--accent)"></div></div>
        <div style="margin-top:12px;font-size:13px;font-weight:500">Return Retry-After on every 429</div>
        <div style="margin-top:3px;font-family:var(--label);font-size:11px;color:var(--fg-40)">acme/api · feat/retry-after</div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:10px">${check("429s carry Retry-After from the bucket's reset time", true)}${check("Add limiter tests for the reset edge", false)}${check("Note the header in the API doc", false)}</div>
        <div class="fxm-wide" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border);font-family:var(--label);font-size:11px;color:var(--fg-40)">src/limits/bucket.ts<br>test/limits.test.ts</div>
      </div>
    </div>`;
  return win("Relay", hbtn("New handoff", true), body);
}

// ── Artifacts: one artifact's page — versions, status, the ratified line ─────
function artifactsMock(): string {
  const bars = (ws: number[]) => ws.map((w) => `<span style="display:block;height:6px;width:${w}%;border-radius:3px;background:var(--border-strong);margin-top:8px"></span>`).join("");
  const status = ARTIFACT_STATUSES.map((s) => `<span style="padding:3px 8px;border-radius:5px;white-space:nowrap;text-transform:capitalize;${s === "ratified" ? "background:var(--accent-soft);color:var(--accent);display:inline-flex;align-items:center;gap:4px" : "color:var(--fg-55)"}">${s === "ratified" ? `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"></path><path d="m9 12 2 2 4-4"></path></svg>` : ""}${s}</span>`).join("");
  const ver = (n: number, summary: string, when: string, on = false) => `<div style="display:flex;align-items:center;gap:8px;padding:6px 12px"><span style="font-family:var(--label);font-size:12px;font-weight:600;min-width:20px">v${n}</span><span style="flex:1;min-width:0"><span style="display:block;font-size:12px;font-weight:500;color:var(--fg-70);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${summary}</span><span style="display:block;margin-top:1px;font-size:11px;color:var(--fg-40)">@leo · ${when}</span></span>${on ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.4" style="flex:none"><path d="M20 6 9 17l-5-5"></path></svg>` : ""}</div>`;
  // The artifact ITSELF: somebody's own page, shown in a sandboxed frame. So it is drawn in its own colours
  // and type (fixed values, not the app's theme tokens) — it must read as a document inside Trov, not as
  // more of Trov. Here: an HTML design for the 429 response, the response on the left, the budget on the right.
  // (`.fxm-art*` in trov.css: the colours live there, since nothing drawn here carries a literal colour.)
  const hdr = (k: string, v: string) => `<div><span class="fxm-art-k">${k}</span><span class="fxm-art-dim">:</span> <span class="fxm-art-v">${v}</span></div>`;
  const page = `<div class="fxm-art">
          <div class="fxm-art-eyebrow">Design · public API</div>
          <div class="fxm-art-title">What a caller sees over budget</div>
          <div class="fxm-art-cols">
            <div class="fxm-art-code" style="border-radius:6px">
              <div><span class="fxm-art-dim">HTTP/1.1</span> <span class="fxm-art-err">429</span> Too Many Requests</div>
              ${hdr("Retry-After", "30")}${hdr("X-RateLimit-Remaining", "0")}${hdr("X-RateLimit-Reset", "1760003400")}
            </div>
            <div class="fxm-wide fxm-art-side">
              <div class="fxm-art-num"><b>600</b><span>requests / minute, per organization</span></div>
              <div class="fxm-art-meter" style="border-radius:5px"><span></span></div>
              <div class="fxm-art-note">Over the line, the answer says when to come back, in seconds.</div>
            </div>
          </div>
        </div>`;
  const body = `<div style="padding:14px 16px 14px">
      <div style="display:flex;align-items:center;gap:10px"><span style="font-size:20px;font-weight:600;letter-spacing:-0.02em;min-width:0">Rate limit headers: design</span>
        <span style="margin-left:auto;display:inline-flex;align-items:center;gap:8px;border:1px solid color-mix(in srgb, var(--green) 45%, transparent);background:color-mix(in srgb, var(--green) 9%, transparent);color:var(--green);border-radius:7px;padding:3px 8px;font-size:11px;font-weight:600;flex:none">Org<span style="width:22px;height:12px;border-radius:6px;background:var(--green);position:relative"><span style="position:absolute;top:2px;right:2px;width:8px;height:8px;border-radius:4px;background:var(--surface)"></span></span></span></div>
      <div style="margin-top:12px;${SURF};overflow:hidden">
        <div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--border)">
          <span style="display:inline-flex;align-items:center;gap:6px;border:1px solid var(--border);border-radius:6px;padding:3px 8px;font-size:12px;font-weight:600;white-space:nowrap">v3 ${cap("Latest", "11px")}</span>
          <span class="fxm-wide" style="flex:1;min-width:0;font-family:var(--label);font-size:11px;color:var(--fg-40);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">trov.dev/acme/#artifacts/rate-limit-headers-design</span>
          <span style="margin-left:auto;display:inline-flex;border:1px solid var(--border);border-radius:7px;padding:2px;gap:2px;font-size:11px;font-weight:500">${status}</span>
          <span class="fxm-wide" style="font-size:11px;font-weight:500;color:var(--fg-70);border:1px solid var(--border);border-radius:6px;padding:3px 8px;white-space:nowrap">+ New version</span>
        </div>
        ${page}
      </div>
      <div style="margin-top:8px;font-size:11px;color:var(--fg-55)">Ratified v3 by Maya · 2d ago</div>
      <div class="fxm-tiles" style="margin-top:12px">
        <div style="${SURF};overflow:hidden;padding-bottom:4px"><div style="padding:8px 12px 4px">${cap("Versions", "11px")}</div>
          ${ver(3, "Adds X-RateLimit-Reset", "3d ago", true)}${ver(2, "Retry-After in seconds, not a date", "5d ago")}${ver(1, "First draft", "6d ago")}
          <div style="height:1px;background:var(--border);margin:4px 8px"></div>
          <div style="display:flex;align-items:center;gap:8px;padding:6px 12px;font-size:12px;font-weight:500;color:var(--fg-70)"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" style="flex:none"><path d="M8 3v18M16 3v18M3 8h5M16 16h5"></path></svg>Compare v2 → v3</div>
        </div>
        <div style="${SURF};overflow:hidden"><div style="display:flex;align-items:center;padding:8px 12px 8px">${cap("Linked work", "11px")}<span style="margin-left:auto;font-size:11px;color:var(--fg-55)">+ Attach ticket</span></div>
          <div style="display:flex;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--border);font-size:12px"><span style="color:var(--fg-40)">#212</span><span style="font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Rate limiting on the public API</span></div>
          <div style="display:flex;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--border);font-size:12px">${DOT("accent", 6)}<span style="font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Hardening the public API</span><span style="margin-left:auto;font-size:11px;color:var(--fg-40)">sprint</span></div>
        </div>
      </div>
    </div>`;
  return win(`<span style="color:var(--fg-55);font-weight:500">Artifacts</span> <span style="color:var(--fg-40);font-weight:400">›</span> Rate limit headers: design`, "", body);
}

// ── Links: Relay › Links — the arc diagram over the live link cards ──────────
// Two of Maya's own sessions (Claude Code on a branch, and a web chat) on an OPEN link, leaving each other notes while
// their work overlaps, and a request from Leo waiting for her answer. Still: the dots are a fixed scatter along each
// line (what link-line.ts paints under reduced motion), never a canvas, so nothing here moves or needs a script.
type ClientKind = "code" | "chat" | "ask";
/** A client's small line icon (links.ts `clientIcon`: a terminal, a speech bubble, Ask's spark; a dashed ring for a
 *  side with no session yet). */
export function linkClientIcon(kind: ClientKind | null, size = 16): string {
  const p = kind === "code" ? '<path d="M3 4.5l3 3-3 3M7.5 11h5"/>'
    : kind === "chat" ? '<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>'
    : kind === "ask" ? '<path d="M8 2.5l1.3 3.7 3.7 1.3-3.7 1.3L8 12.5l-1.3-3.7L3 7.5l3.7-1.3z"/>'
    : '<circle cx="8" cy="8" r="4.5" stroke-dasharray="1.6 1.8"/>';
  return `<svg viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
}
/** The diagram's geometry, in links.ts's canvas units (HERO_W × HERO_H = 720 × 330): you (the hub) at x 56 on the
 *  base line (y 158), two stations at x 300 and 540 (`STATION_X[2]`), a teammate on the person row (y 282). */
const LH = { w: 720, h: 330, base: 158, hub: 56, code: 300, chat: 540, person: 282, leo: 470 } as const;
/** A fixed scatter of dots along a cubic from a to b: what the line's particles look like held still. */
function dotsAlong(a: [number, number], c1: [number, number], c2: [number, number], b: [number, number], n: number, bold: number): string {
  const at = (u: number, i: 0 | 1) => { const m = 1 - u; return m * m * m * a[i] + 3 * m * m * u * c1[i] + 3 * m * u * u * c2[i] + u * u * u * b[i]; };
  let out = "";
  for (let k = 0; k < n; k++) {
    const u = (k + 0.5) / n;
    const j = Math.sin(k * 12.9898 + n * 78.233) * 43758.5453;
    const f = j - Math.floor(j);
    const x = at(u, 0), y = at(u, 1) + (f - 0.5) * 7;
    const r = 1.5 + f * 1.6 * bold;
    out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="currentColor" opacity="${(0.3 + 0.6 * f * bold).toFixed(2)}"></circle>`;
  }
  return out;
}
/** The arc diagram, still. Every word is SVG text, so it scales with the drawing and a phone keeps it whole. */
export function linksDiagram(): string {
  const B = LH.base;
  const arcTop = B - 2 * (34 + 0.24 * (LH.chat - LH.code)); // link-line.ts `arcHeight(span)`, as the cubic's handles
  const station = (x: number, kind: ClientKind, word: string, sub: string) => `
      <circle cx="${x}" cy="${B}" r="17" style="fill:var(--surface);stroke:color-mix(in srgb, var(--accent) 45%, var(--border))" stroke-width="1"></circle>
      <svg x="${x - 9}" y="${B - 9}" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${linkClientIcon(kind).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</svg>
      <text x="${x}" y="${B + 36}" text-anchor="middle" style="fill:var(--fg-70);font-size:16px;font-weight:600;font-family:var(--sans)">${word}</text>
      ${sub ? `<text x="${x}" y="${B + 54}" text-anchor="middle" style="fill:var(--fg-40);font-size:13px;font-family:var(--code)">${sub}</text>` : ""}`;
  const face = (x: number, y: number, r: number, text: string, color: string) => `
      <circle cx="${x}" cy="${y}" r="${r}" style="fill:color-mix(in srgb, var(--${color}) 16%, var(--bg))"></circle>
      <text x="${x}" y="${y + r * 0.36}" text-anchor="middle" style="fill:var(--${color});font-size:${(r * 0.95).toFixed(1)}px;font-weight:600;font-family:var(--sans)">${text}</text>`;
  return `<svg class="fxm-lh" viewBox="0 0 ${LH.w} ${LH.h}" width="100%" style="display:block;color:var(--accent);max-height:100%" aria-hidden="true">
      ${dotsAlong([LH.hub + 16, B], [LH.hub + 90, B], [LH.code - 90, B], [LH.code - 18, B], 16, 0.55)}
      ${dotsAlong([LH.code + 18, B], [LH.code + 80, B], [LH.chat - 80, B], [LH.chat - 18, B], 14, 0.55)}
      ${dotsAlong([LH.code + 6, B - 16], [LH.code + 30, arcTop], [LH.chat - 30, arcTop], [LH.chat - 6, B - 16], 30, 1)}
      ${dotsAlong([LH.code + 18, B + 5], [LH.code + 95, B + 22], [LH.leo - 75, LH.person], [LH.leo - 21, LH.person], 13, 0.5)}
      ${face(LH.hub, B, 15, "MC", "accent")}
      <text x="${LH.hub}" y="${B - 24}" text-anchor="middle" style="fill:var(--fg-55);font-size:13px;font-weight:600;font-family:var(--sans)">You</text>
      ${station(LH.code, "code", "Claude Code", "feat/retry-after")}
      ${station(LH.chat, "chat", "Web chat", "")}
      ${face(LH.leo, LH.person, 13, "LP", "blue")}
      <circle cx="${LH.leo}" cy="${LH.person}" r="19" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2 3" opacity=".7"></circle>
      <text x="${LH.leo + 28}" y="${LH.person + 5}" style="fill:var(--accent);font-size:13px;font-weight:600;font-family:var(--sans)">Leo</text>
    </svg>`;
}
/** One live link card (links.ts `linkCard`): the two sides on a slim strip, #n with the topic, its mark and when, the
 *  reason, the newest note with "N new" (or the placeholder), and the steps — drawn, never buttons. */
export interface LinkCardMock {
  id: number; left: string; right: string; title: string; mark: string; when: string; why: string;
  note: { who: string; text: string; when: string; fresh: number } | null; placeholder?: string;
  steps: { label: string; accent?: boolean }[]; asking?: boolean; open: boolean;
}
export function linkCardMock(c: LinkCardMock): string {
  const dots = `<svg width="26" height="6" viewBox="0 0 26 6" aria-hidden="true" style="flex:none;color:var(--accent);opacity:${c.open ? 0.9 : 0.35}">${[3, 9, 15, 21].map((x) => `<circle cx="${x + 1}" cy="3" r="1.3" fill="currentColor"></circle>`).join("")}</svg>`;
  const note = c.note
    ? `<span style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span style="color:var(--fg-55);font-weight:500">${c.note.who}</span> <span style="color:var(--fg-70)">${c.note.text}</span></span><span style="flex:none;color:var(--fg-40);font-family:var(--label);font-size:11px">${c.note.when}</span>${c.note.fresh > 0 ? `<span style="flex:none;color:var(--accent);font-weight:600;font-size:11px">${c.note.fresh} new</span>` : ""}`
    : `<span style="color:var(--fg-40)">${c.placeholder ?? "No notes yet"}</span>`;
  const step = (s: { label: string; accent?: boolean }) => `<span style="display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:7px;font-size:11px;font-weight:600;white-space:nowrap;${s.accent ? "background:var(--accent);color:var(--accent-fg)" : "border:1px solid var(--border-strong);color:var(--fg-70)"}">${s.label}</span>`;
  return `<div class="cnpy-lcard" style="${SURF};font-size:12px${c.asking ? ";border-color:color-mix(in srgb, var(--accent) 55%, var(--border));background:color-mix(in srgb, var(--accent) 4%, var(--surface))" : ""}">
      <div class="cnpy-lcard-strip"><span class="cnpy-lcard-side">${c.left}</span>${dots}<span class="cnpy-lcard-side">${c.right}</span></div>
      <div class="cnpy-lcard-title"><span style="font-family:var(--label);font-size:11px;font-weight:600;color:var(--fg-40);flex:none">#${c.id}</span><span style="min-width:0;flex:1;font-size:13px;font-weight:600;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${c.title}</span>${c.mark ? `<span style="flex:none">${c.mark}</span>` : ""}<span style="flex:none;font-size:11px;color:var(--fg-40);font-family:var(--label);white-space:nowrap">${c.when}</span></div>
      <div style="font-size:12px;color:var(--fg-55);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${c.why}</div>
      <div class="cnpy-lcard-note" style="font-size:12px">${note}</div>
      <div class="cnpy-lcard-foot"><span style="display:flex;gap:6px;margin-left:auto;flex:none">${c.steps.map(step).join("")}</span></div>
    </div>`;
}
/** A side as a card's strip draws it (links.ts `sideAsClient`): your client's icon and word, or a teammate's photo,
 *  first name and client; a side of yours not joined yet reads "not joined". */
const lside = (kind: ClientKind | null, word: string, branch = "") =>
  `<span class="cnpy-lcard-ico" style="border-radius:50%">${linkClientIcon(kind)}</span><span class="cnpy-lcard-txt">${kind ? word : `<span style="color:var(--fg-40)">not joined</span>`}${branch ? ` <span style="font-family:var(--code);font-size:11px;color:var(--fg-55)">${branch}</span>` : ""}</span>`;
const lperson = (who: string, first: string, client: string) =>
  `${initials(who, 16, "7px")}<span class="cnpy-lcard-txt">${first}<span style="color:var(--fg-40)">, ${client}</span></span>`;
/** The page's two live links: Maya's own sessions, open, with notes waiting; Leo's request, waiting for her. */
export const LINK_CARDS: readonly LinkCardMock[] = [
  {
    id: 12, open: true, left: lside("code", "Claude Code", "feat/retry-after"), right: lside("chat", "Web chat"),
    title: "Between your sessions", mark: "", when: "4m ago", why: "Both are changing the 429 response",
    note: { who: "your agent", text: "Renamed retryAfter to retry_after in the bucket; merging tonight", when: "4m ago", fresh: 2 },
    steps: [{ label: "Close" }],
  },
  {
    id: 13, open: false, asking: true, left: lperson("LP", "Leo", "Claude Code"), right: lside(null, ""),
    title: "Leo asks to link about PR #142", mark: linkMark("requested", 11), when: "12m ago", why: "Same limiter, different files",
    note: null, placeholder: "Notes start once it's open",
    steps: [{ label: "Decline" }, { label: "Accept", accent: true }],
  },
];
function linksMock(): string {
  const past = (id: number, topic: string, between: string, end: string, when: string, notes: number) => `<div class="fxm-hrow" style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1.5fr) auto;gap:10px;align-items:center;padding:8px 12px;border-top:1px solid var(--border)">
      <span style="min-width:0"><span style="display:flex;align-items:baseline;gap:8px;min-width:0"><span style="font-family:var(--label);font-size:11px;font-weight:600;color:var(--fg-40);flex:none">#${id}</span><span style="font-size:12px;font-weight:500;color:var(--fg-70);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${topic}</span></span><span style="display:block;font-size:11px;color:var(--fg-40);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${between}</span></span>
      <span style="font-size:12px;color:var(--fg-55);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${end}</span>
      <span style="font-size:11px;color:var(--fg-40);text-align:right;font-family:var(--label);white-space:nowrap">${when}<span style="display:block;margin-top:2px">${notes} notes</span></span>
    </div>`;
  const body = `<div class="fxm-stack" style="padding:10px 16px 14px;gap:10px">
      <div style="flex:1 1 auto;min-height:0;display:flex;justify-content:center">${linksDiagram()}</div>
      <div style="flex:none;font-size:12px;color:var(--fg-55);text-align:center;line-height:1.5">Connect your own sessions — a coding agent, a web chat, an Ask thread — so they leave each other notes while the work overlaps; you can link with a teammate's session too.</div>
      <div style="flex:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:10px">${LINK_CARDS.map(linkCardMock).join("")}</div>
      <div class="fxm-wide" style="flex:none">
        <div style="display:flex;align-items:center;padding:4px 2px 8px">${cap("Past", "11px", "fg-55")}<span style="margin-left:auto;font-size:11px;color:var(--fg-40)">1</span></div>
        <div style="${SURF};overflow:hidden"><div style="margin-top:-1px">${past(9, "PR #138", "Your Claude Code session and web chat: Splitting the limiter config", "Closed by you: merged", "2d ago", 6)}</div></div>
      </div>
    </div>`;
  return win(`<span style="color:var(--fg-40);font-weight:500">Relay ›</span> Links`, hbtn("Start a link", true), body);
}

const MOCKS: Record<MockKey, () => string> = { review: reviewMock, docs: docsMock, feed: feedMock, tickets: ticketsMock, roadmap: roadmapMock, mywork: myworkMock, handoffs: handoffsMock, links: linksMock, artifacts: artifactsMock };
/** The dialog's drawing of a screen. Inert markup; the caller wraps it in `aria-hidden`. */
export function featureMock(key: MockKey): string {
  return MOCKS[key]();
}
/** What a mock SAYS, tags stripped — for the test that pins its vocabulary. */
export const mockText = (key: MockKey): string => featureMock(key).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
