// The organization's PLAN as its members see it (shared/plans.ts; GET /api/o/:slug/plan):
//   • Org settings › General — the Plan block: the plan, what it includes, the org's use of
//     each limit, and how to change it. Everyone reads it. An org that PAYS for its plan
//     (shared/billing.ts `OrgBillingView`) also shows how it pays — its seats, renews / past
//     due / cancelled, ends on a date — and gives its OWNER the ways to change that: Manage
//     billing, Change seats. A Free org (never paid, or its subscription ended)
//     offers its owner "Upgrade to Pro". Each one leaves for Stripe's own pages
//     (org-billing-actions.ts). A granted org on another plan shows nothing about payment.
//     A plan that is a GIFT (0048_plan_gifts) says so, with its end and what happens then —
//     prominently in its last days — and offers its owner the way to keep a plan by paying.
//   • Org settings › Members — the seats in the lead line, and what replaces the invite form
//     when no seat is free (or the plan is for one person): the sentence, and for the OWNER the
//     one thing that fixes it — "Add a seat" (a paid Pro org) or "Upgrade to Pro" (Free).
// Pure markup over the org pages' atoms (org-ui.ts). The server is the gate: this only says,
// before a refusal, what the server would say.

import {
  GIFT_SOON_DAYS, LISTED_LIMIT_KEYS, LIMITS, PLANS, UPGRADE_PLAN, capReached, formatLimit, formatUse, giftDaysLeft, isSoloPlan, limitNoun, planRefusal, planRefusalSentence,
  type LimitKey, type OrgPlanView, type PlanNext,
} from "@shared/plans";
import { billingDate, isPast, type PurchasablePlan } from "@shared/billing";
import { CANCEL_TERMS, CHECKOUT_TAX, PRICING, RENEWAL_TERMS, formatPrice, seatMath } from "@shared/pricing";
import { REFUNDS_PATH, TERMS_PATH } from "@shared/legal-core";
import type { OrgRole } from "@shared/orgs";
import { esc, surface } from "./ui";
import { hasSandboxes, isSelfHosted } from "./instance";
import { O_ERR, O_HEAD, O_HELP, O_LABEL, quietBtn, sliceNote, type OrgSlice } from "./org-ui";
import { kindMark } from "./marks";

/** The plan as the state `planRefusal` reads: its resolved limits stand in for plan + overrides. */
/** The limits a plan block lists: every listed one, but Sandboxes only where the instance runs them. */
export const shownLimitKeys = (): readonly LimitKey[] => (hasSandboxes() ? LISTED_LIMIT_KEYS : LISTED_LIMIT_KEYS.filter((k) => k !== "sandboxes"));

const stateOf = (v: OrgPlanView) => ({ plan: v.plan, overrides: v.entitlements, status: v.status, source: v.source });

/** Can this org invite someone now? `open`, or why not — in the server's own words, and (for its
 *  owner) the one thing that fixes it: `add_seat` on a paid Pro org, `upgrade` on a Free one. */
export type InviteGate = { kind: "open" } | { kind: "solo" | "full" | "ended"; sentence: string; next: PlanNext | null };
export function inviteGate(v: OrgPlanView | null, role: OrgRole): InviteGate {
  if (!v) return { kind: "open" }; // not read yet: the form is offered, and the server answers
  const refusal = planRefusal(stateOf(v), "seats", v.usage.seats);
  if (!refusal) return { kind: "open" };
  const sentence = planRefusalSentence(refusal, role);
  // Its button only where it can work: an owner's, with the org's billing view saying how it pays.
  const next = role === "owner" && refusal.next && v.billing
    && (refusal.next === "add_seat" ? v.billing.subscribed && v.billing.customer : v.billing.upgrade_to.length > 0) ? refusal.next : null;
  // "solo" — no invite section at all — only for a plan FOR one person; an org that bought one seat is "full".
  return { kind: v.status === "canceled" ? "ended" : (v.entitlements.seats ?? 2) <= 1 && isSoloPlan(v.plan) ? "solo" : "full", sentence, next };
}

/** The Members tab's button for an owner at the seat cap: "Add a seat" (the portal's seat count) or
 *  "Upgrade to Pro" (a checkout for this org). The Plan block's own acts (org-billing-actions.ts). */
