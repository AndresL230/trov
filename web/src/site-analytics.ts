// Visits to trov.dev's public pages, counted in PostHog (docs/architecture/web-ui.md › Site analytics). The landing page,
// the pricing page, the demo and the sign-up form, and nothing else: no screen of anyone's organization is ever counted.
//
// What keeps it that way is here, in one file:
//   • Nothing is sent until a page calls `start`, and only those four do. `stop` ends it, when the sign-up form turns into the app.
//   • An address is never read from the browser: each page has its fixed path (PATHS). From the real one only the
//     campaign parameters (CAMPAIGN) are taken, and from the referrer only its origin.
//   • An event is one of `SiteEvents`, with values from fixed lists: never a name, a handle, an address or typed text.
//   • No cookie and no browser storage. This is PostHog's cookieless mode, spoken directly: PostHog makes the visitor's
//     id on its servers, from a hash whose salt is thrown away each day. Its own library is 60 to 120 KB compressed, asks for
//     feature flags and remote settings, and would do no more for these few events.
//   • trov.dev only (HOST): a self-hosted copy, a preview deploy and local development send nothing.
//   • A browser that asks not to be tracked (Global Privacy Control, Do Not Track) is not counted.
//
// The privacy policy (legal.ts) says all of this. Change what is sent, change that page.
import { isSelfHosted } from "./instance";

export type SignInProvider = "github" | "google";

/** The public, write-only key of Trov's PostHog project: it can add events and read nothing. Empty: nothing is sent. */
export const POSTHOG_KEY = "phc_tUrxUxbb8woDito3nxWYK2hDMPKeSpZ8GQViNfeetUN8";
export const POSTHOG_URL = "https://us.i.posthog.com/i/v0/e/";
const HOST = "trov.dev";

export type CountedPage = "landing" | "pricing" | "demo" | "signup";
/** The path each page is counted under. The sign-up form is drawn by the app at `/#onboard`. */
const PATHS: Record<CountedPage, string> = { landing: "/", pricing: "/pricing", demo: "/demo/", signup: "/signup" };
const CAMPAIGN = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ref"];
/** What a campaign tag looks like. Anything else in a link (an address, a sentence, a long token) is dropped whole. */
const TAG = /^[\w.-]{1,64}$/;
/** The pages that scroll as a document. The demo scrolls inside its panes, and the form fits the window. */
const SCROLLS = new Set<CountedPage>(["landing", "pricing"]);

export interface SiteEvents {
  /** The Sign in / Get started dialog opened. */
  signup_opened: { mode: "signin" | "signup"; plan: "free" | "team" };
  /** On the way to GitHub or Google. */
  signup_provider_chosen: { provider: SignInProvider; mode: "signin" | "signup"; plan: "free" | "team" };
  /** The account exists. */
  signup_completed: { provider: SignInProvider };
  /** A screen of the demo, by the app's own name for it. */
  demo_screen_viewed: { screen: string };
  /** The demo's Sign up. */
  demo_signup_clicked: Record<string, never>;
}

/** What it reads from the browser (a test passes its own). */
export interface AnalyticsEnv {
  key: string;
  selfHosted: () => boolean;
  location: Pick<Location, "protocol" | "hostname" | "search">;
  navigator: { userAgent: string; webdriver?: boolean; doNotTrack?: string | null; globalPrivacyControl?: boolean };
  referrer: () => string;
  width: () => number;
  /** How much of the page has been on screen, 0 to 1. */
  scrolled: () => number;
  now: () => number;
  send: (url: string, body: string) => void;
  /** `leave` when the page goes away, `back` when the browser brings the same page back, `scroll` as it scrolls. */
  on: (what: "leave" | "back" | "scroll", run: () => void) => void;
}

export interface SiteAnalytics {
  start(page: CountedPage): void;
  track<K extends keyof SiteEvents>(event: K, props: SiteEvents[K]): void;
  stop(): void;
}

/** Where the visit came from, as an origin: an app's `android-app://…` keeps its name, and an address with no host says nothing. */
const originOf = (url: string): { origin: string; host: string } | null => {
  try { const u = new URL(url); return u.host ? { origin: `${u.protocol}//${u.host}`, host: u.host } : null; } catch { return null; }
};
const deviceType = (ua: string): string => (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "Tablet" : /Mobi|iPhone/i.test(ua) ? "Mobile" : "Desktop");

