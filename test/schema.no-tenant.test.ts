/**
 * NOTHING IN THE SCHEMA NAMES A TENANT (migrations/0097_no_tenant_defaults, docs/architecture/data-layer.md › No tenant
 * in the schema). Trov is multi-tenant and self-hostable: a column DEFAULT that names an org id or an owner/repo files
 * every row that forgets it under one tenant (0042 did both, and a captured row of another org was filed under the
 * first org's repository). Against REAL workerd D1: `MT_DB` (the second, empty database of vitest.config.ts) is wiped
 * and given the migrations, as a fresh self-hosted install would be.
 *
 *   · no column DEFAULT, in any table after every migration, is an 'org_…' id or an 'owner/repo' literal;
 *   · every org_id, in every table, REFERENCES orgs(id), and only a connection that follows the repository (and its
 *     code) or a platform-wide audit line may name no org — as NULL, never '';
 *   · a fresh database ends with no organization, no row of the one 0042 seeds, and nothing for the cron to ping;
 *   · 0097 leaves that org exactly as it is the moment anyone joined, was invited to or wrote to it;
 *   · its rebuilds keep every row, rowid and AUTOINCREMENT counter, and a row that names no org is refused.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { env, applyD1Migrations } from "cloudflare:test";
import type { Env } from "../src/env";
import { platform } from "../src/data/context";
import { listEnvUnits } from "../src/platform/jobs";
import migration from "../migrations/0097_no_tenant_defaults.sql?raw";

const db = () => env.MT_DB;
const q = async <T>(sql: string, ...p: unknown[]) => (await db().prepare(sql).bind(...p).all<T>()).results;
const exec = (stmts: string[]) => db().batch(stmts.map((s) => db().prepare(s)));
const mtEnv = () => ({ ...env, DB: env.MT_DB }) as unknown as Env;

const NAME = "0097_no_tenant_defaults";
const before = () => env.TEST_MIGRATIONS.filter((m) => m.name < NAME);
const SEED_ORG = "org_saplinglearn";

/** Drop everything in MT_DB (as test/spaces.migration.test.ts does, newest table first). */
async function wipe(): Promise<void> {
  const objs = await q<{ type: string; name: string; sql: string | null }>(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`);
  if (!objs.length) return;
  const triggers = objs.filter((o) => o.type === "trigger").map((o) => `DROP TRIGGER IF EXISTS "${o.name}"`);
  const virtual = objs.filter((o) => o.type === "table" && /VIRTUAL TABLE/i.test(o.sql ?? "")).map((o) => o.name);
  const shadow = (n: string) => virtual.some((v) => n.startsWith(`${v}_`));
  const tables = objs.filter((o) => o.type === "table" && !virtual.includes(o.name) && !shadow(o.name)).reverse().map((o) => `DROP TABLE IF EXISTS "${o.name}"`);
  await exec(["PRAGMA defer_foreign_keys = true", ...triggers, ...virtual.map((v) => `DROP TABLE IF EXISTS "${v}"`), ...tables, "PRAGMA defer_foreign_keys = false"]);
}

/** Every plain table (no FTS index or its shadow tables, no D1 bookkeeping). */
async function plainTables(): Promise<string[]> {
  const objs = await q<{ name: string; sql: string | null }>(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'`);
  const virtual = objs.filter((o) => /VIRTUAL TABLE/i.test(o.sql ?? "")).map((o) => o.name);
  return objs.map((o) => o.name).filter((n) => !virtual.includes(n) && !virtual.some((v) => n.startsWith(`${v}_`)));
}
const orgTables = async () => {
  const out: string[] = [];
  for (const t of await plainTables()) if ((await q<{ name: string }>(`SELECT name FROM pragma_table_info(?)`, t)).some((c) => c.name === "org_id")) out.push(t);
  return out;
};

/** A string-literal DEFAULT that names a tenant: an org id ('org_…') or a repository ('owner/repo'). An IANA time zone
 *  ('America/New_York', notification_settings.timezone) has the same shape and names no one. */
const TIME_ZONE = /^'(Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)\/[A-Za-z_+-]+'$/;
const namesTenant = (dflt: string | null): boolean =>
  dflt !== null && (/^'org_[A-Za-z0-9_-]*'$/i.test(dflt) || (/^'[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+'$/.test(dflt) && !TIME_ZONE.test(dflt)));

beforeEach(async () => { await wipe(); });