export function seatCapAction(next: PlanNext | null, b: OrgBillingUi, available: boolean): string {
  if (!next) return "";
  const act = next === "add_seat" ? "orgBillingSeats" : "orgBillingUpgrade";
  const key = next === "add_seat" ? act : `${act}:${UPGRADE_PLAN}`;
  const busy = b.busy === key;
  const off = !available || b.busy !== null;
  const text = next === "add_seat" ? "Add a seat" : `Upgrade to ${PLANS[UPGRADE_PLAN].name}`;
  return quietBtn(busy ? "Opening Stripe…" : text, act, { arg: next === "add_seat" ? undefined : UPGRADE_PLAN, field: key, disabled: off, busy, extra: off ? "" : "color:var(--fg)" });
}

/** The Members lead's opening: "7 of 10 seats used" (markup), or "" when seats are unlimited or unread. */
export function seatsLead(v: OrgPlanView | null): string {
  if (!v || v.entitlements.seats === null) return "";
  return `<strong>${v.usage.seats}</strong> of <strong>${v.entitlements.seats}</strong> ${v.entitlements.seats === 1 ? "seat" : "seats"} used`;
}

/** The plan's state as a mark (marks.ts `kindMark`); nothing while it is active. */
const STATUS_CHIP: Record<OrgPlanView["status"], string> = {
  active: "",
  past_due: kindMark("Payment past due", "warn", 12, "Stripe could not take the last payment."),
  canceled: kindMark("Ended", "stopped", 12, "The paid plan ended."),
};

function limitRow(v: OrgPlanView, key: LimitKey): string {
  const d = LIMITS[key];
  const cap = v.entitlements[key];
  const over = v.over.includes(key);
  // A count nobody can do anything with is noise: an unlimited limit shows what is used, and "Unlimited".
  const use = cap === null ? `${formatLimit(key, v.usage[key])} used &middot; ${formatLimit(key, null)}` : esc(formatUse(key, v.usage[key], cap));
  // A monthly allowance that is used up (AI summaries) is not "over": the row says what happens instead.
  const spent = d.period && d.atCap && capReached(v.usage[key], cap) ? `<div data-limit-spent style="font-size:12px;line-height:1.45;color:var(--fg-70);margin-top:3px">${esc(d.atCap)}</div>` : "";
  return `<li class="cnpy-plan-row" data-limit="${key}"${over ? ' data-over="1"' : ""}>
    <div class="cnpy-plan-what">
      <div style="font-size:13px;font-weight:500;color:var(--fg)">${esc(d.label)}${d.per === "person" ? ` <span style="font-weight:400;color:var(--fg-40)">per person</span>` : ""}</div>
      <div style="font-size:12px;line-height:1.45;color:var(--fg-40);margin-top:1px">${esc(d.counts)}</div>${spent}
    </div>
    <div style="flex:none;text-align:right;font-size:13px;font-variant-numeric:tabular-nums;color:var(--fg-70)">${use}${over ? `<div style="font-size:12px;font-weight:500;color:var(--amber);margin-top:1px">Over the limit</div>` : ""}</div>
  </li>`;
}

// ── billing: how a paid org pays ─────────────────────────────────────────────

/** The seats a checkout for this organization starts at: its members and pending invitations, at least one
 *  (billing.md › Seats). The buyer can change the number on Stripe's page. */
export const checkoutSeats = (v: OrgPlanView): number => Math.max(1, Number.isFinite(v.usage.seats) ? v.usage.seats : 1);

/** Before an upgrade: the price and THIS organization's per-seat math — "Pro is <price> per seat each month, …:
 *  4 seats × <price> = <total> per month for this organization now." Plain text. The amount is the pricing table's
 *  (shared/pricing.ts); Stripe's page shows the real total, with tax. */
export function upgradeLine(v: OrgPlanView): string {
  const p = PRICING[UPGRADE_PLAN];
  const math = seatMath(checkoutSeats(v), p);
  const price = p.price === null ? "" : ` is ${formatPrice(p.price)} per seat each month`;
  return `${PLANS[UPGRADE_PLAN].name}${price || " is paid per seat"}, one seat for each member or pending invitation${math ? `: ${math} for this organization now` : ""}. You can change the number at checkout.`;
}

const TERMS_STYLE = "margin:8px 0 0;font-size:12px;line-height:1.55;color:var(--fg-55)";
const termsLink = (href: string, text: string): string => `<a href="${href}" target="_blank" rel="noopener" class="cnpy-mutelink" style="color:var(--fg-70);text-decoration:underline;text-underline-offset:2px">${text}</a>`;
/** Beside a button that starts a payment (Upgrade to Pro, Pay for Pro): tax, automatic renewal and how to
 *  stop it, the Terms and the refund policy. Trusted markup; the words are shared/pricing.ts's. */
