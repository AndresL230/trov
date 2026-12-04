/**
 * Security audit 1203, phase 6 (webhooks, hosting providers, billing, notifications, secrets at rest):
 * docs/security/audit-1203/phase-6-webhooks-hosting.md.
 *
 * Each finding's test asserts the SECURE behaviour. It was an `it.fails` while the finding was open and became a
 * plain `it` with its fix (branch sec/fix-audit-1203; docs/security/audit-1203/FIXES.md). Setup runs inside
 * `arrange()`, which rethrows: a broken harness fails the test and is never mistaken for a fixed finding.
 *
 * Nothing here leaves the test Worker. Every network client is a stub at the `Response` level (an injected
 * `fetchImpl`, or `vi.stubGlobal("fetch")` for a route that takes none, exactly as test/org-invite-mail.test.ts
 * does). The one "secret" is a fake value in a per-test env object; hosts are under `.example`; the blocked
 * address is a literal that is only ever compared, never connected to.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import { app } from "../src/routes";
import { checkFetchUrl } from "../src/artifacts/fetch-url";
import { pingHealth } from "../src/repo/poll";
import type { RepoEnvConfig } from "../src/repo/config";
import { sendWelcome } from "../src/notifications/welcome";
import { all, first, run } from "./helpers/db";
import { cookieFor, FIXTURE_ADMIN } from "./helpers/persons";
import { ORG_A, systemCtx } from "./helpers/tenant";

const NOW = Date.parse("2026-12-03T12:05:00Z");
const e = env as unknown as Env;

async function arrange<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch (err) {
    console.error("audit-1203 setup failed:", err instanceof Error ? err.stack : String(err));
    throw err; // the findings are plain tests now: a broken setup must fail the test, not pass it
  }
}
const must = (cond: unknown, what: string): void => { if (!cond) throw new Error(`setup: ${what}`); };
const refusedAtSave = (url: string): boolean => { try { checkFetchUrl(url); return false; } catch { return true; } };
const jsonReq = (method: string, body: unknown, cookie: string): RequestInit =>
  ({ method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });

afterEach(() => { vi.unstubAllGlobals(); });

describe("AUD-T6 webhooks and hosting: findings, fixed (each asserts the secure behaviour)", () => {
  it("AUD-T6-01: the health ping never reaches an address the environment settings refuse, a redirect included", async () => {
    // What `PUT /environments/:key` refuses for `frontend_url` / `api_url` (src/integrations/settings.ts:157-162,
    // pinned by test/secrets.api.test.ts "refuses a URL that is not https or names a private address").
    const BLOCKED = "https://169.254.169.254/latest/meta-data/";
    const PUBLIC = "https://status.aud-t6.example";
    const got = await arrange(async () => {
      must(refusedAtSave(BLOCKED), "the settings route's own check refuses the blocked address");
      must(!refusedAtSave(PUBLIC), "the settings route's own check accepts the public address");
      const envs: RepoEnvConfig[] = [{ key: "staging", label: "staging", note: null, branch: "main", frontendUrl: PUBLIC, apiUrl: "", healthPath: "/" }];
      // The stand-in models the runtime's contract and nothing else: asked to FOLLOW, it goes to the Location
      // itself and hands back the final answer; asked for `manual` (or `error`), the caller gets the 302 and
      // decides. The public host answers every request with one 302 to the blocked address.
      const reached: string[] = [];
      const modes: (string | undefined)[] = [];
      const fetchImpl = (async (u: RequestInfo | URL, init?: RequestInit) => {
        reached.push(String(u));
        modes.push(init?.redirect);
        if (init?.redirect === "manual" || init?.redirect === "error") return new Response(null, { status: 302, headers: { location: BLOCKED } });
        reached.push(BLOCKED); // the runtime followed: this hop is never shown to the caller
        return new Response("ok", { status: 200 });
      }) as typeof fetch;
      const out = await pingHealth(systemCtx(), envs, NOW, fetchImpl);
      must(out.length === 1 && out[0].part === "frontend", `one target was pinged (${JSON.stringify(out)})`);
      must(reached[0] === PUBLIC, "the first request went to the configured URL");
      const up = await first<{ value: number }>(env.DB, `SELECT value FROM repo_metrics WHERE org_id = ? AND metric = 'health_up' AND env = 'staging' AND part = 'frontend'`, ORG_A);
      return { reached, modes, up: up?.value ?? null };
    });
    expect(got, "the setup ran (a plain test must not pass on a setup that threw)").not.toBeNull();
    if (!got) return;
    // Secure: every address the ping reached is one the settings route would have accepted (a redirect is
    // either not followed, or each hop is re-checked the way src/artifacts/fetch-url.ts `fetchArtifactUrl` does).
    expect(got.reached.filter(refusedAtSave), "addresses the ping reached that the settings route refuses").toEqual([]);
  });

  it("AUD-T6-02: a mail provider's refusal reaches an org admin with the platform's provider key scrubbed out", async () => {
    // A FAKE key, in a per-test env. The stand-in provider refuses and quotes the credential back, which is the
    // case src/notifications/support.ts:122 names ("a provider error may quote the request, and so the key, back").
    const KEY = "re_AUDT6_fake_0000000000000000000000";
    const resendEnv = { ...e, NOTIFICATIONS_MODE: "resend", RESEND_API_KEY: KEY, PUBLIC_ORIGIN: "https://trov.test" } as Env;
    const got = await arrange(async () => {
      const calls: string[] = [];
      vi.stubGlobal("fetch", (async (u: RequestInfo | URL) => {
        calls.push(String(u));
        return new Response(JSON.stringify({ name: "validation_error", message: `API key ${KEY} is invalid` }), { status: 401 });
      }) as typeof fetch);
      const admin = await cookieFor(FIXTURE_ADMIN, { email: "admin@aud-t6.example" });
      await run(env.DB, `UPDATE persons SET email = ? WHERE handle = ?`, "admin@aud-t6.example", FIXTURE_ADMIN);

      // 1. An invitation: the outcome is stored on the row and returned to the inviting admin.
      const inv = await app.request("/api/o/saplinglearn/invites", jsonReq("POST", { email: "hire@aud-t6.example" }, admin), resendEnv);
      must(inv.status === 201, `the invite is created (${inv.status})`);
      const invite = ((await inv.json()) as { invite: { mail_status: string | null; mail_error: string | null } }).invite;
      must(invite.mail_status === "failed" && (invite.mail_error ?? "").startsWith("resend 401"), `the invite records the refusal (${JSON.stringify(invite.mail_status)})`);

      // 2. A test send: the outcome is stored on the outbox row and returned to the admin, and listed by /outbox.
      const sent = await app.request("/api/o/saplinglearn/notifications/test-send", jsonReq("POST", { cadence: "daily", sample: true }, admin), resendEnv);
      must(sent.status === 200, `the test send answers (${sent.status})`);
      const testSend = (await sent.json()) as { status: string; error: string | null };
      must(testSend.status === "failed" && (testSend.error ?? "").includes("resend 401"), `the test send records the refusal (${testSend.status})`);
      const box = await app.request("/api/o/saplinglearn/notifications/outbox", { headers: { cookie: admin } }, resendEnv);
      must(box.status === 200, `the outbox read answers (${box.status})`);
      const outbox = ((await box.json()) as { rows: { error: string | null }[] }).rows.map((r) => r.error ?? "");
      must(outbox.some((x) => x.includes("resend 401")), "the outbox lists the failed row");
      must(calls.length === 2 && calls.every((u) => u === "https://api.resend.com/emails"), `only the provider stand-in was called (${calls.join(", ")})`);
      const stored = await all<{ mail_error: string | null }>(env.DB, `SELECT mail_error FROM org_invites WHERE email = 'hire@aud-t6.example'`);
      return { invite: invite.mail_error ?? "", testSend: testSend.error ?? "", outbox: outbox.join("\n"), stored: stored.map((r) => r.mail_error ?? "").join("\n") };
    });
    expect(got, "the setup ran (a plain test must not pass on a setup that threw)").not.toBeNull();
    if (!got) return;
    // Secure: none of the four places an org admin (or the database) holds the refusal carries the key.
    const carrying = Object.entries(got).filter(([, text]) => text.includes(KEY)).map(([where]) => where);
    expect(carrying, "where the provider key is readable after a refused send").toEqual([]);
  });
});

describe("AUD-T6 webhooks and hosting: properties verified and not pinned elsewhere (pass today)", () => {
  it("a health path cannot move the health ping to another host: every request stays on the API URL's own host", async () => {
    // `health_path` is any string that starts with "/" (src/integrations/settings.ts); it is appended to `api_url`.
    const API = "https://api.aud-t6.example";
    const hostile = ["/@other.example/", "//other.example/", "/\\other.example/", "/..//other.example", "/?next=https://other.example", "/#@other.example", "/%2F%2Fother.example"];
    const seen: string[] = [];
    const fetchImpl = (async (u: RequestInfo | URL) => { seen.push(String(u)); return new Response("ok", { status: 200 }); }) as typeof fetch;
    for (const [i, healthPath] of hostile.entries()) {
      const envs: RepoEnvConfig[] = [{ key: `e${i}`, label: `e${i}`, note: null, branch: "main", frontendUrl: "", apiUrl: API, healthPath }];
      await pingHealth(systemCtx(), envs, NOW, fetchImpl);
    }
    expect(seen).toHaveLength(hostile.length);
    for (const u of seen) {
      const parsed = new URL(u);
      expect([parsed.protocol, parsed.hostname, parsed.username, parsed.port], u).toEqual(["https:", "api.aud-t6.example", "", ""]);
    }
  });

  it("the health ping sends no credential and stores only up / latency: the answer's body and headers go nowhere", async () => {
    const MARK = "AUDT6-BODY-MARKER-0123456789";
    const headersSeen: string[][] = [];
    const fetchImpl = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      headersSeen.push([...new Headers(init?.headers).keys()]);
      return new Response(MARK, { status: 503, headers: { "x-aud": MARK } });
    }) as typeof fetch;
    const envs: RepoEnvConfig[] = [{ key: "staging", label: "staging", note: null, branch: "main", frontendUrl: "https://web.aud-t6.example", apiUrl: "https://api.aud-t6.example", healthPath: "/health" }];
    const out = await pingHealth(systemCtx(), envs, NOW, fetchImpl);
    expect(headersSeen).toEqual([["user-agent"], ["user-agent"]]); // no Authorization, no cookie
    expect(out.map((o) => [o.part, o.status, o.detail])).toEqual([["frontend", "failed", "HTTP 503"], ["backend", "failed", "HTTP 503"]]);
    expect(JSON.stringify(out)).not.toContain(MARK);
    const metrics = await all<{ metric: string }>(env.DB, `SELECT DISTINCT metric FROM repo_metrics WHERE org_id = ? ORDER BY metric`, ORG_A);
    expect(metrics.map((m) => m.metric)).toEqual(["health_ms", "health_up"]);
  });

  it("the welcome mail's failure is scrubbed of the provider key (the rule AUD-T6-02's three paths lack)", async () => {
    const KEY = "re_AUDT6_fake_1111111111111111111111";
    const resendEnv = { ...e, NOTIFICATIONS_MODE: "resend", RESEND_API_KEY: KEY } as Env;
    const fetchImpl = (async () => new Response(JSON.stringify({ name: "validation_error", message: `API key ${KEY} is invalid` }), { status: 401 })) as typeof fetch;
    const r = await sendWelcome(resendEnv, systemCtx(), { email: "new@aud-t6.example", name: "New", handle: "aud-t6-new", orgName: "SaplingLearn", orgSlug: "saplinglearn", origin: "https://trov.test", fetchImpl });
    expect(r.status).toBe("failed");
    expect(r.error).toContain("resend 401");
    expect(r.error).not.toContain(KEY);
  });
});
