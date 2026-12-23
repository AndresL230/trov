# Trov

**Everything you and your coding agents need, in one place.** Live at [trov.dev](https://trov.dev).
[See the demo](https://trov.dev/demo/): the app with an example organization, no account needed.

Trov is a web app and a remote MCP server for docs, tickets, roadmap, reviews, handoffs and deploys. It is for
solo developers and small teams who don't want to commit to a big org tool.

Your coding agents work in it too. An agent reads your docs, decisions and open work before it starts, and
records what shipped when you ask it to. When it wants to change a doc or record a decision, that is a
proposal: a person approves it before it becomes official, and every doc and decision an agent finds says whether
it is settled (`live`) or only proposed. Tickets, sprints, handoffs, artifacts and feed entries are written directly.

![An agent proposes a doc change in Trov, a person clicks Promote, and the doc is live](docs/media/trov-loop.gif)

## Connect your agent

You need a Trov account: sign in at [trov.dev](https://trov.dev) with GitHub or Google. There is a
[free plan](https://trov.dev/pricing). Then, in Claude Code, install the plugin (the MCP server and the skills
that use it):

```text
/plugin marketplace add AndresL230/trov
/plugin install trov@trov
```

Or add only the MCP server, from a shell:

```sh
claude mcp add --transport http --scope user trov https://trov.dev/mcp
```

Either way, run `/mcp`, pick `trov` and choose **Authenticate**. Your browser opens Trov; click **Allow**.

Claude Desktop, claude.ai, ChatGPT, Cursor, VS Code, Codex, Windsurf and other MCP clients connect to the same
address, `https://trov.dev/mcp`: [setup for each one](https://trov.dev/docs/connect).

More: [how Trov works](https://trov.dev/docs/concepts), [questions about data, code and agents](https://trov.dev/docs/faq),
[every MCP tool](https://trov.dev/docs/mcp-tools), [llms.txt](https://trov.dev/llms.txt).

## Run it locally

This repository is the whole product: one Cloudflare Worker (HTTP API, MCP endpoint at `/mcp`, webhooks,
crons) and the web app it serves. No GitHub, Google, Stripe or Cloudflare account is needed to run it on your
machine. You need git, Node 22.12 or later and pnpm 10 (`corepack enable` gives you the right pnpm; Node 25 and later
come without corepack, so use `npm install -g pnpm@10`), on macOS, Linux or WSL.

```sh
git clone --depth 1 https://github.com/AndresL230/trov
cd trov
pnpm install
pnpm dev
# then open http://localhost:8787/auth/dev/as
```

`pnpm dev` builds the web app, writes a local `.dev.vars`, applies the migrations to a local D1 database,
seeds a few example organizations and starts `wrangler dev`. The page at `/auth/dev/as` lets you sign in as
any seeded person. It works only on localhost. The first run takes about five minutes, most of it loading the
examples; it is ready when it prints `Ready on http://localhost:8787` (another port if 8787 is taken). Details:
[`docs/architecture/local-dev.md`](docs/architecture/local-dev.md).

Bug reports and ideas are welcome as issues. Trov does not take outside pull requests:
[`CONTRIBUTING.md`](CONTRIBUTING.md) says why.

## Self-hosting

You can run your own Trov on your own Cloudflare account: see [`SELF_HOSTING.md`](SELF_HOSTING.md). The plugin
points at trov.dev, so connect an agent to your own instance by URL:

```sh
claude mcp add --transport http trov https://<your host>/mcp
```

How trov.dev itself is deployed is in [`docs/deploying.md`](docs/deploying.md).

## How it works

Sign-in is GitHub or Google OAuth, open to anyone; a new person creates or joins an organization. Every
piece of data belongs to one organization. Knowledge an agent proposes (doc changes, decisions, feed entries)
goes through one gate (`src/consumer.ts`) that drops duplicates and refuses what it cannot place. Doc changes
and decisions then stay staged until a person promotes, ratifies or rejects them in the web app; MCP has no tool
for that. Feed entries are a log and appear at once. The database schema is the append-only D1 migrations in
`migrations/`.

A headless client can send a pasted token as `Authorization: Bearer trov_mcp_...` instead of signing in
through a browser. Tokens made before the product was renamed start with `canopy_mcp_` and still work.

The plugin lives in `plugins/trov/` and the marketplace manifest in `.claude-plugin/marketplace.json`. The
skill files are under `plugins/trov/skills/`; `.claude/skills/*` are symlinks into it. Check either with
`claude plugin validate <path>`. `server.json` is Trov's entry for the MCP registry.

Start with [`docs/README.md`](docs/README.md): a short architecture overview, a glossary, and an index of the
per-area references in `docs/architecture/`. Agents working in this repo should read
[`CLAUDE.md`](CLAUDE.md) and [`AGENTS.md`](AGENTS.md).

## License

Copyright (C) 2026 Andres Lopez. Trov is licensed under the GNU Affero General Public License v3.0
(`AGPL-3.0-only`); see [`LICENSE`](LICENSE). Third-party software it ships is listed in
[`THIRD-PARTY-NOTICES.txt`](THIRD-PARTY-NOTICES.txt).

The license covers the code, not the Trov name or logo (AGPL-3.0 section 7(e)). If you offer Trov to others as a
service or publish a changed version, use your own name: [`TRADEMARKS.md`](TRADEMARKS.md).
