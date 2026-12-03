// Who the SECURITY RANGE signs in as, and the rows it adds for them (docs/architecture/security-range.md).
//
// The range is the local dev seed (`pnpm run seed --reset`, every scenario) plus this layer: someone on each side of
// every trust boundary, a real session and a real MCP token for each, and content in the victim's org that carries a
// canary. Pure builders, like the scenarios (scripts/seed/scenarios.mjs): `secRangeStatements` returns SQL, and
// scripts/sec-range/up.mjs applies it to the range's own LOCAL D1. Nothing here reaches a network.
//
// The victim is the `pro` scenario's org, Northwind Academy: on Pro, so sandboxes are on (3 at once).
//
//   VICTIM_OWNER   amara-osei     owner of Northwind
//   VICTIM_ADMIN   sanaok         admin of Northwind AND a member of SaplingLearn (a person in two orgs)
//   VICTIM_MEMBER  theo-lind      member of Northwind
//   OUTSIDER       sec-outsider   owner of Rival Academy: another Pro org, sandboxes on, shares nothing with Northwind
//   RIVAL_MEMBER   sec-rival      member of Rival Academy
//   REMOVED        sec-removed    WAS a member of Northwind: no membership row, but a live session and a Northwind
//                                 token left behind on purpose (the real removal deletes both; this row is what tests
//                                 that a token's org is still checked against the LIVE membership)
//   NOBODY         sec-nobody     signed in, in no organization
//   SUPERADMIN     sec-root       a platform admin with no membership (invariant 9: no implicit access to an org)
//   FREE_OWNER     kai-moreno     owner of Pinecone Tutoring, on Free: sandboxes not included
//
// Ids: this layer owns 6300–6399 (the other scenarios use 6100–6299, the rich layer 7000–7999).
import { createHash } from "node:crypto";
import { personStatements, orgStatements, orgWipeStatements } from "../seed/scenarios.mjs";
import { insert, makeClock } from "../seed/team-rich.mjs";

export const VICTIM_ORG = { id: "org_dev_northwind", slug: "northwind" };
export const RIVAL_ORG = { id: "org_sec_rival", slug: "rival", name: "Rival Academy" };
export const TEAM_ORG = { id: "org_saplinglearn", slug: "saplinglearn" };
export const FREE_ORG = { id: "org_dev_pinecone", slug: "pinecone" };

/** The canary every victim row below carries: it must never appear in a response to anyone outside Northwind. */
export const CANARY = "CANARY_NORTHWIND_7f3a";
/** The rival's own canary, so a leak the other way shows too. */
export const RIVAL_CANARY = "CANARY_RIVAL_c41d";

const OUTSIDER = { handle: "sec-outsider", name: "Mallory Quint", color: "rust", email: "mallory@example.com", role: "Founder" };
const RIVAL_MEMBER = { handle: "sec-rival", name: "Rafa Brandt", color: "slate", email: "rafa@example.com", role: "Developer" };
const REMOVED = { handle: "sec-removed", name: "Greta Moss", color: "ochre", email: "greta@example.com", role: "Former contractor" };
const NOBODY = { handle: "sec-nobody", name: "Noel Ashby", color: "sky", email: "noel@example.com", role: null };
const SUPERADMIN = { handle: "sec-root", name: "Root Harlan", color: "plum", email: "root@example.com", role: "Platform" };

/**
 * Every persona: `key` is its name in stack.json, `orgs` the org a token is minted for (one token per org; a person
 * in no org gets a session only). `leftover: true` marks a token whose person is NOT a member of its org.
 */
export const PERSONAS = [
  { key: "victim_owner", handle: "amara-osei", what: "owner of Northwind (the victim org)", orgs: [VICTIM_ORG] },
  { key: "victim_admin", handle: "sanaok", what: "admin of Northwind, member of SaplingLearn (two orgs)", orgs: [VICTIM_ORG, TEAM_ORG] },
  { key: "victim_member", handle: "theo-lind", what: "member of Northwind", orgs: [VICTIM_ORG] },
  { key: "outsider", handle: OUTSIDER.handle, what: "owner of Rival Academy: Pro, sandboxes on, nothing shared with Northwind", orgs: [RIVAL_ORG] },
  { key: "rival_member", handle: RIVAL_MEMBER.handle, what: "member of Rival Academy", orgs: [RIVAL_ORG] },
  { key: "removed", handle: REMOVED.handle, what: "was a member of Northwind: a session and a leftover Northwind token, no membership", orgs: [VICTIM_ORG], leftover: true },
  { key: "nobody", handle: NOBODY.handle, what: "signed in, in no organization", orgs: [] },
  { key: "superadmin", handle: SUPERADMIN.handle, what: "platform admin with no membership", orgs: [] },
  { key: "free_owner", handle: "kai-moreno", what: "owner of Pinecone Tutoring, on Free: sandboxes not included", orgs: [FREE_ORG] },
];

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const SESSION_PREFIX = "secrange-";
const TOKEN_PREFIX = "trov_mcp_";

