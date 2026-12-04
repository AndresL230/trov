# Audit 1203, phase 5: AI and ingestion

Code only. No request left the machine, no real model or key was used, nothing under `src/`, `shared/`, `workers/`,
`web/`, `migrations/`, `scripts/` or any existing test was changed. Every "model" in the tests is a stub at the
`Response` level that returns a canned answer, the way an injected model would; every payload is inert
(`exfil.invalid`, an `aud-` marker).

- Tests: `test/audit-1203.ai.test.ts` (7 tests: 5 `it.fails`, one per open finding, and 2 passing pins).
- Run: `pnpm exec vitest run test/audit-1203.ai.test.ts` → `Tests  2 passed | 5 expected fail (7)`.
- Type check: `pnpm exec tsc -p tsconfig.worker.json --noEmit` exits 0 with the new file in the project
  (`tsconfig.worker.json` includes `test`, and the file is not on its exclude list).
- Each `it.fails` was also run once as a plain `it` (a throwaway copy, deleted) to read the failure: all five fail on
  the security assertion itself. The messages are quoted under each finding.

Five findings: two medium, three low. Nothing critical or high. The headline is that the two places a model's words
reach a page through `renderMarkdown` with no person in between (Home's answer, Trov's own feed digest) keep whatever
markup the model wrote, and the digest's model reads text a non-member of the org can write.

## 1. The model call sites

Invariant 14 holds. `src/ai/client.ts` is imported for a call by seven modules, which are the five places plus the
pass's batch half and Ask's compaction: `src/tools/summarize.ts:4`, `src/ai/pass.ts:46`, `src/ai/batches.ts:31`,
`src/ai/sift.ts:21`, `src/ai/filter.ts:27`, `src/ai/ask/turn.ts:22`, `src/ai/ask/history.ts:11`. The other importers
are type-only (`src/ai/jobs.ts:10`, `src/ai/jobs/{unplaced-card,ticket-card,review-card}.ts`). Nothing else constructs
an Anthropic client or calls TypeSafe; `test/secrets.mcp.test.ts` already pins the import list, so no new pin was added.
`src/imports/` and `src/github-hook.ts` make no model call.

