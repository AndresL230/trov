# Contributing to Trov

Thanks for helping. This file covers setup, tests and what a pull request needs. For how the code fits
together, start with [`docs/README.md`](docs/README.md).

For anything larger than a small fix, open an issue first so we can agree on the approach before you write
the code.

## Setup

You need Node 22 and pnpm 10. `corepack enable` installs the pnpm version pinned in `package.json`.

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

Many contributors work with Claude Code or another agent. Point it at [`CLAUDE.md`](CLAUDE.md) (the rules
and where each area is documented) and [`AGENTS.md`](AGENTS.md). You are still responsible for what it
submits: read the diff before you open the pull request.

## Security

Do not open a public issue for a vulnerability. See [`SECURITY.md`](SECURITY.md).

## License

Trov is licensed under AGPL-3.0-only. By submitting a contribution you agree that it is licensed under the
same terms.

<!-- TODO(owner): confirm whether contributors must sign a CLA (keeps the option to dual-license) or a DCO
sign-off is enough, then replace this comment with the decision and a link. -->
**Contributor License Agreement:** to be confirmed. The maintainer will state here whether a CLA is
required before outside pull requests can be merged.
