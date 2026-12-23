// Route-level cross-tenant isolation (docs/history/canopy-multitenancy.md §10.2), for EVERY route registered on the app.
//
// The matrix rows are generated from the Hono route registry (`app.routes`), not hand-listed: a route with
// no entry below fails "every registered route has a matrix entry", so a new endpoint cannot ship untested.
//
// Fixture: org A (Mossgrove) holds content whose every text field carries `CANARY_A`; org B (acme) has
// a member `bob`, an owner `boss`, and content of its own under the SAME slugs. Per tenant route, with A's
// ids / slugs / handles / shas in the path and a body that would succeed against A:
//   • under A's slug — bob, boss, a SUPERADMIN with no membership (§5.4), a REMOVED member and a person in
//     no org all get the one 404 `{ "error": "not_found" }`;
//   • under B's slug — bob and boss get a refusal or a B-only body: never a 5xx, never `CANARY_A` anywhere in
//     the raw response (body or headers);
//   • at its old unprefixed path (gone in the Phase 7 cleanup) — a 404 for everyone;
//   • and a digest of every org-A row (each org-keyed table, plus A's people, identities and the legacy
//     `invites` table) is identical before and after.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import type { CapturedEvent } from "@shared/contract";
import { TicketCreate } from "@shared/tickets";
import { SprintCreate } from "@shared/sprints";
import { docImageKey } from "@shared/doc-images";
import { app } from "../src/routes";
import { ingestEvent } from "../src/consumer";
import { append_feed, promote_doc, propose_doc_update, ratify_adr, route_triage, stage_adr } from "../src/tools/writes";
import { create_ticket, add_ticket_comment, set_ticket_parent, set_ticket_sprint } from "../src/tools/tickets";
import { create_sprint, add_sprint_resource } from "../src/tools/sprints";
import { createHandoff } from "../src/tools/handoffs";
import { acceptLink, createRequestFromWeb, sendLinkNote } from "../src/tools/links";
import { holdResource } from "../src/tools/holds";
import { savePrompt } from "../src/tools/prompts";
import { createPage, sha256Hex } from "../src/tools/artifacts";
import { putSuggestion, recordFeedback } from "../src/data/ai";
import { all, first, run } from "./helpers/db";
import { cookieFor, seedPerson } from "./helpers/persons";
import { ORG_A, ORG_B, ensureMember, mintTokenFor, platformCtx, systemCtx } from "./helpers/tenant";

const CANARY = "CANARY_A";
const ORG_C = "org_c";
const A = () => systemCtx(ORG_A);
const B = () => systemCtx(ORG_B);
const NOT_FOUND = JSON.stringify({ error: "not_found" });
const ALICE = "iso-alice"; // in A only
const OWNER_A = "AnyaL512";
const INVITED = "canary-invitee@x.io";

// ── the fixture ──────────────────────────────────────────────────────────────

type Who = "bob" | "boss" | "root" | "gone" | "nobody" | "sue";
interface Fx {
  cookies: Record<Who, string>;
  alice: string; ownerA: string;
  docSlug: string; promptSlug: string; artifactSlug: string;
  adrId: number; triageId: number; ticketId: number; subTicketId: number; linkId: number; sprintId: number; handoffId: number; agentLinkId: number; holdId: string;
  inviteId: number; hookId: string; envKey: string; imgSha: string; login: string; tokenId: number;
  bTicketId: number; suggestionId: number;
  askThreadId: number; askMessageId: number; askActionId: number; importId: number;
}

const doc = (slug: string, text: string) =>
  ({ slug, section: "reference", title: `${text} doc title`, body: `${text} doc body`, change_summary: `${text} summary`, confidence: "high" as const });

