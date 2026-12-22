import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
import path from "node:path";
import fs from "node:fs";
import { generateKeyPairSync } from "node:crypto";

// A THROWAWAY RSA key for the GitHub App tests, made fresh on every run and never written anywhere: the
// private half as GitHub issues it (PKCS#1 PEM) and as PKCS#8, the public half as a JWK to verify with.
const testAppKey = generateKeyPairSync("rsa", { modulusLength: 2048 });

// How each test file runs (docs/architecture/testing.md › Projects). Two questions, answered from the source text:
//
// - Does it need the database? Yes when it, or a file it imports by a relative path (followed through test/helpers,
//   scripts/ and so on, never node_modules), names `cloudflare:test` or `cloudflare:workers`: nothing else reaches
//   env, D1 or SELF (src/ imports neither). Those get the setup file, which migrates DB and loads the Worker; the rest
//   (the SPA's render tests, pure shared/ and src/ logic) run in the SAME pool and runtime without it. Importing
//   `cloudflare:test` evaluates the whole Worker (wrangler.toml `main`) through the module runner, about 5 s a file.
// - Can it share a runtime with the files before it? Not when it registers module mocks (`vi.mock`, `vi.doMock`,
//   `vi.resetModules`: Vitest keeps a mock registered for the rest of a shared worker), and not when it uses MT_DB
//   (the second database, which nothing empties between files). Every other file runs with `isolate: false`: one
//   Miniflare and one loaded Worker for all the files a Vitest worker is given, instead of one per file. DB is
//   still new for every file (the setup file drops everything and migrates again) and its data tables are emptied
//   and re-seeded before every test.
//
// A file put in a database-less project by mistake fails loudly (no tables); one isolated by mistake only runs slower.
const root = import.meta.dirname;
const USES_POOL = /["']cloudflare:(?:test|workers)["']/;
const NEEDS_ISOLATION = /\bvi\.(?:mock|doMock|unmock|doUnmock|resetModules)\(|\bMT_DB\b/;
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g;
const usesPoolMemo = new Map<string, boolean>();
function usesPool(file: string): boolean {
  const known = usesPoolMemo.get(file);
  if (known !== undefined) return known;
  usesPoolMemo.set(file, false); // a cycle reads as "not yet" and is settled by the file that started it
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return false; }
  let result = USES_POOL.test(text);
  for (const m of result ? [] : text.matchAll(RELATIVE_IMPORT)) {
    const base = path.resolve(path.dirname(file), m[1]!);
    if (base.includes(`${path.sep}node_modules${path.sep}`)) continue;
    const hit = [base, `${base}.ts`, `${base}.mjs`, `${base}.js`, base.replace(/\.js$/, ".ts"), path.join(base, "index.ts")]
      .find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
    if (hit && usesPool(hit)) { result = true; break; }
  }
  usesPoolMemo.set(file, result);
  return result;
}
const testFiles = fs.readdirSync(path.join(root, "test")).filter((f) => f.endsWith(".test.ts")).sort().map((f) => `test/${f}`);
const isolated = (f: string) => NEEDS_ISOLATION.test(fs.readFileSync(path.join(root, f), "utf8"));
const group = (db: boolean, iso: boolean) => {
  const files = testFiles.filter((f) => usesPool(path.join(root, f)) === db && isolated(f) === iso);
  return files.length ? files : ["test/__none__.test.ts"]; // an empty include would mean "every file"
};
const SETUP = ["./test/apply-migrations.ts"];

export default defineConfig({
  resolve: {
    alias: {
      "@shared": path.join(import.meta.dirname, "shared"),
    },
  },
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.toml" },
      // No remote bindings: capture-time summaries go to Anthropic over a plain
      // fetch() (not a Cloudflare binding), and ANTHROPIC_API_KEY is BLANKED in the
      // bindings below (a local `.dev.vars` would otherwise leak it into the pool),
      // so both summarizer construction sites resolve to null → the excerpt
      // fallback. Summarizer behavior is exercised via dependency-injected stubs
      // (and a stubbed fetchImpl), never the network — the suite stays green and
      // hermetic (real D1 via Miniflare, no remote session).
      remoteBindings: false,
      miniflare: {
        // exposed to tests as env.TEST_MIGRATIONS; applied in the setup file
        // A second, EMPTY database for the multitenancy migration tests (test/migrations.multitenancy.test.ts):
        // they build a 0036 + 0041 database with data, apply the organizations migration and its rollback, and
        // compare — never touching DB, which the setup file has already migrated. DB is restated so this list
        // cannot drop it.
        d1Databases: { DB: "80386dc4-deef-461d-932a-0670d22ddf83", MT_DB: "multitenancy-migration-test" },
        // wrangler.toml binds SANDBOX to the trov-sandbox Worker (docs/architecture/sandboxes.md); the pool needs a Worker
        // by that name or it will not start. This stand-in answers every op `unavailable`: no org has a `sandboxes`
        // limit in the seed, so nothing reaches it, and the sandbox tests bind their own fake runner per test.
        workers: [{
          name: "trov-sandbox",
          modules: true,
          script: "export default { fetch() { return Response.json({ ok: false, code: 'unavailable', error: 'test stand-in' }, { status: 503 }); } };",
          compatibilityDate: "2025-11-01",
        }],
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(
            path.join(import.meta.dirname, "migrations")
          ),
          // The generated rollback (scripts/mt/build-rollback.py — one file), split into statements the same way.
          MT_ROLLBACK: await readD1Migrations(path.join(import.meta.dirname, "scripts", "mt", "rollback")),
          COOKIE_SECRET: "test-cookie-secret",
          GITHUB_CLIENT_ID: "test-client-id",
          GITHUB_CLIENT_SECRET: "test-client-secret",
          GOOGLE_CLIENT_ID: "test-google-client-id",
          GOOGLE_CLIENT_SECRET: "test-google-secret",
          GITHUB_WEBHOOK_SECRET: "test-webhook-secret",
          // The GitHub App (src/github-app/): configured in the pool, with the throwaway key above. No org has
          // an installation unless a test binds one, so nothing reads GitHub through it by default.
          GITHUB_APP_ID: "424242",
          GITHUB_APP_SLUG: "trov-test",
          GITHUB_APP_WEBHOOK_SECRET: "test-app-webhook-secret",
          GITHUB_APP_PRIVATE_KEY: testAppKey.privateKey.export({ type: "pkcs1", format: "pem" }) as string,
          TEST_GITHUB_APP_PKCS8: testAppKey.privateKey.export({ type: "pkcs8", format: "pem" }) as string,
          TEST_GITHUB_APP_PUBLIC_JWK: JSON.stringify(testAppKey.publicKey.export({ format: "jwk" })),
          // Mossgrove's repository and environments as they were when they lived in wrangler.toml [vars].
          // The Worker reads neither any more (`org_repos` / `org_environments`); the one-org suites copy
          // them into its rows (test/helpers/org-config.ts `syncOrgConfig`).
          GITHUB_REPO: "Mossgrove/mossgrove",
          REPO_ENVIRONMENTS: "[{\"key\":\"staging\",\"label\":\"staging\",\"note\":\"main\",\"branch\":\"main\",\"frontendUrl\":\"https://staging.mossgrove.example.com\",\"apiUrl\":\"https://api.staging.mossgrove.example.com\",\"healthPath\":\"/api/health\"},{\"key\":\"production\",\"label\":\"production\",\"note\":\"production\",\"branch\":\"production\",\"frontendUrl\":\"https://mossgrove.example.com\",\"apiUrl\":\"https://api.mossgrove.example.com\",\"healthPath\":\"/api/health\"}]",
          DEV_LOGIN: "", // override .dev.vars: tests exercise REAL auth, never the dev bypass
          NOTIFICATIONS_MODE: "", // override wrangler.toml [vars]: tests always run email in LOCAL mode
          SUPPORT_NOTIFY_EMAIL: "", // no operator inbox by default (a support report's mail is `skipped`); a test that mails passes its own
          // The pool loads `.dev.vars` through the wrangler config, so every secret
          // a developer keeps there would reach the tests — and each of these makes
          // the code under test resolve a REAL network client (Claude summaries,
          // GitHub service reads, Resend, the Cloudflare provider / app metrics
          // pollers). Blanked here so the POOL default is "unset": the suite stays
          // hermetic and fixture text never leaves the machine. A test that needs
          // one passes its own value through a per-test env object.
          ANTHROPIC_API_KEY: "",
          // The tag-suggestion classifier (TypeSafe AI's Jev): blanked like Gemini; tests inject a stub fetch.
          TYPESAFE_API_KEY: "",
          GITHUB_SERVICE_TOKEN: "",
          RESEND_API_KEY: "",
          CF_ANALYTICS_TOKEN: "",
          CF_ANALYTICS_ACCOUNT_ID: "",
          SAPLING_METRICS_TOKEN: "",
          // The hosting integrations' client credentials (0057_hosting_providers): blank, so a local .dev.vars
          // never makes "Connect with Vercel / Netlify" available in a test that did not ask for it.
          VERCEL_INTEGRATION_CLIENT_ID: "",
          VERCEL_INTEGRATION_CLIENT_SECRET: "",
          VERCEL_INTEGRATION_SLUG: "",
          NETLIFY_OAUTH_CLIENT_ID: "",
          NETLIFY_OAUTH_CLIENT_SECRET: "",
          // The AI screens' local preview (src/ai/preview.ts): unset, as in production — every AI field is
          // omitted. A test that previews passes its own value.
          LOCAL_AI_PREVIEW: "",
          // The loopback stand-in for GitHub + Anthropic (src/sync/local-upstream.ts; ask.md / sync.md tell a
          // developer to set it in `.dev.vars`): blank, or every pool request to GitHub would go to a local port
          // and the tests that stub GitHub at the Response level would 503. A test of the stand-in passes its own.
          LOCAL_UPSTREAM: "",
          PUBLIC_ORIGIN: "https://trov.test",
          // A FIXED key-encryption key (32 bytes, base64) for per-org secrets (src/data/secrets.ts), so the
          // suite never depends on a developer's `.dev.vars`; TROV_KEK_PREVIOUS is blanked for the same reason.
          TROV_KEK: "dGVzdC1rZWstMDEyMzQ1Njc4OWFiY2RlZi10cm92ISE=",
          TROV_KEK_PREVIOUS: "",
          // Billing (src/billing/): OFF in the pool — blanked like the keys above, so a developer's
          // `.dev.vars` never reaches Stripe from a test. A billing test passes its own env object, with a
          // fake key and a stubbed `fetch`.
          STRIPE_SECRET_KEY: "",
          STRIPE_WEBHOOK_SECRET: "",
          STRIPE_PRICE_TEAM: "",
          STRIPE_PRICE_TEAM_YEARLY: "",
          STRIPE_TAX: "",
          STRIPE_PUBLISHABLE_KEY: "",
          STRIPE_TEST_API_BASE: "",
        },
      },
    })),
  ],
  test: {
    // Four projects in the one pool, one runtime (docs/architecture/testing.md › Projects). `--shard` spreads the
    // files of all four; `--project d1` and so on runs one.
    projects: [
      { extends: true, test: { name: "d1", include: group(true, false), isolate: false, setupFiles: SETUP } },
      { extends: true, test: { name: "d1-isolated", include: group(true, true), setupFiles: SETUP } },
      { extends: true, test: { name: "pure", include: group(false, false), isolate: false } },
      { extends: true, test: { name: "pure-isolated", include: group(false, true) } },
    ],
    // Only this checkout's suite: a git worktree parked under .claude/worktrees
    // carries its own copy of test/ and must not be discovered from here (nor a repo
    // an agent cloned into a security range's sandbox folder, .sec-range/).
    exclude: ["**/node_modules/**", "**/dist/**", "**/.claude/**", "**/.wrangler/**", "**/.sec-range/**"],
    // Vitest stubs every CSS import to "" unless it is listed here; the app stylesheet is
    // listed so a test can read it as text (`trov.css?raw` — the corners layer is pinned).
    css: { include: [/web\/src\/trov\.css/] },
  },
});
