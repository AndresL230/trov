-- 0097_no_tenant_defaults: NOTHING IN THE SCHEMA NAMES A TENANT (docs/architecture/data-layer.md › No tenant in the
-- schema). Trov is multi-tenant and self-hostable, but 0042_organizations was written for trov.dev's first org and left
-- that org's names in the schema of every database:
--   · `org_id TEXT NOT NULL DEFAULT 'org_saplinglearn'` on 41 tenant tables — an INSERT that named no org landed in
--     that org;
--   · `repo TEXT NOT NULL DEFAULT 'SaplingLearn/sapling'` on events, pr_summaries, issue_summaries and repo_events — a
--     captured row with no repository was filed under that org's repository (the bug #248 fixed at the capture sites);
--   · and the org itself (`org_saplinglearn`, its repository, its two environments and their parts, apps, tags,
--     spaces, counters, settings, and identity tasks naming its team's logins), seeded into every new database.
-- Every writer names its org and its repository (a captured row with no repository at all is filed under '':
-- src/repo/config.ts `captureRepo`). test/schema.no-tenant.test.ts keeps it from coming back: no column DEFAULT may
-- name an org id or an owner/repo, and every org_id REFERENCES orgs(id).
--
--   1 · Rebuilds       the 41 tables with that DEFAULT gone, and every org_id made a reference to orgs(id) (42 tables:
--                      handoff_upload_tokens, which had no default, only gains the reference); ends in the GUARD
--   2 · The seed org   removed from a database where it is provably an untouched seed — a fresh install — and left
--                      alone everywhere else (on trov.dev it is a real organization with members)
--
-- ALL OR NOTHING. D1 applies a migration file as one batch: a failure anywhere (the guard above all) leaves the
-- database as it was and the file unrecorded. The whole file travels as one request: keep it under D1's 100 KB.
-- Rollback: none needed for an older Worker (every writer names org_id and repo). Putting the defaults back would be
-- the same rebuild the other way round; the removed seed org held nothing but what the migrations wrote.


-- ═══ 1 · Rebuilds — no tenant DEFAULT, and every org_id a reference ═════════════════════════════════════════════
-- 0042 §3's pattern: create `x_new` from the table's own CREATE TABLE text (every column in its order, every CHECK,
-- UNIQUE, PRIMARY KEY, COLLATE, REFERENCES and comment kept; only `DEFAULT 'org_saplinglearn'` and
-- `DEFAULT 'SaplingLearn/sapling'` dropped), copy every row (with its rowid, where the rowid is not the INTEGER
-- PRIMARY KEY), carry the AUTOINCREMENT counter (a copy alone would restart it at MAX(id) and reissue deleted ids),
-- drop the old tables (children first), rename (parents first). A child rebuilt here references its parent's `_new`
-- name, which the rename rewrites; the two children NOT rebuilt (oauth_tokens, oauth_grant_orgs → oauth_grants)
-- keep resolving by name, because every row keeps its id. The tables' 48 indexes and 23 triggers went with the old
-- tables and are re-created after the renames, verbatim and in their original order. No FTS table changes: each is
-- keyed by its base row's id or slug, which the copy keeps, and the copy fires no trigger (the new tables have none
-- yet).
--
-- EVERY org_id becomes `REFERENCES orgs(id)`. A column 0042 built into a table already was; one it ADDED (ALTER TABLE …
-- ADD COLUMN, the last column of feed, tickets, mcp_tokens, …: SQLite cannot add a NOT NULL reference) and
-- handoff_upload_tokens' were not, and gain it here, in place. No org's row is orphaned: the GUARD below checks the
-- new references too, so a row naming an org that does not exist fails the whole migration rather than survive it.
--
-- oauth_grants.org_id and oauth_codes.org_id become NULLABLE: a connection that FOLLOWS THE REPOSITORY (mode 'repo',
-- 0051) belongs to no organization, which was written as '' (src/auth/oauth.ts NO_ORG) and is now NULL — the copy
-- turns every '' into NULL (NULLIF). Every other org_id stays NOT NULL.
--
-- Foreign keys are deferred for this section only, and switching the deferral off at its end is what lets the
-- parent drops through (SQLite's deferred counter would otherwise count the dropped parents). So the section does
-- not rely on SQLite to check them: the GUARD inserts the violation count of every table touched here into a
-- CHECK (violations = 0) column, and any dangling reference fails the whole migration.
--
-- Order (parents first): adrs, artifact_pages, artifact_links, artifact_upload_tokens, artifact_versions, doc_image_upload_tokens, doc_images, docs, doc_versions, entry_tags, events, feed, handoff_upload_tokens, handoffs, identity_tasks, issue_summaries, mcp_tokens, needs_triage, notification_outbox, notification_outbox_bodies, notification_policy, notification_prefs, notification_settings, oauth_codes, oauth_grants, plan, plan_versions, pr_summaries, processed_items, prompts, prompt_versions, repo_events, repo_metrics, repo_snapshots, sprints, sprint_progress, sprint_resources, tickets, ticket_assignees, ticket_comments, ticket_events, ticket_links.

PRAGMA defer_foreign_keys = true;

-- ── adrs ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE adrs_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  context TEXT, decision TEXT, rationale TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  confidence TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
, content_hash TEXT, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO adrs_new (id, title, context, decision, rationale, status, confidence, created_at, created_by, content_hash, org_id) SELECT id, title, context, decision, rationale, status, confidence, created_at, created_by, content_hash, org_id FROM adrs;
INSERT INTO sqlite_sequence (name, seq) SELECT 'adrs_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'adrs_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'adrs'), 0)) WHERE name = 'adrs_new';

-- ── artifact_pages ──────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE artifact_pages_new (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id           TEXT NOT NULL REFERENCES orgs(id),
  slug             TEXT NOT NULL CHECK (length(slug) BETWEEN 1 AND 60),
  title            TEXT NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('html','markdown','svg','mermaid','image','pdf','file')),
  area             TEXT NOT NULL CHECK (area IN ('auth','architecture','infra','api','ui','data')),
  repo             TEXT NOT NULL DEFAULT '',
  author_id        TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','ratified')),
  visibility       TEXT NOT NULL DEFAULT 'org' CHECK (visibility IN ('org','private')),
  current_version  INTEGER NOT NULL DEFAULT 0 CHECK (current_version >= 0),
  ratified_version INTEGER,
  ratified_by      TEXT,
  ratified_at      TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  published_at     TEXT,
  deleted_at       TEXT,
  deleted_by       TEXT, project_id INTEGER,
  UNIQUE (org_id, slug),
  UNIQUE (org_id, id),
  CHECK ((status = 'ratified') = (ratified_version IS NOT NULL AND ratified_by IS NOT NULL AND ratified_at IS NOT NULL)),
  CHECK (status = 'ratified' OR (ratified_version IS NULL AND ratified_by IS NULL AND ratified_at IS NULL))
);
INSERT INTO artifact_pages_new (id, org_id, slug, title, kind, area, repo, author_id, status, visibility, current_version, ratified_version, ratified_by, ratified_at, created_at, updated_at, published_at, deleted_at, deleted_by, project_id) SELECT id, org_id, slug, title, kind, area, repo, author_id, status, visibility, current_version, ratified_version, ratified_by, ratified_at, created_at, updated_at, published_at, deleted_at, deleted_by, project_id FROM artifact_pages;
INSERT INTO sqlite_sequence (name, seq) SELECT 'artifact_pages_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'artifact_pages_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'artifact_pages'), 0)) WHERE name = 'artifact_pages_new';

