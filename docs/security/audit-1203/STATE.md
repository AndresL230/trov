# Security audit 1203: state

Code-side audit of Trov from Trov handoff #29. Branch `sec/code-audit-1203`, cut from `main` at `3efaf648`.
This file is the run's memory: reread it and the phase files after any compaction.

## Hard rules (from the handoff)

- CODE ONLY: read the code and run the vitest suite (`pnpm test`, or one file with
  `pnpm exec vitest run test/<file>.test.ts`). Nothing else runs.
- Never send anything at trov.dev or trov-preview. Never deploy. Never call the real Daytona API or use a real key.
- Anything that needs a running server to confirm goes on the "needs the range" list below. No range is built here.
- No fixes. Find, prove, write the test. Nothing under `src/`, `shared/`, `workers/`, `web/` or `migrations/` changes.
- Do not redo the written invariants (CLAUDE.md, 16 of them), the isolation matrix (`test/isolation.*.test.ts`,
  `test/fts-isolation.test.ts`, `test/signin.multitenant.test.ts`), `test/secrets.mcp.test.ts` or the artifact
  security tests (`test/artifacts.security*.test.ts`). The job is what they miss.
- Every finding: file:line, the invariant it breaks (if any), and a test. An open finding's test is
  `it.fails("AUD-Tn-NN: …")`, so `pnpm test` stays green and the test flips when the finding is fixed. Run it and
  confirm it fails for the right reason (the assertion about the secure behaviour, not a setup error).
- "Looks risky" without proof goes in the maybe list. 5 real findings beat 30 maybes. Say plainly when something
  looks scary but is not reachable.
- Ids `AUD-T<phase>-<nn>`. Severity critical / high / medium / low with one line on why.
- Findings get a repro and a test, not a weaponized exploit.

## Layout of this audit

- Writeups: `docs/security/audit-1203/phase-N-<name>.md`, then `REPORT.md`.
- Tests: `test/audit-1203.<area>.test.ts` (one file per phase, more if a phase needs a different harness).
- Commit after every phase, push `sec/code-audit-1203`. Never push to main. No PR.

## Phase status

| Phase | Area | Status | File |
| --- | --- | --- | --- |
| 0 | Setup and baseline | done | this file |
| 1 | Sandboxes | done: 6 findings (1 high, 2 medium, 3 low) | `phase-1-sandboxes.md`, `test/audit-1203.sandboxes.test.ts` |
| 2 | MCP org resolution and OAuth | done: 2 findings (2 low) | `phase-2-mcp-oauth.md`, `test/audit-1203.mcp-oauth.test.ts` |
| 3 | Isolation matrix coverage gaps | done: 4 findings (4 low), no cross-org read or write found | `phase-3-isolation-gaps.md`, `test/audit-1203.isolation*.test.ts` (3 files) |
| 4 | Artifacts | done: 4 findings (1 high, 3 low) | `phase-4-artifacts.md`, `test/audit-1203.artifacts.test.ts` |
| 5 | AI and ingestion | done: 5 findings (2 medium, 3 low) | `phase-5-ai-ingestion.md`, `test/audit-1203.ai.test.ts` |
| 6 | Webhooks and hosting providers | done: 2 findings (2 low) | `phase-6-webhooks-hosting.md`, `test/audit-1203.webhooks-hosting.test.ts` |
| wrap | REPORT.md, push, handoff back | done | `REPORT.md` |

## Baseline

`pnpm test` at `3efaf648`, before any audit file was added (2026-12-03): **443 test files passed, 9694 tests
passed, 0 failed**, 488 s. Exit 0. The workerd "Network connection lost" / "fixed-length pipe ended prematurely"
lines in the output are noise from tests that close a stream early; they are in the baseline and are not failures.

Final run with the audit's eight test files in (2026-12-03): **451 test files passed, 9723 tests passed, 25
expected fail, 0 failed**, 340 s, exit 0. `pnpm run typecheck` (worker and web) exit 0. The 25 expected fails are
the `it.fails` tests of the 23 findings (AUD-T2-01 and AUD-T3-02 have two each); the other 29 new tests are pins.

`pnpm install --frozen-lockfile` was clean (pnpm 10.28.0, vitest 4.1.9, wrangler 4.104.0).

## Decisions

- The audit runs in its own git worktree (`~/Projects/trov-sec-audit`), because the primary Trov checkout had
  uncommitted work on another branch.
