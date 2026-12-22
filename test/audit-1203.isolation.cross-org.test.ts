/**
 * Security audit 1203, phase 3 (cross-org surfaces by design): agent links, shared Ask conversations and a person
 * in two orgs (phase-3-isolation-gaps.md).
 *
 * Each finding's test asserts the SECURE behaviour. It was an `it.fails` while the finding was open and became a
 * plain `it` with its fix (branch sec/fix-audit-1203; FIXES.md). Setup runs inside
 * `arrange()`, which rethrows: a broken harness fails the test and is never mistaken for a fixed finding.
 *
 * Nothing here leaves the test Worker: requests go through `app.request` / `worker.fetch` with the test env, and
 * a digest is "sent" by the local delivery (rows in D1, no network).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { app } from "../src/routes";
import worker from "../src/index";
import { removeMember } from "../src/orgs/repo";
import { runDigest } from "../src/notifications/run";
import { localDelivery } from "../src/notifications/delivery";
import { create_ticket } from "../src/tools/tickets";
import { sha256Hex } from "../src/tools/artifacts";
import { TicketCreate } from "@shared/tickets";
import { first } from "./helpers/db";
import { cookieFor, seedPerson, FIXTURE_ADMIN } from "./helpers/persons";
import { ORG_A, ORG_B, ensureMember, platformCtx, systemCtx, tenantCtx } from "./helpers/tenant";
import { digestsOn } from "./helpers/digests-on";

beforeEach(digestsOn);

const ORIGIN = "https://trov.test";
const FRI = new Date("2026-09-11T12:00:00.000Z"); // Friday 08:00 ET: a daily digest's send time

async function arrange<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch (err) {
    console.error("audit-1203 setup failed:", err instanceof Error ? err.stack : String(err));
    throw err; // the findings are plain tests now: a broken setup must fail the test, not pass it
  }
}
const must = (cond: unknown, what: string): void => { if (!cond) throw new Error(`setup: ${what}`); };

async function send(method: string, path: string, cookie: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await app.request(`${ORIGIN}${path}`, {
    method, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, env);
  return { status: res.status, json: await res.json().catch(() => null) };
}
const exec = { waitUntil() {}, passThroughException() {} } as unknown as ExecutionContext;

describe("AUD-T3 cross-org: findings, fixed (each asserts the secure behaviour)", () => {
  it("AUD-T3-03: the address an org's admin typed for a member is not where ANOTHER org's digest for that person goes", async () => {
    const ADMIN_TYPED = "people-ops@first-org.example";
    const MOVER = "aud-x-mover";
    const got = await arrange(async () => {
      // A member of Mossgrove only (no Sample workspace, like everyone from before 0087_sample_orgs). Their address
      // is the one their sign-in provider verified (`verified`: what a real GitHub sign-in records on the identity) —
      // the fix sends another org's digest THERE, so without it nothing would be sent and nothing asserted.
      await seedPerson(MOVER, { email: "mover@personal.example", verified: true });
      const admin = await cookieFor(FIXTURE_ADMIN);
      // The org's admin sets the member's address: allowed, because the member is in no other org RIGHT NOW.
      const set = await send("PUT", `/api/o/mossgrove/notifications/persons/${MOVER}`, admin, { email: ADMIN_TYPED });
      must(set.status === 200, `the admin's write is accepted (${set.status} ${JSON.stringify(set.json)})`);
      // Later the person leaves that org and joins another one. Nothing about the address is revisited.
      await ensureMember(MOVER, "member", ORG_B);
      await removeMember(platformCtx(MOVER), await tenantCtx(MOVER), MOVER);
      must(!(await first(env.DB, `SELECT 1 AS x FROM memberships WHERE org_id = ? AND user_id = ?`, ORG_A, MOVER)), "the person has left the first org");
      // The second org's work, then its daily digest.
      await create_ticket(systemCtx(ORG_B), TicketCreate.parse({ title: "Acme-only: rotate the billing webhook secret", assignees: [MOVER] }), MOVER);
      await runDigest(systemCtx(ORG_B), platformCtx(), "daily", FRI, { delivery: localDelivery(systemCtx(ORG_B)) });
      const mail = await first<{ to_address: string; text: string }>(env.DB,
        `SELECT to_address, text FROM notification_outbox_bodies WHERE idempotency_key = ?`, `${ORG_B}:${MOVER}:daily:2026-09-11`);
      must(mail, "the second org's digest for the person was sent");
      must(mail!.text.includes("Acme-only: rotate the billing webhook secret"), "the digest carries the second org's content");
      return mail!;
    });
    expect(got, "the setup ran (a plain test must not pass on a setup that threw)").not.toBeNull();
    if (!got) return;
    // Secure: the second org's content goes to an address the PERSON chose (or a provider verified), never to the
    // mailbox an admin of an org they are no longer in typed.
    expect(got.to_address, "the second org's digest went to the address the first org's admin typed").not.toBe(ADMIN_TYPED);
  });

  it("AUD-T3-04: an artifact upload URL does not outlive its minter's removal from the org", async () => {
    const LEAVER = "aud-x-uploader";
    const got = await arrange(async () => {
      const admin = await cookieFor(FIXTURE_ADMIN);
      must(admin, "an admin");
      const member = await cookieFor(LEAVER);
      const pdf = new TextEncoder().encode("%PDF-1.7 audit-1203 upload after removal");
      const mint = await send("POST", "/api/o/mossgrove/artifacts/upload-url", member,
        { kind: "pdf", size_bytes: pdf.byteLength, sha256: await sha256Hex(pdf), filename: "after.pdf", title: "Aud X2 after removal", area: "api" });
      must(mint.status === 201 && typeof mint.json?.upload_url === "string", `an upload URL was minted (${mint.status})`);
      // An admin removes the member. Their MCP tokens and grants into the org are revoked in the same batch.
      await removeMember(platformCtx(FIXTURE_ADMIN), await tenantCtx(FIXTURE_ADMIN), LEAVER);
      must(!(await first(env.DB, `SELECT 1 AS x FROM memberships WHERE org_id = ? AND user_id = ?`, ORG_A, LEAVER)), "the member is removed");
      must((await send("GET", "/api/o/mossgrove/artifacts", member)).status === 404, "the removed member's session reaches nothing in the org");
      // The URL minted before the removal is used after it.
      const put = await worker.fetch(new Request(`${ORIGIN}${new URL(mint.json.upload_url).pathname}`, { method: "PUT", body: pdf }), env, exec);
      await put.arrayBuffer().catch(() => undefined);
      const landed = await first<{ n: number }>(env.DB,
        `SELECT COUNT(*) AS n FROM artifact_versions v JOIN artifact_pages p ON p.id = v.page_id AND p.org_id = v.org_id WHERE p.org_id = ? AND p.slug = ?`, ORG_A, mint.json.slug);
      return { status: put.status, versions: landed?.n ?? 0 };
    });
    if (!got) return;
    // Secure: like the download URL (src/artifacts/download.ts re-reads the membership), the write is refused.
    expect(got, "a removed member's upload URL still wrote a version into the org").toEqual({ status: 404, versions: 0 });
  });
});

describe("AUD-T3 cross-org: verified fine (pins no other test holds)", () => {
  it("a person in two orgs: the title one org's admin gives them is that membership's — the other org and the person row are untouched", async () => {
    const BOTH = "aud-x-both";
    await seedPerson(BOTH);
    await ensureMember(BOTH, "member", ORG_B);
    const admin = await cookieFor(FIXTURE_ADMIN);
    const both = await cookieFor(BOTH);
    const put = await send("PUT", `/api/o/mossgrove/members/${BOTH}`, admin, { title: "Set by the first org", responsibilities: "First org's notes" });
    expect(put.status).toBe(200);
    expect((await send("GET", "/api/o/mossgrove/me", both)).json).toMatchObject({ title: "Set by the first org", responsibilities: "First org's notes" });
    expect((await send("GET", "/api/o/acme/me", both)).json).toMatchObject({ role: "member", title: null, responsibilities: null });
    // The global person row's old columns (0036) are not written by the org route: nothing another org reads moved.
    expect(await first(env.DB, `SELECT role, responsibilities FROM persons WHERE handle = ?`, BOTH)).toEqual({ role: null, responsibilities: null });
  });

  it("a person in two orgs: once they are, NEITHER org's admin can set their address — and the person's own write is the one that lands", async () => {
    const BOTH = "aud-x-both-mail";
    await seedPerson(BOTH, { email: "theirs@personal.example" });
    await ensureMember(BOTH, "member", ORG_B);
    await ensureMember("aud-x-boss", "owner", ORG_B);
    const boss = await cookieFor("aud-x-boss", { member: false });
    const admin = await cookieFor(FIXTURE_ADMIN);
    for (const [slug, cookie] of [["mossgrove", admin], ["acme", boss]] as const) {
      const r = await send("PUT", `/api/o/${slug}/notifications/persons/${BOTH}`, cookie, { email: `typed-by-${slug}@example.com` });
      expect([slug, r.status, r.json]).toEqual([slug, 409, { error: "email_not_yours_to_set" }]);
    }
    expect(await first(env.DB, `SELECT email FROM persons WHERE handle = ?`, BOTH)).toEqual({ email: "theirs@personal.example" });
  });

  it("a person in two orgs: their Ask instructions are kept per org — what they wrote in one is not read in the other", async () => {
    const BOTH = "aud-x-both-ask";
    await seedPerson(BOTH);
    await ensureMember(BOTH, "member", ORG_B);
    const both = await cookieFor(BOTH);
    const put = await send("PUT", "/api/o/mossgrove/ask/settings", both, { instructions: "First org only: our release train leaves on Tuesdays." });
    expect(put.status).toBe(200);
    expect((await send("GET", "/api/o/mossgrove/ask/settings", both)).json.instructions).toContain("release train");
    const other = await send("GET", "/api/o/acme/ask/settings", both);
    expect(other.status).toBe(200);
    expect(JSON.stringify(other.json)).not.toContain("release train");
    expect(await first(env.DB, `SELECT COUNT(*) AS n FROM person_ask_settings WHERE handle = ? AND org_id = ?`, BOTH, ORG_B)).toEqual({ n: 0 });
  });
});
