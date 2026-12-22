// Ticket writers — DIRECT AUTHORED WRITES, in the promote class.
//
// Nothing here goes through `consume()` / the ingestion gate: a ticket is filed
// by a signed-in human through a cookie route, so there is no vocabulary to
// police, no confidence to weigh, no staged state to confirm. `done` / `declined`
// are set here only because a person asked for them — never inferred from a PR
// merging or an issue closing (the brief's fourth invariant). The one carve-out
// lives OUTSIDE this file: a ticket mirrored from a GitHub issue follows that
// issue's close/reopen through ./ticket-mirror.ts's private writer.
//
// Two rules hold across every function in this file:
//   1. Every write bumps `tickets.updated_at` — the queue is sorted by it, so a
//      comment, an assignment or a link has to move the ticket the same way a
//      status change does.
//   2. Every person-bearing value is a person HANDLE (0023 identity root),
//      canonicalized through `persons.handle` so a case variant can never create
//      a second, unrenameable spelling of the same person.
//
// The status machine is NOT re-declared here: `canTransition` in shared/tickets.ts
// is the one table, shared with the SPA.

import type { TicketCategory, TicketCreate, TicketEdit, TicketPriority, TicketStatus } from "@shared/tickets";
import { canTransition, parseTicketLink, placeInColumn, TICKET_CATEGORIES, TICKET_PRIORITIES } from "@shared/tickets";
import type { TicketRow } from "@shared/rows";
import { type TenantContext, type Stmt, first, all, run, stmt, batch, nowIso } from "../data/sql";
import { requireMember } from "../auth/persons";
import { routeAi } from "./ai-route";
import { supersedeOpenTicketSuggestions } from "../data/ai";

/**
 * A typed failure the routes map onto an HTTP status:
 *   not_found   → 404 (unknown ticket / sprint / …)
 *   conflict    → 409 (an illegal status move, a nesting rule)
 *   bad_request → 400 (an unknown assignee handle, an unusable link, an empty comment)
 *   forbidden   → 403 (the write is outside the writer's lane — see tickets-agent.ts)
 * Everything else is a real 500.
 *
 * `forbidden` has two sources: the MCP write surface (`tickets-agent.ts`), which
 * scopes an agent to the tickets its principal is already assigned to (the cookie
 * routes never pass a scope — a signed-in human on the web is not assignee-scoped
 * and never was); and `remove_ticket_link` on a LOCKED link — a mirrored ticket's
 * source link (0032), which nobody may remove, on any surface.
 */
export class TicketError extends Error {
  constructor(readonly code: "not_found" | "conflict" | "bad_request" | "forbidden", message: string) {
    super(message);
    this.name = "TicketError";
  }
}

export const TICKET_ERROR_STATUS = { not_found: 404, conflict: 409, bad_request: 400, forbidden: 403 } as const;

// ── a ticket's two ids (docs/history/canopy-multitenancy.md §12 Q2) ───────────────────────
// `tickets.number` is the per-org number — what a person or an agent SEES and TYPES: every route
// param and body field, every MCP argument and result, `#12` in the app, a link, an e-mail. The
// wire's `id` IS that number. `tickets.id` is the global row id: it is what `parent_id`,
// `ticket_assignees.ticket_id`, the links / comments / history rows and `tickets_fts` are keyed by,
// and it NEVER leaves the server. So every exported function in this file and in ./reads.ts takes
// and returns NUMBERS, resolves the row once (`getTicketRow`) and works on its `id` inside.
// (`artifact_links.target_ref` holds the number: that row carries its own `org_id`.)

/** A `tickets` row as stored: `id` is the global row id, `number` the per-org number. */
export type TicketDbRow = TicketRow & { number: number };

/** A ticket of this org by its NUMBER, or null. Another org's number is simply not there. */
export function ticketByNumber(ctx: TenantContext, number: number): Promise<TicketDbRow | null> {
  return first<TicketDbRow>(ctx, `SELECT * FROM tickets WHERE number = ? AND org_id = ?`, number, ctx.orgId);
}

