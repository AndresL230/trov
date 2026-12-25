import type { HomeData } from "@shared/home-core";
import type { GettingStartedDTO } from "@shared/getting-started-core";
// Typed fetch layer over the real (cookie-gated) Worker routes — the ONLY place
// that knows route URLs and response shapes. Row types come from @shared/rows;
// the route RESPONSE envelopes + SearchResult + progress live in src/tools/* (not
// @shared, and web/ can't import src/), so they are re-declared here atop the
// @shared rows. All requests carry the session cookie (credentials:"same-origin");
// the MCP bearer is for /mcp only and never appears here.
import { SANDBOX_COSTS_ROUTE, type PlatformSandboxCosts } from "@shared/sandbox-costs-core";
import { INSTANCE_STATUS_ROUTE, type InstanceStatus } from "@shared/instance-status-core";
import { PLATFORM_INSTANCES_ROUTE, type PlatformInstancesResponse } from "@shared/instance-sharing-core";
import { INSTANCE_KEYS_REWRAP_ROUTE, INSTANCE_KEYS_ROUTE, type InstanceKeyGroup, type InstanceKeysDTO } from "@shared/instance-keys-core";
import type { SidebarBadges } from "@shared/badges";
import type { ReviewRequests } from "@shared/review";
import type {
  FeedRow, DocRow, DocMetaRow, DocListRow, DocVersionRow, DocVersionMetaRow, AdrRow, NeedsTriageRow, EventRow,
  PersonColor,
} from "@shared/rows";
// Type-only (erased at build): the sprint DTOs the roadmap renders. Importing the
// zod module for types costs the bundle nothing.
import type { SprintView, SprintDetail, SprintCreate } from "@shared/sprints";
import type {
  TicketListItem, TicketDetail, TicketSeg, TicketAssigneeFilter, TicketCategory, TicketCreate,
} from "@shared/tickets";
import type { DashboardData } from "@shared/dashboard";
import type { FeedStats } from "@shared/feed-stats";
import { REPO_SETTINGS_ROUTE, type RepoDashboard, type RepoRefreshResult, type RepoSettingsDTO } from "@shared/repo";
import type { GroupBy } from "@shared/repo-layout-core";
import type { SyncRunView, SyncStatusView, SyncSummariesView } from "@shared/sync";
import type { Cadence, PrefsView, PolicyKindView } from "@shared/notifications";
import type { NotificationOutboxRow, NotificationSettingsRow, OAuthGrantSummary, McpTokenSummary } from "@shared/rows";
import type {
  ArtifactSummaryDTO, ArtifactDetailDTO, ArtifactDiffDTO, ArtifactFetchDTO,
  ArtifactKind, ArtifactVisibility, ArtifactLinkType,
} from "@shared/artifacts-core";
import type { QuickSearchResult } from "@shared/quick-search";
// Person profiles (0036): the DTOs and caps are one zod-free contract with the Worker.
import type { PersonSummary, PersonProfile } from "@shared/people";
import type {
  HandoffView, HandoffBox, HandoffCreate, PromptSummary, PromptDetail, PromptVersion, PromptSort, PromptSave, DocProposeBody, HandoffClaimResult,
} from "@shared/handoffs";
import type { LinkBox, LinkView, LinkDetail, LinkTargetBody } from "@shared/links";
import type { HoldsBoard, HoldScope } from "@shared/holds";

export class Unauthorized extends Error {
  constructor() { super("unauthorized"); }
}
export class ApiError extends Error {
  status: number;
  /** A 429 `rate_limited`'s `retry_after`: whole seconds until the caller's limit turns over. */
  retryAfter: number | null = null;
  /** A 402 `plan_limit`'s body (shared/plans.ts): which limit of the org's plan refused, and its sentence. */
  plan: PlanRefusal | null = null;
  /** The refusal's `message`, when the route sends one beside its `error` code (the link routes do). */
  detail: string | null = null;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
/** The plan refusal in a refused call's JSON body, if that is what it is. */
const planOf = (j: unknown): PlanRefusal | null => (isPlanRefusal(j) ? j : null);
/**
 * The ONE sentence a plan refusal is shown as, wherever it happens (an invitation, a repository, an
 * environment, an artifact, an agent token); null for any other error. It ends with who can change the
 * plan — said to an owner differently than to everyone else (shared/plans.ts `planRefusalSentence`).
 */
export function planLimitText(e: unknown, role: OrgRoleName | null): string | null {
  return e instanceof ApiError && e.plan ? planRefusalSentence(e.plan, role) : null;
}
type OrgRoleName = "owner" | "admin" | "member";
const retryAfterOf = (j: { retry_after?: unknown }): number | null =>
  typeof j.retry_after === "number" && Number.isFinite(j.retry_after) && j.retry_after > 0 ? j.retry_after : null;

/** Is this the per-person limit's refusal (docs/architecture/abuse-limits.md)? */
export const isRateLimited = (e: unknown): e is ApiError => e instanceof ApiError && (e.message === "rate_limited" || e.status === 429);
/**
 * The ONE sentence a limited route's refusal is shown as, wherever it is called (invites, the test
 * send, the notification address, an avatar upload, the handle check); null for any other error.
 * The time is the viewer's local clock, with the weekday when it is not today.
 */
export function rateLimitText(e: unknown, now: Date = new Date()): string | null {
  if (!isRateLimited(e)) return null;
  if (e.retryAfter === null) return "You've hit today's limit for this; try again later.";
  const at = new Date(now.getTime() + e.retryAfter * 1000);
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = at.toDateString() === now.toDateString() ? "" : `${at.toLocaleDateString(undefined, { weekday: "long" })} `;
  return `You've hit today's limit for this; try again after ${day}${time}.`;
}
export class NotFound extends Error {}

// ── the current org: ONE prefix ──────────────────────────────────────────────
// Every tenant route lives at `/api/o/<slug>/<suffix>` (docs/history/canopy-multitenancy.md §6.3). The functions
// below still name a route by its SUFFIX (`/feed`, `/api/handoffs`); `apiUrl` is the one place that
// turns it into the current org's URL, and every request in the SPA is sent through `call`. main.ts
// sets the slug once at boot from the page's path (`/<slug>/`); switching org is a page load.
let apiOrg: string | null = null;
export function setApiOrg(slug: string | null): void { apiOrg = slug; }
export const apiOrgSlug = (): string | null => apiOrg;

/** Person-level and platform routes: not an org's, so never prefixed (docs/architecture/data-layer.md › Routes and gates). */
const GLOBAL_PATH = /^\/(?:auth|avatar|org-logo)\/|^\/api\/(?:orgs|invites|platform|billing|support|o)(?:[/?]|$)/;
export const isGlobalPath = (path: string): boolean => GLOBAL_PATH.test(path);

/** The URL a route is requested at: a tenant route under the current org, anything else as written.
 *  The old `/api/` of handoffs / prompts / docs / people / artifacts / notifications is dropped. */
export function apiUrl(path: string): string {
  if (GLOBAL_PATH.test(path)) return path;
  if (!apiOrg) throw new ApiError(409, "org_required");
  return `/api/o/${encodeURIComponent(apiOrg)}${path.replace(/^\/api(?=\/)/, "")}`;
}

/** The same URL for markup (an `href`, an image `src`): never throws — with no org open (a
 *  render before boot has one) it is an inert `#`, never the unprefixed alias. */
export function tenantHref(path: string): string {
  if (demo) return demo.href(path);
  try { return apiUrl(path); } catch { return "#"; }
}

// A 404 from an org's route is either a missing thing or the membership gate (removed from the org,
// org suspended, unknown slug) — the same answer by design. So a 404 there asks the gate directly,
// once: `GET /api/o/<slug>/me` answers 404 only when the org is no longer the caller's.
let onOrgLost: ((slug: string) => void) | null = null;
/** main.ts: what to do when the current org turns out not to be the caller's (the org picker). */
export function setOrgLostHandler(fn: ((slug: string) => void) | null): void { onOrgLost = fn; }
let probing = false;
function probeOrg(): void {
  const slug = apiOrg;
  if (!slug || probing || !onOrgLost) return;
  probing = true;
  fetch(`/api/o/${encodeURIComponent(slug)}/me`, { credentials: "same-origin", headers: { accept: "application/json" } })
    .then((res) => { if (res.status === 404 && apiOrg === slug) onOrgLost?.(slug); })
    .catch(() => undefined)
    .finally(() => { probing = false; });
}

// The state preview (web/src/preview.ts) never sends a write: while it is on, every request that
// is not a GET is refused HERE — before it leaves the browser — and the app is told, so it can say
// why nothing happened. `call` is the one sender, so there is no way round it.
type WriteBlock = (path: string, init: RequestInit) => void;
let writeBlock: WriteBlock | null = null;
let blockWords: string | null = null;
/** main.ts: refuse every non-GET request while a preview (or the demo) is on: `fn` is told of each refusal, and `words`
 *  is what a form says in its own place instead of the preview's sentence; null lifts it. */
export function setWriteBlock(fn: WriteBlock | null, words: string | null = null): void { writeBlock = fn; blockWords = fn ? words : null; }
/** Whether `method` is one the preview refuses: everything but a read. */
export const isWriteMethod = (method: string | undefined): boolean => {
  const m = (method ?? "GET").toUpperCase();
  return m !== "GET" && m !== "HEAD";
};
/** A write refused because a preview (or the demo) is on. */
export class PreviewBlocked extends Error {
  /** The refusal in the demo's words; null = the preview's, which each form has its own sentence for. */
  readonly words: string | null;
  constructor(words: string | null = null) { super("preview"); this.name = "PreviewBlocked"; this.words = words; }
}

/** The demo (`/demo/`, web/src/demo.ts): while it is set, NOTHING here reaches the network. */
export interface DemoSource {
  /** The answer to a read, or to a write that `answers` lets through. */
  respond(url: string, init: RequestInit): Promise<Response>;
  /** Where the bytes of a tenant URL are, for markup (a static file, or an inert address). */
  href(path: string): string;
  /** A request that is not refused although it is not a GET: Ask's `peek`, which only reads, and Review's verdicts. */
  answers(path: string, method: string): boolean;
}
let demo: DemoSource | null = null;
/** main.ts, before anything asks for something: answer every request from the recording. There is no way back but a page load. */
export function setDemoSource(d: DemoSource | null): void { demo = d; }

/** THE sender: prefixes the path, carries the session cookie, turns a 401 into `Unauthorized`. */
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const write = isWriteMethod(init.method) && !demo?.answers(path, (init.method ?? "GET").toUpperCase());
  if (write && (writeBlock || demo)) { writeBlock?.(path, init); throw new PreviewBlocked(blockWords); }
  const url = apiUrl(path);
  if (demo) return demo.respond(url, init);
  const res = await fetch(url, { credentials: "same-origin", ...init, headers: { accept: "application/json", ...(init.headers as Record<string, string> | undefined) } });
  if (res.status === 401) throw new Unauthorized();
  if (res.status === 404 && url.startsWith("/api/o/") && !url.endsWith("/me")) probeOrg();
  return res;
}
/** THE sender, for a module that reads the response itself (Ask's SSE stream, web/src/ask-api.ts): the same
 *  prefix, cookie, 401 and org-gate handling as every other call. */
export const apiFetch = (path: string, init: RequestInit = {}): Promise<Response> => call(path, init);
/** A refused call's error code: the body's `error`, else the status. */
async function refusal(res: Response): Promise<ApiError> {
  let msg = String(res.status);
  let retryAfter: number | null = null;
  let plan: PlanRefusal | null = null;
  let detail: string | null = null;
  try {
    const j = (await res.json()) as { error?: string; message?: unknown; retry_after?: unknown };
    if (j.error) msg = j.error;
    if (typeof j.message === "string" && j.message) detail = j.message;
    retryAfter = retryAfterOf(j); plan = planOf(j);
  } catch { /* non-JSON */ }
  const err = new ApiError(res.status, msg);
  err.detail = detail;
  err.retryAfter = retryAfter;
  err.plan = plan;
  return err;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await call(path);
  if (!res.ok) {
    const err = new ApiError(res.status, `${path} -> ${res.status}`);
    // A limited read (the handle check) says when it may be asked again.
    if (res.status === 429) { try { err.retryAfter = retryAfterOf((await res.json()) as { retry_after?: unknown }); } catch { /* non-JSON */ } }
    throw err;
  }
  return res.json() as Promise<T>;
}

