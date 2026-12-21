// Keys saved in the app (0096_instance_keys; src/data/instance-keys.ts, src/platform/instance-keys.ts): the resolver's
// precedence (a Worker value always wins; a stored one only fills an empty name, only when self-hosted; trov.dev never
// reads the store), the superadmin routes (404 elsewhere, write-only, validated, the last sign-in provider kept), and
// every reader of these names seeing the stored value through the resolver at the Worker's entry.
import { beforeEach, describe, it, expect, vi } from "vitest";
import { env, createExecutionContext } from "cloudflare:test";
import type { Env } from "../src/env";
import worker from "../src/index";
import { app } from "../src/routes";
import { instanceKeysUnread, rawEnvOf, resetInstanceKeysLog, saveInstanceKeys, unreadableInstanceKeys, withInstanceKeys } from "../src/data/instance-keys";
import { instanceKeyHint, instanceKeyProblem, normalizeInstanceKey, type InstanceKeyName, type InstanceKeysDTO } from "@shared/instance-keys-core";
import { appConfigured } from "../src/github-app/api";
import { signInProviders } from "../src/instance";
import { deliveryFor } from "../src/notifications/resend";
import { eligibilityOf } from "../src/ai/eligibility";
import { aiKeySet } from "../src/data/context";
import { platformCtx, systemCtx } from "./helpers/tenant";
import { cookieFor } from "./helpers/persons";
import { SUPERADMIN, one, rows } from "./helpers/orgs";
import { signAppWebhook } from "./helpers/github-app";

const e = env as unknown as Env;
const PEM = e.GITHUB_APP_PRIVATE_KEY!;
/** The seeded superadmin's GitHub account id, bound in `beforeEach`: TROV_ADMINS names it, so they are an OPERATOR. */
const BOSS_GITHUB_ID = "1001";
/** A self-hosted instance whose Worker sets none of the optional keys (GitHub sign-in stays, so someone can sign in). */
const SH: Env = {
  ...e, TROV_SELF_HOSTED: "true", TROV_ADMINS: `github:${BOSS_GITHUB_ID}`,
  ANTHROPIC_API_KEY: "", RESEND_API_KEY: "", MAIL_FROM: "", NOTIFICATIONS_MODE: undefined,
  GITHUB_APP_ID: "", GITHUB_APP_SLUG: "", GITHUB_APP_PRIVATE_KEY: "", GITHUB_APP_WEBHOOK_SECRET: "",
  GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "",
};
const HOSTED: Env = { ...SH, TROV_SELF_HOSTED: undefined };

const KEYS = {
  ANTHROPIC_API_KEY: "sk-ant-api03-STORED-anthropic-key-9z9z",
  RESEND_API_KEY: "re_STORED_resend_key_7y7y",
  MAIL_FROM: "trov@acme.test",
  GITHUB_APP_ID: "777001",
  GITHUB_APP_SLUG: "acme-trov",
  GITHUB_APP_PRIVATE_KEY: PEM,
  GITHUB_APP_WEBHOOK_SECRET: "stored-app-webhook-secret-123",
  GOOGLE_CLIENT_ID: "stored-1234.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "GOCSPX-stored-google-secret",
} as const satisfies Partial<Record<InstanceKeyName, string>>;

async function store(names: (keyof typeof KEYS)[], envOver: Env = SH): Promise<void> {
  await saveInstanceKeys(platformCtx(SUPERADMIN, envOver), "test", names.map((n) => {
    const value = normalizeInstanceKey(n, KEYS[n]);
    return { name: n, value, hint: instanceKeyHint(n, value) };
  }));
}

const ALL = Object.keys(KEYS) as (keyof typeof KEYS)[];

beforeEach(async () => {
  await env.DB.prepare(`UPDATE identities SET provider_uid = ? WHERE person = ?`).bind(BOSS_GITHUB_ID, SUPERADMIN).run();
  resetInstanceKeysLog();
});

