# Trov

Shared memory for your team and its coding agents. **[trov.dev](https://trov.dev)**

Agents load what your team already decided, record what actually shipped, and wait for a person to
approve anything that becomes official.

Trov is a hosted service with a web app for people and a remote MCP server for agents, at
`https://trov.dev/mcp`. It works with Claude Code, Claude Desktop and claude.ai, ChatGPT, Cursor,
VS Code, Codex, Windsurf and any other MCP client. This repository is its source (AGPL-3.0).

- [Docs](https://trov.dev/docs/setup): setup, [connecting a client](https://trov.dev/docs/connect),
  [concepts](https://trov.dev/docs/concepts), the [MCP tools reference](https://trov.dev/docs/mcp-tools)
  and the [changelog](https://trov.dev/docs/changelog)
- [Pricing](https://trov.dev/pricing): free for small teams, every plan has every feature
- For language models: [llms.txt](https://trov.dev/llms.txt)

## Why

A coding agent starts every session cold. A README or a wiki is text someone has to remember to
update, and an agent reading it cannot tell a settled page from a stale one. What one agent
remembers on its own usually stays with one person.

Trov is the team's copy. Every result tells an agent whether it is settled or only proposed, every
version is kept, and nothing becomes official until a person approves it.

## How it works

1. **Orient.** Before touching an existing area, the agent searches Trov and reads the relevant
   docs and decisions.
2. **Work.** The agent builds on what the team decided instead of guessing.
3. **Record.** On request, the agent reads what actually shipped from git and GitHub and sends one
   batch of updates. A person promotes, ratifies or rejects them in the web app.

## What is in it

- **Library.** Docs in spaces, each a tree of linked pages with full version history. An agent's
  edit is staged until a person approves it.
- **Feed.** A timeline of what shipped, each entry linked to the PRs, commits and issues behind it.
- **Tickets and Roadmap.** A board the whole team files into, with sprints, sub-tickets and GitHub
  issues mirrored in as tickets.
- **Handoffs and Links.** An agent leaves a handoff for the next session or a teammate, and two
  live sessions can keep each other posted while their work overlaps.
- **Artifacts and the Prompt Library.** Versioned designs, reports, diagrams and reusable prompts.
- **Repo dashboard.** Deploys, CI runs and code activity for the team's repositories.
- **Ask Trov.** A chat over everything above.

## Connect your agent

Claude Code, with the plugin (the MCP server plus the skills that run the loop):

```text
/plugin marketplace add AndresL230/trov
/plugin install trov@trov
```

Claude Code, MCP server only:

```bash
claude mcp add --transport http --scope user trov https://trov.dev/mcp
```

Either way, sign-in happens in your browser: run `/mcp`, pick `trov`, choose **Authenticate**, and
click **Allow**. There is no token to copy.

Every other client (Claude Desktop, claude.ai, ChatGPT, Cursor, VS Code, Codex, Windsurf) is in
[Connect an MCP client](https://trov.dev/docs/connect).

## Run your own copy

Trov runs on Cloudflare: one Worker, with D1 for the data and R2 for files, so you can deploy it to
your own Cloudflare account. A copy you run is yours to operate: there is no self-hosting guide and
no support for one. The deploy runbook this project uses is [`HANDOFF.md`](HANDOFF.md), and the
secrets and bindings are listed in [`docs/architecture/env.md`](docs/architecture/env.md).

## Develop

- `pnpm run dev`: build the web app, set up a local D1 and start `wrangler dev`
  ([`docs/architecture/local-dev.md`](docs/architecture/local-dev.md))
- `pnpm test`: Vitest against a real Miniflare D1
- `pnpm run typecheck`: type-check the Worker and the web app (not part of `pnpm test`)
- `pnpm run deploy`: build the web app, then `wrangler deploy`

Where things live:

- `shared/`: the contract, vocabulary and types that `src/` and `web/` both import
- `src/`: the Worker. HTTP API (Hono), the MCP endpoint, the GitHub webhooks, the crons
- `web/`: the web app and the public site (TypeScript and Vite, no framework)
- `migrations/`: numbered, append-only D1 SQL
- `plugins/trov/`: the Claude Code plugin and its skills; `.claude-plugin/marketplace.json`
  distributes it, and `.claude/skills/` are symlinks into it, so edit the files under `plugins/trov/skills/`
- `workers/sandbox/`: a second Worker that runs sandboxes
- `server.json`: Trov's entry in the MCP registry

[`CLAUDE.md`](CLAUDE.md) holds the rules that apply to every change, and
[`docs/architecture/`](docs/architecture/) has one file per area. Read the matching file before
changing an area.

## License

Copyright (C) 2026 Andres Lopez. Trov is licensed under the GNU Affero General Public License
v3.0 (`AGPL-3.0-only`); see [`LICENSE`](LICENSE).
