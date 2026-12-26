# The demo: `/demo/`

Anyone can look around the real app at `/demo/`, with an example organization and no account. Code: `web/src/demo.ts`
(what every page load carries), `demo-run.ts` (its chunk: the bar, the links), `demo-respond.ts` (the answers),
`demo-dates.ts` (the clock), `demo-verdicts.ts` (Review's verdicts), `web/src/demo-data/` and `web/public/demo/files/` (the recording), `scripts/demo/` (what
writes it). Tests: `test/demo.respond.test.ts`, `test/demo.verdicts.test.ts`, `test/demo.snapshot.test.ts`, and `/demo` in `test/spa-shell.test.ts`.

## What it is, and is not

The app and its data are entirely in the browser. The Worker serves the app shell at `/demo` and `/demo/` (`isDemoPath`, `src/index.ts`),
the same for everyone and `noindex`, and nothing else: no session, no auth class, no D1, no model, no API request. The
rest is static files from the assets binding, so heavy traffic costs one shell per visit and there is nothing to abuse.

- `demo` is a reserved slug (`DEMO_SLUG`, `shared/orgs.ts`), so no organization can be behind the address.
- A visitor who is signed in gets the same demo. Their session is never read.
- `api.ts` has one sender, `call`. With a `DemoSource` set (`setDemoSource`, before anything can ask for something), it
  answers reads from the recording and Review's verdicts in memory (Verdicts, below), and refuses every other write with `PreviewBlocked`, the state preview's refusal, in the demo's
  words. `tenantHref` answers a static file, or `data:,` for bytes the recording does not have. `/api/instance` is not
  asked either: the build's own answer is used.
- Nothing is kept: `persist` writes only the theme (shared with the site), and the last organization, the return after
  sign-in and the setup's note are neither read nor written.
- One thing does leave the browser: on trov.dev the visit is counted in PostHog (`startCounting("demo")`, `web-ui.md` › Site
  analytics), with the name of each screen opened and a press of **Sign up**. Never what was typed, searched or clicked
  besides. A self-hosted copy's demo sends nothing.
- A new request must go through `api.ts`. A `fetch` of its own would reach the Worker from the demo.

## How a request is matched

`demoKey` drops `/api/o/demo`, drops what belongs to the viewer (`tz`, `refresh`), and sorts the query. Then, in order:

1. **A filter that runs here**, over the whole list: `/feed`, `/tickets`, `/search`, `/search/quick`, Ask's thread
   search, a project's Add dialog, and `POST /ask/peek` (a read sent as a POST). They follow the Worker's rules
   (`get_feed`, `list_tickets`); search is plain word-prefix matching over one index, not FTS5.
2. **The exact key**, from `core.json` or from the part that `@index` names (loaded then, once).
3. **The same path without its query**, so a new parameter still draws the screen.
4. **A 404** `{ "error": "not_found" }`, which every screen already shows as "not found". It never asks whether the
   organization is still yours.

The Repo screen's app scopes are kept as what they change in the whole repository's answer (`$like`, `$set`).

## Dates

The recording is moved to now when a part is loaded, on its text, before it is parsed.

- **An instant** (`2026-12-22T23:16:05Z`) moves by the exact time since the recording. The seed is written against the
  clock, so this gives what a fresh seed would. By whole days alone, a page opened in the morning would show everything
  a day old, health readings stale and every hold run out.
- **A date** (`2026-12-25`, "Dec 25", "Nov 19 – Dec 18") moves by whole calendar days, to the visitor's own today.
  Day counts (Home's and the Feed's bars) are recorded in a time zone where it is about 6 pm (`@day`), so "Today" is a
  full day whenever the build runs. Ask's Today / This week groups are worked out on the visitor's clock.

A clock reading stored as a number would not move, so the check refuses one. A slug that ends in a date keeps it.

## The people

