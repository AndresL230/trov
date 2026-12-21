// Platform — the SUPERADMIN's screens (docs/history/canopy-multitenancy.md §5.4), over /api/platform/*.
// One page with a tab bar (the Repo / Org settings idiom):
//   ORGANIZATIONS — every org with its status, owners, members, invites; "Add organization"
//                   (a modal: name, slug, the org admin) and, behind a row, the org's DETAIL
//                   (suspend / unsuspend, members, invites, add another owner, usage, audit).
//   ACCESS        — platform-access.ts: who has been GRANTED an organization of their own (the
//                   one way anyone but a superadmin creates one), and an org's plan.
//   USAGE         — platform-usage.ts.
//   SANDBOXES     — platform-sandboxes.ts: what sandboxes cost (Daytona's bill, read hourly).
//   SUPPORT       — platform-support.ts: the bug reports and messages people send (app and site), with a
//                   count of the open ones on the tab; one report at `#platform/support/<id>`.
//   ADMINS        — the superadmins (grant / remove).
//   AUDIT         — recent administration entries, filterable by org.
// The area exists only for a superadmin (`PlatState.superadmin`, read from GET /api/orgs);
// a superadmin is NOT a member of the orgs listed and sees sizes and counts, never content.
//
// On someone's own instance (instance.ts `isSelfHosted`) the area is called INSTANCE and opens on STATUS
// (platform-status.ts): what is configured, how the background work is doing, what the build is. There it has no
// Access tab, no plan picker and no gifts (no plan applies), an organization's Plan section is its Limits, and
// Admins reads "People and admins". trov.dev's Platform is unchanged.
//
// Purely presentational: state in, markup out. Interactions dispatch `plat…` acts, which
// main.ts hands to platform-actions.ts.

import {
  ORG_NAME_MAX,
  type PlatformOrgRow, type PlatformAuditRow, type AdminAssignment, type OrgRole, type OrgInvite,
} from "@shared/orgs";
import { esc, attr, relTime, surface } from "./ui";
import { kindMark } from "./marks";
import { orgTile } from "./org-logo";
import { tabBar, tabPanelAttrs } from "./tabs";
import { segmented } from "./segmented";
import { confirmModal } from "./confirm";
import { accountDeleteModal, orgDeleteModal, personDeleteSection, PERSON_DELETE_ID } from "./deletion";

/** The Platform org page's Delete confirmation (deletion.ts `orgDeleteModal`, with Platform's acts). */
export const PLAT_ORG_DELETE_ID = "plat-org-delete-confirm";
import { usageView, orgUsageBlock } from "./platform-usage";
import { sandboxCostsView } from "./platform-sandboxes";
import { O_HEAD, tabLead, leadFlag, dangerLink, roleWord, YOU } from "./org-ui";
import { emptyLayout, skRows, skRowsShape, skKey } from "./skeleton";
// Plans and grants (shared/plans.ts): the Access tab, an org's Plan section, their dialogs.
import { PLANS } from "@shared/plans";
import { dropdown, dropdownMenu, initialDropdownUi, type DropdownUi } from "./dropdown";
import { accessTab, accessDialogs, orgPlanSection, planDropdown, planSourceWord, seatsCell } from "./platform-access";
// Support reports (shared/support-core.ts): the Support tab and its count.
import { supportTab, supportTabBadge, supportKindDropdown } from "./platform-support";
// The state, the add-organization rules, the address and the page's shell are platform-core.ts (in the
// app's first download: the boot, the hash routes and the org picker need them); this module is the
// lazy Platform chunk (platform-lazy.ts) and re-exports them unchanged.
export {
  PLAT_TABS, platTabs, shownPlatTab, homePlatTab, platformAreaName, platformAdminNoun, ADMIN_KINDS, blankAddOrg, blankOwner, initialPlat,
  slugFromName, slugError, nameError, adminError, adminTarget, addOrgErrors, addOrgServerError, ownerServerError,
  platformHeaderControls, platformCrumb, PLATFORM_PATH, isPlatformPath, platformPageShell,
  type PlatTab, type PlatSlice, type AdminKind, type AddOrgErrors, type AddOrgDraft, type OwnerDraft, type PlatState,
} from "./platform-core";
import {
  platTabs, shownPlatTab, platformPageShell, platformAreaName, platformAdminNoun, adminError, cleanHandle,
  type PlatTab, type AdminKind, type AddOrgDraft, type PlatState,
} from "./platform-core";
import { isSelfHosted } from "./instance";
import { statusTab } from "./platform-status";
const TAB_LABEL: Record<PlatTab, string> = { status: "Status", orgs: "Organizations", access: "Access", usage: "Usage", sandboxes: "Sandboxes", support: "Support", admins: "Admins", audit: "Audit" };
/** A tab's label here: Admins is "People and admins" on someone's own instance (it also holds Accounts). */
const tabLabel = (t: PlatTab): string => (t === "admins" && isSelfHosted() ? "People and admins" : TAB_LABEL[t]);


/** What naming an admin did, said plainly. `another` = an org that already had an owner. */
export function assignmentSentence(a: AdminAssignment, another = false): string {
  if (a.status === "owner") return `@${a.handle} is now ${another ? "an" : "the"} owner.`;
  return `Invited ${a.github_login ?? a.email ?? "them"} — they become ${another ? "an" : "the"} owner when they sign in and accept. ${a.email ? "Trov emailed them the invitation." : "No email is sent for a GitHub login: tell them it is waiting."}`;
}

