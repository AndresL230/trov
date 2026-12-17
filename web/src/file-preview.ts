// An Artifacts `file` shown in the viewer (text, JSON, CSV / TSV, an Excel workbook, a Word document), drawn
// post-paint like the Mermaid and PDF-card passes (artifacts-state.ts): the viewer's paint only READS the cache below —
// a version it has never shown paints a box with `data-art-file="<kind>|<raw url>"` and "Loading the file…", and
// `renderPendingFilePreviews` (main.ts calls it after every paint) fetches the numbered raw URL, hands the bytes to the
// kind's renderer and fills every box showing that key. The result is kept in a small LRU keyed by kind + raw URL
// (org + slug + version: a version's bytes never change), so a rerender inlines it at once; a file that can't be shown
// is remembered with its sentence.
// One file at a time. Nothing here is reached on a render path but the cache read (CLAUDE.md invariant 7).
//
// The extension point: a new kind (a spreadsheet, a document) is a `FilePreviewKind` in shared/file-preview-core.ts
// (when a file is one, its byte cap) plus ONE entry in `FILE_RENDERERS` below — bytes in, HTML out, every string of
// the file through `esc` / `attr`. A heavy parser is a dynamic `import()` inside its renderer (its own chunk, as
// pdf.js is), so the main bundle never carries it. The fetch, the cache, the placeholder, the failure and the
// one-at-a-time queue are shared.
//
// The office kinds: a workbook (.xlsx) is read by `read-excel-file` (its `universal-single-thread` entry: no worker,
// so no `blob:` URL) into values, each sheet drawn by the same escaped table as a CSV — stacked, titled by name, the
// rows cap shared among them. A Word document (.docx) is converted to HTML by `mammoth` and that HTML goes through
// the app's ONE sanitizer config (markdown-lib.ts `SANITIZE`, the Markdown chunk's DOMPurify) before it is kept —
// fail-closed: with no DOMPurify, nothing is shown. Both are pinned to exact versions, each its own chunk; both
// parse on the main thread, so a file is refused UNPARSED when its zip says it inflates past `FILE_PREVIEW_UNZIP_MAX`.