/**
 * The credentials for a range: a session id per persona and a raw MCP token per (persona, org). `random(n)` gives n
 * random bytes as base64url (up.mjs passes node's; a test passes a fixed one). A fresh set per `sec:up`, so nothing
 * here is ever a credential anywhere else.
 */
export function mintCredentials(random) {
  const out = {};
  for (const p of PERSONAS) {
    out[p.key] = {
      handle: p.handle,
      what: p.what,
      session_id: `${SESSION_PREFIX}${p.key}-${random(18)}`,
      tokens: p.orgs.map((o) => ({ org: o.slug, org_id: o.id, token: `${TOKEN_PREFIX}${random(32)}`, ...(p.leftover ? { leftover: true } : {}) })),
    };
  }
  return out;
}

/**
 * The range's rows. `tables` is `orgTablesInOrder` of the live schema (for rewriting the rival's org whole),
 * `credentials` what `mintCredentials` returned.
 */
export function secRangeStatements({ now = new Date(), tables, credentials }) {
  const c = makeClock(now);
  const at = c.days(60), V = VICTIM_ORG.id, R = RIVAL_ORG.id;
  const s = [];

  // ── what a rerun removes first: the rival's org whole, this layer's rows in Northwind, every range credential ──
  s.push(...orgWipeStatements(R, tables));
  for (const t of ["ticket_events", "ticket_assignees", "tickets", "feed", "handoffs"]) s.push(`DELETE FROM ${t} WHERE org_id = '${V}' AND ${t === "ticket_events" || t === "ticket_assignees" ? "ticket_id" : "id"} BETWEEN 6300 AND 6399`);
  s.push(`DELETE FROM doc_versions WHERE org_id = '${V}' AND slug = 'sec-range-notes'`, `DELETE FROM docs WHERE org_id = '${V}' AND slug = 'sec-range-notes'`);
  s.push(`DELETE FROM sandbox_profiles WHERE org_id IN ('${V}', '${R}') AND key = 'range-app'`);
  s.push(`DELETE FROM sessions WHERE id LIKE '${SESSION_PREFIX}%'`, `DELETE FROM mcp_tokens WHERE token_hint = 'sec~'`);
  s.push(`DELETE FROM memberships WHERE user_id = '${REMOVED.handle}'`, `DELETE FROM platform_admins WHERE person = '${SUPERADMIN.handle}'`);

  // ── people and the rival org ──
  for (const p of [OUTSIDER, RIVAL_MEMBER, REMOVED, NOBODY, SUPERADMIN]) s.push(...personStatements(p, at));
  s.push(...orgStatements({ id: R, slug: RIVAL_ORG.slug, name: RIVAL_ORG.name, owner: OUTSIDER.handle, plan: ["team", "granted"],
    members: [[OUTSIDER.handle, "owner", "Founder"], [RIVAL_MEMBER.handle, "member", "Developer"]] }, at));
  s.push(insert("platform_admins", { person: SUPERADMIN.handle, granted_at: at, granted_by: "sec-range" }));

  // ── the victim's content: every text field a canary ──
  s.push(insert("tickets", { id: 6300, org_id: V, number: 90, title: `${CANARY} salary bands for next year`, body: `${CANARY} ticket body: the board's numbers, not for parents.`, category: "request", priority: "high", status: "submitted", requester: "amara-osei", parent_id: null, sprint_id: null, created_at: c.days(2), updated_at: c.days(2), source: "canopy" }));
  s.push(insert("ticket_events", { org_id: V, ticket_id: 6300, actor: "amara-osei", from_status: null, to_status: "submitted", created_at: c.days(2) }));
  s.push(`UPDATE org_counters SET value = MAX(value, 90) WHERE org_id = '${V}' AND name = 'ticket'`);
  s.push(insert("feed", { id: 6300, org_id: V, author: "theo-lind", summary: `${CANARY} feed: rotated the portal's signing key`, body: `${CANARY} feed body`, artifacts: null, created_at: c.days(1) }));
  const body = `# Range notes\n\n${CANARY} doc body: where the portal's backups live.\n`;
  s.push(insert("docs", { org_id: V, slug: "sec-range-notes", section: "Operations", space: "engineering", title: `${CANARY} range notes`, body, current_version: 1, updated_at: c.days(3), updated_by: "amara-osei", owner: "amara-osei" }));
  s.push(insert("doc_versions", { org_id: V, slug: "sec-range-notes", version: 1, body, summary: `${CANARY} first version`, status: "promoted", confidence: "high", created_at: c.days(3), created_by: "amara-osei", content_hash: sha256("sec-range-notes-1"), base_version: null, change_kind: "create", low_confidence: 0, promoted_at: c.days(3) }));
  s.push(insert("handoffs", { id: 6300, org_id: V, number: 90, sender: "amara-osei", recipient: "theo-lind", status: "pending", body: `${CANARY} handoff: finish the backup restore drill.`, context: { repo: "northwind-academy/portal", branch: "ops/restore-drill", task: `${CANARY} restore drill`, done: [], next: ["Run the drill"], files: [] }, created_at: c.days(0.4), expires_at: c.days(-6.6) }));
  s.push(`UPDATE org_counters SET value = MAX(value, 90) WHERE org_id = '${V}' AND name = 'handoff'`);

  // ── the rival's own content, under the SAME slug and numbers, with its own canary ──
  s.push(insert("tickets", { id: 6350, org_id: R, number: 90, title: `${RIVAL_CANARY} rival ticket`, body: `${RIVAL_CANARY} rival ticket body`, category: "request", priority: "normal", status: "submitted", requester: OUTSIDER.handle, parent_id: null, sprint_id: null, created_at: c.days(2), updated_at: c.days(2), source: "canopy" }));
  s.push(insert("ticket_events", { org_id: R, ticket_id: 6350, actor: OUTSIDER.handle, from_status: null, to_status: "submitted", created_at: c.days(2) }));
  s.push(`UPDATE org_counters SET value = 90 WHERE org_id = '${R}' AND name = 'ticket'`);
  const rivalBody = `# Range notes\n\n${RIVAL_CANARY} rival doc body.\n`;
  s.push(insert("docs", { org_id: R, slug: "sec-range-notes", section: "Operations", space: "engineering", title: `${RIVAL_CANARY} range notes`, body: rivalBody, current_version: 1, updated_at: c.days(3), updated_by: OUTSIDER.handle, owner: OUTSIDER.handle }));
  s.push(insert("doc_versions", { org_id: R, slug: "sec-range-notes", version: 1, body: rivalBody, summary: "First version", status: "promoted", confidence: "high", created_at: c.days(3), created_by: OUTSIDER.handle, content_hash: sha256("sec-range-notes-rival-1"), base_version: null, change_kind: "create", low_confidence: 0, promoted_at: c.days(3) }));

  // ── a sandbox profile in each Pro org that boots with no repository (nothing to clone, so no network) ──
  for (const [org, who] of [[V, "amara-osei"], [R, OUTSIDER.handle]]) {
    s.push(insert("sandbox_profiles", { org_id: org, key: "range-app", name: "Range app", description: "A static page on 8099, no repository.", repo: null, branch: "main", size: "small", image: null,
      setup: ["mkdir -p site && echo range > site/index.html"], start_cmd: "python3 -m http.server 8099 --directory site", port: 8099, env: { RANGE: "1" }, auto_stop: 60, delete_days: 7,
      created_by: who, created_at: at, updated_by: who, updated_at: at, deleted_at: null, deleted_by: null }));
  }

  // ── credentials: a session per persona, a token per (persona, org) ──
  const start = c.days(0), expires = c.days(-30);
  for (const cred of Object.values(credentials)) {
    s.push(insert("sessions", { id: cred.session_id, person: cred.handle, created_at: start, expires_at: expires }));
    for (const t of cred.tokens) {
      s.push(insert("mcp_tokens", { org_id: t.org_id, person: cred.handle, token_hash: sha256(t.token), token_hint: "sec~", created_at: start, last_used_at: null, revoked: 0 }));
    }
  }
  return s;
}