-- ── artifact_links ──────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE artifact_links_new (
  page_id INTEGER NOT NULL REFERENCES artifact_pages_new(id),
  target_type TEXT NOT NULL CHECK (target_type IN ('ticket','sprint','pr','issue')),
  target_ref TEXT NOT NULL,
  created_by TEXT NOT NULL,                      -- a person handle
  created_at TEXT NOT NULL, org_id TEXT NOT NULL REFERENCES orgs(id),
  UNIQUE (page_id, target_type, target_ref)
);
INSERT INTO artifact_links_new (rowid, page_id, target_type, target_ref, created_by, created_at, org_id) SELECT rowid, page_id, target_type, target_ref, created_by, created_at, org_id FROM artifact_links;

-- ── artifact_upload_tokens ──────────────────────────────────────────────────────────────────────────────
CREATE TABLE artifact_upload_tokens_new (
  token_hash TEXT PRIMARY KEY,
  principal TEXT NOT NULL,                       -- a person handle
  page_id INTEGER NOT NULL REFERENCES artifact_pages_new(id),
  kind TEXT NOT NULL CHECK (kind IN ('image','pdf','file')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 10485760),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  content_type TEXT NOT NULL,
  filename TEXT,
  summary TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO artifact_upload_tokens_new (rowid, token_hash, principal, page_id, kind, size_bytes, sha256, content_type, filename, summary, expires_at, used_at, created_at, org_id) SELECT rowid, token_hash, principal, page_id, kind, size_bytes, sha256, content_type, filename, summary, expires_at, used_at, created_at, org_id FROM artifact_upload_tokens;

-- ── artifact_versions ───────────────────────────────────────────────────────────────────────────────────
CREATE TABLE artifact_versions_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id INTEGER NOT NULL REFERENCES artifact_pages_new(id),
  version_no INTEGER NOT NULL CHECK (version_no >= 1),
  summary TEXT NOT NULL DEFAULT '',
  content TEXT,
  r2_key TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 10485760),
  content_type TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  filename TEXT,
  created_by TEXT NOT NULL,                      -- a person handle
  created_at TEXT NOT NULL, org_id TEXT NOT NULL REFERENCES orgs(id),
  CHECK ((content IS NULL) <> (r2_key IS NULL)),
  CHECK (content IS NULL OR size_bytes <= 768000),
  UNIQUE (page_id, version_no)
);
INSERT INTO artifact_versions_new (id, page_id, version_no, summary, content, r2_key, size_bytes, content_type, sha256, filename, created_by, created_at, org_id) SELECT id, page_id, version_no, summary, content, r2_key, size_bytes, content_type, sha256, filename, created_by, created_at, org_id FROM artifact_versions;
INSERT INTO sqlite_sequence (name, seq) SELECT 'artifact_versions_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'artifact_versions_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'artifact_versions'), 0)) WHERE name = 'artifact_versions_new';

-- ── doc_image_upload_tokens ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE doc_image_upload_tokens_new (
  token_hash TEXT PRIMARY KEY,
  principal TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 10485760),
  content_type TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO doc_image_upload_tokens_new (rowid, token_hash, principal, sha256, size_bytes, content_type, expires_at, used_at, created_at, org_id) SELECT rowid, token_hash, principal, sha256, size_bytes, content_type, expires_at, used_at, created_at, org_id FROM doc_image_upload_tokens;

-- ── doc_images ──────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE doc_images_new (
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  sha256       TEXT NOT NULL CHECK (length(sha256) = 64),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png','image/jpeg','image/gif','image/webp')),
  size_bytes   INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 10485760),
  uploaded_by  TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (org_id, sha256)
);
INSERT INTO doc_images_new (rowid, org_id, sha256, content_type, size_bytes, uploaded_by, created_at) SELECT rowid, org_id, sha256, content_type, size_bytes, uploaded_by, created_at FROM doc_images;

-- ── docs ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE docs_new (
  org_id          TEXT NOT NULL REFERENCES orgs(id),
  slug            TEXT NOT NULL,
  section         TEXT NOT NULL REFERENCES sections(name),
  title           TEXT NOT NULL,
  body            TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 0,
  updated_at      TEXT,
  updated_by      TEXT,
  space           TEXT NOT NULL DEFAULT 'canopy',
  owner           TEXT, parent_slug TEXT, tree_rank REAL, archived_at TEXT, archived_by TEXT,
  PRIMARY KEY (org_id, slug)
);
INSERT INTO docs_new (rowid, org_id, slug, section, title, body, current_version, updated_at, updated_by, space, owner, parent_slug, tree_rank, archived_at, archived_by) SELECT rowid, org_id, slug, section, title, body, current_version, updated_at, updated_by, space, owner, parent_slug, tree_rank, archived_at, archived_by FROM docs;

-- ── doc_versions ────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE doc_versions_new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id         TEXT NOT NULL REFERENCES orgs(id),
  slug           TEXT NOT NULL,
  version        INTEGER NOT NULL,
  body           TEXT NOT NULL,
  summary        TEXT,
  status         TEXT NOT NULL DEFAULT 'staged',
  confidence     TEXT,
  created_at     TEXT NOT NULL,
  created_by     TEXT NOT NULL,
  content_hash   TEXT,
  base_version   INTEGER,
  change_kind    TEXT,
  low_confidence INTEGER NOT NULL DEFAULT 0, parent_slug TEXT, import_id INTEGER, import_path TEXT, promoted_at TEXT,
  FOREIGN KEY (org_id, slug) REFERENCES docs_new(org_id, slug)
);
INSERT INTO doc_versions_new (id, org_id, slug, version, body, summary, status, confidence, created_at, created_by, content_hash, base_version, change_kind, low_confidence, parent_slug, import_id, import_path, promoted_at) SELECT id, org_id, slug, version, body, summary, status, confidence, created_at, created_by, content_hash, base_version, change_kind, low_confidence, parent_slug, import_id, import_path, promoted_at FROM doc_versions;
INSERT INTO sqlite_sequence (name, seq) SELECT 'doc_versions_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'doc_versions_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'doc_versions'), 0)) WHERE name = 'doc_versions_new';

-- ── entry_tags ──────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE entry_tags_new (
  org_id     TEXT NOT NULL REFERENCES orgs(id),
  tag        TEXT NOT NULL,
  entry_type TEXT NOT NULL,
  entry_id   TEXT NOT NULL,
  PRIMARY KEY (org_id, tag, entry_type, entry_id)
);
INSERT INTO entry_tags_new (rowid, org_id, tag, entry_type, entry_id) SELECT rowid, org_id, tag, entry_type, entry_id FROM entry_tags;

-- ── events ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE events_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id        TEXT NOT NULL REFERENCES orgs(id),
  repo          TEXT NOT NULL,
  semantic_key  TEXT NOT NULL,
  event_type    TEXT NOT NULL,
  ref_number    INTEGER NOT NULL,
  subject_login TEXT NOT NULL,
  raw           TEXT NOT NULL,
  provenance    TEXT NOT NULL,
  occurred_at   TEXT,
  recorded_at   TEXT NOT NULL,
  recorded_by   TEXT NOT NULL,
  UNIQUE (org_id, repo, semantic_key)
);
INSERT INTO events_new (id, org_id, repo, semantic_key, event_type, ref_number, subject_login, raw, provenance, occurred_at, recorded_at, recorded_by) SELECT id, org_id, repo, semantic_key, event_type, ref_number, subject_login, raw, provenance, occurred_at, recorded_at, recorded_by FROM events;
INSERT INTO sqlite_sequence (name, seq) SELECT 'events_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'events_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'events'), 0)) WHERE name = 'events_new';

-- ── feed ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE feed_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author TEXT NOT NULL,
  summary TEXT NOT NULL,
  body TEXT,
  artifacts TEXT,
  created_at TEXT NOT NULL
