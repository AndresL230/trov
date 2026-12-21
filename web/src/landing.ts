// ── Landing: the signed-out screen ──────────────────────────────────────────
// Ported from the Claude Design project d8f0c2b0-da50-49f8-964f-ee647908406b
// (`Canopy Site.dc.html`). It replaces the old bare login card: a signed-out
// visitor lands on the product page, and "Sign in" opens the provider dialog
// (GitHub or Google — either creates an account).
//
// Deltas from the canvas file, all deliberate:
//   • `style-hover` pseudo-props → the `.site-*` classes in trov.css.
//   • In-page links are `siteJump` buttons, not `#how` anchors: the URL hash is
//     the app's route AND the sign-in return-to (an email deep link must survive
//     a visit to the landing page), so the landing never writes it.
//   • The theme toggle is the app's `cycleTheme` (Light ⇄ Dark) and
//     reads the app's theme, instead of the canvas's own light/dark store.
//   • Sign in is in the nav (top right) and is the hero's first button ("Sign up
//     free": sign-in IS sign-up, either provider creates the account). Reopened from
//     inside the app, that button opens the Guide instead.
//   • Pricing (not in the canvas): the last section is web/src/pricing.ts, the same
//     render the standalone /pricing page uses.
//   • The frame (2026-12-21, the owner: voidzero.dev's direction, and no banner or background behind the hero):
//     one hairline column down the page, sections divided by full-width hairlines with a small square where
//     they cross, a plain centred hero, and TWO dark bands, never next to each other (the module
//     picker, Run it yourself). No purple slab on this page.
//   • The page is `data-morph="landing"` and the dialog a `data-overlay`, so opening
//     or closing Sign in patches the page in place: nothing in it is rebuilt or replays.
//   • The tour is explorable (2026-10): each mockup is a card that opens the feature
//     in a large dialog (`featureDialog`, a second `data-overlay`) — the same mockup
//     drawn big, what the Guide says about it, and previous / next through all nine.
//     site-feature.ts owns its opening, stepping, closing, keys and focus.
//   • A phone (2026-10): under 900px the nav is one row and the rest is the menu (`menuSheet`, a third
//     `data-overlay`; site-menu.ts). Under 640px the page is re-laid by ONE block in trov.css ("the site on
//     a phone") through the class hooks this file emits (`site-band`, `site-tour-copy`, `site-hero-*`,
//     `site-hide-ph`, …): never a second copy of the markup. docs/architecture/web-ui.md has the rules.
//   • Motion (not in the canvas): the mockups act out the product. Elements carry
//     `data-rv` and render hidden; landing-motion.ts plays them as they scroll in
//     and the CSS in trov.css runs the choreography, each step timed by `--d`.
//   • The page (2026-12): the hero over the loop shown happening, once (`heroLoop`); the problem; the module picker
//     (`tour`: a column of ten modules, every panel in the markup) over the smaller features; "Only people
//     decide" with the security points as its proof; For agents; Run it yourself; the plans.

import { esc } from "./ui";
import { trovMark } from "@shared/mark";
import { SELF_HOSTING_PATH, TROV_REPO, offersSelfHosting, selfHostNavLink, siteFooter, siteMark as mark, skipLink } from "./site-chrome";
import { pricingSection } from "./pricing";
import { segmented } from "./segmented";
import { tabBar } from "./tabs";
import { PLANS, seatsPhrase } from "@shared/plans";
import { CHECKOUT_TAX, PRICING, RENEWAL_TERMS, canPurchasePlan, formatPrice, purchaseHref } from "@shared/pricing";
import { REFUNDS_PATH, consentHtml } from "@shared/legal-core";
import { CONNECTION_NOTE, connectSteps } from "./mcp-connect";
import { MCP_TOOL_NAMES } from "@shared/mcp-tools.generated";
import { MCP_TOOL_GROUPS, mcpToolCountPhrase } from "@shared/mcp-tools-core";
import { productQuestions } from "./site-questions";
import { TOUR_TABS, tourTab, type FeatureState, type PlainKey, type TourTab } from "./site-feature-core";
import { pagePath } from "@shared/site-pages";
import { AGENT_TAG, DOC_BUTTONS, DOC_CRUMB, LINK_CARDS, PROPOSAL, WAITING, diffLine, docBanner, docState, featureMock, initials, linkCardMock, linksDiagram, paneHead, paneRows, reviewMeta, verdictButtons } from "./landing-mocks";
import { LINK_LIVE_MAX } from "@shared/links";
import { glyphMark, handoffMark, stateMark } from "./marks";
import { signInProviders } from "./instance";


// Who says what, ONCE (the 2026-10 redundancy pass — keep it that way):
//   • open sign-up, no invitation ........ the line under the hero's buttons
//   • the loop ........................... the hero's three steps (`heroLoop`), nowhere else
//   • only people decide ................. the authority section (the rule) with every person-only verdict
//                                          listed beside it as its proof; a tour panel does not restate it
//   • whose data it is, where the source is  the pricing Questions (pricing.ts), not Security
//   • running Trov yourself .............. the "Run it yourself" block (`selfHost`), just above the plans; so the
//                                          plans' own self-hosting line is off here, and the Questions' answer
//                                          keeps one sentence and a link to the guide
//   • the install commands and the three connect steps  the plugin card (mcp-connect.ts)
//   • a feature's detail ................. its dialog (TOUR_FACTS); its tab keeps one paragraph
//
// Reveal keys already played, for THIS render (set by landingView). A played
// element renders settled (`is-done`), so a rerender — the theme toggle, the
// sign-in dialog — never replays or re-hides it.
let seen: ReadonlySet<string> = new Set();

/** Scroll-reveal hook: `data-rv` plus the class list (an element has one class attribute). */
function rv(key: string, extra = ""): string {
  return `data-rv="${key}" class="site-rv${extra ? ` ${extra}` : ""}${seen.has(key) ? " is-done" : ""}"`;
}
/** When a motion step starts, in ms after its section is revealed (an inline-style fragment). */
const at = (ms: number) => `--d:${Math.round(ms)}ms;`;
/** Text that types itself in, one clip step per character. Returns [html, end ms]. */
function typed(text: string, start: number, msPerChar = 30): [string, number] {
  const t = text.length * msPerChar;
  return [`<span class="site-type" style="${at(start)}--n:${text.length};--t:${t}ms">${esc(text)}</span>`, start + t];
}


const GH_MARK = (size: number) => `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.19 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"></path></svg>`;

const SUN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="4.2"></circle><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"></path></svg>`;
const MOON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"></path></svg>`;
/** The accent check, drawn on (stroke) when its section plays. */
const check = (size: number, start: number, extra = "", tone = "var(--accent)") => `<svg class="site-check" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${tone}" stroke-width="2.4" style="flex:none;${at(start)}${extra}"><path d="M20 6 9 17l-5-5"></path></svg>`;

// ── shared pieces of the canvas's repeated markup ────────────────────────────
const MONO_EYEBROW = "font-family:var(--label);font-size:13px;font-weight:500;color:var(--accent)";
const GROUP_LABEL = "font-family:var(--label);font-size:12px;font-weight:500;color:var(--fg-40)";
const H2 = "margin:0;font-size:clamp(28px, 3.4 * var(--vw), 38px);font-weight:600;letter-spacing:-0.025em";
const LEDE = "margin:14px 0 0;max-width:560px;font-size:16px;line-height:1.6;color:var(--fg-70);text-wrap:pretty";
/** One section of the page, in the frame (trov.css `.site-band`): a full-width ground around the hairline column,
 *  ruled off from the one above. `kicker` is the small code-face label in the section's own ruled row; `dark` is
 *  one of the page's two dark bands, which read the dark theme's tokens in both themes. `id` is its nav jump target. */
function band(inner: string, o: { id?: string; kicker?: string; dark?: boolean } = {}): string {
  return `<section${o.id ? ` id="site-${o.id}"` : ""} class="site-sec site-band${o.dark ? " is-dark" : ""}"${o.dark ? ' data-cnpy-theme="dark"' : ""}>
    <div class="site-band-in">${o.kicker ? `<div class="site-band-k">${o.kicker}</div>` : ""}${inner}</div>
  </section>`;
}
const MOCK = "border:1px solid var(--border);border-radius:12px;box-shadow:var(--lift-shadow);overflow:hidden";

function segTab(text: string, on: boolean, divider = false): string {
  return `<span style="padding:3px 10px;${on ? "background:var(--fill-active);color:var(--fg)" : "color:var(--fg-55)"}${divider ? ";border-left:1px solid var(--border)" : ""}">${text}</span>`;
}
/** A section heading block (h2 + optional lede) that rises in on scroll. */
function heading(key: string, title: string, lede = ""): string {
  return `<div ${rv(key, "site-band-h")}>
    <h2 style="${H2}">${title}</h2>
    ${lede ? `<p class="site-lede" style="${LEDE}">${lede}</p>` : ""}
  </div>`;
}
/** One feature of the tour: its copy and teaser on the page AND the dialog it opens into. */
interface TourItem { key: TourKey | PlainKey; name: string; title: string; body: string; mockStyle: string; mock: string }
const EXPAND = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"></path><path d="M20 4l-7 7"></path><path d="M10 20H4v-6"></path><path d="M4 20l7-7"></path></svg>`;
/** The ONE labelled control that opens a feature's dialog (site-feature.ts returns focus to it on close). */
const exploreBtn = (key: TourKey, name: string) =>
  `<button type="button" data-act="openFeature" data-arg="${key}:btn" aria-haspopup="dialog" class="site-explore" style="border-radius:8px">Explore ${name}${EXPAND}</button>`;
/** A module in its panel: its promise, one paragraph and its teaser. Where it has a dialog, Explore opens it and the
 *  mockup is the same action for a pointer (a card under the `hitArea` pattern, out of the tab order and hidden
 *  from a screen reader, so the module has ONE control). */