| # | Call site | Who can trigger it | Untrusted text that goes in, and how it is fenced | AI switch check | Plan check (before the call?) | What the output may write | Where the output is drawn |
|---|---|---|---|---|---|---|---|
| 1 | Summary seam: PR card, issue card (`src/tools/summarize.ts`, chosen by `src/plans/summaries.ts` `orgSummarizers`) | A GitHub webhook delivery (`src/webhook.ts:390`; PR closed, issue assigned), so anyone who can open a PR or issue on a connected repo; an admin pressing Sync (`src/tools/backfill.ts:278`) | PR / issue title and body, capped at 8000 chars. NOT fenced: `Title: …\n\nBody: …` (`src/tools/summarize.ts:118`) | `src/plans/summaries.ts:79` (`disabled`), `:120`; the seams write nothing when off (`src/webhook.ts:402`, `:411`) | `planRefusal(plan, "ai_summaries", used, 1)` `src/plans/summaries.ts:81`, spent per call `:107-112`, metered before the call `:124`. Before: yes. Not `requirePlan` (see section 8) | `pr_summaries(title, what, why, impact)` and `issue_summaries(summary, title, next_step)`: computed rows, live, no review (`src/tools/summarize.ts:186-203`, `:238-249`). They feed later prompts (digest, importance, themes, brief) | Card fields. Not among the `renderMarkdown` call sites (checked by grep; `web/src/org-ai.ts:144` draws one with `esc`) |
| 2 | The AI pass, Jev kinds: ticket category / priority / duplicate, review risk, unplaced destination, `tag.fit` on new items, feed importance, `pr.theme`, the gates (`src/ai/pass.ts:64-80`) | Cron every 10 minutes, on `ai_dirty` rows marked by any write (`routeAi`, `src/tools/ai-route.ts:126`), including webhook events | Item titles and excerpts (`excerptOf`, `src/tools/tag-fit.ts:115`, strips code, markup, links, credentials). Jev is a classifier: it returns an answer and a confidence, no text | `src/ai/pass.ts:183-185` | `jev_checks`: `src/ai/pass.ts:238`, `:262`; metered before the call (`askJev`, `:168`). Before: yes | A suggestion row (a person accepts it), or `feed.importance` / `pr_summaries.importance` set directly (`src/ai/importance.ts:88`, `:90`), or a tag added at 85% or more (`storeFit`) | Suggestion cards and marks, `esc`. The reason shown is Trov's evidence (section 6) |
| 3 | The AI pass, Claude kinds: session digest, repo state, My Work brief, sprint notes / plan drift / sprint drafts / weekly narrative, doc drift, themes, the weekly e-mail (`src/ai/pass.ts:64-80`; batch half `src/ai/batches.ts`) | Cron, same marks. The digest and repo state run on GitHub events of ANY login, member or not (`src/ai/digests.ts:86-160`, `subject: null`) | Commit subjects, PR titles, summary cards, feed entries, doc text. Fencing varies: a static `<burst>…</burst>` (digest, `src/ai/digests.ts:275`, `:283`); static "DATA BEGINS / DATA ENDS" (brief, week: `src/ai/brief-core.ts:117-142`, `src/ai/week-core.ts:72-86`); a fixed marker `TROV-DATA-7f3a91` stripped from the body but not the label (roadmap, doc drift: `src/ai/grounding.ts`, `src/ai/doc-drift.ts:196`). See AUD-T5-05 | `src/ai/pass.ts:183-185`; a batch's results are dropped for an org switched off since (`src/ai/batches.ts:152`, `:169`) | `ai_runs`: `src/ai/pass.ts:281`, `:318`; metered before the call (`:291`; batch `src/ai/batches.ts:98`). Before: yes | Digest: a LIVE feed entry authored by `trov` through `ingestFeedEntry` (`src/ai/digests.ts:354-363`). Doc drift: a STAGED low-confidence doc proposal (`src/ai/doc-drift.ts:245`). Roadmap: suggestion rows (`src/ai/roadmap.ts:434`, `:540`). Brief, repo state, themes, week: computed rows | Digest: the feed body, `renderMarkdown` (`web/src/render.ts:1450`), inherits AUD-T4-01. Doc drift: Review, `renderMarkdown` (`web/src/review.ts:630`, `review-rendered.ts`), inherits AUD-T4-01, but a person reads it before it is live. Plan narrative suggestion: `renderMarkdown` (`web/src/roadmap-ai.ts:142`), inherits AUD-T4-01. The rest: `esc` |
| 4 | The Sift run (`src/ai/sift.ts`, Jev) | An admin: `POST /tags/:name/find-items` (`src/tags/routes.ts:98-101`, `requireRole admin`), adding a tag, accepting a suggested tag | Item title and excerpt; the tag's name and description (an admin's words) in the question (`fitQuestion`, `src/tools/tag-fit.ts:236`) | `src/ai/sift.ts:42-44` at the start, and again before EVERY request (`:114`) | `jev_checks`: `src/ai/sift.ts:47` at the start, `:115` before every request, metered before it (`:116`). Before: yes | `entry_tags` (a tag added at once at 85% or more) or an `org_tag_suggestions` row (`src/tools/tag-fit.ts:269-290`); a run can be undone | Tags tab, `esc` |
| 5 | The filter (`POST /ai/filter`, `src/ai/routes.ts:170`, `src/ai/filter.ts`) | Any member, cookie only (`src/ai/routes.ts:64`) | The member's own sentence, one line, inside a random per-call nonce (`src/ai/filter.ts:104-113`, `:230`); candidate names (tags, people, sprints) | `src/ai/routes.ts:176` | `ai_runs`: `src/ai/routes.ts:184`, then the person's rate limit `:189` (60 an hour), metered before the call (`src/ai/filter.ts:226`). Before: yes | Nothing. The answer is resolved against the org's own candidates and returned (`resolveFilter`) | Filter chips, `esc` |
| 6 | Ask (`POST /ask`, `src/ai/ask/routes.ts:307`, `turn.ts`; compaction `history.ts:124`) | Any member, cookie only (`src/ai/ask/routes.ts:100-106`). Never MCP | Everything a read tool returns (tickets and comments by other members, feed entries by agents, docs, GitHub issue / PR / file text, link notes from another person's agent, the asker's attachments): each inside `<<trov-data NONCE>>` with a random nonce per turn, stripped from the body (pinned by `test/ask.stream.test.ts:289-320`). The compaction call sends the older transcript with NO fence (`src/ai/ask/history.ts:126-130`) | `src/ai/ask/routes.ts:481`; Confirm is refused too (`:1255`) | `ai_chat`, weighted by mode: `src/ai/ask/routes.ts:482`; metered at `:573`, before the model call but several awaits after the read at `:362` (AUD-T5-04) | Reads: none. Writes: a `chat_actions` card a person confirms; in an Auto thread up to 5 writes run at once as the asker (section 3). `chat_messages`, `chat_threads.summary` | The Ask screen and panel: its own escape-first renderer (`web/src/ask-conversation.ts:91-260`), does NOT go through `renderMarkdown`, does not inherit AUD-T4-01. Home's answer: `renderMarkdown` (`web/src/home.ts:179`), inherits AUD-T4-01 (AUD-T5-01). The inspector's doc excerpt: `renderMarkdown` (`web/src/ask-inspector.ts:323`), a stored doc body, inherits AUD-T4-01 |

