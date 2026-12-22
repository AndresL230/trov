// The landing's one small drawing (landing.ts): For agents, a square for every tool the server registers. Its colours are
// tokens and its count is the server's own. The lines behind the hero are landing-lines.ts; the pictures of the app,
// landing-shots.ts.
import { MCP_TOOL_NAMES } from "@shared/mcp-tools.generated";
import { MCP_TOOL_GROUPS } from "@shared/mcp-tools-core";

const at = (ms: number) => `--d:${Math.round(ms)}ms;`;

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