const hasDialog = (k: TourItem["key"]): k is TourKey => (TOUR_KEYS as readonly string[]).includes(k);
function tourItem(it: TourItem): string {
  const fx = hasDialog(it.key);
  return `<div class="site-tour-copy">
      <div class="site-tour-n">${it.name}</div>
      <h3 class="site-tour-h">${it.title}</h3>
      <p class="site-tour-body">${it.body}</p>
      ${fx ? exploreBtn(it.key as TourKey, it.name) : ""}
    </div>
    <div class="site-stage"><div class="site-lift${fx ? " site-fxcard cnpy-hitbox" : ""}"${fx ? ` data-fx="${it.key}"` : ' aria-hidden="true"'} style="${it.mockStyle}">${it.mock}${fx ? `<button type="button" data-act="openFeature" data-arg="${it.key}" class="cnpy-hit" tabindex="-1" aria-hidden="true"></button>` : ""}</div></div>`;
}

// ── nav ──────────────────────────────────────────────────────────────────────
// The bar's jumps, in the page's order: the hero's loop, the modules, the authority section, For agents, the plans.
const SECTIONS: readonly (readonly [string, string])[] = [["how", "How it works"], ["tour", "Modules"], ["security", "Security"], ["agents", "For agents"], ["pricing", "Pricing"]];
const MENU = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"></path></svg>`;
const CLOSE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>`;
const GO = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"></path></svg>`;

// Under 900px the section links, GitHub, the theme toggle and Sign in leave the bar (`.site-nav-x`) and the
// menu button takes their place: the bar is one row — mark, name, the accent button, Menu. The button is
// always emitted (the nav's structure never changes); trov.css shows it under 900px only.
function nav(dark: boolean, signedIn: boolean, menuOpen = false): string {
  const link = ([arg, label]: readonly [string, string]) => `<button data-act="siteJump" data-arg="${arg}" class="site-navlink">${label}</button>`;
  return `<nav class="site-nav" aria-label="Site" style="position:sticky;top:0;z-index:var(--z-sticky);background:color-mix(in srgb, var(--bg) 86%, transparent);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)">
    <div class="site-navin" style="max-width:1200px;margin:0 auto;padding:0 24px;height:60px;display:flex;align-items:center;gap:28px">
      <button data-act="siteJump" data-arg="top" class="site-nav-home" style="display:flex;align-items:center;gap:8px;padding:0;color:var(--fg)">
        ${mark(20)}
        <span style="font-size:16px;font-weight:600;letter-spacing:-0.01em">Trov</span>
      </button>
      <div class="site-hide-sm" style="display:flex;gap:4px;margin-left:8px">
        ${SECTIONS.map(link).join("")}
        ${selfHostNavLink()}
      </div>
      <div class="site-nav-r" style="margin-left:auto;display:flex;align-items:center;gap:10px">
        <a href="${TROV_REPO}" target="_blank" rel="noopener" title="GitHub" aria-label="Trov's source on GitHub" class="site-iconbtn site-nav-x">${GH_MARK(17)}</a>
        <button data-act="cycleTheme" title="Toggle theme" aria-label="Toggle theme" class="site-iconbtn site-nav-x" style="border:1px solid var(--border)">${dark ? MOON : SUN}</button>
        ${signedIn
          ? `<button data-act="siteBack" class="cnpy-accentbtn site-nav-cta" style="padding:8px 16px;border-radius:8px;background:var(--accent);color:var(--accent-fg);font-size:14px;font-weight:600;white-space:nowrap">Back to the app</button>`
          // Two ways in, said apart: a quiet Sign in for someone with an account, and the page's one accent
          // button for someone without (Get started, the hero's label), which opens the dialog on its plan choice.
          : `<button data-act="openSignIn" data-field="navSignIn" class="site-nav-signin site-nav-x" style="border-radius:8px">Sign in</button>
        <button data-act="openSignIn" data-arg="signup" data-field="navStart" class="cnpy-accentbtn site-nav-cta" style="padding:8px 16px;border-radius:8px;background:var(--accent);color:var(--accent-fg);font-size:14px;font-weight:600;white-space:nowrap">Get started</button>`}
        <button type="button" data-act="openSiteMenu" data-field="siteMenuBtn" aria-haspopup="dialog" aria-expanded="${menuOpen}" aria-controls="site-menu" aria-label="Menu" class="site-iconbtn site-menubtn" style="border:1px solid var(--border)">${MENU}</button>
      </div>
    </div>
  </nav>`;
}

// ── the menu (under 900px) ───────────────────────────────────────────────────
// What the bar dropped, as a sheet: the five sections and Self-host (a link to its docs page, as in the bar),
// the theme, GitHub, and the two ways in. ONE
// root-level `data-overlay`, so opening it, toggling the theme inside it and closing it patch the page in
// place (morph.ts) — nothing behind is rebuilt, and no reveal replays. site-menu.ts owns its focus, its
// keys (Esc, the Tab trap), the scroll lock and its exit; a section link closes it, then scrolls ONCE.
// A phone gets a bottom sheet (the app's rule for every modal); a tablet a card under the button.
function menuSheet(dark: boolean, signedIn: boolean): string {
  const jump = ([arg, label]: readonly [string, string]) => `<button type="button" data-act="siteJump" data-arg="${arg}" class="site-menu-link" style="border-radius:10px"><span>${label}</span>${GO}</button>`;
  const ways = signedIn
    ? `<button type="button" data-act="siteBack" class="site-btn site-btn-accent">Back to the app</button>`
    : `<button type="button" data-act="openSignIn" data-field="menuSignIn" class="site-btn site-btn-outline">Sign in</button>
          <button type="button" data-act="openSignIn" data-arg="signup" data-field="menuStart" class="site-btn site-btn-accent">Get started</button>`;
  return `<div data-overlay="sitemenu" class="site-menu">
    <div data-act="closeSiteMenu" class="site-menu-back"></div>
    <div class="site-menu-wrap">
      <div id="site-menu" role="dialog" aria-modal="true" aria-labelledby="site-menu-t" class="site-menu-sheet" style="border-radius:16px">
        <div class="site-menu-head">
          <span id="site-menu-t" class="site-menu-t">Menu</span>
          <button type="button" data-act="closeSiteMenu" aria-label="Close menu" class="site-menu-x" style="border-radius:8px">${CLOSE}</button>
        </div>
        <nav aria-label="Sections" class="site-menu-links">${SECTIONS.map(jump).join("")}${offersSelfHosting() ? `<a href="${SELF_HOSTING_PATH}" class="site-menu-link" style="border-radius:10px;text-decoration:none"><span>Self-host</span>${GO}</a>` : ""}</nav>
        <div class="site-menu-tools">
          <button type="button" data-act="cycleTheme" data-field="menuTheme" class="site-menu-tool" style="border-radius:10px"><span>Theme</span><span class="site-menu-val">${dark ? "Dark" : "Light"}${dark ? MOON : SUN}</span></button>
          <a href="${TROV_REPO}" target="_blank" rel="noopener" class="site-menu-tool" style="border-radius:10px"><span>Source on GitHub</span><span class="site-menu-val">${GH_MARK(16)}</span></a>
        </div>
        <div class="site-menu-ways">
          ${ways}
        </div>
      </div>
    </div>
  </div>`;
}

// ── 1 · hero: the loop, shown happening ──────────────────────────────────────
// The signature moment: the headline rises in word by word, and under it ONE composition shows what only Trov
// does, as three linked steps ruled into the page's frame:
//   01  an agent's session: it loads context, builds on it, records the session and says what it staged
//   02  Review: that change arrives as a proposal (its diff, whose agent wrote it), and a person presses Promote
//   03  the team's memory: the Library page at its new version, and the Feed entry for what shipped
// It plays ONCE, in that order, when the window is revealed (each part's `--d`, in ms after the reveal, on the
// page's own motion helpers: `site-st`, `site-type`, `site-check`, `site-swap`, `site-bar`, `site-ring`), and
// rests on its last frame: every line said, the proposal promoted, the page at Version 3. That last frame is
// each element's settled style, so reduced motion, no script and the prerendered page all show it whole.
// The Feed entry lands when the session is recorded (a feed entry is posted, not staged); only the doc waits
// for the person. Nothing in the window changes size as it plays: a part that arrives was holding its place.
// The step labels are the retired "Orient, work, record" section's own copy; the panels are pictures
// (`aria-hidden`, `inert`), and the labels and captions are the text a reader or a crawler gets.
// The COPY is never hidden: it is the page's first words, prerendered (site-prerender.ts), so it is
// rendered settled (`is-done`, no `data-rv` — nothing waits on the script) and its rise is CSS alone,
// transform only (trov.css `.site-hero-in .site-st`), from the first paint. The window is the script's.

/** The loop's three steps: a label and one sentence each (the sentences are the old loop section's and the Guide's). */
export const LOOP_STEPS = [
  { n: "01", label: "Orient, work, record", caption: "On request, the agent reads what actually shipped from git and GitHub and sends one batch of updates." },
  { n: "02", label: "Review", caption: "The live doc stays untouched until a person promotes it." },
  { n: "03", label: "Library and Feed", caption: "Promote makes it live, and History keeps every earlier version." },
] as const;

