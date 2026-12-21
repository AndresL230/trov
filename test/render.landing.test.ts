/**
 * The signed-out landing page (web/src/landing.ts): what it must keep saying, and the ruled
 * frame it is laid in (no banner behind the hero or anywhere on it).
 */
import { describe, it, expect } from "vitest";
import { landingView, LOOP_STEPS, TOUR_FACTS } from "../web/src/landing";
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
  it("sign-up is open: GitHub or Google, no invitation — said once, and nothing on the page contradicts it", () => {
    const html = out(true);
    expect(html).toContain('Sign up with GitHub or Google. No invitation needed. Or <a href="https://github.com/AndresL230/trov" target="_blank" rel="noopener">read the code</a>.</p>');
    expect(html.match(/No invitation needed/g)?.length).toBe(1);
    expect(html).toMatch(/New to Trov\? <button type="button" data-act="openSignIn" data-arg="signup"[^>]*>Create an account<\/button>/);
    for (const gone of ["restricted to your org", "needs an invitation", "invite-only", "by invitation"]) expect(html).not.toContain(gone);
  });

  it("the help page is the Guide: nothing calls it Get Started; \"Get started\" is the sign-up button's label only", () => {
    for (const html of [out(), out(false, true)]) {
      expect(html).not.toContain("Get Started"); // the help page's old name
      expect(html).toContain("How Trov works, in the Guide");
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

  it("says each thing once: the page above the plans is not repeated under them", () => {
    const html = out(true);
    // Who may confirm what: the rule on the authority card, the person-only verdicts beside it as its proof.
    expect(html.match(/Only a person can ratify/g)?.length).toBe(1);
    expect(html).toContain("Only a person can ratify a decision or an artifact, or publish a prompt.");
    expect(html.match(/only exist in the signed-in web app/g)?.length).toBe(1);
    expect(html).not.toContain("Only a signed-in person sees these buttons");
    // Whose data it is: the pricing Questions answer it, so Security does not.
    expect(html.match(/only its members and the agents they connect can read its content/g)?.length).toBe(1);
    const security = html.slice(html.indexOf('id="site-security"'), html.indexOf('id="site-agents"'));
    expect(security).not.toMatch(/its members|sign up|Sign-in with/i);
    expect(security.match(/class="site-check"/g)?.length).toBe(7);
    // No section restates its own heading, and no card its own title.
    expect(html).not.toContain("The loop that keeps the store current");
    expect(html).not.toContain("Two themes, or follow your system");
    expect(html).not.toContain("installed in two commands");
    // The install commands: once, in the plugin card.
    expect(html.match(/\/plugin marketplace add/g)?.length).toBe(1);
  });

  it("keeps every section and its jump target, in the page's order, and says the loop once", () => {
    const html = out();
    const ids = ["site-top", "site-how", "site-tour", "site-security", "site-agents", "site-selfhost", "site-pricing"];
    let at = -1;
    for (const id of ids) { const next = html.indexOf(`id="${id}"`); expect(next, id).toBeGreaterThan(at); at = next; }
    for (const h of ["Only people decide.", "Security, in plain terms", "Everything, already connected.", "For agents", "Run it yourself"]) expect(html).toContain(h);
    // The loop is the hero's three steps: the old "Orient, work, record." section and the authority card's own
    // heading are gone, and Security is the proof under the claim, not a section of its own.
    expect(html).not.toContain(">Orient, work, record.</h2>");
    expect(html).not.toContain("Agents propose, people decide.");
    expect(html).not.toMatch(/<h2[^>]*>Security, in plain terms<\/h2>/);
    expect(html.match(/<h2\b/g)).toHaveLength(5); // the modules, only people decide, for agents, run it yourself, the plans
    // The bar's five jumps follow the page.
    expect([...html.slice(0, html.indexOf("</nav>")).matchAll(/data-act="siteJump" data-arg="(\w+)" class="site-navlink">([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`))
      .toEqual(["how:How it works", "tour:Modules", "security:Security", "agents:For agents", "pricing:Pricing"]);
  });

  it("is laid in one ruled frame: a hairline column down the page, each section ruled off, and two dark bands, never side by side", () => {
    const html = out();
    const bands = [...html.matchAll(/class="(?:site-sec |site-hero )?site-band( is-dark)?[ "]/g)].map((m) => (m[1] ? "dark" : "bg"));
    expect(bands).toEqual(["bg", "bg", "dark", "bg", "bg", "dark", "bg"]); // hero, problem, modules, people decide, agents, self-host, plans
    // a dark band reads the dark theme's tokens whatever the page's theme is
    expect(html).toContain('<section id="site-tour" class="site-sec site-band is-dark" data-cnpy-theme="dark">');
    expect(html).toContain('<section id="site-selfhost" class="site-sec site-band is-dark" data-cnpy-theme="dark">');
    expect(html.match(/class="site-band-in"/g)).toHaveLength(7);
    expect(rules).toContain(".site-band-in { position:relative; max-width:1200px; margin:0 auto; border:solid var(--border); border-width:0 1px; }");
    expect(rules).toContain(".site-band:not(.site-hero) > .site-band-in { border-top-width:1px; }");
    expect(rules).not.toMatch(/\.site-band[^{]*\{[^}]*gradient/);
  });

  it("Run it yourself: one plain block between For agents and the plans, in SELF_HOSTING.md's words, linking the guide and the repository", () => {
    const html = out();
    const at = html.indexOf('<section id="site-selfhost" class="site-sec site-band is-dark"');
    expect(at).toBeGreaterThan(html.indexOf('id="site-agents"'));
    expect(at).toBeLessThan(html.indexOf('id="site-pricing"'));
    const block = html.slice(at, html.indexOf('id="site-pricing"'));
    const said = (t: string): boolean => selfHostingGuide.replace(/\s+/g, " ").includes(t);
    expect(block).toContain('<h2 style="margin:0;font-size:clamp(28px, 3.4 * var(--vw), 38px);font-weight:600;letter-spacing:-0.025em">Run it yourself</h2>');
    // what it runs on, that it is free, what the operator takes on: each a sentence the guide says
    for (const fact of [
      "One Worker, a D1 database, an R2 bucket and three cron triggers. There is no server to look after.",
      "On your instance there are no plan limits and nothing to buy.",
      "Mail, AI, sandboxes and the GitHub App are off until you configure them",
      "setup takes about 15 minutes",
    ]) {
      expect(block, fact).toContain(fact);
      expect(said(fact.replace(/^One Worker/, "one Worker")), fact).toBe(true);
    }
    for (const t of ["Your own Cloudflare account", "Free under AGPL-3.0", "You run it", "The keys, backups and upgrades are yours to manage."]) expect(block).toContain(t);
    expect(block.match(/class="site-st site-cell"/g)).toHaveLength(3);
    expect(block).toContain('<a href="/docs/self-hosting" class="site-btn site-btn-outline">Read the self-hosting guide</a>');
    expect(block).toMatch(/<a href="https:\/\/github\.com\/AndresL230\/trov" target="_blank" rel="noopener" class="site-btn site-btn-outline">[\s\S]*?Repository on GitHub<\/a>/);
    // plain: no banner, no mockup, no state pill, no price, no promise of support, and no control inside another
    expect(block).not.toMatch(/site-banner|site-stage|site-plan-badge|text-transform|\$\d|support/i);
    expect(block).not.toMatch(/<(button|a)\b[^>]*>(?:(?!<\/\1>)[\s\S])*<(button|a)\b/);
    // said once on the page: the plans' own self-hosting line is off here
    expect(html.match(/three cron triggers/g)).toHaveLength(1);
    expect(html).not.toContain("data-selfhost-note");
    // the bar's link goes to the docs page, after the five sections
    expect(html).toContain('<button data-act="siteJump" data-arg="pricing" class="site-navlink">Pricing</button>\n        <a href="/docs/self-hosting" class="site-navlink site-hide-sm" style="text-decoration:none">Self-host</a>');
  });
});

describe("landing — no banner on the page", () => {
  it("the hero, the authority section, the plans and the sign-in dialog have no banner and no art behind their words", () => {
    const html = out(true);
    expect(html).not.toMatch(/site-banner/);
    expect(html).toMatch(/class="site-st site-plan is-top" data-cnpy-theme="dark"[^>]*aria-labelledby="site-plan-enterprise"/);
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
    expect(out()).toMatch(/<button data-act="openSignIn" data-field="navSignIn" class="site-nav-signin site-nav-x"[^>]*>Sign in<\/button>\s*<button data-act="openSignIn" data-arg="signup" data-field="navStart" class="cnpy-accentbtn site-nav-cta"[^>]*>Get started<\/button>/);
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
  it("both \"⏺ trov · load-context\" lines use --term-accent, in light and dark; no #9aab65 is left", () => {
    for (const dark of [false, true]) {
      const html = landingView({ dark, signInOpen: false, signedIn: false, seen: new Set() });
      expect(html.toLowerCase()).not.toContain("#9aab65");
      const lines = [...html.matchAll(/<div[^>]*style="color:([^;"]+)[^"]*"[^>]*>⏺ trov · load-context<\/div>/g)].map((m) => m[1]);
      expect(lines).toEqual(["var(--term-accent)", "var(--term-accent)"]);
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
    const html = out(false, false, ["hero-loop", "authority"]);
    expect(html).toMatch(/data-rv="hero-loop" class="site-rv site-hero-mock site-loop is-done"/);
    expect(html).toMatch(/data-rv="authority" class="site-rv site-split is-done"/);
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
    // "How it works" lands on the loop's window (a div in the hero), the plans on their own section inside the band.
    expect(rules).toMatch(/\.site-hero-stage \{[^}]*scroll-margin-top:60px;/);
    expect(rules).toContain(".cnpy-site .site-band-plans section.site-pricing { scroll-margin-top:0; }");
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

describe("landing — the hero is the loop, shown happening once", () => {
  const html = out();
  const hero = html.slice(html.indexOf('id="site-how"'), html.indexOf("</header>"));
  const from = rules.indexOf(".site-loop { padding");
  const loop = rules.slice(from, rules.indexOf(".site-band {", from));
  /** A part's start, in ms after the window is revealed: the `--d` of the first element matching `re`. */
  const startOf = (re: RegExp): number => Number(hero.match(re)?.[1] ?? NaN);

  it("keeps the headline, the lede, the two buttons and the sign-up line; the second button is the other way to have Trov", () => {
    expect(html).toContain('<p class="site-st site-hero-lede" style="--d:520ms;">Docs, tickets, roadmap, reviews, handoffs and deploys, for solo developers and small teams who don\'t want to commit to a big org tool.</p>');
    expect(html.slice(html.indexOf("<h1"), html.indexOf("</h1>")).replace(/<[^>]+>/g, "")).toBe("Everything you and your coding agents need, in one place.");
    expect(html).toContain('<a href="/docs/self-hosting" class="site-btn site-btn-outline">Run it yourself</a>');
    expect(html.slice(html.indexOf('class="site-st site-hero-cta"'), html.indexOf("</header>")).match(/class="site-btn /g)).toHaveLength(2);
    // nothing behind the words; the loop is ruled into the frame right under them
    expect(html.slice(html.indexOf('id="site-top"'), html.indexOf('id="site-how"'))).not.toMatch(/banner|<svg/);
    expect(rules).toContain(".site-hero-stage { border-top:1px solid var(--border); scroll-margin-top:60px; }");
  });

  it("is three numbered steps in one window, left to right: the agent's session, Review, the team's memory", () => {
    expect(hero).toContain('<ol class="site-loop-steps" aria-label="How Trov works">');
    expect(hero.match(/<li class="site-loop-step">/g)).toHaveLength(3);
    expect(LOOP_STEPS.map((st) => `${st.n} ${st.label}`)).toEqual(["01 Orient, work, record", "02 Review", "03 Library and Feed"]);
    let at = -1;
    for (const st of LOOP_STEPS) {
      const next = hero.indexOf(`<span class="site-loop-n">${st.n}</span><span class="site-loop-l">${st.label}</span>`);
      expect(next, st.label).toBeGreaterThan(at);
      expect(hero).toContain(`<p class="site-loop-cap">${st.caption}</p>`);
      at = next;
    }
    // a track runs from each step to the next, and none after the last
    expect(hero.match(/class="site-loop-track"/g)).toHaveLength(2);
    expect(loop).toContain(".site-loop-steps { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); grid-template-rows:auto auto 1fr; }");
    // stacked top to bottom under 900px
    expect(loop).toMatch(/@media \(max-width:900px\) \{[^@]*\.site-loop-steps \{ grid-template-columns:minmax\(0, 1fr\); grid-template-rows:none; \}/);
  });

  it("its sentences are the product's own: the old loop's, and the Guide's", () => {
    const guide = renderSrc.slice(renderSrc.indexOf("function guideView")).replace(/\$\{g(?:Strong|Code|Em)\("([^"]*)"\)\}/g, "$1");
    expect(LOOP_STEPS[1].caption).toBe("The live doc stays untouched until a person promotes it.");
    expect(TOUR_FACTS.docs.join(" ")).toContain(LOOP_STEPS[1].caption);
    expect(guide).toContain("Promote makes it live");
    expect(guide).toContain("History keeps every earlier version");
    expect(LOOP_STEPS[2].caption).toBe("Promote makes it live, and History keeps every earlier version.");
  });

  it("the panels are pictures in the product's words: a terminal session, a proposal with its diff and verdict buttons, the Library page and the Feed entry", () => {
    expect(hero.match(/<div class="site-loop-panel" aria-hidden="true" inert>/g)).toHaveLength(3);
    expect(hero).not.toMatch(/<button|data-act=|<a |<img\b/);
    // 01: it loads context, works, records the session and says what it staged
    for (const line of ["&gt; add per-org limits to /search", "⏺ trov · load-context", "Read: Rate limiting on the public API", "&gt; record this session", "⏺ trov · record-session", "2 feed entries posted", "3 docs: 1 staged, 2 unchanged", "Staged for Review: Rate limiting on the public API"]) expect(hero, line).toContain(line);
    expect(hero.indexOf("load-context")).toBeLessThan(hero.indexOf("record-session"));
    for (const skill of ["load-context", "record-session"]) expect(html).toContain(`>${skill}</span>`); // the plugin's own skills
    // 02: Review's words (review.ts)
    for (const w of ["Nothing to review", "Reject", "Promote", "Promoted", "'s agent`"]) expect(reviewSrc, w).toContain(w);
    for (const w of ["Nothing to review", "Proposal · Engineering / API", "Leo&#39;s agent", ">Reject</span>", ">Promote</span>", "Promoted"]) expect(hero.replace(/Leo's agent/g, "Leo&#39;s agent"), w).toContain(w);
    expect(hero.match(/border-left:2px solid var\(--red\)/g)).toHaveLength(1);
    expect(hero.match(/border-left:2px solid var\(--green\)/g)).toHaveLength(2);
    // 03: the page at its new version, and the entry for what shipped
    for (const w of ["Library › Engineering", "Version 2", "Version 3", "Updated just now by Leo", "Rate limiting shipped on the public API", "#142"]) expect(hero, w).toContain(w);
    // tokens only (the terminal's ink aside), and the session is the site's terminal
    expect(loop).toContain("background:var(--term); color:var(--term-fg);");
    expect(hero.replace(/rgba\(237,233,226,0\.\d+\)/g, "")).not.toMatch(/style="[^"]*(?:#[0-9a-fA-F]{3,8}\b|rgba?\()/);
  });

  it("plays in order, once: the session, the proposal arriving, Promote pressed, the page at its new version", () => {
    const typed = startOf(/class="site-type" style="--d:(\d+)ms;/);
    const staged = startOf(/--d:(\d+)ms;">Staged for Review/);
    const feed = startOf(/class="site-loop-card site-st" style="border-radius:10px;--d:(\d+)ms;/);
    const arrive = startOf(/class="site-swap site-loop-swap" style="--d:(\d+)ms;/);
    const ring = startOf(/--ring:(\d+)ms/);
    const press = startOf(/--press:(\d+)ms/);
    const verdict = startOf(/class="site-swap site-loop-verdict" style="--d:(\d+)ms;/);
    const live = startOf(/class="site-swap is-start" style="--d:(\d+)ms;"><span>Version 2<\/span><span>Version 3<\/span>/);
    const order = [typed, staged, arrive, ring, press, verdict, live];
    for (const t of order) expect(Number.isFinite(t)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(new Set(order).size).toBe(order.length);
    // a feed entry is posted when the session is recorded: it does not wait for the person
    expect(feed).toBeGreaterThan(typed);
    expect(feed).toBeLessThan(arrive);
    // the whole story is over in a few seconds, and nothing in it repeats
    expect(live).toBeLessThan(7000);
    expect(hero).toContain("--rings:1");
    expect(rules).toContain(".is-play .site-ring { animation:site-ring 1.1s var(--ease-out) var(--ring, 0ms) var(--rings, 2); }");
    expect(rules).toContain(".is-play .site-press { animation:site-press var(--fx-slow) var(--fx-ease) var(--press, 0ms) 1; }");
    expect(loop).not.toMatch(/infinite|@keyframes/);
    // the tracks fill as the work is handed on
    expect(hero.match(/<span class="site-loop-track" aria-hidden="true"><span class="site-bar" style="--d:\d+ms;"><\/span><\/span>/g)).toHaveLength(2);
  });

  it("rests on its last frame, which needs no script: every part's settled style is the end of the story", () => {
    // played, or already seen: the settled rules (`.is-done`) — the second side of every swap, Reject stepped back
    expect(rules).toContain(".is-play .site-swap > :last-child, .is-done .site-swap > :last-child { opacity:1; translate:none; }");
    expect(rules).toContain(".is-play .site-dim, .is-done .site-dim { opacity:.45; }");
    // no script: the same frame, by the no-script block
    const noscript = rules.slice(rules.indexOf("@media (scripting: none) {"));
    for (const rule of [".site-rv, .site-st { opacity:1 !important; translate:none !important; scale:none !important; }", ".site-type { clip-path:none !important; }", ".site-check path { stroke-dashoffset:0 !important; }", ".site-bar { scale:none !important; }", ".site-swap > :first-child { opacity:0 !important; }", ".site-swap > :last-child { opacity:1 !important; translate:none !important; }", ".site-dim { opacity:.45 !important; }"]) expect(noscript, rule).toContain(rule);
    // nothing in the window changes size as it plays: only opacity, translate, scale, clip-path and a stroke move
    for (const m of rules.matchAll(/\.is-play [^{]*\{[^}]*transition:([^;}]*)/g)) for (const part of m[1].replace(/\((?:[^()]|\([^()]*\))*\)/g, "").split(",")) expect(part.trim().split(" ")[0], m[0]).toMatch(/^(opacity|translate|scale|transform|clip-path|stroke-dashoffset)$/);
    // the looping Home is gone, with its clock
    expect(rules).not.toMatch(/@keyframes hl-|\.site-hm\b|@property --h[nvw]/);
    expect(html).not.toMatch(/class="hm-|hl-page|site-hero-win/);
    expect(motionSrc).not.toContain("data-hold");
  });
});
