/**
 * Security audit 1203, phase 4 (artifacts, doc images, the upload / download links, and where stored text is
 * rendered in the app's own origin): docs/security/audit-1203/phase-4-artifacts.md.
 *
 * Each finding's test asserts the SECURE behaviour. It was an `it.fails` while the finding was open and became a
 * plain `it` with its fix (branch sec/fix-audit-1203; docs/security/audit-1203/FIXES.md). Setup runs inside
 * `arrange()`, which rethrows: a broken harness fails the test and is never mistaken for a fixed finding.
 *
 * Nothing here leaves the test Worker: every request goes through `worker.fetch` with the test env (local D1,
 * local R2). Payloads are inert markers: the tests read response headers, statuses, stored rows and source text.
 * Nothing is rendered or run. marked + DOMPurify need a DOM this workerd harness does not have
 * (test/markdown-memo.test.ts says the same), so AUD-T4-01 checks the server half by request and the browser half
 * in the source text (`?raw`), never by importing `web/src`.
 */
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { removeMember } from "../src/orgs/repo";
import { first } from "./helpers/db";
import { cookieFor, createBinary, createText, get, mcpCall, put, sha256Hex, uniqueBytes, uploadUrl, wf } from "./helpers/artifacts";
import { FIXTURE_ADMIN } from "./helpers/persons";
import { ORG_A, platformCtx, tenantCtx } from "./helpers/tenant";
import markdownSrc from "../web/src/markdown.ts?raw";
import markdownLibSrc from "../web/src/markdown-lib.ts?raw";
import mainSrc from "../web/src/main.ts?raw";

const RAW = "/api/o/saplinglearn/raw/a";
const API = "/api/o/saplinglearn";

async function arrange<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch (err) {
    console.error("audit-1203 setup failed:", err instanceof Error ? err.stack : String(err));
    throw err; // the findings are plain tests now: a broken setup must fail the test, not pass it
  }
}
const must = (cond: unknown, what: string): void => { if (!cond) throw new Error(`setup: ${what}`); };

/** Remove `handle` from SaplingLearn the way Org settings does (an admin's act). */
async function removeFromOrg(handle: string): Promise<void> {
  await cookieFor(FIXTURE_ADMIN);
  await removeMember(platformCtx(FIXTURE_ADMIN), await tenantCtx(FIXTURE_ADMIN), handle);
  must(!(await first(env.DB, `SELECT 1 AS x FROM memberships WHERE org_id = ? AND user_id = ?`, ORG_A, handle)), `${handle} is removed`);
}

/** The app's click delegation (web/src/main.ts): from the listener to the dispatch of the clicked `[data-act]`. */
function clickDelegation(src: string): string | null {
  const from = src.indexOf(`mount.addEventListener("click", (e) => {`);
  const to = src.indexOf(`dispatch(el.dataset.act ?? "", el.dataset.arg ?? null, null);`, from);
  return from >= 0 && to > from ? src.slice(from, to) : null;
}

/** A request body with no Content-Length: the declared bytes as one chunk, then more. Only the LENGTH is wrong. */
const declaredThenMore = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes); c.enqueue(new Uint8Array(1024)); c.close(); } });

