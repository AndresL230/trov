# Contributing to Trov

Trov is open source, but it does not take outside code. Bug reports and ideas are welcome.

- **Found a bug or want a feature?** [Open an issue](https://github.com/AndresL230/trov/issues/new/choose).
- **Found a security problem?** Report it privately. See [`SECURITY.md`](SECURITY.md).
- **Want to change the code?** Fork it. The AGPL-3.0 lets you run and change your own copy
  ([`SELF_HOSTING.md`](SELF_HOSTING.md)). If you share your version, see [`TRADEMARKS.md`](TRADEMARKS.md) for the name.

**Why no pull requests?** Trov is small and maintained by one person. Writing all of the code keeps its
ownership simple, with no agreement for anyone to sign. Please don't paste code into an issue for us to use;
describe the problem instead.

The rest of this file is for anyone working on the code, in this repository or a fork. For how it fits
together, start with [`docs/README.md`](docs/README.md).

## Setup

You need Node 22.12 or later and pnpm 10. `corepack enable` installs the pnpm version pinned in `package.json`.

```sh
pnpm install
pnpm dev
```

`pnpm dev` builds the web app, creates `.dev.vars` from `.dev.vars.example`, applies the migrations to a local
D1 database, seeds example organizations and starts `wrangler dev` on http://localhost:8787. A web change is
live on a plain reload. No external account is needed.

- Sign in as any seeded person at http://localhost:8787/auth/dev/as, or print a sign-in link with
  `pnpm run dev:as <handle>`. This works only on localhost.
- `pnpm run seed --list` shows the scenarios (a busy team, an empty org, an org at its plan limits, and
  more). `pnpm run dev:seeded` reseeds all of them. Details: [`docs/architecture/local-dev.md`](docs/architecture/local-dev.md).
- Stand-ins for Stripe, GitHub and Anthropic are described in `.dev.vars.example`.
- Never run `pnpm run build:web` while `wrangler dev` is running: it empties `web/dist`.
- `pnpm dev` uses POSIX shell syntax. On Windows, use WSL.
- Set `WRANGLER_SEND_METRICS=false` if you do not want Wrangler to send telemetry.

## Tests and checks

```sh
pnpm exec vitest run test/<file>.test.ts   # one file: what you will run most
pnpm test                                  # the full suite (slow: several hundred files)
pnpm run typecheck                         # NOT part of pnpm test; run it too
pnpm run check                             # typecheck + web build
```

Tests run against a real local D1 (Miniflare). They never touch the network: GitHub, Anthropic and other
clients are injected, so stub them at the `Response` level. If you add a table, add it to the test seed
(`scripts/seed/reset.mjs`).

CI runs typecheck, the full suite and the web build on every pull request. It must be green.

There is no formatter or linter yet. Match the style of the file you are editing.

## Rules that apply to every change

These come from [`CLAUDE.md`](CLAUDE.md), which lists all of them. The most common ones:

- **Never edit, rename or renumber a migration that is already on `main`.** Production records migrations by
  file name, so a changed file is never re-applied and a renamed one is applied twice. Fix forward with a new
  numbered file in `migrations/`. A new migration must be additive (a new table, a nullable column, a column
  with a default), safe beside the Worker already running, and its header must say how to undo it by hand.
- **Agent writes go through the gate** (`src/consumer.ts`). Promote, ratify, reject and deletes are
  cookie routes for people, never MCP tools.
- **Every tenant query binds the org.** D1 is reached only through `src/data/`. A new table with an `org_id`
  or a handle column goes in `ORG_TABLES` / `HANDLE_COLUMNS`.
- **Secrets never reach logs or responses.**

## Pull requests

- Keep a pull request to one change. Say what it does and why, and how you tested it.
- Add or update tests for the behavior you changed.
- Update the matching file in `docs/architecture/` in the same pull request when you change how an area
  works. `CLAUDE.md` has the table of which file covers which code.
- A user-visible change adds ONE patch line to the top entry of `web/src/releases.ts`, in product words,
  ending with the PR number, like `(#123)`. Add an `ops` line only for a migration, secret, var, cron or
  plugin version. The file's header explains the format; `test/releases.test.ts` checks the limits.
- Do not commit secrets, `.dev.vars`, database dumps or screenshots of real data.

## Using a coding agent

If you work with Claude Code or another agent, point it at [`CLAUDE.md`](CLAUDE.md) (the rules
and where each area is documented) and [`AGENTS.md`](AGENTS.md). You are still responsible for what it
submits: read the diff before you open the pull request.

## License

Trov is licensed under AGPL-3.0-only ([`LICENSE`](LICENSE)). The name and logo are covered by
[`TRADEMARKS.md`](TRADEMARKS.md).
