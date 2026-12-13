/**
 * Labels are sentence case, never capitals: no section head, eyebrow, field label or table header
 * in the app or the site is set with `text-transform:uppercase` and tracking (dropped 2026-12-12 for
 * one sentence-case style, `ui.ts` `MONO_LABEL` / `org-ui.ts` `O_LABEL` and `O_HEAD`). A state was
 * already never a capitalised pill (`marks.ts`); this holds every other label to the same rule.
 */
import { describe, it, expect } from "vitest";
import css from "../web/src/trov.css?raw";

const UPPER = /text-transform:\s*uppercase/;
/** Code only: block comments and whole-line `//` comments out (they may name the rule they keep). */
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");

describe("labels are sentence case — never text-transform:uppercase", () => {
  const sources = import.meta.glob("../web/src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

  it("trov.css declares no uppercase transform", () => {
    expect(code(css)).not.toMatch(UPPER);
  });

  it("no web module styles a label in capitals", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    for (const [file, src] of Object.entries(sources)) expect(code(src), file).not.toMatch(UPPER);
  });
});
