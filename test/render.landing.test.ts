/**
 * The signed-out landing page (web/src/landing.ts): what it must keep saying, and the ruled
 * frame it is laid in (no banner behind the hero or anywhere on it).
 */
import { describe, it, expect } from "vitest";
import { landingView } from "../web/src/landing";
import { GATE_STEPS } from "../web/src/landing-art";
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
    // Signed out, "Get started" is exactly the two buttons that open the dialog's plan choice (nav, hero);
    // reopened from the app there is none, and the hero opens the Guide.
    expect(out().match(/Get started/g)).toHaveLength(2);
    expect(out().match(/data-act="openSignIn" data-arg="signup"[^>]*>Get started</g)).toHaveLength(2);
    expect(out(false, true)).not.toContain("Get started");
    expect(out()).toContain('<button data-act="openSignIn" data-arg="signup" class="site-btn site-btn-accent">Get started</button>');
    expect(out(false, true)).toContain('<button data-act="siteGuide" class="site-btn site-btn-accent">Open the Guide</button>');
  });

  it("links the pricing page as a path, and restates no price outside the pricing section", () => {
    const html = out();
    expect(html).toContain('<a href="/pricing">Pricing</a>');
    expect(html.slice(0, html.indexOf('id="site-pricing"'))).not.toMatch(/\$\d/);
  });

  it("says each thing once, in few words", () => {
    const html = out(true);
    // Who may confirm: the heading of How it works and one step of its drawing.
    expect(html.match(/Agents propose\. People decide\./g)).toHaveLength(1);
    expect(html.match(/A person promotes or rejects/g)).toHaveLength(1);
    // Whose data it is: the Questions answer it.
    expect(html.match(/only its members and the agents they connect can read its content/g)?.length).toBe(1);
    // The install commands: once, in For agents.
    expect(html.match(/\/plugin marketplace add/g)?.length).toBe(1);
    // The words between the hero and the plans (the owner, 2026-12-21: too wordy). Mockups aside, a section is a
    // heading, a sentence and a drawing.
    const text = (from: string, to: string) => html.slice(html.indexOf(`id="${from}"`), html.indexOf(`id="${to}"`)).replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
    expect(text("site-how", "site-agents")).toBeLessThan(140);
    expect(text("site-agents", "site-selfhost")).toBeLessThan(140);
    expect(text("site-selfhost", "site-pricing")).toBeLessThan(90);
  });

  it("keeps every section and its jump target, in the page's order", () => {
    const html = out();
    const ids = ["site-top", "site-tour", "site-how", "site-agents", "site-selfhost", "site-pricing", "site-questions"];
    let at = -1;
    for (const id of ids) { const next = html.indexOf(`id="${id}"`); expect(next, id).toBeGreaterThan(at); at = next; }
    for (const h of ["Everything, already connected.", "Agents propose. People decide.", "tools, one connection.", "Run it yourself", "Questions"]) expect(html).toContain(h);
    expect(html.match(/<h2\b/g)).toHaveLength(6); // the modules, how it works, for agents, run it yourself, the plans, questions
    // The bar's four jumps follow the page.
    expect([...html.slice(0, html.indexOf("</nav>")).matchAll(/data-act="siteJump" data-arg="(\w+)" class="site-navlink">([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`))
      .toEqual(["tour:Modules", "how:How it works", "agents:For agents", "pricing:Pricing"]);
  });

  it("is laid in one ruled frame: a hairline column from the bar to the footer, dark and light bands in turn", () => {
    const html = out();
    const bands = [...html.matchAll(/class="(?:site-sec |site-hero )?site-band( is-dark)?[ "]/g)].map((m) => (m[1] ? "dark" : "bg"));
    expect(bands).toEqual(["bg", "dark", "bg", "dark", "bg", "bg", "dark"]); // hero, modules, how, agents, self-host, plans, questions
    // a dark band reads the dark theme's tokens whatever the page's theme is; the footer under the last one too
    for (const id of ["tour", "agents", "questions"]) expect(html).toMatch(new RegExp(`<section id="site-${id}" class="site-sec site-band is-dark[^"]*" data-cnpy-theme="dark">`));
    expect(html).toContain('<footer class="site-foot" data-cnpy-theme="dark">');
    expect(html.match(/class="site-band-in"/g)).toHaveLength(7);
    expect(rules).toContain(".site-band-in { position:relative; max-width:1200px; margin:0 auto; border:solid var(--border); border-width:0 1px; }");
    expect(rules).toContain(".site-band:not(.site-hero) > .site-band-in { border-top-width:1px; }");
    expect(rules).not.toMatch(/\.site-band[^{]*\{[^}]*gradient/);
    // the bar is the frame's top row: the same column, its side lines carried up through it
    expect(rules).toMatch(/\.site-navin \{[^}]*max-width:1200px;[^}]*border:solid transparent; border-width:0 1px; \}/);
    expect(rules).toContain(".cnpy-site:has(.site-band) .site-navin { border-color:var(--border); }");
    expect(html.slice(html.indexOf("<nav"), html.indexOf("</nav>"))).not.toMatch(/style="[^"]*(?:max-width|backdrop-filter)/);
  });

  it("Run it yourself: one block between For agents and the plans, in SELF_HOSTING.md's words, with its drawing and the two links", () => {
    const html = out();
    const at = html.indexOf('<section id="site-selfhost" class="site-sec site-band"');
    expect(at).toBeGreaterThan(html.indexOf('id="site-agents"'));
    expect(at).toBeLessThan(html.indexOf('id="site-pricing"'));
    const block = html.slice(at, html.indexOf('id="site-pricing"'));
    const said = (t: string): boolean => selfHostingGuide.replace(/\s+/g, " ").includes(t);
    expect(block).toContain(">Run it yourself</h2>");
    for (const fact of ["On your instance there are no plan limits and nothing to buy", "setup takes about 15 minutes", "One Worker, a D1 database, an R2 bucket and three cron triggers"]) {
      expect(block, fact).toContain(fact);
      expect(said(fact.replace(/^One Worker/, "one Worker")), fact).toBe(true);
    }
    // the drawing: a Worker, its three parts, inside the operator's own account
    for (const t of ["Your Cloudflare account", ">Worker<", "D1 database", "R2 bucket", "3 cron triggers"]) expect(block).toContain(t);
    expect(block).toContain('<div class="site-own" aria-hidden="true">');
    expect(block).toContain('<a href="/docs/self-hosting" class="site-btn site-btn-outline">Read the self-hosting guide</a>');
    expect(block).toMatch(/<a href="https:\/\/github\.com\/AndresL230\/trov" target="_blank" rel="noopener" class="site-btn site-btn-outline">[\s\S]*?Repository on GitHub<\/a>/);
    // no banner, no state pill, no price, no promise of support, and no control inside another
    expect(block).not.toMatch(/site-banner|site-plan-badge|text-transform|\$\d|support/i);
    expect(block).not.toMatch(/<(button|a)\b[^>]*>(?:(?!<\/\1>)[\s\S])*<(button|a)\b/);
    // said once on the page: the plans' own self-hosting line is off here
    expect(html.match(/three cron triggers/g)).toHaveLength(1);
    expect(html).not.toContain("data-selfhost-note");
    // the bar's link goes to the docs page, after the sections
    expect(html).toContain('<button data-act="siteJump" data-arg="pricing" class="site-navlink">Pricing</button>\n        <a href="/docs/self-hosting" class="site-navlink site-hide-sm" style="text-decoration:none">Self-host</a>');
  });
});

