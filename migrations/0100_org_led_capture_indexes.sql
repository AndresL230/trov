-- 0100_org_led_capture_indexes: the captured rows' indexes lead with the ORGANIZATION (docs/architecture/data-layer.md ›
-- A trip's own cost is its query plan). 0042_organizations put org_id on repo_events, but its indexes still began with
-- `kind`, so every org's Repo dashboard (and Home, which reads it) walked EVERY org's rows of that kind: a brand-new
-- Sample workspace read as many rows as the busiest organization has. Each index below is the old one with org_id in
-- front. idx_repo_events_kind_at stays: the cross-org retention sweep (src/platform/sweeps.ts pruneRepoCapture) names
-- no org and needs it.
--
-- The new indexes are built BEFORE the old ones go, so no read is without one. Additive for the Worker already running:
-- no table, column or row changes. Undo by hand: the four DROPs' CREATEs are in 0097_no_tenant_defaults; then drop the
-- five made here, and DELETE FROM d1_migrations WHERE name = '0100_org_led_capture_indexes.sql'.
CREATE INDEX IF NOT EXISTS idx_repo_events_org_kind_at     ON repo_events(org_id, kind, occurred_at);
CREATE INDEX IF NOT EXISTS idx_repo_events_org_kind_number ON repo_events(org_id, kind, number, occurred_at);
CREATE INDEX IF NOT EXISTS idx_repo_events_org_kind_sha    ON repo_events(org_id, kind, sha);
CREATE INDEX IF NOT EXISTS idx_repo_events_org_kind_ref    ON repo_events(org_id, kind, ref, occurred_at);
CREATE INDEX IF NOT EXISTS idx_repo_events_org_deploys     ON repo_events(org_id, kind, env, part, occurred_at);
DROP INDEX IF EXISTS idx_repo_events_kind_number;
DROP INDEX IF EXISTS idx_repo_events_kind_sha;
DROP INDEX IF EXISTS idx_repo_events_kind_ref;
DROP INDEX IF EXISTS idx_repo_events_deploys;