describe("the resolver: precedence", () => {
  it("not self-hosted (trov.dev): the very same Env, and the store is never read", async () => {
    await store(ALL);
    expect(await withInstanceKeys(HOSTED)).toBe(HOSTED);
    // A database that throws on any use: nothing is asked of it.
    const prepare = vi.fn(() => { throw new Error("read"); });
    const noDb = { ...HOSTED, DB: { prepare, batch: prepare, exec: prepare } as unknown as Env["DB"] };
    expect(await withInstanceKeys(noDb)).toBe(noDb);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("self-hosted: a stored key fills a name the Worker leaves empty or unset", async () => {
    await store(ALL);
    const m = await withInstanceKeys(SH);
    for (const n of ALL) expect(m[n], n).toBe(normalizeInstanceKey(n, KEYS[n]));
    expect(m.NOTIFICATIONS_MODE).toBe("resend"); // a stored Resend key turns sending on
    expect(rawEnvOf(m)).toBe(SH);
    expect(JSON.stringify(Object.keys(m))).not.toContain("raw");
  });

  it("a Worker secret or var that is set always wins, per name", async () => {
    await store(ALL);
    const m = await withInstanceKeys({ ...SH, ANTHROPIC_API_KEY: "sk-ant-from-cloudflare", MAIL_FROM: "ops@cf.test", NOTIFICATIONS_MODE: "local" });
    expect(m.ANTHROPIC_API_KEY).toBe("sk-ant-from-cloudflare");
    expect(m.MAIL_FROM).toBe("ops@cf.test");
    expect(m.NOTIFICATIONS_MODE).toBe("local"); // the var wins: the stored key is there but mail stays local
    expect(m.RESEND_API_KEY).toBe(KEYS.RESEND_API_KEY);
    expect(m.GITHUB_CLIENT_ID).toBe(e.GITHUB_CLIENT_ID); // never stored, the Worker's
  });

  it("every name set by the Worker: the store is not even read", async () => {
    const full = { ...SH, ...KEYS, GITHUB_CLIENT_ID: "x", GITHUB_CLIENT_SECRET: "y" } as Env;
    const prepare = vi.fn(() => { throw new Error("read"); });
    const noDb = { ...full, DB: { prepare } as unknown as Env["DB"] };
    expect(await withInstanceKeys(noDb)).toBe(noDb);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("degrades to the Worker's values: an empty store, a failed read (flagged), a row that does not open (named)", async () => {
    expect(await withInstanceKeys(SH)).toBe(SH);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = { ...SH, DB: { prepare: () => { throw new Error("no such table: instance_keys"); } } as unknown as Env["DB"] };
    const b = await withInstanceKeys(broken);
    expect([b.GOOGLE_CLIENT_ID, b.ANTHROPIC_API_KEY, rawEnvOf(b), instanceKeysUnread(b)]).toEqual(["", "", broken, true]);
    expect(instanceKeysUnread(SH)).toBe(false);
    await store(["ANTHROPIC_API_KEY"]);
    const otherKek = { ...SH, TROV_KEK: btoa("another-32-byte-key-for-the-test") };
    const o = await withInstanceKeys(otherKek);
    expect([o.ANTHROPIC_API_KEY, unreadableInstanceKeys(o), instanceKeysUnread(o)]).toEqual(["", ["ANTHROPIC_API_KEY"], false]);
    const logged = JSON.stringify(err.mock.calls);
    expect(logged).toContain("ANTHROPIC_API_KEY");
    expect(logged).not.toContain(KEYS.ANTHROPIC_API_KEY);
    err.mockRestore();
  });

  it("sealed at rest: no column holds the value, and a ciphertext moved to another name does not open", async () => {
    await store(["ANTHROPIC_API_KEY", "RESEND_API_KEY"]);
    const dump = JSON.stringify(await rows(`SELECT * FROM instance_keys`));
    expect(dump).not.toContain("STORED");
    await env.DB.prepare(`UPDATE instance_keys SET name = 'RESEND_X' WHERE name = 'RESEND_API_KEY'`).run();
    await env.DB.prepare(`UPDATE instance_keys SET name = 'RESEND_API_KEY' WHERE name = 'ANTHROPIC_API_KEY'`).run();
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const m = await withInstanceKeys(SH);
    expect(m.RESEND_API_KEY).toBe("");
    err.mockRestore();
  });
});

// ── the routes ────────────────────────────────────────────────────────────────

const R = "/api/platform/instance/keys";
async function req(method: string, path: string, cookie: string, body?: unknown, envOver: Env = SH, headers: Record<string, string> = {}) {
  const res = await app.request(path, {
    method, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, envOver);
  const text = await res.text();
  return { status: res.status, text, json: (text ? JSON.parse(text) : null) as Record<string, unknown> & Partial<InstanceKeysDTO> & { keys?: InstanceKeysDTO } };
}
const boss = () => cookieFor(SUPERADMIN);
const keyOf = (dto: InstanceKeysDTO, name: string) => dto.groups.flatMap((g) => g.keys).find((k) => k.name === name)!;

describe("the routes", () => {
  it("404 for anyone but a superadmin, and for a superadmin on a deployment that is not self-hosted", async () => {
    const member = await cookieFor("melina");
    for (const [m, p, b] of [["GET", R], ["PUT", `${R}/ai`, { values: { ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY } }], ["DELETE", `${R}/ai`]] as const) {
      expect((await req(m, p, member, b)).status, `${m} member`).toBe(404);
      const hosted = await req(m, p, await boss(), b, HOSTED);
      expect([hosted.status, hosted.json], `${m} hosted`).toEqual([404, { error: "not_found" }]);
    }
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 0 });
  });

  it("a token is refused (cookie only)", async () => {
    expect((await req("GET", R, await boss(), undefined, SH, { authorization: "Bearer trov_mcp_x" })).status).toBe(403);
  });

  it("lists every key's source, never a value", async () => {
    const r = await req("GET", R, await boss());
    expect(r.status).toBe(200);
    expect(r.json.available).toBe(true);
    expect(keyOf(r.json as InstanceKeysDTO, "GITHUB_CLIENT_ID").source).toBe("env");
    expect(keyOf(r.json as InstanceKeysDTO, "ANTHROPIC_API_KEY")).toEqual({ name: "ANTHROPIC_API_KEY", source: "none", hint: "", updated_at: null, updated_by: null, rewrap: false });
    expect(r.json.write).toEqual({ allowed: true, blocked: null });
    expect(r.text).not.toContain(e.GITHUB_CLIENT_SECRET!);
  });

  it("saves write-only: the answer and the list carry a last-4 hint at most, and the change is audited by name", async () => {
    const cookie = await boss();
    const s = await req("PUT", `${R}/github_app`, cookie, { values: { GITHUB_APP_ID: ` ${KEYS.GITHUB_APP_ID} `, GITHUB_APP_SLUG: KEYS.GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY: PEM.replace(/\n/g, "\r\n"), GITHUB_APP_WEBHOOK_SECRET: KEYS.GITHUB_APP_WEBHOOK_SECRET } });
    expect(s.status).toBe(200);
    const dto = s.json.keys!;
    expect(keyOf(dto, "GITHUB_APP_ID")).toMatchObject({ source: "stored", hint: "7001", updated_by: SUPERADMIN });
    expect(keyOf(dto, "GITHUB_APP_PRIVATE_KEY")).toMatchObject({ source: "stored", hint: "" });
    expect(keyOf(dto, "GITHUB_APP_WEBHOOK_SECRET").hint).toBe("-123");
    const list = await req("GET", R, cookie);
    for (const text of [s.text, list.text]) {
      expect(text).not.toContain("BEGIN RSA");
      expect(text).not.toContain(KEYS.GITHUB_APP_WEBHOOK_SECRET);
      expect(text).not.toContain(KEYS.GITHUB_APP_SLUG);
    }
    const audit = await rows<{ org_id: string | null; actor: string; action: string; target: string; detail: string }>(`SELECT org_id, actor, action, target, detail FROM org_admin_audit WHERE action LIKE 'instance.key.%'`);
    expect(audit).toEqual([{ org_id: null, actor: SUPERADMIN, action: "instance.key.set", target: "github_app", detail: JSON.stringify({ keys: ["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_WEBHOOK_SECRET"] }) }]);
    const m = await withInstanceKeys(SH);
    expect([m.GITHUB_APP_ID, m.GITHUB_APP_PRIVATE_KEY?.includes("\r")]).toEqual(["777001", false]);
    // An input left empty keeps what is stored; a replacement takes its place.
    expect((await req("PUT", `${R}/github_app`, cookie, { values: { GITHUB_APP_ID: "", GITHUB_APP_SLUG: "acme-trov-2" } })).status).toBe(200);
    const m2 = await withInstanceKeys(SH);
    expect([m2.GITHUB_APP_ID, m2.GITHUB_APP_SLUG]).toEqual(["777001", "acme-trov-2"]);
  });

  it("validates each value and names the rule, never the value", async () => {
    const cookie = await boss();
    const bad: [string, string, string][] = [
      ["ai", "ANTHROPIC_API_KEY", "not-a-key-value-1234567890"],
      ["ai", "ANTHROPIC_API_KEY", "sk-ant-has space inside it"],
      ["mail", "RESEND_API_KEY", "sk_live_wrong"],
      ["mail", "MAIL_FROM", "nobody"],
      ["github_app", "GITHUB_APP_ID", "abc"],
      ["github_app", "GITHUB_APP_SLUG", "-bad-"],
      ["github_app", "GITHUB_APP_WEBHOOK_SECRET", "tiny1"],
      ["github_app", "GITHUB_APP_PRIVATE_KEY", "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----"],
      ["github_app", "GITHUB_APP_PRIVATE_KEY", "just text"],
      ["google_signin", "GOOGLE_CLIENT_ID", "12345.example.com"],
      ["google_signin", "GOOGLE_CLIENT_SECRET", "tiny1"],
      ["ai", "ANTHROPIC_API_KEY", `sk-ant-${"x".repeat(600)}`],
    ];
    for (const [group, name, value] of bad) {
      const r = await req("PUT", `${R}/${group}`, cookie, { values: { [name]: value } });
      expect([r.status, r.json.error, r.json.field], `${name} ${value.slice(0, 20)}`).toEqual([400, "invalid_key", name]);
      expect(r.text).not.toContain(value);
    }
    expect((await req("PUT", `${R}/ai`, cookie, { values: { GOOGLE_CLIENT_ID: KEYS.GOOGLE_CLIENT_ID } })).json.error).toBe("unknown_key");
    expect((await req("PUT", `${R}/ai`, cookie, { values: {} })).status).toBe(400);
    expect((await req("PUT", `${R}/nope`, cookie, { values: {} })).status).toBe(404);
    const form = await app.request(`${R}/ai`, { method: "PUT", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "values=x" }, SH);
    expect(form.status).toBe(400);
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 0 });
  });

  it("a key the Worker sets cannot be saved here (it would never be read)", async () => {
    const r = await req("PUT", `${R}/github_signin`, await boss(), { values: { GITHUB_CLIENT_SECRET: "a-new-github-client-secret" } });
    expect([r.status, r.json.error, r.json.field]).toEqual([409, "set_in_cloudflare", "GITHUB_CLIENT_SECRET"]);
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 0 });
  });

  it("without a usable TROV_KEK nothing is saved (503) and the list says so", async () => {
    const noKek = { ...SH, TROV_KEK: "" };
    const r = await req("PUT", `${R}/ai`, await boss(), { values: { ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY } }, noKek);
    expect([r.status, r.json.error]).toEqual([503, "secrets_unavailable"]);
    expect((await req("GET", R, await boss(), undefined, noKek)).json.available).toBe(false);
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 0 });
  });

  it("clears a group's stored keys, audited; nothing stored is 404", async () => {
    const cookie = await boss();
    await store(["ANTHROPIC_API_KEY"]);
    const r = await req("DELETE", `${R}/ai`, cookie);
    expect(r.status).toBe(200);
    expect(keyOf(r.json.keys!, "ANTHROPIC_API_KEY").source).toBe("none");
    expect(await rows(`SELECT action, target FROM org_admin_audit WHERE action = 'instance.key.clear'`)).toEqual([{ action: "instance.key.clear", target: "ai" }]);
    expect((await req("DELETE", `${R}/ai`, cookie)).json.error).toBe("not_configured");
  });

  it("refuses to clear the only working sign-in provider", async () => {
    const cookie = await boss();
    const googleOnly = { ...SH, GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "" };
    await store(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], googleOnly);
    const r = await req("DELETE", `${R}/google_signin`, cookie, undefined, googleOnly);
    expect([r.status, r.json.error]).toEqual([409, "last_sign_in_provider"]);
    expect(await one(`SELECT COUNT(*) AS n FROM instance_keys`)).toEqual({ n: 2 });
    // With GitHub set by the Worker, Google may go.
    expect((await req("DELETE", `${R}/google_signin`, cookie)).status).toBe(200);
  });

  it("an unfinished provider (one half stored) may always be cleared", async () => {
    const googleHalf = { ...SH, GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "" };
    await store(["GOOGLE_CLIENT_ID"], googleHalf);
    expect((await req("DELETE", `${R}/google_signin`, await boss(), undefined, googleHalf)).status).toBe(200);
  });
});

