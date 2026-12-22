/**
 * Someone's own instance (web/src/instance.ts, SELF_HOSTING.md), as the web app draws it:
 *
 *  • the config: trov.dev's by default, the build's over it, the Worker's answer (`GET /api/instance`) checked
 *    field by field, any failure keeps what was known
 *  • signed out: the sign-in card with only the providers it has, no plans, no TrovLabs terms, the source link
 *  • Settings › Help, the footer, the Plan tiles: no TrovLabs terms, no pricing, no plan to buy
 *  • trov.dev unchanged: every one of those as before when the config is the hosted one
 *  • the build side (web/instance-build.ts): env → settings, the literals it swaps
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  HOSTED_INSTANCE_CONFIG, buildInstanceConfig, getInstanceConfig, loadInstanceConfig, parseInstanceConfig, setInstanceConfig,
  signInProviders, type InstanceConfig,
} from "../web/src/instance";
import { initialState, legalLinksRow, render, selfHostedSignInCard, accountSection } from "../web/src/render";
import { siteFooter, pricingNavLink, selfHostNavLink } from "../web/src/site-chrome";
import { landingView } from "../web/src/landing";
import { pricingSection } from "../web/src/pricing";
import { planBlock } from "../web/src/org-plan";
import { instanceFromEnv, swapOrigin, swapRepo } from "../web/instance-build";
import { PLANS, type OrgPlanView } from "@shared/plans";

const SELF: InstanceConfig = {
  selfHosted: true, signIn: { github: false, google: true }, signup: "restricted", billing: false, ai: true, sandboxes: false,
  publicOrigin: "https://trov.example.com", sourceRepo: "https://github.com/acme/trov", legalEntity: "Acme Inc.", legalPages: false,
  mailFrom: "trov@example.com", contactEmail: "ops@example.com", sharesReports: false,
};
afterEach(() => setInstanceConfig(HOSTED_INSTANCE_CONFIG));

describe("the config", () => {
  it("is trov.dev's with nothing else known, and the build's over it", () => {
    expect(getInstanceConfig()).toEqual(HOSTED_INSTANCE_CONFIG);
    expect(buildInstanceConfig(null)).toBe(HOSTED_INSTANCE_CONFIG);
    const built = buildInstanceConfig({ selfHosted: true, publicOrigin: "https://trov.example.com", signIn: { github: true, google: false } });
    expect(built).toMatchObject({ selfHosted: true, billing: false, ai: false, sandboxes: false, legalEntity: null, legalPages: false, publicOrigin: "https://trov.example.com", signIn: { github: true, google: false } });
    expect(buildInstanceConfig({ selfHosted: true, legalEntity: "Acme Inc." }).legalPages).toBe(false);
  });
  it("takes the Worker's answer only when every field is right", () => {
    expect(parseInstanceConfig({ ...SELF, publicOrigin: "https://trov.example.com/" })).toEqual(SELF);
    expect(parseInstanceConfig({ ...SELF, signIn: { github: "yes", google: true } })).toBeNull();
    expect(parseInstanceConfig({ ...SELF, sourceRepo: "javascript:alert(1)" })).toBeNull();
    expect(parseInstanceConfig({ ...SELF, legalEntity: 3 })).toBeNull();
    expect(parseInstanceConfig("nope")).toBeNull();
    // An answer from before the contract named legalPages and mailFrom: read as it meant them.
    const { legalPages: _l, mailFrom: _m, ...older } = SELF;
    expect(parseInstanceConfig(older)).toEqual({ ...SELF, mailFrom: HOSTED_INSTANCE_CONFIG.mailFrom });
    expect(parseInstanceConfig({ ...SELF, legalPages: "no" })).toBeNull();
    // Whether AI can run: the Worker's boolean. An older Worker does not say: yes on trov.dev, not known (so no) on a copy.
    expect(parseInstanceConfig({ ...SELF, ai: false })?.ai).toBe(false);
    const { ai: _a, ...noAi } = SELF;
    expect(parseInstanceConfig(noAi)?.ai).toBe(false);
    expect(parseInstanceConfig({ ...noAi, selfHosted: false })?.ai).toBe(true);
    // Sharing reports: only a plain yes from a self-hosted copy. An older Worker, a string or trov.dev is no.
    expect(parseInstanceConfig({ ...SELF, sharesReports: true })?.sharesReports).toBe(true);
    const { sharesReports: _s, ...before } = SELF;
    for (const cfg of [before, { ...SELF, sharesReports: "true" }, { ...SELF, selfHosted: false, sharesReports: true }]) expect(parseInstanceConfig(cfg)?.sharesReports).toBe(false);
  });
  it("loads once, and keeps what it knew when the Worker does not answer", async () => {
    const asked: string[] = [];
    const cfg = await loadInstanceConfig(async (url) => { asked.push(String(url)); return new Response("not found", { status: 404 }); });
    expect(asked).toEqual(["/api/instance"]);
    expect(cfg).toEqual(HOSTED_INSTANCE_CONFIG);
  });
  it("offers both providers when it knows of none", () => {
    setInstanceConfig({ ...SELF, signIn: { github: false, google: false } });
    expect(signInProviders()).toEqual(["github", "google"]);
  });
});

describe("signed out", () => {
  it("is the instance's sign-in card, with its providers only", () => {
    setInstanceConfig(SELF);
    const html = render(initialState());
    expect(html).toContain("data-selfhost-signin");
    expect(html).toContain('data-act="signInGoogle"');
    expect(html).not.toContain('data-act="signIn"');
    expect(html).not.toContain("site-signin"); // not the landing's dialog
    expect(html).toContain("data-signup-restricted");
    expect(html).toContain("Run by Acme Inc.");
    expect(html).toContain('href="/source"');
    expect(html).not.toMatch(/Terms of Service|TrovLabs|\/pricing/);
  });
  it("lists both buttons, GitHub first, when both are set up", () => {
    setInstanceConfig({ ...SELF, signIn: { github: true, google: true }, signup: "open", legalEntity: null });
    const card = selfHostedSignInCard();
    expect(card.indexOf('data-act="signIn"')).toBeLessThan(card.indexOf('data-act="signInGoogle"'));
    expect(card).not.toContain("Run by");
    expect(card).not.toContain("data-signup-restricted");
  });
  it("is still trov.dev's landing on trov.dev", () => {
    const html = render(initialState());
    expect(html).not.toContain("data-selfhost-signin"); // the landing (a lazy chunk: render.landing.test.ts draws it)
  });
  it("says why a new person was refused", () => {
    setInstanceConfig(SELF);
    const html = render({ ...initialState(), authStep: "signupDenied" });
    expect(html).toContain("data-signup-denied");
    expect(html).toContain("only lets in people its operator allows");
    expect(html).toContain("the email address or GitHub account the invitation names");
    expect(html).toContain("mailto:ops@example.com");
  });
});

describe("the app's trov.dev parts", () => {
  const plan: OrgPlanView = {
    plan: "enterprise", name: PLANS.enterprise.name, description: PLANS.enterprise.description, status: "active", source: "granted", period_end: null, gift_until: null,
    entitlements: PLANS.enterprise.entitlements, overridden: [], seats: { members: 2, pending: 0 },
    usage: { seats: 2, repositories: 1, environments: 2, artifact_bytes: 0, agent_connections: 1, ai_summaries: 0, ai_runs: 0, jev_checks: 0, ai_chat: 0, tags: 0, projects: 0, project_pins: 0, sandboxes: 0 }, over: [],
  };
  it("Settings › Help: the source and the notices, no TrovLabs terms", () => {
    expect(legalLinksRow()).toContain("/terms");
    setInstanceConfig(SELF);
    const row = legalLinksRow();
    expect(row).not.toMatch(/\/terms|\/privacy|\/refunds/);
    expect(row).toContain('href="/source"');
    expect(row).toContain("Third-party notices");
  });
  it("Org settings: the limits, and no plan to buy or ask Trov about", () => {
    const hosted = planBlock({ status: "ready", data: plan, error: null } as never, "owner");
    expect(hosted).toContain("cnpy-org-gen-plan");
    setInstanceConfig(SELF);
    const self = planBlock({ status: "ready", data: plan, error: null } as never, "owner");
    expect(self).not.toContain("cnpy-org-gen-plan");
    expect(self).not.toContain("contact Trov");
    expect(self).toContain("cnpy-org-gen-limits");
  });
  it("the footer and the nav: the instance's address and company, no pricing or terms", () => {
    expect(siteFooter()).toContain("TrovLabs");
    expect(pricingNavLink()).toContain("/pricing");
    setInstanceConfig(SELF);
    const foot = siteFooter();
    expect(foot).toContain("mailto:ops@example.com");
    expect(foot).toContain("Acme Inc.");
    expect(foot).not.toMatch(/TrovLabs|\/pricing|\/terms|hello@trov\.dev/);
    expect(pricingNavLink()).toBe("");
  });
  it("it does not advertise self-hosting: no nav or footer link, no Run it yourself block, no line under the plans", () => {
    const landing = () => landingView({ dark: false, signInOpen: false, signedIn: true, seen: new Set(), menuOpen: true });
    expect(selfHostNavLink()).toContain('href="/docs/self-hosting"');
    expect(siteFooter()).toContain('<a href="/docs/self-hosting">Self-hosting</a>');
    expect(landing()).toContain('id="site-selfhost"');
    expect(landing().match(/>Self-host</g)).toHaveLength(2); // the bar and the menu
    expect(pricingSection()).toContain("data-selfhost-note");
    setInstanceConfig(SELF);
    expect(selfHostNavLink()).toBe("");
    expect(siteFooter()).not.toContain("self-hosting");
    expect(landing()).not.toMatch(/site-selfhost|Run it yourself|>Self-host</); // the bar, the menu and the block
    expect(pricingSection()).not.toContain("data-selfhost-note");
  });
  it("Settings › Account: no Link button for a provider the instance has no credentials for", () => {
    const me = { handle: "octo", name: null, identities: [{ provider: "google", label: "octo@example.com" }] };
    setInstanceConfig(SELF);
    const html = accountSection({ ...initialState(), me } as never);
    expect(html).toContain('data-provider="google"');
    expect(html).not.toContain('data-provider="github"');
  });
});

describe("the build (web/instance-build.ts)", () => {
  it("is trov.dev's with nothing set, and refuses a broken value", () => {
    expect(instanceFromEnv({})).toBeNull();
    expect(instanceFromEnv({ TROV_SELF_HOSTED: "true", TROV_PUBLIC_ORIGIN: "https://trov.example.com/", TROV_SIGN_IN: "google", TROV_SOURCE_REPO: "https://github.com/acme/trov/" }))
      .toEqual({ selfHosted: true, publicOrigin: "https://trov.example.com", signIn: { github: false, google: true }, sourceRepo: "https://github.com/acme/trov" });
    expect(() => instanceFromEnv({ TROV_PUBLIC_ORIGIN: "trov.example.com" })).toThrow(/TROV_PUBLIC_ORIGIN/);
    expect(() => instanceFromEnv({ TROV_SIGN_IN: "gitlab" })).toThrow(/TROV_SIGN_IN/);
  });
  it("swaps trov.dev's origin and repository, and nothing that only starts like them", () => {
    expect(swapOrigin('a "https://trov.dev" https://trov.dev/mcp https://trov.devx https://trov.dev.example.com', "https://t.example.com"))
      .toBe('a "https://t.example.com" https://t.example.com/mcp https://trov.devx https://trov.dev.example.com');
    expect(swapRepo("https://github.com/AndresL230/trov/tree/abc https://github.com/AndresL230/trov-plugin", "https://github.com/acme/trov"))
      .toBe("https://github.com/acme/trov/tree/abc https://github.com/AndresL230/trov-plugin");
  });
});
