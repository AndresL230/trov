/**
 * The sanitizer's ONE config (web/src/markdown-lib.ts `SANITIZE`; security audit 1203, AUD-T4-01).
 *
 * A body is agent-written and the app acts on what is in its DOM (a click on any `[data-act]` is dispatched), so
 * what a body wrote may carry no `data-*` attribute, no `<style>` or `style`, and no form. marked + DOMPurify need
 * a DOM this workerd harness does not have (test/markdown-memo.test.ts says the same), so what DOMPurify does with
 * the config cannot run here. What can: the config's own values (the object the three calls pass), the hook's logic
 * on a stand-in element, the source of the three calls, and everything the renderer writes BEFORE sanitizing
 * (doc-page.ts `linkedBody`), which must be made only of what the config lets through.
 */
import { describe, expect, it } from "vitest";
import { SANITIZE, SANITIZE_SVG, bodyClasses, tidyElement } from "../web/src/markdown-lib";
import { linkedBody } from "../web/src/doc-page";
import markdownSrc from "../web/src/markdown.ts?raw";
import tipSrc from "../web/src/tip.ts?raw";
import cssSrc from "../web/src/trov.css?raw";

/** Just enough of an element for `tidyElement`: a name, attributes, and whether it was removed. */
function standIn(name: string, attrs: Record<string, string>) {
  const a = new Map(Object.entries(attrs));
  let removed = false;
  const el = {
    nodeName: name.toUpperCase(),
    getAttribute: (k: string) => a.get(k) ?? null,
    setAttribute: (k: string, v: string) => void a.set(k, v),
    removeAttribute: (k: string) => void a.delete(k),
    get attributes() { return [...a.keys()].map((n) => ({ name: n })); },
    remove: () => { removed = true; },
  };
  return { el: el as unknown as Element, attrs: () => Object.fromEntries(a), removed: () => removed };
}

