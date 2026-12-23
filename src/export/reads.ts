// What an organization's export READS (docs/architecture/organizations.md › 9. Exporting an organization). A TENANT
// module: every statement names `org_id`, bound from the owner's own context, and every one takes a PAGE — keyset
// paging, never an OFFSET and never a whole table.
//
// THE COLUMNS ARE A LIST. `EXPORT_COLUMNS` names, per table, every column an export may hold, and the statements below
// select from it (`cols`), so a column a later migration adds is not exported until someone puts it here. Nothing in it
// is a credential, a token, a hash, a session id or a row id the product shows as a per-org number.
// test/export.test.ts holds the list to the schema; ./tables.ts says why every other table is left out.
//
// WHO MAY SEE WHAT is not decided here: each statement uses the rule the screens already use — `VISIBLE_SQL`
// (artifacts), `HANDOFF_BOXES_SQL` (handoffs), `inLibrary` plus a space's Archived pages (docs), "not rejected"
// (decisions, `list_adrs`), "not deleted" (prompts). Projects and people come from their own readers (./build.ts).
//
// A PAGE IS BOUNDED BY BYTES as well as rows. Bodies run from a line to D1's 2 MB row, so a page of N rows has no safe
// size: the inner select reads only LENGTHS for up to WINDOW rows, a running sum keeps the ones that fit in PAGE_CHARS
// (always at least one), and only those rows' text is read.
import { all, type TenantContext } from "../data/sql";
import { inLibrary } from "../tools/spaces";
import { HANDOFF_BOXES_SQL } from "../tools/handoffs";
import { VISIBLE_SQL } from "../tools/artifacts";

export const EXPORT_COLUMNS = {
  docs: ["slug", "title", "space", "section", "parent_slug", "body", "current_version", "updated_at", "updated_by", "owner", "archived_at", "archived_by"],
  doc_versions: ["slug", "version", "status", "change_kind", "base_version", "summary", "confidence", "created_at", "created_by", "promoted_at", "import_path", "body"],
  doc_spaces: ["slug", "name", "description", "created_at", "created_by", "archived_at", "archived_by"],
  doc_space_owners: ["space_slug", "handle"],
  doc_images: ["sha256", "content_type", "size_bytes"],
  adrs: ["id", "title", "status", "context", "decision", "rationale", "confidence", "created_at", "created_by"],
  feed: ["id", "author", "origin", "subject", "summary", "brief", "body", "artifacts", "importance", "created_at"],
  entry_tags: ["tag"],
  org_tags: ["name", "description", "color", "starter", "created_at", "retired_at", "merged_into"],
  tickets: ["number", "title", "body", "category", "priority", "status", "requester", "created_at", "updated_at", "source", "source_ref", "source_author"],
  ticket_assignees: ["login"],
  ticket_comments: ["author", "body", "created_at"],
  ticket_links: ["url", "kind", "label", "meta", "created_by", "created_at"],
  ticket_events: ["actor", "from_status", "to_status", "created_at"],
  sprints: ["id", "title", "summary", "description", "status", "phase", "dates", "start_date", "target_date", "urgency", "lead", "domain", "github_ref", "created_at", "created_by", "updated_at", "completed_at"],
  sprint_resources: ["url", "kind", "label", "meta"],
  sprint_progress: ["closed", "total", "computed_at"],
  plan: ["narrative", "current_version", "updated_at", "updated_by"],
  plan_versions: ["version", "narrative", "sprints_json", "created_at", "created_by"],
  handoffs: ["number", "sender", "recipient", "status", "body", "context", "prompt_title", "prompt_body", "created_at", "claimed_at", "claimed_by", "expires_at"],
  prompts: ["slug", "title", "description", "tags", "author", "current_version", "created_at", "updated_at", "use_count", "last_used_at"],
  prompt_versions: ["version", "status", "author", "summary", "body", "created_at"],
  artifact_pages: ["slug", "title", "kind", "area", "repo", "author_id", "status", "visibility", "current_version", "ratified_version", "ratified_by", "ratified_at", "created_at", "updated_at", "published_at"],
  artifact_versions: ["version_no", "summary", "size_bytes", "content_type", "sha256", "filename", "created_by", "created_at", "content"],
  artifact_links: ["target_type", "target_ref", "created_by", "created_at"],
} as const;
export type ExportTable = keyof typeof EXPORT_COLUMNS;
type Row<T extends ExportTable> = Record<(typeof EXPORT_COLUMNS)[T][number], string | number | null>;

