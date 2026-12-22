/**
 * The landing's pictures of the app (web/src/landing-shots.ts): each is shown at half its file's pixels, so the size
 * written in the page is the picture's own and nothing moves as they load; every file is used, and every file the page
 * asks for is there. Retaken with a new size? Change `SHOTS` (web-ui.md › The pictures of the app).
 */
import { describe, it, expect } from "vitest";
import { SHOTS, WINDOWS, heroPreload, heroShot, shot, type ShotName } from "../web/src/landing-shots";
import { landingView } from "../web/src/landing";
import { TOUR_TABS } from "../web/src/site-feature-core";
import { loadWebChunks } from "./helpers/web-chunks";

loadWebChunks();

const FILES = import.meta.glob("../web/public/site/*", { query: "?inline", import: "default", eager: true }) as Record<string, string>;
const files = new Map(Object.entries(FILES).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]));

/** A WebP's pixel size, from its first chunk (VP8, VP8L or VP8X). */
function webpSize(dataUrl: string): [number, number] {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1).slice(0, 64));
  const b = (i: number) => bin.charCodeAt(i), kind = bin.slice(12, 16);
  if (kind === "VP8 ") return [(b(26) | (b(27) << 8)) & 0x3fff, (b(28) | (b(29) << 8)) & 0x3fff];
  if (kind === "VP8L") { const n = b(21) | (b(22) << 8) | (b(23) << 16) | (b(24) << 24); return [(n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1]; }
  if (kind === "VP8X") return [1 + (b(24) | (b(25) << 8) | (b(26) << 16)), 1 + (b(27) | (b(28) << 8) | (b(29) << 16))];
  throw new Error(`not a WebP: ${kind}`);
}

const THEMES = ["light", "dark"] as const;
const expected = new Map<string, readonly [number, number]>();
for (const [name, [d, p]] of Object.entries(SHOTS)) for (const t of THEMES) { expected.set(`${name}-d-${t}.webp`, d); expected.set(`${name}-p-${t}.webp`, p); }
for (const [, w, h] of WINDOWS) for (const t of THEMES) expected.set(`win-${w}x${h}-${t}.webp`, [w, h]);

describe("landing — the pictures of the app", () => {
  it("are captured at 2x, and each is shown at its own size, in both themes", () => {
    for (const [file, [w, h]] of expected) {
      const url = files.get(file);
      expect(url, `${file} is missing from web/public/site`).toBeDefined();
      expect(webpSize(url as string), file).toEqual([w * 2, h * 2]);
    }
  });

  it("every file in web/public/site is one the page shows", () => {
    expect([...files.keys()].filter((f) => !expected.has(f))).toEqual([]);
  });

  it("the page asks for no file that is not there, and shows every picture there is", () => {
    const html = landingView({ dark: false, signInOpen: false, seen: new Set() });
    const asked = new Set([...html.matchAll(/(?:src|srcset)="\/site\/([^"]+)"/g)].map((m) => m[1]));
    expect([...asked].filter((f) => !files.has(f))).toEqual([]);
    expect([...expected.keys()].filter((f) => !asked.has(f))).toEqual([]);
    for (const t of TOUR_TABS) expect(Object.keys(SHOTS), t.key).toContain(t.key);
  });

  it("every one says what it shows, has its size, and offers a phone its own", () => {
    for (const name of Object.keys(SHOTS) as ShotName[]) {
      const html = shot(name, "Part of a screen");
      expect(html.match(/<img [^>]*alt="Part of a screen"[^>]*>/g)).toHaveLength(2);
      expect(html.match(/<source media="\(max-width:719px\)"/g)).toHaveLength(2);
      expect(html.match(/width="\d+" height="\d+"/g)).toHaveLength(4);
      expect(html).not.toContain("fetchpriority");
    }
    expect(heroShot("Home").match(/<source /g)).toHaveLength((WINDOWS.length - 1) * 2);
  });

  it("the head asks for the hero's shown picture and no other: the page's theme, at the width its own markup picks", () => {
    // The script as a browser runs it, in a window `width` wide: what it puts in the head.
    const asked = (width: number, dark: boolean): Record<string, string>[] => {
      const js = heroPreload(`var d=${dark};`).replace(/^<script>|<\/script>$/g, "");
      const links: Record<string, string>[] = [];
      const matchMedia = (q: string) => ({ matches: q === "all" || width <= Number(/^\(max-width:(\d+)px\)$/.exec(q)?.[1]) });
      new Function("matchMedia", "document", js)(matchMedia, { createElement: () => ({}), head: { appendChild: (l: Record<string, string>) => links.push(l) } });
      return links;
    };
    for (const theme of THEMES) {
      const picture = heroShot("Home").split("<picture ").find((x) => x.startsWith(`class="is-${theme}"`)) ?? "";
      for (const width of [360, 640, 641, 999, 1000, 1247, 1248, 1920]) {
        const own = [...picture.matchAll(/<source media="\(max-width:(\d+)px\)" srcset="([^"]+)"/g)].find((m) => width <= Number(m[1]))?.[2] ?? /<img src="([^"]+)"/.exec(picture)?.[1];
        expect(asked(width, theme === "dark"), `${theme} ${width}`).toEqual([{ rel: "preload", as: "image", type: "image/webp", fetchPriority: "high", href: own }]);
      }
    }
  });
});
