# Handoffs and the Prompt Library

<!-- Moved verbatim out of CLAUDE.md (2026-10-07). This is the detailed reference; CLAUDE.md keeps only what applies to every change. Keep it current when you change the area. A reference to another section ("see Core invariant", "the Repo dashboard section below") now means another file in this folder — see the table at the bottom of CLAUDE.md. -->

## Handoffs & Prompt Library — direct writers, NOT the ingestion gate

Ported from the Claude Design project `2c8cfa50`: **Handoffs** (Workspace; `#handoffs`, `#handoffs/new`,
`#handoffs/<id>` — `web/src/handoffs.ts`), **Prompt Library** (Knowledge; `#prompts`, `#prompts/new`,
`#prompts/<slug>`, `#prompts/<slug>/edit|version` — `web/src/prompts.ts`), **Docs › New doc** (`#docs/new`) and
**Unplaced** (Review's other view; `#review/unplaced` — `web/src/maintenance.ts`; the screen is `review`, the view
`state.reviewView`). It was the tabbed Maintenance until 2026-10-06: Identity and People moved into Org settings ›
Members and the admin email-notification sections into Org settings › Notifications; `#unplaced`, `#maintenance`,
`#maintenance/unplaced` (→ `#review/unplaced`), `#maintenance/identity` and `#maintenance/people` (→ Org settings ›
Members) still resolve (`web/src/hash.ts`).

