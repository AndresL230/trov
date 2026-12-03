# Security audit 1203: state

Code-side audit of Trov from Trov handoff #29. Branch `sec/code-audit-1203`, cut from `main` at `3efaf648`.
This file is the run's memory: reread it and the phase files after any compaction.

## Hard rules (from the handoff)

- CODE ONLY: read the code and run the vitest suite (`pnpm test`, or one file with
  `pnpm exec vitest run test/<file>.test.ts`). Nothing else runs.
- Never send anything at trov.dev or trov-preview. Never deploy. Never call the real Daytona API or use a real key.
- Anything that needs a running server to confirm goes on the "needs the range" list below. No range is built here.
- No fixes. Find, prove, write the test. Nothing under `src/`, `shared/`, `workers/`, `web/` or `migrations/` changes.
- Do not redo the written invariants (CLAUDE.md, 16 of them), the isolation matrix (`test/isolation.*.test.ts`,
  `test/fts-isolation.test.ts`, `test/signin.multitenant.test.ts`), `test/secrets.mcp.test.ts` or the artifact
  security tests (`test/artifacts.security*.test.ts`). The job is what they miss.
- Every finding: file:line, the invariant it breaks (if any), and a test. An open finding's test is
  `it.fails("AUD-Tn-NN: …")`, so `pnpm test` stays green and the test flips when the finding is fixed. Run it and
  confirm it fails for the right reason (the assertion about the secure behaviour, not a setup error).
- "Looks risky" without proof goes in the maybe list. 5 real findings beat 30 maybes. Say plainly when something
  looks scary but is not reachable.
- Ids `AUD-T<phase>-<nn>`. Severity critical / high / medium / low with one line on why.
- Findings get a repro and a test, not a weaponized exploit.

## Layout of this audit

- Writeups: `docs/security/audit-1203/phase-N-<name>.md`, then `REPORT.md`.
- Tests: `test/audit-1203.<area>.test.ts` (one file per phase, more if a phase needs a different harness).
- Commit after every phase, push `sec/code-audit-1203`. Never push to main. No PR.

## Phase status

| Phase | Area | Status | File |
| --- | --- | --- | --- |
| 0 | Setup and baseline | done | this file |
| 1 | Sandboxes | done: 6 findings (1 high, 2 medium, 3 low) | `phase-1-sandboxes.md`, `test/audit-1203.sandboxes.test.ts` |
| 2 | MCP org resolution and OAuth | in progress (subagent) | `phase-2-mcp-oauth.md` |
| 3 | Isolation matrix coverage gaps | not started | |
| 4 | Artifacts | not started | |
| 5 | AI and ingestion | not started | |
| 6 | Webhooks and hosting providers | not started | |
| wrap | REPORT.md, push, handoff back | not started | |

## Baseline

`pnpm test` at `3efaf648`, before any audit file was added (2026-12-03): **443 test files passed, 9694 tests
passed, 0 failed**, 488 s. Exit 0. The workerd "Network connection lost" / "fixed-length pipe ended prematurely"
lines in the output are noise from tests that close a stream early; they are in the baseline and are not failures.

`pnpm install --frozen-lockfile` was clean (pnpm 10.28.0, vitest 4.1.9, wrangler 4.104.0).

## Decisions

- The audit runs in its own git worktree (`~/Projects/trov-sec-audit`), because the primary Trov checkout had
  uncommitted work on another branch.
- The worktree has no `.dev.vars`, and `vitest.config.ts` blanks every network secret, so no real key is in reach.
- Test files are named `test/audit-1203.<area>.test.ts` so the whole audit can be found and run with one glob.
- Phases run one at a time and in order, each by a fresh subagent; the orchestrating session reruns every
  `it.fails` test itself and reads the cited lines before a finding is accepted.

## Findings so far

Each was rerun by the orchestrating session and its cited lines read. Detail is in the phase file.

