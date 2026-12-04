# Phase 3: isolation matrix coverage gaps

Code-only. Nothing here was run against a live service. The question for this phase was what the isolation
matrix does not cover, and whether anything hides in those gaps.

## Result

- **No request by one org's member reads or changes another org's rows through a route, an MCP tool or a search
  path.** Every gap that was measured was then read or pinned, and each is scoped.
- **Four findings, all low**, all at the edge where a person's link to an org ends or changes:
  - AUD-T3-01: a person who has left an org is still named on its Repo dashboard, with their current profile.
  - AUD-T3-02: two handle columns are missing from `HANDLE_COLUMNS`, so a rename or an account deletion leaves the
    old handle in them.
  - AUD-T3-03: an address an org's admin typed for a member later receives another org's digest for that person.
  - AUD-T3-04: an artifact upload URL still works after its minter is removed from the org.
- **The matrix is wide but shallow in places.** All 326 routes on the app have a matrix row, but 72 of the 251
  tenant rows measured send a request that org A's own owner is refused too, so the probe from org B proves the
  gate and nothing about the row lookup. None of the 15 `sandbox_*` MCP tools is in the MCP matrix.
- 10 passing pins were added for the gaps that mattered most (sandbox routes and tools with real rows, the search
  paths with no second-org test, a person in two orgs).

## Method

1. **Routes.** The HTTP matrix (`test/isolation.http.test.ts`) is generated from Hono's route registry and fails
   if a route has no entry, so "is the route listed" is answered by construction. Measured instead:
   - what is dispatched before the Hono app in `src/index.ts`, which the registry cannot see;
   - whether each matrix row can find anything. A throwaway test (deleted afterwards, never committed) sent each
     tenant row's own path and body as org A's owner and as A's member, with outbound `fetch` stubbed. A row that
     A's own people get a 4xx or 5xx on is "vacuous": the same request from org B says nothing about isolation
     beyond the gate. No outbound fetch was attempted by any row.
2. **MCP tools.** The names registered in `src/mcp.ts` were diffed against the keys of `MATRIX` in
   `test/isolation.mcp.test.ts`.
3. **Statements.** A scanner over every SQL literal under `src/` (using `test/helpers/sql-extract.ts`) listed the
   ones that name an org-keyed table with fewer `org_id = ?` binds than tables. All 63 were read. A second pass
   checked where each bound org value comes from, and every place a `TenantContext` is built without a member's
   request.
4. **Schema.** The built schema (all migrations applied to a scratch SQLite file) was diffed against `ORG_TABLES`
   and `HANDLE_COLUMNS`.
5. **Cross-org surfaces and search** were read end to end by two parallel readers; every finding and cited line
   they returned was reread and every test rerun here.

Evidence labels in the tables below: **read** means the handler or store was opened; **scan** means the
statement sweep only (every statement naming the table binds the context's org).

## 1. Routes and MCP tools against the matrix

### Counts

| Surface | Total | In the matrix | Not in the matrix |
| --- | --- | --- | --- |
| Routes on the Hono app | 326 (252 tenant, 74 person or platform) | 326 | 0 |
| Tenant rows measured (all but `POST /delete`) | 251 | 178 answer A's owner 2xx, 1 a 302 | 72 vacuous |
| Dispatch paths in `src/index.ts` before the app | 9 | 0 (not on the registry) | 9, each with its own tests (below) |
| MCP tools | 67 | 52 | 15 (`sandbox_*`) |

`src/routes.ts` has no `.all(` handler, so the matrix's `method !== "ALL"` filter hides no route.

### The Nov 27 sandbox routes

All ten cookie routes are in the matrix's `TENANT` list (`test/isolation.http.test.ts:420-423`): `GET /sandboxes`,
`POST /sandboxes/refresh`, `POST /sandboxes/:id/start`, `/stop`, `/preview`, `DELETE /sandboxes/:id`,
`GET /sandbox-settings`, `PUT /sandbox-settings/rules`, `PUT` and `DELETE /sandbox-profiles/:key`.

The rows are vacuous: the matrix fixture seeds no sandbox, event or profile in org A, and fills `:id` and `:key`
with values that name nothing. Read: every statement in `src/sandboxes/routes.ts` binds `ctx.orgId` (page rows
`:83-86`, events `:95-99`, settings `:179-185`, rules `:207-208`, profile write `:221-232`, profile delete `:243`),
all behind `cookieOnly` (`:37`). Phase 1 pinned start, stop, preview, delete and refresh by another org's sandbox
id (`test/audit-1203.sandboxes.test.ts:377`). This phase adds pins with real rows in A for the two pages, the
profile write and delete, and the rules write (`test/audit-1203.isolation.test.ts`).

### The 15 sandbox MCP tools

`test/isolation.mcp.test.ts` builds its server without `sandboxes: true`, and `src/mcp.ts:831` registers the
sandbox tools only with it, so none of the 15 is in the MCP matrix. `test/sandboxes.test.ts:221` pins six against
another org's id (`sandbox_get`, `_exec`, `_stop`, `_delete`, `_read_file`, `_preview_url`).

Read: all 12 by-id tools go through `onSandbox` or `ownedRow` (`src/tools/sandboxes.ts:98-106`, `:344-346`,
`:368`), which looks the sandbox up with `org_id = ?` before the runner is asked; `sandbox_list_profiles` reads
`WHERE org_id = ?` (`:446`); `sandbox_create` resolves a profile key in the caller's org (`:281-287`).
A new pin calls all 12 by-id tools with org A's sandbox id and name from an org B connection (all `not_found`, the
runner never asked), lists B's profiles, and creates from A's profile key (`not_found`).