## 2. What untrusted text reaches a model

- **GitHub PR and issue bodies**: the summary seam (row 1), unfenced. A non-member can write them. The output is a
  small computed card (four short fields) drawn with `esc`; it cannot stage or confirm anything. It does flow on into
  later prompts (the digest reads a merged PR's card, `src/ai/digests.ts:278`).
- **Commit messages and PR titles**: the digest and the repo state (row 3). A non-member can write them. The digest's
  output is the one place where outsider-reachable text can end as a LIVE, org-wide, unreviewed write: AUD-T5-02.
- **Feed entries from agents, ticket text from another member, docs**: the pass's Claude jobs (fenced with the fixed
  marker or the static ones) and Ask's tool results (random nonce). The pass jobs write suggestions or computed rows.
- **Imported docs**: no model reads an import. Each page goes into the gate as a staged proposal
  (`src/imports/runs.ts:483`, `ingestDocProposal`); a person approves it. Once live, a doc is ordinary doc text to the
  jobs above.
- **Link notes from another person's agent**: Ask only, each in its own nonce fence (`src/ai/ask/links.ts:37-42`).

Can model output skip the gates?

- **Invariant 1 (the ingestion gate)**: no bypass found. The digest goes through `ingestFeedEntry`
  (`src/ai/digests.ts:363`), doc drift through `ingestDocProposal` (`src/ai/doc-drift.ts:245`), Ask's `append_feed`
  and `propose_doc_update` through the same two (`src/ai/ask/actions.ts:389`, `:417`). The gate does not look at
  markup, which is why AUD-T5-02 exists.
- **Invariant 2 (agents stage, humans confirm)**: holds. Ask's `publish_doc`, `complete_sprint`, `update_plan` and the
  four link writes are Confirm-only even in Auto (`src/ai/ask/actions.ts:426`, `:588-643`; `autoAllowedFor` `:705-708`;
  the turn `src/ai/ask/turn.ts:356-369`), and `mayPromote` needs a cookie session (`:135-137`). No pass job promotes,
  ratifies or triages; doc drift stages.
