// The landing's line drawings (landing.ts): one per section, in hairlines and small squares like the frame they sit
// in (web-ui.md › The signed-out site). Each says something true and carries a sentence for a screen reader; the
// picture itself is `aria-hidden`. Colours are tokens, so a drawing follows its band's theme. The lines draw
// themselves once with the page's reveal (`.site-draw`, `.site-fan`: trov.css) and rest whole.
import { trovMark } from "@shared/mark";
import { MCP_TOOL_NAMES } from "@shared/mcp-tools.generated";
import { MCP_TOOL_GROUPS } from "@shared/mcp-tools-core";

const at = (ms: number) => `--d:${Math.round(ms)}ms;`;
const ROW = 40; // one label row of a fan, in px (trov.css `.site-rows > li`)

/** `n` rows' lines gathered into one (`in`) or one line shared out to them (`out`), square-cornered. It stretches
 *  sideways to its column and keeps its height, so the lines always meet the rows. */
export function fan(n: number, dir: "in" | "out", ms = 0): string {
  const h = n * ROW, y = (i: number) => (i + 0.5) * ROW;
  const [a, b] = dir === "in" ? [0, 100] : [100, 0];
  const d = `${Array.from({ length: n }, (_, i) => `M${a} ${y(i)}H50`).join("")}${n > 1 ? `M50 ${y(0)}V${y(n - 1)}` : ""}M50 ${h / 2}H${b}`;
  return `<svg class="site-fan is-${dir}" viewBox="0 0 100 ${h}" height="${h}" preserveAspectRatio="none" style="${at(ms)}"><path d="${d}" vector-effect="non-scaling-stroke"></path></svg>`;
}
const rows = (names: readonly string[], cls: string, ms: number) =>
  `<ul class="site-rows ${cls}">${names.map((n, i) => `<li class="site-st" style="${at(ms + i * 50)}"><span>${n}</span></li>`).join("")}</ul>`;

/** The hero: what a team keeps, on lines that all run into Trov. */
export function heroArt(): string {
  return `<div class="site-hub" aria-hidden="true">
      ${rows(["Docs", "Decisions", "Tickets", "Roadmap", "Feed"], "is-l", 200)}
      ${fan(5, "in", 420)}
      <div class="site-hub-mark site-st st-pop" style="${at(760)}">${trovMark(40, "currentColor")}</div>
      ${fan(5, "out", 860)}
      ${rows(["Reviews", "Handoffs", "Prompts", "Artifacts", "Deploys"], "is-r", 1000)}
    </div>`;
}

/** How it works: the team's record is the main line. A session branches off it, works, and records; its change only
 *  joins the line through a person. A rejected one goes nowhere, and is kept. Drawn wide; under 1100px the same five
 *  points are a list on one rail (`gateSteps`). */