**Unplaced since 2026-10-18** ("refuse or stage", `ingestion-gate.md`): the gate no longer sends anything here — it
refuses a doc it cannot place (naming what is valid) and stages what an agent was unsure of, flagged — so the queue
holds what came before, and what a plugin older than 0.11 still sends as a batch's own `needs_triage`. The screen is
laid out like Review (`web/src/maintenance.ts`): ONE two-pane frame (`.cnpy-rv`; the panes take turns on a phone, back
with "All items"), the queue a keyed list of Review's surface cards (title, the Low confidence mark when it was sent
unsure, two lines, then the author's avatar · what it is · why it is here, in a few words (`unplacedReasonWord`; the
verbatim reason in its tooltip and on the item) · when), and the item in Review's page pane: "‹i› of ‹N› unplaced",
the title, what it is, who and when, a "Why it wasn't placed" card, Trov's suggestion, the item itself (a doc through
the reader's renderer, a decision's parts, a feed entry's or a note's text), then **Place it as** — the kind, a doc's
section and space as `segmented()` switches (the Space a `dropdown()` past four spaces), a feed entry's tags as
toggles — and the footer with what Place will do, Discard and Place. The picks START from what the agent sent when it
is valid (`effectivePicks`: its kind, a vocabulary section, a live space, else the default space), so a well-formed
item is one press away, and main.ts files exactly what the hint says. A note (free text) cannot be placed: it says
so and offers Discard only. Place and Discard are optimistic and leave by the app's one row exit (`web-ui.md` › A
row leaving a list); a refusal (`could not place doc: …`, the gate's words) brings the card and the picks back.
Discard has no arm step — the toast's Undo restores the item (`POST /needs-triage/:id/restore`). Tests:
`test/render.unplaced.test.ts`, `test/triage-writeback.test.ts`.
Storage is `0028_handoffs_prompts` (`handoffs` with an INTEGER id rendered `#12`, `context` JSON
`{ repo, branch, task, done[], next[], files[] }`, an inline prompt that is both-or-neither, `expires_at` =
created + 7 days; `prompts` / `prompt_versions`; standalone `prompts_fts` over slug/title/description/body/tags
kept at the LATEST version by triggers on BOTH tables). DTOs + helpers: `shared/handoffs.ts`.

- **A handoff is an addressed message, not knowledge** — `src/tools/handoffs.ts` writes it directly (no vocab,
  no confidence, never staged). The sender is always the principal. A create carrying a session id is
  replay-safe through `processed_items` (item_type `handoff`, same session-id + item-index key as `/ingest`): the
  handoff and its ledger row are ONE batch, and the insert is guarded by the ledger (`WHERE NOT EXISTS`), so a retry or
  a racing twin answers with the first one's handoff. Over MCP (and an upload's PUT) the item index is DERIVED from
  the content (`contentIndex`: 48 bits of a SHA-256 over the resolved recipient, body, full context, prompt title and
  the prompt text's SHA-256), so only an identical retry replays and a session may send as many handoffs as it likes;
  the web route's explicit `item_index` is used as given. There is no per-session cap anywhere.
  **Claim is ONE conditional UPDATE** (`… WHERE status = 'pending' AND expires_at > now AND (recipient = 'anyone' OR
  recipient = me OR sender = me)`); on 0 changes it re-reads for 404 / 403 / 409 `handoff is <status>`, so a race has
  one winner. **Expiry is read, not only swept**: a `pending` row past its `expires_at` reads as `expired` on every
  surface (`handoffStatus` in `toHandoffView`; `listHandoffs`' status filter uses it), is never claimed, and is not in
  the badge's count — the cron's flip only catches the row up.
  Expire: sender or named recipient, pending only. Create writes a feed row through `append_feed` (no tags).
  The repo cron expires overdue pending handoffs on EVERY tick (`expireDueHandoffs`, D1 only, before the `:00`
  early return).
- **Prompts** (`src/tools/prompts.ts`): every save appends a version; the latest version's status/body are what the
  LIBRARY shows (the web's list and page, where a person publishes). **An agent reads the SETTLED version**: MCP
  `get_prompt` and `search_prompts` serve the newest PUBLISHED version, else — nothing published yet — the latest, its
  `status` saying so (`getPrompt(…, "settled")`), so a version an agent staged never replaces the published one for
  other sessions until a person publishes it. A draft is visible to everyone in the library (the editor says so:
  "Saved, not published…"). `savePrompt(…, via)` — a person (`via: "human"`, the cookie route) saves draft/staged/published and
  may rename the slug (both tables, one batch); an agent (`via: "agent"`, MCP `save_prompt`) is FORCED to
  `staged` and may not rename. The batch is guarded: the prompt's row is written only while it is live and still at
  the version read (a deleted prompt or a racing save is a 409, nothing written), and the version row only with it.
  Publishing a staged version and retagging are session-cookie only; publish takes only the NEWEST version that is not
  a draft (an older staged version is a 409 naming the newer one; the page's Publish button offers that one). **Usage**
  (0035): `use_count` / `last_used_at` (on `PromptSummary` / `PromptDetail`) are bumped by ONE conditional UPDATE
  in `recordPromptUse` — from MCP `get_prompt` (every principal) and `POST /api/prompts/:slug/used` (the web Copy
  button; 404 unknown slug, 503 on a D1 failure, never a 500); a use is not an edit, so `updated_at` stays, and
  `GET /api/prompts?sort=used` lists the most used first.
- **Delete is SOFT** (0035 PART C; `deletePrompt` / `restorePrompt`): `POST /api/prompts/:slug/delete` stamps
  `deleted_at` / `deleted_by` and touches nothing else — every `prompt_versions` row stays in D1. Only the prompt's
  AUTHOR (case-insensitive) or an org ADMIN / owner; anyone else is 403 with nothing written. A deleted prompt is
  gone from EVERY read — the library, `GET /api/prompts/:slug` (the same 404 as an unknown slug), versions,
  `/search/quick`, MCP `search_prompts` / `get_prompt`, `prompts_fts`, and so every picker fed by the library — and
  takes no write (tags / publish / use / a second delete are 404). **Its slug stays RESERVED**: a save to it (new,
  rename target, or an agent's `save_prompt`) is a 409 `slug <s> belongs to a deleted prompt — restore it instead
  of reusing the slug` — chosen over reuse because a reused slug would silently re-point everything that names it
  (handoffs, skills, agents' `get_prompt` calls) at different instructions, and would collide with a restore.
  `POST /api/prompts/:slug/restore` (same people; 409 `prompt is not deleted` on a live one) clears both columns,
  so the prompt is back exactly as it was. Both are session-cookie only — there is NO MCP delete, so an agent can
  never remove a prompt. On screen: "Delete prompt" in the prompt page's header (author / admins only), the shared
  confirmation MODAL (`web/src/confirm.ts` — see "The confirmation modal" under Artifacts; never `window.confirm`),
  then the library with a toast "Deleted “<title>” · Undo" (`flash(msg, ms, action)` — a
  toast may carry ONE `data-act` button) whose Undo calls restore. There is no list of deleted prompts.
- **A library card's copy button** (top left, `promptCopySlug`) puts the PLAIN slug on the clipboard — what
  `get_prompt` and the `prompts` skill take — and toasts "Slug copied · <slug>". The card is a `hitArea` card; the
  copy button is a sibling of the hit (never inside a button) lifted above it by `cnpy-hitctl`, so its click copies
  and never opens the prompt. Copying a slug is not a use (no `/used` bump; the agent's `get_prompt` counts it).
- **Routes** (session cookie, `{ error }` on failure): `GET /api/handoffs?box=mine|me|anyone|sent`,
  `GET /api/handoffs/:id`, `POST /api/handoffs`, `POST /api/handoffs/:id/claim`, `POST /api/handoffs/:id/expire`,
  `GET /api/prompts?q&tags&sort`, `GET /api/prompts/:slug`, `GET /api/prompts/:slug/versions`, `POST /api/prompts`,
  `POST /api/prompts/:slug/tags`, `POST /api/prompts/:slug/publish`, `POST /api/prompts/:slug/delete|restore`, and
  `POST /api/docs/propose` (a person stages
  a NEW doc through `ingestDocProposal`; an existing slug is a 409). The Hono app stays cookie-only — agents
  reach these through MCP, not a bearer on `/api/*` (no new auth class).
- **The reading list (#167)** — "Read these first (not complete)". `claimHandoffWithReading` claims, then builds
  it with `handoffReadingList`: retrieval only, no model, no network, computed at the claim (a write path) and
  NOT stored, so nothing on a render path computes it and a reload of the handoff page does not show it again.
  `readingTerms` takes the handoff's own words (task and title at weight 2, then file-name stems, next, the rest
  of the body, done, the prompt's title; stop words, numbers and words under 3 letters dropped; ≤ 24); `query()`
  — the `query` / `/search` engine — runs ONCE PER KIND (doc, decision, feed, artifact; ≤ 8 each with full
  bodies), because bm25 from different FTS tables does not compare (a small table where every row holds a word
  scores ~0). The candidates are re-ranked together by which words they hold (weight × rarity among the
  candidates, double in the title, damped by length), an item holding fewer than two of the words is dropped,
  and the top 5 (`HANDOFF_READING_MAX`) are returned with an evidence line from Trov's own text. What the
  claimer could not see is never listed: `ctx` is the claim's org (another org's rows are not candidates), the
  claimer is `query()`'s `viewer` (a private artifact reaches only its author), and `include_staged: false`
  keeps it to settled content as `/search` does (no unpromoted doc, no draft decision or draft artifact). A
  handoff's own feed announcement (`HANDOFF_FEED_LINE`) is never listed. A list that throws is `null` and the
  claim stands. Surfaces: `POST /api/handoffs/:id/claim` answers `{ ok, handoff, reading_list }`
  (`HandoffClaimResult`, `shared/handoffs.ts`); MCP `claim_handoff` ends with `## Read these first (not
  complete)` (each item: kind, title, and `get_doc` / `artifact_get` slug, or the decision / feed number for
  `query`; an empty list draws no section, `null` says it could not be built); the handoff screen draws it
  under the body after its own claim (`readingListBlock`: a plain list, the kind as a word, the title as the
  same link `/search` uses — a decision is plain text; `state.handoffReading` holds it for that handoff only)
  and Copy as prompt appends it. An empty list draws nothing. Tests: `test/handoffs.reading-list.test.ts`
  (over the dev seed's fixtures — claiming #15 lists the Document Pipeline doc first) and
  `test/render.handoffs.test.ts`.
- **A prompt by upload (`0076_10_17_staging` › `0080_handoff_upload_tokens`).** Typing a long prompt into the tool call costs the agent
  thousands of output tokens — that writing, not Trov, was the whole delay of a big handoff. So MCP
  `send_handoff`'s `prompt` takes either `{ title, body }` (inline, as before) or `{ title, sha256, size_bytes }`
  (UTF-8 text, at most `HANDOFF_BODY_MAX`; both forms at once, or neither, is a `bad_request`). The upload form
  writes NO handoff: `mintHandoffUpload` checks what a create would (the recipient included) and stores the WHOLE
  pending handoff — sender (the bearer principal), recipient, body, context, the prompt's title, the declared
  sha256 + size, the session ledger key and the org's link base — on a single-use token (`handoff_upload_tokens`,
  only the token's SHA-256 stored, the artifact uploads' 5-minute TTL), answering `{ upload_url, expires_at }`.
  A session that already sent this same handoff answers `{ id, url, replayed: true }` instead and mints nothing.
  The PUT is the artifact route, `PUT /api/artifacts/upload/<token>` (`src/artifacts/upload.ts` tries doc-image
  tokens, then handoff tokens, then artifact ones), so there is no new unauthenticated route (CLAUDE.md
  invariant 8). `consumeHandoffUploadToken`, in order: used or expired → 410 `gone`; a body over the cap → 413;
  a length or SHA-256 that is not the declared one, or bytes that are not UTF-8 → 400 — none of these touch the
  token, so it stays usable within its TTL; then ONE conditional UPDATE claims it (a racing second PUT is 410),
  the sender must still be a member of the org (else the unknown-token 404), and `createHandoff` runs as the
  sender with the token's ledger key — the feed line, `routeAi` and the replay ledger exactly as an inline send —
  answering `{ id, url }`. A create that fails releases the claim. Why create on the PUT instead of inserting
  first and filling in later: a half-made handoff would show in inboxes and badges; this way nothing is visible
  until it is complete. Every statement binds the token's org (`uploadTokenOrg` → that org's system tenant), so a
  token can only ever create a handoff where it was minted. The repo cron's every-tick sweep
  (`pruneHandoffUploadTokens`) deletes tokens whose window has closed, used or not (each holds a pending
  handoff's text); a used one is kept until then, so a repeated PUT still answers 410. Deleting an account
  deletes its tokens; the table is in `ORG_TABLES`, `principal` / `recipient` in `HANDLE_COLUMNS`. **Ask has no
  shell and never mints one**: its `send_handoff` input takes the prompt inline only (a strict object — the
  upload keys are refused with `ASK_NO_PROMPT_UPLOAD`, never dropped) and the schema Ask offers the model is
  narrowed to `{ title, body }` (`ASK_NARROWED_ARGS`, `src/ai/ask/tools.ts`). The `handoff` skill uploads a
  prompt over about 2 KB when it has a shell and reports `#N` only after the PUT answers. Tests:
  `test/handoffs.upload.test.ts`. The ledger key a PUT creates with is STABLE across retries — the session's, else
  the token's own (`upload:<token hash>`) — so a create that wrote its handoff and then failed (the token released) is
  answered, not repeated, by the retried PUT.
- **MCP** (every principal): `send_handoff` (inline or upload form, above), `list_handoffs` (pending `me` + `anyone` by default; only `sent`
  shows claimed/expired), `get_handoff`, `claim_handoff` (returns one markdown block: prompt, `## Handoff
  summary`, `## Context`, then `## Read these first (not complete)` when anything matched), `expire_handoff`, `search_prompts`, `get_prompt` (fills `{{vars}}`, lists `unfilled`),
  `save_prompt` (always staged). There is no per-token rate limit in Trov today.
- Skills: `handoff`, `prompts`, and `load-context` (lists waiting handoffs and live links at session start; never
  auto-claims). Links have their own skill, `link` (below).

## Agent links — a short-lived line between two sessions (0076_10_17_staging › 0078_agent_links)

Spec: `docs/superpowers/specs/2026-10-17-agent-links.md` (its owner rulings override the text above them).
Built: the data and domain layer, the MCP tools, the cookie routes and badge, the Links tab and a link's page, the
plugin's `link` skill and its hooks, and an Ask thread as a side (`ask.md` › Agent links).

- **Storage.** `agent_links` (a per-org `number` from `org_counters` `'link'` by the `agent_links_number_ai`
  trigger — 0078 rebuilt `org_counters` so its CHECK takes `'link'`; `createOrg` seeds it), and
  `agent_link_notes` (keyed to its link by `(org_id, link_number)`, with the `side` it was written FROM —
  stored, because a self-link's two sides are one person). Session columns end in `_agent_session` (Trov's own
  `ai_sessions` is something else). DTOs and the numbers: `shared/links.ts`.
- **Writers** (`src/tools/links.ts`): direct, like handoffs — no gate, no feed, no `routeAi`, nothing from
  `src/ai/`. Every transition is ONE conditional UPDATE, explained on a miss (404 / 403 / 409 / the cap).
  `requestLink` is an agent's DRAFT (its side bound, due in 1 h); `sendLink` (requester) makes it `requested`
  (24 h) — a self-link `open` at once; `acceptLink` / `declineLink` (recipient), `cancelLink` (requester, draft or
  requested), `closeLink` (either side, open only). `createRequestFromWeb` and `requestLinkFromAsk` (Ask's
  Confirm, the thread bound as `ask-thread-<id>`) create it already sent. An open link lasts 7 days.
- **Joining** binds the caller's own side (re-join overwrites). On a self-link: the side this session is on,
  else the one with no session (recipient first), else `side` must say; one session never holds both.
- **`via`** (`mcp` | `ask` | `web`): over MCP a session starting `ask-thread-` is refused; Ask binds only that;
  the web binds none. MCP never calls the person steps.
- **Notes**: from the side the session is bound to (an unbound session is refused), or a person's own side on
  the page (a self-link's: `side`, default requester). Caps for every author: 1,000 characters, 20 per side per
  link (re-checked in the INSERT), and `LIMITS.link_note` (60 / person / hour).
- **The inbox** (`readInbox`): notes from the OTHER side, on open links whose caller's side is bound to the
  session, at most 5 per read, oldest first, the rest counted. "Open" is ONE predicate, `linkOpenSql`
  (`shared/links.ts`): open, not past `expires_at` and not idle 12 h — so a link the cron has not flipped yet is
  already ended for the inbox, `askThreadLinkNotes` and the note writer (a note on it is 409 `link has expired`). A
  note still undelivered when its link ends is never handed over by a later read; it stays in the link's thread, on its
  page. Every "live link" list is `LINK_LIVE_SQL` (built from `LINK_LIVE_STATES`). One statement when nothing waits (it stamps the
  side's `*_seen_at` and counts in its RETURNING); delivery is one `UPDATE … WHERE delivered_at IS NULL …
  RETURNING`, so each note goes once. `formatInbox` fences each note with a nonce fresh per delivery;
  `inboxHookOutput` wraps it as hook JSON (≤ 10,000 characters).
- **The 5-link cap** counts the links a person SENT that are requested or open, plus the ones sent to them that
  they accepted: a request waiting for someone does not fill their allowance; it is checked at their accept.
- **Expiry**: `expireDueLinks` (`src/platform/sweeps.ts`) every repo-cron tick — past `expires_at`, or open with
  no sign from either side (`decided_at`, `*_seen_at`) for 12 h. Deleting an account cancels or closes the
  person's live links (`src/deletion/person.ts`).
- **Over MCP** (`src/mcp.ts`), as the bearer's person, `via: "mcp"`. Five org tools: `request_link` (a DRAFT,
  returns `{ id, url, state }` — the person sends it from the url), `join_link` (an OPEN link only), `send_link_note`,
  `close_link`, and `list_links` (the four live boxes, for `load-context`; each side says whether it has joined, and
  carries its session id only when it is the caller's own side). There is NO tool for send, accept, decline or
  cancel. Each refuses an `ask-thread-` session (`bad_request`); `LinkError` codes travel like `HandoffError`'s, with
  hints for `not_member` and `limit` (`retry_after` on the hourly note limit).
- **Cookie routes** (`tenant`, `src/routes.ts`, beside the handoffs; `/api/o/<slug>/links…`) —
  the ONLY place a link is sent, accepted, declined or cancelled (besides Ask's Confirm). The actor is always the
  session's person; a body's author fields are never read. `:id` is the per-org number.
  `GET /links?box=waiting|mine|open|unbound|closed` (default `open`; another box is 400) → `{ links }`, each with
  `preview: { last: { side, author, author_kind, excerpt, created_at } | null, notes, waiting }` (`linkPreviews`: ONE
  windowed query for the listed links; `waiting` = undelivered notes from the other side, either side on a self-link;
  the excerpt is the newest note's first line cut to `LINK_EXCERPT_MAX`; a handle and a kind, never a session id; if
  it fails the list still answers without `preview`, never a 500);
  `GET /links/:id` → `{ link }` with its notes, 404 `not_found` for anyone but its two people; every answer is
  `linkForViewer`'s: the OTHER side's `session` is null (its kind, branch and seen stay), as on MCP and in Ask;
  `POST /links` `{ target, reason?, repo? }` → `{ link }` (`createRequestFromWeb`: `requested`, or `open` to oneself);
  `POST /links/:id/send|accept|decline|cancel` and `/close` `{ reason? }` → `{ link }`;
  `POST /links/:id/notes` `{ body, side? }` → `{ link }` with its notes (a person's note, own side, no session —
  the same caps, `link_note` taken on `c.var.p`). A `LinkError` is `{ error: <code>, message }` at
  `LINK_ERROR_STATUS` (a 429 from the hourly allowance adds `retry_after` and `retry-after`); anything else is
  503 `{ error, degraded: true }`, never a 500. No role check: any member, as with handoffs.
- **Badge.** `GET /badges` carries `links`: requests waiting for me (= `GET /links?box=waiting`'s length; a self-link
  never waits). `handoffs` stays handoffs only; the web adds the two for the Relay badge.
- **`link_inbox`** is a CONNECTION tool (`{ session, event? }`, no `repo` / `org`): it finds its org by session
  (`resolveLinkSession`, `data-layer.md` › Bearer — CLAUDE.md invariant 4), then `readInbox`. With `event` (a hook)
  it answers `inboxHookOutput` JSON, or `""`; without, the fenced text, or "No new notes on Trov links for this
  session." The empty path (no org, an `ask-thread-` session, nothing waiting) is never `isError` and writes no
  usage row; only a delivery runs `meterMcpTool`. Measured locally (wrangler dev, pasted token, unknown session):
  ~11 ms median, ~15 ms p95 — about 2 ms over `get_connection`.
- The server instructions (`mcpInstructions`) say a session that has joined a link calls `link_inbox` at the start of
  each reply — how a `chat` side checks without hooks. A `code` side's three hooked moments are the start of a
  reply, each `git commit` / `git push`, and the end of a reply. Site group: "Links" (`shared/mcp-tools-core.ts`), all six.
- **Ask as a side** (`ask.md` › Agent links): `request_link`, `join_link`, `send_link_note` and `close_link` are
  Ask write cards — Confirm-only, never Auto, run as the CONFIRMER — and `list_links` a read; only `link_inbox` is in
  `ASK_EXCLUDED_TOOLS` ("Ask reads link notes in its own turn"). The thread's session is `ask-thread-<thread id>`
  (kind `ask`, no branch), the id Ask claims handoffs with; only the LINK tools refuse that prefix over MCP, so
  `claim_handoff` with it still works. Confirming `request_link` is the Send (`requestLinkFromAsk`: `requested`, or
  `open` to oneself; no draft; `previewLinkRequest` builds the card and refuses a target or a cap bound to fail).
  A turn delivers the thread's waiting notes once (`readInbox`, fenced in the turn); the thread list and the thread
  read count them in one query (`askThreadLinkNotes`). Deleting the thread unbinds its side (session, kind and branch
  go null; the link stays — `src/deletion/ask.ts` `unbindLinkSides`).
- **The plugin** (0.10.0; `Stop` added in 0.13.0): the `link` skill (`plugins/trov/skills/link/SKILL.md`) carries
  the hooks in its OWN frontmatter (owner ruling 6), not a plugin-wide `hooks/hooks.json`: `UserPromptSubmit`,
  `Stop`, and `PostToolUse` on
  `Bash` with `if` `Bash(git commit*)` / `Bash(git push*)`, each an `mcp_tool` call to `plugin:trov:trov` /
  `link_inbox` with `{ session: "${session_id}", event: "${hook_event_name}" }`, timeout 5. **`Stop` closes the
  mid-reply gap**: a note that lands while the session is working used to wait for the next prompt, and nothing
  arrives in an idle session, so a side that had stopped never saw it. ONE answer shape serves every event —
  `additionalContext` on `Stop` is non-error feedback that CONTINUES the reply, so the note is read before the
  session stops; never `decision: "block"`, which would frame the other side's note as a failure. It cannot
  loop: a note is delivered once, so the next `Stop` has nothing and answers `""` (and Claude Code caps
  consecutive stop-hook continuations anyway). `SessionStart` is NOT hooked — an `mcp_tool` hook is skipped
  there (MCP isn't connected yet) and a skill's hooks aren't registered until it is invoked; `load-context`'s
  `list_links` is the session-start view. Skill hooks register
  when the skill is first invoked and last the session, so only a session that requests or joins a link ever
  calls `link_inbox` (and only it would see a hook error when the server is not signed in); `/clear` drops them,
  so the person says "join link N" again. The skill is model-invocable on purpose (no
  `disable-model-invocation`): a spoken "join link 12" must load it for the hooks to register; every write in
  it still waits for the person's word. It covers noticing (the Repo overview's `state.inFlight` + facts, then
  `git diff --name-only origin/<default>...HEAD` against open PRs and local branches / worktrees), asking,
  drafting (`kind: "code"`, the session from `$CLAUDE_CODE_SESSION_ID`), joining, notes, closing, and the chat
  case (its own short id, `kind: "chat"`, `link_inbox` at the start of each reply). `load-context` step 10 calls
  `list_links` beside `list_handoffs` and never joins or requests. Public docs: Concepts › Agent links
  (`web/src/docs-content.ts`, numbers from `shared/links.ts`) and a line in Connect's chat section; llms.txt's
  intro. `test/plugin.skills.test.ts` holds the hooks' shape and where they live.
- Tests: `test/links.test.ts`, `test/links.migration.test.ts`, `test/mcp.links.test.ts` (the tools and
  `link_inbox`'s resolution in every connection mode, through the real `/mcp`), and the six tools' rows in
  `test/isolation.mcp.test.ts` (another org's link, person and session reach nothing).

### Web (Relay › Overview, `web/src/relay.ts`)

The landing page (`#relay`, screen `relay`; the sidebar's Relay opens it, `goRelay`) shows the work moving between
your sessions: a status line, ONE picture, then two lists. It was a brochure until 2026-12 (a sentence on what Relay
is, a card per half with four counts, a connections list); the owner's call was to show the work itself. Reads:
`loadRelay` in main.ts — handoffs, links, holds (`GET /holds`), grants, tokens and Ask's state, the same routes
Relay › Holds, Settings › MCP access and Ask use; `persons` (names and photos) and `linkBusy` come from state.
Nothing here is a new read or a new route.

- **The status line** (`relayStatusWords`): "2 things need you. 3 more are in flight." Needs you = handoffs addressed
  to you (`handoffsForMe`, My Work's and the badge's rule) + link requests waiting for your answer. In flight = your
  other live links (open, requested by you, drafts) + pending handoffs you left for someone else. With nothing at
  all it says so and adds the one sentence on what Relay is (`RELAY_LEAD`). While handoffs OR links are still read
  it is a skeleton — never a guessed 0 (`relayModel(...).needs === null`).
- **The sessions line** (`relayModel` is the pure model the tests read; `relayMap` draws it). Geometry is x in
  PERCENT of the stage and y in px; the wires are one SVG stretched over the stage (`viewBox` 1000 wide,
  `preserveAspectRatio="none"`, `vector-effect:non-scaling-stroke`), everything else is placed over it by the same
  numbers. The stage has a 760px minimum and scrolls sideways inside its card on a phone; its height follows what
  is drawn (`baseY`: `BASE_Y.none` / `.near` / `.far` by how high the arcs rise; `STAGE_TAIL` with or without people).
  - **You** at the left (`HUB_X`), then a **station per client, always all three** in `KIND_ORDER` (`STATION_X`):
    Claude Code, Web chat, Ask Trov. So the line is also "your connections": a station is ON when an OAuth
    connection of that kind acts in this org (`grantsHere`: manual ones listing it, or repo-following ones; a client
    named "…Code…" is Claude Code, any other a chat) or a session of that kind is on a live link; its line says when
    it was last used, or which branch its linked session is on. OFF (connections read, none of that kind) is a
    dashed station that opens Settings; UNKNOWN (still reading) is dashed with "—". Ask Trov is on / "Off for this
    organization" / "Not set up on this server" from `GET /ask/state`, and opens Ask when on. Access tokens have no
    kind, so they are counted in the foot beside **Manage connections**. No connection of any kind: the foot says
    what connecting gives and offers **Connect an agent** (`data-relay-noconn`).
  - **Above the line**: a link between two of your OWN joined sessions is an arc of dots between their stations
    (`heroModel`'s self lines, one per pair of kinds; a small loop over one station when both sides are one kind),
    moving while a link on it is open, still under reduced motion. At the top of the arc a chip: `#n`, the topic,
    "6 notes, 2 new" (several links on one arc: "3 links"); it opens the link. A side no session has joined draws
    nothing — that link is only in the list, as on Links.
  - **On the line**: a handoff you left for yourself (sender and recipient both you) waits between you and the
    first station — "Handoff #18 is waiting" — for your next session.
  - **Below the line**: the people you share work with (`RelayPeer`, `PEER_MAX`; "+N more in the lists below"), and
    "Anyone" for a handoff you left open. A teammate on a live link hangs from the station of YOUR session on it
    (from you when no session has joined); a person at the other end of a pending handoff hangs from you. The wire
    says what it is — dots for a link (moving when open, faint while requested), dashes for a handoff, in the accent
    when it waits on you (`peerWire`) — and the words under the name say the most pressing thing first, "+N" for
    the rest (`peerWhat`): "Asks to link", "#16 for you", "Link #9", "Link #15 requested", "#17 not picked up".
    People are ordered by where their wire leaves from (you, then the stations left to right), so wires from
    different origins never cross. Someone else's handoff for anyone is not between you and them: it is only in
    the list.
  - **A request waiting for you** has its Accept / Decline in a row under the picture (`linkAccept` / `linkDecline`,
    the Links page's acts; disabled while `linkBusy`), never on it.
  - **Held now** (`relayHoldsStrip`, `relayHeld`): a strip inside the picture's card, under the line — what agent
    sessions hold right now (Resource holds, above). A hold is not a pass between sessions and a person starts
    none, so it is neither a wire nor a list. One chip per resource with something live on it (a hold, or a wait
    of yours), yours first, then the organization's, most held first, at most `HOLD_CHIPS` then "+N more": the
    key, "shared" for the org's, who holds it ("your session", "2 of your sessions", "Jose and 1 more"), "2 of 2"
    when its capacity is over 1, when the first lease ends (`holdEndsIn`, against `now`), "you wait" (the chip in
    the accent while it is held) and how many others wait. Each chip opens `#holds`; "Open holds" sits at the
    right. Nothing held says so; the org's switch off adds "Agents can't take holds in this organization."; an
    unread board is "—". Holds never enter the status line's counts, so they don't shift when the holds read lands.
    A hold carries its session id but not its client, so a hold is placed on a STATION only when it is yours and
    its session is one of yours on a live link: that station adds "Holds `mbp/heavy-job`" (another person's hold
    never lands on a station).
  - Map nodes are real `<a href>`s (`#links/<n>`, `#handoffs/<id>`) with aria-labels, as on the Links diagram; the
    section's own aria-label says the whole picture in a sentence and the SVG is `aria-hidden`.
- **Handoffs and Links** (`relayLists`): two cards side by side (one column under 860px), each a list of PASSES and
  the way into its page — its New button (New handoff / Start a link) in the head, "All handoffs and history →" /
  "All links and past links →" at the foot. At most `RELAY_ROWS` rows, then "N more."; a read still out is three
  skeleton rows; empty says what would show (`RELAY_EMPTY`). Relay has NO tab bar: these lists are the way in.
  - A handoff row (`relayHandoffRows`: pending only — for you, then for anyone, then the ones you left; newest
    first in each): sender → recipient faces with a dashed arrow, `#n` and its first line, who it is between, its
    branch, when, "with a prompt", the first of its `context.next` as **Next**, and "For you" / "Open to anyone" /
    "Not picked up" at the right. The row is a `hitArea` that opens the handoff (Claim stays on its page: a claim
    is permanent, so it is never one click from a list).
  - A link row (`liveCardOrder`, the Links cards' order): the two sides as clients (`sideAsClient`) with dots
    between, `#n` and what it is about, both sides in words (a side of yours with no session reads "a session of
    yours, not joined yet"), the reason, the newest note, and at the right Accept / Decline (above the hit), "N new",
    or its mark (nothing for an open link).
  - **Shared work** (`relayBranches`): a pending handoff and an OPEN link on the same branch (a handoff's
    `context.branch`; a link's branch topic or either side's branch; case-insensitive) name each other — "Link #12
    is live on this branch" under the handoff, "2 handoffs wait on this branch" under the link (a link not open yet
    still names the handoffs; no handoff names it).
- Test: `test/render.relay.test.ts`.

### Web (Relay › Links, `web/src/links.ts`)

- **Where.** Relay has NO tab bar (the owner's call, 2026-10-18): the sidebar's Relay opens its Overview, and
  Handoffs and Links are its pages, each a child screen ("Relay › Links", the title a back button to `#relay`).
  Routes `#links` (screen `links`) and `#links/<n>` (screen `link`), NOT under `#handoffs/` (whose second segment is a
  handoff's number); a link's page is a child of Links (crumb "Link #12", back to Links).
- **The tab** reads four boxes at once (`GET /links?box=waiting|open|mine|closed`). The story (owner, 2026-10-17)
  is linking YOUR OWN sessions — a coding agent, a web chat, an Ask thread; a teammate's session is the second case.
  It opens on **the arc diagram** (`linksHero`, `heroModel`): one STATION per client kind you have on a live link —
  Claude Code, Web chat, Ask thread, left to right (`STATION_X`), every session of that kind folded in (its card
  lists each branch / thread and the links it holds; "Claude Code · 2" only when > 1; the Ask station opens the
  thread when there is one, else Ask) — on a gentle dotted line that starts at your photo on the left. A link
  between two of your JOINED sessions is an arc ABOVE the line between their stations (one per pair of kinds,
  denser for more links; a small loop over a station when both sides are the same kind). A side of yours no
  session has joined draws nothing: that link is only in the rows, with its join hint. Teammates sit BELOW the line,
  one orb per person, a quieter arc dropping to them from the station that holds the link (from your photo when your
  side has no session); a request waiting for you pulses up toward you, its Accept / Decline in a callout under the
  picture ("Luke asks to link with you"). Words sit under stations and persons, off every arc. One canvas
  (`link-line.ts` `linkHeroCanvas`: orbs, segments with a shape — `u` over, `d` down, `o` loop — and the line, as
  data attributes; the shared orb loop); over it each station and person is a real `<a>` with an aria-label and a
  hover / focus card. Past six people, "+N more". No live link: your photo in a quiet halo, `LINKS_LEAD` and "Link
  two of your sessions". A phone shows the same diagram compressed, stations by icon alone. Under it
  `LINKS_LEAD`, then the live links as CARDS (`linkCard`, a grid of at most three across, two when narrower, one on
  a phone; order `liveCardOrder`: waiting for you, open by newest activity, then your requests and drafts). Every
  card is the SAME compact shape (~160 px), five one-line rows always in the same places, each kept when empty: the
  two sides as clients on a slim strip (icon + "Claude Code `branch`", a teammate's photo and client, "not joined";
  a dotted connector, full only while open; the full text in its title), #n · the topic · the mark · when, the
  reason, the newest note (who, excerpt, when) with "N new" at the right — or "No notes yet" / "Notes start once
  it's open" — and a footer pinned to the bottom: "join #n" with Copy / Open-in-Ask icon buttons when a side of
  yours has no session, and the steps at the right (Accept / Decline on a waiting card, which has an accent border
  and reads "Luke asks to link with you"; Close; Cancel request through confirmModal, `state.linkCancelId`; Send /
  Cancel on a draft). No canvas on a card — the diagram carries the motion. The
  card is a `hitArea`; its buttons sit above it. Then the PAST links, always shown (`pastRow`, latest
  `LINKS_PAST_SHOWN` with "Show all N", `state.linksPastAll`): a dim glyph, the topic, the reason, how it ended in
  words (`linkEndWords`: "Closed by you: Both merged", "Declined by Jose", "Cancelled by you", "Expired after 12 h
  idle", "Expired: not answered in 24 h", "Expired: never sent"), when, and its note count. A link about a person
  reads "With Luke" in the history, "Link with Luke" on its page (`linkAboutHtml`).
- **Start a link** (`linkStartCard`): the header's "Start a link" (`linkStartOpen`) opens a card in a stable slot at
  the top of the tab (the tab is `data-morph="links"`, so typing never rebuilds it). A `segmented()` picks who it is
  between: **Between my sessions** (the default: target = yourself, opens at once; two client orbs) or **With a
  teammate** (About: Person / Pull request / Branch / Ticket — a pick chip, a number, a branch). Why is the reason —
  OPTIONAL (the owner's ruling, 2026-10-18: left out or blank it is stored as "" and a card reads "No reason given",
  a past row and a link's page show none; ≤ 280, counted, "Optional · n / 280"). Send → `POST /links` (`startLink`, `{ target, reason }`); the answer waits ~1.1 s for the particles
  to cross (not under reduced motion). A link between your sessions then says how each client joins: Claude Code or a
  chat — "join Trov link #n" with Copy; Ask — "Open in Ask" (`linkJoinAsk`: a new thread with the phrase typed in its
  composer; the person sends it; also on a link page's join hint). A teammate request says "Sent to X. They accept
  it in Relay…". A refusal is said in place (`linkStartRefusal`), never a toast.
- **The link line** (`web/src/link-line.ts`): two orbs and the particles between them on ONE canvas — the
  requester's on the left, the recipient's on the right — at the head of a link's page and in the start card. It
  paints on the thinking orb's loop and clock (`thinking-orb.ts` `addOrbPainter`, one rAF loop for the page),
  in the theme's `--accent` only; the canvas is `aria-hidden` and sized in the template (`data-ll-*` attributes
  carry its mode, so a morph keeps it and its particles); a line with nothing moving is painted once and asks
  for no frames; off-screen it is skipped; reduced motion is one still frame. By state (`linkLineState`):
  draft = a flicker on the requester's side, recipient asleep; requested = a slow one-way trickle to a
  "listening" orb; open = flowing both ways, a side with no session a hollow ring that sends little; a new note
  = a pulse from its author's side (the far orb flares as it lands); declined / cancelled / expired / closed =
  stopped, both orbs dim. The start card: you are awake (your photo inside); theirs is asleep, then their photo
  in a bright ring (a person) or Trov's searching globe (a PR, branch or ticket), the stream reaching further as
  the card fills in; Send is a burst, and their orb lights; a refusal dims both. The words under the orbs and
  the state's mark carry every meaning — the line is never the only place a state is said.
- **A link's page**: topic and reason; the link line with each side in words under its orb (a self-link's two
  name its two sessions): the person and the session — "coding session on `branch`", "web chat" (with "a web chat checks for
  notes when you ask it to": that claude.ai polls on its own is not verified), "Ask thread" (a link to `#ask/<id>` on the viewer's OWN side
  only), or "waiting for a session". The notes thread says who wrote each ("@jose's agent", "@jose's Ask
  thread", "@jose"); bodies are text, never markup. A composer (1,000 characters, counted) for the viewer's own
  side, only while the link is open; on a self-link a `segmented()` "Write as" switch picks which of the two
  sessions the note is from (`side` on `POST /links/:id/notes`, default the requester's). An open link whose viewer side has no session shows "Tell your agent: join
  Trov link #12" with a Copy button.
- **Steps** (`linkActionsFor`, the one rule the buttons read; the server re-checks): requester on a draft → Send
  request, Cancel (at once); requester on a request → Cancel request, through `confirmModal`
  (`linkCancelModal`); recipient on a request → Accept, Decline (at once); either side on an open link → Close.
  Nothing on an ended link, nothing for anyone else. A step re-reads the page and the tab; a refusal's `message`
  is shown in the toast (`ApiError.detail`).
- **States** are `LINK_MARK` / `linkMark` in `marks.ts`: nothing for `open` (the normal state), a ring for a
  draft or a request, a check for closed, a square for declined, cancelled and expired, each with a `data-mtip`.
- **The page is `data-morph`ed** (`link:<n>`): the count under the composer rerenders per keystroke without
  rebuilding the page, so the box keeps its focus and caret.
- **The badge.** The sidebar's Handoffs count is `handoffOnlyBadge + linkBadge` (`render.ts`): pending handoffs for
  me (`handoffsForMe`, which My Work also counts — links stay out of it) plus link requests waiting for me (the
  Waiting box once loaded, else `GET /badges` `links`). `loadLinks` writes `listed("links", …)`.
- Tests: `test/render.links.test.ts` (each state as each viewer, each side kind, a self-link, the note authors,
  the join hint, the routes, the badge sum, the line per state, the start card and its refusals, the constellation and the rows).

## Resource holds — sessions telling each other what they are using (0095_resource_holds)

Spec: `docs/superpowers/specs/2026-12-15-resource-holds.md` (its owner rulings, and one ruling it still needs).
Built on the agent links' plumbing: the agent session id, `link_inbox` and its hooks, a direct writer with no gate.

- **What it is.** A **hold** is one session's lease on a resource named by a free key (≤ 120 characters: lowercase
  letters, digits, `. _ : / @ -`). `personal`: the person's own machine (`mbp/heavy-job`, `mbp/port:3000`) — only
  that person's sessions see and count it. `shared`: the organization's (`staging-db`). A resource takes 1 hold at
  a time unless a person raised its capacity (1 to 8). A lease is 10 minutes unless 1 to 60 is asked for.
- **Storage.** `resource_holds` (holds AND waits; `id` is the row's own random id, nothing is numbered per org;
  states `held` / `waiting`, and the ends `released` / `expired` / `notified` / `dropped`; `told_at`), and
  `resource_capacities` (`owner` = the person's handle for a personal resource, `''` for a shared one). Both in
  `ORG_TABLES`; `holder`, `ended_by`, `owner`, `set_by` in `HANDLE_COLUMNS`. The switch is `orgs.agent_holds`
  (default 1). DTOs and the numbers: `shared/holds.ts`.
- **LIVE is one predicate**: `holdLiveSql` / `waitLiveSql` (`state = … AND expires_at > now`). A lease that ran
  out frees its resource at once for every reader and writer; the cron only catches the row up.
- **Writers** (`src/tools/holds.ts`): direct, no gate, no feed, nothing from `src/ai/`.
  - `holdResource` — one batch: renew this session's live hold; retire its lapsed one; the guarded INSERT (`live
    holds < capacity` and the person under 10 live holds); end its own wait once it holds. Taken → `{ held: false,
    holders, free_at }`; with `wait`, a wait row (60 min, 10 per person). A cap that refused it is a `limit`, never
    a "taken" answer. Takes `LIMITS.hold` (240 / person / hour). Refused `forbidden` while the switch is off.
  - `releaseHold` (the session's own hold and wait; works with the switch off; releasing nothing is not an error),
    `releaseHoldById` (a person, on the web: their own, or a shared one as an admin; another person's personal
    hold is `not_found`), `setHoldCapacity` (own for personal, admin for shared; 1 deletes the row),
    `setAgentHolds` (audited `org.agent_holds`).
- **Who sees what** (`toView`, `listHolds`): a person's own personal resources and the org's shared ones. Another
  person's `agent_session` never leaves the module; a wait is listed only to its own person, others are counted.
- **Notices** (`readHoldNotices`, ONE `UPDATE … RETURNING`, each handed over once): `free` — a resource the session
  waits for has room (the wait becomes `notified`; nothing is reserved); `ran_out` — its own hold's lease ended
  without a release (found lapsed, or flipped by the cron and untold, within 6 h). `formatHoldNotices` writes one
  factual line each and quotes no note.
- **The check before a heavy command** (`heavyCheck`, `heavyReason`, `heavyHookOutput`): the person's live PERSONAL
  holds, split by session. A reason exists only when another of their sessions holds one and this session holds
  none; it names resources and times, never a note. On `PreToolUse` it is a `deny` with the reason.
- **Over MCP** (`src/mcp.ts`). Org tools: `hold_resource`, `release_hold`, `list_holds` (read-only). Connection
  tools, no `repo`: `link_inbox` now also hands over the session's hold notices (`resolveHoldSession`: exactly one
  org or nothing; the call acts in the link's org when the session has a link, else the holds'), and `hold_check`
  (`resolveHolderOrg`: the one org where the person has a personal hold in force; several → it says nothing). The
  empty path of each is unmetered and never `isError`. All four are in `ASK_EXCLUDED_TOOLS`: Ask runs no commands.
- **Cookie routes** (`tenant`, `src/routes.ts`; the person side, none of it a tool): `GET /holds` → `HoldsBoard`
  (`personal`, `shared`, `agents`); `POST /holds/:id/release`; `PUT /holds/capacity` `{ scope, resource, capacity }`;
  `PUT /holds/settings` `{ agents }` (admin). Each write answers the refreshed board. A `HoldError` is
  `{ error: <code>, message }` at its status; anything else a 503.
- **The cron** (`src/platform/sweeps.ts`, every tick): `expireDueHolds` (a hold past its lease → `expired`, a wait
  past its hour → `dropped`; `told_at` untouched) and `pruneEndedHolds` (ended rows after 7 days).
- **The plugin** (0.14.0): the `holds` skill (`plugins/trov/skills/holds/SKILL.md`) carries its hooks in its own
  frontmatter, like `link`: `UserPromptSubmit` and `Stop` call `link_inbox`; `PreToolUse` on Bash calls
  `hold_check` for a fixed list of test, build and dev-server commands, one handler per `if` (a hook's `if` takes
  one rule). Its inputs are the session and the event only: the command's text stays on the machine. A hook that
  fails or times out never blocks. The skill names the keys (`<machine>/heavy-job`, `<machine>/port:<n>`, …).
- **Web** (Relay › Holds, `web/src/holds.ts`, `#holds`, screen `holds`; back to Relay in the header): the lead, the
  admin's On / Off switch (`segmented`; a member is only told when it is off), then "Your machine" and "Shared with
  the organization": a card per resource (key, waiting count, capacity with − / + for whoever may set it), a row
  per hold (whose session, the note, repo, since, how long it still runs, Release where allowed) and the viewer's
  own waits (Stop waiting). Acts: `goHolds`, `holdRelease`, `holdCapacity`, `holdsAgents` (`runHoldWrite`). The
  Relay overview shows what is held now in a strip under its sessions line (› Relay › Overview › Held now).
- **Known gaps** (the spec's list): a personal hold lives in the org the call acted in; cooperative only; the hook
  checks but never takes or releases a hold.
- Tests: `test/holds.test.ts` (the domain), `test/mcp.holds.test.ts` (the tools, the notices and `hold_check` in
  every connection mode, through the real `/mcp`), `test/holds.routes.test.ts`, `test/render.holds.test.ts`, the
  four tools' rows in `test/isolation.mcp.test.ts`, and the skill's hooks in `test/plugin.skills.test.ts`.
