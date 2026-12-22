// Platform (superadmin) — the screens' controller: loads over /api/platform/*, and every
// `plat…` act. main.ts owns the app's one state object, the paint and the toast, so it hands
// those in (`createPlatform`) and forwards the acts; nothing here touches another screen's state.
// The views are platform.ts / platform-usage.ts (pure).

import {
  listPlatformOrgs, getPlatformOrg, createPlatformOrg, assignPlatformOrgAdmin, setPlatformOrgSuspended,
  listPlatformAdmins, grantPlatformAdmin, revokePlatformAdmin, listPlatformAudit, getPlatformUsage, getPlatformSandboxCosts, getPlatformInstance, getPlatformEmail, putPlatformEmail, getPlatformInstances,
  getPlatformOrgDeletion, deletePlatformOrg, getPlatformPersonDeletion, deletePlatformPerson,
  Unauthorized, ApiError,
} from "./api";
import { typedMatches } from "./confirm";
import { PERSON_DELETE_ID, initialDeleteUi } from "./deletion";
import { deletionFailure } from "./deletion-actions";
import type { AccountDeletionPreview, OrgDeletionPreview } from "@shared/deletion-core";
import {
  platTabs, shownPlatTab, ADMIN_KINDS, blankAddOrg, blankOwner, slugFromName, addOrgErrors, addOrgServerError, ownerServerError,
  adminError, adminTarget, assignmentSentence, lastSuperadminSentence, PLAT_ORG_DELETE_ID,
  type PlatState, type PlatTab, type AdminKind,
} from "./platform";
import { USAGE_WINDOWS, type UsageWindow } from "./platform-usage";
import { isSelfHosted } from "./instance";
import { SANDBOX_COST_WINDOWS, type SandboxCostWindow } from "@shared/sandbox-costs-core";
import { isPlanId } from "@shared/plans";
import { createAccess } from "./platform-access-actions";
import { createSupportTab } from "./platform-support-actions";
import { createKeysTab } from "./platform-keys-actions";

export interface PlatformHost {
  /** The live state (main.ts's single object). */
  state: { plat: PlatState; screen: string; view: string };
  mount: HTMLElement;
  rerender: () => void;
  flash: (msg: string, ms?: number) => void;
  /** A 401: back to sign-in. */
  unauth: (e: unknown) => void;
  /** Play the confirmation modal's exit, then run `then`. */
  confirmOut: (then: () => void) => void;
  /** Leave the area (not a superadmin after all). */
  leave: () => void;
  /** Read `GET /api/orgs` again — the ONE loader (main.ts `loadMyOrgs`), which also sets
   *  `plat.superadmin`. Resolves once it has (to null when the read failed). */
  reloadOrgs: () => Promise<unknown>;
}

const code = (e: unknown): string => (e instanceof ApiError ? e.message : "");

