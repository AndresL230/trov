// Platform › Email (0099_digests_opt_in; docs/architecture/notifications.md › Off by default): the operator's ONE switch
// for the daily and weekly digests. On (no row) means people may opt in; off means no digest is sent to anyone, in any
// org, whatever they chose. Choices are kept. Invitations and the other one-off mails never ask it.
import { type PlatformContext, batch, first, nowIso, run, stmt } from "../data/platform-sql";

const KEY = "email_digests";

export async function digestsOn(p: PlatformContext): Promise<boolean> {
  return (await first<{ value: string }>(p, `SELECT value FROM platform_settings WHERE key = ?`, KEY))?.value !== "off";
}

/** Move the switch, and record who did (nothing is written when it already stands there). */
export async function setDigests(p: PlatformContext, on: boolean): Promise<void> {
  if ((await digestsOn(p)) === on) return;
  const at = nowIso();
  await batch(p, [
    stmt(p, `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      KEY, on ? "on" : "off", at, p.actor),
    stmt(p, `INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) VALUES (NULL, ?, ?, 'email_digests', '{}', ?)`,
      p.actor, on ? "platform.digests.on" : "platform.digests.off", at),
  ]);
}

/** Is this person still to be told that digests are off by default? Not while the switch is off: Settings could not
 *  turn one on then. The note waits. */
export async function digestsNotice(p: PlatformContext, handle: string): Promise<boolean> {
  const row = await first<{ n: number }>(p,
    `SELECT digests_notice AS n FROM persons WHERE handle = ? COLLATE NOCASE
        AND NOT EXISTS (SELECT 1 FROM platform_settings WHERE key = ? AND value = 'off')`, handle, KEY);
  return Number(row?.n ?? 0) === 1;
}

export async function dismissDigestsNotice(p: PlatformContext, handle: string): Promise<void> {
  await run(p, `UPDATE persons SET digests_notice = 0 WHERE handle = ? COLLATE NOCASE`, handle);
}
