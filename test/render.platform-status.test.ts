/**
 * Render tests — the INSTANCE area: what Platform becomes on someone's own instance (web/src/platform-core.ts
 * `platTabs`, web/src/platform-status.ts; docs/architecture/organizations.md › The instance's status).
 * Pure functions, mock-fed state, HTML-string assertions. Covers Status in its main states (everything ready,
 * several things not set, a failed read, a degraded Health), the commands (SELF_HOSTING.md's, never a secret),
 * Health's sentences, About, what is hidden there (Access, plans, gifts), and that trov.dev is unchanged.
 */
import { afterEach, describe, expect, it } from "vitest";
import css from "../web/src/trov.css?raw";
import guide from "../SELF_HOSTING.md?raw";
import { HOSTED_INSTANCE_CONFIG, setInstanceConfig, type InstanceConfig } from "../web/src/instance";
import {
  initialPlat, platformView, platformOrgView, platformDialogs, platformTabBar, platTabs, shownPlatTab, homePlatTab, platformAreaName,
  orgsTab, adminsTab, addOrgModal, blankAddOrg, type PlatState,
} from "../web/src/platform";
import { statusTab, statusRows, healthLines, aboutBlock, ago, secretCommand, APPLY_COMMAND } from "../web/src/platform-status";
import { orgPlanSection, planModal, limitDraftOf } from "../web/src/platform-access";
import { render, initialState, type AppState } from "../web/src/render";
import { parseHash, hashForRoute } from "../web/src/hash";
import { orgMenu, initialOrgsUi } from "../web/src/org-picker";
import { PLANS, resolveEntitlements } from "@shared/plans";
import type { PlatformOrgRow, PlatformOrgDetail } from "@shared/orgs";
import type { InstanceCapabilities, InstanceHealth, InstanceStatus } from "@shared/instance-status-core";
import { buildCommit as commitOfBuild, instanceDefine } from "../web/instance-build";
import { loadWebChunks } from "./helpers/web-chunks";

loadWebChunks();

const SELF: InstanceConfig = {
  ...HOSTED_INSTANCE_CONFIG, selfHosted: true, billing: false, publicOrigin: "https://trov.acme.test", sourceRepo: "https://github.com/AndresL230/trov",
  legalEntity: null, legalPages: false,
};
afterEach(() => setInstanceConfig(HOSTED_INSTANCE_CONFIG));
const selfHosted = () => setInstanceConfig(SELF);

const NOW = Date.parse("2026-12-21T15:00:00.000Z");
const READY: InstanceCapabilities = {
  sign_in: { github: "ready", google: "ready" },
  encryption_key: { state: "ready", rotating: false },
  address: { configured: "https://trov.acme.test", seen: "https://trov.acme.test", matches: true },
  mail: { mode: "resend", key: true, from: "trov@acme.test", from_set: true, support_to: true },
  ai: true, tag_suggestions: true,
  github_app: { id: true, private_key: true, slug: true, webhook_secret: true },
  sandboxes: true,
  cron_budget: { value: 900, set: false },
  signup: { policy: "restricted", domains: ["acme.test"], github_orgs: ["acme"] },
  admins: { count: 2, listed: 1 },
  source: { repo: "https://github.com/acme/trov", upstream: false },
};
const BARE: InstanceCapabilities = {
  sign_in: { github: "ready", google: "not_set" },
  encryption_key: { state: "missing", rotating: false },
  address: { configured: null, seen: "https://trov-selfhost.acme.workers.dev", matches: false },
  mail: { mode: "local", key: false, from: "hello@trov.dev", from_set: false, support_to: false },
  ai: false, tag_suggestions: false,
  github_app: { id: false, private_key: false, slug: false, webhook_secret: false },
  sandboxes: false,
  cron_budget: { value: 45, set: true },
  signup: { policy: "open", domains: [], github_orgs: [] },
  admins: { count: 1, listed: 1 },
  source: { repo: "https://github.com/AndresL230/trov", upstream: true },
};
const FINE: InstanceHealth = {
  jobs: { repo: "2026-12-21T14:56:00.000Z", daily_digest: "2026-12-21T13:00:00.000Z", weekly_digest: "2026-12-14T13:00:00.000Z" },
  webhook: { last_received_at: "2026-12-21T14:40:00.000Z" },
  mail: { last_sent_at: "2026-12-21T13:00:05.000Z", last_failed_at: "2026-12-01T13:00:00.000Z" },
  migrations: { applied: 70, latest: "0095_resource_holds.sql", expected: "0095_resource_holds.sql" },
  storage: { artifact_bytes: 250 * 1024 * 1024, database_bytes: 4 * 1024 * 1024 },
  degraded: false,
};
const NOTHING: InstanceHealth = {
  jobs: { repo: null, daily_digest: null, weekly_digest: null }, webhook: { last_received_at: null }, mail: { last_sent_at: null, last_failed_at: null },
  migrations: { applied: 70, latest: "0095_resource_holds.sql", expected: "0095_resource_holds.sql" }, storage: { artifact_bytes: null, database_bytes: null }, degraded: false,
};
const status = (capabilities: InstanceCapabilities = READY, health: InstanceHealth = FINE): InstanceStatus =>
  ({ self_hosted: true, capabilities, health, at: "2026-12-21T14:59:50.000Z" });
