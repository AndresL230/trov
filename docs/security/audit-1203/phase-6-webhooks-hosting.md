# Audit 1203, phase 6: webhooks, hosting providers, billing, notifications, secrets at rest

Code only. No request left the machine, no real key was used or looked for, nothing under `src/`, `shared/`,
`workers/`, `web/`, `migrations/`, `scripts/` or any existing test was changed. Every network client in the tests is a
stub at the `Response` level (an injected `fetchImpl`, or `vi.stubGlobal("fetch")` for a route that takes none, as
`test/org-invite-mail.test.ts` does); the one "secret" is a fake value in a per-test env object; hosts are under
`.example`; the blocked address is a literal that is only compared, never connected to.

- Tests: `test/audit-1203.webhooks-hosting.test.ts` (5 tests: 2 `it.fails`, one per open finding, and 3 passing pins).
- Run: `pnpm exec vitest run test/audit-1203.webhooks-hosting.test.ts` → `Tests  3 passed | 2 expected fail (5)`.
- Type check: `pnpm exec tsc -p tsconfig.worker.json --noEmit` prints nothing and exits 0 with the new file in the
  project (`tsconfig.worker.json` includes `test`, and the file is not on its exclude list).
- Each `it.fails` was also run once as a plain `it` (a throwaway copy, deleted) to read the failure: both fail on the
  security assertion itself. The messages are quoted under each finding.

Two findings, both low. Nothing critical, high or medium. This area is the most heavily pinned one in the repo
(about forty existing test files), and the pins hold: every inbound signed endpoint verifies over the raw body, in
constant time, before its first write; every stored credential is sealed before the INSERT and never leaves in a
DTO; every provider call goes through a fixed-host fetch that follows no redirect. The two findings are the two
places that do not follow a rule the rest of the area follows: the health ping follows redirects without the
check the settings route applies, and three of the five mail paths store and return a provider's refusal without
the scrub the other two apply.

## 1. Table: inbound endpoints that no session cookie authenticates

"No secret" means an attacker who holds no signing secret, no sealed cookie and no session.

