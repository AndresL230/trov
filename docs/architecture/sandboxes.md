# Sandboxes

An organization's agents can create and drive **sandboxes** over MCP: cloud Linux VMs (Daytona) to clone a repo
into, install, run tests, start a dev server and open it in a browser. Trov does the deciding (who is calling,
which org, whether the org has sandboxes on, whether a sandbox is the org's); a second Worker in this repo,
**trov-sandbox** (`workers/sandbox/`), does the running. It holds the Daytona API key, so no MCP path in Trov reads a secret (docs/history/canopy-multitenancy.md D14,
`test/secrets.mcp.test.ts` unchanged).

Code: `src/tools/sandboxes.ts` (the switch, ownership, names, the record, the runner call, reading boots), the
`sandbox_*` tools in `src/mcp.ts` (`registerSandboxTools`), the `sandboxes` limit in `shared/plans.ts` and
`src/plans/gate.ts` (`sandboxAccess`), `src/sandboxes/` (`routes.ts` the cookie routes, `boot.ts` starting profile
boots, `pending.ts` the note between them, `costs.ts` the hourly cost sync), `shared/sandboxes-core.ts` (DTOs, profile
validation, the story rule), `shared/sandbox-costs-core.ts` (the cost DTOs, list rates, running time, the formats),
`src/platform/sandbox-costs.ts` (Platform › Sandboxes' read).
Migrations: `0089_sandboxes.sql`, `0090_sandbox_monitor.sql`, `0091_sandbox_costs.sql`, `0092_sandbox_reservations.sql`. The runner: `workers/sandbox/` (`src/index.ts` the endpoint,
`src/ops.ts` each op and the org label, `src/daytona.ts` the REST client, its own `wrangler.toml`). Tests:
`test/sandboxes.test.ts`, `test/sandbox-monitor.test.ts` and `test/sandbox-costs.test.ts` (Trov's half), `test/sandbox-runner.test.ts` (the runner against a fake Daytona) — both in
`pnpm test`, both typechecked by `tsconfig.worker.json`.

## The switch: the `sandboxes` limit

Sandboxes run on Trov's Daytona account, so they are a plan limit, LISTED on the pricing page (`plans.md`):
**Free none, Pro (`team`) 3 at once, Enterprise no limit** (the legacy `personal` plan none). A superadmin can still
give one organization its own number in Platform, and an override of **0 turns sandboxes off** for that org whatever
its plan. `sandboxAccess` (src/plans/gate.ts) answers the three cases the screens tell apart: `on` (with the cap),
`not_included` (the plan's number is 0, or the plan is canceled) and `off` (the override is 0). `sandboxesEnabled`
(src/tools/sandboxes.ts) is true only when

- the `SANDBOX` binding exists (env.md › Bindings),
- the org is not a Sample workspace (`orgs.sample`), and
- `sandboxAccess` reads `on`.

On a **self-hosted** copy (`TROV_SELF_HOSTED`, `plans.md` › Self-hosted) every org reads as Enterprise, so
`sandboxAccess` is `on` with no limit and sandboxes work exactly when the `SANDBOX` binding is configured: the
operator deploys trov-sandbox with their own `DAYTONA_API_KEY` (below) and keeps the `[[services]]` block, or drops
the block and nothing sandbox-related is listed. An override of 0 still turns them off for one org.
Without the binding `GET /api/instance` says `sandboxes: false` and the web app follows it (`hasSandboxes`,
`web/src/instance.ts`): no sidebar row, Org settings tab, Platform tab or Sandboxes limit row, and an old
`#sandboxes` link shows one line saying they are off (`test/render.selfhost-sandboxes.test.ts`).

Otherwise **every** sandbox tool is refused `not_enabled` before anything is asked of the runner, its message naming
the plan when that is why — turning them off cuts off the org's existing sandboxes too (they then stop and delete on
their own: below). A profile boot still `pending` is refused the same way: `drainBoots` settles it `failed` ("Sandboxes
aren't turned on for this organization…") without minting a token or asking the runner.

## Listing

The tools are listed only when the binding exists AND an organization the connection can reach has sandboxes on
(`connectionHasSandboxes` in `handleMcp`, remembered per org for a minute per isolate, so a superadmin's change
shows within a minute). So the public tool reference (`mcp-catalog.ts`, built with no binding), the Sample
workspace and the connector directory's reviewers never see them. A call that lands in an org without them is
refused `not_enabled`, like `update_plan` for a non-admin. The six that only read are `readOnlyHint`;
running a command, writing a file, stopping, configuring and deleting are `destructiveHint` (`src/mcp-annotations.ts`).

| Tool | Runner op |
|---|---|
| `sandbox_list` | `list` — also returns the org's `limit` |
| `sandbox_list_profiles` | none — D1 only: the org's profiles, env var NAMES never values |
| `sandbox_create` | `create` — the plan's slot is taken first (`reserveSandboxSlot`, below); `name`, `profile`, `branch` (below) |
| `sandbox_get`, `sandbox_start`, `sandbox_stop`, `sandbox_delete` | `get`, `start`, `stop`, `delete` |
| `sandbox_configure` | `configure` — auto-stop minutes, public previews |
| `sandbox_exec` | `exec` — waits, ≤ 600 s, last 60,000 chars of output |
| `sandbox_run_background`, `sandbox_logs` | `run_background`, `logs` — a session command and its output |
| `sandbox_list_files`, `sandbox_read_file`, `sandbox_write_file` | `list_files`, `read_file`, `write_file` |
| `sandbox_preview_url` | `preview_url` — signed (1 h default) unless public |

## Ownership, twice

`org_sandboxes` (0089) holds one row per sandbox created through Trov: `(org_id, sandbox_id)`, `created_by`, and
`deleted_at` / `deleted_by` (both handles, `HANDLE_COLUMNS`; in `ORG_TABLES`). Every tool that names a sandbox
looks it up there **first** (`ownedRow`, by id or by name): not the org's live row → `not_found`, and the runner is never asked.
The runner then checks again: it labels every sandbox it creates `trov_org=<org id>` and `trov_created_by=<handle>`
(set last, so nothing passed in overrides them) and answers `not_found` for any sandbox whose label is not the
org it was told — so a wrong id from Trov still cannot reach another org's VM. Sandboxes are shared within the
org: any member may use any of the org's sandboxes.

The actor sent with each op is the bearer's handle (`ctx.userId`, invariant 3); nothing the agent passes names it.

## Names

A sandbox has a Trov name (`org_sandboxes.name`, 0090): what people see on Operate › Sandboxes and what an agent may
pass instead of the id. `sandbox_create`'s `name` (lowercase letters, digits and dashes, at most 40,
`SANDBOX_NAME_RE`) must be unique among the org's LIVE sandboxes (`conflict` otherwise); without one Trov picks the
profile's key (or `sandbox`) and four random hex characters. A row from before 0090, or one reconcile added, is named
the first time it is listed. Daytona's own name is left alone: it is unique across Trov's whole account, not per org.

## The record: `sandbox_events`

Every operation on a sandbox writes ONE row (`recordEvent`): `tool`, a `subject` (the command, the path, the port),
a short `result`, `exit_code`, `ms`, `failed`, and for a failure only a scrubbed `output` tail (1,500 characters,
`scrubOutput`: the call's own env values, anything shaped like a GitHub, Trov, OpenAI-style or Bearer token, and the
password of any URL that carries one (`scheme://user:password@host`) are replaced BEFORE the cut). A command's
`subject` goes through the same scrub. `source` is `agent` for an MCP call (`ctx.via === "bearer"`), `person` for the web app's
cookie routes, `boot` for a profile's boot steps. `actor` is the principal's handle (a boot step's is the person who
created the sandbox). Rows are kept after the sandbox is gone; they go with the org (`ORG_TABLES`), and `actor` is in
`HANDLE_COLUMNS`. Reads that only answer from the runner without touching a sandbox (`sandbox_list`, `sandbox_get`)
record nothing.

**Stories.** Operate › Sandboxes tells a sandbox's events as lines, and the rule is mechanical so a line never says
more than the record (`sandboxStories`, shared/sandboxes-core.ts): the boot steps are one story; each lifecycle call
(create, start, stop, delete, settings, a preview link) is its own; a background command and the `sandbox_logs` reads
of it (matched by command id) are one; everything else — commands, file reads and writes — runs together until a
lifecycle or background line or a pause over 15 minutes. Titles are counted, not written: "Ran 3 commands, touched 1
file; 1 failure". No model is called.

## The org's rules

Two columns on `orgs` (0090), set by an admin in Org settings › Sandboxes (`PUT /sandbox-settings/rules`, audited
`sandbox.rules`):

- `sandbox_members_act` (default 1): anyone in the org may stop, start or delete a sandbox from the web app; 0 keeps
  that to admins and owners. It does not touch MCP: an agent may always stop or delete the org's sandboxes.
- `sandbox_public` (default 0): agents may make a sandbox's previews public. Off, `sandbox_create` and
  `sandbox_configure` refuse `public: true` (`forbidden`) before the runner is asked; a signed link is always there.

## Profiles

`sandbox_profiles` (0090): what an agent boots from by `key` — repository and branch, size (`small` 1 CPU/1 GB,
`medium` 2/4, `large` 4/8, `SANDBOX_SIZES`; see Sizes below), image, setup steps, a start command and the port it serves, plain env
vars, idle minutes before auto-stop and days before Daytona deletes it once stopped. Admins write them
(`PUT /sandbox-profiles/:key`, `checkSandboxProfile`, audited `sandbox.profile_set`); delete is soft and the key stays
reserved (`sandbox.profile_delete`, invariant 11). Env values are NOT secrets: they are stored in D1 in the clear and
shown to admins; `sandbox_list_profiles` gives agents the names only. Secrets for profiles are a later step.

**Sizes are snapshots.** Daytona refuses `cpu` / `memory` / `disk` on a create that boots from a snapshot ("Cannot
specify Sandbox resources when using a snapshot"), and a create that names none boots its default snapshot — so no
create may send resources. Each size is one of Daytona's own snapshots (`SANDBOX_SIZES`): `small` = `daytona-small`
(1 CPU, 1 GiB, 3 GiB disk), `medium` = `daytona-medium` (2, 4, 8), `large` = `daytona-large` (4, 8, 10). The create
names, in order, `sandbox_create`'s `snapshot`, the profile's image, or the size's snapshot: the profile's size, or
the smallest size that gives the `cpu` / `memory_gib` / `disk_gib` an agent asked for (`sizeFor`; more than `large`,
or resources together with a `snapshot`, is `bad_request` before the runner is asked). A profile's image fixes its
own size, so its `size` is then unused. Nothing asked for names no snapshot (Daytona's default, the size of `small`).

**Boot.** `sandbox_create { profile }` sends the profile's snapshot (its image, or its size's), env and lifetime with the create, then writes
the row `boot_state = 'pending'` with the step labels in `boot_detail`. Cloning a PRIVATE repository needs a GitHub
token, and nothing reachable from src/mcp.ts may mint one (invariant 12), so the create only notes the sandbox in
`src/sandboxes/pending.ts`; after the MCP request `src/index.ts` runs `drainBoots` (`src/sandboxes/boot.ts`) in
`waitUntil`. It claims each pending row (`booting`, so two drains start it once), asks `resolveCloneCredential` as the
org's system tenant for the clone's token, and asks the runner's `boot` op to start ONE script in the `trov-boot`
session. The script deletes itself first, clones, runs each step, starts the start command in the background and
waits up to 3 minutes for its port, writing `~/.trov/boot.tsv` (step, exit, ms) and `boot.done`. It stops at the first
failing step. A lost note is not lost work: Refresh on the Sandboxes screen and the repo cron drain too.

**The clone's token** goes into a VM any member's agent drives, so it is held to less than any other credential:

- It is only ever a token of the org's **App installation** (`github-app.md`), minted for this one boot: that ONE
  repository, `contents` and `metadata` read (`cloneScope`), never the token Trov's own reads cache. The org's stored
  `github_token` is **never** sent: it is not scoped to a repository and does not expire. No installation that reaches
  the repository (none connected, another account's repository, outside a `selected` binding, suspended, a refused
  mint) means a clone **without a credential**: a public repository clones, a private one fails its clone step with
  git's own message and "No GitHub credential was sent with this clone…".
- It is never on a command line and never in a URL (`ps` shows every process's arguments; git keeps a clone's URL in
  `.git/config`): Trov sends the clean URL and the token beside it, the script holds the token in its own environment
  for the clone step only, and git reads it through `GIT_ASKPASS`. A credential handed to the runner inside the URL is
  moved out of it the same way.
- When the clone is over, worked or not, the script ends the token at GitHub (`DELETE /installation/token`, the token
  on curl's stdin) and drops it, before any setup step or the start command runs. That is best effort — an image
  without `curl` leaves the token to expire within its hour. A boot that could not be started has its token ended by
  Trov itself (`revokeInstallationToken`).

The agent that drives the VM can still read the token while the clone runs (it is the VM's own user); what bounds it
is what the token can do — read one repository's code, for the minutes the clone takes.

How a boot is going is read on `sandbox_get`, `sandbox_list` and Refresh (`pollBoots` → the runner's `boot_status`):
each step not yet recorded becomes a `boot` event, and the row settles `ready` or `failed` (with the failing step's
scrubbed output). `sandbox_get` returns `boot`, `boot_steps`, `boot_done` and `boot_failed_step`.

## The screens' routes (cookie only)

`src/sandboxes/routes.ts`, under `/api/o/:slug`, every one `cookieOnly`:

| Route | Who | What |
|---|---|---|
| `GET /sandboxes` | any member | access, rules, live sandboxes and those gone this week with their stories and a 6-hour activity line — **D1 only** (invariant 7) |
| `POST /sandboxes/refresh` | any member | the explicit Refresh: the runner's `inspect` (state, size, auto-stop, disk used, listening ports, processes — each process line through `scrubOutput`, then cut to 200 characters), reconcile, `pollBoots`, `drainBoots`; 503 `{ degraded: true }` when the runner cannot answer |
| `POST /sandboxes/:id/start\|stop`, `DELETE /sandboxes/:id` | `sandbox_members_act` or admin | recorded `person` |
| `POST /sandboxes/:id/preview` | any member | a signed preview link for `{ port }`, one hour |
| `GET /sandbox-settings` | any member | rules, profiles with their last five boots, the org's repositories |
| `PUT /sandbox-settings/rules`, `PUT`/`DELETE /sandbox-profiles/:key` | admin | audited |

## The screens (`web/src/sandboxes*.ts`)

**Operate › Sandboxes** (`#sandboxes`, a sidebar row under Operate for everyone): the plan line (`accessLine`: in use of
the cap, no limit, not included, off), a row per live sandbox and, folded, Deleted (the last seven days). A row is Trov's
record first — name, id, who created it and when, the profile it came from (or "no profile"), the boot's mark when it is
booting or failed, and the last six hours of calls as twelve bars — and the live state only after **Refresh** (the
header's button, `POST /sandboxes/refresh`): until then "—" and "State loads on Refresh"; a degraded answer is said in
the lead ("Live state unavailable") and in each row, never guessed. Stop / Start appear once Refresh has said which it
is, and only for a viewer the org's rule lets act (`can_act`). An opened row shows **What the agent did** (the stories,
newest first, each with its calls and a failure's output) beside **Right now** (machine, disk, processes, ports with
Open preview — a signed hour-long link, the tab opened on the click — and auto-stop), Copy name for an agent and Delete
sandbox… (`confirmModal`: what goes, what stays). Empty: "No sandboxes yet" with Connect an agent; "Sandboxes come with
Pro" (an owner gets Upgrade); "Sandboxes are off". `data-morph="sandboxes"`, so an opened row survives a Refresh.

**Org settings › Sandboxes** (`#org/sandboxes`, every member; admins change it): the profiles (what each boots, its last
boot), the two rules as `segmented()` switches (locked for a member), the defaults without a profile, and Secrets marked
coming next. **The profile editor** opens over the tab (Sandboxes › Profiles › name): name, key (fixed once saved),
what it's for, repository (a `dropdown()` of the org's repositories, or none), branch, size, image, setup steps, start
command and port, env (plain values, said so), lifetime; beside it what an agent asks and the recent boots. The form runs
the server's own `checkSandboxProfile` before it sends, so the refusal's sentence shows first.

Files: `sandboxes.ts` (the Sandboxes screen's views, `SandboxesUi` = `AppState.sandboxes`, keyed by org), `sandboxes-settings.ts`
(the tab and the editor, `draftOf` / `draftBody`), `sandboxes-actions.ts` (every `sbx…` act and the reads; the tab's
reads start in `afterPaint`), `sandboxes-api.ts` (the client). Test: `test/render.sandboxes.test.ts`.

## Keeping the count honest

A live row counts toward the limit, and so does a create still waiting for Daytona. Daytona deletes sandboxes on its own (auto-delete a week after stopping, the
runner's default), so `sandbox_list` and `sandbox_create` first ask the runner for the org's sandboxes and
`reconcile`: a live row Daytona no longer has gets `deleted_at` with `deleted_by` NULL; a sandbox carrying the
org's label with no row (a create whose row write failed) gets one. Only rows written before the runner was asked
are marked gone: a create running beside the call writes its row after that list, and marking it gone would leave
a running sandbox no tool can reach. For the same reason a sandbox Daytona still lists whose row reconcile marked
gone (`deleted_by` NULL) is live again; one deleted on purpose stays deleted while Daytona destroys it. The create's
own row write is an upsert, so its name, profile and pending boot win over a bare row a concurrent reconcile gave
the new sandbox. A tool on one sandbox that the runner answers `not_found` marks its row the same way.

**The slot is taken before Daytona is asked** (`reserveSandboxSlot`, src/plans/gate.ts; `sandbox_reservations`, 0092).
A create waits up to 90 seconds for its VM, and the row that counts is written only after it — so a check alone
(`requirePlan`) would let every create that starts in that time pass. Instead, after the reconcile, the create makes
`requirePlan`'s check (for the sentence, 402 `plan_limit`) and then inserts its reservation with ONE statement whose
condition is the same count — live rows plus reservations under the cap — so creates racing each other cannot all take
the last slot (the seats' pattern, `plans.md`). The reservation is deleted in the batch that writes the sandbox's row,
or at once when Daytona created nothing. One a dead create left behind stops counting after five minutes
(`SANDBOX_RESERVATION_MS`) and is removed by the next create. A reservation is never a sandbox: it is its own table, so
no read of `org_sandboxes` (the tools, the screens, reconcile, the cost sync) sees it. Reconcile gives no row to a
sandbox Daytona already lists while its create is in flight — at most one per live reservation, and only one Daytona
created after that reservation was taken — or that one sandbox would count twice and a create beside it be refused.

## Costs

Sandboxes run on Trov's Daytona account, which bills per second for each sandbox's CPU, memory and disk. Trov copies
**what Daytona billed** into D1 every hour and shows it — dollars to the platform's superadmins only, running time to
an organization. No screen asks Daytona anything (invariant 7).

**The two account-wide runner ops.** Every other op is scoped to one org; `usage` and `fleet` are the account's, and
the runner takes them only with `org: "*"` (and refuses `"*"` for any other op, and any org for these two), so no
person's request can reach them — only the cron's (`actor: "system"`). They answer ids and numbers, never a command, a
file or an env value:

- `usage { days }` — for each UTC day asked (at most 10; today's window ends now), Daytona's analytics API
  (`analytics.app.daytona.io`, same key; the Daytona organization id is read from `/api-keys/current` once, or set as
  `DAYTONA_ORGANIZATION_ID`): the whole account's total and each sandbox's CPU-, memory- and disk-seconds and price.
  Daytona clips every usage period to the window, so a day's figures only grow until it is over.
- `fleet` — every sandbox on the account that carries a `trov_org` label: its org, state and size (up to 2,000).

**The sync** (`syncSandboxCosts`, `src/sandboxes/costs.ts`, from the DAILY trigger's hourly housekeeping in
`src/index.ts`; nothing without the `SANDBOX` binding). Each hour it reads today, yesterday and up to eight older days
it never read (filling back 90 days, `SANDBOX_COST_BACKFILL_DAYS`), then:

- `sandbox_account_daily` (global, 0091): the account's bill per day.
- `sandbox_usage_daily` (org-keyed, 0091, `ORG_TABLES`): each billed sandbox Trov has a row for, under its org
  (`sandboxOwners` finds the org by id, a declared cross-org read in `src/platform/jobs.ts`), written as that org's
  system tenant. A sandbox Trov has no row for is someone else's on the same account: it is only in the total.
- `org_sandboxes.cpu` / `memory_gib` / `disk_gib` / `live_state` / `live_at` (0091) from `fleet`, only where Trov's
  row and the runner's label name the same org. A row the last sync saw `started` that a complete fleet no longer
  lists becomes `gone`. The create and Refresh note the size and state too (`sizeStmt`): a size is a snapshot, fixed
  for the sandbox's life.

A runner that can't answer leaves everything as it was; the next hour tries again.

**What is shown.** Every total is Daytona's billed price. The two derived figures are labelled as such:

- **Running time** = billed CPU-seconds ÷ the sandbox's CPUs (`runSeconds`). Unknown size → null ("—" in a table,
  nothing in a sentence), never a guess.
- **Cost per hour** of a running sandbox = its size at Daytona's list rates (`DAYTONA_RATES`, `hourlyUsd`:
  $0.0504 per vCPU-hour, $0.0162 per GiB-hour of memory, $0.000108 per GiB-hour of disk, checked 2026-12-03 — update
  them when Daytona's pricing page changes).

**Platform › Sandboxes** (`#platform/sandboxes`, `GET /api/platform/sandbox-costs?days=`, superadmin; the read is
`src/platform/sandbox-costs.ts`, allowlisted whole like `usage.ts`; the view `web/src/platform-sandboxes.ts`): the
window switch (7 / 30 / 90 days); tiles for the Daytona bill, Trov's sandboxes, **other use** (the bill minus Trov's
share: work on the same account Trov did not create) and what runs now with its cost per hour; the bill per day as bars
(Trov's share under the rest; a day never read is a gap, not a zero); running now (organization, size, per hour, so
far, ran, who made it); per organization; the ten most expensive sandboxes of the window. Before the first sync it says
so ("No sandbox costs yet") instead of showing zeros.

**Operate › Sandboxes** shows running time only, never a price (`SandboxesPage.compute`, `sandboxCompute` in
`src/sandboxes/routes.ts`): the lead's "Sandboxes ran 3h 40m this month across 2 sandboxes (updated hourly)" and each
row's "ran 1h 2m" over its life. Nothing before the first sync, nothing for a sandbox never billed.

## Deleting

`sandbox_delete` is an MCP delete, and invariant 2 keeps deletes off MCP. That rule is about Trov's **records**; a
sandbox is compute on Trov's bill, and an agent that started one must be able to remove it. Its row is soft
(`deleted_at`, `deleted_by`), so the history of who created and removed what stays.

**Deleting an organization** deletes its `org_sandboxes`, `sandbox_events`, `sandbox_profiles` and `sandbox_reservations` rows with everything else (`src/deletion/`); the VMs
themselves are not called — they auto-stop after their idle minutes (60 by default) and are deleted by Daytona a
week after stopping.

## The runner (trov-sandbox, `workers/sandbox/`)

A second Worker in this repo with its own `wrangler.toml` and no dependencies of its own (it uses the root
`node_modules`; nothing in `src/` imports it, nor it `src/`). A merge to `main` deploys **only Trov**: the runner is
deployed with `pnpm run deploy:sandbox` (or by a second Workers Builds project on this repo whose deploy command is
that script, watching `workers/sandbox/**`). It has no public URL (`workers_dev = false`, no routes): the only way in is Trov's Service Binding. One
endpoint, `POST /op` `{ org, actor, op, args }` → `200 { ok: true, result }` or `{ ok: false, code, error }` with
`not_found` 404, `bad_request` 400, `conflict` 409 (e.g. the sandbox is stopped), `upstream` 502. Besides the
one-op-per-tool ops it has `boot` / `boot_status` (above; `bootScript`, `parseBootTsv`) and `inspect` (`parseInspect`:
`df`, `ss -ltn` without the toolbox's own ports, `ps` — up to 2,000 characters a line, which Trov scrubs and then cuts). It calls
Daytona's REST API with `fetch` (no SDK) and its own secret `DAYTONA_API_KEY`; the two account-wide ops (Costs, above)
also call its analytics API (`DAYTONA_ANALYTICS_URL`, default `https://analytics.app.daytona.io`; optional
`DAYTONA_ORGANIZATION_ID`, else read from the key). Defaults it sets on create:
private, auto-stop 60 minutes, auto-delete 7 days after stopping.

**Unreachable runner** (binding there, Worker down): `unavailable`, never a 500. **No binding**: no tools.

**Locally** the runner is only started by the security range (`pnpm run sec:up`, `security-range.md`), with
`DAYTONA_API_URL` pointed at `scripts/sec-range/fake-daytona.mjs`: the sandbox tools then run end to end with no
Daytona account. A new call in `daytona.ts` needs its answer there.

## Owner checklist

1. Deploy trov-sandbox first — `pnpm run deploy:sandbox` — and set its secret:
   `pnpm exec wrangler secret put DAYTONA_API_KEY -c workers/sandbox/wrangler.toml`.
2. The `[[services]]` block in Trov's `wrangler.toml` (binding `SANDBOX`, service `trov-sandbox`) is on: a fresh
   environment must deploy trov-sandbox BEFORE Trov, or Trov's deploy fails on the missing Worker.
3. `0089_sandboxes` and `0090_sandbox_monitor` are applied by the deploy.
4. Redeploy trov-sandbox (`pnpm run deploy:sandbox`) for the `boot`, `boot_status` and `inspect` ops: an older runner
   answers them `bad_request`, so profile boots fail and Refresh is degraded until it is redeployed.
5. Pro has 3 and Enterprise no limit from the plan; Platform › the org › limits overrides it (0 = off).
6. Costs: `0091_sandbox_costs` is applied by the deploy; trov-sandbox must carry the `usage` and `fleet` ops — Workers
   Builds redeploys it on a merge that touches `workers/sandbox/`, else `pnpm run deploy:sandbox` (an older runner
   answers them `bad_request`, so the sync writes nothing). The key needs Daytona's `read:billing` permission
   (Trov's has it). The first figures arrive at the next hour, and 90 days fill in over the following hours.
7. The clone token and the limit (security audit 1203): `0092_sandbox_reservations` is applied by the deploy, and
   trov-sandbox must be redeployed for the new boot script (Workers Builds on a merge that touches `workers/sandbox/`,
   else `pnpm run deploy:sandbox`). Either order is safe: an older runner ignores `token` and clones the clean URL
   without a credential (a private repository's boot fails until it is redeployed), and the new runner moves a
   credential an older Trov still puts in the URL out of it.