### Dispatch paths outside the registry

| Path (`src/index.ts`) | Who is the caller | Second-org test | Verdict |
| --- | --- | --- | --- |
| `/mcp` | bearer | `test/isolation.mcp.test.ts` | covered |
| `/api/internal/metrics` | own bearer | `test/internal-metrics.test.ts` (second org) | covered |
| `POST` Stripe webhook | signature | `test/isolation.http.test.ts` (signed event) | covered |
| `POST` GitHub App webhook | signature | `test/github-app.*.test.ts` (6 of 6 use a second org) | covered; phase 6 owns the signature |
| `POST /webhook/github/:hookId` | per-hook HMAC | repo capture tests; org comes from the hook row (`src/github-hook.ts:68`) | uncovered in the matrix, read: scoped |
| `POST /webhook/hosting/:provider` | provider signature | `test/hosting.*.test.ts` (19 of 23 use a second org) | covered; phase 6 |
| `/u/…` unsubscribe (GET, POST) | signed link | `test/notifications.unsubscribe.test.ts` has no second org | uncovered; person-level by design (`email_unsubscribed` is one flag per person) |
| Artifact upload `PUT` | single-use token | `test/isolation.library.test.ts` | covered for org; **AUD-T3-04** for a removed minter |
| Artifact download `GET` | signed token | `test/isolation.library.test.ts:362-381` | covered, membership re-read |

### Vacuous matrix rows (72)

Each of these answers org A's own owner with the status shown, so the probe from org B cannot reach a row lookup.
"Scoped at" is where the statement that would run binds the org.

