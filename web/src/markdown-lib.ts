// marked + DOMPurify, configured — the Markdown chunk (web-ui.md › The app's bundles). Nothing imports
// this module statically: markdown.ts loads it (`import("./markdown-lib")`) the first time a body is
// rendered, so the libraries (~24 kB gz) are not in the app's first download. markdown.ts and
// md-blocks.ts reach it only through `markdownLib()` (markdown-load.ts).
import { marked, type Tokens } from "marked";
import DOMPurify, { type Config } from "dompurify";
import { repoUrl } from "./github";
import { issueRefStart, matchIssueRef } from "./issue-ref";

marked.setOptions({ gfm: true, breaks: false });

// Auto-link GitHub issue/PR refs in prose — bare `#123` (this org's main repo) and
// `owner/repo#123` (that repo; see issue-ref.ts). Runs as an inline extension, so
// it skips code spans/blocks (tokenized separately) and its output is still DOMPurify-sanitized.
marked.use({
  extensions: [
    {
      name: "issueRef",
      level: "inline",
      start(src: string) {
        return issueRefStart(src);
      },
      tokenizer(src: string) {
        // No repository connected: `owner/repo#12` still links (it names its repo); a bare `#12` stays text.
        const ref = matchIssueRef(src, repoUrl());
        if (ref) return { type: "issueRef", raw: ref.raw, href: ref.href, text: ref.text } as Tokens.Generic;
        return undefined;
      },
      renderer(token) {
        // `href` is built from a strict owner/repo#N match and `text` is that same
        // match — no quotes or angle brackets can occur — and the result still
        // passes through DOMPurify with everything else.
        const { href, text } = token as unknown as { href: string; text: string };
        return `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
      },
    },
  ],
});

// ── the sanitizer's ONE config (security audit 1203, AUD-T4-01) ────────────────────────────────────────────────
//
// A body is agent-written, and the page acts on what is in its DOM: a click on any `[data-act]` is dispatched
// (main.ts's delegation; `data-ctx`, `data-commit`, `data-enter`, … are read the same way), and the stylesheet
// styles whatever matches. So what a body wrote must not be able to name an act, restyle the page or submit
// anything, and DOMPurify's default profile lets it do all three. Every `DOMPurify.sanitize` call in markdown.ts
// passes `SANITIZE` (the SVG viewer `SANITIZE_SVG`, the same rules over the SVG profile):
//
//  • no `data-*` attribute, EXCEPT `data-mtip` by its exact name: the mark tooltip, which tip.ts sets as
//    `textContent` and which dispatches nothing (doc-page.ts `linkedBody` writes it on a `[[slug]]` link BEFORE
//    the body is sanitized). Never add `data-act`, `data-arg` or any attribute an event listener reads: what the
//    renderer itself adds (a doc image's zoom button) is added AFTER sanitizing, in markdown.ts `enhance`;
//  • no `<style>` and no `style` attribute: a sheet can lay one of the app's own buttons over the window
//    (`[data-act="reviewAccept"] { position:fixed; inset:0; opacity:0 }`), and an inline style can lay the body's own
//    link over it;
//  • no form, and no control that submits or opens over the page.
export const SANITIZE: Config = {
  ALLOW_DATA_ATTR: false,
  ADD_ATTR: ["data-mtip"],
  // A tooltip is a sentence, not an address: without this DOMPurify drops one that starts like a URL scheme ("Note: …").
  ADD_URI_SAFE_ATTR: ["data-mtip"],
  FORBID_TAGS: ["style", "form", "button", "select", "option", "optgroup", "textarea", "datalist"],
  FORBID_ATTR: ["style"],
};
/** An SVG artifact, inline in the viewer (markdown.ts `sanitizeSvg`): the drawing, under the same rules. */
export const SANITIZE_SVG: Config = { ...SANITIZE, USE_PROFILES: { svg: true, svgFilters: true } };

/** The class names a body may keep: the ones this renderer writes or reads. A fenced block's language (marked's
 *  `language-…`, which `enhance` reads for the block's tag) and a `[[slug]]` link's (doc-page.ts `linkedBody`).
 *  Any other is dropped: the app's own class on a body's element takes that class's rules, and several lay an
 *  element over the whole window (`.cnpy-lightbox`, `.cnpy-cmodal`: `position:fixed; inset:0`). */
const BODY_CLASS_RE = /^(?:language-[A-Za-z0-9+#._-]+|cnpy-doclink|cnpy-doclink-arch|is-broken)$/;
export const bodyClasses = (value: string): string => value.split(/\s+/).filter((c) => BODY_CLASS_RE.test(c)).join(" ");

/** What the config cannot say, run on every element DOMPurify keeps (its `afterSanitizeAttributes` hook):
 *  a `class` keeps only `bodyClasses`, and the one form control left is a task list's box (`- [ ]`, marked's
 *  `<input disabled type="checkbox">`): a disabled checkbox with nothing else on it. Any other input goes. */
export function tidyElement(el: Element): void {
  const cls = el.getAttribute("class");
  if (cls !== null) {
    const kept = bodyClasses(cls);
    if (kept) el.setAttribute("class", kept); else el.removeAttribute("class");
  }
  if (el.nodeName.toLowerCase() !== "input") return;
  if ((el.getAttribute("type") ?? "").toLowerCase() !== "checkbox") { el.remove(); return; }
  for (const a of Array.from(el.attributes)) if (a.name !== "type" && a.name !== "checked") el.removeAttribute(a.name);
  el.setAttribute("disabled", "");
}
// (No DOM, no DOMPurify: under the test harness the library is a stub without `addHook`.)
if (DOMPurify.isSupported) DOMPurify.addHook("afterSanitizeAttributes", (node) => tidyElement(node));

export { marked, DOMPurify };
