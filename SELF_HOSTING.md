# Self-hosting Trov

Trov is a ticket queue, a docs library, a roadmap and an MCP server for a small team and its coding agents. It runs
on your own Cloudflare account, on Cloudflare Workers: one Worker, a D1 database, an R2 bucket and three cron
triggers. There is no server to look after. With an account ready, setup takes about 15 minutes, most of it creating
the sign-in app on GitHub or Google. There is no Docker image and no Node.js version.

trov.dev is the hosted version of this same code. On your instance there are no plan limits and nothing to buy.
The rest of the differences are listed under [How it differs from trov.dev](#how-it-differs-from-trovdev).

## Requirements

- A Cloudflare account. In the dashboard, open **Workers & Pages** once to pick your `workers.dev` subdomain, and
  turn on **R2**. R2 has a free tier, but turning it on asks for a payment method.
- **Workers Paid ($5 a month) is recommended.** Each run of the repo dashboard's cron can use up to 900 subrequests.
  The Free plan allows 50 per run. On Free, pass `--free-plan` to setup (it sets `TROV_CRON_SUBREQUEST_BUDGET` to
  45): everything works, but repo data refreshes more slowly.
- Node 22.12 or later, pnpm 10 (`corepack enable`, or `npm install -g pnpm@10`), git, on macOS, Linux or WSL.
- A GitHub account (for GitHub sign-in) or a Google Cloud project (for Google sign-in). You need at least one.

## The one-command path

```sh
git clone https://github.com/AndresL230/trov && cd trov
pnpm install
pnpm exec wrangler login
pnpm run setup
```

`pnpm run setup` first settles which Cloudflare account to use. If your login sees one account, it uses that one.
If it sees several, it lists them and you pick one; there is no default. If `CLOUDFLARE_ACCOUNT_ID` is set in your
environment, setup prints the account it names and asks you to confirm. `--account-id` chooses one up front.

Then it asks for:

- **Instance name.** The default is `trov-selfhost`. It is the Worker's name, and the database and the bucket are
  named after it: D1 `trov-selfhost`, R2 `trov-selfhost-artifacts`. `--db-name` and `--bucket` set those two
  separately. trov.dev's own names (Worker `trov`, `trov-preview` or `trov-sandbox`, D1 `trov` or `trov-preview`,
  bucket `trov-artifacts` or `trov-preview-artifacts`) are always refused. There is no flag to allow them.
- **Public address.** Leave it blank to use `https://<instance name>.<your-subdomain>.workers.dev`. To use a custom domain
  such as `https://trov.example.com`, its DNS zone must be on the same Cloudflare account. The deploy attaches it.
- **Sign-in provider.** `github`, `google` or `both`.
- **Your GitHub login or email address.** That person becomes the instance admin and gets the Platform area.
  Setup looks a GitHub login up on GitHub and stores its account number as `github:<id>`, because a login can be
  renamed and taken by someone else, and the number cannot.
- **Who may create an account.** Leave it blank to let anyone in, or give `@example.com` and/or
  `github-org:<org>` entries. People you invite can also join, for 14 days after the invitation
  (`TROV_INVITE_MAX_AGE_DAYS`).
