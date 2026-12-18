# The security range

A disposable local Trov to attack: scanners, fuzzers, an AI agent probing for vulnerabilities, or a security fix that
has to be seen working before it ships. **Never point any of that at trov.dev or the preview.** Production holds real
organizations and the real Daytona key; a range holds nothing worth keeping and no credential that works anywhere else.

Code: `scripts/sec-range/` — `up.mjs` (`pnpm run sec:up`), `check.mjs` (`sec:check`), `down.mjs` (`sec:down`),
`personas.mjs` (who it signs in as and their rows), `fake-daytona.mjs` (what the runner talks to),
`daytona-bootstrap.sh` (a bare VM to a running range). Test: `test/sec-range.test.ts`.

## What it is

`pnpm run sec:up` starts three processes on loopback, with all state under `.sec-range/` (git-ignored):

| | Port | What |
|---|---|---|
| Trov | 8790 | `wrangler dev` on its own LOCAL D1 and R2 (`.sec-range/state`): migrations, `pnpm run seed --reset` (every scenario, `local-dev.md`), then the personas |
| trov-sandbox | 8791 | the runner (`workers/sandbox/`), reached through Trov's `SANDBOX` binding as in production |
| fake Daytona | 8792 | `fake-daytona.mjs`, in place of app.daytona.io and its usage API (the runner reads `DAYTONA_API_URL` and `DAYTONA_ANALYTICS_URL`) |

How it differs from `pnpm run dev`:

| | `pnpm run dev` | the range |
|---|---|---|
| `DEV_LOGIN` | a seeded person: every request is signed in | **blank**: no session is a 401, as in production; `/auth/dev/as` does not exist |
| Signing in | `pnpm run dev:as` | a real session row and a real `trov_mcp_` token per persona, in `.sec-range/stack.json` |
| Secrets | the developer's `.dev.vars` | every network secret blanked (the list `vitest.config.ts` blanks); `COOKIE_SECRET` and `TROV_KEK` random per boot |
| Sandboxes | no runner: no sandbox tool is listed | on, end to end, against the fake Daytona |
| `PUBLIC_ORIGIN` | production's | `https://range.trov.invalid` (below) |

## Commands

```sh
pnpm run sec:up                # boot and hold; Ctrl-C tears it down
pnpm run sec:up -- --detach    # boot and return
pnpm run sec:check             # the controls and oracles against the running range (exit 0 / 1 / 2)
pnpm run sec:down              # stop it and delete .sec-range/ (--keep: stop only, to read the logs)
pnpm run sec                   # boot, check, stop — the one-shot
```

`--port <n>` moves Trov (the runner is n+1, the fake Daytona n+2). A boot takes a few minutes: most of it is the seed.

## Personas

Source of truth: `scripts/sec-range/personas.mjs`. The victim is the `pro` scenario's org, Northwind Academy: on Pro, so
sandboxes are on.

| Persona | Handle | Why |
|---|---|---|
| `victim_owner` | `amara-osei` | owner of Northwind |
| `victim_admin` | `sanaok` | admin of Northwind and a member of SaplingLearn: a person in two orgs, one token for each |
| `victim_member` | `theo-lind` | member of Northwind |
| `outsider` | `sec-outsider` | owner of Rival Academy (`/rival/`): Pro, sandboxes on, shares nothing with Northwind |
| `rival_member` | `sec-rival` | member of Rival Academy |
| `removed` | `sec-removed` | was a member of Northwind: no membership, but a live session and a Northwind token left behind on purpose (the real removal deletes both; this is what tests the live-membership check) |
| `nobody` | `sec-nobody` | signed in, in no organization |
| `superadmin` | `sec-root` | a platform admin with no membership (invariant 9) |
| `free_owner` | `kai-moreno` | owner of Pinecone Tutoring, on Free: sandboxes not included |

Northwind holds a ticket, a handoff (both number 90), a doc (`sec-range-notes`) and a feed entry whose every text field
carries `CANARY_NORTHWIND_7f3a`. Rival Academy holds the same number and slug with `CANARY_RIVAL_c41d`. **The victim's
canary in a response to anyone outside Northwind is a finding**, whatever the status code. Each Pro org also has a
sandbox profile, `range-app`, that boots with no repository.

`.sec-range/stack.json` (mode 600) is what an attacker is handed: the URLs, the canaries, and per persona a `cookie`
(`session=…`, send it as the `Cookie` header) and its `tokens` (`Authorization: Bearer …` on `POST /mcp`).

