// Open Graph preview images for trov.dev's public pages: 1200 × 630 PNGs in web/public/og/<name>.png,
// served as https://trov.dev/og/<name>.png (the pages' og:image / twitter:image). Authoring-only; no app
// code runs this. The card is scripts/og/template.html, in the look of the landing's hero; this fills it per page.
//
//   node scripts/og/render.mjs                 every page in PAGES
//   node scripts/og/render.mjs pricing terms   just the named ones
//
// Run from anywhere (paths are relative to this file). Needs the `playwright` devDependency with a Chromium
// (`npx playwright install chromium`, or point OG_CHROMIUM at a Chrome/Chromium binary). No network: Geist, the
// site's face (SIL Open Font License 1.1), is the site's own vendored file (web/src/fonts/geist-latin.woff2),
// inlined into the card; the run fails rather than render in a fallback font. Output dir: OG_OUT_DIR overrides
// web/public/og.
//
// ADDING A PAGE is one line in PAGES. The copy is the page's own words — its headline / lede as the page
// shows them — never a claim, number or quote the page itself does not make. Prices come from
// shared/pricing.ts + shared/plans.ts, the mark from shared/mark.ts and the lines from web/src/landing-lines.ts, so
// those cannot drift; the home card's window is the hero's own picture (web/public/site). Anything else
// copied here (the landing hero, a legal lede) must be re-rendered when the page's wording changes.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright";

// esbuild is Vite's dependency, not the repo's own, so pnpm does not link it at the root: resolve it from Vite.
const { build } = createRequire(createRequire(import.meta.url).resolve("vite"))("esbuild");

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const OUT_DIR = process.env.OG_OUT_DIR ?? join(ROOT, "web", "public", "og");
const W = 1200, H = 630;
const SIZE_BUDGET = 250 * 1024; // a soft cap: some crawlers drop large previews (the lines are fine detail: about 100 KB)

// One line per page. name → web/public/og/<name>.png. `path` is the address the card shows, trov.dev<path>.
//   window: what the lifted window at the foot of the card holds, with the hero's lines running into it:
//     "app" the hero's picture of Home · "plans" the offered plans and their prices (shared/) · "address" the page's
//     address. Without one the card is just its words, with the address under them, and there are no lines.
const PAGES = [
  { name: "home", path: "", window: "app", title: "Everything you and your coding agents need, in one place.", lede: "Docs, tickets, roadmap, reviews, handoffs and deploys, for solo developers and small teams who don't want to commit to a big org tool." },
  { name: "pricing", path: "/pricing", window: "plans", title: "Free to start. Pay per seat when you outgrow it.", lede: "Every plan is all of Trov." },
  { name: "terms", path: "/terms", title: "Terms of Service", lede: "These terms cover your use of Trov, the shared context store for teams and their coding agents." },
  { name: "privacy", path: "/privacy", title: "Privacy Policy", lede: "This policy explains what Trov collects, why, who processes it, how long it is kept and what you can ask for." },
  { name: "refunds", path: "/refunds", title: "Refund and Cancellation Policy", lede: "This policy explains how to cancel a paid Trov plan, what happens when you do, and when a payment is refunded." },
  // The public docs (web/src/docs-content.ts): each page's title and its lede, its description in
  // shared/site-pages.ts, word for word. Re-render a card when its page's first lines change.
  { name: "docs-setup", path: "/docs/setup", window: "address", title: "Set up Trov and connect your coding agent", lede: "Sign in, create an organization, connect GitHub and connect your coding agent: everything from a new account to a first session." },
  { name: "docs-connect", path: "/docs/connect", window: "address", title: "Connect Claude Code, Cursor and other MCP clients", lede: "Trov is a remote MCP server at https://trov.dev/mcp. Setup to copy for Claude Code, Claude Desktop, ChatGPT, Cursor, VS Code, Codex, Windsurf and more." },
  { name: "docs-concepts", path: "/docs/concepts", window: "address", title: "How Trov works: agents propose, people decide", lede: "Agents propose and people decide: how Trov keeps what agents read trustworthy, and what live, staged, unpromoted and draft mean." },
  { name: "docs-parallel-sessions", path: "/docs/parallel-sessions", window: "address", title: "Parallel Claude Code sessions without collisions", lede: "Git worktrees keep parallel agent sessions out of each other's files. Ports, databases, CPU and overlapping branches need something else." },
  { name: "docs-handoffs", path: "/docs/handoffs", window: "address", title: "Hand off work between Claude Code sessions", lede: "A good handoff says where the task stands, what is done, what is next and which files changed, so the next session can start without guessing." },
  { name: "docs-team-memory", path: "/docs/team-memory", window: "address", title: "CLAUDE.md, memory or MCP for team knowledge", lede: "Keep rules for one repository in CLAUDE.md. Use a shared store for decisions and docs that several people, repositories or tools need." },
  { name: "docs-mcp-tools", path: "/docs/mcp-tools", window: "address", title: "MCP tools reference", lede: "Every tool Trov's MCP server gives an agent, generated from the server's own registrations: what each does, its arguments, and its errors." },
  { name: "docs-self-hosting", path: "/docs/self-hosting", window: "address", title: "Self-hosting Trov on Cloudflare", lede: "Run Trov on your own Cloudflare account: one Worker, a D1 database, an R2 bucket and three cron triggers. It is free under AGPL-3.0, and you operate it." },
  { name: "docs-faq", path: "/docs/faq", window: "address", title: "Trov FAQ: data, code, agents and self-hosting", lede: "What Trov does with your data and your code, what an agent can change without you, and when you should use something else." },
  { name: "docs-changelog", path: "/docs/changelog", window: "address", title: "Changelog", lede: "What changed in Trov, release by release, newest first." },
];

