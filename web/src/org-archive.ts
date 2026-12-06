// ARCHIVING an organization — the views (pure: state in, markup out). Org settings › General › Archive
// organization, an OWNER's (the server re-checks: src/orgs/archive.ts). The acts are org-actions.ts's.
//
// Archiving is the reversible one, so it reads nothing like Delete: no typed confirmation (the confirmation modal
// alone), no red, and the tile says in the same breath how to undo it. An ARCHIVED org shows the banner instead,
// with Restore — and a member who is not its owner reads the banner and nothing else, since only an owner can
// bring it back.
import { esc, relTime } from "./ui";
import { confirmModal } from "./confirm";
import { accentBtn, dangerLink, orgBanner } from "./org-ui";
import { ORG_ARCHIVE_BACK, ORG_ARCHIVE_DOES, ORG_ARCHIVE_WHERE, type OrgSettings } from "@shared/orgs";

export const ORG_ARCHIVE_ID = "org-archive-confirm";

const LABEL = "font-size:11px;font-weight:600;font-family:var(--label);text-transform:uppercase;letter-spacing:.1em;color:var(--fg-40);margin-bottom:10px";
const TEXT = "font-size:12.5px;line-height:1.55;color:var(--fg-55)";

/** What the General tab keeps while the confirmation is up or a press is in flight. */
export interface ArchiveUi {
  /** The confirmation is open. */
  open: boolean;
  busy: boolean;
  /** Why the last press was refused, as a sentence (a live subscription, most often). */
  error: string | null;
}
export const initialArchiveUi = (): ArchiveUi => ({ open: false, busy: false, error: null });

/** Is this org archived, by the settings the General tab read? */
export const isArchived = (s: Pick<OrgSettings, "archived_at"> | null | undefined): boolean => !!s && !!s.archived_at;

/** The banner an ARCHIVED org shows at the top of Org settings › General — every member reads it; only an owner
 *  is offered Restore. */
export function orgArchivedBanner(org: OrgSettings, owner: boolean, ui: ArchiveUi): string {
  const who = org.archived_by ? ` by <strong style="font-weight:600">@${esc(org.archived_by)}</strong>` : "";
  const when = org.archived_at ? ` ${esc(relTime(org.archived_at))}` : "";
  const restore = owner
    ? `<div style="margin-top:10px">${accentBtn(ui.busy ? "Restoring…" : "Restore organization", "orgArchRestore", { disabled: ui.busy, busy: ui.busy, label: `Restore ${org.name}` })}</div>`
    : "";
  const error = ui.error ? `<div role="alert" style="${TEXT};margin-top:8px;color:var(--red)">${esc(ui.error)}</div>` : "";
  return `<div style="margin-bottom:20px" data-org-archived>${orgBanner(
    "This organization is archived",
    `Archived${when}${who}. Everything in it is here to read, nothing can be written, and its agent connections don't work. ${esc(
      owner ? "Restore it and it carries on where it left off." : "An owner can restore it.")}${restore}${error}`,
  )}</div>`;
}

/** Org settings › General › Archive organization — shown to an OWNER of a LIVE org (the caller decides). Org
 *  settings' hierarchy (org-ui.ts): a destructive act there is a quiet text action, never a bordered one. */
export function orgArchiveTile(org: { name: string }, ui: ArchiveUi): string {
  const trigger = dangerLink("Archive organization…", "orgArchArm", { label: `Archive ${org.name}` })
    .replace("<button ", `<button data-confirm-trigger aria-expanded="${ui.open}" aria-controls="${ORG_ARCHIVE_ID}" `);
  return `<section class="cnpy-tile cnpy-surface cnpy-org-gen-archive" aria-labelledby="org-archive-h">
    <div id="org-archive-h" style="${LABEL}">Archive organization</div>
    <div class="cnpy-set-who">
      <div style="flex:1 1 320px;min-width:0;${TEXT}">Puts ${esc(org.name)} away without deleting anything: it stays readable for everyone in it, nothing more can be written, and it leaves the organization switcher. You can restore it here at any time.</div>
      ${trigger}
    </div>
    ${ui.error && !ui.open ? `<div role="alert" style="${TEXT};margin-top:8px;color:var(--red)">${esc(ui.error)}</div>` : ""}
  </section>`;
}

/** The confirmation: what archiving does, where the org goes, and that it comes back. No typed confirmation —
 *  nothing is deleted and an owner can undo it in one press. */
export function orgArchiveModal(org: { name: string }, ui: ArchiveUi): string {
  if (!ui.open) return "";
  return confirmModal({
    id: ORG_ARCHIVE_ID, wide: true, tone: "neutral",
    title: `Archive ${org.name}?`,
    body: "Everyone in it keeps reading it; nobody can write to it, and its agents stop. Nothing is deleted.",
    detail: `<ul>
      <li><strong>Read-only:</strong> ${esc(ORG_ARCHIVE_DOES)}</li>
      <li><strong>Where it goes:</strong> ${esc(ORG_ARCHIVE_WHERE)}</li>
      <li><strong>Coming back:</strong> ${esc(ORG_ARCHIVE_BACK)}</li>
    </ul>`,
    error: ui.error,
    confirmLabel: "Archive organization", busyLabel: "Archiving…",
    confirmAct: "orgArchGo", cancelAct: "orgArchCancel", busy: ui.busy,
  });
}

/** The row the org picker gives an archived organization (org-picker.ts renders the section). */
export const ARCHIVED_SECTION_LEAD = "Read-only. An owner can restore one in its Org settings › General.";
