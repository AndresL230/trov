// Platform › Instance › Keys (superadmin, self-hosted only): the optional keys a superadmin may paste here instead of
// setting Worker secrets (shared/instance-keys-core.ts; GET/PUT/DELETE /api/platform/instance/keys). One block per
// group, each key's state, a write-only field to paste or replace it, Save, and Clear behind `confirmModal`.
//
// WRITE-ONLY: no field ever carries a `value` attribute, in any state. What was typed lives in platform-actions.ts's
// closure (never in the state object) and is put back into the live element after each paint (`data-ikey-input`). The
// server never sends a value either: a key's source and its last 4 characters at most.
//
// Purely presentational: props in, markup out.
import {
  INSTANCE_KEYS_FRESH_SIGNIN_MINUTES, INSTANCE_KEY_GROUP_SPECS, type InstanceKeyDTO, type InstanceKeyGroup, type InstanceKeyGroupSpec, type InstanceKeySpec, type InstanceKeysDTO,
} from "@shared/instance-keys-core";
import { esc, attr, surface } from "./ui";
import { kindMark } from "./marks";
import { O_FIELD, O_HELP, O_LABEL, accentBtn, anchoredField, dangerLink, fieldError, orgHead, quietBtn } from "./org-ui";
import { confirmModal } from "./confirm";
import { skRows } from "./skeleton";

export interface KeysUi {
  list: { status: "idle" | "loading" | "ok" | "error"; data: InstanceKeysDTO | null };
  /** Which groups have something typed in a field. Only the fact: the values are never in state. */
  typed: Partial<Record<InstanceKeyGroup, boolean>>;
  /** The group being saved. */
  busy: InstanceKeyGroup | null;
  /** The last save's refusal: its group, the key it names (or null), and the sentence. */
  error: { group: InstanceKeyGroup; field: string | null; message: string } | null;
  /** The group whose Clear is being confirmed. */
  clearArm: InstanceKeyGroup | null;
  clearBusy: boolean;
  clearError: string | null;
  /** Re-encrypting the keys still sealed under TROV_KEK_PREVIOUS, and why the last try failed. */
  rewrapBusy: boolean;
  rewrapError: string | null;
}

export const initialKeysUi = (): KeysUi => ({ list: { status: "idle", data: null }, typed: {}, busy: null, error: null, clearArm: null, clearBusy: false, clearError: null, rewrapBusy: false, rewrapError: null });

export const KEYS_CLEAR_ID = "plat-keys-clear-confirm";
const QUIET = "font-size:12px;color:var(--fg-55);line-height:1.5";
const CODE = "font-family:var(--code);font-size:12px;color:var(--fg);overflow-wrap:anywhere";
const code = (s: string): string => `<span style="${CODE}">${esc(s)}</span>`;

export type GroupState = "env" | "stored" | "unreadable" | "partial" | "none";

/** A group's state from its keys: a saved key that can't be read (whatever else is set), every needed key set in
 *  Cloudflare, set (some of it here), some set, or none. */
export function groupState(spec: InstanceKeyGroupSpec, keys: readonly InstanceKeyDTO[]): GroupState {
  const by = new Map(keys.map((k) => [k.name, k]));
  if (keys.some((k) => k.source === "unreadable")) return "unreadable";
  const needed = spec.keys.filter((k) => !k.optional).map((k) => by.get(k.name)?.source ?? "none");
  if (needed.every((s) => s === "env")) return "env";
  if (needed.every((s) => s !== "none")) return "stored";
  if (spec.keys.some((k) => (by.get(k.name)?.source ?? "none") !== "none")) return "partial";
  return "none";
}

const GROUP_MARK: Record<GroupState, string> = {
  env: kindMark("Set in Cloudflare", "good", 12, "Set as Worker secrets or vars. Change them in Cloudflare."),
  stored: kindMark("Set here", "good", 12, "Saved in this panel, encrypted with TROV_KEK."),
  unreadable: kindMark("Can't be read", "warn", 12, "A saved key no longer opens with TROV_KEK, so it is not used. Paste it again."),
  partial: kindMark("Incomplete", "warn", 12, "Some of the keys this needs are missing, so it is off."),
  none: kindMark("Not set", "waiting", 12, "Off until its keys are set."),
};

