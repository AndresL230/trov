/**
 * The sidebar (web/src/sidebar.ts) — ported from the Claude Design
 * `Canopy Repo Dashboard.dc.html`.
 *
 * The rule under test: the structure is STABLE. The <aside> is patched in place
 * across rerenders (web/src/morph.ts) so that its transitions can run, which only
 * works if collapsing the rail, opening a sub-page list or changing screens alters
 * ATTRIBUTES and never the element tree.
 */
import { describe, it, expect } from "vitest";
import { sidebarView, navGroupOf, navKeyOf, NAV_CLOSED, type SidebarProps } from "../web/src/sidebar";
import { render, initialState } from "../web/src/render";
import { helpMenu, helpVersionLine } from "../web/src/help-menu";
import { helpMenuPlace } from "../web/src/help-menu-actions";
import { LATEST_VERSION } from "../web/src/release-latest";
import css from "../web/src/trov.css?raw";
import mainSrc from "../web/src/main.ts?raw";

function props(over: Partial<SidebarProps> = {}): SidebarProps {
  return {
    screen: "mywork", collapsed: false, navOpen: { ...NAV_CLOSED },
    qView: "table", roadmapTab: "timeline", librarySpace: null,
    spaces: [{ key: "engineering", label: "Engineering", icon: "braces", color: "#525cc3" }, { key: "product", label: "Product", icon: "compass", color: "#2f7d57" }],
    spacesLoaded: true, canAdmin: false,
    counts: { review: 0, tickets: 0, handoffs: 0, prompts: 0 },
    me: { handle: "joel-a", name: "Joel Alvarez", color: "moss" }, displayName: "Joel Alvarez", logo: "<svg></svg>",
    ...over,
  };
}

/** The element skeleton: every tag in order, with text and attribute values dropped. */
const skeleton = (html: string): string => (html.match(/<\/?[a-z][a-z0-9]*/gi) ?? []).join(" ");

describe("sidebar — structure is stable across every state", () => {
  it("emits the same element tree collapsed, expanded, open, closed and on any screen", () => {
    const base = skeleton(sidebarView(props()));
    const variants: Partial<SidebarProps>[] = [
      { collapsed: true },
      { navOpen: { library: true } },
      { screen: "repo" },
      { screen: "space", librarySpace: "product" },
      { screen: "docs", librarySpace: "engineering" },
      { screen: "library" },
      // The spaces read answering, an admin's "+ New space": attributes on nodes that are always there.
      { spacesLoaded: false },
      { canAdmin: true },
      { screen: "ticketdetail" },
      { counts: { review: 5, tickets: 9, handoffs: 2, prompts: 1 } },
      { screen: "settings" },
      { screen: "handoff" },
      { screen: "review" },
      { screen: "releases" },
      // The Library's Imports row and Import action: a running import, Imports history and the wizard.
      { counts: { review: 0, tickets: 0, handoffs: 0, prompts: 0, imports: 1 } },
      { screen: "imports" },
      { screen: "import" },
      // Projects: the list and a project's home light the one Projects row (attributes, not nodes).
      { screen: "projects" },
      { screen: "project" },
      // The Help row: its menu open, and the two screens that light it (attributes and classes, never nodes).
      { helpOpen: true },
      { screen: "guide" },
    ];
    for (const v of variants) expect(skeleton(sidebarView(props(v))), JSON.stringify(v)).toBe(base);
  });

  it("keeps the person chip's tree when nobody is loaded yet", () => {
    // personChip draws initials either way, so a late /auth/me patches rather than rebuilds.
    expect(skeleton(sidebarView(props({ me: null, displayName: "" })))).toBe(skeleton(sidebarView(props())));
  });
});

