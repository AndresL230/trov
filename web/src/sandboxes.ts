// Monitor › Sandboxes (`#sandboxes`) — the views. Pure: props in, markup out (the controller is
// web/src/sandboxes-actions.ts, the client web/src/sandboxes-api.ts, the routes src/sandboxes/routes.ts).
//
// Two kinds of fact sit side by side here, and the screen keeps them apart (docs/architecture/sandboxes.md):
//   • Trov's own record — who created each sandbox, from which profile, its boot, and every tool call its agent made
//     (`sandbox_events`, told as stories by shared/sandboxes-core.ts `sandboxStories`). It is in D1, so it is on the
//     page the moment it loads, and it stays after a sandbox is gone (Deleted).
//   • What the sandbox is doing right now — state, size, disk, processes, ports. Only the runner knows, and nothing on
//     a render path may call it (CLAUDE.md invariant 7), so it is "—" until someone presses Refresh, and a runner that
//     cannot answer says so instead of a guess.
import type { PersonSummary } from "@shared/people";
import {
  type SandboxAccessView, type SandboxBootState, type SandboxEventView, type SandboxLive, type SandboxRefreshAnswer,
  type SandboxRowView, type SandboxSettingsPage, type SandboxStory, type SandboxesPage, type SandboxSize,
} from "@shared/sandboxes-core";
import { formatRunTime, type SandboxComputeView } from "@shared/sandbox-costs-core";
import { esc, attr, relTime } from "./ui";
import { personChip } from "./people";
import { glyph, kindMark, markShape } from "./marks";
import { confirmModal } from "./confirm";
import { emptyLayout, skeleton, skLine, skList, skBox } from "./skeleton";
import { goLink, leadFlag, orgHead, quietBtn, dangerLink } from "./org-ui";

// ── state ────────────────────────────────────────────────────────────────────

export interface SbxSlice<T> { status: "idle" | "loading" | "ok" | "error"; data: T | null; error?: string }

/** The profile editor's draft (Org settings › Sandboxes › a profile). Every field is the text in its input. */
export interface ProfileDraft {
  /** A new profile: its key is still editable. */
  isNew: boolean;
  key: string;
  name: string;
  description: string;
  /** "" = no repository. */
  repo: string;
  branch: string;
  size: SandboxSize;
  image: string;
  setup: string[];
  start_cmd: string;
  port: string;
  env: { k: string; v: string }[];
  auto_stop: string;
  delete_days: string;
  saving: boolean;
  error: string | null;
}

export interface SandboxesUi {
  /** The org these reads are for: another org starts from nothing. */
  slug: string | null;
  page: SbxSlice<SandboxesPage>;
  /** The last Refresh's answer (null: not refreshed on this visit). */
  live: SandboxRefreshAnswer | null;
  refreshing: boolean;
  /** The open row (a sandbox id). */
  open: string | null;
  historyOpen: boolean;
  /** A write in flight per sandbox id: "start" | "stop" | "delete" | "preview". */
  busy: Record<string, string>;
  /** The delete confirmation. */
  del: { id: string; name: string; busy: boolean; error: string | null } | null;
  /** Org settings › Sandboxes. */
  settings: SbxSlice<SandboxSettingsPage>;
  rulesBusy: boolean;
  edit: ProfileDraft | null;
  delProfile: { key: string; name: string; busy: boolean; error: string | null } | null;
}

export const initialSandboxesUi = (): SandboxesUi => ({
  slug: null, page: { status: "idle", data: null }, live: null, refreshing: false, open: null, historyOpen: false, busy: {}, del: null,
  settings: { status: "idle", data: null }, rulesBusy: false, edit: null, delProfile: null,
});

// ── words ────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "2:04 pm". */
export function clockOf(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toLowerCase();
}
/** "Today, 2:04 pm" · "Mon, 10:12 am" (this week) · "Nov 22". */
export function whenOf(iso: string, now: number): string {
  const d = new Date(iso);
  const t = d.getTime();
  if (Number.isNaN(t)) return "";
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return `Today, ${clockOf(iso)}`;
  if (now - t < 6 * 86_400_000 && t <= now) return `${d.toLocaleDateString(undefined, { weekday: "short" })}, ${clockOf(iso)}`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}
