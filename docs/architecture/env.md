# Env, secrets and bindings

<!-- The complete list of what `Env` (`src/env.ts`) holds and what `wrangler.toml` sets. Keep it current when you add, rename or stop reading a name: every name in `Env` has a row here. Values never appear in this file — names only. Detail for an area lives in that area's file; this one says what each name is, where it is set, and what happens without it. -->

## Env / bindings

`src/env.ts` is the type; `wrangler.trov-dev.toml` (trov.dev's config, which every owner deploy script names with
`-c`) holds the bindings, the `[vars]` and the cron triggers. Until the root `wrangler.toml` becomes the
self-host template (`docs/deploying.md` › The trov.dev config), it is a byte-for-byte copy of that file, held
equal by `test/trov-dev-config.test.ts`: change both. A **secret**
is set with `wrangler secret put <NAME>` (local: `.dev.vars`, see `.dev.vars.example`) and never appears in
the repo, a log or a response. A **var** is a plain value in `wrangler.toml` `[vars]`, and a deploy sets it
from THERE — a value changed only in the Cloudflare dashboard is put back by the next deploy. **Changing a
secret creates a new deployment at once** (`docs/deploying.md` › Secrets). A var and a secret must never share a
name: the deploy fails.

On a self-hosted instance some optional names may also be saved in the app by a superadmin (Keys
saved in the app, below); a set secret or var always wins. Per-organization credentials are NOT here. An organization's GitHub access is its App installation or its
stored token, its hosting providers' credentials (Cloudflare, Railway, Vercel, … — ONE org-wide each, on Org settings ›
Hosting) and its app-metrics tokens (one per environment, in a part's editor — Org settings › Repositories › a repo ›
Apps) are rows it enters in Org settings, envelope-encrypted under `TROV_KEK` (`data-layer.md` › Configuration and credentials,
`github-app.md`, `organizations.md`). Code reads them only through `resolveGithubCredential` /
`resolveCredential` — never a Worker secret directly.

### Bindings

| Name | What it is | Missing → |
|---|---|---|
| `DB` | D1, database `trov`. Reached only through a context, inside `src/data/` (`data-layer.md`) | nothing works |
| `ASSETS` | the static assets binding over `web/dist` (the prerendered public pages, the app shell `app.html`, the scripts and images, and the generated `_redirects` / `_headers`). It serves a file BEFORE the Worker runs, except `/`, which `run_worker_first = ["/"]` sends to the Worker first (the landing or the app shell, `web-ui.md` › The public pages, for crawlers) | no page is served |
| `ARTIFACTS_BUCKET` | R2, bucket `trov-artifacts`: binary artifact bodies at `artifacts/<sha256>`, doc images, and uploaded avatars and organization images (`avatars/<sha256>`, `org-logos/<sha256>`) — `artifacts.md` | **the bucket must exist before the first deploy that carries the binding** (`wrangler r2 bucket create trov-artifacts`), or the deploy fails |
| `SANDBOX` | Service Binding to the **trov-sandbox** Worker (`workers/sandbox/`, deployed with `pnpm run deploy:sandbox`), which holds the Daytona key and runs every sandbox op for one org (and the two account-wide ops the hourly cost sync uses; its own optional vars `DAYTONA_ANALYTICS_URL` and `DAYTONA_ORGANIZATION_ID` — `sandboxes.md` › Costs) — `sandboxes.md` | no `sandbox_*` tool is listed anywhere, and no sandbox cost is read. trov-sandbox must be deployed before Trov: a binding to a Worker that does not exist fails the deploy |

`ASSETS`' caching (which files a browser may keep, and for how long) is `_headers`: `web-ui.md` › Browser caching.

### Placement

`[placement] mode = "smart"` (`wrangler.toml`). The D1 primary of `trov` runs in **ENAM** (eastern North
America; `wrangler d1 info trov`, 2026-10-15 — read replication off). A Worker request makes several D1 round
trips in series, each one paying the distance to that region; Smart Placement lets Cloudflare run the Worker
near the database instead of near the visitor when its own measurements of the Worker's traffic say that is
faster. It decides per Worker after it has seen traffic, and can take a while to settle after a deploy. It
moves only the Worker: the static files `ASSETS` serves before the Worker runs are still answered at the
visitor's edge. Nothing in
the code depends on where the Worker runs; removing the block is a plain deploy.

### Compatibility flags

`compatibility_flags` in `wrangler.toml`, beside `compatibility_date`.

