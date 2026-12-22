// THE CAPTURED ROW'S REPOSITORY (src/repo/config.ts `captureRepo`): every event, PR / issue summary and repo event
// is filed under the delivery's repo, else the org's primary — never under another org's repository (0042 gave the
// `repo` column the first org's as its DEFAULT; 0097_no_tenant_defaults dropped it). The weekly digest, the session
// digests and the repo state all filter on the org's primary repo, so an org whose repo was anything else saw no PRs
// before this was fixed. An org with no repository at all files the row under ''.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import type { CapturedEvent } from "@shared/contract";
import { handleGithubWebhook } from "../src/github-hook";
import { captureDelivery } from "../src/webhook";
import { ingestEvent, ingestRepoEvent } from "../src/consumer";
import { storeIssueSummary, storePrSummary, type PrSummary, type Summarizer } from "../src/tools/summarize";
import { buildWeekInput } from "../src/ai/week";
import { stateInput } from "../src/ai/repo-state";
import { sessionInput } from "../src/ai/digests";
import type { DirtyScope } from "../src/data/ai-dirty";
import { batch } from "../src/data/sql";
import { secretPutStmts } from "../src/data/secrets";
import { all } from "./helpers/db";
import { ORG_A, ORG_A_REPO, ORG_B, platformCtx, systemCtx, tenantCtx } from "./helpers/tenant";
import { addOrgRepo } from "./helpers/org-config";

const e = env as unknown as Env;
const ACME = "acme/widgets";
const OTHER = ORG_A_REPO; // another org's repository
const SECRET = "acme-hook-secret";
const AUTHOR = "WendyQ";

