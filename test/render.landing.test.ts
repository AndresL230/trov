/**
 * The signed-out landing page (web/src/landing.ts): what it must keep saying, and the ruled
 * frame it is laid in (no banner behind the hero or anywhere on it).
 */
import { describe, it, expect } from "vitest";
import { landingView, waysRows } from "../web/src/landing";
import { LEGAL_DOCS, legalView } from "../web/src/legal";
import { notFoundView } from "../web/src/not-found";
import { docsView } from "../web/src/docs";
import { SITE_PAGES } from "../shared/site-pages";
import { WINDOWS } from "../web/src/landing-shots";
import { SIDE_MIN, linesLayout } from "../web/src/landing-lines";
import { PLANS } from "../shared/plans";
import { PRICING, formatPrice } from "../shared/pricing";
import { TROV_MARK_PATH } from "../shared/mark";
import { PLUGIN_INSTALL } from "../web/src/mcp-connect";
import { MCP_TOOL_NAMES } from "../shared/mcp-tools.generated";
import { TOUR_TABS } from "../web/src/site-feature-core";
import reviewSrc from "../web/src/review.ts?raw";
import renderSrc from "../web/src/render.ts?raw";
import { initialState, render } from "../web/src/render";
import css from "../web/src/trov.css?raw";
import selfHostingGuide from "../SELF_HOSTING.md?raw";
import motionSrc from "../web/src/landing-motion.ts?raw";
import mainSrc from "../web/src/main.ts?raw";
import landingActionsSrc from "../web/src/landing-actions.ts?raw";
import landingPageSrc from "../web/src/landing-page.ts?raw";
import featureSrc from "../web/src/site-feature.ts?raw";
import { jumping, noteJump, revealClass } from "../web/src/landing-motion";
import { loadWebChunks } from "./helpers/web-chunks";

// The lazy screens (web-ui.md › The app's bundles) render themselves, not their skeletons.
loadWebChunks();