, brief TEXT, org_id TEXT NOT NULL REFERENCES orgs(id), importance TEXT CHECK (importance IS NULL OR importance IN ('routine', 'notable', 'breaking')), origin TEXT NOT NULL DEFAULT 'agent' CHECK (origin IN ('agent', 'ai')), model TEXT, subject TEXT);
INSERT INTO feed_new (id, author, summary, body, artifacts, created_at, brief, org_id, importance, origin, model, subject) SELECT id, author, summary, body, artifacts, created_at, brief, org_id, importance, origin, model, subject FROM feed;
INSERT INTO sqlite_sequence (name, seq) SELECT 'feed_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'feed_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'feed'), 0)) WHERE name = 'feed_new';

-- ── handoff_upload_tokens ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE handoff_upload_tokens_new (
  token_hash   TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  principal    TEXT NOT NULL,
  recipient    TEXT NOT NULL,
  body         TEXT NOT NULL,
  context      TEXT NOT NULL,
  prompt_title TEXT NOT NULL,
  sha256       TEXT NOT NULL CHECK (length(sha256) = 64),
  size_bytes   INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 32768),
  session_id   TEXT,
  link_base    TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  used_at      TEXT,
  created_at   TEXT NOT NULL
);
INSERT INTO handoff_upload_tokens_new (rowid, token_hash, org_id, principal, recipient, body, context, prompt_title, sha256, size_bytes, session_id, link_base, expires_at, used_at, created_at) SELECT rowid, token_hash, org_id, principal, recipient, body, context, prompt_title, sha256, size_bytes, session_id, link_base, expires_at, used_at, created_at FROM handoff_upload_tokens;

-- ── handoffs ────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE handoffs_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','claimed','expired')),
  body TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '{"repo":"","branch":"","task":"","done":[],"next":[],"files":[]}',
  prompt_title TEXT,
  prompt_body TEXT,
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  claimed_by TEXT,
  claimed_by_session TEXT,
  expires_at TEXT NOT NULL, org_id TEXT NOT NULL REFERENCES orgs(id), number INTEGER,
  CHECK ((prompt_title IS NULL) = (prompt_body IS NULL))
);
INSERT INTO handoffs_new (id, sender, recipient, status, body, context, prompt_title, prompt_body, created_at, claimed_at, claimed_by, claimed_by_session, expires_at, org_id, number) SELECT id, sender, recipient, status, body, context, prompt_title, prompt_body, created_at, claimed_at, claimed_by, claimed_by_session, expires_at, org_id, number FROM handoffs;
INSERT INTO sqlite_sequence (name, seq) SELECT 'handoffs_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'handoffs_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'handoffs'), 0)) WHERE name = 'handoffs_new';

-- ── identity_tasks ──────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE identity_tasks_new (
  org_id      TEXT NOT NULL REFERENCES orgs(id),
  login       TEXT NOT NULL,
  first_seen  TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  resolved_at TEXT,
  resolved_by TEXT,
  PRIMARY KEY (org_id, login)
);
INSERT INTO identity_tasks_new (rowid, org_id, login, first_seen, status, resolved_at, resolved_by) SELECT rowid, org_id, login, first_seen, status, resolved_at, resolved_by FROM identity_tasks;

-- ── issue_summaries ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE issue_summaries_new (
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  repo         TEXT NOT NULL,
  issue_number INTEGER NOT NULL,
  summary      TEXT NOT NULL,
  model        TEXT,
  created_at   TEXT NOT NULL,
  title        TEXT,
  next_step    TEXT,
  PRIMARY KEY (org_id, repo, issue_number)
);
INSERT INTO issue_summaries_new (rowid, org_id, repo, issue_number, summary, model, created_at, title, next_step) SELECT rowid, org_id, repo, issue_number, summary, model, created_at, title, next_step FROM issue_summaries;

-- ── mcp_tokens ──────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE mcp_tokens_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person TEXT NOT NULL REFERENCES persons(handle),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked INTEGER NOT NULL DEFAULT 0
, token_hint TEXT, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO mcp_tokens_new (id, person, token_hash, created_at, last_used_at, revoked, token_hint, org_id) SELECT id, person, token_hash, created_at, last_used_at, revoked, token_hint, org_id FROM mcp_tokens;
INSERT INTO sqlite_sequence (name, seq) SELECT 'mcp_tokens_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'mcp_tokens_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'mcp_tokens'), 0)) WHERE name = 'mcp_tokens_new';

-- ── needs_triage ────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE needs_triage_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw TEXT NOT NULL,
  reason TEXT NOT NULL,
  source_author TEXT,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
, resolved_at  TEXT, resolved_by  TEXT, resolution   TEXT, assigned_ref TEXT, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO needs_triage_new (id, raw, reason, source_author, resolved, created_at, resolved_at, resolved_by, resolution, assigned_ref, org_id) SELECT id, raw, reason, source_author, resolved, created_at, resolved_at, resolved_by, resolution, assigned_ref, org_id FROM needs_triage;
INSERT INTO sqlite_sequence (name, seq) SELECT 'needs_triage_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'needs_triage_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'needs_triage'), 0)) WHERE name = 'needs_triage_new';

-- ── notification_outbox ─────────────────────────────────────────────────────────────────────────────────
CREATE TABLE notification_outbox_new (
  idempotency_key TEXT PRIMARY KEY,        -- user:cadence:window_id
  user_id TEXT NOT NULL,
  cadence TEXT NOT NULL,
  window_id TEXT NOT NULL,
  kinds TEXT NOT NULL,                     -- JSON array of kind ids rendered
  status TEXT NOT NULL CHECK (status IN ('pending','sent','skipped','failed')),
  resend_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
, org_id TEXT NOT NULL REFERENCES orgs(id), attempted_at TEXT);
INSERT INTO notification_outbox_new (rowid, idempotency_key, user_id, cadence, window_id, kinds, status, resend_id, error, created_at, sent_at, org_id, attempted_at) SELECT rowid, idempotency_key, user_id, cadence, window_id, kinds, status, resend_id, error, created_at, sent_at, org_id, attempted_at FROM notification_outbox;