import { esc, attr } from "./ui";
import { apiFetch } from "./api";
import { createLru } from "./lru";
import { loadMarkdownLib, type MarkdownLibModule } from "./markdown-load";
import {
  FILE_PREVIEW_FETCH_MAX, FILE_PREVIEW_TEXT_MAX, FILE_PREVIEW_ROWS_MAX, FILE_PREVIEW_COLS_MAX, FILE_PREVIEW_SHEETS_MAX,
  FILE_PREVIEW_UNZIP_MAX,
  decodeFileText, capText, prettyJson, parseDelimited, sniffDelimiter, isCompoundFile, zipInflatedSize, sheetCellText,
  sheetRowsEach,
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
export const FILE_PREVIEW_LOCKED = "This file is password-protected or in an older Office format, so it can't be shown here. Download it to open it.";
export const FILE_PREVIEW_DAMAGED = "This file couldn't be read. It may be damaged. Download it to open it.";
export const FILE_PREVIEW_HUGE = `This file unpacks to more than ${FILE_PREVIEW_UNZIP_MAX / (1024 * 1024)} MB, so it isn't shown here. Download it to open it.`;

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

/** Rows as a table: the first row is the header; at most `maxBody` rows under it and `FILE_PREVIEW_COLS_MAX`
 *  columns, then a sentence saying what was left out. `total` counts every row the file has (the header too),
 *  `width` the most cells any row has. The one table a CSV and a workbook's sheet are drawn with. */
export function rowsTableHtml(rows: string[][], total: number, width: number, maxBody = FILE_PREVIEW_ROWS_MAX): string {
  if (!rows.length) return emptyNote;
  const cols = Math.min(width, FILE_PREVIEW_COLS_MAX);
  const cells = (r: string[], tag: "th" | "td") =>
    Array.from({ length: cols }, (_, i) => `<${tag}>${esc(r[i] ?? "")}</${tag}>`).join("");
  const head = rows[0];
  const body = rows.slice(1, 1 + maxBody);
  const bodyTotal = total - 1;
  const cutRows = bodyTotal > body.length;
  const cutCols = width > cols;
  const parts: string[] = [];
  if (cutRows) parts.push(`the first ${fmtN(body.length)} of ${fmtN(bodyTotal)} rows`);
  if (cutCols) parts.push(`${cutRows ? "" : "the first "}${fmtN(cols)} of ${fmtN(width)} columns`);
  const note = parts.length ? fileNote(`Showing ${parts.join(" and ")}. Download the file for the rest.`) : "";
  return `<div class="art-ftable-wrap"><table class="art-ftable"><thead><tr>${cells(head, "th")}</tr></thead><tbody>${body.map((r) => `<tr>${cells(r, "td")}</tr>`).join("")}</tbody></table></div>${note}`;
}

/** Delimited text as a table (`rowsTableHtml`). */
export function tablePreviewHtml(text: string, delim: string): string {
  const { rows, total, width } = parseDelimited(text, delim, FILE_PREVIEW_ROWS_MAX + 1);
  return rowsTableHtml(rows, total, width);
}

// ── office files ────────────────────────────────────────────────────────────

/** One sheet of a workbook, as the reader gives it: its name and its rows of cell values. */
export interface WorkbookSheet { sheet: string; data: readonly (readonly unknown[])[] }

/** A workbook's sheets as tables: one sheet is its table alone; several are stacked, each under its name, the rows
 *  cap shared among them (`sheetRowsEach`), and at most `FILE_PREVIEW_SHEETS_MAX` of them. Every cell and name is
 *  escaped — the reader gives values, never markup. */
export function workbookHtml(sheets: readonly WorkbookSheet[]): string {
  if (!sheets.length) return emptyNote;
  const each = sheetRowsEach(sheets.length);
  const table = (s: WorkbookSheet): string => {
    // Trailing empty rows are not rows (an edited sheet often keeps a few).
    let end = s.data.length;
    while (end > 0 && s.data[end - 1].every((c) => sheetCellText(c) === "")) end--;
    let width = 0;
    for (let i = 0; i < end; i++) if (s.data[i].length > width) width = s.data[i].length;
    const rows = s.data.slice(0, Math.min(end, each + 1)).map((r) => r.slice(0, FILE_PREVIEW_COLS_MAX).map(sheetCellText));
    return rows.length ? rowsTableHtml(rows, end, width, each) : fileAlone("This sheet is empty.");
  };
  if (sheets.length === 1) return table(sheets[0]);
  const shown = sheets.slice(0, FILE_PREVIEW_SHEETS_MAX);
  const more = sheets.length > shown.length
    ? fileNote(`Showing the first ${fmtN(shown.length)} of ${fmtN(sheets.length)} sheets. Download the file for the rest.`)
    : "";
  return shown.map((s) => `<section class="art-fsheet"><h3 class="art-fsheet-name">${esc(s.sheet)}</h3>${table(s)}</section>`).join("") + more;
}

/** Refuse an office file before any parser sees it: an encrypted package (or a legacy binary under a new name), a
 *  file that is not a zip, a zip that says it inflates past the cap. */
function officeGate(bytes: ArrayBuffer, include?: (name: string) => boolean): void {
  const u8 = new Uint8Array(bytes);
  if (isCompoundFile(u8)) throw new FilePreviewError(FILE_PREVIEW_LOCKED);
  const inflated = zipInflatedSize(u8, include);
  if (inflated === null) throw new FilePreviewError(FILE_PREVIEW_DAMAGED);
  if (inflated > FILE_PREVIEW_UNZIP_MAX) throw new FilePreviewError(FILE_PREVIEW_HUGE);
}

/** The workbook reader: `read-excel-file` (xlsx-lib.ts, its own chunk). */
export type ReadWorkbook = (bytes: ArrayBuffer) => Promise<WorkbookSheet[]>;
const readWorkbook: ReadWorkbook = async (bytes) => (await import("./xlsx-lib")).readWorkbookSheets(bytes);

/** A .xlsx's bytes → its sheets as tables. Exported (with its reader) for the tests. */
export async function xlsxPreviewHtml(bytes: ArrayBuffer, read: ReadWorkbook = readWorkbook): Promise<string> {
  // Only the parts the reader unzips (fflate, which allocates what an entry declares): its XML.
  officeGate(bytes, (n) => n.endsWith(".xml") || n.endsWith(".xml.rels"));
  let sheets: WorkbookSheet[];
  try { sheets = await read(bytes); } catch { throw new FilePreviewError(FILE_PREVIEW_DAMAGED); }
  return workbookHtml(sheets);
}

/** The Word converter: `mammoth` (docx-lib.ts, its own chunk) — bytes → HTML, UNSANITIZED. */
export type ConvertDocx = (bytes: ArrayBuffer) => Promise<string>;
const convertDocx: ConvertDocx = async (bytes) => (await import("./docx-lib")).docxToHtml(bytes);

type Sanitizer = Pick<MarkdownLibModule, "DOMPurify" | "SANITIZE">;

/** Sanitized HTML laid out for the viewer, in a detached `<template>` (browser-only; the markup is already clean):
 *  a table scrolls sideways in the prose's table wrap, a link to elsewhere opens in a new tab, and an in-document
 *  link (`#…`, a footnote or a bookmark) loses its target — the app's router owns the hash. */
function docxLayout(clean: string): string {
  if (typeof document === "undefined") return clean;
  const tpl = document.createElement("template");
  tpl.innerHTML = clean;
  tpl.content.querySelectorAll("table").forEach((t) => {
    const wrap = document.createElement("div");
    wrap.className = "cnpy-md-tablewrap";
    t.replaceWith(wrap);
    wrap.appendChild(t);
  });
  tpl.content.querySelectorAll("a[href]").forEach((a) => {
    if ((a.getAttribute("href") ?? "").startsWith("#")) { a.removeAttribute("href"); return; }
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
  });
  return tpl.innerHTML;
}

/** A .docx's bytes → its text as sanitized HTML in the prose style. Exported (with its converter and sanitizer) for
 *  the tests. Fail-closed: a DOMPurify that can't run (no DOM) shows nothing rather than unsanitized markup. */
export async function docxPreviewHtml(
  bytes: ArrayBuffer, convert: ConvertDocx = convertDocx, sanitizer: () => Promise<Sanitizer> = loadMarkdownLib,
): Promise<string> {
  officeGate(bytes);
  let html: string;
  try { html = await convert(bytes); } catch { throw new FilePreviewError(FILE_PREVIEW_DAMAGED); }
  const lib = await sanitizer();
  if (!lib.DOMPurify.isSupported) throw new FilePreviewError(FILE_PREVIEW_FAILED);
  const clean = String(lib.DOMPurify.sanitize(html, lib.SANITIZE));
  if (!clean.trim()) return emptyNote;
  return `<div class="art-fdoc"><div class="cnpy-md">${docxLayout(clean)}</div></div>`;
}

/** The renderer for each kind. A new kind needs its entry here (the Record makes the compiler ask). */
export const FILE_RENDERERS: Record<FilePreviewKind, FileRenderer> = {
  text: (b) => textPreviewHtml(textOf(b)),
  json: (b) => { const t = textOf(b); return textPreviewHtml(prettyJson(t) ?? t); },
  csv: (b) => { const t = textOf(b); return tablePreviewHtml(t, sniffDelimiter(t)); },
  tsv: (b) => tablePreviewHtml(textOf(b), "\t"),
  xlsx: (b) => xlsxPreviewHtml(b),
  docx: (b) => docxPreviewHtml(b),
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
