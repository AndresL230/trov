# Local development: a seeded app, named scenarios, signing in as anyone

How to get a working local Trov with realistic data, switch between the states a feature has to handle, and act as
any person — without OAuth, a network, or hand-made rows. Code: `scripts/seed-dev.mjs` (`pnpm run seed`),
`scripts/seed/scenarios.mjs` (the scenarios), `scripts/seed/team-rich.mjs` + `team-content.mjs` (the team's rich
layer), `scripts/dev/ensure-seeded.mjs` (run by `pnpm run dev`), `scripts/dev/as.mjs` and `src/auth/dev-signin.ts`
(signing in as someone). Test: `test/seed-scenarios.test.ts`.

**The test seed is a different thing.** `scripts/seed/reset.mjs` is the canonical TEST seed: the harness runs it before
every test and the suites assert on its rows. Nothing here changes what it produces; the scenarios write their own rows
on top of the same tables.

## One command

```sh
pnpm run dev          # build the web app, then: .dev.vars if missing, local migrations, seed an EMPTY local D1, wrangler dev
pnpm run dev:seeded   # the same, but always reseeds every scenario first
```

`pnpm run dev` runs `scripts/dev/ensure-seeded.mjs` before `wrangler dev`:

1. **`.dev.vars`** — when it is missing: copied from the main checkout's (in a git worktree), else written from
   `.dev.vars.example` with a random `COOKIE_SECRET` and `TROV_KEK` and `DEV_LOGIN=AndresL230`. Never overwritten.
2. **The local migrations** — `wrangler d1 migrations apply DB --local`.
3. **The seed** — every scenario, when the local D1 has no organization members yet.

