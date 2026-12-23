/**
 * My Work render tests — the Claude Design bento (web/src/mywork.ts) plus the
 * Roadmap narrative's two side boxes as a rail, composed by render.ts.
 *
 * Row renderers are tested directly; the full render() tree is driven with the
 * markdown module mocked (marked + DOMPurify cannot run in workerd — the same
 * escaping mock render.roadmap.test.ts uses).
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../web/src/markdown", () => ({
  renderMarkdown: (s: string) => `<div class="mock-md">${s.replace(/</g, "&lt;")}</div>`,
  renderMarkdownInline: (s: string) => `<span class="mock-mdi">${s.replace(/</g, "&lt;")}</span>`,
  enhance: () => {},
  sanitizeSvg: (s: string) => s,
}));

import { render, initialState, GUIDE_ALT } from "../web/src/render";
import { mwTicketRow, ticketsTile, mwSpans, libraryStrip, mwReviewParts, type MwReview } from "../web/src/mywork";
import type { MyWorkPr, MyWorkTodo, MyWorkTicket, DashboardData } from "@shared/dashboard";
import type { PersonSummary } from "../web/src/api";
import { zeroSyncCounts, type SyncRunView } from "@shared/sync";

function makePr(overrides: Partial<MyWorkPr> = {}): MyWorkPr {
  return {
    number: 42, title: "Fix the thing", displayTitle: null,
    url: "https://github.com/Mossgrove/mossgrove/pull/42", merged: true,
    occurredAt: new Date().toISOString(), what: null, why: null, impact: null, baseRef: null,
    ...overrides,
  };
}
function makeTodo(overrides: Partial<MyWorkTodo> = {}): MyWorkTodo {
  return {
    number: 7, title: "Investigate flaky test", displayTitle: null, priority: "P1",
    labels: ["bug", "flaky", "ci", "extra"], url: "https://github.com/Mossgrove/mossgrove/issues/7",
    updatedAt: new Date().toISOString(), summary: null, sprint: null, nextStep: null,
    ...overrides,
  };
}
const PERSONS: PersonSummary[] = [
  { handle: "melina", name: "Melina Zorn", color: "rose", avatar_url: null, role: null },
  { handle: "alice", name: "Alice Ng", color: "moss", avatar_url: null, role: null },
];
function makeTicket(overrides: Partial<MyWorkTicket> = {}): MyWorkTicket {
  return {
    id: 12, title: "SSO login loops on Safari", body: "It bounces me back to the sign-in page.",
    category: "bug", priority: "high", status: "submitted", source: "canopy", requester: "melina",
    sprint: { id: 3, label: "Sprint 13 — Tickets" },
    updatedAt: new Date(Date.now() - 3600_000).toISOString(),
    createdAt: new Date(Date.now() - 7200_000).toISOString(),
    ...overrides,
  };
}

// ── rows ─────────────────────────────────────────────────────────────────────

describe("mwTicketRow", () => {
  it("is an in-app open control with NO numeric id and no external link", () => {
    const html = mwTicketRow(makeTicket());
    expect(html).toMatch(/^<button data-act="openTicket" data-arg="12"/);
    expect(html).toContain("SSO login loops on Safari");
    expect(html).not.toContain("github.com");
    expect(html).not.toContain('target="_blank"');
    expect(html).not.toMatch(/>#\d/);
  });

  it("shows the sprint's due date, amber when it is this week", () => {
    expect(mwTicketRow(makeTicket(), { label: "Oct 2", soon: true })).toContain('color:var(--amber)">due Oct 2');
    expect(mwTicketRow(makeTicket(), { label: "Nov 9", soon: false })).toContain('color:var(--fg-40)">due Nov 9');
    expect(mwTicketRow(makeTicket(), { label: "Jun 10", soon: false, overdue: true })).toContain('color:var(--red)">overdue Jun 10');
    expect(mwTicketRow(makeTicket())).not.toContain("due ");
  });

  it("shows status, sprint (Backlog when none) and the monochrome priority", () => {
    const html = mwTicketRow(makeTicket({ status: "in_progress", priority: "low", sprint: null }));
    expect(html).toContain("In progress");
    expect(html).toContain("Backlog");
    expect(html).toContain(">Low<");
    const prio = html.slice(0, html.indexOf(">Low<"));
    expect(prio).not.toContain("var(--amber)");
    expect(prio).not.toContain("var(--red)");
  });

  it("escapes a hostile title and sprint label", () => {
    const html = mwTicketRow(makeTicket({ title: "<img src=x onerror=alert(1)>", sprint: { id: 1, label: "<b>boom</b>" } }));
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>boom</b>");
    expect(html).toContain("&lt;img");
  });
});

// ── tiles ────────────────────────────────────────────────────────────────────

describe("mwSpans — the design's grid rule", () => {
  it("leads 7/5, splits the rest evenly, and shares the strip row", () => {
    expect(mwSpans(["tickets", "review", "sessions", "repo"], ["library"])).toEqual({ tickets: 7, review: 5, sessions: 6, repo: 6, library: 12 });
    expect(mwSpans(["sessions", "repo"], ["review", "library"])).toEqual({ sessions: 7, repo: 5, review: 6, library: 6 });
    expect(mwSpans(["review", "sessions", "repo"], ["library"])).toEqual({ review: 7, sessions: 5, repo: 12, library: 12 });
  });
});

describe("libraryStrip", () => {
  const REVIEW: MwReview = { load: "ok", docs: 5, decisions: 4, prompts: 2, artifacts: 0, unplaced: 11 };
  const lib = (handoffs: Parameters<typeof libraryStrip>[0]["handoffs"], review: MwReview = REVIEW) => libraryStrip({
    review,
    docs: { load: "ok", total: 3, stale: ["Gate vocabulary"] },
    artifacts: { load: "ok", publishedThisWeek: 4, latest: { slug: "triage-map", title: "Triage map", at: new Date().toISOString() } },
    handoffs,
  }, 12);

  it("names the three cells; the third is the queued handoffs — the row opens it, the button claims and copies it", () => {
    const html = lib({ load: "ok", count: 2, newest: { id: 9, title: "Finish the <b>gate</b> port", at: new Date().toISOString() } });
    expect(html).toContain("Docs you own");
    expect(html).toContain("1 not updated in 30 days");
    expect(html).toContain("4 published this week");
    expect(html).toContain("Queued handoffs");
    expect(html).toContain('data-act="goHandoffs"');
    expect(html).toContain("2 for you");
    expect(html).toContain("Finish the &lt;b&gt;gate&lt;/b&gt; port");
    expect(html).toContain('data-act="openHandoff" data-arg="9"');
    expect(html).toContain('data-act="mwHandoffClaim" data-arg="9"');
    expect(html).toContain("Claim &amp; copy</button>");
    expect(html).not.toContain(">Open<");
    // The prompt cell and its Copy path are gone.
    expect(html).not.toContain("Saved prompts");
    expect(html).not.toContain("mwCopyPrompt");
    expect(html).not.toContain("claimHandoff");
  });

  it("the review queue is ONE line, by kind, that opens Review — never its items or their verdicts", () => {
    const html = lib({ load: "ok", count: 0, newest: null });
    expect(html.indexOf("Waiting in Review")).toBeLessThan(html.indexOf("Docs you own"));
    expect(html).toContain("11 waiting for a verdict");
    expect(html).toContain("5 doc changes · 4 decisions · 2 prompts · 11 unplaced");
    expect(html).toMatch(/data-act="goReview" class="mw-more"[^>]*>Review/);
    expect(html).not.toMatch(/data-act="review(Accept|Reject)"|mwOpenReview/);
    expect(mwReviewParts({ docs: 1, decisions: 0, prompts: 0, artifacts: 1, unplaced: 0 })).toBe("1 doc change · 1 artifact");
    const clear = lib({ load: "ok", count: 0, newest: null }, { load: "ok", docs: 0, decisions: 0, prompts: 0, artifacts: 0, unplaced: 0 });
    expect(clear).toContain("Nothing is waiting");
    expect(lib({ load: "ok", count: 0, newest: null }, { ...REVIEW, load: "pending" })).toContain('data-skel="mw-lib-review"');
    expect(lib({ load: "ok", count: 0, newest: null }, { ...REVIEW, load: "error" })).toContain("Couldn't load the review queue.");
  });

  it("the handoffs cell: empty, loading and failed each say so", () => {
    expect(lib({ load: "ok", count: 0, newest: null })).toContain("No handoffs queued.");
    expect(lib({ load: "pending", count: 0, newest: null })).toContain("Loading");
    expect(lib({ load: "error", count: 0, newest: null })).toContain("Couldn't load.");
  });
});

describe("list tiles — the design's height", () => {
  it("show three rows, then an in-place 'Show N more' that expands", () => {
    const rows = [1, 2, 3, 4, 5].map((id) => makeTicket({ id, title: `T${id}` }));
    const html = ticketsTile({ load: "ok", rows }, false, 7);
    expect(html).toContain("T3");
    expect(html).not.toContain("T4");
    expect(html).toContain('data-act="mwMore" data-arg="tickets"');
    expect(html).toContain("Show 2 more");
    const open = ticketsTile({ load: "ok", rows, expanded: true }, false, 7);
    expect(open).toContain("T5");
    expect(open).toContain("Show less");
    expect(ticketsTile({ load: "ok", rows: rows.slice(0, 3) }, false, 7)).not.toContain("mwMore");
  });
});

describe("with the brief (BR-OWNER-2/3): Tickets for you holds two rows in fixed boxes, then 'N more', its place kept", () => {
  const rows = (h: string) => (h.match(/class="mw-row mw-side-row"/g) ?? []).length;
  const pads = (h: string) => (h.match(/class="mw-side-row mw-side-pad" aria-hidden="true"/g) ?? []).length;

  it("Tickets for you: two rows, then 'N more in the queue' to the queue filtered to me — no in-place 'Show N more'", () => {
    const five = ticketsTile({ load: "ok", rows: [1, 2, 3, 4, 5].map((id) => makeTicket({ id, title: `T${id}` })), total: 7 }, false, 8, () => null, true);
    expect(rows(five)).toBe(2);
    expect(five).toContain("T2");
    expect(five).not.toContain("T3");
    expect(five).toMatch(/data-act="mwAllTickets" class="mw-more mw-side-foot"[^>]*>5 more in the queue/);
    expect(five).not.toContain("mwMore");
    expect(five).not.toContain("mw-scroll");
    const one = ticketsTile({ load: "ok", rows: [makeTicket({ id: 1, title: "T1" })] }, false, 8, () => null, true);
    expect([rows(one), pads(one)]).toEqual([1, 1]);
    expect(one).toContain('class="mw-side-foot mw-side-foot-pad" aria-hidden="true"');
    // A long title keeps its whole text as the row's tooltip; the box clamps it to two lines.
    const long = "Token rotation & audit log for every connection and its secrets, end to end";
    expect(ticketsTile({ load: "ok", rows: [makeTicket({ id: 1, title: long })] }, false, 8, () => null, true)).toContain(`class="mw-side-title" data-mtip="${long.replace("&", "&amp;")}"`);
  });
});

// ── full render() — My Work screen composition ──────────────────────────────

describe("render() — My Work screen", () => {
  function stateWithDashboard(data: DashboardData, admin = false): ReturnType<typeof initialState> {
    const s = initialState();
    return {
      ...s,
      view: "app",
      screen: "mywork",
      me: { handle: "alice", name: "Alice", avatar_url: null, color: "moss", identities: [], orgs: [{ slug: "mossgrove", name: "Mossgrove", role: admin ? "admin" : "member" }], superadmin: false, pending_invites: 0 },
      orgSlug: "mossgrove",
      persons: { status: "ok", data: PERSONS },
      mywork: { status: "ok", data },
    };
  }
  const dash = (o: Partial<DashboardData> = {}): DashboardData =>
    ({ person: "alice", previousActivity: [], todo: [], tickets: [], ticketsTotal: 0, degraded: false, ...o });

  it("holds exactly its three tiles, in order — nothing that repeats Home, Repo or Review", () => {
    const html = render(stateWithDashboard(dash({ previousActivity: [makePr()], todo: [makeTodo()], tickets: [makeTicket()] })));
    const labels = [...html.matchAll(/data-screen-label="My Work · ([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual(["Tickets for you", "Your sessions", "Your library"]);
    // No Repo tile (Repo has it, Home lists the repositories), no review list with verdict buttons (Review's).
    expect(html).not.toContain("Repo monitor");
    expect(html).not.toContain("Needs your review");
    expect(html).not.toMatch(/data-act="review(Accept|Reject)"/);
    // The GitHub issue / PR lists stay off this screen (My Work's DTO still carries them for MCP).
    expect(html).not.toContain("Issues assigned to you");
    expect(html).not.toContain("Your recent PRs");
    expect(html).not.toContain("https://github.com/Mossgrove/mossgrove/issues/7");
    expect(html).not.toContain("Recent happenings");
  });

  it("keeps Tickets when there are none (drawn empty); Tickets 7 | Your sessions 5, then the strip across the page", () => {
    const s = stateWithDashboard(dash());
    const html = render({ ...s, proposals: { status: "ok", data: [] }, draftAdrs: { status: "ok", data: [] } });
    expect(html).toContain("Nothing is waiting");
    expect(html).toContain('data-empty="mw-tickets"');
    expect(html).toContain("No tickets are assigned to you.");
    const spanOf = (k: string) => html.match(new RegExp(`--span:(\\d+)[^"]*"[^>]*data-mw="${k}"`))?.[1];
    expect([spanOf("tickets"), spanOf("sessions"), spanOf("library")]).toEqual(["7", "5", "12"]);
  });

  it("Waiting in Review counts what the sidebar badge counts, by kind, without reading the queue", () => {
    const s = stateWithDashboard(dash());
    // Only the badges read has landed: the line speaks from it (no list was read on My Work).
    const html = render({ ...s, badges: { proposals: 3, decisions: 1, unplaced: 2, prompts: 1, artifacts: 4 } });
    expect(html).toContain("9 waiting for a verdict");
    expect(html).toContain("3 doc changes · 1 decision · 1 prompt · 4 artifacts · 2 unplaced");
    expect(html).toContain("9 to review");
    // Nothing known yet: its skeleton, never a guessed 0.
    expect(render(s)).toContain('data-skel="mw-lib-review"');
  });

  it("degraded:true keeps the tickets tile, with a hint instead of empty copy", () => {
    const html = render(stateWithDashboard(dash({ person: null, degraded: true })));
    expect(html).toContain("Couldn't load your assigned tickets right now.");
    expect(html).not.toContain("The queue has what's waiting.");
  });

  it("greets the person and summarises what is waiting", () => {
    const html = render(stateWithDashboard(dash({ tickets: [makeTicket()] })));
    expect(html).toMatch(/Good (morning|afternoon|evening), /);
    expect(html).toContain("1 ticket open");
  });

  // ── Sync GitHub: the header control and its panel (web/src/sync.ts; every state in render.sync.test.ts) ──
  const liveRun = (over: Partial<SyncRunView> = {}): SyncRunView => ({
    id: 3, repo: "acme/widgets", by: "alice", started_at: new Date().toISOString(), updated_at: new Date().toISOString(), ended_at: null, status: "running",
    batch: 2, batches: 5, phase: "saving_prs", done: 66, total: 146, counts: zeroSyncCounts(), failures: [], previous_at: null, ...over,
  });

  it("an admin's My Work header has Sync GitHub — a button that opens the panel, not one that starts a sync", () => {
    const html = render(stateWithDashboard(dash(), true));
    expect(html).toContain('data-act="syncToggle"');
    expect(html).toContain('aria-haspopup="dialog" aria-expanded="false" aria-controls="sync-panel"');
    expect(html).toContain("<span>Sync GitHub</span>");
    expect(html).not.toContain("syncStart");
    expect(html).not.toContain('data-overlay="sync"');
  });

  it("a member has no Sync control until a sync has run; the empty slot stays in the header", () => {
    const html = render(stateWithDashboard(dash(), false));
    expect(html).not.toContain("syncToggle");
    expect(html).toContain('<div data-sync-slot="ctl" class="sync-slot"></div>');
  });

  it("while a run is in progress the button says where it stands, and is still a way into the panel — on every screen", () => {
    const s = stateWithDashboard(dash(), true);
    const html = render({ ...s, sync: { ...s.sync, mine: liveRun() } });
    expect(html).toContain("<span>Syncing 2 of 5</span>");
    expect(html).not.toContain("<span>Sync GitHub</span>");
    expect(html).toMatch(/data-act="syncToggle"[^>]*aria-busy="true"/);
    for (const screen of ["feed", "tickets", "docs", "repo", "settings"] as const) {
      expect(render({ ...s, screen, sync: { ...s.sync, mine: liveRun() } }), screen).toContain("<span>Syncing 2 of 5</span>");
      expect(render({ ...s, screen }), screen).not.toContain("syncToggle");
    }
  });

  it("the open panel is a root-level dialog with real progress — and no page-blocking modal", () => {
    const s = stateWithDashboard(dash(), true);
    const html = render({ ...s, sync: { ...s.sync, open: true, mine: liveRun() } });
    expect(html).toContain('data-overlay="sync"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('<progress class="sync-prog" max="146" value="66"');
    expect(html).toContain("66 of 146");
    expect(html).not.toContain("0 of 0");
    // The panel is the app's, never the sign-in page's or the org picker's.
    expect(render({ ...s, view: "orgs", sync: { ...s.sync, open: true, mine: liveRun() } })).not.toContain('data-overlay="sync"');
  });

  // A ticket's due date is its sprint's, read through the ONE due-date rule
  // (shared/sprints-core sprintDueState) — due all of that day, overdue from the next.
  it("dueOf: a sprint due today is due (amber, this week); one due yesterday is overdue", () => {
    const iso = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const withDue = (due: string) => {
      const s = stateWithDashboard(dash({ tickets: [makeTicket({ sprint: { id: 3, label: "Sprint 13" } })] }));
      return render({ ...s, sprints: { status: "ok", data: [{ id: 3, due } as never] } });
    };
    const today = withDue(iso(0));
    expect(today).toMatch(/color:var\(--amber\)">due /);
    expect(today).not.toContain(">overdue ");
    expect(today).toContain("1 due this week");
    const late = withDue(iso(-1));
    expect(late).toMatch(/color:var\(--red\)">overdue /);
    expect(late).toContain("1 overdue");
    const far = withDue(iso(8));
    expect(far).toMatch(/color:var\(--fg-40\)">due /);
    expect(far).not.toContain("due this week");
  });

});

// ── Get Started guide copy ───────────────────────────────────────────────────
// The guide is the one prose surface that describes My Work and the Roadmap, so
// it drifts silently. These pin the corrected spec's wording.

describe("render() — the Get Started guide", () => {
  const guideState = () => {
    const s = initialState();
    return {
      ...s,
      view: "app" as const,
      screen: "guide" as const,
      me: { handle: "alice", name: "Alice", avatar_url: null, color: "moss" as const, identities: [], orgs: [{ slug: "mossgrove", name: "Mossgrove", role: "member" as const }], superadmin: false, pending_invites: 0 },
    };
  };

  it("describes My Work's tiles by the names on screen", () => {
    const html = render(guideState());
    for (const t of ["Tickets for you", "Your sessions", "Waiting in Review"]) expect(html).toContain(t);
    expect(html).not.toContain("Needs your review");
    expect(html).not.toContain("three lists");
    expect(html).not.toContain("Previous activity");
  });

  it("says sprint progress counts its TICKETS closed (done or declined), plus the GitHub issues it tracks", () => {
    const html = render(guideState());
    expect(html).toMatch(/progress bar that counts that sprint's tickets closed \(done or declined\) out of its total, plus any GitHub issues it tracks/);
    // The old cache-only wording is gone.
    expect(html).not.toContain("closed/total issue counts recomputed from GitHub events");
  });

  it("shows a figure for every screen in the sidebar, and the ticket, sprint and artifact pages", () => {
    const html = render(guideState());
    for (const name of ["mywork", "tickets", "board", "ticket", "roadmap", "sprint", "repo", "repo-usage", "feed", "docs", "search", "review", "maintenance", "settings", "handoffs", "artifacts", "artifact", "prompts", "timeline", "quicksearch", "releases"]) {
      expect(html).toContain(`/guide/${name}-`);
    }
  });

  it("each figure is the column-sized WebP with the full capture in its srcset and for the lightbox, and both files exist", () => {
    const html = render(guideState());
    const imgs = [...html.matchAll(/<button data-act="guideZoom"[^>]*>\s*(<img [^>]*>)/g)].map((m) => m[1]);
    expect(imgs.length).toBeGreaterThan(15);
    expect(html).not.toMatch(/\/guide\/[^"]*\.png/);
    const files = new Set(Object.keys(import.meta.glob("../web/public/guide/*.webp")).map((p) => p.replace("../web/public", "")));
    for (const img of imgs) {
      const base = /src="(\/guide\/[a-z-]+-(?:dark|light))-1720\.webp"/.exec(img)?.[1];
      expect(base, img).toBeTruthy();
      expect(img).toContain(`srcset="${base}-1720.webp 1720w, ${base}.webp 2560w"`);
      expect(img).toContain('sizes="(max-width: 860px) 100vw, 860px"');
      expect(img).toContain(`data-full="${base}.webp"`);
      expect(img).toContain('decoding="async"');
      expect(img).toContain('loading="lazy"');
      expect(files.has(`${base}-1720.webp`), base).toBe(true);
      expect(files.has(`${base}.webp`), base).toBe(true);
    }
    // Both themes of every figure are on disk, whichever the viewer picks.
    for (const name of Object.keys(GUIDE_ALT)) for (const th of ["dark", "light"]) {
      expect(files.has(`/guide/${name}-${th}-1720.webp`), `${name}-${th}`).toBe(true);
      expect(files.has(`/guide/${name}-${th}.webp`), `${name}-${th}`).toBe(true);
    }
  });

  it("has a table of contents whose every entry jumps to a heading on the page, in page order", () => {
    const html = render(guideState());
    const targets = [...html.matchAll(/data-act="guideJump" data-arg="([^"]+)"/g)].map((m) => m[1]);
    const ids = [...html.matchAll(/id="(guide-[^"]+)"/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThan(15);
    expect(targets).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    // Buttons, never #anchors: the hash is the route.
    expect(html).not.toMatch(/href="#guide-/);
  });

  /** The guide's words, tags dropped. */
  const words = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

  it("has an entry for every sidebar screen, in the sidebar's order", () => {
    const html = render(guideState());
    const at = ["home", "my-work", "ask-trov", "projects", "tickets", "roadmap-and-sprints", "feed", "artifacts", "prompt-library", "repo", "relay", "sandboxes"]
      .map((k) => html.indexOf(`<h3 id="guide-tour-${k}"`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // Holds is a page of Relay, so it is explained there.
    const holds = html.indexOf("data-guide-holds");
    expect(holds).toBeGreaterThan(html.indexOf('<h3 id="guide-tour-relay"'));
    expect(holds).toBeLessThan(html.indexOf('<h3 id="guide-tour-sandboxes"'));
  });

  it("defines Trov's own words where they are first used", () => {
    const text = words(render(guideState()));
    for (const [word, meaning] of [
      ["skill", "A skill is a set of instructions the Trov plugin gives your agent for one job"],
      ["staged", "a staged version: written down, waiting, and not official yet"],
      ["promote", "Promote a doc change: it becomes the live version of the page."],
      ["ratify", "Ratify a decision or an artifact: a person signs it off"],
      ["publish", "Publish a prompt: that version becomes the one everybody gets."],
      ["Unplaced", "An item is Unplaced when an agent sent it without a clear place for it"],
      ["Triage", "Triage (new, and nobody has started it)"],
      ["Sift", "Sift is the part of Trov that sorts"],
    ]) expect(text, word).toContain(meaning);
  });

  it("says recording happens when a person asks, never by itself", () => {
    const text = words(render(guideState()));
    expect(text).toContain("nothing is recorded until you ask");
    expect(text).toContain("An agent's entry lands when its person asks it to record the session.");
  });

  it("the setup card: a member's setup is their coding agent; it opens the setup, the list and the tour", () => {
    const card = (role: "member" | "admin", sample = false) => {
      const s = guideState();
      const html = render({ ...s, orgSlug: "mossgrove", me: { ...s.me, orgs: [{ slug: "mossgrove", name: "Mossgrove", role, ...(sample ? { sample } : {}) }] } } as never);
      const from = html.indexOf("data-guide-setup");
      return html.slice(from, html.indexOf('id="guide-the-skills"', from));
    };
    const member = card("member"), admin = card("admin"), sample = card("member", true);
    expect(member).toContain("The guided setup connects your coding agent to Mossgrove.");
    expect(member).not.toContain("where things live");
    expect(admin).toContain("The guided setup takes Mossgrove one step at a time: a repository, your coding agent, your team.");
    for (const act of ["welcomeOpen", "gettingStartedOpen", "tourStart"]) expect(member, act).toContain(`data-act="${act}"`);
    // A Sample workspace has no Getting started list of its own.
    expect(sample).not.toContain("gettingStartedOpen");
    expect(sample).not.toContain("Getting started, on Home");
    expect(sample).toContain('data-act="tourStart"');
  });

  it("carries no user-facing 'milestone' string anywhere in the guide", () => {
    expect(render(guideState())).not.toMatch(/milestone/i);
  });
});

