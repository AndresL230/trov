// The MCP artifact surface (issue #52 · Track C; spec:
// docs/superpowers/specs/2026-09-24-artifacts-implementation.md, contract:
// docs/artifact-contract.md) — thin adapters over the repository in ./artifacts.ts.
//
// Every rule lives in the repository and is enforced there with the BEARER
// principal's handle as the viewer: visibility (private pages are their author's
// alone), the one not_found (missing slug, private-to-someone-else and a version-0
// page are indistinguishable), caps, the sha no-op, the status machine. What this
// module adds is only the agent's SHAPE of it:
//
//   • absolute links INTO THE TOKEN'S ORG — `url` (the SPA page `<origin>/<org>/#artifacts/<slug>`)
//     and `raw_url` (`<origin>/api/o/<org>/raw/a/<slug>@v<n>`), built from the bearer's own org
//     (./org-links.ts); an absolute `upload_url` / `download_url` (token paths: they name no org);
//   • `warnings: string[]` on EVERY result — non-empty when text content calls into
//     something only claude.ai provides (`CLAUDE_ONLY_MARKERS`) or is a bundled Claude
//     Design export that must be flattened (`isBundledExport`). A warning, never a
//     rejection: the write has already happened;
//   • the input split between the text path (content / old_str+new_str) and the
//     binary path (size_bytes + sha256 → a single-use, 5-minute upload URL), which a text kind may
//     take too: a page on disk is PUT, not typed into the call;
//   • the binary path for a client with NO SHELL (a chat on the web): `content_base64` on a write
//     (the bytes inside the call — hashed here, then landed through the SAME token mint + consume as
//     a PUT, so every rule of the upload still runs) and `include_file` on artifact_get (the bytes
//     back as MCP content). Both capped at ARTIFACT_INLINE_BINARY_MAX.
//
// There is deliberately NO ratify here and no path to `ratify()`: ratifying is a
// human act over a session-cookie route (POST /api/artifacts/:slug/ratify), exactly
// like /doc/:slug/promote and /adr/:id/ratify. Artifacts are authored writes in the
// promote class — nothing is staged, nothing goes through the ingestion gate.

import type { TenantContext } from "../data/sql";
import {
  ArtifactError, addLink, addTextVersion, consumeUploadToken, createPage, getPage, listPages, mintUploadToken, readRawByPageId, versionFilename, writablePageKind,
} from "./artifacts";
import { downloadFilename, mintDownloadToken } from "../artifacts/download";
import { consumeDocImageToken, mintDocImageUpload } from "./doc-images";
import { apiBase, appBase } from "./org-links";
import {
  ARTIFACT_IMAGE_TYPES, ARTIFACT_INLINE_BINARY_MAX, ARTIFACT_INLINE_MAX, claudeOnlyHits, isBinaryKind, isBundledExport, isTextKind, parseSlugVersion,
  type ArtifactArea, type ArtifactDetailDTO, type ArtifactKind, type ArtifactLinkInput, type ArtifactLinkType,
  type ArtifactStatus, type ArtifactTextKind, type ArtifactVisibility, type UploadMintInput,
} from "@shared/artifacts";

export interface ArtifactAgentCtx {
  /** The caller's org — every repository call below is bound to it. */
  tenant: TenantContext;
  /** The bearer principal's handle — the author and the viewer of every call. */
  handle: string;
  /** Absolute origin for links (`env.PUBLIC_ORIGIN`, else the request's), no trailing slash. "" → relative. */
  origin: string;
  /** The tenant's org slug — every page / raw link is under it. Absent (a caller that did not look it
   *  up) → the pre-org shape `<origin>/#…`, which only opens for a person in one org. */
  orgSlug?: string | null;
  /** COOKIE_SECRET — the root the download-URL key is DERIVED from (src/artifacts/download.ts). Absent → no download_url. */
  downloadSecret?: string;
  /** Where binary bytes live. Absent → no `content_base64` write and no `include_file` read. */
  bucket?: R2Bucket;
}

