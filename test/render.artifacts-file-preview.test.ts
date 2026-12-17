/**
 * A text-like Artifacts `file` shown in the viewer (web/src/file-preview.ts): the paint only reads the cache — a
 * version not drawn yet is a placeholder the post-paint pass fills (never a fetch on the render path); once drawn,
 * text is ESCAPED in a monospace block, JSON re-indented, CSV a table; the Download button stays beside it; a file
 * over the cap, or not text, is the download card alone; one that can't be read says so.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../web/src/markdown", () => ({
  renderMarkdown: (b: string) => `<div data-md>${b.length}</div>`,
  renderMarkdownInline: (t: string) => t,
  sanitizeSvg: (s: string) => `<div data-svg-clean>${s.length}</div>`,
}));
import { artifactsView, detailKey, initialArtUi, type ArtProps } from "../web/src/artifacts";
import {
  drawFilePreview, filePreviews, filePreviewFailed, filePreviewKey, FILE_PREVIEW_BINARY, FILE_PREVIEW_FAILED, FILE_PREVIEW_LOADING,
} from "../web/src/file-preview";
import { setApiOrg } from "../web/src/api";
import type { ArtifactDetailDTO, ArtifactVersionDTO } from "@shared/artifacts-core";
import { FILE_PREVIEW_COLS_MAX, FILE_PREVIEW_SHEETS_MAX } from "@shared/file-preview-core";
import {
  workbookHtml, xlsxPreviewHtml, docxPreviewHtml, FILE_PREVIEW_LOCKED, FILE_PREVIEW_DAMAGED, FILE_PREVIEW_HUGE,
} from "../web/src/file-preview";
import { SANITIZE } from "../web/src/markdown-lib";
import { xlsxFile, docxFile, storedZip } from "./helpers/office-files";
import fileListSrc from "../web/src/file-preview.ts?raw";
import xlsxLibSrc from "../web/src/xlsx-lib.ts?raw";
import docxLibSrc from "../web/src/docx-lib.ts?raw";
import { loadWebChunks } from "./helpers/web-chunks";
import mainSrc from "../web/src/main.ts?raw";

loadWebChunks();

beforeEach(() => { setApiOrg("acme"); filePreviews.clear(); filePreviewFailed.clear(); });
afterEach(() => { setApiOrg(null); filePreviews.clear(); filePreviewFailed.clear(); vi.restoreAllMocks(); });

const T0 = "2026-09-20T10:00:00.000Z";
const RAW = (slug: string) => `/api/o/acme/raw/a/${slug}@v1`;

function fileDetail(slug: string, v: { content_type: string; size_bytes?: number; filename?: string | null }): ArtifactDetailDTO {
  const version = {
    version_no: 1, summary: "v1", created_by: "AndresL230", created_at: T0, size_bytes: v.size_bytes ?? 1200,
    content_type: v.content_type, sha256: "ab".repeat(32), filename: v.filename ?? null,
  } as ArtifactVersionDTO;
  return {
    id: 1, slug, title: slug, kind: "file", area: "ui", repo: "", author_id: "AndresL230", status: "published", visibility: "org",
    current_version: 1, updated_at: T0, published_at: T0, size_bytes: version.size_bytes, excerpt: null, ticket_ids: [], sprint_ids: [], tags: [],
    ratified_version: null, ratified_by: null, ratified_at: null, versions: [version], links: [], version, content: null,
    raw_url: `/raw/a/${slug}@v1`,
  };
}
function viewer(d: ArtifactDetailDTO): ArtProps {
  const ui = initialArtUi();
  ui.details[detailKey(d.slug, null)] = { status: "ok", data: d };
  return {
    screen: "artifact", route: { slug: d.slug, v: null, diff: null }, ui, me: "AndresL230", admin: false, persons: [],
    host: "trov.test", theme: "dark", tickets: [], sprints: [],
  };
}
const stub = (body: string | Uint8Array<ArrayBuffer>, status = 200) => vi.fn(async (_url: string) => new Response(body, { status }));

describe("artifacts — a text-like file in the viewer", () => {
  it("paints a placeholder the post-paint pass fills, keeps Download beside it, and fetches nothing while rendering", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const html = artifactsView(viewer(fileDetail("notes", { content_type: "text/plain", filename: "notes.txt" })));
    expect(html).toContain(`data-art-file="text|${RAW("notes")}"`);
    expect(html).toContain(FILE_PREVIEW_LOADING);
    expect(html).toContain('data-act="artDownload"');
    expect(html).toContain("notes.txt");
    expect(fetchSpy).not.toHaveBeenCalled();
    // main.ts runs the pass after every paint, beside the Mermaid and PDF-card passes.
    expect(mainSrc).toContain("renderPendingFilePreviews(mount);");
  });

  it("text: escaped in a monospace block once drawn — never markup", async () => {
    const d = fileDetail("run-log", { content_type: "application/octet-stream", filename: "run.log" });
    const f = stub(`<script>alert(1)</script>\n<img src=x onerror=alert(2)> & done`);
    await drawFilePreview(filePreviewKey("text", RAW("run-log")), f);
    expect(f).toHaveBeenCalledWith(RAW("run-log"));
    const html = artifactsView(viewer(d));
    expect(html).not.toContain("data-art-file=");
    expect(html).toContain('<pre class="art-fpre">&lt;script&gt;alert(1)&lt;/script&gt;\n&lt;img src=x onerror=alert(2)&gt; &amp; done</pre>');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain('data-act="artDownload"');
  });

  it("json: re-indented when it parses, else the text as it is", async () => {
    const d = fileDetail("cfg", { content_type: "application/json" });
    const key = filePreviewKey("json", RAW("cfg"));
    expect(artifactsView(viewer(d))).toContain(`data-art-file="${key}"`);
    await drawFilePreview(key, stub('{"a":[1,2],"b":"<x>"}'));
    expect(artifactsView(viewer(d))).toContain('<pre class="art-fpre">{\n  &quot;a&quot;: [\n    1,\n    2\n  ],\n  &quot;b&quot;: &quot;&lt;x&gt;&quot;\n}</pre>');
    filePreviews.clear();
    await drawFilePreview(key, stub("{broken"));
    expect(artifactsView(viewer(d))).toContain('<pre class="art-fpre">{broken</pre>');
  });

  it("csv: a table, the first row its header, every cell escaped", async () => {
    const d = fileDetail("people", { content_type: "text/csv", filename: "people.csv" });
    await drawFilePreview(filePreviewKey("csv", RAW("people")), stub('name,note\n"Smith, J","says ""<b>hi</b>""\nand leaves"\nLee\n'));
    const html = artifactsView(viewer(d));
    expect(html).toContain('<table class="art-ftable"><thead><tr><th>name</th><th>note</th></tr></thead>');
    expect(html).toContain("<tr><td>Smith, J</td><td>says &quot;&lt;b&gt;hi&lt;/b&gt;&quot;\nand leaves</td></tr>");
    // A short row is padded to the header's width.
    expect(html).toContain("<tr><td>Lee</td><td></td></tr>");
    expect(html).not.toContain("<b>hi");
    expect(html).not.toContain("Showing");
  });

  it("a big table is cut to 1,000 rows and 60 columns, with a sentence saying so", async () => {
    const wide = Array.from({ length: 70 }, (_, i) => `c${i}`).join(",");
    const text = [wide, ...Array.from({ length: 1500 }, (_, i) => String(i))].join("\n");
    const d = fileDetail("big", { content_type: "text/csv" });
    await drawFilePreview(filePreviewKey("csv", RAW("big")), stub(text));
    const html = artifactsView(viewer(d));
    expect(html).toContain("Showing the first 1,000 of 1,500 rows and 60 of 70 columns. Download the file for the rest.");
    expect((html.match(/<th>/g) ?? []).length).toBe(FILE_PREVIEW_COLS_MAX);
    expect((html.match(/<tr>/g) ?? []).length).toBe(1001);
  });

  it("tsv by its name; text/plain that is really a CSV by its name", () => {
    expect(artifactsView(viewer(fileDetail("t", { content_type: "application/octet-stream", filename: "t.tsv" })))).toContain(`data-art-file="tsv|${RAW("t")}"`);
    expect(artifactsView(viewer(fileDetail("c", { content_type: "text/plain", filename: "c.csv" })))).toContain(`data-art-file="csv|${RAW("c")}"`);
  });

  it("over the cap, not text, or an unknown octet-stream: the download card alone", () => {
    for (const d of [
      fileDetail("huge", { content_type: "text/plain", size_bytes: 3 * 1024 * 1024 }),
      fileDetail("bundle", { content_type: "application/zip" }),
      fileDetail("blob", { content_type: "application/octet-stream" }),
      fileDetail("deck", { content_type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", filename: "deck.pptx" }),
      fileDetail("legacy", { content_type: "application/vnd.ms-excel", filename: "old.xls" }),
      fileDetail("legacy-doc", { content_type: "application/octet-stream", filename: "old.doc" }),
      fileDetail("big-sheet", { content_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size_bytes: 11 * 1024 * 1024 }),
    ]) {
      const html = artifactsView(viewer(d));
      expect(html, d.slug).not.toContain("data-art-file=");
      expect(html, d.slug).not.toContain("art-fprev");
      expect(html, d.slug).toContain('data-act="artDownload"');
    }
  });

  it("bytes that look binary, or a refused fetch, say so in a sentence — the Download stays", async () => {
    const d = fileDetail("odd", { content_type: "text/plain" });
    const key = filePreviewKey("text", RAW("odd"));
    await drawFilePreview(key, stub(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x01])));
    let html = artifactsView(viewer(d));
    expect(html).toContain("doesn&#39;t look like text");
    expect(filePreviewFailed.get(key)).toBe(FILE_PREVIEW_BINARY);
    expect(html).not.toContain("data-art-file=");
    expect(html).toContain('data-act="artDownload"');
    filePreviewFailed.clear();
    await drawFilePreview(key, stub("gone", 404));
    html = artifactsView(viewer(d));
    expect(filePreviewFailed.get(key)).toBe(FILE_PREVIEW_FAILED);
    expect(html).toContain("Couldn&#39;t show this file here.");
  });

  it("an empty file says it is empty", async () => {
    const d = fileDetail("empty", { content_type: "text/plain", size_bytes: 0 });
    await drawFilePreview(filePreviewKey("text", RAW("empty")), stub(""));
    expect(artifactsView(viewer(d))).toContain("This file is empty.");
  });
});

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** A sanitizer that records what it was handed and gives back a marked copy: DOMPurify needs a DOM, which this pool
 *  has not (render.review-rendered.test.ts) — so the tests pin WHAT reaches it, and with WHICH config. */