/** "44s" · "1m 12s" · "2h 3m". */
export function durOf(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 ? ` ${s % 60}s` : ""}`;
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
}
const gib = (n: number | null): string => (n === null ? "—" : `${Number.isInteger(n) ? n : n.toFixed(1)} GB`);

export const SIZE_WORDS: Record<SandboxSize, { label: string; line: string }> = {
  small: { label: "Small", line: "1 CPU · 1 GB memory · 3 GB disk. Enough for an API and its tests." },
  medium: { label: "Medium", line: "2 CPU · 4 GB memory · 10 GB disk. For builds and a local database." },
  large: { label: "Large", line: "4 CPU · 8 GB memory · 20 GB disk. For browsers and end-to-end suites." },
};

/** The plan line both screens lead with. */
export function accessLine(a: SandboxAccessView, used: number): string {
  if (a.status === "off") return "Sandboxes are turned off for this organization";
  if (a.status === "not_included") return "Sandboxes aren't included on this plan";
  if (a.cap === null) return `<strong>${used}</strong> ${used === 1 ? "sandbox" : "sandboxes"} in use · no limit on this plan`;
  return `<strong>${used}</strong> of <strong>${a.cap}</strong> sandboxes in use`;
}

/** What a live state means (the mark's tooltip). The normal state, started, has no mark. */
const STATE_MARK: Record<string, { word: string; kind: "off" | "waiting" | "bad"; tip: string }> = {
  stopped: { word: "Stopped", kind: "off", tip: "Its processes ended. The disk is kept and uses no compute; it is deleted automatically after the days its profile sets (a week by default)." },
  starting: { word: "Starting", kind: "waiting", tip: "Bringing the disk back. Processes don't restart on their own." },
  stopping: { word: "Stopping", kind: "waiting", tip: "Ending its processes. The disk is kept." },
  creating: { word: "Creating", kind: "waiting", tip: "The runner is still making it." },
  restoring: { word: "Restoring", kind: "waiting", tip: "Coming back from an archive." },
  archived: { word: "Archived", kind: "off", tip: "Moved to cheaper storage. Starting it takes longer." },
  error: { word: "Error", kind: "bad", tip: "The runner reports an error for this sandbox. Delete it, and an agent can create a new one." },
  build_failed: { word: "Error", kind: "bad", tip: "Its image didn't build. Delete it, and an agent can create a new one." },
};
const stateMarkOf = (state: string | null): string => {
  if (!state || state === "started") return "";
  const m = STATE_MARK[state] ?? { word: state[0].toUpperCase() + state.slice(1).replace(/_/g, " "), kind: "waiting" as const, tip: "What the runner reports." };
  return kindMark(m.word, m.kind, 12.5, m.tip);
};

/** The boot, from Trov's record (no refresh needed). Nothing when it is ready or there was none. */
export function bootMark(b: SandboxBootState): string {
  if (b === "pending" || b === "booting") return kindMark("Booting", "waiting", 12, "Its profile's boot is running: clone, setup steps, the start command. Refresh to read how far it is.");
  if (b === "failed") return kindMark("Boot failed", "bad", 12, "A step of its profile's boot failed. Open it to see the step and its output.");
  return "";
}

const PUBLIC_MARK = kindMark("Public", "warn", 12, "Its preview links are plain addresses anyone can open, and they don't expire.");

// ── one event, one story ─────────────────────────────────────────────────────

const TOOL_LABEL: Record<string, string> = {
  sandbox_read_file: "Read", sandbox_write_file: "Wrote", sandbox_list_files: "Listed", sandbox_run_background: "In the background:",
  sandbox_logs: "Read the output of", sandbox_preview_url: "Preview link for", sandbox_configure: "Set", sandbox_create: "Created",
  sandbox_start: "Started", sandbox_stop: "Stopped", sandbox_delete: "Deleted", start: "Started", stop: "Stopped", delete: "Deleted", preview: "Preview link for",
};

function resultOf(e: SandboxEventView): string {
  const d = durOf(e.ms);
  if (e.exit_code !== null) return `exit ${e.exit_code}${d ? ` · ${d}` : ""}`;
  return [e.result, d].filter(Boolean).join(" · ");
}

function eventRow(e: SandboxEventView): string {
  const label = TOOL_LABEL[e.tool] ?? "";
  const subject = e.subject || (label ? "" : e.tool.replace(/^sandbox_/, ""));
  const res = resultOf(e);
  return `<div class="cnpy-sbx-ev">
    <span class="cnpy-sbx-ev-t">${esc(clockOf(e.at))}</span>
    <span class="cnpy-sbx-ev-m">${e.failed ? markShape("diamond", "var(--red)", 8) : ""}</span>
    <span class="cnpy-sbx-ev-c">${label ? `<span style="color:var(--fg-55)">${esc(label)} </span>` : ""}<span style="font-family:var(--code)">${esc(subject)}</span></span>
    <span class="cnpy-sbx-ev-r" style="color:${e.failed ? "var(--red)" : "var(--fg-40)"}">${esc(res)}</span>
    ${e.output ? `<pre class="cnpy-sbx-ev-o" style="border-radius:6px">${esc(e.output)}</pre>` : ""}
  </div>`;
}

/** Who a story's calls came from, in words: "Ana Ruiz's agent", "Leo Marsh", "the boot". */
function whoOf(st: SandboxStory, name: (h: string) => string): string {
  const first = st.events[0];
  if (!first) return "";
  if (first.source === "boot") return "the boot";
  return first.source === "agent" ? `${name(first.actor)}'s agent` : name(first.actor);
}

