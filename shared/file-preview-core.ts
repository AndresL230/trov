// What an Artifacts `file` can be shown as in the viewer, and the pure parts of showing it (zod-free: the SPA
// imports it as values). The viewer (web/src/artifacts.ts) asks `filePreviewFor` whether a version has a preview;
// the post-paint pass (web/src/file-preview.ts) fetches the bytes once and hands them to the renderer for that
// kind. Text-like files only, today: shown as ESCAPED text (never as markup) or, for CSV / TSV, as a table.
//
// To add a kind (a spreadsheet, a document): add it to `FilePreviewKind`, say when a file is one (`TYPE_KIND` /
// `EXT_KIND`), give it a byte cap in `FILE_PREVIEW_FETCH_MAX`, and register its renderer in web/src/file-preview.ts.

/** How a file is shown in the viewer. */
export type FilePreviewKind = "text" | "json" | "csv" | "tsv";

const MB = 1024 * 1024;
/** The most bytes the viewer fetches to preview a file of each kind; a bigger file is the download card alone. */
export const FILE_PREVIEW_FETCH_MAX: Record<FilePreviewKind, number> = { text: 2 * MB, json: 2 * MB, csv: 2 * MB, tsv: 2 * MB };
/** The most characters of text shown (about 1 MB); the rest is for the download. */
export const FILE_PREVIEW_TEXT_MAX = 1_000_000;
/** The most rows (after the header) and columns a table shows. */
export const FILE_PREVIEW_ROWS_MAX = 1000;
export const FILE_PREVIEW_COLS_MAX = 60;

/** The stored content types that are text (the server's `FILE_TYPES` allowlist keeps these four). */
const TYPE_KIND: Record<string, FilePreviewKind> = {
  "text/plain": "text", "text/markdown": "text", "text/csv": "csv", "text/tab-separated-values": "tsv", "application/json": "json",
};
/** A file stored as application/octet-stream (or plain text) is known by its name's extension. Every one of
 *  these is shown as escaped text — html, svg and xml included: never as markup. */
const EXT_KIND: Record<string, FilePreviewKind> = {
  csv: "csv", tsv: "tsv", tab: "tsv", json: "json", geojson: "json", webmanifest: "json",
  ...Object.fromEntries([
    "txt", "text", "log", "out", "err", "md", "markdown", "mdx", "rst", "adoc", "org", "tex",
    "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "env", "editorconfig", "gitignore", "dockerignore", "jsonl", "ndjson",
    "xml", "html", "htm", "svg", "css", "scss", "sass", "less",
    "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte",
    "py", "rb", "go", "rs", "java", "kt", "kts", "scala", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "php", "pl", "lua", "r", "dart", "ex", "exs", "erl", "hs", "clj", "elm", "zig", "nim",
    "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "sql", "graphql", "gql", "proto", "tf", "hcl", "nix",
    "diff", "patch", "dockerfile", "makefile", "gradle", "lock",
  ].map((e) => [e, "text" as FilePreviewKind])),
};

/** A filename's extension, lowercased, without the dot ("" when none). `Dockerfile` / `Makefile` count as theirs. */
export function fileExtension(name: string | null | undefined): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return /^(dockerfile|makefile)$/i.test(base) ? base.toLowerCase() : "";
  return base.slice(dot + 1).toLowerCase();
}

/** How a file with this stored type and name is shown, or null (the download card alone). */
export function filePreviewKind(contentType: string | null | undefined, filename: string | null | undefined): FilePreviewKind | null {
  const base = (contentType ?? "").split(";")[0].trim().toLowerCase();
  const byExt = EXT_KIND[fileExtension(filename)] ?? null;
  // Plain text that is really a table or JSON by its name (Ask keeps its text attachments as text/plain).
  if (base === "text/plain") return byExt ?? "text";
  if (base === "text/csv") return byExt === "tsv" ? "tsv" : "csv";
  const typed = TYPE_KIND[base];
  if (typed) return typed;
  if (base.startsWith("text/")) return byExt ?? "text";
  if (base === "" || base === "application/octet-stream") return byExt;
  return null;
}

/** The preview a version gets: its kind when it is text-like and small enough to fetch, else null. */
export function filePreviewFor(v: { content_type: string | null | undefined; filename: string | null | undefined; size_bytes: number }): FilePreviewKind | null {
  const kind = filePreviewKind(v.content_type, v.filename);
  if (!kind || !(v.size_bytes >= 0) || v.size_bytes > FILE_PREVIEW_FETCH_MAX[kind]) return null;
  return kind;
}