async function writeJson<T>(method: "POST" | "PUT", path: string, body: unknown): Promise<T> {
  const res = await call(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw await refusal(res);
  return res.json() as Promise<T>;
}
const postJson = <T>(path: string, body: unknown = {}): Promise<T> => writeJson<T>("POST", path, body);
const putJson = <T>(path: string, body: unknown = {}): Promise<T> => writeJson<T>("PUT", path, body);

// ── reads ────────────────────────────────────────────────────────────────────
/** `about`: with `author`, also the digests Trov wrote about that person (My Work › Your sessions, Q30).
 *  `importance` narrows to what Sift rated (`notable` = notable or breaking) and `order` leads with it (#164). */
export interface FeedQuery { author?: string; about?: boolean; tags?: string[]; limit?: number; importance?: FeedImportanceFilter; order?: FeedOrder }
export function getFeed(q: FeedQuery = {}): Promise<FeedRow[]> { return getFeedPage(q).then((r) => r.feed); }
/** The Feed's page with `aiOff`: true when it holds an entry Trov wrote but Trov writes no new ones (the org's switch
 *  off, or no key) — the one-time "Trov now writes entries…" note is then not said (Q29). */
export function getFeedPage(q: FeedQuery = {}): Promise<{ feed: FeedRow[]; aiOff: boolean }> {
  const p = new URLSearchParams();
  if (q.author) p.set("author", q.author);
  if (q.author && q.about) p.set("about", "1");
  if (q.tags && q.tags.length) p.set("tags", q.tags.join(","));
  if (q.limit) p.set("limit", String(q.limit));
  if (q.importance && q.importance !== "all") p.set("importance", q.importance);
  if (q.order && q.order !== "recent") p.set("order", q.order);
  const qs = p.toString();
  return getJson<{ feed: FeedRow[]; aiOff?: boolean }>(`/feed${qs ? `?${qs}` : ""}`).then((r) => ({ feed: r.feed, aiOff: r.aiOff === true }));
}

/** The Feed aside's "This week" (`GET /feed/stats`): the last `days` of the WHOLE
 *  feed, bucketed into the viewer's local days (`tz` = minutes east of UTC). */
export function getFeedStats(days = 7, tz = -new Date().getTimezoneOffset()): Promise<FeedStats> {
  return getJson<FeedStats>(`/feed/stats?days=${days}&tz=${tz}`);
}

/** Home (`GET /home`): the org's daily activity (HOME_DAYS local days, `tz` = minutes east of UTC), the team and
 *  what each is on, the repositories with their last push, the backlog and Triage counts. */
export function getHome(tz = -new Date().getTimezoneOffset()): Promise<HomeData> {
  return getJson<HomeData>(`/home?tz=${tz}`);
}

/** Home's Getting started list: the caller's own steps in this org (shared/getting-started-core.ts). */
export function getGettingStarted(): Promise<GettingStartedDTO> { return getJson<GettingStartedDTO>("/getting-started"); }
/** Close the list for the caller here, or open it again. */
export function setGettingStartedDismissed(dismissed: boolean): Promise<{ ok: true; dismissed: boolean }> { return postJson("/getting-started/dismiss", { dismissed }); }

/** The Docs tree: every doc's metadata and its outline, built on the server — never a body. */
export function listDocs(): Promise<DocListRow[]> {
  return getJson<{ docs: DocListRow[] }>("/docs").then((r) => r.docs);
}
/** Every doc without its body (`/docs?fields=meta`) — My Work's "Docs you own". */
export function listDocMeta(): Promise<DocMetaRow[]> {
  return getJson<{ docs: DocMetaRow[] }>("/docs?fields=meta").then((r) => r.docs);
}

/** One doc for its page: its live body, its tags, its versions WITHOUT their bodies, and `page` — its place in its
 *  space's tree, its links both ways and the rail (shared/docs-core.ts `DocPageDTO`). */
export function getDoc(slug: string): Promise<{ doc: DocRow; versions: DocVersionMetaRow[]; tags?: string[]; page?: DocsT.DocPageDTO }> {
  return getJson<{ doc: DocRow; versions: DocVersionMetaRow[]; tags?: string[]; page?: DocsT.DocPageDTO }>(`/doc/${encodeURIComponent(slug)}`).catch((e) => {
    if (e instanceof ApiError && e.status === 404) throw new NotFound(slug);
    throw e;
  });
}
/** Move a page in its space's tree (`POST /doc/:slug/move`, a person's write): into / before / after another page of
 *  the same space, or to the end of the top level. A refusal is an ApiError whose message is its code (`cycle`,
 *  `too_deep`, `self`, `other_space`, `archived`, `not_found`, `invalid`). */
export function moveDoc(slug: string, target: DocsT.DocMoveBody): Promise<DocsT.DocMoveResult> {
  return postJson<DocsT.DocMoveResult>(`/doc/${encodeURIComponent(slug)}/move`, target);
}
/** Archive a page (0083_doc_archive): an admin or an owner of its space; cookie only, never an agent's. Its children
 *  move up a level. A refusal is an ApiError whose message is the code (`forbidden`, `archived`, `space_archived` …). */
export function archiveDoc(slug: string): Promise<DocsT.DocArchiveResult> {
  return postJson<DocsT.DocArchiveResult>(`/doc/${encodeURIComponent(slug)}/archive`, {});
}
/** Restore an archived page: back under its old parent when it can, else at the top level. */
export function restoreDoc(slug: string): Promise<DocsT.DocRestoreResult> {
  return postJson<DocsT.DocRestoreResult>(`/doc/${encodeURIComponent(slug)}/restore`, {});
}
/** One version of a doc with its body — read only when a version's text is shown. */
export function getDocVersion(slug: string, version: number): Promise<DocVersionRow> {
  return getJson<{ version: DocVersionRow }>(`/doc/${encodeURIComponent(slug)}/versions/${version}`).then((r) => r.version).catch((e) => {
    if (e instanceof ApiError && e.status === 404) throw new NotFound(`${slug} v${version}`);
    throw e;
  });
}

// The read-side query envelope, re-declared here (web/ can't import the @shared
// contract's Zod module). Mirrors shared/contract.ts QueryResult exactly.
export type Authority = "live" | "staged_pending" | "unpromoted" | "draft";
export type QueryType = "doc" | "decision" | "feed" | "sprint" | "artifact";
export interface QueryPrimary {
  type: QueryType; id: string; title: string;
  section: string | null; space: string | null;
  body: string; authority: Authority;
  current_version: number | null; pending_version: number | null;
  staged_body: string | null; confidence: string | null;
  updated_at: string | null; updated_by: string | null; score: number;
}
export interface QueryPointer {
  type: QueryType; id: string; title: string; snippet: string; authority: Authority; score: number;
}
export interface QueryResult {
  primary: QueryPrimary[]; pointers: QueryPointer[]; meta: { engine: "fts5"; total: number };
}

// Human Search: the route forces include_staged:false, so results are live-only.
/** The "search everything" dropdown (GET /search/quick): titles + one-line excerpts per
 *  type, never bodies. `signal` aborts it when the next keystroke lands. */
export async function quickSearch(q: string, signal?: AbortSignal, limit?: number): Promise<QuickSearchResult> {
  const p = new URLSearchParams({ q });
  if (limit) p.set("limit", String(limit));
  const res = await call(`/search/quick?${p}`, { signal });
  if (!res.ok) throw new ApiError(res.status, `/search/quick -> ${res.status}`);
  return ((await res.json()) as { result: QuickSearchResult }).result;
}

export function search(q: string, opts: { types?: QueryType[]; section?: string; space?: string; limit?: number } = {}): Promise<QueryResult> {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (opts.types && opts.types.length) p.set("types", opts.types.join(","));
  if (opts.section) p.set("section", opts.section);
  if (opts.space) p.set("space", opts.space);
  if (opts.limit) p.set("limit", String(opts.limit));
  const qs = p.toString();
  return getJson<{ result: QueryResult }>(`/search${qs ? `?${qs}` : ""}`).then((r) => r.result);
}

// The roadmap read is the ADMIN plan: an authored narrative + version metadata
// alongside the sprints (each carrying its computed progress — no live GitHub).
// Mirrors src/tools/plan.ts's PlanView exactly (web/ can't import src/, so the
// envelope is re-declared here; SprintView itself comes from @shared/sprints).
export interface PlanView {
  narrative: string;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  sprints: SprintView[];
  /** What Trov wrote about where the work went against the plan; absent with AI off or nothing written. */
  drift?: AiPlanDrift;
  /** An admin's open Roadmap suggestions (a sprint draft, a narrative); absent for everyone else. */
  suggestions?: AiSuggestion[];
}
export function getRoadmap(): Promise<PlanView> {
  return getJson<PlanView>("/roadmap");
}

export function listNeedsTriage(): Promise<NeedsTriageRow[]> {
  return getJson<{ items: NeedsTriageRow[] }>("/needs-triage").then((r) => r.items);
}
/** `order: "risk"` (#160) asks the server to lead with the labelled ones; omitted or `queue` is the plain order. */
export function listAdrs(status?: string, order?: ReviewOrder): Promise<AdrRow[]> {
  const p = new URLSearchParams();
  if (status) p.set("status", status);
  if (order === "risk") p.set("order", "risk");
  const qs = p.toString();
  return getJson<{ adrs: AdrRow[]; askFlags?: AskFlag[] }>(`/adrs${qs ? `?${qs}` : ""}`)
    .then((r) => attachAskFlags(r.adrs, r.askFlags, (a) => `decision:${a.id}`));
}
export interface MeIdentity { provider: "github" | "google"; label: string; linked_at: string }
/** `avatar_url` is already resolved (`avatarSrc`: an uploaded photo, else the provider's
 *  picture). `role` is optional so a Worker from before 0036 still reads. */
/** `orgs` is every org the person is in, each with THEIR role there — what the SPA routes and gates on
 *  (there is no person-level `admin`: admin means admin or owner of the org on screen). */
export interface Me {
  handle: string; name: string | null; avatar_url: string | null; color: PersonColor; identities: MeIdentity[];
  orgs: OrgT.MyOrg[]; superadmin: boolean; pending_invites: number;
  /** Still to be told, once, that email digests are off by default. */
  digests_notice?: boolean;
}
export function dismissDigestsNotice(): Promise<{ ok: true }> { return postJson("/auth/me/digests-notice/dismiss"); }
export function getMe(): Promise<Me> {
  return getJson<Me>("/auth/me");
}

// ── onboarding (sealed `onboard` cookie; 401 → Unauthorized) ─────────────────
export interface OnboardPrefill { provider: "github" | "google"; label: string; email: string | null; name: string | null; avatar_url: string | null; suggested_handle: string }
export function getOnboardPrefill(): Promise<OnboardPrefill> { return getJson<OnboardPrefill>("/auth/onboard"); }
export function checkHandle(handle: string): Promise<{ available: boolean; reason?: "invalid" | "reserved" | "taken" }> {
  return getJson(`/auth/handle-check?handle=${encodeURIComponent(handle)}`);
}
export function submitOnboard(b: { handle: string; name: string | null; color: PersonColor }): Promise<{ ok: true; handle: string; redirect?: string }> { return postJson("/auth/onboard", b); }

// ── profile + identities ──────────────────────────────────────────────────────
export function updateMe(b: { name?: string | null; color?: PersonColor }): Promise<{ ok: true; name: string | null; color: PersonColor }> { return putJson("/auth/me", b); }
export function unlinkIdentity(provider: "github" | "google"): Promise<{ ok: true }> { return postJson(`/auth/identities/${provider}/unlink`); }
export function renameHandle(handle: string): Promise<{ ok: true; handle: string }> { return postJson("/auth/me/handle", { handle }); }

// ── persons directory + profiles ──────────────────────────────────────────────
export function listPersons(): Promise<PersonSummary[]> { return getJson<{ persons: PersonSummary[] }>("/persons").then((r) => r.persons); }
/** One person's profile page. 404 (an unknown or reserved handle) is NotFound. `responsibilities`
 *  arrives only for the person themselves or an admin. */
export function getPersonProfile(handle: string): Promise<PersonProfile> {
  return getJson<PersonProfile>(`/api/people/${encodeURIComponent(handle)}`).catch((e) => {
    if (e instanceof ApiError && e.status === 404) throw new NotFound(handle);
    throw e;
  });
}
/** Upload MY avatar (multipart `file`; the caller downsizes it first). 400 a type the Worker
 *  refuses, 413 over `AVATAR_MAX_BYTES`. Answers with the resolved `avatar_url`. */
export async function uploadAvatar(file: Blob, filename = "avatar"): Promise<{ ok: true; avatar_url: string | null }> {
  const fd = new FormData();
  fd.set("file", file, filename);
  const res = await call("/api/people/me/avatar", { method: "POST", body: fd });
  if (!res.ok) throw await refusal(res);
  return res.json() as Promise<{ ok: true; avatar_url: string | null }>;
}
/** Drop MY uploaded avatar: `avatar_url` falls back to the provider picture, or null (initials). */
export function removeAvatar(): Promise<{ ok: true; avatar_url: string | null }> {
  return postJson("/api/people/me/avatar/remove");
}

// ── Org settings (/api/orgs, /api/o/:slug/… — web/src/org-settings.ts, integrations.ts) ──
// Self-contained: its own sender, so a refusal keeps the server's `message` and `field` (they
// never carry a submitted value). Nothing here ever RECEIVES a secret: the API is write-only.
// Namespace imports under names of their own, so this block never collides with another import of the same types.
import type * as OrgT from "@shared/orgs";
import { isPlanRefusal, planRefusalSentence, type PlanRefusal, type OrgPlanView, type PlatformGrant, type GrantTarget, type PlanId, type PlanOverrides, type GiftLength } from "@shared/plans";
import type * as IntT from "@shared/integrations";
import type { BillingCheckoutRequest, BillingCheckoutResponse, BillingConfigResponse, BillingStatusResponse, PurchasablePlan } from "@shared/billing";
import type * as GhT from "@shared/github-app";
import type { AskFlag } from "@shared/ai-ask-core";
import { AI_ROUTES, type AiAcceptBody, type AiFeedbackBody, type AiSettings, type AiSettingsPut, type AiPlanDrift, type AiSuggestion, type FeedImportanceFilter, type FeedOrder, type ReviewOrder } from "@shared/ai-core";
import { AI_FILTER_ROUTE, type AiFilterAnswer, type AiFilterBody } from "@shared/ai-filter-core";
import { ASK_ROUTES, type AskSettings, type AskSettingsPut, type AskState } from "@shared/ai-ask-core";
import type * as TagT from "@shared/tags-core";
/** A refused org-settings call: `message` is the error CODE (as everywhere in this file),
 *  `detail` the server's sentence, `field` the input it is about. */
export class OrgApiError extends ApiError {
  constructor(status: number, code: string, readonly detail: string | null, readonly field: string | null) { super(status, code); }
}
async function orgRefusal(res: Response): Promise<OrgApiError> {
  let j: { error?: unknown; message?: unknown; field?: unknown; retry_after?: unknown } = {};
  try { j = (await res.json()) as typeof j; } catch { /* non-JSON */ }
  const err = new OrgApiError(res.status, typeof j.error === "string" ? j.error : String(res.status), typeof j.message === "string" ? j.message : null, typeof j.field === "string" ? j.field : null);
  err.retryAfter = retryAfterOf(j);
  err.plan = planOf(j);
  return err;
}
async function orgSend<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers = { "content-type": "application/json" }; }
  const res = await call(path, init);
  if (!res.ok) throw await orgRefusal(res);
  return res.json() as Promise<T>;
}
const orgPath = (slug: string, rest: string): string => `/api/o/${encodeURIComponent(slug)}${rest}`;

