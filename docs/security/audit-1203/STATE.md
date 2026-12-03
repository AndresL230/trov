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
| 1 | Sandboxes | in progress (subagent) | `phase-1-sandboxes.md` |
| 2 | MCP org resolution and OAuth | not started | |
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

(none yet)

## Suspects (not yet proven)

(none yet)

## Maybe list

(none yet)

## Needs the range

(none yet)

## What's next

Phase 1.
