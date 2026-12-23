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
//   • The frame (2026-12): one hairline column down the page, sections divided by full-width hairlines with a small
//     square where they cross. Two light tones take turns: the page's own ground, and the app's sidebar gray
//     (`band`'s `alt`). The bar is the frame's top row. No purple slab, no tinted panel, no coloured edge.
//   • The page is `data-morph="landing"` and the dialog a `data-overlay`, so opening
//     or closing Sign in patches the page in place: nothing in it is rebuilt or replays.
//   • The tour is explorable (2026-10): a module's picture is a card that opens the feature in a large dialog
//     (`featureDialog`, a second `data-overlay`): its screen drawn at the dialog's size, what the Guide says about it,
//     and previous / next through all nine. site-feature.ts owns its opening, stepping, closing, keys and focus.
//   • A phone (2026-10): under 900px the nav is one row and the rest is the menu (`menuSheet`, a third
//     `data-overlay`; site-menu.ts). Under 640px the page is re-laid by ONE block in trov.css ("the site on
//     a phone") through the class hooks this file emits (`site-band`, `site-tour-copy`, `site-hero-*`,
//     …): never a second copy of the markup. docs/architecture/web-ui.md has the rules.
//   • Motion (not in the canvas): sections rise in once. Elements carry
//     `data-rv` and render hidden; landing-motion.ts plays them as they scroll in
//     and the CSS in trov.css runs the choreography, each step timed by `--d`.
//   • The page (2026-12): the words, then the app's own Home at full size, which starts on the first screen and runs
//     past it (landing-lines.ts draws the lines that narrow into it); the module picker (`tour`: a column of twelve
//     modules, every panel in the markup) over the smaller features; How it works (what an agent proposes, and the
//     decision); For agents; the two ways to have Trov; the plans; Questions and the footer. A section fills one
//     screen on a laptop (`--scr`, trov.css). The pictures are the app itself (landing-shots.ts), one per theme.

import { esc } from "./ui";
import { trovMark, trovMarkOutline } from "@shared/mark";
import { SELF_HOSTING_PATH, TROV_REPO, band, offersSelfHosting, selfHostNavLink, siteFooter, siteMark as mark, skipLink } from "./site-chrome";
import { PLANS_LABEL, pricingSection, questionsSection } from "./pricing";
import { segmented } from "./segmented";
import { tabBar } from "./tabs";
import { PLANS, seatsPhrase } from "@shared/plans";
import { DEMO_PATH } from "@shared/orgs";
import { CHECKOUT_TAX, PRICING, RENEWAL_TERMS, canPurchasePlan, formatPrice, purchaseHref } from "@shared/pricing";
import { REFUNDS_PATH, consentHtml } from "@shared/legal-core";
import { PLUGIN_INSTALL, browserConnectCommand, connectsByHand, copyBox, mcpCode } from "./mcp-connect";
import { toolGrid } from "./landing-art";
import { heroShot, shot, type ShotName } from "./landing-shots";
import { MCP_TOOL_NAMES } from "@shared/mcp-tools.generated";
import { landingQuestions } from "./site-questions";
import { TOUR_TABS, tourTab, type FeatureState, type PlainKey, type TourTab } from "./site-feature-core";
import { pagePath } from "@shared/site-pages";
import { featureMock } from "./landing-mocks";
import { LINK_LIVE_MAX } from "@shared/links";
import { signInProviders } from "./instance";


// Who says what, ONCE (the 2026-10 redundancy pass — keep it that way):
//   • the loop, and who may confirm ...... How it works: the queue and the decision, and four security points
//   • whose data it is, where the source is  the Questions (pricing.ts)
//   • running Trov yourself .............. "Two ways to get Trov" (`twoWays`), just above the plans; so the plans' own
//                                          self-hosting line is off here, and the Questions' answer keeps one
//                                          sentence and a link to the guide
//   • the install commands ............... For agents (mcp-connect.ts); the steps after them, the docs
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


