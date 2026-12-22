import type { Database } from "./data/context";

export interface Env {
  DB: Database; // reached only through a context (src/data/) — test/data-layer.static.test.ts

  ASSETS: Fetcher;
  ARTIFACTS_BUCKET: R2Bucket; // binary artifact bytes at `artifacts/<sha256>` (src/tools/artifacts.ts)
  // SERVICE BINDING (wrangler.toml [[services]]) — the trov-sandbox Worker, which holds the Daytona key and runs every
  // sandbox op for one org (docs/architecture/sandboxes.md). Absent → no sandbox tool is listed anywhere.
  SANDBOX?: Fetcher;
  // Sign-in providers: a provider is offered only when BOTH its id and its secret are set (src/instance.ts
  // `signInProviders`, served to the SPA by GET /api/instance). Absent → its /auth/…/login answers 503
  // `signin_unavailable`; at least one provider must be set for anyone to sign in.
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;     // Google OAuth client (second session-class provider)
  GOOGLE_CLIENT_SECRET?: string; // Google OAuth client secret
  COOKIE_SECRET: string;
  // The GitHub App (docs/architecture/github-app.md). GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET above are the SAME
  // App's — it signs people in as well. The three secrets and the one var below are what let an org connect its
  // repositories by installing it. Missing any of slug / id / key → Org settings offers only the pasted-token
  // path and says the App is not configured on this deployment; nothing 500s.
  GITHUB_APP_ID?: string;             // SECRET — the App's numeric id (the JWT's `iss`)
  GITHUB_APP_PRIVATE_KEY?: string;    // SECRET — the whole .pem GitHub generated (PKCS#1; a PKCS#8 PEM works too). Signs the App JWT; never logged
  GITHUB_APP_WEBHOOK_SECRET?: string; // SECRET — verifies deliveries to POST /webhook/github/app. Absent → every delivery there is the bare 401
  GITHUB_APP_SLUG?: string;           // VAR (wrangler.toml) — the App's URL name: https://github.com/apps/<slug>/installations/new
  DEV_LOGIN?: string;     // LOCAL DEV ONLY (set in .dev.vars): bypass OAuth, act as this seeded user. Never set in prod — and honoured only for a request to a loopback http origin, never beside a live Stripe key (`devLogin`, src/auth/dev-signin.ts).
  ANTHROPIC_API_KEY?: string; // Anthropic API key for capture-time PR/issue summaries and the AI pass (src/ai/client.ts, Claude Haiku); absent → excerpt fallback, and no AI run anywhere (`no_key`).
  TYPESAFE_API_KEY?: string; // TypeSafe AI key for Jev, the tag-suggestion classifier (the Jev provider src/tools/classify.ts, sent by the Sift run src/ai/sift.ts); absent → no tag suggestions (Find items answers no_key).
  LOCAL_UPSTREAM?: string; // LOCAL DEV ONLY (.dev.vars): a loopback http stand-in for GitHub + Anthropic during a Sync (src/sync/local-upstream.ts). Ignored unless http://127.0.0.1 or http://localhost, and always beside a live Stripe key (src/platform/loopback.ts).
  LOCAL_AI_PREVIEW?: string; // LOCAL DEV ONLY (.dev.vars): `ready` | `empty` | `capped` | `proposed` — the AI screens' sample content (src/ai/preview.ts). Honoured only for a request to a loopback http origin (`wrangler dev`), never beside a live Stripe key; anything else is ignored.
  PUBLIC_ORIGIN?: string; // absolute origin for links in email (deep links, unsubscribe); absent (or empty) → the request's origin, relative links in the digest cron, none at all there on a self-hosted instance (src/instance.ts `configuredOrigin`)
  NOTIFICATIONS_MODE?: "local" | "resend"; // delivery gate; absent → local (bodies to the dev table, Resend never called)
  RESEND_API_KEY?: string; // Resend API key; required only when NOTIFICATIONS_MODE = "resend"
  SUPPORT_NOTIFY_EMAIL?: string; // VAR (wrangler.toml) — where each bug report / support message is mailed (the operator's inbox). Empty or absent → the report is stored and NOT mailed (mail outcome `skipped`)
  MAIL_FROM?: string; // VAR: the address every mail is sent from (src/instance.ts `mailFromAddress`); the display name stays the org's setting. Absent or not an address → hello@trov.dev
  // THIS INSTANCE (src/instance.ts; docs/architecture/env.md › This instance). All VARS, all optional: absent, each is
  // trov.dev's own value, so the hosted service is unchanged.
  TROV_SELF_HOSTED?: string;  // "true" → a self-hosted copy: every org's plan reads as Enterprise (src/plans/state.ts `planOf`) and a person may create any number of orgs; anything else → the hosted plans
  TROV_ADMINS?: string;       // comma-separated `github:<numeric id>`, `google:<sub>` and/or verified emails made superadmins at sign-in (src/auth/admins.ts); a bare login is ignored and logged; never removes one. Absent → no change
  TROV_SIGNUP_ALLOW?: string; // comma-separated `@domain.com` and/or `github-org:<org>`: who may create a NEW account (src/auth/signup.ts). Existing people always may, and so do recent invitees. Absent → open sign-up
  TROV_INVITE_MAX_AGE_DAYS?: string; // with TROV_SIGNUP_ALLOW set: how many days an invitation lets a new person past it (src/auth/signup.ts). Absent or bad → 14; "0" → invitations never do. Nothing else reads it
  LEGAL_ENTITY?: string;      // who runs the instance (footers, GET /api/instance). Absent → "TrovLabs, Inc.", or nobody on a self-hosted instance
  TROV_SOURCE_REPO?: string;  // the repository this instance is built from (AGPL-3.0 §13): the MCP server names it, and /source falls back to it. Absent → https://github.com/AndresL230/trov
  TROV_SHARE_INSTANCE?: string; // self-hosted only, "true" → once a day tell trov.dev this copy exists and its version (src/instances/send.ts). Anything else → nothing is sent
  TROV_SHARE_REPORTS?: string;  // self-hosted only, "true" → a bug report or feature request also goes to trov.dev (src/instances/send.ts). Anything else → nothing is sent
  TROV_CRON_SUBREQUEST_BUDGET?: string; // the repo cron's subrequests per invocation (src/repo/dispatch.ts `cronSubrequestBudget`). Absent or not a whole number from 10 up → 900 (Workers Paid). Workers Free: 45
  // SECRET — the key-encryption key for per-org integration secrets (src/data/secrets.ts; docs/history/canopy-multitenancy.md
  // §8.7.1): 32 random bytes, base64 (`openssl rand -base64 32`). It wraps each org's data key and never encrypts
  // a credential itself. Absent or malformed → every secret read and write fails closed (the Integrations API
  // answers 503 `secrets_unavailable`); nothing is ever stored in plaintext instead. LOSING IT loses every org's
  // stored credentials. TROV_KEK_PREVIOUS is set only during a KEK rotation: the old key, picked by fingerprint.
  TROV_KEK?: string;
  TROV_KEK_PREVIOUS?: string;
  // Hosting providers' install / OAuth apps (src/hosting/connections.ts; each provider's `install.clientIdVar` /
  // `clientSecretVar` and its method's `requires` name them). Absent → that provider's install / OAuth method is
  // listed unavailable and the screen offers a pasted token instead. The CLIENT SECRETS are secrets (they verify
  // the provider's uninstall notice too — src/hosting/webhook.ts) and are never sent to the browser or logged;
  // the ids and the slug are not secret. Each app's redirect URL is `<PUBLIC_ORIGIN>/hosting/<provider>/callback`.
  VERCEL_INTEGRATION_CLIENT_ID?: string;
  VERCEL_INTEGRATION_CLIENT_SECRET?: string;
  VERCEL_INTEGRATION_SLUG?: string; // the integration's URL slug: https://vercel.com/integrations/<slug>/new
  NETLIFY_OAUTH_CLIENT_ID?: string;
  NETLIFY_OAUTH_CLIENT_SECRET?: string;
  // BILLING — Stripe (docs/architecture/billing.md; src/billing/config.ts is the only reader). Two SECRETS and the
  // price ids as VARS (wrangler.toml). Absent the key or the webhook secret → billing is off: every billing route
  // answers 503 `billing_unavailable`, the purchase buttons say so, and nothing else in the app changes. A plan
  // with no price id is not purchasable. Test mode or live mode is whichever key is set (`sk_test_…` / `sk_live_…`).
  STRIPE_SECRET_KEY?: string;     // SECRET — sent only as the bearer of a request to api.stripe.com (src/billing/stripe.ts); never logged
  STRIPE_WEBHOOK_SECRET?: string; // SECRET — the `whsec_…` of the endpoint POST /webhook/stripe; absent → every delivery there is the bare 401
  STRIPE_PRICE_TEAM?: string;            // VAR — the Stripe Price id (`price_…`) of ONE SEAT of Trov Pro (plan id `team`), monthly
  STRIPE_PRICE_TEAM_YEARLY?: string;     // VAR — optional yearly per-seat price; Pro is offered on the intervals it has a price for
  STRIPE_PUBLISHABLE_KEY?: string;       // VAR — Stripe's PUBLIC key (`pk_test_…` / `pk_live_…`), sent to the buyer's browser: set → checkout is embedded in Trov's own page (docs/architecture/billing.md › Embedded checkout); empty → Stripe's hosted page
  STRIPE_TAX?: string;                  // VAR — "on" → a checkout asks Stripe Tax to work out the tax (and takes a billing address); anything else → no tax lines
  // LOCAL / TEST ONLY: a stand-in for api.stripe.com. Honoured ONLY for a loopback http origin (127.0.0.1 /
  // localhost) and ONLY with a key that is not a live one, so production — where it is unset, and where a
  // Worker cannot reach loopback anyway — always talks to api.stripe.com.
  STRIPE_TEST_API_BASE?: string;
}