- The worktree has no `.dev.vars`, and `vitest.config.ts` blanks every network secret, so no real key is in reach.
- Test files are named `test/audit-1203.<area>.test.ts` so the whole audit can be found and run with one glob.
- AUD-T2-01 is rated on reachability from the repo (low), with the critical impact stated beside it. It has two
  `it.fails` tests under one id (the session gate and the OAuth consent).
- AUD-T3-02 has an id although it is not a cross-org read, because the handoff names `HANDLE_COLUMNS` misses. It
  has two `it.fails` tests under one id (rename, account deletion).
- AUD-T4-01 was rated medium by the phase's first pass and RAISED TO HIGH by the orchestrating session: it defeats
  invariant 2 with one click on the screen where a reviewer normally clicks. Its browser half is read, not run (no
  DOM in workerd), so a fix of an unexpected shape needs the test rewritten, not just flipped.
- AUD-T4-04 was not in the handoff's list; a planned passing pin failed and reproduced, so it got an id.
- Ask moving a ticket to Done in Auto mode is NOT filed as a finding against invariant 5: the code cites an owner
  ruling (`src/ai/ask/actions.ts:277`). It is written up in phase 5 and is on the needs-the-range list.
- The AI sites use `planRefusal` on a one-statement read, never `requirePlan`: noted as a wording deviation from
  invariant 13, not a finding.
- AUD-T5-04 is low where AUD-T1-04 is medium: the overshoot is one burst per month and the bill is model calls,
  not sandboxes.
- The Sync backfill sending the GitHub bearer to whatever `Link: rel="next"` names (`src/tools/backfill.ts:152-156,
  297-304`) is filed under "looked scary, not reachable": only api.github.com over TLS can supply that header.
- Phases run one at a time and in order, each by a fresh subagent; the orchestrating session reruns every
  `it.fails` test itself and reads the cited lines before a finding is accepted.

## Findings so far

Each was rerun by the orchestrating session and its cited lines read. Detail is in the phase file.

