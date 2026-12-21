/**
 * An instance with no sandbox runner (`sandboxes: false` in its config: no `SANDBOX` binding, web/src/instance.ts
 * `hasSandboxes`) shows no Sandboxes anywhere a person could start one: no sidebar row, no Org settings tab, no
 * Platform tab, no Sandboxes row among the limits, and an old `#sandboxes` link says only that they are off.
 * trov.dev (the hosted config, which has the runner) is unchanged.
 * Pure: HTML-string assertions over real render() passes and the views.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../web/src/markdown", () => ({ renderMarkdown: (b: string) => b, renderMarkdownInline: (t: string) => t }));
import { HOSTED_INSTANCE_CONFIG, hasSandboxes, setInstanceConfig, type InstanceConfig } from "../web/src/instance";
import { render, initialState, type AppState } from "../web/src/render";
import { orgTabsFor, effectiveOrgTab } from "../web/src/org-core";
import { platformView, platformTabBar, initialPlat, platTabs, shownPlatTab, type PlatState } from "../web/src/platform";
import { planBlock, shownLimitKeys } from "../web/src/org-plan";
import { LISTED_LIMIT_KEYS, PLANS, type OrgPlanView } from "@shared/plans";

const SELF: InstanceConfig = {
  ...HOSTED_INSTANCE_CONFIG, selfHosted: true, billing: false, sandboxes: false, publicOrigin: "https://trov.example.com",
  legalEntity: null, legalPages: false,
};
afterEach(() => setInstanceConfig(HOSTED_INSTANCE_CONFIG));

const appState = (screen: AppState["screen"]): AppState => {
  const s: AppState = initialState();
  s.view = "app"; s.screen = screen; s.orgSlug = "mossgrove";
  (s as { me: unknown }).me = { handle: "ana", name: "Ana", avatar_url: null, color: "fern", identities: [], orgs: [{ slug: "mossgrove", name: "Mossgrove", role: "owner", plan: "enterprise" }], superadmin: true, pending_invites: 0 };
  return s;
};

const plan: OrgPlanView = {
  plan: "enterprise", name: PLANS.enterprise.name, description: PLANS.enterprise.description, status: "active", source: "granted", period_end: null, gift_until: null,
  entitlements: PLANS.enterprise.entitlements, overridden: [], seats: { members: 2, pending: 0 },
  usage: { seats: 2, repositories: 1, environments: 2, artifact_bytes: 0, agent_connections: 1, ai_summaries: 0, ai_runs: 0, jev_checks: 0, ai_chat: 0, tags: 0, projects: 0, project_pins: 0, sandboxes: 0 }, over: [],
};

describe("trov.dev (the runner is bound)", () => {
  it("lists Sandboxes everywhere, as before", () => {
    expect(hasSandboxes()).toBe(true);
    expect(render(appState("home"))).toContain('data-act="goSandboxes"');
    expect(orgTabsFor("owner")).toContain("sandboxes");
    expect(platTabs()).toContain("sandboxes");
    expect(platformTabBar("orgs")).toContain(">Sandboxes<");
    expect(shownLimitKeys()).toBe(LISTED_LIMIT_KEYS);
  });
});

describe("an instance with no sandbox runner", () => {
  it("has no sidebar row", () => {
    setInstanceConfig(SELF);
    const h = render(appState("home"));
    expect(h).not.toContain('data-act="goSandboxes"');
    expect(h).toContain('data-act="goFeed"');
  });
  it("has no Org settings tab, and a link to it opens the first tab", () => {
    setInstanceConfig(SELF);
    expect(orgTabsFor("owner")).not.toContain("sandboxes");
    expect(orgTabsFor("member")).not.toContain("sandboxes");
    expect(effectiveOrgTab("sandboxes", "owner")).toBe(orgTabsFor("owner")[0]);
  });
  it("has no Sandboxes tab in the Instance area, and a link to it opens its home tab, Status", () => {
    setInstanceConfig(SELF);
    expect(platTabs()).not.toContain("sandboxes");
    expect(shownPlatTab("sandboxes")).toBe("status");
    expect(platformTabBar("sandboxes")).not.toContain(">Sandboxes<");
    const p: PlatState = { ...initialPlat(), superadmin: true, tab: "sandboxes" };
    const h = platformView(p);
    expect(h).not.toContain("Daytona");
    expect(h).toContain('aria-labelledby="plat-tab-status"');
  });
  it("lists no Sandboxes limit", () => {
    setInstanceConfig(SELF);
    expect(shownLimitKeys()).not.toContain("sandboxes");
    expect(shownLimitKeys().length).toBe(LISTED_LIMIT_KEYS.length - 1);
    const block = planBlock({ status: "ready", data: plan, error: null } as never, "owner");
    expect(block).not.toMatch(/>Sandboxes</);
  });
  it("answers an old #sandboxes link with one plain line, nothing to set up", () => {
    setInstanceConfig(SELF);
    const h = render(appState("sandboxes"));
    expect(h).toContain("data-sandboxes-off");
    expect(h).toContain("Sandboxes aren't turned on for this instance.");
    expect(h).not.toContain('data-act="sbxRefresh"');
    expect(h).not.toMatch(/Daytona|trov-sandbox|DAYTONA_API_KEY/);
  });
  it("lists them again once the Worker says the runner is bound", () => {
    setInstanceConfig({ ...SELF, sandboxes: true });
    expect(render(appState("home"))).toContain('data-act="goSandboxes"');
    expect(orgTabsFor("owner")).toContain("sandboxes");
  });
});
