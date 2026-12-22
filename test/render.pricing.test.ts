/**
 * The public pricing surface (web/src/pricing.ts): the landing's last section and the
 * standalone /pricing page, one render. It restates nothing — plans come from
 * shared/plans.ts, prices from shared/pricing.ts — it shows only the plans on offer (Free,
 * Pro, Enterprise; legacy Personal never), Free starts an organization instead of a purchase,
 * Pro is bought per seat, and a plan with no announced price never shows a number or a
 * purchase link.
 */
import { describe, it, expect } from "vitest";
import { OFFERED_PLAN_IDS, PLANS, PLAN_IDS, LISTED_LIMIT_KEYS, LIMITS, formatLimit, type PlanDef, type PlanId } from "../shared/plans";
import { PRICING, canPurchase, canPurchasePlan, formatPrice, hasYearly, isFreePrice, purchaseHref, seatMath, type PlanPricing } from "../shared/pricing";
import { BILLING_INTERVALS, BILLING_START_PATH, PRICING_PATH, PURCHASABLE_PLANS, billingStartHref, isPurchasablePlan } from "../shared/billing";
import viteConfig from "../web/vite.config.ts?raw";
import { SITE_PAGES, sitePageFile } from "../shared/site-pages";
import { sitePageHtml } from "../web/src/site-prerender";
import trovCssRaw from "../web/src/trov.css?raw";
import faqSrc from "../web/src/site-faq.ts?raw";
import pricingPageSrc from "../web/src/pricing-page.ts?raw";
import mainSrc from "../web/src/main.ts?raw";
import { EVERY_PLAN, EVERY_PLAN_TITLE, FREE_START_HREF, PRICING_TITLE, SELF_HOST_NOTE, TEAM_SIZES, earlyAccessHref, planTerms, pricingMarkdown, pricingQuestions, pricingSection, pricingView, talkHref, waitlistHref } from "../web/src/pricing";
import { landingView } from "../web/src/landing";
import { siteFooter, SELF_HOSTING_PATH, SITE_CONTACT } from "../web/src/site-chrome";
import { LEGAL_CONTACT } from "../web/src/legal";

