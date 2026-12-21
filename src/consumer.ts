import type { IngestPayload, FeedEntry, DocProposal, AdrDraft, CapturedEvent } from "@shared/contract";
// NOTE: CapturedEvent is imported for ingestEvent's signature only — the webhook
// (src/webhook.ts) calls ingestEvent directly. There is no `events` arm on
// IngestPayload: subject_login is trustworthy only once the webhook has verified
// the delivery's HMAC, so no bearer/cookie payload may route events through here.
import { isSection, SECTIONS } from "@shared/vocabulary";
import { TROV_SYSTEM_HANDLE } from "@shared/ai-core";
import type { DocRow, DocVersionRow, AdrRow, ProcessedItemRow } from "@shared/rows";
import { type TenantContext, type Stmt, first, run, stmt, nowIso } from "./data/sql";
import type { PlatformContext } from "./data/platform-sql";
import { append_feed, propose_doc_update, stage_adr, route_triage, ensure_identity_task } from "./tools/writes";
import { contentHash } from "./hash";
import { changeKind } from "./diff";
import type { Principal } from "./auth/principal";
import type { RepoEvent } from "./repo/types";
import { type ReleaseCapture, RELEASE_NOTES_MAX, releaseRow, removeRelease, writeRelease } from "./repo/release-store";
import { type CommitPathRow, writeCommitPaths } from "./repo/commit-paths";
import { type PrFilesCapture, prFileRead, touchPrFileRead, writePrFiles } from "./repo/pr-files-store";
import { captureRepo, repoColumn } from "./repo/config";
import { applyArtifactLinks, type ArtifactLinkOutcome } from "./tools/artifacts-agent";
import { routeAi } from "./tools/ai-route";
import { docImageProblems } from "./tools/doc-images";
import { recordTagSuggestions, sortAgentTags } from "./tools/tags";
import { liveSpaceSlugs, spaceState } from "./tools/spaces";
import { checkParent, type ParentRefusal } from "./tools/doc-tree";
import { DEFAULT_SPACE, resolveSpaceAlias } from "@shared/docs-core";

/** What marks a feed entry as written BY TROV (0061_ai_digests): the model that wrote it and the member it is for
 *  (null when the session's GitHub login maps to no member). Only the AI pass's digest job passes it. */
export interface AiFeedProvenance { model: string; subject: string | null }

// Per-type, per-outcome counts surfaced on /ingest so a re-run reads, e.g.,
// "3 docs: 1 staged, 2 unchanged".
export interface IngestResult {
  feed: { written: number; unchanged: number; triaged: number };
  // A doc or a decision is never sent to Unplaced any more: it stages, is unchanged, or (a doc) is REFUSED below.
  docs: { staged: number; unchanged: number };
  adrs: { staged: number; unchanged: number };
  /** A batch's own `needs_triage` items — kept for plugins older than 0.11, whose skill still sends them. */
  triage: { recorded: number; unchanged: number };
  /** Doc proposals the gate REFUSED, each with why: a dangling or external image, a section that is not one, a space
   *  that is not a live one of the org, or an archived page. The reason lists what IS valid, so the agent fixes it and
   *  re-sends in the same session (a refusal is not ledgered). Present only when non-empty. */
  refused?: { slug: string; reason: string; code: DocRefusal }[];
  /** Tags a feed entry carried that are not on the org's list: the entries were written WITHOUT them and
   *  each waits, as a suggestion, for an admin. Present only when non-empty. */
  suggested_tags?: string[];
}

// The replay key for one item. The worker assigns item_index by stable
// enumeration across the payload's typed arrays, so the SAME payload always maps
// an item to the SAME (sessionId, itemIndex).
export interface LedgerRef {
  sessionId: string;
  itemIndex: number;
}

// The gate's verdict for a single entry. "unchanged" is the reconciler's no-op
// drop (a content-hash dedupe hit or a ledger replay) — nothing was written.
export type FeedIngestResult =
  // `suggested_tags`: sent but not on the org's list — the entry is in the feed without them and an admin
  // decides (accept, map to an existing tag, dismiss). `ignored_tags`: not a tag at all. Both only when non-empty.
  | { outcome: "written"; id: number; tags: string[]; suggested_tags?: string[]; ignored_tags?: string[] }
  | { outcome: "unchanged" }
  | { outcome: "triaged"; reason: string };
