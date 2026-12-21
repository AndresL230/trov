# Testing: the pool, the projects, the setup file

`pnpm test` is Vitest with `@cloudflare/vitest-pool-workers`: every test file runs inside workerd, with a real
Miniflare D1 (`DB`), a second empty one for migration tests (`MT_DB`), R2 and the `SANDBOX` stand-in
(`vitest.config.ts`). The seed and the "no network" rules are in CLAUDE.md › Conventions.

## Where a file's time goes

Measured on a 2-core machine, 2026-12-21, one file at a time:

| Step | Cost | Who pays |
| --- | --- | --- |
| a new Miniflare (workerd) for the file | under a second | every file with its own runtime |
| `import "cloudflare:test"` | about 4.5 s warm, 9 s cold | every database file: the plugin appends `import "<main>"` to the module, and `main` is `src/index.ts` (wrangler.toml), so the whole Worker is fetched and evaluated through the module runner |
| `import("../src/mcp")` in the setup file | about 1 s | every database file |
| the migrations | about 0.6 s (71 batches), 0.45 s (one batch) | every database file |
| the file's own imports | 1 to 2 s for a render test (web/src) | every file |

So per-file setup, not test bodies, was about 85 % of a run (CI, 2026-12-21: setup 2,832 s, tests 337 s).

## Projects

`vitest.config.ts` reads each test file's source and puts it in one of four projects. All four use the same plugin,
bindings and runtime; they differ in the setup file and in `isolate`.

| Project | Files | Setup file | `isolate` |
| --- | --- | --- | --- |
| `d1` | needs the database, no module mocks, no `MT_DB` | `test/apply-migrations.ts` | `false` |
| `d1-isolated` | needs the database, and mocks modules or uses `MT_DB` | `test/apply-migrations.ts` | `true` |
| `pure` | never reaches the pool's bindings, no module mocks | none | `false` |
| `pure-isolated` | never reaches the bindings, mocks modules | none | `true` |

- **Needs the database**: the file, or a file it imports by a relative path (followed through `test/helpers`,
  `scripts/` and so on, never `node_modules`), names `cloudflare:test` or `cloudflare:workers`. Nothing else reaches
  `env`, D1 or `SELF`: `src/` imports neither. A file misfiled as pure fails loudly (no tables); a file misfiled as
  needing the database only runs slower.
- **Mocks modules**: `vi.mock`, `vi.doMock`, `vi.unmock`, `vi.doUnmock` or `vi.resetModules`. With `isolate: false`
  Vitest does not reset its mocker between files, so a mock would reach the files after it in the same worker.
- **`MT_DB`**: nothing empties the second database between files; the files that use it build it themselves.

`isolate: false` means the files a Vitest worker is given share one Miniflare and one module graph: the Worker is
loaded once per worker, not once per file. Vitest still restores spies (`vi.restoreAllMocks`) and config after every
file; every file that stubs globals or fakes timers undoes it itself (`vi.unstubAllGlobals`, `vi.useRealTimers`).

`--shard` spreads the files of all four projects. `--project d1` (and so on) runs one.

## The setup file (`test/apply-migrations.ts`)

Before every database file:

1. In a shared runtime, every file after the first drops every trigger, view and table in `DB` (FTS tables before
   their shadow tables). D1's own `_cf_*` tables stay, as in a new database.
2. Every migration is applied in ONE batch and recorded in `d1_migrations`, as `applyD1Migrations` records them. A
   migration's own `PRAGMA defer_foreign_keys` pairs behave the same inside it. The tests that replay a migration
   step by step use `applyD1Migrations` on `MT_DB` and are unchanged.
3. `src/mcp.ts` is imported, so no test pays for it against its 5 s timeout (`env.md` › Bundle).
4. A `beforeEach` empties and re-seeds the data tables (`scripts/seed/reset.mjs`) and drops the instance keys'
   cache.

So every database file still starts on a `DB` that holds exactly what the migrations make, and every test on the
reset seed: the guarantee the suite always had. What a shared runtime does carry from one file to the next: module
state in `src/` and `web/src` (as it already did between the tests of one file), and objects in the R2 bucket (as
between tests; keys are content-addressed or carry the test's own ids).

Why the full wipe and not only the reset: `reset.mjs` restores what tests within one file disturb, but not
everything one file may leave for another. Run without the wipe, 124 files failed: `org_b`'s name changed by
`isolation.http` (the reset restores only `org_saplinglearn`'s), a reset that then failed on a foreign key, and
every test after it in that worker.

## Speed rules for a test

- A seed of many statements goes through `runStatements` (`test/helpers/db.ts`): a few hundred statements to a
  `db.batch`, re-run one at a time on failure so the error names the statement. One round trip per statement cost
  seconds per test (`seed-server-ai-e2e`: 12.7 s to 1.6 s).
- No real waiting. A retry, poll or backoff takes its wait as an injected function and the test passes a no-op
  (`workers/sandbox/src/index.ts` `handle(…, sleep)`: `sandbox-runner` 10.6 s to 0.03 s).
- A file that needs its own runtime only for a module mock costs about 5 s more than one that does not: prefer
  dependency injection to `vi.mock`.

## Measurements (2-core machine, 2026-12-21)

| Run | Before | After |
| --- | --- | --- |
| 41-file sample (every 12th file by CI duration) | 337 s | 92 s |
| whole suite, 490 files, 10,351 tests | about 67 min (sample, extrapolated) | 16 min (`d1` 596 s + the other three 353 s) |

## CI (`.github/workflows/ci.yml`)

Four test shards beside one typecheck-and-build job; `test` is the one check branch protection requires. Each shard
pays its install and, per worker and project, one cold load of the Worker (5 to 10 s), so more shards buy less now
that per-file setup is small.