const getTicketRow = async (ctx: TenantContext, number: number): Promise<TicketDbRow> => {
  const t = await ticketByNumber(ctx, number);
  if (!t) throw new TicketError("not_found", `no such ticket: ${number}`);
  return t;
};

/** Bump `updated_at` on a ticket. Called by EVERY writer below — the queue's sort key. */
const touch = (ctx: TenantContext, id: number, at: string) =>
  run(ctx, `UPDATE tickets SET updated_at = ? WHERE id = ? AND org_id = ?`, at, id, ctx.orgId);

// Every handle these writers take — requester, actor, assignee, author — goes through `requireMember`
// (src/auth/persons.ts, §4.3): its canonical `persons.handle` spelling, or a `PersonError` the routes
// and /mcp answer exactly as a `bad_request` TicketError. A RESERVED handle (`github-webhook`, 0032)
// has a persons row but is not a person: it can never be assigned, file, comment or link through
// these writers — only the GitHub mirror (./ticket-mirror.ts) writes as it.

/** An explicit sprint must exist (the column is a soft INTEGER ref — 0024 could not FK it). */
async function requireSprint(ctx: TenantContext, sprintId: number): Promise<void> {
  const sp = await first<{ id: number }>(ctx, `SELECT id FROM sprints WHERE id = ? AND org_id = ?`, sprintId, ctx.orgId);
  if (!sp) throw new TicketError("not_found", `no such sprint: ${sprintId}`);
}

/**
 * The repository a BARE issue ref (`#214`) resolves against: the org's primary repository (`org_repos`,
 * D16) — never another org's, and never a default: an org that has connected none gets null, and a
 * bare ref there is refused (`unusableLink`) rather than pointed at somebody else's repository.
 */
export async function ticketLinkRepo(ctx: TenantContext): Promise<string | null> {
  const row = await first<{ repo_full_name: string }>(ctx, `SELECT repo_full_name FROM org_repos WHERE org_id = ? AND is_primary = 1`, ctx.orgId);
  return row?.repo_full_name ?? null;
}

/** Why a raw link was unusable, as the refusal's message: a bare `#n` with no repository says what to do. */
export const unusableLink = (raw: string, repo: string | null): string =>
  !repo && /^#?\d+$/.test(raw.trim()) ? `"${raw.trim()}" needs a repository: connect one in Org settings › Repositories, or paste the full URL` : `unusable link: ${raw}`;

/** Parse a raw link input, or 400. A blank raw is the caller's business, not this helper's. */
async function requireParsedLink(ctx: TenantContext, raw: string) {
  const repo = await ticketLinkRepo(ctx);
  const parsed = parseTicketLink(raw, repo);
  if (!parsed) throw new TicketError("bad_request", unusableLink(raw, repo));
  return parsed;
}

/**
 * File a ticket. The requester is ALWAYS the authenticated principal — a
 * client-supplied requester is not read by this function at all.
 *
 * Writes, in ONE batch: the ticket row (status 'submitted'), its
 * assignees, the OPENING `ticket_events` row (from_status NULL → 'submitted',
 * which the detail screen renders as "opened this ticket"), and the parsed link
 * when one was given. Returns the new ticket's per-org NUMBER (allocated by the organizations migration's trigger in the
 * same statement as the insert).
 */
