// Relay › Holds — resource holds in the web app (docs/architecture/handoffs-prompts.md › Resource holds › Web).
// One page (`#holds`): what the viewer's own agent sessions hold on their machine, what is held of the things the
// organization shares, and — for an admin — the switch that lets agents take holds by themselves. A person holds
// nothing here: they free a hold a session left behind, and set how many holds a resource takes at once. Purely
// presentational: props in, markup out; clicks are `data-act` dispatched in main.ts, which calls the /holds routes.
//
// Who may do what is decided HERE for the screen (`holdCanRelease`, `holdCanSetCapacity`) and again by the server
// (src/tools/holds.ts), which is the rule; the screen only never offers a step the server would refuse.

import type { HoldResourceView, HoldsBoard, HoldView } from "@shared/holds";
import { HOLD_CAPACITY_MAX } from "@shared/holds";
import type { PersonSummary } from "./api";
import { esc, attr, relTime, surface, WORK_SHELL } from "./ui";
import { handleLink } from "./people";
import { segmented } from "./segmented";
import { skeleton, skLine } from "./skeleton";

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** A person frees their own hold or wait; a shared one also an admin. */
export const holdCanRelease = (h: Pick<HoldView, "mine" | "scope">, admin: boolean): boolean => h.mine || (h.scope === "shared" && admin);
/** A personal resource's capacity is its person's (every listed one is the viewer's); a shared one's an admin's. */
export const holdCanSetCapacity = (r: Pick<HoldResourceView, "scope">, admin: boolean): boolean => r.scope === "personal" || admin;

export interface HoldsProps {
  status: "idle" | "loading" | "ok" | "error";
  board: HoldsBoard | null;
  me: string;
  /** The viewer is an admin of this organization. */
  admin: boolean;
  persons: PersonSummary[];
  /** A write in flight: every button waits. */
  busy: boolean;
  now: number;
}

/** The lead sentence: the page's explainer, the Relay overview's line, the public docs. */
export const HOLDS_LEAD = "What your agents are using right now. A session takes a short hold before a heavy job on your machine, or on something the team shares, so other sessions stay off it. A hold ends when the session releases it or its lease runs out.";
export const HOLDS_EMPTY = {
  personal: "Nothing is held on your machine. A session that loads the holds skill takes a hold before a full test run, a build or a dev server.",
  shared: "Nothing the organization shares is held.",
} as const;

const OUTLINE = "padding:5px 12px;border-radius:8px;border:1px solid var(--border-strong);font-size:12px;font-weight:500;color:var(--fg-70);white-space:nowrap";
const STEP = "width:24px;height:24px;border-radius:8px;border:1px solid var(--border-strong);font-size:13px;font-weight:500;color:var(--fg-70);display:inline-grid;place-items:center;line-height:1";
const CODE = "font-family:var(--code);font-size:.92em";

const notice = (text: string): string => `<div style="text-align:center;padding:60px;color:var(--fg-40);font-size:13px">${esc(text)}</div>`;
const sectionHead = (label: string, count: number, top = false): string =>
  `<div style="${top ? "" : "margin-top:36px"}"><div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:0 2px"><h2 style="font-family:var(--label);font-size:12px;font-weight:600;color:var(--fg-55);white-space:nowrap;margin:0">${esc(label)}</h2><div style="font-family:var(--label);font-size:10.5px;font-weight:600;color:var(--fg-40);white-space:nowrap">${count}</div></div></div>`;
const emptyLine = (text: string): string =>
  `<div data-holds-empty style="text-align:center;padding:24px 28px;color:var(--fg-40);font-size:12.5px;line-height:1.55;max-width:560px;margin:0 auto">${esc(text)}</div>`;

