# Trov security audit 1203: fixes

All 23 findings in `REPORT.md` are fixed on branch `sec/fix-audit-1203` (the audit branch plus `main` at `9de4f0ec`),
pull request #235.
Each finding's `it.fails` test is now a plain `it` and passes. Nothing was deployed and nothing live was touched:
the fixes are proved by the vitest suite only, so every "needs the range" item in `REPORT.md` still stands.

| | Test files | Tests passed | Expected fail | Failed |
| --- | --- | --- | --- | --- |
| Audit branch (findings open) | 451 | 9723 | 25 | 0 |
| This branch (findings fixed) | 455 | 9860 | 0 | 0 |

`pnpm run typecheck` (worker and web) is clean.

## Before this ships

1. **Apply migrations `0092_sandbox_reservations` and `0093_email_provenance` before the new Worker deploys.** The
   new code reads both.
2. **Run the `CHECK BEFORE APPLYING` query in `0093`'s header first.** Its backfill treats an address of unknown
   origin as admin-set. A person in several real orgs whose address no provider verified then gets digests at their
   newest verified address, or none, until they save the address in Settings.
3. **Redeploy the sandbox Worker (`pnpm run deploy:sandbox`).** `workers/sandbox/src/ops.ts` changed and a merge
   does not deploy it. With the new main Worker and the old runner, a private repository's boot clones with no
   credential and fails; public repositories are unaffected. The other order is safe.
