# The feed brief, FTS query engine and quick search

<!-- Moved verbatim out of CLAUDE.md (2026-10-07). This is the detailed reference; CLAUDE.md keeps only what applies to every change. Keep it current when you change the area. A reference to another section ("see Core invariant", "the Repo dashboard section below") now means another file in this folder — see the table at the bottom of CLAUDE.md. -->

**The feed brief** (`0034_feed_brief_artifact_cap`, spec `docs/superpowers/specs/2026-09-26-feed-brief-design.md`). A
feed entry has two readers. `summary` is the one-line title; `brief` (optional, 1–2 plain sentences,
`FEED_BRIEF_MAX` = 280 characters, over it is a validation error that writes nothing) is the problem solved
in product words, for PEOPLE; `body` is the agent record. The Feed screen's header switch **For reading**
(default; title + brief + artifact chips, no body — an entry with no brief is title-only) / **For agents**
(the full body) is client-side, saved per browser as `trov.feedView`. `get_feed` returns both, and
`query`'s assembled feed body leads with `Brief: …`. The Feed screen has the Roadmap Narrative's two columns — ONE shared
helper, `asideColumns` (`web/src/ui.ts`; CSS `.cnpy-cols-page` / `.cnpy-cols` / `.cnpy-cols-aside`: a 360px aside,
sticky at the page's own top padding `--cols-pad-top`, one column under an 880px page; not the sidebar's
`.cnpy-aside`) — with a two-box aside: **This week**, over `GET /feed/stats?days=7&tz=<minutes east of UTC>`
(`src/tools/feed-stats.ts`, DTO `shared/feed-stats.ts`; session cookie; `days` 1–30, `tz` ±840, else 400; a
failed read is 503 `{ error }`, never a 500): `{ days: [{date, count}], total, people, topTags, topAuthors }`
over the WHOLE team in the viewer's LOCAL days (UTC when `tz` is absent), every day listed so a zero is a
true zero — two statements, loaded on entering the Feed, never on a filter change; its tag and author chips
apply the Feed's own `setTag` / `setAuthor` filter (as does the plain-language filter when the org's AI is on: the
header's Filter menu opens on "Describe a filter", whose typed sentence sets Author, Tag and Time, with a
"Filtered: …" line and Undo above the entries — `ai.md` › The plain-language filter); and **Waiting on review**, the Review queue from the
boot-loaded proposals + draft ADRs as `reviewHeadsFromReads` heads (no diff), each row `mwOpenReview`. The `record-session` skill always writes a brief; the
body's soft target is ~2,500 characters. Pre-0034 entries were filled once by
`scripts/backfill-feed-briefs.mjs` (local, Gemini, dry run by default, `--apply` only `WHERE brief IS NULL`).

## Tags — ONE list per organization (`0056_org_tags`, phase 1)

