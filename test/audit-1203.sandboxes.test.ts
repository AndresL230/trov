// Security audit 1203, phase 1: sandboxes (docs/security/audit-1203/phase-1-sandboxes.md).
//
// What is different from test/sandboxes.test.ts / test/sandbox-monitor.test.ts: the `SANDBOX` binding here is the
// REAL runner (workers/sandbox/src/index.ts `handle`) over an in-memory fake of Daytona's REST API, so a test sees
// what Trov and the runner do TOGETHER — what is uploaded into the VM, what an op relays back — and a fix on either
// side of the binding flips it. Nothing touches the network; every token below is an obviously fake string.
//
// An OPEN finding is `it.fails("AUD-T1-NN: <what should hold>")`: it asserts the SECURE behaviour, fails today, and
// turns the suite red the day the finding is fixed (delete `.fails` then). Each one does its arranging inside
// `arrange()`: if the SETUP breaks, the body returns early, the test "passes", and `it.fails` reports it — so an
// `it.fails` here can only be green because its last line, the security assertion, failed.
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildTrovMcpServer } from "../src/mcp";
import { app } from "../src/routes";
import type { Env } from "../src/env";
import type { TenantContext } from "../src/data/context";
import { setSecret } from "../src/data/secrets";
import { clearInstallationTokens } from "../src/github-app/api";
import { drainBoots } from "../src/sandboxes/boot";
import { takePendingBoots } from "../src/sandboxes/pending";
import { SANDBOXES_ROUTE, SANDBOX_PROFILES_ROUTE } from "@shared/sandboxes-core";
import { handle as runnerHandle } from "../workers/sandbox/src/index";
import { ORG_A, ORG_B, bearerCtx, ensureMember, tenantCtx } from "./helpers/tenant";
import { FIXTURE_ADMIN, cookieFor } from "./helpers/persons";
import { fakeApp, seedInstallation } from "./helpers/github-app";

const e = env as unknown as Env;

// ── a fake Daytona, and the real runner in front of it ───────────────────────

const API = "https://daytona.fake/api";
const PROXY = "https://proxy.fake/toolbox";
const RUNNER_ENV = { DAYTONA_API_KEY: "dtn_test", DAYTONA_API_URL: API };

interface ExecAnswer { exitCode: number; result: string }