const day = (iso: string): string => iso.slice(0, 10);

function field(group: InstanceKeyGroup, spec: InstanceKeySpec, k: InstanceKeyDTO | undefined, ui: KeysUi, off: boolean, readOnly: boolean): string {
  const id = `plat-key-${spec.name}`;
  const label = `<label for="${attr(id)}" style="${O_LABEL}">${esc(spec.label)}${spec.optional ? ` <span style="font-weight:400">(optional)</span>` : ""}</label>`;
  const name = `<div style="${QUIET};margin-top:2px">${code(spec.name)}</div>`;
  if (k?.source === "env") {
    return `<div class="cnpy-org-field" data-ikey="${attr(spec.name)}" data-ikey-source="env">
      <div style="${O_LABEL}">${esc(spec.label)}</div>${name}
      <div style="font-size:13px;color:var(--fg);margin-top:6px">Set in Cloudflare</div>
      <div style="${O_HELP}">A Worker secret or var always wins, so it can't be changed here. Change it with wrangler or in the Cloudflare dashboard.</div>
    </div>`;
  }
  const unreadable = k?.source === "unreadable";
  if (readOnly) {
    const words = k?.source === "stored" ? `Set here${k.hint ? ` (ends in ${esc(k.hint)})` : ""}` : unreadable ? "Saved, but can't be read" : "Not set";
    return `<div class="cnpy-org-field" data-ikey="${attr(spec.name)}" data-ikey-source="${attr(k?.source ?? "none")}">
      <div style="${O_LABEL}">${esc(spec.label)}</div>${name}
      <div style="font-size:13px;color:var(--fg);margin-top:6px">${words}</div>
    </div>`;
  }
  const err = ui.error && ui.error.group === group && ui.error.field === spec.name ? ui.error.message : null;
  const saved = k?.source === "stored";
  const placeholder = saved ? (k.hint ? `Saved (ends in ${k.hint}). Paste a new value to replace it` : "Saved. Paste a new value to replace it")
    : unreadable ? "Paste it again" : "Paste it here";
  const common = `id="${attr(id)}" data-ikey-input="${attr(spec.name)}" data-act="platKeyInput" data-arg="${attr(`${group}:${spec.name}`)}" data-field="platKey:${attr(spec.name)}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true"${off ? " disabled" : ""}${err ? ` aria-invalid="true" aria-describedby="${attr(id)}-e"` : ""} placeholder="${attr(placeholder)}" class="cnpy-input"`;
  const style = `${O_FIELD};margin-top:7px;font-family:var(--code);font-size:12.5px;${err ? "border-color:var(--red);" : ""}`;
  const control = spec.multiline
    ? `<textarea ${common} rows="4" style="${style};height:auto;min-height:84px;padding:8px 11px;resize:vertical;line-height:1.45"></textarea>`
    : `<input ${common} type="${spec.secret ? "password" : "text"}" style="${style}" />`;
  const meta = unreadable
    ? `<div data-ikey-unreadable style="${O_HELP}">This saved key can't be opened with the current ${code("TROV_KEK")}, so it isn't used. Paste it again.</div>`
    : saved && k.updated_at ? `<div style="${O_HELP}">Saved${k.updated_by ? ` by @${esc(k.updated_by)}` : ""} on ${esc(day(k.updated_at))}.</div>` : "";
  return `<div class="cnpy-org-field" data-ikey="${attr(spec.name)}" data-ikey-source="${saved ? "stored" : unreadable ? "unreadable" : "none"}">
      ${label}${name}
      ${anchoredField(control, err ? fieldError(`${id}-e`, err) : "")}
      ${meta}
    </div>`;
}

