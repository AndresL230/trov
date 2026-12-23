/**
 * Organizations in the SPA (multitenancy Phase 6): where a page load lands, the org switcher in
 * the sidebar's header, the org picker / first run, the create dialog, that every admin-only
 * control reads the role in the org ON SCREEN, what an org with no repository shows, and that
 * no copy names one particular organization.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../web/src/markdown", () => ({
  renderMarkdown: (s: string) => `<div class="mock-md">${s.replace(/</g, "&lt;")}</div>`,
  renderMarkdownInline: (s: string) => s.replace(/</g, "&lt;"),
  enhance: () => {},
  sanitizeSvg: (s: string) => s,
}));

import css from "../web/src/trov.css?raw";
import { orgSlugFromPath, orgBase, orgHref, resolveLanding, isOrgAdmin, findOrg } from "../web/src/org-context";
import {
  orgSwitcherButton, orgMenu, orgPickerView, acceptLanding, createOrgModal, createOrgErrors, createOrgServerError, NO_GRANT_SENTENCE, inviteSentence,
  lostOrgSentence, blankCreateOrg, CREATE_AI_NOTE, initialOrgsUi, isFirstRun, onlySample, type OrgsUi,
} from "../web/src/org-picker";
import { render, initialState, viewerIsAdmin, viewerOrg, mcpAccessSection, grantListBody, grantScopeDialog, GRANT_MODE_SENTENCE, tokenListBody, type AppState } from "../web/src/render";
import { repoView, type RepoProps } from "../web/src/repo";
import { isDeepLink } from "../web/src/hash";
import { newHandoffView, blankHandoff } from "../web/src/handoffs";
import { artifactsView, artifactRepoOptions, initialArtUi, initialArtCreate, ART_ROUTE_NONE, type ArtProps } from "../web/src/artifacts";
import { membersTab, initialOrgUi, type OrgUi } from "../web/src/org-settings";
import { confirmModal } from "../web/src/confirm";
import { platformDialogs, initialPlat } from "../web/src/platform";
import { setPrimaryRepo, repoUrl, primaryRepo } from "../web/src/github";
import { matchIssueRef } from "../web/src/issue-ref";
import type { Me } from "../web/src/api";
import type { MyInvite, MyOrg, MyOrgsResponse, OrgRole } from "@shared/orgs";
import { PLANS, type MyGrant } from "@shared/plans";
import { HOSTED_INSTANCE_CONFIG, setInstanceConfig } from "../web/src/instance";
import { createOrgsController, type OrgsHost } from "../web/src/org-picker-actions";
import { loadWebChunks } from "./helpers/web-chunks";

// The lazy screens (web-ui.md › The app's bundles) render themselves, not their skeletons.
loadWebChunks();

const sources = import.meta.glob("../web/src/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const acme = (role: OrgRole = "owner"): MyOrg => ({ slug: "acme", name: "Acme Robotics", role });
const mossgrove = (role: OrgRole = "member"): MyOrg => ({ slug: "mossgrove", name: "Mossgrove", role });
const invite = (o: Partial<MyInvite> = {}): MyInvite => ({
  id: 7, org: { slug: "globex", name: "Globex" }, role: "admin", invited_by: "hank", created_at: "2026-10-05T09:00:00.000Z", github_login: "ines-vidal", email: null, ...o,
});
/** A grant (shared/plans.ts): what lets a person create an organization. `mine()` holds one by default. */
const teamGrant = (o: Partial<MyGrant> = {}): MyGrant => ({ id: 4, plan: "team", plan_name: "Pro", entitlements: PLANS.team.entitlements, granted_by: "anya", created_at: "2026-10-05T09:00:00.000Z", expires_at: null, gift_days: null, ...o });
const mine = (o: Partial<MyOrgsResponse> = {}): MyOrgsResponse => ({ orgs: [acme(), mossgrove()], invites: [], superadmin: false, can_create: true, grants: [teamGrant()], free: { can_create: false, owned: null }, ...o });
/** Nothing to create with: no grant, and a Free org owned already (src/plans/free.ts). */
const noGrant = { can_create: false, grants: [], free: { can_create: false, owned: { slug: "acme", name: "Acme" } } };
const me = (orgs: MyOrg[], o: Partial<Me> = {}): Me => ({
  handle: "ines", name: "Ines Vidal", avatar_url: null, color: "fern", identities: [{ provider: "github", label: "ines-vidal", linked_at: "t" }],
  orgs, superadmin: false, pending_invites: 0, ...o,
});
const ui = (o: Partial<OrgsUi> = {}): OrgsUi => ({ ...initialOrgsUi(), ...o });
const app = (o: Partial<AppState> = {}): AppState => ({ ...initialState(), view: "app", me: me([acme("member")]), orgSlug: "acme", ...o });
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");

afterEach(() => { setPrimaryRepo(null); });

// ── where a page load lands ──────────────────────────────────────────────────
describe("the org in the URL", () => {
  it("reads the slug from /<slug>/ (and the old /o/<slug>/…), never from a reserved or deeper path", () => {
    expect(orgSlugFromPath("/acme/")).toBe("acme");
    expect(orgSlugFromPath("/acme")).toBe("acme");
    expect(orgSlugFromPath("/Acme/")).toBe("acme");
    for (const p of ["/platform", "/platform/", "/billing/done", "/pricing", "/feed", "/api", "/o", "/o/", "/acme/anything", "/doc/some-slug"]) expect(orgSlugFromPath(p), p).toBeNull();
    // The address before the prefix was dropped: still read, for a page or link that is on it.
    expect(orgSlugFromPath("/o/acme/")).toBe("acme");
    expect(orgSlugFromPath("/o/acme")).toBe("acme");
    expect(orgSlugFromPath("/o/Acme/anything")).toBe("acme");
    for (const p of ["/", "/terms", "/o/", "/o", "/orgs/acme/", "/o/-bad/", "/o/a/", "/api/o/acme/me"]) expect(orgSlugFromPath(p), p).toBeNull();
  });
  it("writes every in-app URL under the org, with the hash route after it", () => {
    expect(orgBase("acme")).toBe("/acme/");
    expect(orgBase(null)).toBe("/");
    expect(orgHref("acme")).toBe("/acme/");
    expect(orgHref("acme", "#tickets/12")).toBe("/acme/#tickets/12");
    expect(orgHref("acme", "org")).toBe("/acme/#org");
    expect(orgHref("acme", "#")).toBe("/acme/");
  });
});

describe("resolveLanding — /, /<slug>/, old deep links", () => {
  it("one org: `/` (and an old `/#tickets/12`) opens it, to be rewritten under its path", () => {
    expect(resolveLanding({ pathSlug: null, orgs: [mossgrove()] })).toEqual({ kind: "org", slug: "mossgrove", rewrite: true });
    // A stale last-used slug changes nothing for a one-org person.
    expect(resolveLanding({ pathSlug: null, orgs: [mossgrove()], lastUsed: "gone" })).toEqual({ kind: "org", slug: "mossgrove", rewrite: true });
  });
  it("several orgs: the last one opened in this browser, if they are still in it; otherwise the picker", () => {
    const orgs = [acme(), mossgrove()];
    expect(resolveLanding({ pathSlug: null, orgs, lastUsed: "mossgrove" })).toEqual({ kind: "org", slug: "mossgrove", rewrite: true });
    expect(resolveLanding({ pathSlug: null, orgs, lastUsed: "left-that-one" })).toEqual({ kind: "picker", lost: null });
    expect(resolveLanding({ pathSlug: null, orgs })).toEqual({ kind: "picker", lost: null });
  });
  it("only a Sample workspace: the picker from `/`, whatever was opened last — and the sample when it is asked for", () => {
    const sample: MyOrg = { slug: "sample-ines", name: "Sample workspace", role: "owner", sample: true };
    const attic: MyOrg = { slug: "attic", name: "Attic Co", role: "owner", archived: true };
    const orgs = [sample];
    expect(resolveLanding({ pathSlug: null, orgs })).toEqual({ kind: "picker", lost: null });
    expect(resolveLanding({ pathSlug: null, orgs, lastUsed: "sample-ines" })).toEqual({ kind: "picker", lost: null });
    // Its own path, the org they signed in from, a link to a screen of it.
    expect(resolveLanding({ pathSlug: "sample-ines", orgs })).toEqual({ kind: "org", slug: "sample-ines", rewrite: false });
    expect(resolveLanding({ pathSlug: null, orgs, returnOrg: "sample-ines" })).toEqual({ kind: "org", slug: "sample-ines", rewrite: true });
    expect(resolveLanding({ pathSlug: null, orgs, deepLink: true })).toEqual({ kind: "org", slug: "sample-ines", rewrite: true });
    // An archived organization is not one to work in, but it is not the sample either: last opened, it opens.
    expect(resolveLanding({ pathSlug: null, orgs: [sample, attic], lastUsed: "sample-ines" })).toEqual({ kind: "picker", lost: null });
    expect(resolveLanding({ pathSlug: null, orgs: [sample, attic], lastUsed: "attic" })).toEqual({ kind: "org", slug: "attic", rewrite: true });
    // With a real organization too, nothing changed: the last one opened, the sample included.
    expect(resolveLanding({ pathSlug: null, orgs: [sample, acme()], lastUsed: "sample-ines" })).toEqual({ kind: "org", slug: "sample-ines", rewrite: true });
  });
  it("a link to a screen is a deep link; no hash, Home, the guided setup and junk are not", () => {
    for (const h of ["#tickets/12", "#settings", "#org/general", "#library", "#guide"]) expect(isDeepLink(h), h).toBe(true);
    for (const h of ["", "#", "#home", "#welcome", "#welcome/agent", "#nope"]) expect(isDeepLink(h), h).toBe(false);
  });
  it("no org: the picker", () => {
    expect(resolveLanding({ pathSlug: null, orgs: [], lastUsed: "acme" })).toEqual({ kind: "picker", lost: null });
  });
  it("/<slug>/: that org when it is theirs (nothing to rewrite); not theirs → the picker, naming it", () => {
    expect(resolveLanding({ pathSlug: "acme", orgs: [acme(), mossgrove()], lastUsed: "mossgrove" })).toEqual({ kind: "org", slug: "acme", rewrite: false });
    expect(resolveLanding({ pathSlug: "globex", orgs: [acme()] })).toEqual({ kind: "picker", lost: "globex" });
    expect(resolveLanding({ pathSlug: "globex", orgs: [] })).toEqual({ kind: "picker", lost: "globex" });
  });
  it("after sign-in the org they signed in FROM wins over last-used — if they are in it", () => {
    const orgs = [acme(), mossgrove()];
    expect(resolveLanding({ pathSlug: null, orgs, lastUsed: "acme", returnOrg: "mossgrove" })).toEqual({ kind: "org", slug: "mossgrove", rewrite: true });
    expect(resolveLanding({ pathSlug: null, orgs, lastUsed: "acme", returnOrg: "globex" })).toEqual({ kind: "org", slug: "acme", rewrite: true });
  });
});

