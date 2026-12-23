// The site chrome the landing page (web/src/landing.ts) and the legal pages
// (web/src/legal.ts) share: the Trov mark and the footer. Its own module so the
// legal pages load this, not the landing and its mockups.

import { trovMark } from "@shared/mark";
import { LEGAL_EMAIL, NOTICES_PATH, PRIVACY_PATH, REFUNDS_PATH, SOURCE_PATH, TERMS_PATH, TROV_SOURCE_REPO, copyrightLine } from "@shared/legal-core";
import { DOCS_HOME, pagePath } from "@shared/site-pages";
import { contactAddress, getInstanceConfig } from "./instance";

/** The Trov source repo (the site's "Read the code"). Not ./github's REPO_URL —
 *  that one is the product repo whose issues the app links to. */
export const TROV_REPO = TROV_SOURCE_REPO;

/** The self-hosting guide in the repository (SELF_HOSTING.md): the full text of how to run your own copy. */
export const SELF_HOSTING_GUIDE = `${TROV_REPO}/blob/main/SELF_HOSTING.md`;

/** Where the site's questions go — the address Trov sends its mail from. Here, not in
 *  legal.ts, so the landing's pricing section does not pull the legal texts into the app. */
export const SITE_CONTACT = LEGAL_EMAIL;

/** The Trov mark. */
export function siteMark(size: number): string {
  return trovMark(size);
}

/** The page's own background (`<html>`, behind every root) in a theme's `--bg`, so an overscroll or the
 *  instant before a paint is never a white band. Set only when it changes. */
export const PAGE_BG = { light: "#f8f6f2", dark: "#1c1a16" } as const;
let pageBg: "light" | "dark" | null = null;
export function syncPageBackground(html: HTMLElement, theme: "light" | "dark"): void {
  if (pageBg === theme) return;
  pageBg = theme;
  html.style.background = PAGE_BG[theme];
}

/** The themed root a static page paints into its mount (pricing-page.ts, legal-page.ts) — and what the
 *  build prerenders there (site-prerender.ts), so the boot script repaints the same markup. */
export function siteRoot(theme: "light" | "dark", inner: string): string {
  return `<div data-cnpy-theme="${theme}" style="background:var(--bg);color:var(--fg);min-height:calc(100 * var(--vh));font-family:'Geist','Geist Fallback',system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased">${inner}</div>`;
}

/** The first thing a keyboard reaches on every page (the site's and the app's): a link that jumps over the
 *  nav to the page's main content, hidden until it has focus (trov.css `.site-skip`). `href` names the
 *  target for a browser with no script; main.ts and the static pages' boots move the focus there WITHOUT
 *  writing the hash (`[data-skip]`) — on the app and the landing the hash is the route and the sign-in
 *  return-to. The target is a `tabindex="-1"` element with that id. */
export const SKIP_TARGET = "site-main";
export function skipLink(target: string = SKIP_TARGET): string {
  return `<a href="#${target}" class="site-skip" data-skip="${target}" style="border-radius:8px">Skip to content</a>`;
}
/** A click (or Enter) on a skip link: focus its target and leave the URL alone. true when it handled it.
 *  The boots call it from their click handlers (main.ts, legal-page.ts, pricing-page.ts, docs-page.ts). */
export function followSkipLink(e: Event): boolean {
  const link = (e.target as Element | null)?.closest?.("[data-skip]");
  const target = link ? document.getElementById(link.getAttribute("data-skip") ?? "") : null;
  if (!target) return false;
  e.preventDefault();
  target.focus();
  return true;
}

// Shared with the legal pages (web/src/legal.ts), the docs and the pricing page (web/src/pricing.ts).
// Pricing, Terms, Privacy and Refunds are PATHS (/pricing, /terms, /privacy, /refunds — static pages,
// readable signed out), never hash routes. Source is `/source` (shared/legal-core.ts `SOURCE_PATH`), which
// the build points at the deployed commit on GitHub (AGPL-3.0 §13); Licenses is the third-party notices.
//
// `contact`: the landing page opens the Contact form in place (`"dialog"` — the support dialog, signed
// out or in); the static pages (pricing, the legal pages, the docs) have no app behind them, so their link
// goes to `/?contact=1`, which opens it on the landing page (main.ts reads the parameter once).
export const CONTACT_HREF = "/?contact=1";

/** The nav's Pricing link: trov.dev's pricing page, which someone's own instance does not have (instance.ts). */
export function pricingNavLink(): string {
  return getInstanceConfig().selfHosted ? "" : `<a href="/pricing" class="site-navlink site-hide-sm">Pricing</a>`;
}

/** The public Self-hosting page (docs-content.ts `selfHosting`, the short version of SELF_HOSTING.md): where the
 *  nav, the menu, the footer, the landing's "Run it yourself" block and the pricing page's line all point. */
export const SELF_HOSTING_PATH = pagePath("docs-self-hosting");
/** trov.dev tells its visitors they can run Trov themselves. Someone's own instance (instance.ts) already is one:
 *  it keeps the docs page among its docs, and says nothing about it in its nav, footer or anywhere else. */