function mailNote(d: InstanceKeysDTO): string {
  if (d.mailModeVar === null) return `<div style="${QUIET};margin-top:10px">Saving a Resend key here turns sending on. ${code("MAIL_FROM")} must be an address on a domain you verified with Resend.</div>`;
  if (d.mailModeVar === "resend") return "";
  return `<div style="${QUIET};margin-top:10px">${code("NOTIFICATIONS_MODE")} is ${code(d.mailModeVar)} in your Worker vars, so no mail is sent. Set it to ${code("resend")} or empty it to send.</div>`;
}

function group(spec: InstanceKeyGroupSpec, d: InstanceKeysDTO, ui: KeysUi): string {
  const keys = d.groups.find((g) => g.id === spec.id)?.keys ?? [];
  const by = new Map(keys.map((k) => [k.name, k]));
  const state = groupState(spec, keys);
  const readOnly = d.write.blocked === "not_operator";
  const editable = !readOnly && spec.keys.some((k) => by.get(k.name)?.source !== "env");
  const anyStored = keys.some((k) => k.source === "stored" || k.source === "unreadable");
  const busy = ui.busy === spec.id;
  const off = !d.available || !d.write.allowed || busy || ui.busy !== null;
  const formErr = ui.error && ui.error.group === spec.id && ui.error.field === null ? `<div role="alert" style="font-size:12.5px;color:var(--red);margin-top:10px">${esc(ui.error.message)}</div>` : "";
  const actions = editable
    ? `<div style="display:flex;align-items:center;gap:10px;margin-top:14px;flex-wrap:wrap">
        ${accentBtn(busy ? "Saving…" : "Save", "platKeySave", { arg: spec.id, field: `platKeySave:${spec.id}`, disabled: off || !ui.typed[spec.id], busy })}
        ${anyStored ? dangerLink("Clear", "platKeyClearArm", { arg: spec.id, field: `platKeyClear:${spec.id}`, disabled: ui.busy !== null || !d.write.allowed }) : ""}
      </div>`
    : "";
  return `<section data-ikey-group="${attr(spec.id)}" data-ikey-state="${state}" aria-labelledby="plat-keys-${attr(spec.id)}-t" style="padding:16px 20px;border-bottom:1px solid var(--border);margin-bottom:-1px">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <h3 id="plat-keys-${attr(spec.id)}-t" style="margin:0;font-size:13.5px;font-weight:600;color:var(--fg)">${esc(spec.title)}</h3>
      ${GROUP_MARK[state]}
    </div>
    <div style="${QUIET};margin-top:3px">${esc(spec.blurb)}</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px 18px;margin-top:12px">
      ${spec.keys.map((k) => field(spec.id, k, by.get(k.name), ui, off, readOnly)).join("")}
    </div>
    ${spec.id === "mail" ? mailNote(d) : ""}
    ${formErr}${actions}
  </section>`;
}

