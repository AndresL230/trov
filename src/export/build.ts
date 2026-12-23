// An organization's export, file by file (docs/architecture/organizations.md › 9. Exporting an organization). This is
// the ORDER and the shape of the archive; the rows come from ./reads.ts, the bytes go through ./zip.ts, and what one
// export may cost is ./budget.ts.
//
// `entries` is a generator: nothing is read until the browser has taken what came before it. What people wrote comes
// first, history after it, stored files last, then manifest.json and README.txt — LAST on purpose, because only then is
// it known what is missing. An R2 object that is gone or fails is left out and named there. A database read that fails
// (after one more try) is thrown: the response errors, the browser says the download failed, and what it saved has no
// central directory, so it does not open.
import type { PlatformContext, TenantContext } from "../data/context";
import type { ArtifactKind } from "@shared/artifacts";
import { docImageKey } from "@shared/doc-images";
import { orgPath } from "@shared/orgs";
import { ancestorsOf, buildTree } from "@shared/docs-tree-core";
import { rawExtension } from "../artifacts/raw";
import { membersOf, projectsFor } from "../data/projects";
import { listMembers } from "../orgs/repo";
import { accessOf } from "../tools/projects";
import { EXPORT_FILE_MAX, type Budget } from "./budget";
import { Names, csvRow, safeSegment } from "./names";
import { manifestOf, readmeOf } from "./readme";
import {
  EXPORT_COLUMNS, exportArtifactFiles, exportArtifactLinks, exportArtifactTexts, exportArtifactVersions, exportArtifacts, exportDecisions, exportDocBodies,
  exportDocImages, exportDocVersions, exportDocs, exportFeed, exportHandoffs, exportPlan, exportPlanVersions, exportProjectPins, exportPromptVersions,
  exportPrompts, exportSpaces, exportSprintResources, exportSprints, exportTags, exportTicketAssignees, exportTicketComments, exportTicketEvents,
  exportTicketLinks, exportTickets, visibleArtifactSlugs, type ArtifactFileRow, type DocImage, type DocMeta, type ExportPage,
} from "./reads";
import type { ZipEntry } from "./zip";

export interface ExportJob {
  p: PlatformContext;
  ctx: TenantContext;
  bucket: R2Bucket;
  org: { slug: string; name: string };
  /** The app's address, for "open it here" lines. */
  origin: string;
  at: Date;
  budget: Budget;
}

// ── reading ──────────────────────────────────────────────────────────────────

/** Once more on a failure: every read here is a SELECT. */
const twice = <T>(fn: () => Promise<T>): Promise<T> => fn().catch(fn);

/** Every row of a paged read, one page in memory at a time. Out of budget it stops, and `what` is reported as cut. */
async function* rows<R, K>(b: Budget, what: string, first: K, read: (after: K) => Promise<ExportPage<R>>, keyOf: (r: R) => K): AsyncGenerator<R> {
  let after = first;
  for (;;) {
    if (!b.query()) { b.cut.add(what); return; }
    const page = await twice(() => read(after));
    yield* page.rows;
    if (!page.more) return;
    after = keyOf(page.rows[page.rows.length - 1]);
  }
}

/** A list that hangs off another, both in the same order: `take(key)` is that key's rows. Each side is read a page at
 *  a time; rows of a key nobody asks for (an item made after its own list was read) are passed over. */
class Groups<R extends { parent_key: string | number }> {
  private next: R | null = null;
  private done = false;
  constructor(private readonly from: AsyncGenerator<R>) {}
  private async peek(): Promise<R | null> {
    if (!this.next && !this.done) {
      const n = await this.from.next();
      if (n.done) this.done = true; else this.next = n.value;
    }
    return this.next;
  }
  async take(key: string | number): Promise<R[]> {
    const out: R[] = [];
    for (let r = await this.peek(); r && r.parent_key <= key; r = await this.peek()) {
      if (r.parent_key === key) out.push(r);
      this.next = null;
    }
    return out;
  }
}
type ByRow = { parent_key: number; row_key: number };
const NONE: readonly [number, number] = [0, 0];
const byRow = (r: ByRow): readonly [number, number] => [r.parent_key, r.row_key];

