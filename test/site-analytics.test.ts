// Visits to trov.dev's public pages (web/src/site-analytics.ts): when nothing is sent, exactly what is sent otherwise,
// and that only the counted pages start it. The privacy policy says the same, so a change here is a change there.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSiteAnalytics, POSTHOG_URL, type AnalyticsEnv, type CountedPage, type SiteAnalytics } from "../web/src/site-analytics";

const NOW = Date.UTC(2027, 0, 5, 12, 0, 0);
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0 Safari/537.36";

interface Sent { event: string; api_key: string; distinct_id: string; properties: Record<string, unknown> }
/** A browser on trov.dev that may be counted; `over` changes what a test is about. */
function make(over: Partial<AnalyticsEnv> = {}) {
  const bodies: string[] = [], urls: string[] = [];
  const at = { now: NOW, scrolled: 0.25 };
  const heard: Record<"leave" | "back" | "scroll", (() => void)[]> = { leave: [], back: [], scroll: [] };
  const env: AnalyticsEnv = {
    key: "phc_test",
    selfHosted: () => false,
    location: { protocol: "https:", hostname: "trov.dev", search: "" },
    navigator: { userAgent: UA, webdriver: false, doNotTrack: null },
    referrer: () => "",
    width: () => 1440,
    scrolled: () => at.scrolled,
    now: () => at.now,
    send: (url, body) => { urls.push(url); bodies.push(body); },
    on: (what, run) => { heard[what].push(run); },
    ...over,
  };
  return {
    a: createSiteAnalytics(env), at, bodies, urls,
    sent: (): Sent[] => bodies.map((b) => JSON.parse(b) as Sent),
    events: (): string[] => bodies.map((b) => (JSON.parse(b) as Sent).event),
    fire: (what: "leave" | "back" | "scroll") => heard[what].forEach((run) => run()),
  };
}
const nav = (over: Partial<AnalyticsEnv["navigator"]>): Partial<AnalyticsEnv> => ({ navigator: { userAgent: UA, ...over } });
const at = (over: Partial<AnalyticsEnv["location"]>): Partial<AnalyticsEnv> => ({ location: { protocol: "https:", hostname: "trov.dev", search: "", ...over } });
/** Every way an event can come about. */
function everything(m: ReturnType<typeof make>, page: CountedPage = "landing"): void {
  m.a.start(page);
  m.a.track("signup_opened", { mode: "signup", plan: "free" });
  m.fire("scroll"); m.fire("leave"); m.fire("back");
}

describe("when nothing is sent", () => {
  const gates: [string, Partial<AnalyticsEnv>][] = [
    ["no key", { key: "" }],
    ["www.", at({ hostname: "www.trov.dev" })],
    ["a preview deploy", at({ hostname: "abc-trov.workers.dev" })],
    ["a host that only ends the same", at({ hostname: "nottrov.dev" })],
    ["local development", at({ protocol: "http:", hostname: "localhost" })],
    ["http", at({ protocol: "http:" })],
    ["a self-hosted copy", { selfHosted: () => true }],
    ["Global Privacy Control", nav({ globalPrivacyControl: true })],
    ["Do Not Track", nav({ doNotTrack: "1" })],
    ["an automated browser", nav({ webdriver: true })],
  ];
  it.each(gates)("%s", (_, over) => {
    const m = make(over);
    everything(m);
    expect(m.bodies).toEqual([]);
  });

  it("the same visit is counted with none of them", () => {
    const m = make(nav({ webdriver: false, globalPrivacyControl: false, doNotTrack: "0" }));
    everything(m);
    expect(m.events()).toEqual(["$pageview", "signup_opened", "$pageleave", "$pageview"]);
  });

  it("before start and after stop", () => {
    const m = make();
    m.a.track("signup_completed", { provider: "github" });
    m.fire("leave"); m.fire("back");
    expect(m.bodies).toEqual([]);
    m.a.start("signup");
    m.a.track("signup_completed", { provider: "github" });
    m.a.stop();
    m.a.track("signup_completed", { provider: "github" });
    m.fire("scroll"); m.fire("leave"); m.fire("back");
    expect(m.events()).toEqual(["$pageview", "signup_completed"]);
  });
});