**Worktrees.** Each git worktree has its OWN `.wrangler/state` (so its own empty D1). That is why the seed runs on the
first `pnpm run dev` of a worktree: a fresh worktree opens to a populated My Work, Feed, Tickets, Roadmap, Docs, Review
and Repo with nothing else to do. To reuse another checkout's data instead, copy its `.wrangler/state` over before
starting (the AI build's preview server does this: `cp -r <other>/.wrangler/state .wrangler/`).

Open `http://localhost:8787/saplinglearn/` (the `team` scenario). `DEV_LOGIN` signs every request in as that person
— on a loopback http origin (`http://localhost:*`, `http://127.0.0.1:*`) and with no live Stripe key in `.dev.vars`,
the rule below; anywhere else the variable signs nobody in.

## The scenarios

Each scenario is a complete organization of its own, rewritten whole on every load (all of the org's rows go first —
every table with an `org_id` column, children first, read from the live schema — then it is written again, stamped
against the clock, so every screen reads current). Other orgs, your sessions and anything you created elsewhere are
kept.

| Scenario | Org (`/slug/`) | What it is | Sign in as |
| --- | --- | --- | --- |
| `team` | SaplingLearn `/saplinglearn/` | A busy small team building Sapling (an ed-tech study app): the canonical dev fixtures (`fixtures/dev/*.json`), the RICH LAYER (`team-rich.mjs`: 73 more tickets in every status with comments, links and sub-tickets; four sprints — done, late, current, planned — and the fixture sprints dated against today (`CANONICAL_SPRINT_DATES` / `datedRoadmap`: sprint 3 done, so 7002 "Gradebook export rework" is the ONE late sprint; every dev seed that loads `fixtures/dev/roadmap.json` dates it the same way, the e2e seed's base included, while the fixture file keeps the absolute dates the test seed pins); ten handoffs pending / claimed / expired; 41 feed entries over six weeks in every kind; seven docs with history and staged proposals; decisions, Unplaced items, prompts, artifacts; twelve weeks of repository activity — pushes, PRs, reviews, CI runs, deploys on staging and production, fresh health, hourly usage, product metrics, coverage, releases), then the AI SHOWCASE (`ai-showcase.mjs`: the brief, repo state, Trov's digests, Sift, the AI cards, Ask threads), then PROJECTS (`projects.mjs`: the prototype's five — Hosting providers with four of Andres's Ask threads and a Files pin (the showcase's railway-build-log.png uploaded into it, the org's; only when the seed has that image), Teacher dashboard pilot with two threads (Mei Lin's, shared with the org and Can continue for her editors, and Andres's own), Gradebook export rework with Jose's thread (shared with the org), Exam week incident (private, with Andres's own thread), Streak features (archived)). **Every org-keyed table has rows here.** | `AndresL230` (owner), `Jose-Gael-Cruz-Lopez` (admin), `meilin`, `sanaok`, `priya-n`, `omar-h` (members) |
| `empty` | Day One Labs `/dayone/` | Created two hours ago; nothing in it — every empty state and the setup checklist. | `robin-vale` (owner) |
| `free-at-cap` | Pinecone Tutoring `/pinecone/` | On Free with EVERY limit reached: seats (2 members + a pending invite), 1 repository, 2 environments, 30 tags, 250 MB of artifacts (the bytes are not stored locally — the library counts them; opening one fails), 5 agent connections, this month's summaries / AI runs / Sift checks / Ask questions. | `kai-moreno` (owner), `lena-fox` (member) |
| `pro` | Northwind Academy `/northwind/` | On Pro, well inside its limits; a little work of its own. Sana is an admin here AND a member of SaplingLearn — a person in two orgs. | `amara-osei` (owner), `sanaok` (admin), `theo-lind`, `jun-park` (members) |
| `hosting` | Fernhill Labs `/fernhill/` | Three environments whose parts are in every connection state: Vercel installed (connected), Fly.io token (connected), Render (error: the token was refused), Railway (not connected, two leftover project tokens), Netlify (revoked on Netlify's side), Cloudflare (connected, last good reading three days ago). | `ines-garcia` (owner), `AndresL230` (admin) |

```sh
pnpm run seed                              # every scenario
pnpm run seed --scenario hosting        # just one (or several: team,pro)
pnpm run seed --reset                   # wipe every data table first (the canonical reset), then every scenario
pnpm run seed --list                    # the scenarios and who to sign in as
pnpm run seed --server http://localhost:8787   # see Ask chips below
```

**With or without `--reset`, on any local D1.** A scenario writes everything it depends on (its org, its people, the
global rows it names), so the plain `pnpm run seed` loads on a freshly migrated D1 too — one that holds SaplingLearn's
org row alone (`test/seed-scenarios.test.ts` › "a freshly migrated D1"). Acme (`org_b`, the test seed's empty
neighbour) and its Platform demo rows (an owner, a little usage, the admin trail; `platform-dev.mjs`) are the reset's:
only `--reset` writes them. `pnpm run dev` passes `--reset` when the local D1 has no members yet.

**Ask chips.** The showcase stores each item an Ask answer cites as the RUNNING server's RefView (`POST
/ask/peek`). `pnpm run seed` asks the dev server at `:8787` (or `--server`) and uses it when it answers; when nothing
answers (the seed `pnpm run dev` runs before `wrangler dev` starts), the answers keep their words without chips — run
`pnpm run seed --scenario team` once the server is up to get them.

**Health readings go stale.** Repo › Overview treats a health reading older than 30 minutes as stale, by design. The
seed writes fresh ones; after half an hour, `pnpm run seed --scenario team` makes them fresh again.

**Credentials are placeholders.** Every stored hosting credential is a ciphertext that decrypts to nothing, every
MCP / OAuth token row a hash no token produces. Poll now and Test connection fail locally; that is expected.

## The 10-17 staging epic in one account

`node scripts/seed/sapling-1017.mjs` loads everything the epic added into SaplingLearn, for AndresL230: the team
scenario, the agent links (`agent-links.mjs`), then its own layer — the Docs Library filed into seven spaces (the team's
pages in a tree five levels deep, history, tags, links and backlinks, an archived page and space, a finished and a partial
import, changes waiting in Review) and Ask conversations teammates shared with him. Where `docs-library.mjs` and
`ask-sharing.mjs` write `test-` orgs and people for the browser tests, this one is what a real team would see; it ends
with a check list. `--layer` reruns only its own layer; `--check` only the checks.

## Layers on a server you already have

The rich layer and the AI showcase also run ALONE, on top of whatever SaplingLearn holds — the shared preview server
of the AI build, for instance. Both are idempotent and own fixed id blocks (the header of each lists them):

```sh
cd ~/Projects/trov-preview-ai                          # the folder the running wrangler dev serves
node <this repo>/scripts/seed/team-rich.mjs            # the rich layer (or scripts/seed/team-rich.mjs once that checkout has it)
node <this repo>/scripts/seed/ai-showcase.mjs --server http://localhost:8790   # then the AI rows, so they talk about it
```

What Trov wrote (the brief, the repo state, the themes, the Roadmap's notes, drift and suggestions, the AI cards)
shows only with an `ANTHROPIC_API_KEY` in `.dev.vars` — the AI read rule (`ai.md` › The read rule: no key reads
exactly like the org's switch off). Any value shows the seeded rows; the AI pass will try it, and a fake one only
fails its calls quietly. Trov's feed entries and Sift's ratings show either way.

`team-rich.mjs` replaces SaplingLearn's environments, parts and deploys — the rows `scripts/seed/repo-setups.mjs` (the
repo-setups e2e fixtures) writes for it; whichever runs last wins. Both print a per-surface check list.

## Signing in as someone else

```sh
pnpm run dev:as meilin                  # prints http://localhost:8787/auth/dev/as?handle=meilin — open it
pnpm run dev:as sanaok --org northwind  # straight into one of their orgs
pnpm run dev:as                            # everyone in the local D1, by org and role
```

Or open `http://localhost:8787/auth/dev/as` and pick. The route makes an ORDINARY session (`createSession`, the
session cookie) for that person — not an auth class of its own (CLAUDE.md invariant 8) — and a session cookie now wins
over `DEV_LOGIN` (`sessionGate`, `resolvePrincipalOrDev`), so the browser stays that person until `/auth/dev/out`,
which drops the session and goes back to `DEV_LOGIN`'s. In production (no `DEV_LOGIN`) nothing changes.

It is honoured only when ALL of these hold (`devSignInAllowed`):

- `DEV_LOGIN` is set (the local-only `.dev.vars` value);
- the request came to a LOOPBACK http origin — `http://localhost:*` or `http://127.0.0.1:*`, what `wrangler dev`
  serves on (`src/platform/loopback.ts`, the rule of `LOCAL_UPSTREAM` and `LOCAL_AI_PREVIEW`); `http://[::1]` is not
  one, and neither is this machine's LAN address (a phone on the same network is not signed in);
- the Worker holds no live Stripe key (`holdsLiveKey`).

**`DEV_LOGIN` itself is held to the same three conditions** (`devLogin`, `src/auth/dev-signin.ts`; the audit's
AUD-T2-01). It is the one function that turns the variable into a person, asked at all four places that sign a
request in without a cookie: the session gate and `resolvePrincipalOrDev` (through `devLoginContext`, which
`src/routes.ts` mounts before the gate and which leaves the answer on `c.var.devLogin` — `src/auth/principal.ts`
never reads the variable, because the rule asks about the Stripe key and nothing `src/mcp.ts` reaches may import
`src/billing/`), the OAuth consent page (`consentSession`) and the site's `/` (`carriesSession`: app shell or
landing). So a Worker that holds `DEV_LOGIN` by mistake on a deployed origin, or beside a live Stripe key, signs
nobody in: a request with no session cookie is the gate's ordinary 401, gets no consent form and sees the landing
page. The dev sign-in routes then answer 401 to it like every other cookie route; their own bare 404 is what a
person with a REAL session gets off loopback or beside a live key.

