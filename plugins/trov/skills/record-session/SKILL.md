---
name: record-session
description: Use ONLY when a person asks, in plain words or as /trov:record-session, to wrap up, record, log or capture the current Claude Code session into Trov (triggers — "record this session", "record the session", "session-end", "log this to Trov", "save what we did to Trov", "wrap up and record"). When they ask in words, load this skill and follow it; never refuse or call record_session without it. It NEVER fires on its own — a natural stopping point, a finished task, tests passing, a merged branch or the end of a conversation is not a request, and you never record a session unasked.
allowed-tools: Bash(git log:*), Bash(git branch:*), Bash(git rev-parse:*), Bash(git merge-base:*), Bash(git diff:*), Bash(gh pr view:*), Bash(gh pr list:*), Bash(gh issue view:*), Bash(uuidgen:*), mcp__trov__query, mcp__trov__get_doc, mcp__trov__record_session, mcp__trov__list_spaces, mcp__trov__list_tags, mcp__trov__upload_asset, Bash(shasum -a 256:*), Bash(sha256sum:*), Bash(wc -c:*), Bash(curl -X PUT:*), mcp__trov__get_connection, Bash(git remote get-url:*)
---

# Record Session → Trov

## Overview

At the **end** of a session, when a person asks for it, this skill records what only the session
knows — the **decisions** it made, the **findings** it produced and the **incidents** it hit — plus any
doc or ADR change, **reconciles it against what Trov already knows**, and emits ONE structured,
per-target payload that declares exactly what was touched and from what base.

**What shipped is not yours to write any more.** Trov writes it: about 45 minutes after a person's
last push, it reads the commits and merged pull requests and writes a `Shipped:` or `Status:` entry
for them (a "session digest", authored by Trov). If you also wrote one, the feed would say it twice —
so you do not, unless the person explicitly asks you for a `Shipped:` / `Status:` entry (say, their
organization has Trov's AI turned off). Every entry you DO write **cites the session's commits**
(`artifacts.commits`), so it links to the work it is about. The worker is the
**gate**: it drops no-ops, writes the feed entries at once, stages only real doc and ADR deltas for a
person, classifies each doc change, and is replay-safe.
You build the payload; you never bypass the gate and you never confirm (promote/ratify/complete).

**Core principle: observe and reconcile, never recall.** Every artifact (commit, PR, issue) is
copied from real `git`/`gh` output. Every doc/ADR you touch is first **read back from Trov** so
you write a true delta from a known base — not from memory of the conversation.

Part of the **`trov`** skill set — this is the **writer** half of the loop; the `trov` skill is the
umbrella, and `load-context` is the reader that orients before work.

## When to use / NOT use

- Use only when a person **explicitly** says: record / log / wrap up / capture this session. **One**
  payload per explicit request.
- **Never auto-fire.** A natural endpoint (tests pass, branch done) is not a trigger — an auto-firing
  writer floods the store and erodes trust.
- Never **promote, ratify, or complete** anything. Promote and ratify are cookie routes you cannot
  reach at all; `complete_sprint` IS an MCP tool — and still not yours, because a sprint
  is finished when a person says so, never because a session wrapped up. Same for resolving a ticket:
  recording work is not closing the request that asked for it.

## Which organization — pass `repo` on every call

One Trov connection covers every organization you belong to, so every Trov tool takes the repository
you are working in. Once per session, run `git remote get-url origin` and reduce it to `owner/name`
(`git@github.com:acme/app.git` and `https://github.com/acme/app` are both `acme/app`). Pass that as
`repo` on EVERY Trov call this skill makes. No remote, or not a GitHub one: leave `repo` out.

- A connection that **follows the repository** acts in the organization that has that repository
  connected. `repo_required` / `not_connected` mean NOTHING was read or written: tell the person this
  repository is not connected to any of their organizations (Trov › Org settings › Repositories) and
  stop — never pass a different repository to get an answer. `ambiguous_org` lists the candidates:
  ask the person which, then pass it as `org`.
- A **manual** connection ignores `repo` and acts in its current organization. `org_unavailable` /
  `org_not_allowed` list what it may use: ask the person, never guess, and prefer `org` on the call
  over `switch_org` (a switch moves every session that shares the connection).
- Not sure where you are? `get_connection` (same `repo`) answers: the organization this call would
  act in, the connection's mode, and what it can reach.

## Procedure

### 1. Inventory + classify

Observe what shipped and sort it into target types. Classify placement with the controlled vocab
(see Vocabulary). Feed tags come from the ORGANIZATION's own list — read it with `list_tags` before
tagging. If no tag on the list fits, send the entry with the ones that do (or none): do not force one.

| Need | Command (copy values verbatim) |
|------|--------------------------------|
| Branch | `git branch --show-current` |
| Session commits | `git log "$(git merge-base HEAD <default-branch>)"..HEAD --format='%H %s'` |
| PR | `gh pr view --json number,url` or `gh pr list --head <branch> --json number,url` |
| Issues | numbers referenced by those commits/PR, confirmed via `gh issue view <n>` |

If `gh` is unavailable, or a fact is not in `git`/`gh`, it does **not** go in artifacts. No exceptions.

### 2. Read-before-write (every doc and ADR)

Before composing ANY `doc_proposal` or `adr_draft`, orient with the read tools so you write a delta,
not a blind overwrite:

- `mcp__trov__query` to find the area's current authoritative context (respect the authority flags —
  never treat `staged_pending`/`draft`/`unpromoted` as settled).