/** `PUBLIC_ORIGIN` wins; else the request's own origin; else "" (relative links). */
export function artifactOrigin(publicOrigin: string | undefined, requestOrigin: string | undefined): string {
  return (publicOrigin || requestOrigin || "").replace(/\/+$/, "");
}

const pageUrl = (ctx: ArtifactAgentCtx, slug: string): string => `${appBase(ctx.origin, ctx.orgSlug)}/#artifacts/${slug}`;
/** A token path (`/api/artifacts/upload/<token>`, `…/download/<token>`): it names no org. */
const absolute = (ctx: ArtifactAgentCtx, path: string): string => `${ctx.origin}${path}`;
/** The repository's `raw_url` is the raw route's SUFFIX (`/raw/a/<slug>@v<n>`): here it gets the org's API prefix. */
const rawUrl = (ctx: ArtifactAgentCtx, suffix: string): string => `${apiBase(ctx.origin, ctx.orgSlug)}${suffix}`;
const bad = (m: string): ArtifactError => new ArtifactError("bad_request", m);

/** One warning per CLAUDE_ONLY_MARKERS hit in text content, plus one for a bundled Claude Design
 *  export. [] for binary / null content. */
export function artifactWarnings(content: string | null | undefined): string[] {
  if (typeof content !== "string") return [];
  const warnings = claudeOnlyHits(content).map(
    (m) => `content references \`${m}\`, which only exists inside claude.ai — it will not work in Trov's viewer`
  );
  if (isBundledExport(content)) {
    warnings.push(
      "content is a bundled Claude Design export: it loads its scripts from blob: URLs and compiles code at runtime, " +
        "which Trov's viewer blocks, so it will render blank — flatten it (every script inline, no eval) and add a new version"
    );
  }
  return warnings;
}

const BINARY_FIELDS = ["size_bytes", "sha256", "content_type", "filename", "content_base64"] as const;

// ── bytes inside the call ────────────────────────────────────────────────────

const hex = (buf: ArrayBuffer): string => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } });

/** `content_base64` as bytes with their size and SHA-256 — what a shell would have computed. A
 *  `data:…;base64,` prefix and whitespace are dropped; anything that is not base64, is empty, or is
 *  over ARTIFACT_INLINE_BINARY_MAX is refused before anything is written. */
async function inlineBytes(ctx: ArtifactAgentCtx, input: { content_base64?: string; size_bytes?: number; sha256?: string }): Promise<{ bytes: Uint8Array; size_bytes: number; sha256: string; bucket: R2Bucket }> {
  if (input.size_bytes !== undefined || input.sha256 !== undefined) throw bad("give content_base64 OR size_bytes and sha256, not both");
  if (!ctx.bucket) throw bad("content_base64 is not available here — pass size_bytes and sha256, then PUT the bytes");
  const b64 = String(input.content_base64).replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  // Checked on the text first: four characters are three bytes, so nothing oversized is even decoded.
  if (b64.length > Math.ceil(ARTIFACT_INLINE_BINARY_MAX / 3) * 4) {
    throw new ArtifactError("too_large", `content_base64 carries at most ${ARTIFACT_INLINE_BINARY_MAX} bytes — a larger file is uploaded: pass size_bytes and sha256, then PUT the bytes to upload_url`);
  }
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); } catch { throw bad("content_base64 is not valid base64"); }
  if (bytes.byteLength === 0) throw bad("content_base64 is empty");
  return { bytes, size_bytes: bytes.byteLength, sha256: hex(await crypto.subtle.digest("SHA-256", bytes)), bucket: ctx.bucket };
}

// ── upload_asset (was artifact_create) ───────────────────────────────────
// ONE tool for everything an agent puts into Trov's asset stores, split by
// `destination`: "artifact" (the default) creates an artifact page exactly as
// artifact_create did; "doc" uploads an image a doc embeds as `![alt](/img/<sha256>)`
// (src/tools/doc-images.ts) — content-addressed, so a stored image needs no PUT.