function fakeDaytona() {
  const sandboxes = new Map<string, { id: string; name: string; state: string; public: boolean; labels: Record<string, string>; [k: string]: unknown }>();
  /** Every file the runner uploaded into a VM. */
  const uploads: { sandbox: string; path: string; text: string }[] = [];
  /** Every `process/execute` and session exec the runner sent. */
  const execs: { sandbox: string; command: string; session?: string }[] = [];
  /** Every create body Daytona received. */
  const created: Record<string, unknown>[] = [];
  const state = {
    /** How long Daytona takes to answer a create (a real one takes seconds). */
    createDelayMs: 0,
    /** What `process/execute` answers; undefined = the default below. */
    onExec: undefined as ((command: string, sandbox: string) => ExecAnswer | undefined) | undefined,
  };
  let seq = 0;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });

  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    if (new Headers(init.headers).get("Authorization") !== "Bearer dtn_test") return json({ message: "Unauthorized" }, 401);

    if (url.origin === new URL(API).origin) {
      const rest = url.pathname.replace(/^\/api/, "");
      if (rest === "/sandbox" && method === "POST") {
        if (state.createDelayMs) await new Promise((r) => setTimeout(r, state.createDelayMs));
        const id = `sb-${++seq}`;
        created.push(body);
        const sb = { id, name: id, state: "started", public: !!body.public, cpu: 1, memory: 1, disk: 3, labels: body.labels ?? {}, autoStopInterval: body.autoStopInterval, toolboxProxyUrl: PROXY };
        sandboxes.set(id, sb);
        return json(sb);
      }
      // The whole account, whatever `labels` asks: the runner's own filter is what keeps an org to its own.
      if (rest === "/sandbox" && method === "GET") return json({ items: [...sandboxes.values()], nextCursor: null });
      const m = rest.match(/^\/sandbox\/([^/]+)(\/.*)?$/);
      if (m) {
        const sb = sandboxes.get(decodeURIComponent(m[1]));
        if (!sb) return json({ message: "Sandbox not found" }, 404);
        const sub = m[2] ?? "";
        if (!sub && method === "GET") return json(sb);
        if (!sub && method === "DELETE") { sandboxes.delete(sb.id); return new Response(null, { status: 200 }); }
        if (sub === "/stop") { sb.state = "stopped"; return json(sb); }
        if (sub === "/start") { sb.state = "started"; return json(sb); }
        let mm;
        if ((mm = sub.match(/^\/ports\/(\d+)\/signed-preview-url$/))) return json({ url: `https://${mm[1]}-s-${sb.id}.proxy.fake` });
      }
      return json({ message: `no route ${method} ${url.pathname}` }, 404);
    }

    const t = url.pathname.match(/^\/toolbox\/([^/]+)(\/.*)$/);
    if (t) {
      const sandbox = decodeURIComponent(t[1]);
      const sub = t[2];
      if (sub === "/process/execute") {
        execs.push({ sandbox, command: body.command });
        const forced = state.onExec?.(body.command, sandbox);
        if (forced) return json(forced);
        if (body.command.includes('printf %s "$HOME"')) return json({ exitCode: 0, result: "/home/daytona" });
        return json({ exitCode: 0, result: "" });
      }
      if (sub === "/process/session" && method === "POST") return new Response(null, { status: 201 });
      let mm;
      if ((mm = sub.match(/^\/process\/session\/([^/]+)\/exec$/))) {
        execs.push({ sandbox, command: body.command, session: decodeURIComponent(mm[1]) });
        return json({ cmdId: `cmd-${++seq}` });
      }
      if (sub === "/files/upload-v2") {
        const f = (body as FormData).get("file") as unknown as Blob;
        uploads.push({ sandbox, path: url.searchParams.get("path")!, text: await f.text() });
        return json({});
      }
    }
    return json({ message: `no route ${method} ${url}` }, 404);
  }) as typeof fetch;

  return { fetcher, sandboxes, uploads, execs, created, state };
}

let fake: ReturnType<typeof fakeDaytona>;

/** Trov's env with `SANDBOX` bound to the real runner, which talks to the fake Daytona. */
const withRunner = (): Env => ({
  ...e,
  SANDBOX: { fetch: (input: RequestInfo | URL, init?: RequestInit) => runnerHandle(new Request(input as RequestInfo, init), RUNNER_ENV, fake.fetcher) } as unknown as Fetcher,
});

/** One op straight at the runner, as Trov would send it. */
async function op(org: string, name: string, args: Record<string, unknown> = {}) {
  const res = await runnerHandle(new Request("https://trov-sandbox/op", { method: "POST", body: JSON.stringify({ org, actor: "andres", op: name, args }) }), RUNNER_ENV, fake.fetcher);
  return { status: res.status, body: (await res.json()) as { ok: boolean; result?: any; code?: string; error?: string } };
}