/** A table's listed columns for a SELECT, less `except` (a body read by its own page). */
const cols = <T extends ExportTable>(table: T, alias: string, ...except: string[]): string =>
  (EXPORT_COLUMNS[table] as readonly string[]).filter((c) => !except.includes(c)).map((c) => `${alias}.${c}`).join(", ");

/** One page, and whether another follows. `at` on a row is its keyset position; the caller strips what it does not write. */
export interface ExportPage<R> { rows: R[]; more: boolean }

/** Rows a page of short rows holds. */
const ROWS = 500;
/** Rows whose lengths a page of long rows looks at… */
const WINDOW = 90;
/** …and the characters of text it then reads: at most this, plus one row (2 MB, D1's own row limit). */
const PAGE_CHARS = 1_500_000;

/** The running sum over `w(k, a, b, len)`, ordered by (a, b): what a page's outer select joins. */
const FITS = `s AS (SELECT k, a, b, SUM(len) OVER (ORDER BY a, b) - len AS before, COUNT(*) OVER () AS n FROM w)`;
const FIT = `s.before < ${PAGE_CHARS}`;

const short = <R>(rows: R[]): ExportPage<R> => ({ rows, more: rows.length === ROWS });
function long<R extends object>(rows: R[]): ExportPage<R> {
  const n = (rows[0] as { n?: number } | undefined)?.n ?? 0;
  return { rows, more: rows.length > 0 && (n === WINDOW || rows.length < n) };
}

/** An item's tags as a JSON array, in the row's own statement. */
const tagsOf = (type: "doc" | "adr" | "feed" | "artifact", alias: string, ref: string): string =>
  `(SELECT json_group_array(e.tag) FROM entry_tags e WHERE e.org_id = ${alias}.org_id AND e.entry_type = '${type}' AND e.entry_id = ${ref}) AS tags`;

// ── docs ─────────────────────────────────────────────────────────────────────

/** A page someone can open in the Library: in it, or on its space's list of Archived pages. */
const DOC_OPEN = `(d.archived_at IS NOT NULL OR (${inLibrary("d")}))`;

export type DocMeta = Omit<Row<"docs">, "body" | "updated_at"> & { slug: string; space: string; title: string; parent_slug: string | null; archived_at: string | null; current_version: number; tree_rank: number | null; updated_at: string | null; tags: string };
export const exportDocs = async (ctx: TenantContext, after: string): Promise<ExportPage<DocMeta>> => short(await all<DocMeta>(ctx,
  `SELECT ${cols("docs", "d", "body")}, d.tree_rank, ${tagsOf("doc", "d", "d.slug")}
     FROM docs d WHERE d.org_id = ? AND d.slug > ? AND ${DOC_OPEN} ORDER BY d.slug LIMIT ${ROWS}`, ctx.orgId, after));

/** The live text of every approved page, in slug order. */
export const exportDocBodies = async (ctx: TenantContext, after: string): Promise<ExportPage<{ slug: string; body: string }>> => long(await all(ctx,
  `WITH w AS (SELECT d.slug AS k, d.slug AS a, 0 AS b, LENGTH(d.body) AS len FROM docs d
               WHERE d.org_id = ? AND d.slug > ? AND d.current_version > 0 AND ${DOC_OPEN} ORDER BY d.slug LIMIT ${WINDOW}), ${FITS}
   SELECT d.slug, d.body, s.n FROM s JOIN docs d ON d.org_id = ? AND d.slug = s.k WHERE ${FIT} ORDER BY s.a`, ctx.orgId, after, ctx.orgId));

