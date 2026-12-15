-- 0095_resource_holds: RESOURCE HOLDS — agent sessions telling each other what they are using
-- (docs/superpowers/specs/2026-12-15-resource-holds.md; docs/architecture/handoffs-prompts.md › Resource holds;
-- src/tools/holds.ts). A hold is one session's lease on a named resource: a build slot or a port on a person's own
-- machine (`personal`, seen by that person's sessions only), or something the organization shares, like a staging
-- database (`shared`). It is not knowledge: no gate, no feed. It reuses the agent links' plumbing (0078_agent_links):
-- the session id, and `link_inbox`, which now also hands a session its hold notices.
-- ADDITIVE:
--   · orgs.agent_holds — 1 (the default): an agent may take a hold by itself. 0: `hold_resource` is refused over MCP
--     and the pre-command check says nothing; reads still work. An admin's switch, audited (`org.agent_holds`).
--   · resource_holds — one row per hold or wait. `id` is the row's own random id (nothing is numbered per org).
--     `state`: `held` (a lease, live while `expires_at` is ahead) or `waiting` (a blocked session asked to be told;
--     live the same way) — and the ends: `released` (by its session, or by a person on the web: `ended_by`),
--     `expired` (a hold whose lease ran out), `notified` (a wait answered: the resource had room), `dropped` (a
--     wait whose hour ran out). `told_at`: when the hold's own session was told its lease ran out (once).
--     LIVE is one predicate everywhere, `state = … AND expires_at > now` (shared/holds.ts): a lease that ran out
--     frees its resource at once; the cron only catches the row up, and deletes ended rows after 7 days.
--     `holder` and `ended_by` are HANDLES (HANDLE_COLUMNS). `agent_session` (never `session`: Trov has its own
--     `ai_sessions`) is whatever id the agent sent, as on a link's side.
--   · resource_capacities — how many holds a resource takes at once when a person raised it above 1. `owner` is the
--     person's handle for a personal resource and '' for a shared one (an admin's). `owner` and `set_by` are handles.
-- Both tables are org-keyed (ORG_TABLES).
-- Rollback by hand (the old Worker names none of it):
--   DROP TABLE resource_capacities; DROP TABLE resource_holds; ALTER TABLE orgs DROP COLUMN agent_holds;
-- then DELETE FROM d1_migrations WHERE name = '0095_resource_holds.sql'.
ALTER TABLE orgs ADD COLUMN agent_holds INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS resource_holds (
  org_id         TEXT NOT NULL REFERENCES orgs(id),
  id             TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  scope          TEXT NOT NULL CHECK (scope IN ('personal','shared')),
  resource       TEXT NOT NULL CHECK (length(resource) BETWEEN 1 AND 120),
  holder         TEXT NOT NULL COLLATE NOCASE,
  agent_session  TEXT NOT NULL CHECK (length(agent_session) BETWEEN 1 AND 128),
  state          TEXT NOT NULL CHECK (state IN ('held','waiting','released','expired','notified','dropped')),
  note           TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 280),
  repo           TEXT,                    -- the repository the session said it works in, when it said one
  created_at     TEXT NOT NULL,
  expires_at     TEXT NOT NULL,           -- a hold's lease end; a wait's last moment
  ended_at       TEXT,
  ended_by       TEXT COLLATE NOCASE,     -- only for a release: the holder, or the admin who freed a shared hold
  told_at        TEXT,
  PRIMARY KEY (org_id, id)
);
-- Who holds a resource now (the capacity check, the lists), a session's own rows (renew, release, the inbox), a
-- person's live rows (the caps, the pre-command check), and the cron's sweep.
CREATE INDEX IF NOT EXISTS idx_resource_holds_resource ON resource_holds(org_id, scope, resource, state, expires_at);
CREATE INDEX IF NOT EXISTS idx_resource_holds_session ON resource_holds(org_id, agent_session, state);
CREATE INDEX IF NOT EXISTS idx_resource_holds_holder ON resource_holds(org_id, holder, state);
CREATE INDEX IF NOT EXISTS idx_resource_holds_sweep ON resource_holds(state, expires_at);

CREATE TABLE IF NOT EXISTS resource_capacities (
  org_id    TEXT NOT NULL REFERENCES orgs(id),
  scope     TEXT NOT NULL CHECK (scope IN ('personal','shared')),
  owner     TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  resource  TEXT NOT NULL CHECK (length(resource) BETWEEN 1 AND 120),
  capacity  INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 8),
  set_by    TEXT NOT NULL COLLATE NOCASE,
  set_at    TEXT NOT NULL,
  PRIMARY KEY (org_id, scope, owner, resource)
);
