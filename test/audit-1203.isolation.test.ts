/**
 * Security audit 1203, phase 3: isolation matrix coverage gaps (docs/security/audit-1203/phase-3-isolation-gaps.md).
 *
 * Each finding's test asserts the SECURE behaviour. It was an `it.fails` while the finding was open and became a
 * plain `it` with its fix (branch sec/fix-audit-1203; docs/security/audit-1203/FIXES.md). Setup runs inside
 * `arrange()`, which rethrows: a broken harness fails the test and is never mistaken for a fixed finding.
 *
 * The plain `it` tests below the findings are PINS for routes the isolation matrix (test/isolation.http.test.ts)
 * names but probes with an id that names nothing in org A (its fixture has no sandbox and no sandbox profile), so
 * the matrix row proves the gate and nothing about the row lookup.
 *
 * Nothing here leaves the test Worker: every request goes through `app.request` with the test env.
 */
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { app } from "../src/routes";
import type { Env } from "../src/env";
import { buildTrovMcpServer } from "../src/mcp";
import { getRepoDashboard } from "../src/tools/repo";
import { putSnapshot } from "../src/repo/store";
import { HANDLE_COLUMNS, renamePerson } from "../src/auth/persons";
import { deleteAccount } from "../src/deletion/person";
import { cookieFor, seedPerson } from "./helpers/persons";
import { ENVS } from "./helpers/repo";
import { ORG_A, ORG_B, bearerCtx, ensureMember, platformCtx, systemCtx, tenantCtx } from "./helpers/tenant";

const e = env as unknown as Env;
const OWNER_A = "AndresL230"; // the seed's owner of SaplingLearn (scripts/seed/reset.mjs)
const T = "2026-09-19T12:00:00.000Z";
const NOW = Date.parse("2026-09-20T12:00:00Z");
const REPO = "acme/widgets";
const CANARY = "CANARY_A";

async function arrange<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch (err) {
    console.error("audit-1203 setup failed:", err instanceof Error ? err.stack : String(err));
    throw err; // the findings are plain tests now: a broken setup must fail the test, not pass it
  }
}
const must = (cond: unknown, what: string): void => { if (!cond) throw new Error(`setup: ${what}`); };

interface Sent { status: number; text: string }
async function call(cookie: string, method: string, path: string, body?: unknown): Promise<Sent> {
  const res = await app.request(path, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env);
  return { status: res.status, text: await res.text() };
}
const one = <R>(sql: string, ...params: unknown[]): Promise<R | null> => env.DB.prepare(sql).bind(...params).first<R>();

// ── findings (fixed) ────────────────────────────────────────────────────────────

