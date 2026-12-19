-- scripts/self-host/clean-seed.sql: remove the SaplingLearn seed from a FRESH self-hosted database.
--
-- WHY: migrations/0042_organizations.sql (and 0056_org_tags.sql) were written for trov.dev, whose first org was
-- SaplingLearn. Applied to an empty database they still create `org_saplinglearn` ("SaplingLearn", Enterprise) with
-- the SaplingLearn/sapling repo, two environments at saplinglearn.com (Railway ids included), starter spaces, tags,
-- counters, settings, and four `identity_tasks` rows naming the Sapling team's GitHub logins (from the 0012 `people`
-- seed). Nobody is a member of that org on a fresh install, but it is active, so the 10-minute repo cron would ping
-- its saplinglearn.com health URLs (src/platform/jobs.ts listEnvUnits). This file deletes all of it.
--
-- WHY NOT A MIGRATION: production (trov.dev) has applied every file in migrations/ and its org_saplinglearn is a real,
-- in-use org. D1 tracks migrations by file name, so a new migration would run on production at the next deploy.
-- This file is never applied by `wrangler d1 migrations apply`. A self-hoster's setup runs it on purpose:
--
--   pnpm exec wrangler d1 execute DB --remote --file scripts/self-host/clean-seed.sql -c wrangler.self-host.toml
--
-- !!! ALWAYS pass `-c wrangler.self-host.toml`. Without it, wrangler reads wrangler.toml, which is trov.dev's own
-- !!! config: in the owner's checkout the command above, minus `-c`, runs against PRODUCTION's database. The guards
-- !!! below should make that a no-op, but never rely on them for that.
--
-- Run it right after the first `wrangler d1 migrations apply DB`, before the first deploy or sign-in. (`--local`
-- instead of `--remote` cleans a local copy.)
--
-- SAFETY: step 1 is the ONLY statement that looks at the data. It marks org_saplinglearn for removal (sets
-- `created_by` to 'clean-seed') only on a database nobody has ever signed in to (no row in `identities` at all,
-- whatever org) and only when the org is an untouched seed: still created by 'migration', no membership, no
-- invite, no doc, no feed entry, no ticket, no token or OAuth grant, no billing checkout and no gift code used
-- on it. On trov.dev, or any database where someone has signed in, joined or written to that org, step 1
-- matches nothing and every later statement deletes nothing. Every later statement deletes only rows of an org
-- whose `created_by` is 'clean-seed', and the org row itself goes last.
--
-- IDEMPOTENT: re-running it is a no-op once the org is gone. If a run stops part way, the mark stays and the
-- next run finishes the job.
--
-- NOT NEEDED HERE: the superadmin seed in 0042 (`platform_admins` for handles andres / andresl230) inserts
-- nothing on a fresh database, because no person exists when 0042 runs. The 0012 `people` table was dropped
-- by 0023. Both are checked by test/self-host.clean-seed.test.ts.
--
-- MAINTENANCE: step 2 lists every table with an `org_id` column (except the step 1 guard tables, which are empty
-- for the org when it is marked, and FTS indexes, which their triggers keep). Children come before the tables
-- their foreign keys point at. test/self-host.clean-seed.test.ts fails when a new migration adds an org table
-- that is missing here.

-- Step 1: mark the seed org, only on a database nobody has signed in to, and only if the org is untouched.
UPDATE orgs SET created_by = 'clean-seed'
 WHERE id = 'org_saplinglearn' AND slug = 'saplinglearn' AND created_by = 'migration'
   AND NOT EXISTS (SELECT 1 FROM identities)
   AND NOT EXISTS (SELECT 1 FROM memberships WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM org_invites WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM docs WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM feed WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM tickets WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM mcp_tokens WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM oauth_grants WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM oauth_codes WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM billing_checkouts WHERE for_org = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM org_grants WHERE used_org = orgs.id);

-- Step 2: delete the marked org's rows, children first.
DELETE FROM adrs WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM agent_link_notes WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ai_dirty WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ai_feedback WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ai_sessions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ai_suggestions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM artifact_links WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM artifact_upload_tokens WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM artifact_versions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ask_flags WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM chat_actions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM chat_artifacts WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM chat_messages WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM chat_thread_people WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM commit_paths WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM digest_highlights WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM doc_image_upload_tokens WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM doc_images WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM doc_imports WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM doc_links WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM doc_space_owners WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM doc_spaces WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM doc_versions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM entry_tags WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM handoff_upload_tokens WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM handoffs WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM hosting_deploys WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM hosting_poll_state WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM identity_tasks WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM issue_summaries WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM library_prefs WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM needs_triage WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM notification_outbox WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM notification_outbox_bodies WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM notification_person_prefs WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM notification_policy WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM notification_prefs WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM notification_settings WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM oauth_grant_orgs WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_admin_audit WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_ai_settings WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_audit WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_counters WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_environment_parts WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_github_installation_repos WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_hosting_connections WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_insights WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_integration_config WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_login_map WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_repos WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_sandboxes WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_secrets WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_tag_runs WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_tag_suggestions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_tags WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_usage_daily WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM person_ask_settings WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM person_brief WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM plan WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM plan_versions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM pr_file_reads WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM pr_files WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM pr_summaries WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM pr_themes WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM processed_items WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM project_members WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM project_pins WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM prompt_versions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM releases WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_app_suggestions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_apps WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_events WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_metrics WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_scans WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_settings WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_snapshots WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_state WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_theme_captions WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM repo_themes WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM resource_capacities WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM resource_holds WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM sandbox_events WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM sandbox_profiles WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM sandbox_reservations WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM sandbox_usage_daily WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM sprint_progress WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM sprint_resources WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM sync_runs WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ticket_assignees WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ticket_comments WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ticket_events WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM ticket_links WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM agent_links WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM artifact_pages WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM chat_threads WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM events WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_environments WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_github_installations WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM org_keys WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM projects WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM prompts WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');
DELETE FROM sprints WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed');

-- Step 3: the org itself, last.
DELETE FROM orgs WHERE id = 'org_saplinglearn' AND created_by = 'clean-seed';