function heroLoop(): string {
  // The clock, in ms after the window is revealed. One story, each beat after the one before it.
  const T0 = 600;
  const TYPE = 18; // ms a typed character
  const CMD = "> add per-org limits to /search", REC = "> record this session";
  const cmdEnd = T0 + CMD.length * TYPE;
  const tLoad = cmdEnd + 160, tRead = tLoad + 200, tBuild = tRead + 220;
  const tRec = tBuild + 420, recEnd = tRec + REC.length * TYPE;
  const tSkill = recEnd + 160, tFeed = tSkill + 220, tDocs = tFeed + 170, tStaged = tDocs + 220;
  const tArrive = tStaged + 380;        // the proposal reaches Review
  const tRing = tArrive + 800;          // Promote draws the eye…
  const tPress = tRing + 800;           // …and is pressed
  const tVerdict = tPress + 200;        // Promoted
  const tLive = tVerdict + 320;         // the Library page is at its new version

  const SOFT = "rgba(237,233,226,0.6)", TEXT = "rgba(237,233,226,0.85)";
  const tdot = `<span style="width:8px;height:8px;border-radius:50%;background:rgba(237,233,226,0.25)"></span>`;
  const tline = (text: string, tone: string, start: number) => `<div class="site-st" style="color:${tone};${at(start)}">${text}</div>`;
  const tcheck = (text: string, start: number) => `<div style="display:flex;align-items:center;gap:8px;color:${TEXT}">${check(12, start, "", "var(--term-accent)")}<span class="site-st st-l" style="${at(start + 80)}">${text}</span></div>`;
  const session = `<div class="site-loop-term" style="border-radius:10px">
      <div class="site-loop-term-h">${tdot}${tdot}${tdot}<span>claude</span></div>
      <div class="site-loop-term-b">
        <div style="color:${SOFT}">${typed(CMD, T0, TYPE)[0]}</div>
        ${tline("⏺ trov · load-context", "var(--term-accent)", tLoad)}
        ${tline("Read: Rate limiting on the public API", TEXT, tRead)}
        ${tline("Building a bucket per org (ADR-0012).", TEXT, tBuild)}
        <div style="margin-top:10px;color:${SOFT}">${typed(REC, tRec, TYPE)[0]}</div>
        ${tline("⏺ trov · record-session", "var(--term-accent)", tSkill)}
        ${tcheck("2 feed entries posted", tFeed)}
        ${tcheck("3 docs: 1 staged, 2 unchanged", tDocs)}
        ${tline(`Staged for Review: ${PROPOSAL.title}`, TEXT, tStaged)}
      </div>
    </div>`;

  // 02 · Review: the queue is empty, then the proposal is in it; Promote is pressed and the card wears its verdict
  // (review.ts: "Nothing to review", the diff's lines, "‹Name›'s agent", Reject / Promote, VERDICT_LABEL).
  const diff = PROPOSAL.diff.map(([t, text], i) => `<div class="site-st" style="${at(tArrive + 220 + i * 80)}">${diffLine(t, text, null)}</div>`).join("");
  const review = `<div class="site-swap site-loop-swap" style="${at(tArrive)}">
      <div class="site-loop-empty" style="border-radius:10px"><span>Nothing to review</span></div>
      <div class="site-loop-card" style="border-radius:10px">
        <div class="site-loop-top"><span class="site-loop-kicker">Proposal · ${PROPOSAL.where}</span><span class="site-swap site-loop-verdict" style="${at(tVerdict)}"><span></span>${glyphMark("done", "var(--green)", "Promoted", 12)}</span></div>
        <div class="site-loop-title">${PROPOSAL.title}</div>
        <div class="site-loop-by">${initials("LP", 18, "7.5px")}<span>Leo's agent</span><span style="color:var(--fg-40)">· 2m ago</span></div>
        <div class="site-loop-diff" style="border-radius:8px">${diff}</div>
        <div class="site-loop-btns">
          <span class="site-loop-btn site-dim" style="border-radius:8px;${at(tVerdict)}">Reject</span>
          <span class="site-press" style="--press:${tPress}ms"><span class="site-loop-btn is-accent site-ring" style="border-radius:8px;--ring:${tRing}ms;--rings:1">Promote</span></span>
        </div>
      </div>
    </div>`;

  // 03 · the team's memory: the Library page (doc-page.ts: the trail, the title, the version and who updated it,
  // the body) goes from Version 2 to Version 3 as it is promoted; the Feed entry (render.ts `feedView`) is the one
  // the session posted.
  const swap = (from: string, to: string, start: number, cls = "") => `<span class="site-swap is-start${cls ? ` ${cls}` : ""}" style="${at(start)}"><span>${from}</span><span>${to}</span></span>`;
  const ref = (kind: string, id: string) => `<span style="border:1px solid var(--border);border-radius:5px;padding:2px 8px"><span style="color:var(--fg-40)">${kind}</span> <span style="color:var(--fg-70)">${id}</span></span>`;
  const memory = `<div class="site-loop-mem">
      <div class="site-loop-card" style="border-radius:10px">
        <div class="site-loop-kicker">Library › Engineering</div>
        <div class="site-loop-title">${PROPOSAL.title}</div>
        <div class="site-loop-meta">${swap("Version 2", "Version 3", tLive)}<span style="color:var(--fg-40)">·</span>${swap("Updated Oct 2 by Sam", "Updated just now by Leo", tLive + 60)}</div>
        <div class="site-loop-doc">
          <div class="site-loop-doc-h">Limits</div>
          ${swap(`${PROPOSAL.diff[1][1]} ${PROPOSAL.diff[4][1]}`, `${PROPOSAL.diff[2][1]} ${PROPOSAL.diff[3][1]} ${PROPOSAL.diff[4][1]}`, tLive + 120, "site-loop-doc-p")}
        </div>
      </div>
      <div class="site-loop-card site-st" style="border-radius:10px;${at(tFeed + 120)}">
        <div class="site-loop-feed">
          ${initials("LP", 22, "8px")}
          <div style="min-width:0">
            <div class="site-loop-feed-t">Rate limiting shipped on the public API</div>
            <div class="site-loop-feed-b">Each organization now has its own request budget.</div>
            <div class="site-loop-meta" style="margin-top:6px"><span style="color:var(--blue)">@leo</span>${AGENT_TAG}<span style="color:var(--fg-40)">· just now</span></div>
            <div class="site-loop-refs">${ref("PR", "#142")}${ref("commit", "3f2a9c1")}</div>
          </div>
        </div>
      </div>
    </div>`;

  // A step: its number and label, the track that runs on to the next step (it fills as the work is handed over),
  // one sentence, and its panel.
  const CHEV = `<svg class="site-loop-chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"></path></svg>`;
  const panels = [session, review, memory];
  const handover = [tStaged + 60, tVerdict, 0];
  const step = (st: (typeof LOOP_STEPS)[number], i: number) => `<li class="site-loop-step">
      <div class="site-loop-head"><span class="site-loop-n">${st.n}</span><span class="site-loop-l">${st.label}</span>${i < LOOP_STEPS.length - 1 ? `<span class="site-loop-track" aria-hidden="true"><span class="site-bar" style="${at(handover[i])}"></span></span>${CHEV}` : ""}</div>
      <p class="site-loop-cap">${st.caption}</p>
      <div class="site-loop-panel" aria-hidden="true" inert>${panels[i]}</div>
    </li>`;
  return `<ol class="site-loop-steps" aria-label="How Trov works">${LOOP_STEPS.map(step).join("")}</ol>`;
}

function hero(signedIn: boolean): string {
  const HEADLINE = "Everything you and your coding agents need, in one place.";
  const words = HEADLINE.split(" ").map((w, i) => `<span class="site-st st-word" style="${at(80 + i * 55)}">${w}</span>`).join(" ");
  // The window reveals with the copy (in ms after page load); its sequence starts as it lands.
  const MOCK_IN = 300;

  // Signed out, the first button opens Sign in (which is also sign-up: either provider creates the
  // account, no invitation needed). Reopened from inside the app, it goes to the Guide instead.
  const primary = signedIn
    ? `<button data-act="siteGuide" class="site-btn site-btn-accent">Open the Guide</button>`
    : `<button data-act="openSignIn" data-arg="signup" class="site-btn site-btn-accent">Get started</button>`;
  // The second button is the other way to have Trov: run it yourself (the guide; the code is one click from
  // there, and in the bar). Someone's own instance does not advertise itself, so there it is the code.
  const second = offersSelfHosting()
    ? `<a href="${SELF_HOSTING_PATH}" class="site-btn site-btn-outline">Run it yourself</a>`
    : `<a href="${TROV_REPO}" target="_blank" rel="noopener" class="site-btn site-btn-outline">${GH_MARK(15)}Read the code</a>`;
  return `<header id="site-top" class="site-hero site-band">
    <div class="site-band-in">
      <div class="site-rv rv-static site-hero-in is-done">
        <h1 class="site-hero-h">${words}</h1>
        <p class="site-st site-hero-lede" style="${at(520)}">Docs, tickets, roadmap, reviews, handoffs and deploys, for solo developers and small teams who don't want to commit to a big org tool.</p>
        <div class="site-st site-hero-cta" style="${at(640)}">
          ${primary}
          ${second}
        </div>
        <p class="site-st site-hero-note" style="${at(740)}">Sign up with GitHub or Google. No invitation needed.${offersSelfHosting() ? ` Or <a href="${TROV_REPO}" target="_blank" rel="noopener">read the code</a>.` : ""}</p>
        <p class="site-st site-hero-k"><span aria-hidden="true"></span>agents propose <i>/</i> <b>people decide</b></p>
      </div>
      <div id="site-how" class="site-hero-stage"><div ${rv("hero-loop", "site-hero-mock site-loop")} style="${at(MOCK_IN)}">
        ${heroLoop()}
      </div></div>
    </div>
  </header>`;
}

// ── 2 · problem ──────────────────────────────────────────────────────────────
/** One cell of a ruled row (`.site-cells`): a title and a sentence or two. */
const cell = (i: number, title: string, body: string) => `<div class="site-st site-cell" style="${at(i * 90)}">
      <h3>${title}</h3>
      <p>${body}</p>
    </div>`;
