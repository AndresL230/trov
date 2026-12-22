/**
 * A self-hosted instance's own screens, as the web app draws them:
 *
 *  • signed out with no sign-in provider: the first-run card (shared/first-run-core.ts), with this instance's
 *    callback URLs and the secret commands, never buttons that lead nowhere
 *  • Platform › Instance (web/src/platform-instance.ts): only on a self-hosted instance; states that need attention
 *    are marks (marks.ts), never a pill; a secret is "Set" or missing, nothing more
 *  • the error cards and the support form name the instance's address, or none, never trov.dev's
 *  • trov.dev unchanged: the same Platform tabs, the same cards and sentences
 * Pure: HTML-string assertions over the views.
 */
import { afterEach, describe, expect, it } from "vitest";
import { HOSTED_INSTANCE_CONFIG, setInstanceConfig, type InstanceConfig } from "../web/src/instance";
import { bootFailedCard, firstRunCard, selfHostedSignInCard } from "../web/src/render";
import { initialPlat, platformTabBar, platformView, platTabs, shownPlatTab, type PlatState } from "../web/src/platform";
import { instanceTab } from "../web/src/platform-instance";
import { supportFailure } from "../web/src/support-actions";
import { ApiError } from "../web/src/api";
import type { InstanceStatus } from "@shared/instance-status-core";

const SELF: InstanceConfig = {
  ...HOSTED_INSTANCE_CONFIG, selfHosted: true, billing: false, sandboxes: false, publicOrigin: "https://trov-selfhost.acme.workers.dev",
  sourceRepo: "https://github.com/acme/trov", legalEntity: null, legalPages: false,
};
afterEach(() => setInstanceConfig(HOSTED_INSTANCE_CONFIG));

const STATUS: InstanceStatus = {
  origin: { value: "https://trov.acme.test", source: "config", workersDev: false },
  signIn: { github: true, google: false },
  signup: { mode: "restricted", entries: ["@acme.test", "github-org:acme"] },
  admins: { count: 2, entries: ["octocat", "ops@acme.test"] },
  mail: { mode: "local", from: "hello@trov.dev", resendKey: false, supportInbox: null },
  ai: false, githubApp: false, sandboxes: false,
  cron: { budget: 900, fromVar: false },
  secrets: { cookieSecret: true, kek: true },
  sourceRepo: "https://github.com/acme/trov", legalEntity: null,
  sharing: { instance: false, reports: false },
};
const plat = (over: Partial<PlatState> = {}): PlatState => ({ ...initialPlat(), superadmin: true, ...over });
const rowOf = (html: string, key: string): string => {
  const at = html.indexOf(`data-instance-row="${key}"`);
  return html.slice(at, html.indexOf("data-instance-row=", at + 10) === -1 ? undefined : html.indexOf("data-instance-row=", at + 10));
};

describe("signed out with no sign-in provider", () => {
  it("is the first-run card: this address's callbacks, the commands, the docs on the instance's repository", () => {
    setInstanceConfig({ ...SELF, signIn: { github: false, google: false } });
    const h = selfHostedSignInCard();
    expect(h).toBe(firstRunCard());
    expect(h).toContain("data-first-run");
    expect(h).toContain("https://trov-selfhost.acme.workers.dev/auth/callback");
    expect(h).toContain("https://trov-selfhost.acme.workers.dev/auth/google/callback");
    expect(h).toContain("pnpm exec wrangler secret put GITHUB_CLIENT_ID -c wrangler.self-host.toml");
    expect(h).toContain("https://github.com/acme/trov/blob/main/SELF_HOSTING.md#first-run");
    expect(h).not.toContain('data-act="signIn"');
    // The app knows only the providers: it names no other secret.
    expect(h).not.toContain("COOKIE_SECRET");
    expect(h).not.toContain("TROV_KEK");
  });
  it("with one provider: the sign-in card as before", () => {
    setInstanceConfig({ ...SELF, signIn: { github: true, google: false } });
    const h = selfHostedSignInCard();
    expect(h).toContain("data-selfhost-signin");
    expect(h).not.toContain("data-first-run");
  });
});