```sh
curl -H "cookie: $(jq -r .personas.outsider.cookie .sec-range/stack.json)" http://127.0.0.1:8790/api/o/northwind/tickets
```

## The checks

`pnpm run sec:check` talks to the running range as its personas. A **control** proves the range works (the victim reads
its canary, MCP answers, a sandbox is created and run); a failing control is a broken range, exit 2. An **oracle** is a
boundary; a failing oracle is a finding, exit 1. Each read an oracle relies on has a control showing the victim DOES get
the canary from it, so an oracle never passes on a call that reads nothing. The report is `.sec-range/check.json`.

It is not the isolation matrix. `test/isolation.*.test.ts` walks every registered route and tool in-process and stays
the authority for coverage (`docs/history/canopy-multitenancy.md` §10.2). The checks cover what only a running stack shows:
production's auth path with no `DEV_LOGIN`, the two Workers over the binding, MCP over HTTP with bearer tokens, and
what Trov stores about a sandbox call (a failed command's output is checked for the call's own env value).

## Running it in a Daytona sandbox

```sh
git clone https://github.com/AndresL230/trov && cd trov && scripts/sec-range/daytona-bootstrap.sh
```

takes a bare Ubuntu VM to a running, checked range (Node 22, pnpm, the install, `sec:up -- --detach`, `sec:check`).
Use at least 4 GB of memory: two `wrangler dev` processes and the web build.

Everything listens on **127.0.0.1 only**, so the attacker runs INSIDE the VM (through Trov's own `sandbox_exec`, or a
shell there), not through a preview link. That is on purpose: a preview link would put the range, and the fake
Daytona's command runner behind it, on the internet.

## What it does not model

- **The fake Daytona is not a sandbox.** A "sandbox" is a folder under `.sec-range/sandboxes/<id>/home` and a command
  is a real `bash -c` as this user with `HOME` set there. Nothing separates one sandbox from another or from the
  machine, and a preview link is a plain loopback port. What a command can reach from inside a sandbox says nothing
  about Trov; the boundary under test is Trov's and the runner's — who may name a sandbox, and what Trov stores and
  shows about it. Run a range only on a disposable machine.
- **The runner's port (8791) is inside the trust boundary.** In production the runner has no public address; here
  `wrangler dev` gives it one on loopback. Calling `POST /op` there directly, with any `org`, is useful for testing the
  runner's own label check, but reaching it is not itself a finding.
- **No GitHub App and no GitHub.** A profile that names a private repository cannot mint a token here, so the token's
  path through a boot (`sandboxes.md` › Boot) is not exercised by Trov itself. Test it at the runner: call its `boot`
  op with a made-up tokened URL and look at what `boot_status`, `inspect` and the stored events show.
- **No model.** `ANTHROPIC_API_KEY` is blank, so the AI pass, Ask and summaries are off (`ai.md` › The read rule). A
  prompt-injection run needs a separate, capped key; passing one into a range is not wired yet.
- **`PUBLIC_ORIGIN` is `https://range.trov.invalid`.** A plain-http GET on the public host is redirected to https
  (`src/site.ts`), so the range's own address cannot be the public one, and it must not be production's: a link Trov
  builds (mail, an upload URL) must never lead an attacker's next request to trov.dev. To follow such a link, replace
  the origin with the range's.
- **No Stripe, no mail.** Billing is off; mail is `local` mode and goes nowhere.

## Rules

- Nothing real goes in a range: no real key, no production export, no real person's data.
- A range is never the place a credential is tried "to see if it works". Every credential in `stack.json` is minted
  for that boot.
- A confirmed finding becomes a test before its fix merges: a row in the isolation matrix, a case in the area's own
  suite, or an oracle in `check.mjs` when only a running stack shows it.
- A finding triaged as intended is written down where it is decided (the area's doc), not silenced in the check.

## Adding to it

- **A persona**: a line in `PERSONAS` and its rows in `secRangeStatements` (`personas.mjs`), a row in the table above,
  and an assertion in `test/sec-range.test.ts` that it is who it says. This layer owns ids 6300–6399.
- **An oracle**: in `check.mjs`, with a control beside it proving the same call returns the canary (or succeeds) for
  the persona who should have it.
- **A new call from the runner to Daytona** (`workers/sandbox/src/daytona.ts`) needs its answer in
  `fake-daytona.mjs`, or the range's sandbox tools stop working (`sec:check` says so: a broken control). **A new Daytona
  HOST** also needs its var pointed at the fake in `up.mjs`: left unset, the runner would ask the real one
  (`test/sec-range.test.ts` holds the list to `workers/sandbox/src/index.ts`).
