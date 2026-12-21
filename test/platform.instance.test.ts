// The instance's status, `GET /api/platform/instance` (src/platform/instance-status.ts;
// docs/architecture/organizations.md › The instance's status): only a superadmin reads it, it says which
// capabilities are configured without ever carrying a secret, and its Health comes from Trov's own database,
// one block at a time: a figure nobody recorded is null (never 0), a block that cannot be read is null and the
// answer `degraded` (never a 500).
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import { app } from "../src/routes";
import { platform } from "../src/data/context";
import { instanceCapabilities, instanceHealth, LATEST_MIGRATION } from "../src/platform/instance-status";
import { INSTANCE_STATUS_ROUTE, type InstanceStatus } from "@shared/instance-status-core";
import { TROV_SOURCE_REPO } from "@shared/legal-core";
import { cookieFor } from "./helpers/persons";
import { call, exec, SUPERADMIN } from "./helpers/orgs";

const e = env as unknown as Env;
const PATH = `/api/platform${INSTANCE_STATUS_ROUTE}`;
const boss = () => cookieFor(SUPERADMIN);
/** The route on another deployment's settings: `over` on top of the test env, the request to `origin`. */
async function read(over: Partial<Env>, origin = "https://trov.acme.test"): Promise<{ status: number; text: string; json: InstanceStatus }> {
  const res = await app.request(`${origin}${PATH}`, { headers: { cookie: await boss() } }, { ...e, ...over });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as InstanceStatus };
}

// Every secret the Worker can hold, each a value no other string here contains.
const KEK = btoa("k".repeat(32));
const SECRETS = {
  GITHUB_CLIENT_ID: "Iv1.s3cr3tcl13nt1d", GITHUB_CLIENT_SECRET: "ghsecret_QQQQ7777ZZZZ", GOOGLE_CLIENT_ID: "9911-googleclient.apps.example",
  GOOGLE_CLIENT_SECRET: "GOCSPX-hushhushhush", RESEND_API_KEY: "re_live_mailkey_qRsT", ANTHROPIC_API_KEY: "sk-ant-api03-verysecret-wXyZ",
  TYPESAFE_API_KEY: "ts_jevkey_mNoP", GITHUB_APP_ID: "appid-secret-gHjK", GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nMIIEpsecretpem\n-----END RSA PRIVATE KEY-----",
  GITHUB_APP_WEBHOOK_SECRET: "whsec_hookhookhook_dFvB", TROV_KEK: KEK, TROV_KEK_PREVIOUS: btoa("p".repeat(32)),
} satisfies Partial<Env>;

describe("GET /api/platform/instance — who may read it", () => {
  it("404s for a member, an org owner's teammate and a person in no org; 401 without a session; refused with a bearer header", async () => {
    for (const cookie of [await cookieFor("melina"), await cookieFor("olive", { member: false })]) {
      const r = await call("GET", PATH, cookie);
      expect(r.status).toBe(404);
      expect(r.json).toEqual({ error: "not_found" });
    }
    expect((await app.request(PATH, {}, e)).status).toBe(401);
    const r = await call("GET", PATH, await boss(), undefined, { headers: { authorization: "Bearer trov_mcp_anything" } });
    expect(r.status).not.toBe(200);
    expect(JSON.stringify(r.json)).not.toContain("capabilities");
  });

  it("answers a superadmin, uncached", async () => {
    const res = await app.request(PATH, { headers: { cookie: await boss() } }, e);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const s = (await res.json()) as InstanceStatus;
    expect(s.self_hosted).toBe(false);
    expect(Object.keys(s.capabilities).sort()).toEqual(["address", "admins", "ai", "cron_budget", "encryption_key", "github_app", "mail", "sandboxes", "sign_in", "signup", "source", "tag_suggestions"]);
    expect(s.capabilities.admins.count).toBe(1);
    expect(s.health.degraded).toBe(false);
  });
});