export type DocVersion = Row<"doc_versions"> & { slug: string; version: number; body: string };
export const exportDocVersions = async (ctx: TenantContext, after: readonly [string, number]): Promise<ExportPage<DocVersion>> => long(await all(ctx,
  `WITH w AS (SELECT v.id AS k, v.slug AS a, v.version AS b, LENGTH(v.body) AS len FROM doc_versions v
               WHERE v.org_id = ? AND (v.slug, v.version) > (?, ?) ORDER BY v.slug, v.version LIMIT ${WINDOW}), ${FITS}
   SELECT ${cols("doc_versions", "v")}, s.n FROM s JOIN doc_versions v ON v.id = s.k AND v.org_id = ? WHERE ${FIT} ORDER BY s.a, s.b`,
  ctx.orgId, after[0], after[1], ctx.orgId));

export const exportSpaces = async (ctx: TenantContext, after: string): Promise<ExportPage<Row<"doc_spaces"> & { slug: string; owners: string }>> => short(await all(ctx,
  `SELECT ${cols("doc_spaces", "s")}, (SELECT json_group_array(o.handle) FROM doc_space_owners o WHERE o.org_id = s.org_id AND o.space_slug = s.slug) AS owners
     FROM doc_spaces s WHERE s.org_id = ? AND s.slug > ? ORDER BY s.slug LIMIT ${ROWS}`, ctx.orgId, after));

export interface DocImage { sha256: string; content_type: string; size_bytes: number }
export const exportDocImages = async (ctx: TenantContext, after: string): Promise<ExportPage<DocImage>> => short(await all<DocImage>(ctx,
  `SELECT ${cols("doc_images", "i")} FROM doc_images i WHERE i.org_id = ? AND i.sha256 > ? ORDER BY i.sha256 LIMIT ${ROWS}`, ctx.orgId, after));

// ── decisions, the feed, tags ────────────────────────────────────────────────

export const exportDecisions = async (ctx: TenantContext, after: number): Promise<ExportPage<Row<"adrs"> & { id: number; tags: string }>> => long(await all(ctx,
  `WITH w AS (SELECT r.id AS k, r.id AS a, 0 AS b, LENGTH(COALESCE(r.context, '') || COALESCE(r.decision, '') || COALESCE(r.rationale, '')) AS len
                FROM adrs r WHERE r.org_id = ? AND r.id > ? AND r.status != 'rejected' ORDER BY r.id LIMIT ${WINDOW}), ${FITS}
   SELECT ${cols("adrs", "r")}, ${tagsOf("adr", "r", "CAST(r.id AS TEXT)")}, s.n
     FROM s JOIN adrs r ON r.id = s.k AND r.org_id = ? WHERE ${FIT} ORDER BY s.a`, ctx.orgId, after, ctx.orgId));

/** Newest first: if an export has to stop, it is the oldest entries that are missing. */
export const exportFeed = async (ctx: TenantContext, before: number): Promise<ExportPage<Row<"feed"> & { id: number; tags: string }>> => long(await all(ctx,
  `WITH w AS (SELECT f.id AS k, -f.id AS a, 0 AS b, LENGTH(f.summary) + LENGTH(COALESCE(f.body, '')) + LENGTH(COALESCE(f.artifacts, '')) AS len
                FROM feed f WHERE f.org_id = ? AND f.id < ? ORDER BY f.id DESC LIMIT ${WINDOW}), ${FITS}
   SELECT ${cols("feed", "f")}, ${tagsOf("feed", "f", "CAST(f.id AS TEXT)")}, s.n
     FROM s JOIN feed f ON f.id = s.k AND f.org_id = ? WHERE ${FIT} ORDER BY s.a`, ctx.orgId, before, ctx.orgId));

