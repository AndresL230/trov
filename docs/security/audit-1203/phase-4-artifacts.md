# Phase 4: artifacts, doc images, the upload and download links, and stored text rendered in the app

Security audit 1203, code only. Branch `sec/code-audit-1203`. Nothing under `src/`, `shared/`, `workers/`, `web/`,
`migrations/` or `scripts/` was changed. Tests: `test/audit-1203.artifacts.test.ts` (4 `it.fails`, 6 passing pins).

Result: **4 findings (1 medium, 3 low)**. No way was found to run script in Trov's origin from a stored file, to read
an artifact across orgs, or to reuse an upload link for another org or page. The medium finding is not in a served
file: it is in how the app renders stored Markdown and SVG inside its own page.

What was read: `src/index.ts`, `src/artifacts/*`, `src/tools/artifacts.ts`, `artifacts-agent.ts`, `doc-images.ts`,
`handoffs.ts` (the upload form), `people.ts`, `src/orgs/logo.ts`, `src/imports/runs.ts` (images), `src/ai/ask/attachments.ts`,
`src/tools/projects.ts` (uploads), `src/deletion/r2.ts` and `tables.ts`, `src/routes.ts` (the mounts), and in the SPA
`markdown.ts`, `markdown-lib.ts`, `md-blocks.ts`, `artifacts.ts`, `artifacts-state.ts`, `pdf-thumb-lib.ts` and the event
delegation in `main.ts`. The existing tests (`test/artifacts*.test.ts`, `test/doc-images.test.ts`,
`test/handoffs.upload.test.ts`) were read first; nothing they pin is repeated here.

## 1. Every response that can carry user-controlled bytes

"Script on top-level navigation" means: could a browser that opens this URL in its own tab run the stored bytes as
script with Trov's origin. All R2 objects live in one bucket (`ARTIFACTS_BUCKET`), at `artifacts/<sha>`,
`doc-images/<sha>`, `avatars/<sha>` and `org-logos/<sha>`.

