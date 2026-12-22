// ── Pricing: the plans on offer, as the public site shows them ───────────────
// ONE render (`pricingSection`) in two places: the last section of the landing page
// (web/src/landing.ts, nav link "Pricing") and the standalone `/pricing` page
// (`pricingView` — a page of shared/site-pages.ts, prerendered at build and booted by
// web/src/pricing-page.ts; a static page like /terms, readable signed out and linked from
// the footer).
//
// PURE, and it restates nothing: names, descriptions and every limit come from
// shared/plans.ts, every price from shared/pricing.ts — change a number there and this
// page follows. Only the plans on offer are shown (a legacy plan — Personal — is not).
// Free says "Free" and its button opens Trov, where a signed-in person creates one; Pro
// is priced per seat. A plan with no announced price says so and offers a waitlist
// e-mail; it never shows a number, and never a purchase link. A purchase is a plain link
// to `purchaseHref` (the billing route owns sign-in and payment); this page calls no API.
//
// The Monthly / Yearly switch is two native radios and CSS (`:has(:checked)` in
// trov.css shows the `.is-month` or `.is-year` price and link), so it works with no
// script; web/src/pricing-dom.ts only remembers the choice across a rerender. The Team
// size picker (`TEAM_SIZES`) is the same thing: a radio a size, and each plan's line for
// that size (`.site-fit.is-n5`) shown by CSS. What every plan has is a native `<details>`.
//
// Every sentence below describes what Trov does today (docs/architecture/plans.md,
// organizations.md). No refunds, trials, discounts or compliance claims: none exist.

import { LISTED_LIMIT_KEYS, LIMITS, PLAN_IDS, PLANS, formatLimit, limitNoun, limitPhrase, type LimitKey, type PlanDef, type PlanId } from "@shared/plans";
import { CHECKOUT_TAX, PRICING, RENEWAL_TERMS, canPurchase, canPurchasePlan, formatPrice, hasYearly, isFreePrice, purchaseHref, seatMath, type PlanPricing } from "@shared/pricing";
import { REFUNDS_PATH, TERMS_PATH } from "@shared/legal-core";
import { esc, attr } from "./ui";
import { band, SELF_HOSTING_PATH, SITE_CONTACT, TROV_REPO, offersSelfHosting, selfHostNavLink, siteFooter, siteMark, skipLink } from "./site-chrome";
import { SITE_ORIGIN } from "@shared/site-pages";

export interface PricingProps {
  /** Opened from inside the app: a plan with no price offers the way back, not a waitlist. */
  signedIn?: boolean;
  /** The heading level of the title: 2 on the landing (a section of it), 1 on /pricing. */
  level?: 1 | 2;
  /** The landing's scroll-reveal hook (`data-rv` + classes). Default: rendered settled. */
  rv?: (key: string, extra?: string) => string;
  /** The plans and prices to show. Defaults: THE definitions; a test passes its own. */
  plans?: Record<PlanId, PlanDef>;
  pricing?: Record<PlanId, PlanPricing>;
  /** Questions asked before the pricing ones: the landing's about the product (site-questions.ts). The
   *  landing's whole list is also its FAQPage structured data (site-prerender.ts), so it shows them all. */
  lead?: readonly PricingQuestion[];
  /** The line under the plans that says self-hosting is free (`selfHostNote`). Default: shown. The landing
   *  turns it off: its "Run it yourself" block, just above the plans, has already said it. */
  selfHost?: boolean;
  /** `false`: without the Questions, which the page puts in a band of their own (`questionsSection`). */
  faq?: boolean;
}

const settled = (_key: string, extra = "") => `class="site-rv is-done${extra ? ` ${extra}` : ""}"`;
const at = (ms: number) => `--d:${ms}ms;`;

