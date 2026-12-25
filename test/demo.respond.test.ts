// The demo's answers (web/src/demo-respond.ts, demo-dates.ts, demo.ts, demo-run.ts; docs/architecture/demo.md): how a
// request is matched, the filters, the moved dates, a refused write, and that nothing ever calls fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoResponder, demoKey } from "../web/src/demo-respond";
import { shiftDates, shiftFor } from "../web/src/demo-dates";
import { demoAct, demoQuiet } from "../web/src/demo";
import { demoBar, linkVerdict, loadPart } from "../web/src/demo-run";
import * as api from "../web/src/api";
import { gettingStartedProgress, gettingStartedShows, type GettingStartedDTO } from "@shared/getting-started-core";

const NOW = new Date("2027-03-10T09:30:00.000Z");
const make = () => createDemoResponder(loadPart, NOW);
const read = async <T>(r: ReturnType<typeof make>, path: string): Promise<T> => (await r.respond(`/api/o/demo${path}`)).json() as Promise<T>;

describe("how a request is matched", () => {
  it("on the path and its sorted query, without the viewer's own parameters", () => {
    expect(demoKey("/api/o/demo/home?tz=-300").key).toBe("/home");
    expect(demoKey("/api/o/demo/feed/stats?tz=60&days=7").key).toBe("/feed/stats?days=7");
    expect(demoKey("/api/o/demo/adrs?status=draft&order=risk").key).toBe("/adrs?order=risk&status=draft");
    expect(demoKey("/auth/me").key).toBe("/auth/me");
  });

  it("answers every read of the first screen from one part", async () => {
    const asked: string[] = [];
    const r = createDemoResponder((p) => { asked.push(p); return loadPart(p); }, NOW);
    await r.ready;
    for (const p of ["/me", "/sync", "/home?tz=120", "/getting-started", "/feed?limit=5", "/github", "/me/dashboard", "/proposals", "/adrs?status=draft", "/proposals/requests", "/needs-triage", "/sprints", "/handoffs?box=mine", "/repo/dashboard", "/badges", "/ask/state", "/persons", "/tags", "/spaces"]) {
      expect((await r.respond(`/api/o/demo${p}`)).status, p).toBe(200);
    }
    expect((await r.respond("/auth/me")).status).toBe(200);
    expect(asked).toEqual(["core"]);
    expect(r.misses).toEqual([]);
  });

  it("the viewer is not new here: Home does not show them Getting started, and every step of it is done", async () => {
    const d = await read<GettingStartedDTO>(make(), "/getting-started");
    expect(d.dismissed).toBe(true);
    expect(gettingStartedShows(d)).toBe(false);
    expect(gettingStartedProgress(d).complete).toBe(true);
  });

  it("loads a part once, and a path nothing was recorded for is an ordinary 404, noted", async () => {
    const asked: string[] = [];
    const r = createDemoResponder((p) => { asked.push(p); return loadPart(p); }, NOW);
    await Promise.all([read(r, "/tickets/14"), read(r, "/tickets/87")]);
    expect(asked.filter((p) => p === "ticket")).toHaveLength(1);
    for (const p of ["/tickets/99999", "/doc/nope", "/platform/orgs", "/@index", "/__proto__", "/constructor"]) {
      const res = await r.respond(`/api/o/demo${p}`);
      expect(res.status, p).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
    expect(r.misses).toContain("/tickets/99999");
    // An unknown query falls back to the plain read.
    expect((await r.respond("/api/o/demo/sprints?new_filter=1")).status).toBe(200);
  });

  it("puts a Repo scope back together from the whole repository's answer", async () => {
    const r = make();
    const all = await read<Record<string, unknown>>(r, "/repo/dashboard");
    const one = await read<Record<string, unknown>>(r, "/repo/dashboard?app=frontend");
    expect(Object.keys(one).sort()).toEqual(Object.keys(all).sort());
    expect(one).not.toHaveProperty("$like");
    expect(one.facts).not.toEqual(all.facts);
  });

  it("an answer is a copy: what a screen does to it is not kept", async () => {
    const r = make();
    const a = await read<{ persons: unknown[] }>(r, "/persons");
    a.persons.length = 0;
    expect((await read<{ persons: unknown[] }>(r, "/persons")).persons.length).toBeGreaterThan(3);
  });
});

describe("the filters that run here", () => {
  type F = { id: number; author: string; tags: string[]; importance?: string; created_at: string; ai?: { subject?: string } };
  it("the Feed: author, about, tag, importance, order and limit", async () => {
    const r = make();
    const feed = async (qs: string) => (await read<{ feed: F[] }>(r, `/feed${qs}`)).feed;
    const all = await feed("?limit=500");
    expect((await feed("")).length).toBe(Math.min(50, all.length));
    expect(await feed("?limit=4")).toEqual(all.slice(0, 4));
    const joel = await feed("?author=joel");
    expect(joel.length).toBeGreaterThan(0);
    expect(joel.every((f) => f.author === "joel")).toBe(true);
    const about = await feed("?about=1&author=anya");
    expect(about.some((f) => f.author === "trov" && f.ai?.subject === "anya")).toBe(true);
    const tag = all.find((f) => f.tags.length)!.tags[0];
    expect((await feed(`?tags=${tag}`)).every((f) => f.tags.includes(tag))).toBe(true);
    expect((await feed("?importance=notable")).every((f) => ["notable", "breaking"].includes(f.importance ?? ""))).toBe(true);
    const ranked = (await feed("?order=importance&limit=500")).map((f) => (f.importance === "breaking" ? 0 : f.importance === "notable" ? 1 : 2));
    expect(ranked).toEqual([...ranked].sort((a, b) => a - b));
    expect(await feed("?author=nobody")).toEqual([]);
  });

  it("the queue: segment, assignee and category", async () => {
    const r = make();
    type T = { id: number; status: string; assignees: string[]; category: string };
    const q = async (qs: string) => (await read<{ tickets: T[] }>(r, `/tickets${qs}`)).tickets;
    const all = await q("?seg=all&assignee=anyone"), open = await q("?seg=open"), closed = await q("?seg=closed");
    expect(open.length + closed.length).toBe(all.length);
    expect(closed.every((t) => t.status === "done" || t.status === "declined")).toBe(true);
    expect((await q("?seg=all&assignee=me")).every((t) => t.assignees.includes("anya"))).toBe(true);
    expect((await q("?seg=all&assignee=unassigned")).every((t) => t.assignees.length === 0)).toBe(true);
    expect((await q("?seg=all&category=bug")).every((t) => t.category === "bug")).toBe(true);
  });

  it("search: the dropdown, the screen, Ask's threads and a project's Add", async () => {
    const r = make();
    type Quick = { result: { q: string; groups: { type: string; hits: { id: string; title: string }[] }[] } };
    const quick = await read<Quick>(r, "/search/quick?q=expor&limit=3");
    expect(quick.result.groups.map((g) => g.type)).toEqual(expect.arrayContaining(["ticket", "doc"]));
    for (const g of quick.result.groups) expect(g.hits.length).toBeLessThanOrEqual(3);
    expect((await read<Quick>(r, "/search/quick?q=87")).result.groups[0].hits[0]).toMatchObject({ id: "87" });
    for (const none of ["e", "", "zzzz qqqq", "%22%27(*"]) expect((await read<Quick>(r, `/search/quick?q=${none}`)).result.groups, none).toEqual([]);
    const full = await read<{ result: { primary: { body: string }[]; meta: { total: number } } }>(r, "/search?q=token");
    expect(full.result.primary.length).toBeGreaterThan(0);
    expect(full.result.meta.total).toBeGreaterThan(0);
    expect((await read<{ hits: unknown[] }>(r, "/ask/threads?q=hosting")).hits.length).toBeGreaterThan(0);
    const add = await read<Quick>(r, "/projects/hosting-providers/candidates?q=&type=ticket");
    expect(add.result.groups.map((g) => g.type)).toEqual(["ticket"]);
  });

  it("Ask's chips: a known item, and hidden for one that is not here", async () => {
    const res = await make().respond("/api/o/demo/ask/peek", { method: "POST", body: JSON.stringify({ refs: ["ticket:87", "ticket:99999"] }) });
    const { items } = (await res.json()) as { items: Record<string, unknown>[] };
    expect(items[0]).toMatchObject({ ref: "ticket:87", type: "ticket" });
    expect(items[1]).toEqual({ ref: "ticket:99999", hidden: true });
  });
});

describe("the dates", () => {
  const s = shiftFor("2026-12-22T23:00:00.000Z", new Date("2027-01-02T10:00:00.000Z"));
  it("moves an instant by the time passed and a date by whole days", () => {
    expect(shiftDates('"2026-12-22T22:56:00.000Z"', s)).toBe('"2027-01-02T09:56:00.000Z"'); // four minutes ago, still
    expect(shiftDates('"2026-12-22T22:56:00Z"', s)).toBe('"2027-01-02T09:56:00Z"');
    expect(shiftDates('"2026-12-25"', s)).toBe('"2027-01-05"');
    expect(shiftDates("Due Dec 25, 2026", s)).toBe("Due Jan 5, 2027");
    expect(shiftDates("Nov 19 – Dec 18", s)).toBe("Nov 30 – Dec 29");
    expect(shiftDates("Dec 4 – 25", s)).toBe("Dec 15 – Jan 5");
    expect(shiftDates("a line\\nDec 7 and on", s)).toBe("a line\\nDec 18 and on"); // recorded text: the break is two characters
  });
  it("counts days from the day the recording called today", () => {
    // Recorded at 00:30 UTC, when it was still the evening of the 22nd where the days were counted.
    expect(shiftDates('"2026-12-22"', shiftFor("2026-12-23T00:30:00.000Z", new Date("2027-01-02T10:00:00.000Z"), "2026-12-22"))).toBe('"2027-01-02"');
  });
  it("Home's last day is the visitor's today, and Ask's newest threads are from today", async () => {
    const now = new Date("2027-03-10T15:30:00.000Z");
    const r = createDemoResponder(loadPart, now);
    const home = JSON.stringify(await read(r, "/home?tz=0"));
    expect(home).toContain("2027-03-10");
    expect(home).not.toContain("2027-03-11");
    const { threads } = await read<{ threads: { group: string; updatedAt: string }[] }>(r, "/ask/threads");
    for (const t of threads.filter((x) => x.group !== "pinned")) expect(t.group === "today", t.updatedAt).toBe(new Date(t.updatedAt).toDateString() === now.toDateString());
    expect(threads.some((t) => t.group === "today")).toBe(true);
  });
  it("leaves everything else alone", () => {
    for (const t of ["where-hosting-stands-dec-22", "#2026", "v2026-12", "8c41d2e", "Decide 4 things", "March 15 files", "1.2026-12-22-3"]) expect(shiftDates(t, s), t).toBe(t);
  });
  it("whenever it is opened, the newest thing is from just now and nothing recorded is still to come", async () => {
    for (const now of [new Date("2026-12-24T06:00:00Z"), NOW, new Date("2029-08-01T23:59:00Z")]) {
      const r = createDemoResponder(loadPart, now);
      const { feed } = await read<{ feed: { created_at: string }[] }>(r, "/feed?limit=1");
      const age = now.getTime() - Date.parse(feed[0].created_at);
      expect(age).toBeGreaterThanOrEqual(0);
      expect(age).toBeLessThan(3 * 3_600_000);
    }
  });
});

describe("api.ts in the demo", () => {
  const net = vi.fn(() => Promise.reject(new Error("the demo reached the network")));
  const told = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", net);
    const r = make();
    api.setApiOrg("demo");
    api.setDemoSource({ respond: (u, i) => r.respond(u, i), href: (p) => r.file(p) ?? "data:,", answers: (p, m) => m === "POST" && p === "/ask/peek" });
    api.setWriteBlock(told, "This is a demo, so nothing is saved.");
  });
  afterEach(() => { api.setDemoSource(null); api.setWriteBlock(null); api.setApiOrg(null); net.mockClear(); told.mockClear(); vi.unstubAllGlobals(); });

  it("reads come from the recording, a missing one is a 404 that asks nobody whose organization it is, and fetch is never called", async () => {
    const lost = vi.fn();
    api.setOrgLostHandler(lost);
    expect((await api.getMe()).handle).toBe("anya");
    expect((await api.listTickets({ seg: "open" })).length).toBeGreaterThan(0);
    await expect(api.getDoc("nope")).rejects.toBeInstanceOf(api.NotFound);
    await expect(api.getTicket(99999)).rejects.toMatchObject({ status: 404 });
    expect((await api.apiFetch("/ask/peek", { method: "POST", body: JSON.stringify({ refs: [] }) })).status).toBe(200);
    expect(lost).not.toHaveBeenCalled();
    expect(net).not.toHaveBeenCalled();
    api.setOrgLostHandler(null);
  });

  it("a write is refused in the demo's words and told once, even with no block set", async () => {
    await expect(api.createTicket({ title: "x" } as never)).rejects.toMatchObject({ name: "PreviewBlocked", words: "This is a demo, so nothing is saved." });
    expect(told).toHaveBeenCalledTimes(1);
    api.setWriteBlock(null);
    await expect(api.addTicketComment(1, "x")).rejects.toBeInstanceOf(api.PreviewBlocked);
    await expect(api.logout()).rejects.toBeInstanceOf(api.PreviewBlocked);
    expect(net).not.toHaveBeenCalled();
  });

  it("a picture is a static file, and one with no bytes here loads nothing", async () => {
    await api.getMe();
    expect(api.tenantHref("/raw/a/enrollment-digest-pipeline@v1")).toMatch(/^\/demo\/files\/[0-9a-f]{12}\.svg$/);
    expect(api.tenantHref("/img/0123")).toBe("data:,");
  });
});

