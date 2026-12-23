/**
 * Someone's own instance (SELF_HOSTING.md) and its agents:
 *
 *  • connecting Claude Code: the plugin's `.mcp.json` names trov.dev (plugins/trov), so Settings › MCP access, the
 *    guided setup and the Guide show `claude mcp add … <this instance>/mcp` as the first step instead of the plugin,
 *    with no "without the plugin" alternative; the browser sign-in that follows is unchanged
 *  • the public docs (/docs/*): no trov.dev plans or prices, no "Go to trov.dev", no plugin install, and the MCP
 *    reference's hints as this instance's server sends them
 *  • trov.dev: every one of those exactly as before
 */
import { afterEach, describe, expect, it } from "vitest";
import { HOSTED_INSTANCE_CONFIG, setInstanceConfig, type InstanceConfig } from "../web/src/instance";
import { connectSteps, connectsByHand, PLUGIN_INSTALL, browserConnectCommand } from "../web/src/mcp-connect";
import { mcpAccessSection, render, initialState } from "../web/src/render";
import { agentStep, initialWelcomeUi, type WelcomeProps } from "../web/src/welcome";
import { docsMarkdown } from "../web/src/docs-content";
import { DOCS_PAGES } from "@shared/site-pages";
import { MCP_ERROR_HINTS, instanceHint } from "@shared/error-hints";
import { llmsFullTxt, llmsTxt, markdownPages } from "../web/src/llms";
import { siteFooter } from "../web/src/site-chrome";

const SELF: InstanceConfig = {
  ...HOSTED_INSTANCE_CONFIG, selfHosted: true, billing: false, sandboxes: false, publicOrigin: "https://trov.example.com",
  signIn: { github: true, google: false }, legalEntity: null, legalPages: false,
};
afterEach(() => setInstanceConfig(HOSTED_INSTANCE_CONFIG));

const ME = { handle: "alice", name: null, avatar_url: null, color: "moss" as const, identities: [], orgs: [{ slug: "mossgrove", name: "Mossgrove", role: "member" as const }], superadmin: false, pending_invites: 0 };
const mcpState = { grants: { status: "ok" as const, data: [] }, grantRevokeArm: null, grantsAll: false } as unknown as Parameters<typeof mcpAccessSection>[0];
const welcome = (): WelcomeProps => ({
  org: { slug: "acme", name: "Acme Robotics", role: "owner" }, step: "agent", me: { handle: "ines", name: null, identities: [] },
  grants: { status: "ok", data: [] }, tokens: { status: "ok", data: [] }, started: { status: "ok", data: null }, wel: { ...initialWelcomeUi(), step: "agent" },
} as unknown as WelcomeProps);
const guide = () => render({ ...initialState(), view: "app" as const, screen: "guide" as const, me: ME } as never);
const docs = (key: string) => docsMarkdown(DOCS_PAGES.find((p) => p.key === key)!);

describe("trov.dev: the plugin, as before", () => {
  it("every connect surface leads with the plugin and offers the by-hand command beside it", () => {
    expect(connectsByHand()).toBe(false);
    expect(connectSteps()).toContain("Install the Trov plugin in Claude Code:");
    expect(connectSteps()).toContain('data-act="copyPluginInstall"');
    expect(mcpAccessSection(mcpState)).toContain("Set it up without the plugin");
    expect(agentStep(welcome())).toContain('data-act="welcomeByHand"');
    expect(guide()).toContain("/plugin install trov@trov");
  });
  it("the docs keep trov.dev's sign-in, plans and plugin", () => {
    const setup = docs("docs-setup");
    expect(setup).toContain("Go to [trov.dev](https://trov.dev/)");
    expect(setup).toMatch(/\(\[pricing\]\(https:\/\/trov\.dev\/pricing\)\)/);
    expect(setup).toContain(PLUGIN_INSTALL);
    expect(docs("docs-connect")).toContain("**With the plugin (recommended).**");
    expect(docs("docs-concepts")).toContain("the plan and its billing are an owner's");
    expect(docs("docs-mcp-tools")).toContain(`- \`plan_limit\`: ${MCP_ERROR_HINTS.plan_limit}`);
  });
});

describe("a self-hosted instance: claude mcp add with its own address", () => {
  it("the steps add the server by hand, then sign in as before", () => {
    setInstanceConfig(SELF);
    expect(connectsByHand()).toBe(true);
    const steps = connectSteps("Acme");
    expect(steps).toContain("Add the Trov server to Claude Code:");
    expect(steps).toContain(browserConnectCommand());
    expect(steps).toContain('data-act="copyBrowserConnect"');
    expect(steps).not.toContain("/plugin");
    expect(steps).toContain("Authenticate");
  });
  it("Settings › MCP access and the guided setup offer no 'without the plugin' alternative", () => {
    setInstanceConfig(SELF);
    expect(mcpAccessSection(mcpState)).not.toMatch(/without the plugin|\/plugin/);
    expect(agentStep(welcome())).not.toMatch(/without the plugin|welcomeByHand|\/plugin/);
  });
  it("the Guide says to add the server, and drops the plugin troubleshooting and the Free plan", () => {
    setInstanceConfig(SELF);
    const html = guide();
    expect(html).toContain("Claude Code: add the server");
    expect(html).toContain("claude mcp add --transport http --scope user trov");
    expect(html).not.toMatch(/\/plugin (install|marketplace)|Set it up without the plugin|a Free one|Free organization/);
    // …and what only a plan sets: no one plan is sold on an instance.
    expect(html).not.toMatch(/Your plan sets|come with Pro|paid plans/);
  });
});