/** A mailto to Trov with the subject filled in. */
export function mailHref(subject: string): string {
  return `mailto:${SITE_CONTACT}?subject=${encodeURIComponent(subject)}`;
}
export const waitlistHref = (plan: PlanDef) => mailHref(`Trov ${plan.name} plan: waitlist`);
export const talkHref = (plan: PlanDef) => mailHref(`Trov ${plan.name} plan`);
export const earlyAccessHref = () => mailHref("Early access to Trov");
/** Where a Free card points: Trov itself — sign in, then create the organization from the picker. */
export const FREE_START_HREF = "/";

/** The plan whose button is the page's one accent action: the purchasable plan that carries
 *  a badge, else the largest purchasable one. null while no price is announced. */
function accentPlan(pricing: Record<PlanId, PlanPricing>, ids: readonly PlanId[]): PlanId | null {
  const buyable = ids.filter((id) => canPurchase(pricing[id]));
  return buyable.find((id) => pricing[id].badge) ?? buyable[buyable.length - 1] ?? null;
}

const CHECK = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true" style="flex:none;margin-top:3px"><path d="M20 6 9 17l-5-5"></path></svg>`;

// ── the cards ────────────────────────────────────────────────────────────────
function priceSlot(price: PlanPricing): string {
  const amount = (n: number, per: string, cls = "") =>
    `<p class="site-plan-price${cls}"><span class="site-plan-amt">${n === 0 ? "Free" : esc(formatPrice(n))}</span>${n === 0 ? "" : ` <span class="site-plan-per">${esc(per)}</span>`}</p>`;
  if (price.price === null) return `<p class="site-plan-price site-plan-tba${price.selfServe ? " is-soon" : ""}">${price.selfServe ? "Pricing to be announced" : "Custom pricing"}</p>`;
  if (!hasYearly(price)) return amount(price.price, price.per);
  return amount(price.price, price.per, " is-month") + amount(price.yearly as number, price.yearlyPer, " is-year");
}

function planCta(def: PlanDef, price: PlanPricing, accent: boolean, signedIn: boolean): string {
  const BTN = "border-radius:9px;justify-content:center";
  const outline = `class="site-btn site-btn-outline site-plan-cta" style="${BTN}"`;
  if (!price.selfServe) return `<a href="${attr(talkHref(def))}" ${outline}>Talk to us<span class="site-vh"> about the ${esc(def.name)} plan</span></a>`;
  const id = def.id;
  // Free is never bought: its button opens Trov, where a signed-in person creates one (one they own at a time).
  if (isFreePrice(price)) {
    return signedIn
      ? `<button type="button" data-act="siteBack" ${outline}>Open Trov</button>`
      : `<a href="${FREE_START_HREF}" ${outline}>Start for free<span class="site-vh"> on the ${esc(def.name)} plan</span></a>`;
  }
  if (!canPurchasePlan(id, price)) {
    return signedIn
      ? `<button type="button" data-act="siteBack" ${outline}>Open Trov</button>`
      : `<a href="${attr(waitlistHref(def))}" ${outline}>Join the waitlist<span class="site-vh"> for the ${esc(def.name)} plan</span></a>`;
  }
  const link = (interval: "month" | "year", cls = "") =>
    `<a href="${attr(purchaseHref(id, interval))}" class="site-btn ${accent ? "site-btn-accent" : "site-btn-outline"} site-plan-cta${cls}" style="${BTN}" aria-describedby="${termsId(def)}">Choose ${esc(def.name)}${cls ? `<span class="site-vh">, billed ${interval === "year" ? "yearly" : "monthly"}</span>` : ""}</a>`;
  return hasYearly(price) ? link("month", " is-month") + link("year", " is-year") : link("month");
}

/** A plan sold per seat shows its seat cap as the most it can buy: "Up to 50". */
const perSeat = (def: PlanDef, price: PlanPricing): boolean => canPurchasePlan(def.id, price);
const limitValue = (def: PlanDef, price: PlanPricing, k: LimitKey, value: string): string =>
  k === "seats" && perSeat(def, price) && def.entitlements.seats !== null ? `Up to ${value}` : value;

