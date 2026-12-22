// The landing's pictures of the app (landing.ts): real screens of a seeded organization, captured at 2x from the built
// app, never drawn. A module's is a whole piece of its screen laid out at the panel's own width; the hero's is the whole
// Home window. Each has a light and a dark version (trov.css shows the page theme's), and one laid out for a phone.
// The files are `web/public/site/<name>-<d|p>-<light|dark>.webp` and `win-<w>x<h>-<theme>.webp`; `SHOTS` holds the size
// each is shown at, so the page never shifts as they load (test/render.landing-shots.test.ts holds it to the files).

/** [wide, phone], each [width, height] in CSS px. */
export const SHOTS = {
  review: [[620, 444], [342, 521]],
  ask: [[620, 396], [342, 453]],
  tickets: [[620, 408], [342, 337]],
  roadmap: [[620, 449], [342, 274]],
  library: [[620, 409], [342, 340]],
  feed: [[620, 428], [342, 378]],
  repo: [[620, 441], [342, 411]],
  handoffs: [[620, 450], [342, 536]],
  links: [[620, 448], [342, 355]],
  sandboxes: [[620, 454], [342, 433]],
  mywork: [[620, 453], [342, 464]],
  artifacts: [[620, 354], [342, 272]],
  howlist: [[404, 310], [342, 461]],
  howdetail: [[604, 364], [342, 445]],
} as const;
export type ShotName = keyof typeof SHOTS;

/** The hero's window, by the page's width: [up to, width, height]; the last is the one a laptop gets. */
export const WINDOWS = [[640, 344, 600], [999, 600, 654], [1247, 840, 664], [null, 1200, 704]] as const;

const THEMES = ["light", "dark"] as const;
const DIR = "/site";
const img = (src: string, w: number, h: number, alt: string, first = false) =>
  `<img src="${DIR}/${src}.webp" width="${w}" height="${h}" alt="${alt}"${first ? ' fetchpriority="high"' : ""} loading="lazy" decoding="async">`;
const source = (max: number, src: string, w: number, h: number) =>
  `<source media="(max-width:${max}px)" srcset="${DIR}/${src}.webp" width="${w}" height="${h}">`;

/** A piece of the app. Both themes are in the markup and only the shown one is fetched: the other is `display:none`,
 *  and every one is lazy. */
export function shot(name: ShotName, alt: string): string {
  const [[w, h], [pw, ph]] = SHOTS[name];
  return `<div class="site-shot">${THEMES.map((t) => `<picture class="is-${t}">${source(719, `${name}-p-${t}`, pw, ph)}${img(`${name}-d-${t}`, w, h, alt)}</picture>`).join("")}</div>`;
}

/** The hero's picture for one width and theme, without its folder and ending. */
const win = (w: number, h: number, theme: string) => `win-${w}x${h}-${theme}`;

/** The whole Home window, first in line. Lazy as well, so the other theme's, which is not shown, is never fetched. A lazy
 *  picture is asked for only once the page is laid out, so `heroPreload` asks for the shown one from the head. */
export function heroShot(alt: string): string {
  const last = WINDOWS[WINDOWS.length - 1];
  return `<div class="site-shot">${THEMES.map((t) => `<picture class="is-${t}">${WINDOWS.map(([max, w, h]) => max === null ? "" : source(max, win(w, h, t), w, h)).join("")}${img(win(last[1], last[2], t), last[1], last[2], alt, true)}</picture>`).join("")}</div>`;
}

/** The hero's picture, asked for from the page's head (site-prerender.ts), before the stylesheet is in: an inline script,
 *  because which of the eight it is depends on the stored theme (`readDark`, the JavaScript that sets `d` to
 *  whether it is dark) as well as the width. It picks by the very media queries the `<source>`s carry, so the page's own
 *  request is the same file, and it is one download. With scripting off the page asks for its pictures itself. */
export function heroPreload(readDark: string): string {
  const files = WINDOWS.map(([max, w, h]) => [max === null ? "all" : `(max-width:${max}px)`, win(w, h, "")]);
  return `<script>(function(){${readDark}var w=${JSON.stringify(files)},i=0;while(!matchMedia(w[i][0]).matches)i++;var l=document.createElement("link");l.rel="preload";l.as="image";l.type="image/webp";l.fetchPriority="high";l.href="${DIR}/"+w[i][1]+(d?"dark":"light")+".webp";document.head.appendChild(l)})()</script>`;
}