export function checkoutTerms(): string {
  return `<p data-plan-terms="checkout" style="${TERMS_STYLE}">${esc(CHECKOUT_TAX)} ${esc(RENEWAL_TERMS)} ${termsLink(TERMS_PATH, "Terms")} · ${termsLink(REFUNDS_PATH, "Refund policy")}</p>`;
}
/** Beside Cancel plan on a live subscription: what cancelling means for the money, and the policy. */
export function cancelTerms(): string {
  return `<p data-plan-terms="cancel" style="${TERMS_STYLE}">${esc(CANCEL_TERMS)} ${termsLink(REFUNDS_PATH, "Refund and cancellation policy")}</p>`;
}

/** The Plan block's billing actions, as Org settings holds them (`OrgUi.billing`). */
export interface OrgBillingUi {
  /** The action on its way to Stripe, as `<act>` or `<act>:<plan>` (its button says so; the others wait). */
  busy: string | null;
  error: string | null;
}
export const initialOrgBillingUi = (): OrgBillingUi => ({ busy: null, error: null });

interface BillingPart { state: "active" | "past_due" | "cancelling" | "ended" | "free" | "gift"; chip: string; line: string; actions: string; foot: string; /** Trusted markup under the buttons: the payment terms, or "". */ terms: string }

/** The org's plan is a gift from Trov with an end (never a paid org's: paying clears a gift). */
const giftOf = (v: OrgPlanView): string | null => (v.gift_until && v.source !== "billing" ? v.gift_until : null);

/**
 * A gifted plan's line in the Plan tile: until when it is free, and what happens then. In its last
 * `GIFT_SOON_DAYS` days it is the amber note the over-limit sentence uses; before that, plain text.
 */
export function giftNote(v: OrgPlanView, now: number = Date.now()): string {
  const until = giftOf(v);
  if (!until) return "";
  const left = giftDaysLeft(until, now);
  const date = billingDate(until);
  if (left === null || !date) return "";
  const text = left === 0
    ? `The gift from Trov has ended, and this organization is moving to Free. Nothing is deleted.`
    : `Free until ${date}, a gift from Trov. After that this organization moves to Free; nothing is deleted.`;
  const soon = left <= GIFT_SOON_DAYS;
  const lead = soon && left > 0 ? `<strong style="font-weight:600;color:var(--fg)">${left === 1 ? "1 day left." : `${left} days left.`}</strong> ` : "";
  return soon
    ? `<p data-plan-gift="soon" role="status" class="cnpy-plan-note" style="border-radius:9px;margin:10px 0 0">${lead}${esc(text)}</p>`
    : `<p data-plan-gift="on" style="margin:8px 0 0;font-size:12.5px;line-height:1.55;color:var(--fg-70)">${esc(text)}</p>`;
}