/** An admin sets a repository's default Group by on the Overview (`repo_settings.overview_group`; null clears it). */
export function putRepoSettings(slug: string, repo: string, overviewGroup: GroupBy | null): Promise<RepoSettingsDTO> {
  return orgSend<RepoSettingsDTO>("PUT", orgPath(slug, REPO_SETTINGS_ROUTE), { repo, overview_group: overviewGroup });
}
const integrationPath = (slug: string, kind: IntT.IntegrationKind, scope: string, action = ""): string =>
  orgPath(slug, `/integrations/${kind}${scope ? `/${encodeURIComponent(scope)}` : ""}${action}`);

/** My orgs, my pending invites and the superadmin flag (`GET /api/orgs`). */
export function getMyOrgs(): Promise<OrgT.MyOrgsResponse> { return orgSend("GET", "/api/orgs"); }
/** Create an org by USING a grant (`GET /api/orgs`'s `grants`; `grant` = its id, else the oldest) or, with
 *  `plan: "free"` (or holding no grant), on Free: the caller becomes its owner. Refusals: `invalid_slug`,
 *  `reserved_slug`, `slug_taken`, `invalid_name`, `no_grant`, `free_org_limit` (they own a Free org already). */
/** Is this organization handle (slug) free? Asked as the person types in the create dialog. */
export function checkOrgSlug(slug: string): Promise<{ available: boolean; reason?: "invalid" | "reserved" | "taken" }> {
  return getJson(`/api/orgs/slug-check?slug=${encodeURIComponent(slug)}`);
}
export function createOrg(body: { slug: string; name: string; grant?: number; plan?: "free"; /** The AI switch it starts with; absent = on. */ ai?: boolean }): Promise<OrgT.MyOrg> {
  return orgSend<{ org: OrgT.MyOrg }>("POST", "/api/orgs", body).then((r) => r.org);
}
/** My Sample workspace (src/orgs/sample.ts): the one I own, or a new one. */
export function createSampleOrg(): Promise<OrgT.MyOrg> {
  return orgSend<{ org: OrgT.MyOrg }>("POST", "/api/orgs/sample").then((r) => r.org);
}
/** Answer one of MY pending invites (`GET /api/orgs`'s `invites`). */
export function respondToInvite(id: number, accept: boolean): Promise<unknown> { return orgSend("POST", `/api/invites/${id}/${accept ? "accept" : "decline"}`); }
/** My membership of one org, and its connected repositories. A 404 = not mine (or suspended, or unknown). */
export function getOrgMe(slug: string): Promise<OrgT.OrgMeResponse> { return orgSend("GET", orgPath(slug, "/me")); }
/** MY personal MCP tokens for the CURRENT org (never another org's, never anyone else's). */
export function listMcpTokens(): Promise<McpTokenSummary[]> { return getJson<{ tokens: McpTokenSummary[] }>("/mcp-tokens").then((r) => r.tokens); }
export function revokeMcpToken(id: number): Promise<{ ok: true }> { return postJson(`/mcp-tokens/${id}/revoke`); }
/** The org's plan, its limits and its use of each (any member). */
export function getOrgPlan(slug: string): Promise<OrgPlanView> { return orgSend("GET", orgPath(slug, "/plan")); }
// Billing (shared/billing.ts; src/billing/routes.ts). Each of the three owner calls answers a URL on Stripe's
// own pages — the SPA only ever navigates to it. A refusal keeps the server's sentence (`OrgApiError.detail`).
/** "Manage billing": the Stripe Customer Portal for this org's customer (owner only). */
export function openBillingPortal(slug: string): Promise<{ url: string }> { return orgSend("POST", orgPath(slug, "/billing/portal"), {}); }
/** "Add a seat" / "Change seats": the portal, straight to the subscription's seat count (owner only). */
export function openBillingSeats(slug: string): Promise<{ url: string }> { return orgSend("POST", orgPath(slug, "/billing/portal"), { seats: true }); }
/** "Cancel plan": Stripe's cancel page for this org's subscription, returning to Trov when it is done. */
export function openBillingCancel(slug: string): Promise<{ url: string }> { return orgSend("POST", orgPath(slug, "/billing/portal"), { cancel: true }); }
/** "Upgrade to Pro": a Free org starts a subscription — a Stripe Checkout for the SAME org (owner only). */
export function upgradeBilling(slug: string, plan: PurchasablePlan): Promise<{ url: string }> { return orgSend("POST", orgPath(slug, "/billing/upgrade"), { plan }); }
/** The payment page's own call (billing-checkout.ts): its Checkout Session — a client secret for Stripe's
 *  embedded form, or Stripe's hosted URL. `slug` = the organization being upgraded; none = a new purchase. */
export function askBillingCheckout(slug: string | null, req: BillingCheckoutRequest): Promise<BillingCheckoutResponse> {
  return orgSend("POST", slug ? orgPath(slug, "/billing/upgrade") : "/api/billing/checkout", req);
}
/** The waiting room's poll: a checkout THIS person started (a 404 for anyone else's). */
export function getBillingStatus(sessionId: string): Promise<BillingStatusResponse> { return orgSend("GET", `/api/billing/status?session_id=${encodeURIComponent(sessionId)}`); }
/** What can be bought, and the caller's own paid organizations (public: the pricing page asks it signed out too). */
export function getBillingConfig(): Promise<BillingConfigResponse> { return orgSend("GET", "/api/billing/config"); }
export function getOrgSettings(slug: string): Promise<{ org: OrgT.OrgSettings; can_edit: boolean }> { return orgSend("GET", orgPath(slug, "/settings")); }

// ── Trov's AI (shared/ai-core.ts `AI_ROUTES`; cookie only, never MCP) ─────────
/** Org settings › AI: the switches, this month's use of each AI allowance, what is sent to whom (any member). */
export function getAiSettings(slug: string): Promise<AiSettings> { return orgSend("GET", orgPath(slug, AI_ROUTES.settings)); }
/** Flip the AI switch and/or Ask Trov's Auto switch (admin). Answers the settings as they now stand. */
export function putAiSettings(slug: string, body: AiSettingsPut): Promise<AiSettings> { return orgSend("PUT", orgPath(slug, AI_ROUTES.settings), body); }
/** Accept a suggestion; `value` replaces the suggested one (a renamed theme: `{ name }`). A kind with no
 *  accept handler yet answers 409 `not_available` (`OrgApiError.message`), which the screen says. */
export function acceptAiSuggestion(id: number, value?: unknown): Promise<unknown> {
  const body: AiAcceptBody = value === undefined ? {} : { value };
  return orgSend("POST", AI_ROUTES.accept(id), body);
}
export function dismissAiSuggestion(id: number): Promise<unknown> { return orgSend("POST", AI_ROUTES.dismiss(id), {}); }
/** "Wrong?": hides the item for this person from now on; never edits the record. */
export function sendAiFeedback(body: AiFeedbackBody): Promise<unknown> { return orgSend("POST", AI_ROUTES.feedback, body); }
/** The plain-language filter (#162): a sentence → the screen's own filter fields, checked by the server. A refusal
 *  is an `OrgApiError` whose `detail` is the sentence to show (`unreadable`, `off`, `no_key`), or the house 402 / 429. */
export function runAiFilter(slug: string, body: AiFilterBody): Promise<AiFilterAnswer> { return orgSend("POST", orgPath(slug, AI_FILTER_ROUTE), body); }
// ── Ask Trov: Settings › Trov (shared/ai-ask-core.ts `ASK_ROUTES`; cookie only) ──
/** The composer's standing: the org's switch, the plan and the modes it offers (with their words). */
export function getAskState(slug: string): Promise<AskState> { return orgSend("GET", orgPath(slug, ASK_ROUTES.state)); }
/** My instructions and default mode in this org. */
export function getAskSettings(slug: string): Promise<AskSettings> { return orgSend("GET", orgPath(slug, ASK_ROUTES.settings)); }
/** Save them. A default mode the plan does not offer is refused (403 `mode_unavailable`). */
export function putAskSettings(slug: string, body: AskSettingsPut): Promise<AskSettings> { return orgSend("PUT", orgPath(slug, ASK_ROUTES.settings), body); }
export function putOrgSettings(slug: string, name: string): Promise<{ ok: true; org: OrgT.OrgSettings }> { return orgSend("PUT", orgPath(slug, "/settings"), { name }); }
/** Upload the org's image (multipart `file`; the caller crops and downsizes it first — avatar.ts). Admin+.
 *  Refusals: `invalid_image` (400), `too_large` (413), `rate_limited` (429). Answers with the image that shows now. */
export async function uploadOrgLogo(slug: string, file: Blob, filename = "logo"): Promise<OrgT.OrgLogo> {
  const fd = new FormData();
  fd.set("file", file, filename);
  const res = await call(orgPath(slug, "/logo"), { method: "POST", body: fd });
  if (!res.ok) throw await orgRefusal(res);
  return ((await res.json()) as OrgT.OrgLogoResponse).logo;
}
/** Remove the org's UPLOADED image. What shows now: GitHub's, when the org has a repository to import from, else none. */
export function removeOrgLogo(slug: string): Promise<OrgT.OrgLogo> {
  return orgSend<OrgT.OrgLogoResponse>("POST", orgPath(slug, "/logo/remove")).then((r) => r.logo);
}
export function listOrgMembers(slug: string): Promise<OrgT.OrgMember[]> { return orgSend<{ members: OrgT.OrgMember[] }>("GET", orgPath(slug, "/members")).then((r) => r.members); }
export function updateOrgMember(slug: string, handle: string, patch: { role?: OrgT.OrgRole; title?: string | null; responsibilities?: string | null }): Promise<OrgT.OrgMember[]> {
  return orgSend<{ members: OrgT.OrgMember[] }>("PUT", orgPath(slug, `/members/${encodeURIComponent(handle)}`), patch).then((r) => r.members);
}
export function removeOrgMember(slug: string, handle: string): Promise<{ ok: true; left: boolean }> { return orgSend("DELETE", orgPath(slug, `/members/${encodeURIComponent(handle)}`)); }
export function listOrgInvites(slug: string): Promise<OrgT.OrgInvite[]> { return orgSend<{ invites: OrgT.OrgInvite[] }>("GET", orgPath(slug, "/invites")).then((r) => r.invites); }
/** Invite by GitHub login or e-mail. An e-mail invite is MAILED by the same call — the row's `mail_status` says how that went. */
export function createOrgInvite(slug: string, body: ({ github_login: string } | { email: string; name?: string }) & { role: "admin" | "member" }): Promise<OrgT.OrgInvite> {
  return orgSend<{ invite: OrgT.OrgInvite }>("POST", orgPath(slug, "/invites"), body).then((r) => r.invite);
}
/** Mail a pending e-mail invite again; the row comes back with the new outcome. 409 `no_address` for a GitHub-login invite. */
export function resendOrgInvite(slug: string, id: number): Promise<OrgT.OrgInvite> {
  return orgSend<{ invite: OrgT.OrgInvite }>("POST", orgPath(slug, `/invites/${id}/resend`)).then((r) => r.invite);
}
export function revokeOrgInvite(slug: string, id: number): Promise<{ ok: true }> { return orgSend("POST", orgPath(slug, `/invites/${id}/revoke`)); }
export function listOrgRepos(slug: string): Promise<IntT.OrgRepoDTO[]> { return orgSend<{ repos: IntT.OrgRepoDTO[] }>("GET", orgPath(slug, "/repos")).then((r) => r.repos); }
/** Add a repository, or — naming one the org already has with `is_primary: true` — make it the primary. */
export function addOrgRepo(slug: string, repo_full_name: string, is_primary?: boolean): Promise<IntT.OrgRepoDTO[]> {
  return orgSend<{ repos: IntT.OrgRepoDTO[] }>("POST", orgPath(slug, "/repos"), is_primary === undefined ? { repo_full_name } : { repo_full_name, is_primary }).then((r) => r.repos);
}
export function removeOrgRepo(slug: string, id: string): Promise<{ removed_secrets: string[]; repos: IntT.OrgRepoDTO[] }> { return orgSend("DELETE", orgPath(slug, `/repos/${encodeURIComponent(id)}`)); }
// ── the GitHub App (docs/architecture/github-app.md) ──
/** Where "Connect with GitHub" goes: the org's start route, which redirects to GitHub. A LINK's href —
 *  a navigation, never a fetch. `existing` links an installation that is already there. */