| # | Response | Route and code | Auth | Content-Type: how it is chosen | CSP | nosniff | Content-Disposition | Script in Trov's origin on a top-level navigation? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Raw, text kinds (html, svg, markdown, mermaid) | `GET /api/o/<org>/raw/a/<slug>[@v<n>]`, `src/artifacts/raw.ts:96-125` | cookie + membership (`tenantGate`), then `loadPage` | Fixed per kind (`ARTIFACT_TEXT_CONTENT_TYPE`): `text/html`, `image/svg+xml`, `text/markdown`, `text/plain`. The uploader picks the KIND, not the type | active CSP ending `sandbox allow-scripts` (`raw.ts:42-49`) | yes | `inline` (or `attachment` with `?download=1`) | No. The CSP's own `sandbox` gives the document an opaque origin (pinned by `artifacts.security-raw.test.ts:96`). Its script does run, sandboxed |
| 2 | Raw, `image` | same | same | One of four image types, declared or from the file extension (`artifacts.ts:160-167`). Bytes are NOT checked to be an image | `default-src 'none'; frame-ancestors 'self'` (no `sandbox`) | yes | `inline` | No. An image type with nosniff is never a document |
| 3 | Raw, `pdf` | same | same | Always `application/pdf` (`artifacts.ts:159`), whatever was declared | passive, no `sandbox` (Chrome draws no PDF in a sandbox, `web/src/artifacts.ts:481`) | yes | `inline` | No from the headers. A PDF's own script runs in the browser's PDF viewer, not the page: range item R2 |
| 4 | Raw, `file` | same | same | **Uploader-chosen**: any well-formed MIME not on a 13-entry denylist, else `application/octet-stream` (`artifacts.ts:143-169`). See AUD-T4-03 | passive, no `sandbox` | yes | always `attachment` (`raw.ts:102`) | No: an attachment is downloaded, never rendered |
| 5 | Raw, every error (401, 404, 402) | `rawHeaders` runs before the session gate (`src/routes.ts:119`, `raw.ts:132-137`) | n/a | `application/json` | passive | yes | none | No (JSON) |
| 6 | Agent download, every kind | `GET /api/artifacts/download/<token>`, `src/artifacts/download.ts:131-177` | signed 5-minute URL; org membership and page visibility re-read (`download.ts:152-156`) | Same stored type as rows 1 to 4 | `default-src 'none'; frame-ancestors 'none'; sandbox` | yes | always `attachment`, name sanitized (`download.ts:116-120`) | No: attachment, and `sandbox` with no `allow-scripts` |
| 7 | Download errors (404, 410, 405) | `download.ts:128-146` | n/a | `application/json` | same as row 6 | yes | none | No |
| 8 | Upload PUT answers | `PUT /api/artifacts/upload/<token>`, `src/artifacts/upload.ts:64-102` | single-use token | `application/json` (DTO of the page: title, slug, summary) | none | no | none | No (JSON; a PUT is not a navigation) |
| 9 | Doc image | `GET /api/o/<org>/img/<sha>`, `src/routes.ts:149-163` | cookie + membership; the org must hold a `doc_images` row | The row's type: one of four image types, chosen by the uploader (`doc-images.ts:47-50`). Bytes not checked on the MCP path; sniffed on the import path (`imports/runs.ts:368`) | `default-src 'none'; sandbox` (404 too) | yes | none | No |
| 10 | Avatar | `GET /avatar/<sha>`, `src/routes.ts:168-180` | cookie only: any signed-in person who knows the sha, any org | The R2 object's type, set from the magic bytes at upload (`people.ts:90-122`); anything else is 404 (`people.ts:136`) | `default-src 'none'; sandbox` | yes | none | No |
| 11 | Org logo | `GET /org-logo/<sha>`, `src/routes.ts:188` | cookie only, as row 10 (by design, comment at `routes.ts:182-187`) | as row 10 (`orgs/logo.ts:54-64`, import: `:189`) | same | yes | none | No |
| 12 | Ask attachments, project uploads | No route of their own: each file becomes an artifact through `createPage` (`ai/ask/attachments.ts:57-78`, `tools/projects.ts:194-212`) and is read through rows 1 to 4 | as rows 1 to 4; private to the author | `.html` / `.svg` names become those text kinds; `file` is forced to `text/plain`; `pdf` is `application/pdf`; `image` is validated | as rows 1 to 4 | yes | as rows 1 to 4 | No |
| 13 | Ask conversation export | `GET /api/o/<org>/ask/threads/<id>/export`, `src/ai/ask/routes.ts:1147-1159` | cookie + the thread's reader | Fixed `text/markdown` | none | no | `attachment`, name from `askExportName` (letters, digits, `-`, `_` only) | No: attachment. The missing nosniff changes nothing for an attachment |
| 14 | Digest preview | `GET /api/o/<org>/notifications/preview`, `src/notifications/routes.ts:256-285` | cookie + org admin (`:110-111`) | `text/html` (the digest mail's HTML, built from tickets, feed lines and names) | **none** | no | none | Only if a renderer misses an escape. Every interpolation seen goes through `escapeHtml`; not audited line by line (Maybe M3) |
| 15 | JSON that carries stored text (artifact content, doc bodies, `/proposals`, MCP) | the API | cookie or bearer | `application/json` | none | no | none | No. This text is rendered by the SPA: section 6 and AUD-T4-01 |

There are no support or issue screenshots (the support form takes text only), no other export, and no other
`bucket.get` reader: `grep` for `ARTIFACTS_BUCKET`, `bucket.get(` and `new Response(` gives exactly the rows above.

## 2. Is the sandbox and CSP on every response that serves user bytes?

Yes, with one deliberate exception (binary kinds on the raw route have a CSP without `sandbox`).

- **Error paths.** The raw route's headers are a middleware mounted before the session gate (`src/routes.ts:119`), so the
  gate's 401 and the tenant gate's 404 carry them; pinned by `artifacts.security-raw.test.ts:112`. The download route sets
  them on 404, 410 and 405 (`download.ts:128-146`). `withErrorHint` rebuilds a JSON error and keeps every header
  (`src/error-hints.ts:29-34`). `noindex` copies the response (`src/site.ts:123`).
- **HEAD and Range.** The raw route has no HEAD or Range code: Hono answers HEAD from the GET handler and a `Range`
  header is ignored (200, the whole file). Both carry the same headers as GET. New pin: "the raw route answers HEAD and
  a Range request with the same lock-down as GET". The download route handles HEAD itself (`download.ts:132,169-175`).
- **The download route** is always an attachment with `sandbox` and nosniff: fine.
- **Doc images, avatars, org logos**: `default-src 'none'; sandbox` and nosniff on 200 and 404. New pin for a doc image
  whose bytes are a script-bearing SVG declared as PNG: served as `image/png`, sandboxed.
- **By content type from R2**: only avatars and logos take the type from the R2 object, and `readImage` refuses any type
  outside the four image types (`people.ts:136`). Artifacts and doc images take it from the D1 row.
- **Can a user pick the content type?** For `file`, yes, within a denylist: AUD-T4-03. For `image`, among four image
  types. For everything else, no.
- **Can a top-level navigation to the raw URL run script in Trov's origin?** No. html and svg carry `sandbox allow-scripts`
  in the CSP itself, so their script runs at an opaque origin: no cookie, no same-origin read. image and pdf cannot be
  documents under nosniff. `file` is an attachment. What a real browser does with these headers is range item R1.

The one thing the headers do not stop is a sandboxed page navigating ITSELF to another site (`location = …`): CSP has
no directive for it. So "a sandbox with no network" (`web/src/artifacts.ts:761`) holds for fetches, images and forms,
not for a navigation. It carries only what the artifact already knows. Range item R3.

## 3. The upload link

`POST …/artifacts/upload-url` or MCP `upload_asset` / `artifact_update` mints; `PUT /api/artifacts/upload/<token>` consumes.

- **Single use under a race: fine.** The claim is one conditional UPDATE (`used_at IS NULL AND expires_at > ?`,
  `artifacts.ts:1015`, `doc-images.ts:83`, `handoffs.ts:342`); D1 runs it atomically. New pin: three concurrent PUTs on
  one link give `[200, 410, 410]` and one version.
- **Expiry: fine.** Five minutes, checked in the same UPDATE; pinned by `artifacts.security-raw.test.ts:313`.
- **The hash is checked on the full body: fine.** The body is piped to R2 with R2's own `sha256` option
  (`artifacts.ts:1038-1043`), which hashes everything R2 received. A handoff prompt is read whole (capped) and hashed in
  the Worker before the claim (`handoffs.ts:332-336`).
- **The size cap is enforced while streaming: yes, with a leftover.** A declared `Content-Length` over 10 MB is refused
  before the token is read (`upload.ts:69-72`). The token's `size_bytes` was capped at mint (`artifacts.ts:965`), and the
  body goes through `FixedLengthStream(size_bytes)`, which errors on the first byte past it, so the Worker never buffers
  or forwards more than was declared. The leftover: when the first `size_bytes` bytes are right and MORE follow in a
  later chunk, the route answers 400 but the bytes are already stored in R2: **AUD-T4-04**.
- **Reuse for a different org or artifact: not possible.** The PUT carries nothing but the token. Its org is the token
  row's (`upload.ts:51-62`), every statement after that binds that org (`systemTenant`), and the page is the row's
  `page_id` (`artifacts.ts:1022-1024`). A token of a suspended or deleted org is the unknown-token 404
  (`upload.ts:60`; `artifact_upload_tokens`, `doc_image_upload_tokens` and `handoff_upload_tokens` are in `ORG_TABLES`,
  `src/deletion/tables.ts:37-43`). Knowing a sha never attaches bytes: the consume always PUTs (`artifacts.ts:1041`).
- **After the minter leaves the org**: an artifact link still writes (AUD-T3-04, phase 3). A doc-image link does too:
  **AUD-T4-02** (phase 3's maybe, confirmed). A handoff link does not (`handoffs.ts:346`, pinned by
  `handoffs.upload.test.ts:177`).

## 4. Handoff prompts and prompts.ts

`src/tools/prompts.ts` has no upload path: a prompt's body is sent inline (`save_prompt`). Only a handoff's prompt
uses the upload route (`mintHandoffUpload` / `consumeHandoffUploadToken`, `handoffs.ts:258-362`). Same checks:

- single use: one conditional UPDATE (`:342`); a racing second PUT is `gone`.
- expiry: `:328` and again in the UPDATE.
- hash on the full body, size while reading: `readCapped` stops at `HANDOFF_BODY_MAX` (`:286-304`), then length and
  SHA-256 are compared (`:334`), then UTF-8 is required (`:338`). The bytes never go to R2, so AUD-T4-04 does not apply.
- org: the token row's; another org's token is pinned by `handoffs.upload.test.ts:150`.
- the sender's membership is re-read at the PUT (`:346`). This is the check the other two links lack.

Nothing found here.

## 5. Access: who can read an artifact by id or URL

- **By slug** (API, raw, MCP): `loadPage` binds the org and `VISIBLE_SQL` (`artifacts.ts:309-319`): the org's page, or the
  viewer's own private one, not deleted, not pending. One byte-identical 404 otherwise (pinned by
  `artifacts.security-access.test.ts`).
