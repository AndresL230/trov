// The two tables of 0098_self_host_sharing (docs/architecture/self-host-sharing.md), both GLOBAL:
//   instance_identity  on the self-hosted side: this instance's own random id, and its last accepted ping;
//   instance_pings     on trov.dev: one row per instance that opted in. Self-reported and unverified.
import { type PlatformContext, all, first, run } from "../data/platform-sql";
import type { InstancePingBody, PlatformInstancesResponse } from "@shared/instance-sharing-core";

const DAY_MS = 86_400_000;
/** How many versions Platform lists. */
const VERSIONS_MAX = 20;

export interface InstanceIdentity { instance_id: string; last_ping_at: string | null }

/** This instance's identity, made the first time something is sent. Two requests at once agree: the second INSERT is
 *  ignored and both read the one row back. */
export async function instanceIdentity(p: PlatformContext): Promise<InstanceIdentity> {
  const read = () => first<InstanceIdentity>(p, `SELECT instance_id, last_ping_at FROM instance_identity WHERE id = 1`);
  const have = await read();
  if (have) return have;
  await run(p, `INSERT OR IGNORE INTO instance_identity (id, instance_id) VALUES (1, ?)`, crypto.randomUUID());
  const made = await read();
  if (!made) throw new Error("instance identity not stored");
  return made;
}

export async function recordPingSent(p: PlatformContext, at: string): Promise<void> {
  await run(p, `UPDATE instance_identity SET last_ping_at = ? WHERE id = 1`, at);
}

/** trov.dev: an instance said it exists. The first time is kept; the version and the last time move. */
export async function recordPing(p: PlatformContext, b: InstancePingBody, at: string): Promise<void> {
  await run(p,
    `INSERT INTO instance_pings (instance_id, version, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(instance_id) DO UPDATE SET version = excluded.version, last_seen_at = excluded.last_seen_at`,
    b.instance_id, b.version, at, at);
}

/** trov.dev: the counts Platform shows. */
export async function instanceCounts(p: PlatformContext, now: number = Date.now()): Promise<PlatformInstancesResponse> {
  const since = (days: number) => new Date(now - days * DAY_MS).toISOString();
  const [n, versions] = await Promise.all([
    first<Omit<PlatformInstancesResponse, "versions">>(p,
      `SELECT COUNT(CASE WHEN last_seen_at >= ? THEN 1 END) AS active_7d, COUNT(CASE WHEN last_seen_at >= ? THEN 1 END) AS active_30d, COUNT(*) AS total
       FROM instance_pings`, since(7), since(30)),
    all<{ version: string; count: number }>(p,
      `SELECT version, COUNT(*) AS count FROM instance_pings WHERE last_seen_at >= ? GROUP BY version ORDER BY COUNT(*) DESC, version DESC LIMIT ?`,
      since(30), VERSIONS_MAX),
  ]);
  return { active_7d: n?.active_7d ?? 0, active_30d: n?.active_30d ?? 0, total: n?.total ?? 0, versions };
}