export async function create_ticket(ctx: TenantContext, input: TicketCreate, requester: string): Promise<number> {
  const author = await requireMember(ctx, requester);
  // Validate everything BEFORE the write: a bad assignee or sprint is refused with nothing written.
  const assignees: string[] = [];
  for (const a of input.assignees) {
    const handle = await requireMember(ctx, a);
    if (!assignees.includes(handle)) assignees.push(handle);
  }
  const sprintId = input.sprint_id ?? null;
  if (sprintId !== null) await requireSprint(ctx, sprintId);
  const rawLink = (input.link ?? "").trim();
  const link = rawLink ? await requireParsedLink(ctx, rawLink) : null;

  const now = nowIso();
  const org = ctx.orgId;
  // ONE batch — a D1 transaction — so the ticket, its assignees, its opening history row and its link land together
  // or not at all (a failure can no longer leave a ticket with no "opened this ticket" row). Each child selects the
  // new row as this org's NEWEST ticket: inside the batch nothing else inserts, and a new row id is always the largest.
  // The last statement reads back the per-org number the insert trigger allocated.
  const TID = `(SELECT MAX(id) FROM tickets WHERE org_id = ?)`;
  const results = await batch<{ number: number }>(ctx, [
    stmt(ctx,
      `INSERT INTO tickets (org_id, title, body, category, priority, status, requester, parent_id, sprint_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'submitted', ?, NULL, ?, ?, ?)`,
      org, input.title, input.body, input.category, input.priority, author, sprintId, now, now),
    ...assignees.map((handle) =>
      stmt(ctx, `INSERT OR IGNORE INTO ticket_assignees (org_id, ticket_id, login) SELECT ?, ${TID}, ?`, org, org, handle)),
    // The opening history row. Every later status change appends one more.
    stmt(ctx,
      `INSERT INTO ticket_events (org_id, ticket_id, actor, from_status, to_status, created_at) SELECT ?, ${TID}, ?, NULL, 'submitted', ?`,
      org, org, author, now),
    ...(link
      ? [stmt(ctx,
          `INSERT INTO ticket_links (org_id, ticket_id, url, kind, label, meta, created_by, created_at) SELECT ?, ${TID}, ?, ?, ?, ?, ?, ?`,
          org, org, link.url, link.kind, link.label, link.meta, author, now)]
      : []),
    stmt(ctx, `SELECT number FROM tickets WHERE id = ${TID} AND org_id = ?`, org, org),
  ]);
  const number = results[results.length - 1].results[0].number;
  await routeAi(ctx, { type: "ticket_created", number });
  return number;
}

/** What closing a ticket also writes, for the status writer's own batch: a ticket that becomes `done` / `declined`
 *  closes Trov's OPEN suggestions about it (owner ruling Q35: superseded — not shown, an Accept refused). Every status
 *  writer uses it: `transition_ticket`, `move_ticket` and the GitHub mirror's forced status (./ticket-mirror.ts). It
 *  acts only on a ticket that IS closed when it runs, so a move that lost its compare-and-set closes nothing. */
export function closingStmts(ctx: TenantContext, ticketId: number, from: TicketStatus, to: TicketStatus): Stmt[] {
  const closed = (s: TicketStatus) => s === "done" || s === "declined";
  return closed(to) && !closed(from) ? [supersedeOpenTicketSuggestions(ctx, ticketId)] : [];
}

/**
 * The statements of ONE status move, for the writer's batch, COMPARE-AND-SET on `from`: the UPDATE takes only while
 * the ticket is still `from` (a racing move makes it touch nothing); the history row reads `changes()` — written only
 * when that UPDATE took — so `ticket_events.from_status` is always a state the ticket really left; and closing it
 * closes Trov's suggestions about it (`closingStmts`, which acts only on a ticket that IS closed). `rank` is the board
 * position (null = the top of the column). A same-status call (a drop within its column) writes no history row. The
 * UPDATE is FIRST: the caller checks its `changes` (`assertMoved`). Shared by `transition_ticket` and `move_ticket`.
 */
function statusMoveStmts(ctx: TenantContext, id: number, from: TicketStatus, to: TicketStatus, actor: string, now: string, rank: number | null): Stmt[] {
  return [
    stmt(ctx, `UPDATE tickets SET status = ?, board_rank = ?, updated_at = ? WHERE id = ? AND org_id = ? AND status = ?`, to, rank, now, id, ctx.orgId, from),
    ...(to !== from
      ? [stmt(ctx, `INSERT INTO ticket_events (org_id, ticket_id, actor, from_status, to_status, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE changes() > 0`,
          ctx.orgId, id, actor, from, to, now)]
      : []),
    ...closingStmts(ctx, id, from, to),
  ];
}

/** After a status batch: its first statement (the compare-and-set UPDATE) must have taken, else the ticket moved
 *  under the caller — a 409 naming where it is now, with nothing written; the caller refetches and tries again. */
