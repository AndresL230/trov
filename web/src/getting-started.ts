// Getting started, on Home between the search bar and the three lists (docs/architecture/organizations.md › Getting
// started on Home): what makes Trov useful to THIS person here, which of it they have done, and the next thing to do.
//
// Pure: `startedProps` composes the steps from `GET /getting-started` (shared/getting-started-core.ts) and what the app
// already knows (the sync, Review's count, the plan), `startedView` draws them. Its acts are main.ts's
// (`gettingStartedDismiss`, `startedCopyCall`, `startedCopyRecord`) and the ones each step's own screen already has.
//
// ONE step is open at a time, the next one to do: why it matters and its action. Done steps are a check and a name;
// the rest are one line that leads to its place. A step that cannot be done yet says what it waits for.

import {
  FIRST_CALL_PROMPT, RECORD_PROMPT, gettingStartedProgress,
  type GettingStartedDTO, type GettingStartedKey,
} from "@shared/getting-started-core";
import { syncBlockText, syncCompactLabel } from "@shared/sync";
import { copyBox } from "./mcp-connect";
import { glyph } from "./marks";
import { syncLive, syncStepState, type SyncUi } from "./sync";
import { COPY_GLYPH, attr, esc } from "./ui";

/** How long a list that was just finished stays, all ticked, and how long it takes to go (trov.css `gs-out`). */
export const STARTED_REST_MS = 1600;
export const STARTED_OUT_MS = 280;

interface Act { act: string; arg?: string }
export interface StartedStep {
  key: GettingStartedKey;
  title: string;
  /** `next` is the one open; `later` a line; `locked` a line that cannot be done yet. */
  state: "done" | "next" | "later" | "locked";
  /** It is under way, somewhere else than here: a sync running, an agent that has not called yet. */
  busy: "sync" | "agent" | null;
  /** The open step's sentence. */
  why: string;
  /** What to say to the agent, with its Copy button (an act of its own). */
  prompt: { text: string; act: string; label: string } | null;
  /** The open step's buttons: the first is the one to press. */
  actions: (Act & { label: string })[];
  /** A line's own act, and the few words at its end. */
  go: Act | null;
  trail: string;
}
export interface StartedProps {
  steps: StartedStep[];
  done: number;
  total: number;
  complete: boolean;
  /** The history step's sync, as `data-gs-sync`: sync-actions.ts repaints Home when it changes. */
  sync: string;
  /** The list was just finished and is on its way out: how long ago (ms), else null. */
  outMs: number | null;
}

export interface StartedInput {
  data: GettingStartedDTO;
  sync: SyncUi;
  /** What waits for a verdict (render.ts `triageCounts`). */
  waiting: { review: number; unplaced: number };
  /** The plan is for one person: there is nobody to invite. */
  solo: boolean;
  outMs: number | null;
}

const TITLE: Record<GettingStartedKey, string> = {
  repo: "Connect a repository",
  history: "Load its history",
  agent: "Connect your coding agent",
  session: "Record a session",
  review: "Approve something in Review",
  team: "Invite your team",
};
const CALL = { text: FIRST_CALL_PROMPT, act: "startedCopyCall", label: "Copy what to say to your agent" };
const RECORD = { text: RECORD_PROMPT, act: "startedCopyRecord", label: "Copy what to say to your agent" };

type Body = Pick<StartedStep, "why" | "trail"> & Partial<Pick<StartedStep, "prompt" | "actions" | "go" | "busy">> & { locked?: boolean };

