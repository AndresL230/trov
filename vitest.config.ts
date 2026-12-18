import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";

// A THROWAWAY RSA key for the GitHub App tests, made fresh on every run and never written anywhere: the
// private half as GitHub issues it (PKCS#1 PEM) and as PKCS#8, the public half as a JWK to verify with.
const testAppKey = generateKeyPairSync("rsa", { modulusLength: 2048 });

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
    setupFiles: ["./test/apply-migrations.ts"],
    // Only this checkout's suite: a git worktree parked under .claude/worktrees
    // carries its own copy of test/ and must not be discovered from here (nor a repo
    // an agent cloned into a security range's sandbox folder, .sec-range/).
    exclude: ["**/node_modules/**", "**/dist/**", "**/.claude/**", "**/.wrangler/**", "**/.sec-range/**"],
    // Vitest stubs every CSS import to "" unless it is listed here; the app stylesheet is
    // listed so a test can read it as text (`trov.css?raw` — the corners layer is pinned).
    css: { include: [/web\/src\/trov\.css/] },
  },
});
