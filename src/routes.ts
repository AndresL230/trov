import { homeData, isHomeTz } from "./tools/home";
import { gettingStarted, noteVerdict, setGettingStartedDismissed } from "./tools/getting-started";
import { Hono } from "hono";
import { inspectRoutes } from "hono/dev";
import { TrieRouter } from "hono/router/trie-router";
import type { Context } from "hono";
import { z } from "zod";
import { IngestPayload, QueryType } from "@shared/contract";
import type { AppEnv } from "./auth/principal";
import { sessionGate } from "./auth/principal";
import { devLoginContext } from "./auth/dev-signin";
import { authApp } from "./auth/routes";
import { oauthApp } from "./auth/oauth-routes";
import { mcpTokensApp } from "./auth/token-routes";
import { notificationsApp } from "./notifications/routes";
import { artifactsApp } from "./artifacts/routes";
import { orgSettingsApp } from "./integrations/routes";
import { githubAppRoutes } from "./github-app/routes";
import { hostingApp, hostingCallbackApp } from "./hosting/routes";
import { repoAppsApp } from "./repo/apps-routes";
import { scanApp } from "./repo/scan-routes";
import { rawApp, rawHeaders } from "./artifacts/raw";
import { ingestDocProposal, recordBatch } from "./consumer";
import { runSyncBatch, syncStatus } from "./sync/runs";
import { doc_slug_taken, get_doc_page, get_doc_version, list_doc_tree, list_doc_meta, get_feed, query, list_needs_triage, list_adrs, list_proposals, list_identity_tasks, list_discarded_identities, list_tickets, get_ticket, ticket_badge } from "./tools/reads";
import { sidebarBadges } from "./tools/badges";
import { listReviewRequests } from "./tools/review-requests";
import {
  create_ticket, edit_ticket, transition_ticket, move_ticket, toggle_assignee, add_ticket_link, remove_ticket_link, delete_ticket,
  set_ticket_sprint, set_ticket_parent, add_ticket_comment,
  TicketError, TICKET_ERROR_STATUS,
} from "./tools/tickets";
import {
  TicketCreate, TicketEdit, TicketTransition, TicketMove, TicketAssigneeToggle, TicketLinkAdd,
  TicketSprintSet, TicketParentSet, TicketCommentAdd, TicketSeg, TicketAssigneeFilter, TicketCategory,
} from "@shared/tickets";
import { promote_doc, DocArchivedError, DocStaleVersionError, ratify_adr, reject_doc_version, reject_adr, resolve_triage, restore_triage, TriageRestoreError, assign_triage, map_identity, discard_identity_task, restore_identity_task, IdentityTaskError, type AssignType } from "./tools/writes";
import {
  create_sprint, set_sprint_active, complete_sprint, add_sprint_resource, delete_sprint, list_sprints, get_sprint,
  SprintError, SPRINT_ERROR_STATUS,
} from "./tools/sprints";
import { SprintCreate, SprintActiveSet, SprintResourceAdd } from "@shared/sprints";
import { get_plan } from "./tools/plan";
import {
  listHandoffs, getHandoff, createHandoff, claimHandoffWithReading, expireHandoff, HandoffCreateInput, HandoffError, HANDOFF_ERROR_STATUS,
} from "./tools/handoffs";
import {
  listLinks, linkPreviews, getLink, createRequestFromWeb, sendLink, acceptLink, declineLink, cancelLink, closeLink, sendLinkNote, linkForViewer,
  LinkError, LINK_ERROR_STATUS, type LinkCloseInput, type LinkNoteInput, type LinkWebRequestInput,
} from "./tools/links";
import { LINK_BOXES, type LinkBox, type LinkView } from "@shared/links";
import { HoldError, HOLD_ERROR_STATUS, holdsBoard, releaseHoldById, setAgentHolds, setHoldCapacity, type HoldCapacityInput } from "./tools/holds";
import { listPrompts, getPrompt, recordPromptUse, listPromptVersions, savePrompt, setPromptTags, publishPrompt, deletePrompt, restorePrompt, PromptSaveInput, PromptError, PROMPT_ERROR_STATUS } from "./tools/prompts";
import { isSection } from "@shared/vocabulary";
import { HANDOFF_BOXES, type HandoffBox, type HandoffClaimResult } from "@shared/handoffs";
import { getMyWork } from "./tools/mywork";
import { markMyWorkOpened } from "./data/person-brief";
import { quickSearch } from "./tools/quick-search";
import { QUICK_TYPES, type QuickType } from "@shared/quick-search";
import { feedStats, isFeedStatsDays, isFeedStatsTz } from "./tools/feed-stats";
import { getRepoDashboard, emptyRepoDashboard } from "./tools/repo";
import { dashboardRepo, orgEnvironments } from "./repo/config";
import { runLockedRepoRefresh, runUsagePolls } from "./repo/cron";
import type { DashboardData } from "@shared/dashboard";
import { platformContext, tenantGate } from "./data/gate";
import { SAMPLE_REFUSAL, isSampleOrg, reachesOutside } from "./orgs/sample";
import { ARCHIVED_REFUSAL, archivedWriteRefused } from "./orgs/archive-guard";
import { orgsApp, myInvitesApp, orgTenantApp, cookieOnly } from "./orgs/routes";
import { hasRole } from "./data/context";
import { platformApp } from "./platform/routes";
import { supportApp } from "./platform/support-routes";
import { instancesApp } from "./instances/routes";
import { billingApp, orgBillingApp } from "./billing/routes";
import { billingConfig } from "./billing/config";
import { instanceConfig } from "./instance";
import { aiConfigured } from "./ai/eligibility";
import { INSTANCE_CONFIG_PATH } from "@shared/instance-config";
import { PlanFeatureError, PlanLimitError, PLAN_LIMIT_STATUS } from "./plans/state";
import { listPersons, PersonError } from "./auth/persons";
import { readDocImage } from "./tools/doc-images";
import { getPersonProfile, setAvatar, clearAvatar, readAvatar, PeopleError, PEOPLE_ERROR_STATUS } from "./tools/people";
import { AVATAR_MAX_BYTES } from "@shared/people";
import { readOrgLogo } from "./orgs/logo";
import { rateLimited } from "./platform/limits";
import { aiApp } from "./ai/routes";
import { askApp, provideAskGithub, provideAskLocalUpstream } from "./ai/ask/routes";
import { projectsApp } from "./projects/routes";
import { exportApp } from "./export/routes";
import { localUpstreamFetch } from "./sync/local-upstream";
import { askGithubTransport } from "./repo/ask-github";
import { askFlagsFor } from "./data/ask";
import { repoSettingsApp } from "./repo/settings-routes";
import { sandboxesApp } from "./sandboxes/routes";
import { aiPreviewShown, previewFeedRows, withPreviewFeed, withPreviewRoadmap } from "./ai/preview";
import { aiSwitchOn } from "./data/ai-cards";
import { importancesFor, isFeedImportanceFilter, isFeedOrder, isReviewOrder } from "@shared/ai-core";
import { byReviewRisk } from "./ai/jobs/review-card";

/** Review asked for the risk order (#160, `GET /proposals` / `GET /adrs`): only `order=risk` does, and
 *  anything that is not one of ours is the plain order, never a refusal. */
const riskOrdered = (c: Context<AppEnv>): boolean => {
  const asked = c.req.query("order");
  return isReviewOrder(asked) && asked === "risk";
};
import { roadmapForPerson } from "./data/org-insights";
import { withReviewSuggestions, withTicketSuggestions, withUnplacedSuggestions } from "./ai/attach";
import { readRepoState } from "./tools/repo-state";
import { tagsApp, itemTagsApp, tagSettingsApp } from "./tags/routes";
import { spacesApp } from "./spaces/routes";
import { importsApp } from "./imports/routes";
import { resolveSpaceAlias } from "@shared/docs-core";
import { spaceState } from "./tools/spaces";
import { DocTreeError, moveDoc } from "./tools/doc-tree";
import { DocArchiveError, archiveDoc, restoreDoc } from "./tools/doc-archive";

export const app = new Hono<AppEnv>();

// A plan refused an addition (0044_plans, docs/architecture/plans.md): ONE status and ONE body for every
// route — 402 `{ error: "plan_limit", limit, used, cap, plan, status, message }` (a plan without a feature:
// the same 402, `{ error: "plan_feature", feature, … }`). A repository throws `PlanLimitError` /
// `PlanFeatureError`; no route maps it itself. Anything else is rethrown (Hono's 500).
app.onError((err, c) => {
  if (err instanceof PlanLimitError || err instanceof PlanFeatureError) return c.json(err.refusal, PLAN_LIMIT_STATUS);
  throw err;
});

// ── The tenant routes (docs/history/canopy-multitenancy.md §6.3) ──────────────────────────
// Every route that reads or writes an org's data is defined on `tenant` and mounted ONCE at the bottom of
// this file, under `/api/o/:org` (behind `tenantGate` — the org the path names, 404 for a non-member).
// A handler reads its tenant from `c.var.ctx` and never from the path. It takes no `use("*")`.
const tenant = new Hono<AppEnv>();

/** An org role gate (§5.2) for a route whose 403 body predates the roles: admin or owner of `c.var.ctx`'s org. */
const adminGate = async (c: Context<AppEnv>, next: () => Promise<void>) =>
  hasRole(c.var.ctx, "admin") ? next() : c.json({ error: "admin only" }, 403);

// The raw artifact route's lock-down headers wrap EVERYTHING under its mount — the session gate's own 401
// and the tenant gate's 404 included — so this one middleware runs before both gates.
app.use("/api/o/:slug/raw/*", rawHeaders);

// LOCAL DEV ONLY, before the gate: whether `DEV_LOGIN` signs this request in (`c.var.devLogin`), decided by the
// dev sign-in's own rule — a loopback http origin, no live Stripe key (src/auth/dev-signin.ts). It refuses nothing;
// on a deployed origin it sets nothing, whatever the variable holds.
app.use("*", devLoginContext);

// Gate first: everything except /auth/login and /auth/callback requires a session.
// Fails closed with 401 (no data in the body).
app.use("*", sessionGate);

