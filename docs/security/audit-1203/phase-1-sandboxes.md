# Phase 1: sandboxes

Code-only audit of the sandbox feature (PRs #227 to #232) at `3efaf648`. Nothing was sent to any live service;
every test runs in the vitest pool against the local D1.

Read: `src/tools/sandboxes.ts`, `registerSandboxTools` in `src/mcp.ts`, `src/sandboxes/{routes,boot,pending}.ts`,
`shared/sandboxes-core.ts`, `sandboxAccess` in `src/plans/gate.ts`, `workers/sandbox/src/{index,ops,daytona}.ts`,
`workers/sandbox/wrangler.toml`, migrations 0089 and 0090, `src/github-app/{credential,api}.ts`,
`listPendingBoots` in `src/platform/jobs.ts`, the drain calls in `src/index.ts`, and the three existing test files.

Tests: `test/audit-1203.sandboxes.test.ts`. Its `SANDBOX` binding is the REAL runner (`handle` from
`workers/sandbox/src/index.ts`) over an in-memory fake Daytona, so each test sees what Trov and the runner do
together and a fix on either side of the binding flips it. 6 `it.fails` (one per open finding) and 6 plain tests
that pin properties no existing test pinned.

Result in one paragraph: the org boundary holds on both sides and the shell quoting is right. The problems are
around the clone credential. A profile boot puts a GitHub credential inside a VM that every member's agent drives.
When the org has no usable App installation that credential is the org's STORED `github_token`, which is neither
scoped to the repository nor short-lived (AUD-T1-01, high). The credential sits on git's command line, and Refresh
relays the VM's process list to any member unscrubbed (AUD-T1-02). The App token is wider than a clone needs
(AUD-T1-03). Separately, the plan cap can be passed by any number of concurrent creates, not by one (AUD-T1-04).

---

## 1. Token exposure in profile boots

### What the token is

- Minted in `src/sandboxes/boot.ts:42` by `resolveGithubCredential(ctx, env, { repo: profile.repo })` as the org's
  SYSTEM tenant, revealed at `:43`, and put in the clone URL at `:49`
  (`https://x-access-token:${token}@github.com/${repo}.git`).
- With a live App installation that owns the repository and whose binding reaches it
  (`src/github-app/credential.ts:104-113`): an installation token for that ONE repository
  (`repoScope`, `src/github-app/api.ts:147`) with all eight read permissions of `READ_PERMISSIONS`
  (`api.ts:141-144`: metadata, contents, pull_requests, issues, actions, checks, deployments, statuses).
  Lifetime "about an hour" (`api.ts:156`). It is the isolate's CACHED token for that scope (`api.ts:204-207`), so
  it is the same string Trov's own reads of that repository use, it can have as little as 10 minutes left
  (`TOKEN_REFRESH_MARGIN_MS`, `api.ts:186`), and nothing revokes it when the boot ends.
- **With no installation that answers, `resolveGithubCredential` falls back to the org's stored `github_token`**
  (`credential.ts:145-147`), and `boot.ts:43` reveals that instead. The fallback also happens when the profile's
  repository belongs to another account (`covers`, `credential.ts:57`), is outside a `selected` binding, has lost
  access, or GitHub refuses the mint (suspended, 422, outage). A stored token is whatever an admin pasted: any
  scope (a classic `repo` token writes to every repository its owner reaches), no expiry Trov controls. This is
  AUD-T1-01.

### Where it goes

| # | Hop | Evidence | Scrubbed? |
|---|---|---|---|
| 1 | Trov → runner, JSON body over the service binding | `boot.ts:47-52`, `sandboxes.ts:80-84` | not logged by either Worker |
| 2 | runner → Daytona toolbox, as the file `~/.trov/boot.sh` | `ops.ts:223-225` | no: a third party receives it in a file body |
| 3 | on the VM's disk until the script's first line runs | `ops.ts:299` (`rm -f -- "$0"`) | removed, but bash keeps the deleted file open for the whole boot |
| 4 | argv of `bash -lc <cmd>`, `git clone …`, `git remote-https …` while step 0 runs | `ops.ts:302`, `ops.ts:310` | no |
| 5 | `inspect` reads `ps -eo args=` and returns 20 lines of 200 chars | `ops.ts:332`, `ops.ts:338`, `ops.ts:254-255` | **no** |
| 6 | Refresh returns `processes` to any member | `routes.ts:133`, `routes.ts:141`, `routes.ts:144` | **no** → AUD-T1-02 |
| 7 | a failed step's log tail (4,000 chars) → `boot_status.output` | `ops.ts:239-243` | not by the runner; it goes only to Trov |
| 8 | → `sandbox_events.output`, read by every member on Monitor | `sandboxes.ts:484` | yes, by SHAPE only (the value is not known at poll time) |
| 9 | a boot that could not start: the runner's message | `boot.ts:55-57` | yes, by value and shape |
| 10 | any agent's own `sandbox_exec` / `sandbox_read_file` / `sandbox_logs` answer | `sandboxes.ts:405-442` return the runner's result as it is | no, by design: it is the agent's own VM |

- **(a) D1 rows.** Only hop 8 and 9 write token-adjacent text, both through `scrubOutput`. `boot_detail`
  (`sandboxes.ts:333`, `:488-489`) holds step labels and counts, never the URL. Pinned by the plain test "a failing
  clone's log is stored scrubbed" for a classic-shaped `ghs_` token in all three forms (URL, `Bearer`, bare).
- **(b) Responses.** Hop 6 (a cookie response to any member) is unscrubbed: AUD-T1-02. Hop 10 gives the token to
  any agent that looks for it. `sandbox_get` returns only labels and counts (`sandboxes.ts:373-377`), never the
  step output.
- **(c) Logs.** None. Trov logs only error messages (`boot.ts:24`, `:60`; `sandboxes.ts:212`; `routes.ts:118`,
  `:147`, `:198`) and no message on those paths carries the URL (the one that could, `boot.ts:55`, is scrubbed with
  the value first). The runner has no `console` call at all; `[observability]` records invocations, not bodies.

### Does `scrubOutput` match the token?

`TOKENISH` (`sandboxes.ts:190-194`): `\bgh[pousr]_[A-Za-z0-9]{20,}` matches a classic `ghs_` installation token
(36 letters and digits), and `(x-access-token:)[^@\s]+@` matches the URL form whatever the token looks like. It is
applied on hops 8 and 9 and on every `sandbox_events` subject and output. It is **not** applied to `inspect`'s
process list (hops 5 and 6). See also Maybe M1: the bare-token regex is shape-only and misses a token with `_`,
`-` or `.` in its first 20 characters, and any stored token that is not `gh?_` shaped.

### Does a member with no GitHub access end up holding a token for the repository?

Yes. Any member's agent can call `sandbox_create { profile }` (no role check: `sandboxes.ts:275-341`), and the
credential is then inside a VM that agent fully controls:

- No tool is refused while a boot is `pending` or `booting`: `onSandbox` (`sandboxes.ts:344-362`) never reads
  `boot_state`; the "run nothing until boot reads ready" note (`:339`) is advice.
- The token is in process arguments (hop 4) and in the open script file (hop 3) for anyone who looks during the
  boot.
- It does not depend on timing: the agent's own `env` on a profile create is merged OVER the profile's env and
  becomes the VM's environment (`mcp.ts:865`, `sandboxes.ts:316`, `ops.ts:111`), so the boot's shell and its `git`
  start in an environment the agent chose. (A member's agent can also override the admin's profile env values
  this way.) No recipe is given here; the point is that hiding the token from the agent is not achievable while
  the clone happens inside the agent's VM.

What bounds it is therefore only what the token can do. For an App token: read one repository's code, issues,
pull requests, Actions, checks, deployments and statuses for up to an hour, renewable by creating another sandbox.
For the stored-token fallback: whatever that token can do, for as long as it lives.

By design a profile already gives every member's agent the repository's files on a branch of its choice
(`sandboxes.ts:289-290`, `:322`); that part is the product. The token adds the other seven permissions, the full
history, and in the fallback case everything else the stored token reaches. Invariant 12 is what this touches:
`getSecret` and `resolveGithubCredential` refuse a member and a bearer (`credential.ts:136`), and this path hands
the same credential to a member's bearer anyway.

---

## 2. The org boundary, twice

**Trov's side: every path that names a sandbox goes through `ownedRow` first.**

- All per-sandbox tools run through `onSandbox` (`sandboxes.ts:344-349`): `gate`, then `ownedRow(ctx, args.sandbox)`,
  then the runner is called with `sandbox: row.sandbox_id` (the id from D1, never the caller's string). That covers
  start, stop, delete, configure, exec, run_background, logs, list_files, read_file, write_file, preview_url
  (`:380-442`).
- `getSandbox` (`:366-372`) calls `ownedRow` before `pollBoots`, and `pollBoots` sends `row.sandbox_id` (`:469`).
- `ownedRow` (`:98-106`) binds `org_id = ctx.orgId` and matches `sandbox_id = ? OR name = ?` among live rows, the
  id match first. By id and by name are the same statement.
- Cookie routes: start / stop / delete / preview call the same functions with `c.req.param("id")`
  (`routes.ts:152-169`). Refresh names no sandbox: `inspect` is org-wide (`routes.ts:133`).
- `drainBoots` takes `(org_id, sandbox_id)` pairs from `org_sandboxes` and calls the runner as that row's own org
  (`boot.ts:26`, `:47-48`).

**The runner's side: the label check is on every op.**

- `owned()` (`ops.ts:85-95`) is called first in get, start, stop, delete, configure, exec, run_background, logs,
  list_files, read_file, write_file, preview_url, **boot** (`:222`) and **boot_status** (`:231`).
- `list` (`:103-105`) and **inspect** (`:248-249`) ask Daytona with the label and then filter again locally.
- The existing runner test pins 12 ops; boot, boot_status and inspect were not pinned. They are now (plain test
  "another org's sandbox is not_found for boot and boot_status … and inspect leaves it out", against a fake
  Daytona that ignores the label query).

**Can a create override `trov_org` / `trov_created_by`?** No. `ops.ts:113` spreads the passed labels first and
sets the two last. Trov passes only `{ trov_profile }` (`sandboxes.ts:320`); the MCP schema has no `labels`
(`mcp.ts:860-871`), and the caller's `name` is never sent to Daytona (`sandboxes.ts:314-321`). `env` and `snapshot`
are not labels. Pinned end to end by the plain test "nothing sandbox_create is passed can set the org or creator
label".

**Reconcile adoption.** `reconcile` (`sandboxes.ts:150-169`) adopts only ids the runner listed for this org
(`:160-166`), and the runner lists only sandboxes whose `trov_org` equals the org it was told. The label is only
ever written by the runner's `create` from `ctx.orgId`. So adoption needs a way to relabel a sandbox, which needs
the Daytona API key. Not reachable from code in this repo; whether code INSIDE a sandbox can reach Daytona's API
with any ambient credential is on the range list (R3). The plain test "the cookie routes refuse another org's
sandbox" also asserts that a Refresh in org A does not adopt org B's sandbox.

Two same-org notes, not boundary problems: a sandbox may be NAMED like another sandbox's id (Daytona ids fit
`SANDBOX_NAME_RE`), but the id match wins (`ORDER BY sandbox_id = ? DESC`); and name uniqueness is a read-then-write
with no unique index (0090), so two concurrent creates can share a name (M8).

---

## 3. Where org and actor come from

- **The runner exposes nothing.** `workers/sandbox/wrangler.toml:9` `workers_dev = false`, `:10`
  `preview_urls = false`, and the file has no `route`, `routes` or custom domain. `handle` answers only `POST /op`
  (`workers/sandbox/src/index.ts:21`). The one binding to it is `[[services]] SANDBOX` in the root
  `wrangler.toml:45-47`. What the Cloudflare dashboard has is not in the file: R10.
- **Trov sends only the context's values.** The single call site is `callRunner`, `sandboxes.ts:80-84`:
  `{ org: ctx.orgId, actor: ctx.userId, op, args }`. `env.SANDBOX` is otherwise only tested for presence
  (`mcp.ts:1046`, `:1162`; `boot.ts:20`; `routes.ts:110`; `sandboxes.ts:60`, `:67`) or returned by `gate` to be
  passed to `callRunner`. No caller argument reaches `org` or `actor`; `args` is spread UNDER `sandbox: row.sandbox_id`
  (`:349`).
- For a boot the context is `systemTenant(p, u.org_id, "system")` (`boot.ts:26`), so `actor` is `system` and `org`
  is the row's own org.
- How a bearer becomes `ctx.orgId` is phase 2.

This is fine.

---

## 4. Rules enforced only in Trov

| Rule | Where it is checked | A path around it? |
|---|---|---|
| `sandbox_public` | `createSandbox` `sandboxes.ts:278`, `configureSandbox` `:397` | No other path sets `public` (the cookie routes cannot). Not retroactive: a sandbox made public while the rule was on stays public after it is turned off. |
| plan cap | `requirePlan` `sandboxes.ts:310`, the only create | **Yes, by concurrency: AUD-T1-04.** The row that counts is written at `:327-333`, after the runner's create (up to 90 s). |
| preview expiry | the MCP schema `mcp.ts:964`, the runner again `ops.ts:216`; the cookie route fixes 3600 `routes.ts:168` | No. But `signed: false` (`ops.ts:212-214`) returns the sandbox's standing preview token, which has no expiry in this code; documented in the tool text (R9). |
| `sandbox_members_act` | `canAct` on the three cookie routes `routes.ts:154`, `:160` | By design not on MCP (`sandboxes.md` "It does not touch MCP"). Any member who connects an agent can stop or delete anything, so the rule is a UI preference, not a control. |
| Sample workspace | `gate` `sandboxes.ts:68-69`; `listPendingBoots` `jobs.ts:185` | No. |
| `not_enabled` (override 0, plan without sandboxes, canceled) | `gate` `sandboxes.ts:66-74`, called by every tool function and by Refresh (`routes.ts:131`) | **Yes: `drainBoots`** calls the runner's `boot` with no `gate` (`boot.ts:19-52`); `listPendingBoots` checks `sample` and `orgLive` but not the plan. AUD-T1-05. |

`pollBoots` has no gate of its own, but its three callers (`listSandboxes`, `getSandbox`, Refresh) each pass
`gate` first.

---

## 5. Profile fields into shell

`bootScript` (`ops.ts:296-323`) and `shq` (`daytona.ts:253-255`) are right. Field by field:

| Field | Validator | How it reaches a shell | Verdict |
|---|---|---|---|
| repo → clone URL, clean URL | `REPO_RE` `sandboxes-core.ts:183`; host fixed in `boot.ts:45`, `:49`; runner requires `https://` `ops.ts:288` | `shq` inside the step's command, which is `shq`'d again (`ops.ts:310`) | fine |
| branch | `BRANCH_RE` `sandboxes-core.ts:184`, and again for the agent's `branch` `sandboxes.ts:290` | `--branch ${shq(branch)}`; the URL follows `--` | fine. A leading dash is taken as `--branch`'s value, and `=` is not in the alphabet |
| setup steps | ≤ 20, ≤ 2,000 chars each `sandboxes-core.ts:206-211` | each is one `shq`'d word run by `bash -lc` (`ops.ts:313`) | fine: commands by design, admin only |
| start command | ≤ 2,000 chars `:212-213` | `nohup bash -lc ${shq(cmd)}` (`ops.ts:315`) | fine |
| port | integer 1 to 65535 `sandboxes-core.ts:214-215`; D1 `INTEGER` | interpolated RAW at `ops.ts:317-318`, but `num()` (`ops.ts:63-68`, `:292`) refuses anything that is not a finite JSON number | fine. Not forced to an integer in the runner (`5173.5` would just fail to connect); a number's text holds no shell metacharacter |
| env names, values | `ENV_KEY_RE` `:182`, values ≤ 4,000 chars | never a shell: JSON to Daytona's create (`ops.ts:111`) | fine. The AGENT's own `env` (create and exec) has no name check (`mcp.ts:865`, `:916`); it only reaches the agent's own VM (R7) |
| image | ≤ 200 chars `:204-205` | never a shell: the `snapshot` field of the create | fine; see M5 for what it can name |
| paths in read / write / list | none, by design (the VM is the boundary) | query parameter through `encodeURIComponent` (`daytona.ts:235-246`); `write_file`'s parent goes through `mkdir -p -- ${shq(dir)}` (`ops.ts:200-201`) | fine |
| session, command id | session regex in `run_background` only (`ops.ts:163`) | URL path segment through `encodeURIComponent` | `logs` does not check `session` (`ops.ts:170`, `mcp.ts:939`): M2 |
| `$HOME` read back from the VM | none | `shq` (`ops.ts:226`) and a query parameter (`:225`) | fine |

What `checkSandboxProfile` lets through that is worth knowing: `repo` may be ANY `owner/name`, not only a
repository connected to the org (the credential resolver decides what a token is minted for, and the stored-token
fallback applies to all of them); `image` is free text; `auto_stop` may be 0 (never).

Pinned by two plain tests: "a boot's port must be a JSON number" and "a branch, a step and a start command full of
quotes stay ONE shell word each".

---

## 6. Abuse and cost

What exists:

- **Who gets sandboxes:** Pro (3 at once), Enterprise (no limit), or a superadmin's override; Free and Personal
  none (`shared/plans.ts:97`, `gate.ts:179-185`). A Sample workspace never.
- **`sandbox_exec` timeout:** 1 to 600 s, clamped in the runner (`ops.ts:155`) and in the schema (`mcp.ts:917`).
- **Auto-stop:** 60 idle minutes by default (`ops.ts:9`, `:118`); auto-delete 7 days after stopping (`ops.ts:10`).
- **Size ceiling for asked-for resources:** `large`, 4 CPU / 8 GiB / 10 GiB (`sizeFor`, `sandboxes.ts:296-300`).
- **Output caps:** 60,000 chars per exec / read / logs (`ops.ts:8`); `write_file` content ≤ 5 MB (`mcp.ts:954`).
- **Private by default**; public only when the org's admin turned `sandbox_public` on.

What does not exist:

- **No rate limit on any `sandbox_*` tool.** `LIMITS` in `src/platform/limits.ts` has no sandbox key, and
  `abuse-limits.md` says `/mcp` is "metered … but not limited". Create / delete churn and exec loops are unbounded.
- **`sandbox_run_background` has no timeout** (`ops.ts:160-166`): it runs until the sandbox stops.
- **Auto-stop can be turned off by any member's agent:** `auto_stop_minutes: 0` on create and configure
  (`mcp.ts:870`, `:903`), and in a profile (`sandboxes-core.ts:226`). The runner passes it through unclamped
  (`ops.ts:118`, `:148`).
- **No egress control.** The create body (`ops.ts:109-120`) sends no network setting; whatever Daytona's account
  default is, applies (R6).
- **The cap counts sandboxes, not size or hours.** Pro can hold 3 `large` VMs with auto-stop off: 12 vCPU and
  24 GiB running continuously on Trov's Daytona bill. And the cap itself is passable (AUD-T1-04).
- **`snapshot` is passed through unchecked** (`sandboxes.ts:304`; the existing test pins "A named snapshot is
  passed through as it is"), so the size ceiling only binds callers who ask by `cpu` / `memory_gib` (M5).
- **Nothing reaps a VM when its org loses sandboxes.** Switched off, canceled, or deleted, every tool refuses
  (`gate`) and org deletion does not call the runner (`src/deletion/tables.ts:58-60`). `sandboxes.md` says such
  VMs "stop and delete on their own"; that is true only when auto-stop is not 0. A sandbox created with
  `auto_stop_minutes: 0` in an org that is then canceled or deleted keeps running with no handle left in Trov.
  This is a fact about the design, reported without a flip test (the fix is a design choice: clamp 0, or sweep).
- **`sandbox_events` grows without bound:** one row per call, kept after the sandbox is gone
  (`sandboxes.ts:206-213`), no pruning.
- **A signed preview link is a bearer URL** valid up to a day (`ops.ts:216`) and can be re-minted without limit,
  so `sandbox_public = 0` does not stop a sandbox from serving the public; it stops a link that never expires.

---

## 7. The record: `sandbox_events.subject`

What is written:

- `sandbox_exec`: the command through `scrubOutput(args.command, <this call's env values>, 500)`
  (`sandboxes.ts:409`).
- `sandbox_run_background`: the command through `scrubOutput(args.command, [], 500)` (`:419`).
- file tools: the path as passed (`:432-438`); `sandbox_logs`: the command id as passed (`:426`); preview: the
  port; create: the profile key or snapshot name (`:334`). `write_file` content is never recorded.

So a command line IS scrubbed, by value for the call's own `env` and by shape for six token shapes
(`sandboxes.ts:190-194`: GitHub `gh?_…` and `github_pat_…`, Trov tokens, `sk-…`, `x-access-token:…@`,
`Bearer …`). A GitHub token on a command line does not land there.

Any secret outside those shapes does. The general shape that is missed is a password in a URL
(`scheme://user:password@host`): a database URL, a clone URL for any other git host, a registry URL. Also missed:
`sk_live_…` (underscore), AWS keys, `-u user:pass`, `--password=…`. Everything recorded is shown to every member
on Monitor › Sandboxes (`routes.ts:85-88`) and kept after the sandbox is gone. AUD-T1-06 (low) proves the URL case.

---

## Findings

### AUD-T1-01 (high): a profile boot can put the org's stored `github_token` into a member-driven VM

- **Where:** `src/sandboxes/boot.ts:42-43` and `:49`; the fallback is `src/github-app/credential.ts:145-147`.
- **What:** when no App installation answers for the profile's repository (none connected, another account's
  repository, outside a `selected` binding, access lost, suspended, mint refused), the boot reveals the org's
  stored token and writes it into `~/.trov/boot.sh` on the `git clone` line. Any member's agent that created the
  sandbox (or any other member's agent: sandboxes are shared) can read it there. `sandboxes.md` says the boot
  "mints a token scoped to that one repository"; the stored token is not scoped and not short-lived.
- **Invariant:** 12. `getSecret` refuses a member and a bearer; this hands them the value.
- **Severity:** high. A plain member, including one with no GitHub account, obtains an org-wide GitHub credential
  that may write to every repository its owner reaches and does not expire.
- **Test:** `AUD-T1-01: a profile boot never puts the org's STORED github_token (not repo-scoped, not short-lived)
  into the sandbox`, `test/audit-1203.sandboxes.test.ts`.
- **Observed failure (run as plain `it`):** `AssertionError: expected '#!/usr/bin/env bash\nrm -f -- "$0"\nT…' not
  to contain 'ghp_AUDITFAKEstoredOrgToken0000000000…'`. The received script's step 0 is
  `git clone --depth 1 --branch 'main' -- 'https://x-access-token:ghp_AUDITFAKEstoredOrgToken…@github.com/sapling/web.git' repo && …`.
- **Suggested fix:** in `boot.ts` ask with `appOnly: true` (the option exists, `credential.ts:53-54`, `:145`) and
  clone without a credential when the App cannot answer.
- **Confidence:** high that the value reaches the VM's boot script (proven). That a process in the VM can read it
  is ordinary Linux behaviour, not demonstrated here (R1).

### AUD-T1-02 (medium): Refresh relays the VM's process list, clone credential included, to any member

- **Where:** `workers/sandbox/src/ops.ts:332` (`ps -eo args=`), `:338` (`parseInspect`), `:310` (the token is an
  argument of `git clone`); `src/sandboxes/routes.ts:141` and `:144` return `processes` as received.
- **What:** while a boot's clone runs, `git clone … https://x-access-token:<token>@github.com/…` and its
  `git remote-https` helper are in the process list. `POST /api/o/:slug/sandboxes/refresh` is open to every member
  and returns the first 20 lines, 200 characters each, with no scrub on either side of the binding. The runner's
  own filter drops the wrapping `bash -lc` line, not these.
- **Invariant:** 12 ("secrets never reach logs or responses").
- **Severity:** medium. A credential in an HTTP response to any member; the window is the length of the clone and
  the token (App case) is read-only, one repository, up to an hour. With AUD-T1-01 open the same line carries the
  stored token, which makes it high.
- **Test:** `AUD-T1-02: Refresh (any member's cookie) never relays the clone credential the VM's process list shows
  during a boot`, same file. It mints through the stubbed GitHub App, checks that the uploaded script has the token
  as an argument of `git clone`, makes the fake VM's `ps` show that argv, and reads Refresh as a plain member.
- **Observed failure:** `AssertionError: expected '{"at":"2026-12-03T10:08:42.887Z","liv…' not to contain
  'ghs_inst771_01_0123456789abcdef012345…'`; the received body has
  `"processes":["git clone --depth 1 --branch main -- https://x-access-token:ghs_inst771_01_…@github.com/sapling/web.git repo", …`.
- **Suggested fix:** keep the credential off the command line (a credential helper or `GIT_ASKPASS` reading a
  file the script deletes), and run `scrubOutput` over each process line in the Refresh route as well.
- **Confidence:** high for the relay (proven through the real runner and the real route). Medium that Daytona's
  image shows exactly these two lines (R1); git has always kept a clone URL in argv.

### AUD-T1-03 (low): the boot's App token carries Trov's whole read scope, not just the clone's

- **Where:** `src/sandboxes/boot.ts:42` (asks with `{ repo }` and nothing narrower) → `repoScope`,
  `src/github-app/api.ts:141-147`.
- **What:** the token sent into the VM can read issues, pull requests, Actions (logs and artifacts), checks,
  deployments and statuses of the repository, where a clone needs `contents` (and `metadata`). `api.ts:132` states
  the rule it misses: "A token is never wider than the read it is for". It is also the cached token Trov's own
  reads use, so it cannot be revoked after the boot without breaking them.
- **Invariant:** 12 in spirit; the stated rule in `api.ts:132`.
- **Severity:** low. Read-only, one repository, at most an hour; but every member's agent holds it (section 1),
  including members with no GitHub access, and Actions logs are not something Trov otherwise shows them.
- **Test:** `AUD-T1-03: the token a boot sends into the sandbox is minted for the clone alone (contents, metadata),
  not Trov's whole read scope`, same file.
- **Observed failure:** `AssertionError: expected [ 'actions', 'checks', …(4) ] to deeply equal []` (received
  `actions, checks, deployments, issues, pull_requests, statuses`).
- **Suggested fix:** mint a separate `{ contents: "read", metadata: "read" }` token for a boot (the cache key
  already includes the permissions, `api.ts:197-198`) and revoke it when the boot settles.
- **Confidence:** high.

### AUD-T1-04 (medium): concurrent `sandbox_create` calls pass the plan cap by any number

- **Where:** `src/tools/sandboxes.ts:310` (`requirePlan`) against `:314` (the runner's create, which waits up to
  90 s for the VM) and `:327-333` (the row that counts, written afterwards).
- **What:** every create that starts before the first one's row is written reads the same count and passes.
  `sandboxes.md` says two creates "can pass the limit by one"; the window is the whole create and the number is
  unbounded. The extra sandboxes are then ordinary live rows, usable and never reaped. `/mcp` has no rate limit.
- **Invariant:** 13 (the limit is asked through `requirePlan`, but check and write are apart).
- **Severity:** medium. A Pro org (cap 3) can hold many `large` VMs on Trov's Daytona bill; bounded only by
  Daytona's own account quota (R6).
- **Test:** `AUD-T1-04: concurrent sandbox_create calls never start more sandboxes than the org's limit`, same
  file: cap 1, four calls at once, a 40 ms create.
- **Observed failure:** `AssertionError: expected 4 to be less than or equal to 1`.
- **Suggested fix:** take the slot before the outside call: insert the row first in one statement that only
  succeeds while the count is under the cap (as `abuse_counters` does), and remove it if the create fails.
- **Confidence:** high.

### AUD-T1-05 (low): a pending boot is started for an org whose sandboxes were switched off

- **Where:** `src/sandboxes/boot.ts:19-52` (no `gate`); `src/platform/jobs.ts:182-187` filters `sample` and
  `orgLive` only.
- **What:** a sandbox created from a profile and still `pending` is booted by the next drain (the MCP request's
  `waitUntil`, Refresh in that org is gated but the repo cron's drain is not) even after a superadmin set the
  org's override to 0 or its plan ended: a GitHub credential is resolved and the script runs. `sandboxes.md` says
  every sandbox tool is refused "before anything is asked of the runner".
- **Invariant:** none of the 16; the documented switch.
- **Severity:** low. One boot on a VM that already exists, in a window of at most one cron interval.
- **Test:** `AUD-T1-05: a pending boot is not started (no GitHub token minted, nothing run) once the org's
  sandboxes are switched off`, same file.
- **Observed failure:** `AssertionError: expected { …(2) } to deeply equal { script: undefined, sessions: +0 }`
  (received the uploaded `boot.sh` with `step 0 'make test'` and `sessions: 1`).
- **Suggested fix:** in `drainBoots`, skip (and settle `failed`) a row whose org's `sandboxAccess` is not `on`.
- **Confidence:** high.

### AUD-T1-06 (low): a password in a command's URL is kept in the record every member reads

- **Where:** `src/tools/sandboxes.ts:190-194` (`TOKENISH`), used for subjects at `:409` and `:419`; shown by
  `src/sandboxes/routes.ts:85-88`.
- **What:** `scheme://user:password@host` in a `sandbox_exec` or `sandbox_run_background` command is stored
  verbatim in `sandbox_events.subject` unless the password happens to be one of six token shapes. The row is on
  every member's Monitor page and outlives the sandbox.
- **Invariant:** 12 in spirit (the scrub exists for this; the doc lists exactly the shapes it covers, so the code
  does what the doc says).
- **Severity:** low. The secret is the org's own, typed by its own agent, shown only inside the org; but it is
  durable and reaches members who were not meant to have it.
- **Test:** `AUD-T1-06: a credential in a command's URL (user:password@host) is not kept in the sandbox record
  every member reads`, same file.
- **Observed failure:** `AssertionError: expected '{"access":{"status":"on","cap":null,"…' not to contain
  'AUDITFAKEdbPassw0rd-not-a-token-shape'`.
- **Suggested fix:** add a URL-userinfo rule to `TOKENISH` (`(://[^/\s:@]+:)[^@\s]+@` → `$1[redacted]@`).
- **Confidence:** high.

---

## Looked scary, not reachable

- **The runner trusts `{ org, actor }` with no authentication.** Only reachable through the service binding
  (`workers/sandbox/wrangler.toml:9-10`, no routes), and Trov's one call site sends the context's values
  (`sandboxes.ts:83`).
- **Shell injection through a branch, a port or a profile field.** Every string is `shq`'d at each level it
  crosses; the port must be a JSON number. Pinned.
- **Overriding `trov_org` at create.** The labels are set last (`ops.ts:113`) and Trov passes none of the
  caller's. Pinned end to end.
- **Reconcile adopting someone else's sandbox.** It adopts only what the runner listed under this org's label,
  and only the runner writes that label.
- **Naming a sandbox with another sandbox's id.** Same org only, and the id match wins.
- **A failed step's raw 4,000-character log.** The runner returns it only to Trov, which scrubs before storing and
  never returns it from a tool.
- **A file op's 404 marking a live sandbox gone.** `onSandbox` marks gone only on `not_found` with "No sandbox"
  (`sandboxes.ts:355`); the runner maps a Daytona 4xx from a file or session call to `bad_request`
  (`index.ts:44`).
- **The Daytona key in an error.** Only ever in a header; a 401 / 403 becomes fixed text (`index.ts:42`, pinned by
  the existing runner test).
- **Process names and command text rendered as HTML.** The Monitor screen passes them through `esc` / `attr`
  (`web/src/sandboxes.ts:169`, `:250`). Spot-checked only.

## Maybe

- **M1. The bare-token scrub is shape-only on the boot path.** `settleBoot` (`sandboxes.ts:484`) has no value to
  scrub by. `\bgh[pousr]_[A-Za-z0-9]{20,}` misses a token with `_`, `-` or `.` among its first 20 characters (the
  repo's own GitHub stub mints `ghs_inst771_01_…`, which the first draft of the scrub pin test showed surviving
  when printed bare) and any stored token that is not `gh?_` shaped (a pre-2021 40-hex token). The URL and
  `Bearer` forms are always caught. Whether GitHub's current installation tokens can have that shape: R8.
- **M2. `logs` does not check `session`** (`ops.ts:170`; `mcp.ts:939`), unlike `run_background` (`ops.ts:163`). It
  is URL-encoded into a toolbox path segment; whether Daytona's proxy decodes `%2F..` before routing: R5.
- **M3. `list` and `inspect` read one page of 200 and ignore `nextCursor`** (`ops.ts:103`, `:248`). Past that, or
  if Daytona does not filter by label server-side, `reconcile` would mark live sandboxes gone: slots freed, VMs
  out of every tool's reach. Not reachable under a cap of 3; Enterprise has no cap. R4.
- **M4. The clone's reflog** (`~/repo/.git/logs/HEAD`, "clone: from <url>") may keep the tokened URL on disk after
  `remote set-url`, depending on the image's git version. R2.
- **M5. `snapshot` (agent) and `image` (profile) name any snapshot in Trov's Daytona account**, past the `large`
  ceiling, and would expose a private snapshot to every org if the account ever holds one. R6.
- **M6. `boot.tsv` and `boot.done` are files in the agent's VM.** An agent can make a boot read `ready` or
  `failed`, and write step lines that become `boot` events attributed to the sandbox's creator
  (`sandboxes.ts:478-484`); step numbers above the recorded count are re-inserted on every poll.
- **M7. A sandbox deleted on purpose whose Daytona delete later fails** stays deleted in Trov (`deleted_by` set,
  never revived by `reconcile`) while the VM runs on.
- **M8. Two concurrent creates can take the same name** (`nameTaken` then insert, no unique index); `ownedRow` by
  name then picks one. Same org only.

## Needs the range

- **R1.** In a real sandbox during a profile boot: `ps -eo args=`, `/proc/<boot pid>/fd/255` and `/proc/*/environ`
  as the sandbox user. Confirms AUD-T1-01 / 02 on Daytona's image.
- **R2.** After a boot: `grep -r x-access-token ~/repo/.git ~/.trov` (the reflog, `FETCH_HEAD`, step logs).
- **R3.** From inside a sandbox: is there any credential, metadata endpoint or socket that reaches Daytona's API
  (relabel itself, list other sandboxes)? That would break the label boundary and reconcile.
- **R4.** Daytona `GET /sandbox`: is `labels` filtered server-side, what is the largest `limit`, which states are
  listed (archived, destroying)?
- **R5.** Daytona's toolbox proxy with `..%2F` in the session and command-id segments.
- **R6.** Trov's Daytona account: the default egress policy, the account quota (the real bound on AUD-T1-04), and
  which snapshot names a create accepts.
- **R7.** Daytona's handling of `envs` on execute and of env names with `=` or a newline at create.
- **R8.** The shape of a current GitHub installation token against `TOKENISH`; the image's git version redacting
  URL credentials in its error messages.
- **R9.** Whether the `signed: false` preview token expires; whether auto-stop 0 really never stops; whether a busy
  CPU counts as activity.
- **R10.** The deployed `trov-sandbox` in the Cloudflare dashboard: no route, custom domain or preview URL added
  by hand; what Workers Logs keep.

## Not covered and why

- **How a bearer resolves to `ctx.orgId`**, and `connectionHasSandboxes`' one-minute cache: phase 2.
- **CSRF on the cookie POST / DELETE routes**: a property of the whole Hono app, not of this area.
- **The SPA** (`web/src/sandboxes*.ts`) beyond a spot check of escaping.
- **Plan transitions and org deletion end to end**: read, not driven (the never-stopping VM in section 6 is from
  reading `gate` and `src/deletion/tables.ts`).
- **Everything Daytona does**: only this repo's client was read.
- **Existing coverage was not redone**: the switch, the cap in sequence, reconcile, names, rules, profiles and
  stories in `test/sandboxes.test.ts`, `test/sandbox-monitor.test.ts`, `test/sandbox-runner.test.ts`.

## Running it

```
pnpm exec vitest run test/audit-1203.sandboxes.test.ts
```

`Tests  6 passed | 6 expected fail (12)`. `pnpm exec tsc -p tsconfig.worker.json --noEmit` is clean with the file
included.
