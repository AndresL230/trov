// Security audit 1203, phase 3, slice "search": full-text and quick search across organizations
// (docs/security/audit-1203/phase-3-isolation-gaps.md).
//
// The read-through found NO open finding here: every MATCH statement in src/ carries `<fts>.org_id = ?` (bound from
// ctx.orgId) in the same WHERE as the MATCH and the LIMIT, every per-person rule (artifact visibility, a thread's
// owner, live prompts, live docs) is in that WHERE too, and every FTS writer copies the base row's org. So this file
// has no `it.fails`: it is four passing PINS for paths no other test crosses orgs on —
//   • `chat_fts` (Ask's thread search, src/data/ask.ts `searchThreads`), which test/fts-isolation.test.ts and the
//     isolation matrix never query from a second org or a second person of the same org;
//   • the model-side candidate reads (src/data/ai-cards.ts, src/tools/tag-fit.ts), which run on a system context and
//     feed another org's text to a model if they ever lose their predicate;
//   • the MATCH builders: text a person types is never FTS5 syntax (no column filter, no NEAR, no bare `*`);
//   • the writers: every row of all eight `*_fts` tables carries the org of the row it indexes (never the 0042
//     backfill default `org_saplinglearn`).
// Each pin has a positive control (the same read from the owning org DOES find the row), so a broken setup fails it.
import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { all, run } from "./helpers/db";
import { seedPerson } from "./helpers/persons";
import { ORG_A, ORG_B, ensureMember, systemCtx } from "./helpers/tenant";
import { query, buildMatch } from "../src/tools/reads";
import { append_feed, promote_doc, propose_doc_update, ratify_adr, stage_adr } from "../src/tools/writes";
import { quickSearch } from "../src/tools/quick-search";
import { listPrompts, savePrompt } from "../src/tools/prompts";
import { createPage, listPages, searchArtifacts } from "../src/tools/artifacts";
import { createThread, insertMessage, searchThreads } from "../src/data/ask";
import { docCandidates, ratifiedAdrCandidates, ticketCandidates } from "../src/data/ai-cards";
import { fitCandidates } from "../src/tools/tag-fit";

const A = systemCtx(ORG_A);
const B = systemCtx(ORG_B);
const T = "2026-12-03T00:00:00.000Z";
const ANN = "aud3-ann"; // asks in A (and, in the thread pin, in B too)
const CAL = "aud3-cal"; // another person of A
const BOB = "aud3-bob"; // acts in B
/** The one word only the OTHER org's rows carry. */
const CANARY = "zorilla";

beforeEach(async () => {
  await run(env.DB, `INSERT OR IGNORE INTO orgs (id, slug, name, created_at, created_by) VALUES (?, 'acme', 'Acme', ?, 'test')`, ORG_B, T);
  // `tickets.requester` references a person: the three exist, ANN and CAL as members of A, BOB of B only.
  await seedPerson(ANN);
  await seedPerson(CAL);
  await seedPerson(BOB, { member: false });
  await ensureMember(BOB, "member", ORG_B);
});

const has = (v: unknown): boolean => JSON.stringify(v ?? null).toLowerCase().includes(CANARY);