| Flag | Why | Without it |
|---|---|---|
| `nodejs_compat` | the Node.js APIs the bundled libraries expect (`src/` itself imports no `node:` module) | a library reaching for one fails |
| `global_fetch_strictly_public` | a global `fetch()` leaves through Cloudflare's front door, as a request from the public Internet does, even to a host on the Worker's own zone. Trov fetches its own host when its org's Repo dashboard pings trov.dev (`pingHealth`, `repo-dashboard.md` › Health) and, with a token set, polls its app metrics there. Fetches to other zones (GitHub, Anthropic, Stripe, Resend, every other organization's URLs) behave the same either way. Locally (`wrangler dev`, the test pool) there are no zones, and loopback stand-ins (`LOCAL_UPSTREAM`, `STRIPE_TEST_API_BASE`) are reached as before | a fetch to trov.dev skips the front door and goes to the zone's origin, and there is none behind the Worker: Trov's own health ping always fails and its Repo dashboard reads production as Down while the site is up |

### Bundle

`minify = true` with `upload_source_maps = true` (`wrangler.toml`). Wrangler's esbuild bundle of `src/` is
minified — 4.5 MB / 939 KB gzip before, 2.4 MB / 670 KB after (`wrangler deploy --dry-run`, 2026-10-16) — and its
source map is uploaded beside it, so Workers Logs and an uncaught error's stack still name the TypeScript file and
line. Wrangler's `keep_names` (default true) keeps every function's and class's `.name`; each error class sets its
own `name` anyway, and log text and `scrubbedMessage` / `scrubbedLog` work on strings, which minifying never
touches. Nothing in `src/` branches on a minified identifier.

`src/mcp.ts` is imported DYNAMICALLY, inside the `/mcp` branch of `src/index.ts`. It is still one script — esbuild
does not split it — but it wraps a dynamically imported module (and everything only it reaches: the MCP and
agents SDKs, the tool modules) in a lazy initialiser, so an isolate evaluates them on its first `/mcp` request,
never at startup. `wrangler check startup`, 15 alternating local runs: startup CPU about 24 ms (≈ 18 %) lower at
the median, for about 12 KB more gzip (the wrappers). `src/mcp-catalog.ts` imports it statically, but the Worker
never imports the catalog (it runs at build time and in the tests). Invariant 12 is unchanged — what `src/mcp.ts` itself reaches (`test/secrets.mcp.test.ts`).
The test pool loads `src/mcp.ts` in its setup file (`test/apply-migrations.ts`): there a first dynamic import costs
seconds inside whichever test sends the file's first `/mcp` call, against its 5 s timeout (`testing.md` › Projects).