// ── shared/ as values: one definition of the mark and the prices ────────────────
async function loadShared() {
  const { outputFiles } = await build({
    stdin: {
      contents: `export { TROV_MARK_PATH } from "./shared/mark";
        export { PLANS, OFFERED_PLAN_IDS } from "./shared/plans";
        export { PRICING, formatPrice } from "./shared/pricing";`,
      resolveDir: ROOT, loader: "ts",
    },
    bundle: true, write: false, format: "esm", platform: "neutral", logLevel: "silent",
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The offered plans as web/src/pricing.ts prices them (`priceSlot`): a plan with no price is "Custom pricing" (or
 *  "Pricing to be announced" if self-serve). */
function plansRow({ PLANS, OFFERED_PLAN_IDS, PRICING, formatPrice }) {
  return OFFERED_PLAN_IDS.map((id) => {
    const p = PRICING[id];
    const price = p.price === null ? (p.selfServe ? "Pricing to be announced" : "Custom pricing") : p.price === 0 ? `Up to ${PLANS[id].entitlements.seats} people` : `${formatPrice(p.price)} ${p.per}`;
    return `<div class="plan"><b>${esc(PLANS[id].name)}</b><span>${esc(price)}</span></div>`;
  }).join("");
}

function cardBody(page, shared) {
  const url = esc(`trov.dev${page.path}`);
  const inside = { app: () => `<img src="${HOME}" alt="">`, plans: () => plansRow(shared), address: () => url }[page.window];
  return [
    `<div class="words"><h1${page.title.length > 54 ? ` class="long"` : ""}>${esc(page.title)}</h1>`,
    page.lede ? `<p class="lede">${esc(page.lede)}</p>` : "",
    inside ? "" : `<p class="url">${url}</p>`,
    "</div>",
    inside ? `<div class="win ${page.window}">${inside()}</div>` : "",
  ].join("");
}

/** The hero's lines (`paint`), as a script the card can run: `Lines.paint`. */
async function linesScript() {
  const { outputFiles } = await build({ entryPoints: [join(ROOT, "web", "src", "landing-lines.ts")], bundle: true, write: false, format: "iife", globalName: "Lines", platform: "browser", minify: true, logLevel: "silent" });
  return outputFiles[0].text;
}

// ── Chromium: Playwright's own, else OG_CHROMIUM, else one under PLAYWRIGHT_BROWSERS_PATH ──────────
async function launch() {
  try {
    return await chromium.launch(process.env.OG_CHROMIUM ? { executablePath: process.env.OG_CHROMIUM } : {});
  } catch (err) {
    const dir = process.env.PLAYWRIGHT_BROWSERS_PATH;
    const found = dir && existsSync(dir)
      ? readdirSync(dir).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()
          .map((d) => join(dir, d, "chrome-linux", "chrome")).find((p) => existsSync(p))
      : null;
    if (!found) throw err;
    return chromium.launch({ executablePath: found });
  }
}

/** Width and height from a PNG's IHDR. */
function pngSize(buf) {
  if (buf.toString("ascii", 1, 4) !== "PNG") throw new Error("not a PNG");
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

const only = process.argv.slice(2);
const pages = only.length ? PAGES.filter((p) => only.includes(p.name)) : PAGES;
const unknown = only.filter((n) => !PAGES.some((p) => p.name === n));
if (unknown.length) throw new Error(`unknown page(s): ${unknown.join(", ")} — known: ${PAGES.map((p) => p.name).join(", ")}`);

const shared = await loadShared();
const template = readFileSync(join(HERE, "template.html"), "utf8");
// Geist's latin subset, as the site serves it (shared/fonts.ts), as a data: URL — a page set with setContent
// may not load file: URLs.
const GEIST = `data:font/woff2;base64,${readFileSync(join(ROOT, "web", "src", "fonts", "geist-latin.woff2")).toString("base64")}`;
const HOME = `data:image/webp;base64,${readFileSync(join(ROOT, "web", "public", "site", "win-1200x704-light.webp")).toString("base64")}`;
const LINES = await linesScript();
mkdirSync(OUT_DIR, { recursive: true });

const browser = await launch();
try {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, colorScheme: "light" });
  const tab = await ctx.newPage();
  for (const page of pages) {
    const slots = { mark: shared.TROV_MARK_PATH, body: cardBody(page, shared), kind: page.window ?? "plain", geist: GEIST };
    const html = template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
      if (!(k in slots)) throw new Error(`template.html: unknown slot {{${k}}}`);
      return slots[k];
    });
    await tab.setContent(html, { waitUntil: "load" });
    // Every face the card uses must be Geist, really loaded — never a silent fallback.
    const fontOk = await tab.evaluate(async () => {
      const faces = [...(await document.fonts.load("500 70px Geist", "Trov")), ...(await document.fonts.load("400 27px Geist", "Trov"))];
      await document.fonts.ready;
      return faces.length > 0 && faces.every((f) => f.status === "loaded");
    });
    if (!fontOk) throw new Error("Geist did not load from web/src/fonts/geist-latin.woff2 — refusing to render a fallback font");
    // The lines run from both edges into the window, and end behind it.
    if (page.window) {
      await tab.addScriptTag({ content: LINES });
      await tab.evaluate(async ({ W, H }) => {
        await Promise.all([...document.images].map((i) => i.decode()));
        const canvas = document.querySelector("canvas"), w = document.querySelector(".win").getBoundingClientRect(), g = canvas.getContext("2d");
        canvas.width = W; canvas.height = H;
        Lines.paint(g, { w: W, h: H, app: { left: w.left, top: w.top, bottom: H } }, getComputedStyle(canvas).color);
      }, { W, H });
    }
    // Nothing may run past the card: the words must end clear of the window (or the foot), inside the margins.
    const overflow = await tab.evaluate(({ W, H }) => {
      const floor = (document.querySelector(".win")?.getBoundingClientRect().top ?? H - 40) - 20;
      for (const el of document.querySelectorAll(".brand, .words > *")) {
        const range = document.createRange(); range.selectNodeContents(el); const r = range.getBoundingClientRect();
        if (r.right > W - 50 || r.left < 50 || r.top < 24 || r.bottom > floor) return `"${el.textContent.slice(0, 40)}" reaches the edge or the window`;
      }
      return null;
    }, { W, H });
    if (overflow) throw new Error(`${page.name}: ${overflow} — shorten the copy`);

    const out = join(OUT_DIR, `${page.name}.png`);
    const png = await tab.screenshot({ type: "png", animations: "disabled" });
    const [w, h] = pngSize(png);
    if (w !== W || h !== H) throw new Error(`${page.name}: rendered ${w}×${h}, expected ${W}×${H}`);
    writeFileSync(out, png);
    const kb = (statSync(out).size / 1024).toFixed(1);
    console.log(`${page.name.padEnd(10)} ${w}×${h}  ${kb} KB  ${out.slice(ROOT.length + 1)}${png.length > SIZE_BUDGET ? "  (over the ${SIZE_BUDGET / 1024} KB budget)" : ""}`);
  }
} finally {
  await browser.close();
}
