// Platform › Instance (src/platform/instance-status.ts; shared/instance-status-core.ts): a self-hosted instance's setup
// for its superadmins. Behind the Platform gate (cookie, superadmin; the gate itself is pinned in
// platform.routes.test.ts), read from env only, and 404 on a deployment that is not self-hosted (trov.dev). A secret
// is reported present or not, never its value.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import { app } from "../src/routes";
import { cookieFor } from "./helpers/persons";
import { SUPERADMIN } from "./helpers/orgs";
import type { InstanceStatus } from "@shared/instance-status-core";
import { instanceStatus } from "../src/platform/instance-status";

const e = env as unknown as Env;
const SELF: Env = {
  ...e, TROV_SELF_HOSTED: "true", PUBLIC_ORIGIN: "https://trov.acme.test", TROV_ADMINS: "octocat, ops@acme.test,", TROV_SIGNUP_ALLOW: "@acme.test, github-org:acme",
  NOTIFICATIONS_MODE: "resend", RESEND_API_KEY: "re_secret_value_123", MAIL_FROM: "trov@acme.test", SUPPORT_NOTIFY_EMAIL: "",
  ANTHROPIC_API_KEY: "sk-ant-secret-value", TROV_CRON_SUBREQUEST_BUDGET: "45", GITHUB_APP_SLUG: "", SANDBOX: undefined,
};
const read = async (over: Env, cookie: string) => {
  const res = await app.request("/api/platform/instance", { headers: { cookie } }, over);
  return { status: res.status, text: await res.text() };
};

describe("GET /api/platform/instance", () => {
  it("a superadmin on a self-hosted instance: the setup, vars as written and secrets as present or not", async () => {
    const r = await read(SELF, await cookieFor(SUPERADMIN));
    expect(r.status).toBe(200);
    const s = JSON.parse(r.text) as InstanceStatus;
    expect(s).toMatchObject({
      origin: { value: "https://trov.acme.test", source: "config" },
      signIn: { github: true, google: true },
      signup: { mode: "restricted", entries: ["@acme.test", "github-org:acme"] },
      admins: { count: 2, entries: ["octocat", "ops@acme.test"] },
      mail: { mode: "resend", from: "trov@acme.test", resendKey: true, supportInbox: null },
      ai: true, githubApp: false, sandboxes: false,
      cron: { budget: 45, fromVar: true },
      secrets: { cookieSecret: true, kek: true },
      legalEntity: null,
    });
    // No secret's value, anywhere in the answer.
    for (const v of [e.COOKIE_SECRET, e.TROV_KEK!, e.GITHUB_CLIENT_SECRET!, e.GOOGLE_CLIENT_SECRET!, "re_secret_value_123", "sk-ant-secret-value"]) expect(r.text).not.toContain(v);
  });
  it("names what is missing, and the request's own origin when PUBLIC_ORIGIN is unset", () => {
    const s = instanceStatus({ ...SELF, PUBLIC_ORIGIN: "", TROV_KEK: "", GOOGLE_CLIENT_ID: "", TROV_ADMINS: "", TROV_SIGNUP_ALLOW: "", TROV_CRON_SUBREQUEST_BUDGET: "9", ANTHROPIC_API_KEY: "", NOTIFICATIONS_MODE: undefined } as Env, "https://t.workers.dev/api/platform/instance");
    expect(s).toMatchObject({
      origin: { value: "https://t.workers.dev", source: "request" },
      signIn: { github: true, google: false },
      signup: { mode: "open", entries: [] }, admins: { count: 0, entries: [] },
      mail: { mode: "local" }, ai: false, cron: { budget: 900, fromVar: false },
      secrets: { cookieSecret: true, kek: false },
    });
  });
  it("not self-hosted (trov.dev): 404, even for a superadmin", async () => {
    const r = await read(e, await cookieFor(SUPERADMIN));
    expect([r.status, JSON.parse(r.text)]).toEqual([404, { error: "not_found" }]);
  });
  it("anyone else on a self-hosted instance: the gate's 404", async () => {
    const r = await read(SELF, await cookieFor("melina"));
    expect([r.status, JSON.parse(r.text)]).toEqual([404, { error: "not_found" }]);
  });
});