export function githubInstallHref(slug: string, o: { existing?: boolean; account?: string } = {}): string {
  const q = o.existing ? `?existing=1${o.account ? `&account=${encodeURIComponent(o.account)}` : ""}` : "";
  return orgPath(slug, `/github/install${q}`);
}
/** The org's GitHub App connection — any member (an admin gets the id, the last error and the manage link). */
export function getOrgGithub(slug: string): Promise<GhT.GithubAppStatusDTO> { return orgSend("GET", orgPath(slug, "/github")); }
/** The repositories the org's installation can see. Admin+. 404 `not_connected`, 502 `github_failed`. */
export function listOrgGithubRepos(slug: string, refresh = false): Promise<GhT.GithubReposDTO> { return orgSend("GET", orgPath(slug, `/github/repositories${refresh ? "?refresh=1" : ""}`)); }
/** Track one of them (or make it the primary). 404 `not_visible` when the installation cannot see it. */
export function trackOrgGithubRepo(slug: string, repo_full_name: string, is_primary?: boolean): Promise<IntT.OrgRepoDTO[]> {
  return orgSend<{ repos: IntT.OrgRepoDTO[] }>("POST", orgPath(slug, "/github/repositories"), is_primary === undefined ? { repo_full_name } : { repo_full_name, is_primary }).then((r) => r.repos);
}
/** Test connection for the App: a real read through an installation token. */
export function testOrgGithub(slug: string): Promise<{ ok: boolean; detail: string; github_app: GhT.GithubAppStatusDTO }> { return orgSend("POST", orgPath(slug, "/github/test")); }
/** End the binding in Trov. The App stays installed on GitHub; the repositories stay connected. */
export function disconnectOrgGithub(slug: string): Promise<{ ok: true; github_app: GhT.GithubAppStatusDTO; repos: IntT.OrgRepoDTO[] }> { return orgSend("POST", orgPath(slug, "/github/disconnect")); }
export function listOrgEnvironments(slug: string): Promise<IntT.OrgEnvironmentDTO[]> { return orgSend<{ environments: IntT.OrgEnvironmentDTO[] }>("GET", orgPath(slug, "/environments")).then((r) => r.environments); }
export type OrgEnvironmentWrite = Partial<Omit<IntT.OrgEnvironmentDTO, "key" | "position" | "created_at" | "updated_at" | "updated_by">>;
export function putOrgEnvironment(slug: string, key: string, body: OrgEnvironmentWrite): Promise<{ environment: IntT.OrgEnvironmentDTO; created: boolean; removed_secrets: string[] }> {
  return orgSend("PUT", orgPath(slug, `/environments/${encodeURIComponent(key)}`), body);
}
export function reorderOrgEnvironments(slug: string, order: string[]): Promise<IntT.OrgEnvironmentDTO[]> {
  return orgSend<{ environments: IntT.OrgEnvironmentDTO[] }>("PUT", orgPath(slug, "/environments"), { order }).then((r) => r.environments);
}
export function deleteOrgEnvironment(slug: string, key: string): Promise<{ removed_secrets: string[]; environments: IntT.OrgEnvironmentDTO[] }> { return orgSend("DELETE", orgPath(slug, `/environments/${encodeURIComponent(key)}`)); }
export function listOrgIntegrations(slug: string): Promise<IntT.IntegrationsListDTO> { return orgSend("GET", orgPath(slug, "/integrations")); }
/** Store a credential (409 `already_configured` if one is set — rotate instead). The value goes out once and never comes back. */
export function setOrgIntegration(slug: string, kind: IntT.IntegrationKind, scope: string, secret: string, config?: Record<string, string>): Promise<IntT.IntegrationDTO> {
  return orgSend<{ integration: IntT.IntegrationDTO }>("PUT", integrationPath(slug, kind, scope), config ? { secret, config } : { secret }).then((r) => r.integration);
}
export function rotateOrgIntegration(slug: string, kind: IntT.IntegrationKind, scope: string, secret: string): Promise<IntT.IntegrationDTO> {
  return orgSend<{ integration: IntT.IntegrationDTO }>("POST", integrationPath(slug, kind, scope, "/rotate"), { secret }).then((r) => r.integration);
}
export function deleteOrgIntegration(slug: string, kind: IntT.IntegrationKind, scope: string): Promise<IntT.IntegrationDTO> {
  return orgSend<{ integration: IntT.IntegrationDTO }>("DELETE", integrationPath(slug, kind, scope)).then((r) => r.integration);
}
export function putOrgIntegrationConfig(slug: string, kind: IntT.IntegrationKind, scope: string, config: Record<string, string>): Promise<IntT.IntegrationDTO> {
  return orgSend<{ integration: IntT.IntegrationDTO }>("PUT", integrationPath(slug, kind, scope, "/config"), { config }).then((r) => r.integration);
}
export function testOrgIntegration(slug: string, kind: IntT.IntegrationKind, scope: string): Promise<IntT.IntegrationTestDTO> { return orgSend("POST", integrationPath(slug, kind, scope, "/test")); }
/** Owner only: a new data key, every stored secret re-encrypted under it. */
export function rotateOrgKey(slug: string): Promise<{ rotated: boolean; key_version: number | null; secrets: number }> { return orgSend("POST", orgPath(slug, "/integrations/rotate-key")); }
export function listOrgAudit(slug: string, limit = 50): Promise<IntT.OrgAuditDTO[]> { return orgSend<{ audit: IntT.OrgAuditDTO[] }>("GET", orgPath(slug, `/integrations/audit?limit=${limit}`)).then((r) => r.audit); }

// ── Org settings › Hosting (/api/o/:slug/hosting…, …/environments/:key/parts/:part — src/hosting/routes.ts) ──
// Admin+ except the provider catalogue. A token is pasted through the Integrations calls above (the provider's
// kind is `HOSTING_INTEGRATION_KIND[provider]`); an install / OAuth connection is `startHostingConnect` + a
// full-page navigation to its `url` — the provider sends the browser back to `/hosting/<provider>/callback`,
// which always redirects: to `/<slug>/?hosting=<outcome>&provider=<id>#org/hosting` (`HOSTING_CONNECT_OUTCOMES`,
// shared/hosting.ts — read `?hosting=` once at boot, like `?github=`), `/?hosting=<outcome>` when its intent
// could not be read, or `/` when nobody was signed in.
import type * as HostT from "@shared/hosting";
/** Everything Org settings › Hosting shows, in one read: providers, environments + parts, connections, checklist. */
export function getHostingSetup(slug: string): Promise<HostT.HostingSetupDTO> { return orgSend("GET", orgPath(slug, "/hosting")); }
/** The provider catalogue alone (any member). */
export function listHostingProviders(slug: string): Promise<HostT.HostingProviderDTO[]> {
  return orgSend<{ providers: HostT.HostingProviderDTO[] }>("GET", orgPath(slug, "/hosting/providers")).then((r) => r.providers);
}
/** Create or replace a part. Cloudflare / Railway are the environment's `frontend` / `backend` (their own columns).
 *  Refusals: `invalid` (+ `field`), `not_found`, `too_many_parts`, `part_conflict`. */
export function putEnvironmentPart(slug: string, env: string, part: string, body: HostT.PartWrite): Promise<{ part: HostT.EnvironmentPartDTO; created: boolean }> {
  return orgSend("PUT", orgPath(slug, `/environments/${encodeURIComponent(env)}/parts/${encodeURIComponent(part)}`), body);
}
export function deleteEnvironmentPart(slug: string, env: string, part: string): Promise<{ ok: true; removed: { env: string; part: string; provider: HostT.HostingProviderId; legacy: boolean } }> {
  return orgSend("DELETE", orgPath(slug, `/environments/${encodeURIComponent(env)}/parts/${encodeURIComponent(part)}`));
}
/** Begin an install / OAuth connection; then `location.assign(result.url)`. The call also sets the sealed-intent
 *  cookie the callback checks, so it must be made from the browser that will follow the URL. An org already
 *  connected is not refused: the new grant replaces it at the callback. Refusals (409): `not_available`,
 *  `not_installable`, `not_configured` — offer the token method instead. */
export function startHostingConnect(slug: string, provider: HostT.HostingProviderId): Promise<HostT.ConnectStartDTO> {
  return orgSend("POST", orgPath(slug, `/hosting/${provider}/connect`));
}
/** Disconnect from Trov's side: an installed integration is removed on the provider's side too (best effort). */
export function disconnectHosting(slug: string, provider: HostT.HostingProviderId, scope = ""): Promise<{ connection: HostT.HostingConnectionDTO; upstream: "revoked" | "failed" | "none" }> {
  return orgSend("POST", orgPath(slug, `/hosting/${provider}/disconnect`), scope ? { scope } : {});
}
/** "Remove old tokens": a provider's leftover per-environment credentials (never its org-wide connection). */
export function removeHostingLeftovers(slug: string, provider: HostT.HostingProviderId): Promise<HostT.HostingLeftoversRemovedDTO> {
  return orgSend("DELETE", orgPath(slug, `/hosting/${provider}/leftovers`));
}
/** Test connection — the credential alone, or against one part (`{ env, part }`). */
export function testHosting(slug: string, provider: HostT.HostingProviderId, target: { scope?: string; env?: string; part?: string } = {}): Promise<HostT.HostingTestDTO> {
  return orgSend("POST", orgPath(slug, `/hosting/${provider}/test`), target);
}

// ── Org settings › Repositories › a repo › Apps (repo setups, Phase D2; src/repo/apps-routes.ts, admin+) ──
/** `/api/o/<slug>/repos/<owner>/<name><rest>`. */
const repoPath = (slug: string, repo: string, rest: string): string => orgPath(slug, `/repos/${repo.split("/").map(encodeURIComponent).join("/")}${rest}`);
/** Everything the Apps tab draws for one repository, in one read. */
export function getRepoAppsSetup(slug: string, repo: string): Promise<ScanT.RepoAppsSetupDTO> { return orgSend("GET", repoPath(slug, repo, "/apps")); }
/** An app's own fields, as the Apps tab writes them (src/repo/apps.ts `putRepoApp`). */
export interface RepoAppBody { kind?: AppsT.AppKind; label?: string; folder?: string; watch?: string[]; release_signal?: string | null }
/** Create or change an app of this repository. Refusals: `invalid` (+ `field`), `app_conflict` (the key is another repository's). */
export function putRepoAppSetup(slug: string, repo: string, key: string, body: RepoAppBody): Promise<{ app: AppsT.RepoApp; created: boolean }> {
  return orgSend("PUT", repoPath(slug, repo, `/apps/${encodeURIComponent(key)}`), body);
}
/** Remove an app; `removeParts` takes its parts (and their deploy history) with it. */
export function deleteRepoAppSetup(slug: string, repo: string, key: string, removeParts: boolean): Promise<{ key: string; removed_parts: { env: string; part: string }[]; kept_parts: number }> {
  return orgSend("DELETE", repoPath(slug, repo, `/apps/${encodeURIComponent(key)}${removeParts ? "?parts=remove" : ""}`));
}
/** "What is it?" answered "One service" (#144): the environment's URL and health path, the app and its one part, in
 *  one step. Refusals: `invalid` (+ `field`), `key_taken`, `plan_limit` (402: a new environment does not fit). */
export function setUpOneService(slug: string, repo: string, body: ScanT.OneServiceWrite): Promise<ScanT.OneServiceResult> {
  return orgSend("POST", repoPath(slug, repo, "/one-service"), body);
}
// The scan's own routes (the scan and the suggestion lifecycle, Phase D1): called here, written there.
/** Scan again: read the repository's config files now. */
export function scanRepoNow(slug: string, repo: string): Promise<unknown> { return orgSend("POST", repoPath(slug, repo, "/scan")); }
/** Accept a suggestion: its app and parts are written as you. `undo` takes it back. */
export function acceptRepoSuggestion(slug: string, repo: string, id: string): Promise<{ undo?: string }> {
  return orgSend("POST", repoPath(slug, repo, `/suggestions/${encodeURIComponent(id)}/accept`));
}
/** Ignore a suggestion until the next Scan again. */
export function ignoreRepoSuggestion(slug: string, repo: string, id: string): Promise<{ undo?: string } | null> {
  return orgSend("POST", repoPath(slug, repo, `/suggestions/${encodeURIComponent(id)}/ignore`));
}
/** Take back an accept (or an ignore) by the token it answered. */
export function undoRepoSuggestion(slug: string, repo: string, undo: string): Promise<unknown> {
  return orgSend("POST", repoPath(slug, repo, "/suggestions/undo"), { undo });
}
import type * as ScanT from "@shared/repo-scan-core";
import type * as AppsT from "@shared/repo-apps-core";

// ADMIN action: trigger the server-side GitHub backfill (admin-only route). The
// worker holds the service token and fetches GitHub directly — no webhook secret.
// `batch` (1-based) / `of` (the client's own cap) let the server run the
// repo-capture reconcile on whichever batch ends the loop — including one that
// hits the cap while the summary budget is still exhausted, which the server
// otherwise has no way to see (src/tools/backfill.ts's isFinalBackfillBatch).
// A sync is a RUN of batches (docs/architecture/sync.md): the first batch sends `start: true`, each
// later one the `run` id the first answered with. A refusal is an ANSWER here, not a throw — the
// 409 (a run is already in progress) and the 503 / 502 of a failed batch carry the run to show.
export interface SyncBatchBody { batch: number; of: number; start?: true; run?: number }
export interface SyncBatchOk {
  ok: boolean;
  captured: number;
  unchanged: number;
  summarized: number;
  summaryBudgetExhausted: boolean;
  /** Present only on the batch that ends a Sync — the closing refresh rides that batch only. */
  repo?: { written: number; unchanged: number; failed: string[] };
  run: SyncRunView;
  summaries: SyncSummariesView;
}
export type SyncBatchAnswer =
  | { status: 200; body: SyncBatchOk }
  | { status: number; error: string; run: SyncRunView | null };
