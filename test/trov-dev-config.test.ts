// wrangler.trov-dev.toml is trov.dev's production config, and the owner's deploy scripts read it (`-c`). Until the
// root wrangler.toml becomes the self-host template behind the Deploy to Cloudflare button (step C5,
// docs/deploying.md › The trov.dev config), the two files must stay byte for byte the same: Workers Builds may
// still deploy production from either one (whichever its production deploy command reads), so a change made to
// one alone would ship or not depending on a dashboard setting. When C5 lands, this first test goes and the
// trov.dev-only pins (crons, REPO_CRON, the hosted-config guard, RESERVED names) keep reading this file.
import { describe, expect, it } from "vitest";
import ROOT from "../wrangler.toml?raw";
import TROV_DEV from "../wrangler.trov-dev.toml?raw";
import pkg from "../package.json";

const scripts = pkg.scripts as Record<string, string>;
const CONFIG = "-c wrangler.trov-dev.toml";

describe("wrangler.trov-dev.toml (trov.dev's production config)", () => {
  it("is identical to wrangler.toml until C5", () => {
    expect(TROV_DEV).toBe(ROOT);
  });

  it("is trov.dev's: Worker trov, D1 trov and trov-preview, R2 trov-artifacts, https://trov.dev", () => {
    expect(TROV_DEV).toMatch(/^name = "trov"$/m);
    expect(TROV_DEV).toMatch(/^account_id = "[0-9a-f]{32}"$/m);
    expect(TROV_DEV).toMatch(/^database_name = "trov"$/m);
    expect(TROV_DEV).toMatch(/^database_name = "trov-preview"$/m);
    expect(TROV_DEV).toMatch(/^bucket_name = "trov-artifacts"$/m);
    expect(TROV_DEV).toMatch(/^PUBLIC_ORIGIN = "https:\/\/trov\.dev"$/m);
  });

  it("deploy:trov-dev builds the web bundle, migrates production, then deploys, all from this file", () => {
    const steps = scripts["deploy:trov-dev"].split("&&").map((s) => s.trim());
    expect(steps).toEqual([
      "pnpm run build:web",
      `wrangler d1 migrations apply trov --remote ${CONFIG}`,
      `wrangler deploy ${CONFIG}`,
    ]);
  });

  it("every owner script that reaches trov.dev's real resources names this file", () => {
    for (const name of ["deploy:trov-dev", "deploy:preview", "db:create", "db:migrate:remote", "triggers:trov-dev"]) {
      for (const step of scripts[name].split("&&").map((s) => s.trim()).filter((s) => s.startsWith("wrangler "))) {
        expect(step, `${name}: ${step}`).toContain(CONFIG);
      }
    }
  });

  it("the Preview build migrates and deploys only the Preview's own database", () => {
    expect(scripts["deploy:preview"]).toBe(
      `wrangler d1 migrations apply trov-preview --remote --env preview ${CONFIG} && wrangler preview ${CONFIG}`,
    );
  });
});