-- ── notification_outbox_bodies ──────────────────────────────────────────────────────────────────────────
CREATE TABLE notification_outbox_bodies_new (
  idempotency_key TEXT PRIMARY KEY,
  to_address TEXT NOT NULL,
  subject TEXT NOT NULL,
  html TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO notification_outbox_bodies_new (rowid, idempotency_key, to_address, subject, html, text, created_at, org_id) SELECT rowid, idempotency_key, to_address, subject, html, text, created_at, org_id FROM notification_outbox_bodies;

-- ── notification_policy ─────────────────────────────────────────────────────────────────────────────────
CREATE TABLE notification_policy_new (
  org_id          TEXT NOT NULL REFERENCES orgs(id),
  kind            TEXT NOT NULL,
  default_cadence TEXT NOT NULL CHECK (default_cadence IN ('daily','weekly','off')),
  enabled         INTEGER NOT NULL DEFAULT 1,
  updated_at      TEXT NOT NULL,
  updated_by      TEXT NOT NULL,
  PRIMARY KEY (org_id, kind)
);
INSERT INTO notification_policy_new (rowid, org_id, kind, default_cadence, enabled, updated_at, updated_by) SELECT rowid, org_id, kind, default_cadence, enabled, updated_at, updated_by FROM notification_policy;

-- ── notification_prefs ──────────────────────────────────────────────────────────────────────────────────
CREATE TABLE notification_prefs_new (
  org_id     TEXT NOT NULL REFERENCES orgs(id),
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,
  cadence    TEXT NOT NULL CHECK (cadence IN ('daily','weekly','off')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id, kind)
);
INSERT INTO notification_prefs_new (rowid, org_id, user_id, kind, cadence, updated_at) SELECT rowid, org_id, user_id, kind, cadence, updated_at FROM notification_prefs;

-- ── notification_settings ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE notification_settings_new (
  org_id       TEXT PRIMARY KEY NOT NULL REFERENCES orgs(id),
  send_hour    INTEGER NOT NULL DEFAULT 8,
  timezone     TEXT NOT NULL DEFAULT 'America/New_York',
  from_address TEXT NOT NULL
);
INSERT INTO notification_settings_new (rowid, org_id, send_hour, timezone, from_address) SELECT rowid, org_id, send_hour, timezone, from_address FROM notification_settings;

-- ── oauth_codes ─────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE oauth_codes_new (
  code_hash      TEXT PRIMARY KEY,
  client_id      TEXT NOT NULL REFERENCES oauth_clients(client_id),
  person         TEXT NOT NULL REFERENCES persons(handle),
  grant_id       INTEGER NOT NULL,
  redirect_uri   TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  resource       TEXT,
  created_at     TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  used_at        TEXT
, org_id TEXT REFERENCES orgs(id));
INSERT INTO oauth_codes_new (rowid, code_hash, client_id, person, grant_id, redirect_uri, code_challenge, resource, created_at, expires_at, used_at, org_id) SELECT rowid, code_hash, client_id, person, grant_id, redirect_uri, code_challenge, resource, created_at, expires_at, used_at, NULLIF(org_id, '') FROM oauth_codes;

-- ── oauth_grants ────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE oauth_grants_new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  person         TEXT NOT NULL REFERENCES persons(handle),
  client_id      TEXT NOT NULL,
  client_name    TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  last_used_at   TEXT,
  revoked_at     TEXT,
  revoked_reason TEXT
, org_id TEXT REFERENCES orgs(id), mode TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'repo')));
INSERT INTO oauth_grants_new (id, person, client_id, client_name, created_at, last_used_at, revoked_at, revoked_reason, org_id, mode) SELECT id, person, client_id, client_name, created_at, last_used_at, revoked_at, revoked_reason, NULLIF(org_id, ''), mode FROM oauth_grants;
INSERT INTO sqlite_sequence (name, seq) SELECT 'oauth_grants_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'oauth_grants_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'oauth_grants'), 0)) WHERE name = 'oauth_grants_new';

-- ── plan ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE plan_new (
  org_id          TEXT PRIMARY KEY NOT NULL REFERENCES orgs(id),
  narrative       TEXT NOT NULL DEFAULT '',
  current_version INTEGER NOT NULL DEFAULT 0,
  updated_at      TEXT,
  updated_by      TEXT
);
INSERT INTO plan_new (rowid, org_id, narrative, current_version, updated_at, updated_by) SELECT rowid, org_id, narrative, current_version, updated_at, updated_by FROM plan;

-- ── plan_versions ───────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE plan_versions_new (
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  version      INTEGER NOT NULL,
  narrative    TEXT NOT NULL,
  sprints_json TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  created_by   TEXT NOT NULL,
  PRIMARY KEY (org_id, version)
);
INSERT INTO plan_versions_new (rowid, org_id, version, narrative, sprints_json, created_at, created_by) SELECT rowid, org_id, version, narrative, sprints_json, created_at, created_by FROM plan_versions;

-- ── pr_summaries ────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE pr_summaries_new (
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  repo         TEXT NOT NULL,
  semantic_key TEXT NOT NULL,
  pr_number    INTEGER NOT NULL,
  model        TEXT,
  created_at   TEXT NOT NULL,
  title        TEXT,
  what         TEXT,
  why          TEXT,
  impact       TEXT, importance TEXT CHECK (importance IS NULL OR importance IN ('routine', 'notable', 'breaking')),
  PRIMARY KEY (org_id, repo, semantic_key),
  FOREIGN KEY (org_id, repo, semantic_key) REFERENCES events_new(org_id, repo, semantic_key)
);
INSERT INTO pr_summaries_new (rowid, org_id, repo, semantic_key, pr_number, model, created_at, title, what, why, impact, importance) SELECT rowid, org_id, repo, semantic_key, pr_number, model, created_at, title, what, why, impact, importance FROM pr_summaries;

-- ── processed_items ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE processed_items_new (
  org_id     TEXT NOT NULL REFERENCES orgs(id),
  session_id TEXT NOT NULL,
  item_index INTEGER NOT NULL,
  item_type  TEXT NOT NULL,
  outcome    TEXT NOT NULL,
  ref        TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, session_id, item_index)
);
INSERT INTO processed_items_new (rowid, org_id, session_id, item_index, item_type, outcome, ref, created_at) SELECT rowid, org_id, session_id, item_index, item_type, outcome, ref, created_at FROM processed_items;

-- ── prompts ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE prompts_new (
  org_id          TEXT NOT NULL REFERENCES orgs(id),
  slug            TEXT NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  tags            TEXT NOT NULL DEFAULT '[]',
  author          TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  use_count       INTEGER NOT NULL DEFAULT 0,
  last_used_at    TEXT,
  deleted_at      TEXT,
  deleted_by      TEXT,
  PRIMARY KEY (org_id, slug)
);
INSERT INTO prompts_new (rowid, org_id, slug, title, description, tags, author, current_version, created_at, updated_at, use_count, last_used_at, deleted_at, deleted_by) SELECT rowid, org_id, slug, title, description, tags, author, current_version, created_at, updated_at, use_count, last_used_at, deleted_at, deleted_by FROM prompts;

-- ── prompt_versions ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE prompt_versions_new (
  org_id     TEXT NOT NULL REFERENCES orgs(id),
  slug       TEXT NOT NULL,
  version    INTEGER NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('draft','staged','published')),
  author     TEXT NOT NULL,
  summary    TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, slug, version),
  FOREIGN KEY (org_id, slug) REFERENCES prompts_new(org_id, slug) ON UPDATE CASCADE
);
INSERT INTO prompt_versions_new (rowid, org_id, slug, version, status, author, summary, body, created_at) SELECT rowid, org_id, slug, version, status, author, summary, body, created_at FROM prompt_versions;

-- ── repo_events ─────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE repo_events_new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id      TEXT NOT NULL REFERENCES orgs(id),
  repo        TEXT NOT NULL,
  semantic_key TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('push','pr','review','deploy','check','run')),
  ref         TEXT,
  sha         TEXT,
  number      INTEGER,
  env         TEXT,
  part        TEXT CHECK (part IS NULL OR part IN ('backend','frontend')),
  state       TEXT,
  name        TEXT,
  actor_login TEXT,
  title       TEXT,
  url         TEXT,
  count       INTEGER,
  raw         TEXT NOT NULL,
  provenance  TEXT NOT NULL CHECK (provenance IN ('webhook','backfill')),
  occurred_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  UNIQUE (org_id, repo, semantic_key)
);
INSERT INTO repo_events_new (id, org_id, repo, semantic_key, kind, ref, sha, number, env, part, state, name, actor_login, title, url, count, raw, provenance, occurred_at, recorded_at) SELECT id, org_id, repo, semantic_key, kind, ref, sha, number, env, part, state, name, actor_login, title, url, count, raw, provenance, occurred_at, recorded_at FROM repo_events;
INSERT INTO sqlite_sequence (name, seq) SELECT 'repo_events_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'repo_events_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'repo_events'), 0)) WHERE name = 'repo_events_new';