async function assertMoved(ctx: TenantContext, results: { meta: { changes?: number } }[], number: number): Promise<void> {
  if (results[0]?.meta.changes) return;
  const now = await ticketByNumber(ctx, number);
  if (!now) throw new TicketError("not_found", `no such ticket: ${number}`);
  throw new TicketError("conflict", `ticket ${number} changed while you were moving it: it is ${now.status} now — reload and try again`);
}

/**
 * Move a ticket's status. The move must be legal per `canTransition` (the ONE
 * table in shared/tickets.ts) — an illegal one throws and writes NOTHING, not
 * even the history row. So does a move that lost a race (409, `assertMoved`).
 */
export async function transition_ticket(ctx: TenantContext, number: number, to: TicketStatus, actor: string): Promise<void> {
  const t = await getTicketRow(ctx, number);
  const id = t.id;
  const who = await requireMember(ctx, actor);
  if (!canTransition(t.status, to)) {
    throw new TicketError("conflict", `illegal transition: ${t.status} → ${to}`);
  }
  // ONE compare-and-set batch (`statusMoveStmts`). A move that is not a board drop clears the card's position: it
  // lands at the TOP of its new column (`boardOrder`), where a person will see it.
  await assertMoved(ctx, await batch(ctx, statusMoveStmts(ctx, id, t.status, to, who, nowIso(), null)), number);
  await routeAi(ctx, { type: "ticket_changed", ticketId: id });
}

/**
 * A board drop: move a ticket to column `to` (a status) right after ticket NUMBER
 * `afterNumber` (null = the top), in one write. A status change must be legal per
 * `canTransition` and appends the same history row as `transition_ticket`; a drop
 * back into its own column only reorders. The position comes from the ONE
 * `placeInColumn` the board uses for its optimistic drop, over the WHOLE column —
 * so a filtered board places relative to what the person saw, and the hidden cards
 * keep their order. The move itself is ONE compare-and-set batch (a ticket that moved
 * meanwhile is a 409 with nothing written); when the column had to be renumbered, the
 * renumbered rows are written right after it.
 */
export async function move_ticket(ctx: TenantContext, number: number, to: TicketStatus, afterNumber: number | null, actor: string): Promise<void> {
  const t = await getTicketRow(ctx, number);
  const id = t.id;
  const who = await requireMember(ctx, actor);
  if (to !== t.status && !canTransition(t.status, to)) {
    throw new TicketError("conflict", `illegal transition: ${t.status} → ${to}`);
  }
  // The column is read, placed and renumbered BY NUMBER (`number AS id`): the same key the board's
  // optimistic drop places with, so the two always agree — ties included.
  const column = await all<{ id: number; board_rank: number | null; updated_at: string }>(
    ctx,
    `SELECT number AS id, board_rank, updated_at FROM tickets WHERE org_id = ? AND status = ? AND id != ?`,
    ctx.orgId, to, id
  );
  const { rank, renumber } = placeInColumn(column, afterNumber);
  // The move — status, position, history row and what closing closes — is ONE compare-and-set batch, FIRST; only once
  // it took is the column renumbered (chunked: D1 caps a batch well above a board column, but a huge Done column must
  // never trip it). A move that lost a race is a 409 with nothing written.
  await assertMoved(ctx, await batch(ctx, statusMoveStmts(ctx, id, t.status, to, who, nowIso(), rank)), number);
  const stmts: Stmt[] = [...(renumber ?? [])].map(([n, r]) =>stmt(ctx, `UPDATE tickets SET board_rank = ? WHERE number = ? AND org_id = ?`, r, n, ctx.orgId));
  for (let i = 0; i < stmts.length; i += 100) await batch(ctx, stmts.slice(i, i + 100));
  if (to !== t.status) await routeAi(ctx, { type: "ticket_changed", ticketId: id });
}

/**
 * Add or remove one assignee. Idempotent by construction (INSERT OR IGNORE on the
 * (ticket_id, login) PK / an unconditional DELETE), because the design's picker
 * toggles with no confirm step and may fire twice.
 */