export const exportTags = async (ctx: TenantContext, after: string): Promise<ExportPage<Row<"org_tags"> & { name: string }>> => short(await all(ctx,
  `SELECT ${cols("org_tags", "t")} FROM org_tags t WHERE t.org_id = ? AND t.name > ? ORDER BY t.name LIMIT ${ROWS}`, ctx.orgId, after));

// ── tickets ──────────────────────────────────────────────────────────────────
// Four lists hang off a ticket. Each is its own cursor in (ticket, row) order, read beside the tickets' and merged by
// the caller (./build.ts `Groups`), so a page of tickets never has to hold every comment on them.

/** `ticket_id` is a row id: what the lists below are merged on. It is never written; `number` is the ticket's id. */
export type TicketRow = Row<"tickets"> & { ticket_id: number; number: number; parent: number | null; sprint: number | null; sprint_title: string | null };
export const exportTickets = async (ctx: TenantContext, after: number): Promise<ExportPage<TicketRow>> => long(await all(ctx,
  `WITH w AS (SELECT t.id AS k, t.id AS a, 0 AS b, LENGTH(COALESCE(t.body, '')) AS len FROM tickets t WHERE t.org_id = ? AND t.id > ? ORDER BY t.id LIMIT ${WINDOW}), ${FITS}
   SELECT t.id AS ticket_id, ${cols("tickets", "t")}, up.number AS parent, sp.id AS sprint, sp.title AS sprint_title, s.n
     FROM s JOIN tickets t ON t.id = s.k AND t.org_id = ?
     LEFT JOIN tickets up ON up.id = t.parent_id AND up.org_id = t.org_id
     LEFT JOIN sprints sp ON sp.id = t.sprint_id AND sp.org_id = t.org_id
    WHERE ${FIT} ORDER BY s.a`, ctx.orgId, after, ctx.orgId));

/** A row of a list that hangs off something, with where it is in the cursor: (`parent_key`, `row_key`). */
export type ChildRow<T extends ExportTable> = Row<T> & { parent_key: number; row_key: number };
type At = readonly [number, number];

export const exportTicketComments = async (ctx: TenantContext, after: At): Promise<ExportPage<ChildRow<"ticket_comments">>> => long(await all(ctx,
  `WITH w AS (SELECT c.id AS k, c.ticket_id AS a, c.id AS b, LENGTH(c.body) AS len FROM ticket_comments c
               WHERE c.org_id = ? AND (c.ticket_id, c.id) > (?, ?) ORDER BY c.ticket_id, c.id LIMIT ${WINDOW}), ${FITS}
   SELECT ${cols("ticket_comments", "c")}, s.a AS parent_key, s.b AS row_key, s.n FROM s JOIN ticket_comments c ON c.id = s.k AND c.org_id = ? WHERE ${FIT} ORDER BY s.a, s.b`,
  ctx.orgId, after[0], after[1], ctx.orgId));

export const exportTicketLinks = async (ctx: TenantContext, after: At): Promise<ExportPage<ChildRow<"ticket_links">>> => short(await all(ctx,
  `SELECT ${cols("ticket_links", "l")}, l.ticket_id AS parent_key, l.id AS row_key FROM ticket_links l
    WHERE l.org_id = ? AND (l.ticket_id, l.id) > (?, ?) ORDER BY l.ticket_id, l.id LIMIT ${ROWS}`, ctx.orgId, after[0], after[1]));

export const exportTicketEvents = async (ctx: TenantContext, after: At): Promise<ExportPage<ChildRow<"ticket_events">>> => short(await all(ctx,
  `SELECT ${cols("ticket_events", "v")}, v.ticket_id AS parent_key, v.id AS row_key FROM ticket_events v
    WHERE v.org_id = ? AND (v.ticket_id, v.id) > (?, ?) ORDER BY v.ticket_id, v.id LIMIT ${ROWS}`, ctx.orgId, after[0], after[1]));

