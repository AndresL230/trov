// An organization's ARCHIVE (0094_org_archive `orgs.archived_at`; docs/architecture/organizations.md › 5b.
// Archiving): its OWNER puts it away (src/orgs/archive.ts `archiveOrg`) without deleting anything. From then on
// its members still READ everything in it — that is what tells archiving apart from suspension (./suspension.ts),
// which answers 404 — but nothing in it can be written: every cookie write under /api/o/:slug is 409 `archived`
// (src/routes.ts `archiveGuard`), its bearer tokens and connected apps resolve nothing, its invitations are neither
// offered nor acceptable, and the background jobs and digests skip it. Restore clears it.
//
// Every statement that asks says it with the ONE fragment below, as suspension does. A fragment, not a query: this
// module reaches no database (D1 stays inside the other src/data/ files).
import { orgLive } from "./suspension";

/** SQL, true while the org is NOT archived. `alias` is the `orgs` row's alias in the statement (`o`), or none
 *  when the statement reads `orgs` unaliased. */
export const orgNotArchived = (alias?: string): string => `${alias ? `${alias}.` : ""}archived_at IS NULL`;

/** SQL, true while the org IS archived — the negation of `orgNotArchived`, for a statement that reports it. */
export const orgArchived = (alias?: string): string => `${alias ? `${alias}.` : ""}archived_at IS NOT NULL`;

/** SQL, true while the org is WORKING: neither suspended nor archived. What a bearer connection may act in, what
 *  an invitation may be accepted into, and what a background job or digest touches. A read that backs a member's
 *  screen does NOT use this — an archived org is still read — it uses `orgLive` alone. */
export const orgActive = (alias?: string): string => `${orgLive(alias)} AND ${orgNotArchived(alias)}`;