// ── bytes → text ────────────────────────────────────────────────────────────────

/** Whether bytes look binary: a NUL in the first 8 KB (UTF-16 counts — it is not UTF-8 text). */
export function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8192);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

/** The bytes as UTF-8 text (a byte-order mark dropped, bad sequences as U+FFFD), or null when they look binary. */
export function decodeFileText(buf: ArrayBuffer | Uint8Array): string | null {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (looksBinary(bytes)) return null;
  return new TextDecoder("utf-8", { fatal: false, ignoreBOM: false }).decode(bytes);
}

/** At most `max` characters of `text`, ending at a line break when one is near the cut, never inside a surrogate pair. */
export function capText(text: string, max = FILE_PREVIEW_TEXT_MAX): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  const nl = text.lastIndexOf("\n", end - 1);
  if (nl > 0 && end - nl < 4096) end = nl + 1;
  return { text: text.slice(0, end), cut: true };
}

/** JSON laid out two spaces deep, or null when `text` is not JSON. Re-indents the text itself rather than
 *  re-serializing a parse, so every number, escape and key order is shown exactly as written (a parse would
 *  round 64-bit ids). */
export function prettyJson(text: string): string | null {
  try { JSON.parse(text); } catch { return null; }
  const out: string[] = [];
  const pad = (d: number) => "\n" + "  ".repeat(d);
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      // A string, copied whole (its escapes included).
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out.push(text.slice(i, j + 1));
      i = j;
    } else if (c === "{" || c === "[") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === (c === "{" ? "}" : "]")) { out.push(c + text[j]); i = j; continue; }
      depth++;
      out.push(c + pad(depth));
    } else if (c === "}" || c === "]") {
      depth--;
      out.push(pad(depth) + c);
    } else if (c === ",") {
      out.push("," + pad(depth));
    } else if (c === ":") {
      out.push(": ");
    } else if (!/\s/.test(c)) {
      out.push(c);
    }
  }
  return out.join("");
}

// ── delimited text → rows ───────────────────────────────────────────────────────

export interface Delimited {
  /** The first `maxRows` records, each its fields (the header is row 0). */
  rows: string[][];
  /** Every record in the text (blank lines are not records). */
  total: number;
  /** The most fields any record has. */
  width: number;
}

/** The delimiter a CSV most likely uses: whichever of comma, semicolon and tab its first line has most of,
 *  outside quotes (comma on a tie or when none). */
export function sniffDelimiter(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (let i = 0; i < text.length && i < 65536; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "\n" || c === "\r")) break;
    else if (!quoted && c in counts) counts[c]++;
  }
  return counts[";"] > counts[","] && counts[";"] >= counts["\t"] ? ";" : counts["\t"] > counts[","] ? "\t" : ",";
}

/**
 * RFC 4180 records: fields split on `delim`, records on CRLF / LF / CR; a field that STARTS with `"` is quoted —
 * it may hold the delimiter and line breaks, and `""` inside it is one `"`. A quote anywhere else is a plain
 * character; text after a closing quote joins the field. An unclosed quote runs to the end. Blank lines are
 * skipped. Only the first `maxRows` records are kept; the rest are counted.
 */
export function parseDelimited(text: string, delim = ",", maxRows = Infinity): Delimited {
  const rows: string[][] = [];
  let total = 0;
  let width = 0;
  let row: string[] = [];
  let field = "";
  let fieldStart = true;
  let rowQuoted = false;
  const endField = () => { row.push(field); field = ""; fieldStart = true; };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0] === "" && !rowQuoted)) {
      total++;
      if (row.length > width) width = row.length;
      if (rows.length < maxRows) rows.push(row);
    }
    row = [];
    rowQuoted = false;
  };
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (fieldStart && c === '"') {
      // A quoted field: to its closing quote, `""` as one quote.
      rowQuoted = true;
      fieldStart = false;
      i++;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q < 0) { field += text.slice(i); i = n; break; }
        field += text.slice(i, q);
        if (text[q + 1] === '"') { field += '"'; i = q + 2; continue; }
        i = q + 1;
        break;
      }
      continue;
    }
    if (c === delim) { endField(); i++; continue; }
    if (c === "\n" || c === "\r") {
      endRow();
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    // A run of plain characters, up to the next delimiter or line break.
    let j = i + 1;
    while (j < n) {
      const d = text[j];
      if (d === delim || d === "\n" || d === "\r") break;
      j++;
    }
    field += text.slice(i, j);
    fieldStart = false;
    i = j;
  }
  if (!fieldStart || field !== "" || row.length > 0) endRow();
  return { rows, total, width };
}
