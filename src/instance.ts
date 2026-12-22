// THIS deployment's own identity, from its vars (docs/architecture/env.md › This instance): is it a self-hosted
// copy, what is its public origin, where is its source, who runs it, which address it sends from. Every Worker
// surface that names one of these asks here, and each falls back to the hosted service's value (trov.dev,
// shared/instance-config.ts `HOSTED_INSTANCE_CONFIG`), so a deployment that sets none of the vars answers
// exactly as trov.dev always has.
//
// Nothing here reads a secret's VALUE: a sign-in provider is reported configured or not, never its id. Nothing
// here imports billing, AI or the GitHub App, so src/mcp.ts may import it (test/secrets.mcp.test.ts).
import type { Env } from "./env";
import { SITE_ORIGIN } from "@shared/site-pages";
import { LEGAL_ENTITY, SOURCE_PATH, TROV_SOURCE_REPO } from "@shared/legal-core";
import { PLATFORM_FROM_ADDRESS, PLATFORM_SENDER_NAME } from "@shared/sender";
import type { InstanceConfig } from "@shared/instance-config";

export type InstanceEnv = Pick<Env,
  "TROV_SELF_HOSTED" | "PUBLIC_ORIGIN" | "TROV_SOURCE_REPO" | "LEGAL_ENTITY" | "MAIL_FROM" | "SUPPORT_NOTIFY_EMAIL"
  | "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "TROV_SIGNUP_ALLOW" | "SANDBOX" | "TROV_SHARE_REPORTS">;

/** `TROV_SELF_HOSTED`: on for "true" (any case, spaces trimmed) and nothing else, so a typo is the hosted default. */
export const selfHosted = (env: Pick<Env, "TROV_SELF_HOSTED">): boolean => (env.TROV_SELF_HOSTED ?? "").trim().toLowerCase() === "true";

const isTrue = (v: string | undefined): boolean => (v ?? "").trim().toLowerCase() === "true";
/** What a self-hosted instance tells trov.dev: each only when its var is "true" AND the instance is self-hosted. */
export const sharesInstance = (env: Pick<Env, "TROV_SELF_HOSTED" | "TROV_SHARE_INSTANCE">): boolean => selfHosted(env) && isTrue(env.TROV_SHARE_INSTANCE);
export const sharesReports = (env: Pick<Env, "TROV_SELF_HOSTED" | "TROV_SHARE_REPORTS">): boolean => selfHosted(env) && isTrue(env.TROV_SHARE_REPORTS);

/** An http(s) origin from a var, no trailing slash, or null for an empty or malformed one. The template's
 *  placeholder (`https://REPLACE_ME`, wrangler.example.toml) counts as unset. */
