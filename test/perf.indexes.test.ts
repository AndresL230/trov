// Query plans that must use an index (the performance plan, P3). EXPLAIN QUERY PLAN against the real, migrated
// Miniflare D1 — the statements are the production ones, spelled out, so a reader that drifts from the index
// (or an index that goes away) fails here.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { all } from "./helpers/db";

interface PlanRow { id: number; parent: number; notused: number; detail: string }

/** Every line of the statement's query plan. */
async function plan(sql: string, ...params: unknown[]): Promise<string[]> {
  return (await all<PlanRow>(env.DB, `EXPLAIN QUERY PLAN ${sql}`, ...params)).map((r) => r.detail);
}

describe("identities by person — the NOCASE index (0075_identities_person_nocase)", () => {
  it("exists, on identities(person COLLATE NOCASE)", async () => {
    const [row] = await all<{ sql: string }>(env.DB, `SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_identities_person_nocase'`);
    expect(row?.sql).toMatch(/ON identities\s*\(\s*person COLLATE NOCASE\s*\)/i);
  });

  // The readers of a person's identities, as src/ writes them (each compares the handle without case).
  const READS: [where: string, sql: string, params: unknown[]][] = [
    ["listIdentities (/auth/me)", `SELECT * FROM identities WHERE person = ? COLLATE NOCASE ORDER BY linked_at ASC`, ["anyal512"]],
    ["getPersonProfile's GitHub login", `SELECT subject FROM identities WHERE provider = 'github' AND person = ? COLLATE NOCASE ORDER BY linked_at ASC LIMIT 1`, ["anyal512"]],
    ["the account deletion's preview", `SELECT provider, subject, label, verified_email FROM identities WHERE person = ? COLLATE NOCASE`, ["anyal512"]],
    ["memberGithubLogins", `SELECT i.subject, i.linked_at AS at FROM identities i JOIN memberships m ON m.user_id = i.person AND m.org_id = ?
      WHERE i.person = ? COLLATE NOCASE AND i.provider = 'github'`, ["org_saplinglearn", "anyal512"]],
  ];

  for (const [where, sql, params] of READS) {
    it(`${where}: searches identities with the index, never a scan`, async () => {
      const lines = await plan(sql, ...params);
      // Without the index, these read `SCAN identities` (or SEARCH on the provider half of the primary key).
      expect(lines.join("\n"), where).toMatch(/^SEARCH (identities|i) USING INDEX idx_identities_person_nocase \(person=\?\)/m);
      expect(lines.filter((l) => /^SCAN (identities|i)\b/.test(l)), where).toEqual([]);
    });
  }

  it("and the answer is still case-insensitive", async () => {
    const rows = await all<{ person: string }>(env.DB, `SELECT person FROM identities WHERE person = ? COLLATE NOCASE`, "ANYAL512");
    expect(rows.map((r) => r.person)).toEqual(["AnyaL512"]);
  });
});

describe("repo_events by organization: an org never walks another org's captured rows (0099_org_led_capture_indexes)", () => {
  // One shape per read of src/repo/reads.ts, signals.ts and releases.ts. Before 0099 each was a search on `kind` alone,
  // so a new Sample workspace's Home read every organization's rows.
  const READS: [where: string, sql: string, params: unknown[]][] = [
    ["recordingSince", `SELECT MIN(recorded_at) AS at FROM repo_events WHERE org_id = ? AND kind = ?`, ["org_x", "check"]],
    ["pushes since", `SELECT * FROM repo_events WHERE org_id = ? AND kind = 'push' AND occurred_at > ? ORDER BY occurred_at DESC, id DESC`, ["org_x", "2026-12-01"]],
    ["branch heads", `SELECT ref, sha FROM repo_events WHERE org_id = ? AND kind = 'push' AND ref IN (?, ?)`, ["org_x", "main", "production"]],
    ["pull requests by number", `SELECT number, state FROM repo_events WHERE org_id = ? AND kind = 'pr' AND number IN (?, ?)`, ["org_x", 1, 2]],
    ["checks of a commit", `SELECT name, state FROM repo_events WHERE org_id = ? AND kind = 'check' AND sha IN (?)`, ["org_x", "abc"]],
    ["seen signals", `SELECT name FROM repo_events WHERE org_id = ? AND occurred_at >= ? AND kind = 'deploy'`, ["org_x", "2026-10-01"]],
    ["failed runs by week (Ask's chart)", `SELECT occurred_at FROM repo_events WHERE org_id = ? AND kind = 'run' AND state IN ('failure', 'timed_out') AND occurred_at >= ? AND (? = '' OR repo = ?)`, ["org_x", "2026-10-01", "", ""]],
  ];
  for (const [where, sql, params] of READS) {
    it(`${where}: the search starts at org_id`, async () => {
      const lines = await plan(sql, ...params);
      const reads = lines.filter((l) => /repo_events/.test(l));
      expect(reads.length, where).toBeGreaterThan(0);
      for (const l of reads) expect(l, where).toMatch(/^SEARCH repo_events USING (COVERING )?INDEX \S+ \(org_id=\?/);
    });
  }

  it("the cross-org retention sweeps keep their own index", async () => {
    const byKindAndTime = /SEARCH repo_events USING INDEX idx_repo_events_kind_at \(kind=\? AND occurred_at<\?\)/;
    const fast = await plan(`DELETE FROM repo_events WHERE kind IN (?, ?) AND part IS NULL AND occurred_at < ?`, "check", "run", "2026-10-01");
    expect(fast.join("\n")).toMatch(byKindAndTime);
    const deploys = await plan(`DELETE FROM repo_events WHERE kind = 'deploy' AND env IS NULL AND occurred_at < ?`, "2026-10-01");
    expect(deploys.join("\n")).toMatch(byKindAndTime);
  });
});
