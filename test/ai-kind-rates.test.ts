/**
 * Accept and dismiss rates per kind (#158) — the last unbuilt piece of the responsibility work: whether a kind
 * is any good is what people do with it. `aiKindRates` folds `(kind, state, n)`; `GET /api/platform/usage`
 * carries `ai_kinds`; Platform › Usage draws the strip.
 *
 * The rule throughout: a rate nobody has decided is NULL, never 0 — invariant 7, unknown is not a number. And
 * `superseded` is not a judgement (the item moved on), so it never counts toward a rate.
 */
import { describe, it, expect } from "vitest";
import { call, exec } from "./helpers/orgs";
import { cookieFor } from "./helpers/persons";
import { ORG_A, ORG_B } from "./helpers/tenant";
import { aiKindRates } from "../src/platform/usage";
import { acceptRate } from "@shared/ai-core";
import type { PlatformUsageResponse } from "@shared/orgs";

const SUPERADMIN = "AndresL230";

describe("acceptRate", () => {
  it("is the share of the DECIDED ones, and null when none are", () => {
    expect(acceptRate(3, 1)).toBe(0.75);
    expect(acceptRate(1, 0)).toBe(1);
    expect(acceptRate(0, 2)).toBe(0);
    // Nothing decided: null, never 0 — a 0 here would read as "everything was dismissed".
    expect(acceptRate(0, 0)).toBeNull();
    expect(acceptRate(1, 2)).toBe(0.333); // three decimals
  });
});

describe("aiKindRates", () => {
  it("counts each state per kind and works the rate over the decided ones only", () => {
    expect(aiKindRates([
      { kind: "ticket.category", state: "accepted", n: 6 },
      { kind: "ticket.category", state: "dismissed", n: 2 },
      { kind: "ticket.category", state: "open", n: 3 },
      { kind: "ticket.category", state: "superseded", n: 4 },
    ])).toEqual([{ kind: "ticket.category", accepted: 6, dismissed: 2, open: 3, superseded: 4, accept_rate: 0.75 }]);
  });

  it("a kind nobody has decided reports null, with its waiting count intact", () => {
    expect(aiKindRates([{ kind: "review.risk", state: "open", n: 5 }]))
      .toEqual([{ kind: "review.risk", accepted: 0, dismissed: 0, open: 5, superseded: 0, accept_rate: null }]);
    // Superseded only is the same: nobody judged any of them.
    expect(aiKindRates([{ kind: "review.risk", state: "superseded", n: 9 }])[0].accept_rate).toBeNull();
  });

  it("orders by how much a kind was suggested, then by name, so the table never reshuffles", () => {
    const rates = aiKindRates([
      { kind: "tag.fit", state: "accepted", n: 2 },
      { kind: "ticket.priority", state: "accepted", n: 10 },
      { kind: "unplaced.destination", state: "open", n: 2 },
      { kind: "review.risk", state: "dismissed", n: 5 },
    ]);
    expect(rates.map((r) => r.kind)).toEqual(["ticket.priority", "review.risk", "tag.fit", "unplaced.destination"]);
    // Two kinds of equal weight fall back to the name, both ways round in the input.
    const tie = [{ kind: "b.kind", state: "open", n: 1 }, { kind: "a.kind", state: "open", n: 1 }];
    expect(aiKindRates(tie).map((r) => r.kind)).toEqual(["a.kind", "b.kind"]);
    expect(aiKindRates([...tie].reverse()).map((r) => r.kind)).toEqual(["a.kind", "b.kind"]);
  });

  it("a state this build does not know is counted in the weight but in no bucket", () => {
    const [r] = aiKindRates([{ kind: "k", state: "accepted", n: 1 }, { kind: "k", state: "from_the_future", n: 7 }]);
    expect(r).toEqual({ kind: "k", accepted: 1, dismissed: 0, open: 0, superseded: 0, accept_rate: 1 });
  });

  it("nothing in, nothing out", () => expect(aiKindRates([])).toEqual([]));
});

describe("GET /api/platform/usage › ai_kinds", () => {
  const suggestion = (org: string, kind: string, state: string, at: string, id: number) => exec(
    `INSERT INTO ai_suggestions (id, org_id, item_type, item_ref, kind, value_json, confidence, reason, model, prompt_version, state, created_at, decided_by, decided_at)
     VALUES (?, ?, 'ticket', '1', ?, '"x"', 0.9, 'because', 'm', 'v1', ?, ?, NULL, NULL)`,
    id, org, kind, state, at);

  it("folds every organization's suggestions in the window, busiest kind first", async () => {
    const today = new Date().toISOString();
    await suggestion(ORG_A, "ticket.category", "accepted", today, 7001);
    await suggestion(ORG_A, "ticket.category", "dismissed", today, 7002);
    await suggestion(ORG_B, "ticket.category", "accepted", today, 7003); // another org counts too: this is the platform's view
    await suggestion(ORG_A, "review.risk", "open", today, 7004);

    const r = await call<PlatformUsageResponse>("GET", "/api/platform/usage?days=30", await cookieFor(SUPERADMIN, { member: false }));
    expect(r.status).toBe(200);
    const kinds = r.json.ai_kinds ?? [];
    expect(kinds.find((k) => k.kind === "ticket.category")).toEqual({ kind: "ticket.category", accepted: 2, dismissed: 1, open: 0, superseded: 0, accept_rate: 0.667 });
    expect(kinds.find((k) => k.kind === "review.risk")).toEqual({ kind: "review.risk", accepted: 0, dismissed: 0, open: 1, superseded: 0, accept_rate: null });
    expect(kinds[0].kind).toBe("ticket.category");
  });

  it("leaves out a suggestion made before the window, and the field entirely when nothing was suggested in it", async () => {
    await suggestion(ORG_A, "tag.fit", "accepted", "2020-01-01T00:00:00.000Z", 7010);
    const cookie = await cookieFor(SUPERADMIN, { member: false });
    const r = await call<PlatformUsageResponse>("GET", "/api/platform/usage?days=7", cookie);
    expect(r.status).toBe(200);
    expect(r.json.ai_kinds).toBeUndefined(); // no table of zeros: the screen says nothing was suggested
  });
});
