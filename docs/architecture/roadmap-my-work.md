# Roadmap, sprints, My Work and Home

<!-- Moved verbatim out of CLAUDE.md (2026-10-07). This is the detailed reference; CLAUDE.md keeps only what applies to every change. Keep it current when you change the area. A reference to another section ("see Core invariant", "the Repo dashboard section below") now means another file in this folder — see the table at the bottom of CLAUDE.md. -->

## Roadmap & My Work — authored plan + stored projections, no live GitHub at render

The roadmap is two layers. **The plan** (narrative + sprints + timeline) is admin-authored via the
`update_plan` MCP tool (`update-plan` skill) → `write_plan`: a direct promote-class write, versioned
non-destructively into `plan` (singleton narrative) + `plan_versions` snapshots (`sprints_json`), over
the `sprints` table. **Sprints ARE the old milestones, renamed in place by 0025** — same rows, same
ids, plus `dates` / `summary` / `urgency` / `lead` / `domain` alongside the pre-existing `description`
(now rendered as markdown) and `phase`. Sprint `done` is set by a PERSON, never event-inferred: the plan
write may set it (admin), and ANY signed-in member completes a sprint with `POST /sprints/:id/complete` or MCP
`complete_sprint` — sprint writes are open to every member; only the whole-plan rewrite is admin-only
(`ingestion-gate.md` › Sprints). **When** it was completed is `sprints.completed_at` (0088): stamped by
`complete_sprint` and by `write_plan` moving a sprint to `done` (kept while it stays done), cleared by every move off
done (`set_sprint_active`, `write_plan`); "completed this week" (the weekly highlights) reads it — never `updated_at`,
which every plan write stamps on each sprint it lists. A status outside `SPRINT_STATUSES` is a `bad_request` at the
writer. `set_sprint_active(false)` holds its "never un-finish" no-op in the UPDATE itself (`status != 'done'`).
**The plan write is ONE batch** (`write_plan`): every sprint, the `plan` row and the `plan_versions` snapshot (taken in
SQL inside the batch, `SPRINT_SNAPSHOT_COLUMNS` — a test holds it to the table) land together or not at all; the
version is guarded — the plan row moves only from the version the call read, and the snapshot's insert fails the whole
batch when that did not take or the version exists — so two racing plan writes cannot both apply: the loser is a 409
`conflict` with nothing written.
**ONE overdue rule**: `sprintDueState(due, now)` in `shared/sprints-core.ts` — a sprint is due all of its
(local) due day and overdue from the day AFTER, "due this week" = today through 7 days out — read by the sprint
cards, the Roadmap's Timeline-tab dot / Now box / single NEXT UP (`nextSprintId`), the Timeline and My Work's ticket due dates.
**The narrative is Now / Next / Later, enforced at write** (the owner's call, 2026-10-18; no migration): every
writer gives THREE parts — `now`, `next`, `later`, each one paragraph (whitespace runs folded to a space), trimmed
and non-empty, with no "Now:" / "Next:" / "Later:" label of its own — and `write_plan` composes the ONE stored form
into the existing `plan.narrative` column: `**Now:** …\n\n**Next:** …\n\n**Later:** …` (`composePlanNarrative`,
zod-free in `shared/sprints-core.ts`). The rule is `planNarrativeParts` (same file), applied at the top of
`write_plan` for every caller — MCP `update_plan` (input `now` / `next` / `later`, `PlanNarrativeFields` in
`shared/sprints.ts`), Ask Trov's `update_plan` card (`PlanWriteInput`, so a bad one makes no card) and Trov's
accepted narrative proposal. An older client's single `narrative` string is accepted ONLY when it parses into the
three parts (`parsePlanNarrative`: `**Now:**`, `**Now**:` or a plain capitalised `Now:`, in order, Now first, none
empty — the run-together form written before the rule parses); free text is refused with "pass `now`, `next` and
`later`". It stays short — `PLAN_NARRATIVE_MAX` = 800 characters over the COMPOSED text (labels included, so the
parts get ~766). Every refusal (a missing / empty part, a part with its own label, both forms at once, over the
cap, an unknown sprint id) is decided before the first write, so it writes nothing: no plan row, no version, no
sprint. A narrative already stored still reads whole: the card draws the canonical (or run-together) form as the
structured box and anything older as plain markdown (below).