// ── audit fixes: counts, own reads, honest greeting, stable review tile ──────

import { handoffBadge } from "../web/src/render";
import { handoffsForMe } from "../web/src/mywork";
import { reviewHeadsFromReads, reviewItemsFromReads } from "../web/src/triage-map";
import type { StagedProposal } from "../web/src/api";
import type { FeedRow, AdrRow, DocMetaRow } from "@shared/rows";
import type { HandoffView } from "@shared/handoffs";
// main.ts boots the whole app on import, so its loaders are pinned at the source.
const mainSrc = Object.values(import.meta.glob("../web/src/main.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0];

describe("My Work — audit fixes", () => {
  const ME = { handle: "alice", name: "Alice", avatar_url: null, color: "moss" as const, identities: [], orgs: [{ slug: "mossgrove", name: "Mossgrove", role: "member" as const }], superadmin: false, pending_invites: 0 };
  const dash = (o: Partial<DashboardData> = {}): DashboardData =>
    ({ person: "alice", previousActivity: [], todo: [], tickets: [], ticketsTotal: 0, degraded: false, ...o });
  /** Every slice My Work reads, loaded ok and empty — override what a test is about. */
  function loaded(o: Partial<ReturnType<typeof initialState>> = {}): ReturnType<typeof initialState> {
    return {
      ...initialState(), view: "app", screen: "mywork", me: ME, persons: { status: "ok", data: PERSONS },
      mywork: { status: "ok", data: dash() },
      proposals: { status: "ok", data: [] }, draftAdrs: { status: "ok", data: [] },
      handoffs: { status: "ok", data: [] }, mwSessions: { status: "ok", data: [] },
      ...o,
    };
  }
  const feedRow = (id: number, author: string, summary: string): FeedRow =>
    ({ id, author, summary, brief: null, body: null, artifacts: null, created_at: new Date().toISOString() });
  const handoff = (id: number, sender: string, recipient: string, status: HandoffView["status"] = "pending"): HandoffView => ({
    id, sender, recipient, status, created_at: new Date().toISOString(), claimed_at: null, claimed_by: null, claimed_by_session: null,
    prompt: null, body: `Handoff ${id} title\nmore`, context: { repo: "", branch: "", task: "", done: [], next: [], files: [] },
  });
  const proposal = (slug: string, created_at: string): StagedProposal => ({
    slug, version: 2, title: `Doc ${slug}`, section: "architecture", space: "technical", summary: null, author: "kai",
    confidence: "high", status: "staged", change_kind: "edit", low_confidence: 0, base_version: 1, current_version: 1,
    created_at, stagedBody: "a\nb\nc", promotedBody: "a\nc", parent_slug: null, import_id: null, import_path: null, import_file_name: null, import_by: null, import_at: null,
  });
  const adr = (id: number, created_at: string): AdrRow => ({
    id, title: `ADR ${id}`, context: null, decision: "We do it.", rationale: null, status: "draft", confidence: null,
    created_at, created_by: "kai", content_hash: null,
  });
  const labels = (html: string) => [...html.matchAll(/data-screen-label="My Work · ([^"]+)"/g)].map((m) => m[1]);
  const dateLine = (html: string) => html.match(/margin-top:6px;text-wrap:balance">([^<]*)</)![1];

  // 1. ticketsTotal
  it("'N open' is the uncapped total; 'Show N more' only offers the loaded rows, then links to the queue", () => {
    const rows = [1, 2, 3, 4, 5, 6].map((id) => makeTicket({ id, title: `T${id}` }));
    const html = ticketsTile({ load: "ok", rows, total: 12 }, false, 7);
    expect(html).toContain("12 open");
    expect(html).toContain("Show 3 more");
    expect(html).not.toContain("more in the queue");
    const open = ticketsTile({ load: "ok", rows, total: 12, expanded: true }, false, 7);
    expect(open).toContain("Show less");
    expect(open).toContain('data-act="mwAllTickets"');
    expect(open).toContain("6 more in the queue");
    // Everything loaded: no queue link.
    expect(ticketsTile({ load: "ok", rows, total: 6, expanded: true }, false, 7)).not.toContain("mwAllTickets");
  });

  it("the greeting counts the uncapped total, not the capped list", () => {
    const html = render(loaded({ mywork: { status: "ok", data: dash({ tickets: [makeTicket()], ticketsTotal: 12 }) } }));
    expect(dateLine(html)).toContain("12 tickets open");
  });

  // 2. Your sessions reads its own slice
  it("Your sessions shows My Work's own read, never the Feed screen's (filtered) list", () => {
    const html = render(loaded({
      feed: { status: "ok", data: [feedRow(1, "alice", "From the FEED screen")] },
      feedAuthor: "bob",
      mwSessions: { status: "ok", data: [feedRow(2, "alice", "My own session")] },
    }));
    expect(html).toContain("My own session");
    expect(html).not.toContain("From the FEED screen");
  });

  it("Your sessions shows two sessions and one handoff, however many wait", () => {
    const html = render(loaded({
      mwSessions: { status: "ok", data: [1, 2, 3].map((id) => feedRow(id, "alice", `Session ${id}`)) },
      handoffs: { status: "ok", data: [1, 2, 3].map((id) => handoff(id, "bob", "alice")) },
    }));
    const tile = html.slice(html.indexOf('data-mw="sessions"'), html.indexOf('data-mw="library"'));
    expect((tile.match(/data-act="goFeed" class="mw-row"/g) ?? []).length).toBe(2);
    expect(tile).not.toContain("Session 3");
    expect((tile.match(/data-act="openHandoff"/g) ?? []).length).toBe(1);
    expect(tile).toContain("3 handoffs waiting for a fresh session");
  });

  it("Your sessions: loading, error and empty each say so honestly", () => {
    const tileOf = (html: string) => html.slice(html.indexOf('data-mw="sessions"'), html.indexOf('data-mw="library"'));
    expect(tileOf(render(loaded({ mwSessions: { status: "loading", data: [] } })))).toContain("Loading");
    expect(tileOf(render(loaded({ mwSessions: { status: "error", data: [], error: "x" } })))).toContain("Couldn't load your recent sessions.");
    const empty = tileOf(render(loaded()));
    // For someone who does not know skills: what to say to the agent, and the way to connect one (as the empty Feed).
    expect(empty).toContain("Nothing recorded yet. When you finish some work with your agent, tell it &quot;record this session&quot;");
    expect(empty).not.toContain("record-session");
    expect(empty).toContain('data-act="welcomeOpen" data-arg="agent" class="cnpy-empty-act">Connect an agent</button>');
  });

  // 3. the greeting's claim
  it("says 'nothing is waiting on you' only when every contributing slice loaded ok", () => {
    expect(dateLine(render(loaded()))).toContain("nothing is waiting on you");
    // Still loading: no claim under the greeting; the date stays top right.
    const loading = render(loaded({ proposals: { status: "loading", data: [] } }));
    expect(loading).not.toContain("nothing is waiting on you");
    expect(loading).not.toMatch(/margin-top:6px;text-wrap:balance">[^<]*·/);
    expect(loading).toMatch(/white-space:nowrap">\w+day, \w+ \d+</);
    expect(render(loaded({ mywork: { status: "loading", data: null } }))).not.toContain("nothing is waiting on you");
    expect(render(loaded({ handoffs: { status: "idle", data: [] } }))).not.toContain("nothing is waiting on you");
    // Failed: no claim either way.
    expect(render(loaded({ draftAdrs: { status: "error", data: [], error: "x" } }))).not.toContain("nothing is waiting on you");
    expect(render(loaded({ mywork: { status: "ok", data: dash({ degraded: true }) } }))).not.toContain("nothing is waiting on you");
  });

  // 4. Waiting in Review: a count known keeps its line while a list reloads
  it("a refetch in flight after a verdict keeps the review line's count and the page's tiles", () => {
    const now = new Date().toISOString();
    const settled = render(loaded({ proposals: { status: "ok", data: [proposal("a", now), proposal("b", now)] }, badges: { proposals: 2 } }));
    const refreshing = render(loaded({ proposals: { status: "loading", data: [proposal("a", now), proposal("b", now)] }, badges: { proposals: 2 } }));
    expect(refreshing).toContain("2 waiting for a verdict");
    expect(refreshing).not.toContain('data-skel="mw-lib-review"');
    expect(labels(refreshing)).toEqual(labels(settled));
  });

  it("the tile's review heads carry no diff, in the Review screen's own order and ids", () => {
    const ps = [proposal("a", "2026-09-01T00:00:00Z"), proposal("b", "2026-09-03T00:00:00Z")];
    const as = [adr(5, "2026-09-02T00:00:00Z")];
    const heads = reviewHeadsFromReads(ps, as);
    expect(heads.map((h) => h.id)).toEqual(reviewItemsFromReads(ps, as).map((i) => i.id));
    expect(heads.map((h) => h.id)).toEqual(["doc:b@2", "adr:5", "doc:a@2"]);
    for (const h of heads) expect(h).not.toHaveProperty("diff");
  });

  // 5. one handoff-count definition
  it("the sidebar badge and the tile count the SAME handoffs — self-sent included, anyone and claimed excluded", () => {
    const hs = [
      handoff(1, "bob", "alice"),              // for me
      handoff(2, "alice", "alice"),            // I handed off to my own next session
      handoff(3, "bob", "anyone"),             // anyone's — not waiting on me in particular
      handoff(4, "bob", "alice", "claimed"),   // already picked up
      handoff(5, "alice", "bob"),              // I sent it to someone else
    ];
    expect(handoffsForMe(hs, "Alice").map((h) => h.id)).toEqual([1, 2]);
    const s = loaded({ handoffs: { status: "ok", data: hs } });
    expect(handoffBadge(s)).toBe(2);
    const html = render(s);
    expect(html).toContain("2 handoffs waiting for a fresh session");
    expect(dateLine(html)).toContain("2 handoffs waiting");
    expect(html).not.toContain(">Waiting<");
    // None waiting: the tile says nothing about handoffs (the library strip's cell does).
    const none = render(loaded({ handoffs: { status: "ok", data: [handoff(3, "bob", "anyone")] } }));
    const tile = none.slice(none.indexOf('data-mw="sessions"'), none.indexOf('data-mw="sessions"') + 2000);
    expect(tile).not.toMatch(/handoffs? waiting/i);
    expect(none).toContain("No handoffs queued.");
  });

  // Docs you own: meta read, stubs excluded
  it("Docs you own counts docs.owner (not the last promoter), skipping never-promoted stubs", () => {
    const doc = (slug: string, v: number, owner: string | null, updatedBy = "alice"): DocMetaRow =>
      ({ slug, section: "reference", title: `Doc ${slug}`, current_version: v, updated_at: new Date().toISOString(), updated_by: updatedBy, space: "technical", owner });
    const html = render(loaded({ mwDocs: { status: "ok", data: [
      doc("live", 2, "alice"),                 // mine
      doc("stub", 0, "alice"),                 // mine, but never promoted
      doc("promoted-by-me", 3, "bob"),         // I promoted it last, bob owns it
      doc("mine-promoted-by-bob", 1, "Alice", "bob"), // mine (handles compare case-insensitively)
    ] } }));
    expect(html).toContain("2 docs");
    expect(html).not.toContain("3 docs");
  });

  // Load cost: pinned at the source — main.ts boots the whole app, so it cannot be imported here.
  it("My Work's loader never pulls the doc bodies or the Feed screen's list, and the boot never re-fetches the review queue", () => {
    const body = (name: string) => {
      const at = mainSrc.indexOf(`function ${name}(`);
      return mainSrc.slice(at, mainSrc.indexOf("\n}\n", at));
    };
    const mw = body("loadMyWorkIfNeeded");
    expect(mw).not.toMatch(/\bloadDocs\(/);
    expect(mw).not.toMatch(/\bloadFeed\(/);
    expect(mw).toContain("loadMwDocs()");
    expect(mw).toContain("loadMwSessions()");
    expect(body("loadMwDocs")).toContain("listDocMeta()");
    expect(body("loadMwSessions")).toContain("limit: 2");
    // The boot reads the sidebar's counts from GET /badges, never the lists they count…
    const boot = body("enterOrgNow"); // `enterOrg` is its batchRender wrapper
    expect(boot).toContain("loadBadges()");
    for (const list of ["loadProposals", "loadDraftAdrs", "loadNeedsTriage", "loadIdentityTasks", "loadHandoffs", "loadPrompts", "loadTicketBadge"])
      expect(boot, list).not.toMatch(new RegExp(`\\b${list}\\(`));
    // …and the Feed's review box loads them guarded, so a screen loader that already started them is not doubled.
    expect(body("loadFeedReview")).toContain('if (state.proposals.status === "idle") loadProposals();');
    expect(body("loadFeedReview")).toContain('if (state.draftAdrs.status === "idle") loadDraftAdrs();');
    expect(mainSrc).not.toMatch(/^\s*loadProposals\(\);\s*\n\s*loadDraftAdrs\(\);/m);
  });

  it("Your sessions links to the Feed (the tile lists feed entries)", () => {
    const html = render(loaded());
    const tile = html.slice(html.indexOf('data-mw="sessions"'), html.indexOf('data-mw="library"'));
    expect(tile).toContain('data-act="goFeed"');
    expect(tile).toContain("Feed");
    expect(tile).not.toContain('data-act="goHandoffs"');
  });

  it("the library's queued-handoffs cell counts the same set as the badge, newest first", () => {
    const hs = [handoff(1, "bob", "alice"), handoff(3, "bob", "anyone"), handoff(2, "alice", "alice")];
    hs[0].created_at = "2026-09-01T00:00:00Z"; hs[2].created_at = "2026-09-20T00:00:00Z";
    const s = loaded({ handoffs: { status: "ok", data: hs } });
    const html = render(s);
    const cell = html.slice(html.indexOf("Queued handoffs"));
    expect(cell).toContain(`${handoffBadge(s)} for you`);
    expect(cell).toContain('data-act="openHandoff" data-arg="2"');
    expect(render(loaded())).toContain("No handoffs queued.");
    expect(render(loaded({ handoffs: { status: "loading", data: [] } }))).not.toContain("No handoffs queued.");
  });
});