4. **Pushing this branch may already have applied both migrations to production** (`docs/deploying.md`, "A push of any
   other branch"). Both are additive and `main`'s Worker reads neither. Check `d1_migrations`; do not rename or
   edit either file.
5. **The repository is public.** The audit branch, with the write-ups of both high findings, has been readable
   since it was pushed. The fixes are pull request #235, which cuts release 0.18 in `web/src/releases.ts`.

## What fixed each finding

### High

- **AUD-T4-01** (stored body carrying `data-act`): one DOMPurify config, `SANITIZE` in `web/src/markdown-lib.ts`,
  used by all three `sanitize` calls. No `data-*` except `data-mtip` by name, no `<style>`, `style`, form or form
  control, and a class filter that keeps only the classes the renderer writes (several app classes are
  `position:fixed; inset:0`). The SVG viewer uses the same rules over the SVG profile.
- **AUD-T1-01** (stored `github_token` in a VM): `resolveCloneCredential` in `src/github-app/credential.ts` is
  App-installation only, with no fallback. Without an installation that reaches the repository the boot clones
  with no credential and says so.

### Medium

- **AUD-T1-02** (clone credential in the process list): the token is never a command argument or part of a URL.
  The boot script holds it in its environment for the clone step only and git reads it through `GIT_ASKPASS`.
  Refresh scrubs each process line, then cuts it.
- **AUD-T1-04** (concurrent creates pass the cap): `reserveSandboxSlot` in `src/plans/gate.ts` takes the slot in
  one guarded insert into `sandbox_reservations` before Daytona is asked. A reservation older than five minutes
  stops counting.
- **AUD-T5-01** (Home draws the answer as raw Markdown): Home uses Ask's own escape-first renderer, moved to
  `web/src/ask-md.ts`.
- **AUD-T5-02** (digest keeps model markup): `publishable()` in `src/ai/digests.ts` cleans every field: images
  dropped, links reduced to their words, tags broken.

### Low

- **AUD-T1-03**: the boot's token is minted for one repository with contents and metadata read only, kept out of
  the shared cache, and revoked from inside the VM after the clone (or by Trov when the boot cannot start).
- **AUD-T1-05**: `drainBoots` settles the boot of a switched-off org as failed and runs nothing.
- **AUD-T1-06**: a URL-password rule in `TOKENISH`.
- **AUD-T2-01**: `devLogin(env, url)` in `src/auth/dev-signin.ts` is the one read of `DEV_LOGIN` as a sign-in, and
  answers only on a loopback origin with no live Stripe key, at all four sites.
- **AUD-T2-02**: `cookieOnly` on the nine acts, plus token revoke and the two restores that undo a guarded exit.
- **AUD-T3-01**: the login map joins `memberships` in `src/tools/repo.ts` and `src/repo/releases.ts`.
- **AUD-T3-02**: the two doc-image columns are in `HANDLE_COLUMNS`. A rename also rewrites
  `org_admin_audit.target` where the action names a person.
- **AUD-T3-03**: `persons.email_set_by_org` (migration 0093) records who set the address, and every send reads one
  rule: an admin-typed address gets that org's mail only.
- **AUD-T3-04, AUD-T4-02**: both upload consumers re-check the minter's membership.
- **AUD-T4-03**: an allowlist of types for a `file`; everything else is `application/octet-stream`, including
  versions stored before the fix when they are served.
- **AUD-T4-04**: `putExact()` holds the last chunk back until the body has ended, so a wrong-length body stores
  nothing.
- **AUD-T5-03**: link notes go into history only for the person who asked that question.
- **AUD-T5-04**: `takeAiChat` in `src/plans/gate.ts` counts the question in one guarded write before the model is
  called, and gives it back if the turn dies before any model request.
- **AUD-T5-05**: the digest prompt's markers carry a per-call nonce.
- **AUD-T6-01**: the health ping goes through `fetchChecked` (manual redirects, the URL check on every hop, three
  hops at most).
- **AUD-T6-02**: `resendDelivery` scrubs the key where the error is built; the outbox error is cut after the scrub.

## Decisions made without asking

- **Sandbox cap:** a separate reservations table, not a provisional `org_sandboxes` row, so no existing read can
  see a sandbox that does not exist yet.
- **Token revocation runs inside the VM.** Trov does not keep the clone token, and the code that sees a boot
  settle may not import `src/github-app/`. It needs `curl` in the image; without it the token lives out its hour.
- **`DEV_LOGIN` no longer signs in** beside a live Stripe key, on `http://[::1]`, or on a LAN address.
- **One existing test expectation changed** (`test/seed-scenarios.test.ts`): an anonymous request to
  `/auth/dev/as` on a deployed origin now gets the gate's 401 instead of the route's 404. It only reached the route
  before because `DEV_LOGIN` signed it in there, which was the finding.
- **A `file` declared as `application/pdf` or `image/*` is stored as `application/octet-stream`.** Those types have
  their own artifact kinds.
- **A removed minter's upload link answers 404 on every try** and works again if they are re-added within its
  five minutes.
- **A refused upload is swept from R2 only when the put completed anyway,** not on every refusal: sweeping on every
  refusal would let a caller delete a concurrent upload's object.
- **An SVG artifact styled only by `<style>` or inline `style` loses that styling in the inline viewer.** The raw
  file and the framed card preview are unchanged.
- **Digest links keep their words and lose their address.**
- **The Sample workspace does not count as a second org** for the admin-set address rule. This also fixes a 409
  the route gave for everyone onboarded since migration 0087.
- **Two restores were guarded beyond the audit's nine** (`/needs-triage/:id/restore`, `/prompts/:slug/restore`).

## Not fixed, or only partly

- **The same static-marker class as AUD-T5-05 in other prompts:** `src/tools/summarize.ts`, the brief and week
  prompts, doc-drift's label and Ask's compaction transcript are unchanged. The first three have recorded evals
  keyed on the prompt's bytes, which cannot be re-recorded without a real model.
- **`ai_dirty.scope_key`** can hold a renamed person's old handle. It is a transient queue key and a stale mark
  does nothing.
- **Account deletion's blanket rewrite of `org_admin_audit.target`** can touch another org's slug or environment
  key that is spelled like the deleted handle. Seen, not changed.
- **`notification_outbox.idempotency_key`** embeds the handle and is not rewritten on a rename.
- **A sandbox create that dies mid-flight holds its slot for up to five minutes.**
- **`consumeDocImageToken`** still burns the token and leaves the bytes if the `doc_images` insert itself fails
  after a good put.
- **The older "version failed to land" sweep** ignores claimed in-flight tokens (`src/deletion/r2.ts`). It predates
  this work.
- **The maybe list in `REPORT.md`** was not worked, except the admin-set address 409.

## Not verified here

- **AUD-T4-01 in a browser against the built app.** The config was run in an offline headless Chromium against the
  attack and the legitimate body; the vitest harness has no DOM.
- **The boot script in a real VM.** It ran only against fake `git` and `curl` binaries.
- **Anything a live service decides:** the needs-the-range list in `REPORT.md` is unchanged.