/** The shipped table with Pro at another price — a test double: the page follows whatever it says. */
const priced = (over: Partial<Record<PlanId, Partial<PlanPricing>>> = {}): Record<PlanId, PlanPricing> => ({
  free: { ...PRICING.free, ...over.free },
  personal: { ...PRICING.personal, ...over.personal },
  team: { ...PRICING.team, price: 40, ...over.team },
  enterprise: { ...PRICING.enterprise, ...over.enterprise },
});
/** No paid price announced: Pro without a number (Free still costs nothing) — a test double. */
const unpriced = () => priced({ team: { price: null } });
/** One plan's card, cut out of a render. */
const card = (html: string, id: PlanId) => html.slice(html.indexOf(`aria-labelledby="site-plan-${id}"`)).split("</article>")[0];
const rules = trovCssRaw.replace(/\/\*[\s\S]*?\*\//g, "");
/** A limit's row on a card: what is counted, then the amount. */
const limitRow = (value: string, what: string) => `<li><span>${what}</span><b>${value}</b></li>`;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("shared/pricing.ts", () => {
  it("what ships: Free costs nothing, Pro is $10 per seat a month, Enterprise is custom, legacy Personal is not sold", () => {
    expect(PRICING.free).toMatchObject({ price: 0, yearly: null, badge: null, selfServe: true });
    expect(isFreePrice(PRICING.free)).toBe(true);
    expect(canPurchase(PRICING.free)).toBe(false);
    // No badge: "Most teams start here" read as a statistic nobody can show (compliance pass, 2026-10-12).
    expect(PRICING.team).toMatchObject({ price: 10, per: "per seat / month", yearly: null, yearlyPer: "per seat / year", badge: null, selfServe: true });
    expect(canPurchase(PRICING.team)).toBe(true);
    expect(isFreePrice(PRICING.team)).toBe(false);
    expect(PRICING.personal).toMatchObject({ price: null, selfServe: false });
    expect(canPurchase(PRICING.personal)).toBe(false);
    expect(PRICING.enterprise).toMatchObject({ price: null, selfServe: false });
    expect(canPurchase(PRICING.enterprise)).toBe(false);
    // monthly only: no plan is sold by the year yet
    for (const id of PLAN_IDS) expect(PRICING[id].yearly, id).toBeNull();
  });

  it("the purchase link is the billing route, with the interval only for a yearly purchase", () => {
    expect(purchaseHref("team")).toBe("/billing/start?plan=team");
    expect(purchaseHref("team", "month")).toBe("/billing/start?plan=team");
    expect(purchaseHref("team", "year")).toBe("/billing/start?plan=team&interval=year");
  });

  it("the purchase link IS billing's start link, and billing's way back to the plans is this page", () => {
    expect(PURCHASABLE_PLANS).toEqual(["team"]);
    for (const plan of PURCHASABLE_PLANS) for (const interval of BILLING_INTERVALS) {
      expect(purchaseHref(plan, interval)).toBe(billingStartHref(plan, interval));
      expect(purchaseHref(plan, interval).startsWith(`${BILLING_START_PATH}?plan=${plan}`)).toBe(true);
    }
    expect(PRICING_PATH).toBe("/pricing");
    expect(siteFooter()).toContain(`<a href="${PRICING_PATH}">Pricing</a>`);
    // the page PRICING_PATH names is a real build input: a page of the site's one list, which
    // web/vite.config.ts builds (`siteInputs()` → dist/pricing.html), booted by pricing-page.ts
    const page = SITE_PAGES.find((p) => p.path === PRICING_PATH);
    expect(page?.kind).toBe("pricing");
    expect(sitePageFile(page!)).toBe("pricing.html");
    expect(viteConfig).toContain("input: siteInputs()");
    expect(sitePageHtml(page!)).toContain('<script type="module" src="/src/pricing-page.ts"></script>');
    // the plans the page may sell are exactly the ones billing sells; the only other self-serve plan is Free
    for (const id of PLAN_IDS) {
      expect(canPurchasePlan(id, PRICING[id]), id).toBe(isPurchasablePlan(id));
      expect(PRICING[id].selfServe, id).toBe(isPurchasablePlan(id) || isFreePrice(PRICING[id]));
      expect(canPurchasePlan(id, { ...PRICING[id], price: 9 }), id).toBe(isPurchasablePlan(id));
      expect(canPurchasePlan(id, { ...PRICING[id], selfServe: true, price: 9 }), id).toBe(isPurchasablePlan(id));
    }
  });

  it("with the prices that ship, the one billing link anywhere public is Pro's: not Free's, not Enterprise's, signed in or out", () => {
    for (const html of [
      pricingSection(), pricingSection({ signedIn: true }), pricingView(false), pricingView(true),
      landingView({ dark: false, signInOpen: false, seen: new Set() }),
      landingView({ dark: false, signInOpen: false, signedIn: true, seen: new Set() }),
      landingView({ dark: true, signInOpen: true, seen: new Set() }),
    ]) {
      expect(html.match(/\/billing/g)).toHaveLength(1);
      expect(html).toContain(`href="${purchaseHref("team")}"`);
      expect(html).toContain(">Choose Pro</a>");
      expect(html).not.toMatch(/>Choose (Free|Personal|Enterprise)/);
    }
    expect(text(pricingView(false))).not.toContain("Pricing to be announced");
    expect(text(pricingView(false)).match(/Custom pricing/g)).toHaveLength(1);
  });

  it("a plan is purchasable only when it is self-serve AND has a price above nothing", () => {
    expect(canPurchase({ ...PRICING.team, price: 40 })).toBe(true);
    expect(canPurchase({ ...PRICING.team, price: 0 })).toBe(false);
    expect(canPurchase({ ...PRICING.team, price: null })).toBe(false);
    expect(canPurchase({ ...PRICING.enterprise, price: 400 })).toBe(false);
    // Free is a self-serve plan at 0 — never a custom one at 0, never an unannounced one
    expect(isFreePrice({ ...PRICING.enterprise, price: 0 })).toBe(false);
    expect(isFreePrice({ ...PRICING.team, price: null })).toBe(false);
    expect(hasYearly({ ...PRICING.team, price: 40, yearly: 400 })).toBe(true);
    expect(hasYearly({ ...PRICING.team, price: null, yearly: 400 })).toBe(false);
    expect(hasYearly({ ...PRICING.free, yearly: 0 })).toBe(false);
    expect(formatPrice(12)).toBe("$12");
    expect(formatPrice(12.5)).toBe("$12.50");
  });
});

describe("pricing — the plans on offer come from shared/plans.ts", () => {
  const html = pricingSection();

  it("renders each offered plan's name, description and every limit, in order — and Personal not at all", () => {
    expect(OFFERED_PLAN_IDS).toEqual(["free", "team", "enterprise"]);
    expect(PLANS.personal.offered).toBe(false);
    expect(html.match(/<article /g)).toHaveLength(OFFERED_PLAN_IDS.length);
    for (const id of OFFERED_PLAN_IDS) {
      const c = card(html, id);
      expect(c).toContain(`>${PLANS[id].name}</h3>`);
      expect(c).toContain(`<p class="site-plan-for">${PLANS[id].description.replace(/'/g, "&#39;")}</p>`);
      for (const k of LISTED_LIMIT_KEYS) {
        const n = PLANS[id].entitlements[k], v = formatLimit(k, n), d = LIMITS[k];
        // a plan sold per seat (Pro) shows its seat cap as the most it can buy
        expect(c).toContain(limitRow(id === "team" && k === "seats" ? `Up to ${v}` : v, `${d.label}${d.per === "person" ? " per person" : ""}${d.period && n !== null ? " per month" : ""}`));
      }
    }
    expect(html).not.toContain("site-plan-personal");
    expect(html.indexOf("site-plan-free")).toBeLessThan(html.indexOf("site-plan-team"));
    expect(html.indexOf("site-plan-team")).toBeLessThan(html.indexOf("site-plan-enterprise"));
    expect(card(html, "free")).toContain(limitRow("3", "Seats"));
    expect(card(html, "team")).toContain(limitRow("Up to 50", "Seats"));
    expect(card(html, "team")).toContain(limitRow("10", "Agent connections per person"));
    expect(card(html, "free")).toContain(limitRow("1", "Repositories")); // one name a row, whatever the amount
  });

  it("the monthly AI-summaries allowance reads as one: thousands separated, per month — and no period on an unlimited one", () => {
    expect(card(html, "free")).toContain(limitRow("300", "AI summaries per month"));
    expect(card(html, "team")).toContain(limitRow("3,000", "AI summaries per month"));
    expect(card(html, "enterprise")).toContain(limitRow("Unlimited", "AI summaries"));
    expect(html).not.toContain("3000");
    // A changed allowance follows, like every other number.
    const out = pricingSection({ plans: { ...PLANS, free: { ...PLANS.free, entitlements: { ...PLANS.free.entitlements, ai_summaries: 1 } }, team: { ...PLANS.team, entitlements: { ...PLANS.team.entitlements, ai_summaries: 1250000 } } } });
    expect(card(out, "free")).toContain(limitRow("1", "AI summaries per month"));
    expect(card(out, "team")).toContain(limitRow("1,250,000", "AI summaries per month"));
  });

  it("follows a changed number, name or description — nothing is typed twice", () => {
    const plans: Record<PlanId, PlanDef> = {
      ...PLANS,
      team: { ...PLANS.team, name: "Crew", description: "A crew, paid per head.", entitlements: { ...PLANS.team.entitlements, seats: 25, repositories: 1, artifact_bytes: 3 * 1024 * 1024 * 1024 } },
    };
    const out = pricingSection({ plans });
    const c = card(out, "team");
    expect(c).toContain(">Crew</h3>");
    expect(c).toContain("A crew, paid per head.");
    expect(c).toContain(limitRow("Up to 25", "Seats"));
    expect(c).toContain(limitRow("1", "Repositories"));
    expect(c).toContain(limitRow("3 GB", "Artifact storage"));
    expect(c).toContain(">Choose Crew</a>");
    expect(out).not.toContain("Choose Pro");
    expect(out).toContain("How does Crew pricing work?");
    expect(out).toContain(", up to 25.");
  });

  it("whether a plan shows is the table's `offered`, not the page's choice", () => {
    const out = pricingSection({ plans: { ...PLANS, free: { ...PLANS.free, offered: false }, personal: { ...PLANS.personal, offered: true } } });
    expect(out).not.toContain("site-plan-free");
    expect(out).toContain('aria-labelledby="site-plan-personal"');
    expect(out.indexOf("site-plan-personal")).toBeLessThan(out.indexOf("site-plan-team"));
  });
});

describe("pricing — what ships: Free, Pro per seat, Enterprise by conversation", () => {
  const html = pricingSection();

  it("Free says Free, with no interval, and its button starts an organization: Trov's front door signed out, the way back in signed in", () => {
    const free = card(html, "free");
    expect(free).toContain('<p class="site-plan-price"><span class="site-plan-amt">Free</span></p>');
    expect(free).not.toContain("site-plan-per");
    expect(free).not.toMatch(/[$€£¥]/);
    expect(FREE_START_HREF).toBe("/");
    expect(free).toContain(`<a href="${FREE_START_HREF}" class="site-btn site-btn-outline site-plan-cta" style="border-radius:9px;justify-content:center">Start for free<span class="site-vh"> on the Free plan</span></a>`);
    expect(free).not.toContain("/billing/");
    expect(free).not.toContain("waitlist");
    const signedIn = card(pricingSection({ signedIn: true }), "free");
    expect(signedIn).toContain('<button type="button" data-act="siteBack" class="site-btn site-btn-outline site-plan-cta"');
    expect(signedIn).toContain(">Open Trov</button>");
    expect(signedIn).not.toContain("Start for free");
  });

  it("Pro is $10 per seat a month, up to 50 seats, and its button is the page's one accent: the purchase link", () => {
    const pro = card(html, "team");
    expect(pro).toContain(">Pro</h3>");
    expect(pro).not.toContain("site-plan-badge");
    // On the page with Choose Pro, before anything is paid: the per-seat math, tax, renewal, the Terms and the refund policy.
    // The per-seat math is the Team size picker's line (3 is picked first: the example every other purchase gives).
    expect(pro).toContain('<span class="site-fit is-n3">3 seats × $10 = $30 per month</span>');
    // The rest is one line right under the plans that names the plan, and the button is described by it.
    const terms = 'Pro: plus applicable tax, calculated at checkout. Renews monthly until you cancel; cancel any time from Billing. <a href="/terms">Terms</a> · <a href="/refunds">Refund policy</a></p>';
    expect(html).toContain(`<p id="site-terms-team" class="site-plan-terms" data-plan-terms>${terms}`);
    expect(pro).toContain('aria-describedby="site-terms-team">Choose Pro</a>');
    expect(html.match(/data-plan-terms/g)).toHaveLength(1); // no other plan is bought here
    // stacked plans (a phone): the same line right under the button, and only one of the two shows
    expect(html).toMatch(/>Choose Pro<\/a><p class="site-plan-buyterms">Pro: /);
    expect(html.split('<p class="site-plan-buyterms">')[1]).toMatch(new RegExp(`^${terms.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    expect(html.match(/class="site-plan-buyterms"/g)).toHaveLength(1);
    expect(html.indexOf(">Choose Pro</a>")).toBeLessThan(html.indexOf("data-plan-terms"));
    expect(html.indexOf("data-plan-terms")).toBeLessThan(html.indexOf("<details"));
    expect(planTerms(PLANS.team, PRICING.team)).toContain("Pro: for example, 3 seats × $10 = $30 per month. Plus applicable tax, calculated at checkout. Renews"); // without a picker
    expect(planTerms(PLANS.free, PRICING.free) + planTerms(PLANS.enterprise, PRICING.enterprise)).toBe("");
    expect(pro).toContain('<p class="site-plan-price"><span class="site-plan-amt">$10</span> <span class="site-plan-per">per seat / month</span></p>');
    expect(pro).toContain('<a href="/billing/start?plan=team" class="site-btn site-btn-accent site-plan-cta"');
    expect(pro).toContain(">Choose Pro</a>");
    expect(pro).toContain(limitRow("Up to 50", "Seats"));
    expect(html.match(/site-btn-accent/g)).toHaveLength(1); // the one thing that tells the plans apart
    expect(html).not.toContain("is-accent");
    // Only the plan sold per seat reads "Up to": Free's and Enterprise's seats are the plan's own.
    expect(card(html, "free")).not.toContain("Up to");
    expect(card(html, "enterprise")).not.toContain("Up to");
    expect(html.match(/Up to /g)).toHaveLength(1); // Pro's card, the one place it is said
    // A plan can be bought, so nothing says prices are coming, and nothing asks for early access.
    expect(html).not.toContain("Prices are not announced yet.");
    expect(html).not.toContain("Get early access");
    expect(html).not.toContain("waitlist");
    expect(html).not.toContain('aria-label="Billing interval"');
  });

  it("Personal is a legacy plan: not on the page at all — no card, no column, no question", () => {
    for (const page of [html, pricingSection({ signedIn: true }), pricingView(false), pricingView(true)]) {
      expect(page).not.toContain("site-plan-personal");
      expect(page).not.toContain('data-plan="Personal"');
      expect(page).not.toContain("Personal");
      expect(page).not.toContain("plan=personal");
    }
  });
});

describe("pricing — no paid price announced (a test double: Pro without a number)", () => {
  const html = pricingSection({ pricing: unpriced() });

  it("shows no amount but Free's word, and no currency anywhere", () => {
    expect(html).not.toMatch(/[$€£¥]/);
    expect(html.match(/site-plan-amt/g)).toHaveLength(1);
    expect(card(html, "free")).toContain('<span class="site-plan-amt">Free</span>');
    // No price interval anywhere. The "per month" on the page is a LIMIT's period (the AI-summaries and
    // AI-suggestion allowances), never a price: with those phrases set aside, nothing else says "per month" or "per year".
    expect(html).not.toContain('class="site-plan-per"');
    const allowance = /(?:AI summar(?:y|ies)|[Tt]ag checks?),? per month/g;
    expect(text(html).match(allowance)).toHaveLength(4); // each allowance on the Free and Pro cards
    expect(text(html).replace(allowance, "")).not.toMatch(/\bper (month|year)\b/);
    expect(text(html)).not.toContain("per seat /");
    expect(card(html, "team")).toContain("Pricing to be announced");
    expect(card(html, "free")).not.toContain("Pricing to be announced");
    // not sold, so not "Up to": the plan's seats read as they are
    expect(card(html, "team")).toContain(limitRow("50", "Seats"));
  });

  it("the unpriced self-serve card offers the waitlist, by e-mail with the plan in the subject; Free offers a start", () => {
    const c = card(html, "team");
    expect(c).toContain(`href="${waitlistHref(PLANS.team)}"`);
    expect(c).toContain("Join the waitlist");
    expect(waitlistHref(PLANS.team)).toBe(`mailto:${LEGAL_CONTACT}?subject=Trov%20Pro%20plan%3A%20waitlist`);
    expect(SITE_CONTACT).toBe(LEGAL_CONTACT);
    expect(card(html, "free")).toContain(`<a href="${FREE_START_HREF}"`);
    expect(card(html, "free")).not.toContain("waitlist");
  });

  it("offers no purchase link and no interval switch", () => {
    expect(html).not.toContain("/billing/");
    expect(html).not.toContain('role="radiogroup"');
    expect(html).not.toContain("is-year");
  });

  it("no card is the accent: the one accent action is early access", () => {
    expect(html).not.toContain("is-accent");
    expect(html.match(/site-btn-accent/g)).toHaveLength(1);
    expect(html).toContain(`<a href="${earlyAccessHref()}" class="site-btn site-btn-accent"`);
    expect(html).toContain("Prices are not announced yet.");
  });
});

describe("pricing — prices announced", () => {
  it("shows the amount and its interval, and the button is the purchase link", () => {
    const html = pricingSection({ pricing: priced() });
    expect(card(html, "team")).toContain('<span class="site-plan-amt">$40</span> <span class="site-plan-per">per seat / month</span>');
    expect(card(html, "team")).toContain('<a href="/billing/start?plan=team" class="site-btn site-btn-accent site-plan-cta"');
    expect(card(html, "team")).toContain("Choose Pro");
    // Free is never bought, whatever Pro costs
    expect(card(html, "free")).toContain('<span class="site-plan-amt">Free</span>');
    expect(card(html, "free")).toContain(`<a href="${FREE_START_HREF}" class="site-btn site-btn-outline site-plan-cta"`);
    expect(card(html, "free")).not.toContain("/billing/");
    expect(html).not.toContain("Pricing to be announced");
    expect(html).not.toContain("waitlist");
    expect(html).not.toContain("Prices are not announced yet.");
  });

  it("has ONE accent action: the plan on sale (no plan wears a badge)", () => {
    const html = pricingSection({ pricing: priced() });
    expect(html.match(/site-btn-accent/g)).toHaveLength(1);
    expect(card(html, "team")).toContain("site-btn-accent");
    expect(card(html, "team")).not.toContain("site-plan-badge");
  });

  it("monthly only: no interval switch, no yearly link", () => {
    const html = pricingSection({ pricing: priced() });
    expect(html).not.toContain('aria-label="Billing interval"');
    expect(html).not.toContain("interval=year");
  });

  it("a plan with both prices brings the switch: a radio group, monthly first, and a link per interval", () => {
    const html = pricingSection({ pricing: priced({ team: { yearly: 400 } }) });
    expect(html).toContain('role="radiogroup" aria-label="Billing interval"');
    expect(html).toContain('<input type="radio" name="site-interval" value="month" checked>Monthly');
    expect(html).toContain('<input type="radio" name="site-interval" value="year">Yearly');
    const team = card(html, "team");
    expect(team).toContain('<p class="site-plan-price is-month"><span class="site-plan-amt">$40</span> <span class="site-plan-per">per seat / month</span></p>');
    expect(team).toContain('<p class="site-plan-price is-year"><span class="site-plan-amt">$400</span> <span class="site-plan-per">per seat / year</span></p>');
    expect(team).toContain('href="/billing/start?plan=team" class="site-btn site-btn-accent site-plan-cta is-month"');
    expect(team).toContain('href="/billing/start?plan=team&amp;interval=year" class="site-btn site-btn-accent site-plan-cta is-year"');
    // a plan with no yearly price (Free) keeps its one price and button whichever interval is picked
    const free = card(html, "free");
    expect(free).not.toContain("is-year");
    expect(free).not.toContain("is-month");
    expect(free).not.toContain("interval=year");
  });

  it("a paid plan still without a price keeps the waitlist beside Free, which needs none", () => {
    const html = pricingSection({ pricing: unpriced() });
    expect(card(html, "team")).toContain("Pricing to be announced");
    expect(card(html, "team")).toContain(waitlistHref(PLANS.team));
    expect(card(html, "team")).not.toContain("/billing/");
    expect(card(html, "free")).toContain("Start for free");
  });
});

describe("pricing — Enterprise is a conversation", () => {
  it("never has a purchase link, with or without a price", () => {
    for (const pricing of [PRICING, priced(), unpriced(), priced({ enterprise: { price: 900, yearly: 9000 } })]) {
      const c = card(pricingSection({ pricing }), "enterprise");
      expect(c).not.toContain("/billing/");
      expect(c).toContain(`href="${talkHref(PLANS.enterprise)}"`);
      expect(c).toContain("Talk to us");
    }
    expect(talkHref(PLANS.enterprise)).toBe(`mailto:${LEGAL_CONTACT}?subject=Trov%20Enterprise%20plan`);
    expect(card(pricingSection(), "enterprise")).toContain("Custom pricing");
  });
});

describe("pricing — the limits are said once, on the cards", () => {
  const html = pricingSection();

  it("has no side-by-side table repeating them: each card lists every limit, formatted", () => {
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Limits, side by side");
    expect(html).not.toContain("site-cmp");
    for (const id of OFFERED_PLAN_IDS) expect((card(html, id).match(/<li><span>[^<]+<\/span><b>[^<]+<\/b><\/li>/g) ?? []).length).toBe(LISTED_LIMIT_KEYS.length);
    expect(card(html, "free")).toContain("<b>250 MB</b>");
    expect(card(html, "team")).toContain("<b>5 GB</b>");
    expect(card(html, "enterprise")).toContain("<b>Unlimited</b>");
    expect(html).not.toContain("null");
  });

  it("does not list `ai_runs` yet: a limit nothing uses is on no card, in no question and not in llms.txt's plans", () => {
    expect(LIMITS.ai_runs.listed).toBe(false);
    expect(LISTED_LIMIT_KEYS).not.toContain("ai_runs");
    expect(LISTED_LIMIT_KEYS).toContain("ai_summaries");
    expect(html).not.toMatch(/AI runs?/);
    expect(JSON.stringify(pricingQuestions(Object.values(PLANS), PRICING))).not.toMatch(/AI runs?/);
    expect(pricingMarkdown()).not.toMatch(/AI runs?/);
    for (const page of SITE_PAGES) expect(sitePageHtml(page), page.path).not.toMatch(/AI runs?/);
  });

  it("does not list `ai_chat` (Ask Trov) yet either: no card, question, llms.txt plan or site page says AI chat or names its units", () => {
    expect(LIMITS.ai_chat.listed).toBe(false);
    expect(LISTED_LIMIT_KEYS).not.toContain("ai_chat");
    const unlisted = /AI chats?|Ask Trov units?/i;
    expect(html).not.toMatch(unlisted);
    expect(JSON.stringify(pricingQuestions(Object.values(PLANS), PRICING))).not.toMatch(unlisted);
    expect(pricingMarkdown()).not.toMatch(unlisted);
    for (const page of SITE_PAGES) expect(sitePageHtml(page), page.path).not.toMatch(unlisted);
  });

  it("lists what every plan includes behind a native disclosure, and says the by-conversation plan's limits can be set", () => {
    // It opens with no script, starts shut, and a repaint leaves it as the visitor has it (`data-keep`: morph.ts).
    expect(html).toContain(`<details class="site-every" data-keep><summary>${EVERY_PLAN_TITLE}</summary>`);
    const inside = html.slice(html.indexOf('<details class="site-every"')).split("</details>")[0];
    expect(inside).toContain("Enterprise limits are where an organization starts: each one can be set for the organization.");
    expect(inside.match(/<li>/g)).toHaveLength(EVERY_PLAN.length);
    for (const line of EVERY_PLAN) expect(html).toContain(`<span>${line}</span>`);
    expect(html).toContain("Enterprise limits are where an organization starts");
  });
});

describe("pricing — questions say only what is true today", () => {
  const defs = OFFERED_PLAN_IDS.map((id) => PLANS[id]);
  const qs = pricingQuestions(defs, PRICING);
  it("the questions are an accordion: native details, the first open, the answer in a box script can animate", () => {
    const html = pricingView(false);
    const items = html.match(/<details( open)? data-open="[01]"><summary>/g) ?? [];
    expect(items).toHaveLength(qs.length);
    expect(items[0]).toBe('<details open data-open="1"><summary>');
    expect(items.slice(1).every((x) => x === '<details data-open="0"><summary>')).toBe(true);
    // Each question is still a heading (inside its summary); its answer sits in `.site-faq-a`, the box that moves.
    expect(html).toMatch(/<summary><h\d>[^<]+<\/h\d><svg class="site-faq-chev"[\s\S]*?<\/summary><div class="site-faq-a"><p>/);
    // Which one is open is the visitor's: a repaint of the page (morph.ts) leaves the accordion alone.
    expect(html).toContain('<div class="site-faq" data-keep>');
    // Two columns: the heading (and a way to ask something else) left, the accordion right; one column when narrow.
    const css = trovCssRaw.replace(/\s+/g, " ");
    expect(html).toMatch(/<div class="site-faq-wrap">\s*<div class="site-faq-side">\s*<h\d class="site-price-h">Questions<\/h\d>[\s\S]*?<a href="mailto:[^"]+">Ask us<\/a>[\s\S]*?<\/div>\s*<div class="site-faq" data-keep>/);
    expect(css).toContain(".site-faq-wrap { display:grid; grid-template-columns:minmax(0, 1fr) minmax(0, 2fr); gap:24px 64px; align-items:start; }");
    expect(css).toMatch(/@media \(max-width:860px\) \{ \.site-faq-wrap \{ grid-template-columns:minmax\(0, 1fr\); \}/);
    // The motion is site-faq.ts's (CSS cannot animate a <details> in most browsers): the chevron turns when
    // the move starts (`data-open`), and both entry points install the one listener.
    expect(css).toContain('.site-faq > details[data-open="1"] .site-faq-chev { transform:rotate(180deg); }');
    expect(css).toContain(".site-faq-a { overflow:hidden; }");
    expect(css).not.toContain("::details-content");
    expect(faqSrc).toContain('const EASING = "cubic-bezier(.4, 0, .2, 1)";');
    expect(faqSrc).toContain("matchMedia(\"(prefers-reduced-motion: reduce)\")");
    expect(pricingPageSrc).toContain("initFaqAccordion();");
    expect(mainSrc).toContain("initFaqAccordion();");
  });
  const all = text(pricingSection() + pricingSection({ pricing: priced({ team: { yearly: 400 } }) }) + pricingSection({ pricing: unpriced() }));

  it("answers seats, what Pro adds, Pro's per-seat price, going over, changing plans, isolation, the source and Enterprise", () => {
    expect(qs.map((x) => x.q)).toEqual([
      "What counts as a seat?",
      "What does Pro add?",
      "How does Pro pricing work?",
      "What happens if we go over a limit?",
      "Can we change plans?",
      "Is our data separate from other organizations?",
      "Can we read the source, or run Trov ourselves?",
      "How does Enterprise work?",
    ]);
    expect(qs[0].a).toContain("an invitation that has not been answered yet");
    // What Pro adds is room, from the two plans' own tables (no plan gates a feature today), never a typed number.
    const adds = qs[1].a;
    expect(adds).toContain("Pro is all of Trov, as Free is: no plan turns a feature on or off. What it adds is room: ");
    for (const k of LISTED_LIMIT_KEYS) if (PLANS.team.entitlements[k] !== PLANS.free.entitlements[k]) expect(adds).toContain(`(Free: ${formatLimit(k, PLANS.free.entitlements[k])})`);
    expect(adds).toContain("50 seats (Free: 3)");
    expect(adds).toContain("5 GB of artifact storage (Free: 250 MB)");
    expect(adds).not.toContain("$");
    // Per seat: the price and its interval from shared/pricing.ts, no minimum, more seats from Org settings, up to the cap.
    expect(qs[2].a).toContain(`Pro is bought per seat, at ${formatPrice(10)} per seat / month.`);
    expect(qs[2].a).not.toContain("for each one");
    expect(qs[2].a).toContain("There is no minimum, so a person on their own can buy a single seat.");
    expect(qs[2].a).toContain("You choose how many at checkout, and add more from Org settings › General when you invite more people, up to 50.");
    expect(qs[3].a).toContain("Nothing is deleted and nobody is removed");
    // Changing plans: Free is created one at a time and upgraded from Org settings; cancelling Pro moves to Free.
    expect(qs[4].a).toContain("Anyone signed in can create a Free organization (one they own at a time), and its owner upgrades it to Pro from Org settings › General.");
    expect(qs[4].a).toContain("An owner manages seats, the card and invoices there too.");
    expect(qs[4].a).toContain("If Pro is cancelled, the organization moves to Free when the paid period ends");
    expect(qs[4].a).not.toContain("mailto:");
    expect(qs[4].a).not.toMatch(/downgrade|any ?time|instantly/i);
    // The source, and running it: what the repository is and runs on, the guide (SELF_HOSTING.md), and what
    // the operator of a copy takes on, in that file's own words. Nothing says there is no guide any more.
    expect(qs[6].a).toContain("AGPL-3.0");
    expect(qs[6].a).toContain("one Worker, with D1 for the data and R2 for files");
    expect(qs[6].a).toContain(`<a href="${SELF_HOSTING_PATH}">self-hosting guide</a>`);
    expect(SELF_HOSTING_PATH).toBe("/docs/self-hosting");
    expect(qs[6].a).toContain("backups, the encryption key, upgrades and the admin list are yours to manage");
    expect(qs[6].a).toContain("on your own copy there are no plan limits and nothing to buy");
    expect(qs[6].a).not.toMatch(/no self-hosting guide|no support/);
    expect(qs[7].a).toContain(talkHref(PLANS.enterprise));
  });

  it("with nothing purchasable there is no per-seat question, and a plan is changed by writing to Trov", () => {
    const none = pricingQuestions(defs, unpriced());
    expect(none.map((x) => x.q)).toEqual([
      "What counts as a seat?",
      "What happens if we go over a limit?",
      "Can we change plans?",
      "Is our data separate from other organizations?",
      "Can we read the source, or run Trov ourselves?",
      "How does Enterprise work?",
    ]);
    expect(none[2].a).toContain("Until paid plans are available, a plan is changed by us: write to <a href=\"mailto:");
    expect(none[2].a).not.toMatch(/upgrade|downgrade|any ?time|instantly|yourself/i);
    // a per-seat plan with no seat cap promises no "up to"
    const uncapped = pricingQuestions(defs.map((d) => (d.id === "team" ? { ...d, entitlements: { ...d.entitlements, seats: null } } : d)), PRICING);
    expect(uncapped[2].a).toContain("when you invite more people. The seats you pay for");
    expect(uncapped[2].a).not.toContain("up to");
  });

  it("promises nothing the product does not do", () => {
    for (const claim of [/\btrial/i, /\bSLA\b/, /discount/i, /money.back/i, /SOC ?2/i, /GDPR/i, /HIPAA/i, /uptime/i, /guarantee/i, /free (for ?ever|of charge)/i]) {
      expect(all).not.toMatch(claim);
    }
    // Tax, renewal, cancelling and refunds are the owner's policy now (2026-10-12): said, and only with the policy one link away.
    expect(all).toMatch(/plus applicable tax, calculated at checkout\. Renews monthly until you cancel; cancel any time from Billing\./);
    expect(all).toMatch(/no refunds for partial periods/);
    expect(all).not.toMatch(/full refund|refund(s|ed)? (on|upon) request/i);
    for (const word of [/seamless/i, /powerful/i, /unlock/i, /lorem/i, /\$X\b/]) expect(all).not.toMatch(word);
  });
});

describe("pricing — pick a team size, see what each plan means for it", () => {
  const html = pricingSection();

  it("the headline is true of what ships: Free is on offer, and the plan on sale is priced per seat", () => {
    expect(PRICING_TITLE).toBe("Free to start. Pay per seat when you outgrow it.");
    expect(PLANS.free.offered && PRICING.free.price === 0).toBe(true);
    expect(PRICING.team.per).toContain("per seat");
    expect(PRICING_TITLE).not.toMatch(/[$\d]/); // it names no amount: the cards do
  });

  it("is a radio a size, 3 first, none above what Pro can hold: it works with no script", () => {
    expect(html).toContain('<div class="site-interval" role="radiogroup" aria-labelledby="site-seats-l"');
    expect([...html.matchAll(/<input type="radio" name="site-seats" value="(\d+)"( checked)?>/g)].map((m) => `${m[1]}${m[2] ? "*" : ""}`)).toEqual(["1", "3*", "5", "10", "25", "50"]);
    expect(TEAM_SIZES.every((n) => n <= (PLANS.team.entitlements.seats as number))).toBe(true);
    // trov.css has the rule that shows each size's line, and no size is without one
    for (const n of TEAM_SIZES) expect(rules).toContain(`.site-pricing:not(:has(input[name="site-seats"][value="${n}"]:checked)) .site-fit.is-n${n} { display:none; }`);
    expect(rules.match(/\.site-fit\.is-n\d+ \{ display:none; \}/g)).toHaveLength(TEAM_SIZES.length);
  });

  it("Free says whether it has the room, Pro the month's cost in the words every purchase uses, Enterprise nothing", () => {
    const fit = (id: PlanId) => [...card(html, id).matchAll(/<span class="site-fit is-n(\d+)( is-over)?">([^<]+)<\/span>/g)].map((m) => `${m[1]}${m[2] ? "!" : ""}: ${m[3]}`);
    expect(fit("free")).toEqual(["1: Room for 1 person", "3: Room for 3 people", "5!: Holds up to 3 people", "10!: Holds up to 3 people", "25!: Holds up to 3 people", "50!: Holds up to 3 people"]);
    expect(fit("team")).toEqual(TEAM_SIZES.map((n) => `${n}: ${seatMath(n)}`));
    expect(fit("team")[3]).toBe("10: 10 seats × $10 = $100 per month");
    expect(fit("enterprise")).toEqual([]);
    expect(card(html, "enterprise")).toContain('<p class="site-plan-fit"></p>'); // the row is kept, so the buttons line up
  });

  it("with nothing on sale there is no picker and no line, and the terms keep their own example", () => {
    const none = pricingSection({ pricing: { ...PRICING, team: { ...PRICING.team, price: null } } });
    expect(none).not.toContain("site-seats");
    expect(none).not.toContain("site-fit ");
  });

  it("every plan is on one ground, told apart by its button: no tint, no colored edge, no bar", () => {
    const own = rules.split("\n").filter((l) => /\.site-plan[\s.{+-]/.test(l) && !l.includes(".site-plan-cta"));
    expect(own.length).toBeGreaterThan(10);
    expect(own.join("\n")).not.toMatch(/accent|background|box-shadow|::before|::after/);
    expect(html).not.toContain("--w:");
    // the rows are shared by the three plans, so a limit reads across them
    expect(html.match(/--rows:15;--lim:10"/g)).toHaveLength(3);
    expect(rules).toMatch(/\.site-plan \{ display:grid; grid-template-rows:subgrid; grid-row:span var\(--rows\);/);
    expect(rules).toContain(".site-plan-limits { display:grid; grid-template-rows:subgrid; grid-row:span var(--lim); }");
  });
});

describe("pricing — self-hosting is one quiet line under the plans, never a plan", () => {
  const page = pricingView(false);
  const note = /<p class="site-plan-note" data-selfhost-note>([\s\S]*?)<\/p>/;

  it("says it is free under AGPL-3.0, on your own Cloudflare account, and yours to operate, and links the guide", () => {
    const line = note.exec(page)![1];
    expect(line.replace(/<[^>]+>/g, "")).toBe(`${SELF_HOST_NOTE} Read the self-hosting guide.`);
    expect(SELF_HOST_NOTE).toBe("Or run Trov yourself. Self-hosting is free under AGPL-3.0: it runs on your own Cloudflare account with no plan limits, and you operate it.");
    expect(line).toMatch(/<a href="\/docs\/self-hosting"[^>]*>self-hosting guide<\/a>/);
    expect(line).not.toMatch(/\$|support/i);
    // the last line under the plans
    expect(page.indexOf("Enterprise limits are where an organization starts")).toBeLessThan(page.indexOf("data-selfhost-note"));
    expect(page.indexOf(EVERY_PLAN_TITLE)).toBeLessThan(page.indexOf("data-selfhost-note"));
    expect(page.indexOf("data-selfhost-note")).toBeLessThan(page.indexOf('id="site-questions"'));
    expect(pricingSection()).toMatch(note);
  });

  it("adds no card, badge or button: three plans, as before", () => {
    expect(page.match(/<article class="site-st site-plan\b/g)).toHaveLength(3);
    expect(note.exec(page)![1]).not.toMatch(/<button|site-btn|site-plan-badge/);
    expect(page).not.toMatch(/>Self-host(ed|ing)?<\/h\d>/);
  });

  it("is in pricing.md too, with the guide's absolute address", () => {
    expect(pricingMarkdown()).toContain(`${SELF_HOST_NOTE} Read the [self-hosting guide](https://trov.dev/docs/self-hosting).`);
  });

  it("the landing turns it off: its Run it yourself block, just above the plans, has said it", () => {
    expect(pricingSection({ selfHost: false })).not.toContain("data-selfhost-note");
    const landing = landingView({ dark: false, signInOpen: false, seen: new Set() });
    expect(landing).not.toContain("data-selfhost-note");
    expect(landing).toContain('<section id="site-selfhost"');
  });

  it("/pricing's nav carries Self-host, and the footer Self-hosting, both to the docs page", () => {
    expect(page).toContain('<a href="/docs/self-hosting" class="site-navlink site-hide-sm" style="text-decoration:none">Self-host</a>');
    expect(siteFooter()).toContain('<a href="/source">Source (AGPL-3.0)</a> · <a href="/docs/self-hosting">Self-hosting</a> · <a href="/third-party-notices.txt">Licenses</a>');
  });
});

describe("pricing — where it lives", () => {
  const landing = landingView({ dark: false, signInOpen: false, seen: new Set() });

  it("is the landing's last section, reached from its nav, with scroll-reveal hooks", () => {
    expect(landing).toContain('<button data-act="siteJump" data-arg="pricing" class="site-navlink">Pricing</button>');
    expect(landing).toContain('<section id="site-pricing"');
    expect(landing.indexOf('id="site-selfhost"')).toBeGreaterThan(-1);
    expect(landing.indexOf('id="site-selfhost"')).toBeLessThan(landing.indexOf('id="site-pricing"'));
    expect(landing.indexOf('id="site-pricing"')).toBeLessThan(landing.indexOf("<footer"));
    expect(landing).toContain(`<h2 class="site-price-title">${PRICING_TITLE}</h2>`);
    expect(landing).toContain('data-rv="pricing-plans"');
    // already played: rendered settled, so a rerender never replays it
    expect(landingView({ dark: false, signInOpen: false, seen: new Set(["pricing-head"]) })).toMatch(/data-rv="pricing-head" class="site-rv site-price-top is-done"/);
  });

  it("the footer links the standalone page as a path, beside Terms and Privacy", () => {
    expect(siteFooter()).toContain('<a href="/pricing">Pricing</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a>');
  });

  it("/pricing is the same render under an h1, with the way home and the shared footer", () => {
    const page = pricingView(false);
    expect(page).toContain(`<h1 class="site-price-title">${PRICING_TITLE}</h1>`);
    expect(page.match(/<h1/g)).toHaveLength(1);
    expect(page).toContain(">Free</h2>");
    expect(page).toContain(">Pro</h2>");
    expect(page).not.toContain(">Personal</h2>");
    expect(page).toContain("<h3>What counts as a seat?</h3>");
    expect(page).toContain("<h3>How does Pro pricing work?</h3>");
    expect(page).toContain('<a href="/" aria-label="Trov home"');
    expect(page).toContain(">Open Trov</a>");
    expect(page).toContain("data-site-theme");
    expect(page).toContain(siteFooter());
    expect(pricingView(true)).not.toBe(page);
    // rendered settled: nothing waits for a scroll observer the page does not run
    expect(page).not.toContain("data-rv");
    expect(page.match(/class="site-rv is-done/g)!).toHaveLength(3); // the head, the plans, the questions
    // same cards as the landing's section
    expect(card(page, "team").replace(/h2/g, "h3")).toBe(card(pricingSection(), "team"));
    expect(card(page, "free").replace(/h2/g, "h3")).toBe(card(pricingSection(), "free"));
  });

  it("signed in (what ships): Free offers the way back into the app, Pro still sells, Enterprise is a conversation", () => {
    const html = landingView({ dark: false, signInOpen: false, signedIn: true, seen: new Set() });
    const section = html.slice(html.indexOf('id="site-pricing"'));
    expect(card(section, "free")).toContain('<button type="button" data-act="siteBack" class="site-btn site-btn-outline site-plan-cta"');
    expect(card(section, "free")).toContain(">Open Trov</button>");
    expect(card(section, "team")).toContain('href="/billing/start?plan=team"');
    expect(card(section, "team")).not.toContain("Open Trov");
    expect(card(section, "enterprise")).toContain("Talk to us");
    expect(section).not.toContain("Start for free");
    expect(section).not.toContain("waitlist");
    expect(section).not.toContain("Get early access");
  });

  it("signed in with no paid price: every self-serve plan offers the way back into the app, not a waitlist", () => {
    const html = pricingSection({ signedIn: true, pricing: unpriced() });
    for (const id of ["free", "team"] as const) {
      expect(card(html, id)).toContain('<button type="button" data-act="siteBack" class="site-btn site-btn-outline site-plan-cta"');
      expect(card(html, id)).toContain(">Open Trov</button>");
    }
    expect(html).not.toContain("waitlist");
    expect(html).not.toContain("Get early access");
    expect(card(html, "enterprise")).toContain("Talk to us");
  });

  it("signed in with prices: the purchase links still work, and only Free's button is the way back", () => {
    const html = pricingSection({ signedIn: true, pricing: priced() });
    expect(card(html, "team")).toContain('href="/billing/start?plan=team"');
    expect(card(html, "team")).not.toContain("Open Trov");
    expect(html.match(/Open Trov/g)).toHaveLength(1);
    expect(card(html, "free")).toContain(">Open Trov</button>");
  });
});
