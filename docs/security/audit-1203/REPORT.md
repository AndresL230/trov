# Trov security audit 1203: report

Code-side audit of `AndresL230/trov` from Trov handoff #29, on branch `sec/code-audit-1203`, cut from `main` at
`3efaf648`. Six phases, code and the vitest suite only: nothing was sent to trov.dev, trov-preview, Daytona or any
other live service, nothing was deployed, and no source file was changed.

> **Status: all 23 findings are fixed** on branch `sec/fix-audit-1203`; see `FIXES.md`. This report is the audit as
> it was written, with the findings open.

## Summary

**23 findings: 0 critical, 2 high, 4 medium, 17 low.** Each has a file and line and an `it.fails` test that fails
on its security assertion today and will flip when the finding is fixed.

No cross-org read or write was found through any route, MCP tool or search path. The bearer-to-org rule, the OAuth
server, the webhook signatures, the sandbox org boundary and shell quoting, the artifact sandbox and CSP, and
secrets at rest all held.

The two high findings:

- **AUD-T4-01:** an agent's stored Markdown can carry the app's own `data-act` buttons, so a reviewer's click on a
  proposal's text can promote that proposal. This defeats "agents stage, humans confirm" with one click. The browser
  half is read from the source, not run.
- **AUD-T1-01:** a sandbox profile boot can fall back to the org's stored `github_token` and write it into a VM
  that any member's agent controls.

Four fixes close ten findings between them:

| Fix | Closes |
| --- | --- |
| One DOMPurify config with `ALLOW_DATA_ATTR: false` (and no `<style>`, `<form>` or `style`) for all three `sanitize` calls | AUD-T4-01, and the `data-act` half of AUD-T5-01 and AUD-T5-02 |
| Keep the clone credential out of the VM's reach: `appOnly: true` in `boot.ts`, a clone-only token, the credential off git's command line, `scrubOutput` on Refresh's process list | AUD-T1-01, AUD-T1-02, AUD-T1-03 |
| The handoff path's membership re-check (`memberHandle(ctx, t.principal)`) in the two other upload consumers | AUD-T3-04, AUD-T4-02 |
| Make the plan count a conditional write taken before the outside call | AUD-T1-04, AUD-T5-04 |

### The tests

Eight files, `test/audit-1203.*.test.ts`: 25 `it.fails` tests for the 23 findings (AUD-T2-01 and AUD-T3-02 have two
each) and 29 passing tests that pin properties the audit verified and no earlier test pinned.

| | Test files | Tests passed | Expected fail | Failed |
| --- | --- | --- | --- | --- |
| Baseline at `3efaf648` | 443 | 9694 | 0 | 0 |
| With the audit's files | 451 | 9723 | 25 | 0 |

`pnpm run typecheck` (worker and web) is clean with the audit's files in. Run the audit alone with
`pnpm exec vitest run test/audit-1203`.

Every `it.fails` does its setup inside an `arrange()` step, so a broken setup makes the test go red instead of
passing silently.

## Findings

Within a severity, in phase order. "Invariant" is the number in `CLAUDE.md`, "Invariants, break none of these".

### High

**AUD-T4-01: a stored Markdown or SVG body can carry the app's own `data-act` buttons**
- Where: `web/src/markdown.ts:51,69,83` (DOMPurify's default keeps `data-*`), `web/src/main.ts:5414-5425` (the
  click delegation takes any `[data-act]`).
- Invariant: 2, and 1 in effect.
- Severity: high. An agent's proposal can wrap its text in `data-act="reviewAccept"` with its own predictable id,
  and the reviewer's click on that text promotes it. It needs an org member's agent to plant the body, nothing
  leaves the org and a promote keeps the previous version.
- Test: `AUD-T4-01: an agent-written body cannot carry the app's own data-act buttons to a reader's click`
  (`test/audit-1203.artifacts.test.ts`). The server half runs; the browser half is a check of the source text.
- Fix: one shared DOMPurify config with `ALLOW_DATA_ATTR: false`; `enhance` adds its own `data-act` after
  sanitizing, which stays correct.