async function sign(body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return "sha256=" + [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const mergedAt = () => new Date(Date.now() - 3600_000).toISOString();
/** A merged `pull_request` delivery naming `repoName` as GitHub spells it. */
const mergedPr = (n: number, repoName: string, at = mergedAt()) => ({
  action: "closed", repository: { full_name: repoName, default_branch: "main" },
  pull_request: { number: n, title: `Widget sizes ${n}`, body: "b", html_url: `https://github.com/${repoName}/pull/${n}`, state: "closed",
    merged: true, merged_at: at, closed_at: at, updated_at: at, draft: false, user: { login: AUTHOR },
    head: { ref: "feat/sizes", sha: "a".repeat(40) }, base: { ref: "main" } },
});
const prEvent = (n: number): CapturedEvent => ({
  semantic_key: `gh:pr:${n}:merged`, event_type: "pr_merged", ref_number: n, subject_login: AUTHOR,
  raw: JSON.stringify({ pr: { number: n, title: `PR ${n}`, body: "b", html_url: `https://github.com/x/y/pull/${n}`, merged: true, merged_at: mergedAt(), user: { login: AUTHOR }, base: { ref: "main" } } }),
  provenance: "webhook", occurred_at: mergedAt(),
});
const summarizer: Summarizer<PrSummary> = { model: "stub", summarize: async ({ title }) => ({ title, what: `${title}: what changed.`, why: "y", impact: "i" }) };

const repos = async (orgId: string) => ({
  events: await all<{ repo: string }>(env.DB, `SELECT repo FROM events WHERE org_id = ? ORDER BY id`, orgId),
  summaries: await all<{ repo: string }>(env.DB, `SELECT repo FROM pr_summaries WHERE org_id = ?`, orgId),
  issues: await all<{ repo: string }>(env.DB, `SELECT repo FROM issue_summaries WHERE org_id = ?`, orgId),
  repoEvents: await all<{ repo: string; kind: string }>(env.DB, `SELECT repo, kind FROM repo_events WHERE org_id = ? ORDER BY id`, orgId),
});
const scope = (s: DirtyScope["scope"], key: string): DirtyScope => {
  const at = new Date(Date.now() - 2 * 3600_000).toISOString();
  return { scope: s, key, dirtySince: at, markedAt: at, attempts: 0, urgent: false };
};

describe("an org whose repository is acme/widgets", () => {
  it("a verified delivery through its own hook is filed under its repo (the org's spelling), and every repo-scoped read sees it", async () => {
    const hookId = await addOrgRepo(ACME, ORG_B);
    const owner = await tenantCtx("acme-owner", "owner", { orgId: ORG_B });
    await batch(owner, await secretPutStmts(owner, "github_webhook", hookId, SECRET));

    // GitHub's spelling differs in case from the org's: the row takes the org's, so the readers' `=` matches.
    const body = JSON.stringify(mergedPr(41, "Acme/Widgets"));
    const res = await handleGithubWebhook(new Request(`https://x/webhook/github/${hookId}`, {
      method: "POST", body, headers: { "x-github-event": "pull_request", "x-hub-signature-256": await sign(body) },
    }), e, { hookId, summarizer, fetchImpl: (async () => new Response("[]")) as typeof fetch });
    expect(res.status).toBe(200);

    const rows = await repos(ORG_B);
    expect(rows.events).toEqual([{ repo: ACME }]);
    expect(rows.summaries).toEqual([{ repo: ACME }]);
    expect(rows.repoEvents).toEqual([{ repo: ACME, kind: "pr" }]);

    const ctx = systemCtx(ORG_B);
    // The weekly digest's input.
    const week = await buildWeekInput(ctx, "2026-W51", new Date(), new Date());
    expect(week.items.map((i) => i.ref)).toEqual(["pr:41"]);
    expect(week.items[0].detail).toBe("Widget sizes 41: what changed.");
    // The repo state's input.
    const state = await stateInput(ctx, scope("repo", ACME));
    expect(state!.merged.map((m) => [m.ref, m.what])).toEqual([["pr:41", "Widget sizes 41: what changed."]]);
    // The session digest's input.
    const session = await sessionInput(ctx, scope("session", `${ACME}:${AUTHOR}`));
    expect(session!.prs.map((p) => [p.number, p.state])).toEqual([[41, "merged"]]);
    // And a redelivery keys the same row (no second event under another spelling).
    await captureDelivery(ctx, e, { repo: ACME, githubToken: async () => null }, "pull_request", body, { summarizer: null });
    expect((await repos(ORG_B)).events).toEqual([{ repo: ACME }]);
  });

  it("a writer given no repo files the row under the org's primary repo", async () => {
    await addOrgRepo("acme/old-site", ORG_B, { primary: false });
    await addOrgRepo(ACME, ORG_B);
    const ctx = systemCtx(ORG_B);
    await ingestEvent(ctx, platformCtx(), prEvent(7), "github-webhook");
    await storePrSummary(ctx, null, { semantic_key: "gh:pr:7:merged", pr_number: 7, title: "PR 7", body: "b" });
    await storeIssueSummary(ctx, null, { issue_number: 3, title: "Issue", body: "b" });
    await ingestRepoEvent(ctx, { semantic_key: "gh:pr:7:state:merged", kind: "pr", number: 7, state: "merged", actor_login: AUTHOR, raw: "{}", provenance: "backfill", occurred_at: mergedAt() });
    const rows = await repos(ORG_B);
    expect([rows.events, rows.summaries, rows.issues, rows.repoEvents.map((r) => ({ repo: r.repo }))]).toEqual([[{ repo: ACME }], [{ repo: ACME }], [{ repo: ACME }], [{ repo: ACME }]]);
    expect((await buildWeekInput(ctx, "2026-W51", new Date(), new Date())).items.map((i) => i.ref)).toEqual(["pr:7"]);
  });

  it("nothing of acme's lands under another org's repository, and that org's reads stay empty of it", async () => {
    await addOrgRepo(ACME, ORG_B);
    await addOrgRepo(OTHER, ORG_A);
    await captureDelivery(systemCtx(ORG_B), e, { repo: ACME, githubToken: async () => null }, "pull_request", JSON.stringify(mergedPr(9, ACME)), { summarizer: null });
    expect(await all(env.DB, `SELECT org_id FROM events WHERE repo = ?`, OTHER)).toEqual([]);
    expect((await buildWeekInput(systemCtx(ORG_A), "2026-W51", new Date(), new Date())).items).toEqual([]);
  });
});

describe("an org capturing its own primary repository", () => {
  it("its delivery is filed under its repository and its reads see it", async () => {
    await addOrgRepo(OTHER, ORG_A);
    const ctx = systemCtx(ORG_A, "github-webhook");
    await captureDelivery(ctx, e, { repo: OTHER, githubToken: async () => null }, "pull_request", JSON.stringify(mergedPr(185, OTHER)), { summarizer });
    await ingestEvent(systemCtx(ORG_A), platformCtx(), prEvent(186), "github-webhook"); // no repo given: the primary
    const rows = await repos(ORG_A);
    expect(rows.events).toEqual([{ repo: OTHER }, { repo: OTHER }]);
    expect(rows.summaries).toEqual([{ repo: OTHER }]);
    expect(rows.repoEvents).toEqual([{ repo: OTHER, kind: "pr" }]);
    expect((await buildWeekInput(systemCtx(ORG_A), "2026-W51", new Date(), new Date())).items.map((i) => i.ref).sort()).toEqual(["pr:185", "pr:186"]);
    expect((await stateInput(systemCtx(ORG_A), scope("repo", OTHER)))!.merged.map((m) => m.ref).sort()).toEqual(["pr:185", "pr:186"]);
  });
});

describe("an org with no repository at all", () => {
  it("files what it captures under '', never under another org's repository (the column has no default)", async () => {
    await addOrgRepo(OTHER, ORG_A);
    const ctx = systemCtx(ORG_B);
    await ingestEvent(ctx, platformCtx(), prEvent(41), "github-webhook");
    await storePrSummary(ctx, null, { semantic_key: "gh:pr:41:merged", pr_number: 41, title: "PR 41", body: "b" });
    await storeIssueSummary(ctx, null, { issue_number: 5, title: "Issue", body: "b" });
    await ingestRepoEvent(ctx, { semantic_key: "gh:pr:41:state:merged", kind: "pr", number: 41, state: "merged", actor_login: AUTHOR, raw: "{}", provenance: "backfill", occurred_at: mergedAt() });
    const rows = await repos(ORG_B);
    expect([rows.events, rows.summaries, rows.issues, rows.repoEvents.map((r) => ({ repo: r.repo }))]).toEqual([[{ repo: "" }], [{ repo: "" }], [{ repo: "" }], [{ repo: "" }]]);
  });
});
