// Every table that holds an organization's rows (`ORG_TABLES`, src/deletion/tables.ts), and whether its export carries
// it. The two lists together must be exactly ORG_TABLES (test/export.test.ts, and the type below), so a migration that
// adds a table has to decide: columns in `EXPORT_COLUMNS` (./reads.ts), a reader of its own here, or one line saying why
// it is left out.
import type { ORG_TABLES } from "../deletion/tables";
import type { ExportTable } from "./reads";

type OrgTable = (typeof ORG_TABLES)[number];

/** Exported through the reader its own screen uses, which names its columns itself. */
export const EXPORTED_BY_READER = {
  memberships: "people.json: `listMembers` (src/orgs/repo.ts), what Org settings › Members shows an owner",
  projects: "projects.json: `projectsFor` + `accessOf`, the projects the owner can open",
  project_members: "projects.json: `membersOf`",
  project_pins: "projects.json: `exportProjectPins`, less pins to artifacts the owner can't see",
} as const satisfies Partial<Record<OrgTable, string>>;

const INDEX = "a search index over rows that are exported";
const CREDENTIAL = "a credential, or a record of one";
const GITHUB = "copied from GitHub or a host, which has the original";
const COMPUTED = "worked out by Trov or a model from the rows that are exported";
const EMAIL = "the email outbox and people's email settings";
const MACHINE = "bookkeeping between agents or jobs, not content";
const SETTING = "a setting of this Trov, no use outside it";
const PRIVATE = "each person's own";

export const LEFT_OUT: Record<Exclude<OrgTable, ExportTable | keyof typeof EXPORTED_BY_READER>, string> = {
  // Credentials, and who holds them.
  oauth_codes: CREDENTIAL, oauth_grant_orgs: CREDENTIAL, oauth_grants: CREDENTIAL, mcp_tokens: CREDENTIAL,
  artifact_upload_tokens: CREDENTIAL, doc_image_upload_tokens: CREDENTIAL, handoff_upload_tokens: CREDENTIAL,
  org_secrets: CREDENTIAL, org_keys: CREDENTIAL, org_audit: CREDENTIAL,
  org_integration_config: "integration settings: provider ids and webhook settings",
  org_github_installations: "the GitHub App binding: provider ids", org_github_installation_repos: "the GitHub App binding: provider ids",
  org_hosting_connections: "a hosting connection: provider ids",
  // Search.
  tickets_fts: INDEX, roadmap_fts: INDEX, artifacts_fts: INDEX, docs_fts: INDEX, feed_fts: INDEX, adrs_fts: INDEX, prompts_fts: INDEX, chat_fts: INDEX,
  doc_links: "worked out from the pages' own text",
  // Ask Trov: a thread is its owner's, and each can be exported from its own menu.
  chat_threads: PRIVATE, chat_messages: PRIVATE, chat_actions: PRIVATE, chat_artifacts: PRIVATE, chat_thread_people: PRIVATE,
  person_ask_settings: PRIVATE, ask_flags: "reports about Ask answers, drawn from people's own threads", library_prefs: PRIVATE,
  // What waits, and what the gate keeps for itself.
  needs_triage: "Unplaced: items agents sent that nobody has placed yet, stored as they arrived",
  processed_items: MACHINE, doc_imports: "the log of Markdown imports; the imported pages are exported",
  // Agents at work.
  agent_links: "conversations between two people's agents, which only their own Links lists show", agent_link_notes: "conversations between two people's agents, which only their own Links lists show",
  resource_holds: MACHINE, resource_capacities: SETTING,
  org_sandboxes: MACHINE, sandbox_events: "commands agents ran in sandboxes and their output, which may hold secrets",
  sandbox_profiles: "sandbox setup, whose environment may hold secrets", sandbox_usage_daily: "usage metering", sandbox_reservations: MACHINE,
  // GitHub and hosts.
  events: GITHUB, identity_tasks: GITHUB, repo_events: GITHUB, repo_snapshots: GITHUB, repo_metrics: GITHUB, releases: GITHUB, commit_paths: GITHUB,
  pr_files: GITHUB, pr_file_reads: GITHUB, hosting_deploys: GITHUB, hosting_poll_state: MACHINE, sync_runs: MACHINE, repo_scans: MACHINE,
  // Written by Trov.
  pr_summaries: COMPUTED, issue_summaries: COMPUTED, ai_suggestions: COMPUTED, org_tag_suggestions: COMPUTED, org_tag_runs: COMPUTED, repo_state: COMPUTED,
  person_brief: COMPUTED, repo_themes: COMPUTED, pr_themes: COMPUTED, repo_theme_captions: COMPUTED, org_insights: COMPUTED, digest_highlights: COMPUTED,
  repo_app_suggestions: COMPUTED, ai_sessions: MACHINE, ai_dirty: MACHINE, ai_feedback: "who pressed Wrong? on what",
  // Email.
  notification_outbox_bodies: EMAIL, notification_outbox: EMAIL, notification_prefs: EMAIL, notification_person_prefs: EMAIL, notification_policy: EMAIL, notification_settings: EMAIL,
  // Settings and the platform's own records.
  org_environment_parts: SETTING, org_environments: SETTING, repo_apps: SETTING, repo_settings: SETTING, org_repos: SETTING, org_ai_settings: SETTING, org_login_map: SETTING,
  org_invites: "invitations, with the addresses of people who have not joined", org_counters: MACHINE, org_usage_daily: "usage metering", org_admin_audit: "the audit trail, kept by Trov",
};
