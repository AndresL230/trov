-- 0098_self_host_sharing: what a self-hosted instance may tell trov.dev (docs/architecture/self-host-sharing.md).
--
--   instance_identity   on the SELF-HOSTED side: one row, this instance's random id and when it last pinged. Made the
--                       first time something is sent, so an instance that shares nothing never has an id.
--   instance_pings      on TROV.DEV: one row per instance that opted in. A random id, a version and two times: no IP
--                       address, no host name, no count. Self-reported and unverified.
--   support_reports     + from_instance (trov.dev: which instance forwarded it; `contact_email` is then its operator's
--                       address, or '' when it gave none, since a row must have exactly one sender) and
--                       forward_status / forward_at (self-hosted: what became of the copy sent to trov.dev).
--
-- All GLOBAL (platform data, src/data/platform-sql.ts): none has an `org_id`, none holds a person's handle.
-- ADDITIVE ONLY: two new tables and three nullable columns; a Worker from before it keeps working.
-- (0097 is taken by an open pull request.)
--
-- ROLLBACK (by hand):
--   DROP TABLE IF EXISTS instance_identity;
--   DROP INDEX IF EXISTS idx_instance_pings_seen;
--   DROP TABLE IF EXISTS instance_pings;
--   ALTER TABLE support_reports DROP COLUMN from_instance;
--   ALTER TABLE support_reports DROP COLUMN forward_status;
--   ALTER TABLE support_reports DROP COLUMN forward_at;
--   DELETE FROM d1_migrations WHERE name = '0098_self_host_sharing.sql';
CREATE TABLE IF NOT EXISTS instance_identity (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  instance_id  TEXT NOT NULL,
  last_ping_at TEXT
);
CREATE TABLE IF NOT EXISTS instance_pings (
  instance_id   TEXT PRIMARY KEY,
  version       TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_instance_pings_seen ON instance_pings(last_seen_at);
ALTER TABLE support_reports ADD COLUMN from_instance TEXT;
ALTER TABLE support_reports ADD COLUMN forward_status TEXT;
ALTER TABLE support_reports ADD COLUMN forward_at TEXT;
