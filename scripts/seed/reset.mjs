// Canonical data-table reset for Trov, shared by the test harness
// (test/apply-migrations.ts) and the dev seed loader. FK-safe delete order;
// re-seeds the people identity map. When a migration adds a data table, add
// its DELETE here.
export const RESET_STATEMENTS = [
  // Multitenancy (0042_organizations): the org platform tables clear FIRST — memberships, invites and the
  // attribution map reference persons, every org_* table references orgs. The two SEED orgs are kept; any org a
  // test created is removed once its rows are gone (the per-org singletons are trimmed further down).
  // The two seed orgs exist from the first statement on (the rows below that name them reference orgs): on a fresh
  // database there are none, since 0097_no_tenant_defaults removes the untouched one 0042 seeds. Their name, slug and
  // plan are set further down.
  "INSERT OR IGNORE INTO orgs (id, slug, name, created_at, created_by, plan, plan_source) VALUES ('org_saplinglearn', 'mossgrove', 'Mossgrove', '2026-10-06T00:00:00.000Z', 'migration', 'enterprise', 'granted'), ('org_b', 'acme', 'Acme', '2026-10-06T00:00:00.000Z', 'migration', 'enterprise', 'granted')",
  // Plans and grants (0044_plans): grants reference orgs (`used_org`), so they clear before any org goes;
  // the two seed orgs go back to what the migration made of every existing org — Enterprise, granted.
  "DELETE FROM org_grants",
  // Billing (0045_billing): a checkout may name the org it renews (`for_org`), so these clear before any org goes.
  "DELETE FROM billing_checkouts",
  "DELETE FROM billing_subscriptions",
  "DELETE FROM billing_events",
  "DELETE FROM platform_outbox_bodies",
  // Support reports (0049_support_reports): a global table — no FK in or out.
  "DELETE FROM support_reports",
  "UPDATE orgs SET plan = 'enterprise', plan_overrides = '{}', plan_source = 'granted', plan_status = 'active', plan_period_end = NULL, billing_customer_id = NULL, billing_subscription_id = NULL, plan_changed_at = NULL, plan_changed_by = NULL, plan_gift_until = NULL, ai_automation = 1, ai_chat_auto = 1, ai_chat_github = 0, sandbox_members_act = 1, sandbox_public = 0",
  "DELETE FROM abuse_counters",
  // Sync GitHub runs (0046_sync_runs) reference orgs.
  "DELETE FROM sync_runs",
  // AI (0055_ai): suggestions and "Wrong?" reference orgs.
  "DELETE FROM ai_suggestions",
  "DELETE FROM ai_feedback",
  // AI (0058_ai_dirty): the router's stale scopes reference orgs.
  "DELETE FROM ai_dirty",
  // AI (0064_repo_themes): the repo themes, each PR's theme and the captions.
  "DELETE FROM pr_themes",
  "DELETE FROM repo_theme_captions",
  "DELETE FROM repo_themes",
  // AI (0061_ai_digests, 0062_repo_state): the session digests' bookkeeping and the written repo states.
  "DELETE FROM ai_sessions",
  "DELETE FROM repo_state",
  // AI (0063_person_brief): each member's brief references orgs.
  "DELETE FROM person_brief",
  // AI (0065_org_insights): the org rollup's sprint notes and plan drift reference orgs.
  "DELETE FROM org_insights",
  // AI (0059_ai_batches): the pass's open Message Batches — platform tables, no org_id (requests first).
  "DELETE FROM ai_batch_requests",
  "DELETE FROM ai_batches",
  // Projects (0086_projects): pins and members reference their project (threads and artifacts only name it).
  "DELETE FROM project_pins",
  "DELETE FROM project_members",
  "DELETE FROM projects",
  // Sandboxes (0089_sandboxes): which Daytona sandboxes are each org's.
  "DELETE FROM org_sandboxes",
  "DELETE FROM sandbox_events",
  "DELETE FROM sandbox_profiles",
  "DELETE FROM sandbox_usage_daily", // 0091_sandbox_costs: what Daytona billed each sandbox, per day
  "DELETE FROM sandbox_account_daily", // 0091_sandbox_costs: the whole Daytona account's bill, per day (no org)
  "DELETE FROM sandbox_reservations", // 0092_sandbox_reservations: the slot of a sandbox_create waiting for Daytona
  // Ask Trov (0066_ask): cards, attachment links and messages hang off threads (chat_fts follows its messages by trigger).
  "DELETE FROM chat_thread_people", // 0077_ask_people_sharing: who a thread is shared with by name
  "DELETE FROM chat_actions",
  "DELETE FROM chat_artifacts",
  "DELETE FROM chat_messages",
  "DELETE FROM chat_fts",
  "DELETE FROM chat_threads",
  "DELETE FROM person_ask_settings",
  "DELETE FROM ask_flags",
  "DELETE FROM org_usage_daily",
  "DELETE FROM org_admin_audit",
  "UPDATE orgs SET suspended_at = NULL, suspended_by = NULL, logo_sha = NULL, logo_source = NULL, logo_by = NULL, logo_from = NULL, logo_at = NULL",
  "DELETE FROM org_audit",
  // Hosting (0057_hosting_providers): parts reference org_environments, so they go before it.
  "DELETE FROM hosting_poll_state",
  "DELETE FROM hosting_deploys",
  "DELETE FROM org_hosting_connections",
  "DELETE FROM org_environment_parts",
  // Apps (0070_repo_apps): Mossgrove's two, matching the parts 0057 made of its environments (a
  // Cloudflare Worker frontend, a Railway backend) — what 0070 writes for it in production.
  // The repo scan (0072_repo_scans): its suggestions and the last scan of each repository.
  "DELETE FROM repo_app_suggestions",
  "DELETE FROM repo_scans",
  "DELETE FROM repo_apps",
  "INSERT INTO repo_apps (org_id, key, repo, label, folder, kind, watch, release_signal, source, position, created_at, created_by, updated_at, updated_by) VALUES ('org_saplinglearn', 'frontend', 'Mossgrove/mossgrove', 'Frontend', '/', 'Worker', '[\"/\"]', NULL, 'migrated', 0, '2026-10-15T00:00:00.000Z', 'migration', '2026-10-15T00:00:00.000Z', 'migration'), ('org_saplinglearn', 'backend', 'Mossgrove/mossgrove', 'Backend', '/', 'Service', '[\"/\"]', NULL, 'migrated', 1, '2026-10-15T00:00:00.000Z', 'migration', '2026-10-15T00:00:00.000Z', 'migration')",
  "DELETE FROM repo_settings", // 0071_repo_settings: the Repo screen's per-repository defaults
  "DELETE FROM releases", // 0074_releases: a repository's releases and tags
  "DELETE FROM commit_paths", // 0073_commit_paths: which files a commit touched
  "DELETE FROM pr_files", // 0073_commit_paths: which files a pull request touched
  "DELETE FROM pr_file_reads", // 0073_commit_paths: when they were read, for which head
  "DELETE FROM org_secrets",
  "DELETE FROM org_keys",
  "DELETE FROM org_integration_config",
  "DELETE FROM org_environments",
  "DELETE FROM org_github_installation_repos", // 0053_installation_repos: what a `selected` binding reaches
  "DELETE FROM org_github_installations", // 0043_github_app: an org's GitHub App installation
  "DELETE FROM org_repos",
  "DELETE FROM org_login_map",
  "DELETE FROM org_invites",
  "DELETE FROM memberships",
  "DELETE FROM org_counters",
  // …and with the per-org counters (ticket / handoff / link NUMBERS restart at 1), the tables' own row-id
  // counters restart too — so in the seed org a fresh ticket's number equals its row id, exactly as it
  // does for Mossgrove in production (0042_organizations backfilled number = id). The wire only ever carries the
  // NUMBER (src/tools/tickets.ts); a suite that must tell the two apart offsets the ids itself
  // (test/numbers.per-org.test.ts) or files into the second org.
  "DELETE FROM sqlite_sequence WHERE name IN ('tickets', 'handoffs', 'agent_links')",
  "DELETE FROM platform_admins",
  // Instance keys (0096_instance_keys): a self-hosted instance's saved Worker keys, a platform table, no FK in or out.
  "DELETE FROM instance_keys",
  // Self-host sharing (0098_self_host_sharing): this instance's id, and the instances trov.dev heard from. Platform tables.
  "DELETE FROM platform_settings", // 0099_digests_opt_in
  "DELETE FROM instance_identity",
  "DELETE FROM instance_pings",
  "UPDATE cron_cursor SET last_key = ''",
  // Tickets (0024) first: the ticket_* children reference tickets, and tickets
  // references persons(handle) (and, from 0025, sprints(id)) — so the whole tree
  // clears before anything it points at. tickets_fts needs no DELETE: the
  // tickets_fts_ad trigger cascades the `DELETE FROM tickets` into the index.
  "DELETE FROM ticket_events",
  "DELETE FROM ticket_comments",
  "DELETE FROM ticket_links",
  "DELETE FROM ticket_assignees",
  "DELETE FROM tickets",
  // Artifacts (0030): children first — versions, links and upload tokens all
  // reference artifact_pages(id). artifacts_fts needs no DELETE: the
  // artifacts_fts_ad trigger cascades the page DELETE into the index.
  "DELETE FROM artifact_upload_tokens",
  "DELETE FROM doc_image_upload_tokens",
  "DELETE FROM handoff_upload_tokens",
  "DELETE FROM doc_images",
  "DELETE FROM artifact_links",
  "DELETE FROM artifact_versions",
  "DELETE FROM artifact_pages",
  "DELETE FROM processed_items",
  // Handoffs + Prompt Library (0028): prompt_versions references prompts(slug).
  "DELETE FROM handoffs",
  // Agent links (0078): the notes reference their link (org_id, number). The 'link' counter went with
  // org_counters above, so link numbers restart at 1.
  "DELETE FROM agent_link_notes",
  "DELETE FROM agent_links",
  // Resource holds (0095): no FKs between them; and every org back to its default switch (agents may hold).
  "DELETE FROM resource_holds",
  "DELETE FROM resource_capacities",
  "UPDATE orgs SET agent_holds = 1",
  "DELETE FROM prompt_versions",
  "DELETE FROM prompts",
  "DELETE FROM pr_summaries",
  "DELETE FROM issue_summaries",
  "DELETE FROM events",
  // Repo dashboard capture (0027) — no FKs in or out.
  "DELETE FROM repo_events",
  "DELETE FROM repo_snapshots",
  "DELETE FROM repo_metrics",
  "DELETE FROM sprint_progress",
  "DELETE FROM plan_versions",
  "DELETE FROM plan WHERE org_id <> 'org_saplinglearn'",
  "INSERT OR IGNORE INTO plan (org_id, narrative, current_version) VALUES ('org_saplinglearn', '', 0)",
  "UPDATE plan SET narrative = '', current_version = 0, updated_at = NULL, updated_by = NULL",
  // sprint_resources references sprints(id), so it clears first (as do the
  // tickets above, whose soft sprint_id points here). milestone_proposals is
  // gone — 0025 dropped the table with the whole proposal surface.
  "DELETE FROM sprint_resources",
  "DELETE FROM sprints",
  "DELETE FROM doc_versions",
  "DELETE FROM docs",
  // The Docs Library (0081_docs_library): links and import runs, then a space's owners before the space; each
  // seed org is back to the three starter spaces below.
  "DELETE FROM doc_links",
  "DELETE FROM doc_imports",
  "DELETE FROM library_prefs",
  "DELETE FROM doc_space_owners",
  "DELETE FROM doc_spaces",
  "DELETE FROM feed",
  "DELETE FROM entry_tags",
  // The org's tag list (0056_org_tags): suggestions go, and each seed org is back to the six starters below.
  "DELETE FROM org_tag_suggestions",
  "DELETE FROM org_tag_runs",
  "DELETE FROM org_ai_settings",
  "DELETE FROM org_tags",
  "DELETE FROM adrs",
  "DELETE FROM needs_triage",
  "DELETE FROM identity_tasks",
  "DELETE FROM notification_outbox_bodies",
  "DELETE FROM notification_outbox",
  "DELETE FROM notification_prefs",
  "DELETE FROM notification_person_prefs", // 0067_digest_email
  "DELETE FROM digest_highlights", // 0067_digest_email
  "DELETE FROM notification_policy",
  "DELETE FROM notification_settings WHERE org_id <> 'org_saplinglearn'",
  "INSERT OR IGNORE INTO notification_settings (org_id, send_hour, timezone, from_address) VALUES ('org_saplinglearn', 8, 'America/New_York', 'Trov <hello@trov.dev>')",
  "UPDATE notification_settings SET send_hour = 8, timezone = 'America/New_York', from_address = 'Trov <hello@trov.dev>' WHERE org_id = 'org_saplinglearn'",
  "DELETE FROM oauth_tokens",
  "DELETE FROM oauth_codes",
  "DELETE FROM oauth_grant_orgs",
  "DELETE FROM oauth_grants",
  "DELETE FROM oauth_clients",
  "DELETE FROM sessions",
  "DELETE FROM mcp_tokens",
  "DELETE FROM identities",
  "DELETE FROM orgs WHERE id NOT IN ('org_saplinglearn', 'org_b')",
  "DELETE FROM persons",
  // The dev/test person seed (was the `people` map): a made-up team (the fictional Mossgrove, a study app), the four
  // engineers each with their github identity…
  "INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('AnyaL512', 'Anya', 'moss', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'), ('Joel-Amaro-Ruiz-Lara', 'Joel', 'sky', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'), ('lmhart-dev', 'Leah', 'fern', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'), ('Dusky-Otter', 'Jasper', 'plum', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
  "INSERT INTO identities (provider, subject, label, person, linked_at, linked_by) VALUES ('github', 'AnyaL512', 'AnyaL512', 'AnyaL512', '2026-01-01T00:00:00Z', 'seed'), ('github', 'Joel-Amaro-Ruiz-Lara', 'Joel-Amaro-Ruiz-Lara', 'Joel-Amaro-Ruiz-Lara', '2026-01-01T00:00:00Z', 'seed'), ('github', 'lmhart-dev', 'lmhart-dev', 'lmhart-dev', '2026-01-01T00:00:00Z', 'seed'), ('github', 'Dusky-Otter', 'Dusky-Otter', 'Dusky-Otter', '2026-01-01T00:00:00Z', 'seed')",
  // …plus two NON-ENGINEER staff (the tickets build): Google-only, so they have
  // no github identity and can never collide with an event's subject_login. They
  // are the queue's requesters — the people filing tickets who don't ship code.
  "INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('melina', 'Melina Zorn', 'rose', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'), ('sanneo', 'Sanne Oberg', 'ochre', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
  "INSERT INTO identities (provider, subject, label, person, linked_at, linked_by) VALUES ('google', 'google-sub-melina', 'melina@mossgrove.example.org', 'melina', '2026-01-01T00:00:00Z', 'seed'), ('google', 'google-sub-sanneo', 'sanneo@mossgrove.example.org', 'sanneo', '2026-01-01T00:00:00Z', 'seed')",
  // …each with a profile (0036): a role, and the responsibilities an agent reads through
  // MCP `list_people` when it chooses assignees. Illustrative, not the real team's.
  "UPDATE persons SET role = 'Founding engineer', responsibilities = 'Trov itself: the Worker, D1 migrations, MCP tools and auth. Deploys and production incidents.' WHERE handle = 'AnyaL512'",
  "UPDATE persons SET role = 'Backend engineer', responsibilities = 'The Mossgrove API on Railway: the tutor, quizzes and the RAG pipeline. LLM cost and backend errors.' WHERE handle = 'Joel-Amaro-Ruiz-Lara'",
  "UPDATE persons SET role = 'Frontend engineer', responsibilities = 'The Mossgrove web app: study screens, flashcards, onboarding, accessibility and bundle size.' WHERE handle = 'lmhart-dev'",
  "UPDATE persons SET role = 'Infrastructure engineer', responsibilities = 'CI, the Cloudflare Workers builds, environments and health checks, the metrics endpoint.' WHERE handle = 'Dusky-Otter'",
  "UPDATE persons SET role = 'Product manager', responsibilities = 'The roadmap and sprint planning, user research, triage of incoming requests.' WHERE handle = 'melina'",
  "UPDATE persons SET role = 'Community lead', responsibilities = 'Student and teacher support, community content, bug reports from users.' WHERE handle = 'sanneo'",
  // …and the system person 0032 seeds: the GitHub mirror's fallback requester.
  // The DELETE FROM persons above wipes the migration's row, so it is re-seeded here.
  "INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('github-webhook', 'GitHub', 'stone', '2026-09-24T00:00:00Z', '2026-09-24T00:00:00Z')",
  // …and 0061_ai_digests's `trov`, the author of the entries Trov writes (never a member).
  "INSERT INTO persons (handle, name, color, created_at, onboarded_at) VALUES ('trov', 'Trov', 'moss', '2026-10-15T00:00:00Z', '2026-10-15T00:00:00Z')",
  // The two seed orgs (multitenancy): Mossgrove holds the six persons above — what 0042_organizations produces from
  // them, AnyaL512 its owner — and `org_b` (Acme) is the empty neighbour the isolation suite fills.
  "INSERT OR IGNORE INTO orgs (id, slug, name, created_at, created_by, plan, plan_source) VALUES ('org_saplinglearn', 'mossgrove', 'Mossgrove', '2026-10-06T00:00:00.000Z', 'migration', 'enterprise', 'granted'), ('org_b', 'acme', 'Acme', '2026-10-06T00:00:00.000Z', 'migration', 'enterprise', 'granted')",
  // The seed org's name and slug are the fictional team's, whatever an older migration named it (the id stays: the
  // fixtures and test/helpers/tenant.ts ORG_A name it).
  "UPDATE orgs SET slug = 'mossgrove', name = 'Mossgrove' WHERE id = 'org_saplinglearn'",
  // …each with the six starter tags (0056_org_tags; the rows of shared/tags-core.ts STARTER_TAGS — test/tags.migration.test.ts compares them).
  "INSERT INTO org_tags (org_id, name, description, color, starter, created_at, created_by) SELECT id, 'auth', 'Sign-in, sessions, tokens, permissions', 'plum', 1, '2026-10-06T00:00:00.000Z', 'migration' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  "INSERT INTO org_tags (org_id, name, description, color, starter, created_at, created_by) SELECT id, 'architecture', 'How the system is put together', 'slate', 1, '2026-10-06T00:00:00.000Z', 'migration' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  "INSERT INTO org_tags (org_id, name, description, color, starter, created_at, created_by) SELECT id, 'infra', 'Deploys, hosting, CI', 'rust', 1, '2026-10-06T00:00:00.000Z', 'migration' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  "INSERT INTO org_tags (org_id, name, description, color, starter, created_at, created_by) SELECT id, 'api', 'Routes and what they return', 'sky', 1, '2026-10-06T00:00:00.000Z', 'migration' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  "INSERT INTO org_tags (org_id, name, description, color, starter, created_at, created_by) SELECT id, 'ui', 'Screens and components', 'rose', 1, '2026-10-06T00:00:00.000Z', 'migration' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  "INSERT INTO org_tags (org_id, name, description, color, starter, created_at, created_by) SELECT id, 'data', 'Tables, migrations, storage', 'fern', 1, '2026-10-06T00:00:00.000Z', 'migration' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  // …and the three starter spaces (0081_docs_library; the rows of shared/docs-core.ts STARTER_SPACES — test/spaces.migration.test.ts compares them).
  "INSERT INTO doc_spaces (org_id, slug, name, icon, color, description, sort_rank, created_at, created_by) SELECT id, 'design', 'Design', 'pen', '#a84a68', '', 1024, '2026-10-06T00:00:00.000Z', 'system' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  "INSERT INTO doc_spaces (org_id, slug, name, icon, color, description, sort_rank, created_at, created_by) SELECT id, 'engineering', 'Engineering', 'braces', '#525cc3', '', 2048, '2026-10-06T00:00:00.000Z', 'system' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  "INSERT INTO doc_spaces (org_id, slug, name, icon, color, description, sort_rank, created_at, created_by) SELECT id, 'product', 'Product', 'compass', '#2f7d57', '', 3072, '2026-10-06T00:00:00.000Z', 'system' FROM orgs WHERE id IN ('org_saplinglearn', 'org_b') ORDER BY id",
  "INSERT INTO memberships (org_id, user_id, role, title, responsibilities, created_at, created_by) SELECT 'org_saplinglearn', handle, CASE WHEN handle = 'AnyaL512' THEN 'owner' ELSE 'member' END, role, responsibilities, created_at, 'seed' FROM persons WHERE handle NOT IN ('github-webhook', 'trov')",
  "INSERT INTO org_login_map (org_id, github_login, person, mapped_at, mapped_by) SELECT 'org_saplinglearn', subject, person, linked_at, 'seed' FROM identities WHERE provider = 'github'",
  "UPDATE identities SET verified_email = lower(label) WHERE provider = 'google'",
  // …and the one superadmin (0042_organizations), as production has it: the Mossgrove owner.
  "INSERT INTO platform_admins (person, granted_at, granted_by) VALUES ('AnyaL512', '2026-10-06T00:00:00.000Z', 'seed')",
];
