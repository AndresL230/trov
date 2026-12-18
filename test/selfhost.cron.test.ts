// The repo cron's subrequest budget as a deployment sets it (`TROV_CRON_SUBREQUEST_BUDGET`, src/repo/dispatch.ts
// `cronSubrequestBudget`; docs/architecture/repo-dashboard.md › The repo cron): unset or unusable is 900, as on trov.dev.
import { describe, it, expect } from "vitest";
import { CRON_SUBREQUEST_BUDGET, CRON_SUBREQUEST_BUDGET_MIN, cronSubrequestBudget, newBudget } from "../src/repo/dispatch";

describe("cronSubrequestBudget", () => {
  it("unset, blank or unusable: 900", () => {
    expect(CRON_SUBREQUEST_BUDGET).toBe(900);
    for (const v of [undefined, "", "  ", "abc", "45.5", "-50", "9", "0", "1e3", "99999999999999999999"]) {
      expect(cronSubrequestBudget({ TROV_CRON_SUBREQUEST_BUDGET: v }), String(v)).toBe(900);
    }
  });
  it("a whole number from the minimum up is the budget (Workers Free: 45)", () => {
    expect(cronSubrequestBudget({ TROV_CRON_SUBREQUEST_BUDGET: " 45 " })).toBe(45);
    expect(cronSubrequestBudget({ TROV_CRON_SUBREQUEST_BUDGET: String(CRON_SUBREQUEST_BUDGET_MIN) })).toBe(CRON_SUBREQUEST_BUDGET_MIN);
    expect(cronSubrequestBudget({ TROV_CRON_SUBREQUEST_BUDGET: "5000" })).toBe(5000);
  });
  it("is what an invocation's budget counts against", () => {
    expect(newBudget(fetch, cronSubrequestBudget({ TROV_CRON_SUBREQUEST_BUDGET: "45" })).limit).toBe(45);
  });
});
