// An Artifacts `file` shown in the viewer (text, JSON, CSV / TSV), drawn post-paint like the Mermaid and PDF-card
// passes (artifacts-state.ts): the viewer's paint only READS the cache below — a version it has never shown paints a
// box with `data-art-file="<kind>|<raw url>"` and "Loading the file…", and `renderPendingFilePreviews` (main.ts
// calls it after every paint) fetches the numbered raw URL, hands the bytes to the kind's renderer and fills every box
// showing that key. The result is kept in a small LRU keyed by kind + raw URL (org + slug + version: a version's
// bytes never change), so a rerender inlines it at once; a file that can't be shown is remembered with its sentence.
// One file at a time. Nothing here is reached on a render path but the cache read (CLAUDE.md invariant 7).
//
// The extension point: a new kind (a spreadsheet, a document) is a `FilePreviewKind` in shared/file-preview-core.ts
// (when a file is one, its byte cap) plus ONE entry in `FILE_RENDERERS` below — bytes in, HTML out, every string of
// the file through `esc` / `attr`. A heavy parser is a dynamic `import()` inside its renderer (its own chunk, as
// pdf.js is), so the main bundle never carries it. The fetch, the cache, the placeholder, the failure and the
// one-at-a-time queue are shared.

import { esc, attr } from "./ui";
import { apiFetch } from "./api";
import { createLru } from "./lru";
import {
  FILE_PREVIEW_FETCH_MAX, FILE_PREVIEW_TEXT_MAX, FILE_PREVIEW_ROWS_MAX, FILE_PREVIEW_COLS_MAX,
  decodeFileText, capText, prettyJson, parseDelimited, sniffDelimiter,
  type FilePreviewKind,
} from "@shared/file-preview-core";

/** Thrown by a renderer to say, in a sentence, why the file can't be shown here. */
export class FilePreviewError extends Error {}

/** One renderer: a file's bytes → the preview's HTML. Every string that came from the file goes through `esc` /
 *  `attr`. Throw a `FilePreviewError` to say why it can't be shown; anything else reads `FILE_PREVIEW_FAILED`. */
export type FileRenderer = (bytes: ArrayBuffer) => string | Promise<string>;

export const FILE_PREVIEW_FAILED = "Couldn't show this file here. Download it to open it.";
export const FILE_PREVIEW_BINARY = "This file doesn't look like text, so it can't be shown here. Download it to open it.";
export const FILE_PREVIEW_LOADING = "Loading the file…";

const fmtN = (n: number): string => n.toLocaleString("en-US");
/** A sentence under (or instead of) a preview. */
export const fileNote = (text: string): string =>
  `<div style="padding:10px 14px;border-top:1px solid var(--border);font-size:12.5px;color:var(--fg-55)">${esc(text)}</div>`;
/** A sentence that stands in for the preview (empty, or can't be shown). */
export const fileAlone = (text: string): string =>
  `<div style="padding:28px 20px;font-size:12.5px;color:var(--fg-55);text-align:center">${esc(text)}</div>`;
const emptyNote = fileAlone("This file is empty.");

function textOf(bytes: ArrayBuffer): string {
  const text = decodeFileText(bytes);
  if (text === null) throw new FilePreviewError(FILE_PREVIEW_BINARY);
  return text;
}

/** Text, escaped, in a monospace block: the first `FILE_PREVIEW_TEXT_MAX` characters, then a sentence when cut. */
export function textPreviewHtml(text: string): string {
  if (!text) return emptyNote;
  const { text: shown, cut } = capText(text, FILE_PREVIEW_TEXT_MAX);
  return `<pre class="art-fpre">${esc(shown)}</pre>${cut ? fileNote("Showing the start of this file (about 1 MB). Download it for the rest.") : ""}`;
}

/** Rows as a table: the first row is the header; at most `FILE_PREVIEW_ROWS_MAX` rows under it and
 *  `FILE_PREVIEW_COLS_MAX` columns, then a sentence saying what was left out. */
export function tablePreviewHtml(text: string, delim: string): string {
  const { rows, total, width } = parseDelimited(text, delim, FILE_PREVIEW_ROWS_MAX + 1);
  if (!rows.length) return emptyNote;
  const cols = Math.min(width, FILE_PREVIEW_COLS_MAX);
  const cells = (r: string[], tag: "th" | "td") =>
    Array.from({ length: cols }, (_, i) => `<${tag}>${esc(r[i] ?? "")}</${tag}>`).join("");
  const [head, ...body] = rows;
  const bodyTotal = total - 1;
  const cutRows = bodyTotal > body.length;
  const cutCols = width > cols;
  const parts: string[] = [];
  if (cutRows) parts.push(`the first ${fmtN(body.length)} of ${fmtN(bodyTotal)} rows`);
  if (cutCols) parts.push(`${cutRows ? "" : "the first "}${fmtN(cols)} of ${fmtN(width)} columns`);
  const note = parts.length ? fileNote(`Showing ${parts.join(" and ")}. Download the file for the rest.`) : "";
  return `<div class="art-ftable-wrap"><table class="art-ftable"><thead><tr>${cells(head, "th")}</tr></thead><tbody>${body.map((r) => `<tr>${cells(r, "td")}</tr>`).join("")}</tbody></table></div>${note}`;
}

