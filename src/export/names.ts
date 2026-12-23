// File names for the export: every one is safe on Windows, macOS and Linux, and no two collide on a file system that
// ignores case. Nothing a person or an agent typed can leave the folder the archive is opened in (zip-slip): a segment
// never holds a separator, is never "." or "..", and never starts with a dot.

/** The longest segment, in characters: five nested pages still fit Windows' 260-character path. */
const SEGMENT_MAX = 48;
/** Names Windows gives to devices, with or without an extension. */
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

/** One path segment from any text. Letters of any script are kept. `fallback` when nothing usable is left. */
export function safeSegment(raw: string, fallback = "untitled"): string {
  const clean = String(raw).normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\u2028\u2029]/gu, "") // controls, direction marks, private use, lone surrogates
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ");
  const cut = [...clean].slice(0, SEGMENT_MAX).join("").replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  if (!cut || /^-+$/.test(cut)) return fallback;
  return DEVICE.test(cut) ? `_${cut}` : cut;
}

/** Hands out paths, each once: a second one that would be the same file gets `-2`, `-3`… before its extension. */
export class Names {
  private readonly taken = new Set<string>();
  take(folders: readonly string[], name: string, ext = ""): string {
    const dir = folders.map((f) => `${f}/`).join("");
    for (let n = 1; ; n++) {
      const path = `${dir}${name}${n === 1 ? "" : `-${n}`}${ext}`;
      const key = path.normalize("NFC").toLowerCase();
      if (this.taken.has(key)) continue;
      this.taken.add(key);
      return path;
    }
  }
}

/** One CSV cell, always quoted. A value a spreadsheet would run as a formula is made text with a leading apostrophe. */
export function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  const risky = typeof v !== "number" && (/^\s*[=+\-@＝＋－＠]/.test(s) || /^[\t\r\n]/.test(s));
  return `"${(risky ? `'${s}` : s).replace(/"/g, '""')}"`;
}
export const csvRow = (cells: readonly (string | number | null | undefined)[]): string => `${cells.map(csvCell).join(",")}\r\n`;