| Routes | Owner's own status | Why it finds nothing | Scoped at | Evidence |
| --- | --- | --- | --- | --- |
| `/sandboxes/:id` start, stop, preview, delete; `/sandboxes/refresh`; `DELETE /sandbox-profiles/:key` | 404, 503 | no sandbox or profile seeded in A; no runner | `src/sandboxes/routes.ts:83-243`, `src/tools/sandboxes.ts:101` | read, pinned here |
| `/repos/:owner/:name/apps` (GET, PUT, DELETE `:key`), `/scan`, `/one-service`, `/suggestions/:id/accept`, `/ignore`, `/suggestions/undo`; `PUT /repo/settings` | 404 | the matrix names `SaplingLearn/sapling`, the fixture's repo is another | `src/repo/scan-routes.ts:45,51`, `src/repo/scan-store.ts:65,133,145,175,197` | read |
| `/integrations/:kind…` (PUT, POST, DELETE, 7 rows) | 404 `not_configured` | nothing configured in A | `src/data/secrets.ts:200,256`, `src/repo/store.ts:406` | scan |
| `/hosting/:provider/connect`, `/disconnect`, `/test`, `/leftovers`; `DELETE /environments/:key/parts/:part`; `PUT /environments` | 404, 409, 400 | no connection in A | `src/hosting/connections.ts:84`, `src/hosting/parts.ts:46` | scan |
| `/github/repositories` (GET, POST), `/github/disconnect`, `/github/test` | 404 `not_connected` | no App binding in A | `src/github-app/store.ts:51` | scan |
| `/tags/:name/merge`, `/retire`, `/review/add`, `/review/dismiss`, `/undo-run`, `/tags/suggestions/:name/resolve`; `POST /item-tags` | 409 `starter_tag`, 404 | the tag named is a starter tag; no run | `src/tools/tags.ts:53,101,408` | scan |
| `/ai/suggestions/:id/accept`, `/dismiss`; `POST /ai/filter`; `GET /ai/ask-replay`, `/:scenario` | 403 `off`, 503 `no_key`, 404 | AI off in tests | `src/data/themes.ts:178` and the sweep | scan |
| `/ask/attachments` (POST), `/ask/attachments/:id` (DELETE), `/ask/actions/:id/undo` | 400, 404, 409 | id names nothing | `src/data/ask.ts:307-308` | scan; cross-org tests in `test/ask.*.test.ts` (contract, sharing, views) |
| `/links/:id/accept`, `/cancel`, `/decline`, `/send` | 409, 403 | the link is not in the state asked | `src/tools/links.ts:482-503,545-566` | read; `test/links.routes.test.ts`, `test/mcp.links.test.ts` |
| `/artifacts/:slug/ratify`, `/restore`, `/artifacts/fetch`, `/artifacts/upload-url`; `/prompts/:slug/publish`, `/restore`; `/doc/:slug/restore` | 409, 400 | wrong state or body for anyone | `src/tools/artifacts.ts:395-406`, `src/tools/prompts.ts:107` | read; `test/isolation.library.test.ts` |
| `/tickets/:id/assignees`, `/tickets/:id/parent`; `/needs-triage/:id/assign`; `PUT /spaces/:slug/owners` | 400, 409 | the body names a non-member or fails validation | `src/tools/writes.ts:530`; matrix edge tests cover assignee, parent, sprint | scan |
| `/imports` (POST), `/imports/:id/images`; `/ingest`; `/projects/:project/files`; `/logo`; `/people/me/avatar`; `/notifications/test-send` | 400, 409 | no file or bad body | `src/imports/runs.ts:95`, `src/data/projects.ts:39,75` | scan |
| `/billing/portal`, `/billing/upgrade`; `/admin/backfill` | 503 | no Stripe key, no queue | org from `ctx` only | scan |
| `POST /invites` | 409 `invite_exists` | the fixture already invited that address | `src/plans/state.ts:110` and the sweep | scan |

### GET rows whose answer carries no canary (24)

These answer A's own owner 2xx with no `CANARY_A` in the body, so the matrix's content check cannot fail on them:
`/ai/settings`, `/ask/settings`, `/ask/state`, `/ask/threads`, `/badges`, `/deletion`, `/feed/stats`, `/github`,
`/hosting/providers`, `/integrations/audit`, `/mcp-tokens`, `/me/dashboard`, `/notifications/outbox`,
`/notifications/policy`, `/notifications/prefs`, `/notifications/preview`, `/notifications/settings`, `/plan`,
`/sandboxes`, `/settings`, `/tags/:name/run`, `/tags/:name`, `/tags`, `/tickets/badge`.

Uncovered for content, read or scanned as scoped: `/sandboxes` is pinned here with a canary; `/ask/threads` is
pinned by the search file; `/badges` (`src/tools/badges.ts:19`), `/feed/stats` (`src/tools/feed-stats.ts:51`),
`/notifications/outbox` (`src/notifications/routes.ts:215`), `/tags` (`src/tools/tags.ts:53`) bind `ctx.orgId`;
the rest are covered by the statement sweep.

### Areas with no `isolation.*` module suite

The module suites cover knowledge, library, work and repo-people. These areas rely on the HTTP matrix plus their
own feature tests: Ask, projects, spaces and imports, tags, agent links, AI (suggestions, insights, themes,
digests, brief), hosting, sandboxes, repo apps, scans, settings and releases, integrations and secrets, the
GitHub App, sync.

Feature tests with no second org at all: `sandbox-monitor`, `projects.ask`, `projects.guards`, `projects.seed`,
`ask.actions`, `ask.attachments`, `ask.deletion`, `ask.settings`, `ask.state`, `ask.hardening`, `ai.brief`,
`ai.digests`, `releases`, `notifications.unsubscribe`, `artifacts.download`, `people`, `persons.route`,
`mcp.people`. For these the statement sweep is the evidence.