- `mcp__trov__get_doc` for the exact slug you intend to touch. **Capture its `current_version`** and
  pass it as the doc's **`base_version`** — that records the version your edit was based on, so the
  gate can flag a stale edit. If the doc doesn't exist, it's a new slug (omit `base_version`).
- Ground **confidence** honestly against what you read. Reconfirming a settled convention is HIGH; a
  speculative or hard-to-place change is LOW.

### 3. Confidence decides the path (placement certainty, not importance)

- **HIGH** — an in-vocab placement truly fits and the change is grounded. The gate stages/appends it.
- **LOW** — the change is right to propose but you're unsure of it (its wording, its scope, whether it
  fits that page). Set it low: a doc or a decision still STAGES, flagged "Low confidence" so the reviewer
  reads it closely. **A flagged proposal is the correct outcome for an uncertain entry, not a failure.**
- **Not sure it belongs anywhere?** Leave it OUT of the batch and say so in what you tell the person
  ("I left out X — I couldn't tell where it goes"). There is no holding queue: never send `needs_triage`
  (older versions of this skill did; Trov still accepts it from them, but it is not for new sessions).
  Do not force an unrelated section to fake a clean write. (A feed entry's TAGS never hold it back: see
  Vocabulary.)

### 4. One feeder block per type (emit the contract object)

Build at most one of each, only for what the session genuinely touched:

- **Feed** — one entry **per decision, finding or incident**. `{ summary, brief, body, tags[], artifacts:{ prs[],
  commits[], issues[] } }`. Artifacts are the observed git/gh values from step 1 — **always cite the
  session's commits** (the ones the entry is about) and its PR. No entry for "what shipped": Trov writes
  that one. A session that only shipped code, with nothing decided, found or broken, writes **no feed
  entry** (it may still stage a doc or an ADR). **Its size and shape are fixed — see "Feed entry format" below.**
- **Doc** — only when the session durably changed a convention/architecture note that belongs in a doc.
  `{ slug, section, space, parent_slug?, title?, body, change_summary, confidence, base_version }`
  (`base_version` from step 2; `space` is a slug from `list_spaces` — e.g. `engineering` for
  engineering/tooling docs (the default), `product` for product docs; an unknown or archived space is
  REFUSED, and an existing doc keeps its own space whatever you send). `parent_slug` (optional) is
  another page of the same space the doc sits under in the space's page tree; one that is no valid place is
  ignored (the result says `parent_ignored`). Link to another page in the body with `[[its-slug]]` or
  `[[its-slug|the words shown]]`.
  **Images in a doc** — only uploaded ones: for each picture, `upload_asset { destination: "doc",
  sha256, size_bytes, content_type }` (png / jpeg / gif / webp, ≤ 10 MB), PUT the bytes to its
  `upload_url` unless it answers `uploaded: true`, then write `![what it shows](/img/<sha256>)` in the
  body. Do the uploads BEFORE `record_session`: a doc with a not-yet-uploaded `/img/` ref, or any other
  image source (an external URL, a `data:` URI), comes back under `refused` with the reason and is not
  staged — upload, then send the same batch again (a refused doc is not ledgered, so it stages).
- **ADR** — when the session settled a real decision. `{ title, context, decision, rationale,
  confidence }`. (Previously nothing emitted these — now they land typed in the decisions queue.)
