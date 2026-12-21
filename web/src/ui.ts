// Shared presentational atoms for the componentized surfaces (Review /
// Maintenance) and the render layer. Pure functions over props — no data,
// no fetching, no state. Markup follows the app's template-string idiom:
// inline styles over the trov.css custom properties, interactions via
// data-act / data-arg dispatched in main.ts.

/** Escape text content for safe insertion into innerHTML. */
export function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Escape a value for use inside an HTML attribute (delegates to esc for full safety). */
export function attr(v: string): string {
  return esc(v);
}

/** The label-face eyebrow/label style used across both surfaces: sentence case, never capitals. */
export const MONO_LABEL =
  "font-family:var(--label);font-size:12px;font-weight:500;color:var(--fg-40)";

/** The surface card's class (trov.css `.cnpy-surface`): background, hairline border, 10px
 *  radius and small shadow, defined ONCE there. */
export const SURFACE = "cnpy-surface";

/** The attributes of a surface card: ` class="cnpy-surface …" style="…"`, to splice into an
 *  opening tag (`<section${surface("padding:18px 20px", { cls: "cnpy-rise" })}>`). `style` is
 *  the card's own layout and padding only — never a border, background, radius or shadow,
 *  which the class owns. `hover` adds the interactive modifier (`.cnpy-card`: the hairline
 *  darkens on hover) for a card that opens something. */
export function surface(style = "", opts: { hover?: boolean; cls?: string } = {}): string {
  const cls = [SURFACE, opts.hover ? "cnpy-card" : "", opts.cls ?? ""].filter(Boolean).join(" ");
  return ` class="${cls}"${style ? ` style="${style}"` : ""}`;
}

/** The copy button in a block's corner: a 26px square holding the copy glyph, class `cnpy-copybtn` (its hover and
 *  press, trov.css). ONE look for a command box (mcp-connect.ts `copyBox`) and an Ask answer's code block
 *  (ask-conversation.ts `codeBlock`); the caller adds its own position. */
export const COPY_GLYPH = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h10"></path></svg>`;
export const COPY_BTN_LOOK = "display:grid;place-items:center;width:26px;height:26px;border-radius:6px;border:1px solid var(--border-strong);background:var(--bg);color:var(--fg-55)";

/** A card or row that opens something AND shows people, whose names and photos open their
 *  person card. A button may not hold a button, so the card is a plain container
 *  (`HITBOX`, position:relative) and this empty button, laid over the whole of it as its
 *  LAST child, is the card's own click target and focus stop (`label` its accessible name);
 *  every person button inside (people.ts's links, a linked avatar stack) and any other control
 *  carrying `cnpy-hitctl` (a prompt card's copy button) sits above it (trov.css). Last, so a card that lays out by `:nth-child` (the queue table's narrow
 *  reflow) counts the same children. */
export function hitArea(act: string, arg: string, label: string): string {
  return `<button data-act="${attr(act)}" data-arg="${attr(arg)}" class="cnpy-hit" aria-label="${attr(label)}"></button>`;
}
/** The class a `hitArea` card carries. */
export const HITBOX = "cnpy-hitbox";

// ── two columns + a sticky aside (Roadmap › Narrative, Feed) ─────────────────
// trov.css `.cnpy-cols-page` / `.cnpy-cols` / `.cnpy-cols-aside`: the main column beside a
// 360px aside that sticks at the page's own top padding (--cols-pad-top), one column (aside below) under an 880px page.

/** A page in two columns: `main` on the left, `aside` (its boxes) as the sticky right column.
 *  `tabs` heads the page with a tab bar (tabs.ts `tabBar`, passed in as markup — this module
 *  cannot import it) and wraps the columns in its panel (`panel` = `tabPanelAttrs(…)`), 20px
 *  under the bar's line: Roadmap › Narrative. Without it the markup is unchanged (the Feed).
 *  `opts.frame` replaces the 1200px cap (the Feed's `--frame-feed`, which grows on a big
 *  screen — web-ui.md › Big screens); `opts.cls` adds a class to the page. */
export function asideColumns(main: string, aside: string, tabs?: { bar: string; panel: string }, opts: { frame?: string; cls?: string } = {}): string {
  const cols = `<div class="cnpy-cols">
      <div style="min-width:0">${main}</div>
      <aside class="cnpy-cols-aside cnpy-stagger">${aside}</aside>
    </div>`;
  return `<div class="cnpy-scroll cnpy-cols-page${opts.cls ? ` ${opts.cls}` : ""}" style="max-width:${opts.frame ?? "1200px"};margin:0 auto;padding:var(--cols-pad-top) 32px 80px">
    ${tabs ? `${tabs.bar}<div${tabs.panel} style="padding-top:20px">${cols}</div>` : cols}
  </div>`;
}

/** The quiet trailing arrow of a box's title-row link. */
export const ASIDE_ARROW = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M13 6l6 6-6 6"></path></svg>`;

/** An aside box's title row: a 14px title and, on the right, a quiet "label →" link. */
export function asideHead(title: string, link?: { act: string; label: string; arg?: string }): string {
  const go = link
    ? `<button data-act="${attr(link.act)}"${link.arg !== undefined ? ` data-arg="${attr(link.arg)}"` : ""} class="mw-more" style="display:inline-flex;align-items:center;gap:4px;font-size:12.5px;color:var(--fg-40);white-space:nowrap;padding:0">${esc(link.label)}${ASIDE_ARROW}</button>`
    : "";
  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px 8px"><span style="font-size:14px;font-weight:500">${esc(title)}</span>${go}</div>`;
}