One correction to the brief: `test/fts-isolation.test.ts` is not an org-isolation test. It checks that FTS rows
are cleared between tests and never queries from a second org. The org checks for search are in
`test/isolation.knowledge.test.ts:121-164,382-408` and `test/isolation.library.test.ts:191-257`.

## 2. Invariant 4: statements that do not bind the context's org

**No D1 use outside `src/data/`.** `rg '\.DB\b'` over `src`, `shared` and `workers` matches only
`src/data/context.ts`. Static rule 1 has no allowlist.

**Statements with fewer org binds than org-keyed tables: 63 of 1,436, all fine.** Each extra table is tied by
`x.org_id = y.org_id` to a table whose org is bound (for example `src/ai/ask/refs.ts:205-326`,
`src/data/ask.ts:117-643`, `src/data/projects.ts:37-191`, `src/tools/home.ts:28,53`, `src/tools/tags.ts:200`,
`src/tools/prompts.ts:67-215`, `src/deletion/ask.ts:63-159`), or is a fragment composed into such a statement
(`src/data/themes.ts:255`, `src/imports/runs.ts:58`, `src/tools/reads.ts:150,234`, `src/tools/spaces.ts:47`,
`src/repo/facts-store.ts:11`), or is a membership resolver (`src/data/context.ts:65-164`), or the deletion's own
move of a grant (`src/deletion/tables.ts:99`).

**Where the bound org comes from.** Over the 1,235 tenant statements that name `org_id`, every bound value is
`ctx.orgId`, `c.var.ctx.orgId` or an alias assigned from one. No numbered parameter is shared between the org and
another column. No top-level `OR` sits beside an org predicate.

**Contexts built without a member's request.** Each takes its org from something Trov itself stored or signed:

| Site | Org comes from | What authenticates it |
| --- | --- | --- |
| `src/data/gate.ts:29` | path slug | membership join in the same statement |
| `src/artifacts/download.ts:152` | signed token claim | HMAC and expiry, then membership re-read |
| `src/artifacts/upload.ts:76-78` | upload-token row | the token hash; consumers re-read with `org_id = ?` (see AUD-T3-04) |
| `src/hosting/connections.ts:428`, `src/github-app/connect.ts:168` | sealed cookie | HMAC, state, handle equals session, membership, admin |
| `src/github-hook.ts:68` | hook row | HMAC against that row's secret |
| `src/github-app/webhook.ts:73,119` | `installationOrgs` / `installationRepoOrgs` (`src/platform/jobs.ts:80-103`) | App secret, then a live-installation re-check; a repo delivery reaches only orgs whose binding can read that repo |
| `src/hosting/webhook.ts:111,127` | lookup by provider account id | provider signature first |
| `src/ai/batches.ts:150-172` | Trov's own `ai_batch_requests.custom_id` | matched by request id |
| crons and sweeps (`src/repo/cron.ts`, `src/notifications/cron.ts`, `src/ai/pass.ts`, `src/sandboxes/boot.ts`) | platform unit lists | no request input |

**Joins that reach a global row (persons, identities) through a shared id.** Every tenant read of `persons` or
`identities` joins `memberships` on `ctx.orgId`, with two exceptions, both the `org_login_map` branch of a login
lookup: `src/tools/repo.ts:153-155` and `src/repo/releases.ts:229`. That is **AUD-T3-01**. The other readers do
join memberships: `src/auth/persons.ts:71,91-94`, `src/tools/reads.ts:341`, `src/data/ai-dirty.ts:73,92`.
`src/ai/ask/routes.ts:279` reads the map for a person key and returns PR numbers of the caller's own org only.

## 3. `ORG_TABLES` and `HANDLE_COLUMNS` against the schema

**`ORG_TABLES`: nothing missing.** `test/deletion.org.test.ts:26` holds it equal to the schema's tables with an
`org_id` column. Of 133 tables, 19 have no `org_id`. Those that point at an org are deleted beside it
(`src/deletion/org.ts:185-189`: `billing_checkouts.for_org`, `billing_subscriptions`, `org_grants.used_org`,
`support_reports.from_org`, `orgs`). Three keep a mention of a deleted org's id and no content:
`ai_batch_requests.custom_id` (documented as kept), `cron_cursor.last_key`, and `org_admin_audit`'s own
`org.delete` row (written with `org_id = NULL`, `src/deletion/org.ts:192`).