/** A limit's row on a card: what is counted on the left ("AI summaries per month"), the amount on the right. The name
 *  is the limit's own (`LimitDef.label`), so a row reads the same on every plan; an unlimited allowance has no period. */
function limitRow(k: LimitKey, def: PlanDef, price: PlanPricing): string {
  const d = LIMITS[k], v = def.entitlements[k];
  const name = `${d.label}${d.per === "person" ? " per person" : d.per === "project" ? " per project" : ""}${d.period && v !== null ? ` per ${d.period}` : ""}`;
  return `<li><span>${esc(name)}</span><b>${esc(limitValue(def, price, k, formatLimit(k, v)))}</b></li>`;
}

/** What a buyer is told before anything is paid, in one line under the plans that names the plan it is about: tax,
 *  automatic renewal and how to stop it, and the Terms and the refund policy one click away (the per-seat math is the
 *  Team size picker's line on the card; without a picker the line gives an example itself). "Choose Pro" is described
 *  by it (`aria-describedby`). The words are shared/pricing.ts's own, the same everywhere Pro is bought. A plan that is
 *  not bought here says nothing. */
export const EXAMPLE_SEATS = 3;
const termsId = (def: PlanDef): string => `site-terms-${def.id}`;
function termsText(def: PlanDef, price: PlanPricing, example: boolean): string {
  const math = example ? seatMath(EXAMPLE_SEATS, price) : null; // the Team size picker says it instead
  const tax = math ? `for example, ${math}. ${CHECKOUT_TAX}` : CHECKOUT_TAX.charAt(0).toLowerCase() + CHECKOUT_TAX.slice(1);
  return `${esc(def.name)}: ${esc(tax)} ${esc(RENEWAL_TERMS)} <a href="${TERMS_PATH}">Terms</a> · <a href="${REFUNDS_PATH}">Refund policy</a>`;
}
export function planTerms(def: PlanDef, price: PlanPricing, example = true): string {
  return canPurchasePlan(def.id, price) ? `<p id="${termsId(def)}" class="site-plan-terms" data-plan-terms>${termsText(def, price, example)}</p>` : "";
}
/** The same line right under the button, for a screen where the plans stack and the one under them is far away (trov.css
 *  shows one or the other, never both). */
const buyTerms = (def: PlanDef, price: PlanPricing, example: boolean): string =>
  canPurchasePlan(def.id, price) ? `<p class="site-plan-buyterms">${termsText(def, price, example)}</p>` : "";

/** The team sizes the picker offers. trov.css has a rule a size (`.site-fit.is-n5`); a test holds the two together.
 *  The one checked first is `EXAMPLE_SEATS`, the same example the terms give everywhere else Pro is bought. */
export const TEAM_SIZES = [1, 3, 5, 10, 25, 50] as const;
/** The sizes on offer here: none above the most seats the plan on sale can hold. Empty while nothing is on sale. */
function teamSizes(defs: PlanDef[], pricing: Record<PlanId, PlanPricing>): number[] {
  const paid = defs.find((def) => canPurchasePlan(def.id, pricing[def.id]));
  if (!paid) return [];
  const cap = paid.entitlements.seats;
  return TEAM_SIZES.filter((n) => cap === null || n <= cap);
}
function teamSizePicker(sizes: readonly number[]): string {
  return `<div class="site-teamsize">
        <span id="site-seats-l" class="site-teamsize-l">Team size</span>
        <div class="site-interval" role="radiogroup" aria-labelledby="site-seats-l" style="border-radius:9px">${sizes.map((n) =>
          `<label style="border-radius:7px"><input type="radio" name="site-seats" value="${n}"${n === EXAMPLE_SEATS ? " checked" : ""}>${n}</label>`).join("")}</div>
      </div>`;
}
/** What a plan means for a team of each size, one line a size (CSS shows the picked one): whether Free has the
 *  room, what the plan on sale costs (`seatMath`, the words every purchase uses). A plan priced by conversation
 *  says nothing. */
