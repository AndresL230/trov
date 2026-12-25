# Web UI: sidebar, motion, tabs and corners

<!-- Moved verbatim out of CLAUDE.md (2026-10-07). This is the detailed reference; CLAUDE.md keeps only what applies to every change. Keep it current when you change the area. A reference to another section ("see Core invariant", "the Repo dashboard section below") now means another file in this folder — see the table at the bottom of CLAUDE.md. -->

## A repaint REBUILDS a page unless the page opts out — the root cause of "it reloads when I type"

`rerender()` runs on every state change, **including every keystroke in a field**, and `paint()` (`web/src/morph.ts`)
replaces the page's DOM wholesale (`innerHTML`) unless it is one of: the `<aside>`, a root-level `data-overlay`
(a dialog), or a page that names itself with **`data-morph="<key>"`** — which is patched in place while the key
stays the same. A rebuilt page restarts every entrance animation, skeleton fade, `<img>` and iframe in it, and
anything decorative behind a form visibly "reloads" per letter. Focus and caret are restored, so the field
itself looks fine and the bug is easy to miss. A focused field comes back by its `data-field`; a focused BUTTON by
its twin, the element with the same `data-act` + `data-arg` (`web/src/focus-twin.ts`, put back at the end of
`rerender()` only when nothing else took focus and the screen is the same) — so a button whose action just repaints
the page (a copy button's toast) keeps the keyboard where it was.

**Rule: a page that holds a form, a dialog's host page, or anything with a backdrop or an entrance sets
`data-morph` on its root** (a direct child of the theme root, or `<main>`). Opted in today: the signed-out landing page (`landing`; its sign-in and tour dialogs are `data-overlay`s), Org settings,
Platform, personal Settings (its name, handle and digest-address fields), the Artifacts screens, Library home
(`library`) and the Library's frame — a space's home, a doc page and New page are ONE page per space (`lib:<space>`:
the docs pane beside them is patched across the three, the content is a `data-morph-key` per screen and per doc;
the dialogs are `data-overlay`s, the tab bar's panel a `data-morph-key`; `docs-library.md` › The screens), Projects' list (`projects`) and a project's home (`project:<slug>`), the import
wizard (`import`: each step a `data-morph-key`, `imp:<step>`) and Imports history (`imports`: its rows a keyed list), Review (`review`, ONE key for both its views — the queue and Unplaced; each list is keyed: see "A row leaving a list" below), one tag's page (`tag:<name>`; its To review list is keyed the same way), Relay › Links (`links`; its Start a link card holds a form and a running line) and a link's page (`link:<n>`), the Roadmap's Narrative tab (`roadmap:narrative`; Trov's suggestion cards are keyed the same way — `roadmap-my-work.md` › Roadmap intelligence; the Timeline tab is still rebuilt), the three first-run pages (onboarding `onboard`, the org picker `orgs`,
the guided setup `welcome`), and the two payment cards (`billing-done`, `billing-checkout`). Org settings › Hosting adds three dialogs with forms (the part editor, the connect
confirmation, the token form): each is a root-level `data-overlay` of that morphed page, so typing in one patches
it. Inside a morphed page, a part that must be REPLACED when it becomes a different
thing (a tab's panel, a wizard's step) names itself with `data-morph-key`. Do not fix a flicker by turning
animations off in the affected region — that hides one symptom and leaves the rebuild.

**A third party's widget lives in a `data-keep` node of a morphed page.** `morph()` returns at once on an
element with `data-keep`: neither its attributes nor its children are touched. The payment page
(`web/src/billing-checkout.ts`, `data-morph="billing-checkout"`) mounts Stripe's embedded checkout — an iframe
Stripe creates and resizes — into `<div id="billing-checkout-mount" data-keep>`; a rebuilt iframe would reload
the form and lose what the buyer typed. Three things make that hold: (1) the node is emitted in EVERY state,
byte-identical, as the FIRST child of its container, so index pairing can never land something else on it;
(2) since morph will not sync its attributes, whether it shows is decided on an ancestor
(`[data-billco-phase="loading"] .cnpy-billco-mount { display:none }`), never on the node itself; (3) the
script mounts only AFTER the rerender that makes the node visible. The card around it has no height and no
`overflow:auto` — the widget sets its own height, the card grows, and the page scrolls
(`test/render.billing-checkout.test.ts`).

**A dialog that opens over ANY screen repaints itself alone.** Most screens are not `data-morph`ed, so a dialog
whose host page can be any of them cannot rely on the page's opt-in: a `rerender()` per keystroke would rebuild
whatever is behind it. The support dialog (`web/src/support.ts`: the Help menu's Report a bug and Request a feature, Settings › Contact support, the site's Contact) is the
pattern: opening and closing are a `rerender()`; everything inside the open dialog goes through
`support-actions.ts` `repaint()`, which renders the dialog again and `morph()`s the live `data-overlay` element
in place — the page is not touched (check: `document.querySelector("main")` is the same element before and after
typing). It needs a STABLE structure while the form is up (an error or counter that comes and goes is always
emitted and shown by attribute; a different body, like the sent state, is a `data-morph-key`), and state stays
the one source of truth, so a rerender caused by anything else paints the same dialog. Details: `support.md`.

**First-run flow** (`people.ts` `onboardView` → `org-picker.ts` `orgPickerView` → `welcome.ts` `welcomeView`):
one card (`.cnpy-orgs-card`: banner, body, foot) in front of `firstRunBackdrop()` (`render.ts`: the real app
shell rendered from `initialState()`, so every region is its own skeleton; `inert`, `aria-hidden`). A step
gives way to the next through `morphStep` (`web/src/transition.ts`, View Transitions; the card carries one
`view-transition-name`, so cards of different heights grow into each other). Off under reduced motion.
**Who says what, once** (so the flow, the app and the Guide do not repeat each other): the three cards get a
person an account, an organization and a connected agent; the setup's closing step says how a first session
goes (`firstSession()`, three lines) and links the Guide; **Home's Getting started** lists what is still to do, each step in
one sentence (`organizations.md` › Getting started on Home); **Help › Guide** (`guideView`, `#guide`, titled "How
Trov works") is the REFERENCE — the skills, how a change is staged and confirmed, the tour of every screen,
accounts, connecting an agent, troubleshooting. It has no numbered "Step 1 / 2 / 3": a reader is already
signed in. It defines each of Trov's own words where the page first uses it (skill, staged, Promote / Ratify / Publish,
Unplaced, Triage, Sift); every sidebar screen has an entry in the tour, in the sidebar's order (Review and the Library are
under How it works; Holds is part of Relay; Sandboxes only where `hasSandboxes()`), and what a plan sets is left out on a
self-hosted instance. Its "Still setting up?" card opens the guided setup, Home's Getting started list
(`gettingStartedOpen`) and the tour (`tourStart`); on a Sample workspace it leaves the list out. The welcome e-mail links the guided setup, not the Guide. A new rule about signing in or
connecting goes in ONE of these and is linked from the others.
**The Guide's screenshots** (`web/public/guide/`, alt text `GUIDE_ALT`) are WebP only, two per figure and theme:
`<name>-<theme>-1720.webp` (twice the 860 px column) and the full 2560×1600 capture `<name>-<theme>.webp`.
`guideImg` (`render.ts`) draws the column file as `src` with both in `srcset` (`sizes="(max-width: 860px) 100vw,
860px"`, so a 3× screen takes the full one), `loading="lazy"`, `decoding="async"`, and the full one as `data-full`,
which the lightbox opens (`main.ts` `guideZoom`). No PNG fallback: every supported browser decodes WebP.
`scripts/capture-guide.mjs` writes both through `scripts/guide-images.mjs` (`writeGuideImages`: sharp, quality 82 /
85, smart chroma subsampling); run on its own, that script converts stray PNG captures and removes them. The
column files are 3.1 MB for all 42 (the PNGs were 10.3 MB, −70%); `test/render.mywork.test.ts` holds the markup
and that every file exists.

Inside an organization (the guided setup) the backdrop is the REAL My Work of the org on screen
(`firstRunBackdrop(s)`), read while the person is in the setup (`loadHome`); leaving the setup for My Work is a
`morphStep` with the page entrance skipped once (`skipEnterOnce`), so "Open Trov" removes the card and nothing
else moves or loads. Before there is an organization it is the app with nothing read (all skeletons).
The backdrop's skeletons are a picture, not reads in flight: `syncSkeletons` skips anything inside an `inert`
region. Because it is the app's own markup, every rule that animates a screen matches inside it —
above all the page entrance (`markEnter` sets `[data-enter]` on the root whenever the route changes, and each
step of the guided setup is a route) — so `.cnpy-fr-bg` turns animation and transition off for everything in
it. That is the cause of "the screen behind refreshes on every step", not a rebuild: check `getAnimations({
subtree: true })` on the backdrop after a step change; it must be 0. From the picker, an org just created or joined is entered IN PLACE (`enterNew` in `main.ts`) when the
page has held no other org's data; opening an org from anywhere else stays a page load.
**`morphStep` runs its `change` LATER** when there is a transition (the browser calls it once the old page is
captured), so it returns a promise settled once `change` has run (`updateCallbackDone`; at once without a
transition). What must see the new step — the guided setup's focus on the step's heading, its re-check of the
agent step — waits for it, and a guard against a second click is taken BEFORE the call (`enterNew` sets
`enteredAnOrg` first; a second click while it morphs is the same entry, not a page load).

## Paints: now, batched, or once a frame (`web/src/paint-queue.ts`)

A paint renders the WHOLE app to a string and `paint()` parses it, so one costs tens to hundreds of
milliseconds on a big screen. Every paint goes through one queue in `main.ts` (`paintApp` is the paint; nothing
calls it directly), in one of three ways:

- **`rerender()` paints now.** It is the interactive paint — a click, a keystroke, a write's answer — and stays
  synchronous because its callers focus an element, measure, or read the DOM on the next line. Focus, caret and
  scroll restoration and `data-morph` all happen inside the paint, exactly as before.
- **`batchRender(fn)` folds the paints `fn` asks for into ONE**, made before it returns (so the DOM is current
  for whatever follows). `enterOrg` (the boot: about eighteen reads, each painting its "loading" state) and
  `loadForScreen` (My Work alone starts eight) run inside one. Batches nest; only the outermost paints.
- **`rerenderSoon()` is a read landing** (a loader's `.then` / `.catch`): every read that lands before the next
  animation frame shares one paint. A hidden document (a background or automation tab, where rAF never fires) or
  one without rAF uses a timeout instead, and a visible one keeps a 100 ms timeout as a backstop in case it is
  hidden before its frame. Reads that land a frame or two apart would still paint once each, so a landing paints
  no sooner than `SOON_GAP_MS` (100 ms) after the last landing or batch paint, measured from that paint's END; an
  interactive paint does not hold one back (search results still show between keystrokes). Any paint made in the
  meantime takes the waiting one's place.

**Rule:** a loader's completion calls `rerenderSoon()`; its start (the "loading" state) and everything a person
does call `rerender()`. An expired session (`Unauthorized`) still leaves at once (`toSignedOut()`, › The shell's
transitions, paints with `rerender()`). A controller module
gets `rerenderSoon` on its host where it has a read the boot starts (`tags-actions.ts`). Never call
`rerenderSoon()` where the next line reads the DOM. Measured on My Work against `wrangler dev` (2026-10-15):
27 full-app paints at boot before, 4–5 after; the longest task at 4× CPU throttling 1.7 s → about 0.2 s. Tests:
`test/paint-queue.test.ts`.

**A drag holds paints** (`web/src/pointer-drag.ts`, `dragging()`): from the PRESS, not only once the 5 px slop is
passed — a read landing in between would replace the very row `begin` lifts, and the drop would then post a move for a
card that never moved. A press that never became a drag releases them right after its click (so the click lands on
the row it was pressed on). Never forever: a move with no button down (the release happened outside the window) or
the window losing focus ends the press or cancels the drag. The board's drop also sends nothing for a card no longer
on screen.

## The shell's transitions — one way in, one way out (`main.ts`)

The app's mode (`view` × `authStep` × `orgSlug` × `me`) and its route are changed by many acts; each change that
has more than one way in goes through ONE function. Pinned in `test/web-shell.test.ts` (main.ts at the source; the
modules against a fake page).

- **The boot never guesses** (CLAUDE.md invariant 7). `GET /auth/me` answering 401 is the signed-out landing page
  (`showSignedOut`); any other failure — offline, a 5xx — says nothing about the session, so it is the
  "Trov couldn't be reached." card (`authStep: "unreachable"`, render.ts `bootFailedCard`); a throw while opening
  what the answer named (an org, the picker, Platform) is logged and is the "Trov didn't open." card
  (`"failed"`). The answer's handler and the failure's are the two arms of ONE `then`, so a paint that throws is
  never taken for a sign-out. Try again reloads the page.
- **Signing out is `toSignedOut()`** — an expired session (every loader's and write's `Unauthorized`, through
  `unauth(e)`), Sign out (whether or not `/auth/logout` answered), and nothing else writes `authStep = "login"`
  but the boot's own paths and Back to sign in. It drops `me`, the org (`orgSlug`, api.ts `setApiOrg(null)` — a
  request after it is refused before it leaves), the Repo poll, the screen's layers (`leaveScreen`), and stops
  Sync's timers (`syncCtl.stop()`); Home's, the Repo screen's and the guided setup's timers stand down on their own
  once the view is not the app. The address bar is the caller's: an expired session keeps it (signing in comes
  back to it, `stashReturn`), Sign out drops it.
- **Leaving a route is `leaveScreen()`** — ONE list of what a screen owns: the person card, MCP setup and the
  scope dialog, the expanded prompts (handoff and library), Home's Needs attention, Repo's and the Roadmap's
  dialogs, the four filter menus (and a close of one still playing), the photo menu, the artifact viewer's menus,
  the armed delete confirms, the phone drawer. It runs from `applyRoute` (Back / Forward, an edited hash) when the
  route changes, and from `paintApp` whenever the route it paints is not the one it painted last — which is how
  every `go…` act reaches it without naming it (sidebar navigation stays a `replaceState`, the owner's ruling).
  A delete whose write is in flight keeps its confirm, busy, until its own answer closes it — the artifact's and
  the ticket's alike — and that answer moves the screen only if the person is still on what was deleted (a
  ticket's delete returns to the queue only from that ticket's page).
- **A late read never lands on a newer one.** Every loader whose inputs can change while it is out keeps a seq
  (`loadTickets`, `loadFeed` — its rows and its author menu —, the triage slices, …) and drops an answer that is
  not the newest; `loadRepo` also drops one asked for another repository or app. A 401 is the SESSION's, not the
  request's: `Unauthorized` is handled BEFORE the seq check, everywhere (a newer request would be refused too).
  `Loadable` has no `unauth` status — nothing ever set it.
