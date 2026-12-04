-- 0092_sandbox_reservations: the `sandboxes` limit, taken before Daytona is asked (docs/architecture/sandboxes.md ›
-- Keeping the count honest; security audit 1203, AUD-T1-04). A sandbox_create used to check the limit and write the
-- row that counts only after Daytona answered (up to 90 seconds), so every create that started in that time passed.
-- ADDITIVE:
--   · sandbox_reservations — one row per sandbox_create that is waiting for Daytona: its slot. It is inserted by ONE
--     guarded statement that only succeeds while the org's live sandboxes plus its reservations are under the limit
--     (src/plans/gate.ts `reserveSandboxSlot`), and deleted in the batch that writes the sandbox's `org_sandboxes` row,
--     or when Daytona created nothing. `id` is the create's own random id; nothing names a person. A row older than
--     five minutes was left by a create that died: it no longer counts and the next create deletes it.
--     Org-keyed (ORG_TABLES). It is never a sandbox: no read of `org_sandboxes` sees it.
-- Rollback by hand:
--   DROP TABLE sandbox_reservations;
-- then DELETE FROM d1_migrations WHERE name = '0092_sandbox_reservations.sql'.
CREATE TABLE IF NOT EXISTS sandbox_reservations (
  org_id      TEXT NOT NULL REFERENCES orgs(id),
  id          TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (org_id, id)
);
