/**
 * Self-host sharing (0098_self_host_sharing; docs/architecture/self-host-sharing.md):
 *   • the SELF-HOSTED side (src/instances/send.ts): nothing is sent, and no id is made, unless the var is "true" on a
 *     self-hosted copy; each body holds exactly its contract's keys; a failure costs nothing but the copy;
 *   • TROV.DEV's side (src/instances/routes.ts): two public POSTs, bounded and self-reported, with no reporter ever;
 *   • Platform's counts, superadmin only and trov.dev only.
 * Real D1; the network is a stub at the `fetch` level.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import type { Env } from "../src/env";
import worker from "../src/index";
import { app } from "../src/routes";
import { DAILY_CRON, WEEKLY_CRON } from "../src/notifications/cron";
import { REPO_CRON } from "../src/repo/cron";
import { LIMITS, pruneLimits } from "../src/platform/limits";
import { PING_EVERY_MS, forwardReport, sendInstancePing } from "../src/instances/send";
import { instanceIdentity } from "../src/instances/store";
import { ALL_INSTANCES, INSTANCE_BODY_MAX_BYTES, instanceSubject } from "../src/instances/routes";
import { cookieFor } from "./helpers/persons";
import { platformCtx } from "./helpers/tenant";
import { call, exec, one, rows, SUPERADMIN } from "./helpers/orgs";
import { INSTANCE_ID_RE, INSTANCE_PING_PATH, INSTANCE_REPORT_PATH, type PlatformInstancesResponse } from "@shared/instance-sharing";
import { LATEST_VERSION } from "@shared/version-core";
import { SUPPORT_MESSAGE_MAX, SUPPORT_SUBJECT_MAX, type SupportListResponse } from "@shared/support";

const e = env as unknown as Env;
const SELF: Env = { ...e, TROV_SELF_HOSTED: "true", PUBLIC_ORIGIN: "https://trov.acme.test", MAIL_FROM: "", SUPPORT_NOTIFY_EMAIL: "ops@acme.test" };
const PINGS: Env = { ...SELF, TROV_SHARE_INSTANCE: "true" };
const REPORTS: Env = { ...SELF, TROV_SHARE_REPORTS: "true" };
const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const HOUR = 3_600_000;

interface Sent { url: string; init: RequestInit; body: Record<string, unknown> }
function net(answer: () => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const sent: Sent[] = [];
  const f = (async (u: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(u), init: init!, body: JSON.parse(String(init!.body)) });
    return answer();
  }) as typeof fetch;
  return { sent, f };
}
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const identity = () => one<{ instance_id: string; last_ping_at: string | null }>(`SELECT instance_id, last_ping_at FROM instance_identity`);
interface Stored { id: number; kind: string; subject: string; message: string; reporter: string | null; contact_email: string | null; from_org: string | null; from_org_slug: string | null; route: string | null; app_version: string | null; user_agent: string | null; mail_status: string | null; from_instance: string | null; forward_status: string | null; forward_at: string | null }
const stored = () => rows<Stored>(`SELECT * FROM support_reports ORDER BY id`);

describe("the migration", () => {
  it("is additive, and neither table names an organization", async () => {
    const own = env.TEST_MIGRATIONS.find((m) => m.name === "0098_self_host_sharing.sql")!;
    for (const q of own.queries) expect(q.replace(/--.*$/gm, "").trim()).toMatch(/^(CREATE TABLE IF NOT EXISTS|CREATE INDEX IF NOT EXISTS|ALTER TABLE support_reports ADD COLUMN)/);
    for (const t of ["instance_identity", "instance_pings"]) expect(await rows(`SELECT name FROM pragma_table_info(?) WHERE name = 'org_id'`, t)).toEqual([]);
  });
});

describe("the daily ping (self-hosted)", () => {
  it("off unless the var is \"true\" on a self-hosted copy: nothing is sent, and no id is made", async () => {
    const n = net();
    for (const off of [SELF, { ...SELF, TROV_SHARE_INSTANCE: "" }, { ...SELF, TROV_SHARE_INSTANCE: "1" }, { ...SELF, TROV_SHARE_INSTANCE: "false" }, REPORTS, { ...e, TROV_SHARE_INSTANCE: "true" }] as Env[]) {
      await sendInstancePing(off, platformCtx(), NOW, n.f);
    }
    expect(n.sent).toEqual([]);
    expect(await identity()).toBeNull();
  });

  it("sends exactly an id and a version, to trov.dev, following no redirect", async () => {
    const n = net();
    await sendInstancePing(PINGS, platformCtx(), NOW, n.f);
    const me = (await identity())!;
    expect(me.instance_id).toMatch(INSTANCE_ID_RE);
    expect(me.last_ping_at).toBe(new Date(NOW).toISOString());
    expect(n.sent).toHaveLength(1);
    expect(n.sent[0].url).toBe("https://trov.dev/api/instances/ping");
    expect(n.sent[0].body).toEqual({ instance_id: me.instance_id, version: LATEST_VERSION });
    expect(n.sent[0].init).toMatchObject({ method: "POST", redirect: "manual", headers: { "content-type": "application/json" } });
    expect(n.sent[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  it("once a day off an hourly cron, under one id", async () => {
    const n = net();
    for (let h = 0; h <= 48; h++) await sendInstancePing(PINGS, platformCtx(), NOW + h * HOUR, n.f);
    expect(n.sent).toHaveLength(3); // hours 0, 24 and 48
    expect(new Set(n.sent.map((s) => s.body.instance_id)).size).toBe(1);
    await sendInstancePing(PINGS, platformCtx(), NOW + 48 * HOUR + PING_EVERY_MS - 1, n.f);
    expect(n.sent).toHaveLength(3);
  });

  it("a refusal, a redirect or a failed fetch never throws and does not start the day: the next tick tries again", async () => {
    const err = quiet();
    const bad = [() => new Response("no", { status: 429 }), () => new Response(null, { status: 302, headers: { location: "https://elsewhere.test" } }), () => { throw new TypeError("offline"); }];
    for (const [i, answer] of bad.entries()) {
      const n = net(answer);
      await sendInstancePing(PINGS, platformCtx(), NOW + i * HOUR, n.f);
      expect(n.sent).toHaveLength(1);
      expect((await identity())!.last_ping_at).toBeNull();
    }
    expect(JSON.stringify(err.mock.calls)).not.toContain((await identity())!.instance_id);
    const n = net();
    await sendInstancePing(PINGS, platformCtx(), NOW + 3 * HOUR, n.f);
    expect((await identity())!.last_ping_at).toBe(new Date(NOW + 3 * HOUR).toISOString());
  });

  it("two first sends at once agree on one id", async () => {
    const [a, b] = await Promise.all([instanceIdentity(platformCtx()), instanceIdentity(platformCtx())]);
    expect(a.instance_id).toBe(b.instance_id);
  });

  it("rides the hourly housekeeping (the daily trigger), not the weekly or the repo one", async () => {
    const n = net();
    vi.stubGlobal("fetch", n.f);
    const pings = () => n.sent.filter((s) => s.url.endsWith(INSTANCE_PING_PATH)).length;
    const tick = (cron: string, over: Env) => worker.scheduled({ cron, scheduledTime: NOW, noRetry() {} } as ScheduledController, over, createExecutionContext());
    await tick(WEEKLY_CRON, PINGS);
    await tick(REPO_CRON, PINGS);
    await tick(DAILY_CRON, SELF);
    expect(pings()).toBe(0);
    await tick(DAILY_CRON, PINGS);
    expect(pings()).toBe(1);
  });
});

describe("copying a report (self-hosted)", () => {
  const BODY = { kind: "bug", subject: "Board drag", message: "It snaps back.\nEvery time.", route: "#tickets/7", org: "mossgrove", app_version: "9.99", user_agent: "UA-CANARY" };
  const submit = async (over: Env, body: unknown = BODY, o: { cookie?: string; path?: string; exec?: ExecutionContext } = {}) => {
    const res = await app.request(o.path ?? "/api/support", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.9", ...(o.cookie ? { cookie: o.cookie } : {}) }, body: JSON.stringify(body) }, over, o.exec);
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const PUB = { email: "visitor@example.test", kind: "feedback", message: "Dark mode for the site?", page: "/", website: "", elapsed_ms: 9000 };

  it("off unless the var is \"true\" on a self-hosted copy: nothing is sent, no id is made, and the row says nothing", async () => {
    const n = net();
    vi.stubGlobal("fetch", n.f);
    const cookie = await cookieFor("melina");
    for (const off of [SELF, { ...SELF, TROV_SHARE_REPORTS: "1" }, PINGS, { ...e, TROV_SHARE_REPORTS: "true" }] as Env[]) {
      expect((await submit(off, BODY, { cookie })).status).toBe(201);
    }
    expect((await submit(SELF, PUB, { path: "/api/support/public" })).status).toBe(201);
    expect(n.sent).toEqual([]);
    expect(await identity()).toBeNull();
    expect((await stored()).map((s) => [s.forward_status, s.forward_at])).toEqual(Array(5).fill([null, null]));
  });

  it("a signed-in bug report: exactly the contract's keys, the OPERATOR's address, and nothing of the reporter, the org, the screen or the browser", async () => {
    const n = net();
    vi.stubGlobal("fetch", n.f);
    expect((await submit(REPORTS, BODY, { cookie: await cookieFor("melina") })).status).toBe(201);
    expect(n.sent).toHaveLength(1);
    expect(n.sent[0].url).toBe("https://trov.dev/api/instances/report");
    expect(n.sent[0].init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(n.sent[0].body).toEqual({
      instance_id: (await identity())!.instance_id, version: LATEST_VERSION, kind: "bug", subject: BODY.subject, message: BODY.message, contact: "ops@acme.test",
    });
    const wire = String(n.sent[0].init.body);
    for (const never of ["melina", "mossgrove", "#tickets", "UA-CANARY", "9.99", "trov.acme.test"]) expect(wire.toLowerCase()).not.toContain(never.toLowerCase());
    const [row] = await stored();
    expect(row).toMatchObject({ reporter: "melina", forward_status: "sent", from_instance: null });
    // The instance's own Platform › Support shows the outcome.
    const list = await call<SupportListResponse>("GET", "/api/platform/support", await cookieFor(SUPERADMIN));
    expect(list.json.reports[0]).toMatchObject({ forward: { status: "sent", at: row.forward_at }, from_instance: null });
  });

  it("the signed-out form too, filed under its first line; the visitor's address is never sent, and no operator address is null", async () => {
    const n = net();
    vi.stubGlobal("fetch", n.f);
    expect((await submit({ ...REPORTS, SUPPORT_NOTIFY_EMAIL: "" }, PUB, { path: "/api/support/public" })).status).toBe(201);
    expect(n.sent.map((s) => s.body)).toEqual([{ instance_id: expect.any(String), version: LATEST_VERSION, kind: "feedback", subject: PUB.message, message: PUB.message, contact: null }]);
  });

  it("a question is for whoever runs the instance: never sent, by the route or the function", async () => {
    const n = net();
    vi.stubGlobal("fetch", n.f);
    expect((await submit(REPORTS, { ...BODY, kind: "question" }, { cookie: await cookieFor("melina") })).status).toBe(201);
    await forwardReport(REPORTS, platformCtx(), { id: 1, kind: "question", subject: "s", message: "m" }, n.f);
    expect(n.sent).toEqual([]);
    expect((await stored())[0].forward_status).toBeNull();
  });

  it("a failed copy keeps the report, answers 201 and is marked failed", async () => {
    const err = quiet();
    const cookie = await cookieFor("melina");
    for (const answer of [() => { throw new TypeError("offline"); }, () => new Response("x", { status: 500 }), () => new Response(null, { status: 307, headers: { location: "https://elsewhere.test" } })]) {
      const n = net(answer);
      vi.stubGlobal("fetch", n.f);
      expect((await submit(REPORTS, BODY, { cookie })).status).toBe(201);
      expect(n.sent).toHaveLength(1);
    }
    expect((await stored()).map((s) => [s.message, s.forward_status])).toEqual(Array(3).fill([BODY.message, "failed"]));
    expect(JSON.stringify(err.mock.calls)).not.toContain("snaps back");
  });

  it("does not hold up the answer: with an ExecutionContext the copy finishes in the background", async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    vi.stubGlobal("fetch", net(async () => { await gate; return Response.json({ ok: true }); }).f);
    const exec = createExecutionContext();
    expect((await submit(REPORTS, BODY, { cookie: await cookieFor("melina"), exec })).status).toBe(201);
    expect((await stored())[0].forward_status).toBeNull();
    release();
    await waitOnExecutionContext(exec);
    expect((await stored())[0].forward_status).toBe("sent");
  });

  it("the largest report the form takes is one trov.dev accepts", async () => {
    // U+0001 is six bytes once escaped: the worst case for the receiver's byte cap.
    const id = (await exec(`INSERT INTO support_reports (kind, subject, message, reporter, created_at) VALUES ('bug', 's', 'm', 'melina', 't')`)).meta.last_row_id;
    const toTrovDev = (async (u: RequestInfo | URL, init?: RequestInit) => app.request(new URL(String(u)).pathname, init, e)) as typeof fetch;
    const message = `x${"\u0001".repeat(SUPPORT_MESSAGE_MAX - 2)}x`;
    await forwardReport(REPORTS, platformCtx(), { id, kind: "bug", subject: "s".repeat(SUPPORT_SUBJECT_MAX), message }, toTrovDev);
    const [mine, theirs] = await stored();
    expect(mine.forward_status).toBe("sent");
    expect(theirs).toMatchObject({ message, contact_email: "ops@acme.test", from_instance: (await identity())!.instance_id });
  });
});

// ── trov.dev's side ──────────────────────────────────────────────────────────
const ID = "3f2b8c1e-9a4d-4c6f-8b21-0d5e7f9a1c3b";
const idN = (n: number) => `3f2b8c1e-9a4d-4c6f-8b21-${n.toString(16).padStart(12, "0")}`;
const PING = { instance_id: ID, version: "0.22" };
const REPORT = { instance_id: ID, version: "0.22", kind: "bug", subject: "Board drag", message: "It snaps back.", contact: "ops@acme.test" };
async function post(path: string, body: unknown, o: { headers?: Record<string, string>; env?: Env; raw?: BodyInit } = {}) {
  const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json", ...o.headers }, body: o.raw ?? JSON.stringify(body) }, o.env ?? e);
  return { status: res.status, headers: res.headers, json: (await res.json().catch(() => null)) as Record<string, unknown> };
}
const counters = () => rows<{ subject: string; action: string; count: number }>(`SELECT subject, action, count FROM abuse_counters ORDER BY action, subject`);
const fill = (subject: string, action: string, count: number) =>
  exec(`INSERT INTO abuse_counters (subject, action, bucket, count, last_at) VALUES (?, ?, ?, ?, ?)`, subject, action, new Date().toISOString().slice(0, 10), count, new Date().toISOString());

describe("POST /api/instances/ping", () => {
  it("keeps the first time seen, moves the version and the last, and answers with nothing else", async () => {
    expect(await post(INSTANCE_PING_PATH, PING)).toMatchObject({ status: 200, json: { ok: true } });
    await exec(`UPDATE instance_pings SET first_seen_at = '2026-01-01T00:00:00.000Z', last_seen_at = '2026-01-01T00:00:00.000Z'`);
    const again = await post(INSTANCE_PING_PATH, { ...PING, version: "0.23", hostname: "trov.acme.test" });
    expect(again.json).toEqual({ ok: true });
    expect(await rows(`SELECT * FROM instance_pings`)).toEqual([{ instance_id: ID, version: "0.23", first_seen_at: "2026-01-01T00:00:00.000Z", last_seen_at: expect.stringMatching(/^20(2[6-9]|[3-9])/) }]);
    expect((await one<{ last_seen_at: string }>(`SELECT last_seen_at FROM instance_pings`))!.last_seen_at).not.toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("POST /api/instances/report", () => {
  it("is filed for Platform with no reporter and no mail, even beside a session cookie", async () => {
    const mailed = net();
    vi.stubGlobal("fetch", mailed.f);
    const r = await post(INSTANCE_REPORT_PATH, { ...REPORT, reporter: "melina", route: "#x", org: "mossgrove" }, {
      headers: { cookie: await cookieFor("melina"), "user-agent": "UA-CANARY" }, env: { ...e, SUPPORT_NOTIFY_EMAIL: "owner@trov.test", NOTIFICATIONS_MODE: "resend", RESEND_API_KEY: "re_test" },
    });
    expect([r.status, r.json]).toEqual([200, { ok: true }]);
    expect(mailed.sent).toEqual([]);
    expect(await stored()).toEqual([expect.objectContaining({
      kind: "bug", subject: "Board drag", message: "It snaps back.", reporter: null, contact_email: "ops@acme.test", from_instance: ID, app_version: "0.22",
      from_org: null, from_org_slug: null, route: null, user_agent: null, mail_status: null, forward_status: null,
    })]);
  });

  it("an instance with no address reads as null in Platform, and an empty subject is the message's first line", async () => {
    expect((await post(INSTANCE_REPORT_PATH, { ...REPORT, kind: "feedback", contact: null, subject: "", message: " More of that.\r\nPlease. " })).status).toBe(200);
    const list = await call<SupportListResponse>("GET", "/api/platform/support", await cookieFor(SUPERADMIN));
    expect(list.json.reports[0]).toMatchObject({
      kind: "feedback", subject: "More of that.", message: "More of that.\nPlease.", reporter: null, contact_email: null, from_instance: ID, forward: null, org: null,
      mail: { status: null, at: null, error: null },
    });
  });
});

describe("both: what is refused", () => {
  const nothing = async () => {
    expect(await stored()).toEqual([]);
    expect(await rows(`SELECT * FROM instance_pings`)).toEqual([]);
    expect(await counters()).toEqual([]);
  };

  it("a bad shape is 400, and spends nothing", async () => {
    for (const bad of [null, [], "x", {}, { ...PING, instance_id: "not-a-uuid" }, { ...PING, instance_id: ID.toUpperCase() }, { version: "0.22" }, { ...PING, version: "" }, { ...PING, version: "0.22 <b>" }, { ...PING, version: "v".repeat(33) }, { ...PING, version: 22 }]) {
      expect((await post(INSTANCE_PING_PATH, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    for (const over of [{ kind: "question" }, { kind: "praise" }, { message: "" }, { message: "  \n " }, { message: "m".repeat(SUPPORT_MESSAGE_MAX + 1) }, { subject: "s".repeat(SUPPORT_SUBJECT_MAX + 1) }, { subject: undefined, message: undefined },
      { contact: "a@b.co, c@d.co" }, { contact: "" }, { contact: undefined }, { contact: "nobody" }, { instance_id: "x" }, { version: null }]) {
      expect((await post(INSTANCE_REPORT_PATH, { ...REPORT, ...over })).status, JSON.stringify(over).slice(0, 60)).toBe(400);
    }
    await nothing();
  });

  it("anything but JSON is 400, a bearer 403, a GET is no route", async () => {
    for (const [path, body] of [[INSTANCE_PING_PATH, PING], [INSTANCE_REPORT_PATH, REPORT]] as const) {
      expect((await post(path, body, { headers: { "content-type": "text/plain" } })).status).toBe(400);
      expect((await post(path, body, { raw: "{not json" })).status).toBe(400);
      expect((await post(path, body, { headers: { authorization: "Bearer trov_mcp_anything" } })).status).toBe(403);
      expect((await app.request(path, {}, e)).status).toBe(404);
    }
    await nothing();
  });

  it("a body past the cap is 413, counted as it is read: a declared length that lies is no help", async () => {
    const big = JSON.stringify({ ...REPORT, pad: "p".repeat(INSTANCE_BODY_MAX_BYTES) });
    for (const path of [INSTANCE_PING_PATH, INSTANCE_REPORT_PATH]) {
      expect((await post(path, null, { raw: big })).status).toBe(413);
      expect((await post(path, null, { raw: big, headers: { "content-length": "10" } })).status).toBe(413);
    }
    await nothing();
  });

  it("a self-hosted copy collects nothing: 404 for all three routes", async () => {
    expect((await post(INSTANCE_PING_PATH, PING, { env: SELF })).status).toBe(404);
    expect((await post(INSTANCE_REPORT_PATH, REPORT, { env: SELF })).status).toBe(404);
    expect((await app.request("/api/platform/instances", { headers: { cookie: await cookieFor(SUPERADMIN) } }, SELF)).status).toBe(404);
    await nothing();
  });
});

describe("both: the limits", () => {
  const KINDS = [
    [INSTANCE_PING_PATH, (id: string) => ({ ...PING, instance_id: id }), "instance_ping", "instance_ping_all"],
    [INSTANCE_REPORT_PATH, (id: string) => ({ ...REPORT, instance_id: id }), "instance_report", "instance_report_all"],
  ] as const;

  it("per instance id, never by client address (Workers share one)", async () => {
    for (const [path, body, each] of KINDS) {
      const headers = { "cf-connecting-ip": "2a06:98c0:3600::103" };
      for (let i = 0; i < LIMITS[each].max; i++) expect((await post(path, body(ID), { headers })).status, `${path} #${i}`).toBe(200);
      const r = await post(path, body(ID), { headers });
      expect([r.status, r.json.error]).toEqual([429, "rate_limited"]);
      expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(r.headers.get("retry-after")).toBe(String(r.json.retry_after));
      expect((await post(path, body(idN(1)), { headers })).status).toBe(200); // the same address, another instance
    }
  });

  it("everyone's cap comes first: past it, invented ids write no row at all", async () => {
    for (const [path, body, each, all] of KINDS) {
      await fill(ALL_INSTANCES, all, LIMITS[all].max);
      for (let i = 0; i < 3; i++) expect((await post(path, body(idN(i)))).status).toBe(429);
      expect((await counters()).filter((c) => c.action === each)).toEqual([]);
    }
    expect(await stored()).toEqual([]);
    expect(await rows(`SELECT * FROM instance_pings`)).toEqual([]);
  });

  it("the counters go with the daily prune", async () => {
    await post(INSTANCE_PING_PATH, PING);
    await post(INSTANCE_REPORT_PATH, REPORT);
    expect((await counters()).map((c) => [c.subject, c.action])).toEqual([[instanceSubject(ID), "instance_ping"], [ALL_INSTANCES, "instance_ping_all"], [instanceSubject(ID), "instance_report"], [ALL_INSTANCES, "instance_report_all"]]);
    expect(await pruneLimits(platformCtx(), new Date(Date.now() + 3 * 24 * HOUR))).toBe(4);
  });
});

describe("GET /api/platform/instances", () => {
  it("counts by last seen, and lists the versions of the last 30 days, most first", async () => {
    const ago = (d: number) => new Date(Date.now() - d * 24 * HOUR).toISOString();
    const add = (n: number, version: string, days: number) => exec(`INSERT INTO instance_pings (instance_id, version, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)`, idN(n), version, ago(200), ago(days));
    const cookie = await cookieFor(SUPERADMIN);
    expect((await call<PlatformInstancesResponse>("GET", "/api/platform/instances", cookie)).json).toEqual({ active_7d: 0, active_30d: 0, total: 0, versions: [] });
    await add(1, "0.21", 1); await add(2, "0.22", 2); await add(3, "0.22", 20); await add(4, "0.19", 60);
    const r = await call<PlatformInstancesResponse>("GET", "/api/platform/instances", cookie);
    expect([r.status, r.json]).toEqual([200, { active_7d: 2, active_30d: 3, total: 4, versions: [{ version: "0.22", count: 2 }, { version: "0.21", count: 1 }] }]);
    for (let i = 10; i < 40; i++) await add(i, `1.${i}`, 1);
    expect((await call<PlatformInstancesResponse>("GET", "/api/platform/instances", cookie)).json.versions).toHaveLength(20);
  });

  it("a superadmin's session only: 401 signed out, 404 for anyone else, 403 with a bearer", async () => {
    expect((await call("GET", "/api/platform/instances", "")).status).toBe(401);
    expect((await call("GET", "/api/platform/instances", await cookieFor("melina"))).status).toBe(404);
    expect((await call("GET", "/api/platform/instances", await cookieFor(SUPERADMIN), undefined, { headers: { authorization: "Bearer trov_mcp_x" } })).status).toBe(403);
  });
});