**Two vocabularies, one seam** (`shared/sprints.ts`): the DB keeps its column names, the DTO speaks the
product's words — `row.title` ↔ `view.label`, `row.target_date` ↔ `view.due`, `row.start_date` ↔ `view.start`
(0035), and `active` is DERIVED (`status === 'in_progress'`), never stored. **ONE sprint-date rule**
(`sprintDatesProblem` in `shared/sprints-core.ts`, zod-free): `start` and `due` are each unset (null / "") or a
REAL calendar day written `YYYY-MM-DD` ("Oct 17", `2026-02-30` refused), and `start <= due` when both are set —
enforced by `SprintCreate` (`POST /sprints`, which answers the rule's message as its 400 `error`, and MCP
`create_sprint`), `PlanSprintEntry` (`update_plan`), `create_sprint` and `write_plan` themselves (before the first
write; an update that omits `start` is checked against the STORED one), and the New sprint panel before it
submits. A refusal writes nothing. READS never validate, so a legacy non-ISO due still reads (Unscheduled on the
Timeline). `dates` is now only a display label: `sprintDatesLabel` (same file) shows the real span when a start
is set, else `dates` — used by the sprint card, the sprint screen, the queue's sprint groups and the artifact
sprint picker. The New sprint panel has native `<input type="date">` Start / Due (`.cnpy-date` sets
`color-scheme` per theme) and no free-text Dates field; the Timeline draws from `start`, else parses `dates`,
else the dashed two-week estimate. `update_plan`'s input and every sprint route body use the
DTO vocabulary; only `src/tools/` speaks columns. `GET /roadmap` and MCP `get_roadmap` read `get_plan`:
narrative + `sprints: SprintView[]` in target-date order, each with `progress: {closed, total, pct}`.
No live GitHub, no per-user token.

**Progress is TICKETS ONLY**, computed at read time by the ONE function `sprintProgress` in
`src/tools/sprints.ts`: `total` = the tickets in the sprint (native AND mirrored), `closed` = those set
`done`/`declined`, `pct` rounded; a sprint with none reads `0/0`. The GitHub issue counts travel
SEPARATELY as `SprintView.issues` (null without a cache row), so a mirrored ticket and its issue are never
summed into one number. The ticket half is a live D1 count; the GitHub half is a stored cache (`sprint_progress`,
keyed `sprint_id`), written as ABSOLUTE `closed`/`total` (so delivery order is irrelevant — the last
write wins) by two direct writers that count an issue-array ref by ONE rule (total = every issue in the array; closed
= the closed ones plus the ones that LEFT the repository — a `deleted` / `transferred` snapshot, or GitHub's 410 / 301
on the recompute's fetch; an issue with no snapshot, or a 404, stays in the total, open; an auth or other GitHub error
leaves the cache as it was): the webhook (event-derived, on issue events) and the `scheduled()`
cron backstop (`recomputeAllProgress`, run per org with that org's GitHub credential from
`resolveGithubCredential`, off the render path). `github_ref` is bare
(a GITHUB milestone number — GitHub's own vocabulary, kept deliberately — OR a JSON array of issue
numbers) resolved against the org's PRIMARY repository (`orgPrimaryRepo`, its `org_repos` row) — only by
those two writers, never at render.