| # | Endpoint (dispatch) | What authenticates it | Verified before any write or outbound call? | Replay | What an attacker with no secret can cause |
|---|---|---|---|---|---|
| 1 | `POST /webhook/github/<hookId>` (`src/index.ts:73-74`) | HMAC-SHA256 over the raw body, keyed with THAT repo's stored `github_webhook` secret, compared by `crypto.subtle.verify` (`src/webhook.ts:38-62`). The hook id is 160 random bits (`src/integrations/settings.ts:73-74`), shown only to admins (`:60-64`). | Yes. Order in `src/github-hook.ts:65-75`: platform read of the hook row, decrypt the secret, verify, then the first write (`markSecretUsed`, `:72`). | No delivery-id ledger and GitHub's scheme carries no timestamp. A replayed body is deduped by the gate's semantic key (pinned: `test/webhook.test.ts:72`, `:292`, `:400`). | The same bare 401 for unknown hook, suspended org, no secret, bad signature (pinned: `test/webhook.multi-org.test.ts:152`). One platform read and one decrypt per request. No rows. |
| 2 | `POST /webhook/github/app` (`src/index.ts:72`) | HMAC-SHA256 over the raw body, keyed with the Worker secret `GITHUB_APP_WEBHOOK_SECRET`, same verifier (`src/github-app/webhook.ts:57-58`). | Yes: nothing is read from D1 before the verify. | Same as row 1 for repository events. `installation` events are idempotent; suspend / unsuspend are ordered by the event's own time (pinned: `test/github-app.webhook.test.ts:302`, `:310`). | Bare 401. Nothing read, nothing written. |
| 3 | `POST /webhook/stripe` (`src/index.ts:66`) | `Stripe-Signature`: HMAC-SHA256 over `<t>.<raw body>` with `STRIPE_WEBHOOK_SECRET`, `crypto.subtle.verify`, timestamp within 300 s (`src/billing/signature.ts:11`, `:38-42`). | Yes (`src/billing/webhook.ts:43`). | Two layers: the 5-minute tolerance, then the event-id ledger `billing_events` (`claimEvent` → `{ ok, replay: true }`, `src/billing/webhook.ts:53`). An event from the other Stripe mode is acknowledged and ignored (`:50`). | Bare 401, nothing written or fetched (pinned: `test/billing.signature.test.ts:59`). |
| 4 | `POST /webhook/hosting/<provider>` (`src/index.ts:79-80`) | Provider's own scheme over the raw body with the integration's client secret. Only Vercel declares one: `x-vercel-signature`, hex HMAC-SHA1, 40-hex check then `crypto.subtle.verify` (`src/hosting/providers/vercel.ts:502-514`). Any other provider is 404 (`src/hosting/webhook.ts:84`). | Yes. Body capped at 256 KB (413, `:90`), then verify (`:93`), then the reads. | None: no timestamp in the scheme, no ledger. See Maybe 2. | 404 / 413 / bare 401. Nothing read from D1, nothing written (pinned: `test/hosting.webhook.events.test.ts:132`). |
| 5 | `GET /hosting/:provider/callback` (public path, `src/auth/principal.ts:36`, `:41`) | Three things together: the sealed `trov_hx` cookie (key `hosting-connect:<COOKIE_SECRET>`, Path `/hosting/`, 10 min) whose random `state` must equal the query's (constant-time `sameText`, `src/hosting/connections.ts:313`, `:416`); the session cookie of the SAME person who started it; that person re-resolved as a live admin of the intent's org (`resolveTenantById`, `:428`). | Yes: all three before the code exchange (`:422` onward). The cookie is spent whatever happened (`src/hosting/routes.ts:204`). | The cookie is single-use by deletion and expiry; the provider's code is single-use at the provider. | A redirect to `/?hosting=failed` or `/`. No provider call, no write. |
| 6 | `GET /hosting/:provider/configure?configurationId=` (same public pattern) | The session cookie, read by the route itself. No state: it only reads. | Reads only (`src/hosting/routes.ts:216-233`). | Not applicable. | The SAME redirect to `/` for every case that is not "signed-in admin of the org that holds this installation" (one SQL statement, `adminOrgForInstallation`; pinned: `test/hosting.webhook.events.test.ts:186`). It does not tell a stranger whether an installation is connected. |
| 7 | `GET /auth/callback` as the GitHub App install / setup return (public path, `src/auth/principal.ts:20`; `src/github-app/connect.ts:275`) | The sealed `gh_install` cookie (key `gh-install:<COOKIE_SECRET>`, Path `/auth`, 15 min) and its `state`; then `verifyAndBind` (`:162-233`): same signed-in person, live admin of the intent's org (`:168`), the GitHub user behind the returned code is that person's own pinned identity (`:173`), `GET /user/installations` with the user's token lists the installation id (`:181`), the account is read as the App (`:205`), and the binding reaches only repositories that user can read (`all` / `selected` / `no_access`, `:228`). | Yes: `bindInstallation` (`:233`) is the first write. The user token is revoked on every exit (`:305`, `:327`). | The cookie is spent on first use. | A redirect. An `installation_id` typed into the URL binds nothing: without the cookie there is no intent, and with a victim's cookie the id must still be listed for the victim's own GitHub user. |
| 8 | `GET` / `HEAD` / `POST /u/<token>` (`src/index.ts:86`) | `hmacSeal` over the handle with `unsub:<COOKIE_SECRET>` (`src/notifications/unsubscribe.ts:14-29`). | GET and HEAD write nothing. POST verifies, then one UPDATE. | A valid token can be replayed forever; the only effect is `email_unsubscribed = 1` for the handle it names (documented: never expires, by design). | 404 page on GET, 401 on POST, no write (pinned: `test/notifications.unsubscribe.test.ts:136`). |
| 9 | `GET /billing/start`, `GET /api/billing/config` (`src/auth/principal.ts:25`) | Nothing: public by design. `/billing/start` reads the session itself. | No signature to verify. Signed out: a sealed return path and a redirect, nothing created. Signed in, hosted mode: one Stripe Checkout session for the caller, rate limited (`src/billing/routes.ts:286-293`). | Not applicable. | A redirect. A cross-site link can send a SIGNED-IN person to a Stripe checkout page for themselves; nothing is charged unless they pay. |
| 10 | `POST /api/artifacts/upload/…`, `GET` artifact download (`src/index.ts:91`, `:96`) | Single-use token / signed 5-minute URL. Phase 4 covered both (AUD-T3-04, AUD-T4-02, AUD-T4-04). | Not re-audited here. | | |
| 11 | `/mcp`, `GET` internal metrics (`src/index.ts:63`) | Bearer (the second auth class). Phase 2. | Not re-audited here. | | |