/** One step still to do: its words and where it leads, from what the app knows now. */
function todo(key: GettingStartedKey, i: StartedInput): Body {
  const done = (k: GettingStartedKey): boolean => i.data.steps.some((s) => s.key === k && s.done);
  switch (key) {
    case "repo": return {
      why: "Trov reads its pull requests, issues, checks and deploys, so you and your agent see the same picture.",
      actions: [{ label: "Choose a repository", act: "welcomeOpen", arg: "github" }], go: { act: "welcomeOpen", arg: "github" }, trail: "",
    };
    case "history": {
      const st = syncStepState(i.sync);
      if (st === "running") {
        const run = syncLive(i.sync);
        return {
          busy: "sync", why: "Bringing in pull requests, issues and checks. Keep this tab open until it finishes; you can go on with the rest.",
          actions: [{ label: "See progress", act: "syncToggle" }], go: { act: "syncToggle" }, trail: run ? syncCompactLabel(run) : "Syncing",
        };
      }
      if (!done("repo")) return { why: "", trail: "After a repository is connected", locked: true };
      if (st === "blocked") {
        const s = i.sync.status!;
        const b = syncBlockText("no_token", null, s.connect, s.wrong_account && s.repo ? { account: s.wrong_account, repo: s.repo } : null);
        const to: Act = { act: "orgGo", arg: b.tab ?? "repos" };
        return { why: b.what, actions: [{ label: "Connect GitHub", ...to }], go: to, trail: "GitHub is not connected" };
      }
      if (st === "failed") return {
        why: "The last sync did not finish. Whatever it saved is kept.",
        actions: [{ label: "Try again", act: "syncStart" }, { label: "See what happened", act: "syncToggle" }], go: { act: "syncToggle" }, trail: "Did not finish",
      };
      return {
        why: "Brings in the pull requests, issues and checks you already have. It takes from a few seconds to a few minutes.",
        actions: [{ label: "Load history", act: "syncStart" }], go: { act: "syncStart" }, trail: "",
      };
    }
    case "agent": {
      const setup: Act = { act: "welcomeOpen", arg: "agent" };
      if (i.data.agentConnected) return {
        busy: "agent", why: "Connected, waiting for its first call. Say this to it:", prompt: CALL,
        actions: [], go: { act: CALL.act }, trail: "Waiting for its first call",
      };
      return {
        why: "This is what makes Trov useful: your agent reads what the team knows before it starts.",
        actions: [{ label: "Connect an agent", ...setup }], go: setup, trail: "",
      };
    }
    case "session": return {
      why: "Nothing is recorded unless you ask. At the end of a session, say this to your agent:", prompt: RECORD,
      go: { act: RECORD.act }, trail: "Copy what to say",
    };
    case "review": {
      const n = i.waiting.review + i.waiting.unplaced;
      const to: Act = { act: n > 0 && i.waiting.review === 0 ? "goUnplaced" : "goReview" };
      const now = n > 0 ? `${n} ${n === 1 ? "is" : "are"} waiting now.`
        : done("session") ? "Nothing is waiting right now." : "It fills after your first recorded session.";
      return {
        why: `What agents propose waits there until a person decides. ${now}`,
        actions: [{ label: "Open Review", ...to }], go: to, trail: n > 0 ? `${n} waiting` : "",
      };
    }
    case "team": return {
      why: "They read the same docs, tickets and roadmap, and so do their agents.",
      actions: [{ label: "Invite someone", act: "orgGo", arg: "members" }], go: { act: "orgGo", arg: "members" }, trail: "Optional",
    };
  }
}

export function startedProps(i: StartedInput): StartedProps {
  const p = gettingStartedProgress(i.data);
  const steps = i.data.steps.filter((s) => !(s.key === "team" && !s.done && i.solo)).map((s): StartedStep => {
    const base = { key: s.key, title: TITLE[s.key], busy: null, why: "", prompt: null, actions: [], go: null, trail: "" };
    if (s.done) return { ...base, state: "done" };
    const { locked, ...b } = todo(s.key, i);
    return { ...base, ...b, state: s.key === p.next && !locked ? "next" : locked ? "locked" : "later" };
  });
  return { steps, done: p.done, total: p.total, complete: p.complete, sync: syncStepState(i.sync), outMs: i.outMs };
}

// ── markup ───────────────────────────────────────────────────────────────────