/** What suspension does, exactly — the confirmation's body. */
export function suspendCopy(org: Pick<PlatformOrgRow, "name" | "member_count">, suspend: boolean): { title: string; body: string } {
  const who = org.member_count === 1 ? "Its 1 member loses" : `Its ${org.member_count} members lose`;
  return suspend
    ? { title: `Suspend ${org.name}?`, body: `${who} access right away, and its MCP tokens and connected apps stop working. No data is deleted, and you can unsuspend it at any time.` }
    : { title: `Unsuspend ${org.name}?`, body: "Its members get access again, and its MCP tokens and connected apps work again. Nothing else changes." };
}
export const lastSuperadminSentence = (handle: string): string =>
  `@${handle} is the only ${platformAdminNoun()}, so they can't be removed. Grant someone else first, then remove them.`;

// ── shared atoms ─────────────────────────────────────────────────────────────
const QUIET = "font-size:12px;color:var(--fg-40)";
const FIELD = "display:block;width:100%;box-sizing:border-box;height:38px;padding:0 12px;border:1px solid var(--border-strong);border-radius:9px;background:transparent;color:var(--fg);font-size:14px;font-family:var(--sans);outline:none";
// A field's label: the same sentence-case label as Org settings' fields (org-ui.ts `O_LABEL`).
const FIELD_LABEL = "display:block;font-family:var(--label);font-size:12px;font-weight:500;color:var(--fg-40);margin-bottom:8px";
const BTN = "height:38px;padding:0 16px;border-radius:8px;font-size:13px;font-weight:600;white-space:nowrap";
const OUTLINE = `${BTN};border:1px solid var(--border-strong);font-weight:500;color:var(--fg-70)`;
const ROW = "display:flex;align-items:center;gap:12px;padding:12px 20px;border-bottom:1px solid var(--border);margin-bottom:-1px";
const FRAME = "width:100%;max-width:1180px;margin:0 auto;padding:18px clamp(20px,2.6 * var(--vw),46px) 100px;box-sizing:border-box";
const PLUS = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>`;

/** An accent button that is inert (and says why it can't be pressed by being muted) until `on`. */
function goBtn(label: string, on: boolean, act: string, extra = ""): string {
  return `<button type="button" data-act="${attr(act)}"${on ? ` class="cnpy-accentbtn"` : " disabled"} style="${BTN};${on ? "border:1px solid transparent;background:var(--accent);color:var(--accent-fg);cursor:pointer" : "border:1px solid var(--border);background:transparent;color:var(--fg-40);cursor:default"}${extra}">${esc(label)}</button>`;
}
/** A section's heading — the same eyebrow as Org settings' (`.cnpy-sechead`): a count beside
 *  it, and a quiet aside (markup: a phrase, or a small action) at the right. */
const sectionHead = (title: string, aside = "", first = false, count: number | null = null): string =>
  `<div class="cnpy-sechead${first ? " is-first" : ""}"><h2 style="${O_HEAD};margin:0">${esc(title)}</h2>${count === null ? "" : `<span class="cnpy-badge" data-n="${count}">${count}</span>`}${aside ? `<span class="cnpy-sechead-a">${aside}</span>` : ""}</div>`;
/** A list with nothing in it: its heading and one sentence, then the rows it will hold, drawn
 *  empty (skeleton.ts `emptyLayout`). The action that adds the first one is the tab's lead button. */
const emptyCard = (title: string, sub: string, avatar = 0): string =>
  emptyLayout(`plat-${skKey(title)}`, { title, text: sub, sayStyle: "margin-bottom:4px", shapes: skRowsShape(2, { avatar: avatar || undefined, trail: 72 }) });
/** A tab's rows while its read is out (skeleton.ts); "Loading <what>…" stays for a screen reader. */
const loadingLine = (what: string, rows = 4, avatar = 0): string =>
  skRows(`plat-${skKey(what)}`, `Loading ${esc(what)}…`, rows, { avatar: avatar || undefined, trail: 72 });
const errorLine = (what: string): string =>
  `<div role="alert" style="font-size:13px;color:var(--fg-70);padding:10px 0">Couldn't load ${esc(what)}. <button type="button" data-act="platReload" class="cnpy-mutelink" style="padding:0;font-size:13px;font-weight:500;color:var(--accent)">Try again</button></div>`;
const fieldError = (id: string, msg: string | undefined | null): string =>
  msg ? `<div id="${attr(id)}" role="alert" style="font-size:12px;line-height:1.45;color:var(--red);margin-top:6px">${esc(msg)}</div>` : "";
const handleText = (h: string): string => `<span style="font-size:13px;font-weight:500;color:var(--fg-70)">@${esc(h)}</span>`;
const dateTitle = (iso: string | null): string => (iso ? ` title="${attr(new Date(iso).toLocaleString("en-US"))}"` : "");
const shortDate = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};
const orgStatus = (o: Pick<PlatformOrgRow, "status">): string =>
  o.status === "suspended" ? kindMark("Suspended", "stopped", 12, "Its members cannot open it until it is unsuspended.")
    : o.status === "archived" ? kindMark("Archived", "off", 12, "Its owner archived it: its members read it, nothing can be written, and no job runs for it. Only an owner can restore it.")
    : kindMark("Active", "good");
const roleBadge = (r: OrgRole): string => roleWord(r);

/** The standing note: what a superadmin is, and is not. */
export const NOT_A_MEMBER = "You are not a member of this organization. As superadmin you can manage it and see its sizes and counts, but you cannot open or read its content.";
/** The same note in the words of someone's own instance. */
const notAMember = (): string => (isSelfHosted() ? NOT_A_MEMBER.replace("As superadmin", "As an instance admin") : NOT_A_MEMBER);
const infoNote = (text: string): string =>
  `<div role="note" style="display:flex;align-items:flex-start;gap:8px;padding:12px 14px;border:1px solid var(--border);border-radius:9px;font-size:13px;line-height:1.5;color:var(--fg-55)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-40)" stroke-width="1.8" aria-hidden="true" style="flex:none;margin-top:2px"><circle cx="12" cy="12" r="9"></circle><path d="M12 8v5M12 16h.01"></path></svg><span>${esc(text)}</span></div>`;

