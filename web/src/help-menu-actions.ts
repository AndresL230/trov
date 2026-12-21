// The Help menu's controller (help-menu.ts holds the view): opening and closing it, placing it over the Help row
// that opened it, and its keyboard. The org switcher's contract (org-picker-actions.ts): Escape closes it back onto
// its button, ↑ / ↓ (Home / End) move between rows, Tab walks every control and leaving the menu closes it.
//
// Picking a row closes it too, without a rule here: main.ts `dispatch` closes the menu before any act that is not the
// menu's own or the theme switch inside it (which is why the theme can be tried without the menu going away).

import type { AppState } from "./render";
import { rectOf, viewportOf } from "./zoom";

export interface HelpMenuHost {
  state: AppState;
  mount: HTMLElement;
  rerender(): void;
}

/** The gap between the Help row and its menu, and between the menu and the window's edge. */
const GAP = 6;
const EDGE = 8;

/** Where the menu goes, in CSS px from the window's left and BOTTOM edges: over the row with the rail expanded (and in
 *  the phone drawer), beside it with the rail collapsed, never past the window's edges. Pure, so it is tested. */
export function helpMenuPlace(
  trigger: { top: number; left: number; right: number; bottom: number },
  menu: { width: number; height: number },
  win: { width: number; height: number },
  collapsed: boolean,
): { left: number; bottom: number } {
  const left = collapsed ? trigger.right + GAP : trigger.left;
  const bottom = collapsed ? win.height - trigger.bottom : win.height - trigger.top + GAP;
  return {
    left: Math.round(Math.max(EDGE, Math.min(left, win.width - EDGE - menu.width))),
    bottom: Math.round(Math.max(EDGE, Math.min(bottom, win.height - EDGE - menu.height))),
  };
}

export function createHelpMenu(h: HelpMenuHost) {
  const { state, mount } = h;
  const trigger = (): HTMLElement | null => mount.querySelector<HTMLElement>("[data-help-trigger]");
  const menu = (): HTMLElement | null => mount.querySelector<HTMLElement>("[data-help-menu]");

  /** Over (or beside) the Help row, from its rect on this paint. `offset*` sizes, so the entrance's scale does not
   *  skew them; CSS px throughout (zoom.ts). */
  function place(): void {
    const t = trigger(), m = menu();
    if (!t || !m) return;
    const collapsed = mount.querySelector("[data-collapsed]")?.getAttribute("data-collapsed") === "1";
    const at = helpMenuPlace(rectOf(t), { width: m.offsetWidth, height: m.offsetHeight }, viewportOf(), collapsed);
    m.style.left = `${at.left}px`;
    m.style.bottom = `${at.bottom}px`;
    m.dataset.side = collapsed ? "right" : "up";
  }

  function close(refocus: boolean): void {
    if (!state.helpMenu) return;
    state.helpMenu = false;
    h.rerender();
    if (refocus) trigger()?.focus();
  }
  function open(): void {
    state.helpMenu = true;
    h.rerender();
    // Onto the screen on show (Guide, What's new), else the first row: the arrows move from there.
    (mount.querySelector<HTMLElement>('[data-help-menu] [aria-current="page"]') ?? mount.querySelector<HTMLElement>("[data-help-menu] [data-help-item]"))?.focus();
  }

  /** `helpMenu` (the row: open or close) and `helpMenuClose` (the backdrop). */
  function act(name: string): boolean {
    if (name === "helpMenu") { if (state.helpMenu) close(true); else open(); return true; }
    if (name === "helpMenuClose") { close(true); return true; }
    return false;
  }

  /** After every paint: the menu follows its row (a resize, the rail folding under it). */
  function afterPaint(): void {
    if (state.helpMenu) place();
  }

  document.addEventListener("keydown", (e) => {
    if (!state.helpMenu) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); return; }
    const m = menu();
    if (!m) return;
    if (e.key === "Tab") {
      // Tab walks every control in the menu (the theme switch is one stop), then leaves it, which closes it.
      const all = Array.from(m.querySelectorAll<HTMLElement>('a[href], button:not([disabled]):not([tabindex="-1"])'));
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (at < 0 || (e.shiftKey ? at === 0 : at === all.length - 1)) { e.preventDefault(); close(true); }
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    // The theme switch is one stop among the rows (its picked option). Inside it ←/→ and Home/End are its own
    // (segmented.ts); ↑/↓ leave it for the row above or below.
    const inSwitch = !!(document.activeElement as Element | null)?.closest?.(".cnpy-seg");
    if (inSwitch && (e.key === "Home" || e.key === "End")) return;
    const items = Array.from(m.querySelectorAll<HTMLElement>('[data-help-item], .cnpy-seg-btn[tabindex="0"]'));
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[at < 0 && e.key === "ArrowUp" ? items.length - 1 : next].focus();
  }, true);

  return { act, afterPaint, close };
}
