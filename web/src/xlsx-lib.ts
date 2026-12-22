// read-excel-file, for an Excel workbook shown in the Artifacts viewer (file-preview.ts `xlsxPreviewHtml`). Its own
// chunk: only `import()`ed the first time a workbook is shown, never in the main bundle. The `universal-single-thread`
// entry on purpose: the `browser` one spawns its parser in workers made from `blob:` URLs; this one unzips (fflate's
// `unzipSync`) and parses on the calling thread, so nothing runs outside Trov's own script. The caller refuses a file
// whose zip says it inflates past `FILE_PREVIEW_UNZIP_MAX` before this sees it.

import readXlsxFile from "read-excel-file/universal-single-thread";

/** Every sheet of a workbook, in order: its name and its rows as cell VALUES (text, number, boolean, Date, null) —
 *  never markup. Throws when the bytes are not a workbook it can read. */
export async function readWorkbookSheets(bytes: ArrayBuffer): Promise<{ sheet: string; data: unknown[][] }[]> {
  return readXlsxFile(bytes);
}