| Id | Severity | Title | Where | Invariant |
| --- | --- | --- | --- | --- |
| AUD-T1-01 | high | A profile boot falls back to the org's STORED `github_token` (not repo-scoped, not short-lived) and writes it into the VM's boot script, where any member's agent can read it | `src/sandboxes/boot.ts:42-49`, `src/github-app/credential.ts:145-147` | 12 |
| AUD-T1-02 | medium (high while 01 is open) | The clone credential is on git's command line; `inspect` reads `ps` and Refresh returns `processes` unscrubbed to any member's cookie | `workers/sandbox/src/ops.ts:310,332,338`, `src/sandboxes/routes.ts:141` | 12 |
| AUD-T1-03 | low | The App token sent into the VM carries all 8 read permissions, is the cached token Trov's own reads use, lives up to an hour and is never revoked | `src/sandboxes/boot.ts:42`, `src/github-app/api.ts:141-147` | 12 in spirit |
| AUD-T1-04 | medium | Concurrent `sandbox_create` calls pass the plan cap by any number: the counted row is written only after the runner's create | `src/tools/sandboxes.ts:310` vs `:314`, `:327-333` | 13 |
| AUD-T1-05 | low | `drainBoots` has no gate: a pending boot still starts after the org's override is set to 0 | `src/sandboxes/boot.ts:19-52` | none (documented switch) |
| AUD-T1-06 | low | A `user:password@host` URL in a command is stored verbatim in `sandbox_events.subject`, which every member reads | `src/tools/sandboxes.ts:190-194,409,419` | 12 in spirit |
| AUD-T2-01 | low (critical if the var were ever set on a deployed Worker) | `DEV_LOGIN` signs every anonymous request in on any origin: four branches test only `if (c.env.DEV_LOGIN)` and lack `devSignInAllowed`'s loopback and no-live-key conditions. Not reachable from the repo: `DEV_LOGIN` is in no `wrangler.toml` section | `src/auth/principal.ts:45-47,87-90`, `src/auth/oauth-routes.ts:89`, `src/site.ts:145` | 8 (and 9 through the platform routes) |
| AUD-T2-02 | low | `cookieOnly` is missing on nine acts invariant 2 reserves for a person. No bypass today (`sessionGate` never accepts a bearer); this is the second-layer guard only | `src/auth/routes.ts:289,330-342`, `src/routes.ts:607,747,774,1226`, `src/auth/token-routes.ts:16,20` | 2 |
| AUD-T3-01 | low | A person who has left an org is still named on its Repo dashboard with their current handle, name and colour (`org_login_map` read with no membership join; `removeMember` leaves the row) | `src/tools/repo.ts:153-155`, `src/repo/releases.ts:229`, `src/orgs/repo.ts:353-382` | 4 in spirit |
| AUD-T3-02 | low | `doc_images.uploaded_by` and `doc_image_upload_tokens.principal` are missing from `HANDLE_COLUMNS`: a rename does not rewrite them and a deleted account's handle stays | `src/auth/persons.ts:261-356` | 10, 11 |
| AUD-T3-03 | low | An address an org's admin typed for a member receives ANOTHER org's digest once that person joins it (the one-org guard is checked only at write) | `src/notifications/routes.ts:226-237`, `src/notifications/run.ts:135-143` | none (the route's own stated rule) |
| AUD-T3-04 | low | An artifact upload URL still writes a version after its minter is removed from the org | `src/artifacts/upload.ts:76-78`, `src/tools/artifacts.ts:1010-1023` | 4 in spirit |
| AUD-T4-01 | high | A stored Markdown or SVG body can carry the app's own `data-act` buttons (DOMPurify's default keeps `data-*`; the click delegation takes any `[data-act]`), so a reviewer's click on an agent's proposal text can promote that proposal. Server half run in the test; browser half read in the source, not run | `web/src/markdown.ts:51,69,83`, `web/src/main.ts:5414-5425` | 2 (1 in effect) |
| AUD-T4-02 | low | A doc-image upload URL still stores an image after its minter is removed from the org (phase 3's maybe, confirmed; same fix as AUD-T3-04) | `src/tools/doc-images.ts:74-107` | 4 in spirit |
| AUD-T4-03 | low | A `file` artifact keeps a script or XML content type its uploader chose (the denylist misses `text/x-javascript`, `text/jscript`, `+xml` types). Always an attachment, so not exploitable alone | `src/tools/artifacts.ts:143-147,168` | none (breaks `docs/artifact-contract.md:16-17`) |
| AUD-T4-04 | low | An upload refused with 400 (right bytes, then more in a later chunk) leaves its bytes in R2 with no row and no plan count | `src/tools/artifacts.ts:1037-1047`, `src/tools/doc-images.ts:90-100` | 13 in spirit |
| AUD-T5-01 | medium | Home draws Ask's answer with `renderMarkdown`, so a model-written remote image loads with no click and model HTML keeps `data-act` (inherits AUD-T4-01); the Ask screen itself escapes first. Browser half read, not run | `web/src/home.ts:179`, `web/src/markdown.ts:51` | none |
| AUD-T5-02 | medium | Trov's session digest is published as a LIVE feed entry by `trov` with the model's markup kept, and its input is the pushes / PRs of any GitHub login, a non-member included (inherits AUD-T4-01 where drawn) | `src/ai/digests.ts:86-160,301-348,354-363`, `web/src/render.ts:1450` | none by the letter (weakens the intent of 2) |
| AUD-T5-03 | low | A person continuing a shared Ask thread gets the owner's agent-link notes in their own model turn (the history re-sends them whoever asks) | `src/ai/ask/history.ts:92`, `src/ai/ask/routes.ts:577` | none (breaks `ask.md`'s link rule) |
| AUD-T5-04 | low | Concurrent questions pass the `ai_chat` allowance (read, then checked, then counted; no per-person rate limit on `POST /ask`). Same shape as AUD-T1-04 | `src/ai/ask/routes.ts:362,482,573` | 13 |
| AUD-T5-05 | low | The digest prompt's `<burst>` marker is static and a commit subject can close it. Same class read but not tested: summaries send PR / issue bodies with no fence (`src/tools/summarize.ts:118`), brief / week static markers, doc-drift's label, Ask's compaction transcript | `src/ai/digests.ts:275,283` | none |
| AUD-T6-01 | low | The health ping follows redirects (`redirect: "follow"`), so it reaches addresses the environment settings refuse at save. Admin-only to set up, blind (up / down and latency only), no credential | `src/repo/poll.ts:81-86` (callers `src/repo/cron.ts:163,392`; guard bypassed `src/integrations/settings.ts:157-162`) | none (the settings route's own rule) |
| AUD-T6-02 | low | Three mail paths store and return a provider's refusal without scrubbing the platform's Resend key (digest / test-send: no scrub, no cut; invite and grant: cut, no scrub); any org admin reads it. Latent unless Resend quotes the key back | `src/notifications/run.ts:109,124`, `invite.ts:120`, `grant.ts:113`, text built at `resend.ts:87` | 12 |

Phase 6 clean answers: both GitHub webhooks and the Stripe webhook verify an HMAC over the raw body in constant
time before any write; a signature for repo A cannot speak for repo B; hook ids are 20 random bytes; the App
install callback checks the installation against the returning user's own GitHub token (no install-callback
confusion); a member cannot trigger a plan change; provider tokens are sealed before every write and never
returned or logged; no caller-supplied value can change a provider fetch's host; `LOCAL_UPSTREAM` /
`STRIPE_TEST_API_BASE` are loopback-only; Trov sends no outbound webhook.