// ── every reader, through the Worker's entry ──────────────────────────────────

const ORIGIN = "https://trov.test";
const viaWorker = (path: string, envOver: Env, init: RequestInit = {}) => worker.fetch(new Request(`${ORIGIN}${path}`, init), envOver, createExecutionContext());

describe("every reader sees a stored key", () => {
  it("GET /api/instance: the sign-in providers, the sending address", async () => {
    const before = await (await viaWorker("/api/instance", SH)).json() as { signIn: { google: boolean }; mailFrom: string };
    expect([before.signIn.google, before.mailFrom]).toEqual([false, "hello@trov.dev"]);
    await store(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "MAIL_FROM"]);
    const after = await (await viaWorker("/api/instance", SH)).json() as { signIn: { google: boolean; github: boolean }; mailFrom: string };
    expect([after.signIn.google, after.signIn.github, after.mailFrom]).toEqual([true, true, "trov@acme.test"]);
    // trov.dev: the store is not read, whatever it holds.
    const hosted = await (await viaWorker("/api/instance", HOSTED)).json() as { signIn: { google: boolean }; mailFrom: string };
    expect([hosted.signIn.google, hosted.mailFrom]).toEqual([false, "hello@trov.dev"]);
  });

  it("OAuth: Google's login sends the stored client id; GitHub's a stored one when the Worker sets none", async () => {
    expect((await viaWorker("/auth/google/login", SH, { redirect: "manual" })).status).toBe(503);
    await store(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    const g = await viaWorker("/auth/google/login", SH, { redirect: "manual" });
    expect(g.status).toBe(302);
    expect(new URL(g.headers.get("location")!).searchParams.get("client_id")).toBe(KEYS.GOOGLE_CLIENT_ID);
    const noGithub = { ...SH, GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "" };
    await saveInstanceKeys(platformCtx(SUPERADMIN, noGithub), "github_signin", [
      { name: "GITHUB_CLIENT_ID", value: "Ov23liSTOREDid", hint: "" }, { name: "GITHUB_CLIENT_SECRET", value: "stored-github-client-secret-0", hint: "" }]);
    const gh = await viaWorker("/auth/login", noGithub, { redirect: "manual" });
    expect(gh.status).toBe(302);
    expect(new URL(gh.headers.get("location")!).searchParams.get("client_id")).toBe("Ov23liSTOREDid");
  });

  it("the GitHub App: configured from the store, and its webhook verified with the stored secret", async () => {
    const body = JSON.stringify({ zen: "hi", hook_id: 1 });
    const post = async (secret: string) => viaWorker("/webhook/github/app", SH, {
      method: "POST", body, headers: { "x-github-event": "ping", "content-type": "application/json", "x-hub-signature-256": await signAppWebhook(body, secret) },
    });
    expect((await post(KEYS.GITHUB_APP_WEBHOOK_SECRET)).status).toBe(401);
    expect(appConfigured(SH)).toBe(false);
    await store(["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_WEBHOOK_SECRET"]);
    expect(appConfigured(await withInstanceKeys(SH))).toBe(true);
    expect((await post(KEYS.GITHUB_APP_WEBHOOK_SECRET)).status).not.toBe(401);
    expect((await post("some-other-secret-value")).status).toBe(401);
  });

  it("AI: the deployment has a key, for the eligibility, the read rule and Platform", async () => {
    // The switch passed as off: the key is the first question, so "off" (not "no_key") means the key was found.
    expect(eligibilityOf(SH, false, null as never, 0)).toBe("no_key");
    await store(["ANTHROPIC_API_KEY"]);
    const m = await withInstanceKeys(SH);
    expect(eligibilityOf(m, false, null as never, 0)).toBe("off");
    expect(aiKeySet(systemCtx(undefined, undefined, m))).toBe(true);
    expect(aiKeySet(systemCtx(undefined, undefined, SH))).toBe(false);
    const d = await viaWorker("/api/platform/orgs/mossgrove", SH, { headers: { cookie: await boss() } });
    expect(((await d.json()) as { summaries_enabled: boolean }).summaries_enabled).toBe(true);
  });

  it("mail: the stored Resend key sends, from the stored address", async () => {
    await store(["RESEND_API_KEY", "MAIL_FROM"]);
    const m = await withInstanceKeys(SH);
    const seen: { auth: string | null; from: string }[] = [];
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      seen.push({ auth: new Headers(init.headers).get("authorization"), from: (JSON.parse(String(init.body)) as { from: string }).from });
      return Response.json({ id: "m1" });
    }) as unknown as typeof fetch;
    const d = deliveryFor(systemCtx(), m, { from: "Acme <x@y.test>", fetchImpl });
    expect(d.mode).toBe("resend");
    await d.send({ to: "a@b.test", subject: "s", html: "<p>h</p>", text: "h", idempotencyKey: "k1" } as never);
    expect(seen).toEqual([{ auth: `Bearer ${KEYS.RESEND_API_KEY}`, from: "Acme <trov@acme.test>" }]);
    expect(deliveryFor(systemCtx(), SH, { from: "a@b" }).mode).toBe("local");
  });

  it("instance config's provider flags read the merged Env", async () => {
    await store(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    expect(signInProviders(SH).google).toBe(false);
    expect(signInProviders(await withInstanceKeys(SH)).google).toBe(true);
  });
});

describe("the shape rules", () => {
  it("accepts real-looking values and normalizes a pasted .pem", () => {
    for (const n of ALL) expect(instanceKeyProblem(n, normalizeInstanceKey(n, KEYS[n])), n).toBeNull();
    expect(normalizeInstanceKey("GITHUB_APP_PRIVATE_KEY", `\r\n  ${PEM.replace(/\n/g, "\r\n")}  \r\n`)).toBe(PEM.trim());
    expect(instanceKeyHint("GITHUB_CLIENT_SECRET", "short-secret")).toBe("");
    expect(instanceKeyHint("MAIL_FROM", "trov@acme.test")).toBe("test");
  });
});