async function connect(ctx: TenantContext) {
  const server = buildTrovMcpServer(withRunner(), ctx, { origin: "https://trov.test", orgSlug: null, sandboxes: true });
  const client = new Client({ name: "audit", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { isError: !!res.isError, body: JSON.parse(res.content[0].text) };
  };
  return { call, close: async () => { await client.close(); await server.close(); } };
}

const BASE = "/api/o/saplinglearn";
async function req<T = unknown>(cookie: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: T; text: string }> {
  const res = await app.request(`${BASE}${path}`, {
    method, headers: { cookie, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  }, withRunner());
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json: json as T, text };
}

const events = (id: string) => e.DB.prepare(`SELECT actor, source, tool, subject, failed, output FROM sandbox_events WHERE org_id = ? AND sandbox_id = ? ORDER BY id`)
  .bind(ORG_A, id).all<{ actor: string; source: string; tool: string; subject: string; failed: number; output: string | null }>().then((r) => r.results);

const setOverrides = (orgId: string, overrides: Record<string, number>) =>
  e.DB.prepare(`UPDATE orgs SET plan_overrides = ? WHERE id = ?`).bind(JSON.stringify(overrides), orgId).run();

/** The uploaded boot script of a sandbox (what `bash ~/.trov/boot.sh` runs), or undefined when no boot was started. */
const bootScriptOf = (sandbox: string) => fake.uploads.find((u) => u.sandbox === sandbox && u.path.endsWith("/.trov/boot.sh"))?.text;

/** GitHub must never be asked by a test that has no App installation. */
const noGithub = (async () => { throw new Error("a test without an installation reached GitHub"); }) as unknown as typeof fetch;

/** Run an `it.fails` test's setup. A setup that throws returns null: the caller returns, the body passes, and
 *  `it.fails` then FAILS the suite — a broken harness is never mistaken for an open finding. */
async function arrange<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch (err) {
    console.error("audit-1203 setup failed:", err instanceof Error ? err.stack : String(err));
    return null;
  }
}
const must = (cond: unknown, what: string): void => { if (!cond) throw new Error(`setup: ${what}`); };

const REPO = "sapling/web";
const PROFILE_WITH_REPO = { name: "Web app", repo: REPO, branch: "main", size: "small", setup: ["npm ci"] };
const INST = 771;
// Obviously fake, in the shapes the real ones have.
const FAKE_STORED_PAT = "ghp_AUDITFAKEstoredOrgToken0000000000000000";

beforeEach(() => { fake = fakeDaytona(); takePendingBoots(); clearInstallationTokens(); });
afterEach(async () => {
  await e.DB.prepare(`UPDATE orgs SET plan_overrides = '{}', sandbox_members_act = 1, sandbox_public = 0, sample = 0 WHERE id IN (?, ?)`).bind(ORG_A, ORG_B).run();
});

// ── open findings ────────────────────────────────────────────────────────────