/** The admin-kind switch + its one field, shared by the modal, "Add another owner" and "Grant an
 *  organization" (platform-access.ts — which passes its own `help`: a grantee is not made an owner). */
export function adminField(o: { segId: string; kindAct: string; valueAct: string; field: string; enter: string; kind: AdminKind; value: string; error: string | null | undefined; disabled: boolean; inputId: string; help?: Record<AdminKind, string>; ariaLabel?: string }): string {
  const meta: Record<AdminKind, { label: string; placeholder: string; help: string; type: string }> = {
    handle: { label: "Trov handle", placeholder: "maya", help: "Someone who already has a Trov account. They become an owner at once.", type: "text" },
    github: { label: "GitHub login", placeholder: "octocat", help: "They see the invite when they sign in with this GitHub account, and become an owner when they accept. No email is sent: tell them it is waiting.", type: "text" },
    email: { label: "Email address", placeholder: "name@example.com", help: "Trov emails them the invite. They become an owner when they sign in with this address and accept.", type: "email" },
  };
  const m = { ...meta[o.kind], ...(o.help ? { help: o.help[o.kind] } : {}) };
  const errId = `${o.inputId}-err`;
  return `${segmented({
      id: o.segId, ariaLabel: o.ariaLabel ?? "How to name the org admin", act: o.kindAct, value: o.kind, size: "sm", fill: true, inertOn: true,
      options: [{ value: "handle", label: "Existing person" }, { value: "github", label: "GitHub login" }, { value: "email", label: "Email" }],
    })}
    <label for="${attr(o.inputId)}" style="${FIELD_LABEL};margin-top:12px">${m.label}</label>
    <input id="${attr(o.inputId)}" type="${m.type}" data-act="${attr(o.valueAct)}" data-field="${attr(o.field)}" data-enter="${attr(o.enter)}" value="${attr(o.value)}" placeholder="${attr(m.placeholder)}" autocomplete="off" autocapitalize="off" spellcheck="false"${o.disabled ? " disabled" : ""}${o.error ? ` aria-invalid="true" aria-describedby="${attr(errId)}"` : ` aria-describedby="${attr(o.inputId)}-help"`} class="cnpy-input" style="${FIELD}${o.error ? ";border-color:var(--red)" : ""}" />
    ${o.error ? fieldError(errId, o.error) : `<div id="${attr(o.inputId)}-help" style="${QUIET};margin-top:6px;line-height:1.45">${m.help}</div>`}`;
}