function fitLines(def: PlanDef, price: PlanPricing, sizes: readonly number[]): string {
  const cap = def.entitlements.seats;
  return sizes.map((n) => {
    const people = `${n} ${n === 1 ? "person" : "people"}`;
    const over = cap !== null && n > cap;
    const text = canPurchasePlan(def.id, price) ? seatMath(n, price)
      : isFreePrice(price) ? (over ? `Holds up to ${cap} people` : `Room for ${people}`)
      : null;
    return text ? `<span class="site-fit is-n${n}${over ? " is-over" : ""}">${esc(text)}</span>` : "";
  }).join("");
}

/** One plan: a column of the frame (trov.css `.site-plan`), on the same ground as the others: the plan on sale is told
 *  apart by the one solid button. Its blocks and its limits sit on rows the three columns share (`--rows`, `--lim`:
 *  subgrid), so a limit reads across the plans. */
const PLAN_BLOCKS = 5; // head, who it is for, price, the team-size line, the button
function planCard(def: PlanDef, price: PlanPricing, i: number, accent: boolean, signedIn: boolean, h: number, sizes: readonly number[]): string {
  const n = LISTED_LIMIT_KEYS.length;
  return `<article class="site-st site-plan" style="${at(i * 110)}--rows:${PLAN_BLOCKS + n};--lim:${n}" aria-labelledby="site-plan-${def.id}">
      <div class="site-plan-head">
        <h${h} id="site-plan-${def.id}" class="site-plan-name">${esc(def.name)}</h${h}>
        ${price.badge ? `<span class="site-plan-badge">${esc(price.badge)}</span>` : ""}
      </div>
      <p class="site-plan-for">${esc(def.description)}</p>
      <div class="site-plan-pricebox">${priceSlot(price)}</div>
      <p class="site-plan-fit">${fitLines(def, price, sizes)}</p>
      <div class="site-plan-ctabox">${planCta(def, price, accent, signedIn)}${buyTerms(def, price, !sizes.length)}</div>
      <ul class="site-plan-limits" aria-label="${attr(def.name)} limits">${LISTED_LIMIT_KEYS.map((k) => limitRow(k, def, price)).join("")}</ul>
    </article>`;
}

/** Shown only while NO plan can be bought: the page's one accent action. */
function notAnnounced(signedIn: boolean): string {
  const text = signedIn
    ? `To move your organization to another plan, write to <a href="${attr(mailHref("Changing our Trov plan"))}">${SITE_CONTACT}</a>.`
    : "Until they are, start with a Free organization, or write to us and say which plan fits.";
  return `<div class="site-price-note" style="border-radius:12px">
      <p><b>Prices are not announced yet.</b> ${text}</p>
      ${signedIn ? "" : `<a href="${attr(earlyAccessHref())}" class="site-btn site-btn-accent" style="border-radius:9px">Get early access</a>`}
    </div>`;
}

function intervalSwitch(): string {
  const opt = (value: "month" | "year", label: string) =>
    `<label style="border-radius:7px"><input type="radio" name="site-interval" value="${value}"${value === "month" ? " checked" : ""}>${label}</label>`;
  return `<div class="site-interval" role="radiogroup" aria-label="Billing interval" style="border-radius:9px">${opt("month", "Monthly")}${opt("year", "Yearly")}</div>`;
}

/** Which plans' limits are a starting point: said under what every plan includes. */
function sizedNote(defs: PlanDef[], pricing: Record<PlanId, PlanPricing>): string {
  const sized = defs.filter((def) => !pricing[def.id].selfServe).map((def) => def.name);
  return sized.length ? `<p>${esc(sized.join(" and "))} limits are where an organization starts: each one can be set for the organization.</p>` : "";
}

/** Last under the plans, one quiet line and never a fourth card: running Trov yourself is not a plan. What it says
 *  is SELF_HOSTING.md's (free under AGPL-3.0, your own Cloudflare account, no plan limits, yours to operate). */
