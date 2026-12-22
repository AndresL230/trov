/**
 * shared/file-preview-core.ts — which Artifacts `file` versions the viewer shows in the page, and the pure parts of
 * showing them: the CSV / TSV parser, the byte → text decode, the text cap and the JSON re-indent.
 */
import { describe, it, expect } from "vitest";
import {
  filePreviewKind, filePreviewFor, fileExtension, parseDelimited, sniffDelimiter, decodeFileText, looksBinary, capText,
  prettyJson, FILE_PREVIEW_FETCH_MAX, isCompoundFile, zipInflatedSize, sheetCellText, sheetRowsEach, FILE_PREVIEW_ROWS_MAX,
} from "@shared/file-preview-core";
import { storedZip } from "./helpers/office-files";

describe("file preview — which files are shown", () => {
  it("by the stored content type: text, markdown, CSV and JSON", () => {
    expect(filePreviewKind("text/plain", null)).toBe("text");
    expect(filePreviewKind("text/plain; charset=utf-8", "notes")).toBe("text");
    expect(filePreviewKind("text/markdown", "README.md")).toBe("text");
    expect(filePreviewKind("text/csv", "data.csv")).toBe("csv");
    expect(filePreviewKind("TEXT/CSV", null)).toBe("csv");
    expect(filePreviewKind("text/csv", "data.tsv")).toBe("tsv");
    expect(filePreviewKind("application/json", null)).toBe("json");
  });

  it("plain text that is really a table or JSON by its name (Ask's attachments are stored as text/plain)", () => {
    expect(filePreviewKind("text/plain", "export.csv")).toBe("csv");
    expect(filePreviewKind("text/plain", "export.TSV")).toBe("tsv");
    expect(filePreviewKind("text/plain", "config.json")).toBe("json");
    expect(filePreviewKind("text/plain", "app.log")).toBe("text");
  });

  it("an octet-stream file by its extension; unknown and binary types are not shown", () => {
    for (const n of ["run.log", "a.txt", "deploy.yaml", "c.yml", "Cargo.toml", "x.ini", "feed.xml", "page.html", "main.ts", "q.sql", "fix.patch", "Dockerfile"]) {
      expect(filePreviewKind("application/octet-stream", n), n).toBe("text");
    }
    expect(filePreviewKind("application/octet-stream", "rows.csv")).toBe("csv");
    expect(filePreviewKind("application/octet-stream", "rows.tsv")).toBe("tsv");
    expect(filePreviewKind("application/octet-stream", "d.json")).toBe("json");
    expect(filePreviewKind("", "d.json")).toBe("json");
    expect(filePreviewKind("application/octet-stream", "blob.bin")).toBeNull();
    expect(filePreviewKind("application/octet-stream", "photo.exe")).toBeNull();
    expect(filePreviewKind("application/octet-stream", null)).toBeNull();
    expect(filePreviewKind("application/zip", "a.zip")).toBeNull();
    expect(filePreviewKind("application/zip", "a.csv")).toBeNull();
    expect(filePreviewKind("application/vnd.openxmlformats-officedocument.presentationml.presentation", "a.pptx")).toBeNull();
    expect(filePreviewKind("application/octet-stream", "a.pptx")).toBeNull();
    expect(filePreviewKind("application/pdf", "a.txt")).toBeNull();
  });

  it("an Excel workbook and a Word document: by their type, or by name when stored as octet-stream — never the legacy formats", () => {
    const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    expect(filePreviewKind(XLSX, "book.xlsx")).toBe("xlsx");
    expect(filePreviewKind(XLSX, null)).toBe("xlsx");
    expect(filePreviewKind(DOCX, "spec.docx")).toBe("docx");
    expect(filePreviewKind(DOCX.toUpperCase(), null)).toBe("docx");
    expect(filePreviewKind("application/octet-stream", "Book.XLSX")).toBe("xlsx");
    expect(filePreviewKind("application/octet-stream", "spec.docx")).toBe("docx");
    expect(filePreviewKind("", "spec.docx")).toBe("docx");
    for (const n of ["old.xls", "old.doc", "deck.ppt", "deck.pptx", "macro.xlsm"]) expect(filePreviewKind("application/octet-stream", n), n).toBeNull();
    expect(filePreviewKind("application/vnd.ms-excel", "old.xls")).toBeNull();
    expect(filePreviewKind("application/msword", "old.doc")).toBeNull();
    // Text that is NAMED like an office file is text: the stored bytes are what is shown.
    expect(filePreviewKind("text/plain", "fake.xlsx")).toBe("text");
    expect(filePreviewKind("text/csv", "fake.docx")).toBe("csv");
    expect(filePreviewKind("text/html", "fake.docx")).toBe("text");
    // The binary kinds' cap (10 MB).
    expect(FILE_PREVIEW_FETCH_MAX.xlsx).toBe(10 * 1024 * 1024);
    expect(filePreviewFor({ content_type: XLSX, filename: "a.xlsx", size_bytes: FILE_PREVIEW_FETCH_MAX.xlsx })).toBe("xlsx");
    expect(filePreviewFor({ content_type: DOCX, filename: "a.docx", size_bytes: FILE_PREVIEW_FETCH_MAX.docx + 1 })).toBeNull();
  });

  it("the extension: the last path segment's, lowercased; Dockerfile and Makefile by name", () => {
    expect(fileExtension("dir/sub/A.Tar.GZ")).toBe("gz");
    expect(fileExtension("noext")).toBe("");
    expect(fileExtension("Makefile")).toBe("makefile");
    expect(fileExtension(null)).toBe("");
  });

  it("only files small enough to fetch", () => {
    const at = (size_bytes: number) => filePreviewFor({ content_type: "text/csv", filename: "a.csv", size_bytes });
    expect(at(0)).toBe("csv");
    expect(at(FILE_PREVIEW_FETCH_MAX.csv)).toBe("csv");
    expect(at(FILE_PREVIEW_FETCH_MAX.csv + 1)).toBeNull();
    expect(filePreviewFor({ content_type: "application/zip", filename: "a.zip", size_bytes: 10 })).toBeNull();
  });
});