describe("what is sent", () => {
  it("a page view, and not one property more", () => {
    const m = make({ ...at({ search: "?utm_source=hn&ref=friend" }), referrer: () => "https://news.ycombinator.com/item?id=42" });
    m.a.start("landing");
    expect(m.urls).toEqual([POSTHOG_URL]);
    expect(m.sent()).toEqual([{
      api_key: "phc_test",
      event: "$pageview",
      distinct_id: "$posthog_cookieless",
      properties: {
        utm_source: "hn",
        $cookieless_mode: true,
        $process_person_profile: false,
        $raw_user_agent: UA,
        $host: "trov.dev",
        $pathname: "/",
        $current_url: "https://trov.dev/?utm_source=hn&ref=friend",
        $referrer: "https://news.ycombinator.com/",
        $referring_domain: "news.ycombinator.com",
        $device_type: "Desktop",
        $viewport_width: 1440,
        $lib: "trov-site",
      },
    }]);
  });

  it("a step adds its own values and nothing else", () => {
    const m = make();
    m.a.start("landing");
    m.a.track("signup_provider_chosen", { provider: "google", mode: "signup", plan: "team" });
    const [view, step] = m.sent();
    expect(step).toEqual({ ...view, event: "signup_provider_chosen", properties: { ...view.properties, provider: "google", mode: "signup", plan: "team" } });
  });

  it.each([["landing", "/"], ["pricing", "/pricing"], ["demo", "/demo/"], ["signup", "/signup"]] as const)("%s is counted as %s", (page, path) => {
    const m = make();
    m.a.start(page);
    expect(m.sent()[0].properties).toMatchObject({ $pathname: path, $current_url: `https://trov.dev${path}` });
  });

  it("never the real address: no query, hash or path of it is in any body", () => {
    // The whole Location is there, as in a browser; only its campaign parameters may come out.
    const location = {
      protocol: "https:", hostname: "trov.dev", host: "trov.dev", origin: "https://trov.dev",
      search: "?code=SECRET1&email=SECRET2%40example.com&utm_source=hn&start=SECRET3&UTM_MEDIUM=SECRET4",
      pathname: "/SECRET-org/", hash: "#tickets/SECRET5", href: "https://trov.dev/SECRET-org/?code=SECRET1#tickets/SECRET5",
    };
    const m = make({ location, referrer: () => "https://user:SECRET6@mail.example.com:8443/SECRET7?q=SECRET8#SECRET9" });
    everything(m, "signup");
    expect(m.bodies).toHaveLength(4);
    for (const b of m.bodies) expect(b).not.toMatch(/SECRET/);
    expect(m.sent()[0].properties).toMatchObject({ $current_url: "https://trov.dev/signup?utm_source=hn", $referrer: "https://mail.example.com:8443/", $referring_domain: "mail.example.com:8443" });
  });

  it.each([
    ["", "$direct", "$direct"],
    ["not an address", "$direct", "$direct"],
    ["about:blank", "$direct", "$direct"],
    ["https://www.google.com/search?q=trov", "https://www.google.com/", "www.google.com"],
    ["android-app://com.slack/some/channel", "android-app://com.slack/", "com.slack"],
  ])("the referrer %j is %s", (from, referrer, domain) => {
    const m = make({ referrer: () => from });
    m.a.start("landing");
    expect(m.sent()[0].properties).toMatchObject({ $referrer: referrer, $referring_domain: domain });
  });

  it.each(["demo", "signup"] as const)("%s says nothing about scrolling: it is not a page that scrolls", (page) => {
    const m = make();
    m.a.start(page);
    m.fire("leave");
    expect(m.sent()[1].event).toBe("$pageleave");
    expect(m.sent()[1].properties).not.toHaveProperty(["$prev_pageview_max_content_percentage"]);
  });

  it("a campaign value that is not a short tag is left out whole", () => {
    const m = make(at({ search: `?utm_source=news&utm_content=ana%40example.com&ref=ana%2540example.com&utm_term=jane+doe&utm_medium=${"x".repeat(65)}` }));
    m.a.start("pricing");
    expect(JSON.stringify(m.sent())).not.toContain("example.com");
    expect(JSON.stringify(m.sent())).toContain("utm_source=news");
    expect(JSON.stringify(m.sent())).not.toMatch(/ana|jane|xxx/);
  });

  it("the campaign: its six parameters, on every event of the page", () => {
    const m = make(at({ search: `?utm_source=a&utm_medium=b&utm_campaign=${"c".repeat(64)}&utm_content=d&utm_term=e&ref=f&utm_id=no&gclid=no&utm_source=again` }));
    m.a.start("pricing");
    m.a.track("signup_opened", { mode: "signin", plan: "free" });
    for (const { properties: p } of m.sent()) {
      expect(p).toMatchObject({ utm_source: "a", utm_medium: "b", utm_campaign: "c".repeat(64), utm_content: "d", utm_term: "e" });
      expect(p.$current_url).toBe(`https://trov.dev/pricing?utm_source=a&utm_medium=b&utm_campaign=${"c".repeat(64)}&utm_content=d&utm_term=e&ref=f`);
      expect(Object.keys(p).filter((k) => /^(utm_id|gclid|ref)$/.test(k))).toEqual([]);
    }
  });

  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148", "Mobile"],
    ["Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile Safari/537.36", "Mobile"],
    ["Mozilla/5.0 (Linux; Android 15; SM-X910) Chrome/140.0 Safari/537.36", "Tablet"],
    [UA, "Desktop"],
  ])("the device of %s is %s", (userAgent, type) => {
    const m = make({ navigator: { userAgent } });
    m.a.start("landing");
    expect(m.sent()[0].properties.$device_type).toBe(type);
  });
});