- Confidence: high from the source. Not run in a browser (range item 1). The phase's first pass rated this
  medium; it was raised on review.

**AUD-T1-01: a profile boot can put the org's stored `github_token` into a member-driven VM**
- Where: `src/sandboxes/boot.ts:42-49`, fallback at `src/github-app/credential.ts:145-147`.
- Invariant: 12.
- Severity: high. The stored token is not repo-scoped and not short-lived, and the boot script it is written into
  runs in a VM where any member's agent can `sandbox_exec` or `sandbox_read_file`.
- Test: `AUD-T1-01: a profile boot never puts the org's STORED github_token (not repo-scoped, not short-lived) into
  the sandbox` (`test/audit-1203.sandboxes.test.ts`).
- Fix: ask with `appOnly: true` in `boot.ts` and clone without a credential when the App cannot answer.
- Confidence: high that the value reaches the boot script (run). That a process in the VM can read it is ordinary
  Linux behaviour, not shown here (range item 2).

### Medium

**AUD-T1-02: Refresh relays the VM's process list, clone credential included, to any member**
- Where: `workers/sandbox/src/ops.ts:310,332,338`, `src/sandboxes/routes.ts:141`.
- Invariant: 12.
- Severity: medium, high while AUD-T1-01 is open. The tokened clone URL is on git's command line, `inspect` reads
  `ps`, and the route returns `processes` unscrubbed to any member's cookie.
- Test: `AUD-T1-02: Refresh (any member's cookie) never relays the clone credential the VM's process list shows
  during a boot` (`test/audit-1203.sandboxes.test.ts`).
- Fix: keep the credential off the command line (a credential helper or `GIT_ASKPASS`), and run `scrubOutput` over
  each process line in the route.
- Confidence: high for the relay (run through the real runner and route); medium that Daytona's image shows these
  lines.