export const offersSelfHosting = (): boolean => !getInstanceConfig().selfHosted;
/** The nav's Self-host link, beside Pricing. */
export function selfHostNavLink(): string {
  return offersSelfHosting() ? `<a href="${SELF_HOSTING_PATH}" class="site-navlink site-hide-sm" style="text-decoration:none">Self-host</a>` : "";
}

/** The footer's links. Another deployment (instance.ts) lists its own address, Pricing only where trov.dev's plans are
 *  sold, and the Terms only where they apply. Docs is on every deployment: it is the one link to the docs' first page
 *  from the landing, the pricing page and the legal pages. */
function footLinks(contact: string): string {
  const cfg = getInstanceConfig();
  // A self-hosted instance that named no address lists none (instance.ts `contactAddress`), never trov.dev's.
  const own = cfg.selfHosted || !cfg.legalPages ? contactAddress() : LEGAL_EMAIL;
  const mail = own === null ? null : own.replace(/[<>"&]/g, "");
  return [
    contact,
    ...(mail === null ? [] : [`<a href="mailto:${mail}">${mail}</a>`]),
    `<a href="${DOCS_HOME}">Docs</a>`,
    `<a href="${pagePath("docs-faq")}">FAQ</a>`,
    ...(cfg.selfHosted ? [] : [`<a href="/pricing">Pricing</a>`]),
    ...(cfg.legalPages ? [`<a href="${TERMS_PATH}">Terms</a>`, `<a href="${PRIVACY_PATH}">Privacy</a>`, `<a href="${REFUNDS_PATH}">Refunds</a>`] : []),
    `<a href="${SOURCE_PATH}">Source (AGPL-3.0)</a>`,
    ...(cfg.selfHosted ? [] : [`<a href="${SELF_HOSTING_PATH}">Self-hosting</a>`]),
    `<a href="${NOTICES_PATH}">Licenses</a>`,
  ].join(" · ");
}

/** One section of the page, in the frame (trov.css `.site-band`): a full-width ground around the hairline column,
 *  ruled off from the one above. `kicker` is the small code-face label in the section's own ruled row; `alt` puts
 *  the section on the second of the site's two tones, the app's sidebar gray. `id` is its nav jump target, `cls` a
 *  hook for a section laid out its own way. */
export function band(inner: string, o: { id?: string; kicker?: string; alt?: boolean; cls?: string } = {}): string {
  return `<section${o.id ? ` id="site-${o.id}"` : ""} class="site-sec site-band${o.alt ? " is-alt" : ""}${o.cls ? ` ${o.cls}` : ""}">
    <div class="site-band-in">${o.kicker ? `<div class="site-band-k">${o.kicker}</div>` : ""}${inner}</div>
  </section>`;
}

/** What a public page that is not the landing opens with (the legal pages, the docs, the 404): a band on the second
 *  tone, its sibling pages as a ruled row, then the title, the lede and a last line. `.site-legal-band-in` is what
 *  legal-page.ts moves when it swaps one document for the next. */
export function pageHead(o: { tag?: "header" | "div"; tabs?: string; title: string; lede: string; last?: string; before?: string }): string {
  const tag = o.tag ?? "header";
  return `<${tag} class="site-band is-alt site-legal-band">
      <div class="site-band-in site-legal-band-in">
        ${o.tabs ?? ""}
        ${o.before ?? ""}<h1 class="site-legal-h">${o.title}</h1>
        <p class="site-legal-lede">${o.lede}</p>
        ${o.last ?? ""}
      </div>
    </${tag}>`;
}

/** Who runs it: TrovLabs' line where its terms apply, the deployment's own `legalEntity` elsewhere, or nothing. */
function footBiz(): string {
  const cfg = getInstanceConfig();
  if (cfg.legalPages) return `<span class="site-foot-biz">${copyrightLine()}</span>`;
  const who = cfg.legalEntity?.replace(/[<>"&]/g, "");
  return who ? `<span class="site-foot-biz">© ${new Date().getUTCFullYear()} ${who}</span>` : "";
}
export function siteFooter(contact: "dialog" | "link" = "link"): string {
  const link = contact === "dialog"
    ? `<button type="button" data-act="supportOpen" data-arg="question" data-support-trigger="question" data-field="supportOpen:question" aria-haspopup="dialog" style="padding:0;font:inherit;color:inherit;text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--border-strong);cursor:pointer">Contact</button>`
    : `<a href="${CONTACT_HREF}">Contact</a>`;
  // A phone stacks the links as a tappable list, two to a row (trov.css `.site-foot*`): the line's
  // separators are bare text, which the list drops (`font-size:0` on the line, restored on each link).
  // Its ground is the second of the site's two tones (trov.css `.site-foot`), in either theme.
  // The business details — who runs Trov, and where — are the last line; the address to write to is a link.
  return `<footer class="site-foot">
    <div class="site-foot-in">
      <div style="display:flex;align-items:center;gap:8px">
        ${siteMark(18)}
        <span style="font-size:14px;font-weight:600">Trov</span>
      </div>
      <div class="site-foot-r" style="margin-left:auto;display:flex;flex-direction:column;gap:6px;text-align:right;font-size:13px;color:var(--fg-55)">
        <span>A shared working memory for teams and their coding agents.</span>
        <span class="site-foot-links">${footLinks(link)}</span>
        ${footBiz()}
      </div>
    </div>
  </footer>`;
}