describe("a self-hosted build's public docs", () => {
  it("Set up Trov: this instance, its providers, no plans, no plugin", () => {
    setInstanceConfig(SELF);
    const setup = docs("docs-setup");
    expect(setup).toContain("Open [this instance](");
    expect(setup).toContain("sign in with **GitHub**.");
    expect(setup).not.toMatch(/Google sign-in takes|Go to \[trov\.dev\]|\/pricing|\/privacy|Privacy Policy|per seat|\bPro\b|\bFree\b/);
    expect(setup).not.toContain(PLUGIN_INSTALL);
    expect(setup).toContain("claude mcp add --transport http --scope user trov");
    expect(setup).toContain("no plans to buy");
  });
  it("Connect: the command, and why the plugin is not it", () => {
    setInstanceConfig(SELF);
    const connect = docs("docs-connect");
    expect(connect).not.toMatch(/\/plugin (install|marketplace)|With the plugin \(recommended\)|plugin's own `\.mcp\.json`/);
    expect(connect).toContain("The Trov plugin connects to the hosted service, so it does not reach this instance.");
    expect(connect).toContain("claude mcp add --transport http --scope user trov");
  });
  it("Self-hosting: the same text as trov.dev's, which names no plan, price or address of the hosted service", () => {
    const hosted = docs("docs-self-hosting");
    setInstanceConfig(SELF);
    const own = docs("docs-self-hosting");
    expect(own).toBe(hosted);
    expect(own).not.toMatch(/trov\.dev\/|hello@trov\.dev|\/pricing|\bPro\b|\bEnterprise\b|per seat/);
    expect(llmsTxt()).toContain("/docs/self-hosting.md");
    expect(markdownPages().map((p) => p.page.key)).toContain("docs-self-hosting");
  });
  it("the guides: no plan or price, and the plugin's skills only from a fork", () => {
    const keys = ["docs-parallel-sessions", "docs-handoffs", "docs-team-memory"];
    for (const key of keys) expect(docs(key), key).not.toContain("The Trov plugin connects to the hosted service.");
    setInstanceConfig(SELF);
    for (const key of keys) expect(docs(key), key).not.toMatch(/\/pricing|\bPro\b|\bEnterprise\b|per seat|\/plugin install/);
    for (const key of keys.slice(0, 2)) expect(docs(key), key).toContain("The Trov plugin connects to the hosted service. To run its skills against this instance, install it from a fork");
    expect(llmsTxt()).toContain("/docs/handoffs.md");
  });
  it("the FAQ: no price, demo, Privacy Policy or shutdown question, and its AI and storage answers are the instance's", () => {
    expect(docs("docs-faq")).toContain("https://trov.dev/demo/");
    setInstanceConfig(SELF);
    const own = docs("docs-faq");
    expect(own).not.toMatch(/\/demo|\/pricing|\/privacy|\/terms|Privacy Policy|per seat|\bPro\b|shuts down|TypeSafe AI does not train/);
    expect(own).toContain("Nothing, unless whoever runs this instance has added a provider's key.");
    expect(own).toContain("On the Cloudflare account of whoever runs this instance.");
    expect(llmsTxt()).toContain("/docs/faq.md");
  });
  it("Concepts and the MCP reference: no billing, and the instance's own hints", () => {
    setInstanceConfig(SELF);
    expect(docs("docs-concepts")).not.toMatch(/billing/);
    const tools = docs("docs-mcp-tools");
    expect(tools).not.toContain("trov.dev/pricing");
    expect(tools).toContain(instanceHint(MCP_ERROR_HINTS.plan_limit, { selfHosted: true }));
    expect(tools).not.toMatch(/\*\*Plan limits\*\*/);
  });
});

describe("a self-hosted build's llms.txt, llms-full.txt and footer", () => {
  it("trov.dev: the hosted service, its pricing and terms, hello@trov.dev", () => {
    expect(llmsTxt()).toContain("is a hosted service at");
    expect(llmsTxt()).toContain("## Pricing");
    expect(markdownPages().map((p) => p.page.key)).toContain("pricing");
    expect(siteFooter()).toContain("mailto:hello@trov.dev");
  });
  it("names this instance, and leaves out trov.dev's pricing and terms", () => {
    setInstanceConfig(SELF);
    const txt = llmsTxt();
    expect(txt).toContain("instance at");
    expect(txt).not.toMatch(/hosted service at|## Pricing|\/pricing|\/terms|\/privacy|\/refunds/);
    expect(markdownPages().map((p) => p.page.key)).not.toContain("pricing");
    expect(llmsFullTxt()).not.toMatch(/hello@trov\.dev|trov\.dev\/pricing|Custom pricing/);
  });
  it("the footer lists no address when the instance named none, and its own when it did", () => {
    setInstanceConfig(SELF);
    expect(siteFooter()).not.toContain("trov.dev");
    setInstanceConfig({ ...SELF, contactEmail: "ops@example.com" });
    expect(siteFooter()).toContain("mailto:ops@example.com");
  });
});