Nothing else in `src/index.ts` is dispatched before the session gate, and `PUBLIC_PATHS` (`src/auth/principal.ts:19-30`)
holds only the sign-in endpoints, the two billing paths and the Contact form.

## 2. Table: outbound fetches whose URL, host, path or headers include a supplied value

| # | Fetch | Supplied value, and who can set it | Validation / encoding | Credential sent? | Redirects | SSRF reach |
|---|---|---|---|---|---|---|
| 1 | Health ping (`src/repo/poll.ts:81-86`), every 10 minutes and on Poll now (`src/repo/cron.ts:163`, `:392`) | `frontend_url`, `api_url`, `health_path` of an environment. ADMIN only (`putEnvironment`, `src/integrations/settings.ts:207`). A member and an MCP agent can read them (`GET /environments`) and set none. | At SAVE only: `checkFetchUrl` (https, no credentials, no localhost / `.local` / `.internal`, no private / loopback / link-local literal) and no query or fragment (`:157-162`); `health_path` must start with `/`. Not re-checked at use. | None (`user-agent` only; pinned in this phase's test). | **Followed** (`redirect: "follow"`, `:83`), hops not checked. | **AUD-T6-01.** Blind: only up / down and latency are stored. |
| 2 | App metrics poller (`src/repo/poll.ts:409-413`), hourly | `api_url` (admin) + fixed `/api/internal/metrics`. | At save as row 1. At use only "is https" (`:407`). | Yes: the environment's `metrics_endpoint` bearer. | Not followed (`redirect: "manual"`, `:411`; pinned: `test/repo-poll.sapling.test.ts:59-62`). | The host the admin named, nothing else. The token is deleted in the same batch when `api_url` moves to another ORIGIN (`src/integrations/settings.ts:216-218`; pinned: `test/secrets.api.test.ts:609`). See Maybe 3 and 4. |
| 3 | Test connection for the metrics endpoint (`src/integrations/probe.ts:84-90`) | Same `api_url`. Admin presses it. | `checkFetchUrl` AT USE (`:84`; pinned: `test/secrets.api.test.ts:390`). Only fixed-text details come back, never the body. | Yes, the same bearer. | Not followed (`:88`). | As row 2, with the use-time check. |
| 4 | Every hosting provider call (`src/hosting/http.ts` `hostFetch`; `src/hosting/connections.ts:422`, `:633`) | Project / service / site / team / account ids in part settings and connection config (admin only, `src/hosting/part-writes.ts:54`), and ids that come back in provider answers. | Host is never supplied: https, exact hostname allowlist per provider (`api.vercel.com`, `api.netlify.com`, `api.cloudflare.com`, `api.render.com`, `backboard.railway.com`, Fly's two), no userinfo, port 443. Ids are checked against anchored patterns at save and every path part goes through `encodeURIComponent` (Vercel `apiUrl()`; `src/hosting/providers/cloudflare.ts:542`, `:568`, `:643`; `netlify.ts:256-265`, `:329`; `render.ts:585-618`; `fly.ts:125`, `:147`, `:327`). Cloudflare and Railway GraphQL take ids as variables, never spliced into the query text. | Yes: the org's provider token. | Never (`redirect: "manual"` inside `hostFetch`). | None beyond the provider's own API. Pinned per provider: `test/hosting.provider.*.test.ts`, `test/hosting.contract.test.ts`. |
| 5 | Hosting OAuth code exchange and revoke (`src/hosting/connections.ts:422-447`, `:511`, `:531`, `:640`) | `code` and (Vercel) `configurationId` from the callback's query. | Through `hostFetch`. `configurationId` is used only after a GET with the NEW token confirms it. Vercel's `next` is deliberately not followed (`:484-486`). | Client secret and code, to the fixed host. | Never. | None. |
| 6 | GitHub reads (`src/repo/gh-http.ts:24`, `:33`, `:44`; `src/github-app/api.ts:100`, `:165`, `:249`, `:280`, `:325`, `:363`, `:385`) | `owner/repo` (admin, pattern-checked at save), installation id (digits only, and listed for the user), client id (Worker var, encoded). | Host fixed to `api.github.com`. | Yes: installation token or stored token, from the one resolver (`src/github-app/credential.ts:135-148`). | Default mode (followed). See Maybe 5. | GitHub only. |
| 7 | Sync backfill pagination (`src/tools/backfill.ts:297-304`, `:316-323`) | The `rel="next"` URL from GitHub's `Link` header (`:152-156`). Supplied by GitHub's answer, by nobody else. | None: the URL is used as given, no host check, no page bound. | Yes: the same bearer. | Default mode. | See "Looked scary" 1. |
| 8 | Org logo import (`src/orgs/logo.ts:173-185`) | `avatar_url` from GitHub's answer. | `checkAvatarUrl`: https, hostname exactly `avatars.githubusercontent.com`, no port, no credentials (`:109`). | No token on the image fetch. | Not followed (`:176`, `:185`). | None. |
| 9 | Resend (`src/notifications/resend.ts:61-73`) | `to` (a person's notification address: their own, or one an admin typed), subject and body (digest content), an org's sender NAME. | URL is a constant. `from` is always `<safe name> <hello@trov.dev>` (`platformFrom`, `:34-37`); subject and reply-to are flattened to one line (`:40`, `:102`); everything travels as JSON, so no header can be injected. | The platform's `RESEND_API_KEY`, to the constant host. | Default mode, constant host. | None. The provider's refusal text is the subject of AUD-T6-02. |
| 10 | Stripe (`src/billing/stripe.ts:93-99`) | Customer / subscription / session ids from Trov's own rows and Stripe's answers. | Host is `cfg.apiBase`: `api.stripe.com`, or a loopback stand-in honoured only in test mode (`src/billing/config.ts:65-71`). | The Stripe key. | Never (`:99`). | None. |

What a MEMBER can set in this table: nothing. What an MCP agent can set: nothing. `/integrations`, `/repos`,
`/environments`, `/hosting` and the part routes refuse any request that carries an `Authorization` header
(`src/integrations/routes.ts:34`, `:234`; `src/hosting/routes.ts:63-66`, `:103`), every write requires admin (or
owner for a key rotation, `src/integrations/routes.ts:162`), and there is no MCP tool for any of them.

## 3. GitHub webhook (per repo)

- HMAC against the per-repo secret, over the raw body, constant time, before any write: yes, `src/github-hook.ts:65-72`
  and `src/webhook.ts:38-62`. The body is read once as text and that same string is both verified and parsed.
- Replay: there is no `X-GitHub-Delivery` ledger. This is fine in practice: GitHub's signature has no timestamp,
  so a ledger keyed on a header outside the HMAC would not stop a replay with a changed header, and the gate's
  semantic key already makes a redelivery a no-op (`captured: 0, unchanged: 1`). Listed under Maybe 1 for the one
  thing it leaves open.
- Is the hook id guessable: no. `hook_` + 20 random bytes (`src/integrations/settings.ts:73-74`, pinned
  `test/secrets.api.test.ts:459`), returned only to admins (`:60-64`). Knowing it buys nothing without the secret.
- Can a valid signature for repo A claim to be about repo B: no. The secret is looked up by the hook row, and
  the payload's `repository.full_name` must equal that row's repo (case-insensitive) or the delivery is
  acknowledged and ignored (`src/github-hook.ts:74`; pinned `test/webhook.multi-org.test.ts:171`). A's secret on B's
  hook is the bare 401 (`:107`).

## 4. GitHub App

- Installation to org binding: only `verifyAndBind` writes it (`src/github-app/connect.ts:233`). Webhook events
  never bind: an `installation` `created` event binds nothing, and repository events are routed through bindings
  that already exist (`installationOrgs`, `installationRepoOrgs`, `src/github-app/webhook.ts:72`, `:110`).
- Can org X claim someone else's installation: no, for the reasons in table 1 row 7. The step that closes the
  install-callback confusion is `listUserInstallations` with the returning user's own token (`:181`): an id
  the user cannot see at GitHub is refused, whatever the URL says. Pinned by `test/github-app.connect.test.ts`.
- `startInstall` checks `Sec-Fetch-Site` only when the header is present (`:124`). It is a GET that starts a flow
  and writes only a cookie for the caller's own intent, so a cross-site start gains nothing: the return still needs
  the same person, admin, and GitHub's own consent screen.
- Token minting goes through one resolver (`resolveGithubCredential`, `src/github-app/credential.ts:135-148`),
  which throws for a bearer context and for a member before any lookup (`:136`). A token for a repository is
  minted for that ONE repository with the eight read permissions (`repoScope`, `src/github-app/api.ts:141-147`);
  a call about the installation itself gets Metadata only (`INSTALLATION_SCOPE`, `:153`). The breadth of the eight
  permissions is AUD-T1-03 and is not re-filed.

## 5. Billing webhooks

- Signature and replay: table 1 row 3.
- Can a member trigger a plan change: no. The webhook decides WHO from Trov's own `billing_checkouts` row, never
  from the event (`src/billing/sync.ts:196-210`: the session's `ref` must equal the row's), re-reads the subscription
  from Stripe, and ignores a subscription Trov has no row for. The org billing routes are cookie-only and
  owner-only (`src/billing/routes.ts:371`, `:385`, `:429`). `GET /api/billing/status` answers 404 unless the row's
  person is the caller (`:347`).

## 6. Hosting providers

- Stored tokens are encrypted and never returned or logged. The OAuth callback writes the token through
  `secretPutStmts` in the same batch as the connection row (`src/hosting/connections.ts:574`), which seals before the
  INSERT. `describeConnection` returns `hint_last4`, ids, config and `last_error`, never a token or ciphertext.
  Every log line in `connections.ts` is either a fixed phrase, an Error's NAME, or a message scrubbed of the client
  secret, the code and the token before it is cut (`:443`, `:511`, `:531`, `:640`). Pinned by
  `test/hosting.setup.connect.test.ts:229`, `test/secrets.leak.test.ts`.
- Caller-supplied URL parts: table 2 rows 4 and 5. Nothing a caller supplies can change the host, and the token
  only goes to the provider's fixed host.
- `LOCAL_UPSTREAM` and `STRIPE_TEST_API_BASE` cannot be used in production in any way the code allows: the value
  must be `http:` on `127.0.0.1` or `localhost` (`src/platform/loopback.ts:21`), `LOCAL_UPSTREAM` is ignored beside
  a live Stripe key (`src/sync/local-upstream.ts:22-23`), and the Stripe stand-in is read only in test mode
  (`src/billing/config.ts:71`). A deployed Worker has no loopback service to reach. Pinned by
  `test/sync.credential.test.ts:289-317`. Whether the variables are absent on the deployed Worker is a range item.

## 7. Notifications

Can a member make Trov send email or a webhook to an address or URL they choose, with content they choose?

- Webhook: no. Trov sends no outbound webhook at all. `webhook_url` in the Integrations DTO is the INBOUND GitHub
  hook's address.
- Email, address: a member can set their OWN notification address to any syntactically valid address, unverified
  (`PUT /notifications/prefs`, `src/notifications/routes.ts:70-92`, 5 changes a day). That address then receives
  their digests. This is residual risk 1 in `docs/architecture/abuse-limits.md` and is not re-filed. An admin
  typing a member's address is AUD-T3-03.
- Email, content: the digest's template is fixed and escaped; the member influences only the titles of work items
  that would be in their digest anyway. The From address is never an org's (`platformFrom`,
  `src/notifications/resend.ts:34-37`); an org contributes a display name held to `senderNameProblem`.
- `/test-send` and `/preview` are admin-only and act for the caller's own address (`:111`, `:296-334`). Invites
  are admin-only and rate limited (`src/orgs/routes.ts:206-211`, 50 a day).
- Every notification mail carries the one-click unsubscribe; the token can only set that one flag (table 1 row 8).

## 8. Secrets at rest

- Every write is sealed before the INSERT or UPDATE: `setSecret`, `rotateSecret` and `secretPutStmts` all call
  `seal()` (`src/data/secrets.ts:225`, hints computed at `:342`, `:367`, `:395`). There is no other writer of
  `org_secrets`. The KEK is imported non-extractable for `wrapKey` / `unwrapKey` only (`:126-136`); a DEK is bound to
  its org and version by AAD (`:173`, `:185-190`); a secret row by `<org>:<kind>:<scope>`.
- Every read path that returns a connection or integration to the SPA returns `SecretMeta` columns only, which do
  not include ciphertext, iv or key version. `hint_last4` is the last four characters of a value of 16 or more
  (`:96`). Nothing returns a secret to MCP: `getSecret` and the GitHub resolver throw for `via: "bearer"` and for a
  member (`:463`; `src/github-app/credential.ts:125`, `:136`).
- Log lines and stored errors: all 61 `console.*` lines in scope were read. They are fixed phrases, an Error's
  name, or a message scrubbed before the cut (`lastErrorText`, `scrubbedLog`, `scrubbedMessage`, `hostFetch`'s
  `scrub`). The lines that log a raw `e.message` (`src/webhook.ts:428`, `:526`; `src/hosting/part-writes.ts:130`;
  `src/notifications/cron.ts:130`; `src/tools/backfill.ts:368`) are on D1-only paths that hold no credential.
  The exception is the mail failure text: AUD-T6-02.

## Findings

### AUD-T6-01: the health ping follows redirects, so it reaches addresses the environment settings refuse

- Where: `src/repo/poll.ts:81-86` (`redirect: "follow"` at `:83`); callers `src/repo/cron.ts:163` (every ten
  minutes) and `:392` (Poll now). The guard it bypasses: `src/integrations/settings.ts:157-162`.
- What: an environment URL is checked once, at save, with `checkFetchUrl`. The ping then follows whatever
  redirects the saved host answers with, and no hop is checked. So an org admin who saves a public https URL they
  control can make Trov's Worker GET any URL every ten minutes, including the addresses the save refuses. The code
  base already has the rule this breaks: `fetchArtifactUrl` re-checks every hop (`src/artifacts/fetch-url.ts:181-201`),
  and the metrics poller and the probe use `redirect: "manual"`.
- What it does not give: no credential travels (pinned), and nothing of the answer is stored or shown except
  up / down, latency and `HTTP <status>` (pinned). It is a blind request with a reachability and timing oracle.
- Invariant broken: none of the 16. It breaks the settings route's own stated rule ("an https URL the Worker may
  fetch", `settings.ts:155`).
- Severity: **low**. Admin-only to set up, blind, no credential, and what a deployed Worker can actually reach
  beyond the public internet is unproven (range item 1).
- Test: `AUD-T6-01: the health ping never reaches an address the environment settings refuse, a redirect included`
  in `test/audit-1203.webhooks-hosting.test.ts`.
- Observed failure (as a plain `it`): `AssertionError: addresses the ping reached that the settings route refuses:
  expected [ Array(1) ] to deeply equal []`, received `[ "https://169.254.169.254/latest/meta-data/" ]`.
- Suggested fix: ping with `redirect: "manual"` and follow at most a few hops by hand, running `checkFetchUrl` on
  each (the loop `fetchArtifactUrl` already has); run the same check on the first URL at use.
- Confidence: high that the code does this; low that it reaches anything useful from production.

### AUD-T6-02: three mail paths store and return a provider's refusal without scrubbing the platform's key

- Where: `src/notifications/run.ts:109`, `:124` (digest and test send: no scrub, no cut);
  `src/notifications/invite.ts:120` (cut to 500, no scrub); `src/notifications/grant.ts:113` (the same). The text
  comes from `src/notifications/resend.ts:87` (`resend <status>: <the provider's message>`).
- Who reads it: an org ADMIN, through `POST /notifications/test-send` (`src/notifications/routes.ts:333-334`),
  `GET /notifications/outbox` (`:213-216`, `SELECT *`), and the invite row (`src/orgs/routes.ts:202-217`, drawn at
  `web/src/org-settings.ts:503`). The grant's text is read by the platform superadmin only.
- What: the key is the PLATFORM's one Resend key, and the reader is a tenant. The other two mail paths already
  apply the rule, with the reason written down: `src/notifications/support.ts:122-123` ("Scrub BEFORE the cut: a
  provider error may quote the request, and so the key, back") and `src/notifications/welcome.ts:124`. The test
  stands in a provider that refuses and quotes the credential; the fake key is then readable in all four places.
- Present-day effect, independent of any key: every org admin reads the platform provider account's raw refusal
  text (for example "domain not verified", which `test/org-invite-mail.test.ts:105-113` pins as intended). A fix
  should keep the message and scrub it.
- Invariant broken: 12, the scrub rule (scrub before any cut, for log lines and stored errors).
- Severity: **low**. It needs the provider to quote the key in an error message, which Resend's known messages do
  not do (range item 3). If it ever did, the impact would be cross-tenant: any org admin could send mail as the
  platform.
- Test: `AUD-T6-02: a mail provider's refusal reaches an org admin with the platform's provider key scrubbed out`
  in `test/audit-1203.webhooks-hosting.test.ts`.
- Observed failure (as a plain `it`): `AssertionError: where the provider key is readable after a refused send:
  expected [ Array(4) ] to deeply equal []`, received `[ "invite", "testSend", "outbox", "stored" ]`.
- Suggested fix: scrub inside `resendDelivery` where the Error is built (one place, so no caller can forget), and
  cut the outbox `error` as the invite's is.
- Confidence: high that the paths do not scrub; low that the provider ever sends the key back.

## Looked scary, not reachable

1. **Sync backfill sends the org's GitHub bearer to whatever URL the `Link: rel="next"` header names**
   (`src/tools/backfill.ts:152-156`, `:297-304`, `:316-323`): no host check, no page bound. Not reachable: the
   header is read only from a response to `https://api.github.com/...` over TLS, so only GitHub can supply it, and
   GitHub is the party the token is for. `LOCAL_UPSTREAM` rewrites the host only on loopback and never beside a
   live key (`src/sync/local-upstream.ts:22-23`). Worth one line of hardening (require the next URL's host to be
   `api.github.com`, cap the pages), not a finding.
2. **The metrics poller and the health ping do not re-run `checkFetchUrl` at use** (`src/repo/poll.ts:407`
   checks only https). Not reachable on its own: `org_environments` has one writer that takes input
   (`putEnvironment`, checked), plus the sample org's fixed rows (`src/orgs/sample.ts:282`) and the 0042 migration.
   A row that names a refused address can only predate the check (range item 2). The redirect half is AUD-T6-01.
3. **The hosting configure URL as an oracle for "is installation X connected"**: every non-admin case is the same
   redirect, from one SQL statement (`src/hosting/routes.ts:216-233`).
4. **`installation_id` typed into the install return**: refused unless GitHub lists it for the returning user
   (`src/github-app/connect.ts:181`).
5. **A signed delivery for repo A posted to repo B's hook, or naming repo B**: 401, or acknowledged and ignored
   (`src/github-hook.ts:71`, `:74`).
6. **`STRIPE_TEST_API_BASE` re-aiming the Stripe key**: read only in test mode and only as a loopback http origin
   (`src/billing/config.ts:65-71`).
7. **A hostile `health_path` moving the ping to another host**: it is appended after the API URL and must start
   with `/`, so the host cannot change (pinned in this phase's test, seven shapes).

## Maybe (unproven)

1. Neither GitHub endpoint keeps a delivery-id ledger. Someone who captured one signed body could replay it
   forever. Captures are deduped by the gate, and the ticket mirror has an `updated_at` ordering guard, so I found
   no state a replay changes; I did not prove that for every event type.
2. The Vercel webhook has no timestamp and no ledger (`src/hosting/webhook.ts:93-113`). A captured signed
   deployment event can be replayed to make Trov run up to six provider polls per request with the org's token
   (`HOSTING_WEBHOOK_MAX_REFRESH`), with no rate limit I could find on that path. It needs a captured delivery.
3. A `metrics_endpoint` token can be stored while `api_url` is empty, and the first time `api_url` is set the
   token is kept (`src/integrations/settings.ts:216`: the delete needs a non-empty current URL). An admin who cannot
   read the write-only token could aim it at a host of their choosing in that one state. Admin against admin, and
   the state is unusual.
4. The token is kept when `api_url` changes PATH on the same origin. On an origin that serves other parties' content
   under paths, an admin could aim the bearer at a path they control. Contrived.
5. `ghJson` and the App's API calls use the default redirect mode with the bearer (`src/repo/gh-http.ts:24-44`).
   GitHub redirects renamed repositories on the same host. Whether workerd drops `Authorization` on a cross-origin
   redirect was not tested (range item 4).
6. The metrics poller puts up to 80 scrubbed characters of a non-JSON answer into the failed outcome an admin
   sees on Poll now (`src/repo/poll.ts:399`, `:418`). The admin chose the host, so this reads their own endpoint;
   it becomes a small read primitive only with a DNS answer that points a public name at a private address, which
   `src/artifacts/fetch-url.ts` documents as not closable from a Worker.
7. `hint_last4` shows an admin four characters of a 16-character webhook secret (`src/data/secrets.ts:96`). By
   design; a short secret loses a quarter of its length to it.
8. The unsubscribe token never expires and follows a handle if the handle is reused by another person
   (documented in `docs/architecture/notifications.md`).

## Needs the range

1. What a deployed Worker's `fetch` with `redirect: "follow"` can reach: a private or link-local address, another
   Cloudflare customer's origin, Trov's own zone behind the front door (`global_fetch_strictly_public`). This sets
   AUD-T6-01's real severity. Check: an environment whose URL 302s to each target, then read `health_up`.
2. Whether any production `org_environments` row predates the save-time URL check (`SELECT key, frontend_url,
   api_url FROM org_environments`, then run `checkFetchUrl` over the values).
3. Whether Resend ever quotes the API key or request headers in an error body (send with a wrong key, a
   malformed key, an unverified domain; read the JSON). Decides whether AUD-T6-02 is latent or live.
4. Whether workerd forwards `Authorization` on a cross-origin redirect (Maybe 5).
5. Vercel's real webhook scheme. The code comment marks HMAC-SHA1 with the client secret as unconfirmed; confirm
   it, the uninstall payload's shape, and whether Vercel sends a delivery id or timestamp that could back a ledger.
6. GitHub's install return on `setup_action=update` and `request`: does `state` come back, and what the flow does
   without it.
7. `wrangler secret list` and the dashboard variables: `LOCAL_UPSTREAM`, `STRIPE_TEST_API_BASE` and `DEV_LOGIN`
   absent on production and previews.
8. Stripe: a delivery replayed inside the 5-minute window while its first handling is still running
   (`claimEvent` before `finishEvent`).
9. Odd project and team ids against each real provider (encoded slashes, dots, very long values): the patterns
   and the encoding were read, not run against the real APIs.

## Not covered, and why

- The other hosting providers were read by grep for URL building, encoding and log lines, not line by line:
  `cloudflare.ts`, `fly.ts`, `netlify.ts`, `railway.ts`, `render.ts`, `github.ts`, `aws.ts`. Vercel was read in
  full. Each has its own existing test file and the shared contract test.
- `src/hosting/poll.ts` and `src/hosting/part-writes.ts` beyond their role gates and log lines.
- `src/billing/routes.ts` between lines 100 and 240 (checkout creation), `src/billing/cancel.ts`, and the gift and
  grant flows in `src/plans/`. The webhook, signature, sync and Stripe client were read in full.
- The Contact form (`/api/support/public`) and its mail to the operator: platform surface, outside this phase.
- The Host-derived origin used for return URLs when `PUBLIC_ORIGIN` is unset (`src/hosting/routes.ts:61`): phase 2's
  area, and on a deployed Worker the host is the zone's route.
- The browser side: how `last_error`, `mail_error` and the outbox are drawn was checked only for the invite row
  (`web/src/org-settings.ts:503` escapes it).
- Nothing was run against a real provider, a real key or a deployed Worker.
