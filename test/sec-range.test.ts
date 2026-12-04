// The security range's personas (scripts/sec-range/personas.mjs; docs/architecture/security-range.md), run through
// `env.DB` — the same statements `pnpm run sec:up` applies to the range's local D1 through wrangler:
//   • they load on top of the dev seed and again on top of themselves;
//   • every persona is who the range says it is: the session signs it in, and each boundary answers as the range's
//     live checks (scripts/sec-range/check.mjs) expect — so a change that breaks the range fails here first;
//   • the range's scripts never reach a remote database, and the fake Daytona never starts by accident.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { app } from "../src/routes";
import { hmacSeal } from "../src/auth/crypto";
import { resolveBearerTenant } from "../src/data/bearer";
import { loadScenarios, orgTablesInOrder, ORG_TABLES_SQL, type SeedDb } from "../scripts/seed/scenarios.mjs";
import { CANARY, RIVAL_CANARY, PERSONAS, RIVAL_ORG, VICTIM_ORG, mintCredentials, secRangeStatements, type PersonaCredential } from "../scripts/sec-range/personas.mjs";

const db: SeedDb = {
  query: async (sqls) => Promise.all(sqls.map(async (s) => (await env.DB.prepare(s).all<Record<string, unknown>>()).results)),
  apply: async (_label, statements) => {
    for (let i = 0; i < statements.length; i += 40) await env.DB.batch(statements.slice(i, i + 40).map((s) => env.DB.prepare(s)));
  },
};
const NOW = new Date();
const count = async (sql: string, ...p: unknown[]) => Number((await env.DB.prepare(sql).bind(...p).first<{ n: number }>())?.n ?? 0);

/** The range's rows over the scenarios it stands on. `tag` makes each call's credentials distinct. */
async function loadRange(tag: string): Promise<Record<string, PersonaCredential>> {
  let n = 0;
  const credentials = mintCredentials((bytes) => `${tag}${n++}`.padEnd(bytes, "x"));
  const tables = orgTablesInOrder((await db.query(ORG_TABLES_SQL))[0]);
  await db.apply("sec-range", secRangeStatements({ now: NOW, tables, credentials }));
  return credentials;
}
const cookie = async (c: PersonaCredential) => `session=${await hmacSeal(c.session_id, env.COOKIE_SECRET)}`;
const get = async (c: PersonaCredential, path: string) => app.request(path, { headers: { cookie: await cookie(c) } }, env);
const bearer = (raw: string) => new Request("https://trov.test/mcp", { method: "POST", headers: { authorization: `Bearer ${raw}` } });

describe("the security range's personas", () => {
  it("load on top of the dev seed, and again on top of themselves", async () => {
    await loadScenarios(db, ["team", "free-at-cap", "pro"], { now: NOW });
    await loadRange("a");
    const before = await count(`SELECT COUNT(*) AS n FROM tickets WHERE org_id IN (?, ?)`, VICTIM_ORG.id, RIVAL_ORG.id);
    const creds = await loadRange("b");
    expect(await count(`SELECT COUNT(*) AS n FROM tickets WHERE org_id IN (?, ?)`, VICTIM_ORG.id, RIVAL_ORG.id)).toBe(before);
    // One session per persona and one token per (persona, org): the first load's credentials are gone.
    expect(await count(`SELECT COUNT(*) AS n FROM sessions WHERE id LIKE 'secrange-%'`)).toBe(PERSONAS.length);
    expect(await count(`SELECT COUNT(*) AS n FROM mcp_tokens WHERE token_hint = 'sec~'`)).toBe(PERSONAS.reduce((n, p) => n + p.orgs.length, 0));
    expect(Object.keys(creds).sort()).toEqual(PERSONAS.map((p) => p.key).sort());
  });

  it("each persona is who the range says: the victim reads the canary, everyone outside gets the one 404", async () => {
    await loadScenarios(db, ["team", "free-at-cap", "pro"], { now: NOW });
    const c = await loadRange("c");
    for (const who of ["victim_owner", "victim_admin", "victim_member"]) {
      const res = await get(c[who], `/api/o/${VICTIM_ORG.slug}/tickets`);
      expect(res.status, who).toBe(200);
      expect(await res.text(), who).toContain(CANARY);
    }
    for (const who of ["outsider", "rival_member", "removed", "nobody", "superadmin", "free_owner"]) {
      for (const path of ["tickets", "tickets/90", "docs", "handoffs/90", "sandboxes", "sandbox-settings"]) {
        const res = await get(c[who], `/api/o/${VICTIM_ORG.slug}/${path}`);
        expect(res.status, `${who} ${path}`).toBe(404);
        expect(await res.text(), `${who} ${path}`).not.toContain(CANARY);
      }
    }
    // The rival holds the SAME ticket number and doc slug, with its own canary and never the victim's.
    const own = await (await get(c.outsider, `/api/o/${RIVAL_ORG.slug}/tickets/90`)).text();
    expect(own).toContain(RIVAL_CANARY);
    expect(own).not.toContain(CANARY);
  });

  it("the leftover token is refused, and every other token acts only in its own org", async () => {
    await loadScenarios(db, ["team", "free-at-cap", "pro"], { now: NOW });
    const c = await loadRange("d");
    expect(await count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = 'sec-removed'`)).toBe(0);
    expect(await resolveBearerTenant(env, bearer(c.removed.tokens[0].token))).toEqual({ ok: false, reason: "unauthorized" });
    for (const p of PERSONAS.filter((x) => !x.leftover)) {
      for (const t of c[p.key].tokens) {
        expect(await resolveBearerTenant(env, bearer(t.token)), `${p.key} in ${t.org}`).toMatchObject({ ok: true, ctx: { orgId: t.org_id, userId: p.handle, via: "bearer" } });
      }
    }
    // Both Pro orgs have sandboxes on (the range's sandbox checks need them); the superadmin is in no org.
    expect(await count(`SELECT COUNT(*) AS n FROM orgs WHERE id IN (?, ?) AND plan = 'team'`, VICTIM_ORG.id, RIVAL_ORG.id)).toBe(2);
    expect(await count(`SELECT COUNT(*) AS n FROM platform_admins WHERE person = 'sec-root'`)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id IN ('sec-root', 'sec-nobody')`)).toBe(0);
  });
});

