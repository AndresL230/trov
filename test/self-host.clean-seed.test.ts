/**
 * scripts/self-host/clean-seed.sql against REAL workerd D1: `MT_DB` (the second, empty database of vitest.config.ts)
 * is wiped and given every migration, as a fresh self-hosted install would be, then the file. The assertions are its
 * header's claims: a fresh database loses the SaplingLearn seed (org, repo, saplinglearn.com environments, the Sapling
 * team's logins) so the health cron has nothing to ping, a re-run is a no-op, and an org anyone has joined or written
 * to is left exactly as it is. It also fails when a migration adds an org table the file does not clear.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { env, applyD1Migrations } from "cloudflare:test";
import type { Env } from "../src/env";
import { platform } from "../src/data/context";
import { listEnvUnits } from "../src/platform/jobs";
import cleanSeed from "../scripts/self-host/clean-seed.sql?raw";

const db = () => env.MT_DB;
const q = async <T>(sql: string, ...p: unknown[]) => (await db().prepare(sql).bind(...p).all<T>()).results;

/** The file's statements: comment lines dropped, split at each `;` that ends a line. */
const STATEMENTS = cleanSeed.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n")
  .split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
const clean = () => db().batch(STATEMENTS.map((s) => db().prepare(s)));

/** The step 1 guard tables: never deleted from, and empty for the org whenever it is marked. */
const GUARD_TABLES = ["memberships", "org_invites", "docs", "feed", "tickets", "mcp_tokens", "oauth_grants", "oauth_codes"];
const SEED_TEXT = /sapling|andresl230|jose-gael-cruz-lopez|lpcooper-arch|darkest-teddy|76bb36e5|dd058398|c67bfc38/i;

