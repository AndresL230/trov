/**
 * Reading the Feed BY importance (#164; `get_feed`'s `importance` / `order`, `GET /feed?importance=&order=`).
 *
 * The rule the whole feature rests on: a rating is something Sift WROTE, and an unrated entry has no rating at
 * all — it is unknown, never a guessed `routine` (`ai.md` › Jobs › `feed.importance`). So no filter here ever
 * returns the unrated, and the importance order leaves routine and unrated TOGETHER after the rated ones rather
 * than ranking them. A rating is also a record (owner ruling Q32), so both work with the org's AI switch off.
 */
import { describe, it, expect } from "vitest";
import { call, exec, one } from "./helpers/orgs";
import { cookieFor } from "./helpers/persons";
import { tenantCtx, ORG_A, ORG_B } from "./helpers/tenant";
import { get_feed } from "../src/tools/reads";
import type { FeedRow } from "@shared/rows";
import { importancesFor, isFeedImportanceFilter, isFeedOrder, FEED_IMPORTANCE_FILTERS, FEED_ORDERS } from "@shared/ai-core";

/** Four entries in ORG_A, oldest to newest: breaking, unrated, notable, routine. */
async function seedRated(): Promise<void> {
  const rows: [number, string, string | null, string][] = [
    [9001, "breaking one", "breaking", "2026-11-01T10:00:00.000Z"],
    [9002, "unrated one", null, "2026-11-02T10:00:00.000Z"],
    [9003, "notable one", "notable", "2026-11-03T10:00:00.000Z"],
    [9004, "routine one", "routine", "2026-11-04T10:00:00.000Z"],
  ];
  for (const [id, summary, importance, at] of rows) {
    await exec(
      `INSERT INTO feed (id, org_id, author, summary, brief, body, artifacts, created_at, importance)
       VALUES (?, ?, 'AndresL230', ?, NULL, NULL, NULL, ?, ?)`,
      id, ORG_A, summary, at, importance);
  }
  // One in the OTHER org, rated breaking: no read below may ever see it.
  await exec(
    `INSERT INTO feed (id, org_id, author, summary, brief, body, artifacts, created_at, importance)
     VALUES (9101, ?, 'bob', 'other org breaking', NULL, NULL, NULL, '2026-11-05T10:00:00.000Z', 'breaking')`, ORG_B);
}
const summaries = (rows: FeedRow[]): string[] => rows.filter((r) => r.id >= 9001).map((r) => r.summary);

describe("the filter and order vocabulary (shared/ai-core.ts)", () => {
  it("`notable` means notable OR breaking, `breaking` only breaking, and `all` narrows nothing", () => {
    expect(importancesFor("breaking")).toEqual(["breaking"]);
    expect(importancesFor("notable")).toEqual(["breaking", "notable"]);
    expect(importancesFor("all")).toBeNull();
    // There is deliberately no option that asks for `routine`: on its own it would read as "the unimportant ones"
    // while saying nothing about the unrated, which outnumber them.
    expect(FEED_IMPORTANCE_FILTERS).toEqual(["all", "notable", "breaking"]);
    expect(FEED_ORDERS).toEqual(["recent", "importance"]);
  });

  it("the guards refuse anything else, so a stray query string cannot reach SQL", () => {
    for (const v of ["routine", "ROUTINE", "", "1", "drop", null, undefined, 7]) expect([v, isFeedImportanceFilter(v)]).toEqual([v, false]);
    for (const v of ["created_at", "importance DESC", "", null]) expect([v, isFeedOrder(v)]).toEqual([v, false]);
    expect(isFeedImportanceFilter("notable")).toBe(true);
    expect(isFeedOrder("importance")).toBe(true);
  });
});

