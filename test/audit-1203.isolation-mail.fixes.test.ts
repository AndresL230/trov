/**
 * Security audit 1203: what must STILL work after the fixes for AUD-T3-01, -02, -03 and AUD-T6-01, -02
 * (phase-3-isolation-gaps.md, phase-6-webhooks-hosting.md). The findings' own tests assert
 * the secure behaviour (test/audit-1203.isolation.test.ts, .isolation.cross-org.test.ts, .webhooks-hosting.test.ts);
 * these pin the legitimate behaviour beside each fix, and the edges the fixes added.
 *
 * Nothing here leaves the test Worker: requests go through `app.request` with the test env, a digest is "sent" by
 * the local delivery (rows in D1), and every network client is a stub at the `Response` level.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import { app } from "../src/routes";
import { TicketCreate } from "@shared/tickets";
import { renamePerson } from "../src/auth/persons";
import { ingestRepoRelease } from "../src/consumer";
import { deleteAccount } from "../src/deletion/person";
import { localDelivery } from "../src/notifications/delivery";
import { resendDelivery } from "../src/notifications/resend";
import { retryFailed } from "../src/notifications/retry";
import { orgAddressOf, runDigest } from "../src/notifications/run";
import { removeMember } from "../src/orgs/repo";
import { createSampleOrg } from "../src/orgs/sample";
import type { RepoEnvConfig } from "../src/repo/config";
import { pingHealth } from "../src/repo/poll";
import { readRelease, readTags, releaseEventsFromDelivery } from "../src/repo/releases";
import { putSnapshot } from "../src/repo/store";
import { create_ticket } from "../src/tools/tickets";
import { getRepoDashboard } from "../src/tools/repo";
import { all, first, run } from "./helpers/db";
import { newOrg } from "./helpers/deletion";
import { cookieFor, seedPerson, FIXTURE_ADMIN } from "./helpers/persons";
import { ENVS } from "./helpers/repo";
import { ORG_A, ORG_B, ensureMember, platformCtx, systemCtx, tenantCtx } from "./helpers/tenant";
import migration0093 from "../migrations/0093_email_provenance.sql?raw";
import { digestsOn } from "./helpers/digests-on";

beforeEach(digestsOn);

const e = env as unknown as Env;
const ORIGIN = "https://trov.test";
const OWNER_A = "AnyaL512"; // the seed's owner of Mossgrove (scripts/seed/reset.mjs)
const T = "2026-09-19T12:00:00.000Z";
const NOW = Date.parse("2026-09-20T12:00:00Z");
const FRI = new Date("2026-09-11T12:00:00.000Z"); // Friday 08:00 ET: a daily digest's send time

async function send(method: string, path: string, cookie: string, body?: unknown, over: Env = e): Promise<{ status: number; json: any }> {
  const res = await app.request(`${ORIGIN}${path}`, {
    method, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, over);
  return { status: res.status, json: await res.json().catch(() => null) };
}

afterEach(() => { vi.unstubAllGlobals(); });

// ── AUD-T3-01: the org's login map names MEMBERS only ───────────────────────

describe("AUD-T3-01: a mapped login still names a current member", () => {
  const REPO = "acme/widgets";
  const release = (tag: string, login: string) => ({
    id: tag.length, tag_name: tag, name: `Release ${tag}`, draft: false, prerelease: false, target_commitish: "main",
    published_at: T, created_at: T, author: { login }, body: `Notes for ${tag}.`, html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
  });

  it("the Repo dashboard names a member by their mapped login; a removal unnames them and rejoining names them again (the map row is kept)", async () => {
    const owner = await cookieFor(OWNER_A);
    await seedPerson("aud-f-stayer", { name: "Stays A Member" });
    await run(env.DB, `INSERT INTO identity_tasks (org_id, login, first_seen, status) VALUES (?, 'aud-f-stayer-alt', ?, 'pending')`, ORG_A, T);
    expect((await send("POST", "/api/o/mossgrove/identity-tasks/aud-f-stayer-alt/map", owner, { person: "aud-f-stayer" })).status).toBe(200);
    await run(env.DB,
      `INSERT INTO repo_events (org_id, repo, semantic_key, kind, number, state, actor_login, title, raw, provenance, occurred_at, recorded_at)
       VALUES (?, ?, 'gh:prs:92:opened', 'pr', 92, 'review', 'aud-f-stayer-alt', 'By the stayer', '{}', 'webhook', ?, ?)`, ORG_A, REPO, T, T);
    await putSnapshot(systemCtx(ORG_A), "prs_reconciled", { at: T }, T);
    const author = async () => {
      const prs = (await getRepoDashboard(await tenantCtx(OWNER_A), REPO, NOW, ENVS)).prs;
      if (prs.status !== "ok") throw new Error("the PR list is not readable");
      const a = prs.data.rows.find((row) => row.author.login === "aud-f-stayer-alt")?.author;
      return `handle=${a?.handle} name=${a?.name}`;
    };
    expect(await author()).toBe("handle=aud-f-stayer name=Stays A Member");

    expect((await send("DELETE", "/api/o/mossgrove/members/aud-f-stayer", owner)).status).toBe(200);
    expect(await author()).toBe("handle=null name=null");
    // Nothing was deleted: the org's own record of the mapping is still there, and it resolves again on rejoining.
    expect(await first(env.DB, `SELECT person FROM org_login_map WHERE org_id = ? AND github_login = 'aud-f-stayer-alt'`, ORG_A)).toEqual({ person: "aud-f-stayer" });
    await ensureMember("aud-f-stayer", "member", ORG_A);
    expect(await author()).toBe("handle=aud-f-stayer name=Stays A Member");
  });

  it("a release and a tag read `by` as the member's handle through the map, and as the bare login once they have left", async () => {
    await seedPerson("aud-f-shipper");
    await run(env.DB, `INSERT INTO org_login_map (org_id, github_login, person, mapped_at, mapped_by) VALUES (?, 'aud-f-shipper-gh', 'aud-f-shipper', ?, 'seed')`, ORG_A, T);
    await ingestRepoRelease(systemCtx(ORG_A), releaseEventsFromDelivery("release", { action: "published", release: release("v9.1.0", "aud-f-shipper-gh") }, REPO)[0]);
    expect((await readRelease(systemCtx(ORG_A), REPO))!.by).toBe("aud-f-shipper");
    expect((await readTags(systemCtx(ORG_A), REPO))!.latest).toMatchObject({ tag: "v9.1.0", by: "aud-f-shipper" });

    await removeMember(platformCtx(OWNER_A), await tenantCtx(OWNER_A), "aud-f-shipper");
    expect((await readRelease(systemCtx(ORG_A), REPO))!.by).toBe("aud-f-shipper-gh");
    expect((await readTags(systemCtx(ORG_A), REPO))!.latest).toMatchObject({ tag: "v9.1.0", by: "aud-f-shipper-gh" });
  });
});

// ── AUD-T3-02: the handle columns a rename carries ──────────────────────────

describe("AUD-T3-02: a rename and the org audit's target", () => {
  it("carries `org_admin_audit.target` where it names a PERSON (member.*, platform.admin.*), and leaves a same-spelled slug or environment key alone", async () => {
    await seedPerson("aud-f-old");
    const audit = (orgId: string | null, action: string) =>
      run(env.DB, `INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) VALUES (?, ?, ?, 'aud-f-old', '{}', ?)`, orgId, FIXTURE_ADMIN, action, T);
    for (const action of ["member.add", "member.update", "member.remove", "member.leave"]) await audit(ORG_A, action);
    await audit(null, "platform.admin.grant");
    await audit(null, "platform.admin.revoke");
    await audit(ORG_A, "environment.set"); // an environment keyed like the handle
    await audit(ORG_B, "repo.add");
    await audit(null, "org.delete");       // an org whose slug was spelled like the handle

    expect((await renamePerson(platformCtx(), "aud-f-old", "aud-f-new")).ok).toBe(true);
    const rows = await all<{ action: string; target: string }>(env.DB,
      `SELECT action, target FROM org_admin_audit WHERE target IN ('aud-f-old', 'aud-f-new') ORDER BY action`);
    expect(rows).toEqual([
      { action: "environment.set", target: "aud-f-old" },
      { action: "member.add", target: "aud-f-new" },
      { action: "member.leave", target: "aud-f-new" },
      { action: "member.remove", target: "aud-f-new" },
      { action: "member.update", target: "aud-f-new" },
      { action: "org.delete", target: "aud-f-old" },
      { action: "platform.admin.grant", target: "aud-f-new" },
      { action: "platform.admin.revoke", target: "aud-f-new" },
      { action: "repo.add", target: "aud-f-old" },
    ]);
  });
});

// ── AUD-T3-03: whose mail an admin-typed address receives ───────────────────

const provenance = (handle: string) =>
  first<{ email: string | null; email_set_by_org: string | null }>(env.DB, `SELECT email, email_set_by_org FROM persons WHERE handle = ?`, handle);

/** A ticket for `handle` in `org`, then that org's daily digest: the address the person's mail went to (null = no mail). */
async function digestAddress(org: string, handle: string, title: string): Promise<string | null> {
  await create_ticket(systemCtx(org), TicketCreate.parse({ title, assignees: [handle] }), handle);
  await runDigest(systemCtx(org), platformCtx(), "daily", FRI, { delivery: localDelivery(systemCtx(org)) });
  const mail = await first<{ to_address: string; text: string }>(env.DB,
    `SELECT to_address, text FROM notification_outbox_bodies WHERE org_id = ? AND idempotency_key = ?`, org, `${org}:${handle}:daily:2026-09-11`);
  if (mail) expect(mail.text).toContain(title);
  return mail?.to_address ?? null;
}
const adminTypes = async (handle: string, email: string) =>
  send("PUT", `/api/o/mossgrove/notifications/persons/${handle}`, await cookieFor(FIXTURE_ADMIN), { email });