describe("file preview — CSV / TSV", () => {
  it("splits fields and records; CRLF, LF and lone CR all end a record; a trailing newline adds nothing", () => {
    expect(parseDelimited("a,b,c\r\n1,2,3\n4,5,6\r7,8,9\n")).toEqual({
      rows: [["a", "b", "c"], ["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"]], total: 4, width: 3,
    });
  });

  it("quoted fields hold commas, line breaks and doubled quotes", () => {
    const { rows } = parseDelimited('name,note\n"Smith, J","said ""hi""\nthen left"\n"",x\n');
    expect(rows).toEqual([["name", "note"], ["Smith, J", 'said "hi"\nthen left'], ["", "x"]]);
  });

  it("a quote inside an unquoted field is a plain character; text after a closing quote joins the field", () => {
    expect(parseDelimited('5" pipe,ok\n"a"b,c').rows).toEqual([['5" pipe', "ok"], ["ab", "c"]]);
  });

  it("empty fields, trailing delimiters, ragged rows and skipped blank lines", () => {
    const r = parseDelimited("a,,c,\n\n\n1\n,\n");
    expect(r.rows).toEqual([["a", "", "c", ""], ["1"], ["", ""]]);
    expect(r.total).toBe(3);
    expect(r.width).toBe(4);
  });

  it("an unclosed quote runs to the end; a quoted empty line is a record", () => {
    expect(parseDelimited('a,"open\nstill').rows).toEqual([["a", "open\nstill"]]);
    expect(parseDelimited('""\nx').rows).toEqual([[""], ["x"]]);
  });

  it("keeps only the first maxRows records but counts them all, and the widest", () => {
    const text = ["h1,h2", ...Array.from({ length: 50 }, (_, i) => `${i},${i}`), "x,y,z"].join("\n");
    const r = parseDelimited(text, ",", 10);
    expect(r.rows).toHaveLength(10);
    expect(r.total).toBe(52);
    expect(r.width).toBe(3);
  });

  it("tabs for TSV; a CSV's delimiter sniffed from its first line, outside quotes", () => {
    expect(parseDelimited("a\tb\n1\t2, 3", "\t").rows).toEqual([["a", "b"], ["1", "2, 3"]]);
    expect(sniffDelimiter("a,b,c\n1,2,3")).toBe(",");
    expect(sniffDelimiter("a;b;c\n1,5;2;3")).toBe(";");
    expect(sniffDelimiter('"x;y;z",b\n')).toBe(",");
    expect(sniffDelimiter("a\tb\tc")).toBe("\t");
    expect(sniffDelimiter("single")).toBe(",");
    expect(sniffDelimiter("")).toBe(",");
  });

  it("empty text has no records", () => {
    expect(parseDelimited("")).toEqual({ rows: [], total: 0, width: 0 });
    expect(parseDelimited("\n\n")).toEqual({ rows: [], total: 0, width: 0 });
  });
});

