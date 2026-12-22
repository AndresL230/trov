// `GET /api/platform/instance` (shared/instance-status-core.ts): Platform › Instance, the setup of a self-hosted
// instance as its superadmins see it. Mounted on the Platform app (./routes.ts), so it sits behind the same gate:
// session cookie, superadmin, no Authorization header, 404 to anyone else. Not self-hosted (trov.dev): 404, as for a
// path that does not exist.
//
// Reads env only (no D1, no network). A secret is reported present or not, never more (CLAUDE.md invariant 12).
import type { Context } from "hono";
import type { AppEnv } from "../auth/principal";
import type { Env } from "../env";
import { varEntries, type InstanceStatus } from "@shared/instance-status-core";
import { configuredOrigin, legalEntity, mailFromAddress, missingSecrets, selfHosted, sharesInstance, sharesReports, signInProviders, sourceRepo } from "../instance";
import { appConfigured } from "../github-app/api";
import { cronSubrequestBudget } from "../repo/dispatch";
import { workersDevOrigin } from "../first-run";

const present = (v: string | undefined): boolean => !!v && !!v.trim();

export function instanceStatus(env: Env, requestUrl: string): InstanceStatus {
  const own = configuredOrigin(env);
  const allow = varEntries(env.TROV_SIGNUP_ALLOW);
  const admins = varEntries(env.TROV_ADMINS);
  const support = (env.SUPPORT_NOTIFY_EMAIL ?? "").trim();
  const missing = missingSecrets(env);
  return {
    origin: own
      ? { value: own, source: "config", workersDev: false }
      : { value: new URL(requestUrl).origin, source: "request", workersDev: workersDevOrigin(env, new URL(requestUrl)) },
    signIn: signInProviders(env),
    signup: { mode: allow.length ? "restricted" : "open", entries: allow },
    admins: { count: admins.length, entries: admins },
    mail: { mode: env.NOTIFICATIONS_MODE === "resend" ? "resend" : "local", from: mailFromAddress(env), resendKey: present(env.RESEND_API_KEY), supportInbox: support || null },
    ai: present(env.ANTHROPIC_API_KEY),
    githubApp: appConfigured(env),
    sandboxes: !!env.SANDBOX,
    // `fromVar` only when the var's own value is the one in force (an unusable one falls back to the default).
    cron: { budget: cronSubrequestBudget(env), fromVar: present(env.TROV_CRON_SUBREQUEST_BUDGET) && String(cronSubrequestBudget(env)) === env.TROV_CRON_SUBREQUEST_BUDGET?.trim() },
    secrets: { cookieSecret: missing.required.length === 0, kek: missing.recommended.length === 0 },
    sourceRepo: sourceRepo(env),
    legalEntity: legalEntity(env),
    sharing: { instance: sharesInstance(env), reports: sharesReports(env) },
  };
}

/** The route's handler: the status on a self-hosted instance, the Platform gate's 404 anywhere else. */
export const instanceStatusRoute = (c: Context<AppEnv>): Response =>
  selfHosted(c.env)
    ? c.json(instanceStatus(c.env, c.req.url), 200, { "cache-control": "no-store" })
    : c.json({ error: "not_found" }, 404);