const ok = (s: InstanceStatus) => ({ status: "ok" as const, data: s });
const row = (c: InstanceCapabilities, key: string) => statusRows(c).find((r) => r.key === key)!;
const line = (h: InstanceHealth, key: string, c: InstanceCapabilities = READY) => healthLines(h, c, NOW).find((l) => l.key === key)!;

const org = (over: Partial<PlatformOrgRow> = {}): PlatformOrgRow => ({
  slug: "acme", name: "Acme", status: "active", created_at: "2026-09-01T10:00:00.000Z", created_by: "anya",
  suspended_at: null, suspended_by: null, owners: [{ handle: "maya", name: "Maya Ortiz" }], member_count: 4, pending_invites: 1,
  last_activity_at: "2026-10-05T10:00:00.000Z",
  plan: { plan: "enterprise", status: "active", source: "granted", period_end: null, overrides: { repositories: 3 }, entitlements: resolveEntitlements("enterprise", { repositories: 3 }), seats_used: 5 } as PlatformOrgRow["plan"],
  ...over,
});
const plat = (over: Partial<PlatState> = {}): PlatState => ({ ...initialPlat(), superadmin: true, orgs: { status: "ok", data: [org()] }, ...over });

describe("the area on someone's own instance", () => {
  it("is called Instance, opens on Status, and has no Access tab; Admins reads People and admins", () => {
    selfHosted();
    expect(platformAreaName()).toBe("Instance");
    expect(homePlatTab()).toBe("status");
    expect(platTabs()).toEqual(["status", "orgs", "admins", "usage", "sandboxes", "support", "audit"]);
    expect(shownPlatTab("access")).toBe("status"); // an old link to a tab that is not shown here
    const bar = platformTabBar("status");
    expect(bar).toContain('aria-label="Instance sections"');
    expect([...bar.matchAll(/role="tab"[^>]*data-field="tab:plat-tab:([a-z]+)"/g)].map((m) => m[1])).toEqual(["status", "orgs", "admins", "usage", "sandboxes", "support", "audit"]);
    expect(bar).toContain(">People and admins<");
    expect(bar).not.toContain(">Access<");
    // It stays the product's tab bar (page sections are `tabBar()`), not a hand-rolled rail.
    expect(bar).toContain('class="cnpy-tabs"');
  });

  it("the bare #platform is Status there, and Organizations has its own address", () => {
    selfHosted();
    expect(parseHash("#platform")).toMatchObject({ screen: "platform", platTab: "status" });
    expect(hashForRoute({ screen: "platform", platTab: "status" } as never)).toBe("#platform");
    expect(hashForRoute({ screen: "platform", platTab: "orgs" } as never)).toBe("#platform/orgs");
    expect(parseHash("#platform/orgs")).toMatchObject({ screen: "platform", platTab: "orgs" });
  });

  it("the standalone page says Instance and which instance it is; the org menu's entry is relabelled, not added", () => {
    selfHosted();
    const s: AppState = { ...initialState(), view: "platform", screen: "platform", orgSlug: null, plat: plat({ tab: "status", status: ok(status()) }),
      me: { handle: "anya", name: "Anya", email: null, color: "moss", avatar_url: null, avatar_source: null, admin: false, identities: [], orgs: [], superadmin: true, pending_invites: 0 } as AppState["me"] };
    const html = render(s);
    expect(html).toContain('<h1 class="cnpy-platpage-t">Instance</h1><span class="plat-host">trov.acme.test</span>');
    expect(html).toContain('data-screen-label="Instance (outside an organization)"');
    expect(html).not.toContain(">Platform<");
    expect(html).toContain("data-status-rows");
    const menu = orgMenu({ orgs: null, mine: [{ slug: "acme", name: "Acme", role: "owner" }], current: "acme", status: "ok", ui: { ...initialOrgsUi(), menu: true }, superadmin: true } as never);
    expect(menu.match(/data-orgs-platform/g)).toHaveLength(1);
    expect(menu).toContain(">Instance</span>");
  });

  it("only a superadmin sees any of it: the gate's sentence otherwise, and no status markup", () => {
    selfHosted();
    for (const superadmin of [false, null]) {
      const html = platformView(plat({ superadmin, tab: "status", status: ok(status()) }));
      expect(html).not.toContain("data-status-rows");
      expect(html).not.toContain("wrangler");
    }
    expect(platformView(plat({ superadmin: false }))).toContain("This page isn't available to your account.");
  });
});

