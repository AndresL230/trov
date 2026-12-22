// One type per D1 table — the exact row shape returned by db helpers.

// Tickets (0024) are defined ONCE, as Zod schemas in shared/tickets.ts (the
// contract the SPA and the Worker share), and re-exported here so `@shared/rows`
// stays the single index of D1 row shapes. Type-only: no runtime import.
export type {
  TicketRow, TicketAssigneeRow, TicketLinkRow, TicketCommentRow, TicketEventRow,
  TicketCategory, TicketPriority, TicketStatus, TicketLinkKind,
} from "./tickets";
import type { AiFeedMeta, AiSuggestion, FeedImportance } from "./ai-core";
import type { AskFlag } from "./ai-ask-core";
import type { OutlineItem } from "./doc-outline";

// Sprints (the table 0025_sprints.sql renamed in place) are defined ONCE, as Zod
// schemas in shared/sprints.ts, and re-exported here for the same reason.
export type {
  SprintRow, SprintResourceRow,
  SprintStatus, SprintUrgency, SprintDomain, SprintResourceKind,
} from "./sprints";

// Artifacts (0030) are defined in shared/artifacts-rows.ts (the vocab unions come
// from the zod-free core) and re-exported here. Type-only.
export type { ArtifactPageRow, ArtifactVersionRow, ArtifactLinkRow, ArtifactUploadTokenRow } from "./artifacts-rows";

export interface SectionRow { name: string; description: string | null; }
export interface TagRow { tag: string; description: string | null; }

export interface DocRow {
  slug: string;
  section: string;
  title: string;
  body: string;
  current_version: number;
  updated_at: string | null;
  updated_by: string | null;
  space: string;   // a doc_spaces slug of the org (0081_docs_library) — the Library space the page lives in (grouping, not access)
  /** A person handle: who proposed the doc's FIRST version (0035). Set at creation, never
   *  overwritten by later edits/promotions; renamed with the person. NULL only for a doc
   *  row with no version and no updated_by at backfill time. */
  owner: string | null;
  /** The page it sits under in its space's tree (0081_docs_library); NULL = top level. Every row read has it;
   *  optional so a fixture written before the tree need not name it. */
  parent_slug?: string | null;
  /** Its place among its siblings; NULL sorts last. */
  tree_rank?: number | null;
  /** Archive page (0083_doc_archive): when a person archived it and who (NULL = in the Library). Optional so a
   *  fixture written before it need not name them. */
  archived_at?: string | null;
  archived_by?: string | null;
}

/** A doc without its body — `GET /docs?fields=meta` (My Work's "Docs you own" cell). */
export type DocMetaRow = Pick<DocRow, "slug" | "section" | "title" | "current_version" | "updated_at" | "updated_by" | "space" | "owner">;

/** One doc in the Docs tree — `GET /docs`: its metadata and its H2/H3 outline (built on the server
 *  from the body, shared/doc-outline.ts), never the body itself. */
export type DocListRow = DocMetaRow & { outline: OutlineItem[] };

export interface DocVersionRow {
  id: number;
  slug: string;
  version: number;
  body: string;
  summary: string | null;
  // The column has no CHECK: the values and their moves are src/tools/writes.ts `DOC_VERSION_STATUSES`, the one writer.
  // 'rejected' is a person's reject; 'superseded' is set by a promote on the page's OLDER staged versions (0088).
  status: "staged" | "promoted" | "rejected" | "superseded";
  confidence: string | null;
  created_at: string;
  created_by: string;
  content_hash: string | null;   // SHA-256 of body — the dedupe key (0009)
  base_version: number | null;   // the version this edit was based on (0009)
  change_kind: "new" | "edit" | "rewrite" | null; // server-classified delta size (0009)
  low_confidence: number;        // 1 = staged-and-flagged (low-conf on an existing slug) (0009)
  /** The parent page the proposal asked for (0081_docs_library), applied on promote if still valid. Optional so a
   *  fixture written before the tree need not name it. */
  parent_slug?: string | null;
  /** The Markdown import run that staged it (doc_imports.id) and the file's path in it — server-set only. */
  import_id?: number | null;
  import_path?: string | null;
}

/** A doc version without its body — `GET /doc/:slug`'s `versions` (the reader's Version history).
 *  One version's body is `GET /doc/:slug/versions/:version`. */
export type DocVersionMetaRow = Omit<DocVersionRow, "body">;

export interface FeedRow {
  id: number;
  author: string;
  summary: string;
  brief: string | null;
  body: string | null;
  artifacts: string | null;
  created_at: string;
  /** The entry's tags, by name (`entry_tags`, 0056_org_tags) — set by `get_feed`; not a column. */
  tags?: string[];
  /** Set only on an entry written by Trov (shared/ai-core.ts); absent on every agent entry. */
  ai?: AiFeedMeta;
  /** How much it matters, as Sift rated it (0060, `feed.importance`): a computed fact. ABSENT when unknown (the
   *  column is NULL) — `get_feed` drops a NULL, so a read without a rating is exactly what it was before. */
  importance?: FeedImportance;
}