describe("AUD-T3-03: an admin-typed address receives the mail of the org whose admin typed it", () => {
  it("the person's own org still gets its digest at the admin-set address; a second org's goes to their verified address", async () => {
    const WHO = "aud-f-kept", TYPED = "kept-desk@first-org.example", OWN = "kept@personal.example";
    await seedPerson(WHO, { email: OWN, verified: true });
    expect((await adminTypes(WHO, TYPED)).status).toBe(200);
    expect(await provenance(WHO)).toEqual({ email: TYPED, email_set_by_org: ORG_A });
    await ensureMember(WHO, "member", ORG_B); // in BOTH orgs from here on

    expect(await digestAddress(ORG_A, WHO, "First-org: review the intake form")).toBe(TYPED);
    expect(await digestAddress(ORG_B, WHO, "Acme-only: renew the wildcard certificate")).toBe(OWN);
    // The row is as the admin left it: nothing is deleted or rewritten by a send.
    expect(await provenance(WHO)).toEqual({ email: TYPED, email_set_by_org: ORG_A });
    // Settings shows each org the address ITS mail goes to.
    const me = await cookieFor(WHO);
    expect((await send("GET", "/api/o/mossgrove/notifications/prefs", me)).json.email).toBe(TYPED);
    expect((await send("GET", "/api/o/acme/notifications/prefs", me)).json.email).toBe(OWN);
    expect(await orgAddressOf(platformCtx(), "org_nowhere", WHO)).toBeNull(); // not a member: no address at all
  });

  it("with no provider-verified address the second org's digest is not sent, and the stored address is kept", async () => {
    const WHO = "aud-f-bare", TYPED = "bare-desk@first-org.example";
    await seedPerson(WHO, { email: "bare@personal.example" }); // `persons.email` only: no provider verified it
    expect((await adminTypes(WHO, TYPED)).status).toBe(200);
    await ensureMember(WHO, "member", ORG_B);
    await removeMember(platformCtx(WHO), await tenantCtx(WHO), WHO);

    expect(await digestAddress(ORG_B, WHO, "Acme-only: audit the payroll export")).toBeNull();
    expect(await first(env.DB, `SELECT 1 AS x FROM notification_outbox WHERE org_id = ? AND user_id = ?`, ORG_B, WHO)).toBeNull();
    expect(await provenance(WHO)).toEqual({ email: TYPED, email_set_by_org: ORG_A });
    // A test send from the second org has nowhere to go either (the same rule, asked for one person).
    expect(await orgAddressOf(platformCtx(), ORG_B, WHO)).toEqual({ handle: WHO, email: null, email_unsubscribed: 0 });
  });

  it("the person saving the address in Settings makes it theirs: every org's digest then goes to it", async () => {
    const WHO = "aud-f-claims", TYPED = "claims-desk@first-org.example";
    await seedPerson(WHO, { email: "claims@personal.example" });
    expect((await adminTypes(WHO, TYPED)).status).toBe(200);
    await ensureMember(WHO, "member", ORG_B);
    // The SAME address, saved by the person (in either org's Settings): no longer an admin's word for where they are.
    const saved = await send("PUT", "/api/o/acme/notifications/prefs", await cookieFor(WHO), { email: TYPED });
    expect([saved.status, saved.json.email]).toEqual([200, TYPED]);
    expect(await provenance(WHO)).toEqual({ email: TYPED, email_set_by_org: null });
    expect(await digestAddress(ORG_B, WHO, "Acme-only: rotate the signing key")).toBe(TYPED);
    expect(await digestAddress(ORG_A, WHO, "First-org: tidy the onboarding doc")).toBe(TYPED);
  });

  it("an admin re-saving the person's OWN address leaves it theirs; a new address is the org's; clearing it clears both", async () => {
    const WHO = "aud-f-resave", OWN = "resave@personal.example";
    await seedPerson(WHO, { email: OWN });
    expect((await adminTypes(WHO, "Resave@Personal.Example")).status).toBe(200);
    expect((await provenance(WHO))!.email_set_by_org).toBeNull();
    expect((await adminTypes(WHO, "resave-desk@first-org.example")).status).toBe(200);
    expect(await provenance(WHO)).toEqual({ email: "resave-desk@first-org.example", email_set_by_org: ORG_A });
    expect((await adminTypes(WHO, "")).status).toBe(200);
    expect(await provenance(WHO)).toEqual({ email: null, email_set_by_org: null });
  });

  it("a person in two real organizations is still not an admin's to address (409), in either", async () => {
    const WHO = "aud-f-two";
    await seedPerson(WHO, { email: "two@personal.example" });
    await ensureMember(WHO, "member", ORG_B);
    const set = await adminTypes(WHO, "two-desk@first-org.example");
    expect([set.status, set.json]).toEqual([409, { error: "email_not_yours_to_set" }]);
    expect(await provenance(WHO)).toEqual({ email: "two@personal.example", email_set_by_org: null });
  });

  it("a digest retry re-reads the address by the same rule", async () => {
    const WHO = "aud-f-retry", TYPED = "retry-desk@first-org.example", OWN = "retry@personal.example";
    await seedPerson(WHO, { email: OWN, verified: true });
    expect((await adminTypes(WHO, TYPED)).status).toBe(200);
    await ensureMember(WHO, "member", ORG_B);
    const B = systemCtx(ORG_B);
    await create_ticket(B, TicketCreate.parse({ title: "Acme-only: fix the retry queue", assignees: [WHO] }), WHO);
    // The first send fails; the retry delivers.
    const failing = { mode: "local" as const, send: async () => { throw new Error("provider down"); } };
    await runDigest(B, platformCtx(), "daily", FRI, { delivery: failing });
    const key = `${ORG_B}:${WHO}:daily:2026-09-11`;
    expect(await first(env.DB, `SELECT status, error FROM notification_outbox WHERE idempotency_key = ?`, key)).toEqual({ status: "failed", error: "send: provider down" });
    const sent: string[] = [];
    const report = await retryFailed(B, platformCtx(), { delivery: { mode: "local", send: async (m) => { sent.push(m.to); return { id: null }; } }, origin: "" });
    expect(report.sent).toBeGreaterThanOrEqual(1);
    expect(sent).toContain(OWN);
    expect(sent).not.toContain(TYPED);
  });

  it("deleting the org whose admin typed the address keeps the address and marks it as no org's; deleting the account clears both", async () => {
    const OWNER = "aud-f-boss", WHO = "aud-f-orphan", TYPED = "orphan-desk@doomed.example", OWN = "orphan@personal.example";
    const id = await newOrg(OWNER, "aud-f-doomed");
    const boss = await cookieFor(OWNER, { member: false });
    await seedPerson(WHO, { email: OWN, verified: true, member: false });
    await ensureMember(WHO, "member", id);
    const set = await send("PUT", `/api/o/aud-f-doomed/notifications/persons/${WHO}`, boss, { email: TYPED });
    expect(set.status).toBe(200);
    expect(await provenance(WHO)).toEqual({ email: TYPED, email_set_by_org: id });
    await ensureMember(WHO, "member", ORG_B);

    expect(await send("POST", "/api/o/aud-f-doomed/delete", boss, { confirm: "aud-f-doomed" })).toEqual({ status: 200, json: { ok: true, slug: "aud-f-doomed" } });
    expect(await provenance(WHO)).toEqual({ email: TYPED, email_set_by_org: "" });
    expect(await digestAddress(ORG_B, WHO, "Acme-only: archive the old runbooks")).toBe(OWN);

    await deleteAccount(e, platformCtx(WHO), WHO, { by: "self", actor: WHO });
    expect(await first(env.DB, `SELECT COUNT(*) AS n FROM persons WHERE email = ? OR email_set_by_org IS NOT NULL`, TYPED)).toEqual({ n: 0 });
  });
});

