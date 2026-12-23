-- 0101_getting_started: Home's Getting started list (shared/getting-started-core.ts, src/tools/getting-started.ts;
-- docs/architecture/organizations.md › Getting started on Home). Its steps are DERIVED from what Trov already stores;
-- only two facts about a person in an organization were not stored anywhere. ADDITIVE:
--   · memberships.getting_started_dismissed_at — when this member closed the list; NULL = it shows until it is done.
--   · memberships.first_verdict_at — when this member first gave a verdict in Review (promote, ratify, publish, reject,
--     approve an import). Written from now on by the confirm routes (src/routes.ts); never backfilled, since who gave an
--     old verdict was not recorded.
-- Everyone who is ALREADY a member counts as having closed it: the list is for people who are new, and they can open it
-- again from the Help menu. No new table, no handle column.
--
-- Safe beside the Worker from before it, which reads neither column.
-- ROLLBACK (by hand): ALTER TABLE memberships DROP COLUMN getting_started_dismissed_at;
--   ALTER TABLE memberships DROP COLUMN first_verdict_at; DELETE FROM d1_migrations WHERE name = '0101_getting_started.sql';
ALTER TABLE memberships ADD COLUMN getting_started_dismissed_at TEXT;
ALTER TABLE memberships ADD COLUMN first_verdict_at TEXT;
UPDATE memberships SET getting_started_dismissed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