- **By id**: only the download token carries a page id; `readRawByPageId` resolves it inside the token's org and then
  calls `readRaw` with the token's person as viewer (`artifacts.ts:502-507`).
- **Across orgs**: the raw route's org is the path's, behind `tenantGate`; pinned by `artifacts.security-raw.test.ts:133-201`.
  R2 objects are shared between orgs by sha, but a read always starts from the caller's own row (`artifacts.ts:485-491`,
  `doc-images.ts:135`). Avatars and org logos are readable by any signed-in person who has the sha (rows 10 and 11):
  by design, and the sha is only shown to people who are shown the picture.
- **After soft delete**: `VISIBLE_SQL` carries `deleted_at IS NULL`, so every read, the upload consume and the download
  re-check answer the one 404 (pinned by `artifacts.delete.test.ts` and `security-access`). What stays is the browser's
  own copy of a numbered raw version (`immutable`, one year): documented and accepted in `artifacts.md`.
- **After the person is removed from the org**: the cookie routes 404 at `tenantGate`; the download URL re-reads the
  membership (`download.ts:152`, `data/context.ts:104-110`). New pin: a URL minted before a removal is the locked-down
  404 after it. The upload links are the exception (AUD-T3-04, AUD-T4-02).
- **After the org is deleted**: its pages, versions, links, tokens and doc images are deleted by `org_id`
  (`deletion/tables.ts:37-38`); a download URL finds no membership (404); an upload token finds no row (404). R2 bytes go
  unless another org's row or an unexpired token points at the same sha (`deletion/r2.ts:35-51`). Read, not tested: an
  org deletion needs a harness outside this phase.