**AUD-T1-04: concurrent `sandbox_create` calls pass the plan cap by any number**
- Where: `src/tools/sandboxes.ts:310` (the check), `:314` (the runner's create, up to 90 s), `:327-333` (the row).
- Invariant: 13.
- Severity: medium. The doc admits a race of one; the counted row is written only after the runner returns, so
  every call in the window passes. The bill is real VMs.
- Test: `AUD-T1-04: concurrent sandbox_create calls never start more sandboxes than the org's limit`
  (`test/audit-1203.sandboxes.test.ts`). Seen: 4 started with a limit of 1.
- Fix: take the slot first, in one statement that succeeds only under the cap, and remove it if the create fails.
- Confidence: high.

**AUD-T5-01: Home draws Ask's answer as raw Markdown**
- Where: `web/src/home.ts:179`, `web/src/markdown.ts:51`.
- Invariant: none.
- Severity: medium. A model-written remote image loads with no click (a channel out for whatever the answer read),
  and model HTML keeps `data-act` (AUD-T4-01). The Ask screen itself escapes first. It needs an injection to land
  on the model.
- Test: `AUD-T5-01: Home never draws Ask's answer as raw Markdown (an image the model wrote loads with no click,
  and its HTML keeps data-act)` (`test/audit-1203.ai.test.ts`).
- Fix: draw Home's answer with the Ask renderer (`parseMd` / `inline` in `ask-conversation.ts`).
- Confidence: high on the code path; the browser was not run.

**AUD-T5-02: Trov's published digest keeps the model's markup, and a non-member writes its input**
- Where: `src/ai/digests.ts:86-160` (input: any GitHub login's pushes and PRs), `:301-348`, `:354-363` (published
  live as `trov`), drawn at `web/src/render.ts:1450`.
- Invariant: none by the letter; it weakens the intent of 2.
- Severity: medium. Model output from text an outsider can write becomes a live feed entry nobody reviewed, with
  HTML and remote images kept.
- Test: `AUD-T5-02: a digest Trov publishes keeps no model-written HTML or remote image (it is a LIVE feed entry
  nobody reviewed)` (`test/audit-1203.ai.test.ts`).
- Fix: pass each model field through `cleanLine` (`src/ai/grounding.ts`) and drop Markdown image and link syntax in
  `checkDigest`.
- Confidence: high that the markup is stored and published; a model being steered is not shown.

### Low

**AUD-T1-03: the boot's App token carries Trov's whole read scope**
- Where: `src/sandboxes/boot.ts:42`, `src/github-app/api.ts:141-147`.
- Invariant: 12 in spirit.
- Severity: low. All 8 read permissions where a clone needs contents and metadata; it is the cached token Trov's
  own reads use, lives up to an hour and is never revoked. One repository only.
- Test: `AUD-T1-03: the token a boot sends into the sandbox is minted for the clone alone (contents, metadata), not
  Trov's whole read scope` (`test/audit-1203.sandboxes.test.ts`).
- Fix: mint a separate `{ contents: "read", metadata: "read" }` token for a boot and revoke it when the boot settles.
- Confidence: high.

**AUD-T1-05: a pending boot is started for an org whose sandboxes were switched off**
- Where: `src/sandboxes/boot.ts:19-52`, `src/platform/jobs.ts:182-187`.
- Invariant: none; it breaks the documented switch.
- Severity: low. `drainBoots` has no gate, so one already-pending boot still mints a token and runs.
- Test: `AUD-T1-05: a pending boot is not started (no GitHub token minted, nothing run) once the org's sandboxes
  are switched off` (`test/audit-1203.sandboxes.test.ts`).
- Fix: in `drainBoots`, skip and settle `failed` a row whose org's `sandboxAccess` is not `on`.
- Confidence: high.

**AUD-T1-06: a password in a command's URL is kept in the record every member reads**
- Where: `src/tools/sandboxes.ts:190-194,409,419`.
- Invariant: 12 in spirit.
- Severity: low. `user:password@host` is stored verbatim in `sandbox_events.subject` and shown on Monitor; the
  secret is one the caller typed, seen by their own org.
- Test: `AUD-T1-06: a credential in a command's URL (user:password@host) is not kept in the sandbox record every
  member reads` (`test/audit-1203.sandboxes.test.ts`).
- Fix: add a URL-userinfo rule to `TOKENISH`.
- Confidence: high.

**AUD-T2-01: `DEV_LOGIN` signs every anonymous request in, on any origin**
- Where: `src/auth/principal.ts:45-47,87-90`, `src/auth/oauth-routes.ts:89`, `src/site.ts:145`.
- Invariant: 8, and 9 through the platform routes.
- Severity: low on reachability: `DEV_LOGIN` is in no `wrangler.toml` section. The impact would be critical if the
  variable were ever set on a deployed Worker: credential-less access as that person, `/api/platform/*` and a
  90-day OAuth connection included. The four branches lack `devSignInAllowed`'s loopback and no-live-key conditions.
- Tests: `AUD-T2-01: DEV_LOGIN signs nobody in on a deployed origin (the session gate holds the same three
  conditions as the dev sign-in)` and `AUD-T2-01 (consent): DEV_LOGIN issues no OAuth token to an anonymous request
  on a deployed origin` (`test/audit-1203.mcp-oauth.test.ts`).
- Fix: one helper that returns the handle only when `devSignInAllowed(env, url)` is true, used at all four sites.
- Confidence: high for the behaviour (run). Whether the variable is set anywhere is range item 3.

**AUD-T2-02: `cookieOnly` is missing on nine acts invariant 2 reserves for a person**
- Where: `src/auth/routes.ts:289,330-342` (connection orgs, current, mode, revoke), `src/routes.ts:607,747,774,1226`
  (prompt delete, triage discard and assign, ticket delete), `src/auth/token-routes.ts:16,20` (token mint and revoke).
- Invariant: 2.
- Severity: low. No bypass today: `sessionGate` never accepts a bearer. This is the second-layer guard only.
- Test: `AUD-T2-02: every invariant 2 act refuses a request that carries an Authorization header (cookieOnly), not
  only some of them` (`test/audit-1203.mcp-oauth.test.ts`).
- Fix: add `cookieOnly` to those paths.
- Confidence: high.

**AUD-T3-01: a person who has left an org is still named on its Repo dashboard**
- Where: `src/tools/repo.ts:153-155`, `src/repo/releases.ts:229`; `removeMember` leaves the row
  (`src/orgs/repo.ts:353-382`).
- Invariant: 4 in spirit.
- Severity: low. The org keeps resolving a GitHub login to a non-member's current handle, name and colour.
- Test: `AUD-T3-01: a person who has left an org is no longer named on its Repo dashboard (the org's login map
  stops resolving to a non-member)` (`test/audit-1203.isolation.test.ts`).
- Fix: add the `memberships` join to both statements, as `resolvePersonForLogin` has.
- Confidence: high.

**AUD-T3-02: two doc-image handle columns are not in `HANDLE_COLUMNS`**
- Where: `src/auth/persons.ts:261-356` (`doc_images.uploaded_by`, `doc_image_upload_tokens.principal`).
- Invariant: 10 and 11.
- Severity: low. A rename leaves the old handle, and a deleted account's handle stays in a row. Same org only.
- Tests: `AUD-T3-02: a rename carries the uploader of a doc image (…)` and `AUD-T3-02: a deleted account's handle
  is left in no row (…)` (`test/audit-1203.isolation.test.ts`).
- Fix: add the two pairs to `HANDLE_COLUMNS`.
- Confidence: high.

**AUD-T3-03: an address an org's admin typed for a member receives another org's digest**
- Where: `src/notifications/routes.ts:226-237` (the one-org guard, checked only at write),
  `src/notifications/run.ts:135-143`.
- Invariant: none; it breaks the route's own stated rule.
- Severity: low. The only finding where one org's content reaches a place another org chose. By reading, it
  reaches only people with no Sample workspace (onboarded before 0087, or who deleted theirs).
- Test: `AUD-T3-03: the address an org's admin typed for a member is not where ANOTHER org's digest for that person
  goes` (`test/audit-1203.isolation.cross-org.test.ts`).
- Fix: clear an admin-set address when the person joins a second org, or mail digests only to an address the person
  set or a provider verified.
- Confidence: high on the mechanism; the limit on reach is from reading.

**AUD-T3-04: an artifact upload URL outlives its minter's removal from the org**
- Where: `src/artifacts/upload.ts:76-78`, `src/tools/artifacts.ts:1010-1023`.
- Invariant: 4 in spirit.
- Severity: low. A five-minute, single-use link; the download and handoff paths already re-check membership.
- Test: `AUD-T3-04: an artifact upload URL does not outlive its minter's removal from the org`
  (`test/audit-1203.isolation.cross-org.test.ts`).
- Fix: in `consumeUploadToken`, answer `not_found` when `memberHandle(ctx, t.principal)` is null.
- Confidence: high.

**AUD-T4-02: a doc-image upload URL outlives its minter's removal from the org**
- Where: `src/tools/doc-images.ts:74-107`.
- Invariant: 4 in spirit.
- Severity: low. The same shape as AUD-T3-04 on the doc-image consumer.
- Test: `AUD-T4-02: a doc-image upload URL does not outlive its minter's removal from the org`
  (`test/audit-1203.artifacts.test.ts`).
- Fix: the same membership line as AUD-T3-04, in `consumeDocImageToken`.
- Confidence: high.

**AUD-T4-03: a `file` artifact keeps a script or XML content type its uploader chose**
- Where: `src/tools/artifacts.ts:143-147,168`.
- Invariant: none; it breaks `docs/artifact-contract.md:16-17`.
- Severity: low. The denylist misses `text/x-javascript`, `text/jscript` and `+xml` types. A `file` is always an
  attachment with nosniff, so it is not exploitable alone.
- Test: `AUD-T4-03: a file artifact that claims a script or XML type is stored as application/octet-stream`
  (`test/audit-1203.artifacts.test.ts`).
- Fix: an allowlist for `file`, with everything else `application/octet-stream`.
- Confidence: high for what is stored and served.

**AUD-T4-04: a refused upload can leave its bytes in R2**
- Where: `src/tools/artifacts.ts:1037-1047`, `src/tools/doc-images.ts:90-100`.
- Invariant: 13 in spirit.
- Severity: low. When the declared bytes are right and more follow in a later chunk, the route answers 400 but the
  object is stored with no row and no plan count. Bounded by the size cap per link.
- Test: `AUD-T4-04: an upload the route refuses (400, the body ran past its declared size) leaves nothing in R2`
  (`test/audit-1203.artifacts.test.ts`).
- Fix: in both catch blocks, run the "free it if nothing else holds it" sweep before releasing the token.
- Confidence: high in workerd with the local R2.

**AUD-T5-03: a person continuing a shared Ask thread gets the owner's link notes in their model turn**
- Where: `src/ai/ask/history.ts:92`, `src/ai/ask/routes.ts:577`.
- Invariant: none; it breaks `ask.md`'s link rule.
- Severity: low. Notes written to the owner's side of an agent link reach a collaborator the owner chose to share
  the thread with.
- Test: `AUD-T5-03: a person continuing a shared thread does not get the owner's link notes in their turn`
  (`test/audit-1203.ai.test.ts`).
- Fix: in `buildHistory`, add a question's `linkNotes` only when `r.asked_by` is the person asking now.
- Confidence: high.

**AUD-T5-04: questions sent at the same moment pass the `ai_chat` allowance**
- Where: `src/ai/ask/routes.ts:362` (read), `:482` (checked), `:573` (counted).
- Invariant: 13.
- Severity: low. The same shape as AUD-T1-04, but the overshoot is one burst a month and the bill is model calls.
  There is no per-person rate limit on `POST /ask`.
- Test: `AUD-T5-04: questions sent at the same moment cannot pass the org's ai_chat allowance`
  (`test/audit-1203.ai.test.ts`).
- Fix: make the count a conditional write, or add a per-person rate limit like `ai_filter`'s.
- Confidence: high.

**AUD-T5-05: the digest prompt's data marker is static, and text from GitHub can close it**
- Where: `src/ai/digests.ts:275,283`. The same class, read but not tested: summaries send PR and issue bodies with
  no fence (`src/tools/summarize.ts:118`), the brief and week markers, doc-drift's label, Ask's compaction transcript.
- Invariant: none.
- Severity: low. It makes an injection easier to write; what the output may do is bounded by AUD-T5-02.
- Test: `AUD-T5-05: text from GitHub cannot close the digest prompt's data marker` (`test/audit-1203.ai.test.ts`).
- Fix: one shared `fence(nonce, label, body)` for every prompt, as Ask's has, with a random nonce per call.
- Confidence: high on the string; the effect on a model is not shown.

**AUD-T6-01: the health ping follows redirects past the save-time URL check**
- Where: `src/repo/poll.ts:81-86` (callers `src/repo/cron.ts:163,392`); the guard it bypasses is
  `src/integrations/settings.ts:157-162`.
- Invariant: none; it breaks the settings route's own rule.
- Severity: low. Admin-only to set up, blind (up or down, and latency), and no credential travels.
- Test: `AUD-T6-01: the health ping never reaches an address the environment settings refuse, a redirect included`
  (`test/audit-1203.webhooks-hosting.test.ts`).
- Fix: ping with `redirect: "manual"` and run `checkFetchUrl` on each hop, as `fetchArtifactUrl` does.
- Confidence: high that the code does this; low that it reaches anything useful from production.

**AUD-T6-02: three mail paths return a provider's refusal without scrubbing the platform's Resend key**
- Where: `src/notifications/run.ts:109,124` (no scrub, no cut), `invite.ts:120`, `grant.ts:113` (cut, no scrub);
  the text is built at `resend.ts:87`.
- Invariant: 12 (scrub before any cut).
- Severity: low. Latent unless Resend ever quotes the key back. Today any org admin does read the platform
  account's raw refusal text through test-send, the outbox and the invite row.
- Test: `AUD-T6-02: a mail provider's refusal reaches an org admin with the platform's provider key scrubbed out`
  (`test/audit-1203.webhooks-hosting.test.ts`).
- Fix: scrub inside `resendDelivery` where the Error is built, and cut the outbox `error` as the invite's is.
- Confidence: high that the paths do not scrub; low that the provider ever sends the key back.

## Looked scary, not reachable

Each has its file and line in the phase file.

- **The sandbox runner trusts `{ org, actor }` with no auth of its own.** Its `wrangler.toml` has
  `workers_dev = false`, `preview_urls = false` and no routes, and in Trov both values come only from `ctx`.
- **Profile fields into shell.** Every field goes through `shq`; the port is forced to a number.
- **Repo-following mode.** Naming a repo cannot land a call in an org the person is not a member of; a repo in two
  of their orgs answers `ambiguous_org`.
- **OAuth redirect matching, PKCE, code reuse, refresh rotation.** Exact match (loopback any port only), S256
  required, single-use bound codes, rotation with reuse revocation.
- **Stored HTML on Trov's own origin.** `sandbox allow-scripts` is in the CSP itself, on every user-bytes response
  including error paths, HEAD and Range, so a top-level navigation runs at an opaque origin.
- **The Sync backfill sends the GitHub bearer to whatever `Link: rel="next"` names.** Only api.github.com over TLS
  can supply that header.
- **Install-callback confusion on the GitHub App.** The installation is checked against the returning user's own
  GitHub token before it is bound.
- **`LOCAL_UPSTREAM` and `STRIPE_TEST_API_BASE`.** Loopback-only by code, and ignored beside a live Stripe key.

## Maybe list

Unproven. None of these is a finding.

Sandboxes (`phase-1-sandboxes.md`):
- The bare-token scrub on the boot path is shape-only: it misses `ghs_` tokens with `_`, `-` or `.` early (the
  repo's own GitHub stub mints that shape) and old 40-hex tokens.
- `logs` and `sandbox_logs` do not validate `session`, unlike `run_background`.
- `list` and `inspect` read one page of 200 and ignore `nextCursor`; reconcile could mark live sandboxes gone.
- The clone's reflog may keep the tokened URL on disk.
- `snapshot` and a profile's `image` pass any snapshot name in Trov's Daytona account, past the `large` ceiling.
- An agent can forge `boot.tsv` / `boot.done`, producing boot events attributed to the sandbox's creator.
- A sandbox deleted on purpose whose Daytona delete later fails stays orphaned.
- Two concurrent creates can take the same name (same org only).

MCP and OAuth (`phase-2-mcp-oauth.md`):
- `/oauth/register` has no rate limit in the route.
- `hmacUnseal` compares with `===`, not in constant time (`src/auth/crypto.ts:54`).
- No `__Host-` cookie prefix, and a link-mode `oauth_tx` is not bound to the starting session.
- Sign-in auto-link and invite matching trust a stored `verified_email` that can go stale.
- Legacy GitHub identity rows with a NULL `provider_uid` bind to the first sign-in with that login.
- A replayed spent authorization code does not revoke the tokens already issued from it.
- No Origin check on cookie routes; CSRF protection is SameSite=Lax plus JSON bodies.
- The 60 s refresh reuse window lets a copied old token start a second chain.
- OAuth metadata takes its issuer from the request URL and is publicly cacheable.

Isolation (`phase-3-isolation-gaps.md`):
- `removeMember` leaves `agent_links` and `chat_thread_people`; a rejoining person gets a by-name share back.
- `org_admin_audit.target`, `org_audit.target` and `ai_dirty.scope_key` may hold a handle a rename does not rewrite.
- `persons.role` is still read by Ask's person ref (`src/ai/ask/refs.ts:310`); nothing writes it.
- The admin-set-address route may answer 409 for everyone onboarded since 0087, because the guard counts the
  Sample workspace. This narrows AUD-T3-03 and may be a functional bug.
- `get_handoff` returns any handoff of the org by number; `GET /projects` counts private projects.

Artifacts (`phase-4-artifacts.md`):
- The app shell has no CSP or X-Frame-Options, so the sanitizer is the only layer.
- Markdown outside the doc gate can hold an external `<img>`.
- The admin-only digest preview is HTML in Trov's origin with no CSP; safe only while every renderer escapes.
- One HTML artifact with a busy loop may hang the library for everyone.
- Handoff upload tokens hold the prompt text in plain form until the expiry sweep.

AI (`phase-5-ai-ingestion.md`):
- A person's own old Ask answers keep the title and status of an item they can no longer see.
- A steered PR summary card is a second route into the digest's prompt (`digests.ts:278`).
- The plan narrative suggestion is model text drawn with `renderMarkdown` (`web/src/roadmap-ai.ts:142`).
- Ask's compaction summary (model text) leads every later turn, a collaborator's included.
- The filter has the same check-then-count gap as AUD-T5-04, bounded by 60 calls per person per hour.

Webhooks and hosting (`phase-6-webhooks-hosting.md`):
- No delivery-id ledger on either GitHub webhook; the gate dedupes and no changed state was found.
- The Vercel webhook has no timestamp or ledger: a captured signed event can be replayed.
- A metrics token stored while `api_url` is empty is kept when the URL is first set (`settings.ts:216`), and when
  `api_url` changes path on the same origin.
- GitHub calls use the default redirect mode with the bearer (`src/repo/gh-http.ts:24-44`).

## Needs the range

What to confirm live, most important first. Items 1 to 5 decide a severity.

1. **AUD-T4-01 in a browser.** Stage a proposal whose body wraps its text in a `data-act="reviewAccept"` element,
   open Review as another person, click the text, and see whether it promotes. Then the same with a full-window
   overlay, and from a ticket description and an Ask answer.
2. **AUD-T1-01 and AUD-T1-02 in a real sandbox.** During a profile boot, read `ps`, `/proc/<pid>/fd/255` and
   `/proc/*/environ` from `sandbox_exec`; after it, grep `.git` and `~/.trov` for the token.
3. **`DEV_LOGIN` on the deployed Workers.** `wrangler secret list` and the dashboard variables for prod and every
   preview; whether `workers.dev` and preview URLs are on for the main Worker (its `wrangler.toml` has no
   `workers_dev = false`). The same check for `LOCAL_UPSTREAM` and `STRIPE_TEST_API_BASE`.
4. **Injection on a real model.** Whether text in a ticket comment, a GitHub issue body or a commit subject steers
   the digest or an Ask answer (AUD-T5-01, -02, -05), and what Ask's Auto mode then writes: up to five writes with
   no click, `transition_ticket` to Done included, and `orgs.ai_chat_auto` is on by default.
5. **What a deployed Worker's `fetch` with `redirect: "follow"` can reach** (AUD-T6-01), and whether workerd
   forwards `Authorization` on a cross-origin redirect.
6. **Daytona.** Any ambient credential or metadata endpoint inside a sandbox (it would break the label boundary);
   the list call's server-side label filter and maximum `limit`; the account's egress policy and quota (the real
   bound on AUD-T1-04); whether a `signed: false` preview token expires; whether auto-stop 0 never stops.
7. **The current GitHub installation-token shape against the scrub regex**, and whether the image's git redacts URL
   credentials in errors.
8. **Whether Resend ever quotes the API key or headers in an error body** (AUD-T6-02 latent or live).
9. **Digest addresses.** Where a real digest goes for a person with an admin-set address; whether any production
   person has no Sample workspace (AUD-T3-03).
10. **Browser behaviour of stored files.** Raw html / svg in a tab has an opaque origin; PDF JavaScript in the
    unsandboxed frame; a sandboxed artifact navigating itself off-site and back; `<script src>` on a
    `text/x-javascript` attachment; known mermaid and pdf.js payloads against the pinned versions.
11. **Concurrency bounds.** How many concurrent `POST /ask` and `sandbox_create` calls one Worker accepts.
12. **Providers.** Vercel's real webhook scheme (HMAC-SHA1 is marked unconfirmed in the code); GitHub's install
    return on `setup_action=update` / `request`; a Stripe replay inside the five-minute window.
13. **Edge configuration.** Whether a zone rate rule covers `/oauth/register` and `/oauth/token`; the Cloudflare
    dashboard for `trov-sandbox` (no hand-added route or domain; what Workers Logs keep); whether any
    user-controlled content is served from a sibling subdomain of trov.dev.
14. **The 72 isolation-matrix rows that are refused even for the org's own owner**, against a second org seeded
    with a connected repo, a hosting connection, an App binding, an integration and a sandbox.

## Facts with no test

The handoff asked for these as facts (phase 1, question 6): what stops a Pro org using sandboxes on the owner's bill.

Exists:
- The plan gate: Pro holds 3 at once, Enterprise has no limit, Free and Personal none (with the race in AUD-T1-04).
- A `sandbox_exec` timeout of 1 to 600 s, clamped in the runner and in the schema.
- Auto-stop after 60 idle minutes by default, and auto-delete 7 days after stopping.
- A `large` ceiling (4 CPU, 8 GiB) for resources asked for by number, and output caps of 60,000 characters.

Does not exist:
- Any rate limit on a `sandbox_*` tool: create and delete churn and exec loops are unbounded.
- A timeout on `sandbox_run_background`.
- A floor on auto-stop: any member's agent can set `auto_stop_minutes: 0`.
- Any egress setting: whatever the Daytona account's default is, applies.
- A cap on size or hours: Pro can hold 3 `large` VMs with auto-stop off, running continuously.
- A check on `snapshot`, so the size ceiling binds only callers who ask by number.
- A reaper: a sandbox with auto-stop 0 in an org that is then switched off, canceled or deleted keeps running with
  no handle left in Trov.
- Enforcement of `sandbox_members_act` outside the UI.

Also: a signed preview link is a bearer URL valid up to a day and can be re-minted without limit, so
`sandbox_public = 0` stops only a link that never expires.

## Not covered, and why

- **Anything a browser or a live service decides.** By the rules of this audit; it is the needs-the-range list.
- **The SPA beyond its renderers.** `web/` was read for Markdown, SVG, the artifact viewer and Home's answer, not
  for how it stores or sends credentials.
- **Ask, partly.** Not read line by line: the suggestion accept paths (`src/ai/accept.ts`, `roadmap-accept.ts`,
  `themes-accept.ts`, `jobs/accept.ts`), `repo-state.ts`, `brief.ts`, `week.ts`, `themes.ts`, `prefix.ts`,
  `src/ai/ask/project.ts`, `attachments.ts`, `render.ts`, and the Ask routes for attachment upload, Wrong? and
  settings. Phase 5 spent its time on Ask's turn path and the two unreviewed output paths.
- **The ingestion gate itself.** `src/consumer.ts`, `src/github-hook.ts` and `src/imports/` were checked for model
  calls (none) and for where an import lands (staged), not line by line.
- **Hosting providers other than Vercel.** `cloudflare.ts`, `fly.ts`, `netlify.ts`, `railway.ts`, `render.ts`,
  `github.ts` and `aws.ts` were read by grep for URL building, encoding and log lines.
- **Billing beyond the webhook.** Checkout creation (`src/billing/routes.ts` 100 to 240), `cancel.ts`, and the gift
  and grant flows.
- **Org and account deletion end to end.** Read, not driven.
- **Each `PLATFORM_ALLOW` entry of the static data-layer test.** The allowlist's reasons were read; each function
  was not opened.
- **The GitHub and Google sign-in clients** beyond a read of the ID-token check.
- **Timing and load behaviour** beyond the three concurrency tests (the refresh rotation race, rate limits under
  concurrency).
- **The Contact form and the public site's pages.**
- **Third-party code.** Mermaid's and pdf.js's parsers, DOMPurify beyond its defaults, everything Daytona does.

## Where everything is

- `STATE.md`: the run's log, including every decision made without asking.
- `phase-1-sandboxes.md` to `phase-6-webhooks-hosting.md`: each phase's answers to every question in the handoff,
  with the evidence, including the clean ones.
- `test/audit-1203.*.test.ts`: the tests.