export const SELF_HOST_NOTE = "Or run Trov yourself. Self-hosting is free under AGPL-3.0: it runs on your own Cloudflare account with no plan limits, and you operate it.";
function selfHostNote(): string {
  return offersSelfHosting() ? `<p class="site-plan-note" data-selfhost-note>${SELF_HOST_NOTE} Read the <a href="${SELF_HOSTING_PATH}">self-hosting guide</a>.</p>` : "";
}

/** What no plan withholds — a plan is a table of limits, never a feature switch. */
export const EVERY_PLAN: readonly string[] = [
  "An MCP server and a Claude Code plugin for your agents",
  "Docs and decisions, with a person approving what becomes official",
  "Tickets, sprints and the roadmap",
  "The feed, handoffs, the prompt library and artifacts",
  "The repo dashboard: deploys, CI, drift and usage",
  "Optional email digests, daily or weekly",
  "Integration keys that are write-only and stored encrypted",
  "Sign-in with GitHub or Google",
];

/** The list, behind a plain native disclosure so the plans keep one screen (`data-keep`: open or shut is the
 *  visitor's, so a repaint leaves it alone). */
export const EVERY_PLAN_TITLE = "What every plan includes";
function everyPlan(note: string): string {
  return `<details class="site-every" data-keep><summary>${EVERY_PLAN_TITLE}</summary><div class="site-every-in">
        <ul class="site-price-all">${EVERY_PLAN.map((t) => `<li>${CHECK}<span>${esc(t)}</span></li>`).join("")}</ul>
        ${note}
      </div></details>`;
}

// ── questions ────────────────────────────────────────────────────────────────
export interface PricingQuestion { q: string; /** Authored HTML (this file's own text). */ a: string; /** Asked on the landing too, which shows the few that decide whether to try Trov. */ landing?: true }

export function pricingQuestions(all: PlanDef[], pricing: Record<PlanId, PlanPricing>): PricingQuestion[] {
  const defs = all.filter((def) => def.offered); // a legacy plan is never asked about
  const byTalk = defs.find((def) => !pricing[def.id].selfServe);
  const free = defs.find((def) => isFreePrice(pricing[def.id]));
  const paid = defs.find((def) => canPurchasePlan(def.id, pricing[def.id]));
  const limitNames = LISTED_LIMIT_KEYS.map(limitNoun);
  const list = `${limitNames.slice(0, -1).join(", ")} and ${limitNames[limitNames.length - 1]}`;
  const seatCap = paid?.entitlements.seats ?? null;
  const qs: PricingQuestion[] = [
    { q: "What counts as a seat?", a: "A member of the organization, or an invitation that has not been answered yet. A pending invitation holds its seat, so an organization can never accept more people than it has seats." },
  ];
  if (paid && free) qs.push({ q: `What does ${esc(paid.name)} add?`, a: proAdds(paid, free), landing: true });
  if (paid) {
    const p = pricing[paid.id];
    qs.push({ q: `How does ${esc(paid.name)} pricing work?`, a: `${esc(paid.name)} is bought per seat, at ${esc(formatPrice(p.price as number))} ${esc(p.per)}. There is no minimum, so a person on their own can buy a single seat. You choose how many at checkout, and add more from Org settings › General when you invite more people${seatCap === null ? "" : `, up to ${seatCap}`}. The seats you pay for are the seats the organization has. Prices do not include tax, which Stripe calculates at checkout where it applies. ${esc(paid.name)} renews monthly until you cancel, and an owner can cancel any time from Billing: it stays until the end of the period already paid, with no refunds for partial periods (<a href="${REFUNDS_PATH}">refund policy</a>).` });
  }
  qs.push(
    { q: "What happens if we go over a limit?", a: "Nothing is deleted and nobody is removed. Everyone can still read everything. Adding more of that one thing is refused until the organization is back under the limit, and the rest of Trov carries on." },
    paid
      ? { q: "Can we change plans?", a: `Yes.${free ? ` Anyone signed in can create a ${esc(free.name)} organization (one they own at a time), and its owner upgrades it to ${esc(paid.name)} from Org settings › General.` : ""} An owner manages seats, the card and invoices there too. If ${esc(paid.name)} is cancelled, the organization moves to ${free ? esc(free.name) : "a smaller plan"} when the paid period ends, and the answer above applies.` }
      : { q: "Can we change plans?", a: `Yes. Until paid plans are available, a plan is changed by us: write to <a href="${attr(mailHref("Changing our Trov plan"))}">${SITE_CONTACT}</a>. If the new plan is smaller than what the organization uses, the answer above applies.` },
    { landing: true, q: "Is our data separate from other organizations?", a: "Yes. Everything in Trov belongs to one organization, and in Trov only its members and the agents they connect can read its content. The people who run Trov see an organization's name, members and usage, not its content, and step in only for support, security or legal reasons; the services Trov runs on process it for us (<a href=\"/privacy\">Privacy Policy</a>)." },
    { landing: true, q: "Can we read the source, or run Trov ourselves?", a: `Yes. Trov's source is <a href="${TROV_REPO}" target="_blank" rel="noopener">published on GitHub</a> under AGPL-3.0, and it runs on Cloudflare: one Worker, with D1 for the data and R2 for files, so you can deploy your own copy to your own Cloudflare account. The <a href="${SELF_HOSTING_PATH}">self-hosting guide</a> has the steps. A copy you run is yours to operate: backups, the encryption key, upgrades and the admin list are yours to manage. The plans on this page are for the hosted service; on your own copy there are no plan limits and nothing to buy.` },
  );
  if (byTalk) qs.push({ q: `How does ${byTalk.name} work?`, a: `<a href="${attr(talkHref(byTalk))}">Talk to us about ${esc(byTalk.name)}</a>. Its ${list} are each set for your organization, and can be changed later.` });
  return qs;
}

