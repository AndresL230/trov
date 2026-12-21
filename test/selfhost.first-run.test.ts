// The first-run page and the startup checks of a self-hosted instance (src/first-run.ts; SELF_HOSTING.md › First run):
//   • no sign-in provider: `/` signed out and the login routes answer the setup page (callback URLs for THIS origin,
//     the `wrangler secret put` lines, the docs link), never a sign-in with no way in;
//   • COOKIE_SECRET missing: every request that needs a session answers 503 naming it (HTML or JSON) and logs it,
//     never a bare 500; robots.txt, the sitemap, /source and the webhooks still answer;
//   • nothing prints a secret's value, or which secrets ARE set beyond the providers;
//   • trov.dev (not self-hosted) is unchanged in every case.
import { describe, it, expect, vi, afterEach } from "vitest";
import { env, createExecutionContext } from "cloudflare:test";
import type { Env } from "../src/env";
import worker from "../src/index";
import { firstRunState, resetFirstRunLog } from "../src/first-run";
import { firstRunGuide, selfHostingDocsUrl } from "@shared/first-run-core";

const e = env as unknown as Env;
const NO_SIGN_IN = { GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" };
const SELF: Env = { ...e, TROV_SELF_HOSTED: "true", PUBLIC_ORIGIN: "" };
const HTML = { accept: "text/html,application/xhtml+xml" };
const get = (url: string, over: Env, headers: Record<string, string> = HTML) =>
  worker.fetch(new Request(url, { headers }), over, createExecutionContext());

afterEach(() => { resetFirstRunLog(); vi.restoreAllMocks(); });

describe("no sign-in provider", () => {
  it("self-hosted: `/` is the setup page, for the request's own origin when PUBLIC_ORIGIN is unset", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await get("https://trov-selfhost.acme.workers.dev/", { ...SELF, ...NO_SIGN_IN });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const html = await res.text();
    expect(html).toContain("data-first-run");
    expect(html).toContain("https://trov-selfhost.acme.workers.dev/auth/callback");
    expect(html).toContain("https://trov-selfhost.acme.workers.dev/auth/google/callback");
    expect(html).toContain("pnpm exec wrangler secret put GITHUB_CLIENT_ID -c wrangler.self-host.toml");
    expect(html).toContain("pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET -c wrangler.self-host.toml");
    expect(html).toContain("https://github.com/AndresL230/trov/blob/main/SELF_HOSTING.md#first-run");
    expect(html).not.toContain("trov.dev/auth");
    expect(html).not.toContain('href="/terms"'); // a self-hosted foot: no hosted Terms
    // Nothing is named as set, and no secret's value is on the page.
    expect(html).not.toContain("COOKIE_SECRET");
    expect(html).not.toContain("TROV_KEK");
    expect(html).not.toContain(e.COOKIE_SECRET);
    expect(html).not.toContain(e.TROV_KEK!);
  });
  it("names PUBLIC_ORIGIN's callbacks when it is set, and links the instance's own repository", async () => {
    const res = await get("https://anything.workers.dev/", { ...SELF, ...NO_SIGN_IN, PUBLIC_ORIGIN: "https://trov.acme.test", TROV_SOURCE_REPO: "https://github.com/acme/trov" });
    const html = await res.text();
    expect(html).toContain("https://trov.acme.test/auth/callback");
    expect(html).not.toContain("anything.workers.dev");
    expect(html).toContain("https://github.com/acme/trov/blob/main/SELF_HOSTING.md#first-run");
  });
  it("the provider login routes answer it with 503, HTML to a browser and JSON otherwise", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const over = { ...SELF, ...NO_SIGN_IN };
    for (const path of ["/auth/login", "/auth/google/login"]) {
      const page = await get(`https://t.acme.test${path}`, over);
      expect([page.status, (await page.text()).includes("data-first-run")]).toEqual([503, true]);
      const api = await get(`https://t.acme.test${path}`, over, { accept: "application/json" });
      expect(api.status).toBe(503);
      expect(await api.json()).toMatchObject({ error: "instance_not_configured", missing: ["sign-in provider"] });
    }
  });
  it("a provider that works: `/` and the login routes are as before", async () => {
    const over = { ...SELF, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" };
    expect(firstRunState(over, "https://t.acme.test/")).toBeNull();
    const login = await get("https://t.acme.test/auth/login", over);
    expect(login.status).toBe(302);
    expect(login.headers.get("location")).toContain("github.com/login/oauth/authorize");
    const google = await get("https://t.acme.test/auth/google/login", over, { accept: "application/json" });
    expect([google.status, ((await google.json()) as { error: string }).error]).toEqual([503, "signin_unavailable"]);
  });
  it("signed in (a session cookie): `/` is the app, not the setup page", async () => {
    const res = await get("https://t.acme.test/", { ...SELF, ...NO_SIGN_IN }, { ...HTML, cookie: "session=x.y" });
    expect(await res.text()).not.toContain("data-first-run");
  });
  it("trov.dev (not self-hosted): never the setup page; the login route keeps its 503 JSON", async () => {
    const over = { ...e, ...NO_SIGN_IN };
    expect(firstRunState(over, "https://trov.dev/")).toBeNull();
    expect(await (await get("https://trov.dev/", over)).text()).not.toContain("data-first-run");
    const res = await get("https://trov.dev/auth/login", over);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "signin_unavailable" });
  });
});