const out = (signInOpen = false, signedIn = false, seen: string[] = []) =>
  landingView({ dark: false, signInOpen, signedIn, seen: new Set(seen) });
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("landing — the facts it states", () => {
  it("sign-up is open: the hero's button opens the dialog with both providers, and nothing on the page contradicts it", () => {
    const html = out(true);
    expect(html).toMatch(/New to Trov\? <button type="button" data-act="openSignIn" data-arg="signup"[^>]*>Create an account<\/button>/);
    for (const gone of ["restricted to your org", "needs an invitation", "invite-only", "by invitation"]) expect(html).not.toContain(gone);
  });

  it("the help page is the Guide: nothing calls it Get Started; \"Get started\" is the sign-up button's label only", () => {
    for (const html of [out(), out(false, true)]) {
      expect(html).not.toContain("Get Started"); // the help page's old name
    }
    // Signed out, "Get started" is exactly the three buttons that open the dialog's plan choice (nav, hero, "Let us
    // run it"); reopened from the app there is none, and the hero opens the Guide.
    expect(out().match(/Get started/g)).toHaveLength(3);
    expect(out().match(/data-act="openSignIn" data-arg="signup"[^>]*>Get started</g)).toHaveLength(3);
    expect(out(false, true)).not.toContain("Get started");
    expect(out()).toContain('<button data-act="openSignIn" data-arg="signup" class="site-btn site-btn-accent">Get started</button>');
    expect(out(false, true)).toContain('<button data-act="siteGuide" class="site-btn site-btn-accent">Open the Guide</button>');
  });

  it("links the pricing page as a path; the one price before the plans is \"Let us run it\"'s, computed from them", () => {
    const html = out();
    expect(html).toContain('<a href="/pricing">Pricing</a>');
    const before = html.slice(0, html.indexOf('id="site-pricing"'));
    expect(before.match(/\$\d+/g)).toEqual([formatPrice(PRICING.team.price as number)]);
    expect(before.slice(0, before.indexOf('id="site-selfhost"'))).not.toMatch(/\$\d/);
  });

  it("says each thing once, in few words", () => {
    const html = out(true);
    // Who may confirm: the heading of How it works and its second step.
    expect(html.match(/Agents propose\. People decide\./g)).toHaveLength(1);
    expect(html.match(/No agent tool can do that step/g)).toHaveLength(1);
    // Whose data it is: the Questions answer it.
    expect(html.match(/only its members and the agents they connect can read its content/g)?.length).toBe(1);
    // The install commands: once, in For agents.
    expect(html.match(/\/plugin marketplace add/g)?.length).toBe(1);
    // The words between the hero and the plans (the owner, 2026-12-21: too wordy). A section is a heading, a
    // sentence and a picture.
    const text = (from: string, to: string) => html.slice(html.indexOf(`id="${from}"`), html.indexOf(`id="${to}"`)).replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
    expect(text("site-how", "site-agents")).toBeLessThan(140);
    expect(text("site-agents", "site-selfhost")).toBeLessThan(140);
    expect(text("site-selfhost", "site-pricing")).toBeLessThan(170); // seven short rows, for each of the two
  });

  it("keeps every section and its jump target, in the page's order", () => {
    const html = out();
    const ids = ["site-top", "site-tour", "site-how", "site-agents", "site-selfhost", "site-pricing", "site-questions"];
    let at = -1;
    for (const id of ids) { const next = html.indexOf(`id="${id}"`); expect(next, id).toBeGreaterThan(at); at = next; }
    for (const h of ["Everything, already connected.", "Agents propose. People decide.", "tools, one connection.", "Run it yourself", "Let us run it", "Questions"]) expect(html).toContain(h);
    expect(html.match(/<h2\b/g)).toHaveLength(7); // the modules, how it works, for agents, the two ways, the plans, questions
    // The bar's four jumps follow the page.
    expect([...html.slice(0, html.indexOf("</nav>")).matchAll(/data-act="siteJump" data-arg="(\w+)" class="site-navlink">([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`))
      .toEqual(["tour:Modules", "how:How it works", "agents:For agents", "pricing:Pricing"]);
  });

  it("is laid in one ruled frame: a hairline column from the bar to the footer, two light tones in turn", () => {
    const html = out();
    const bands = [...html.matchAll(/class="(?:site-sec |site-hero )?site-band((?: [\w-]+)*)"/g)].map((m) => (/ is-alt\b/.test(m[1]) ? "alt" : "bg"));
    expect(bands).toEqual(["bg", "alt", "bg", "alt", "bg", "alt", "bg"]); // hero, modules, how, agents, two ways, plans, questions
    for (const id of ["tour", "agents"]) expect(html).toMatch(new RegExp(`<section id="site-${id}" class="site-sec site-band is-alt">`));
    // the second tone is the app's sidebar gray, and the footer closes the page on it; nothing on the page is dark by itself
    expect(rules).toContain(".site-band.is-alt { background:var(--bg-sunken); }");
    expect(rules).toMatch(/\n\.site-foot \{[^}]*background:var\(--bg-sunken\);/);
    expect(html).toContain('<footer class="site-foot">');
    expect(html).not.toContain("data-cnpy-theme");
    expect(rules).not.toMatch(/\.site-band[^{]*\.is-dark/);
    expect(html.match(/class="site-band-in"/g)).toHaveLength(7);
    expect(rules).toContain(".site-band-in { position:relative; max-width:1200px; margin:0 auto; border:solid var(--border); border-width:0 1px; }");
    expect(rules).toContain(".site-band:not(.site-hero) > .site-band-in { border-top-width:1px; }");
    expect(rules).not.toMatch(/\.site-band[^{]*\{[^}]*gradient/);
    // the bar is the frame's top row: the same column, its side lines carried up through it
    expect(rules).toMatch(/\.site-navin \{[^}]*max-width:1200px;[^}]*border:solid transparent; border-width:0 1px; \}/);
    expect(rules).toContain(".cnpy-site:has(.site-band) .site-navin { border-color:var(--border); }");
    expect(html.slice(html.indexOf("<nav"), html.indexOf("</nav>"))).not.toMatch(/style="[^"]*(?:max-width|backdrop-filter)/);
  });

  it("every section opens with its label strip, in the frame", () => {
    expect([...out().matchAll(/<div class="site-band-k">([^<]+)<\/div>/g)].map((m) => m[1]))
      .toEqual(["Modules", "How it works", "For agents", "Two ways to get Trov", "Plans and pricing"]);
  });

  it("fills one screen a section on a laptop: the height under the bar, shared by the sections' middles", () => {
    expect(rules).toContain(".cnpy-site { --nav:52px; --bar:calc(var(--nav) + 1px); --scr:calc(100 * var(--vh) - var(--bar)); --gap:clamp(24px, 5.4 * var(--vh), 72px); }");
    expect(rules).toMatch(/@media \(min-width:901px\) \{\s*#site-tour > \.site-band-in, #site-how > \.site-band-in, #site-agents > \.site-band-in, #site-selfhost > \.site-band-in \{[^}]*min-height:var\(--scr\); \}/);
    expect(rules).toContain(".site-tour, .site-steps, .site-agents-row, .site-ways { flex:1; }");
  });
});

describe("landing — two ways to get Trov", () => {
  const html = out();
  const at = html.indexOf('<section id="site-selfhost" class="site-sec site-band">');
  const block = html.slice(at, html.indexOf('id="site-pricing"'));
  const said = (t: string): boolean => selfHostingGuide.replace(/\s+/g, " ").includes(t);

  it("one block between For agents and the plans: the same seven rows for both, so they read across", () => {
    expect(at).toBeGreaterThan(html.indexOf('id="site-agents"'));
    expect(at).toBeLessThan(html.indexOf('id="site-pricing"'));
    expect(block).toMatch(/>Run it yourself<\/h2>[\s\S]*>Let us run it<\/h2>/);
    expect(waysRows()).toHaveLength(7);
    expect(block.match(/class="site-way-r"/g)).toHaveLength(14);
    expect(rules).toContain(".site-ways { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); grid-template-rows:auto repeat(7, auto) auto; }");
    for (const [label, self, host] of waysRows()) for (const v of [self, host]) expect(block, label).toContain(`<div class="site-way-r"><span>${label}</span><span>${v}</span></div>`);
  });

  it("what running it takes is SELF_HOSTING.md's", () => {
    const own = waysRows().map((r) => r[1]).join(" ");
    for (const [here, guide] of [
      ["About 15 minutes, with one setup command", "setup takes about 15 minutes"], ["one setup command", "pnpm run setup"],
      ["Enterprise limits for every organization", "Every organization has Enterprise limits"],
      ["add your own Anthropic key", "`ANTHROPIC_API_KEY`"], ["Resend", "Saving a Resend key turns sending on"], ["Daytona", "[Daytona](https://daytona.io) key"],
      ["<code>claude mcp add</code>", "Agents connect with `claude mcp add`"],
    ]) { expect(own, here).toContain(here); expect(said(guide), guide).toBe(true); }
    expect(said("trov.dev is the hosted version of this same code")).toBe(true);
    expect(block).toContain('The same code, free under <span class="site-nb">AGPL-3.0</span>.');
    expect(block).toContain('<a href="/docs/self-hosting" class="site-btn site-btn-outline">Self-hosting guide</a>');
    expect(block).toMatch(/<a href="https:\/\/github\.com\/AndresL230\/trov" target="_blank" rel="noopener" class="site-btn site-btn-outline">[\s\S]*?GitHub<\/a>/);
  });

  it("what the hosted one costs and holds is the plans' own", () => {
    const host = new Map(waysRows().map((r) => [r[0], r[2]]));
    expect(host.get("Cost")).toBe(`Free for up to ${PLANS.free.entitlements.seats} people, or ${formatPrice(PRICING.team.price as number)} per seat a month.`);
    // "sandboxes on Pro and up": Free has none, and every plan above it has some
    expect(host.get("Email and sandboxes")).toBe(`Email in every plan, sandboxes on ${PLANS.team.name} and up.`);
    expect(PLANS.free.entitlements.sandboxes).toBe(0);
    for (const id of ["team", "enterprise"] as const) expect(PLANS[id].entitlements.sandboxes, id).not.toBe(0);
  });

  it("the two are told apart by Trov's mark, an outline and a solid one, never a tint, an edge or a pill", () => {
    expect(block.match(new RegExp(`d="${TROV_MARK_PATH}"`, "g"))).toHaveLength(3); // the outline's shape and its clip, the solid one
    expect(block.match(/id="trov-mark-out"/g)).toHaveLength(1);
    expect(block.indexOf("trov-mark-out")).toBeLessThan(block.indexOf(">Let us run it<"));
    for (const m of rules.matchAll(/\.site-way[\w-]*(?: \+ \.site-way)? \{([^}]*)\}/g)) expect(m[1], m[0]).not.toMatch(/background|box-shadow|--accent/);
    expect(block).not.toMatch(/site-banner|site-plan-badge|text-transform/i);
    expect(block.match(/site-btn-accent/g)).toHaveLength(1); // the one solid button
    expect(block).not.toMatch(/<(button|a)\b[^>]*>(?:(?!<\/\1>)[\s\S])*<(button|a)\b/);
    // said once on the page: the plans' own self-hosting line is off here
    expect(html).not.toContain("data-selfhost-note");
    // the bar's link goes to the docs page, after the sections
    expect(html).toContain('<button data-act="siteJump" data-arg="pricing" class="site-navlink">Pricing</button>\n        <a href="/docs/self-hosting" class="site-navlink site-hide-sm" style="text-decoration:none">Self-host</a>');
    // reopened from inside the app it leads back there
    expect(out(false, true)).toMatch(/class="site-way-f"><button type="button" data-act="siteBack" class="site-btn site-btn-accent">Back to the app<\/button>/);
  });
});

describe("landing — no banner on the page", () => {
  it("the hero, the authority section, the plans and the sign-in dialog have no banner and no art behind their words", () => {
    const html = out(true);
    expect(html).not.toMatch(/site-banner/);
    expect(html).not.toContain("is-top");
    expect(rules).not.toMatch(/\.site-(?:hero|way)[^{]*\{[^}]*(?:gradient|url\()/);
    expect(html).not.toContain("site-signin-banner");
    expect(html).toMatch(/<div class="site-signin-head">[\s\S]*?<h2 id="signin-title"[^>]*>Sign in to Trov<\/h2>/);
    // ONE dialog for both, but it says what the visitor came to do: the nav's Sign in, or a Start-for-free button.
    expect(html).toContain('data-overlay="signin" data-signin-mode="signin"');
    expect(html).toMatch(/<button data-act="openSignIn" data-arg="signup" class="site-btn site-btn-accent">Get started<\/button>/);
    const signup = landingView({ dark: false, signInOpen: true, signInMode: "signup", seen: new Set() });
    expect(signup).toContain('data-signin-mode="signup"');
    expect(signup).toMatch(/<h2 id="signin-title"[^>]*>Get started with Trov<\/h2>/);
    // Getting started is a choice of plan first: Free (the two providers) or Pro (the billing route). The
    // numbers are the pricing data's own.
    expect(signup).toContain('data-signin-plan="free"');
    expect(signup).toMatch(/data-seg="signin-plan"[\s\S]*?>Free<[\s\S]*?>Pro</);
    expect(signup).toMatch(/<p class="site-signin-plan-what"><b>Free<\/b> &middot; up to 3 people<\/p>/);
    const pro = landingView({ dark: false, signInOpen: true, signInMode: "signup", signInPlan: "team", seen: new Set() });
    expect(pro).toMatch(/<p class="site-signin-plan-what"><b>\$10 per seat \/ month<\/b> &middot; up to 50 people<\/p>/);
    // The way to the pricing page is in the lede, so the plan's line is nothing but the plan.
    expect(signup).toContain('Pick a plan to start, or <a href="/pricing" class="site-signin-compare">compare them</a>.');
    expect(pro).toContain('class="site-signin-compare"');
    // The plan's line is one line either way. Under the buttons, both sides say what continuing agrees to; Pro
    // also says, before anything is paid, that tax is added at checkout, that it renews until cancelled, and
    // where the refund policy is (the compliance pass, 2026-10-12: the one place the two sides differ in height).
    expect(signup).toContain('<p class="site-signin-note" data-consent>By continuing you agree to the <a href="/terms">Terms of Service</a> and <a href="/privacy">Privacy Policy</a>, and confirm you are 16 or older.</p>');
    expect(signup).not.toContain("data-signin-terms");
    expect(pro).toContain("data-consent");
    expect(pro).toContain('<p class="site-signin-note" data-signin-terms>Plus applicable tax, calculated at checkout. Renews monthly until you cancel; cancel any time from Billing. <a href="/refunds">Refund policy</a></p>');
    expect(rules).toMatch(/\.site-signin-plan-what \{[^}]*white-space:nowrap;/);
    // Pro is the same two buttons: each is the billing route with the provider already picked, so signing in
    // carries straight on to payment.
    expect(pro).toMatch(/<a href="\/billing\/start\?plan=team&via=github" data-field="signInProGithub"[^>]*>[\s\S]*?Continue with GitHub<\/a>/);
    expect(pro).toMatch(/<a href="\/billing\/start\?plan=team&via=google" data-field="signInProGoogle"[^>]*>[\s\S]*?Continue with Google<\/a>/);
    expect(pro).not.toContain("Continue with Pro");
    // A signed-out buyer the billing route sends back (`/?start=team`) lands on this same dialog, on Pro.
    // The demo's Sign up (`/?start=free`) lands on it on Free. Both the app's boot and the signed-out page's own.
    for (const src of [mainSrc, landingPageSrc]) expect(src).toMatch(/if \(start === "team" \|\| start === "free"\) \{\s*state\.signInOpen = true; state\.signInMode = "signup"; state\.signInPlan = start;/);
    expect(pro).not.toContain('data-act="signIn"'); // not the plain sign-in: that would lose the purchase
    expect(html).not.toContain("site-signin-plans");   // signing in: nothing to choose
    expect(signup).not.toContain(">Sign in to Trov<");
    expect(signup).toMatch(/Already have an account\? <button type="button" data-act="openSignIn" data-arg="signin"[^>]*>Sign in<\/button>/);
    // The nav says the two apart as well: a quiet Sign in, and the accent Get started (the hero's label).
    expect(out()).toMatch(/<button data-act="openSignIn" data-field="navSignIn" class="site-nav-signin site-nav-x">Sign in<\/button>\s*<button data-act="openSignIn" data-arg="signup" data-field="navStart" class="cnpy-accentbtn site-nav-cta">Get started<\/button>/);
    expect(out(false, true)).not.toContain("navStart"); // reopened from inside the app: only the way back
    expect(out(false, true)).toContain(">Back to the app</button>");
    // The same two providers either way.
    for (const d of [html, signup]) expect(d).toMatch(/Continue with GitHub<\/button>[\s\S]*Continue with Google<\/button>/);
    expect(out()).not.toMatch(/site-banner/);
  });

  it("is ONE definition with the first-run card's banner", () => {
    expect(rules).toMatch(/\.cnpy-orgs-banner, \.site-banner \{[^}]*linear-gradient\(135deg, #5e66c7 0%, #4d55bb 48%, #3940a2 100%\)/);
    expect(rules).toMatch(/\.cnpy-orgs-banner::after, \.site-banner::after \{[^}]*background-size:16px 16px/);
    // Dark: the same purple one step deeper (the dark accent is the light one's purple), on the site AND the
    // first-run cards — one rule; nothing on the banner keeps the old olive ink.
    expect(rules).toMatch(/\[data-cnpy-theme="dark"\] \.site-banner, \[data-cnpy-theme="dark"\] \.cnpy-orgs-banner \{[^}]*linear-gradient\(135deg, #5760bf 0%, #464eae 48%, #343b94 100%\)/);
    expect(rules).not.toContain("#3a4620");
    // …and the glows behind the cards take the mark's colour from the theme, not a fixed purple.
    expect(rules).not.toMatch(/color-mix\(in srgb, #616acb /);
    expect(rules.match(/color-mix\(in srgb, var\(--mark, #616acb\) /g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("the legal pages, the docs and the 404 open on a ruled band in the same column, never on the banner", () => {
    for (const page of [legalView(LEGAL_DOCS.terms, false), notFoundView(), docsView(SITE_PAGES.find((p) => p.key === "docs-setup")!, "# Setup\n\nConnect it.\n")]) {
      expect(page).toContain('class="site-band is-alt site-legal-band"');
      expect(page).not.toContain("site-banner");
      expect(page.match(/<h1\b/g)).toHaveLength(1);
    }
    expect(rules).toContain(".site-hero-in > .site-hero-cta { justify-content:center; }"); // centred on the landing only
    expect(rules).not.toMatch(/\n\.site-hero-cta \{[^}]*justify-content/);
  });

  it("every module has a picture of its screen, on plain ground, and only the picked one is marked by its ground and weight", () => {
    const html = out();
    expect(TOUR_TABS).toHaveLength(12);
    expect(html.match(/class="site-stage"/g)?.length).toBe(TOUR_TABS.length);
    for (const t of TOUR_TABS) {
      const from = html.indexOf(`data-tour="${t.key}"`);
      expect(html.slice(from, html.indexOf('class="site-tour-panel"', from + 1) === -1 ? undefined : html.indexOf('class="site-tour-panel"', from + 1)), t.key).toContain(`src="/site/${t.key}-d-light.webp"`);
    }
    expect(rules).not.toContain(".site-stage::before");
    // over 900px: no accent edge on the picked tab
    expect(rules).toContain(".site-tour-bar .cnpy-tab.is-on { box-shadow:none !important; background:var(--bg); font-weight:600; }");
    expect(rules).not.toMatch(/inset 2px 0 0 var\(--accent\) !important; \}\s*\.site-tour/);
  });

  it("paints with no blur: nothing in the site's banner rules filters the page", () => {
    const from = rules.indexOf(".site-banner > * {");
    const block = rules.slice(from, rules.indexOf(".site-nav {", from));
    expect(from).toBeGreaterThan(0);
    expect(block).not.toMatch(/filter\s*:\s*blur|backdrop-filter/);
  });
});

describe("landing — a rerender replays nothing", () => {
  it("the page names itself for morph.ts and the dialog is one root-level overlay beside it", () => {
    const closed = render({ ...initialState(), view: "auth", authStep: "login", signInOpen: false });
    const open = render({ ...initialState(), view: "auth", authStep: "login", signInOpen: true });
    expect(closed).toContain('<div class="cnpy-site" data-morph="landing">');
    expect(closed).not.toContain('data-overlay="signin"');
    expect(open).toContain('<div data-overlay="signin" data-signin-mode="signin">');
    // The page is the same markup whether the dialog is open or not: morph patches nothing in it.
    const page = (html: string) => html.slice(html.indexOf('<div class="cnpy-site"'), html.indexOf("</footer>"));
    expect(page(open)).toBe(page(closed));
  });

  it("a reveal that already played renders settled", () => {
    const html = out(false, false, ["steps", "ways"]);
    expect(html).toMatch(/data-rv="steps" class="site-rv site-steps is-done"/);
    expect(html).toMatch(/data-rv="ways" class="site-rv rv-static site-ways is-done"/);
    expect(html).toMatch(/data-rv="tour" class="site-rv site-tour"/);
  });

  it("the dialog keeps its focus target and both providers", () => {
    const html = out(true);
    expect(html).toMatch(/role="dialog" aria-modal="true" aria-labelledby="signin-title"/);
    expect(html).toMatch(/<button data-act="signIn" [^>]*>.*Continue with GitHub<\/button>/s);
    expect(html).toMatch(/<button data-act="signInGoogle" [^>]*>.*Continue with Google<\/button>/s);
    // The two buttons are a narrow centred pair with the "or" rule between them (not full-width bars).
    expect(html).toMatch(/Continue with GitHub<\/button>\s*<div class="site-signin-or" aria-hidden="true"><span><\/span>or<span><\/span><\/div>\s*<button data-act="signInGoogle"/);
    expect(rules).toContain(".site-signin-body > * { width:100%; max-width:280px; }");
    // A bannered card has no border (it showed as a pale frame round the banner): its edge is a ring in the shadow.
    expect(rules).toMatch(/\.site-signin-card \{[^}]*border:0;[^}]*box-shadow:0 0 0 1px var\(--border\),/);
    expect(rules).toContain(".cnpy-surface.cnpy-orgs-card { border:0; }");
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/);
  });
});

describe("landing — moving through the page", () => {
  it("a reveal is short and small, on the site's one clock", () => {
    expect(rules).toContain(".site-rv { opacity:0; --from:0 10px; translate:var(--from); }");
    expect(rules).toContain(".site-st { opacity:0; --from:0 6px; translate:var(--from); }");
    expect(rules).toMatch(/\.site-rv\.is-play, \.is-play \.site-st \{\s*transition: opacity var\(--fx-slow\) var\(--fx-ease\) var\(--d, 0ms\), translate var\(--fx-slow\) var\(--fx-ease\) var\(--d, 0ms\), scale var\(--fx-slow\) var\(--fx-ease\) var\(--d, 0ms\),/);
    // No reveal travels further than 14px.
    for (const m of rules.matchAll(/\.site-(?:rv|st)[.\w-]* \{[^}]*--from:([^;]+);/g)) for (const px of m[1].matchAll(/(-?\d+)px/g)) expect(Math.abs(Number(px[1])), m[0]).toBeLessThanOrEqual(14);
  });
  it("is played once, a little before it enters, and settled with no motion while a nav jump carries the page", () => {
    expect(motionSrc).toContain('{ rootMargin: "0px 0px 6% 0px", threshold: 0 }');
    expect(motionSrc).toContain("obs.unobserve(el);");
    expect(revealClass(false)).toBe("is-play");
    expect(revealClass(true)).toBe("is-done");
    noteJump(1000);
    expect(jumping(1000)).toBe(true);
    expect(jumping(2199)).toBe(true);
    expect(jumping(2200)).toBe(false);
  });
  it("a nav jump is ONE scroll that lands its heading under the sticky nav, instant under reduced motion", () => {
    expect(rules).toContain('.cnpy-site section[id^="site-"] { scroll-margin-top:var(--bar); }');
    // The plans land on their own section inside the band.
    expect(rules).not.toContain("section.site-pricing { scroll-margin-top"); // the plans land like every other section
    const jump = landingActionsSrc.slice(landingActionsSrc.indexOf('case "siteJump"'), landingActionsSrc.indexOf('case "siteBack"'));
    expect(jump).toContain('matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"');
    expect(jump).toContain("noteJump();");
    expect(jump.match(/scrollTo\(|scrollIntoView\(/g)?.length).toBe(2); // top, or one target: never both
    expect(rules).not.toMatch(/scroll-behavior\s*:\s*smooth/);
  });
  it("nothing else moves the page: the dialogs take focus without scrolling", () => {
    expect(featureSrc.match(/\.focus\(/g)?.length).toBe(featureSrc.match(/\.focus\(\{ preventScroll: true \}\)|to\.focus\(\)/g)?.length);
    expect(featureSrc).not.toMatch(/scrollTo|scrollIntoView/);
  });
});

describe("landing — motion is off under prefers-reduced-motion", () => {
  it("the page: every reveal is settled and nothing transitions or animates", () => {
    expect(rules).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.site-rv, \.site-st \{ opacity:1 !important; translate:none !important; scale:none !important; \}\s*\.cnpy-site \*, \.cnpy-site \*::before, \.cnpy-site \*::after \{ transition:none !important; animation:none !important; \}/);
  });
  it("the sign-in dialog, which sits outside the page", () => {
    expect(rules).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.site-signin-back, \.site-signin-card, \.site-signin-x, \.site-signin-btn \{ animation:none !important; transition:none !important; \} \}/);
  });
});

describe("landing — buying Pro as someone new carries through signing up", () => {
  it("after onboarding the SPA goes on to what the sign-up was for: an authorize link OR a purchase (it used to follow an authorize link only, so a new buyer's checkout was dropped)", () => {
    expect(mainSrc).toContain("const next = signInReturnPath(r.redirect);");
    expect(mainSrc).toContain("if (next) { window.location.href = next; return; }");
    expect(mainSrc).not.toContain('r.redirect?.startsWith("/oauth/authorize?")');
  });
});

describe("landing — the hero is the words, two buttons and the app", () => {
  const html = out();
  const hero = html.slice(html.indexOf('id="site-top"'), html.indexOf("</header>"));

  it("keeps the headline, the lede and the two buttons; the second button is the other way to have Trov", () => {
    expect(hero).toContain('<p class="site-st site-hero-lede" style="--d:520ms;">Docs, tickets, roadmap, reviews, handoffs and deploys, for solo developers and small teams who don\'t want to commit to a big org tool.</p>');
    expect(hero.slice(hero.indexOf("<h1"), hero.indexOf("</h1>")).replace(/<[^>]+>/g, "")).toBe("Everything you and your coding agents need, in one place.");
    expect(hero).toContain('<a href="/docs/self-hosting" class="site-btn site-btn-outline">Run it yourself</a>');
    expect(hero.match(/class="site-btn /g)).toHaveLength(2);
    // The demo is a quiet link beside them, in the bar's link style, and only for someone signed out.
    expect(hero).toContain('<a href="/demo/" class="site-navlink site-hero-demo">See the demo</a>');
    expect(html.match(/See the demo/g)).toHaveLength(1);
    // nothing else is said: no third line, no banner, no list
    expect(hero.match(/<p\b/g)).toHaveLength(1);
    expect(hero).not.toMatch(/banner|site-stage|<pre|<ol/);
  });

  it("the app's whole Home, one picture a theme, at four widths; the theme that is off is never fetched", () => {
    expect(hero.match(/<picture class="is-(light|dark)">/g)).toEqual(['<picture class="is-light">', '<picture class="is-dark">']);
    for (const theme of ["light", "dark"]) for (const [max, w, h] of WINDOWS) {
      expect(hero).toContain(max === null ? `<img src="/site/win-${w}x${h}-${theme}.webp" width="${w}" height="${h}"` : `<source media="(max-width:${max}px)" srcset="/site/win-${w}x${h}-${theme}.webp" width="${w}" height="${h}">`);
    }
    expect(html.match(/fetchpriority="high"/g)).toHaveLength(2);
    // every picture is lazy, the hero's two included: a lazy picture under display:none is not downloaded
    expect(html.match(/<img /g)?.length).toBe(html.match(/loading="lazy"/g)?.length);
    expect(rules).toContain('[data-cnpy-theme="light"] .site-shot .is-dark, [data-cnpy-theme="dark"] .site-shot .is-light { display:none; }');
  });

  it("the lines behind it are the script's: an empty, hidden host that a rerender leaves alone, first in the hero", () => {
    expect(hero).toMatch(/class="site-hero site-band">\s*<div class="site-hero-lines" aria-hidden="true" data-keep><\/div>/);
    expect(motionSrc).toContain("mountHeroLines(root);");
    expect(motionSrc).toContain("unmountHeroLines();");
    expect(rules).toMatch(/\.site-hero-lines \{[^}]*pointer-events:none; color:var\(--accent\); \}/); // its ink follows the theme
  });

  it("they start just under the app's top edge and narrow into it; with no room beside it they stand under it", () => {
    const wide = linesLayout({ w: 1728, h: 1127, app: { left: 264, top: 320, bottom: 1023 } });
    expect(wide).toMatchObject({ strip: false, top: 328 });
    expect(wide.reach).toBeGreaterThan(264); // still narrowing as it goes behind the app
    expect(wide.reach).toBeLessThan(1728 / 2);
    expect(wide.mid).toBeGreaterThan(328);
    expect(wide.mid).toBeLessThan(1127);
    const phone = linesLayout({ w: 390, h: 1213, app: { left: 23, top: 443, bottom: 1043 } });
    expect(phone).toMatchObject({ strip: true, top: 1053, reach: 195 });
    expect(phone.narrow).toBeLessThan(wide.narrow);
    // the switch is one width, and the ticks never close up into a solid
    const at = (left: number) => linesLayout({ w: 1200, h: 1200, app: { left, top: 300, bottom: 900 } });
    expect([at(SIDE_MIN - 1).strip, at(SIDE_MIN).strip]).toEqual([true, false]);
    for (const left of [0, 40, 110, 264, 900]) expect(at(left).gap).toBeGreaterThan(3);
  });
});

describe("landing — How it works is the proposal and the decision", () => {
  const html = out();
  const how = html.slice(html.indexOf('id="site-how"'), html.indexOf('id="site-agents"'));

  it("two steps, each with a piece of the real Review, in order and without numbers", () => {
    expect([...how.matchAll(/<div class="site-step-t"><h3>([^<]+)<\/h3>/g)].map((m) => m[1])).toEqual(["Your agent proposes", "You decide"]);
    expect(how.match(/class="site-step-shot"/g)).toHaveLength(2);
    expect(how.indexOf("/site/howlist-d-light.webp")).toBeGreaterThan(0);
    expect(how.indexOf("/site/howdetail-d-light.webp")).toBeGreaterThan(how.indexOf("/site/howlist-d-light.webp"));
    expect(how.replace(/<[^>]+>/g, " ")).not.toMatch(/\b0?[12]\b/);
    expect(how).toContain("When you ask it to record a session"); // never on its own
  });

  it("four security points under it, a line each", () => {
    expect(how.match(/class="site-st site-cell"/g)).toHaveLength(4);
    for (const t of ["Only token hashes are stored.", "can't claim another author.", "tickets assigned to their person.", "run in a sandbox"]) expect(how).toContain(t);
  });
});

describe("landing — no slop: nothing is told apart by a coloured edge or a tint", () => {
  it("the plans' own rules are render.pricing.test.ts's; here, the modules, the steps and the cells", () => {
    for (const m of rules.matchAll(/\n\s*\.site-(?:step|cell|tour-panel|stage|shot|tools)[^{]*\{([^}]*)\}/g)) {
      if (/site-tools-sq > i|is-admin/.test(m[0])) continue; // the tools' squares ARE the accent
      expect(m[1], m[0]).not.toMatch(/--accent|gradient/);
    }
  });
});

describe("landing — For agents is the tools, drawn, and one thing to do", () => {
  const html = out();
  const block = html.slice(html.indexOf('id="site-agents"'), html.indexOf('id="site-selfhost"'));

  it("a square for every tool the server registers, counted from the server's list", () => {
    expect(block.match(/<i class="site-st st-pop" title="/g)).toHaveLength(MCP_TOOL_NAMES.length);
    for (const t of MCP_TOOL_NAMES) expect(block, t.name).toContain(`title="${t.name}"`);
    expect(block).toContain(`>${MCP_TOOL_NAMES.filter((t) => !t.admin).length} tools, one connection.</h2>`);
    expect(block.match(/<li class="is-admin">/g)).toHaveLength(1); // the admin's tool is a hollow square
  });

  it("the install commands with their Copy button, and the docs for the rest", () => {
    for (const line of PLUGIN_INSTALL.split("\n")) expect(block).toContain(line);
    expect(block).toContain('data-act="copyPluginInstall"');
    expect(block).toContain('<a href="/docs/connect">Connect another client</a><a href="/docs/mcp-tools">See every tool</a>');
    expect(block.match(/<ul class="site-clients" aria-label="Works with">(.*?)<\/ul>/s)![1].match(/<li>/g)).toHaveLength(6);
  });
});

describe("landing — the signed-out page's own boot answers everything the page offers", () => {
  it("every act in the markup is handled by landing-actions.ts or landing-page.ts (the Copy button once did nothing)", () => {
    const html = [out(), out(true), landingView({ dark: false, signInOpen: false, seen: new Set(), menuOpen: true }), landingView({ dark: false, signInOpen: false, seen: new Set(), feature: { key: "review", dir: 0, mode: "none" } })].join("");
    const acts = new Set([...html.matchAll(/data-act="(\w+)"/g)].map((m) => m[1]));
    expect(acts.has("copyPluginInstall")).toBe(true);
    for (const act of acts) {
      if (act.startsWith("support")) continue; // the Contact form's controller, loaded when first asked for
      expect(landingActionsSrc.includes(`case "${act}"`) || landingPageSrc.includes(`act === "${act}"`), act).toBe(true);
    }
  });
});