// The data-layer contexts (src/data/gate.ts): `c.var.p` for the global tables on every request, and
// `c.var.ctx` ONLY under `/api/o/:slug/*`, from `tenantGate`. Every other path is person-level (/auth/*,
// /avatar/*, /org-logo/*, /api/orgs, /api/invites, /api/platform, …) and has no tenant: a route that needs
// one belongs on `tenant` (or another sub-app mounted under `/api/o/:slug`).
app.use("*", platformContext);
app.use("/api/o/:slug/*", tenantGate);
// A Sample workspace (0087_sample_orgs) connects to nothing: a route that could call GitHub or a host for it is
// refused here, before any sub-app (`reachesOutside`, src/orgs/sample.ts). One read, and only on those routes.
app.use("/api/o/:slug/*", async (c, next) => {
  const suffix = c.req.path.replace(/^\/api\/o\/[^/]+/, "");
  if (reachesOutside(c.req.method, suffix) && (await isSampleOrg(c.var.p, c.var.ctx.orgId))) return c.json(SAMPLE_REFUSAL, 409);
  return next();
});

// An ARCHIVED org (0094_org_archive) is READ-ONLY: its members read everything and write nothing. THE rule, in one
// place, before any sub-app — every write under /api/o/:slug is refused with 409 `archived` but the three its owner
// needs (Restore, Archive again, Delete; `archivedWriteRefused`, src/orgs/archive-guard.ts). It reads nothing: the
// gate's own statement already carried `archived_at` onto the context. An archived org's agents are cut off where
// they resolve instead (src/data/context.ts, `orgActive`), so no MCP call reaches a route to refuse.
app.use("/api/o/:slug/*", async (c, next) => {
  if (c.var.ctx.archivedAt !== null && archivedWriteRefused(c.req.method, c.req.path.replace(/^\/api\/o\/[^/]+/, ""))) {
    return c.json(ARCHIVED_REFUSAL, 409);
  }
  return next();
});

// The raw artifact bytes (issue #52), session-gated: `/api/o/:slug/raw/a/…` for the org the path names
// (`tenantGate`; src/artifacts/raw.ts). A slug that is another org's is the same 404 as an unknown one.
// Still on the app origin — moving them to an artifact origin (§8.6) is a later phase. The org segment is
// `:org` here because the sub-app has a `:slug` of its own.
// The token-authenticated upload PUT is dispatched in src/index.ts, before this app.
app.route("/api/o/:org/raw/a", rawApp);