export type AssetDestination = "artifact" | "doc";

export interface AgentCreateInput {
  destination?: AssetDestination;
  title?: string;
  kind?: ArtifactKind;
  content?: string;
  area?: ArtifactArea;
  repo?: string;
  visibility?: ArtifactVisibility;
  links?: ArtifactLinkInput[];
  summary?: string;
  size_bytes?: number;
  sha256?: string;
  content_type?: string;
  filename?: string;
  /** A binary file's bytes, base64 — instead of size_bytes + sha256 + a PUT (≤ ARTIFACT_INLINE_BINARY_MAX). */
  content_base64?: string;
}

export type AgentCreateResult =
  | { id: number; slug: string; url: string; version: number; warnings: string[] }
  | { id: number; slug: string; url: string; upload_url: string; expires_at: string; warnings: string[] }
  | { destination: "doc"; ref: string; markdown: string; sha256: string; uploaded: true; warnings: string[] }
  | { destination: "doc"; ref: string; markdown: string; sha256: string; uploaded: false; upload_url: string; expires_at: string; warnings: string[] };

/** Fields that only mean something for an artifact page — refused for a doc image. */
const PAGE_FIELDS = ["title", "area", "repo", "visibility", "links", "summary", "filename", "content"] as const;

export async function agentUploadAsset(ctx: ArtifactAgentCtx, input: AgentCreateInput): Promise<AgentCreateResult> {
  const destination = input.destination ?? "artifact";
  if (destination === "doc") {
    if (input.kind !== undefined && input.kind !== "image") throw bad(`destination "doc" is for images — kind must be "image" (or omitted)`);
    const extra = PAGE_FIELDS.filter((f) => input[f] !== undefined);
    if (extra.length) throw bad(`${extra.join(", ")} are for artifact pages — a doc image takes only size_bytes, sha256 and content_type`);
    const inline = input.content_base64 !== undefined ? await inlineBytes(ctx, input) : null;
    const m = await mintDocImageUpload(ctx.tenant, inline ? { size_bytes: inline.size_bytes, sha256: inline.sha256, content_type: input.content_type } : input, ctx.handle);
    const markdown = `![<describe the image>](${m.ref})`;
    if (inline && !m.uploaded) {
      await consumeDocImageToken(ctx.tenant, inline.bucket, m.token, streamOf(inline.bytes));
      return { destination: "doc", ref: m.ref, markdown, sha256: m.sha256, uploaded: true, warnings: [] };
    }
    return m.uploaded
      ? { destination: "doc", ref: m.ref, markdown, sha256: m.sha256, uploaded: true, warnings: [] }
      : { destination: "doc", ref: m.ref, markdown, sha256: m.sha256, uploaded: false, upload_url: absolute(ctx, m.upload_url), expires_at: m.expires_at, warnings: [] };
  }
  if (destination !== "artifact") throw bad(`destination must be "artifact" or "doc"`);
  const missing = (["title", "kind", "area", "repo", "visibility"] as const).filter((f) => input[f] === undefined);
  if (missing.length) throw bad(`an artifact needs ${missing.join(", ")}`);
  // `return await`, not `return`: createArtifact refuses a bad shape BEFORE its first await, so the promise it
  // hands back is already rejected. Returned bare, this function's own promise adopts it a microtask LATER —
  // and for that tick the rejection has no handler, which workerd reports as an unhandled rejection.
  return await createArtifact(ctx, input as AgentCreateInput & { title: string; kind: ArtifactKind; area: ArtifactArea; repo: string; visibility: ArtifactVisibility });
}

/** A text page sent as a FILE: size_bytes + sha256 and a PUT, so a large page never has to pass through the call. */
const isTextUpload = (i: { size_bytes?: number; sha256?: string; content_base64?: string }): i is { size_bytes: number; sha256: string } =>
  i.size_bytes !== undefined && i.sha256 !== undefined && i.content_base64 === undefined;