- **Whether to tell trov.dev that your copy exists**, and **whether to send bug reports and feature requests to the
  makers of Trov**. Two separate yes or no questions. The answer to both is no unless you type `y`. See
  [What your instance can tell us](#what-your-instance-can-tell-us) for exactly what is sent.

Then it:

1. writes `wrangler.self-host.toml` (git-ignored) from `wrangler.example.toml`,
2. checks, before it changes anything, whether the database, the bucket and the Worker already exist, and which
   secrets the Worker has. If one exists and `wrangler.self-host.toml` does not already name it as this
   instance's, setup lists what it found and asks whether to use it. With `--yes` it stops instead, unless you pass
   `--use-existing`. If wrangler's answer cannot be read, setup stops and changes nothing,
3. prints a summary (account, Worker, database, bucket, address) and waits for your yes. `--yes` skips this,
4. creates the database and the bucket that do not exist yet,
5. applies the migrations to the database (a new database ends with no organization in it; you create yours after
   your first sign-in),
6. generates `COOKIE_SECRET` and `TROV_KEK` if the Worker does not have them, and builds and deploys the Worker,
7. prints the OAuth callback URL, asks for the client id and secret, and stores them as Worker secrets.

**Save the `TROV_KEK` it prints** in a password manager. Cloudflare will never show it again. If you lose it, you
lose every integration secret your organizations store in Trov (GitHub tokens, hosting provider keys), for every
organization at once. Setup prints it before the first deploy and again at the end, and a later run cannot
show it, so do not run setup where its output is logged (CI).

Setup never replaces a `TROV_KEK` the Worker already has, and no flag makes it. It only generates one when it has
proof the Worker never had one: the Worker did not exist before this run, or its secret list was read and
`TROV_KEK` is not in it. If the secret list cannot be read (an error, or output that is not the expected JSON),
setup stops and tells you to check by hand with `pnpm exec wrangler secret list -c wrangler.self-host.toml`.

While setup waits for the client id, create the sign-in app:

- **GitHub:** go to <https://github.com/settings/applications/new>. Use your instance's address as the Homepage URL
  and `https://<your host>/auth/callback` as the Authorization callback URL. Then generate a client secret.
- **Google:** go to <https://console.cloud.google.com/apis/credentials> and create an OAuth client of type
  **Web application** with `https://<your host>/auth/google/callback` as an authorized redirect URI.

Setup never sends a secret on the command line. To run it with no prompts, put the secrets in the environment and
pass `--yes` (a run without a terminal must pass it):

```sh
GITHUB_CLIENT_ID=... GITHUB_CLIENT_SECRET=... \
  pnpm run setup -- --yes --account-id <your account id> --origin https://trov.example.com \
  --sign-in github --admin your-github-login
```

`--account-id` is required with `--yes` when your login sees several accounts.

`pnpm run setup -- --help` lists every option. Running setup again is safe. It reuses the database, the bucket and
the Worker that `wrangler.self-host.toml` already names, keeps your edits to that file, and never replaces a secret
the Worker already has. If you change the instance name, setup treats it as a new instance, with an address of its own.
Ctrl-C stops setup at any point; the next run picks up what the last one made.
A config from before the two sharing settings existed is asked about them once. With `--yes` they are off unless you
pass `--share-instance` or `--share-reports`.

### After setup

1. Open your instance and sign in as the admin you named. Your first sign-in creates your account.
2. Create your organization and invite your team.
3. Connect your coding agent:

   ```sh
   claude mcp add --transport http trov https://<your host>/mcp
   ```

   The first call opens your browser to approve the connection. Other clients are covered on your instance at
   `/docs/connect`. The Claude Code plugin in `plugins/trov` is set up for trov.dev, so connect with the command
   above rather than through the plugin. Settings › MCP access, the guided setup and the Guide on your instance show
   this command with your address. To keep the plugin's skills and hooks, see
   [The Claude Code plugin](#the-claude-code-plugin).

## First run

Until an instance has what it needs to sign anyone in, it says so instead of showing a sign-in that cannot work.
This only happens on a self-hosted instance (`TROV_SELF_HOSTED = "true"`); trov.dev never shows it.

- **No sign-in provider.** While neither GitHub nor Google has both its client id and its secret set, `/` (signed
  out) and the sign-in routes (`/auth/login`, `/auth/google/login`) show a setup page instead. It lists:
  - the callback URL to register for this instance, built from `PUBLIC_ORIGIN`, or from the address you opened the
    page on when `PUBLIC_ORIGIN` is empty: `https://<your host>/auth/callback` for GitHub and
    `https://<your host>/auth/google/callback` for Google;
  - the `wrangler secret put` commands for the two secrets of each provider;
  - where to set them in the dashboard instead (Workers & Pages, your Worker, Settings, Variables and Secrets);
  - a link back to this section on your instance's source repository (`TROV_SOURCE_REPO`).

  Set one provider's two secrets and reload. The page then becomes the normal sign-in.
- **`COOKIE_SECRET` missing.** Nothing can sign a session, so every page and API call answers 503 with the same
  setup page naming `COOKIE_SECRET` and the command to set it (a JSON error naming it for API clients). `robots.txt`,
  the sitemap, `/source` and the webhooks still answer. The Worker logs the missing name once.
- **`TROV_KEK` missing.** The instance runs, but saving or using a stored credential (a repository token, a hosting
  provider key) fails with "the encryption key is missing". The Worker logs the missing name once, and the setup
  page lists it as recommended when it is shown for another reason.

The page and the logs name what is missing and nothing else: no secret's value, and no list of the secrets that are
set. Platform › Instance (below) shows the whole setup to an instance admin once someone can sign in.

### Platform › Instance

Instance admins (Platform) on a self-hosted instance get an **Instance** tab: a view of how the instance is set up,
and below it a **Keys** section where the optional keys can be pasted (see Keys you can paste in the app). It shows:

- the public address, and whether it comes from `PUBLIC_ORIGIN` or from the address you opened Platform on;
- which sign-in providers are configured;
- who may sign up: anyone, or the `TROV_SIGNUP_ALLOW` entries as you wrote them;
- the `TROV_ADMINS` entries, with their count. The entries are shown as written, email addresses included: only
  instance admins can open this tab, and they already see every instance admin in Platform › Admins;
- mail: local or Resend, the sending address, whether `RESEND_API_KEY` is set, and where support reports go;
- whether AI (`ANTHROPIC_API_KEY`), the GitHub App and the `SANDBOX` binding are set up;
- the cron subrequest budget in force;
- whether `COOKIE_SECRET` and `TROV_KEK` are set. Yes or no only: no secret's value ever leaves the Worker;
- what the instance tells trov.dev: `TROV_SHARE_INSTANCE` and `TROV_SHARE_REPORTS`, each on or off;
- the source repository and who runs the instance.

To change anything else there, edit `wrangler.self-host.toml` or the secrets and deploy (`pnpm run self-host:upgrade`).
A key saved under Keys counts as set in these rows. The tab does not exist on trov.dev.

## The manual path

Everything setup does, by hand. Pass `-c wrangler.self-host.toml` to every wrangler command. Without it, wrangler
reads `wrangler.toml`, which is trov.dev's own config. Keep the instance's names (`name`, `database_name`,
`bucket_name`) off trov.dev's: never `trov`, `trov-preview` or `trov-artifacts`.

```sh
cp wrangler.example.toml wrangler.self-host.toml
pnpm exec wrangler d1 create trov-selfhost -c wrangler.self-host.toml    # paste the database_id it prints into the config
pnpm exec wrangler r2 bucket create trov-selfhost-artifacts -c wrangler.self-host.toml
# edit wrangler.self-host.toml: PUBLIC_ORIGIN, TROV_ADMINS and any other [vars] below
pnpm exec wrangler d1 migrations apply DB --remote -c wrangler.self-host.toml
pnpm exec wrangler secret put COOKIE_SECRET -c wrangler.self-host.toml        # openssl rand -hex 32
pnpm exec wrangler secret put TROV_KEK -c wrangler.self-host.toml             # openssl rand -base64 32
pnpm exec wrangler secret put GITHUB_CLIENT_ID -c wrangler.self-host.toml
pnpm exec wrangler secret put GITHUB_CLIENT_SECRET -c wrangler.self-host.toml
TROV_SELF_HOSTED=true TROV_PUBLIC_ORIGIN=https://trov.example.com pnpm run build:web
pnpm exec wrangler deploy -c wrangler.self-host.toml
```

The web build reads its settings from the environment: `TROV_SELF_HOSTED`, `TROV_PUBLIC_ORIGIN`, `TROV_SOURCE_REPO`,
`TROV_LEGAL_ENTITY`, `TROV_CONTACT_EMAIL` and `TROV_SIGN_IN` (`github`, `google` or `github,google`). With none
set, it builds trov.dev's pages. `pnpm run self-host:upgrade` sets them for you from the config.

## Configuration

### Vars (`[vars]` in `wrangler.self-host.toml`)

A deploy sets vars from the file. A value you change only in the Cloudflare dashboard is put back by the next deploy.

| Var | What it does |
| --- | --- |
| `PUBLIC_ORIGIN` | Your instance's address. Links in mail and MCP results, and the OAuth callbacks, are built from it. Empty: each request's own address is used instead (never trov.dev's), and digest mail, which the cron sends with no request to go by, goes out without links. Set it once you know your address. If the Worker answers on both a custom domain and `*.workers.dev`, set it (and consider `workers_dev = false`): Platform › Instance reminds you when you open it on workers.dev without one. **Required behind any proxy that is not Cloudflare** (workerd or `wrangler dev` behind nginx, Caddy and so on): there the `Host` header is whatever the client sends, so without `PUBLIC_ORIGIN` a visitor could make links and invitation mail point at a host of their choosing. If that proxy ends TLS, have it send `X-Forwarded-Proto: https`, or every page redirects to itself. |
| `TROV_SELF_HOSTED` | `"true"`: no plan limits (every organization reads as Enterprise), anyone may create organizations, and no pricing, billing or trov.dev marketing pages. |
| `TROV_ADMINS` | Who becomes an instance admin when they sign in, comma-separated: `github:<id>` (a GitHub account's number: `curl https://api.github.com/users/<login>` shows it as `id`), `google:<sub>`, or an email address the provider has verified. A plain GitHub login is ignored, with a line in the Worker's logs: logins can change hands. Setup and `self-host:upgrade` convert one for you. Removing an entry does not take admin away; do that in Platform. |
| `TROV_SIGNUP_ALLOW` | Empty: anyone may create an account. Otherwise `@example.com` (a verified email at exactly that domain, not a subdomain) and `github-org:<org>` (an active member of that GitHub organization) entries, comma-separated. Existing accounts always get in. So does someone with a recent pending invitation: to their verified email, or to their GitHub login if their GitHub account is older than the invitation. Invitations from a suspended or archived organization do not count. |
| `TROV_INVITE_MAX_AGE_DAYS` | With `TROV_SIGNUP_ALLOW` set, how many days an invitation lets a new person in. Default 14; `0` means only the list does. After that the invitee needs a new invitation, or a matching entry. People who already have an account can still accept an old invitation. |
| `NOTIFICATIONS_MODE` | `"local"` sends no mail and keeps message bodies in the database. `"resend"` sends through Resend. Empty: `"local"`, unless a Resend key is saved in Platform › Instance › Keys, which then sends. |
| `MAIL_FROM` | The address mail is sent from, on a domain you verified with Resend. |
| `SUPPORT_NOTIFY_EMAIL` | Where bug reports and support messages are mailed. Empty: they appear only in Platform › Support. It is also the address error cards and the support form tell people to write to (else `MAIL_FROM`); with neither set they name no address and say to ask whoever runs the instance. |
| `TROV_SHARE_INSTANCE` | `"true"`: once a day, a random id and the version go to trov.dev. Empty or anything else: nothing is sent. See [What your instance can tell us](#what-your-instance-can-tell-us). |
| `TROV_SHARE_REPORTS` | `"true"`: bug reports and feature requests sent in the app are also copied to trov.dev, without who wrote them. Empty or anything else: nothing is sent. Same section. |
| `LEGAL_ENTITY` | Who runs the instance, shown in the footer. Empty: no company line. |
| `TROV_SOURCE_REPO` | Where your instance's source code is. `/source` and the MCP server point to it. If you changed the code, point it at your fork (AGPL-3.0 section 13). |
| `TROV_CRON_SUBREQUEST_BUDGET` | Subrequests each run of the repo cron may use. `900` on Workers Paid, `45` on Free. |
| `GITHUB_APP_SLUG` | Your GitHub App's URL name, if you register one (see below). Empty: organizations connect a repository with a pasted token. |
| `STRIPE_*` | Billing, for trov.dev. Leave them empty. |

### Secrets

Set each with `pnpm exec wrangler secret put <NAME> -c wrangler.self-host.toml`. A secret never appears in the repo.

| Secret | Needed | What it does |
| --- | --- | --- |
| `COOKIE_SECRET` | yes | Signs sessions and sealed cookies. Any long random string. |
| `TROV_KEK` | strongly recommended | 32 random bytes, base64. Encrypts each organization's stored integration secrets and the keys saved in Platform › Instance › Keys. Without it, connecting a repository with a token or adding a hosting provider fails. Back it up. Never replace it without setting the old one as `TROV_KEK_PREVIOUS` first (see Rotating `TROV_KEK` below): a new one alone makes every stored secret unreadable. |
| `TROV_KEK_PREVIOUS` | only while rotating | The old `TROV_KEK`, so what it encrypted still opens. Remove it once Platform › Instance › Keys shows nothing to re-encrypt. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | one provider | GitHub sign-in. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | one provider | Google sign-in. |
| `RESEND_API_KEY` | with `NOTIFICATIONS_MODE = "resend"` | Sends mail. |
| `ANTHROPIC_API_KEY` | optional | AI summaries, briefs and Ask Trov. |
| `TYPESAFE_API_KEY` | optional | Tag suggestions for existing items. |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET` | optional | Your GitHub App, with `GITHUB_APP_SLUG`. |

`docs/architecture/env.md` has the full list, including the hosting providers' optional install apps.

### Keys you can paste in the app

Once you can sign in as an operator (a superadmin listed in `TROV_ADMINS`), Platform › Instance › Keys takes the
optional keys too, so you do not need `wrangler secret put` for them:

| Group | Keys |
| --- | --- |
| Anthropic | `ANTHROPIC_API_KEY` |
| Email (Resend) | `RESEND_API_KEY`, and `MAIL_FROM` |
| GitHub App | `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET` |
| GitHub sign-in | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |

- **Who can change them.** Only a superadmin matched by `TROV_ADMINS` (by `github:<id>`, `google:<sub>` or a verified
  email), on a sign-in from the last 15 minutes. If yours is older, sign out and sign in again. Other superadmins
  (made in Platform › Admins) see the keys' state but cannot change them. Whoever can change these keys can send all
  of the instance's mail through their own Resend account (and read each message there), point the GitHub App at
  their own App or webhook secret (so new installs give their App repository access, and they could forge webhook
  deliveries into any organization), and choose the sign-in clients. That is the same power as holding the
  Cloudflare account, so list only people you would give that to. Each change is in Platform › Audit; it does not
  show inside the organizations.
- **What wins.** A Worker secret or var that is set always wins. A key saved in the app is used only for a name the
  Worker leaves empty (an empty var such as `GITHUB_APP_SLUG = ""` counts as empty). A key set in Cloudflare shows as
  "Set in Cloudflare" and cannot be edited there; change or delete it with `wrangler`.
- **Stored encrypted.** Each key is encrypted with `TROV_KEK` before it is saved, so the panel needs `TROV_KEK` set.
  Keys are write-only: the panel shows whether each is set and its last 4 characters at most, never the value.
  Every save and clear is in Platform › Audit, with the key names and who did it.
- **Email.** Saving a Resend key turns sending on, unless `NOTIFICATIONS_MODE` is set in the file (then the var
  decides). Set `MAIL_FROM` here or in the file to an address on a domain you verified with Resend.
- **Sign-in.** Your first sign-in provider has to be a Worker secret: you need it to sign in and reach the panel.
  After that you can add the other provider here. Before a client id and secret are saved, Trov asks GitHub or Google
  whether they belong together (and, for Google, whether the client lists this instance's callback URL); if they do
  not, or the provider cannot be reached, nothing is saved. Clearing the only provider that works is refused, so
  nobody is locked out. If a saved sign-in client still breaks sign-in, set the provider's two Worker secrets with
  `wrangler secret put`: a Worker secret always wins.
- **"Can't be read".** A saved key that `TROV_KEK` (or `TROV_KEK_PREVIOUS`) no longer opens is not used. The panel
  marks it and tells you to paste it again; the Worker logs its name once.
- **Changes reach every request within a minute.** Each Worker isolate keeps the saved keys for up to 60 seconds. The
  isolate that served your save sees it at once; others pick it up within 60 seconds.
- **Not here.** `COOKIE_SECRET` and `TROV_KEK` must be Worker secrets (`TROV_KEK` is what encrypts the rest). So
  must `TYPESAFE_API_KEY`, the hosting providers' install apps, anything Stripe, and `DAYTONA_API_KEY` (on the
  `trov-sandbox` Worker).
- **Losing `TROV_KEK`** loses the keys saved here as well as every organization's stored secrets. Paste them again
  after you set a new one.
- **Rotating `TROV_KEK`.** Keep the old key while you move to a new one:
  1. `wrangler secret put TROV_KEK_PREVIOUS` with the OLD value, then `wrangler secret put TROV_KEK` with the new one
     (`openssl rand -base64 32`). Everything still opens: each row says which key wrapped it.
  2. Open Platform › Instance › Keys. Keys still encrypted with the old key are counted there; press **Re-encrypt**.
     Every change is in Platform › Audit (`instance.key.rewrap`, key names only).
  3. Only then `wrangler secret delete TROV_KEK_PREVIOUS`. A key the panel still shows as "Can't be read" must be
     pasted again.
  An organization's own stored secrets are wrapped by an organization key that `TROV_KEK` wraps in turn; there is no
  re-wrap action for those yet, so keep `TROV_KEK_PREVIOUS` set for as long as any organization has them.

## What your instance can tell us

By default, nothing. Your instance sends trov.dev no usage data, and it works the same whether you turn these on or
not. There are two settings, each off unless you set it to `"true"`. They help us see how many copies are running,
which versions, and what breaks in them.

**`TROV_SHARE_INSTANCE`: that your copy exists.** Once a day the Worker sends trov.dev:

| Field | What it is |
| --- | --- |
| `instance_id` | A random id. Your instance makes it the first time it sends something, so a copy that shares nothing never has one. It is not made from your address, your account or anything else. |
| `version` | The Trov version it runs, such as `0.23`. |

trov.dev keeps those two values and when it first and last heard from that id.

**`TROV_SHARE_REPORTS`: bug reports and feature requests.** When someone on your instance sends one from the app, you
get it as before, and a copy goes to trov.dev:

| Field | What it is |
| --- | --- |
| `instance_id` | The same random id. |
| `version` | The Trov version it runs. |
| `kind` | Bug, or feature or feedback. A question is for you, and is never sent. |
| `subject`, `message` | What the person wrote. |
| `contact` | Your address, so we can reply to you: `SUPPORT_NOTIFY_EMAIL`, else `MAIL_FROM`. Nothing when neither is set. |

The person's name, handle, email address, organization, screen and browser are never sent. The support form tells
them, before they send, that a copy goes to the makers of Trov, and asks them to leave out anything private. If the
copy cannot be sent, their report still reaches you, and Platform › Support shows what became of the copy.

Neither one sends your instance's address, who your users are, how many there are, or anything your organizations
store.

Setup asks about both. To change either later, edit its line under `[vars]` in `wrangler.self-host.toml` (`"true"` for
on, `""` for off) and run `pnpm run self-host:upgrade`. Nothing more is sent after that deploy. Platform › Instance
shows whether each is on.

You can also report a problem in public, whatever these are set to: the support form links to
<https://github.com/AndresL230/trov/issues/new/choose>.

## Optional features

- **Email.** Make a [Resend](https://resend.com) account and verify a sending domain. Set
  `NOTIFICATIONS_MODE = "resend"` and `MAIL_FROM = "trov@your-domain"`, then set the `RESEND_API_KEY` secret and
  deploy. Or paste the key and the address in Platform › Instance › Keys. Without email, invitations still work: the
  app says the invitation was not emailed, and it waits for the person in Trov, so tell them your instance's address
  and they see it when they sign in.
- **AI.** Set `ANTHROPIC_API_KEY` (as a secret, or in Platform › Instance › Keys). This turns on summaries on captured pull requests and issues, the My Work brief,
  roadmap themes and Ask Trov. Your key pays for them. Without it, those features stay off.
- **GitHub App (repo signals without pasted tokens).** Register a GitHub App with the callback URL
  `https://<your host>/auth/callback` and the webhook URL `https://<your host>/webhook/github/app`.
  `docs/architecture/github-app.md` lists its permissions and events. Set `GITHUB_APP_SLUG` and the three
  `GITHUB_APP_*` secrets, or paste all four in Platform › Instance › Keys. Its client id and secret can be your GitHub
  sign-in credentials.
- **Sandboxes.** The `sandbox_*` MCP tools run on a second Worker, `trov-sandbox` (`workers/sandbox`), with your own
  [Daytona](https://daytona.io) key. Deploy that Worker first, then turn on the binding:

  ```sh
  pnpm run deploy:sandbox
  pnpm exec wrangler secret put DAYTONA_API_KEY -c workers/sandbox/wrangler.toml
  ```

  Uncomment the `[[services]]` block in `wrangler.self-host.toml` and run `pnpm run self-host:upgrade`. Keep that
  block commented out until `trov-sandbox` exists, or the deploy fails. Without the binding, the app shows no
  Sandboxes screen, tab or limit, and the MCP server lists no `sandbox_*` tool.

## The Claude Code plugin

The plugin in `plugins/trov` bundles the skills (`load-context`, `record-session`, `link`, `holds` and the rest) and
the hooks that deliver link notes and hold notices. Its `.mcp.json` names `https://trov.dev/mcp`, and its skills'
hooks call the plugin's own server (`plugin:trov:trov`), so the skills cannot simply be pointed at a server you add
with `claude mcp add`. Two ways to connect:

- **No plugin** (the default): `claude mcp add --transport http --scope user trov https://<your host>/mcp`. Every
  tool works. The skills and their hooks do not run, so add the snippet from `/docs/connect` › Tell your agent how
  to use Trov to your project's `AGENTS.md` or `CLAUDE.md`.
- **The plugin, from your fork.** In your fork, set `url` in `plugins/trov/.mcp.json` to `https://<your host>/mcp`,
  then in Claude Code run `/plugin marketplace add <your-github-user>/<your-fork>` and `/plugin install trov@trov`.
  Use one or the other, not both, or your agent sees every tool twice.

## Upgrading

```sh
git pull
pnpm install
pnpm run self-host:upgrade
```

The upgrade applies new migrations, rebuilds the web app with your instance's settings and deploys. It never
changes a secret. Before a big upgrade, note the time: D1 Time Travel can restore the database to any minute in
the last 30 days, or 7 on Workers Free (`pnpm exec wrangler d1 time-travel restore DB --timestamp=<time> -c wrangler.self-host.toml`).

## How it differs from trov.dev

- **No plans.** Every organization has Enterprise limits: unlimited seats and AI use, and 10 repositories and 10
  environments per organization, which keep the cron within its budget. There is no pricing, checkout or billing.
- **No marketing site.** Signed out, `/` is a sign-in screen with only the providers you set up (the
  [first-run page](#first-run) until there is one). `/pricing`,
  `/terms`, `/privacy` and `/refunds` go to `/`. You are the operator, so TrovLabs' terms do not apply. Publish your
  own if your users need them. The public docs at `/docs` and `llms.txt` name your instance and no plans.
- **You hold the keys.** Mail, AI, sandboxes and the GitHub App are off until you configure them, and their
  providers bill you directly.
- **It tells us nothing unless you turn it on.** See [What your instance can tell us](#what-your-instance-can-tell-us).
- **No visit counting.** trov.dev counts visits to its public pages with PostHog. Your instance does not, and sends
  PostHog nothing: the code is in the build, but sends only from `https://trov.dev`, never from a self-hosted copy.
- **You run it.** Backups (D1 Time Travel), the `TROV_KEK` copy, upgrades and the admin list are yours to manage.
- **Agents connect with `claude mcp add`.** The bundled Claude Code plugin is set up for trov.dev
  ([The Claude Code plugin](#the-claude-code-plugin)).
- **Limits come from you.** A refused call says to ask the instance's admin, who sets an organization's limits
  in Platform (its Plan section).

## Troubleshooting

- **"wrangler is not logged in"**: run `pnpm exec wrangler login`. If your login has several accounts, pass
  `--account-id`.
- **"already exist ... did not name them as this instance's"**: a database, bucket or Worker with the instance's
  name is already on the account. If it is yours from an earlier setup, answer yes, or pass `--use-existing` with
  `--yes`. Otherwise run setup again with another `--name`.
- **"Could not read the secrets of the Worker"**: setup changed nothing. List them with
  `pnpm exec wrangler secret list -c wrangler.self-host.toml`. If `TROV_KEK` is there, keep it.
- **"is the name of trov.dev's own Worker"** (or database, or bucket): an older setup wrote `trov` into
  `wrangler.self-host.toml`. Pick another instance name with `--name`, or edit `name`, `database_name` and
  `bucket_name` in that file to your own instance's.
- **The deploy asks for a workers.dev subdomain**: open Workers & Pages in the dashboard once, or pass `--origin`
  with a custom domain.
- **`/` shows "Finish setting up this Trov instance"**: a sign-in provider or `COOKIE_SECRET` is missing. The page
  says which, with the commands. See [First run](#first-run).
- **Sign-in sends you to an error page**: check that the callback URL on the OAuth app matches `PUBLIC_ORIGIN`
  exactly, including `https://`.
- **Nobody can open Platform**: set `TROV_ADMINS` to your email address or `github:<id>` (a plain login is
  ignored; `self-host:upgrade` converts one), run `pnpm run self-host:upgrade`, and sign in again. The Worker logs a
  `TROV_ADMINS: ignored` line for every entry it cannot use.
- **An invited person is told the instance isn't open**: with `TROV_SIGNUP_ALLOW` set, an invitation counts for 14
  days, and only for the email address it was sent to (as GitHub or Google has verified it) or, for a GitHub-login
  invitation, a GitHub account created before it was sent. Send a new invitation, preferably by email.
- **A `github-org:` member is refused**: GitHub only shows private membership to a token that may read it. With a
  GitHub OAuth App the person must grant the organization access when GitHub asks (an organization that restricts
  OAuth Apps must approve yours). With a GitHub App, give the App the "Members: read" organization permission and
  install it on that organization. Otherwise the member can make their membership public.
