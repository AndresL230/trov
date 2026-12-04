/**
 * Security audit 1203: what the fixes of AUD-T3-04, AUD-T4-02, AUD-T4-03 and AUD-T4-04 must NOT break, and the
 * edges of each fix that the finding's own test (test/audit-1203.artifacts.test.ts,
 * test/audit-1203.isolation.cross-org.test.ts) does not reach.
 *
 *  • AUD-T3-04 / AUD-T4-02 (an upload link re-checks that its minter is still a member): a current member's link
 *    still lands, still once; a removed minter's link is the unknown-token 404 on every try.
 *  • AUD-T4-03 (a `file` keeps only a type on the allowlist): a listed type is kept; a version stored under the old
 *    rule is served by the new one.
 *  • AUD-T4-04 (a refused upload leaves nothing in R2): bytes another row holds are never deleted; an honest body in
 *    several chunks still lands; a second link for the same bytes does not keep a refused upload's object; and
 *    bytes that did reach R2 for a refused upload are freed by the route's sweep, unless a row holds them.
 *
 * Nothing leaves the test Worker: every request goes through `worker.fetch` with the test env (local D1, local R2).
 * R2 is not reset between tests, so every test uses bytes of its own.
 */
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { removeMember } from "../src/orgs/repo";
import { binaryContentType, consumeUploadToken, mintUploadToken, type ArtifactError } from "../src/tools/artifacts";
import { consumeDocImageToken, mintDocImageUpload, readDocImage } from "../src/tools/doc-images";
import { noCandidates, sweepR2 } from "../src/deletion/r2";
import { first, run } from "./helpers/db";
import { cookieFor, createBinary, get, mcpCall, put, sha256Hex, uniqueBytes, uploadUrl, wf } from "./helpers/artifacts";
import { FIXTURE_ADMIN } from "./helpers/persons";
import { ORG_A, ORG_B, ensureMember, platformCtx, systemCtx, tenantCtx } from "./helpers/tenant";

const RAW = "/api/o/saplinglearn/raw/a";
const BUCKET = () => env.ARTIFACTS_BUCKET;
const stream = (b: Uint8Array) => new Response(b).body!;
/** A body with no Content-Length, one chunk per part. */
const chunked = (...parts: Uint8Array[]): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({ start(c) { for (const p of parts) c.enqueue(p); c.close(); } });
/** The declared bytes as one chunk, then more: only the LENGTH is wrong (the AUD-T4-04 body). */
const declaredThenMore = (bytes: Uint8Array) => chunked(bytes, new Uint8Array(1024));
const putStream = (path: string, body: ReadableStream<Uint8Array>) => wf(path, { method: "PUT", body, duplex: "half" } as RequestInit);
const statusOf = async (res: Response): Promise<number> => { await res.arrayBuffer().catch(() => undefined); return res.status; };
const errOf = (p: Promise<unknown>): Promise<ArtifactError> => p.then(() => { throw new Error("expected a refusal"); }, (e: ArtifactError) => e);

/** Remove `handle` from SaplingLearn the way Org settings does (an admin's act). */
async function removeFromOrg(handle: string): Promise<void> {
  await cookieFor(FIXTURE_ADMIN);
  await removeMember(platformCtx(FIXTURE_ADMIN), await tenantCtx(FIXTURE_ADMIN), handle);
  expect(await first(env.DB, `SELECT 1 AS x FROM memberships WHERE org_id = ? AND user_id = ?`, ORG_A, handle)).toBeNull();
}

/** A doc-image upload link minted over MCP: its PUT path and the image's sha. */
async function docImageLink(handle: string, bytes: Uint8Array): Promise<{ path: string; sha: string }> {
  const sha = await sha256Hex(bytes);
  const mint = await mcpCall(handle, "upload_asset", { destination: "doc", sha256: sha, size_bytes: bytes.byteLength, content_type: "image/png" });
  expect(mint.isError, mint.text).toBe(false);
  expect(mint.body.uploaded).toBe(false);
  return { path: new URL(mint.body.upload_url).pathname, sha };
}

const versionsOf = async (slug: string): Promise<number> =>
  (await first<{ n: number }>(env.DB,
    `SELECT COUNT(*) AS n FROM artifact_versions v JOIN artifact_pages p ON p.id = v.page_id AND p.org_id = v.org_id WHERE p.org_id = ? AND p.slug = ?`, ORG_A, slug))!.n;