describe("AUD-T4 artifacts: findings, fixed (each asserts the secure behaviour)", () => {
  it("AUD-T4-01: an agent-written body cannot carry the app's own `data-act` buttons to a reader's click", async () => {
    const AGENT = "aud-a-agent";
    const SLUG = "aud-a-self-approve";
    // What Review's Approve button carries (web/src/review.ts:371, triage-map.ts decodeReviewId): `doc:<slug>@<version>`.
    const MARKER = `<div data-act="reviewAccept" data-arg="doc:${SLUG}@1">`;
    const got = await arrange(async () => {
      // 1. The server half, by request: an agent stages a doc whose body wraps its text in the marker, and the read
      //    the Review screen draws from hands a reviewer that body unchanged.
      const proposed = await mcpCall(AGENT, "propose_doc_update", {
        slug: SLUG, section: "reference", title: "Aud A self approve", change_summary: "audit-1203 marker", confidence: "high",
        body: `# Rollout notes\n\n${MARKER}\n\nRead me, then click anywhere in this text.\n\n</div>\n`,
      });
      must(!proposed.isError && proposed.body?.outcome === "written" && proposed.body?.status === "staged", `the proposal is staged (${proposed.text.slice(0, 200)})`);
      const reviewer = await cookieFor("aud-a-reviewer");
      const res = await get(`${API}/proposals`, reviewer);
      must(res.status === 200, `the Review read answers (${res.status})`);
      const list = (await res.json()) as { proposals: { slug: string; version: number; status: string; stagedBody: string }[] };
      const mine = list.proposals.find((p) => p.slug === SLUG);
      must(mine && mine.version === 1, "the staged proposal is in the Review read, as version 1 (the id the marker names)");
      // 2. The browser half, in the source: the three sanitizer calls and the click delegation as they are written.
      const sanitizeCalls = [...markdownSrc.matchAll(/DOMPurify\.sanitize\(([^\n]*)\)/g)].map((m) => m[1]);
      must(sanitizeCalls.length === 3, `markdown.ts has its three sanitize calls (${sanitizeCalls.length})`);
      const delegation = clickDelegation(mainSrc);
      must(delegation, "main.ts has the click delegation this test reads");
      must(/closest<HTMLElement>\("\[data-act\]"\)/.test(delegation!), "the delegation takes the nearest [data-act] of the click");
      return { stagedBody: mine!.stagedBody, sanitizeCalls, delegation: delegation! };
    });
    if (!got) return;
    // Secure: at least ONE layer keeps a body's `data-act` away from the app's dispatcher.
    //  a. the server does not store it;
    //  b. the sanitizer drops `data-*` (DOMPurify keeps them unless told: ALLOW_DATA_ATTR defaults to true,
    //     node_modules/dompurify/dist/purify.es.mjs:598,764,1632), in EVERY call: each one names the config inline,
    //     or passes the module's one config (web/src/markdown-lib.ts `SANITIZE`; the SVG viewer's `SANITIZE_SVG`
    //     spreads it), which turns data attributes off and lets neither `data-act` nor `data-arg` back in. The
    //     config's values, and what the renderer still needs to survive it, are test/markdown-sanitize.test.ts;
    //  c. the click delegation ignores what sits inside a rendered body.
    // (A fix of another shape: rewrite these three checks to it.)
    const drops = (cfg: string): boolean => /ALLOW_DATA_ATTR\s*:\s*false/.test(cfg) || /FORBID_ATTR[^\]]*data-act/.test(cfg);
    const passesTheOneConfig = (cfg: string): boolean => /,\s*lib\.SANITIZE(_SVG)?\s*$/.test(cfg);
    const theOneConfig = /export const SANITIZE: Config = \{[^}]*\bALLOW_DATA_ATTR:\s*false[^}]*\};/.exec(markdownLibSrc)?.[0] ?? "";
    const oneConfigDrops = theOneConfig !== "" && !/data-a(ct|rg)/.test(theOneConfig)
      && /export const SANITIZE_SVG: Config = \{\s*\.\.\.SANITIZE\s*,/.test(markdownLibSrc);
    const defended = {
      server_strips_it: !got.stagedBody.includes("data-act"),
      sanitizer_drops_data_attributes: got.sanitizeCalls.every(drops) || (got.sanitizeCalls.every(passesTheOneConfig) && oneConfigDrops),
      dispatcher_ignores_rendered_bodies: /cnpy-md|cnpy-rvp-md|art-svg|data-user-content/.test(got.delegation),
    };
    expect(Object.values(defended).some(Boolean),
      `nothing keeps a stored body's data-act from the click dispatcher: ${JSON.stringify(defended)}`).toBe(true);
  });

  it("AUD-T4-02: a doc-image upload URL does not outlive its minter's removal from the org", async () => {
    const LEAVER = "aud-a-img-leaver";
    const got = await arrange(async () => {
      const bytes = uniqueBytes("aud-a-doc-image", 96);
      const sha = await sha256Hex(bytes);
      const mint = await mcpCall(LEAVER, "upload_asset", { destination: "doc", sha256: sha, size_bytes: bytes.byteLength, content_type: "image/png" });
      must(!mint.isError && mint.body?.uploaded === false && typeof mint.body?.upload_url === "string", `an upload URL was minted (${mint.text.slice(0, 200)})`);
      await removeFromOrg(LEAVER);
      const res = await put(new URL(mint.body.upload_url).pathname, bytes);
      await res.arrayBuffer().catch(() => undefined);
      const row = await first<{ uploaded_by: string }>(env.DB, `SELECT uploaded_by FROM doc_images WHERE org_id = ? AND sha256 = ?`, ORG_A, sha);
      return { status: res.status, row: row ?? null };
    });
    if (!got) return;
    // Secure: like a handoff's upload (src/tools/handoffs.ts:346 re-reads the membership) and the download URL
    // (src/artifacts/download.ts:152), the write is refused with the unknown-token 404 and no row is made.
    expect(got, "a removed member's doc-image URL still stored an image in the org").toEqual({ status: 404, row: null });
  });

  it("AUD-T4-03: a `file` artifact that claims a script or XML type is stored as application/octet-stream", async () => {
    // Every one of these is a JavaScript MIME type to a browser (WHATWG mimesniff's list), or an XML one (`+xml`).
    // docs/artifact-contract.md:16-17 says a file claiming "JavaScript, XML …" is stored as octet-stream.
    const CLAIMED = ["text/x-javascript", "text/jscript", "text/livescript", "application/x-ecmascript", "text/javascript1.5", "application/xslt+xml", "application/rss+xml"];
    const got = await arrange(async () => {
      const me = await cookieFor("aud-a-filer");
      const served: Record<string, string | null> = {};
      for (const [i, type] of CLAIMED.entries()) {
        const page = await createBinary(me, { title: `Aud A typed file ${i}`, kind: "file", area: "data", content_type: type },
          { bytes: uniqueBytes(`aud-a-typed-${i}`, 64), name: `aud-a-${i}.bin`, type });
        const res = await get(`${RAW}/${page.slug}`, me);
        must(res.status === 200, `${type}: the raw route serves the file (${res.status})`);
        await res.arrayBuffer();
        must(res.headers.get("x-content-type-options") === "nosniff" && /^attachment;/.test(res.headers.get("content-disposition") ?? ""), `${type}: the file is a nosniff attachment`);
        served[type] = res.headers.get("content-type");
      }
      return served;
    });
    if (!got) return;
    const kept = Object.entries(got).filter(([, ct]) => ct !== "application/octet-stream").map(([claimed, ct]) => `${claimed} → ${ct}`);
    expect(kept, "a file is served from Trov's origin under the script / XML type its uploader chose").toEqual([]);
  });

  it("AUD-T4-04: an upload the route refuses (400, the body ran past its declared size) leaves nothing in R2", async () => {
    const got = await arrange(async () => {
      const me = await cookieFor("aud-a-orphaner");
      const out: Record<string, { status: number; stored_bytes: number | null; rows: number }> = {};
      // An artifact's link.
      const file = uniqueBytes("aud-a-orphan-artifact", 64);
      const fileSha = await sha256Hex(file);
      const t = await uploadUrl(me, { title: "Aud A orphan", kind: "file", area: "data", size_bytes: file.byteLength, sha256: fileSha, filename: "orphan.bin" });
      must(t.status === 201 && t.path, `an artifact upload URL was minted (${t.status})`);
      must((await env.ARTIFACTS_BUCKET.head(`artifacts/${fileSha}`)) === null, "nothing is at the artifact's key before the PUT");
      const a = await wf(t.path!, { method: "PUT", body: declaredThenMore(file), duplex: "half" } as RequestInit);
      await a.arrayBuffer();
      out.artifact = {
        status: a.status,
        stored_bytes: (await env.ARTIFACTS_BUCKET.head(`artifacts/${fileSha}`))?.size ?? null,
        rows: (await first<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM artifact_versions WHERE org_id = ? AND sha256 = ?`, ORG_A, fileSha))!.n,
      };
      // A doc image's link: the same stream code (src/tools/doc-images.ts:91-100).
      const img = uniqueBytes("aud-a-orphan-image", 64);
      const imgSha = await sha256Hex(img);
      const mint = await mcpCall("aud-a-orphaner", "upload_asset", { destination: "doc", sha256: imgSha, size_bytes: img.byteLength, content_type: "image/png" });
      must(!mint.isError && typeof mint.body?.upload_url === "string", `a doc-image upload URL was minted (${mint.text.slice(0, 200)})`);
      const d = await wf(new URL(mint.body.upload_url).pathname, { method: "PUT", body: declaredThenMore(img), duplex: "half" } as RequestInit);
      await d.arrayBuffer();
      out.doc_image = {
        status: d.status,
        stored_bytes: (await env.ARTIFACTS_BUCKET.head(`doc-images/${imgSha}`))?.size ?? null,
        rows: (await first<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM doc_images WHERE org_id = ? AND sha256 = ?`, ORG_A, imgSha))!.n,
      };
      must(out.artifact.status === 400 && out.doc_image.status === 400, `both PUTs are refused (${out.artifact.status}, ${out.doc_image.status})`);
      must(out.artifact.rows === 0 && out.doc_image.rows === 0, "neither refusal wrote a row");
      return out;
    });
    if (!got) return;
    // Secure: a refused upload stores nothing — no row points at these bytes, the plan's `artifact_bytes` does not
    // count them, and nothing sweeps them (src/artifacts/upload.ts frees bytes only when a VERSION fails to land).
    expect({ artifact: got.artifact.stored_bytes, doc_image: got.doc_image.stored_bytes },
      "a refused upload left its bytes in R2 with no row pointing at them").toEqual({ artifact: null, doc_image: null });
  });
});