export const exportTicketAssignees = async (ctx: TenantContext, after: At): Promise<ExportPage<ChildRow<"ticket_assignees">>> => short(await all(ctx,
  `SELECT ${cols("ticket_assignees", "a")}, a.ticket_id AS parent_key, a.rowid AS row_key FROM ticket_assignees a
    WHERE a.org_id = ? AND (a.ticket_id, a.rowid) > (?, ?) ORDER BY a.ticket_id, a.rowid LIMIT ${ROWS}`, ctx.orgId, after[0], after[1]));

// ── sprints and the roadmap ──────────────────────────────────────────────────

/** `issues_*`: the GitHub issue counts Trov cached for the sprint, null when it follows none. */
export type SprintRow = Row<"sprints"> & { id: number; issues_closed: number | null; issues_total: number | null; issues_computed_at: string | null };
export const exportSprints = async (ctx: TenantContext, after: number): Promise<ExportPage<SprintRow>> => long(await all(ctx,
  `WITH w AS (SELECT x.id AS k, x.id AS a, 0 AS b, LENGTH(COALESCE(x.description, '')) + LENGTH(COALESCE(x.summary, '')) AS len
                FROM sprints x WHERE x.org_id = ? AND x.id > ? ORDER BY x.id LIMIT ${WINDOW}), ${FITS}
   SELECT ${cols("sprints", "x")}, g.closed AS issues_closed, g.total AS issues_total, g.computed_at AS issues_computed_at, s.n
     FROM s JOIN sprints x ON x.id = s.k AND x.org_id = ? LEFT JOIN sprint_progress g ON g.sprint_id = x.id AND g.org_id = x.org_id
    WHERE ${FIT} ORDER BY s.a`, ctx.orgId, after, ctx.orgId));

export const exportSprintResources = async (ctx: TenantContext, after: At): Promise<ExportPage<ChildRow<"sprint_resources">>> => short(await all(ctx,
  `SELECT ${cols("sprint_resources", "r")}, r.sprint_id AS parent_key, r.id AS row_key FROM sprint_resources r
    WHERE r.org_id = ? AND (r.sprint_id, r.id) > (?, ?) ORDER BY r.sprint_id, r.id LIMIT ${ROWS}`, ctx.orgId, after[0], after[1]));

export const exportPlan = async (ctx: TenantContext): Promise<Row<"plan"> | null> =>
  (await all<Row<"plan">>(ctx, `SELECT ${cols("plan", "p")} FROM plan p WHERE p.org_id = ?`, ctx.orgId))[0] ?? null;

export const exportPlanVersions = async (ctx: TenantContext, after: number): Promise<ExportPage<Row<"plan_versions"> & { version: number; sprints_json: string | null }>> => long(await all(ctx,
  `WITH w AS (SELECT v.version AS k, v.version AS a, 0 AS b, LENGTH(COALESCE(v.narrative, '')) + LENGTH(COALESCE(v.sprints_json, '')) AS len
                FROM plan_versions v WHERE v.org_id = ? AND v.version > ? ORDER BY v.version LIMIT ${WINDOW}), ${FITS}
   SELECT ${cols("plan_versions", "v")}, s.n FROM s JOIN plan_versions v ON v.version = s.k AND v.org_id = ? WHERE ${FIT} ORDER BY s.a`, ctx.orgId, after, ctx.orgId));

// ── handoffs and prompts ─────────────────────────────────────────────────────