// ── ORGANIZATIONS ────────────────────────────────────────────────────────────
function orgRow(o: PlatformOrgRow): string {
  const owners = o.owners.length
    ? o.owners.map((w) => `<span style="white-space:nowrap">${esc(w.name ?? w.handle)} <span style="color:var(--fg-40)">@${esc(w.handle)}</span></span>`).join(`<span style="color:var(--fg-40)">, </span>`)
    : `<span style="color:var(--amber)">No owner yet${o.pending_invites ? " — invite pending" : ""}</span>`;
  const cell = (label: string, inner: string, cls = "") => `<div class="plat-c${cls ? ` ${cls}` : ""}" style="min-width:0"><span class="plat-cl">${label}</span>${inner}</div>`;
  const n = (v: number) => `<span style="font-variant-numeric:tabular-nums;font-size:13px;font-weight:500;color:${v ? "var(--fg-70)" : "var(--fg-40)"}">${v}</span>`;
  const sus = o.status === "suspended";
  const noPlan = isSelfHosted(); // no plan applies there: every organization reads the same, so the column says nothing
  return `<button type="button" data-act="platOpenOrg" data-arg="${attr(o.slug)}" class="plat-row plat-orgs-grid${noPlan ? " is-noplan" : ""}${sus ? " is-suspended" : ""}" aria-label="${attr(`${o.name}${sus ? ", suspended" : ""} — open`)}" style="width:100%;text-align:left;padding:12px 20px;border-bottom:1px solid var(--border);margin-bottom:-1px">
    <div class="plat-c plat-c-name" style="min-width:0;display:flex;align-items:center;gap:10px">${orgTile(o.name, 28, o.logo_url)}<span style="min-width:0"><span style="display:block;font-size:14px;font-weight:600;color:${sus ? "var(--fg-55)" : "var(--fg)"};overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.name)}</span><span style="display:block;font-size:12px;color:var(--fg-40);overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span style="font-family:var(--code)">${esc(o.slug)}</span>${o.github_account ? ` &middot; <span data-plat-github title="Connected to GitHub through the Trov App on ${attr(o.github_account)}">GitHub App on ${esc(o.github_account)}</span>` : ""}</span></span></div>
    ${cell("Status", orgStatus(o))}
    ${noPlan ? "" : cell("Plan", o.plan ? `<span style="display:block;font-size:13px;font-weight:500;color:var(--fg-70);white-space:nowrap">${esc(PLANS[o.plan.plan].name)}</span><span title="Members and pending invitations, of the plan's seats; and whether the plan is paid for through Stripe or granted by Trov" style="display:block;font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums;color:var(--fg-40);overflow-wrap:anywhere">${esc(seatsCell(o.plan))} ${o.plan.entitlements.seats === 1 || (o.plan.entitlements.seats === null && o.plan.seats_used === 1) ? "seat" : "seats"} &middot; ${esc(planSourceWord(o.plan))}</span>` : `<span style="font-size:13px;color:var(--fg-40)">&mdash;</span>`)}
    ${cell("Owners", `<span style="display:block;font-size:13px;color:var(--fg-55);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${owners}</span>`, "plat-c-wide")}
    ${cell("Members", n(o.member_count))}
    ${cell("Invites", n(o.pending_invites))}
    ${cell("Created", `<span style="font-size:12px;color:var(--fg-40);white-space:nowrap"${dateTitle(o.created_at)}>${esc(shortDate(o.created_at))}</span>`)}
    ${cell("Last activity", `<span style="font-size:12px;color:var(--fg-40);white-space:nowrap"${dateTitle(o.last_activity_at)}>${o.last_activity_at ? esc(relTime(o.last_activity_at)) : "Never"}</span>`)}
  </button>`;
}

const ADD_ORG = `<button type="button" data-act="platAddOpen" data-plat-add-trigger class="cnpy-accentbtn" style="display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 12px;border-radius:8px;background:var(--accent);color:var(--accent-fg);font-size:13px;font-weight:600;white-space:nowrap">${PLUS}Add organization</button>`;

export function orgsTab(p: Pick<PlatState, "orgs">): string {
  if (p.orgs.status === "error" && !p.orgs.data.length) return errorLine("organizations");
  if (p.orgs.status !== "ok" && !p.orgs.data.length) return loadingLine("organizations", 5, 28);
  if (!p.orgs.data.length) {
    return `${tabLead("No organizations yet. Add the first one and name its admin; they take it from there.", ADD_ORG)}${emptyCard("No organizations yet", "An organization is a team's own Trov: its docs, tickets, roadmap and feed.")}`;
  }
  const suspended = p.orgs.data.filter((o) => o.status === "suspended").length;
  const ownerless = p.orgs.data.filter((o) => o.owners.length === 0).length;
  const n = p.orgs.data.length;
  return `${tabLead(`<strong>${n}</strong> ${n === 1 ? "organization" : "organizations"}${suspended ? ` &middot; ${leadFlag(`${suspended} suspended`)}` : ""}${ownerless ? ` &middot; ${leadFlag(`${ownerless} with no owner yet`, "amber")}` : ""}. Select one to manage it.`, ADD_ORG)}
    <div${surface("overflow:hidden", { cls: "plat-table" })}>
      <div class="plat-thead plat-orgs-grid${isSelfHosted() ? " is-noplan" : ""}" aria-hidden="true" style="padding:12px 20px 8px;border-bottom:1px solid var(--border)"><span>Organization</span><span>Status</span>${isSelfHosted() ? "" : "<span>Plan</span>"}<span>Owners</span><span>Members</span><span>Invites</span><span>Created</span><span>Last activity</span></div>
      ${p.orgs.data.map(orgRow).join("")}
    </div>`;
}

// ── one organization ─────────────────────────────────────────────────────────
function inviteRow(i: OrgInvite): string {
  return `<div style="${ROW};flex-wrap:wrap">
    <div style="flex:1;min-width:0;line-height:1.35"><div style="font-size:14px;font-weight:500;color:var(--fg-70);overflow-wrap:anywhere">${esc(i.github_login ?? i.email ?? "")}</div><div style="${QUIET}">${i.github_login ? "GitHub login" : "Email"} · invited ${esc(relTime(i.created_at))} by @${esc(i.invited_by)}${i.email ? ` · ${i.mail_status === "sent" ? "email sent" : i.mail_status === "failed" ? "email not sent" : "no email sent"}` : ""}</div></div>
    ${roleBadge(i.role)}${kindMark("Pending", "waiting", 12, "Invited, not accepted yet.")}
  </div>`;
}

export function auditList(rows: PlatformAuditRow[], showOrg: boolean): string {
  return `<div${surface("overflow:hidden")}>${rows.map((r) => {
    const detail = Object.entries(r.detail).filter(([, v]) => v !== null && v !== "" && typeof v !== "object").map(([k, v]) => `${k}: ${String(v)}`).join(" · ");
    return `<div class="plat-audit" style="padding:10px 20px;border-bottom:1px solid var(--border);margin-bottom:-1px">
      <span style="font-family:var(--code);font-size:12px;color:var(--fg);white-space:nowrap">${esc(r.action)}</span>
      <span style="min-width:0;font-size:13px;color:var(--fg-70);overflow-wrap:anywhere">${esc(r.target)}${detail ? ` <span style="color:var(--fg-40)">· ${esc(detail)}</span>` : ""}</span>
      ${showOrg ? `<span class="plat-au-org" style="font-family:var(--code);font-size:12px;color:var(--fg-55);white-space:nowrap">${r.org ? esc(r.org) : `<span style="color:var(--fg-40)">platform</span>`}</span>` : ""}
      <span class="plat-au-actor" style="font-size:12px;color:var(--fg-55);white-space:nowrap">@${esc(r.actor)}</span>
      <span class="plat-au-time" style="font-size:12px;color:var(--fg-40);white-space:nowrap"${dateTitle(r.at)}>${esc(relTime(r.at))}</span>
    </div>`;
  }).join("")}</div>`;
}

export function platformOrgView(p: PlatState): string {
  const gate = gateNotice(p);
  if (gate) return gate;
  const wrap = (inner: string) => `<div class="plat" data-screen-label="Platform organization" style="${FRAME}">${inner}</div>`;
  const d = p.detail.data && p.detail.data.org.slug === p.orgSlug ? p.detail.data : null;
  if (!d) {
    if (p.detail.status === "error") return wrap(`${errorLine("this organization")}<div style="${QUIET}">If it was renamed or removed, go back to the list.</div>`);
    return wrap(loadingLine("the organization"));
  }
  const o = d.org;
  const sus = o.status === "suspended";
  // Suspending is the page's one consequential act, and rare: it is text until pointed at.
  const action = sus
    ? `<button type="button" data-act="platSuspendArm" data-arg="unsuspend" data-confirm-trigger class="cnpy-outlinebtn" aria-haspopup="dialog" aria-expanded="${p.suspendArm === "unsuspend"}" aria-controls="plat-suspend-confirm" style="${OUTLINE};height:32px">Unsuspend</button>`
    : dangerLink("Suspend", "platSuspendArm", { arg: "suspend", label: `Suspend ${o.name}` }).replace("<button ", `<button data-confirm-trigger aria-expanded="${p.suspendArm === "suspend"}" aria-controls="plat-suspend-confirm" `);
  // Deleting it (deletion.ts): the same deletion its owner can do, with no membership needed — rarer still.
  const del = dangerLink("Delete…", "platOrgDelArm", { label: `Delete ${o.name}` }).replace("<button ", `<button data-confirm-trigger aria-expanded="${p.orgDelete.open}" aria-controls="${PLAT_ORG_DELETE_ID}" `);
  const pending = d.invites.filter((i) => i.status === "pending");
  const owners = d.members.filter((m) => m.role === "owner").length;
  // The head: who this is and its state, then its figures in one quiet line — the page's summary.
  const head = `<div${surface("padding:18px 20px")}>
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:14px;flex-wrap:wrap">
      <div style="min-width:0">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">${orgTile(o.name, 32, o.logo_url, 8)}<h2 style="margin:0;font-size:20px;font-weight:600;letter-spacing:-0.01em;overflow-wrap:anywhere">${esc(o.name)}</h2>${orgStatus(o)}</div>
        <div style="margin-top:4px;font-size:13px;color:var(--fg-55);line-height:1.5"><span style="font-family:var(--code);font-size:12px">${esc(o.slug)}</span> · <strong style="font-weight:600;color:var(--fg-70)">${d.members.length}</strong> ${d.members.length === 1 ? "member" : "members"}${owners === 0 ? ` · <span style="color:var(--amber);font-weight:500">no owner yet</span>` : ""}${pending.length ? ` · ${pending.length} pending ${pending.length === 1 ? "invite" : "invites"}` : ""} · created ${esc(shortDate(o.created_at))} by @${esc(o.created_by)}${o.last_activity_at ? ` · last activity ${esc(relTime(o.last_activity_at))}` : " · no activity yet"} · <span data-plat-github>${o.github_account ? `GitHub through the App on <strong style="font-weight:600;color:var(--fg-70)">${esc(o.github_account)}</strong>` : "GitHub not connected through the App"}</span></div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${action}${del}</div>
    </div>
    ${p.orgDelete.preview.status === "error" && !p.orgDelete.open ? `<div role="alert" style="margin-top:10px;font-size:13px;line-height:1.5;color:var(--red)">${esc(p.orgDelete.error ?? "Trov couldn't check what deleting it involves. Try again.")}</div>` : ""}
    ${sus ? `<div role="status" style="margin-top:14px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--red) 40%,transparent);background:color-mix(in srgb,var(--red) 8%,transparent);border-radius:9px;font-size:13px;line-height:1.5;color:var(--fg-70)">Suspended${o.suspended_at ? ` ${esc(relTime(o.suspended_at))}` : ""}${o.suspended_by ? ` by @${esc(o.suspended_by)}` : ""}. Members can't open it and its MCP tokens and connected apps don't work. No data was deleted.</div>` : ""}
    <div role="note" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);font-size:12px;line-height:1.5;color:var(--fg-40)">${esc(notAMember())}</div>
  </div>`;

  const w = p.owner;
  const canAdd = !w.busy && adminError(w.kind, w.value) === null;
  const ownerOpen = p.ownerOpen || w.busy || !!w.error || !!w.done || owners === 0;
  const ownerForm = ownerOpen ? `<div id="plat-owner-form"${surface("padding:16px 20px;margin-bottom:10px")}>
    <div style="max-width:520px">
      ${adminField({ segId: "plat-owner-kind", kindAct: "platOwnerKind", valueAct: "platOwnerValue", field: "platOwnerValue", enter: "platOwnerSubmit", kind: w.kind, value: w.value, error: w.error, disabled: w.busy, inputId: "plat-owner-input" })}
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:14px">
        ${goBtn(w.busy ? "Adding…" : "Add owner", canAdd, "platOwnerSubmit", ";height:32px")}
        ${w.done ? `<span role="status" style="font-size:13px;color:var(--fg-70)">${esc(assignmentSentence(w.done, true))}</span>` : ""}
      </div>
    </div>
  </div>` : "";
  const ownerToggle = `<button type="button" data-act="platOwnerToggle" data-field="platOwnerToggle" aria-expanded="${ownerOpen}" aria-controls="plat-owner-form" class="cnpy-mutelink" style="padding:0;font-size:12px;font-weight:500;color:var(--fg-55)">${ownerOpen ? "Close" : "Add an owner"}</button>`;

  // People: members and the invitations still out, in ONE list.
  const memberRows = d.members.map((m) => `<div style="${ROW}">
        <div style="flex:1;min-width:0;line-height:1.35"><div style="font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(m.name ?? m.handle)}</div><div style="display:flex;gap:8px;min-width:0;${QUIET}">${handleText(m.handle)}${m.title ? `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">· ${esc(m.title)}</span>` : ""}</div></div>
        <span class="plat-hide-sm" style="${QUIET};white-space:nowrap"${dateTitle(m.joined_at)}>joined ${esc(relTime(m.joined_at))}</span>
        ${roleBadge(m.role)}
      </div>`).join("");
  const people = d.members.length || pending.length
    ? `<div${surface("overflow:hidden")}>${memberRows}${pending.map(inviteRow).join("")}</div>`
    : emptyCard("No members yet", "The organization has no one in it until an invited owner signs in and accepts.");

  const audit = p.orgAudit.status === "error" ? errorLine("the audit entries")
    : p.orgAudit.status !== "ok" ? loadingLine("audit entries")
    : p.orgAudit.data.length ? auditList(p.orgAudit.data, false)
    : `<div style="${QUIET};padding:2px 0">No audit entries for this organization.</div>`;

  return wrap(`${head}
    ${o.plan ? `${sectionHead(isSelfHosted() ? "Limits" : "Plan")}${orgPlanSection(o, d.usage?.sizes.artifact_bytes ?? null)}` : ""}
    ${sectionHead("People", ownerToggle, false, d.members.length + pending.length)}${ownerForm}${people}
    ${sectionHead("Usage", "last 30 days")}${orgUsageBlock(d.usage, 30, d.summaries_enabled)}
    ${sectionHead("Recent audit entries")}${audit}`);
}

