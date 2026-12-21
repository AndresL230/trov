// Instance keys (0096_instance_keys; docs/architecture/env.md › Keys saved in the app): a SELF-HOSTED instance's optional
// Worker keys, pasted by a superadmin in Platform › Instance. The table is a platform one (no org_id), reached only
// through ./platform-sql.ts; a value is sealed and opened only in ./secrets.ts.
//
// THE RESOLVER is `withInstanceKeys`: src/index.ts calls it once per request (`fetch`) and once per cron invocation
// (`scheduled`), and every reader of these names (the AI client and its eligibility, the mail sender, the GitHub App's
// JWT, installation tokens and webhook HMAC, the OAuth login and callback, `GET /api/instance`'s provider flags,
// Platform › Instance) reads them off the Env it returns, exactly as it read the Worker's. Precedence, per name:
//   1. a Worker secret or var that is set (non-empty after trimming) ALWAYS wins;
//   2. else the stored value, but only while TROV_SELF_HOSTED is on;
//   3. else nothing (the name stays as the Worker left it).
// Not self-hosted (trov.dev): the very same Env object comes back and this table is never read. Nothing is cached
// across requests: the merged Env lives as long as the request or the cron run that asked for it.
//
// Nothing here logs a value; every log line is fixed text and at most a Worker NAME.
import type { Env } from "../env";
import { selfHosted } from "../instance";
import { INSTANCE_KEY_NAMES, type InstanceKeyName } from "@shared/instance-keys-core";
import { kekOf, platform } from "./context";
import { all, batch, nowIso, ph, stmt, type PlatformContext, type Stmt } from "./platform-sql";
import { openInstanceKey, sealInstanceKey, type InstanceSealed } from "./secrets";

/** The Worker's own Env behind a merged one (non-enumerable, so it is never serialised or spread along). */
const RAW = Symbol("instance-keys.raw");

type Named = Record<string, unknown>;

/** Is a Worker value set? A string with something in it; `""` (the template's empty vars) is unset. */
export const envSet = (v: unknown): boolean => typeof v === "string" && v.trim() !== "";

/** The Env as the Worker was given it: what decides `source: "env"`, never the merged values. */
export const rawEnvOf = (env: Env): Env => ((env as unknown as Record<symbol, Env | undefined>)[RAW] ?? env);

let loggedRead = false;

/**
 * The Env with each instance key the Worker leaves empty filled in from the store (see the header for the rule). A
 * stored Resend key also turns sending on (`NOTIFICATIONS_MODE = "resend"`) when the Worker leaves that var empty; a
 * set `NOTIFICATIONS_MODE` wins like any other var. A failed read (no table yet, D1 down, no usable TROV_KEK) or a row
 * that does not open is logged by name and skipped: the Worker's own Env is used, never a 500.
 */
export async function withInstanceKeys(env: Env): Promise<Env> {
  if (!selfHosted(env)) return env;
  const vars = env as unknown as Named;
  const missing = INSTANCE_KEY_NAMES.filter((n) => !envSet(vars[n]));
  if (!missing.length) return env;
  const p = platform(env, "system");
  let rows: (InstanceSealed & { name: string })[];
  try {
    rows = await all(p, `SELECT name, ciphertext, iv, wrapped_key, wrap_iv, kek_fingerprint FROM instance_keys WHERE name IN (${ph(missing.length)})`, ...missing);
  } catch (e) {
    if (!loggedRead) { loggedRead = true; console.error("instance keys: the store could not be read", e instanceof Error ? e.name : "error"); }
    return env;
  }
  if (!rows.length) return env;
  const filled: Named = {};
  for (const row of rows) {
    try {
      filled[row.name] = await openInstanceKey(kekOf(p), row.name, row);
    } catch (e) {
      console.error("instance keys: a stored key could not be opened", row.name, e instanceof Error ? e.name : "error");
    }
  }
  if (!Object.keys(filled).length) return env;
  if (envSet(filled.RESEND_API_KEY) && !envSet(vars.NOTIFICATIONS_MODE)) filled.NOTIFICATIONS_MODE = "resend";
  const merged = { ...env, ...filled } as Env;
  Object.defineProperty(merged, RAW, { value: rawEnvOf(env), enumerable: false });
  return merged;
}

// ── the store's rows, without their values ───────────────────────────────────

/** What a route may read of a row: never `ciphertext`, `iv` or the wrapped key. */
export interface InstanceKeyMeta { name: string; hint_last4: string; updated_at: string; updated_by: string }

export const listInstanceKeyMeta = (p: PlatformContext): Promise<InstanceKeyMeta[]> =>
  all<InstanceKeyMeta>(p, `SELECT name, hint_last4, updated_at, updated_by FROM instance_keys ORDER BY name`);

/** Store `values` (already checked and normalized by the caller) in ONE batch, each sealed under a fresh data key, with
 *  one `instance.key.set` audit row naming the group and the keys (never a value or a hint). `hints` are the
 *  `hint_last4` the caller worked out (shared/instance-keys-core.ts `instanceKeyHint`). */
export async function saveInstanceKeys(p: PlatformContext, group: string, values: readonly { name: InstanceKeyName; value: string; hint: string }[]): Promise<void> {
  if (!values.length) return;
  const at = nowIso();
  const stmts: Stmt[] = [];
  for (const v of values) {
    const s = await sealInstanceKey(kekOf(p), v.name, v.value);
    stmts.push(stmt(p,
      `INSERT INTO instance_keys (name, ciphertext, iv, wrapped_key, wrap_iv, kek_fingerprint, hint_last4, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv, wrapped_key = excluded.wrapped_key, wrap_iv = excluded.wrap_iv,
         kek_fingerprint = excluded.kek_fingerprint, hint_last4 = excluded.hint_last4, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      v.name, s.ciphertext, s.iv, s.wrapped_key, s.wrap_iv, s.kek_fingerprint, v.hint, at, p.actor));
  }
  stmts.push(stmt(p, `INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) VALUES (NULL, ?, 'instance.key.set', ?, ?, ?)`,
    p.actor, group, JSON.stringify({ keys: values.map((v) => v.name) }), at));
  await batch(p, stmts);
}

/** Delete the stored `names` (a group's), audited `instance.key.clear` when any row went. How many went. */
export async function clearInstanceKeys(p: PlatformContext, group: string, names: readonly InstanceKeyName[]): Promise<number> {
  if (!names.length) return 0;
  const at = nowIso();
  const [del] = await batch(p, [
    stmt(p, `DELETE FROM instance_keys WHERE name IN (${ph(names.length)})`, ...names),
    stmt(p, `INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) SELECT NULL, ?, 'instance.key.clear', ?, ?, ? WHERE changes() > 0`,
      p.actor, group, JSON.stringify({ keys: [...names] }), at),
  ]);
  return del.meta.changes ?? 0;
}