function storyMeta(st: SandboxStory, now: number, name: (h: string) => string): string {
  const span = st.from === st.to || Date.parse(st.to) - Date.parse(st.from) < 60_000 ? whenOf(st.from, now) : `${whenOf(st.from, now)} to ${clockOf(st.to)}`;
  const n = st.events.length;
  const who = whoOf(st, name);
  return [span, st.kind === "lifecycle" ? "" : plural(n, st.kind === "boot" ? "step" : "call"), who ? `by ${who}` : ""].filter(Boolean).join(" · ");
}

function storyLine(st: SandboxStory, last: boolean, booting: boolean, now: number, name: (h: string) => string): string {
  const inFlight = st.kind === "boot" && booting && !st.failed;
  const g = st.failed ? glyph("warn", "var(--red)", 14, "Failed") : inFlight ? glyph("half", "var(--accent)", 14, "In progress") : glyph("done", "var(--accent)", 14, "Done");
  // A lifecycle line is one call: its title says it all. Every other story lists its calls.
  const calls = st.kind === "lifecycle" ? "" : `<div class="cnpy-sbx-evs" style="border-radius:8px">${st.events.map(eventRow).join("")}</div>`;
  return `<li class="cnpy-sbx-st">
    <div class="cnpy-sbx-st-g">${g}${last ? "" : `<span class="cnpy-sbx-st-line" aria-hidden="true"></span>`}</div>
    <div class="cnpy-sbx-st-b">
      <div class="cnpy-sbx-st-h"><span class="cnpy-sbx-st-t">${esc(st.title)}</span><span class="cnpy-sbx-st-m">${esc(storyMeta(st, now, name))}</span></div>
      ${calls}
    </div>
  </li>`;
}

// ── a row ────────────────────────────────────────────────────────────────────

export interface SandboxesProps {
  ui: SandboxesUi;
  role: "owner" | "admin" | "member" | null;
  now: number;
  person(handle: string): PersonSummary | null;
}

const nameOf = (p: SandboxesProps) => (h: string): string => p.person(h)?.name || h;

/** The 12 half-hour bars of the last six hours (Trov's own record). */
function activity(r: SandboxRowView): string {
  const total = r.activity.reduce((a, v) => a + v, 0);
  const top = Math.max(1, ...r.activity);
  const bars = r.activity.map((v, i) => `<span style="flex:1;height:${v ? `${Math.max(4, Math.round((v / top) * 22))}px` : "2px"};background:${v ? (i === r.activity.length - 1 ? "var(--accent)" : "var(--fg-55)") : "var(--border-strong)"}"></span>`).join("");
  const line = total ? `${plural(total, "call")} · last 6 hours` : r.last_event_at ? `Last call ${relTime(r.last_event_at)}` : "No calls yet";
  const tip = total ? `${plural(total, "tool call")} in the last 6 hours, from Trov's own record` : "No tool calls in the last 6 hours";
  return `<div class="cnpy-sbx-act" title="${attr(tip)}"><span class="cnpy-sbx-bars" aria-hidden="true">${bars}</span><span class="cnpy-sbx-sub">${esc(line)}</span></div>`;
}