export function gateArt(): string {
  const st = (ms: number, inner: string) => `<g class="site-st" style="${at(ms)}">${inner}</g>`;
  const line = (d: string, ms: number, cls = "") => `<path class="site-draw${cls}" pathLength="1" style="${at(ms)}" d="${d}"></path>`;
  const sq = (x: number, y: number, r: number, cls: string) => `<rect class="${cls}" x="${x - r}" y="${y - r}" width="${r * 2}" height="${r * 2}"></rect>`;
  const t = (x: number, y: number, text: string, cls = "", anchor = "middle") => `<text x="${x}" y="${y}" text-anchor="${anchor}"${cls ? ` class="${cls}"` : ""}>${text}</text>`;
  const step = (x: number, ms: number, a: string, b: string) => st(ms, `${sq(x, 300, 6, "is-agent")}${t(x, 334, a, "is-code")}${t(x, 356, b, "is-sub")}`);
  return `<svg class="site-gate" viewBox="0 0 1200 400" aria-hidden="true">
      ${line("M0 110H890", 0)}
      ${t(48, 92, "Your team's record", "is-lane", "start")}
      ${st(200, `${sq(300, 110, 7, "is-main")}${t(300, 82, "Rate limiting", "is-strong")}${t(300, 146, "version 2", "is-sub")}`)}
      ${line("M300 110M360 110V300H890V252", 500, " is-agent")}
      ${st(500, t(48, 305, "An agent's session", "is-lane", "start"))}
      ${step(450, 800, "load-context", "reads what is settled")}
      ${step(620, 1050, "works", "as it does now")}
      ${step(790, 1300, "record-session", "proposes a change")}
      ${st(1650, `<rect class="is-card" x="780" y="156" width="220" height="96"></rect>${t(890, 184, "A person decides", "is-strong")}
        <rect class="is-btn" x="796" y="202" width="90" height="34"></rect>${t(841, 224, "Reject")}<rect class="is-go" x="894" y="202" width="90" height="34"></rect>${t(939, 224, "Promote", "is-on")}`)}
      ${line("M890 156V110", 2100, " is-agent")}
      ${line("M890 110H1200", 2300, " is-new")}
      ${st(2300, `${sq(890, 110, 8, "is-live")}`)}
      ${st(2600, `${t(1040, 82, "Rate limiting", "is-strong")}${sq(1040, 110, 7, "is-live")}${t(1040, 146, "version 3, live", "is-sub")}`)}
      ${st(2100, `<path class="is-off" d="M1000 219H1090"></path>${sq(1096, 219, 5, "is-hollow")}${t(1114, 215, "rejected:", "is-sub", "start")}${t(1114, 233, "kept, not live", "is-sub", "start")}`)}
    </svg>`;
}
/** The same five points in words: the drawing's text for a screen reader, and the drawing itself on a narrow page. */
export const GATE_STEPS = [
  { t: "Your agent loads what is settled", d: "Docs, decisions and tickets, before it starts." },
  { t: "It works as it does now", d: "Trov stays out of the way." },
  { t: "It records the session when you ask", d: "What shipped goes to the feed. Doc changes are proposed." },
  { t: "A person promotes or rejects", d: "No agent tool can. A rejected change is kept, not live." },
  { t: "The new version is live", d: "The next session loads it." },
] as const;
export function gateSteps(): string {
  return `<ol class="site-gate-steps">${GATE_STEPS.map((s, i) => `<li${i === 3 ? ' class="is-gate"' : i === 4 ? ' class="is-live"' : ""}><b>${s.t}</b><span>${s.d}</span></li>`).join("")}</ol>`;
}

/** For agents: every tool the server registers, one square each, by group. The groups and the count are the server's
 *  own list (shared/mcp-tools.generated.ts), so the drawing cannot show a tool that is not there. A tool only an admin
 *  is given is a hollow square. */
export function toolGrid(): string {
  const registered = new Set(MCP_TOOL_NAMES.map((t) => t.name));
  const admin = new Set(MCP_TOOL_NAMES.filter((t) => t.admin).map((t) => t.name));
  let n = 0;
  return `<ul class="site-tools">${MCP_TOOL_GROUPS.map((g) => ({ g, names: g.tools.filter((x) => registered.has(x)) })).filter((x) => x.names.length).map(({ g, names }) => `<li${names.every((x) => admin.has(x)) ? ' class="is-admin"' : ""}>
        <span class="site-tools-l">${g.label}</span>
        <span class="site-tools-sq" aria-hidden="true">${names.map((name) => `<i class="site-st st-pop" title="${name}" style="${at(150 + n++ * 22)}"></i>`).join("")}</span>
        <span class="site-tools-n">${names.length}<span class="cnpy-sr"> tools: ${names.join(", ")}</span></span>
      </li>`).join("")}</ul>`;
}

/** Run it yourself: what a deployment is, inside one Cloudflare account (SELF_HOSTING.md). */
export function selfHostArt(): string {
  return `<div class="site-own" aria-hidden="true">
      <ul class="site-rows is-l"><li><span>You</span></li><li><span>Agents</span></li></ul>
      ${fan(2, "in", 150)}
      <div class="site-own-box">
        <span class="site-own-l">Your Cloudflare account</span>
        <div class="site-own-w site-st" style="${at(400)}">${trovMark(22, "currentColor")}<span>Worker</span></div>
        ${fan(3, "out", 550)}
        <ul class="site-rows is-r">${["D1 database", "R2 bucket", "3 cron triggers"].map((x, i) => `<li class="site-st" style="${at(800 + i * 90)}"><span>${x}</span></li>`).join("")}</ul>
      </div>
    </div>`;
}