- **Artifact links** — when the session CREATED or VERSIONED artifacts (`upload_asset` /
  `artifact_update` results earlier in the conversation carry their `slug`; the `artifacts` skill
  reports each one's `url`), link each to what it belongs to — its ticket above all, and the PR that
  shipped the work it describes: `{ slug, target_type: "ticket" | "sprint" | "pr" | "issue", target_ref }` — a ticket or
  sprint id, or a PR / issue as `owner/repo#n` (observed via `gh`, like every other artifact fact).
  Only slugs a tool call actually returned — never a slug you guess. These are NOT staged: after the
  batch is reconciled each is linked directly, as you (idempotent; a page you cannot see is
  `not_found`). Contract: `docs/artifact-contract.md`.

### 5. Assemble ONE payload and call `record_session` once

Mint a session id (`uuidgen`) — it is the **replay key**: re-running the same payload stages
nothing new. Assemble a single `IngestPayload` and pass it to the **`record_session` MCP tool** in
**one** call:

```jsonc
{
  "session": { "id": "<uuid>", "author": "ignored", "ended_at": "<ISO8601>", "skill_version": "2.0" },
  "feed_entries":        [ /* step 4 */ ],
  "doc_proposals":       [ /* step 4, with base_version */ ],
  "adr_drafts":          [ /* step 4 */ ],
  "artifact_links":      [ /* step 4 — { slug, target_type, target_ref }, only when the session produced artifacts */ ]
}
```

Call `mcp__trov__record_session` with that payload. The MCP channel carries your bearer, so the
call authenticates as you and routes through the SAME gate as the human `/ingest` path;
**`session.author` is advisory and ignored — the server stamps the author from your authenticated
principal.** Then **report the structured counts** the tool returns, e.g.
`{ "docs": { "staged": 1, "unchanged": 2 }, … }` → "3 docs: 1 staged, 2 unchanged."
`unchanged` means the gate recognised a no-op or a replay and correctly dropped it.

**A `refused` list means fix and re-send, now.** Each item is `{ slug, code, reason }`: an image not
uploaded yet (`image`), a section that is not one (`section`), a space that is not a live one of the
organization (`space`), or an archived page's slug (`archived_page`). The reason lists what IS valid —
the sections, the organization's live spaces. Correct the payload (upload the image, pick a listed
section or space; for an archived page, use another slug or leave it out and tell the person a person
must restore that page) and call `record_session` again with the SAME session id: refused items are not
ledgered, so they stage, and everything that already landed replays as `unchanged`. Never leave a refused
item unmentioned. When you sent
`artifact_links`, the result also carries `artifact_links` — one `{ slug, target_type, target_ref,
outcome }` per link, `linked` / `not_found` / `error` (with the reason) — report any that did not link.

## Feed entry format — two readers, three fields

Every entry is read two ways. The Feed's **For reading** view (the default, for people) shows only
`summary` + `brief`. **For agents** — and `get_feed` / `query` — show the full `body`. Write each field
for its reader.

- `summary` — the title. **One line, ≤ 100 characters**, starting with the type word: `Decision:`,
  `Finding:` or `Incident:` (`Shipped:` / `Status:` only when the person asked for one — see Overview).
  Inline markdown only.
- `brief` — **1–2 plain sentences, ≤ 280 characters (hard limit — over it the call fails).** The problem
  that was solved and who it helps, said so a person who uses or runs the product gets it in five
  seconds. No file names, function names, PR/issue numbers, commit shas, migrations or jargon — those go
  in `body` and `artifacts`. Not a restatement of the summary: the summary says WHAT, the brief says
  WHY IT MATTERS. Always send it.
- `body` — the **agent record**: what changed, why, the evidence, what is still open. Aim for
  **≤ 2,500 characters**. Open with the labelled lines of the entry's type (below), in order, as
  `**Label** text`; short `##` headings and short lists are fine after them. No tables, no pasted logs,
  no sign-off. Longer than that → link a doc, ADR or PR through `artifacts` instead of pasting it.
  Every character here is one the skill has to write, so don't pad.
- **One entry = one type = one subject.** A session that did two things (a decision AND a finding)
  writes **two entries**.

**The types you write — choose by what the entry is FOR:**

| Type | Use it when | Body opens with, in this order |
|---|---|---|
| `Decision:` | a call was made that is not ADR-sized | `**Decided**` · `**Because**` · `**Instead of**` |
| `Finding:` | an investigation or measurement produced a result | `**Found**` · `**Evidence**` · `**So**` |
| `Incident:` | something broke in a shared environment | `**What broke**` · `**Cause**` · `**Fix**` · `**Guard**` |

Only when the person explicitly asks for one (Trov writes these itself from the commits):