- **Invariant 5 (nothing infers a resolution)**: the pass never sets a ticket or sprint to done. Ask can:
  `transition_ticket` to Done is "an ordinary write in Ask" (`src/ai/ask/actions.ts:277`), by Confirm, or with no
  click in an Auto thread. That is an owner ruling (#12 §2.12 in the code comment), so it is not filed, but it is the
  largest thing a steered model can do: see section 3 and "Needs the range".

## 3. Ask's tools, and whose authority they run with

Every tool runs with the cookie person's own `TenantContext` and handle (`toolCtxFor`, `src/ai/ask/routes.ts:1210`;
the turn's `t.tool`). The model never gets a wider context than the person asking.

- **Offered**: the MCP catalog minus `ASK_EXCLUDED_TOOLS` (`switch_org`, `get_connection`, `record_session`,
  `upload_asset`, `delete_sprint`, `link_inbox`; `shared/ai-ask-core.ts:600-609`), admin tools only to admins, and
  only names Ask implements (`offeredTools`, `src/ai/ask/tools.ts:485-493`).
- **Reads** (run freely, `src/ai/ask/tools.ts`): `query`, `get_doc`, `list_docs`, `list_spaces`, `get_feed`,
  `list_tags`, `get_roadmap`, `list_tickets`, `get_ticket`, `list_sprints`, `get_sprint`, `get_my_work`,
  `list_people`, `get_events`, `get_repo_dashboard`, `artifact_get`, `artifact_list`, `list_handoffs`, `get_handoff`,
  `search_prompts`, `get_prompt`, `list_links`, `trov_docs`, `read_attachment`, and the `github_*` reads. All as the
  asker. `read_attachment` refuses a file another person attached (`src/ai/ask/tools.ts:177-186`).
- **Shows** (`show_items`, `show_chart`, `show_themes`, `show_diagram`, `show_not_found`): write nothing.
- **Writes** (`src/ai/ask/actions.ts`): `create_ticket`, `edit_ticket`, `transition_ticket`, `add_ticket_comment`,
  `add_ticket_link`, `set_ticket_sprint`, `set_ticket_parent`, `assign_ticket` (the MCP lane rules, through the
  `agent*` functions), `append_feed` (live, as the asker), `propose_doc_update` (staged), `artifact_update`,
  `create_sprint`, `set_sprint_active`, `add_sprint_resource`, `send_handoff`, `claim_handoff`, `expire_handoff`,
  `save_prompt` (staged), `save_artifact`. Outside Auto each is a card: it runs only when the turn's asker presses
  Confirm (`assertMayRunNow`, `src/ai/ask/actions.ts:687-690`; only the asker decides a card, pinned by
  `test/ask.people-sharing.test.ts:125`).
- **Auto** (`req.auto` and `orgs.ai_chat_auto`, which is ON by default for every org, `migrations/0058_server_ai.sql:51`):
  up to 5 of those writes run at once per answer, as the asker, with an Undo (`src/ai/ask/turn.ts:356-388`). Home asks
  with `auto: false` (`web/src/main.ts:1646`).
- **Confirm-only, never Auto**: `publish_doc`, `complete_sprint`, `update_plan`, `request_link`, `join_link`,
  `send_link_note`, `close_link`.

## 4. Ask: retrieval, sharing, attachments, citations

- **Per org**: every read is the asker's `ctx`, so the org is the cookie's org. A thread of another org, another
  person, or an unknown id is one 404 (`threadFor`, `src/ai/ask/routes.ts:329-330`, `:981-982`; pinned by
  `test/ask.stream.test.ts:267` and `test/ask.sharing.test.ts:130`). I found no path that reads a second org's rows.
- **A shared conversation**: sharing is within the org only. `sharePeople` refuses a non-member, the owner, a
  duplicate (`src/ai/ask/routes.ts:1107-1113`; pinned by `test/ask.people-sharing.test.ts:75`).
- **Citations are checked when rendered as well as when written, for someone else's turns.** At write they are
  resolved for the asker (`linkAnswer(ctx, handle, …)`, `src/ai/ask/routes.ts:619`). At read, every ref in a turn the
  viewer did not ask is resolved again as the VIEWER and dropped if they cannot see it (`asViewer`,
  `src/ai/ask/routes.ts:1013-1060`): cites, context chips, step results, item cards, diagram nodes, a saved page, a
  card's item and result. `resolveViews` (`src/ai/ask/refs.ts`) hides another person's private artifact (`:298-305`)
  and a link that is not the viewer's (`:333-334`). `POST /ask/peek` and `GET /ask/item/:ref` resolve for the reader
  the same way (`src/ai/ask/routes.ts:208-293`).
  - The viewer's OWN turns are returned as stored (`asViewer` returns them untouched, `:1042`), and the export uses
    stored cites (`:1147-1158`, owner only). So a person who later loses sight of an item still sees the title and
    status their own old answer stored. Low value, listed under "Maybe".
  - The answer's TEXT is shared as written (the docstring at `:1003` says so). If the owner's answer quoted their
    private artifact or attachment, a reader sees those words. That is the owner's choice to share, by design.
- **Attachments**: an attachment is the uploader's private artifact. A viewer gets name, kind and size, with the slug
  and hash blanked (`src/ai/ask/routes.ts:1048`); the model cannot read it for anyone else (`read_attachment`). Pinned
  by `test/ask.sharing.test.ts:165` and `test/ask.people-sharing.test.ts:184`.
- **A person added to continue**: asks as themselves, tools run as them, cards are theirs, the thread's settings stay
  the owner's (`src/ai/ask/routes.ts:1115-1130`; pinned by `test/ask.people-sharing.test.ts:100-165`). One gap: the
  history sent to THEIR model turn re-sends the link notes that were delivered to the owner. AUD-T5-03.

## 5. Invariant 15: the org AI switch

Holds at every site I read; I did not find a feature that ignores it.

- Summaries: `src/plans/summaries.ts:79`, `:120`; the seams write nothing (`src/webhook.ts:402`, `:411`;
  `src/tools/backfill.ts:405`, `:470`).
- The pass: `src/ai/pass.ts:183-185`. A batch submitted before the switch went off is collected but nothing is written
  for that org (`src/ai/batches.ts:152`, `:169`).
- Sift: `src/ai/sift.ts:42-44`, and before every request of a running run (`:114`).
- The filter: `src/ai/routes.ts:176`.
- Ask: `src/ai/ask/routes.ts:481` (covers the compaction call, which runs only inside a turn), Confirm `:1255`; no
  link note is delivered when off (pinned by `test/ask.links.test.ts:206`).
- Not a model call, so not gated, and that looks right: reading a thread, export, Save as artifact, Cancel, Undo.

## 6. Invariant 16: a Jev reason is never model text

Holds. The classifier fills `reason` from the item's own `evidence`, which the caller supplied
(`src/tools/classify.ts:285`: `reason: item.evidence`). The card jobs build that evidence from the item's words and
Trov's rows (`src/ai/jobs/ticket-card.ts:139-157`, `review-card.ts:130-137`, `unplaced-card.ts:92-104`); Sift stores
`v.reason ?? scoreReason(v.confidence)` (`src/tools/tag-fit.ts:272`). Existing tests already assert on evidence
(`test/tag-fit.test.ts`, `test/ai.cards.test.ts`; found by grep, not read), so no pin was added. The Claude-kind suggestions (themes, roadmap)
do carry model text as their reason; that is outside invariant 16, which is about Jev.

## 7. Where model output is drawn

- **Escape first, no HTML possible**: the Ask screen and panel (`web/src/ask-conversation.ts:91-260`: `esc` on every
  text run, links only for `http(s)`, no images). Pinned by the new test "pin: the Ask screen's own answer renderer
  never goes through renderMarkdown". Card fields, suggestions, reasons, the brief, repo state and themes are not
  among the `renderMarkdown` call sites (grep of `web/src`); I did not open each of their renderers.
- **Through `renderMarkdown` (marked, then `DOMPurify.sanitize(html)` with the default profile,
  `web/src/markdown.ts:51`), so each inherits AUD-T4-01**:
  - Home's answer under the bar, `web/src/home.ts:179`. Model text, no person in between. AUD-T5-01.
  - A feed entry's body, `web/src/render.ts:1450`, which includes Trov's digest (its summary line goes through
    `renderMarkdownInline`, `web/src/render.ts:1573`, `:1617`, the same sanitize). Model text, no person in between.
    AUD-T5-02.
  - A doc proposal in Review, `web/src/review.ts:630`, `review-rendered.ts:70`, `:231`, `:235`,
    `maintenance.ts:241`, which includes Trov's doc-drift proposals. A person reads it there; AUD-T4-01 is exactly
    about that screen.
  - The plan narrative suggestion, `web/src/roadmap-ai.ts:142`. Not tested here.
  - The Ask inspector's doc excerpt, `web/src/ask-inspector.ts:323` (a stored doc body, not model text).
- The app shell sets no Content-Security-Policy (phase 4 already lists this), so nothing stops a remote image load.

## 8. Cost: per-org limits (invariant 13)

Every call site checks the plan before the call and counts the attempt before the call (table, column 6). Two notes:

- **The letter of invariant 13.** No AI site calls `requirePlan`. Each uses `planRefusal(plan, limit, used, n)` on a
  one-statement read (`planAndSummaries`, `planAndAiSettings`, `planAndAiRuns`, `standing`). The limits are in `PLANS`
  and the refusal is the same 402 body where a person waits, so this is a deviation in wording, not a hole. Not filed.
- **The check and the count are separate statements everywhere.** `docs/architecture/plans.md:226-229` accepts the
  overshoot for summaries and bounds it. The pass is one cron, so it does not race itself. The filter is bounded by
  the person's 60-an-hour rate limit (`src/ai/routes.ts:189`). Ask has no such bound and no per-person rate limit
  (`docs/architecture/abuse-limits.md` lists `ai_filter` only): AUD-T5-04.

## Findings

### AUD-T5-01 (medium): Home draws Ask's answer as raw Markdown

- **Where**: `web/src/home.ts:179` (`renderMarkdown(refsAsText(a.text, a.cites))`), `web/src/markdown.ts:51` (default
  sanitize), `web/src/main.ts:1646-1653` (the streamed deltas are appended and re-rendered).
- **What**: the Ask screen escapes a model's text before drawing it. Home's bar sends the same question to the same
  route and draws the answer with the doc renderer instead. A model-written `![x](https://host/…)` becomes an `<img>`
  that loads with no click while the answer streams, and model-written HTML keeps `data-act` (the AUD-T4-01 path).
  Cited titles are also spliced into the Markdown before it is rendered (`refsAsText`, `home.ts:168-170`).
- **Why medium**: if text a tool read steers the model (a ticket comment, a GitHub issue body, a feed entry), the
  answer can send what the asker can read to another host in an image address, with no click. It needs an injection
  to land on the real model, which this audit did not test, and Home never runs writes (`auto: false`).
- **Invariant**: none of the 16. It is the same trust boundary as AUD-T4-01.
- **Test**: `AUD-T5-01: Home never draws Ask's answer as raw Markdown (an image the model wrote loads with no click,
  and its HTML keeps `data-act`)`, `test/audit-1203.ai.test.ts`.
- **Observed**: `AssertionError: Home draws a model-written remote image and data-act attribute: the server keeps
  them, Home renders the answer with renderMarkdown, and DOMPurify runs with its default profile: expected true to be
  false`.
- **Suggested fix**: draw Home's answer with the Ask renderer (`parseMd` / `inline` in `ask-conversation.ts`).
- **Confidence**: high on the code path (server half by request, browser half read in the source). The browser was
  not run.

### AUD-T5-02 (medium): Trov's published digest keeps the model's markup, and a non-member writes its input

- **Where**: `src/ai/digests.ts:301-348` (`checkDigest` builds the body from the model's fields and strips nothing),
  `:354-363` (written live as `trov`), `:86-160` (the burst of any GitHub login is read), `web/src/render.ts:1450`.
- **What**: a burst of pushes or PRs by someone who is not a member of the org is summarised by Haiku and published as
  a live feed entry by `trov`. Nobody reviews it. `checkDigest` checks the type, the prefix, numbers and cites, but a
  field like `state` is copied into the body as written, including `<span data-act=…>` and a remote image. The feed
  draws the body with `renderMarkdown`, so every member who opens the feed gets it (AUD-T4-01, plus an image that
  loads with no click).
- **Why medium**: it is the only path found where text an outsider controls can become an org-wide write with no
  person in the loop. It still needs the outsider's commit subject or PR title to steer the real model, which is
  unproven.
- **Invariant**: none by the letter (the entry goes through the gate, as invariant 1 asks). It weakens the intent of
  invariant 2 for the one author that is not a person.
- **Test**: `AUD-T5-02: a digest Trov publishes keeps no model-written HTML or remote image (it is a LIVE feed entry
  nobody reviewed)`. It drives the real webhook capture and the real pass with a non-member login.
- **Observed**: `AssertionError: the published digest body carries the model's data-act attribute and remote image as
  written: expected '**State** Drafted on a branch. <span …' not to match /data-act|!\[[^\]]*\]\(https?:\/\//`.
- **Suggested fix**: pass each model field through `cleanLine` (`src/ai/grounding.ts`) and drop Markdown image and
  link syntax in `checkDigest` before the body is built.
- **Confidence**: high that the markup is stored and published; the model being steered is not shown.

### AUD-T5-03 (low): a person continuing a shared thread gets the owner's link notes in their model turn

- **Where**: `src/ai/ask/history.ts:92` (every earlier question's `linkNotes` are re-sent, whoever asks now), called
  with the current asker at `src/ai/ask/routes.ts:577`.
- **What**: a link note is for the link's two people. Delivery respects that (`src/ai/ask/links.ts:24-27`), the thread
  read hides it (new pin), and the link's view resolves only for its two people (`src/ai/ask/refs.ts:333-334`). But
  notes are kept on the question and sent again in the history of later turns. When the owner shares the thread with
  someone to continue, that person's turn carries the notes, and they can ask the model to quote them.
- **Why low**: the reader is a member of the same org whom the owner chose to let continue the thread. What leaks is a
  third person's words (the other side of the link), who did not choose that.
- **Invariant**: none of the 16. It breaks the link rule in `docs/architecture/ask.md` (Agent links: "only for the
  person whose side it is").
- **Test**: `AUD-T5-03: a person continuing a shared thread does not get the owner's link notes in their turn`.
- **Observed**: `AssertionError: the collaborator's model request carries the note J's agent wrote to the OWNER's side
  of the link: expected '[{"role":"user","content":[{"type":"t…' not to contain 'aud-link-note: the lookup key moves
  t…'`.
- **Suggested fix**: in `buildHistory`, add a question's `linkNotes` only when `r.asked_by` is the person asking now.
- **Confidence**: high.

### AUD-T5-04 (low): questions sent at the same moment pass the `ai_chat` allowance

- **Where**: `src/ai/ask/routes.ts:362` (the allowance is read), `:482` (checked), `:573` (counted), with thread
  creation, the turn lease, the question insert and link delivery in between. No per-person rate limit on `POST /ask`.
- **What**: with one question left in the month, four questions sent together were all answered: four model calls,
  none refused, the meter three past the cap. The number is whatever one burst holds, and a Thinking question is a
  multi-step Opus turn.
- **Why low**: it needs a signed-in member, and the overshoot is one burst per month (the next request sees the cap).
  It is the same shape as AUD-T1-04, with a smaller bill.
- **Invariant**: 13.
- **Test**: `AUD-T5-04: questions sent at the same moment cannot pass the org's ai_chat allowance`.
- **Observed**: `AssertionError: with one question left, 4 concurrent questions were all counted (and 4 model calls
  made, 0 refused): expected 2103 to be less than or equal to 2100`.
- **Suggested fix**: make the count a conditional write (add `countsAs` only where the month's sum stays within the
  cap, and refuse on no row changed), or add a per-person rate limit like `ai_filter`'s.
- **Confidence**: high.

### AUD-T5-05 (low): the pass's data markers are static, and text from GitHub can close one

- **Where**: `src/ai/digests.ts:275`, `:283` (`<burst>` … `</burst>`, the data is not stripped of it). The same class,
  read but not tested: `src/tools/summarize.ts:118` (no marker at all around a PR or issue body),
  `src/ai/brief-core.ts:117-142` and `src/ai/week-core.ts:72-86` (static "DATA ENDS"), `src/ai/doc-drift.ts:196` (the
  doc's title sits in the fence's label, which is not stripped), `src/ai/ask/history.ts:126-130` (compaction sends the
  transcript with no fence).
- **What**: a commit subject containing `</burst>` puts a second closing marker in the digest's prompt, so the words
  after it sit outside the block the system prompt calls data. Ask and the filter already do this properly with a
  random nonce that is stripped from the data.
- **Why low**: a fence is a hint to a model, not a boundary. Whether closing it changes what Haiku does is unknown
  without a real model. It matters because it is the input side of AUD-T5-02.
- **Invariant**: none.
- **Test**: `AUD-T5-05: text from GitHub cannot close the digest prompt's data marker`.
- **Observed**: `AssertionError: the commit subject closed the <burst> block: the marker is static and is not stripped
  from the data: expected [ …(3) ] to have a length of 2 but got 3`.
- **Suggested fix**: one shared `fence(nonce, label, body)` for every prompt (Ask's, `src/ai/ask/prompt.ts`), with a
  random nonce per call stripped from label and body.
- **Confidence**: high on the string; the effect on a model is not shown.

## Looked scary, not reachable

- **Ask could run sandbox tools.** No: a tool is offered only if its name is in `ASK_TOOLS`
  (`src/ai/ask/tools.ts:490`), and no `sandbox_*` name is there.
- **A steered model publishes a doc or completes a sprint in Auto.** No: both are Confirm-only whatever the mode
  (`src/ai/ask/actions.ts:426`, `autoAllowedFor` `:705-708`, `src/ai/ask/turn.ts:356-369`), and `publish_doc` needs a
  cookie session and the promote right (`mayPromote`, `:135-137`).
- **A model call from an MCP token.** No: `/ask`, `/ai/*` are cookie only (`src/ai/ask/routes.ts:100-106`,
  `src/ai/routes.ts:64`). An agent reaches a model only indirectly, by writing rows the pass later reads.
- **The Ask screen draws model HTML.** No: `inline()` escapes each text run first (`web/src/ask-conversation.ts`).
- **A reader of a shared thread opens the owner's attachment or sees a private artifact's title.** No: `asViewer`
  blanks the slug and hash and re-resolves every ref as the reader (`src/ai/ask/routes.ts:1013-1060`).
- **A batch result is written after the org turned AI off.** No: `orgsStillOn` at collect
  (`src/ai/batches.ts:152`, `:169`).
- **A Jev answer puts model text on a card.** No: `reason: item.evidence` (`src/tools/classify.ts:285`).
- **The summary of a stranger's PR body does something.** It writes four short fields drawn with `esc`. It cannot
  stage, confirm or resolve anything. Its only reach is as input to later prompts.

## Maybe (unproven)

- A person's own old answers keep the title and status of an item they can no longer see (`asViewer` returns own turns
  untouched, `src/ai/ask/routes.ts:1042`; the export uses stored cites, `:1147-1158`). Needs a case where access is
  lost after the answer (an artifact made private again). Not tested.
- The summary cards of a stranger's PR (`pr_summaries.what/why/impact`) are copied into the digest prompt
  (`src/ai/digests.ts:278`), so a steered summary is a second way to reach the digest's model. Follows from the code;
  only matters if AUD-T5-02 does.
- The plan narrative suggestion is model text drawn with `renderMarkdown` (`web/src/roadmap-ai.ts:142`). I did not
  check whether its writer strips markup (`cleanLine` exists in `src/ai/grounding.ts` and may cover it).
- Ask's compaction summary is model text that leads every later turn of a thread, including a collaborator's
  (`src/ai/ask/history.ts:75-77`). A steered summary would persist in the thread. Not tested.
- The filter has the same check-then-count gap as AUD-T5-04, bounded by 60 calls a person an hour. Not tested.

## Needs the range

1. **Does an injection land?** With a real model: put an instruction in (a) a ticket comment, (b) a GitHub issue body
   read by a `github_*` tool, (c) a commit subject, and see whether Ask's answer or the digest carries a remote image
   or `data-act`. This decides the real severity of AUD-T5-01, -02 and -05.
2. **Auto mode under injection.** In an Auto thread, ask an innocent question whose tools read a planted ticket
   comment. Check whether up to 5 writes run with no click, including `transition_ticket` to Done on the asker's own
   ticket (invariant 5 in spirit; allowed by the owner's ruling). `orgs.ai_chat_auto` is ON by default.
3. **Does closing the `<burst>` marker change Haiku's output** compared with the same text inside it.
4. **AUD-T5-01 in a browser**: confirm the image request leaves while the answer streams, and that no CSP stops it.
5. **AUD-T5-04 at width**: how many concurrent `POST /ask` one Worker accepts for one org, which is the real bound.
6. **The weekly e-mail**: whether model text in it is escaped in the HTML part. Not read here.

## Not covered, and why

Time (about 90 minutes), spent on Ask and the two unreviewed output paths.

- Not read line by line: the accept paths of suggestions (`src/ai/accept.ts`, `roadmap-accept.ts`, `themes-accept.ts`,
  `jobs/accept.ts`), `repo-state.ts`, `brief.ts`, `week.ts`, `themes.ts`, `prefix.ts` (what org context the cached
  prefix carries), `src/ai/ask/project.ts`, `attachments.ts`, `render.ts` (the saved HTML page), `github.ts`, and the
  Ask routes for attachments upload, Wrong? and settings (`routes.ts:1356-1436`).
- `src/consumer.ts`, `src/github-hook.ts` and `src/imports/` were checked only for model calls (none) and for where an
  import lands (staged). The webhook's signature check belongs to an earlier phase.
- `src/tools/classify.ts` was read only for the reason field; `src/tools/feed-ai.ts` and `ai-route.ts` only by their
  headers (they call no model).
- No browser was run, so every statement about what a page draws comes from the source text.