/** The listed columns of a row and nothing else: what travels beside them (row ids, cursor keys) stays here. */
const pick = (r: object, columns: readonly string[]): Record<string, unknown> => {
  const from = r as Record<string, unknown>;
  return Object.fromEntries(columns.map((c) => [c, from[c] ?? null]));
};
/** A stored JSON value as JSON; as it is when it is not. */
const json = (v: unknown): unknown => {
  if (typeof v !== "string") return v ?? null;
  try { return JSON.parse(v); } catch { return v; }
};
const strings = (v: unknown): string[] => { const a = json(v); return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string").sort() : []; };

// ── writing ──────────────────────────────────────────────────────────────────

async function* jsonList(b: Budget, what: string, items: AsyncIterable<unknown> | Iterable<unknown>): AsyncGenerator<string> {
  let n = 0;
  yield "[";
  for await (const x of items) {
    const s = `${n++ ? "," : ""}\n${JSON.stringify(x, null, 2)}`;
    b.wrote(s.length);
    b.count(what);
    yield s;
  }
  yield n ? "\n]\n" : "]\n";
}
async function* text(...parts: string[]): AsyncGenerator<string> { yield* parts; }

/** A doc image reference in a page's text. */
const IMAGE_REF = /(?<![\w./:-])\/img\/([0-9a-f]{64})(?![0-9a-f])/g;

/** An R2 object's bytes, whole; or why not. Read twice at most. */
async function bytesOf(bucket: R2Bucket, key: string): Promise<Uint8Array | string> {
  try {
    return await twice(async () => {
      const o = await bucket.get(key);
      if (!o) return "its stored file is missing";
      if (o.size > EXPORT_FILE_MAX) return "it is too large to put in an export";
      const bytes = new Uint8Array(await o.arrayBuffer());
      if (bytes.length !== o.size) throw new Error("short read");
      return bytes;
    });
  } catch {
    return "its stored file could not be read";
  }
}

/** The archive. */
export async function* entries(job: ExportJob): AsyncGenerator<ZipEntry> {
  const { p, ctx, budget: b, bucket } = job;
  const me = ctx.userId;
  const app = `${job.origin}${orgPath(job.org.slug)}`;
  const names = new Names();
  for (const n of ["README.txt", "manifest.json"]) names.take([], n);
  const list = (name: string, what: string, items: AsyncIterable<unknown> | Iterable<unknown>, folders: string[] = []): ZipEntry =>
    ({ name: names.take(folders, name), body: jsonList(b, what, items) });

  // ── people, tags, projects ──
  b.query();
  const members = await twice(() => listMembers(p, ctx));
  yield list("people.json", "people", members.map((m) => ({ handle: m.handle, name: m.name, role: m.role, title: m.title, responsibilities: m.responsibilities ?? null, joined_at: m.joined_at })));

  yield list("tags.json", "tags", rows(b, "tags", "", (a) => exportTags(ctx, a), (r) => r.name));

  b.query();
  const projects = (await twice(() => projectsFor(ctx, me))).filter((x) => accessOf(ctx, x) !== null);
  const projectSlug = new Map(projects.map((x) => [x.id, x.slug]));
  yield list("projects.json", "projects", projectRows());
  async function* projectRows(): AsyncGenerator<unknown> {
    if (!projects.length) return;
    const ids = projects.map((x) => x.id);
    const people = [];
    for (let i = 0; i < ids.length; i += 90) { // D1 binds at most 100 values a statement
      if (!b.query()) { b.cut.add("project members"); break; }
      people.push(...(await twice(() => membersOf(ctx, ids.slice(i, i + 90)))));
    }
    let pins: Awaited<ReturnType<typeof exportProjectPins>> = [];
    let open = new Set<string>();
    const artifactOf = (ref: string): string | null => (ref.startsWith("artifact:") ? ref.slice("artifact:".length) : null);
    if (b.query() && b.query()) {
      pins = await twice(() => exportProjectPins(ctx, ids));
      // Everything else a pin can name is the whole organization's; an artifact may be one person's own.
      open = await twice(() => visibleArtifactSlugs(ctx, me, pins.map((n) => artifactOf(n.ref)).filter((s): s is string => s !== null)));
    } else b.cut.add("project pins");
    for (const x of projects) {
      yield {
        slug: x.slug, name: x.name, description: x.description, instructions: x.instructions, visibility: x.visibility, owner: x.owner,
        created_at: x.created_at, updated_at: x.updated_at, archived_at: x.archived_at, archived_by: x.archived_by,
        // A private project keeps its member rows and ignores them, as its page does (src/tools/projects.ts).
        members: x.visibility === "private" ? [] : people.filter((m) => m.project_id === x.id).map((m) => ({ handle: m.handle, role: m.role, added_at: m.added_at })),
        pins: pins.filter((n) => n.project_id === x.id && (artifactOf(n.ref) === null || open.has(artifactOf(n.ref)!))).map((n) => ({ ref: n.ref, added_by: n.added_by, added_at: n.added_at })),
      };
    }
  }

  // ── the roadmap and its sprints ──
  const resources = new Groups(rows(b, "sprint resources", NONE, (a) => exportSprintResources(ctx, a), byRow));
  yield list("sprints.json", "sprints", (async function* () {
    for await (const s of rows(b, "sprints", 0, (a) => exportSprints(ctx, a), (r) => r.id)) {
      yield {
        ...pick(s, EXPORT_COLUMNS.sprints), github_ref: json(s.github_ref),
        github_issues: s.issues_total === null ? null : { closed: s.issues_closed, total: s.issues_total, computed_at: s.issues_computed_at },
        resources: (await resources.take(s.id)).map((r) => pick(r, EXPORT_COLUMNS.sprint_resources)),
      };
    }
  })(), ["roadmap"]);
  const plan = b.query() ? await twice(() => exportPlan(ctx)) : (b.cut.add("roadmap"), null);
  if (plan?.narrative) {
    b.wrote(String(plan.narrative).length);
    yield { name: names.take(["roadmap"], "roadmap.md"), body: text(`${plan.narrative}\n`) };
  }
  yield list("versions.json", "roadmap versions", (async function* () {
    for await (const v of rows(b, "roadmap versions", 0, (a) => exportPlanVersions(ctx, a), (r) => r.version)) {
      const { sprints_json, ...rest } = pick(v, EXPORT_COLUMNS.plan_versions);
      const snapshot = json(sprints_json);
      // The snapshot is of whole rows: the same columns as sprints.json, no more.
      yield { ...rest, sprints: Array.isArray(snapshot) ? snapshot.filter((x) => x && typeof x === "object").map((x) => pick(x, EXPORT_COLUMNS.sprints)) : [] };
    }
  })(), ["roadmap"]);

  // ── tickets ──
  // The CSV is written after the JSON from lines kept here: a few hundred bytes a ticket, no description.
  // A ticket made in Trov is stored under the product's old name (CLAUDE.md, Conventions); it is not written that way.
  const sourceOf = (s: unknown): string => (s === "canopy" ? "trov" : String(s));
  const csv: string[] = [csvRow(["Number", "Title", "Status", "Priority", "Category", "Requester", "Assignees", "Sprint", "Parent", "Comments", "Created", "Updated", "Source", "Source reference"])];
  yield list("tickets.json", "tickets", (async function* () {
    const children = {
      assignees: new Groups(rows(b, "ticket assignees", NONE, (a) => exportTicketAssignees(ctx, a), byRow)),
      comments: new Groups(rows(b, "ticket comments", NONE, (a) => exportTicketComments(ctx, a), byRow)),
      links: new Groups(rows(b, "ticket links", NONE, (a) => exportTicketLinks(ctx, a), byRow)),
      events: new Groups(rows(b, "ticket history", NONE, (a) => exportTicketEvents(ctx, a), byRow)),
    };
    for await (const t of rows(b, "tickets", 0, (a) => exportTickets(ctx, a), (r) => r.ticket_id)) {
      const assignees = (await children.assignees.take(t.ticket_id)).map((a) => String(a.login)).sort();
      const comments = (await children.comments.take(t.ticket_id)).map((c) => pick(c, EXPORT_COLUMNS.ticket_comments));
      csv.push(csvRow([t.number, t.title, t.status, t.priority, t.category, t.requester, assignees.join(", "), t.sprint_title, t.parent, comments.length, t.created_at, t.updated_at, sourceOf(t.source), t.source_ref]));
      yield {
        ...pick(t, EXPORT_COLUMNS.tickets), source: sourceOf(t.source), parent: t.parent, sprint: t.sprint === null ? null : { id: t.sprint, title: t.sprint_title }, assignees, comments,
        links: (await children.links.take(t.ticket_id)).map((l) => pick(l, EXPORT_COLUMNS.ticket_links)),
        history: (await children.events.take(t.ticket_id)).map((e) => pick(e, EXPORT_COLUMNS.ticket_events)),
      };
    }
  })());
  yield { name: names.take([], "tickets.csv"), body: text("\ufeff", ...csv) }; // the mark is what makes Excel read UTF-8
  csv.length = 0;

  // ── decisions, handoffs, prompts ──
  yield list("decisions.json", "decisions", (async function* () {
    for await (const r of rows(b, "decisions", 0, (a) => exportDecisions(ctx, a), (x) => x.id)) yield { ...pick(r, EXPORT_COLUMNS.adrs), tags: strings(r.tags) };
  })());
  yield list("handoffs.json", "handoffs", (async function* () {
    for await (const h of rows(b, "handoffs", 0, (a) => exportHandoffs(ctx, me, a), (x) => x.number)) yield { ...pick(h, EXPORT_COLUMNS.handoffs), context: json(h.context) };
  })());
  yield list("prompts.json", "prompts", (async function* () {
    const versions = new Groups(rows(b, "prompt versions", ["", 0] as readonly [string, number], (a) => exportPromptVersions(ctx, a), (r) => [r.parent_key, r.version] as const));
    for await (const r of rows(b, "prompts", "", (a) => exportPrompts(ctx, a), (x) => x.slug)) {
      yield { ...pick(r, EXPORT_COLUMNS.prompts), tags: strings(r.tags), versions: (await versions.take(r.slug)).map((v) => pick(v, EXPORT_COLUMNS.prompt_versions)) };
    }
  })());

  // ── docs ──
  yield list("spaces.json", "spaces", (async function* () {
    for await (const s of rows(b, "spaces", "", (a) => exportSpaces(ctx, a), (x) => x.slug)) yield { ...pick(s, EXPORT_COLUMNS.doc_spaces), owners: strings(s.owners) };
  })(), ["docs"]);
  const docs: DocMeta[] = [];
  for await (const d of rows(b, "pages", "", (a) => exportDocs(ctx, a), (x) => x.slug)) docs.push(d);
  const images = new Map<string, DocImage>();
  for await (const i of rows(b, "doc images", "", (a) => exportDocImages(ctx, a), (x) => x.sha256)) images.set(i.sha256, i);
  const imageExt = (i: DocImage): string => `.${rawExtension({ kind: "image", content_type: i.content_type, filename: null })}`;

  // Where each page goes: docs/<space>/<parent>/<page>.md, parents before children; an archived page in its space's
  // `_archived` folder. A page's slug is its name: unique in the organization, and the end of its address in Trov.
  const placed = new Map<string, { folders: string[]; base: string }>();
  const tree = buildTree(docs.filter((d) => d.archived_at === null));
  names.take(["docs"], "index.json");
  const place = (d: DocMeta, folders: string[]): void => {
    const path = names.take(folders, safeSegment(d.slug, "page"), ".md");
    placed.set(d.slug, { folders, base: path.slice(path.lastIndexOf("/") + 1, -".md".length) });
  };
  const depth = (d: DocMeta): number => (d.archived_at === null ? ancestorsOf(tree, d.slug).length : 0);
  for (const { d } of docs.map((d) => ({ d, n: depth(d) })).sort((x, y) => x.n - y.n)) {
    const up = d.archived_at === null ? tree.parentOf.get(d.slug) ?? null : null;
    const over = up === null ? null : placed.get(up)!;
    place(d, over ? [...over.folders, over.base] : ["docs", safeSegment(d.space, "space"), ...(d.archived_at === null ? [] : ["_archived"])]);
  }
  const fileOf = (slug: string, top = "docs", ext = ".md"): string => { const at = placed.get(slug)!; return [top, ...at.folders.slice(1), `${at.base}${ext}`].join("/"); };

  yield { name: "docs/index.json", body: jsonList(b, "pages", docs.map((d) => ({
    ...pick(d, EXPORT_COLUMNS.docs.filter((c) => c !== "body")), tags: strings(d.tags),
    file: d.current_version > 0 ? fileOf(d.slug) : null, // null: proposed, and nobody has approved it yet
    versions_file: fileOf(d.slug, "docs-history", ".json"),
  }))) };

  const used = new Set<string>();
  for await (const d of rows(b, "page text", "", (a) => exportDocBodies(ctx, a), (x) => x.slug)) {
    if (!placed.has(d.slug)) continue; // approved since the list was read
    const up = "../".repeat(placed.get(d.slug)!.folders.length);
    const body = d.body.replace(IMAGE_REF, (whole, sha: string) => {
      const i = images.get(sha);
      if (!i) return whole;
      used.add(sha);
      return `${up}images/${sha}${imageExt(i)}`;
    });
    b.wrote(body.length);
    yield { name: fileOf(d.slug), body: text(body, body.endsWith("\n") ? "" : "\n") };
  }

  // ── the feed, and what the artifacts are ──
  yield list("feed.json", "feed entries", (async function* () {
    for await (const f of rows(b, "feed entries", Number.MAX_SAFE_INTEGER, (a) => exportFeed(ctx, a), (x) => x.id)) {
      yield { ...pick(f, EXPORT_COLUMNS.feed), artifacts: json(f.artifacts), tags: strings(f.tags) };
    }
  })());

  const pages = new Map<number, { slug: string; kind: ArtifactKind; folder: string }>();
  const versionFile = (id: number, v: { version_no: number; content_type: string; filename: string | null }): string => {
    const at = pages.get(id)!;
    return `${at.folder}/v${v.version_no}.${rawExtension({ kind: at.kind, content_type: v.content_type, filename: v.filename })}`;
  };
  yield list("index.json", "artifacts", (async function* () {
    const versions = new Groups(rows(b, "artifact versions", NONE, (a) => exportArtifactVersions(ctx, me, a), byRow));
    const links = new Groups(rows(b, "artifact links", NONE, (a) => exportArtifactLinks(ctx, me, a), byRow));
    for await (const r of rows(b, "artifacts", 0, (a) => exportArtifacts(ctx, me, a), (x) => x.page_id)) {
      pages.set(r.page_id, { slug: r.slug, kind: r.kind as ArtifactKind, folder: names.take(["artifacts"], safeSegment(r.slug, "artifact")) });
      const { author_id, ...rest } = pick(r, EXPORT_COLUMNS.artifact_pages);
      yield {
        ...rest, author: author_id, tags: strings(r.tags),
        // Its project, when the owner can open that project.
        project: r.project_id === null ? null : projectSlug.get(r.project_id) ?? null,
        links: (await links.take(r.page_id)).map((l) => pick(l, EXPORT_COLUMNS.artifact_links)),
        versions: (await versions.take(r.page_id)).map((v) => ({ ...pick(v, EXPORT_COLUMNS.artifact_versions.filter((c) => c !== "content")), file: versionFile(r.page_id, v) })),
      };
    }
  })(), ["artifacts"]);

  // ── stored files and history: the newest of everything first ──
  const missing = (path: string, what: string, why: string, open: string): void => { b.missing.push({ path, what, why, open }); };
  const NO_ROOM = "the export reached its size limit";
  const artifactFiles = async function* (current: boolean): AsyncGenerator<ZipEntry> {
    const name = current ? "artifact text" : "older artifact text";
    const open = (v: ArtifactFileRow): string => `${app}#artifacts/${encodeURIComponent(pages.get(v.page_id)!.slug)}/v${v.version_no}`;
    for await (const v of rows(b, name, Number.MAX_SAFE_INTEGER, (a) => exportArtifactTexts(ctx, me, current, a), (x) => x.version_id)) {
      if (!pages.has(v.page_id)) continue;
      b.wrote(v.content.length);
      yield { name: versionFile(v.page_id, v), body: text(v.content) };
    }
    for await (const v of rows(b, current ? "artifact files" : "older artifact files", Number.MAX_SAFE_INTEGER, (a) => exportArtifactFiles(ctx, me, current, a), (x) => x.version_id)) {
      if (!pages.has(v.page_id)) continue;
      const path = versionFile(v.page_id, v);
      const bytes = b.file(v.size_bytes) ? await bytesOf(bucket, v.r2_key) : NO_ROOM;
      if (typeof bytes === "string") missing(path, `artifact ${pages.get(v.page_id)!.slug}, version ${v.version_no}`, bytes, open(v));
      else { b.count("stored artifact files"); yield { name: path, body: bytes }; }
    }
  };
  /** The images the pages written so far show, each once. */
  const written = new Set<string>();
  const imageFiles = async function* (): AsyncGenerator<ZipEntry> {
    for (const sha of used) {
      if (written.has(sha)) continue;
      written.add(sha);
      const i = images.get(sha)!;
      const path = `images/${sha}${imageExt(i)}`;
      const bytes = b.file(i.size_bytes) ? await bytesOf(bucket, docImageKey(sha)) : NO_ROOM;
      if (typeof bytes === "string") missing(path, "an image in a page", bytes, `${job.origin}/api/o/${job.org.slug}/img/${sha}`);
      else { b.count("images"); yield { name: path, body: bytes }; }
    }
  };
  yield* imageFiles();
  yield* artifactFiles(true);

  // One file per page, every version it ever had. Rows come in page order: a file is written until the page changes.
  const history = rows(b, "page history", ["", 0] as readonly [string, number], (a) => exportDocVersions(ctx, a), (v) => [v.slug, v.version] as const);
  for (let next = await history.next(); !next.done;) {
    const slug: string = next.value.slug;
    const versions = async function* (): AsyncGenerator<unknown> {
      for (; !next.done && next.value.slug === slug; next = await history.next()) {
        for (const m of next.value.body.matchAll(IMAGE_REF)) if (images.has(m[1])) used.add(m[1]);
        yield pick(next.value, EXPORT_COLUMNS.doc_versions.filter((c) => c !== "slug"));
      }
    };
    if (placed.has(slug)) yield { name: fileOf(slug, "docs-history", ".json"), body: jsonList(b, "page versions", versions()) };
    else for await (const _ of versions()) { /* a page nobody can open: proposed, then rejected */ }
  }
  yield* imageFiles();
  yield* artifactFiles(false);

  yield { name: "manifest.json", body: text(manifestOf(job)) };
  yield { name: "README.txt", body: text(readmeOf(job, app)) };
}

