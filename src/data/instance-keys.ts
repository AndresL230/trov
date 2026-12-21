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
// Not self-hosted (trov.dev): the very same Env object comes back and this table is never read.
//
// CACHE: what the store gave (the opened values and the names that would not open, never the merged Env) is kept per
// isolate for INSTANCE_KEYS_CACHE_MS (60 s), keyed by the database binding and the set of names the Worker leaves
// empty. A save, a clear or a re-encrypt in THIS isolate drops it at once; any other isolate picks the change up within
// 60 s. Platform › Instance › Keys reads with `{ fresh: true }`, so the panel always shows the store as it is.
//
// DEGRADED: a row that does not open (a TROV_KEK that changed, TROV_KEK_PREVIOUS removed too early) is skipped and its
// NAME is logged once per isolate; the Env carries the names (`unreadableInstanceKeys`), so the panel says "Can't be
// read". A store that cannot be read at all (D1 down, no table yet) gives the Worker's own values, logged once, and the
// Env says so (`instanceKeysUnread`): the first-run page is then NOT shown for a missing sign-in provider (src/index.ts),
// since the provider may only be in the store. Nothing is cached after a failed read, so the next request asks again.
//
// Nothing here logs a value; every log line is fixed text and at most a Worker NAME.
import type { Env } from "../env";
import { selfHosted } from "../instance";
import { INSTANCE_KEY_NAMES, type InstanceKeyName } from "@shared/instance-keys-core";
import { kekOf, platform } from "./context";
import { all, batch, nowIso, ph, stmt, type PlatformContext, type Stmt } from "./platform-sql";
import { currentKekFingerprint, openInstanceKey, sealInstanceKey, type InstanceSealed } from "./secrets";

/** The Worker's own Env behind a merged one (non-enumerable, so it is never serialised or spread along). */
const RAW = Symbol("instance-keys.raw");
/** The stored names that would not open (non-enumerable). */
const UNREADABLE = Symbol("instance-keys.unreadable");
/** The store could not be read at all (non-enumerable). */
const UNREAD = Symbol("instance-keys.unread");

type Named = Record<string, unknown>;
type Marked = Record<symbol, unknown>;

/** How long an isolate keeps what the store gave before it asks again. */
export const INSTANCE_KEYS_CACHE_MS = 60_000;

/** Is a Worker value set? A string with something in it; `""` (the template's empty vars) is unset. */
export const envSet = (v: unknown): boolean => typeof v === "string" && v.trim() !== "";

/** The Env as the Worker was given it: what decides `source: "env"`, never the merged values. */
export const rawEnvOf = (env: Env): Env => (((env as unknown as Marked)[RAW] as Env | undefined) ?? env);

/** The stored names this Env's resolver could not open (empty when every row opened, or nothing was read). */
export const unreadableInstanceKeys = (env: Env): readonly string[] => (((env as unknown as Marked)[UNREADABLE] as string[] | undefined) ?? []);

/** Did this Env's resolver fail to read the store at all? Then only the Worker's own values are in it. */
export const instanceKeysUnread = (env: Env): boolean => (env as unknown as Marked)[UNREAD] === true;

interface Entry { key: string; at: number; filled: Record<string, string>; unreadable: string[] }
// One entry per database binding (a test's stand-in DB never meets the real one's entry).
let cache = new WeakMap<object, Entry>();

/** Forget what the store gave, in this isolate: after a save, a clear or a re-encrypt (and between tests). */
export function resetInstanceKeysCache(): void { cache = new WeakMap(); }

let loggedRead = false;
const loggedOpen = new Set<string>();
/** For tests: forget what was logged. */
export function resetInstanceKeysLog(): void { loggedRead = false; loggedOpen.clear(); }

function mark(env: Env, filled: Named, unreadable: readonly string[], unread: boolean): Env {
  const merged = { ...env, ...filled } as Env;
  Object.defineProperty(merged, RAW, { value: rawEnvOf(env), enumerable: false });
  if (unreadable.length) Object.defineProperty(merged, UNREADABLE, { value: [...unreadable], enumerable: false });
  if (unread) Object.defineProperty(merged, UNREAD, { value: true, enumerable: false });
  return merged;
}

/**
 * The Env with each instance key the Worker leaves empty filled in from the store (see the header for the rule). A
 * stored Resend key also turns sending on (`NOTIFICATIONS_MODE = "resend"`) when the Worker leaves that var empty; a
 * set `NOTIFICATIONS_MODE` wins like any other var. `fresh` skips the isolate cache (and refills it).
 */
