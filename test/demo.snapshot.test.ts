// The committed recording behind /demo/ (web/src/demo-data/, web/public/demo/files/; docs/architecture/demo.md): it
// names only made-up people and example addresses, and every request it answers is still one the Worker has.
import { describe, expect, it } from "vitest";
import { isAppRoute } from "../src/routes";
import { snapshotProblems } from "../scripts/demo/check.mjs";

const strip = (all: Record<string, unknown>, dir: string): Record<string, string> => Object.fromEntries(Object.entries(all).map(([k, v]) => [k.slice(k.indexOf(dir) + dir.length), v as string]));
const data = strip(import.meta.glob("../web/src/demo-data/*.json", { query: "?raw", import: "default", eager: true }), "demo-data/");
const files = strip(import.meta.glob("../web/public/demo/files/*.{svg,html}", { query: "?raw", import: "default", eager: true }), "files/");
const parts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k.replace(".json", ""), JSON.parse(v) as Record<string, unknown>]));
const core = parts.core as Record<string, unknown> & { "@index": Record<string, string>; "@files": Record<string, string> };

describe("the demo's recording", () => {
  it("holds no address outside the example domains, no key, no seed handle and no real name", () => {
    expect(Object.keys(data).length).toBeGreaterThan(5);
    expect(snapshotProblems({ ...data, ...files })).toEqual([]);
  });

  it("the check itself finds what it is for", () => {
    for (const bad of ["mail someone@gmail.com now", "trov_mcp_abc123", "ghp_0123456789abcdef", "sk-ant-api03-aaaaaaaaaaaaaaaaaaaa", "\"handle\":\"AnyaL512\"", "org_saplinglearn", "http://127.0.0.1:8793/x", "-----BEGIN PRIVATE KEY-----", "\"at\":1766444400000,"]) expect(snapshotProblems({ x: bad }), bad).not.toEqual([]);
    for (const fine of ["security@mossgrove.example", "priya@example.com", "docs@team.example.org", "\"size\":33071,"]) expect(snapshotProblems({ x: fine }), fine).toEqual([]);
  });

  it("every recorded read is still a route of the app, under the demo's organization", () => {
    const gone: string[] = [];
    for (const [part, answers] of Object.entries(parts)) for (const key of Object.keys(answers)) {
      if (key.startsWith("@") || key === "/ask/peek") continue; // the recording's own keys; peek is a POST (below)
      const path = key.split("?")[0];
      if (!isAppRoute("GET", /^\/(?:api|auth)\//.test(path) ? path : `/api/o/demo${path}`)) gone.push(`${part}: ${key}`);
    }
    expect(gone, "rebuild the recording: pnpm run demo:build").toEqual([]);
    expect(isAppRoute("POST", "/api/o/demo/ask/peek")).toBe(true);
  });

  it("the index names the part each answer is in, and every file it points at is there", () => {
    for (const [key, part] of Object.entries(core["@index"])) expect(Object.keys(parts[part] ?? {}), key).toContain(key);
    const there = Object.keys(import.meta.glob("../web/public/demo/files/*")).map((k) => k.replace("../web/public", ""));
    for (const f of Object.values(core["@files"])) expect(there).toContain(f);
  });

  it("shows an ordinary member who runs nothing, and is small enough to open", () => {
    const me = core["/auth/me"] as { superadmin: boolean; digests_notice: boolean; orgs: { slug: string; role: string }[] };
    expect(me).toMatchObject({ superadmin: false, digests_notice: false, orgs: [{ slug: "demo", role: "member" }] });
    for (const admin of ["/integrations", "/invites", "/hosting", "/identity-tasks", "/notifications/outbox?limit=50"]) expect(core["@index"]).not.toHaveProperty([admin]);
    expect(data["core.json"].length).toBeLessThan(320_000); // about 45 KB gzipped today
    expect(Object.values(data).reduce((n, t) => n + t.length, 0)).toBeLessThan(2_000_000);
  });
});
