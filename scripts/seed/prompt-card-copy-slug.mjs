#!/usr/bin/env node
// Fixtures for the Prompt Library card's copy-slug button and the hitArea pointer fix (e2e log:
// docs/testing/prompt-card-copy-slug-test-log.md). A LAYER over the dev seed (`npm run dev` / `npm run seed`
// first): it writes only `test-copy-*` prompts in Mossgrove, deleting every `test-copy-*` row first, so it is
// idempotent and each run starts clean. LOCAL D1 only (scripts/seed/local-d1.mjs); `--remote` is refused.
//
//   node scripts/seed/prompt-card-copy-slug.mjs            # write the fixtures, then print the check
//   node scripts/seed/prompt-card-copy-slug.mjs --check    # only print the check
//   node scripts/seed/prompt-card-copy-slug.mjs --clean    # remove the fixtures
//   node scripts/seed/prompt-card-copy-slug.mjs --persist-to=<other checkout>/.wrangler/state
//                                                          # the same, into ANOTHER checkout's local D1 (the e2e
//                                                          # baseline server's), still local only
//
// Fixtures (Mossgrove, /mossgrove/#prompts; sign in with `npm run dev:as -- <handle>`):
//   prompt-published   test-copy-published   published v2 (melina)
//   prompt-staged      test-copy-staged      staged v1 (an agent's save, Joel)
//   prompt-draft       test-copy-draft       draft v1 (AnyaL512)
//   prompt-long-slug   a 60-character slug (the slugify cap) with a long title — wrapping at 360px
//   prompt-hostile     test-copy-hostile     a title with HTML, quotes, an ampersand and emoji — escaping
//   prompt-deleted     test-copy-deleted     soft-deleted — must NOT draw a card (nor a copy button)
// States the dev seed already holds, verified by --check:
//   library-many       Mossgrove's own prompts (12) + these
//   library-empty      Day One Labs (/dayone/, robin-vale): no prompts at all
//   review-some        Mossgrove: staged doc proposals / draft ADRs → Feed › Waiting on review rows
//   review-none        Day One Labs: nothing waiting on review
// Roles (Mossgrove): AnyaL512 owner, Joel-Amaro-Ruiz-Lara admin, melina member.
import { localD1 } from "./local-d1.mjs";

if (process.argv.includes("--remote")) { console.error("prompt-card-copy-slug: local only — refusing --remote"); process.exit(2); }

