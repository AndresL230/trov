import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { setDigests } from "../src/platform/email";
import { platformCtx, systemCtx, mintTokenFor, ORG_A } from "./helpers/tenant";
import { app } from "../src/routes";
import { all, first, run, nowIso } from "./helpers/db";
import { renamePerson, HANDLE_COLUMNS, getPerson } from "../src/auth/persons";
import { saveInstanceKeys } from "../src/data/instance-keys";
import { seedPerson, cookieFor } from "./helpers/persons";
import { createSession } from "../src/auth/session";
import { consume, ingestEvent, ingestFeedEntry } from "../src/consumer";
import { IngestPayload } from "@shared/contract";
import { createPage as createArtifact, setStatus as setArtifactStatus, ratify as ratifyArtifact, mintUploadToken, deletePage as deleteArtifact } from "../src/tools/artifacts";
import { write_plan } from "../src/tools/plan";
import {
  append_feed, propose_doc_update, stage_adr,
  route_triage, resolve_triage,
  ensure_identity_task, map_identity,
} from "../src/tools/writes";
import { create_ticket, add_ticket_comment } from "../src/tools/tickets";
import { addOrgRepo } from "./helpers/org-config";
import { narr } from "./helpers/plan";

// A bare issue ref (`#214`) resolves against the ORG's primary repository — there is no default one —
// so the suite's org has Mossgrove's connected, as 0042_organizations seeds it in production.
beforeEach(async () => { await addOrgRepo("Mossgrove/mossgrove"); });

const post = (path: string, c: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { cookie: c, "content-type": "application/json" }, body: JSON.stringify(body) }, env);

/** Seed one row per HANDLE_COLUMNS entry that references `handle` — real writers
 *  where one exists, minimal direct inserts otherwise. */