describe("capabilities — what is configured, never a value", () => {
  it("carries no secret, no part of one and no length, with every secret set", async () => {
    const r = await read({ ...SECRETS, TROV_SELF_HOSTED: "true", PUBLIC_ORIGIN: "https://trov.acme.test", NOTIFICATIONS_MODE: "resend", GITHUB_APP_SLUG: "acme-trov" });
    expect(r.status).toBe(200);
    for (const [name, value] of Object.entries(SECRETS)) {
      expect(r.text, name).not.toContain(value);
      expect(r.text, `${name} (escaped)`).not.toContain(JSON.stringify(value).slice(1, -1));
      // No hint either: not the last four characters, not the first eight.
      expect(r.text, `${name} tail`).not.toContain(value.slice(-4));
      expect(r.text, `${name} head`).not.toContain(value.slice(0, 8));
    }
    expect(r.text).not.toContain("test-cookie-secret");
    expect(r.text).not.toMatch(/"(length|hint|last4|fingerprint)"/);
    const c = r.json.capabilities;
    expect(r.json.self_hosted).toBe(true);
    expect(c.sign_in).toEqual({ github: "ready", google: "ready" });
    expect(c.encryption_key).toEqual({ state: "ready", rotating: true });
    expect(c.mail).toMatchObject({ mode: "resend", key: true });
    expect([c.ai, c.tag_suggestions]).toEqual([true, true]);
    expect(c.github_app).toEqual({ id: true, private_key: true, slug: true, webhook_secret: true });
    expect(c.address).toEqual({ configured: "https://trov.acme.test", seen: "https://trov.acme.test", matches: true });
  });

  it("says what is missing: half a provider, no key, a key that is not one, mail off, the default budget", () => {
    const none = instanceCapabilities({ GITHUB_CLIENT_ID: "id-only", TROV_KEK: "not base64 !!" } as Env, "https://x.test", null);
    expect(none.sign_in).toEqual({ github: "partial", google: "not_set" });
    expect(none.encryption_key).toEqual({ state: "malformed", rotating: false });
    expect(instanceCapabilities({ TROV_KEK: btoa("short") } as Env, "https://x.test", null).encryption_key.state).toBe("malformed");
    expect(instanceCapabilities({ TROV_KEK: "  " } as Env, "https://x.test", null).encryption_key.state).toBe("missing");
    expect(none.mail).toEqual({ mode: "local", key: false, from: "hello@trov.dev", from_set: false, support_to: false });
    expect([none.ai, none.tag_suggestions, none.sandboxes]).toEqual([false, false, false]);
    expect(none.github_app).toEqual({ id: false, private_key: false, slug: false, webhook_secret: false });
    expect(none.cron_budget).toEqual({ value: 900, set: false });
    expect(none.signup).toEqual({ policy: "open", domains: [], github_orgs: [] });
    // Unknown stays unknown: the admin count that could not be read is null, never 0.
    expect(none.admins).toEqual({ count: null, listed: 0 });
    expect(none.source).toEqual({ repo: TROV_SOURCE_REPO, upstream: true });
    expect(none.address).toEqual({ configured: null, seen: "https://x.test", matches: false });
  });

  it("reads the operator's own lists and values: sign-up, admins, the budget, the fork, a mismatched address", () => {
    const c = instanceCapabilities({
      TROV_SIGNUP_ALLOW: "@acme.test, github-org:Acme, nonsense", TROV_ADMINS: "@maya, ops@acme.test", TROV_CRON_SUBREQUEST_BUDGET: "45",
      TROV_SOURCE_REPO: "https://github.com/acme/trov/", PUBLIC_ORIGIN: "https://trov.acme.test/", MAIL_FROM: "Trov <trov@acme.test>", SUPPORT_NOTIFY_EMAIL: "ops@acme.test",
    } as Env, "https://trov-selfhost.acme.workers.dev", 2);
    expect(c.signup).toEqual({ policy: "restricted", domains: ["acme.test"], github_orgs: ["acme"] });
    expect(c.admins).toEqual({ count: 2, listed: 2 });
    expect(c.cron_budget).toEqual({ value: 45, set: true });
    expect(c.source).toEqual({ repo: "https://github.com/acme/trov", upstream: false });
    expect(c.address).toEqual({ configured: "https://trov.acme.test", seen: "https://trov-selfhost.acme.workers.dev", matches: false });
    expect(c.mail).toMatchObject({ from: "trov@acme.test", from_set: true, support_to: true });
    // A set list with no usable entry lets nobody new in: restricted, both lists empty.
    expect(instanceCapabilities({ TROV_SIGNUP_ALLOW: "everyone" } as Env, "https://x.test", 1).signup).toEqual({ policy: "restricted", domains: [], github_orgs: [] });
  });
});

