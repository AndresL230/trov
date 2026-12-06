/**
 * Ordering Review by risk (#160; `reviewRiskRank` / `byReviewRisk`, `src/ai/jobs/review-card.ts`,
 * `GET /proposals?order=risk`, `GET /adrs?order=risk`).
 *
 * The label and its reason shipped with the `review.risk` kind; this is the order. Two rules it keeps:
 *   · A `routine` verdict stores NO suggestion, so an item at the bottom is one nothing was said about — never
 *     one judged safe to skip. `routine` is therefore not a rank of its own; it sits with the unrated.
 *   · The order is applied AFTER the suggestions are attached, so a degraded suggestion read (invariant 7)
 *     leaves the queue in its plain order rather than a wrong one.
 */
import { describe, it, expect } from "vitest";
import { byReviewRisk, reviewRiskRank, REVIEW_RISKS } from "../src/ai/jobs/review-card";
import { isReviewOrder, REVIEW_ORDERS, type AiSuggestion } from "@shared/ai-core";

const sug = (kind: string, value: unknown): AiSuggestion => ({
  id: 1, itemType: "proposal", itemRef: "doc:x@2", kind, value, label: "l", reason: "r",
  confidence: 0.9, cites: [], state: "open",
} as AiSuggestion);
const risk = (r: string): AiSuggestion[] => [sug("review.risk", { risk: r, label: r })];

describe("the order vocabulary", () => {
  it("is `queue` (the plain order, the default) and `risk`, and nothing else is accepted", () => {
    expect(REVIEW_ORDERS).toEqual(["queue", "risk"]);
    expect(isReviewOrder("risk")).toBe(true);
    expect(isReviewOrder("queue")).toBe(true);
    for (const v of ["decision", "RISK", "", "created_at", null, 3]) expect([v, isReviewOrder(v)]).toEqual([v, false]);
  });
});

describe("reviewRiskRank", () => {
  it("ranks by how risky the label is, in the order the vocabulary already states", () => {
    expect(REVIEW_RISKS).toEqual(["decision", "contradicts", "process", "routine"]);
    expect(reviewRiskRank(risk("decision"))).toBe(0);
    expect(reviewRiskRank(risk("contradicts"))).toBe(1);
    expect(reviewRiskRank(risk("process"))).toBe(2);
  });

  it("puts `routine` and the unrated together at the end: neither is ranked", () => {
    const last = REVIEW_RISKS.length;
    expect(reviewRiskRank(risk("routine"))).toBe(last);
    expect(reviewRiskRank(undefined)).toBe(last);
    expect(reviewRiskRank([])).toBe(last);
    // A value from a later build, or a shape that is not a risk at all, is unranked rather than guessed.
    expect(reviewRiskRank(risk("catastrophic"))).toBe(last);
    expect(reviewRiskRank([sug("review.risk", "decision")])).toBe(last);
    expect(reviewRiskRank([sug("review.risk", null)])).toBe(last);
  });

  it("reads only its own kind: another kind's value never ranks an item", () => {
    expect(reviewRiskRank([sug("ticket.priority", { risk: "decision" })])).toBe(REVIEW_RISKS.length);
    // …and finds the risk among several kinds on one item.
    expect(reviewRiskRank([sug("tag.fit", { tag: "ui" }), ...risk("contradicts")])).toBe(1);
  });
});

describe("byReviewRisk", () => {
  const row = (slug: string, r?: string) => ({ slug, ...(r ? { ai: risk(r) } : {}) });

  it("leads with the labelled ones and keeps the queue's own order inside each rank", () => {
    const rows = [row("a"), row("b", "process"), row("c", "decision"), row("d"), row("e", "process"), row("f", "contradicts")];
    expect(byReviewRisk(rows).map((r) => r.slug)).toEqual(["c", "f", "b", "e", "a", "d"]);
  });

  it("is stable, so pressing it twice changes nothing and the same read gives the same order", () => {
    const rows = [row("a", "decision"), row("b"), row("c", "decision"), row("d")];
    const once = byReviewRisk(rows).map((r) => r.slug);
    expect(once).toEqual(["a", "c", "b", "d"]);
    expect(byReviewRisk(byReviewRisk(rows)).map((r) => r.slug)).toEqual(once);
  });

  it("with NO suggestions at all — the switch off, or a read that degraded — it is the plain order", () => {
    const rows = [row("a"), row("b"), row("c")];
    expect(byReviewRisk(rows).map((r) => r.slug)).toEqual(["a", "b", "c"]);
    expect(byReviewRisk([])).toEqual([]);
  });

  it("does not mutate what it was given", () => {
    const rows = [row("a"), row("b", "decision")];
    const before = rows.map((r) => r.slug);
    byReviewRisk(rows);
    expect(rows.map((r) => r.slug)).toEqual(before);
  });

  it("a `routine`-labelled item does not jump above an unrated one", () => {
    // Both are unranked, so the queue's order decides — `routine` never reads as "lower priority than unknown".
    expect(byReviewRisk([row("unrated"), row("routine", "routine")]).map((r) => r.slug)).toEqual(["unrated", "routine"]);
    expect(byReviewRisk([row("routine", "routine"), row("unrated")]).map((r) => r.slug)).toEqual(["routine", "unrated"]);
  });
});