describe("sidebar — groups and order (the 2026-12-21 rail)", () => {
  it("orders the daily rows, then Plan · Knowledge · Operate, then Help, Collapse and the person chip", () => {
    const html = sidebarView(props());
    const at = (needle: string) => html.indexOf(needle);
    const order = ["cnpy-orgslot", "sideSearch", "goHome", "goMyWork", "goReview", "goAsk", "goProjects", ">Plan<", "goTickets", "goRoadmap", ">Knowledge<", "goLibrary", "goFeed", "goArtifacts", "goPrompts", ">Operate<", "goRepo", "goRelay", "</nav>", 'data-act="helpMenu"', "toggleCollapse", "goSettings"];
    for (let i = 1; i < order.length; i++) expect(at(order[i]), order[i]).toBeGreaterThan(at(order[i - 1]));
    // The first group has no head, and the old ones are gone: three section heads in all.
    expect((html.match(/class="cnpy-sec"/g) ?? []).length).toBe(3);
    for (const gone of [">Workspace<", ">Monitor<", "is-first"]) expect(html, gone).not.toContain(gone);
  });

  it("relabels without renaming: Ask Trov, Prompts and My Work keep their keys and acts", () => {
    const html = sidebarView(props());
    expect(html).toContain('<button data-act="goAsk" class="cnpy-nav-i" aria-label="Ask Trov">');
    expect(html).toContain('<div class="cnpy-navrow n-ask" data-tip="Ask Trov">');
    expect(html).toContain('<button data-act="goPrompts" class="cnpy-nav-i" aria-label="Prompts">');
    expect(html).toContain('<button data-act="goMyWork" class="cnpy-nav-i" aria-label="My Work" aria-current="page">');
    expect(html).not.toContain("Prompt Library");
    expect(html).not.toContain('aria-label="Trov"');
    expect(navKeyOf("ask")).toBe("ask");
    expect(navKeyOf("prompts")).toBe("prompts");
  });

  it("Prompts carries no count: a staged prompt is counted in Review's badge, not on its own row", () => {
    const html = sidebarView(props({ counts: { review: 3, tickets: 0, handoffs: 0, prompts: 2 } }));
    const row = html.slice(html.indexOf('class="cnpy-navrow n-prompts'), html.indexOf(">Operate<"));
    expect(row).toContain('<span class="cnpy-lbl cnpy-badge" data-n="0">0</span>');   // always emitted, hidden at 0
    expect(row).toContain('<span class="cnpy-dot" data-n="0"></span>');
    expect(html.slice(html.indexOf('class="cnpy-navrow n-review'), html.indexOf('class="cnpy-navrow n-ask'))).toContain('data-n="3">3</span>');
  });

  it("offers only sub-pages that go somewhere: one row per live space, each with its tile", () => {
    const html = sidebarView(props());
    for (const arg of ["library:engineering", "library:product"]) {
      expect(html).toContain(`data-act="navSub" data-arg="${arg}"`);
    }
    expect((html.match(/data-act="navSub"/g) ?? []).length).toBe(2);
    expect((html.match(/class="cnpy-spt"/g) ?? []).length).toBe(2);
    expect(html).toContain('<span class="cnpy-sub-n">Engineering</span>');
    // Roadmap, Tickets, Review and Repo have no sub-pages in the rail (their switches are on the screen
    // itself — Review's To review / Unplaced too) — and no chevron.
    for (const g of ["roadmap", "tickets", "review", "repo"]) {
      expect(html).not.toContain(`data-arg="${g}:`);
      expect(html).not.toContain(`data-act="navToggle" data-arg="${g}"`);
    }
  });

  it("Unplaced has no row: it is Review's other view, so it lights Review, whose badge counts both queues", () => {
    // render.ts hands the rail Review's count as the two together (`triageCounts`), so nothing waiting is hidden.
    // Unplaced IS the review screen (its view is `#review/unplaced`), so the rail draws the same lit Review row for both.
    const html = sidebarView(props({ screen: "review", counts: { review: 4, tickets: 0, handoffs: 0, prompts: 0 } }));
    expect(html).not.toContain("goMaintenance");
    expect(html).not.toContain("goUnplaced");
    expect(html).not.toContain("n-maintenance");
    expect(html).not.toContain(">Unplaced<");
    expect(navKeyOf("review")).toBe("review");
    expect(navKeyOf("maintenance")).toBeNull();   // there is no such screen any more
    const row = html.slice(html.indexOf('class="cnpy-navrow n-review'), html.indexOf('class="cnpy-navrow n-ask'));
    expect(row).toContain('class="cnpy-navrow n-review is-active"');
    expect(row).toContain('aria-current="page"');
    expect(row).toContain('<span class="cnpy-lbl cnpy-badge" data-n="4">4</span>');
    expect(row).not.toContain("cnpy-chev");
    expect(row).not.toContain("cnpy-sub");
    // Only the Library still owns a sub-page list.
    expect((html.match(/class="cnpy-sub" /g) ?? []).length).toBe(1);
  });

  it("the app's Review badge is Review's queue plus Unplaced", () => {
    const st = {
      ...initialState(), view: "app" as const, screen: "feed" as const,
      proposals: { status: "ok" as const, data: [] }, draftAdrs: { status: "ok" as const, data: [] },
      needsTriage: { status: "ok" as const, data: [{ id: 1 }, { id: 2 }] as never },
      badges: { proposals: 0, decisions: 0, unplaced: 2 },
    };
    const html = render(st);
    const row = html.slice(html.indexOf('class="cnpy-navrow n-review'), html.indexOf('class="cnpy-navrow n-ask'));
    expect(row).toContain('<span class="cnpy-lbl cnpy-badge" data-n="2">2</span>');
  });

  it("Repo is a plain row — its five tabs head the page body, not the rail", () => {
    const html = sidebarView(props({ screen: "repo" }));
    const row = html.slice(html.indexOf('class="cnpy-navrow n-repo'), html.indexOf('class="cnpy-navrow n-handoffs'));
    expect(row).toContain('class="cnpy-navrow n-repo is-active"');
    expect(row).toContain('<button data-act="goRepo" class="cnpy-nav-i" aria-label="Repo" aria-current="page">');
    expect(row).not.toContain("cnpy-chev");
    expect(row).not.toContain("cnpy-sub");
    for (const tab of ["Overview", "Code", "Usage"]) expect(html).not.toContain(`>${tab}</button>`);
  });

  it("has no Search nav row — search is the box at the top of the rail", () => {
    const html = sidebarView(props());
    expect(html).not.toContain('data-act="goSearch"');
    expect(html).toContain('data-field="sideSearch"');
    expect(html).toContain('placeholder="Search or jump" aria-label="Search or jump"');
  });
});