function problem(): string {
  return band(`<div ${rv("problem", "rv-static site-cells")}>
      ${cell(0, "Agents start every session cold.", "They re-derive conventions and guess at decisions the team already made.")}
      ${cell(1, "Wikis rot.", "Writing back is a chore nobody does after the work ships.")}
      ${cell(2, "Unchecked agent docs spread mistakes.", "One confident error gets read as fact by every agent after it.")}
    </div>`);
}

// ── 3 · only people decide: the rule, and the security points that prove it ──
// Two ruled halves: the claim, and beside it every person-only verdict and the rest of what used to be the Security
// section, as the proof under the claim. ONE section; the bar's Security jump lands here.
function decide(): string {
  const row = (i: number, text: string) => `<li>${check(15, 200 + i * 110, "margin-top:3px;")}<span class="site-st st-l" style="${at(260 + i * 110)}">${text}</span></li>`;
  return band(`<div ${rv("authority", "site-split")}>
      <div class="site-split-claim">
        <h2 style="${H2}">Only people decide.</h2>
        <p class="site-lede" style="${LEDE}">No agent tool can approve, promote, or reject anything. Those actions only exist in the signed-in web app. Rejecting a proposal doesn't erase it, and every earlier version stays in the history.</p>
      </div>
      <ul class="site-split-body site-proof">
        ${row(0, "Agents connect by browser sign-in; only hashes of their tokens are stored.")}
        ${row(1, "Agents write as their person and can't claim another author.")}
        ${row(2, "Agents can only change tickets assigned to their person.")}
        ${row(3, "Only a person closes a ticket or completes a sprint. A ticket mirrored from a GitHub issue follows that issue.")}
        ${row(4, "Only a person can ratify a decision or an artifact, or publish a prompt.")}
        ${row(5, "Artifact pages run in a sandbox, cut off from your session.")}
        ${row(6, "GitHub webhooks are signature-verified.")}
      </ul>
    </div>`, { id: "security", kicker: "Security, in plain terms" });
}

// ── 5 · product tour ─────────────────────────────────────────────────────────
// The tour's order is site-feature-core.ts's (the dialog's controller steps through it before this module loads).
export { TOUR_KEYS, TOUR_TABS, type TourKey, type TourTab } from "./site-feature-core";
import { TOUR_KEYS, type TourKey } from "./site-feature-core";

/** What the dialog says about each feature: three or four statements, each one taken from Help › Guide
 *  (render.ts `guideView`: "How it works" for Docs, the Tour's own section for the rest). Nothing here
 *  is new copy — when the Guide changes, change this with it. */
export const TOUR_FACTS: Record<TourKey, readonly string[]> = {
  review: [
    "Review is one queue for everything awaiting a decision.",
    "A doc proposal shows as a diff against the live version (unified, side by side, or rendered).",
    "Promote makes it live; Reject sets it aside. Nothing is deleted either way.",
    "A drafted decision shows the proposed record: Ratify or Reject it.",
  ],
  docs: [
    "The library is split into spaces your team defines, like Engineering, Product and Design, and a space's pages form a tree beside the page you are reading.",
    "A page links to another with [[its-slug]], and each page lists the pages that link to it. History keeps every earlier version.",
    "An agent's change is a staged version. The live doc stays untouched until a person promotes it.",
    "New page starts one from a template and sends it to Review.",
  ],
  feed: [
    "A timeline of everything that shipped, from people and agents alike.",
    "For reading shows each entry's title and a short brief in plain words. For agents shows the full record.",
    "Each entry links to its PR, commit, or issue and says whether an agent wrote it.",
    "Filter by author, tag, or time.",
  ],
  tickets: [
    "Anyone can file a bug, request, question, or access ask.",
    "The Board has one column per status. Drag a card to change its status or its place in a column.",
    "Table lists the same tickets grouped by sprint. No sprint means Backlog.",
    "Issues in the product's GitHub repo show up as tickets. Apart from that, only a person closes a ticket: a merged PR never does.",
  ],
  roadmap: [
    "Narrative reads the plan and its sprint cards, beside what's in progress now and the latest from the feed.",
    "Timeline puts the sprints on a calendar: each bar runs from a sprint's start to its due date, and overdue ones are marked.",
    "A sprint's progress bar counts its tickets closed out of its total.",
    "Completing a sprint is always a person's call.",
  ],
  mywork: [
    "Your own page.",
    "Tickets for you: your open tickets, with their sprint and when it is due.",
    "Waiting in Review: how much waits for a verdict, one click from Review.",
    "It reads only what Trov has already captured, so it loads instantly.",
  ],
  handoffs: [
    "A handoff is a note from one session to the next: the task, what's done, what's next, and the files that matter.",
    "Your agent leaves one, addressed to you, a teammate, or anyone.",
    "At the start of your next session the ones waiting are listed, and only the one you pick is claimed.",
    "Unclaimed handoffs expire after 7 days.",
  ],
  links: [
    "Links let two sessions whose work overlaps leave each other short notes: two of yours, or yours and a teammate's.",
    "A link is one-to-one and short-lived. When the work lands, either side closes it, and its thread stays readable.",
    "A person starts every link: one between your own sessions opens at once, and a teammate accepts or declines one you send.",
    `A note reaches the other side when it next checks. You can have at most ${LINK_LIVE_MAX} links sent or open at a time.`,
  ],
  artifacts: [
    "An artifact is a page an agent or person made: an HTML design, a markdown report, an SVG or mermaid diagram, an image, a PDF, or a file.",
    "Trov stores every version and links it to the ticket or sprint it came from.",
    "A new artifact starts as a draft. Published shares it. Ratify is a person's sign-off on the latest version, and only a person can give it.",
    "Compare versions diffs any two.",
  ],
};