export type DocIngestResult =
  // `parent_ignored`: the proposal's `parent_slug` is no place the page may go (missing, another space, under itself,
  // too deep) — the page was staged without it. Present only then.
  | { outcome: "written"; slug: string; version: number; status: "staged"; change_kind: "new" | "edit" | "rewrite"; base_version: number | null; low_confidence: boolean; parent_ignored?: { parent_slug: string; reason: ParentRefusal } }
  | { outcome: "unchanged"; slug?: string }
  // Refused outright: nothing staged, nothing sent to Unplaced, and NOT ledgered — once the agent fixes what the
  // reason names (uploads the image, picks a listed section or space, uses another slug), the same payload re-POSTed
  // (same session id + index) stages instead of replaying as "unchanged".
  | { outcome: "refused"; slug: string; reason: string; code: DocRefusal };
/** Why the gate refused a doc proposal (fixed codes; the reason says it in words and lists what is valid). */
export type DocRefusal = "image" | "section" | "space" | "archived_page";
export type AdrIngestResult =
  | { outcome: "written"; id: number }
  | { outcome: "unchanged"; id?: number };
export type EventIngestResult = { outcome: "written"; id: number } | { outcome: "unchanged" };

// ---------------------------------------------------------------------------
// The replay ledger. ledger-first per item: a (sessionId, itemIndex) already in
// processed_items means the worker has handled this exact item before (a re-POST
// of the same payload), so it is DROPPED — nothing new is written.
// ---------------------------------------------------------------------------
async function ledgerLookup(ctx: TenantContext, ledger: LedgerRef): Promise<ProcessedItemRow | null> {
  return first<ProcessedItemRow>(
    ctx,
    `SELECT * FROM processed_items WHERE org_id = ? AND session_id = ? AND item_index = ?`,
    ctx.orgId,
    ledger.sessionId,
    ledger.itemIndex
  );
}