Capture-time summaries call Anthropic's Messages API (`ANTHROPIC_API_KEY`, through the one model client
`src/ai/client.ts`), never at render — not a Cloudflare binding,
so there is no `[ai]` block.
Automatic tagging of existing items (Sift: which existing items fit a new tag, which are then tagged — the run `src/ai/sift.ts`,
through the client's Jev provider `src/tools/classify.ts`) use a DIFFERENT provider and key: TypeSafe AI's Jev over REST (`TYPESAFE_API_KEY`) — only
for an organization whose admin turned them on, in the background, each request counted against `jev_checks`
(`feed-and-search.md` › Tags › Tagging existing items).

### Sign-in and sessions

| Name | Kind | What it is | Missing → |
|---|---|---|---|
| `GITHUB_CLIENT_ID` | secret | the GitHub App's OAuth client id; the same App signs people in and connects repositories (`auth-identity-people.md`, `github-app.md`). A self-hosted copy may use a plain GitHub OAuth App instead | with either GitHub half missing, GitHub sign-in is not offered: `/auth/login` answers 503 `signin_unavailable` (never a redirect with an empty id), `GET /api/instance` says `signIn.github: false` and the MCP sign-in page hides the button |
| `GITHUB_CLIENT_SECRET` | secret | its client secret | as above |
| `GOOGLE_CLIENT_ID` | secret | the Google OAuth client id (the second sign-in provider) | with either Google half missing, `/auth/google/login` answers 503 `signin_unavailable` and the button is hidden, as for GitHub |
| `GOOGLE_CLIENT_SECRET` | secret | its client secret | as above |

At least one provider must be configured, or nobody can sign in. A provider counts as configured only with BOTH its
id and its secret (`signInProviders`, `src/instance.ts`).
| `COOKIE_SECRET` | secret | the HMAC key for the session cookie, the sealed onboarding / OAuth-transaction cookies, the unsubscribe token (`/u/…`), artifact download links, and the hashed client address of a signed-out support report | no session can be made or read |
| `DEV_LOGIN` | local only (`.dev.vars`) | bypasses OAuth and acts as this seeded user; where it does, `/` is the app shell, never the prerendered landing. Honoured only for a request to a loopback `http://` origin and never beside a live Stripe key (`devLogin`, `src/auth/dev-signin.ts` — the dev sign-in's own rule), so on a deployed origin it signs nobody in even if it is set. A session cookie wins over it, which is how the local dev sign-in (`/auth/dev/as`, `pnpm run dev:as`) switches person — `local-dev.md` | — never set in production |

### The GitHub App (`github-app.md`)

| Name | Kind | What it is | Missing → |
|---|---|---|---|
| `GITHUB_APP_ID` | secret | the App's numeric id (the JWT's `iss`) | with any of id / key / slug missing, Org settings offers only the pasted-token path and says the App is not configured on this deployment; nothing 500s |
| `GITHUB_APP_PRIVATE_KEY` | secret | the whole `.pem` GitHub generated; signs the App JWT; never logged | as above |
| `GITHUB_APP_SLUG` | var | the App's URL name, for the "Connect with GitHub" link (`https://github.com/apps/<slug>/installations/new`); empty = not configured | as above |
| `GITHUB_APP_WEBHOOK_SECRET` | secret | verifies deliveries to `POST /webhook/github/app` | every delivery there is the bare 401 |

### Hosting providers (`hosting-providers.md`)

Optional install / OAuth methods for Org settings › Hosting. Absent, that method reads unavailable and the
provider's pasted-token method is offered instead. Every provider CREDENTIAL is per org (Org settings), never
a Worker secret.

| Name | Kind | What it is | Missing → |
|---|---|---|---|
| `VERCEL_INTEGRATION_CLIENT_ID` | secret | the Vercel Integration's client id | with any of the three Vercel names missing, "Connect with Vercel" is unavailable; a pasted token still works |
| `VERCEL_INTEGRATION_CLIENT_SECRET` | secret | its client secret; also verifies the uninstall notices at `POST /webhook/hosting/vercel`; never logged | as above, and every delivery there is the bare 401 |
| `VERCEL_INTEGRATION_SLUG` | var | the Integration's URL name (`vercel.com/integrations/<slug>/new`); its Redirect URL is `<origin>/hosting/vercel/callback` | as above |
| `NETLIFY_OAUTH_CLIENT_ID` | secret | the Netlify OAuth app's client id (Redirect URI `<origin>/hosting/netlify/callback`) | "Connect with Netlify" is unavailable; a pasted token still works |
| `NETLIFY_OAUTH_CLIENT_SECRET` | secret | its client secret; never logged | as above |

### Mail (`notifications.md`, `support.md`, `abuse-limits.md`)

| Name | Kind | What it is | Missing → |
|---|---|---|---|
| `NOTIFICATIONS_MODE` | var | the delivery gate. `resend` (production) = mail is really sent, from the one platform address; `local` = rendered bodies go to a table and nothing is sent | absent (or empty) reads as `local`, except on a self-hosted instance with a Resend key saved in the app, where the resolver reads it as `resend` (Keys saved in the app, below) |
| `RESEND_API_KEY` | secret | the Resend API key | needed only in `resend` mode, where every send is then a configuration error — never a silent fallback to `local` |
| `PUBLIC_ORIGIN` | var | the absolute origin for links Trov hands out: mail deep links and unsubscribe, MCP tool results (artifact and handoff URLs), webhook URLs shown in Org settings. Its host is also the deployment's public host (`src/site.ts`): on any other host (a Preview) every Worker response is `noindex`, and `www.` / plain http on it are redirected there. The pages' canonical links and the sitemap use `SITE_ORIGIN` (`shared/site-pages.ts`), which a test pins to this value | a request-driven path uses the request's own origin; the digest cron, which has no request, writes relative links (on a self-hosted instance: no links, and a logged warning); the public host is `SITE_ORIGIN`'s (on a self-hosted instance: none, every host is its own). Empty or `https://REPLACE_ME` counts as absent (This instance, below) |
| `SUPPORT_NOTIFY_EMAIL` | var | where each bug report / support message is mailed — the operator's inbox; not a secret | empty or absent: the report is stored and shown in Platform › Support but NOT mailed (mail outcome `skipped`) |

`MAIL_FROM` (var, this instance's) is the address every mail is sent from (This instance, below).

### This instance (`src/instance.ts`; a self-hosted copy)

Every name here is a **var**, optional, and read only through `src/instance.ts` (the cron budget through
`src/repo/dispatch.ts`, the sign-up and admin lists through `src/auth/signup.ts` / `src/auth/admins.ts`). Absent,
each is trov.dev's own value, so the hosted service is unchanged. What the web app needs of them it reads from
`GET /api/instance` (public; `shared/instance-config.ts` `InstanceConfig`: booleans and public values, never a
secret). Its `ai` says only whether an Anthropic key is set (`aiConfigured`, `src/ai/eligibility.ts`): without one the
create dialog and the guided setup say nothing about AI.

| Name | Kind | What it is | Missing → |
|---|---|---|---|
| `TROV_SELF_HOSTED` | var | `"true"` (case and spaces ignored; nothing else) marks a self-hosted copy. Every org's plan then READS as Enterprise, active, no gift, through the one plan read `planOf` (`plans.md` › Self-hosted), so every limit gate answers as for Enterprise; the org's own overrides still apply. A person may create any number of organizations (the one-Free-org rule is off). Billing stays whatever Stripe's vars make it (off without them: 503 `billing_unavailable`). `GET /api/instance` says `selfHosted: true`, which the web uses to hide pricing, upgrade and checkout | the hosted plans: Free for a new org, the limits of `PLANS` |
| `TROV_ADMINS` | var | comma-separated `github:<numeric id>`, `google:<sub>` and/or email addresses. At each sign-in a person whose GitHub account id, Google sub, or provider-VERIFIED email is listed is made a superadmin (`platform_admins`, audited `platform.admin.grant` by `TROV_ADMINS`), never by Trov handle. A bare GitHub login is ignored and logged (it can change hands); `pnpm run setup` stores a login as `github:<id>`. Idempotent; never removes anyone (`auth-identity-people.md` › Superadmins from config) | no change: superadmins are granted only in Platform |
| `TROV_SIGNUP_ALLOW` | var | comma-separated `@domain.com` (a verified email at exactly that domain) and/or `github-org:<org>` (an ACTIVE member of that GitHub organization, checked fail-closed; sign-in then also asks GitHub for `read:org`). Limits who may create a NEW account; existing people always may, and so may anyone with a recent pending invitation from a working org to their verified email (or to their GitHub login, on an account older than the invitation). Refused: `/?denied=signup`, nothing written (`auth-identity-people.md` › Who may sign up). An entry of neither form is ignored and logged; a set var with no usable entry lets nobody new in | open sign-up, as on trov.dev |
| `TROV_INVITE_MAX_AGE_DAYS` | var | with `TROV_SIGNUP_ALLOW` set: how many days old an invitation may be and still let a NEW person past it, a whole number from 0 to 3650 (`0`: invitations never do). Read by nothing else: an invitation stays acceptable in the app whatever its age | 14 (a bad value is logged and reads as 14) |
| `MAIL_FROM` | var | the address every mail is sent from (a bare address; `Name <address>` gives its address). The display name stays the org's setting (Org settings › Notifications), checked as before. Must be an address the Resend account may send from | hello@trov.dev |
| `TROV_SHARE_INSTANCE` | var | self-hosted only, `"true"` (case and spaces ignored): once a day the instance tells trov.dev that it exists and its version (`self-host-sharing.md`) | nothing is sent |
| `TROV_SHARE_REPORTS` | var | self-hosted only, `"true"`: a bug or feedback report is also copied to trov.dev, with the operator's address (`SUPPORT_NOTIFY_EMAIL`, else `MAIL_FROM`) and nothing about who sent it (`self-host-sharing.md`) | reports stay on the instance |
| `LEGAL_ENTITY` | var | who runs the instance: the Worker's pages' foot (`© <year> <name>`) and `GET /api/instance` `legalEntity`. Any value but the hosted company's means the hosted service's Terms, Privacy and Refunds are NOT this instance's: the Worker's pages drop those links and the consent sentence, and the MCP server's instructions name no Terms (`legalPages: false`) | "TrovLabs, Inc."; with `TROV_SELF_HOSTED`, nobody (no company line, `legalPages: false`) |
| `TROV_SOURCE_REPO` | var | the repository this instance is built from (AGPL-3.0 §13). The MCP server's instructions name it as the source, and the Worker's `/source` fallback redirects to it. The build's own `/source` rule (`_redirects`) is the web build's (below) | https://github.com/AndresL230/trov |
| `TROV_CRON_SUBREQUEST_BUDGET` | var | the repo cron's outbound requests per invocation (`repo-dashboard.md` › The budget): a whole number from 10 up. Workers Free allows 50 an invocation: set 45 | 900 (Workers Paid) |

`PUBLIC_ORIGIN` (Mail, above) is also the instance's origin on every surface that names one: robots.txt and the
sitemap, error hints' links (`hintAt`, `shared/error-hints.ts`), the MCP server's `websiteUrl` and instructions.
Empty, malformed or the template's `https://REPLACE_ME` all count as unset (`configuredOrigin`). Unset on a
self-hosted instance, a request's answer names the request's own origin and never trov.dev's (`instanceOrigin`:
robots.txt, the sitemap, error hints, the MCP 401's and tools' hints), the canonical-host redirect is off and every
host counts as the public one. Links a request builds (invite and test mail, the GitHub App install, hosting and
integration callbacks) take `linkOrigin`: `PUBLIC_ORIGIN`, else the request's origin, so an empty var no longer
yields relative links. A job with no request never guesses: the digest cron on a self-hosted instance with no
`PUBLIC_ORIGIN` sends its mail without links or an unsubscribe header and logs one warning naming the var
(`notifications.md` › Digest links). Not self-hosted, every one of these answers as before.

**Behind a proxy.** On Cloudflare a request reaches the Worker only on a hostname the operator configured (a custom
domain or route, the `workers.dev` name, a preview URL), so a request's own origin cannot be an attacker's. An
instance reachable on both its custom domain and `*.workers.dev` still mints links and OAuth callbacks for whichever
host was used: with `PUBLIC_ORIGIN` unset and a `*.workers.dev` host, the Worker logs one warning per isolate and
Platform › Instance's origin row says to set it (`src/first-run.ts` `workersDevOrigin`). Off Cloudflare (workerd or
`wrangler dev` behind any other proxy) the `Host` header is the client's, so `PUBLIC_ORIGIN` is REQUIRED there.