export async function toggle_assignee(ctx: TenantContext, number: number, login: string, on: boolean): Promise<void> {
  const { id } = await getTicketRow(ctx, number);
  const handle = await requireMember(ctx, login);
  if (on) {
    await run(ctx, `INSERT OR IGNORE INTO ticket_assignees (org_id, ticket_id, login) VALUES (?, ?, ?)`, ctx.orgId, id, handle);
  } else {
    await run(ctx, `DELETE FROM ticket_assignees WHERE ticket_id = ? AND login = ? AND org_id = ?`, id, handle, ctx.orgId);
  }
  await touch(ctx, id, nowIso());
  await routeAi(ctx, { type: "ticket_changed", ticketId: id, people: on ? [] : [handle] });
}

/** Attach one linked-work reference, parsed by the SHARED parser the SPA also uses. */
export async function add_ticket_link(ctx: TenantContext, number: number, raw: string, by: string): Promise<number> {
  const { id } = await getTicketRow(ctx, number);
  const who = await requireMember(ctx, by);
  const link = await requireParsedLink(ctx, raw);
  const now = nowIso();
  const res = await run(
    ctx,
    `INSERT INTO ticket_links (org_id, ticket_id, url, kind, label, meta, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ctx.orgId, id, link.url, link.kind, link.label, link.meta, who, now
  );
  await touch(ctx, id, now);
  return res.meta.last_row_id as number;
}

/**
 * Detach one linked-work reference. A hard delete: a link is a pointer, not a
 * record, and `ticket_events` audits status moves only (adding one writes no
 * event either). The link must belong to THIS ticket — a link id from another
 * ticket is the same 404 as an unknown one, so the route cannot reach across.
 *
 * THE LOCK (0032): a `locked` link — the GitHub issue a mirrored ticket was
 * sourced from — is refused with `forbidden` and left in place. This function is
 * the ONLY delete path for ticket links (there is deliberately no DB trigger:
 * the test harness truncates ticket_links), so keep it the only one. The DELETE
 * repeats `locked = 0`, so even a lock set between the read and the write holds.
 */
export async function remove_ticket_link(ctx: TenantContext, number: number, linkId: number): Promise<void> {
  const { id } = await getTicketRow(ctx, number);
  const link = await first<{ locked: number }>(
    ctx, `SELECT locked FROM ticket_links WHERE id = ? AND ticket_id = ? AND org_id = ?`, linkId, id, ctx.orgId);
  if (!link) throw new TicketError("not_found", `no such link on ticket ${number}: ${linkId}`);
  if (link.locked) throw new TicketError("forbidden", "this is the GitHub issue the ticket mirrors — its link cannot be removed");
  const res = await run(ctx, `DELETE FROM ticket_links WHERE id = ? AND ticket_id = ? AND org_id = ? AND locked = 0`, linkId, id, ctx.orgId);
  if (!res.meta.changes) throw new TicketError("forbidden", "this link is locked");
  await touch(ctx, id, nowIso());
}

/**
 * Edit a ticket's title and/or body — native AND mirrored tickets alike: a
 * mirrored ticket's title and body are seeded from the issue at import and are
 * Trov's from then on (the mirror never writes them again). A patch that
 * changes neither is `bad_request`; a title must survive trimming. No history
 * row — `ticket_events` audits status moves only. The tickets_fts_au trigger
 * re-indexes the new text.
 */
export async function edit_ticket(ctx: TenantContext, number: number, patch: TicketEdit, actor: string): Promise<void> {
  const t = await getTicketRow(ctx, number);
  const id = t.id;
  await requireMember(ctx, actor);
  const title = patch.title !== undefined ? patch.title.trim() : undefined;
  if (title !== undefined && !title) throw new TicketError("bad_request", "title is empty");
  if (title === undefined && patch.body === undefined) throw new TicketError("bad_request", "nothing to edit: pass title and/or body");
  await run(ctx, `UPDATE tickets SET title = ?, body = ?, updated_at = ? WHERE id = ? AND org_id = ?`,
    title ?? t.title, patch.body ?? t.body, nowIso(), id, ctx.orgId);
}

/**
 * Set a ticket's category and/or priority after it was filed — today ONLY Trov's suggestion Accept reaches it
 * (`ticket.category` / `ticket.priority`, src/ai/jobs/accept.ts), as the person who pressed it. Not an MCP tool.
 * A value outside the vocabulary, or a patch that sets neither, is `bad_request`; setting what the ticket already
 * has writes nothing. No history row — `ticket_events` audits status moves only.
 */
export async function set_ticket_classification(
  ctx: TenantContext, number: number, patch: { category?: TicketCategory; priority?: TicketPriority }, actor: string,
): Promise<void> {
  const t = await getTicketRow(ctx, number);
  await requireMember(ctx, actor);
  if (patch.category === undefined && patch.priority === undefined) throw new TicketError("bad_request", "nothing to set: pass category and/or priority");
  if (patch.category !== undefined && !(TICKET_CATEGORIES as readonly string[]).includes(patch.category)) throw new TicketError("bad_request", `unknown category: ${patch.category}`);
  if (patch.priority !== undefined && !(TICKET_PRIORITIES as readonly string[]).includes(patch.priority)) throw new TicketError("bad_request", `unknown priority: ${patch.priority}`);
  const category = patch.category ?? t.category;
  const priority = patch.priority ?? t.priority;
  if (category === t.category && priority === t.priority) return;
  await run(ctx, `UPDATE tickets SET category = ?, priority = ?, updated_at = ? WHERE id = ? AND org_id = ?`, category, priority, nowIso(), t.id, ctx.orgId);
}

/** Move a ticket into a sprint, or back to the backlog (`null`). */
export async function set_ticket_sprint(ctx: TenantContext, number: number, sprintId: number | null): Promise<void> {
  const { id, sprint_id: was } = await getTicketRow(ctx, number);
  if (sprintId !== null) await requireSprint(ctx, sprintId);
  const now = nowIso();
  await run(ctx, `UPDATE tickets SET sprint_id = ?, updated_at = ? WHERE id = ? AND org_id = ?`, sprintId, now, id, ctx.orgId);
  await routeAi(ctx, { type: "ticket_changed", ticketId: id, sprints: [was] });
}

/**
 * Nest ticket NUMBER `childNumber` under ticket NUMBER `parentNumber` (`parent_id` stores the
 * parent's row id). Tickets nest EXACTLY ONE level, so these
 * rejections guard the write (plus the degenerate self-parent):
 *   - the parent itself has a parent      → that would be level two
 *   - the child already has a parent      → it is already nested somewhere
 *   - the child is done/declined          → closed work is not re-filed under a parent
 *   - the parent is done/declined         → closed work takes no new sub-tickets
 *   - the child has children of its own   → it is a parent, and would become level two
 * Every rejection leaves the database untouched, and the UPDATE re-checks them all (a race is a 409 too).
 */
export async function set_ticket_parent(ctx: TenantContext, parentNumber: number, childNumber: number): Promise<void> {
  const parent = await getTicketRow(ctx, parentNumber);
  const child = await getTicketRow(ctx, childNumber);

  if (parent.id === child.id) throw new TicketError("conflict", "a ticket cannot be its own sub-ticket");
  if (parent.parent_id !== null) throw new TicketError("conflict", "tickets nest one level: this ticket already has a parent");
  if (child.parent_id !== null) throw new TicketError("conflict", "that ticket already has a parent");
  if (child.status === "done" || child.status === "declined") throw new TicketError("conflict", "that ticket is closed");
  if (parent.status === "done" || parent.status === "declined") throw new TicketError("conflict", "a closed ticket cannot take sub-tickets");
  const kids = await first<{ n: number }>(ctx, `SELECT COUNT(*) AS n FROM tickets WHERE parent_id = ? AND org_id = ?`, child.id, ctx.orgId);
  if ((kids?.n ?? 0) > 0) throw new TicketError("conflict", "that ticket has sub-tickets of its own");

  // The checks above say WHY; the write re-checks every rule in its own WHERE (compare-and-set), so a nesting or a
  // close that landed since cannot slip through — then it is a 409 and nothing is written. The parent's sub-ticket
  // count changed, so it is a write on the parent too — only when the nesting took (`changes()`).
  const now = nowIso();
  const [res] = await batch(ctx, [
    stmt(ctx,
      `UPDATE tickets SET parent_id = ?1, updated_at = ?2
        WHERE id = ?3 AND org_id = ?4 AND parent_id IS NULL AND status NOT IN ('done', 'declined')
          AND NOT EXISTS (SELECT 1 FROM tickets k WHERE k.org_id = ?4 AND k.parent_id = ?3)
          AND EXISTS (SELECT 1 FROM tickets p WHERE p.org_id = ?4 AND p.id = ?1 AND p.parent_id IS NULL AND p.status NOT IN ('done', 'declined'))`,
      parent.id, now, child.id, ctx.orgId),
    stmt(ctx, `UPDATE tickets SET updated_at = ? WHERE id = ? AND org_id = ? AND changes() > 0`, now, parent.id, ctx.orgId),
  ]);
  if (!res.meta.changes) throw new TicketError("conflict", "one of these tickets changed meanwhile — reload and try again");
}

/** Append one comment. The body is trimmed and must survive it (min 1 char). */
export async function add_ticket_comment(ctx: TenantContext, number: number, body: string, author: string): Promise<number> {
  const { id } = await getTicketRow(ctx, number);
  const who = await requireMember(ctx, author);
  const text = body.trim();
  if (!text) throw new TicketError("bad_request", "comment body is empty");
  const now = nowIso();
  const res = await run(
    ctx,
    `INSERT INTO ticket_comments (org_id, ticket_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)`,
    ctx.orgId, id, who, text, now
  );
  await touch(ctx, id, now);
  return res.meta.last_row_id as number;
}

/**
 * Delete a ticket — a HARD delete, one `db.batch`, open to any signed-in member
 * (like `delete_sprint`). Only a NATIVE ticket: a ticket mirrored from a GitHub
 * issue (`source = 'github'`) is refused with 403, because the issue is still
 * there and the mirror would only re-create it on the next delivery or Sync.
 * Its assignees, links, comments and history go with it; its sub-tickets are
 * detached (top-level again, never deleted); an artifact linked to it keeps the
 * page and loses only the link. The number is never reissued (the org's counter
 * only moves forward), and `tickets_fts_ad` drops the search row. The `id` it
 * returns is the deleted ticket's NUMBER.
 */
export async function delete_ticket(ctx: TenantContext, number: number): Promise<{ id: number; title: string; detached: number }> {
  const t = await getTicketRow(ctx, number);
  const id = t.id;
  if (t.source === "github") {
    throw new TicketError("forbidden", "this ticket mirrors a GitHub issue — close the issue on GitHub instead");
  }
  const now = nowIso();
  const [detached] = await batch(ctx, [
    stmt(ctx, `UPDATE tickets SET parent_id = NULL, updated_at = ? WHERE parent_id = ? AND org_id = ?`, now, id, ctx.orgId),
    stmt(ctx, `DELETE FROM ticket_assignees WHERE ticket_id = ? AND org_id = ?`, id, ctx.orgId),
    stmt(ctx, `DELETE FROM ticket_links WHERE ticket_id = ? AND org_id = ?`, id, ctx.orgId),
    stmt(ctx, `DELETE FROM ticket_comments WHERE ticket_id = ? AND org_id = ?`, id, ctx.orgId),
    stmt(ctx, `DELETE FROM ticket_events WHERE ticket_id = ? AND org_id = ?`, id, ctx.orgId),
    stmt(ctx, `DELETE FROM artifact_links WHERE target_type = 'ticket' AND target_ref = ? AND org_id = ?`, String(number), ctx.orgId), // the ref is the NUMBER
    stmt(ctx, `DELETE FROM tickets WHERE id = ? AND org_id = ? AND source = 'canopy'`, id, ctx.orgId),
  ]);
  return { id: number, title: t.title, detached: detached.meta.changes ?? 0 };
}