**`HANDLE_COLUMNS`: 121 entries, none stale, two missing.** `doc_images.uploaded_by` and
`doc_image_upload_tokens.principal` hold a handle (written at `src/tools/doc-images.ts:58,103` and
`src/imports/runs.ts:375`) and are not listed. That is **AUD-T3-02**.

Unlisted and correctly so, because they hold a GitHub login or a provider's name, not a Trov handle:
`tickets.source_author` (a test asserts it is not listed), `releases.author`, `hosting_deploys.actor`,
`events.subject_login`, `repo_events.actor_login`, `ai_sessions.actor_login`. See "Maybe" for
`org_admin_audit.target`, `org_audit.target` and `ai_dirty.scope_key`.

## 4. Cross-org surfaces by design

### Agent links

A link's two sides are always in one org, so nothing crosses orgs.

| What crosses between the two sides | Can the other side widen it | Line |
| --- | --- | --- |
| The orgs | No: both inserts write `ctx.orgId`, the recipient is a live member of that org | `src/tools/links.ts:211-240,261-266,288-295` |
| Reason, topic kind and ref, repo, handle, branch, seen or joined | No: never the other side's session id | `src/tools/links.ts:155-158`, `src/mcp.ts:733-737` |
| Notes | No: every statement binds org and link number | `src/tools/links.ts:482-503,545-566,660-762` |
| `link_inbox` picking an org by session id | No: only an org the person is a live member of and the connection reaches; ambiguous reads nothing | `src/data/context.ts:134-146`, `src/data/bearer.ts:186-190` |
| URLs in answers | No: built from `ctx.orgId` only | `src/tools/org-links.ts:11-23` |

### Shared Ask conversations

| What crosses to a sharee | Can they widen it | Line |
| --- | --- | --- |
| Org-wide share: thread text, read-only | No: every write is 404 for read access | `src/ai/ask/routes.ts:329-330`, `src/data/ask.ts:171-181` |
| By-name `continue` | Only as themselves | `src/ai/ask/routes.ts:332,538,1123-1129,1222-1223` |
| The owner's private attachments | Name only, never contents | `src/ai/ask/tools.ts:176-186`, `src/tools/artifacts.ts:309`; `test/ask.people-sharing.test.ts:190-209` |
| Re-share, export, save, move to a project, delete | Owner only | `src/ai/ask/routes.ts:973,1188`, `src/data/ask.ts:227-231` |
| Project context on a continued turn | Only if the asker can open the project | `src/ai/ask/routes.ts:505`, `src/tools/projects.ts:244-249` |
| A thread whose owner left the org | Nobody reads it | `src/data/ask.ts:152`; `test/ask.sharing.test.ts:159` |

### A person in two orgs

`sanaok` is in two orgs in the dev seed (`scripts/seed/scenarios.mjs:263`), not in the test seed, so the tests
seed their own.

| What is shared across the person's orgs | Can one org's admin change what the other sees | Line |
| --- | --- | --- |
| `persons.name`, colour, avatar | No: only the person writes them | `src/auth/persons.ts:241`, `src/tools/people.ts:151,157` |
| `persons.email`, where every org's digest goes | **Yes, if set before the person joins the second org: AUD-T3-03** | `src/notifications/routes.ts:226-237`, `src/notifications/run.ts:135-143` |
| `persons.email_unsubscribed` | No: the person or the unsubscribe link only | `src/notifications/routes.ts:99`, `src/notifications/unsubscribe.ts:83` |
| Title, responsibilities | No: per membership (pinned) | `src/orgs/repo.ts:339`, `src/tools/people.ts:60,169` |
| Ask settings, brief, notification prefs, Library prefs | No: every read and write binds org and handle (Ask settings pinned) | `src/data/ask.ts:686,693`, `src/data/person-brief.ts:30-85`, `src/notifications/resolve.ts:19-77`, `src/tools/spaces.ts:366,380` |
| Artifact download URL | No: membership re-read at download | `src/artifacts/download.ts:151-152` |
| Artifact upload URL | **Not re-checked: AUD-T3-04** | `src/artifacts/upload.ts:76-78`, `src/tools/artifacts.ts:1010-1023` |
| Handoff upload URL | No: membership re-checked | `src/tools/handoffs.ts:345-346` |
| GitHub login → person, as an org's Repo dashboard shows it | **Kept after the person leaves: AUD-T3-01** | `src/tools/repo.ts:153-155` |

