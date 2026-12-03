-- 0091_sandbox_costs: what sandboxes cost (docs/architecture/sandboxes.md › Costs). Daytona bills Trov's account per
-- second for each sandbox's CPU, memory and disk; its usage API says what it billed, per sandbox and per window. The
-- hourly cron copies that into D1 (src/sandboxes/costs.ts), so no screen ever asks Daytona (invariant 7). ADDITIVE:
--   · sandbox_usage_daily — one row per (org, sandbox, UTC day) the sandbox was billed for: CPU-, memory- and
--     disk-seconds and the price in US dollars, as Daytona reported them at `synced_at`. A day is re-read until it is
--     over (the cron reads today and yesterday every hour), so today's row grows. Org-keyed (ORG_TABLES).
--   · sandbox_account_daily — the whole Daytona account's bill per UTC day (no org: the account also runs sandboxes
--     Trov did not create). Platform › Sandboxes subtracts Trov's rows from it to show "other use on the account".
--   · org_sandboxes gains the sandbox's size (`cpu`, `memory_gib`, `disk_gib` — fixed for its life: a size is a
--     snapshot) and the last state the runner reported (`live_state`, `live_at`). The size turns CPU-seconds into
--     running time and gives a running sandbox's cost per hour.
-- Rollback by hand:
--   DROP TABLE sandbox_usage_daily; DROP TABLE sandbox_account_daily;
--   ALTER TABLE org_sandboxes DROP COLUMN cpu; ALTER TABLE org_sandboxes DROP COLUMN memory_gib;
--   ALTER TABLE org_sandboxes DROP COLUMN disk_gib; ALTER TABLE org_sandboxes DROP COLUMN live_state;
--   ALTER TABLE org_sandboxes DROP COLUMN live_at;
-- then DELETE FROM d1_migrations WHERE name = '0091_sandbox_costs.sql'.
CREATE TABLE IF NOT EXISTS sandbox_usage_daily (
  org_id      TEXT NOT NULL REFERENCES orgs(id),
  sandbox_id  TEXT NOT NULL,
  day         TEXT NOT NULL CHECK (length(day) = 10),
  cpu_s       INTEGER NOT NULL DEFAULT 0,
  ram_gib_s   INTEGER NOT NULL DEFAULT 0,
  disk_gib_s  INTEGER NOT NULL DEFAULT 0,
  price_usd   REAL NOT NULL DEFAULT 0,
  synced_at   TEXT NOT NULL,
  PRIMARY KEY (org_id, sandbox_id, day)
);
CREATE INDEX IF NOT EXISTS idx_sandbox_usage_day ON sandbox_usage_daily (org_id, day);

CREATE TABLE IF NOT EXISTS sandbox_account_daily (
  day         TEXT PRIMARY KEY CHECK (length(day) = 10),
  sandboxes   INTEGER NOT NULL DEFAULT 0,
  cpu_s       INTEGER NOT NULL DEFAULT 0,
  ram_gib_s   INTEGER NOT NULL DEFAULT 0,
  disk_gib_s  INTEGER NOT NULL DEFAULT 0,
  price_usd   REAL NOT NULL DEFAULT 0,
  synced_at   TEXT NOT NULL
);

ALTER TABLE org_sandboxes ADD COLUMN cpu REAL;
ALTER TABLE org_sandboxes ADD COLUMN memory_gib REAL;
ALTER TABLE org_sandboxes ADD COLUMN disk_gib REAL;
ALTER TABLE org_sandboxes ADD COLUMN live_state TEXT;
ALTER TABLE org_sandboxes ADD COLUMN live_at TEXT;