**First run and the startup check** (`src/first-run.ts`, `shared/first-run-core.ts`; SELF_HOSTING.md › First run).
Self-hosted only. `COOKIE_SECRET` empty or unset: every request but robots.txt, the sitemap, `/source` and the
webhook POSTs answers 503 with the first-run page (HTML to a browser that accepts it, else
`{ error: "instance_not_configured", missing: ["COOKIE_SECRET"] }`), logged once per isolate by name. Without the
check, Web Crypto refuses the zero-length HMAC key and sign-in throws (a 500); that is still what a deployment that
is not self-hosted does. No sign-in provider with both halves: `/` signed out answers the page with 200, and
`/auth/login` / `/auth/google/login` with 503 (`missing: ["sign-in provider"]` as JSON). `TROV_KEK` missing alone
blocks nothing (its routes answer `secrets_unavailable`, below) and is logged once. The page and the logs name
missing secrets only, never a value and never which secrets are set beyond the providers.

**Platform › Instance** (`GET /api/platform/instance`, `src/platform/instance-status.ts`; `organizations.md`):
the superadmin's read-only view of these vars, the providers, the mail mode, the AI key, the GitHub App, the
`SANDBOX` binding, the cron budget, and `COOKIE_SECRET` / `TROV_KEK` as present or not. 404 when not self-hosted. It
reads the merged Env (below), so a key saved in the app reads as present. Its Keys section is the one place a value
can be written (below); nothing there reads one back.