## 5. FTS and quick search

Every search read filters by org in the same statement as the `MATCH`, before ranking and before `LIMIT`. Where a
row is also private to a person, that rule is in the `WHERE` too, so a hidden row cannot crowd a visible one out
of the limit.

| Path | Org predicate | Per-person rule | Second-org test |
| --- | --- | --- | --- |
| `query()` docs, feed, decisions, sprints (`GET /search`, MCP `query`, Ask) | `src/tools/reads.ts:698-701,724-726,745-747,768-770` | docs: `inLibrary()` in the WHERE | `test/isolation.knowledge.test.ts:121-164` |
| `query()` artifacts | `src/tools/artifacts.ts:553-557` | `VISIBLE_SQL` (`:309`) before LIMIT | `test/isolation.library.test.ts:191-257` |
| Quick search: tickets, docs, decisions, roadmap, prompts, feed, handoffs, people | `src/tools/quick-search.ts:194-288` | live, ratified, published; handoffs by box; people by membership | `test/isolation.knowledge.test.ts:382-408` |
| `artifact_list q`, project candidates | `src/tools/artifacts.ts:395,404-406,545-575` | `VISIBLE_SQL` | `test/isolation.mcp.test.ts:270` |
| `search_prompts` | `src/tools/prompts.ts:107` | not deleted | `test/isolation.mcp.test.ts:278` |
| `GET /ask/threads?q=` | `src/data/ask.ts:117-120,126,135-137` | `t.handle = ?` before LIMIT | none before; pinned here |
| Tag find-items, AI card candidates | `src/tools/tag-fit.ts:187-218,311-313`, `src/data/ai-cards.ts:84-150` | live docs, ratified decisions | none before; pinned here |

**FTS5 syntax.** Every query builder strips typed text to word characters and quotes each token
(`src/tools/reads.ts:618-622`, `src/tools/quick-search.ts:63-72`, `src/tools/artifacts.ts:181-185`,
`src/tools/tag-fit.ts:136-140`, `src/ai/jobs/text.ts:23-28`). `org_id` is `UNINDEXED` in every FTS table, so a
`MATCH` expression cannot address it, and the org predicate is a separate bound parameter.

**Writers.** Every FTS trigger writes with `new.org_id` or `old.org_id`. `artifacts_fts` is written in code, each
time with `ctx.orgId` (`src/tools/artifacts.ts:600-602,849-850`).

New pins: thread search across a second person and a second org; the model-side candidate reads; 16 crafted query
strings through seven reads; every row of all eight FTS tables carries its own org after insert and update.

## Findings

All four were rerun with `it.fails` swapped for `it` to read the real failure, then restored.

### AUD-T3-01: a person who has left an org is still named on its Repo dashboard

- **Where:** `src/tools/repo.ts:153-155` (`personsByLogin`) and `src/repo/releases.ts:229` (`handlesOf`) read
  `org_login_map` with no membership join. `removeMember` (`src/orgs/repo.ts:353-382`) leaves the map row.
- **What happens:** after a mapped member is removed, the org's PR list, activity and team views still resolve
  their GitHub login to their live `persons` row: current handle (it follows a rename), current display name,
  colour. The sibling resolver says the opposite is intended: "A mapped person who has since left the org reads
  as unmapped" (`src/auth/persons.ts:83-98`).
