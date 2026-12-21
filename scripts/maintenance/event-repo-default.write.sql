-- event-repo-default.write.sql: re-files captured rows that still hold the `repo` column DEFAULT
-- ('SaplingLearn/sapling', migrations/0042_organizations) under their org's PRIMARY repo. Read
-- event-repo-default.read.sql's header first: it says why, and which orgs are eligible.
--
-- NOT A MIGRATION, ON PURPOSE: a migration runs on production at the next deploy, unreviewed against the data.
-- The OWNER runs this by hand, once, after reviewing it and the read file's counts:
--
--   1. Deploy the capture fix first (so nothing new lands under the default).
--   2. pnpm exec wrangler d1 execute DB --remote --file scripts/maintenance/event-repo-default.read.sql
--      Check the `eligible` rows are the orgs you expect, and look at any `ambiguous` / `no_primary` ones.
--   3. Optional, and recommended: a backup first.
--        pnpm exec wrangler d1 time-travel info trov      (note the bookmark; restore with `time-travel restore`)
--   4. pnpm exec wrangler d1 execute DB --remote --file scripts/maintenance/event-repo-default.write.sql
--   5. Run the read file again: every `eligible` org's *_default should now be 0, apart from its
--      events_foreign and *_dupe rows, which this file leaves alone by design.
--
-- IDEMPOTENT: every statement touches only rows still under the default, so a second run changes nothing (or
-- only what was captured under the default since). It never touches org_saplinglearn, an org without a primary
-- repo, or an org that has SaplingLearn/sapling connected in any form.
--
-- PER TABLE, a row moves only when, in addition:
--   events           its own snapshot (raw $.pr.html_url / $.issue.html_url) names no repo, or names the primary;
--                    and no row of the same key is already under the primary (a re-capture after the fix).
--   pr_summaries     its event is (now) under the primary, and no summary of that key is there already. This
--                    keeps the (org_id, repo, semantic_key) foreign key to `events` whole.
--   issue_summaries  the org has an `issue` event for that number under the primary, and no summary is there.
--   repo_events      its `url`, when a github.com one, names the primary; no row of that key is there already.
--
-- `pr_summaries` references `events` on (org_id, repo, semantic_key), so the parent and the child move in one
-- transaction with the check deferred to its end (as migrations/0042 and 0033 do).

PRAGMA defer_foreign_keys = true;

UPDATE events
   SET repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = events.org_id AND r.is_primary = 1)
 WHERE repo = 'SaplingLearn/sapling'
   AND org_id <> 'org_saplinglearn'
   AND EXISTS (SELECT 1 FROM org_repos r WHERE r.org_id = events.org_id AND r.is_primary = 1 AND lower(r.repo_full_name) <> 'saplinglearn/sapling')
   AND NOT EXISTS (SELECT 1 FROM org_repos x WHERE x.org_id = events.org_id AND lower(x.repo_full_name) = 'saplinglearn/sapling')
   AND (CASE WHEN json_valid(raw) THEN COALESCE(json_extract(raw, '$.pr.html_url'), json_extract(raw, '$.issue.html_url')) END IS NULL
        OR substr(lower(CASE WHEN json_valid(raw) THEN COALESCE(json_extract(raw, '$.pr.html_url'), json_extract(raw, '$.issue.html_url')) END), 1,
                  length('https://github.com/' || (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = events.org_id AND r.is_primary = 1) || '/'))
           = lower('https://github.com/' || (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = events.org_id AND r.is_primary = 1) || '/'))
   AND NOT EXISTS (SELECT 1 FROM events d WHERE d.org_id = events.org_id AND d.semantic_key = events.semantic_key
                     AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = events.org_id AND r.is_primary = 1));

UPDATE pr_summaries
   SET repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = pr_summaries.org_id AND r.is_primary = 1)
 WHERE repo = 'SaplingLearn/sapling'
   AND org_id <> 'org_saplinglearn'
   AND EXISTS (SELECT 1 FROM org_repos r WHERE r.org_id = pr_summaries.org_id AND r.is_primary = 1 AND lower(r.repo_full_name) <> 'saplinglearn/sapling')
   AND NOT EXISTS (SELECT 1 FROM org_repos x WHERE x.org_id = pr_summaries.org_id AND lower(x.repo_full_name) = 'saplinglearn/sapling')
   AND EXISTS (SELECT 1 FROM events e WHERE e.org_id = pr_summaries.org_id AND e.semantic_key = pr_summaries.semantic_key
                 AND e.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = pr_summaries.org_id AND r.is_primary = 1))
   AND NOT EXISTS (SELECT 1 FROM pr_summaries d WHERE d.org_id = pr_summaries.org_id AND d.semantic_key = pr_summaries.semantic_key
                     AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = pr_summaries.org_id AND r.is_primary = 1));

