// Review's verdicts in the demo (web/src/demo-verdicts.ts; docs/architecture/demo.md › Verdicts): what a visitor approves
// is live on every screen read after it, for this visit only, and every other write is still refused.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isDemoVerdict } from "../web/src/demo";
import { createDemoResponder } from "../web/src/demo-respond";
import { loadPart } from "../web/src/demo-run";
import * as api from "../web/src/api";

const NOW = new Date("2027-03-10T09:30:00.000Z");
type Responder = ReturnType<typeof createDemoResponder>;
let r: Responder;
const read = async <T>(path: string, from: Responder = r): Promise<T> => (await from.respond(`/api/o/demo${path}`)).json() as Promise<T>;
const net = vi.fn(() => Promise.reject(new Error("the demo reached the network")));
const told = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", net);
  r = createDemoResponder(loadPart, NOW);
  api.setApiOrg("demo");
  api.setDemoSource({ respond: (u, i) => r.respond(u, i), href: () => "data:,", answers: (p, m) => m === "POST" && isDemoVerdict(p) });
  api.setWriteBlock(told, "refused");
});
afterEach(() => {
  expect(net).not.toHaveBeenCalled();
  api.setDemoSource(null); api.setWriteBlock(null); api.setApiOrg(null); told.mockClear(); vi.unstubAllGlobals();
});

type Page = { doc: { body: string; current_version: number; updated_by: string }; versions: { version: number; status: string }[]; page: { authority: string; body: string; info: { version: number; pending_version: number | null } } };
type Home = { days: { docs: number }[]; triage: { count: number } };
type Spaces = { spaces: { slug: string; pages: number; waiting: number }[] };
const research = async () => (await read<Spaces>("/spaces")).spaces.find((s) => s.slug === "research")!;

describe("a doc change", () => {
  it("promoted: the page is live everywhere it is read, and nothing counts it as waiting", async () => {
    const before = await read<Home>("/home"), badges = await api.listStagedProposals();
    const p = badges.find((x) => x.slug === "sl-threat-model")!;
    expect((await read<Page>("/doc/sl-threat-model")).page.authority).toBe("staged_pending");
    expect(await api.promoteDoc(p.slug, p.version)).toEqual({ ok: true });
    expect(told).not.toHaveBeenCalled();

    const page = await read<Page>("/doc/sl-threat-model");
    expect(page.doc).toMatchObject({ body: p.stagedBody, current_version: p.version, updated_by: "anya" });
    expect(page.page).toMatchObject({ authority: "live", body: p.stagedBody, info: { version: p.version, pending_version: null } });
    expect(page.versions.find((v) => v.version === p.version)?.status).toBe("promoted");
    for (const q of ["/proposals", "/proposals?order=risk"]) expect((await read<{ proposals: { slug: string }[] }>(q)).proposals.map((x) => x.slug), q).not.toContain(p.slug);
    const space = await read<{ space: { waiting: number }; pages: { slug: string; authority: string }[] }>("/spaces/security");
    expect(space.space.waiting).toBe(0);
    expect(space.pages.find((x) => x.slug === p.slug)?.authority).toBe("live");
    expect((await read<{ docs: { slug: string; current_version: number }[] }>("/docs")).docs.find((d) => d.slug === p.slug)?.current_version).toBe(p.version);
    expect((await read<{ proposals: number }>("/badges")).proposals).toBe(badges.length - 1);
    const after = await read<Home>("/home");
    expect(after.triage.count).toBe(before.triage.count - 1);
    expect(after.days.at(-1)!.docs).toBe(before.days.at(-1)!.docs + 1);
    const found = await read<{ result: { primary: { id: string }[] } }>("/search?q=limited%20address&types=doc");
    expect(found.result.primary.map((x) => x.id)).toContain(p.slug);
  });

  it("rejected: it leaves the queue, and the live page stays as it was", async () => {
    const was = await read<Page>("/doc/sl-threat-model");
    await api.rejectDoc("sl-threat-model", 3);
    const page = await read<Page>("/doc/sl-threat-model");
    expect(page.doc).toEqual(was.doc);
    expect(page.page.authority).toBe("live");
    expect(page.versions.find((v) => v.version === 3)?.status).toBe("rejected");
    expect((await api.listStagedProposals()).some((x) => x.slug === "sl-threat-model")).toBe(false);
  });

  it("decided twice, it is refused, and the counts move once", async () => {
    await api.promoteDoc("sl-threat-model", 3);
    await expect(api.promoteDoc("sl-threat-model", 3)).rejects.toMatchObject({ status: 409 });
    expect((await read<{ proposals: number }>("/badges")).proposals).toBe((await api.listStagedProposals()).length);
  });

  it("is for this visit only", async () => {
    await api.promoteDoc("sl-threat-model", 3);
    const again = createDemoResponder(loadPart, NOW);
    expect((await read<Page>("/doc/sl-threat-model", again)).page.authority).toBe("staged_pending");
  });

  it("no recorded change adds or removes a link, which a verdict here does not rebuild", async () => {
    const links = (b: string) => [...new Set(b.match(/\[\[[^\]]+\]\]/g) ?? [])].sort();
    for (const p of await api.listStagedProposals()) expect(p.current_version ? links(p.stagedBody) : [], p.slug).toEqual(links(p.promotedBody));
  });
});

