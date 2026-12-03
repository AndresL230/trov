# Audit 1203, phase 2: MCP org resolution and OAuth

Code only. Nothing was sent to a live service, nothing under `src/`, `shared/`, `workers/`, `web/`,
`migrations/` or `scripts/` was changed. Tests: `test/audit-1203.mcp-oauth.test.ts`
(`pnpm exec vitest run test/audit-1203.mcp-oauth.test.ts`: 2 passed, 3 expected fail).

Result in one paragraph: the bearer rule and the OAuth server held up. A connection's reach is read
fresh on every request from live memberships, repository-following mode cannot land a call in an
organization its person is not in, and the OAuth server does the things it should (exact redirect
match, S256 PKCE required, single-use bound codes, rotation with reuse detection, hashes at rest).
Two findings, both low: the `DEV_LOGIN` bypass is not held to the conditions the dev sign-in route
is held to, and `cookieOnly` is missing on several of the acts invariant 2 names.

## 1. The per-call `org`

Checked on every call against what the connection may use now. Nothing about reach or role is cached.

- `/mcp` builds the connection per request: `src/index.ts:37-60` calls `resolveBearerConnection`
  (`src/data/bearer.ts:74-93`), which reads `liveTenants` again each time: a pasted token is filtered to
  its row's org (`:80`), a repository-following grant gets every live org (`:85`), a manual grant gets
  `liveTenants({kind:"grant"})` (`:89`) and its current org only if it is still in that list (`:91`).
- `liveTenants` (`src/data/context.ts:134-149`) joins `memberships` and `orgs` and excludes a suspended
  org, so a removed member, a changed role and a suspended org all take effect on the next request.
- Each tool call then goes through `resolveCall(conn, args)` (`src/mcp.ts:1053`, rule at
  `src/data/bearer.ts:139-176`): a manual connection's `org` must be in `conn.orgs` or the call is
  `org_not_allowed` (`:146-148`); a lost current org is `org_unavailable` (`:155`).
- The only module cache in `src/mcp.ts` is `sandboxOn` (`:1157-1174`, 60 s). It decides which tools are
  listed, never where a call lands.
- Removal also cleans up at rest: `removeMember` revokes the person's pasted tokens for that org,
  deletes the `oauth_grant_orgs` row, and revokes a manual grant left with no org
  (`src/orgs/repo.ts:365-376`). Because the token stays revoked and the allowed-org row is gone, being
  added back does not revive an old manual connection or pasted token.

Already pinned by `test/mcp.connection-scope.test.ts` and `test/isolation.mcp.test.ts`; not repeated.

## 2. Repository-following mode

- Landing in an org I am not a member of by naming its repo: no. The candidates are the caller's live
  memberships that also have the repo (`src/data/bearer.ts:166`, `src/data/context.ts:140`). A repo that
  only someone else's org has answers `not_connected`, byte-identical to an unknown repo
  (`src/data/bearer.ts:170`).
- Two orgs with the same repo, caller in both: `ambiguous_org`, settled by `org`, which must be one of
  the candidates (`src/data/bearer.ts:173`). Caller in only one of them: that one, silently.
- Connecting someone else's public repo to my org: possible by design when the name is typed by hand
  (it is not verified against GitHub). The effect is limited to people who are members of my org: their
  repository-following agent, working in that repo, writes into my org when no other org of theirs has
  it. This is written down as a residual in `docs/architecture/data-layer.md` (§ Bearer). See "Looked
  scary".

## 3. The three auth classes (invariant 8)

No fourth class found.

- Dispatch before the session gate (`src/index.ts`): `/mcp` bearer (`:37-60`), `/api/internal/metrics`
  (`:63`; the same bearer class through `resolveBearerTenant`, read-only, `src/internal-metrics.ts:20-35`),
  the HMAC webhooks (`:66-80`), and the signed-token exceptions: unsubscribe (`:86`), artifact upload
  (`:91`, token-shaped paths only, `src/artifacts/upload.ts:39-44`) and download (`:96`).
- `sessionGate` (`src/auth/principal.ts:80-98`) never reads a bearer. Its public paths are a fixed set
  plus the `/oauth/` and `/.well-known/oauth-` prefixes (`:40-41`). Pinned by a new passing test: nothing
  but an OAuth route answers under those prefixes, and dot segments do not carry an app route past the gate.
- The one thing that behaves like a fourth class is `DEV_LOGIN`: with it set, no credential at all is a
  session. See AUD-T2-01.

