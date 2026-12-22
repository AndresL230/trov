/**
 * Org settings › General › Export data (web/src/org-export.ts, org-actions.ts): an owner's, archived or not; asks before
 * it starts, says only what it knows, and Delete organization's confirmation leads to it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { orgExportTile, initialExportUi } from "../web/src/org-export";
import { orgDeleteModal, initialDeleteUi } from "../web/src/deletion";
import { initialOrgUi, orgSettingsView, type OrgUi } from "../web/src/org-settings";
import { createOrgController } from "../web/src/org-actions";
import { initialState, type AppState } from "../web/src/render";
import type { OrgRole } from "@shared/orgs";
import type { OrgDeletionPreview } from "@shared/deletion-core";
import { loadWebChunks } from "./helpers/web-chunks";

loadWebChunks();

const preview: OrgDeletionPreview = { org: { slug: "acme", name: "Acme" }, members: 1, pending_invites: 0, repositories: 0, subscription: null, billing_ready: true, confirm: "acme" };
const del = (o: object = {}) => ({ ...initialDeleteUi<OrgDeletionPreview>(), open: true, preview: { status: "ok" as const, data: preview }, ...o });
const settings = (archived_at: string | null): OrgUi["settings"] => ({
  status: "ok", data: { org: { slug: "acme", name: "Acme", created_at: "2026-10-01T00:00:00Z", created_by: "alice", archived_at, archived_by: archived_at ? "alice" : null, logo: { url: null, source: null, by: null, from: null, at: null } }, can_edit: true },
});
const view = (role: OrgRole, archived: string | null = null) =>
  orgSettingsView({ org: { slug: "acme", name: "Acme", role }, ui: { ...initialOrgUi(), tab: "general", slug: "acme", settings: settings(archived) }, orgsStatus: "ok", me: "alice" });

describe("the Export data tile", () => {
  it("is an owner's, before Archive and Delete, and stays on an archived organization", () => {
    const html = view("owner");
    expect(html).toContain('data-act="orgExport"');
    expect(html.indexOf("cnpy-org-gen-export")).toBeLessThan(html.indexOf("cnpy-org-gen-archive"));
    expect(html.indexOf("cnpy-org-gen-archive")).toBeLessThan(html.indexOf("cnpy-org-gen-delete"));
    expect(view("owner", "2026-12-01T00:00:00Z")).toContain('data-act="orgExport"');
    for (const role of ["admin", "member"] as const) expect(view(role)).not.toContain("orgExport");
  });
  it("says each state in words, escapes the name, and never drops the button's focus", () => {
    const at = (o: object) => orgExportTile({ name: "A<b>" }, { ...initialExportUi(), ...o });
    expect(at({})).toContain("A&lt;b&gt;");
    expect(at({})).toMatch(/<div role="status"[^>]*><\/div>/);
    const busy = at({ phase: "checking" });
    expect(busy).toContain("Preparing…");
    expect(busy).toContain('aria-busy="true"');
    expect(busy).not.toMatch(/<button[^>]* disabled/);
    expect(at({ phase: "started" })).toMatch(/role="status"[^>]*>Your browser is downloading it\./);
    expect(at({ error: "No." })).toMatch(/role="alert"[^>]*>No\./);
    for (const o of [{}, { phase: "started" }]) expect(at(o)).not.toContain("—");
  });
  it("Delete organization's confirmation offers it; Platform's, for a superadmin who is no member, does not", () => {
    expect(orgDeleteModal(del())).toMatch(/data-act="orgExportFirst"[^>]*>Export your data first</);
    expect(orgDeleteModal(del({ busy: true }))).toMatch(/data-act="orgExportFirst" disabled/);
    expect(orgDeleteModal(del(), { platform: true })).not.toContain("orgExportFirst");
  });
});

describe("pressing it", () => {
  let clicked: { href: string; download: string }[];
  let asked: string[];
  let answer: () => Response;
  const reply = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  beforeEach(() => {
    clicked = []; asked = []; answer = reply(200, { ok: true });
    vi.stubGlobal("document", {
      addEventListener() { /* the controllers' keyboard handlers */ },
      createElement: () => { const a = { href: "", download: "x", rel: "", click() { clicked.push({ href: a.href, download: a.download }); }, remove() { /* gone */ } }; return a; },
      body: { append() { /* on the page */ } },
    });
    vi.stubGlobal("fetch", async (input: unknown) => { asked.push(String(input)); return answer(); });
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  function harness(role: OrgRole = "owner") {
    const state: AppState = initialState();
    state.view = "app"; state.screen = "org"; state.orgSlug = "acme"; state.org.slug = "acme";
    state.myOrgs = { status: "ok", data: { orgs: [{ slug: "acme", name: "Acme", role }], invites: [], can_create: true, superadmin: false } as never };
    const mount = { querySelector: () => null, querySelectorAll: () => [] } as unknown as HTMLElement;
    const ctl = createOrgController({
      state, mount, rerender: () => {}, flash: () => {}, unauth: () => {}, confirmOut: (then) => then(), reloadOrgs: () => Promise.resolve(null), leaveOrg: () => {},
    });
    return { state, ctl };
  }
  const settled = () => new Promise((r) => setTimeout(r, 5));

  it("asks, then hands the address to the browser: the page never fetches the zip", async () => {
    const h = harness();
    h.ctl.act("orgExport", null, null);
    h.ctl.act("orgExport", null, null); // pressed twice
    expect(h.state.org.exp.phase).toBe("checking");
    await settled();
    expect(asked).toEqual(["/api/o/acme/export/check"]);
    expect(clicked).toEqual([{ href: "/api/o/acme/export", download: "" }]);
    expect(h.state.org.exp).toEqual({ phase: "started", error: null });
  });
  it("a refusal starts nothing and says why: the day's limit, a server error", async () => {
    const h = harness();
    answer = reply(429, { error: "rate_limited", retry_after: 3600 });
    h.ctl.act("orgExport", null, null); await settled();
    expect(h.state.org.exp.phase).toBe("idle");
    expect(h.state.org.exp.error).toMatch(/^You've hit today's limit for this; try again after /);
    answer = reply(500, { error: "internal" });
    h.ctl.act("orgExport", null, null); await settled();
    expect(h.state.org.exp.error).toContain("Couldn't start the export.");
    expect(clicked).toEqual([]);
  });
  it("from Delete's confirmation it closes that first; an admin's press does nothing", async () => {
    const h = harness();
    h.state.org.del = del();
    h.ctl.act("orgExportFirst", null, null); await settled();
    expect(h.state.org.del.open).toBe(false);
    expect(clicked).toHaveLength(1);
    const a = harness("admin");
    a.ctl.act("orgExport", null, null); await settled();
    expect(clicked).toHaveLength(1);
  });
});