/** Mint a text page's upload. Its `warnings` need the text, so they come with the PUT's answer (src/artifacts/upload.ts). */
async function mintText(
  ctx: ArtifactAgentCtx, page: Pick<UploadMintInput, "slug" | "title" | "area" | "repo" | "visibility" | "links" | "kind">,
  input: { size_bytes: number; sha256: string; summary?: string }
): Promise<{ id: number; slug: string; url: string; upload_url: string; expires_at: string; warnings: string[] }> {
  const t = await mintUploadToken(ctx.tenant, { ...page, size_bytes: input.size_bytes, sha256: input.sha256, summary: input.summary }, ctx.handle);
  return { id: t.id, slug: t.slug, url: pageUrl(ctx, t.slug), upload_url: absolute(ctx, t.upload_url), expires_at: t.expires_at, warnings: [] };
}

async function createArtifact(
  ctx: ArtifactAgentCtx, input: AgentCreateInput & { title: string; kind: ArtifactKind; area: ArtifactArea; repo: string; visibility: ArtifactVisibility }
): Promise<AgentCreateResult> {
  const page = { title: input.title, area: input.area, repo: input.repo, visibility: input.visibility, links: input.links };
  if (isTextKind(input.kind)) {
    if (input.content === undefined && isTextUpload(input)) return await mintText(ctx, { ...page, kind: input.kind }, input);
    if (typeof input.content !== "string") throw bad(`a ${input.kind} artifact needs \`content\`, or size_bytes and sha256 to upload the file`);
    const extra = BINARY_FIELDS.filter((f) => input[f] !== undefined);
    if (extra.length) throw bad(`${extra.join(", ")} are for an uploaded file — pass \`content\`, or size_bytes and sha256, not both`);
    const d = await createPage(ctx.tenant, { ...page, kind: input.kind as ArtifactTextKind, content: input.content, summary: input.summary }, ctx.handle);
    return { id: d.id, slug: d.slug, url: pageUrl(ctx, d.slug), version: d.current_version, warnings: artifactWarnings(d.content) };
  }
  if (!isBinaryKind(input.kind)) throw bad("unknown kind");
  if (input.content !== undefined) throw bad(`a ${input.kind} artifact is uploaded, not inlined — pass size_bytes and sha256 (or content_base64) instead of content`);
  const inline = input.content_base64 !== undefined ? await inlineBytes(ctx, input) : null;
  if (!inline && (input.size_bytes === undefined || input.sha256 === undefined)) {
    throw bad(`a ${input.kind} artifact needs size_bytes and sha256 (e.g. \`shasum -a 256 <file>\`), or content_base64`);
  }
  const t = await mintUploadToken(ctx.tenant, {
    ...page, kind: input.kind, size_bytes: inline ? inline.size_bytes : input.size_bytes!, sha256: inline ? inline.sha256 : input.sha256!,
    content_type: input.content_type, filename: input.filename, summary: input.summary,
  }, ctx.handle);
  if (inline) {
    const r = await consumeUploadToken(ctx.tenant, inline.bucket, t.token, streamOf(inline.bytes));
    return { id: r.page.id, slug: r.page.slug, url: pageUrl(ctx, r.page.slug), version: r.version_no, warnings: [] };
  }
  return { id: t.id, slug: t.slug, url: pageUrl(ctx, t.slug), upload_url: absolute(ctx, t.upload_url), expires_at: t.expires_at, warnings: [] };
}

// ── artifact_update ──────────────────────────────────────────────────────────

export interface AgentUpdateInput {
  slug: string;
  summary: string;
  content?: string;
  old_str?: string;
  new_str?: string;
  size_bytes?: number;
  sha256?: string;
  content_type?: string;
  filename?: string;
  content_base64?: string;
}

export type AgentUpdateResult =
  | { id: number; slug: string; url: string; version: number; unchanged: boolean; warnings: string[] }
  | { id: number; slug: string; url: string; upload_url: string; expires_at: string; warnings: string[] };

