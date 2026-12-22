# Trov

Trov is shared working memory for a software team and its coding agents. Agents load the team's docs,
decisions and open work over MCP before they start, and record what they shipped when they finish. Nothing
an agent writes becomes official on its own: it is staged, and a person approves it in the web app. The
hosted service is at [trov.dev](https://trov.dev). This repository is the whole product: one Cloudflare
Worker (HTTP API, MCP endpoint at `/mcp`, webhooks, crons) and the single-page web app it serves.

![The Review screen: an agent's proposed doc change waiting for a person to promote or reject it](web/public/guide/review-light-1720.webp)

## Quick start (local, no accounts)

You need Node 22.12 or later and pnpm 10 (`corepack enable` gives you the right pnpm).

```sh
pnpm install
pnpm dev
# then open http://localhost:8787/auth/dev/as
```

`pnpm dev` builds the web app, writes a local `.dev.vars`, applies the migrations to a local D1 database,
seeds a few example organizations and starts `wrangler dev`. The page at `/auth/dev/as` lets you sign in as
any seeded person. It works only on localhost. No GitHub, Google, Stripe or Cloudflare account is needed.
The first run takes a couple of minutes. Details: [`docs/architecture/local-dev.md`](docs/architecture/local-dev.md).

Bug reports and ideas are welcome as issues. Trov does not take outside pull requests:
[`CONTRIBUTING.md`](CONTRIBUTING.md) says why.

## Self-hosting

See [`SELF_HOSTING.md`](SELF_HOSTING.md). How trov.dev itself is deployed is in
[`docs/deploying.md`](docs/deploying.md).

## Connect an agent

Trov speaks MCP. In Claude Code, install the Trov plugin from this repository:

```text
/plugin marketplace add AndresL230/trov
/plugin install trov@trov
```

Then run `/mcp`, pick `trov` and choose **Authenticate**. Your browser opens Trov; sign in and click
**Allow**. The plugin wires up the MCP server and three skills: `trov` (the map and the `query` reference),
`load-context` (read what the team knows before working) and `record-session` (stage what a session
shipped, only when asked).

The plugin points at `https://trov.dev/mcp`. For your own deployment, or a client without plugins, add the
server by URL and sign in through the browser the same way:

```sh
claude mcp add --transport http trov https://<your host>/mcp
```

A headless client can send a pasted token as `Authorization: Bearer trov_mcp_...` instead. Tokens made
before the rename start with `canopy_mcp_` and still work.

Maintainers: the plugin lives in `plugins/trov/` and the marketplace manifest in
`.claude-plugin/marketplace.json`. The skill files are under `plugins/trov/skills/`; `.claude/skills/*` are
symlinks into it. Check either with `claude plugin validate <path>`.

## How it works

Sign-in is GitHub or Google OAuth, open to anyone; a new person creates or joins an organization. Every
piece of data belongs to one organization. Agent writes go through one gate (`src/consumer.ts`) that drops
duplicates and refuses what it cannot place. Doc changes and decisions stay staged until a person promotes,
ratifies or rejects them in the web app; MCP has no tool for that. The database schema is 70
append-only D1 migrations in `migrations/`.

Start with [`docs/README.md`](docs/README.md): a short architecture overview, a glossary, and an index of the
per-area references in `docs/architecture/`. Agents working in this repo should read
[`CLAUDE.md`](CLAUDE.md) and [`AGENTS.md`](AGENTS.md).

## License

Copyright (C) 2026 Andres Lopez. Trov is licensed under the GNU Affero General Public License v3.0
(`AGPL-3.0-only`); see [`LICENSE`](LICENSE). Third-party software it ships is listed in
[`THIRD-PARTY-NOTICES.txt`](THIRD-PARTY-NOTICES.txt).

The license covers the code, not the Trov name or logo (AGPL-3.0 section 7(e)). If you offer Trov to others as a
service or publish a changed version, use your own name: [`TRADEMARKS.md`](TRADEMARKS.md).
