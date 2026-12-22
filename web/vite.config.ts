import { defineConfig } from "vite";
import path from "node:path";
import { siteInputs, sitePages } from "./site-build";
import { instanceConstants, instanceDefine, instanceFromEnv } from "./instance-build";

// The instance this build is for (web/instance-build.ts): none of its variables set is trov.dev.
const instance = instanceFromEnv();
// A self-hosted build that does not know its address yet (a Deploy-button build, `PUBLIC_ORIGIN` empty) still writes
// trov.dev's origin into the prerendered public docs and llms.txt: say so. The Worker's own answers use the request's.
if (instance?.selfHosted && !instance.publicOrigin) {
  console.warn("trov build: TROV_SELF_HOSTED is set without TROV_PUBLIC_ORIGIN, so the prerendered public docs and llms.txt name https://trov.dev. Set PUBLIC_ORIGIN and rebuild (pnpm run self-host:upgrade).");
}

export default defineConfig({
  root: __dirname,
  build: {
    outDir: path.join(__dirname, "dist"),
    emptyOutDir: true,
    // The inputs are the public site's pages — one per entry of shared/site-pages.ts (/, /pricing, /terms,
    // /privacy and the 404 page: `<name>.html`, which the assets binding serves at `/<name>`) — and the app
    // shell (app.html). None is a file in web/: site-build.ts writes each, prerendered.
    rollupOptions: { input: siteInputs() },
  },
  plugins: [instanceConstants(instance), sitePages(instance)],
  define: instanceDefine(instance),
  resolve: {
    alias: { "@shared": path.join(__dirname, "..", "shared") },
  },
});
