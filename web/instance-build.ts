// The instance a build is for (web/src/instance.ts), from the build's environment. `pnpm run setup` and
// `pnpm run self-host:upgrade` set these from wrangler.self-host.toml (scripts/setup/core.mjs `buildEnvFromToml`):
//
//   TROV_SELF_HOSTED     "true" or "1": someone's own instance
//   TROV_PUBLIC_ORIGIN   its address (https://trov.example.com)
//   TROV_SOURCE_REPO     where its source is (AGPL-3.0 section 13)
//   TROV_LEGAL_ENTITY    who runs it, for the footer
//   TROV_CONTACT_EMAIL   where people write
//   TROV_SIGN_IN         "github", "google" or "github,google"
//
// A build with NONE of them set is trov.dev's, and every file it writes is what it wrote before this file existed.
import type { Plugin } from "vite";
import type { InstanceConfig } from "./src/instance";

/** trov.dev's origin and repository, as shared/site-pages.ts and shared/legal-core.ts spell them. */
export const UPSTREAM_ORIGIN = "https://trov.dev";
export const UPSTREAM_REPO = "https://github.com/AndresL230/trov";

const origin = (s: string): string | null => {
  try {
    const u = new URL(s.trim());
    return u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1" ? u.origin : null;
  } catch { return null; }
};

/** The build's instance settings, or null for a trov.dev build. Throws on a value that is set but unusable: a
 *  build should fail rather than bake a broken address into every page. */
export function instanceFromEnv(env: Record<string, string | undefined> = process.env): Partial<InstanceConfig> | null {
  const v = (k: string): string | undefined => {
    const s = env[k]?.trim();
    return s ? s : undefined;
  };
  const out: Partial<InstanceConfig> = {};
  const self = v("TROV_SELF_HOSTED");
  if (self !== undefined) out.selfHosted = self === "true" || self === "1";
  const o = v("TROV_PUBLIC_ORIGIN");
  if (o !== undefined) {
    const ok = origin(o);
    if (!ok) throw new Error(`TROV_PUBLIC_ORIGIN must be an https origin, got "${o}"`);
    out.publicOrigin = ok;
  }
  const repo = v("TROV_SOURCE_REPO");
  if (repo !== undefined) {
    if (!/^https:\/\/\S+$/.test(repo)) throw new Error(`TROV_SOURCE_REPO must be an https URL, got "${repo}"`);
    out.sourceRepo = repo.replace(/\/+$/, "");
  }
  const entity = v("TROV_LEGAL_ENTITY");
  if (entity !== undefined) out.legalEntity = entity;
  const contact = v("TROV_CONTACT_EMAIL");
  if (contact !== undefined) out.contactEmail = contact;
  const sign = v("TROV_SIGN_IN");
  if (sign !== undefined) {
    const list = sign.toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (!list.length || list.some((p) => p !== "github" && p !== "google")) throw new Error(`TROV_SIGN_IN must be github, google or both, got "${sign}"`);
    out.signIn = { github: list.includes("github"), google: list.includes("google") };
  }
  return Object.keys(out).length ? out : null;
}

/** Vite's `define` for it: `__TROV_BUILD_INSTANCE__` (web/src/instance.ts). */
export function instanceDefine(build: Partial<InstanceConfig> | null): Record<string, string> {
  return { __TROV_BUILD_INSTANCE__: JSON.stringify(build) };
}

/** Every `https://trov.dev` in `text` (not `https://trov.dev.example`, not `https://trov.devx`) as `to`. */
export const swapOrigin = (text: string, to: string): string => text.replace(/https:\/\/trov\.dev(?![\w.-])/g, to);
/** Every `https://github.com/AndresL230/trov` (the repository, not a longer name) as `to`. */
export const swapRepo = (text: string, to: string): string => text.replace(/https:\/\/github\.com\/AndresL230\/trov(?![\w.-])/g, to);

/**
 * The two compile-time constants an instance must not inherit from trov.dev: shared/site-pages.ts `SITE_ORIGIN`
 * (canonical links, the docs' MCP address, llms.txt) and shared/legal-core.ts `TROV_SOURCE_REPO` (the source link).
 * shared/ is the Worker's too, so it is not edited per instance: the web build swaps the literals as it loads those
 * two files. Without settings this plugin does nothing.
 */
export function instanceConstants(build: Partial<InstanceConfig> | null): Plugin {
  const to = build?.publicOrigin && build.publicOrigin !== UPSTREAM_ORIGIN ? build.publicOrigin : null;
  const repo = build?.sourceRepo && build.sourceRepo !== UPSTREAM_REPO ? build.sourceRepo : null;
  return {
    name: "trov:instance-constants",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0].replace(/\\/g, "/");
      if (to && file.endsWith("/shared/site-pages.ts")) return { code: swapOrigin(code, to), map: null };
      if (repo && file.endsWith("/shared/legal-core.ts")) return { code: swapRepo(code, repo), map: null };
      return null;
    },
  };
}