## 6. Markdown, SVG, mermaid and PDF rendered in the app's own origin

| What | Where it is drawn | Config | Verdict |
| --- | --- | --- | --- |
| Markdown bodies: doc pages, Review proposals, feed bodies and summaries, ticket and sprint descriptions, handoffs, prompts, markdown artifacts, Ask answers and excerpts | `renderMarkdown` / `renderMarkdownInline`, `web/src/markdown.ts:44-72`, called from `review.ts:630`, `maintenance.ts:241`, `review-rendered.ts:70,231,235`, `doc-page.ts:286-288`, `render.ts:1450,1573,1617,2024,2051,2918`, `tickets.ts:857`, `sprints.ts:483`, `handoffs.ts:256`, `prompt-box.ts:59,82`, `artifacts.ts:468`, `home.ts:179`, `ask-inspector.ts:323` | `marked` 18.0.5 (`gfm`, raw HTML passed through), then `DOMPurify.sanitize(html)` 3.4.11 with **no config** | Script, event handlers and `javascript:` links are removed. But the default keeps `data-*`, `style`, `class`, `id`, `<style>`, `<form>`, `<input>` and external `<img>`: **AUD-T4-01** |
| SVG artifact, inline in the viewer | `sanitizeSvg`, `markdown.ts:80-84`, used at `artifacts.ts:466` | DOMPurify `USE_PROFILES: { svg, svgFilters }` | No script. `data-*` is kept here too (same finding) |
| HTML artifact | `<iframe src=raw sandbox="allow-scripts">`, `artifacts-state.ts:186-196`, cards at `artifacts.ts:303-315` | never `srcdoc`, never `allow-same-origin`; raw CSP on top | Fine by the code. The only message taken from the frame is a height, matched to the sending frame (`main.ts:3053-3065`; new source pin) |
| Mermaid artifact | `mermaid.render`, `artifacts-state.ts:246-254`, result set with `innerHTML` | `mermaid` 11.17.2 exact pin, `securityLevel: "strict"`, own chunk on Trov's origin | Fine by the config. The safety is mermaid's own sanitizer: keep the pin current (range item R6) |
| PDF card thumbnail | `pdfFirstPage`, `web/src/pdf-thumb-lib.ts:11-27` | `pdfjs-dist` 6.4.299 exact pin, `enableXfa: false`, page 1 painted to a canvas, no annotation or scripting layer | Fine by the config. pdf.js parses untrusted bytes in Trov's origin: keep the pin current |
| PDF in the viewer | unsandboxed `<iframe>` of the raw URL, `artifacts.ts:481-488` | raw row 3 | Fine by the headers; range item R2 |