const X = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>`;
const CHEV = `<svg class="hm-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"></path></svg>`;
/** A line that copies says so with the copy glyph, not with the chevron of one that leads somewhere. */
const COPY = `<span class="hm-chev">${COPY_GLYPH}</span>`;
const SPIN = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" class="sync-spin" style="flex:none"><path d="M21 12a9 9 0 1 1-9-9"></path></svg>`;

const wire = (a: Act): string => ` data-act="${attr(a.act)}"${a.arg !== undefined ? ` data-arg="${attr(a.arg)}"` : ""}`;
const sr = (t: string): string => `<span class="cnpy-sr">${t}</span>`;
const mark = (s: StartedStep): string => s.state === "done" ? glyph("done", "var(--accent)")
  : s.busy === "sync" ? SPIN
  : s.busy === "agent" ? glyph("half", "var(--accent)")
  : glyph("todo", s.state === "next" ? "var(--accent)" : "var(--fg-40)");
/** A running sync's words are repainted in place, tick by tick (sync-actions.ts), not with the page. */
const trail = (s: StartedStep): string => s.trail ? `<span class="hm-row-trail"${s.busy === "sync" ? " data-gs-sync-label" : ""}>${esc(s.trail)}</span>` : "";

function stepView(s: StartedStep): string {
  if (s.state === "done") return `<li class="gs-line is-done" data-gs-step="${s.key}">${mark(s)}<span class="gs-t">${esc(s.title)}</span>${sr(", done")}</li>`;
  if (s.state === "locked") return `<li class="gs-line" data-gs-step="${s.key}">${mark(s)}<span class="gs-t">${esc(s.title)}</span>${trail(s)}</li>`;
  if (s.state === "later") return `<li data-gs-step="${s.key}"><button type="button" class="gs-line"${wire(s.go!)}>${mark(s)}<span class="gs-t">${esc(s.title)}</span>${trail(s)}${s.prompt ? COPY : CHEV}</button></li>`;
  const acts = s.actions.map((a, n) => `<button type="button" class="hm-btn${n === 0 && !s.busy ? " gs-main" : ""}"${wire(a)}>${esc(a.label)}</button>`).join("");
  return `<li class="gs-next" data-gs-step="${s.key}" aria-current="step">
    <span class="gs-mark">${mark(s)}</span>
    <div class="gs-body">
      <div class="gs-title">${esc(s.title)}${s.busy === "sync" ? ` ${trail(s)}` : ""}</div>
      <p class="gs-why">${esc(s.why)}</p>
      ${s.prompt ? `<div class="gs-prompt">${copyBox(s.prompt.text, s.prompt.act, s.prompt.label)}</div>` : ""}
    </div>
    ${acts ? `<div class="gs-acts">${acts}</div>` : ""}
  </li>`;
}

/** The list; "" for null (nothing read yet, closed, done, or a Sample workspace). */
export function startedView(p: StartedProps | null): string {
  if (!p) return "";
  const words = `${p.done} of ${p.total} done`;
  const out = p.outMs !== null;
  return `<section class="gs ${out ? "is-out" : "cnpy-rise"}" style="--i:3${out ? `;--gs-t:${-Math.round(p.outMs!)}ms` : ""}" aria-labelledby="gs-t" data-getting-started data-gs-sync="${attr(p.sync)}">
    <div class="gs-in">
      <div class="gs-h"><h3 id="gs-t" tabindex="-1">Getting started</h3><span class="gs-n">${words}</span>
        <button type="button" class="hm-clear" data-act="gettingStartedDismiss" aria-label="Close Getting started" data-mtip="Close. It stays under Help.">${X}</button></div>
      <div class="gs-bar" aria-hidden="true"><span style="width:${p.total ? Math.round((p.done / p.total) * 100) : 0}%"></span></div>
      ${p.complete && !out ? `<p class="gs-why gs-set">You're set up. Ask your agent what is on your plate, and record the session when you are done.</p>` : ""}
      <ol class="gs-list">${p.steps.map(stepView).join("")}</ol>
      <div class="gs-foot"><button type="button" class="hm-sec-t" data-act="tourStart">Take the tour</button></div>
    </div>
  </section>`;
}