/** `in 7 min`, `in under a minute`, `in 1 h 5 min` — how long a lease still runs. */
export function holdEndsIn(expiresAt: string, now: number): string {
  const ms = Date.parse(expiresAt) - now;
  if (!(ms > 0)) return "ending now";
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "in under a minute";
  if (min < 60) return `in ${min} min`;
  return `in ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

/** The first characters of a session id, enough to tell the viewer's own sessions apart. */
const sessionTail = (s: string): string => (s.length > 10 ? `${s.slice(0, 8)}…` : s);

function holdRow(h: HoldView, p: HoldsProps): string {
  const person = p.persons.find((x) => same(x.handle, h.holder)) ?? null;
  const who = h.mine
    ? `<span style="color:var(--fg-70)">Your session</span>${h.session ? ` <span style="${CODE};color:var(--fg-40)" title="${attr(h.session)}">${esc(sessionTail(h.session))}</span>` : ""}`
    : handleLink(person, h.holder);
  const waiting = h.state === "waiting";
  const what = waiting
    ? `<span style="color:var(--fg-55)">Waiting to be told when it has room</span>`
    : h.note ? esc(h.note) : `<span style="color:var(--fg-40)">No note</span>`;
  const where = h.repo ? `<span style="${CODE};color:var(--fg-40)">${esc(h.repo)}</span> · ` : "";
  const when = waiting ? `asked ${esc(relTime(h.since))}` : `${where}since ${esc(relTime(h.since))} · ends ${esc(holdEndsIn(h.expires_at, p.now))}`;
  const release = holdCanRelease(h, p.admin)
    ? `<button type="button" data-act="holdRelease" data-arg="${attr(h.id)}"${p.busy ? " disabled" : ""} style="${OUTLINE}" aria-label="${attr(`${waiting ? "Stop waiting for" : "Release"} ${h.resource}`)}">${waiting ? "Stop waiting" : "Release"}</button>`
    : "";
  return `<div class="cnpy-trow" data-hold-row="${attr(h.id)}" data-hold-state="${h.state}" style="display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,2fr) 116px;gap:14px;align-items:center;padding:10px 16px;border-top:1px solid var(--border)">
      <div style="min-width:0;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${who}</div>
      <div style="min-width:0"><div style="font-size:13px;color:var(--fg-70);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${what}</div><div style="font-size:11.5px;color:var(--fg-40);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${when}</div></div>
      <div style="display:flex;justify-content:flex-end">${release}</div>
    </div>`;
}

/** `1 at a time`, with − and + for whoever may change it. */
function capacityControl(r: HoldResourceView, p: HoldsProps): string {
  const words = `<span data-hold-capacity style="font-size:12px;color:var(--fg-55);white-space:nowrap">${r.capacity} at a time</span>`;
  if (!holdCanSetCapacity(r, p.admin)) return words;
  const step = (to: number, sign: string, label: string): string => {
    const off = p.busy || to < 1 || to > HOLD_CAPACITY_MAX;
    return `<button type="button" data-act="holdCapacity" data-arg="${attr(JSON.stringify({ scope: r.scope, resource: r.resource, capacity: to }))}"${off ? " disabled" : ""} aria-label="${attr(`${label} for ${r.resource}`)}" style="${STEP}${off ? ";opacity:.4" : ""}">${sign}</button>`;
  };
  return `<span style="display:inline-flex;align-items:center;gap:8px">${step(r.capacity - 1, "−", "One fewer at a time")}${words}${step(r.capacity + 1, "+", "One more at a time")}</span>`;
}

function resourceCard(r: HoldResourceView, p: HoldsProps): string {
  const others = r.waiting - r.mine_waiting.length;
  const waitingWords = r.waiting ? `<span style="font-size:12px;color:var(--fg-40);white-space:nowrap">${r.waiting} waiting</span>` : "";
  const free = r.holds.length === 0
    ? `<div style="padding:10px 16px;border-top:1px solid var(--border);font-size:12.5px;color:var(--fg-40)">Free${others > 0 ? ` — ${others} ${others === 1 ? "session is" : "sessions are"} about to be told` : ""}</div>`
    : "";
  return `<div${surface("overflow:hidden;margin-top:10px")} data-hold-resource="${attr(r.resource)}" data-hold-scope="${r.scope}">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:11px 16px">
        <div style="min-width:0;display:flex;align-items:baseline;gap:10px"><span style="font-family:var(--code);font-size:13px;font-weight:500;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.resource)}</span>${waitingWords}</div>
        ${capacityControl(r, p)}
      </div>
      ${r.holds.map((h) => holdRow(h, p)).join("")}${free}${r.mine_waiting.map((h) => holdRow(h, p)).join("")}
    </div>`;
}

/** The organization's switch. An admin turns it; everyone else is only told when it is off. */
function agentsSwitch(p: HoldsProps): string {
  const on = p.board?.agents !== false;
  const off = on ? "" : `<div data-holds-off style="font-size:12px;color:var(--fg-55);margin-top:6px;line-height:1.5">Off: an agent cannot take a hold in this organization. Holds already taken run out by themselves, and a session can still release its own.</div>`;
  if (!p.admin) return on ? "" : `<div${surface("padding:12px 16px;margin-bottom:24px")}><div style="font-size:13px;color:var(--fg-70)">Agents' holds are switched off here by an admin.</div>${off}</div>`;
  return `<div${surface("padding:12px 16px;margin-bottom:24px")} data-holds-switch>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:16px">
        <div style="min-width:0"><div style="font-size:13px;font-weight:500;color:var(--fg)">Agents take holds on their own</div><div style="font-size:12px;color:var(--fg-55);margin-top:2px">For everyone's agents in this organization. No person approves a hold.</div></div>
        ${segmented({ id: "holds-agents", ariaLabel: "Agents take holds on their own", value: on ? "on" : "off", act: "holdsAgents", size: "sm", inertOn: true, options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] })}
      </div>${off}
    </div>`;
}

export function holdsView(p: HoldsProps): string {
  const intro = `<div data-holds-intro style="font-size:12.5px;color:var(--fg-55);margin:6px auto 28px;max-width:620px;line-height:1.55;text-align:center">${esc(HOLDS_LEAD)}</div>`;
  let body: string;
  if (!p.board && (p.status === "idle" || p.status === "loading")) {
    const block = (top: boolean) => `<div style="${top ? "" : "margin-top:36px;"}padding:0 2px">${skLine(120, 11, 1.5)}</div><div${surface("margin-top:10px;padding:14px 16px")}>${skLine("46%", 13, 1.5)}<div style="margin-top:10px">${skLine("72%", 12, 1.5)}</div></div>`;
    body = skeleton("holds", "Loading holds…", `${block(true)}${block(false)}`);
  } else if (!p.board) body = notice("Couldn't load holds.");
  else {
    const section = (label: string, list: HoldResourceView[], empty: string, top: boolean) =>
      `${sectionHead(label, list.reduce((n, r) => n + r.holds.length, 0), top)}${list.length ? list.map((r) => resourceCard(r, p)).join("") : emptyLine(empty)}`;
    body = `${agentsSwitch(p)}${section("Your machine", p.board.personal, HOLDS_EMPTY.personal, true)}${section("Shared with the organization", p.board.shared, HOLDS_EMPTY.shared, false)}`;
  }
  return `<div data-screen-label="Holds" style="${WORK_SHELL}">${intro}${body}</div>`;
}

/** How many holds are live on the board — the Relay overview's count; null while it is not read. */
export function holdsLiveCount(board: HoldsBoard | null): number | null {
  return board ? [...board.personal, ...board.shared].reduce((n, r) => n + r.holds.length, 0) : null;
}