export async function agentArtifactUpdate(ctx: ArtifactAgentCtx, input: AgentUpdateInput): Promise<AgentUpdateResult> {
  // The page's kind decides the path. Resolved through the repository's visibility
  // rule FIRST, so a private / missing / pending-for-someone-else slug is the one
  // not_found before any input-shape error could hint at what the page is.
  const kind = await writablePageKind(ctx.tenant, input.slug, ctx.handle);
  const hasText = input.content !== undefined || input.old_str !== undefined || input.new_str !== undefined;
  if (isTextKind(kind)) {
    if (!hasText && isTextUpload(input)) return await mintText(ctx, { slug: input.slug, kind }, input);
    const extra = BINARY_FIELDS.filter((f) => input[f] !== undefined);
    if (extra.length) throw bad(`${extra.join(", ")} are for an uploaded file — this is a ${kind} artifact; pass content, old_str and new_str, or size_bytes and sha256`);
    let edit: { content: string; summary: string } | { old_str: string; new_str: string; summary: string };
    if (input.content !== undefined) {
      if (input.old_str !== undefined || input.new_str !== undefined) throw bad("give content OR old_str and new_str, not both");
      edit = { content: input.content, summary: input.summary };
    } else if (input.old_str !== undefined && input.new_str !== undefined) {
      if (input.old_str === "") throw bad("old_str must not be empty");
      edit = { old_str: input.old_str, new_str: input.new_str, summary: input.summary };
    } else {
      throw bad("give content, or old_str and new_str (old_str must occur exactly once in the latest version)");
    }
    const r = await addTextVersion(ctx.tenant, input.slug, edit, ctx.handle);
    return {
      id: r.page.id, slug: r.page.slug, url: pageUrl(ctx, r.page.slug), version: r.version_no, unchanged: r.unchanged,
      warnings: artifactWarnings(r.page.content),
    };
  }
  if (!isBinaryKind(kind)) throw bad("unknown kind");
  if (hasText) throw bad(`this is a ${kind} artifact — upload a new file with size_bytes and sha256 (or content_base64), not text`);
  const inline = input.content_base64 !== undefined ? await inlineBytes(ctx, input) : null;
  if (!inline && (input.size_bytes === undefined || input.sha256 === undefined)) throw bad(`a new ${kind} version needs size_bytes and sha256, or content_base64`);
  const t = await mintUploadToken(ctx.tenant, {
    slug: input.slug, kind, size_bytes: inline ? inline.size_bytes : input.size_bytes!, sha256: inline ? inline.sha256 : input.sha256!,
    content_type: input.content_type, filename: input.filename, summary: input.summary,
  }, ctx.handle);
  if (inline) {
    const r = await consumeUploadToken(ctx.tenant, inline.bucket, t.token, streamOf(inline.bytes));
    return { id: r.page.id, slug: r.page.slug, url: pageUrl(ctx, r.page.slug), version: r.version_no, unchanged: r.unchanged, warnings: [] };
  }
  return { id: t.id, slug: t.slug, url: pageUrl(ctx, t.slug), upload_url: absolute(ctx, t.upload_url), expires_at: t.expires_at, warnings: [] };
}

// ── artifact_get ─────────────────────────────────────────────────────────────

export type AgentGetResult = ArtifactDetailDTO & {
  url: string;
  warnings: string[];
  /** Absolute, signed, reusable for 5 minutes: a plain GET (no header) returns the exact stored bytes of THIS version. */
  download_url: string | null;
  download_expires_at: string | null;
  /** The name the download's Content-Disposition carries: the stored filename, else `<slug>-v<n>.<ext>`. */
  download_filename: string;
  /** SHA-256 (hex) of THIS version's bytes — what the download must hash to. */
  sha256: string;
  /**
   * true when a text version over ARTIFACT_INLINE_MAX came back with `content: null` because
   * `include_content` was not true — fetch `download_url` instead. false on every other result.
   */
  content_omitted: boolean;
};