function originOf(v: string | undefined): string | null {
  if (!v || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    if (u.hostname === "replace_me") return null;
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch { return null; }
}

/** The instance's public origin: `PUBLIC_ORIGIN`, else `fallback` (a request's own origin), else trov.dev's. */
export const publicOrigin = (env: Pick<Env, "PUBLIC_ORIGIN">, fallback?: string | null): string =>
  originOf(env.PUBLIC_ORIGIN) ?? originOf(fallback ?? undefined) ?? SITE_ORIGIN;

/** `PUBLIC_ORIGIN` as an origin, or null when it is unset, empty or malformed. What a job with no request (a cron,
 *  a digest) may use: it has no request to fall back on, and never guesses. */
export const configuredOrigin = (env: Pick<Env, "PUBLIC_ORIGIN">): string | null => originOf(env.PUBLIC_ORIGIN);

/** The origin a request's answer names where trov.dev's used to be the default (error hints, robots.txt and the
 *  sitemap, the MCP server's hints): `PUBLIC_ORIGIN`, else, on a self-hosted instance, the request's own origin, never
 *  trov.dev's. On any other deployment exactly `publicOrigin(env)`, so trov.dev is unchanged. */
export const instanceOrigin = (env: Pick<Env, "PUBLIC_ORIGIN" | "TROV_SELF_HOSTED">, requestUrl: string): string =>
  publicOrigin(env, selfHosted(env) ? new URL(requestUrl).origin : null);

/** The origin for links a request builds (mail, OAuth installs, hosting callbacks): `PUBLIC_ORIGIN`, else the request's
 *  own. An empty or malformed `PUBLIC_ORIGIN` is unset (it used to yield "" and relative links). */
export const linkOrigin = (env: Pick<Env, "PUBLIC_ORIGIN">, requestUrl: string): string =>
  configuredOrigin(env) ?? new URL(requestUrl).origin;

/** An http(s) URL from a var with no trailing slash, or null. */
function urlOf(v: string | undefined): string | null {
  if (!v || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString().replace(/\/+$/, "") : null;
  } catch { return null; }
}

/** The repository this instance is built from (AGPL-3.0 §13): `TROV_SOURCE_REPO`, else the upstream one. */
export const sourceRepo = (env: Pick<Env, "TROV_SOURCE_REPO">): string => urlOf(env.TROV_SOURCE_REPO) ?? TROV_SOURCE_REPO;

/** Where a connecting client is told the source is. Unset: the instance's own `/source` (the build's redirect to the
 *  deployed commit, as trov.dev). Set: that repository itself, since a fork's build may still redirect `/source`
 *  upstream. */
export const sourceLink = (env: Pick<Env, "TROV_SOURCE_REPO">, origin: string): string =>
  urlOf(env.TROV_SOURCE_REPO) ?? `${origin}${SOURCE_PATH}`;

/** Who runs the instance: `LEGAL_ENTITY`, else the hosted service's company, except on a self-hosted instance,
 *  which names nobody it did not set (null). */
export function legalEntity(env: Pick<Env, "LEGAL_ENTITY" | "TROV_SELF_HOSTED">): string | null {
  const v = (env.LEGAL_ENTITY ?? "").trim();
  if (v) return v;
  return selfHosted(env) ? null : LEGAL_ENTITY;
}

/** Do the hosted service's Terms, Privacy and Refunds apply here? Only when the instance is run by the hosted
 *  service's company (`legalEntity` is it): trov.dev, or any deployment that sets neither var nor self-hosting. */
export const hostedLegal = (env: Pick<Env, "LEGAL_ENTITY" | "TROV_SELF_HOSTED">): boolean => legalEntity(env) === LEGAL_ENTITY;

const EMAIL = /^[^\s<>@",;:]+@[^\s<>@",;:]+\.[^\s<>@",;:]+$/;

/** The address mail is sent from: `MAIL_FROM` (a bare address; a `Name <addr>` value gives its address), else
 *  hello@trov.dev. A value that is not an address is ignored. The display NAME is still the org's setting
 *  (src/notifications/resend.ts `platformFrom`). */
export function mailFromAddress(env: Pick<Env, "MAIL_FROM">): string {
  const raw = (env.MAIL_FROM ?? "").trim();
  const m = raw.match(/<([^>]+)>/);
  const addr = (m ? m[1] : raw).trim();
  return EMAIL.test(addr) ? addr : PLATFORM_FROM_ADDRESS;
}

/** The platform's own From header (mail that belongs to no org): `Trov <address>`. */
export const platformFromHeader = (env: Pick<Env, "MAIL_FROM">): string => `${PLATFORM_SENDER_NAME} <${mailFromAddress(env)}>`;

/** Where a person writes to (the billing notice, the support form's fallback): `SUPPORT_NOTIFY_EMAIL`, else the
 *  sending address. On trov.dev both are hello@trov.dev. */
export function contactEmail(env: Pick<Env, "SUPPORT_NOTIFY_EMAIL" | "MAIL_FROM">): string {
  const s = (env.SUPPORT_NOTIFY_EMAIL ?? "").trim();
  return EMAIL.test(s) ? s : mailFromAddress(env);
}

/** `contactEmail`, or null on a self-hosted instance that named no address of its own: there the fallback is the
 *  hosted service's (hello@trov.dev), which is not who runs it. Everywhere else exactly `contactEmail`. */
export function contactAddress(env: Pick<Env, "SUPPORT_NOTIFY_EMAIL" | "MAIL_FROM" | "TROV_SELF_HOSTED">): string | null {
  const to = contactEmail(env);
  return selfHosted(env) && to === PLATFORM_FROM_ADDRESS ? null : to;
}

/** The secrets this instance cannot run without, by NAME, missing ones only (never a value, never which are set):
 *  `COOKIE_SECRET` signs every session and sealed cookie; `TROV_KEK` encrypts stored credentials. An empty value is
 *  missing. `required` is what every signed-in request needs; `recommended` only some features. */
export function missingSecrets(env: Pick<Env, "COOKIE_SECRET" | "TROV_KEK">): { required: string[]; recommended: string[] } {
  const unset = (v: string | undefined): boolean => !v || !v.trim();
  return {
    required: unset(env.COOKIE_SECRET) ? ["COOKIE_SECRET"] : [],
    recommended: unset(env.TROV_KEK) ? ["TROV_KEK"] : [],
  };
}

/** Which sign-in providers work: both halves of the client must be set. */
export function signInProviders(env: Pick<Env, "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET">): { github: boolean; google: boolean } {
  return {
    github: !!env.GITHUB_CLIENT_ID?.trim() && !!env.GITHUB_CLIENT_SECRET?.trim(),
    google: !!env.GOOGLE_CLIENT_ID?.trim() && !!env.GOOGLE_CLIENT_SECRET?.trim(),
  };
}

/** `GET /api/instance` (src/routes.ts). `billing` is the caller's (src/billing/config.ts is the only reader of the
 *  Stripe vars), and so is `ai` (src/ai/eligibility.ts `aiConfigured`: nothing here reads a model key); `requestOrigin` is the fallback for an unset `PUBLIC_ORIGIN`. */
export function instanceConfig(env: InstanceEnv, o: { billing: boolean; ai: boolean; requestOrigin: string }): InstanceConfig {
  return {
    selfHosted: selfHosted(env),
    signIn: signInProviders(env),
    signup: (env.TROV_SIGNUP_ALLOW ?? "").trim() ? "restricted" : "open",
    billing: o.billing,
    ai: o.ai,
    sandboxes: !!env.SANDBOX,
    publicOrigin: publicOrigin(env, o.requestOrigin),
    sourceRepo: sourceRepo(env),
    legalEntity: legalEntity(env),
    legalPages: hostedLegal(env),
    mailFrom: mailFromAddress(env),
    contactEmail: contactEmail(env),
    sharesReports: sharesReports(env),
  };
}