-- ── repo_metrics ────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE repo_metrics_new (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  metric TEXT NOT NULL,
  env    TEXT NOT NULL DEFAULT '',
  part   TEXT NOT NULL DEFAULT '',
  value  REAL NOT NULL,
  at     TEXT NOT NULL,
  UNIQUE (org_id, metric, env, part, at)
);
INSERT INTO repo_metrics_new (id, org_id, metric, env, part, value, at) SELECT id, org_id, metric, env, part, value, at FROM repo_metrics;
INSERT INTO sqlite_sequence (name, seq) SELECT 'repo_metrics_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'repo_metrics_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'repo_metrics'), 0)) WHERE name = 'repo_metrics_new';

-- ── repo_snapshots ──────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE repo_snapshots_new (
  org_id      TEXT NOT NULL REFERENCES orgs(id),
  kind        TEXT NOT NULL,
  json        TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  PRIMARY KEY (org_id, kind)
);
INSERT INTO repo_snapshots_new (rowid, org_id, kind, json, computed_at) SELECT rowid, org_id, kind, json, computed_at FROM repo_snapshots;

-- ── sprints ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE sprints_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  target_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming',   -- 'upcoming' | 'in_progress' | 'done'
  github_ref TEXT,                            -- JSON: a milestone number OR an array of issue numbers
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT
, phase TEXT, dates TEXT, summary TEXT, urgency TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('low', 'normal', 'high')), lead TEXT, domain TEXT CHECK (domain IN ('notifications', 'tickets', 'gate', 'feed', 'search', 'infra')), start_date TEXT, org_id TEXT NOT NULL REFERENCES orgs(id), completed_at TEXT, source_key TEXT);
INSERT INTO sprints_new (id, title, description, target_date, status, github_ref, created_at, created_by, updated_at, phase, dates, summary, urgency, lead, domain, start_date, org_id, completed_at, source_key) SELECT id, title, description, target_date, status, github_ref, created_at, created_by, updated_at, phase, dates, summary, urgency, lead, domain, start_date, org_id, completed_at, source_key FROM sprints;
INSERT INTO sqlite_sequence (name, seq) SELECT 'sprints_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'sprints_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'sprints'), 0)) WHERE name = 'sprints_new';

-- ── sprint_progress ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE sprint_progress_new (
  sprint_id INTEGER PRIMARY KEY REFERENCES sprints_new(id),
  closed INTEGER NOT NULL,
  total INTEGER NOT NULL,
  source TEXT NOT NULL,                -- 'event' | 'recompute'
  computed_at TEXT NOT NULL
, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO sprint_progress_new (sprint_id, closed, total, source, computed_at, org_id) SELECT sprint_id, closed, total, source, computed_at, org_id FROM sprint_progress;

-- ── sprint_resources ────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE sprint_resources_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sprint_id INTEGER NOT NULL REFERENCES sprints_new(id),
  url TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('github', 'figma', 'plain')),
  label TEXT NOT NULL,
  meta TEXT NOT NULL
, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO sprint_resources_new (id, sprint_id, url, kind, label, meta, org_id) SELECT id, sprint_id, url, kind, label, meta, org_id FROM sprint_resources;
INSERT INTO sqlite_sequence (name, seq) SELECT 'sprint_resources_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'sprint_resources_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'sprint_resources'), 0)) WHERE name = 'sprint_resources_new';

-- ── tickets ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE tickets_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('bug','request','question','access','other')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','in_progress','testing','done','declined')),
  requester TEXT NOT NULL REFERENCES persons(handle),
  parent_id INTEGER REFERENCES tickets_new(id),
  sprint_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'canopy' CHECK (source IN ('canopy','github')),
  source_ref TEXT,
  source_author TEXT,
  source_updated_at TEXT,
  board_rank REAL
, org_id TEXT NOT NULL REFERENCES orgs(id), number INTEGER);
INSERT INTO tickets_new (id, title, body, category, priority, status, requester, parent_id, sprint_id, created_at, updated_at, source, source_ref, source_author, source_updated_at, board_rank, org_id, number) SELECT id, title, body, category, priority, status, requester, parent_id, sprint_id, created_at, updated_at, source, source_ref, source_author, source_updated_at, board_rank, org_id, number FROM tickets;
INSERT INTO sqlite_sequence (name, seq) SELECT 'tickets_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'tickets_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'tickets'), 0)) WHERE name = 'tickets_new';

-- ── ticket_assignees ────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE ticket_assignees_new (
  ticket_id INTEGER NOT NULL REFERENCES tickets_new(id),
  login TEXT NOT NULL, org_id TEXT NOT NULL REFERENCES orgs(id),
  PRIMARY KEY (ticket_id, login)
);
INSERT INTO ticket_assignees_new (rowid, ticket_id, login, org_id) SELECT rowid, ticket_id, login, org_id FROM ticket_assignees;

-- ── ticket_comments ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE ticket_comments_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES tickets_new(id),
  author TEXT NOT NULL,                -- a person handle
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO ticket_comments_new (id, ticket_id, author, body, created_at, org_id) SELECT id, ticket_id, author, body, created_at, org_id FROM ticket_comments;
INSERT INTO sqlite_sequence (name, seq) SELECT 'ticket_comments_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'ticket_comments_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'ticket_comments'), 0)) WHERE name = 'ticket_comments_new';

-- ── ticket_events ───────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE ticket_events_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES tickets_new(id),
  actor TEXT NOT NULL,
  from_status TEXT CHECK (from_status IS NULL OR from_status IN ('submitted','in_progress','testing','done','declined')),
  to_status TEXT NOT NULL CHECK (to_status IN ('submitted','in_progress','testing','done','declined')),
  created_at TEXT NOT NULL
, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO ticket_events_new (id, ticket_id, actor, from_status, to_status, created_at, org_id) SELECT id, ticket_id, actor, from_status, to_status, created_at, org_id FROM ticket_events;
INSERT INTO sqlite_sequence (name, seq) SELECT 'ticket_events_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'ticket_events_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'ticket_events'), 0)) WHERE name = 'ticket_events_new';

-- ── ticket_links ────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE ticket_links_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES tickets_new(id),
  url TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('github','figma','plain')),
  label TEXT NOT NULL,
  meta TEXT NOT NULL,
  created_by TEXT NOT NULL,            -- a person handle
  created_at TEXT NOT NULL
, locked INTEGER NOT NULL DEFAULT 0, org_id TEXT NOT NULL REFERENCES orgs(id));
INSERT INTO ticket_links_new (id, ticket_id, url, kind, label, meta, created_by, created_at, locked, org_id) SELECT id, ticket_id, url, kind, label, meta, created_by, created_at, locked, org_id FROM ticket_links;
INSERT INTO sqlite_sequence (name, seq) SELECT 'ticket_links_new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'ticket_links_new');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'ticket_links'), 0)) WHERE name = 'ticket_links_new';

-- ── drop the old tables, children first ──────────────────────────────────────────────────────────────────────
DROP TABLE ticket_links;
DROP TABLE ticket_events;
DROP TABLE ticket_comments;
DROP TABLE ticket_assignees;
DROP TABLE tickets;
DROP TABLE sprint_resources;
DROP TABLE sprint_progress;
DROP TABLE sprints;
DROP TABLE repo_snapshots;
DROP TABLE repo_metrics;
DROP TABLE repo_events;
DROP TABLE prompt_versions;
DROP TABLE prompts;
DROP TABLE processed_items;
DROP TABLE pr_summaries;
DROP TABLE plan_versions;
DROP TABLE plan;
DROP TABLE oauth_grants;
DROP TABLE oauth_codes;
DROP TABLE notification_settings;
DROP TABLE notification_prefs;
DROP TABLE notification_policy;
DROP TABLE notification_outbox_bodies;
DROP TABLE notification_outbox;
DROP TABLE needs_triage;
DROP TABLE mcp_tokens;
DROP TABLE issue_summaries;
DROP TABLE identity_tasks;
DROP TABLE handoffs;
DROP TABLE handoff_upload_tokens;
DROP TABLE feed;
DROP TABLE events;
DROP TABLE entry_tags;
DROP TABLE doc_versions;
DROP TABLE docs;
DROP TABLE doc_images;
DROP TABLE doc_image_upload_tokens;
DROP TABLE artifact_versions;
DROP TABLE artifact_upload_tokens;
DROP TABLE artifact_links;
DROP TABLE artifact_pages;
DROP TABLE adrs;

