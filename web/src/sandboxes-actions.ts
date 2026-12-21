// Sandboxes — the controller behind web/src/sandboxes.ts (Operate › Sandboxes) and web/src/sandboxes-settings.ts
// (Org settings › Sandboxes): every `sbx…` act main.ts dispatches lands here, with the reads and writes behind them
// (the client is web/src/sandboxes-api.ts).
//
// The screen's page is Trov's own record and is read from D1 when the screen opens. What the machines are doing now
// is read ONLY when someone presses Refresh (invariant 7: nothing on a render path calls the runner); Stop and Start
// update the one row they touched from the runner's own answer. Every write reads the page again afterwards: it
// wrote an event (the story grows), and a delete moves the row to Deleted.
import type { AppState } from "./render";
import { Unauthorized } from "./api";
import { currentOrg, effectiveOrgTab } from "./org-core";
import { checkSandboxProfile, type SandboxSize } from "@shared/sandboxes-core";
import { initialSandboxesUi, SIZE_WORDS, type ProfileDraft, type SandboxesUi } from "./sandboxes";
import { draftBody, draftOf } from "./sandboxes-settings";
import {
  deleteSandbox, deleteSandboxProfile, getSandboxSettings, getSandboxesPage, putSandboxProfile, putSandboxRules, refreshSandboxes,
  sandboxErrorText, sandboxPreview, startSandbox, stopSandbox,
} from "./sandboxes-api";

export interface SandboxesHost {
  state: AppState;
  rerender(): void;
  flash(msg: string, ms?: number): void;
  unauth(e: unknown): void;
  /** Play the confirmation modal's exit, then run `then`. */
  confirmOut(then: () => void): void;
  /** Open a URL in a new tab, already opened by the click (a popup blocker allows that one). Injected for tests. */
  openWindow?(): { location: { href: string }; opener: unknown; close(): void } | null;
  copy?(text: string): Promise<void>;
}