## To attack it, use the range

`pnpm run dev` is for building: `DEV_LOGIN` signs every request in, so nothing here answers the way production does to
a stranger. To probe for a vulnerability, run a scanner or check a security fix, boot the security range instead
(`pnpm run sec:up`, `security-range.md`): the same seed with `DEV_LOGIN` blank, a persona on each side of every
boundary, and the sandbox tools on against a fake Daytona.

## Never remote

Every seed CLI refuses `--remote` before it calls wrangler, and every wrangler call it makes is `--local`;
`test/seed-scenarios.test.ts` reads their source and fails otherwise (and fails when the dev sign-in's guard is
weakened). Every person a scenario adds is made up, with an `example.com` address; the team's six are the canonical
seed's.

## Adding to it

- **A new table with an `org_id` column** must get rows in the `team` scenario — `test/seed-scenarios.test.ts` fails
  until it does (the same list as `ORG_TABLES`, `src/deletion/tables.ts`). Plumbing-like rows go in
  `plumbingStatements` (`team-rich.mjs`), content in `team-content.mjs`.
- **A feature that adds a STATE** adds its fixture: a new scenario in `scripts/seed/scenarios.mjs` (its own org: an
  `org_dev_*` id, a slug, made-up people with example.com addresses, a line in the table above and a test in
  `seed-scenarios.test.ts` that it holds its promise), or rows in the scenario that fits.
- **Dates are relative**: write "days ago" (`makeClock(now).days(n)`, negative = the future), never a fixed date.
- **Ids**: the team's rich layer owns 7000–7999 (tickets 7008–7080 carry the numbers 8–80; the projects layer's
  projects and pins are its 7900–7999); the AI showcase owns 9500–9599 and 9800–9899; the other scenarios use
  6100–6299. A rerun deletes and rewrites only what it owns.

## Not done yet

- The sample previews (`repo-sample.ts`, the Hosting sample preview, `shared/ai-fixtures.ts`) still carry their own
  data; feeding them from the scenarios' rows is left for later.
- Ask chips need the dev server running when the seed runs (above).