describe("sidebar — active state", () => {
  it("lights the owning entry for child screens", () => {
    expect(navKeyOf("ticketdetail")).toBe("tickets");
    expect(navKeyOf("projects")).toBe("projects");
    expect(navKeyOf("project")).toBe("projects");
    expect(navKeyOf("sprint")).toBe("roadmap");
    expect(navKeyOf("settings")).toBeNull();
    expect(navKeyOf("artifact")).toBe("artifacts");
    expect(navKeyOf("artifactnew")).toBe("artifacts");
    expect(navKeyOf("handoff")).toBe("handoffs");
    expect(navKeyOf("promptedit")).toBe("prompts");
    expect(navKeyOf("newdoc")).toBe("library");
    expect(navKeyOf("docs")).toBe("library");
    expect(navKeyOf("space")).toBe("library");
    expect(navKeyOf("library")).toBe("library");
    expect(navKeyOf("releases")).toBe("releases");
    expect(sidebarView(props({ screen: "sprint" }))).toContain('class="cnpy-navrow n-roadmap is-active"');
  });

  it("marks the sub-page in view, and none on a child screen", () => {
    // A space's home, a doc in it and New page in it light the space; Library home lights none.
    for (const screen of ["space", "docs", "newdoc"]) {
      const html = sidebarView(props({ screen, librarySpace: "product" }));
      expect(html, screen).toContain('data-arg="library:product" class="cnpy-sub-i cnpy-sub-sp is-active" aria-current="page"');
      expect(html, screen).not.toContain('data-arg="library:engineering" class="cnpy-sub-i cnpy-sub-sp is-active"');
      expect(html, screen).toContain('class="cnpy-navrow n-library is-active"');
    }
    expect(sidebarView(props({ screen: "library", librarySpace: "product" }))).not.toContain("cnpy-sub-i cnpy-sub-sp is-active");
    // Tickets, Unplaced and Repo have no rail sub-pages, so none of their screens lights one up.
    for (const screen of ["tickets", "ticketdetail", "newticket", "review", "repo"]) {
      expect(sidebarView(props({ screen }))).not.toContain("cnpy-sub-i is-active");
    }

    // Roadmap has no rail sub-pages, so its tab never lights one up.
    expect(sidebarView(props({ screen: "roadmap", roadmapTab: "timeline" }))).not.toContain("cnpy-sub-i is-active");
  });

  it("navGroupOf names the group a screen's pages belong to", () => {
    expect(navGroupOf("newticket")).toBeNull();
    expect(navGroupOf("docs")).toBe("library");
    expect(navGroupOf("newdoc")).toBe("library");
    expect(navGroupOf("space")).toBe("library");
    expect(navGroupOf("repo")).toBeNull();
    expect(navGroupOf("review")).toBeNull();
    expect(navGroupOf("feed")).toBeNull();
  });
});