/** The Keys section of Platform › Instance. */
export function keysSection(ui: KeysUi): string {
  const head = orgHead("Keys", "", null, "plat-keys-h");
  const lead = `<p style="${QUIET};margin:4px 0 12px">Optional keys you can paste here instead of setting Worker secrets. A key set in Cloudflare always wins. Saved keys are encrypted with ${code("TROV_KEK")} and are never shown again, here or anywhere.</p>`;
  const d = ui.list.data;
  if (!d) {
    const body = ui.list.status === "error"
      ? `<div role="alert" style="font-size:13px;color:var(--fg-70);padding:10px 0">Couldn't load the keys. <button type="button" data-act="platKeysReload" class="cnpy-mutelink" style="padding:0;font-size:13px;font-weight:500;color:var(--accent)">Try again</button></div>`
      : skRows("plat-keys", "Loading the keys…", 5, { trail: 120, pad: "14px 0" });
    return `<div data-instance-keys style="margin-top:28px">${head}${lead}${body}</div>`;
  }
  const kek = d.available ? "" : `<div role="status" style="font-size:13px;color:var(--fg-70);margin-bottom:12px">${kindMark("TROV_KEK missing", "warn", 12, "Keys are stored encrypted with TROV_KEK.")} Set the ${code("TROV_KEK")} secret first: nothing can be saved here without it.</div>`;
  const who = d.write.blocked === "not_operator"
    ? `<div role="status" data-ikeys-readonly style="font-size:13px;color:var(--fg-70);margin-bottom:12px">Read-only: only an operator listed in ${code("TROV_ADMINS")} can change these keys, since they decide where the instance's mail, GitHub App and sign-in go.</div>`
    : d.write.blocked === "sign_in_again"
      ? `<div role="status" data-ikeys-signin style="font-size:13px;color:var(--fg-70);margin-bottom:12px">Changing keys needs a sign-in from the last ${INSTANCE_KEYS_FRESH_SIGNIN_MINUTES} minutes. Sign out and sign in again, then come back here.</div>`
      : "";
  const stale = d.groups.flatMap((g) => g.keys).filter((k) => k.rewrap).length;
  const rewrap = stale && d.write.allowed
    ? `<div role="status" data-ikeys-rewrap style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:13px;color:var(--fg-70);margin-bottom:12px">
        <span>${kindMark("Old key", "warn", 12, "Encrypted with TROV_KEK_PREVIOUS: it stops opening when that secret is removed.")} ${stale === 1 ? "1 saved key is" : `${stale} saved keys are`} still encrypted with ${code("TROV_KEK_PREVIOUS")}. Re-encrypt before you remove that secret.</span>
        ${quietBtn(ui.rewrapBusy ? "Re-encrypting…" : "Re-encrypt", "platKeysRewrap", { field: "platKeysRewrap", disabled: ui.rewrapBusy || ui.busy !== null, busy: ui.rewrapBusy })}
      </div>${ui.rewrapError ? `<div role="alert" style="font-size:12.5px;color:var(--red);margin:-6px 0 12px">${esc(ui.rewrapError)}</div>` : ""}`
    : stale ? `<div role="status" data-ikeys-rewrap style="font-size:13px;color:var(--fg-70);margin-bottom:12px">${kindMark("Old key", "warn", 12, "Encrypted with TROV_KEK_PREVIOUS: it stops opening when that secret is removed.")} ${stale === 1 ? "1 saved key is" : `${stale} saved keys are`} still encrypted with ${code("TROV_KEK_PREVIOUS")}.</div>` : "";
  return `<div data-instance-keys style="margin-top:28px">${head}${lead}${kek}${who}${rewrap}<div${surface("overflow:hidden", { cls: "plat-table" })}>${INSTANCE_KEY_GROUP_SPECS.map((g) => group(g, d, ui)).join("")}</div></div>`;
}

/** What clearing a group's saved keys stops, unless Cloudflare sets them. */
const CLEAR_EFFECT: Record<InstanceKeyGroup, string> = {
  ai: "AI summaries, briefs and Ask Trov stop until a key is set again.",
  mail: "Mail stops being sent until a key is set again.",
  github_app: "Organizations can no longer connect repositories through your GitHub App until it is set again.",
  github_signin: "People can no longer sign in with GitHub until it is set again.",
  google_signin: "People can no longer sign in with Google until it is set again.",
};

/** Clear's confirmation, when armed. */
export function keysDialog(ui: KeysUi): string {
  const spec = ui.clearArm ? INSTANCE_KEY_GROUP_SPECS.find((g) => g.id === ui.clearArm) : null;
  if (!spec) return "";
  return confirmModal({
    id: KEYS_CLEAR_ID, title: `Clear the saved ${spec.title} keys?`,
    body: `${CLEAR_EFFECT[spec.id]} Keys set in Cloudflare stay as they are.`,
    confirmLabel: "Clear", busyLabel: "Clearing…", confirmAct: "platKeyClearGo", cancelAct: "platKeyClearCancel", arg: spec.id,
    busy: ui.clearBusy, error: ui.clearError,
  });
}