describe("AUD-T1 open findings (each asserts the secure behaviour and fails today)", () => {
  it.fails("AUD-T1-01: a profile boot never puts the org's STORED github_token (not repo-scoped, not short-lived) into the sandbox", async () => {
    const got = await arrange(async () => {
      // An org with NO App installation and a GitHub token an admin stored in Org settings › Integrations.
      await setSecret(await tenantCtx("AndresL230"), "github_token", "", FAKE_STORED_PAT);
      const saved = await req(await cookieFor(FIXTURE_ADMIN), "PUT", `${SANDBOX_PROFILES_ROUTE}/web`, PROFILE_WITH_REPO);
      must(saved.status === 201, `profile saved (${saved.status} ${saved.text})`);
      // A plain MEMBER's agent (a role `getSecret` refuses) creates a sandbox from the profile.
      const m = await connect(await bearerCtx("aud-member", "member"));
      const made = await m.call("sandbox_create", { profile: "web" });
      await m.close();
      must(!made.isError && made.body.boot === "pending", `created pending (${JSON.stringify(made.body)})`);
      must((await drainBoots(withRunner(), { fetchImpl: noGithub })) === 1, "the boot was started");
      const script = bootScriptOf(made.body.id);
      must(script?.includes("git clone"), "a boot script with a clone was uploaded into the VM");
      return script!;
    });
    if (got === null) return;
    // The member's agent can read this file's content (ps, /proc/<pid>/fd/255, a git wrapper it planted) with sandbox_exec.
    expect(got).not.toContain(FAKE_STORED_PAT);
  });

  it.fails("AUD-T1-02: Refresh (any member's cookie) never relays the clone credential the VM's process list shows during a boot", async () => {
    const got = await arrange(async () => {
      const gh = fakeApp({ installations: { [INST]: { account: { login: "sapling", id: 7, type: "Organization" }, repos: [{ full_name: REPO, private: true }] } } });
      await seedInstallation(ORG_A, INST, "sapling");
      const saved = await req(await cookieFor(FIXTURE_ADMIN), "PUT", `${SANDBOX_PROFILES_ROUTE}/web`, PROFILE_WITH_REPO);
      must(saved.status === 201, `profile saved (${saved.status} ${saved.text})`);
      const m = await connect(await bearerCtx("AndresL230"));
      const made = await m.call("sandbox_create", { profile: "web" });
      await m.close();
      must(!made.isError, `created (${JSON.stringify(made.body)})`);
      must((await drainBoots(withRunner(), { fetchImpl: gh.fetchImpl })) === 1, "the boot was started");
      const token = gh.tokenFor(INST, "web");
      must(token?.startsWith("ghs_"), "GitHub minted an installation token for the repository");
      const script = bootScriptOf(made.body.id) ?? "";
      const url = `https://x-access-token:${token}@github.com/${REPO}.git`;
      must(script.includes(`git clone --depth 1 --branch '\\''main'\\'' -- '\\''${url}'\\'' repo`), "the token is an argument of git clone in the boot script");
      // While step 0 runs, `ps -eo args=` in the VM shows that clone and its helper, argv and all. The runner's own
      // INSPECT filter drops the wrapping `bash -lc …` line, not these two.
      fake.state.onExec = (command) => command.includes("ps -eo args=")
        ? { exitCode: 0, result: `1048576\n@@\n0.0.0.0:22220\n@@\ngit clone --depth 1 --branch main -- ${url} repo\n/usr/lib/git-core/git remote-https origin ${url}\n` }
        : undefined;
      await ensureMember("aud-member", "member");
      const refresh = await req<{ live: Record<string, { processes: string[] }> }>(await cookieFor("aud-member"), "POST", `${SANDBOXES_ROUTE}/refresh`);
      must(refresh.status === 200 && refresh.json.live[made.body.id]?.processes.length === 2, `Refresh answered with the process list (${refresh.status} ${refresh.text})`);
      return { answer: refresh.text, token: token! };
    });
    if (got === null) return;
    expect(got.answer).not.toContain(got.token);
  });

  it.fails("AUD-T1-03: the token a boot sends into the sandbox is minted for the clone alone (contents, metadata), not Trov's whole read scope", async () => {
    const got = await arrange(async () => {
      const gh = fakeApp({ installations: { [INST]: { account: { login: "sapling", id: 7, type: "Organization" }, repos: [{ full_name: REPO, private: true }] } } });
      await seedInstallation(ORG_A, INST, "sapling");
      const saved = await req(await cookieFor(FIXTURE_ADMIN), "PUT", `${SANDBOX_PROFILES_ROUTE}/web`, PROFILE_WITH_REPO);
      must(saved.status === 201, `profile saved (${saved.status} ${saved.text})`);
      const m = await connect(await bearerCtx("aud-member", "member"));
      const made = await m.call("sandbox_create", { profile: "web" });
      await m.close();
      must(!made.isError, `created (${JSON.stringify(made.body)})`);
      must((await drainBoots(withRunner(), { fetchImpl: gh.fetchImpl })) === 1, "the boot was started");
      const token = gh.tokenFor(INST, "web");
      const mint = gh.mints.find((x) => x.token === token);
      must(token && mint?.permissions && bootScriptOf(made.body.id)?.includes(token), "the minted token is the one in the VM's boot script");
      must(mint!.repositories?.join() === "web", "it is narrowed to the one repository");
      return Object.keys(mint!.permissions!).sort();
    });
    if (got === null) return;
    // A member's agent holds this token (AUD-T1-02, and by design: it is inside a VM the agent drives). Today it also
    // reads the repository's issues, pull requests, Actions, checks, deployments and statuses.
    expect(got.filter((p) => p !== "contents" && p !== "metadata")).toEqual([]);
  });

  it.fails("AUD-T1-04: concurrent sandbox_create calls never start more sandboxes than the org's limit", async () => {
    const got = await arrange(async () => {
      await setOverrides(ORG_A, { sandboxes: 1 });
      fake.state.createDelayMs = 40; // Daytona takes seconds; the row that counts is written only after it answers
      const m = await connect(await bearerCtx("AndresL230"));
      const answers = await Promise.all([1, 2, 3, 4].map(() => m.call("sandbox_create")));
      await m.close();
      must(answers.some((a) => !a.isError), `at least one create succeeded (${JSON.stringify(answers.map((a) => a.body))})`);
      return fake.created.length;
    });
    if (got === null) return;
    expect(got).toBeLessThanOrEqual(1);
  });

  it.fails("AUD-T1-05: a pending boot is not started (no GitHub token minted, nothing run) once the org's sandboxes are switched off", async () => {
    const got = await arrange(async () => {
      const saved = await req(await cookieFor(FIXTURE_ADMIN), "PUT", `${SANDBOX_PROFILES_ROUTE}/api`, { name: "API", setup: ["make test"] });
      must(saved.status === 201, `profile saved (${saved.status} ${saved.text})`);
      const m = await connect(await bearerCtx("AndresL230"));
      const made = await m.call("sandbox_create", { profile: "api" });
      await m.close();
      must(!made.isError && made.body.boot === "pending", `created pending (${JSON.stringify(made.body)})`);
      // A superadmin turns sandboxes off for the org (Platform override 0) before the drain runs — the note an
      // isolate lost, picked up by the repo cron up to ten minutes later.
      await setOverrides(ORG_A, { sandboxes: 0 });
      const refused = await connect(await bearerCtx("AndresL230"));
      const exec = await refused.call("sandbox_exec", { sandbox: made.body.id, command: "id" });
      await refused.close();
      must(exec.body.code === "not_enabled", "the org's tools are refused not_enabled");
      await drainBoots(withRunner(), { fetchImpl: noGithub });
      return { script: bootScriptOf(made.body.id), sessions: fake.execs.filter((x) => x.session === "trov-boot").length };
    });
    if (got === null) return;
    expect(got).toEqual({ script: undefined, sessions: 0 });
  });

  it.fails("AUD-T1-06: a credential in a command's URL (user:password@host) is not kept in the sandbox record every member reads", async () => {
    const password = "AUDITFAKEdbPassw0rd-not-a-token-shape";
    const got = await arrange(async () => {
      const m = await connect(await bearerCtx("AndresL230"));
      const made = await m.call("sandbox_create", { name: "one" });
      must(!made.isError, `created (${JSON.stringify(made.body)})`);
      await m.call("sandbox_exec", { sandbox: "one", command: `psql postgres://app:${password}@db.internal:5432/app -c 'select 1'` });
      await m.call("sandbox_run_background", { sandbox: "one", command: `git clone https://deploy:${password}@git.example.com/acme/app.git` });
      await m.close();
      await ensureMember("aud-member", "member");
      const page = await req(await cookieFor("aud-member"), "GET", SANDBOXES_ROUTE);
      must(page.status === 200 && page.text.includes("psql postgres://app:"), `the member's Monitor page shows the commands (${page.status})`);
      return page.text;
    });
    if (got === null) return;
    expect(got).not.toContain(password);
  });
});