**Your brief** (`DashboardData.brief?`, `shared/ai-core.ts` `AiBrief`) is what Trov WROTE for the person — now,
recently, what is next — by the AI pass's `brief.person` job (`src/ai/brief.ts`; `ai.md` › The brief), stored in
`person_brief` (0063, the last 5 versions). `getMyWork` reads the NEWEST row (`storedBrief`, `src/tools/mywork.ts`,
through `src/data/person-brief.ts` — plain D1, no model, nothing from `src/ai/`), so `/me/dashboard` and
`get_my_work` carry the same one — and the digest e-mail will (Phase E). The field is ABSENT under the AI read rule
(`ai.md` › The read rule: the org's AI switch off, or no Anthropic key on the deployment), nothing is stored, the
newest is older than `AI_STALE_DAYS` (7 days — never shown as current, owner ruling Q25), the stored row fails `AiBriefSchema`, or the person pressed "Wrong?" on that very
version (`aiItemRef.brief(generatedAt)`; the next version shows again); `state` is `capped` (the last brief, its
`resumesOn`, `upgrade` on Free) when the org's `ai_runs` are spent, `empty` for a version the pass wrote with no
model when nothing was left to say. A failed brief read never degrades the rest of My Work. `GET /me/dashboard`
also records `memberships.mywork_opened_at` (0063; at most one write an hour, never a model call; MCP's
`get_my_work` does not count) — a brief is written only for someone who opened My Work in the last 14 days or who
receives the digest. `LOCAL_AI_PREVIEW` replaces it with the sample on the screen under `wrangler dev` only, never
over MCP; the local dev seed stores a real one for AnyaL512 (`scripts/seed/brief-dev.mjs`). Absent = the screen
renders exactly as before.

**My Work** (`GET /me/dashboard`, MCP `get_my_work` → `getMyWork`) is a D1-only projection over captured
events AND over the ticket queue: three separate lists — `previousActivity` (summarized merged/closed PRs
where the person is the subject, 5 most recent), `todo` (their open assigned issues, 5 most recently
updated, each carrying its own stored summary), and `tickets` (their OPEN assigned tickets of BOTH sources —
`listAssignedTickets(…, { sources: "all" })`, each carrying `source`, since the screen renders no issue list
any more and a mirrored ticket reaches it only as a ticket — 6 most recently updated, with the sprint label,
plus `ticketsTotal`, the UNCAPPED count of that same rule, which the "N open" figure and the greeting use) —
built from `events` (+ `pr_summaries`, `issue_summaries`, `persons`, `identities`) and from `tickets` +
`ticket_assignees`, no live GitHub. `todo` is `listOpenAssignedIssues` (also the my_work digest's list, uncapped): each captured issue's LATEST
snapshot, kept when its `issue.state` is `open`, its `action` is not one that means it left the repository
(`ISSUE_GONE_ACTIONS`) and one of its `assignees[].login` is exactly one of the person's logins — all filtered in
D1 (`json_extract` / `json_each`), so only the person's open issues' raw JSON leaves the database, not every
issue ever captured (`test/mywork.test.ts` pins the rule clause by clause).
`todo` / `previousActivity` stay in the DTO for MCP `get_my_work`, where
a mirrored ticket's issue can therefore appear in both `todo` and `tickets` (`source: "github"` says so).
The SCREEN (`web/src/mywork.ts`, composed by `myWorkView`) reads its other tiles off their own slices: Your
sessions off `mwSessions` (`GET /feed?author=<me>&about=1&limit=2` — never the Feed screen's filtered `feed`; `about=1`
adds the session digests Trov wrote about me, `subject = me`, each drawn with the AI mark — Q30), Docs
you own off `mwDocs` (`GET /docs?fields=meta`, no bodies, stubs at `current_version = 0` skipped), Waiting in
Review off the sidebar badge's own counts (`triageCounts` / `requestCounts` over `state.badges` and any Review list
that has landed — My Work reads no queue), and every handoff count — Your sessions' pills and the library's
Queued handoffs cell (count + the newest: its row opens it; **Claim & copy** (`mwHandoffClaim`,
the owner's call 2026-10-15) copies it as a prompt inside the click, then claims it with a `sess_web_` session —
permanent, as on the handoff screen) — off `handoffsForMe`, the ONE
definition the sidebar badge uses too (pending and not past `expires_at` — a pending row past it reads as
`expired` everywhere, `handoffStatus` — recipient = me, self-sent included, `anyone` excluded;
`GET /badges` counts the same set in SQL, held to it by `test/badges.routes.test.ts`).
`person` resolves via the github `identities` row (`resolvePersonForLogin`, see Identity above); an
unmapped login yields an empty EVENT projection (`degraded:false`) — but the ticket list is read BEFORE the
identity fork and is keyed on the person HANDLE (`COLLATE NOCASE`, like `persons.handle`), so a person with
no GitHub identity at all (a Google-only filer) still gets their tickets; any D1 failure yields empty
`degraded:true` — never a 500. Completed PRs and assigned issues are each summarized ONCE, at capture time
(`tools/summarize.ts`: Anthropic Claude `claude-haiku-5-5` via `ANTHROPIC_API_KEY`, through the one model
client `src/ai/client.ts` — structured outputs over the Messages API, not a Cloudflare binding — emits one
JSON object, checked again by its zod schema — PR: title/what/why/impact; issue: title/summary/next_step; a
refusal or an answer cut off at `max_tokens` is no answer). On AI failure the **issue**
path writes a deterministic prose excerpt (`issue_summaries.summary`); the **PR** path
is structured-only (the prose `pr_summaries.summary` column was dropped in `0019`), so
its fallback is a content-less marker row (`model='excerpt'`, null structured columns)
that renders a "No summary recorded" placeholder. Stored as columns on `pr_summaries` /
`issue_summaries` and regenerable via Sync (a row is "done" only when
`model != 'excerpt' AND title IS NOT NULL`) — never truth, never generated at render.

**Your brief** (`DashboardData.brief?`, `AiBrief` in `shared/ai-core.ts`; `briefTile` in `web/src/mywork.ts`) is
a bento TILE — drawn ONLY when the dashboard carries `brief` and the person has not pressed "Wrong?" on it (off or no
key: the field is absent and the page is exactly its three tiles). With a key and the switch on, someone with NO brief
yet gets an `empty` one (`storedBrief`'s `emptyWhenNone`, `GET /me/dashboard` only — Q24), so the tile says when Trov
writes it; `capped` instead once the month's runs are spent. With it the bento is laid out by AREA
(`trov.css` `.mw-bento-brief`, `MyWorkLayout.bento`), each tile sized to what it holds and the whole closing as one
rectangle: Brief on the left (8 of 12 columns) beside three small tiles stacked in its height — Waiting in Review,
Docs you own, Queued handoffs (`libraryTiles`; Artifacts is not drawn here — the owner's call; the strip without a
brief keeps it) — sharing it evenly, none below its content (`grid-template-rows:repeat(3, minmax(min-content, 1fr))
auto`); then Your sessions beside Tickets for you (the wide slot, BR-OWNER-3). Short tiles beside the brief are the
point (the owner, 2026-10-16: a tall one there stretched the brief). The tiles are in that visual order, and the
entrance follows it. **Nothing in the
bento scrolls** (BR-OWNER-1/2): the rows size to what the tiles hold, and all of it is bounded. The brief is ONE
shape (`ai.md` › The brief; fixed boxes, `web-ui.md` › The AI kit); Tickets for you holds TWO rows in fixed boxes
(`MW_BESIDE_ROWS`; a title clamped to two lines) then "N more in the queue" (it opens the queue filtered to me), the
line's place and an unused row kept, every state (loading, empty, failed) in the same fixed body. The brief's parts
never stretch to the row. Below the 700px container breakpoint every tile is full width at its natural height,
stacked Brief, Waiting in Review, Tickets for you, Your sessions, then the rest (CSS `order`, the entrance's steps
with it). Without a brief: Tickets for you 7 | Your sessions 5, then the strip across the page (Waiting in Review,
Docs you own, Artifacts, Queued handoffs).

**My Work does not repeat Home, Repo or Review** (the wireframe pass, 2026-12-21, after the owner kept My Work beside
Home on 2026-10-18 instead of folding it into Home as a For you / Team switch): it is the PERSONAL page — the brief,
my tickets, my sessions, my docs, the handoffs left for me. The Repo tile is gone (Repo is the screen for it; Home
lists the repositories) with its `mwRepoTab` state. The review list with its own Promote / Ratify / Reject is gone
too: Review is where verdicts are given (`web-ui.md` › Review, the one place for every verdict). In its place
**Waiting in Review** is one line — "‹N› waiting for a verdict", then the kinds with something waiting ("5 doc changes
· 4 decisions · 2 prompts · 11 unplaced") — whose link opens Review; it is a skeleton until a count is known, never a
guessed 0. Ready: Now / Recently (each a sentence and its sources) and Next — rows that are real items
(Failing = the app's failing mark, Overdue = the danger mark, Due soon = the warning mark, Handoff = an arrow, a
ticket = its `#N`; one of each, three at most), the title
the item's own and linked to `cites[0]`, the model's one muted "why" — over a footer with the "Written by Trov"
byline and the thumbs-down "Wrong?" at the bottom right. Now, Recently and Next are ALWAYS drawn, an empty part
saying "Nothing new." in its slot. Empty: "Trov writes your brief after your next push or when something is
assigned to you. It reads your sessions, pull requests, tickets and handoffs." Capped: the last `now`, then the
allowance line (`web-ui.md` › The AI kit). "Wrong?" hides it for the person. `get_my_work` carries the same `brief?`.

## Roadmap intelligence (Phase D; `ai.md` › The Roadmap)

- **Forecast** — `SprintView.forecast` on every sprint read (`sprintForecast`, `src/tools/sprints.ts`): ARITHMETIC,
  never a model — tickets closed per day since the start day (day 1), carried over the open ones, against the due
  day (`projected`, `daysLate`). Null for a sprint not active, with no start, or with nothing closed yet. The card
  says "At this pace, done Nov 2, 3 days late" with no AI mark.
- **Sprint notes** — `SprintView.note?`: one line Trov wrote about an ACTIVE sprint (its tickets, the PRs they link,
  the week's entries naming them), with its cites, byline and "Wrong?" (which hides it for that person on the
  Roadmap, `/sprints` and MCP's `get_roadmap` / `list_sprints` / `get_sprint` alike). `org_insights` (0065), present only under
  the AI read rule (the switch on and a key); at the month's cap it is the last version with `state: "capped"`, and
  the card adds the AI kit's capped line (so does the drift).
- **The sprint page** (`#sprints/<id>`, `sprintScreen` in `web/src/sprints.ts`) draws the SAME forecast and note as
  the sprint's Roadmap card — the same fields of `GET /sprints/:id` (`get_sprint`, as MCP reads it) through the same
  pieces (`forecastLine`, `sprintNoteBlock`) — under the progress bar, rising with the page; none for a done sprint.
  "Wrong?" there leaves by the kit's exit as on the Roadmap (Q39).
- **Drift** — `PlanView.drift?`: one sentence on where the merged work went against the plan, with the theme shares
  the SERVER counted (`shares`, `windowDays`), in the Trov button's dialog (below).
- **Suggestions** — `PlanView.suggestions?` (cookie `GET /roadmap`, admins only, never MCP): a sprint draft (2–4
  sprints over the backlog, offered when ≥8 open tickets sit outside every sprint and none is active) and the weekly
  narrative proposal. Accept runs `create_sprint` + `set_ticket_sprint` or `write_plan` AS that admin; nothing is
  written before. Nothing here sets a sprint or ticket done.
- **"What's happening"** (`planNarrativeBlock`, `web/src/render.ts`): a narrative that parses is a STRUCTURED box
  (`planNarrativeBox` in `web/src/roadmap-ai.ts`, trov.css `.rm-nnl`) — three rows, each its label (Now / Next /
  Later, the card's label face) beside its text (the part's markdown through `renderMarkdown`, blocks flattened),
  hairlines (`var(--border)`) between them, tokens only so both themes read. One that does not parse (a free-text
  narrative from before the rule) is drawn as plain markdown, as before; an empty one keeps the empty layout. A
  narrative proposal in the Trov dialog draws the same box a size down (`.rm-nnl-sugg`); a legacy `{ narrative }`
  proposal that does not parse is not drawn (it cannot be accepted either).
- **Where they show** (the owner's call, 2026-10-18): the suggestions and the drift are NOT in the page's flow (they
  pushed the narrative and the sprints around). The narrative card's head has a Trov button (`roadmapTrovButton`:
  the mark, "Suggestions", their count, a dot while a suggestion waits for a decision) that opens them in a dialog
  (`roadmapTrovDialog`, `state.rmTrovOpen`; Done, ×, Escape, the backdrop or a route change close it). Each
  suggestion is the AI kit's box with what it proposes inside it; the drift is a tinted box like it. A sprint card's
  note stays on its card.
- With a field absent each piece renders nothing and the Roadmap is byte-for-byte what it was
  (`test/render.ai-absent.test.ts`, `test/render.roadmap-ai-real.test.ts`) — but for one attribute that is not AI's:
  the Narrative tab's `<main data-morph="roadmap:narrative">` (below).
- **Motion** (the app's own; `web-ui.md` › A row leaving a list): the Narrative tab is `data-morph`ed (patched in
  place; the Timeline is still rebuilt), the cards are a keyed list (`data-morph-list`, `s:<id>`) that rises with the
  entrance (`.cnpy-stagger`), the drift rises (`.cnpy-rise`), the forecast and note come with their sprint card. A
  card an Accept / Dismiss took — and a note or the drift "Wrong?" took — is Review's `.cnpy-rv-row`: `data-verdict`
  + `inert`, collapsing over `AI_EXIT_MS` (= `REVIEW_EXIT_MS`), then not drawn (`state.ai.leaving` / `decided` in
  `ai-actions.ts`, which only HIDE rows of the read). The write goes on the click; a failure puts the card back with a
  toast — a 400's own `message` as the server wrote it (the writer's refusal, e.g. "that sprint draft is not one Trov
  can create"; Q21/Q40), a 403 `off` (the AI read rule: the switch off or no key) "Trov's AI is off for this
  organization, so nothing was changed. An admin can turn it on in Org settings › AI." (`AI_OFF_REFUSAL`), else
  "Couldn't do that. Try again." (`refusalText`, `ai-actions.ts`); the Roadmap is read again once no card is collapsing (one read for several). Reduced motion: gone at once.
  **An Accept in the dialog is NOT optimistic** (the owner, 2026-10-18: "not just change the modal to have nothing
  and then forcing me to reload"): its writers take seconds (a draft creates sprints and moves tickets one by one),
  so the card stays, its Accept disabled and saying what it does ("Creating 3 sprints…", "Updating the
  narrative…"), until the server answers. Then the dialog closes by its own exit (`closeRoadmapTrov` → main.ts
  `confirmOut`) when no other suggestion waits in it — else the card collapses out by the kit's exit — the Roadmap
  is read again (`decided` hands the read back), and once it lands what the Accept changed rises in with the app's
  one-shot `.cnpy-flash` (`state.rmRise`, `RM_RISE_MS` in `web/src/sprints.ts`, at a negative delay so a repaint
  joins it): the narrative's box, or the sprint cards a draft created (only those). A Dismiss stays optimistic and
  closes the dialog at once when it took the last suggestion. Reduced motion: nothing moves, same result.
  Off the Roadmap (a theme proposal on Repo) the kit's busy path is unchanged. Tests: `test/render.roadmap-ai.test.ts`
  (markup, CSS), `test/render.roadmap-ai-exit.test.ts` (the controller).

## Home — the org's front page (`#home`; the design `Trov Overview v2`)

Home is its own screen, first in the sidebar, beside My Work (which stays as it was; the owner, 2026-10-18), and it is
where the app opens: signing in, an empty or unknown hash (`hash.ts` falls back to it), leaving the guided setup
("Open Trov" / "Skip setup" → `goHome`, Home standing behind the card while the setup runs) and leaving Platform. Markup in
`web/src/home.ts` (pure), props in `web/src/home-view.ts` (`homeProps`), state `state.home` (`HomeUi`). ONE order,
never reordered: the headline and the status line → Needs you → the search-or-ask bar → Repositories · Roadmap →
Activity → Latest beside Team. Home is the TEAM's page plus what needs the viewer; it repeats nothing of My Work (the
For you column is gone, 2026-12-21: the viewer's tickets are My Work's, and only the late or unstarted ones are in
Needs you). One centred column, `--frame-home`; titles, row icons, the cards and the bar's own box
share one left and right edge (a row's hover bleeds 10px past it; the bar's ring sits outside it). In a Sample workspace
(`organizations.md` › 1e) one line comes first, above the headline: a "Sample data" mark and "Delete this workspace
anytime in Org settings." (`sampleNote`; `HomeProps.sample`, from `MyOrg.sample` / `OrgMeResponse.sample`).

- **Its one server read** is `GET /home` (`src/tools/home.ts`, `HomeData` in `shared/home-core.ts`), D1 only, `tz` =
  the viewer's minutes east of UTC (a bad one is a 400, a failed read a 503 `{ error }`): `HOME_DAYS` (180) local days,
  each counting tickets done (`TICKET_DONE_EVENT_SQL`: a history row to `done` whose ticket is still done, a ticket
  once a day — the weekly mail's rule too, `tickets.md`), handoffs claimed
  (`handoffs.claimed_at`), doc versions promoted (`doc_versions.promoted_at`, 0077_home) and sessions recorded (Feed
  entries agents wrote, `origin` agent — Trov's digests are not sessions); the team (every member, what each is on —
  their newest ticket in progress or testing, else their newest entry — and when Trov last saw them: an entry, a
  ticket move, a handoff sent or claimed, an MCP token used); the repositories with their last captured push (a push
  with no repository named is the primary's); open tickets in no sprint (backlog); and Triage — what nobody has
  picked up, `UNPICKED_TICKET_SQL` (native, `submitted`, no assignee; the badge's and the digest's rule) — with its
  oldest. **Never guess**: promotions were not timed before 0077_home, so a day before the org's
  `promotions_timed_at` (NULL = since the org's creation) is `docs: null`, and a window holding one is "—"
  (`homeSum`); "No pushes yet" is said only of the primary, whose pushes are captured.
- **Everything else is a read the app already has**: My Work's DTO (the viewer's late or unstarted tickets), Review's
  three reads (doc changes, drafted decisions, `GET /proposals/requests`) and Unplaced (`triageCounts`), the handoffs (`handoffsForMe`), the sprints (`sprintDueState`), the Repo dashboard's facts (a failed
  or down production app, a red environment, a host whose connection is `error` / `revoked`), `GET /github` (every
  member may read it: suspended or uninstalled), the newest Feed entries (`GET /feed?limit=5`) and Ask's on/off
  (`loadRelayAsk`).
- **Needs you** (`needsView`, `needRows` / `pickNeeds`), a LIST in the page under the status line (it was the status
  line's popover until 2026-12-21; the wireframe's "inline, not behind a popover"). Each row is its kind's icon (or,
  for something failing or late, a status mark), a title, ONE line of meta (what and where, who or whose agent
  proposed it, how long ago) and ONE button that goes to the right place: Review ON the item for a doc change, a
  decision, a prompt or an artifact (`openReviewItem`, `prompt:`/`art:` ids included — Review then opens the page
  where a prompt is published or an artifact ratified), the handoff (`openHandoff`; claiming is the handoff page's),
  the ticket (`openTicket`), Repo, the sprint, Triage, Unplaced, or Fix for an admin. Order: failing first (a failed /
  down app, a red environment, and for an ADMIN a broken connection) — never behind "N more" — then what waits on the
  viewer: Review's items one by one (a group of pages, an import's or one agent's, is ONE row as in Review; the kinds
  take turns so five rows show a doc change, a decision, a prompt and an artifact before a second of any; Unplaced
  one row for all of it), the handoffs left for them, their tickets whose sprint is overdue or that are assigned and
  not started; then an overdue sprint, then Triage with no assignee. Five rows at most (each kind a share: three from
  Review, two handoffs, two tickets, spare places to what is next), then one link per place the rest live ("23 more in
  Review", "2 more in Relay", "1 more in My Work"). A MEMBER gets a connection as a calm row ("Repo updates are
  paused"), no action, no red. The status line is one quiet line: the first failing title and how many things need
  the viewer (every ITEM, so a group's pages and Unplaced count what they hold: the rows plus the "N more"), or "All
  clear · nothing needs you", in which case no list is drawn. The headline is picked from the same facts (on fire, all
  quiet, a new org, or a greeting), moving per visit. All three are a skeleton until every read they are built on has
  landed (`homeHeadLanded`, pure; the list's skeleton draws as many rows as the counts already known say wait, none
  when they say nothing does), then hold — the latch (`home.headReady`) is set by `refreshHome` before the reads go
  out again, or after `HOME_HEAD_WAIT_MS` (5 s) so a read that never comes back never keeps them a skeleton; the props
  builder never writes it. (`HomeUi.attnOpen` and main.ts's `homeAttn` acts and Escape layer are left, unused, for
  a later cleanup of the shell's shared lines.)
- **Two lists, Repositories and Roadmap**, side by side from a laptop's width (`.hm-cols`, 320px minimum each), one
  under the other on a phone.
- **Fresh**: every visit reads all of it again (`refreshHome`), and so does every minute while Home is on screen and
  the tab is visible — not while the bar is in use (its dropdown would move under the keyboard). Each loader keeps what
  is on screen while it reads.
- **The bar**: Search runs quick search as you type (120ms after a key, the one in flight aborted) into a dropdown
  (↑ ↓, ↵, Tab flips to Ask Trov, Esc); empty, it offers Jump to. Ask Trov (only while Ask is on for the org and the
  person) posts a NEW Ask thread in the org's default mode and streams the answer under the bar with Ask's own
  contract — the byline, the cited items, Wrong? with Ask's three reasons (`POST /ask/messages/:id/wrong`), and
  Continue in Trov (`#ask/<id>`). The answer's words are drawn by Ask's own escape-first renderer (`answerProse`,
  `ask-md.ts`: the parser and inline pass the conversation draws with), never the doc renderer: HTML a model wrote
  is text, an image it wrote is a link that loads nothing, and a cited item is its title as text (`refsAsText`). A
  stream that closes with no `done` is an error ("The answer stopped before it
  finished.", as Ask's `failTurn`), the words so far kept above it. ⌘K on Home focuses the bar, not the sidebar's box.
- **Activity**: 7D / 30D / 90D (`segmented()`), each card the range's sum, its delta against the range before (more is
  green, fewer amber, the same muted) and one bar a day (a week on 90D). A figure not known is "—" and its card a
  ghost; the read failing says so with Try again.
- Tests: `test/home.test.ts` (the read), `test/render.home.test.ts` (the page).