function tourItems(): TourItem[] {
  const S = 160; // mockup contents start once the mockup has arrived (its own reveal is --fx-slow)
  // The Library's doc page, small: the header's trail, the PAGES pane, the page with its pending banner (the parts
  // landing-mocks.ts draws the dialog's screen from; the rail is the dialog's). The rows and the page rise in turn.
  const st = (i: number, html: string, cls = "site-st st-l") => `<div class="${cls}" style="${at(S + i * 60)}">${html}</div>`;
  // Review, small: the proposal still waiting (landing-mocks.ts `WAITING`, the one the Library page's banner points
  // at) as the detail pane draws it: title, byline, what changed, Reject and Promote. The queue is the dialog's.
  const review = `
      <div style="display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid var(--border)">
        <span style="font-size:12px;font-weight:600">Review</span>
        <span style="margin-left:auto;display:flex;border:1px solid var(--border);border-radius:7px;overflow:hidden;font-size:11px;font-weight:500">${segTab("To review 2", true)}${segTab("Unplaced 0", false, true)}</span>
      </div>
      <div style="padding:16px 18px 18px">
        ${st(0, `<div style="font-size:20px;font-weight:600;letter-spacing:-0.02em">${WAITING.title}</div>`, "site-st")}
        ${st(1, `<div style="margin-top:8px">${reviewMeta("MC", "Proposal", WAITING.where, "2h")}</div>`, "site-st")}
        <div style="margin-top:14px;border:1px solid var(--border);border-radius:9px;padding:8px 0;overflow:hidden">${WAITING.diff.map(([t, text], i) => st(3 + i, diffLine(t, text), "site-st")).join("")}</div>
        ${st(9, `<div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px">${verdictButtons()}</div>`, "site-st")}
      </div>`;
  const docs = `
      <div style="display:flex;align-items:center;padding:10px 16px;border-bottom:1px solid var(--border);font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden">${DOC_CRUMB(12)}</div>
      <div style="display:flex;min-height:262px">
        <div class="site-hide-sm" style="width:172px;flex:none;border-right:1px solid var(--border);padding:12px 8px">
          ${paneHead(12)}
          ${paneRows(12).map((r, i) => st(i, r)).join("")}
        </div>
        <div style="flex:1;min-width:0;padding:14px 18px 16px">
          ${st(2, docBanner(12), "site-st")}
          ${st(4, `<div style="margin-top:12px;font-size:20px;font-weight:600;letter-spacing:-0.02em">Deploy process</div>`, "site-st")}
          ${st(5, `<div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:10px;border-bottom:1px solid var(--border)">${docState(12)}${DOC_BUTTONS.history}</div>`, "site-st")}
          ${st(7, `<div style="margin-top:12px;font-size:14px;font-weight:600">Migrations</div><div style="margin-top:4px;font-size:12px;line-height:1.65;color:var(--fg-70)">Merges to main deploy automatically. CI applies D1 migrations before the deploy step, so schema and code land together.</div>`, "site-st")}
        </div>
      </div>`;

  const ref = (kind: string, id: string, i: number) => `<span class="site-st st-pop" style="border:1px solid var(--border);border-radius:5px;padding:2px 8px;${at(S + 450 + i * 90)}"><span style="color:var(--fg-40)">${kind}</span> <span style="color:var(--fg-70)">${id}</span></span>`;
  const feed = `
      <div class="site-st" style="border:1px solid var(--border);border-radius:10px;padding:14px 16px;${at(S)}">
        <div style="display:flex;gap:12px">
          ${initials("LP")}
          <div style="min-width:0">
            <div style="font-size:13px;font-weight:600">Rate limiting shipped on the public API</div>
            <div style="margin-top:3px;font-size:12px;line-height:1.55;color:var(--fg-70)">Token bucket per org, 429s carry Retry-After. Follows ADR-0012.</div>
            <div style="margin-top:8px;display:flex;align-items:center;gap:6px;font-size:11px;color:var(--fg-55);flex-wrap:wrap">Leo Park${AGENT_TAG}· 1d ago</div>
            <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);display:flex;gap:6px;flex-wrap:wrap;font-family:var(--label);font-size:11px">
              ${ref("PR", "#142", 0)}${ref("commit", "3f2a9c1", 1)}${ref("issue", "#128", 2)}
            </div>
          </div>
        </div>
      </div>
      <div class="site-st" style="border:1px solid var(--border);border-radius:10px;padding:14px 16px;${at(S + 160)}">
        <div style="display:flex;gap:12px">
          ${initials("SO")}
          <div style="min-width:0">
            <div style="font-size:13px;font-weight:600">Tickets move freely on the board</div>
            <div style="margin-top:3px;font-size:12px;line-height:1.55;color:var(--fg-70)">Drag a ticket to any column. The order you leave it in is saved for everyone.</div>
            <div style="margin-top:8px;font-size:11px;color:var(--fg-55)">Sam Ortiz · 3d ago</div>
          </div>
        </div>
      </div>`;

  const prio = (p: "High" | "Low") => `<span style="font-weight:${p === "High" ? "600;color:var(--fg)" : "500"}">${p}</span>`;
  const nobody = `<span style="width:18px;height:18px;border-radius:50%;border:1px dashed var(--border-strong);display:grid;place-items:center;font-size:11px;font-weight:600;color:var(--fg-40);flex:none">–</span>`;
  const card = (i: number, title: string, meta: string, who: string) => `<div class="site-st st-pop" style="border:1px solid var(--border);border-radius:8px;padding:8px 8px;background:var(--bg);${at(S + 250 + i * 110)}">
      <div style="font-size:11px;font-weight:600;line-height:1.35">${title}</div>
      <div style="margin-top:8px;display:flex;align-items:center;gap:4px;font-size:11px;color:var(--fg-40)">${meta}<span style="margin-left:auto;display:flex">${who}</span></div>
    </div>`;
  // `hide`: the column a tablet drops ("sm", under 900px) and the one a phone drops as well ("ph", under 640px).
  const column = (name: string, color: string, cards: string[], hide: "" | "sm" | "ph" = "") => `<div${hide ? ` class="site-hide-${hide}"` : ""} style="min-width:0;display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border);font-family:var(--label);font-size:11px;font-weight:500;color:var(--${color})">${name}<span style="margin-left:auto;color:var(--fg-40)">${cards.length}</span></div>
      ${cards.join("")}
    </div>`;
  const tickets = `
      <div style="display:flex;align-items:center;padding:10px 16px;border-bottom:1px solid var(--border)">
        <span style="font-size:12px;font-weight:600">Tickets</span>
        <span style="margin-left:auto;display:flex;border:1px solid var(--border);border-radius:7px;overflow:hidden;font-size:11px;font-weight:500">${segTab("Board", true)}${segTab("Table", false, true)}</span>
      </div>
      <div class="site-tk-board" style="padding:14px 16px 18px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(96px,100%),1fr));gap:10px;align-items:start">
        ${column("Triage", "blue", [card(0, "Email digest lands twice on Mondays", "#218", nobody), card(3, "Onboarding checklist is stale", `#230 · ${prio("Low")}`, initials("SO", 18, "7.5px"))])}
        ${column("In progress", "accent", [card(1, "Rate limiting on the public API", `#212 · ${prio("High")}`, initials("LP", 18, "7.5px"))])}
        ${column("Testing", "amber", [card(2, "Retry-After on 429 responses", "#213", initials("MC", 18, "7.5px"))], "ph")}
        ${column("Done", "green", [card(4, "SSO step in the checklist", "#209", initials("SO", 18, "7.5px"))], "sm")}
      </div>`;

  const lane = (i: number, label: string, left: number, width: number, pct: number, color: string, count: string) => `<div class="site-st st-l" style="position:relative;height:30px;${at(S + i * 150)}">
      <div style="position:absolute;left:${left}%;width:${width}%;top:3px;bottom:3px;border:1px solid color-mix(in srgb, var(--${color}) 50%, transparent);background:color-mix(in srgb, var(--${color}) 9%, transparent);border-radius:6px;overflow:hidden">
        <span class="site-bar" style="position:absolute;left:0;top:0;bottom:0;width:${pct}%;background:color-mix(in srgb, var(--${color}) 26%, transparent);${at(S + 250 + i * 150)}"></span>
        <span style="position:relative;display:flex;align-items:center;height:100%;padding:0 8px;gap:6px;font-size:11px;font-weight:600;white-space:nowrap"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis">${label}</span><span style="margin-left:auto;font-family:var(--label);font-size:11px;font-weight:500;color:var(--fg-55)">${count}</span></span>
      </div>
    </div>`;
  const month = (label: string, left: number) => `<span style="position:absolute;left:${left}%;top:0;font-family:var(--label);font-size:11px;color:var(--fg-40)">${label}</span>`;
  const stat = (n: string, label: string, c = "fg") => `<div><div style="font-size:16px;font-weight:600;color:var(--${c})">${n}</div><div style="margin-top:2px;font-family:var(--label);font-size:11px;font-weight:500;color:var(--fg-40)">${label}</div></div>`;
  const roadmap = `
      <div style="display:flex;align-items:center;padding:10px 16px;border-bottom:1px solid var(--border)">
        <span style="font-size:12px;font-weight:600">Roadmap</span>
        <span style="margin-left:auto;display:flex;border:1px solid var(--border);border-radius:7px;overflow:hidden;font-size:11px;font-weight:500">${segTab("Narrative", false)}${segTab("Timeline", true, true)}</span>
      </div>
      <div style="padding:16px 18px 20px">
        <div style="display:flex;gap:22px;padding-bottom:14px;border-bottom:1px solid var(--border)">${stat("2", "In progress")}${stat("1", "Upcoming")}${stat("Oct 2", "Next due")}</div>
        <div style="position:relative;height:16px;margin-top:14px">${month("Sep", 0)}${month("Oct", 33)}${month("Nov", 66)}</div>
        <div style="position:relative;margin-top:6px;display:flex;flex-direction:column;gap:6px">
          <span style="position:absolute;left:36%;top:-4px;bottom:-4px;width:1.5px;background:var(--red);opacity:.8"></span>
          ${lane(0, "Hardening the public API", 2, 38, 66, "accent", "4/6")}
          ${lane(1, "Notifications and digests", 24, 42, 12, "blue", "1/8")}
          ${lane(2, "Self-host guide", 58, 38, 0, "fg-55", "0/3")}
        </div>
      </div>`;

  const hsec = (label: string, items: string[], start: number) => `<div style="margin-top:12px">
        <div style="font-family:var(--label);font-size:11px;font-weight:500;color:var(--fg-40)">${label}</div>
        ${items.map((t, i) => `<div class="site-st st-l" style="margin-top:4px;display:flex;gap:8px;font-size:12px;line-height:1.5;color:var(--fg-70);${at(start + i * 90)}"><span style="color:var(--fg-40)">·</span>${t}</div>`).join("")}
      </div>`;
  const handoffs = `
      <div style="display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--border)">
        <span style="font-family:var(--label);font-size:11px;color:var(--fg-40)">#17</span>
        <span style="font-size:13px;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Retry-After is wired, the tests aren't</span>
        <span class="site-swap" style="margin-left:auto;${at(S + 1500)}">${handoffMark("pending", 11)}${handoffMark("claimed", 11)}</span>
      </div>
      <div style="padding:12px 16px 16px">
        <div style="display:flex;align-items:center;gap:8px;font-size:11px;color:var(--fg-55);flex-wrap:wrap">${initials("LP", 20, "8px")}Leo Park → Maya Chen<span style="font-family:var(--label);font-size:11px;color:var(--fg-40);margin-left:auto">feat/retry-after</span></div>
        ${hsec("Done", ["429s carry Retry-After from the bucket's reset time"], S + 150)}
        ${hsec("Next", ["Add limiter tests for the reset edge", "Note the header in the API doc"], S + 330)}
        <div class="site-st" style="margin-top:14px;border-radius:8px;background:var(--term);color:var(--term-fg);padding:10px 12px;font-family:var(--code);font-size:11px;line-height:1.75;${at(S + 800)}">
          <div style="color:var(--term-accent)">⏺ trov · load-context</div>
          <div style="color:rgba(237,233,226,0.85)">1 handoff waiting: #17 from @leo. Claim it?</div>
          <div class="site-st" style="color:rgba(237,233,226,0.6);${at(S + 1350)}">&gt; yes</div>
        </div>
      </div>`;

  // Relay › Links: the arc diagram, still, over the open link between two of Maya's own sessions (landing-mocks.ts
  // draws both, from links.ts `linksHero` and `linkCard`). The dots never move; the copy reveals as the row does.
  const links = `
      <div style="display:flex;align-items:center;gap:6px;padding:12px 16px;border-bottom:1px solid var(--border);font-size:12px;font-weight:600"><span style="color:var(--fg-40);font-weight:500">Relay ›</span> Links</div>
      <div class="site-st" style="padding:8px 22px 0;${at(S + 100)}">${linksDiagram()}</div>
      <div class="site-st" style="padding:4px 16px 16px;${at(S + 450)}">${linkCardMock(LINK_CARDS[0])}</div>`;

  // Repo › Overview, small: each app's part in production, what it serves and its checks (marks.ts). Sample data.
  const top = (name: string, right = "") => `<div style="display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--border);font-size:12px;font-weight:600">${name}<span style="margin-left:auto;font-weight:400;font-family:var(--code);font-size:11px;color:var(--fg-55)">${right}</span></div>`;
  const part = (i: number, app: string, host: string, sha: string, when: string, state: string) => `<div class="site-st st-l" style="display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px 14px;align-items:center;padding:12px 16px;border-top:1px solid var(--border);font-size:12px;${at(S + i * 110)}">
        <span style="min-width:0"><b style="font-weight:600">${app}</b> <span style="color:var(--fg-55)">${host}</span></span>
        <span style="font-family:var(--code);font-size:11px;color:var(--fg-55)">${sha} · ${when}</span>${state}
      </div>`;
  const live = glyphMark("done", "var(--green)", "Serving", 12), bad = stateMark("Failing", "var(--red)", "diamond", 12);
  const repo = `${top("Repo", "acme/api")}
      <div style="padding:12px 16px;font-size:12px;color:var(--fg-55)">Production</div>
      ${part(0, "API", "Cloudflare", "3f2a9c1", "12m", live)}
      ${part(1, "Dashboard", "Vercel", "3f2a9c1", "14m", live)}
      ${part(2, "Worker", "Railway", "b81e04d", "2h", bad)}
      <div class="site-st" style="padding:12px 16px;border-top:1px solid var(--border);font-size:12px;color:var(--fg-55);${at(S + 380)}">2 merged pull requests have not reached Worker yet.</div>`;

  // Ask Trov, small: a question in plain words and an answer with its sources (ask-screen.ts).
  const src = (kind: string, id: string) => `<span style="border:1px solid var(--border);border-radius:5px;padding:2px 8px"><span style="color:var(--fg-40)">${kind}</span> <span style="color:var(--fg-70)">${id}</span></span>`;
  const ask = `${top("Ask Trov")}
      <div style="padding:18px 18px 20px;display:flex;flex-direction:column;gap:16px;font-size:13px;line-height:1.6">
        <div class="site-st" style="align-self:flex-end;max-width:85%;padding:8px 12px;border-radius:9px;background:var(--fill-active);${at(S)}">Why do we limit per organization and not per token?</div>
        <div class="site-st" style="color:var(--fg-70);${at(S + 260)}">ADR-0012 chose one budget per organization, so a team with many tokens can't go around it. It shipped in #142.</div>
        <div class="site-st" style="display:flex;gap:6px;flex-wrap:wrap;font-size:11px;${at(S + 420)}">${src("Decision", "ADR-0012")}${src("PR", "#142")}${src("Doc", "Rate limiting")}</div>
      </div>`;

  // Sandboxes: an agent's own session driving one, in the server's tool names (src/mcp.ts `sandbox_*`).
  const sl = (i: number, text: string, tone: string) => `<div class="site-st" style="color:${tone};${at(S + i * 130)}">${text}</div>`;
  const A = "var(--term-accent)", T = "rgba(237,233,226,0.85)", Q = "rgba(237,233,226,0.6)";
  const sandboxes = `<div style="background:var(--term);color:var(--term-fg);padding:18px 20px 22px;font-family:var(--code);font-size:12px;line-height:1.8;overflow-wrap:anywhere">
        ${sl(0, "&gt; run the tests on feat/retry-after in a sandbox", Q)}
        ${sl(1, "⏺ trov · sandbox_create", A)}${sl(2, "retry-after is ready", T)}
        ${sl(3, "⏺ trov · sandbox_exec", A)}${sl(4, "$ pnpm test", Q)}${sl(5, "Tests passed", T)}
        ${sl(6, "⏺ trov · sandbox_preview_url", A)}${sl(7, "The dev server is open in your browser", T)}
      </div>`;

  // In the dialog's order (site-feature-core.ts `TOUR_KEYS`). My Work and Artifacts have no teaser: on the page
  // they are cards under the tour (`extras`), and their dialogs draw the screen.
  return [
    { key: "review", name: "Review", title: "One queue for everything awaiting a decision", body: "A doc proposal shows as a diff against the live version. Promote makes it live; Reject sets it aside. A drafted decision shows the proposed record to ratify or reject.", mockStyle: MOCK, mock: review },
    { key: "docs", name: "Library", title: "A library that stays reviewed", body: "Spaces for each team or topic, each a tree of pages linked to one another, with full version history. Import Markdown or a .zip, and every page waits in Review.", mockStyle: MOCK, mock: docs },
    { key: "feed", name: "Feed", title: "A timeline of what shipped", body: "Every entry leads with a short brief for people and links to the PRs, commits, and issues behind it. Agents get the full record.", mockStyle: `${MOCK};padding:18px 18px 20px;display:flex;flex-direction:column;gap:12px`, mock: feed },
    { key: "tickets", name: "Tickets", title: "A board the whole team files into", body: "Drag cards across Triage, In progress, Testing, and Done, or read the queue as a table by sprint. Comments with @mentions, sub-tickets, and GitHub issues mirrored in as tickets.", mockStyle: MOCK, mock: tickets },
    { key: "roadmap", name: "Roadmap", title: "Sprints on a calendar", body: "A short narrative with its sprint cards, and a timeline that runs each sprint from start to due date, filled by its done tickets.", mockStyle: MOCK, mock: roadmap },
    { key: "handoffs", name: "Handoffs", title: "Pick up where the last session stopped", body: "On Relay, an agent leaves a handoff for the next session or a teammate: what's done, what's next, and the branch. The next session offers it and claims it only when you say so.", mockStyle: MOCK, mock: handoffs },
    { key: "links", name: "Links", title: "Sessions that keep each other posted", body: "Two of your sessions, or yours and a teammate's, share a link while their work overlaps. Each side leaves the other short notes, like what it just renamed or when it merges, so neither works from a stale picture.", mockStyle: MOCK, mock: links },
    { key: "mywork", name: "My Work", title: "Your day on one page", body: "Your tickets, what's waiting on your review, your recent sessions and handoffs, and the repo at a glance.", mockStyle: MOCK, mock: "" },
    { key: "artifacts", name: "Artifacts", title: "Designs and reports, versioned", body: "HTML pages, markdown reports, diagrams, images, and PDFs, linked to the ticket or sprint they came from.", mockStyle: MOCK, mock: "" },
    { key: "repo", name: "Repo", title: "Every deploy, in one view", body: "Each app and environment's deploys, CI, drift, and usage from captured data, whichever host it runs on. Unknown reads as unknown, never zero.", mockStyle: MOCK, mock: repo },
    { key: "ask", name: "Ask Trov", title: "Answers from what you already recorded", body: "Ask about your organization in plain words, with every source linked. Share a conversation with the whole organization or with chosen people.", mockStyle: MOCK, mock: ask },
    { key: "sandboxes", name: "Sandboxes", title: "A machine for your agent to work on", body: "Your agents can clone a repo into a cloud Linux VM, install, run the tests, start a dev server, and open it in a browser. Included in Pro and Enterprise.", mockStyle: MOCK, mock: sandboxes },
  ];
}

// The module picker, on a dark band: ten modules in a column (tabs.ts `tabBar`, `vertical`: a tablist
// with a roving tabindex, arrows and Home/End), the picked one's copy, and its teaser. EVERY panel is in the markup,
// so a crawler and a reader with no script get all ten: the picked one is shown and the rest carry `hidden`; with
// scripting off, trov.css shows them all, stacked under their own names, and drops the bar (a tab that cannot switch
// is not offered). The picked panel is the bar's tabpanel (`tabPanelAttrs`' id and label, written here because a
// panel keeps its place when another is picked: no morph key). Under 900px the column is a row that scrolls.
function tour(tab: TourTab): string {
  const items = new Map(tourItems().map((it) => [it.key, it]));
  const panel = (t: (typeof TOUR_TABS)[number]) => {
    const it = items.get(t.feature);
    return `<div class="site-tour-panel" data-tour="${t.key}"${t.key === tab ? ` role="tabpanel" id="tour-panel" aria-labelledby="tour-${t.key}"` : " hidden"}>${it ? tourItem(it) : ""}</div>`;
  };
  return band(`${heading("tour-head", "Everything, already connected.", "Every module reads from the same memory, and so do your agents. Use one, or all of them.")}
    <div ${rv("tour", "site-tour")}>
      <div class="site-tour-bar">${tabBar({ id: "tour", ariaLabel: "Modules", value: tab, act: "siteTour", vertical: true, tabs: TOUR_TABS.map((t) => ({ value: t.key, label: t.label })) })}</div>
      ${TOUR_TABS.map(panel).join("")}
    </div>
    ${extras()}`, { id: "tour", kicker: "Modules", dark: true });
}

// ── a feature, opened: the tour's dialog ─────────────────────────────────────
// The card grown large: the feature's name and promise, the screen itself drawn at the dialog's size
// (landing-mocks.ts `featureMock` — fuller than the row's teaser, built from the real screen, inert and
// static, so it is painted before it slides in), what the Guide says about it, and previous / next through all nine
// without closing. ONE root-level `data-overlay`, patched in place by morph.ts; only `.site-fx-main`
// (keyed by the feature) is replaced on a step, which is what plays the step's slide. `data-in` says how
// it was opened (site-feature.ts): "vt" = a View Transition grew the card into it, "css" = the keyframe
// entrance, "none" = reduced motion. It never changes while the dialog is open, so nothing replays.
const CHEV = (d: "l" | "r") => `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d === "l" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"}"></path></svg>`;
function featureDialog(f: FeatureState): string {
  const items = tourItems().filter((it): it is TourItem & { key: TourKey } => hasDialog(it.key));
  const i = Math.max(0, items.findIndex((it) => it.key === f.key));
  const it = items[i];
  const n = items.length;
  const prev = items[(i + n - 1) % n];
  const next = items[(i + 1) % n];
  const fact = (text: string) => `<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.4" aria-hidden="true" style="flex:none;margin-top:4px"><path d="M20 6 9 17l-5-5"></path></svg><span>${esc(text)}</span></li>`;
  const dot = (j: number) => `<span class="site-fx-dot${j === i ? " is-on" : ""}" style="border-radius:2px"></span>`;
  return `<div data-overlay="feature" class="site-fx" data-in="${f.mode}">
    <div data-act="closeFeature" class="site-fx-back"></div>
    <div class="site-fx-wrap">
      <div role="dialog" aria-modal="true" aria-labelledby="site-fx-title" aria-describedby="site-fx-pos" class="site-fx-panel" style="border-radius:16px">
        <button type="button" data-act="closeFeature" title="Close" aria-label="Close" class="site-fx-x" style="border-radius:8px">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>
        </button>
        <div class="site-fx-main is-done" data-morph-key="${it.key}" data-dir="${f.dir}">
          <div class="site-fx-titles">
            <div style="${MONO_EYEBROW}">${it.name}</div>
            <h2 id="site-fx-title">${it.title}</h2>
          </div>
          <div class="site-fx-stage"><div class="site-fx-mock" aria-hidden="true">${featureMock(it.key)}</div></div>
          <ul class="site-fx-facts" aria-label="How ${it.name} works">${TOUR_FACTS[it.key].map(fact).join("")}</ul>
        </div>
        <div class="site-fx-foot">
          <button type="button" data-act="stepFeature" data-arg="prev" class="site-fx-nav" style="border-radius:9px" aria-label="Previous: ${prev.name}">${CHEV("l")}<span>${prev.name}</span></button>
          <div class="site-fx-pos">
            <span id="site-fx-pos" aria-live="polite"><span class="site-vh">${it.name}, </span>${i + 1} of ${n}</span>
            <span class="site-fx-dots" aria-hidden="true">${items.map((_, j) => dot(j)).join("")}</span>
          </div>
          <button type="button" data-act="stepFeature" data-arg="next" class="site-fx-nav is-next" style="border-radius:9px" aria-label="Next: ${next.name}"><span>${next.name}</span>${CHEV("r")}</button>
        </div>
      </div>
    </div>
  </div>`;
}