// ── the switcher ─────────────────────────────────────────────────────────────
describe("the org switcher — the sidebar's header", () => {
  it("names the current org on a real button that opens the menu, with an accessible name", () => {
    const html = orgSwitcherButton({ org: acme(), open: false, invites: 0, collapsed: false });
    expect(html).toMatch(/<button type="button" data-act="orgsMenu"[^>]*aria-haspopup="dialog" aria-expanded="false" aria-controls="orgs-menu" aria-label="Acme Robotics: switch organization"/);
    expect(html).toContain('<span class="cnpy-lbl cnpy-orgsw-n">Acme Robotics</span>');
    expect(html).toContain('data-tip="Acme Robotics: switch organization"');   // the collapsed rail's tooltip
    expect(orgSwitcherButton({ org: acme(), open: true, invites: 0, collapsed: false })).toContain('aria-expanded="true"');
  });
  it("counts pending invitations on the button (hidden at 0, like every rail badge)", () => {
    expect(orgSwitcherButton({ org: acme(), open: false, invites: 2, collapsed: false })).toContain('<span class="cnpy-lbl cnpy-badge" data-n="2" title="2 pending invitations">2</span>');
    expect(orgSwitcherButton({ org: acme(), open: false, invites: 0, collapsed: false })).toContain('data-n="0"');
  });
  it("is the SAME element tree collapsed or not, and with an org or without", () => {
    const skeleton = (html: string) => (html.match(/<\/?[a-z][a-z0-9]*/gi) ?? []).join(" ");
    const base = skeleton(orgSwitcherButton({ org: acme(), open: false, invites: 0, collapsed: false }));
    expect(skeleton(orgSwitcherButton({ org: acme(), open: true, invites: 3, collapsed: true }))).toBe(base);
    expect(skeleton(orgSwitcherButton({ org: null, open: false, invites: 0, collapsed: false }))).toBe(base);
  });
  it("an ARCHIVED org on screen says so on the button, and a live one shows nothing", () => {
    const html = orgSwitcherButton({ org: { ...acme(), archived: true }, open: false, invites: 0, collapsed: false });
    expect(html).toContain('<span class="cnpy-lbl cnpy-orgsw-arch" data-n="1"');
    expect(html).toContain(">Archived<");
    expect(html).toContain('aria-label="Acme Robotics, archived: switch organization"');
    // Live: the same node, hidden by data-n="0" (the badge's idiom), so the rail's DOM does not change shape.
    const live = orgSwitcherButton({ org: acme(), open: false, invites: 0, collapsed: false });
    expect(live).toContain('<span class="cnpy-lbl cnpy-orgsw-arch" data-n="0"');
    expect(rules).toContain('.cnpy-orgsw-arch[data-n="0"] { display:none; }');
    const skeleton = (h: string) => (h.match(/<\/?[a-z][a-z0-9]*/gi) ?? []).join(" ");
    expect(skeleton(html)).toBe(skeleton(live));
  });
  it("escapes an org's name", () => {
    const html = orgSwitcherButton({ org: { slug: "x1", name: `<img src=x onerror="1">`, role: "member" }, open: false, invites: 0, collapsed: false });
    expect(html).not.toContain("<img");
  });

  it("render(): the rail carries it under the logo — expanded, collapsed and in the phone drawer — and no Org settings row", () => {
    for (const over of [{}, { collapsed: true }, { phone: true, narrow: true, drawer: true }] as Partial<AppState>[]) {
      const html = render(app(over));
      const aside = html.slice(html.indexOf('<aside class="cnpy-aside"'), html.indexOf("</aside>"));
      expect(aside.indexOf("cnpy-orgslot")).toBeGreaterThan(aside.indexOf("cnpy-logo"));
      expect(aside.indexOf("cnpy-orgslot")).toBeLessThan(aside.indexOf("cnpy-navlist"));
      expect(aside).toContain("Acme Robotics");
      expect(aside).not.toContain('data-act="orgGo"');
      expect(aside).not.toContain(">Organization<");
    }
    expect(render(app({ screen: "org" }))).toContain('class="cnpy-orgslot is-active"');
  });
  it("CSS: the collapsed rail keeps the tile, the menu clears the rail and sits above the phone drawer, short windows tighten the rail", () => {
    expect(rules).toContain('[data-collapsed="1"] .cnpy-orgsw-b {');
    expect(rules).toContain('[data-collapsed="1"] .cnpy-orgmenu { top:56px; left:70px;');
    expect(rules).toMatch(/\.cnpy-orgmenu-layer \{ position:fixed; inset:0; z-index:var\(--z-menu\); \}/);   // --z-menu (95) is over the drawer, --z-drawer (90)
    expect(rules).toContain("@media (max-height: 990px)");
    expect(rules).toContain("@media (max-height: 850px)");
    expect(rules).toMatch(/\.cnpy-orgmenu \.cnpy-menurow:focus-visible[^{]*\{ outline:2px solid/);
  });
  it("CSS: the button fills the rail's row whatever the name, and the name truncates; its menu is a narrow panel", () => {
    const rule = (sel: string) => rules.match(new RegExp(`(?:^|\\} )${sel.replace(/[.[\]"=]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
    const btn = rule(".cnpy-orgsw-b");
    expect(btn).toContain(" width:100%;");          // the owner's ruling: the chip is NOT sized to the name
    expect(btn).not.toContain("fit-content");
    expect(btn).toContain("overflow:hidden;");
    const name = rule(".cnpy-orgsw-n");
    expect(name).toContain("flex:1;");
    expect(name).toContain("white-space:nowrap; overflow:hidden; text-overflow:ellipsis;");
    // The menu the chip opens is 248px (was 316px): a little wider than the chip, not a wide sheet.
    expect(rule(".cnpy-orgmenu")).toContain(" width:248px; max-width:calc(100 * var(--vw) - 20px);");
  });
  it("CSS: the rail is 228px expanded and 64px collapsed; the phone drawer keeps its own width", () => {
    expect(rules).toMatch(/\.cnpy-aside \{ --side-t:\.24s; [^}]*\bwidth:228px; [^}]*transition:width var\(--side-t\) var\(--side-e\);/);
    expect(rules).toContain('[data-collapsed="1"] .cnpy-aside { width:64px; }');
    expect(rules).toMatch(/\[data-phone="1"\] \.cnpy-aside \{[^}]*width:min\(292px, calc\(100 \* var\(--vw\) - 48px\)\);/);
  });
});

describe("the switcher's menu", () => {
  const menu = (orgs: MyOrgsResponse | null, u: Partial<OrgsUi> = {}, current: string | null = "acme") =>
    orgMenu({ orgs, mine: [acme(), mossgrove()], current, status: orgs ? "ok" : "loading", ui: ui({ menu: true, ...u }) });

  it("is not rendered until it is opened", () => {
    expect(orgMenu({ orgs: mine(), mine: [], current: "acme", status: "ok", ui: ui() })).toBe("");
    // A superadmin's menu ends with a plain link to the Platform area's own page; nobody else's does.
    const forSuper = orgMenu({ orgs: mine(), mine: [], current: "acme", status: "ok", ui: ui({ menu: true }), superadmin: true });
    expect(forSuper).toMatch(/<a href="\/platform\/" data-orgs-item data-orgs-platform class="cnpy-menurow"[^>]*>[\s\S]*?Platform<\/span><\/a>/);
    expect(orgMenu({ orgs: mine(), mine: [], current: "acme", status: "ok", ui: ui({ menu: true }) })).not.toContain("/platform/");
  });
  it("lists my orgs with MY role in each; each row is a real link to that org, the current one marked", () => {
    const html = menu(mine());
    expect(html).toContain('role="dialog" aria-label="Organizations"');
    expect(html).toMatch(/<a href="\/acme\/" data-act="orgsSwitch" data-arg="acme" data-orgs-item class="cnpy-menurow is-active" aria-current="true"/);
    expect(html).toMatch(/<a href="\/mossgrove\/" data-act="orgsSwitch" data-arg="mossgrove" data-orgs-item class="cnpy-menurow"/);
    expect(html).toContain(">Owner<");
    expect(html).toContain(">Member<");
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });
  it("shows the list from sign-in until GET /api/orgs lands — never an empty menu", () => {
    const html = menu(null);
    expect(html).toContain("Acme Robotics");
    expect(html).toContain("Mossgrove");
    expect(html).not.toContain("Create organization");
  });
  it("pending invitations say who invited me and as what, with Accept and Decline", () => {
    const html = menu(mine({ invites: [invite()] }));
    expect(html).toContain("Invitations");
    expect(html).toContain("Globex");
    expect(html).toContain("@hank invited you to join as an admin");
    expect(html).toMatch(/data-act="orgsInvite" data-arg="accept:7"[^>]*aria-label="Accept the invitation to Globex"/);
    expect(html).toMatch(/data-act="orgsInvite" data-arg="decline:7"[^>]*aria-label="Decline the invitation to Globex"/);
    expect(menu(mine())).not.toContain("Invitations");
    // While one is being answered both of its buttons wait.
    const busy = menu(mine({ invites: [invite()] }), { inviteBusy: 7 });
    expect(busy).toContain("Joining…");
    expect(busy.match(/data-act="orgsInvite"[^>]* disabled/g)).toHaveLength(2);
    expect(menu(mine({ invites: [invite()] }), { inviteError: "It was revoked." })).toContain('role="alert"');
  });
  it("holds Org settings (the rail's old entry) and Create organization", () => {
    const html = menu(mine());
    expect(html).toMatch(/<button type="button" data-act="orgsSettings" data-orgs-item class="cnpy-menurow"[^>]*>[\s\S]*?Org settings/);
    expect(html).toMatch(/<button type="button" data-act="orgsCreateOpen" data-orgs-item class="cnpy-menurow"[^>]*>[\s\S]*?Create organization/);
  });
  it("without a usable grant there is no Create row at all — creating an organization takes one", () => {
    const html = menu(mine(noGrant));
    expect(html).not.toContain("orgsCreateOpen");
    expect(html).not.toContain("Create organization");
    expect(html).toContain("Org settings");
  });
  it("its backdrop closes it", () => {
    expect(menu(mine())).toContain('<div data-act="orgsMenuClose" class="cnpy-orgmenu-back" aria-hidden="true"></div>');
  });
  it("render(): the menu is a root-level overlay, outside the rail that would clip it", () => {
    const html = render(app({ orgsUi: ui({ menu: true }), myOrgs: { status: "ok", data: mine() } }));
    const at = html.indexOf('data-overlay="orgs-menu"');
    expect(at).toBeGreaterThan(html.indexOf("</aside>"));
    expect(render(app())).not.toContain('data-overlay="orgs-menu"');
  });
});

// ── the picker ───────────────────────────────────────────────────────────────
describe("the org picker / first run", () => {
  const picker = (orgs: MyOrgsResponse | null, o: { mine?: MyOrg[]; ui?: Partial<OrgsUi>; hash?: string; status?: "ok" | "loading" | "error"; who?: Me } = {}) =>
    orgPickerView({ me: o.who ?? me(o.mine ?? orgs?.orgs ?? []), mine: o.mine ?? orgs?.orgs ?? [], orgs, status: o.status ?? (orgs ? "ok" : "loading"), ui: ui(o.ui), hash: o.hash ?? "" });

  it("ARCHIVED orgs leave the switcher and live under Archived on the picker", () => {
    const archived: MyOrg = { slug: "attic", name: "Attic Co", role: "owner", archived: true };
    const data = mine({ orgs: [acme(), archived] });

    // The menu: only the orgs there is work to do in…
    const menu = orgMenu({ orgs: data, mine: data.orgs, current: "acme", status: "ok", ui: ui({ menu: true }) });
    expect(menu).toContain("Acme Robotics");
    expect(menu).not.toContain("Attic Co");
    // …except the one you are IN: an archived org is still open and readable, so it stays switch-to-able.
    expect(orgMenu({ orgs: data, mine: data.orgs, current: "attic", status: "ok", ui: ui({ menu: true }) })).toContain("Attic Co");

    // The picker: its own section at the end, with the mark and how to get it back.
    const page = picker(data);
    expect(page).toContain(">Archived<");
    expect(page).toContain("Attic Co");
    expect(page).toContain("An owner can restore one in its Org settings");
    expect(page.indexOf("Attic Co")).toBeGreaterThan(page.indexOf("Acme Robotics"));
    // It counts for the greeting but not for "Your organizations".
    expect(page).toContain("Choose an organization");
    const onlyArchived = picker(mine({ orgs: [archived] }));
    expect(onlyArchived).toContain("Choose an organization");
    expect(onlyArchived).not.toContain("Your organizations");
  });
  it("accepting lands on the org's guided setup: an owner's and admin's first step, a member's own", () => {
    const inv = (role: "owner" | "admin" | "member") => ({ org: { slug: "acme", name: "Acme" }, role });
    expect(acceptLanding(inv("owner"))).toBe("/acme/#welcome");
    expect(acceptLanding(inv("admin"))).toBe("/acme/#welcome");
    expect(acceptLanding(inv("member"))).toBe("/acme/#welcome/agent");
  });
  it("a superadmin — with no organization at all — is offered the Platform area; nobody else is", () => {
    const none = mine({ orgs: [], invites: [], superadmin: true });
    const html = orgPickerView({ me: me([]), mine: [], orgs: none, status: "ok", ui: ui(), hash: "", superadmin: true });
    expect(html).toContain("data-orgs-platform");
    expect(html).toMatch(/<a href="\/platform\/"[^>]*>Open Platform<\/a>/);
    expect(html).toContain("No membership needed.");
    expect(picker(mine({ orgs: [], invites: [] }))).not.toContain("/platform/");
  });
  it("NOTHING AT ALL: says what Trov is for and how to get invited — by this person's own login; creating one is not offered", () => {
    const html = picker(mine({ orgs: [], invites: [], ...noGrant }));
    expect(html).toContain("Welcome to Trov, Ines");
    expect(html).toContain("Trov is a team&#39;s working memory");
    expect(html).toContain("Everything in it belongs to an organization.");
    expect(html).not.toContain("orgsCreateOpen");
    expect(html).toContain("Wait for an invitation");
    expect(html).not.toContain("Or wait for an invitation");
    expect(html).toContain("ask one of its admins to invite your GitHub login (ines-vidal)");
    expect(html).not.toContain("Your organizations");
    expect(html).not.toContain("Invitations");
  });
  it("a Google-only person is told to be invited by their email", () => {
    const who = me([], { identities: [{ provider: "google", label: "ines@acme.dev", linked_at: "t" }] });
    expect(picker(mine({ orgs: [] }), { who })).toContain("invite your email (ines@acme.dev)");
  });
  it("SEVERAL ORGS: each is a real link that keeps the hash of the link that brought them here", () => {
    const html = picker(mine(), { hash: "#tickets/12" });
    expect(html).toContain("Choose an organization");
    expect(html).toContain("Your organizations");
    expect(html).toMatch(/<a href="\/acme\/#tickets\/12" data-act="orgsSwitch" data-arg="acme" class="cnpy-orgs-row" aria-label="Open Acme Robotics"/);
    expect(html).toContain('href="/mossgrove/#tickets/12"');
    expect(html).toContain("/acme/");
    expect(html).toContain(">Owner<");
    expect(html).not.toContain("Or wait for an invitation");
    expect(html).not.toContain("Welcome to Trov");
  });
  it("ONE ORG (the URL named another): its row, and the sentence about the one that did not open", () => {
    const html = picker(mine({ orgs: [mossgrove()] }), { ui: { lost: "globex" } });
    expect(html).toContain("That organization didn&#39;t open");
    expect(html).toContain(lostOrgSentence("globex").replace(/'/g, "&#39;"));
    expect(lostOrgSentence("globex")).toBe("You don't have access to “globex”. It may have been suspended, you may have been removed from it, or the link may be wrong.");
    expect(html).toContain('href="/mossgrove/"');
    expect(html.match(/class="cnpy-orgs-row"/g)).toHaveLength(1);
  });
  it("INVITATIONS: who invited me, to what and as what, with Accept and Decline — also for a person with no org yet", () => {
    const html = picker(mine({ orgs: [], invites: [invite(), invite({ id: 8, org: { slug: "initech", name: "Initech" }, role: "member", invited_by: "bill", github_login: null, email: "ines@acme.dev" })] }));
    expect(html).toContain("You&#39;ve been invited.");
    expect(html).toContain("@hank invited you to join as an admin");
    expect(html).toContain("@bill invited you to join as a member");
    expect(html).toContain("sent to @ines-vidal");
    expect(html).toContain("sent to ines@acme.dev");
    expect(html).toContain('data-arg="accept:7"');
    expect(html).toContain('data-arg="decline:8"');
    expect(html).not.toContain("Or wait for an invitation");
    expect(inviteSentence(invite({ role: "owner" }))).toBe("@hank invited you to join as an owner");
  });
  it("NO GRANT, with an organization already: nothing about creating one — not a button, not a sentence", () => {
    const html = picker(mine({ orgs: [acme()], ...noGrant }));
    expect(html).not.toContain("orgsCreateOpen");
    expect(html).not.toMatch(/set up an organization|Create an organization/i);
  });
  it("before GET /api/orgs lands it shows what sign-in already knew, and says it is loading; a failure offers a retry", () => {
    const loading = picker(null, { mine: [acme()] });
    expect(loading).toContain("Acme Robotics");
    expect(loading).toContain("Loading your organizations");
    expect(loading).not.toContain("orgsCreateOpen");
    const failed = picker(null, { mine: [], status: "error" });
    expect(failed).toContain("Couldn't load your invitations.");
    expect(failed).toContain('data-act="orgsReload"');
  });
  it("always says who is signed in and offers Sign out", () => {
    const html = picker(mine({ orgs: [] }));
    expect(html).toContain("@ines");
    expect(html).toContain('data-act="signOut"');
  });
  it("render(): view `orgs` is the picker alone — no app shell, no sidebar", () => {
    const html = render({ ...initialState(), view: "orgs", me: me([]), myOrgs: { status: "ok", data: mine({ orgs: [] }) } });
    expect(html).toContain('data-screen-label="Organizations"');
    // The only app shell on the page is the inert backdrop behind the card: no live sidebar.
    expect((html.match(/class="cnpy-shell"/g) ?? []).length).toBe(1);
    expect(html).toMatch(/<div class="cnpy-fr-bg" aria-hidden="true" inert><div class="cnpy-shell"/);
    // The create dialog opens over it.
    expect(render({ ...initialState(), view: "orgs", me: me([]), orgsUi: ui({ create: blankCreateOrg() }) })).toContain('data-overlay="orgs-create"');
  });
  it("fits a phone: one column, the card from the top of the page, an invitation's buttons on their own full-width row", () => {
    expect(rules).toMatch(/@media \(max-width: 640px\) \{ \.cnpy-orgs \{ align-items:flex-start; padding:max\(16px, env\(safe-area-inset-top\)\) 12px/);
    expect(rules).toContain(".cnpy-orgs-inv > div:last-child { width:100%; }");
    expect(rules).toContain(".cnpy-orgs-col { width:100%; max-width:660px; min-width:0; }");
  });
  it("is one card in the middle of the window: the brand banner, what to do, who is signed in", () => {
    const html = render({ ...initialState(), view: "orgs", me: me([]), myOrgs: { status: "ok", data: mine({ orgs: [] }) } });
    const [banner, body, foot] = ["cnpy-orgs-banner", "cnpy-orgs-body", "cnpy-orgs-foot"].map((c) => html.indexOf(`class="${c}"`));
    expect(banner).toBeGreaterThan(html.indexOf("cnpy-orgs-card"));
    expect(body).toBeGreaterThan(banner);
    expect(foot).toBeGreaterThan(body);
    // The welcome and the mark are IN the banner; the sign-out is in the foot.
    expect(html.slice(banner, body)).toContain("Welcome to Trov");
    expect(html.slice(banner, body)).toContain("<svg");
    expect(html.slice(foot)).toContain('data-act="signOut"');
    // A first run can step back to "how you'll appear"; someone choosing among their orgs has no such step.
    expect(html.slice(foot)).toMatch(/data-act="onbBack"[^>]*>Back</);
    expect(render({ ...initialState(), view: "orgs", me: me([{ slug: "acme", name: "Acme", role: "member", logo_url: null }]) })).not.toContain('data-act="onbBack"');
    // Behind the card: the app itself, inert and hidden from assistive tech.
    expect(html).toMatch(/<div class="cnpy-fr-bg" aria-hidden="true" inert><div class="cnpy-shell"/);
    // The backdrop is the app's own markup, so a screen's entrance, skeleton and hover rules all match
    // inside it; none may play there (each step of the guided setup re-arms the entrance on the root).
    expect(rules).toContain(".cnpy-fr-bg, .cnpy-fr-bg *, .cnpy-fr-bg *::before, .cnpy-fr-bg *::after { animation:none !important; transition:none !important; }");
    // The morphing box wears the card's own shadow, so the shadow resizes with it and never pops in after.
    const shadow = /(?<!\] )\.cnpy-orgs-card \{ box-shadow:([^;]+); \}/.exec(rules)?.[1]; // the light rule, not the dark override
    expect(shadow).toBeDefined();
    expect(rules).toContain(`::view-transition-group(first-run-card) { overflow:clip; box-shadow:${shadow}; }`);
    // Patched in place while it stays this page (morph.ts): a keystroke in the dialog over it rebuilds nothing.
    expect(html).toMatch(/<div class="cnpy-orgs" data-morph="orgs"/);
    // The window is the card's frame, so a first run does not scroll the page.
    expect(rules).toMatch(/\.cnpy-orgs \{ min-height:calc\(100 \* var\(--vh\)\); min-height:calc\(100 \* var\(--dvh\)\); box-sizing:border-box; display:flex; align-items:center; justify-content:center;/);
  });
});

describe("create an organization — the Add organization dialog's rules, minus the admin", () => {
  it("a labelled name and address, each with its help; the slug is shown as the link it becomes", () => {
    const html = createOrgModal({ ...blankCreateOrg(), name: "Acme Robotics", slug: "acme-robotics" });
    expect(html).toContain('role="dialog" aria-modal="true" aria-labelledby="orgs-create-t" aria-describedby="orgs-create-d"');
    expect(html).toContain('<label for="orgs-create-name"');
    expect(html).toContain('<label for="orgs-create-slug"');
    expect(html).toContain("/acme-robotics/");
    expect(html).toContain("You become its owner");
    expect(html).toMatch(/<button type="button" data-act="orgsCreateSubmit" class="cnpy-accentbtn"[^>]*>Create organization<\/button>/);
    expect(html).not.toContain("Org admin");
  });
  it("validates as the superadmin's dialog does", () => {
    expect(createOrgErrors({ name: "", slug: "" })).toEqual({ name: "Enter the organization's name.", slug: "Enter a handle. It is the organization's address." });
    expect(createOrgErrors({ name: "Acme", slug: "A B" }).slug).toContain("lowercase letters, digits and hyphens");
    expect(createOrgErrors({ name: "Acme", slug: "api" }).slug).toBe("“api” is reserved. Pick another handle.");
    expect(createOrgErrors({ name: "Acme", slug: "acme" })).toEqual({});
    // The live check already said it is taken: Create says so without asking the server again.
    expect(createOrgErrors({ name: "Acme", slug: "acme", check: "taken" })).toEqual({ slug: "“acme” is taken. Pick another handle." });
    expect(createOrgErrors({ name: "Acme", slug: "acme", check: "available" })).toEqual({});
  });
  it("puts a server refusal beside the field it is about", () => {
    const d = { slug: "acme" };
    expect(createOrgServerError("slug_taken", d)).toEqual({ slug: "“acme” is taken. Pick another handle." });
    expect(createOrgServerError("reserved_slug", d).slug).toContain("reserved");
    expect(createOrgServerError("invalid_name", d).name).toContain("1 to 80 characters");
    // The grant behind the dialog went (used in another tab, revoked, expired) while it was open.
    expect(createOrgServerError("no_grant", d)).toEqual({ form: NO_GRANT_SENTENCE });
    expect(NO_GRANT_SENTENCE).toContain("Ask Trov if you need one.");
    expect(createOrgServerError("", d).form).toContain("wasn't created");
    // The field is the organization's HANDLE, with the live answer beside its label.
    const fresh = createOrgModal({ ...blankCreateOrg(), name: "Acme", slug: "acme", check: "available" });
    expect(fresh).toContain('<label for="orgs-create-slug"');
    expect(fresh).toMatch(/>Handle<\/label>\s*<span data-orgs-handle-check="available"[^>]*>available<\/span>/);
    expect(fresh).not.toContain(">Address<");
    expect(createOrgModal({ ...blankCreateOrg(), slug: "acme", check: "checking" })).toContain("checking…");
    expect(createOrgModal(blankCreateOrg())).toMatch(/data-orgs-handle-check="idle"[^>]*><\/span>/);
    const html = createOrgModal({ ...blankCreateOrg(), name: "Acme", slug: "acme", check: "taken", errors: { slug: "“acme” is taken. Pick another handle." } });
    expect(html).toMatch(/id="orgs-create-slug"[^>]*aria-invalid="true" aria-describedby="orgs-create-slug-err"/);
    expect(html).toContain('<div id="orgs-create-slug-err" role="alert"');
  });
  it("says AI is on and who is sent what, with the switch to turn it off here; the choice is the draft's", () => {
    const on = createOrgModal(blankCreateOrg());
    expect(blankCreateOrg().ai).toBe(true);
    expect(on).toContain('data-orgs-ai="on"');
    expect(on).toMatch(/<button type="button" aria-describedby="orgs-create-ai-h" data-act="orgsCreateAi" role="switch" aria-checked="true" aria-label="AI for this organization"/);
    expect(on).toContain(`<div id="orgs-create-ai-h"`);
    expect(on).toContain(CREATE_AI_NOTE);
    for (const said of ["Anthropic", "TypeSafe AI", "Ask Trov", "Org settings › AI"]) expect(CREATE_AI_NOTE).toContain(said);
    expect(CREATE_AI_NOTE).not.toContain("\u2014");
    expect(on).toMatch(/<a href="\/privacy#sharing" target="_blank" rel="noopener"[^>]*>What is sent<\/a>/);
    const off = createOrgModal({ ...blankCreateOrg(), ai: false });
    expect(off).toContain('data-orgs-ai="off"');
    expect(off).toContain('role="switch" aria-checked="false"');
    // The same on every path: Free, a grant.
    expect(createOrgModal(blankCreateOrg(null, true))).toContain('data-act="orgsCreateAi"');
    // While it is creating, the switch is held (and keeps the focus).
    expect(createOrgModal({ ...blankCreateOrg(), busy: true })).toMatch(/data-act="orgsCreateAi" role="switch"[^>]*aria-disabled="true"/);
  });
  it("a Trov with no Anthropic key says nothing about AI; one run by someone else does not link trov.dev's policy", () => {
    try {
      setInstanceConfig({ ...HOSTED_INSTANCE_CONFIG, selfHosted: true, legalEntity: null, legalPages: false, ai: false });
      const none = createOrgModal(blankCreateOrg());
      expect(none).not.toContain("orgsCreateAi");
      expect(none).not.toContain("Anthropic");
      setInstanceConfig({ ...HOSTED_INSTANCE_CONFIG, selfHosted: true, legalEntity: null, legalPages: false, ai: true });
      const own = createOrgModal(blankCreateOrg());
      expect(own).toContain('data-act="orgsCreateAi"');
      expect(own).not.toContain("/privacy");
    } finally { setInstanceConfig(HOSTED_INSTANCE_CONFIG); }
  });
  it("the switch flips the draft, and Create sends the choice; with no key here nothing about AI is sent", async () => {
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal("document", { addEventListener: () => {} });
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ ok: true, org: { slug: "acme", name: "Acme", role: "owner", logo_url: null } }, { status: 201 });
    });
    try {
      const create = async (flips: number) => {
        const state = { ...initialState(), view: "orgs" as const, orgsUi: ui({ create: { ...blankCreateOrg(null, true), name: "Acme", slug: "acme" } }) } as AppState;
        const went = new Promise<string>((go) => {
          const c = createOrgsController({
            state, mount: { querySelector: () => null } as unknown as HTMLElement, rerender: () => {}, flash: () => {}, unauth: () => {},
            reloadOrgs: async () => null, go, openSettings: () => {},
          } satisfies OrgsHost);
          for (let i = 0; i < flips; i++) c.act("orgsCreateAi", null, null);
          expect(state.orgsUi.create!.ai).toBe(flips % 2 === 0);
          c.act("orgsCreateSubmit", null, null);
          c.act("orgsCreateAi", null, null); // on its way: a press changes nothing
          expect(state.orgsUi.create!.ai).toBe(flips % 2 === 0);
        });
        expect(await went).toBe("/acme/#welcome");
      };
      await create(0);
      await create(1);
      await create(2);
      setInstanceConfig({ ...HOSTED_INSTANCE_CONFIG, selfHosted: true, ai: false });
      await create(0);
      expect(sent).toEqual([
        { slug: "acme", name: "Acme", plan: "free", ai: true },
        { slug: "acme", name: "Acme", plan: "free", ai: false },
        { slug: "acme", name: "Acme", plan: "free", ai: true },
        { slug: "acme", name: "Acme", plan: "free" },
      ]);
    } finally { setInstanceConfig(HOSTED_INSTANCE_CONFIG); vi.unstubAllGlobals(); }
  });
  it("while it is creating, every control waits", () => {
    const html = createOrgModal({ ...blankCreateOrg(), name: "Acme", slug: "acme", busy: true });
    expect(html).toContain("Creating…");
    expect(html.match(/<input[^>]* disabled/g)).toHaveLength(2);
    expect(html).toMatch(/data-act="orgsCreateSubmit" disabled aria-busy="true"/);
  });
});

// ── the role comes from the org ──────────────────────────────────────────────
describe("admin = admin or owner of the org on screen", () => {
  it("isOrgAdmin / viewerIsAdmin", () => {
    expect(isOrgAdmin(acme("owner"))).toBe(true);
    expect(isOrgAdmin(acme("admin"))).toBe(true);
    expect(isOrgAdmin(acme("member"))).toBe(false);
    expect(isOrgAdmin(null)).toBe(false);
    expect(findOrg([acme()], "acme")?.name).toBe("Acme Robotics");
    const s = (orgSlug: string | null, orgs: MyOrg[], superadmin = false) => ({ orgSlug, myOrgs: { status: "idle" as const, data: null }, me: me(orgs, { superadmin }) });
    expect(viewerIsAdmin(s("acme", [acme("admin"), mossgrove("member")]))).toBe(true);
    expect(viewerIsAdmin(s("mossgrove", [acme("admin"), mossgrove("member")]))).toBe(false);   // admin elsewhere
    expect(viewerIsAdmin(s("mossgrove", [mossgrove("member")], true))).toBe(false);            // a superadmin is not an org admin
    expect(viewerIsAdmin(s(null, [acme("owner")]))).toBe(false);
    expect(viewerOrg(s("mossgrove", [acme(), mossgrove()]))?.name).toBe("Mossgrove");
  });
  it("a role changed since sign-in is read from GET /api/orgs", () => {
    const s = { orgSlug: "acme", me: me([acme("member")]), myOrgs: { status: "ok" as const, data: mine({ orgs: [acme("admin")] }) } };
    expect(viewerIsAdmin(s)).toBe(true);
  });

  const two = (role: OrgRole, over: Partial<AppState> = {}) => app({ me: me([{ ...acme(role) }, mossgrove("owner")]), ...over });
  it("My Work's Sync GitHub is an admin's", () => {
    expect(render(two("admin", { screen: "mywork" }))).toContain('data-act="syncToggle"');
    expect(render(two("owner", { screen: "mywork" }))).toContain('data-act="syncToggle"');
    expect(render(two("member", { screen: "mywork" }))).not.toContain("syncToggle");   // an OWNER of the other org
  });
  it("Org settings: the member directory for everyone; the email digests, the logins to match and member management for an admin only", () => {
    const task = { login: "octo-drifter", first_seen: "2026-09-27T00:00:00Z", status: "pending", resolved_at: null, resolved_by: null, sample: [] } as never;
    const members = { status: "ok" as const, data: [{ handle: "ines", name: "Ines Vidal", color: "fern" as const, avatar_url: null, role: "member" as const, title: "Designer", joined_at: "2026-10-01T10:00:00.000Z" }] };
    const page = (role: OrgRole, tab: "members" | "notifications") => render(two(role, {
      screen: "org", org: { ...initialState().org, slug: "acme", tab, members, invites: { status: "ok", data: [] } },
      identityTasks: { status: "ok", data: [task] }, persons: { status: "ok", data: [{ handle: "ines", name: "Ines Vidal", color: "fern", avatar_url: null, role: "Designer" }] },
    }));
    const main = (html: string) => html.slice(html.indexOf("</header>"), html.indexOf('class="cnpy-scrim"'));
    const admin = main(page("admin", "members")), member = main(page("member", "members"));
    for (const html of [admin, member]) {
      expect(html).toContain('data-act="openPerson" data-arg="ines"');
      expect(html).toContain("Designer");
      expect(html).not.toContain("Maintenance");
    }
    // An admin matches logins and manages members here; a member sees neither.
    expect(admin).toContain("Unmatched logins");
    expect(admin).toContain('data-act="identityMap" data-arg="octo-drifter"');
    expect(admin).toContain('data-act="orgMemberEdit"');
    expect(admin).toMatch(/id="org-tab-members"[^>]*>Members<span class="cnpy-badge" data-n="1"/);
    for (const gone of ["Unmatched logins", "identityMap", "identityDiscard", "octo-drifter", "orgMemberEdit", "orgInviteSend"]) expect(member, gone).not.toContain(gone);
    expect(member).toMatch(/id="org-tab-members"[^>]*>Members<span class="cnpy-badge" data-n="0"/);
    // The e-mail digests are a tab an admin has and a member does not: asking for it falls back.
    const adminMail = main(page("admin", "notifications")), memberMail = main(page("member", "notifications"));
    expect(adminMail).toContain('id="org-tab-notifications"');
    expect(adminMail).toContain('data-act="testSend"');
    expect(adminMail).toContain('data-dd="sched-hour"');
    expect(memberMail).not.toContain('id="org-tab-notifications"');
    for (const gone of ["testSend", "sched-hour", "policyToggle", "outboxToggle"]) expect(memberMail, gone).not.toContain(gone);
    expect(memberMail).toMatch(/id="org-tab-repos" class="cnpy-tab is-on"/);
  });
  it("Settings › Session says the role held in the org on screen (how many orgs is the Organizations tile's to say)", () => {
    const html = render(two("admin", { screen: "settings" }));
    expect(html).toContain("Admin of Acme Robotics");
    expect(html).not.toContain("in 2 organizations");
    expect(render(app({ screen: "settings" }))).toContain("Member of Acme Robotics");
  });
});

// ── members: the ONE place ───────────────────────────────────────────────────
describe("Org settings › Members holds what Maintenance › People used to", () => {
  const members: OrgUi = {
    ...initialOrgUi(), slug: "acme", tab: "members",
    members: { status: "ok", data: [{ handle: "ines", name: "Ines", color: "fern", avatar_url: null, role: "owner", title: null, joined_at: "2026-10-01T10:00:00.000Z" }] },
    invites: { status: "ok", data: [
      { id: 8, github_login: null, email: "sam@acme.dev", role: "member", status: "pending", invited_by: "ines", created_at: "2026-10-05T10:00:00.000Z", responded_at: null, responded_by: null, name: "Sam Okoro", mail_status: "sent", mail_at: "2026-10-05T10:00:01.000Z", mail_error: null },
      { id: 9, github_login: "octocat", email: null, role: "admin", status: "pending", invited_by: "ines", created_at: "2026-10-05T10:00:00.000Z", responded_at: null, responded_by: null, name: null, mail_status: null, mail_at: null, mail_error: null },
      { id: 10, github_login: null, email: "kai@acme.dev", role: "member", status: "pending", invited_by: "ines", created_at: "2026-10-05T10:00:00.000Z", responded_at: null, responded_by: null, name: null, mail_status: "failed", mail_at: "2026-10-05T10:00:01.000Z", mail_error: "resend 403: domain not verified" },
    ] },
  };
  it("members are a table: one grid for the head and every row — member, handle, title, joined, role — and the invite bar spans its surface", () => {
    const html = membersTab(acme("owner"), members, "ines");
    expect(html).toMatch(/<div class="cnpy-mem-row cnpy-mem-head" aria-hidden="true"><span>Member<\/span><span>Handle<\/span><span>Title<\/span><span class="cnpy-mem-joined">Joined<\/span><span>Role<\/span><span><\/span><\/div>/);
    const row = /<div class="cnpy-mem-row" data-member="[^"]+">([\s\S]*?)<\/div>\s*(?:<div|<\/li>)/.exec(html)?.[1] ?? "";
    const order = ["cnpy-mem-who", "cnpy-mem-handle", "cnpy-mem-title", "cnpy-mem-joined", "cnpy-mem-role", "cnpy-mem-act"].map((c) => row.indexOf(c));
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // "(you)" sits beside your own name, in the Member column — not over in Role.
    const mine = /<div class="cnpy-mem-row" data-member="ines">([\s\S]*?)<\/li>/.exec(html)?.[1] ?? "";
    expect(mine.slice(mine.indexOf("cnpy-mem-who"), mine.indexOf("cnpy-mem-handle"))).toContain(">(you)<");
    expect(mine.slice(mine.indexOf("cnpy-mem-role"))).not.toContain(">(you)<");
    // A member (no Edit) gets the same table without the last column.
    const ro = membersTab(acme("member"), members, "ines");
    expect(ro).toContain('class="cnpy-mem-row cnpy-mem-head is-ro"');
    expect(ro).not.toContain("cnpy-mem-act");
    // The invite bar is no longer capped to the left of a wide page, and its copy matches open sign-up.
    expect(rules).toContain(".cnpy-org-invite { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }");
    expect(rules).not.toMatch(/\.cnpy-org-invite \{[^}]*max-width/);
    expect(membersTab(acme("owner"), { ...members, inviteBy: "email" }, "ines")).not.toContain("can only sign in once it is invited");
  });
  it("an email invite can be mailed again from any org (the org route), whatever the admin's org count; a GitHub one never is", () => {
    const html = membersTab(acme("owner"), members, "ines");
    expect(html).toMatch(/data-act="orgInviteMail" data-arg="8"[^>]*aria-label="Email the invitation to sam@acme.dev again"[^>]*>Resend email<\/button>/);
    expect(html).toContain('data-act="orgInviteMail" data-arg="10"');
    expect(html).not.toContain('data-act="orgInviteMail" data-arg="9"');
    expect(html).toContain('data-act="orgInviteRevoke" data-arg="8"');
    expect(membersTab(acme("owner"), { ...members, mailBusy: 8 }, "ines")).toContain("Sending…");
  });
  it("each pending invite says what became of its email: sent and when, failed and why, or none for a GitHub login", () => {
    const html = membersTab(acme("owner"), members, "ines");
    expect(html).toMatch(/data-invite-mail="sent"[^>]*>Email sent /);
    expect(html).toMatch(/data-invite-mail="failed"[^>]*>Email not sent \(tried [^)]+\): resend 403: domain not verified</);
    expect(html).toMatch(/data-invite-mail="none"[^>]*>No email: they see it when they sign in</);
    expect(html).toContain("Sam Okoro"); // the name the inviter gave
  });
  it("the invite box says the truth for each kind, and takes an optional name for an email invite only", () => {
    const byEmail = membersTab(acme("owner"), { ...members, inviteBy: "email" }, "ines");
    expect(byEmail).toContain("Trov emails them the invitation.");
    expect(byEmail).toContain('data-act="orgInviteName"');
    expect(byEmail).not.toContain("does not email it from here");
    const byLogin = membersTab(acme("owner"), { ...members, inviteBy: "github" }, "ines");
    expect(byLogin).toContain("No email is sent: tell them it is waiting.");
    expect(byLogin).not.toContain('data-act="orgInviteName"');
  });
  it("a member sees neither", () => {
    const html = membersTab(acme("member"), members, "ines");
    expect(html).not.toContain("orgInviteMail");
    expect(html).not.toContain("orgInviteSend");
  });
});

// ── no hardcoded org ─────────────────────────────────────────────────────────
describe("the repository comes from the org", () => {
  it("github.ts holds the org's primary repo; unset (or malformed) it is null", () => {
    expect(repoUrl()).toBeNull();
    setPrimaryRepo("acme/web");
    expect(primaryRepo()).toBe("acme/web");
    expect(repoUrl()).toBe("https://github.com/acme/web");
    setPrimaryRepo("not a repo");
    expect(repoUrl()).toBeNull();
  });
  it("a bare #12 links to that repo — and to nothing when no repository is connected; owner/repo#12 always names its own", () => {
    expect(matchIssueRef("#12 is open", "https://github.com/acme/web")?.href).toBe("https://github.com/acme/web/issues/12");
    expect(matchIssueRef("#12 is open", null)).toBeNull();
    expect(matchIssueRef("acme/api#3", null)?.href).toBe("https://github.com/acme/api/issues/3");
  });

  const repoProps = (over: Partial<RepoProps> = {}): RepoProps => ({
    tab: "overview", range: "7d", driftOpen: null, repo: { status: "ok", data: null }, fetchedAt: null, sample: false, admin: true, poll: null, productEnv: null, persons: [], ...over,
  } as RepoProps);
  it("Repo with no repository connected: the dashboard's frame drawn empty, with the way to Org settings › Repositories and to the sample data", () => {
    const admin = repoView(repoProps({ noRepo: true }));
    expect(admin).toContain("data-repo-empty");
    expect(admin).toContain("No repository connected");
    expect(admin).toContain("Connect the repository this organization ships from");
    expect(admin).toMatch(/<button type="button" data-act="orgGo" data-arg="repos"[^>]*>Open Org settings &rsaquo; Repositories<\/button>/);
    // The dashboard's own frame: its tab bar and the tab's sections, their content drawn empty (no skeleton, no "not connected").
    expect(admin).toContain('role="tablist"');
    expect(admin).toContain("repo-panel");
    expect(admin).toContain("cnpy-empty-shapes");
    expect(admin).not.toContain("data-skel=");
    expect(admin).not.toContain("Source not connected");
    expect(admin).toMatch(/<button type="button" data-act="repoSampleOn" class="cnpy-empty-act">Preview with sample data<\/button>/);
    const member = repoView(repoProps({ noRepo: true, admin: false }));
    expect(member).toContain("an admin connects one in Org settings.");
    expect(member).not.toContain('data-act="orgGo"');
    expect(member).toContain('data-act="repoSampleOn"');
  });
  it("a new handoff defaults to the org's primary repo; with none, the field says so and links to where one is connected", () => {
    expect(blankHandoff("acme/web").repo).toBe("acme/web");
    expect(blankHandoff().repo).toBe("");
    const form = (primaryRepo: string | null) => newHandoffView({ draft: { ...blankHandoff(primaryRepo ?? ""), ctxOpen: true }, me: "ines", persons: [], primaryRepo });
    expect(form("acme/web")).toContain('placeholder="acme/web"');
    expect(form("acme/web")).not.toContain("data-nh-norepo");
    const none = form(null);
    expect(none).toContain('placeholder="owner/repo"');
    expect(none).toContain("No repository is connected to this organization, so type it.");
    expect(none).toContain('data-act="orgGo" data-arg="repos"');
  });

  const artProps = (over: Partial<ArtProps> = {}): ArtProps => ({
    screen: "artifactnew", route: ART_ROUTE_NONE, ui: initialArtUi(), me: "ines", admin: false, persons: [], host: "trov.dev/acme", theme: "light", tickets: [], sprints: [], ...over,
  });
  it("a new artifact's Repo list is the org's connected repositories, primary first", () => {
    expect(artifactRepoOptions(["acme/web", "acme/api"], "")).toEqual(["acme/web", "acme/api"]);
    expect(artifactRepoOptions(["acme/web"], "old/one")).toEqual(["acme/web", "old/one"]);
    expect(initialArtCreate().repo).toBe("");
    expect(initialArtCreate("acme/web").repo).toBe("acme/web");
    const ui = initialArtUi();
    ui.c = initialArtCreate("acme/web");
    const html = artifactsView(artProps({ ui, repos: ["acme/web", "acme/api"], orgName: "Acme Robotics" }));
    expect(html).toContain('<option value="acme/web" selected>acme/web</option>');
    expect(html).toContain('<option value="acme/api">acme/api</option>');
    expect(html).toContain("Everyone in Acme Robotics can open it once it's uploaded.");
    expect(html).toContain("trov.dev/acme/#artifacts/");
  });
  it("with no repository connected the Repo field is an empty state that links to Org settings › Repositories", () => {
    const html = artifactsView(artProps({ repos: [] }));
    expect(html).toContain("data-art-norepo");
    expect(html).toContain("No repository is connected to this organization.");
    expect(html).toContain('data-act="orgGo" data-arg="repos"');
    expect(html).not.toContain('data-act="artCRepo"');
  });
});

describe("no copy names one organization", () => {
  const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  it("no `Sapling` in the SPA's code or copy (What's new is history, and keeps its own)", () => {
    for (const [path, src] of Object.entries(sources)) {
      const name = path.split("/").pop()!;
      if (name === "releases.ts") continue;
      const hits = code(src).split("\n").filter((l) => /sapling/i.test(l));
      // The one survivor is a FIELD NAME of the poll result (shared/repo.ts `UsagePollResult.sapling`), labelled "App metrics".
      if (name === "repo.ts") { expect(hits).toHaveLength(1); expect(hits[0]).toContain('["sapling", "App metrics"]'); }
      else expect(hits, name).toEqual([]);
    }
  });
  it("no hardcoded repository constant is left", () => {
    for (const [path, src] of Object.entries(sources)) {
      for (const gone of ["REPO_URL", "ARTIFACT_REPOS", "DEFAULT_TICKET_REPO", "canopy.saplinglearn.com", "admin_handle_not_allowlisted", "ADMIN_LOGINS"]) {
        if (path.endsWith("releases.ts")) continue;
        expect(code(src), `${path}: ${gone}`).not.toContain(gone);
      }
    }
  });
  it("the sign-in copy states the rules: either provider creates an account", () => {
    const landing = render({ ...initialState(), view: "auth", authStep: "login", signInOpen: true });
    expect(landing).toContain("New to Trov?");
    expect(landing).toContain(">Create an account</button>");
    expect(render({ ...initialState(), view: "auth", authStep: "login", signInOpen: true, signInMode: "signup" })).toContain("Get started with Trov");
    expect(landing).not.toContain("needs an invitation");
    expect(landing).not.toContain("previewNonMember");
    const google = render({ ...initialState(), view: "auth", authStep: "unverified", deniedEmail: "sam@x.io" });
    expect(google).toContain("Google hasn't verified this address yet.");
    expect(google).toContain("sam@x.io");
    expect(google).not.toContain("invit");
    expect(google).toContain('data-act="signIn"');
    const github = render({ ...initialState(), view: "auth", authStep: "nonmember" });
    expect(github).toContain("That GitHub account couldn't sign in.");
    expect(github).toContain("hello@trov.dev");
    expect(github).not.toContain("octo-stranger");
    expect(render({ ...initialState(), view: "auth", authStep: "verifying" })).toContain("Signing you in");
  });
  it("the Guide is a reference, not a second onboarding: accounts as facts, Org settings › Members, the switcher", () => {
    const html = render(app({ screen: "guide" }));
    expect(html).toContain("How Trov works");
    // Nothing is a numbered step a signed-in reader has already done, and no sign-in rule is out of date.
    expect(html).not.toMatch(/>Step [123]</);
    expect(html).not.toContain("once an admin of your organization has invited that exact address");
    expect(html).toContain("Signing in with GitHub or with Google creates your account the first time.");
    // The skills come first; accounts and connecting an agent are reference sections after the tour.
    const at = (t: string) => html.indexOf(t);
    expect(at("Orient, work, record")).toBeGreaterThan(-1);
    expect(at("Orient, work, record")).toBeLessThan(at("Read, propose, confirm"));
    expect(at("Read, propose, confirm")).toBeLessThan(at("Accounts and organizations"));
    expect(at("Accounts and organizations")).toBeLessThan(at("Connecting a coding agent"));
    expect(at("Connecting a coding agent")).toBeLessThan(at("When something doesn"));
    expect(html).toContain("Org settings › Members");
    expect(html).toContain("The switcher at the top of the sidebar");
    expect(html).toContain("You signed in and see no organization.");
  });
});

// ── Settings › MCP access ────────────────────────────────────────────────────
describe("Settings › MCP access — a connection is for one organization", () => {
  const grant = (id: number, org: { slug: string; name: string }) => ({ id, client_name: "Claude Code", created_at: "2026-10-01T10:00:00.000Z", last_used_at: null, mode: "manual" as const, org, orgs: [org] });
  it("says so in the steps, naming the org on screen", () => {
    const html = mcpAccessSection({ grants: { status: "ok", data: [] }, grantRevokeArm: null, grantsAll: false }, "Acme Robotics");
    expect(html).toContain("it acts as you, in one of your organizations at a time.");
    expect(html).toContain("Choose how the connection picks an organization (you&#39;re in <strong".replace("&#39;", "'"));
    expect(html).toContain("Acme Robotics");
    expect(html).toContain("One connection covers all your organizations.");
    expect(html).toContain("follow the repository you are working in, or the organizations you tick, one at a time");
    expect([...html.matchAll(/<li /g)]).toHaveLength(3);
  });
  it("each connected app shows how it is scoped: its organization, or that it follows the repository", () => {
    const html = grantListBody({ grants: { status: "ok", data: [grant(1, { slug: "acme", name: "Acme Robotics" }), grant(2, { slug: "mossgrove", name: "Mossgrove" })] }, grantRevokeArm: null, orgSlug: "acme" });
    expect(html).toContain('data-grant-org="acme" title="This connection reaches Acme Robotics only"');
    expect(html).toContain('data-grant-org="mossgrove"');
    expect(html).toContain(">Mossgrove</span>");
    const acme = { slug: "acme", name: "Acme Robotics" }, sap = { slug: "mossgrove", name: "Mossgrove" };
    const scoped = grantListBody({
      grants: { status: "ok", data: [
        { ...grant(1, acme), orgs: [acme, sap] },                                  // manual, two orgs, working in Acme
        { ...grant(2, sap), mode: "repo" as const, org: null, orgs: [] },           // follows the repository
        { ...grant(3, sap), org: null },                                            // manual, its current org gone
      ] }, grantRevokeArm: null, orgSlug: "acme",
    });
    expect(scoped).toContain('data-grant-mode="manual" data-grant-org="acme" title="This connection is working in Acme Robotics, and may use 1 more"');
    expect(scoped).toContain(">Acme Robotics +1</span>");
    expect(scoped).toMatch(/data-grant-mode="repo"[^>]*>Follows the repository<\/span>/);
    expect(scoped).toMatch(/data-grant-org=""[^>]*>No organization<\/span>/);
  });

  describe("a connection's scope opens as a DIALOG, never under its row", () => {
    const acme = { slug: "acme", name: "Acme Robotics" }, sap = { slug: "mossgrove", name: "Mossgrove" }, third = { slug: "third", name: "Third <Co>" };
    const who = { handle: "anya", orgs: [acme, sap, third].map((o) => ({ ...o, role: "member" as const })) } as unknown as AppState["me"];
    const data = [
      { ...grant(1, acme), client_name: "Claude <Code>", orgs: [acme, sap] },      // manual, working in Acme
      { ...grant(2, sap), mode: "repo" as const, org: null, orgs: [sap] },          // follows the repository, used in Mossgrove
      { ...grant(3, sap), org: null },                                              // manual, its current organization gone
    ];
    const grants = { status: "ok" as const, data };
    const dialog = (grantScope: number | null, o: Partial<AppState> = {}) => grantScopeDialog({ grants, grantScope, me: who, ...o });

    it("the row: its chip, and ONE obvious way in — a button that opens the dialog; nothing renders under the row", () => {
      for (const grantScope of [null, 1]) {
        const list = grantListBody({ grants, grantRevokeArm: null, orgSlug: "acme", ...({ grantScope } as object) });
        expect(list).toMatch(/data-act="grantScopeOpen" data-arg="1" data-grant-change="1" aria-haspopup="dialog"[^>]*>Change organization&hellip;<\/button>/);
        expect(list.match(/data-act="grantScopeOpen"/g)).toHaveLength(3);
        expect(list).toContain('data-grant-org="acme"'); // the chip stays
        for (const gone of ["data-grant-scope", "grantScopeToggle", "aria-expanded", "data-seg=", "grantOrgToggle", "grantMode", "data-dd="]) expect(list, gone).not.toContain(gone);
      }
      expect(dialog(null)).toBe("");
      expect(dialog(99)).toBe(""); // a connection that is gone: no dialog
    });

    it("is a root-level overlay in the app's modal shell: titled with the app's name, a Done button, the backdrop and the × close it", () => {
      const html = dialog(1);
      expect(html).toMatch(/^<div data-overlay="grant-scope" class="cnpy-cmodal">/);
      expect(html).toContain('<div data-act="grantScopeClose" class="cnpy-cmodal-back" aria-hidden="true"></div>');
      expect(html).toMatch(/id="grant-scope" role="dialog" aria-modal="true" aria-labelledby="grant-scope-t" aria-describedby="grant-scope-d" tabindex="-1" data-grant-scope="1"/);
      expect(html).toContain('class="cnpy-surface cnpy-cmodal-box cnpy-scroll"'); // the shell that is a bottom sheet on a phone
      expect(html).toMatch(/id="grant-scope-t"[^>]*>Claude &lt;Code&gt; &middot; how it picks an organization<\/div>/);
      expect(html).toMatch(/data-act="grantScopeClose" data-grant-done[^>]*>Done<\/button>/);
      expect(html).toMatch(/data-act="grantScopeClose" aria-label="Close"/);
      expect(html).not.toMatch(/>Save</);
      expect(html).toContain('data-grant-status="idle"');
      expect(html).toContain("Changes save as you make them.");
      // …and in the page it sits at the root, with the dropdown's menu AFTER it (so above it).
      const page = render(app({ screen: "settings", grants, grantScope: 1, dd: { open: "grant-current-1", opening: false, closing: false } }));
      expect(page.indexOf('data-overlay="grant-scope"')).toBeGreaterThan(0);
      expect(page.indexOf('data-overlay="dd-grant-current-1"')).toBeGreaterThan(page.indexOf('data-overlay="grant-scope"'));
      expect(render(app({ screen: "feed", grants, grantScope: 1 }))).not.toContain('data-overlay="grant-scope"');
    });

    it("Manual: the switch with what it does, the organization it is working in (a dropdown), and a switch per organization of mine", () => {
      const html = dialog(1);
      expect(html).toContain('data-seg="grant-mode-1"');
      expect(html).toContain('data-act="grantMode" data-arg="1:repo"');
      expect(html).not.toContain('data-arg="1:manual"'); // the picked option is inert
      expect(html).toContain(`data-grant-mode-says="manual" style="margin:0;font-size:13px;line-height:1.55;color:var(--fg-55)">${GRANT_MODE_SENTENCE.manual}</p>`);
      expect(html).toContain("only you can add one");
      expect(html).toContain('data-dd="grant-current-1"');
      expect(html).not.toContain("<select");
      expect([...html.matchAll(/aria-label="([^"]+): this connection may use it" data-act="grantOrgToggle" data-arg="1:([a-z]+):(on|off)" role="switch" aria-checked="(true|false)"/g)].map((m) => [m[1], m[2], m[3], m[4]]))
        .toEqual([["Acme Robotics", "acme", "off", "true"], ["Mossgrove", "mossgrove", "off", "true"], ["Third &lt;Co&gt;", "third", "on", "false"]]);
      expect(html).toContain("working here");
      expect(html).not.toContain("data-grant-noorg");
      expect(html).not.toContain("data-grant-follow");
    });

    it("Manual with no organization: it says the connection reads and writes nothing until one is picked", () => {
      const html = dialog(3);
      expect(html).toMatch(/data-grant-noorg role="alert"[^>]*>The organization it was working in is no longer available to you, so it reads and writes nothing\. Pick one\.<\/span>/);
      expect(html).toContain('data-dd="grant-current-3"');
    });

    it("Follow the repository: what it does, my organizations, and the rule that picks one — no toggles, no dropdown", () => {
      const html = dialog(2);
      expect(html).toContain(`data-grant-mode-says="repo"`);
      expect(html).toContain(GRANT_MODE_SENTENCE.repo);
      expect(html).toContain("Anywhere else it reads and writes nothing.");
      expect([...html.matchAll(/data-grant-reach="([a-z]+)"/g)].map((m) => m[1])).toEqual(["acme", "mossgrove", "third"]);
      expect(html).toContain("Each call uses the one that has the repository the agent is in connected");
      expect(html).toContain("Used so far in Mossgrove.");
      expect(html).toContain('data-act="grantMode" data-arg="2:manual"');
      for (const gone of ["grantOrgToggle", "data-dd=", "data-grant-noorg"]) expect(html, gone).not.toContain(gone);
    });

    it("every change says how it went, inside the dialog: saving (controls held), saved, and a plan refusal on that organization's row", () => {
      const saving = dialog(1, { grantScopeNote: { kind: "saving", text: "Saving…" } });
      expect(saving).toContain('aria-busy="true"');
      expect(saving).toMatch(/data-grant-status="saving" role="status" aria-live="polite"[^>]*>Saving…<\/div>/);
      expect(saving.match(/<button aria-label="[^"]+" disabled data-act="grantOrgToggle"/g)).toHaveLength(3);
      expect(dialog(1).match(/disabled data-act="grantOrgToggle"/g)).toBeNull();
      expect(dialog(1, { grantScopeNote: { kind: "saved", text: "Saved. It may use that organization now." } })).toMatch(/data-grant-status="saved"[^>]*color:var\(--green\)">Saved\. It may use that organization now\.<\/div>/);

      const sentence = "You have reached the 5 agent connections per person the Free plan of this organization includes.";
      const refused = dialog(1, { grantScopeNote: { kind: "error", text: sentence, org: "third" } });
      expect(refused).toContain(`<div data-grant-refused="third" role="alert"`);
      expect(refused.indexOf('data-grant-refused="third"')).toBeGreaterThan(refused.indexOf('data-grant-allow="third"'));
      expect(refused.match(/data-grant-refused=/g)).toHaveLength(1); // on THAT organization's row only
      expect(refused).toContain(sentence);
      expect(refused).toMatch(/data-grant-status="error"[^>]*>That change was not saved\.<\/div>/);
      expect(refused).not.toContain('aria-busy="true"');
      // A refusal that is not one organization's (the mode, the dropdown) is said at the foot.
      expect(dialog(1, { grantScopeNote: { kind: "error", text: "That could not be saved. Try again." } })).toMatch(/data-grant-status="error"[^>]*>That could not be saved\. Try again\.<\/div>/);
    });
  });

  it("the tile names the account connections land under, and the empty list says where else to look", () => {
    const me = { handle: "anya", orgs: [] } as unknown as AppState["me"];
    const html = mcpAccessSection({ grants: { status: "ok", data: [] }, grantRevokeArm: null, grantsAll: false, me });
    expect(html).toMatch(/<span data-mcp-account>Connections you approve as <strong[^>]*>@anya<\/strong> show up here\.<\/span>/);
    expect(html).toContain("If you approved one and it isn&#39;t here, check which account the Allow page was signed in as.".replace("&#39;", "'"));
    expect(mcpAccessSection({ grants: { status: "ok", data: [] }, grantRevokeArm: null, grantsAll: false })).not.toContain("data-mcp-account");
  });
  it("access tokens are the CURRENT org's and say so; revoke only — and nothing at all when there are none", () => {
    const tokens = { status: "ok" as const, data: [{ id: 4, hint: "ab12", created_at: "2026-09-01T10:00:00.000Z", last_used_at: null }] };
    const html = tokenListBody({ mcpTokens: tokens, tokenRevokeArm: null }, "Acme Robotics");
    expect(html).toContain("Access tokens for Acme Robotics");
    expect(html).toContain("ab12&hellip;");
    expect(html).toMatch(/data-act="revokeTokenArm" data-arg="4"[^>]*aria-label="Revoke the token starting ab12"/);
    expect(html).toContain("A token reaches this organization only.");
    expect(html).not.toMatch(/data-act="(mintToken|newToken|createToken)"/);
    const armed = tokenListBody({ mcpTokens: tokens, tokenRevokeArm: 4 }, "Acme Robotics");
    expect(armed).toContain('data-act="revokeToken" data-arg="4"');
    expect(armed).toContain("Whatever uses this token stops working at once.");
    expect(tokenListBody({ mcpTokens: { status: "ok", data: [] }, tokenRevokeArm: null }, "Acme")).toBe("");
  });
});

// ── the neutral confirm ──────────────────────────────────────────────────────
describe("the confirmation modal has a neutral tone", () => {
  const base = { id: "c", title: "T?", body: "B.", confirmAct: "go", cancelAct: "no" };
  it("destructive by default (red); neutral is the accent button — same dialog, same keyboard hooks", () => {
    const danger = confirmModal(base), neutral = confirmModal({ ...base, tone: "neutral" });
    expect(danger).toContain('data-confirm-tone="danger"');
    expect(danger).toMatch(/class="cnpy-confirm-go"[^>]*background:var\(--red\)/);
    expect(neutral).toContain('data-confirm-tone="neutral"');
    expect(neutral).toMatch(/class="cnpy-confirm-go cnpy-confirm-go--neutral"[^>]*background:var\(--accent\);color:var\(--accent-fg\)/);
    expect(neutral).not.toContain("var(--red)");
    for (const html of [danger, neutral]) {
      expect(html).toContain('role="alertdialog"');
      expect(html).toContain("data-confirm-focus");
      expect(html).toContain('data-confirm-act="go"');
    }
    expect(rules).toContain(".cnpy-confirm-go--neutral:focus-visible { outline-color:");
  });
  it("Unsuspend uses it; Suspend stays red", () => {
    const detail = { status: "ok" as const, data: { org: { slug: "acme", name: "Acme", status: "suspended", member_count: 2 }, members: [], invites: [], usage: {} } as never };
    const dialog = (arm: "suspend" | "unsuspend") => platformDialogs({ ...initialPlat(), superadmin: true, orgSlug: "acme", detail, suspendArm: arm }, "platformorg");
    expect(dialog("unsuspend")).toContain('data-confirm-tone="neutral"');
    expect(dialog("unsuspend")).not.toContain("background:var(--red)");
    expect(dialog("suspend")).toContain('data-confirm-tone="danger"');
  });
});

describe("the Sample workspace in the menu and on the picker (organizations.md › 1e)", () => {
  it("offers Create sample workspace only to someone who owns none", () => {
    const menu = (orgs: MyOrg[]) => orgMenu({ orgs: mine({ orgs }), mine: orgs, current: "acme", status: "ok", ui: ui({ menu: true }) });
    expect(menu([acme(), mossgrove()])).toContain('data-act="orgsCreateSample"');
    expect(menu([acme(), { slug: "sample-ines", name: "Sample workspace", role: "owner", sample: true }])).not.toContain('data-act="orgsCreateSample"');
    // Not before the person's orgs are known (the menu shows `me.orgs` until then).
    expect(orgMenu({ orgs: null, mine: [acme()], current: "acme", status: "loading", ui: ui({ menu: true }) })).not.toContain("orgsCreateSample");
    // The picker offers it too.
    const picker = orgPickerView({ me: me([]), mine: [], orgs: mine({ orgs: [] }), status: "ok", ui: ui(), hash: "" });
    expect(picker).toContain("data-orgs-sample");
    expect(picker).toContain("Create sample workspace");
  });
});

describe("isFirstRun: what follows the sign-up card", () => {
  it("a new person holds only their Sample workspace (0087), and is still on their first run", () => {
    expect(isFirstRun({ orgs: [{ sample: true }] })).toBe(true);
    expect(isFirstRun({ orgs: [] })).toBe(true); // its seeding failed
    expect(isFirstRun({ orgs: [{ sample: true }, {}] })).toBe(false);
    expect(isFirstRun({ orgs: [{ sample: true }], superadmin: true })).toBe(false);
  });
  it("the organization card counts as step 2 for them, with the Sample workspace and Create organization on it", () => {
    const sample: MyOrg = { slug: "sample-ines", name: "Sample workspace", role: "owner", sample: true };
    const card = (orgs: MyOrg[], o: { superadmin?: boolean } = {}) =>
      orgPickerView({ me: me(orgs), mine: orgs, orgs: mine({ orgs, free: { can_create: true, owned: null } }), status: "ok", ui: ui(), hash: "", ...o });
    const first = card([sample]);
    expect(first).toMatch(/data-flow-step="2">Step 2 of 3</);
    expect(first).toContain('data-arg="sample-ines"');
    expect(first).toContain('data-act="orgsCreateOpen"');
    expect(card([])).toContain('data-flow-step="2"');
    // Someone with an organization of their own is choosing one, not signing up.
    expect(card([sample, acme()])).not.toContain("data-flow-step");
    expect(card([sample], { superadmin: true })).not.toContain("data-flow-step");
  });
  describe("someone with only their Sample workspace is new here", () => {
    const sample: MyOrg = { slug: "sample-ines", name: "Sample workspace", role: "owner", sample: true };
    const card = (o: Partial<MyOrgsResponse> = {}, hash = "") => {
      const data = mine({ orgs: [sample], grants: [], free: { can_create: true, owned: null }, ...o });
      return orgPickerView({ me: me(data.orgs), mine: data.orgs, orgs: data, status: "ok", ui: ui(), hash });
    };
    const order = (html: string, ...parts: string[]) => { const at = parts.map((x) => html.indexOf(x)); expect(at.every((n) => n >= 0), String(at)).toBe(true); expect([...at].sort((a, b) => a - b)).toEqual(at); };

    it("welcomes them, says what Trov is, and offers an organization first, as the one accent", () => {
      const html = card();
      expect(html).toContain("Welcome to Trov, Ines");
      expect(html).toContain("Trov is a team&#39;s working memory");
      expect(html).toContain("create one for your team, or join one you&#39;re invited to.");
      expect(html).toMatch(/data-act="orgsCreateOpen"[^>]*class="cnpy-accentbtn"/);
      expect(html.match(/class="cnpy-accentbtn"/g)).toHaveLength(1);
      order(html, "data-orgs-free", "Wait for an invitation", "data-orgs-look");
      expect(html).not.toContain("Your organizations");
      expect(html).not.toContain("Choose an organization");
    });
    it("the sample is the last thing: one sentence, a tour of it, or open it — both quiet", () => {
      const html = card({}, "#tickets/12");
      const look = html.slice(html.indexOf("data-orgs-look"));
      expect(look).toContain("Look around with sample data");
      expect(look).toContain("A workspace Trov made for you, with a made-up team&#39;s docs, tickets and roadmap in it.".replace("&#39;", "'"));
      expect(look).toMatch(/<button[^>]*data-act="tourStart"[^>]*class="cnpy-ghostbtn"[^>]*>Take the tour</);
      expect(look).toMatch(/<a href="\/sample-ines\/#tickets\/12" data-act="orgsSwitch" data-arg="sample-ines"[^>]*>Open it</);
      expect(html).not.toContain("orgsCreateSample");
      expect(html).not.toContain('class="cnpy-orgs-row"');
    });
    it("an invitation comes before creating one; a paid or granted organization keeps its own words", () => {
      const invited = card({ invites: [invite()] });
      expect(invited).toContain("You&#39;ve been invited. Accept an invitation to join that team&#39;s Trov, or set up an organization of your own.");
      order(invited, 'data-arg="accept:7"', "data-orgs-free", "data-orgs-look");
      expect(invited).not.toContain("ait for an invitation");
      const paid = card({ grants: [teamGrant({ granted_by: "billing" })] });
      expect(paid).toContain("Your payment went through.");
      order(paid, "data-orgs-grant", "Or wait for an invitation", "data-orgs-look");
      expect(paid).toMatch(/data-act="orgsCreateOpen" data-arg="4"[^>]*class="cnpy-accentbtn"/);
    });
    it("can go back to how they appear; the sample is not shown until the list has landed", () => {
      expect(card()).toMatch(/data-act="onbBack"[^>]*>Back</);
      const loading = orgPickerView({ me: me([sample]), mine: [sample], orgs: null, status: "loading", ui: ui(), hash: "" });
      expect(loading).toContain("Welcome to Trov, Ines");
      expect(loading).toContain("Loading your organizations");
      expect(loading).not.toContain("data-orgs-look");
      // The invitations could not be read: the sample still opens.
      expect(orgPickerView({ me: me([sample]), mine: [sample], orgs: null, status: "error", ui: ui(), hash: "" })).toContain("data-orgs-look");
    });
    it("a person with a real organization as well sees the page as it was, the sample among their organizations", () => {
      const html = card({ orgs: [acme(), sample] });
      expect(html).toContain("Choose an organization");
      expect(html.match(/class="cnpy-orgs-row"/g)).toHaveLength(2);
      expect(html).not.toContain("data-orgs-look");
      expect(html).not.toContain('data-act="onbBack"');
      expect(html).not.toContain("ait for an invitation");
    });
    it("onlySample: an archived organization is nowhere to work; no organization at all is not a sample", () => {
      expect(onlySample([sample])).toBe(true);
      expect(onlySample([sample, { ...acme(), archived: true }])).toBe(true);
      expect(onlySample([sample, acme()])).toBe(false);
      expect(onlySample([])).toBe(false);
    });
  });
  it("Create organization from a screen that has not read what the person may create: read first, then the dialog — or the picker", async () => {
    vi.stubGlobal("document", { addEventListener: () => {} });
    try {
      const press = async (data: MyOrgsResponse | null) => {
        const state = { ...initialState(), view: "app" as const, me: me([]) } as AppState;
        const went: string[] = [];
        const c = createOrgsController({
          state, mount: { querySelector: () => null } as unknown as HTMLElement, rerender: () => {}, flash: () => {}, unauth: () => {},
          reloadOrgs: async () => { if (data) state.myOrgs = { status: "ok", data }; return data; }, go: (u) => { went.push(u); }, openSettings: () => {},
        } satisfies OrgsHost);
        c.act("orgsCreateOpen", null, null);
        await new Promise((r) => setTimeout(r, 0));
        return { create: state.orgsUi.create, went };
      };
      const can = await press(mine({ orgs: [], grants: [], free: { can_create: true, owned: null } }));
      expect(can.create).toMatchObject({ free: true, grant: null });
      expect(can.went).toEqual([]);
      for (const data of [mine({ orgs: [], ...noGrant }), null]) expect(await press(data)).toEqual({ create: null, went: ["/"] });
    } finally { vi.unstubAllGlobals(); }
  });
  it("sign-up goes on to that card, not to a fresh page, by the same rule (main.ts › onbSubmit)", () => {
    const main = sources["../web/src/main.ts"]!;
    const submit = main.slice(main.indexOf("submitOnboard({ handle"), main.indexOf('window.location.hash = "#guide"; window.location.reload()'));
    expect(submit).toContain('if (!isFirstRun(me)) throw new Error("not a first run")');
    // An MCP client's authorize link or a purchase comes before any of it.
    expect(submit.indexOf("signInReturnPath(r.redirect)")).toBeGreaterThan(-1);
    expect(submit.indexOf("signInReturnPath(r.redirect)")).toBeLessThan(submit.indexOf("isFirstRun(me)"));
  });
});
