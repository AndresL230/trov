// What Trov's MCP tools cost a client that loads every one of them up front.
//
//   node scripts/mcp-size.mjs            per tool and in total, largest first
//   node scripts/mcp-size.mjs --json     the same as JSON ({ total, tools })
//   node scripts/mcp-size.mjs --dump     the tools as measured, one JSON array (for a side-by-side comparison)
//
// It builds the REAL server (src/mcp.ts, through src/mcp-catalog.ts `mcpToolsListed`) and asks it for `tools/list`
// with the SDK's own client, for the largest set there is: an admin, with the sandbox tools on. Nothing is read from
// a database and nothing touches the network.
//
// What is counted: each tool's { name, description, inputSchema } as JSON, which is what a client puts in front of a
// model. Titles and annotations are for the client's own prompts, so they are left out (their size is printed apart).
// The estimate is characters / 4, rounded up: no tokenizer is a dependency here, and clients use different ones.
// test/mcp.size.test.ts holds the total under a ceiling, counted the same way (`toolSize`, src/mcp-catalog.ts).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const flag = (name) => process.argv.includes(name);

const server = await createServer({
  configFile: false,
  root: path.join(ROOT, "web"),
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  // `agents/mcp` needs workerd, and it only carries requests: registering a tool never calls it (web/site-build.ts does the same).
  plugins: [{
    name: "trov:stub-agents-mcp",
    enforce: "pre",
    resolveId: (id) => (id === "agents/mcp" ? "\0trov:agents-mcp" : null),
    load: (id) => (id === "\0trov:agents-mcp" ? "export const createMcpHandler = () => { throw new Error('not here'); };" : null),
  }],
  resolve: { alias: { "@shared": path.join(ROOT, "shared") } },
  optimizeDeps: { noDiscovery: true, include: [] },
  ssr: { noExternal: ["agents"] },
});

try {
  const { mcpToolsListed, toolSize } = await server.ssrLoadModule(`/@fs${path.join(ROOT, "src", "mcp-catalog.ts")}`);
  const { tools, instructions } = await mcpToolsListed({ role: "admin", sandboxes: true });
  const rows = tools.map((t) => ({ name: t.name, ...toolSize(t) })).sort((a, b) => b.chars - a.chars);
  const chars = rows.reduce((n, r) => n + r.chars, 0);
  const total = { tools: tools.length, chars, tokens: Math.ceil(chars / 4) };
  if (flag("--dump")) {
    console.log(JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })), null, 2));
  } else if (flag("--json")) {
    console.log(JSON.stringify({ total, instructions: instructions.length, tools: rows }, null, 2));
  } else {
    const line = (name, c, d, t) => console.log(`${name.padEnd(26)}${String(c).padStart(8)}${String(d).padStart(13)}${String(t).padStart(9)}`);
    line("tool", "chars", "description", "~tokens");
    for (const r of rows) line(r.name, r.chars, r.description, r.tokens);
    line(`total (${total.tools} tools)`, total.chars, rows.reduce((n, r) => n + r.description, 0), total.tokens);
    const extra = JSON.stringify(tools).length - JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))).length;
    console.log(`\nNot counted: titles and annotations (${extra} chars) and the server's instructions (${instructions.length} chars, sent once).`);
    console.log("~tokens = characters / 4.");
  }
} finally {
  await server.close();
}