/** The handoffs in `viewer`'s own boxes (`?1`, as `HANDOFF_BOXES_SQL` names them). */
export const exportHandoffs = async (ctx: TenantContext, viewer: string, after: number): Promise<ExportPage<Row<"handoffs"> & { number: number }>> => long(await all(ctx,
  `WITH w AS (SELECT number AS k, number AS a, 0 AS b, LENGTH(body) + LENGTH(COALESCE(prompt_body, '')) + LENGTH(COALESCE(context, '')) AS len
                FROM handoffs WHERE org_id = ?2 AND number > ?3 AND ${HANDOFF_BOXES_SQL} ORDER BY number LIMIT ${WINDOW}), ${FITS}
   SELECT ${cols("handoffs", "h")}, s.n FROM s JOIN handoffs h ON h.number = s.k AND h.org_id = ?2 WHERE ${FIT} ORDER BY s.a`, viewer, ctx.orgId, after));

export const exportPrompts = async (ctx: TenantContext, after: string): Promise<ExportPage<Row<"prompts"> & { slug: string }>> => short(await all(ctx,
  `SELECT ${cols("prompts", "p")} FROM prompts p WHERE p.org_id = ? AND p.slug > ? AND p.deleted_at IS NULL ORDER BY p.slug LIMIT ${ROWS}`, ctx.orgId, after));

export type PromptVersionRow = Row<"prompt_versions"> & { parent_key: string; version: number };
export const exportPromptVersions = async (ctx: TenantContext, after: readonly [string, number]): Promise<ExportPage<PromptVersionRow>> => long(await all(ctx,
  `WITH w AS (SELECT v.slug AS k, v.slug AS a, v.version AS b, LENGTH(v.body) AS len
                FROM prompt_versions v JOIN prompts p ON p.org_id = v.org_id AND p.slug = v.slug AND p.deleted_at IS NULL
               WHERE v.org_id = ? AND (v.slug, v.version) > (?, ?) ORDER BY v.slug, v.version LIMIT ${WINDOW}), ${FITS}
   SELECT ${cols("prompt_versions", "v")}, s.a AS parent_key, s.n FROM s JOIN prompt_versions v ON v.slug = s.a AND v.version = s.b AND v.org_id = ? WHERE ${FIT} ORDER BY s.a, s.b`,
  ctx.orgId, after[0], after[1], ctx.orgId));

// ── artifacts ────────────────────────────────────────────────────────────────

/** The pages `viewer` can open: `VISIBLE_SQL`, and an upload that landed. */
const PAGE_OPEN = `p.current_version > 0 AND ${VISIBLE_SQL}`;

/** `page_id` and `project_id` are row ids, for the merge and for the project's slug; neither is written. */
export type ArtifactPageRow = Row<"artifact_pages"> & { page_id: number; project_id: number | null; slug: string; kind: string; tags: string };
export const exportArtifacts = async (ctx: TenantContext, viewer: string, after: number): Promise<ExportPage<ArtifactPageRow>> => short(await all(ctx,
  `SELECT p.id AS page_id, p.project_id, ${cols("artifact_pages", "p")}, ${tagsOf("artifact", "p", "p.slug")}
     FROM artifact_pages p WHERE p.org_id = ? AND p.id > ? AND ${PAGE_OPEN} ORDER BY p.id LIMIT ${ROWS}`, ctx.orgId, after, viewer));

export const exportArtifactLinks = async (ctx: TenantContext, viewer: string, after: At): Promise<ExportPage<ChildRow<"artifact_links">>> => short(await all(ctx,
  `SELECT ${cols("artifact_links", "l")}, l.page_id AS parent_key, l.rowid AS row_key
     FROM artifact_links l JOIN artifact_pages p ON p.id = l.page_id AND p.org_id = l.org_id
    WHERE l.org_id = ? AND (l.page_id, l.rowid) > (?, ?) AND ${PAGE_OPEN} ORDER BY l.page_id, l.rowid LIMIT ${ROWS}`, ctx.orgId, after[0], after[1], viewer));