function liveCell(l: SandboxLive | undefined, failed: boolean): string {
  if (!l) return `<div class="cnpy-sbx-state"><span style="font-size:12.5px;color:var(--fg-40)" title="Not known until you refresh">—</span><span class="cnpy-sbx-sub">${failed ? "Runner didn't answer" : "State loads on Refresh"}</span></div>`;
  const mark = stateMarkOf(l.state);
  const size = l.cpu !== null ? `${l.cpu} CPU · ${gib(l.memory_gib)} · ${gib(l.disk_gib)} disk` : "";
  return `<div class="cnpy-sbx-state">${mark || `<span style="font-size:12.5px;font-weight:500;color:var(--fg-70)">Running</span>`}${size ? `<span class="cnpy-sbx-sub" style="font-variant-numeric:tabular-nums">${esc(size)}</span>` : ""}</div>`;
}

function rightNow(r: SandboxRowView, l: SandboxLive | undefined, ui: SandboxesUi): string {
  const failed = !!ui.live?.degraded;
  const head = l ? `Live as of ${relTime(l.at)}` : failed ? "Runner didn't answer" : "Loads when you refresh";
  let body: string;
  if (!l) {
    body = `<p class="cnpy-sbx-note">${failed
      ? "The sandbox runner didn't answer, so what is running isn't available. What the agent did is Trov's own record, so it is still here."
      : "Processes, ports and disk use come from the sandbox itself. Refresh to load them."}</p>`;
  } else if (l.state === "stopped" || l.state === "stopping" || l.state === "archived") {
    body = `<p class="cnpy-sbx-note">Stopped: its processes ended and its disk is kept. Start it to see what's inside.</p>`;
  } else if (l.state !== "started") {
    body = `<p class="cnpy-sbx-note">${esc(l.error ? `The runner reports: ${l.error}` : "Nothing to show inside while it is in this state.")}</p>`;
  } else {
    const pct = l.disk_used_gib !== null && l.disk_gib ? Math.min(100, Math.round((l.disk_used_gib / l.disk_gib) * 100)) : null;
    const busy = ui.busy[r.id] === "preview";
    const ports = l.ports.length
      ? l.ports.map((port) => `<span style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap"><span style="font-family:var(--code);color:var(--fg)">:${port}</span><button type="button" data-act="sbxPreview" data-arg="${attr(`${r.id}:${port}`)}"${busy ? " disabled" : ""} class="cnpy-mutelink" style="padding:0;font-size:12.5px;font-weight:500;color:var(--fg-70);text-decoration:underline;text-underline-offset:2px">Open preview</button></span>`).join("")
        + `<span class="cnpy-sbx-sub">A signed link, good for an hour</span>`
      : `<span style="color:var(--fg-40)">None listening</span>`;
    const procs = l.processes.length
      ? l.processes.slice(0, 8).map((p) => `<span style="font-family:var(--code);font-size:11.5px;color:var(--fg-70);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${attr(p)}">${esc(p)}</span>`).join("")
      : `<span style="color:var(--fg-40)">Nothing in the background</span>`;
    body = `<dl class="cnpy-sbx-dl">
      <dt>Machine</dt><dd style="font-variant-numeric:tabular-nums">${l.cpu === null ? "—" : `${l.cpu} CPU · ${gib(l.memory_gib)} memory`}</dd>
      <dt>Disk</dt><dd style="display:flex;flex-direction:column;gap:5px;font-variant-numeric:tabular-nums"><span>${l.disk_used_gib === null ? gib(l.disk_gib) : `${gib(l.disk_used_gib)} of ${gib(l.disk_gib)} used`}</span>${pct === null ? "" : `<span class="cnpy-sbx-meter" aria-hidden="true" style="border-radius:3px"><span style="width:${pct}%"></span></span>`}</dd>
      <dt>Running</dt><dd style="display:flex;flex-direction:column;gap:4px;min-width:0">${procs}</dd>
      <dt>Ports</dt><dd style="display:flex;flex-direction:column;gap:4px">${ports}</dd>
      <dt>Auto-stop</dt><dd>${l.auto_stop_minutes === null || l.auto_stop_minutes === undefined ? "—" : l.auto_stop_minutes === 0 ? "Never" : `After ${plural(l.auto_stop_minutes, "idle minute")}`}</dd>
    </dl>`;
  }
  return `<div class="cnpy-sbx-now" style="border-radius:9px"><div class="cnpy-sbx-now-h"><h3 class="cnpy-sbx-h3">Right now</h3><span class="cnpy-sbx-sub">${esc(head)}</span></div>${body}</div>`;
}