-- ── rename, parents first ────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE adrs_new RENAME TO adrs;
ALTER TABLE artifact_pages_new RENAME TO artifact_pages;
ALTER TABLE artifact_links_new RENAME TO artifact_links;
ALTER TABLE artifact_upload_tokens_new RENAME TO artifact_upload_tokens;
ALTER TABLE artifact_versions_new RENAME TO artifact_versions;
ALTER TABLE doc_image_upload_tokens_new RENAME TO doc_image_upload_tokens;
ALTER TABLE doc_images_new RENAME TO doc_images;
ALTER TABLE docs_new RENAME TO docs;
ALTER TABLE doc_versions_new RENAME TO doc_versions;
ALTER TABLE entry_tags_new RENAME TO entry_tags;
ALTER TABLE events_new RENAME TO events;
ALTER TABLE feed_new RENAME TO feed;
ALTER TABLE handoff_upload_tokens_new RENAME TO handoff_upload_tokens;
ALTER TABLE handoffs_new RENAME TO handoffs;
ALTER TABLE identity_tasks_new RENAME TO identity_tasks;
ALTER TABLE issue_summaries_new RENAME TO issue_summaries;
ALTER TABLE mcp_tokens_new RENAME TO mcp_tokens;
ALTER TABLE needs_triage_new RENAME TO needs_triage;
ALTER TABLE notification_outbox_new RENAME TO notification_outbox;
ALTER TABLE notification_outbox_bodies_new RENAME TO notification_outbox_bodies;
ALTER TABLE notification_policy_new RENAME TO notification_policy;
ALTER TABLE notification_prefs_new RENAME TO notification_prefs;
ALTER TABLE notification_settings_new RENAME TO notification_settings;
ALTER TABLE oauth_codes_new RENAME TO oauth_codes;
ALTER TABLE oauth_grants_new RENAME TO oauth_grants;
ALTER TABLE plan_new RENAME TO plan;
ALTER TABLE plan_versions_new RENAME TO plan_versions;
ALTER TABLE pr_summaries_new RENAME TO pr_summaries;
ALTER TABLE processed_items_new RENAME TO processed_items;
ALTER TABLE prompts_new RENAME TO prompts;
ALTER TABLE prompt_versions_new RENAME TO prompt_versions;
ALTER TABLE repo_events_new RENAME TO repo_events;
ALTER TABLE repo_metrics_new RENAME TO repo_metrics;
ALTER TABLE repo_snapshots_new RENAME TO repo_snapshots;
ALTER TABLE sprints_new RENAME TO sprints;
ALTER TABLE sprint_progress_new RENAME TO sprint_progress;
ALTER TABLE sprint_resources_new RENAME TO sprint_resources;
ALTER TABLE tickets_new RENAME TO tickets;
ALTER TABLE ticket_assignees_new RENAME TO ticket_assignees;
ALTER TABLE ticket_comments_new RENAME TO ticket_comments;
ALTER TABLE ticket_events_new RENAME TO ticket_events;
ALTER TABLE ticket_links_new RENAME TO ticket_links;

-- ── the indexes, verbatim (the old ones went with the old tables) ────────────────────────────────────────────
CREATE INDEX idx_feed_created_at ON feed(created_at);
CREATE INDEX idx_adrs_hash         ON adrs(content_hash);
CREATE INDEX idx_notification_outbox_created ON notification_outbox(created_at);
CREATE INDEX idx_mcp_tokens_person ON mcp_tokens(person);
CREATE INDEX idx_ticket_assignees_login ON ticket_assignees(login);
CREATE INDEX idx_ticket_links_ticket ON ticket_links(ticket_id);
CREATE INDEX idx_ticket_comments_ticket ON ticket_comments(ticket_id, created_at);
CREATE INDEX idx_sprints_target_date ON sprints(target_date);
CREATE INDEX idx_sprint_resources_sprint ON sprint_resources(sprint_id);
CREATE INDEX idx_handoffs_recipient ON handoffs(recipient, status);
CREATE INDEX idx_handoffs_sender ON handoffs(sender, created_at);
CREATE INDEX idx_oauth_grants_person ON oauth_grants(person);
CREATE INDEX idx_artifact_links_target ON artifact_links(target_type, target_ref);
CREATE INDEX idx_tickets_status_updated ON tickets(status, updated_at);
CREATE INDEX idx_tickets_sprint ON tickets(sprint_id);
CREATE INDEX idx_tickets_parent ON tickets(parent_id);
CREATE INDEX idx_tickets_status_rank ON tickets(status, board_rank);
CREATE INDEX idx_ticket_events_ticket ON ticket_events(ticket_id, created_at);
CREATE UNIQUE INDEX idx_sprints_org_id ON sprints(org_id, id);
CREATE UNIQUE INDEX idx_tickets_org_id ON tickets(org_id, id);
CREATE UNIQUE INDEX idx_tickets_source_ref ON tickets(org_id, source_ref) WHERE source_ref IS NOT NULL;
CREATE UNIQUE INDEX idx_tickets_org_number ON tickets(org_id, number) WHERE number IS NOT NULL;
CREATE UNIQUE INDEX idx_handoffs_org_number ON handoffs(org_id, number) WHERE number IS NOT NULL;
CREATE INDEX idx_docs_space ON docs(space, section);
CREATE INDEX idx_doc_versions_slug ON doc_versions(slug);
CREATE INDEX idx_doc_versions_hash ON doc_versions(slug, content_hash);
CREATE INDEX idx_doc_versions_org_slug ON doc_versions(org_id, slug, content_hash);
CREATE INDEX idx_events_subject ON events(event_type, subject_login, occurred_at);
CREATE INDEX idx_events_ref ON events(event_type, ref_number, occurred_at);
CREATE INDEX idx_repo_events_kind_at ON repo_events(kind, occurred_at);
CREATE INDEX idx_repo_events_kind_number ON repo_events(kind, number, occurred_at);
CREATE INDEX idx_repo_events_kind_sha ON repo_events(kind, sha);
CREATE INDEX idx_repo_events_kind_ref ON repo_events(kind, ref, occurred_at);
CREATE INDEX idx_repo_events_deploys ON repo_events(kind, env, part, occurred_at);
CREATE INDEX idx_repo_metrics_series ON repo_metrics(metric, env, part, at);
CREATE INDEX idx_prompt_versions_org_slug ON prompt_versions(org_id, slug);
CREATE INDEX idx_artifact_pages_updated ON artifact_pages(updated_at);
CREATE INDEX idx_artifact_pages_author ON artifact_pages(author_id);
CREATE INDEX idx_adrs_hash_org ON adrs(org_id, content_hash);
CREATE INDEX idx_entry_tags_lookup ON entry_tags(entry_type, entry_id);
CREATE INDEX idx_entry_tags_item ON entry_tags(org_id, entry_type, entry_id);
CREATE INDEX idx_handoff_upload_tokens_expires ON handoff_upload_tokens(expires_at);
CREATE INDEX idx_docs_tree ON docs(org_id, space, parent_slug);
CREATE INDEX idx_doc_versions_import ON doc_versions(org_id, import_id);
CREATE INDEX idx_doc_versions_promoted ON doc_versions(org_id, promoted_at);
CREATE INDEX idx_artifact_pages_project ON artifact_pages (org_id, project_id) WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX idx_doc_versions_version ON doc_versions(org_id, slug, version);
CREATE UNIQUE INDEX idx_sprints_source_key ON sprints(org_id, source_key) WHERE source_key IS NOT NULL;