/** One of everything searchable, written in `ctx`'s org by `who`, every text carrying the canary. */
async function seedAll(ctx: typeof A, who: string): Promise<{ ticketId: number; threadId: number; pageId: number }> {
  const org = ctx.orgId;
  await propose_doc_update(ctx, { slug: "aud3-doc", section: "reference", title: `${CANARY} runbook`, body: `the ${CANARY} burrow`, change_summary: "s", confidence: "high" as const }, who);
  await promote_doc(ctx, "aud3-doc", 1, who);
  await append_feed(ctx, { author: who, summary: `${CANARY} shipped`, body: `the ${CANARY} burrow shipped` });
  await ratify_adr(ctx, await stage_adr(ctx, { title: `Adopt ${CANARY} burrows`, context: "c", decision: `${CANARY} burrow`, rationale: "r", confidence: "high" as const }, who));
  const t = await run(env.DB, `INSERT INTO tickets (org_id, title, body, requester, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, org, `${CANARY} crossing broken`, `${CANARY} ${CANARY}`, who, T, T);
  await run(env.DB, `INSERT INTO sprints (org_id, title, target_date, status, created_at, created_by) VALUES (?, ?, '2026-12-31', 'upcoming', ?, ?)`, org, `${CANARY} sprint`, T, who);
  await savePrompt(ctx, who, { slug: "aud3-prompt", title: `${CANARY} review`, body: `Review the ${CANARY}`, status: "published" }, "human");
  const page = await createPage(ctx, { title: `${CANARY} design`, kind: "markdown" as const, area: "auth" as const, content: `# plan\n\nthe ${CANARY} burrow` }, who);
  const threadId = await createThread(ctx, who, { mode: "smart" });
  await insertMessage(ctx, threadId, { role: "user", mode: "smart", content: { text: `where does the ${CANARY} live` } });
  return { ticketId: Number(t.meta.last_row_id), threadId, pageId: Number((page as { id: number }).id) };
}

describe("AUD phase 3 pins: full-text search never crosses an organization", () => {
  it("chat_fts: Ask's thread search returns only the asker's own threads of this org, and counts only their matches", async () => {
    // The same person asks in A and in B; another person of A asks about the same thing, more often.
    const mine = await createThread(A, ANN, { mode: "smart" });
    await insertMessage(A, mine, { role: "user", mode: "smart", content: { text: `where does the ${CANARY} live` } });
    const theirs = await createThread(A, CAL, { mode: "smart" });
    for (let i = 0; i < 3; i++) await insertMessage(A, theirs, { role: "user", mode: "smart", content: { text: `${CANARY} ${CANARY} secret ${i}` } });
    const inB = await createThread(B, ANN, { mode: "smart" });
    for (let i = 0; i < 4; i++) await insertMessage(B, inB, { role: "user", mode: "smart", content: { text: `${CANARY} ${CANARY} acme plan ${i}` } });

    const match = buildMatch(CANARY);
    expect(match).not.toBeNull();
    const a = await searchThreads(A, ANN, CANARY, match, 50);
    expect(a.map((h) => h.thread.id)).toEqual([mine]);
    expect(a[0].matchCount).toBe(1);
    expect(a[0].snippet ?? "").not.toMatch(/secret|acme/);
    // LIMIT 1 is not crowded out by the better-ranked threads of the other person or the other org.
    expect((await searchThreads(A, ANN, CANARY, match, 1)).map((h) => h.thread.id)).toEqual([mine]);
    // Positive controls: each of the other two finds exactly its own.
    expect((await searchThreads(A, CAL, CANARY, match, 50)).map((h) => [h.thread.id, h.matchCount])).toEqual([[theirs, 3]]);
    expect((await searchThreads(B, ANN, CANARY, match, 50)).map((h) => [h.thread.id, h.matchCount])).toEqual([[inB, 4]]);
  });

  it("the model-side candidate reads (ticket / doc / decision look-alikes, tag-fit) see only their own org's rows", async () => {
    const b = await seedAll(B, BOB);
    const match = `"${CANARY}"`;

    expect(await ticketCandidates(A, match, -1, 10)).toEqual([]);
    expect(await docCandidates(A, match, null, 10)).toEqual([]);
    expect(await ratifiedAdrCandidates(A, match, null, 10)).toEqual([]);
    expect(has(await fitCandidates(A, CANARY, `${CANARY} burrow`))).toBe(false);
    // Positive controls: the owning org's reads find them.
    expect((await ticketCandidates(B, match, -1, 10)).map((r) => r.id)).toEqual([b.ticketId]);
    expect((await docCandidates(B, match, null, 10)).map((r) => r.slug)).toEqual(["aud3-doc"]);
    expect((await ratifiedAdrCandidates(B, match, null, 10)).length).toBe(1);
    // `artifact` joined the vocabulary in #166, and `seedAll` creates one carrying the canary: the owning org
    // finds it, and org A's read above still finds nothing — the index's own `org_id` is bound, not just the page's.
    expect((await fitCandidates(B, CANARY, `${CANARY} burrow`)).map((c) => c.type).sort()).toEqual(["adr", "artifact", "doc", "feed"]);
  });

  it("text a person types is never FTS5 syntax: no column filter, operator or wildcard reaches another org's rows", async () => {
    await seedAll(B, BOB);
    const crafted = [
      CANARY, `${CANARY}*`, `org_id:${ORG_B}`, `org_id : ${ORG_B} ${CANARY}`, `"${CANARY}" OR org_id:${ORG_B}`, `body:${CANARY}`,
      `{title body org_id}:${CANARY}`, `- org_id:${ORG_A} ${CANARY}`, `NEAR(${CANARY} burrow, 5)`, `^${CANARY}`, `${CANARY}) OR (${CANARY}`,
      `" OR "${CANARY}`, `*`, `"`, `${CANARY} NOT ${ORG_A}`, `'; --`,
    ];
    for (const q of crafted) {
      const seen = [
        await query(A, { q }, ANN),
        await query(A, { q, include_staged: true }, ANN),
        (await quickSearch(A, q, ANN)).groups, // the result echoes `q`: only the hits are checked
        await listPrompts(A, { q }),
        await searchArtifacts(A, q, ANN, 50),
        await listPages(A, { q }, ANN),
        await searchThreads(A, ANN, q, buildMatch(q), 50),
      ];
      expect(has(seen), `query ${JSON.stringify(q)} returned another org's text`).toBe(false);
    }
    // The count is not a side channel either: A's `total` for the word only B has is 0.
    expect((await query(A, { q: CANARY, include_staged: true }, ANN)).meta.total).toBe(0);
    // Positive control: the same plain word, asked in B, finds B's rows in each read.
    expect(has(await query(B, { q: CANARY }, BOB))).toBe(true);
    expect(has(await quickSearch(B, CANARY, BOB))).toBe(true);
    expect(has(await listPrompts(B, { q: CANARY }))).toBe(true);
    expect(has(await searchArtifacts(B, CANARY, BOB, 50))).toBe(true);
    expect((await searchThreads(B, BOB, CANARY, buildMatch(CANARY), 50)).length).toBe(1);
  });

  it("every row of all eight search tables carries the org of the row it indexes, after insert and after update", async () => {
    const b = await seedAll(B, BOB);
    // An update re-indexes through the AFTER UPDATE triggers; the org must follow.
    await run(env.DB, `UPDATE tickets SET title = ? WHERE id = ? AND org_id = ?`, `${CANARY} crossing fixed`, b.ticketId, ORG_B);
    await run(env.DB, `UPDATE sprints SET title = ? WHERE org_id = ? AND title = ?`, `${CANARY} sprint two`, ORG_B, `${CANARY} sprint`);

    const tables = ["docs_fts", "feed_fts", "adrs_fts", "roadmap_fts", "tickets_fts", "prompts_fts", "artifacts_fts", "chat_fts"];
    for (const t of tables) {
      const orgs = await all<{ org_id: string | null; n: number }>(env.DB, `SELECT org_id, COUNT(*) AS n FROM ${t} WHERE ${t} MATCH ? GROUP BY org_id`, `"${CANARY}"`);
      expect(orgs.map((o) => o.org_id), `${t}: the canary's rows are indexed under ${JSON.stringify(orgs)}`).toEqual([ORG_B]);
      expect(orgs[0].n).toBeGreaterThan(0);
    }
  });
});