describe("Status — everything ready", () => {
  it("one row per capability, each a mark with a word and a sentence; nothing to decide", () => {
    selfHosted();
    const html = statusTab(ok(status()), NOW);
    expect([...html.matchAll(/data-status="([a-z_]+)"/g)].map((m) => m[1])).toEqual(
      ["sign_in", "encryption_key", "address", "mail", "ai", "tag_suggestions", "github_app", "sandboxes", "cron_budget", "signup", "admins", "source"]);
    expect(html).toContain("<strong>12</strong> of 12 capabilities are ready");
    expect(html).not.toContain("to decide");
    // Every state is a mark from marks.ts: a shape AND a word, never colour alone and never a pill.
    const marks = html.match(/<div class="plat-st-state">.*?<\/div>/g)!;
    expect(marks).toHaveLength(12);
    for (const m of marks) { expect(m).toContain("<svg"); expect(m).toMatch(/>(Ready|Restricted|Your repository)</); }
    expect(html).not.toMatch(/text-transform:\s*uppercase/);
    expect(statusRows(READY).every((r) => !r.attention && r.say.length > 20)).toBe(true);
    expect(row(READY, "signup").say).toContain("<code>@acme.test</code>");
    expect(row(READY, "mail").say).toContain("<code>trov@acme.test</code>");
  });

  it("Health says Fine, or one sentence, for each line; storage is the figures", () => {
    const lines = healthLines(FINE, READY, NOW);
    expect(lines.map((l) => l.key)).toEqual(["repo", "daily_digest", "weekly_digest", "webhook", "mail", "migrations", "storage"]);
    expect(lines.filter((l) => l.key !== "storage").every((l) => l.word === "Fine" && l.kind === "good")).toBe(true);
    expect(line(FINE, "repo").say).toBe("Last ran 4 minutes ago.");
    expect(line(FINE, "webhook").say).toBe("Last event received 20 minutes ago.");
    expect(line(FINE, "mail").say).toBe("Last sent 2 hours ago."); // an older failure is not the news
    expect(line(FINE, "migrations").say).toBe("All 70 are applied.");
    expect(line(FINE, "storage").say).toBe("Artifacts hold 250.0 MB in your R2 bucket. The database is 4.0 MB.");
    expect(statusTab(ok(status()), NOW)).toContain("read just now");
  });
});

