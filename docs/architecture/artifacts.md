# Artifacts and doc images

<!-- Moved verbatim out of CLAUDE.md (2026-10-07). This is the detailed reference; CLAUDE.md keeps only what applies to every change. Keep it current when you change the area. A reference to another section ("see Core invariant", "the Repo dashboard section below") now means another file in this folder — see the table at the bottom of CLAUDE.md. -->

## Artifacts — stored, versioned pages; direct writers, human ratify (spec: `docs/superpowers/specs/2026-09-24-artifacts-implementation.md`, issue #52)

An artifact is one self-contained page an agent or person produced (a design page, spec, report, diagram, image,
PDF, file), stored and versioned in Trov and linked to the work it came from. Knowledge › **Artifacts** in the
SPA (`#artifacts`, `#artifacts/new`, `#artifacts/<slug>[/v<n>|@v<n>]`, `#artifacts/<slug>/diff/<a>..<b>` —
`web/src/artifacts.ts`, ported from the Claude Design `Canopy Artifacts.dc.html`, decoded copy in
`docs/superpowers/specs/artifacts-prototype/`), plus an Artifacts block on the ticket detail. The viewer's
**New version** dialog (`newVersionDialog`, over `POST /api/artifacts/:slug/versions`) edits the SHOWN version's
text (text kinds; from an older version that is a restore) or uploads a replacement file on the page's own side
(text / binary — `artAcceptNvFile` refuses the other), with the create form's size / claude.ai / flatten checks
(`contentChecks`); an unchanged save is the API's `unchanged` no-op. The contract for
agents is `docs/artifact-contract.md` (referenced by `AGENTS.md` and the `trov` / `artifacts` skills).

