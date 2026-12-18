// CHANGELOG.md, generated from web/src/releases.ts (the in-app Help › What's new). That file is the record;
// this one is a plain-text copy for people reading the repository. Run after a release is cut and commit
// the result:
//
//   pnpm run changelog
//
// It reads the RELEASES array literal out of the source (no build, no imports of the app's modules), so it
// works offline in a second. An "Unreleased" entry is written as such.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "web", "src", "releases.ts");
const OUT = join(ROOT, "CHANGELOG.md");
const REPO = "https://github.com/AndresL230/trov";

/** The text of the array literal that follows `marker`: from its `[` to the matching `]`, skipping
 *  strings, template literals and comments. */
function arrayLiteral(text, marker) {
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`${marker} not found in ${SRC}`);
  const start = text.indexOf("[", text.indexOf("=", at)); // past the type annotation's `[]`
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
    } else if (c === "/" && text[i + 1] === "/") {
      i = text.indexOf("\n", i);
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i) + 1;
    } else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error("unterminated RELEASES array");
}

const source = readFileSync(SRC, "utf8");
// The literal is plain data (strings, arrays, objects), so it evaluates as JavaScript as it stands.
const releases = new Function(`return ${arrayLiteral(source, "export const RELEASES")};`)();

const prLink = (line) => line.replace(/\(#(\d+)\)/g, (_, n) => `([#${n}](${REPO}/pull/${n}))`);
const out = [
  "# Changelog",
  "",
  "Generated from `web/src/releases.ts` by `pnpm run changelog`; do not edit by hand. The same notes are in the",
  "app under Help › What's new. Upgrade notes are for whoever deploys Trov.",
  "",
];
for (const r of releases) {
  out.push(`## ${r.unreleased ? "Unreleased" : r.version} (${r.date}): ${r.title}`, "", r.headline, "");
  for (const h of r.highlights ?? []) out.push(`- ${h}`);
  if (r.highlights?.length) out.push("");
  if (r.headsUp?.length) out.push("**Heads up**", "", ...r.headsUp.map((h) => `- ${h}`), "");
  if (r.ops?.length) out.push("**Upgrade notes**", "", ...r.ops.map((o) => `- ${o}`), "");
  for (const kind of ["added", "changed", "fixed", "removed"]) {
    const lines = r.patches?.[kind] ?? [];
    if (lines.length) out.push(`**${kind[0].toUpperCase()}${kind.slice(1)}**`, "", ...lines.map((l) => `- ${prLink(l)}`), "");
  }
}
writeFileSync(OUT, out.join("\n").replace(/\n+$/, "\n"));
console.log(`CHANGELOG.md: ${releases.length} releases`);