The recording is the dev seed's `team` scenario (Mossgrove, `local-dev.md`) with its agent links and Docs Library
layers. The seed's handles read like real GitHub logins, so `scripts/demo/people.mjs` swaps them for first names before
anything is written. The viewer is Anya, an ordinary **member**: every working screen shows, and what only an admin
reads (integrations, hosting keys, invitations and their addresses, unmatched logins, the mail log) is never recorded.
Home's Getting started is recorded finished and closed, whatever the seed says (`build.mjs`); Help opens it.
Joel owns the organization. Nobody is a superadmin, `#platform` opens Home, and Settings has no Delete account.

## What must not be in it

`scripts/demo/check.mjs` runs before the build writes, and again over the committed files in the tests: no address
outside the example domains, nothing shaped like a token or a key, no seed handle, no real person's or organization's
name, no address of the recording machine, no third party's picture.

It reads text, not pixels: **look at every picture** in `web/public/demo/files/` before committing it. The seed's
`railway-build-log.png` names a real organization, so the demo has its own copy (`scripts/demo/railway-build-log.png`).

## Verdicts

Approving an agent's change is the product's main idea, so it works here. Promote and Reject on a doc change, Approve all
and Reject all on an import, Ratify and Reject on a decision: `isDemoVerdict` (`demo.ts`) names the routes, `api.ts` lets
them through, and `demo-verdicts.ts` changes the recording **in memory**. Every read after it agrees: the queue, the
page and its versions, the spaces, the Library's list, search, Ask's chips, the sidebar's and Home's counts. A reload puts
it all back; nothing is stored or sent. After a Promote the toast offers **See the live page** (the demo only).

A page's links are not rebuilt, because no recorded change adds or removes one; a test says so if a new recording does.
Prompts, artifacts and Unplaced are still refused. A new screen that shows whether a page is approved must be added to
`demo-verdicts.ts`, or it keeps the old answer.

The bar's **Approve an agent's change** opens Review. It goes once it is used or a verdict is given. On a phone it takes the
place of "Example data" and the way back until then.

## Writes, links and signing up

Any other write is refused. A refused write says "This is a demo, so nothing is saved." with **Sign up**. A write the app makes by itself (Ask
keeping an unsent question, `demoQuiet`) is refused without a word. A question to Ask says that Trov does not answer
here. Sign out goes to the site; linking an account is refused, and so is the tour, whose Help row and search entry are
not drawn (`demoAct`).

`linkVerdict` stops a click that would leave for something made up (a pull request, a deploy, a Figma file) or for a
route that needs an account, and says so. `window.open` is held to the same rule. Links in the Guide, What's new and the
site, and links to Trov's own repository, work.

The bar stands outside the mount, so no paint touches it. Inside `#app`, `--vh` and `--dvh` are a hundredth of the bar
shorter (`:root[data-demo]`, `trov.css`), which fits the whole app under it. **Sign up** is `/?start=free`: the site's Get started dialog on the Free
plan. Someone signed in lands in their own app there.

On a self-hosted copy `/demo/` works the same. Its landing, and so the link to the demo, does not show there; the bar
names that copy's own host, and its button says Sign in.

## Rebuilding the recording

```sh
pnpm run demo:build                      # a few minutes: seed, record, check, write
pnpm run demo:build --state .demo-state  # keep the seeded state there and reuse it (30 seconds the second time)
```

It needs no `.dev.vars`, no network and no built web app: a throwaway local D1, `wrangler dev` on `:8793` (`--port`),
made-up secrets. Commit what it writes to `web/src/demo-data/` and `web/public/demo/files/`. For what ships, record
without `--state`, or from a state seeded just before: the newest things in it are as old as the time between the two.

Rebuild it when:

- **an answer's shape changes** and a screen needs the new field: until then the demo draws the old shape with the new
  code. This is the one that breaks silently, so do it in the same PR;
- **a screen makes a new read**: add it to `scripts/demo/build.mjs`, or it is a 404 in the demo;
- **a route is renamed or removed**: `test/demo.snapshot.test.ts` fails and names it;
- the seed's `team` scenario gets better content.

To see what a screen asked for and did not get, `createDemoResponder` keeps `misses`. The size is capped by a test:
`core.json` (what the first screen loads) is about 45 KB gzipped, everything about 1.5 MB raw.