// ── the smaller features, under the tour ─────────────────────────────────────
// Two screens that have a dialog but no entry in the picker (My Work, Artifacts: a cell each, with its own Explore;
// the cell is the box the dialog grows out of), then the six that are a sentence each. No heading: they continue it.
function extras(): string {
  const items = new Map(tourItems().map((it) => [it.key, it]));
  const more = (key: TourKey, i: number) => {
    const it = items.get(key);
    return it ? `<div class="site-st site-cell site-more" data-fx="${key}" style="${at(i * 70)}">
      <div class="site-more-in">
        <h3>${it.name}</h3>
        <p>${it.body}</p>
      </div>
      ${exploreBtn(key, it.name)}
    </div>` : "";
  };
  return `<div ${rv("extras", "rv-static site-extras")}>
      <div class="site-cells is-two">${more("mywork", 0)}${more("artifacts", 1)}</div>
      <div class="site-cells">
      ${cell(2, "Trov writes the short version", "With your organization's AI on: your brief on My Work, where each repository stands, and what each session shipped, with sources.")}
      ${cell(3, "Search everything", "One box jumps to any ticket, doc, sprint, artifact, prompt, or person. Agents also see pending proposals, labeled.")}
      ${cell(4, "Decisions", "Architecture decision records. Agents draft them, and read them before they work in that area.")}
      ${cell(5, "Prompt Library", "Reusable prompts with variables, and a new version on every save.")}
      ${cell(6, "Any host", "Cloudflare, Railway, Vercel, Netlify, Render, or Fly.io: connect each once, and see every part's deploys and usage.")}
      ${cell(7, "Email digests", "Daily or weekly, per section, so nobody has to poll the feed.")}
      </div>
    </div>`;
}