// ── ADMINS ───────────────────────────────────────────────────────────────────
export function adminsTab(p: PlatState, me: string | null): string {
  const n = p.admins.data.length;
  const noun = platformAdminNoun();
  const intro = tabLead(`${n ? `<strong>${n}</strong> ${n === 1 ? noun : `${noun}s`}. ` : ""}They add, suspend and delete organizations, ${isSelfHosted() ? "set their limits" : "grant them"}, see usage, and can delete an account; it is not a membership of any organization.`);
  const list = p.admins.status === "error" && !p.admins.data.length ? errorLine(`the ${noun}s`)
    : p.admins.status !== "ok" && !p.admins.data.length ? loadingLine(`${noun}s`)
    : `<div${surface("overflow:hidden")}>${p.admins.data.map((a) => `<div style="${ROW}">
        <div style="flex:1;min-width:0;line-height:1.35"><div style="font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.name ?? a.handle)}</div><div style="${QUIET};overflow-wrap:anywhere">${handleText(a.handle)} · granted ${esc(relTime(a.granted_at))} by @${esc(a.granted_by)}</div></div>
        ${me && a.handle.toLowerCase() === me.toLowerCase() ? YOU : ""}
        ${dangerLink("Remove", "platRevokeArm", { arg: a.handle, field: `platRevoke:${a.handle}`, label: `Remove @${a.handle} as ${noun}` }).replace("<button ", `<button${p.revokeArm === a.handle ? " data-confirm-trigger" : ""} `)}
      </div>`).join("")}</div>`;
  const canGrant = !p.grantBusy && cleanHandle(p.grantDraft) !== "";
  return `${intro}
    ${sectionHead(isSelfHosted() ? "Instance admins" : "Superadmins", "", true, p.admins.data.length)}
    ${list}
    ${p.revokeError ? `<div role="alert" style="font-size:13px;line-height:1.5;color:var(--red);margin-top:10px">${esc(p.revokeError)}</div>` : ""}
    <div${surface("padding:16px 20px;margin-top:12px")}>
      <label for="plat-grant" style="${FIELD_LABEL}">${isSelfHosted() ? "Make a person an instance admin" : "Grant superadmin to a person"}</label>
      <div class="plat-inline">
        <input id="plat-grant" data-act="platGrantDraft" data-field="platGrantDraft" data-enter="platGrantSubmit" value="${attr(p.grantDraft)}" placeholder="Their Trov handle" autocomplete="off" autocapitalize="off" spellcheck="false"${p.grantError ? ` aria-invalid="true" aria-describedby="plat-grant-err"` : ""} class="cnpy-input" style="${FIELD};flex:1;min-width:0${p.grantError ? ";border-color:var(--red)" : ""}" />
        ${goBtn(p.grantBusy ? "Granting…" : "Grant", canGrant, "platGrantSubmit")}
      </div>
      ${fieldError("plat-grant-err", p.grantError)}
      <div style="${QUIET};margin-top:8px;line-height:1.45">They can then do everything on this page, including removing other ${noun}s.</div>
    </div>
    ${sectionHead("Accounts")}
    <div${surface("padding:16px 20px")}>${personDeleteSection(p.personDraft, p.personDelete, "platPersonDraft")}</div>`;
}

