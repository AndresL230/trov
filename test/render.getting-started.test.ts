/**
 * Getting started on Home (web/src/getting-started.ts, composed by home-view.ts `homeStarted`): a new person sees what
 * they have not done yet, in order, with ONE step open; a step that cannot be done says what it waits for; every step's
 * button leads where it is done; the status line never says "All clear" while the list has something left.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../web/src/markdown", () => ({ renderMarkdown: (s: string) => s, renderMarkdownInline: (s: string) => s, enhance: () => {}, sanitizeSvg: (s: string) => s }));

import { FIRST_CALL_PROMPT, RECORD_PROMPT, type GettingStartedDTO, type GettingStartedKey } from "@shared/getting-started-core";
import type { SyncRunView, SyncStatusView } from "@shared/sync";
import { startedProps, startedView, type StartedInput } from "../web/src/getting-started";
import { homePage } from "../web/src/home";
import { homeHeadLanded, homeProps, initialHomeUi } from "../web/src/home-view";
import { initialState, type AppState } from "../web/src/render";
import { initialSyncUi, syncStepState, type SyncUi } from "../web/src/sync";
import { esc } from "../web/src/ui";

const ALL: GettingStartedKey[] = ["repo", "history", "agent", "session", "review", "team"];
const dto = (done: GettingStartedKey[] = [], o: Partial<GettingStartedDTO> = {}, keys = ALL): GettingStartedDTO => ({
  sample: false, dismissed: false, agentConnected: done.includes("agent"), steps: keys.map((key) => ({ key, done: done.includes(key), optional: key === "team" })), ...o,
});
const run = (o: Partial<SyncRunView> = {}): SyncRunView => ({ id: 1, repo: "acme/app", by: "ines", status: "running", batch: 2, batches: 5, phase: "reading_prs", failures: [], ...o }) as SyncRunView;
const status = (o: Partial<SyncStatusView> = {}): SyncStatusView => ({ repo: "acme/app", admin: true, blocked: null, connect: "app", via: "app", wrong_account: null, running: null, last: null, refreshed_at: null, summaries: {} as never, ...o });
const sync = (o: Partial<SyncUi> = {}): SyncUi => ({ ...initialSyncUi(), load: "ok", status: status(), ...o });
const draw = (o: Partial<StartedInput> = {}) => startedView(startedProps({ data: dto(), sync: sync(), waiting: { review: 0, unplaced: 0 }, solo: false, outMs: null, ...o }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
/** One step's markup. */
const step = (html: string, key: GettingStartedKey) => new RegExp(`<li[^>]*data-gs-step="${key}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";
const open = (html: string) => /<li class="gs-next" data-gs-step="(\w+)"/.exec(html)?.[1] ?? null;

describe("the steps", () => {
  it("fresh: all in order, the first open with its reason and one main button, progress in words", () => {
    const html = draw();
    expect([...html.matchAll(/data-gs-step="(\w+)"/g)].map((m) => m[1])).toEqual(ALL);
    expect(text(html)).toContain("Getting started 0 of 5 done");
    expect(html.match(/class="gs-next"/g)).toHaveLength(1);
    expect(open(html)).toBe("repo");
    expect(html.match(/gs-main/g)).toHaveLength(1);
    expect(step(html, "repo")).toMatch(/aria-current="step"[\s\S]*data-act="welcomeOpen" data-arg="github"/);
    // A list, named by its title; the bar repeats the words, so it is not read twice.
    expect(html).toMatch(/<section[^>]* aria-labelledby="gs-t"[\s\S]*<h3 id="gs-t"[\s\S]*<ol /);
    expect(html).toContain('<div class="gs-bar" aria-hidden="true"><span style="width:0%"></span></div>');
    expect(html).toMatch(/data-act="gettingStartedDismiss" aria-label="Close Getting started"/);
    expect(html).toMatch(/data-act="tourStart">Take the tour</);
    // Marks, never a button in a button, no em-dash.
    expect(html).not.toMatch(/<button(?:(?!<\/button>)[\s\S])*<button/);
    expect(html).not.toContain("—");
  });
  it("history waits for a repository, saying so; nothing to press until then", () => {
    const locked = step(draw(), "history");
    expect(text(locked)).toBe("Load its history After a repository is connected");
    expect(locked).not.toContain("<button");
    const ready = draw({ data: dto(["repo"]) });
    expect(open(ready)).toBe("history");
    expect(step(ready, "history")).toMatch(/gs-main" data-act="syncStart"/);
  });
  it("every line still to do is a button to its place, whatever the order", () => {
    const html = draw();
    expect(step(html, "agent")).toMatch(/<button type="button" class="gs-line" data-act="welcomeOpen" data-arg="agent"/);
    expect(step(html, "session")).toMatch(/<button[^>]*data-act="startedCopyRecord"/);
    expect(step(html, "review")).toMatch(/<button[^>]*data-act="goReview"/);
    expect(step(html, "team")).toMatch(/<button[^>]*data-act="orgGo" data-arg="members"[\s\S]*Optional/);
  });
  it("a done step is a check and its name, said as done, with nothing to press", () => {
    const li = step(draw({ data: dto(["repo"]) }), "repo");
    expect(text(li)).toBe("Connect a repository , done");
    expect(li).not.toContain("<button");
  });
  it("a sync in progress: its words, a way to see it, no second start; and the state sync-actions.ts repaints on", () => {
    const html = draw({ data: dto(["repo"]), sync: sync({ mine: run() }) });
    expect(html).toContain('data-gs-sync="running"');
    expect(step(html, "history")).toMatch(/data-gs-sync-label>Syncing 2 of 5</);
    expect(step(html, "history")).toContain('data-act="syncToggle"');
    expect(html).not.toContain('data-act="syncStart"');
    expect(syncStepState(sync({ starting: true }))).toBe("running");
  });
  it("a sync that cannot run, or did not finish, says why and what to do", () => {
    const blocked = step(draw({ data: dto(["repo"]), sync: sync({ status: status({ blocked: "no_token" }) }) }), "history");
    expect(text(blocked)).toContain("GitHub is not connected, so the repository cannot be read.");
    expect(blocked).toMatch(/data-act="orgGo" data-arg="repos">Connect GitHub</);
    expect(step(draw({ data: dto(["repo"]), sync: sync({ status: status({ blocked: "no_token", connect: "token" }) }) }), "history")).toContain('data-act="orgGo" data-arg="integrations"');
    const failed = step(draw({ data: dto(["repo"]), sync: sync({ result: run({ status: "failed" }) }) }), "history");
    expect(failed).toMatch(/data-act="syncStart">Try again<[\s\S]*data-act="syncToggle">See what happened</);
    expect(syncStepState(sync({ problem: "offline" }))).toBe("failed");
    expect(syncStepState(sync({ status: status({ last: run({ status: "partial" }) }) }))).toBe("ready");
  });
  it("an agent that is connected but has not called: what to say to it, with Copy", () => {
    const html = draw({ data: dto(["repo", "history"], { agentConnected: true }) });
    expect(open(html)).toBe("agent");
    expect(text(step(html, "agent"))).toContain("Connected, waiting for its first call.");
    expect(html).toContain(esc(FIRST_CALL_PROMPT));
    expect(html).toMatch(/data-act="startedCopyCall"[^>]*aria-label="Copy what to say to your agent"/);
    // Not its turn yet: one line, which copies the same words.
    expect(step(draw({ data: dto([], { agentConnected: true }) }), "agent")).toMatch(/data-act="startedCopyCall"[\s\S]*Waiting for its first call/);
  });
  it("recording a session: nothing is recorded unless you ask, and what to say", () => {
    const html = draw({ data: dto(["repo", "history", "agent"]) });
    expect(text(step(html, "session"))).toContain("Nothing is recorded unless you ask.");
    expect(html).toContain(RECORD_PROMPT);
    expect(html).toContain('data-act="startedCopyRecord"');
  });
  it("Review says how many wait, or when it fills", () => {
    const until = dto(["repo", "history", "agent", "session"]);
    expect(text(draw({ data: until, waiting: { review: 2, unplaced: 1 } }))).toContain("3 are waiting now.");
    expect(text(draw({ data: until }))).toContain("Nothing is waiting right now.");
    expect(step(draw({ data: until, waiting: { review: 0, unplaced: 1 } }), "review")).toContain('data-act="goUnplaced"');
    expect(text(draw({ data: dto(["agent"], {}, ["agent", "review", "session"]) }))).toContain("It fills after your first recorded session.");
  });
  it("a member has only their own three steps; a plan for one person has nobody to invite", () => {
    const m = draw({ data: dto([], {}, ["agent", "session", "review"]) });
    expect(text(m)).toContain("0 of 3 done");
    expect(open(m)).toBe("agent");
    expect(draw({ solo: true })).not.toContain('data-gs-step="team"');
  });
  it("finished: all ticked with Close; on its way out, how long ago it began so a repaint joins the exit", () => {
    const html = draw({ data: dto(["repo", "history", "agent", "session", "review"]) });
    expect(text(html)).toContain("5 of 5 done");
    expect(text(html)).toContain("You're set up.");
    expect(html).toContain('data-act="gettingStartedDismiss"');
    expect(open(html)).toBeNull();
    const out = draw({ data: dto(["repo", "history", "agent", "session", "review"]), outMs: 1650 });
    expect(out).toMatch(/class="gs is-out[^"]*" style="--i:3;--gs-t:-1650ms"/);
  });
});

// ── on Home ──────────────────────────────────────────────────────────────────
const ORG = { repos: { primary: "acme/app", all: ["acme/app"] } };
function home(d: GettingStartedDTO | null, o: Partial<AppState> = {}, ui: Partial<AppState["home"]> = {}, plan = "free"): AppState {
  const s = initialState();
  return {
    ...s, view: "app", screen: "home", orgSlug: "acme",
    me: { handle: "ines", name: "Ines", color: "rose", avatar_url: null } as AppState["me"],
    myOrgs: { status: "ok", data: { orgs: [{ slug: "acme", name: "Acme", role: "owner", plan }] } } as unknown as AppState["myOrgs"],
    badges: { proposals: 0, decisions: 0, unplaced: 0 },
    orgMe: { status: "ok", data: ORG as never }, mywork: { status: "ok", data: null }, sprints: { status: "ok", data: [] },
    handoffs: { status: "ok", data: [] }, repo: { status: "ok", data: null }, sync: sync({ status: status({ refreshed_at: "2026-12-01T00:00:00Z" }) }),
    home: { ...initialHomeUi(), data: { status: "ok", data: { days: [], team: [], repos: [{ repo: "acme/app", primary: true, lastPush: null, accessLost: false }], backlog: 0, triage: { count: 0, oldest: null } } },
      feed: { status: "ok", data: [] }, github: { status: "ok", data: null }, started: { status: d ? "ok" : "error", data: d }, ...ui },
    ...o,
  };
}
const page = (s: AppState) => homePage(homeProps(s, false, ""));
const statusLine = (s: AppState) => text(/<button type="button" class="hm-status"[\s\S]*?<\/button>/.exec(page(s))?.[0] ?? "");
const FIVE: GettingStartedKey[] = ["repo", "history", "agent", "session", "review"];

describe("on Home", () => {
  it("stands between the search bar and the three lists while something required is left", () => {
    const html = page(home(dto(["repo"])));
    const at = html.indexOf("data-getting-started");
    expect(at).toBeGreaterThan(html.indexOf('data-field="homeQ"'));
    expect(at).toBeLessThan(html.indexOf('class="hm-cols"'));
  });
  it("draws nothing when it was closed, is done, belongs to a Sample workspace, or could not be read", () => {
    for (const d of [dto([], { dismissed: true }), dto(FIVE), dto([], { sample: true }, []), null]) expect(page(home(d))).not.toContain("data-getting-started");
    expect(page(home(null, {}, { started: { status: "loading", data: null } }))).not.toContain("data-getting-started");
  });
  it("opened from Help it shows a finished list too; in a Sample workspace there is none", () => {
    expect(text(page(home(dto(FIVE), {}, { startedOpen: true })))).toContain("5 of 5 done");
    expect(text(page(home(dto(FIVE, { dismissed: true }), {}, { startedOpen: true })))).toContain("5 of 5 done");
    expect(page(home(dto([], { sample: true }, []), {}, { startedOpen: true }))).not.toContain("data-getting-started");
  });
  it("just finished, it stays on its way out", () => {
    expect(page(home(dto(FIVE), {}, { startedOut: Date.now() - 100 }))).toMatch(/class="gs is-out/);
  });
  it("a plan for one person is asked to invite nobody", () => {
    expect(page(home(dto()))).toContain('data-gs-step="team"');
    expect(page(home(dto(), {}, {}, "personal"))).not.toContain('data-gs-step="team"');
  });
  it("while it shows, the ghosts under it do not ask for the same thing again", () => {
    const none = { orgMe: { status: "ok", data: { repos: { primary: null, all: [] } } as never } } as Partial<AppState>;
    const alone = { status: "ok" as const, data: { days: [], team: [{ handle: "ines", on: null, at: null, invited: false }], repos: [], backlog: 0, triage: { count: 0, oldest: null } } };
    const lists = (s: AppState) => { const h = page(s); return h.slice(h.indexOf('class="hm-cols"')); };
    expect(lists(home(dto(), none, { data: alone }))).not.toMatch(/Connect a repository|Invite your team/);
    const closed = lists(home(dto([], { dismissed: true }), none, { data: alone }));
    expect(closed).toContain("Connect a repository");
    expect(closed).toContain("Invite your team");
  });
});

describe("the status line and headline", () => {
  it("say how far the setup is, never All clear, while it has something left", () => {
    expect(statusLine(home(dto(["repo", "agent"])))).toBe("Setup: 2 of 5 done");
    expect(text(page(home(dto(["repo"]), {}, { headIdx: 1 })))).not.toMatch(/All quiet|Nothing's on fire/);
    expect(statusLine(home(dto(FIVE)))).toBe("All clear · nothing needs you");
    expect(statusLine(home(dto(["repo"], { dismissed: true })))).toBe("All clear · nothing needs you");
  });
  it("what needs the person still comes first", () => {
    expect(statusLine(home(dto(["repo"]), { badges: { proposals: 1, decisions: 0, unplaced: 0 } }))).toBe("1 thing needs you");
  });
  it("a tracked repository with nothing captured yet is waited for, once that is known", () => {
    const quiet = { sync: sync() };
    expect(statusLine(home(dto(FIVE), quiet))).toBe("Waiting for data from acme/app");
    expect(statusLine(home(dto([], { dismissed: true }), quiet))).toBe("Waiting for data from acme/app");
    expect(statusLine(home(dto(FIVE), { sync: sync({ status: status({ last: run({ status: "partial" }) }) }) }))).toContain("All clear");
    // `GET /sync` failed: not known, so nothing is claimed about it.
    expect(statusLine(home(dto(FIVE), { sync: sync({ status: null, load: "error" }) }))).toContain("All clear");
  });
  it("wait for the list's read, landed or failed, so they do not say one thing and then another", () => {
    const s = home(dto(["repo"]));
    s.home.started = { status: "loading", data: null };
    expect(homeHeadLanded(s)).toBe(false);
    expect(page(s)).toContain("hm-h-pending");
    s.home.started = { status: "error", data: null, error: "x" };
    expect(homeHeadLanded(s)).toBe(true);
    s.sync = sync({ load: "loading", status: null });
    expect(homeHeadLanded(s)).toBe(false);
  });
});