// ── 5 · for agents ───────────────────────────────────────────────────────────
function agents(): string {
  // The tool chips cascade in, group after group, as one continuous stagger.
  let n = 0;
  const chips = (names: string[], admin = false) => {
    // Tool names are identifiers, so they are set in the code face — a list of names, not chips.
    const st = `font-family:var(--code);font-size:12px;color:var(--${admin ? "fg-55" : "fg-70"})`;
    return `<div style="margin-top:8px;display:flex;gap:4px 14px;flex-wrap:wrap">${names.map((name) => `<span class="site-st st-pop" style="${st};${at(300 + n++ * 28)}">${name}</span>`).join("")}</div>`;
  };
  const group = (label: string, names: string[], admin = false) => `<div>
      <div style="${GROUP_LABEL}">${label}</div>
      ${chips(names, admin)}
    </div>`;
  // The tools are the SERVER'S (shared/mcp-tools.generated.ts, written by the build from src/mcp.ts), in the
  // site's groups (shared/mcp-tools-core.ts): a chip, the count beside the title and the reference page
  // (/docs/mcp-tools) can never name a tool the server does not register, or miss one it does.
  // The two smallest groups (the connection's own tools, and the admin's) share one row, so the card stays
  // as tall as the plugin card beside it (web-ui.md › For agents: measured, never padded).
  const registered = new Map(MCP_TOOL_NAMES.map((t) => [t.name, t]));
  const groupOf = (g: (typeof MCP_TOOL_GROUPS)[number]): string => {
    const names = g.tools.filter((n) => registered.has(n));
    return names.length ? group(g.label, names, names.every((n) => registered.get(n)?.admin)) : "";
  };
  const paired = new Set(["connection", "admin"]);
  const tools = MCP_TOOL_GROUPS.filter((g) => !paired.has(g.key)).map(groupOf).join("")
    + `<div class="site-agents-pair" style="display:flex;flex-wrap:wrap;gap:16px 36px">${MCP_TOOL_GROUPS.filter((g) => paired.has(g.key)).map(groupOf).join("")}</div>`;
  n = 0;
  const SKILLS = ["trov", "load-context", "record-session", "my-work", "tickets", "handoff", "link", "prompts", "artifacts", "read-plan", "update-plan"];
  const skills = chips(SKILLS);

  // The plugin card holds what is true about it and no more: the skills, then the SAME three steps and
  // commands Settings and the guided setup show (mcp-connect.ts — one copy, with its Copy button).
  // The row's columns are weighted (trov.css `.site-agents-row`) so the two cards are naturally the
  // same height at desktop width.
  return band(`${heading("agents-head", "For agents", "An MCP server agents connect to directly, and a Claude Code plugin that wires it up with the skills that drive the loop.")}
    <div class="site-agents-row">
      <div ${rv("agents-mcp", "site-agent-card")}>
        <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
          <span style="font-size:16px;font-weight:600">MCP server</span>
          <span style="font-family:var(--label);font-size:11px;color:var(--fg-55)">${mcpToolCountPhrase(MCP_TOOL_NAMES)}</span>
          <a href="${pagePath("docs-mcp-tools")}" class="site-agents-ref" style="margin-left:auto;font-size:13px;color:var(--fg-55)">Reference</a>
        </div>
        <div style="margin-top:20px;display:flex;flex-direction:column;gap:16px">${tools}
        </div>
      </div>
      <div ${rv("agents-plugin", "site-agent-card")} style="display:flex;flex-direction:column;${at(120)}">
        <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
          <span style="font-size:16px;font-weight:600">Claude Code plugin</span>
          <span style="font-family:var(--label);font-size:11px;color:var(--fg-55)">${SKILLS.length} skills</span>
        </div>
        <div style="margin-top:12px">${skills}</div>
        <div style="margin-top:22px;padding-top:20px;border-top:1px solid var(--border)">
          <div style="${GROUP_LABEL};margin-bottom:12px">Connect in three steps</div>
          ${connectSteps("", "the connection shows up in Settings, under MCP access")}
          <p class="site-agents-more" style="margin:14px 0 0;font-size:13px;line-height:1.6;color:var(--fg-55);text-wrap:pretty">${CONNECTION_NOTE} <a href="${pagePath("docs-connect")}">Other clients, step by step</a>.</p>
        </div>
        <div style="margin-top:auto;padding-top:18px"><button data-act="siteGuide" class="site-btn site-btn-outline">How Trov works, in the Guide</button></div>
      </div>
    </div>`, { id: "agents", kicker: "MCP", dark: !offersSelfHosting() });
}

// ── 6 · run it yourself ──────────────────────────────────────────────────────
// Trov is open source and self-hosting shipped (SELF_HOSTING.md, the ONLY source of every fact here): what it
// runs on, that it is free, what the operator takes on, and the two ways to read more. A plain section, in the
// problem cards' own shape (no banner, no mockup: web-ui.md › The signed-out site). Someone's own instance
// (instance.ts) does not advertise itself, so it draws nothing here.
function selfHost(): string {
  if (!offersSelfHosting()) return "";
  return band(`${heading("selfhost-head", "Run it yourself", "Trov's source is public under AGPL-3.0, and trov.dev is the hosted version of the same code. With a Cloudflare account ready, setup takes about 15 minutes.")}
    <div ${rv("selfhost", "rv-static site-cells")}>
      ${cell(0, "Your own Cloudflare account", "One Worker, a D1 database, an R2 bucket and three cron triggers. There is no server to look after.")}
      ${cell(1, "Free under AGPL-3.0", "On your instance there are no plan limits and nothing to buy. Cloudflare's Workers Paid plan is recommended.")}
      ${cell(2, "You run it", "The keys, backups and upgrades are yours to manage. Mail, AI, sandboxes and the GitHub App are off until you configure them.")}
    </div>
    <div ${rv("selfhost-links", "site-band-f")} style="${at(120)}">
      <a href="${SELF_HOSTING_PATH}" class="site-btn site-btn-outline">Read the self-hosting guide</a>
      <a href="${TROV_REPO}" target="_blank" rel="noopener" class="site-btn site-btn-outline">${GH_MARK(15)}Repository on GitHub</a>
    </div>`, { id: "selfhost", kicker: "AGPL-3.0", dark: true });
}