describe("the sanitizer's one config", () => {
  it("turns data attributes off, and lets back in only the tooltip, by its exact name", () => {
    expect(SANITIZE.ALLOW_DATA_ATTR).toBe(false);
    expect(SANITIZE.ADD_ATTR).toEqual(["data-mtip"]);
    // Nothing an event listener reads: never an act, its argument, a context menu, a commit, a field.
    for (const name of ["data-act", "data-arg", "data-ctx", "data-commit", "data-enter", "data-field"]) {
      expect(SANITIZE.ADD_ATTR as string[], name).not.toContain(name);
    }
    // A tooltip is a sentence: one that starts like a URL scheme ("Note: …") is kept.
    expect(SANITIZE.ADD_URI_SAFE_ATTR).toEqual(["data-mtip"]);
  });

  it("the tooltip it lets through is set as text and dispatches nothing", () => {
    expect(tipSrc).toMatch(/const text = mark\.getAttribute\("data-mtip"\);/);
    expect(tipSrc).toMatch(/b\.textContent = text;/);
    expect(tipSrc).not.toMatch(/innerHTML|dispatch\(/);
  });

  it("forbids a style sheet, an inline style, a form and the controls that submit or open over the page", () => {
    for (const tag of ["style", "form", "button", "select", "option", "textarea"]) expect(SANITIZE.FORBID_TAGS, tag).toContain(tag);
    expect(SANITIZE.FORBID_ATTR).toContain("style");
    // `input` is not on the list only because a task list needs its box: the hook keeps that one and nothing else.
    expect(SANITIZE.FORBID_TAGS).not.toContain("input");
  });

  it("the SVG viewer's config is the same rules over the SVG profile", () => {
    expect(SANITIZE_SVG).toEqual({ ...SANITIZE, USE_PROFILES: { svg: true, svgFilters: true } });
  });

  it("every sanitize call in markdown.ts passes it", () => {
    const calls = [...markdownSrc.matchAll(/DOMPurify\.sanitize\(([^\n]*)\)/g)].map((m) => m[1].trim());
    expect(calls).toEqual(["html, lib.SANITIZE", "html, lib.SANITIZE", 'src ?? "", lib.SANITIZE_SVG']);
  });

  it("what the renderer adds itself (a doc image's zoom button) is added after sanitizing", () => {
    const at = markdownSrc.indexOf("export function renderMarkdown(");
    const fn = markdownSrc.slice(at, markdownSrc.indexOf("\n}\n", at));
    expect(fn.indexOf("DOMPurify.sanitize(")).toBeGreaterThan(0);
    expect(fn.indexOf("enhance(clean)")).toBeGreaterThan(fn.indexOf("DOMPurify.sanitize("));
    // …and `enhance` is the only place in the file that writes an act.
    const enhance = markdownSrc.slice(markdownSrc.indexOf("function enhance("));
    expect(enhance).toContain('btn.setAttribute("data-act", "docImgZoom");');
    expect(markdownSrc.slice(0, markdownSrc.indexOf("function enhance("))).not.toMatch(/setAttribute\("data-a/);
  });
});

describe("a body's class names", () => {
  it("keeps the ones the renderer writes or reads", () => {
    expect(bodyClasses("language-ts")).toBe("language-ts");
    expect(bodyClasses("language-c++")).toBe("language-c++");
    expect(bodyClasses("cnpy-doclink is-broken")).toBe("cnpy-doclink is-broken");
    expect(bodyClasses("cnpy-doclink-arch")).toBe("cnpy-doclink-arch");
  });

  it("drops every other, the app's own included (several lay an element over the whole window)", () => {
    // The reason, in the stylesheet: these are `position:fixed; inset:0`.
    for (const cls of ["cnpy-lightbox", "cnpy-cmodal", "cnpy-dd-layer"]) {
      expect(cssSrc, cls).toMatch(new RegExp(`\\.${cls} \\{ position:fixed; inset:0;`));
      expect(bodyClasses(cls), cls).toBe("");
    }
    expect(bodyClasses("cnpy-lightbox language-js  cnpy-hit evil")).toBe("language-js");
    expect(bodyClasses("")).toBe("");
  });
});

describe("the hook (`tidyElement`)", () => {
  it("filters an element's class, and removes the attribute when nothing is left", () => {
    const a = standIn("a", { href: "https://example.invalid/", class: "cnpy-lightbox cnpy-doclink" });
    tidyElement(a.el);
    expect(a.attrs()).toEqual({ href: "https://example.invalid/", class: "cnpy-doclink" });
    const b = standIn("svg", { class: "cnpy-cmodal", viewBox: "0 0 1 1" });
    tidyElement(b.el);
    expect(b.attrs()).toEqual({ viewBox: "0 0 1 1" });
    expect(a.removed() || b.removed()).toBe(false);
  });

  it("a task list's box stays: a disabled checkbox, ticked or not, with nothing else on it", () => {
    const open = standIn("input", { disabled: "", type: "checkbox" });
    tidyElement(open.el);
    expect(open.attrs()).toEqual({ disabled: "", type: "checkbox" });
    const raw = standIn("input", { type: "checkbox", checked: "", name: "n", id: "homeQ", value: "v", class: "hm-bar-in" });
    tidyElement(raw.el);
    expect(raw.attrs()).toEqual({ type: "checkbox", checked: "", disabled: "" });
    expect(open.removed() || raw.removed()).toBe(false);
  });

  it("any other input goes", () => {
    for (const type of ["text", "submit", "image", "file", "hidden", "password", ""]) {
      const x = standIn("input", type ? { type, name: "q" } : { name: "q" });
      tidyElement(x.el);
      expect(x.removed(), type || "(no type)").toBe(true);
    }
  });
});

describe("what the renderer writes BEFORE sanitizing survives the config (doc-page.ts `linkedBody`)", () => {
  const out = linkedBody("See [[auth]], [[old|the old one]] and [[nope]].", {
    links: [{ slug: "auth", title: "Auth flow", path: ["Note: Engineering"] } as never],
    broken_links: ["nope"],
    archived_links: [{ slug: "old", title: "Old runbook" } as never],
  });

  it("draws the three kinds of link", () => {
    expect(out).toContain('<a class="cnpy-doclink" href="#doc/auth"');
    expect(out).toContain('<span class="cnpy-doclink-arch">the old one ');
    expect(out).toContain('<span class="cnpy-doclink is-broken"');
  });

  it("every class it writes is one a body keeps", () => {
    const classes = [...out.matchAll(/class="([^"]*)"/g)].map((m) => m[1]);
    expect(classes.length).toBeGreaterThanOrEqual(3);
    for (const c of classes) expect(bodyClasses(c), c).toBe(c);
  });

  it("the only data attribute it writes is the tooltip", () => {
    const names = new Set([...out.matchAll(/\s(data-[a-z-]+)=/g)].map((m) => m[1]));
    expect([...names]).toEqual(["data-mtip"]);
  });

  it("the Archived mark's inline style does not survive, so the stylesheet restates its look", () => {
    expect(out).toMatch(/<span class="cnpy-doclink-arch">[^<]*<span data-mtip="[^"]*" style="display:inline-flex;align-items:center;gap:5px;font-size:11\.5px;color:var\(--fg-70\);white-space:nowrap"><svg [^>]*style="flex:none;display:block;color:var\(--fg-40\)"/);
    expect(cssSrc).toContain(".cnpy-doclink-arch > span { display:inline-flex; align-items:center; gap:5px; font-size:11.5px; color:var(--fg-70); white-space:nowrap; }");
    expect(cssSrc).toContain(".cnpy-doclink-arch > span > svg { flex:none; display:block; color:var(--fg-40); }");
  });
});