Routes that should be `cookieOnly` and are not (AUD-T2-02). `cookieOnly` is on the org, platform,
billing, AI, sandboxes, projects, spaces, tags, GitHub and hosting routes, on promote / reject / archive /
restore / ratify / move / publish (`src/routes.ts:229-232`) and on account deletion
(`src/auth/routes.ts:270`). It is absent from:

| Route | Where | Invariant 2 names it |
|---|---|---|
| `POST /auth/oauth-grants/:id/orgs`, `/current`, `/mode` | `src/auth/routes.ts:330-342` | yes ("which orgs a connection may use") |
| `POST /auth/oauth-grants/:id/revoke` | `src/auth/routes.ts:289` | no (dropping a connection) |
| `POST /api/o/:slug/needs-triage/:id/discard`, `/assign` | `src/routes.ts:747`, `:774` | yes |
| `POST /api/o/:slug/prompts/:slug/delete` | `src/routes.ts:607` | yes ("every delete but a sprint's") |
| `POST /api/o/:slug/tickets/:id/delete` | `src/routes.ts:1226` | yes |
| `POST /api/o/:slug/mcp-tokens`, `/mcp-tokens/:id/revoke` | `src/auth/token-routes.ts:16`, `:20` | no (issues a bearer credential) |
| `POST /auth/me/handle`, `/auth/identities/:provider/unlink` | `src/auth/routes.ts:229`, `:247` | no (account acts) |

MCP tools doing what invariant 2 reserves for a person: none. Every org tool is built per call for the
resolved org (`src/mcp.ts:1053-1062`). There is no promote, reject, ratify, publish, triage or
allowed-org tool. `save_prompt` always stages (`src/mcp.ts:706-717`). `switch_org` only moves a manual
connection among orgs a person already allowed (`src/mcp.ts:1096-1105`, `src/data/bearer.ts:202-225`).
The deletes an agent has are `delete_sprint` (`:566`, the invariant's own exception), `sandbox_delete`
(`:891`, a documented exception, `docs/architecture/sandboxes.md:190`) and `expire_handoff` (`:675`, a
status change). `artifact_update` clears a ratification rather than granting one (`:494-505`).
`update_plan` is role-gated (`:816`).

## 4. The OAuth server

- Registration: open and unauthenticated (RFC 7591), public clients only, 8 KB cap
  (`src/auth/oauth-routes.ts:125-146`); redirect URIs must be https, or http on loopback, with no fragment
  (`src/auth/oauth.ts:105-110`). No rate limit in the route (see "Maybe"). A client never granted is
  pruned after 90 days (`src/auth/oauth.ts:46`, `:552-553`).
- Redirect matching: exact string, with one exception: an http loopback URI matches on host, path and
  query at any port (`src/auth/oauth.ts:115-123`), which is what RFC 8252 asks for. No prefix matching.
  A bad client or redirect is an error page, never a redirect (`:191-209`).
- PKCE: required, S256 only (`src/auth/oauth.ts:203-204`), verified at exchange (`:344`).
- Code: 60 s, burned by one conditional UPDATE (`src/auth/oauth.ts:339`), compared with the client and
  the redirect URI (`:343`).
- Refresh: rotated on use (`:401`). The old token is honoured for 60 s after its first use (`:405`);
  later reuse revokes the whole grant (`:406`). Within that minute a copied old token yields a second
  live chain that nothing detects afterwards. That is the usual trade for clients that retry, and it is
  a decision, not a bug. `client_id` is optional on refresh (`:396`); clients are public, so it was never
  a secret.
- At rest: only SHA-256 hashes of codes, access and refresh tokens (`src/auth/oauth.ts:291-300`); pasted
  tokens the same.
- Revocation: `resolveOAuthAccessToken` requires `g.revoked_at IS NULL` on every request
  (`src/auth/oauth.ts:358-375`), so deleting a connection (`revokeGrant`, `:528-533`) and `/oauth/revoke`
  (`:412-421`) take effect at once. A member who leaves: section 1.
- Consent: shown on every authorization, CSRF token is an HMAC over the session id and the canonical
  query (`src/auth/oauth-routes.ts:60-63`, checked `:300-303`), each ticked org is bound through a live
  membership check (`:328`), pages are sent with `x-frame-options: DENY` and `frame-ancestors 'none'`
  (`:99`, `:207-211`).

## 5. `return-to.ts`

Not an open redirect, no token in it. The only value it will store or return is a path matching the
anchored `/billing/start?plan=…(&interval=…)?` pattern (`shared/billing.ts:38-39`), checked when set
(`src/auth/return-to.ts:27`) and again when taken (`:41`). The cookie is sealed under its own label,
HttpOnly, Secure, 10 minutes. The one caller builds the path from validated enums
(`src/billing/routes.ts:271`). The OAuth sign-in tail redirects only to `/oauth/authorize?<canonical
query>` or `/` (`src/auth/oauth-routes.ts:54`).

## 6. `dev-signin.ts`

`devSignInAllowed` (`src/auth/dev-signin.ts:28-31`) needs all three: `DEV_LOGIN` non-empty, the request
URL on `http://127.0.0.1` or `http://localhost` (`src/platform/loopback.ts:16-25`), and no live Stripe
key. Otherwise both routes are a bare 404 (`:39`, `:58`). `DEV_LOGIN` appears in no section of
`wrangler.toml`: not `[vars]` (`:49-94`), not `[previews.vars]` (`:112-120`), not `[env.preview]` (`:133`).
A deployed Worker's `request.url` carries the public hostname, so the loopback check holds unless
Cloudflare can be made to hand the Worker a loopback host (needs the range). The dev sign-in routes
themselves cannot be reached on a deployed Worker on the evidence in the repository.

What is not held to those conditions is the wider bypass the same variable turns on. AUD-T2-01.

## 7. Session cookies

- Flags: `HttpOnly; Secure; SameSite=Lax; Path=/`, 30 days (`src/auth/session.ts:9`, `:38-42`). No
  `__Host-` prefix. The id is 32 random bytes, sealed with an HMAC.
- Rotation: every sign-in makes a new session row and cookie (`src/auth/routes.ts:59-60`); no id is
  reused across a sign-in. Logout deletes the row (`:255-260`). There is no "sign out everywhere" and
  the lifetime is fixed, so a copied cookie lasts until its 30 days end or the account is deleted
  (`src/deletion/person.ts:215`).
- A removed member's session: still a valid person session (`/auth/me`, their own connections, their
  other orgs). Every org route re-reads membership per request (`resolveSessionTenant`,
  `src/data/context.ts:88-100`, and `tenantGate`), so the org they left is a 404 at once, and the
  connection routes bind an org through `resolveTenant` (`src/auth/routes.ts:325-329`).
