/**
 * The scales: a value in `web/src/trov.css` or in a template's inline style comes from a short list, so a
 * screen never grows a 12.5px or a 13.5px of its own again (docs/architecture/web-ui.md › The scales).
 *
 *  - Type: every px `font-size` is 11, 12, 13, 14, 16, 20 or 24 (the app), or 32, 44 or 60 (display: the
 *    site's headlines, Home's headline, a page title, a big figure). Relative sizes (`em`, `%`, `inherit`),
 *    container units and `clamp()` are fluid and not held here.
 *  - Weight: every `font-weight` is 400, 500 or 600. Geist is a variable font, so 640 or 650 would render;
 *    they are not used. (`@font-face` blocks declare weight RANGES; those are not values.)
 *
 * An exception is listed below with its reason; a new one needs both.
 */
import { describe, it, expect } from "vitest";
import css from "../web/src/trov.css?raw";

const FONT_SIZES = [11, 12, 13, 14, 16, 20, 24, 32, 44, 60];
const FONT_WEIGHTS = [400, 500, 600];

/** `file` ends the module's path; `line` is text the offending line contains; `value` is the px it may keep. */
interface Exception { file: string; line: string; value: number; why: string }
const FONT_SIZE_EXCEPTIONS: Exception[] = [
  // Initials are sized from their avatar (people.ts draws them at 36% of its side), not from the type scale:
  // this strip's avatars are 18px, so its two letters are 8px.
  { file: "trov.css", line: ".cnpy-lcard-strip .cnpy-av {", value: 8, why: "avatar initials follow the avatar's size" },
];

/** Code only: block comments and whole-line `//` comments out (they may quote an old value). */
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).split("\n").map((l) => (/^\s*\/\//.test(l) ? "" : l)).join("\n");

const sources = import.meta.glob("../web/src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const files: [string, string][] = [["../web/src/trov.css", css], ...Object.entries(sources)];

const excepted = (list: Exception[], file: string, line: string, value: number): boolean =>
  list.some((e) => file.endsWith(e.file) && line.includes(e.line) && e.value === value);

describe("the type scale — every px font size is one of ten values", () => {
  // A declaration, in a rule or an inline style; never the value key of an attribute selector ([style*="font-size:8px"]).
  const DECL = /(?<!\*=")(?<![\w-])font-size:\s*([\d.]+)px/g;
  // A size a template picks between: font-size:${wide ? "16px" : "14px"}.
  const PICKED = /(?<![\w-])font-size:\$\{([^}]*)\}/g;

  it("reads the stylesheet and the templates (the scan found what it checks)", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect([...code(css).matchAll(DECL)].length).toBeGreaterThan(500);
    expect(Object.values(sources).reduce((n, src) => n + [...code(src).matchAll(DECL)].length, 0)).toBeGreaterThan(1500);
  });

  it("no px font size is off the scale", () => {
    const off: string[] = [];
    for (const [file, src] of files) {
      code(src).split("\n").forEach((line, i) => {
        const sizes = [...line.matchAll(DECL)].map((m) => Number(m[1]));
        for (const m of line.matchAll(PICKED)) for (const s of m[1].matchAll(/["'`]([\d.]+)px["'`]/g)) sizes.push(Number(s[1]));
        for (const v of sizes) {
          if (FONT_SIZES.includes(v) || excepted(FONT_SIZE_EXCEPTIONS, file, line, v)) continue;
          off.push(`${file.replace("../web/src/", "")}:${i + 1} font-size:${v}px`);
        }
      });
    }
    expect(off).toEqual([]);
  });

  it("a size kept in a string (const size = small ? \"12px\" : \"13px\") is on the scale too", () => {
    const HELD = /\b(?:size|fs|font)\w*\s*=\s*[^;\n]*?["'`][\d.]+px["'`][^;\n]*/g;
    const off: string[] = [];
    for (const [file, src] of Object.entries(sources)) {
      code(src).split("\n").forEach((line, i) => {
        // Initials are sized from their avatar: the mocks' `initials(text, size, font = "10px")`.
        if (file.endsWith("landing-mocks.ts") && line.includes("export function initials(")) return;
        for (const m of line.matchAll(HELD)) for (const s of m[0].matchAll(/["'`]([\d.]+)px["'`]/g)) {
          if (!FONT_SIZES.includes(Number(s[1]))) off.push(`${file.replace("../web/src/", "")}:${i + 1} ${s[0]}`);
        }
      });
    }
    expect(off).toEqual([]);
  });

  it("a size passed as a number (a mark's, a handle's, a skeleton line's) is a whole pixel", () => {
    // `size = 12.5`, `fs = 13.5`, `size: 11.5`, `size ?? 12.5`, `fontSize: 13.5`: the half-pixel steps came in this way too.
    const HALF = /\b(?:size|fs|fontSize)\s*(?:=|:|\?\?)\s*\d+\.\d+/;
    for (const [file, src] of Object.entries(sources)) {
      if (file.includes("/orbs/")) continue; // the vendored orb engine's own geometry
      expect(code(src), file).not.toMatch(HALF);
    }
  });

  it("every exception still exists (a stale one is removed, not kept)", () => {
    for (const e of FONT_SIZE_EXCEPTIONS) {
      const src = files.find(([f]) => f.endsWith(e.file))?.[1] ?? "";
      const line = code(src).split("\n").find((l) => l.includes(e.line)) ?? "";
      expect(line, `${e.file}: ${e.line}`).toContain(`font-size:${e.value}px`);
    }
  });
});

describe("font weights — 400, 500 or 600", () => {
  // The value up to its `;`, quote or brace: a number, a keyword, or a template's pick (${on ? 600 : 500}).
  const DECL = /(?<![\w-])font-weight:\s*(\$\{[^}]*\}|[^;"'`}]+)/g;
  /** `@font-face` blocks out: their `font-weight` is the range a file covers. */
  const noFaces = (src: string): string => src.replace(/@font-face\s*\{[^}]*\}/g, "");

  it("no weight is off the list, by number or by keyword", () => {
    const off: string[] = [];
    let seen = 0;
    for (const [file, src] of files) {
      noFaces(code(src)).split("\n").forEach((line, i) => {
        for (const m of line.matchAll(DECL)) {
          seen++;
          const value = m[1].trim();
          const numbers = [...value.matchAll(/\b\d{3}\b/g)].map((n) => Number(n[0]));
          const bad = numbers.some((n) => !FONT_WEIGHTS.includes(n)) || /\b(bold|bolder|lighter)\b/.test(value) || (numbers.length === 0 && !/^(inherit|normal)\b/.test(value));
          if (bad) off.push(`${file.replace("../web/src/", "")}:${i + 1} font-weight:${value}`);
        }
      });
    }
    expect(seen).toBeGreaterThan(1000);
    expect(off).toEqual([]);
  });
});
