-- event-repo-default.read.sql: READ ONLY. Run this first, and again after the write.
--
-- WHAT IT IS FOR. Until the capture fix (oss/fix-event-repo), `ingestEvent`, `ingestRepoEvent`, `storePrSummary`
-- and `storeIssueSummary` wrote no `repo`, so every captured row took the column DEFAULT of
-- migrations/0042_organizations: 'SaplingLearn/sapling'. The weekly digest, the session digests, the repo state and
-- the brief filter on the org's PRIMARY repo, so an org whose primary repo is anything else sees none of its own
-- PRs. This file counts those rows, per org and per table. The companion event-repo-default.write.sql re-files them
-- under the org's primary repo. NOT a migration: nothing runs it automatically. The owner runs both by hand.
--
-- HOW TO RUN (the owner, by hand, after reviewing both files):
--   pnpm exec wrangler d1 execute DB --remote --file scripts/maintenance/event-repo-default.read.sql
--   (on a copy first if you like: --local, or --env preview for trov-preview)
--
-- WHICH ORGS ARE "ELIGIBLE" (the write touches only these, and every condition is repeated there):
--   * not org_saplinglearn (its rows really are SaplingLearn/sapling's: 0042 copied them in under that name);
--   * has a primary repo, and it is not SaplingLearn/sapling (any case);
--   * does not have SaplingLearn/sapling connected at all, primary or not. An org that tracks it as a second repo
--     may hold rows that really are Sapling's, and the default cannot say which: it is reported below as
--     `ambiguous`, left alone, and needs a person to decide.
--
-- Columns of the first result, one row per org with any default row:
--   status          eligible | ambiguous (tracks SaplingLearn/sapling) | no_primary (no repo to re-file under) | sapling
--   *_default       rows still under 'SaplingLearn/sapling'
--   events_foreign  default events whose own snapshot URL names ANOTHER repo (the write leaves these alone)
--   *_dupe          default rows whose key ALSO exists under the primary already (captured again after the fix
--                   deployed): the write leaves these too; see the optional section at the end of the write file.

SELECT
  o.id AS org_id,
  o.slug,
  (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = o.id AND r.is_primary = 1) AS primary_repo,
  CASE
    WHEN o.id = 'org_saplinglearn' THEN 'sapling'
    WHEN NOT EXISTS (SELECT 1 FROM org_repos r WHERE r.org_id = o.id AND r.is_primary = 1) THEN 'no_primary'
    WHEN EXISTS (SELECT 1 FROM org_repos x WHERE x.org_id = o.id AND lower(x.repo_full_name) = 'saplinglearn/sapling') THEN 'ambiguous'
    ELSE 'eligible'
  END AS status,
  (SELECT COUNT(*) FROM events e WHERE e.org_id = o.id AND e.repo = 'SaplingLearn/sapling') AS events_default,
  (SELECT COUNT(*) FROM events e WHERE e.org_id = o.id AND e.repo = 'SaplingLearn/sapling'
      AND CASE WHEN json_valid(e.raw) THEN COALESCE(json_extract(e.raw, '$.pr.html_url'), json_extract(e.raw, '$.issue.html_url')) END IS NOT NULL
      AND substr(lower(CASE WHEN json_valid(e.raw) THEN COALESCE(json_extract(e.raw, '$.pr.html_url'), json_extract(e.raw, '$.issue.html_url')) END), 1,
                 length('https://github.com/' || (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = o.id AND r.is_primary = 1) || '/'))
          IS NOT lower('https://github.com/' || (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = o.id AND r.is_primary = 1) || '/')) AS events_foreign,
  (SELECT COUNT(*) FROM events e WHERE e.org_id = o.id AND e.repo = 'SaplingLearn/sapling'
      AND EXISTS (SELECT 1 FROM events d WHERE d.org_id = o.id AND d.semantic_key = e.semantic_key AND d.repo <> e.repo
                    AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = o.id AND r.is_primary = 1))) AS events_dupe,
  (SELECT COUNT(*) FROM pr_summaries s WHERE s.org_id = o.id AND s.repo = 'SaplingLearn/sapling') AS pr_summaries_default,
  (SELECT COUNT(*) FROM pr_summaries s WHERE s.org_id = o.id AND s.repo = 'SaplingLearn/sapling'
      AND EXISTS (SELECT 1 FROM pr_summaries d WHERE d.org_id = o.id AND d.semantic_key = s.semantic_key AND d.repo <> s.repo
                    AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = o.id AND r.is_primary = 1))) AS pr_summaries_dupe,
  (SELECT COUNT(*) FROM issue_summaries s WHERE s.org_id = o.id AND s.repo = 'SaplingLearn/sapling') AS issue_summaries_default,
  (SELECT COUNT(*) FROM issue_summaries s WHERE s.org_id = o.id AND s.repo = 'SaplingLearn/sapling'
      AND EXISTS (SELECT 1 FROM issue_summaries d WHERE d.org_id = o.id AND d.issue_number = s.issue_number AND d.repo <> s.repo
                    AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = o.id AND r.is_primary = 1))) AS issue_summaries_dupe,
  (SELECT COUNT(*) FROM repo_events v WHERE v.org_id = o.id AND v.repo = 'SaplingLearn/sapling') AS repo_events_default,
  (SELECT COUNT(*) FROM repo_events v WHERE v.org_id = o.id AND v.repo = 'SaplingLearn/sapling'
      AND EXISTS (SELECT 1 FROM repo_events d WHERE d.org_id = o.id AND d.semantic_key = v.semantic_key AND d.repo <> v.repo
                    AND d.repo = (SELECT r.repo_full_name FROM org_repos r WHERE r.org_id = o.id AND r.is_primary = 1))) AS repo_events_dupe
FROM orgs o
WHERE EXISTS (SELECT 1 FROM events e WHERE e.org_id = o.id AND e.repo = 'SaplingLearn/sapling')
   OR EXISTS (SELECT 1 FROM pr_summaries s WHERE s.org_id = o.id AND s.repo = 'SaplingLearn/sapling')
   OR EXISTS (SELECT 1 FROM issue_summaries s WHERE s.org_id = o.id AND s.repo = 'SaplingLearn/sapling')
   OR EXISTS (SELECT 1 FROM repo_events v WHERE v.org_id = o.id AND v.repo = 'SaplingLearn/sapling')
ORDER BY status, o.slug;