- CSRF: no Origin check anywhere; state-changing cookie routes rely on SameSite=Lax and JSON bodies
  (see "Maybe").

## 8. Superadmin (invariant 9)

Decided by a row in `platform_admins` (`src/data/context.ts:207-210`), seeded once by migration
(`migrations/0042_organizations.sql:975`), granted and revoked only from `/api/platform/admins`. It
unlocks `/api/platform/*` and nothing else: every route there is behind `requireSuperadmin` (404 for
anyone else, `src/platform/routes.ts:32-40`) and `cookieOnly` (`:41`): org list / create / detail, assign
an org admin, suspend / unsuspend, org and person deletion, plans and grants, support reports, admins,
audit, usage. Elsewhere `isSuperadmin` only restricts or exempts: no self-serve checkout or free org
(`src/billing/routes.ts:283`, `:309`, `src/plans/free.ts:30`, `:52`) and no rate limits
(`src/platform/limits.ts:79`, `src/tools/links.ts:485`). No tenant gate and no MCP path reads it, so there
is no implicit access to org content. The explicit path is `assignOrgAdmin`
(`src/platform/repo.ts:93-131`): a superadmin can make any person, themselves included, an owner of any
org. It is audited (`member.add … by: platform`) and documented
(`docs/architecture/organizations.md:414-428`). See "Looked scary".

## Findings

### AUD-T2-01: `DEV_LOGIN` signs every anonymous request in, on any origin

- Where: `src/auth/principal.ts:87-90` (session gate), `src/auth/principal.ts:45-47`
  (`resolvePrincipalOrDev`, used by `src/github-app/connect.ts:101` and `src/hosting/routes.ts:182`),
  `src/auth/oauth-routes.ts:89` (consent), `src/site.ts:145`.
- What: each branch tests only `if (c.env.DEV_LOGIN)`. The dev sign-in route beside them refuses unless
  the origin is loopback and no live Stripe key is held; these do not. If the variable is ever present
  on a deployed Worker (a `wrangler secret put`, a dashboard variable, a `.dev.vars` copied into a
  preview), a request with no cookie is that person on every cookie route, including `/api/platform/*`
  when the handle is a superadmin, and the consent page issues a 90 day OAuth connection as them to
  anyone who asks.