### Keys saved in the app (self-hosted; `src/data/instance-keys.ts`, 0096_instance_keys)

On a self-hosted instance an OPERATOR (a superadmin matched by `TROV_ADMINS`, on a sign-in from the last 15 minutes;
`organizations.md` › 6d, › 7) may save these names in Platform › Instance › Keys instead of setting them on the
Worker: `ANTHROPIC_API_KEY`; `RESEND_API_KEY` and `MAIL_FROM`; `GITHUB_APP_ID`, `GITHUB_APP_SLUG`,
`GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`; `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`;
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (`shared/instance-keys-core.ts`). Never `COOKIE_SECRET` or `TROV_KEK`
(which encrypts them), `TYPESAFE_API_KEY`, the hosting providers' apps, Stripe's names, or Daytona's (the
trov-sandbox Worker's own).

- **Precedence, per name.** A Worker secret or var that is SET (non-empty after trimming) always wins. Otherwise the
  saved value, and only while `TROV_SELF_HOSTED` is on. Otherwise the name stays as the Worker left it. A saved Resend
  key also makes an empty `NOTIFICATIONS_MODE` read `resend`; a set one wins.
- **One resolver.** `withInstanceKeys(env)` runs once at the top of `fetch` and of `scheduled` (`src/index.ts`) and
  returns the Env everything after it reads, so each existing reader of these names (`src/ai/*` and the summary
  allowance, `src/notifications/*`, `src/github-app/*`, `src/auth/*`, `src/instance.ts`, Platform) needed no change.
  A new entry point (a Queue consumer, `email()`, a Durable Object) must call it too, or it runs without the saved
  keys. Not self-hosted (trov.dev): the same Env object comes back and no statement runs.