function rowView(r: SandboxRowView, p: SandboxesProps, canAct: boolean): string {
  const ui = p.ui;
  const open = ui.open === r.id;
  const l = ui.live?.live[r.id];
  const person = p.person(r.created_by);
  const who = person?.name || r.created_by;
  const busy = ui.busy[r.id];
  // Stop / Start only once Refresh has said which it is.
  const act = canAct && l && (l.state === "started" || l.state === "stopped" || busy === "start" || busy === "stop")
    ? (() => {
      const going = busy === "stop" || (!busy && l.state === "started");
      const label = busy === "stop" ? "Stopping…" : busy === "start" ? "Starting…" : going ? "Stop" : "Start";
      return quietBtn(label, going ? "sbxStop" : "sbxStart", { arg: r.id, disabled: !!busy, busy: !!busy, label: `${going ? "Stop" : "Start"} ${r.name}` });
    })()
    : "";
  const chev = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transition:transform .18s ease;transform:${open ? "rotate(180deg)" : "none"}"><path d="m6 9 6 6 6-6"></path></svg>`;
  const stories = r.stories;
  const booting = r.boot_state === "booting" || r.boot_state === "pending";
  const heads = stories.length
    ? `${plural(r.event_count, "call")} recorded${r.event_count > stories.reduce((a, s) => a + s.events.length, 0) ? " · the latest shown" : ""}`
    : "Nothing recorded yet";
  const detail = open ? `<div class="cnpy-sbx-detail" id="sbx-d-${attr(r.id)}">
      <section aria-label="What the agent did" class="cnpy-sbx-story">
        <div class="cnpy-sbx-now-h"><h3 class="cnpy-sbx-h3">What the agent did</h3><span class="cnpy-sbx-sub">From Trov's own record · no refresh needed</span></div>
        <p style="margin:0;font-size:12.5px;color:var(--fg-55)">${esc(heads)}</p>
        ${stories.length ? `<ol class="cnpy-sbx-sts">${[...stories].reverse().map((st, i) => storyLine(st, i === stories.length - 1, booting, p.now, nameOf(p))).join("")}</ol>` : ""}
      </section>
      <aside aria-label="Right now" class="cnpy-sbx-side">
        ${rightNow(r, l, ui)}
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          ${quietBtn("Copy name for an agent", "sbxCopy", { arg: r.id, title: "Copies a line you can paste to your agent" })}
          ${canAct ? dangerLink("Delete sandbox…", "sbxDelAsk", { arg: r.id, extra: "margin-left:auto" }) : ""}
        </div>
      </aside>
    </div>` : "";
  return `<li class="cnpy-sbx-row${open ? " is-open" : ""}" data-sbx="${attr(r.id)}">
    <div class="cnpy-sbx-head">
      <div class="cnpy-sbx-id">
        <div style="display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 10px;min-width:0">
          <span class="cnpy-sbx-name">${esc(r.name)}</span>
          <span style="font-family:var(--code);font-size:11.5px;color:var(--fg-40)">${esc(r.id)}</span>
          ${l?.public ? PUBLIC_MARK : ""}${bootMark(r.boot_state)}
        </div>
        <div style="display:flex;align-items:center;gap:7px;min-width:0;font-size:12.5px;color:var(--fg-55)">
          ${personChip(person ? { handle: person.handle, name: person.name, color: person.color, avatar_url: person.avatar_url } : null, 18, r.created_by)}
          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(who)} <span style="color:var(--fg-40)">· ${esc(whenOf(r.created_at, p.now))}</span>${r.profile ? `<span style="color:var(--fg-40)"> · from </span><span style="color:var(--fg-70)">${esc(r.profile)}</span>` : `<span style="color:var(--fg-40)"> · no profile</span>`}${ranWords(p.ui.page.data?.compute, r.id, " · ")}</span>
        </div>
      </div>
      ${activity(r)}
      ${liveCell(l, !!ui.live?.degraded)}
      <div class="cnpy-sbx-acts">
        ${act}
        <button type="button" data-act="sbxOpen" data-arg="${attr(r.id)}" data-field="${attr(`sbx-row:${r.id}`)}" aria-expanded="${open}" aria-controls="sbx-d-${attr(r.id)}" aria-label="${attr(`${r.name}: ${open ? "hide" : "show"} details`)}" title="${attr(open ? "Hide details" : "Show details")}" class="cnpy-iconbtn" style="width:32px;height:32px;border-radius:8px;border:1px solid var(--border);display:grid;place-items:center;color:var(--fg-55)">${chev}</button>
      </div>
    </div>
    ${detail}
  </li>`;
}