describe("an import", () => {
  it("approved whole: its new pages are live, and it has nothing waiting", async () => {
    const waiting = (await research()).waiting;
    expect(await api.approveImport(6602)).toMatchObject({ done: 3, failed: 0, remaining: 0, space: "research", space_name: "Research" });
    expect(await research()).toMatchObject({ pages: 3, waiting: waiting - 3 });
    expect((await read<Page>("/doc/sl-exam-week-diary")).page.authority).toBe("live");
    expect((await read<{ run: { waiting: number } }>("/imports/6602")).run.waiting).toBe(0);
  });
  it("rejected whole: pages nobody ever approved leave the Library; the one that was live stays", async () => {
    expect(await api.rejectImport(6602)).toMatchObject({ done: 3, remaining: 0 });
    expect(await research()).toMatchObject({ pages: 1, waiting: 0 });
    expect((await read<{ pages: { slug: string }[] }>("/spaces/research")).pages.map((p) => p.slug)).toEqual(["sl-teacher-interviews"]);
    expect((await r.respond("/api/o/demo/doc/sl-exam-week-diary")).status).toBe(404);
  });
});

describe("a decision", () => {
  it("ratified or rejected, it leaves the drafts and keeps its place in the record", async () => {
    await api.ratifyAdr(9);
    await api.rejectAdr(10);
    await expect(api.ratifyAdr(9)).rejects.toMatchObject({ status: 409 });
    const { adrs } = await read<{ adrs: { id: number; status: string }[] }>("/adrs");
    expect([9, 10].map((id) => adrs.find((a) => a.id === id)?.status)).toEqual(["ratified", "rejected"]);
    const drafts = (await read<{ adrs: { id: number }[] }>("/adrs?status=draft")).adrs;
    expect(drafts.map((a) => a.id)).not.toEqual(expect.arrayContaining([9]));
    expect((await read<{ decisions: number }>("/badges")).decisions).toBe(drafts.length);
  });
});

it("every other write is still refused", async () => {
  for (const p of ["/doc/x/promote/y", "/doc/x", "/needs-triage/1/assign", "/tickets", "/prompts/x/publish", "/artifacts/x/ratify", "/imports"]) expect(isDemoVerdict(p), p).toBe(false);
  await expect(api.createTicket({ title: "x" } as never)).rejects.toBeInstanceOf(api.PreviewBlocked);
  expect(told).toHaveBeenCalledTimes(1);
});