- **Isolate cache, 60 s.** What the store gave (the opened values and the names that would not open) is kept per
  isolate and database binding for `INSTANCE_KEYS_CACHE_MS` (60 s), keyed by the names the Worker leaves empty and the
  KEKs, so a self-hosted request costs no D1 read inside that window (an empty store is remembered too). A save,
  clear or re-encrypt drops it in the isolate that served it; OTHER isolates pick a change up within 60 s. The Keys
  routes read with `{ fresh: true }`, so the panel always shows the store as it is.
- **Degraded.** A store that cannot be read (D1 down, no table yet) gives the Worker's own values, is logged once per
  isolate and is not cached; the Env is flagged (`instanceKeysUnread`), and the first-run page is then NOT shown for
  a missing sign-in provider (sign-in goes on with whatever the Worker sets; `firstRunState`'s `keysUnread`). A row
  that does not open (a changed KEK, `TROV_KEK_PREVIOUS` removed too early) is skipped, logged once per isolate by
  name, and listed as `unreadable`.
- **Storage.** Encrypted under `TROV_KEK` (a fresh per-row data key wrapped by it; `data-layer.md` › Instance keys).
  Without a usable `TROV_KEK` the panel says so and a save answers 503 `secrets_unavailable`.
- **KEK rotation.** Set `TROV_KEK_PREVIOUS` to the old key and `TROV_KEK` to the new one: a row opens with whichever
  key its `kek_fingerprint` names. The list flags rows still under the old key (`rewrap`), and Re-encrypt (`POST
  /api/platform/instance/keys/rewrap`, `rewrapInstanceKeys`, audited `instance.key.rewrap`) seals them under the new
  one; then remove `TROV_KEK_PREVIOUS` (SELF_HOSTING.md › Rotating `TROV_KEK`). The rows are re-sealed by an explicit
  action, as an org's data key is rotated by its owner (`rotateOrgKey`), never on a read. Orgs' `org_keys` have no
  re-wrap action yet.
- **Never out.** No route returns a saved value: the panel gets each name's source (`env` | `stored` | `unreadable` |
  `none`) and a last-4 hint at most (an id, slug or address; a secret only from 16 characters; never the .pem). Logs
  name a key, never its value. The routes are `organizations.md` › 6d.

**Sandboxes on a self-hosted copy.** With `TROV_SELF_HOSTED` every org's plan includes unlimited sandboxes, so they
work exactly when the `SANDBOX` binding is configured (Bindings, above; `sandboxes.md`): deploy trov-sandbox with
its own `DAYTONA_API_KEY`, keep the `[[services]]` block, and the tools are listed. Without the binding nothing
sandbox-related is listed or read. A superadmin turns them off for one org with the override `sandboxes: 0`.

### Summaries

| Name | Kind | What it is | Missing → |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | secret | the ONE Anthropic API key that serves every organization's capture-time PR / issue summaries (Claude Haiku, `claude-haiku-5-5`; `src/ai/client.ts`), each call counted against that organization's monthly allowance (`plans.md` › AI summaries, `sync.md`); and the AI pass (`src/ai/pass.ts`, `ai.md`), which has no job yet. Without it the pass reads nothing and every org's AI eligibility is `no_key` | the excerpt fallback: an item shows its excerpt, and a later Sync fills it in |
| `TYPESAFE_API_KEY` | secret | TypeSafe AI's key for Jev (`POST https://api.typesafe.ai/v1/systemone`, `Authorization: Bearer`), the classifier behind automatic tagging of existing items (an admin adds a tag or presses Find items; Jev judges, the tag is added) — used only for an org whose admin turned them on, each request counted against that org's monthly `jev_checks` (`plans.md`) | no tag suggestions: nothing is sent, Find items and a new tag answer `no_key`, and the Tags tab says no key is set. Nothing else is affected |

### Stored credentials

