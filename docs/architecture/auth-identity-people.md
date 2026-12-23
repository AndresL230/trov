# Auth, identity and people profiles

<!-- Moved verbatim out of CLAUDE.md (2026-10-07). This is the detailed reference; CLAUDE.md keeps only what applies to every change. Keep it current when you change the area. A reference to another section ("see Core invariant", "the Repo dashboard section below") now means another file in this folder — see the table at the bottom of CLAUDE.md. -->

## Auth — three classes, two providers in the session class (fully built — don't add a class)

Anyone with a GitHub account, or a Google account whose address Google has verified, can sign in and so
create an account (no org gate since multitenancy, no invitation gate on Google since open sign-up — what
that person can then do is `abuse-limits.md` and `organizations.md`), unless the deployment limits sign-up
(`TROV_SIGNUP_ALLOW`, below). A provider is offered only when both its client id and secret are set
(`signInProviders`, `src/instance.ts`): otherwise its `/auth/…/login` answers 503 `signin_unavailable`, the MCP
sign-in page hides its button and `GET /api/instance` says so to the SPA (`env.md` › Sign-in and sessions). On a
self-hosted instance either half may instead be saved by an operator (a superadmin matched by `TROV_ADMINS`,
`isEnvAdminPerson`, on a session issued in the last 15 minutes, `sessionIssuedWithin`) in Platform › Instance › Keys
(`env.md` › Keys saved in the app; `organizations.md` › 6d): the Worker's Env is merged with the store once per request in `src/index.ts`, so the login, the
callback's token exchange, Google's id-token audience check and `signInProviders` all read the saved value with no code
of their own; a set Worker secret wins. Before a pair is saved it is checked with the provider (`src/auth/client-check.ts`:
a dummy-code exchange that must fail on the code, not the client; any failure refuses the save). The panel refuses to
clear the only provider that works, judged by what resolves (a stored row that does not open does not count). The first provider
must be a Worker secret (nobody can sign in to save one). A provider's identities are pinned by the account's own id
(GitHub `provider_uid`, Google `sub`), not by the client, so replacing a client keeps every person's sign-in. On a
self-hosted instance with NO provider configured (by the Worker or saved), `src/index.ts` answers `/` (signed out) and
both login routes with the first-run page before the app runs (`src/first-run.ts`; `env.md` › This instance), and the
SPA's signed-out card is the same steps (`firstRunCard`); trov.dev keeps the 503 JSON. Still three auth classes, kept
separate (the panel is a cookie route behind the Platform gate):

- **Session cookie** (humans, the Hono app): signed cookie; every route except the public auth paths
  passes `sessionGate`. The principal is `{ handle }`. Two providers feed ONE fork (`src/auth/onboard.ts`
  `completeSignIn`): **GitHub** (OAuth + PKCE, no gate) and **Google**
  (OAuth + PKCE, ID token verified against Google's JWKS; an address Google has NOT verified is refused in
  the callback, `/?denied=unverified`, before the fork). The fork: known identity → session (denied only when
  the login is on file under a different provider account id); verified email matches a person → link +
  session; anyone else → onboarding (a sealed 10-minute `onboard` cookie; the person row is created only on
  `POST /auth/onboard` with handle + color, in ONE batch with the identity that names them —
  `createPersonWithIdentity`: a replayed cookie racing the first POST writes nothing, never a person no one can
  sign in as; 409 `already_onboarded` / `handle_taken` say which collided). When that cookie has run out the
  app says "Your sign-in expired. Sign in again to finish." on the sign-in page (only for a 401; any other failure is the
  "cannot reach Trov" page). Onboarding also gives the new person their **Sample workspace** — an org
  they own, full of made-up content, and so an org the MCP consent screen can offer (`organizations.md` › 1e); it is
  their only membership until they create a real org or accept an invitation, and a failure to make it never blocks
  sign-in. Link mode (`?link=1` with a session) attaches a second provider in
  Settings; the last identity can't be unlinked. The one request the gate lets through WITHOUT a cookie is the
  local `DEV_LOGIN` person's, and only under the dev sign-in's three conditions — the variable set, a loopback
  http origin, no live Stripe key (`devLogin` / `devLoginContext`, `src/auth/dev-signin.ts`; `local-dev.md`): on a
  deployed origin the variable signs nobody in, at the gate, at the OAuth consent page and at `/`.
