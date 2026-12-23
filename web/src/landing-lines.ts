// The lines behind the landing's hero: bands of small ticks that come in from both edges of the page and narrow into the
// app. A band is one day of work on Trov and its thickness is that day's commits. Drawn on a canvas at the hero's real
// size and pixel density, in the page's own accent, so it is never stretched or cut off; drawn again when the hero
// changes size or the theme changes. Under a narrow window there is no room beside the app, so it stands in the strip
// under it. Decoration only: `aria-hidden`, still, and absent with no script. The host is `data-keep` (morph.ts), so a
// rerender leaves the canvas alone.
import { uiScale } from "./zoom";

/** Commits to Trov, one entry for each day that had any. */
const DAYS = [1, 14, 2, 4, 14, 47, 55, 81, 5, 56, 3, 1, 13, 9, 2, 1, 47, 6, 2, 4, 2, 3, 2, 21, 13, 1, 2, 2, 37, 27, 20, 35];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (v: number): number => { const x = Math.max(0, Math.min(1, v)); return x * x * (3 - 2 * x); };
/** A small seeded generator, so the drawing is the same one every time. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface LinesBox {
  /** The hero, and the app window inside it, in CSS px. */
  w: number; h: number; app: { left: number; top: number; bottom: number };
}
/** Less room than this beside the app, and the drawing stands under it instead. */
export const SIDE_MIN = 110;
/** Where the drawing goes: its top, how far in it has narrowed by, and how tight. Pure (tested). */
export function linesLayout(b: LinesBox): { strip: boolean; top: number; reach: number; mid: number; narrow: number; gap: number } {
  const strip = b.app.left < SIDE_MIN, top = strip ? b.app.bottom + 10 : b.app.top + 8;
  const side = strip ? Math.min(b.w * 0.4, 200) : b.app.left, scale = Math.max(0.42, Math.min(1.9, (side / 384) * 1.15));
  return { strip, top, reach: strip ? b.w * 0.5 : b.app.left * 1.12, mid: top + (b.h - top) * 0.46, narrow: strip ? 0.16 : 0.3, gap: Math.max(4, 6 * Math.sqrt(scale)) * 0.95 };
}

/** Draws the lines into a canvas the size of `b`. The share cards draw theirs with it too (scripts/og/render.mjs). */
export function paint(g: CanvasRenderingContext2D, b: LinesBox, ink: string): void {
  const L = linesLayout(b), m = b.h - L.top, half = b.w / 2, total = DAYS.reduce((a, d) => a + Math.sqrt(d) + 0.8, 0);
  g.beginPath(); g.rect(0, L.top - 2, b.w, b.h); g.clip(); g.fillStyle = ink;
  for (const flip of [false, true]) {
    const rnd = seeded(flip ? 9 : 8);
    // `t` runs across the bands, `u` along them from the page's edge to its middle.
    const at = (t: number, u: number): [number, number] => {
      const x = u * half, y = lerp(L.top + 6 + m * 1.02 * t, L.mid + (t - 0.5) * m * L.narrow, smooth(x / L.reach));
      return [flip ? b.w - x : x, y];
    };
    const n = Math.max(12, Math.round((half * 1.15) / L.gap));
    let from = 0;
    for (const d of DAYS) {
      const to = from + (Math.sqrt(d) + 0.8) / total, thick = (0.5 / n) * Math.min(1, 0.3 + Math.sqrt(d) / 9);
      g.beginPath();
      for (let j = 0; j <= n; j++) {
        // One tick: thin at its inner end, thick at its outer one, and never quite the same length as the next.
        const u = j / n, a = lerp(from, to, 0.1 + rnd() * 0.16), z = lerp(from, to, 0.93);
        g.moveTo(...at(a, u - thick * 0.35)); g.lineTo(...at(z, u - thick)); g.lineTo(...at(z, u + thick)); g.lineTo(...at(a, u + thick * 0.35)); g.closePath();
      }
      g.fill();
      from = to;
    }
  }
}

function draw(host: HTMLElement, hero: HTMLElement): void {
  const pic = [...hero.querySelectorAll<HTMLElement>(".site-shot img")].find((el) => el.offsetParent !== null);
  if (!pic) return;
  const k = 1 / uiScale(), H = hero.getBoundingClientRect(), I = pic.getBoundingClientRect(); // screen px (zoom.ts)
  const box: LinesBox = { w: Math.ceil(H.width * k), h: Math.ceil(H.height * k), app: { left: (I.left - H.left) * k, top: (I.top - H.top) * k, bottom: (I.bottom - H.top) * k } };
  if (!box.w || !box.h) return;
  const canvas = document.createElement("canvas"), g = canvas.getContext("2d");
  if (!g) return;
  const dpr = Math.min(2, (window.devicePixelRatio || 1) * uiScale());
  canvas.width = Math.round(box.w * dpr); canvas.height = Math.round(box.h * dpr);
  canvas.style.width = `${box.w}px`; canvas.style.height = `${box.h}px`;
  g.scale(dpr, dpr);
  paint(g, box, getComputedStyle(host).color);
  host.replaceChildren(canvas);
}

let watching: ResizeObserver | null = null;
let watched: HTMLElement | null = null;

/** Draw, and keep it drawn. Called after every render of the landing (landing-motion.ts), which is also how it follows
 *  the theme: the host's own colour is the ink. */
export function mountHeroLines(root: ParentNode): void {
  const host = root.querySelector<HTMLElement>(".site-hero-lines"), hero = host?.parentElement ?? null;
  if (!host || !hero) { unmountHeroLines(); return; }
  draw(host, hero);
  if (watched === hero || typeof ResizeObserver === "undefined") return;
  unmountHeroLines();
  watched = hero;
  let frame = 0;
  watching = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => draw(host, hero)); });
  watching.observe(hero);
  for (const el of hero.querySelectorAll(".site-shot img")) watching.observe(el); // the other theme's, the other width's
}
export function unmountHeroLines(): void {
  watching?.disconnect();
  watching = watched = null;
}