| Name | Kind | What it is | Missing → |
|---|---|---|---|
| `TROV_KEK` | secret | the key-encryption key for per-organization integration secrets: 32 random bytes, base64. It wraps each organization's data key and never encrypts a credential itself (`src/data/secrets.ts`, `organizations.md`). It also wraps the data key of each instance key saved in the app (self-hosted) | absent or malformed: every secret read and write fails closed: the Integrations API answers 503 `secrets_unavailable` and nothing is ever stored in plaintext; Platform › Instance › Keys saves nothing. **Losing it loses every organization's stored credentials** (and the keys saved in the app): keep a copy outside Cloudflare |
| `TROV_KEK_PREVIOUS` | secret | set ONLY during a KEK rotation: the old key, picked by fingerprint. On a self-hosted instance, remove it only after Platform › Instance › Keys shows nothing to re-encrypt (Keys saved in the app, below) | normal state: unset |

### Billing — Stripe (`billing.md` › Configuration; `src/billing/config.ts` is the only reader)

| Name | Kind | What it is | Missing → |
|---|---|---|---|
| `STRIPE_SECRET_KEY` | secret | sent only as the bearer of a request to Stripe's API; test or live mode is whichever key is set | billing is OFF: every billing route answers 503 `billing_unavailable`, `GET /api/billing/config` says `available: false`, and nothing else in the app changes |
| `STRIPE_WEBHOOK_SECRET` | secret | the signing secret of the endpoint `POST /webhook/stripe` | billing is OFF (as above), and every delivery there is the bare 401 |
| `STRIPE_PRICE_TEAM` | var | the Stripe Price id of ONE SEAT of Pro (plan id `team`), monthly | Pro cannot be bought monthly |
| `STRIPE_PRICE_TEAM_YEARLY` | var | the optional yearly per-seat Price id | Pro is not offered yearly |
| `STRIPE_TAX` | var | `on` → a checkout asks Stripe Tax to work out the tax and takes a billing address. Turn it on only after Stripe Tax is set up in the dashboard, or Stripe refuses the checkout | anything else: no tax lines |
| `STRIPE_PUBLISHABLE_KEY` | var | Stripe's PUBLIC key (`pk_test_…` / `pk_live_…`), safe to send to the browser. Set, in the same mode as `STRIPE_SECRET_KEY` and with the real Stripe API, it turns on embedded checkout (`docs/architecture/billing.md` › Embedded checkout) | checkout goes to Stripe's hosted page, as before |
| `STRIPE_TEST_API_BASE` | local / test only | a stand-in for Stripe's API, honoured ONLY for a loopback `http://` origin and never with a live key (`src/platform/loopback.ts`) | production: unset |

### Build-time only (Workers Builds sets it; not a Worker var)

`TROV_SOURCE_REPO`, as a BUILD env too (not only the Worker var above): the web build should write `/source` to it
when set, so a fork's `/source` is its own (wired by the web build, `web/site-build.ts`). Unset: the upstream repository.

`WORKERS_CI_COMMIT_SHA` — the commit Workers Builds is building. `web/site-build.ts` reads it (`process.env`, while
`pnpm run build:web` runs) and writes `/source <github>/tree/<sha> 302` into `web/dist/_redirects`: the AGPL source
link every surface uses (`shared/legal-core.ts` `SOURCE_PATH`; `web-ui.md` › Legal pages, consent and the source).
Unset (a local build) → the rule points at the repository root. Anything that is not 7–40 hex characters is
ignored. The Worker itself never reads it.

### Local development only

`DEV_LOGIN` and `STRIPE_TEST_API_BASE` (above; the seeded local app, its scenarios and the dev sign-in are
`local-dev.md`), and `LOCAL_UPSTREAM` — a loopback http stand-in for GitHub and
Anthropic during a Sync and for Ask Trov's model stream and GitHub lookups (`src/sync/local-upstream.ts`, handed to
Ask by `src/routes.ts`; `ask.md` › GitHub); ignored unless it is `http://127.0.0.1` or
`http://localhost`, and never honoured beside a live Stripe key; blank in the test pool (`vitest.config.ts`), so a
`.dev.vars` that sets it never reaches the suite. The two stand-ins are described in `.dev.vars.example`.
`LOCAL_AI_PREVIEW` — `ready` | `empty` | `capped` | `proposed`: the AI screens' sample content (`src/ai/preview.ts`,
`ai.md`) on `/me/dashboard`, `/repo/dashboard` and `/feed`, before anything writes it. The same rule as the stand-ins:
honoured only for a request to a loopback `http://` origin (what `wrangler dev` serves on; a deployed Worker is never
reached there) and never beside a live Stripe key; any other value is ignored, and MCP never sees it. It keeps the AI
read rule (`ai.md` › The read rule): with the org's switch off or no `ANTHROPIC_API_KEY` in `.dev.vars` it shows the
off state (no field) — set any value as the key to see the samples; the preview never sends it. Blank in the
test pool (`vitest.config.ts`); a deployed Worker must not set it.