-- ── the triggers, verbatim and in their original order ───────────────────────────────────────────────────────
CREATE TRIGGER docs_fts_ai AFTER INSERT ON docs BEGIN
  DELETE FROM docs_fts WHERE slug = new.slug AND org_id = new.org_id;
  INSERT INTO docs_fts (slug, title, section, body, org_id) VALUES (new.slug, new.title, new.section, new.body, new.org_id);
END;
CREATE TRIGGER docs_fts_au AFTER UPDATE OF title, section, body ON docs BEGIN
  DELETE FROM docs_fts WHERE slug = new.slug AND org_id = new.org_id;
  INSERT INTO docs_fts (slug, title, section, body, org_id) VALUES (new.slug, new.title, new.section, new.body, new.org_id);
END;
CREATE TRIGGER docs_fts_ad AFTER DELETE ON docs BEGIN
  DELETE FROM docs_fts WHERE slug = old.slug AND org_id = old.org_id;
END;
CREATE TRIGGER feed_fts_ai AFTER INSERT ON feed BEGIN
  INSERT INTO feed_fts (feed_id, summary, body, org_id) VALUES (CAST(new.id AS TEXT), new.summary, new.body, new.org_id);
END;
CREATE TRIGGER feed_fts_ad AFTER DELETE ON feed BEGIN
  DELETE FROM feed_fts WHERE feed_id = CAST(old.id AS TEXT) AND org_id = old.org_id;
END;
CREATE TRIGGER adrs_fts_ai AFTER INSERT ON adrs BEGIN
  INSERT INTO adrs_fts (adr_id, title, context, decision, rationale, org_id)
    VALUES (CAST(new.id AS TEXT), new.title, new.context, new.decision, new.rationale, new.org_id);
END;
CREATE TRIGGER adrs_fts_ad AFTER DELETE ON adrs BEGIN
  DELETE FROM adrs_fts WHERE adr_id = CAST(old.id AS TEXT) AND org_id = old.org_id;
END;
CREATE TRIGGER roadmap_fts_plan_au AFTER UPDATE OF narrative ON plan BEGIN
  DELETE FROM roadmap_fts WHERE ref = 'plan' AND org_id = new.org_id;
  INSERT INTO roadmap_fts (ref, title, body, org_id)
    SELECT 'plan', 'Roadmap plan', new.narrative, new.org_id WHERE new.narrative != '';
END;
CREATE TRIGGER roadmap_fts_sprint_ai AFTER INSERT ON sprints BEGIN
  DELETE FROM roadmap_fts WHERE ref = 'sprint:' || new.id AND org_id = new.org_id;
  INSERT INTO roadmap_fts (ref, title, body, org_id)
    VALUES ('sprint:' || new.id, new.title,
            COALESCE(new.description, '') || ' ' || COALESCE(new.summary, '') || ' ' ||
            COALESCE(new.phase, '') || ' ' || COALESCE(new.status, ''), new.org_id);
END;
CREATE TRIGGER roadmap_fts_sprint_au AFTER UPDATE OF title, description, summary, phase, status ON sprints BEGIN
  DELETE FROM roadmap_fts WHERE ref = 'sprint:' || new.id AND org_id = new.org_id;
  INSERT INTO roadmap_fts (ref, title, body, org_id)
    VALUES ('sprint:' || new.id, new.title,
            COALESCE(new.description, '') || ' ' || COALESCE(new.summary, '') || ' ' ||
            COALESCE(new.phase, '') || ' ' || COALESCE(new.status, ''), new.org_id);
END;
CREATE TRIGGER roadmap_fts_sprint_ad AFTER DELETE ON sprints BEGIN
  DELETE FROM roadmap_fts WHERE ref = 'sprint:' || old.id AND org_id = old.org_id;
END;
CREATE TRIGGER tickets_fts_ai AFTER INSERT ON tickets BEGIN
  DELETE FROM tickets_fts WHERE ticket_id = CAST(new.id AS TEXT) AND org_id = new.org_id;
  INSERT INTO tickets_fts (ticket_id, title, body, org_id) VALUES (CAST(new.id AS TEXT), new.title, new.body, new.org_id);
END;
CREATE TRIGGER tickets_fts_au AFTER UPDATE OF title, body ON tickets BEGIN
  DELETE FROM tickets_fts WHERE ticket_id = CAST(new.id AS TEXT) AND org_id = new.org_id;
  INSERT INTO tickets_fts (ticket_id, title, body, org_id) VALUES (CAST(new.id AS TEXT), new.title, new.body, new.org_id);
END;
CREATE TRIGGER tickets_fts_ad AFTER DELETE ON tickets BEGIN
  DELETE FROM tickets_fts WHERE ticket_id = CAST(old.id AS TEXT) AND org_id = old.org_id;
END;
CREATE TRIGGER prompts_fts_ai AFTER INSERT ON prompts BEGIN
  DELETE FROM prompts_fts WHERE slug = new.slug AND org_id = new.org_id;
  INSERT INTO prompts_fts (slug, title, description, body, tags, org_id)
    SELECT p.slug, p.title, p.description, COALESCE(v.body, ''), p.tags, p.org_id
    FROM prompts p LEFT JOIN prompt_versions v ON v.org_id = p.org_id AND v.slug = p.slug AND v.version = p.current_version
    WHERE p.org_id = new.org_id AND p.slug = new.slug AND p.deleted_at IS NULL;
END;
CREATE TRIGGER prompts_fts_au AFTER UPDATE OF slug, title, description, tags, current_version, deleted_at ON prompts BEGIN
  DELETE FROM prompts_fts WHERE slug = old.slug AND org_id = old.org_id;
  DELETE FROM prompts_fts WHERE slug = new.slug AND org_id = new.org_id;
  INSERT INTO prompts_fts (slug, title, description, body, tags, org_id)
    SELECT p.slug, p.title, p.description, COALESCE(v.body, ''), p.tags, p.org_id
    FROM prompts p LEFT JOIN prompt_versions v ON v.org_id = p.org_id AND v.slug = p.slug AND v.version = p.current_version
    WHERE p.org_id = new.org_id AND p.slug = new.slug AND p.deleted_at IS NULL;
END;
CREATE TRIGGER prompts_fts_ad AFTER DELETE ON prompts BEGIN
  DELETE FROM prompts_fts WHERE slug = old.slug AND org_id = old.org_id;
END;
CREATE TRIGGER prompts_fts_vai AFTER INSERT ON prompt_versions BEGIN
  DELETE FROM prompts_fts WHERE slug = new.slug AND org_id = new.org_id;
  INSERT INTO prompts_fts (slug, title, description, body, tags, org_id)
    SELECT p.slug, p.title, p.description, COALESCE(v.body, ''), p.tags, p.org_id
    FROM prompts p LEFT JOIN prompt_versions v ON v.org_id = p.org_id AND v.slug = p.slug AND v.version = p.current_version
    WHERE p.org_id = new.org_id AND p.slug = new.slug AND p.deleted_at IS NULL;
END;
CREATE TRIGGER prompts_fts_vau AFTER UPDATE ON prompt_versions BEGIN
  DELETE FROM prompts_fts WHERE slug = new.slug AND org_id = new.org_id;
  INSERT INTO prompts_fts (slug, title, description, body, tags, org_id)
    SELECT p.slug, p.title, p.description, COALESCE(v.body, ''), p.tags, p.org_id
    FROM prompts p LEFT JOIN prompt_versions v ON v.org_id = p.org_id AND v.slug = p.slug AND v.version = p.current_version
    WHERE p.org_id = new.org_id AND p.slug = new.slug AND p.deleted_at IS NULL;