describe("sidebar — open/closed and collapsed are attributes", () => {
  it("opens a sub-page list with data-open and keeps closed pages out of the tab order", () => {
    const closed = sidebarView(props());
    expect(closed).toContain('<div class="cnpy-sub" data-open="0">');
    expect(closed).toContain('data-arg="library:product" class="cnpy-sub-i cnpy-sub-sp" tabindex="-1"');

    const open = sidebarView(props({ navOpen: { ...NAV_CLOSED, library: true } }));
    expect(open).toContain('data-arg="library:product" class="cnpy-sub-i cnpy-sub-sp" tabindex="0"');
    expect(open).toContain('data-act="navToggle" data-arg="library" class="cnpy-chev" aria-label="Show or hide spaces" aria-expanded="true"');
    // Design §1.1 (case SB1): ONE name in both states — aria-expanded says which.
    expect(closed).toContain('class="cnpy-chev" aria-label="Show or hide spaces" aria-expanded="false"');
    // The label is its own button: it goes to Library home; the chevron only folds the group.
    expect(open).toContain('<button data-act="goLibrary" class="cnpy-nav-i" aria-label="Library">');
  });

  it("collapsed: pages and chevrons leave the tab order; every row still names itself", () => {
    const html = sidebarView(props({ collapsed: true, navOpen: { ...NAV_CLOSED, library: true } }));
    expect(html).toContain('data-arg="library:product" class="cnpy-sub-i cnpy-sub-sp" tabindex="-1"');
    expect(html).toContain('aria-label="Expand sidebar" aria-expanded="false"');
    for (const tip of ["Home", "My Work", "Review", "Ask Trov", "Projects", "Tickets", "Roadmap", "Library", "Feed", "Artifacts", "Prompts", "Repo", "Relay", "Help", "Search", "Settings"]) {
      expect(html).toContain(`data-tip="${tip}"`);
    }
    for (const gone of ["Guide", "What&#39;s new", "Prompt Library", "Trov"]) expect(html).not.toContain(`data-tip="${gone}"`);
  });

  it("a narrow viewport renders the rail collapsed without touching the preference", () => {
    const s = { ...initialState(), view: "app" as const, narrow: true, collapsed: false };
    const html = render(s);
    expect(html).toContain('data-collapsed="1"');
    expect(html).toContain('data-narrow="1"');
  });

  it("the shell exposes the seam the DOM patcher looks for", () => {
    const html = render({ ...initialState(), view: "app" as const });
    expect(html).toContain('class="cnpy-shell"');
    expect(html).toContain('<div class="cnpy-tip" role="tooltip" data-keep></div>');
  });
});

