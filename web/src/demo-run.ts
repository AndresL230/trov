// The demo's own chunk (docs/architecture/demo.md): the recording behind api.ts, the bar over the app, and the links
// that would lead out of an example into nothing. Loaded by demo.ts on `/demo/` only.
import { createDemoResponder, demoKey, type DemoResponder } from "./demo-respond";
import { DEMO_NOWHERE, DEMO_SIGN_UP, isDemoVerdict } from "./demo";
import { isSelfHosted } from "./instance";
import { count } from "./site-analytics";
import { TROV_REPO } from "./site-chrome";
import { attr, esc } from "./ui";

/** The recording's parts, each its own chunk, as TEXT: the dates are moved before it is parsed (demo-dates.ts). */
const PARTS = import.meta.glob<string>("./demo-data/*.json", { query: "?raw", import: "default" });
export const loadPart = (name: string): Promise<string> => {
  const load = PARTS[`./demo-data/${name}.json`];
  return load ? load() : Promise.reject(new Error(`demo: no part ${name}`));
};

/** The Worker's own routes: a link to one is a write, a download or a sign-in, and none of them is the demo's. */
const SERVER_PATH = /^\/(?:api|auth|avatar|org-logo|mcp|oauth|webhook|u|billing|platform)(?:\/|$)/;
/** Screens whose links are Trov's own words, not the example's. */
const OWN_SCREENS = new Set(["site", "guide", "releases"]);

export type LinkVerdict = "go" | "example" | "blocked";
/** What a link may do: `example` = it names something made up (a repository, a deploy), `blocked` = it needs an account. */
export function linkVerdict(href: string, o: { origin: string; screen: string }): LinkVerdict {
  let u: URL;
  try { u = new URL(href, `${o.origin}/demo/`); } catch { return "example"; }
  if (u.protocol === "mailto:") return "go";
  if (u.origin === o.origin) return SERVER_PATH.test(u.pathname) ? "blocked" : "go";
  if (u.href === TROV_REPO || u.href.startsWith(`${TROV_REPO}/`)) return "go";
  return /^https?:$/.test(u.protocol) && OWN_SCREENS.has(o.screen) ? "go" : u.protocol === "data:" ? "blocked" : "example";
}

/** What a visitor should try first, until they have opened it or given a verdict (`startTried`). */
export const DEMO_TRY = "Approve an agent's change";
/** The bar: what this is, where to start, and the two ways out. Outside the mount, so a paint never rebuilds it. */
export function demoBar(host: string): string {
  return `<span class="demo-bar-t"><strong>Demo</strong><span class="demo-bar-w">Example data.<span class="demo-bar-x"> Nothing you do here is saved.</span></span></span>
    <a href="#review" class="demo-bar-b is-try">${esc(DEMO_TRY)}</a>
    <a href="/" class="demo-bar-b is-back">Back to ${esc(host)}</a>
    <a href="${attr(DEMO_SIGN_UP)}" class="demo-bar-b is-main">${isSelfHosted() ? "Sign in" : "Sign up"}</a>`;
}

export interface DemoRun {
  ready: Promise<void>;
  respond(url: string, init: RequestInit): Promise<Response>;
  href(path: string): string;
  misses: string[];
  paint(theme: "dark" | "light"): void;
  /** Put the bar up and watch the links; `say` is told when one goes nowhere. */
  start(say: (what: Exclude<LinkVerdict, "go">) => void): void;
}

export function createDemoRun(responder: DemoResponder = createDemoResponder(loadPart)): DemoRun {
  let bar: HTMLElement | null = null;
  const startTried = (): void => bar?.querySelector(".is-try")?.remove();
  return {
    ready: responder.ready,
    misses: responder.misses,
    respond: (url, init) => { if (init.method === "POST" && isDemoVerdict(demoKey(url).path)) startTried(); return responder.respond(url, init); },
    href: (path) => responder.file(path) ?? DEMO_NOWHERE,
    paint: (theme) => { if (bar && bar.dataset.cnpyTheme !== theme) bar.dataset.cnpyTheme = theme; },
    start(say) {
      bar = document.createElement("div");
      bar.className = "demo-bar";
      bar.setAttribute("role", "region");
      bar.setAttribute("aria-label", "Demo");
      bar.innerHTML = demoBar(location.host);
      bar.addEventListener("click", (e) => { if ((e.target as Element).closest(".is-main")) count("demo_signup_clicked", {}); });
      bar.querySelector(".is-try")?.addEventListener("click", () => setTimeout(startTried, 0)); // after the link is followed
      document.getElementById("app")?.before(bar);
      document.documentElement.dataset.demo = "1"; // trov.css: the app is a bar shorter
      const screen = (): string => document.querySelector("#app > [data-screen]")?.getAttribute("data-screen") ?? "";
      const verdict = (href: string): LinkVerdict => linkVerdict(href, { origin: location.origin, screen: screen() });
      const guard = (e: Event): void => {
        const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
        if (!a || bar?.contains(a)) return;
        const v = verdict(a.getAttribute("href") ?? "");
        if (v === "go") return;
        e.preventDefault(); e.stopPropagation();
        say(v);
      };
      document.addEventListener("click", guard, true);
      document.addEventListener("auxclick", guard, true);
      // What a screen opens itself (a pull request's chip in Ask, a preview).
      const open = window.open.bind(window);
      window.open = (url, target, features) => {
        const v = url === undefined || url === "" ? "blocked" : verdict(String(url));
        if (v === "go") return open(url, target, features);
        say(v);
        return null;
      };
    },
  };
}
