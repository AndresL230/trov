// The public pages at build time (docs/architecture/web-ui.md › The public pages, for crawlers). Every
// page of shared/site-pages.ts, and the app shell, is a Vite input whose HTML this plugin WRITES: there is
// no .html file in web/ to keep in step, so adding a page is one entry in that list. It also writes the
// assets binding's `_redirects` and `_headers` from the same list, the self-hosted fonts' stable copies
// under /fonts/ (shared/fonts.ts) for the pages the Worker renders itself, and the files that are not
// pages: each docs page's Markdown (`/docs/<page>.md`), `/pricing.md`, `/llms.txt` and `/llms-full.txt`.
// The documents come from web/src/site-prerender.ts — the app's real renderers, run in Node through
// Vite's own module loader (the same `@shared` alias), so a page is prerendered from exactly the code
// that boots it.
//
// FIRST, the MCP tool list: src/mcp-catalog.ts builds the real MCP server and lists its tools, and the
// result is written to shared/mcp-tools.generated.ts (only when it changed) BEFORE anything reads it — the
// tools reference, llms-full.txt and the landing's count all come from that file, so a build can never
// ship a stale list (test/mcp-catalog.test.ts fails while the committed copy differs).
import path from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Plugin } from "vite";
import { APP_SHELL_PATH, SITE_PAGES, assetHeaders, assetRedirects, sitePageFile } from "../shared/site-pages";
import { generatedToolsModule, type McpToolDoc } from "../shared/mcp-tools-core";
import { FONTS_PATH, FONT_FILES, FONT_LICENSES } from "../shared/fonts";
import { NOTICES_PATH } from "../shared/legal-core";
import type { InstanceConfig } from "./src/instance";
import { instanceConstants, instanceDefine, swapOrigin, swapRepo } from "./instance-build";

const WEB = __dirname;
const ROOT = path.join(WEB, "..");
/** The app shell's input, served at APP_SHELL_PATH. */
const APP_SHELL = path.join(WEB, `${APP_SHELL_PATH.slice(1)}.html`);
/** Written from the MCP server's own tool list (src/mcp-catalog.ts). */
export const GENERATED_TOOLS = path.join(ROOT, "shared", "mcp-tools.generated.ts");

/** The build's inputs: one per public page (served from `<name>.html`) and the app shell. */
export function siteInputs(): Record<string, string> {
  return {
    ...Object.fromEntries(SITE_PAGES.map((p) => [p.key, path.join(WEB, sitePageFile(p))])),
    app: APP_SHELL,
  };
}

type Prerender = typeof import("./src/site-prerender");
/** src/mcp-catalog.ts's one export (typed here: this file is checked with the web's tsconfig, not the Worker's). */
type Catalog = { mcpToolCatalog(): Promise<McpToolDoc[]> };

/** `agents/mcp` reaches `cloudflare:workers`, which Node cannot load. Its one export (`createMcpHandler`,
 *  the Streamable HTTP adapter) is not part of registering a tool, so the catalog's loader stubs it. */
const stubAgents: Plugin = {
  name: "trov:stub-agents-mcp",
  enforce: "pre",
  resolveId: (id) => (id === "agents/mcp" ? "\0trov:agents-mcp" : null),
  load: (id) => (id === "\0trov:agents-mcp" ? `export const createMcpHandler = () => { throw new Error("not at build time"); };` : null),
};

const writeIfChanged = (file: string, text: string): void => {
  let old: string | null = null;
  try { old = readFileSync(file, "utf8"); } catch { /* new */ }
  if (old !== text) writeFileSync(file, text);
};

/** `_redirects` for someone's own instance (TROV_SELF_HOSTED): trov.dev's pricing and TrovLabs' terms are not its
 *  pages, so each of them, and its Markdown, goes to `/` (the sign-in screen, or the app). */
export function selfHostedRedirects(): string {
  const rules = SITE_PAGES.filter((p) => p.kind === "pricing" || p.kind === "legal").flatMap((p) => [p.path, ...(p.markdown ? [p.markdown] : [])]).map((from) => `${from} / 302`);
  return `# Self-hosted (TROV_SELF_HOSTED): trov.dev's pricing and legal pages are not this instance's.\n${rules.join("\n")}\n`;
}