/** " · ran 1h 5m" for a sandbox Daytona billed and whose size Trov knows (0091_sandbox_costs) — running time, never a
 *  price. Nothing when it was never billed or its time can't be told: no "—" in a sentence. */
export function ranWords(c: SandboxComputeView | undefined, id: string, sep: string, styled = true): string {
  const s = c?.by_sandbox[id];
  if (typeof s !== "number") return "";
  const words = `ran ${formatRunTime(s)}`;
  return styled ? `<span style="color:var(--fg-40)" title="${attr("Running time from Daytona's bill, read hourly")}">${esc(sep)}${esc(words)}</span>` : `${esc(sep)}${esc(words)}`;
}

/** The lead's running-time sentence for this month (UTC), or "" when nothing ran or nothing was read yet. */
export function computeSentence(c: SandboxComputeView | undefined): string {
  if (!c || !c.synced_at || c.month_sandboxes === 0) return "";
  const n = plural(c.month_sandboxes, "sandbox", "sandboxes");
  return c.month_run_s === null
    ? ` ${n} ran this month (updated hourly).`
    : ` Sandboxes ran ${formatRunTime(c.month_run_s)} this month across ${n} (updated hourly).`;
}

function historyRow(r: SandboxRowView, p: SandboxesProps): string {
  const by = nameOf(p)(r.created_by);
  const end = r.deleted_by ? `Deleted by ${nameOf(p)(r.deleted_by)}` : "Removed automatically after it stopped";
  return `<li class="cnpy-sbx-hist">
    <div style="flex:1 1 220px;min-width:0;line-height:1.4">
      <div style="display:flex;align-items:baseline;gap:9px;flex-wrap:wrap"><span style="font-size:13.5px;font-weight:600;color:var(--fg-70)">${esc(r.name)}</span><span style="font-family:var(--code);font-size:11.5px;color:var(--fg-40)">${esc(r.id)}</span></div>
      <div style="font-size:12px;color:var(--fg-40)">Created ${esc(whenOf(r.created_at, p.now))} by ${esc(by)}${r.profile ? ` from ${esc(r.profile)}` : ""} · ${esc(plural(r.event_count, "call"))} recorded${ranWords(p.ui.page.data?.compute, r.id, " · ", false)}</div>
    </div>
    <span style="font-size:12.5px;color:var(--fg-55);text-align:right">${esc(end)}${r.deleted_at ? ` · ${esc(whenOf(r.deleted_at, p.now))}` : ""}</span>
  </li>`;
}

// ── the screen ───────────────────────────────────────────────────────────────

const rowShape = (): string => `<div style="display:flex;align-items:center;gap:14px;padding:14px 16px;border-bottom:1px solid var(--border)">${skBox(18, 18, "border-radius:50%")}<div style="flex:1;display:flex;flex-direction:column;gap:7px">${skLine("34%", 13)}${skLine("52%", 11)}</div>${skBox(140, 24)}${skBox(64, 30)}</div>`;

/** May this viewer stop, start or delete here (the org's rule, `sandbox_members_act`, else admin)? */
export const viewerCanAct = (page: SandboxesPage | null): boolean => !!page?.can_act;

