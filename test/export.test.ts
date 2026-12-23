// Exporting an organization (src/export/; docs/architecture/organizations.md › 9): who may, what is in the zip, whose
// things are not, what is said when something is missing — read back with a reader of the format, CRCs checked.
import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import { TicketCreate } from "@shared/tickets";
import { SprintCreate } from "@shared/sprints";
import { docImageKey } from "@shared/doc-images";
import { app } from "../src/routes";
import { ORG_TABLES } from "../src/deletion/tables";
import { Budget, EXPORT_QUERIES_MAX, exportCaps, type ExportCaps } from "../src/export/budget";
import { entries } from "../src/export/build";
import { Names, csvCell, safeSegment } from "../src/export/names";
import { EXPORT_COLUMNS } from "../src/export/reads";
import { EXPORTED_BY_READER, LEFT_OUT } from "../src/export/tables";
import { crc32, streamOf, zip, type ZipEntry } from "../src/export/zip";
import { LIMITS } from "../src/platform/limits";
import { addBinaryVersion, createPage, deletePage, sha256Hex } from "../src/tools/artifacts";
import { archiveDoc } from "../src/tools/doc-archive";
import { createHandoff } from "../src/tools/handoffs";
import { savePrompt } from "../src/tools/prompts";
import { add_sprint_resource, create_sprint } from "../src/tools/sprints";
import { add_ticket_comment, create_ticket, set_ticket_parent, set_ticket_sprint } from "../src/tools/tickets";
import { append_feed, promote_doc, propose_doc_update, ratify_adr, reject_adr, stage_adr } from "../src/tools/writes";
import { write_plan } from "../src/tools/plan";
import { all, first, run } from "./helpers/db";
import { cookieFor, FIXTURE_ADMIN } from "./helpers/persons";
import { ORG_A, ORG_B, ensureMember, platformCtx, systemCtx, tenantCtx } from "./helpers/tenant";

const OWNER = "AnyaL512", ALICE = "ex-alice";
const A = () => systemCtx(ORG_A), B = () => systemCtx(ORG_B);
const T = "2026-10-01T00:00:00.000Z";
const e = env as unknown as Env;

// ── a zip reader: the central directory, then each entry ─────────────────────

async function unzip(buf: Uint8Array): Promise<Map<string, Uint8Array>> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const end = buf.length - 22;
  expect(v.getUint32(end, true), "end of central directory").toBe(0x06054b50);
  const n = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < n; i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    const method = v.getUint16(at + 10, true), crc = v.getUint32(at + 16, true), size = v.getUint32(at + 20, true), raw = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(buf.subarray(at + 46, at + 46 + nameLen));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const packed = buf.slice(from, from + size);
    const bytes = method === 0 ? packed : new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    expect(bytes.length, name).toBe(raw);
    expect(crc32(bytes), `crc of ${name}`).toBe(crc);
    expect(out.has(name), `${name} twice`).toBe(false);
    out.set(name, bytes);
    at += 46 + nameLen;
  }
  return out;
}
/** Read to the end as a browser does. (`new Response(s).arrayBuffer()` of a failing stream leaves a rejection of the
 *  runtime's own unhandled.) */
async function drain(s: ReadableStream<Uint8Array>): Promise<void> {
  const r = s.getReader();
  while (!(await r.read()).done) { /* on */ }
}
const str = (b: Uint8Array | undefined): string => new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(b);
type Files = Map<string, Uint8Array>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = (f: Files, name: string): any => { expect([...f.keys()]).toContain(name); return JSON.parse(str(f.get(name))); };
const everything = (f: Files): string => [...f].map(([n, b]) => `${n}\n${str(b)}`).join("\n");

const get = (cookie: string, path = "/export", slug = "mossgrove", headers: Record<string, string> = {}, over: unknown = env) =>
  app.request(`/api/o/${slug}${path}`, { headers: { cookie, ...headers } }, over as typeof env);
async function exported(cookie: string, slug = "mossgrove", over: unknown = env): Promise<Files> {
  const res = await get(cookie, "/export", slug, {}, over);
  expect(res.status).toBe(200);
  return unzip(new Uint8Array(await res.arrayBuffer()));
}
/** The archive with caps of the test's own. */
async function withCaps(caps: Partial<ExportCaps>, bucket: R2Bucket = env.ARTIFACTS_BUCKET): Promise<{ files: Files; budget: Budget }> {
  const budget = new Budget({ ...exportCaps({}), ...caps });
  const at = new Date(T);
  const body = streamOf(zip(entries({ p: platformCtx(OWNER), ctx: await tenantCtx(OWNER), bucket, org: { slug: "mossgrove", name: "Mossgrove" }, origin: "https://trov.test", at, budget }), at));
  return { files: await unzip(new Uint8Array(await new Response(body).arrayBuffer())), budget };
}

