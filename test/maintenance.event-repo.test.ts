// scripts/maintenance/event-repo-default.{read,write}.sql: the owner's by-hand repair of rows captured under the
// `repo` column DEFAULT before the capture fix. Run here against the pool's D1 exactly as written (one batch, as
// `wrangler d1 execute --file` runs a file), so a schema change that breaks them fails a test, not the owner.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { all, run } from "./helpers/db";
import { ORG_A, ORG_B } from "./helpers/tenant";
import { addOrgRepo } from "./helpers/org-config";

const files = import.meta.glob("../scripts/maintenance/event-repo-default.*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sql = (name: "read" | "write") => files[`../scripts/maintenance/event-repo-default.${name}.sql`];
/** A file's statements: comment lines dropped, split at a `;` that ends a line. */
const statements = (text: string): string[] =>
  text.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n").split(/;\s*$/m).map((s) => s.trim()).filter(Boolean);
const execFile = (name: "read" | "write") => env.DB.batch(statements(sql(name)).map((s) => env.DB.prepare(s)));

const DEFAULT = "SaplingLearn/sapling";
const AT = "2026-11-02T00:00:00Z";
const event = (orgId: string, key: string, n: number, url: string | null, repo?: string) =>
  run(env.DB, `INSERT INTO events (org_id, ${repo ? "repo, " : ""}semantic_key, event_type, ref_number, subject_login, raw, provenance, occurred_at, recorded_at, recorded_by)
    VALUES (?, ${repo ? "?, " : ""}?, ?, ?, 'x', ?, 'webhook', ?, ?, 'github-webhook')`,
  orgId, ...(repo ? [repo] : []), key, key.startsWith("gh:issue") ? "issue" : "pr_merged", n,
  JSON.stringify(key.startsWith("gh:issue") ? { issue: { number: n, html_url: url } } : { pr: { number: n, html_url: url } }), AT, AT);
const summary = (orgId: string, key: string, n: number) =>
  run(env.DB, `INSERT INTO pr_summaries (org_id, semantic_key, pr_number, model, created_at) VALUES (?, ?, ?, 'stub', ?)`, orgId, key, n, AT);
const state = async () => ({
  events: await all<{ org_id: string; repo: string; k: string }>(env.DB, `SELECT org_id, repo, semantic_key AS k FROM events ORDER BY org_id, k, repo`),
  prs: await all<{ org_id: string; repo: string; k: string }>(env.DB, `SELECT org_id, repo, semantic_key AS k FROM pr_summaries ORDER BY org_id, k, repo`),
  issues: await all<{ repo: string; n: number }>(env.DB, `SELECT repo, issue_number AS n FROM issue_summaries ORDER BY n`),
  repoEvents: await all<{ repo: string; k: string }>(env.DB, `SELECT repo, semantic_key AS k FROM repo_events ORDER BY k`),
});

async function seed(): Promise<void> {
  await addOrgRepo(DEFAULT, ORG_A); // Sapling: its default rows ARE its own
  await addOrgRepo("acme/widgets", ORG_B); // eligible
  await run(env.DB, `INSERT INTO orgs (id, slug, name, created_at, created_by) VALUES ('org_amb', 'amb', 'Amb', ?, 'migration')`, AT);
  await addOrgRepo("amb/new", "org_amb");
  await addOrgRepo("saplinglearn/Sapling", "org_amb", { primary: false }); // ambiguous: left alone

  await event(ORG_A, "gh:pr:100:merged", 100, `https://github.com/${DEFAULT}/pull/100`);
  await summary(ORG_A, "gh:pr:100:merged", 100);
  await event(ORG_B, "gh:pr:1:merged", 1, "https://github.com/Acme/Widgets/pull/1"); // moves, with its summary
  await summary(ORG_B, "gh:pr:1:merged", 1);
  await event(ORG_B, "gh:pr:2:merged", 2, "https://github.com/acme/widgets/pull/2"); // re-captured after the fix: stays
  await event(ORG_B, "gh:pr:2:merged", 2, "https://github.com/acme/widgets/pull/2", "acme/widgets");
  await event(ORG_B, "gh:pr:4:merged", 4, "https://github.com/acme/widgets-old/pull/4"); // names another repo: stays
  await event(ORG_B, "gh:issue:3:assigned:x:t", 3, "https://github.com/acme/widgets/issues/3"); // moves, with its summary
  await run(env.DB, `INSERT INTO issue_summaries (org_id, issue_number, summary, model, created_at) VALUES (?, 3, 's', 'excerpt', ?), (?, 99, 'orphan', 'excerpt', ?)`, ORG_B, AT, ORG_B, AT);
  await run(env.DB, `INSERT INTO repo_events (org_id, semantic_key, kind, number, url, raw, provenance, occurred_at, recorded_at) VALUES
    (?, 'pr:1', 'pr', 1, 'https://github.com/acme/widgets/pull/1', '{}', 'webhook', ?, ?),
    (?, 'deploy:7', 'deploy', 7, 'https://acme.vercel.app', '{}', 'webhook', ?, ?),
    (?, 'run:8', 'run', 8, 'https://github.com/other/repo/actions/runs/8', '{}', 'webhook', ?, ?)`, ORG_B, AT, AT, ORG_B, AT, AT, ORG_B, AT, AT);
  await event("org_amb", "gh:pr:10:merged", 10, null);
}

describe("the event-repo-default maintenance scripts", () => {
  it("the read counts per org; the write re-files only an eligible org's rows, keeps the foreign key whole, and is idempotent", async () => {
    await seed();
    const [report] = await execFile("read");
    expect((report.results as { slug: string; status: string; events_default: number; events_foreign: number; events_dupe: number }[])
      .map((r) => [r.slug, r.status, r.events_default, r.events_foreign, r.events_dupe])).toEqual([
      ["amb", "ambiguous", 1, 0, 0], ["acme", "eligible", 4, 1, 1], ["mossgrove", "sapling", 1, 0, 0],
    ]);

    await execFile("write");
    const after = await state();
    expect(after.events).toEqual([
      { org_id: "org_amb", repo: DEFAULT, k: "gh:pr:10:merged" },
      { org_id: ORG_B, repo: "acme/widgets", k: "gh:issue:3:assigned:x:t" },
      { org_id: ORG_B, repo: "acme/widgets", k: "gh:pr:1:merged" },
      { org_id: ORG_B, repo: DEFAULT, k: "gh:pr:2:merged" },
      { org_id: ORG_B, repo: "acme/widgets", k: "gh:pr:2:merged" },
      { org_id: ORG_B, repo: DEFAULT, k: "gh:pr:4:merged" },
      { org_id: ORG_A, repo: DEFAULT, k: "gh:pr:100:merged" },
    ]);
    expect(after.prs).toEqual([{ org_id: ORG_B, repo: "acme/widgets", k: "gh:pr:1:merged" }, { org_id: ORG_A, repo: DEFAULT, k: "gh:pr:100:merged" }]);
    expect(after.issues).toEqual([{ repo: "acme/widgets", n: 3 }, { repo: DEFAULT, n: 99 }]);
    expect(after.repoEvents).toEqual([{ repo: "acme/widgets", k: "deploy:7" }, { repo: "acme/widgets", k: "pr:1" }, { repo: DEFAULT, k: "run:8" }]);
    expect(await all(env.DB, `PRAGMA foreign_key_check`)).toEqual([]);

    await execFile("write");
    expect(await state()).toEqual(after);
  });
});