- Invariant: 8 (it is a credential-less fourth way in), and through the platform routes 9.
- Severity: low. It is not reachable today: `DEV_LOGIN` is in no `wrangler.toml` section. One wrong
  variable is the whole distance, though, and the result is full access with no credential, which is
  why the dev sign-in route already carries the stricter check.
- Tests (`test/audit-1203.mcp-oauth.test.ts`):
  - `AUD-T2-01: DEV_LOGIN signs nobody in on a deployed origin (the session gate holds the same three
    conditions as the dev sign-in)`. Observed: `AssertionError: an anonymous request to a deployed
    origin: expected { me: 200, platformOrgs: 200 } to deeply equal { me: 401, platformOrgs: 401 }`.
  - `AUD-T2-01 (consent): DEV_LOGIN issues no OAuth token to an anonymous request on a deployed origin`.
    Observed: `AssertionError: the person an anonymous caller was issued a 90 day connection as:
    expected 'AndresL230' to be null`.
  Both run with `https://trov.dev` as the request URL and a live-shaped Stripe key in the env, the two
  things `devSignInAllowed` refuses on (asserted in setup).
- Suggested fix: one helper, `devLogin(env, url)`, returning the handle only when
  `devSignInAllowed(env, url)` is true, used at all four sites.
- Confidence: high for the behaviour (tested). The likelihood of the misconfiguration is the owner's
  call; `wrangler secret list` on prod and previews is on the range list.

### AUD-T2-02: `cookieOnly` is missing on several acts invariant 2 reserves for a person

- Where: the table in section 3 (`src/auth/routes.ts:289`, `:330-342`; `src/routes.ts:607`, `:747`,
  `:774`, `:1226`; `src/auth/token-routes.ts:16`, `:20`).
- What: a request carrying a session cookie and an `Authorization` header is refused with 403 on
  promote, ratify, publish, org, platform and account-deletion routes, and accepted on these. The
  comments above the connection routes say "session cookie only" (`src/auth/routes.ts:295-297`); the
  guard is not there.
- Invariant: 2, in its second layer only. There is no bypass today: `sessionGate` never accepts a
  bearer, so these routes still need a real session cookie. What is missing is the belt-and-braces
  refusal that the rest of the invariant 2 routes have, and that would matter the day a bearer is
  accepted anywhere in the Hono app.
- Severity: low. Defence in depth and consistency; no way to use it without a session cookie.
- Test: `AUD-T2-02: every invariant 2 act refuses a request that carries an Authorization header
  (cookieOnly), not only some of them`. Observed: `AssertionError: routes that answered a cookie +
  Authorization request instead of refusing it: expected [ …(9) ] to deeply equal []`, the nine being
  `oauth-grants/:id/mode` 200, `/orgs` 200, `/current` 200, `needs-triage/…/discard` 400, `/assign` 400,
  `prompts/…/delete` 404, `tickets/…/delete` 404, `mcp-tokens` 200, `oauth-grants/:id/revoke` 200. The
  setup confirms the guarded promote route answers 403 to the same headers.
- Suggested fix: add `cookieOnly` to those paths (one `use` line each in `src/routes.ts`,
  `src/auth/routes.ts` and `src/auth/token-routes.ts`).
- Confidence: high for the behaviour (tested); the severity is low by construction.

## Looked scary, not reachable

- Naming another org's repo to land in it: the candidate set is the caller's own live memberships
  (`src/data/context.ts:134-140`, `src/data/bearer.ts:166`).
- Typing someone else's repo into my org to capture their agents' writes: only people who are members
  of my org are affected, and only when no other org of theirs has that repo; otherwise it is
  `ambiguous_org`. Documented residual (`docs/architecture/data-layer.md`, § Bearer).
- A stale current org or role after removal or demotion: reach and role are read per request
  (`src/data/bearer.ts:74-93`).
- A removed member re-added later regaining an old connection: tokens stay revoked and the allowed-org
  row is gone (`src/orgs/repo.ts:367-376`). A repository-following connection does regain the org, by
  design: it follows membership.
- Open redirect through `return_to` or the OAuth sign-in tail: anchored allowlist
  (`shared/billing.ts:38-39`), fixed-host canonical redirect (`src/index.ts:127`).