- **Escape closes one layer per press** (`web/src/escape-layers.ts`). The layers above everything take it in the
  capture phase and stop it (a confirmation, a dropdown, a drag, the lightbox, Ask's own stack); a field that
  handles Escape itself prevents its default. Every other Escape listener follows one rule: a press whose default
  was prevented is SPENT, and a listener that closes something prevents its default. main.ts's own layers are ONE
  ordered list (`ESCAPE_LAYERS`, topmost first: the person card, MCP setup, the scope dialog, the expanded
  prompts, a filter menu, the tree's and the Library's "…" menus, the photo menu, Needs attention, the drawer, the tour's
  card);
  a controller's dialog (Sync, the support form, Org settings', Platform's, the sign-in dialog) is heard first and
  spends the press. A new layer in main.ts is a line in that list, never a listener of its own.
- **Overlays that animate out can be reopened mid-exit.** The lightbox: opening one while the last is still
  leaving ends that exit at once, so the new one captures the scroll lock from an unlocked page and the old timer
  never unlocks the page under it. The site menu: a tap on its button during the exit calls the exit off. A filter
  menu: its close timer is stored, cancelled by a reopen, and forgotten on leaving the screen.

## Markdown is rendered once per body (`web/src/markdown.ts`, `web/src/lru.ts`)

marked and DOMPurify are their own chunk (`markdown-lib.ts`, loaded by `markdown-load.ts`; › The app's bundles):
`markdown.ts` keeps the renderers and their caches, and a body asked for before the chunk is in is a placeholder
— a block is a few skeleton lines (invisible for `SKEL_DELAY_MS`), an inline summary its text, escaped; a
sanitized SVG a block too — which is NEVER cached; the chunk's arrival repaints (`onMarkdownLib` → `rerenderSoon`),
and only when a placeholder was drawn. Signed in, `paintApp` starts the load once beside the first reads
(`prefetchMarkdownLib`), so it is usually in before any body is. `md-blocks.ts` reads marked's lexer from the same
chunk (Review's Rendered view draws the body's placeholder until it is in, never memoized).

Because every paint rebuilds the whole app's markup, `renderMarkdown` (marked → DOMPurify → `enhance`) and
`renderMarkdownInline` ran for every doc, ticket and feed summary on screen on EVERY paint — the slowest part of
a paint on Docs and Review. Both are memoized in an LRU (`createLru`): 100 block bodies, 300 inline summaries (so
a long feed does not push the doc bodies out). The key is everything the output depends on: the org's main
repository (`repoUrl()`, what a bare `#12` links to), the org on screen (`apiOrgSlug()`, what a doc image's
`tenantHref` points at) and the text. A new input to either renderer (an option, another piece of page state it
reads) must join the key. Results are strings, so a cached one cannot be mutated. The doc page's `[[slug]]` links are
substituted into the body BEFORE it renders (`doc-page.ts` `linkedBody`), so a link's title or broken state is part of
the body the cache is keyed on; its On this page is `extractOutline` over the same body, and `web/src/outline.ts` only
re-exports `slugifyHeading` for the heading ids.
`sanitizeSvg` is not cached. Tests: `test/markdown-memo.test.ts`.

**What a body may carry** (`markdown-lib.ts` `SANITIZE`; security audit 1203, AUD-T4-01). A body is agent-written and
the app acts on what is in its DOM (a click on any `[data-act]` is dispatched, `main.ts`), so all three `sanitize`
calls pass ONE config, never DOMPurify's default: no `data-*` attribute (`ALLOW_DATA_ATTR: false`; the one let back in,
by exact name, is the tooltip `data-mtip`, which `tip.ts` sets as text and which dispatches nothing), no `<style>` and
no `style` attribute, no `<form>`, `<button>`, `<select>`, `<textarea>`. A hook (`tidyElement`) keeps of a body's class
names only the ones the renderer writes or reads (`bodyClasses`: `language-*`, `cnpy-doclink`, `cnpy-doclink-arch`,
`is-broken` — an app class such as `cnpy-lightbox` would lay a link over the whole window), and of its inputs only a
task list's box, as a disabled checkbox. What the renderer itself adds — a doc image's zoom button and its
`data-act`, heading ids, the code and table wrappers — is added by `enhance`, AFTER sanitizing. `linkedBody` writes its
links before it, so they use only those classes and `data-mtip`; the Archived mark's look is restated in `trov.css`
(`.cnpy-doclink-arch > span`), because its inline style does not survive. `sanitizeSvg` passes the same rules over
the SVG profile (`SANITIZE_SVG`): an SVG artifact drawn in the app keeps its presentation attributes (`fill`,
`stroke`, `font-size`, gradients, filters) and loses an embedded `<style>` sheet and inline `style` attributes.
Tests: `test/markdown-sanitize.test.ts` (the config, the hook, what `linkedBody` writes; marked and DOMPurify need a
DOM the harness does not have).

## Help › What's new is its own chunk (`web/src/releases-lazy.ts`, `web/src/release-latest.ts`)

`web/src/releases.ts` is every release's notes and patch lines — the largest module in the app, and every PR adds
to it — so the app bundle does not carry it. Like the Repo screen's sample data (`repo-sample.ts`), the screen is
rendered from `import("./releases")`: `render.ts` calls `releasesView` / `releaseCrumb` (releases-lazy.ts), which
draw the screen's own frame with skeletons (`data-skel="releases"`, `release-head`, `release-body`) until the chunk
is in, then `releasesScreen` itself. `paintApp` starts the load whenever it paints the screen without the chunk,
and the arrival repaints (`rerenderSoon`). A chunk that fails (an old page after a deploy, whose chunk names are
gone) says so — "Reload the page to try again" — and is not retried in a loop.

- **No app module imports releases.ts as a value** (`import type` only; a test reads every `web/src/*.ts`). The
  build-time readers keep the full import: `docs-changelog.ts` (the public `/docs/changelog`), and the tests.
- **The record is kept short** (#190): 35 releases were folded into 11 entries (milestones; same-day versions
  together), each ≤ 4 highlights and ≤ 20 patch lines in product words, held by `RELEASE_CAPS` in
  `test/releases.test.ts`. The entries were then **renumbered in order, 0.1 … 0.11** (one `0.N` per milestone, no
  gaps — the test holds it; the next batch is 0.12). Every old number (they ran to 0.34) is in its entry's
  `formerly` (its own old version first, then the ones folded in), and `findRelease` resolves a slug by the CURRENT
  versions first, then by `formerly`: an old `#releases/0.25` opens 0.7 and `#releases/0.34/patches` opens 0.11's
  patch notes, while an old number that is a current one today (0.1–0.11, e.g. `#releases/0.4`, once Foundations)
  opens the release that has that number now — current numbers win. `releaseName` is just `v0.N` (the meta row,
  the crumb; an old slug's crumb names the entry it lands on once the chunk is in). The chunk went from ~131 kB to ~20 kB gzip (esbuild, the module with its imports). It stays ONE chunk:
  the index draws every entry's title and headline, so splitting off the old entries would add a second request
  and a loading state to save a few kB.
- **The newest version is `release-latest.ts`** (`LATEST_VERSION`, and `LATEST_RELEASE` with its slug): the
  support form's attached version and the legacy `#releases/patches` route read it. It is kept by hand and pinned
  to `RELEASES[0]` by `test/releases.test.ts`: the PR that opens an "Unreleased" entry sets it to "Unreleased",
  and the PR that cuts it into `0.N` sets "0.N" (the releases.ts header says so).
- **The brand banner** (`web/src/brand-banner.ts`, `.cnpy-brandband` on the site's `.site-banner`): the app's reading
  pages — What's new (the index and each release page) and the Guide — open with the purple card the site's pages
  (/terms, /privacy, /refunds, the docs) do: the faint Trov mark, an optional row above the title (a release's
  Release notes / Patch notes tab bar, drawn as the site's pills — the bar's sliding indicator is the white pill),
  the title, the lede, a quiet line under it (the owner's call, 2026-10-18).
- **What's new, the owner's redesign (2026-10-18)** — the old card grid and two-column page were cramped. The
  INDEX (`releasesIndex`) features the newest release as one wide card (`.cnpy-relfeat`: its title, lede, every
  highlight two to a row, its change counts) over a timeline of the rest (`.cnpy-reltl`: version and date on a rail,
  title, lede and counts beside it). A RELEASE PAGE (`releasePageView`, `.cnpy-reldoc`, 1040px like the index) is one
  column: back link, title block, a `tabBar()` (Release notes / Patch notes — the page's sections), then the page.
  Release notes: "N changes" over ONE bar split by each group's share, a legend whose entries open that group on the
  patch notes (`releaseGroup`), the highlights numbered two to a row, the Heads-up as a callout in the flow. Patch
  notes: the Upgrade notes callout first, each group's lines with their trailing PRs as chips at the right
  (`splitPatchLine`), every PR; newer / older as two cards at the bottom. Pinned by `test/releases.test.ts`.

## The app's bundles (`web/src/lazy-chunk.ts`, `web/src/landing-page.ts`)

The signed-out landing and the app are separate bundles, and the app's screens that most people never open
are chunks of their own, loaded when a screen first needs them. Measured with `pnpm run build:web` (gzip,
2026-10-16): before, `/` and every app page downloaded the same 453 kB of script (main 437, with What's new
already a chunk); after, the signed-out `/` downloads 59 kB (the landing 26, what it shares with the app 15,
morph 8, pricing 5, the rest small) and an app page 253 kB (main 218, the shared 15, the support controller 9,
morph 8), then marked + DOMPurify (24) beside the first reads and each chunk below when it is first needed:
Org settings 62, Repo 43, Platform 30, the landing 26, Artifacts 20, What's new 104.

- **The signed-out page boots alone.** `index.html`'s script is `landing-page.ts` (site-prerender.ts): the
  landing, its dialogs, the tour, the menu and the Contact form, with no app module. Its acts and keyboard are
  `landing-actions.ts` (`createLandingController`), the ONE definition main.ts runs too (a signed-out visit to
  an app address, `#site` reopened from the sidebar logo). It paints `landing-root.ts` — the app's root element
  and toast are `app-root.ts`, which `render()` uses — so the two cannot drift. The Contact form's controller,
  and the API client it sends with, load when the form first opens. The page hands itself to main.ts
  (`import("./main")`) only for what the app answers: `?denied=`, `#onboard`, a page without the prerendered
  markup. Keep app modules out of its static graph: the sprint state's mark is `sprint-state.ts` and the
  deletion notice's words `deletion-notice.ts` for that reason.
- **The lazy chunks.** Each is a `lazyChunk(() => import("./x"))` (lazy-chunk.ts) behind a facade that render.ts
  draws through — the real screen once the chunk is in, a skeleton in the screen's own frame until then, and
  `chunkFailedView` ("did not load. Reload the page") when the load failed (an old page after a deploy):

  | Chunk | Facade | Eager part (in the first download) |
  |---|---|---|
  | the landing (in the app) | `landing-lazy.ts` | `landing-actions.ts`, `site-feature-core.ts` (`TOUR_KEYS`) |
  | Platform (views + controller, `platform-chunk.ts`) | `platform-lazy.ts` | `platform-core.ts`: the state, the add-organization rules, `/platform/`, the page's shell |
  | Org settings (views + `org-actions` / `hosting-actions` / `repo-apps-actions`, `org-chunk.ts`) | `org-lazy.ts` | `org-core.ts` (`OrgUi` and its first value, tabs, `currentOrg`), `org-invite.ts` (the invite form the first-run setup shares) |
  | Artifacts (`artifacts.ts`) | `artifacts-lazy.ts` | `artifacts-state.ts`: state, routes, a frame's height, the Mermaid pass, the ticket page's block |
  | the Repo screen (`repo.ts` + its blocks) | `repo-lazy.ts` | `repo-core.ts`: the poll's lifetime, the updated label, the count-up, `ALL_APPS` |
  | marked + DOMPurify (`markdown-lib.ts`) | `markdown.ts` / `markdown-load.ts` | the renderers and their LRU |
  | pdf.js for the PDF cards (`pdf-thumb-lib.ts` + its worker, ~146 kB gzip) | `artifacts-state.ts` (`renderPendingPdfThumbs`, a plain `import()`) | the post-paint pass and its cache |
  | read-excel-file for spreadsheet previews (`xlsx-lib.ts`, ~15 kB gzip) | `file-preview.ts` (a plain `import()`) | `file-preview.ts`: the post-paint pass (`renderPendingFilePreviews`), its LRU, the text / JSON / CSV renderers |
  | mammoth for Word previews (`docx-lib.ts`, ~100 kB gzip) | `file-preview.ts` (a plain `import()`) | the same |
  | What's new (`releases.ts`) | `releases-lazy.ts` | `release-latest.ts` |
  | The tour (`tour.ts` + `tour-actions.ts`, ~5 kB gzip) | `tour-lazy.ts` | `tour-lazy.ts`: its state, the overlay's hole, the note a start travels in |

  The heavy module re-exports its eager part unchanged, so its importers and the tests that import it are
  untouched. A new eager need goes in the eager part, never a static import of the chunk from an eager module.
- **Loading and painting.** `paintApp` calls `withChunk(chunk)` when it paints a screen without its chunk;
  a controller that lives in a chunk (Platform's, Org settings') is made when it lands, and a load or an act
  asked for before then runs once it has (`withChunk(chunk, fn)`). The landing runs everything that waited and
  repaints in ONE batched paint (`batchRender`), like a read landing. A failed chunk is not retried by a paint
  (its screen says to reload); an act asked for again tries again, and while that retry runs the chunk is not
  `failed()` (its screen is the skeleton again, not "did not load"). What's new is a `lazyChunk` too
  (`releasesChunk`, loaded by the same `withChunk`) — there is ONE load / fail / retry machine. Opening Org settings before its chunk is in
  shows the screen's skeleton at once (main.ts sets what `orgGo` sets), and the act runs again with its reads.
- **Tests** that draw a lazy screen through `render()` hand the chunks in first (`test/helpers/web-chunks.ts`
  `loadWebChunks()`); the build does the same for the landing (`site-prerender.ts`).

## The signed-out site — one ruled frame (`web/src/landing.ts`, `web/src/landing-lines.ts`, `web/src/landing-shots.ts`)

**The direction (2026-12, the owner: no banner, the app itself on show, less to read, one screen a section).** The page
is ONE hairline column, 1200px wide, from the bar to the footer. Every section is a **band** (`band()` in
`site-chrome.ts`, `.site-band`): a full-width ground around that column (`.site-band-in`), ruled off from the one above,
with a small square where the rules cross. What a section holds is ruled into the column too, never a floating card: a
row of cells (`.site-cells`), the picker, two steps (`.site-steps`), the two ways (`.site-ways`), the plans' three
columns. Every section but the hero and the Questions opens with a small code-face label in its own ruled row
(`kicker`). Words sit on plain ground: no gradient, no dots, no glow.

**Two light tones take turns**: the page's own ground, and the app's sidebar gray (`--bg-sunken`; `band(…, { alt: true })`,
`.is-alt`): Modules, For agents, the plans and the footer. Never put two of a tone side by side. In the dark theme they
are that theme's two tones; no part of the site carries a theme of its own.

**Nothing is told apart by a coloured edge or a tint** (the owner, 2026-12-22): not the plan on sale, not one of the two
ways, not the picked module (over 900px). What marks a thing is a solid button, type weight, plain ground, or Trov's mark.

| Section | Shows | Words |
|---|---|---|
| Hero | the app's whole Home at the column's width; it starts on the first screen and runs past it, with lines that narrow into it behind | the headline, one sentence, two buttons |
| Modules (gray) | the picker: a piece of the picked module's real screen | see below |
| How it works | two pieces of Review: the queue, and a change with Reject and Promote | a heading, a sentence, a sentence a step (no step numbers), four security points of a line each |
| For agents (gray) | `toolGrid` (`landing-art.ts`): a square for every tool the server registers, by group (hollow for an admin's), from `shared/mcp-tools.generated.ts` | a heading with the count, a sentence, the install commands (`mcp-connect.ts`, never retyped), two links to the docs, the clients as a ruled strip |
| Two ways to get Trov | the same seven rows for both, on shared lines (subgrid); Trov's mark as an outline (`trovMarkOutline`) for the copy you run, solid for the one we run | two headings, a sentence each |
| Plans (gray) | three ruled columns on one ground and shared rows, a Team size picker; Pro told apart by the one solid button (`plans.md` › The pricing page) | a headline, a sentence, every limit, the terms, "What every plan includes" as a disclosure |
| Questions + footer (gray) | none | six questions (`landingQuestions`, the page's FAQPage); `/pricing` keeps its own list |

**One screen a section.** `--scr` (on `.cnpy-site`) is the height left under the bar (`--bar`: `--nav`, 52px, and its rule), and `--gap` the vertical
rhythm, which tightens on a short window. From 901px a section is at least `--scr` tall and its middle takes the slack
(`flex:1`), so nothing is stretched by hand. A short laptop window gives things up in order: at 860px tall the label
strips go (the headings say it), at 790px the headings and the foot cells tighten. Down to 1440 × 740 every section fits
exactly; below that a section is taller than the window, never cut. Under 1200px wide the halves stack before a picture
shrinks. The sizes read `--vh` / `--vw`, not raw units (Big screens, below).

**The lines behind the hero** (`landing-lines.ts`, mounted by `landing-motion.ts` after every render). Bands of small ticks
that come in from both edges of the page and narrow into the app; a band is a day of work on Trov and its thickness is
that day's commits. It is a canvas drawn at the hero's real size and pixel density, in the host's own colour (the
accent), and drawn again when the hero changes size or the theme changes, so it is never stretched, cut off or stale.
`linesLayout` (pure, tested) says where it goes: from just under the app's top edge down, or, when there is less than
`SIDE_MIN` beside the app, in the strip under it. It is decoration: `aria-hidden`, still, absent with no script. The host
is `data-keep`, so a rerender leaves the canvas alone. Only the hero has it.

**The pictures of the app** (`landing-shots.ts`, files in `web/public/site`). Every picture on the page is the real app,
never a drawing: the hero's `win-<w>x<h>-<theme>.webp` is the whole Home window at four widths, and a module's
`<name>-<d|p>-<theme>.webp` is one whole piece of its screen, laid out at the panel's own width (`d`) or a phone's (`p`),
with nothing cut through a row. Both themes are in the markup and CSS shows the page's; every one is lazy, so the
theme that is off is never downloaded. A lazy picture is asked for only once the stylesheet is in and the page laid out,
which is late for the largest thing on the first screen, so the landing's head asks for the shown hero itself
(`heroPreload`: an inline script, since which file it is depends on the stored theme and the width). `SHOTS` and `WINDOWS` hold the size each is shown at, half the
file's pixels, so nothing moves as they load. To retake them when a screen changes: run the seeded app
(`local-dev.md`), capture at a device scale of 2 in light and dark at those widths, with Home calm ("N things need you"
closed), save as WebP under the same names, and correct `SHOTS`. `test/render.landing-shots.test.ts` holds the sizes to
the files and fails on a picture that is missing or no longer used.

**The bar is the frame's top row** (`.site-nav`, one markup shape on every public page: `.site-nav-home`, the links,
`.site-nav-r`, `.site-nav-cta`; no inline layout). Solid ground and a full-width rule, 53px with it (`--nav` sets the height; everything that
stands under the bar reads `--bar`). On a page with bands (`.cnpy-site:has(.site-band)`: every public page) the column's side lines and corner squares carry on up
through it, the mark sits in its own ruled cell, and the accent button fills the corner. It no longer blurs what scrolls under it or changes when the page scrolls
(`landing-motion.ts` has no nav state).

**The footer** (`siteFooter`, every public page) is on the second tone, in the frame's column. Under a band it closes the
page with no gap; on a page with no bands it stands 120px clear of the text.

**The banner** (`.site-banner`, defined WITH `.cnpy-orgs-banner` in `trov.css`) is not on the landing or in the plans.
It stays on the first run and the app's What's new and Guide. **The legal pages, the docs and the 404** open with
`pageHead()` (`site-chrome.ts`, `.site-legal-band`): a gray band in the same 1200px column, its tabs a ruled row under
the bar with the page you are on in the page's ground, then the title and one line. `docs-page.ts` swaps that band when
a docs tab is picked. The contents rail marks the section you are in with a neutral rule, not the accent.

**The page, in order.** Hero · Modules · How it works · For agents · Two ways to get Trov · Plans · Questions · footer.
The bar's four jumps follow it: Modules (`tour`), How it works, For agents, Pricing.

The sign-in dialog (`.site-signin-card`) is a plain card: the mark, the title, the two providers as a narrow
centred pair with an "or" rule between them, a foot. Its edge is a ring in the shadow, not a border.

- **No blur.** Everything above is static paint: no `filter` and no `backdrop-filter`, so nothing repaints while
  the page scrolls. The dialog's scrim is a plain radial gradient.
- **A rerender replays nothing.** The page is `data-morph="landing"` and the dialog a root-level
  `data-overlay="signin"`: opening or closing Sign in patches the page in place. Keep the page's structure the
  same in every state (signed in or out changes attributes and text only).
- **Reduced motion:** the page is covered by `.cnpy-site *`; the two dialogs sit outside it, so each has its
  own rule (`.site-signin-*`, `.site-fx *`).
- **Motion** has ONE clock, on `:root`: `--fx-ease`, `--fx-fast` .18s, `--fx-base` .24s, `--fx-slow` .3s. Anything
  new on the site reads these.
- **Reveals** (`rv()` / `data-rv`, `landing-motion.ts`) are short and small, played once, 6% of the viewport before
  the element enters. While a nav jump is carrying the page (`noteJump()`), what comes into view is settled with no
  motion. **The hero's copy is the one exception**: the page's first words are never hidden; it is rendered settled
  and rises by `translate` alone, in CSS from the first paint. With scripting off, `@media (scripting: none)` shows
  every reveal settled.
- **Nav jumps** (`siteJump`) are one `scrollIntoView` per click, instant under reduced motion; a band's top rule
  meets the bar's lower edge (`scroll-margin-top:var(--bar)`). Nothing else moves the scroll position.
- **Copy that is fact:** anyone can sign up with GitHub or Google (the dialog says it); the help page is the
  **Guide**; prices are never typed outside `shared/pricing.ts`.
- **Two ways to get Trov** (`twoWays`, `#site-selfhost`; its rows are `waysRows`): what running it takes is
  `SELF_HOSTING.md`'s (the test reads the file), and what the hosted one costs and holds is computed from `PLANS` and
  `PRICING`. The landing turns the plans' own self-hosting line off (`pricingSection({ selfHost: false })`). The bar's
  **Self-host** link (`selfHostNavLink`) and the footer's **Self-hosting** go to the guide. Someone's own instance shows
  none of them (`offersSelfHosting`).
- Tests: `test/render.landing.test.ts`, `test/render.landing-shots.test.ts`, `test/render.site-feature.test.ts`, `test/render.site-mobile.test.ts`.

### The module picker (`tour` in `landing.ts`, `TOUR_TABS` in `site-feature-core.ts`)

Twelve modules, one screen each: Review, Ask Trov, Tickets, Roadmap, Library, Feed, Repo, Handoffs, Links, Sandboxes,
My Work, Artifacts. Three ruled columns: the modules, the picked one's copy, a picture of its screen. The bar is the
app's own `tabBar()` with `vertical` (tabs.ts: `data-vertical` on the tablist, where ↑/↓ move as ←/→ do; Home/End too),
drawn as a column by `.site-tour-bar`; the picked one is on the page's ground in a heavier weight, with no edge. Under
900px it is a row that scrolls sideways with the usual underline, and a panel is its copy, then its picture. A tab is the
`siteTour` act and `state.siteTour`. **Every panel is in the markup**: the picked one is the tabpanel and the rest carry
`hidden`, so a crawler, the prerender and a screen reader's browse mode get all twelve; with scripting off the bar is not
drawn and every panel shows, stacked, under its own name (`.site-tour-n`, hidden otherwise). Nine of the twelve open a
dialog (Explore, or a click on the picture; site-feature.ts grows it from the `[data-fx]` box). Ask Trov, Repo and
Sandboxes (`PlainKey`) have none, so nothing on them looks clickable. Under the picker, one row of six cells, a few
words each.

### The tour, explorable (`featureDialog` in `landing.ts`, `web/src/site-feature.ts`)

Each tour feature opens in a large dialog: name and promise, the screen itself drawn at the
dialog's size (`featureMock` in `web/src/landing-mocks.ts`; the tab has the picture), three or four
statements from Help › Guide
(`TOUR_FACTS` — change them with the Guide; a test pins a phrase of each to `guideView`), and Previous / Next
through all nine (Review first, wrapping), with the position as text and dots.

- **State and paint.** `state.siteFeature` (`{ key, dir, mode }`) like `signInOpen`; the dialog is a root-level
  `data-overlay="feature"`, so `paint()` patches it and never rebuilds the page behind. Only `.site-fx-main`
  (`data-morph-key` = the feature) is replaced on a step. The panel has a FIXED size, so a step never moves or
  resizes the frame, the stage or the footer (measured: identical boxes across every step).
- **Opening and closing** (`fxMode`): `vt` — a View Transition; the card and the panel carry
  `view-transition-name:site-fx` on either side of one repaint (the name is on the card only for that repaint),
  the moving box clips its two faces and wears the panel's static shadow, and every rule is scoped to
  `html.site-fx-vt` so the first run's morph keeps its own timings. `css` — no View Transitions, or a hidden
  tab: a keyframe entrance (`data-in="css"`) and exit (`data-closing`, `FX_EXIT_MS`). `none` — reduced motion:
  instant. Closing shrinks into the card of the feature on screen when that card is in view, else it uses the
  keyframe exit. `data-in` never changes while the dialog is open, so no rerender replays the entrance.
- **A step** slides the titles, the mockup and the facts in from the side moved to (`data-dir`); it is CSS
  in every mode. `data-moving` (set and dropped by `site-feature.ts`) is the only place `will-change` is used.
- **Keys and focus.** Esc and the backdrop close; ← / → step; Tab cycles Close → Previous → Next; focus goes
  to Close on open and back to the row's Explore button on close. A row has ONE labelled control (Explore);
  the picture is the same action for a pointer (`cnpy-hit`, `tabindex="-1"`, `aria-hidden`), so there is no
  button inside a button and no duplicate tab stop. The window's scroll is locked while it is open, with the
  scrollbar's width handed back as padding so the page does not shift.
- **Phone:** the app's modal sheet at full height; Previous / Next are 44px, at the bottom edge.
- **The dialog's mockups** (`landing-mocks.ts`) are drawn from the real screens, and that is their contract:
  a mock shows NOTHING the product does not have. The file's header names the renderer each one copies
  (Review's queue and detail — `reviewCard`, `reviewDetail`, `triageSwitch` —, the Library's doc page — `docTrail`, `docsPane`, `docPageView` and its rail —, `feedView`, `boardCard` /
  `tableView`, `timelineView`, the My Work tiles, `handoffsView` / `handoffDetail`, the artifact viewer); ticket and artifact statuses are imported from `shared/`, and
  `test/render.site-feature.test.ts` asserts every other label still stands in the module that renders it —
  so renaming a label in the app fails the test until the mock follows. They are inert (`aria-hidden`, no
  button, link or `data-act`), use theme tokens only (dark shows the dark app), and are never zoomed or
  scaled: real type at the app's sizes. Layout is `.fxm*` in `trov.css`: ONE box (`.site-fx-mock`, the
  stage's size, the same for all nine, so a step never changes the frame); stacked under 860px it is as
  tall as its content; under 640px the secondary panes (`.fxm-wide`) are dropped, not shrunk. Sample data
  is one fictional team across the page (Maya Chen, Leo Park, Sam Ortiz; tickets #205–#230; PR #142;
  ADR-0012; `acme/api`). The proposal in Review (`WAITING`, Deploy process) is still waiting, and is the change the
  Library page's banner points at. When a real screen changes, change its mock and retake its picture with it.

## The public pages, for crawlers (`shared/site-pages.ts`, `web/site-build.ts`, `src/site.ts`)

`/`, `/pricing`, `/terms`, `/privacy`, `/refunds` and the docs (`/docs/setup`, `/docs/connect`, `/docs/concepts`,
`/docs/parallel-sessions`, `/docs/handoffs`, `/docs/team-memory`, `/docs/mcp-tools`, `/docs/self-hosting`, `/docs/faq`, `/docs/changelog`) arrive as real HTML — their words, a unique title and description, a
canonical link, Open Graph and Twitter tags, JSON-LD on `/`, `/pricing` and the docs — before any script runs, and the
script then takes over the SAME markup. Everything else is the app, and is never indexed.

- **One list.** `SITE_PAGES` (`shared/site-pages.ts`) is every public page: path, `kind` (`landing`, `pricing`,
  `legal`, `docs`, `not-found`), title, description, Open Graph image, and its Markdown (`markdown`, below). Everything follows from an entry: the Vite input
  and its prerendered document (`web/site-build.ts` writes every input — there is no `.html` in `web/`), the
  head tags (`siteHead`), the `/sitemap.xml` line, the reserved org slug (`shared/orgs.ts` spreads
  `SITE_PAGE_SEGMENTS`), and the 301s for its other spellings (`_redirects`). **Adding a page** is one entry
  plus its content: a `kind` that renders it (a new legal document is a `legal` entry whose `key` is its key in
  `LEGAL_DOCS`; the legal pages' tab row is `legalTabs`, built from `LEGAL_ORDER`, so it follows), and its 1200 × 630 image in
  `scripts/og/render.mjs`'s own list (an entry without `image` gets no `og:image` and a `summary` card).
  A reserved slug shadows any org already using it: check before adding a page at a new path.
- **The share cards look like the landing's hero** (`scripts/og/template.html`), never the ruled frame of the sections
  under it: centred words on the warm ground, one lifted window running off the foot, and the hero's lines running into
  it, drawn by the site's own `paint` (`landing-lines.ts`). The home card's window is the hero's own picture, pricing's
  holds the plans, a docs page's its address; a legal page has no window, so no lines. Keep a window at least `SIDE_MIN`
  from each edge.
- **Copy is the page's own.** A description is a sentence the page says (the landing's hero lede, a legal
  document's opening line); the pricing one and the JSON-LD offers are built from `PLANS` / `PRICING`, never
  typed (Free $0, Pro $10 per seat / month as a `UnitPriceSpecification`; Enterprise has no price, so no
  Offer; no rating or review, which Trov does not have). `test/site-pages.test.ts` holds each to the render.
- **The site's name and its publisher** (`/` only: `webSiteLd`, `organizationLd`). schema.org `WebSite` says
  the name a search engine should show for the domain (`Trov`, with `trov.dev` as `alternateName` — other
  products share the word) and points at its publisher by `@id`; `Organization` is `LEGAL_ENTITY`, the mark
  (`SITE_LOGO`, a file in `web/public`) and `sameAs` the source repository, so the site and the repository read
  as one thing. Nothing Trov does not have: no address, phone or social account. Off the site, the same
  identity is `server.json` (the MCP registry entry, held to `SITE_ORIGIN` / `MCP_URL` / `TROV_SOURCE_REPO` by
  the same test file) and the listings in `docs/deploying.md` › 11.
- **A title is what a search result shows**: the page's subject in the words people look for, about 60 characters.
  The landing's names what Trov is (docs, tickets, roadmap) rather than its headline, which stays the h1; the pricing one is built from the tables; a docs
  page's is its `# ` title plus `· Trov docs`, and that title comes FROM the entry (`docsTitle`, `docs-content.ts`),
  so change it in `SITE_PAGES` (and its line in `scripts/og/render.mjs`, then re-render the card). A docs page also
  carries a schema.org `BreadcrumbList` (`docsBreadcrumbLd`: Trov › Docs › the page, "Docs" being the first page,
  since `/docs` is only a redirect).
- **Prerendered from the code that boots it** (`web/src/site-prerender.ts`, loaded in Node through Vite's own
  module server at build time). The landing is `render(initialState())` — the app's signed-out paint — and its
  script is `landing-page.ts`, which paints the same markup (`landing-root.ts`, held to `render()` tag for tag
  by `test/site-pages.test.ts`), so its first paint MORPHS it (`data-morph="landing"`); `/pricing`, `/terms` and
  `/privacy` are `siteRoot(…)` of their boot script's own render and patch in place too (`paintRoot`, morph.ts).
  On the prerendered landing nothing is asked: no "Signing you in…" card, no `/auth/me` (the Worker only sends
  that page to a request with no session cookie), and none of the app's bundle (› The app's bundles). Pages are built in the light theme; `THEME_BOOT`, an
  inline script that is each root's first child (and in the app shell's head), paints `<html>` and the root in
  the stored theme before the rest of the page is parsed; the boot's first paint drops it, and main.ts keeps
  `<html>`'s background in step (`syncPageBackground`).
- **`/` is two documents** (`run_worker_first = ["/"]`, `sitePublic` in `src/site.ts`): the prerendered landing
  to a request with no `session` / `onboard` cookie, the app shell (`web/app.html`, served at `/app`) to one
  with, after a refused sign-in (`?denied=`), or with the local `DEV_LOGIN`; both `Vary: Cookie`. The cookie's
  PRESENCE picks a public page; it authorizes nothing (no fourth auth class). The shell is never the home
  page's HTML: no landing words, no canonical, `noindex` in a meta tag and the header — at `/`, `/<org>/`,
  `/platform`, `/billing/done`, `/billing/checkout` and `/app` alike. (Before, all of those served `index.html`,
  byte-identical to `/`, with no canonical anywhere: the likely cause of Search Console's "Duplicate without
  user-selected canonical" on `/`.)
- **One address per page.** Every canonical is absolute and fixed in the file, so a query (`?ref=`, `utm_*`,
  `?contact=1`, `?start=team`) cannot change it. `_redirects` (generated, `assetRedirects`) sends `/index`,
  `/index.html`, `/<page>.html` and `/<page>/` to the page for good (301) — the binding's own html handling would
  answer 307. The Worker 301s `www.` and plain http on the public host to `https://` + the public host for what it
  serves (`canonicalRedirect`); the binding takes relative rules only, so the static files on www / http are the
  zone's to redirect (a Redirect Rule and "Always Use HTTPS" — `docs/deploying.md`). A self-hosted instance behind a
  proxy that ends TLS is told the visitor's scheme by `X-Forwarded-Proto` (read only when self-hosted), else it would
  redirect to itself for ever; localhost and an `http://` `PUBLIC_ORIGIN` are never sent to https.
- **`noindex`** (`X-Robots-Tag`): every GET / HEAD the Worker answers except `/robots.txt`, `/sitemap.xml` and
  the landing — the API, sign-in, OAuth, MCP, the signed links, every app shell, every redirect; a POST is left
  alone (a webhook's bare 401 stays bare). On a host that is not PUBLIC_ORIGIN's (a Preview) the Worker tags
  everything, and `_headers` (`assetHeaders`) tags every static file on a `*.workers.dev` address, plus `/app`
  and `/404` anywhere. Loopback counts as the public host, so `wrangler dev` answers as production does. A
  self-hosted instance with no `PUBLIC_ORIGIN` has no public host of its own: every host counts as it, the
  `www.` / http redirect is off, and robots.txt and the sitemap name the request's origin (`instanceOrigin`,
  `env.md` › This instance), never trov.dev's.
- **First run** (self-hosted only; `src/first-run.ts`, `shared/first-run-core.ts`, SELF_HOSTING.md › First run): with
  no sign-in provider configured, `/` signed out is the Worker's first-run page (the OAuth pages' shell,
  `src/auth/oauth-pages.ts` `shell`, with the instance's foot), `noindex`, in place of the app's sign-in card; with
  `COOKIE_SECRET` missing every page is that page with a 503. The SPA draws the same steps as `firstRunCard`
  (web/src/render.ts) where its signed-out card would offer no working provider.
- **Browser caching** (`_headers`, `ASSET_CACHE` in `shared/site-pages.ts` — the ONLY rules that say
  `Cache-Control`): Vite's `/assets/*` carry a content hash in their names, so they are `public,
  max-age=31536000, immutable`; the Guide's screenshots (`/guide/*.webp`, stable names) are `public, max-age=604800`.
  Everything else the binding serves — the pages, the app shell, `/fonts/`, the text files — keeps the binding's
  default (revalidated by ETag on every use), so a deploy is seen on the next load. The binding gives a path that
  matches several rules ALL their headers and joins a header two rules both set, which is why only one rule may
  name `Cache-Control` for any path (`test/site-pages.test.ts`). A file that must change under the same name never
  goes in `/assets/`.
- **robots.txt** disallows only the API, sign-in and token endpoints and the session-gated bytes
  (`ROBOTS_DISALLOW`). The app's pages are deliberately NOT disallowed: a crawler that may not fetch a URL
  never sees its `noindex` (nor that it is no longer the home page's HTML), and a disallowed URL can still be
  indexed from a link. `/sitemap.xml` is `SITE_PAGES`' indexed pages by canonical URL, with no `lastmod`: only the
  legal pages and the changelog have a date that says when their words changed, and a build date would be a false one
  on the rest.
  **Crawlers by name** (`src/site.ts`): a crawler that matches a group by name obeys ONLY that group and
  ignores `User-agent: *` (RFC 9309), so every named group repeats the `*` group's Disallow lines, then
  `Allow: /` — Disallow first, because Python's `urllib.robotparser` takes the first matching line, not the
  longest. `SEARCH_CRAWLERS` (allowed): OAI-SearchBot + ChatGPT-User, Claude-SearchBot + Claude-User,
  PerplexityBot + Perplexity-User, Googlebot, Bingbot, Applebot, DuckAssistBot — one group per operator, each
  agent named once. `TRAINING_CRAWLERS` (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot) follow
  ONE switch, `AI_TRAINING_CRAWLERS`: `"allow"` (the default — what they had through `*` before) gives them the
  same rules as everyone, `"disallow"` gives them `Disallow: /` and leaves search untouched. Flipping it is a
  one-line change and a deploy. The file's comments point at the docs and `/llms.txt`.
  What can still block a crawler outside the repo (Cloudflare's AI Crawl Control, its managed robots.txt, Bot
  Fight Mode, WAF rules) is `docs/deploying.md` › 10.
- **404.** An address no route answers is the built not-found page (`web/src/not-found.ts`, no script), status
  404, `noindex` — JSON `{ error: "not_found" }` under `/api` or for any other method — decided in
  `src/index.ts` BEFORE the session gate by `isAppRoute` (`src/routes.ts`: every handler of the Hono app by
  method and path; its `use()` middleware wildcards make nothing known). A real cookie route still answers 401
  signed out. One exception, on purpose: a single path segment that is a valid, unreserved slug (`/blog`) is
  an org's page and gets the app shell (with `noindex`) whether or not that org exists — answering 404 there
  would tell a stranger which organizations do.
- **The shared head** (`documentHtml`) links nothing off-site: the icons, and `FONT_PRELOAD` (Geist latin,
  self-hosted — "Fonts" below). The build also writes `/fonts/` (the fonts' stable copies) beside `_redirects`
  and `_headers`.
- Tests: `test/site.test.ts` (the Worker: robots and its named groups, sitemap, `/`, `/docs`, redirects,
  `noindex`, 404 vs 401, reserved slugs), `test/site-pages.test.ts` (the list, the head tags, the JSON-LD —
  the product, the site's name and publisher, the docs' breadcrumbs — `server.json`, the README's first screen, the
  documents, the docs and their Markdown, llms.txt, the FAQPage, `_redirects` / `_headers`), `test/spa-shell.test.ts`, `test/render.fonts.test.ts` (no third party in any document).

## Docs for people and agents (`/docs/<page>`, their Markdown, `/llms.txt`)

The public docs are ten `docs` pages of `SITE_PAGES`: Setup, Connect a client (copy-paste MCP config per
client and an AGENTS.md / CLAUDE.md snippet), Concepts (the authority model), the three guides (Parallel sessions,
Handoffs, Team memory), MCP tools, Self-hosting, FAQ and Changelog. Their tabs are one row from about 1200px and wrap
below that (three rows on a phone): no new control.

- **A self-hosted build** (`TROV_SELF_HOSTED`, `isSelfHosted()` at build time, SELF_HOSTING.md): Setup says to open
  this instance and sign in with its providers, and names no plan, price or Privacy Policy; Setup and Connect add
  Claude Code with `claude mcp add` (the plugin's `.mcp.json` names trov.dev) and say why; Concepts drops billing;
  the MCP reference prints the hints as the instance sends them (`instanceHint`); `llms.txt` calls it an instance
  and lists no Pricing, Terms, Privacy or Refunds, and `llms-full.txt` and the `.md` files leave out the pricing
  page. A trov.dev build is unchanged (`test/render.selfhost-connect.test.ts`).

- **Where.** Under `/docs/<page>`. There is no page at `/docs` and no `docs.html` or `docs/index.html`;
  `src/site.ts` `docsEntry` sends a GET or HEAD of `/docs` or `/docs/` to the first page with a 302. `docs` is a
  reserved org slug.
- **One text per page.** Each page is ONE Markdown string (`web/src/docs-content.ts` `docsMarkdown`):
  `# title`, the lede (= its `description`, word for word), an optional intro, `## ` sections. The build serves
  it at `markdown` (`/docs/<page>.md`, `text/markdown; charset=utf-8`, with an HTTP `Link: <page>; rel=
  "canonical"` so search engines index the page, not its source) and RENDERS the HTML page from it
  (`web/src/docs.ts`: marked, with raw HTML escaped, `## ` → a `.site-legal-sec`, the contents list from the
  `## ` headings, a tool's heading anchored by its own name). The page's `<head>` links it as
  `<link rel="alternate" type="text/markdown">`. Links to the site are absolute in the Markdown and relative on
  the page; the MCP server's own address is text there, not a link (a browser that opens it gets a 401). The docs borrow the legal pages' layout (`.site-legal-*`) and add `.site-docs-*` for code blocks
  (with Copy), tables and subsections; their script (`docs-page.ts`, ~3 KB) only flips the theme, copies,
  makes a code block that scrolls sideways focusable, follows the contents, and switches docs pages IN PLACE: a tab (or Back / Forward) fetches the other page's
  prerendered HTML (prefetched on hover) and swaps in its band and `#site-main`, the title, description,
  canonical and Markdown links, and moves focus to the new title; a failed fetch falls back to a plain
  navigation. It never renders text itself, so the client bundle carries none of the docs' text. The contents
  column (`.site-legal-side`, legal pages too) scrolls with no visible scrollbar.
- **Nothing typed that can drift.** The endpoint is `SITE_ORIGIN`'s, the plugin commands are
  `mcp-connect.ts`'s, prices and limits are `PLANS` / `PRICING`, the changelog is `releases.ts`'s `highlights` and
  `headsUp` only (never `ops` or `patches`, never an `unreleased` entry), and the MCP reference is GENERATED:
  `web/site-build.ts` first loads `src/mcp-catalog.ts` in Node (Vite's SSR loader, `agents/mcp` stubbed — the
  transport adapter is not part of registration), which builds the real server for an admin and a member
  (`catalogTenant`: no org, no database) and lists `tools/list` through the SDK's client; the result is written
  to `shared/mcp-tools.generated.ts` (only when it changed) BEFORE anything reads it. The landing's MCP card (its
  count — "43 tools, plus 1 admin-only" — and its chips) reads the same file, grouped by `MCP_TOOL_GROUPS`
  (`shared/mcp-tools-core.ts`). **A new or changed tool**: `pnpm run build:web` rewrites the file, and a new tool
  needs a line in `MCP_TOOL_GROUPS`; `test/mcp-catalog.test.ts` fails on either until done.
- **Self-hosting** (`/docs/self-hosting`, `selfHosting` in `docs-content.ts`) is the short version of
  `SELF_HOSTING.md` at the repository's root, which is the ONLY source of its facts: what you need, how long it
  takes, the commands, what the operator takes on, upgrading and what differs from the hosted service, with two
  links to the file on GitHub (`SELF_HOSTING_GUIDE`, `site-chrome.ts`) for the full text. It is written, not
  rendered from the file: the guide's first paragraph is longer than a description may be, its links are relative
  to the repository, and most of it (the manual path, the var and secret tables, troubleshooting) is reference the
  page leaves to the file. So `test/site-pages.test.ts` reads `SELF_HOSTING.md` and holds the page to it: every
  line of every code block, every backticked name and the sentences that carry a number or a duty must be in the
  guide. **Change the guide first, then the page.** It names no plan, price or address of the hosted service, so
  a self-hosted build serves the same text (`test/render.selfhost-connect.test.ts`). It makes no statement about
  support, because the guide makes none. It is reached from the docs' tabs, the site navs' Self-host link, the
  footer, the landing's Run it yourself block, the pricing page's line and the Questions. A new docs page is a new Vite input: a running `vite build --watch`
  (`pnpm run dev`) does not pick one up until it is restarted.
- **The guides** (`parallelSessions`, `handoffs`, `teamMemory` in `docs-content.ts`) must be useful to a reader who never
  signs up: each gives what works with plain git and bash first, then what Trov adds, then what it does not do. Every
  command and script on them (`NEW_WORKTREE_SH`, `NEW_HANDOFF_SH`) was run as printed on 2026-12-22 (git 2.43,
  PostgreSQL 16, Vite 6.4, Docker Compose 5.8 config only); run them again when you change one. What they say about
  Claude Code's worktrees, sessions, messages and memory is a sentence and a link to its own page, read that day.
  Concepts keeps a short text on handoffs, links and holds and sends the reader to the guides for the how. What waits
  for a person is said as the gate does it: doc changes and decisions do, a FEED entry does not (`ingestFeedEntry`
  answers `written`, and `query` flags it `live`). On someone's own instance the two that lean on the plugin's skills
  add that it has to be installed from a fork (`ownInstancePlugin`).
- **The FAQ** (`/docs/faq`, `faqEntries` in `docs-content.ts`) is what a careful reader asks before trying Trov, one `## `
  question each, answered in a few sentences that RESTATE another text: the Terms and the Privacy Policy (what an agent can
  do, AI providers, storage, operators, export, deletion, shutting down), `src/tools/outside-text.ts`, `github-app.md`,
  `repo-apps.md` › Detection, `SELF_HOSTING.md`, `TRADEMARKS.md`, `CONTRIBUTING.md`, `PLANS` / `PRICING`. **Change the
  source, then the answer**; `test/site-pages.test.ts` holds the ones that would hurt most to both. It says what Trov does
  not do (no single sign-on, the label filters nothing). Its questions are the page's own FAQPage (`faqQuestions`), and
  none is also the landing's. On someone's own instance the price, demo and shutdown questions go, and the AI and storage
  ones are answered for that instance (`hosted`, `isSelfHosted`).
- **If sign-in fails** (Connect) restates `src/auth/oauth.ts`: the unknown-client page's three fixes, what
  `validateRegistration` refuses (`invalid_client_metadata`), the 503 page, and `get_connection`'s `organization: null`.
- **Client configs** (Connect): Claude Code (plugin, and `claude mcp add --transport http --scope user`), Claude
  Desktop / claude.ai (custom connector), Cursor (`mcpServers.url`), VS Code (`servers` + `"type": "http"`,
  `inputs` for a token), Codex (`[mcp_servers.trov]`, `codex mcp add --url` / `codex mcp login`,
  `bearer_token_env_var`), Windsurf (`serverUrl`), and a generic block. Checked on 2026-10-12: Codex against its
  source (`openai/codex`), VS Code against `microsoft/vscode-docs`, Claude's connectors against Anthropic's help
  centre (search results); Cursor and Windsurf from third-party guides (their docs sites were unreachable).
  Trov's OAuth server takes only https and loopback-http redirects, so the page says an older Cursor (`cursor://`)
  cannot sign in. Recheck these when a client changes its format.
- **A chat, with no repository** (Connect › `CHAT_SECTION`): claude.ai and Claude Desktop get numbered connector
  steps, then one section for any client outside a checkout: what to ask, what differs (the organization is
  the manual connection's, nothing reads `git`, files travel inside the call up to
  `ARTIFACT_INLINE_BINARY_MAX`), and `CHAT_SNIPPET` — `AGENT_SNIPPET` for a claude.ai Project's instructions,
  sharing its orient / live / stage / tickets lines. It restates what `src/mcp.ts`'s descriptions and
  `scopeError`'s hints say about "no checkout"; change them together. In the app, `otherClientsLink`
  (`mcp-connect.ts`) is the one link there: the guided setup's agent step, Settings › MCP access, the Guide.
- **llms.txt** (`web/src/llms.ts`, llmstxt.org): `# Trov`, a one-line `>` summary (`LLMS_SUMMARY`: the landing's headline and list first, then "shared memory" and MCP), a paragraph of context, then
  `## Docs` (Setup, Connect, Concepts, the three guides, MCP tools, Self-hosting, FAQ), `## Pricing`, `## Changelog`, `## Optional` — links
  to the Markdown versions, each with its page's description. **llms-full.txt** is that head plus every Markdown page in full (with its source URL). Both are
  static files written by the build (`text/plain; charset=utf-8` by `_headers`), so the assets binding serves
  them before the Worker, with no session check. `/pricing.md` is `pricingMarkdown` (`pricing.ts`): the same
  tables and questions as the page.
- **The landing's FAQ** is the Questions accordion (`pricingSection`'s `lead`): the product questions
  (`web/src/site-questions.ts`: what Trov is, README / wiki, MCP clients) before the pricing ones (`pricingQuestions`,
  which now also answers what Pro adds — from the two plans' tables — and whether you can run Trov yourself: AGPL,
  Cloudflare Workers + D1 + R2, a link to the Self-hosting page, and what the operator of a copy takes on, in
  SELF_HOSTING.md's words; it makes no claim about support, since that file makes none). The landing's head
  carries that SAME list as schema.org `FAQPage` (`faqPageLd`, passed to `siteHead` by the prerender); `/pricing` shows part of it unmarked,
  since a question is marked up on one page only (`/docs/faq` marks up its own, different ones).
- **The home page's first words** (after the nav) stay the hero: "Everything you and your coding
  agents need, in one place." and its one-sentence lede — what Trov is, who it is for, and how it behaves (a test holds this).
- Tests: `test/site-pages.test.ts` (each page's Markdown shape; every heading, code block and paragraph of the
  Markdown on the page; raw HTML escaped; the reference against the generated list; the changelog without ops or
  patches; llms.txt's format; the FAQPage against the visible accordion), `test/mcp-catalog.test.ts` (the
  generated list against the live registration), `test/site.test.ts` (`/docs` and robots).

## Legal pages, consent and the source (`web/src/legal.ts`, `shared/legal-core.ts`)

The compliance pass of 2026-10-12. **Not legal advice**: the texts were written from the code and the owner's
facts, and a lawyer should review them. Open decisions (governing law, the Anthropic account's data terms, the Stripe
dashboard, retention windows to verify) are listed in the release's `ops` and in `billing.md` › Owner checklist.

- **Three documents, one renderer.** `LEGAL_DOCS` = Terms (`/terms`), Privacy (`/privacy`) and the Refund and
  Cancellation Policy (`/refunds`), each a `legal` page of `SITE_PAGES` with its Open Graph card. `legalView`
  draws the head (`pageHead`), the tab row (`legalTabs`, from `LEGAL_ORDER`: short names "Terms · Privacy · Refunds"), the
  contents rail, an "In short" box and the sections; tables use the docs' `.site-docs-table` frame (a focusable
  region, so a keyboard can scroll it on a phone). The date line reads "Effective and last updated". Every fact
  in them is the code's (the header of `legal.ts` names where each comes from); numbers come from `PLANS` /
  `PRICING`; who runs Trov (`LEGAL_ENTITY` TrovLabs, Inc., `LEGAL_STATE` New Jersey), the address, the age (16)
  and the paths from `shared/legal-core.ts`. Change the code, change the text, bump `updated`.
  `test/render.legal.test.ts` holds the facts most likely to drift (cookies and lifetimes, retention, processors,
  no Vercel / Netlify, no `read:org`, the refund policy's four rules).
- **DRAFT passages, one flag.** The server-side AI build's text (#178 Phase G: Ask Trov, the typed filter, the AI
  pass's notes and suggestions, the widened provider rows) was APPROVED on 2026-10-16, so `AI_LEGAL_DRAFT`
  (`shared/legal-core.ts`) is false and no page shows a marker. Each passage still starts `${DRAFT}`, a visible
  "DRAFT —" only while the flag is true. The same flag HOLDS Org settings › AI ›
  What is sent (`AI_SENDS`, `shared/ai-core.ts`) to the approved lines — summaries and Sift — since the screen
  repeats the Privacy rows' claims; `AI_SENDS_ALL` is the full list. Approving is ONE change (set the flag false,
  bump `updated`), and the policy and the screen ship together (`test/render.legal.test.ts` › approve once, ship
  both).
- **Consent wherever an account can be made** — `consentHtml()`: "By continuing you agree to the Terms of Service
  and Privacy Policy, and confirm you are 16 or older." Under the landing's sign-in / Get started dialog (every
  mode and plan, `.site-signin-note`), on the refused-Google card, on the MCP OAuth sign-in page; onboarding (where
  the account is created) has an unchecked, required checkbox (`agreeHtml`) that Continue waits for. No box is
  ever pre-ticked. `auth-identity-people.md` › Consent at sign-up.
- **Before paying** — the per-seat math, tax at checkout, monthly renewal until cancelled, "cancel any time from
  Billing", the Terms and the refund policy, beside every button that starts a payment (`plans.md` › The pricing
  page). The Pro side of Get started carries one more note than Free (`data-signin-terms`): the one place the
  two sides of the dialog differ in height, on purpose.
- **The footer** (`siteFooter`): Contact · hello@trov.dev · Docs (the first docs page) · FAQ · Pricing · Terms · Privacy · Refunds · Source (AGPL-3.0) ·
  Self-hosting (`/docs/self-hosting`; not on someone's own instance) · Licenses, then `copyrightLine()` — "© <year> TrovLabs, Inc. · New Jersey". On a phone the links are the 44px
  two-column list (bare separators dropped by `font-size:0`); keep every item a link or a button.
- **The source (AGPL-3.0 §13)** is `/source` (`SOURCE_PATH`): a 302 the BUILD writes into `_redirects` from Workers
  Builds' `WORKERS_CI_COMMIT_SHA` (`sourceRedirect`, `env.md`) — the deployed commit's tree on GitHub, or the
  repository when the build knew none; `src/site.ts` answers it the same way should the rule be missing. Every
  surface links that one path, so none needs the commit and no render path asks GitHub anything: the footer,
  Settings › Help (`legalLinksRow`), Help › What's new, the Terms, the OAuth and billing pages the Worker renders
  (`LEGAL_FOOT` in `src/auth/oauth-pages.ts` `shell`), and the MCP server's `instructions` (`mcpInstructions`).
  `source` is a reserved org slug. `/third-party-notices.txt` (`NOTICES_PATH`) is `THIRD-PARTY-NOTICES.txt`,
  generated by `scripts/licenses/notices.mjs`: what the browser bundle and the Worker actually contain (Rollup's
  chunks, esbuild's metafile), with licence texts, the fonts' OFL and Lucide's ISC (several inline icons are
  Lucide's paths). Rerun it after a dependency change.
- **Accessibility basics.** Every page starts with a skip link (`skipLink`, `.site-skip`: out of sight until
  focused) to `#site-main` (the app: `#cnpy-main`), followed WITHOUT writing the hash (`followSkipLink`; the hash is
  the route and the sign-in return-to). Site navs are labelled landmarks; links inside legal and docs text are
  underlined (WCAG 1.4.1); the sign-in dialog traps Tab (`landing-actions.ts`); onboarding's fields have `<label for>`s,
  their help as `aria-describedby` and the colours as a named radiogroup; Guide screenshots carry `GUIDE_ALT`.
  Checked 2026-10-12 with axe-core 4.10 (WCAG 2.0/2.1 A + AA and best practice) in Playwright's Chromium against
  `wrangler dev`: `/`, `/pricing`, `/terms`, `/privacy`, `/refunds`, `/docs/setup`, the 404, the sign-in dialog
  and the phone menu at 390px had no violations; plus a scripted keyboard pass (skip link, the dialog's trap and
  Escape, the FAQ with Enter, the legal tabs, the phone menu, the onboarding checkbox with Space). axe-core is not
  a dependency: the check was run from outside the repository.

## Site analytics (`web/src/site-analytics.ts`)

Visits to trov.dev's public pages, counted in PostHog (US cloud, cookieless). Tests: `test/site-analytics.test.ts`;
`node scripts/e2e/site-analytics.mjs`, the built app in a browser, about 5 minutes (run it after a change here);
`test/render.legal.test.ts` holds the Privacy Policy to it.

- **What is counted.** Four pages, each under a fixed path and never the browser's own address: the landing (`/`),
  `/pricing`, `/demo/` and the sign-up form (`/signup`; the app draws it at `/#onboard`). Each calls `startCounting`;
  `stopCounting` ends it once the sign-up form gives way to the app. No screen of an organization is counted, nor are the
  docs or the legal pages.

  | Event | Properties of its own |
  | --- | --- |
  | `$pageview` | none |
  | `$pageleave` | `$prev_pageview_pathname`, `$prev_pageview_duration` (seconds), `$prev_pageview_max_content_percentage` (0 to 1; the landing and pricing only, since the demo scrolls inside its panes) |
  | `signup_opened` | `mode` (`signin`, `signup`), `plan` (`free`, `team`) |
  | `signup_provider_chosen` | `provider` (`github`, `google`), `mode`, `plan` |
  | `signup_completed` | `provider`: that an account was made, never whose |
  | `demo_screen_viewed` | `screen`, the app's name for it |
  | `demo_signup_clicked` | none |

  Every event also has the page's path, the referrer's origin, the campaign tags (`utm_*`, and `ref` inside
  `$current_url`; a value that is not a short tag, `TAG`, is dropped whole), the user agent, the device type and the window's width.
- **Not in the numbers.** The landing when the app draws it (a stale session cookie, `?denied=`), so the funnel is a
  little low; and a `$pageleave` from `/signup` for someone who finished, so its time on page is that of people who left.
  A page the browser loads ahead (`document.prerendering`) counts when it is opened.
- **The gates** (`allowed`), all of them: a key is set, `https:`, the host is exactly `trov.dev`, not a self-hosted
  instance, no Global Privacy Control, no Do Not Track, not an automated browser. So a self-hosted copy, a preview deploy
  and local development send nothing.
- **No cookie, no storage.** PostHog makes the visitor's id on its servers from the IP address, the user agent, the host
  and a salt it deletes daily. **Cookieless tracking** must be on in the PostHog project (Settings › Web analytics): it is
  off by default, and PostHog then drops every one of these events, though they still show in its Live events.
- **No library.** `posthog-js` is 60 to 120 KB compressed, asks for feature flags and remote settings, and would do no
  more for these events. They are one `fetch` with `keepalive`.
- **The key** is `POSTHOG_KEY`, a constant in the file: public and write-only, so not a Worker secret or var (no row in
  `env.md`). Empty: nothing is sent.
- **Adding an event:** add it to `SiteEvents` with values from a fixed list (never a name, a handle, an address or typed
  text), call `count`, add it to the table above, and say it in the Privacy Policy (`legal.ts`, section 2 › Site visits,
  with `PRIVACY_UPDATED`). **What is sent and that page change in the same PR**; so do the FAQ and `SELF_HOSTING.md` if a
  gate changes. The policy's "1 year" is PostHog's Free plan: change it with the plan.

## Errors an agent can act on (`shared/error-hints.ts`, `src/error-hints.ts`)

Every JSON error the Worker answers, and every MCP tool error, carries a `hint`: what went wrong and what to do
next. Nothing else changes — the `error` code, any `message`, the status and the headers stay exactly as they
were (the SPA and the tests read them).

- **One table** (`shared/error-hints.ts`): `API_ERROR_HINTS` by the HTTP `error` code (the older sentence codes —
  `"admin only"`, `"not found"`, `"invalid payload"` — included, and the AI routes' own refusals `off`, `no_key`,
  `unreadable`, `auto_off`, `mode_unavailable`, so a 403 `off` no longer reads as a missing role), `STATUS_HINTS` by status for any other code,
  `MCP_ERROR_HINTS` by an MCP tool error's `code` (`not_found`, `forbidden`, `conflict`, `bad_request`,
  `too_large`, `gone`, `plan_limit`, `plan_feature`, and the connection's `repo_required`, `not_connected`,
  `ambiguous_org`, `org_unavailable`, `org_not_allowed`), and the two /mcp 401 hints. The MCP reference prints the
  MCP table, so the docs and the server say the same words.
- **Chosen by code and status ALONE** — never by the path, the id, the caller or anything read — so two answers
  that were byte-identical stay identical (an unknown id and another organization's; a missing org and one you
  are not in: invariants 4 and 12), and a hint names no organization, slug or secret (`test/error-hints.test.ts`).
- **HTTP**: `withErrorHint` (`src/error-hints.ts`) is applied in `src/index.ts` to what the Hono app, the artifact
  upload / download token routes and the 404 answer: a JSON object with a string `error`, status ≥ 400, no
  `hint` yet, not a HEAD — the body is re-written with `hint` added, every header kept (but the length). A
  webhook's bare 401 and the unsubscribe POST are NOT passed through it. `/mcp`'s 401 (`mcpUnauthorized`) carries
  its own hint: how to sign in, or (a refused token) what a refusal can mean — the same words for every token.
- **MCP**: every tool error goes through `toolError` in `src/mcp.ts` (`runTool`, the connection's scope refusals,
  the plan's agent-connection refusal, `update_plan` for a non-admin, a lost `claim_handoff`). `get_ticket` and
  `get_sprint` now throw a coded `not_found` (their sentence unchanged). The SDK's own input-validation error
  (`MCP error -32602: Input validation error: …`, before a tool runs) is left as the SDK writes it: it already
  names the argument, and its text is private to the SDK. The MCP server has no rate limit.
- **As this deployment says it** (`instanceHint`): a hint's `https://trov.dev` links name the instance's
  `PUBLIC_ORIGIN`, and on a self-hosted instance (`TROV_SELF_HOSTED`) the `plan_limit` / `plan_feature` hints
  (and the 402 status hint, the same sentence) are swapped for ones that send the person to the instance's
  admin, since there are no plans to buy. The HTTP side passes `selfHosted(env)` to `withErrorHint`; MCP tool
  errors go through `localToolError` in `buildConnectionMcpServer`, which returns the output unread on trov.dev.
  The public MCP reference prints the hints the same way for the build's instance. Same for every answer of a
  deployment, so the code-and-status rule above still holds (`test/selfhost.hints.test.ts`).
- A new error code gets a line in the table if it needs more than its status's hint.

## Sidebar & motion — the `<aside>` outlives rerenders

`rerender()` swaps the app wholesale, which is fatal for a transition: a width, a rotating chevron or an
opening sub-page list can only animate on an element that SURVIVES the state change. So `web/src/morph.ts`
`paint()` patches the `<aside>` in place and swaps only `<main>` (the seam is `.cnpy-shell`). That only works
because **the sidebar's structure is stable** (`web/src/sidebar.ts`): every label, badge, dot, chevron and
sub-page list is ALWAYS emitted, and collapsed / open / active are attributes and classes that `trov.css`
animates (`data-collapsed`, `.cnpy-sub[data-open]`, `.is-active`, `data-n="0"` hides a badge). Emitting a
node conditionally there swaps it out from under its own animation — `test/render.sidebar.test.ts` pins the
element tree across every state. The rail's ground is `--bg-sunken` (Contrast › Where each one goes). `data-keep` marks a script-owned node (the collapsed-rail tooltip) the
patcher leaves alone. A sub-page list the app opened on entry folds again on leaving; one opened by hand
sticks and is what persists (`trov.navOpen`).

**The rail, top to bottom** (2026-12-21, the owner's redesign; only labels and places changed, never a nav key, an
act or a hash, so every link still works): the logo, the org switcher, the search box ("Search or jump"), then
**Home, My Work, Review, Ask Trov, Projects** with no section head (they sit right under the search box, and
"Workspace" over them named nothing the rail does not already say); **Plan**: Tickets, Roadmap; **Knowledge**:
Library, Feed, Artifacts, Prompts; **Operate** (it was Monitor): Repo, Relay, Sandboxes (only where the runner
exists); then, outside the scrolling list, the **Help** row, Collapse and the person chip. Review moved up from the
end of Knowledge (its badge is the number the product exists for), Feed from Monitor to Knowledge, Relay from
Workspace to Operate. The row for Ask Trov was labelled "Trov" and Prompts "Prompt Library" (the screen's own
title is still Prompt Library). **My Work keeps its own row** (the owner, 2026-10-18 and again 2026-12-21). The
**Prompts row carries no count**: a staged prompt is counted where verdicts are given, in Review's badge (› The
badges); its badge and dot are still emitted, at 0.

**Help is ONE row that opens a menu** (`.n-help` in `sidebar.ts`; the menu is `web/src/help-menu.ts`, its
controller `help-menu-actions.ts`), not a section of the rail: Guide, Getting started (Home's list, opened again;
not in a Sample workspace, which has none), Take the tour (› The tour; not in the demo), What's new, Docs (the public docs, a new
tab), Report a bug and Request a feature (the support dialog on Bug and on Feature or feedback), Theme (Light / Dark / System, a `segmented()` on the person's
choice, the act Settings › Appearance uses), Source code (`/source`, a new tab) and a quiet last line with the
version (`LATEST_VERSION`, "Unreleased" on main). It is the org switcher's pattern: a root-level
`data-overlay="help-menu"` on `--bg-overlay` with a click-away backdrop, `.cnpy-menurow` rows, a labelled dialog
(it holds a switch and links, so not a `menu`), ↑ / ↓ and Home / End between rows (the theme switch is one stop
among them), Tab through every control and out, Escape back onto the row. The controller places it from the row's
rect after every paint (`helpMenuPlace`: over the row with the rail expanded and in the phone drawer, beside it
with the rail collapsed, never past the window). The row is lit on Guide and What's new (`navKeyOf` still answers
`guide` / `releases`), `is-open` while the menu is up, and carries `data-support-trigger="bug"` so focus returns
to it when the support dialog closes. `main.ts` `dispatch` closes the menu before any act that is not its own or
`setTheme`, and the phone drawer with it. What's new has no unread mark, so the row has none.

Only the **Library** owns a sub-page list (`NAV_GROUPS`): one row
per live space (its 14px tile and name, from the `GET /spaces` read at boot), then "No spaces yet" with a hollow
row, the **Imports** row (Imports history; its accent badge `.cnpy-sub-badge` counts the imports in progress and
`data-n="0"` hides it) and the action row (`.cnpy-sub-acts`: an admin's "+ New space", and everyone's "Import" with the
space on screen preset) — all ALWAYS emitted and shown by `hidden` / attributes, so the read landing, a run starting or
the viewer's role never restructures the rail; the space rows follow the data, and each is a file-drop target
(`data-drop-space`, "Drop to import" below). Its label goes to Library home, its chevron folds
the group, and a space's home, a doc in it and New page in it light that space (the Library was Docs, with a fixed
Technical / Product pair, until 2026-10; a stored `docs` key is read as `library`; docs-library.md › The screens);
Roadmap, Tickets, Review and Repo are plain rows (Tickets' switch sits in its screen header; Roadmap's
and Repo's tabs head their page body). **Unplaced has no row** (2026-10-18): it is Review's other view — the
header's To review / Unplaced switch (`triageSwitch` in `render.ts`, a `segmented()` with each side's count) moves
between the two, the header names Review on both, the row is lit for both (they are ONE screen, `review` — the view is
`state.reviewView`, `#review` / `#review/unplaced`), and Review's badge is the two queues together (`triageCounts`), so
nothing waiting is hidden. A stored
`trov.navOpen` key for a retired group is ignored on load. Below 900px the rail renders collapsed (`state.narrow`)
without touching the saved preference. Search is the box at the top of the rail (⌘K / Ctrl+K), not a nav row.

**The app header holds only the screen's own controls** (2026-12-21): the title and crumb on the left; on the
right the screen's primary action and its view switch, nothing that is the same on every screen. **Report a bug
and the theme toggle left it for the Help menu** (they were two icon buttons at its far right from #249 back; the
theme is also in Settings › Appearance and in quick search, "Theme › Light / Dark / System"). **Contact support
is a tile of personal Settings** (`helpSection`, `.cnpy-set-help`: a slim tile on a row of its own after Email
notifications, before Session in DOM order so Sign out stays last when it folds). The Help row and that tile's
button carry `data-support-trigger`, so focus returns to them when the dialog closes (`support.md`). The rail's
short-window steps are unchanged.

**Widths.** The rail is **228px** expanded and 64px collapsed (`.cnpy-aside` in `trov.css`; the phone drawer has
its own, `min(292px, 100vw - 48px)`, opened by the header's `.cnpy-menubtn`: a 44×44 touch target whose negative
margins keep the header laid out as around the old 40px button). 228 was measured, not chosen by eye (2026-10-08, was 244): the row that
ran out first was `Prompt Library` with its count, which truncated under 223px with a one-digit count and under
227px with a two-digit one, so 228 kept every label, badge, the search box's shortcut hint and the account chip
whole. Since 2026-12-21 that row is `Prompts` with no count, and the tightest line is the search box ("Search or
jump" beside `Ctrl K`), which still fits at 228. Nothing else stores the number: `<main>` is the flex remainder, the collapsed tooltip and the org menu are
placed from the rail's left edge, and the quick-search dropdown is anchored to the search box. Before narrowing
it again, re-measure.

**The org switcher fills the rail's row** whatever the organization is called (`.cnpy-orgsw-b` `width:100%`;
the owner ruled out sizing it to the name) and its name truncates. **The menu it opens is narrow**: `.cnpy-orgmenu`
is 248px, anchored to the rail's left edge; at phone width it spans the screen.

**A pick-one with no room for a switch is `dropdown()`** (`web/src/dropdown.ts`), never a native `<select>`:
the trigger where the control sits, its menu a root-level overlay (`dropdownMenu`, the same props) that opens
and closes with an animation — Org settings' role and Notifications pickers.

**Every pick-one switch is `segmented()`** (`web/src/segmented.ts`) — the Feed view, the queue's
Board/Table and All/Open/Closed, Repo ranges and environments, an artifact's status, Review's To review / Unplaced
switch in its header and its filter (both with counts) and its diff mode, form segments. Never
hand-roll a segment group. It picks a VALUE or a view; moving between a page's own SECTIONS is the **underline
tab bar** instead (`tabBar()`, `web/src/tabs.ts` — Org settings' and Platform's tabs, patched in place so a switch replaces
only the panel (`web/src/morph.ts` `data-morph` / `data-morph-key`); the Roadmap's Narrative / Timeline, `roadmapTabBar` in `render.ts`, the Timeline
tab carrying the red overdue dot, in the same page frame on both tabs — `asideColumns`' optional `tabs` heads
the Narrative's two columns with it — and New sprint staying in the header; the Repo dashboard's Overview / Code /
CI & Deploys / Usage / Team & Planning, `repoTabBar`, in every state of the dashboard — plus Summary, second, with the
AI mark after its label, only while the live read carries what Trov wrote (`repoSummaryShown`; a tab that comes
and goes with its DATA, unlike the sidebar, whose nodes never do — `repo-dashboard.md` › Written by Trov), its switch `setRepoTab`
flashing the new tab's content in place of the entrance): text tabs at the top of the page BODY on a full-width hairline that is the line
between the tabs and the content, the picked tab marked by a 2px accent underline on that line, 40px tabs (a
badge never makes one taller), a row that does not fit scrolling inside the bar — before that, a long tab may carry a
`short` label (`TabItem.short`: both are drawn, `.cnpy-tab-short` shows in place of the full one at ≤600px, and the
tab's `aria-label` stays the full label), so a phone-width row fits instead of hiding its last tabs (the Repo bar's
CI / Planning with a 12px gap there, #45: five tabs in a 320px screen; with Summary it still scrolls), `role="tablist"` / `"tab"` +
`aria-selected` with a roving tabindex and `tabPanelAttrs` on the panel, ←/→ and Home/End (`onTabBarKey`, which
activates the tab it lands on). Its underline slides by the same FLIP, `syncTabBars` beside `syncSegments`
(keyed by the bar's `id`, no slide for a bar new to the screen, none under reduced motion), and a screen whose
tabs are in its route leaves them out of `markEnter`'s key so a switch never replays the entrance. Its picked fill is ONE indicator that slides between options: `rerender()` swaps
`<main>`, so `syncSegments` (run after every paint, and without a slide on resize / font load) remembers each
switch's indicator box by its stable `id` and plays the slide old → new (FLIP); a switch new to the screen
does not slide in. Sizes `md` (header) / `sm` / `xs`, plus `cnpy-seg--bar` (a 34px toolbar row) and
`cnpy-seg--wrap`. Keyboard: a switch is ONE Tab stop, on the picked option (roving tabindex — picked 0, the rest
-1; nothing picked or the picked one locked → the first open option). It is a `role="group"` of `aria-pressed`
toggle buttons, so ←/→ move focus (skipping locked options, wrapping) and Home/End jump, without picking —
Enter / Space picks (`onSegmentedKey`, wired once on the document in `main.ts`; an option's act may save, so an
arrow press is never a choice). Each option carries `data-field="seg:<id>:<value>"`, so the repaint a pick
causes puts focus back on that option (rerender's focus restore, as for a tab bar). Two-state colored toggles (an artifact's visibility) and chip pickers are other idioms.

Screen entrances are `[data-enter]` (set by `markEnter()` in `main.ts` only when the ROUTE changed — never
on a keystroke, and never because a read landed: see Loading skeletons below). `--enter-t` is a NEGATIVE animation-delay, so a rerender
mid-entrance joins the animation where the old DOM left off. Hooks: `.cnpy-rise` + `--i`, `.cnpy-stagger`
(lists), `.repo-bar` / `.repo-fill` / `.repo-spark`, `data-count` (count-up). In-place changes use the
one-shot `pendingFlash`. All of it is off under `prefers-reduced-motion`.

### The badges — one read at boot (`GET /badges`, `src/tools/badges.ts`)

The sidebar's counts (Review — every verdict that waits: doc changes, drafted decisions, prompts staged for publishing,
the artifacts the viewer may ratify, and Unplaced —, Tickets, Relay, Prompts, and the admin's unmatched logins on the
switcher) come from ONE `GET /api/o/<slug>/badges`: ten `COUNT(*)`s in one D1 batch, each its list's own
WHERE clause, and `test/badges.routes.test.ts` holds every count to the length of the list it stands for. `prompts`
and `artifacts` are `GET /proposals/requests`' two lists (`src/tools/review-requests.ts`): a staged prompt is the same
for every member (anyone may publish); an artifact is counted only for a person who can read it, so nobody sees a
count they cannot clear (`render.ts` `triageCounts` adds both to Review; `requestCounts` picks the newest known). The
Prompts row's own count is agent A's to drop (the sidebar); the `prompts` key stays because Review counts it.
`enterOrg` no longer reads the lists only to count them (a proposal alone carried both bodies); a screen
that shows a list loads it (the Feed's "Waiting on review" box loads Review's two reads, a prompt's tag
picker the library). A list that lands writes its count into `state.badges` (`listed()` in `main.ts`), so a
reload of that list never flashes 0, and a badges answer that lands AFTER a list never overwrites it.
`badgeCount` in `render.ts` is the one place that picks: the list's own count once it is `ok`, else
`state.badges`. Nor does the boot read `GET /api/orgs`: `/auth/me` already has my orgs, my role in each and
the invites count; the full list is read where it is shown (the switcher's menu, the picker, Settings, a
connection's scope dialog).

## The tour — four stops in the Sample workspace (`web/src/tour.ts`, `tour-actions.ts`, `tour-lazy.ts`)

One story, from an agent's work to a person's decision: **Home** (what needs you), **Feed** (what an agent
recorded), **Review** (a decision an agent drafted, ratified by the person with Review's own button), **Library**
(settled knowledge), then an end card, "Now do this with your own project". It runs in the person's OWN Sample
workspace (`organizations.md` 1e) because a new organization is empty.

- **It never starts by itself.** Only `data-act="tourStart"` starts it: the Help menu's row, the quick search (tour,
  walkthrough, onboarding), and any button another screen draws. The act works from the picker, a real organization
  or the sample. Elsewhere it opens the sample, made first when there is none by the picker's own path
  (`openSample` in `org-picker-actions.ts`, `POST /api/orgs/sample`), and the start travels as a note
  (`trov.tour` in sessionStorage, one minute) that `enterOrgNow` reads ONCE (`tourArrive`). A failed creation shows
  the picker's error, or a toast in the app. An archived sample says so.
- **It writes nothing.** Next, Back and closing are local; a reload, sign-out or another organization ends it. The
  ratify is Review's ordinary cookie route. The controller reads the verdict from what Review holds
  (`draftAdrs`, `reviewLeaving`; `readDecision`), and a write that failed takes it back. A decision already settled
  (a replay) gets "Where you decide" and is not asked for.
- **Decisions have no page of their own**, so stop 4 does not claim one: it says agents read the Library's pages and
  settled decisions, and "Find the one you ratified" opens Search narrowed to decisions (widened again when Search
  is left). Search counts as stop 4.
- **No scrim.** A root `data-overlay="tour"` holds a ring (pointer-events none, `data-keep`, so a paint does not
  restart it) and the card, at `--z-tour`. The page under it stays usable, which stop 3 needs.
- **Placement.** `place()` looks the anchor up again after EVERY paint, on scroll, resize and a transition's end, and
  on each frame for 900ms after a stop opens; an element is never held. Rects come from `zoom.ts`. `placeTour` (pure)
  takes the first side with room for the whole card, else the corner that covers least. With no visible anchor the
  stylesheet docks the card at the bottom. At <=640px it is always the bottom card, lifted over an anchor it would
  cover. The selectors are `tourAnchors`; a test holds them to the screens' own markup, so renaming one of those
  classes fails there.
- **Going elsewhere.** Another stop's screen, opened by hand, IS that stop. Any other screen keeps the card as "The tour is
  waiting" with one button back.
- **Focus and Escape.** `role="dialog"`, not modal, labelled by its title. Its main button takes focus when a stop opens (and
  when the ratified decision takes its button away), after any modal over it has closed. On the way out focus goes to
  Help, else the phone's menu button, else the page. Escape is the LAST entry of `ESCAPE_LAYERS`.
- **The end card** goes to the organization the tour was started from, else the first real one: its guided setup's agent
  step (`#welcome/agent`) when Home's Getting started read said no agent is connected, else its Home. With no
  real organization it opens the create dialog (`orgsCreateOpen`). "Stay in the sample" ends it.
- **The demo** has no Sample workspace: the row and the search entry are not drawn (`IN_DEMO`) and the act is refused
  (`LEAVING` in `demo.ts`).

Tests: `test/render.tour.test.ts`.

## A row leaving a list — the one exit pattern (Review's queue)

When a person acts on a row and the row should go (a verdict in Review; Add tag / Dismiss on a tag's To
review tab — `reviewItem` in `tags.ts`, `TagsUi.reviewLeaving`, the same `.cnpy-rv-row`, slower by the owner's call — `.cnpy-tagreview-row`, `TAG_REVIEW_EXIT_MS` .7s, and the card slides aside as it closes; the
next screen that removes a row reuses this, it does not invent another — everything Trov drew uses the AI kit's one exit, see The AI kit), the row **confirms, collapses, and the rows
under it move up as the same elements**. Four parts, each in one place:

1. **A keyed list** (`web/src/morph.ts`). The screen is `data-morph`ed, the list's container carries
   **`data-morph-list`** and every child a **`data-morph-key`**. `morph()` then pairs that container's
   children by key, not by index: a child still in the list is patched (never moved unless the order
   really changed, since a moved element drops its running transition), a new one is inserted where
   it belongs, a gone one is removed. Without it a row removed from the middle turns every row after
   it into its neighbour and nothing can animate. Children are joined with no whitespace between
   them; a row's own structure is the same in every state (the selection bar and the verdict label
   are always emitted, shown by `aria-current` / `data-verdict`).
2. **State, not DOM, says a row is leaving.** `state.reviewLeaving[id] = { verdict, gone }`. While
   `gone` is false the view still renders the row, with `data-verdict` and `inert`; the selection
   and every count already leave it out (`reviewView`'s `waiting`, `triageCounts`). After
   `REVIEW_EXIT_MS` the entry flips to `gone` and the row is no longer rendered. The entry only
   HIDES rows of the reads, so it is never a second source of truth: the refetch replaces the reads
   and the entry is dropped (`settleReview`, `pruneReviewLeaving` in `main.ts`).
3. **CSS does the motion** (`trov.css` `.cnpy-rv-row`). The row is a one-track grid around its card:
   `grid-template-rows:1fr` to `0fr` collapses it with no measuring, the inner box clips
   (`min-height:0`, `overflow:hidden` only while leaving, so a card's hover shadow is never cut).
   The verdict shows for .13s (the card tinted with the verdict's tone, its content dimmed, the word
   over it), then height and opacity go over `--fx-fast` on `--fx-ease`: .31s in all, under the
   350ms budget. The transition sits on the base rule with no delay, so a row that comes back opens
   at once. `--fx-ease` / `--fx-fast` / `--fx-base` / `--fx-slow` are on `:root`, so they are the
   app's clock as well as the site's; use them, never a literal curve.
4. **The write is optimistic and exactly restorable.** The request goes out on the click and the
   next action is never blocked: the selection has already moved to the next row, so several
   verdicts in a row just work (a verdict button that had focus hands it to the next item's,
   `syncReviewDetail`). On failure the entry is deleted, so the row, the counts and the selection
   it had are back, with the usual error toast. The refetch is held until no row is still
   collapsing, so a read landing mid-exit never pulls a row out from under its own animation.

**Unplaced reuses it whole** (`web/src/maintenance.ts`, 2026-10-18). It is Review's other view — ONE screen, `review`,
its view in `state.reviewView` (`"queue"` | `"unplaced"`; `#review` / `#review/unplaced`, the route's `reviewView`; the
old `#unplaced`, `#maintenance` and `#maintenance/unplaced` land on it and are written back as `#review/unplaced`).
**A switch is in place:** the page is `data-morph="review"` in both views and both draw ONE frame (`review.ts`
`reviewFrame`) whose two columns are `data-morph-key` parts keyed by the view (`rv-list:<view>`, `rv-detail:<view>`),
so the header and its To review / Unplaced `segmented()` are patched (the indicator slides, `syncSegments`) and only
the columns are replaced; `pageKey` leaves the view out, so the entrance never replays; the new columns' content takes
the one-shot `pendingFlash` (`main.ts` `showReview` / `REVIEW_VIEW_FLASH` — the list head, the rows and the pane's
content, never the columns, whose hairline stays put; Back / Forward between the two flashes the same), off under
reduced motion. Review reads all three queues on entry (`startScreenLoads`), so a switch has nothing to load. Acts:
`setReviewView` (the switch), `goReview` (the queue: every "Open Review"), `goUnplaced` (quick search, Home), and a
stale `goMaintenance` (Unplaced, or Org settings › Members for `identity` / `people`).
**Its colours are To review's:** the frame, list head (the intro, then 12px to the first card; how many wait is the
header switch's count, as Review's are), cards and selected / hover states are Review's own classes; the reading pane is
Review's page pane on the page's background (`.cnpy-rvp--bg`: `--bg`, its sticky footer too, as a decision's pane is),
the item in a white surface card under a label row ("What the agent sent", as a decision's "Proposed record" card) and
Place it as in another — so light and dark follow the tokens. Its cards are the same `.cnpy-rv-row` /
`.cnpy-titem` in a `data-morph-list` (keys `up:<id>`, the empty layout `up-empty`), placing or discarding gives
the card a `data-verdict` of `placed` (green) or `discarded` (quiet) for `UNPLACED_EXIT_MS` (= `REVIEW_EXIT_MS`),
the state is `state.unplacedLeaving` (main.ts `unplacedVerdict` / `settleUnplaced` / `pruneUnplacedLeaving` — the
same four parts, the person's picks restored with the card on a failure), and `syncReviewDetail` runs for both
views (a new item's pane starts at its top; Place / Discard hand focus to the next item's, Place falling back to
Discard when the next cannot be placed yet). A Trov suggestion accepted on an Unplaced item placed it, so its card
leaves by this exit too (the AI kit's `decided` hook), after the chip's own exit. Discard has no arm step: it is
soft, and its toast carries Undo (`POST /needs-triage/:id/restore`).

Also part of the pattern: the **last** row leaving already has the screen's empty layout under it
(`emptyLayout`, a keyed child of the same list), which rises as the row collapses, so there is no
jump; and **reduced motion** means no movement at all: `main.ts` marks the row `gone` at once and
the CSS has `transition:none`. Away from the screen that shows the list (My Work's review tile
uses the same acts) the row is `gone` at once too. Check it with `getAnimations()` on the row (two
transitions, 180ms each, 130ms delay), by sampling the row's height per frame, and by clicking
several verdicts 90ms apart. Tests: `test/render.review.test.ts` (the keyed list, the verdict
markup, the CSS and its reduced-motion rule, `REVIEW_EXIT_MS` against `--fx-fast`).

**Review, the one place for every verdict** (the wireframe pass, 2026-12-21; research C1 item 2). The queue is grouped
by kind under small sentence-case heads with their counts — Doc changes, Decisions, Prompts, Artifacts
(`REVIEW_SECTIONS`, `reviewSectionHead`) — each kind newest first. A head is a keyed row of the list
(`rvs:<kind>`) and leaves by the same exit as the last card under it (`data-verdict="cleared"`). Prompts staged for
publishing and artifacts waiting to be ratified are rows (`triage-map.ts` `promptReviewItem` / `artifactReviewItem`,
ids `prompt:<slug>@<v>` / `art:<slug>@<v>`) with the same facts as the others (kind, where it goes, who, age); their
pane (`reviewRequestPane`) shows what waits and ONE button, Open prompt / Open artifact (`reviewOpenRequest`), to the
page where the verdict already is — publish and ratify are never duplicated here, and stay cookie routes. A selected
doc change or decision is drawn in the page pane's frame (`.cnpy-rvp.cnpy-rvd`): the title with its flags (Low
confidence, stale base, Trov's risk, Ask's flags), the byline, the diff or record, and the verdict (Reject, Promote or
Ratify, with one sentence) in `.cnpy-rvp-foot`, pinned to the pane's bottom while the diff scrolls — the footer the
group page already had. The All / Imports / Written by agents filter is kept: grouping by kind does not replace it
(imports and agents cut across kinds).

**Review's page** is named once, by the app header (as every screen is: `org-ui.ts` rule 1); the
list pane starts with one line (`REVIEW_INTRO`) and the filter. All / Imports / Written by agents is a
`segmented()` switch (one list, three views of it; not a tab bar, since nothing below changes
section; "Written by agents" is everything not from an import, drafted decisions included) whose options carry how many are waiting (`.cnpy-seg-n` in an option's `trail`; left out
while the queue is still being read). Unified / Side by side / Rendered is a second one; the diff
body under it is keyed by mode (`diff:<mode>`) and the detail body by item (`rvd:<id>`), so a
switch replaces only that part. **Rendered** (`web/src/review-rendered.ts`) is the Docs reader's
rendering, never a second renderer: the proposal's two bodies go through `renderMarkdown` in
`.cnpy-md`; an edit is cut into marked's top-level blocks (`md-blocks.ts`), compared, and each
changed block sits in an `<ins>` / `<del>`; a table is compared row by row and a list item by item;
a new doc is rendered whole, unmarked, under one note. Body text reaches the page only through
`renderMarkdown` (`test/render.review-rendered.test.ts`). Unified and Side by side show source.
Where a block was EDITED rather than replaced, the two renderings are merged word by word
(`web/src/html-words.ts` `mergeInline`): one block (`data-chg="mix"`, an amber rule) or one table row
(`tr.cnpy-rv-row-chg`), with the added words in `<ins class="cnpy-rv-w">` and the dropped ones in
`<del class="cnpy-rv-w">`. Its safety rule is the one to keep if this is ever touched: **a tag is ONE token,
quoted attribute values included** (a wrapper written inside an attribute would close the value with its own
quotes and let the rest be parsed as elements), only text tokens are wrapped, no tag of the old rendering is
kept, and markup the tokenizer cannot account for refuses the merge (the two blocks are then shown whole).
More than 60% of the words changed is two texts, not one edited: also shown whole. A strike is set ONCE, on
the removed box — never again on an inline child, which draws a second line.

**An import's pages are ONE row of the list** (`review.ts` `importGroups` / `groupCard`, keyed `rvg:<import id>`): the
card with its upload tile, "Import from ‹file›", "‹N› pages · into ‹Space› · by ‹Name› · ‹when›", Review one by one /
Hide pages (its own keyed list of page rows, `rvp:<id>`, indented by the `parent_slug` chain inside the group — the
queue lists newest first, so a group's tree order is the queue's reversed), "‹d› of ‹N› reviewed" (the most pages the
group held this session, `state.reviewGroupTotals`), Reject all (a red `confirmModal` in the design's words) and Approve
all ‹N› / Approve ‹k› left. A whole-group verdict is the same exit: every page gets its `reviewLeaving` entry at once,
so the card wears the verdict and collapses; the cookie routes `approve-all` / `reject-all` are called again while
`remaining` > 0 (`main.ts` `reviewGroupVerdict`), and a failure before anything was decided puts the card back. A page
of a group is picked by hand (the default selection is the first item NOT from an import); the detail pane then has the
"Page ‹i› of ‹N› · ‹file›" bar with the arrows (wrapping within the group), and its byline the kind and "from ‹path›".

## The import wizard — steps on one page, a run that is not the screen's (`web/src/import.ts`, `import-actions.ts`)

A flow of steps inside an org screen is ONE `data-morph`ed page whose step is a keyed part (`imp:where`, `imp:files`,
`imp:preview`, `imp:progress`, `imp:done`): the stepper (`importStepper`, an `<ol>` with `aria-current="step"`, done
steps a check; the progress and done cards both sit on the last step) is patched in place and only the step's body is
replaced. The step is STATE, not route (`#import[/<space>]` carries the space only, and is left out of `pageKey`), so a
step never replays the screen's entrance. Work that outlives the screen lives in the controller's module scope, never
in the view: the run (`job` in `import-actions.ts`) keeps going on any screen, and `state.imp.run` is the one thing the
screens read (the progress card, the sidebar's badge via `importsBadge`, Imports history's current file); a tab that
is closed mid-run asks first (`beforeunload`). The files' TEXT is never state: the controller keeps it beside the run,
and the state holds only the manifest (path, size, kind, first heading). Under the preview the wizard is blank
(`previewState` resets `state.imp`). Tests: `test/render.import.test.ts`, `test/import-actions.test.ts`.

**Drop to import** (`web/src/import-drop.ts`) is ONE overlay node on `<body>` (outside the mount, its theme copied from
the app's root), placed over `#cnpy-main` and filled on each `dragover` — a drag never repaints the app. Over a space's
page (its home, a doc, New page) it veils the main column with the breathing dashed edge; over a sidebar space row it
lights the row (`.is-drop`, a class toggled on the living element) and floats a pill beside it, with a lighter veil.
It goes when the `dragover`s stop (no `dragleave` is reliable across children). What a drag may carry is its MIME
type (`DROP_TYPES`, all a drag shows); what a drop takes is the file NAMES (`.md`, `.markdown`, `.zip`), and a refused
one is a toast. Never on the import screen (its Files step has its own drop zone). The motion is off under reduced
motion.

## Personal Settings — a bento whose tiles are as tall as what they hold

`#settings` (`settingsView` in `render.ts`, the Plan / Limits / Organizations tiles in `settings-plan.ts`) is
ONE grid of twelve columns (`.cnpy-set`, a container: its folds follow the page's own width, not the
viewport's). The grid still stretches — every edge lines up — so what keeps a tile from looking stretched is
**which tiles share a row: ones whose content is naturally the same height**. A tall tile never spans rows
beside short ones (the old MCP tile did, and Profile and Account were padded out to it).

| Row | Tiles (columns) |
|---|---|
| 1–2 | Profile (4) · Account: sign-in methods (4) · Session (4) over Appearance (4) |
| 3 | Plan (5) · Limits (7) — both grow with what the plan has to say |
| 4 | Organizations (12): a card per org, as many across as fit |
| 5 | MCP access (12): the steps beside Connected apps |
| 6 | Email notifications (12) |
| 7, 8 | Help (12), then Delete account (12): slim tiles of their own |

- Each tile is placed by NAME (`.cnpy-set-profile`, `-account`, `-session`, `-appear`, `-plan`, `-limits`,
  `-orgs-tile`, `-mcp`, `-email`, `-help`, `-delete`); DOM order is the folded order — Profile, Account, Plan, Limits,
  Organizations, MCP access, Appearance, Email, Help, Delete account, Session. Below 1000px of page: Profile | Account, every other
  tile full width; below 760px one column, **Sign out last**.
- **Delete account** (`web/src/deletion.ts` `accountDeleteTile`): one sentence, the quiet destructive trigger
  (`dangerTrigger`) — or, when a guard rail stands in the way (`organizations.md` §8), its sentences as a list and
  a disabled button `aria-describedby` them. Never blame: it says what to do first.
- **Sign out** is the Session tile's: a labelled button with its icon, at the top right of the page. It is the
  only `signOut` on the screen, and never a quiet link.
- Adding a tile: give it a row partner of the same natural height, or its own row. Measure (`align-self:start`
  on a tile gives its natural height) at ~1440 and ~1100 before choosing; a field in a wide tile takes a
  `max-width` (`.cnpy-set-name`).
- A limit's meter (`.cnpy-meter`) is a 4px bar with no radius, no animation and no transition, described once
  by its `role="meter"`; the page is `data-morph="settings"`, so typing in a field patches it in place.
- Tests: `test/render.connect.test.ts` (the grid, Session, sign-in methods), `test/render.settings-plan.test.ts`.

## A typed confirmation — irreversible deletions (`web/src/confirm.ts`, `web/src/deletion.ts`)

Deleting an account or an organization confirms in THE confirmation modal (`confirmModal`, the same root-level
`data-overlay`, keyboard contract and exit), with four optional props that a plain delete never uses (without
them the markup is byte-for-byte the old dialog): `detail` (what is deleted, what is kept and why, as a list —
the sentences of `shared/deletion-core.ts`), `typed` (a LABELLED field the handle or slug is typed into; it, not
the red button, takes the focus on open, and the button stays `disabled` until it matches, case and outer
spaces aside — Enter in the field confirms only a match, the reducer re-checks, the server re-checks), `error`
(`role="alert"`, the server's sentence) and `wide` (`.cnpy-cmodal-box--wide`, 540px, scrolling inside the window
on a short screen). The field has a visible focus ring (`.cnpy-cm-typed .cnpy-input:focus-visible`), and the
modal's Tab trap includes it (`main.ts`). Where it opens: Settings (the person), Org settings › General (an
owner — a quiet `dangerLink`, Org settings' rule for a destructive act), Platform's organization page and
Admins › Accounts (a superadmin). On its way out (`confirmOut`'s `data-closing`, 140ms) a confirmation takes no
clicks and no keys — `pointer-events:none` on the layer, and main.ts's key handler skips a closing dialog — so the
click that comes straight after Cancel reaches the page; a closer gives focus back to its trigger only when focus
went nowhere. Reduced motion has no exit. Each repaints with a plain `rerender()`: all three host pages are
`data-morph`ed, and the overlay is patched in place, so typing keeps the focus. Tests:
`test/render.deletion.test.ts`.

## Sandboxes — Operate › Sandboxes and Org settings › Sandboxes (`web/src/sandboxes*.ts`)

**Sidebar:** one row, **Sandboxes**, in Operate after Relay (a machine with a prompt; nav key `sandboxes`, lit on
`#sandboxes`). Org settings gains a **Sandboxes** tab after Hosting, open to every member. What each screen shows and
why the live state waits for Refresh is `sandboxes.md` › The screens. Pieces: the lead (`.cnpy-lead`), `orgHead`,
`kindMark` for states (Stopped `off`, Starting `waiting`, Error `bad`, Public `warn`; Running is the normal state: no
mark), `glyph` for a story (done, in progress, failed), `segmented()` for the rules and the size, `dropdown()` for the
repository, `confirmModal` for both deletes. Radii are inline (the corners block scales them); `trov.css` › sandboxes
holds the row's layout and folds it under 860px.

## Projects — the list, a project's home, a chat in a project (`web/src/projects*.ts`)

The screens of Projects (the spec `docs/superpowers/specs/2026-11-05-projects.md`, the contract `shared/projects-core.ts`),
ported from the Claude Design canvas onto the app's own pieces. **Sidebar:** one row, **Projects**, in Workspace after
Trov (a folder; nav key `projects`, lit on `#projects` and `#project/<slug>`; a chat in a project is the Ask screen and
lights Trov). Files: `projects.ts` (pure views and `ProjectsUi`, `AppState.projects`), `projects-actions.ts` (every
`proj…` act, the reads and writes, the file picker and drop zone, the menus' outside click and Escape),
`projects-api.ts` (one function per `PROJECT_ROUTES` entry over api.ts's one sender; a refusal is an `OrgApiError`,
said by `projectErrorText`, a 402 by the plan's one sentence). The fixtures, one per state, are
`shared/projects-fixtures.ts`; the tests `test/render.projects*.test.ts`.

- **The list** (`data-morph="projects"`): the Library home's frame and cards (Recent: three, only with no search and
  All; three across until the list itself is under 520px, then one — `.pj-list` is an inline-size container, so the
  sidebar's share counts; under 860px the table drops Owner and Updated before the Project column truncates), the search bar (`cnpy-sfbar`) filtering the LOADED list on the client, Sort a `dropdown()` inside the bar
  (Recently updated / Name), All · Mine · Shared with me a `segmented()`, the count line, the rows (a hit area each,
  the ⋯ a `cnpy-hitctl` with a `cnpy-dp-menu`), Archived · N opening the archived rows with Restore. Free at the
  `projects` cap: a notice — Upgrade to Pro for the owner, "An owner can upgrade, or archive one" for the rest — and
  New project cannot create.
- **A project's home** (`data-morph="project:<slug>"`, opened at the top of `#cnpy-main` like Artifacts' `goArt`):
  the header (the tile is `spaceTile`: a project's icon and color are the spaces' sets), Share and the ⋯ menu; then
  **Ask's own composer** — the page conversation, made a NEW thread in the project by `askCtl.prepareProject` when
  the project's read lands (its unsent words kept; never while an answer streams) — at the column's full width
  (`.pj-home .ask-co-in { max-width:none }` in trov.css), with "In this project" in the box's tool row (its tooltip
  the foot line's words) instead of a chip above the box and no foot line (the design's); Chats · Artifacts is a
  `tabBar()` (a chat row lights on hover; the note says to open one and share it from its ⋯ menu — the rows have
  no menu of their own, as in the design); the right column is Instructions (edited in place, the counter,
  Save / Cancel) and Knowledge (pins grouped by type under fixed plural labels — Sprints, Tickets, Pull requests,
  Docs, Decisions, Repositories, Artifacts — each drawn from its `RefView` with Ask's marks, the normal state with
  none: a live doc, an org artifact; a hidden pin as "An item you don't have access to", remove on hover, Add, "N of
  200 pinned", Upload files). Wrapped under the column (a narrow window), the right column fills the width. A viewer gets no Edit, Add, remove or
  Share; an archived project shows its read-only line with Restore in the composer's place.
- **Dialogs** are `confirmModal` (root `data-overlay`s, the one keyboard contract): New project / Edit details (the New
  space dialog's fields; only the owner changes who can see it), Add to <project> (opens on candidates — the most
  recently changed items per type, before anything is typed — then the quick search's matches, both from the
  project's own `GET …/candidates`, which offers the drafts the reader may see; through Ask's `quickHitsToRefs`,
  peeked for marks; already-pinned rows ticked and disabled; a private artifact picked into a
  project others can open warns, with Publish to org; the drop zone), Share (who can see it, Add a person and each
  member's role as `dropdown()`s), Delete (the spec's copy). Add to Knowledge and Archive put up a toast with Undo.
- **Sending from the project page**: the composer's Send runs Ask's own send; `run` moves the screen to Ask and sends
  `POST /ask { projectId }` for a new conversation that carries `project` (`AskConvo.project`), and the `thread` event
  keeps it on the thread. Ask's keys and after-paint run on the project page too (`askOnScreen`).
- **Ask in a project** (`convoProject`): the crumb is "Projects › <project> › <thread>" (the first two link); the
  thread list's first group is "In <project>" (the person's own threads in it, then others' shared with them from the
  project's read) and the usual groups follow without them; a thread in a project carries the project's 11px tile; the
  ⋯ menu adds Move to project (the live projects) and Remove from project (`PATCH /ask/threads/:id { project }`); the
  composer shows the project chip and its foot line (`projectFoot`), saying only what is there and without the
  name's possessive: "Answers here read <project>: its instructions and N pinned items" — "its instructions" or "its N
  pinned items" alone, "<project> has no instructions or pinned items yet", or the general words while the project's
  read is not in (N from that read, hidden pins left out). The spec's "Uses <project>'s …" gave way to this (the
  owner's browser check). A header crumb with nothing to name yet (a project that is not there) is left out, "›" and all. The project's read for Ask is taken after a paint (`projCtl.afterPaint`), never on a render.

## A write from a screen — one at a time, and its answer changes only what it started from

- **One write per form.** A form write still in `main.ts` (Submit ticket, New handoff's Send, a prompt's Save and
  Publish, New sprint's Create, Claim on a handoff and My Work's Claim & copy) holds a key in `state.inFlight`
  (`beginWrite` / `endWrite`, released in `.finally` on every exit): a second click while it is out does nothing,
  and its button draws `disabled aria-busy="true"` with an "…ing…" label (`primaryBtn`'s `busy`, or the form's own
  button). The extracted controllers keep their own `{ busy }` / `saving` on the draft (artifacts, Ask, import,
  library, Repo Apps, Hosting).
- **A late answer moves nothing the person left.** A write's answer opens or closes a screen, a dialog or a draft
  ONLY while that is still the one up: a handoff's (`applyHandoff`: the page it was made on, or the one just sent
  from the compose screen), a prompt's (`afterPromptWrite`'s `stay`), the new ticket's (only from `newticket`), an
  artifact's new version or delete (only on that artifact), Repo Apps' and Hosting's drafts and dialogs (compared
  with the object the request started from). A busy flag a write holds is never reset by navigating (a link's
  `linkBusy`, a prompt's or artifact's delete): its own answer clears it.
- **Latest wins.** A read many writes repeat carries a seq and drops an older answer (`loadTickets`, Hosting's setup,
  Org settings' slices). An optimistic change answers out of order: the board's drops refetch once the LAST one
  settles (`boardDropsOut`); the Library view rolls a refusal back only when it is the latest change, to what the
  server last confirmed; a refused docs-tree move reads its own space again (never another's), and each Undo toast
  keeps its own move. Review's agent group stopped part way keeps only the pages that went through.
- **Back from a provider.** A button that leaves for another site with `location.assign` (Hosting's Connect, Org
  settings › Billing) clears its busy on a `pageshow` from the back-forward cache. The payment page leaves with
  `location.replace`, so Back never returns to it.

## Full pages without the sidebar

Three views render outside `.cnpy-shell`, on the picker's frame (`.cnpy-orgs` / `.cnpy-orgs-col`: one calm
column, the window scrolls): the org picker, the Platform page, and the **guided setup** (`#welcome`,
`web/src/welcome.ts` — an in-org SCREEN, so its hash route, overlays and `[data-enter]` entrance work as on
any other). The setup's step indicator is its own small pattern (`welcomeStepper`): an `<ol>` of buttons,
the step on screen `aria-current="step"`, a check only on a step whose done-state was READ (a step whose
read is out keeps its number and says "not known yet"), and at phone width only the current step keeps its
label. It is not a tab bar and not a segmented switch: a step is a page of the flow, and each has its own
route. Its rules declare no radius (every one is inline), and its one moving part — the waiting dot — is
still under `prefers-reduced-motion`. Tests: `test/render.welcome.test.ts`.

## Big screens — page frames that grow (`--frame-*` in `trov.css`)

The team builds on laptops; a 32" monitor is 2560–3072 CSS px wide at the usual scaling (4K at 150% / 125%, 1440p
at 100%), and 3840 at 4K 100%. Every screen is a centred frame with a `max-width`, so on such a window a laptop-sized
frame sat in a third of it. The rule (2026-10-17, measured at 1440×900 → 5120×1440 and 1080p at 67% / 80% zoom):

- **Frame tokens on `:root`**, each `clamp(<laptop width>, <n>vw, <ceiling>)`, so they equal the old fixed width
  up to a ~2100px window (a laptop and a 1080p monitor render exactly as before) and grow after it:
  `--frame-work` (1440 → 2200: the queue's board and table, Handoffs, the Prompt Library, a tag's page — `WORK_SHELL`
  in `ui.ts`), `--frame-dash` (1180 → 1720: My Work, the Repo dashboard, Org settings › Members — only that tab,
  `data-org-wide` on `.cnpy-org`), `--frame-feed` (1200 → 1480: the Feed, `asideColumns`' `opts.frame`) and
  `--frame-reader` (920 → 1240: Review's reading pane, which stays beside its list) and `--frame-home` (1080 → 1600:
  Home's one centred column, `roadmap-my-work.md` › Home).
- **A line keeps its measure** when its column grows: a Feed entry's title, brief and body stop at 720px (the width
  they have in a 1200px frame; `.cnpy-feed-page`).
- **Reading surfaces keep their frame**: a doc (1080), the Roadmap (`asideColumns`, 1200), the Guide, a ticket or
  sprint (`DETAIL_SHELL`), a handoff, Settings and Org settings' other tabs. A FORM keeps its laptop width too
  (`FORM_SHELL`: a new ticket, handoff or doc, the prompt editor) — its fields gain nothing from width.
- **What grows adds, not stretches**: the board's columns stop at `--board-col-max` (480px) and the board keeps to the
  left under its toolbar (the owner, 2026-10-17); the Prompt Library's grid adds a card a row past a 2200px window
  (`auto-fill`, 360px minimum); Repo › Usage's app cards and the Overview's week figures already `auto-fit` (the week
  figures go to ONE row on a panel ≥1200px, so none is left alone on a second row).
- **The header sits at `<main>`'s own edges** (the owner, 2026-10-18, replacing the 2026-10-17 rule that lined it up
  with each page's frame above 1440px): its title on the left and its actions on the right, 24px in, on every screen
  and at every window width, whatever the page's content width. No screen sets a header frame.
- A new screen picks the token for what it is, never a new fixed width; the site pages (landing, pricing, docs,
  legal) keep their 1120px marketing column.

### The big-screen zoom — 4K at 100% (`web/src/zoom.ts`)

Past a ~3000px window the frames above run out of sensible width, so Trov enlarges ITSELF (the owner, 2026-10-17):
CSS `zoom` on `<html>`, 1 up to a 3000px window, growing linearly to **1.3 at 3840** and capped there, and never so
far that less than 900 CSS px of height is left (`zoomFor(width, height)`, `UI_ZOOM`). At or under 3000px nothing
is written at all — the page is pixel-identical at 1440 and 2560 (compared screenshot for screenshot). `zoom` is the
only mechanism that scales a UI authored in px (nearly every size is an inline px; the root font-size changes
nothing). Everything about it lives in `zoom.ts`:

- **Applying it.** `ZOOM_BOOT`, an inline script in every document's `<head>` (`site-prerender.ts`), sets the zoom
  before the body parses, so a prerendered page never paints at 1× first. `zoom-boot.ts`, the FIRST import of every
  page's script (`main.ts`, `landing-page.ts`, `pricing-page.ts`, `legal-page.ts`, `docs-page.ts`), installs the
  `resize` listener before any other module adds one, so every other resize handler reads the new scale. A zoom
  change sets `html[data-zooming]` for one frame, which turns transitions off: a resize never animates a width.
- **Viewport units.** Chromium zooms them too (a `100vh` box is 1.3 × the window under `zoom: 1.3`). Every size
  relative to the window reads `--vw` / `--vh` / `--dvh` (trov.css `:root`: `calc(1vw / var(--vu, 1))`), written
  `calc(100 * var(--vh))`, `calc(100 * var(--vw) - 32px)`, `clamp(20px, 2.6 * var(--vw), 46px)` — the `--frame-*`
  tokens included. `--vu` is MEASURED (a hidden fixed probe 100vh tall against `innerHeight`), not assumed, and is
  unset at 1×. **A raw `vw` / `vh` / `dvh` in `web/src` is a bug** (`test/render.zoom.test.ts` scans for one; an
  `@supports` condition and an `<img sizes>` are not CSS lengths and stay raw).
- **Rect → style.** `getBoundingClientRect()`, a pointer's `clientX` / `clientY` and `innerWidth` / `innerHeight`
  are in SCREEN px; a `left` / `top` / `width` / `height` / `translate` / an element's `scrollTop` written back is in
  CSS px and gets zoomed again. Every such site reads through `rectOf(el)`, `pointOf(e)`, `viewportOf()` and
  `clientOf()` (the root's client box: Chromium reports `documentElement.clientWidth` in screen px in standards
  mode). The factor (`uiScale()`) is measured off the same probe, so if a browser ever reports rects unzoomed the
  helpers become the identity, not wrong. Converted: the dropdown, the `data-mtip` bubble, quick search (anchored
  panel and its height glide), the sync menu, the rail's collapsed tooltips, the board's drag ghost, slot FLIP and
  settle, the ticket comment box's grip, Ask's hover card, inspector edge (tracks the pointer 1:1), layout width
  and composer glide, the docs / guide / legal heading spies and their jumps, the FAQ accordion and the site's
  scroll-lock gutter. `elementFromPoint` takes SCREEN px: pass it the raw `clientX` / `clientY`, never `pointOf`'s.
  A NEW rect → style site goes through these helpers.
- What needs nothing: anything CSS places (centred modals, `confirmModal`, the palette, `position:absolute` menus),
  `offset*` reads (segmented / tab bar indicators), and framed artifacts (an iframe's content is zoomed with the
  page, so the height it reports is already the box's CSS px).
- Checked at 3840×2160 (and 3200×1800, 5120×1440) in Chromium 153: the shell is exactly the window, nothing scrolls
  sideways on any screen or site page, and every overlay above lands on its trigger (offsets = the 1× offsets × 1.3).

## Loading skeletons — the shape of what is coming (`web/src/skeleton.ts`)

A screen that waits on a read never paints a bare "Loading…" line and never paints its empty state early: it
paints a **skeleton** — the content's own containers, paddings and line boxes with muted bars where the text
will be — so nothing moves when the read lands. The rules:

- **ONE helper.** Every skeleton is composed from `web/src/skeleton.ts`: `skBar` / `skBox` (a bar, a block),
  `skLine(width, fontSize, lineHeight)` (reserves the REAL line box, so pass the real text's size), `skLines`,
  `skRow`, `skList`, `skCard`, and the composites `skRows` (a settings list), `skForm`, `skTable`, `skProse`,
  `skDetail` (one item's page). Never hand-roll skeleton markup in a screen module, and never give a bar an
  inline radius or colour — `.cnpy-sk` owns both (its radius has its line in the corners block).
- **`skeleton(key, label, inner, style?)` is the wrapper**: `aria-busy="true"` on the region, the bars inside an
  `aria-hidden` box, and `label` — the loading sentence the screen used to show ("Loading feed…") — kept as an
  `.cnpy-sr` `role="status"` line. `key` names the region and must be UNIQUE on the screen (the Repo dashboard
  numbers its sections per paint).
- **In the real frame.** A skeleton sits inside the screen's actual wrappers and beside its real chrome (the
  queue's toolbar and board columns, Review's header and filter, the Roadmap's and Repo's tab bars, a My Work
  tile's header, an aside box's title row). A view that owns its chrome takes a `loading` prop (`queueView`,
  `reviewView`) rather than being replaced by a stand-in page.
- **One region per read.** Where a screen has several reads (My Work's tiles, the Feed's and Roadmap's aside
  boxes, Repo's sections, Org settings' lists), each region has its own skeleton and fills on its own.
- **Never placeholder content.** While a read is out, draw its skeleton — never made-up sample items that the read
  then swaps out. And a box that holds words the read brings is a FIXED size (clamp the words, the whole text in
  the tooltip), so the skeleton can be that size and the swap moves nothing: Ask's starters (`ask.md` › Nothing on
  the empty screen changes size).
- **Only for "not loaded yet".** Loaded-and-empty is an EMPTY LAYOUT (below), a failed read keeps its error, and a
  refetch keeps the content already on screen (Search keeps its results while a new query is out). A view that
  takes only a slice's `data` cannot tell the two apart — pass it the status (`outboxLoading`, `loading`).
- **Motion** (trov.css `.cnpy-skel`): the bars stay invisible for the first 150 ms (`SKEL_DELAY_MS` — a fast read
  never shows a skeleton), then fade in and pulse. `syncSkeletons(mount, scope)` runs after every paint: it keeps
  each region's clock by `key` and hands it to the fresh DOM as a negative delay (`--skel-t`, as `--enter-t` does
  for the entrance), and when a region's skeleton is gone it gives what stands in its place ONE short opacity fade
  (`.cnpy-settle`, 240 ms) — only if the skeleton had actually been visible. A change of page forgets every clock.
  Content a read brings in somewhere OTHER than where its skeleton stood names that skeleton's key in
  `data-settle-with` (space-separated) and takes the same fade with it: My Work's brief tile, which exists only once
  the dashboard read lands and re-lays the bento, settles with `mw-tickets` (`BRIEF_SETTLE_WITH` in `mywork.ts`).
  All of it is off under `prefers-reduced-motion`.
- **The entrance belongs to the route.** `markEnter` plays the staggered entrance once, when a page opens — over
  the skeleton if the data is still out. A read landing inside it joins it (`--enter-t`); one landing later gets
  the settle fade, never a second entrance.
- Left as text on purpose: the Sync panel's "Checking the last sync…" (a popover's status line), the quick-search
  dropdown's "Searching…" (it has its own pause rule), and the artifact attach dialog's "Loading tickets…".
- Tests: `test/render.skeleton.test.ts`.

## Empty layouts — the screen's own shape, drawn empty (`emptyLayout` in `web/src/skeleton.ts`)

A screen that has LOADED and holds nothing never collapses to one centred line: it keeps its real chrome
(header controls, toolbar, columns, tile grid, tab bar, section headings) and draws its content's shape
empty, so a brand-new organization can see what the screen is for. The rules:

- **Skeleton vs empty layout — which one.** A read that is OUT is a skeleton (`skeleton()`: `aria-busy`,
  `data-skel`). A read that ANSWERED with nothing is an empty layout (`emptyLayout()`: `data-empty`, no
  `aria-busy`). A filter or search that hides everything is neither: it says "nothing matches" (the queue's
  `queueNarrowed`; the Feed's author / tag; the Prompt Library's and Artifacts' "No … match"). A failed read
  keeps its error. Never paint an empty layout before the read lands (see "Only for not loaded yet" above).
- **ONE helper.** `emptyLayout(key, { text, action, shapes })`, with `emptySay` / `emptyShapes` for a screen
  whose sentence and shapes sit in different containers (the board's columns, Review's two panes). Never
  hand-roll a dashed "nothing here" card in a screen module. Org settings' `orgEmpty` and Platform's
  `emptyCard` are thin wrappers over it.
- **One sentence, one action, per region.** `text` says what appears here and how it gets there, in the
  Guide's words where the Guide says it (`guideView` in `render.ts`); the sentences are exported constants
  beside their screen (`QUEUE_EMPTY`, `FEED_EMPTY`, `ROADMAP_EMPTY`, `MW_EMPTY`, `HANDOFFS_EMPTY`,
  `PROMPTS_EMPTY`, `ARTIFACTS_EMPTY`, `REVIEW_EMPTY`, `UNPLACED_EMPTY`, `REPO_EMPTY`, `TIMELINE_EMPTY`).
  It claims only what the read proved: "Tickets show here…", never "your team has no tickets" under an
  Open / Closed switch. `action` is the one act that makes the first item, offered exactly as the screen's
  own button is (New sprint, Submit a ticket, New doc, New artifact, New handoff, New prompt); a screen an
  agent writes (the Feed, My Work › Your sessions) offers `CONNECT_AGENT` (the guided setup's agent step), and the
  sentence says what to tell the agent in plain words, never a skill's name; Review and Unplaced offer
  nothing — empty is their normal state. A region is one read: My Work has four, the Feed three. The one
  exception to "one action" is the Repo dashboard, which keeps Preview with sample data for everyone and
  adds Open Org settings › Repositories for an admin (`actionHtml`).
- **Shapes are the skeleton's builders.** Each screen has ONE shape builder (`tableShapes`,
  `boardCardShapes`, `feedCardShape`, `sprintCardShape`, `timelineShapes`, `handoffRowsShape`,
  `promptCardShape`, `libraryCardShape`, `reviewCardShape`, `unplacedCardShape` (and its page pane's `unplacedDetailShapes`), `skRowsShape`, Hosting's
  `partsListShape` / `partRowsShape` and the dashboard's `hostingShapes`, …) used by its
  loading skeleton AND its empty layout, so the two have the same columns and row heights and cannot drift.
- **Never data (CLAUDE.md invariant 7).** A shape is a box: no name, title, number, date, avatar, control or
  status colour. Inside `.cnpy-empty-shapes` (`aria-hidden`, `pointer-events:none`) trov.css draws `.cnpy-sk`
  hollow (a 1px `--border-strong` outline, no fill) and `.cnpy-surface` as a dashed outline with no fill or
  shadow; nothing animates. A skeleton is a FILLED bar that pulses. That difference — hollow and still vs
  filled and moving, plus a sentence — is how a person tells empty from loading at a glance, in either theme
  and under reduced motion. `test/render.empty.test.ts` walks every screen's shapes and fails on any text,
  control or colour token in them.
- **Radii**: `.cnpy-empty-say` and `.cnpy-empty-act` have their lines in the corners block.
- Left as they were: the My Work library strip's three cells (two real lines each), the Roadmap's "No sprint
  in progress.", Search's "No results for that query." (a query's answer), the Timeline's "No sprint has a
  due date yet" card, and a board column with nothing in it while other columns hold tickets ("Nothing here",
  the drop target).

### The state preview — `?preview=empty` / `?preview=loading` (`web/src/preview.ts`)

An owner of a busy organization never meets either state, so any app address takes a query flag:
`/<org>/?preview=empty#tickets`, `/<org>/?preview=loading#feed`, and the same on `/platform/`. Every screen
then paints its empty layout or its loading skeleton, whatever the organization holds.

- **A projection at render time.** `shownState(s)` (`render.ts`) maps the real state through `previewState`
  — every `{ status, data }` slice becomes "still out" or "answered with nothing", found by its shape in
  `initialState()` — and `render()` paints that. The real state is never written, the reads keep running
  underneath, and closing the banner paints the real screen at once. Anything main.ts renders directly must
  go through `shownState` too (`docReaderHtml` does). A NEW slice is covered automatically if it is a
  `{ status, data }` on `AppState`, `OrgUi`, `PlatState` or `ArtUi.list`; one whose empty value is not its
  initial value (a DTO that is `null` until read, like `mywork` or `feedStats`) needs a line in `previewState`.
- **Who is looking stays real**: the person, their organizations and role, the org's name, plan and
  settings — a new organization has those too, and they decide which actions show. In `empty` the org has
  one member (the viewer) and no repository; a page that opens ONE existing thing (a ticket, a sprint, a
  handoff, a prompt, an artifact) keeps the real item, because nothing can be opened in an empty
  organization. In `loading` those pages show their skeleton too.
- **It never sends a write.** `applyPreview` (`main.ts`, the only place the flag is set) calls api.ts
  `setWriteBlock`: while it is on, `call` — the one sender — throws `PreviewBlocked` for every request that
  is not a GET or HEAD before `fetch` runs, and a toast says "This is a preview: nothing is changed."
- **It cannot be mistaken for data.** `.cnpy-preview` (the amber banner at the app's lower right, a
  root-level sibling of the toast, never in the header) stays up on every screen: which state, "nothing is
  changed, and what you see is not your data", a switch to the other state, and Close (which removes the
  flag from the address bar). The flag is kept in the address bar across navigation (`withPreview` in
  `enterOrg` / `enterPlatform`) and is dropped by a page load to another organization.
- The Repo dashboard's own "Preview with sample data" still works under it.
- Tests: `test/render.empty.test.ts` (no string of the organization's data on any screen in either mode,
  the state object untouched, writes refused before `fetch`).

## The site on a phone

The signed-out site (`landing.ts`, `pricing.ts`, `legal.ts`, the sign-in and Contact dialogs) has ONE block
in `trov.css`, "the site on a phone", just before the corners block (so it is after every rule it overrides).
**Nothing in it applies at 961px and up**: every rule is behind `max-width:900px` (the nav's menu, the legal
contents), `max-width:640px` (the phone layout), `max-width:480px` or `(hover:none)`. The only rules outside a
query hide what a wide screen never shows, or style the menu, which `min-width:901px` hides. A new phone rule
goes in that block; a template gets a class hook, never a second copy of its markup.
`test/render.site-mobile.test.ts` fails on an unguarded rule.

- **The menu.** Under 900px the bar is one row: mark, name, the accent button, Menu. GitHub, the theme toggle
  and Sign in carry `site-nav-x` and leave it (the section links and Self-host are in a `site-hide-sm` group); the menu button is ALWAYS emitted (a stable nav) and shown by
  CSS. The menu is `menuSheet` in `landing.ts` (the five sections, then Self-host as a link in the
  same row style, the theme, GitHub and the two ways in): a root-level `data-overlay="sitemenu"` drawn from
  `state.siteMenu`, so opening it, toggling the theme in it and closing it patch the page (`data-morph`) and
  no reveal replays. `web/src/site-menu.ts` owns the scroll lock, focus (first link on open, the button on
  close), Esc, the Tab trap and the exit (`data-closing`, `MENU_EXIT_MS` = `--fx-fast`). A section link closes
  it first, unlocking the scroll at once, then scrolls ONCE; a band's top rule lands on the bar's lower
  edge. A tablet gets a card under the
  button, a phone the sheet below.
- **The sheet pattern.** The app's rule already turns every modal into a sheet under 640px (a full-screen
  wrapper whose child is `[role="dialog"][aria-modal="true"]`: bottom edge, full width, the safe area as a
  transparent bottom border, `100dvh`). The site adds: controls of 44px and up, a slide up on the site's clock
  (`site-sheet-up`, `--fx-slow`), and `--site-kb`, the height the on-screen keyboard covers
  (`web/src/site-viewport.ts`, from `visualViewport`), which lifts the sign-in and Contact sheets and comes off
  their `max-height`. Contact keeps Cancel / Send in a sticky row, with `scroll-padding-bottom` so a focused
  field stops above it. The tour's dialog is the full height; its panel AND its scroller are
  `touch-action:pan-y`, and a sideways swipe steps it (`swipeStep` in `site-feature-core.ts`), touch and pen
  only. A touch's action is settled between the element and its nearest scroll container, so `pan-y` on the
  panel alone does nothing.
- **The mockup rule.** A mockup on a phone is never a shrunken desktop window. It shows the screen's most
  telling pane in one column (`.fxm-wide` is dropped under 640px), a picture of the app has a version laid out for a
  phone, and **no text in it renders under 11px**. Since the type scale (2026-12-21) a mockup's words are
  authored at 11px or more like the app's; the only smaller inline sizes left are its avatars' initials (7.5px,
  8px, 10px), and one rule in the block keys on those (`[style*="font-size:8px"]`, the corners block's idiom)
  inside every mockup scope and raises them with their avatars. A new size under 11px needs its key there, and
  the test names the size that is missing.
- **Touch.** Hover lifts are off under `(hover:none)` and a press answers instead. A hover-only `title` is
  never the only label: in the menu the theme and GitHub rows are labelled.
- **Checking it.** Phone widths are measured in a real phone-sized viewport (Playwright with `isMobile`, or an
  iframe), at 360, 390 and 430, light and dark, with screenshots that are looked at. The wide layout is proved
  by rects and computed styles at 1440, 1100 and 961, not by eye.

## Status marks — a state is a shape and a word, never a pill (`web/src/marks.ts`)

Trov used to paint every state as a small bordered, tinted, letter-spaced UPPERCASE pill (`LIVE`, `STAGED`,
`IN PROGRESS`, `ADMIN`…): about 160 of them from 34 hand-copied helpers, the same word in different colours from
screen to screen. A pill on every row is noise, its border reads as a control, and the recipe is the stock
look of generated UI (the 2026-10 tag audit; the research behind it: Carbon's status-indicator pattern,
Polaris Badge, the 2026 Atlassian lozenge, Linear). There is no `statusBadge` any more. **A state goes through
`marks.ts`**, with the lightest treatment that does the job:

1. **Nothing for the normal state**, and nothing where the screen already says it. A live search hit has no
   mark (`AUTHORITY_MARK.live` is null); Review has no state tag, since everything in it is waiting and its
   Promote / Ratify / Reject buttons say so; a published prompt's card has none; a doc's proposal notice is
   its sentence and a ring, not a tag.
2. **A glyph whose SHAPE carries the meaning** (`glyph`): a ring that fills as work moves along — `todo`
   (dashed), `half`, `most`, `done` (a check), `declined` (a cross) — and `warn` (a triangle) for late.
   Ticket statuses (`ticketStatusIcon`, tones in `TICKET_STATUS_TONE`), sprint states (`stateTag` in
   `timeline.ts`) and a PR's state on the Repo screen read the SAME glyphs, so a shape means one thing
   everywhere. Priority (and a sprint's urgency) is `priorityIcon`: three signal bars, monochrome (design
   call #5). Beside the word (`ticketStatusMark`, `priorityMark`, `glyphMark`) the glyph is `aria-hidden`;
   alone it is `role="img"` with an `aria-label`.
3. **A small shape and a sentence-case word** (`stateMark`) for a state worth flagging: each meaning has its
   own shape (dot = fine, ring = waiting, triangle = warning, diamond = failing, square = stopped, check =
   settled by a person) so it reads without colour; the hue is on the shape and the word stays in `--fg-70`
   for contrast. Workflow tables: `HANDOFF_MARK`, `ARTIFACT_MARK`, `AUTHORITY_MARK`, `LOW_CONFIDENCE`, and the import's
   `IMPORT_MARK` (a run: In progress = the half ring, Done = the check, Done with skipped files = the triangle, Failed =
   the red diamond, Stopped / Cancelled = the faded cross; `importRunMark`) and `IMPORT_FLAG` (a title that exists, in
   the Preview: New version = the triangle, Skipped = the faded cross, Renamed = a ring; `importFlagMark`). The
   screens whose states are not a workflow (settings, connections, billing, the Repo verdicts, the platform
   pages) say what a state MEANS instead — `kindMark(word, kind)` over `STATE_KIND` (good / waiting / warn /
   bad / stopped / done / off) — so "Error" or "Suspended" looks the same on every page and no page picks
   its own colour. An Ask conversation shared — with the org or with people by name — is `sharedMark` (a two-people
   glyph, muted, and "Shared"; alone in a thread row, `role="img"` named "Shared"; its `data-mtip` who it is
   shared with) — private, the normal state, has none (`ask.md` › Sharing a conversation). "Can continue" on a
   Shared with you row is a fact, so plain text.
4. **One soft label** — a fill, no border, sentence case, 12px / 500 — only where the state is the page's
   headline ("Recommended" on the MCP consent page).

A **fact is plain text**, never a chip: a role (`roleWord` in `org-ui.ts`), "(you)" after your own name
(`YOU`), Admin on a person card, a plan's name, Primary, Private, a support report's kind, a category, a
relation, an area, a kind (`metaWord` in `tickets.ts`), a prompt card's tags. **Controls keep their
hairline**: a link chip (a PR / commit / issue reference), a filter chip, a removable tag, the visibility
switch. Never `text-transform:uppercase` on a state, never a `●` character (every shape is an SVG element
with no border-radius, so the corners block leaves it alone), never a coloured left edge on a card.

### Tags — a square and a word, or the word alone (`marks.ts` `tagMark` / `tagWords`)

A tag is a FACT about an item, not a state, and `marks.ts` is the one place it is drawn ("option C"):

- **In a LIST** an item's tags are plain muted words joined by " · ", at most three and then "and N more"
  (`tagWords`; `shared/tags-core.ts` `tagLineParts`) — no colour, no shape, so a row never grows because of its
  tags. The Feed's cards and a tag page's items use it.
- **On an item's OWN page, in a tag picker and in Org settings** a tag is a small coloured SQUARE and the word
  (`tagMark`, `tagSquare`): 8px, square corners, the tag's colour from the person palette's variables
  (`var(--p-<key>)`, `TAG_COLORS`). The square is deliberate: circles, rings and triangles mean a state.
- Never a pill, never uppercase, no box round a tag; the tags block of `trov.css` declares no radius
  (`test/render.tags.test.ts`). A tag's word is a `tagOpen` button to its page unless `link: false`.

**Screens** (`web/src/tags.ts` views, `web/src/tags-actions.ts` controller — every act starts with `tag`;
`state.tags` is the org's list, read at boot and after every write, because the Feed's filter, Unplaced's
picker, a doc's Tags row and the tab all draw from it):
- **Org settings › Tags** (`#org/tags`, every member; `tagsTab`): a header card of cells — Tags ("12 of 30 tags"
  with a meter), for admins Suggested by agents ("2 waiting") and Jev (the switch, a checks meter, and "What is
  sent": a small popover with the one sentence on what is sent, to whom and the way back; a click outside or
  Escape closes it) —
  then the list — its head row (52px, the column names, and for an admin New tag in the actions column at the
  top right; disabled at the plan's cap, saying why; under 860px the head keeps only New tag) — and the
  retired tags behind a disclosure (Restore). **New tag** opens a modal (`tagAddModal`, built on `confirmModal`:
  Enter adds, Escape closes, Tab stays inside): name, what it is for, the colour (a `segmented()` of squares, the
  first colour no live tag uses), and — when Jev may look — "Find the items that fit it now", ON by default (the
  button says "Add and find items"); off, the tag is added to nothing ("Add tag"). A bad name is said in the modal. The list is ONE line per tag, every row the same height, on
  ONE column template the list sets (`--tagcols`) so the head and every row line up: square and name ("Starter"
  beside a starter), what it is for, Items (the total; its tooltip says by type), for admins "Added by Sift" (below)
  and the actions — Find items as quiet text (it repeats on every row) and a ⋯ menu (`rowMenu`: Rename, and for a
  non-starter Merge into… and Retire; Escape or a click outside closes it). Nothing ever adds a second line under
  a row, and there is no editor panel: an admin edits IN PLACE — a click on what it is for (or the menu's Rename)
  puts a field exactly where the words were (Enter or leaving it saves, Escape puts the words back), and the
  square opens a colour `segmented()` whose options are the squares (a pick saves). When a name or description
  changes and Jev may look, a neutral `confirmModal` offers Find items again. Merge into… turns the open menu into
  the list of live tags (no visible scrollbar); a pick asks first. **Agents' suggestions** (admins) are rows at the
  BOTTOM of the same list in a suggested state (`suggestionRow`), the whole row tinted in the accent: a hollow square, the name muted, a `waiting` "Suggested" mark, who sent
  it on what (and a look-alike); Approve on the row puts it on the list (the row then draws like any tag), and its
  ⋯ menu offers the look-alike ("Use auth instead"), Use an existing tag… (the list of live tags) and Dismiss.
  Retire, merge and dismiss ask in `confirmModal`. Under 860px a row folds to the name and actions, then the
  description, then the item count and the Jev cell. The tab is inside Org settings' `data-morph`, so typing in
  its fields patches the page.
- **One tag's page** (`#tags/<name>`, screen `tag`, a child of Org settings › Tags in the header; `tagPageView`):
  in the work screens' frame (`WORK_SHELL`, fluid to 1440px), a hero (the square at 16px and the name, what it is
  for, Starter tag / a Retired `kindMark`, and the counts by type as figures over one bar split by type), a
  `tabBar()` (All / Feed / Docs / Decisions with counts), then a bento on a 12-column grid (`.cnpy-tagpage-grid`;
  each tile says its width in `--span`, and `--md` under a 1000px page; ONE column under an 820px page — a container
  query on `.cnpy-tagpage`). **Every tile has a FIXED height** (`data-size`: `half`, `tall` = half + gap + half,
  `row`, `full`, `rest` = full − row − gap; the `--tp-*` variables) whatever it holds — none, one or fifty items, or its
  empty sentence — and its body scrolls inside it, so tiles in a row always end on one line; the empty tag keeps
  the whole bento, each tile saying it is empty. The heights come from the WINDOW: `--tp-fit` is the room under
  the tabs (`100dvh` less about 252px, clamped 520–888px), so every tab ends at the bottom of the screen — All's
  second row about 38% of it, a type's list (`full`) all of it; a short window scrolls instead of crushing the
  tiles. Under **All**: Docs over Decisions (two `half` tiles) beside
  **Recent in the feed** (`tall`), each type's tile its newest ten and an "All N →" link to its tab; then one row of
  **Activity** (newest, oldest listed, the last 12 weeks as one bar per week — `tagWeeks`), **Who tagged it** (Sift
  against people and their agents, from `jev_added`, and Sift's latest with how sure it was), **Who writes about
  it** (authors across the three types) and **Often seen with**, the last two as name-number-bar rows. Under a
  **type's tab**: that type's whole list (`full`) beside a rail of its own Activity (`row`, with how many Jev
  added) and its people (`rest`), an empty type in the same boxes. The tab picked is ALWAYS the tab shown — the
  view never swaps a picked tab for All (it once did for a type with no items, so Decisions snapped back). An item:
  its title, a feed entry's brief (two lines in a tile), then a doc's section, a decision's state as a mark
  (Ratified `kindMark` done, Draft `authorityMark`), who, when, "Added by Sift" (plain words, a fact — the tooltip
  holds Jev's reason and how sure; `TagPageItem.jev`, from the run's provenance row) and its other tags as
  `tagWords`. The tag's colour (`--tag-c`) draws every chart; nothing declares a radius (the tiles are
  `surface()`s); the week bars grow in on entry, not under reduced motion. A decision has no screen, so its row
  opens Search on its title.
- **A doc's Tags row** (`itemTagsRow`): each tag as `tagMark` with a remove button, and an Add a tag
  `dropdown()` of the live tags it lacks. Feed entries and decisions have no page of their own, so they have
  no picker yet (`POST /item-tags` accepts them).
- **Tagging existing items** (admins, on the Tags tab; `aiSection`, `jevCell`): the switch (`switchBtn`, OFF by
  default) in the header's Jev cell, with ONE sentence on what is sent, to whom, and that the tag is ADDED (with the
  way back), and where the month's checks stand. A row's "Added by Sift" cell holds the latest run's result in a few words, the whole
  sentence as its tooltip (`resultWords`): "7 added" with Undo (a `confirmModal` that says exactly what it takes
  back), "None fit", "Nothing to check", "Stopped · 2 added", "Undone", or "—" before any run. Find items (on the
  row, while the switch is on and checks are left) waits while a run goes. There is no review list: the owner chose
  no review step (`feed-and-search.md` › Tags).
- **A run, live** (`web/src/fit-run.ts`, the controller in `tags-actions.ts`): while a run goes, its row polls
  `GET …/tags/:name/run` every 600 ms (stops when the run ends, while the tab is hidden — resuming when shown — and
  after 300 reads) and draws it from those REAL numbers only: ONE bar whose fill is exactly `checked / candidates`
  (a `scaleX` transform), a thin line under the words of the row's Jev cell and out of the flow, and the words
  ("23 of 40 · 5 added"). Pressing Find items shows it at once ("Starting…"). Between answers one
  `requestAnimationFrame` loop eases the fill toward the latest answer (`easeToward`, never past it) and writes it
  straight into the row's elements — no repaint per frame. The cell is the SAME structure live and at rest
  (`fitCell`), so the two morph into each other in place: when the run ends and the bar has caught up it changes
  colour (`data-state`: the tag's own colour when it added the tag to something, a quiet tone when not) and the
  words become the result's own ("7 added"); a moment later the list takes over, `data-live` goes, the bar fades
  and Undo fades in beside the same words. The row never changes height. Under `prefers-reduced-motion` the fill
  jumps to each answer (no frame loop) and the colour, the fade and Undo's entrance are instant.

**Tooltips.** A mark carries `data-mtip`: a sentence on what its state means ("Built, and being checked
before it is done."), not the word again; a glyph alone puts its name first ("Testing. Built, …"). ONE
bubble shows it — `web/src/tip.ts` (`installMarkTips`, wired once in `main.ts`): the rail tooltip's look
(`.cnpy-mtip`), placed by script and fixed to the viewport, so no scroll container or `overflow:hidden`
surface clips it (a CSS `::after` would be cut off inside the ticket table); it lives on `<body>`, out of
every repaint, and takes the theme attribute of the mark it explains, so its tokens resolve on itself (its
radius has its line in the corners block, keyed `[data-cnpy-theme].cnpy-mtip`). It shows after
`TIP_DELAY_MS` on hover, at once on keyboard focus, above the mark or below it when there is no room
(`placeTip`, pure and tested), and goes on a press, a scroll or Escape. Never on touch (`pointerType`, and
`(hover:none)` hides it), never inside an `aria-hidden` picture (the tour mocks), no fade under reduced
motion. A glyph's accessible name stays `aria-label` — never a native `<title>`, whose unstyled box would
show beside the bubble.

**The tour's dialog draws its states with the same helpers** — `landing-mocks.ts` has
no pill of its own — so the site cannot drift from the app. The digests (`EMAIL_CARD.mark`) use a small square
and the word, since mail clients render SVG unreliably; `EMAIL_CARD` has no chip. Tests:
`test/render.marks.test.ts` (no pill in a mark, on the page or in any mock; the mocks import `marks.ts`;
every mark explains itself; `placeTip`), and each screen's own tests pin its marks.

## The AI kit — what Trov wrote, and how it says so (`web/src/ai-ui.ts`)

Four screens show something Trov WROTE (shared/ai-core.ts; `docs/superpowers/specs/2026-10-14-ai-screens-mock.md`):
My Work › Your brief, Repo › Summary (State), Repo › Planning › Where the work went, and Feed entries written by
Trov. **Each is drawn ONLY when its read carries the field** (`DashboardData.brief`, `RepoDashboard.state` /
`themes`, `FeedRow.ai`); off is the field missing, never a state, and with it absent the screen is byte-for-byte
what it was (`test/render.ai-absent.test.ts`, snapshots written before the kit existed). Production omits every
field until a producer exists; `LOCAL_AI_PREVIEW` under `wrangler dev` fills them from `shared/ai-fixtures.ts`.

- **The mark** is `aiMark` (`marks.ts`): the Trov logo (`shared/mark.ts` `TROV_MARK_PATH`, 100×100) filled in
  `--accent` — "Written by Trov" carries Trov's own mark, as the robot (`agentMark`) marks a thing an agent wrote. Its `data-mtip` says what it was written from and ends "Not
  official; check the sources." (`AI_TIP`, `AI_NOT_OFFICIAL`).
- **Every written item** carries `aiByline` ("Written by Trov, 12m ago" — the app's `relTime`; "from 6 events"
  when the server counted them, never a guessed 0), its sources (`aiCite`: a GitHub URL opens in a new tab, an
  in-app route stays, anything else is text, never a link) and **"Wrong?"** (`aiWrongBtn`), a
  28px thumbs-down icon button at the item's bottom right — no visible word; its `aria-label` and `data-mtip`
  say "Wrong?" and what pressing it does. It POSTs
  `/ai/feedback` and hides the item for that person at once (`state.ai.hidden`), back with a toast if the write
  fails; it leaves by the kit's one exit (› Motion below) — on the Roadmap too. Nothing written is ever shown without the mark.
  An importance mark's "Wrong?" (`aiRatingWrongBtn`: 24px, borderless, after the mark in the byline) is the one that
  hides nothing: it tells Trov, for the evals, and stays pressed; the rating stays as rated (Q34; `ai.md`).
- **Capped and empty** are the screen's own words (`aiCapped`, `AI_EMPTY`): "Monthly AI allowance used; <what>
  resumes Nov 1." with "Upgrade to Pro" (to Org settings › General, where the plan is changed) only when
  `upgrade` is true.
- **The suggestion chip** (`aiSuggestionChip`, #157): the mark, "TROV SUGGESTS" and what it proposes, a "Why?"
  disclosure ("Because …" and its sources), then Accept — or what accepting does (`acceptLabel`: Roadmap's "Create 2
  sprints", "Use this narrative") — and Dismiss; what it would write sits INSIDE the box under its line (`body`), never
  loose below it. It is never styled like a value a person set: a box lightly tinted with the accent and a quiet
  accent edge (the owner's call, 2026-10-18 — the old dashed outline read as broken, not as a suggestion). The
  reason is a real disclosure button (`aria-expanded`, works on touch; `data-field="aiReason:<key>"`, so a page rebuilt
  on the press gives it back its keyboard focus — the themes' lanes carry `aiThemesLane:<id>` for the same reason), the
  chip a container of buttons (never
  a button itself), and it wraps, so it fits a row, a card, a detail pane and a phone. A 409 `not_available`
  (no accept handler for its kind) replaces the buttons with "Not available yet". It is used by Phase C's cards
  (the ticket detail, Unplaced, Review's risk line — `web/src/ai-cards.ts`), the proposed themes and the Roadmap's
  sprint-draft and narrative cards (`web/src/roadmap-ai.ts`).
- **Motion** is the app's: State rises with the page (`.cnpy-rise`) and flashes in on a Repo tab
  switch to Summary (`pendingFlash` includes `.repo-ai`); a Trov entry cascades in the feed's `.cnpy-stagger`, and the Source
  switch flashes the list (`AiHost.flashNext`); Phase C's chips and the risk line rise with their screen
  (`.cnpy-rise` + `--i`). **Leaving — ONE exit for the whole kit** (`ai-ui.ts` › Leaving): ONE state
  (`state.ai.leaving`, key → when its exit began), ONE class (`.cnpy-ai-leave`, `[data-inline]` for a mark inside a
  line), ONE constant (`AI_EXIT_MS`, 310 ms) and ONE helper (`aiLeaving`, over `aiLeavingT` / `aiLeave`). It covers
  "Wrong?" on State, a Trov entry, the brief tile or a themes range (`aiHiddenKey`; on Where the work went the
  caption, byline and chart leave INSIDE the card while the other range stays, else the whole card), "Got it" on the
  Feed's note (`AI_NOTE_LEAVING`), and every
  suggestion an Accept / Dismiss took — a chip, the risk line, a list row's mark, a proposed theme, a Roadmap card
  (`aiSuggestionKey(id)`) — and a Roadmap note or the drift "Wrong?" took. The Tickets queue reuses `aiLeave` for a
  card a refetch finds declined while All is up (its own `state.qLeaving`, `tickets.md` › The default view hides
  declined). It is Review's exit (› A row leaving a list) on a screen REBUILT per paint: the item is
  still drawn for `AI_EXIT_MS`, `inert`, dimmed .13s, then the one-track grid goes `1fr` → `0fr` and fades over
  `--fx-fast` — a KEYFRAME clocked by `--leave-t` (the elapsed ms, negative — `--enter-t`'s trick), so a rebuild
  mid-exit joins it instead of replaying it; it outranks `[data-enter] .cnpy-stagger > *`. "Wrong?" / "Got it" hide
  the item in state at once (every count already leaves it out) and the exit's entry clears after `AI_EXIT_MS`; a
  failed write stops it and the item is back. Accept / Dismiss is optimistic: the write goes out on the click and
  the suggestion's exit starts at once, HELD (`hold`) — drawn collapsed until its screen's re-read drops it; the
  controller makes ONE re-read once the LAST exit in flight is over (`AiHost.decided`, the themes' `reloadRepo`).
  The ONE exception is an Accept in the Roadmap's Trov dialog: its writers take seconds, so the card stays busy in
  place ("Creating 3 sprints…") until the server answers, then the dialog closes when nothing else waits in it (else
  the card leaves as above), and what it changed rises in (`.cnpy-flash`, `state.rmRise`) once the re-read lands —
  never an emptied dialog (`roadmap-my-work.md` › Motion). The controller starts every exit (`ai-actions.ts` `leave`). Under reduced motion nothing leaves: it is
  gone at once and the re-read goes out at once (`test/render.ai-motion.test.ts`, `test/render.roadmap-ai-exit.test.ts`, `test/render.ai-cards.test.ts` ›
  motion).
- **Acts** are `ai…`, in `web/src/ai-actions.ts`. The themes' Rename field keeps its draft WITHOUT a repaint
  (the Repo screen is rebuilt on a paint, not morphed), so typing never rebuilds the page.
- **Where the work went** draws lanes as `aria-pressed` buttons (no button inside: the proposals' actions sit in
  their own list), a band per week sized against the busiest week in view (a zero week draws none), the chart
  scrolling inside its box at phone width (`overflow-x:auto`, a min-width inner grid; the label column narrows
  to 136px under 640px through `--lane-w`).
- **Labels** in the brief's Now / Recently / Next and State's heading use `var(--label)` — the existing label
  style, which is Geist everywhere.
- Radii are inline, at values the corners block already scales; nothing new needed a line there.
- **The brief's one shape** (BR-OWNER-1; `trov.css` `.mw-brief-*`, the caps `AI_BRIEF_*`): Now, Recently and Next
  are always drawn ("Nothing new." in an empty part), in boxes of a FIXED height — a sentence in a two-line box (44px)
  over its one row of sources, Next three rows of a one-line title over a one-line why (40px each), unused rows kept —
  so the body is 300px for every brief, and the empty and capped states hold it (an unwritten brief holds the
  byline's place too). It takes its own height, never the row's (the owner, 2026-10-16: the BR-OWNER-3 layout had
  stretched it to 555px; Docs you own now sits under Needs your review so the sides match). A narrower bento
  (≤1040px) gives three lines and two (404px); one column (≤700px) lets each box take its text's height. Text past a box is clamped (`line-clamp`) with its whole text as the tooltip
  (`data-mtip`), so even an older, longer brief never overflows; the producer's caps mean a new one never needs it.
  Next keeps one row per kind's group (`AI_NEXT_GROUP`) whatever an older brief stored, and an `overdue` item is
  "Overdue" in the danger tone. Measured in Chromium through the real render, without a dev server: one height at
  1440, 1280 and 1024 for the fixture, a brief at every cap, an older over-long one, a thin one, empty and capped,
  and no tile in the bento scrolls at 1440, 1280, 1024 or 360.
- **Motion** is the app's own: the brief tile rises with the bento's `.cnpy-stagger`; its Now / Recently / Next
  (label and line on one `--i`), each Next item and the byline rise in order (`.cnpy-rise`), only under
  `[data-enter]`, so a rerender never replays them; landing after the entrance, the tile takes the dashboard
  skeleton's settle fade (`data-settle-with`, Loading skeletons above). Off under reduced motion
  (`test/render.brief-motion.test.ts`). On "Wrong?" the tile leaves by the kit's one exit IN its bento slot
  (`.mw-bento-brief > .cnpy-ai-leave` holds the brief's area); only then does the bento take its other layout, which
  fades in (`pendingFlash` on `.mw-bento`). Under reduced motion it is simply gone (`test/render.ai-motion.test.ts`).
- **The plain-language filter** (`web/src/ai-filter.ts`, #162) lives INSIDE the Filter menu of Tickets, the Feed and
  Artifacts — no bar of its own. `FilterMenuProps.top` puts its section at the popover's top, over a hairline: a
  `cnpy-menurow` "Describe a filter" with the AI mark and a chevron, and under it the field (input + Apply, the
  search bar's look, `.fm-ai-field`), only when the org's AI is on (no row when off, never a disabled one).
  Choosing the row opens the field ON THE LIVE POPOVER (`data-open`, `inert` off, focus to the input) — a one-track
  grid `0fr` → `1fr` with a fade on `--fx-base` / `--fx-ease`, the chevron turning — so the menu's entrance never
  replays; a repaint draws it already open. The row rises with the options on the paint that opens the menu
  (`.is-opening`); all of it is off under reduced motion (the `.fm-pop *` rule). Typing keeps the draft WITHOUT a
  repaint (Tickets and the Feed are rebuilt on a paint); a refusal is a `role="alert"` line under the field (a
  floating error would be clipped by the popover), gone on the next keystroke. Keyboard: ↓ / ↑ walk the open
  menu's rows from the Filter button, a row or nowhere (`.fm-pop .cnpy-menurow`, the typed filter first), Enter
  on the row opens the field and Enter in it applies, Escape closes the menu and hands focus back to its Filter
  button. A field with focus holds a hover-opened menu open, and the ticket queue's `data-hover-blur` leaves it be.
  Once applied the menu closes on its exit and one plain line sits above the toolbar — "Filtered: Open · Assigned
  to you. Not a filter here: “overdue”." — with Undo; after Undo it leaves by the kit's one exit. No pill, no select.
- Tests: `test/render.ai.test.ts` (every screen in ready / empty / capped, themes proposed, admin vs member, the
  chip, the cites, Org settings › AI, Platform's AI line), `test/render.ai-absent.test.ts`, `test/render.ai-motion.test.ts`,
  `test/render.ai-filter.test.ts`.

## Fonts, contrast and focus — nothing from a third party, AA in both themes

### Fonts — self-hosted (`web/src/fonts/`, `shared/fonts.ts`)

- **No page asks a third party for its type.** (What a public page does send elsewhere: Site analytics, above.) Geist (latin + latin-ext) and Geist Mono (latin, the code face)
  are vendored in `web/src/fonts/`, SIL Open Font License 1.1, each family's `*-OFL.txt` beside the files. Geist
  is the variable woff2 subsets Google Fonts serves (v5); Geist Mono is the variable latin subset copied from the
  npm package `@fontsource-variable/geist-mono` **5.3.1** (`files/geist-mono-latin-wght-normal.woff2` and its
  `LICENSE`; the package is NOT a dependency: to update, copy the two files from a newer version and change the
  number here, in `shared/fonts.ts` and in `trov.css`'s header). `trov.css` declares them at its top
  (`@font-face`, `font-weight` = the variable axis's range; `font-display:swap`; Google's `unicode-range`,
  the same for both latin files, held equal to `shared/fonts.ts` by `test/render.fonts.test.ts`); Vite hashes
  them into `/assets/`. latin-ext and Geist Mono are fetched only when a page draws a character in their range
  in that face.
- **One sans, one mono** (2026-12-21). `--code` is `'Geist Mono'` and then the system monospace stack
  (`ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`) in both themes, so code, hashes and slugs look
  the same on every OS once the file arrives and read in the system face until then (it is not preloaded, and
  it has no metric-matched fallback: a line of code may reflow once on first load). Archivo Narrow, the second
  sans the sidebar kept for its badges and the ⌘K key, is gone with its file, license and `@font-face`: those
  three (`.cnpy-badge`, `.cnpy-sub-badge`, `.cnpy-kbd` inside `.cnpy-aside`) are Geist Mono at 11px with
  `font-variant-numeric:tabular-nums`, and nothing else was restyled in mono. The Worker's own pages drew
  their small labels in Archivo Narrow from `/fonts/`; they take Geist, as the app's labels do. A few
  hard-coded monospace stacks (the artifact mock's `.fxm-art-*`) do not go through `--code` and stay on the
  system face.
- **One preload.** Every built document — the four public pages, the 404 and the app shell — carries
  `FONT_PRELOAD` (`web/src/site-prerender.ts`): Geist latin, `as="font" crossorigin`. Vite rewrites its href to
  the same hashed file the stylesheet's `url()` resolves to, so it is one download. Nothing else is preloaded, but for
  the landing's hero picture, which an inline script asks for (› The pictures of the app).
- **`'Geist Fallback'`** follows `'Geist'` in every stack: the system Arial (Helvetica, Liberation Sans) with
  `size-adjust` and ascent / descent overrides measured against Geist over the prerendered pages' own text, in
  three weight bands (400, 500, bold), so text set before Geist arrives wraps where Geist will put it. A new
  font stack names it too (the test fails otherwise).
- **The Worker's own pages** (OAuth sign-in and consent, the billing notices: `src/auth/oauth-pages.ts`) cannot
  know a hashed name, so the build also writes each font and license at a stable path, `/fonts/<file>`
  (`web/site-build.ts`; `fonts` is a reserved org slug). Their CSP is `font-src 'self'`.
- **Mermaid** is the `mermaid` npm dependency at an EXACT version, loaded by `import("mermaid")` in
  `web/src/artifacts.ts`: Vite makes it lazy chunks on Trov's origin (fetched when a diagram first opens, never
  in the main bundle). No CDN. The OG image generator (`scripts/og/render.mjs`) inlines the vendored Geist, so
  it needs no network either.
- **Still third-party, and said so in the Privacy Policy (§5):** the artifact sandbox's CSP lets an HTML
  artifact's OWN scripts load from cdnjs / jsdelivr and its styles from Google Fonts (`src/artifacts/raw.ts`; an
  opaque origin, no cookies — `artifacts.md`); GitHub and Google profile pictures are hot-linked (`avatarSrc`:
  an uploaded photo wins, else the provider's URL); an image a doc links from another site loads from it. The
  e-mails use system fonts and load nothing (`notifications.md` › No web font).

### Labels — sentence case, never capitals (`test/render.sentence-case.test.ts`)

Until 2026-12-12 every small label (the sidebar's section heads, a tab's section heads, field labels, table
headers, eyebrows) was letter-spaced capitals at 10–11.5px. Now each one is written in sentence case, in the
body face, with no tracking:

- **A section head inside a tab** (`orgHead`, and Platform's and the plan tiles' `<h2>`) is `O_HEAD` in
  `org-ui.ts`: 14px / 600 / fg, the row name's size, so it reads as a heading and not as a stamp.
- **A field label, an eyebrow or a table header** is 12px / 500 / fg-40 (`O_LABEL`, `ui.ts` `MONO_LABEL`, and
  the screens' local copies). Where the capitals were 11px or 11.5px, the label is 13px.
- **The sidebar's section heads** (`.cnpy-sec`: Plan, Knowledge, Operate) are Geist (`var(--sans)`)
  at 12px / 500 / fg-40. The rail's badges and the ⌘K key are Geist Mono (› Fonts).

No file in `trov.css` or `web/src/**/*.ts` sets `text-transform:uppercase`, and the test enforces it. Write a
label's words in the case they should read in. The e-mails' own styles (`src/notifications/`) are a separate
surface and keep their capitals.

### The scales — type, weight and spacing (`test/render.scales.test.ts`)

Until 2026-12-21 `trov.css` held 36 distinct px font sizes and the templates' inline styles 31 (38 between
them, 7.5px to 34px, most of them half-pixel steps; 12.5px was the most used). Every px size is now one of:

| Where | Sizes |
| --- | --- |
| the app | 11, 12, 13, 14, 16, 20, 24 |
| display (the site's headlines, Home's headline, a page or doc title, a big figure) | also 32, 44, 60 |

- **How the old sizes moved:** 10.5 and under → 11; 11.5 → 12; 12.5 → 13; 13.5 and 14.5 → 14; 15 to 17.5 → 16;
  18 to 21 → 20; 22 to 27 → 24; 28 to 34 → 32. So dense rows and labels are 12 or 13, a row's name and a
  field's text 14, and a title, a lede and reading prose (`.cnpy-md`, the legal and docs pages) 16. Every 15px
  went to 16: each was a title, a lede, prose, a phone's larger copy of a 14px control, or the palette's input.
- **Hierarchy kept by hand** where two sizes that differed would have landed on one: `segmented()`'s three
  sizes are 13 / 12 / 11 (`xs` went down, not up); the landing's tour mocks stay a step under the real screens; a narrow variant stays under its wide one (`.site-fx-titles h2`,
  `.plat-tile-n`: 20 under 24); a tag page's figures are 24 under its 32 name; a FAQ's question is 16 over its
  14 answer. Left equal on purpose: a pair half a pixel apart that weight or colour already separates (a 13px
  name over 13px meta), and `h3` in prose, which is the body's 16px in bold.
- **Fluid sizes stay fluid.** `clamp()` headlines, `em` / `%` sizes and the container-unit mocks (`cqw`) are
  not on the scale and the test does not hold them; of the clamp bounds only the hero's (36 → 32, 62 → 60) and
  the legal page's phone minimum (30 → 32) were rounded.
- **A size passed as a number** (a mark's `size`, a handle's, `skLine`'s font size, `COMMENT_BOX.fontSize`) is
  a whole pixel from the same list; a skeleton line takes the size of the text it stands for.
- **Not on the scale, on purpose:** an avatar's initials, which are sized from the avatar (`people.ts`: 36% of
  its side; `.cnpy-lcard-strip .cnpy-av` 8px in an 18px avatar; the mocks' `initials()`), the letter in an
  org tile, and SVG text drawn to a shape. The e-mails and the Worker's own pages are a separate surface.

The test scans `trov.css` and every `web/src/**/*.ts` and fails on a px font size off the list (an inline
style, a size a template picks between two strings, or a half-pixel number given to a `size` / `fs`
parameter). An exception is a line in the test's list with its reason.

**Three weights: 400, 500, 600** (2026-12-21). 400 is body text, 500 a label, a button or a row's name, 600 a
heading. There were six: the 22 rules and 33 inline styles at 640 or 650 (headlines, doc headings, prose
`strong`) and the one 700 (a code token in the artifact mock) are 600. Geist is variable, so nothing else had
to change, and no heading on the site keeps 700. The same test fails on any other number and on `bold` /
`bolder` / `lighter`; `@font-face` blocks, whose `font-weight` is the range a file covers, are skipped.

**Spacing sits on a 4px grid** (2026-12-21). In `padding`, `margin` and `gap` (and their longhands) an odd
whole pixel of 5 or more became the nearest multiple of 4: 5 → 4, 7 and 9 → 8, 11 and 13 → 12, 15 and 17 →
16, 19 and 21 → 20, 23 → 24, 37 → 36. That was 1,055 values (328 in `trov.css`, 727 inline; 9px, 7px and 11px
the most used). What is in use now is 0 to 3 (hairline nudges, left alone), the grid (4, 8, 12, 16, 20, 24…)
and its even half-steps (6, 10, 14, 18…), which were not touched.

- **A control's height keeps its parity**: both sides of a vertical padding move by one pixel, so a padded
  button is 2px taller or shorter and an even height stays even. The header's accent button and `segmented()`
  `md` are both 33px (they were 31 and 35) beside the 32px icon buttons; a `segmented()` button is 25px, a
  Library sub-row 25px, a pick chip 28px. Controls with a fixed `height` did not move.
- **Sums were kept by hand.** The sidebar's text starts 10px (the list) + 12px (the row) in, so the ghost row
  is `0 22px` and a row without a chevron reserves `42px`; the sub-list's line sits at `20px`, under the
  icon's centre. An inline-edit field that bleeds out by its own padding moved its padding, its negative
  margin and its `calc(100% + 8px)` together. A negative margin follows the padding it cancels when that
  padding moved; one that pairs with a border (`-15px` for `14px` + a 1px rule), an avatar overlap or a
  centring `margin-top` is as it was.
- **Left alone:** fractional values (`17.5px`, `13.5px`, `12.5px`, `6.5px`, `5.5px`: they centre a mark or
  an icon in the collapsed rail), anything inside `calc()` / `clamp()`, and positioning (`top`, `left`,
  `inset`), which is geometry. Two indents are odd on purpose and listed in the test: `17px` (a 7px dot + its
  10px gap) in the Repo's stale line and `41px` (20 + 13 + 8) under a Platform usage row.
- **A gap passed as a number** follows: a mark's gap is 4px under 12px text and 6px from 12px up;
  `personLink`'s default is 8.

The test fails on an odd whole px of 5 or more in those properties, in a rule, an inline style or a px string
a template picks between.

### Contrast — WCAG AA, computed from the tokens (`test/render.contrast.test.ts`)

The test parses both theme blocks of `trov.css` and fails on any pair under AA, so a retuned token cannot
regress silently:

| Pair | Minimum |
| --- | --- |
| every text token (`--fg`, `--fg-70`, `--fg-55`, `--fg-40`, `--accent`, the five tones, the ten `--p-*` handle colors) on `--bg` and `--surface`, and on the ends of the surface scale, `--bg-sunken` and `--bg-overlay` | 4.5:1 |
| each tone (and `--accent`) on its own chip — the `tint` idiom, the tone at 12% over the ground — on `--bg` and `--surface`; `--accent` on `--accent-soft` on those two and on `--bg-sunken` and `--bg-overlay` | 4.5:1 |
| the ink of a filled control on its fill: `--accent-fg` / `--accent`, `--red-fg` / `--red`, `--p-ink` / every `--p-*` (avatar initials) | 4.5:1 |
| `--border-input` (a text field's edge) and `--focus` (the ring) on `--bg`, `--surface`, `--bg-sunken` and `--bg-overlay` | 3:1 |
| white text on the brand banner, at its two light points (the first gradient stop; the highlight's peak over the middle stop) | 4.5:1 |

- **Fixed at the token, hue kept, the least that passes** (2026-10): light `--fg-40` #8e8e98 → #70707a, `--accent`
  #5e6ad2 → #525cc3 (and `--accent-soft`), `--green` #2f9e6b → #007545, `--amber` #c98a1a → #945800, `--blue`
  #4c8ed9 → #2467af, `--red` #e5484d → #c22231, `--purple` #8e5cc7 → #804db7, `--p-moss` / `--p-ochre`; dark
  `--fg-40` .40 → .52, `--red` #cc6262 → #df7372. The banner's gradient went one step deeper in both themes and
  its text is at least 92% white. `--fg-55` is unchanged, so light `--fg-55` and `--fg-40` now sit close
  (4.67 / 4.53 on `--bg`).
- **Surfaces and fills, by role** (2026-12-21; the same names in both themes, declared in the two theme blocks):

  | Token | Job | Dark | Light |
  | --- | --- | --- | --- |
  | `--bg-sunken` | the sidebar, wells, board lanes, table heads, code | `#151310` | `#efede8` |
  | `--bg` | the canvas | `#1c1a16` | `#f8f6f2` |
  | `--bg-raised` (= `--surface`) | cards, panels | `#221f1b` | `#ffffff` |
  | `--bg-overlay` | menus, popovers, the palette, dialogs, toasts, with `--border-strong` | `#282520` | `#ffffff` |
  | `--bg-inset` (= `--bg`) | a field inside a raised surface | | |
  | `--bg-inverse` | a small emphasis ground in the other theme's ink | `#ede9e2` | `#1c1a16` |
  | `--fill-hover` (= `--hover`) | under the pointer | fg at 7% | ink at 5% (was 4%) |
  | `--fill-active` | pressed, current, open | fg at 11% | ink at 9% |
  | `--fill-selected` (= `--accent-soft`) | picked | accent at 11% | accent at 12% |

  `--surface`, `--hover` and `--accent-soft` keep their values and the new names point at them, so every older
  rule still works. The test holds the order (sunken < bg < raised <= overlay), the aliases and hover < active.
  The 12% tone chips are held on `--bg` and `--surface` only. `--accent` on `--accent-soft` is held on all
  four grounds: at the ends of the scale it read 4.1:1 (dark `--bg-overlay`) and 4.2:1 (light `--bg-sunken`),
  so three tokens moved the least that passes (2026-12-21): dark `--bg-overlay` `#2b2823` → `#282520` and dark
  `--accent-soft` 14% → 11% (4.50 on the overlay), light `--accent` `#525cc3` → `#4b55c1` (hue and saturation
  kept; 4.53 on `--bg-sunken`, and `--accent-soft` follows it). A current row on those grounds is still
  `--fill-active` with `--fg` / `--fg-70` text; text on `--fill-active` is `--fg` or `--fg-70`, since the two
  quiet tiers drop under 4.5:1 on it.
- **Where each one goes** (2026-12-21; a tone step, not a redesign: no page was restructured):
  - *The sidebar* (`.cnpy-aside`) is `--bg-sunken`; its right hairline is `--border` at half strength, since the
    tone step carries the separation. The current row is the white `--bg-raised` tile in light (as before) and
    `--fill-active` in dark; hover is `--hover`. A count on the rail is `--fg-70` (it sits on its own fill over
    the sunken ground) and the Imports count is the tinted badge it always was (`--accent` on `--accent-soft`).
  - *Overlays* are `--bg-overlay` with `--border-strong`: `dropdown()`'s menu, the quick search and Home's
    search drop, the org menu, the avatar / link / filter / tag / row menus, Ask's menus, pickers, hover card
    and Cmd-J panel, the timeline and new-doc popovers, the Sync panel, every `confirmModal` and other
    `.cnpy-cmodal-box` dialog, the artifact and prompt dialogs, the toast, the three tooltips (`.cnpy-tip`,
    `.cnpy-mtip`, `.repo-tip`), a field's floating error, and the site's sign-in card and phone menu. In dark
    that is a lighter panel with a stronger edge; in light it is white, as it was. NOT moved: drag ghosts (they
    are the card being dragged), Ask's phone drawer, the landing's feature dialog (`.site-fx-panel`).
  - *Wells* are `--bg-sunken`: fenced code (`.cnpy-md pre`, `.cnpy-code`, `.ask-pre`, the Guide's blocks), a
    copyable command (`copyBox`), a file table's sticky head (`.art-ftable th`). Inline `code` keeps its tint.
    The board's lanes have no ground of their own and were left alone; an artifact's preview well stays `--bg`
    (Mermaid reads `--bg` as its canvas).
  - *Fills*: `--hover` is only the pointer (and the keyboard's row in a menu, which is painted like hover on
    purpose: `.cnpy-menurow.is-active`, `.cnpy-qs-row.is-sel`, `.ask-co-row.is-on`, `.hm-drop-i.is-active`).
    A picked, current, pressed or open control is `--fill-active`: `segmented()`'s indicator, the current nav
    row and Ask thread in dark, a selected Review card (`.cnpy-selbar`), Settings' current org, a picked colour
    swatch, the rail search with a query, an open menu trigger (`[aria-expanded="true"]`, `.is-open`), a member
    row being edited. Where a rule painted hover and open the same, the open state has its own line after it.
    A state that was already the accent tint is `--fill-selected` (the accent `segmented()` option, a picked
    icon / person / tag chip, the new-doc place).
- **The light theme is warm** (the owner, 2026-12-21: both themes are one product; it was a cool blue-grey,
  `#f6f6f7` / `#16161a` / `rgba(20,20,30,…)`). Its ground, ink, text tiers and hairlines take the dark theme's
  hue (40°): `--bg` `#f8f6f2`, `--fg` `#1c1a16` (the dark `--bg`), `--fg-70` `#544f47`, `--fg-55` `#6f695e`,
  `--fg-40` `#716b60`, `--border` / `--border-strong` / `--border-input` the ink at 8% / 15% / 48%, the shadows'
  ink `rgba(28,26,22,…)`. The accent and the tones are unchanged. `--bg` keeps the old canvas's luminance on
  purpose: the research's starter `#f5f3ef` dropped every 12% tone chip to 4.4:1, and holding the ground cost
  nothing while moving it would have meant darkening the accent and five tones. `--fg-55` and `--fg-40` are a
  step darker than before (5.04 / 4.90 on `--bg`, was 4.67 / 4.53) because they must also read on
  `--bg-sunken` (4.65 / 4.52). For the same reason light `--p-moss` `#607a29` → `#5b7427`, `--p-fern` `#2f7d57`
  → `#2e7954`, `--p-rust` `#b4562c` → `#ab522a`, `--p-ochre` `#966800` → `#8f6300` (hue and saturation kept),
  and dark `--fg-40` .52 → .53 (4.52 on `--bg-overlay`). `PAGE_BG` (`web/src/site-chrome.ts`) and the three
  static pages' first paint carry the new `--bg`. NOT moved: the Worker's own pages (`src/auth/oauth-pages.ts`,
  the unsubscribe page) and the e-mails, which keep their own copies of the cool palette.
- **The dark accent is the light accent's purple** (the owner, 2026-10-17: "the same purple instead of that
  green"). The light accent (then `#525cc3`) reads only 3.0:1 on the dark `--bg`, so dark `--accent` (and `--mark`, the tab icon,
  `TROV_MARK_COLORS.dark`) is the same hue (235°) and saturation lifted the least that passes: `#8d94d8` — 6.1:1 on
  `--bg`, 5.8:1 on `--surface`, 4.5:1 on its own 11% `--accent-soft` over `--bg-overlay` (the tightest pair) — with `--accent-fg`
  `#11132e` (6.4:1) as the ink on it. It was the olive `#9aab65` / `#131a07`; the dark banner went back to the
  brand purple with it. The semantic `--green` and the `--p-moss` handle colour are unchanged.
- **New tokens, split where a value served two jobs:** `--border-input` (fields) beside `--border-strong`
  (cards, dividers, the empty layouts' hollow shapes — still quiet); `--red-fg` (text on a filled red button:
  white on light, the dark ink on dark, as `--accent-fg`); `--p-ink` (avatar initials); `--focus` (= `--accent`).
- **A text field's edge is `--border-input` whatever its template wrote.** Field borders are inline
  `var(--border-strong)`, so one `!important` rule in `trov.css` recolours every `input` (not checkbox / radio /
  file / …) and `textarea`; an `aria-invalid` field keeps its red edge. A borderless field inside a bordered box
  (`@` + handle, `prompts/` + slug, tags, Search) colours the box (`:has()`). The sidebar's and the board's
  search boxes keep their quiet `--border` (an icon and a placeholder name them).

### Focus — every focusable element draws a ring (`test/render.focus.test.ts`)

- A ring is `outline:2px solid var(--focus)` (or `--accent`; `--red` on a destructive confirm; white on the
  banner) with an offset — never `outline:none` in a `:focus` rule, never a hover tint alone. Menu and option
  rows (the avatar menu, `dropdown()` options, the filter bar's button) draw it inset (`outline-offset:-2px`).
- **Text fields**: focused, the edge turns `--focus` and doubles (`box-shadow:0 0 0 1px`), `!important` because
  their `outline:none` is inline. The palette search's bar shows a 2px `--focus` line on its lower edge.
- Rules use `:focus-visible`, so a mouse click on a button draws nothing new; a text field shows its ring on
  click too, as browsers do for fields.

## Scrollbars — one for the whole app (`trov.css`, top of the file)

Every scroller draws the same bar: no track, no arrows, a slim thumb (12px gutter, 4px of it transparent border) in
`--sb-thumb` (the theme's `--fg` at 20%), `--sb-thumb-hover` / `--sb-thumb-active` under the pointer, where it also
fills out to 6px. Chromium and Safari draw it from `::-webkit-scrollbar*`; Firefox from `scrollbar-width:thin` +
`scrollbar-color`, declared ONLY inside `@supports (-moz-appearance:none)` — in Chromium either property on an
element switches its pseudo-elements off, so never use them elsewhere (two Ask scrollers did; removed). A scroller
that hides its bar on purpose (the sidebar list, tab bars, the composer, the tag menu…) sets
`scrollbar-width:none` + `::-webkit-scrollbar { display:none }` after the global rule and wins. The thumb's radius
goes through the corners block like any other, so at `.4` it reads square-ended. Headless Chromium hides
scrollbars unless launched without `--hide-scrollbars`.

## The thinking orb (`web/src/thinking-orb.ts`, engine in `web/src/orbs/`)

thinking-orbs (Jakub Antalik, MIT; `web/src/orbs/LICENSE`) is vendored WITHOUT its Vue wrapper: `orbs/` is the
upstream canvas engine and presets as they ship (six states × the 20 and 64 px presets), `thinking-orb.ts` the
wrapper. `thinkingOrb(state, size, label)` returns a `<canvas data-orb>` whose width/height are set in the template
for the device's pixel ratio, so a morph never rewrites them (setting either clears a canvas). ONE
`requestAnimationFrame` loop paints every `canvas[data-orb]` in the document on one clock and stops when none is
left; rendering an orb starts it. Ink follows the nearest `[data-cnpy-theme]` on every frame; under reduced motion
each paint is one static frame. The ink is the theme's `--accent` (purple in both themes, lifted in dark; the owner, 2026-10-16: colour carries meaning only, so
"working" has no hue of its own): `setInk` in
`orbs/engine/core.ts` — the one local change to the vendored engine, marked — makes a dot's depth its opacity in that
colour. Ask uses it in place of its spinner, clock and lone cursor (`ask.md`), and the running sweep's highlight is
`--accent` too.
`thinkingOrbTour(states, …)` is one canvas (`data-orb="tour"`, `data-orb-tour`) that shows each state in turn
(`TOUR_SECONDS` each, on the same clock; its first under reduced motion).

**Each orb means one thing** (the owner removed the picker, 2026-10-16): the cube ("solving") while Trov thinks, the
ribbon ("composing") while it writes, the globe ("searching") while it searches, the orbits ("working") for other work;
"listening" and "shaping" are the engine's, unused in Ask.

## Shadows — four elevation tokens (`trov.css`)

A shadow says a thing floats; a line between two things on one plane is a border. Since 2026-12-21 every
elevation shadow in `trov.css` and in the templates is one of four tokens, set per theme (two layers in light
in the warm shadow ink `rgba(28,26,22,…)`; one quiet layer in dark, where the lighter `--bg-overlay` and
`--border-strong` carry the lift):

| Token | For | Light | Dark |
| --- | --- | --- | --- |
| `--shadow` | resting: a card (`.cnpy-surface`), a switch knob, the scrolled site nav | `0 1px 2px` 5% + `0 1px 1px` 3% | `0 1px 2px` black 35% |
| `--lift-shadow` | lifted: a hovered card or image, a drag ghost, the site's big cards and mocks (not the pricing plans: they rest on `--shadow`), the quick search | `0 32px 64px -24px` 18% + `0 4px 12px -4px` 8% | `0 16px 40px -16px` black 50% |
| `--menu-shadow` | overlays: menus, popovers, `dropdown()`, tooltips, the toast | `0 2px 6px` 6% + `0 14px 38px -6px` 18% | `0 8px 24px` black 30% |
| `--modal-shadow` | dialogs (`.cnpy-cmodal-box`), drawers, the lightbox, the site's sign-in card | `0 4px 12px` 8% + `0 24px 64px -12px` 28% | `0 20px 60px` black 45% |

There were 29 distinct hand-written elevation shadows; 6 are left, on purpose: the two accent glows of the
pricing page's lit plans (a brand colour, over `--shadow`), and the first-run card and the landing's feature
dialog, light and dark, which a view transition morphs: their `::view-transition-group` hangs off `<html>`,
outside any `[data-cnpy-theme]`, so it cannot read a theme token and the card keeps the same literal (now in
the warm ink). A ring or hairline drawn with `box-shadow` (`0 0 0 1px …`, `inset 0 -1px 0 …`) is a border,
not elevation: its geometry is its own and its colour is a token (the one exception: in dark the site's
bannered cards, `.site-signin-card` and `.site-menu-sheet`, keep a near-black ring, since a pale
one frames the purple banner). A new floating thing picks one of the four; do not write a fifth.

## Layers — named z-index (`:root` in `trov.css`)

Until 2026-12-21 the stylesheet and the templates held about thirty bare z-index numbers. Each one above a
component's own 1 / 2 / 3 is now a named layer, or a named layer plus a small step, with the SAME number it
had, so nothing restacked:

| Layer | Value | What sits there |
| --- | --- | --- |
| `--z-raised` | 5 | a card or row lifted over its siblings while its menu is open, the import's sticky footer; `+ 1` its menu, a field's floating error |
| `--z-dropdown` | 30 | a menu or popover anchored in the page; `- 1` its click-away backdrop; `- 10` / `- 5` the docs pane menu and the composer's drop target; `+ 5` / `+ 10` Home's status row, the landing's Home mock head and the prompt dialog's backdrop |
| `--z-sticky`, `--z-toast` | 50 | the site's sticky nav; the toast (still UNDER a dialog, as before: raising it is a behaviour change nobody has asked for) |
| `--z-tour` | 55 | the tour's ring and its card: over the page and a toast, under every menu, dialog, the drawer and the quick search |
| `--z-overlay` | 60 | the rail tooltip, the link preview, the Sync layer, the drop target, the artifact and sign-in dialogs' backdrops (`+ 1` their cards; `+ 4` / `+ 5` the site's phone menu) |
| `--z-sheet` | 70 | the landing's feature dialog (`+ 1` its wrap), Ask's inspector as a sheet |
| `--z-modal` | 80 | `confirmModal` and every `.cnpy-cmodal`, Ask's Cmd-J panel (`+ 1` its inspector) |
| `--z-drawer` | 90 | the phone drawer and the doc tree's drag ghost; `- 5` their scrims; `- 1` the drop line |
| `--z-menu` | 95 | `dropdown()`'s layer and the org menu's (over a dialog and the drawer); `+ 1` Ask's hover card |
| `--z-palette` | 150 | the quick search |
| `--z-lightbox` | 200 | the image lightbox |
| `--z-top` | 1000 | the mark tooltip and the drag ghosts |
| `--z-skip` | 2000 | the site's skip link |

They are declared once on `:root`, not in the theme blocks, so a bubble mounted on `<body>` and an inline
`style="z-index:var(--z-dropdown)"` both resolve. Left as literals on purpose: `-1`, `0`, `1`, `2`, `3` (order
among siblings inside one component: the tab underline, a segmented indicator, the rail over `<main>`, a
sticky table head) and the avatar stack's `z-index:${9 - i}`. A new layer is a new name here, never a bare number.

**No `transition:all`.** A transition names what changes (`border-color`, `color`, `background-color`, and
`transform` / `filter` / `opacity` where a press or a hover moves them): the six rules and 28 inline styles
that said `all` were rewritten that way (2026-12-21), so a layout property never animates by accident.

## Corners — tighter than the design file

Every radius renders at `--corner-scale` (`.4`) of its authored value: ONE block at the end of
`web/src/trov.css` zeroes everything with `!important` (the radii are INLINE styles in the TS templates, and
only `!important` outranks those), then restores each radius the app uses at `calc(<its value> *
var(--corner-scale))` — trov.css classes by name, inline styles by `[style*="border-radius:Npx"]` — and
circles/pills at `min(calc(12px * scale), 25%)`, so dots and avatars are small rounded squares. The authored
values stay as written (`1` restores them, `0` squares everything). So a NEW radius value or a new class with a
radius needs a line in that block, else it renders square; `test/render.corners.test.ts` fails until it has one.
A shape that only reads right as a CIRCLE (a halo ring, an overlapping avatar stack, a check in a bordered circle)
needs a hook class and a rule in that block (`.cnpy-av`, `.cnpy-avstack`, `.cnpy-seal`, `.repo-envdot`, …), and
a status dot must be an element, never a `●` character (`GDOT` in `repo.ts`).

## Field errors and how-tos

A field's error — whether it appears while you type (the part editor checks as you go) or after a save the
server refused — is a small box FLOATING right under its input, never a line that pushes the form down:
`fieldError` inside `anchoredField` (`web/src/org-ui.ts`; `.cnpy-field-anchor` / `.cnpy-field-err` in
`trov.css`, its radius inline). `textField` does it for every text field; the token inputs, the invite row and
the part editor's pickers use the same pair. A how-to ("Where to get it") is written as lines: `1. …` steps,
then short notes; `howToHtml` (`web/src/integrations.ts`) draws the steps as a numbered list and each other line
as its own paragraph, so no how-to is one long block.
