-- 0094_org_archive: ARCHIVING an organization (docs/architecture/organizations.md › 5b. Archiving). An owner puts
-- their own organization away without deleting it: everything in it stays readable to its members, every write is
-- refused, its agents are cut off, and it leaves the org switcher. It is reversible by the same owner (Restore).
-- Suspension (0042_organizations `suspended_at`) is the superadmin's and hides the org altogether; archiving is the
-- owner's and keeps it readable. The two are independent columns and a suspended org answers 404 whatever this says.
-- ADDITIVE:
--   · orgs.archived_at — NULL: the organization is live. A timestamp: it is archived, from that moment. Reads for its
--     members carry on; every cookie write under /api/o/:slug is 409 `archived` (src/routes.ts `archiveGuard`), its
--     bearer tokens and connected apps resolve nothing (src/data/bearer.ts, via `orgActive`), its invitations are
--     neither offered nor acceptable, and the background jobs and digests skip it (src/platform/jobs.ts).
--   · orgs.archived_by — the owner who archived it; a handle (HANDLE_COLUMNS, so a rename rewrites it).
-- Restore clears both. Nothing is deleted either way, and no other organization is touched.
-- Rollback by hand (the old Worker never reads the columns, so they may also simply stay):
--   ALTER TABLE orgs DROP COLUMN archived_at; ALTER TABLE orgs DROP COLUMN archived_by;
-- then DELETE FROM d1_migrations WHERE name = '0094_org_archive.sql'.
ALTER TABLE orgs ADD COLUMN archived_at TEXT;
ALTER TABLE orgs ADD COLUMN archived_by TEXT;