export interface SandboxesController {
  act(act: string, arg: string | null, value: string | null): boolean;
  /** Read Operate › Sandboxes (again). */
  loadPage(): void;
  /** Read Org settings › Sandboxes (again). */
  loadSettings(): void;
  /** After every paint: start the reads of the screen or tab that is showing, once; drop a draft whose tab is gone. */
  afterPaint(): void;
}

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export function createSandboxesController(host: SandboxesHost): SandboxesController {
  const { state } = host;
  /** The org's slice; another org's starts from nothing. */
  const ui = (): SandboxesUi => {
    if (state.sandboxes.slug !== state.orgSlug) state.sandboxes = { ...initialSandboxesUi(), slug: state.orgSlug };
    return state.sandboxes;
  };
  const rerender = () => host.rerender();
  const fail = (e: unknown): boolean => { if (e instanceof Unauthorized) { host.unauth(e); return true; } return false; };
  const role = () => currentOrg(state)?.role ?? null;
  let pageSeq = 0;
  let setSeq = 0;

  function loadPage(): void {
    const u = ui();
    const seq = ++pageSeq;
    u.page = { ...u.page, status: "loading" };
    getSandboxesPage().then((data) => {
      if (seq !== pageSeq || u !== state.sandboxes) return;
      u.page = { status: "ok", data };
      // A row that went away (deleted elsewhere) closes.
      if (u.open && !data.sandboxes.some((r) => r.id === u.open)) u.open = null;
      rerender();
    }).catch((e) => {
      if (fail(e) || seq !== pageSeq || u !== state.sandboxes) return;
      u.page = { ...u.page, status: "error", error: sandboxErrorText(e, "Sandboxes couldn't be read.") };
      rerender();
    });
  }

  function loadSettings(): void {
    const u = ui();
    const seq = ++setSeq;
    u.settings = { ...u.settings, status: "loading" };
    getSandboxSettings().then((data) => {
      if (seq !== setSeq || u !== state.sandboxes) return;
      u.settings = { status: "ok", data };
      rerender();
    }).catch((e) => {
      if (fail(e) || seq !== setSeq || u !== state.sandboxes) return;
      u.settings = { ...u.settings, status: "error", error: sandboxErrorText(e, "The sandbox settings couldn't be read.") };
      rerender();
    });
  }

  function refresh(): void {
    const u = ui();
    if (u.refreshing) return;
    u.refreshing = true;
    rerender();
    refreshSandboxes().then((ans) => {
      if (u !== state.sandboxes) return;
      u.refreshing = false;
      u.live = ans;
      // Refresh reconciles with the runner and reads boots: the record moved too.
      loadPage();
      rerender();
    }).catch((e) => {
      if (fail(e) || u !== state.sandboxes) return;
      u.refreshing = false;
      host.flash(sandboxErrorText(e, "Refresh didn't go through."));
      rerender();
    });
  }

  const rowName = (id: string): string => ui().page.data?.sandboxes.find((r) => r.id === id)?.name ?? id;

  function lifecycle(id: string, going: "start" | "stop"): void {
    const u = ui();
    if (u.busy[id]) return;
    u.busy[id] = going;
    rerender();
    (going === "stop" ? stopSandbox(id) : startSandbox(id)).then((ans) => {
      if (u !== state.sandboxes) return;
      delete u.busy[id];
      const l = u.live?.live[id];
      if (l) { l.state = ans.state; l.at = new Date().toISOString(); }
      const name = ans.name || rowName(id);
      host.flash(going === "stop"
        ? `${name} stopped. Its disk is kept; it's deleted automatically if nobody starts it again.`
        : `${name} started. Its files are back; processes don't restart on their own.`);
      loadPage();
    }).catch((e) => {
      if (fail(e) || u !== state.sandboxes) return;
      delete u.busy[id];
      host.flash(sandboxErrorText(e, going === "stop" ? "It didn't stop." : "It didn't start."));
      rerender();
    });
  }

  function preview(arg: string): void {
    const at = arg.lastIndexOf(":");
    const id = arg.slice(0, at);
    const port = Number(arg.slice(at + 1));
    const u = ui();
    if (!id || !Number.isInteger(port) || u.busy[id]) return;
    // The tab opens on the click, so a popup blocker lets it through; the link fills it once it is back.
    const w = host.openWindow ? host.openWindow() : (window.open("", "_blank") as unknown as ReturnType<NonNullable<SandboxesHost["openWindow"]>>);
    if (w) w.opener = null;
    u.busy[id] = "preview";
    rerender();
    sandboxPreview(id, port).then((ans) => {
      delete u.busy[id];
      if (w) w.location.href = ans.url;
      else host.flash("Your browser blocked the new tab. Allow pop-ups for Trov and try again.");
      loadPage();
    }).catch((e) => {
      delete u.busy[id];
      if (w) w.close();
      if (fail(e)) return;
      host.flash(sandboxErrorText(e, "The preview link couldn't be made."));
      rerender();
    });
  }

  function copy(id: string): void {
    const line = `Use the Trov sandbox ${rowName(id)} (${id}).`;
    const write = host.copy ?? ((t: string) => navigator.clipboard.writeText(t));
    write(line).then(() => host.flash(`Copied. Paste it to your agent: "${line}"`), () => host.flash(`Copy this to your agent: "${line}"`, 8000));
  }

  function deleteGo(): void {
    const u = ui();
    const d = u.del;
    if (!d || d.busy) return;
    d.busy = true;
    d.error = null;
    rerender();
    deleteSandbox(d.id).then(() => {
      if (u !== state.sandboxes) return;
      host.confirmOut(() => {
        u.del = null;
        if (u.open === d.id) u.open = null;
        u.historyOpen = true;
        if (u.live) delete u.live.live[d.id];
        host.flash(`${d.name} deleted. Its record is under Deleted.`);
        loadPage();
      });
    }).catch((e) => {
      if (fail(e) || u !== state.sandboxes) return;
      d.busy = false;
      d.error = sandboxErrorText(e, "It wasn't deleted.");
      rerender();
    });
  }

  // ── Org settings › Sandboxes ───────────────────────────────────────────────

  function setRule(body: { members_act?: boolean; public_previews?: boolean }): void {
    const u = ui();
    const page = u.settings.data;
    if (!page || u.rulesBusy) return;
    const before = { ...page.rules };
    page.rules = { ...page.rules, ...body };
    u.rulesBusy = true;
    rerender();
    putSandboxRules(body).then((rules) => {
      u.rulesBusy = false;
      if (u.settings.data) u.settings.data.rules = rules;
      if (u.page.data) { u.page.data.rules = rules; }
      host.flash(body.members_act !== undefined
        ? rules.members_act ? "Anyone here can stop, start or delete a sandbox now." : "Only admins and owners can stop, start or delete a sandbox now."
        : rules.public_previews ? "Agents may make a sandbox's previews public now." : "Preview links are signed only now.");
      if (u.page.status !== "idle") loadPage();
    }).catch((e) => {
      u.rulesBusy = false;
      if (u.settings.data) u.settings.data.rules = before;
      if (fail(e)) return;
      host.flash(sandboxErrorText(e, "The rule wasn't changed."));
      rerender();
    });
  }

  const edit = (): ProfileDraft | null => ui().edit;

  function saveProfile(): void {
    const u = ui();
    const d = u.edit;
    if (!d || d.saving) return;
    const key = d.key.trim();
    for (const { k } of d.env) {
      if (k.trim() && !ENV_KEY_RE.test(k.trim())) { d.error = `"${k.trim().slice(0, 40)}" is not a variable name: letters, digits and _, not starting with a digit.`; rerender(); return; }
    }
    if (new Set(d.env.map((e) => e.k.trim()).filter(Boolean)).size !== d.env.filter((e) => e.k.trim()).length) { d.error = "Two variables have the same name."; rerender(); return; }
    const body = draftBody(d);
    // The server's own check, run here first so the sentence shows before anything is sent.
    const check = checkSandboxProfile({ ...body, key });
    if (!check.ok) { d.error = `${check.error[0].toUpperCase()}${check.error.slice(1)}`; rerender(); return; }
    if (d.isNew && u.settings.data?.profiles.some((p) => p.key === key)) { d.error = `There is already a profile with the key "${key}".`; rerender(); return; }
    d.saving = true;
    d.error = null;
    rerender();
    putSandboxProfile(key, body).then(() => {
      if (u !== state.sandboxes) return;
      u.edit = null;
      host.flash(d.isNew ? `Added ${body.name}. Agents can boot from "${key}" now.` : `Saved. Sandboxes created from ${body.name} from now on use these settings; running ones are unchanged.`);
      loadSettings();
    }).catch((e) => {
      if (fail(e) || u !== state.sandboxes) return;
      d.saving = false;
      d.error = sandboxErrorText(e, "The profile wasn't saved.");
      rerender();
    });
  }

  function deleteProfileGo(): void {
    const u = ui();
    const d = u.delProfile;
    if (!d || d.busy) return;
    d.busy = true;
    d.error = null;
    rerender();
    deleteSandboxProfile(d.key).then(() => {
      if (u !== state.sandboxes) return;
      host.confirmOut(() => {
        u.delProfile = null;
        u.edit = null;
        host.flash(`Deleted the ${d.name} profile. Its key stays reserved.`);
        loadSettings();
      });
    }).catch((e) => {
      if (fail(e) || u !== state.sandboxes) return;
      d.busy = false;
      d.error = sandboxErrorText(e, "It wasn't deleted.");
      rerender();
    });
  }

  function act(name: string, arg: string | null, value: string | null): boolean {
    if (!name.startsWith("sbx")) return false;
    const u = ui();
    switch (name) {
      // Operate › Sandboxes
      case "sbxReload": loadPage(); rerender(); return true;
      case "sbxRefresh": refresh(); return true;
      case "sbxOpen": if (arg) u.open = u.open === arg ? null : arg; break;
      case "sbxHistory": u.historyOpen = !u.historyOpen; break;
      case "sbxStart": if (arg) lifecycle(arg, "start"); return true;
      case "sbxStop": if (arg) lifecycle(arg, "stop"); return true;
      case "sbxPreview": if (arg) preview(arg); return true;
      case "sbxCopy": if (arg) copy(arg); return true;
      case "sbxDelAsk": if (arg) u.del = { id: arg, name: rowName(arg), busy: false, error: null }; break;
      case "sbxDelCancel": if (u.del && !u.del.busy) host.confirmOut(() => { u.del = null; rerender(); }); return true;
      case "sbxDelGo": deleteGo(); return true;

      // Org settings › Sandboxes
      case "sbxSettingsReload": loadSettings(); rerender(); return true;
      case "sbxRuleAct": if (arg === "anyone" || arg === "admins") setRule({ members_act: arg === "anyone" }); return true;
      case "sbxRulePublic": if (arg === "on" || arg === "off") setRule({ public_previews: arg === "on" }); return true;
      case "sbxProfileNew": u.edit = draftOf(null, u.settings.data?.repos ?? []); prevName = ""; break;
      case "sbxProfileOpen": {
        const p = u.settings.data?.profiles.find((x) => x.key === arg);
        if (p) u.edit = draftOf(p, u.settings.data?.repos ?? []);
        break;
      }
      case "sbxProfileClose": if (u.edit && !u.edit.saving) u.edit = null; break;
      case "sbxProfileField": {
        const d = edit();
        const f = arg as keyof ProfileDraft | null;
        if (!d || !f || !["name", "key", "description", "branch", "image", "start_cmd", "port", "auto_stop", "delete_days"].includes(f)) return true;
        (d as unknown as Record<string, string>)[f] = f === "key" ? (value ?? "").toLowerCase() : value ?? "";
        // A new profile's key follows its name until someone types a key of their own.
        if (f === "name" && d.isNew && d.key === autoKey(prevName)) d.key = autoKey(value ?? "");
        prevName = f === "name" ? value ?? "" : d.name;
        d.error = null;
        break;
      }
      case "sbxProfileRepo": { const d = edit(); if (d) { d.repo = value ?? arg ?? ""; d.error = null; } break; }
      case "sbxProfileSize": { const d = edit(); if (d && arg && arg in SIZE_WORDS) d.size = arg as SandboxSize; break; }
      case "sbxStep": { const d = edit(); const i = Number(arg); if (d && i >= 0 && i < d.setup.length) { d.setup[i] = value ?? ""; d.error = null; } break; }
      case "sbxStepAdd": { const d = edit(); if (d && d.setup.length < 20) d.setup.push(""); break; }
      case "sbxStepDel": { const d = edit(); const i = Number(arg); if (d && i >= 0 && i < d.setup.length) { d.setup.splice(i, 1); if (!d.setup.length) d.setup.push(""); } break; }
      case "sbxEnvK": { const d = edit(); const i = Number(arg); if (d?.env[i]) { d.env[i].k = value ?? ""; d.error = null; } break; }
      case "sbxEnvV": { const d = edit(); const i = Number(arg); if (d?.env[i]) d.env[i].v = value ?? ""; break; }
      case "sbxEnvAdd": { const d = edit(); if (d && d.env.length < 40) d.env.push({ k: "", v: "" }); break; }
      case "sbxEnvDel": { const d = edit(); const i = Number(arg); if (d && i >= 0 && i < d.env.length) d.env.splice(i, 1); break; }
      case "sbxProfileSave": saveProfile(); return true;
      case "sbxProfileDelAsk": { const d = edit(); if (d && !d.isNew) u.delProfile = { key: d.key, name: d.name || d.key, busy: false, error: null }; break; }
      case "sbxProfileDelCancel": if (u.delProfile && !u.delProfile.busy) host.confirmOut(() => { u.delProfile = null; rerender(); }); return true;
      case "sbxProfileDelGo": deleteProfileGo(); return true;
      default: return false;
    }
    rerender();
    return true;
  }
  let prevName = "";
  const autoKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

  function afterPaint(): void {
    if (state.view !== "app") return;
    const u = ui();
    const onTab = state.screen === "org" && effectiveOrgTab(state.org.tab, role()) === "sandboxes";
    if (state.screen === "sandboxes" && u.page.status === "idle") loadPage();
    if (onTab) {
      if (u.settings.status === "idle") loadSettings();
      // The tab's lead counts what is in use: the Sandboxes screen's read has it.
      if (u.page.status === "idle") loadPage();
    } else if (u.edit && !u.edit.saving) {
      // Left the tab with the editor open: the draft goes with it.
      u.edit = null;
    }
    if (state.screen !== "sandboxes" && state.screen !== "org" && (u.del || u.delProfile)) { u.del = null; u.delProfile = null; }
  }

  return { act, loadPage, loadSettings, afterPaint };
}