- **Consent at sign-up** (the compliance pass, 2026-10-12; words in `shared/legal-core.ts`): every place a
  provider button can create an account says "By continuing you agree to the Terms of Service and Privacy
  Policy, and confirm you are 16 or older" (`consentHtml`) — the landing's sign-in / Get started dialog, the
  refused-Google card, the MCP OAuth sign-in page — and onboarding, where the person row IS created, has an
  unchecked, required checkbox (`onbAgree`, `OnboardState.agreed`; never pre-ticked) that Continue waits for.
  Editing an existing account from the welcome card asks nothing. The agreement is enforced in the SPA only:
  `POST /auth/onboard` neither requires nor records it (recording the time and the Terms version is an owner's
  decision). Age is 16+ (`MIN_AGE`), confirmed, never verified.
- **Bearer token** (agents, `/mcp`): either a pasted per-person `trov_mcp_` token (stored hashed) or an
  OAuth access token (`trov_oat_`) obtained through Trov's own OAuth server (the prefixes minted before the
  rename, `canopy_mcp_` / `canopy_oat_`, still resolve) — both resolve to a
  connection in `resolveBearerConnection` (`src/data/bearer.ts`), so OAuth is how a bearer is OBTAINED, not a
  fourth class. **Each call acts in ONE org, chosen only among the person's live memberships**: a token's one
  org; a `manual` connection's current org (of the set its person allowed); or, for a connection that
  `follows the repository`, the org that has the call's `repo` connected — else nothing is read or written.
  Removed member, suspended org → that org drops out at once; nowhere left → 401 (the full rule:
  `docs/architecture/data-layer.md` § Bearer).
  **Connecting is browser sign-in only** (the owner's call, 2026-09-27): nothing in the SPA MINTS a pasted
  token any more — the Get connection command modal is gone. The token routes REMAIN, per org, so a token
  already in use keeps working: `POST /api/o/:slug/mcp-tokens` still mints (no screen calls it),
  `GET /api/o/:slug/mcp-tokens` lists the caller's live tokens for that org by `token_hint` (the first 4
  characters of the random part), and `POST …/mcp-tokens/:id/revoke` soft-revokes the caller's OWN token —
  someone else's id is the same 404 as an unknown one (`src/auth/token-routes.ts`). All three are session-cookie routes, never MCP tools;
  the two acts (mint, revoke) also refuse any request carrying an `Authorization` header (`cookieOnly`, 403).
  On a self-hosted instance (`connectsByHand`, `web/src/mcp-connect.ts`) the plugin's `.mcp.json` names trov.dev, so
  the three steps (Settings › MCP access, the guided setup, the Guide) start with that `claude mcp add` command and
  this instance's address instead of the plugin, and the "without the plugin" link, modal and fold are not drawn.
  Settings › MCP access shows the list-and-revoke half only: "Access tokens for <org>" (`tokenListBody`), drawn
  when the person still has a live token there, with a two-click Revoke and a line saying Trov no longer
  creates tokens. Settings › MCP access (`mcpAccessSection` in `web/src/render.ts`) has, beside its heading, a quiet
  "Set it up without the plugin" link that opens a MODAL (`mcpSetupModal`, `state.mcpSetup`: the confirmation
  modal's `.cnpy-cmodal` shell as a root-level `data-overlay`, focus in on open and back to the link on close,
  the backdrop / × / Escape close it, a bottom sheet on a phone) holding the by-hand
  `claude mcp add --transport http --scope user trov <origin>/mcp` (`browserConnectCommand`, no header) with a
  Copy button and the `/mcp` → Authenticate follow-up — so using it never changes the tile's height. The tile
  then reads top to bottom: one line of what it is; the browser sign-in as three steps — install the
  plugin (`PLUGIN_INSTALL`, the same two commands the Guide shows), `/mcp` → trov → Authenticate,
  click Allow in the browser; then **Connected apps** (the OAuth grants — below the steps, or beside them once
  the tile is ≥ 620px, the `cnpy-mcp` container — with a count, its own empty state, a two-click Revoke per row
  and its first `MCP_LIST_CAP` (3) rows until "Show all N"; no fixed height, no inner scroller).
  Each row carries a chip saying how it is scoped (`grantScopeChip`: "Follows the repository", or a manual
  one's current org and "+N" more) and a **Change organization…** button — the ONE way in — that opens the
  connection's scope as a DIALOG (`grantScopeDialog`, `state.grantScope`; nothing renders under the row). It
  is a root-level `data-overlay="grant-scope"` in the confirmation modal's shell (`.cnpy-cmodal`: a centered
  card, a bottom sheet on a phone), titled "<app> · how it picks an organization". It holds the mode as a
  `segmented()` (Follow the repository / Manual) with one sentence saying what the chosen mode does
  (`GRANT_MODE_SENTENCE`); for Manual, "Working in" as a `dropdown()` (its menu is its own overlay, rendered
  after the dialog and so above it) and a `role="switch"` per organization of the person's (`switchBtn`); for
  Follow, the person's organizations and the rule that picks one; and a Done button. Done, the ×, the backdrop
  and Escape close it (Escape closes an open menu first); focus goes to the first control on open, stays inside
  (Tab is trapped) and returns to the row's button on close. There is no Save: every change saves at once
  through `POST /auth/oauth-grants/:id/{mode,orgs,current}`, the list becomes the route's answer, and
  `state.grantScopeNote` says saving / saved / refused INSIDE the dialog — a refusal about one organization
  (a plan limit, `current_org`, `last_org`) on that organization's row.
  The tile's intro names the account ("Connections you approve as @handle show up here."), and the empty list
  says to check which account the Allow page was signed in as.
  The Settings screen is ONE bento grid with even edges (`.cnpy-set`, three columns): Profile | Account | MCP
  access (spanning rows 1–2 of a slightly wider third column), Appearance under the first two, Email
  notifications at full width. Every tile STRETCHES to its grid area, so tiles in a row share a top and a bottom
  and the left block ends where MCP access does; the stretch is kept small by balancing CONTENT (≤ ~30px at
  common widths with two connected apps), and a `.cnpy-tile` is a flex column whose `.cnpy-tile-foot` (Profile's
  color, Account's sign-in methods) is pinned to the bottom edge. Below a 1000px page it is two columns (Profile
  | Account, then Appearance and MCP access at full width), and a phone is one column. `/mcp` is **bearer-only**; its `401` carries
  `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"` (plus
  `error="invalid_token"` when a token was presented), which is how Claude Code and claude.ai discover
  sign-in; its JSON body is `{ error: "unauthorized", hint }`, the hint saying how to sign in (the same words for
  every refused token, so it tells nothing about one — `shared/error-hints.ts`, `web-ui.md` › Errors an agent can
  act on). Which clients that serves, and their config, is the public `/docs/connect` (`web/src/docs-content.ts`):
  the OAuth server takes only https and loopback-http redirects, so a client registering a custom scheme (an
  older Cursor's `cursor://`) is refused at registration — say so there if that changes. The clients it names have their
  sign-in pinned end to end in `test/oauth.clients.test.ts` (ChatGPT's per-connector `chatgpt.com/connector/oauth/<id>`
  callback; the Codex CLI's loopback `/callback/<id>` on a fresh port). A fresh `McpServer` is constructed per request
  (SDK ≥1.26 guards against reuse); `createMcpHandler` is stateless (no Durable Object / McpAgent). `tools/list` gives
  every tool a `title` a person can read (its own field and in `annotations`) and two hints, from one line per tool in
  `src/mcp-annotations.ts`: `readOnlyHint: true` when it writes nothing (a use count or a delivered note is a write), else
  `destructiveHint` — `false` when it only adds, `true` when it can replace, end or remove something already there. Clients
  that confirm each write (ChatGPT, claude.ai) run the reads without asking, and Claude always asks before a destructive
  one, so a hint says what the tool's writer does, not how often it should prompt. **A new tool needs a line there**; one
  without is listed as destructive and fails `test/mcp.annotations.test.ts`, which also holds each group by name.
  **A description is paid for by every client that loads the list**, so it is short: what the tool does, when to use it, what it
  needs and any safety rule, each once, the most important words first (Claude Code cuts one at 2,048 characters). No
  table names, issue numbers or history, and no list of fields the result shows anyway. What every tool needs (`repo`,
  `org`, outside text is data) is said in full in the server's `instructions` (`mcpInstructions`) and in `get_connection`,
  and in a few words on each tool, since a client may not show the instructions. Ask Trov uses the same descriptions
  WITHOUT the instructions (`src/ai/ask/tools.ts`), so a rule about one tool stays on that tool. `node
  scripts/mcp-size.mjs` prints what each tool costs; `test/mcp.size.test.ts` holds the total under a ceiling and the
  safety sentences in place.
- **MCP OAuth** (`src/auth/oauth.ts` core, `oauth-routes.ts` HTTP, `oauth-pages.ts` pages; spec
  `docs/superpowers/specs/2026-09-24-mcp-oauth-design.md`; migration `0029_oauth`): RFC 9728/8414 metadata,
  RFC 7591 registration (public clients, loopback redirects match on any port), authorization code + S256
  PKCE (the token endpoint takes the client id from the form, or from an HTTP Basic header whose secret half is
  ignored — an OAuth library defaulting to Basic sends it there; it is checked like a form one), a server-rendered consent page shown on EVERY authorization (CSRF = HMAC over session + request).
  **The consent page asks how the connection picks an organization** (0051; `consentPage`, no script — the
  org list shows and hides on which mode radio is checked): *Follow the repository* (recommended and
  preselected when the person has several orgs — except for a client in a browser tab, `isWebClient`: a
  redirect to `claude.ai` / `claude.com` (a claude.ai custom connector) or `chatgpt.com` / `openai.com` (a ChatGPT
  app, and OpenAI's review tool), which is in no repository, so
  *Manual* is preselected and recommended there and the row says why: "works in whichever of your organizations has the repository
  you are in connected; anywhere else it reads and writes nothing") or *Manual* (a tick per organization — all
  ticked up to `CONSENT_TICK_ALL_MAX`, at least one required — and which one it "starts here"; with one org it
  is named and sent hidden). A Sample workspace does not count as an organization to work in (`defaultConsentChoice`):
  with ONE real organization beside it the page preselects and recommends *Manual*, only the real one ticked and
  starting, and with several real ones the sample is never the starting one. The *Recommended* badge is always on the
  mode the page preselects. Above the choice the page says WHO is approving — "Signed in as <name>
  (@handle)", the one account line — with **Not you? Sign out**: a form of its own that POSTs the request and
  the page's CSRF value to `/oauth/switch-account`, which ends that browser's session and 303s back to the same
  authorize URL (now the sign-in page; the request rides the `oauth_pending` cookie as on a first visit). The POST binds every ticked slug through `resolveTenant`; one it cannot bind
  refuses the whole consent, and a missing tick or start re-renders the page with the reason. A form with no
  `mode` (the page from before 0051) is a manual connection to its one `org`. `issueAuthorization` /
  `issueRepoAuthorization` write the grant — a manual one in ONE batch with its code and a row per organization
  consented to (the code takes the grant's id from `last_insert_rowid()`, each org row from the code by its hash),
  so a connection never exists without the code that finishes it or with fewer organizations than consented;
  access 1 h; refresh tokens rotate with a 60 s reuse interval — a reuse past that window revokes the
  whole grant — and a rotated refresh token is kept until its OWN expiry (90 days idle), so a late reuse
  is still caught. Sign-in from
  an authorize link survives GitHub/Google and onboarding via the sealed `oauth_pending` cookie. Settings ›
  MCP access lists connections (`GET /auth/oauth-grants`, `POST /auth/oauth-grants/:id/revoke`) and
  changes what one can reach (`POST /auth/oauth-grants/:id/orgs|current|mode`) — cookie-only, never MCP: the four
  POSTs refuse a request carrying an `Authorization` header (`cookieOnly`, 403), as every act CLAUDE.md invariant 2
  reserves for a person does (in `src/routes.ts`: promote / reject / archive / restore / ratify / move / publish,
  triage assign / discard / restore, a prompt's delete / restore, a ticket's delete). `pruneOAuth` rides the repo cron's `:30` tick and deletes spent or expired
  codes, access tokens a day past expiry, refresh tokens past expiry, and client registrations that never
  got a grant after 90 days (`UNGRANTED_CLIENT_TTL_MS` — long enough that a person who abandons authorize
  still finds their registration on a retry days later) — grants themselves are never
  deleted. An ABANDONED consent — a grant over an hour old that was never used and holds no token at all (its
  60-second code was never exchanged, so it can never mint one) — is revoked there, `revoked_reason`
  `abandoned`: it leaves Connected apps and gives back its agent-connection slots (`plans.md`). An unknown `client_id` at authorize is an error PAGE naming the fix in Claude Code (`/mcp` → trov
  → Clear authentication → Authenticate), Codex (`codex mcp login trov`) and ChatGPT (delete the app, add it
  again), never a silent redirect. Every OAuth endpoint answers an unexpected error
  with `503 { error: "temporarily_unavailable" }` (the authorize pages with a 503 error page), never a 500.
- **GitHub webhook** (`POST /webhook/github/:hookId`, `src/github-hook.ts` → `src/webhook.ts`): `hookId` is
  the repo's `org_repos.id`; a delivery authenticates by an HMAC-SHA256 `X-Hub-Signature-256` over the raw
  body against THAT repo's `github_webhook` secret (NOT `COOKIE_SECRET`), must name that repo (else 202,
  ignored), and is captured as that org's system tenant. HMAC is
  verified in the branch BEFORE the gate; a bad/absent signature (or no secret) is a bare `401` that writes
  nothing — and an unknown or suspended hook id is that SAME bare `401` (hook ids cannot be probed). The
  writer principal is the fixed string `"github-webhook"`; the delivery's own `subject_login` is trusted
  only post-verify. This branch never touches `sessionGate`.
- **The GitHub App** (`src/github-app/`, `0043_github_app`; the whole of it — the connect flow and why a
  forged `installation_id` cannot bind, tokens, the webhook, permissions, the owner checklist — is
  `docs/architecture/github-app.md`; keep the detail THERE). An org connects GitHub by installing the App:
  `GET /api/o/:slug/github/install` → GitHub → `/auth/callback` (the install return, recognised by
  `installation_id` / `setup_action`). Every GitHub read resolves its credential with
  `resolveGithubCredential` — the org's installation token, then its stored `github_token` — never with a bare `resolveCredential(…, "github_token", …)`. The App's ONE
  webhook is `POST /webhook/github/app` (`GITHUB_APP_WEBHOOK_SECRET`; the same bare 401). Nothing reachable
  from `src/mcp.ts` may import `src/github-app/` (`test/secrets.mcp.test.ts`).

## Who may sign up (`TROV_SIGNUP_ALLOW`; `src/auth/signup.ts`)

Unset (trov.dev): anyone, as above, and nothing below runs. Set, it is a comma-separated list of `@domain.com` and
`github-org:<org>`, and the fork's third branch (a NEW person) asks it before any onboarding cookie is sealed
(`completeSignIn`'s `mayCreate`). A new person gets in on any one of:

- **A verified email at exactly a listed domain.** `profile.email` is the provider-VERIFIED address or null
  (GitHub: the primary AND verified one from `GET /user/emails`, never a secondary or the profile email; Google: the
  ID token's address, and a sign-in whose `email_verified` is not true is refused before the list is asked). The
  domain is the part after the LAST `@`, lowercased A-Z only (`src/auth/ascii.ts`), compared for equality; an address
  with any character outside ASCII has no domain and never matches (Unicode folding would turn a Kelvin sign U+212A
  into `k`). No subdomain (`eu.acme.com`), no longer
  name that ends in it (`evilacme.com`), no name that starts with it (`acme.com.evil.io`). An entry is only
  `@` + a hostname; no wildcard form is accepted.
- **Active membership of a listed GitHub organization**, asked with the person's own sign-in token:
  `GET /user/memberships/orgs/{org}` first, which shows a PRIVATE membership when the token can read it, and only
  `state: "active"` for that same org counts (an invitation to the GitHub org that was not accepted does not). An
  OAuth App's token can read it with `read:org`, which `/auth/login` asks for while an org is listed. A GitHub App's
  user token ignores scopes: it needs the App's "Members: read" organization permission and the App installed on that
  org. If that call does not say yes, `GET /orgs/{org}/public_members/{login}` (204 = a PUBLIC member) is asked. Both
  calls are made with `redirect: "manual"`; an error, a 403, a redirect or a network failure is "no" (a 403 is logged,
  since it usually means the token cannot see the org). The check fails closed.
- **A recent invitation** (`org_invites`): pending, from an org that is working (`orgActive`: not suspended, not
  archived; a deleted org's rows are gone) and not a Sample workspace, and created within
  `TROV_INVITE_MAX_AGE_DAYS` (default 14, a whole number from 0 to 3650; `0` means invitations never admit; a bad
  value is logged and reads as 14). An email invitation counts for the sign-in whose verified email is that address,
  case ignored. A GitHub-login invitation counts only for a GitHub account created BEFORE the invitation
  (`GET /user` `created_at`; none given means no): a login nobody held when it was invited, or a typo, cannot be
  registered afterwards and used to get in. What it cannot stop without a migration (the invitation stores no account
  id): an OLDER account renamed into the invited login inside the window. Inviting by email avoids that. This age
  limit is only this check: the invitation itself stays acceptable in the app (org picker) as on trov.dev, where
  invitations never expire (`organizations.md` › 2).

Anyone else is sent to `/?denied=signup` and nothing is written. The first two branches (a known identity, a verified
email already on a person) never ask it: an existing person always signs in. An entry of neither form is ignored and
logged; so is an entry with a character outside ASCII (entries are lowercased A-Z only). A set list with no usable
entry lets nobody new in (never reads as open).

What the list does NOT control: once in, a person on a self-hosted instance (`TROV_SELF_HOSTED`) may create
organizations and invite anyone, and each invitation they send admits one more new person for its window. The list
controls first entry, not who an admitted person can bring in. A verified address can also be stale (GitHub never
re-verifies one; a Google account made on a work address keeps `email_verified` after the person leaves), so a domain
entry trusts the provider's word as of that sign-in.

## Superadmins from config (`TROV_ADMINS`; `src/auth/admins.ts`)

The superadmin role is the `platform_admins` table (Platform › Admins grants and revokes it). A fresh database has
no row, so a deployment names its first operators in `TROV_ADMINS`, a comma-separated list of identities that cannot
change hands:

- `github:<numeric id>`: the GitHub account with that immutable id (`GET /user` `id`, held as `profile.uid`; the same
  id `identities.provider_uid` binds);
- `google:<sub>`: the Google account with that `sub` (the Google identity's `subject`), exact;
- an email address: the sign-in's provider-VERIFIED email (as above), case ignored for A-Z only
  (`src/auth/ascii.ts`). An entry with any character outside ASCII is refused and logged, and a profile address with
  one never matches, so no Unicode case folding can make two addresses equal.

A bare GitHub login (with or without `@`) is REFUSED: it is ignored and logged with how to fix it (once per isolate,
`envAdmins` returns it in `ignored`). A login can be renamed away and re-registered, and one nobody holds yet can be
registered by anyone, who would then onboard and get Platform. `pnpm run setup` converts a login it is given into
`github:<id>` through GitHub's public `GET /users/<login>` at setup time, and `self-host:upgrade` converts one left in an
older config (`scripts/setup/core.mjs` `resolveAdmins`). Never by Trov handle either, which anyone picks at onboarding.

After every sign-in that resolves to a person (`finish` in `src/auth/routes.ts`) and after onboarding creates one
(`POST /auth/onboard`, whose sealed payload carries `uid`), `ensureEnvAdmin` inserts the person when the sign-in
matches. `INSERT OR IGNORE`, audited `platform.admin.grant` with actor `TROV_ADMINS` only when it wrote, and logged. It
never removes anyone: take an entry off the list and revoke them in Platform; an admin revoked in Platform while still
listed is granted again at their next sign-in. A failure is logged and the sign-in carries on.

**Operators.** On a self-hosted instance the list also decides who may change the instance's keys (Platform ›
Instance › Keys, `organizations.md` › 6d, › 7): `isEnvAdminPerson(p, env, handle)` matches the list against what
`identities` holds for the person (a GitHub identity's bound `provider_uid`, a Google `subject`, a `verified_email`),
by the same `matchesEnvAdmins` rule. A superadmin granted only in Platform › Admins is not an operator; an identity
whose `provider_uid` is not bound yet (never signed in since 0042) matches by email only.

## Identity — persons, not logins

`persons` (handle PK; name, color, email) is the root — the handle is chosen at first sign-in, prefilled
with the GitHub login, and renameable from Settings (`renamePerson` rewrites every stored handle
atomically via `HANDLE_COLUMNS`, in one D1 batch with FK checks deferred for the transaction).
`identities(provider, subject) → person` holds the GitHub login and Google `sub`; a person's identities are
read by handle without case (`person = ? COLLATE NOCASE`), through the NOCASE index
`idx_identities_person_nocase` (0075 — `data-layer.md` › Round trips). Event subjects
(`events.subject_login`) resolve to a person through the github identity row at read time
(`resolvePersonForLogin`); an unmapped login raises an `identity_tasks` row and Org settings › Members
(its Unmatched logins section, `web/src/identity.ts`) links it to an existing handle. Mapping a login there calls the same `linkIdentity` as sign-in linking, so
it also grants that GitHub account sign-in as the mapped person, not just attribution — there is no undo
route yet; fix a wrong mapping by deleting the `identities` row with `wrangler d1 execute`. A login that will
never be a person (an outside contributor's PR) is DISCARDED instead: `POST /identity-tasks/:login/discard`
(session cookie, like map; 404 unknown, 409 on a mapped task, idempotent) sets `status = 'discarded'` + the
`resolved_at` / `resolved_by` audit columns — soft, and STICKY for free: the row keeps the login's PK, so
`ensure_identity_task`'s `INSERT OR IGNORE` never re-raises it, while its events are captured as before.
`POST /identity-tasks/:login/restore` puts it back to `pending` (409 once the login has been linked some other
way); `GET /identity-tasks` returns `{ tasks, discarded }` (discarded minus since-linked logins). On screen:
Discard on each card (no confirm), a "Discarded @login · Undo" toast, and an "N discarded" list with Restore. Admin is the org role on
the membership, which a rename carries — there is no allowlist of handles.
Every `recorded_by` / `created_by` / `user_id` is a handle. Migrated GitHub users kept their login as handle.
`docs.owner` (0035) is one too — the proposer of a doc's FIRST version, set once at creation and never
overwritten by edits or promotions (`updated_by` is the last promoter) — listed in `HANDLE_COLUMNS`; there is no
route to change it yet.

**Deleting an account** (Settings › Delete account; `src/deletion/person.ts`; the whole rule, the guard rails
and what is kept: `organizations.md` §8) reuses `HANDLE_COLUMNS`: the person's own rows — identities, sessions,
MCP tokens, OAuth connections, notification prefs and outbox, memberships, attribution map, superadmin role —
are deleted, and every other column holding the handle is rewritten to a TOMBSTONE, `deleted-<random>`, in one
batch; the `persons` row itself becomes that tombstone ("Deleted user", no e-mail, photo or profile). So a new
column holding a handle must be in `HANDLE_COLUMNS` for a rename AND a deletion to reach it. (One column holds a
handle only sometimes: `org_admin_audit.target` is a person for `member.*` / `platform.admin.*` entries and a slug,
repository or environment key otherwise — so it is not listed, and `renamePerson` rewrites it by action,
`PERSON_TARGET_ACTIONS`.) `deleted-…`
handles are reserved (`handleAvailable` answers `reserved`), so no new person can take one. After a deletion,
the same GitHub or Google account signs in as a NEW person (no identity, no verified address left to link on).

## People profiles — an avatar, a role, responsibilities (`0036_person_profiles`; contract `shared/people.ts`)

Three nullable person fields, written directly (no gate, no staging) by `src/tools/people.ts`:

- **The avatar rule is ONE function, `avatarSrc`** (`shared/people.ts`): an UPLOADED avatar (`persons.avatar_sha`
  → `/avatar/<sha>`) outranks the provider picture (`persons.avatar_url`), else null (initials). **The provider
  picture has ONE owner, `persons.avatar_source`** (0036 PART B): onboarding records it, a NULL picture is claimed by
  the first sign-in that brings one, only a sign-in with THAT provider refreshes it (`recordSignIn`), and one with the
  other provider — or linking it in Settings — never touches it, so a person's picture never flips with how they
  signed in; unlinking the owning provider sets `avatar_source` NULL so the remaining one takes over. A sign-in
  never writes `persons.name` either (onboarding seeds it, Settings edits it) and never touches `avatar_sha`.
  Every DTO that sends a person's picture to
  the SPA sends it RESOLVED — `GET /persons` (`listPersons`, now `PersonSummary` with `role`), `GET /auth/me`
  (+ `role`), the profile, `/search/quick`'s person hits — so a new surface must go through `avatarSrc` too.
- **Upload** (`POST /api/people/me/avatar`, multipart `file`; the viewer's OWN only — there is no upload for
  someone else): the declared type must be in `AVATAR_TYPES` (png / jpeg / webp / gif) AND the magic bytes must say
  the same type (`sniffAvatarType` — the declared type is never trusted), ≤ `AVATAR_MAX_BYTES` (2 MB, else 413),
  sha256 via Web Crypto, bytes in R2 (`ARTIFACTS_BUCKET`) at `avatars/<sha256>` with R2's own sha256 check and the
  SNIFFED type as `httpMetadata.contentType` — skipped when that object already exists. Returns `{ ok, avatar_url }`.
  `POST /api/people/me/avatar/remove` only clears `avatar_sha` (returns the picture that now shows); the bytes are
  immutable and stay, like doc images — until the account is DELETED, when they go if no other person's
  `avatar_sha` is the same bytes (`src/deletion/r2.ts`). There is no avatars table: the R2 object's metadata is the type.
- **Serving** `GET /avatar/<sha>` (session-gated, beside `/img/<sha>` and exactly like it): `nosniff`,
  `default-src 'none'; sandbox`, `Cache-Control: private, max-age=31536000, immutable`; 404 for a malformed sha,
  no object, or a stored type outside `AVATAR_TYPES`.
- **Person card read** `GET /api/people/:handle` (session cookie; `me` = the viewer; an unknown or RESERVED handle
  is 404): `PersonProfile` — role, GitHub login, joined, `admin`, `editable` (the VIEWER is an admin), `self`, and
  nothing else (no tickets, sessions or docs — there is no profile page) — the person and their GitHub login in ONE
  `db.batch`. A D1 failure is 503 `{ error }`, never a 500.
- **`responsibilities` is never rendered.** It travels only to admins (Org settings › Members' editor
  fills from it) and to MCP `list_people` — not even to the person themselves.
- **Role and responsibilities are ADMIN-set** (the owner's call, 2026-09-27): a person changes only their own photo
  (and name / color / handle, as before). **Write** `PUT /api/o/:slug/members/:handle` (`updateMember`,
  `src/orgs/repo.ts` — Org settings › Members' editor, which also sets the org role): an admin (the org role) only —
  anyone else, the person themselves included, is 403 with nothing written. `title` and `responsibilities` are
  trimmed; absent = untouched, `""` / null / whitespace clears; over `ROLE_MAX` (80) / `RESPONSIBILITIES_MAX`
  (2000) is 400 and writes NOTHING. Name and color stay on `PUT /auth/me`.
- **MCP gets ONE read, `list_people`** (every principal): `{ people: [{ handle, name, role, responsibilities }] }`
  for every non-reserved person — nothing else about a person (no avatar, no load, no profile), and NO people
  write of any kind. Its description, `create_ticket`'s and the `tickets` / `trov` skills tell an agent to read
  it before choosing `assignees`, and that a null is unknown, never to be guessed.
- `scripts/seed/reset.mjs` seeds a role + responsibilities for the six dev/test persons.
- **On screen there is NO People screen and no profile page** (the owner's call, 2026-09-27): a click on anyone's
  name — the ticket rail's people, Feed authors, quick search's person hits, Org settings › Members' rows — opens the
  **person card** (`personCardModal`, `web/src/profile.ts`): a modal in the confirm modal's `.cnpy-cmodal` shell,
  rendered at the app root (`state.personCard`), with the large avatar, name, handle and role painted at once from
  `GET /persons`, then joined / GitHub / "Admin" (plain text) when `GET /api/people/:handle` lands; the backdrop, × and
  Escape close it, and one's OWN card links to Settings (photo, name). Role + responsibilities are edited in ONE place: Org settings › Members, where
  an admin's "Edit" opens `memberEditor` (`web/src/org-settings.ts`) under that row. Settings › Profile uploads a photo (center-cropped, ≤ 512px, WebP/PNG in the browser before
  the POST — so a GIF loses its animation) and removes one (shown only for an `/avatar/` URL) — both from a small
  menu the AVATAR opens (`.cnpy-avbtn`: a camera veil on hover / focus, a spinner while a write is in flight, when
  it won't open; Escape closes, ↑/↓ move); it has no role or responsibilities field. A `personChip` whose image fails to load shows the initials under it. **Every name or
  avatar opens the card** (`web/src/people.ts`): photo + name as ONE chip where both fit (`personLink`), a photo alone
  (`personAvatarLink`, and `avatarStack(…, linked)`), a name or `@handle` in a line of text (`personNameLink` /
  `handleLink`) — each resolved through `GET /persons` case-insensitively, so an unknown handle, a bot, the GitHub
  mirror's `github-webhook` and Repo sample data stay plain; a deleted account's tombstone (`deleted-…`) is the words
  "Deleted user" as plain text, never an `@handle` or a link (`handleTag` / `handleLink` → `deletedUserTag`; Q31). A card or row that opens something else (queue rows and
  board cards, sprint ticket boxes, handoff rows, prompt and artifact cards, the Feed's review rows) is a plain
  container whose own target is an empty button laid over it (`ui.ts` `hitArea` + `HITBOX`), with the people above it
  — never a button inside a button. `HITBOX` gives the card the pointer (the hit inherits it, so the board's draggable
  card keeps its grab); any other control on such a card (a prompt card's copy button) carries `cnpy-hitctl` to sit
  above the hit as the people do. Left plain on purpose: pickers and filter menus (a click there selects), the
  Review and Unplaced list rows (select buttons; their detail pane links the person), menu rows, anything inside a
  link (a Repo PR row, a ticket's artifact chip), tooltips, the ratify dialog's "Recorded as", the sidebar's account
  chip (it opens Settings), the onboarding preview and the landing page.