/**
 * `slug`, `slug@v3` or `slug/v3`; an explicit `version` must agree with an embedded one.
 * Adds (Track F) a signed `download_url` for EVERY kind, and the requested version's
 * `sha256` + `size_bytes` at the top level so the agent can verify what it downloaded.
 * NOTE: top-level `size_bytes` is the REQUESTED version's here (the library DTO's is the
 * latest's) — identical unless an older version was asked for.
 * A text version over ARTIFACT_INLINE_MAX bytes is NOT inlined unless `include_content: true`
 * (`content: null`, `content_omitted: true`): a tool result lands whole in the agent's context,
 * and the file is one `download_url` away. `warnings` are computed over the full text either way.
 */
export async function agentArtifactGet(
  ctx: ArtifactAgentCtx,
  input: { slug: string; version?: number; include_content?: boolean },
): Promise<AgentGetResult> {
  const parsed = parseSlugVersion(String(input.slug ?? "").trim());
  if (!parsed) throw new ArtifactError("not_found", "not_found");
  if (input.version !== undefined && parsed.version !== null && input.version !== parsed.version) {
    throw bad(`the slug names v${parsed.version} but version is ${input.version}`);
  }
  const d = await getPage(ctx.tenant, parsed.slug, input.version ?? parsed.version, ctx.handle);
  const v = d.version;
  const filename = await versionFilename(ctx.tenant, d.id, v.version_no);
  const omit = isTextKind(d.kind) && typeof d.content === "string" && v.size_bytes > ARTIFACT_INLINE_MAX && input.include_content !== true;
  const dl = ctx.downloadSecret
    ? await mintDownloadToken(ctx.downloadSecret, { handle: ctx.handle, org_id: ctx.tenant.orgId, page_id: d.id, version_no: v.version_no })
    : null;
  return {
    ...d,
    content: omit ? null : d.content,
    content_omitted: omit,
    size_bytes: v.size_bytes,
    sha256: v.sha256,
    raw_url: rawUrl(ctx, d.raw_url),
    url: pageUrl(ctx, d.slug),
    download_url: dl ? absolute(ctx, `/api/artifacts/download/${dl.token}`) : null,
    download_expires_at: dl ? dl.expires_at : null,
    download_filename: downloadFilename({ slug: d.slug, version_no: v.version_no, kind: d.kind, content_type: v.content_type, filename }),
    warnings: artifactWarnings(d.content),
  };
}

/** Whether artifact_get's `include_file` put the file in the result, or why not. */
export type ArtifactFileState = "included" | "text" | "too_large" | "unavailable";
export type ArtifactFileBlock =
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource"; resource: { uri: string; mimeType: string; blob: string } };

/**
 * The bytes of the version `d` describes, as MCP content — for a client that cannot fetch
 * `download_url`. An image the model can look at is an `image` block; a PDF or any other file an
 * embedded `resource`. A text kind has its `content` already (`text`); a file over
 * ARTIFACT_INLINE_BINARY_MAX is not read at all (`too_large`). Read through the repository with the
 * caller as viewer, exactly as the signed download re-checks it.
 */
export async function agentArtifactFile(ctx: ArtifactAgentCtx, d: AgentGetResult): Promise<{ state: ArtifactFileState; block: ArtifactFileBlock | null }> {
  if (!isBinaryKind(d.kind)) return { state: "text", block: null };
  if (!ctx.bucket) return { state: "unavailable", block: null };
  if (d.size_bytes > ARTIFACT_INLINE_BINARY_MAX) return { state: "too_large", block: null };
  const raw = await readRawByPageId(ctx.tenant, ctx.bucket, d.id, d.version.version_no, ctx.handle);
  if (!raw.object) return { state: "unavailable", block: null };
  const data = toBase64(new Uint8Array(await raw.object.arrayBuffer()));
  const mimeType = raw.content_type || "application/octet-stream";
  const image = (ARTIFACT_IMAGE_TYPES as readonly string[]).includes(mimeType);
  return { state: "included", block: image ? { type: "image", data, mimeType } : { type: "resource", resource: { uri: d.url, mimeType, blob: data } } };
}