describe("AUD-T3 findings, fixed (each asserts the secure behaviour)", () => {
  // src/tools/repo.ts:153-155 (`personsByLogin`) and src/repo/releases.ts:229 (`handlesOf`) read `org_login_map`
  // with NO membership join, unlike `resolvePersonForLogin` (src/auth/persons.ts:91-94), whose own comment says
  // "A mapped person who has since left the org reads as unmapped". `removeMember` (src/orgs/repo.ts:364-379) leaves
  // the map row. So the org a person LEFT keeps reading that person's CURRENT global profile (handle, name, colour).
  it("AUD-T3-01: a person who has left an org is no longer named on its Repo dashboard (the org's login map stops resolving to a non-member)", async () => {
    const r = await arrange(async () => {
      const owner = await cookieFor(OWNER_A);
      const leaver = await cookieFor("leaver", { name: "Leaver While Member" }); // a member of A
      // An unmatched login raised in A, mapped to the member through the real admin route.
      await env.DB.prepare(`INSERT INTO identity_tasks (org_id, login, first_seen, status) VALUES (?, 'leaver-alt', ?, 'pending')`).bind(ORG_A, T).run();
      const mapped = await call(owner, "POST", "/api/o/saplinglearn/identity-tasks/leaver-alt/map", { person: "leaver" });
      must(mapped.status === 200, `map the login: ${mapped.status} ${mapped.text}`);
      // A pull request by that login, captured in A.
      await env.DB.prepare(
        `INSERT INTO repo_events (org_id, repo, semantic_key, kind, number, state, actor_login, title, raw, provenance, occurred_at, recorded_at)
         VALUES (?, ?, 'gh:prs:91:opened', 'pr', 91, 'review', 'leaver-alt', 'By the leaver', '{}', 'webhook', ?, ?)`).bind(ORG_A, REPO, T, T).run();
      await putSnapshot(systemCtx(ORG_A), "prs_reconciled", { at: T }, T);
      const authorSeenByA = async () => {
        const prs = (await getRepoDashboard(await tenantCtx(OWNER_A), REPO, NOW, ENVS)).prs;
        must(prs.status === "ok", "the PR list is readable");
        if (prs.status !== "ok") return null;
        return prs.data.rows.find((row) => row.author.login === "leaver-alt")?.author ?? null;
      };
      const before = await authorSeenByA();
      must(before?.handle === "leaver" && before.name === "Leaver While Member", `control: while a member, the login names them (${JSON.stringify(before)})`);
      // They are removed from A (the real route), then change their own name: a person-level act, in no org.
      const removed = await call(owner, "DELETE", "/api/o/saplinglearn/members/leaver");
      must(removed.status === 200, `remove the member: ${removed.status} ${removed.text}`);
      must((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = 'leaver'`))!.n === 0, "the leaver is in no org");
      const renamed = await call(leaver, "PUT", "/auth/me", { name: "Private After Leaving" });
      must(renamed.status === 200, `the leaver renames themselves: ${renamed.status} ${renamed.text}`);
      return { after: await authorSeenByA() };
    });
    expect(r, "the setup ran (a plain test must not pass on a setup that threw)").not.toBeNull();
    if (!r) return;
    // SECURE: a non-member is a bare GitHub login to this org, as for any stranger (test/isolation.repo-people.test.ts).
    expect(`handle=${r.after?.handle} name=${r.after?.name}`).toBe("handle=null name=null");
  });

  // src/auth/persons.ts:261-356: `HANDLE_COLUMNS` lists `artifact_upload_tokens.principal` and
  // `handoff_upload_tokens.principal` but neither `doc_images.uploaded_by` nor `doc_image_upload_tokens.principal`
  // (written at src/tools/doc-images.ts:58 and :103, src/imports/runs.ts:375). Invariant 10: every `*_by` column is a
  // handle and must be listed so a rename rewrites it; invariant 11: a deleted account's handle becomes the tombstone.
  it("AUD-T3-02: a rename carries the uploader of a doc image (doc_images.uploaded_by, doc_image_upload_tokens.principal are in HANDLE_COLUMNS)", async () => {
    const r = await arrange(async () => {
      await seedPerson("img-author");
      await env.DB.prepare(`INSERT INTO doc_images (org_id, sha256, content_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, 'image/png', 10, 'img-author', ?)`).bind(ORG_A, "a".repeat(64), T).run();
      await env.DB.prepare(`INSERT INTO doc_image_upload_tokens (org_id, token_hash, principal, sha256, size_bytes, content_type, expires_at, used_at, created_at) VALUES (?, 'audit-hash', 'img-author', ?, 10, 'image/png', ?, NULL, ?)`)
        .bind(ORG_A, "b".repeat(64), "2099-01-01T00:00:00.000Z", T).run();
      const res = await renamePerson(platformCtx(), "img-author", "img-renamed");
      must(res.ok, `the rename: ${JSON.stringify(res)}`);
      must((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = 'img-renamed'`))!.n === 1, "control: a listed column followed the rename");
      return {
        listed: HANDLE_COLUMNS.filter(([t]) => t === "doc_images" || t === "doc_image_upload_tokens").map(([t, c]) => `${t}.${c}`),
        image: (await one<{ uploaded_by: string }>(`SELECT uploaded_by FROM doc_images WHERE org_id = ? AND sha256 = ?`, ORG_A, "a".repeat(64)))!.uploaded_by,
        token: (await one<{ principal: string }>(`SELECT principal FROM doc_image_upload_tokens WHERE token_hash = 'audit-hash'`))!.principal,
      };
    });
    expect(r, "the setup ran (a plain test must not pass on a setup that threw)").not.toBeNull();
    if (!r) return;
    expect(`uploaded_by=${r.image} principal=${r.token} listed=${r.listed.length}`).toBe("uploaded_by=img-renamed principal=img-renamed listed=2");
  });

  it("AUD-T3-02: a deleted account's handle is left in no row (doc_images.uploaded_by names the tombstone, like every other handle column)", async () => {
    const r = await arrange(async () => {
      await seedPerson("img-gone");
      await env.DB.prepare(`INSERT INTO doc_images (org_id, sha256, content_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, 'image/png', 10, 'img-gone', ?)`).bind(ORG_A, "c".repeat(64), T).run();
      // A listed column beside it, as the control: the feed line they wrote.
      await env.DB.prepare(`INSERT INTO feed (org_id, author, summary, body, created_at) VALUES (?, 'img-gone', 's', 'b', ?)`).bind(ORG_A, T).run();
      await deleteAccount(e, platformCtx("img-gone"), "img-gone", { by: "self", actor: "img-gone" });
      must((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM persons WHERE handle = 'img-gone'`))!.n === 0, "the account is gone");
      must((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM feed WHERE org_id = ? AND author = 'img-gone'`, ORG_A))!.n === 0, "control: a listed column names the tombstone");
      return { stillNamed: (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM doc_images WHERE uploaded_by = 'img-gone'`))!.n };
    });
    expect(r, "the setup ran (a plain test must not pass on a setup that threw)").not.toBeNull();
    if (!r) return;
    expect(r.stillNamed).toBe(0);
  });
});

// ── pins: routes the matrix names but probes with nothing behind the id ───────

describe("verified: Monitor › Sandboxes and Org settings › Sandboxes (0090, added Nov 27) with real rows in org A", () => {
  async function seedSandboxesOfA(): Promise<void> {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO sandbox_profiles (org_id, key, name, description, repo, setup, start_cmd, env, created_by, created_at, updated_by, updated_at)
                      VALUES (?, 'canary-prof', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(ORG_A, `${CANARY} profile`, `${CANARY} description`, `canary-a/${CANARY}-repo`, JSON.stringify([`echo ${CANARY}`]), `run ${CANARY}`, JSON.stringify({ [`${CANARY}_VAR`]: "x" }), OWNER_A, T, OWNER_A, T),
      env.DB.prepare(`INSERT INTO org_sandboxes (org_id, sandbox_id, created_by, created_at, name, profile_key, boot_state, boot_detail) VALUES (?, 'sb-canary-a', ?, ?, ?, 'canary-prof', 'ready', ?)`)
        .bind(ORG_A, OWNER_A, new Date().toISOString(), `${CANARY}-box`, `${CANARY} boot detail`),
      env.DB.prepare(`INSERT INTO sandbox_events (org_id, sandbox_id, at, actor, source, tool, subject, result, output) VALUES (?, 'sb-canary-a', ?, ?, 'agent', 'sandbox_exec', ?, ?, ?)`)
        .bind(ORG_A, new Date().toISOString(), OWNER_A, `echo ${CANARY}`, `${CANARY} result`, `${CANARY} output`),
    ]);
  }
  const profileOfA = () => one<{ name: string; deleted_at: string | null; updated_by: string }>(`SELECT name, deleted_at, updated_by FROM sandbox_profiles WHERE org_id = ? AND key = 'canary-prof'`, ORG_A);

  it("a member and an owner of B read nothing of A's sandboxes, events or profiles; A's own owner does", async () => {
    await seedSandboxesOfA();
    await ensureMember("bob", "member", ORG_B);
    await ensureMember("boss", "owner", ORG_B);
    const ownerA = await cookieFor(OWNER_A);
    for (const path of ["/sandboxes", "/sandbox-settings"]) {
      const own = await call(ownerA, "GET", `/api/o/saplinglearn${path}`);
      expect([own.status, own.text.includes(CANARY)], `control: A's owner GET ${path}`).toEqual([200, true]);
      for (const who of ["bob", "boss"]) {
        const cookie = await cookieFor(who, { member: false });
        const theirs = await call(cookie, "GET", `/api/o/acme${path}`);
        expect([theirs.status, theirs.text.includes(CANARY), theirs.text.includes("sb-canary-a")], `${who} GET /api/o/acme${path}`).toEqual([200, false, false]);
        expect((await call(cookie, "GET", `/api/o/saplinglearn${path}`)).status, `${who} under A's slug`).toBe(404);
      }
    }
  });

  it("B's owner cannot delete, replace or re-rule A's profile by its key: the write lands in B or nowhere", async () => {
    await seedSandboxesOfA();
    await ensureMember("boss", "owner", ORG_B);
    const boss = await cookieFor("boss", { member: false });
    const before = await profileOfA();
    const rulesBefore = await one<{ a: number; p: number }>(`SELECT sandbox_members_act AS a, sandbox_public AS p FROM orgs WHERE id = ?`, ORG_A);

    // A's key names no profile of B's: 404, and A's row is not soft-deleted.
    expect((await call(boss, "DELETE", "/api/o/acme/sandbox-profiles/canary-prof")).status).toBe(404);
    expect(await profileOfA()).toEqual(before);
    // The same key written under B makes B's OWN profile; A's keeps its name and its last editor.
    const put = await call(boss, "PUT", "/api/o/acme/sandbox-profiles/canary-prof", { name: "Hijack", setup: ["echo hijacked"] });
    expect(put.status, put.text).toBe(201);
    expect(put.text.includes(CANARY)).toBe(false);
    expect(await profileOfA()).toEqual(before);
    expect(await one<{ name: string }>(`SELECT name FROM sandbox_profiles WHERE org_id = ? AND key = 'canary-prof'`, ORG_B)).toEqual({ name: "Hijack" });
    // …and deleting it again removes B's only.
    expect((await call(boss, "DELETE", "/api/o/acme/sandbox-profiles/canary-prof")).status).toBe(200);
    expect(await profileOfA()).toEqual(before);
    // The rules are columns on `orgs`: B's write moves B's row only.
    expect((await call(boss, "PUT", "/api/o/acme/sandbox-settings/rules", { members_act: false, public_previews: true })).status).toBe(200);
    expect(await one(`SELECT sandbox_members_act AS a, sandbox_public AS p FROM orgs WHERE id = ?`, ORG_A)).toEqual(rulesBefore);
    expect(await one(`SELECT sandbox_members_act AS a, sandbox_public AS p FROM orgs WHERE id = ?`, ORG_B)).toEqual({ a: 0, p: 1 });
    // A's sandbox by id through B's slug: the row lookup's 404 (the runner is never asked: test/audit-1203.sandboxes.test.ts).
    for (const [method, suffix, body] of [["POST", "/start", {}], ["POST", "/stop", {}], ["POST", "/preview", { port: 3000 }], ["DELETE", "", undefined]] as const) {
      expect((await call(boss, method, `/api/o/acme/sandboxes/sb-canary-a${suffix}`, body)).status, `${method} ${suffix}`).toBe(404);
    }
    expect(await one<{ deleted_at: string | null }>(`SELECT deleted_at FROM org_sandboxes WHERE org_id = ? AND sandbox_id = 'sb-canary-a'`, ORG_A)).toEqual({ deleted_at: null });
  });

  // test/isolation.mcp.test.ts builds its server WITHOUT `sandboxes: true`, so none of the 15 `sandbox_*` tools is in the
  // MCP matrix. test/sandboxes.test.ts:221 pins six of them against another org's id; this pins all 12 by-id tools (by
  // id and by name), the profile list and a create from another org's profile key. The runner here only counts calls.
  it("MCP: every sandbox_* tool that takes a sandbox answers not_found for A's sandbox under a B connection, and the runner is never asked", async () => {
    await seedSandboxesOfA();
    await env.DB.prepare(`UPDATE orgs SET plan_overrides = '{"sandboxes":2}' WHERE id = ?`).bind(ORG_B).run();
    const asked: string[] = [];
    const counting = { fetch: async (input: RequestInfo | URL) => { asked.push(String(input instanceof Request ? input.url : input)); return Response.json({ error: "unavailable" }, { status: 503 }); } };
    const withRunner = { ...e, SANDBOX: counting as unknown as Env["SANDBOX"] };
    const ctx = await bearerCtx("boss", "owner", undefined, ORG_B);
    expect(ctx.orgId).toBe(ORG_B);
    const server = buildTrovMcpServer(withRunner, ctx, { origin: "https://trov.test", orgSlug: null, sandboxes: true });
    const client = new Client({ name: "audit-1203", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
      return { isError: !!res.isError, text: res.content.map((c) => c.text).join("\n") };
    };
    try {
      const listed = (await client.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("sandbox_")).sort();
      const BY_ID = ["sandbox_configure", "sandbox_delete", "sandbox_exec", "sandbox_get", "sandbox_list_files", "sandbox_logs", "sandbox_preview_url",
        "sandbox_read_file", "sandbox_run_background", "sandbox_start", "sandbox_stop", "sandbox_write_file"];
      expect(listed).toEqual([...BY_ID, "sandbox_create", "sandbox_list", "sandbox_list_profiles"].sort());
      for (const ref of ["sb-canary-a", `${CANARY}-box`]) {
        for (const name of BY_ID) {
          const r = await call(name, { sandbox: ref, command: "id", command_id: "c1", path: "/etc/passwd", content: "x", port: 3000, auto_stop_minutes: 30 });
          expect([r.isError, (JSON.parse(r.text) as { code?: string }).code], `${name} ${ref}`).toEqual([true, "not_found"]);
        }
      }
      expect(asked, "no by-id tool reached the runner").toEqual([]);
      // A's profile key is no profile of B's: the list is B's own (empty), and a create from it is refused before the runner.
      const profiles = await call("sandbox_list_profiles");
      expect([profiles.isError, profiles.text.includes(CANARY), profiles.text.includes("canary-prof")]).toEqual([false, false, false]);
      const made = await call("sandbox_create", { profile: "canary-prof" });
      expect([made.isError, (JSON.parse(made.text) as { code?: string }).code, made.text.includes(CANARY)]).toEqual([true, "not_found", false]);
      expect(asked, "a create from another org's profile key never reached the runner").toEqual([]);
      // sandbox_list asks the runner (as org B: test/audit-1203.sandboxes.test.ts pins the label) and shows nothing of A's rows.
      const list = await call("sandbox_list");
      expect([list.text.includes(CANARY), list.text.includes("sb-canary-a")]).toEqual([false, false]);
    } finally {
      await client.close();
      await server.close();
    }
    expect(await one<{ deleted_at: string | null; boot_state: string }>(`SELECT deleted_at, boot_state FROM org_sandboxes WHERE org_id = ? AND sandbox_id = 'sb-canary-a'`, ORG_A)).toEqual({ deleted_at: null, boot_state: "ready" });
    expect((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM sandbox_events WHERE org_id = ?`, ORG_B))!.n).toBe(0);
  });
});