// ── verified properties no other test pins ───────────────────────────────────

describe("verified: the runner keeps boot, boot_status and inspect inside the org it is told", () => {
  it("another org's sandbox is not_found for boot and boot_status, nothing is uploaded or run in it, and inspect leaves it out", async () => {
    const a = (await op("org_a", "create", {})).body.result;
    const b = (await op("org_b", "create", {})).body.result;
    const before = fake.execs.length;
    const boot = await op("org_b", "boot", { sandbox: a.id, clone: null, setup: ["id"], start: null });
    expect(boot.status).toBe(404);
    expect(boot.body.error).toMatch(/No sandbox/);
    expect((await op("org_b", "boot_status", { sandbox: a.id })).status).toBe(404);
    expect(fake.uploads).toEqual([]);
    expect(fake.execs.length).toBe(before);
    // The fake lists the WHOLE account whatever `labels` asks: the runner's own filter is the boundary.
    const seen = (await op("org_b", "inspect")).body.result.sandboxes.map((s: { id: string }) => s.id);
    expect(seen).toEqual([b.id]);
    expect(fake.execs.filter((x) => x.command.includes("ps -eo args=")).map((x) => x.sandbox)).toEqual([b.id]);
  });

  it("a boot's port must be a JSON number: text is refused before a script is built", async () => {
    const a = (await op("org_a", "create", {})).body.result;
    const r = await op("org_a", "boot", { sandbox: a.id, clone: null, setup: [], start: { cmd: "npm start", port: "80; touch /tmp/pwned" } });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/port must be a number/);
    expect(fake.uploads).toEqual([]);
  });

  it("a branch, a step and a start command full of quotes stay ONE shell word each in the uploaded script", async () => {
    const a = (await op("org_a", "create", {})).body.result;
    const nasty = `x'; touch /tmp/pwned; echo '`;
    const r = await op("org_a", "boot", {
      sandbox: a.id, clone: { url: "https://github.com/a/b.git", clean_url: "https://github.com/a/b.git", branch: nasty }, setup: [nasty], start: { cmd: nasty, port: 5173 },
    });
    expect(r.status).toBe(200);
    const lines = bootScriptOf(a.id)!.split("\n");
    // Undo one level of single-quoting: a line is `step N '<one word>'`, and the word is the command bash -lc gets.
    const unq = (word: string) => { expect(word).toMatch(/^'(?:[^']|'\\'')*'$/); return word.slice(1, -1).replace(/'\\''/g, "'"); };
    const stepArg = (n: number) => unq(lines.find((l) => l.startsWith(`step ${n} `))!.slice(`step ${n} `.length));
    // Step 0's command names the branch as one quoted word of its own (the second level).
    expect(stepArg(0)).toContain(`--branch '${nasty.replace(/'/g, `'\\''`)}' -- 'https://github.com/a/b.git' repo`);
    expect(stepArg(1)).toBe(nasty);
    const start = lines.find((l) => l.startsWith("nohup bash -lc "))!;
    expect(unq(start.slice("nohup bash -lc ".length, start.indexOf(' > "$T/start.log"')))).toBe(nasty);
  });
});

describe("verified: Trov's half, through the real runner", () => {
  it("nothing sandbox_create is passed can set the org or creator label, and the caller's name never reaches Daytona", async () => {
    const m = await connect(await bearerCtx("AndresL230"));
    const made = await m.call("sandbox_create", { name: "mine", labels: { trov_org: ORG_B, trov_created_by: "someone-else" }, env: { trov_org: ORG_B } });
    await m.close();
    expect(made.isError).toBe(false);
    expect(fake.created[0].labels).toEqual({ trov_org: ORG_A, trov_created_by: "AndresL230" });
    expect(fake.created[0]).not.toHaveProperty("name");
  });

  it("the cookie routes refuse another org's sandbox by id before the runner is asked", async () => {
    const b = await connect(await bearerCtx("AndresL230", "owner", undefined, ORG_B));
    const theirs = (await b.call("sandbox_create")).body;
    await b.close();
    expect(fake.sandboxes.get(theirs.id)!.labels.trov_org).toBe(ORG_B);
    const admin = await cookieFor(FIXTURE_ADMIN); // an admin of org A
    const execs = fake.execs.length;
    expect((await req(admin, "POST", `${SANDBOXES_ROUTE}/${theirs.id}/stop`)).status).toBe(404);
    expect((await req(admin, "POST", `${SANDBOXES_ROUTE}/${theirs.id}/start`)).status).toBe(404);
    expect((await req(admin, "POST", `${SANDBOXES_ROUTE}/${theirs.id}/preview`, { port: 3000 })).status).toBe(404);
    expect((await req(admin, "DELETE", `${SANDBOXES_ROUTE}/${theirs.id}`)).status).toBe(404);
    expect(fake.sandboxes.get(theirs.id)!.state).toBe("started");
    expect(fake.execs.length).toBe(execs);
    // And Refresh in org A neither shows it nor adopts it.
    const refresh = await req<{ live: Record<string, unknown> }>(admin, "POST", `${SANDBOXES_ROUTE}/refresh`);
    expect(refresh.status).toBe(200);
    expect(Object.keys(refresh.json.live)).toEqual([]);
    const adopted = await e.DB.prepare(`SELECT COUNT(*) AS n FROM org_sandboxes WHERE org_id = ? AND sandbox_id = ?`).bind(ORG_A, theirs.id).first<{ n: number }>();
    expect(adopted!.n).toBe(0);
  });

  it("a failing clone's log is stored scrubbed: an installation token, bare or in the URL, never reaches sandbox_events", async () => {
    // GitHub's classic installation-token shape (ghs_ and 36 letters and digits). The shared stub mints
    // `ghs_inst<id>_<n>_…`, whose underscores the shape-only scrub does NOT match when the token stands bare
    // (the writeup's Maybe list): so this test answers the mint itself.
    const token = `ghs_${"AUDITFAKE0123456789abcdefghijklmnopqr".slice(0, 36)}`;
    const gh = fakeApp({
      installations: { [INST]: { account: { login: "sapling", id: 7, type: "Organization" }, repos: [{ full_name: REPO, private: true }] } },
      intercept: (s) => s.url.endsWith(`/app/installations/${INST}/access_tokens`)
        ? new Response(JSON.stringify({ token, expires_at: new Date(Date.now() + 3_600_000).toISOString() }), { status: 201, headers: { "content-type": "application/json" } })
        : undefined,
    });
    await seedInstallation(ORG_A, INST, "sapling");
    expect((await req(await cookieFor(FIXTURE_ADMIN), "PUT", `${SANDBOX_PROFILES_ROUTE}/web`, PROFILE_WITH_REPO)).status).toBe(201);
    const m = await connect(await bearerCtx("AndresL230"));
    const made = await m.call("sandbox_create", { profile: "web" });
    expect(await drainBoots(withRunner(), { fetchImpl: gh.fetchImpl })).toBe(1);
    expect(bootScriptOf(made.body.id)).toContain(token);
    // The worst a step log could hold: the token on its own and inside the URL (an old git, or GIT_TRACE=1).
    const log = `trace: built-in: git clone -- https://x-access-token:${token}@github.com/${REPO}.git repo\nAuthorization: Bearer ${token}\nfatal: could not read ${token}\n`;
    fake.state.onExec = (command) => command.includes("boot.tsv") ? { exitCode: 0, result: "0\t128\t812\n@@\nfailed\n" }
      : command.includes("tail -c 4000") ? { exitCode: 0, result: log } : undefined;
    const got = await m.call("sandbox_get", { sandbox: made.body.id });
    await m.close();
    expect(got.body).toMatchObject({ boot: "failed", boot_failed_step: `clone ${REPO}@main` });
    expect(JSON.stringify(got.body)).not.toContain(token);
    const ev = (await events(made.body.id)).filter((x) => x.source === "boot");
    expect(ev).toHaveLength(1);
    expect(ev[0].output).toContain("[redacted]");
    const stored = await e.DB.prepare(`SELECT group_concat(coalesce(subject, '') || coalesce(output, '') || coalesce(result, '')) AS s FROM sandbox_events WHERE org_id = ?`).bind(ORG_A).first<{ s: string }>();
    const row = await e.DB.prepare(`SELECT boot_detail FROM org_sandboxes WHERE org_id = ? AND sandbox_id = ?`).bind(ORG_A, made.body.id).first<{ boot_detail: string }>();
    expect(`${stored!.s}${row!.boot_detail}`).not.toContain(token);
  });
});