function fakeSanitizer(clean: (html: string) => string = (h) => h) {
  const calls: { html: string; cfg: unknown }[] = [];
  const lib = {
    DOMPurify: { isSupported: true, sanitize: (html: string, cfg: unknown) => { calls.push({ html, cfg }); return clean(html); } },
    SANITIZE,
  };
  return { calls, load: async () => lib as never };
}

describe("artifacts — an Excel workbook in the viewer", () => {
  it("is a preview by its type, or by its name when stored as octet-stream", () => {
    expect(artifactsView(viewer(fileDetail("w", { content_type: XLSX, filename: "w.xlsx" })))).toContain(`data-art-file="xlsx|${RAW("w")}"`);
    expect(artifactsView(viewer(fileDetail("o", { content_type: "application/octet-stream", filename: "o.xlsx" })))).toContain(`data-art-file="xlsx|${RAW("o")}"`);
  });

  it("a real .xlsx: every sheet, under its name, in the CSV's table — cells and names escaped, values formatted", async () => {
    const bytes = xlsxFile({
      "People <&> roles": [["name", "note", "joined", "on"], ["<b>x</b>", 'says "hi"', new Date("2026-03-04T00:00:00Z"), true], ["Lee", 12.5, new Date("2026-03-04T14:05:00Z"), false]],
      "Totals": [["sum"], [42]],
    });
    const d = fileDetail("book", { content_type: XLSX, filename: "book.xlsx" });
    await drawFilePreview(filePreviewKey("xlsx", RAW("book")), stub(new Uint8Array(bytes)));
    expect(filePreviewFailed.size).toBe(0);
    const html = artifactsView(viewer(d));
    expect(html).toContain('<h3 class="art-fsheet-name">People &lt;&amp;&gt; roles</h3>');
    expect(html).toContain('<h3 class="art-fsheet-name">Totals</h3>');
    expect(html).toContain('<table class="art-ftable"><thead><tr><th>name</th><th>note</th><th>joined</th><th>on</th></tr></thead>');
    expect(html).toContain("<tr><td>&lt;b&gt;x&lt;/b&gt;</td><td>says &quot;hi&quot;</td><td>2026-03-04</td><td>TRUE</td></tr>");
    expect(html).toContain("<tr><td>Lee</td><td>12.5</td><td>2026-03-04 14:05</td><td>FALSE</td></tr>");
    expect(html).toContain("<thead><tr><th>sum</th></tr></thead><tbody><tr><td>42</td></tr></tbody>");
    expect(html).not.toContain("<b>x");
    expect(html).toContain('data-act="artDownload"');
  });

  it("one sheet is its table alone; trailing empty rows are not rows; an empty sheet says so", () => {
    const one = workbookHtml([{ sheet: "Only", data: [["a"], ["1"], [null], [""]] }]);
    expect(one).not.toContain("art-fsheet");
    expect(one).toContain("<tbody><tr><td>1</td></tr></tbody>");
    expect(one).not.toContain("Showing");
    const two = workbookHtml([{ sheet: "A", data: [["x"]] }, { sheet: "B", data: [] }]);
    expect(two).toContain("This sheet is empty.");
  });

  it("the rows cap is shared among the sheets, with the CSV's sentence; past 50 sheets the rest are named as left out", () => {
    const rows = (n: number) => [["h"], ...Array.from({ length: n }, (_, i) => [i])];
    const html = workbookHtml([{ sheet: "A", data: rows(900) }, { sheet: "B", data: rows(10) }]);
    expect(html).toContain("Showing the first 500 of 900 rows. Download the file for the rest.");
    expect((html.match(/<tr>/g) ?? []).length).toBe(1 + 500 + 1 + 10);
    const many = workbookHtml(Array.from({ length: FILE_PREVIEW_SHEETS_MAX + 3 }, (_, i) => ({ sheet: `S${i}`, data: [["h"]] })));
    expect((many.match(/class="art-fsheet"/g) ?? []).length).toBe(FILE_PREVIEW_SHEETS_MAX);
    expect(many).toContain("Showing the first 50 of 53 sheets. Download the file for the rest.");
  });

  it("refused unparsed: a password-protected or legacy file, a zip that inflates past the cap, bytes that aren't a zip", async () => {
    const read = vi.fn(async () => [] as never[]);
    const cfb = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]).buffer;
    await expect(xlsxPreviewHtml(cfb, read)).rejects.toThrow(FILE_PREVIEW_LOCKED);
    const bomb = storedZip({ "xl/worksheets/sheet1.xml": "<x/>" }, { "xl/worksheets/sheet1.xml": 2 ** 31 });
    await expect(xlsxPreviewHtml(bomb, read)).rejects.toThrow(FILE_PREVIEW_HUGE);
    await expect(xlsxPreviewHtml(new TextEncoder().encode("not a zip").buffer, read)).rejects.toThrow(FILE_PREVIEW_DAMAGED);
    expect(read).not.toHaveBeenCalled();
    // A zip the reader can't make a workbook of: damaged, said in a sentence; the Download stays.
    const d = fileDetail("junk", { content_type: XLSX, filename: "junk.xlsx" });
    const key = filePreviewKey("xlsx", RAW("junk"));
    await drawFilePreview(key, stub(new Uint8Array(storedZip({ "hello.txt": "hi" }))));
    expect(filePreviewFailed.get(key)).toBe(FILE_PREVIEW_DAMAGED);
    const html = artifactsView(viewer(d));
    expect(html).toContain("This file couldn&#39;t be read.");
    expect(html).toContain('data-act="artDownload"');
  });

  it("read-excel-file's single-thread entry (no blob: workers), in its own lazily imported module", () => {
    expect(xlsxLibSrc).toContain('from "read-excel-file/universal-single-thread"');
    expect(fileListSrc).toContain('import("./xlsx-lib")');
    expect(fileListSrc).not.toMatch(/from "read-excel-file|from "mammoth|from "\.\/(xlsx|docx)-lib"/);
  });
});