export interface AdrRow {
  id: number;
  title: string;
  context: string | null;
  decision: string | null;
  rationale: string | null;
  // No CHECK on the column: the values and their moves are src/tools/writes.ts `ADR_STATUSES` — only a draft is
  // ratified or rejected, by a person.
  status: "draft" | "ratified" | "rejected";
  confidence: string | null;
  created_at: string;
  created_by: string;
  content_hash: string | null;   // SHA-256 of title+context+decision+rationale — dedupe key (0009)
  /** Review's read only (`GET /adrs`, src/ai/attach.ts): Trov's open `review.risk` for a drafted decision. Absent when
   *  there is none, or the org's AI is off. */
  ai?: AiSuggestion[];
  /** Review's read only: "Flagged in Ask" on it (the reason and how often, never the thread). Absent with none. */
  askFlags?: AskFlag[];
}

export interface EntryTagRow {
  tag: string;
  entry_type: "doc" | "feed" | "adr";
  entry_id: string;
}

export interface NeedsTriageRow {
  id: number;
  raw: string;
  reason: string;
  source_author: string | null;
  resolved: number;
  created_at: string;
  // Phase 3 (0010) resolution audit. NULL until resolved; `resolved` flips to 1
  // when set. Soft only — a resolved item leaves the queue, it is never deleted.
  resolved_at: string | null;
  resolved_by: string | null;
  resolution: "assigned" | "discarded" | null;
  assigned_ref: string | null;   // what an 'assigned' item materialized into (e.g. "doc:slug@2")
  /** Unplaced's read only (`GET /needs-triage`, src/ai/attach.ts): Trov's open `unplaced.destination`. Absent when
   *  there is none, or the org's AI is off. */
  ai?: AiSuggestion[];
}

export const PERSON_COLORS = ["moss", "fern", "sky", "slate", "plum", "rose", "rust", "ochre", "clay", "stone"] as const;
export type PersonColor = (typeof PERSON_COLORS)[number];

// The root identity (0023). handle is chosen once at onboarding (migrated
// GitHub users keep their login). email is the notification address (0021 rule:
// never overwrites a user/admin-set value).
export interface PersonRow {
  handle: string;
  name: string | null;
  color: PersonColor;
  avatar_url: string | null;
  email: string | null;
  /** Who set `email` (0093_email_provenance): null = the person's own (typed in Settings, or given by a sign-in
   *  provider); an org id = that org's admin typed it, and only THAT org's mail goes to it; "" = an admin of an org
   *  that can no longer be named. Read through `ORG_ADDRESS` (src/notifications/run.ts), never `email` alone. */
  email_set_by_org: string | null;
  email_unsubscribed: number;
  /** 1 = still to be told, once, that digests are off by default (0099_digests_opt_in). */
  digests_notice: number;
  created_at: string;
  onboarded_at: string;
  /** SHA-256 of an UPLOADED avatar (0036), bytes in R2 at `avatars/<sha>`. Outranks
   *  `avatar_url` — never read this pair directly for display; use `avatarSrc`. */
  avatar_sha: string | null;
  /** The provider `avatar_url` came from (0036 PART B): only a sign-in with it refreshes the picture. */
  avatar_source: IdentityProvider | null;
  role: string | null;             // 0036: a short title ("Backend engineer")
  responsibilities: string | null; // 0036: what they own — for agents and editors, never rendered
}

export type IdentityProvider = "github" | "google";

// One sign-in method attached to a person (0023). github.subject = login;
// google.subject = the stable `sub` claim. label is what a human sees.
export interface IdentityRow {
  provider: IdentityProvider;
  subject: string;
  label: string;
  person: string;
  linked_at: string;
  linked_by: string;
  /** The email the provider VERIFIED at this identity's last sign-in (0042_organizations) — what invites and the sign-in link match. */
  verified_email?: string | null;
  /** The provider account's immutable id where `subject` is not one — GitHub's numeric id (0042_organizations); NULL until its next sign-in. */
  provider_uid?: string | null;
}

export interface SessionRow {
  id: string;
  person: string;
  created_at: string;
  expires_at: string;
}

export interface McpTokenRow {
  id: number;
  person: string;
  token_hash: string;
  token_hint: string | null; // 0026 — first characters of the random part; null before it
  created_at: string;
  last_used_at: string | null;
  revoked: number;
}

/** What Settings lists for a token: enough to recognise it, nothing to authenticate with. */
export interface McpTokenSummary {
  id: number;
  hint: string | null;
  created_at: string;
  last_used_at: string | null;
}

/** Settings › Connected apps: one OAuth connection (a grant). Never a token. A connection is the
 *  PERSON's, and `mode` says how it chooses among their organizations (0051):
 *    manual — it may use `orgs` and acts in `org`, its current one (null when that one is no longer
 *             an organization the person can reach — it then acts nowhere until switched);
 *    repo   — it follows the repository the agent is in; `org` is null and `orgs` are the
 *             organizations it has been used in so far.
 *  Only organizations the person is a member of now are ever named. */