describe("file preview — bytes and text", () => {
  const enc = (s: string) => new TextEncoder().encode(s);

  it("decodes UTF-8 (BOM dropped, bad bytes replaced); NUL bytes read as binary", () => {
    expect(decodeFileText(enc("\uFEFFhéllo"))).toBe("héllo");
    expect(decodeFileText(new Uint8Array([0x61, 0xff, 0x62]))).toBe("a\uFFFDb");
    expect(decodeFileText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toBeNull();
    expect(looksBinary(enc("plain text"))).toBe(false);
    expect(decodeFileText(enc("x").buffer as ArrayBuffer)).toBe("x");
  });

  it("caps text at a line break near the cut, never inside a surrogate pair", () => {
    expect(capText("short", 10)).toEqual({ text: "short", cut: false });
    expect(capText("line one\nline two", 12)).toEqual({ text: "line one\n", cut: true });
    expect(capText("ab😀cd", 3)).toEqual({ text: "ab", cut: true });
  });

  it("re-indents JSON exactly as written (no number rounded); null when it isn't JSON", () => {
    expect(prettyJson('{"id":12345678901234567890,"a":[1,{"b":"x, y: {z}"}],"e":{},"f":[ ],"s":"q\\"uote"}')).toBe(
      '{\n  "id": 12345678901234567890,\n  "a": [\n    1,\n    {\n      "b": "x, y: {z}"\n    }\n  ],\n  "e": {},\n  "f": [],\n  "s": "q\\"uote"\n}',
    );
    expect(prettyJson("42")).toBe("42");
    expect(prettyJson("{not json")).toBeNull();
    expect(prettyJson('{"a":1}\n{"a":2}')).toBeNull();
  });
});

describe("file preview — office files", () => {
  it("an OLE compound file (an encrypted package, a legacy .xls / .doc) by its signature", () => {
    expect(isCompoundFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).toBe(true);
    expect(isCompoundFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]))).toBe(false);
    expect(isCompoundFile(new Uint8Array([0xd0, 0xcf]))).toBe(false);
  });

  it("what a zip's directory says it inflates to: summed, filtered, Infinity for a ZIP64 entry, null for a non-zip", () => {
    const z = storedZip({ "xl/workbook.xml": "abcd", "xl/media/pic.png": "0123456789" });
    expect(zipInflatedSize(z)).toBe(14);
    expect(zipInflatedSize(new Uint8Array(z), (n) => n.endsWith(".xml"))).toBe(4);
    expect(zipInflatedSize(storedZip({ "a.xml": "x" }, { "a.xml": 3_000_000_000 }))).toBe(3_000_000_000);
    expect(zipInflatedSize(storedZip({ "a.xml": "x" }, { "a.xml": 0xffffffff }))).toBe(Infinity);
    expect(zipInflatedSize(new TextEncoder().encode("not a zip"))).toBeNull();
    expect(zipInflatedSize(new Uint8Array(0))).toBeNull();
    // A directory that points past the end is not readable.
    const cut = new Uint8Array(z);
    new DataView(cut.buffer).setUint32(cut.length - 22 + 16, cut.length, true);
    expect(zipInflatedSize(cut)).toBeNull();
  });

  it("a cell's text: as written, numbers as JavaScript writes them, booleans as Excel does, dates as their ISO day", () => {
    expect(sheetCellText("<b>x</b>")).toBe("<b>x</b>");
    expect(sheetCellText(12.5)).toBe("12.5");
    expect(sheetCellText(0)).toBe("0");
    expect(sheetCellText(NaN)).toBe("");
    expect(sheetCellText(true)).toBe("TRUE");
    expect(sheetCellText(false)).toBe("FALSE");
    expect(sheetCellText(null)).toBe("");
    expect(sheetCellText(undefined)).toBe("");
    expect(sheetCellText(new Date("2026-03-04T00:00:00Z"))).toBe("2026-03-04");
    expect(sheetCellText(new Date("2026-03-04T14:05:00Z"))).toBe("2026-03-04 14:05");
    expect(sheetCellText(new Date("2026-03-04T14:05:09Z"))).toBe("2026-03-04 14:05:09");
    expect(sheetCellText(new Date(NaN))).toBe("");
  });

  it("the rows cap, shared among sheets: all of it for one, an even share for several, never below the 50-sheet share", () => {
    expect(sheetRowsEach(1)).toBe(FILE_PREVIEW_ROWS_MAX);
    expect(sheetRowsEach(2)).toBe(500);
    expect(sheetRowsEach(3)).toBe(333);
    expect(sheetRowsEach(50)).toBe(20);
    expect(sheetRowsEach(500)).toBe(20);
    expect(sheetRowsEach(0)).toBe(FILE_PREVIEW_ROWS_MAX);
  });
});