// ── AUDIT ────────────────────────────────────────────────────────────────────
export function auditTab(p: Pick<PlatState, "audit" | "auditOrg" | "orgs">): string {
  const options = [`<option value=""${p.auditOrg === "" ? " selected" : ""}>All organizations</option>`]
    .concat(p.orgs.data.map((o) => `<option value="${attr(o.slug)}"${p.auditOrg === o.slug ? " selected" : ""}>${esc(o.name)} (${esc(o.slug)})</option>`)).join("");
  const n = p.audit.data.length;
  const head = tabLead(`${p.audit.status === "ok" ? `<strong>${n}${n >= 100 ? "+" : ""}</strong> ${n === 1 ? "entry" : "entries"}, newest first. ` : ""}Who changed an organization, a member, an invite, a superadmin, a limit or an integration secret.`,
    `<label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--fg-55);min-width:0"><span style="white-space:nowrap">Organization</span><select data-act="platAuditOrg" data-field="platAuditOrg" class="cnpy-select" style="max-width:240px;min-width:0;height:32px">${options}</select></label>`);
  const body = p.audit.status === "error" ? errorLine("the audit log")
    : p.audit.status !== "ok" && !p.audit.data.length ? loadingLine("the audit log")
    : p.audit.data.length ? auditList(p.audit.data, p.auditOrg === "")
    : emptyCard("No audit entries", p.auditOrg ? "Nothing has been recorded for this organization yet." : "Entries appear here when an organization, a member, an invite or a superadmin changes.");
  return head + body;
}