describe("artifacts — a Word document in the viewer", () => {
  it("is a preview by its type, or by its name when stored as octet-stream; never when text says .docx", () => {
    expect(artifactsView(viewer(fileDetail("d", { content_type: DOCX, filename: "d.docx" })))).toContain(`data-art-file="docx|${RAW("d")}"`);
    expect(artifactsView(viewer(fileDetail("o", { content_type: "application/octet-stream", filename: "o.docx" })))).toContain(`data-art-file="docx|${RAW("o")}"`);
    expect(artifactsView(viewer(fileDetail("t", { content_type: "text/plain", filename: "t.docx" })))).toContain(`data-art-file="text|${RAW("t")}"`);
  });

  it("a real .docx: headings and paragraphs, its text escaped, through the app's sanitizer config, in the prose box", async () => {
    const bytes = docxFile([["Heading1", "Release plan"], "First <b>bold</b> & more.", ["Heading2", "Risks"], "<script>alert(1)</script>"]);
    const san = fakeSanitizer();
    const html = await docxPreviewHtml(bytes, undefined, san.load);
    expect(san.calls).toHaveLength(1);
    expect(san.calls[0].cfg).toBe(SANITIZE);
    expect(html.startsWith('<div class="art-fdoc"><div class="cnpy-md">')).toBe(true);
    expect(html).toContain("<h1>Release plan</h1>");
    expect(html).toContain("<h2>Risks</h2>");
    expect(html).toContain("<p>First &lt;b&gt;bold&lt;/b&gt; &amp; more.</p>");
    // A script in the document's TEXT is text: escaped by the converter, before the sanitizer even sees it.
    expect(html).toContain("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>bold");
  });

  it("whatever the converter writes reaches the page only as the sanitizer gave it back — and with no DOMPurify, nothing does", async () => {
    const hostile = '<h1>T</h1><img src=x onerror=alert(1)><a href="javascript:alert(2)" data-act="artDelete">x</a><style>*{}</style>';
    const convert = vi.fn(async () => hostile);
    const san = fakeSanitizer(() => "<h1>T</h1><p>clean</p>");
    const bytes = docxFile(["x"]);
    const html = await docxPreviewHtml(bytes, convert, san.load);
    expect(san.calls[0]).toEqual({ html: hostile, cfg: SANITIZE });
    expect(html).toBe('<div class="art-fdoc"><div class="cnpy-md"><h1>T</h1><p>clean</p></div></div>');
    // SANITIZE is the app's one config: no data-* (so no data-act), no style, no form controls.
    expect(SANITIZE.ALLOW_DATA_ATTR).toBe(false);
    expect(SANITIZE.FORBID_TAGS).toEqual(expect.arrayContaining(["style", "form", "button"]));
    expect(SANITIZE.FORBID_ATTR).toContain("style");
    // Fail-closed: a DOMPurify that can't run means no preview, never the converter's markup.
    const off = { DOMPurify: { isSupported: false, sanitize: (h: string) => h }, SANITIZE };
    await expect(docxPreviewHtml(bytes, convert, async () => off as never)).rejects.toThrow(FILE_PREVIEW_FAILED);
    // Sanitized to nothing: the empty sentence.
    expect(await docxPreviewHtml(bytes, convert, fakeSanitizer(() => " ").load)).toContain("This file is empty.");
  });

  it("refused unparsed like a workbook; a zip that isn't a document is damaged", async () => {
    const convert = vi.fn(async () => "<p>x</p>");
    const cfb = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).buffer;
    await expect(docxPreviewHtml(cfb, convert, fakeSanitizer().load)).rejects.toThrow(FILE_PREVIEW_LOCKED);
    const bomb = storedZip({ "word/media/a.png": "x" }, { "word/media/a.png": 2 ** 30 });
    await expect(docxPreviewHtml(bomb, convert, fakeSanitizer().load)).rejects.toThrow(FILE_PREVIEW_HUGE);
    expect(convert).not.toHaveBeenCalled();
    await expect(docxPreviewHtml(storedZip({ "hello.txt": "hi" }), undefined, fakeSanitizer().load)).rejects.toThrow(FILE_PREVIEW_DAMAGED);
  });

  it("mammoth, lazily imported in its own module, never reads a linked file and prefixes the document's ids", () => {
    expect(fileListSrc).toContain('import("./docx-lib")');
    expect(docxLibSrc).toContain('externalFileAccess: false, idPrefix: "art-docx-"');
    // The sanitize call is the ONE config, from the Markdown chunk's loader.
    expect(fileListSrc).toContain("lib.DOMPurify.sanitize(html, lib.SANITIZE)");
    expect(fileListSrc).toContain("= loadMarkdownLib");
  });
});