export interface OAuthGrantSummary {
  id: number;
  client_name: string;
  created_at: string;
  last_used_at: string | null;
  mode: "manual" | "repo";
  org: { slug: string; name: string } | null;
  orgs: { slug: string; name: string }[];
}

// The replay ledger (0009). One row per (session_id, item_index) the worker has
// seen; a re-POST of the same payload hits every row and drops as unchanged.
export interface ProcessedItemRow {
  session_id: string;
  item_index: number;
  item_type: "feed" | "doc" | "adr" | "triage" | "event" | "handoff";
  outcome: string;        // the gate's verdict (written | staged | triaged | unchanged)
  ref: string | null;     // what it became (e.g. "slug@2", a feed/adr id)
  created_at: string;
}

// Captured GitHub event (0012). semantic_key is the dedupe identity.
export interface EventRow {
  id: number;
  semantic_key: string;
  event_type: "pr_merged" | "pr_closed" | "issue";
  ref_number: number;
  subject_login: string;
  raw: string;             // JSON snapshot slice — the truth
  provenance: "webhook" | "backfill";
  occurred_at: string | null;
  recorded_at: string;
  recorded_by: string;
}

// Worker-generated completed-PR summary (0012; structured fields 0018; the
// legacy prose `summary` column dropped in 0019 — PRs are structured-only).
// Derived, regenerable, never truth. Structured fields are NULL on excerpt-
// fallback rows (model='excerpt'), which carry no content and are retried by Sync.
export interface PrSummaryRow {
  semantic_key: string;
  pr_number: number;
  model: string | null;    // 'excerpt' = deterministic fallback
  created_at: string;
  title: string | null;    // humanized display title (0018)
  what: string | null;     // "What changed" (0018)
  why: string | null;      // motivation, only when the body states one (0018)
  impact: string | null;   // user-facing outcome sentence, never files (0018)
}

// Worker-generated summary of ONE assigned issue's own body (0017; structured
// fields 0018). Derived, regenerable, never truth — keyed by issue number (not
// semantic_key), since only the current summary matters across reassignments/
// edits. Structured fields NULL on prose-era and excerpt-fallback rows.
export interface IssueSummaryRow {
  issue_number: number;
  summary: string;
  model: string | null;      // 'excerpt' = deterministic fallback
  created_at: string;
  title: string | null;      // humanized display title (0018)
  next_step: string | null;  // only when the issue states/implies one (0018)
}

// Absolute per-sprint progress cache (added in 0012; the table and its key
// column were renamed in 0025). Event-derived GitHub issue counts ONLY — they
// are `SprintView.issues`, never `SprintView.progress`, which is the sprint's
// tickets counted at read time.
export interface SprintProgressRow {
  sprint_id: number;
  closed: number;
  total: number;
  source: "event" | "recompute";
  computed_at: string;
}

// Identity triage task (0016): one pending row per unknown GitHub login seen on
// a captured event. Raised by ingestEvent after the event write; resolved by the
// map-to-person route (the `people` table's only runtime writer). Soft resolve.
// `discarded` (no migration — status carries no CHECK) is a login that will never be
// a person; the row keeps the PK, so the login is never re-raised until restored.
export interface IdentityTaskRow {
  login: string;
  first_seen: string;
  status: "pending" | "resolved" | "discarded";
  resolved_at: string | null;
  resolved_by: string | null;
}

// The plan singleton (0012).
export interface PlanRow {
  org_id: string;
  narrative: string;
  current_version: number;
  updated_at: string | null;
  updated_by: string | null;
}

// Non-destructive plan snapshot (0012).
export interface PlanVersionRow {
  version: number;
  narrative: string;
  sprints_json: string;    // full sprints snapshot AFTER this write (SprintRow[])
  created_at: string;
  created_by: string;
}

// ── Email notifications (0021) ─────────────────────────────────────────────────

// Org-wide per-kind policy, seeded from the registry, admin-edited.
export interface NotificationPolicyRow {
  kind: string;
  default_cadence: "daily" | "weekly" | "off";
  enabled: number;                    // 0 = off for everyone; user layer not consulted
  updated_at: string;
  updated_by: string;
}

// The org-level schedule singleton (id = 1).
export interface NotificationSettingsRow {
  org_id: string;
  send_hour: number;
  timezone: string;
  from_address: string;
}

// Sparse per-user override; absence inherits.
export interface NotificationPrefRow {
  user_id: string;
  kind: string;
  cadence: "daily" | "weekly" | "off";
  updated_at: string;
}

// One row per (user, cadence, window) — the run idempotency ledger.
export interface NotificationOutboxRow {
  idempotency_key: string;            // org:user:cadence:window_id
  user_id: string;
  cadence: "daily" | "weekly";
  window_id: string;
  kinds: string;                      // JSON array of kind ids rendered
  status: "pending" | "sent" | "skipped" | "failed";
  resend_id: string | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
  attempted_at?: string | null;       // 0088: when the latest send attempt began (the retry job's lease)
}