Phase 5 clean answers: invariant 14 (seven importers = the five places plus the batch half and Ask's compaction),
invariant 15 at every site read (batch collect after a switch-off included), invariant 16
(`src/tools/classify.ts:285`, `reason: item.evidence`), the plan check and the meter run before the call at every
site, Ask's tools run only as the cookie person, citations are re-resolved for the reader on other people's turns.

Phase 4 clean answers: no way found to run script in Trov's origin from a stored file (sandbox + CSP + nosniff on
every user-bytes response, error paths, HEAD and Range included), to read an artifact across orgs, or to reuse an
upload link for another org or page; single use holds under a race; the hash covers the full body; the size cap is
enforced while streaming.

Phase 3 clean answers: no cross-org read or write through any route, MCP tool or search path. 326 Hono routes all
have a matrix row by construction (72 of the 251 tenant rows measured are refused even for the org's own owner, so
their org-B probe proves the gate only; 24 GET rows return no canary). 67 MCP tools, 52 in the MCP matrix; the 15
`sandbox_*` tools were outside it and are now pinned in `test/audit-1203.isolation.test.ts`, with the ten Nov-27
sandbox cookie routes against real rows. Correction to the handoff: `test/fts-isolation.test.ts` is not an
org-isolation test (it checks FTS rows are cleared between tests).

Phase 2 clean answers: per-call org and role are read fresh from live memberships on every request; repo-following
cannot land a call in an org the person is not in; the OAuth server (exact redirect match, S256 PKCE required,
single-use bound codes, refresh rotation with reuse revocation, SHA-256 at rest, immediate revocation);
`return-to.ts` (anchored allowlist); sessions; superadmin unlocks only `/api/platform/*`; no MCP tool does what
invariant 2 reserves for a person.