// ── the page ─────────────────────────────────────────────────────────────────
/** Why the area can't render: still checking, or not a superadmin (main.ts then leaves). */
function gateNotice(p: Pick<PlatState, "superadmin">): string {
  if (p.superadmin === true) return "";
  if (p.superadmin === null) return skRows("plat-gate", "Loading…", 5, { avatar: 28, trail: 72, pad: "14px 0" });
  return `<div style="text-align:center;padding:60px;color:var(--fg-40);font-size:13px">This page isn't available to your account.</div>`;
}

/** `openReports` = how many support reports are open (null = not read yet): the Support tab's count. */
export function platformTabBar(tab: PlatTab, openReports: number | null = null): string {
  return tabBar({ id: "plat-tab", ariaLabel: `${platformAreaName()} sections`, act: "platTab", value: shownPlatTab(tab), tabs: platTabs().map((t) => ({ value: t, label: tabLabel(t), ...(t === "admins" && isSelfHosted() ? { short: "People" } : {}), ...(t === "support" ? { trail: supportTabBadge(openReports) } : {}) })) });
}

export function platformView(p: PlatState, me: string | null = null, dd: DropdownUi = initialDropdownUi()): string {
  const gate = gateNotice(p);
  if (gate) return gate;
  const tab = shownPlatTab(p.tab);
  const body = tab === "usage" ? usageView({ status: p.usage.status, usage: p.usage.data, days: p.usageDays, open: p.usageOpen })
    : tab === "sandboxes" ? sandboxCostsView({ status: p.sandboxCosts.status, costs: p.sandboxCosts.data, days: p.sandboxCostDays })
    : tab === "admins" ? adminsTab(p, me)
    : tab === "access" ? accessTab(p.access)
    : tab === "support" ? supportTab(p.support, dd)
    : tab === "audit" ? auditTab(p)
    : tab === "status" ? statusTab(p.status)
    : orgsTab(p);
  return `<div class="plat" data-screen-label="${platformAreaName()}" style="${FRAME}">
    ${platformTabBar(p.tab, p.support.open)}
    <div${tabPanelAttrs("plat-tab", tab)} style="padding-top:18px">${body}</div>
  </div>`;
}

/** The standalone page (platform-core.ts `platformPageShell`) around this screen's view. */
export function platformPage(p: PlatState, screen: string, me: string | null, dd: DropdownUi = initialDropdownUi()): string {
  return platformPageShell(p, screen, screen === "platformorg" ? platformOrgView(p) : platformView(p, me, dd));
}

// ── dialogs (rendered at the app root) ───────────────────────────────────────
const CLOSE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"></path></svg>`;

/** "Add organization": name, slug (derived from the name until it is edited), the org admin.
 *  Each field's error sits under it; once created the same dialog says what happened. */