| Id | Severity | Title | Where | Invariant |
| --- | --- | --- | --- | --- |
| AUD-T1-01 | high | A profile boot falls back to the org's STORED `github_token` (not repo-scoped, not short-lived) and writes it into the VM's boot script, where any member's agent can read it | `src/sandboxes/boot.ts:42-49`, `src/github-app/credential.ts:145-147` | 12 |
| AUD-T1-02 | medium (high while 01 is open) | The clone credential is on git's command line; `inspect` reads `ps` and Refresh returns `processes` unscrubbed to any member's cookie | `workers/sandbox/src/ops.ts:310,332,338`, `src/sandboxes/routes.ts:141` | 12 |
| AUD-T1-03 | low | The App token sent into the VM carries all 8 read permissions, is the cached token Trov's own reads use, lives up to an hour and is never revoked | `src/sandboxes/boot.ts:42`, `src/github-app/api.ts:141-147` | 12 in spirit |
| AUD-T1-04 | medium | Concurrent `sandbox_create` calls pass the plan cap by any number: the counted row is written only after the runner's create | `src/tools/sandboxes.ts:310` vs `:314`, `:327-333` | 13 |
| AUD-T1-05 | low | `drainBoots` has no gate: a pending boot still starts after the org's override is set to 0 | `src/sandboxes/boot.ts:19-52` | none (documented switch) |
| AUD-T1-06 | low | A `user:password@host` URL in a command is stored verbatim in `sandbox_events.subject`, which every member reads | `src/tools/sandboxes.ts:190-194,409,419` | 12 in spirit |

Phase 1 clean answers: the org boundary (ownedRow + the runner's `trov_org` label check on every op), the runner's
exposure (`workers_dev = false`, `preview_urls = false`, no routes), `org` / `actor` only from `ctx`, and the shell
quoting of every profile field.

## Suspects (not yet proven)

(none open; phase 1's unproven items are in the maybe list)

## Maybe list

Phase 1 (detail in `phase-1-sandboxes.md`, "Maybe"):
- M1: the bare-token scrub on the boot path is shape-only; misses `ghs_` tokens with `_`, `-` or `.` early, and old 40-hex PATs.
- M2: the `logs` op and `sandbox_logs` do not validate `session`, unlike `run_background`.
- M3: `list` and `inspect` read one page of 200 and ignore `nextCursor`; reconcile could mark live sandboxes gone.
- M4: the clone's reflog may keep the tokened URL on disk.
- M5: `snapshot` / profile `image` pass any snapshot name in Trov's Daytona account, past the `large` ceiling.
- M6: an agent can forge `boot.tsv` / `boot.done`, producing boot events attributed to the sandbox's creator.
- M7: a sandbox deleted on purpose whose Daytona delete later fails stays orphaned.
- M8: two concurrent creates can take the same name (no unique index); same org only.

## Needs the range

Phase 1 (detail in `phase-1-sandboxes.md`, "Needs the range"):
- R1: `ps`, `/proc/<pid>/fd/255` and `/proc/*/environ` in a real sandbox during a boot.
- R2: grep `.git` and `~/.trov` for the token after a boot.
- R3: any ambient Daytona credential or metadata endpoint inside a sandbox (would break the label boundary).
- R4: Daytona list: server-side label filter, maximum `limit`, which states are listed.
- R5: Daytona toolbox proxy handling of `..%2F` in session and command-id segments.
- R6: the Daytona account's egress policy, quota (the real bound on AUD-T1-04) and selectable snapshots.
- R7: Daytona's handling of `envs` on execute and odd env names at create.
- R8: current GitHub installation-token shape against the scrub regex; whether the image's git redacts URL credentials in errors.
- R9: whether the `signed: false` preview token expires; whether auto-stop 0 really never stops; whether a busy CPU counts as activity.
- R10: the Cloudflare dashboard for `trov-sandbox`: no hand-added route or domain; what Workers Logs keep.

## Facts for the owner with no test (phase 1, section 6)

- No rate limit on any `sandbox_*` tool, no egress setting, `sandbox_members_act` is UI-only, `signed: false`
  returns a standing preview token.
- `auto_stop_minutes: 0` plus an org being switched off, canceled or deleted leaves a VM running with no handle in
  Trov. No flip test: the fix is a design choice.

## What's next

Phase 2.