The app shell and the prerendered pages carry no `Content-Security-Policy` at all (`shared/site-pages.ts:193-222` writes
`_headers`: cache, noindex and types only; `src/site.ts` adds none). So nothing backs up the sanitizer: see M1.

## Findings

### AUD-T4-01 (high): a stored Markdown or SVG body can carry the app's own `data-act` buttons, so a reader's click runs an app action the writer chose

- **Where**: `web/src/markdown.ts:51,69,83` (the three `DOMPurify.sanitize` calls, none of which turns off data
  attributes); `web/src/main.ts:5414-5425` (the click delegation: `target.closest("[data-act]")`, then
  `dispatch(el.dataset.act, el.dataset.arg)`); also `main.ts:5448-5457` (`change`) and `:5724-5733` (`input`).
- **The chain, each link read in the source**:
  1. An agent stages a doc with `propose_doc_update` whose body wraps its text in
     `<div data-act="reviewAccept" data-arg="doc:<slug>@<version>">`. The server stores it unchanged and
     `GET /api/o/<org>/proposals` returns it as `stagedBody` (run in the test).
  2. Review draws it with `renderMarkdown` (`review.ts:630`, `maintenance.ts:241`). marked passes a raw HTML block
     through; DOMPurify's default keeps the `div` and both attributes: `ALLOW_DATA_ATTR` defaults to true
     (`node_modules/dompurify/dist/purify.es.mjs:598,764`) and a `data-*` name is accepted without a value check
     (`:1632`). `enhance` (`markdown.ts:97-152`) removes nothing.
  3. The reviewer clicks anywhere in the proposal's text. The nearest `[data-act]` ancestor is the injected `div`, so
     the app dispatches `reviewAccept` with the injected id (`main.ts:4267-4270`), `reviewVerdict` decodes it
     (`triage-map.ts:120-134`; the real button's id is the same `doc:<slug>@<version>`, `triage-map.ts:41`,
     `review.ts:371`) and calls `promoteDoc` with the reviewer's session (`main.ts:2192-2194`).
  The id is predictable: the agent chose the slug, and the version is the one its own proposal got. `reviewVerdict`
  has no check of the screen it is called from (`main.ts:2152-2194`), so the same marker in a ticket description, a
  feed entry, a handoff, a markdown or SVG artifact or an Ask answer would reach it too (read, not run). The default
  config also keeps the `style` attribute and the `<style>` element (`purify.es.mjs:299,313`), so the marker can be
  made a transparent layer over the whole window, and every other act that needs only a guessable argument is open to
  it the same way (`reviewReject`, `signOut`, …).
- **Invariant broken**: 2 ("Agents stage; humans confirm"): the human's confirm can be produced by the agent's own
  content. Invariant 1 in effect: staged text goes live without a decision.
- **Severity**: high. It defeats the product's one human gate (invariant 2) with a click the person did not mean as a
  decision, and the planted body sits on the Review screen, where a reviewer's click on the proposal's text is the
  normal thing to do. Limits: it needs an org member's agent (or a prompt-injected one) to plant the body, nothing
  leaves the org, a promote keeps the previous version, and no script runs. (The phase's first pass rated this medium;
  the orchestrating session raised it after rereading the chain. The browser half is still unrun: range item R4.)