// ── content ──────────────────────────────────────────────────────────────────

const doc = (slug: string, body: string, extra: Record<string, unknown> = {}) =>
  ({ slug, section: "reference" as const, title: `Title of ${slug}`, body, change_summary: "why", confidence: "high" as const, ...extra });
const png = (mark: string) => new TextEncoder().encode(`\x89PNG\r\n\x1a\n${mark}`);

interface Fx { owner: string; img: string; ticket: number; sub: number; sprint: number; pdf: string; pdfKey: string }
async function seed(): Promise<Fx> {
  const owner = await cookieFor(OWNER);
  await cookieFor(ALICE);
  const img = await sha256Hex(png("doc image"));
  await env.ARTIFACTS_BUCKET.put(docImageKey(img), png("doc image"));
  await run(env.DB, `INSERT INTO doc_images (org_id, sha256, content_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, 'image/png', 17, ?, ?)`, ORG_A, img, ALICE, T);

  await propose_doc_update(A(), doc("guide", `# Guide\n\n![shot](/img/${img})\n\nHéllo 世界`), ALICE); await promote_doc(A(), "guide", 1, OWNER);
  await propose_doc_update(A(), doc("guide", "# Guide, proposed"), ALICE);
  await propose_doc_update(A(), doc("setup", "# Setup\n"), ALICE); await promote_doc(A(), "setup", 1, OWNER);
  await run(env.DB, `UPDATE docs SET parent_slug = 'guide' WHERE org_id = ? AND slug = 'setup'`, ORG_A);
  await propose_doc_update(A(), doc("old", "# Old"), ALICE); await promote_doc(A(), "old", 1, OWNER);
  await archiveDoc(await tenantCtx(OWNER), "old");
  await propose_doc_update(A(), doc("waiting", "# Not approved"), ALICE);
  await append_feed(A(), { author: ALICE, summary: "A feed line", body: "Feed body", tags: ["infra"] });
  const adr = (t: string) => ({ title: t, context: "c", decision: "d", rationale: "r", confidence: "high" as const });
  await ratify_adr(A(), await stage_adr(A(), adr("Kept decision"), ALICE));
  await reject_adr(A(), await stage_adr(A(), adr("Rejected decision"), ALICE));

  const sprint = (await create_sprint(A(), SprintCreate.parse({ label: "First sprint" }), ALICE)).id;
  await add_sprint_resource(A(), sprint, "https://example.com/resource");
  await write_plan(A(), { now: "Now part.", next: "Next part.", later: "Later part.", sprints: [] }, OWNER);
  // The other org's tickets first, so a row id is never the number by luck.
  for (let i = 0; i < 3; i++) await create_ticket(B(), TicketCreate.parse({ title: `B_CANARY ticket ${i}` }), "boss");
  const ticket = await create_ticket(A(), TicketCreate.parse({ title: "=HYPERLINK(\"http://evil\",\"x\")", body: "Ticket body", assignees: [ALICE], link: "https://example.com/linked" }), ALICE);
  await add_ticket_comment(A(), ticket, "A comment", ALICE);
  const sub = await create_ticket(A(), TicketCreate.parse({ title: "Sub, \"quoted\"" }), ALICE);
  await set_ticket_parent(A(), ticket, sub);
  await set_ticket_sprint(A(), ticket, sprint);
  await savePrompt(A(), ALICE, { slug: "review", title: "Review", body: "v1 body", tags: ["x"], status: "published" }, "human");
  await savePrompt(A(), ALICE, { slug: "review", title: "Review", body: "v2 body", status: "draft" }, "human");

  await createPage(A(), { title: "Page art", kind: "markdown", area: "auth", content: "# art" }, ALICE);
  await createPage(A(), { title: "Mine alone", kind: "html", area: "auth", content: "<p>owner's own</p>", visibility: "private" }, OWNER);
  const pdf = (await createPage(A(), { title: "A pdf", kind: "pdf", area: "auth", bytes: new TextEncoder().encode("%PDF-1 one").buffer as ArrayBuffer, filename: "../../evil.pdf", content_type: "application/pdf" } as never, ALICE, env.ARTIFACTS_BUCKET)).slug;
  await addBinaryVersion(A(), env.ARTIFACTS_BUCKET, pdf, { bytes: new TextEncoder().encode("%PDF-1 two").buffer as ArrayBuffer, filename: "b.pdf", content_type: "application/pdf" } as never, ALICE);
  const pdfKey = (await first<{ r2_key: string }>(env.DB, `SELECT v.r2_key FROM artifact_versions v JOIN artifact_pages p ON p.id = v.page_id WHERE p.org_id = ? AND p.slug = ? AND v.version_no = 2`, ORG_A, pdf))!.r2_key;
  return { owner, img, ticket, sub, sprint, pdf, pdfKey };
}
/** Things of ALICE's that the owner cannot open in the app. */
async function seedPrivate(): Promise<void> {
  await createPage(A(), { title: "HIDDEN artifact", kind: "markdown", area: "auth", content: "HIDDEN artifact text", visibility: "private" }, ALICE);
  await run(env.DB, `INSERT INTO entry_tags (org_id, tag, entry_type, entry_id) VALUES (?, 'infra', 'artifact', 'hidden-artifact')`, ORG_A);
  await createPage(A(), { title: "HIDDEN deleted", kind: "markdown", area: "auth", content: "HIDDEN deleted text" }, ALICE);
  await deletePage(A(), "hidden-deleted", ALICE, false);
  await ensureMember("ex-bo");
  await createHandoff(A(), ALICE, { recipient: "ex-bo", body: "HIDDEN handoff" });
  await run(env.DB, `UPDATE feed SET summary = 'a handoff line' WHERE org_id = ? AND summary LIKE '%HIDDEN%'`, ORG_A); // the feed announces it to everyone
  const project = async (slug: string, visibility: string, owner = ALICE): Promise<number> => Number((await run(env.DB,
    `INSERT INTO projects (org_id, slug, name, description, icon, color, instructions, visibility, owner, created_at, updated_at) VALUES (?, ?, ?, '', 'server', '#525cc3', ?, ?, ?, ?, ?)`,
    ORG_A, slug, slug, `${slug} instructions`, visibility, owner, T, T)).meta.last_row_id);
  await project("hidden-private", "private"); await project("hidden-members", "members");
  const open = await project("open-project", "org");
  for (const ref of ["ticket:1", "artifact:page-art", "artifact:hidden-artifact"]) await run(env.DB, `INSERT INTO project_pins (org_id, project_id, ref, added_by, added_at) VALUES (?, ?, ?, ?, ?)`, ORG_A, open, ref, ALICE, T);
  const thread = Number((await run(env.DB, `INSERT INTO chat_threads (org_id, handle, title, created_at, updated_at) VALUES (?, ?, 'HIDDEN thread', ?, ?)`, ORG_A, ALICE, T, T)).meta.last_row_id);
  await run(env.DB, `INSERT INTO chat_messages (org_id, thread_id, role, mode, content_json, created_at) VALUES (?, ?, 'user', 'smart', '{"text":"HIDDEN question"}', ?)`, ORG_A, thread, T);
}

