// The SPA lives at /<slug>/: the Worker answers a GET for /<slug> or /<slug>/ — a valid org slug that
// is not reserved — with the app shell (web/app.html, asked for at its clean path /app), fetched from
// the assets binding by name (docs/history/canopy-multitenancy.md §11), never with a session gate's 401 — and never
// indexed. The old /o/<slug>/… redirects there. An address no route answers is the 404 page.
import { describe, it, expect } from "vitest";
import { env, createExecutionContext } from "cloudflare:test";
import worker from "../src/index";
import { app } from "../src/routes";
import { ORG_SLUG_RE, RESERVED_ORG_SLUGS } from "@shared/orgs";
import { APP_SHELL_PATH } from "@shared/site-pages";

function withAssets(handler: (path: string) => Response): { env: typeof env; asked: string[] } {
  const asked: string[] = [];
  const ASSETS = { fetch: async (req: Request) => { const p = new URL(req.url).pathname; asked.push(p); return handler(p); } } as unknown as Fetcher;
  return { env: { ...env, ASSETS }, asked };
}
const shell = () => new Response("<!doctype html><div id=\"app\"></div>", { status: 200, headers: { "content-type": "text/html" } });
const get = (path: string, e: typeof env, method = "GET") => worker.fetch(new Request(`https://trov.test${path}`, { method }), e, createExecutionContext());

describe("GET /<slug>/ is the SPA shell", () => {
  it("answers /<slug>/ and /<slug> with the app shell, signed out and never indexed — and nothing deeper", async () => {
    for (const path of ["/acme/", "/acme", "/Acme/", "/mossgrove/?github=connected"]) {
      const a = withAssets(shell);
      const res = await get(path, a.env);
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain('id="app"');
      expect(res.headers.get("x-robots-tag"), path).toBe("noindex");
      expect(a.asked).toEqual([APP_SHELL_PATH]);
    }
    const a = withAssets(shell);
    const deeper = await get("/acme/anything/else", a.env); // not a page: the route lives in the hash
    expect(deeper.status).toBe(404);
    expect(a.asked).not.toContain(APP_SHELL_PATH);
  });

  it("the old address /o/<slug>/… redirects for good to /<slug>/, keeping the query; a bad slug does not", async () => {
    const a = withAssets(shell);
    for (const [from, to] of [["/o/acme/", "/acme/"], ["/o/acme", "/acme/"], ["/o/Acme/anything/else", "/acme/"], ["/o/acme/?github=connected", "/acme/?github=connected"]]) {
      const res = await get(from, a.env);
      expect(res.status, from).toBe(301);
      expect(res.headers.get("location"), from).toBe(`https://trov.test${to}`);
    }
    expect((await get("/o/", a.env)).status).toBe(404);
    expect((await get("/o/api/", a.env)).status).toBe(404); // a reserved name was never an org
    expect((await get("/o/acme/", a.env, "POST")).status).toBe(404);
    expect(a.asked).not.toContain(APP_SHELL_PATH);
  });

  it("an org can never shadow a route: every first path segment the app answers on is a reserved slug", async () => {
    const missing = new Set<string>();
    for (const r of app.routes) {
      const first = r.path.split("/")[1] ?? "";
      if (ORG_SLUG_RE.test(first) && !RESERVED_ORG_SLUGS.includes(first)) missing.add(first);
    }
    expect([...missing].sort(), "add these to RESERVED_ORG_SLUGS (shared/orgs.ts)").toEqual([]);
    // …so a reserved first segment still reaches the app — the route that answers it (/docs is the
    // public docs' redirect), the 404 page where none does (the old cut-over aliases among them) — never the shell.
    const a = withAssets(shell);
    expect((await get("/docs", a.env)).status).toBe(302);
    for (const path of ["/feed", "/roadmap", "/search", "/tickets", "/me", "/sync", "/repo", "/api", "/auth", "/billing", "/help", "/guide"]) expect((await get(path, a.env)).status, path).toBe(404);
    expect(a.asked).not.toContain(APP_SHELL_PATH);
  });

  it("answers /platform (the superadmin's area, outside any org) with the same shell — and nothing that merely starts with it", async () => {
    for (const path of ["/platform", "/platform/", "/platform/anything"]) {
      const a = withAssets(shell);
      const res = await get(path, a.env);
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain('id="app"');
      expect(res.headers.get("x-robots-tag"), path).toBe("noindex");
      expect(a.asked).toEqual([APP_SHELL_PATH]);
    }
    const a = withAssets(shell);
    expect((await get("/platform/", a.env, "POST")).status).toBe(404); // no route takes a POST there
    expect((await get("/api/platform/orgs", a.env)).status).toBe(401); // the data stays behind the session (and the superadmin check)
    expect(a.asked).toEqual([]);
  });

  it("answers /demo and /demo/ with the same shell for everyone, signed in or not, and nothing under it", async () => {
    for (const path of ["/demo", "/demo/", "/demo/?utm_source=hn"]) for (const cookie of ["", "session=someone.signature"]) {
      const a = withAssets(shell);
      const res = await worker.fetch(new Request(`https://trov.test${path}`, { headers: cookie ? { cookie } : {} }), a.env, createExecutionContext());
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain('id="app"');
      expect(res.headers.get("x-robots-tag"), path).toBe("noindex");
      expect(res.headers.get("set-cookie"), path).toBeNull();
      expect(a.asked).toEqual([APP_SHELL_PATH]);
    }
    const a = withAssets(shell);
    for (const path of ["/demo/anything", "/demo/api/feed"]) expect((await get(path, a.env)).status, path).toBe(404);
    expect((await get("/demo/", a.env, "POST")).status).toBe(404);
    expect(RESERVED_ORG_SLUGS).toContain("demo"); // no organization can be behind it
    expect((await get("/api/o/demo/me", a.env)).status).toBe(401);
  });

  it("follows one redirect of the assets binding's, so the URL in the browser stays", async () => {
    const a = withAssets((p) => (p === APP_SHELL_PATH ? new Response(null, { status: 307, headers: { location: "/app/" } }) : shell()));
    const res = await get("/acme/", a.env);
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(a.asked).toEqual([APP_SHELL_PATH, "/app/"]);
  });

  it("is GET / HEAD only: a POST there is no page (404), and the org API still meets the session gate", async () => {
    const a = withAssets(shell);
    expect((await get("/acme/", a.env, "POST")).status).toBe(404);
    expect((await get("/api/o/acme/me", a.env)).status).toBe(401);
    expect((await get("/orgs", a.env)).status).toBe(404); // the API is /api/orgs; /orgs is no route
    expect(a.asked).not.toContain(APP_SHELL_PATH);
    expect((await get("/acme/", a.env, "HEAD")).status).toBe(200);
  });
});
