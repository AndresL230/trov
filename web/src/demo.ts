// The demo, `/demo/`: the real app over a recorded example organization, for anyone, with no account
// (docs/architecture/demo.md). This is the small part every page load carries: whether this one is the demo, and the
// door to the rest (demo-run.ts, its own chunk, with the recording's parts behind it).
//
// In the demo nothing you do reaches Trov (site-analytics.ts counts the visit): api.ts answers every read from the recording and refuses every write, no
// session is read, and nothing is kept that a signed-in person's own visit would find.
import { DEMO_SLUG, isDemoPath } from "@shared/orgs";
import type { DemoSource } from "./api";
import type { DemoRun } from "./demo-run";

export { DEMO_SLUG };
/** This page load is the demo. Read once: the address of a page never turns into another's. */
export const IN_DEMO: boolean = typeof location !== "undefined" && isDemoPath(location.pathname);

/** What a refused write says, in a toast and in a form's own place. */
export const DEMO_BLOCKED = "This is a demo, so nothing is saved.";
/** Where Sign up goes: the site's Get started dialog (landing-page.ts). Someone who is signed in lands in their app. */
export const DEMO_SIGN_UP = "/?start=free";

/** An address that loads nothing: what a picture or a download the recording has no bytes for points at. */
export const DEMO_NOWHERE = "data:,";

let run: DemoRun | null = null;
/** Load the demo's code and its first part, then hand it over; rejects when either could not be loaded. */
export async function loadDemo(): Promise<DemoRun> {
  const m = await import("./demo-run");
  run ??= m.createDemoRun();
  await run.ready;
  return run;
}
/** The bar's colors follow the app's theme (it stands outside the mount, so no paint touches it). */
export const paintDemo = (theme: "dark" | "light"): void => run?.paint(theme);

/** What api.ts asks instead of the network. A request made before the recording is in waits for it. */
export const demoSource: DemoSource = {
  respond: (url, init) => loadDemo().then((d) => d.respond(url, init)),
  href: (path) => run?.href(path) ?? DEMO_NOWHERE,
  reads: (path, method) => method === "POST" && path === "/ask/peek",
};
/** A write the app makes by itself, or one that holds for the visit anyway: refused without a word (Ask keeps an unsent
 *  question; Home's Getting started, opened from Help and closed). */
export function demoQuiet(path: string, init: { method?: string; body?: unknown }): boolean {
  if (path === "/getting-started/dismiss") return true;
  if ((init.method ?? "").toUpperCase() !== "PATCH" || !/^\/ask\/threads\/\d+$/.test(path)) return false;
  try { return Object.keys(JSON.parse(String(init.body)) as object).every((k) => k === "draft"); } catch { return false; }
}
/** Acts that would leave for a sign-in, an account, a payment page or a person's own Sample workspace (the tour): none of them is the example's. */
const LEAVING = new Set(["signIn", "signInGoogle", "signInGoogleSwitch", "linkProvider", "welcomeLinkGithub", "tourStart"]);
/** What an act does in the demo, when it is not what it does in the app: sign up, leave, or be refused like a write. */
export function demoAct(act: string): "signup" | "leave" | "blocked" | null {
  return act === "demoSignUp" ? "signup" : act === "signOut" ? "leave" : LEAVING.has(act) ? "blocked" : null;
}