const ORG = "org_saplinglearn";
const q = (v) => (v === null || v === undefined ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
const LONG = "test-copy-long-slug-for-the-narrow-card-wrap-check-0123456789".slice(0, 60);
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

/** [slug, title, tags, author, versions: [version, status, author, daysAgo, body][], deleted?] */
const FIXTURES = [
  ["test-copy-published", "Test copy: published prompt", ["ui"], "melina", [[1, "published", "melina", 6, "First body."], [2, "published", "melina", 1, "Second body for {{target}}."]]],
  ["test-copy-staged", "Test copy: staged by an agent", ["api"], "Joel-Amaro-Ruiz-Lara", [[1, "staged", "Joel-Amaro-Ruiz-Lara", 0.2, "Staged body."]]],
  ["test-copy-draft", "Test copy: draft", [], "AnyaL512", [[1, "draft", "AnyaL512", 0.5, "Draft body."]]],
  [LONG, "Test copy: a long title that has to wrap over two or three lines on a phone-width card", ["infra", "data"], "melina", [[1, "published", "melina", 3, "Long body."]]],
  ["test-copy-hostile", `Test <b>bold</b> & "quotes" 'single' 🚀 ünïcödé <img src=x onerror=alert(1)>`, ["ui"], "AnyaL512", [[1, "published", "AnyaL512", 2, "Hostile body <script>alert(1)</script>"]]],
  ["test-copy-deleted", "Test copy: deleted prompt", [], "AnyaL512", [[1, "published", "AnyaL512", 4, "Deleted body."]], true],
];

function statements() {
  const s = [
    `DELETE FROM prompt_versions WHERE org_id = '${ORG}' AND slug LIKE 'test-copy-%'`,
    `DELETE FROM prompts WHERE org_id = '${ORG}' AND slug LIKE 'test-copy-%'`,
  ];
  for (const [slug, title, tags, author, versions, deleted] of FIXTURES) {
    const last = versions.at(-1);
    s.push(`INSERT INTO prompts (org_id, slug, title, description, tags, author, current_version, created_at, updated_at, use_count, last_used_at, deleted_at, deleted_by)
      VALUES ('${ORG}', ${q(slug)}, ${q(title)}, '', ${q(JSON.stringify(tags))}, ${q(author)}, ${last[0]}, ${q(iso(versions[0][3]))}, ${q(iso(last[3]))}, 0, NULL, ${deleted ? q(iso(0.1)) : "NULL"}, ${deleted ? q(author) : "NULL"})`);
    for (const [v, status, by, days, body] of versions) {
      s.push(`INSERT INTO prompt_versions (org_id, slug, version, status, author, summary, body, created_at)
        VALUES ('${ORG}', ${q(slug)}, ${v}, ${q(status)}, ${q(by)}, '', ${q(body)}, ${q(iso(days))})`);
    }
  }
  return s;
}

const persistArg = process.argv.find((a) => a.startsWith("--persist-to="));
const db = localD1({ persistTo: persistArg ? persistArg.slice("--persist-to=".length) : null });
if (process.argv.includes("--clean")) {
  db.apply("prompt-card-copy-slug: clean", statements().slice(0, 2));
} else if (!process.argv.includes("--check")) {
  db.apply("prompt-card-copy-slug", statements());
}

const [mine, mossgroveLive, dayonePrompts, sapReview, dayReview, roles] = db.query([
  `SELECT slug, current_version, deleted_at IS NOT NULL AS deleted, (SELECT status FROM prompt_versions v WHERE v.org_id = p.org_id AND v.slug = p.slug AND v.version = p.current_version) AS status FROM prompts p WHERE org_id = '${ORG}' AND slug LIKE 'test-copy-%' ORDER BY slug`,
  `SELECT COUNT(*) AS n FROM prompts WHERE org_id = '${ORG}' AND deleted_at IS NULL`,
  `SELECT COUNT(*) AS n FROM prompts WHERE org_id = 'org_dev_dayone'`,
  `SELECT (SELECT COUNT(*) FROM doc_versions WHERE org_id = '${ORG}' AND status = 'staged') AS proposals, (SELECT COUNT(*) FROM adrs WHERE org_id = '${ORG}' AND status = 'draft') AS draft_adrs`,
  `SELECT (SELECT COUNT(*) FROM doc_versions WHERE org_id = 'org_dev_dayone' AND status = 'staged') AS proposals, (SELECT COUNT(*) FROM adrs WHERE org_id = 'org_dev_dayone' AND status = 'draft') AS draft_adrs`,
  `SELECT user_id AS handle, role FROM memberships WHERE org_id = '${ORG}' AND user_id IN ('AnyaL512', 'Joel-Amaro-Ruiz-Lara', 'melina') ORDER BY user_id`,
]);
console.log("\nprompt-card-copy-slug fixtures (Mossgrove):");
for (const r of mine) console.log(`  ${r.slug.padEnd(62)} v${r.current_version} ${r.status}${r.deleted ? " (deleted)" : ""}`);
console.log(`  library-many:  ${mossgroveLive[0].n} live prompts in Mossgrove`);
console.log(`  library-empty: ${dayonePrompts[0].n} prompts in Day One Labs`);
console.log(`  review-some:   Mossgrove ${sapReview[0].proposals} staged proposals, ${sapReview[0].draft_adrs} draft ADRs`);
console.log(`  review-none:   Day One Labs ${dayReview[0].proposals} staged proposals, ${dayReview[0].draft_adrs} draft ADRs`);
console.log(`  roles:         ${roles.map((r) => `${r.handle}=${r.role}`).join(", ")}`);