describe("AUD-T3-03: the admin-set address and the Sample workspace (the audit's maybe-list note)", () => {
  it("an org's admin can set the address of a member whose only other org is their own Sample workspace", async () => {
    const WHO = "aud-f-sampled";
    await seedPerson(WHO, { email: "sampled@personal.example", verified: true });
    const sample = await createSampleOrg(platformCtx(WHO), WHO);
    expect(await first(env.DB, `SELECT o.sample FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? AND o.id = ?`, WHO, sample.id)).toEqual({ sample: 1 });
    const admin = await cookieFor(FIXTURE_ADMIN);
    const set = await send("PUT", `/api/o/mossgrove/notifications/persons/${WHO}`, admin, { email: "typed-for-sampled@first-org.example" });
    expect([set.status, set.json]).toEqual([200, { ok: true, handle: WHO, email: "typed-for-sampled@first-org.example" }]);
  });
});

describe("0093_email_provenance: the backfill treats an address of unknown origin as admin-set", () => {
  it("a provider-verified address stays the person's own; any other is bound to their ONE real org, or to none", async () => {
    await seedPerson("aud-f-bf-own", { email: "BF-Own@Personal.Example", verified: true });   // equals the verified one, case aside
    await seedPerson("aud-f-bf-one", { email: "bf-one@anywhere.example" });                    // one org (+ a Sample workspace)
    await createSampleOrg(platformCtx("aud-f-bf-one"), "aud-f-bf-one");
    await seedPerson("aud-f-bf-two", { email: "bf-two@anywhere.example" });                    // two real orgs
    await ensureMember("aud-f-bf-two", "member", ORG_B);
    await seedPerson("aud-f-bf-none", { email: "bf-none@anywhere.example", member: false });   // in no org
    await seedPerson("aud-f-bf-blank");                                                        // no address
    // The column exists already (the suite applies every migration); run the migration's own backfill statement again.
    const backfill = migration0093.slice(migration0093.indexOf("UPDATE persons SET email_set_by_org"));
    expect(backfill).toMatch(/^UPDATE persons SET email_set_by_org = CASE/);
    await run(env.DB, backfill.trim().replace(/;$/, ""));
    const got = await all<{ handle: string; email_set_by_org: string | null }>(env.DB,
      `SELECT handle, email_set_by_org FROM persons WHERE handle LIKE 'aud-f-bf-%' ORDER BY handle`);
    expect(got).toEqual([
      { handle: "aud-f-bf-blank", email_set_by_org: null },
      { handle: "aud-f-bf-none", email_set_by_org: "" },
      { handle: "aud-f-bf-one", email_set_by_org: ORG_A },
      { handle: "aud-f-bf-own", email_set_by_org: null },
      { handle: "aud-f-bf-two", email_set_by_org: "" },
    ]);
    // What that means at a send: the one-org person's digest still goes to the same address.
    expect(await orgAddressOf(platformCtx(), ORG_A, "aud-f-bf-one")).toMatchObject({ email: "bf-one@anywhere.example" });
    expect(await orgAddressOf(platformCtx(), ORG_B, "aud-f-bf-two")).toMatchObject({ email: null });
    expect(await orgAddressOf(platformCtx(), ORG_A, "aud-f-bf-own")).toMatchObject({ email: "BF-Own@Personal.Example" });
  });
});