async function seed(): Promise<Fx> {
  const T = "2026-10-01T00:00:00.000Z";
  // ── people ──
  await seedPerson(ALICE, { name: `${CANARY} Alice` });
  await run(env.DB, `UPDATE memberships SET title = ?, responsibilities = ? WHERE org_id = ? AND user_id = ?`, `${CANARY} title`, `${CANARY} responsibilities`, ORG_A, ALICE);
  await ensureMember("bob", "member", ORG_B);
  await ensureMember("boss", "owner", ORG_B);
  await run(env.DB, `INSERT INTO orgs (id, slug, name, created_at, created_by, suspended_at, suspended_by) VALUES (?, 'cedar', 'Cedar', ?, 'test', ?, 'test')`, ORG_C, T, T);
  await ensureMember("sue", "owner", ORG_C);
  const ownerA = await cookieFor(OWNER_A);
  const cookies = {
    bob: await cookieFor("bob", { member: false }), boss: await cookieFor("boss", { member: false }),
    root: await cookieFor("root", { member: false }), gone: await cookieFor("gone"),
    nobody: await cookieFor("nobody", { member: false }), sue: await cookieFor("sue", { member: false }),
  };
  await run(env.DB, `INSERT INTO platform_admins (person, granted_at, granted_by) VALUES ('root', ?, 'seed')`, T);
  // `gone` WAS a member of A: removed through the real route (membership, tokens and grants go).
  expect((await app.request("/api/o/mossgrove/members/gone", { method: "DELETE", headers: { cookie: ownerA } }, env)).status).toBe(200);

  // ── org A: one of everything, every text field a canary ──
  await propose_doc_update(A(), doc("iso-doc", CANARY), ALICE);
  await promote_doc(A(), "iso-doc", 1, ALICE);
  await propose_doc_update(A(), doc("iso-doc", `${CANARY} staged`), ALICE); // v2, staged
  await append_feed(A(), { author: ALICE, summary: `${CANARY} feed summary`, body: `${CANARY} feed body`, tags: ["infra"] });
  const adr = (n: string) => ({ title: `${CANARY} adr ${n}`, context: CANARY, decision: CANARY, rationale: CANARY, confidence: "high" as const });
  const adrId = await stage_adr(A(), adr("draft"), ALICE);
  await ratify_adr(A(), await stage_adr(A(), adr("ratified"), ALICE));
  const triageId = await route_triage(A(), { raw: doc("iso-triaged", CANARY), reason: `${CANARY} reason`, source_author: ALICE });
  const login = "canary-a-login";
  const event: CapturedEvent = {
    semantic_key: "gh:pr:7:merged", event_type: "pr_merged", ref_number: 7, subject_login: login,
    raw: JSON.stringify({ pr: { number: 7, title: `${CANARY} pr title`, body: CANARY } }), provenance: "webhook", occurred_at: T,
  };
  await ingestEvent(A(), platformCtx(), event, "github-webhook"); // events + the identity task for `login`

  const sprintId = (await create_sprint(A(), SprintCreate.parse({ label: `${CANARY} sprint` }), ALICE)).id;
  await add_sprint_resource(A(), sprintId, `https://example.com/${CANARY}-resource`);
  const ticketId = await create_ticket(A(), TicketCreate.parse({ title: `${CANARY} ticket`, body: `${CANARY} ticket body`, assignees: [ALICE], link: `https://example.com/${CANARY}-link` }), ALICE);
  await add_ticket_comment(A(), ticketId, `${CANARY} comment`, ALICE);
  const subTicketId = await create_ticket(A(), TicketCreate.parse({ title: `${CANARY} sub-ticket` }), ALICE);
  await set_ticket_parent(A(), ticketId, subTicketId);
  await set_ticket_sprint(A(), ticketId, sprintId);
  // `ticketId` / `subTicketId` / `handoffId` are per-org NUMBERS (what a route's `:id` is); the link row hangs off the ticket's row id.
  const linkId = (await first<{ id: number }>(env.DB, `SELECT l.id FROM ticket_links l JOIN tickets t ON t.id = l.ticket_id WHERE t.org_id = ? AND t.number = ?`, ORG_A, ticketId))!.id;

  const handoffId = (await createHandoff(A(), ALICE, { body: `${CANARY} handoff body`, context: { task: `${CANARY} task` } })).handoff.id;
  // An agent link (0078): Alice → A's owner, open, a canary in its reason and in a note; `:id` is its per-org number.
  const agentLinkId = (await createRequestFromWeb(A(), ALICE, { target: { person: OWNER_A }, reason: `${CANARY} link reason` })).id;
  await acceptLink(A(), OWNER_A, agentLinkId);
  await sendLinkNote(A(), platformCtx(), ALICE, { id: agentLinkId, body: `${CANARY} link note` }, "web");
  // A resource hold (0095): Alice's session holds A's SHARED staging database, its note the canary; and A raised its capacity.
  const held = await holdResource(A(), platformCtx(), ALICE, { resource: "staging-db", scope: "shared", session: "iso-hold", note: `${CANARY} hold note`, minutes: 60 });
  if (!held.held) throw new Error("fixture: the hold was not taken");
  const holdId = held.hold.id;
  await savePrompt(A(), ALICE, { slug: "iso-prompt", title: `${CANARY} prompt`, body: `${CANARY} prompt body`, tags: ["review"], status: "published" }, "human");
  // A prompt an agent staged: Review's request read lists it (and the badge counts it) in A alone.
  await savePrompt(A(), ALICE, { slug: "iso-staged-prompt", title: `${CANARY} staged prompt`, body: `${CANARY} staged prompt body`, tags: ["review"] }, "agent");
  const artifactSlug = (await createPage(A(), { title: `${CANARY} artifact`, kind: "markdown", area: "auth", content: `# ${CANARY} artifact content` }, ALICE)).slug;

  const png = new TextEncoder().encode(`\x89PNG\r\n\x1a\n${CANARY}-image-bytes:${"x".repeat(40)}`);
  const imgSha = await sha256Hex(png);
  await env.ARTIFACTS_BUCKET.put(docImageKey(imgSha), png, { httpMetadata: { contentType: "image/png" } });
  await run(env.DB, `INSERT INTO doc_images (org_id, sha256, content_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, 'image/png', ?, ?, ?)`, ORG_A, imgSha, png.byteLength, ALICE, T);

  // Config and credentials: a repo, an environment, an email invite (`org_invites`), an MCP token.
  const hookId = "hook_canary_a";
  await run(env.DB, `INSERT INTO org_repos (id, org_id, repo_full_name, is_primary, created_at, created_by) VALUES (?, ?, ?, 1, ?, ?)`, hookId, ORG_A, `canary-a/${CANARY}-repo`, T, ALICE);
  const envKey = "canary-env";
  await run(env.DB, `INSERT INTO org_environments (org_id, key, position, label, branch, created_at, updated_at, updated_by) VALUES (?, ?, 0, ?, 'main', ?, ?, ?)`, ORG_A, envKey, `${CANARY} env`, T, T, ALICE);
  const invited = await app.request("/api/o/mossgrove/invites", { method: "POST", headers: { cookie: ownerA, "content-type": "application/json" }, body: JSON.stringify({ email: INVITED, name: `${CANARY} Invitee` }) }, env);
  expect(invited.status).toBe(201);
  const inviteId = (await first<{ id: number }>(env.DB, `SELECT id FROM org_invites WHERE org_id = ? AND email = ?`, ORG_A, INVITED))!.id;
  await mintTokenFor(ALICE, ORG_A);
  const tokenId = (await first<{ id: number }>(env.DB, `SELECT id FROM mcp_tokens WHERE org_id = ? AND person = ?`, ORG_A, ALICE))!.id;
  await run(env.DB, `INSERT INTO notification_prefs (org_id, user_id, kind, cadence, updated_at) VALUES (?, ?, 'my_work', 'daily', ?)`, ORG_A, ALICE, T);
  // AI (0055_ai): an OPEN suggestion of A's, and a "Wrong?" of Alice's.
  const suggestionId = (await putSuggestion(A(), { itemType: "ticket", itemRef: String(ticketId), kind: "category", value: "bug", confidence: 0.9, reason: `${CANARY} reason`, cites: [], model: "m", promptVersion: "1" }))!;
  await recordFeedback(A(), ALICE, { itemType: "brief", itemRef: `${CANARY}-brief`, kind: "brief", model: null, promptVersion: null });
  // A space of A's Library (0081_docs_library) with A's canary in its name and description, owned by alice.
  await run(env.DB, `INSERT INTO doc_spaces (org_id, slug, name, icon, color, description, sort_rank, created_at, created_by) VALUES (?, 'canary-space', ?, 'shield', '#b4562c', ?, 4096, ?, ?)`,
    ORG_A, `${CANARY} space`, `${CANARY} space description`, T, ALICE);
  await run(env.DB, `INSERT INTO doc_space_owners (org_id, space_slug, handle, added_at, added_by) VALUES (?, 'canary-space', ?, ?, ?)`, ORG_A, ALICE, T, ALICE);
  // A Markdown import of A's (0081/0082), still running, alice's, with the canary in its file name and its manifest.
  const importId = Number((await run(env.DB, `INSERT INTO doc_imports (org_id, space_slug, file_name, started_by, started_at, updated_at, status, counts, failures, total, manifest)
     VALUES (?, 'canary-space', ?, ?, ?, ?, 'running', '{}', '[]', 1, ?)`, ORG_A, `${CANARY}.zip`, ALICE, T, new Date().toISOString(),
    JSON.stringify({ files: [{ path: `${CANARY}.md`, size: 9, title: CANARY }], choices: {}, writes: [{ key: `${CANARY}.md`, path: `${CANARY}.md`, mode: "new", slug: "canary-import", title: CANARY, parent_slug: null }], links: [], images: [`${CANARY}.png`] }))).meta.last_row_id);
  // A project of A's (0086_projects), open to the org, alice's, with the canary in its name, description and
  // instructions, pinning A's ticket; Alice's Ask thread below is in it.
  const projectId = Number((await run(env.DB, `INSERT INTO projects (org_id, slug, name, description, icon, color, instructions, visibility, owner, created_at, updated_at)
     VALUES (?, 'canary-project', ?, ?, 'server', '#525cc3', ?, 'org', ?, ?, ?)`, ORG_A, `${CANARY} project`, `${CANARY} project description`, `${CANARY} instructions`, ALICE, T, T)).meta.last_row_id);
  await run(env.DB, `INSERT INTO project_pins (org_id, project_id, ref, added_by, added_at) VALUES (?, ?, ?, ?, ?)`, ORG_A, projectId, `ticket:${ticketId}`, ALICE, T);
  // Ask Trov (0066_ask): Alice's thread in A, a question and an answer that carry the canary, a proposed card.
  const askThreadId = Number((await run(env.DB, `INSERT INTO chat_threads (org_id, handle, title, shared_at, project_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, ORG_A, ALICE, `${CANARY} thread`, T, projectId, T, T)).meta.last_row_id);
  // Shared BY NAME too (0077_ask_people_sharing), to continue — with B's bob and the removed `gone`, written straight
  // in (the route would refuse both): a share row never reaches across orgs, nor outlives a membership.
  for (const h of ["bob", "gone"]) await run(env.DB, `INSERT INTO chat_thread_people (org_id, thread_id, handle, access, shared_at) VALUES (?, ?, ?, 'continue', ?)`, ORG_A, askThreadId, h, T);
  await run(env.DB, `INSERT INTO chat_messages (org_id, thread_id, role, mode, content_json, created_at) VALUES (?, ?, 'user', 'smart', ?, ?)`, ORG_A, askThreadId, JSON.stringify({ text: `${CANARY} question` }), T);
  const askMessageId = Number((await run(env.DB, `INSERT INTO chat_messages (org_id, thread_id, role, mode, content_json, created_at) VALUES (?, ?, 'assistant', 'smart', ?, ?)`, ORG_A, askThreadId, JSON.stringify({ text: `${CANARY} answer` }), T)).meta.last_row_id);
  const askActionId = Number((await run(env.DB, `INSERT INTO chat_actions (org_id, thread_id, message_id, turn, tool, kind, args_json, preview_json, state, created_at) VALUES (?, ?, ?, 0, 'create_ticket', 'ticket', ?, ?, 'proposed', ?)`,
    ORG_A, askThreadId, askMessageId, JSON.stringify({ title: `${CANARY} card` }), JSON.stringify({ title: `${CANARY} card`, lines: [], item: null }), T)).meta.last_row_id);

  // ── org B: its own content under the SAME slugs, and a ticket for the cross-org edges ──
  await propose_doc_update(B(), doc("iso-doc", "B-own"), "boss");
  await promote_doc(B(), "iso-doc", 1, "boss");
  await savePrompt(B(), "boss", { slug: "iso-prompt", title: "B-own prompt", body: "B-own prompt body", tags: ["review"], status: "published" }, "human");
  const bTicketId = await create_ticket(B(), TicketCreate.parse({ title: "B-own ticket" }), "boss");

  return {
    cookies, alice: await cookieFor(ALICE), ownerA,
    docSlug: "iso-doc", promptSlug: "iso-prompt", artifactSlug, adrId, triageId, ticketId, subTicketId, linkId, sprintId, handoffId, agentLinkId, holdId,
    inviteId, hookId, envKey, imgSha, login, tokenId, bTicketId, suggestionId, askThreadId, askMessageId, askActionId, importId,
  };
}

// ── the digest of org A ──────────────────────────────────────────────────────

let orgTables: string[] | null = null;
/** Every table with an `org_id` column, from the live schema (as test/data-layer.static.test.ts derives it) — FTS tables included. */
async function orgKeyedTables(): Promise<string[]> {
  if (orgTables) return orgTables;
  const tables = await all<{ name: string }>(env.DB,
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'd1_%' ORDER BY name`);
  const keyed: string[] = [];
  for (const t of tables) {
    const cols = await all<{ name: string }>(env.DB, `SELECT name FROM pragma_table_info(?)`, t.name);
    if (cols.some((c) => c.name === "org_id")) keyed.push(t.name);
  }
  return (orgTables = keyed);
}

/** Every row org A owns, per table (sorted, so the order a statement returns them in is not part of it). */
async function digestA(): Promise<Record<string, string>> {
  const tables = await orgKeyedTables();
  const members = `(SELECT user_id FROM memberships WHERE org_id = '${ORG_A}')`;
  const extra: [string, string][] = [
    ["persons (A's members)", `SELECT * FROM persons WHERE handle IN ${members} OR handle = 'gone'`],
    ["identities (A's members)", `SELECT * FROM identities WHERE person IN ${members}`],
    ["orgs (A)", `SELECT * FROM orgs WHERE id = '${ORG_A}'`],
  ];
  const res = await env.DB.batch([
    ...tables.map((t) => env.DB.prepare(`SELECT * FROM "${t}" WHERE org_id = ?`).bind(ORG_A)),
    ...extra.map(([, sql]) => env.DB.prepare(sql)),
  ]);
  const out: Record<string, string> = {};
  [...tables, ...extra.map(([name]) => name)].forEach((name, i) => {
    out[name] = JSON.stringify((res[i].results as unknown[]).map((r) => JSON.stringify(r)).sort());
  });
  return out;
}

// ── requests ─────────────────────────────────────────────────────────────────

interface Sent { status: number; text: string; raw: string }
async function send(method: string, path: string, cookie: string, body?: unknown): Promise<Sent> {
  const res = await app.request(path, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env);
  const text = await res.text();
  return { status: res.status, text, raw: `${text}\n${JSON.stringify([...res.headers])}` };
}

/** A's value for one path parameter of a tenant route. */
function paramValue(suffix: string, name: string, fx: Fx): string {
  const under = (p: string) => suffix.startsWith(p);
  switch (name) {
    case "slug": return under("/doc") ? fx.docSlug : under("/prompts") ? fx.promptSlug : under("/spaces") ? "canary-space" : fx.artifactSlug;
    case "id": return String(
      under("/holds") ? fx.holdId : under("/tickets") ? fx.ticketId : under("/sprints") ? fx.sprintId : under("/handoffs") ? fx.handoffId : under("/links") ? fx.agentLinkId : under("/adr") ? fx.adrId
        : under("/needs-triage") ? fx.triageId : under("/invites") ? fx.inviteId : under("/mcp-tokens") ? fx.tokenId
        : under("/ai") ? fx.suggestionId : under("/ask/threads") ? fx.askThreadId : under("/ask/messages") ? fx.askMessageId
        : under("/ask/actions") ? fx.askActionId : under("/imports") ? fx.importId : fx.hookId);
    case "linkId": return String(fx.linkId);
    case "login": return fx.login;
    case "handle": return ALICE;
    case "sha": return fx.imgSha;
    case "ver": return "v1";
    case "version": return "1"; // a doc's first version (its body carries the canary)
    case "key": return under("/repos/") ? "web" : fx.envKey;
    case "kind": return "github_token";
    case "a": case "b": return "nope"; // never `test`: Test connection would reach for the network
    case "email": return encodeURIComponent(INVITED);
    case "ref": return under("/ask/item") || under("/projects") ? encodeURIComponent(`ticket:${fx.ticketId}`) : fx.artifactSlug;
    case "project": return "canary-project"; // A's project (0086_projects)
    case "scenario": return "answer";
    case "part": return "web";
    case "provider": return "vercel"; // never `test` against a configured credential: B has none, and A's is never B's
    case "name": return under("/repos") ? "sapling" : "auth"; // a repository's name (A's), else a tag: every org has the starter of that name, each its own row
    case "owner": return "Mossgrove"; // A's repository owner
    default: throw new Error(`no fixture value for :${name} in ${suffix}`);
  }
}
const fill = (suffix: string, fx: Fx): string => suffix.replace(/:([A-Za-z]+)(\{[^}]*\})?/g, (_m, name: string) => paramValue(suffix, name, fx));

// ── the matrix ───────────────────────────────────────────────────────────────

interface Row {
  /** A query string that makes the read look for A's content. */
  query?: string;
  /** A body that would succeed against org A's rows. */
  body?: unknown | ((fx: Fx) => unknown);
  /** 5xx statuses that are this route's documented answer (never a crash). */
  allow?: number[];
}
const J = (o: unknown): Row => ({ body: o });

/** Every route under `/api/o/:slug`, by `METHOD suffix`. */
const TENANT: Record<string, Row> = {
  // src/routes.ts — tenantRoot
  "GET /img/:sha": {},
  "POST /ingest": J({}),
  "GET /docs": {}, "GET /doc/:slug": {}, "GET /doc/:slug/versions/:version": {}, "GET /feed": { query: `?author=${ALICE}` }, "GET /feed/stats": {},
  // Home (src/tools/home.ts): A's activity, team ("what each is on" carries A's titles) and repositories — never B's.
  "GET /home": {}, "GET /getting-started": {}, "POST /getting-started/dismiss": J({ dismissed: true }),
  "GET /search": { query: "?q=CANARY" }, "GET /search/quick": { query: "?q=CANARY" },
  "GET /needs-triage": {}, "GET /adrs": {}, "GET /proposals": {},
  // Review's prompts and artifacts (src/tools/review-requests.ts): A's staged prompt, never B's; read only.
  "GET /proposals/requests": {},
  "POST /doc/:slug/promote": J({ version: 2 }), "POST /doc/:slug/reject": J({ version: 2 }),
  // The page tree (0081_docs_library): A's doc in the path is no page of B's — 404, nothing moved.
  "POST /doc/:slug/move": J({ target: "top" }),
  // Archive page / Restore (0083_doc_archive): A's page is no page of B's — 404 for B's admin, 403 or 404 for its member.
  "POST /doc/:slug/archive": J({}), "POST /doc/:slug/restore": J({}),
  "POST /adr/:id/ratify": J({}), "POST /adr/:id/reject": J({}),
  "POST /needs-triage/:id/discard": J({}), "POST /needs-triage/:id/restore": J({}), "POST /needs-triage/:id/assign": J({ type: "feed" }),
  "GET /identity-tasks": {}, "POST /identity-tasks/:login/map": J({ person: ALICE }),
  "POST /identity-tasks/:login/discard": J({}), "POST /identity-tasks/:login/restore": J({}),
  "GET /persons": {}, "GET /roadmap": {}, "GET /me/dashboard": {}, "GET /repo/dashboard": {},
  // 503: Sync GitHub's "service token or repo not configured" — the caller's OWN org has none (test/jobs.multi-org.test.ts).
  "POST /admin/backfill": { body: {}, allow: [503] }, "POST /admin/poll": J({}), "POST /admin/poll-usage": J({}),
  // Sync GitHub's status (0046_sync_runs, src/sync/runs.ts): the PATH's org's runs, repository and summaries allowance only.
  "GET /sync": {},
  "POST /tickets": J({ title: "from the matrix" }), "GET /tickets": { query: "?seg=all" }, "GET /tickets/badge": {}, "GET /tickets/:id": {},
  // The sidebar's counts (src/tools/badges.ts): numbers only, every COUNT binds the PATH's org.
  "GET /badges": {},
  "POST /tickets/:id/edit": J({ title: "hijacked" }), "POST /tickets/:id/status": J({ to: "in_progress" }),
  "POST /tickets/:id/move": J({ to: "in_progress", after_id: null }), "POST /tickets/:id/assignees": J({ login: "bob", on: true }),
  "POST /tickets/:id/links": J({ raw: "https://example.com/x" }), "POST /tickets/:id/links/:linkId/remove": J({}),
  "POST /tickets/:id/delete": J({}), "POST /tickets/:id/sprint": { body: (fx: Fx) => ({ sprint_id: fx.sprintId }) },
  "POST /tickets/:id/parent": { body: (fx: Fx) => ({ child_id: fx.subTicketId }) }, "POST /tickets/:id/comment": J({ body: "hijack" }),
  "POST /sprints": J({ label: "from the matrix" }), "GET /sprints": {}, "GET /sprints/:id": {},
  "POST /sprints/:id/active": J({ active: true }), "POST /sprints/:id/resources": J({ raw: "https://example.com/r" }),
  "POST /sprints/:id/delete": J({}), "POST /sprints/:id/complete": J({}),
  // src/artifacts/routes.ts
  "GET /artifacts": {}, "POST /artifacts": J({ title: "from the matrix", kind: "markdown", area: "auth", content: "b" }),
  "POST /artifacts/fetch": J({}), "POST /artifacts/upload-url": J({}),
  "GET /artifacts/:slug": {}, "GET /artifacts/:slug/:ver{v[0-9]+}": {}, "PATCH /artifacts/:slug": J({ title: "hijacked" }),
  "POST /artifacts/:slug/versions": J({ content: "hijacked" }), "GET /artifacts/:slug/diff": { query: "?a=1&b=1" },
  "POST /artifacts/:slug/links": J({ target_type: "pr", target_ref: "o/r#1" }), "POST /artifacts/:slug/links/remove": J({ target_type: "pr", target_ref: "o/r#1" }),
  "POST /artifacts/:slug/ratify": J({ version: 1 }), "POST /artifacts/:slug/delete": J({}), "POST /artifacts/:slug/restore": J({}),
  // src/notifications/routes.ts
  "GET /notifications/prefs": {}, "PUT /notifications/prefs": J({ prefs: {} }),
  "GET /notifications/policy": {}, "PUT /notifications/policy": J({ kind: "my_work", enabled: true }),
  "GET /notifications/settings": {}, "PUT /notifications/settings": J({ send_hour: 9 }),
  "GET /notifications/outbox": {}, "PUT /notifications/persons/:handle": J({ email: "hijack@x.io" }),
  "GET /notifications/preview": { query: "?cadence=daily" }, "POST /notifications/test-send": J({ cadence: "daily", sample: true }),
  // src/routes.ts — tenantApi
  "GET /handoffs": { query: "?box=anyone" }, "GET /handoffs/:id": {}, "POST /handoffs": J({ body: "to an A-only person", recipient: ALICE }),
  "POST /handoffs/:id/claim": J({}), "POST /handoffs/:id/expire": J({}),
  // Agent links (0078): every statement binds the gate's org, and a link reads only for its two people.
  "GET /links": { query: "?box=open" }, "GET /links/:id": {}, "POST /links": J({ target: { person: ALICE }, reason: "to an A-only person" }),
  "POST /links/:id/send": J({}), "POST /links/:id/accept": J({}), "POST /links/:id/decline": J({}), "POST /links/:id/cancel": J({}),
  "POST /links/:id/close": J({ reason: "hijacked" }), "POST /links/:id/notes": J({ body: "hijack" }),
  // Resource holds (0095): B's board never carries A's hold; A's hold id is no hold of B's (404, nothing released);
  // a capacity and the switch are written in B alone.
  "GET /holds": {}, "POST /holds/:id/release": J({}),
  "PUT /holds/capacity": J({ scope: "shared", resource: "staging-db", capacity: 2 }), "PUT /holds/settings": J({ agents: false }),
  "GET /prompts": {}, "GET /prompts/:slug": {}, "GET /prompts/:slug/versions": {}, "POST /prompts": J({ slug: "matrix-prompt", title: "t", body: "b" }),
  "POST /prompts/:slug/tags": J({ tags: ["review"] }), "POST /prompts/:slug/used": J({}), "POST /prompts/:slug/publish": J({ version: 1 }),
  "POST /prompts/:slug/delete": J({}), "POST /prompts/:slug/restore": J({}),
  "POST /docs/propose": J({ title: "From the matrix", section: "reference", space: "technical", body: "b" }),
  // src/spaces/routes.ts — the Library's spaces (0081_docs_library): A's `canary-space` in the path is no space of B's
  "GET /spaces": {}, "GET /spaces/:slug": {}, "POST /spaces": J({ name: "Hijacked", icon: "shield", color: "#b4562c" }),
  "PUT /spaces/:slug": J({ name: "Hijacked", description: "hijacked" }), "PUT /spaces/:slug/owners": J({ owners: ["boss"] }),
  "PUT /spaces/prefs/me": J({ sidebar: [] }), "POST /spaces/:slug/archive": J({}), "POST /spaces/:slug/restore": J({}),
  // src/imports/routes.ts — Markdown import runs (0081/0082): A's run id is no run of B's (404, nothing read or added), and a
  // start in B names A's space (no space of B's — 404, no run started in either org).
  "GET /imports": {}, "GET /imports/:id": {},
  "POST /imports": J({ space: "canary-space", file_name: "x.md", files: [{ path: "x.md", size: 4, title: "X" }] }),
  "POST /imports/:id/images": J({}), "POST /imports/:id/pages": J({ pages: [{ path: "CANARY_A.md", text: "# CANARY_A" }] }),
  "POST /imports/:id/finish": J({ cancel: true }), "POST /imports/:id/approve-all": J({}), "POST /imports/:id/reject-all": J({}),
  // src/tags/routes.ts — the org's tag list (0056_org_tags): every statement binds the org the gate resolved
  "GET /tags": {}, "GET /tags/:name": {}, "POST /tags": J({ name: "hijacked" }), "PUT /tags/:name": J({ name: "hijacked" }),
  "POST /tags/:name/merge": J({ into: "ui" }), "POST /tags/:name/retire": J({}), "POST /tags/:name/restore": J({}),
  "POST /tags/suggestions/:name/resolve": J({ resolution: "accept" }), "POST /item-tags": J({ type: "feed", id: "1", tags: ["auth"] }),
  "POST /tags/:name/find-items": J({}), "GET /tags/:name/run": {}, "POST /tags/:name/undo-run": J({}),
  "POST /tags/:name/review/add": J({ type: "feed", id: "1" }), "POST /tags/:name/review/dismiss": J({ type: "feed", id: "1" }),
  "PUT /tag-settings": J({ enabled: true }),
  "GET /people/:handle": {}, "POST /people/me/avatar": J({}), "POST /people/me/avatar/remove": J({}),
  // src/artifacts/raw.ts — the bytes of A's artifact, by slug (`:ref`, `:slug/:ver`); the alias is `/raw/a/…`
  "GET /raw/a/:ref": {}, "GET /raw/a/:slug/:ver": {},
  // src/orgs/routes.ts
  "GET /me": {}, "GET /settings": {}, "PUT /settings": J({ name: "Acme (renamed)" }),
  // The org's plan and its use of each limit (0044_plans, src/plans/gate.ts): counts of the PATH's org only.
  "GET /plan": {},
  // The org's image (0042_organizations): the upload is multipart, so this JSON body is A's own 400; the removal is a no-op 200 for A.
  "POST /logo": J({}), "POST /logo/remove": J({}),
  "GET /members": {}, "PUT /members/:handle": J({ title: "hijacked", role: "admin" }), "DELETE /members/:handle": {},
  "GET /invites": {}, "POST /invites": J({ email: INVITED }), "POST /invites/:id/revoke": J({}), "POST /invites/:id/resend": J({}),
  // src/integrations/routes.ts
  "GET /integrations": {}, "GET /integrations/audit": {}, "POST /integrations/rotate-key": J({}),
  "PUT /integrations/:kind": J({ secret: "x" }), "PUT /integrations/:kind/:a": J({ secret: "x" }), "PUT /integrations/:kind/:a/:b": J({ secret: "x" }),
  "POST /integrations/:kind/:a": J({ secret: "x" }), "POST /integrations/:kind/:a/:b": J({ secret: "x" }),
  "DELETE /integrations/:kind": {}, "DELETE /integrations/:kind/:a": {},
  "GET /repos": {}, "POST /repos": J({ repo_full_name: "acme/matrix" }), "DELETE /repos/:id": {},
  // src/repo/apps-routes.ts — Org settings › Repositories › a repo › Apps: A's repository in the path is not B's, so B's
  // admin gets 404 and B's member the 403; nothing is read or written for A.
  "GET /repos/:owner/:name/apps": {}, "PUT /repos/:owner/:name/apps/:key": J({ kind: "Site", label: "hijacked" }), "DELETE /repos/:owner/:name/apps/:key": {},
  // …and #144's one-service step: the same repository check, before anything is read or written.
  "POST /repos/:owner/:name/one-service": J({ provider: "cloudflare", key: "hijacked", url: "https://hijacked.example.com", settings: { worker: "hijacked" } }),
  // src/github-app/routes.ts — the GitHub App's connection. `GET /github/install` only ever redirects (to GitHub for an
  // admin of the org in the path, back to its own Repositories tab otherwise); B has no installation, so the rest answer
  // B's own "not connected" and never reach for the network.
  "GET /github": {}, "GET /github/install": {}, "GET /github/repositories": {}, "POST /github/repositories": J({ repo_full_name: "Mossgrove/mossgrove" }),
  "POST /github/test": J({}), "POST /github/disconnect": J({}),
  "GET /environments": {}, "PUT /environments": J({ order: [] }), "PUT /environments/:key": J({ label: "hijacked", branch: "main" }), "DELETE /environments/:key": {},
  // src/hosting/routes.ts — Org settings › Hosting (A's environment key in the path; B has no such environment)
  "GET /hosting": {}, "GET /hosting/providers": {},
  "PUT /environments/:key/parts/:part": J({ provider: "cloudflare", settings: { worker: "hijacked" } }), "DELETE /environments/:key/parts/:part": {},
  "POST /hosting/:provider/connect": J({}), "POST /hosting/:provider/disconnect": J({}), "POST /hosting/:provider/test": J({ env: "canary-env", part: "web" }),
  "DELETE /hosting/:provider/leftovers": {},
  // src/auth/token-routes.ts — the caller's OWN tokens for the org in the path (`:id` is alice's token in A)
  "GET /mcp-tokens": {}, "POST /mcp-tokens": J({}), "POST /mcp-tokens/:id/revoke": J({}),
  // src/billing/routes.ts — an OWNER's billing for the org in the path (0045_billing). Billing is off in the pool,
  // so B's own owner gets the documented 503 `billing_unavailable` (and B's member the 403): no Stripe call is
  // ever made here, and the customer a session would be for is read from the PATH's org row, never from a body.
  "POST /billing/portal": { body: {}, allow: [503] },
  "POST /billing/upgrade": { body: { plan: "team" }, allow: [503] },
  // src/orgs/routes.ts — deleting the organization in the PATH (src/deletion/org.ts): its owner only. The body
  // names A's slug, so B's own owner is refused (400 confirm_mismatch) and B's member gets the 403; A is never touched.
  "GET /deletion": {}, "POST /delete": J({ confirm: "mossgrove" }),
  // src/export/routes.ts — the export of the organization in the PATH, its owner's: B's owner gets a zip of B's own
  // (its deflated bytes are opened and scanned in test/export.test.ts), B's member the 403.
  "GET /export": {}, "GET /export/check": {},
  // src/orgs/routes.ts — archiving the organization in the PATH (src/orgs/archive.ts): its owner only, and it acts
  // on that org alone. B's member gets the 403; A stays live whatever B's owner presses. Restore is run FIRST in
  // the suite's order, so B is left as it was found.
  "POST /restore": J({}), "POST /archive": J({}),
  // src/ai/routes.ts — Org settings › AI (the PATH's org's switch and month), and the answers to A's suggestion by
  // its row id: B's members get `not_found`, and a "Wrong?" is written in B, for the caller.
  "GET /ai/settings": {}, "PUT /ai/settings": J({ enabled: false }),
  "POST /ai/suggestions/:id/accept": J({}), "POST /ai/suggestions/:id/dismiss": J({}),
  "POST /ai/feedback": J({ itemType: "brief", itemRef: "x", kind: "brief", model: null, promptVersion: null }),
  // The plain-language filter: the switch, the allowance and the candidates (members, sprints, tags) are the PATH's
  // org's. The pool has no model key, so B's members get the documented 503 `no_key` and no call is ever made.
  "POST /ai/filter": { body: { screen: "tickets", text: "CANARY" }, allow: [503] },
  // Ask Trov's dev-only replay (src/ai/routes.ts): 404 without LOCAL_AI_PREVIEW under `wrangler dev` — always, here.
  "GET /ai/ask-replay": {}, "GET /ai/ask-replay/:scenario": {},
  // src/ai/ask/routes.ts — Ask Trov: a thread, message, card or attachment is its OWNER's (Alice's, in A). B's members
  // get `not_found` for every A id; what they write lands in B, for themselves. No key in the pool: a stream is `no_key`.
  // Alice's thread is SHARED with A (0076_ask_sharing) and by name, to continue, with bob and `gone` (0077): A's
  // members may read it; B's — and a removed member — never, named or not.
  "POST /ask": { body: (fx: Fx) => ({ text: "hijack", mode: "smart", threadId: fx.askThreadId }) },
  "GET /ask/state": {}, "POST /ask/peek": { body: (fx: Fx) => ({ refs: [`ticket:${fx.ticketId}`, `artifact:${fx.artifactSlug}`, `doc:${fx.docSlug}`] }) },
  "GET /ask/item/:ref": {},
  "GET /ask/shared": {}, "GET /ask/threads": { query: "?q=CANARY" }, "GET /ask/threads/:id": {}, "PATCH /ask/threads/:id": J({ title: "hijacked" }), "DELETE /ask/threads/:id": {},
  "GET /ask/threads/:id/export": {}, "POST /ask/threads/:id/stop": J({}), "POST /ask/threads/:id/save": J({}),
  "POST /ask/messages/:id/save-form": J({}), "POST /ask/messages/:id/wrong": J({ reason: "source_wrong" }),
  "POST /ask/actions/:id/confirm": J({}), "POST /ask/actions/:id/cancel": J({}), "POST /ask/actions/:id/undo": J({}),
  "POST /ask/attachments": J({}), "DELETE /ask/attachments/:id": {}, "GET /ask/settings": {}, "PUT /ask/settings": J({ instructions: "hijacked" }),
  // src/projects/routes.ts — Projects (0086_projects): A's project is not B's, so under B's slug every route is the one
  // 404 (or a B-only list / a 400 for a body B can't use), and nothing of A's is read or written.
  "GET /projects": { query: "?q=CANARY" }, "POST /projects": J({ name: "Hijack", icon: "server", color: "#525cc3", visibility: "org" }),
  "GET /projects/:project": {}, "PATCH /projects/:project": J({ name: "hijacked" }), "DELETE /projects/:project": {},
  "POST /projects/:project/archive": J({}), "POST /projects/:project/restore": J({}),
  "PUT /projects/:project/members": J({ members: [] }), "POST /projects/:project/pins": { body: (fx: Fx) => ({ refs: [`ticket:${fx.ticketId}`] }) },
  "DELETE /projects/:project/pins/:ref": {}, "POST /projects/:project/files": J({}),
  "GET /projects/:project/candidates": { query: "?q=CANARY" },
  // src/repo/settings-routes.ts — the PATH's org's default for one of ITS repositories (0071_repo_settings): A's repo
  // is not B's, so B's admin gets 404 and B's member the 403; nothing is written for A.
  "PUT /repo/settings": J({ repo: "Mossgrove/mossgrove", overview_group: "app" }),
  // src/repo/scan-routes.ts — Scan again and the suggestions of one of the PATH org's repositories (0072_repo_scans): A's
  // repository is not B's, so B's admin gets 404 and B's member the 403; nothing of A's is read or written.
  "POST /repos/:owner/:name/scan": J({}), "POST /repos/:owner/:name/suggestions/undo": J({ undo: "x" }),
  "POST /repos/:owner/:name/suggestions/:id/accept": J({}), "POST /repos/:owner/:name/suggestions/:id/ignore": J({}),
  // src/sandboxes/routes.ts — Monitor › Sandboxes and Org settings › Sandboxes (0090_sandbox_monitor): every read is the
  // PATH org's rows; a sandbox or profile is looked up in the PATH org, so A's is B's 404 and nothing of A's changes.
  "GET /sandboxes": {}, "POST /sandboxes/refresh": { body: {}, allow: [503] }, // the runner stand-in answers unavailable: Refresh degrades
  "POST /sandboxes/:id/start": J({}), "POST /sandboxes/:id/stop": J({}), "DELETE /sandboxes/:id": {}, "POST /sandboxes/:id/preview": J({ port: 5173 }),
  "GET /sandbox-settings": {}, "PUT /sandbox-settings/rules": J({ members_act: false }),
  "PUT /sandbox-profiles/:key": J({ name: "Hijack", setup: ["echo hijacked"] }), "DELETE /sandbox-profiles/:key": {},
};

/** Session routes that are not `tenantGate`'s — and why each is safe with no membership. */
const PLATFORM: Record<string, string> = {
  "GET /auth/login": "public: starts the GitHub OAuth redirect",
  "GET /auth/callback": "public: the OAuth callback — state + PKCE bound to a sealed cookie. Also the GitHub App's install return (`installation_id`): binds an installation only for the org and person a second sealed cookie names, after GitHub confirms the account can reach it (test/github-app.connect.test.ts)",
  "GET /auth/google/login": "public: starts the Google OAuth redirect",
  "GET /auth/dev/as": "local development only (src/auth/dev-signin.ts): a bare 404 unless DEV_LOGIN is set, the request came to a loopback origin and no live Stripe key is held; then a session for a seeded person",
  "GET /auth/dev/out": "local development only, under the same three conditions as /auth/dev/as: drops that session",
  "GET /auth/google/callback": "public: the OAuth callback",
  "GET /auth/onboard": "the sealed onboard cookie: echoes the provider profile it carries",
  "GET /auth/handle-check": "onboard cookie or session: is a handle free (persons are global)",
  "POST /auth/onboard": "the sealed onboard cookie: creates a person, never a membership",
  "GET /auth/me": "the caller's own person, identities, orgs and invite count",
  "PUT /auth/me": "the caller's own name / color",
  "POST /auth/me/digests-notice/dismiss": "the caller's own flag, nothing in the body",
  "POST /auth/me/handle": "the caller's own handle",
  "POST /auth/identities/:provider/unlink": "the caller's own identities",
  "POST /auth/logout": "the caller's own session",
  "GET /auth/me/deletion": "the caller's OWN account: what deleting it would do (their orgs by name and slug, the guard rails) — counts and names of orgs they are in, nothing else",
  "POST /auth/me/delete": "deletes the caller's OWN account, cookie only, with their handle typed; every guard rail re-checked (test/deletion.account.test.ts)",
  "GET /auth/oauth-grants": "the caller's own grants",
  "POST /auth/oauth-grants/:id/revoke": "the caller's own grants (someone else's id is 404)",
  "POST /auth/oauth-grants/:id/orgs": "the caller's own grant, and an org bound through a live membership check — someone else's id or an org they are not in is 404",
  "POST /auth/oauth-grants/:id/current": "the caller's own grant, switched only to an org it is already allowed and they are a member of (else 404 / 409)",
  "POST /auth/oauth-grants/:id/mode": "the caller's own grant: follow the repository, or manual in one org they are a member of (else 404)",
  "GET /.well-known/oauth-protected-resource": "public OAuth metadata",
  "GET /.well-known/oauth-protected-resource/mcp": "public OAuth metadata",
  "GET /.well-known/oauth-authorization-server": "public OAuth metadata",
  "OPTIONS /.well-known/*": "CORS preflight",
  "OPTIONS /oauth/*": "CORS preflight",
  "POST /oauth/register": "public: dynamic client registration (RFC 7591)",
  "POST /oauth/token": "public: code / refresh exchange — the grant names its person and org",
  "POST /oauth/revoke": "public: token revocation by the token itself",
  "GET /oauth/authorize": "reads the session itself; consent names the org (Phase 5a)",
  "POST /oauth/authorize": "reads the session itself",
  "POST /oauth/switch-account": "the consent page's Not you? Sign out: ends the caller's OWN session (the consent CSRF value is required) and returns to the same authorize request",
  "GET /api/orgs": "the caller's own memberships and pending invites",
  "GET /api/orgs/slug-check": "is an organization handle (slug) free — orgs are global; no org's content, capped per person",
  "POST /api/orgs": "creates an org the caller owns (cap 3 per person)",
  "POST /api/orgs/sample": "the caller's own Sample workspace — the one they own, or a new one they own (one per person); no other org is read",
  "GET /api/invites": "the caller's own pending invites (matched on their GitHub login / provider-verified email)",
  "POST /api/invites/:id/accept": "an invite that is the caller's — anyone else's id is 404",
  "POST /api/invites/:id/decline": "an invite that is the caller's",
  "GET /hosting/:provider/callback": "a hosting provider's install / OAuth callback (src/hosting/connections.ts `completeConnect`), a PUBLIC path that reads the session cookie itself: the org rides in the HMAC-sealed intent of the browser's `trov_hx` cookie (the provider sees only a random state), bound to the signed-in person, whose ADMIN membership of that org is re-checked live — an installation another org holds is refused, and every outcome is a redirect with a fixed code (nobody signed in → `/`)",
  "GET /hosting/:provider/configure": "a hosting provider's Configuration URL (src/hosting/routes.ts), a PUBLIC path that reads the session cookie itself: ONE platform statement (src/platform/jobs.ts `adminOrgForInstallation`) answers the slug only when the signed-in person is an owner or admin of the active org holding that installation; nobody signed in, an unknown id, another org's installation and a plain member are the SAME redirect to `/` — it reads nothing else and never says whether an installation exists (test/hosting.webhook.events.test.ts)",
  "GET /avatar/:sha": "content-addressed person avatar (64 hex): a person's own picture, the same in every org",
  "GET /org-logo/:sha": "content-addressed org image (64 hex of its own bytes): shown wherever the org's NAME is, and the name reaches non-members (an invitee's picker, Platform) — bytes only, no org named, and nothing but an `org-logos/` object is served",
  "GET /api/platform/orgs": "requireSuperadmin", "POST /api/platform/orgs": "requireSuperadmin", "GET /api/platform/orgs/:slug": "requireSuperadmin",
  "POST /api/platform/orgs/:slug/admin": "requireSuperadmin", "POST /api/platform/orgs/:slug/suspend": "requireSuperadmin",
  "POST /api/platform/orgs/:slug/unsuspend": "requireSuperadmin",
  // Deletion (src/deletion/): an org with no membership needed, an account with the guard rails (test/deletion.platform.test.ts).
  "GET /api/platform/orgs/:slug/deletion": "requireSuperadmin", "POST /api/platform/orgs/:slug/delete": "requireSuperadmin",
  "GET /api/platform/persons/:handle/deletion": "requireSuperadmin", "POST /api/platform/persons/:handle/delete": "requireSuperadmin",
  // Plans and grants (0044_plans, src/plans/routes.ts): registered on the same app, behind the same gate.
  "PUT /api/platform/orgs/:slug/plan": "requireSuperadmin",
  // 0048_plan_gifts: a gift's end moved, or the gift ended now (test/plans.gifts.test.ts holds the 404 for anyone else).
  "POST /api/platform/orgs/:slug/gift/extend": "requireSuperadmin", "POST /api/platform/orgs/:slug/gift/end": "requireSuperadmin", "GET /api/platform/grants": "requireSuperadmin",
  "POST /api/platform/grants": "requireSuperadmin", "POST /api/platform/grants/:id/revoke": "requireSuperadmin",
  "GET /api/platform/admins": "requireSuperadmin", "POST /api/platform/admins": "requireSuperadmin", "DELETE /api/platform/admins/:handle": "requireSuperadmin",
  "GET /api/platform/audit": "requireSuperadmin", "GET /api/platform/usage": "requireSuperadmin", "GET /api/platform/sandbox-costs": "requireSuperadmin",
  // Support reports (0049_support_reports, src/platform/support-routes.ts): a GLOBAL table. Sending one is person-level;
  // reading them is the superadmin's, and a row holds what its reporter typed plus a slug and a route — nothing of an org's.
  "POST /api/support": "the caller's own report to the platform's operator: the reporter is the session's person, the org is kept only if they are a member of it, rate-limited per person (test/support.routes.test.ts)",
  "POST /api/support/public": "public: the site's Contact form — no session; stores a report with no reporter and the typed (unverified) address, mails only the operator, bounded per client address and by a global daily cap; with a session cookie it is the signed-in path and the principal wins (test/support.routes.test.ts)",
  // Self-host sharing (0098_self_host_sharing, src/instances/routes.ts): GLOBAL tables, 404 on a self-hosted copy.
  "POST /api/instances/ping": "public: a self-hosted instance that opted in says it exists; one row per random instance id (id, version, two times), no session read, names no person or org, capped for everyone together and per id (test/instances.test.ts)",
  "POST /api/instances/report": "public: a bug or feature report copied from a self-hosted instance that opted in; stored with no reporter and no org even beside a session cookie, never mailed, capped the same way (test/instances.test.ts)",
  "GET /api/platform/instances": "requireSuperadmin",
  "GET /api/platform/email": "requireSuperadmin", "PUT /api/platform/email": "requireSuperadmin",
  "GET /api/platform/support": "requireSuperadmin", "GET /api/platform/support/:id": "requireSuperadmin",
  "POST /api/platform/support/:id/resolve": "requireSuperadmin", "POST /api/platform/support/:id/reopen": "requireSuperadmin",
  // Self-hosted instance status and keys (src/platform/instance-*.ts): GLOBAL, 404 unless TROV_SELF_HOSTED. Keys are
  // write-only (never a value back), and writes also need a TROV_ADMINS operator on a recent sign-in.
  "GET /api/platform/instance": "requireSuperadmin", "GET /api/platform/instance/keys": "requireSuperadmin",
  "PUT /api/platform/instance/keys/:group": "requireSuperadmin", "DELETE /api/platform/instance/keys/:group": "requireSuperadmin",
  "POST /api/platform/instance/keys/rewrap": "requireSuperadmin",
  // Billing (0045_billing, src/billing/routes.ts) — person-level: a purchase is made before the buyer has any org.
  "GET /billing/start": "public: reads the session itself — signed out, a sign-in page; signed in, a Stripe Checkout Session bound to the CALLER (their handle on the row, their own verified e-mail), rate-limited per person; touches no org",
  "GET /api/billing/config": "public: which plans can be bought (config only) and, signed in, the caller's OWN paid orgs (owner memberships)",
  // What this deployment is (src/instance.ts): booleans and public values from its own vars, the same for everyone.
  "GET /api/instance": "public: this deployment's own config (which sign-in providers, self-hosted, billing on, its origin, source, operator and addresses); reads no table and no person, never a secret (test/selfhost.signin.test.ts)",
  "GET /api/billing/status": "session: a checkout the CALLER started — anyone else's session id is the same 404 as an unknown one (test/billing.flow.test.ts)",
  "POST /api/billing/checkout": "session, cookie only: the payment page's call (embedded checkout) — a Checkout Session bound to the CALLER, whose client secret is answered to the caller alone; a `session_id` is honoured only when it is the caller's own row for the same purchase (anyone else's is ignored and they get a session of their own); touches no org (test/billing.embedded.test.ts)",
};

// ── the registry ─────────────────────────────────────────────────────────────

const REGISTRY = [...new Set(app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`))];
const HAS = new Set(REGISTRY);
/** `METHOD suffix` of a route under the org prefix (`:slug` for the org surface, `:org` for the tenant sub-apps), else null. */
const tenantKey = (route: string): string | null => {
  const m = /^(\S+) \/api\/o\/:(?:slug|org)(\/.*)$/.exec(route);
  return m ? `${m[1]} ${m[2]}` : null;
};
const TENANT_ROUTES = REGISTRY.map(tenantKey).filter((k): k is string => k !== null);
/** The paths a tenant route answered at before the Phase 7 cleanup, other than a person-level route's own: its bare
 *  suffix, and `/api` + its suffix. Nothing answers there any more. */
const oldPathsOf = (key: string): string[] => {
  const [method, suffix] = key.split(" ");
  return [suffix, `/api${suffix}`].filter((p) => !(`${method} ${p}` in PLATFORM));
};

describe("the route registry", () => {
  it("every registered route has a matrix entry", () => {
    const unclassified = REGISTRY.filter((r) => {
      const key = tenantKey(r);
      if (key) return !(key in TENANT);
      return !(r in PLATFORM);
    });
    expect(unclassified, "add each to TENANT / PLATFORM (with why it is safe) in test/isolation.http.test.ts").toEqual([]);
  });

  it("the matrix names no route that is gone", () => {
    expect(Object.keys(TENANT).filter((k) => !TENANT_ROUTES.includes(k))).toEqual([]);
    expect(Object.keys(PLATFORM).filter((k) => !HAS.has(k))).toEqual([]);
  });

  it("every tenant route is mounted ONCE, under the org's slug — never at its old path", () => {
    const stillThere = TENANT_ROUTES.flatMap((k) => oldPathsOf(k).map((p) => `${k.split(" ")[0]} ${p}`)).filter((r) => HAS.has(r));
    expect(stillThere).toEqual([]);
    expect(TENANT_ROUTES.length).toBeGreaterThan(100);
  });
});

// ── one test per tenant route ────────────────────────────────────────────────

const OUTSIDERS: Who[] = ["bob", "boss", "root", "gone", "nobody"];

function expectClean(label: string, r: Sent, allow: number[] = []): void {
  expect(r.raw.includes(CANARY), `${label} → ${r.status} leaked ${CANARY}: ${r.text.slice(0, 300)}`).toBe(false);
  if (r.status >= 500) expect(allow, `${label} → ${r.status} ${r.text.slice(0, 300)}`).toContain(r.status);
}

describe("every tenant route, called from outside org A with A's ids", () => {
  it.each(TENANT_ROUTES.filter((k) => k in TENANT))("%s", async (key) => {
    const fx = await seed();
    const before = await digestA();
    const [method, suffix] = key.split(" ");
    const row = TENANT[key];
    const path = `${fill(suffix, fx)}${row.query ?? ""}`;
    const body = method === "GET" || method === "DELETE" ? undefined : typeof row.body === "function" ? (row.body as (f: Fx) => unknown)(fx) : row.body;

    // Under A's slug: not a member — one 404 for everyone, whatever the route, role or reason.
    for (const who of OUTSIDERS) {
      const r = await send(method, `/api/o/mossgrove${path}`, fx.cookies[who], body);
      expect([r.status, r.text], `${who} ${method} /api/o/mossgrove${path}`).toEqual([404, NOT_FOUND]);
    }
    // Under B's slug: members reach the route, which must find nothing of A's.
    for (const who of ["bob", "boss"] as const) {
      expectClean(`${who} ${method} /api/o/acme${path}`, await send(method, `/api/o/acme${path}`, fx.cookies[who], body), row.allow);
    }
    for (const who of ["root", "gone", "nobody", "sue"] as const) {
      const r = await send(method, `/api/o/acme${path}`, fx.cookies[who], body);
      expect([r.status, r.text], `${who} ${method} /api/o/acme${path}`).toEqual([404, NOT_FOUND]);
    }
    // A suspended org answers its own members as if it were not there.
    expect((await send(method, `/api/o/cedar${path}`, fx.cookies.sue, body)).status).toBe(404);

    // Its old unprefixed path answers nothing, whoever asks.
    for (const old of oldPathsOf(key)) {
      const oldPath = `${fill(old, fx)}${row.query ?? ""}`;
      for (const who of ["bob", "ownerA"] as const) {
        const r = await send(method, oldPath, who === "ownerA" ? fx.ownerA : fx.cookies.bob, body);
        expect(r.status, `${who} ${method} ${oldPath}`).toBe(404);
        expectClean(`${who} ${method} ${oldPath}`, r);
      }
    }

    expect(await digestA(), `${key} changed a row of org A`).toEqual(before);
  });
});

// ── the fixture is real: A's own members see the canary, and the digest sees A ─

describe("controls", () => {
  it("a member of A reads the canary through the same routes (so its absence above means something)", async () => {
    const fx = await seed();
    const seen: string[] = [];
    for (const key of TENANT_ROUTES.filter((k) => k.startsWith("GET "))) {
      const [method, suffix] = key.split(" ");
      const r = await send(method, `/api/o/mossgrove${fill(suffix, fx)}${TENANT[key].query ?? ""}`, fx.ownerA);
      if (r.raw.includes(CANARY)) seen.push(suffix);
    }
    expect(seen).toEqual(expect.arrayContaining([
      "/img/:sha", "/docs", "/doc/:slug", "/doc/:slug/versions/:version", "/feed", "/search", "/search/quick", "/needs-triage", "/adrs", "/proposals", "/proposals/requests", "/identity-tasks",
      "/persons", "/tickets", "/tickets/:id", "/sprints", "/sprints/:id", "/artifacts", "/artifacts/:slug", "/handoffs", "/handoffs/:id", "/links", "/links/:id", "/holds",
      "/prompts", "/prompts/:slug", "/prompts/:slug/versions", "/people/:handle", "/members", "/repos", "/environments", "/me",
      "/projects", "/projects/:project", "/ask/threads/:id",
    ]));
  });

  it("the digest notices a write to org A", async () => {
    const fx = await seed();
    const before = await digestA();
    expect((await send("POST", `/api/o/mossgrove/tickets/${fx.ticketId}/comment`, fx.ownerA, { body: "a real comment" })).status).toBe(200);
    const after = await digestA();
    expect(Object.keys(after).filter((t) => after[t] !== before[t])).toEqual(expect.arrayContaining(["ticket_comments", "tickets"]));
  });
});

// ── cross-org edges: B's rows must not point into A ──────────────────────────

describe("cross-org edges are refused, and nothing is written in B either", () => {
  const countB = async (table: string) => (await first<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM ${table} WHERE org_id = ?`, ORG_B))!.n;

  it("a B ticket cannot join A's sprint, adopt A's ticket, or be assigned to an A-only person", async () => {
    const fx = await seed();
    const before = await digestA();
    const t = `/api/o/acme/tickets/${fx.bTicketId}`;
    const refused = [
      await send("POST", `${t}/sprint`, fx.cookies.boss, { sprint_id: fx.sprintId }),
      await send("POST", `${t}/parent`, fx.cookies.boss, { child_id: fx.ticketId }),
      await send("POST", `${t}/assignees`, fx.cookies.boss, { login: ALICE, on: true }),
      await send("POST", `/api/o/acme/tickets`, fx.cookies.boss, { title: "with an A-only assignee", assignees: [ALICE] }),
      await send("POST", `/api/o/acme/tickets`, fx.cookies.boss, { title: "in A's sprint", sprint_id: fx.sprintId }),
    ];
    for (const r of refused) { expect(r.status, r.text).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500); expectClean("edge", r); }
    expect(await first(env.DB, `SELECT sprint_id, parent_id FROM tickets WHERE org_id = ? AND number = ?`, ORG_B, fx.bTicketId)).toEqual({ sprint_id: null, parent_id: null });
    expect(await countB("ticket_assignees")).toBe(0);
    expect(await countB("tickets")).toBe(1);
    expect(await digestA()).toEqual(before);
  });

  it("a handoff to an A-only person, a doc embedding A's image, a login mapped to an A-only person, an A-only member edited", async () => {
    const fx = await seed();
    const before = await digestA();
    await run(env.DB, `INSERT INTO identity_tasks (org_id, login, first_seen, status) VALUES (?, 'b-stranger', '2026-10-01T00:00:00Z', 'pending')`, ORG_B);
    const docsBefore = await countB("doc_versions");
    const refused = [
      await send("POST", "/api/o/acme/handoffs", fx.cookies.boss, { body: "for alice", recipient: ALICE }),
      await send("POST", "/api/o/acme/docs/propose", fx.cookies.boss, { title: "Borrowed picture", section: "reference", space: "technical", body: `![x](/img/${fx.imgSha})` }),
      await send("POST", "/api/o/acme/identity-tasks/b-stranger/map", fx.cookies.boss, { person: ALICE }),
      await send("PUT", `/api/o/acme/members/${ALICE}`, fx.cookies.boss, { title: "hijacked" }),
      await send("DELETE", `/api/o/acme/members/${ALICE}`, fx.cookies.boss),
      await send("PUT", `/api/o/acme/notifications/persons/${ALICE}`, fx.cookies.boss, { email: "hijack@x.io" }),
      await send("PUT", `/api/people/${ALICE}`, fx.cookies.boss, { role: "hijacked" }),
    ];
    for (const r of refused) { expect(r.status, r.text).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500); expectClean("edge", r); }
    expect(await countB("handoffs")).toBe(0);
    expect(await countB("doc_versions")).toBe(docsBefore);
    expect(await countB("org_login_map")).toBe(0);
    expect(await first(env.DB, `SELECT status FROM identity_tasks WHERE org_id = ? AND login = 'b-stranger'`, ORG_B)).toEqual({ status: "pending" });
    expect(await digestA()).toEqual(before);
  });
});