export type ArtifactVersionMeta = Omit<ChildRow<"artifact_versions">, "content"> & { version_no: number; content_type: string; filename: string | null };
export const exportArtifactVersions = async (ctx: TenantContext, viewer: string, after: At): Promise<ExportPage<ArtifactVersionMeta>> => short(await all(ctx,
  `SELECT ${cols("artifact_versions", "v", "content")}, v.page_id AS parent_key, v.version_no AS row_key
     FROM artifact_versions v JOIN artifact_pages p ON p.id = v.page_id AND p.org_id = v.org_id
    WHERE v.org_id = ? AND (v.page_id, v.version_no) > (?, ?) AND ${PAGE_OPEN} ORDER BY v.page_id, v.version_no LIMIT ${ROWS}`, ctx.orgId, after[0], after[1], viewer));

/** One version's file: its text, or (never written) where its bytes are. */
export interface ArtifactFileRow { version_id: number; page_id: number; version_no: number; content_type: string; filename: string | null; size_bytes: number }

/** The TEXT versions, newest first: with `current`, each page's version now; without, the ones before it. */
export const exportArtifactTexts = async (ctx: TenantContext, viewer: string, current: boolean, before: number): Promise<ExportPage<ArtifactFileRow & { content: string }>> => long(await all(ctx,
  `WITH w AS (SELECT v.id AS k, -v.id AS a, 0 AS b, LENGTH(v.content) AS len
                FROM artifact_versions v JOIN artifact_pages p ON p.id = v.page_id AND p.org_id = v.org_id
               WHERE v.org_id = ? AND v.id < ? AND v.content IS NOT NULL AND (v.version_no = p.current_version) = ? AND ${PAGE_OPEN} ORDER BY v.id DESC LIMIT ${WINDOW}), ${FITS}
   SELECT v.id AS version_id, v.page_id, v.version_no, v.content_type, v.filename, v.size_bytes, v.content, s.n
     FROM s JOIN artifact_versions v ON v.id = s.k AND v.org_id = ? WHERE ${FIT} ORDER BY s.a`, ctx.orgId, before, current ? 1 : 0, viewer, ctx.orgId));

/** The versions whose bytes are in R2, in the same two passes. */
export const exportArtifactFiles = async (ctx: TenantContext, viewer: string, current: boolean, before: number): Promise<ExportPage<ArtifactFileRow & { r2_key: string }>> => short(await all(ctx,
  `SELECT v.id AS version_id, v.page_id, v.version_no, v.content_type, v.filename, v.size_bytes, v.r2_key
     FROM artifact_versions v JOIN artifact_pages p ON p.id = v.page_id AND p.org_id = v.org_id
    WHERE v.org_id = ? AND v.id < ? AND v.r2_key IS NOT NULL AND (v.version_no = p.current_version) = ? AND ${PAGE_OPEN} ORDER BY v.id DESC LIMIT ${ROWS}`,
  ctx.orgId, before, current ? 1 : 0, viewer));

/** Of these artifact slugs, the ones `viewer` can open (a project's pins name artifacts by slug). One read: the slugs
 *  travel as one JSON value. */
export const visibleArtifactSlugs = async (ctx: TenantContext, viewer: string, slugs: readonly string[]): Promise<Set<string>> =>
  slugs.length === 0 ? new Set() : new Set((await all<{ slug: string }>(ctx,
    `SELECT p.slug FROM artifact_pages p WHERE p.org_id = ? AND p.slug IN (SELECT value FROM json_each(?)) AND ${PAGE_OPEN}`, ctx.orgId, JSON.stringify(slugs), viewer)).map((r) => r.slug));

/** Every pin of these projects (ids the caller already found openable), oldest first. */
export const exportProjectPins = async (ctx: TenantContext, projectIds: readonly number[]): Promise<{ project_id: number; ref: string; added_by: string; added_at: string }[]> =>
  projectIds.length === 0 ? [] : all(ctx,
    `SELECT n.project_id, n.ref, n.added_by, n.added_at FROM project_pins n WHERE n.org_id = ? AND n.project_id IN (SELECT value FROM json_each(?)) ORDER BY n.project_id, n.id`,
    ctx.orgId, JSON.stringify(projectIds));
