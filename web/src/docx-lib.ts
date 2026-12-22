// mammoth, for a Word document shown in the Artifacts viewer (file-preview.ts `docxPreviewHtml`). Its own chunk:
// only `import()`ed the first time a document is shown, never in the main bundle. Vite takes mammoth's `browser`
// build (its in-memory unzip, JSZip, reads `{ arrayBuffer }`; a linked file is refused); under Node — the test pool
// — the same call reads `{ buffer }`, so both are passed. What it returns is UNSANITIZED: the caller puts it through
// the app's one sanitizer config before anything keeps it.

import mammoth from "mammoth";

/** A .docx's body as HTML (headings, paragraphs, lists, tables, links, images inlined as `data:` URIs), unsanitized.
 *  A linked (external) file is never read, and the document's own ids (bookmarks, footnotes) get a prefix so none
 *  can collide with one of the app's. Throws when the bytes are not a document it can read. */
export async function docxToHtml(bytes: ArrayBuffer): Promise<string> {
  const input = { arrayBuffer: bytes, buffer: bytes } as unknown as Parameters<typeof mammoth.convertToHtml>[0];
  const out = await mammoth.convertToHtml(input, { externalFileAccess: false, idPrefix: "art-docx-" });
  return out.value;
}