describe("Status — several things not set", () => {
  it("says what each missing thing means for the people using the instance, and counts them", () => {
    selfHosted();
    const html = statusTab(ok(status(BARE)), NOW);
    expect(html).toContain("<strong>4</strong> of 12 capabilities are ready");
    expect(html).toContain("8 to decide");
    expect(row(BARE, "encryption_key")).toMatchObject({ kind: "bad", word: "Not set" });
    expect(row(BARE, "encryption_key").say).toContain("Connecting a repository with a token or adding a hosting provider fails.");
    expect(row(BARE, "mail")).toMatchObject({ kind: "off", word: "Off" });
    expect(row(BARE, "mail").say).toContain("This instance sends no email.");
    expect(row(BARE, "ai").say).toBe("Summaries, the My Work brief, roadmap themes and Ask Trov stay off for everyone.");
    expect(row(BARE, "sandboxes")).toMatchObject({ word: "Off" });
    expect(row(BARE, "signup")).toMatchObject({ kind: "waiting", word: "Open" });
    expect(row(BARE, "address")).toMatchObject({ kind: "warn", word: "Not set" });
    expect(row(BARE, "admins").say).toContain("1 person can open this area.");
    expect(row(BARE, "source")).toMatchObject({ word: "Upstream" });
    expect(row(BARE, "cron_budget").say).toContain("up to 45 requests, which fits Workers Free");
  });

  it("the in-between states: half a provider, a key that is not one, a differing address, a missing mail key, an incomplete App, a closed sign-up", () => {
    expect(row({ ...READY, sign_in: { github: "ready", google: "partial" } }, "sign_in")).toMatchObject({ kind: "warn", word: "Incomplete" });
    expect(row({ ...READY, sign_in: { github: "not_set", google: "not_set" } }, "sign_in")).toMatchObject({ kind: "bad", word: "Not set" });
    expect(row({ ...READY, encryption_key: { state: "malformed", rotating: false } }, "encryption_key")).toMatchObject({ kind: "bad", word: "Not a key" });
    expect(row({ ...READY, encryption_key: { state: "ready", rotating: true } }, "encryption_key").say).toContain("A rotation is under way");
    const differs = row({ ...READY, address: { configured: "https://trov.acme.test", seen: "https://old.acme.test", matches: false } }, "address");
    expect(differs).toMatchObject({ kind: "warn", word: "Differs" });
    expect(differs.say).toContain("<code>https://old.acme.test</code>");
    expect(row({ ...READY, mail: { ...READY.mail, key: false } }, "mail")).toMatchObject({ kind: "bad", word: "Key missing" });
    expect(row({ ...READY, mail: { ...READY.mail, from: "hello@trov.dev", from_set: false } }, "mail")).toMatchObject({ kind: "warn", word: "Sender not set" });
    const app = row({ ...READY, github_app: { id: true, private_key: true, slug: true, webhook_secret: false } }, "github_app");
    expect(app).toMatchObject({ kind: "warn", word: "Incomplete" });
    expect(app.say).toContain("<code>GITHUB_APP_WEBHOOK_SECRET</code> is not set");
    expect(app.how!.commands).toEqual([secretCommand("GITHUB_APP_WEBHOOK_SECRET")]);
    expect(row({ ...READY, signup: { policy: "restricted", domains: [], github_orgs: [] } }, "signup")).toMatchObject({ kind: "bad", word: "Closed" });
    // Unknown is said, never counted as zero.
    expect(row({ ...READY, admins: { count: null, listed: 0 } }, "admins")).toMatchObject({ word: "Not known yet" });
    expect(row({ ...READY, admins: { count: null, listed: 0 } }, "admins").say).not.toMatch(/\b0 (people|person)/);
  });

  it("how to change it is the guide's own command, with Copy; a paste field is never drawn and no secret is on the page", () => {
    selfHosted();
    const html = statusTab(ok(status(BARE)), NOW);
    // Every command on the page is in SELF_HOSTING.md, word for word (a secret's name stands in for <NAME>).
    const commands = [...new Set(statusRows(BARE).flatMap((r) => r.how?.commands ?? []))];
    expect(commands.length).toBeGreaterThan(6);
    for (const c of commands) {
      const inGuide = guide.includes(c) || (/^pnpm exec wrangler secret put [A-Z_]+ -c wrangler\.self-host\.toml$/.test(c) && guide.includes("pnpm exec wrangler secret put <NAME> -c wrangler.self-host.toml"));
      expect(inGuide, c).toBe(true);
    }
    expect(guide).toContain(APPLY_COMMAND);
    for (const name of ["TROV_KEK", "RESEND_API_KEY", "ANTHROPIC_API_KEY", "TYPESAFE_API_KEY", "GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_WEBHOOK_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) {
      expect(html, name).toContain(`pnpm exec wrangler secret put ${name} -c wrangler.self-host.toml`);
      expect(guide, name).toContain(name);
    }
    for (const v of ["NOTIFICATIONS_MODE", "MAIL_FROM", "PUBLIC_ORIGIN", "TROV_SIGNUP_ALLOW", "TROV_ADMINS", "TROV_SOURCE_REPO", "TROV_CRON_SUBREQUEST_BUDGET", "GITHUB_APP_SLUG"]) {
      expect(html, v).toContain(v);
      expect(guide, v).toContain(v);
    }
    // Each command box carries its own text for the Copy act, and names itself for a screen reader.
    const boxes = html.match(/<div class="plat-st-cmd"[\s\S]*?<\/button><\/div>/g)!;
    expect(boxes.length).toBeGreaterThan(8);
    for (const b of boxes) expect(b).toMatch(/data-act="platCopy" data-arg="[^"]+" class="cnpy-copybtn" title="Copy" aria-label="Copy the command [^"]+"/);
    // No way to type a secret into the page (it has nowhere safe to keep one), and none is shown.
    expect(html).not.toMatch(/<input|<textarea|type="password"/);
    expect(html).toContain("Secrets are never shown here.");
  });
});

describe("Status — a read that fails", () => {
  it("the first read failing is a sentence with Try again, never a blank page; About still draws", () => {
    selfHosted();
    const html = statusTab({ status: "error", data: null }, NOW);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Trov couldn't read this instance's status.");
    expect(html).toContain('data-act="platReload"');
    expect(html).toContain("data-status-about");
    expect(html).not.toContain("data-status-rows");
    // While it is out: a skeleton that says so.
    expect(statusTab({ status: "loading", data: null }, NOW)).toContain("Loading the instance");
  });

  it("a degraded Health says which lines could not be read and offers Try again; the rest still reads", () => {
    selfHosted();
    const degraded: InstanceHealth = { ...FINE, jobs: null, migrations: null, degraded: true };
    const html = statusTab(ok(status(READY, degraded)), NOW);
    expect(html).toContain("data-degraded");
    expect(html).toMatch(/<h2[^>]*>Health<\/h2><span class="cnpy-sechead-a"><button type="button" data-act="platReload"/);
    for (const key of ["repo", "daily_digest", "weekly_digest", "migrations"]) {
      expect(line(degraded, key)).toMatchObject({ kind: "warn", word: "Not read", say: "Trov couldn't read this just now." });
    }
    expect(line(degraded, "webhook").word).toBe("Fine");
    expect(html).toContain("data-status-rows"); // the capabilities are untouched
  });

  it("unknown is 'Not known yet', never a zero or a made-up time", () => {
    for (const key of ["repo", "daily_digest", "weekly_digest", "webhook", "mail"]) {
      expect(line(NOTHING, key), key).toMatchObject({ kind: "waiting", word: "Not known yet" });
      expect(line(NOTHING, key).say).not.toMatch(/\b0\b|1970|NaN/);
    }
    expect(line(NOTHING, "storage").say).toBe("Artifacts hold an amount not known yet in your R2 bucket. The database is a size not known yet.");
  });

  it("the sentences that need acting on: late jobs, failing mail, migrations behind or ahead, mail off", () => {
    const late = line({ ...FINE, jobs: { ...FINE.jobs!, repo: "2026-12-21T11:00:00.000Z" } }, "repo");
    expect(late).toMatchObject({ kind: "warn", word: "Late" });
    expect(late.say).toBe("Last ran 4 hours ago. They run every 10 minutes: check the Worker's cron triggers in the Cloudflare dashboard.");
    const failing = line({ ...FINE, mail: { last_sent_at: "2026-12-18T13:00:00.000Z", last_failed_at: "2026-12-21T13:00:00.000Z" } }, "mail");
    expect(failing).toMatchObject({ kind: "bad", word: "Failing" });
    expect(failing.say).toContain("The last send failed 2 hours ago. The last one that worked was 3 days ago.");
    expect(line({ ...FINE, mail: { last_sent_at: null, last_failed_at: "2026-12-21T13:00:00.000Z" } }, "mail").say).toContain("None has worked yet.");
    const behind = line({ ...FINE, migrations: { applied: 68, latest: "0093_email_provenance.sql", expected: "0095_resource_holds.sql" } }, "migrations");
    expect(behind).toMatchObject({ kind: "bad", word: "Behind", commands: [APPLY_COMMAND] });
    expect(behind.say).toContain("<code>0093_email_provenance</code>");
    expect(line({ ...FINE, migrations: { applied: 71, latest: "0096_next.sql", expected: "0095_resource_holds.sql" } }, "migrations")).toMatchObject({ kind: "warn", word: "Ahead" });
    expect(line(FINE, "mail", BARE)).toMatchObject({ kind: "off", word: "Off", say: "This instance sends no email." });
    expect(ago("2026-11-01T00:00:00.000Z", NOW)).toBe("on Nov 1, 2026");
  });
});

describe("About", () => {
  it("version and commit as the build knew them, the licence, the source link, the notices; no update check", () => {
    const html = aboutBlock({ repo: "https://github.com/acme/trov", upstream: false }, "0.12", { sha: "3f9c2e1a77b0", dirty: false });
    expect(html).toContain("Version 0.12. Built from commit <code>3f9c2e1</code>.");
    expect(html).toContain("AGPL-3.0");
    expect(html).toMatch(/<a href="\/source" target="_blank" rel="noopener" class="plat-st-link">/);
    expect(html).toContain("<code>https://github.com/acme/trov</code>");
    expect(html).toMatch(/<a href="\/third-party-notices\.txt"/);
    expect(html).toContain("Trov does not check for updates");
    expect(html).not.toContain("data-status-fork");
    expect(html).not.toMatch(/update available|api\.github\.com|releases\/latest/i);
  });

  it("says what it does not know, and marks a build with local changes", () => {
    expect(aboutBlock(null, "Unreleased", null)).toContain("A build ahead of the last numbered release. The build did not know its commit.");
    expect(aboutBlock(null, "0.12", { sha: "3f9c2e1a77b0", dirty: true })).toContain("with local changes that commit does not hold");
  });

  it("while the source is still upstream, reminds the operator to point it at their fork (AGPL-3.0 section 13)", () => {
    const html = aboutBlock({ repo: "https://github.com/AndresL230/trov", upstream: true }, "0.12", null);
    expect(html).toContain("data-status-fork");
    expect(html).toContain("If you changed the code, point <code>TROV_SOURCE_REPO</code> at your fork (AGPL-3.0 section 13).");
  });
});

describe("the build's commit (web/instance-build.ts)", () => {
  const SHA = "3f9c2e1a77b04c5d8e9f00112233445566778899";
  it("is Workers Builds' or TROV_BUILD_COMMIT when one is a commit id; git is not asked", () => {
    const never = () => { throw new Error("git was asked"); };
    expect(commitOfBuild({ WORKERS_CI_COMMIT_SHA: SHA.toUpperCase() }, never)).toEqual({ sha: SHA, dirty: false });
    expect(commitOfBuild({ WORKERS_CI_COMMIT_SHA: "not a sha", TROV_BUILD_COMMIT: "3f9c2e1" }, never)).toEqual({ sha: "3f9c2e1", dirty: false });
  });
  it("else is the clone's HEAD, marked when tracked files differ from it; null when git cannot say", () => {
    const git = (status: string | null) => (args: string[]) => (args[0] === "rev-parse" ? `${SHA}\n` : status);
    expect(commitOfBuild({}, git(""))).toEqual({ sha: SHA, dirty: false });
    expect(commitOfBuild({}, git(" M web/src/trov.css\n"))).toEqual({ sha: SHA, dirty: true });
    expect(commitOfBuild({}, git(null))).toEqual({ sha: SHA, dirty: true }); // unknown is not "clean"
    expect(commitOfBuild({}, () => null)).toBeNull();
    expect(commitOfBuild({}, () => "fatal: not a git repository")).toBeNull();
    expect(JSON.parse(instanceDefine(null, null).__TROV_BUILD_COMMIT__)).toBeNull();
    expect(instanceDefine(null, { sha: SHA, dirty: false }).__TROV_BUILD_INSTANCE__).toBe("null"); // a trov.dev build is still one
  });
});

describe("what is hosted-only is not drawn there", () => {
  const usage = {
    slug: "acme", name: "Acme", status: "active", created_at: "2026-09-01T10:00:00.000Z", last_activity_at: null,
    sizes: { members: 0, docs: 0, feed_entries: 0, tickets_open: 0, tickets_total: 0, sprints: 0, prompts: 0, handoffs: 0, artifacts: 0, artifact_bytes: 0, repo_events: 0, mcp_tokens: 0, oauth_grants: 0 },
    activity: { api_requests: 0, api_reads: 0, api_writes: 0, mcp_requests: 0, mcp_tool_calls: 0, active_people: 0, created: { feed_entries: 0, tickets: 0, doc_versions: 0, sprints: 0, prompts: 0, handoffs: 0, artifacts: 0 }, emails_sent: 0, top_tools: [] },
    series: [], summaries: { attempted: 0, succeeded: 0, failed: 0, capped: 0, fell_back: 0, chars_in: 0, chars_out: 0, tokens_in: 0, tokens_out: 0, month_used: 0, cap: null },
  };
  const detail = (): PlatformOrgDetail => ({ org: org(), members: [], invites: [], usage, summaries_enabled: false } as unknown as PlatformOrgDetail);

  it("Organizations has no Plan column", () => {
    selfHosted();
    const html = orgsTab(plat());
    expect(html).not.toContain("<span>Plan</span>");
    expect(html).not.toContain(PLANS.enterprise.name);
    expect(html).toContain('class="plat-thead plat-orgs-grid is-noplan"');
    expect(css).toContain(".plat-orgs-grid.is-noplan {");
  });

  it("an organization keeps its Limits: no plan name, no Change plan, no gift; Set limits opens the limits alone", () => {
    selfHosted();
    const section = orgPlanSection(org(), null);
    expect(section).toContain("data-plat-limits");
    expect(section).toContain(">Set limits<");
    expect(section).toContain('data-limit="repositories"');
    expect(section).toContain("set for this org");
    for (const gone of ["Change plan", "Gift a plan", "platGiftOpen", PLANS.enterprise.description]) expect(section, gone).not.toContain(gone);
    const page = platformOrgView(plat({ orgSlug: "acme", detail: { status: "ok", data: detail() }, orgAudit: { status: "ok", data: [] } }));
    expect(page).toMatch(/<h2[^>]*>Limits<\/h2>/);
    expect(page).not.toMatch(/<h2[^>]*>Plan<\/h2>/);
    expect(page).toContain("As an instance admin you can manage it");
    const modal = planModal({ slug: "acme", name: "Acme", current: org().plan!, plan: "enterprise", limits: limitDraftOf({ repositories: 3 }), confirm: false, busy: false, error: null, artifactBytes: null } as never);
    expect(modal).toContain("Set Acme's limits");
    expect(modal).not.toContain('id="plat-plan-pick"');
    expect(modal).not.toContain("Change Acme's plan");
  });

  it("Add organization asks for no plan; no Access dialog can open", () => {
    selfHosted();
    const add = addOrgModal(blankAddOrg());
    expect(add).not.toContain("plat-add-plan");
    expect(add).toContain('id="plat-add-name"');
    expect(platformDialogs(plat({ add: blankAddOrg() }), "platform")).not.toContain("data-dd-pop");
    expect(platformView(plat({ tab: "access" }))).not.toContain("Grant an organization");
  });

  it("People and admins speaks of instance admins, and keeps Accounts", () => {
    selfHosted();
    const html = adminsTab(plat({ admins: { status: "ok", data: [{ handle: "anya", name: "Anya", granted_at: "2026-10-01T00:00:00.000Z", granted_by: "TROV_ADMINS" }] } }), "anya");
    expect(html).toContain("<strong>1</strong> instance admin.");
    expect(html).toMatch(/<h2[^>]*>Instance admins<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>Accounts<\/h2>/);
    expect(html).toContain('aria-label="Remove @anya as instance admin"');
    expect(html).toContain("Make a person an instance admin");
    expect(html).not.toContain("grant them");
  });
});

describe("trov.dev is unchanged", () => {
  it("Platform, its seven tabs in their order, Organizations first, no Status", () => {
    expect(platformAreaName()).toBe("Platform");
    expect(homePlatTab()).toBe("orgs");
    expect(platTabs()).toEqual(["orgs", "access", "usage", "sandboxes", "support", "admins", "audit"]);
    expect(shownPlatTab("status")).toBe("orgs");
    const bar = platformTabBar("orgs");
    expect(bar).toContain('aria-label="Platform sections"');
    expect(bar).not.toContain(">Status<");
    expect(bar).toContain(">Admins<");
    expect(parseHash("#platform")).toMatchObject({ platTab: "orgs" });
    expect(hashForRoute({ screen: "platform", platTab: "orgs" } as never)).toBe("#platform");
    // A link to Status opens Organizations there, and draws nothing of it.
    expect(platformView(plat({ tab: "status", status: ok(status()) }))).not.toContain("data-status-rows");
  });

  it("keeps the Plan column, the plan section with Change plan and Gift a plan, and the plan in Add organization", () => {
    expect(orgsTab(plat())).toContain("<span>Plan</span>");
    expect(orgsTab(plat())).not.toContain("is-noplan");
    const section = orgPlanSection(org(), null);
    expect(section).toContain("Change plan");
    expect(section).toContain("Gift a plan");
    expect(section).not.toContain("data-plat-limits");
    expect(addOrgModal(blankAddOrg())).toContain("plat-add-plan");
    expect(adminsTab(plat({ admins: { status: "ok", data: [] } }), null)).toContain("Grant superadmin to a person");
  });
});

describe("design system", () => {
  it("the Status rows stack by their own card's width, and its colours are tokens", () => {
    expect(css).toMatch(/@container \(max-width: 640px\) \{\s*\.plat-st-row \{ grid-template-columns:minmax\(0,1fr\)/);
    selfHosted();
    const html = statusTab(ok(status(BARE)), NOW);
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b(?![^<]*<\/code>)/);
    expect(html.match(/class="cnpy-surface[^"]* plat-cq"/g)!.length).toBe(3); // capabilities, health, about
  });
});