- **Kinds and storage**: text kinds `html` / `markdown` / `svg` / `mermaid` (≤ 750 KB of UTF-8, the `content`
  column in D1) and binary kinds `image` (png/jpeg/gif/webp only) / `pdf` / `file` (≤ 10 MB, R2 bucket
  `ARTIFACTS_BUCKET` at `artifacts/<sha256>`, put with R2's own `sha256` check). A `file` keeps its declared
  type only when it is on an ALLOWLIST of inert types (`FILE_TYPES` in `src/tools/artifacts.ts`: plain text, CSV,
  markdown, JSON, zip / gzip / tar, the office documents); anything else is stored as `application/octet-stream`,
  and `readRaw` applies the same list when it serves, so a version stored before the list is served by it too. A
  `file` is always an attachment with `nosniff`. `0030_artifacts`:
  `artifact_pages` / `artifact_versions` (exactly one of `content` / `r2_key`) / `artifact_links` /
  `artifact_upload_tokens` / `artifacts_fts` (kept in sync by the repository, not triggers; bm25 like docs).
  The vocabulary, caps, status rules and wire DTOs live ONCE in `shared/artifacts-core.ts` (zod-free — the SPA
  imports it); `shared/artifacts.ts` adds the zod request schemas. The repository is `src/tools/artifacts.ts`
  (`ArtifactError` codes → 404/403/400/409/413/410); every surface calls it, none re-implements a rule.
- **Rules**: create = v1 `draft`; draft ⇄ published by anyone who can READ the page; a later version →
  `published` and clears `ratified_*`; → draft clears `ratified_*`; an identical sha256 to the current version is
  a no-op (`unchanged`). A PATCH is compare-and-set on everything it read (title, area, repo, visibility, status,
  current version, not deleted): a ratify, a new version or another PATCH that landed since is never silently undone —
  the PATCH is `409 conflict` ("the page changed — reload and retry") with nothing written. Only the AUTHOR may set `private`; a private page is readable (and writable) only by its
  author; a binary page whose upload has not landed (`current_version = 0`) exists to NO reader. Those three and
  a missing slug are ONE byte-identical not-found on every surface (HTTP, raw, MCP, query, list) — pinned by
  `test/artifacts.security-access.test.ts`. Slugs are one namespace, so allocating `<slug>-2` does reveal that a
  hidden page with that title exists (never its content or author) — a known, accepted leak.
- **`published_at`** (0035, on both DTOs) is when the CURRENT published content went live: stamped on draft →
  published (PATCH or private → org) and by every later version (it auto-publishes), kept by a PATCH that leaves
  the page published, cleared to NULL on → draft, untouched by ratify; pre-0035 pages carry their current
  version's `created_at` (a v1 published by PATCH never recorded when, so that is a lower bound).
- **Delete is SOFT** (0035 PART D; `deletePage` / `restorePage` in `src/tools/artifacts.ts`):
  `POST /api/artifacts/:slug/delete` stamps `deleted_at` / `deleted_by` and drops the page's `artifacts_fts` row in
  ONE batch — every version, every `artifact_links` row and the R2 bytes stay, so restore is lossless. (Only
  the deletion of the whole ORGANIZATION hard-deletes its artifacts, soft-deleted ones included, and frees their
  bytes when no other org shares them: `organizations.md` §8 — and Ask Trov hard-deletes the PRIVATE files a person
  attached, with the conversation unless a ticket or doc refers to them, and with their account: `ask.md` › Deletion
  and renames.) Only the
  page's AUTHOR (case-insensitive) or an org ADMIN / owner, and only on a page they can SEE (an admin gets the plain
  404 on someone's private page); anyone else is 403 with nothing written. `VISIBLE_SQL` carries `p.deleted_at IS
  NULL`, so a deleted page is the ONE byte-identical not-found on EVERY surface — library, detail, diff, raw, MCP
  `artifact_get` / `artifact_list` / `artifact_update` / `upload_asset` targeting it, `query` (its hydration repeats
  the rule), `/search`, `/search/quick`, a ticket's / sprint's artifacts, My Work's "published this week", a
  record_session `artifact_links` entry (`not_found`), a signed download minted BEFORE the delete (the re-check at
  download) and an upload token minted before it (the consume re-check) — for its own author too.
  `POST /api/artifacts/:slug/restore` (same people; for anyone else a deleted page stays the one 404; a LIVE page is
  409 `artifact is not deleted`) clears both columns and re-inserts the FTS row. **The slug stays RESERVED**:
  `uniqueSlug` counts every row, so a new page with the same title gets `<slug>-2` (there is no explicit-slug
  create to 409). Both routes are session-cookie only and refuse an `Authorization` header, like ratify — there is
  NO MCP delete. On screen: "Delete artifact" at the bottom of the viewer's `…` menu (author / admins only;
  `canDeleteArtifact`), the confirmation modal, then the library with "Deleted “<title>” · Undo" (Undo →
  `artRestore` → "Restored “<title>”"). There is no list of deleted artifacts.
- **The confirmation modal** (`web/src/confirm.ts` `confirmModal`, shared by the prompt and artifact deletes; never
  `window.confirm`): a root-level `data-overlay` (so morph keeps it, and its focus, across rerenders) — a dimmed
  backdrop whose click cancels, and a centered `.cnpy-surface` `role="alertdialog"` `aria-modal="true"` labelled by
  its title and described by its explanation, with Cancel and a red Delete. Delete is FOCUSED on open, so Enter /
  Space press it; ONE capture-phase keydown listener in `main.ts` drives every `[data-confirm-dialog]` through the
  pure `confirmKeyAction`: Enter elsewhere confirms (never on a key repeat), Escape cancels and focus returns to
  `[data-confirm-trigger]`, Tab is trapped; while the write runs the button reads "Deleting…", both buttons are
  disabled and `data-busy` swallows every key (the reducers' busy guards agree — one delete, ever). Fade/scale in,
  `data-closing` plays the exit (`confirmOut`), none under reduced motion; at ≤ 640px it is a bottom sheet (the
  modal/sheet rule names `role="alertdialog"` too) with safe-area padding.
- **Ratify is the human confirm gate**: `POST /api/artifacts/:slug/ratify {version}`, session cookie only, only
  the LATEST version of a `published` page, and it refuses any request carrying an `Authorization` header. There
  is NO MCP ratify tool. A page waiting for it (published, the upload landed, readable by the viewer) is a row of
  **Review** (`GET /proposals/requests`, `src/tools/review-requests.ts`) and part of that viewer's Review count; the row
  opens the artifact's page, where Ratify is. A ratify, a new version or a status change reads Review's list again
  (`refreshArt`).
- **The library's filters** (area, kind, author, status, sprint and the search, client-side over the list) can also be
  set in words: with the org's AI on, the Filter menu opens on "Describe a filter", whose typed sentence sets exactly
  those, with a "Filtered: …" line and Undo above the toolbar
  (`ai.md` › The plain-language filter).
- **HTTP** (`src/artifacts/routes.ts`, mounted at `/api/artifacts`, session cookie): list (filters area, kind,
  author, status, sprint, ticket, q), get `?v=`, create (JSON text / multipart binary), PATCH, add version
  (content or `old_str`/`new_str`, which must match exactly once; multipart for binary), links add/remove,
  diff, ratify, delete / restore (`POST /:slug/delete|restore`), `upload-url`, and `POST /api/artifacts/fetch` (the From-URL tab: `src/artifacts/fetch-url.ts`,
  https only, private/loopback/link-local literals refused, every redirect hop re-checked, 5 s, 750 KB, text
  only, nothing stored — a Worker cannot resolve DNS first, so rebinding is out of its reach).
- **Two token-authenticated routes sit in `src/index.ts` BEFORE the session-gated app** (like `/u/`): the upload
  `PUT /api/artifacts/upload/:token` (`src/artifacts/upload.ts`: single use, 5 minutes, bound to principal /
  page / kind / size / sha256; stored only as a hash; its principal must still be a MEMBER of the org when it is used
  (`memberHandle`, as a handoff's upload checks) — a person removed since the mint gets the unknown-token 404 on every
  try and nothing is written; a length or hash mismatch leaves it retryable, and so does a
  version that fails to land after the bytes reached R2. A refused body stores nothing: `putExact` holds the last
  chunk back until the body has ended, so R2 never completes a put whose declared bytes are right but are followed by
  more. When a version fails to land — or a refused body's put completed all the same — the route frees the bytes
  first when nothing else holds
  them (`sweepR2`, checked while the token is still claimed, so it does not count itself; D1 decided, then R2), then
  the claim is released; a refusal that stored nothing does not sweep (the key may be another upload's, on its way to
  a row); the same
  route takes doc-image tokens and a handoff's uploaded prompt, `handoffs-prompts.md`) and the
  agent download `GET /api/artifacts/download/:token` (`src/artifacts/download.ts`: stateless HMAC over
  {handle, page, version, exp} keyed from COOKIE_SECRET with its own purpose label, 5 minutes, reusable, the
  page's visibility RE-CHECKED at download, exact stored bytes as an attachment with `sandbox` CSP).
- **Raw route** `GET /raw/a/:slug[@v<n>|/v<n>]` (`src/artifacts/raw.ts`, session cookie) is what the SPA frames:
  html/svg get the active CSP (inline scripts + the two CDNs, `connect-src 'none'`) PLUS `sandbox allow-scripts`,
  so an artifact opened in its own tab still runs at an opaque origin; image/pdf/file get
  `default-src 'none'; frame-ancestors 'self'`; always nosniff, `X-Frame-Options: SAMEORIGIN`,
  `Cache-Control: private`; html alone gets the injected `trov:height` postMessage script (never on
  `?download=1`).
  **Caching.** A 200 for a NUMBERED version on the PER-ORG route — `/api/o/<org>/raw/a/<slug>@v<n>` or `/v<n>`, with
  or without `?download=1`, which is what the SPA frames (`rawUrl`) — is `Cache-Control: private, max-age=31536000,
  immutable` + `Vary: Cookie` (`RAW_IMMUTABLE`): a version is never rewritten and the org is in the path, so the
  browser keeps it and never asks again. Everything else stays `private` (revalidated every time): the latest
  version (`/raw/a/<slug>`, whose answer moves with each new version), every error (a `v<n>` that does not exist
  YET is a 404 that must not stick). `private` keeps every shared cache out. **The trade-off, accepted:** the
  access check runs only when the browser asks, so a person who LOSES access (the page made private or deleted,
  removed from the org) keeps whatever their own browser already cached while their session lasts, for up to a
  year — exactly the bytes they were once allowed to see, never anything new. `Vary: Cookie` keeps a copy cached
  under one sign-in from answering another (a sign-out, or a second person on the same browser, sends a
  different `Cookie` and goes back to the Worker). Also: a change to the served headers (`RAW_CSP_*`) or to
  `HEIGHT_SCRIPT` does not reach a cached copy — to make one land everywhere, change the SPA's raw URL too (e.g. a
  query parameter in `rawUrl`), which misses the old entries. The SPA frames html as `<iframe src="/raw/…" sandbox="allow-scripts">` — never `srcdoc`, never
  `allow-same-origin` — and inlines svg ONLY through `sanitizeSvg` (DOMPurify, `web/src/markdown.ts`; the app's one sanitizer config over
  the SVG profile, so no `data-*`, no `<style>` sheet and no `style` attribute survive — presentation attributes do;
  `web-ui.md` › What a body may carry).
  A mermaid page is drawn in the SPA itself (`renderPendingMermaid`, `securityLevel: "strict"`) by the `mermaid`
  npm dependency, pinned to an EXACT version in `package.json` and loaded with a dynamic `import()`: Vite splits it
  into its own chunks on Trov's origin, fetched the first time a diagram opens, never in the main bundle. No CDN
  is contacted (it was `cdn.jsdelivr.net/npm/mermaid@11`, unpinned, before 2026-10). The raw CSP's cdnjs /
  jsdelivr allowance above is for an HTML artifact's OWN scripts, inside the sandbox — not for mermaid.
  A library card previews its page in 160px: html in an `allow-scripts` sandbox, svg in `sandbox=""`, an image as
  an `<img>`, markdown / mermaid as the excerpt, a file as its icon — and a **pdf as its first page**, drawn
  post-paint (`renderPendingPdfThumbs`, artifacts-state.ts, beside the Mermaid pass) by pdf.js (`pdfjs-dist` at
  an EXACT version, `web/src/pdf-thumb-lib.ts`, its own chunk + its worker file, both on Trov's origin, fetched
  the first time a PDF card is painted). It fetches the numbered raw URL, draws page 1 to a 640px-wide webp and
  caches the object URL by that raw URL (org + slug + version, whose bytes never change); one file at a time.
  The card shows the icon until then, and for good if the file can't be drawn (`pdfThumbFailed`). The PDF's
  bytes are parsed by pdf.js in Trov's origin (the viewer itself still frames the raw route), so keep the pin
  current with pdf.js's security releases.
- **A `file` in the viewer.** The raw route always serves a `file` as an attachment, but a same-origin `fetch()`
  still reads it, so the viewer previews the ones it can read and keeps Download beside them. Which ones is
  `filePreviewFor` (`shared/file-preview-core.ts`): by the stored content type (text/plain and text/markdown →
  text, text/csv → table, application/json → pretty JSON), else — for octet-stream, or a `text/plain` named
  `.csv` / `.tsv` / `.json` (Ask's attachments) — by the filename's extension; anything else, or a file over its
  kind's byte cap (`FILE_PREVIEW_FETCH_MAX`), keeps the download card. The bytes are fetched post-paint by
  `renderPendingFilePreviews` (`web/src/file-preview.ts`, called from main.ts beside the Mermaid and PDF passes;
  never on the render path), one file at a time, into a small LRU keyed by kind + numbered raw URL; a renderer per
  kind (`FILE_RENDERERS`) returns the HTML. Every byte of a file reaches the DOM through `esc` (text, JSON, every
  table cell) — never as markup. A preview is cut (~1 MB of text, 1,000 rows, 60 columns) with a sentence saying
  so; bytes that aren't text (a NUL in the first 8 KB) say so and point to Download.
  **Office files** (`.xlsx`, `.docx`; up to 10 MB) parse in the browser with two libraries at EXACT versions, each
  behind a wrapper loaded only by `import()` (its own chunk, on Trov's origin): `read-excel-file`
  (`/universal-single-thread` — no `blob:` workers; `web/src/xlsx-lib.ts`) and `mammoth` (`web/src/docx-lib.ts`).
  A workbook's sheets are STACKED under their names (no switcher: the preview is one cached HTML string), the
  1,000-row cap shared between them, at most 50 sheets; every cell goes through `esc` like a CSV's. A Word
  document's HTML is mammoth's, and it reaches the DOM ONLY through the app's one sanitizer config
  (`lib.DOMPurify.sanitize(html, lib.SANITIZE)` via `loadMarkdownLib`) — fail-closed when DOMPurify can't run;
  embedded images survive as `data:` URIs; `#…` links lose their `href` (the hash router). Before any parser runs,
  `officeGate` refuses an OLE file (encrypted, or a renamed legacy `.xls`/`.doc`) and a zip whose directory
  declares over 100 MB inflated (`FILE_PREVIEW_UNZIP_MAX`). That bound holds for xlsx (fflate allocates the
  declared size); for docx JSZip checks only after inflating, so a forged header can still cost the tab memory —
  never more than a crashed tab. `.xls`, `.doc`, `.ppt`, `.pptx` keep the download card. Keep both pins current
  with their security releases: they parse untrusted bytes in Trov's origin.
- **Download names.** `<slug>-v<n>.<ext>` takes `<ext>` from ONE content-type map, `ARTIFACT_TYPE_EXT` /
  `extForContentType` in `shared/artifacts-core.ts`, used by the raw route (`rawExtension`) and the SPA
  (`artFileName`) alike; a type added to `FILE_TYPES` needs a line there too, or it downloads as `.bin`.
- **MCP** (every principal, `src/tools/artifacts-agent.ts`): `artifact_list`, `artifact_get` (text content inline
  up to `ARTIFACT_INLINE_MAX` = 64 KB — over it `content: null` + `content_omitted: true` unless
  `include_content: true`, and `query`'s assembled body is a one-line pointer instead; `warnings` still see
  the full text; for every kind a `download_url` + `sha256` + `size_bytes` to verify), `upload_asset` / `artifact_update`
  (text inline; binary — or a text page already in a file, given as `size_bytes` + `sha256` with no `content` — returns
  an absolute `upload_url` the agent PUTs to. A text page's PUT keeps the text cap, must be UTF-8, lands in D1 as
  `content` like any text write, never in R2, and answers with its `warnings` and without the text; its token row says
  `file`, since the column's CHECK knows only the byte kinds). **For a client with no shell**
  (a chat on the web — claude.ai's connector) the bytes travel INSIDE the call, capped at
  `ARTIFACT_INLINE_BINARY_MAX` (1 MB; a call lands whole in the model's context): `content_base64` on
  `upload_asset` (an artifact or a doc image) and `artifact_update` is hashed in `artifacts-agent.ts`
  (`inlineBytes`) and landed through the SAME `mintUploadToken` → `consumeUploadToken` as a PUT, so no rule
  of the upload is skipped; `artifact_get { include_file: true }` returns the stored bytes beside the
  metadata — an `image` content block for an image, an embedded `resource` otherwise — read through
  `readRawByPageId` with the caller as viewer, and `file` says `included` / `too_large` / `text` /
  `unavailable`. Off by default: Claude Code keeps using `download_url`. All carry `warnings` (never a
  rejection) for `window.claude` / `window.storage` / `api.anthropic.com`, and for a bundled Claude Design
  export (`isBundledExport` — its `blob:` scripts and `new Function` are refused by the raw CSP, so it must be
  flattened; the web create screen shows the same warning as FLATTEN FIRST). `query` has an `artifact` type
  (draft → `draft`, published/ratified → `live`; private only to the author — `query()` takes a viewer);
  `get_ticket` lists the ticket's visible artifacts; `record_session` and `/ingest` accept `artifact_links`,
  applied after the batch as direct writes (`recordBatch` in `src/consumer.ts`).
- **Skills**: `artifacts` (find / pull into `.trov/artifacts/<slug>/v<n>.<ext>` and verify the sha256 / serve an
  html one locally / link / publish), plus `trov`, `load-context` and `record-session`. `.trov/` is gitignored.
  End-to-end check against a live `wrangler dev`: `scripts/e2e/artifacts-agent.mjs` (start dev with
  `--var PUBLIC_ORIGIN:<its URL>`, or the script refuses the production-origin upload/download URLs).
- **Deferred on purpose**: external share links, per-person sharing, a raw-content subdomain, PDF text extraction
  for search.

## Doc images — uploaded, content-addressed, gate-checked (spec: `docs/superpowers/specs/2026-09-24-doc-images-design.md`)

A doc embeds an image as `![alt](/img/<sha256>)`. `0031_doc_images`: one `doc_images` row per sha256 (png /
jpeg / gif / webp, ≤ 10 MB), bytes in R2 (`ARTIFACTS_BUCKET`) at `doc-images/<sha256>` — immutable, never
deleted while any organization's row points at them, so a promoted version renders the same forever. The one
thing that deletes bytes is an ORGANIZATION's deletion (`organizations.md` §8, `src/deletion/r2.ts`): after its
rows are gone, each `doc-images/` and `artifacts/` object it pointed at is deleted unless another org's row (or an
unexpired upload token) still points at the same sha — the objects are content-addressed and shared. The reference format and the body scan live ONCE
in `shared/doc-images.ts` (`scanDocImages`, zod-free); the repository is `src/tools/doc-images.ts`.

- **Upload is the artifact upload's twin, through ONE tool**: MCP `upload_asset` (was `artifact_create`)
  takes `destination: "artifact"` (default, unchanged) or `"doc"` → `{ ref, markdown, sha256, uploaded }`
  plus `upload_url` / `expires_at` when the bytes are not stored yet (`uploaded: true` = no PUT, no token).
  The PUT is the SAME route, `PUT /api/artifacts/upload/<token>`: `consumeDocImageToken` claims a
  `doc_image_upload_tokens` token (single use, 5 minutes, hash-only, bound to principal + sha + size + type)
  and returns `null` for any other token, which then goes to artifacts. Like the artifact token, it works only
  while its principal is still a member of the org (else the unknown-token 404, nothing stored). The bytes go
  through the same `putExact` with R2's own sha256 check; a mismatch stores nothing (the route passes the same
  `sweepR2` cleanup for a refused body whose put completed all the same) and releases the claim for a retry.
- **The gate** (`docImageProblems`, first in `ingestDocProposal`) — see Core invariant. `/api/docs/propose`
  answers a refusal with 400; triage assign throws it.
- **Serving**: `GET /img/<sha>` on the session-gated app — `nosniff`, `default-src 'none'; sandbox`,
  `Cache-Control: private, max-age=31536000, immutable`; 404 unknown. Agents cannot read it with a bearer
  (deferred: a signed download like `artifact_get`'s).
- **Web**: `markdown.ts` `enhance()` wraps each `/img/` image in a `.cnpy-md-img` zoom button (`docImgZoom`
  → `web/src/lightbox.ts`, the lightbox the guide uses); Review's Rendered view (`renderedPreview`) shows a
  line's images outlined green (added) / red and dimmed (removed); unified and split diffs show the text.
- There is no web upload yet (agents only, by decision) and no garbage collection — except an organization's
  deletion, above.