/** What the paid plan adds over Free, from the two plans' own tables: room, never a feature — while no
 *  plan includes a feature another lacks (`FEATURE_KEYS` is empty), which is what makes "all of Trov" true. */
function proAdds(paid: PlanDef, free: PlanDef): string {
  const same = paid.features.length === free.features.length && paid.features.every((f) => free.features.includes(f));
  const rows = LISTED_LIMIT_KEYS.filter((k) => paid.entitlements[k] !== free.entitlements[k]).map((k) => {
    const [value, what] = limitPhrase(k, paid.entitlements[k]);
    const was = formatLimit(k, free.entitlements[k]);
    return `${esc(LIMITS[k].unit === "bytes" ? `${value} of ${what}` : `${value} ${what}`)} (${esc(free.name)}: ${esc(was)})`;
  });
  const list = rows.length < 2 ? rows.join("") : `${rows.slice(0, -1).join(", ")} and ${rows[rows.length - 1]}`;
  return `${same ? `${esc(paid.name)} is all of Trov, as ${esc(free.name)} is: no plan turns a feature on or off. What it adds is room: ` : `${esc(paid.name)} raises the limits: `}${list}.`;
}

function accordion(list: readonly PricingQuestion[], h: number): string {
  // Two columns: the heading and a way to ask something else on the left, the accordion on the right.
  // (A single full-width column left every question hugging the left edge of a wide page.)
  return `<div class="site-faq-wrap">
    <div class="site-faq-side">
      <h${h} class="site-price-h">Questions</h${h}>
      <p>Something this doesn't answer? <a href="${attr(mailHref("A question about Trov pricing"))}">Ask us</a>.</p>
    </div>
    <div class="site-faq" data-keep>${list.map((x, i) =>
      // An accordion: each question is a native `<details>` (it works with no script); site-faq.ts takes
      // the click over to animate the answer's box open and shut and to keep one open at a time. The
      // first starts open. `data-keep`: which one is open is the visitor's, so a repaint leaves it alone.
      `<details${i === 0 ? ' open data-open="1"' : ' data-open="0"'}><summary><h${h + 1}>${esc(x.q)}</h${h + 1}><svg class="site-faq-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg></summary><div class="site-faq-a"><p>${x.a}</p></div></details>`).join("")}</div>
  </div>`;
}

// ── the section ──────────────────────────────────────────────────────────────
/** True while Free is on offer and the plan on sale is priced per seat (a test holds it to shared/pricing.ts). It
 *  names no amount: the cards do. */
export const PRICING_TITLE = "Free to start. Pay per seat when you outgrow it.";
/** The label strip over the section, as every band of the landing has one. */
export const PLANS_LABEL = "Plans and pricing";
export const PRICING_LEDE = "Every plan is all of Trov. They differ in how many people share the organization, and in how much it can connect and store.";

export function pricingSection(p: PricingProps = {}): string {
  const plans = p.plans ?? PLANS;
  const pricing = p.pricing ?? PRICING;
  const rv = p.rv ?? settled;
  const signedIn = p.signedIn ?? false;
  const level = p.level ?? 2;
  const ids = PLAN_IDS.filter((id) => plans[id].offered);
  const defs = ids.map((id) => plans[id]);
  const accent = accentPlan(pricing, ids);
  const yearly = ids.some((id) => hasYearly(pricing[id]));
  const sizes = teamSizes(defs, pricing);

  return `<section id="site-pricing" class="site-pricing" aria-label="Pricing">
    <div ${rv("pricing-head", "site-price-top")}>
      <div class="site-price-intro">
        <h${level} class="site-price-title">${PRICING_TITLE}</h${level}>
        <p class="site-price-lede">${PRICING_LEDE}</p>
      </div>
      ${yearly ? intervalSwitch() : ""}
      ${sizes.length ? teamSizePicker(sizes) : ""}
    </div>
    <div ${rv("pricing-plans", "rv-static site-plans")}>
      ${defs.map((def, i) => planCard(def, pricing[def.id], i, def.id === accent, signedIn, level + 1, sizes)).join("")}
    </div>
    ${accent === null ? `<div ${rv("pricing-note")}>${notAnnounced(signedIn)}</div>` : ""}
    <div class="site-plans-foot">
      ${defs.map((def) => planTerms(def, pricing[def.id], !sizes.length)).join("")}
      ${everyPlan(sizedNote(defs, pricing))}
      ${p.selfHost === false ? "" : selfHostNote()}
    </div>
    ${p.faq === false ? "" : `<div ${rv("pricing-faq", "site-price-block")}>${accordion([...(p.lead ?? []), ...pricingQuestions(defs, pricing)], level + 1)}</div>`}
  </section>`;
}

/** The Questions as the page's last band, on the page's own ground (the landing and /pricing, which both turn the
 *  section's own off with `faq: false`). */
export function questionsSection(p: Pick<PricingProps, "plans" | "pricing" | "rv"> & { list?: readonly PricingQuestion[] } = {}): string {
  const plans = p.plans ?? PLANS;
  const list = p.list ?? pricingQuestions(PLAN_IDS.filter((id) => plans[id].offered).map((id) => plans[id]), p.pricing ?? PRICING);
  return band(`<div ${(p.rv ?? settled)("pricing-faq")}>${accordion(list, 2)}</div>`, { id: "questions", cls: "site-band-faq" });
}

// ── the same page as Markdown (/pricing.md, and in /llms-full.txt) ───────────
// For a language model: the plans, limits, every-plan list and questions above, from the same tables and
// the same question list, in plain Markdown (a question's links become Markdown links). No buttons.

/** Authored answer HTML (this file's own: text, `<a href>`, `&amp;`-style entities) as Markdown. */
export function answerMarkdown(html: string): string {
  return html
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g, (_m, href: string, text: string) => `[${text}](${href.startsWith("/") ? `${SITE_ORIGIN}${href}` : href})`)
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

export function pricingMarkdown(p: Pick<PricingProps, "plans" | "pricing"> = {}): string {
  const plans = p.plans ?? PLANS;
  const pricing = p.pricing ?? PRICING;
  const defs = PLAN_IDS.filter((id) => plans[id].offered).map((id) => plans[id]);
  const priceLine = (def: PlanDef): string => {
    const price = pricing[def.id];
    if (price.price === null) return price.selfServe ? "Pricing to be announced." : `Custom pricing: [talk to us](${talkHref(def)}).`;
    if (price.price === 0) return `Free. Anyone signed in can create one (one they own at a time).`;
    const yearly = hasYearly(price) ? `, or ${formatPrice(price.yearly as number)} ${price.yearlyPer}` : "";
    const math = canPurchasePlan(def.id, price) ? seatMath(EXAMPLE_SEATS, price) : null;
    return `${formatPrice(price.price)} ${price.per}${yearly}.${math ? ` For example, ${math}. ${CHECKOUT_TAX} ${RENEWAL_TERMS} Terms: ${SITE_ORIGIN}${TERMS_PATH}. Refund policy: ${SITE_ORIGIN}${REFUNDS_PATH}.` : ""}`;
  };
  const plan = (def: PlanDef): string => [
    `## ${def.name}${pricing[def.id].badge ? ` (${pricing[def.id].badge})` : ""}`,
    `${def.description} ${priceLine(def)}`,
    LISTED_LIMIT_KEYS.map((k) => {
      const [value, what] = limitPhrase(k, def.entitlements[k]);
      return `- ${limitValue(def, pricing[def.id], k, value)} ${what}`;
    }).join("\n"),
  ].join("\n\n");
  const note = defs.filter((def) => !pricing[def.id].selfServe).map((def) => def.name);
  return [
    `# Pricing\n\n${PRICING_TITLE} ${PRICING_LEDE}`,
    ...defs.map(plan),
    ...(note.length ? [`${note.join(" and ")} limits are where an organization starts: each one can be set for the organization.`] : []),
    ...(offersSelfHosting() ? [`${SELF_HOST_NOTE} Read the [self-hosting guide](${SITE_ORIGIN}${SELF_HOSTING_PATH}).`] : []),
    `## ${EVERY_PLAN_TITLE}\n\n${EVERY_PLAN.map((t) => `- ${t}`).join("\n")}`,
    `## Questions\n\n${pricingQuestions(defs, pricing).map((x) => `### ${answerMarkdown(x.q)}\n\n${answerMarkdown(x.a)}`).join("\n\n")}`,
    `Something this doesn't answer? Write to ${SITE_CONTACT}.`,
  ].join("\n\n") + "\n";
}