export async function adminBackfill(body: SyncBatchBody): Promise<SyncBatchAnswer> {
  const res = await call("/admin/backfill", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => null)) as (SyncBatchOk & { error?: unknown }) | null;
  if (res.ok && j && j.run) return { status: 200, body: j };
  return { status: res.ok ? 502 : res.status, error: typeof j?.error === "string" ? j.error : String(res.status), run: j?.run ?? null };
}
/** `GET /sync` — any member: the run in progress, the last one, and what a new one would do. */
export function getSync(): Promise<SyncStatusView> {
  return getJson<SyncStatusView>("/sync");
}

// ADMIN action: "Poll now" — refresh what the Repo dashboard polls for
// (admin-only route, no body): health pings, the three usage pollers, then the
// GitHub reconcile. Every write is idempotent with the cron's. Resolves to
// per-source outcomes; the response never carries a token, a header or an
// account id. A 409 (`ApiError.status`) means another refresh holds the lock.
// (The older, narrower `POST /admin/poll-usage` still exists; the SPA no longer calls it.)
export function adminPoll(): Promise<RepoRefreshResult> {
  return postJson("/admin/poll");
}

export function getMyDashboard(): Promise<DashboardData> {
  return getJson<DashboardData>("/me/dashboard");
}

/** The Repo dashboard — a D1-only projection; uncaptured sections arrive `not_connected`. `repo` (one of the
 *  org's repositories) and `app` (an app key, or `__repo`) scope it; the Worker reads them with the facts read. */
export function getRepoDashboard(q: { repo?: string | null; app?: string | null } = {}): Promise<RepoDashboard> {
  const p = new URLSearchParams();
  if (q.repo) p.set("repo", q.repo);
  if (q.app) p.set("app", q.app);
  const qs = p.toString();
  return getJson<RepoDashboard>(`/repo/dashboard${qs ? `?${qs}` : ""}`);
}

// The Triage "Proposals" queue = staged doc versions newer than the live doc.
// Backed by the single server-joined GET /proposals route (Phase 3, G9) — no more
// N+1 over /docs + /doc/:slug. Each proposal carries both bodies (so the detail
// pane diffs staged vs promoted without extra fetches) plus the Phase 2 reconciler
// metadata (change_kind / low_confidence / base_version) Phase 4 renders by shape.
export interface StagedProposal {
  slug: string;
  version: number;
  title: string;
  section: string;
  space: string;
  summary: string | null;
  author: string;
  confidence: string | null;
  status: string;
  change_kind: "new" | "edit" | "rewrite" | null;
  low_confidence: number;
  base_version: number | null;
  current_version: number;
  created_at: string;
  stagedBody: string;
  promotedBody: string;
  /** The page's parent in its space's tree (null = the top level). */
  parent_slug: string | null;
  /** The Markdown import this version came from (Review groups by it), the file's path in it, and the run's file
   *  name, starter and start; all null for a version an agent or a person wrote. */
  import_id: number | null;
  import_path: string | null;
  import_file_name: string | null;
  import_by: string | null;
  import_at: string | null;
  /** The titles of the page's ancestors in its space's tree, top first ([] = the top level) — Review's crumb.
   *  Optional: an older read has none. */
  path?: string[];
  /** Trov's open `review.risk` for it (src/ai/attach.ts); absent when there is none. */
  ai?: AiSuggestion[];
  /** "Flagged in Ask" on it: each reason and how often (never the thread). Absent when nobody flagged it. */
  askFlags?: AskFlag[];
}
/** Review's reads carry the org's "Flagged in Ask" counts beside the rows (`askFlags`, handoff #12 § 2.14): give each
 *  row its own (a proposal is `doc:<slug>`, a decision `decision:<id>`). A row with none is left as it was. */
export function attachAskFlags<T extends object>(rows: T[], flags: AskFlag[] | undefined, refOf: (r: T) => string): (T & { askFlags?: AskFlag[] })[] {
  if (!flags?.length) return rows;
  return rows.map((r) => {
    const mine = flags.filter((f) => f.ref === refOf(r));
    return mine.length ? { ...r, askFlags: mine } : r;
  });
}
export function listStagedProposals(order?: ReviewOrder): Promise<StagedProposal[]> {
  return getJson<{ proposals: StagedProposal[]; askFlags?: AskFlag[] }>(`/proposals${order === "risk" ? "?order=risk" : ""}`)
    .then((r) => attachAskFlags(r.proposals, r.askFlags, (p) => `doc:${p.slug}`));
}

// Org settings › Members · Unmatched logins: pending unknown-login tasks, each with a small LIVE
// activity sample. Mirrors src/tools/reads.ts IdentityTaskWithSample exactly
// (web/ can't import src/, so it's re-declared here atop @shared/rows's
// IdentityTaskRow shape). Envelope: { tasks, discarded }.
export interface IdentitySample {
  semantic_key: string;
  event_type: EventRow["event_type"];
  ref_number: number;
  title: string | null;    // null when the event's raw snapshot is malformed
  occurred_at: string | null;
}
export interface IdentityTask {
  login: string;
  first_seen: string;
  status: "pending" | "resolved" | "discarded";
  resolved_at: string | null;
  resolved_by: string | null;
  sample: IdentitySample[];
}
/** A discarded login Undo can still restore (src/tools/reads.ts DiscardedIdentity). */
export interface DiscardedIdentity {
  login: string;
  resolved_at: string | null;
  resolved_by: string | null;
}
export function listIdentityTasks(): Promise<{ tasks: IdentityTask[]; discarded: DiscardedIdentity[] }> {
  return getJson<{ tasks: IdentityTask[]; discarded?: DiscardedIdentity[] }>("/identity-tasks")
    .then((r) => ({ tasks: r.tasks, discarded: r.discarded ?? [] }));
}

// ── confirms (cookie-authed) ─────────────────────────────────────────────────
export function promoteDoc(slug: string, version: number): Promise<{ ok: true }> {
  return postJson<{ ok: true }>(`/doc/${encodeURIComponent(slug)}/promote`, { version });
}
export function ratifyAdr(id: number): Promise<{ ok: true }> {
  return postJson<{ ok: true }>(`/adr/${id}/ratify`);
}
/** Admin confirmation: flip a live sprint to 'done'. Never inferred anywhere. */
export function completeSprint(id: number): Promise<{ ok: true }> {
  return postJson<{ ok: true }>(`/sprints/${id}/complete`);
}

// ── triage write-back (Phase 3): reject / discard / assign-materialize ─────────
export function rejectDoc(slug: string, version: number): Promise<{ ok: true }> {
  return postJson<{ ok: true }>(`/doc/${encodeURIComponent(slug)}/reject`, { version });
}
export function rejectAdr(id: number): Promise<{ ok: true }> {
  return postJson<{ ok: true }>(`/adr/${id}/reject`);
}
export function discardTriage(id: number): Promise<{ ok: true }> {
  return postJson<{ ok: true }>(`/needs-triage/${id}/discard`);
}
/** Undo a discard (Unplaced's Undo toast): the item is back in the queue, unresolved. */
export function restoreTriage(id: number): Promise<{ ok: true; restored: boolean }> {
  return postJson<{ ok: true; restored: boolean }>(`/needs-triage/${id}/restore`);
}
/** `space`: a live space's slug (the Library's), or none (the gate's default space). */
export interface AssignTarget { type?: "doc" | "adr" | "feed"; section?: string; space?: string; tags?: string[]; }
export function assignTriage(id: number, target: AssignTarget): Promise<{ ok: true }> {
  return postJson<{ ok: true }>(`/needs-triage/${id}/assign`, target);
}

// Org settings › Members · Unmatched logins: map a login to a person — the `people` table's only
// runtime write. `person` is a free non-empty string; the picker posts a
// teammate's GitHub login as that value.
export function mapIdentity(login: string, person: string): Promise<{ ok: true; login: string; person: string; status: "resolved" }> {
  return postJson(`/identity-tasks/${encodeURIComponent(login)}/map`, { person });
}
/** Discard a login that will never be a person — soft and sticky (it is never re-raised). */
export function discardIdentity(login: string): Promise<{ ok: true; login: string; status: "discarded" }> {
  return postJson(`/identity-tasks/${encodeURIComponent(login)}/discard`);
}
/** Undo a discard: the login is back in the list and raises tasks as normal. */
export function restoreIdentity(login: string): Promise<{ ok: true; login: string; status: "pending" }> {
  return postJson(`/identity-tasks/${encodeURIComponent(login)}/restore`);
}

// ── email notifications (cookie-gated /api/notifications/*) ──────────────────
export function getNotificationPrefs(): Promise<PrefsView> {
  return getJson<PrefsView>("/api/notifications/prefs");
}
export interface PrefsWrite { email?: string; unsubscribed?: boolean; prefs?: Record<string, Cadence | null>; onlyWhenNeeded?: boolean; }
export function putNotificationPrefs(body: PrefsWrite): Promise<PrefsView> {
  return putJson<PrefsView>("/api/notifications/prefs", body);
}
export function getNotificationPolicy(): Promise<{ kinds: PolicyKindView[]; stopped: boolean }> {
  return getJson<{ kinds: PolicyKindView[]; stopped: boolean }>("/api/notifications/policy");
}
export function putNotificationPolicy(body: { kind: string; enabled?: boolean; default_cadence?: Cadence }): Promise<{ kinds: PolicyKindView[] }> {
  return putJson<{ kinds: PolicyKindView[] }>("/api/notifications/policy", body);
}
export function getNotificationSettings(): Promise<NotificationSettingsRow> {
  return getJson<NotificationSettingsRow>("/api/notifications/settings");
}
export function putNotificationSettings(body: Partial<Pick<NotificationSettingsRow, "send_hour" | "timezone" | "from_address">>): Promise<NotificationSettingsRow> {
  return putJson<NotificationSettingsRow>("/api/notifications/settings", body);
}
export interface TestSendResult { ok: boolean; status: string; key: string; mode: string; to: string; resend_id: string | null; error: string | null; }
export function testSendNotification(cadence: "daily" | "weekly", sample = false): Promise<TestSendResult> {
  return postJson<TestSendResult>("/api/notifications/test-send", { cadence, sample });
}
export function listNotificationOutbox(limit = 50): Promise<{ rows: NotificationOutboxRow[] }> {
  return getJson<{ rows: NotificationOutboxRow[] }>(`/api/notifications/outbox?limit=${limit}`);
}

// ── tickets (cookie-gated, NEVER MCP) ────────────────────────────────────────
// Every write answers with `{ ok, ticket: TicketDetail }` — the server re-reads
// the ticket so one round-trip repaints the screen. The queue list and the
// detail fetch return the bare payloads (`{ tickets }` / TicketDetail).
// The requester/actor is always the session principal; nothing here sends one.

export interface TicketFilters {
  seg?: TicketSeg;
  assignee?: TicketAssigneeFilter;
  /** "all" / absent = every category. */
  category?: TicketCategory | "all";
}
export function listTickets(f: TicketFilters = {}): Promise<TicketListItem[]> {
  const p = new URLSearchParams();
  if (f.seg) p.set("seg", f.seg);
  if (f.assignee) p.set("assignee", f.assignee);
  if (f.category && f.category !== "all") p.set("category", f.category);
  const qs = p.toString();
  return getJson<{ tickets: TicketListItem[] }>(`/tickets${qs ? `?${qs}` : ""}`).then((r) => r.tickets);
}
export function getTicket(id: number): Promise<TicketDetail> {
  return getJson<TicketDetail>(`/tickets/${id}`);
}
/** Review's other two kinds (src/tools/review-requests.ts): prompts staged for publishing and the artifacts this
 *  person may ratify. Rows only: their verdicts are given on their own pages. */
export function getReviewRequests(): Promise<ReviewRequests> {
  return getJson<ReviewRequests>("/proposals/requests");
}
/** The sidebar's counts in one read (src/tools/badges.ts) — the boot asks this, not the lists. */
export function getBadges(): Promise<SidebarBadges> {
  return getJson<SidebarBadges>("/badges");
}
/** The sidebar badge: unassigned + open tickets, org-wide. */
export function getTicketBadge(): Promise<number> {
  return getJson<{ count: number }>("/tickets/badge").then((r) => r.count);
}
type TicketWrite = Promise<TicketDetail>;
const ticketWrite = (path: string, body: unknown = {}): TicketWrite =>
  postJson<{ ok: true; ticket: TicketDetail }>(path, body).then((r) => r.ticket);

