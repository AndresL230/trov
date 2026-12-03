/**
 * Sandboxes — the screens (web/src/sandboxes.ts, web/src/sandboxes-settings.ts; docs/architecture/sandboxes.md):
 *   • Monitor › Sandboxes: the lead per access (on with a cap, no limit, not included, off), the rows from Trov's own
 *     record (name, id, creator, profile, the boot's mark, the six-hour bars), "—" until Refresh and the live state
 *     after it, a degraded Refresh said in words, Stop / Start only once the state is known and only for who may act,
 *     an opened row's stories and Right now, Deleted, the empty layouts, the delete confirmation;
 *   • Org settings › Sandboxes: the profiles, the two rules (locked for a member), the profile editor and its draft;
 *   • the route, the sidebar row, the org tab.
 * Pure: HTML-string assertions over real render() passes and the views.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../web/src/markdown", () => ({ renderMarkdown: (b: string) => b, renderMarkdownInline: (t: string) => t }));
import { render, initialState, type AppState } from "../web/src/render";
import { sandboxesView, sandboxesOverlays, durOf, initialSandboxesUi, type SandboxesUi, type SandboxesProps } from "../web/src/sandboxes";
import { sandboxSettingsTab, draftOf, draftBody, type SandboxSettingsProps } from "../web/src/sandboxes-settings";
import { parseHash, hashForRoute } from "../web/src/hash";
import { initialDropdownUi } from "../web/src/dropdown";
import { sandboxStories, checkSandboxProfile, type SandboxEventView, type SandboxesPage, type SandboxRowView, type SandboxSettingsPage, type SandboxProfileView } from "@shared/sandboxes-core";
import type { PersonSummary } from "@shared/people";
import { sandboxCostsView, costBars, NEVER_SYNCED } from "../web/src/platform-sandboxes";
import { platformView, initialPlat, type PlatState } from "../web/src/platform";
import type { PlatformSandboxCosts } from "@shared/sandbox-costs-core";

const NOW = Date.parse("2026-12-01T19:30:00Z");
const at = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const PEOPLE: PersonSummary[] = [
  { handle: "ana", name: "Ana Ruiz", color: "fern", avatar_url: null, role: null },
  { handle: "leo", name: "Leo Marsh", color: "sky", avatar_url: null, role: null },
] as unknown as PersonSummary[];
const person = (h: string) => PEOPLE.find((p) => p.handle === h) ?? null;

let id = 0;
const ev = (o: Partial<SandboxEventView>): SandboxEventView => ({
  id: ++id, at: at(20), actor: "ana", source: "agent", tool: "sandbox_exec", subject: "npm test", result: "", exit_code: 0, ms: 1200, failed: false, output: null, ...o,
});
const EVENTS: SandboxEventView[] = [
  ev({ tool: "sandbox_create", subject: "from api", exit_code: null, at: at(40) }),
  ev({ source: "boot", tool: "boot_step", subject: "clone sapling/api@main", at: at(39), ms: 3000 }),
  ev({ source: "boot", tool: "boot_step", subject: "npm ci", at: at(39), ms: 41_000 }),
  ev({ subject: "npm test", exit_code: 1, failed: true, output: "2 failing\n  auth › refreshes an expired token", at: at(30) }),
  ev({ tool: "sandbox_write_file", subject: "src/auth/token.ts", exit_code: null, result: "2100 bytes", at: at(29) }),
  ev({ subject: "npm test", at: at(28) }),
];
const ROW = (o: Partial<SandboxRowView> = {}): SandboxRowView => ({
  id: "sbx_3c9e41a7", name: "api-tests", profile: "api", created_by: "ana", created_at: at(40), deleted_at: null, deleted_by: null, boot_state: "ready",
  last_event_at: at(28), activity: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 3], stories: sandboxStories(EVENTS, "api"), event_count: EVENTS.length, ...o,
});
const PAGE = (o: Partial<SandboxesPage> = {}): SandboxesPage => ({
  access: { status: "on", cap: 3, plan: "team" }, used: 2, rules: { members_act: true, public_previews: false }, can_act: true, is_admin: true,
  sandboxes: [ROW(), ROW({ id: "sbx_7f2a90c3", name: "web-preview", profile: null, created_by: "leo", boot_state: "failed", activity: new Array(12).fill(0), stories: [], event_count: 0 })],
  history: [ROW({ id: "sbx_19ac03d2", name: "landing-preview", deleted_at: at(600), deleted_by: "ana" })],
  profiles: [{ key: "api", name: "API", repo: "sapling/api" }], runner: true,
  compute: { synced_at: null, month_run_s: 0, month_sandboxes: 0, by_sandbox: {} }, ...o,
});
const ui = (o: Partial<SandboxesUi> = {}): SandboxesUi => ({ ...initialSandboxesUi(), slug: "saplinglearn", page: { status: "ok", data: PAGE() }, ...o });
const view = (u: SandboxesUi, role: SandboxesProps["role"] = "owner") => sandboxesView({ ui: u, role, now: NOW, person });
const LIVE = {
  at: at(1), live: {
    sbx_3c9e41a7: { at: at(1), state: "started", public: true, cpu: 1, memory_gib: 1, disk_gib: 3, disk_used_gib: 1.8, auto_stop_minutes: 60, ports: [8000], processes: ["npm run dev"], error: null },
    sbx_7f2a90c3: { at: at(1), state: "stopped", public: false, cpu: 2, memory_gib: 4, disk_gib: 10, disk_used_gib: null, auto_stop_minutes: 30, ports: [], processes: [], error: null },
  },
};

describe("Monitor › Sandboxes", () => {
  it("leads with the plan's numbers and says state loads on Refresh; every row is '—' until then", () => {
    const h = view(ui());
    expect(h).toContain("<strong>2</strong> of <strong>3</strong> sandboxes in use");
    expect(h).toContain("State and sizes load when you refresh.");
    expect(h.split("State loads on Refresh").length - 1).toBe(2);
    expect(h).toContain("api-tests");
    expect(h).toContain("sbx_3c9e41a7");
    expect(h).toContain("Ana Ruiz");
    expect(h).toContain("from </span><span style=\"color:var(--fg-70)\">api");
    expect(h).toContain("no profile");
    expect(h).toContain("6 calls · last 6 hours");
    // No Stop / Start before the state is known.
    expect(h).not.toContain('data-act="sbxStop"');
    expect(h).not.toContain('data-act="sbxStart"');
  });

  it("marks a failed boot from Trov's record, with no refresh", () => {
    expect(view(ui())).toContain("Boot failed");
  });

  it("after Refresh: Running and its size, Stopped as a mark, Public, Stop and Start for who may act", () => {
    const h = view(ui({ live: LIVE }));
    expect(h).toContain("Running");
    expect(h).toContain("1 CPU · 1 GB · 3 GB disk");
    expect(h).toContain(">Stopped<");
    expect(h).toContain(">Public<");
    expect(h).toContain('data-act="sbxStop" data-arg="sbx_3c9e41a7"');
    expect(h).toContain('data-act="sbxStart" data-arg="sbx_7f2a90c3"');
    expect(h).toContain("live as of");
    // A member the org's rule keeps out sees no Stop / Start.
    const member = view(ui({ live: LIVE, page: { status: "ok", data: PAGE({ can_act: false, is_admin: false, rules: { members_act: false, public_previews: false } }) } }), "member");
    expect(member).not.toContain('data-act="sbxStop"');
    expect(member).toContain("Admins and owners can stop or delete one");
  });

  it("a runner that didn't answer is said, never guessed", () => {
    const h = view(ui({ live: { at: at(0), live: {}, degraded: true, error: "The sandbox service is unreachable right now." } }));
    expect(h).toContain("Live state unavailable");
    expect(h).toContain("The sandbox service is unreachable right now");
    expect(h).toContain("Runner didn't answer");
  });

  it("an opened row tells Trov's record as stories, with the failure's output, beside Right now", () => {
    const h = view(ui({ live: LIVE, open: "sbx_3c9e41a7" }));
    expect(h).toContain("What the agent did");
    expect(h).toContain("Booted from api: 2 steps");
    expect(h).toContain("Ran 2 commands, touched 1 file; 1 failure");
    expect(h).toContain("auth › refreshes an expired token");
    expect(h).toContain("exit 1 · 1s");
    expect(h).toContain("Right now");
    expect(h).toContain("1.8 GB of 3 GB used");
    expect(h).toContain('data-act="sbxPreview" data-arg="sbx_3c9e41a7:8000"');
    expect(h).toContain("After 60 idle minutes");
    expect(h).toContain("Delete sandbox…");
    expect(h).toContain('aria-expanded="true"');
  });

  it("at the limit, the lead says the next create is refused", () => {
    expect(view(ui({ page: { status: "ok", data: PAGE({ used: 3 }) } }))).toContain("At the limit");
  });

  it("Deleted keeps the record, opened on demand", () => {
    expect(view(ui())).toContain("Deleted");
    const open = view(ui({ historyOpen: true }));
    expect(open).toContain("landing-preview");
    expect(open).toContain("Deleted by Ana Ruiz");
  });

  it("empty: no sandboxes yet, not included (owner gets Upgrade), turned off", () => {
    const none = view(ui({ page: { status: "ok", data: PAGE({ sandboxes: [], used: 0, history: [] }) } }));
    expect(none).toContain("No sandboxes yet");
    expect(none).toContain("spin up a api sandbox");
    expect(none).toContain("Connect an agent");
    const free = view(ui({ page: { status: "ok", data: PAGE({ sandboxes: [], used: 0, history: [], access: { status: "not_included", cap: 0, plan: "free" } }) } }));
    expect(free).toContain("Sandboxes come with Pro");
    expect(free).toContain("Upgrade in Org settings");
    const freeMember = view(ui({ page: { status: "ok", data: PAGE({ sandboxes: [], used: 0, history: [], access: { status: "not_included", cap: 0, plan: "free" } }) } }), "member");
    expect(freeMember).not.toContain("Upgrade in Org settings");
    const off = view(ui({ page: { status: "ok", data: PAGE({ sandboxes: [], used: 0, history: [], access: { status: "off", cap: 0, plan: "team" } }) } }));
    expect(off).toContain("Sandboxes are off for this organization");
    expect(off).toContain("Agents can't create or use one.");
  });

  it("loading is a skeleton, a failed read says so with Try again", () => {
    expect(view(ui({ page: { status: "loading", data: null } }))).toContain("Loading sandboxes");
    expect(view(ui({ page: { status: "error", data: null } }))).toContain('data-act="sbxReload"');
  });

  it("the delete confirmation says what goes and what stays", () => {
    const h = sandboxesOverlays(ui({ live: LIVE, del: { id: "sbx_3c9e41a7", name: "api-tests", busy: false, error: null } }));
    expect(h).toContain("Delete &quot;api-tests&quot;?");
    expect(h).toContain("Goes:");
    expect(h).toContain("Stays:");
    expect(h).toContain("It is running now");
    expect(h).toContain('data-act="sbxDelGo"');
  });

  it("durations read like people write them", () => {
    expect(durOf(44_000)).toBe("44s");
    expect(durOf(72_000)).toBe("1m 12s");
    expect(durOf(null)).toBe("");
  });
});

const PROFILE: SandboxProfileView = {
  key: "api", name: "API", description: "sapling/api, migrated, dev server on 8000.", repo: "sapling/api", branch: "main", size: "small", image: null,
  setup: ["npm ci", "npm run db:migrate:local"], start_cmd: "npm run dev", port: 8000, env: { NODE_ENV: "development" }, auto_stop: 60, delete_days: 7,
  created_by: "ana", created_at: at(5000), updated_by: "ana", updated_at: at(5000),
  boots: [{ id: "sbx_3c9e41a7", name: "api-tests", at: at(40), by: "ana", boot_state: "ready" }],
};
const SETTINGS: SandboxSettingsPage = { access: { status: "on", cap: 3, plan: "team" }, rules: { members_act: true, public_previews: false }, profiles: [PROFILE], repos: ["sapling/api", "sapling/web"] };
const sprops = (u: Partial<SandboxesUi> = {}, role: SandboxSettingsProps["role"] = "owner"): SandboxSettingsProps =>
  ({ ui: ui({ settings: { status: "ok", data: SETTINGS }, ...u }), role, now: NOW, person, dd: initialDropdownUi() });

describe("Org settings › Sandboxes", () => {
  it("lists the profiles with what they boot, and the rules an admin can change", () => {
    const h = sandboxSettingsTab(sprops());
    expect(h).toContain('profile: "api"');
    expect(h).toContain("sapling/api</span> @ main · Small · 2 setup steps · opens :8000");
    expect(h).toContain("Last boot Today");
    expect(h).toContain('data-act="sbxProfileNew"');
    expect(h).toContain('data-act="sbxRuleAct"');
    expect(h).toContain('data-act="sbxRulePublic"');
    expect(h).toContain("Coming next");
  });

  it("a member reads it: View, no New profile, the switches locked", () => {
    const h = sandboxSettingsTab(sprops({}, "member"));
    expect(h).toContain(">View<");
    expect(h).not.toContain('data-act="sbxProfileNew"');
    expect(h).not.toContain('data-act="sbxRuleAct"');
    expect(h).toContain("Only admins and owners change these");
  });

  it("the editor: the draft's fields, the key fixed once saved, Save and Delete for an admin", () => {
    const d = draftOf(PROFILE, SETTINGS.repos);
    const h = sandboxSettingsTab(sprops({ edit: d }));
    expect(h).toContain("Profiles");
    expect(h).toContain('value="npm run db:migrate:local"');
    expect(h).toContain('value="NODE_ENV"');
    expect(h).toMatch(/id="sbx-p-key"[^>]*disabled/);
    expect(h).toContain('data-act="sbxProfileSave"');
    expect(h).toContain("Delete profile…");
    expect(h).toContain("sandbox_create");
    expect(h).toContain("api-tests");
    // A new one: the key is editable, no Delete.
    const fresh = sandboxSettingsTab(sprops({ edit: draftOf(null, SETTINGS.repos) }));
    expect(fresh).not.toMatch(/id="sbx-p-key"[^>]*disabled/);
    expect(fresh).not.toContain("Delete profile…");
    expect(fresh).toContain("New profile");
  });

  it("the draft's body is what the server's own check accepts", () => {
    const body = draftBody(draftOf(PROFILE, SETTINGS.repos));
    const check = checkSandboxProfile({ ...body, key: "api" });
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.profile).toMatchObject({ repo: "sapling/api", setup: ["npm ci", "npm run db:migrate:local"], port: 8000, env: { NODE_ENV: "development" } });
    // A port with no start command is refused in words.
    const bad = checkSandboxProfile({ ...body, key: "api", start_cmd: null });
    expect(bad.ok).toBe(false);
  });
});

describe("the route, the sidebar, the org tab", () => {
  it("#sandboxes is a plain screen", () => {
    expect(parseHash("#sandboxes").screen).toBe("sandboxes");
    expect(hashForRoute({ screen: "sandboxes" } as Parameters<typeof hashForRoute>[0])).toBe("#sandboxes");
    expect(parseHash("#org/sandboxes")).toMatchObject({ screen: "org", orgTab: "sandboxes" });
  });

  it("renders in the app under Monitor, lit, with Refresh in the header and the page patched in place", () => {
    const s: AppState = initialState();
    s.view = "app"; s.screen = "sandboxes"; s.orgSlug = "saplinglearn";
    (s as { me: unknown }).me = { handle: "ana", name: "Ana", avatar_url: null, color: "fern", identities: [], orgs: [{ slug: "saplinglearn", name: "SaplingLearn", role: "owner", plan: "team" }], superadmin: false, pending_invites: 0 };
    s.sandboxes = ui();
    const h = render(s);
    expect(h).toContain('data-act="goSandboxes"');
    expect(h).toMatch(/cnpy-navrow n-sandboxes is-active/);
    expect(h).toContain('data-act="sbxRefresh"');
    expect(h).toContain('data-morph="sandboxes"');
    expect(h).toContain(">Sandboxes</h1>");
  });
});

describe("costs (0091_sandbox_costs)", () => {
  it("Monitor: running time per sandbox and this month's — never a price; nothing before the first sync", () => {
    const before = view(ui());
    expect(before).not.toContain("ran ");
    expect(before).not.toContain("this month");
    const page = PAGE({ compute: { synced_at: at(20), month_run_s: 13_200, month_sandboxes: 2, by_sandbox: { sbx_3c9e41a7: 3720, sbx_7f2a90c3: null, sbx_19ac03d2: 600 } } });
    const h = view(ui({ page: { status: "ok", data: page }, historyOpen: true }));
    expect(h).toContain("Sandboxes ran 3h 40m this month across 2 sandboxes (updated hourly).");
    expect(h).toContain("ran 1h 2m"); // a live row
    expect(h).toContain("· ran 10m"); // the deleted one
    // A size Trov never saw reads nothing, not "—" in a sentence; and no dollar sign anywhere.
    expect(h.split("ran ").length - 1).toBe(3);
    expect(h).not.toContain("$");
    const unknown = view(ui({ page: { status: "ok", data: PAGE({ compute: { synced_at: at(20), month_run_s: null, month_sandboxes: 3, by_sandbox: {} } }) } }));
    expect(unknown).toContain("3 sandboxes ran this month (updated hourly).");
  });

  const COSTS = (o: Partial<PlatformSandboxCosts> = {}): PlatformSandboxCosts => ({
    days: 7, since: "2026-11-25", until: "2026-12-01", synced_at: at(12),
    account_usd: 3.2, trov_usd: 1.25, trov_sandboxes: 3, other_usd: 1.95,
    running: [{ org_slug: "saplinglearn", org_name: "SaplingLearn", id: "sbx_3c9e41a7", name: "api-tests", created_by: "ana", profile: "api", created_at: at(90), size: { cpu: 2, memory_gib: 4, disk_gib: 8 }, usd_h: 0.1665, cost_usd: 0.42, run_s: 5400, seen_at: at(12) }],
    running_usd_h: 0.1665,
    series: Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-${25 + i}`.replace("2026-11-31", "2026-12-01"), trov_usd: i === 6 ? 0.8 : 0.05, account_usd: i === 2 ? null : 0.5 })),
    orgs: [
      { slug: "saplinglearn", name: "SaplingLearn", logo_url: null, cost_usd: 1.1, sandboxes: 2, run_s: null, running: 1, running_usd_h: 0.1665 },
      { slug: "acme", name: "Acme", logo_url: null, cost_usd: 0.15, sandboxes: 1, run_s: 1800, running: 0, running_usd_h: 0 },
    ],
    top: [
      { org_slug: "saplinglearn", org_name: "SaplingLearn", id: "sbx_3c9e41a7", name: "api-tests", created_by: "ana", profile: "api", deleted: false, cost_usd: 0.42, run_s: 5400 },
      { org_slug: "saplinglearn", org_name: "SaplingLearn", id: "sbx_19ac03d2", name: "landing-preview", created_by: "leo", profile: null, deleted: true, cost_usd: 0.3, run_s: null },
    ],
    ...o,
  });

  it("Platform › Sandboxes: the bill, Trov's share, other use, running now with its rate, per org, the most expensive", () => {
    const h = sandboxCostsView({ status: "ok", costs: COSTS(), days: 7 });
    expect(h).toContain("<strong>$1.25</strong> on Trov's sandboxes in 7 days");
    expect(h).toContain("<strong>1</strong> running now at about $0.167/h");
    for (const s of ["Daytona bill", "$3.20", "Trov's sandboxes", "Other use", "$1.95", "Running now", "Per day (UTC)", "By organization", "Most expensive sandboxes"]) expect(h).toContain(s);
    expect(h).toContain('data-sbx-running="sbx_3c9e41a7"');
    expect(h).toContain("2 CPU · 4 GiB");
    expect(h).toContain("1h 30m");
    expect(h).toContain('data-sbx-org="acme"');
    expect(h).toContain('data-sbx-top="sbx_19ac03d2"');
    expect(h).toContain(">Deleted<"); // a mark, not a pill
    expect(h).toContain('data-act="platSbxDays"');
    expect(h).toMatch(/last read/);
  });

  it("Platform › Sandboxes: never read says so instead of zeros; loading and failure", () => {
    const never = sandboxCostsView({ status: "ok", costs: COSTS({ synced_at: null, account_usd: null, other_usd: null }), days: 30 });
    expect(never).toContain("No sandbox costs yet");
    expect(never).toContain(NEVER_SYNCED.replace(/'/g, "&#39;"));
    expect(never).not.toContain("$0.00");
    expect(sandboxCostsView({ status: "loading", costs: null, days: 30 })).toContain("Loading sandbox costs");
    expect(sandboxCostsView({ status: "error", costs: null, days: 30 })).toContain("Couldn't load sandbox costs");
    // Nothing ran in the window, but the bill was read: the empty sentence, not an empty table.
    expect(sandboxCostsView({ status: "ok", costs: COSTS({ orgs: [], top: [], running: [], trov_usd: 0 }), days: 7 })).toContain("No sandbox ran in the last 7 days");
  });

  it("the per-day bars: a day never read is a gap, Trov's share sits under the rest", () => {
    const svg = costBars(COSTS().series);
    expect(svg).toContain("2026-11-27: not read");
    expect(svg).toContain("2026-12-01: $0.50 billed, $0.80 Trov&#39;s");
    expect(costBars(COSTS().series.map((d) => ({ ...d, trov_usd: 0, account_usd: 0 })))).toContain("nothing billed in this window");
  });

  it("Platform has a Sandboxes tab that renders the view", () => {
    const p: PlatState = { ...initialPlat(), superadmin: true, tab: "sandboxes", sandboxCosts: { status: "ok", data: COSTS() }, sandboxCostDays: 7 };
    const h = platformView(p, "AndresL230");
    expect(h).toContain(">Sandboxes<");
    expect(h).toContain("Most expensive sandboxes");
  });
});
