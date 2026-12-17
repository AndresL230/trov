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
import { FILE_PREVIEW_COLS_MAX } from "@shared/file-preview-core";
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
      fileDetail("sheet", { content_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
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
