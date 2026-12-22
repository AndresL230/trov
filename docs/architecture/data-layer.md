# Data layer — tenant and platform contexts

Spec: `docs/history/canopy-multitenancy.md` §4–§8. Code: `src/data/`, `src/routes.ts`. Phases 3–5 are complete: every statement in `src/` runs
through a context, every tenant statement names its org, and `test/data-layer.static.test.ts` enforces both.
The Phase 7 cleanup is done: no code names an org, and nothing answers an org route outside `/api/o/:slug` ("Routes and gates" below). The deploy runbook: `docs/deploying.md`. Rate limits and mail: `abuse-limits.md`.
The flow a human operator follows — add an org, name its admin, set it up, invite the team: `organizations.md`.

## The two contexts

| | Type | Built by | Query surface |
|---|---|---|---|
| Tenant data | `TenantContext { orgId, userId, role, via, archivedAt }` | `resolveTenant` (slug + membership), `resolveTenantById` (a credential that names its org), `resolveSoleTenant` (the caller's one org — MCP OAuth's consent only, when no org was named), `liveTenants` (a bearer connection's reach — `src/data/bearer.ts` picks one per call), `systemTenant(p, orgId, actor)`, `catalogTenant(role)` (NO org and NO database — any read through it throws; only `src/mcp-catalog.ts`, which registers the MCP tools to describe them) | `src/data/sql.ts` |
| Platform data | `PlatformContext { actor }` | `platform(env, actor)` | `src/data/platform-sql.ts` |

Both surfaces export the same helpers — `first`, `all`, `run`, `stmt`, `batch`, `fanOut`, plus `nowIso`, `ph`,
`chunked`. D1 is reachable ONLY inside `src/data/` (the handle sits behind a module-private symbol in
`context.ts`); nothing else names `D1Database`, `env.DB`, `.prepare(` or `.batch(`.

- Every resolver is ONE statement and also reads `orgs.suspended_at`: a suspended org resolves for no one
  (`resolveTenant` / `resolveTenantById` → null; `resolveSoleTenant` → `reason: "suspended"`; bearer → `unauthorized`).
  The bearer resolver is two reads: the credential by hash, then `liveTenants` for what it can reach now.
- An **ARCHIVED** org (0094_org_archive; `organizations.md` › 5b) is the other half of the same statement, and the
  two answers differ: a SESSION resolves as always and the context carries `archivedAt`, which is what refuses its
  writes (`archiveGuard`, one middleware, no query); a BEARER resolves NOTHING (`liveTenants` and a bearer
  `resolveTenantById` bind `orgActive` — not suspended AND not archived — `src/data/archive.ts`), and
  `resolveSoleTenant` answers `reason: "archived"`. The same fragment keeps the background jobs, the AI batch
  results and an upload token out of an archived org.
- `c.var.ctx` / `c.var.p` are set by `src/data/gate.ts`. `tenantGate` is mounted ONCE, on `/api/o/:slug/*` in
  `src/routes.ts`, and meters the request — a sub-app never applies it again. See "Routes and gates" below.
- **The session and the membership are ONE read on `/api/o/:slug/*`.** `sessionGate` (`src/auth/principal.ts`)
  sees the path's slug (`tenantPathSlug`) and reads the session with `resolveSessionTenant` (`context.ts`):
  the session row by id, LEFT JOINed to `resolveTenant`'s own statement for that slug with the session's
  person as the user. The session half answers exactly as `getSessionUser` (no row or expired — `sessionLive`,
  the one expiry rule — is the 401, whatever the org half says); the org half is left on `c.var.tenantHint`,
  and `tenantGate` uses it ONLY when it is for the same person and the same `:slug` it resolves — otherwise
  (DEV_LOGIN, which reads no session; a path the hint parsed differently) it calls `resolveTenant` itself.
  Unknown slug, non-member, removed member and suspended org are the same 404; a superadmin is no member
  (`test/data-layer.context.test.ts` › the merged read).
- A repository never builds a context. A module that touches both kinds takes the tenant ctx and receives
  `p` as a parameter. (One exception: `createOrg` writes the new org's seed rows as `systemTenant(p, newId)` — and
  hands that context to its `extra`, which is how the Sample workspace's content rides in the same batch.)
- `src/data/secrets.ts` reads its key through `kekOf(ctx)`; no other module can reach a context's `Env`. The one
  other accessor is `aiKeySet(ctx)` — ONE BIT (is there an Anthropic key?), never the key — for the AI read rule
  (`ai.md` › The read rule).

## Bearer: which organization an MCP call acts in (spec §7; 0051_mcp_connection_orgs)

A credential names a PERSON and a way of choosing among that person's organizations. `src/data/bearer.ts`
is the ONLY place that choice is made; every organization it can come up with is read through `liveTenants`
(`src/data/context.ts`) — the person's membership TODAY, of an org that is not suspended, with the role held
there now. Nothing in a request can add an organization to that list: `repo` and `org` only choose within it.

| Credential | Reach (`conn.orgs`) | Acts in |
|---|---|---|
| a pasted `trov_mcp_` / `canopy_mcp_` token (`mcp_tokens.org_id`) | the one org on its row | that org, for good |
| an OAuth grant, mode `manual` | the orgs its person ALLOWED (`oauth_grant_orgs`) and is still a live member of | its CURRENT org (`oauth_grants.org_id`) |
| an OAuth grant, mode `repo` ("follows the repository") | every org its person is a live member of | the org that has the call's `repo` connected |

**Per request** — `resolveBearerConnection` (two reads: the credential by hash, then its reach). Nowhere to act
at all is the one `unauthorized` (`/mcp` → 401 `invalid_token`): an unknown / revoked / expired credential; a
token whose person left its org or whose org is suspended; a manual grant none of whose allowed orgs is live
for its person; a `repo` grant whose person is in no org. There is no 409 on `/mcp`.

**The one other bearer path** — Trov's own app metrics endpoint, `GET /api/internal/metrics` (repo setups, Phase G;
`src/internal-metrics.ts`): the SAME credentials, resolved by `resolveBearerTenant` (a token's org, a manual grant's
current one; a `repo` grant names none without a `repo`, so it is a 401 there), read-only, D1-only
(`src/data/own-metrics.ts`, every statement bound to that org — counts only), dispatched in `src/index.ts` before the
cookie-only app like `/mcp`. It is not a fourth auth class: no new credential, no new resolver.

**Per tool call** — `resolveCall(conn, { repo, org })`. Every org tool takes these two OPTIONAL arguments
(`src/mcp.ts` adds them in front of the tool's own; a tool body never sees `org`). A refusal is an MCP tool
error `{ error, code, orgs? }` and has read and written nothing; `orgs` is only ever slugs of the person's own
organizations.

- **Manual** (and a token). The current org. `org` (a slug) picks another for THIS call only — only one in
  `conn.orgs`; anything else (unknown, someone else's, one the person is in but did not allow) is one and the
  same `org_not_allowed`. If the current org has dropped out (membership gone, org suspended) while others
  remain, the call is `org_unavailable`, naming what is left — it never falls through to another org. `repo`
  is ignored.
- **Repo.** `repo` is required (`repo_required`) and must be a GitHub `owner/name` — or what `git remote
  get-url origin` prints; `shared/repo-ref.ts` `normalizeRepoRef` makes one spelling of it (`bad_request`
  otherwise). Among the person's live orgs, those with an `org_repos` row for it (typed by hand OR seen
  through the org's GitHub App installation; compared without case; not one whose `access_lost_at` is set):
  exactly one → that org; none → `not_connected` — the SAME BYTES whether the repository is unknown, connected
  nowhere, or connected only in an org the person is not in; several → `ambiguous_org`, listing those slugs,
  settled by `org`, which must be one of them (else the same `not_connected`).
- **By session — `link_inbox` only** (agent links, 0078; owner ruling 2026-10-17). A Claude Code hook cannot pass
  `repo`, so `resolveLinkSession(conn, session)` picks the org holding an OPEN `agent_links` row with the person's
  side bound to that session: `liveTenants` kind `link_session` (the same membership spine as every kind, plus an
  `EXISTS` on `agent_links` — handles on both sides, `COLLATE NOCASE`), then narrowed to what the connection can
  ALREADY reach (`conn.orgs`): a token's one org, a manual grant's allowed orgs, a repo grant's live memberships.
  Exactly one → that org; none or several → nothing is read or written (the tool answers empty, never an error).
  A session bound in an org the person has left is never found — by the spine, and again by `conn.orgs`. No other
  tool chooses this way, and it admits nothing (`admitCall` is not run: the call reads only the person's own link).
- `admitCall` then runs before the tool body: a `repo` grant's FIRST call into an org takes one of the
  person's agent-connection slots there (`admitGrantOrg`, `requirePlan` → `plan_limit`; `plans.md`).

**The connection's own tools** act in no org — except `link_inbox`, which acts in the org its session resolves
to (above): `get_connection` (handle, mode, the organization THIS call would
act in with the role there, a manual connection's current org, the orgs it can reach, and `unresolved` when it
would act nowhere — it admits nothing and reads no org's data) and `switch_org` (moves a manual connection's
current org to another it is ALREADY allowed — `setGrantCurrent`, one guarded UPDATE; it applies to every
session sharing the connection). Switching is navigation inside what the person granted. ADDING an org is
not a tool.

**What a person changes, signed in** (session cookie, `src/auth/routes.ts`; each is keyed by grant id AND
person, and binds an org through `resolveTenant`, so someone else's grant, an unknown id and an org the caller
is not in are the same 404): `POST /auth/oauth-grants/:id/orgs { org, on }` (allow / stop allowing — not the
current org `current_org`, not the last one `last_org`), `…/current { org }` (one already allowed), `…/mode
{ mode: "repo" } | { mode: "manual", org }`. The consent page asks the same question first (`auth-identity-people.md`).

**Grants from before 0051** are `manual` with exactly one `oauth_grant_orgs` row — the org already on them
(the migration's backfill) — so they resolve, and stop resolving, exactly as they did. Rows from before
org-scoping carry `org_saplinglearn` (the first org, which 0042 copied them into); every writer names the org.

**Standing at the token endpoint** (`GRANT_STANDING`): code exchange and refresh re-read whether the grant's
person is still a member of ANY org it can reach (none → refused AND revoked, `member_removed`) and whether
any of those is not suspended (none → refused, not revoked). `removeMember` drops the grant's row for that org
in its own batch and revokes a manual grant left with no org. A revoked grant holds no row at all (the
`oauth_grants_revoked_au` trigger), which is what keeps the plan's count honest.

- Tokens: `mintToken(ctx)` / `listTokens(ctx)` / `revokeToken(ctx, id)` are TENANT statements (the caller's own
  tokens for `ctx.orgId`), served at `GET|POST /api/o/:slug/mcp-tokens`, `POST …/:id/revoke`
  (`src/auth/token-routes.ts`).
- `GET /auth/oauth-grants` is user-level; each row carries `mode`, `org` (a manual one's current, or null) and
  `orgs` (allowed / used in) — only organizations the person is a member of now.
- "Admin" over MCP is `hasRole(ctx, "admin")` in the org the call RESOLVED to — `update_plan` and the lane's two
  admin exceptions (`src/tools/tickets-agent.ts`). `update_plan` is LISTED when the person is an admin in any
  org the connection can reach, and is `forbidden` on a call that lands where they are not. There is no
  allowlist of handles anywhere.
- Usage: a tool call is metered in the org it resolved to (`meterMcpTool`); a request with no tool call, in a
  manual connection's current org (`meterMcp`); a call that resolved nowhere, nowhere. `link_inbox` meters itself
  ONLY when it delivers a note: its empty path (no org, nothing waiting) writes no usage row.
- `get_repo_dashboard` reads the org's own `org_repos` / `org_environments` (`orgRepoConfig`,
  `src/tools/repo-agent.ts` — it may not import `src/integrations`, see `test/secrets.mcp.test.ts`); a bare
  `#214` resolves against the org's primary repo (`ticketLinkRepo`, `src/tools/tickets.ts`).

What this does NOT protect against: an org's manually typed repository is not verified against GitHub, so an
admin of one of a person's orgs can connect a repository name another of their orgs also uses — the result is
`ambiguous_org` (a refusal), never a silent redirect; and where only that admin's org has it, calls from that
repository land in that org, which the person is a member of.

## A ticket's and a handoff's two ids (spec §12 Q2)

`tickets.number` / `handoffs.number` (0042_organizations: allocated per org by an AFTER INSERT trigger from `org_counters`)
is the id a person or an agent SEES and TYPES. **The wire's `id` IS that number** — every route param and
body field (`/tickets/:id`, `child_id`, `after_id`, `/handoffs/:id`), every MCP argument and result, quick
search (`#12`), My Work, a sprint's ticket list, `parent_id`, each sub-row's `ticket_id`, and an artifact's
link ref (`artifact_links.target_ref` stores the number; the row has its own `org_id`). The global row `id`
never leaves the Worker: the exported functions of `src/tools/tickets.ts`, `reads.ts`, `tickets-agent.ts`
and `handoffs.ts` take and return numbers, resolve the row once (`WHERE number = ? AND org_id = ?`) and use
its `id` for joins and foreign keys (`parent_id`, `ticket_assignees.ticket_id`, `tickets_fts`). Sprints,
comments, links and history rows have no per-org number: their ids are still global.

SaplingLearn's numbers equal its ids (the organizations migration's backfill; `test/migrations.multitenancy.test.ts` asserts it and
`scripts/mt/verify-migration.mjs` checks it on a production export), so its existing links name the same
rows. `test/numbers.per-org.test.ts` drives every route and tool with row ids that differ from numbers.

**Links into an org** (`src/tools/org-links.ts`): a URL the Worker hands out — an MCP result's `url` /
`raw_url`, a digest's deep link — is `<origin>/o/<slug>/#…` (`<origin>/api/o/<slug>/raw/a/…`), built from the
org of the context that produced it.

## Which tables are which

The lists are derived from the live schema — every table with an `org_id` column is **org-keyed**. Every one
of them is also in `ORG_TABLES` (`src/deletion/tables.ts`), what an organization's deletion deletes by
`org_id`: `test/deletion.org.test.ts` fails when a migration adds an `org_id` table that list does not name.

- **Tenant tables**: every org-keyed table except the five below. That includes all content tables and their
  FTS tables, the per-user-per-org tables (`mcp_tokens`, `oauth_grants`, `oauth_codes`, `notification_*`), and an
  org's own configuration: `org_repos`, `org_environments`, `org_integration_config`, `org_login_map`,
  `org_secrets`, `org_keys`, `org_audit` (read through a tenant ctx by `src/integrations/*`, `src/data/secrets.ts`)
  and `org_github_installations` (0043_github_app — the org's GitHub App installation, `src/github-app/store.ts`), and the
  AI tables `ai_suggestions` / `ai_feedback` (0055, read and written by `src/data/ai.ts`) and `ai_dirty` (0058 —
  the router's stale scopes; nothing writes it yet),
  and `org_tags`, `org_tag_suggestions` (0056_org_tags — the org's tag list and what was suggested for it,
  `src/tools/tags.ts`; `feed-and-search.md` › Tags), and the Docs Library's `doc_spaces`, `doc_space_owners`,
  `doc_links`, `doc_imports` (0081_docs_library — `src/tools/spaces.ts`; `docs-library.md`), and `projects`,
  `project_members`, `project_pins` (0086_projects — `src/data/projects.ts`; `projects.md`).
- **Platform-owned org-keyed tables**: `memberships`, `org_invites`, `org_counters`, `org_usage_daily`,
  `org_admin_audit` — an org's place on the platform, written by `src/orgs`, `src/platform`, `src/data/meter.ts`.
  A tenant statement may read or write them too (membership checks, the settings audit) — with its `org_id`.
- **Global tables** (no `org_id`): `persons`, `identities`, `sessions`, `invites`, `oauth_clients`,
  `oauth_tokens`, `orgs`, `platform_admins`, `cron_cursor`, `abuse_counters` (0042_organizations), `sections`, `tags` (since 0057 only the STARTER tags' names: nothing reads it, an org's tags are `org_tags`),
  `ai_batches` / `ai_batch_requests` (0059 — the AI pass's Message Batches, `src/data/ai-batches.ts`: a batch carries
  several orgs' requests, so a request names its org only inside `custom_id`, and its row is deleted when the batch
  is collected; `ai.md` › Batches),
  and `org_grants`, `platform_outbox_bodies` (0044_plans — a grant is about a person before any org exists;
  its `used_org` is deliberately not named `org_id`), and `support_reports` (0049 — a person's report to the
  operator; the org it was sent from is `from_org`, for the same reason: `support.md`), and `sandbox_account_daily`
  (0091: the whole Daytona account's sandbox bill per day: the account runs sandboxes no org owns; `sandboxes.md`),
  and `instance_keys` (0096: a self-hosted instance's optional Worker keys a superadmin saved in Platform ›
  Instance; below), `platform_settings` (0099: the operator's switches, Platform › Email), and `instance_identity` / `instance_pings` (0098: a self-hosted instance's own random id, and the
  instances trov.dev heard from; `self-host-sharing.md`). An org's plan is columns on `orgs` (`plans.md`).

### Instance keys (`instance_keys`, 0096; `src/data/instance-keys.ts`)

The only platform-level encrypted store. A row stands in for ONE Worker name (`ANTHROPIC_API_KEY`, `RESEND_API_KEY`,
`MAIL_FROM`, the four `GITHUB_APP_*`, `GITHUB_CLIENT_ID` / `_SECRET`, `GOOGLE_CLIENT_ID` / `_SECRET`;
`shared/instance-keys-core.ts` `INSTANCE_KEY_NAMES`). It belongs to no org, so it has no org data key: each row carries
its own data key, made fresh on every save and wrapped by `TROV_KEK` with the same envelope as `org_keys`
(`sealInstanceKey` / `openInstanceKey` in `src/data/secrets.ts`, still the only module that encrypts or decrypts; the
KEK reaches it through `kekOf(p)`, which now takes a platform context too). Both AADs name the row, so a ciphertext
moved to another name does not open. `updated_by` is a handle (`HANDLE_COLUMNS`).

The ONE reader is `withInstanceKeys(env)`, called by `src/index.ts` at the top of `fetch` (after the canonical
redirect) and of `scheduled`. It returns the Env every later line uses: each listed name the Worker leaves empty
(unset or blank after trimming) is filled from the store, and a stored Resend key also sets `NOTIFICATIONS_MODE =
"resend"` when that var is empty. A Worker value that is set always wins. Not self-hosted, it returns the SAME Env
object and runs no statement, so trov.dev is unchanged. One `SELECT … WHERE name IN (…)` (only the names the Worker
leaves empty, none at all when it sets every one) and a decrypt per row, and what they gave is kept per isolate for
60 s (`INSTANCE_KEYS_CACHE_MS`; a `WeakMap` on the `DB` binding, keyed by the missing names and the KEKs; an empty
store too). `saveInstanceKeys`, `clearInstanceKeys` and `rewrapInstanceKeys` drop it in their isolate; others see a
change within 60 s; `{ fresh: true }` skips it (the Keys routes). The test harness drops it before each test with the
table reset (`test/apply-migrations.ts`). A failed read (the table missing, D1 down) is logged once per isolate, not
cached, and flagged on the returned Env (`instanceKeysUnread`), which then holds the Worker's own values; a row that
does not open is logged once per isolate by NAME, skipped, and named on the Env (`unreadableInstanceKeys`): never a
500. `rawEnvOf(env)` gives back the Worker's Env behind a merged one, which is how Platform tells a key set in
Cloudflare from a stored one; a stored name the merged Env does not hold is `unreadable`, never `stored`.
`rewrapInstanceKeys(p)` re-seals every row whose `kek_fingerprint` is not the current KEK's (opened with
`TROV_KEK_PREVIOUS`), each update guarded on the `wrapped_key` it read, in one batch with an `instance.key.rewrap`
audit row. Because the merge happens at the entry, every reader of
these names (the AI client and eligibility, `aiKeySet`, the mail senders, the App's JWT and webhook HMAC, the OAuth
login and callback, `GET /api/instance`) reads the stored value with no change of its own. `src/mcp.ts` never imports
this module (it imports `./secrets`); the MCP endpoint gets the merged Env from `src/index.ts`, as it always got the
Worker's.

### No tenant in the schema (`0097_no_tenant_defaults`)

Trov is multi-tenant and self-hostable, so nothing in the schema names one tenant. 0042_organizations, written for
trov.dev's first org, had given 41 tenant tables `org_id … DEFAULT 'org_saplinglearn'` and the four captured tables
`repo … DEFAULT 'SaplingLearn/sapling'` (an INSERT that forgot either landed in that org or its repository: a real
bug, #248), and seeded the org itself into every new database. 0097 rebuilt those 41 tables with the defaults gone
(0042 §3's rebuild: rows, rowids, AUTOINCREMENT counters, indexes and triggers kept), and made EVERY `org_id` a
`REFERENCES orgs(id)` — the ~20 that came from ALTER TABLE … ADD COLUMN (and `handoff_upload_tokens`, rebuilt for that
alone; 42 tables in all) had none. A connection that FOLLOWS THE REPOSITORY (`oauth_grants.mode = 'repo'`) and its
authorization code belong to no org: their `org_id` is NULL (`NO_ORG` in `src/auth/oauth.ts`; it was `''`, which the
rebuild turned into NULL), so `oauth_grants.org_id` and `oauth_codes.org_id` are the two nullable tenant columns (with
`org_admin_audit`'s instance-wide lines). It also removed the seeded org where it was provably untouched — no member, no invite, every counter still 0, no row in any org table but the ten the
migrations seed — which is a fresh install. On trov.dev that org is a real one and stays. A new self-hosted database
therefore has no organization until its first owner creates one (`SELF_HOSTING.md`).

`test/schema.no-tenant.test.ts` holds it: after every migration, no column DEFAULT anywhere is an `'org_…'` id or an
`'owner/repo'` literal (an IANA time zone is the one shape allowed); every table's `org_id` REFERENCES orgs(id), and
only those three may be NULL. A test or a seed names its org: the test seed's
org is still `org_saplinglearn` (named Mossgrove, `scripts/seed/reset.mjs` makes it, test/helpers/tenant.ts `ORG_A`).

## Writing a statement

- A predicate is written exactly `org_id = ?` / `<alias>.org_id = ?`, bound from `ctx.orgId` — never a literal,
  never a request value. One per org-keyed table the statement references, JOINs and subqueries included.
- The predicate is in the STATEMENT TEXT, not in a `clauses` array:
  `` `… WHERE t.org_id = ?${clauses.map((c) => ` AND ${c}`).join("")}` ``.
- Every `INSERT INTO <org-keyed table>` lists `org_id`; an upsert target names it (`ON CONFLICT(org_id, …)`).
- A captured row (`events`, `pr_summaries`, `issue_summaries`, `repo_events`) also lists `repo`: the delivery's, else
  the org's primary, else `''` (`captureRepo`, `src/repo/config.ts`). Neither column has a default to fall back on
  (below), so a writer that forgets one fails with NOT NULL instead of filing the row under someone else.
- A lookup by a global id is `WHERE id = ? AND org_id = ?` — another org's id reads as not found.
- FTS: `org_id` is the LAST column; every `MATCH` adds `AND <fts>.org_id = ?` in the `WHERE` that carries the `LIMIT`.
- ``fanOut(ctx, ids, (ph) => `… WHERE org_id = ? AND id IN (${ph})`, [ctx.orgId])`` — the org goes in `leading`.
- A handle from input that must be a person in the org goes through `requireMember(ctx, handle)` /
  `memberHandle` / `memberPerson` (`src/auth/persons.ts`): unknown, reserved and non-member read the same
  (`PersonError`, a `bad_request` on HTTP and MCP). A ticket's assignees and requester, a handoff's recipient
  and a sprint's `lead` (`sprintLead` — `create_sprint` and the plan write) all do.
- A bare issue ref (`#214`) resolves against the org's PRIMARY repository (`ticketLinkRepo`) or is refused:
  there is no default repository.
- SQL keywords are upper-case, and a file that imports BOTH surfaces aliases one of them (`platformFirst`).

## The static test (`test/data-layer.static.test.ts`)

It reads the source text of `src/` (extractor: `test/helpers/sql-extract.ts` — comments, strings, template
holes and regex literals are tokenised; each literal knows its enclosing calls and its top-level declaration).
A statement's surface is the helper call around it, else the file's only surface, else (a two-surface file)
the surface of whatever uses the constant it is bound to. A failure names `file:line`, the rule and the statement.

1. No D1 access outside `src/data/`. No allowlist.
2. A tenant statement has `org_id` once per org-keyed table reference, in every INSERT column list and upsert
   target, and never against a literal. A statement that cannot be attributed to a surface fails.
3. A platform statement names no tenant table, except `PLATFORM_ALLOW` (below). A stale entry fails.
4. The table lists come from `sqlite_master` / `pragma_table_info`, so a new table is covered automatically.

It is a text heuristic, not a proof — it counts `org_id` mentions, it does not check which parameter is bound —
so the isolation tests (and the §10.3 mutation check) remain the behavioural half.

### Allowlist (each entry: file + function + why — in the test)

| Where | Why |
|---|---|
| `src/platform/sweeps.ts` `expireDueHandoffs`, `pruneHandoffUploadTokens`, `pruneRepoCapture` (incl. `hosting_deploys`), `pruneSyncRuns`; `src/auth/oauth.ts` `pruneOAuth` | cross-org retention sweeps: write-only, bounded by age |
| `src/platform/jobs.ts` (`org_repos`, `org_environments`, `org_github_installations`, `org_github_installation_repos`, `org_hosting_connections`) | the cron's unit lists, the webhook's hook lookup, the GitHub App's lookups before any org is known, or past one (`installationOrgs`, `installationRepoOrgs` — 0053: which orgs an installation serves, and which of them a repository's delivery goes to), and a hosting provider's installation → org lookup (`connectionsForExternalId`: the uninstall notice, and the connect callback's one-org-per-installation check) — ids, an environment key and a repo name |
| `src/platform/repo.ts` `listPlatformOrgs` (`org_github_installations`) | the superadmin's org list: the GitHub account an org's installation is on — a name |
| `src/platform/jobs.ts` `listPartUnits` (`org_environment_parts`) | the `hosting` job's units (0057): env / part keys and a provider id — the part's settings are re-read by the unit as its org's tenant |
| `src/auth/tokens.ts` `resolveToken`; `src/auth/oauth.ts` `resolveOAuthAccessToken`, `exchangeAuthorizationCode`, `refreshAccessToken`, `revokeOAuthToken`, `grantRefusal`, `GRANT_STANDING` | credential lookup by HASH before any org is known (the row names the grant), its standing over the orgs it can reach, and the revoke of the one grant just found |
| `src/auth/oauth.ts` `listGrants`, `revokeGrant`, `ownGrant`, `setGrantMode` | Connected apps is user-level: a person's own grants across their orgs, keyed by id AND person |
| `src/auth/oauth.ts` `issueRepoAuthorization` | a grant that follows the repository is the person's and no org's: written with `org_id` NULL (it was '' until 0097_no_tenant_defaults) |
| `src/artifacts/upload.ts` `uploadTokenOrg` | upload-token lookup by hash (doc-image, handoff and artifact tokens), returning only its `org_id` |
| `src/platform/usage.ts` (whole file); `src/platform/repo.ts` `listAudit` (`org_audit`) | the superadmin's cross-org counts and merged audit trail — no content, no secret |
| `src/platform/sandbox-costs.ts` (whole file) | Platform › Sandboxes: what each org's sandboxes cost — figures and a sandbox's name, creator and profile key (`sandboxes.md` › Costs) |
| `src/platform/jobs.ts` `listPendingBoots`, `sandboxOwners`, `listSeenRunning` (`org_sandboxes`) | the sandbox boot drain's units, and the hourly cost sync's id → org lookups — ids only |
| `src/orgs/repo.ts` `removeMember` | ends the removed person's credentials' reach into that org, in the same batch (tokens revoked, each grant's row for the org dropped, a grant left with no org revoked) |
| `src/deletion/person.ts` `personStmts` (also interpolated), `addressesOf` | an ACCOUNT's deletion (`organizations.md` §8): the person's own tokens, connections, digests, prefs and attribution rows in every org, by person; the handoff feed line that names them; the `HANDLE_COLUMNS` rewrite to the tombstone, like a rename |
| `src/deletion/r2.ts` `stillReferenced` | before an R2 object is deleted: does ANY org's row (or upload token) still point at its sha — a yes/no |
| `src/deletion/tables.ts` `orgRowDeletes` (interpolated, tenant) | `DELETE FROM <t> WHERE org_id = ?` over `ORG_TABLES`, on the org's own system context |
| `src/auth/persons.ts` `renamePerson` (interpolated) | the `HANDLE_COLUMNS` update — a rename must span every org |
| `src/tools/artifacts.ts` `normalizeLinkRef` (interpolated, tenant) | `tickets WHERE number` or `sprints WHERE id` from a two-value literal, with `org_id = ?` |
| `src/tools/progress.ts` upsert on `sprint_progress` | its PK is `sprint_id` alone; guarded by `WHERE sprint_progress.org_id = excluded.org_id` (asserted) |

## Background jobs (Phase 5b — spec §8.3–§8.5)

No background entry point names an org any more: each one ENUMERATES the orgs (or finds the one a delivery
belongs to) through `src/platform/jobs.ts`, then does its work as that org's `systemTenant`.

| Entry point | Org comes from | Runs as |
|---|---|---|
| repo cron `handleRepoCron` (`src/repo/cron.ts`) | `listEnvUnits` / `listRepoUnits` — every non-suspended org | `systemTenant(p, org, "system")` per unit |
| digest crons `handleNotificationCron` (`src/notifications/cron.ts`) | `listActiveOrgIds` | the same, per org |
| the AI pass `runAiPass` (`src/ai/pass.ts`, from the repo cron on every tick with no heavy job — `ai.md`) | `listActiveOrgIds`, rotated on `cron_cursor` job `ai_pass` — and NOTHING is read while its job registry is empty (today); its batch half reads `ai_batches` (platform) | `systemTenant(p, org, "system")` per org (and per batch result's org, only if it still exists with AI on); meter rows as actor `ai-pass` |
| the digest pre-warm `prewarmDigests` (`src/notifications/cron.ts`, from the repo cron at `:50`) | `listActiveOrgIds` | the same, per org: the AI router marks each recipient's `person` scope |
| `POST /webhook/github/:hookId` (`src/github-hook.ts`) | `hookRepo(p, id)` | `systemTenant(p, row.org_id, "github-webhook")` |
| `POST /webhook/github/app` — the GitHub App's one endpoint (`src/github-app/webhook.ts`, `github-app.md`) | `installationOrgs(p, <the delivery's installation id>)` for the installation's own events, `installationRepoOrgs(p, <installation id>, <repository>)` for a repository's | the same |
| repo cron `hosting` job at `:40` (`src/repo/cron.ts`, `src/hosting/poll.ts`) | `listPartUnits` — one per (org, environment, stored part) | `systemTenant(p, org, "system")` per unit |
| `POST /webhook/hosting/:provider` (`src/hosting/webhook.ts`) | `connectionsForExternalId(p, provider, id)` after the provider's signature is verified | `systemTenant(p, org, "system")` per org — `systemRevocationDeleteStmts` deletes the secret |
| `GET /hosting/:provider/callback` (`src/hosting/connections.ts`) | the HMAC-sealed intent in the `trov_hx` cookie, then a LIVE membership check of the signed-in admin (`resolveTenantById`) | that admin's own session tenant — a public path that reads the session cookie itself, with no tenant gate in front of it |
| Test connection's 401 on an install / OAuth credential (`src/integrations/probe.ts` → `endRefusedConnection`) | the admin's session tenant | `jobTenant(env, ctx)` — `systemRevocationDeleteStmts` deletes the secret |
| the `doc_links` backfill `backfillDocLinks` (`src/platform/doc-links-backfill.ts`, from the daily cron — the DAILY trigger only, never the weekly one that fires beside it on Sunday and Monday, so it never runs twice at once) | `listActiveOrgIds`, resumed on `cron_cursor` job `doc_links_backfill` (`<org>\t<slug>`; `\u0001done` once every org was read — then it reads nothing) | `systemTenant(p, org, "system")` per org; at most 300 pages read (and 60 queries) per invocation (`docs-library.md` › Links) |
| Poll now / Poll usage / Sync GitHub (`runLockedRepoRefresh`, `runUsagePolls`, `runBackfill`, `runReconcileJob`) | the caller's `ctx` | `jobTenant(env, ctx)` — that org's system tenant; a bearer context is refused |

**The rotation dispatcher** (`src/repo/dispatch.ts`). The repo trigger keeps its cadence — `health` every
tick, `usage` at `:00`, and every 6th hour `progress` at `:10`, `reconcile` at `:20`, the cross-org prune
sweeps at `:30` — and each cadence is a JOB over UNITS: one per (org, environment) for `health` / `usage`
(key `<org>/<env key>`, in org then `position` order), one per org with a primary repo for `progress` /
`reconcile` (key `<org>`). One invocation serves units in order, starting after `cron_cursor.last_key` for
that job, while the unit's worst-case cost still fits `CRON_SUBREQUEST_BUDGET` (900 fetches; what a unit
really spent is counted through the budget's own `fetch`) and `CRON_WALL_BUDGET_MS` (8 min) is not spent;
then it stores the last key served (`''` once every unit was served). The cursor names each unit BEFORE it runs
(one small write per unit, when the job has more than one): an invocation killed inside a unit — CPU, memory, the
platform's clock, nothing a `try` catches — resumes after it, so a poison unit is served last and never starves
the units behind it. `health` goes first and may use at most half the budget on a tick that also has a heavy job.
On a tick with NO heavy job the AI pass (`src/ai/pass.ts`, `ai.md`) runs after the health pings on what they left
of the same budget — at most `AI_RUNS_PER_TICK` (12) model calls across every org, one subrequest each — with its
own cursor (`ai_pass`, one unit per org, keyed `<org>`), written only when a tick stops before the last org.
Queues stay a deferred seam: a unit runner (`runEnvJob(env, orgId, envKey, job, now)`,
`runOrgJob(env, orgId, job, now)`) is what a consumer would call, unchanged.

**A Sample workspace is in no list** (0087_sample_orgs): `listActiveOrgIds`, `listEnvUnits`, `listRepoUnits`,
`listPartUnits` and `hookRepo` all add `sample = 0`, as do the handoff expiry and gift sweeps — so no job ever runs for
it — and its outbound tenant routes (Sync GitHub, Poll now, connect / test / credentials, add a repository, Scan) are
409 `sample_org` (`reachesOutside`, `src/orgs/sample.ts`; `organizations.md` › 1e).

**Isolation.** A unit is TOTAL: it catches its own failure, logs it with `org=<id>`, records it on THAT
org's integration row (`recordSecretOutcome` → `last_error`; a success → `last_used_at`), and the loop moves
on. An org with no environment and no primary repo has no unit — no statement, no request, no log line. A
suspended org is absent from every list, and its hook reads as unknown.

**Configuration and credentials.** The repo is the org's primary `org_repos` row (`orgPrimaryRepo`), the
environments are `org_environments` in `position` order (`orgEnvironments`) — `GITHUB_REPO` and
`REPO_ENVIRONMENTS` are read by NOTHING any more (the dashboard reads use the same rows). The GitHub
credential comes from `resolveGithubCredential(ctx, env, { repo })` (`src/github-app/credential.ts`,
`github-app.md`): the org's live App installation → an installation token, else its stored `github_token`.
Every other credential comes from `resolveCredential(ctx, kind, scope)` (the org's stored secret, or null): `github_webhook` (the hook id),
`cloudflare_analytics` (`""`, + `resolveCloudflareAccountId`), `railway` and the other hosting kinds (`""`, ONE
org-wide each — a scoped one is a leftover, `hosting-providers.md`) and `metrics_endpoint` (the environment key).
Both are resolved ONLY in modules that
`src/mcp.ts` cannot reach — `src/repo/cron.ts`, `src/github-hook.ts`, `src/tools/backfill.ts`, `src/integrations/*`,
`src/github-app/*`, `src/hosting/poll.ts` (the poll, and the rollback compare's GitHub token), `src/repo/scan-store.ts`
(Scan again, and the scan's `describe` hosts) — and the revealed value is passed down as a parameter
(`src/webhook.ts` and `src/repo/github.ts` ARE reachable from MCP; `test/secrets.mcp.test.ts`). Every log
line and stored `last_error` is scrubbed of every credential the unit revealed. Whether a credential EXISTS is not a
secret: the Repo dashboard's `hostingReads` (`src/repo/store.ts`, MCP-reachable) selects `org_secrets` METADATA only —
`kind`, `last_error`, scope `''`, never `ciphertext` / `iv` / `key_version` — so the one hosting status function
(`shared/hosting-status-core.ts`) says the same "connected / not connected" there as on Org settings › Hosting.

**Webhooks.** `POST /webhook/github/:hookId`: look the row up, verify the HMAC against that repo's secret,
require the payload to name that repo (else 202 ignored), then `captureDelivery` as the org. Every refusal —
unknown hook id, suspended org, no (readable) secret, bad signature — is the SAME bare 401
`{ "error": "unauthorized" }` with NOTHING written, so a hook id cannot be probed (§8.5). Only the org's PRIMARY repo is captured today —
the capture's keys (`gh:pr:<n>:…`) carry no repo — so a non-primary repo's verified delivery is ignored.

**Email.** One digest per (person, org): each org is due on its own `notification_settings`, the outbox key
is `org:user:cadence:window`, the unsubscribe is global. The From ADDRESS is the platform's on EVERY mail
path (digest, test send, invite, welcome): `deliveryFor` builds the header, and an org's `from_address`
contributes a sanitised display name only (`platformFrom`, `abuse-limits.md`). `notification_policy` is seeded by
`createOrg` and topped up per org by the cron; the per-isolate seed in `src/index.ts` is gone.

## Routes and gates (Phase 4 — spec §5, §6)

Every session request passes `sessionGate`, then one of two things (`src/routes.ts`, `src/data/gate.ts`):

| Path | Gate | Tenant |
|---|---|---|
| `/api/o/:slug/*` — the tenant routes, the org surface (`src/orgs`, `src/integrations`) and a member's own MCP tokens (`src/auth/token-routes.ts`) | `tenantGate` | the org the path names, if the caller is a member — else 404 `{ error: "not_found" }` (unknown slug, non-member, suspended: all alike) |
| `/auth/*`, `/avatar/*`, `/org-logo/*`, `/api/orgs`, `/api/invites`, `/api/support` (and the PUBLIC `/api/support/public`, `support.md`), `/api/platform/*`, `/api/billing/*`, `/billing/*`, `/hosting/<provider>/…` | none (person-level) | none: these read and write the caller's own person, or are `requireSuperadmin`. `/auth/callback` is also where GitHub returns after the App is installed: it binds an installation only for the org and person a sealed cookie names (`github-app.md`) |

There is no default tenant: a route that needs `c.var.ctx` is defined on the `tenant` sub-app (or another sub-app
mounted under `/api/o/:slug`), and any other address no route answers is a 404.

- **Defined once, mounted once.** A tenant route is registered on `tenant` and mounted at `/api/o/:org`. A
  handler reads `c.var.ctx`, never the path. The org segment is `:org` on that mount because many routes have a
  `:slug` of their own; `tenantGate` reads its own `:slug`. The SPA names a route by its suffix (`/docs`,
  `/api/handoffs`) and `apiUrl` (`web/src/api.ts`) prefixes it with the org on screen (dropping a leading `/api`).
- **Raw artifact bytes** (`src/artifacts/raw.ts`) are a sub-app mounted at `/api/o/:slug/raw/a/…`, wrapped by
  `rawHeaders` BEFORE the gates so the session gate's 401 and the tenant gate's 404 carry the lock-down headers
  too. Another org's slug is the same 404 as an unknown one. A numbered version is browser-cacheable for a year
  (`artifacts.md` › caching). Still the app's own origin — moving them off it is §8.6.
- **The SPA shell** is answered by `src/index.ts` for `GET /<slug>/` (a valid org slug that is not in `RESERVED_ORG_SLUGS`; the old `/o/<slug>/…` is a 301 to it) and `GET /platform*` (the superadmin's area
  outside any org); neither path reaches the session gate, and both hold no data.
- **Roles** (§5.2): admin means `hasRole(ctx, "admin")` (admin or owner of the request's org) — in the repository
  (`requireRole` → `RoleError` → 403 `forbidden`) or, on a route whose 403 body predates roles, `adminGate`
  (403 `{ error: "admin only" }`). `isAdmin` and the `ADMIN_LOGINS` var are deleted.
- **Confirm verbs** (D6) — promote / reject a doc, ratify / reject an ADR, publish a prompt, ratify an artifact —
  and the whole org surface refuse a request that carries an `Authorization` header (`cookieOnly`).
- **Sync / Poll are the caller's org's**: `POST …/admin/{backfill,poll,poll-usage}` (admin+) run the same job
  functions as the cron for `c.var.ctx`'s org — its repo, environments and stored credentials. An org with
  nothing configured gets "not configured" (503 from Sync GitHub, `"not_configured"` per source from the two
  polls) and no outbound request (`test/jobs.multi-org.test.ts`).
- **Plan limits** (`plans.md`): a write a plan limits calls `requirePlan(ctx, limit)` (a per-project limit with its
  scope: `requirePlan(ctx, "project_pins", n, { project })`) / `seatGate(p, orgId, …)`
  in its REPOSITORY and lets the `PlanLimitError` go — `app.onError` (`src/routes.ts`) answers 402
  `{ error: "plan_limit", limit, used, cap, plan, status, message }` for every route. A route that catches
  every error itself (`src/integrations/routes.ts` `guard`) rethrows it.
- **Rate limits** (`abuse-limits.md`): a route that sends mail, stores bytes or answers a lookup takes one unit
  with `rateLimited(c, "<key>")` after its validation and role gate — 429 `{ error: "rate_limited", retry_after }`.

### People, invites, attribution

- **Sign-in** (§5.1, `src/auth/onboard.ts`): no GitHub org is checked. A known identity signs in; a new identity
  whose provider-VERIFIED email is another identity's `verified_email` is linked to that person (never
  `persons.email`, which is an editable notification address); otherwise the identity reaches onboarding —
  sign-up is OPEN: any GitHub account, and any Google account whose address Google has verified (an
  unverified Google address is refused before the fork). No invite is needed (`auth-identity-people.md`). `identities.verified_email` is written at every
  sign-in; `identities.provider_uid` (0042_organizations) pins a GitHub identity to the account's numeric id, and a sign-in
  with the same login but another id is refused.
- **Onboarding creates a person and their Sample workspace** (`src/orgs/sample.ts`, `organizations.md` › 1e) — an org
  they own, made up, inert — and no other membership: a new person accepts an invite (`/api/invites`) or creates an
  org (`/api/orgs`), and the welcome mail goes out then (never for the sample: `neverJoined` skips it).
- **Invitation and welcome mail** (`src/orgs/mail.ts`, 0042_organizations). An e-mail invite created through
  `POST /api/o/:slug/invites` — or by the superadmin naming an owner — is MAILED as the inviting org, and the
  outcome is on its row: `name`, `mail_status` (`sent` / `failed` / null = none), `mail_at`, `mail_error`.
  `POST …/invites/:id/resend` mails a pending one again (409 `no_address` for a GitHub-login invite, which is
  never mailed). The mail's only link is the site root. The welcome is sent on a person's FIRST membership of
  any org (`neverJoined`, asked before the join is written) to a provider-verified address. Neither can fail
  the request that caused it.
- **Attribution** (C-1): Org settings › Members' login map (Unmatched logins) writes `org_login_map` (admin+), never `identities`.
  `resolvePersonForLogin(ctx, login)` / `memberGithubLogins` read the map first, then a MEMBER's own GitHub identity.
  Every read of the map joins `memberships` — the Repo dashboard's `personsByLogin` (`src/tools/repo.ts`) and
  Releases' `handlesOf` (`src/repo/releases.ts`) included: a mapped person who has LEFT the org reads as a bare
  GitHub login there, like any stranger. The map row stays, so rejoining names them again.
- **`persons.email`**: the person sets their own (`PUT …/notifications/prefs`); an org admin may set it only for a
  member who is in NO other org (`PUT …/notifications/persons/:handle` — 404 for a non-member, 409 otherwise; the
  person's own Sample workspace is not counted). `persons.email_set_by_org` (0093) records who set it, and every
  send reads the address through `ORG_ADDRESS` (`src/notifications/run.ts`): an admin-typed address receives only
  that org's mail — `notifications.md` › Address.
  It is a notification address, not an identity and not unique: neither route says whether an address is on
  someone else's row (`abuse-limits.md`).
- **Residue of login-based identity** (invites by GitHub login, `org_login_map`, identities not yet pinned):
  `abuse-limits.md` › Residual risks.

## Round trips

Every `first` / `all` / `run` and every `batch` is a round trip to the D1 primary (region ENAM — `env.md` ›
Placement), and a request's latency is set by the longest CHAIN of them, not by their number. So a handler
starts every read it can at once (`Promise.all`, or a promise chained on exactly the read it needs) and awaits
in series only what truly depends on an earlier answer. D1 queries do not count against the Worker's
six-connection limit (fetch / KV / R2 / Cache do), so a wide `Promise.all` of reads is not throttled; a
`batch` is also one trip, but runs as one transaction and takes prepared statements, so it suits a fixed set
of statements rather than the repository functions a projection calls.

A reader that may run beside others AWAITS its statement inside an `async` function (`return await all(…)`),
never returns the helper's promise: when a statement fails at once (a binding whose `prepare` throws — the
tests' "D1 is down" fakes), a promise handed back out of an `async` function is already rejected before the
caller's handler reaches it, and workerd reports it as an unhandled rejection (`pnpm test` then exits 1). A
plain (non-`async`) function that returns the helper's promise is fine (`getPerson`).

- **`getRepoDashboard`** (`src/tools/repo.ts`) is a dataflow: each read starts once what it depends on is
  known, and the projection waits once. The chains: `prs_reconciled` → the PR states (+ `recordingSince`, or
  the ticket counts) → approvals and checks (checks also wait for the branch heads); a captured run → its
  recording start + failure rows → the daily rate / the uncapped count; the usage points + the parts → the
  usage "ever?" read (and the extras read, once the parts say a provider has extras); the parts → the
  repository's apps (`listRepoApps`, its own reads side by side) → the narrowed part infos. Then the steps that
  need the whole wave: the App menu's scope (`readScope`, multi-app repositories only) and the Overview's facts
  (`readRepoFacts`, one `Promise.all` with the org's repositories read beside it — only the CI counts wait on
  that). Conditional reads are still taken only on the path that needs them: the statements run, and the
  answer, are the ones a serial run gave. `ticketCounts`, `listAllParts`, `branchHeads` and `list_sprints` read
  their own parts side by side.
- **`/auth/me`**: the session, then everything else in one `Promise.all`.
- **`/api/o/:slug/*`**: the session and the membership in one statement (above).

| Request (test seed) | Serial before → after | Statements before → after |
|---|---|---|
| `getRepoDashboard`, everything captured | 42 → 6 | 58 → 58 |
| `getRepoDashboard`, environments but nothing captured | 34 → 7 | 48 → 48 |
| `GET /api/o/:slug/repo/dashboard`, everything captured (gates + the repository and environments side by side + dashboard) | 40 → 7 | 54 → 53 |
| `GET /auth/me` | 5 → 2 | 8 → 8 |
| any `/api/o/:slug/*` request: the gates | 2 → 1 | 2 → 1 |
| `/mcp` with a pasted token: the `last_used_at` write | every call → at most once a minute | |

**A trip's own cost is its query plan.** A statement that compares without case (`person = ? COLLATE NOCASE`,
like every handle) needs an index with THAT collation — SQLite cannot use a BINARY one for it. `identities` has
`idx_identities_person_nocase` (0075) for every read of a person's identities (`listIdentities` on `/auth/me`,
`memberGithubLogins`, the profile, the deletion): each was a full scan before. The captured rows
(`repo_events`) are read by org first, so their indexes LEAD with `org_id` (0100; before it an org's dashboard walked
every org's rows of a kind); only the retention sweeps name no org. `test/perf.indexes.test.ts` holds
those plans with EXPLAIN QUERY PLAN; a new hot read that must stay a search goes there.

`test/helpers/d1-count.ts` wraps the D1 binding and counts both numbers (every trip waits the same short
delay, so `serial` is the longest chain of trips that each waited for an earlier one); `test/perf.round-trips.test.ts`
pins the table. A change that puts a read back in series fails there.

## Tests

`test/helpers/tenant.ts`: `systemCtx(org?)`, `tenantCtx(handle, role?, { orgId, via, env })`,
`bearerCtx(handle, role?, env?, orgId?)`, `mintTokenFor(handle, orgId?)`, `credentialOf(request)`,
`platformCtx`, `ensureMember`, `ORG_A`, `ORG_B`. `test/mcp.connection-scope.test.ts` drives the rule above end to end
(consent → token → `POST /mcp` → Settings routes) for both modes. `test/isolation.mcp.test.ts` is the MCP matrix: its entries are
checked against the server's own registry, so a new tool needs an entry (what to call it with from the other org). `test/helpers/org-config.ts`: an org's repo / environment rows
(`addOrgRepo`, `setOrgEnvironments`), and the one-org call shapes of the background entry points for the
SaplingLearn-only suites (`syncOrgConfig` copies the test Env's `GITHUB_REPO` / `REPO_ENVIRONMENTS` into its rows,
as 0042_organizations did, and stores its old credential vars as the org's own secrets). Fixture SQL may use `env.DB` directly; the raw `first` / `all` /
`run` helpers for it live in `test/helpers/db.ts` (production has none). Each module has an isolation
assertion in `test/isolation.*.test.ts`: write through `systemCtx(ORG_B)`, read through `systemCtx()`, expect nothing.

`test/isolation.http.test.ts` is the route-level matrix (§10.2), generated from the Hono route registry: a route
registered on the app with no entry in `TENANT` / `LEGACY_ONLY` / `PLATFORM` fails the suite. Add the entry — a
body that would succeed against org A — with the route (and its prefix to `NO_ALIAS` if it has no old-path
twin). `seedPerson("admin-user")` is the suite's org ADMIN
(`FIXTURE_ADMIN`); `AnyaL512` is the seed org's (`org_saplinglearn`, named Mossgrove) owner; `seedPerson(h, { email, verified: true })` records the
address as provider-verified. Role gates: `test/role-gates.http.test.ts`; sign-in: `test/signin.multitenant.test.ts`;
limits and mail: `test/abuse-limits.test.ts`.
