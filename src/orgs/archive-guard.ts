// What an ARCHIVED organization refuses (0094_org_archive; docs/architecture/organizations.md › 5b. Archiving) —
// the rule as a pure function, so src/routes.ts' one middleware (`archiveGuard`) can hold it with no query and no
// import of ./archive.ts (which reaches billing through src/deletion/).
//
// Archived means READ-ONLY: every member still reads everything, and every write under `/api/o/:slug` is refused.
// "Write" is the METHOD, not a list of routes — a route added later is refused by default, never let through by
// being forgotten. Only what its OWNER needs to get out of the state passes:
//   · `POST /restore`  — bring it back (the point of archiving);
//   · `POST /archive`  — pressed again; the core answers the stamp that already stands;
//   · `POST /delete`   — an archived org can still be deleted for good (its preview, `GET /deletion`, is a read).
// Everything else writes nothing: no docs, tickets, feed, settings, members, invitations or integrations. Its agents
// never reach a route at all — a bearer call resolves no tenant for an archived org (src/data/context.ts).

/** The methods that change something. GET and HEAD read; OPTIONS is a preflight. */
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** The three writes an archived org still takes, as the path after `/api/o/:slug`. */
const ALLOWED: ReadonlyArray<readonly [method: string, path: RegExp]> = [
  ["POST", /^\/restore$/],
  ["POST", /^\/archive$/],
  ["POST", /^\/delete$/],
];

/** Is this request a write that an ARCHIVED org refuses? `suffix` is the path after `/api/o/:slug`. */
export const archivedWriteRefused = (method: string, suffix: string): boolean =>
  WRITE_METHODS.has(method.toUpperCase()) && !ALLOWED.some(([m, re]) => m === method.toUpperCase() && re.test(suffix));

/** What a refused write is answered — the one body, so every screen reads the same sentence. */
export const ARCHIVED_REFUSAL = {
  error: "archived",
  message: "This organization is archived, so it is read-only. An owner can restore it in Org settings › General, and everything carries on where it left off.",
} as const;