describe("sidebar — the Library group", () => {
  it("with no spaces (the read answered with none): \"No spaces yet\" and one hollow row, no space rows", () => {
    const html = sidebarView(props({ spaces: [] }));
    expect(html).toContain('<div class="cnpy-sub-none">No spaces yet<div class="cnpy-sub-ghost" aria-hidden="true"><span></span><span></span></div></div>');
    expect(html).not.toContain('data-act="navSub"');
    // While the read is out the same node is there, hidden: "No spaces yet" is never said before it is known.
    expect(sidebarView(props({ spaces: [], spacesLoaded: false }))).toContain('<div class="cnpy-sub-none" hidden>');
    expect(sidebarView(props())).toContain('<div class="cnpy-sub-none" hidden>');
  });

  it("the Library group is the spaces and the more / Customize row only: no New space, Import or Imports (the owner's call)", () => {
    for (const html of [sidebarView(props()), sidebarView(props({ canAdmin: true }))]) {
      for (const act of ["libNew", "goImport", "goImports"]) expect(html, act).not.toContain(`data-act="${act}"`);
    }
  });

  it("render() feeds the group from the Library read, and the active space from the screen", () => {
    const space = { slug: "design", name: "Design", icon: "pen", color: "#a84a68", description: "", sort_rank: 1, created_at: "2026-10-01T00:00:00Z", created_by: "system", archived: false, archived_at: null, owners: [], pages: 0, waiting: 0 };
    const s = { ...initialState(), view: "app" as const, screen: "space" as const, spaceSlug: "design",
      library: { status: "ok" as const, data: { spaces: [space as never], archived: [], recent: [], waiting: 0, can_admin: false } } };
    const html = render(s);
    const aside = html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
    expect(aside).toContain('data-arg="library:design" class="cnpy-sub-i cnpy-sub-sp is-active" aria-current="page"');
    expect(aside).toContain('<div class="cnpy-sub-none" hidden>');
  });
});

describe("sidebar — the Help row (one row, a menu)", () => {
  const helpRow = (html: string): string => html.slice(html.indexOf('<div class="cnpy-helpslot">'), html.indexOf('<div class="cnpy-collapse"'));

  it("is ONE row after the nav list: a menu button, closed by default, with no Guide or What's new row beside it", () => {
    const html = sidebarView(props());
    const row = helpRow(html);
    expect(row).toContain('<div class="cnpy-navrow n-help" data-tip="Help">');
    expect(row).toContain('<button type="button" data-act="helpMenu" data-field="helpMenu" data-help-trigger data-support-trigger="bug" class="cnpy-nav-i" aria-label="Help" aria-haspopup="dialog" aria-expanded="false" aria-controls="help-menu">');
    expect(row).toContain('<span class="cnpy-lbl cnpy-nav-t">Help</span>');
    expect((row.match(/<button/g) ?? []).length).toBe(1);   // never a button inside a button
    for (const gone of ['data-act="goGuide"', 'data-act="goReleases"', "n-guide", "n-releases"]) expect(html, gone).not.toContain(gone);
    // It is outside the scrolling list, so it stays on screen however long the list is.
    expect(html.indexOf('<div class="cnpy-helpslot">')).toBeGreaterThan(html.indexOf("</nav>"));
  });

  it("open is an attribute and a class; Guide and What's new light it (they are its menu's rows)", () => {
    const open = helpRow(sidebarView(props({ helpOpen: true })));
    expect(open).toContain('class="cnpy-navrow n-help is-open"');
    expect(open).toContain('aria-expanded="true"');
    for (const screen of ["guide", "releases"]) {
      expect(helpRow(sidebarView(props({ screen }))), screen).toContain('class="cnpy-navrow n-help is-active"');
      // No other row is lit, and the trigger is a menu button, not a link to a page: no aria-current on it.
      expect((sidebarView(props({ screen })).match(/is-active/g) ?? []).length, screen).toBe(1);
      expect(helpRow(sidebarView(props({ screen }))), screen).not.toContain("aria-current");
    }
    expect(helpRow(sidebarView(props({ screen: "feed" })))).toContain('class="cnpy-navrow n-help"');
  });

  it("render() feeds it from state.helpMenu and draws the menu at the root, outside the rail", () => {
    const closed = render({ ...initialState(), view: "app" as const });
    expect(closed).not.toContain('data-overlay="help-menu"');
    const html = render({ ...initialState(), view: "app" as const, helpMenu: true });
    expect(html).toContain('class="cnpy-navrow n-help is-open"');
    const aside = html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
    expect(aside).not.toContain('data-overlay="help-menu"');
    expect(html.indexOf('data-overlay="help-menu"')).toBeGreaterThan(html.indexOf("</aside>"));
  });
});