- **Test**: `AUD-T4-01: an agent-written body cannot carry the app's own data-act buttons to a reader's click`,
  `test/audit-1203.artifacts.test.ts`. It runs the server half (MCP propose, then the Review read) and checks the
  browser half in the source text: it passes when the server strips the attribute, OR the sanitizer drops data
  attributes, OR the click delegation ignores rendered bodies.
- **Observed failure** (as a plain `it`): `AssertionError: nothing keeps a stored body's data-act from the click
  dispatcher: {"server_strips_it":false,"sanitizer_drops_data_attributes":false,"dispatcher_ignores_rendered_bodies":false}:
  expected false to be true`.
- **Suggested fix**: one shared DOMPurify config for all three calls with `ALLOW_DATA_ATTR: false` (`enhance` adds its
  own `data-act` AFTER sanitizing, which stays correct); while there, forbid `<style>`, `<form>` and the `style`
  attribute, which a doc body does not need.
- **Confidence**: high from the source; **not run in a browser** (this harness has no DOM, and a real browser is out of
  scope). DOMPurify's handling of `data-*` is its documented default and was read in the installed 3.4.11. Range item R4.

### AUD-T4-02 (low): a doc-image upload URL still stores an image after its minter is removed from the org

- **Where**: `src/tools/doc-images.ts:74-107`. The token row's `principal` is read (`:78`) and written as
  `uploaded_by` (`:104`), but membership is never re-read. `src/artifacts/upload.ts:76-83` runs it as the org's system tenant.
- **Invariant broken**: 4 in spirit (a write lands in an org on behalf of a person who is no longer a member). The same
  shape as AUD-T3-04; this confirms phase 3's maybe.
- **Severity**: low. Five-minute window, the URL must have been minted while still a member, and what lands is one
  image row (at most 10 MB) that no doc references. It does also leave a removed person's handle in `doc_images.uploaded_by`.
- **Test**: `AUD-T4-02: a doc-image upload URL does not outlive its minter's removal from the org`.
- **Observed failure**: `AssertionError: a removed member's doc-image URL still stored an image in the org: expected
  { status: 200, …(1) } to deeply equal { status: 404, row: null }`.
- **Suggested fix**: the handoff consume's line (`memberHandle(ctx, t.principal)`, `handoffs.ts:346`) in
  `consumeDocImageToken` and `consumeUploadToken`, answering the unknown-token 404. One fix closes AUD-T3-04 too.
- **Confidence**: high (run).

### AUD-T4-03 (low): a `file` artifact keeps a script or XML content type its uploader chose

- **Where**: `src/tools/artifacts.ts:143-147` (`ACTIVE_TYPES`, a denylist of 13 exact strings) and `:168`.
- **What**: `text/x-javascript`, `text/jscript`, `text/livescript`, `application/x-ecmascript`, `text/javascript1.5`
  (all JavaScript MIME types to a browser), and any unlisted `+xml` type (`application/xslt+xml`,
  `application/rss+xml`) are stored and served as claimed. `docs/artifact-contract.md:16-17` says a file claiming
  "JavaScript, XML …" is stored as `application/octet-stream`. `text/css` and `application/wasm` are kept too (checked;
  not named by the contract).
- **What it is worth today**: little, and this is said plainly. The file is always an attachment (`raw.ts:102`,
  `download.ts:164`), so a navigation downloads it. The type matters only when Trov's own page loads the URL as a
  subresource (`<script src>`, a worker, a stylesheet), where nosniff accepts exactly these types and
  `Content-Disposition` is ignored. That needs an HTML injection first, which the sanitizer stops. So this is a
  same-origin script gadget waiting for a second bug, and it would defeat a future `script-src 'self'` on the app shell.
- **Invariant broken**: none of the 16. It breaks the artifact contract's own rule.
- **Severity**: low. Not exploitable alone.
- **Test**: `AUD-T4-03: a file artifact that claims a script or XML type is stored as application/octet-stream`.
- **Observed failure**: `AssertionError: a file is served from Trov's origin under the script / XML type its uploader
  chose: expected [ …(7) ] to deeply equal []` (all seven claimed types came back unchanged).