describe("no column DEFAULT names a tenant", () => {
  it("the rule itself: an org id and an owner/repo are caught; a path, a JSON array, a time zone and a word are not", () => {
    expect(["'org_saplinglearn'", "'org_b'", "'SaplingLearn/sapling'", "'acme/widgets'"].map(namesTenant)).toEqual([true, true, true, true]);
    expect(["'/'", `'["/"]'`, "'America/New_York'", "'org'", "'canopy'", "0", "NULL", null].map(namesTenant)).toEqual([false, false, false, false, false, false, false, false]);
  });

  it("after every migration, in every table", async () => {
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    const hits: string[] = [];
    for (const t of await plainTables()) {
      for (const c of await q<{ name: string; dflt_value: string | null }>(`SELECT name, dflt_value FROM pragma_table_info(?)`, t)) {
        if (namesTenant(c.dflt_value) || /sapling/i.test(c.dflt_value ?? "")) hits.push(`${t}.${c.name} DEFAULT ${c.dflt_value}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("before 0097 they did — the 41 org_id and 4 repo columns it rebuilds (the rule would have caught them)", async () => {
    await applyD1Migrations(db(), before());
    const hits: string[] = [];
    for (const t of await plainTables()) {
      for (const c of await q<{ name: string; dflt_value: string | null }>(`SELECT name, dflt_value FROM pragma_table_info(?)`, t)) if (namesTenant(c.dflt_value)) hits.push(`${t}.${c.name}`);
    }
    expect(hits.filter((h) => h.endsWith(".org_id"))).toHaveLength(41);
    expect(hits.filter((h) => h.endsWith(".repo")).sort()).toEqual(["events.repo", "issue_summaries.repo", "pr_summaries.repo", "repo_events.repo"]);
  });

  it("every org_id REFERENCES orgs(id); NULL (no org) only where a row can belong to none", async () => {
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    const missing: string[] = [];
    const nullable: string[] = [];
    for (const t of await orgTables()) {
      const fks = await q<{ table: string; from: string; to: string }>(`SELECT "table", "from", "to" FROM pragma_foreign_key_list(?)`, t);
      if (!fks.some((f) => f.from === "org_id" && f.table === "orgs" && f.to === "id")) missing.push(t);
      if ((await q<{ notnull: number }>(`SELECT "notnull" FROM pragma_table_info(?) WHERE name = 'org_id'`, t))[0].notnull === 0) nullable.push(t);
    }
    expect(missing).toEqual([]);
    // A `repo` connection and its code (src/auth/oauth.ts NO_ORG) and an instance-wide audit line belong to no org.
    expect(nullable.sort()).toEqual(["oauth_codes", "oauth_grants", "org_admin_audit"]);
  });

  it("the file stays under D1's 100 KB request limit", () => {
    expect(new TextEncoder().encode(migration).length).toBeLessThan(100_000);
  });
});

describe("the org 0042 seeds", () => {
  it("is gone from a fresh database, with every row of it: nothing for the health cron to ping", async () => {
    await applyD1Migrations(db(), before());
    expect(await q(`SELECT id FROM orgs`)).toEqual([{ id: SEED_ORG }]);
    expect(await listEnvUnits(platform(mtEnv(), "test"))).toHaveLength(2);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    expect(await q(`SELECT id FROM orgs`)).toEqual([]);
    expect(await listEnvUnits(platform(mtEnv(), "test"))).toEqual([]);
    const left: string[] = [];
    for (const t of await orgTables()) if ((await q<{ n: number }>(`SELECT COUNT(*) AS n FROM "${t}" WHERE org_id = ?`, SEED_ORG))[0].n) left.push(t);
    expect(left).toEqual([]);
    expect(await q(`PRAGMA foreign_key_check`)).toEqual([]);
  });

  it.each([
    ["a member", [
      `INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('owner', 'Owner', 'moss', 't', 't')`,
      `INSERT INTO memberships (org_id, user_id, role, created_at, created_by) VALUES ('${SEED_ORG}', 'owner', 'owner', 't', 't')`,
    ]],
    ["a pending invite and nothing else", [
      `INSERT INTO org_invites (org_id, github_login, role, invited_by, created_at) VALUES ('${SEED_ORG}', 'someone', 'member', 'x', 't')`,
    ]],
    ["a doc and no member", [
      `INSERT INTO docs (org_id, slug, section, title, body, current_version, updated_at, updated_by, space, owner) VALUES ('${SEED_ORG}', 'd', 'reference', 'D', 'b', 1, 't', 'x', 'engineering', 'x')`,
    ]],
    ["a captured event and no member", [
      `INSERT INTO events (org_id, repo, semantic_key, event_type, ref_number, subject_login, raw, provenance, recorded_at, recorded_by) VALUES ('${SEED_ORG}', 'SaplingLearn/sapling', 'gh:pr:1:merged', 'pr_merged', 1, 'x', '{}', 'webhook', 't', 'x')`,
    ]],
    ["a ticket number ever issued (the ticket since deleted)", [
      `UPDATE org_counters SET value = 3 WHERE org_id = '${SEED_ORG}' AND name = 'ticket'`,
    ]],
  ])("is left exactly as it is with %s", async (_label, setup) => {
    await applyD1Migrations(db(), before());
    await exec(setup);
    const seeded = async () => {
      const out: Record<string, number> = {};
      for (const t of await orgTables()) out[t] = (await q<{ n: number }>(`SELECT COUNT(*) AS n FROM "${t}" WHERE org_id = ?`, SEED_ORG))[0].n;
      return out;
    };
    const was = await seeded();
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    expect(await q(`SELECT id, slug, created_by FROM orgs`)).toEqual([{ id: SEED_ORG, slug: "saplinglearn", created_by: "migration" }]);
    expect(await seeded()).toEqual(was);
    expect(await listEnvUnits(platform(mtEnv(), "test"))).toHaveLength(2);
  });

  it("is probed in every org table that existed when 0097 runs (the ten it seeds are what is deleted)", async () => {
    await applyD1Migrations(db(), before());
    const probed = [...migration.matchAll(/EXISTS \(SELECT 1 FROM (\w+) WHERE org_id = orgs\.id/g)].map((m) => m[1]);
    const deleted = [...migration.matchAll(/^DELETE FROM (\w+) WHERE org_id IN \(SELECT id FROM orgs/gm)].map((m) => m[1]);
    expect(deleted.sort()).toEqual(["doc_spaces", "identity_tasks", "notification_settings", "org_counters", "org_environment_parts",
      "org_environments", "org_repos", "org_tags", "plan", "repo_apps"]);
    expect((await orgTables()).filter((t) => !probed.includes(t) && !deleted.includes(t))).toEqual([]);
  });
});

describe("the rebuilds", () => {
  const SETUP = [
    `INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('ann', 'Ann', 'moss', 't', 't')`,
    `INSERT INTO orgs (id, slug, name, created_at, created_by) VALUES ('org_two', 'two', 'Two', 't', 'ann')`,
    `INSERT INTO memberships (org_id, user_id, role, created_at, created_by) VALUES ('org_two', 'ann', 'owner', 't', 't')`,
    `INSERT INTO tickets (org_id, title, requester, created_at, updated_at) VALUES ('org_two', 'one', 'ann', 't', 't'), ('org_two', 'two', 'ann', 't', 't'), ('org_two', 'three', 'ann', 't', 't')`,
    `DELETE FROM tickets WHERE title = 'three'`,
    `INSERT INTO ticket_assignees (org_id, ticket_id, login) VALUES ('org_two', 1, 'ann')`,
    `INSERT INTO ticket_comments (org_id, ticket_id, author, body, created_at) VALUES ('org_two', 2, 'ann', 'hi', 't')`,
    `INSERT INTO events (org_id, repo, semantic_key, event_type, ref_number, subject_login, raw, provenance, recorded_at, recorded_by) VALUES ('org_two', 'two/app', 'gh:pr:7:merged', 'pr_merged', 7, 'ann', '{}', 'webhook', 't', 'ann')`,
    `INSERT INTO pr_summaries (org_id, repo, semantic_key, pr_number, model, created_at) VALUES ('org_two', 'two/app', 'gh:pr:7:merged', 7, 'excerpt', 't')`,
    `INSERT INTO docs (org_id, slug, section, title, body, current_version, updated_at, updated_by) VALUES ('org_two', 'gate', 'reference', 'Gate', 'the gate reconciles', 1, 't', 'ann')`,
    `INSERT INTO doc_versions (org_id, slug, version, body, status, created_at, created_by) VALUES ('org_two', 'gate', 1, 'the gate reconciles', 'promoted', 't', 'ann')`,
    `INSERT INTO feed (org_id, author, summary, created_at) VALUES ('org_two', 'ann', 'searchable entry', 't')`,
    // A connection that follows the repository, and its code, as they were written before 0097: org_id ''.
    `INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES ('c1', 'Client', '[]', 't')`,
    `INSERT INTO oauth_grants (org_id, person, client_id, client_name, created_at, mode) VALUES ('', 'ann', 'c1', 'Client', 't', 'repo'), ('org_two', 'ann', 'c1', 'Client', 't', 'manual')`,
    `INSERT INTO oauth_codes (org_id, code_hash, client_id, person, grant_id, redirect_uri, code_challenge, created_at, expires_at) VALUES ('', 'h1', 'c1', 'ann', 1, 'r', 'x', 't', 't')`,
  ];
  const TABLES = ["tickets", "ticket_assignees", "ticket_comments", "events", "pr_summaries", "docs", "doc_versions", "feed"];
  const dump = async () => {
    const out: Record<string, unknown> = {};
    for (const t of TABLES) out[t] = await q(`SELECT rowid AS _rowid, * FROM ${t} ORDER BY rowid`);
    out.seq = await q(`SELECT name, seq FROM sqlite_sequence WHERE name IN (${TABLES.map((t) => `'${t}'`).join(", ")}) ORDER BY name`);
    return out;
  };

  it("keep every row, rowid and AUTOINCREMENT counter; the triggers and search still work; a row naming no org is refused", async () => {
    await applyD1Migrations(db(), before());
    await exec(SETUP);
    const was = await dump();
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    expect(await dump()).toEqual(was);
    expect(await q(`PRAGMA foreign_key_check`)).toEqual([]);
    expect(await q(`SELECT name FROM sqlite_master WHERE name LIKE '%\\_new' ESCAPE '\\' OR name = '_nd_fk_guard'`)).toEqual([]);
    // The per-org number trigger and the AUTOINCREMENT counter both carried over: the deleted #3 / id 3 is not reissued.
    await exec([`INSERT INTO tickets (org_id, title, requester, created_at, updated_at) VALUES ('org_two', 'four', 'ann', 't', 't')`]);
    expect(await q(`SELECT id, number FROM tickets WHERE title = 'four'`)).toEqual([{ id: 4, number: 4 }]);
    // The FTS triggers came back: a new entry is found, the old one still is.
    await exec([`INSERT INTO feed (org_id, author, summary, created_at) VALUES ('org_two', 'ann', 'another searchable', 't')`]);
    expect((await q(`SELECT feed_id FROM feed_fts WHERE feed_fts MATCH 'searchable' AND org_id = 'org_two' ORDER BY feed_id`)).length).toBe(2);
    // No default to fall back on.
    await expect(exec([`INSERT INTO feed (author, summary, created_at) VALUES ('ann', 'orphan', 't')`])).rejects.toThrow(/NOT NULL/);
    await expect(exec([`INSERT INTO events (org_id, semantic_key, event_type, ref_number, subject_login, raw, provenance, recorded_at, recorded_by) VALUES ('org_two', 'k', 'pr_merged', 1, 'ann', '{}', 'webhook', 't', 'ann')`])).rejects.toThrow(/NOT NULL/);
    // …and none to an org that does not exist: a column ALTER TABLE added (feed's) is a reference now too.
    await expect(exec([`INSERT INTO feed (org_id, author, summary, created_at) VALUES ('org_nowhere', 'ann', 'orphan', 't')`])).rejects.toThrow(/FOREIGN KEY/);
    // The repo connection's '' became NULL; the manual one keeps its org.
    expect(await q(`SELECT id, org_id, mode FROM oauth_grants ORDER BY id`)).toEqual([{ id: 1, org_id: null, mode: "repo" }, { id: 2, org_id: "org_two", mode: "manual" }]);
    expect(await q(`SELECT org_id FROM oauth_codes`)).toEqual([{ org_id: null }]);
  });

  it("a row naming an org that does not exist fails the WHOLE migration: nothing rebuilt, nothing removed, 0097 unrecorded", async () => {
    await applyD1Migrations(db(), before());
    await exec([
      // Possible before 0097: feed.org_id was a column ALTER TABLE added, with no reference.
      `INSERT INTO feed (org_id, author, summary, created_at) VALUES ('org_gone', 'ann', 'orphan', 't')`,
    ]);
    const schema = async () => q(`SELECT type, name, sql FROM sqlite_master ORDER BY type, name`);
    const was = await schema();
    await expect(applyD1Migrations(db(), env.TEST_MIGRATIONS)).rejects.toThrow();
    expect(await schema()).toEqual(was);
    expect(await q(`SELECT name FROM d1_migrations WHERE name = ?`, `${NAME}.sql`)).toEqual([]);
    expect(await q(`SELECT id FROM orgs`)).toEqual([{ id: SEED_ORG }]);
  });
});