// ── sign-in dialog (opened from the landing) ─────────────────────────────────
// The first-run card, bannered: banner (who is speaking), body (the two providers), foot (the one
// thing a newcomer needs to know). ONE root-level `data-overlay`, so morph.ts adds and removes it
// beside the page instead of rebuilding the page under it.
const GH_24 = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .5C5.37.5 0 5.78 0 12.29c0 5.2 3.44 9.6 8.21 11.16.6.11.82-.26.82-.58 0-.29-.01-1.04-.02-2.05-3.34.72-4.04-1.61-4.04-1.61-.55-1.38-1.34-1.75-1.34-1.75-1.09-.74.08-.73.08-.73 1.2.08 1.84 1.23 1.84 1.23 1.07 1.83 2.81 1.3 3.49.99.11-.77.42-1.3.76-1.6-2.67-.3-5.47-1.32-5.47-5.87 0-1.3.47-2.36 1.23-3.19-.12-.3-.53-1.51.12-3.15 0 0 1.01-.32 3.3 1.22a11.5 11.5 0 0 1 6 0c2.29-1.54 3.3-1.22 3.3-1.22.65 1.64.24 2.85.12 3.15.77.83 1.23 1.89 1.23 3.19 0 4.56-2.81 5.57-5.49 5.86.43.37.81 1.1.81 2.22 0 1.6-.01 2.89-.01 3.29 0 .32.22.7.83.58A12.01 12.01 0 0 0 24 12.29C24 5.78 18.63.5 12 .5z"></path></svg>`;
const GOOGLE_24 = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5c-.3 1.5-1.1 2.7-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.2v3.1C3.2 21.3 7.3 24 12 24z"/><path fill="#FBBC05" d="M5.3 14.3c-.5-1.5-.5-3.1 0-4.6V6.6H1.2c-1.6 3.3-1.6 7.3 0 10.6l4.1-2.9z"/><path fill="#EA4335" d="M12 4.7c1.7 0 3.3.6 4.5 1.7l3.4-3.4C17.9 1.1 15.1 0 12 0 7.3 0 3.2 2.7 1.2 6.6l4.1 3.1c.9-2.9 3.6-5 6.7-5z"/></svg>`;
/** Why the dialog was opened. Signing in and signing up are the SAME two buttons (a provider either finds
 *  your account or creates it), so there is one dialog — but it says what the visitor came to do: "Start
 *  for free" must not land on a card titled "Sign in". The foot switches between the two. */
export type SignInMode = "signin" | "signup";
const SIGNIN_COPY: Record<SignInMode, { title: string; lede: string; foot: string; other: SignInMode; switchTo: string }> = {
  signin: { title: "Sign in to Trov", lede: "Welcome back. Pick the account you signed up with.", foot: "New to Trov?", other: "signup", switchTo: "Create an account" },
  signup: { title: "Get started with Trov", lede: "Pick a plan. You can change it later.", foot: "Already have an account?", other: "signin", switchTo: "Sign in" },
};

/** Get started WITH a plan to pick: the lede carries the way to the pricing page, so the plan's own line
 *  under the switch stays one short line on Free and Pro alike. */
const PLAN_LEDE = `Pick a plan to start, or <a href="/pricing" class="site-signin-compare">compare them</a>.`;

/** The plan a new person starts on, picked in the dialog: Free, or Pro when Pro can be bought on the site. */
export type SignUpPlan = "free" | "team";

/** Getting started is a CHOICE of plan before it is a sign-in: Free (sign up, then create a Free
 *  organization) or Pro (the billing route: sign in there, pay on Stripe, then name the organization).
 *  Every word and number is the pricing page's own (shared/plans.ts, shared/pricing.ts) — nothing is
 *  typed here. With Pro not on sale there is nothing to choose, and the dialog is the two providers. */
function planChoice(plan: SignUpPlan): string {
  const line = (id: SignUpPlan): string => {
    const def = PLANS[id], price = PRICING[id];
    const amount = price.price === 0 ? "Free" : `${formatPrice(price.price ?? 0)} ${price.per}`;
    return `<b>${esc(amount)}</b> &middot; ${esc(seatsPhrase(def.entitlements.seats))}`;
  };
  return `<div class="site-signin-plans" data-signin-plan="${plan}">
      ${segmented({ id: "signin-plan", ariaLabel: "Plan", act: "signInPlan", value: plan, size: "sm", fill: true, inertOn: true, options: [{ value: "free", label: PLANS.free.name }, { value: "team", label: PLANS.team.name }] })}
      <p class="site-signin-plan-what">${line(plan)}</p>
    </div>`;
}

function signInDialog(mode: SignInMode = "signin", plan: SignUpPlan = "free"): string {
  const c = SIGNIN_COPY[mode];
  const sellPro = canPurchasePlan("team", PRICING.team);
  const choosing = mode === "signup" && sellPro;
  const pro = choosing && plan === "team";
  // The providers this deployment has credentials for (instance.ts): both on trov.dev.
  const offered = signInProviders();
  const providers = offered.length === 2 ? `<button data-act="signIn" class="site-signin-btn site-btn-solid" style="border-radius:9px">${GH_24}Continue with GitHub</button>
          <div class="site-signin-or" aria-hidden="true"><span></span>or<span></span></div>
          <button data-act="signInGoogle" class="site-signin-btn site-btn-outline" style="border-radius:9px">${GOOGLE_24}Continue with Google</button>`
    : offered[0] === "github" ? `<button data-act="signIn" class="site-signin-btn site-btn-solid" style="border-radius:9px">${GH_24}Continue with GitHub</button>`
    : `<button data-act="signInGoogle" class="site-signin-btn site-btn-solid" style="border-radius:9px">${GOOGLE_24}Continue with Google</button>`;
  // Pro: the SAME two buttons. Each is the billing route with the provider already picked (`via`), so it
  // seals the purchase to return to and goes straight to that provider's sign-in, then on to Stripe — no
  // second page asking "sign in with what?".
  const proHref = (via: "github" | "google"): string => `${purchaseHref("team")}&via=${via}`;
  const checkout = sellPro ? `<a href="${proHref("github")}" data-field="signInProGithub" class="site-signin-btn site-btn-solid" style="border-radius:9px;text-decoration:none">${GH_24}Continue with GitHub</a>
          <div class="site-signin-or" aria-hidden="true"><span></span>or<span></span></div>
          <a href="${proHref("google")}" data-field="signInProGoogle" class="site-signin-btn site-btn-outline" style="border-radius:9px;text-decoration:none">${GOOGLE_24}Continue with Google</a>` : "";
  return `<div data-overlay="signin" data-signin-mode="${mode}"${choosing ? ` data-signin-plan="${plan}"` : ""}>
    <div data-act="closeSignIn" class="site-signin-back"></div>
    <div class="site-signin-wrap">
      <div role="dialog" aria-modal="true" aria-labelledby="signin-title" class="site-signin-card" style="border-radius:14px">
        <div class="site-signin-head">
          <button data-act="closeSignIn" title="Close" aria-label="Close" class="site-signin-x" style="border-radius:8px">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6 6 18"></path></svg>
          </button>
          ${trovMark(30)}
          <h2 id="signin-title" style="margin:14px 0 0;font-size:20px;font-weight:600;letter-spacing:-0.02em">${c.title}</h2>
          <p style="margin:6px 0 0;max-width:270px;font-size:14px;line-height:1.55;color:var(--fg-55);text-wrap:balance">${choosing ? PLAN_LEDE : c.lede}</p>
        </div>
        <div class="site-signin-body">
          ${choosing ? planChoice(plan) : ""}
          ${pro ? checkout : providers}
          ${pro ? `<p class="site-signin-note" data-signin-terms>${esc(CHECKOUT_TAX)} ${esc(RENEWAL_TERMS)} <a href="${REFUNDS_PATH}">Refund policy</a></p>` : ""}
          <p class="site-signin-note" data-consent>${consentHtml()}</p>
        </div>
        <div class="site-signin-foot">${c.foot} <button type="button" data-act="openSignIn" data-arg="${c.other}" data-field="signInSwitch" class="site-signin-switch">${c.switchTo}</button></div>
      </div>
    </div>
  </div>`;
}

export interface LandingProps {
  /** The resolved app theme is not Light (drives the toggle icon, like the app header's). */
  dark: boolean;
  signInOpen: boolean;
  /** What the visitor came to do: the nav's Sign in, or a Get started button (default: sign in). */
  signInMode?: SignInMode;
  /** The plan picked in the dialog's Get started side (default: Free). */
  signInPlan?: SignUpPlan;
  /** Opened from inside the app (the sidebar logo): the nav offers the way back, not Sign in. */
  signedIn?: boolean;
  /** Reveal keys that already played (landing-motion.ts records them). */
  seen: ReadonlySet<string>;
  /** The tour feature open in its dialog (site-feature.ts), or none. */
  feature?: FeatureState | null;
  /** The tour's tab on show (default: the first, Review). */
  tour?: TourTab;
  /** The menu the nav offers under 900px (site-menu.ts) is open. */
  menuOpen?: boolean;
}

export function landingView(p: LandingProps): string {
  seen = p.seen;
  // The skip link is the page's first stop for a keyboard; it lands on `<main>`, past the nav.
  return `<div class="cnpy-site" data-morph="landing">
    ${skipLink()}
    ${nav(p.dark, p.signedIn ?? false, p.menuOpen ?? false)}
    <main id="site-main" tabindex="-1">
    ${hero(p.signedIn ?? false)}
    ${problem()}
    ${tour(tourTab(p.tour))}
    ${decide()}
    ${agents()}
    ${selfHost()}
    <div class="site-band site-band-plans"><div class="site-band-in">${pricingSection({ signedIn: p.signedIn ?? false, rv, lead: productQuestions(), selfHost: false })}</div></div>
    </main>
    ${siteFooter("dialog")}
  </div>
  ${p.signInOpen ? signInDialog(p.signInMode ?? "signin", p.signInPlan ?? "free") : ""}
  ${p.feature ? featureDialog(p.feature) : ""}
  ${p.menuOpen ? menuSheet(p.dark, p.signedIn ?? false) : ""}`;
}