async function ledgerRecord(
  ctx: TenantContext,
  ledger: LedgerRef,
  item_type: ProcessedItemRow["item_type"],
  outcome: string,
  ref: string | null
): Promise<void> {
  // INSERT OR IGNORE: the PK guards against a double-record under a race. (Only for an outcome that wrote nothing —
  // `unchanged`; a write records its ledger row IN its own batch, `ledgerStmt` below.)
  await run(
    ctx,
    `INSERT OR IGNORE INTO processed_items (org_id, session_id, item_index, item_type, outcome, ref, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ctx.orgId,
    ledger.sessionId,
    ledger.itemIndex,
    item_type,
    outcome,
    ref,
    nowIso()
  );
}

/** Where a ledger row's `ref` comes from: the row the same batch just wrote, as the org's newest of its table. */
const LEDGER_REF = {
  feed: `SELECT CAST(MAX(r.id) AS TEXT) FROM feed r WHERE r.org_id = ?`,
  adr: `SELECT CAST(MAX(r.id) AS TEXT) FROM adrs r WHERE r.org_id = ?`,
  // `<slug>@<version>`: the slug's highest version, the one just staged.
  doc: `SELECT ? || '@' || MAX(r.version) FROM doc_versions r WHERE r.org_id = ? AND r.slug = ?`,
} as const;

/**
 * The ledger row of an item the gate WRITES, as a statement for the write's own batch (the writers' `extra`): the item
 * and its record land together or not at all, so a crash between them can no longer leave an item written but
 * unrecorded (written again on the retry). A PLAIN insert, not OR IGNORE: when the same item is being written
 * concurrently, the second batch fails on the primary key and rolls back whole — `writeOnce` reads that as a replay.
 */
function ledgerStmt(ctx: TenantContext, ledger: LedgerRef, item_type: ProcessedItemRow["item_type"], outcome: string, ref: { sql: string; params: unknown[] } | null): Stmt {
  return stmt(
    ctx,
    `INSERT INTO processed_items (org_id, session_id, item_index, item_type, outcome, ref, created_at)
     VALUES (?, ?, ?, ?, ?, ${ref ? `(${ref.sql})` : "NULL"}, ?)`,
    ctx.orgId, ledger.sessionId, ledger.itemIndex, item_type, outcome, ...(ref?.params ?? []), nowIso()
  );
}

/** Run a gated write whose batch carries its ledger row. When the batch fails and the ledger now holds the item, a
 *  concurrent run of the same item won: nothing of this one was written (the batch rolled back) — a replay. */
async function writeOnce<T>(ctx: TenantContext, ledger: LedgerRef | undefined, write: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await write() };
  } catch (e) {
    if (ledger && (await ledgerLookup(ctx, ledger))) return { ok: false };
    throw e;
  }
}

// ---------------------------------------------------------------------------
// The gate. ONE place per entry-type decides ledger/vocab/confidence/dedupe →
// write-or-stage-or-refuse-or-drop. Every write path (the /ingest consumer below
// AND the MCP write tools) funnels through these, so the invariant holds
// identically regardless of entry point. The author is always the authenticated
// principal, passed in by the caller. A `ledger` makes the entry replay-safe.
// ---------------------------------------------------------------------------

/** Feed: append-only; the ledger is the only replay guard (content repeats are legal, which is exactly
 *  why feed needs the ledger).
 *
 *  TAGS (0056_org_tags) are read against the ORG's own live list, never a constant. A tag on the list is
 *  written; a tag that is not does NOT hold the entry back — the entry is written with the tags it may
 *  have, and each other one is recorded as a SUGGESTION for the org's admins (who sent it, on which
 *  entry). Nothing here adds a tag to the list: only an admin does, over a cookie route. A replay is
 *  dropped by the ledger above before any of it runs, so a suggestion is recorded once per entry. */
export async function ingestFeedEntry(ctx: TenantContext, entry: FeedEntry, author: string, ledger?: LedgerRef, ai?: AiFeedProvenance): Promise<FeedIngestResult> {
  // THE ONE EXCEPTION to "the author is the authenticated principal" (ingestion-gate.md): an entry Trov wrote is
  // authored by the reserved system person and carries its provenance. The two go together or not at all, so no
  // caller can write as `trov` without marking the entry as Trov's, nor mark a person's entry as Trov's.
  if (!!ai !== (author === TROV_SYSTEM_HANDLE)) throw new Error("ingestFeedEntry: the trov author and AI provenance go together");
  if (ledger && (await ledgerLookup(ctx,ledger))) return { outcome: "unchanged" };

  const tags = await sortAgentTags(ctx, entry.tags);
  // The entry, its tags and its ledger row: one batch.
  const w = await writeOnce(ctx, ledger, () => append_feed(ctx, {
    author,
    summary: entry.summary,
    brief: entry.brief,
    body: entry.body,
    artifacts: entry.artifacts,
    tags: tags.known,
    ...(ai ? { ai } : {}),
  }, ledger ? [ledgerStmt(ctx, ledger, "feed", "written", { sql: LEDGER_REF.feed, params: [ctx.orgId] })] : []));
  if (!w.ok) return { outcome: "unchanged" };
  const id = w.value;
  // Trov never SUGGESTS a tag: a tag of its entry that is not on the org's list is dropped, not sent to the admins.
  if (!ai) await recordTagSuggestions(ctx, tags.suggested, { type: "feed", id: String(id) }, author);
  // An entry Trov wrote is ABOUT its subject: their brief is what it makes stale (never `person:trov` when known).
  await routeAi(ctx, { type: "feed_ingested", id, author: ai ? (ai.subject ?? author) : author });
  return {
    outcome: "written", id, tags: tags.known,
    ...(tags.suggested.length ? { suggested_tags: tags.suggested } : {}),
    ...(tags.ignored.length ? { ignored_tags: tags.ignored } : {}),
  };
}

/** What only the SERVER may attach to a doc proposal — never part of the contract (shared/contract.ts), so no agent
 *  or person can set it: the Markdown import run a version came from and the file's path in it (the import PR's
 *  routes pass it; written to doc_versions.import_id / import_path). */
export interface DocIngestOptions { importId?: number; importPath?: string }

/** The sections a doc may be filed in, for a refusal's words (`needs-triage` is Unplaced's own, never offered). */
const DOC_SECTIONS = SECTIONS.filter((s) => s !== "needs-triage").join(", ");

/** What to send instead: the org's live spaces, for a refusal's words. */
async function liveSpacesWords(ctx: TenantContext): Promise<string> {
  const live = await liveSpaceSlugs(ctx);
  return live.length ? `use one of this organization's spaces: ${live.join(", ")}` : "this organization has no live space; a person creates or restores one in the Library";
}

/** Docs: reconcile against the KB. A section that is not one, a space that is not a live one of the org, or an
 *  archived page → REFUSED with what is valid (nothing written, not ledgered: the agent fixes it and re-sends); low
 *  confidence → stage-and-flag (a new slug too); unchanged body → drop; else stage a typed delta.
 *  A `parent_slug` places the page in its space's tree (a new page at insert; an existing page's on promote);
 *  an invalid one is ignored with `parent_ignored` in the result — never triaged. */
export async function ingestDocProposal(ctx: TenantContext, proposal: DocProposal, author: string, ledger?: LedgerRef, opts?: DocIngestOptions): Promise<DocIngestResult> {
  if (ledger && (await ledgerLookup(ctx,ledger))) return { outcome: "unchanged" };

  // Images: every one must be an uploaded doc image (/img/<sha256>) — checked first,
  // since neither staging nor triage can fix a missing upload.
  const imageProblem = await docImageProblems(ctx, proposal.body);
  if (imageProblem) return { outcome: "refused", slug: proposal.slug, reason: imageProblem, code: "image" };

  // "Refuse or stage" (owner ruling, 2026-10-18): nothing an agent sends lands in Unplaced. Each refusal says what IS
  // valid, so the agent fixes it in the same session; none is ledgered, so the corrected re-send stages.
  if (!isSection(proposal.section)) {
    return { outcome: "refused", slug: proposal.slug, code: "section", reason: `unknown section "${proposal.section}": a doc's section is one of ${DOC_SECTIONS}` };
  }

  const row = await first<DocRow>(ctx, `SELECT * FROM docs WHERE org_id = ? AND slug = ?`, ctx.orgId, proposal.slug);
  const lowConf = proposal.confidence === "low";

  // An ARCHIVED page (0083_doc_archive) takes nothing from a proposal — no version, no parent, no restore: only a
  // person archives and restores (cookie routes). Refused, saying so. Its slug stays reserved, so a "new" page with
  // that slug is refused too.
  if (row?.archived_at) {
    return { outcome: "refused", slug: proposal.slug, code: "archived_page", reason: `"${proposal.slug}" is an archived page: it takes no proposal and its name stays reserved. A person restores it in the Library; for a new page, use another slug` };
  }

  // The version still WAITING on the page: staged and newer than the live one. An older staged version is stale — what
  // a promote leaves behind is `superseded`, but one may predate that (0088) — and is neither compared nor counted.
  const pending = row
    ? await first<DocVersionRow>(ctx,
      `SELECT * FROM doc_versions WHERE org_id = ? AND slug = ? AND status = 'staged' AND version > ? ORDER BY version DESC LIMIT 1`,
      ctx.orgId, proposal.slug, row.current_version)
    : null;
  // An EMPTY SHELL — a page never approved whose every version was rejected (src/tools/spaces.ts `inLibrary`) — is no
  // page: it is in no list and holds no slug, so this proposal takes the row over as a NEW page (its space, section,
  // title, owner and place are this proposal's). Its rejected versions stay, under the new one.
  const revive = !!row && row.current_version === 0 && !pending;
  const existing = revive ? null : row;

  // The space (0081_docs_library): an alias resolves (`technical` → `engineering`), then a space that was SENT
  // must be a live space of the org — an unknown or archived one is refused, never guessed. With none sent,
  // a NEW doc goes to `engineering` only while that space is live (else refused); an existing doc keeps its own
  // space either way (a proposal never moves a doc).
  const sentSpace = resolveSpaceAlias(proposal.space);
  const space = sentSpace ?? (existing ? existing.space : DEFAULT_SPACE);
  if (sentSpace !== null || !existing) {
    const state = await spaceState(ctx, space);
    if (state !== "live") {
      const what = sentSpace === null ? `no space given, and the default space (${DEFAULT_SPACE}) is ${state === "archived" ? "archived" : "missing"}`
        : state === "archived" ? `the space "${space}" is archived` : `unknown space "${space}"`;
      return { outcome: "refused", slug: proposal.slug, code: "space", reason: `${what}: ${await liveSpacesWords(ctx)}` };
    }
  }

  // Low confidence stages and is FLAGGED (`low_confidence = 1`) for a closer look in Review — a new slug as well as an
  // existing one (a new one went to Unplaced until 2026-10-18).

  const hash = await contentHash(proposal.body);

  // No-op dedupe (existing slug): identical to the promoted body OR the version still waiting (the newest staged one
  // NEWER than the live version — never a stale one) means there is nothing new to stage — drop, unless `force`.
  if (existing) {
    const promotedBody = existing.current_version > 0 ? existing.body : null;
    const promotedHash = promotedBody !== null ? await contentHash(promotedBody) : null;
    const pendingHash = pending ? (pending.content_hash ?? (await contentHash(pending.body))) : null;
    if (!proposal.force && (hash === promotedHash || hash === pendingHash)) {
      if (ledger) await ledgerRecord(ctx,ledger, "doc", "unchanged", proposal.slug);
      return { outcome: "unchanged", slug: proposal.slug };
    }
  }

  // change_kind: `new` when there is no promoted body to diff against; else a
  // line diff vs the current promoted body — changed/max(old,new) < 0.5 → edit.
  let change_kind: "new" | "edit" | "rewrite";
  let base_version: number | null;
  if (!existing || existing.current_version === 0) {
    change_kind = "new";
    base_version = existing ? (proposal.base_version ?? existing.current_version) : (proposal.base_version ?? null);
  } else {
    change_kind = changeKind(existing.body, proposal.body);
    base_version = proposal.base_version ?? existing.current_version;
  }

  // The parent (0081_docs_library): checked against the tree's rules in the page's own space. A valid one is taken by a
  // NEW page's row now, and by an existing page on promote (stored on the version; re-checked then).
  let parent: { parent_slug: string; tree_rank: number | null } | null = null;
  let parent_ignored: { parent_slug: string; reason: ParentRefusal } | undefined;
  if (typeof proposal.parent_slug === "string" && proposal.parent_slug.trim()) {
    const chk = await checkParent(ctx, existing ? existing.space : space, proposal.slug, proposal.parent_slug);
    if (chk.ok) parent = { parent_slug: chk.parent_slug, tree_rank: chk.tree_rank };
    else parent_ignored = { parent_slug: proposal.parent_slug.trim(), reason: chk.reason };
  }

  // The version and its ledger row: one batch (the writer's `extra`).
  const w = await writeOnce(ctx, ledger, () => propose_doc_update(
    ctx,
    {
      slug: proposal.slug,
      section: proposal.section,
      title: proposal.title,
      body: proposal.body,
      change_summary: proposal.change_summary,
      confidence: proposal.confidence,
      space: existing ? existing.space : space,
      content_hash: hash,
      base_version,
      change_kind,
      low_confidence: lowConf, // Review's "Low confidence" mark
      parent_slug: parent?.parent_slug ?? null,
      tree_rank: parent?.tree_rank ?? null,
      import_id: opts?.importId ?? null,
      import_path: opts?.importPath ?? null,
      revive,
    },
    author,
    ledger ? [ledgerStmt(ctx, ledger, "doc", "staged", { sql: LEDGER_REF.doc, params: [proposal.slug, ctx.orgId, proposal.slug] })] : []
  ));
  if (!w.ok) return { outcome: "unchanged" };
  const res = w.value;
  await routeAi(ctx, { type: "proposal_staged", ref: `doc:${res.slug}:${res.version}` });
  return { outcome: "written", ...res, change_kind, base_version, low_confidence: lowConf, ...(parent_ignored ? { parent_ignored } : {}) };
}

/** ADRs: content-hash dedupe on title+context+decision+rationale → identical exists → drop; else stage a 'draft'
 *  carrying its content_hash. A low-confidence draft stages too (it went to Unplaced until 2026-10-18): a draft is
 *  unratified already, and its stored `confidence = 'low'` is what Review flags. */
export async function ingestAdrDraft(ctx: TenantContext, draft: AdrDraft, author: string, ledger?: LedgerRef): Promise<AdrIngestResult> {
  if (ledger && (await ledgerLookup(ctx,ledger))) return { outcome: "unchanged" };

  // NUL separator — it cannot appear in the joined fields, preventing boundary
  // collisions (["ab","c"] vs ["a","bc"]). Written as an escape sequence so the
  // file isn't treated as binary by grep. Stored `adrs.content_hash` values were
  // computed with this separator — do not change it.
  const hash = await contentHash([draft.title, draft.context, draft.decision, draft.rationale].join("\u0000"));
  const dup = await first<AdrRow>(ctx, `SELECT * FROM adrs WHERE org_id = ? AND content_hash = ? AND status != 'rejected' LIMIT 1`, ctx.orgId, hash);
  if (dup) {
    if (ledger) await ledgerRecord(ctx,ledger, "adr", "unchanged", String(dup.id));
    return { outcome: "unchanged", id: dup.id };
  }

  // The draft and its ledger row: one batch.
  const w = await writeOnce(ctx, ledger, () => stage_adr(ctx, draft, author, hash,
    ledger ? [ledgerStmt(ctx, ledger, "adr", "staged", { sql: LEDGER_REF.adr, params: [ctx.orgId] })] : []));
  if (!w.ok) return { outcome: "unchanged" };
  const id = w.value;
  await routeAi(ctx, { type: "proposal_staged", ref: `adr:${id}` });
  return { outcome: "written", id };
}

/** Captured events: dedupe is the UNIQUE semantic_key (INSERT OR IGNORE) — a
 *  redelivery or backfill overlap drops as unchanged. No vocab/confidence checks:
 *  the event is external fact, captured verbatim. The writer is the authenticated
 *  principal; subject_login is the event's own identity (trusted post-HMAC). */
export async function ingestEvent(
  ctx: TenantContext, p: PlatformContext, event: CapturedEvent, recordedBy: string, ledger?: LedgerRef, repo?: string | null,
): Promise<EventIngestResult> {
  if (ledger && (await ledgerLookup(ctx, ledger))) return { outcome: "unchanged" };
  // The event's repository (src/repo/config.ts `captureRepo`): the delivery's, else the org's primary. Every
  // repo-scoped reader filters on it, so it is written, never left to the column default.
  const r = repoColumn(await captureRepo(ctx, repo));
  const res = await run(
    ctx,
    `INSERT OR IGNORE INTO events (org_id, ${r.col}semantic_key, event_type, ref_number, subject_login, raw, provenance, occurred_at, recorded_at, recorded_by)
     VALUES (?, ${r.ph}?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ctx.orgId, ...r.params, event.semantic_key, event.event_type, event.ref_number, event.subject_login,
    event.raw, event.provenance, event.occurred_at ?? null, nowIso(), recordedBy
  );
  const written = (res.meta.changes ?? 0) > 0;
  // A PR closed, REOPENED and closed again keeps its one `gh:pr:<n>:closed` row (the key names no occurrence, so a
  // redelivery and Sync's backfill still collapse onto it) — but the row moves to the LATEST close: a later close
  // refreshes its time and snapshot, an earlier one (a redelivery, an older backfill) changes nothing. Reported
  // `unchanged`: nothing downstream (the summary, the AI router) runs twice for one PR. Whether the PR is closed NOW
  // is the capture's newest `pr` row (repo_events), which a reopen moves — the readers check it.
  if (!written && event.event_type === "pr_closed" && event.occurred_at) {
    await run(ctx,
      `UPDATE events SET occurred_at = ?, raw = ?, subject_login = ?, recorded_at = ?
        WHERE org_id = ? ${r.where}AND semantic_key = ? AND event_type = 'pr_closed' AND (occurred_at IS NULL OR occurred_at < ?)`,
      event.occurred_at, event.raw, event.subject_login, nowIso(), ctx.orgId, ...r.params, event.semantic_key, event.occurred_at);
  }
  // Identity intake AFTER the event write: an unmapped subject_login raises one
  // pending identity task (login PK, INSERT OR IGNORE). Runs on unchanged
  // deliveries too, so events captured before the task store existed still
  // surface on their next redelivery/backfill overlap. The event above has
  // already landed either way — capture never depends on this.
  await ensure_identity_task(ctx, p, event.subject_login);
  if (ledger) await ledgerRecord(ctx,ledger, "event", written ? "written" : "unchanged", event.semantic_key);
  if (written && event.event_type === "pr_merged" && event.ref_number) await routeAi(ctx, { type: "pr_merged", number: event.ref_number, author: event.subject_login ?? null });
  return written ? { outcome: "written", id: res.meta.last_row_id as number } : { outcome: "unchanged" };
}

/**
 * THE GATE for repo-dashboard capture (kinds: push / pr / review / deploy / check
 * / run). Same reconciliation as ingestEvent — a UNIQUE `semantic_key` written
 * INSERT OR IGNORE, so a redelivery or a backfill overlap drops as `unchanged` —
 * and deliberately NOTHING else: no identity intake (most actors here are bots or
 * CI) and no summaries. Reached only from the HMAC-verified webhook and the
 * admin backfill.
 */
export async function ingestRepoEvent(ctx: TenantContext, ev: RepoEvent, repo?: string | null): Promise<{ outcome: "written" | "unchanged" }> {
  const r = repoColumn(await captureRepo(ctx, repo)); // as ingestEvent: the delivery's repo, else the primary
  const res = await run(
    ctx,
    `INSERT OR IGNORE INTO repo_events
       (org_id, ${r.col}semantic_key, kind, ref, sha, number, env, part, state, name, actor_login, title, url, count, raw, provenance, occurred_at, recorded_at)
     VALUES (?, ${r.ph}?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ctx.orgId, ...r.params, ev.semantic_key, ev.kind, ev.ref ?? null, ev.sha ?? null, ev.number ?? null, ev.env ?? null, ev.part ?? null,
    ev.state ?? null, ev.name ?? null, ev.actor_login ?? null, ev.title ?? null, ev.url ?? null, ev.count ?? null,
    ev.raw, ev.provenance, ev.occurred_at, nowIso()
  );
  return { outcome: (res.meta.changes ?? 0) > 0 ? "written" : "unchanged" };
}

/**
 * Repo capture's RELEASE arm (Repo setups, Phase F) — a sibling of `ingestRepoEvent` for the `release` /
 * `create` deliveries and reconcile's `releases` arm, reached from nowhere else (never `/ingest`). A release is
 * a row that CHANGES (edited, deleted), not an append-only fact, so its identity is (repo, tag) and its dedupe
 * is the gate's content hash: the settled row is hashed and compared with the stored one, and only a
 * difference writes (`releases`, through src/repo/release-store.ts — the computed write). Rules:
 *   - `upsert` (a published release) replaces whatever holds the tag; a bare tag's sha is kept when the
 *     release names none.
 *   - `tag` writes only where no RELEASE holds the tag (a release is never downgraded); over a tag row it
 *     refreshes the date / sha when the source said something new.
 *   - `remove` turns a release row into a TOMBSTONE (src/repo/release-store.ts `removeRelease`); a bare tag row is
 *     left alone. An `upsert` no newer than a tombstone is the removed release delivered late, and writes nothing —
 *     a release does not come back from a late `published` / `edited` after its `deleted`.
 * Without a tag, or an `upsert` / `tag` without GitHub's own instant, nothing is written (never guessed).
 */
export async function ingestRepoRelease(ctx: TenantContext, ev: ReleaseCapture): Promise<{ outcome: "written" | "unchanged" }> {
  if (!ev.repo || !ev.tag) return { outcome: "unchanged" };
  if (ev.op === "remove") return { outcome: (await removeRelease(ctx, ev.repo, ev.tag, ev.publishedAt ?? null)) ? "written" : "unchanged" };
  if (!ev.publishedAt) return { outcome: "unchanged" };
  const existing = await releaseRow(ctx, ev.repo, ev.tag);
  if (ev.op === "tag" && existing?.source === "release") return { outcome: "unchanged" };
  // A removed release's tombstone (`is_draft = 1`): a publication no newer than it is the removed one, delivered late
  // — it does not come back. A later publication of the tag is a new release and replaces the tombstone.
  if (existing?.source === "release" && existing.is_draft === 1 && ev.publishedAt <= existing.published_at) return { outcome: "unchanged" };
  const settled = {
    repo: ev.repo, tag: ev.tag, name: ev.name ?? null, publishedAt: ev.publishedAt, author: ev.author ?? null,
    notes: ev.notes ? ev.notes.slice(0, RELEASE_NOTES_MAX) : null, prerelease: ev.prerelease === true,
    sha: ev.sha ?? existing?.sha ?? null, source: ev.op === "upsert" ? ("release" as const) : ("tag" as const),
  };
  const hash = await contentHash(JSON.stringify([
    settled.tag, settled.name, settled.publishedAt, settled.author, settled.notes, settled.prerelease, settled.sha, settled.source,
  ]));
  if (existing?.content_hash === hash) return { outcome: "unchanged" };
  await writeRelease(ctx, { ...settled, hash });
  return { outcome: "written" };
}

/**
 * Repo capture's COMMIT-PATHS arm (Repo setups, Phase E) — which files a commit touched, from a `push` delivery's own
 * lists and the ONE compare that fills in what the delivery cut short (src/repo/commit-paths.ts derives both). Reached
 * from the HMAC-verified webhook only, never `/ingest`. Identity is (org, repo, sha, path) and the write is INSERT OR
 * IGNORE: a redelivery writes nothing. A row's `scope` says how precise it is (`commit` exact; `push*` the whole
 * push's, under its head commit) — the derivation decides it, the gate never upgrades it.
 */
export async function ingestCommitPaths(ctx: TenantContext, repo: string, rows: CommitPathRow[]): Promise<{ written: number; unchanged: number }> {
  if (!repo || !rows.length) return { written: 0, unchanged: rows.length };
  const written = await writeCommitPaths(ctx, repo, rows);
  return { written, unchanged: rows.length - written };
}

/**
 * Repo capture's PR-FILES arm (Repo setups, Phase E) — a pull request's changed files (`GET /pulls/{n}/files`, ≤ 3
 * pages, src/repo/pr-files.ts), from the `pull_request` webhook and reconcile's `pr_files` arm only. A PR's list
 * CHANGES as it is pushed to, so its identity is (repo, number) and its dedupe the gate's content hash over the
 * sorted list and its completeness: the same list read again writes nothing but the head it was read for (so the
 * reconcile does not read it again); a different one replaces the PR's rows whole. Without a number nothing is
 * written.
 */
export async function ingestPrFiles(ctx: TenantContext, cap: PrFilesCapture): Promise<{ outcome: "written" | "unchanged" }> {
  if (!cap.repo || !Number.isInteger(cap.number) || cap.number <= 0) return { outcome: "unchanged" };
  const files = [...new Set(cap.files)].sort();
  const settled = { ...cap, files };
  const hash = await contentHash(JSON.stringify([files, cap.complete]));
  const existing = await prFileRead(ctx, cap.repo, cap.number);
  if (existing?.content_hash === hash) {
    if (existing.head_sha !== cap.headSha) await touchPrFileRead(ctx, settled, hash);
    return { outcome: "unchanged" };
  }
  await writePrFiles(ctx, settled, hash);
  return { outcome: "written" };
}

/**
 * Validate-and-reconcile the (already structurally-validated) /ingest payload.
 * The Worker verifies structure; the gate functions above verify vocabulary,
 * confidence, content-hash identity, and the replay ledger. item_index is
 * assigned by stable enumeration across the typed arrays — feed, docs, adrs,
 * THEN needs_triage — so a re-POST of the same payload replays to all-`unchanged`
 * and existing indices never shift. There is no events arm here: captured events
 * only ever reach the gate via the HMAC-verified webhook calling ingestEvent
 * directly (src/webhook.ts), never through this bearer/cookie-authenticated path.
 */
export async function consume(ctx: TenantContext, payload: IngestPayload, principal: Principal): Promise<IngestResult> {
  const author = principal.handle; // authenticated principal; payload.session.author is advisory and ignored
  const sessionId = payload.session.id;
  const result: IngestResult = {
    feed: { written: 0, unchanged: 0, triaged: 0 },
    docs: { staged: 0, unchanged: 0 },
    adrs: { staged: 0, unchanged: 0 },
    triage: { recorded: 0, unchanged: 0 },
  };
  let idx = 0;

  for (const entry of payload.feed_entries) {
    const r = await ingestFeedEntry(ctx,entry, author, { sessionId, itemIndex: idx++ });
    if (r.outcome === "written") {
      result.feed.written++;
      for (const t of r.suggested_tags ?? []) if (!(result.suggested_tags ??= []).includes(t)) result.suggested_tags.push(t);
    }
    else if (r.outcome === "unchanged") result.feed.unchanged++;
    else result.feed.triaged++;
  }

  for (const proposal of payload.doc_proposals) {
    const r = await ingestDocProposal(ctx,proposal, author, { sessionId, itemIndex: idx++ });
    if (r.outcome === "written") result.docs.staged++;
    else if (r.outcome === "unchanged") result.docs.unchanged++;
    else (result.refused ??= []).push({ slug: r.slug, reason: r.reason, code: r.code });
  }

  for (const draft of payload.adr_drafts) {
    const r = await ingestAdrDraft(ctx,draft, author, { sessionId, itemIndex: idx++ });
    if (r.outcome === "written") result.adrs.staged++;
    else result.adrs.unchanged++;
  }

  // Explicit triage items: already a triage request — written directly, but ledger-guarded so a re-POST does not
  // duplicate the queue row. Kept for COMPATIBILITY only: the record-session skill stopped sending them in plugin
  // 0.11 (an unsure thing is a low-confidence proposal, or left out and told to the person), but an installed older
  // plugin still does, and refusing its items would lose them.
  for (const item of payload.needs_triage) {
    const ledger: LedgerRef = { sessionId, itemIndex: idx++ };
    if (await ledgerLookup(ctx,ledger)) {
      result.triage.unchanged++;
      continue;
    }
    // The queue row and its ledger row: one batch.
    const w = await writeOnce(ctx, ledger, () => route_triage(ctx, { raw: item.raw, reason: item.reason, source_author: author },
      [ledgerStmt(ctx, ledger, "triage", "triaged", null)]));
    if (w.ok) result.triage.recorded++;
    else result.triage.unchanged++;
  }

  return result;
}

// ---------------------------------------------------------------------------
// recordBatch — the whole session batch: /ingest and MCP record_session both call
// THIS, so the two surfaces cannot drift. It is consume() (the gate, untouched) plus
// ONE post-batch step for `artifact_links` (issue #52): each link is a DIRECT
// authored write through the artifacts repository's addLink under the SAME
// authenticated principal — not an ingested item, so it never touches the replay
// ledger (addLink is idempotent, which is what makes a replay safe). The outcomes
// travel back as `artifact_links`, present only when the payload carried any.
// ---------------------------------------------------------------------------
export interface RecordBatchResult extends IngestResult {
  artifact_links?: ArtifactLinkOutcome[];
}

export async function recordBatch(ctx: TenantContext, payload: IngestPayload, principal: Principal): Promise<RecordBatchResult> {
  const result: RecordBatchResult = await consume(ctx,payload, principal);
  const links = payload.artifact_links ?? [];
  if (links.length) result.artifact_links = await applyArtifactLinks(ctx, links, principal.handle);
  return result;
}