export function addOrgModal(d: AddOrgDraft, dd: DropdownUi = initialDropdownUi()): string {
  const shell = (inner: string, describedBy = "") => `<div data-overlay="plat-add" class="cnpy-cmodal">
    <div data-act="platAddClose" class="cnpy-cmodal-back" aria-hidden="true"></div>
    <div class="cnpy-cmodal-wrap">
      <div id="plat-add" role="dialog" aria-modal="true" aria-labelledby="plat-add-t"${describedBy ? ` aria-describedby="${describedBy}"` : ""} tabindex="-1" data-plat-dialog data-scroll-keep="plat-add" class="cnpy-surface cnpy-cmodal-box cnpy-scroll" style="position:relative;width:min(480px, 100%);max-height:calc(100 * var(--vh) - 32px);overflow-y:auto">
        <button type="button" data-act="platAddClose" aria-label="Close" title="Close" class="cnpy-iconbtn" style="position:absolute;top:12px;right:12px;width:28px;height:28px;display:grid;place-items:center;border-radius:7px;color:var(--fg-40)">${CLOSE}</button>
        ${inner}
      </div>
    </div>
  </div>`;
  if (d.done) {
    return shell(`<div id="plat-add-t" style="padding-right:32px;font-size:16px;font-weight:600;letter-spacing:-0.01em;overflow-wrap:anywhere">${esc(d.done.name)} was created</div>
      <p id="plat-add-d" role="status" style="margin:8px 0 0;font-size:14px;line-height:1.55;color:var(--fg-70)">${esc(assignmentSentence(d.done.admin))}</p>
      <p style="margin:6px 0 0;font-size:13px;line-height:1.55;color:var(--fg-55)">Its address is <span style="font-family:var(--code);font-size:12px">${esc(d.done.slug)}</span>. The owner invites the rest of the team and sets up its integrations.</p>
      <div class="cnpy-cmodal-btns" style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px">
        <button type="button" data-act="platOpenOrg" data-arg="${attr(d.done.slug)}" class="cnpy-outlinebtn" style="${OUTLINE}">Open organization</button>
        <button type="button" data-act="platAddClose" data-plat-focus class="cnpy-accentbtn" style="${BTN};background:var(--accent);color:var(--accent-fg)">Done</button>
      </div>`, "plat-add-d");
  }
  const e = d.errors;
  const off = d.busy ? " disabled" : "";
  const input = (id: string, act: string, value: string, err: string | undefined, extra: string) =>
    `<input id="${id}" data-act="${act}" data-field="${act}" data-enter="platAddSubmit" value="${attr(value)}" autocomplete="off" spellcheck="false"${off}${err ? ` aria-invalid="true" aria-describedby="${id}-err"` : ""} ${extra} class="cnpy-input" style="${FIELD}${err ? ";border-color:var(--red)" : ""}" />${fieldError(`${id}-err`, err)}`;
  return shell(`<div id="plat-add-t" style="padding-right:32px;font-size:16px;font-weight:600;letter-spacing:-0.01em">Add organization</div>
    <p style="margin:6px 0 0;font-size:13px;line-height:1.55;color:var(--fg-55)">Create the organization and name its admin. They do the rest.</p>
    <div style="margin-top:16px">
      <label for="plat-add-name" style="${FIELD_LABEL}">Name</label>
      ${input("plat-add-name", "platAddName", d.name, e.name, `maxlength="${ORG_NAME_MAX}" placeholder="Acme Robotics"`)}
    </div>
    <div style="margin-top:14px">
      <label for="plat-add-slug" style="${FIELD_LABEL}">Slug</label>
      ${input("plat-add-slug", "platAddSlug", d.slug, e.slug, `maxlength="39" autocapitalize="off" placeholder="acme-robotics"`).replace(`style="${FIELD}`, `style="${FIELD};font-family:var(--code);font-size:13px`)}
      ${e.slug ? "" : `<div style="${QUIET};margin-top:6px;line-height:1.45">The organization's address. Lowercase letters, digits and hyphens.</div>`}
    </div>
    ${isSelfHosted() ? "" : `<div style="margin-top:14px">
      <div id="plat-add-plan-l" style="${FIELD_LABEL}">Plan</div>
      ${dropdown(planDropdown("plat-add-plan", "platAddPlan", d.plan, d.busy), dd)}
      <div style="${QUIET};margin-top:6px;line-height:1.45">${esc(PLANS[d.plan].description)} Its limits can be set on its page afterwards.</div>
    </div>`}
    <fieldset style="margin:18px 0 0;padding:0;border:none;min-width:0">
      <legend style="${FIELD_LABEL};padding:0;margin-bottom:8px">Org admin</legend>
      ${adminField({ segId: "plat-add-kind", kindAct: "platAddKind", valueAct: "platAddAdmin", field: "platAddAdmin", enter: "platAddSubmit", kind: d.adminKind, value: d.adminValue, error: e.admin, disabled: d.busy, inputId: "plat-add-admin" })}
    </fieldset>
    ${e.form ? `<div role="alert" style="font-size:13px;line-height:1.5;color:var(--red);margin-top:14px">${esc(e.form)}</div>` : ""}
    <div class="cnpy-cmodal-btns" style="display:flex;justify-content:flex-end;gap:8px;margin-top:20px">
      <button type="button" data-act="platAddClose" class="cnpy-outlinebtn"${off} style="${OUTLINE}">Cancel</button>
      ${goBtn(d.busy ? "Creating…" : "Create organization", !d.busy, "platAddSubmit")}
    </div>`);
}

/** Every Platform dialog: the add form, the confirmations (suspend / unsuspend, remove a superadmin),
 *  and platform-access.ts's (grant, revoke a grant, change plan). `dd` = the open dropdown (`state.dd`). */
export function platformDialogs(p: PlatState, screen: string, dd: DropdownUi = initialDropdownUi()): string {
  if (p.superadmin !== true || (screen !== "platform" && screen !== "platformorg")) return "";
  const access = accessDialogs(p.access, screen, dd, p.detail.data && p.detail.data.org.slug === p.orgSlug ? p.detail.data.org : null);
  if (access) return access;
  if (screen === "platformorg" && p.suspendArm && p.detail.data) {
    const suspend = p.suspendArm === "suspend";
    const copy = suspendCopy(p.detail.data.org, suspend);
    return confirmModal({
      id: "plat-suspend-confirm", title: copy.title, body: copy.body,
      confirmLabel: suspend ? "Suspend" : "Unsuspend", busyLabel: suspend ? "Suspending…" : "Unsuspending…",
      confirmAct: "platSuspendGo", cancelAct: "platSuspendCancel", busy: p.suspendBusy,
      // Suspending takes access away (red); unsuspending gives it back (the neutral confirm).
      tone: suspend ? "danger" : "neutral",
    });
  }
  // Deletion (deletion.ts): an organization from its page, an account from Admins — the owner's and the
  // person's own confirmations, in Platform's words and with Platform's acts.
  if (screen === "platformorg" && p.orgDelete.open && p.detail.data) {
    return orgDeleteModal(p.orgDelete, { platform: true, id: PLAT_ORG_DELETE_ID, acts: { go: "platOrgDelGo", cancel: "platOrgDelCancel", typed: "platOrgDelTyped" } });
  }
  if (screen === "platform" && p.personDelete.open) {
    return accountDeleteModal(p.personDelete, { platform: true, id: PERSON_DELETE_ID, acts: { go: "platPersonDelGo", cancel: "platPersonDelCancel", typed: "platPersonDelTyped" } });
  }
  if (screen === "platform" && p.revokeArm) {
    return confirmModal({
      id: "plat-revoke-confirm", title: `Remove @${p.revokeArm} as ${platformAdminNoun()}?`,
      body: `They lose the ${platformAreaName()} area: organizations, usage, admins and the audit log. Their own organizations and memberships don't change.`,
      confirmLabel: "Remove", busyLabel: "Removing…",
      confirmAct: "platRevokeGo", cancelAct: "platRevokeCancel", arg: p.revokeArm, busy: p.revokeBusy,
    });
  }
  if (screen === "platform" && p.add) return addOrgModal(p.add, dd) + (p.add.done || isSelfHosted() ? "" : dropdownMenu([planDropdown("plat-add-plan", "platAddPlan", p.add.plan, p.add.busy)], dd));
  // Platform › Support: the kind filter's menu (its trigger is in the tab's lead line).
  if (screen === "platform" && p.tab === "support" && p.support.reportId === null) return dropdownMenu([supportKindDropdown(p.support.kind)], dd);
  return "";
}