END;
CREATE TRIGGER artifacts_fts_ad AFTER DELETE ON artifact_pages BEGIN
  DELETE FROM artifacts_fts WHERE page_id = CAST(old.id AS TEXT) AND org_id = old.org_id;
END;
CREATE TRIGGER oauth_grants_revoked_au AFTER UPDATE OF revoked_at ON oauth_grants
WHEN new.revoked_at IS NOT NULL BEGIN
  DELETE FROM oauth_grant_orgs WHERE grant_id = new.id;
END;
CREATE TRIGGER tickets_number_ai AFTER INSERT ON tickets WHEN new.number IS NULL BEGIN
  INSERT OR IGNORE INTO org_counters (org_id, name, value) VALUES (new.org_id, 'ticket', 0);
  UPDATE org_counters SET value = value + 1 WHERE org_id = new.org_id AND name = 'ticket';
  UPDATE tickets SET number = (SELECT value FROM org_counters WHERE org_id = new.org_id AND name = 'ticket') WHERE id = new.id;
END;
CREATE TRIGGER handoffs_number_ai AFTER INSERT ON handoffs WHEN new.number IS NULL BEGIN
  INSERT OR IGNORE INTO org_counters (org_id, name, value) VALUES (new.org_id, 'handoff', 0);
  UPDATE org_counters SET value = value + 1 WHERE org_id = new.org_id AND name = 'handoff';
  UPDATE handoffs SET number = (SELECT value FROM org_counters WHERE org_id = new.org_id AND name = 'handoff') WHERE id = new.id;
END;

-- ── guard: no dangling reference anywhere this section touched ──────────────────────────────────────────────
CREATE TABLE _nd_fk_guard (violations INTEGER NOT NULL CHECK (violations = 0));
INSERT INTO _nd_fk_guard (violations) SELECT
    (SELECT COUNT(*) FROM pragma_foreign_key_check('adrs'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('artifact_pages'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('artifact_links'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('artifact_upload_tokens'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('artifact_versions'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('doc_image_upload_tokens'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('doc_images'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('docs'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('doc_versions'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('entry_tags'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('events'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('feed'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('handoff_upload_tokens'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('handoffs'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('identity_tasks'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('issue_summaries'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('mcp_tokens'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('needs_triage'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('notification_outbox'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('notification_outbox_bodies'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('notification_policy'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('notification_prefs'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('notification_settings'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('oauth_codes'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('oauth_grants'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('plan'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('plan_versions'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('pr_summaries'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('processed_items'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('prompts'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('prompt_versions'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('repo_events'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('repo_metrics'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('repo_snapshots'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('sprints'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('sprint_progress'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('sprint_resources'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('tickets'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('ticket_assignees'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('ticket_comments'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('ticket_events'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('ticket_links'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('oauth_grant_orgs'))
  + (SELECT COUNT(*) FROM pragma_foreign_key_check('oauth_tokens'));
DROP TABLE _nd_fk_guard;

PRAGMA defer_foreign_keys = false;


-- ═══ 2 · The seed org — removed only where it is provably untouched ═══════════════════════════════════════════
-- 0042 (with 0056, 0057, 0070, 0078, 0081) seeds `org_saplinglearn` into EVERY database, a fresh self-hosted one
-- included, where nobody is its member but it is active, so the repo cron pings its health URLs. It is removed here
-- only when it is still exactly what the migrations made: the slug and `created_by` 0042 gave it, no billing
-- customer, no member, no invite, every per-org counter still 0 (a ticket, handoff or link ever numbered, even if
-- deleted since, moved one), no row in any org table but the ten the migrations seed it
-- (doc_spaces, identity_tasks, notification_settings, org_counters, org_environment_parts, org_environments, org_repos, org_tags, plan, repo_apps), and no billing checkout or gift code naming it.
-- On trov.dev, or any database where anyone joined, was invited to or wrote to that org, the mark below matches
-- nothing and every later statement deletes nothing. (Replaces scripts/self-host/clean-seed.sql, which did this by
-- hand on a new self-hosted database.)
--
-- Step 1 marks the org (`created_by` = '0097-unused-seed'); step 2 un-marks it if ANY of the 98 other org tables
-- holds a row of it (in groups of ten, to stay well inside D1's expression limits); step 3 deletes the marked
-- org's rows, children first, and the org last. The other orgs are never looked at.

UPDATE orgs SET created_by = '0097-unused-seed'
 WHERE id = 'org_saplinglearn' AND slug = 'saplinglearn' AND created_by = 'migration'
   AND billing_customer_id IS NULL AND billing_subscription_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM memberships WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM org_invites WHERE org_id = orgs.id)
   AND NOT EXISTS (SELECT 1 FROM org_counters WHERE org_id = orgs.id AND value <> 0);

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM adrs WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM agent_link_notes WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM agent_links WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ai_dirty WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ai_feedback WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ai_sessions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ai_suggestions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM artifact_links WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM artifact_pages WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM artifact_upload_tokens WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM artifact_versions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ask_flags WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM chat_actions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM chat_artifacts WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM chat_messages WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM chat_thread_people WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM chat_threads WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM commit_paths WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM digest_highlights WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM doc_image_upload_tokens WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM doc_images WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM doc_imports WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM doc_links WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM doc_space_owners WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM doc_versions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM docs WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM entry_tags WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM events WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM feed WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM handoff_upload_tokens WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM handoffs WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM hosting_deploys WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM hosting_poll_state WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM issue_summaries WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM library_prefs WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM mcp_tokens WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM needs_triage WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM notification_outbox WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM notification_outbox_bodies WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM notification_person_prefs WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM notification_policy WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM notification_prefs WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM oauth_codes WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM oauth_grant_orgs WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM oauth_grants WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_admin_audit WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_ai_settings WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_audit WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_github_installation_repos WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_github_installations WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM org_hosting_connections WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_insights WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_integration_config WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_keys WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_login_map WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_sandboxes WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_secrets WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_tag_runs WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_tag_suggestions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM org_usage_daily WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM person_ask_settings WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM person_brief WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM plan_versions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM pr_file_reads WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM pr_files WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM pr_summaries WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM pr_themes WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM processed_items WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM project_members WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM project_pins WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM projects WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM prompt_versions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM prompts WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM releases WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM repo_app_suggestions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM repo_events WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM repo_metrics WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM repo_scans WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM repo_settings WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM repo_snapshots WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM repo_state WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM repo_theme_captions WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM repo_themes WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM resource_capacities WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM resource_holds WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM sandbox_events WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM sandbox_profiles WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM sandbox_reservations WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM sandbox_usage_daily WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM sprint_progress WHERE org_id = orgs.id));

UPDATE orgs SET created_by = 'migration'
 WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed'
   AND (EXISTS (SELECT 1 FROM sprint_resources WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM sprints WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM sync_runs WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ticket_assignees WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ticket_comments WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ticket_events WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM ticket_links WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM tickets WHERE org_id = orgs.id)
     OR EXISTS (SELECT 1 FROM billing_checkouts WHERE for_org = orgs.id)
     OR EXISTS (SELECT 1 FROM org_grants WHERE used_org = orgs.id));

DELETE FROM repo_apps WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM plan WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM org_tags WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM org_repos WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM org_environment_parts WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM org_environments WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM org_counters WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM notification_settings WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM identity_tasks WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM doc_spaces WHERE org_id IN (SELECT id FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed');
DELETE FROM orgs WHERE id = 'org_saplinglearn' AND created_by = '0097-unused-seed';