/** `real`, except that a put STORES the object and then reports that it did not (R2's `null`). */
const storesThenReportsFailure = (real: R2Bucket): R2Bucket => new Proxy(real, {
  get(target, key) {
    if (key === "put") return async (...a: Parameters<R2Bucket["put"]>) => { await target.put(...a); return null; };
    const v = Reflect.get(target, key) as unknown;
    return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(target) : v;
  },
});

describe("AUD-T3-04 / AUD-T4-02: an upload link and its minter's membership", () => {
  it("a current member's artifact upload URL still lands its version, and only once", async () => {
    const me = await cookieFor("aud-u-member");
    const bytes = uniqueBytes("aud-u-member-file", 128);
    const t = await uploadUrl(me, { title: "Aud U member upload", kind: "file", area: "data", size_bytes: bytes.byteLength, sha256: await sha256Hex(bytes), filename: "member.bin" });
    expect(t.status).toBe(201);
    const landed = await put(t.path!, bytes);
    expect(landed.status).toBe(200);
    expect(await landed.json()).toMatchObject({ version_no: 1, unchanged: false });
    expect(await versionsOf(t.dto.slug)).toBe(1);
    expect(await statusOf(await put(t.path!, bytes))).toBe(410); // single use
    expect(await versionsOf(t.dto.slug)).toBe(1);
  });

  it("a current member's doc-image upload URL still stores the image, and only once", async () => {
    const ME = "aud-u-img-member";
    const bytes = uniqueBytes("aud-u-member-image", 96);
    const { path, sha } = await docImageLink(ME, bytes);
    const landed = await put(path, bytes);
    expect(landed.status).toBe(200);
    expect(await landed.json()).toMatchObject({ ref: `/img/${sha}`, sha256: sha, size_bytes: bytes.byteLength, content_type: "image/png" });
    expect(await first(env.DB, `SELECT uploaded_by FROM doc_images WHERE org_id = ? AND sha256 = ?`, ORG_A, sha)).toEqual({ uploaded_by: ME });
    expect(await statusOf(await put(path, bytes))).toBe(410); // single use
  });

  it("a removed minter's artifact link is the unknown-token 404 on EVERY try (never 410), writes nothing, and works again only for a member", async () => {
    const LEAVER = "aud-u-leaver";
    const me = await cookieFor(LEAVER);
    const bytes = uniqueBytes("aud-u-leaver-file", 64);
    const t = await uploadUrl(me, { title: "Aud U leaver", kind: "file", area: "data", size_bytes: bytes.byteLength, sha256: await sha256Hex(bytes), filename: "leaver.bin" });
    expect(t.status).toBe(201);
    await removeFromOrg(LEAVER);
    const unknown = await put(`/api/artifacts/upload/${"A".repeat(43)}`, bytes);
    const unknownBody = await unknown.text();
    for (let i = 0; i < 2; i++) {
      const res = await put(t.path!, bytes);
      expect([res.status, await res.text()]).toEqual([404, unknownBody]);
    }
    expect(unknown.status).toBe(404);
    expect(await versionsOf(t.dto.slug)).toBe(0);
    expect(await BUCKET().head(`artifacts/${await sha256Hex(bytes)}`)).toBeNull(); // refused before a byte went to R2
    // The refusal released the claim (as a handoff's upload does): back in the org, the same link lands.
    await ensureMember(LEAVER, "member", ORG_A);
    expect(await statusOf(await put(t.path!, bytes))).toBe(200);
    expect(await versionsOf(t.dto.slug)).toBe(1);
  });

  it("a removed minter's doc-image link is the unknown-token 404 on EVERY try, and stores nothing", async () => {
    const LEAVER = "aud-u-img-leaver";
    const bytes = uniqueBytes("aud-u-leaver-image", 64);
    const { path, sha } = await docImageLink(LEAVER, bytes);
    await removeFromOrg(LEAVER);
    const unknown = await put(`/api/artifacts/upload/${"B".repeat(43)}`, bytes);
    const unknownBody = await unknown.text();
    for (let i = 0; i < 2; i++) {
      const res = await put(path, bytes);
      expect([res.status, await res.text()]).toEqual([404, unknownBody]);
    }
    expect(await first(env.DB, `SELECT 1 AS x FROM doc_images WHERE sha256 = ?`, sha)).toBeNull();
    expect(await BUCKET().head(`doc-images/${sha}`)).toBeNull();
    expect(await first(env.DB, `SELECT used_at FROM doc_image_upload_tokens WHERE org_id = ? AND sha256 = ?`, ORG_A, sha)).toEqual({ used_at: null });
  });
});