export function sandboxesView(p: SandboxesProps): string {
  const ui = p.ui;
  const page = ui.page.data;
  const shell = (inner: string) => `<div class="cnpy-sbx" style="width:100%;max-width:1180px;margin:0 auto;padding:18px clamp(20px,2.6 * var(--vw),46px) 100px;box-sizing:border-box">${inner}</div>`;
  if (!page) {
    if (ui.page.status === "error") {
      return shell(`<div role="alert" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:12.5px;color:var(--fg-55);padding:10px 0">Sandboxes couldn't be read right now. ${quietBtn("Try again", "sbxReload")}</div>`);
    }
    return shell(skeleton("sandboxes", "Loading sandboxes&hellip;", `<div style="height:32px;margin-bottom:24px">${skLine("46%", 13)}</div><div class="cnpy-surface" style="overflow:hidden">${skList(2, rowShape)}</div>`));
  }
  const a = page.access;
  const used = page.used;
  const hasRows = page.sandboxes.length > 0;
  const admin = p.role === "owner" || p.role === "admin";
  const owner = p.role === "owner";
  const atLimit = a.status === "on" && a.cap !== null && used >= a.cap;
  const failed = !!ui.live?.degraded;

  let flag = "";
  let tail = ".";
  if (a.status === "off") tail = ". Agents can't create or use one.";
  else if (a.status === "not_included") tail = ". Pro includes 3 at a time.";
  else if (!hasRows) tail = ".";
  else if (failed) { flag = leadFlag("Live state unavailable", "amber"); tail = `. ${ui.live?.error ? esc(ui.live.error.replace(/\.$/, "")) : "The sandbox runner didn't answer"}, so state and sizes show "—". What Trov recorded is below.`; }
  else if (atLimit) { flag = leadFlag("At the limit", "amber"); tail = `. The next one an agent creates is refused until one is deleted.${ui.live ? ` Live as of ${esc(relTime(ui.live.at))}.` : ""}`; }
  else if (ui.live) tail = ` · live as of ${esc(relTime(ui.live.at))}.`;
  else tail = ". State and sizes load when you refresh.";

  const links = `${goLink("Profiles", "orgGo", "sandboxes")}${admin ? goLink("Plan limit", "orgGo", "general") : ""}`;
  const lead = `<div class="cnpy-lead"><p class="cnpy-lead-t">${accessLine(a, used)}${flag ? ` · ${flag}` : ""}${tail}${esc(computeSentence(page.compute))}</p><div class="cnpy-lead-a" style="display:flex;align-items:center;gap:14px">${links}</div></div>`;

  if (!hasRows) {
    const empty = a.status === "off"
      ? { title: "Sandboxes are off for this organization", text: "Trov turned sandboxes off here, so agents can't create one and the sandbox tools don't show up for them. Your plan is unchanged.", action: null, note: owner ? "To turn them back on, contact Trov." : "An owner can ask Trov to turn them back on." }
      : a.status === "not_included"
        ? { title: "Sandboxes come with Pro", text: "A sandbox is a cloud machine an agent creates to work in: it clones a repository, runs the tests, and starts a dev server you can open in your browser. Pro includes 3 at a time.", action: owner ? { label: "Upgrade in Org settings", act: "orgGo", arg: "general" } : null, note: owner ? "" : "An owner of this organization can upgrade it." }
        : { title: "No sandboxes yet", text: page.profiles.length
          ? `Agents create sandboxes when they need a machine to work in. Ask yours to "spin up a ${page.profiles[0].key} sandbox and run the tests": it boots from your ${page.profiles[0].name} profile and shows up here.`
          : "Agents create sandboxes when they need a machine to work in. Ask yours to \"spin up a sandbox, clone the repo and run the tests\", and it shows up here. A profile in Org settings › Sandboxes lets it boot one ready to use.", action: { label: "Connect an agent", act: "welcomeOpen", arg: "agent" }, note: "" };
    const shapes = `<div style="border:1px dashed var(--border-strong);border-radius:10px;padding:0 16px">${[0, 1].map(() => `<div style="display:flex;align-items:center;gap:12px;padding:12px 0">${skBox(22, 22, "border-radius:50%")}<span style="flex:1;display:flex;flex-direction:column;gap:7px">${skLine("40%", 12)}${skLine("56%", 10)}</span>${skBox(64, 28)}</div>`).join("")}</div>`;
    return shell(`${lead}${emptyLayout("sandboxes", { title: empty.title, text: empty.text, action: empty.action, shapes, sayStyle: "margin-bottom:8px" })}${empty.note ? `<p style="margin:8px 0 0;font-size:12px;color:var(--fg-40)">${esc(empty.note)}</p>` : ""}${historyBlock(p, page)}`);
  }

  const canAct = viewerCanAct(page);
  const hint = canAct
    ? page.rules.members_act ? "Agents create these. Anyone here can stop, start or delete one" : "Agents create these. You can stop, start or delete one"
    : "Agents create these. Admins and owners can stop or delete one";
  return shell(`${lead}
    ${orgHead("Sandboxes", esc(hint), page.sandboxes.length)}
    <div class="cnpy-surface" style="overflow:hidden;min-width:0">
      <ul class="cnpy-sbx-list">${page.sandboxes.map((r) => rowView(r, p, canAct)).join("")}</ul>
    </div>
    ${page.runner ? "" : `<p style="margin:10px 0 0;font-size:12px;color:var(--fg-40)">This Trov has no sandbox runner bound, so Refresh, Stop and Start can't reach the machines.</p>`}
    ${historyBlock(p, page)}`);
}

function historyBlock(p: SandboxesProps, page: SandboxesPage): string {
  if (!page.history.length) return "";
  const ui = p.ui;
  const toggle = `<button type="button" data-act="sbxHistory" aria-expanded="${ui.historyOpen}" class="cnpy-mutelink" style="font-size:12px;font-weight:500;color:var(--fg-55)">${ui.historyOpen ? "Hide" : "Show"}</button>`;
  return `<div style="margin-top:30px">${orgHead("Deleted", `<span style="display:flex;align-items:center;gap:12px">Trov keeps the record after a sandbox is gone · the last 7 days${toggle}</span>`, page.history.length)}
    ${ui.historyOpen ? `<ul class="cnpy-surface cnpy-sbx-list" style="overflow:hidden">${page.history.map((r) => historyRow(r, p)).join("")}</ul>` : ""}</div>`;
}

/** The header's Refresh — only when there is something to refresh. */
export function sandboxesHeaderControls(ui: SandboxesUi): string {
  if (!ui.page.data?.sandboxes.length) return "";
  const spin = ui.refreshing ? "animation:cnpy-sbx-spin .8s linear infinite" : "";
  return `<button type="button" data-act="sbxRefresh"${ui.refreshing ? ' disabled aria-busy="true"' : ""} class="cnpy-outlinebtn" style="display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 13px;border-radius:8px;border:1px solid var(--border-strong);font-size:12.5px;font-weight:500;color:var(--fg-70);white-space:nowrap"><span style="display:grid;place-items:center;width:13px;height:13px;${spin}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"></path><path d="M21 4v5h-5"></path></svg></span>${ui.refreshing ? "Refreshing…" : "Refresh"}</button>`;
}

/** The delete confirmation (Monitor) and the profile's (Org settings). */
export function sandboxesOverlays(ui: SandboxesUi): string {
  if (ui.del) {
    const l = ui.live?.live[ui.del.id];
    const running = l?.state === "started" ? " It is running now; anyone using its preview loses it." : "";
    return confirmModal({
      id: "sbx-del", title: `Delete "${ui.del.name}"?`, body: "This ends the sandbox and deletes its disk right away. It can't be undone.",
      detail: `<ul style="margin:12px 0 0;padding:0 0 0 18px;display:flex;flex-direction:column;gap:6px;font-size:12.5px;line-height:1.55;color:var(--fg-70)">
        <li><strong style="color:var(--fg);font-weight:600">Goes:</strong> its files, anything still running, and its preview links.${esc(running)}</li>
        <li><strong style="color:var(--fg);font-weight:600">Stays:</strong> Trov's record, under Deleted: who created it, who deleted it, and what its agent ran.</li>
      </ul>`,
      confirmLabel: "Delete sandbox", busyLabel: "Deleting…", confirmAct: "sbxDelGo", cancelAct: "sbxDelCancel", busy: ui.del.busy, error: ui.del.error, wide: true,
    });
  }
  if (ui.delProfile) {
    return confirmModal({
      id: "sbx-pdel", title: `Delete the "${ui.delProfile.name}" profile?`,
      body: `Agents can't boot from "${ui.delProfile.key}" any more. Sandboxes already booted from it keep running, and the key stays reserved, so a new profile can't take it.`,
      confirmLabel: "Delete profile", busyLabel: "Deleting…", confirmAct: "sbxProfileDelGo", cancelAct: "sbxProfileDelCancel", busy: ui.delProfile.busy, error: ui.delProfile.error,
    });
  }
  return "";
}

