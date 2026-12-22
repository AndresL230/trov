import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { app } from "../src/routes";
import { run, nowIso } from "./helpers/db";
import { cookieFor, seedPerson } from "./helpers/persons";
import { ORG_B } from "./helpers/tenant";
import type { SidebarBadges } from "@shared/badges";
import type { HandoffView } from "@shared/handoffs";
import type { LinkView } from "@shared/links";
import type { ReviewRequests } from "@shared/review";

// GET /badges is the sidebar's counts in one batch, standing in for the seven lists the boot used to
// fetch only to count. Every count must equal the length of the list it stands for — on rows that
// count, rows that must not, and another org's rows.

/** Every list here is an org route: Mossgrove's prefix, the org every cookie here belongs to. */
const ORG = "/api/o/mossgrove";
const get = (path: string, cookie: string) => app.request(path, { headers: { cookie } }, env);
const json = async <T>(path: string, cookie: string): Promise<T> => {
  const res = await get(path, cookie);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as T;
};

async function seedEverything(): Promise<void> {
  const T = nowIso();
  // Proposals: a staged version newer than live counts; an older staged one, a promoted one and a
  // rejected one do not.
  await run(env.DB, `INSERT INTO docs (org_id, slug, section, title, body, current_version, updated_at, updated_by) VALUES ('org_saplinglearn', 'gate', 'reference', 'Gate', 'live', 2, ?, 'anya')`, T);
  for (const [v, status] of [[1, "promoted"], [2, "promoted"], [3, "staged"], [4, "rejected"]] as const)
    await run(env.DB, `INSERT INTO doc_versions (org_id, slug, version, body, status, created_at, created_by) VALUES ('org_saplinglearn', 'gate', ?, 'b', ?, ?, 'anya')`, v, status, T);
  await run(env.DB, `INSERT INTO docs (org_id, slug, section, title, body, current_version, updated_at, updated_by) VALUES ('org_saplinglearn', 'old', 'reference', 'Old', 'live', 3, ?, 'anya')`, T);
  await run(env.DB, `INSERT INTO doc_versions (org_id, slug, version, body, status, created_at, created_by) VALUES ('org_saplinglearn', 'old', 2, 'b', 'staged', ?, 'anya')`, T);
  // Owner ruling RV3: an import's version with a newer staged change on top (an agent's) is not offered on its own —
  // the page is the newer change's; the import's older one leaves Review's list and so its count.
  await run(env.DB, `INSERT INTO docs (org_id, slug, section, title, body, current_version, updated_at, updated_by) VALUES ('org_saplinglearn', 'deploys', 'reference', 'Deploys', 'live', 1, ?, 'anya')`, T);
  await run(env.DB, `INSERT INTO doc_imports (id, org_id, space_slug, file_name, started_by, started_at, updated_at, status) VALUES (77, 'org_saplinglearn', 'engineering', 'h.zip', 'anya', ?, ?, 'done')`, T, T);
  await run(env.DB, `INSERT INTO doc_versions (org_id, slug, version, body, status, created_at, created_by, import_id, import_path) VALUES ('org_saplinglearn', 'deploys', 2, 'imported', 'staged', ?, 'anya', 77, 'deploys.md')`, T);
  await run(env.DB, `INSERT INTO doc_versions (org_id, slug, version, body, status, created_at, created_by) VALUES ('org_saplinglearn', 'deploys', 3, 'agent', 'staged', ?, 'melina')`, T);
  // Decisions: drafts count; ratified and rejected do not.
  for (const status of ["draft", "draft", "ratified", "rejected"])
    await run(env.DB, `INSERT INTO adrs (org_id, title, context, decision, rationale, status, confidence, created_at, created_by) VALUES ('org_saplinglearn', 'A', 'c', 'd', 'r', ?, 'high', ?, 'anya')`, status, T);
  // Unplaced: unresolved only.
  await run(env.DB, `INSERT INTO needs_triage (org_id, raw, reason, created_at) VALUES ('org_saplinglearn', '{}', 'a', ?)`, T);
  await run(env.DB, `INSERT INTO needs_triage (org_id, raw, reason, created_at, resolved) VALUES ('org_saplinglearn', '{}', 'b', ?, 1)`, T);
  // Logins: pending only.
  await run(env.DB, `INSERT INTO identity_tasks (org_id, login, first_seen, status) VALUES ('org_saplinglearn', 'mystery-dev', ?, 'pending')`, T);
  await run(env.DB, `INSERT INTO identity_tasks (org_id, login, first_seen, status) VALUES ('org_saplinglearn', 'gone-dev', ?, 'discarded')`, T);
  // Handoffs: pending and addressed to me (any case) count; `anyone`, someone else's, and a claimed one do not.
  for (const [recipient, status] of [["anya", "pending"], ["ANYA", "pending"], ["anyone", "pending"], ["melina", "pending"], ["anya", "claimed"]] as const)
    await run(env.DB, `INSERT INTO handoffs (org_id, sender, recipient, body, status, created_at, expires_at) VALUES ('org_saplinglearn', 'melina', ?, 'b', ?, ?, '2099-01-01T00:00:00Z')`, recipient, status, T);
  // Prompts: the latest version's status is the prompt's; a deleted prompt is gone.
  const prompt = async (slug: string, versions: string[], deleted = false) => {
    await run(env.DB, `INSERT INTO prompts (org_id, slug, title, author, current_version, created_at, updated_at, deleted_at) VALUES ('org_saplinglearn', ?, 'P', 'anya', ?, ?, ?, ?)`, slug, versions.length, T, T, deleted ? T : null);
    for (const [i, status] of versions.entries())
      await run(env.DB, `INSERT INTO prompt_versions (org_id, slug, version, status, author, summary, body, created_at) VALUES ('org_saplinglearn', ?, ?, ?, 'anya', '', 'b', ?)`, slug, i + 1, status, T);
  };
  await prompt("staged-now", ["published", "staged"]);
  await prompt("was-staged", ["staged", "published"]);
  await prompt("deleted-staged", ["staged"], true);
  // Artifacts waiting to be ratified, for anya: published and readable by her count (the org's, her own private
  // page); a ratified one, a draft, someone else's private page, a deleted one and a page whose upload never landed
  // do not — she could not ratify any of those.
  const artifact = async (slug: string, o: { status?: string; visibility?: string; author?: string; version?: number; deleted?: boolean; org?: string } = {}) => {
    const status = o.status ?? "published";
    const res = await run(env.DB, `INSERT INTO artifact_pages (org_id, slug, title, kind, area, author_id, status, visibility, current_version, ratified_version, ratified_by, ratified_at, created_at, updated_at, published_at, deleted_at)
                                   VALUES (?, ?, ?, 'markdown', 'api', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      o.org ?? "org_saplinglearn", slug, `Artifact ${slug}`, o.author ?? "melina", status, o.visibility ?? "org", o.version ?? 1,
      status === "ratified" ? 1 : null, status === "ratified" ? "anya" : null, status === "ratified" ? T : null, T, T, status === "draft" ? null : T, o.deleted ? T : null);
    if ((o.version ?? 1) > 0)
      await run(env.DB, `INSERT INTO artifact_versions (org_id, page_id, version_no, summary, content, size_bytes, content_type, sha256, created_by, created_at) VALUES (?, ?, 1, 's', 'c', 1, 'text/markdown', ?, ?, ?)`,
        o.org ?? "org_saplinglearn", res.meta.last_row_id, "0".repeat(64), o.author ?? "melina", T);
  };
  await artifact("art-published");
  await artifact("art-mine-private", { visibility: "private", author: "anya" });
  await artifact("art-ratified", { status: "ratified" });
  await artifact("art-draft", { status: "draft" });
  await artifact("art-theirs-private", { visibility: "private", author: "melina" });
  await artifact("art-deleted", { deleted: true });
  await artifact("art-pending", { version: 0 });
  await artifact("art-other-org", { org: ORG_B, author: "x" });
  // Tickets: one open, unassigned, native ticket.
  await run(env.DB, `INSERT INTO tickets (org_id, title, requester, status, created_at, updated_at) VALUES ('org_saplinglearn', 'Open', 'anya', 'submitted', ?, ?)`, T, T);
  // Imports: a running run heard from lately counts; a stale one, an ended one, and another org's do not.
  const old = new Date(Date.now() - 600_000).toISOString();
  for (const [status, at] of [["running", T], ["running", old], ["done", T]] as const)
    await run(env.DB, `INSERT INTO doc_imports (org_id, space_slug, file_name, started_by, started_at, updated_at, status) VALUES ('org_saplinglearn', 'engineering', 'h.zip', 'anya', ?, ?, ?)`, at, at, status);
  await run(env.DB, `INSERT INTO doc_imports (org_id, space_slug, file_name, started_by, started_at, updated_at, status) VALUES (?, 'engineering', 'h.zip', 'x', ?, ?, 'running')`, ORG_B, T, T);
  // Links: a request sent to me (any case) counts; a draft, an open link, a declined one, one I sent and one
  // sent to someone else do not.
  const link = (state: string, requester: string, recipient: string, orgId = "org_saplinglearn") =>
    run(env.DB, `INSERT INTO agent_links (org_id, state, topic_kind, topic_ref, reason, requester, recipient, created_at, expires_at)
                 VALUES (?, ?, 'person', ?, 'r', ?, ?, ?, '2099-01-01T00:00:00Z')`, orgId, state, recipient, requester, recipient, T);
  for (const [state, requester, recipient] of [
    ["requested", "melina", "anya"], ["requested", "melina", "ANYA"], ["draft", "melina", "anya"], ["open", "melina", "anya"],
    ["declined", "melina", "anya"], ["requested", "anya", "melina"], ["requested", "AnyaL512", "melina"],
  ] as const) await link(state, requester, recipient);
  // Another org's rows never count here.
  await link("requested", "x", "anya", ORG_B);
  await run(env.DB, `INSERT INTO adrs (org_id, title, context, decision, rationale, status, confidence, created_at, created_by) VALUES (?, 'B', 'c', 'd', 'r', 'draft', 'high', ?, 'x')`, ORG_B, T);
  await run(env.DB, `INSERT INTO needs_triage (org_id, raw, reason, created_at) VALUES (?, '{}', 'b', ?)`, ORG_B, T);
  await run(env.DB, `INSERT INTO handoffs (org_id, sender, recipient, body, created_at, expires_at) VALUES (?, 'x', 'anya', 'b', ?, '2099-01-01T00:00:00Z')`, ORG_B, T);
}

describe("GET /badges", () => {
  it("counts exactly what each list it stands for holds", async () => {
    await seedPerson("melina");
    const cookie = await cookieFor("anya");
    await seedEverything();

    const badges = await json<SidebarBadges>(`${ORG}/badges`, cookie);
    const proposals = (await json<{ proposals: unknown[] }>(`${ORG}/proposals`, cookie)).proposals;
    const drafts = (await json<{ adrs: unknown[] }>(`${ORG}/adrs?status=draft`, cookie)).adrs;
    const unplaced = (await json<{ items: unknown[] }>(`${ORG}/needs-triage`, cookie)).items;
    const logins = (await json<{ tasks: unknown[] }>(`${ORG}/identity-tasks`, cookie)).tasks;
    const tickets = (await json<{ count: number }>(`${ORG}/tickets/badge`, cookie)).count;
    const handoffs = (await json<{ handoffs: HandoffView[] }>(`${ORG}/handoffs?box=mine`, cookie)).handoffs;
    const prompts = (await json<{ prompts: { slug: string; status: string }[] }>(`${ORG}/prompts`, cookie)).prompts;
    const imports = (await json<{ running: number }>(`${ORG}/imports`, cookie)).running;
    const links = (await json<{ links: LinkView[] }>(`${ORG}/links?box=waiting`, cookie)).links;
    const requests = await json<ReviewRequests>(`${ORG}/proposals/requests`, cookie);

    expect(badges).toEqual({
      proposals: proposals.length,
      decisions: drafts.length,
      unplaced: unplaced.length,
      logins: logins.length,
      tickets,
      // the web's handoffsForMe: pending, addressed to me in any case — `anyone` is not me
      handoffs: handoffs.filter((h) => h.status === "pending" && h.recipient.toLowerCase() === "anya").length,
      // link requests waiting for me — the web adds them to the Relay badge; `handoffs` stays handoffs only
      links: links.length,
      prompts: prompts.filter((p) => p.status === "staged").length,
      imports,
      // the pages I may ratify (Review's Artifacts section)
      artifacts: requests.artifacts.length,
    });
    // Review's Prompts section is the same staged prompts the count stands for, each with the staged version's facts.
    expect(requests.prompts.map((p) => p.slug)).toEqual(prompts.filter((p) => p.status === "staged").map((p) => p.slug));
    expect(requests.prompts[0]).toMatchObject({ slug: "staged-now", title: "P", version: 2, author: "anya", excerpt: "b" });
    expect(requests.artifacts.map((a) => a.slug).sort()).toEqual(["art-mine-private", "art-published"]);
    expect(requests.artifacts.find((a) => a.slug === "art-published")).toMatchObject({ title: "Artifact art-published", kind: "markdown", area: "api", version: 1, author: "melina" });
    // …and the seed above is not vacuous: each count is the one it was built to be.
    expect((proposals as { slug: string; version: number }[]).filter((p) => p.slug === "deploys").map((p) => p.version)).toEqual([3]);
    expect(badges).toEqual({ proposals: 2, decisions: 2, unplaced: 1, logins: 1, tickets: 1, handoffs: 2, links: 2, prompts: 1, imports: 1, artifacts: 2 });
  });

  it("the artifacts count is the viewer's own: a person never counts a page they cannot ratify", async () => {
    await seedPerson("melina");
    const anya = await cookieFor("anya");
    const melina = await cookieFor("melina");
    await seedEverything();
    // melina reads the org's published page and her own private one — not anya's private page.
    const hers = await json<ReviewRequests>(`${ORG}/proposals/requests`, melina);
    expect(hers.artifacts.map((a) => a.slug).sort()).toEqual(["art-published", "art-theirs-private"]);
    expect((await json<SidebarBadges>(`${ORG}/badges`, melina)).artifacts).toBe(2);
    expect((await json<ReviewRequests>(`${ORG}/proposals/requests`, anya)).artifacts.map((a) => a.slug)).not.toContain("art-theirs-private");
    // Prompts are the same for everyone: publishing is open to every member.
    expect(hers.prompts.map((p) => p.slug)).toEqual(["staged-now"]);
  });

  it("the requests read is cookie-only and degrades to a 503 { error }, never a 500", async () => {
    const cookie = await cookieFor("anya");
    expect((await app.request(`${ORG}/proposals/requests`, {}, env)).status).toBe(401);
    const realPrepare = env.DB.prepare.bind(env.DB);
    const DB = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (/FROM artifact_pages/.test(sql)) throw new Error("D1 is down");
            return realPrepare(sql);
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const res = await app.request(`${ORG}/proposals/requests`, { headers: { cookie } }, { ...env, DB });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "review requests unavailable" });
  });

  it("a failed read degrades: the badges and the waiting list are a 503 { error }, never a 500", async () => {
    const cookie = await cookieFor("anya");
    // Sessions resolve first; only the links statements hit the broken binding.
    const realPrepare = env.DB.prepare.bind(env.DB);
    const DB = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (/FROM agent_links/.test(sql)) throw new Error("D1 is down");
            return realPrepare(sql);
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const badges = await app.request(`${ORG}/badges`, { headers: { cookie } }, { ...env, DB });
    expect(badges.status).toBe(503);
    expect(await badges.json()).toEqual({ error: "badges unavailable" });
    const waiting = await app.request(`${ORG}/links?box=waiting`, { headers: { cookie } }, { ...env, DB });
    expect(waiting.status).toBe(503);
    expect(await waiting.json()).toEqual({ error: "links unavailable", degraded: true });
  });
});