/** An aside box's body when it has no rows (loading, failed, empty) — below a hairline. `html` is trusted markup. */
export function asideNote(html: string): string {
  return `<div style="padding:12px 18px 14px;border-top:1px solid var(--border);font-size:13px;color:var(--fg-40)">${html}</div>`;
}

/** Selectable filter/view chip. `small` is the compact variant (diff view toggle). */
export function selectChip(label: string, active: boolean, act: string, arg: string, small = false): string {
  const pad = small ? "4px 10px" : "5px 11px";
  const size = small ? "12px" : "12.5px";
  const style = `padding:${pad};border-radius:7px;font-size:${size};font-weight:500;transition:border-color .12s ease,color .12s ease,background-color .12s ease;border:1px solid ${active ? "var(--accent)" : "var(--border)"};color:${active ? "var(--accent)" : "var(--fg-55)"};background:${active ? "var(--accent-soft)" : "transparent"}`;
  return `<button data-act="${attr(act)}" data-arg="${attr(arg)}" style="${style}">${esc(label)}</button>`;
}

/** Selectable list row (assign kinds, assign targets, person picker). */
export function pickRow(inner: string, active: boolean, act: string, arg: string, extraStyle = ""): string {
  const style = `display:flex;align-items:center;gap:9px;padding:7px 11px;border-radius:7px;font-size:13px;font-weight:500;text-align:left;width:100%;transition:border-color .12s ease,color .12s ease,background-color .12s ease;border:1px solid ${active ? "var(--accent)" : "var(--border)"};color:${active ? "var(--accent)" : "var(--fg-70)"};background:${active ? "var(--accent-soft)" : "transparent"};${extraStyle}`;
  return `<button data-act="${attr(act)}" data-arg="${attr(arg)}" style="${style}">${inner}</button>`;
}

/** Accent primary button that renders inert (muted outline) until `enabled`; `busy` (its write is in flight) draws it
 *  inert and disabled, `aria-busy`. */
export function primaryBtn(label: string, enabled: boolean, act: string, arg: string, extraStyle = "", busy = false): string {
  const on = enabled && !busy;
  const style = on
    ? "background:var(--accent);color:var(--accent-fg);border:1px solid transparent;cursor:pointer"
    : "background:transparent;color:var(--fg-40);border:1px solid var(--border);cursor:default";
  return `<button data-act="${attr(act)}" data-arg="${attr(arg)}" class="${on ? "cnpy-accentbtn" : ""}"${busy ? ' disabled aria-busy="true"' : ""} style="${style};border-radius:8px;padding:7px 15px;font-size:12.5px;font-weight:600;transition:background-color .12s ease,border-color .12s ease,color .12s ease,filter .12s ease,transform .12s ease;${extraStyle}">${esc(label)}</button>`;
}

/** Dashed-border empty-state card (Review list + detail). */
export function dashedCard(title: string, sub: string, wide = false): string {
  const pad = wide ? "36px 44px" : "28px 20px";
  return `<div style="border:1px dashed var(--border-strong);border-radius:${wide ? "13px" : "11px"};padding:${pad};text-align:center;${wide ? "max-width:380px;" : "margin-top:4px;"}">
    <div style="font-size:${wide ? "15px" : "13.5px"};font-weight:${wide ? "600" : "500"};color:var(--fg-70)">${esc(title)}</div>
    <div style="font-size:12.5px;color:var(--fg-40);margin-top:${wide ? "6px" : "4px"}">${esc(sub)}</div>
  </div>`;
}

/** Two-letter avatar initials from a github login, e.g. "joel-a" → "JO". */
export function initialsOf(login: string): string {
  const letters = login.replace(/[^a-zA-Z]/g, "");
  return (letters.slice(0, 2) || login.slice(0, 2) || "?").toUpperCase();
}
/** Relative time from an ISO timestamp, e.g. "32m ago" / "2d ago". */
export function relTime(iso: string | null): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** The frame the four ticket/sprint screens sit in. These are WORK surfaces — a
 *  queue table, a filing form, a thread beside a rail — so they take the window
 *  instead of sitting in a narrow column the way Feed and Roadmap (reading
 *  surfaces) deliberately do: fluid to 1440px on a laptop and wider on a big
 *  screen (trov.css `--frame-work`), with a gutter that grows with the viewport. Reading measures are capped per block inside (a ticket body, a
 *  sprint description), never by starving the whole frame. */
export const WORK_SHELL =
  "width:100%;max-width:var(--frame-work);margin:0 auto;padding:26px clamp(20px,2.6 * var(--vw),46px) 100px";
/** A filing form's frame (a new ticket, handoff or doc, the prompt editor): WORK_SHELL's
 *  laptop width, kept on a big screen — a form's fields do not gain from the width a
 *  list does (trov.css `--frame-work`, web-ui.md › Big screens). */
export const FORM_SHELL =
  "width:100%;max-width:1440px;margin:0 auto;padding:26px clamp(20px,2.6 * var(--vw),46px) 100px";
/** A single ticket's or sprint's page: the same shell, narrower, so one item reads
 *  as a centred document on a wide screen instead of hugging the left edge. */
export const DETAIL_SHELL =
  "width:100%;max-width:1120px;margin:0 auto;padding:26px clamp(20px,2.6 * var(--vw),46px) 100px";
