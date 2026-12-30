// The binary upload PUT (issue #52 · Track B; spec:
// docs/superpowers/specs/2026-09-24-artifacts-implementation.md):
// `PUT /api/artifacts/upload/:token` — also the PUT for a doc image (MCP upload_asset,
// destination "doc"; src/tools/doc-images.ts), whose tokens are tried first, and for a handoff's
// uploaded prompt (MCP send_handoff's upload form; src/tools/handoffs.ts), tried next — the PUT is what
// creates that handoff, answering `{ id, url }`. NO session — the single-use token minted by
// `POST /api/artifacts/upload-url` (or the MCP tools) IS the auth, so src/index.ts
// dispatches this BEFORE the Hono app and its `sessionGate`, like `/u/`.
//
// The body is handed to `consumeUploadToken` as a STREAM (`putExact` → R2 with
// R2's own sha256 check); nothing buffers it here. 200 with the version result;
// 404 unknown token (the one `{"error":"not_found"}`), and the same for a token whose
// minter is no longer a member of its org; 410 used / expired; 413 a
// declared Content-Length over the binary cap (refused before the token is touched);
// 400 a body that does not match the declared size / sha256 (nothing of it stays in R2,
// and the token stays usable within its TTL). Any other method on a token path is 405.

import { ARTIFACT_BINARY_CAP, isTextKind } from "@shared/artifacts";
import { consumeUploadToken } from "../tools/artifacts";
import { artifactWarnings } from "../tools/artifacts-agent";
import { consumeDocImageToken } from "../tools/doc-images";
import { consumeHandoffUploadToken, HandoffError, HANDOFF_ERROR_STATUS } from "../tools/handoffs";
import type { Env } from "../env";
import { sha256Hex } from "../auth/crypto";
import { platform, systemTenant } from "../data/context";
import { type PlatformContext, first } from "../data/platform-sql";
import { orgActive } from "../data/archive";
import { artifactErrorResponse, jsonResponse, NOT_FOUND_BODY } from "./http";
import { noCandidates, sweepR2 } from "../deletion/r2";

export const UPLOAD_PREFIX = "/api/artifacts/upload/";
/** A minted token: 32 random bytes, base64url, no padding. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Whether src/index.ts should hand this request to `handleArtifactUpload`: every PUT
 * under the prefix, and any other method on a TOKEN-SHAPED path (so it can 405). A
 * non-PUT on anything else — `GET /api/artifacts/upload/v2`, a page whose slug is
 * `upload` — falls through to the app.
 */
export function isUploadRequest(method: string, pathname: string): boolean {
  if (!pathname.startsWith(UPLOAD_PREFIX)) return false;
  const rest = pathname.slice(UPLOAD_PREFIX.length);
  if (!rest || rest.includes("/")) return false;
  return method === "PUT" || TOKEN_RE.test(rest);
}

/**
 * The org an upload token was minted in — a PLATFORM read, by hash, because the request carries nothing
 * else (the token/grant-by-hash exception of §4.4): a doc-image token or an artifact one. Null for an
 * unknown token, and for a token of a SUSPENDED org, which answers like an org that is not there.
 */
async function uploadTokenOrg(p: PlatformContext, token: string): Promise<string | null> {
  const hash = await sha256Hex(token);
  const row = await first<{ org_id: string }>(p,
    `SELECT t.org_id FROM (
       SELECT org_id FROM doc_image_upload_tokens WHERE token_hash = ?
       UNION ALL
       SELECT org_id FROM handoff_upload_tokens WHERE token_hash = ?
       UNION ALL
       SELECT org_id FROM artifact_upload_tokens WHERE token_hash = ?
     ) t JOIN orgs o ON o.id = t.org_id AND ${orgActive("o")} LIMIT 1`, hash, hash, hash);
  return row?.org_id ?? null;
}

export async function handleArtifactUpload(request: Request, env: Env): Promise<Response> {
  if (request.method !== "PUT") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { allow: "PUT" });
  }
  const token = new URL(request.url).pathname.slice(UPLOAD_PREFIX.length);
  const len = request.headers.get("content-length");
  if (len !== null && Number(len) > ARTIFACT_BINARY_CAP) {
    return jsonResponse({ error: "too_large", message: `file exceeds ${ARTIFACT_BINARY_CAP} bytes` }, 413);
  }
  // No session: the single-use token is the auth, and its row names its org. Everything after this
  // lookup runs as that org's system tenant, so a token can only ever write where it was minted.
  const p = platform(env, "system");
  const orgId = await uploadTokenOrg(p, token);
  if (!orgId) return new Response(NOT_FOUND_BODY, { status: 404, headers: { "content-type": "application/json; charset=UTF-8" } });
  const ctx = systemTenant(p, orgId, "system");
  try {
    // ONE upload route for every upload: a doc-image token (MCP upload_asset with
    // destination "doc") is looked up first, then a handoff's prompt (MCP send_handoff's
    // upload form); any other token is an artifact's.
    // Both byte uploads hand their consumer the R2 cleanup: bytes that reached R2 with nothing to point at them (an
    // artifact version that did not land; a refused body whose put completed all the same) are freed when nothing
    // else holds them — checked while the token is still claimed — before the token is released for a retry.
    const image = await consumeDocImageToken(ctx, env.ARTIFACTS_BUCKET, token, request.body,
      (sha) => sweepR2(p, env.ARTIFACTS_BUCKET, { ...noCandidates(), docImages: [sha] }));
    if (image) return jsonResponse(image, 200);
    const sent = await consumeHandoffUploadToken(ctx, token, request.body, len);
    if (sent) return jsonResponse({ id: sent.handoff.id, url: sent.url, ...(sent.replayed ? { replayed: true } : {}) }, 200);
    const result = await consumeUploadToken(ctx, env.ARTIFACTS_BUCKET, token, request.body,
      (sha) => sweepR2(p, env.ARTIFACTS_BUCKET, { ...noCandidates(), artifacts: [sha] }));
    // A text page answers without the text just sent (up to 750 KB back into an agent's terminal), and with the
    // warnings its mint could not give.
    if (isTextKind(result.page.kind)) {
      return jsonResponse({ ...result, page: { ...result.page, content: null }, warnings: artifactWarnings(result.page.content) }, 200);
    }
    return jsonResponse(result, 200);
  } catch (e) {
    if (e instanceof HandoffError) {
      if (e.code === "not_found") return new Response(NOT_FOUND_BODY, { status: 404, headers: { "content-type": "application/json; charset=UTF-8" } });
      return jsonResponse({ error: e.code, message: e.message }, HANDOFF_ERROR_STATUS[e.code]);
    }
    const res = artifactErrorResponse(e);
    if (res) return res;
    console.error("artifact upload failed", e instanceof Error ? e.message : String(e));
    return jsonResponse({ error: "upload_failed" }, 502);
  }
}