- **Invariant:** 4 in spirit (a tenant read reaching a non-member's global row through a shared id).
- **Severity:** low. One ex-member's profile fields, readable by the org they used to be in. No content of another
  org.
- **Test:** `AUD-T3-01: a person who has left an org is no longer named on its Repo dashboard (the org's login map
  stops resolving to a non-member)` in `test/audit-1203.isolation.test.ts`.
- **Observed:** `AssertionError: expected 'handle=leaver name=Private After Leav…' to be 'handle=null name=null'`
- **Fix:** add the `memberships` join to both statements, as `resolvePersonForLogin` has.
- **Confidence:** high.

### AUD-T3-02: `doc_images.uploaded_by` and `doc_image_upload_tokens.principal` are not in `HANDLE_COLUMNS`

- **Where:** `src/auth/persons.ts:261-356`. Written at `src/tools/doc-images.ts:58,103`, `src/imports/runs.ts:375`.
- **What happens:** a rename leaves the old handle in both columns, and an account deletion leaves the real handle
  where every listed column gets the tombstone.
- **Invariant:** 10 (every handle column is listed) and 11 (deletion rewrites every handle).
- **Severity:** low. Not a cross-org read: neither column is read for authorization. A deleted person's handle
  stays in rows of each org they uploaded an image to, and a freed handle taken by someone else would be credited
  with those uploads.
- **Tests:** `AUD-T3-02: a rename carries the uploader of a doc image (…)` and `AUD-T3-02: a deleted account's
  handle is left in no row (…)` in `test/audit-1203.isolation.test.ts`.
- **Observed:** `AssertionError: expected 'uploaded_by=img-author principal=img-…' to be 'uploaded_by=img-renamed
  principal=img…'` and `AssertionError: expected 1 to be +0`.
- **Fix:** add the two pairs to `HANDLE_COLUMNS`.
- **Confidence:** high.

### AUD-T3-03: an address an org's admin typed for a member receives another org's digest once that person joins it

- **Where:** `src/notifications/routes.ts:226-237`: the "belongs to no other org" guard runs only when the admin
  writes. `src/notifications/run.ts:135-143` mails every org's digest to `persons.email`. Nothing revisits the
  address when the person joins or leaves an org.
- **What happens:** org A's admin sets a member's address while they are in no other org. The person later joins
  org B. B's digest for them, with B's ticket titles, goes to the address A's admin typed, including after the
  person has left A.
- **Invariant:** none of the 16 exactly. It breaks the route's own stated rule (`routes.ts:221-225`: "otherwise
  one org's admin could redirect another org's mail").
- **Severity:** low. This is the only finding where one org's content reaches a place another org chose, but it
  needs a person with no other membership at write time. Since 0087 every new person owns a Sample workspace
  (`src/auth/routes.ts:183-188`), which the guard counts, so by reading it reaches only people from before 0087 or
  who deleted theirs. The person can see and change the address in their own settings.
- **Test:** `AUD-T3-03: the address an org's admin typed for a member is not where ANOTHER org's digest for that
  person goes` in `test/audit-1203.isolation.cross-org.test.ts`.
- **Observed:** `AssertionError: the second org's digest went to the address the first org's admin typed: expected
  'people-ops@first-org.example' not to be 'people-ops@first-org.example'`
- **Fix:** clear an admin-set address when the person joins a second org or leaves the org that set it, or mail
  digests only to an address the person set or a provider verified.
- **Confidence:** high on the mechanism. The Sample-workspace limit on reach is from reading, not a test.

### AUD-T3-04: an artifact upload URL outlives its minter's removal from the org

- **Where:** `src/artifacts/upload.ts:76-78` runs as the org's system tenant from the token row alone.
  `consumeUploadToken` (`src/tools/artifacts.ts:1010-1023`) checks page visibility for `t.principal`, never
  membership. The sibling paths do re-check: `src/artifacts/download.ts:147-152`, `src/tools/handoffs.ts:345-346`.
- **What happens:** a member mints an upload URL, is removed (tokens and grants revoked), and the URL still lands
  a version in the org, authored by the removed person.
- **Invariant:** none exactly; 4 in spirit.
- **Severity:** low. Write-only, single use, within the URL's 5-minute life, by someone who was a member minutes
  earlier.
- **Test:** `AUD-T3-04: an artifact upload URL does not outlive its minter's removal from the org` in
  `test/audit-1203.isolation.cross-org.test.ts`.
- **Observed:** `AssertionError: a removed member's upload URL still wrote a version into the org: expected
  { status: 200, versions: 1 } to deeply equal { status: 404, versions: +0 }`
- **Fix:** in `consumeUploadToken`, answer `not_found` when `memberHandle(ctx, t.principal)` is null, as the
  handoff path does.
- **Confidence:** high.

## Looked scary, not reachable

- **41 tables still default `org_id` to `'org_saplinglearn'`** (`migrations/0042_organizations.sql:265-285`). An
  INSERT that omitted `org_id` would land in the real tenant. Not reachable: `test/data-layer.static.test.ts:241-243`
  fails any tenant INSERT without `org_id` in its column list, and no trigger inserts without `new.org_id`.
  Dropping the default would remove the trap.
- **`searchThreads` counts matches for every thread in the org** (`src/data/ask.ts:126`), other people's included.
  Only the caller's own thread ids are looked up (`:128-130`), so nothing leaves the function. Pinned.
- **The upload handler runs as a system tenant.** The org comes from the token row, so a token can only write
  where it was minted (`src/artifacts/upload.ts:74-78`).
- **`link_inbox` chooses an org from a session id.** It needs a live membership and a connection that reaches the
  org, and an ambiguous session reads nothing (`src/data/context.ts:134-146`).
- **A `continue` sharee and the owner's private attachments or project.** Both are read as the asker
  (`src/ai/ask/tools.ts:176-186`, `src/tools/projects.ts:244-249`).
- **A GitHub App delivery naming a repository two orgs typed.** `installationRepoOrgs`
  (`src/platform/jobs.ts:95-102`) returns only orgs whose own binding can read that repo.
- **Sandbox profile keys are per org, not global.** Org B writing A's key creates B's own row
  (`src/sandboxes/routes.ts:221-232`). Pinned.

## Maybe

- `consumeDocImageToken` (`src/tools/doc-images.ts:74-104`) has the same shape as AUD-T3-04: it reads
  `principal` and never re-checks membership. Read, not tested. The effect is an unreferenced image row.
- `removeMember` does not clear `agent_links` or `chat_thread_people`. A removed person who rejoins gets a
  by-name share back, and an open link within its life. No access while removed.
- `org_admin_audit.target` and `org_audit.target` may hold a handle; deletion rewrites them, a rename does not.
- `ai_dirty.scope_key` holds `person:<handle>`; a rename may leave a stale mark. Not checked.
- `persons.role` is still read by Ask's person reference (`src/ai/ask/refs.ts:310`) instead of
  `memberships.title`. Nothing in the app writes it, so only an old value could show in every org.
- The admin-set-address route appears to answer 409 for everyone onboarded since 0087, because the guard counts
  the Sample workspace. That narrows AUD-T3-03 and may be a functional bug. Not tested.
- `getHandoff` and Ask's handoff reference return any handoff of the org by number, body included, while quick
  search shows only the viewer's own. Looks like the documented design; the privacy rule was not found in the docs.
- `GET /projects` returns the org's count of live projects, private ones included (`src/tools/projects.ts:360,367`).
  One integer; the comment says it is intended.
- `platform_outbox_bodies` (local-mode mail bodies) is cleared by address on account deletion
  (`src/deletion/person.ts:256`) but not on org deletion. Dev-only table.

## Needs the range

- Where a real digest goes for someone with an admin-set address and a Sample workspace, and whether any
  production person has no Sample workspace. This bounds AUD-T3-03.
- Whether the Settings page shows an admin-set address clearly enough for a person to notice it.
- Timing differences on `GET /ask/threads?q=` from the org-wide count read (`src/data/ask.ts:126`).
- The 72 vacuous rows against a seeded range: a second org with a connected repository, a hosting connection, an
  App binding, a configured integration and a sandbox, so each row's lookup is reached from the other org.

## Not covered, and why

- **Each `PLATFORM_ALLOW` entry's function** was not opened one by one. The sweep checked where org values are
  bound and where contexts are built; the allowlist's own reasons were read.
- **`POST /ask/peek`, `src/orgs/mail.ts` callers, Stripe metadata to org** were not traced line by line.
  The Stripe path has a signed-event test in the HTTP matrix.
- **`cron_cursor.last_key` handling in `src/repo/dispatch.ts`** was not read line by line.
- **Families marked "scan" in the vacuous-rows table** were not read handler by handler. The evidence is that
  every statement naming their tables binds the context's org.
- **`POST /delete`** was left out of the measurement because it deletes org A. It has its own tests
  (`test/deletion.org.test.ts`).
- **Webhook signatures and hosting providers** are phase 6. **Artifact content** is phase 4.

## Tests added

| File | Open (`it.fails`) | Passing pins |
| --- | --- | --- |
| `test/audit-1203.isolation.test.ts` | 3 (AUD-T3-01, AUD-T3-02 twice) | 3 (sandbox pages, sandbox writes, sandbox MCP tools) |
| `test/audit-1203.isolation.cross-org.test.ts` | 2 (AUD-T3-03, AUD-T3-04) | 3 (title per membership, address in two orgs, Ask settings per org) |
| `test/audit-1203.isolation.search.test.ts` | 0 | 4 (thread search, candidate reads, FTS syntax, FTS writers) |

Run one file at a time: `pnpm exec vitest run test/audit-1203.isolation.test.ts` (and the other two).