// ─────────────────────────────────────────────────────────────────────────────

describe("the zip writer", () => {
  it("crc32 matches the published check value, whole or in pieces", () => {
    const b = new TextEncoder().encode("123456789");
    expect(crc32(b)).toBe(0xcbf43926);
    expect(crc32(b.subarray(4), crc32(b.subarray(0, 4)))).toBe(0xcbf43926);
    const long = Uint8Array.from({ length: 1003 }, (_, i) => (i * 31) & 255);
    expect(crc32(long.subarray(500), crc32(long.subarray(0, 500)))).toBe(crc32(long));
  });

  it("stores bytes, deflates text, keeps UTF-8 names and an empty file", async () => {
    async function* src(): AsyncGenerator<ZipEntry> {
      yield { name: "a.bin", body: Uint8Array.of(0, 1, 2, 255) };
      yield { name: "日本/é.txt", body: (async function* () { for (let i = 0; i < 5000; i++) yield `line ${i} 世界\n`; })() };
      yield { name: "empty.txt", body: (async function* () { /* nothing */ })() };
    }
    const buf = new Uint8Array(await new Response(streamOf(zip(src(), new Date(T)))).arrayBuffer());
    const f = await unzip(buf);
    expect([...f.keys()]).toEqual(["a.bin", "日本/é.txt", "empty.txt"]);
    expect([...f.get("a.bin")!]).toEqual([0, 1, 2, 255]);
    expect(str(f.get("日本/é.txt")).split("\n")).toHaveLength(5001);
    expect(f.get("empty.txt")!.length).toBe(0);
    expect(buf.length).toBeLessThan(40_000); // 90 KB of text, compressed
  });

  it("a source that fails errors the stream: no end record, so nothing opens it", async () => {
    async function* src(): AsyncGenerator<ZipEntry> {
      yield { name: "ok.txt", body: (async function* () { yield "ok"; })() };
      yield { name: "bad.txt", body: (async function* () { yield "x".repeat(200_000); throw new Error("disk gone"); })() };
    }
    await expect(drain(streamOf(zip(src(), new Date(T))))).rejects.toThrow("disk gone");
  });

  it("a cancelled download stops the work behind it", async () => {
    let made = 0, closed = false;
    async function* src(): AsyncGenerator<ZipEntry> {
      try { for (;;) { made++; yield { name: `${made}.bin`, body: new Uint8Array(100_000) }; } } finally { closed = true; }
    }
    const r = streamOf(zip(src(), new Date(T))).getReader();
    await r.read(); await r.cancel();
    expect(closed).toBe(true);
    expect(made).toBeLessThan(4);
  });
});

