// Home's Getting started list (shared/getting-started-core.ts; docs/architecture/organizations.md › Getting started on
// Home): which of the steps that make Trov useful this person has done HERE. Every answer is read from what Trov
// stores (0101_getting_started added the two facts nothing else held). D1 only: nothing here calls GitHub or a model.
import type { GettingStartedDTO, GettingStartedStep } from "@shared/getting-started-core";
import { type TenantContext, all, first, run } from "../data/sql";
import { hasRole } from "../data/context";
import { METRIC_MCP_TOOL_PREFIX } from "../data/meter";
import { HANDOFF_FEED_GLOB } from "./handoffs";

const yes = async (q: Promise<{ x: number } | null>): Promise<boolean> => (await q) !== null;

export async function gettingStarted(ctx: TenantContext): Promise<GettingStartedDTO> {
  const me = ctx.userId, org = ctx.orgId;
  const [head] = await all<{ sample: number; dismissed: string | null; verdict: string | null; joined: string }>(ctx,
    `SELECT o.sample AS sample, m.getting_started_dismissed_at AS dismissed, m.first_verdict_at AS verdict, m.created_at AS joined
       FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.org_id = ? AND m.user_id = ? COLLATE NOCASE`, org, me);
  // No membership row cannot happen behind the tenant gate; it is refused rather than answered with a guess.
  if (!head) throw new Error("getting started: no membership");
  const dismissed = head.dismissed !== null;
  if (head.sample === 1) return { sample: true, dismissed, steps: [], agentConnected: false };
  // Archived is read-only: every step would be refused, and so would closing the list.
  if (ctx.archivedAt !== null) return { sample: false, dismissed, steps: [], agentConnected: false };

  const admin = hasRole(ctx, "admin");
  const [repo, history, called, grant, token, session, team] = await Promise.all([
    admin ? yes(first(ctx, `SELECT 1 AS x FROM org_repos WHERE org_id = ? LIMIT 1`, org)) : false,
    admin ? yes(first(ctx, `SELECT 1 AS x FROM sync_runs WHERE org_id = ? AND status IN ('ok', 'partial') LIMIT 1`, org)) : false,
    // A tool call that reached THIS organization (src/data/meter.ts) — not a connection that was only allowed.
    // From the day they joined, so a new member of an old org reads days of the meter and not a year of it.
    yes(first(ctx, `SELECT 1 AS x FROM org_usage_daily WHERE org_id = ? AND actor = ? COLLATE NOCASE AND day >= ? AND metric GLOB ? LIMIT 1`, org, me, head.joined.slice(0, 10), `${METRIC_MCP_TOOL_PREFIX}*`)),
    // A connection that may work here: one allowed this organization, or one that follows the repository.
    yes(first(ctx,
      `SELECT 1 AS x FROM oauth_grants g WHERE g.person = ? COLLATE NOCASE AND g.revoked_at IS NULL
          AND (g.org_id = ? OR g.mode = 'repo' OR EXISTS (SELECT 1 FROM oauth_grant_orgs a WHERE a.grant_id = g.id AND a.org_id = ?)) LIMIT 1`, me, org, org)),
    yes(first(ctx, `SELECT 1 AS x FROM mcp_tokens WHERE org_id = ? AND person = ? COLLATE NOCASE AND revoked = 0 LIMIT 1`, org, me)),
    // A session recorded = a Feed entry their agent wrote (Trov's own digests are not one), less a handoff's own line.
    yes(first(ctx, `SELECT 1 AS x FROM feed WHERE org_id = ? AND author = ? COLLATE NOCASE AND COALESCE(origin, 'agent') = 'agent' AND summary NOT GLOB ? LIMIT 1`, org, me, HANDOFF_FEED_GLOB)),
    admin ? yes(first(ctx,
      `SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM memberships WHERE org_id = ? AND user_id <> ? COLLATE NOCASE)
          OR EXISTS (SELECT 1 FROM org_invites WHERE org_id = ? AND status = 'pending')`, org, me, org)) : false,
  ]);
  const step = (key: GettingStartedStep["key"], done: boolean, optional = false): GettingStartedStep => ({ key, done, optional });
  return {
    sample: false, dismissed, agentConnected: called || grant || token,
    steps: [
      ...(admin ? [step("repo", repo), step("history", history)] : []),
      // The meter keeps 400 days; a session their agent recorded is kept for good and says the same.
      step("agent", called || session), step("session", session), step("review", head.verdict !== null),
      ...(admin ? [step("team", team, true)] : []),
    ],
  };
}

/** Close the list for this person here, or open it again. */
export async function setGettingStartedDismissed(ctx: TenantContext, dismissed: boolean, now: string = new Date().toISOString()): Promise<void> {
  await run(ctx, `UPDATE memberships SET getting_started_dismissed_at = ? WHERE org_id = ? AND user_id = ? COLLATE NOCASE`,
    dismissed ? now : null, ctx.orgId, ctx.userId);
}

/** This person gave a verdict in Review: the first one is kept. Never fails the verdict it follows. */
export async function noteVerdict(ctx: TenantContext, now: string = new Date().toISOString()): Promise<void> {
  try {
    await run(ctx, `UPDATE memberships SET first_verdict_at = ? WHERE org_id = ? AND user_id = ? COLLATE NOCASE AND first_verdict_at IS NULL`,
      now, ctx.orgId, ctx.userId);
  } catch (e) {
    console.error("first verdict not noted", e instanceof Error ? e.message : String(e));
  }
}
