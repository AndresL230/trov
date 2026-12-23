# Deploying trov.dev

How the operator of trov.dev ships Trov to production, how to check that it worked, and how to go back.
To run your own copy, read [`SELF_HOSTING.md`](../SELF_HOSTING.md) instead; this file is about the hosted
service, and parts of it only apply to its Cloudflare account.

Steps and checks only. What each area does is in [`docs/architecture/`](architecture/), and what each release
needed is its `ops` list in `web/src/releases.ts` (Help › What's new › patch notes).

| | |
|---|---|
| Production | `https://trov.dev`: Worker `trov`, D1 `trov`, R2 `trov-artifacts` (`wrangler.trov-dev.toml`; see [The trov.dev config](#the-trovdev-config)) |
| Repository | `AndresL230/trov`; `main` is production |
| Deploys | Cloudflare Workers Builds, on every push to GitHub. Its build and deploy commands are settings in the Cloudflare dashboard, not files in this repo. Production: `pnpm run deploy:trov-dev` (once step O5 below is done); branches: `pnpm run deploy:preview` |
| CI | GitHub Actions (`.github/workflows/ci.yml`), on every push and pull request: typecheck, the test suite, the web build, and that the generated `0042_organizations` rollback is current |
| GitHub releases | `.github/workflows/release.yml`, after CI passes on `main`: publishes the newest version of `web/src/releases.ts` as a tag and release when it has something new. It deploys nothing. `node scripts/release.mjs --notes` prints the notes |
| Every name the Worker reads | [`docs/architecture/env.md`](architecture/env.md) |

Run every `wrangler` command that talks to Cloudflare (`--remote`, `secret`, `triggers`, `deployments`,
`rollback`) with `-c wrangler.trov-dev.toml` and `CLOUDFLARE_ACCOUNT_ID` set to the `account_id` in that file, so
it reads trov.dev's config and cannot act on another account your login reaches. The `pnpm run` scripts below
already pass `-c`.

## The trov.dev config

trov.dev's production config is **`wrangler.trov-dev.toml`**: the Worker, D1 `trov`, R2 `trov-artifacts`, the
`[vars]`, the `[previews]` section and the crons. Every owner script reads it with `-c wrangler.trov-dev.toml`:

| Script | Does |
|---|---|
| `pnpm run deploy:trov-dev` | builds the web bundle, applies production's pending migrations, deploys the Worker |
| `pnpm run deploy:preview` | migrates and deploys a branch's Preview (its own empty `trov-preview`) |
| `pnpm run db:migrate:remote` | applies production's pending migrations only |
| `pnpm run triggers:trov-dev` | pushes `[triggers] crons` to Cloudflare (section 5) |

The root `wrangler.toml` is, for now, a byte-for-byte copy (`test/trov-dev-config.test.ts` fails if they
differ: change both). It is about to become the self-host template that the Deploy to Cloudflare button reads.
Local dev (`pnpm run dev`, `db:migrate:local`, the tests) and the plain `pnpm run deploy` keep reading the root
file. The move happens in this order, and no step may be skipped or swapped:

1. **C1** (merged): `wrangler.trov-dev.toml` and the scripts above. Production still deploys with the current
   Workers Builds command, because the two files are the same.
2. **O5 (owner, Cloudflare dashboard):** Workers & Pages › `trov` › Settings › Build › **Deploy command** (the
   production one) = `pnpm run deploy:trov-dev`. Leave the build command (`pnpm run build:web`) and the
   non-production (branch) deploy command (`pnpm run deploy:preview`) as they are. Then confirm ONE production
   deploy (a merge to `main` or Retry build on `main`: its log shows `-c wrangler.trov-dev.toml`, the migrations
   step, and the Worker `trov` deployed; then section 6) and ONE branch build (its log shows `wrangler preview -c
   wrangler.trov-dev.toml`, and production's `d1_migrations` is unchanged: section 3).
3. **C5:** only after both are confirmed, the root `wrangler.toml` is replaced by the self-host template. From
   then on, a production deploy that reads the root file would deploy the template, so O5 must be in place first.

## 1. Before a merge

1. `pnpm test` and `pnpm run typecheck` are green locally (typecheck is not part of `pnpm test`), and CI is
   green on the pull request.
2. The pull request's one patch line is in the top entry of `web/src/releases.ts`, with an `ops` line for every
   migration, secret, var or trigger change it carries. The merging PR cuts the version (that file's header).
3. A new migration is **additive and safe beside the Worker already running** (a new table, a nullable
   column, a column with a default), and its header says how to undo it by hand. See section 3 for why this
   is not optional today.
4. A new secret is set BEFORE the merge that reads it (section 4); a new var is in `wrangler.trov-dev.toml`
   `[vars]` (and, until C5, the same line in `wrangler.toml`) and, if a Preview needs it, `[previews.vars]`.
5. A new R2 bucket or D1 database a binding names exists before the deploy that carries the binding, or the
   deploy fails.

## 2. A merge to `main`

A merge to `main` IS a production deploy. Workers Builds builds the web bundle (`pnpm run build:web`) and runs
the production deploy command (`pnpm run deploy:trov-dev` once O5 is done), which:

- **applies every migration not yet recorded** in the production database's `d1_migrations`, and
- **deploys the Worker** with the `[vars]` in `wrangler.trov-dev.toml` (a value changed only in the dashboard
  is put back).

It does NOT update the cron schedule (section 5), and it does not set secrets.

After the merge: watch the build in the Cloudflare dashboard (the Worker `trov`, its Builds) until it
succeeds, then run the checks in section 6. If the build fails after migrations were applied, the old Worker
is still serving against the new schema. That is why step 3 above matters: fix forward or roll back
(section 7).

## 3. A push of any other branch

**Warning, as last verified on 2026-10-09: a push of ANY branch applies that branch's new migrations to the
PRODUCTION database. It does not deploy the Worker.**

This is a Cloudflare build setting, not a decision in the code. While the non-production deploy command in
Workers Builds is the production command, Cloudflare refuses the Worker deploy from a branch build but not
the `d1 migrations apply`.

**The required setting:**

- The non-production (branch) deploy command in Workers Builds must be `pnpm run deploy:preview`. It
  migrates and deploys only the Preview's own empty database, `trov-preview`
  ([`env.md`](architecture/env.md) › Preview deployments), never production.
- **Pull requests from forks must never build.** A branch build runs this repo's commands with the
  operator's Cloudflare credentials. Keep Workers Builds limited to branches pushed to `AndresL230/trov` by
  people with write access, and never turn on builds for fork pull requests.

Until the branch command is confirmed changed:

1. Treat pushing a branch that adds a migration as a production schema change. Push it only when the
   migration is one you would apply to production now: additive, and safe beside `main`'s Worker.
2. Do not rename, renumber or edit a migration file once its branch has been pushed. Production records
   migrations by file NAME; a renamed file is a new migration and would be applied again.
3. A destructive or all-or-nothing migration must not be pushed on a branch at all before its deploy
   window.

**Check what production has applied** (read-only):

```bash
CLOUDFLARE_ACCOUNT_ID=<account_id from wrangler.trov-dev.toml> \
  pnpm exec wrangler d1 execute trov --remote -c wrangler.trov-dev.toml \
  --command "SELECT id, name, applied_at FROM d1_migrations ORDER BY id DESC LIMIT 10"
```

Compare the names with `ls migrations/` on `main`: a name production has that `main` does not came from a
branch push. `pnpm exec wrangler d1 migrations list trov --remote -c wrangler.trov-dev.toml` (also read-only)
lists what the current checkout has that production has not.

**To confirm the setting was changed:** push a branch carrying a throwaway additive migration, run the query
above, and see that production did NOT record it (the Preview's database did).

## 4. Secrets and vars

The full list, what each is and what happens without it, is [`env.md`](architecture/env.md). No value is
ever written in this repo, a log or a response.

- **Set a secret:** `pnpm exec wrangler secret put <NAME> -c wrangler.trov-dev.toml` (it prompts for the
  value; pipe a file for a multi-line one:
  `pnpm exec wrangler secret put GITHUB_APP_PRIVATE_KEY -c wrangler.trov-dev.toml < key.pem`). **List the
  names that are set:** `pnpm exec wrangler secret list -c wrangler.trov-dev.toml`.
- **Changing a secret redeploys.** `wrangler secret put` / `delete` creates a new production deployment at
  once, from the latest uploaded version of the Worker. Do it when that is the version you mean to run, and
  run the checks in section 6 afterwards.
- **`TROV_KEK`** wraps every organization's stored credentials. Keep a copy outside Cloudflare: losing it
  loses all of them. Rotation uses `TROV_KEK_PREVIOUS` (`src/data/secrets.ts`).
- **A var** is changed in `wrangler.trov-dev.toml` `[vars]` (and, until C5, `wrangler.toml`) and ships with
  the next merge. Never give a var and a secret the same name: the deploy fails.
- **Stripe:** `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are a pair from the same Stripe mode, and the
  price id in `wrangler.trov-dev.toml` must be from that mode too. Changing mode is
  [`billing.md`](architecture/billing.md) › Owner checklist, step 9.
- **Per-organization credentials are not Worker secrets**: each organization enters its own on Org settings ›
  Integrations ([`organizations.md`](architecture/organizations.md)).

## 5. After a change to `[triggers] crons`

A Workers Builds deploy does not update the schedule. After the merge:

```bash
CLOUDFLARE_ACCOUNT_ID=<account_id from wrangler.trov-dev.toml> pnpm run triggers:trov-dev
```

Check: the Worker's Settings › Triggers in the dashboard lists the three expressions in `wrangler.trov-dev.toml`.
Cloudflare cron weekdays are 1 to 7 or SUN to SAT, never 0. `REPO_CRON` in `src/repo/cron.ts` must equal the
repo expression (a test pins it).

## 6. Verify a deploy

1. **The served bundle is the release you merged.** The newest release is the first `version:` in the main
   bundle:

   ```bash
   main=$(curl -s https://trov.dev/ | grep -oE '/assets/main-[A-Za-z0-9_-]+\.js' | head -1)
   curl -s "https://trov.dev$main" | grep -oE 'version:"0\.[0-9]+"' | head -1
   ```

   It must print the top `version` in `web/src/releases.ts` on `main`. (In the app: Help › What's new.)
2. **Billing is in the state you expect:** `curl -s https://trov.dev/api/billing/config` (public). `available`
   is `true` only with both Stripe secrets set; `mode` is `test` or `live` by the key; `plans.team.purchasable`
   is `true` only with `STRIPE_PRICE_TEAM` set, and `intervals` lists what it can be bought on.
3. **Migrations:** the query in section 3 shows every migration the release's `ops` names.
4. **Sign in** with GitHub and with Google, and open an organization (`https://trov.dev/<slug>/`).
5. **MCP:** in Claude Code, `/mcp` › trov shows connected, and a `get_connection` call answers.
6. **The release's own `ops` checks.** For a mail change, one real send; for a GitHub App change,
   [`github-app.md`](architecture/github-app.md) › Verify after deploy; for billing, `billing.md` › Owner
   checklist.
7. The Worker's logs in the dashboard (`[observability]` is on in `wrangler.trov-dev.toml`) show no new error after the
   first cron tick (every ten minutes).
8. **The public pages** ([`web-ui.md`](architecture/web-ui.md) › The public pages, for crawlers):
   `/robots.txt` and `/sitemap.xml` answer 200; `/` signed out carries
   `<link rel="canonical" href="https://trov.dev/">` and no `X-Robots-Tag`; `/platform`, `/billing/done` and
   any `/<org>/` answer the app shell with `X-Robots-Tag: noindex` and no canonical; `/pricing.html` and
   `/pricing/` answer 301 to `/pricing`:

   ```bash
   curl -s https://trov.dev/ | grep -o '<link rel="canonical"[^>]*>'
   for p in /platform /billing/done /some-org/; do curl -sI "https://trov.dev$p" | grep -i '^x-robots-tag'; done
   curl -sI https://trov.dev/pricing.html | grep -iE '^(HTTP|location)'
   ```

## 7. Rollback

- **The Worker:** `pnpm exec wrangler deployments list -c wrangler.trov-dev.toml`, then
  `pnpm exec wrangler rollback [<version-id>] -c wrangler.trov-dev.toml` to the version before. It restores the
  Worker, not the database. Follow it by reverting the merge on `main`. Otherwise the next merge (or secret
  change) ships the bad code again.
- **A migration:** every migration since `0043` is additive, and its header carries the statements that undo
  it by hand (`0046_sync_runs`, one added table, states none), to be run together with a Worker rollback to
  the version from before it. Run them with
  `pnpm exec wrangler d1 execute trov --remote -c wrangler.trov-dev.toml --command "…"` only after the Worker
  no longer reads what they drop. A migration undone by hand is still recorded in `d1_migrations`: delete its row too, or it will never
  be applied again.
- **`0042_organizations`** is all-or-nothing and has a GENERATED rollback,
  `scripts/mt/rollback/0042_organizations.down.sql` (`scripts/mt/build-rollback.py`; its header lists what is
  lost, and it refuses once a second organization exists).
- **Data:** D1 Time Travel. Note a bookmark BEFORE a risky change
  (`pnpm exec wrangler d1 time-travel info trov -c wrangler.trov-dev.toml`), and restore with
  `pnpm exec wrangler d1 time-travel restore trov --bookmark=<bookmark> -c wrangler.trov-dev.toml` inside its
  window. It restores the WHOLE database, every organization's writes since included, and every account or organization DELETED
  since the bookmark comes back. Re-apply those deletions before anyone signs in:
  [`organizations.md`](architecture/organizations.md) › §8 "After a restore" (the `person.delete` /
  `org.delete` rows of `org_admin_audit` from the current database, before restoring;
  `scripts/deletion-refs.mjs` matches a person's `ref`).
- **A secret:** put the previous value back (`wrangler secret put`); that redeploys (section 4).

## 8. Live state, last checked 2026-10-09 (old release 0.25, now part of 0.7)

Facts from `wrangler.trov-dev.toml`, `web/src/releases.ts` and the checks in section 6. Re-check before relying on any
of them.

- **Migrations:** the numbers `0037` to `0040` and `0050` are unused: no such files exist, and none should be
  added under those numbers.
- **Plans:** Free, Pro (plan id `team`) and Enterprise; Personal is a legacy id, no longer sold
  ([`plans.md`](architecture/plans.md)).
- **Billing:** Stripe is in LIVE mode (`GET /api/billing/config` gives `available: true`, `mode: "live"`).
  `STRIPE_PRICE_TEAM` is the live Pro per-seat monthly price; `STRIPE_PRICE_TEAM_YEARLY` is empty, so Pro is
  sold monthly only. `STRIPE_TAX = "on"`: Stripe Tax is set up in test and live mode with no registrations,
  so no tax is charged until one is added in Stripe.
- **Mail:** `NOTIFICATIONS_MODE = "resend"`: mail is really sent, from the one platform address.
  `SUPPORT_NOTIFY_EMAIL` is set: bug reports and support messages are mailed to the operator's inbox, which
  must receive mail.
- **GitHub App:** `GITHUB_APP_SLUG` is set; organizations connect repositories by installing it.
- **Previews:** `[previews.vars]` has no GitHub App slug, no Stripe price, no support address and
  `NOTIFICATIONS_MODE = "local"`.
- **Branch builds:** still applied migrations to production when last checked (section 3).
- **Plugin:** the Trov plugin's version is in `plugins/trov/.claude-plugin/plugin.json`; people update with
  `claude plugin marketplace update trov` then `claude plugin update trov@trov`.

## 9. Do not

- Do not `git add -A`, `git add .` or `git add <directory>` in the operator's checkout: it holds untracked
  local files (a production data dump among them) that must never be committed. Stage explicit paths, and
  run `git status --short` before every commit.
- Do not edit `migrations/0042_organizations.sql` without re-running `python3 scripts/mt/build-rollback.py`
  (CI fails if the rollback is stale), and keep it ONE file under 100 KB. Never touch a migration production
  has recorded.
- Do not rename the stored contracts that still say "canopy": the `canopy/*` commit-status contexts, the
  `canopy-health` / `canopy-metrics` user-agents, `tickets.source = 'canopy'`, and the accepted `canopy_*`
  token prefixes.
- Do not activate Cloudflare Queues or Vectorize (deferred seams, `CLAUDE.md`).
- Do not run `pnpm run build:web` under a running `wrangler dev` (it empties `web/dist`).

## 10. Search engines and the zone (one-time, outside the repo)

What the Worker cannot do for the public site ([`web-ui.md`](architecture/web-ui.md) › The public pages, for
crawlers):

- **www to apex and http to https for the static files.** The Worker redirects both for what it serves (`/`
  included), but the assets binding answers static files before it and takes only relative redirect rules.
  In the Cloudflare dashboard for `trov.dev`: SSL/TLS › Edge Certificates › **Always Use HTTPS** on, and,
  if `www.trov.dev` resolves at all, Rules › **Redirect Rules**: hostname `www.trov.dev` to dynamic
  `concat("https://trov.dev", http.request.uri.path)`, 301, preserve query string.
- **The workers.dev address.** Production also answers at `trov.<account>.workers.dev` unless
  `workers_dev = false`; every response there is `noindex` (`_headers`, `src/site.ts`). Turning it off
  (Workers › trov › Settings › Domains & Routes) removes the duplicate host entirely.
- **Google Search Console.** Verify `trov.dev` as a **Domain property** with the DNS TXT record Search Console
  gives (add it in Cloudflare DNS). It covers https, http, www and every path, and needs no file or meta tag
  in the build. Then Sitemaps › submit `https://trov.dev/sitemap.xml`, and URL Inspection ›
  `https://trov.dev/` › Request indexing. Bing Webmaster Tools can import the property from Search Console.
- **AI crawlers and agents** (`web-ui.md` › The public pages, for crawlers; the Worker allows them in
  `/robots.txt` by name, and the training crawlers by one switch, `AI_TRAINING_CRAWLERS` in `src/site.ts`).
  Cloudflare can block them before the Worker runs, whatever robots.txt says. In the dashboard for
  `trov.dev`:
  - **AI Crawl Control** (Security › Bots, formerly AI Audit): every crawler you want reading the site must be
    *Allow*, not *Block*. **Block AI bots** is ON by default for zones created since mid-2025: turn it off
    (or allow at least the search and assistant crawlers: OAI-SearchBot, ChatGPT-User, Claude-SearchBot,
    Claude-User, PerplexityBot, Perplexity-User). **Pay per crawl**, if offered, off.
  - **Managed robots.txt** ("Instruct AI bot traffic with robots.txt" / Content Signals): when on, Cloudflare
    PREPENDS its own rules (Disallow for the training crawlers, and a Content-Signals policy) to the Worker's
    robots.txt, overriding `AI_TRAINING_CRAWLERS`. Keep it off, so the repo is the one source. Check with
    `curl -s https://trov.dev/robots.txt | head`: it must start with `# trov.dev:`.
  - **Bot Fight Mode** (Free) / **Super Bot Fight Mode** (Pro and up): "definitely automated" traffic is
    challenged, which a crawler cannot pass; keep verified bots allowed, and with Super Bot Fight Mode set
    "AI bots" / "Verified bots" to Allow.
  - **WAF custom rules, rate limiting rules, Security Level / I'm Under Attack, Browser Integrity Check**: none
    may challenge or block on these user agents or on `/`, `/docs/*`, `/pricing`, `/llms.txt`,
    `/llms-full.txt`, `/robots.txt`, `/sitemap.xml`, `/*.md`.
  - Then check from outside: `curl -s -o /dev/null -w "%{http_code}\n" -A "GPTBot/1.1" https://trov.dev/llms.txt`
    (and the other agents) answers 200, and Security › Events shows no block for them.

## 11. Listings: the MCP registry and the directories (one-time, outside the repo)

Where people and agents look for an MCP server. Other products share the name (some of them MCP memory servers),
so every listing says **Trov (trov.dev)** and links `https://trov.dev`. Before posting any of them, check that the
repository's address and its licence are still the ones below.

- **The official MCP registry** (`registry.modelcontextprotocol.io`, in preview: its data may still be reset).
  `server.json` at the root of this repository is the entry: a remote server at `https://trov.dev/mcp`, nothing to
  install (`test/site-pages.test.ts` holds it to the site's endpoint, repository, domain and mark). It validates
  against the JSON schema in `modelcontextprotocol/registry` (checked 2026-12-22, schema version 2025-12-11, a
  description of at most 100 characters). Its name, `dev.trov/trov`, is the domain's namespace, so it outlives a
  renamed GitHub account; publishing under it proves control of `trov.dev` with a DNS TXT record. Once:
  1. Install the CLI: `brew install mcp-publisher`, or the binary from that repository's releases. The key below
     needs OpenSSL 3; macOS's own `openssl` cannot make it (`brew install openssl@3` and call that one).
  2. Make a key, outside the repository, and print the record:

     ```bash
     openssl genpkey -algorithm Ed25519 -out ~/trov-mcp-key.pem
     echo "trov.dev. IN TXT \"v=MCPv1; k=ed25519; p=$(openssl pkey -in ~/trov-mcp-key.pem -pubout -outform DER | tail -c 32 | base64)\""
     ```

     Add it as a TXT record on the apex (`trov.dev`, not a subdomain) in Cloudflare DNS, beside the ones already
     there. Keep the key: the next publish signs in with it.
  3. From the repository's root, sign in, check and publish:

     ```bash
     MCP_PRIVATE_KEY="$(openssl pkey -in ~/trov-mcp-key.pem -noout -text | sed -n '/priv:/,/pub:/p' | sed '1d;$d' | tr -d ' :\n')" \
       mcp-publisher login dns --domain trov.dev
     mcp-publisher validate
     mcp-publisher publish
     ```

  The registry takes each `version` once, and a published one cannot be edited: bump `version` in `server.json` and
  publish again only when the entry itself changes (its description, its address), not with every release.
- **Claude's connector directory**: submitted separately (the sample workspace every new account gets is what a
  reviewer signs in to).
- **The directories** (each has its own form or pull request; check what it asks for when you get there):
  Smithery, Glama, PulseMCP, mcpmarket.com, and the `awesome-remote-mcp-servers` and `awesome-claude-code` lists on
  GitHub (`awesome-mcp-servers` sends hosted servers to the remote list; mcp.so charges for a listing). Give each the same facts:
  - Name: `Trov (trov.dev)`
  - One line: the `description` in `server.json`.
  - Longer: `Docs, tickets, roadmap, reviews, handoffs and deploys for solo developers and small teams, in a web app and over MCP. Agents propose changes to docs and decisions, and a person approves what becomes official.`
  - Kind: a remote MCP server, Streamable HTTP, at `https://trov.dev/mcp`; sign-in is OAuth in the browser.
  - Links: `https://trov.dev`, `https://trov.dev/docs/connect`, `https://github.com/AndresL230/trov` (AGPL-3.0).
  - Categories: developer tools, project management, memory / knowledge.
- **The GitHub repository's own page** (About, set by the owner in the browser): the description
  (`Docs, tickets, roadmap, reviews, handoffs and deploys for you and your coding agents, in one place. Web app and remote MCP server.`),
  `https://trov.dev` as the website, and topics (`mcp`, `mcp-server`, `model-context-protocol`, `claude-code`,
  `coding-agents`, `ai-agents`, `agent-memory`, `project-management`, `issue-tracker`, `self-hosted`,
  `cloudflare-workers`). The README's first screen is what most of the directories copy from.