- Prefix-matched redirect URIs or a redirect to an unregistered URI: exact match, error page otherwise
  (`src/auth/oauth.ts:115-123`, `:191-209`).
- A path under the public `/oauth/` prefix reaching an authenticated handler with no principal: nothing
  else is mounted there (new passing test).
- Superadmin reading org content: no tenant gate reads the role; the only way in is the audited
  self-assignment as owner (`src/platform/repo.ts:93-131`).
- Session and `oauth_tx` cookies sealed under the same raw key (`src/auth/session.ts:39`,
  `src/auth/tx.ts:33`): a transaction value always contains dots and a session id never does, so one
  cannot be replayed as the other. A purpose label would still be tidier.
- The dev sign-in routes on a deployed Worker: three independent conditions
  (`src/auth/dev-signin.ts:28-31`), already pinned by `test/seed-scenarios.test.ts`.

## Maybe (unproven, not findings)

- `/oauth/register` has no rate limit in the route and `docs/architecture/abuse-limits.md` does not list
  it. Each call writes a row of up to 8 KB; unused clients are pruned later. Whether a zone rate rule
  covers it is a range question.
- `hmacUnseal` compares with `===` (`src/auth/crypto.ts:54`), not in constant time. No practical attack
  shown.
- No `__Host-` cookie prefix, and a link-mode `oauth_tx` is not bound to the session that started it
  (`src/auth/routes.ts:43-45`, `:79`). With a cookie-setting primitive on a sibling subdomain, an
  attacker's identity might be linked to a victim's account. Needs such a subdomain to exist.
- Sign-in auto-link and invite matching trust a stored `identities.verified_email`
  (`src/auth/onboard.ts:89-95`, `src/orgs/repo.ts:167-169`), which can be stale if an address later
  changes hands at the provider.
- Legacy GitHub identity rows with a NULL `provider_uid` bind to whoever signs in first with that login
  (`src/auth/onboard.ts:55-56`, `:84`). Depends on whether such rows still exist in production.
- A spent authorization code presented again does not revoke the tokens already issued from it
  (RFC 6749 §4.1.2 says "should"). The code lives 60 s and needs the PKCE verifier.
- No Origin check on state-changing cookie routes; CSRF protection is SameSite=Lax plus JSON bodies.
- The 60 s refresh reuse window lets a copied old refresh token start a second chain (section 4).
- OAuth metadata takes its issuer from the request URL (`src/auth/oauth-routes.ts:115-119`) and is sent
  with `cache-control: public`. Harmless on the canonical host; depends on which hostnames reach the
  Worker.

## Needs the range

- `DEV_LOGIN` on a deployed Worker: `wrangler secret list` and the dashboard variables for production
  and for previews. This decides whether AUD-T2-01 is latent or live.
- Whether a deployed Worker can ever see a `request.url` whose host is `localhost` or `127.0.0.1`
  (Host and X-Forwarded-Host through Cloudflare, service bindings, preview URLs). Send requests with
  those headers to a range deployment and log `request.url`.
- Whether `*.workers.dev` and preview URLs are enabled for the main Worker (`wrangler.toml` has no
  `workers_dev = false`), which would skip zone WAF and rate rules and change the OAuth issuer.
- Whether any zone rate rule covers `/oauth/register` and `/oauth/token`.
- Whether any user-controlled content is served from a sibling subdomain of trov.dev (cookie tossing,
  same-site requests past SameSite=Lax).
- Real clients against the loopback any-port rule and the consent page (Claude Code, claude.ai, ChatGPT,
  Codex), and the session cookie's behaviour in a real browser across the OAuth round trip.

## Not covered and why

- The GitHub and Google provider clients beyond a read (`src/auth/github.ts`, `src/auth/google.ts`):
  the ID token check verifies signature, issuer, audience and expiry; nothing was tested against real
  providers (rule: no live services).
- The GitHub App install and hosting callbacks (`src/github-app/connect.ts`, `src/hosting/`): only their
  use of `resolvePrincipalOrDev` was read; they belong to other phases.
- Account and org deletion beyond what touches sessions and tokens.
- `web/` (the SPA): how it stores or sends credentials was not read.
- Timing, race and load behaviour (the refresh rotation race, limits under concurrency): not provable
  in a single-file vitest run within the budget.
- Everything the existing tests already pin (isolation matrix, `secrets.*`, `oauth.*`, `auth-*`,
  `mcp.connection-scope`, `mcp-catalog`): read, not repeated.