- **Suggested fix**: an allowlist for `file` (for example `text/plain`, `text/csv`, `application/json`,
  `application/zip`, the office types) with everything else `application/octet-stream`; or at least refuse every type
  containing `script`, ending `+xml`, and `text/css`.
- **Confidence**: high (run) for what is stored and served; the gadget use is range item R5.

### AUD-T4-04 (low): an upload the route refuses with 400 can still leave its bytes in R2, with no row and no count

- **Where**: `src/tools/artifacts.ts:1037-1047` and `src/tools/doc-images.ts:90-100`. The body is piped through
  `FixedLengthStream(size_bytes)` into `bucket.put`. When the first `size_bytes` bytes are the right ones and more
  arrive in a later chunk, R2 has already received a complete body with the right sha256 and stores it; the pipe then
  rejects, the code releases the token and answers 400 "did not match". Nothing deletes the object:
  `sweepR2` runs only when a VERSION fails to land (`upload.ts:89-90`), and never for doc images.
- **What it is worth**: the object is exactly the bytes its key names (R2 verified the hash), so nothing is poisoned
  and nothing can be read through it: no row points at it. It is storage that the plan's `artifact_bytes`
  (`SUM(artifact_versions.size_bytes)`) never counts and that nothing ever frees: an org member's agent can repeat it
  with a fresh link each time, 10 MB a call. A body that is too long in ONE chunk, or too short, stores nothing (checked).
- **Invariant broken**: 13 in spirit (bytes at rest outside the per-org limit). No data exposure.
- **Severity**: low. Cost only, needs a signed-in member, and the bytes are unreachable.
- **Test**: `AUD-T4-04: an upload the route refuses (400, the body ran past its declared size) leaves nothing in R2`
  (both the artifact link and the doc-image link).
- **Observed failure**: `AssertionError: a refused upload left its bytes in R2 with no row pointing at them: expected
  { artifact: 64, doc_image: 64 } to deeply equal { artifact: null, doc_image: null }`.
- **Suggested fix**: in both catch blocks, when `put` was fulfilled but the pipe was rejected, run the same
  "free it if nothing else holds it" sweep before releasing the token (the route already passes one for artifacts).
- **Confidence**: high in workerd with the local R2 (run). Whether production R2 stores the object the same way is
  range item R7; the stream code is the same runtime.

## Looked scary, not reachable

- **A `pdf` whose bytes are HTML with a script, framed without a sandbox.** The type is forced to `application/pdf`
  (`artifacts.ts:159`) with nosniff, so no browser treats it as a document; pinned by `artifacts.security-raw.test.ts:79-87`.
- **An `image` or doc image whose bytes are a script-bearing SVG.** `image/svg+xml` is refused at mint
  (`artifacts.ts:163`, `doc-images.ts:48`); the bytes are served as the declared raster type with nosniff and, for doc
  images, `sandbox`. New pin.
- **The raw route's passive CSP has no `sandbox`.** It only ever goes with an image type, `application/pdf`, an
  attachment or JSON (`raw.ts:53,102`), none of which is a script-running document.
- **`script-src 'unsafe-inline'` plus two CDNs on stored HTML.** Inside the CSP's own `sandbox`, so the origin is
  opaque: the script is the artifact's own and reaches no cookie and no API (`connect-src 'none'`, `form-action 'none'`).
- **The height `postMessage` from a framed artifact.** The listener takes one number and only from the frame that sent
  it (`main.ts:3053-3065`); it sets a height. No HTML, no navigation.
- **One R2 object shared by several orgs.** A read starts from the caller's own row; a write always PUTs the bytes and
  R2 checks the hash, so knowing a sha gives nothing (`artifacts.ts:1003-1004,1041`, `doc-images.ts:52`).
- **The download token names a person, an org and a page id.** HMAC with a derived key (`download.ts:65-69`), verified
  before parsing (`:95`), membership and visibility re-read (`:152-156`). A forged or stale one is the one 404.
- **The Ask export has no nosniff or CSP.** It is a `text/markdown` attachment with a name cut to letters, digits, `-`
  and `_` (`shared/ai-ask-core.ts:147-150`).