export function sitePages(instance: Partial<InstanceConfig> | null = null): Plugin {
  let docs = new Map<string, string>();
  let files: Record<string, string> = {};
  return {
    name: "trov:site-pages",
    enforce: "pre",
    // Rendered once per build (and per rebuild under --watch): a throwaway module server lists the MCP
    // tools, then loads the prerender module; every document is made, and the server is closed.
    async buildStart() {
      const server = await createServer({
        configFile: false,
        root: WEB,
        logLevel: "error",
        appType: "custom",
        server: { middlewareMode: true, hmr: false, watch: null },
        plugins: [stubAgents, instanceConstants(instance)],
        define: instanceDefine(instance),
        resolve: { alias: { "@shared": path.join(ROOT, "shared") } },
        optimizeDeps: { noDiscovery: true, include: [] },
        // `agents` is bundled by Vite here, not handed to Node, so the stub above can stand in for it.
        ssr: { noExternal: ["agents"] },
      });
      try {
        const catalog = (await server.ssrLoadModule(`/@fs${path.join(ROOT, "src", "mcp-catalog.ts")}`)) as Catalog;
        writeIfChanged(GENERATED_TOOLS, generatedToolsModule(await catalog.mcpToolCatalog()));
        const mod = (await server.ssrLoadModule("/src/site-prerender.ts")) as Prerender;
        // An instance's own address (web/instance-build.ts) in place of trov.dev's: the page list this file imports
        // is the untransformed one, so its head tags still say https://trov.dev until swapped here.
        const local = (text: string): string => (instance?.publicOrigin ? swapOrigin(text, instance.publicOrigin) : text);
        docs = new Map(SITE_PAGES.map((p) => [path.join(WEB, sitePageFile(p)), local(mod.sitePageHtml(p))]));
        docs.set(APP_SHELL, mod.appShellHtml());
        files = Object.fromEntries(Object.entries(mod.siteFiles()).map(([name, text]) => [name, local(text)]));
        // A change to anything a page was rendered from rebuilds it under `vite build --watch` (the
        // generated tool list is written only when it changed, so it cannot loop).
        for (const id of server.moduleGraph.idToModuleMap.keys()) if (path.isAbsolute(id) && !id.includes("node_modules")) this.addWatchFile(id);
      } finally {
        await server.close();
      }
    },
    resolveId(id) {
      if (docs.has(id)) return id;
      const inWeb = path.join(WEB, id); // "/index.html" as the root-relative id
      return docs.has(inWeb) ? inWeb : null;
    },
    load(id) {
      return docs.get(id) ?? null;
    },
    // What the assets binding is told about these pages: their other spellings (301 to the one URL) and
    // the files never to index — both from the same list — and the text files beside the pages.
    generateBundle() {
      // `/source` points at the commit being built (Workers Builds sets WORKERS_CI_COMMIT_SHA for the build
      // command); a local build, which knows none, points it at the repository (shared/legal-core.ts).
      // An instance (web/instance-build.ts) points `/source` at its own repository, names its own origin in the
      // Markdown's canonical links, and sends trov.dev's pricing and legal pages home. A trov.dev build: unchanged.
      let redirects = assetRedirects(process.env.WORKERS_CI_COMMIT_SHA ?? null);
      let headers = assetHeaders();
      if (instance?.sourceRepo) redirects = swapRepo(redirects, instance.sourceRepo);
      if (instance?.selfHosted) redirects += selfHostedRedirects();
      if (instance?.publicOrigin) headers = swapOrigin(headers, instance.publicOrigin);
      this.emitFile({ type: "asset", fileName: "_redirects", source: redirects });
      this.emitFile({ type: "asset", fileName: "_headers", source: headers });
      for (const [fileName, source] of Object.entries(files)) this.emitFile({ type: "asset", fileName, source });
      // The third-party notices (THIRD-PARTY-NOTICES.txt at the repository's root: what the browser bundle and
      // the Worker include, with their licences), served beside the pages at NOTICES_PATH.
      // An instance's copy names its own address, so its "source of the running version" link is its own `/source`.
      const notices = readFileSync(path.join(ROOT, "THIRD-PARTY-NOTICES.txt"));
      this.emitFile({ type: "asset", fileName: NOTICES_PATH.slice(1), source: instance?.publicOrigin ? swapOrigin(notices.toString("utf8"), instance.publicOrigin) : notices });
      // The self-hosted fonts at a stable path, with their licenses (shared/fonts.ts): the pages the Worker
      // renders itself (OAuth, billing notices) cannot know the hashed /assets/ names trov.css resolves to.
      for (const f of [...FONT_FILES.map((x) => x.file), ...FONT_LICENSES]) {
        this.emitFile({ type: "asset", fileName: `${FONTS_PATH.slice(1)}/${f}`, source: readFileSync(path.join(WEB, "src", "fonts", f)) });
      }
    },
  };
}