describe("get_feed({ importance })", () => {
  it("returns only the entries Sift RATED one of them — never the unrated", async () => {
    await seedRated();
    const ctx = await tenantCtx();
    expect(summaries(await get_feed(ctx, { importance: ["breaking"] }))).toEqual(["breaking one"]);
    expect(summaries(await get_feed(ctx, { importance: ["breaking", "notable"] }))).toEqual(["notable one", "breaking one"]);
    // Asking for `routine` gives the rated-routine one and NOT the unrated: unknown is not routine.
    const routine = await get_feed(ctx, { importance: ["routine"] });
    expect(summaries(routine)).toEqual(["routine one"]);
    expect(summaries(routine)).not.toContain("unrated one");
    // No filter, or an empty one, leaves every entry in place.
    expect(summaries(await get_feed(ctx, {}))).toEqual(["routine one", "notable one", "unrated one", "breaking one"]);
    expect(summaries(await get_feed(ctx, { importance: [] }))).toEqual(["routine one", "notable one", "unrated one", "breaking one"]);
  });

  it("binds the org like every other read: the other org's breaking entry is never returned", async () => {
    await seedRated();
    for (const f of [["breaking"], ["breaking", "notable"]] as const) {
      const rows = await get_feed(await tenantCtx(), { importance: [...f] });
      expect(rows.map((r) => r.summary)).not.toContain("other org breaking");
    }
  });
});

describe("get_feed({ order })", () => {
  it("`importance` leads with breaking then notable, and leaves routine and unrated together after them", async () => {
    await seedRated();
    expect(summaries(await get_feed(await tenantCtx(), { order: "importance" })))
      // breaking, notable, then the rest newest-first — routine (Nov 4) before unrated (Nov 2), neither ranked
      .toEqual(["breaking one", "notable one", "routine one", "unrated one"]);
  });

  it("`recent` is the plain order, and the default is unchanged", async () => {
    await seedRated();
    const ctx = await tenantCtx();
    const plain = ["routine one", "notable one", "unrated one", "breaking one"];
    expect(summaries(await get_feed(ctx, { order: "recent" }))).toEqual(plain);
    expect(summaries(await get_feed(ctx, {}))).toEqual(plain);
  });

  it("the order is total, so the same page comes back the same way twice", async () => {
    await seedRated();
    const ctx = await tenantCtx();
    const once = summaries(await get_feed(ctx, { order: "importance" }));
    expect(summaries(await get_feed(ctx, { order: "importance" }))).toEqual(once);
  });

  it("the filter and the order compose, and the LIMIT applies after both", async () => {
    await seedRated();
    const ctx = await tenantCtx();
    expect(summaries(await get_feed(ctx, { importance: ["breaking", "notable"], order: "importance" })))
      .toEqual(["breaking one", "notable one"]);
    expect(summaries(await get_feed(ctx, { order: "importance", limit: 1 }))).toEqual(["breaking one"]);
  });
});

describe("GET /feed?importance=&order=", () => {
  it("passes both through, and works with the org's AI switch OFF — a rating is a record", async () => {
    await seedRated();
    await exec(`UPDATE orgs SET ai_automation = 0 WHERE id = ?`, ORG_A);
    const cookie = await cookieFor("AndresL230", { member: false });
    const r = await call<{ feed: FeedRow[] }>("GET", "/api/o/saplinglearn/feed?importance=notable&order=importance", cookie);
    expect(r.status).toBe(200);
    expect(summaries(r.json.feed)).toEqual(["breaking one", "notable one"]);
    expect((await one<{ ai_automation: number }>(`SELECT ai_automation FROM orgs WHERE id = ?`, ORG_A))?.ai_automation).toBe(0);
  });

  it("ignores a value that is not one of ours rather than refusing: the Feed still draws, plainly", async () => {
    await seedRated();
    const cookie = await cookieFor("AndresL230", { member: false });
    const plain = ["routine one", "notable one", "unrated one", "breaking one"];
    for (const qs of ["importance=routine", "importance=whatever", "order=created_at", "order=importance%20DESC", "importance=&order="]) {
      const r = await call<{ feed: FeedRow[] }>("GET", `/api/o/saplinglearn/feed?${qs}`, cookie);
      expect([qs, r.status]).toEqual([qs, 200]);
      expect([qs, summaries(r.json.feed)]).toEqual([qs, plain]);
    }
  });
});
