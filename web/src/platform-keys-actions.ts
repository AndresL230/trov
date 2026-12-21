// Platform › Instance › Keys: the section's controller (platform-actions.ts forwards its `platKey…` acts and calls
// `afterPaint`). The view is platform-keys.ts (pure).
//
// What was typed is held HERE, in this closure, keyed by Worker name, never in the state object: a paint replaces the
// fields, and `afterPaint` puts each draft back into its live element. A draft is dropped once it is saved, and every
// draft when the section is left. Nothing typed is ever sent anywhere but the save it was typed for.
import { OrgApiError, Unauthorized, clearPlatformInstanceKeys, getPlatformInstanceKeys, savePlatformInstanceKeys } from "./api";
import { INSTANCE_KEY_GROUPS, instanceKeyGroupSpec, type InstanceKeyGroup } from "@shared/instance-keys-core";
import type { KeysUi } from "./platform-keys";

export interface KeysHost {
  state: { plat: { keys: KeysUi; tab: string }; screen: string; view: string };
  mount: HTMLElement;
  rerender: () => void;
  flash: (msg: string, ms?: number) => void;
  unauth: (e: unknown) => void;
  confirmOut: (then: () => void) => void;
  /** Read the status rows above again (a saved key changes what they say). */
  reloadStatus: () => void;
}

const isGroup = (v: string | null): v is InstanceKeyGroup => (INSTANCE_KEY_GROUPS as readonly string[]).includes(v ?? "");

export function createKeysTab(h: KeysHost) {
  const s = (): KeysUi => h.state.plat.keys;
  const drafts = new Map<string, string>();
  const gone = (e: unknown): boolean => { if (e instanceof Unauthorized) { h.unauth(e); return true; } return false; };
  const onSection = (): boolean => h.state.screen === "platform" && h.state.plat.tab === "instance";

  const groupTyped = (g: InstanceKeyGroup): boolean => (instanceKeyGroupSpec(g)?.keys ?? []).some((k) => (drafts.get(k.name) ?? "").trim() !== "");
  /** Forget what was typed for `names` (or everything), in the closure and in the live fields. */
  function drop(names?: readonly string[]): void {
    for (const n of names ?? [...drafts.keys()]) {
      drafts.delete(n);
      const el = h.mount.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-ikey-input="${n}"]`);
      if (el) el.value = "";
    }
    for (const g of INSTANCE_KEY_GROUPS) s().typed[g] = groupTyped(g);
  }

  let seq = 0;
  function load(): void {
    const k = s();
    const my = ++seq;
    k.list = { status: k.list.status === "ok" ? "ok" : "loading", data: k.list.data };
    getPlatformInstanceKeys().then((d) => { if (my !== seq) return; s().list = { status: "ok", data: d }; h.rerender(); })
      .catch((e) => { if (gone(e) || my !== seq) return; s().list = { status: "error", data: s().list.data }; h.rerender(); });
  }

  function save(group: InstanceKeyGroup): void {
    const k = s();
    const spec = instanceKeyGroupSpec(group);
    if (!spec || k.busy) return;
    const values: Record<string, string> = {};
    for (const key of spec.keys) { const v = drafts.get(key.name) ?? ""; if (v.trim()) values[key.name] = v; }
    if (!Object.keys(values).length) return;
    k.busy = group; k.error = null; h.rerender();
    savePlatformInstanceKeys(group, values).then((r) => {
      const q = s();
      q.busy = null; q.list = { status: "ok", data: r.keys };
      drop(Object.keys(values));
      h.flash(`${spec.title}: saved.`, 3000);
      h.reloadStatus();
      h.rerender();
    }).catch((e) => {
      if (gone(e)) return;
      const q = s();
      q.busy = null;
      const err = e instanceof OrgApiError ? e : null;
      const field = err?.field && spec.keys.some((x) => x.name === err.field) ? err.field : null;
      q.error = {
        group, field,
        message: err?.message === "secrets_unavailable" ? "Set the TROV_KEK secret first: keys are stored encrypted with it."
          : err?.detail ?? "That didn't save. Try again.",
      };
      if (err?.message === "set_in_cloudflare") load();
      h.rerender();
    });
  }

  function clearGo(): void {
    const k = s();
    const group = k.clearArm;
    if (!group || k.clearBusy) return;
    const spec = instanceKeyGroupSpec(group);
    k.clearBusy = true; k.clearError = null; h.rerender();
    clearPlatformInstanceKeys(group).then((r) => {
      const q = s();
      q.list = { status: "ok", data: r.keys };
      h.confirmOut(() => { const z = s(); z.clearBusy = false; z.clearArm = null; h.rerender(); });
      h.flash(`${spec?.title ?? "Keys"}: cleared.`, 3000);
      h.reloadStatus();
    }).catch((e) => {
      if (gone(e)) return;
      const q = s();
      q.clearBusy = false;
      const err = e instanceof OrgApiError ? e : null;
      q.clearError = err?.message === "not_configured" ? "Nothing is saved here for it any more." : err?.detail ?? "That didn't clear. Try again.";
      if (err?.message === "not_configured") load();
      h.rerender();
    });
  }

  /** A `platKey…` act; false when it is not one of this section's. */
  function act(name: string, arg: string | null, value: string | null): boolean {
    const k = s();
    switch (name) {
      case "platKeysReload": load(); return true;
      case "platKeyInput": {
        const [group, key] = (arg ?? "").split(":");
        if (!isGroup(group) || !key) return true;
        drafts.set(key, value ?? "");
        const was = !!k.typed[group];
        k.typed[group] = groupTyped(group);
        const hadErr = k.error?.group === group && (k.error.field === key || k.error.field === null);
        if (hadErr) k.error = null;
        if (was !== k.typed[group] || hadErr) h.rerender();
        return true;
      }
      case "platKeySave": if (isGroup(arg)) save(arg); return true;
      case "platKeyClearArm": if (isGroup(arg) && !k.busy) { k.clearArm = arg; k.clearError = null; h.rerender(); } return true;
      case "platKeyClearCancel":
        if (k.clearBusy) return true;
        h.confirmOut(() => {
          const armed = s().clearArm;
          s().clearArm = null; s().clearError = null; h.rerender();
          if (armed) h.mount.querySelector<HTMLElement>(`[data-field="platKeyClear:${armed}"]`)?.focus();
        });
        return true;
      case "platKeyClearGo": clearGo(); return true;
      default: return false;
    }
  }

  /** After each paint: what was typed back into its field; everything typed forgotten once the section is gone. */
  function afterPaint(): void {
    if (!onSection()) { if (drafts.size) drop(); return; }
    for (const [n, v] of drafts) {
      const el = h.mount.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-ikey-input="${n}"]`);
      if (el && el.value !== v) el.value = v;
    }
  }

  return { load, act, afterPaint };
}