describe("one view, one leave", () => {
  it("the leave says how long and how far down, once", () => {
    const m = make();
    m.a.start("landing");
    m.at.scrolled = 0.806; m.fire("scroll");
    m.at.scrolled = 0.1; m.fire("scroll");
    m.at.now += 12_400;
    m.fire("leave"); m.fire("leave");
    expect(m.events()).toEqual(["$pageview", "$pageleave"]);
    const [view, leave] = m.sent();
    expect(leave.properties).toEqual({ ...view.properties, $prev_pageview_pathname: "/", $prev_pageview_duration: 12, $prev_pageview_max_content_percentage: 0.81 });
  });

  it("brought back by the browser it is a second view, with its own clock and leave", () => {
    const m = make();
    m.a.start("landing");
    m.at.scrolled = 1; m.fire("scroll"); m.fire("leave");
    m.at.now += 60_000; m.at.scrolled = 0.3;
    m.fire("back");
    m.at.now += 5_000;
    m.fire("leave");
    expect(m.events()).toEqual(["$pageview", "$pageleave", "$pageview", "$pageleave"]);
    expect(m.sent()[3].properties).toMatchObject({ $prev_pageview_duration: 5, $prev_pageview_max_content_percentage: 0.3 });
  });

  it("starting the same page again is not a second view", () => {
    const m = make();
    m.a.start("landing"); m.a.start("landing");
    expect(m.events()).toEqual(["$pageview"]);
  });
});

it("a send that throws breaks nothing", () => {
  const m = make({ send: () => { throw new Error("blocked"); } });
  expect(() => everything(m)).not.toThrow();
  expect(() => m.a.stop()).not.toThrow();
});

// ── where it is wired ────────────────────────────────────────────────────────

const SOURCES = import.meta.glob<string>("../web/src/**/*.ts", { query: "?raw", import: "default", eager: true });
/** A module's code, without its comments (a `//` inside a string only cuts that line short). */
const code = (name: string): string => SOURCES[`../web/src/${name}`].replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const filesWith = (what: RegExp): string[] =>
  Object.keys(SOURCES).map((p) => p.replace("../web/src/", "")).filter((f) => f !== "site-analytics.ts" && what.test(code(f))).sort();