/** The chip beside the plan's name, the sentence under it, the owner's actions, the closing line. */
function billingPart(v: OrgPlanView, role: OrgRole, b: OrgBillingUi): BillingPart | null {
  const bill = v.billing;
  if (!bill) return null;
  const owner = role === "owner";
  if (bill.gifted) {
    // A gift: nothing is paid. Its owner may start paying before it ends, so there is no lapse — only
    // where that can work (Stripe set up, a plan on sale); otherwise the tile says only what `giftNote` does.
    if (!owner || !bill.available || bill.upgrade_to.length === 0) return null;
    const pro = PLANS[UPGRADE_PLAN].name;
    const same = v.plan === UPGRADE_PLAN;
    const off = b.busy !== null;
    const actions = bill.upgrade_to.map((to) => {
      const key = `orgBillingUpgrade:${to}`;
      const busy = b.busy === key;
      return quietBtn(busy ? "Opening Stripe…" : v.plan === to ? `Keep ${PLANS[to].name} by paying` : `Pay for ${PLANS[to].name}`, "orgBillingUpgrade", { arg: to, field: key, disabled: off, busy, extra: off ? "" : "color:var(--fg)" });
    }).join("");
    return {
      state: "gift", chip: "", actions, terms: checkoutTerms(),
      line: same
        ? `To keep ${pro} after that, start paying before the gift ends. ${pro} is paid per seat, and the paid plan takes over as soon as you pay: the seats you buy are the seats you have.`
        : `To stay on a paid plan after that, you can move to ${pro}, paid per seat; it takes over as soon as you pay, with ${pro}'s limits. To keep ${v.name}, contact Trov.`,
      foot: `${pro} is paid through Stripe; you choose the number of seats there. Trov never sees your card.`,
    };
  }
  const date = billingDate(v.period_end);
  const every = bill.interval === "year" ? "yearly " : bill.interval === "month" ? "monthly " : "";
  const cancelling = bill.subscribed && bill.cancel_at_period_end;
  const pro = PLANS[UPGRADE_PLAN].name;
  const seats = bill.seats === null ? "" : `${bill.seats} ${bill.seats === 1 ? "seat" : "seats"}, paid per seat. `;
  let line: string;
  const ended = date && isPast(v.period_end) ? ` on ${date}` : "";
  // Ended: the org moved to Free (a legacy org frozen as `canceled` says only that it ended).
  if (bill.ended) line = v.status === "canceled" ? `The subscription ended${ended}.`
    : `The ${pro} subscription ended${ended}, so this organization is on ${v.name} now. Nothing was removed; anything over a ${v.name} limit waits until it is back under.`;
  else if (!bill.subscribed) line = `${upgradeLine(v)} It raises every limit below.`;
  else if (cancelling) line = `Cancelled: the plan ends${date ? ` on ${date}` : " at the end of the paid period"}, and then this organization moves to Free. Until then everything works as before.${owner ? " To keep it, resume the subscription in Manage billing." : ""}`;
  else if (v.status === "past_due") line = `The last payment did not go through. Stripe is trying the card again, and nothing changes while it does; if it keeps failing, the organization moves to Free.${date ? ` The current period runs to ${date}.` : ""}${owner ? " Update the card in Manage billing." : ""}`;
  else line = `${seats}${date ? `Renews on ${date}. ` : ""}Billed ${every}through Stripe.`;
  if (bill.pinned) line += " Trov set this plan for your organization, so it does not follow the subscription's.";

  const off = !bill.available || b.busy !== null;
  const btn = (text: string, act: string, plan?: PurchasablePlan): string => {
    const key = plan ? `${act}:${plan}` : act;
    const busy = b.busy === key;
    return quietBtn(busy ? "Opening Stripe…" : text, act, { arg: plan, field: key, disabled: off, busy, extra: off ? "" : "color:var(--fg)" });
  };
  const manage = bill.customer ? btn("Manage billing", "orgBillingPortal") : "";
  const actions = !owner ? ""
    : !bill.subscribed ? bill.upgrade_to.map((to) => btn(`Upgrade to ${PLANS[to].name}`, "orgBillingUpgrade", to)).join("") + manage
    : (bill.seats !== null && !cancelling && !bill.pinned ? btn("Change seats", "orgBillingSeats") : "") + manage
      // Cancelling has its own way in: Stripe's cancel page, which returns here when it is done (the
      // plain portal's cancel leaves the person on Stripe's confirmation page).
      + (!cancelling && !bill.pinned ? btn("Cancel plan", "orgBillingCancel") : "");
  const foot = !owner ? (bill.subscribed || bill.ended ? "An owner of this organization manages its plan and billing." : `An owner of this organization can upgrade it to ${pro}.`)
    : !bill.available ? "Billing is not available right now, so these are off. Your plan is unchanged."
    : bill.subscribed ? "Card, invoices, seats and cancelling are on Stripe's pages. Trov never sees your card."
    : `${pro} is paid through Stripe; you choose the number of seats there. Trov never sees your card.`;
  // The terms go where a payment can start (an upgrade) or stop (Cancel plan): an owner's buttons only.
  const terms = !owner || !bill.available ? ""
    : !bill.subscribed ? (bill.upgrade_to.length ? checkoutTerms() : "")
    : !cancelling && !bill.pinned ? cancelTerms() : "";
  return {
    state: bill.subscribed ? (cancelling ? "cancelling" : v.status === "past_due" ? "past_due" : "active") : bill.ended ? "ended" : "free",
    chip: cancelling ? kindMark("Cancelled", "warn", 12, "It stays on its plan until the end of the period it is paid for.") : "", line, actions, foot, terms,
  };
}

/**
 * Org settings › General › Plan, as TWO tiles of General's bento (org-settings.ts `generalTab`).
 * The Plan tile: the plan's name and what it is for; for a paid org how it pays and (its owner) the
 * ways to change that; who changes the plan. The Limits tile: each limit with the org's use of it,
 * and what being over a limit means (nothing is removed — additions wait).
 */