describe("the bar, the links and the acts that leave", () => {
  const go = (href: string, screen = "tickets") => linkVerdict(href, { origin: "https://trov.dev", screen });
  it("a link to something made up goes nowhere; the app's own and the site's do", () => {
    for (const href of ["https://github.com/Mossgrove/mossgrove/pull/185", "https://app.mossgrove.example.com", "https://www.figma.com/file/x", "javascript:alert(1)"]) expect(go(href), href).toBe("example");
    for (const href of ["/api/o/demo/ask/threads/1/export", "/auth/login", "/auth/google/login?link=1", "/platform/", "/billing/checkout?plan=team", "data:,"]) expect(go(href), href).toBe("blocked");
    for (const href of ["#tickets/12", "/docs/setup", "/pricing", "/", "https://github.com/AndresL230/trov", "https://github.com/AndresL230/trov/issues"]) expect(go(href), href).toBe("go");
    expect(go("https://github.com/AndresL230/trov-other")).toBe("example");
    expect(go("https://docs.claude.com/x", "guide")).toBe("go"); // the Guide's words are Trov's own
  });
  it("says what it is, with the two ways out", () => {
    const bar = demoBar("trov.dev");
    expect(bar).toContain("Nothing you do here is saved.");
    expect(bar).toContain(`<a href="#review" class="demo-bar-b is-try">Approve an agent&#39;s change</a>`);
    expect(bar).toContain('<a href="/" class="demo-bar-b is-back">Back to trov.dev</a>');
    expect(bar).toContain('<a href="/?start=free" class="demo-bar-b is-main">Sign up</a>');
    expect(demoBar("<b>")).not.toContain("<b>");
  });
  it("Sign out leaves for the site, a sign-in is refused, and a draft kept by itself is refused without a word", () => {
    expect([demoAct("signOut"), demoAct("demoSignUp"), demoAct("linkProvider"), demoAct("goTickets")]).toEqual(["leave", "signup", "blocked", null]);
    expect(demoQuiet("/ask/threads/3", { method: "PATCH", body: JSON.stringify({ draft: "x" }) })).toBe(true);
    expect(demoQuiet("/ask/threads/3", { method: "PATCH", body: JSON.stringify({ title: "x" }) })).toBe(false);
    expect(demoQuiet("/tickets", { method: "POST", body: "{}" })).toBe(false);
    // Getting started, opened from Help and closed: it holds for the visit, so nothing is said.
    expect(demoQuiet("/getting-started/dismiss", { method: "POST", body: "{}" })).toBe(true);
  });
});