describe("health — from Trov's own database", () => {
  const p = () => platform(e, "system");

  it("the newest migration in the folder is the one the code names", () => {
    const files = Object.keys(import.meta.glob("../migrations/*.sql")).map((f) => f.split("/").pop()!).sort();
    expect(LATEST_MIGRATION, "a new migration moves LATEST_MIGRATION (src/platform/instance-status.ts)").toBe(files[files.length - 1]);
  });

  it("nothing recorded yet reads as null, never 0 or a made-up time; migrations and storage are real counts", async () => {
    await exec(`DELETE FROM cron_cursor`);
    const h = await instanceHealth(p());
    expect(h.degraded).toBe(false);
    expect(h.jobs).toEqual({ repo: null, daily_digest: null, weekly_digest: null });
    expect(h.webhook).toEqual({ last_received_at: null });
    expect(h.mail).toEqual({ last_sent_at: null, last_failed_at: null });
    expect(h.migrations).toMatchObject({ latest: LATEST_MIGRATION, expected: LATEST_MIGRATION });
    expect(h.migrations!.applied).toBeGreaterThan(0);
    expect(h.storage!.artifact_bytes).toBe(0); // no artifact is stored: a real zero
    expect(h.storage!.database_bytes === null || h.storage!.database_bytes > 0).toBe(true);
  });

  it("reads the newest trace of each job, the newest webhook event and the newest mail sent and failed", async () => {
    await exec(`INSERT OR REPLACE INTO cron_cursor (job, last_key, updated_at) VALUES ('health', '', '2026-12-21T10:00:00.000Z'), ('usage', '', '2026-12-21T10:10:00.000Z'), ('doc_links_backfill', 'done', '2026-12-21T11:00:00.000Z')`);
    await exec(`INSERT INTO notification_outbox (idempotency_key, org_id, user_id, cadence, window_id, kinds, status, created_at, sent_at) VALUES
      ('k1', 'org_saplinglearn', 'melina', 'daily', 'w1', '[]', 'sent', '2026-12-18T13:00:00.000Z', '2026-12-18T13:00:05.000Z'),
      ('k2', 'org_saplinglearn', 'melina', 'weekly', 'w2', '[]', 'failed', '2026-12-14T13:00:00.000Z', NULL),
      ('k3', 'org_saplinglearn', 'sanneo', 'daily', 'w1', '[]', 'skipped', '2026-12-19T13:00:00.000Z', NULL)`);
    await exec(`INSERT INTO repo_events (org_id, repo, semantic_key, kind, raw, provenance, occurred_at, recorded_at) VALUES
      ('org_saplinglearn', 'o/r', 'a', 'push', '{}', 'webhook', '2026-12-21T09:00:00.000Z', '2026-12-21T09:00:02.000Z'),
      ('org_saplinglearn', 'o/r', 'b', 'push', '{}', 'backfill', '2026-12-21T09:30:00.000Z', '2026-12-21T09:30:02.000Z')`);
    const h = await instanceHealth(p());
    // The one-off backfill is not a scheduled job's trace; a skipped digest still shows the run happened.
    expect(h.jobs).toEqual({ repo: "2026-12-21T10:10:00.000Z", daily_digest: "2026-12-19T13:00:00.000Z", weekly_digest: "2026-12-14T13:00:00.000Z" });
    expect(h.webhook).toEqual({ last_received_at: "2026-12-21T09:00:02.000Z" }); // a backfilled event is not a delivery
    expect(h.mail).toEqual({ last_sent_at: "2026-12-18T13:00:05.000Z", last_failed_at: "2026-12-14T13:00:00.000Z" });
  });

  it("a block that cannot be read is null and the answer degraded: the rest still answers, and the route is a 200", async () => {
    const failing = (pattern: RegExp): Env => ({
      ...e,
      DB: new Proxy(e.DB as unknown as D1Database, {
        get(target, key) {
          if (key === "prepare") return (q: string) => { if (pattern.test(q)) throw new Error("D1_ERROR: no such table"); return target.prepare(q); };
          const v = Reflect.get(target, key) as unknown;
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      }) as unknown as Env["DB"],
    });
    const h = await instanceHealth(platform(failing(/repo_events|d1_migrations/), "system"));
    expect(h.degraded).toBe(true);
    expect([h.webhook, h.migrations]).toEqual([null, null]);
    expect(h.jobs).not.toBeNull();
    expect(h.storage).not.toBeNull();

    const res = await app.request(PATH, { headers: { cookie: await boss() } }, failing(/cron_cursor|artifact_versions|COUNT\(\*\) AS n FROM platform_admins$/));
    expect(res.status).toBe(200);
    const s = (await res.json()) as InstanceStatus;
    expect(s.health).toMatchObject({ degraded: true, jobs: null, storage: null });
    expect(s.health.mail).not.toBeNull();
    expect(s.capabilities.admins.count).toBeNull();
  });
});