Each org has its own tag list (`org_tags`: `name`, a one-line `description`, a `color` from
`shared/tags-core.ts` `TAG_COLORS`, `starter`, `retired_at`, `merged_into`). It starts as the six STARTER tags
(`STARTER_TAGS` = the names of `shared/vocabulary.ts` `TAGS` and `0002_seed_vocab.sql`): 0056 seeded them for
the orgs that existed, `createOrg` (`src/orgs/repo.ts`) seeds them for a new one, and `tagRows` gives them to
an org that has NO row at all (one a pre-0056 Worker created). **Phase 1 puts tags on feed entries, docs and
decisions** (`entry_tags.entry_type` = `feed` / `doc` / `adr`; ids: the entry's number, the doc's slug, the
decision's number). Tickets, artifacts (`area`) and prompts (free-text tags) are untouched — phase 2.

- **Stored by NAME.** `entry_tags(org_id, tag, entry_type, entry_id)` holds the tag's name; 0056 rebuilt the
  table without its reference to the global `tags` table (which stays, unread: it names the starters) and
  added NO reference to `org_tags` — what may be stored is the gate's rule and `setItemTags`'s, so the Worker
  from before 0056 keeps working. A name is lowercase letters, digits and hyphens, ≤ 32 (`normalizeTagName`).
- **Only an org ADMIN changes the list** (`src/tools/tags.ts`, each `requireRole(ctx, "admin")` with an
  `org_admin_audit` row `tag.*` in the same batch; cookie routes in `src/tags/routes.ts`, which refuse any
  request carrying an `Authorization` header — NEVER MCP): `addTag`; `editTag` (rename and/or description,
  colour — a rename rewrites `entry_tags` in the batch, so every tagged item stays tagged, and moves every
  `source = 'model'` row and `org_tag_runs` with it, so Sift's credit and a run's Undo survive; a starter may be
  renamed); `mergeTag` (the source's items move to the target, the source is retired with
  `merged_into`, and an agent that still sends it gets the target — followed to the end of the chain, and when the
  target has since been RETIRED the agent's tag is suggested as that target (the tag its items carry), never as the
  empty merged-away name; a starter cannot be merged away);
  `retireTag` (soft: stays on what has it, can no longer be picked, name stays reserved; never a starter) and
  `restoreTag`. Nothing is hard-deleted.
- **The plan caps the list**: `tags` in `PLANS` (`plans.md`), `requirePlan(ctx, "tags")` on add, restore and
  accepting a suggestion (402 `plan_limit`). Live tags count; retired ones do not.
- **Suggestions** (`org_tag_suggestions`): one row per ITEM and suggested tag — `source` (`agent` now; `model`
  later, issues #154–#158), `state` (`open` / `accepted` / `dismissed` / `superseded`), nullable `confidence`,
  `reason`, `model`, `prompt_version`, who suggested and who resolved. A suggestion is never the tag itself:
  the item's tags are `entry_tags`. Phase 1 writes only agent rows — a tag the gate could not use
  (`ingestion-gate.md`). `listTags` groups the open rows whose tag is NOT live by tag text (who sent it, on
  what, how many, a look-alike on the list) — admins only. `resolveSuggestion`: **accept** (the tag joins
  the list — or is restored — and every item that carried it gets it), **map** (`into` an existing live tag:
  the items get that one; rows are `accepted` with `resolved_to` = it), **dismiss** (nothing tagged; a later
  use is a new suggestion). Adding or renaming a tag TO a suggested name settles those rows the same way.
- **Any member** reads the list (`GET /api/o/:slug/tags` → `TagListDTO`: tags with per-type counts, `used`,
  `cap`; suggestions `[]` unless admin), one tag's page (`GET /tags/:name` → `TagPageDTO`: feed entries, docs,
  decisions, newest 50 each, what it is seen with, who writes about it — authors across the three types, a doc
  counting for its last editor — and Jev's share: an item a run added the tag to carries `jev` { confidence,
  reason, at } from its `source = 'model'`, `accepted` provenance row while it still has the tag, and
  `jev_added` counts them all) and sets one item's tags
  (`POST /item-tags` `{ type, id, tags }` → `setItemTags`: an authored, direct write; each tag must be live or
  already on the item, at most 12). Reads answer 503 `{ error }` on failure, never a 500.
- **Agents** read the list with MCP **`list_tags`** (live tags + descriptions) and can only USE it.
  `get_feed` (MCP and HTTP) returns each entry's `tags`; `GET /doc/:slug` the doc's.