describe("COOKIE_SECRET missing", () => {
  const NO_COOKIE = { ...SELF, COOKIE_SECRET: "" } as Env;
  it("self-hosted: a session route is a 503 naming it, and the cause is logged without any value", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const api = await get("https://t.acme.test/api/orgs", NO_COOKIE, { accept: "application/json" });
    expect(api.status).toBe(503);
    expect(await api.json()).toMatchObject({ error: "instance_not_configured", missing: ["COOKIE_SECRET"] });
    const page = await get("https://t.acme.test/", NO_COOKIE);
    expect(page.status).toBe(503);
    const html = await page.text();
    expect(html).toContain("COOKIE_SECRET");
    expect(html).toContain("pnpm exec wrangler secret put COOKIE_SECRET -c wrangler.self-host.toml");
    expect(html).not.toContain("GITHUB_CLIENT_ID"); // GitHub works: not listed, and not said to be set either
    expect(html).not.toContain(e.GITHUB_CLIENT_SECRET!);
    expect(html).not.toContain(e.TROV_KEK!);
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines).toHaveLength(1); // once, not per request
    expect(lines[0]).toContain("COOKIE_SECRET");
    for (const v of [e.GITHUB_CLIENT_SECRET!, e.GOOGLE_CLIENT_SECRET!, e.TROV_KEK!]) expect(lines[0]).not.toContain(v);
  });
  it("lists TROV_KEK as recommended when it is missing too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const html = await (await get("https://t.acme.test/", { ...NO_COOKIE, TROV_KEK: "" } as Env)).text();
    expect(html).toContain("TROV_KEK");
    expect(html).toContain("Recommended.");
  });
  it("robots.txt, the sitemap, /source and the webhooks still answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await get("https://t.acme.test/robots.txt", NO_COOKIE)).status).toBe(200);
    expect((await get("https://t.acme.test/sitemap.xml", NO_COOKIE)).status).toBe(200);
    expect((await get("https://t.acme.test/source", NO_COOKIE)).status).toBe(302);
    const hook = await worker.fetch(new Request("https://t.acme.test/webhook/github/app", { method: "POST", body: "{}" }), NO_COOKIE, createExecutionContext());
    expect(hook.status).toBe(401); // its own HMAC refusal, not the setup page
  });
  it("trov.dev (not self-hosted): unchanged, never the setup page", async () => {
    const over = { ...e, COOKIE_SECRET: "" } as Env;
    expect(firstRunState(over, "https://trov.dev/")).toBeNull();
    const res = await get("https://trov.dev/api/orgs", over, { accept: "application/json" });
    expect(((await res.json().catch(() => ({}))) as { error?: string }).error).not.toBe("instance_not_configured");
  });
});

describe("TROV_KEK missing on an instance that otherwise runs", () => {
  it("is logged once, by name, and nothing is blocked", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const over = { ...SELF, TROV_KEK: "" } as Env;
    expect(firstRunState(over, "https://t.acme.test/")).toBeNull();
    await get("https://t.acme.test/robots.txt", over);
    await get("https://t.acme.test/robots.txt", over);
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines).toEqual([expect.stringContaining("TROV_KEK is not set")]);
  });
  it("trov.dev: nothing logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await get("https://trov.dev/robots.txt", { ...e, TROV_KEK: "" } as Env);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("the guide (shared/first-run-core.ts)", () => {
  it("orders required secrets, then a provider, then recommended ones", () => {
    const g = firstRunGuide({ origin: "https://t.test/", sourceRepo: "https://github.com/a/b", noSignIn: true, required: ["COOKIE_SECRET"], recommended: ["TROV_KEK"] });
    expect(g.commands.map((c) => c.split(" ")[5])).toEqual(["COOKIE_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "TROV_KEK"]);
    expect(g.providers.map((p) => p.callbackUrl)).toEqual(["https://t.test/auth/callback", "https://t.test/auth/google/callback"]);
    expect(g.intro).toContain("the COOKIE_SECRET secret and a sign-in provider");
  });
  it("links SELF_HOSTING.md on GitHub and GitLab, and any other host's repository as given", () => {
    expect(selfHostingDocsUrl("https://github.com/a/b/")).toBe("https://github.com/a/b/blob/main/SELF_HOSTING.md#first-run");
    expect(selfHostingDocsUrl("https://gitlab.com/a/b")).toBe("https://gitlab.com/a/b/-/blob/main/SELF_HOSTING.md#first-run");
    expect(selfHostingDocsUrl("https://git.acme.test/trov")).toBe("https://git.acme.test/trov");
  });
});