### Retired in the Phase 7 cleanup

`GITHUB_SERVICE_TOKEN`, `GITHUB_WEBHOOK_SECRET`, `CF_ANALYTICS_TOKEN`, `CF_ANALYTICS_ACCOUNT_ID` and
`SAPLING_METRICS_TOKEN` were SaplingLearn's fallback credentials from before organizations, read only until it
stored each integration on Org settings. Nothing reads them now — every credential is an org's own stored secret
(`resolveCredential` / `resolveGithubCredential`) — and the legacy `POST /webhook/github` they verified is gone.
Delete them from the Worker (`wrangler secret delete <NAME>`).

`GITHUB_REPO` and `REPO_ENVIRONMENTS` are **read by nothing in `src/`**. `0042_organizations` copied them
into SaplingLearn's `org_repos` / `org_environments` rows; an organization's repository and environments are
rows it edits in Org settings, and neither var is in `wrangler.toml` or `Env` any more. Only the SaplingLearn-era
test suites still describe a setup with them: `repoEnvironments()` (`test/helpers/org-config.ts`) parses the old
var to seed those rows. The shape it parsed is the shape of an `org_environments` row (`RepoEnvConfig`): `key`,
`label`, `note`, `branch`, `frontendUrl`, `apiUrl`, `healthPath` (the Cloudflare / Railway names it once held
are hosting parts since 0057 — `hosting-providers.md`; a stale `REPO_ENVIRONMENTS` carrying them is parsed and
the extra keys dropped). What the order of an organization's environments means, and which capture reads which
field, is `repo-dashboard.md`.

`RAILWAY_TOKEN_STAGING` / `RAILWAY_TOKEN_PRODUCTION` (SaplingLearn's old per-environment Railway PROJECT tokens)
are read by nothing any more and are no longer in `Env`: Railway is connected once, org-wide, with a workspace
token sent as a bearer, which a project token cannot be. **Owner step: `wrangler secret delete
RAILWAY_TOKEN_STAGING` and `RAILWAY_TOKEN_PRODUCTION`** once SaplingLearn's Railway connection is stored.

## Preview deployments

`[previews.*]` in `wrangler.trov-dev.toml`; `pnpm run deploy:preview` (which reads that file). A Preview is a branch's code on its own URL, with
ONLY the bindings of the `[previews]` section — the empty D1 `trov-preview` and the R2 bucket
`trov-preview-artifacts`, `NOTIFICATIONS_MODE = "local"`, no GitHub App slug, no Stripe price, no sign-in
secrets (nobody can sign in to one). `[env.preview]` exists solely so that database can be migrated by name;
nothing is deployed to it. Preview-only secrets: `wrangler preview secret put <NAME>`.

**The non-production deploy command in the Cloudflare dashboard (Workers Builds) must be `pnpm run
deploy:preview` — never the production command**: Cloudflare refuses `wrangler deploy` from a branch build,
but it does NOT refuse `wrangler d1 migrations apply trov --remote`, which applies an unreviewed branch's
migration to production. Build command for both: `pnpm run build:web`. The production deploy command is to be
`pnpm run deploy:trov-dev` (`docs/deploying.md` › The trov.dev config, step O5). **This is a dashboard setting, not
something the repo can enforce, and as of 2026-10-09 it is not set this way**: a push of any branch applies
that branch's new migrations to the PRODUCTION database (and does not deploy the Worker). `docs/deploying.md` ›
"A push of any other branch" says how to check and what to do until it is changed.

## Cron triggers

`[triggers] crons` is three expressions: `*/10 * * * *` is the repo cron — its per-tick schedule and
subrequest budget are described ONCE, under "The repo cron" in `repo-dashboard.md` — plus the two hourly
digest candidates, `0 * * * *` and `0 * * * SUN,MON` (`notifications.md`). `REPO_CRON` in `src/repo/cron.ts`
and the expression in `wrangler.trov-dev.toml` must stay identical (pinned by a test), Cloudflare cron weekdays are
1–7 or SUN–SAT (never 0), and a change to this list needs `pnpm run triggers:trov-dev` after the merge — a
Workers Builds deploy does not update the schedule (`docs/deploying.md`).