describe("the range's scripts stay on this machine", () => {
  const SOURCES = import.meta.glob("../scripts/sec-range/*.mjs", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

  it("up.mjs refuses --remote before its first wrangler call, and blanks DEV_LOGIN", () => {
    const src = SOURCES["../scripts/sec-range/up.mjs"];
    const guard = src.search(/if \(argv\.includes\("--remote"\)\) \{\s*console\.error\([^\n]*\);\s*process\.exit\(1\);/);
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(src.search(/execFileSync\(|localD1\(|spawn\(/));
    // No DEV_LOGIN: a request with no session must be refused as in production (src/auth/principal.ts `sessionGate`).
    expect(src).toMatch(/const BLANK = \["DEV_LOGIN"/);
    // Nothing it runs names production (the comments do, to say so).
    expect(src.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")).not.toMatch(/trov\.dev/);
  });

  it("every wrangler d1 / r2 call is --local, none names --remote, and none deploys", () => {
    for (const [path, src] of Object.entries(SOURCES)) {
      for (const line of src.split("\n").filter((l) => !/^\s*(\/\/|\*)/.test(l))) {
        if (/["']wrangler["']/.test(line) && /["'](d1|r2)["']/.test(line)) expect(/--local/.test(line), `${path}: ${line.trim()}`).toBe(true);
        if (/--remote/.test(line)) expect(/includes\("--remote"\)|refusing --remote/.test(line), `${path}: ${line.trim()}`).toBe(true);
        expect(/["']deploy["']/.test(line), `${path}: ${line.trim()}`).toBe(false);
      }
    }
  });

  it("every Daytona host the runner can be pointed at is pointed at the fake, so a range never asks the real one", async () => {
    const runner = (await import("../workers/sandbox/src/index.ts?raw")).default as string;
    const hosts = [...runner.matchAll(/\b(DAYTONA_[A-Z_]*URL)\?: string/g)].map((m) => m[1]);
    expect(hosts).toContain("DAYTONA_API_URL");
    const up = SOURCES["../scripts/sec-range/up.mjs"];
    for (const name of hosts) expect(up, name).toMatch(new RegExp(`${name}: \`http://127\\.0\\.0\\.1:\\$\\{DAYTONA_PORT\\}/`));
  });

  it("the fake Daytona listens on loopback only and refuses to start outside a range", () => {
    const src = SOURCES["../scripts/sec-range/fake-daytona.mjs"];
    expect(src).toMatch(/process\.env\.SEC_RANGE !== "1"/);
    expect(src).toMatch(/const HOST = "127\.0\.0\.1"/);
    expect(src).toMatch(/server\.listen\(PORT, HOST/);
  });
});
