// The Help menu: ONE row at the foot of the sidebar (sidebar.ts, `.n-help`) that opens this menu, in place of the
// rail's old Help section (Guide, What's new) and of the app header's bug button and theme toggle (2026-12-21).
//
// The org switcher's pattern (org-picker.ts `orgMenu`): a root-level `data-overlay` on `--bg-overlay` with a
// click-away backdrop, `.cnpy-menurow` rows, ↑ / ↓ between rows, Escape back onto the button that opened it. A dialog
// rather than a `menu` for the same reason: it holds a switch (the theme) and links beside its rows.
//
// Top to bottom: Guide, Getting started (Home's list, opened again; not in a Sample or archived organization), Take the tour (tour.ts;
// not in the demo), What's new, Docs (the public docs, in a new tab), Report a bug and Request a feature (the
// support dialog on each), Theme (Light / Dark / System, a `segmented()`), Source code (`/source`, AGPL-3.0 §13) and
// one quiet line with the version running. Pure: props in, markup out; help-menu-actions.ts places it over the Help
// row and owns its keys.

import { SOURCE_PATH } from "@shared/legal-core";
import { DOCS_HOME } from "@shared/site-pages";
import type { SupportKind } from "@shared/support-core";
import { esc } from "./ui";
import { segmented } from "./segmented";
import { LATEST_VERSION } from "./release-latest";
import { IN_DEMO } from "./demo";

export type ThemeChoice = "light" | "dark" | "system";

export interface HelpMenuProps {
  open: boolean;
  /** The screen on show: Guide and What's new are marked as the current place. */
  screen: string;
  /** The person's choice (not the resolved theme): System stays System. */
  theme: ThemeChoice;
  /** The org has no Getting started list: a Sample workspace has no setup of its own, an archived one is read-only. */
  noList?: boolean;
  /** This is the demo (demo.md), where the tour cannot run: it is taken in a person's own Sample workspace. */
  demo?: boolean;
}

const ic = (d: string): string =>
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">${d}</svg>`;
const ICON = {
  // The sidebar's own glyphs for the two screens (sidebar.ts `ICONS.guide` / `ICONS.releases`), at the menu's size.
  guide: ic(`<circle cx="12" cy="12" r="9"></circle><path d="M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.4-2.5 2.4"></path><circle cx="12" cy="16.6" r=".4" fill="currentColor"></circle>`),
  // A list with its first line ticked.
  started: ic(`<path d="M3.5 6.5 5 8l3-3.2"></path><path d="M12 6.5h9M12 12h9M12 17.5h9"></path><circle cx="5.5" cy="12" r=".4" fill="currentColor"></circle><circle cx="5.5" cy="17.5" r=".4" fill="currentColor"></circle>`),
  releases: ic(`<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"></path><path d="M19 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"></path>`),
  docs: ic(`<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"></path><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"></path>`),
  // The header's old bug button's glyph.
  bug: ic(`<rect x="8" y="7" width="8" height="12" rx="4"></rect><path d="M12 12v7"></path><path d="M9.5 7.5a2.5 2.5 0 0 1 5 0"></path><path d="M4 13h4M16 13h4M5 7l3.2 2.6M19 7l-3.2 2.6M5 20l3.2-2.8M19 20l-3.2-2.8"></path>`),
  // A light bulb.
  feature: ic(`<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"></path><path d="M9 18h6M10 22h4"></path>`),
  // A commit on its line: `/source` is the source of the commit that is running (not the Prompts row's brackets).
  source: ic(`<circle cx="12" cy="12" r="3.2"></circle><path d="M3 12h5.8M15.2 12H21"></path>`),
};
/** The tour (tour.ts): a route from stop to stop. */
const TOUR_ICON = ic(`<circle cx="6" cy="19" r="2.5"></circle><circle cx="18" cy="5" r="2.5"></circle><path d="M8.5 19H16a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h7.5"></path>`);
/** A row that leaves the app for a page in a new tab says so. */
const OUT = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none;color:var(--fg-40)"><path d="M7 17 17 7"></path><path d="M8 7h9v9"></path></svg>`;

const ROW = "display:flex;align-items:center;gap:10px;width:100%;padding:6px 10px;border-radius:8px;text-align:left;font-size:13px;font-weight:500;color:var(--fg-70);box-sizing:border-box";
const LABEL = "font-family:var(--label);font-size:12px;font-weight:500;color:var(--fg-40)";
const TEXT = `<span style="flex:1;min-width:0">`;

/** The version line: `LATEST_VERSION` as it is ("Unreleased" on main, "0.N" once the entry is cut). */
export const helpVersionLine = (version: string = LATEST_VERSION): string => `Version ${version}`;

/** The menu, at the app root; "" while closed. */
export function helpMenu(p: HelpMenuProps): string {
  if (!p.open) return "";
  const go = (act: string, here: boolean, icon: string, label: string): string =>
    `<button type="button" data-act="${act}" data-help-item class="cnpy-menurow${here ? " is-active" : ""}"${here ? ' aria-current="page"' : ""} style="${ROW}">${icon}${TEXT}${esc(label)}</span></button>`;
  const out = (href: string, icon: string, label: string): string =>
    `<a href="${href}" target="_blank" rel="noopener" data-help-item class="cnpy-menurow" style="${ROW};text-decoration:none">${icon}${TEXT}${esc(label)}</span>${OUT}</a>`;
  const support = (kind: SupportKind, icon: string, label: string): string =>
    `<button type="button" data-act="supportOpen" data-arg="${kind}" data-support-trigger="${kind}" data-help-item aria-haspopup="dialog" class="cnpy-menurow" style="${ROW}">${icon}${TEXT}${esc(label)}</span></button>`;
  const theme = segmented({
    id: "help-theme", ariaLabel: "Theme", act: "setTheme", value: p.theme, size: "sm", fill: true, inertOn: true,
    options: [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System", title: "Follows your operating system's appearance" }],
  });
  return `<div data-overlay="help-menu" class="cnpy-helpmenu-layer">
    <div data-act="helpMenuClose" class="cnpy-helpmenu-back" aria-hidden="true"></div>
    <div id="help-menu" role="dialog" aria-label="Help" data-help-menu class="cnpy-helpmenu cnpy-scroll" style="border-radius:11px">
      <div style="padding:6px;display:flex;flex-direction:column;gap:1px">
        ${go("goGuide", p.screen === "guide", ICON.guide, "Guide")}
        ${p.noList ? "" : go("gettingStartedOpen", false, ICON.started, "Getting started")}
        ${p.demo ?? IN_DEMO ? "" : go("tourStart", false, TOUR_ICON, "Take the tour")}
        ${go("goReleases", p.screen === "releases", ICON.releases, "What's new")}
        ${out(DOCS_HOME, ICON.docs, "Docs")}
        ${support("bug", ICON.bug, "Report a bug")}
        ${support("feedback", ICON.feature, "Request a feature")}
      </div>
      <div style="border-top:1px solid var(--border);padding:8px 16px 12px">
        <div style="${LABEL};padding:0 0 6px">Theme</div>
        ${theme}
      </div>
      <div style="border-top:1px solid var(--border);padding:6px">
        ${out(SOURCE_PATH, ICON.source, "Source code")}
        <div class="cnpy-helpmenu-ver" style="${LABEL};padding:6px 10px 4px">${esc(helpVersionLine())}</div>
      </div>
    </div>
  </div>`;
}