// Doc images: the bytes behind `![alt](/img/<sha256>)` in a doc body, session-gated like
// the docs themselves. Content-addressed and immutable, so the cache can keep them
// forever; `default-src 'none'` + nosniff so the bytes are only ever an image.
tenant.get("/img/:sha", async (c) => {
  const sha = c.req.param("sha");
  const lockdown = { "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" };
  if (!/^[0-9a-f]{64}$/.test(sha)) return c.json({ error: "not_found" }, 404, lockdown);
  const img = await readDocImage(c.var.ctx, c.env.ARTIFACTS_BUCKET, sha);
  if (!img) return c.json({ error: "not_found" }, 404, lockdown);
  return new Response(img.body, {
    headers: {
      ...lockdown,
      "content-type": img.content_type,
      "content-length": String(img.size_bytes),
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
});

// Person avatars (0036): the bytes behind an uploaded `/avatar/<sha256>`, served exactly
// like a doc image — session-gated, content-addressed and immutable, `default-src 'none'`
// + nosniff. The type is the one SNIFFED at upload (the R2 object's own metadata).
const storedImage = (c: Context<AppEnv>, img: Awaited<ReturnType<typeof readAvatar>>): Response => {
  const lockdown = { "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" };
  if (!img) return c.json({ error: "not_found" }, 404, lockdown);
  return new Response(img.body, {
    headers: {
      ...lockdown,
      "content-type": img.content_type,
      "content-length": String(img.size_bytes),
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
};
app.get("/avatar/:sha", async (c) => storedImage(c, await readAvatar(c.env.ARTIFACTS_BUCKET, c.req.param("sha"))));

// Org images (0042_organizations): the bytes behind `/org-logo/<sha256>`, served exactly like a person's photo — the
// same headers, the type from the stored object and never from the request, and never a redirect: an
// imported GitHub avatar is served from HERE, so no browser hot-links GitHub. Person-level, like
// `/avatar`: an org's image shows wherever its name does, and its name reaches people who are not (yet)
// members — an invitee on the org picker, the superadmin in Platform. The address is the image's own
// 256-bit hash, so it can only be asked for by someone who was already shown it.
app.get("/org-logo/:sha", async (c) => storedImage(c, await readOrgLogo(c.env.ARTIFACTS_BUCKET, c.req.param("sha"))));

// Auth endpoints (login/callback public via the gate's allowlist; logout/mcp-token gated).
app.route("/auth", authApp);

// MCP OAuth (/.well-known/oauth-*, /oauth/*): public per the gate's prefix check;
// /oauth/authorize reads the session itself.
app.route("/", oauthApp);

// Orgs (§5.3) and the superadmin surface (§5.4): person-level, no membership needed.
app.route("/api/orgs", orgsApp);
app.route("/api/invites", myInvitesApp);
app.route("/api/platform", platformApp);
// A hosting provider's install / OAuth callback (src/hosting/routes.ts): at the ROOT, because a provider's
// redirect URI is fixed — the org rides in the sealed `state`, and the callback checks the person's admin
// membership of it itself (it has no tenant gate).
app.route("/hosting", hostingCallbackApp);
// A bug report / support message (0049_support_reports): any signed-in person, with or without an org.
app.route("/api/support", supportApp);
// What self-hosted instances that opted in send trov.dev (0098_self_host_sharing): PUBLIC, 404 on a self-hosted copy.
app.route("/", instancesApp);
// Billing (docs/architecture/billing.md): the purchase link, what the pricing page asks, the waiting room's poll.
app.route("/", billingApp);
// What this deployment is (src/instance.ts; docs/architecture/env.md › This instance): PUBLIC, booleans and public
// values only, so the signed-out sign-in screen can draw only the providers that work.
app.get(INSTANCE_CONFIG_PATH, (c) =>
  c.json(instanceConfig(c.env, { billing: billingConfig(c.env) !== null, ai: aiConfigured(c.env), requestOrigin: new URL(c.req.url).origin }), 200, { "cache-control": "no-store" }));

// A verdict in Review that went through is remembered once per person (0101_getting_started): Home's Getting started
// list ticks on it. Registered before the sub-apps below, so it also stands around theirs; a refusal notes nothing.
for (const path of ["/doc/:slug/promote", "/doc/:slug/reject", "/adr/:id/ratify", "/adr/:id/reject", "/prompts/:slug/publish",
  "/artifacts/:slug/ratify", "/imports/:id/approve-all", "/imports/:id/reject-all", "/needs-triage/:id/assign", "/needs-triage/:id/discard"]) {
  tenant.on("POST", path, async (c, next) => {
    await next();
    if (c.res.ok) await noteVerdict(c.var.ctx);
  });
}
// Artifacts (issue #52) and the email notification prefs / policy / settings / outbox: tenant sub-apps,
// `/api/o/:slug/artifacts…` ↔ `/api/artifacts…`, `/api/o/:slug/notifications…` ↔ `/api/notifications…`.
// Their admin routes re-check the org role inside. The signed one-click unsubscribe POST is NOT here —
// it lives in src/index.ts, outside the gate, and can only turn email off.
tenant.route("/artifacts", artifactsApp);
tenant.route("/notifications", notificationsApp);
// The org's tag list (0056_org_tags): any member reads, an admin changes it, a member tags one item.
tenant.route("/tags", tagsApp);
tenant.route("/item-tags", itemTagsApp);
tenant.route("/tag-settings", tagSettingsApp);
// The Docs Library's spaces (0081_docs_library): any member reads, an admin shapes them, an owner edits one's description.
tenant.route("/spaces", spacesApp);
// Markdown import runs (0081/0082): any member imports into a live space; Approve all / Reject all for one import — cookie only.
tenant.route("/imports", importsApp);

// ── Confirm verbs (§6.3, D6): a signed-in person's action, never a token's ────
// Promote / reject a doc version, archive / restore a page, ratify / reject an ADR, publish a prompt (artifact ratify does the same
// inside its sub-app): a request that carries an Authorization header is refused outright, so no future
// change to `sessionGate` can turn a bearer into a confirmation.
for (const path of ["/doc/:slug/promote", "/doc/:slug/reject", "/doc/:slug/archive", "/doc/:slug/restore", "/adr/:id/ratify", "/adr/:id/reject"]) tenant.use(path, cookieOnly);
// Moving a page in its space's tree is a person's direct write too (any signed-in member; never MCP).
tenant.use("/doc/:slug/move", cookieOnly);
tenant.use("/prompts/:slug/publish", cookieOnly);
// The rest of what CLAUDE.md invariant 2 reserves for a person ("triage assign & discard … every delete but a
// sprint's"): placing or discarding an Unplaced item, deleting a prompt, deleting a ticket — and the two undos that
// pair with a soft exit (a discard's restore, a deleted prompt's restore), as an artifact's delete + restore are.
for (const path of ["/needs-triage/:id/assign", "/needs-triage/:id/discard", "/needs-triage/:id/restore", "/prompts/:slug/delete", "/prompts/:slug/restore", "/tickets/:id/delete"]) tenant.use(path, cookieOnly);

tenant.post("/ingest", async (c) => {
  const json = await c.req.json().catch(() => null);
  const parsed = IngestPayload.safeParse(json);
  if (!parsed.success) {
    return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  }
  // SEAM: a Cloudflare Queue producer.send({ payload, principal }) would slot in here.
  // recordBatch = consume() + the post-batch artifact_links step, identical to MCP record_session.
  const result = await recordBatch(c.var.ctx, parsed.data, c.get("principal"));
  return c.json({ ok: true, result });
});

// The Docs screen's reads. None sends a body it does not show: the list carries each doc's outline
// (built on the server) instead of its body, the doc read its versions without theirs, and one
// version's body is its own read. MCP `list_docs` / `get_doc` keep their bodies (src/mcp.ts). A
// failed read is a 503 `{ error }` — never a 500.
tenant.get("/docs", async (c) => {
  try {
    // `?fields=meta` drops the outlines too (and ignores `section`) — My Work's list-only read.
    if (c.req.query("fields") === "meta") return c.json({ docs: await list_doc_meta(c.var.ctx) });
    return c.json({ docs: await list_doc_tree(c.var.ctx, c.req.query("section")) });
  } catch (e) {
    console.error("docs list failed", e instanceof Error ? e.message : String(e));
    return c.json({ error: "Couldn't read the docs" }, 503);
  }
});

tenant.get("/doc/:slug", async (c) => {
  try {
    const found = await get_doc_page(c.var.ctx, c.req.param("slug"));
    return found ? c.json(found) : c.json({ error: "not found" }, 404);
  } catch (e) {
    console.error("doc read failed", e instanceof Error ? e.message : String(e));
    return c.json({ error: "Couldn't read this doc" }, 503);
  }
});

tenant.get("/doc/:slug/versions/:version", async (c) => {
  const raw = c.req.param("version");
  if (!/^[1-9]\d{0,8}$/.test(raw)) return c.json({ error: "version must be a positive integer" }, 400);
  try {
    const version = await get_doc_version(c.var.ctx, c.req.param("slug"), Number(raw));
    return version ? c.json({ version }) : c.json({ error: "not found" }, 404);
  } catch (e) {
    console.error("doc version read failed", e instanceof Error ? e.message : String(e));
    return c.json({ error: "Couldn't read this version" }, 503);
  }
});

tenant.get("/feed", async (c) => {
  const tags = c.req.query("tags");
  const limit = c.req.query("limit");
  // Importance (#164): the filter narrows to what Sift RATED (`notable` means notable or breaking) and the order
  // leads with it; both are a plain column read, so they work with the AI switch off (a rating is a record, Q32).
  // A value that is not one of ours is ignored rather than refused — the Feed still draws, in its plain order.
  const want = c.req.query("importance");
  const asked = c.req.query("order");
  const filter = {
    author: c.req.query("author"),
    // `about=1` with an author: also Trov's digests whose subject is that person (My Work › Your sessions, Q30).
    aboutAuthor: c.req.query("about") === "1",
    tags: tags ? tags.split(",").map((t) => t.trim()).filter(Boolean) : undefined,
    since: c.req.query("since"),
    limit: limit ? Number(limit) : undefined,
    importance: isFeedImportanceFilter(want) ? (importancesFor(want) ?? undefined) : undefined,
    order: isFeedOrder(asked) ? asked : undefined,
  };
  // An entry written by Trov carries `ai` (shared/rows.ts, 0061_ai_digests). One this person flagged "Wrong?" is
  // hidden for them (and only them); the record stays. Under `wrangler dev` with LOCAL_AI_PREVIEW the sample entries
  // are merged in (src/ai/preview.ts).
  const feed = await get_feed(c.var.ctx, { ...filter, viewer: c.get("principal").handle });
  const preview = await aiPreviewShown(c.var.ctx, c.env, c.req.url);
  const rows = preview ? withPreviewFeed(feed, previewFeedRows(preview), filter) : feed;
  // Trov's entries are records: they keep their mark whatever the switch says. Only the one-time note ("Trov now
  // writes entries…") would be untrue with the switch off or no key — `aiOff` says so, and only on a page that has
  // one of them (Q29). One more statement, only then (`aiSwitchOn` reads nothing without a key: the read rule).
  const aiOff = rows.some((r) => r.ai?.origin === "ai") && !(await aiSwitchOn(c.var.ctx));
  return c.json(aiOff ? { feed: rows, aiOff: true } : { feed: rows });
});

// The Feed aside's "This week": entry counts per day, people, top tags and authors over
// the WHOLE window (never the Feed's loaded page). `days` 1–30 (default 7); `tz` = the
// viewer's minutes EAST of UTC, so the day buckets are their local days (default 0 = UTC).
// A bad parameter is a 400; a failed read is a 503 `{ error }` — never a 500.
tenant.get("/feed/stats", async (c) => {
  const daysRaw = c.req.query("days");
  const tzRaw = c.req.query("tz");
  const days = daysRaw === undefined ? 7 : /^\d{1,3}$/.test(daysRaw) ? Number(daysRaw) : NaN;
  if (!isFeedStatsDays(days)) return c.json({ error: "days must be an integer from 1 to 30" }, 400);
  const tz = tzRaw === undefined ? 0 : /^-?\d{1,4}$/.test(tzRaw) ? Number(tzRaw) : NaN;
  if (!isFeedStatsTz(tz)) return c.json({ error: "tz must be whole minutes east of UTC, within ±840" }, 400);
  try {
    return c.json(await feedStats(c.var.ctx, { days, tzOffsetMin: tz }));
  } catch (e) {
    console.error("feed stats failed", e instanceof Error ? e.message : String(e));
    return c.json({ error: "Couldn't read the feed stats" }, 503);
  }
});

// Home (shared/home-core.ts): the org's activity per local day, the team, the repositories, backlog and Triage
// counts — D1 only. `tz` = the viewer's minutes EAST of UTC (default 0). A bad `tz` is a 400; a failed read is a 503
// `{ error }`, never a 500.
tenant.get("/home", async (c) => {
  const tzRaw = c.req.query("tz");
  const tz = tzRaw === undefined ? 0 : /^-?\d{1,4}$/.test(tzRaw) ? Number(tzRaw) : NaN;
  if (!isHomeTz(tz)) return c.json({ error: "tz must be whole minutes east of UTC, within ±840" }, 400);
  try {
    return c.json(await homeData(c.var.ctx, { tzOffsetMin: tz }));
  } catch (e) {
    console.error("home read failed", e instanceof Error ? e.message : String(e));
    return c.json({ error: "Couldn't read Home" }, 503);
  }
});

// Home's Getting started list (shared/getting-started-core.ts): the caller's own steps in this org, and closing or
// reopening it for themselves. D1 only; a failed read is a 503, and the list is then not shown.
tenant.get("/getting-started", async (c) => {
  try {
    return c.json(await gettingStarted(c.var.ctx));
  } catch (e) {
    console.error("getting started read failed", e instanceof Error ? e.message : String(e));
    return c.json({ error: "Couldn't read Getting started" }, 503);
  }
});
tenant.post("/getting-started/dismiss", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { dismissed?: unknown } | null;
  if (typeof body?.dismissed !== "boolean") return c.json({ error: "dismissed (boolean) required" }, 400);
  await setGettingStartedDismissed(c.var.ctx, body.dismissed);
  return c.json({ ok: true, dismissed: body.dismissed });
});

// Human Search backs onto the same query() engine as MCP, but include_staged is
// false — the human screen surfaces only settled (live) context, never staged.
tenant.get("/search", async (c) => {
  const typesCsv = c.req.query("types");
  const types = typesCsv
    ? (typesCsv.split(",").map((t) => t.trim()).filter((t): t is QueryType => QueryType.safeParse(t).success))
    : undefined;
  // A space's slug, or an alias (`technical` → `engineering`, shared/docs-core.ts SPACE_ALIASES); query() resolves it.
  const space = c.req.query("space")?.trim() || undefined;
  const limit = c.req.query("limit");
  const result = await query(c.var.ctx, {
    q: c.req.query("q") ?? "",
    types: types && types.length ? types : undefined,
    section: c.req.query("section"),
    space,
    include_staged: false,
    limit: limit ? Number(limit) : undefined,
  }, c.get("principal").handle); // the viewer: a private artifact reaches only its author
  return c.json({ result });
});

// The "search everything" dropdown (web/src/quicksearch.ts): one D1 batch of small,
// LIMITed per-type lookups — titles + one-line excerpts, never bodies — for the
// session principal, live-only like /search. `q` under 2 characters answers without
// touching D1. Never a 500: a failure is an empty answer flagged `degraded`.
tenant.get("/search/quick", async (c) => {
  const typesCsv = c.req.query("types");
  const types = typesCsv
    ? typesCsv.split(",").map((t) => t.trim()).filter((t): t is QuickType => (QUICK_TYPES as readonly string[]).includes(t))
    : undefined;
  const limit = Number(c.req.query("limit"));
  const q = c.req.query("q") ?? "";
  c.header("cache-control", "private, no-store");
  try {
    const result = await quickSearch(c.var.ctx, q, c.get("principal").handle, {
      limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
      types,
    });
    return c.json({ result });
  } catch (e) {
    console.error("search/quick failed", e instanceof Error ? e.message : String(e));
    return c.json({ result: { q: q.trim(), groups: [] }, degraded: true });
  }
});

// SEAM: POST /ask — retrieve via query(), synthesize a grounded, slug-citing answer. Out of scope.

// Each item carries Trov's open `unplaced.destination` as `ai` when it has one (src/ai/attach.ts; Phase C).
tenant.get("/needs-triage", async (c) => c.json({ items: await withUnplacedSuggestions(c, await list_needs_triage(c.var.ctx)) }));

tenant.get("/adrs", async (c) => {
  const read = (await withReviewSuggestions(c, [], await list_adrs(c.var.ctx, c.req.query("status")))).adrs;
  const adrs = riskOrdered(c) ? byReviewRisk(read) : read; // #160, as on /proposals
  // "Flagged in Ask" (docs/architecture/ask.md): the reason and a count per decision — never thread text or who.
  return c.json({ adrs, askFlags: await askFlagsFor(c.var.ctx, adrs.map((a) => `decision:${a.id}`)) });
});

// Review's other two kinds (src/tools/review-requests.ts): prompts staged for publishing and the artifacts THIS
// person may ratify. A read only: the verdicts stay on their own cookie routes (`/prompts/:slug/publish`,
// `/artifacts/:slug/ratify`). A failed read degrades (503 `{ error }`), never a 500.
tenant.get("/proposals/requests", async (c) => {
  try { return c.json(await listReviewRequests(c.var.ctx, c.get("principal").handle)); }
  catch (e) {
    console.error("review requests failed", e instanceof Error ? e.message : String(e));
    return c.json({ error: "review requests unavailable" }, 503);
  }
});

// ── Review group (session-cookie only, NEVER MCP): Proposals (staged doc
// versions) + Decisions (ADR drafts) — GET /proposals, GET /adrs, and their
// promote/ratify/reject resolves. Agent produces, human confirms. ──────────

// The Proposals queue (Phase 3): staged doc versions newer than their live doc,
// not rejected, server-joined with both bodies + reconciler metadata. Kills the
// old web N+1 (audit G9) and is the data source Phase 4's detail pane renders.
// Each proposal (and each drafted decision on `/adrs`) carries Trov's open `review.risk` as `ai` (src/ai/attach.ts).
tenant.get("/proposals", async (c) => {
  const all = (await withReviewSuggestions(c, await list_proposals(c.var.ctx), [])).proposals;
  // `?order=risk` (#160): the labelled ones first, the rest in the queue's own order. Ordered AFTER the
  // suggestions are attached, so a degraded suggestion read leaves the plain order rather than a wrong one.
  // Anything but `risk` is the plain order, including a value that is not ours (`isReviewOrder`).
  const proposals = riskOrdered(c) ? byReviewRisk(all) : all;
  // "Flagged in Ask" (docs/architecture/ask.md): the reason and a count per doc — never thread text or who.
  return c.json({ proposals, askFlags: await askFlagsFor(c.var.ctx, proposals.map((p) => `doc:${p.slug}`)) });
});

// ── Handoffs + Prompt Library (session-cookie; the MCP tools are the agent side) ──
// A handoff is an addressed message, not knowledge: its writers are direct (NOT
// the ingestion gate). The prompt writers take `via: "human"` here — a person may
// save a draft or publish; the MCP save_prompt passes "agent" and is forced to
// `staged`. Errors are `{ error }` with the writers' own 400/403/404/409.
const handoffFail = (c: Context<AppEnv>, e: unknown) => {
  if (e instanceof HandoffError) return c.json({ error: e.message }, HANDOFF_ERROR_STATUS[e.code]);
  if (e instanceof PromptError) return c.json({ error: e.message }, PROMPT_ERROR_STATUS[e.code]);
  throw e;
};
const handoffId = (raw: string): number | null => (/^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : null);

tenant.get("/handoffs", async (c) => {
  const box = c.req.query("box") ?? "mine";
  if (!(HANDOFF_BOXES as readonly string[]).includes(box)) return c.json({ error: "unknown box" }, 400);
  return c.json({ handoffs: await listHandoffs(c.var.ctx, c.get("principal").handle, box as HandoffBox) });
});
tenant.get("/handoffs/:id", async (c) => {
  const id = handoffId(c.req.param("id"));
  const handoff = id === null ? null : await getHandoff(c.var.ctx, id);
  return handoff ? c.json({ handoff }) : c.json({ error: "not found" }, 404);
});
tenant.post("/handoffs", async (c) => {
  const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = HandoffCreateInput.safeParse(raw);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "invalid payload" }, 400);
  // Optional replay key, the /ingest scheme: { session: { id }, item_index }.
  const sess = raw?.session as { id?: unknown } | undefined;
  const ledger = sess && typeof sess.id === "string" && sess.id
    ? { sessionId: sess.id, itemIndex: Number.isInteger(raw?.item_index) ? (raw!.item_index as number) : 0 }
    : undefined;
  try {
    const { handoff } = await createHandoff(c.var.ctx, c.get("principal").handle, parsed.data, ledger);
    return c.json({ ok: true, handoff });
  } catch (e) { return handoffFail(c, e); }
});
tenant.post("/handoffs/:id/claim", async (c) => {
  const id = handoffId(c.req.param("id"));
  if (id === null) return c.json({ error: "not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as { session?: unknown };
  const session = typeof body.session === "string" && body.session.trim() ? body.session.trim().slice(0, 120) : `web_${crypto.randomUUID().slice(0, 8)}`;
  // The claim, plus its "Read these first (not complete)" list (#167) — built here, at the write, never on a read.
  try {
    const { handoff, reading_list } = await claimHandoffWithReading(c.var.ctx, id, c.get("principal").handle, session);
    return c.json({ ok: true, handoff, reading_list } satisfies HandoffClaimResult);
  }
  catch (e) { return handoffFail(c, e); }
});
tenant.post("/handoffs/:id/expire", async (c) => {
  const id = handoffId(c.req.param("id"));
  if (id === null) return c.json({ error: "not found" }, 404);
  try { return c.json({ ok: true, handoff: await expireHandoff(c.var.ctx, id, c.get("principal").handle) }); }
  catch (e) { return handoffFail(c, e); }
});

// ── Agent links (0078_agent_links; docs/architecture/handoffs-prompts.md) — the PERSON steps ──
// Send, accept, decline and cancel exist ONLY here (and as Ask's Confirm): no MCP tool moves a link to
// `requested` or `open`. Every rule is src/tools/links.ts's (its zod schemas parse each input); a route only
// names the actor — always the session's person, never a field of the body — and maps a LinkError to
// `{ error: <code>, message }` with its status (a 429 from the hourly note allowance also carries
// `retry_after` and the header). Anything else is a 503, never a 500 (invariant 7). `:id` is the per-org NUMBER.
const linkFail = (c: Context<AppEnv>, e: unknown): Response => {
  if (e instanceof LinkError) {
    const status = LINK_ERROR_STATUS[e.code];
    if (status === 429 && e.retryAfter !== undefined) {
      return c.json({ error: e.code, message: e.message, retry_after: e.retryAfter }, 429, { "retry-after": String(e.retryAfter) });
    }
    return c.json({ error: e.code, message: e.message }, status);
  }
  console.error("links failed", e instanceof Error ? e.message : String(e));
  return c.json({ error: "links unavailable", degraded: true }, 503);
};
const linkId = (raw: string): number | null => (/^\d{1,15}$/.test(raw) && Number(raw) > 0 ? Number(raw) : null);
const linkBody = async (c: Context<AppEnv>): Promise<Record<string, unknown>> => {
  const raw: unknown = await c.req.json().catch(() => null);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
};
const LINK_STEPS = { send: sendLink, accept: acceptLink, decline: declineLink, cancel: cancelLink } as const;

tenant.get("/links", async (c) => {
  const box = c.req.query("box") ?? "open";
  if (!(LINK_BOXES as readonly string[]).includes(box)) return c.json({ error: "bad_request", message: `unknown box: ${box}` }, 400);
  const me = c.get("principal").handle;
  let links: LinkView[];
  try { links = (await listLinks(c.var.ctx, me, box as LinkBox)).map((l) => linkForViewer(l, me)); }
  catch (e) { return linkFail(c, e); }
  // Each link's thread in brief (newest note, counts) — one query for the whole list; if it fails the list still
  // answers, without `preview` (the cards then show no note line), never a 500.
  try {
    const previews = await linkPreviews(c.var.ctx, me, links.map((l) => l.id));
    links = links.map((l) => ({ ...l, preview: previews.get(l.id) ?? { last: null, notes: 0, waiting: 0 } }));
  } catch (e) { console.error("link previews failed", e instanceof Error ? e.message : String(e)); }
  return c.json({ links });
});
tenant.get("/links/:id", async (c) => {
  const id = linkId(c.req.param("id"));
  try {
    const me = c.get("principal").handle;
    const link = id === null ? null : await getLink(c.var.ctx, me, id);
    return link ? c.json({ link: linkForViewer(link, me) }) : c.json({ error: "not_found" }, 404);
  } catch (e) { return linkFail(c, e); }
});
// A person starts a link: `requested` (24 h), or `open` at once when it is to themself. Only `target`, `reason`
// and `repo` are read from the body.
tenant.post("/links", async (c) => {
  const b = await linkBody(c);
  const input = { target: b.target, reason: b.reason, repo: b.repo } as LinkWebRequestInput;
  const me = c.get("principal").handle;
  try { return c.json({ link: linkForViewer(await createRequestFromWeb(c.var.ctx, me, input), me) }); }
  catch (e) { return linkFail(c, e); }
});
for (const step of ["send", "accept", "decline", "cancel"] as const) {
  tenant.post(`/links/:id/${step}`, async (c) => {
    const id = linkId(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" }, 404);
    const me = c.get("principal").handle;
    try { return c.json({ link: linkForViewer(await LINK_STEPS[step](c.var.ctx, me, id), me) }); }
    catch (e) { return linkFail(c, e); }
  });
}
tenant.post("/links/:id/close", async (c) => {
  const id = linkId(c.req.param("id"));
  if (id === null) return c.json({ error: "not_found" }, 404);
  const b = await linkBody(c);
  const me = c.get("principal").handle;
  try { return c.json({ link: linkForViewer(await closeLink(c.var.ctx, me, { id, reason: b.reason } as LinkCloseInput, "web"), me) }); }
  catch (e) { return linkFail(c, e); }
});
// A person's note, from their own side (a self-link's `side` may name which; default the requester's, so it
// reaches the session that joined as recipient). No session: a person binds none. It counts against the same
// caps as an agent's — 20 per side, and `link_note` (60 an hour) on the platform context. Returns the refreshed
// detail, so the page re-renders from it.
tenant.post("/links/:id/notes", async (c) => {
  const id = linkId(c.req.param("id"));
  if (id === null) return c.json({ error: "not_found" }, 404);
  const b = await linkBody(c);
  const me = c.get("principal").handle;
  try {
    await sendLinkNote(c.var.ctx, c.var.p, me, { id, body: b.body, side: b.side } as LinkNoteInput, "web");
    const link = await getLink(c.var.ctx, me, id);
    return link ? c.json({ link: linkForViewer(link, me) }) : c.json({ error: "not_found" }, 404);
  } catch (e) { return linkFail(c, e); }
});

// ── Resource holds (0095_resource_holds; docs/architecture/handoffs-prompts.md › Resource holds) — the PERSON side ──
// An agent takes and releases its own holds over MCP. Here a person SEES what is held (their own machine's
// resources and the organization's shared ones), frees a hold a session left behind, sets how many holds a
// resource takes at once, and — an admin — turns agents' holds on or off for the organization. None of these has
// an MCP tool. Every rule is src/tools/holds.ts's; a route only names the actor (always the session's person) and
// maps a HoldError to `{ error: <code>, message }` with its status. Anything else is a 503, never a 500.
const holdFail = (c: Context<AppEnv>, e: unknown): Response => {
  if (e instanceof HoldError) return c.json({ error: e.code, message: e.message }, HOLD_ERROR_STATUS[e.code]);
  console.error("holds failed", e instanceof Error ? e.message : String(e));
  return c.json({ error: "holds unavailable", degraded: true }, 503);
};
const holdsOr503 = async (c: Context<AppEnv>): Promise<Response> => {
  try { return c.json(await holdsBoard(c.var.ctx, c.get("principal").handle)); }
  catch (e) { return holdFail(c, e); }
};
tenant.get("/holds", holdsOr503);
// Free one hold or wait by its id: your own, or (a shared one) as an admin. Answers the refreshed board.
tenant.post("/holds/:id/release", async (c) => {
  const id = c.req.param("id");
  if (!/^[0-9a-f]{1,64}$/.test(id)) return c.json({ error: "not_found" }, 404);
  try { await releaseHoldById(c.var.ctx, c.get("principal").handle, id); }
  catch (e) { return holdFail(c, e); }
  return holdsOr503(c);
});
// `{ scope, resource, capacity }`: your own for a personal resource, an admin's for a shared one.
tenant.put("/holds/capacity", async (c) => {
  const b = await linkBody(c);
  try { await setHoldCapacity(c.var.ctx, c.get("principal").handle, { scope: b.scope, resource: b.resource, capacity: b.capacity } as HoldCapacityInput); }
  catch (e) { return holdFail(c, e); }
  return holdsOr503(c);
});
// `{ agents: true | false }`, admin+: may an agent take a hold by itself here (`orgs.agent_holds`, audited).
tenant.put("/holds/settings", async (c) => {
  if (!hasRole(c.var.ctx, "admin")) return c.json({ error: "forbidden" }, 403);
  const b = await linkBody(c);
  if (typeof b.agents !== "boolean") return c.json({ error: "bad_request", message: "Send { agents: true | false }." }, 400);
  try { await setAgentHolds(c.var.ctx, b.agents); }
  catch (e) { return holdFail(c, e); }
  return holdsOr503(c);
});

tenant.get("/prompts", async (c) => {
  const tags = (c.req.query("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const want = c.req.query("sort");
  const sort = want === "updated_asc" || want === "used" ? want : "updated_desc";
  return c.json({ prompts: await listPrompts(c.var.ctx, { q: c.req.query("q") ?? "", tags, sort }) });
});
tenant.get("/prompts/:slug", async (c) => {
  const prompt = await getPrompt(c.var.ctx, c.req.param("slug"));
  return prompt ? c.json({ prompt }) : c.json({ error: "not found" }, 404);
});
tenant.get("/prompts/:slug/versions", async (c) => {
  const slug = c.req.param("slug");
  if (!(await getPrompt(c.var.ctx, slug))) return c.json({ error: "not found" }, 404);
  return c.json({ versions: await listPromptVersions(c.var.ctx, slug) });
});
tenant.post("/prompts", async (c) => {
  const parsed = PromptSaveInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "invalid payload" }, 400);
  try { return c.json({ ok: true, prompt: await savePrompt(c.var.ctx, c.get("principal").handle, parsed.data, "human") }); }
  catch (e) { return handoffFail(c, e); }
});
tenant.post("/prompts/:slug/tags", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { tags?: unknown } | null;
  if (!body || !Array.isArray(body.tags) || !body.tags.every((t) => typeof t === "string")) return c.json({ error: "tags (string[]) required" }, 400);
  try { return c.json({ ok: true, prompt: await setPromptTags(c.var.ctx, c.req.param("slug"), body.tags as string[]) }); }
  catch (e) { return handoffFail(c, e); }
});
// One USE of a prompt (the web Copy button; MCP get_prompt counts its own): one
// conditional UPDATE, so a request counts once. Unknown slug → 404; a D1 failure is a
// 503, never a 500 — a lost count must not break the copy.
tenant.post("/prompts/:slug/used", async (c) => {
  try {
    if (!(await recordPromptUse(c.var.ctx, c.req.param("slug")))) return c.json({ error: "not found" }, 404);
    const prompt = await getPrompt(c.var.ctx, c.req.param("slug"));
    return prompt ? c.json({ ok: true, use_count: prompt.use_count, last_used_at: prompt.last_used_at }) : c.json({ error: "not found" }, 404);
  } catch {
    return c.json({ error: "temporarily unavailable" }, 503);
  }
});
// Publishing is a human confirmation, gated exactly like POST /doc/:slug/promote:
// any signed-in person (sessionGate), never an MCP tool.
tenant.post("/prompts/:slug/publish", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { version?: unknown } | null;
  const version = Number(body?.version);
  if (!Number.isInteger(version)) return c.json({ error: "version (integer) required" }, 400);
  try { return c.json({ ok: true, prompt: await publishPrompt(c.var.ctx, c.req.param("slug"), version) }); }
  catch (e) { return handoffFail(c, e); }
});
// Soft delete + restore (0035 PART C): the prompt's author or an org admin (admin or owner, §5.2); anyone else
// is a 403 with nothing written. Session-cookie only — there is NO MCP delete, so an
// agent can never remove a prompt. A deleted prompt's slug stays reserved (a save to
// it is a 409), and restore is the one way back.
tenant.post("/prompts/:slug/delete", async (c) => {
  const me = c.get("principal").handle;
  try { return c.json({ ok: true, ...(await deletePrompt(c.var.ctx, c.req.param("slug"), me, hasRole(c.var.ctx, "admin"))) }); }
  catch (e) { return handoffFail(c, e); }
});
tenant.post("/prompts/:slug/restore", async (c) => {
  const me = c.get("principal").handle;
  try { return c.json({ ok: true, prompt: await restorePrompt(c.var.ctx, c.req.param("slug"), me, hasRole(c.var.ctx, "admin")) }); }
  catch (e) { return handoffFail(c, e); }
});

// A person stages a NEW doc (version 1) through the same gate an agent's
// propose_doc_update uses — so it lands in Review as a staged proposal and goes
// live only when promoted. An existing slug is a 409: this route never edits.
const DocPropose = z.object({
  title: z.string().trim().min(1).max(200),
  section: z.string().trim().min(1),
  space: z.string().trim().min(1).max(64),   // a LIVE space of the org (an alias is resolved)
  body: z.string().refine((b) => b.trim().length > 0, "body required"),
  summary: z.string().max(300).optional(),
  slug: z.string().regex(/^[a-z0-9][a-z0-9_/-]*$/).optional(),
  // The page it goes under (New page's "Goes in"): checked by the gate; an invalid one is ignored and said.
  parent_slug: z.string().trim().max(200).optional(),
});
tenant.post("/docs/propose", async (c) => {
  const parsed = DocPropose.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "invalid payload" }, 400);
  const d = parsed.data;
  if (!isSection(d.section)) return c.json({ error: `unknown section: ${d.section}` }, 400);
  // A person's New page names a space they picked: refuse an unknown or archived one here, in a person's words, before
  // the gate's agent-worded refusal (which would say the same, listing the spaces).
  const space = resolveSpaceAlias(d.space) as string;
  const state = await spaceState(c.var.ctx, space);
  if (state !== "live") return c.json({ error: state === "archived" ? `the ${space} space is archived` : `unknown space: ${space}` }, 400);
  const slug = d.slug ?? d.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  if (!slug) return c.json({ error: "title has no usable slug" }, 400);
  // Any page of the org holds its slug — an archived one too (0083_doc_archive: a slug stays reserved), and the
  // refusal says which: an archived page shows nowhere in the Library.
  const holder = await doc_slug_taken(c.var.ctx, slug);
  if (holder === "archived") return c.json({ error: `an archived page is named ${slug}` }, 409);
  if (holder) return c.json({ error: `a doc named ${slug} already exists` }, 409);
  const result = await ingestDocProposal(
    c.var.ctx,
    { slug, section: d.section, space, title: d.title, body: d.body, change_summary: d.summary?.trim() || "Created in Trov", confidence: "high", ...(d.parent_slug ? { parent_slug: d.parent_slug } : {}) },
    c.get("principal").handle,
  );
  if (result.outcome === "refused") return c.json({ error: result.reason }, 400);
  if (result.outcome !== "written") return c.json({ error: "nothing to stage" }, 409);
  const proposal = (await list_proposals(c.var.ctx)).find((p) => p.slug === slug && p.version === result.version) ?? null;
  return c.json({ ok: true, proposal, slug, ...(result.parent_ignored ? { parent_ignored: result.parent_ignored } : {}) });
});

// Human confirmation (session-gated): promote a staged doc version into the live doc. 409 `archived` (the page is
// archived) or `stale` (the version is not newer than the live one: approving it would roll the page back).
tenant.post("/doc/:slug/promote", async (c) => {
  const body = await c.req.json<{ version?: unknown }>().catch(() => null);
  const version = Number(body?.version);
  if (!Number.isInteger(version)) return c.json({ error: "version (integer) required" }, 400);
  try {
    const res = await promote_doc(c.var.ctx, c.req.param("slug"), version, c.get("principal").handle);
    return c.json({ ok: true, ...res });
  } catch (e) {
    if (e instanceof DocArchivedError || e instanceof DocStaleVersionError) return c.json({ error: e.code, message: e.message }, 409);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

// A person moves a page in its space's tree (0081_docs_library; src/tools/doc-tree.ts): into / before / after another
// page of the SAME space, or to the end of its top level — `planMove`, the rule the docs pane's optimistic drop runs
// too, with the renumber in one batch. Any signed-in member (the design gates no one); cookie only. A refusal is
// `{ error: code, message }`: `invalid` 400, `not_found` 404, `cycle` / `too_deep` / `self` / `other_space` /
// `archived` 409.
tenant.post("/doc/:slug/move", async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    return c.json(await moveDoc(c.var.ctx, c.req.param("slug"), body));
  } catch (e) {
    if (e instanceof DocTreeError) return c.json({ error: e.code, message: e.message }, e.status);
    throw e;
  }
});

// Archive page / Restore (0083_doc_archive; src/tools/doc-archive.ts): a PERSON's write — an org admin or an owner of the
// page's space — cookie only (`cookieOnly` above refuses any request carrying an Authorization header) and NEVER an
// MCP tool (the owner's rule: no agent archives or restores a page). Archive is soft: the page leaves the Library, its
// children move up a level in the same batch, its slug stays reserved; Restore puts it back under its old parent when it
// can, else at the top level. A refusal is `{ error: code, message }`: `not_found` 404 (no such page of the org),
// `forbidden` 403, `archived` / `not_archived` / `space_archived` 409.
for (const [path, write] of [["/doc/:slug/archive", archiveDoc], ["/doc/:slug/restore", restoreDoc]] as const) {
  tenant.post(path, async (c) => {
    try {
      return c.json(await write(c.var.ctx, c.req.param("slug")));
    } catch (e) {
      if (e instanceof DocArchiveError) return c.json({ error: e.code, message: e.message }, e.status);
      throw e;
    }
  });
}

// Human write-back (session-gated): reject a staged doc version. Soft status flip
// to 'rejected' so it leaves the proposals queue; the row + body remain.
tenant.post("/doc/:slug/reject", async (c) => {
  const body = await c.req.json<{ version?: unknown }>().catch(() => null);
  const version = Number(body?.version);
  if (!Number.isInteger(version)) return c.json({ error: "version (integer) required" }, 400);
  try {
    const res = await reject_doc_version(c.var.ctx, c.req.param("slug"), version);
    return c.json({ ok: true, ...res });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

// Human confirmation (session-gated): ratify an ADR draft.
tenant.post("/adr/:id/ratify", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  try {
    const res = await ratify_adr(c.var.ctx, id);
    return c.json({ ok: true, ...res });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

// Human write-back (session-gated): reject an ADR draft. Soft flip to 'rejected'
// so it leaves the decisions queue; the row remains.
tenant.post("/adr/:id/reject", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  try {
    const res = await reject_adr(c.var.ctx, id);
    return c.json({ ok: true, ...res });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

// Human write-back (session-gated): discard a triage item. Soft — sets the audit
// columns + resolved flag so it leaves the queue; never a hard-delete.
tenant.post("/needs-triage/:id/discard", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  try {
    const res = await resolve_triage(c.var.ctx, id, c.get("principal").handle, "discarded");
    return c.json({ ok: true, ...res });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

// Human write-back (session-gated): undo a discard — Unplaced's Undo toast. Back to the queue, unresolved, exactly as it
// was; only a discarded item (a placed one is 409 `assigned`), an unknown id 404.
tenant.post("/needs-triage/:id/restore", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  try {
    return c.json({ ok: true, ...(await restore_triage(c.var.ctx, id)) });
  } catch (e) {
    if (e instanceof TriageRestoreError) return c.json({ error: e.code, message: e.message }, e.status);
    throw e;
  }
});

// Human write-back (session-gated): assign-materialize a triage item. Re-runs the
// item's `raw` through the SAME gate for the chosen target type, then resolves it
// as 'assigned' with assigned_ref. The author is the authenticated principal.
tenant.post("/needs-triage/:id/assign", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  const body = (await c.req.json().catch(() => ({}))) as {
    type?: AssignType; section?: string; space?: string; tags?: string[];
  } | null;
  try {
    const res = await assign_triage(c.var.ctx, id, c.get("principal").handle, {
      type: body?.type,
      section: body?.section,
      space: typeof body?.space === "string" ? body.space : undefined,
      tags: body?.tags,
    });
    return c.json({ ok: true, ...res });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

// ── Maintenance group (session-cookie only, NEVER MCP): Unplaced items
// (/needs-triage + assign/discard above) + Identity (below). ─────────────────

// Pending unknown-login identity tasks, each with a small LIVE activity sample
// pulled from `events` at read time — activity is never copied onto the task —
// plus the discarded logins Undo can still restore.
tenant.get("/identity-tasks", async (c) =>
  c.json({ tasks: await list_identity_tasks(c.var.ctx), discarded: await list_discarded_identities(c.var.ctx) }));

// Human placement (session-gated, org ADMIN+ — §6.3): attribute a login to an
// existing MEMBER (by handle) in the org's own map, `org_login_map` — never the
// global `identities` table, which is sign-in (a direct authored write, not a
// gate re-run), then a soft resolve of the task. My Work picks the mapping up at
// read time, so every already-captured event for this login surfaces with no backfill.
tenant.use("/identity-tasks/:login/map", adminGate);
tenant.post("/identity-tasks/:login/map", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { person?: string } | null;
  const person = typeof body?.person === "string" ? body.person.trim() : "";
  if (!person) return c.json({ error: "person (non-empty string) required" }, 400);
  try {
    const res = await map_identity(c.var.ctx, c.var.p, c.req.param("login"), person, c.get("principal").handle);
    return c.json({ ok: true, ...res });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

// Human placement (session-gated): discard a login that will never be a person
// (an outside contributor). Soft and STICKY — the row stays `discarded` with the
// audit columns, and the login is never re-raised; its events are still captured.
// Restore puts it back in the list. 404 unknown login, 409 a mapped task.
const identityFail = (c: Context<AppEnv>, e: unknown) =>
  e instanceof IdentityTaskError
    ? c.json({ error: e.message }, e.code === "not_found" ? 404 : 409)
    : c.json({ error: "temporarily unavailable" }, 503);
tenant.post("/identity-tasks/:login/discard", async (c) => {
  try {
    const res = await discard_identity_task(c.var.ctx, c.req.param("login"), c.get("principal").handle);
    return c.json({ ok: true, ...res });
  } catch (e) {
    return identityFail(c, e);
  }
});
tenant.post("/identity-tasks/:login/restore", async (c) => {
  try {
    const res = await restore_identity_task(c.var.ctx, c.var.p, c.req.param("login"));
    return c.json({ ok: true, ...res });
  } catch (e) {
    return identityFail(c, e);
  }
});

// Person directory (session-gated): the avatar-chip source for every screen and the identity picker.
tenant.get("/persons", async (c) => c.json({ persons: await listPersons(c.var.ctx) }));

// ── People profiles (0036; the contract is shared/people.ts) — session cookie, NEVER MCP ──
// Read: any member of the org; `responsibilities` only to its admins (a title and responsibilities are written
// through `PUT /api/o/:slug/members/:handle`, src/orgs/routes.ts). Avatar: the viewer's OWN only.
// `me` names the viewer (it is a reserved handle, so it can never be someone else's).
// A PeopleError is its status; anything else (a D1 failure) is a 503, never a 500.
const peopleFail = (c: Context<AppEnv>, e: unknown) =>
  e instanceof PeopleError ? c.json({ error: e.message }, PEOPLE_ERROR_STATUS[e.code]) : c.json({ error: "temporarily unavailable" }, 503);
const profileHandle = (c: Context<AppEnv>): string => {
  const h = c.req.param("handle") ?? "";
  return h.toLowerCase() === "me" ? c.get("principal").handle : h;
};
tenant.get("/people/:handle", async (c) => {
  try { return c.json(await getPersonProfile(c.var.ctx, profileHandle(c), c.get("principal").handle)); }
  catch (e) { return peopleFail(c, e); }
});
// Multipart, field `file`. A declared length past the cap (plus multipart framing) is
// refused before the body is read.
tenant.post("/people/me/avatar", async (c) => {
  const len = Number(c.req.header("content-length"));
  if (Number.isFinite(len) && len > AVATAR_MAX_BYTES + 64 * 1024) return c.json({ error: `an avatar is at most ${AVATAR_MAX_BYTES} bytes` }, 413);
  const refused = await rateLimited(c, "avatar_upload");
  if (refused) return refused;
  let file: File | null = null;
  try {
    const form = await c.req.raw.formData();
    const v = form.get("file");
    file = v && typeof v !== "string" ? (v as File) : null;
  } catch {
    return c.json({ error: "the body must be multipart/form-data" }, 400);
  }
  try { return c.json({ ok: true, ...(await setAvatar(c.var.p, c.env.ARTIFACTS_BUCKET, c.get("principal").handle, file)) }); }
  catch (e) { return peopleFail(c, e); }
});
tenant.post("/people/me/avatar/remove", async (c) => {
  try { return c.json({ ok: true, ...(await clearAvatar(c.var.p, c.get("principal").handle)) }); }
  catch (e) { return peopleFail(c, e); }
});

// Roadmap read (session-gated): admin narrative + sprints in target-date order,
// merged with cached progress from the plan store. No live GitHub, no per-user token.
// What Trov wrote (sprint notes, the drift) comes with it while the org's AI switch is on, minus what this
// person pressed "Wrong?" on; an ADMIN also gets the open Roadmap suggestions (a sprint draft, a narrative) —
// MCP's `get_roadmap` never does. LOCAL_AI_PREVIEW fills the samples under `wrangler dev` only.
tenant.get("/roadmap", async (c) => {
  const ctx = c.var.ctx;
  const admin = hasRole(ctx, "admin");
  const plan = await roadmapForPerson(ctx, await get_plan(ctx), { admin });
  const preview = await aiPreviewShown(c.var.ctx, c.env, c.req.url);
  return c.json(preview ? withPreviewRoadmap(plan, preview.roadmap, { admin }) : plan);
});

// Personal dashboard (session-gated): the signed-in user's My Work projection —
// previous activity (summarized merged/closed PRs), open assigned issues, and open
// assigned tickets (native + mirrored, with the uncapped `ticketsTotal`), all D1.
// Stored nowhere; never 500s.
tenant.get("/me/dashboard", async (c) => {
  const login = c.get("principal").handle;
  try {
    // Opening My Work is what makes a person's brief worth writing (src/data/person-brief.ts `briefWanted`): one
    // timestamp, at most one write an hour, never a model call; a failed write never fails the read.
    const [data] = await Promise.all([
      // Under the AI read rule (a key, the switch on), someone with no brief yet reads `empty` (Q24): the tile says when Trov writes it.
      getMyWork(c.var.ctx, login, new Date(), { emptyWhenNone: true }) as Promise<DashboardData>,
      markMyWorkOpened(c.var.ctx, login).catch((e) => console.error("mywork opened", e instanceof Error ? e.name : "error", `org=${c.var.ctx.orgId}`)),
    ]);
    // `brief` is the newest stored one (src/tools/mywork.ts `storedBrief`), absent when there is none. LOCAL_AI_PREVIEW
    // shows the sample instead under `wrangler dev` only (src/ai/preview.ts); `get_my_work` never gets the sample.
    const preview = await aiPreviewShown(c.var.ctx, c.env, c.req.url);
    return c.json(preview ? { ...data, brief: preview.brief } : data);
  } catch {
    // Absolute backstop: never 500. Anything unexpected (D1) → empty degraded payload.
    const empty: DashboardData = { person: null, previousActivity: [], todo: [], tickets: [], ticketsTotal: 0, degraded: true };
    return c.json(empty);
  }
});

// The Repo dashboard — the same class of read as /me/dashboard: a D1-only
// projection over captured events, tickets and sprints (src/tools/repo.ts). No
// live GitHub; whatever Trov has no capture path for is `not_connected`.
// Stored nowhere; never 500s.
tenant.get("/repo/dashboard", async (c) => {
  // The org's own primary repository and environments (`org_repos`, `org_environments`).
  // `?repo=` one of the org's repositories (any case; absent → the primary, as before; unknown → 404) and
  // `?app=` an app key of it or `__repo` (REPO_WIDE). An unknown app reads as every app — the facts are not
  // narrowed (`narrowFacts` leaves an unknown key alone), exactly like the design's App menu.
  // The repository and the environments read side by side; `repo` is set as soon as it is known, so a
  // failure of the other read still names it in the degraded answer, as when they ran one after the other.
  let repo = "";
  const heldP = dashboardRepo(c.var.ctx, c.req.query("repo")).then((r) => { if (r !== null) repo = r; return r; });
  try {
    const [held, envs] = await Promise.all([heldP, orgEnvironments(c.var.ctx)]);
    if (held === null) return c.json({ error: "unknown repository" }, 404);
    const app = c.req.query("app") || null;
    const [dash, state] = await Promise.all([
      getRepoDashboard(c.var.ctx, repo, Date.now(), envs, undefined, { app }),
      // `state` (shared/repo.ts, not a section): the newest version Trov wrote (0062_repo_state), absent when the
      // switch is off or this person flagged it "Wrong?" (src/tools/repo-state.ts); with nothing written yet it is
      // `empty` when the deployment has a key (Q23: Summary says when Trov writes it), else absent.
      readRepoState(c.var.ctx, repo, { viewer: c.get("principal").handle, emptyWhenNone: true }),
    ]);
    const written = state ? { ...dash, state } : dash;
    // `themes` (not a section) is there when the repo has themes (src/tools/themes.ts). LOCAL_AI_PREVIEW shows the
    // samples under `wrangler dev` only (src/ai/preview.ts), over the real state.
    const preview = await aiPreviewShown(c.var.ctx, c.env, c.req.url);
    return c.json(preview ? { ...written, state: preview.repoState, themes: preview.themes } : written);
  } catch {
    await heldP.catch(() => undefined); // the repository's name, if its own read succeeded
    return c.json(emptyRepoDashboard(repo, true));
  }
});

// ADMIN action (session-gated + admin-gated): server-side GitHub backfill.
// A computed/authored direct writer in the promote class — humans (admins)
// trigger it — but every captured event still funnels through the ingestEvent
// gate fn. Non-admins get 403; a missing service token/repo → 503 with the error.
tenant.post("/admin/backfill", async (c) => {
  const login = c.get("principal").handle;
  if (!hasRole(c.var.ctx, "admin")) return c.json({ error: "admin only" }, 403);
  // Each batch belongs to a RUN (src/sync/runs.ts, docs/architecture/sync.md): the record of who
  // started it, where it stands and how it ended — and the org's lock, so a second start is a 409
  // `sync_running`. The batch's own answer is unchanged; `run` and `summaries` are added to it.
  // The closing reconcile is best-effort, and only on the batch that ENDS a Sync (web/src/main.ts
  // re-POSTs this route up to 10 times while the summary budget stays
  // exhausted): reconcileRepo redoes ~250 no-op statements on an
  // already-reconciled repo, so running it on every intermediate batch would
  // waste that work 9 times over for nothing. `repo` is present in the
  // response only when it actually ran. The client sends its own 1-based
  // batch number and its cap (`{ batch, of }`) — the server has no other way
  // to see the client's loop counter, and without it a Sync that hits the cap
  // while still exhausted would never reconcile. Read defensively: an absent
  // or malformed body behaves exactly as before (gates on the budget alone).
  const body = (await c.req.json().catch(() => null)) as { batch?: unknown; of?: unknown; start?: unknown; run?: unknown } | null;
  const batch = typeof body?.batch === "number" ? body.batch : undefined;
  const of = typeof body?.of === "number" ? body.of : undefined;
  // `repo.failed` names each reconcile arm that threw (deployments / runs / …),
  // so a Sync that silently lost one is distinguishable from one that had
  // nothing to do.
  const out = await runSyncBatch(c.env, c.var.ctx, login, { batch, of, start: body?.start === true, run: typeof body?.run === "number" ? body.run : undefined });
  return c.json(out.body, out.status);
});

// Sync GitHub, as every MEMBER reads it (src/sync/runs.ts): the run in progress, the last one — who,
// when, how it ended, what it changed — why a sync cannot start, the org's AI-summaries allowance, and
// when deployments and CI were last refreshed. Counts and failure codes only; never a 500.
tenant.get("/sync", async (c) => {
  try {
    return c.json(await syncStatus(c.env, c.var.ctx));
  } catch (e) {
    console.error("sync status", e instanceof Error ? e.name : "error");
    return c.json({ error: "sync status unavailable" }, 503);
  }
});

// ADMIN action (session-gated + admin-gated, NEVER an MCP tool): "Poll now" —
// refresh what the Repo dashboard shows, on demand: health pings, the usage
// poller, the hosting providers, then the GitHub reconcile (`runRepoRefresh`,
// src/repo/cron.ts — the budget, 18 + 5N subrequests, is stated there). NOT the issue-derived
// sections (open issues / bugs, issues by label, the feed's issue lines): those
// read `events`, whose only non-webhook writer is Sync GitHub's runBackfill. No
// request body. 200 even when every source failed — the body says so; it
// carries outcomes and NEVER a token, a header or an account id (`github.failed`
// is reconcile's ARM NAMES). Overlapping runs are correct (every write is
// idempotent) but wasteful, so a `refresh_lock` snapshot younger than 3 minutes
// is a 409 that runs nothing; the lock is cleared in a `finally`. Never a 500.
tenant.post("/admin/poll", async (c) => {
  const handle = c.get("principal").handle;
  if (!hasRole(c.var.ctx, "admin")) return c.json({ error: "admin only" }, 403);
  try {
    const res = await runLockedRepoRefresh(c.env, c.var.ctx, handle, Date.now());
    return res.ok ? c.json(res.result) : c.json({ error: "a refresh is already running", since: res.since }, 409);
  } catch (e) {
    // The lock statement itself failing (D1) — runRepoRefresh is total. Only
    // the error's NAME: nothing here knows which secret a message might quote.
    console.error("poll", e instanceof Error ? e.name : "error");
    return c.json({ error: "poll failed" }, 502);
  }
});

// The NARROWER, OLDER route — the usage poller only (the app's metrics; a host's
// usage is the hosting providers', in "Poll now"). "Poll now" calls
// `/admin/poll` above; this one is kept so nothing that still calls it breaks.
// ADMIN action (session-gated + admin-gated, NEVER an MCP tool): "Poll usage
// now" — run the hourly usage poller on demand and SEE the outcome, instead of
// waiting up to an hour for the repo cron's minute-0 tick and reading a log
// line. The SAME function as that tick (`runUsagePolls`), so it is idempotent
// with it: the poller keys on the hour floor and every write is INSERT OR
// IGNORE. N subrequests for N environments (2 today). No request
// body. 200 even when every source failed — the body says so; it carries
// per-environment outcomes and NEVER a token, a header or an account id (a
// `detail` is the poller's own scrubbed log message). Never a 500.
tenant.post("/admin/poll-usage", async (c) => {
  if (!hasRole(c.var.ctx, "admin")) return c.json({ error: "admin only" }, 403);
  try {
    return c.json(await runUsagePolls(c.env, c.var.ctx, Date.now()));
  } catch (e) {
    // Unreachable today (runUsagePolls is total) — but never swallow it silently.
    console.error("poll-usage", e instanceof Error ? e.message : String(e));
    return c.json({ error: "poll failed" }, 502);
  }
});

// ── Tickets (session-cookie only, NEVER MCP): the one queue the whole org files
// into. Every route below is a DIRECT AUTHORED WRITE in the promote class — no
// consume(), no gate, no staged state, no proposals. The requester/actor/author
// is ALWAYS the authenticated principal; a client-supplied one is ignored. ────

/** Map a TicketError onto its status (404 unknown / 409 rule / 400 payload). A PersonError — a handle
 *  that is not a member of this org (`requireMember`) — is the same 400 a `bad_request` is. */
const ticketFail = (c: Context<AppEnv>, e: unknown): Response => {
  if (e instanceof TicketError || e instanceof PersonError) return c.json({ error: e.message }, TICKET_ERROR_STATUS[e.code]);
  throw e; // not ours — a real 500
};

/** The id path param, or null when it is not an integer. */
const ticketId = (c: Context<AppEnv>): number | null => {
  const id = Number(c.req.param("id"));
  return Number.isInteger(id) ? id : null;
};

/** Every write answers with the freshly re-read detail DTO, so one round-trip repaints. */
const ticketDetailResponse = async (c: Context<AppEnv>, id: number): Promise<Response> => {
  const ticket = await get_ticket(c.var.ctx, id);
  if (!ticket) return c.json({ error: "not found" }, 404);
  return c.json({ ok: true, ticket });
};

tenant.post("/tickets", async (c) => {
  const parsed = TicketCreate.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    // The principal is the requester, full stop — parsed.data has no requester field.
    const id = await create_ticket(c.var.ctx, parsed.data, c.get("principal").handle);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

// The queue list. seg=open|closed|all (open = submitted + in_progress),
// assignee=anyone|me|unassigned (me = the principal), category = a vocab value
// ('all'/absent = every category). Sorted updated_at DESC.
tenant.get("/tickets", async (c) => {
  const segRaw = c.req.query("seg");
  const asgRaw = c.req.query("assignee");
  const catRaw = c.req.query("category");

  const seg = TicketSeg.safeParse(segRaw ?? "open");
  if (!seg.success) return c.json({ error: "invalid seg", issues: seg.error.issues }, 400);
  const assignee = TicketAssigneeFilter.safeParse(asgRaw ?? "anyone");
  if (!assignee.success) return c.json({ error: "invalid assignee", issues: assignee.error.issues }, 400);
  let category: TicketCategory | undefined;
  if (catRaw !== undefined && catRaw !== "" && catRaw !== "all") {
    const parsed = TicketCategory.safeParse(catRaw);
    if (!parsed.success) return c.json({ error: "invalid category", issues: parsed.error.issues }, 400);
    category = parsed.data;
  }

  const tickets = await list_tickets(c.var.ctx, {
    seg: seg.data,
    assignee: assignee.data,
    category,
    me: c.get("principal").handle,
  });
  return c.json({ tickets });
});

// The sidebar's counts in one batch: the boot reads this instead of the seven lists it counts.
// A failed read degrades (503 `{ error }`): the badges stay as they were, the screen still renders.
tenant.get("/badges", async (c) => {
  try { return c.json(await sidebarBadges(c.var.ctx, c.get("principal").handle)); }
  catch (e) {
    console.error("badges failed", e instanceof Error ? e.message : String(e));
    return c.json({ error: "badges unavailable" }, 503);
  }
});

// REGISTERED BEFORE /tickets/:id ON PURPOSE: Hono matches in registration order,
// so a later ':id' route would otherwise swallow the literal '/tickets/badge'.
tenant.get("/tickets/badge", async (c) => c.json({ count: await ticket_badge(c.var.ctx) }));

tenant.get("/tickets/:id", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const ticket = await get_ticket(c.var.ctx, id);
  if (!ticket) return c.json({ error: "not found" }, 404);
  // Trov's open suggestions for it, as `ai` (src/ai/attach.ts; Phase C) — this cookie read only, never MCP's get_ticket.
  return c.json(await withTicketSuggestions(c, ticket));
});

// Edit the title and/or body — a mirrored ticket's too (seeded from the issue at
// import, Trov's afterwards). A patch that changes neither is a 400.
tenant.post("/tickets/:id/edit", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = TicketEdit.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    await edit_ticket(c.var.ctx, id, parsed.data, c.get("principal").handle);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

// A status move. Legality is decided by the ONE shared transition table; an
// illegal move is a 409 and writes nothing at all (not even a history row).
tenant.post("/tickets/:id/status", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = TicketTransition.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    await transition_ticket(c.var.ctx, id, parsed.data.to, c.get("principal").handle);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

// A board drop (the queue's Board view): status and position in one write —
// `move_ticket`. Cookie-only, like every ticket route; agents move a ticket with
// the MCP `transition_ticket`, which leaves it at the top of its new column.
tenant.post("/tickets/:id/move", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = TicketMove.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    await move_ticket(c.var.ctx, id, parsed.data.to, parsed.data.after_id, c.get("principal").handle);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

// Assignment is immediate and reversible, so it is a toggle with no confirm step.
tenant.post("/tickets/:id/assignees", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = TicketAssigneeToggle.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    await toggle_assignee(c.var.ctx, id, parsed.data.login, parsed.data.on);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

tenant.post("/tickets/:id/links", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = TicketLinkAdd.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    await add_ticket_link(c.var.ctx, id, parsed.data.raw, c.get("principal").handle);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

// Detach one link. The link must be on :id — another ticket's link id is a 404.
// A LOCKED link (a mirrored ticket's GitHub issue, 0032) is a 403, left in place.
tenant.post("/tickets/:id/links/:linkId/remove", async (c) => {
  const id = ticketId(c);
  const linkId = Number(c.req.param("linkId"));
  if (id === null || !Number.isInteger(linkId)) return c.json({ error: "invalid id" }, 400);
  try {
    await remove_ticket_link(c.var.ctx, id, linkId);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

// Delete a ticket (session-gated, any member — no adminGate). A HARD delete; a
// ticket mirrored from a GitHub issue is a 403, left in place. See delete_ticket.
tenant.post("/tickets/:id/delete", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  try {
    return c.json({ ok: true, ...(await delete_ticket(c.var.ctx, id)) });
  } catch (e) {
    return ticketFail(c, e);
  }
});

// sprint_id null = the backlog. An unknown sprint id is a 404, not a silent write.
tenant.post("/tickets/:id/sprint", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = TicketSprintSet.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    await set_ticket_sprint(c.var.ctx, id, parsed.data.sprint_id);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

// Nest child_id under :id. Tickets nest ONE level — the four rejections live in
// set_ticket_parent and come back as 409s with the database untouched.
tenant.post("/tickets/:id/parent", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = TicketParentSet.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    await set_ticket_parent(c.var.ctx, id, parsed.data.child_id);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

tenant.post("/tickets/:id/comment", async (c) => {
  const id = ticketId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = TicketCommentAdd.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    await add_ticket_comment(c.var.ctx, id, parsed.data.body, c.get("principal").handle);
    return ticketDetailResponse(c, id);
  } catch (e) {
    return ticketFail(c, e);
  }
});

// ── Sprints (session-cookie only, NEVER MCP): the Roadmap's containers. Direct
// authored writes in the promote class — no consume(), no gate, no staging. A
// sprint's TICKETS are set from the Tickets UI (POST /tickets/:id/sprint); its
// own fields come from here or from the admin plan write. ─────────────────────

/** Map a SprintError onto its status (404 unknown / 409 rule / 400 payload). */
const sprintFail = (c: Context<AppEnv>, e: unknown): Response => {
  // A `lead` that is not a member of this org is a PersonError (`requireMember`): the same 400 a bad assignee is.
  if (e instanceof SprintError || e instanceof PersonError) return c.json({ error: e.message }, SPRINT_ERROR_STATUS[e.code]);
  throw e; // not ours — a real 500
};

/** The id path param, or null when it is not an integer. */
const sprintId = (c: Context<AppEnv>): number | null => {
  const id = Number(c.req.param("id"));
  return Number.isInteger(id) ? id : null;
};

// Created from the Roadmap's New sprint panel: always inactive ('upcoming') and,
// without a `due`, unscheduled. The creator is the authenticated principal.
// `start` / `due` must be real YYYY-MM-DD days (or blank) with start <= due — the
// ONE rule in shared/sprints-core.ts; a refusal's `error` IS that rule's message
// (the New sprint panel shows it), and nothing is written.
tenant.post("/sprints", async (c) => {
  const parsed = SprintCreate.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const custom = parsed.error.issues.find((i) => i.code === "custom")?.message;
    return c.json({ error: custom ?? "invalid payload", issues: parsed.error.issues }, 400);
  }
  try {
    const sprint = await create_sprint(c.var.ctx, parsed.data, c.get("principal").handle);
    return c.json({ ok: true, sprint });
  } catch (e) {
    return sprintFail(c, e);
  }
});

// The roadmap's sprint list: each with its tickets-only progress, the separate
// cached GitHub issue counts, and members.
// Registered before /sprints/:id (Hono matches in registration order).
tenant.get("/sprints", async (c) => c.json({ sprints: await list_sprints(c.var.ctx) }));

tenant.get("/sprints/:id", async (c) => {
  const id = sprintId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const sprint = await get_sprint(c.var.ctx, id);
  if (!sprint) return c.json({ error: "not found" }, 404);
  return c.json(sprint);
});

// The In Progress ↔ Upcoming toggle. `active` is derived from status, so this
// writes status; clearing active on a DONE sprint is a no-op (see set_sprint_active).
tenant.post("/sprints/:id/active", async (c) => {
  const id = sprintId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = SprintActiveSet.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    const sprint = await set_sprint_active(c.var.ctx, id, parsed.data.active);
    return c.json({ ok: true, sprint });
  } catch (e) {
    return sprintFail(c, e);
  }
});

// A resource on the sprint itself, parsed by the SHARED link parser (`#214`
// resolves the same way it does on a ticket). Answers with the full detail so
// one round-trip repaints the Resources list.
tenant.post("/sprints/:id/resources", async (c) => {
  const id = sprintId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  const parsed = SprintResourceAdd.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid payload", issues: parsed.error.issues }, 400);
  try {
    const sprint = await add_sprint_resource(c.var.ctx, id, parsed.data.raw);
    return c.json({ ok: true, sprint });
  } catch (e) {
    return sprintFail(c, e);
  }
});

// Delete a sprint (session-gated, any member — no adminGate). Its tickets move
// to the backlog; see delete_sprint. Never an ingestion path.
tenant.post("/sprints/:id/delete", async (c) => {
  const id = sprintId(c);
  if (id === null) return c.json({ error: "invalid id" }, 400);
  try {
    return c.json({ ok: true, ...(await delete_sprint(c.var.ctx, id)) });
  } catch (e) {
    return sprintFail(c, e);
  }
});

// Human confirmation (session-gated): flip a live sprint to 'done'. Admin action
// in the promote class — 'done' is never inferred from issues or tickets closing.
tenant.post("/sprints/:id/complete", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  try {
    const sprint = await complete_sprint(c.var.ctx, id);
    return c.json({ ok: true, sprint });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

// ── Mounts ───────────────────────────────────────────────────────────────────
// `/api/o/:slug/*` first — the org surface (me, settings, members, invites), org settings (integrations,
// repos, environments; cookie only, secrets write-only and admin+), then every tenant route above.
app.route("/api/o/:slug", orgTenantApp);
app.route("/api/o/:slug", orgSettingsApp);
app.route("/api/o/:slug", githubAppRoutes); // the GitHub App's connection (src/github-app/routes.ts)
app.route("/api/o/:slug", hostingApp); // Org settings › Hosting: parts, connections, the setup read (src/hosting/routes.ts)
app.route("/api/o/:slug", repoAppsApp); // Org settings › Repositories › a repo › Apps: the read and the app writes (src/repo/apps-routes.ts)
app.route("/api/o/:slug", scanApp); // Repositories › a repo › Apps: Scan again, accept / ignore / undo a suggestion (src/repo/scan-routes.ts)
app.route("/api/o/:slug", mcpTokensApp); // a member's own MCP tokens for this org (src/auth/token-routes.ts)
app.route("/api/o/:slug", orgBillingApp); // an owner's billing for this org: the Stripe portal, a plan switch, a renewal (src/billing/routes.ts)
app.route("/api/o/:slug", aiApp); // Org settings › AI, and the answers to a suggestion and to "Wrong?" — cookie only (src/ai/routes.ts)
// Ask's GitHub tools read through the credentialed transport, handed in here: nothing under src/ai/ask/ imports the
// credential path (src/repo/ask-github.ts; test/secrets.mcp.test.ts). Offered only while the org's GitHub lookups switch is on.
provideAskGithub(askGithubTransport);
// LOCAL DEVELOPMENT ONLY: `LOCAL_UPSTREAM` stands in for Anthropic in Ask too (loopback http only, never beside a live key).
provideAskLocalUpstream(localUpstreamFetch);
app.route("/api/o/:slug", askApp); // Ask Trov: the stream, threads, write cards, attachments, Settings › Trov — cookie only (src/ai/ask/routes.ts)
app.route("/api/o/:slug", exportApp); // Org settings › General › Export data: the org's content as one zip, an owner's — cookie only (src/export/routes.ts)
app.route("/api/o/:slug", projectsApp); // Projects (0086_projects): the list, a project, members, pins, files — cookie only (src/projects/routes.ts)
app.route("/api/o/:slug", repoSettingsApp); // the Repo screen's per-repository defaults (0071_repo_settings) — admin, cookie only (src/repo/settings-routes.ts)
app.route("/api/o/:slug", sandboxesApp); // Monitor › Sandboxes and Org settings › Sandboxes (0090_sandbox_monitor) — cookie only (src/sandboxes/routes.ts)
// The org segment is named `:org` on this mount, NOT `:slug`: many tenant routes have a `:slug` of their
// own (`/doc/:slug`, `/prompts/:slug`, `/artifacts/:slug`), and one path must not carry the name twice.
// Nothing reads `:org` — `tenantGate` (mounted on `/api/o/:slug/*` above) resolved the org from its own
// pattern, and a handler reads `c.var.ctx`.
app.route("/api/o/:org", tenant);

// ── Does any route answer this address? (src/index.ts, before the session gate) ──
// An address no route of this app answers is a 404 for everyone (src/site.ts `notFound`), never the
// session gate's 401: a crawler, or a mistyped link, meets "Page not found" instead of "unauthorized".
// A REAL cookie route still answers 401 signed out — the SPA relies on that — because it is matched here.
// Matched by method (HEAD as GET) and path, against every handler; the `use()` middleware (the gates,
// `cookieOnly`, the raw headers) is not a route, so its wildcards do not make every path "known".
let knownRoutes: TrieRouter<true> | null = null;
export function isAppRoute(method: string, path: string): boolean {
  if (!knownRoutes) {
    knownRoutes = new TrieRouter<true>();
    for (const r of inspectRoutes(app)) if (r.method !== "ALL" || !r.isMiddleware) knownRoutes.add(r.method, r.path, true);
  }
  return knownRoutes.match(method === "HEAD" ? "GET" : method, path)[0].length > 0;
}