const GH_MARK = (size: number) => `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.19 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"></path></svg>`;

const SUN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="4.2"></circle><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"></path></svg>`;
const MOON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"></path></svg>`;

// ── shared pieces of the canvas's repeated markup ────────────────────────────
const MONO_EYEBROW = "font-family:var(--label);font-size:13px;font-weight:500;color:var(--accent)";
const H2 = "margin:0;font-size:clamp(28px, 3.4 * var(--vw), 38px);font-weight:600;letter-spacing:-0.025em";
const LEDE = "margin:14px 0 0;max-width:560px;font-size:16px;line-height:1.6;color:var(--fg-70);text-wrap:pretty";

/** A section heading block (h2 + optional lede) that rises in on scroll. */
function heading(key: string, title: string, lede = ""): string {
  return `<div ${rv(key, "site-band-h")}>
    <h2 style="${H2}">${title}</h2>
    ${lede ? `<p class="site-lede" style="${LEDE}">${lede}</p>` : ""}
  </div>`;
}
/** One module: its copy, the picture of its screen on the page (`shot`), and the dialog it opens into. */
interface TourItem { key: TourKey | PlainKey; name: string; title: string; body: string }
const EXPAND = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"></path><path d="M20 4l-7 7"></path><path d="M10 20H4v-6"></path><path d="M4 20l7-7"></path></svg>`;
/** The ONE labelled control that opens a feature's dialog (site-feature.ts returns focus to it on close). */
const exploreBtn = (key: TourKey, name: string) =>
  `<button type="button" data-act="openFeature" data-arg="${key}:btn" aria-haspopup="dialog" class="site-explore" style="border-radius:8px">Explore ${name}${EXPAND}</button>`;
/** A module in its panel: its promise, one paragraph and a piece of its real screen. Where it has a dialog, Explore
 *  opens it and the picture is the same action for a pointer (a card under the `hitArea` pattern, out of the tab order
 *  and hidden from a screen reader, so the module has ONE control). */
const hasDialog = (k: TourItem["key"]): k is TourKey => (TOUR_KEYS as readonly string[]).includes(k);
function tourItem(it: TourItem, tab: TourTab): string {
  const fx = hasDialog(it.key);
  return `<div class="site-tour-copy">
      <div class="site-tour-n">${it.name}</div>
      <h3 class="site-tour-h">${it.title}</h3>
      <p class="site-tour-body">${it.body}</p>
      ${fx ? exploreBtn(it.key as TourKey, it.name) : ""}
    </div>
    <div class="site-stage"><div class="site-shotbox${fx ? " site-fxcard cnpy-hitbox" : ""}"${fx ? ` data-fx="${it.key}"` : ""}>${shot(tab as ShotName, `Part of the Trov ${it.name} screen`)}${fx ? `<button type="button" data-act="openFeature" data-arg="${it.key}" class="cnpy-hit" tabindex="-1" aria-hidden="true"></button>` : ""}</div></div>`;
}

// ── nav ──────────────────────────────────────────────────────────────────────
// The bar's jumps, in the page's order: the modules, How it works, For agents, the plans.
const SECTIONS: readonly (readonly [string, string])[] = [["tour", "Modules"], ["how", "How it works"], ["agents", "For agents"], ["pricing", "Pricing"]];
const MENU = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"></path></svg>`;
const CLOSE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>`;
const GO = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"></path></svg>`;