- **Its name on screen is Sift** (the owner's call, 2026-10-14): every screen, flash and release note says
  *Sift* — "Added by Sift", "Sift checks…", "Sift rates it a fit (87%)" — and never the model's own name. The
  legal pages name the provider, **TypeSafe AI**, because the privacy policy must name who receives the text
  (not the model). Code identifiers (`jevCell`, `jev_checks`, the reserved `jev` handle on provenance rows)
  are internal and keep the name.
- **What a tag can be ON** (`TAG_ITEM_TYPES`): a feed entry (its number), a doc (its slug), a decision (its
  number) and — since #166 — an **ARTIFACT** (its slug). An artifact already carries one `area` from the six
  starter words, pinned by a CHECK in `0030_artifacts`; its tags sit BESIDE that, exactly as a doc's tags sit
  beside its `section`. The area is the drawer it is filed in; the tags are what it is about, and they cross
  drawers. So artifacts reuse `tag.fit`'s own question, bands, threshold and eval set — nothing was invented to
  judge one. **Only an ORG-visible artifact** is tagged, suggested about, or named on a tag's page (`visibility
  = 'org'` in every statement: the write's `ITEM_EXISTS`, Sift's `ITEM_ROW` / `ITEM_SNIPPET` and both candidate
  reads, the tag page's list, its people and its suggestion join) — a private one would have its title shown to
  people who cannot open it. The library and an artifact's own page carry `tags` beside `area`
  (`ArtifactSummaryDTO.tags`), and the tag's page lists them under Artifacts. The router already marked
  `card:tagfit:artifact:<slug>` on every save, so a new artifact is asked about on the next tick.
  Tests: `test/artifact-tags.test.ts`.
- **Tagging existing items — Jev ADDS the tag** (issues #154–#158, #166; the run `src/ai/sift.ts`, through the `tag.fit` kind's provider — the Jev provider
  `src/tools/classify.ts`, handed out by `src/ai/client.ts` —; the rest `src/tools/tag-fit.ts`; `ai.md`).
  When an admin adds a tag (or accepts a suggested one), and on "Find items", Trov asks a model which of the
  org's EXISTING items fit it, and **adds the tag to each item it is sure fits** (≥ `FIT_APPLY`, 0.85) and **suggests
  it** for each it is less sure about (≥ `FIT_SUGGEST`, 0.60, below 0.85) — an `open` model row in
  `org_tag_suggestions` with the run's `run_id`, listed on the tag page's **To review** tab (`TagPageDTO.review`,
  surest first) and counted on the Tags tab (`TagListDTO.review`, "N to review"). Any member settles one
  (`settleFitSuggestion`; `POST /api/o/:slug/tags/:name/review/add|dismiss` `{ type, id }`, cookie only): **add**
  puts the tag on the item and marks the row `accepted` BY THAT PERSON (so it is theirs — never "Added by Sift",
  and no run's Undo takes it; `ITEM_TAGS_MAX` holds), **dismiss** marks it `dismissed` (no later run asks again).
  Undo withdraws the run's open suggestions too (`undone`), and a new run supersedes the tag's open ones. The model
  is **TypeSafe AI's Jev** (`POST https://api.typesafe.ai/v1/systemone`, `TYPESAFE_API_KEY`), a NON-generative
  decision model: ONE request per candidate item, the item's text as `state` and one `noul` (yes/no) question keyed
  `fits` with `criteria` built from the tag's name and description, at most 4 in flight. Its answer is a
  probability: "fits" at 0.5 or more, the confidence that probability. Summaries are on Anthropic (`ai.md`).
  - **A deliberate exception to #154's "suggestions, never actions" — the owner's call (2026-10-14)**: no review
    step. It is SCOPED: only a run an ADMIN starts (adding a tag, accepting a suggested one, Find items), only with
    the org's switch on, only that org's items, and it only ever ADDS that one tag — it never removes or changes
    anything else. Every other rule holds: never on a render path (the route starts the run and hands its work to
    `waitUntil`); a fixed set of answers (a `noul` must be a number 0–1, anything else is no judgement); metered
    (`jev_checks`, one per request, `plans.md`). A run refused for a switch names WHICH one (`startTagFit`):
    `org_off` — the organization's AI switch ("…An admin turns it on in Org settings › AI.") — or `off`, Sift's own
    on the Tags tab ("Sift is off. Turn it on above, in Tags, first.").
  - **Provenance**: each tag a run adds keeps an `org_tag_suggestions` row — `source = 'model'`, `confidence`,
    `reason`, `model` (the version Jev reports, e.g. `jev-1.13.0`), `prompt_version` `jev-fit-1`, `state =
    'accepted'`, `resolved_by = 'jev'` (a reserved handle) and the run's `run_id` — written in the SAME batch as
    the `entry_tags` row (`INSERT … WHERE changes() > 0`, so a row exists only for a tag the run really added).
    One `tag.fit` row in `org_admin_audit` per run (counts only).
  - **The way back**: `POST /api/o/:slug/tags/:name/undo-run` (admins, cookie; `undoTagFit`) removes EXACTLY the tags
    that run added and that are still there — never one a person or another run added — marks those rows
    `undone` and the run `undone_at`, audited `tag.fit.undo`. A PERSON taking a tag off one item (`setItemTags`)
    marks a run's row for it `removed` in the same batch. A later run skips an item whose row is `undone`,
    `removed`, `dismissed` or `open`, so it never adds a tag back that someone took off.
  - **The reason is Trov's EVIDENCE, never the model's**: Jev writes no text, and #157 shows no suggestion without
    a reason, so the reason is the full-text snippet around the match that made the item a candidate
    (`evidenceOf`: `Mentions “…session cookie…”`, scrubbed like the excerpt) — or "Matches the tag's description"
    when the match left no usable snippet. A TOPPED-UP item (below) matched nothing, so its reason is the model's
    score said as such: `Sift rates it a fit (87%)` (`scoreReason`). Nothing is invented, and no quote is faked.
  - **Too few matches → top up** (`TOP_UP_TO` = 20): a tag with no description, or words nothing uses (`desktop`),
    found nothing to judge. When the keyword search yields fewer than 20, the newest other items (not tagged, not
    dismissed or open for it) fill the list up to 20, so Jev — the part that understands meaning — judges them.
    `CANDIDATE_CAP` stays 60 and the bands 0.85 / 0.60. With nothing at all (an empty org) the run ends with
    `candidates = 0` and no call, and the row says "Nothing in this organization to check yet." The New tag modal
    says a plain description helps Jev find the right items; it is never required. Its "Find the items that fit it
    now" switch (on by default while Jev may look) sends `scan: false` on `POST /tags` when turned off: the tag is
    added and no run starts (`fit: "skipped"`); Find items on its row looks later.
  - **Live progress**: the run writes `candidates`, `calls`, `checked` and `added` on `org_tag_runs` AS IT GOES —
    one small UPDATE per answer (≤ 60), and each confident "fits" adds the tag the moment it is answered.
    `GET /api/o/:slug/tags/:name/run` (admins; `{ run: TagRunDTO | null }`) is the cheap read the Tags tab polls.
  - **Errors** (`jevClassifier`): a 422, a body that is not JSON, a bad answer, a timeout (10 s) or a network
    error → no judgement for that item, the run goes on; a 429 or 529 → one retry after 1.5 s, then the run stops;
    a 401 or any other status → the run stops (`failed`). Nothing surfaces to a person.
  - **Not confirmed from TypeSafe's docs** (so the client is conservative): a maximum number of questions per
    request, a maximum `state` size, rate limits and pricing are not documented. Hence one item and one question
    per request, at most 4 at once, and states of at most ~600 characters (title ≤ 200 + excerpt ≤ 400).
  - **Consent**: TWO switches, both needed. Sift's own — `org_ai_settings` (kind `tag.fit`), OFF by default, an
    admin's switch in Org settings › Tags (`PUT /api/o/:slug/tag-settings`, audited `ai.enable` / `ai.disable`) —
    and the organization's AI switch (`orgs.ai_automation`, Org settings › AI), which covers every AI feature.
    Either off, or no `TYPESAFE_API_KEY` → nothing is sent (`startTagFit` answers `off` / `no_key`); both are read
    in one statement (`siftSwitches`) before EVERY request, so turning either off mid-run stops the next call. The
    Tags tab says so when it is the org's switch (`TagAiDTO.org`: "Trov's AI is off for this organization").
  - **What is sent** (to TypeSafe AI only): the tag's name and description (in the question and its criteria), and
    per item its title (≤ 200) and an excerpt of ≤ 400 characters (topped-up items alike) (`excerptOf`: code blocks, inline code, link targets, URLs, markup and anything shaped like
    a credential removed). Candidates are picked WITHOUT the model: the org's own FTS (`feed_fts`, `docs_fts` —
    live docs —, `adrs_fts` — not rejected) over the tag's name and description words, items that do not carry
    the tag and that no one has said no to (no dismissed, open, undone or removed row), newest first, at most 60,
    one request each. Every
    statement binds the org; another org's items are never read.
  - **Runs**: `org_tag_runs`, ONE running row per tag (`busy` otherwise; a row running for 15 minutes is let go).
    A run that is still going cannot be undone yet (409 `run_running`). `GET /tags` gives an admin `ai` (switch,
    key, allowance) and `runs` (per tag: its latest run).
  - **Agents' suggestions are separate and unchanged**: an AGENT's unknown tag (sent on a feed entry through the
    gate, `recordTagSuggestions`) still waits (`open`) for an admin to approve, map or dismiss it. They are drawn
    as suggested rows at the top of the tag list (`web-ui.md` › Tags).
  - **Sift on NEW items** (Phase C, `src/ai/sift-items.ts`; `ai.md` › Jobs): when a doc is PROMOTED the router marks
    `card:tagfit:doc:<slug>` (an artifact's `card:tagfit:artifact:<slug>` too — artifacts carry no tags yet, so its
    card is written with no request; a feed entry is not marked for it). The AI pass then asks Jev ONE request about
    that item: Sift's own question (`fitQuestion`, the same words a run sends) once per ACTIVE tag the item does not
    carry and that nobody said no to on it (`itemFitInput`: no `dismissed`, `open`, `removed` or `undone` row — the
    same rule as a run's candidates), the tags whose words the item's text matches first, at most
    `NEW_ITEM_TAGS_MAX` = 60 (Jev answered 60 questions in one request, live). The state is what a run sends: the
    title and the 400-character scrubbed excerpt. Each answer goes through the SAME bands and writer as a run
    (`fitBand`, `storeFit`): ≥ 0.85 ADDS with provenance, 0.6–0.85 SUGGESTS, below nothing; never more added than
    `ITEM_TAGS_MAX` allows (surest first). Each tag it touched is recorded as a ONE-ITEM RUN of that tag
    (`storeNewItemFit`: `org_tag_runs`, `done`, 1 candidate, `started_by` the pass's `system`, one `tag.fit` audit
    row naming the item), so the Tags tab shows it as that tag's latest run and its Undo takes exactly that tag off
    that item. Both switches hold (the pass serves an org only with its AI switch on; the job reads `siftSwitches`
    and sends nothing with Sift's off); metering is the pass's (`ai_suggest`, `jev_checks`); the reason is the
    item's own words around the tag's (`evidenceOf` over the org's FTS), else Sift's score. Prompt version
    `jev-fit-items-1`. Eval set: `test/ai-evals/tag.fit/`.
  - Not built: the content-hash cache of #155. (The rates in Platform of #158 ARE built: `ai.md` › Rates per kind.)
- Screens: `web-ui.md` › Tags.

**Importance** (`FeedRow.importance?`, `0060_ai_importance`; `ai.md` › Jobs › `feed.importance`): how much an entry
matters as Sift rated it — `routine`, `notable` or `breaking` — a COMPUTED fact the AI pass writes on `feed.importance`
(and on `pr_summaries.importance` for a merged PR; My Work's `MyWorkPr.importance`). `get_feed` (the Feed and MCP)
carries the key ONLY when the column is set: an unrated entry has no `importance` at all (`withImportance`), never a
guessed `routine`. The Feed draws a quiet mark in the byline after the time and tags — notable an accent dot,
breaking an amber triangle, each with its word and a tooltip saying it is Sift's rating and not official
(`importanceMark`, `web/src/marks.ts`) — and NOTHING for routine or unrated, byte for byte
(`test/render.feed-importance.test.ts`). The mark has no motion of its own: it enters with its row (the Feed's
`.cnpy-stagger` entrance, on a route change only, off under reduced motion), so a rerender never replays it.
`LOCAL_AI_PREVIEW` merges two rated agent entries (`feedImportanceFixtures`)
into `/feed`; the dev seed rates a few entries and PRs. A stored rating is a RECORD, not a computed surface (owner
ruling Q32): it keeps showing — the Feed's mark, `get_feed`, the daily e-mail's "Also" — with the org's AI switch
off or no Anthropic key; off only stops NEW ratings (`test/ai.records-off.test.ts`).

**Reading by importance** (#164; `get_feed`'s `importance` / `order`, `GET /feed?importance=&order=`,
`test/feed-importance-read.test.ts`). The Feed's Filter menu carries two more groups, both the SERVER's (each
change refetches), both a plain column read — so both work with the AI switch off, exactly as the mark does:

- **Importance** — `Everything` (the default, no narrowing), `Notable or breaking`, `Breaking only`
  (`FEED_IMPORTANCE_FILTERS` / `importancesFor`, `shared/ai-core.ts`). Each option but the first returns ONLY
  entries Sift rated, so the unrated are never swept in: unknown is not routine. There is deliberately no
  `routine` option — alone it would read as "the unimportant ones" while saying nothing about the unrated,
  which outnumber them. It counts as an active filter on the Filter button, and `feedFilterClear` clears it.
- **Order** — `Newest first` (the default and the plain order) or `Breaking and notable first`
  (`FEED_ORDERS`): breaking, then notable, then routine AND unrated together in time order, unranked, because
  nothing knows where an unrated entry belongs. Time is still the tiebreak, so the order is total and a page
  never shuffles between reads. Ordering hides nothing, so it is NOT counted as an active filter and
  `feedFilterClear` leaves it as the person set it.

Both are validated at the route (`isFeedImportanceFilter` / `isFeedOrder`): anything else is IGNORED, not
refused — the Feed draws, in its plain order. MCP's `get_feed` does not take either; they are the screen's.

**Entries written by Trov** (`FeedRow.ai?`, `shared/ai-core.ts` `AiFeedMeta`: `origin: "ai"`, the person it was
written for, its sources). The SESSION DIGESTS (`ai.md` › Session digests): a `Shipped:` / `Status:` entry the AI
pass writes from one person's burst of commits and PRs, through the gate, authored by `trov`
(`ingestion-gate.md` › the one exception), with `feed.origin = 'ai'`, `feed.model` and `feed.subject` (0061). Every
read of the feed (`get_feed`: `/feed` and MCP) folds those three columns into `ai` (`withAiMeta`,
`src/tools/feed-ai.ts`) — `subject`, `sources` (the server's cites built from the entry's own `artifacts`: PRs, then
commits, linked to the digest's repository from `ai_sessions`; no repository = no link, never a guess), the
first `AI_FEED_SOURCES_SHOWN` (3) and `moreCount` the rest, `generatedAt` (`created_at`) and `model` — and drops them
from the row; an agent's entry carries no `ai`, exactly as before. The entry is a record (owner ruling Q29): it keeps
its `ai` with the org's switch off or no key — off writes no new one; only the web's one-time "Trov now writes…"
note goes (it reads `GET /ai/settings`' `enabled` / `eligibility`). `/feed` and MCP `get_feed` both leave out a
Trov entry the caller flagged "Wrong?" (`ai_feedback` item type `feed`, ref = the entry's id — `aiItemRef.feed`, what
the Feed's button sends; for them only; the record stays) IN SQL, before the LIMIT (`get_feed`'s `viewer`: a
`NOT EXISTS` on the primary key, set by each caller to its own authenticated person, never by a client), so a page is
never short (owner ruling Q28; `test/ai.feed-wrong.test.ts`) and the separate "Wrong?" read is gone. Its `importance` is Phase C's `feed.importance` (Jev,
`card:feed`), which the router's `feed_ingested` mark asks for like any entry. `LOCAL_AI_PREVIEW` merges two
sample entries into `/feed` by `created_at` (respecting `author` / `about` / `tags` / `since` / `limit`) under `wrangler
dev` only, never over MCP (`ai.md`); the local seed (`pnpm run seed`) has REAL Trov rows too — three digests with
their `ai_sessions`, a skipped session and two `repo_state` versions (`fixtures/dev/ai.json`,
`scripts/seed/build.mjs` › `aiStatements`; left out of the Guide demo), so the Feed and Repo › Summary show them
without the preview. `test/ai.hookup.test.ts` proves the whole path on real rows.

**Entries written by Trov** (`FeedRow.ai?`, `AiFeedMeta`). An entry with no `ai`, or `ai.origin === "agent"`, is an
agent's and renders as before. One with `origin: "ai"` takes the AI mark as its avatar, "Trov" as the name and
"for <subject>" (the subject through `people.ts`; a deleted account's is "Deleted user", plain text — Q31), its brief, then "From #173, 65b9f1f, a1c04e2 and 2 more" and
"Wrong?" (hidden for that person at once). Only when at least one LOADED entry carries `ai` does the header gain a
**Source** `segmented()` (All / Agents / Trov, `state.ai.feedSource`, client-side, beside For reading / For
agents), and the list a one-time note above the first Trov entry on screen ("Trov now writes entries from your
commits, about 45 minutes after your last push. Your agents can stick to decisions and findings." + AI settings
→ Org settings › AI), dismissed per person with "Got it" (`trov.aiFeedNote`, a JSON list of handles in this
browser's localStorage). Trov's entries are RECORDS: with the org's switch off (or no key) they keep their mark, byline
and the Source switch; only the note, no longer true, is not drawn — `/feed` then answers `aiOff: true` beside a
page that holds one (`getFeedPage`, `AiUi.feedAiOff`; Q29). Source = Trov over a page with no entry Trov wrote says "No Trov entries in this view."
(`FEED_NO_TROV`, Q27) where any other filter says "No entries match this filter.". `?author=<handle>` is LITERAL —
who wrote the entry, so never Trov's digest about them; `&about=1` (`FeedFilter.aboutAuthor`) adds the digests whose
`subject` is that handle (one SQL clause, still bound to the org), which My Work › Your sessions reads (Q30). With no `ai` anywhere the Feed
is byte-for-byte what it was (`test/render.ai-absent.test.ts`).

## Read side — FTS5 query engine

`src/tools/reads.ts` exposes a ranked FTS5 `query()` engine (bm25, title/summary weighted) that backs
both MCP `query` and `GET /search`, over five types: `doc` / `decision` / `feed` / `sprint` / `artifact`
(`QueryType` in `shared/contract.ts`; `DEFAULT_QUERY_TYPES` is all five). Each
result is authority-flagged: `live` / `staged_pending` / `unpromoted` / `draft`. The doc/feed/ADR index
lives in `migrations/0008_fts.sql` (recreated in `0011_fts_recreate.sql`); `0013_roadmap_fts.sql` adds a
standalone `roadmap_fts` over the plan narrative + sprints (refs `plan` / `sprint:<id>`, re-keyed by
0025) so `query` surfaces the roadmap. An `artifact` result's id is its slug; candidates come from the
artifacts repository under the ONE visibility rule (a private page reaches only its author), and its authority
is `draft` for a draft, `live` once published or ratified. **A ticket is deliberately NOT a query type**:
`0024_tickets.sql`'s `tickets_fts` stays populated, but it backs quick search (below) and the Tickets screen,
never the `query` / `/search` fan-out — over MCP tickets are read with `list_tickets` / `get_ticket`.
**Spaces (0081_docs_library; `docs-library.md`).** `query`'s `space` (MCP, Ask and `GET /search?space=`) and MCP
`list_docs`'s `space` take a Library space's slug or an alias — `technical` still means `engineering`
(`shared/docs-core.ts` `resolveSpaceAlias`, the ONE map); an unknown space matches no doc (never a guess, never an
error). A `section` or `space` filter keeps `query` to docs. MCP `list_spaces` names the org's live spaces.
MCP `get_doc` is the exact-slug fetch (all versions with their bodies + live body) and MCP `list_docs` every doc
with its body — agents' contract, unchanged by the screen's leaner reads below; `list_tickets` / `get_ticket` /
`ticket_badge` are the queue's read projections (no N+1 — grouped queries keyed by ticket id). The
assembled `sprint` body's `Progress: closed/total` line uses the SAME `sprintProgress` rule as the
Roadmap — the sprint's tickets only, never the GitHub issue cache.

**The Docs screen's reads send no body they do not show** (`src/tools/reads.ts`, cookie routes in
`src/routes.ts`, tests `test/docs.payload.test.ts`). Each is a 503 `{ error }` on a failed read, never a 500.
- `GET /docs` (`list_doc_tree`, `DocListRow`) — every doc's metadata plus its H2/H3 `outline`, built on the
  Worker from the body by `extractOutline` (`shared/doc-outline.ts`), never the body. (The web's docs pane no longer
  reads it — it draws a space's tree from `GET /spaces/:slug`, `docs-library.md`; the route stays for its readers.) The reader's heading ids come from the same `slugifyHeading` + de-dup (`web/src/markdown.ts`),
  so an outline link always lands. `?section=` narrows it; `?fields=meta` (My Work's Docs you own) drops the
  outline too. On the dev seed (15 docs) the list went from 119.9 KB to 12.4 KB.
- `GET /doc/:slug` (`get_doc_page`) — the doc with its live body, its tags, every version's metadata
  (`DocVersionMetaRow`: number, status, summary, author, `change_kind`, …) WITHOUT its body, and `page` — its place
  in its space's tree, its links both ways and the rail (`docs-library.md` › The doc page's read; for a page never
  approved, its newest staged body) (dev seed: 250 KB → 125 KB over all 15 docs before `page`).
- `GET /doc/:slug/versions/:version` (`get_doc_version`, web `getDocVersion`) — ONE version, body included, for
  a view that shows a version's text (none does yet); a version that is not a positive integer is a 400, an
  unknown doc or version (or another org's) a 404. Review's proposals keep their own joined read
  (`GET /proposals`, both bodies).

**The "search everything" dropdown — `GET /search/quick`** (`src/tools/quick-search.ts`, DTO
`shared/quick-search.ts`, panel `web/src/quicksearch.ts`; session cookie, NEVER MCP). As a person types in
the sidebar box it returns `{ result: { q, groups: [{ type, hits }] } }` — per type the top `limit` (default 4,
max 8) hits, each a title + short plain fields (`snippet` / `status` / `by` / `at`, a person's `color`) the panel
composes into ONE context line; never a body. Groups, in order: `ticket` (tickets_fts + an exact `#12` / `12`
id), `doc`, `decision`, `sprint` (roadmap_fts), `artifact`, `prompt` (prompts_fts), `handoff`, `person`, `feed`.
**Visibility — the human, live-only reading of `/search`**: a never-promoted doc and a non-ratified decision are
withheld; artifacts go through `searchArtifactsStmt` (`src/tools/artifacts.ts`, the ONE visibility rule —
another person's private page and an un-uploaded page never appear) with drafts dropped; a prompt only once
it has a PUBLISHED version (its context is the description, not the body); handoffs only the viewer's own —
left for them, left for anyone, or sent by them — pending or claimed (the inbox boxes' union); reserved
system handles never appear as people. **Speed**: a query under 2 characters (or with nothing matchable)
returns no groups WITHOUT touching D1 (the Screens list is static, client-side); otherwise every lookup is a
LIMITed statement and all of them go in ONE `db.batch` (one D1 round trip). **One other caller**: Add to <project>'s
`GET /projects/:project/candidates` (projects.md) runs the same `quickSearch` with `artifactDrafts` (drafts the
viewer may see — `searchArtifactsStmt`'s rule unchanged), and with nothing typed `quickRecent` (the same groups'
most recently changed items under the same rules, one batch); `/search/quick` itself never asks for either. FTS input is rebuilt by
`buildPrefixMatch` — word tokens only, each quoted and PREFIX-matched (`"tok"*`), so typed operators/quotes
are inert (never a 500); porter stems a prefix term too, so the last token also tries itself 1–2 characters
shorter (`searchi` → `search*`) to match past its stem. Handoffs and people are not FTS: a LIKE (literal —
`%`/`_` escaped) over the viewer's handoffs (a scan of a small table, NOCASE like `listHandoffs`) and over
`persons` (tiny). Measured against `wrangler dev` (local D1, 15 queries × 7 runs, in-page fetch): p50 ≈ 12
ms, p95 ≈ 28 ms, max ≈ 60 ms. A failure answers 200 with empty groups + `degraded: true`. **The panel**
lives on `<body>`, outside the app mount (like the lightbox, carrying `data-cnpy-theme`), so rerenders never
touch it and the sidebar's pinned tree is unchanged; `rerender()` calls `qs.sync()` to re-anchor/re-theme it.
Rail expanded: it hangs under the sidebar box (≈ 340–380px wide), which stays the input. Rail collapsed or
narrow: ⌘K / the icon open a centered palette (≤ 480px) with its own input. **It never reshapes under a
keystroke**: results paint only after a 1 s PAUSE in typing (what is shown stays put until then; ⌘K and a
refocus paint at once); opening, closing and every height change animate (~200 ms, off under reduced motion).
Behind the pause: the request starts 120 ms after a keystroke, the in-flight one is aborted on every
keystroke, a 40-entry LRU (60 s TTL) answers repeats with no fetch, and a pause that passes with the answer
still out shows the longest cached PREFIX's still-matching hits plus "Searching…". One-line rows, no accent
strip — selection is a background fill. ↑/↓ move (a first press before the pause shows the results), Enter opens the selected row — or, typed
faster than the panel shows, goes straight to the Search screen with the text; Tab / ⌘Enter = the Search
screen with the query, Esc closes. A pick runs the existing acts (`openTicket`, `openDocFrom`, `openSprint`,
`artOpen`, `openPrompt`, `openHandoff`, `goFeed`, a person → their person card (the role as the context line); a decision, which has
no screen, → the Search screen on its title).

**The Screens list** (`QUICK_SCREENS` in `web/src/quicksearch.ts`, static and matched in the browser) is also the
command list: each entry is a label, a hint, extra keywords and the app acts a pick runs in order. Its labels are
the sidebar's (2026-12-21: Ask Trov, Prompts; "prompt library" still finds Prompts through its keywords), and it
holds what the rail and the Help menu lead to: every nav row, Review › Unplaced, Relay and its three pages (Holds
included), Projects, Sandboxes (an entry may carry `when`; this one is offered only where the runner exists,
`hasSandboxes()`), Report a bug, Request a feature, and the theme as three actions ("Theme › Light / Dark / System", the `setTheme`
act), since the header's theme toggle is gone. The palette's empty state (`JUMP_DEFAULTS`) follows the rail's
order. A new screen or sidebar label gets its entry here in the same change.

- **MCP `query`** defaults `include_staged: true` — agents see staged/unpromoted context (authority-flagged).
- **`GET /search`** (human UI) defaults `include_staged: false` — shows only settled (`live`) content.
