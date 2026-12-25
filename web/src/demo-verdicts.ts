// The one thing a visitor can really do in the demo (docs/architecture/demo.md › Verdicts): give Review's verdicts on doc
// changes, imports and decisions. A verdict changes the recording as it is held in memory, so every screen read after it
// shows the page live, the queue shorter and the counts down. A reload puts it all back; nothing is stored or sent.
//
// The effects are the Worker's (src/tools/writes.ts `promote_doc`, `reject_doc_version`, `ratify_adr`, `reject_adr`;
// src/imports/runs.ts). A page's links are not rebuilt: no recorded change adds or removes one (test/demo.verdicts.test.ts).
import { pageAuthority, type PageAuthority } from "@shared/docs-core";
import { extractOutline } from "@shared/doc-outline";
import type { StagedProposal } from "./api";

type Obj = Record<string, unknown>;
export interface Verdicts {
  /** A verdict's answer, as the Worker's route gives it. */
  give(path: string, body?: string): Promise<{ status: number; body: Obj }>;
}
export interface VerdictDeps {
  /** A part of the recording, the object every later read is answered from. */
  part(name: string): Promise<Obj>;
  /** The time on the visitor's clock, for what a verdict stamps. */
  at(): string;
}

/** Ask's chip for something a person has approved (src/ai/ask, as recorded for the ones that already were). */
const APPROVED = {
  doc: { mark: "dot", tone: "green", word: "Live", tip: "Promoted. This is the version agents read." },
  decision: { mark: "check", tone: "accent", word: "Ratified", tip: "A person ratified this decision." },
};
const refused = (error: string, status = 409): { status: number; body: Obj } => ({ status, body: { error } });
const drop = <T>(list: T[], gone: (x: T) => boolean): void => { for (let i = list.length - 1; i >= 0; i--) if (gone(list[i])) list.splice(i, 1); };
/** Every object inside `x`, however deep. */
function each(x: unknown, fn: (o: Obj) => void): void {
  if (Array.isArray(x)) { for (const v of x) each(v, fn); return; }
  if (!x || typeof x !== "object") return;
  fn(x as Obj);
  for (const v of Object.values(x)) each(v, fn);
}

