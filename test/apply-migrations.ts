import { env } from "cloudflare:test";
import { beforeEach } from "vitest";
import { RESET_STATEMENTS } from "../scripts/seed/reset.mjs";
import { resetInstanceKeysCache } from "../src/data/instance-keys";

// The setup file of the two database projects (vitest.config.ts, docs/architecture/testing.md › Projects). It runs
// before EVERY test file. In `d1-isolated` each file has its own Miniflare and so a new, empty DB. In `d1`
// (`isolate: false`) the files a Vitest worker is given share one Miniflare and one loaded Worker; DB would carry over
// from the file before, so each file after the first drops everything in it first. Either way a file starts on a DB
// that holds exactly what the migrations make: the per-file guarantee the suite always had, without paying for a new
// runtime and a fresh module graph per file.
type SharedRuntime = { files: number };
const runtime = ((globalThis as { __trovTestRuntime?: SharedRuntime }).__trovTestRuntime ??= { files: 0 });
if (runtime.files++ > 0) await wipe();

// Every migration in ONE batch (one round trip, one transaction), recorded in d1_migrations as applyD1Migrations
// records them. A migration's own PRAGMA defer_foreign_keys on / off pairs work the same inside the one batch. The
// tests that replay a migration step by step (the *.migration tests, migrations.multitenancy, self-host.clean-seed)
// still use applyD1Migrations on MT_DB.
await env.DB.batch([
  env.DB.prepare(`CREATE TABLE IF NOT EXISTS d1_migrations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT UNIQUE,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`),
  ...env.TEST_MIGRATIONS.flatMap((m) => [
    ...m.queries.map((q) => env.DB.prepare(q)),
    env.DB.prepare(`INSERT INTO d1_migrations (name) VALUES (?)`).bind(m.name),
  ]),
]);

/** Drop every trigger, view and table in DB (an FTS table before its shadow tables), as a new D1 would be. */
async function wipe(): Promise<void> {
  const objs = (await env.DB.prepare(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all<{ type: string; name: string; sql: string | null }>()).results;
  const virtual = objs.filter((o) => o.type === "table" && /VIRTUAL TABLE/i.test(o.sql ?? "")).map((o) => o.name);
  const shadow = (n: string) => virtual.some((v) => n.startsWith(`${v}_`));
  await env.DB.batch([
    env.DB.prepare("PRAGMA defer_foreign_keys = true"),
    ...objs.filter((o) => o.type === "trigger").map((o) => env.DB.prepare(`DROP TRIGGER IF EXISTS "${o.name}"`)),
    ...objs.filter((o) => o.type === "view").map((o) => env.DB.prepare(`DROP VIEW IF EXISTS "${o.name}"`)),
    ...virtual.map((v) => env.DB.prepare(`DROP TABLE IF EXISTS "${v}"`)),
    ...objs.filter((o) => o.type === "table" && !virtual.includes(o.name) && !shadow(o.name)).reverse()
      .map((o) => env.DB.prepare(`DROP TABLE IF EXISTS "${o.name}"`)),
    env.DB.prepare("PRAGMA defer_foreign_keys = false"),
  ]);
}

// src/index.ts imports src/mcp.ts DYNAMICALLY, on the first /mcp request (docs/architecture/env.md › Bundle).
// In this pool a dynamic import is fetched and evaluated through the module runner when it first runs — seconds,
// inside whichever test sends the file's first /mcp call, against its 5 s timeout. Loading it here, outside every
// test, is what the static import used to do (in `d1` only a worker's first file pays; the rest find it loaded).
await import("../src/mcp");

beforeEach(async () => {
  // The canonical data-table reset lives in scripts/seed/reset.mjs, shared by
  // this harness and the dev seed loader (FK-safe delete order + people
  // re-seed). Truncates all user-writable data tables, preserving vocabulary
  // tables (sections, tags) that were seeded by the migration.
  await env.DB.exec(RESET_STATEMENTS.join("; ") + ";");
  // The instance keys' isolate cache (src/data/instance-keys.ts) holds what the store gave for 60 s: the tables were
  // just emptied, so it is too.
  resetInstanceKeysCache();
});