Phase 1 clean answers: the org boundary (ownedRow + the runner's `trov_org` label check on every op), the runner's
exposure (`workers_dev = false`, `preview_urls = false`, no routes), `org` / `actor` only from `ctx`, and the shell
quoting of every profile field.

## Suspects (not yet proven)

(none open; phase 1's unproven items are in the maybe list)

## Maybe list

Phase 1 (detail in `phase-1-sandboxes.md`, "Maybe"):
- M1: the bare-token scrub on the boot path is shape-only; misses `ghs_` tokens with `_`, `-` or `.` early, and old 40-hex PATs.
- M2: the `logs` op and `sandbox_logs` do not validate `session`, unlike `run_background`.
- M3: `list` and `inspect` read one page of 200 and ignore `nextCursor`; reconcile could mark live sandboxes gone.
- M4: the clone's reflog may keep the tokened URL on disk.
- M5: `snapshot` / profile `image` pass any snapshot name in Trov's Daytona account, past the `large` ceiling.
- M6: an agent can forge `boot.tsv` / `boot.done`, producing boot events attributed to the sandbox's creator.
- M7: a sandbox deleted on purpose whose Daytona delete later fails stays orphaned.
- M8: two concurrent creates can take the same name (no unique index); same org only.

Phase 2 (detail in `phase-2-mcp-oauth.md`, "Maybe"):
- `/oauth/register` has no rate limit in the route (zone rules may cover it).
- `hmacUnseal` compares with `===`, not in constant time (`src/auth/crypto.ts:54`).
- No `__Host-` cookie prefix, and a link-mode `oauth_tx` is not bound to the starting session (needs a cookie-setting sibling subdomain).
- Sign-in auto-link and invite matching trust a stored `verified_email` that can go stale.
- Legacy GitHub identity rows with NULL `provider_uid` bind to the first sign-in with that login.
- A replayed spent authorization code does not revoke the tokens already issued from it.
- No Origin check on cookie routes; CSRF protection is SameSite=Lax plus JSON bodies.
- The 60 s refresh reuse window lets a copied old token start a second chain.
- OAuth metadata takes its issuer from the request URL and is publicly cacheable.

Phase 3 (detail in `phase-3-isolation-gaps.md`, "Maybe"):
- `consumeDocImageToken` (`src/tools/doc-images.ts:74-104`) has the same shape as AUD-T3-04; read, not tested (phase 4 to confirm).
- `removeMember` leaves `agent_links` and `chat_thread_people`; a rejoining person gets a by-name share back.
- `org_admin_audit.target` / `org_audit.target` / `ai_dirty.scope_key` may hold a handle a rename does not rewrite.
- `persons.role` is still read by Ask's person ref (`src/ai/ask/refs.ts:310`); nothing writes it.
- The admin-set-address route may answer 409 for everyone onboarded since 0087 (the guard counts the Sample workspace): narrows AUD-T3-03, possibly a functional bug.
- `get_handoff` returns any handoff of the org by number; `GET /projects` counts private projects; `platform_outbox_bodies` (dev-only) is not cleared on org deletion.

Phase 4 (detail in `phase-4-artifacts.md`, "Maybe"):
- The app shell has no CSP or X-Frame-Options, so the sanitizer is the only layer.
- Markdown outside the doc gate can hold an external `<img>` (read, not run).
- The admin-only digest preview is HTML in Trov's origin with no CSP; safe only while every renderer escapes (spot-checked).
- One HTML artifact with a busy loop may hang the library for everyone.
- Handoff upload tokens hold the prompt text in plain form until the expiry sweep.

Phase 5 (detail in `phase-5-ai-ingestion.md`, "Maybe"):
- A person's own old Ask answers keep the title / status of an item they can no longer see (own turns and the export are not re-resolved).
- A steered PR summary card is a second route into the digest's prompt (`digests.ts:278`).
- The plan narrative suggestion is model text drawn with `renderMarkdown` (`web/src/roadmap-ai.ts:142`); its writer's stripping was not checked.
- Ask's compaction summary (model text) leads every later turn, a collaborator's included.
- The filter has the same check-then-count gap as AUD-T5-04, bounded by 60 calls per person per hour.

Phase 6 (detail in `phase-6-webhooks-hosting.md`, "Maybe"):
- No delivery-id ledger on either GitHub webhook (replay of a captured body; the gate dedupes, no changed state found).
- The Vercel webhook has no timestamp or ledger: a captured signed deployment event can be replayed for up to 6 provider polls per request.
- A metrics token stored while `api_url` is empty is kept when the URL is first set (`settings.ts:216`); the token is also kept when `api_url` changes path on the same origin.
- GitHub calls use the default redirect mode with the bearer (`src/repo/gh-http.ts:24-44`).
- The metrics poller reflects up to 80 scrubbed characters of a non-JSON body to the admin.
- `hint_last4` shows 4 of a 16-character webhook secret (by design); the unsubscribe token never expires and follows a reused handle (documented).

## Needs the range

Phase 1 (detail in `phase-1-sandboxes.md`, "Needs the range"):
- R1: `ps`, `/proc/<pid>/fd/255` and `/proc/*/environ` in a real sandbox during a boot.
- R2: grep `.git` and `~/.trov` for the token after a boot.
- R3: any ambient Daytona credential or metadata endpoint inside a sandbox (would break the label boundary).
- R4: Daytona list: server-side label filter, maximum `limit`, which states are listed.
- R5: Daytona toolbox proxy handling of `..%2F` in session and command-id segments.
- R6: the Daytona account's egress policy, quota (the real bound on AUD-T1-04) and selectable snapshots.
- R7: Daytona's handling of `envs` on execute and odd env names at create.
- R8: current GitHub installation-token shape against the scrub regex; whether the image's git redacts URL credentials in errors.
- R9: whether the `signed: false` preview token expires; whether auto-stop 0 really never stops; whether a busy CPU counts as activity.
- R10: the Cloudflare dashboard for `trov-sandbox`: no hand-added route or domain; what Workers Logs keep.

Phase 2 (detail in `phase-2-mcp-oauth.md`, "Needs the range"):
- `wrangler secret list` and dashboard variables for `DEV_LOGIN` on prod and previews: decides whether AUD-T2-01 is latent or live.
- Whether a deployed Worker can ever see a loopback host in `request.url` (Host / X-Forwarded-Host, service bindings, preview URLs).
- Whether `workers.dev` and preview URLs are enabled for the MAIN Worker (no `workers_dev = false` in its `wrangler.toml`).
- Whether a zone rate rule covers `/oauth/register` and `/oauth/token`.
- Whether any user-controlled content is served from a sibling subdomain of trov.dev.
- Real OAuth clients against the loopback any-port rule and the consent page; session cookie behaviour in a real browser.

Phase 3 (detail in `phase-3-isolation-gaps.md`, "Needs the range"):
- Where a real digest goes for a person with an admin-set address and a Sample workspace; whether any production person has no Sample workspace.
- Whether Settings shows an admin-set address clearly enough to notice.
- Timing on `GET /ask/threads?q=` from the org-wide count read (`src/data/ask.ts:126`).
- The 72 vacuous matrix rows against a seeded second org (connected repo, hosting connection, App binding, integration, sandbox).

Phase 4 (detail in `phase-4-artifacts.md`, "Needs the range"):
- AUD-T4-01's click in a real browser, including the full-window overlay (R4): the one item that decides a high finding.
- Raw html / svg in a tab has an opaque origin; `file` types download.
- PDF JavaScript and HTML-bytes PDF in the unsandboxed frame.
- A sandboxed artifact navigating itself off-site and back to Trov GET routes with Lax cookies.
- `<script src>` on a `text/x-javascript` attachment (AUD-T4-03).
- Known mermaid / pdf.js payloads against the pinned versions.
- AUD-T4-04 against real R2; the 1-year immutable raw cache after access is lost.

Phase 5 (detail in `phase-5-ai-ingestion.md`, "Needs the range"):
- Whether an injection lands on a real model (ticket comment, GitHub issue body, commit subject): sets the real severity of AUD-T5-01, -02 and -05.
- Ask's Auto mode under injection: up to 5 writes with no click, `transition_ticket` to Done included; `orgs.ai_chat_auto` is ON by default.
- Whether closing `<burst>` changes the model's output.
- AUD-T5-01 in a browser: the image request leaving mid-stream, and no CSP stopping it.
- How many concurrent `POST /ask` one Worker accepts (the real bound on AUD-T5-04).
- Whether the weekly e-mail escapes model text (not read).

Phase 6 (detail in `phase-6-webhooks-hosting.md`, "Needs the range"):
- What a deployed Worker's `fetch` with `redirect: "follow"` can actually reach (sets AUD-T6-01's real severity); whether any prod `org_environments` row predates the save-time URL check.
- Whether Resend ever quotes the API key or headers in an error body (AUD-T6-02 latent or live).
- Whether workerd forwards `Authorization` on a cross-origin redirect.
- Vercel's real webhook scheme (HMAC-SHA1 is marked unconfirmed in the code), its uninstall payload, any delivery id.
- GitHub's install return on `setup_action=update` / `request` (does `state` come back).
- `LOCAL_UPSTREAM`, `STRIPE_TEST_API_BASE`, `DEV_LOGIN` absent on prod and previews.
- A Stripe replay inside the 5-minute window while the first handling is still running; odd project / team ids against real provider APIs.

## Facts for the owner with no test (phase 1, section 6)

- No rate limit on any `sandbox_*` tool, no egress setting, `sandbox_members_act` is UI-only, `signed: false`
  returns a standing preview token.
- `auto_stop_minutes: 0` plus an org being switched off, canceled or deleted leaves a VM running with no handle in
  Trov. No flip test: the fix is a design choice.

## Totals

23 findings: 0 critical, 2 high (AUD-T4-01, AUD-T1-01), 4 medium (AUD-T1-02, AUD-T1-04, AUD-T5-01, AUD-T5-02),
17 low. `REPORT.md` has them by severity.

## Fix run (2026-12-03)

The owner asked for every finding to be fixed. Branch `sec/fix-audit-1203`: the audit branch plus `main` at
`714999f8`. Five agents in parallel, one per area (sandboxes; sanitizer and AI; uploads and artifacts; auth;
isolation, mail and hosting). All 23 findings fixed, every `it.fails` flipped to a plain `it`.

- Full suite on the combined fixes: 455 files, 9860 passed, 0 expected fail, 0 failed. Typecheck clean.
- Migrations added: `0092_sandbox_reservations`, `0093_email_provenance`.
- The hard rules above still held: code and vitest only, nothing live, nothing deployed, no push to `main`.
- `FIXES.md` has what fixed each finding, the decisions made without asking, what is not fixed, and what must
  happen before this ships.

## What's next

For the owner, in `FIXES.md` under "Before this ships": apply the two migrations (run 0093's check query first),
redeploy the sandbox Worker, add the `releases.ts` lines, and decide how the fixes reach `main` given the repository
is public. No PR was opened. The needs-the-range list still stands.