async function seedEveryHandleColumn(handle: string): Promise<void> {
  await seedPerson(handle); // persons + identities.person (github identity)
  await createSession(platformCtx(), handle); // sessions.person
  await mintTokenFor(handle); // mcp_tokens.person
  await append_feed(systemCtx(), { author: handle, summary: "did a thing" }); // feed.author
  await append_feed(systemCtx(), { author: "trov", summary: "Shipped: a thing", ai: { model: "claude-haiku-5-5", subject: handle } }); // feed.subject (0061)
  await propose_doc_update(
    systemCtx(),
    { slug: "rename-test-doc", section: "reference", title: "T", body: "b", change_summary: "s", confidence: "high" },
    handle
  ); // docs.updated_by + docs.owner (0035) + doc_versions.created_by
  await stage_adr(systemCtx(), { title: "t", context: "c", decision: "d", rationale: "r", confidence: "high" }, handle); // adrs.created_by
  // sprints.created_by + sprints.lead — the admin plan write is the real writer
  // of both (0025 added `lead`; the proposal path that used to create these rows
  // is gone along with the whole proposal queue).
  await write_plan(
    systemCtx(),
    { ...narr("n"), sprints: [{ label: "Rename test sprint", due: "2026-01-01", status: "upcoming", lead: handle }] },
    handle
  );
  const tid = await route_triage(systemCtx(), { raw: "x", reason: "y" });
  await resolve_triage(systemCtx(), tid, handle); // needs_triage.resolved_by
  // needs_triage.source_author: a batch's own triage item through the REAL gate (src/consumer.ts consume — the one
  // path left that writes that column since the gate stopped triaging docs and decisions, 2026-10-18).
  await consume(systemCtx(), IngestPayload.parse({ session: { id: "rename-triage", author: "x", ended_at: "2026-01-01T00:00:00Z", skill_version: "1" }, needs_triage: [{ raw: "unsure", reason: "agent unsure" }] }), { handle }); // needs_triage.source_author
  // The org's tag list (0056_org_tags). org_tag_suggestions.suggested_by through the REAL gate: a feed
  // entry with a tag that is not on the list. The rest are an admin's writes — direct inserts here.
  await ingestFeedEntry(
    systemCtx(),
    { summary: "bad", body: "b", tags: ["not-a-real-tag"], artifacts: { prs: [], commits: [], issues: [] } },
    handle
  ); // org_tag_suggestions.suggested_by
  await run(env.DB, `UPDATE org_tag_suggestions SET state = 'dismissed', resolved_at = ?, resolved_by = ? WHERE suggested_by = ?`, nowIso(), handle, handle);
  // Model suggestions: the org's switch and a run the person started.
  await run(env.DB, `INSERT INTO org_ai_settings (org_id, kind, enabled, updated_at, updated_by) VALUES ('org_saplinglearn', ?, 1, ?, ?)`, `rename-${handle}`, nowIso(), handle);
  await run(env.DB, `INSERT INTO org_tag_runs (org_id, tag, status, started_by, started_at, undone_at, undone_by) VALUES ('org_saplinglearn', ?, 'done', ?, ?, ?, ?)`, `rename-${handle}`, handle, nowIso(), nowIso(), handle);
  await run(env.DB, `INSERT INTO org_tags (org_id, name, created_at, created_by, updated_at, updated_by, retired_at, retired_by) VALUES ('org_saplinglearn', ?, ?, ?, ?, ?, ?, ?)`,
    `rename-${handle}`, nowIso(), handle, nowIso(), handle, nowIso(), handle);
  await ensure_identity_task(systemCtx(), platformCtx(), "unmapped-login-1");
  await map_identity(systemCtx(), platformCtx(), "unmapped-login-1", handle, handle); // org_login_map.person / mapped_by + identity_tasks.resolved_by
  // identities.linked_by: the map no longer writes `identities` (Phase 4, C-1) — a second provider the person linked themselves.
  await run(env.DB, `INSERT INTO identities (provider, subject, label, person, linked_at, linked_by) VALUES ('google', ?, ?, ?, ?, ?)`, `g-${handle}`, `${handle}@x.io`, handle, nowIso(), handle);
  await ingestEvent(
    systemCtx(),
    platformCtx(),
    { semantic_key: "gh:pr:777:merged", event_type: "pr_merged", ref_number: 777, subject_login: "someone-else", raw: "{}", provenance: "backfill" },
    handle
  ); // events.recorded_by
  await write_plan(systemCtx(), { ...narr("n"), sprints: [] }, handle); // plan.updated_by + plan_versions.created_by
  // Tickets (0024): tickets.requester + ticket_assignees.login + ticket_links.created_by
  // + ticket_comments.author + ticket_events.actor — all five through the REAL
  // writers (src/tools/tickets.ts, Phase 2). create_ticket alone covers requester,
  // the assignee, the link and the OPENING event row; the comment writer covers
  // ticket_comments.author.
  const ticketId = await create_ticket(
    systemCtx(),
    {
      title: "Rename test ticket", body: "b", category: "other", priority: "normal",
      assignees: [handle], link: "#1",
    },
    handle
  );
  await add_ticket_comment(systemCtx(), ticketId, "looking into it", handle);
  await run(env.DB, `INSERT INTO notification_policy (org_id, kind, default_cadence, enabled, updated_at, updated_by) VALUES ('org_saplinglearn', ?, ?, ?, ?, ?)`,
    "rename_test_kind", "off", 1, nowIso(), handle); // notification_policy.updated_by
  // platform_settings.updated_by (0099_digests_opt_in), through the real writer.
  await setDigests(platformCtx(handle), false);
  // instance_keys.updated_by (0096_instance_keys), through the real writer: a superadmin's saved key.
  await saveInstanceKeys(platformCtx(handle), "ai", [{ name: "ANTHROPIC_API_KEY", value: "sk-ant-rename-test-value", hint: "" }]);
  await run(env.DB, `INSERT INTO notification_prefs (org_id, user_id, kind, cadence, updated_at) VALUES ('org_saplinglearn', ?, ?, ?, ?)`,
    handle, "rename_test_kind", "off", nowIso()); // notification_prefs.user_id
  await run(env.DB, `INSERT INTO notification_outbox (org_id, idempotency_key, user_id, cadence, window_id, kinds, status, created_at) VALUES ('org_saplinglearn', ?, ?, ?, ?, ?, ?, ?)`,
    `${handle}:daily:w1`, handle, "daily", "w1", "[]", "pending", nowIso()); // notification_outbox.user_id
  // Artifacts (0030), through the REAL writers (src/tools/artifacts.ts): the create
  // covers artifact_pages.author_id + artifact_versions.created_by + (with a link)
  // artifact_links.created_by; publish + ratify covers ratified_by; a minted upload
  // token covers artifact_upload_tokens.principal.
  const art = await createArtifact(systemCtx(), {
    title: "Rename test artifact", kind: "markdown", area: "ui", content: "# hi",
    links: [{ target_type: "ticket", target_ref: String(ticketId) }],
  }, handle);
  await setArtifactStatus(systemCtx(), art.slug, "published", handle);
  await ratifyArtifact(systemCtx(), art.slug, 1, handle);
  await mintUploadToken(systemCtx(), { kind: "file", size_bytes: 1, sha256: "e".repeat(64), title: "Rename test upload", area: "ui" }, handle);
  // A handoff whose prompt is still being uploaded (0080), sent by and to the person: principal + recipient.
  await run(env.DB, `INSERT INTO handoff_upload_tokens (token_hash, org_id, principal, recipient, body, context, prompt_title, sha256, size_bytes, session_id, link_base, expires_at, used_at, created_at)
    VALUES (?, ?, ?, ?, 'b', '{}', 't', ?, 1, NULL, 'https://trov.test', ?, NULL, ?)`, `rename-${handle}`, ORG_A, handle, handle, "f".repeat(64), nowIso(), nowIso());
  // Doc images (0031): an image they uploaded, and an upload URL they minted for another.
  await run(env.DB, `INSERT INTO doc_images (org_id, sha256, content_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, 'image/png', 1, ?, ?)`, ORG_A, "d".repeat(64), handle, nowIso());
  await run(env.DB, `INSERT INTO doc_image_upload_tokens (org_id, token_hash, principal, sha256, size_bytes, content_type, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, 1, 'image/png', ?, NULL, ?)`,
    ORG_A, `rename-img-${handle}`, handle, "c".repeat(64), nowIso(), nowIso());
  // artifact_pages.deleted_by (0035 PART D): a second page, soft-deleted by the person.
  const gone = await createArtifact(systemCtx(), { title: "Rename test deleted artifact", kind: "markdown", area: "ui", content: "# bye" }, handle);
  await deleteArtifact(systemCtx(), gone.slug, handle, false);
  // Handoffs + Prompt Library (0028): direct inserts for sender / recipient /
  // claimed_by and the prompt's author plus its version's (the real writers
  // take the principal from auth, which this seed does not have).
  await run(env.DB, `INSERT INTO handoffs (org_id, sender, recipient, status, body, created_at, claimed_at, claimed_by, expires_at) VALUES ('org_saplinglearn', ?, ?, 'claimed', 'b', ?, ?, ?, ?)`,
    handle, handle, nowIso(), nowIso(), handle, nowIso());
  await run(env.DB, `INSERT INTO prompts (org_id, slug, title, author, current_version, created_at, updated_at) VALUES ('org_saplinglearn', ?, 'T', ?, 1, ?, ?)`, "rename-test", handle, nowIso(), nowIso());
  await run(env.DB, `INSERT INTO prompt_versions (org_id, slug, version, status, author, body, created_at) VALUES ('org_saplinglearn', ?, 1, 'published', ?, 'b', ?)`, "rename-test", handle, nowIso());
  // prompts.deleted_by (0035 PART C): a second prompt, soft-deleted by the person.
  await run(env.DB, `INSERT INTO prompts (org_id, slug, title, author, current_version, created_at, updated_at, deleted_at, deleted_by) VALUES ('org_saplinglearn', ?, 'T', ?, 1, ?, ?, ?, ?)`, "rename-test-deleted", handle, nowIso(), nowIso(), nowIso(), handle);
  // oauth_grants.person + oauth_codes.person (0029) — direct inserts; the writer
  // (issueAuthorization) needs a registered client, seeded here too.
  await run(env.DB, `INSERT OR IGNORE INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES ('rename-client', 'C', '["http://localhost/cb"]', ?)`, nowIso());
  const grant = await run(env.DB, `INSERT INTO oauth_grants (org_id, person, client_id, client_name, created_at) VALUES ('org_saplinglearn', ?, 'rename-client', 'C', ?)`, handle, nowIso());
  await run(env.DB, `INSERT INTO oauth_codes (org_id, code_hash, client_id, person, grant_id, redirect_uri, code_challenge, created_at, expires_at) VALUES ('org_saplinglearn', ?, 'rename-client', ?, ?, 'http://localhost/cb', 'x', ?, ?)`,
    `rename-code-${handle}`, handle, grant.meta.last_row_id, nowIso(), nowIso());
  // oauth_grant_orgs.person (0051): the org that connection may use.
  await run(env.DB, `INSERT INTO oauth_grant_orgs (grant_id, org_id, person, added_at) VALUES (?, 'org_saplinglearn', ?, ?)`, grant.meta.last_row_id, handle, nowIso());
  // Multitenancy (0042_organizations): every org table that stores a handle — direct inserts; their writers land in
  // later phases. One org the person created, their membership, an invite they sent and answered, an
  // attribution they made, and the integration rows they last touched.
  const org = `org_rename_${handle.replace(/[^a-z0-9]/g, "")}`;
  await run(env.DB, `INSERT INTO orgs (id, slug, name, created_at, created_by) VALUES (?, ?, 'Rename', ?, ?)`, org, `rn-${handle}`, nowIso(), handle);
  await run(env.DB, `INSERT INTO memberships (org_id, user_id, role, created_at, created_by) VALUES (?, ?, 'owner', ?, ?)`, org, handle, nowIso(), handle);
  await run(env.DB, `INSERT INTO org_invites (org_id, github_login, invited_by, status, created_at, responded_at, responded_by) VALUES (?, 'someone', ?, 'accepted', ?, ?, ?)`, org, handle, nowIso(), nowIso(), handle);
  await run(env.DB, `INSERT INTO org_login_map (org_id, github_login, person, mapped_at, mapped_by) VALUES (?, 'rename-gh', ?, ?, ?)`, org, handle, nowIso(), handle);
  await run(env.DB, `INSERT INTO org_repos (id, org_id, repo_full_name, created_at, created_by) VALUES (?, ?, 'o/r', ?, ?)`, `hook_${org}`, org, nowIso(), handle);
  await run(env.DB, `INSERT INTO org_environments (org_id, key, position, label, branch, created_at, updated_at, updated_by) VALUES (?, 'staging', 0, 'staging', 'main', ?, ?, ?)`, org, nowIso(), nowIso(), handle);
  await run(env.DB, `INSERT INTO org_keys (org_id, key_version, wrapped_key, wrap_iv, kek_fingerprint, created_at) VALUES (?, 1, 'k', 'iv', 'fp', ?)`, org, nowIso());
  await run(env.DB, `INSERT INTO org_secrets (org_id, kind, scope, ciphertext, iv, key_version, created_by, created_at) VALUES (?, 'github_token', '', 'c', 'iv', 1, ?, ?)`, org, handle, nowIso());
  await run(env.DB, `INSERT INTO org_integration_config (org_id, kind, scope, config, updated_at, updated_by) VALUES (?, 'cloudflare_analytics', '', '{}', ?, ?)`, org, nowIso(), handle);
  await run(env.DB, `INSERT INTO org_audit (org_id, actor, action, target, at) VALUES (?, ?, 'secret.set', 'github_token:', ?)`, org, handle, nowIso());
  await run(env.DB, `INSERT INTO platform_admins (person, granted_at, granted_by) VALUES (?, ?, ?)`, handle, nowIso(), handle); // 0042_organizations
  // 0042_organizations: orgs.suspended_by, org_usage_daily.actor, org_admin_audit.actor
  await run(env.DB, `UPDATE orgs SET suspended_at = ?, suspended_by = ? WHERE id = 'org_b'`, nowIso(), handle);
  // 0043_github_app: who connected the org's GitHub App installation
  await run(env.DB, `INSERT INTO org_github_installations (org_id, installation_id, account_login, account_id, account_type, repository_selection, connected_by, connected_at) VALUES (?, 7001, 'o', '1', 'Organization', 'all', ?, ?)`, org, handle, nowIso());
  // 0042_organizations: orgs.logo_by — who uploaded the org's image
  await run(env.DB, `UPDATE orgs SET logo_sha = ?, logo_source = 'upload', logo_by = ?, logo_at = ? WHERE id = 'org_b'`, "a".repeat(64), handle, nowIso());
  await run(env.DB, `INSERT INTO org_usage_daily (org_id, day, metric, actor, count, last_at) VALUES (?, '2026-01-01', 'api_read', ?, 1, ?)`, org, handle, nowIso());
  await run(env.DB, `INSERT INTO org_admin_audit (org_id, actor, action, target, at) VALUES (?, ?, 'org.update', 'settings', ?)`, org, handle, nowIso());
  // 0057_hosting_providers: a stored part (on the staging environment above) and an installed connection.
  await run(env.DB, `INSERT INTO org_environment_parts (org_id, env_key, part_key, position, label, role, provider, settings, created_at, updated_at, updated_by)
    VALUES (?, 'staging', 'web', 0, 'Web', 'web', 'vercel', '{}', ?, ?, ?)`, org, nowIso(), nowIso(), handle);
  await run(env.DB, `INSERT INTO org_hosting_connections (org_id, provider, scope, method, status, connected_by, connected_at, revoked_by)
    VALUES (?, 'vercel', '', 'install', 'revoked', ?, ?, ?)`, org, handle, nowIso(), handle);
  // 0070_repo_apps: an app the person created and last changed.
  await run(env.DB, `INSERT INTO repo_apps (org_id, key, label, kind, created_at, created_by, updated_at, updated_by)
    VALUES (?, 'web', 'Web', 'Site', ?, ?, ?, ?)`, org, nowIso(), handle, nowIso(), handle);
  // 0071_repo_settings: who set a repository's Overview default.
  await run(env.DB, `INSERT INTO repo_settings (org_id, repo, overview_group, updated_at, updated_by) VALUES (?, 'rename/repo', 'env', ?, ?)`, org, nowIso(), handle);
  // 0072_repo_scans: who accepted (or ignored) a suggestion.
  await run(env.DB, `INSERT INTO repo_app_suggestions (org_id, repo, id, key, folder, kind, state, decided_at, decided_by, created_at)
    VALUES (?, 'rename/repo', 'sg_00000000000000000001', 'web', 'apps/web', 'Site', 'accepted', ?, ?, ?)`, org, nowIso(), handle, nowIso());
  // 0044_plans: orgs.plan_changed_by, and a grant the person holds, made, used and revoked (two rows: a
  // grant is used OR revoked, never both).
  await run(env.DB, `UPDATE orgs SET plan_changed_at = ?, plan_changed_by = ? WHERE id = 'org_b'`, nowIso(), handle);
  await run(env.DB, `INSERT INTO org_grants (person, plan, granted_by, created_at, status, used_at, used_by, used_org) VALUES (?, 'team', ?, ?, 'used', ?, ?, ?)`, handle, handle, nowIso(), nowIso(), handle, org);
  await run(env.DB, `INSERT INTO org_grants (github_login, plan, granted_by, created_at, status, revoked_at, revoked_by) VALUES ('rename-gh', 'team', ?, ?, 'revoked', ?, ?)`, handle, nowIso(), nowIso(), handle);
  // 0045_billing: a checkout the person started and the subscription it bought.
  await run(env.DB, `INSERT INTO billing_checkouts (ref, person, plan, session_id, created_at) VALUES ('rename-ref', ?, 'team', 'cs_rename', ?)`, handle, nowIso());
  await run(env.DB, `INSERT INTO billing_subscriptions (subscription_id, customer_id, person, plan, stripe_status, created_at, updated_at) VALUES ('sub_rename', 'cus_rename', ?, 'team', 'active', ?, ?)`, handle, nowIso(), nowIso());
  // 0046_sync_runs: a Sync GitHub run the person started.
  await run(env.DB, `INSERT INTO sync_runs (org_id, repo, started_by, started_at, updated_at, ended_at, status) VALUES (?, 'o/r', ?, ?, ?, ?, 'ok')`, org, handle, nowIso(), nowIso(), nowIso());
  // 0083_doc_archive: a page the person archived.
  await run(env.DB, `UPDATE docs SET archived_at = ?, archived_by = ? WHERE org_id = ? AND slug = 'rename-test-doc'`, nowIso(), handle, ORG_A);
  // 0081_docs_library: a space the person created and archived, whose owner they are (and who added them), and an
  // import they started.
  await run(env.DB, `INSERT INTO doc_spaces (org_id, slug, name, icon, color, created_at, created_by, archived_at, archived_by) VALUES (?, 'rename-space', 'Rename space', 'shield', '#b4562c', ?, ?, ?, ?)`, org, nowIso(), handle, nowIso(), handle);
  await run(env.DB, `INSERT INTO doc_space_owners (org_id, space_slug, handle, added_at, added_by) VALUES (?, 'rename-space', ?, ?, ?)`, org, handle, nowIso(), handle);
  // 0084_library_prefs: their own sidebar and cards.
  await run(env.DB, `INSERT INTO library_prefs (org_id, handle, sidebar, pinned, hidden, updated_at) VALUES (?, ?, '["design"]', '[]', '[]', ?)`, org, handle, nowIso());
  await run(env.DB, `INSERT INTO doc_imports (org_id, space_slug, file_name, started_by, started_at, updated_at, status) VALUES (?, 'rename-space', 'a.zip', ?, ?, ?, 'done')`, org, handle, nowIso(), nowIso());
  // 0049_support_reports: a report the person sent, and one they resolved (the real writers take the
  // principal from the session: test/support.routes.test.ts renames through them).
  await run(env.DB, `INSERT INTO support_reports (kind, subject, message, reporter, status, resolved_by, resolved_at, created_at) VALUES ('bug', 's', 'm', ?, 'resolved', ?, ?, ?)`, handle, handle, nowIso(), nowIso());
  // 0055_ai: a suggestion the person dismissed, and a "Wrong?" they pressed.
  await run(env.DB, `INSERT INTO ai_suggestions (org_id, item_type, item_ref, kind, value_json, reason, state, created_at, decided_by, decided_at) VALUES (?, 'ticket', '1', 'category', '"bug"', 'r', 'dismissed', ?, ?, ?)`, org, nowIso(), handle, nowIso());
  await run(env.DB, `INSERT INTO ai_feedback (org_id, handle, item_type, item_ref, kind, created_at) VALUES (?, ?, 'brief', 'person:x', 'brief', ?)`, org, handle, nowIso());
  // 0066_ask: an Ask Trov thread the person owns, and their Ask settings.
  await run(env.DB, `INSERT INTO chat_threads (org_id, handle, created_at, updated_at) VALUES (?, ?, ?, ?)`, org, handle, nowIso(), nowIso());
  await run(env.DB, `INSERT INTO person_ask_settings (org_id, handle, instructions, updated_at) VALUES (?, ?, 'short', ?)`, org, handle, nowIso());
  // 0077_ask_people_sharing: a thread shared with the person by name, a turn they asked in it, and its card.
  const shared = Number((await run(env.DB, `INSERT INTO chat_threads (org_id, handle, created_at, updated_at) VALUES (?, 'someone-else', ?, ?)`, org, nowIso(), nowIso())).meta.last_row_id);
  await run(env.DB, `INSERT INTO chat_thread_people (org_id, thread_id, handle, access, shared_at) VALUES (?, ?, ?, 'continue', ?)`, org, shared, handle, nowIso());
  await run(env.DB, `INSERT INTO chat_messages (org_id, thread_id, role, mode, created_at, asked_by) VALUES (?, ?, 'user', 'smart', ?, ?)`, org, shared, nowIso(), handle);
  await run(env.DB, `INSERT INTO chat_actions (org_id, thread_id, turn, tool, state, created_at, asked_by) VALUES (?, ?, 1, 'create_ticket', 'proposed', ?, ?)`, org, shared, nowIso(), handle);
  // 0064_repo_themes: a theme the person proposed (by hand, in this fixture) and decided, and a PR they themed.
  await run(env.DB, `INSERT INTO repo_themes (org_id, repo, name, color_key, status, created_by, created_at, decided_by, decided_at) VALUES (?, 'o/r', 'Rename', 'slate', 'active', ?, ?, ?, ?)`, org, handle, nowIso(), handle, nowIso());
  await run(env.DB, `INSERT INTO pr_themes (org_id, repo, pr_number, theme_id, source, set_by, set_at) VALUES (?, 'o/r', 1, NULL, 'person', ?, ?)`, org, handle, nowIso());
  // 0063_person_brief: a brief the AI pass wrote for the person.
  await run(env.DB, `INSERT INTO person_brief (org_id, handle, version, generated_at, model, prompt_version, input_hash, brief_json) VALUES (?, ?, 1, ?, NULL, 'brief.1', 'h', '{}')`, org, handle, nowIso());
  // 0067_digest_email: the person's "Only when something needs me".
  await run(env.DB, `INSERT INTO notification_person_prefs (org_id, user_id, only_when_needed, updated_at) VALUES (?, ?, 1, ?)`, org, handle, nowIso());
  // 0078_agent_links: a self-link the person requested, received and closed, and a note they wrote on it.
  await run(env.DB, `INSERT INTO agent_links (org_id, state, topic_kind, topic_ref, reason, requester, recipient, created_at, expires_at, closed_at, closed_by)
    VALUES (?, 'closed', 'person', ?, 'r', ?, ?, ?, ?, ?, ?)`, org, handle, handle, handle, nowIso(), nowIso(), nowIso(), handle);
  await run(env.DB, `INSERT INTO agent_link_notes (org_id, link_number, side, author, author_kind, body, created_at)
    SELECT org_id, number, 'requester', ?, 'person', 'hi', ? FROM agent_links WHERE org_id = ? AND requester = ?`, handle, nowIso(), org, handle);
  // 0095_resource_holds: a hold the person took and released, and a personal capacity they raised.
  await run(env.DB, `INSERT INTO resource_holds (org_id, id, scope, resource, holder, agent_session, state, created_at, expires_at, ended_at, ended_by)
    VALUES (?, ?, 'personal', 'mbp/heavy-job', ?, 's-rename', 'released', ?, ?, ?, ?)`, org, `hold-${handle}`.toLowerCase(), handle, nowIso(), nowIso(), nowIso(), handle);
  await run(env.DB, `INSERT INTO resource_capacities (org_id, scope, owner, resource, capacity, set_by, set_at) VALUES (?, 'personal', ?, 'mbp/heavy-job', 2, ?, ?)`, org, handle, handle, nowIso());
  // 0086_projects: a project the person owns and archived, one they are a member of (added by them), a pin they made.
  const project = Number((await run(env.DB, `INSERT INTO projects (org_id, slug, name, icon, color, visibility, owner, archived_at, archived_by, created_at, updated_at)
    VALUES (?, ?, 'Rename', 'book', '#525cc3', 'members', ?, ?, ?, ?, ?)`, org, `rename-${handle}`, handle, nowIso(), handle, nowIso(), nowIso())).meta.last_row_id);
  await run(env.DB, `INSERT INTO project_members (org_id, project_id, handle, role, added_by, added_at) VALUES (?, ?, ?, 'editor', ?, ?)`, org, project, handle, handle, nowIso());
  await run(env.DB, `INSERT INTO project_pins (org_id, project_id, ref, added_by, added_at) VALUES (?, ?, 'doc:rename', ?, ?)`, org, project, handle, nowIso());
  // 0089_sandboxes: a sandbox the person created and deleted.
  await run(env.DB, `INSERT INTO org_sandboxes (org_id, sandbox_id, created_by, created_at, deleted_at, deleted_by) VALUES (?, ?, ?, ?, ?, ?)`, org, `sb-${handle}`, handle, nowIso(), nowIso(), handle);
  // 0090_sandbox_monitor: what they ran in it, and a profile they made, edited and deleted.
  await run(env.DB, `INSERT INTO sandbox_events (org_id, sandbox_id, at, actor, source, tool) VALUES (?, ?, ?, ?, 'agent', 'sandbox_exec')`, org, `sb-${handle}`, nowIso(), handle);
  await run(env.DB, `INSERT INTO sandbox_profiles (org_id, key, name, created_by, created_at, updated_by, updated_at, deleted_at, deleted_by) VALUES (?, ?, 'P', ?, ?, ?, ?, ?, ?)`,
    org, `p-${handle}`.toLowerCase().slice(0, 40), handle, nowIso(), handle, nowIso(), nowIso(), handle);
}