// ── AUD-T6-01: the health ping follows redirects by hand ────────────────────

describe("AUD-T6-01: the health ping still follows an allowed redirect", () => {
  const cfg = (frontendUrl: string): RepoEnvConfig[] => [{ key: "staging", label: "staging", note: null, branch: "main", frontendUrl, apiUrl: "", healthPath: "/" }];
  const PING_NOW = Date.parse("2026-12-03T12:05:00Z");
  const healthUp = async () => (await first<{ value: number }>(env.DB,
    `SELECT value FROM repo_metrics WHERE org_id = ? AND metric = 'health_up' AND env = 'staging' AND part = 'frontend'`, ORG_A))?.value ?? null;
  /** A host map: path → a redirect target (string) or a final status (number). Records every request. */
  const site = (routes: Record<string, string | number>) => {
    const reached: string[] = [], modes: (string | undefined)[] = [];
    const fetchImpl = (async (u: RequestInfo | URL, init?: RequestInit) => {
      reached.push(String(u)); modes.push(init?.redirect);
      const hit = routes[String(u)];
      if (typeof hit === "string") return new Response(null, { status: 302, headers: { location: hit } });
      return new Response("ok", { status: hit ?? 404 });
    }) as typeof fetch;
    return { reached, modes, fetchImpl };
  };

  it("a same-origin redirect (relative, then absolute) is followed and the target reads up", async () => {
    const s = site({
      "https://app.aud-f.example": "/login",
      "https://app.aud-f.example/login": "https://app.aud-f.example/login/",
      "https://app.aud-f.example/login/": 200,
    });
    const out = await pingHealth(systemCtx(), cfg("https://app.aud-f.example"), PING_NOW, s.fetchImpl);
    expect(out.map((o) => [o.part, o.status])).toEqual([["frontend", "ok"]]);
    expect(s.reached).toEqual(["https://app.aud-f.example", "https://app.aud-f.example/login", "https://app.aud-f.example/login/"]);
    expect(s.modes).toEqual(["manual", "manual", "manual"]); // the runtime never follows one itself
    expect(await healthUp()).toBe(1);
  });

  it("a redirect to another PUBLIC https host is followed too (apex → www)", async () => {
    const s = site({ "https://aud-f.example": "https://www.aud-f.example/", "https://www.aud-f.example/": 200 });
    const out = await pingHealth(systemCtx(), cfg("https://aud-f.example"), PING_NOW, s.fetchImpl);
    expect(out.map((o) => [o.part, o.status])).toEqual([["frontend", "ok"]]);
    expect(await healthUp()).toBe(1);
  });

  it("a redirect to a refused address reads down with a fixed word, and the address is never requested", async () => {
    const s = site({ "https://app.aud-f.example": "http://app.aud-f.example/plain" }); // https → http is refused too
    const out = await pingHealth(systemCtx(), cfg("https://app.aud-f.example"), PING_NOW, s.fetchImpl);
    expect(out).toMatchObject([{ part: "frontend", status: "failed", detail: "redirect refused" }]);
    expect(s.reached).toEqual(["https://app.aud-f.example"]);
    expect(await healthUp()).toBe(0);
  });

  it("a redirect loop stops after three hops and reads down", async () => {
    const s = site({ "https://app.aud-f.example": "/a", "https://app.aud-f.example/a": "/b", "https://app.aud-f.example/b": "/c", "https://app.aud-f.example/c": "/d", "https://app.aud-f.example/d": 200 });
    const out = await pingHealth(systemCtx(), cfg("https://app.aud-f.example"), PING_NOW, s.fetchImpl);
    expect(out).toMatchObject([{ part: "frontend", status: "failed", detail: "redirect refused" }]);
    expect(s.reached).toHaveLength(4); // the configured URL and three redirects; the fourth is not followed
    expect(s.reached).not.toContain("https://app.aud-f.example/d");
  });

  it("a configured URL the settings route would refuse (a row from before that check) is not requested at all", async () => {
    const s = site({});
    const out = await pingHealth(systemCtx(), cfg("https://10.0.0.7/health"), PING_NOW, s.fetchImpl);
    expect(out).toMatchObject([{ part: "frontend", status: "failed", detail: "address refused" }]);
    expect(s.reached).toEqual([]);
    expect(await healthUp()).toBe(0);
  });

  it("an ordinary answer is unchanged: 200 is up, a 503 is down as `HTTP 503`, a thrown fetch is `unreachable`", async () => {
    const up = site({ "https://app.aud-f.example": 200 });
    expect(await pingHealth(systemCtx(), cfg("https://app.aud-f.example"), PING_NOW, up.fetchImpl)).toMatchObject([{ status: "ok" }]);
    const down = site({ "https://app.aud-f.example": 503 });
    expect(await pingHealth(systemCtx(), cfg("https://app.aud-f.example"), PING_NOW + 600_000, down.fetchImpl)).toMatchObject([{ status: "failed", detail: "HTTP 503" }]);
    const dead = (async () => { throw new TypeError("connection refused"); }) as unknown as typeof fetch;
    expect(await pingHealth(systemCtx(), cfg("https://app.aud-f.example"), PING_NOW + 1_200_000, dead)).toMatchObject([{ status: "failed", detail: "unreachable" }]);
  });
});