export function createTicket(body: TicketCreate): TicketWrite {
  return ticketWrite("/tickets", body);
}
export function transitionTicket(id: number, to: TicketDetail["status"]): TicketWrite {
  return ticketWrite(`/tickets/${id}/status`, { to });
}
/** A board drop: column (status) + the card it lands right after (null = the top). */
export function moveTicket(id: number, to: TicketDetail["status"], afterId: number | null): TicketWrite {
  return ticketWrite(`/tickets/${id}/move`, { to, after_id: afterId });
}
export function toggleTicketAssignee(id: number, login: string, on: boolean): TicketWrite {
  return ticketWrite(`/tickets/${id}/assignees`, { login, on });
}
/** Edit the title and/or body — a mirrored ticket's too (Trov's after import). */
export function editTicket(id: number, patch: { title?: string; body?: string }): TicketWrite {
  return ticketWrite(`/tickets/${id}/edit`, patch);
}
export function addTicketLink(id: number, raw: string): TicketWrite {
  return ticketWrite(`/tickets/${id}/links`, { raw });
}
export function removeTicketLink(id: number, linkId: number): TicketWrite {
  return ticketWrite(`/tickets/${id}/links/${linkId}/remove`);
}
/** Hard-delete a native ticket (a mirrored one is a 403). */
export function deleteTicket(id: number): Promise<{ ok: true; id: number; title: string; detached: number }> {
  return postJson<{ ok: true; id: number; title: string; detached: number }>(`/tickets/${id}/delete`);
}
export function setTicketSprint(id: number, sprintId: number | null): TicketWrite {
  return ticketWrite(`/tickets/${id}/sprint`, { sprint_id: sprintId });
}
/** Nest `childId` under `parentId` — one level only; the route 409s otherwise. */
export function setTicketParent(parentId: number, childId: number): TicketWrite {
  return ticketWrite(`/tickets/${parentId}/parent`, { child_id: childId });
}
export function addTicketComment(id: number, body: string): TicketWrite {
  return ticketWrite(`/tickets/${id}/comment`, { body });
}

// ── sprints (cookie-gated, NEVER MCP) ────────────────────────────────────────
export function listSprints(): Promise<SprintView[]> {
  return getJson<{ sprints: SprintView[] }>("/sprints").then((r) => r.sprints);
}
/** The sprint screen's payload — the bare detail (tickets + resources included). */
export function getSprint(id: number): Promise<SprintDetail> {
  return getJson<SprintDetail>(`/sprints/${id}`);
}
export function createSprint(body: SprintCreate): Promise<SprintView> {
  return postJson<{ ok: true; sprint: SprintView }>("/sprints", body).then((r) => r.sprint);
}
export function setSprintActive(id: number, active: boolean): Promise<SprintView> {
  return postJson<{ ok: true; sprint: SprintView }>(`/sprints/${id}/active`, { active }).then((r) => r.sprint);
}
export function addSprintResource(id: number, raw: string): Promise<SprintDetail> {
  return postJson<{ ok: true; sprint: SprintDetail }>(`/sprints/${id}/resources`, { raw }).then((r) => r.sprint);
}
/** Hard-delete a sprint; its tickets move to the backlog (`moved` of them). */
export function deleteSprint(id: number): Promise<{ ok: true; id: number; label: string; moved: number }> {
  return postJson<{ ok: true; id: number; label: string; moved: number }>(`/sprints/${id}/delete`);
}

// ── Artifacts (/api/artifacts — the spec's Track B routes) ────────────────────
// One sender for every artifact call: JSON bodies, or a FormData (multipart, for a
// binary kind's `file`), where the browser sets the content-type and boundary.
// A 404 is NotFound — the API answers a missing slug and one private to someone
// else identically, and the SPA shows both as the not-found page.
async function sendJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "content-type": "application/json" };
  }
  const res = await call(path, init);
  if (res.status === 404) throw new NotFound(path);
  if (!res.ok) {
    let msg = String(res.status);
    let plan: PlanRefusal | null = null;
    try { const j = (await res.json()) as { error?: string; message?: string }; msg = j.message || j.error || msg; plan = planOf(j); } catch { /* non-JSON */ }
    const err = new ApiError(res.status, msg);
    err.plan = plan; // the org's artifact storage is full: `msg` is already the plan's sentence
    throw err;
  }
  return res.json() as Promise<T>;
}
const artPath = (slug: string): string => `/api/artifacts/${encodeURIComponent(slug)}`;

export interface ArtifactListFilters { area?: string; kind?: string; author?: string; status?: string; sprint?: number; ticket?: number; q?: string }
export function listArtifacts(f: ArtifactListFilters = {}): Promise<ArtifactSummaryDTO[]> {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") p.set(k, String(v));
  const qs = p.toString();
  return sendJson<{ artifacts: ArtifactSummaryDTO[] }>("GET", `/api/artifacts${qs ? `?${qs}` : ""}`).then((r) => r.artifacts);
}
export function getArtifact(slug: string, v: number | null = null): Promise<ArtifactDetailDTO> {
  return sendJson<ArtifactDetailDTO>("GET", `${artPath(slug)}${v !== null ? `?v=${v}` : ""}`);
}
export interface ArtifactCreateFields { title: string; kind: ArtifactKind; area: string; repo: string; visibility: ArtifactVisibility; summary: string }
/** Text kinds post JSON with `content`; binary kinds post multipart: `file` + the same fields. */
export function createArtifact(fields: ArtifactCreateFields, body: { content: string } | { file: Blob; filename: string }): Promise<ArtifactDetailDTO> {
  if ("content" in body) return sendJson("POST", "/api/artifacts", { ...fields, content: body.content });
  const fd = new FormData();
  fd.set("file", body.file, body.filename);
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return sendJson("POST", "/api/artifacts", fd);
}
export function patchArtifact(slug: string, body: { title?: string; area?: string; repo?: string; visibility?: ArtifactVisibility; status?: "draft" | "published" }): Promise<unknown> {
  return sendJson("PATCH", artPath(slug), body);
}
/** A new version: full `content`, an `old_str`/`new_str` edit, or (binary) a file — multipart. */
export function addArtifactVersion(
  slug: string,
  body: { content: string; summary: string } | { old_str: string; new_str: string; summary: string } | { file: Blob; filename: string; summary: string },
): Promise<unknown> {
  if ("file" in body) {
    const fd = new FormData();
    fd.set("file", body.file, body.filename);
    fd.set("summary", body.summary);
    return sendJson("POST", `${artPath(slug)}/versions`, fd);
  }
  return sendJson("POST", `${artPath(slug)}/versions`, body);
}
export function addArtifactLink(slug: string, target_type: ArtifactLinkType, target_ref: string): Promise<unknown> {
  return sendJson("POST", `${artPath(slug)}/links`, { target_type, target_ref });
}
export function removeArtifactLink(slug: string, target_type: ArtifactLinkType, target_ref: string): Promise<unknown> {
  return sendJson("POST", `${artPath(slug)}/links/remove`, { target_type, target_ref });
}
export function getArtifactDiff(slug: string, a: number, b: number): Promise<ArtifactDiffDTO> {
  return sendJson("GET", `${artPath(slug)}/diff?a=${a}&b=${b}`);
}
/** Session-only, never an MCP tool (the human confirm gate). Only the latest published version. */
export function ratifyArtifact(slug: string, version: number): Promise<unknown> {
  return sendJson("POST", `${artPath(slug)}/ratify`, { version });
}
/** Soft-delete an artifact page (its author or an admin; 403 otherwise). Session-only, never an
 *  MCP tool. Returns what was deleted, for the "Deleted “<title>” · Undo" toast. */
export async function deleteArtifact(slug: string): Promise<{ slug: string; title: string; versions: number }> {
  const r = await sendJson<{ ok: true; slug: string; title: string; versions: number }>("POST", `${artPath(slug)}/delete`);
  return { slug: r.slug, title: r.title, versions: r.versions };
}
/** Undo a delete: the page is back everywhere, exactly as it was. */
export async function restoreArtifact(slug: string): Promise<ArtifactDetailDTO> {
  return (await sendJson<{ ok: true; artifact: ArtifactDetailDTO }>("POST", `${artPath(slug)}/restore`)).artifact;
}
/** Fetch a page once for the new-artifact form's URL tab (https only; nothing is stored). */
export function fetchArtifactUrl(url: string): Promise<ArtifactFetchDTO> {
  return sendJson("POST", "/api/artifacts/fetch", { url });
}

export function logout(): Promise<{ ok: true }> {
  return postJson<{ ok: true }>("/auth/logout");
}
export async function listOAuthGrants(): Promise<OAuthGrantSummary[]> {
  return (await getJson<{ grants: OAuthGrantSummary[] }>("/auth/oauth-grants")).grants;
}
export function revokeOAuthGrant(id: number): Promise<{ ok: true }> {
  return postJson<{ ok: true }>(`/auth/oauth-grants/${id}/revoke`);
}
// Settings › MCP access: what one of MY connections can reach. Each answers with my connections as they now stand.
const grantScope = async (id: number, what: "orgs" | "current" | "mode", body: unknown): Promise<OAuthGrantSummary[]> =>
  (await postJson<{ ok: true; grants: OAuthGrantSummary[] }>(`/auth/oauth-grants/${id}/${what}`, body)).grants;
/** Let a manual connection use an organization of mine, or stop it. */
export const setOAuthGrantOrg = (id: number, org: string, on: boolean) => grantScope(id, "orgs", { org, on });
/** Switch a manual connection's current organization (one it may already use). */
export const setOAuthGrantCurrent = (id: number, org: string) => grantScope(id, "current", { org });
/** Make a connection follow the repository, or manual starting in `org`. */
export const setOAuthGrantMode = (id: number, mode: "repo" | "manual", org?: string) => grantScope(id, "mode", { mode, org });

// Re-export the row types the UI renders, so screens import shapes from one place.
export type { FeedRow, DocRow, DocMetaRow, DocListRow, DocVersionRow, DocVersionMetaRow, AdrRow, NeedsTriageRow };
export type { SprintView, SprintDetail, SprintCreate };
export type { TicketListItem, TicketDetail, TicketSeg, TicketAssigneeFilter, TicketCategory, TicketCreate };
export type { DashboardData };
export type { PrefsView, PolicyKindView, Cadence, NotificationOutboxRow, NotificationSettingsRow };
export type { PersonColor };
export type { PersonSummary, PersonProfile };

// ── Resource holds (Relay › Holds; src/routes.ts) ──────────────────────────
/** The viewer's own machine resources, the organization's shared ones, and whether agents may take holds here. */
export async function getHolds(): Promise<HoldsBoard> {
  return getJson<HoldsBoard>("/api/holds");
}
/** Free one hold or wait by its id (your own; a shared one also as an admin). Answers the refreshed board. */
export async function releaseHoldApi(id: string): Promise<HoldsBoard> {
  return sendJson<HoldsBoard>("POST", `/api/holds/${encodeURIComponent(id)}/release`, {});
}
/** How many holds a resource takes at once (1 to 8). Answers the refreshed board. */
export async function setHoldCapacityApi(body: { scope: HoldScope; resource: string; capacity: number }): Promise<HoldsBoard> {
  return sendJson<HoldsBoard>("PUT", "/api/holds/capacity", body);
}
/** Admin: may an agent take a hold by itself in this organization. Answers the refreshed board. */
export async function setHoldAgentsApi(agents: boolean): Promise<HoldsBoard> {
  return sendJson<HoldsBoard>("PUT", "/api/holds/settings", { agents });
}

// ── Agent links (Relay › Links; src/routes.ts) ─────────────────────────────
/** One box of the caller's links: waiting (sent to me) · mine (my drafts and sent requests) · open · unbound · closed. */
export async function listLinks(box: LinkBox): Promise<LinkView[]> {
  return (await getJson<{ links: LinkView[] }>(`/api/links?box=${encodeURIComponent(box)}`)).links;
}
/** One link with its notes; a 404 (`not_found`) when it is not the caller's or does not exist. */
export async function getLink(id: number): Promise<LinkDetail> {
  return (await getJson<{ link: LinkDetail }>(`/api/links/${id}`)).link;
}
/** A person starts a link from Relay › Links (the "Start a link" card): `requested` at once, or `open` when it is
 *  with themself. A refusal (`not_member`, `not_found`, `limit`, `bad_request`) is an ApiError with the route's
 *  `message` as its `detail`. */
export async function startLink(target: LinkTargetBody, reason: string): Promise<LinkView> {
  return (await postJson<{ link: LinkView }>(`/api/links`, { target, reason })).link;
}
/** A person step: Send (requester, draft), Accept / Decline (recipient, requested), Cancel (requester). */
export async function linkStep(id: number, step: "send" | "accept" | "decline" | "cancel"): Promise<LinkView> {
  return (await postJson<{ link: LinkView }>(`/api/links/${id}/${step}`)).link;
}
/** Close an open link (either side). */
export async function closeLinkWeb(id: number, reason?: string): Promise<LinkView> {
  return (await postJson<{ link: LinkView }>(`/api/links/${id}/close`, reason ? { reason } : {})).link;
}
/** A person's note on their own side; answers the refreshed link. `side` only on a self-link (both sides are mine):
 *  which one the note is FROM (default the requester's). */
export async function addLinkNote(id: number, body: string, side?: "requester" | "recipient"): Promise<LinkDetail> {
  return (await postJson<{ link: LinkDetail }>(`/api/links/${id}/notes`, side ? { body, side } : { body })).link;
}

