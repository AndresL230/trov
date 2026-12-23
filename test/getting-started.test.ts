/**
 * GET /getting-started (src/tools/getting-started.ts, shared/getting-started-core.ts): Home's list of the steps that make
 * Trov useful, each derived from a row this person or org really has here — a tool call that REACHED this org (not a
 * connection that was only allowed), a Feed entry their agent wrote, a verdict they gave. Closing it is per person, per org.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { platformCtx } from "./helpers/tenant";
import { app } from "../src/routes";
import { createSession } from "../src/auth/session";
import { hmacSeal } from "../src/auth/crypto";
import { createSampleOrg } from "../src/orgs/sample";
import { gettingStartedProgress, gettingStartedShows, type GettingStartedDTO, type GettingStartedKey } from "@shared/getting-started-core";

const ORG = "org_b", SLUG = "acme", NOW = "2026-12-23T08:00:00.000Z";
const q = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args).run();
async function req(who: string, path: string, body?: unknown, slug = SLUG): Promise<Response> {
  const { id } = await createSession(platformCtx(), who);
  const headers: Record<string, string> = { cookie: `session=${await hmacSeal(id, "test-cookie-secret")}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  return app.request(`/api/o/${slug}${path}`, { method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, { ...env, COOKIE_SECRET: "test-cookie-secret" });
}
const read = async (who: string, slug = SLUG) => (await (await req(who, "/getting-started", undefined, slug)).json()) as GettingStartedDTO;
const done = (d: GettingStartedDTO): GettingStartedKey[] => d.steps.filter((s) => s.done).map((s) => s.key);

beforeEach(async () => {
  await q(`DELETE FROM memberships WHERE org_id = ?`, ORG);
  await q(`INSERT INTO memberships (org_id, user_id, role, created_at, created_by) VALUES (?, 'melina', 'owner', ?, 'melina')`, ORG, NOW);
});

describe("GET /getting-started", () => {
  it("a new owner has every step to do; a member only their own; team is optional", async () => {
    const d = await read("melina");
    expect(d).toMatchObject({ sample: false, dismissed: false, agentConnected: false });
    expect(d.steps.map((s) => s.key)).toEqual(["repo", "history", "agent", "session", "review", "team"]);
    expect(done(d)).toEqual([]);
    expect(gettingStartedProgress(d)).toEqual({ done: 0, total: 5, complete: false, next: "repo" });
    await q(`INSERT INTO memberships (org_id, user_id, role, created_at, created_by) VALUES (?, 'sanneo', 'member', ?, 'melina')`, ORG, NOW);
    expect((await read("sanneo")).steps.map((s) => s.key)).toEqual(["agent", "session", "review"]);
    expect(done(await read("melina"))).toEqual(["team"]);
  });

  it("ticks the org's steps: a repository, then a sync that finished (a running or failed one is not history)", async () => {
    await q(`INSERT INTO org_repos (id, org_id, repo_full_name, is_primary, created_at, created_by) VALUES ('hook_gs', ?, 'acme/app', 1, ?, 'melina')`, ORG, NOW);
    for (const st of ["running", "failed"]) await q(`INSERT INTO sync_runs (org_id, repo, started_by, started_at, updated_at, status) VALUES (?, 'acme/app', 'melina', ?, ?, ?)`, ORG, NOW, NOW, st);
    expect(done(await read("melina"))).toEqual(["repo"]);
    await q(`INSERT INTO sync_runs (org_id, repo, started_by, started_at, updated_at, status) VALUES (?, 'acme/app', 'melina', ?, ?, 'partial')`, ORG, NOW, NOW);
    expect(done(await read("melina"))).toEqual(["repo", "history"]);
  });

  it("an allowed connection is connected, not done: the agent step is its first tool call HERE", async () => {
    await q(`INSERT INTO oauth_grants (id, org_id, person, client_id, client_name, created_at, mode) VALUES (900, ?, 'melina', 'c', 'Claude Code', ?, 'manual')`, ORG, NOW);
    expect(await read("melina")).toMatchObject({ agentConnected: true });
    const bump = (org: string, metric: string, actor = "melina") => q(`INSERT INTO org_usage_daily (org_id, day, metric, actor, count, last_at) VALUES (?, '2026-12-23', ?, ?, 1, ?)`, org, metric, actor, NOW);
    await bump(ORG, "mcp_request"); await bump("org_saplinglearn", "mcp_tool:query"); await bump(ORG, "mcp_tool:query", "sanneo");
    expect(done(await read("melina"))).toEqual([]);
    await bump(ORG, "mcp_tool:get_connection");
    expect(done(await read("melina"))).toEqual(["agent"]);
  });

  it("another organization's connection, or a revoked one, is not a connection here", async () => {
    await q(`INSERT INTO oauth_grants (id, org_id, person, client_id, client_name, created_at, mode) VALUES (901, 'org_saplinglearn', 'melina', 'c', 'x', ?, 'manual')`, NOW);
    await q(`INSERT INTO oauth_grants (id, org_id, person, client_id, client_name, created_at, mode, revoked_at) VALUES (902, ?, 'melina', 'c', 'x', ?, 'manual', ?)`, ORG, NOW, NOW);
    expect(await read("melina")).toMatchObject({ agentConnected: false });
  });

  it("a session is an entry their own agent wrote, never Trov's digest or a teammate's", async () => {
    const feed = (author: string, origin: string) => q(`INSERT INTO feed (org_id, author, summary, created_at, origin) VALUES (?, ?, 'x', ?, ?)`, ORG, author, NOW, origin);
    await feed("melina", "ai"); await feed("sanneo", "agent");
    expect(done(await read("melina"))).toEqual([]);
    await feed("melina", "agent");
    expect(done(await read("melina"))).toEqual(["agent", "session"]);
  });

  it("a handoff's own feed line is not a recorded session", async () => {
    await q(`INSERT INTO feed (org_id, author, summary, created_at, origin) VALUES (?, 'melina', 'melina left a handoff for anyone: #3 Finish it', ?, 'agent')`, ORG, NOW);
    expect(done(await read("melina"))).toEqual([]);
  });

  it("an archived organization is read-only, so it has no steps", async () => {
    await q(`UPDATE orgs SET archived_at = ? WHERE id = ?`, NOW, ORG);
    const d = await read("melina");
    await q(`UPDATE orgs SET archived_at = NULL WHERE id = ?`, ORG); // orgs is not re-seeded between tests
    expect(d.steps).toEqual([]);
    expect(gettingStartedShows(d)).toBe(false);
  });

  it("a verdict that went through ticks Review, once; a refused one does not", async () => {
    expect((await req("melina", "/adr/99999/ratify", {})).status).toBe(400);
    expect(done(await read("melina"))).toEqual([]);
    await q(`INSERT INTO adrs (id, org_id, title, context, decision, rationale, status, created_at, created_by) VALUES (990, ?, 'T', 'c', 'd', 'r', 'draft', ?, 'melina')`, ORG, NOW);
    expect((await req("melina", "/adr/990/ratify", {})).status).toBe(200);
    expect(done(await read("melina"))).toEqual(["review"]);
  });

  it("closing it is this person's, in this organization, and can be undone", async () => {
    await q(`INSERT INTO memberships (org_id, user_id, role, created_at, created_by) VALUES (?, 'sanneo', 'member', ?, 'melina')`, ORG, NOW);
    expect((await req("melina", "/getting-started/dismiss", { dismissed: "yes" })).status).toBe(400);
    expect((await req("melina", "/getting-started/dismiss", { dismissed: true })).status).toBe(200);
    const d = await read("melina");
    expect(d.dismissed).toBe(true);
    expect(gettingStartedShows(d)).toBe(false);
    expect((await read("sanneo")).dismissed).toBe(false);
    await req("melina", "/getting-started/dismiss", { dismissed: false });
    expect(gettingStartedShows(await read("melina"))).toBe(true);
  });

  it("a Sample workspace has no steps", async () => {
    const org = await createSampleOrg(platformCtx("melina"), "melina");
    const d = await read("melina", org.slug);
    expect(d).toMatchObject({ sample: true, steps: [] });
    expect(gettingStartedShows(d)).toBe(false);
  });
});
