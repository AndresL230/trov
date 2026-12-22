/**
 * 0096_instance_keys against REAL workerd D1 (`MT_DB`, the second, empty database of vitest.config.ts): it applies on a
 * fresh database (every migration in order), and on top of the full set through 0095 holding data, where it is purely
 * additive (one new table, every existing row and table untouched) and safe to apply twice.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { env, applyD1Migrations } from "cloudflare:test";

const FILE = "0096_instance_keys.sql";
const db = () => env.MT_DB;
const q = async <T>(sql: string, ...p: unknown[]) => (await db().prepare(sql).bind(...p).all<T>()).results;
const exec = (sql: string, ...p: unknown[]) => db().prepare(sql).bind(...p).run();
const tables = async () => (await q<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`)).map((t) => t.name);

async function wipe(): Promise<void> {
  const objs = (await db().prepare(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all<{ type: string; name: string; sql: string | null }>()).results;
  if (!objs.length) return;
  const triggers = objs.filter((o) => o.type === "trigger").map((o) => `DROP TRIGGER IF EXISTS "${o.name}"`);
  const virtual = objs.filter((o) => o.type === "table" && /VIRTUAL TABLE/i.test(o.sql ?? "")).map((o) => o.name);
  const shadow = (n: string) => virtual.some((v) => n.startsWith(`${v}_`));
  const LAST = ["tickets", "persons", "orgs"];
  const drops = objs.filter((o) => o.type === "table" && !virtual.includes(o.name) && !shadow(o.name))
    .map((o) => o.name).sort((a, b) => LAST.indexOf(a) - LAST.indexOf(b)).map((n) => `DROP TABLE IF EXISTS "${n}"`);
  await db().batch([
    db().prepare("PRAGMA defer_foreign_keys = true"),
    ...triggers.map((s) => db().prepare(s)),
    ...virtual.map((v) => db().prepare(`DROP TABLE IF EXISTS "${v}"`)),
    ...drops.map((s) => db().prepare(s)),
    db().prepare("PRAGMA defer_foreign_keys = false"),
  ]);
}

beforeEach(wipe);

/** The splitter keeps a statement's leading `--` comment lines (@cloudflare/vitest-plugin); compare the SQL itself. */
const sqlOf = (q: string): string => q.replace(/^(?:\s*--[^\n]*(?:\n|$))+\s*/, "");

describe("0096_instance_keys", () => {
  it("holds nothing but CREATE TABLE IF NOT EXISTS", () => {
    const own = env.TEST_MIGRATIONS.find((m) => m.name === FILE)!;
    expect(own.queries.length).toBe(1);
    expect(sqlOf(own.queries[0])).toMatch(/^CREATE TABLE IF NOT EXISTS instance_keys \(/);
    expect(sqlOf(own.queries[0])).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
  });

  it("applies on a fresh database", async () => {
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    const cols = (await q<{ name: string; pk: number; notnull: number }>(`SELECT name, pk, "notnull" FROM pragma_table_info('instance_keys')`)).map((c) => c.name);
    expect(cols).toEqual(["name", "ciphertext", "iv", "wrapped_key", "wrap_iv", "kek_fingerprint", "hint_last4", "updated_at", "updated_by"]);
    expect((await q(`SELECT name FROM pragma_table_info('instance_keys') WHERE name = 'org_id'`)).length).toBe(0);
  });

  it("on top of the full set with data: additive only, and a second apply changes nothing", async () => {
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.filter((m) => m.name < FILE));
    await exec(`INSERT OR IGNORE INTO orgs (id, slug, name, created_at, created_by) VALUES ('org_x', 'x-co', 'X', 't', 'migration')`);
    await exec(`INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('anya', 'Anya', 'moss', 't', 't')`);
    await exec(`INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) VALUES (NULL, 'anya', 'platform.admin.grant', 'anya', '{}', 't')`);
    const before = await tables();
    const counts = async () => Promise.all(["orgs", "persons", "org_admin_audit"].map(async (t) => (await q<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))[0].n));
    const n0 = await counts();
    // Through this file only: a later one (0097_no_tenant_defaults) changes other tables on purpose.
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.filter((m) => m.name <= FILE));
    expect(await tables()).toEqual([...before, "instance_keys"].sort());
    expect(await counts()).toEqual(n0);
    // Safe to run again (as a re-applied migration would be): IF NOT EXISTS.
    for (const s of env.TEST_MIGRATIONS.find((m) => m.name === FILE)!.queries) await exec(s);
    await exec(`INSERT INTO instance_keys (name, ciphertext, iv, wrapped_key, wrap_iv, kek_fingerprint, updated_at, updated_by) VALUES ('ANTHROPIC_API_KEY', 'c', 'i', 'w', 'v', 'f', 't', 'anya')`);
    expect(await q(`SELECT name, hint_last4 FROM instance_keys`)).toEqual([{ name: "ANTHROPIC_API_KEY", hint_last4: "" }]);
    await expect(exec(`INSERT INTO instance_keys (name, ciphertext, iv, wrapped_key, wrap_iv, kek_fingerprint, updated_at, updated_by) VALUES ('', 'c', 'i', 'w', 'v', 'f', 't', 'anya')`)).rejects.toThrow(/CHECK/);
  });
});