// ── Handoffs + Prompt Library ────────────────────────────────────────────────
export async function listHandoffs(box: HandoffBox = "mine"): Promise<HandoffView[]> {
  return (await getJson<{ handoffs: HandoffView[] }>(`/api/handoffs?box=${encodeURIComponent(box)}`)).handoffs;
}
export async function getHandoff(id: number): Promise<HandoffView> {
  return (await getJson<{ handoff: HandoffView }>(`/api/handoffs/${id}`)).handoff;
}
export async function createHandoff(body: HandoffCreate): Promise<HandoffView> {
  return (await postJson<{ ok: true; handoff: HandoffView }>("/api/handoffs", body)).handoff;
}
/** 409 `{ error: "handoff is <status>" }` when someone got there first. */
/** Claim, and the claim's "Read these first (not complete)" list (#167) — `null` when it couldn't be built. */
export async function claimHandoff(id: number, session: string): Promise<HandoffClaimResult> {
  const r = await postJson<HandoffClaimResult>(`/api/handoffs/${id}/claim`, { session });
  return { ...r, reading_list: Array.isArray(r.reading_list) ? r.reading_list : null };
}
export async function expireHandoff(id: number): Promise<HandoffView> {
  return (await postJson<{ ok: true; handoff: HandoffView }>(`/api/handoffs/${id}/expire`)).handoff;
}
export async function listPrompts(q: { q?: string; tags?: string[]; sort?: PromptSort } = {}): Promise<PromptSummary[]> {
  const p = new URLSearchParams();
  if (q.q) p.set("q", q.q);
  if (q.tags && q.tags.length) p.set("tags", q.tags.join(","));
  if (q.sort) p.set("sort", q.sort);
  const qs = p.toString();
  return (await getJson<{ prompts: PromptSummary[] }>(`/api/prompts${qs ? `?${qs}` : ""}`)).prompts;
}
export async function getPrompt(slug: string): Promise<PromptDetail> {
  return (await getJson<{ prompt: PromptDetail }>(`/api/prompts/${encodeURIComponent(slug)}`)).prompt;
}
export async function getPromptVersions(slug: string): Promise<PromptVersion[]> {
  return (await getJson<{ versions: PromptVersion[] }>(`/api/prompts/${encodeURIComponent(slug)}/versions`)).versions;
}
export async function savePrompt(body: PromptSave): Promise<PromptDetail> {
  return (await postJson<{ ok: true; prompt: PromptDetail }>("/api/prompts", body)).prompt;
}
export async function setPromptTags(slug: string, tags: string[]): Promise<PromptDetail> {
  return (await postJson<{ ok: true; prompt: PromptDetail }>(`/api/prompts/${encodeURIComponent(slug)}/tags`, { tags })).prompt;
}
/** 409 `{ error: "not staged" }` when that version is not staged. */
export async function publishPrompt(slug: string, version: number): Promise<PromptDetail> {
  return (await postJson<{ ok: true; prompt: PromptDetail }>(`/api/prompts/${encodeURIComponent(slug)}/publish`, { version })).prompt;
}
/** Soft-delete a prompt (its author or an admin; 403 otherwise). Returns what was deleted,
 *  for the "Deleted “<title>” · Undo" toast. */
export async function deletePrompt(slug: string): Promise<{ slug: string; title: string }> {
  const r = await postJson<{ ok: true; slug: string; title: string }>(`/api/prompts/${encodeURIComponent(slug)}/delete`);
  return { slug: r.slug, title: r.title };
}
/** Undo a delete: the prompt is back everywhere, exactly as it was. */
export async function restorePrompt(slug: string): Promise<PromptDetail> {
  return (await postJson<{ ok: true; prompt: PromptDetail }>(`/api/prompts/${encodeURIComponent(slug)}/restore`)).prompt;
}
/** Count one USE of a prompt (the Copy button). 404 on an unknown slug. Fire-and-forget:
 *  callers should not let a failure here block the copy. */
export async function usePrompt(slug: string): Promise<{ use_count: number; last_used_at: string | null }> {
  const r = await postJson<{ ok: true; use_count: number; last_used_at: string | null }>(`/api/prompts/${encodeURIComponent(slug)}/used`);
  return { use_count: r.use_count, last_used_at: r.last_used_at };
}
/** Stage a version-1 doc proposal through the gate (lands in Review). */
/** Stage a person's new page (the gate). `parent_ignored`: the parent asked for could not take it — staged at the top level. */
export async function proposeDoc(body: DocProposeBody): Promise<{ proposal: StagedProposal | null; slug: string; parent_ignored?: { parent_slug: string; reason: string } }> {
  const r = await postJson<{ ok: true; proposal: StagedProposal | null; slug: string; parent_ignored?: { parent_slug: string; reason: string } }>("/api/docs/propose", body);
  return { proposal: r.proposal, slug: r.slug, ...(r.parent_ignored ? { parent_ignored: r.parent_ignored } : {}) };
}
export type { HandoffView, HandoffBox, HandoffCreate, PromptSummary, PromptDetail, PromptVersion, PromptSort, PromptSave, DocProposeBody };

// ── orgs + the superadmin surface (/api/orgs, /api/platform/*) ───────────────
// Every /api/platform route answers 404 to a non-superadmin. A failed write throws an
// `ApiError` whose message is the server's error CODE (`slug_taken`, `last_superadmin`, …).
import type {
  PlatformOrgRow, PlatformOrgDetail, AdminTarget, AdminAssignment,
  PlatformAdmin, PlatformAuditRow, PlatformUsageResponse, OrgArchiveResponse, OrgExportCheck,
} from "@shared/orgs";
export function listPlatformOrgs(): Promise<PlatformOrgRow[]> {
  return getJson<{ orgs: PlatformOrgRow[] }>("/api/platform/orgs").then((r) => r.orgs);
}
export function getPlatformOrg(slug: string): Promise<PlatformOrgDetail> {
  return getJson<PlatformOrgDetail>(`/api/platform/orgs/${encodeURIComponent(slug)}`);
}
export function createPlatformOrg(body: { slug: string; name: string; admin: AdminTarget; plan?: PlanId; overrides?: PlanOverrides }): Promise<{ org: PlatformOrgRow; admin: AdminAssignment }> {
  return postJson<{ ok: true; org: PlatformOrgRow; admin: AdminAssignment }>("/api/platform/orgs", body);
}
export function assignPlatformOrgAdmin(slug: string, target: AdminTarget): Promise<AdminAssignment> {
  return postJson<{ ok: true; admin: AdminAssignment }>(`/api/platform/orgs/${encodeURIComponent(slug)}/admin`, target).then((r) => r.admin);
}
export function setPlatformOrgSuspended(slug: string, suspended: boolean): Promise<PlatformOrgRow> {
  return postJson<{ ok: true; org: PlatformOrgRow }>(`/api/platform/orgs/${encodeURIComponent(slug)}/${suspended ? "suspend" : "unsuspend"}`).then((r) => r.org);
}
// Plans and grants (shared/plans.ts; src/plans/routes.ts).
/** Change an org's plan and its limit overrides. Nothing in the org is removed by it. */
/** With `gift`: the plan is free until then, and the org moves to Free by itself (0048_plan_gifts). Refusals:
 *  `invalid_gift`, `billed` (409: the org pays through a live subscription). */
export function setPlatformOrgPlan(slug: string, body: { plan: PlanId; overrides?: PlanOverrides; gift?: GiftLength }): Promise<PlatformOrgRow> {
  return putJson<{ ok: true; org: PlatformOrgRow }>(`/api/platform/orgs/${encodeURIComponent(slug)}/plan`, body).then((r) => r.org);
}
/** A paid org whose plan was set by hand goes back to the plan its subscription pays for. 409 `not_billed` for a granted org. */
export function followPlatformOrgSubscription(slug: string): Promise<PlatformOrgRow> {
  return putJson<{ ok: true; org: PlatformOrgRow }>(`/api/platform/orgs/${encodeURIComponent(slug)}/plan`, { follow_subscription: true }).then((r) => r.org);
}
/** Move a gift's end: `{ days }` are added to its current end, `{ until }` sets it. 409 `not_gifted`. */
export function extendPlatformOrgGift(slug: string, length: GiftLength): Promise<PlatformOrgRow> {
  return postJson<{ ok: true; org: PlatformOrgRow }>(`/api/platform/orgs/${encodeURIComponent(slug)}/gift/extend`, length).then((r) => r.org);
}
/** End a gift now: the org moves to Free. 409 `not_gifted`. */
export function endPlatformOrgGift(slug: string): Promise<PlatformOrgRow> {
  return postJson<{ ok: true; org: PlatformOrgRow }>(`/api/platform/orgs/${encodeURIComponent(slug)}/gift/end`).then((r) => r.org);
}
export function listPlatformGrants(): Promise<PlatformGrant[]> {
  return getJson<{ grants: PlatformGrant[] }>("/api/platform/grants").then((r) => r.grants);
}
/** Grant a person an organization of their own. Refusals: `invalid_grant`, `no_such_person`. */
export function createPlatformGrant(body: { to: GrantTarget; plan: PlanId; overrides?: PlanOverrides; note?: string; expires_in_days?: number | null; gift_days?: number | null }): Promise<PlatformGrant> {
  return postJson<{ ok: true; grant: PlatformGrant }>("/api/platform/grants", body).then((r) => r.grant);
}
/** Revoke an UNUSED grant. 409 `grant_used` once it has become an org; 404 otherwise. */
export function revokePlatformGrant(id: number): Promise<PlatformGrant> {
  return postJson<{ ok: true; grant: PlatformGrant }>(`/api/platform/grants/${id}/revoke`).then((r) => r.grant);
}
export function listPlatformAdmins(): Promise<PlatformAdmin[]> {
  return getJson<{ admins: PlatformAdmin[] }>("/api/platform/admins").then((r) => r.admins);
}
export function grantPlatformAdmin(handle: string): Promise<PlatformAdmin[]> {
  return postJson<{ ok: true; admins: PlatformAdmin[] }>("/api/platform/admins", { handle }).then((r) => r.admins);
}
/** 409 `last_superadmin` when it would leave the platform with none. */
export async function revokePlatformAdmin(handle: string): Promise<PlatformAdmin[]> {
  const res = await call(`/api/platform/admins/${encodeURIComponent(handle)}`, { method: "DELETE" });
  if (!res.ok) throw await refusal(res);
  return ((await res.json()) as { admins: PlatformAdmin[] }).admins;
}
export function listPlatformAudit(org = "", limit = 100): Promise<PlatformAuditRow[]> {
  return getJson<{ audit: PlatformAuditRow[] }>(`/api/platform/audit?limit=${limit}${org ? `&org=${encodeURIComponent(org)}` : ""}`).then((r) => r.audit);
}
export function getPlatformUsage(days: number): Promise<PlatformUsageResponse> {
  return getJson<PlatformUsageResponse>(`/api/platform/usage?days=${days}`);
}

/** Platform › Sandboxes: what sandboxes cost over `days` (shared/sandbox-costs-core.ts; 0091_sandbox_costs). */
export function getPlatformSandboxCosts(days: number): Promise<PlatformSandboxCosts> {
  return getJson<PlatformSandboxCosts>(`/api/platform${SANDBOX_COSTS_ROUTE}?days=${days}`);
}
/** Platform › Usage › Self-hosted copies (trov.dev only; 404 on a self-hosted instance). */
export function getPlatformInstances(): Promise<PlatformInstancesResponse> {
  return getJson<PlatformInstancesResponse>(`/api/platform${PLATFORM_INSTANCES_ROUTE}`);
}
/** Platform › Email: may digests be sent at all. */
export function getPlatformEmail(): Promise<{ digests: boolean }> { return getJson<{ digests: boolean }>("/api/platform/email"); }
export function putPlatformEmail(digests: boolean): Promise<{ digests: boolean }> { return putJson<{ digests: boolean }>("/api/platform/email", { digests }); }
/** Platform › Instance: a self-hosted instance's setup (404 anywhere else). */
export function getPlatformInstance(): Promise<InstanceStatus> {
  return getJson<InstanceStatus>(`/api/platform${INSTANCE_STATUS_ROUTE}`);
}
/** Platform › Instance › Keys (self-hosted only): where each optional key comes from. Never a value. */
export function getPlatformInstanceKeys(): Promise<InstanceKeysDTO> {
  return getJson<InstanceKeysDTO>(`/api/platform${INSTANCE_KEYS_ROUTE}`);
}
/** Save some of a group's keys (write-only: the answer is the list again). A refusal is an `OrgApiError` whose `field`
 *  names the key and whose `detail` is the rule, never the value. */
export function savePlatformInstanceKeys(group: InstanceKeyGroup, values: Record<string, string>): Promise<{ ok: true; keys: InstanceKeysDTO }> {
  return orgSend("PUT", `/api/platform${INSTANCE_KEYS_ROUTE}/${encodeURIComponent(group)}`, { values });
}
/** Re-encrypt every saved key still sealed under TROV_KEK_PREVIOUS with the current TROV_KEK. */
export function rewrapPlatformInstanceKeys(): Promise<{ ok: true; rewrapped: string[]; unreadable: string[]; keys: InstanceKeysDTO }> {
  return orgSend("POST", `/api/platform${INSTANCE_KEYS_REWRAP_ROUTE}`, {});
}
/** Clear a group's saved keys (the Worker's own stay). */
export function clearPlatformInstanceKeys(group: InstanceKeyGroup): Promise<{ ok: true; keys: InstanceKeysDTO }> {
  return orgSend("DELETE", `/api/platform${INSTANCE_KEYS_ROUTE}/${encodeURIComponent(group)}`);
}

// ── deletion (shared/deletion-core.ts; src/deletion/; docs/architecture/organizations.md › What deletion
// removes and what it keeps). Every one is a cookie route; a refusal is an `OrgApiError` whose `detail` is the
// server's sentence (`blocked`, `billing_failed`, `billing_unavailable`, `confirm_mismatch`).
import type { AccountDeletionPreview, OrgDeletionPreview } from "@shared/deletion-core";
/** What deleting MY account would do, and what stands in the way. */
export function getAccountDeletion(): Promise<AccountDeletionPreview> { return orgSend("GET", "/auth/me/deletion"); }
/** Delete MY account (`confirm` = my handle, typed). The session cookie is cleared by the answer. */
export function deleteMyAccount(confirm: string): Promise<{ ok: true }> { return orgSend("POST", "/auth/me/delete", { confirm }); }
/** What deleting this organization would do (its owner). */
export function getOrgDeletion(slug: string): Promise<OrgDeletionPreview> { return orgSend("GET", orgPath(slug, "/deletion")); }
/** Delete this organization (its owner; `confirm` = its slug, typed). */
export function deleteOrg(slug: string, confirm: string): Promise<{ ok: true; slug: string }> { return orgSend("POST", orgPath(slug, "/delete"), { confirm }); }
/** Archive this organization (its owner): read-only, out of the switcher, no agents — and reversible. A live
 *  subscription refuses it (409 `blocked`, the server's own sentence). Restore puts it all back. */
