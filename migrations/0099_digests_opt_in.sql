-- 0099_digests_opt_in: the daily and weekly digest e-mails become OPT-IN (docs/architecture/notifications.md › Off by
-- default). Nobody gets one unless they, or their org's admin after this, turn it on.
--
--   notification_policy     every org's default cadence → 'off'. A person's OWN choice (`notification_prefs`) is not
--                           touched: whoever picked daily or weekly themselves keeps it.
--   persons.digests_notice  1 = tell this person once, when they next open Trov, that digests are now off by default.
--                           Set for everyone who could have been getting them; a new person starts at 0.
--   platform_settings       the operator's own switches (Platform › Email): one row per switch that was ever moved.
--                           `email_digests` = 'off' stops every digest everywhere; no row = on. GLOBAL, no org_id;
--                           `updated_by` is a person handle (HANDLE_COLUMNS).
--
-- Safe beside the Worker from before it: 'off' is a cadence it already knows, and it reads neither new column nor table.
--
-- ROLLBACK (by hand; an org default an admin had changed before this is not recorded, so it returns to the built-in one):
--   UPDATE notification_policy SET default_cadence = CASE WHEN kind IN ('week_recap', 'roadmap_plan') THEN 'weekly' ELSE 'daily' END;
--   ALTER TABLE persons DROP COLUMN digests_notice;
--   DROP TABLE IF EXISTS platform_settings;
--   DELETE FROM d1_migrations WHERE name = '0099_digests_opt_in.sql';
CREATE TABLE IF NOT EXISTS platform_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL COLLATE NOCASE
);
ALTER TABLE persons ADD COLUMN digests_notice INTEGER NOT NULL DEFAULT 0;
UPDATE persons SET digests_notice = 1
 WHERE email_unsubscribed = 0 AND email IS NOT NULL AND email != '' AND handle NOT IN ('github-webhook', 'trov');
UPDATE notification_policy SET default_cadence = 'off';