describe("AUD-T4-03: the type a `file` keeps", () => {
  // The whole allowlist (FILE_TYPES, src/tools/artifacts.ts): a change to it is a change to this list.
  const KEPT = [
    "text/plain", "text/csv", "application/json", "application/zip",
    "text/markdown", "application/x-zip-compressed", "application/gzip", "application/x-tar",
    "application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ];

  it("a listed type is kept (parameters and case aside); everything else is application/octet-stream", () => {
    for (const type of KEPT) expect(binaryContentType("file", type, null), type).toBe(type);
    expect(binaryContentType("file", "Text/CSV; charset=utf-8", "dump.csv")).toBe("text/csv");
    expect(binaryContentType("file", "application/octet-stream", null)).toBe("application/octet-stream");
    for (const type of [
      "text/html", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/xml", "application/atom+xml",
      "text/javascript", "text/javascript; charset=utf-8", "TEXT/X-JAVASCRIPT", "application/x-javascript", "text/jscript",
      "text/css", "application/wasm", "text/vtt", "application/pdf", "image/png", "text/x-anything", "not a mime", "",
    ]) expect(binaryContentType("file", type, "a.bin"), type).toBe("application/octet-stream");
    // The filename never picks the type of a `file`.
    expect(binaryContentType("file", null, "page.html")).toBe("application/octet-stream");
    // The other binary kinds are untouched by the list.
    expect(binaryContentType("pdf", "text/x-javascript", null)).toBe("application/pdf");
    expect(binaryContentType("image", "image/webp", null)).toBe("image/webp");
  });

  it("over HTTP: a CSV keeps text/csv, as a nosniff attachment named by its type", async () => {
    const me = await cookieFor("aud-u-filer");
    const page = await createBinary(me, { title: "Aud U csv", kind: "file", area: "data" }, { bytes: uniqueBytes("aud-u-csv", 64), name: "rows.csv", type: "text/csv" });
    expect(page.version.content_type).toBe("text/csv");
    const res = await get(`${RAW}/${page.slug}`, me);
    await res.arrayBuffer();
    expect([res.status, res.headers.get("content-type"), res.headers.get("x-content-type-options"), res.headers.get("content-disposition")])
      .toEqual([200, "text/csv", "nosniff", `attachment; filename="${page.slug}-v1.csv"`]);
  });

  it("a version stored before the allowlist is SERVED by it: the raw route and the signed download both say octet-stream", async () => {
    const ME = "aud-u-legacy";
    const me = await cookieFor(ME);
    const page = await createBinary(me, { title: "Aud U legacy type", kind: "file", area: "data" }, { bytes: uniqueBytes("aud-u-legacy", 64), name: "old.js", type: "text/plain" });
    // What the old denylist let through, as it sits in a row written before this fix.
    await run(env.DB, `UPDATE artifact_versions SET content_type = 'text/x-javascript' WHERE org_id = ? AND page_id = ?`, ORG_A, page.id);
    const raw = await get(`${RAW}/${page.slug}`, me);
    await raw.arrayBuffer();
    expect([raw.status, raw.headers.get("content-type")]).toEqual([200, "application/octet-stream"]);
    const got = await mcpCall(ME, "artifact_get", { slug: page.slug });
    expect(got.isError, got.text).toBe(false);
    const dl = await wf(new URL(got.body.download_url).pathname);
    await dl.arrayBuffer();
    expect([dl.status, dl.headers.get("content-type"), dl.headers.get("x-content-type-options")]).toEqual([200, "application/octet-stream", "nosniff"]);
    expect(dl.headers.get("content-disposition")).toMatch(/^attachment;/);
  });
});

describe("AUD-T4-04: what a refused upload frees, and what it must leave alone", () => {
  it("an honest body in several chunks (and an empty one) still lands: the link, then the bytes exactly", async () => {
    const me = await cookieFor("aud-u-chunker");
    const bytes = uniqueBytes("aud-u-chunks", 300);
    const sha = await sha256Hex(bytes);
    const t = await uploadUrl(me, { title: "Aud U chunks", kind: "file", area: "data", size_bytes: bytes.byteLength, sha256: sha, filename: "chunks.bin" });
    expect(t.status).toBe(201);
    const res = await putStream(t.path!, chunked(bytes.subarray(0, 100), new Uint8Array(0), bytes.subarray(100, 299), bytes.subarray(299)));
    expect(await statusOf(res)).toBe(200);
    expect(new Uint8Array(await (await BUCKET().get(`artifacts/${sha}`))!.arrayBuffer())).toEqual(bytes);
  });

  it("a short body, and the right bytes followed by more in ANY chunking, store nothing, and the link still takes the right bytes", async () => {
    const me = await cookieFor("aud-u-refused");
    const bytes = uniqueBytes("aud-u-refused", 200);
    const sha = await sha256Hex(bytes);
    const t = await uploadUrl(me, { title: "Aud U refused", kind: "file", area: "data", size_bytes: bytes.byteLength, sha256: sha, filename: "refused.bin" });
    expect(t.status).toBe(201);
    const extra = new Uint8Array(1);
    for (const body of [
      chunked(bytes.subarray(0, 199)),                                   // short
      chunked(bytes, extra),                                             // the AUD-T4-04 body
      chunked(bytes.subarray(0, 120), bytes.subarray(120), extra),       // the same, split
      chunked(bytes.subarray(0, 120), new Uint8Array([...bytes.subarray(120), 0])), // long inside the last chunk
    ]) {
      expect(await statusOf(await putStream(t.path!, body))).toBe(400);
      expect(await BUCKET().head(`artifacts/${sha}`)).toBeNull();
    }
    expect(await versionsOf(t.dto.slug)).toBe(0);
    expect(await statusOf(await put(t.path!, bytes))).toBe(200);
  });

  it("a second live link for the same bytes does not keep a refused upload's object", async () => {
    // An unexpired link counts as a holder of its bytes (src/deletion/r2.ts), so a sweep alone would keep them:
    // the refused body must never have been stored in the first place.
    const me = await cookieFor("aud-u-twolinks");
    const bytes = uniqueBytes("aud-u-twolinks", 64);
    const sha = await sha256Hex(bytes);
    const ask = (title: string) => uploadUrl(me, { title, kind: "file", area: "data", size_bytes: bytes.byteLength, sha256: sha, filename: "two.bin" });
    const [one, two] = [await ask("Aud U two links a"), await ask("Aud U two links b")];
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(await statusOf(await putStream(one.path!, declaredThenMore(bytes)))).toBe(400);
    expect(await BUCKET().head(`artifacts/${sha}`)).toBeNull();
    const img = uniqueBytes("aud-u-twolinks-image", 64);
    const a = await docImageLink("aud-u-twolinks", img);
    const b = await docImageLink("aud-u-twolinks", img);
    expect(b.path).not.toBe(a.path);
    expect(await statusOf(await putStream(a.path, declaredThenMore(img)))).toBe(400);
    expect(await BUCKET().head(`doc-images/${a.sha}`)).toBeNull();
  });

  it("a refused artifact upload whose bytes an existing version ALSO holds leaves that version's object alone", async () => {
    const me = await cookieFor("aud-u-shared");
    const bytes = uniqueBytes("aud-u-shared", 64);
    const sha = await sha256Hex(bytes);
    const held = await createBinary(me, { title: "Aud U held", kind: "file", area: "data" }, { bytes, name: "held.bin", type: "application/octet-stream" });
    expect((await BUCKET().head(`artifacts/${sha}`))?.size).toBe(64);
    const t = await uploadUrl(me, { title: "Aud U same bytes", kind: "file", area: "data", size_bytes: bytes.byteLength, sha256: sha, filename: "same.bin" });
    expect(t.status).toBe(201);
    expect(await statusOf(await putStream(t.path!, declaredThenMore(bytes)))).toBe(400);
    expect((await BUCKET().head(`artifacts/${sha}`))?.size).toBe(64);
    const raw = await get(`${RAW}/${held.slug}`, me);
    expect(raw.status).toBe(200);
    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(bytes);
    // …and the refused link is still good for the right bytes.
    expect(await statusOf(await put(t.path!, bytes))).toBe(200);
  });

  it("a refused doc-image upload whose bytes ANOTHER org's image also holds leaves that image's object alone", async () => {
    const THEM = "aud-u-other-org";
    await ensureMember(THEM, "member", ORG_B);
    const bytes = uniqueBytes("aud-u-shared-image", 64);
    const theirs = await mintDocImageUpload(systemCtx(ORG_B), { sha256: await sha256Hex(bytes), size_bytes: bytes.byteLength, content_type: "image/png" }, THEM);
    if (theirs.uploaded) throw new Error("expected a pending upload");
    await consumeDocImageToken(systemCtx(ORG_B), BUCKET(), theirs.token, stream(bytes));
    const { path, sha } = await docImageLink("aud-u-shared-img", bytes);
    expect(await statusOf(await putStream(path, declaredThenMore(bytes)))).toBe(400);
    expect((await BUCKET().head(`doc-images/${sha}`))?.size).toBe(64);
    expect((await readDocImage(systemCtx(ORG_B), BUCKET(), sha))?.size_bytes).toBe(64);
    expect(await first(env.DB, `SELECT 1 AS x FROM doc_images WHERE org_id = ? AND sha256 = ?`, ORG_A, sha)).toBeNull();
    expect(await statusOf(await put(path, bytes))).toBe(200);
  });

  it("bytes that DID reach R2 for a refused upload are freed by the route's sweep while the token is still claimed, and the link retries", async () => {
    const ME = "aud-u-stored";
    await cookieFor(ME);
    const p = platformCtx("system");
    // An artifact's link.
    const file = uniqueBytes("aud-u-stored-file", 64);
    const fileSha = await sha256Hex(file);
    const m = await mintUploadToken(systemCtx(), { title: "Aud U stored", kind: "file", area: "data", size_bytes: file.byteLength, sha256: fileSha }, ME);
    // What the sweep saw when it ran (asserted after: the consumer swallows a failing cleanup).
    const seen: { used_at: string | null; stored: number | null }[] = [];
    const tokenUse = async (table: string, sha: string) =>
      (await first<{ used_at: string | null }>(env.DB, `SELECT used_at FROM ${table} WHERE org_id = ? AND sha256 = ?`, ORG_A, sha))!.used_at;
    const refused = await errOf(consumeUploadToken(systemCtx(), storesThenReportsFailure(BUCKET()), m.token, stream(file), async (sha) => {
      seen.push({ used_at: await tokenUse("artifact_upload_tokens", sha), stored: (await BUCKET().head(`artifacts/${sha}`))?.size ?? null });
      return sweepR2(p, BUCKET(), { ...noCandidates(), artifacts: [sha] });
    }));
    expect(refused.code).toBe("bad_request");
    expect(seen).toEqual([{ used_at: expect.any(String), stored: 64 }]); // the object WAS there, the token still claimed
    expect(await BUCKET().head(`artifacts/${fileSha}`)).toBeNull();
    expect(await tokenUse("artifact_upload_tokens", fileSha)).toBeNull();
    expect((await consumeUploadToken(systemCtx(), BUCKET(), m.token, stream(file))).version_no).toBe(1);
    // A doc image's link.
    const img = uniqueBytes("aud-u-stored-image", 64);
    const imgSha = await sha256Hex(img);
    const d = await mintDocImageUpload(systemCtx(), { sha256: imgSha, size_bytes: img.byteLength, content_type: "image/png" }, ME);
    if (d.uploaded) throw new Error("expected a pending upload");
    const refusedImg = await errOf(consumeDocImageToken(systemCtx(), storesThenReportsFailure(BUCKET()), d.token, stream(img), async (sha) => {
      seen.push({ used_at: await tokenUse("doc_image_upload_tokens", sha), stored: (await BUCKET().head(`doc-images/${sha}`))?.size ?? null });
      return sweepR2(p, BUCKET(), { ...noCandidates(), docImages: [sha] });
    }));
    expect(refusedImg.code).toBe("bad_request");
    expect(seen[1]).toEqual({ used_at: expect.any(String), stored: 64 });
    expect(await BUCKET().head(`doc-images/${imgSha}`)).toBeNull();
    expect(await first(env.DB, `SELECT 1 AS x FROM doc_images WHERE sha256 = ?`, imgSha)).toBeNull();
    expect(await tokenUse("doc_image_upload_tokens", imgSha)).toBeNull();
    expect((await consumeDocImageToken(systemCtx(), BUCKET(), d.token, stream(img)))!.sha256).toBe(imgSha);
  });

  it("…and that sweep KEEPS bytes a row holds: an existing version's object, another org's image", async () => {
    const ME = "aud-u-kept";
    const me = await cookieFor(ME);
    const p = platformCtx("system");
    // An artifact version already holds these bytes.
    const file = uniqueBytes("aud-u-kept-file", 64);
    const fileSha = await sha256Hex(file);
    const held = await createBinary(me, { title: "Aud U kept", kind: "file", area: "data" }, { bytes: file, name: "kept.bin", type: "application/octet-stream" });
    const m = await mintUploadToken(systemCtx(), { title: "Aud U kept again", kind: "file", area: "data", size_bytes: file.byteLength, sha256: fileSha }, ME);
    const sweeps: { deleted: string[]; kept: string[] }[] = [];
    const refused = await errOf(consumeUploadToken(systemCtx(), storesThenReportsFailure(BUCKET()), m.token, stream(file), async (sha) => {
      sweeps.push(await sweepR2(p, BUCKET(), { ...noCandidates(), artifacts: [sha] }));
    }));
    expect(refused.code).toBe("bad_request");
    expect(sweeps).toMatchObject([{ deleted: [], kept: [`artifacts/${fileSha}`] }]);
    const raw = await get(`${RAW}/${held.slug}`, me);
    expect(raw.status).toBe(200);
    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(file);
    // Another org's doc image already holds these bytes.
    const THEM = "aud-u-kept-other-org";
    await ensureMember(THEM, "member", ORG_B);
    const img = uniqueBytes("aud-u-kept-image", 64);
    const imgSha = await sha256Hex(img);
    const theirs = await mintDocImageUpload(systemCtx(ORG_B), { sha256: imgSha, size_bytes: img.byteLength, content_type: "image/png" }, THEM);
    if (theirs.uploaded) throw new Error("expected a pending upload");
    await consumeDocImageToken(systemCtx(ORG_B), BUCKET(), theirs.token, stream(img));
    const d = await mintDocImageUpload(systemCtx(), { sha256: imgSha, size_bytes: img.byteLength, content_type: "image/png" }, ME);
    if (d.uploaded) throw new Error("expected a pending upload");
    const refusedImg = await errOf(consumeDocImageToken(systemCtx(), storesThenReportsFailure(BUCKET()), d.token, stream(img), async (sha) => {
      sweeps.push(await sweepR2(p, BUCKET(), { ...noCandidates(), docImages: [sha] }));
    }));
    expect(refusedImg.code).toBe("bad_request");
    expect(sweeps[1]).toMatchObject({ deleted: [], kept: [`doc-images/${imgSha}`] });
    expect((await readDocImage(systemCtx(ORG_B), BUCKET(), imgSha))?.size_bytes).toBe(64);
  });

  it("a refusal that stored nothing never runs the sweep (the key may be another upload's, on its way to a row)", async () => {
    const ME = "aud-u-nosweep";
    await cookieFor(ME);
    const file = uniqueBytes("aud-u-nosweep-file", 64);
    const m = await mintUploadToken(systemCtx(), { title: "Aud U no sweep", kind: "file", area: "data", size_bytes: file.byteLength, sha256: await sha256Hex(file) }, ME);
    const img = uniqueBytes("aud-u-nosweep-image", 64);
    const d = await mintDocImageUpload(systemCtx(), { sha256: await sha256Hex(img), size_bytes: img.byteLength, content_type: "image/png" }, ME);
    if (d.uploaded) throw new Error("expected a pending upload");
    let swept = 0;
    const sweep = async () => { swept++; };
    const wrong = (b: Uint8Array) => { const w = b.slice(); w[w.byteLength - 1] ^= 1; return w; };
    for (const body of [() => declaredThenMore(file), () => stream(file.subarray(0, 10)), () => stream(wrong(file))]) {
      expect((await errOf(consumeUploadToken(systemCtx(), BUCKET(), m.token, body(), sweep))).code).toBe("bad_request");
    }
    for (const body of [() => declaredThenMore(img), () => stream(img.subarray(0, 10)), () => stream(wrong(img))]) {
      expect((await errOf(consumeDocImageToken(systemCtx(), BUCKET(), d.token, body(), sweep))).code).toBe("bad_request");
    }
    expect(swept).toBe(0);
    // Both links are still good for the right bytes.
    expect((await consumeUploadToken(systemCtx(), BUCKET(), m.token, stream(file), sweep)).version_no).toBe(1);
    expect((await consumeDocImageToken(systemCtx(), BUCKET(), d.token, stream(img), sweep))!.size_bytes).toBe(64);
    expect(swept).toBe(0);
  });
});
