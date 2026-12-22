// Digests are OPT-IN (0099_digests_opt_in): every built-in default is "off". A test about what a digest CARRIES, or how one
// is sent, runs in orgs whose admin turned them all on, at the cadences they were built for.
import { env } from "cloudflare:test";
import { run } from "./db";

const CADENCES = { my_work: "daily", week_recap: "weekly", review_queue: "daily", roadmap_plan: "weekly", ticketq: "daily" } as const;

export async function digestsOn(): Promise<void> {
  for (const [kind, cadence] of Object.entries(CADENCES)) {
    await run(env.DB, `INSERT OR REPLACE INTO notification_policy (org_id, kind, default_cadence, enabled, updated_at, updated_by) SELECT id, ?, ?, 1, 't', 'admin-user' FROM orgs`, kind, cadence);
  }
}