UPDATE issue_summaries
   SET repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = issue_summaries.org_id AND r.is_primary = 1)
 WHERE repo = 'SaplingLearn/sapling'
   AND org_id <> 'org_saplinglearn'
   AND EXISTS (SELECT 1 FROM org_repos r WHERE r.org_id = issue_summaries.org_id AND r.is_primary = 1 AND lower(r.repo_full_name) <> 'saplinglearn/sapling')
   AND NOT EXISTS (SELECT 1 FROM org_repos x WHERE x.org_id = issue_summaries.org_id AND lower(x.repo_full_name) = 'saplinglearn/sapling')
   AND EXISTS (SELECT 1 FROM events e WHERE e.org_id = issue_summaries.org_id AND e.event_type = 'issue' AND e.ref_number = issue_summaries.issue_number
                 AND e.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = issue_summaries.org_id AND r.is_primary = 1))
   AND NOT EXISTS (SELECT 1 FROM issue_summaries d WHERE d.org_id = issue_summaries.org_id AND d.issue_number = issue_summaries.issue_number
                     AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = issue_summaries.org_id AND r.is_primary = 1));

UPDATE repo_events
   SET repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = repo_events.org_id AND r.is_primary = 1)
 WHERE repo = 'SaplingLearn/sapling'
   AND org_id <> 'org_saplinglearn'
   AND EXISTS (SELECT 1 FROM org_repos r WHERE r.org_id = repo_events.org_id AND r.is_primary = 1 AND lower(r.repo_full_name) <> 'saplinglearn/sapling')
   AND NOT EXISTS (SELECT 1 FROM org_repos x WHERE x.org_id = repo_events.org_id AND lower(x.repo_full_name) = 'saplinglearn/sapling')
   AND (url IS NULL OR lower(url) NOT LIKE 'https://github.com/%'
        OR substr(lower(url), 1, length('https://github.com/' || (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = repo_events.org_id AND r.is_primary = 1) || '/'))
           = lower('https://github.com/' || (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = repo_events.org_id AND r.is_primary = 1) || '/'))
   AND NOT EXISTS (SELECT 1 FROM repo_events d WHERE d.org_id = repo_events.org_id AND d.semantic_key = repo_events.semantic_key
                     AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = repo_events.org_id AND r.is_primary = 1));

PRAGMA defer_foreign_keys = false;

-- OPTIONAL, NOT RUN: the `*_dupe` rows the read file counts. Each is the SAME captured fact (same org, same
-- semantic key) as a row already under the primary, written again after the fix deployed; readers that do not
-- filter by repo (the theme list, My Work) can show such a PR twice. Deleting the default copy loses nothing the
-- primary row does not hold, but it IS a delete: uncomment only after reading the read file's counts, and run
-- the read file again first. The child summary goes before its event (the foreign key).
--
-- DELETE FROM pr_summaries
--  WHERE repo = 'SaplingLearn/sapling' AND org_id <> 'org_saplinglearn'
--    AND NOT EXISTS (SELECT 1 FROM org_repos x WHERE x.org_id = pr_summaries.org_id AND lower(x.repo_full_name) = 'saplinglearn/sapling')
--    AND EXISTS (SELECT 1 FROM events d WHERE d.org_id = pr_summaries.org_id AND d.semantic_key = pr_summaries.semantic_key
--                  AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = pr_summaries.org_id AND r.is_primary = 1));
-- DELETE FROM events
--  WHERE repo = 'SaplingLearn/sapling' AND org_id <> 'org_saplinglearn'
--    AND NOT EXISTS (SELECT 1 FROM org_repos x WHERE x.org_id = events.org_id AND lower(x.repo_full_name) = 'saplinglearn/sapling')
--    AND NOT EXISTS (SELECT 1 FROM pr_summaries s WHERE s.org_id = events.org_id AND s.repo = events.repo AND s.semantic_key = events.semantic_key)
--    AND EXISTS (SELECT 1 FROM events d WHERE d.org_id = events.org_id AND d.semantic_key = events.semantic_key
--                  AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = events.org_id AND r.is_primary = 1));
-- DELETE FROM repo_events
--  WHERE repo = 'SaplingLearn/sapling' AND org_id <> 'org_saplinglearn'
--    AND NOT EXISTS (SELECT 1 FROM org_repos x WHERE x.org_id = repo_events.org_id AND lower(x.repo_full_name) = 'saplinglearn/sapling')
--    AND EXISTS (SELECT 1 FROM repo_events d WHERE d.org_id = repo_events.org_id AND d.semantic_key = repo_events.semantic_key
--                  AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = repo_events.org_id AND r.is_primary = 1));