export function createVerdicts({ part, at }: VerdictDeps): Verdicts {
  /** One item fewer waits: the sidebar's count and Home's. */
  async function counted(kind: "proposals" | "decisions"): Promise<void> {
    const core = await part("core");
    (core["/badges"] as Record<string, number>)[kind]--;
    (core["/home"] as { triage: { count: number } }).triage.count--;
  }

  async function doc(p: StagedProposal, accept: boolean): Promise<void> {
    // Every part first: from here to the end nothing waits, so two verdicts at once can't both take the same change.
    const [core, work, docs, versions, search, ask] = await Promise.all(["core", "work", "doc", "doc-version", "search", "ask"].map(part));
    const queues = [core["/proposals"], work["/proposals?order=risk"]] as { proposals: StagedProposal[] }[];
    if (!queues[0].proposals.some((x) => x.slug === p.slug && x.version === p.version)) return;
    for (const q of queues) drop(q.proposals, (x) => x.slug === p.slug && x.version === p.version);

    const now = at(), by = (core["/auth/me"] as { handle: string }).handle;
    const current = accept ? p.version : p.current_version;
    const authority: PageAuthority = pageAuthority(current, null);
    const stamp = accept ? { current_version: current, updated_at: now, updated_by: by } : {};
    const status = accept ? "promoted" : "rejected";
    /** Rejected before anyone ever approved it: the page is not in the Library any more. */
    const gone = current <= 0;

    const space = (core["/spaces"] as { spaces: { slug: string; pages: number; waiting: number }[] }).spaces.find((s) => s.slug === p.space);
    const own = (docs[`/spaces/${p.space}`] as { space: { pages: number; waiting: number } } | undefined)?.space;
    for (const s of [space, own]) if (s) { s.waiting--; if (gone) s.pages--; }

    for (const key of ["/docs", "/docs?fields=meta"]) {
      const list = (work[key] as { docs: Obj[] }).docs;
      if (gone) drop(list, (d) => d.slug === p.slug);
      else for (const d of list) if (d.slug === p.slug) Object.assign(d, stamp, accept && "outline" in d ? { outline: extractOutline(p.stagedBody) } : {});
    }

    const page = docs[`/doc/${p.slug}`] as { doc: Obj; versions: Obj[]; page: Obj & { info: Obj } } | undefined;
    if (page) {
      for (const v of page.versions) if (v.version === p.version) v.status = status;
      Object.assign(page.page.info, { pending_version: null }, accept ? { version: current, edited_at: now, edited_by: by } : {});
      page.page.authority = authority;
      if (accept) { Object.assign(page.doc, stamp, { body: p.stagedBody }); page.page.body = p.stagedBody; }
    }
    const version = (versions[`/doc/${p.slug}/versions/${p.version}`] as { version: Obj } | undefined)?.version;
    if (version) Object.assign(version, { status }, accept ? { promoted_at: now } : {});
    // Where the page is listed: its space, its parent's children, the pages that link to it.
    each(docs, (o) => {
      for (const v of Object.values(o)) if (gone && Array.isArray(v)) drop(v as Obj[], (x) => x?.slug === p.slug && "authority" in x);
      if (o.slug === p.slug && "authority" in o) Object.assign(o, { authority }, "current_version" in o ? stamp : {});
    });
    if (gone) delete docs[`/doc/${p.slug}`];

    if (accept) {
      const rows = search["/search"] as Obj[];
      const words = { h: p.title, x: p.stagedBody.replace(/[#*`>]+/g, " ").replace(/\s+/g, " ").trim(), b: by, a: now };
      const row = rows.find((r) => r.t === "doc" && r.i === p.slug);
      if (row) Object.assign(row, words); else rows.push({ t: "doc", i: p.slug, s: p.section, ...words });
      // Home's "Docs promoted": the last day is the visitor's today.
      const days = (core["/home"] as { days: { docs: number }[] }).days;
      if (days.length) days[days.length - 1].docs++;
    }
    const peek = ask["/ask/peek"] as Record<string, Obj & { extra?: Obj }>;
    const chip = peek[`doc:${p.slug}`];
    if (chip && gone) delete peek[`doc:${p.slug}`];
    else if (chip) {
      chip.status = APPROVED.doc;
      if (accept) chip.updated = now;
      if (chip.extra) { if (accept) chip.extra.version = current; delete chip.extra.staged; }
    }
    if (p.import_id !== null) {
      const runs = [(work["/imports"] as { imports: Obj[] }).imports.find((r) => r.id === p.import_id), (work[`/imports/${p.import_id}`] as { run: Obj } | undefined)?.run];
      for (const r of runs) if (r) r.waiting = Number(r.waiting) - 1;
    }
    await counted("proposals");
  }

  async function adr(id: number, accept: boolean): Promise<{ status: number; body: Obj }> {
    const [core, work, ask] = await Promise.all(["core", "work", "ask"].map(part));
    const all = (work["/adrs"] as { adrs: Obj[] }).adrs;
    const row = all.find((a) => a.id === id);
    if (!row) return refused("not_found", 404);
    if (row.status !== "draft") return refused(`decision already ${String(row.status)}`);
    row.status = accept ? "ratified" : "rejected";
    for (const q of [core["/adrs?status=draft"], work["/adrs?status=draft&order=risk"]] as { adrs: Obj[] }[]) drop(q.adrs, (a) => a.id === id);
    const chip = (ask["/ask/peek"] as Record<string, Obj>)[`decision:${id}`];
    if (chip && accept) chip.status = APPROVED.decision;
    await counted("decisions");
    return { status: 200, body: { ok: true } };
  }

  const waiting = async (): Promise<StagedProposal[]> => ((await part("core"))["/proposals"] as { proposals: StagedProposal[] }).proposals;

  return {
    async give(path, body = "") {
      const d = /^\/doc\/([^/]+)\/(promote|reject)$/.exec(path);
      if (d) {
        let version: unknown;
        try { version = (JSON.parse(body) as { version?: unknown }).version; } catch { /* no version */ }
        const p = (await waiting()).find((x) => x.slug === decodeURIComponent(d[1]) && x.version === version);
        if (!p) return refused("This change is not waiting any more");
        await doc(p, d[2] === "promote");
        return { status: 200, body: { ok: true } };
      }
      const a = /^\/adr\/(\d+)\/(ratify|reject)$/.exec(path);
      if (a) return adr(Number(a[1]), a[2] === "ratify");
      const i = /^\/imports\/(\d+)\/(approve|reject)-all$/.exec(path);
      if (!i) return refused("not_found", 404);
      const id = Number(i[1]);
      const work = await part("work");
      const run = (work["/imports"] as { imports: Obj[] }).imports.find((r) => r.id === id);
      if (!run) return refused("not_found", 404);
      const mine = (await waiting()).filter((x) => x.import_id === id);
      for (const p of mine) await doc(p, i[2] === "approve");
      return { status: 200, body: { ok: true, done: mine.length, failed: 0, next: null, remaining: 0, space: run.space, space_name: run.space_name } };
    },
  };
}