// ── MCP tokens: a member's own, for the org in the path ──────────────────────

describe("/api/o/:slug/mcp-tokens are the caller's own tokens for that org", () => {
  type Listed = { tokens: { id: number; hint: string | null }[] };
  const list = async (slug: string, cookie: string) => (JSON.parse((await send("GET", `/api/o/${slug}/mcp-tokens`, cookie)).text) as Listed).tokens;
  const live = async (id: number) => (await first<{ revoked: number }>(env.DB, `SELECT revoked FROM mcp_tokens WHERE id = ?`, id))!.revoked === 0;

  it("bob cannot list or revoke alice's token — from outside A, from B, or as a fellow member of A", async () => {
    const fx = await seed();
    const before = await digestA();
    // Outside A: the gate's 404. Under B: his own (empty) list, and alice's id is not found.
    expect(await send("GET", "/api/o/mossgrove/mcp-tokens", fx.cookies.bob)).toMatchObject({ status: 404, text: NOT_FOUND });
    expect(await send("POST", `/api/o/mossgrove/mcp-tokens/${fx.tokenId}/revoke`, fx.cookies.bob, {})).toMatchObject({ status: 404, text: NOT_FOUND });
    expect(await list("acme", fx.cookies.bob)).toEqual([]);
    expect(await send("POST", `/api/o/acme/mcp-tokens/${fx.tokenId}/revoke`, fx.cookies.bob, {})).toMatchObject({ status: 404, text: NOT_FOUND });
    expect((await send("POST", `/auth/mcp-tokens/${fx.tokenId}/revoke`, fx.cookies.bob, {})).status).toBe(404); // the old path is gone
    expect(await digestA()).toEqual(before);

    // Even as a member of A — an admin of it — another member's tokens are not his to see or revoke.
    await ensureMember("bob", "admin", ORG_A);
    expect(await list("mossgrove", fx.cookies.bob)).toEqual([]);
    expect((await send("POST", `/api/o/mossgrove/mcp-tokens/${fx.tokenId}/revoke`, fx.cookies.bob, {})).status).toBe(404);
    expect(await live(fx.tokenId)).toBe(true);
    expect((await list("mossgrove", fx.alice)).map((t) => t.id)).toEqual([fx.tokenId]);
  });

  it("a token id from org A is not found under org B, for its own holder", async () => {
    const fx = await seed();
    await ensureMember(ALICE, "member", ORG_B);
    expect(await list("acme", fx.alice)).toEqual([]);
    expect((await send("POST", `/api/o/acme/mcp-tokens/${fx.tokenId}/revoke`, fx.alice, {})).status).toBe(404);
    expect(await live(fx.tokenId)).toBe(true);
    // The old person-level path is gone: it revokes nothing.
    expect((await send("POST", `/auth/mcp-tokens/${fx.tokenId}/revoke`, fx.alice, {})).status).toBe(404);
    expect(await live(fx.tokenId)).toBe(true);
    // A token minted under B is B's: listed there, absent from A, and revocable only through B's path.
    const minted = await send("POST", "/api/o/acme/mcp-tokens", fx.alice, {});
    expect(minted.status).toBe(200);
    const [inB] = await list("acme", fx.alice);
    expect((await list("mossgrove", fx.alice)).map((t) => t.id)).toEqual([fx.tokenId]);
    expect((await send("POST", `/api/o/mossgrove/mcp-tokens/${inB.id}/revoke`, fx.alice, {})).status).toBe(404);
    expect((await send("POST", `/api/o/acme/mcp-tokens/${inB.id}/revoke`, fx.alice, {})).status).toBe(200);
    expect([await live(inB.id), await live(fx.tokenId)]).toEqual([false, true]);
  });
});