// ── AUD-T6-02: a failed send's text ─────────────────────────────────────────

describe("AUD-T6-02: a mail failure is still recorded, useful, scrubbed, then cut", () => {
  const KEY = "re_AUDF_fake_1111111111111111111111"; // a FAKE key, in a per-test env
  const resendEnv = { ...e, NOTIFICATIONS_MODE: "resend", RESEND_API_KEY: KEY, PUBLIC_ORIGIN: ORIGIN } as Env;
  const msg = { userId: "aud-f-someone", to: "someone@aud-f.example", subject: "s", html: "<p>h</p>", text: "t", idempotencyKey: "aud-f:key" };

  it("the outbox row of a refused test send keeps the provider's status and reason, without the key, in at most 500 characters", async () => {
    // The refusal quotes the key twice: early, and again exactly where the 500-character cut falls — a cut made
    // BEFORE the scrub would leave the key's first characters at the end of the stored text.
    const lead = `the request was refused for key ${KEY}; `;
    const pad = "x".repeat(500 - "send: resend 401: ".length - (lead.length - KEY.length + "[redacted]".length) - 10);
    vi.stubGlobal("fetch", (async () =>
      new Response(JSON.stringify({ name: "validation_error", message: `${lead}${pad}${KEY} and ${"y".repeat(2000)}` }), { status: 401 })) as typeof fetch);
    const admin = await cookieFor(FIXTURE_ADMIN, { email: "admin@aud-f.example" });
    await run(env.DB, `UPDATE persons SET email = ? WHERE handle = ?`, "admin@aud-f.example", FIXTURE_ADMIN);

    const sent = await send("POST", "/api/o/mossgrove/notifications/test-send", admin, { cadence: "daily", sample: true }, resendEnv);
    expect(sent.status).toBe(200);
    expect(sent.json).toMatchObject({ ok: false, status: "failed", mode: "resend", to: "admin@aud-f.example" });
    const stored = (await first<{ error: string }>(env.DB, `SELECT error FROM notification_outbox WHERE org_id = ? AND idempotency_key = ?`, ORG_A, sent.json.key))!.error;
    expect(stored).toBe(sent.json.error);
    expect(stored.startsWith("send: resend 401: the request was refused for key [redacted]; xxx")).toBe(true); // still says what happened
    expect(stored).toHaveLength(500);
    expect(stored.endsWith("x[redacted]")).toBe(true); // the second quote, whole, where the cut falls
    expect(stored).not.toContain(KEY);
    expect(stored).not.toContain(KEY.slice(0, 6));
  });

  it("a fetch that THROWS with the request in its message is scrubbed too, and keeps its name (a timeout stays tellable)", async () => {
    const thrown = Object.assign(new Error(`request to https://api.resend.com/emails failed (authorization: Bearer ${KEY})`), { name: "TimeoutError" });
    const delivery = resendDelivery({ apiKey: KEY, from: "Trov <hello@trov.dev>", fetchImpl: (async () => { throw thrown; }) as unknown as typeof fetch });
    const err = await delivery.send(msg).then(() => null, (x: unknown) => x as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBe(thrown); // the provider's own object is never passed on
    expect([err!.name, err!.message]).toEqual(["TimeoutError", "request to https://api.resend.com/emails failed (authorization: Bearer [redacted])"]);
  });

  it("an accepted send, and Resend's 409 for a key it already has, are not failures", async () => {
    const ok = resendDelivery({ apiKey: KEY, from: "Trov <hello@trov.dev>", fetchImpl: (async () => new Response(JSON.stringify({ id: "re_1" }), { status: 200 })) as typeof fetch });
    expect(await ok.send(msg)).toEqual({ id: "re_1" });
    const dup = resendDelivery({ apiKey: KEY, from: "Trov <hello@trov.dev>",
      fetchImpl: (async () => new Response(JSON.stringify({ name: "invalid_idempotent_request", message: `seen ${KEY}` }), { status: 409 })) as typeof fetch });
    expect(await dup.send(msg)).toEqual({ id: null });
  });
});
