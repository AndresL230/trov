/**
 * Phase 4 — the Resend client behind the env gate. The HTTP request the client
 * builds is inspected at the Request/Response level (the codebase's stub
 * pattern); outcomes are asserted on outbox rows.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { systemCtx, platformCtx } from "./helpers/tenant";
import { all, run } from "./helpers/db";
import { ingestAdrDraft } from "../src/consumer";
import { resendDelivery, deliveryFor } from "../src/notifications/resend";
import { runDigest } from "../src/notifications/run";
import { seedPerson } from "./helpers/persons";
import type { OutboundMessage } from "../src/notifications/delivery";
import type { NotificationOutboxRow } from "@shared/rows";
import type { Env } from "../src/env";
import { digestsOn } from "./helpers/digests-on";

beforeEach(digestsOn);

const FRI = new Date("2026-09-11T12:00:00.000Z");
const MSG: OutboundMessage = {
  idempotencyKey: "AnyaL512:daily:2026-09-11", userId: "AnyaL512", to: "anya@example.com",
  subject: "Trov daily, Sep 11", html: "<p>hi</p>", text: "hi",
  unsubscribeUrl: "https://trov.example/u/AnyaL512.sig",
};

function capture(status = 200, body: unknown = { id: "em_123" }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("resendDelivery", () => {
  it("POSTs the message to Resend with the bearer key, from, the RFC 8058 one-click headers, and returns the id", async () => {
    const { calls, fetchImpl } = capture();
    const d = resendDelivery({ apiKey: "re_test", from: "Trov <trov@mail.example>", fetchImpl });
    const r = await d.send(MSG);
    expect(r.id).toBe("em_123");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].init.method).toBe("POST");
    expect(new Headers(calls[0].init.headers).get("authorization")).toBe("Bearer re_test");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ from: "Trov <trov@mail.example>", to: ["anya@example.com"], subject: "Trov daily, Sep 11", html: "<p>hi</p>", text: "hi" });
    // The https link alone: no mailto: alternative, since nothing reads the sending mailbox for unsubscribes.
    expect(body.headers["List-Unsubscribe"]).toBe("<https://trov.example/u/AnyaL512.sig>");
    expect(body.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("sends the message's idempotency key as Resend's Idempotency-Key", async () => {
    const { calls, fetchImpl } = capture();
    await resendDelivery({ apiKey: "re_test", from: "Trov <c@x>", fetchImpl }).send(MSG);
    expect(new Headers(calls[0].init.headers).get("idempotency-key")).toBe("AnyaL512:daily:2026-09-11");
  });

  it("a 409 invalid_idempotent_request (the key was already accepted, the body re-rendered) counts as delivered", async () => {
    const { fetchImpl } = capture(409, { name: "invalid_idempotent_request", message: "Same idempotency key used with a different request payload." });
    expect(await resendDelivery({ apiKey: "re_test", from: "Trov <c@x>", fetchImpl }).send(MSG)).toEqual({ id: null });
  });

  it("a 409 concurrent_idempotent_requests (the first send is still in flight) is a failure to retry", async () => {
    const { fetchImpl } = capture(409, { name: "concurrent_idempotent_requests", message: "in progress" });
    await expect(resendDelivery({ apiKey: "re_test", from: "Trov <c@x>", fetchImpl }).send(MSG)).rejects.toThrow(/409/);
  });

  it("throws with the provider's message on a non-2xx response", async () => {
    const { fetchImpl } = capture(422, { message: "Invalid `from` field" });
    const d = resendDelivery({ apiKey: "re_test", from: "bad", fetchImpl });
    await expect(d.send(MSG)).rejects.toThrow(/422.*Invalid `from` field/);
  });

  it("omits the List-Unsubscribe headers when the message has no unsubscribeUrl (transactional mail)", async () => {
    const { calls, fetchImpl } = capture();
    const d = resendDelivery({ apiKey: "re_test", from: "Trov <c@x>", fetchImpl });
    await d.send({ ...MSG, unsubscribeUrl: undefined });
    const body = JSON.parse(String(calls[0].init.body)) as { headers?: unknown };
    expect(body.headers).toBeUndefined();
  });
});

describe("deliveryFor — env gate, default local", () => {
  const base = env as unknown as Env;
  it("defaults to local when NOTIFICATIONS_MODE is unset", () => {
    expect(deliveryFor(systemCtx(), { ...base, NOTIFICATIONS_MODE: undefined, RESEND_API_KEY: "re_x" }, { from: "a@b" }).mode).toBe("local");
    expect(deliveryFor(systemCtx(), { ...base, NOTIFICATIONS_MODE: "local", RESEND_API_KEY: "re_x" }, { from: "a@b" }).mode).toBe("local");
  });
  it("resend mode without a key is a configuration error, never a silent fallback", () => {
    expect(() => deliveryFor(systemCtx(), { ...base, NOTIFICATIONS_MODE: "resend", RESEND_API_KEY: undefined }, { from: "a@b" })).toThrow(/RESEND_API_KEY/);
  });
  it("in resend mode a run stores the provider id and writes no local body", async () => {
    // AnyaL512 is pre-seeded by the global reset (email NULL) — seedPerson is
    // INSERT OR IGNORE, so force the email with an explicit UPDATE too.
    await seedPerson("AnyaL512", { name: "a", email: "anya@example.com" });
    await run(env.DB, `UPDATE persons SET email = 'anya@example.com' WHERE handle = 'AnyaL512'`);
    await ingestAdrDraft(systemCtx(), { title: "Pending decision", context: "c", decision: "d", rationale: "r", confidence: "high" }, "agent");
    const { fetchImpl } = capture(200, { id: "em_run" });
    const delivery = deliveryFor(systemCtx(), { ...base, NOTIFICATIONS_MODE: "resend", RESEND_API_KEY: "re_x" }, { from: "Trov <c@mail.example>", fetchImpl });
    expect(delivery.mode).toBe("resend");
    await runDigest(systemCtx(), platformCtx(), "daily", FRI, { delivery });
    const [row] = await all<NotificationOutboxRow>(env.DB, `SELECT * FROM notification_outbox`);
    expect(row).toMatchObject({ status: "sent", resend_id: "em_run" });
    expect(await all(env.DB, `SELECT * FROM notification_outbox_bodies`)).toHaveLength(0);
  });
});