describe("renamePerson", () => {
  it("rewrites every HANDLE_COLUMNS entry atomically, and leaves referential integrity intact", async () => {
    await seedEveryHandleColumn("old-me");

    const result = await renamePerson(platformCtx(), "old-me", "new-me");
    expect(result).toEqual({ ok: true });

    for (const [table, column] of HANDLE_COLUMNS) {
      const oldCount = await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, "old-me");
      const newCount = await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, "new-me");
      expect(oldCount[0].n, `${table}.${column} still has an old-me row`).toBe(0);
      expect(newCount[0].n, `${table}.${column} has no new-me row`).toBeGreaterThanOrEqual(1);
    }

    expect(await getPerson(platformCtx(), "new-me")).not.toBeNull();
    expect(await getPerson(platformCtx(), "old-me")).toBeNull();

    const fkViolations = await all(env.DB, `PRAGMA foreign_key_check`);
    expect(fkViolations).toEqual([]);
  });

  it("rewrites the sprint handle columns (0025): created_by AND the new lead", async () => {
    // Literal, not read out of HANDLE_COLUMNS — same reasoning as the ticket test
    // below. `sprints.lead` is a soft TEXT handle: no FK would catch a miss.
    await seedEveryHandleColumn("old-me");
    for (const column of ["created_by", "lead"] as const) {
      const seeded = await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM sprints WHERE ${column} = ?`, "old-me");
      expect(seeded[0].n, `sprints.${column} was never seeded`).toBe(1);
      expect(HANDLE_COLUMNS.some(([t, c]) => t === "sprints" && c === column), `sprints.${column} missing from HANDLE_COLUMNS`).toBe(true);
    }

    expect(await renamePerson(platformCtx(), "old-me", "new-me")).toEqual({ ok: true });

    for (const column of ["created_by", "lead"] as const) {
      const old = await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM sprints WHERE ${column} = ?`, "old-me");
      const now = await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM sprints WHERE ${column} = ?`, "new-me");
      expect(old[0].n, `sprints.${column} still points at old-me`).toBe(0);
      expect(now[0].n, `sprints.${column} was not rewritten to new-me`).toBe(1);
    }
  });

  it("rewrites the ticket handle columns (0024)", async () => {
    // Listed literally, NOT read out of HANDLE_COLUMNS: the test above iterates
    // that constant, so dropping an entry from it would silently stop being
    // checked there. Four of these five are soft TEXT handles with no FK to
    // catch them either — this is what makes them revert-sensitive.
    const TICKET_HANDLE_COLUMNS = [
      ["tickets", "requester"],
      ["ticket_assignees", "login"],
      ["ticket_links", "created_by"],
      ["ticket_comments", "author"],
      ["ticket_events", "actor"],
    ] as const;

    await seedEveryHandleColumn("old-me");
    for (const [table, column] of TICKET_HANDLE_COLUMNS) {
      const seeded = await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, "old-me");
      expect(seeded[0].n, `${table}.${column} was never seeded`).toBe(1);
      expect(HANDLE_COLUMNS.some(([t, c]) => t === table && c === column), `${table}.${column} missing from HANDLE_COLUMNS`).toBe(true);
    }

    expect(await renamePerson(platformCtx(), "old-me", "new-me")).toEqual({ ok: true });

    for (const [table, column] of TICKET_HANDLE_COLUMNS) {
      const old = await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, "old-me");
      const now = await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, "new-me");
      expect(old[0].n, `${table}.${column} still points at old-me`).toBe(0);
      expect(now[0].n, `${table}.${column} was not rewritten to new-me`).toBe(1);
    }
  });

  it("is case-insensitive: a same-value-different-case target is rejected as 'same', a genuinely different value renames", async () => {
    // The default seeded person (test/helpers seed) is "AnyaL512" — check the
    // case-insensitive "same" rejection against it before mutating it.
    expect(await renamePerson(platformCtx(), "anyal512", "AnyaL512")).toEqual({ ok: false, reason: "same" });

    expect(await renamePerson(platformCtx(), "AnyaL512", "anya")).toEqual({ ok: true });
    expect(await getPerson(platformCtx(), "anya")).not.toBeNull();
    expect(await getPerson(platformCtx(), "AnyaL512")).toBeNull();
  });

  it("refuses: taken, invalid, reserved, not_found", async () => {
    await seedPerson("old-me");
    await seedPerson("Taken-Person"); // mixed case, like a migrated GitHub login

    // "taken" is case-insensitive: a validly-formatted (lowercase) target still
    // collides with an existing person stored in a different case.
    expect(await renamePerson(platformCtx(), "old-me", "taken-person")).toEqual({ ok: false, reason: "taken" });
    expect(await renamePerson(platformCtx(), "old-me", "Admin")).toEqual({ ok: false, reason: "invalid" });
    expect(await renamePerson(platformCtx(), "old-me", "admin")).toEqual({ ok: false, reason: "reserved" });
    expect(await renamePerson(platformCtx(), "no-such-person", "some-new-handle")).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("POST /auth/me/handle", () => {
  it("renames the signed-in person; the same cookie keeps working; then refuses same/taken; 401 without a cookie", async () => {
    const cookie = await cookieFor("old-me");

    const res = await post("/auth/me/handle", cookie, { handle: "new-me" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, handle: "new-me" });

    const me = await app.request("/auth/me", { headers: { cookie } }, env);
    expect(me.status).toBe(200);
    expect((await me.json() as { handle: string }).handle).toBe("new-me");

    const same = await post("/auth/me/handle", cookie, { handle: "new-me" });
    expect(same.status).toBe(400);
    expect(await same.json()).toEqual({ error: "handle_same" });

    // "anyal512" is a validly-formatted (lowercase) handle that case-insensitively
    // collides with the default seeded "AnyaL512" — a "taken" refusal, not "invalid".
    const taken = await post("/auth/me/handle", cookie, { handle: "anyal512" });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "handle_taken" });

    const noCookie = await app.request("/auth/me/handle", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "whoever" }) }, env);
    expect(noCookie.status).toBe(401);
  });

  it("400 invalid payload on a bad body", async () => {
    const cookie = await cookieFor("old-me");
    const res = await app.request("/auth/me/handle", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "not json" }, env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid payload" });
  });
});

// Phase 4 (§5.2): there is no allowlist of handles to fall out of — the org role lives on the membership
// and the superadmin grant on `platform_admins`, and a rename carries both (HANDLE_COLUMNS).
describe("POST /auth/me/handle — an admin's rename", () => {
  it("an org admin renames freely and is still that org's admin afterwards", async () => {
    const cookie = await cookieFor("admin-user");
    const res = await post("/auth/me/handle", cookie, { handle: "someone" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, handle: "someone" });
    expect(await getPerson(platformCtx(), "admin-user")).toBeNull();
    expect(await first(env.DB, `SELECT user_id, role FROM memberships WHERE org_id = ? AND user_id = 'someone'`, ORG_A)).toEqual({ user_id: "someone", role: "admin" });
    expect((await app.request("/api/o/mossgrove/invites", { headers: { cookie } }, env)).status).toBe(200); // an admin-only route, same session
  });

  it("an admin re-submitting their own handle gets 400 handle_same", async () => {
    const cookie = await cookieFor("admin-user");
    const res = await post("/auth/me/handle", cookie, { handle: "admin-user" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "handle_same" });
  });
});

describe("GET /auth/handle-check (session, no onboard cookie)", () => {
  it("200 with a session cookie; 401 with neither", async () => {
    const cookie = await cookieFor("old-me");
    const res = await app.request("/auth/handle-check?handle=free-handle", { headers: { cookie } }, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ available: true });

    const none = await app.request("/auth/handle-check?handle=free-handle", {}, env);
    expect(none.status).toBe(401);
  });
});
