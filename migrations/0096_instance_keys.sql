-- 0096_instance_keys: KEYS SAVED IN THE APP on a self-hosted instance (docs/architecture/env.md › Keys saved in the
-- app; organizations.md › Platform › Instance; shared/instance-keys-core.ts). A superadmin may paste the optional Worker
-- keys (Anthropic, Resend and MAIL_FROM, the GitHub App's four, a sign-in provider's client id and secret) in
-- Platform › Instance instead of `wrangler secret put`. One row per Worker name. Read by ONE resolver
-- (src/data/instance-keys.ts `withInstanceKeys`) and only while TROV_SELF_HOSTED is on; a Worker secret or var that is
-- set always wins. On trov.dev nothing reads or writes this table: it stays empty.
--
-- A PLATFORM table: no org_id (it belongs to no org), reached only through src/data/platform-sql.ts.
--   · name            the Worker name the row stands in for (`ANTHROPIC_API_KEY`, …); the list is the code's
--                     (`INSTANCE_KEY_NAMES`), not a CHECK, so a later key needs no rebuild.
--   · ciphertext, iv  the value, AES-256-GCM under the row's own data key, bound by its AAD to `name`.
--   · wrapped_key, wrap_iv, kek_fingerprint
--                     that data key, wrapped by TROV_KEK (the same envelope as an org's `org_keys`, src/data/secrets.ts:
--                     the KEK never encrypts a value itself). A new data key on every save. The fingerprint picks
--                     TROV_KEK or TROV_KEK_PREVIOUS during a KEK rotation.
--   · hint_last4      the last 4 characters of an id, slug or address, of a secret only from 16 characters on, '' for
--                     the App's .pem. The only part of a value any route returns.
--   · updated_at, updated_by
--                     the last save; `updated_by` is a HANDLE (HANDLE_COLUMNS).
-- Changes are audited in `org_admin_audit` with org_id NULL (`instance.key.set` / `instance.key.clear`), naming the
-- keys and never a value.
--
-- ADDITIVE ONLY: one new table, no data change. Rollback by hand (the old Worker names none of it):
--   DROP TABLE instance_keys; DELETE FROM org_admin_audit WHERE action LIKE 'instance.key.%';
-- then DELETE FROM d1_migrations WHERE name = '0096_instance_keys.sql'.
CREATE TABLE IF NOT EXISTS instance_keys (
  name            TEXT PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 64),
  ciphertext      TEXT NOT NULL,
  iv              TEXT NOT NULL,
  wrapped_key     TEXT NOT NULL,
  wrap_iv         TEXT NOT NULL,
  kek_fingerprint TEXT NOT NULL,
  hint_last4      TEXT NOT NULL DEFAULT '',
  updated_at      TEXT NOT NULL,
  updated_by      TEXT NOT NULL
);
