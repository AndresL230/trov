import type { ReviewRequests, ReviewPromptRequest, ReviewArtifactRequest } from "@shared/review";
import { type TenantContext, all } from "../data/sql";
import { VISIBLE_SQL } from "./artifacts";

/** How much of a staged prompt's body the reading pane shows. */
const EXCERPT_CHARS = 1200;

/**
 * Review's other two kinds, newest first (`GET /proposals/requests`). D1 only; the caller degrades a failure
 * (503 `{ error }`). Each list's WHERE clause is the one `sidebarBadges` counts (src/tools/badges.ts), and
 * `test/badges.routes.test.ts` holds each count to its list's length.
 *
 * - **Prompts**: a live prompt whose CURRENT version is staged. Publishing is open to every signed-in member
 *   (`POST /prompts/:slug/publish`), so every member reads the same list.
 * - **Artifacts**, for THIS viewer: published, the upload landed, not deleted, and readable by them (`VISIBLE_SQL`:
 *   the org's, or their own private page) — exactly the pages `ratify` accepts from them, so nobody is shown (or
 *   counted) a page they cannot ratify.
 */
export async function listReviewRequests(ctx: TenantContext, viewer: string): Promise<ReviewRequests> {
  const o = ctx.orgId;
  const [prompts, artifacts] = await Promise.all([
    all<ReviewPromptRequest>(ctx,
      `SELECT p.slug AS slug, p.title AS title, v.version AS version, v.author AS author, v.summary AS summary,
              v.created_at AS created_at, substr(v.body, 1, ${EXCERPT_CHARS}) AS excerpt
         FROM prompts p
         JOIN prompt_versions v ON v.slug = p.slug AND v.version = p.current_version AND v.org_id = ?
        WHERE p.org_id = ? AND p.deleted_at IS NULL AND v.status = 'staged'
        ORDER BY v.created_at DESC, p.slug ASC`, o, o),
    all<ReviewArtifactRequest>(ctx,
      `SELECT p.slug AS slug, p.title AS title, p.kind AS kind, p.area AS area, p.current_version AS version,
              v.created_by AS author, v.summary AS summary, COALESCE(p.published_at, p.updated_at) AS at
         FROM artifact_pages p
         JOIN artifact_versions v ON v.page_id = p.id AND v.version_no = p.current_version AND v.org_id = ?
        WHERE p.org_id = ? AND p.current_version > 0 AND p.status = 'published' AND ${VISIBLE_SQL}
        ORDER BY COALESCE(p.published_at, p.updated_at) DESC, p.id DESC`, o, o, viewer),
  ]);
  return { prompts, artifacts };
}