| Type | Use it when | Body opens with, in this order |
|---|---|---|
| `Shipped:` | work merged / deployed | `**What**` · `**Why**` · `**Impact**` · `**Follow-up**` (optional) |
| `Status:` | where something in flight stands, incl. what it is waiting on | `**State**` · `**Blocked on**` · `**Next**` |

**Worked example:**

```
summary: Finding: failed document indexing was invisible to everyone
brief:   Course documents students upload could silently never reach the tutor, and nobody could see
         which ones — so a failure looked like a tutor that "forgot" the course.
body:
**Found** a failed index left documents.index_status unset; nothing retried it and no screen listed it
**Evidence** 37 syllabus uploads since August had no chunks; each matched a Gemini 503 or a deploy window
**So** indexing becomes a tracked, retried job (this session's commits), with an admin list to re-run

## Found along the way
- backfill_document_chunks.py re-indexed private documents as shared — now a caller of index_document
- a wrong ENCRYPTION_KEY indexed ciphertext as course text — extracted_text now decrypts strictly
artifacts: { commits: [<the session's shas, from git log>], prs: [<its PR>], issues: [] }
```

A bad brief, and why: `Added index_status + sweeper (#658), retries 3x with lease backoff` — that is a
changelog line; it names internals and says nothing about who was hurt before.

## Vocabulary (verify before tagging)

- **Feed tags: the organization's own list.** Call `list_tags` (same `repo`) and pick from what it
  returns — each tag comes with a line on what it is for. Every organization starts with `auth`,
  `architecture`, `infra`, `api`, `ui`, `data`, and its admins add, rename, merge and retire tags, so
  never assume the list: read it.
- A tag that is NOT on the list does not block the entry. The entry is written with the tags that
  are, and the result lists the other under `suggested_tags`: it waits for an admin, who adds it to
  the list, maps it to an existing tag, or dismisses it. You cannot add a tag yourself. Suggest one
  only when the work truly has no home on the list — say so in the summary you give the person.
- **Doc sections** (`doc_proposals` only): `reference`, `context`, `decisions` — fixed
  (`shared/vocabulary.ts`). An unknown section is REFUSED (the reason lists the three) — fix and re-send.
- A feed entry has **no section** — tags alone place it.

## Hard rules (invariants)

- Never set or spoof **author** — the authenticated principal owns it, server-side.
- Never mark `'done'`, never **promote / ratify / complete**. You only append to the feed and stage docs and
  ADRs; a person confirms what was staged.
- Never **invent vocab**. In-vocab, or the gate refuses it and you fix it. Nothing in between.
- Never write **secrets or tokens** into a doc body or artifact.
- **Artifacts are observed** from git/gh, never recalled. Docs/ADRs are **read back before written**.
- **Call once.** The session id makes a re-run replay-safe, but emit one payload per explicit ask.
- **Every feed entry has a brief** — 1–2 plain sentences, ≤ 280 characters, product words only (count
  before you send; over 280 the call fails). `summary` ≤ 100 characters; `body` aims for ≤ 2,500 —
  past that, link a doc/ADR/PR instead of pasting.

## Common mistakes

- Composing a doc body from memory instead of reading the live doc first (step 2) — you lose the base
  and risk a stale rewrite.
- Listing a commit/PR/issue `git`/`gh` does not show → fabricated artifact.
- Forcing a tag or section onto work it doesn't describe → leave the tag off (or suggest one); a doc with no fitting section is left out and mentioned to the person.
- Tagging from memory instead of `list_tags` → the organization's list is its own and changes.
- Auto-firing at a natural stopping point instead of waiting for an explicit ask.
- Writing a `Shipped:` entry for work Trov will digest on its own — the feed then says it twice.
- A decision or finding with no `artifacts.commits` — cite the commits the session made.
- Writing a feed entry as a report — tables, pasted logs, several subjects in one body. Pick one
  type, open with its labelled lines, stay near 2,500 characters, and split the rest into more
  entries or a doc.
- A brief that is really a changelog line (`Added X table + Y endpoint (#12)`). Say what problem is
  gone and for whom, in words a non-engineer would use.

## Install (one-time, per teammate)

The skill ships in the repo at `.claude/skills/record-session/` and is **auto-discovered**. Configure
the `trov` MCP server by signing in (`/mcp` → trov → Authenticate) — it carries the read tools
(`query`/`get_doc`) and the session-end writer (`record_session`) over the same channel, and the batch is
recorded in the organization the call's `repo` resolves to (say which one when you report the outcome). See the repo README,
"Trov MCP setup".