// ── artifact_list ────────────────────────────────────────────────────────────

export interface AgentListInput {
  q?: string;
  kind?: string;
  area?: string;
  author?: string;
  status?: string;
  ticket?: string | number;
  sprint?: string | number;
  limit?: number;
}

export interface AgentListItem {
  slug: string;
  title: string;
  kind: ArtifactKind;
  status: ArtifactStatus;
  version: number;
  updated_at: string;
  url: string;
  area: string;
  author: string;
  visibility: ArtifactVisibility;
}

export const ARTIFACT_LIST_DEFAULT = 25;
export const ARTIFACT_LIST_MAX = 100;

/**
 * The pages `ctx.handle` can see, newest first — the repository's `listPages` (the SAME
 * filters and visibility rule as the web library), cut to `limit`. `total` is the full
 * count, `truncated` whether anything was cut. (Track F, 2026-09-24.)
 */
export async function agentArtifactList(
  ctx: ArtifactAgentCtx, input: AgentListInput = {}
): Promise<{ artifacts: AgentListItem[]; total: number; truncated: boolean }> {
  const str = (x: string | number | undefined): string | undefined => (x === undefined ? undefined : String(x));
  const pages = await listPages(ctx.tenant, {
    q: input.q, kind: input.kind, area: input.area, author: input.author, status: input.status,
    ticket: str(input.ticket), sprint: str(input.sprint),
  }, ctx.handle);
  const limit = Math.min(Math.max(1, Math.trunc(input.limit ?? ARTIFACT_LIST_DEFAULT)), ARTIFACT_LIST_MAX);
  const artifacts = pages.slice(0, limit).map((p) => ({
    slug: p.slug, title: p.title, kind: p.kind, status: p.status, version: p.current_version, updated_at: p.updated_at,
    url: pageUrl(ctx, p.slug), area: p.area, author: p.author_id, visibility: p.visibility,
  }));
  return { artifacts, total: pages.length, truncated: pages.length > limit };
}

// ── reads other tools borrow ─────────────────────────────────────────────────

export interface TicketArtifactRef { slug: string; title: string; kind: ArtifactKind; status: ArtifactStatus; version: number }

/** The pages linked to a ticket that `handle` can see (private ones only to their author). */
export async function artifactsForTicket(tenant: TenantContext, ticketId: number, handle: string): Promise<TicketArtifactRef[]> {
  const pages = await listPages(tenant, { ticket: String(ticketId) }, handle);
  return pages.map((p) => ({ slug: p.slug, title: p.title, kind: p.kind, status: p.status, version: p.current_version }));
}

// ── record_session / /ingest: artifact_links ─────────────────────────────────

export interface ArtifactLinkRequest { slug: string; target_type: ArtifactLinkType; target_ref: string }
export type ArtifactLinkOutcome = ArtifactLinkRequest & (
  | { outcome: "linked" }
  | { outcome: "not_found" }
  | { outcome: "error"; error: string }
);

/**
 * Apply a batch's `artifact_links` AFTER the batch was reconciled. Each is a DIRECT
 * authored write through the repository's `addLink` under `handle` (the same read
 * check as the web: a page the caller cannot see is `not_found`) — not an ingested
 * item, so no ledger: `addLink` is idempotent, which is what makes a replay safe.
 * One failure never stops the rest.
 */
export async function applyArtifactLinks(tenant: TenantContext, links: readonly ArtifactLinkRequest[], handle: string): Promise<ArtifactLinkOutcome[]> {
  const out: ArtifactLinkOutcome[] = [];
  for (const l of links) {
    const base = { slug: l.slug, target_type: l.target_type, target_ref: l.target_ref };
    try {
      await addLink(tenant, l.slug, { target_type: l.target_type, target_ref: l.target_ref }, handle);
      out.push({ ...base, outcome: "linked" });
    } catch (e) {
      if (e instanceof ArtifactError && e.code === "not_found") out.push({ ...base, outcome: "not_found" });
      else out.push({ ...base, outcome: "error", error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