export function archiveOrg(slug: string): Promise<OrgArchiveResponse> { return orgSend("POST", orgPath(slug, "/archive")); }
/** May this owner's export start now? A refusal is an `OrgApiError` (403, or 429 with its `retry_after`). */
export function checkOrgExport(slug: string): Promise<OrgExportCheck> { return orgSend("GET", orgPath(slug, "/export/check")); }
/** Where the zip is: a page address for the browser's own download, never fetched into memory. */
export const orgExportUrl = (slug: string): string => orgPath(slug, "/export");
export function restoreOrg(slug: string): Promise<OrgArchiveResponse> { return orgSend("POST", orgPath(slug, "/restore")); }
/** Platform (a superadmin): the same, for any organization, and for a person's account by handle. */
export function getPlatformOrgDeletion(slug: string): Promise<OrgDeletionPreview> { return orgSend("GET", `/api/platform/orgs/${encodeURIComponent(slug)}/deletion`); }
export function deletePlatformOrg(slug: string, confirm: string): Promise<{ ok: true; slug: string }> { return orgSend("POST", `/api/platform/orgs/${encodeURIComponent(slug)}/delete`, { confirm }); }
export function getPlatformPersonDeletion(handle: string): Promise<AccountDeletionPreview> { return orgSend("GET", `/api/platform/persons/${encodeURIComponent(handle)}/deletion`); }
export function deletePlatformPerson(handle: string, confirm: string): Promise<{ ok: true; orgs_deleted: string[] }> { return orgSend("POST", `/api/platform/persons/${encodeURIComponent(handle)}/delete`, { confirm }); }

// ── support reports (0049_support_reports; docs/architecture/support.md) ─────
// Sending one is a PERSON's (`/api/support`, never an org's route — it works with no org at all);
// reading them is the superadmin's (`/api/platform/support…`, 404 for anyone else).
import type { SupportPublicBody, SupportPublicResponse, SupportSubmitBody, SupportSubmitResponse, SupportReport, SupportListResponse, SupportStatusFilter, SupportKindFilter } from "@shared/support-core";

/** A 429 carries `retry_after` (`rateLimitText`); any other refusal keeps the person's text in the dialog. */
export function submitSupport(body: SupportSubmitBody): Promise<SupportSubmitResponse> {
  return postJson<SupportSubmitResponse>("/api/support", body);
}
/** The site's Contact form, signed out (`POST /api/support/public`). A refusal carries its code as the
 *  error's message: `rate_limited` (this address's day is spent), `support_closed` (the day's cap on
 *  signed-out reports: write to the contact address instead), `too_fast`. Never a 401. */
export function submitSupportPublic(body: SupportPublicBody): Promise<SupportPublicResponse> {
  return postJson<SupportPublicResponse>("/api/support/public", body);
}
export function listPlatformSupport(q: { status?: SupportStatusFilter; kind?: SupportKindFilter; before?: number | null } = {}): Promise<SupportListResponse> {
  const p = new URLSearchParams();
  if (q.status) p.set("status", q.status);
  if (q.kind) p.set("kind", q.kind);
  if (q.before) p.set("before", String(q.before));
  const qs = p.toString();
  return getJson<SupportListResponse>(`/api/platform/support${qs ? `?${qs}` : ""}`);
}
export function getPlatformSupportReport(id: number): Promise<SupportReport> {
  return getJson<{ report: SupportReport }>(`/api/platform/support/${id}`).then((r) => r.report);
}
export function setPlatformSupportStatus(id: number, status: "open" | "resolved"): Promise<SupportReport> {
  return postJson<{ ok: true; report: SupportReport }>(`/api/platform/support/${id}/${status === "resolved" ? "resolve" : "reopen"}`).then((r) => r.report);
}

// ── the organization's tag list (0056_org_tags; src/tags/routes.ts) ──────────
// Paths are tenant suffixes (`/api/tags…`): `call` prefixes them with the org on screen.
const tagPath = (name: string, rest = ""): string => `/api/tags/${encodeURIComponent(name)}${rest}`;
/** The list, its counts and the plan's cap; an admin also gets what agents suggested. */
export function listOrgTags(): Promise<TagT.TagListDTO> { return orgSend("GET", "/api/tags"); }
/** One tag and everything that carries it. A 404 = no such tag. */
export function getTagPage(name: string): Promise<TagT.TagPageDTO> { return orgSend("GET", tagPath(name)); }
/** Settle one of Sift's suggestions for `name` (any member): add the tag to the item, or dismiss it. */
export function settleTagReview(name: string, item: { type: TagT.TagItemType; id: string }, add: boolean): Promise<{ ok: true; tagged: boolean }> {
  return orgSend("POST", tagPath(name, add ? "/review/add" : "/review/dismiss"), item);
}
export function addOrgTag(body: { name: string; description?: string; color?: TagT.TagColor; scan?: boolean }): Promise<{ ok: true; name: string; fit?: string }> { return orgSend("POST", "/api/tags", body); }
export function editOrgTag(name: string, body: { name?: string; description?: string; color?: TagT.TagColor }): Promise<{ ok: true; name: string }> { return orgSend("PUT", tagPath(name), body); }
export function mergeOrgTag(name: string, into: string): Promise<{ ok: true; name: string; moved: number }> { return orgSend("POST", tagPath(name, "/merge"), { into }); }
export function retireOrgTag(name: string): Promise<{ ok: true; name: string }> { return orgSend("POST", tagPath(name, "/retire")); }
export function restoreOrgTag(name: string): Promise<{ ok: true; name: string }> { return orgSend("POST", tagPath(name, "/restore")); }
export function resolveTagSuggestion(name: string, body: { resolution: TagT.SuggestionResolution; into?: string }): Promise<{ ok: true; name: string; applied_to: number; tag: string | null }> {
  return orgSend("POST", `/api/tags/suggestions/${encodeURIComponent(name)}/resolve`, body);
}
/** Look for existing items that fit a tag (admin; a model run in the background). `status` says whether it started. */
export function findTagItems(name: string): Promise<{ ok: true; status: "started" | "off" | "org_off" | "no_key" | "busy" | "capped" | "not_found" }> { return orgSend("POST", tagPath(name, "/find-items")); }
/** The latest run for a tag, live (admin): what the Tags tab polls while it goes. */
export function getTagRun(name: string): Promise<TagT.TagRunDTO | null> { return orgSend<{ run: TagT.TagRunDTO | null }>("GET", tagPath(name, "/run")).then((r) => r.run); }
/** Undo a tag's latest run (admin): take the tag off exactly the items that run tagged. */
export function undoTagRun(name: string): Promise<{ ok: true; removed: number }> { return orgSend("POST", tagPath(name, "/undo-run"), {}); }
/** The org's switch for model suggestions (admin). */
export function setTagSuggestions(enabled: boolean): Promise<{ ok: true; enabled: boolean }> { return orgSend("PUT", "/api/tag-settings", { enabled }); }
/** Replace the tags of one feed entry, doc or decision (any member). */
export function setItemTags(type: TagT.TagItemType, id: string, tags: string[]): Promise<{ ok: true; tags: string[] }> { return orgSend("POST", "/api/item-tags", { type, id, tags }); }

// ── the Docs Library's spaces (`/spaces…`, docs/architecture/docs-library.md) ──
// Cookie-only. A refusal is `{ error, message, field? }` — an `OrgApiError` (code, sentence, field).
import type * as DocsT from "@shared/docs-core";
const spacePath = (slug: string, rest = ""): string => `/spaces/${encodeURIComponent(slug)}${rest}`;
/** Library home and the sidebar's Library group: the live spaces in order, an admin's archived ones, the pages changed last. */
export function getLibrary(): Promise<DocsT.LibraryDTO> { return getJson<DocsT.LibraryDTO>("/spaces"); }
/** One space's home: the space and every page in it (staged-only ones too). Unknown → `NotFound`. */
export function getSpaceHome(slug: string): Promise<DocsT.SpaceHomeDTO> {
  return getJson<DocsT.SpaceHomeDTO>(spacePath(slug)).catch((e) => {
    if (e instanceof ApiError && e.status === 404) throw new NotFound(slug);
    throw e;
  });
}
/** Create a space (an admin): the slug is derived from the name on the server, and the creator is its only owner. */
export function createSpace(body: { name: string; icon: DocsT.SpaceIcon; color: DocsT.SpaceColor; description?: string }): Promise<{ ok: true; space: DocsT.SpaceDTO }> {
  return orgSend("POST", "/spaces", body);
}
/** Change a space: its name, icon and colour (an admin), its description (an admin or an owner). */
export function editSpace(slug: string, body: { name?: string; icon?: DocsT.SpaceIcon; color?: DocsT.SpaceColor; description?: string }): Promise<{ ok: true; space: DocsT.SpaceDTO }> {
  return orgSend("PUT", spacePath(slug), body);
}
/** Replace a space's owners (an admin or an owner): handles of the org's members. */
export function setSpaceOwners(slug: string, owners: string[]): Promise<{ ok: true; space: DocsT.SpaceDTO }> {
  return orgSend("PUT", spacePath(slug, "/owners"), { owners });
}
/** Save the signed-in person's OWN Library view (any member): their sidebar's spaces (at most five; null = the
 *  default), the cards pinned to the top of Library home and the ones hidden there. A list left out keeps what was saved. */
export function saveLibraryPrefs(prefs: Partial<DocsT.LibraryPrefsDTO>): Promise<{ ok: true; prefs: DocsT.LibraryPrefsDTO }> {
  return orgSend("PUT", "/spaces/prefs/me", prefs);
}
/** Archive a space (an admin): soft — it leaves the sidebar and the Library, and its slug stays reserved. */
export function archiveSpace(slug: string): Promise<{ ok: true; space: DocsT.SpaceDTO }> { return orgSend("POST", spacePath(slug, "/archive")); }
/** Restore an archived space (an admin). 409 `name_taken` when a live space has its name now. */
export function restoreSpace(slug: string): Promise<{ ok: true; space: DocsT.SpaceDTO }> { return orgSend("POST", spacePath(slug, "/restore")); }

// ── Markdown imports (`/imports…`, docs/architecture/docs-library.md › Import) ──
// Cookie-only, any member. The browser unzips and sends the files in batches; the Worker re-validates each one
// against the run's manifest and re-runs the planner. A refusal is `{ error, message }` — an `OrgApiError`.
import type * as ImpT from "@shared/docs-import-core";
const importPath = (id: number, rest = ""): string => `/imports/${id}${rest}`;
/** Imports history, newest first, and how many are in progress. */
export function listImports(): Promise<ImpT.ImportsDTO> { return getJson<ImpT.ImportsDTO>("/imports"); }
/** One run. Unknown → `NotFound`. */
export function getImport(id: number): Promise<{ run: ImpT.ImportRunView }> {
  return getJson<{ run: ImpT.ImportRunView }>(importPath(id)).catch((e) => {
    if (e instanceof ApiError && e.status === 404) throw new NotFound(String(id));
    throw e;
  });
}
/** Start a run (takes the org's one import lock): the manifest and the conflict choices; answers the run and the
 *  server's plan. 409 `import_running` while another import is in progress. */
export function startImport(body: ImpT.ImportStartBody): Promise<ImpT.ImportStartAnswer> { return orgSend("POST", "/imports", body); }
/** Upload one of the run's images (multipart: `path`, `file`); the sha256 is computed by the server. */
export async function uploadImportImage(id: number, path: string, file: Blob): Promise<ImpT.ImportImageAnswer> {
  const fd = new FormData();
  fd.set("path", path);
  fd.set("file", file, path.slice(path.lastIndexOf("/") + 1) || "image");
  const res = await call(importPath(id, "/images"), { method: "POST", body: fd });
  if (!res.ok) throw await orgRefusal(res);
  return res.json() as Promise<ImpT.ImportImageAnswer>;
}
/** Send up to `IMPORT_PAGES_PER_BATCH` pages (path + text). A retried batch replays: nothing is staged twice. */
export function sendImportPages(id: number, pages: ImpT.ImportPagesBody["pages"]): Promise<ImpT.ImportPagesAnswer> {
  return orgSend("POST", importPath(id, "/pages"), { pages });
}
/** End the run: done / partial / failed by what reached Review — or, with `cancel`, stop it (pages already sent stay in Review). */
export function finishImport(id: number, body: ImpT.ImportFinishBody = {}): Promise<ImpT.ImportFinishAnswer> {
  return orgSend("POST", importPath(id, "/finish"), body);
}
/** Review › an import's group: approve its waiting pages (at most `IMPORT_APPROVE_PER_CALL` a call — repeat while
 *  `remaining`, sending the answer's `next` back as `after` so a page that fails is stepped over). */
export function approveImport(id: number, after?: number | null): Promise<ImpT.ImportReviewAnswer> { return orgSend("POST", importPath(id, "/approve-all"), after ? { after } : {}); }
/** Review › an import's group: reject its waiting pages (soft; at most `IMPORT_REJECT_PER_CALL` a call — repeat while `remaining`). */
export function rejectImport(id: number): Promise<ImpT.ImportReviewAnswer> { return orgSend("POST", importPath(id, "/reject-all"), {}); }