export async function withInstanceKeys(env: Env, o: { fresh?: boolean; now?: number } = {}): Promise<Env> {
  if (!selfHosted(env)) return env;
  const vars = env as unknown as Named;
  const missing = INSTANCE_KEY_NAMES.filter((n) => !envSet(vars[n]));
  if (!missing.length) return env;
  const now = o.now ?? Date.now();
  const db = (env.DB ?? {}) as object;
  // The KEKs are in the key so a changed TROV_KEK never reuses what the old one opened (they stay in this isolate's
  // memory only, as the Env already holds them).
  const key = `${missing.join(",")}\n${env.TROV_KEK ?? ""}\n${env.TROV_KEK_PREVIOUS ?? ""}`;
  let entry = o.fresh ? undefined : cache.get(db);
  if (!entry || entry.key !== key || now - entry.at >= INSTANCE_KEYS_CACHE_MS) {
    const read = await readStore(env, missing);
    if (!read) return mark(env, {}, [], true);
    entry = { key, at: now, ...read };
    cache.set(db, entry);
  }
  if (!Object.keys(entry.filled).length && !entry.unreadable.length) return env;
  const filled: Named = { ...entry.filled };
  if (envSet(filled.RESEND_API_KEY) && !envSet(vars.NOTIFICATIONS_MODE)) filled.NOTIFICATIONS_MODE = "resend";
  return mark(env, filled, entry.unreadable, false);
}

/** The store's rows for `missing`, opened; null when the store could not be read (logged once per isolate). */
async function readStore(env: Env, missing: readonly string[]): Promise<{ filled: Record<string, string>; unreadable: string[] } | null> {
  const p = platform(env, "system");
  let rows: (InstanceSealed & { name: string })[];
  try {
    rows = await all(p, `SELECT name, ciphertext, iv, wrapped_key, wrap_iv, kek_fingerprint FROM instance_keys WHERE name IN (${ph(missing.length)})`, ...missing);
  } catch (e) {
    if (!loggedRead) { loggedRead = true; console.error("instance keys: the store could not be read; using the Worker's own values", e instanceof Error ? e.name : "error"); }
    return null;
  }
  const filled: Record<string, string> = {};
  const unreadable: string[] = [];
  for (const row of rows) {
    try {
      filled[row.name] = await openInstanceKey(kekOf(p), row.name, row);
    } catch (e) {
      unreadable.push(row.name);
      if (!loggedOpen.has(row.name)) {
        loggedOpen.add(row.name);
        console.error("instance keys: a stored key could not be opened; paste it again in Platform > Instance > Keys", row.name, e instanceof Error ? e.name : "error");
      }
    }
  }
  return { filled, unreadable };
}

// ── the store's rows, without their values ───────────────────────────────────

/** What a route may read of a row: never `ciphertext`, `iv` or the wrapped key. */
export interface InstanceKeyMeta { name: string; hint_last4: string; updated_at: string; updated_by: string; kek_fingerprint: string }

export const listInstanceKeyMeta = (p: PlatformContext): Promise<InstanceKeyMeta[]> =>
  all<InstanceKeyMeta>(p, `SELECT name, hint_last4, updated_at, updated_by, kek_fingerprint FROM instance_keys ORDER BY name`);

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
  resetInstanceKeysCache();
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
  resetInstanceKeysCache();
  return del.meta.changes ?? 0;
}

/**
 * Re-encrypt every stored key that is not sealed under the CURRENT TROV_KEK (one sealed under TROV_KEK_PREVIOUS during
 * a rotation): opened with the key that wrapped it, sealed again under a fresh data key wrapped by TROV_KEK, in ONE
 * batch with one `instance.key.rewrap` audit row naming the keys. Each update is guarded on the wrapped key it read, so
 * a save that lands meanwhile is kept. A row that opens with neither key is left as it is and named in `unreadable`
 * (paste it again). The same shape as an org's data-key rotation (src/data/secrets.ts `rotateOrgKey`).
 */
export async function rewrapInstanceKeys(p: PlatformContext): Promise<{ rewrapped: string[]; unreadable: string[] }> {
  const current = await currentKekFingerprint(kekOf(p));
  if (!current) return { rewrapped: [], unreadable: [] };
  const rows = await all<InstanceSealed & { name: string }>(p,
    `SELECT name, ciphertext, iv, wrapped_key, wrap_iv, kek_fingerprint FROM instance_keys WHERE kek_fingerprint <> ? ORDER BY name`, current);
  const rewrapped: string[] = [];
  const unreadable: string[] = [];
  const at = nowIso();
  const stmts: Stmt[] = [];
  for (const row of rows) {
    let value: string;
    try { value = await openInstanceKey(kekOf(p), row.name, row); } catch { unreadable.push(row.name); continue; }
    const s = await sealInstanceKey(kekOf(p), row.name, value);
    stmts.push(stmt(p,
      `UPDATE instance_keys SET ciphertext = ?, iv = ?, wrapped_key = ?, wrap_iv = ?, kek_fingerprint = ? WHERE name = ? AND wrapped_key = ?`,
      s.ciphertext, s.iv, s.wrapped_key, s.wrap_iv, s.kek_fingerprint, row.name, row.wrapped_key));
    rewrapped.push(row.name);
  }
  if (!stmts.length) return { rewrapped, unreadable };
  stmts.push(stmt(p, `INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) VALUES (NULL, ?, 'instance.key.rewrap', 'instance_keys', ?, ?)`,
    p.actor, JSON.stringify({ keys: rewrapped }), at));
  await batch(p, stmts);
  resetInstanceKeysCache();
  return { rewrapped, unreadable };
}