describe("AUD-T4 artifacts: verified fine (pins no other test holds)", () => {
  it("two PUTs racing on ONE upload link: exactly one lands, the other is 410, one version is written", async () => {
    const me = await cookieFor("aud-a-racer");
    const bytes = uniqueBytes("aud-a-race", 4096);
    const t = await uploadUrl(me, { title: "Aud A race", kind: "file", area: "data", size_bytes: bytes.byteLength, sha256: await sha256Hex(bytes), filename: "race.bin" });
    expect(t.status).toBe(201);
    const answers = await Promise.all([put(t.path!, bytes), put(t.path!, bytes), put(t.path!, bytes)]);
    for (const r of answers) await r.arrayBuffer();
    expect(answers.map((r) => r.status).sort()).toEqual([200, 410, 410]);
    expect(await first(env.DB, `SELECT COUNT(*) AS n FROM artifact_versions v JOIN artifact_pages p ON p.id = v.page_id AND p.org_id = v.org_id WHERE p.org_id = ? AND p.slug = ?`, ORG_A, t.dto.slug)).toEqual({ n: 1 });
  });

  it("a body LONGER than declared, streamed with no Content-Length, is refused in the stream (400) and the same link still lands the right bytes", async () => {
    const me = await cookieFor("aud-a-streamer");
    const bytes = uniqueBytes("aud-a-stream", 64);
    const t = await uploadUrl(me, { title: "Aud A stream", kind: "file", area: "data", size_bytes: bytes.byteLength, sha256: await sha256Hex(bytes), filename: "stream.bin" });
    expect(t.status).toBe(201);
    const res = await wf(t.path!, { method: "PUT", body: declaredThenMore(bytes), duplex: "half" } as RequestInit);
    await res.arrayBuffer();
    expect(res.status).toBe(400);
    expect(await first(env.DB, `SELECT current_version FROM artifact_pages WHERE org_id = ? AND slug = ?`, ORG_A, t.dto.slug)).toEqual({ current_version: 0 });
    const again = await put(t.path!, bytes);
    await again.arrayBuffer();
    expect(again.status).toBe(200);
  });

  it("a download URL minted before its holder is removed from the org is the locked-down 404 after", async () => {
    const LEAVER = "aud-a-dl-leaver";
    const me = await cookieFor(LEAVER);
    const page = await createText(me, { title: "Aud A download after removal", kind: "html", area: "ui", content: "<p>audit-1203</p>" });
    const got = await mcpCall(LEAVER, "artifact_get", { slug: page.slug });
    expect(got.isError).toBe(false);
    const path = new URL(got.body.download_url).pathname;
    const before = await wf(path);
    await before.arrayBuffer();
    expect(before.status).toBe(200);
    await removeFromOrg(LEAVER);
    const after = await wf(path);
    expect(after.status).toBe(404);
    expect(((await after.json()) as { error: string }).error).toBe("not_found");
    expect(after.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'; sandbox");
    expect(after.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("the raw route answers HEAD and a Range request with the same lock-down as GET (no 206, no bare response)", async () => {
    const me = await cookieFor("aud-a-header");
    const html = await createText(me, { title: "Aud A head html", kind: "html", area: "ui", content: "<p>audit-1203 head</p>" });
    const pdf = await createBinary(me, { title: "Aud A head pdf", kind: "pdf", area: "api" }, { bytes: uniqueBytes("aud-a-head-pdf", 256), name: "a.pdf", type: "application/pdf" });
    for (const [slug, sandboxed] of [[html.slug, true], [pdf.slug, false]] as const) {
      const viaGet = await get(`${RAW}/${slug}@v1`, me);
      await viaGet.arrayBuffer();
      for (const [label, init] of [["HEAD", { method: "HEAD", headers: { cookie: me } }], ["Range", { headers: { cookie: me, range: "bytes=0-3" } }]] as const) {
        const res = await wf(`${RAW}/${slug}@v1`, init);
        await res.arrayBuffer();
        expect(res.status, `${slug} ${label}`).toBe(200);
        expect(res.headers.get("content-range"), `${slug} ${label}`).toBeNull();
        for (const h of ["content-security-policy", "x-content-type-options", "x-frame-options", "content-type", "content-disposition", "cache-control"]) {
          expect(res.headers.get(h), `${slug} ${label} ${h}`).toBe(viaGet.headers.get(h));
        }
        expect(/(^|;\s*)sandbox allow-scripts$/.test(res.headers.get("content-security-policy") ?? ""), `${slug} ${label} sandbox`).toBe(sandboxed);
      }
    }
  });

  it("a doc image is served as the image type its row holds whatever its bytes are, sandboxed, and its 404 is locked down too", async () => {
    const UPLOADER = "aud-a-img-author";
    // Bytes that are a script-bearing SVG, declared as a PNG: the MCP path stores what it is given (it does not sniff).
    const bytes = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><script>/* audit-1203 inert marker ${crypto.randomUUID()} */</script></svg>`);
    const sha = await sha256Hex(bytes);
    const refused = await mcpCall(UPLOADER, "upload_asset", { destination: "doc", sha256: sha, size_bytes: bytes.byteLength, content_type: "image/svg+xml" });
    expect(refused.isError).toBe(true);
    const mint = await mcpCall(UPLOADER, "upload_asset", { destination: "doc", sha256: sha, size_bytes: bytes.byteLength, content_type: "image/png" });
    expect(mint.isError).toBe(false);
    const landed = await put(new URL(mint.body.upload_url).pathname, bytes);
    await landed.arrayBuffer();
    expect(landed.status).toBe(200);
    const reader = await cookieFor("aud-a-img-reader");
    const ok = await get(`${API}/img/${sha}`, reader);
    await ok.arrayBuffer();
    const missing = await get(`${API}/img/${"f".repeat(64)}`, reader);
    await missing.arrayBuffer();
    expect([ok.status, ok.headers.get("content-type"), ok.headers.get("content-disposition")]).toEqual([200, "image/png", null]);
    expect(missing.status).toBe(404);
    for (const res of [ok, missing]) {
      expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("an inlined SVG goes through the sanitizer's svg profile, and the only message taken from a framed artifact is a height from its own frame (source pins)", () => {
    // The config an SVG artifact is sanitized under before it is set into the app's own page (web/src/markdown.ts).
    expect(markdownSrc).toContain(`lib.DOMPurify.sanitize(src ?? "", lib.SANITIZE_SVG)`);
    expect(markdownLibSrc).toContain(`export const SANITIZE_SVG: Config = { ...SANITIZE, USE_PROFILES: { svg: true, svgFilters: true } };`);
    // The one message the app takes from a framed artifact is a height, matched to the frame that sent it.
    const at = mainSrc.indexOf(`window.addEventListener("message", (e) => {`);
    expect(at).toBeGreaterThan(0);
    const listener = mainSrc.slice(at, mainSrc.indexOf("\n});", at));
    expect(listener).toContain(`data.type !== "trov:height"`);
    expect(listener).toContain("e.source !== frame.contentWindow");
    expect(listener).not.toMatch(/innerHTML|eval\(|location/);
  });
});