// ── the standalone page (/pricing) ───────────────────────────────────────────
const SUN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="4.2"></circle><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"></path></svg>`;
const MOON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"></path></svg>`;

/** The whole /pricing page. `dark` picks the toggle's icon, like the landing's nav. The page
 *  cannot know a session without asking the server, so it is always the signed-out page; its
 *  nav's "Open Trov" goes to `/`, which is the app when signed in and the landing when not. */
export function pricingView(dark: boolean, p: Pick<PricingProps, "plans" | "pricing"> = {}): string {
  return `<div class="cnpy-site">
    ${skipLink()}
    <nav class="site-nav" aria-label="Site">
      <div class="site-navin">
        <a href="/" aria-label="Trov home" class="site-nav-home">
          ${siteMark(20)}
          <span>Trov</span>
        </a>
        <div class="site-nav-r">
          ${selfHostNavLink()}
          <button type="button" data-site-theme title="Toggle theme" aria-label="Toggle theme" class="site-iconbtn">${dark ? MOON : SUN}</button>
          <a href="/" class="cnpy-accentbtn site-nav-cta">Open Trov</a>
        </div>
      </div>
    </nav>
    <main id="site-main" tabindex="-1">
    <div class="site-band site-band-plans is-alt"><div class="site-band-in"><div class="site-band-k">${PLANS_LABEL}</div>${pricingSection({ ...p, level: 1, faq: false })}</div></div>
    ${questionsSection(p)}
    </main>
    ${siteFooter()}
  </div>`;
}