describe("names and CSV cells", () => {
  it("a segment never leaves its folder, and is a legal name everywhere", () => {
    expect(safeSegment("../../etc/passwd")).toBe("-..-etc-passwd");
    expect(safeSegment("..")).toBe("untitled");
    expect(safeSegment("a\\b:c*?")).toBe("a-b-c-");
    expect(safeSegment("CON")).toBe("_CON");
    expect(safeSegment("com1.txt")).toBe("_com1.txt");
    expect(safeSegment("trailing. . ")).toBe("trailing");
    expect(safeSegment("\u202Egnp.exe\u0000")).toBe("gnp.exe");
    expect(safeSegment("设计 – überblick")).toBe("设计 – überblick");
    expect(safeSegment("///", "page")).toBe("page");
    expect([...safeSegment("😀".repeat(200))]).toHaveLength(48);
  });
  it("two names a case-blind disk would merge are told apart", () => {
    const n = new Names();
    expect([n.take(["d"], "Read", ".md"), n.take(["d"], "read", ".md"), n.take(["e"], "read", ".md")]).toEqual(["d/Read.md", "d/read-2.md", "e/read.md"]);
  });
  it("a cell that would run as a formula is text; a number stays a number", () => {
    for (const s of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1", " =1", "＝1"]) expect(csvCell(s), s).toBe(`"'${s}"`);
    expect(csvCell("a \"b\", c")).toBe('"a ""b"", c"');
    expect(csvCell(-4)).toBe('"-4"');
    expect(csvCell(null)).toBe('""');
  });
});

const FORBIDDEN = /token|secret|cipher|wrapped|kek|password|session|webhook|hook|stripe|billing|customer|subscription|installation|r2_key|org_id|content_hash|email|_id$/i;
describe("what an export may hold", () => {
  it("every table with an org's rows is exported or left out with a reason, once", () => {
    const decided = [...Object.keys(EXPORT_COLUMNS), ...Object.keys(EXPORTED_BY_READER), ...Object.keys(LEFT_OUT)].sort();
    expect(decided).toEqual([...ORG_TABLES].sort());
    for (const [t, why] of Object.entries(LEFT_OUT)) expect(why.length, t).toBeGreaterThan(8);
  });
  it("every listed column exists, and none is a credential, a hash of one or a row id", async () => {
    for (const [table, columns] of Object.entries(EXPORT_COLUMNS)) {
      const have = (await all<{ name: string }>(env.DB, `SELECT name FROM pragma_table_info(?)`, table)).map((c) => c.name);
      for (const c of columns) {
        expect(have, `${table}.${c}`).toContain(c);
        if (c !== "author_id") expect(c, table).not.toMatch(FORBIDDEN); // a handle, under an old name
      }
    }
  });
});

describe("GET /export", () => {
  let fx: Fx;
  beforeEach(async () => { await ensureMember("boss", "owner", ORG_B); fx = await seed(); });

  it("is an owner's: a member and an admin are refused, a bearer header is refused, a stranger sees no org", async () => {
    for (const who of [ALICE, FIXTURE_ADMIN]) for (const path of ["/export", "/export/check"]) {
      const res = await get(await cookieFor(who), path);
      expect(res.status, `${who} ${path}`).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe("forbidden");
    }
    expect((await get(fx.owner, "/export", "mossgrove", { authorization: "Bearer x" })).status).toBe(403);
    expect((await get(await cookieFor("boss", { member: false }))).status).toBe(404);
    expect((await get("", "/export")).status).toBe(401);
    expect(await all(env.DB, `SELECT 1 FROM org_admin_audit WHERE action = 'org.export'`)).toEqual([]);
    expect(await all(env.DB, `SELECT 1 FROM abuse_counters WHERE action LIKE 'org_export%'`)).toEqual([]);
  });

  it("another site cannot start one", async () => {
    expect((await get(fx.owner, "/export", "mossgrove", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await get(fx.owner, "/export/check", "mossgrove", { "sec-fetch-site": "same-origin" })).status).toBe(200);
  });

  it("answers a named, uncached attachment and records who took it", async () => {
    const res = await get(fx.owner);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="trov-mossgrove-\d{4}-\d\d-\d\d\.zip"$/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    await res.arrayBuffer();
    expect(await all(env.DB, `SELECT org_id, actor, action, target FROM org_admin_audit WHERE action = 'org.export'`)).toEqual([{ org_id: ORG_A, actor: OWNER, action: "org.export", target: ORG_A }]);
  });

  it("holds the content: docs in their tree, history, tickets whole, the rest", async () => {
    await seedPrivate();
    await run(env.DB, `UPDATE plan_versions SET sprints_json = json_insert(sprints_json, '$[#]', json_object('id', 9, 'title', 'Snap', 'org_id', 'org_x', 'source_key', 'k')) WHERE org_id = ?`, ORG_A);
    const f = await exported(fx.owner);
    const space = (await first<{ space: string }>(env.DB, `SELECT space FROM docs WHERE org_id = ? AND slug = 'guide'`, ORG_A))!.space;
    expect(str(f.get(`docs/${space}/guide.md`))).toBe(`# Guide\n\n![shot](../../images/${fx.img}.png)\n\nHéllo 世界\n`);
    expect([...f.get(`images/${fx.img}.png`)!]).toEqual([...png("doc image")]);
    expect(str(f.get(`docs/${space}/guide/setup.md`))).toBe("# Setup\n");
    expect(f.has(`docs/${space}/_archived/old.md`)).toBe(true);
    expect(f.has(`docs/${space}/waiting.md`)).toBe(false);
    const index = j(f, "docs/index.json") as { slug: string; file: string | null; versions_file: string }[];
    expect(index.map((d) => d.slug)).toEqual(["guide", "old", "setup", "waiting"]);
    for (const d of index) { if (d.file) expect(f.has(d.file), d.file).toBe(true); expect(f.has(d.versions_file), d.versions_file).toBe(true); }
    expect(index.find((d) => d.slug === "waiting")!.file).toBeNull();
    expect((j(f, `docs-history/${space}/guide.json`) as { version: number; status: string; body: string }[]).map((v) => [v.version, v.status, v.body.slice(0, 17)]))
      .toEqual([[1, expect.any(String), "# Guide\n\n![shot]("], [2, "staged", "# Guide, proposed"]]);

    const tickets = j(f, "tickets.json");
    expect(tickets.map((t: { number: number }) => t.number)).toEqual([fx.ticket, fx.sub]);
    expect(tickets[0]).toMatchObject({ number: 1, source: "trov", body: "Ticket body", assignees: [ALICE], sprint: { id: fx.sprint, title: "First sprint" }, comments: [{ author: ALICE, body: "A comment" }], links: [{ url: "https://example.com/linked" }] });
    expect(tickets[0].history.length).toBeGreaterThan(0);
    expect([tickets[0].parent, tickets[1].parent].filter((x) => x !== null)).toHaveLength(1); // by number
    expect(Object.keys(tickets[0])).not.toContain("ticket_id");
    const csv = str(f.get("tickets.csv"));
    expect(csv.startsWith("\ufeff\"Number\"")).toBe(true);
    expect(csv).toContain(`"1","'=HYPERLINK(""http://evil"",""x"")"`);
    expect(csv).toContain('"Sub, ""quoted"""');

    expect(j(f, "decisions.json").map((d: { title: string }) => d.title)).toEqual(["Kept decision"]);
    expect(j(f, "feed.json").find((x: { summary: string }) => x.summary === "A feed line")).toMatchObject({ author: ALICE, body: "Feed body", tags: ["infra"] });
    expect(j(f, "prompts.json")[0]).toMatchObject({ slug: "review", tags: ["x"], versions: [{ version: 1, body: "v1 body" }, { version: 2, body: "v2 body", status: "draft" }] });
    expect(j(f, "roadmap/sprints.json")[0]).toMatchObject({ title: "First sprint", resources: [{ url: "https://example.com/resource" }] });
    expect(str(f.get("roadmap/roadmap.md"))).toContain("Now part.");
    const plan = j(f, "roadmap/versions.json");
    expect(plan.at(-1).narrative).toContain("Later part.");
    expect(plan.at(-1).sprints.at(-1)).toMatchObject({ id: 9, title: "Snap" });
    const people = j(f, "people.json") as Record<string, unknown>[];
    expect(people.find((x) => x.handle === OWNER)!.role).toBe("owner");
    expect(Object.keys(people[0]).sort()).toEqual(["handle", "joined_at", "name", "responsibilities", "role", "title"]);
    expect(j(f, "tags.json").length).toBeGreaterThan(0);
    expect(j(f, "docs/spaces.json").length).toBeGreaterThan(0);

    const arts = j(f, "artifacts/index.json") as { slug: string; versions: { file: string }[] }[];
    expect(arts.map((x) => x.slug).sort()).toEqual([fx.pdf, "mine-alone", "page-art"].sort());
    for (const x of arts) for (const v of x.versions) expect(f.has(v.file), v.file).toBe(true);
    expect(str(f.get("artifacts/mine-alone/v1.html"))).toBe("<p>owner's own</p>");
    expect(str(f.get(`artifacts/${fx.pdf}/v2.pdf`))).toBe("%PDF-1 two");
    expect(str(f.get(`artifacts/${fx.pdf}/v1.pdf`))).toBe("%PDF-1 one");

    expect([...f.keys()].slice(-2)).toEqual(["manifest.json", "README.txt"]);
    expect(j(f, "manifest.json")).toMatchObject({ format: "trov-export", complete: true, cut_short: [], files_left_out: [], exported_by: OWNER, counts: { tickets: 2, decisions: 1, pages: 4 } });
    expect(str(f.get("README.txt"))).toContain("COMPLETE: everything listed below is here.");
    expect(str(f.get("README.txt"))).toContain("\nimages/\n");
    expect(everything(f)).not.toMatch(/org_id|org_saplinglearn|source_key|content_hash|r2_key/);
  });

  it("leaves out what the owner cannot open: other people's private artifacts, projects, handoffs and Ask threads", async () => {
    await seedPrivate();
    await createHandoff(A(), ALICE, { body: "for anyone" });
    await createHandoff(A(), ALICE, { recipient: OWNER, body: "for the owner" });
    const f = await exported(fx.owner);
    expect(everything(f)).not.toMatch(/hidden/i);
    expect(j(f, "handoffs.json").map((h: { body: string }) => h.body)).toEqual(["for anyone", "for the owner"]);
    expect(j(f, "handoffs.json")[0]).not.toHaveProperty("claimed_by_session");
    const projects = j(f, "projects.json");
    expect(projects.map((x: { slug: string }) => x.slug)).toEqual(["open-project"]);
    expect(projects[0].pins.map((x: { ref: string }) => x.ref)).toEqual(["ticket:1", "artifact:page-art"]);
  });

  it("never holds another organization's rows, either way round", async () => {
    await propose_doc_update(B(), doc("guide", "B_CANARY doc"), "boss"); await promote_doc(B(), "guide", 1, "boss");
    await append_feed(B(), { author: "boss", summary: "B_CANARY feed", tags: ["infra"] });
    await stage_adr(B(), { title: "B_CANARY adr", context: "", decision: "", rationale: "", confidence: "high" }, "boss");
    await savePrompt(B(), "boss", { slug: "review", title: "B_CANARY prompt", body: "B_CANARY prompt", status: "published" }, "human");
    await createPage(B(), { title: "Page art", kind: "markdown", area: "auth", content: "B_CANARY artifact" }, "boss");
    await createHandoff(B(), "boss", { body: "B_CANARY handoff" });
    await create_sprint(B(), SprintCreate.parse({ label: "B_CANARY sprint" }), "boss");
    // AnyaL512 owns both: even then, one organization's export is that organization.
    await ensureMember(OWNER, "owner", ORG_B);
    const a = await exported(fx.owner);
    expect(everything(a)).not.toContain("B_CANARY");
    expect(everything(a)).not.toContain("boss");
    const b = everything(await exported(fx.owner, "acme"));
    expect(b.match(/B_CANARY/g)!.length).toBeGreaterThan(8);
    for (const s of ["A feed line", "Kept decision", "Ticket body", "v1 body", "%PDF", "First sprint", ALICE, fx.img]) expect(b, s).not.toContain(s);
  });

  it("holds no credential, nor anything that names one", async () => {
    await run(env.DB, `INSERT INTO org_keys (org_id, key_version, wrapped_key, wrap_iv, kek_fingerprint, created_at) VALUES (?, 1, 'LEAK_key', 'LEAK_iv', 'LEAK_fp', ?)`, ORG_A, T);
    await run(env.DB, `INSERT INTO org_secrets (org_id, kind, scope, ciphertext, iv, key_version, hint_last4, created_by, created_at) VALUES (?, 'github_token', '', 'LEAK_cipher', 'LEAK_iv', 1, 'LEAK', ?, ?)`, ORG_A, OWNER, T);
    await run(env.DB, `INSERT INTO org_repos (id, org_id, repo_full_name, is_primary, created_at, created_by) VALUES ('LEAK_hook', ?, 'a/b', 1, ?, ?)`, ORG_A, T, OWNER);
    await run(env.DB, `INSERT INTO mcp_tokens (person, token_hash, created_at, revoked, token_hint, org_id) VALUES (?, 'LEAK_hash', ?, 0, 'LEAK', ?)`, OWNER, T, ORG_A);
    await run(env.DB, `INSERT INTO org_invites (org_id, email, role, invited_by, status, created_at) VALUES (?, 'LEAK@example.com', 'member', ?, 'pending', ?)`, ORG_A, OWNER, T);
    await run(env.DB, `UPDATE orgs SET billing_customer_id = 'LEAK_cus', billing_subscription_id = 'LEAK_sub' WHERE id = ?`, ORG_A);
    await run(env.DB, `UPDATE persons SET email = 'LEAK@example.com' WHERE handle = ?`, ALICE);
    expect(everything(await exported(fx.owner))).not.toMatch(/LEAK/i);
  });

  it("pages: more rows than one page holds, and long ones, arrive once each and in order", async () => {
    const stmts = [];
    for (let i = 0; i < 230; i++) stmts.push(env.DB.prepare(`INSERT INTO feed (org_id, author, summary, body, created_at) VALUES (?, ?, ?, ?, ?)`).bind(ORG_A, ALICE, `paged ${i}`, i % 50 === 0 ? "L".repeat(900_000) : "s", T));
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
    const ticketRow = (await first<{ id: number }>(env.DB, `SELECT id FROM tickets WHERE org_id = ? AND number = ?`, ORG_A, fx.ticket))!.id;
    await env.DB.batch(Array.from({ length: 200 }, (_, i) => env.DB.prepare(`INSERT INTO ticket_comments (org_id, ticket_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)`).bind(ORG_A, ticketRow, ALICE, `c${i}`, T)));
    const f = await exported(fx.owner);
    expect(j(f, "feed.json").map((x: { summary: string }) => x.summary).filter((s: string) => s.startsWith("paged"))).toEqual(Array.from({ length: 230 }, (_, i) => `paged ${229 - i}`));
    expect(j(f, "tickets.json")[0].comments.map((c: { body: string }) => c.body)).toEqual(["A comment", ...Array.from({ length: 200 }, (_, i) => `c${i}`)]);
  });

  it("an artifact whose stored file is gone is named in README.txt and manifest.json, and the rest is there", async () => {
    await env.ARTIFACTS_BUCKET.delete(fx.pdfKey);
    const f = await exported(fx.owner);
    expect(f.has(`artifacts/${fx.pdf}/v2.pdf`)).toBe(false);
    expect(f.has(`artifacts/${fx.pdf}/v1.pdf`)).toBe(true);
    const m = j(f, "manifest.json");
    expect(m.complete).toBe(false);
    expect(m.files_left_out).toEqual([{ path: `artifacts/${fx.pdf}/v2.pdf`, what: `artifact ${fx.pdf}, version 2`, why: "its stored file is missing", open: `http://localhost/mossgrove/#artifacts/${fx.pdf}/v2` }]);
    expect(str(f.get("README.txt"))).toContain("NOT COMPLETE");
    expect(str(f.get("README.txt"))).toContain(`artifacts/${fx.pdf}/v2.pdf`);
  });

  it("a stored file that fails halfway is tried once more, then left out: no half file in the zip", async () => {
    let reads = 0;
    const flaky = (always: boolean) => ({
      get: async (key: string) => {
        const o = await env.ARTIFACTS_BUCKET.get(key);
        if (key !== fx.pdfKey || !o || (!always && reads++ > 0)) return o;
        return { size: o.size, arrayBuffer: async () => { throw new Error("connection lost"); } };
      },
    }) as unknown as R2Bucket;
    const once = await withCaps({}, flaky(false));
    expect(str(once.files.get(`artifacts/${fx.pdf}/v2.pdf`))).toBe("%PDF-1 two");
    expect(once.budget.complete).toBe(true);
    const gone = await withCaps({}, flaky(true));
    expect(gone.files.has(`artifacts/${fx.pdf}/v2.pdf`)).toBe(false);
    expect(gone.budget.missing.map((m) => m.why)).toEqual(["its stored file could not be read"]);
  });

  it("a database read that keeps failing fails the download rather than finish it", async () => {
    const DB = { prepare: (q: string) => { if (q.includes("FROM adrs")) throw new Error("D1 down"); return env.DB.prepare(q); }, batch: (s: D1PreparedStatement[]) => env.DB.batch(s) };
    const res = await get(fx.owner, "/export", "mossgrove", {}, { ...e, DB });
    expect(res.status).toBe(200);
    await expect(drain(res.body!)).rejects.toThrow("D1 down");
  });

  it("past the file caps the newest are kept and the rest are listed", async () => {
    const { files, budget } = await withCaps({ files: 2 }); // the page's image, then the pdf's current version
    expect(files.has(`images/${fx.img}.png`)).toBe(true);
    expect(files.has(`artifacts/${fx.pdf}/v2.pdf`)).toBe(true);
    expect(files.has(`artifacts/${fx.pdf}/v1.pdf`)).toBe(false);
    expect(budget.missing.map((m) => [m.path, m.why])).toEqual([[`artifacts/${fx.pdf}/v1.pdf`, "the export reached its size limit"]]);
    expect((await withCaps({ fileBytes: 5 })).budget.missing).toHaveLength(3);
  });

  it("past the read cap every list still closes, and README.txt says which stopped", async () => {
    for (const queries of [1, 6, 14, 24]) {
      const { files, budget } = await withCaps({ queries });
      for (const [name, bytes] of files) if (name.endsWith(".json")) expect(() => JSON.parse(str(bytes)), name).not.toThrow();
      expect(budget.complete).toBe(false);
      expect(budget.cut.size).toBeGreaterThan(0);
      for (const c of budget.cut) expect(str(files.get("README.txt"))).toContain(`  - ${c}\n`);
      expect(j(files, "manifest.json").cut_short).toEqual([...budget.cut]);
    }
    expect((await withCaps({ text: 50 })).budget.cut.size).toBeGreaterThan(0);
  });

  it("a small organization fits the allowance of a self-hosted Trov on Workers Free", async () => {
    expect(exportCaps({}).queries).toBe(EXPORT_QUERIES_MAX);
    const caps = exportCaps({ TROV_CRON_SUBREQUEST_BUDGET: "45" });
    expect(caps).toMatchObject({ queries: 37, files: 45 });
    expect([...(await withCaps(caps)).budget.cut]).toEqual([]);
  });

  it("five a day for a person, ten for the organization; the check says so without spending one", async () => {
    await run(env.DB, `DELETE FROM platform_admins WHERE person = ?`, OWNER); // a superadmin is never limited
    for (let i = 0; i < LIMITS.org_export.max; i++) {
      expect((await get(fx.owner, "/export/check")).status).toBe(200);
      const res = await get(fx.owner); expect(res.status).toBe(200); await res.body!.cancel();
    }
    for (const path of ["/export/check", "/export"]) {
      const res = await get(fx.owner, path);
      expect(res.status).toBe(429);
      const body = (await res.json()) as { error: string; retry_after: number };
      expect(body.error).toBe("rate_limited");
      expect(body.retry_after).toBeGreaterThan(0);
      expect(res.headers.get("retry-after")).toBe(String(body.retry_after));
    }
    expect(await all(env.DB, `SELECT 1 FROM org_admin_audit WHERE action = 'org.export'`)).toHaveLength(LIMITS.org_export.max);
    await ensureMember("ex-owner2", "owner"); await ensureMember("ex-owner3", "owner");
    const two = await cookieFor("ex-owner2"), three = await cookieFor("ex-owner3");
    for (let i = 0; i < 5; i++) { const res = await get(two); expect(res.status).toBe(200); await res.body!.cancel(); }
    expect((await get(three, "/export/check")).status).toBe(429);
    expect((await get(three)).status).toBe(429);
  });

  it("an archived organization's owner still gets it; a suspended one is not there", async () => {
    await run(env.DB, `UPDATE orgs SET archived_at = ?, archived_by = ? WHERE id = ?`, T, OWNER, ORG_A);
    expect(j(await exported(fx.owner), "tickets.json")).toHaveLength(2);
    await run(env.DB, `UPDATE orgs SET archived_at = NULL, archived_by = NULL, suspended_at = ?, suspended_by = 'x' WHERE id = ?`, T, ORG_A);
    expect((await get(fx.owner)).status).toBe(404);
    await run(env.DB, `UPDATE orgs SET suspended_at = NULL, suspended_by = NULL WHERE id = ?`, ORG_A);
  });

  it("an organization with nothing in it is a whole, valid zip", async () => {
    for (const t of ["ticket_events", "ticket_assignees", "ticket_links", "tickets"]) await run(env.DB, `DELETE FROM ${t} WHERE org_id = ?`, ORG_B);
    const f = await exported(await cookieFor("boss", { member: false }), "acme");
    expect(j(f, "tickets.json")).toEqual([]);
    expect(j(f, "manifest.json").complete).toBe(true);
    expect(str(f.get("README.txt"))).not.toContain("images/"); // it lists what is there
  });
});