// ── person-level routes: nothing of A's for a stranger ───────────────────────

describe("the person-level routes show a stranger nothing of org A", () => {
  it("bob and a person in no org read their own person-level data only", async () => {
    const fx = await seed();
    for (const who of ["bob", "nobody"] as const) {
      for (const path of ["/auth/me", "/api/orgs", "/api/invites", "/auth/mcp-tokens", "/auth/oauth-grants", `/avatar/${fx.imgSha}`, `/org-logo/${fx.imgSha}`]) {
        const r = await send("GET", path, fx.cookies[who]);
        expectClean(`${who} GET ${path}`, r);
        expect(r.status, `${who} GET ${path}`).toBeLessThan(500);
      }
      // The superadmin surface is closed to both…
      for (const key of Object.keys(PLATFORM).filter((k) => k.includes("/api/platform/"))) {
        const [method, pattern] = key.split(" ");
        const path = pattern.replace(":slug", "mossgrove").replace(":handle", ALICE);
        const r = await send(method, path, fx.cookies[who], method === "GET" || method === "DELETE" ? undefined : {});
        expect([403, 404], `${who} ${key} → ${r.status}`).toContain(r.status);
        expectClean(`${who} ${key}`, r);
      }
    }
    // …and a doc image of A's is not an avatar: the bytes are not reachable through the person-level image route.
    expect((await send("GET", `/avatar/${fx.imgSha}`, fx.cookies.bob)).status).toBe(404);
    expect((await send("GET", `/org-logo/${fx.imgSha}`, fx.cookies.bob)).status).toBe(404);
  });

  it("a superadmin with no membership reads counts, never content (§5.4)", async () => {
    const fx = await seed();
    // (`/api/platform/orgs/:slug` and `/audit` are left out on purpose: they name an org's MEMBERS and audit targets — people and
    // actions, by design; the canary sits in a member's name.)
    for (const path of ["/api/platform/orgs", "/api/platform/usage", "/api/platform/sandbox-costs"]) {
      const r = await send("GET", path, fx.cookies.root);
      expect(r.status, path).toBe(200);
      expectClean(`root GET ${path}`, r);
    }
  });
});