export function createSiteAnalytics(env: AnalyticsEnv): SiteAnalytics {
  let page: CountedPage | null = null;
  let campaign: [string, string][] = [];
  let shownAt = 0, deepest = 0, left = false, listening = false;

  const allowed = (): boolean =>
    env.key !== "" && env.location.protocol === "https:" && env.location.hostname === HOST && !env.selfHosted()
    && env.navigator.globalPrivacyControl !== true && env.navigator.doNotTrack !== "1" && env.navigator.webdriver !== true;

  function capture(event: string, props: Record<string, unknown>): void {
    if (!page) return;
    const path = PATHS[page];
    const query = new URLSearchParams(campaign).toString();
    const from = originOf(env.referrer());
    // No timestamp: PostHog uses its own clock, and refuses a cookieless event from a visitor whose clock is days off.
    const body = {
      api_key: env.key,
      event,
      distinct_id: "$posthog_cookieless",
      properties: {
        ...props,
        ...Object.fromEntries(campaign.filter(([k]) => k !== "ref")),
        $cookieless_mode: true,
        $process_person_profile: false,
        $raw_user_agent: env.navigator.userAgent,
        $host: HOST,
        $pathname: path,
        $current_url: `https://${HOST}${path}${query ? `?${query}` : ""}`,
        $referrer: from ? `${from.origin}/` : "$direct",
        $referring_domain: from ? from.host : "$direct",
        $device_type: deviceType(env.navigator.userAgent),
        $viewport_width: env.width(),
        $lib: "trov-site",
      },
    };
    try { env.send(POSTHOG_URL, JSON.stringify(body)); } catch { /* counting a visit never breaks the page */ }
  }

  function view(): void {
    shownAt = env.now(); deepest = env.scrolled(); left = false;
    capture("$pageview", {});
  }

  function listen(): void {
    if (listening) return;
    listening = true;
    env.on("scroll", () => { deepest = Math.max(deepest, env.scrolled()); });
    env.on("leave", () => {
      if (!page || left) return;
      left = true;
      capture("$pageleave", {
        $prev_pageview_pathname: PATHS[page],
        $prev_pageview_duration: Math.round((env.now() - shownAt) / 1000),
        ...(SCROLLS.has(page) ? { $prev_pageview_max_content_percentage: Math.round(deepest * 100) / 100 } : {}),
      });
    });
    env.on("back", () => { if (page) view(); });
  }

  return {
    start(next) {
      if (page === next || !allowed()) return;
      page = next;
      const q = new URLSearchParams(env.location.search);
      campaign = CAMPAIGN.flatMap((k): [string, string][] => { const v = q.get(k); return v && TAG.test(v) ? [[k, v]] : []; });
      view();
      listen();
    },
    track(event, props) { capture(event, props); },
    stop() { page = null; },
  };
}

const live = typeof window === "undefined" || typeof document === "undefined" ? null : createSiteAnalytics({
  key: POSTHOG_KEY,
  selfHosted: isSelfHosted,
  location: window.location,
  navigator: window.navigator,
  referrer: () => document.referrer,
  width: () => window.innerWidth,
  scrolled: () => {
    const all = document.documentElement.scrollHeight;
    return all > 0 ? Math.min(1, (window.scrollY + window.innerHeight) / all) : 1;
  },
  now: () => Date.now(),
  // `keepalive` outlives the page (the way to GitHub, a closed tab). text/plain: no CORS preflight to wait for.
  send: (url, body) => {
    void fetch(url, { method: "POST", body, keepalive: true, credentials: "omit", referrerPolicy: "no-referrer", headers: { "Content-Type": "text/plain" } }).catch(() => undefined);
  },
  on: (what, run) => {
    if (what === "scroll") window.addEventListener("scroll", run, { passive: true });
    else if (what === "leave") window.addEventListener("pagehide", run);
    else window.addEventListener("pageshow", (e) => { if (e.persisted) run(); });
  },
});

/** Now, or once the page is really opened: a browser may load one ahead of a visit that never comes. In order either way. */
const whenShown = (run: () => void): void => {
  if (typeof document !== "undefined" && (document as Document & { prerendering?: boolean }).prerendering) document.addEventListener("prerenderingchange", run, { once: true });
  else run();
};
/** This page is one of the counted ones: count the visit, and what follows on it. */
export const startCounting = (page: CountedPage): void => whenShown(() => live?.start(page));
/** One of the counted steps; nothing on a page that did not start. */
export const count: SiteAnalytics["track"] = (event, props) => whenShown(() => live?.track(event, props));
/** From here on the page is somebody's app. */
export const stopCounting = (): void => whenShown(() => live?.stop());