/** Drop everything in MT_DB (as test/spaces.migration.test.ts does, newest table first). */
async function wipe(): Promise<void> {
  const objs = (await db().prepare(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all<{ type: string; name: string; sql: string | null }>()).results;
  if (!objs.length) return;
  const triggers = objs.filter((o) => o.type === "trigger").map((o) => `DROP TRIGGER IF EXISTS "${o.name}"`);
  const virtual = objs.filter((o) => o.type === "table" && /VIRTUAL TABLE/i.test(o.sql ?? "")).map((o) => o.name);
  const shadow = (n: string) => virtual.some((v) => n.startsWith(`${v}_`));
  const tables = objs.filter((o) => o.type === "table" && !virtual.includes(o.name) && !shadow(o.name)).reverse().map((o) => `DROP TABLE IF EXISTS "${o.name}"`);
  await db().batch([
    db().prepare("PRAGMA defer_foreign_keys = true"),
    ...triggers.map((s) => db().prepare(s)),
    ...virtual.map((v) => db().prepare(`DROP TABLE IF EXISTS "${v}"`)),
    ...tables.map((s) => db().prepare(s)),
    db().prepare("PRAGMA defer_foreign_keys = false"),
  ]);
}

/** Every plain table (no FTS index or its shadow tables, no D1 bookkeeping). */
async function plainTables(): Promise<string[]> {
  const objs = await q<{ name: string; sql: string | null }>(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'`);
  const virtual = objs.filter((o) => /VIRTUAL TABLE/i.test(o.sql ?? "")).map((o) => o.name);
  return objs.map((o) => o.name).filter((n) => !virtual.includes(n) && !virtual.some((v) => n.startsWith(`${v}_`)));
}

/** Every row, in any plain table, holding text from the SaplingLearn seed. */
async function seedRows(): Promise<string[]> {
  const hits: string[] = [];
  for (const t of await plainTables()) {
    for (const row of await q<Record<string, unknown>>(`SELECT * FROM "${t}"`)) {
      if (Object.values(row).some((v) => typeof v === "string" && SEED_TEXT.test(v))) hits.push(`${t}: ${JSON.stringify(row)}`);
    }
  }
  return hits;
}

const mtEnv = () => ({ ...env, DB: env.MT_DB }) as unknown as Env;

beforeEach(async () => {
  await wipe();
  await applyD1Migrations(db(), env.TEST_MIGRATIONS);
});

describe("scripts/self-host/clean-seed.sql", () => {
  it("a fresh database has the SaplingLearn seed before it, none after it, and no superadmin either way", async () => {
    expect(await q(`SELECT id, created_by FROM orgs`)).toEqual([{ id: "org_saplinglearn", created_by: "migration" }]);
    expect(await listEnvUnits(platform(mtEnv(), "test"))).toHaveLength(2); // the health cron would ping saplinglearn.com
    expect((await seedRows()).length).toBeGreaterThan(0);
    expect(await q(`SELECT person FROM platform_admins`)).toEqual([]); // 0042's superadmin seed matches no person here

    await clean();

    expect(await q(`SELECT id FROM orgs`)).toEqual([]);
    expect(await listEnvUnits(platform(mtEnv(), "test"))).toEqual([]);
    expect(await seedRows()).toEqual([]);
    expect(await q(`SELECT person FROM platform_admins`)).toEqual([]);
    expect(await q(`PRAGMA foreign_key_check`)).toEqual([]);
  });

  it("its header command names the self-host config, and warns what leaving it out targets", () => {
    expect(cleanSeed).toMatch(/^-- {3}pnpm exec wrangler d1 execute DB --remote --file scripts\/self-host\/clean-seed\.sql -c wrangler\.self-host\.toml$/m);
    expect(cleanSeed).toMatch(/ALWAYS pass `-c wrangler\.self-host\.toml`[\s\S]*PRODUCTION's database/);
    expect(STATEMENTS[0]).toContain("NOT EXISTS (SELECT 1 FROM identities)");
  });

  it("is a no-op when run again", async () => {
    await clean();
    await clean();
    expect(await q(`SELECT id FROM orgs`)).toEqual([]);
  });

  it.each([
    ["a member", [
      `INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('owner', 'Owner', 'moss', 't', 't')`,
      `INSERT INTO memberships (org_id, user_id, role, created_at, created_by) VALUES ('org_saplinglearn', 'owner', 'owner', 't', 't')`,
    ]],
    ["a doc and no member", [
      `INSERT INTO docs (org_id, slug, section, title, body, current_version, updated_at, updated_by, space, owner) VALUES ('org_saplinglearn', 'd', 'reference', 'D', 'b', 1, 't', 'x', 'engineering', 'x')`,
    ]],
    // Untouched itself, but someone has signed in to this database: never a fresh install.
    ["nothing of its own, on a database someone has signed in to", [
      `INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('visitor', 'Visitor', 'moss', 't', 't')`,
      `INSERT INTO identities (provider, subject, label, person, linked_at, linked_by) VALUES ('github', 'visitor', 'visitor', 'visitor', 't', 't')`,
    ]],
  ])("leaves an org with %s exactly as it is", async (_label, setup) => {
    await db().batch(setup.map((s) => db().prepare(s)));
    const before = await seedRows();
    await clean();
    expect(await q(`SELECT id, created_by FROM orgs`)).toEqual([{ id: "org_saplinglearn", created_by: "migration" }]);
    expect(await seedRows()).toEqual(before);
    expect(await listEnvUnits(platform(mtEnv(), "test"))).toHaveLength(2);
  });

  it("clears every table with an org_id column (a new org table must be added to step 2)", async () => {
    const withOrg: string[] = [];
    for (const t of await plainTables()) {
      if ((await q<{ name: string }>(`SELECT name FROM pragma_table_info(?)`, t)).some((c) => c.name === "org_id")) withOrg.push(t);
    }
    const deleted = [...cleanSeed.matchAll(/^DELETE FROM (\w+) WHERE org_id IN/gm)].map((m) => m[1]);
    expect(withOrg.filter((t) => !GUARD_TABLES.includes(t) && !deleted.includes(t))).toEqual([]);
    expect(deleted.filter((t) => GUARD_TABLES.includes(t))).toEqual([]);
  });
});