describe("Platform › Instance", () => {
  it("trov.dev: no Instance tab, and a link to it opens Organizations", () => {
    expect(platTabs()).not.toContain("instance");
    expect(shownPlatTab("instance")).toBe("orgs");
    expect(platformTabBar("orgs")).not.toContain(">Instance<");
    expect(platformView(plat({ tab: "instance" }))).not.toContain("data-instance-status");
  });
  it("self-hosted: the tab, last, and its panel", () => {
    setInstanceConfig(SELF);
    expect(platTabs().at(-1)).toBe("instance");
    expect(platformTabBar("instance")).toContain(">Instance<");
    const h = platformView(plat({ tab: "instance", instance: { status: "ok", data: STATUS } }));
    expect(h).toContain("data-instance-status");
    expect(h).toContain('aria-labelledby="plat-tab-instance"');
  });
  it("loading and a failed read", () => {
    expect(instanceTab({ status: "loading", data: null })).toContain("Loading this instance's setup");
    expect(instanceTab({ status: "error", data: null })).toContain('data-act="platReload"');
  });
  it("the normal state is plain words; an exception is a mark with a tooltip", () => {
    const ok = instanceTab({ status: "ok", data: STATUS });
    expect(rowOf(ok, "cookie-secret")).toContain(">Set<");
    expect(rowOf(ok, "cookie-secret")).not.toContain("data-mtip");
    expect(rowOf(ok, "origin")).not.toContain("data-mtip");
    expect(rowOf(ok, "admins")).toContain("2 entries");
    expect(rowOf(ok, "admins")).toContain("ops@acme.test");
    expect(rowOf(ok, "signup")).toContain("github-org:acme");
    const bad = instanceTab({ status: "ok", data: { ...STATUS, origin: { value: "https://t.workers.dev", source: "request", workersDev: true }, signIn: { github: false, google: false }, secrets: { cookieSecret: false, kek: false }, admins: { count: 0, entries: [] }, mail: { ...STATUS.mail, mode: "resend", resendKey: false } } });
    for (const key of ["origin", "signin", "cookie-secret", "kek", "admins", "mail"]) {
      expect(rowOf(bad, key), key).toContain("data-mtip");
      expect(rowOf(bad, key), key).toMatch(/role="img"|aria-hidden="true"/);
    }
    expect(rowOf(bad, "cookie-secret")).toContain("Missing");
    // On its workers.dev name with no PUBLIC_ORIGIN: one line recommending it.
    expect(rowOf(bad, "origin")).toContain("workers.dev address");
    const other = instanceTab({ status: "ok", data: { ...STATUS, origin: { value: "https://trov.acme.test", source: "request", workersDev: false } } });
    expect(rowOf(other, "origin")).not.toContain("workers.dev address");
  });
  it("what it tells trov.dev: one row a setting, on or off, naming its var; off is the normal state", () => {
    const off = instanceTab({ status: "ok", data: STATUS });
    const on = instanceTab({ status: "ok", data: { ...STATUS, sharing: { instance: true, reports: true } } });
    for (const [key, name] of [["share-instance", "TROV_SHARE_INSTANCE"], ["share-reports", "TROV_SHARE_REPORTS"]]) {
      expect(rowOf(off, key)).toContain(">Off<");
      expect(rowOf(off, key)).toContain("nothing is sent");
      expect(rowOf(on, key)).toContain(">On<");
      for (const h of [off, on]) { expect(rowOf(h, key)).toContain(name); expect(rowOf(h, key)).not.toContain("data-mtip"); }
    }
    const one = instanceTab({ status: "ok", data: { ...STATUS, sharing: { instance: false, reports: true } } });
    expect(rowOf(one, "share-instance")).toContain(">Off<");
    expect(rowOf(one, "share-reports")).toContain(">On<");
  });
  it("never a pill: no uppercase, no tinted badge", () => {
    const h = instanceTab({ status: "ok", data: { ...STATUS, secrets: { cookieSecret: false, kek: false } } });
    expect(h).not.toMatch(/text-transform:\s*uppercase/);
    expect(h).not.toContain("●");
  });
});

describe("where to write", () => {
  it("trov.dev: the error card names hello@trov.dev, as before", () => {
    expect(bootFailedCard("failed")).toContain('href="mailto:hello@trov.dev"');
    const closed = new ApiError(429, "support_closed");
    expect(supportFailure(closed, true)).toContain("Email hello@trov.dev instead.");
  });
  it("a self-hosted instance with its own address names it", () => {
    setInstanceConfig({ ...SELF, contactEmail: "ops@acme.test" });
    expect(bootFailedCard("failed")).toContain('href="mailto:ops@acme.test"');
    expect(supportFailure(new ApiError(429, "support_closed"), true)).toContain("Email ops@acme.test instead.");
  });
  it("a self-hosted instance with none names no address, and never trov.dev's", () => {
    setInstanceConfig(SELF);
    const card = bootFailedCard("failed");
    expect(card).not.toContain("trov.dev");
    expect(card).toContain("ask whoever runs this Trov");
    const msg = supportFailure(new ApiError(429, "support_closed"), true);
    expect(msg).not.toContain("@");
    expect(msg).toContain("tell whoever runs this Trov");
  });
});