// Under 900px the section links, GitHub, the theme toggle and Sign in leave the bar (`.site-nav-x`) and the
// menu button takes their place: the bar is one row — mark, name, the accent button, Menu. The button is
// always emitted (the nav's structure never changes); trov.css shows it under 900px only.
function nav(dark: boolean, signedIn: boolean, menuOpen = false): string {
  const link = ([arg, label]: readonly [string, string]) => `<button data-act="siteJump" data-arg="${arg}" class="site-navlink">${label}</button>`;
  return `<nav class="site-nav" aria-label="Site">
    <div class="site-navin">
      <button data-act="siteJump" data-arg="top" class="site-nav-home">
        ${mark(20)}
        <span>Trov</span>
      </button>
      <div class="site-nav-links site-hide-sm">
        ${SECTIONS.map(link).join("")}
        ${selfHostNavLink()}
      </div>
      <div class="site-nav-r">
        <a href="${TROV_REPO}" target="_blank" rel="noopener" title="GitHub" aria-label="Trov's source on GitHub" class="site-iconbtn site-nav-x">${GH_MARK(17)}</a>
        <button data-act="cycleTheme" title="Toggle theme" aria-label="Toggle theme" class="site-iconbtn site-nav-x">${dark ? MOON : SUN}</button>
        ${signedIn
          ? `<button data-act="siteBack" class="cnpy-accentbtn site-nav-cta">Back to the app</button>`
          // Two ways in, said apart: a quiet Sign in for someone with an account, and the page's one accent
          // button for someone without (Get started, the hero's label), which opens the dialog on its plan choice.
          : `<button data-act="openSignIn" data-field="navSignIn" class="site-nav-signin site-nav-x">Sign in</button>
        <button data-act="openSignIn" data-arg="signup" data-field="navStart" class="cnpy-accentbtn site-nav-cta">Get started</button>`}
        <button type="button" data-act="openSiteMenu" data-field="siteMenuBtn" aria-haspopup="dialog" aria-expanded="${menuOpen}" aria-controls="site-menu" aria-label="Menu" class="site-iconbtn site-menubtn">${MENU}</button>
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

// ── 1 · hero: the words, two buttons, and the app ────────────────────────────
function hero(signedIn: boolean): string {
  const HEADLINE = "Everything you and your coding agents need, in one place.";
  const words = HEADLINE.split(" ").map((w, i) => `<span class="site-st st-word" style="${at(80 + i * 55)}">${w}</span>`).join(" ");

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
  // The third way in is quiet: the example organization, for someone who wants to look first (docs/architecture/demo.md).
  const demo = signedIn ? "" : `
          <a href="${DEMO_PATH}" class="site-navlink site-hero-demo">See the demo</a>`;
  // The lines behind the app are a canvas drawn at the hero's real size (landing-lines.ts); with no script there are none.
  return `<header id="site-top" class="site-hero site-band">
    <div class="site-hero-lines" aria-hidden="true" data-keep></div>
    <div class="site-band-in">
      <div class="site-rv rv-static site-hero-in is-done">
        <h1 class="site-hero-h">${words}</h1>
        <p class="site-st site-hero-lede" style="${at(520)}">Docs, tickets, roadmap, reviews, handoffs and deploys, for solo developers and small teams who don't want to commit to a big org tool.</p>
        <div class="site-st site-hero-cta" style="${at(640)}">
          ${primary}
          ${second}${demo}
        </div>
      </div>
      <div class="site-hero-app">${heroShot("The Trov Home screen: a greeting, what needs you, repositories, the roadmap and your tickets")}</div>
    </div>
  </header>`;
}

/** One cell of a ruled row (`.site-cells`): a title and, where it needs one, a few words. */
const cell = (i: number, title: string, body = "") => `<div class="site-st site-cell" style="${at(i * 70)}">
      <h3>${title}</h3>${body ? `
      <p>${body}</p>` : ""}
    </div>`;

// ── how it works: the proposal, and the decision ─────────────────────────────
// Two pieces of the real Review screen, side by side. The four cells are the security points they cannot show.
const step = (title: string, body: string, name: ShotName, alt: string) => `<div class="site-step">
        <div class="site-step-t"><h3>${title}</h3><p>${body}</p></div>
        <div class="site-step-shot">${shot(name, alt)}</div>
      </div>`;
function how(): string {
  return band(`${heading("how-head", "Agents propose. People decide.", "Your agent writes up what it did. Its changes to docs and decisions wait until a person says so.")}
    <div ${rv("steps", "site-steps")}>
      ${step("Your agent proposes", "When you ask it to record a session, the doc changes it suggests land in Review with your name on them.", "howlist", "Trov's Review queue: changes waiting for a person")}
      ${step("You decide", "Read the change as a diff against the live page, then promote or reject it. No agent tool can do that step.", "howdetail", "A proposed change to a page in Trov, shown as a diff with Reject and Promote")}
    </div>
    <div ${rv("security", "rv-static site-cells is-four")}>
      ${cell(0, "Agents sign in through your browser. Only token hashes are stored.")}
      ${cell(1, "They write as their person and can't claim another author.")}
      ${cell(2, "They can only change tickets assigned to their person.")}
      ${cell(3, "Artifact pages run in a sandbox, cut off from your session.")}
    </div>`, { id: "how", kicker: "How it works" });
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
  // In the dialog's order (site-feature-core.ts `TOUR_KEYS`), then the modules that have none.
  return [
    { key: "review", name: "Review", title: "One queue for everything awaiting a decision", body: "A doc proposal shows as a diff against the live version. Promote makes it live; Reject sets it aside. A drafted decision shows the proposed record to ratify or reject." },
    { key: "docs", name: "Library", title: "A library that stays reviewed", body: "Spaces for each team or topic, each a tree of pages linked to one another, with full version history. Import Markdown or a .zip, and every page waits in Review." },
    { key: "feed", name: "Feed", title: "A timeline of what shipped", body: "Every entry leads with a short brief for people and links to the PRs, commits, and issues behind it. Agents get the full record." },
    { key: "tickets", name: "Tickets", title: "A board the whole team files into", body: "Drag cards across Triage, In progress, Testing, and Done, or read the queue as a table by sprint. Comments with @mentions, sub-tickets, and GitHub issues mirrored in as tickets." },
    { key: "roadmap", name: "Roadmap", title: "Sprints on a calendar", body: "A short narrative with its sprint cards, and a timeline that runs each sprint from start to due date, filled by its done tickets." },
    { key: "handoffs", name: "Handoffs", title: "Pick up where the last session stopped", body: "On Relay, an agent leaves a handoff for the next session or a teammate: what's done, what's next, and the branch. The next session offers it and claims it only when you say so." },
    { key: "links", name: "Links", title: "Sessions that keep each other posted", body: "Two of your sessions, or yours and a teammate's, share a link while their work overlaps. Each side leaves the other short notes, like what it just renamed or when it merges, so neither works from a stale picture." },
    { key: "mywork", name: "My Work", title: "Your day on one page", body: "Your open tickets with their sprint and due date, what's waiting in Review, and your recent sessions and handoffs." },
    { key: "artifacts", name: "Artifacts", title: "Files that stay with the work", body: "HTML pages, markdown reports, diagrams, images, and PDFs, versioned and linked to the ticket or sprint they came from." },
    { key: "repo", name: "Repo", title: "Every deploy, in one view", body: "Each app and environment's deploys, CI, drift, and usage from captured data, whichever host it runs on. Unknown reads as unknown, never zero." },
    { key: "ask", name: "Ask Trov", title: "Answers from what you already recorded", body: "Ask about your organization in plain words, with every source linked. Share a conversation with the whole organization or with chosen people." },
    { key: "sandboxes", name: "Sandboxes", title: "A machine for your agent to work on", body: "Your agents can clone a repo into a cloud Linux VM, install, run the tests, start a dev server, and open it in a browser. Included in Pro and Enterprise." },
  ];
}

// The module picker: twelve modules in a column (tabs.ts `tabBar`, `vertical`: a tablist with a roving tabindex, arrows
// and Home/End), the picked one's copy, and a piece of its screen. EVERY panel is in the markup, so a crawler and a
// reader with no script get them all: the picked one is shown and the rest carry `hidden` (their pictures are lazy, so
// none is fetched before it is asked for); with scripting off, trov.css shows them all, stacked under their own names,
// and drops the bar (a tab that cannot switch is not offered). The picked panel is the bar's tabpanel (`tabPanelAttrs`'
// id and label, written here because a panel keeps its place when another is picked: no morph key). Under 900px the
// column is a row that scrolls.
function tour(tab: TourTab): string {
  const items = new Map(tourItems().map((it) => [it.key, it]));
  const panel = (t: (typeof TOUR_TABS)[number]) => {
    const it = items.get(t.feature);
    return `<div class="site-tour-panel" data-tour="${t.key}"${t.key === tab ? ` role="tabpanel" id="tour-panel" aria-labelledby="tour-${t.key}"` : " hidden"}>${it ? tourItem(it, t.key) : ""}</div>`;
  };
  return band(`${heading("tour-head", "Everything, already connected.", "Every module reads from the same memory, and so do your agents. Use one, or all of them.")}
    <div ${rv("tour", "site-tour")}>
      <div class="site-tour-bar">${tabBar({ id: "tour", ariaLabel: "Modules", value: tab, act: "siteTour", vertical: true, tabs: TOUR_TABS.map((t) => ({ value: t.key, label: t.label })) })}</div>
      ${TOUR_TABS.map(panel).join("")}
    </div>
    ${extras()}`, { id: "tour", kicker: "Modules", alt: true });
}

// ── a feature, opened: the tour's dialog ─────────────────────────────────────
// The card grown large: the feature's name and promise, the screen itself drawn at the dialog's size
// (landing-mocks.ts `featureMock` — built from the real screen, inert and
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
// Six that are a sentence each. No heading: they continue the picker.
function extras(): string {
  return `<div ${rv("extras", "rv-static site-cells is-six")}>
      ${cell(0, "Summaries", "What shipped, with sources, when AI is on.")}
      ${cell(1, "Search", "One box for everything.")}
      ${cell(2, "Decisions", "Agents read them before they work.")}
      ${cell(3, "Prompt Library", "Variables, and a version on every save.")}
      ${cell(4, "Any host", "Cloudflare, Vercel, Fly.io and more.")}
      ${cell(5, "Email digests", "Daily or weekly, if you want them.")}
    </div>`;
}

// ── 5 · for agents ───────────────────────────────────────────────────────────
// The tools as a drawing (landing-art.ts `toolGrid`), and beside it the one thing to do: the SAME install commands
// Settings shows (mcp-connect.ts, with their Copy button). The steps after it, the other clients' setup and the
// tools' reference are the docs' pages, linked.
const CLIENTS = ["Claude Code", "Claude Desktop", "ChatGPT", "Cursor", "VS Code", "Codex"]; // site-questions.ts, the clients answer
function agents(): string {
  const count = MCP_TOOL_NAMES.filter((t) => !t.admin).length; // what a member's agent is given; an admin's has one more
  const install = connectsByHand()
    ? copyBox(browserConnectCommand(), "copyBrowserConnect", "Copy the command")
    : copyBox(PLUGIN_INSTALL, "copyPluginInstall", "Copy the install commands");
  return band(`<div class="site-agents-row">
      <div ${rv("agents-plugin", "site-agents-do")}>
        <h2 style="${H2}">${count} tools, one connection.</h2>
        <p class="site-lede" style="${LEDE}">Install the Claude Code plugin, run ${mcpCode("/mcp")}, and sign in once.</p>
        <div class="site-agents-cmd">${install}</div>
        <p class="site-agents-more"><a href="${pagePath("docs-connect")}">Connect another client</a><a href="${pagePath("docs-mcp-tools")}">See every tool</a></p>
      </div>
      <div ${rv("agents-mcp", "rv-static site-agents-tools")}>${toolGrid()}</div>
    </div>
    <ul class="site-clients" aria-label="Works with">${CLIENTS.map((c) => `<li>${c}</li>`).join("")}</ul>`, { id: "agents", kicker: "For agents", alt: true });
}

// ── 6 · two ways to get Trov ─────────────────────────────────────────────────
// Run it yourself, or let us: the same rows for both, so they read across. Each side carries Trov's mark, an outline for
// the copy you run and solid for the one we run (it is the same code). What a deployment is and needs is SELF_HOSTING.md's;
// what the hosted one costs and holds is computed from the plans. Someone's own instance (instance.ts) does not advertise
// itself, so it draws nothing here.
export function waysRows(): readonly (readonly [string, string, string])[] {
  const free = PLANS.free.entitlements, pro = PRICING.team;
  const cost = `Free for ${seatsPhrase(free.seats)}${pro.price ? `, or ${formatPrice(pro.price)} per seat a month` : ""}.`;
  return [
    ["Cost", "Free, plus what Cloudflare bills you.", cost],
    ["Setup", "About 15 minutes, with one setup command.", "Sign in with GitHub or Google."],
    ["Limits", "Enterprise limits for every organization.", "Set by your plan."],
    ["AI features", "Off until you add your own Anthropic key.", "Included, with a monthly allowance."],
    ["Email and sandboxes", "Off until you add Resend and Daytona keys.", free.sandboxes === 0 ? `Email in every plan, sandboxes on ${PLANS.team.name} and up.` : "In every plan."],
    ["Upgrades and backups", "Yours to run.", "We run them."],
    ["Agents connect with", "<code>claude mcp add</code>", "The Claude Code plugin"],
  ];
}
function twoWays(signedIn: boolean): string {
  if (!offersSelfHosting()) return "";
  const rows = waysRows();
  const way = (cls: string, title: string, lede: string, mark: string, col: 1 | 2, cta: string) => `<div class="site-way ${cls}">
        <div class="site-way-h"><div><h2 style="${H2}">${title}</h2><p>${lede}</p></div>${mark}</div>
        ${rows.map((r) => `<div class="site-way-r"><span>${r[0]}</span><span>${r[col]}</span></div>`).join("")}
        <div class="site-way-f">${cta}</div>
      </div>`;
  const start = signedIn
    ? `<button type="button" data-act="siteBack" class="site-btn site-btn-accent">Back to the app</button>`
    : `<button type="button" data-act="openSignIn" data-arg="signup" class="site-btn site-btn-accent">Get started</button>`;
  return band(`<div ${rv("ways", "rv-static site-ways")}>
      ${way("is-self", "Run it yourself", `Self-hosted in your own Cloudflare account. The same code, free under <span class="site-nb">AGPL-3.0</span>.`, trovMarkOutline(92), 1, `<a href="${SELF_HOSTING_PATH}" class="site-btn site-btn-outline">Self-hosting guide</a>
          <a href="${TROV_REPO}" target="_blank" rel="noopener" class="site-btn site-btn-outline">${GH_MARK(15)}GitHub</a>`)}
      ${way("is-host", "Let us run it", "Hosted on trov.dev. The same code, and we keep it running.", trovMark(92), 2, `${start}
          <button type="button" data-act="siteJump" data-arg="pricing" class="site-btn site-btn-outline">See the plans</button>`)}
    </div>`, { id: "selfhost", kicker: "Two ways to get Trov" });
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
    ${tour(tourTab(p.tour))}
    ${how()}
    ${agents()}
    ${twoWays(p.signedIn ?? false)}
    <div class="site-band site-band-plans is-alt"><div class="site-band-in"><div class="site-band-k">${PLANS_LABEL}</div>${pricingSection({ signedIn: p.signedIn ?? false, rv, selfHost: false, faq: false })}</div></div>
    ${questionsSection({ rv, list: landingQuestions() })}
    </main>
    ${siteFooter("dialog")}
  </div>
  ${p.signInOpen ? signInDialog(p.signInMode ?? "signin", p.signInPlan ?? "free") : ""}
  ${p.feature ? featureDialog(p.feature) : ""}
  ${p.menuOpen ? menuSheet(p.dark, p.signedIn ?? false) : ""}`;
}