describe("landing — no banner on the page", () => {
  it("the hero, the authority section, the plans and the sign-in dialog have no banner and no art behind their words", () => {
    const html = out(true);
    expect(html).not.toMatch(/site-banner/);
    expect(html).not.toContain("is-top");
    expect(rules).not.toMatch(/\.site-(?:hero|split)[^{]*\{[^}]*(?:gradient|url\()/);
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
    expect(mainSrc).toContain('if (params.get("start") === "team") {');
    expect(landingPageSrc).toContain('if (params.get("start") === "team") {'); // the signed-out page's own boot too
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

  it("the docs, legal and 404 pages open with the same class and keep their inset, left-aligned block", () => {
    expect(rules).toContain(".site-hero:not(.site-band) { max-width:1240px; margin:0 auto; padding:14px 24px 0; }");
    expect(rules).toContain(".site-hero-in > .site-hero-cta { justify-content:center; }"); // centred on the landing only
    expect(rules).not.toMatch(/\n\.site-hero-cta \{[^}]*justify-content/);
  });

  it("every module has its teaser, on plain ground", () => {
    expect(out().match(/class="site-stage"/g)?.length).toBe(TOUR_TABS.length);
    expect(rules).not.toContain(".site-stage::before");
  });

  it("paints with no blur: nothing in the site's banner rules filters the page", () => {
    const from = rules.indexOf(".site-banner > * {");
    const block = rules.slice(from, rules.indexOf(".site-nav {", from));
    expect(from).toBeGreaterThan(0);
    expect(block).not.toMatch(/filter\s*:\s*blur|backdrop-filter/);
  });
});

describe("landing — the terminal mocks are Trov's purple, not the old olive (D09)", () => {
  it("every \"⏺ trov · load-context\" line uses --term-accent, in light and dark; no #9aab65 is left", () => {
    for (const dark of [false, true]) {
      const html = landingView({ dark, signInOpen: false, signedIn: false, seen: new Set() });
      expect(html.toLowerCase()).not.toContain("#9aab65");
      const lines = [...html.matchAll(/<div[^>]*style="color:([^;"]+)[^"]*"[^>]*>⏺ trov · load-context<\/div>/g)].map((m) => m[1]);
      expect(lines.length).toBeGreaterThan(0);
      for (const tone of lines) expect(tone).toBe("var(--term-accent)");
    }
    expect(rules).toMatch(/\[data-cnpy-theme="light"\] \{[^}]*--term-accent:#8d94d8;/);
    expect(rules).toMatch(/\[data-cnpy-theme="dark"\] \{[^}]*--term-accent:#8d94d8;/);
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
    const html = out(false, false, ["gate", "selfhost"]);
    expect(html).toMatch(/data-rv="gate" class="site-rv rv-static site-gate-in is-done"/);
    expect(html).toMatch(/data-rv="selfhost" class="site-rv rv-static site-split is-done"/);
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
    expect(rules).toContain(".site-rv.rv-l { --from:-12px 0; }");
    expect(rules).toContain(".site-rv.rv-lift { --from:0 14px; scale:.99; }");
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
    expect(rules).toContain('.cnpy-site section[id^="site-"] { scroll-margin-top:60px; }');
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

describe("landing — the hero is short: words, two buttons, one drawing", () => {
  const html = out();
  const hero = html.slice(html.indexOf('id="site-top"'), html.indexOf("</header>"));

  it("keeps the headline, the lede and the two buttons; the second button is the other way to have Trov", () => {
    expect(hero).toContain('<p class="site-st site-hero-lede" style="--d:520ms;">Docs, tickets, roadmap, reviews, handoffs and deploys, for solo developers and small teams who don\'t want to commit to a big org tool.</p>');
    expect(hero.slice(hero.indexOf("<h1"), hero.indexOf("</h1>")).replace(/<[^>]+>/g, "")).toBe("Everything you and your coding agents need, in one place.");
    expect(hero).toContain('<a href="/docs/self-hosting" class="site-btn site-btn-outline">Run it yourself</a>');
    expect(hero.match(/class="site-btn /g)).toHaveLength(2);
    // nothing else is said: no third line, no mockup, no banner
    expect(hero.match(/<p\b/g)).toHaveLength(1);
    expect(hero).not.toMatch(/banner|site-lift|site-stage|<pre|<ol/);
  });

  it("its drawing is ten things on lines that run into the mark, hidden from a screen reader, which has the lede", () => {
    expect(hero).toContain('<div class="site-hub" aria-hidden="true">');
    for (const t of ["Docs", "Decisions", "Tickets", "Roadmap", "Feed", "Reviews", "Handoffs", "Prompts", "Artifacts", "Deploys"]) expect(hero).toContain(`<span>${t}</span>`);
    expect(hero.match(/class="site-fan is-(?:in|out)"/g)).toHaveLength(2);
    expect(hero).toContain('class="site-hub-mark site-st st-pop"');
    expect(hero).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*class="site-hub/);
  });

  it("the drawings rest whole: reduced motion and no script show every line", () => {
    expect(rules).toContain(".is-play .site-draw, .is-done .site-draw { stroke-dashoffset:0; }");
    expect(rules).toContain(".is-play .site-fan, .is-done .site-fan { clip-path:none; }");
    const noScript = rules.slice(rules.indexOf("@media (scripting: none)"));
    expect(noScript).toContain(".site-check path, .site-draw { stroke-dashoffset:0 !important; }");
    expect(noScript).toContain(".site-fan { clip-path:none !important; }");
    // tokens only: a drawing follows its band's theme
    for (const m of rules.matchAll(/\n\.site-(?:gate|fan|rows|hub|tools|own)[^{]*\{([^}]*)\}/g)) expect(m[1], m[0]).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});

describe("landing — How it works is one drawing", () => {
  const html = out();
  const how = html.slice(html.indexOf('id="site-how"'), html.indexOf('id="site-agents"'));

  it("draws the record, a session's branch and the person it must pass, with the product's own words", () => {
    expect(how).toContain('<svg class="site-gate" viewBox="0 0 1200 400" aria-hidden="true">');
    for (const t of ["Your team's record", "An agent's session", "load-context", "record-session", "A person decides", ">Reject<", ">Promote<", "version 2", "version 3, live", "kept, not live"]) expect(how, t).toContain(t);
    for (const skill of ["load-context", "record-session"]) expect(html).toContain(skill); // the plugin's own skills
    // the session's line reaches the record only through the person's card
    expect(how.match(/class="site-draw is-agent"/g)).toHaveLength(2);
    expect(how.match(/class="site-draw is-new"/g)).toHaveLength(1);
  });

  it("says the same five steps in words: a screen reader's text, and the drawing itself under 1100px", () => {
    expect(GATE_STEPS.map((s) => s.t)).toEqual(["Your agent loads what is settled", "It works as it does now", "It records the session when you ask", "A person promotes or rejects", "The new version is live"]);
    for (const s of GATE_STEPS) expect(how).toContain(`<b>${s.t}</b><span>${s.d}</span>`);
    expect(rules).toMatch(/@media \(min-width:1100px\) \{ \.site-gate-steps \{ position:absolute; width:1px; height:1px;/);
    expect(rules).toContain("@media (max-width:1099px) { .site-gate { display:none; } }");
  });

  it("four security points under it, a line each", () => {
    expect(how.match(/class="site-st site-cell"/g)).toHaveLength(4);
    for (const t of ["Only token hashes are stored.", "can't claim another author.", "tickets assigned to their person.", "run in a sandbox"]) expect(how).toContain(t);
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