describe("where it is wired", () => {
  it("only the counted pages start it", () => {
    expect(filesWith(/\bstartCounting\s*\(/)).toEqual(["landing-page.ts", "main.ts", "pricing-page.ts"]);
    const pages = (f: string) => [...code(f).matchAll(/\bstartCounting\(([^)]*)\)/g)].map((m) => m[1]).sort();
    expect(pages("landing-page.ts")).toEqual(['"landing"']);
    expect(pages("pricing-page.ts")).toEqual(['"pricing"']);
    expect(pages("main.ts")).toEqual(['"demo"', '"signup"']);
  });

  it("only these modules know of it, and none reaches PostHog another way", () => {
    expect(filesWith(/from "\.\/site-analytics"/)).toEqual(["demo-run.ts", "landing-actions.ts", "landing-page.ts", "main.ts", "pricing-page.ts"]);
    expect(filesWith(/createSiteAnalytics|posthog\.com/)).toEqual([]);
  });

  it("it keeps nothing in the browser", () => {
    expect(code("site-analytics.ts")).toContain("env.send"); // the code is there to look at
    expect(code("site-analytics.ts")).not.toMatch(/\.cookie\b|localStorage|sessionStorage|indexedDB/);
  });

  it("the sign-up's last event stops it, and so does every paint of the app off the form", () => {
    const main = code("main.ts");
    expect(main).toMatch(/count\("signup_completed", \{ provider: o\.prefill\.provider \}\);\s*stopCounting\(\);/);
    expect(main).toContain('if (!IN_DEMO && !(state.view === "auth" && state.authStep === "onboard")) stopCounting();');
  });

  it("the landing is counted before its address is rewritten", () => {
    const boot = code("landing-page.ts");
    expect(boot.indexOf('startCounting("landing")')).toBeGreaterThan(-1);
    expect(boot.indexOf('startCounting("landing")')).toBeLessThan(boot.indexOf("history.replaceState"));
  });
});

describe("the Sign in dialog's steps (landing-actions.ts)", () => {
  afterEach(() => { vi.doUnmock("../web/src/site-analytics"); vi.unstubAllGlobals(); vi.resetModules(); });

  async function controller() {
    const log: unknown[] = [];
    const count: SiteAnalytics["track"] = (event, props) => { log.push([event, props]); };
    vi.resetModules();
    vi.doMock("../web/src/site-analytics", () => ({ count }));
    const clicks: ((e: unknown) => void)[] = [];
    const el = { addEventListener: (type: string, run: (e: unknown) => void) => { if (type === "click") clicks.push(run); }, querySelector: () => null, querySelectorAll: () => [], style: { setProperty: () => undefined, removeProperty: () => undefined } };
    const location = { hash: "", pathname: "/", set href(to: string) { log.push(to); } };
    vi.stubGlobal("location", location);
    vi.stubGlobal("window", { addEventListener: () => undefined, location });
    vi.stubGlobal("document", { ...el, documentElement: el, body: el });
    const { createLandingController } = await import("../web/src/landing-actions");
    const state = { view: "auth", me: null, signInOpen: false, signInMode: "signin" as const, signInPlan: "free" as const, siteFeature: null, siteTour: "review" as const, siteMenu: false };
    const ctl = createLandingController({ state, mount: el as unknown as HTMLElement, rerender: () => undefined, guide: () => undefined, back: () => undefined });
    /** A click on a link with this `data-field`. */
    const link = (field: string): void => { for (const run of clicks) run({ target: { closest: (sel: string) => (sel.startsWith("a[") ? { getAttribute: () => field } : null) } }); };
    return { ctl, log, link };
  }

  it("opening it counts once, switching inside it does not, and a second opening does", async () => {
    const { ctl, log } = await controller();
    ctl.act("openSignIn", null);
    ctl.act("openSignIn", "signup");
    ctl.act("closeSignIn", null);
    ctl.act("openSignIn", "signup");
    expect(log).toEqual([["signup_opened", { mode: "signin", plan: "free" }], ["signup_opened", { mode: "signup", plan: "free" }]]);
  });

  it("a provider is counted before the page leaves for it, with the plan picked", async () => {
    const { ctl, log } = await controller();
    ctl.act("openSignIn", "signup");
    ctl.act("signInPlan", "team");
    ctl.act("signIn", null);
    ctl.act("signInGoogle", null);
    expect(log.slice(1)).toEqual([
      ["signup_provider_chosen", { provider: "github", mode: "signup", plan: "team" }], "/auth/login",
      ["signup_provider_chosen", { provider: "google", mode: "signup", plan: "team" }], "/auth/google/login",
    ]);
  });

  it("on Pro the provider buttons are links to checkout: they count too, and no other link does", async () => {
    const { ctl, log, link } = await controller();
    ctl.act("signInPlan", "team");
    ctl.act("openSignIn", "signup");
    link("signInProGithub");
    link("signInProGoogle");
    link("somethingElse");
    expect(log.slice(1)).toEqual([
      ["signup_provider_chosen", { provider: "github", mode: "signup", plan: "team" }],
      ["signup_provider_chosen", { provider: "google", mode: "signup", plan: "team" }],
    ]);
  });
});