export function planBlock(s: OrgSlice<OrgPlanView | null>, role: OrgRole, b: OrgBillingUi = initialOrgBillingUi()): string {
  const eyebrow = (title: string, id: string): string => `<h2 id="${id}" style="${O_HEAD};margin:0 0 12px">${title}</h2>`;
  if (!s.data) return `<section${surface("", { cls: "cnpy-tile cnpy-org-gen-limits" })} aria-labelledby="org-plan-t">${eyebrow("Plan", "org-plan-t")}${sliceNote(s, "the plan", false)}</section>`;
  const v = s.data;
  const overNames = v.over.map(limitNoun);
  const over = v.status === "canceled"
    ? `<div role="status" class="cnpy-plan-note" style="border-radius:9px">This plan has ended. Everything here stays as it is and keeps working, but nothing a limit covers can be added until the plan is renewed or upgraded.</div>`
    : overNames.length
      ? `<div role="status" class="cnpy-plan-note" style="border-radius:9px">This organization is over its plan's ${esc(overNames.join(" and "))}. Nothing was removed and everyone keeps their access; more can be added once it is back under the limit.</div>`
      : "";
  const limits = `<section${surface("", { cls: "cnpy-tile cnpy-org-gen-limits" })} aria-labelledby="org-limits-t">
      ${eyebrow("Limits", "org-limits-t")}
      ${over}
      <ul class="cnpy-plan-rows">${shownLimitKeys().map((k) => limitRow(v, k)).join("")}</ul>
    </section>`;
  // Someone's own instance sells nothing and has no one to "contact" about a plan (instance.ts): the limits only.
  if (isSelfHosted()) return limits;
  const pay = billingPart(v, role, b);
  const gift = giftNote(v);
  const foot = pay ? pay.foot : role === "owner" ? (gift ? `To keep or change your plan, contact Trov.` : `To change your plan, contact Trov.`) : `An owner of this organization can ask Trov to change the plan.`;
  return `<section${surface("", { cls: "cnpy-tile cnpy-org-gen-plan" })} aria-labelledby="org-plan-t" data-org-plan="${v.plan}"${pay ? ` data-org-billing="${pay.state}"` : ""}>
      ${eyebrow("Plan", "org-plan-t")}
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span style="font-size:15px;font-weight:600;letter-spacing:-0.005em">${esc(v.name)}</span>${STATUS_CHIP[v.status]}${pay?.chip ?? ""}</div>
      <div style="font-size:12.5px;line-height:1.5;color:var(--fg-55);margin-top:2px">${esc(v.description)}</div>
      ${gift}
      ${pay ? `<p data-plan-billing style="margin:8px 0 0;font-size:12.5px;line-height:1.55;color:var(--fg-70)">${esc(pay.line)}</p>` : ""}
      ${pay?.actions ? `<div class="cnpy-plan-actions">${pay.actions}</div>` : ""}
      ${pay?.actions ? pay.terms : ""}
      ${pay && b.error ? `<div role="alert" style="${O_ERR}">${esc(b.error)}</div>` : ""}
      <div class="cnpy-tile-foot" style="${O_HELP};margin-top:auto;padding-top:14px">${esc(foot)}</div>
    </section>
    ${limits}`;
}

/**
 * The same plan, in PARTS, for a page that lays it out its own way — personal Settings' Plan tile
 * (settings-plan.ts). Every word and every button is the Plan block's above (`billingPart`, `giftNote`,
 * the status chips, the closing line), so the two places can never say different things about one
 * organization; only the arrangement is the caller's. All of it is trusted markup except `line` and
 * `foot`, which are plain text.
 */
export interface PlanParts {
  /** How the org pays, as `data-org-billing` names it; null when nothing about payment is shown. */
  state: BillingPart["state"] | null;
  /** The chips beside the plan's name: its status, and "Cancelled". */
  chips: string;
  /** The gift's line ("Free until …"), or "". */
  gift: string;
  /** The sentence about payment, or null. */
  line: string | null;
  /** The owner's buttons (`orgBilling…` acts), or "". */
  actions: string;
  /** Who changes the plan, and how. */
  foot: string;
  /** Trusted markup under the buttons: the payment or cancellation terms (`checkoutTerms` / `cancelTerms`), or "". */
  terms: string;
}
export function planParts(v: OrgPlanView, role: OrgRole, b: OrgBillingUi = initialOrgBillingUi()): PlanParts {
  const pay = billingPart(v, role, b);
  const gift = giftNote(v);
  // The Plan block's own closing line (`planBlock`, above) — keep the two in step.
  const foot = pay ? pay.foot : role === "owner" ? (gift ? `To keep or change your plan, contact Trov.` : `To change your plan, contact Trov.`) : `An owner of this organization can ask Trov to change the plan.`;
  return { state: pay?.state ?? null, chips: `${STATUS_CHIP[v.status]}${pay?.chip ?? ""}`, gift, line: pay?.line ?? null, actions: pay?.actions ?? "", foot, terms: pay?.actions ? pay.terms : "" };
}