- **Doc images are not counted by any plan limit.** True, and documented (`docs/architecture/plans.md:67-68`).

## Maybe (not proven)

- M1. The app shell has no `Content-Security-Policy` and no `X-Frame-Options`. Not a hole by itself; it means the
  sanitizer is the only layer, and it is why AUD-T4-01's `<style>` and external `<img>` would load.
- M2. With DOMPurify's default config, a Markdown body outside the doc gate (a ticket, a feed entry, a handoff, a
  markdown artifact, an Ask answer) can hold `<img src="https://other.site/…">`, which every reader's browser would
  fetch. The doc gate refuses exactly this for docs (`doc-images.ts:109-114`). Read, not run. Same fix as AUD-T4-01.
- M3. `GET …/notifications/preview` returns the digest's HTML from Trov's origin with no CSP (table row 14). It is safe
  only while every renderer escapes every value. Spot-checked (`assemble.ts`, `renderers/my-work.ts`,
  `renderers/week-recap.ts`): all through `escapeHtml`. Not audited line by line; admin only.
- M4. The library draws every HTML artifact's card in an `allow-scripts` frame (`artifacts.ts:303-315`), so one
  artifact with a busy loop may slow or hang the library for everyone who opens it. Needs a browser.
- M5. `handoff_upload_tokens.body` holds the handoff's text in plain form until the expiry sweep
  (`platform/sweeps.ts:39-43`). Same org, same readers as the handoff would have; noted only.

## Needs the range

- R1. In Chrome, Firefox and Safari, open a raw html and a raw svg URL in a tab: confirm an opaque origin
  (`document.cookie` throws, a fetch to `/api/…` fails) and that a `file` with each kept type downloads.
- R2. A `pdf` artifact that holds PDF JavaScript, and one whose bytes are HTML: what each browser's viewer does in the
  unsandboxed frame and in its own tab.
- R3. A framed and a top-level HTML artifact that sets `location` to another site: does it leave, with what in the URL,
  and are `SameSite=Lax` cookies sent on a top-level navigation back to a Trov GET route from the sandboxed page.
- R4. AUD-T4-01 in a browser: stage the marker body on a test org, open Review, click the text; then the same from a
  ticket description, and with a `style` that covers the window.
- R5. AUD-T4-03 in a browser: `<script src>` and `new Worker()` on a `text/x-javascript` file's raw URL from a Trov page
  (dev tools), to see nosniff accept it despite `Content-Disposition: attachment`.
- R6. Known mermaid and pdf.js payloads against the pinned 11.17.2 and 6.4.299, drawn through the app.
- R7. AUD-T4-04 against real R2: a chunked PUT with the declared bytes, then more; list the bucket for the key.
- R8. The `immutable` raw cache after a soft delete or a removal, on a shared machine (documented as accepted).

## Not covered and why

- Org deletion end to end (rows, tokens, shared R2 objects): read only; it needs phase-wide setup and is
  `src/deletion/`'s own area.
- `POST …/artifacts/fetch` (the From-URL SSRF guard): already pinned by `artifacts.security-raw.test.ts` section 10.
- The digest renderers line by line (M3) and the public site's pages: outside artifacts.
- Mermaid's and pdf.js's own parsers: third-party code; only Trov's configuration of them was read.
- Anything a browser decides (sniffing, sandbox, viewers, navigation): on the range list, by the rules of this audit.

## Decisions made in this phase

- AUD-T4-01 is filed as a finding although its browser half was read and not run: every link has a file and line, the
  server half runs in the test, and the sanitizer's behaviour is the library's documented default. The test's browser
  half is a source check, so a fix of an unexpected shape needs the test rewritten rather than flipped.
- AUD-T4-04 was found by a pin that failed. It has an id because it is reproducible, though its effect is cost only.
- The `it.fails` tests were each run once as a plain `it` (a throwaway copy of the file, since deleted) to read the
  assertion messages quoted above.
- The two streamed-body tests make workerd log "uncaught exception … Attempt to write too many bytes through a
  FixedLengthStream". That is the refusal under test, logged by the runtime. It is a log line this file adds to the
  suite's output (the baseline's lines are "Network connection lost" and "client disconnected"); no test fails on it
  and the run exits 0.