// ── billing: the routes that belong to no org, and the one that is no session route at all ──
// (0045_billing, docs/architecture/billing.md.) `POST /webhook/stripe` is dispatched in src/index.ts before
// the app, so it is not in the registry above. Its classification: SIGNATURE-GATED — the `Stripe-Signature`
// over the raw body is the only auth; a session cookie is neither needed nor of any use to it.
describe("billing is nobody's way into an org (0045_billing)", () => {
  it("POST /webhook/stripe: a member's cookie, a superadmin's, or none — the same bare 401 without Stripe's signature, and no row of A changes", async () => {
    const fx = await seed();
    const before = await digestA();
    const { billingEnv, postWebhook, signature, event } = await import("./helpers/billing");
    // An event that names A's org id, A's owner and a made-up subscription — forged, so unsigned or wrongly signed.
    const forged = JSON.stringify(event("checkout.session.completed", { id: "cs_forged", status: "complete", payment_status: "paid", mode: "subscription", subscription: "sub_forged", client_reference_id: OWNER_A, metadata: { trov_ref: "x", trov_org: "mossgrove" } }));
    const answers = new Set<string>();
    const attempts: Record<string, string>[] = [{}, { cookie: fx.alice }, { cookie: fx.ownerA }, { cookie: fx.cookies.root }, { cookie: fx.alice, "stripe-signature": await signature(forged, "whsec_not_the_secret") }];
    for (const headers of attempts) {
      for (const e of [billingEnv(), env as never]) { // billing on, and off (the pool default)
        const r = await postWebhook(forged, headers, e);
        answers.add(`${r.status} ${r.text}`);
        expect(r.text.includes(CANARY)).toBe(false);
      }
    }
    expect([...answers]).toEqual([`401 ${JSON.stringify({ error: "unauthorized" })}`]);
    expect(await first<{ n: number }>(env.DB, `SELECT (SELECT COUNT(*) FROM billing_events) + (SELECT COUNT(*) FROM org_grants) + (SELECT COUNT(*) FROM billing_subscriptions) AS n`)).toEqual({ n: 0 });
    expect(await digestA()).toEqual(before);
  });

  it("a correctly SIGNED event still cannot name its way into A: fulfilment starts from Trov's own checkout row, never from the payload", async () => {
    await seed();
    const before = await digestA();
    const { deliver, event } = await import("./helpers/billing");
    for (const object of [
      { id: "cs_unknown", status: "complete", payment_status: "paid", mode: "subscription", subscription: "sub_x", client_reference_id: OWNER_A, metadata: { trov_ref: "x", trov_org: "mossgrove", trov_person: OWNER_A } },
    ]) expect((await deliver(event("checkout.session.completed", object))).json).toEqual({ ok: true, outcome: "unknown_checkout" });
    expect((await deliver(event("customer.subscription.deleted", { id: "sub_x", customer: "cus_x", status: "canceled", metadata: { trov_org: "mossgrove" } }))).json).toEqual({ ok: true, outcome: "unknown_subscription" });
    expect(await digestA()).toEqual(before);
  });

  it("the person-level billing routes say nothing of an org the caller does not own, and a checkout of A's member is not B's to read", async () => {
    const fx = await seed();
    const { billingEnv } = await import("./helpers/billing");
    const on = billingEnv();
    const T = "2026-10-01T00:00:00.000Z";
    // A pays through Stripe; alice (a member, not the owner) started a checkout of her own.
    await run(env.DB, `UPDATE orgs SET plan_source = 'billing', billing_customer_id = 'cus_CANARY_A', billing_subscription_id = 'sub_CANARY_A' WHERE id = ?`, ORG_A);
    await run(env.DB, `INSERT INTO billing_subscriptions (subscription_id, customer_id, person, plan, stripe_status, created_at, updated_at) VALUES ('sub_CANARY_A', 'cus_CANARY_A', ?, 'team', 'active', ?, ?)`, OWNER_A, T, T);
    await run(env.DB, `INSERT INTO billing_checkouts (ref, person, plan, session_id, subscription_id, created_at) VALUES ('ref_CANARY_A', ?, 'team', 'cs_test_alice', 'sub_CANARY_A', ?)`, ALICE, T);
    const ask = async (path: string, cookie: string) => {
      const res = await app.request(path, { headers: cookie ? { cookie } : {} }, on);
      const text = await res.text();
      return { status: res.status, text, raw: `${text}\n${JSON.stringify([...res.headers])}` };
    };
    for (const who of ["bob", "boss", "root", "gone", "nobody", "sue"] as const) {
      const cfg = await ask("/api/billing/config", fx.cookies[who]);
      expect(cfg.status).toBe(200);
      expect((JSON.parse(cfg.text) as { manage: unknown[] }).manage, who).toEqual([]);
      expectClean(`${who} GET /api/billing/config`, cfg);
      const st = await ask("/api/billing/status?session_id=cs_test_alice", fx.cookies[who]);
      expect([st.status, st.text], who).toEqual([404, NOT_FOUND]);
    }
    // A's owner is the one person it is offered to; signed out, nobody's orgs are listed.
    expect((JSON.parse((await ask("/api/billing/config", fx.ownerA)).text) as { manage: { slug: string }[] }).manage.map((m) => m.slug)).toEqual(["mossgrove"]);
    expect((JSON.parse((await ask("/api/billing/config", "")).text) as { manage: unknown[]; signed_in: boolean })).toMatchObject({ manage: [], signed_in: false });
    expect((await ask("/api/billing/status?session_id=cs_test_alice", "")).status).toBe(401);
  });
});

