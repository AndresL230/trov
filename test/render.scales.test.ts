/**
 * The scales: a value in `web/src/trov.css` or in a template's inline style comes from a short list, so a
 * screen never grows a 12.5px or a 13.5px of its own again (docs/architecture/web-ui.md › The scales).
 *
 *  - Type: every px `font-size` is 11, 12, 13, 14, 16, 20 or 24 (the app), or 32, 44 or 60 (display: the
 *    site's headlines, Home's headline, a page title, a big figure). Relative sizes (`em`, `%`, `inherit`),
 *    container units and `clamp()` are fluid and not held here.
 *  - Weight: every `font-weight` is 400, 500 or 600. Geist is a variable font, so 640 or 650 would render;
 *    they are not used. (`@font-face` blocks declare weight RANGES; those are not values.)
 *  - Spacing: in `padding`, `margin` and `gap` (and their longhands) a whole px of 5 or more is even, so it
 *    is a step of the 4px grid or one of its half-steps (6, 10, 14): never 5, 7, 9, 11, 13 or 15. Not held:
 *    0 to 3 (hairline nudges), fractional values (they centre an icon in the collapsed rail), negative
 *    margins (they cancel a padding or a border), anything inside `calc()` / `clamp()`, and positioning
 *    (`top`, `left`, `inset`).
 *
 * An exception is listed below with its reason; a new one needs both.
 */
import { describe, it, expect } from "vitest";
import css from "../web/src/trov.css?raw";

const FONT_SIZES = [11, 12, 13, 14, 16, 20, 24, 32, 44, 60];
const FONT_WEIGHTS = [400, 500, 600];
const SPACING = String.raw`(?:padding|margin)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?|(?:row-|column-)?gap`;

/** `file` ends the module's path; `line` is text the offending line contains; `value` is the px it may keep. */
interface Exception { file: string; line: string; value: number; why: string }
const FONT_SIZE_EXCEPTIONS: Exception[] = [
  // Initials are sized from their avatar (people.ts draws them at 36% of its side), not from the type scale:
  // this strip's avatars are 18px, so its two letters are 8px.
  { file: "trov.css", line: ".cnpy-lcard-strip .cnpy-av {", value: 8, why: "avatar initials follow the avatar's size" },
];
const SPACING_EXCEPTIONS: Exception[] = [
  // An indent that is the sum of what sits to its left, so the second line starts under the first line's words.
  { file: "repo.ts", line: "padding:6px 0 0 17px", value: 17, why: "a 7px dot + its 10px gap" },
  { file: "platform-usage.ts", line: "padding:16px 20px 18px 41px", value: 41, why: "the row's 20px padding + a 13px chevron + its 8px gap" },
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

describe("spacing — no odd pixel of 5 or more in padding, margin or gap", () => {
  const DECL = new RegExp(String.raw`(?<![\w-])(${SPACING})\s*:\s*([^;{}"\`]+)`, "g");
  /** Top-level literals only: `calc(…)` / `var(…)` groups and a template's `${…}` are geometry or another value's job. */
  const flat = (value: string): string => {
    let v = value.replace(/\$\{[^}]*\}/g, " "), prev = "";
    while (prev !== v) { prev = v; v = v.replace(/\([^()]*\)/g, " "); }
    return v;
  };
  const odd = (value: string): number[] =>
    [...value.matchAll(/(?<![\w.(-])(\d+)px(?![\w%.])/g)].map((m) => Number(m[1])).filter((n) => n >= 5 && n % 2 === 1);

  it("no declaration is off the grid", () => {
    const off: string[] = [];
    let seen = 0;
    for (const [file, src] of files) {
      code(src).split("\n").forEach((line, i) => {
        for (const m of line.matchAll(DECL)) {
          seen++;
          // the literal part, and the px strings a template picks between: padding:${small ? "4px 12px" : "8px 12px"}
          const picked = [...m[2].matchAll(/\$\{[^}]*\}/g)].flatMap((p) => [...p[0].matchAll(/["'`]((?:\d+px ?)+)["'`]/g)].map((q) => q[1])).join(" ");
          for (const n of [...odd(flat(m[2])), ...odd(picked)]) {
            if (!excepted(SPACING_EXCEPTIONS, file, line, n)) off.push(`${file.replace("../web/src/", "")}:${i + 1} ${m[1]}:${m[2].trim().slice(0, 40)} (${n}px)`);
          }
        }
      });
    }
    expect(seen).toBeGreaterThan(3000);
    expect(off).toEqual([]);
  });

  it("every exception still exists", () => {
    for (const e of SPACING_EXCEPTIONS) {
      const src = files.find(([f]) => f.endsWith(e.file))?.[1] ?? "";
      expect(code(src), `${e.file}: ${e.line}`).toContain(e.line);
    }
  });
});
