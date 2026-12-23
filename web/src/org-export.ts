// EXPORTING an organization — the view (pure: state in, markup out). Org settings › General › Export data, an OWNER's
// (the server re-checks: src/export/routes.ts), archived or not. The acts are org-actions.ts's.
//
// The zip is a real browser download, so the page never holds it — and so the page cannot see it end. What it says is
// only what it knows: it is asking whether the export may start, it was refused and why, or the browser has it now.
import { esc } from "./ui";
import { quietBtn } from "./org-ui";

export interface ExportUi {
  /** `checking`: asked the server, no answer yet. `started`: the download was handed to the browser. */
  phase: "idle" | "checking" | "started";
  /** Why the last press did not start one, as a sentence. */
  error: string | null;
}
export const initialExportUi = (): ExportUi => ({ phase: "idle", error: null });

export const ORG_EXPORT_FIELD = "orgExport";
const LABEL = "font-size:13px;font-weight:500;font-family:var(--label);color:var(--fg-40);margin-bottom:10px";
const TEXT = "font-size:13px;line-height:1.55;color:var(--fg-55)";

export function orgExportTile(org: { name: string }, ui: ExportUi): string {
  const checking = ui.phase === "checking";
  return `<section class="cnpy-tile cnpy-surface cnpy-org-gen-export" aria-labelledby="org-export-h">
    <div id="org-export-h" style="${LABEL}">Export data</div>
    <div class="cnpy-set-who">
      <div style="flex:1 1 320px;min-width:0;${TEXT}">Downloads what you can open in ${esc(org.name)} as one zip: docs, tickets, decisions, artifacts and the rest, with a README that says what is left out.</div>
      ${quietBtn(checking ? "Preparing…" : "Export data", "orgExport", { busy: checking, // never `disabled`: it would drop the keyboard's focus; a second press does nothing
         label: `Export the data of ${org.name}`, field: ORG_EXPORT_FIELD })}
    </div>
    <div role="status" style="${TEXT}${ui.phase === "started" ? ";margin-top:8px" : ""}">${ui.phase === "started" ? "Your browser is downloading it. A large organization can take a few minutes. If the download fails, export again." : ""}</div>
    ${ui.error ? `<div role="alert" style="${TEXT};margin-top:8px;color:var(--red)">${esc(ui.error)}</div>` : ""}
  </section>`;
}

/** The line in Delete organization's confirmation: closes it and starts the export. */
export const exportFirstLink = (busy: boolean): string =>
  `<p style="margin:10px 0 0"><button type="button" data-act="orgExportFirst"${busy ? " disabled" : ""} class="cnpy-mutelink" style="padding:0;font-size:13px;font-weight:500;color:var(--accent)">Export your data first</button></p>`;