export function createPlatform(h: PlatformHost) {
  const s = (): PlatState => h.state.plat;
  const on = (): boolean => h.state.screen === "platform" || h.state.screen === "platformorg";
  /** A failed read or write that was a 401: back to sign-in, nothing else to do. */
  const readFailed = (e: unknown): boolean => {
    if (e instanceof Unauthorized) { h.unauth(e); return true; }
    return false;
  };
  const focus = (sel: string): void => { h.mount.querySelector<HTMLElement>(sel)?.focus(); };
  // Platform › Access and "Change plan" (platform-access-actions.ts): the grants, and an org's plan.
  const access = createAccess({
    state: h.state, mount: h.mount, rerender: h.rerender, flash: h.flash, unauth: h.unauth, confirmOut: h.confirmOut,
    orgChanged: (org) => {
      const q = s();
      if (q.detail.data?.org.slug === org.slug) q.detail = { status: "ok", data: { ...q.detail.data, org } };
      q.orgs = { status: q.orgs.status, data: q.orgs.data.map((o) => (o.slug === org.slug ? org : o)) };
      if (q.orgSlug === org.slug) loadDetail(org.slug); // its audit trail has a new row
      h.rerender();
    },
  });

  // Platform › Support (platform-support-actions.ts): the reports people send from the app and the site.
  const support = createSupportTab({ state: h.state, mount: h.mount, rerender: h.rerender, flash: h.flash, unauth: h.unauth });
  // Platform › Instance › Keys (platform-keys-actions.ts): the optional keys a superadmin pastes on a self-hosted instance.
  // A save or clear reads the status rows above again (`loadInstance`, hoisted).
  const keys = createKeysTab({ state: h.state, mount: h.mount, rerender: h.rerender, flash: h.flash, unauth: h.unauth, confirmOut: h.confirmOut, reloadStatus: () => loadInstance() });

  // Every read here is a REFRESH once its slice holds an answer: what is on screen stays (status
  // "ok", the same rows) and the fresh answer replaces it when it lands. Only a first read — or
  // one after a failure — says "loading". So switching tabs never blanks a tab that was loaded.
  function loadOrgs(): void {
    const p = s();
    p.orgs = { status: p.orgs.status === "ok" ? "ok" : "loading", data: p.orgs.data };
    listPlatformOrgs().then((rows) => { s().orgs = { status: "ok", data: rows }; h.rerender(); })
      .catch((e) => { if (readFailed(e)) return; s().orgs = { status: "error", data: s().orgs.data }; h.rerender(); });
  }
  let seq = 0;
  function loadDetail(slug: string): void {
    const p = s();
    const my = ++seq;
    const same = p.detail.data?.org.slug === slug;
    p.detail = same && p.detail.status === "ok" ? p.detail : { status: "loading", data: same ? p.detail.data : null };
    if (!same) { p.orgAudit = { status: "loading", data: [] }; p.owner = blankOwner(); }
    getPlatformOrg(slug).then((d) => { if (my !== seq) return; s().detail = { status: "ok", data: d }; h.rerender(); })
      .catch((e) => { if (readFailed(e) || my !== seq) return; s().detail = { status: "error", data: null }; h.rerender(); });
    listPlatformAudit(slug, 20).then((rows) => { if (my !== seq) return; s().orgAudit = { status: "ok", data: rows }; h.rerender(); })
      .catch((e) => { if (e instanceof Unauthorized || my !== seq) return; s().orgAudit = { status: "error", data: [] }; h.rerender(); });
  }
  let usageSeq = 0;
  /** `quiet` = a refresh of the window already shown (re-opening the tab): nothing dims. A new
   *  window keeps the old figures on screen, dimmed (`plat-busy`), until its own arrive. */
  function loadUsage(quiet = false): void {
    const p = s();
    const my = ++usageSeq;
    if (!(quiet && p.usage.status === "ok")) p.usage = { status: "loading", data: p.usage.data };
    getPlatformUsage(p.usageDays).then((u) => { if (my !== usageSeq) return; s().usage = { status: "ok", data: u }; h.rerender(); })
      .catch((e) => { if (readFailed(e) || my !== usageSeq) return; s().usage = { status: "error", data: null }; h.rerender(); });
  }
  /** Usage › Self-hosted copies: trov.dev only, never asked on a self-hosted copy. Its own read, so its failure is its own. */
  function loadInstances(): void {
    if (isSelfHosted()) return;
    const p = s();
    p.instances = { status: p.instances.status === "ok" ? "ok" : "loading", data: p.instances.data };
    getPlatformInstances().then((d) => { s().instances = { status: "ok", data: d }; h.rerender(); })
      .catch((e) => { if (readFailed(e)) return; s().instances = { status: "error", data: s().instances.data }; h.rerender(); });
  }
  let sbxSeq = 0;
  /** Platform › Sandboxes: `quiet` as for `loadUsage`. */
  function loadSandboxCosts(quiet = false): void {
    const p = s();
    const my = ++sbxSeq;
    if (!(quiet && p.sandboxCosts.status === "ok")) p.sandboxCosts = { status: "loading", data: p.sandboxCosts.data };
    getPlatformSandboxCosts(p.sandboxCostDays).then((c) => { if (my !== sbxSeq) return; s().sandboxCosts = { status: "ok", data: c }; h.rerender(); })
      .catch((e) => { if (readFailed(e) || my !== sbxSeq) return; s().sandboxCosts = { status: "error", data: null }; h.rerender(); });
  }
  /** Platform › Instance (self-hosted only): env read on the server, so a refresh is cheap and always fresh. */
  function loadInstance(): void {
    const p = s();
    p.instance = { status: p.instance.status === "ok" ? "ok" : "loading", data: p.instance.data };
    getPlatformInstance().then((d) => { s().instance = { status: "ok", data: d }; h.rerender(); })
      .catch((e) => { if (readFailed(e)) return; s().instance = { status: "error", data: s().instance.data }; h.rerender(); });
  }
  function loadEmail(): void {
    const p = s();
    p.email = { status: p.email.status === "ok" ? "ok" : "loading", data: p.email.data };
    getPlatformEmail().then((d) => { s().email = { status: "ok", data: d }; h.rerender(); })
      .catch((e) => { if (readFailed(e)) return; s().email = { status: "error", data: s().email.data }; h.rerender(); });
  }
  function loadAdmins(): void {
    const p = s();
    p.admins = { status: p.admins.status === "ok" ? "ok" : "loading", data: p.admins.data };
    listPlatformAdmins().then((rows) => { s().admins = { status: "ok", data: rows }; h.rerender(); })
      .catch((e) => { if (readFailed(e)) return; s().admins = { status: "error", data: s().admins.data }; h.rerender(); });
  }
  let auditSeq = 0;
  /** `quiet` as for `loadUsage`: re-opening the tab keeps its rows; a new org filter shows "loading". */
  function loadAudit(quiet = false): void {
    const p = s();
    const my = ++auditSeq;
    p.audit = quiet && p.audit.status === "ok" ? p.audit : { status: "loading", data: [] };
    listPlatformAudit(p.auditOrg, 100).then((rows) => { if (my !== auditSeq) return; s().audit = { status: "ok", data: rows }; h.rerender(); })
      .catch((e) => { if (readFailed(e) || my !== auditSeq) return; s().audit = { status: "error", data: [] }; h.rerender(); });
  }

  /** Load what the current Platform screen shows. Until the superadmin answer is in, it only
   *  paints (the screen says "Loading…"); `boot` calls back here when it lands. */
  function load(): void {
    const p = s();
    if (p.superadmin === false) { h.leave(); return; }
    if (p.superadmin === true) {
      p.tab = shownPlatTab(p.tab); // a link to a tab this instance does not show opens Organizations
      if (h.state.screen === "platformorg") { if (p.orgSlug) loadDetail(p.orgSlug); }
      else if (p.tab === "usage") { loadUsage(true); loadInstances(); }
      else if (p.tab === "sandboxes") loadSandboxCosts(true);
      else if (p.tab === "email") loadEmail();
      else if (p.tab === "admins") loadAdmins();
      else if (p.tab === "instance") { loadInstance(); keys.load(); }
      else if (p.tab === "access") access.load();
      else if (p.tab === "support") support.load();
      else if (p.tab === "audit") { loadAudit(true); if (p.orgs.status === "idle") loadOrgs(); }
      else loadOrgs();
      // The other tabs' first read rides along with the page's (as Org settings does: entering
      // loads every tab), so opening one finds its rows already there instead of "Loading…".
      if (h.state.screen === "platform") {
        if (p.orgs.status === "idle") loadOrgs();
        if (p.usage.status === "idle") loadUsage();
        if (p.instances.status === "idle") loadInstances();
        if (p.email.status === "idle") loadEmail();
        if (p.admins.status === "idle") loadAdmins();
        if (p.audit.status === "idle") loadAudit();
        if (p.access.grants.status === "idle") access.load();
        // …and Support's, which also carries the count of open reports the tab bar shows on every tab.
        if (p.support.list.status === "idle") support.loadList();
      }
    }
    h.rerender();
  }

  /** Is this person (still) a superadmin? Asked again after one is removed — it may have been
   *  themselves. The flag itself is set by main.ts's one `GET /api/orgs` loader. */
  function boot(): void {
    void h.reloadOrgs().then(() => {
      if (s().superadmin === null) s().superadmin = false;
      if (on()) { if (s().superadmin) load(); else h.leave(); } else h.rerender();
    });
  }

  function go(tab: PlatTab): void {
    const p = s();
    h.state.screen = "platform";
    p.tab = tab; p.orgSlug = null;
    p.support.reportId = null; p.support.actionError = null; // a tab opens on its list, never on the report last read
    p.suspendArm = null; p.revokeArm = null;
    p.access.revokeArm = null; p.access.plan = null; p.access.gift = null; p.access.giftEnd = null;
    p.orgDelete = initialDeleteUi<OrgDeletionPreview>(); p.personDelete = { ...p.personDelete, open: false };
    load();
  }
  function openOrg(slug: string): void {
    const p = s();
    p.add = null;
    h.state.screen = "platformorg";
    p.orgSlug = slug; p.suspendArm = null; p.ownerOpen = false; p.access.grant = null; p.access.plan = null; p.access.gift = null; p.access.giftEnd = null;
    p.orgDelete = initialDeleteUi<OrgDeletionPreview>();
    load();
    h.mount.querySelector<HTMLElement>("#cnpy-main")?.scrollTo(0, 0);
    if (h.state.view === "platform") window.scrollTo(0, 0); // the standalone page scrolls the window
  }
  function closeAdd(): void {
    const d = s().add;
    if (!d || d.busy) return;
    s().add = null;
    h.rerender();
    focus("[data-plat-add-trigger]");
  }

  function submitAdd(): void {
    const d = s().add;
    if (!d || d.busy || d.done) return;
    d.errors = addOrgErrors(d);
    if (d.errors.name || d.errors.slug || d.errors.admin) {
      h.rerender();
      focus(d.errors.name ? "#plat-add-name" : d.errors.slug ? "#plat-add-slug" : "#plat-add-admin");
      return;
    }
    d.busy = true; h.rerender();
    createPlatformOrg({ slug: d.slug, name: d.name.trim(), admin: adminTarget(d.adminKind, d.adminValue), plan: d.plan }).then((r) => {
      const cur = s().add;
      if (cur) { cur.busy = false; cur.done = { name: r.org.name, slug: r.org.slug, admin: r.admin }; }
      loadOrgs();
      h.rerender();
      focus("[data-plat-focus]");
    }).catch((e) => {
      if (readFailed(e)) return;
      const cur = s().add;
      if (!cur) return;
      cur.busy = false;
      cur.errors = addOrgServerError(code(e), cur);
      h.rerender();
      focus(cur.errors.slug ? "#plat-add-slug" : cur.errors.admin ? "#plat-add-admin" : "#plat-add-name");
    });
  }

  function submitOwner(): void {
    const p = s();
    const w = p.owner, slug = p.orgSlug;
    if (!slug || w.busy) return;
    const err = adminError(w.kind, w.value);
    if (err) { w.error = err; w.done = null; h.rerender(); return; }
    w.busy = true; w.error = null; w.done = null; h.rerender();
    assignPlatformOrgAdmin(slug, adminTarget(w.kind, w.value)).then((a) => {
      s().owner = { ...blankOwner(), kind: w.kind, done: a };
      h.flash(assignmentSentence(a, true), 4000);
      if (s().orgSlug === slug) loadDetail(slug);
    }).catch((e) => {
      if (readFailed(e)) return;
      const cur = s().owner;
      cur.busy = false; cur.error = ownerServerError(code(e), cur);
      h.rerender();
      focus("#plat-owner-input");
    });
  }

  function suspendGo(): void {
    const p = s();
    const slug = p.orgSlug, arm = p.suspendArm;
    if (!slug || !arm || p.suspendBusy) return;
    p.suspendBusy = true; h.rerender();
    setPlatformOrgSuspended(slug, arm === "suspend").then((org) => {
      const q = s();
      q.suspendBusy = false; q.suspendArm = null;
      if (q.detail.data?.org.slug === slug) q.detail = { status: "ok", data: { ...q.detail.data, org } };
      h.flash(arm === "suspend" ? `${org.name} is suspended. No data was deleted.` : `${org.name} is active again.`, 4000);
      if (s().orgSlug === slug) loadDetail(slug);
      loadOrgs();
    }).catch((e) => {
      if (readFailed(e)) return;
      const q = s();
      q.suspendBusy = false; q.suspendArm = null;
      h.flash(arm === "suspend" ? "The organization wasn't suspended. Try again." : "The organization wasn't unsuspended. Try again.", 4000);
    });
  }

  function grant(): void {
    const p = s();
    const handle = p.grantDraft.trim().replace(/^@/, "");
    if (!handle || p.grantBusy) return;
    p.grantBusy = true; p.grantError = null; h.rerender();
    grantPlatformAdmin(handle).then((rows) => {
      const q = s();
      q.grantBusy = false; q.grantDraft = ""; q.admins = { status: "ok", data: rows };
      h.flash(`@${handle} is now a superadmin.`, 4000);
    }).catch((e) => {
      if (readFailed(e)) return;
      const q = s();
      q.grantBusy = false;
      q.grantError = code(e) === "no_such_person" ? `No one has the handle @${handle}. Check the spelling; they need a Trov account first.` : "Superadmin wasn't granted. Try again.";
      h.rerender();
      focus("#plat-grant");
    });
  }
  function revokeGo(): void {
    const p = s();
    const handle = p.revokeArm;
    if (!handle || p.revokeBusy) return;
    p.revokeBusy = true; h.rerender();
    revokePlatformAdmin(handle).then((rows) => {
      const q = s();
      q.revokeBusy = false; q.revokeArm = null; q.admins = { status: "ok", data: rows };
      h.flash(`@${handle} is no longer a superadmin.`, 4000);
      // Removing yourself ends your own access: ask the server again, and leave if so.
      boot();
    }).catch((e) => {
      if (readFailed(e)) return;
      const q = s();
      q.revokeBusy = false; q.revokeArm = null;
      q.revokeError = code(e) === "last_superadmin" ? lastSuperadminSentence(handle)
        : code(e) === "not_found" ? `@${handle} is not a superadmin any more.` : `@${handle} wasn't removed. Try again.`;
      if (code(e) === "not_found") loadAdmins();
      h.rerender();
    });
  }
  // ── deletion (deletion.ts views; the same cores as the owner's and the person's own, src/deletion/) ──
  /** The org on screen: read what deleting it would do, then open the confirmation with its slug field focused. */
  function orgDeleteArm(): void {
    const p = s();
    const slug = p.orgSlug;
    if (!slug || p.orgDelete.open) return;
    p.orgDelete = { ...initialDeleteUi<OrgDeletionPreview>(), preview: { status: "loading", data: null } };
    getPlatformOrgDeletion(slug).then((preview) => {
      s().orgDelete = { ...s().orgDelete, preview: { status: "ok", data: preview }, open: true };
      h.rerender();
      focus(`#${PLAT_ORG_DELETE_ID}-typed`);
    }).catch((e) => {
      if (readFailed(e)) return;
      s().orgDelete = { ...s().orgDelete, preview: { status: "error", data: null }, error: deletionFailure(e) };
      h.rerender();
    });
  }
  function orgDeleteGo(): void {
    const d = s().orgDelete;
    const pv = d.preview.data;
    if (!d.open || d.busy || !pv || !pv.billing_ready || !typedMatches({ expected: pv.confirm, value: d.typed })) return;
    s().orgDelete = { ...d, busy: true, error: null };
    h.rerender();
    deletePlatformOrg(pv.org.slug, d.typed.trim()).then(() => {
      s().orgDelete = initialDeleteUi<OrgDeletionPreview>();
      h.flash(`${pv.org.name} was deleted.`, 5000);
      go("orgs");
      loadOrgs();
    }).catch((e) => {
      if (readFailed(e)) return;
      s().orgDelete = { ...s().orgDelete, busy: false, error: deletionFailure(e) };
      h.rerender();
    });
  }
  /** Admins › Delete a person's account: what deleting the typed handle's account would do. */
  function personCheck(): void {
    const p = s();
    const handle = p.personDraft.trim().replace(/^@/, "");
    if (!handle) return;
    p.personDelete = { ...initialDeleteUi<AccountDeletionPreview>(), preview: { status: "loading", data: null } };
    h.rerender();
    getPlatformPersonDeletion(handle).then((preview) => {
      s().personDelete = { ...s().personDelete, preview: { status: "ok", data: preview } };
      h.rerender();
    }).catch((e) => {
      if (readFailed(e)) return;
      s().personDelete = { ...s().personDelete, preview: { status: "error", data: null }, error: deletionFailure(e) };
      h.rerender();
    });
  }
  function personDeleteGo(): void {
    const d = s().personDelete;
    const pv = d.preview.data;
    if (!d.open || d.busy || !pv || pv.blockers.length || !typedMatches({ expected: pv.confirm, value: d.typed })) return;
    s().personDelete = { ...d, busy: true, error: null };
    h.rerender();
    deletePlatformPerson(pv.handle, d.typed.trim()).then((r) => {
      const q = s();
      q.personDelete = initialDeleteUi<AccountDeletionPreview>();
      q.personDraft = "";
      h.flash(`@${pv.handle}'s account was deleted${r.orgs_deleted.length ? `, with ${r.orgs_deleted.length === 1 ? "the organization" : `${r.orgs_deleted.length} organizations`} only they were in` : ""}.`, 5000);
      loadOrgs();
      loadAudit();
      h.rerender();
    }).catch((e) => {
      if (readFailed(e)) return;
      s().personDelete = { ...s().personDelete, busy: false, error: deletionFailure(e) };
      h.rerender();
    });
  }

  /** Every `plat…` act. */
  function act(name: string, arg: string | null, value: string | null): void {
    const p = s();
    if (p.superadmin !== true) return;
    if (access.act(name, arg, value)) return;
    if (support.act(name, arg, value)) return;
    if (keys.act(name, arg, value)) return;
    switch (name) {
      case "platGo": go("orgs"); return;
      case "platTab": if ((platTabs() as readonly string[]).includes(arg ?? "")) go(arg as PlatTab); return;
      case "platReload": load(); return;
      case "platOpenOrg": if (arg) openOrg(arg); return;

      case "platAddOpen": p.add = blankAddOrg(); h.rerender(); focus("#plat-add-name"); return;
      case "platAddClose": closeAdd(); return;
      case "platAddName":
        if (!p.add) return;
        p.add.name = value ?? "";
        if (!p.add.slugTouched) { p.add.slug = slugFromName(p.add.name); delete p.add.errors.slug; }
        delete p.add.errors.name; delete p.add.errors.form;
        break;
      case "platAddSlug":
        if (!p.add) return;
        p.add.slug = (value ?? "").toLowerCase().replace(/\s+/g, "-");
        p.add.slugTouched = p.add.slug !== "";
        delete p.add.errors.slug; delete p.add.errors.form;
        break;
      case "platAddKind":
        if (!p.add || !(ADMIN_KINDS as readonly string[]).includes(arg ?? "")) return;
        p.add.adminKind = arg as AdminKind; p.add.adminValue = ""; delete p.add.errors.admin;
        h.rerender(); focus("#plat-add-admin");
        return;
      case "platAddAdmin":
        if (!p.add) return;
        p.add.adminValue = value ?? ""; delete p.add.errors.admin; delete p.add.errors.form;
        break;
      case "platAddPlan": if (p.add && isPlanId(value)) p.add.plan = value; break;
      case "platAddSubmit": submitAdd(); return;

      case "platOwnerKind":
        if (!(ADMIN_KINDS as readonly string[]).includes(arg ?? "")) return;
        p.owner = { ...blankOwner(), kind: arg as AdminKind };
        break;
      case "platOwnerToggle": p.ownerOpen = !p.ownerOpen; if (!p.ownerOpen) p.owner = blankOwner(); h.rerender(); if (p.ownerOpen) focus("#plat-owner-input"); return;
      case "platOwnerValue": p.owner.value = value ?? ""; p.owner.error = null; p.owner.done = null; break;
      case "platOwnerSubmit": submitOwner(); return;

      case "platSuspendArm": if (arg === "suspend" || arg === "unsuspend") p.suspendArm = arg; break;
      case "platSuspendCancel":
        if (p.suspendBusy || !p.suspendArm) return;
        h.confirmOut(() => { s().suspendArm = null; h.rerender(); focus("[data-confirm-trigger]"); });
        return;
      case "platSuspendGo": suspendGo(); return;

      case "platOrgDelArm": orgDeleteArm(); return;
      case "platOrgDelCancel":
        if (!p.orgDelete.open || p.orgDelete.busy) return;
        h.confirmOut(() => { s().orgDelete = initialDeleteUi<OrgDeletionPreview>(); h.rerender(); focus(`[aria-controls="${PLAT_ORG_DELETE_ID}"]`); });
        return;
      case "platOrgDelTyped": p.orgDelete = { ...p.orgDelete, typed: value ?? "" }; break;
      case "platOrgDelGo": orgDeleteGo(); return;

      case "platPersonDraft": p.personDraft = value ?? ""; break;
      case "platPersonCheck": personCheck(); return;
      case "platPersonDelArm":
        if (!p.personDelete.preview.data || p.personDelete.preview.data.blockers.length) return;
        p.personDelete = { ...p.personDelete, open: true, typed: "", error: null };
        h.rerender();
        focus(`#${PERSON_DELETE_ID}-typed`);
        return;
      case "platPersonDelCancel":
        if (!p.personDelete.open || p.personDelete.busy) return;
        h.confirmOut(() => { s().personDelete = { ...s().personDelete, open: false, typed: "", error: null }; h.rerender(); focus(`[aria-controls="${PERSON_DELETE_ID}"]`); });
        return;
      case "platPersonDelTyped": p.personDelete = { ...p.personDelete, typed: value ?? "" }; break;
      case "platPersonDelGo": personDeleteGo(); return;

      case "platDigests": {
        if (!p.email.data || p.emailBusy) return;
        const on = !p.email.data.digests;
        p.emailBusy = true; h.rerender();
        putPlatformEmail(on)
          .then((d) => { s().email = { status: "ok", data: d }; h.flash(d.digests ? "Digests can be sent again" : "All email digests are stopped"); })
          .catch((e) => { if (readFailed(e)) return; h.flash("Could not change it. Try again."); })
          .finally(() => { s().emailBusy = false; h.rerender(); });
        return;
      }
      case "platUsageDays": {
        const d = Number(arg);
        if (!(USAGE_WINDOWS as readonly number[]).includes(d)) return;
        p.usageDays = d as UsageWindow;
        loadUsage();
        break;
      }
      case "platUsageToggle": p.usageOpen = p.usageOpen === arg ? null : arg; break;
      case "platSbxDays": {
        const d = Number(arg);
        if (!(SANDBOX_COST_WINDOWS as readonly number[]).includes(d)) return;
        p.sandboxCostDays = d as SandboxCostWindow;
        loadSandboxCosts();
        break;
      }

      case "platGrantDraft": p.grantDraft = value ?? ""; p.grantError = null; break;
      case "platGrantSubmit": grant(); return;
      case "platRevokeArm": if (arg) { p.revokeArm = arg; p.revokeError = null; } break;
      case "platRevokeCancel": {
        if (p.revokeBusy || !p.revokeArm) return;
        const who = p.revokeArm;
        h.confirmOut(() => { s().revokeArm = null; h.rerender(); focus(`[data-field="platRevoke:${who}"]`); });
        return;
      }
      case "platRevokeGo": revokeGo(); return;

      case "platAuditOrg": p.auditOrg = value ?? ""; loadAudit(); break;
      default: return;
    }
    h.rerender();
  }

  // The add dialog's keyboard: Escape closes it, Tab stays inside it.
  document.addEventListener("keydown", (e) => {
    if ((h.state.view !== "app" && h.state.view !== "platform") || !s().add) return;
    if (h.mount.querySelector("[data-dd-pop]")) return; // an open dropdown (the plan) owns the keyboard
    const dlg = h.mount.querySelector<HTMLElement>("[data-plat-dialog]");
    if (!dlg) return;
    if (e.key === "Escape") { e.preventDefault(); closeAdd(); return; }
    if (e.key !== "Tab") return;
    const items = Array.from(dlg.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])"));
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const last = items.length - 1;
    if (at < 0 || (e.shiftKey && at === 0) || (!e.shiftKey && at === last)) {
      e.preventDefault();
      items[e.shiftKey ? last : 0].focus();
    }
  });

  return { boot, load, act, afterPaint: keys.afterPaint };
}