/** The renderer for each kind. A new kind needs its entry here (the Record makes the compiler ask). */
export const FILE_RENDERERS: Record<FilePreviewKind, FileRenderer> = {
  text: (b) => textPreviewHtml(textOf(b)),
  json: (b) => { const t = textOf(b); return textPreviewHtml(prettyJson(t) ?? t); },
  csv: (b) => { const t = textOf(b); return tablePreviewHtml(t, sniffDelimiter(t)); },
  tsv: (b) => tablePreviewHtml(textOf(b), "\t"),
};

// ── the cache and the post-paint pass ────────────────────────────────────────

/** Drawn previews, keyed `<kind>|<raw url>`. Small: a preview can be a megabyte of markup. */
export const filePreviews = createLru<string>(8);
/** Files that can't be shown, keyed the same, with the sentence that says so. */
export const filePreviewFailed = new Map<string, string>();
const queued = new Set<string>();
const queue: string[] = [];
let busy = false;

export const filePreviewKey = (kind: FilePreviewKind, raw: string): string => `${kind}|${raw}`;

const BOX = "background:var(--bg)";
const WAIT = "display:grid;place-items:center;min-height:200px;padding:24px;background:var(--bg);color:var(--fg-40);font-size:12.5px";

/** The viewer's preview box for one version: the drawn preview from the cache, its failure sentence, or the
 *  placeholder the post-paint pass fills. Never fetches. */
export function filePreviewBox(kind: FilePreviewKind, raw: string): string {
  const key = filePreviewKey(kind, raw);
  const done = filePreviews.get(key);
  if (done !== undefined) return `<div class="art-fprev" style="${BOX}">${done}</div>`;
  const failed = filePreviewFailed.get(key);
  if (failed !== undefined) return `<div class="art-fprev" style="${BOX}">${fileAlone(failed)}</div>`;
  return `<div class="art-fprev" data-art-file="${attr(key)}" style="${WAIT}">${esc(FILE_PREVIEW_LOADING)}</div>`;
}

/** Queue every file box a paint left waiting. Browser-only; never throws. */
export function renderPendingFilePreviews(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-art-file]"))) {
    const key = el.dataset.artFile ?? "";
    if (!key || filePreviews.get(key) !== undefined || filePreviewFailed.has(key) || queued.has(key)) continue;
    queued.add(key);
    queue.push(key);
  }
  void drain();
}

/** Every box showing `key`, found now (a rerender may have replaced the one that asked), given its final markup. */
function fill(key: string, inner: string): void {
  for (const b of Array.from(document.querySelectorAll<HTMLElement>(`[data-art-file="${key.replace(/["\\]/g, "\\$&")}"]`))) {
    b.removeAttribute("data-art-file");
    b.setAttribute("style", BOX);
    b.innerHTML = inner;
  }
}

/** Fetch one file and draw it: the shared half of every renderer. Exported for the tests. */
export async function drawFilePreview(key: string, fetchImpl: (url: string) => Promise<Response> = apiFetch): Promise<void> {
  const bar = key.indexOf("|");
  const kind = key.slice(0, bar) as FilePreviewKind;
  const raw = key.slice(bar + 1);
  const render = FILE_RENDERERS[kind];
  try {
    if (!render) throw new FilePreviewError(FILE_PREVIEW_FAILED);
    const res = await fetchImpl(raw);
    if (!res.ok) throw new Error(String(res.status));
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > FILE_PREVIEW_FETCH_MAX[kind]) throw new FilePreviewError(FILE_PREVIEW_FAILED);
    const html = await render(bytes);
    filePreviews.set(key, html);
    if (typeof document !== "undefined") fill(key, html);
  } catch (e) {
    const why = e instanceof FilePreviewError && e.message ? e.message : FILE_PREVIEW_FAILED;
    filePreviewFailed.set(key, why);
    if (typeof document !== "undefined") fill(key, fileAlone(why));
  }
}

async function drain(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      try { await drawFilePreview(key); } finally { queued.delete(key); }
    }
  } finally {
    busy = false;
  }
}
