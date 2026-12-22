// Digests are opt-in (0099_digests_opt_in): off by default, one operator switch over all of them, and one note to the
// people who were here before.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { app } from "../src/routes";
import { all, first, run } from "./helpers/db";
import { cookieFor, seedPerson } from "./helpers/persons";
import { digestsOn as optIn } from "./helpers/digests-on";
import { platformCtx, systemCtx } from "./helpers/tenant";
import { digestsOn } from "../src/platform/email";
import { handleNotificationCron, prewarmDigests, DAILY_CRON } from "../src/notifications/cron";
import { briefAudience } from "../src/data/person-brief";
import { ingestAdrDraft } from "../src/consumer";

const FRI = new Date("2026-09-11T12:00:00.000Z"); // 08:00 in New York
const outbox = () => all<{ user_id: string }>(env.DB, `SELECT user_id FROM notification_outbox`);
const address = (h: string) => run(env.DB, `UPDATE persons SET email = ?, email_unsubscribed = 0 WHERE handle = ?`, `${h}@example.com`, h);
const pref = (h: string, kind: string, cadence: string) =>
  run(env.DB, `INSERT INTO notification_prefs (org_id, user_id, kind, cadence, updated_at) VALUES ('org_saplinglearn', ?, ?, ?, 't')`, h, kind, cadence);
const waiting = () => ingestAdrDraft(systemCtx(), { title: "Pending", context: "c", decision: "d", rationale: "r", confidence: "high" }, "agent");
const req = (path: string, cookie: string, method = "GET", body?: unknown) =>
  app.request(path, { method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }, env);

describe("off by default", () => {
  it("with no choice made nobody gets a digest, or even a row; one person's own choice sends to them alone", async () => {
    for (const h of ["ann", "ben"]) { await seedPerson(h); await address(h); }
    await waiting();
    await handleNotificationCron(env, DAILY_CRON, FRI);
    expect(await outbox()).toEqual([]);
    expect(await prewarmDigests(env, new Date(FRI.getTime() - 10 * 60_000))).toBe(0);
    await pref("ann", "review_queue", "daily");
    await handleNotificationCron(env, DAILY_CRON, FRI);
    expect((await outbox()).map((r) => r.user_id)).toEqual(["ann"]);
  });

  it("the brief is written for a digest only when that person's digest carries it", async () => {
    await seedPerson("ann"); await address("ann");
    await optIn();
    expect((await briefAudience(systemCtx(), "ann"))?.digest).toBe(true);
    await pref("ann", "my_work", "off");
    expect((await briefAudience(systemCtx(), "ann"))?.digest).toBe(false);
  });
});

describe("the migration", () => {
  it("turns every org's default off, keeps a person's own choice, and marks who is to be told", async () => {
    const FILE = "0099_digests_opt_in.sql";
    const sql = env.TEST_MIGRATIONS.find((m) => m.name === FILE)!;
    await seedPerson("ann"); await address("ann");
    await seedPerson("ben"); await address("ben");
    await run(env.DB, `UPDATE persons SET email_unsubscribed = 1 WHERE handle = 'ben'`);
    await optIn();
    await pref("ann", "my_work", "weekly");
    for (const q of sql.queries.filter((x) => /^\s*(--[^\n]*\n\s*)*UPDATE/i.test(x))) await env.DB.prepare(q).run();
    expect((await all<{ c: string }>(env.DB, `SELECT DISTINCT default_cadence AS c FROM notification_policy`)).map((r) => r.c)).toEqual(["off"]);
    expect(await first(env.DB, `SELECT cadence FROM notification_prefs WHERE user_id = 'ann'`)).toEqual({ cadence: "weekly" });
    expect(await first(env.DB, `SELECT digests_notice AS n FROM persons WHERE handle = 'ann'`)).toEqual({ n: 1 });
    expect(await first(env.DB, `SELECT digests_notice AS n FROM persons WHERE handle = 'ben'`)).toEqual({ n: 0 });
  });
});

describe("Platform › Email: the operator's switch", () => {
  it("is a superadmin's alone (404 to anyone else), refuses a non-boolean, and is recorded once per move", async () => {
    const member = await cookieFor("someone");
    expect((await req("/api/platform/email", member)).status).toBe(404);
    expect((await req("/api/platform/email", member, "PUT", { digests: false })).status).toBe(404);
    const root = await cookieFor("root");
    await run(env.DB, `INSERT OR IGNORE INTO platform_admins (person, granted_at, granted_by) VALUES ('root', 't', 'root')`);
    expect(await (await req("/api/platform/email", root)).json()).toEqual({ digests: true });
    expect((await req("/api/platform/email", root, "PUT", { digests: "no" })).status).toBe(400);
    for (let i = 0; i < 2; i++) expect(await (await req("/api/platform/email", root, "PUT", { digests: false })).json()).toEqual({ digests: false });
    expect(await digestsOn(platformCtx())).toBe(false);
    expect(await all(env.DB, `SELECT actor, action FROM org_admin_audit WHERE action LIKE 'platform.digests.%'`)).toEqual([{ actor: "root", action: "platform.digests.off" }]);
  });

  it("off: no digest for anyone who chose one, no test send, and Settings says so; on again: choices apply", async () => {
    await seedPerson("ann"); await address("ann"); await optIn(); await waiting();
    const flip = (v: string) => run(env.DB, `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES ('email_digests', ?, 't', 'root') ON CONFLICT(key) DO UPDATE SET value = excluded.value`, v);
    await flip("off");
    await handleNotificationCron(env, DAILY_CRON, FRI);
    expect(await outbox()).toEqual([]);
    const admin = await cookieFor("admin-user");
    expect((await req("/api/o/mossgrove/notifications/test-send", admin, "POST", { cadence: "daily", sample: true })).status).toBe(409);
    expect(await (await req("/api/o/mossgrove/notifications/prefs", admin)).json()).toMatchObject({ stopped: true });
    await flip("on");
    await handleNotificationCron(env, DAILY_CRON, FRI);
    expect((await outbox()).map((r) => r.user_id)).toContain("ann");
  });
});

describe("the note, once", () => {
  it("is on /auth/me until dismissed, waits while the switch is off, and a new person never gets it", async () => {
    const ann = await cookieFor("ann"), ben = await cookieFor("ben");
    await run(env.DB, `UPDATE persons SET digests_notice = 1 WHERE handle = 'ann'`);
    const notice = async (c: string) => ((await (await req("/auth/me", c)).json()) as { digests_notice: boolean }).digests_notice;
    expect([await notice(ann), await notice(ben)]).toEqual([true, false]);
    await run(env.DB, `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES ('email_digests', 'off', 't', 'root')`);
    expect(await notice(ann)).toBe(false);
    await run(env.DB, `DELETE FROM platform_settings`);
    expect((await req("/auth/me/digests-notice/dismiss", ann, "POST")).status).toBe(200);
    expect(await notice(ann)).toBe(false);
  });
});