describe("the Help menu (help-menu.ts)", () => {
  const menu = (over: Partial<Parameters<typeof helpMenu>[0]> = {}) => helpMenu({ open: true, screen: "feed", theme: "system", ...over });

  it("is nothing while closed", () => {
    expect(menu({ open: false })).toBe("");
  });

  it("holds Guide, Getting started, Take the tour, What's new, Docs, Report a bug, Request a feature, Theme, Source code and the version, in that order", () => {
    const html = menu();
    const order = ['data-act="goGuide"', 'data-act="gettingStartedOpen"', 'data-act="tourStart"', 'data-act="goReleases"', 'href="/docs/setup"', 'data-act="supportOpen" data-arg="bug"', 'data-act="supportOpen" data-arg="feedback"', 'data-seg="help-theme"', 'href="/source"', "cnpy-helpmenu-ver"];
    for (let i = 1; i < order.length; i++) expect(html.indexOf(order[i]), order[i]).toBeGreaterThan(html.indexOf(order[i - 1]));
    expect(html.indexOf(order[0])).toBeGreaterThan(-1);
    for (const label of ["Guide", "Getting started", "Take the tour", "What&#39;s new", "Docs", "Report a bug", "Request a feature", "Theme", "Source code"]) expect(html, label).toContain(`>${label}<`);
    // The org switcher's pattern: a root overlay with a click-away backdrop, a labelled dialog, `.cnpy-menurow` rows.
    expect(html).toMatch(/^<div data-overlay="help-menu" class="cnpy-helpmenu-layer">\s*<div data-act="helpMenuClose" class="cnpy-helpmenu-back" aria-hidden="true"><\/div>\s*<div id="help-menu" role="dialog" aria-label="Help" data-help-menu class="cnpy-helpmenu cnpy-scroll"/);
    expect((html.match(/ data-help-item[ >]/g) ?? []).length).toBe(8);
    expect((html.match(/class="cnpy-menurow/g) ?? []).length).toBe(8);
    // The two pages outside the app open beside it; the rows that stay are buttons.
    expect((html.match(/<a href="[^"]+" target="_blank" rel="noopener" data-help-item/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/);   // never a button inside a button
    expect(html).not.toContain("—");
  });

  it("Report a bug and Request a feature open the support dialog on their kind, and focus comes back to the Help row", () => {
    expect(menu()).toContain('<button type="button" data-act="supportOpen" data-arg="bug" data-support-trigger="bug" data-help-item aria-haspopup="dialog" class="cnpy-menurow"');
    expect(menu()).toContain('<button type="button" data-act="supportOpen" data-arg="feedback" data-support-trigger="feedback" data-help-item aria-haspopup="dialog" class="cnpy-menurow"');
    // The row in the rail carries the same hook and is first in the page, so the dialog's close finds it.
    expect(sidebarView(props())).toContain('data-help-trigger data-support-trigger="bug"');
  });

  it("the theme is a segmented switch on the person's CHOICE: Light, Dark, System", () => {
    for (const theme of ["light", "dark", "system"] as const) {
      const html = menu({ theme });
      const seg = html.slice(html.indexOf('data-seg="help-theme"'), html.indexOf("</div>", html.indexOf('data-seg="help-theme"')));
      expect([...seg.matchAll(/aria-pressed="(true|false)"[^>]*>([A-Za-z]+)</g)].map((m) => `${m[2]}:${m[1]}`), theme)
        .toEqual(["Light", "Dark", "System"].map((l) => `${l}:${l.toLowerCase() === theme}`));
      // The picked option is inert; the others dispatch the act Settings › Appearance uses.
      expect((seg.match(/data-act="setTheme"/g) ?? []).length).toBe(2);
      expect(seg).not.toContain(`data-act="setTheme" data-arg="${theme}"`);
    }
    expect(menu()).toContain('class="cnpy-seg cnpy-seg--sm cnpy-seg--fill"');
  });

  it("a Sample workspace has no setup of its own, so no Getting started", () => {
    expect(menu({ noList: true })).not.toContain("gettingStartedOpen");
  });

  it("marks the screen on show as the current place", () => {
    expect(menu({ screen: "guide" })).toContain('data-act="goGuide" data-help-item class="cnpy-menurow is-active" aria-current="page"');
    expect(menu({ screen: "releases" })).toContain('data-act="goReleases" data-help-item class="cnpy-menurow is-active" aria-current="page"');
    expect(menu()).not.toContain("aria-current");
  });

  it("ends with the version as release-latest.ts has it (\"Unreleased\" on main)", () => {
    expect(helpVersionLine("0.31")).toBe("Version 0.31");
    expect(helpVersionLine("Unreleased")).toBe("Version Unreleased");
    expect(menu()).toContain(`>${helpVersionLine(LATEST_VERSION)}</div>`);
  });

  it("sits over the Help row with the rail expanded, beside it collapsed, and never past the window", () => {
    const win = { width: 1440, height: 900 }, size = { width: 248, height: 300 };
    // Expanded: left edges aligned, 6px above the row.
    expect(helpMenuPlace({ top: 780, left: 10, right: 218, bottom: 814 }, size, win, false)).toEqual({ left: 10, bottom: 126 });
    // Collapsed: 6px right of the row, bottoms aligned.
    expect(helpMenuPlace({ top: 780, left: 10, right: 54, bottom: 814 }, size, win, true)).toEqual({ left: 60, bottom: 86 });
    // A short window: the menu is pulled down until its top is 8px inside.
    expect(helpMenuPlace({ top: 20, left: 10, right: 218, bottom: 54 }, size, { width: 1440, height: 320 }, false)).toEqual({ left: 10, bottom: 12 });
    // A narrow one: pulled in from the right edge.
    expect(helpMenuPlace({ top: 500, left: 200, right: 280, bottom: 534 }, size, { width: 390, height: 700 }, false).left).toBe(134);
  });

  it("is an overlay surface: --bg-overlay, --border-strong, the menu shadow, the menu layer; still under reduced motion", () => {
    const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";
    expect(rule(".cnpy-helpmenu")).toMatch(/background:var\(--bg-overlay\); border:1px solid var\(--border-strong\); box-shadow:var\(--menu-shadow\)/);
    expect(rule(".cnpy-helpmenu-layer")).toContain("z-index:var(--z-menu)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .cnpy-helpmenu { animation:none; } }");
    expect(css).toContain(".cnpy-helpmenu .cnpy-menurow:focus-visible, .cnpy-helpmenu button:focus-visible { outline:2px solid var(--focus); outline-offset:-2px; }");
    // The rail stays the sunken ground.
    expect(rule(".cnpy-aside")).toContain("background:var(--bg-sunken)");
  });

  it("main.ts: any other act closes it (and the drawer it was opened from); the theme switch inside it does not; the Help row never closes the drawer", () => {
    expect(mainSrc).toContain('if (state.helpMenu && act !== "setTheme") { state.helpMenu = false; state.drawer = false; }');
    expect(mainSrc).toMatch(/act === "orgsMenu" \|\| act === "helpMenu"\) return;/);
    expect(mainSrc).toMatch(/state\.avatarMenu = false;\n  state\.helpMenu = false;/);   // leaveScreen
  });
});
