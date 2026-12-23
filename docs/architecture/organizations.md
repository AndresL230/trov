# Organizations — the operator's guide

For the person who runs a Trov deployment (the **superadmin**) and for an organization's **owner**. It
follows one organization from the day it is added to the day its team is working in it. The code behind
each step is named in brackets; the rules those modules obey are in `data-layer.md` and `abuse-limits.md`.

## Who is who

| | Scope | Becomes one by |
|---|---|---|
| **Superadmin** | the platform: the list of organizations, who owns each, suspension, usage, the audit trail | a row in `platform_admins` (0042_organizations seeds andres); another superadmin adds more in Platform › Admins & limits |
| **Operator** (self-hosted only) | a superadmin who may also change the instance's keys (§6d, §7): power over every organization's mail, GitHub App and sign-in | being matched by `TROV_ADMINS` in the Worker's config; Platform › Admins alone never makes one |
| **Owner** | one organization, everything in it | creating a Free organization (§1d) or one with a grant (§1b), signing up (their Sample workspace, §1e), accepting a superadmin's owner invitation, or being made one by another owner |
| **Admin** | one organization, everything but owners and the encryption key | an invitation "as admin", or a role change by an admin or owner |
| **Member** | one organization: reads and the everyday writes | an invitation "as member" |

A person is one account (GitHub or Google sign-in) and may belong to any number of organizations, with a
different role in each. Being a superadmin is **not** a membership: it grants nothing inside an organization. An
operator's key changes are the exception that reaches into every organization without one (§7), which is why only
the Worker's own config grants it.

## 1. The superadmin adds an organization and names its admin

Platform › Organizations › **Add organization** [`web/src/platform.ts`, `POST /api/platform/orgs`,
`src/platform/repo.ts` `createOrgWithAdmin`]. Platform lives at **`/platform/`**, a page outside every
organization — so a superadmin who belongs to none still reaches it; the org switcher's menu and the org
picker link to it.

An organization comes to exist in one of five ways: the superadmin creates it for someone (this section),
grants someone the right to create their own (§1b), someone buys Pro and sets theirs up with nobody at Trov
involved (§1c), someone signed in creates a Free one of their own (§1d), or a new person gets their Sample
workspace at sign-up (§1e).

Give the organization a name, a slug (its address: `/<slug>/`, not editable later; a name the app itself answers on — `api`, `feed`, `pricing`, … `RESERVED_ORG_SLUGS` — is refused), the **plan** it starts
on (Free, Pro or Enterprise — `plans.md`; Pro unless you pick another) and its first owner:

- **An existing person** (their Trov handle): they are the owner at once. If it is their first organization
  they get the welcome e-mail.
- **An e-mail address**: Trov mails "You have been made the owner of <org> on Trov" and records the
  outcome on the invitation (Platform shows `email sent` / `email not sent`). The person signs in with that
  address — GitHub's verified e-mail, or Google — and accepts.
- **A GitHub login**: no e-mail is sent (Trov knows a login, not an address). Tell them it is waiting; they
  see it when they sign in with that account.

The superadmin is **not** made a member. To rescue an organization whose owner left, open it in Platform and
use **Add another owner** [`POST /api/platform/orgs/:slug/admin`].

However it comes to exist, an organization is written by ONE function, `src/orgs/repo.ts` `createOrg`, in ONE
batch: the `orgs` row, its owner's membership, and every per-org row a working org reads — the `plan` row,
`notification_settings` and policy, both `org_counters`, the six starter tags (`starterTagStmts`, 0056) and the
Library's three starter spaces, Engineering / Product / Design (`starterSpaceStmts`, 0081; `docs-library.md`).

### 1b. …or grants someone an organization of their own

Platform › Access › **Grant an organization** [`web/src/platform-access.ts`, `POST /api/platform/grants`,
`src/plans/grants.ts`]: name the person — by Trov handle, GitHub login or e-mail, the same three ways — and
the plan (for Enterprise, its limits; optionally a note and an expiry). They do not need an account yet. An
e-mail grant is told by mail; for a GitHub login, tell them yourself.

When they sign in, the org picker says **You can set up an organization — <Plan>**. They choose its name
and slug and become its owner, on that plan, and land on the guided setup (§2) [`POST /api/orgs`]. One grant
makes one organization; until it is used you can **Revoke** it, and afterwards the Access tab shows which
organization it became.

A grant is the way anyone but a superadmin gets an organization on any plan but Free; a Free one needs no
grant (§1d). The per-person allowance that used to be set in Platform is gone.

### The organization's plan

Open the organization in Platform: its **Plan** section shows the plan, each limit and the seats in use.
**Change plan** sets the plan and, per organization, any of its limits [`PUT /api/platform/orgs/:slug/plan`].
The confirmation says what happens if the organization is over the new limits: nothing is removed and nobody
loses access; it cannot add more of that kind until it is back under. Everyone in the organization reads its
plan in Org settings › General; only you change it. The limits, what counts toward each and the seam for
billing: `plans.md`.

**Gift a plan** gives the organization a plan for free until a date: pick the plan (Pro or Enterprise),
optionally its seats, and 1 / 2 / 3 / 6 / 12 months or a date [`PUT …/plan { gift }`]. The confirmation says
what happens at the end: the organization moves to Free by itself, nothing is deleted, and anything over a
Free limit waits. The section then reads "Gifted until <date>" with **Extend** [`POST …/gift/extend`] and
**End now** [`POST …/gift/end`]; **Change plan** on a gifted organization clears the gift (the plan you set
there has no end). The organization's people see "Free until <date>, a gift from Trov…" on their Plan tile,
and its owner can start paying before then. It is not offered for an organization on a live subscription.
In Platform › Access, **Grant an organization** has an optional **Free for**: the organization that grant
becomes is free for that long from the day it is created. All of it: `plans.md` › Gifts.

### 1c. …or someone buys Pro

A person presses "Choose Pro" on the pricing page [`GET /billing/start`, `src/billing/routes.ts`], signs in
if they have not, chooses how many seats and pays on Stripe's page ($10 per seat per month; one seat is
fine), and comes back to a waiting room. Stripe's webhook gives them the same grant as §1b, made by `billing`
instead of a superadmin and carrying the seats paid for; they name the organization and own it. It appears
in Platform › Organizations as **paid**, with Stripe's status, its seats and a link to the customer in the
Stripe dashboard, and its owner manages payment in Org settings › General (Manage billing, Change seats).
The seats paid for are the seats it has; at the cap, Members offers its owner **Add a seat**. If the
subscription is cancelled, the organization moves to Free when the paid period ends — nothing is deleted.
You can still change its plan by hand — what that does is in `billing.md` › Decisions. The whole flow, the
events and the owner checklist: `billing.md`. Enterprise is never bought: it is §1 or §1b.

### 1d. …or someone creates a Free one

Anyone signed in (not a superadmin) can create a **Free** organization from the org picker or the switcher's
menu (the dialog asks for a name and a **handle** — the slug, checked for availability as it is typed:
`GET /api/orgs/slug-check`) — no grant, no payment [`POST /api/orgs`, `src/plans/free.ts`]: up to 3 people, 1 repository, 2
environments. A person can OWN one Free organization at a time (`DEFAULT_ORG_LIMIT = 1`, `shared/orgs.ts`).
Its owner upgrades it to Pro from Org settings › General (**Upgrade to Pro**, or the button Members shows at
the seat cap): a Stripe checkout for that organization, starting at one seat per member and pending
invitation. It appears in Platform as **free**; you can change its plan like any granted org's. What bounds
open creation: `abuse-limits.md`.

**The AI switch is asked here, for every way a person makes an organization** (Free, granted, paid). AI is on by
default, so the create dialog says so: one switch, on, with what Trov uses AI for, who is sent what it reads
(Anthropic, and TypeSafe AI to sort and check items) and where an admin changes it (`createAiRow` and
`CREATE_AI_NOTE`, `web/src/org-picker.ts`; the claims are the Privacy Policy's section 4, which it links where the
hosted terms apply). `POST /api/orgs` takes an optional boolean `ai`: absent is on (an older client), anything but a
boolean is 400 `invalid payload` and nothing is made or spent. `createOrg` writes `orgs.ai_automation` in the
statement that makes the org, so there is no moment with it on, and the `org.create` audit row's detail carries
`ai: false` when it was turned off (nothing when on). On a Trov with no Anthropic key (`GET /api/instance` › `ai`,
`runsAi`) the row is not shown and nothing is sent, so the org starts with the switch on: AI starts there if a key is
added later. An org a superadmin adds in Platform also starts on; its owner reads it in the guided setup's recap.

### 1e. …or every new person gets a Sample workspace

[`src/orgs/sample.ts`, its content `src/orgs/sample-content.ts`; 0087_sample_orgs; tests `test/sample-org.test.ts`]

The moment a person finishes onboarding (`POST /auth/onboard`, after their person and identity are written and
before an MCP client's pending authorize is taken — so the MCP consent screen has an org to offer), Trov makes them
an organization named **Sample workspace**, slug `sample-<handle>` (fixed up to a valid slug; a taken one gets a
short random suffix, once). They are its owner and only member. It is filled with made-up content — a small team
building **Habitloop**, a habit-tracking app (never Trov itself) — so they, and anyone reviewing the MCP connector
(who signs up through the MCP OAuth flow), can try every tool with nothing set up:

| What | Seeded |
|---|---|
| Library | 5 live pages over the starter Engineering / Product / Design spaces, two of them linked (`doc_links`), one with a second version in its history; starter tags |
| Decisions | 3 ADRs (two ratified, one draft), one about auth |
| Sprints and tickets | one done sprint and one active one; 12 tickets across every status, ALL assigned to the person (so the lane-scoped MCP writes work), 3 comments, one sub-ticket |
| Feed | 7 authored, live entries over the past two weeks, starter tags only — nothing staged, nothing in Unplaced |
| Handoff | one pending, from the person to themselves |
| Prompts | 2 published, one with `{{variables}}` |
| Roadmap | a Now / Next / Later narrative (version 1) |
| Repo dashboard | one made-up repository (`habitloop-example/habitloop`, primary), staging and production with one Vercel web part each, 6 deploys, 10 CI runs, pull requests opened / reviewed / merged, the branch heads — stored rows only |
| Counters | `ticket` and `handoff` moved past the seed, so the next ticket is `#13` |

**How it is made.** `createSampleOrg(p, handle)` goes through `createOrg` (owner, Free plan with source `granted`,
counters, starter tags and spaces, notification rows) and its content rides in `createOrg`'s `extra` — given the new
org's system tenant — so it is ONE batch: all of it or none. Every time is relative to the moment it is made. Every
author is the person themselves (tickets, memberships and the rest reference `persons(handle)`; there are no made-up
persons), and every handle it writes is in a `HANDLE_COLUMNS` column, so a rename carries it. **One per person**: a
second ask returns the one they own, and an `org.create_sample` audit row in the same batch refuses a racing second
(the pattern of the Free guard). **A failure never blocks sign-in**: it is logged (scrubbed) and onboarding finishes
without one.

**It does not end the first run.** A person whose only organization is their Sample workspace is still signing up
(`isFirstRun`, `web/src/org-picker.ts`): the profile card goes on to the organization card, "Step 2 of 3", with the
Sample workspace and *Create organization* on it. Someone who signed up from an MCP client's authorize link or a
purchase goes there first instead (`signInReturnPath`).

**Someone with only a Sample workspace is new on every later visit too** (`onlySample`, `web/src/org-picker.ts`; an
archived organization is not a place to work, so it does not count). `/` sends them to the picker, never into the
sample, even when the sample is what this browser opened last (`resolveLanding`, `web/src/org-context.ts`). The sample
still opens when it is asked for: its own path, the org they signed in from, or a link to a screen (`/#tickets`,
`isDeepLink` in `hash.ts`; Home and `#welcome` are not such links). The picker then greets them, says what Trov is (or
that they were invited, or that their payment went through), and lists invitations first, then *Create organization*
as the main button, then *Wait for an invitation*. The sample is not under "Your organizations": it is the last row,
**Look around with sample data**, with *Take the tour* (`tourStart`) and *Open it*. Anyone with a working
organization as well sees the ordinary page.

**Existing people** — anyone who signed up before it existed, or deleted theirs — get one from **Create sample
workspace** in the switcher's menu or on the org picker [`POST /api/orgs/sample`: 201 made, 200 the one they own]. No
backfill.

**The tour runs in it** (`web-ui.md` › The tour): four stops over this content, started only by `data-act="tourStart"`,
which opens the person's sample, or makes it by the same route, first. Its third stop needs the one DRAFT decision and its
second the newest feed entry, so keep both when changing `sample-content.ts`.

**What makes it different from any other Free org** (`orgs.sample = 1`):

- **It is not their Free org.** `OWNED_FREE` (`src/plans/free.ts`) skips it, so the person can still create their one
  Free organization (`plans.md` › Free).
- **No welcome mail** for it, and it does not count as their first join (`neverJoined`), so the welcome goes out for
  the first real org they create or join.
- **It is inert.** `ai_automation = 0` (no model is ever called for it), every `notification_policy` row is
  `enabled = 0`, and every background list skips it (`src/platform/jobs.ts`: `listActiveOrgIds` — the digest crons,
  the pre-warm, the AI pass, the doc-links backfill — `listEnvUnits`, `listRepoUnits`, `listPartUnits` and the
  per-repo webhook's `hookRepo`), as do the handoff expiry sweep (its handoff stays waiting) and the gift sweep. It
  has no GitHub App binding, no credential and no installation row, so nothing calls GitHub, a hosting provider or the
  mail sender for it.
- **It connects to nothing.** On a sample org every tenant route that could reach outside Trov — Sync GitHub, Poll now,
  Poll usage, connecting GitHub or a host, Test connection, storing a credential, adding a repository, Scan again,
  removing the image — answers 409 `{ error: "sample_org" }` and does nothing (`reachesOutside` in
  `src/orgs/sample.ts`, applied once after the tenant gate in `src/routes.ts`). Reads answer as usual.
- **Home says so**: one line at the top, a mark and "Delete this workspace anytime in Org settings."
  (`sampleNote`, `web/src/home.ts`). For a person with no working organization the line also offers *Create your
  organization* (the create dialog; `orgsCreateOpen` reads `GET /api/orgs` first when no screen has) and says when an
  invitation is waiting, with a link to the picker. `MyOrg.sample` and `OrgMeResponse.sample` carry the flag.

**Deleting it** is the ordinary Delete organization (§8): its owner, Org settings › General. Everything it seeded has
its `org_id`, so `ORG_TABLES` takes all of it; the person can make a new one afterwards.

## 2. The owner signs in, accepts, and lands on the guided setup

The mail links to the site root — never to a token; the invitation is matched to the person's
provider-verified address (or GitHub login) at sign-in [`src/orgs/repo.ts` `MINE`]. A person with no
organization, or none but their Sample workspace (§1e), lands on the **org picker**, which lists their invitations; **Accept** makes them a member
[`POST /api/invites/:id/accept`]. The invitation is read again IN the statement that adds the member: one
revoked, answered elsewhere, or whose organization was suspended since the picker showed it adds nobody and
writes no stamp or audit row (404 `not_found`; a suspended org's invitation stays pending for when it is lifted).
Pending invitations do not expire (each holds a seat until it is answered or revoked). The one place an
invitation's age matters is a self-hosted instance's sign-up allowlist: with `TROV_SIGNUP_ALLOW` set, an invitation
lets a NEW person create an account only while it is younger than `TROV_INVITE_MAX_AGE_DAYS` (default 14) and its
org is working and not a Sample workspace (`auth-identity-people.md` › Who may sign up); someone who already has an
account accepts it as above, whatever its age.

### The guided setup (`#welcome`)

Creating an organization (Free, granted or paid) and accepting an invitation both land on the **guided
setup** [`web/src/welcome.ts`, `welcome-actions.ts`; the landing targets are `createLanding` and
`acceptLanding` in `web/src/org-picker.ts`]: a full page without the sidebar, one step at a time, each
skippable, with Back, a step indicator and *Skip setup*.

| Who | Steps |
|---|---|
| an **owner** or **admin** | 1 connect a repository · 2 connect your coding agent · 3 invite your team · 4 done |
| a **member** | 1 connect your coding agent · 2 done |

- **It is a route, not server state.** `#welcome` is the first step; `#welcome/agent`, `/team` and `/done`
  the others, so a reload stays put. Nothing records that a person has seen it, and there is no migration.
  It is reopened from Home's Getting started (its first and agent steps), from Help › Guide and from
  quick search.
- **Every step's state is derived, never stored and never guessed** — from the reads Org settings already
  makes (repositories, the GitHub App's connection, members, invitations, the plan) and from the person's
  own agent: its first tool call (`GET /getting-started`) and its connections (`GET /auth/oauth-grants` — the ones that
  may use this organization or follow the repository — plus their MCP tokens for it: the two reads Settings › MCP
  access makes). A read that is out, or failed, is *not known yet*: the
  indicator keeps the step's number, and the closing step says so rather than "done" or "skipped". Drawing
  the page never calls GitHub; the repository list is Org settings' own read.
- **Step 1** is Repositories' flow in place: *Connect with GitHub*, then the installation's repositories to
  **Track**. A person with **no GitHub account linked** (they signed in with Google) is shown *Link your
  GitHub account first* instead — the connect route accepts GitHub's approval only from the GitHub identity
  linked to that Trov person (`wrong_account`, `github-app.md`). Where the App is not configured, or for a
  repository it cannot see, the by-name path in Org settings is one quiet link away. Once a repository is tracked, the
  step offers **Load your history** (`historyCard`): the existing Sync GitHub (`sync.md`), started from here, with its
  running, finished, partly finished and stopped states read from the same sync state. The tab drives the run, so the
  card says it carries on while the tab stays open. It is not offered where the sync cannot run: no GitHub credential,
  a Sample workspace, a member.
- **Step 2** shows the same commands and sign-in steps as Settings › MCP access [`web/src/mcp-connect.ts`]
  and a live line with three states (`agentPhase`): *Not connected yet*; *Connected, waiting for its first call*, with a
  prompt to paste (`FIRST_CALL_PROMPT`); and *Your agent is working*. **A connection is not the tick**: the step is done
  on the agent's first real tool call, though *Continue* becomes the main button once it is connected. In a Sample
  workspace, where getting-started has no steps, a connection is enough. Until the first call the page re-reads the
  person's connections and getting-started every 5 seconds while the tab is visible (and when it regains focus). A
  failed read is *not known yet*, never "not connected". It is per PERSON: every admin and member connects their own.
  The copy says a session is recorded only when the person asks for it, and holds for any client, with or without the
  Claude Code plugin.
- **Step 3** is Members' own invite form [`inviteSection`]: the same call, the same seat gate — at a Free
  organization's cap the same sentence and, for the owner, **Upgrade to Pro**. A one-person plan has no
  such step.
- **The last step** recaps what is done and what was skipped (each with the way back), tells an owner or admin
  whether **AI is on or off** for the organization, with a link to Org settings › AI (`aiRecap`: Org settings › AI's
  own read, *not known yet* while it is out or failed, no row without an Anthropic key, never shown to a member), says where the
  Feed, Docs, Tickets and Roadmap are, and opens My Work.
- **Coming back from GitHub.** Linking a GitHub account and connecting the App both leave the app, and the
  server returns them to Settings and to Org settings › Repositories. When they were started from the
  setup, a note in the browser's session storage brings that one return back to step 1 instead
  [`welcomeReturnHash`]; what GitHub answered is shown there.

What was skipped here is not lost: Home's Getting started lists it, below.

### Getting started on Home

The setup is one visit; what makes Trov useful takes longer (a first call, a first session, a first verdict). **Home
shows a person what they have not done yet** in a card between the search bar and the three lists
[`web/src/getting-started.ts`, composed by `home-view.ts` `homeStarted`], until the required steps are done or they
close it. It is the ONE such list: Org settings has none (its checklist went, 2026-12-23: it asked for an environment,
said nothing of an agent, and disagreed with the setup).

| Step | Who | Done when | Where its button leads |
|---|---|---|---|
| **Connect a repository** | owner, admin | one is tracked | the guided setup's first step |
| **Load its history** | owner, admin | a sync finished (`ok` or `partial`) | starts Sync GitHub (`syncStart`) |
| **Connect your coding agent** | everyone | a tool call of theirs reached THIS org | the guided setup's agent step |
| **Record a session** | everyone | their agent wrote a Feed entry here (not a handoff's own line) | copies "Record this session in Trov." |
| **Approve something in Review** | everyone | their first verdict here, an Unplaced item placed or discarded included | Review, or Unplaced when only that waits |
| **Invite your team** (optional) | owner, admin | someone else is in, or invited | Org settings › Members |

- **Derived per person and org, never ticked by hand.** `GET /getting-started` (`src/tools/getting-started.ts`, D1 only;
  the DTO, `gettingStartedProgress` and `gettingStartedShows` in `shared/getting-started-core.ts`) reads what Trov stores.
  Two columns of `memberships` hold the rest (0101_getting_started): the first verdict, and that the person closed it.
  A Sample workspace has no steps, nor an archived organization (read-only: it could not even be closed). What it
  reads must outlive retention: `pruneSyncRuns` keeps each org's newest finished run, and a recorded session also
  counts as a first call, since the meter keeps 400 days. A plan for one person is not asked to invite (`MyOrg.plan`).
- **One step is open**, the first still to do: why it matters and its button. Done ones are a check and a name; the
  rest are a line each, a button to their place whatever the order. A step that cannot be done says what it waits for
  (Load its history, until a repository is connected; with no way to read GitHub, that and where to fix it).
- **While a sync runs** the step shows its progress (`syncStepState`, `sync.ts`). `sync-actions.ts` moves only its words on a
  tick, repaints Home when the state changes, and the end of a run reads the list again.
- **A connected agent is not a used one**: `agentConnected` without the step is "Connected, waiting for its first call",
  with the sentence to say to it. While a call or a session is awaited the list asks again every 10 seconds, and when
  the tab comes back, on Home and visible only; an unchanged answer repaints nothing.
- **Not read, or failed: nothing is drawn** (no skeleton for something most people have finished with). The headline and
  status line wait for the read, landed or failed, and say "Setup: 2 of 5 done" while it shows and nothing else needs
  the person (`roadmap-my-work.md` › Home).
- **The end.** When the last required step is seen done on Home, the list rests a moment with every step ticked and folds
  away (at once under reduced motion), with one toast, "You're set up." Nothing is stored for that.
- **Closed** by its X, for that person in that org (`POST /getting-started/dismiss`). **Help › Getting started**
  and quick search (`gettingStartedOpen`) open it again; a finished one shows too, all ticked, until closed
  (`HomeUi.startedOpen`, this page load only). Focus stays with it: on its title when a step's button goes, on Home's
  headline when the list does.
- The demo's recording answers it closed and finished (`demo.md`). Tests: `test/getting-started.test.ts` (the read),
  `test/render.getting-started.test.ts` (the list, the status line).

An **environment** is not a step: Org settings › Environments says what one is for and offers *Add environment* (a key
such as `staging`, the branch it deploys from, its web and API URLs; the Repo dashboard reports on each).

### Connecting a repository

Org settings › Repositories › **Connect with GitHub** [`github-app.md`, `GET /api/o/:slug/github/install`], or the
guided setup's first step. GitHub asks which account to install the Trov App on and which repositories it may read, then
returns to Repositories, which now lists them: **Track** the one the team ships from. The first is the primary; a bare
`#214` anywhere in the app resolves against it.

There is **no separate GitHub or token step**, on any Trov. Where the App is offered (`GithubAppStatusDTO.configured`)
GitHub is read through the installation (no token and no webhook) or a stored token, the fallback. Trov reads through the
installation with tokens GitHub issues for an hour at a time, and GitHub delivers events itself. Org settings ›
Integrations shows it as one row — the account, who connected it, *Test connection*, *Manage on GitHub*,
*Disconnect*. The other integrations are optional: Cloudflare analytics, and per environment the Railway token
and the app-metrics token; each is **write-only** — once saved only its last four characters are ever shown, to
anyone [`src/data/secrets.ts`, envelope-encrypted under the deployment's `TROV_KEK`]. On a Trov with NO App (a
self-hosted copy) a repository needs the token: once one is added without it, Getting started's Load its history says
so and leads to Integrations to set it.

**Who can connect it, and what can go wrong.** An admin or an owner, with the GitHub account linked to
their Trov account, which must be able to read at least one repository the installation covers: the
organization can then use exactly the repositories that person can read (all of them, for an owner of the
GitHub account). If a GitHub
organization's owner has to approve the App first, Repositories says the request is pending and nothing is
connected until they do. An organization connects one GitHub account at a time; several Trov organizations may
connect the same GitHub account, and track the same repository. *Disconnect* ends it in Trov and leaves the App installed on GitHub. If the App is
suspended or uninstalled on GitHub, or stops seeing a tracked repository, Org settings says so. Events are
captured for the **primary** repository only.

**By hand, instead** (a Trov with no App configured, or a repository the App cannot see) — Repositories ›
*Add a repository by name*, then in Integrations › *Manual connection* a GitHub token (fine-grained,
read-only: Metadata, Contents, Pull requests, Issues, Actions, Checks, Deployments, Commit statuses) and,
per repository, a webhook: each repository row shows its own delivery URL, `/webhook/github/<id>`, and a
webhook secret (*Set* generates one). In the repository's GitHub settings add a webhook to that URL with
that secret, content type JSON; pull requests, issues, pushes, reviews, deployments and deployment statuses,
checks, workflow runs, commit statuses, releases and tag creation are what Trov reads. *Check deliveries* reports
the last one received. Until it is set up, Sync GitHub and the 6-hourly reconcile still fill the dashboard from the
token.

Until a source is set up the Repo dashboard and *Poll now* say **Not connected** and link back to
Integrations; nothing is requested on the organization's behalf.

## 3. Inviting the team

Org settings › Members › **Invite someone** [`POST /api/o/:slug/invites`, `src/orgs/mail.ts`]:

- **By e-mail** (optionally with the person's name): Trov sends the invitation — it names the organization,
  the inviter and the role — and the pending row shows **Email sent** / **Email not sent** with the time and,
  on a failure, the provider's reason. **Resend email** sends it again. The person signs in with GitHub or Google;
  the invitation is matched to the address that provider verified.
- **By GitHub login**: no e-mail; the person sees the invitation the next time they sign in with that
  account.

An invitation takes a **seat** (a seat is a member or a pending invitation): Members shows "2 of 3 seats
used", and when none is free the form gives way to a sentence saying so — with, for the owner, **Add a seat**
(a paid Pro organization) or **Upgrade to Pro** (a Free one). A legacy Personal organization has no
invitations at all [`plans.md` › Seats].

An invitation is as **member** or **admin**; only the superadmin's invitation makes an owner. Pending
invitations can be revoked. A person joining their first organization gets a welcome e-mail that links
into it. Every organization's mail is sent from the platform's one address, under the sender **name** its
admin sets in Org settings › Notifications.

Each person may send 50 invitations (including resends) a day across all their organizations; the app says
when the limit turns over [`abuse-limits.md`].

## 4. What each role can do

| | Member | Admin | Owner |
|---|:-:|:-:|:-:|
| Read everything in the organization; file and work tickets, sprints, handoffs, docs proposals, artifacts, prompts | ✓ | ✓ | ✓ |
| Confirm staged content (promote a doc, ratify a decision) | ✓ | ✓ | ✓ |
| Connect Claude Code to this organization (their own tokens and connected apps) | ✓ | ✓ | ✓ |
| Invite and remove people; set roles (member / admin) and titles | | ✓ | ✓ |
| Repositories, environments, integrations (set / rotate / delete a credential) | | ✓ | ✓ |
| Sync GitHub, Poll now; map a GitHub login to a person; the e-mail digest policy, schedule and sender name; rewrite the plan over MCP | | ✓ | ✓ |
| Delete another person's prompt or artifact; rename the organization | | ✓ | ✓ |
| Turn the organization's AI on or off, and allow or stop Auto mode in Ask Trov (Org settings › AI, `ai.md`) | | ✓ | ✓ |
| Dismiss a suggestion Trov made, or press "Wrong?" on what it wrote; accept a suggestion whose kind is a member's call (an admin's kind needs admin+) | ✓ | ✓ | ✓ |
| Make or unmake an owner; rotate the organization's encryption key | | | ✓ |
| Export what the organization holds (§9); archive it (§5b); delete it (§8) | | | ✓ |

The last owner can neither leave nor be demoted. Removing a member ends their agents' reach into that
organization at once — their tokens for it are revoked, and every connected app of theirs stops being able to
act there (one that could act nowhere else is revoked) — and what they wrote stays. An Ask conversation they
shared with the organization stops being readable there (they could no longer stop sharing it; `ask.md` › Sharing
a conversation). A GitHub login an admin mapped to them (Unmatched logins) stops naming them on that organization's
Repo dashboard and releases — it reads as the bare login again, and names them once more if they rejoin (the mapping
is kept). An address that organization's admin typed for them stays on their row but no other organization's mail is
sent to it (`notifications.md` › Address). An agent acts as the
person whose connection it holds, in ONE of that person's organizations per call (`data-layer.md` § Bearer:
the connection's current organization, or the one that has the repository it is working in connected), and
may only write to tickets assigned to that person
[`src/tools/tickets-agent.ts`].

Tickets and handoffs are numbered **per organization**: a new organization's first ticket is `#1`. That
number is the id everywhere — the address bar, a link, an agent's tool call [`src/tools/tickets.ts`].

### Where an organization is administered

One place: **Org settings**, opened from the switcher at the top of the sidebar (`#org[/<tab>]`,
`web/src/org-settings.ts`). There is no separate Maintenance area any more.

| Tab | What it holds | Who sees it |
|---|---|---|
| Integrations | the GitHub App's connection (or, by hand, the token and webhook secrets) and every NON-hosting integration; the encryption key and the history of changes. No hosting credential (`cloudflare_analytics`, `railway`, `vercel`, `render`, `netlify`, `fly`, `aws`) and no app metrics token: one line links to Hosting (`onIntegrationsTab`, `web/src/integrations.ts`) | admin, owner |
| Hosting | each provider's connection — ONE card per provider (connect, test, rotate, disconnect, its leftover per-environment tokens and "Remove old tokens"), what uses it; Detected; one line per environment pointing to where its parts are set (Repositories › a repo › Apps) — `hosting-providers.md` › The screens | admin, owner |
| Repositories | Connect with GitHub; connected repositories, one primary; what the App can see to track; a by-hand repository's webhook URL; per repository (admins) its **Apps** page — suggestions, apps, their parts and deploy signals (`repo-apps.md` › Org settings › Repositories › a repo › Apps) | everyone (read), admin+ (write) |
| Environments | the environments the Repo dashboard reports on, in drift order: name, branch, URLs, health path. Not their parts (Repositories › a repo › Apps, `repo-apps.md`) | everyone (read), admin+ (write) |
| Members | the people directory; for admins also invitations, roles and titles, removal, and **Unmatched logins** — GitHub logins in captured activity to map to a person or discard [`web/src/identity.ts`] | everyone (read), admin+ (write) |
| Notifications | the e-mail digests: which exist and their default cadence, send hour, timezone and sender name, preview, test send, the outbox [`web/src/notifications.ts`] | admin, owner |
| AI | **Automation**: the switch every AI feature sits under, Sift and the PR / issue summaries included (`orgs.ai_automation`), and **Auto mode in Ask Trov** (`orgs.ai_chat_auto`, 0058 — off: every change Ask Trov proposes waits for the person to confirm it), and **GitHub lookups in Ask Trov** (`orgs.ai_chat_github`, 0076 — OFF by default for every org, existing and new: Ask Trov reads the connected repositories on GitHub only while it is on, and each person only where their own linked GitHub account can read; `ask.md` › GitHub) — with, under the switch, "This organization's Pro plan has ended, so Trov's AI is paused until it is renewed." and a Plan and billing link (Org settings › General) when the plan is canceled (`AiSettings.planEnded`); **Providers**: whether this Trov has each provider's key, Anthropic and TypeSafe AI (`AiSettings.keys`) — "Key set" as a plain fact, or a No key mark and what its absence stops; **This month**: all four AI allowances against the plan — Summaries (`ai_summaries`), Written by Trov (`ai_runs`), Sift (`jev_checks`) and Ask Trov (`ai_chat`, weighted units, per seat on Pro) — each with its resume date when used up and "unlimited" with no cap; and **What is sent** — one list per provider, To Anthropic and To TypeSafe AI (`AiSettings.sends`, which grows as features land — every line since the AI passages were approved on 2026-10-16; `AI_LEGAL_DRAFT` would hold it to summaries and Sift; `web-ui.md` › Legal pages), and what is never sent. TypeSafe AI's model is "Sift" on the screen [`web/src/org-ai.ts`, `GET`/`PUT /api/o/:slug/ai/settings`, cookie only, the changes audited `org.ai` / `org.ai_chat_auto` / `org.ai_chat_github` (`ai.md`)] | everyone (read), admin+ (the switches; a member sees On / Off as words) |
| General | the image; the name; the slug, read-only; the **Plan** — what it includes and the org's use of each limit [`web/src/org-plan.ts`]; for an owner, **Export data** (§9), Archive and **Delete organization** (§8) | everyone (read), admin+ (image, rename); nobody changes the plan here; owner (delete) |

General is a **bento** inside the tab's width (`.cnpy-org-gen` in `trov.css`, Settings' `.cnpy-tile`s on 12 columns; `generalTab` and `planBlock`), so its outer edges are the tab bar's and every other tab's: image + name is the tall tile on the left, Plan (name, billing, who changes it) and Slug the two short ones beside it, and the plan's **Limits** a tile across the page under them, three to a line. An owner has three more full rows at the end, Export data, Archive and Delete; a tile no rule places is a full row. A read-only member has no field to make the first tile tall, so the three sit in one row (`.cnpy-org-gen--read`). It folds by the room the TAB has (a container query, as Settings does): under 900px the limits go two to a line, under 760px image + name takes a row and Slug | Plan the next, under 520px one column in DOM order. No tab narrows its own blocks (`test/render.org-settings.test.ts` walks them); a control inside a tile keeps its own measure.

A person's own digest preferences stay in their Settings. The daily queue of things an agent could not
place is not administration: it is **Review › Unplaced** (`#review/unplaced`; the switch at the top of Review — the sidebar has no Unplaced row, and Review's badge counts both). Old links —
`#unplaced`, `#maintenance`, `#maintenance/identity`, `#maintenance/people` — still open the right place
[`web/src/hash.ts`]. Logins waiting to be matched are counted, for admins only, on the switcher, on its
Org settings row and on the Members tab.

Every tab is laid out the same way [`web/src/org-ui.ts`]: one lead sentence saying what is there and
what needs attention, with the tab's one primary action beside it; sections under an uppercase eyebrow;
rows that show a name, a status and one action, and open to the rest. Platform's tabs follow the same
rules.

### The organization's image

An organization shows one image beside its name — the sidebar switcher and its menu, the org picker, an
invitation, Platform. Without one the SPA draws the first letter of the name [`web/src/org-logo.ts`
`orgTile`]. Migration `0042_organizations.sql` (section 10); code `src/orgs/logo.ts`; tests `test/org-logo.test.ts`.

- **Who changes it**: an admin or an owner, in Org settings › General — the tile is the control, like the
  profile photo: Upload image / Change image, and Remove image over an uploaded one
  [`POST /api/o/:slug/logo`, `…/logo/remove`; cookie only; audited as `org.logo.set` / `org.logo.remove`].
  The image is checked exactly like a person's photo (PNG, JPEG, WebP or GIF — never SVG — confirmed by
  its bytes, at most 2 MB; the browser crops it to a square first) and each person may upload 20 a day
  [`abuse-limits.md`]. Everyone else sees the image and where it came from.
- **Where it is stored and served**: R2, content-addressed at `org-logos/<sha256>`, served by
  `GET /org-logo/<sha>` with the person photo's headers. The bytes go only when the organization is deleted
  (§8), and then only if no other organization shows the same image. It is person-level, not tenant-gated: an invitee
  and the superadmin see an organization's name without being members, so they see its image too. The
  browser never loads anything from GitHub.
- **The import from GitHub**: the avatar of the OWNER of the organization's primary repository (the user or
  organization in `owner/repo`), fetched by the Worker and stored like an upload. It runs when a repository
  is connected or made primary, when the GitHub App is connected and when the GitHub token is set or
  rotated (after the response), in the 6-hourly reconcile, and when an uploaded image is removed. It uses
  the organization's GitHub credential when it has one (its App installation's token, else its GitHub
  token) and asks unauthenticated otherwise — except in the reconcile, which asks nothing for an
  organization with neither.
- **The rule** [`importOrgLogo`]: **an uploaded image is never replaced by an import.** An import writes
  only when the organization has no image or its image was itself imported (so it follows a changed avatar,
  or a new primary repository's owner). Removing an upload re-enables the import, which is tried at once:
  the organization gets GitHub's image back if it has a repository, else the initial. An imported image has
  no Remove — upload one to replace it. Disconnecting the repository keeps the image already imported.
- **What the import will fetch**: `api.github.com/users/<owner>`, then that profile's `avatar_url` only if
  it is `https` on `avatars.githubusercontent.com`; no redirect is followed, each request times out after
  5 seconds, the answer must be an image of at most 2 MB by its bytes. Any failure changes nothing and is
  logged without the token. The token is never sent to the avatar host.

## 5. Suspension

Platform › the organization › **Suspend** [`POST /api/platform/orgs/:slug/suspend`]. From that moment, for
that organization only: every page and API route answers its members as if the organization did not exist
(404), every agent token and connected app stops working (401), webhook deliveries are refused, and the
background jobs and digests skip it — every statement that asks says so with the one fragment `orgLive`
(`src/data/suspension.ts`). **Nothing is deleted** and no other organization is affected.
**Unsuspend** restores all of it as it was. Members see "You don't have access to …" on the org picker.
Suspension is the superadmin's and hides the organization; **archiving** (§5b) is its owner's and keeps it
readable. They are independent columns, and a suspended organization answers 404 whatever its archive says.

## 5b. Archiving

Org settings › General › **Archive organization** [`POST /api/o/:slug/archive`, `src/orgs/archive.ts`]. The
**owner's** way to put an organization away without deleting it — a team that has finished, a project that is
over, a workspace nobody is in any more — and it is **reversible**: Org settings › General › **Restore**
[`POST …/restore`] clears it and the organization carries on where it left off. Nothing is deleted either way,
and no other organization is touched. The columns are `orgs.archived_at` / `archived_by` (0094_org_archive).

**Why an owner, not an admin.** Archiving stops the work of everyone in the organization and cuts off its
agents — the same reach as deleting it — and an admin can neither remove an owner nor manage billing. 403 for
an admin and a member, the tile is not shown to them, and both routes are **cookie only**, like every
confirm verb: an agent can never archive or restore an organization (invariant 2).

**What archived means.** Read-only, for everyone:

| | Archived | Suspended (§5) |
|---|---|---|
| Who does it | the organization's **owner** | the **superadmin** |
| Its members | read everything in it | 404: it is as if it did not exist |
| Writes | every one refused, 409 `archived` | nothing to write to |
| Its agents | a bearer call resolves no tenant (so no MCP write and no MCP read) | the same |
| Jobs, digests, webhook deliveries | skipped | skipped |
| Where it shows | out of the switcher, under **Archived** on the org picker | nowhere |
| Undone by | its owner, Restore | the superadmin, Unsuspend |

- **The read-only rule is one middleware** [`archiveGuard`, `src/routes.ts`, over
  `archivedWriteRefused` in `src/orgs/archive-guard.ts`]: under `/api/o/:slug`, every `POST` / `PUT` /
  `PATCH` / `DELETE` is 409 `{ error: "archived", message }`, whatever the route — so a route added later is
  refused by default. The three that pass are its owner's ways out: `POST /restore`, `POST /archive` (pressed
  again: the stamp that stands is the answer) and `POST /delete`, since an archived organization can still be
  deleted for good. It costs no query: the gate's own statement carries `archived_at` onto the context
  (`ctx.archivedAt`, `src/data/context.ts`).
- **Its agents are cut off where they resolve**, not at a route: `liveTenants` and a bearer
  `resolveTenantById` bind `orgActive` (`src/data/archive.ts` — not suspended AND not archived), so a token,
  an OAuth connection and a `repo`-following call find nothing in it, and nothing is read or written. A
  manual connection says so (`org_unavailable`), and a person whose ONE organization is archived reads at the
  MCP consent exactly like a person with none. A session resolves as before — that is what reading it rests
  on — and carries the stamp.
- **The same fragment covers the rest**: the background jobs and digests (`src/platform/jobs.ts`), the AI
  pass's batch results, an upload token's bytes, a webhook delivery (the per-repo hook reads as unknown, and
  the App's own delivery captures nothing into it), and invitations — a pending one is neither offered nor
  acceptable while it is archived, and comes back on Restore.
- **Billing is the one refusal**: an organization with a live subscription answers 409 `blocked` and nothing
  is stamped. An archived organization is read-only, so it must not go on being charged for what nobody can
  use; its owner cancels in Manage billing first. Archiving never cancels anything at Stripe — that is
  deletion's job (§8), which must.
- **What it does NOT change**: members, roles and invitations stay as they are; its plan, its seats and its
  Free-organization slot stay counted (a person still owns one Free organization at a time, archived or not);
  the GitHub App stays installed on GitHub; and a superadmin's view of it is unchanged apart from reading
  **Archived** as its status in Platform. Suspension wins over archiving wherever one word is shown.
- The audit trail records `org.archive` and `org.restore` under the owner's handle, in the organization's own
  rows. Pressing either twice writes one row, not two: the stamp's `UPDATE` is guarded and the audit row
  follows only the statement that wrote.
- Tests: `test/archive.org.test.ts` (the rule, the refusals, the reach, the jobs, invitations, Restore),
  `test/render.org-settings.test.ts` and `test/render.orgs.test.ts` (the tile, the banner, the switcher and
  the picker's Archived section).

## 6. Usage

Platform › **Usage** [`src/platform/usage.ts`, `org_usage_daily`]: per organization, API requests and MCP
tool calls by day, active people, what was created in the window (feed entries, tickets, doc versions,
sprints, prompts, handoffs, artifacts), e-mails sent, the most-called tools, and sizes now (rows per kind,
artifact bytes, tokens and connected apps) — and, when the deployment has an Anthropic key, AI runs (attempted,
failed, capped) and tokens, and when it has a TypeSafe AI key, Sift's checks and tokens, each on its own key
(`OrgUsage.ai`, `ai.md`). Platform › an organization shows the same for that one.
**Onboarding** [`ONBOARDING_SQL`, `PlatformUsageResponse.onboarding` (`UsageOnboarding`), `onboardingBlock`]: of the people
who signed up in the window (`persons.created_at`, whole UTC days as the rest of the tab), how many are now in an
organization, have a repository in one, have an agent that made a tool call, and have recorded a session. The headline is
the share whose agent recorded a session within 7 days of signing up. Counts of people only, never a handle.

- A Sample workspace (`orgs.sample = 1`) counts for no step; the system persons and deleted accounts (`deleted-…`) are
  not people here; a sign-up time SQLite cannot read is in no count. A rename keeps the person (`HANDLE_COLUMNS`).
- **The 7-day share is over the people whose 7 days have PASSED** (`within.passed`); the rest are `within.waiting` and in
  neither figure. With nobody past it the share is null and reads "—", so the 7-day window never has one: use 30 or 90.
- Each step is counted on its own, not as a subset of the one before: a person can record without a repository. Steps
  read what is there NOW, so someone who left their only organization is no longer in one, and an organization's
  deletion takes what was recorded in it.
- A tool call is `org_usage_daily`'s `mcp_tool:*`, kept by UTC day; everyone counted signed up inside the window, so the
  day is enough. A session is a Feed entry an agent wrote (`feed.origin = 'agent'`), as Home counts one, LESS the line a
  new handoff writes (`… left a handoff for …`), which is no session. Its time is exact, so the 7 days are to the
  instant. A recorded session that wrote no Feed entry (only a doc change) is not seen, so the figure is a floor.
- One statement in the usage batch: the meter and the Feed are read by their date index, everything else by key
  (`test/platform.usage.test.ts` holds the plan).

Requests are metered, not limited. What IS limited per organization — people, repositories, environments,
stored artifacts, agent connections per person — is its plan's (`plans.md`).

On trov.dev the tab ends with **Self-hosted copies** [`instancesBlock`, `GET /api/platform/instances`]: how many copies
were heard from in the last 7 and 30 days and ever, and the versions they run. Only copies whose operator set
`TROV_SHARE_INSTANCE` are counted, and each reports itself. It is a read of its own (`plat.instances`), so its failure is a
retry in that block and the usage above it stays. A self-hosted instance neither shows it nor asks for it.

## 6b. Support reports

Platform › **Support** [`web/src/platform-support.ts`, `GET /api/platform/support`]: the bug reports and
messages people send — signed in, from Report a bug and Request a feature in the sidebar's Help menu and Settings › Contact support;
signed out, from the site's Contact form — with a count of the open ones on the tab.
On trov.dev, a report a self-hosted copy forwarded shows "Self-hosted copy" as its sender and is not mailed.
Each of the others is also mailed to `SUPPORT_NOTIFY_EMAIL`; replying to that mail, or **Reply by email** on the report,
answers the person at their verified address (signed out: at the address they typed, which nobody
verified and which is labelled so). **Resolve** takes it off the open list; **Reopen** puts it
back. A report holds what its reporter wrote plus the screen, the organization's slug, the app version and
the browser — nothing read from the organization. All of it: `support.md`.

## 6c. Instance (self-hosted only)

Platform › **Instance** [`web/src/platform-instance.ts`, `GET /api/platform/instance`,
`src/platform/instance-status.ts`, `shared/instance-status-core.ts`]: a read-only view of a self-hosted
instance's setup. The tab is listed only when `GET /api/instance` says `selfHosted` (`platTabs`), last; a
`#platform/instance` link elsewhere opens Organizations. The route sits behind the Platform gate like every
other (cookie, superadmin, no Authorization header, 404 to anyone else) and answers 404 too when the deployment is
not self-hosted, so trov.dev's Platform is unchanged. It reads the Env only, no D1 and no network: on a self-hosted
instance that is the Env `withInstanceKeys` merged at the Worker's entry, so a key saved under Keys (6d) reads as
present there too.

It shows the public origin and where it came from, the sign-in providers, the sign-up policy with the
`TROV_SIGNUP_ALLOW` entries, the `TROV_ADMINS` entries and their count, the mail mode and sending address and
whether `RESEND_API_KEY` is present, where support mail goes, whether the AI key, the GitHub App and the
`SANDBOX` binding are present, the cron subrequest budget, whether `COOKIE_SECRET` and `TROV_KEK` are set, and whether
`TROV_SHARE_INSTANCE` and `TROV_SHARE_REPORTS` are on (`sharing`: what it tells trov.dev).
Decided: `TROV_ADMINS` and `TROV_SIGNUP_ALLOW` entries are shown as written, email addresses included. They are the
operator's config, not secrets; the route is superadmin-only, and a superadmin already sees every superadmin in
Admins. A secret is only ever present or not: no value, length or fingerprint leaves the Worker. Entries are split
on commas as written, not as `src/auth/` parses them, so the panel shows what the operator typed. States follow
the marks rules: the normal state and an optional feature that is off are plain words; a missing secret, no
provider, an unset origin, no `TROV_ADMINS` or Resend without its key carry a `kindMark` with a tooltip. With
`PUBLIC_ORIGIN` unset and the page opened on a `*.workers.dev` name (`origin.workersDev`), the origin row says to set
`PUBLIC_ORIGIN`, and the Worker logs the same once per isolate (`src/first-run.ts` `logWorkersDevOrigin`).

## 6d. Instance › Keys (self-hosted only; `src/platform/instance-keys.ts`, `web/src/platform-keys.ts`)

On a deployment with `TROV_SELF_HOSTED` a superadmin may paste the instance's optional Worker keys instead of
`wrangler secret put`: Anthropic, Resend (with `MAIL_FROM`), the GitHub App's four, and a sign-in provider's client id
and secret, so a second provider can be added after the first sign-in. `COOKIE_SECRET`, `TROV_KEK`, Stripe and
Daytona stay Worker secrets. Storage and precedence: `data-layer.md` › Instance keys and `env.md` › Keys saved in the
app.

**Who may write.** Every superadmin sees the list. Only a superadmin who is an OPERATOR, matched by `TROV_ADMINS` (the
Worker's own config) through an identity linked to them (a GitHub identity's bound account id, a Google `sub`, or a
provider-verified email; `src/auth/admins.ts` `isEnvAdminPerson`, the same rule as at sign-in), may save, clear or
re-encrypt; anyone else gets 403 `not_operator` and the panel is read-only with one line saying why. A superadmin
granted only in Platform › Admins is not an operator, and with `TROV_ADMINS` unset nobody writes here. A write also
needs a sign-in from the last 15 minutes (`INSTANCE_KEYS_FRESH_SIGNIN_MINUTES`; the session row's `created_at`,
`src/auth/session.ts` `sessionIssuedWithin`): 403 `sign_in_again`, and the panel says to sign out and in again. Why
both: a key decides where the instance's mail, GitHub App and sign-in go (§7).

Routes, under `/api/platform` and its gate (cookie only, superadmin only, 404 for anyone else), and the same 404 for a
superadmin too when the instance is not self-hosted (trov.dev): `GET /instance/keys` (per key: `source` `env` |
`stored` | `unreadable` | `none`, the stored row's last-4 `hint` (only for `stored`), `updated_at`, `updated_by`,
`rewrap` (stored under `TROV_KEK_PREVIOUS`); `available` false without a usable `TROV_KEK`; `mailModeVar`; `write`
`{ allowed, blocked }`; 503 `degraded` when the store cannot be read), `PUT /instance/keys/:group` (`{ values: { NAME:
"…" } }`, JSON only; an empty field keeps what is stored), `DELETE /instance/keys/:group` and `POST
/instance/keys/rewrap`. No route ever returns a value. A key's source is judged by whether it RESOLVES, read fresh
(the isolate cache skipped): `stored` only when its row opens; a row that opens with neither `TROV_KEK` nor
`TROV_KEK_PREVIOUS` is `unreadable`, is not used, and the panel marks it "Can't be read" with one line to paste it
again.

A save refuses a name the Worker sets (409 `set_in_cloudflare`: it would never be read), checks each value's shape
(`instanceKeyProblem`; the App's .pem must also sign a JWT) and answers 400 `invalid_key` naming the key and the rule,
never the value; 503 `secrets_unavailable` without `TROV_KEK`. A GitHub or Google sign-in pair (what was pasted, else
what resolves now; both halves present) is then checked with the provider (`src/auth/client-check.ts`): a dummy-code
exchange at its token endpoint must say the CODE is bad (GitHub `bad_verification_code`, Google `invalid_grant`). A
client error (`incorrect_client_credentials`, `invalid_client`) or a callback the client does not list
(`redirect_uri_mismatch`) is 400 `client_rejected`; a timeout (5 s), a network failure or any other answer is 502
`client_check_failed`. Nothing is saved in either case. This is a save route, not a render path (CLAUDE.md
invariant 7). A clear removes only stored rows and is refused (409 `last_sign_in_provider`) when the provider it clears
works now and no provider would afterwards, where "works" means both halves resolve (set by the Worker, or stored in
a row that opens); a provider that does not work, half-stored or unreadable, can always be cleared. Re-encrypt seals
every row still under `TROV_KEK_PREVIOUS` again under the current `TROV_KEK` (`rewrapInstanceKeys`; rows neither key
opens are left and named). Each change is one `org_admin_audit` row with no org (`instance.key.set` /
`instance.key.clear` / `instance.key.rewrap`, the group or `instance_keys` as target, the key names as detail; actor
and time; never a value or a hint), so it shows in Platform › Audit. Superadmins are exempt from the abuse limits, so
these routes take none.

## 7. What the superadmin can and cannot see

**Can:** every organization's name, slug, status, creation date and creator; the GitHub account its App
installation is on, if any; its owners; its members'
handles, names, roles and titles; its pending invitations (the address or login, and whether the e-mail
went out); the usage **counts and sizes** above; and the audit trail — who created the organization, added
or removed whom, changed a role, set or rotated which integration (never a value: at most a credential's
last four characters and key version); and the support reports people sent (§6b): their own words and
where they were when they wrote them.

**Cannot:** open an organization, or read any of its content — docs, tickets, feed, handoffs, prompts,
artifacts, the Repo dashboard, e-mail bodies — or any stored credential. The Platform routes read no tenant
content at all, and an organization's own routes answer a superadmin who is not a member exactly as they
answer a stranger: 404. To see inside an organization a superadmin has to be invited like anyone else — or
make themselves an owner through *Add another owner*, which is written to the audit trail under their name.

**On a self-hosted instance, an OPERATOR (a superadmin matched by `TROV_ADMINS`) can also set, replace and clear the
instance's optional keys** in Platform › Instance › Keys (6d). Write-only, so nobody reads a saved key back, but
replacing one is real power over every organization, and it shows only in Platform › Audit (`instance.key.*`, key
names only), never inside the organizations affected:
- the **mail** key and `MAIL_FROM`: every invitation, digest and notice then goes through a Resend account they
  control, whose dashboard shows each message's body, so digests' content is readable there;
- the **GitHub App** keys: with a webhook secret they know they can forge App webhook deliveries (installation,
  issue mirror, repo events) into any organization; with their own App's slug, id and key, every admin who clicks
  Connect afterwards installs THEIR App and gives it repository access;
- the **sign-in clients**: swapping one does not let another account become an existing person (identities are bound
  to the provider's account id), but it decides which OAuth app every sign-in goes through;
- the **Anthropic** key: AI calls are billed to and logged by the account it belongs to.
So an operator must be trusted like whoever holds the Cloudflare account, which can do all of this with `wrangler
secret put` anyway. That is why only `TROV_ADMINS` (the Worker's own config) grants it, on a sign-in from the last 15
minutes: a superadmin made in Platform › Admins sees the keys' state read-only. On trov.dev none of this exists.

**Can also delete** any organization, and any account but a superadmin's or their own (§8). Doing so shows
them what the owner or the person would see before deleting — counts, the organizations' names and slugs,
the guard rails — and nothing of the content; each deletion is recorded in the audit trail under their name.

## 8. Deleting an account or an organization

Self-serve, and irreversible (the owner's decision, 2026-10-12, which made CLAUDE.md invariant 11 name it).
Code: `src/deletion/` — `org.ts` (an organization), `person.ts` (an account), `tables.ts` (`ORG_TABLES`,
every table with an `org_id`), `r2.ts` (the bytes); `src/billing/cancel.ts` (Stripe); the words in
`shared/deletion-core.ts`; the screens in `web/src/deletion.ts` + `deletion-actions.ts`. Tests:
`test/deletion.org.test.ts`, `test/deletion.account.test.ts`, `test/deletion.platform.test.ts`,
`test/render.deletion.test.ts`.

Every way in is a **session-cookie route that refuses a request carrying an `Authorization` header**, and
nothing reachable from `src/mcp.ts` imports `src/deletion/` (`test/secrets.mcp.test.ts`): an agent can never
delete an account or an organization (invariant 2). Each is the SAME core whoever asks; the routes are thin.

| Who | Where | Route |
|---|---|---|
| anyone signed in, their own account | Settings › Delete account | `GET /auth/me/deletion` (what it would do), `POST /auth/me/delete { confirm: <handle> }` |
| an **owner**, their organization | Org settings › General › Delete organization | `GET /api/o/:slug/deletion`, `POST /api/o/:slug/delete { confirm: <slug> }` |
| a superadmin, any organization (no membership needed) | Platform › the organization › Delete… | `GET /api/platform/orgs/:slug/deletion`, `POST /api/platform/orgs/:slug/delete { confirm }` |
| a superadmin, any account but a superadmin's or their own | Platform › Admins › Accounts | `GET /api/platform/persons/:handle/deletion`, `POST /api/platform/persons/:handle/delete { confirm }` |

The confirmation is the one confirmation modal (`web/src/confirm.ts`) with the handle or the slug TYPED (case
and surrounding spaces aside; the server checks it too: 400 `confirm_mismatch`). It says what is deleted, what
is kept, which organizations go with an account, and what a paid plan means. A refusal is a sentence in it:
`blocked` (409, with the guard rails), `billing_failed` (502), `billing_unavailable` (503), `forbidden` (403).

**Why an owner, not an admin.** Deleting ends the organization for its owners too and cancels what it pays
for; an admin can neither remove an owner nor manage billing, so an admin cannot do the larger thing either
(403, and the tile is not shown to them).

**The order, for both.** (1) **Stripe** — every subscription that could still charge for what is going is
cancelled NOW (`DELETE /v1/subscriptions/:id`, Stripe's defaults: no proration credit, no final invoice — the
owner's policy is no refund for a period already started, except where the law requires, done by hand in
Stripe), and every open Checkout Session for it is expired, so nobody can pay for it afterwards. A Stripe
failure deletes NOTHING (502, "nothing was deleted"); a live subscription on a deployment with no Stripe keys
is refused (503). (2) **One D1 batch** with foreign keys deferred: all of it lands or none of it. (3) **R2**,
after the commit (`sweepR2`): an object is deleted only when no row anywhere — any org's, any person's — and no
unexpired upload token still points at its sha. A failure there leaves an orphaned object; never a row pointing
at bytes that are gone.

### Deleting an organization

Everything with its `org_id` goes (`ORG_TABLES`, children first; a test fails when a migration adds a table
with an `org_id` column that is not listed), then the global rows that point at it and the `orgs` row. A MANUAL
agent connection whose current organization this was, but which may also act in another, keeps working there
(its current organization moves to the one it was allowed first); any other connection into it goes, with its
tokens. Its members keep their accounts and their other organizations; a member left with none lands on the
org picker. A notification address this organization's admin typed for a member stays on the person's row, marked
as typed by an organization that is gone (`persons.email_set_by_org = ''`): no organization's mail goes to it —
their provider-verified address is used instead — until the person saves an address themself (`notifications.md` ›
Address). Its owner lands on the app with "The organization has been deleted." The slug is free again.

Deleting ONE PROJECT is not this: it is soft (its slug reserved) and takes the project's threads through Ask's thread
deletion — `src/deletion/projects.ts`, `projects.md` › Deleting. An account's deletion drops the person's project
memberships; a project they owned stays, under the tombstone.

### Deleting an account — the guard rails

The same for the person and for a superadmin; they protect the OTHER people (`accountDeletionPreview`):

| Code | When | The way past it |
|---|---|---|
| `last_owner` | the only owner of an organization other people are in | make one of them an owner (Org settings › Members; a superadmin: Add another owner), or delete the organization first |
| `billing_buyer` | the buyer of a subscription that still RENEWS for an organization that carries on — it would go on charging their card | cancel the plan (Org settings › General › Cancel plan: it then runs to the end of the period already paid and stops, so it no longer blocks), or ask Trov to move the billing; or delete the organization |
| `last_superadmin` | the platform's only superadmin, deleting themselves | make someone else a superadmin first |
| `superadmin` / `self` | Platform only: the account is a superadmin's, or the caller's own | that person deletes it in their own Settings |

An organization **nobody else is in** (the person is its only member, and its owner) is deleted WITH the
account, through the organization core; the confirmation names each one. Pending invitations do not count
as people. A plan **paid for but never set up** (an unused paid grant) has its subscription cancelled, and the
grant is revoked.

**Checked again where it is written.** The guard rails are read before Stripe is asked, which takes seconds; the
batches that delete check them again: the person's batch begins with two guard statements (another owner who
stepped down meanwhile — `last_owner`; another superadmin who went — `last_superadmin`), and an organization
going WITH the account is deleted only while the person is still its only member (`onlyMember`: someone who
joined meanwhile refuses it). A guard writes NULL into a NOT NULL column, which fails the statement and aborts
its batch whole; the route then answers 409 `blocked` with the guard rails as they are now. What Stripe already
ended stays ended, and an organization the account's deletion already deleted before the refusal stays deleted.

The account's own rows are deleted and every other column that holds the handle is rewritten, in one batch, to
a **tombstone** — `deleted-<10 random characters>` — through the same `HANDLE_COLUMNS` list a rename uses.
The `persons` row becomes that tombstone (name "Deleted user", no e-mail, photo, picture, role or
responsibilities, dates reset to the deletion): it stays only because content must point at a person row (a
ticket's requester is a foreign key). The tombstone is in no organization, so no screen lists it; the
`deleted-` prefix is reserved, so nobody can sign up as one and inherit its work. Signing in again with the
same GitHub or Google account finds no identity and no verified address, and starts a new, empty account; the
old handle is free.

### What deletion removes and what it keeps (and why)

Turned into the Privacy Policy's text (`web/src/legal.ts` › 9. Deleting your account or an organization, and the retention table in 8; 2026-10-12): change one, change the other. "Removed" means hard-deleted from Trov's database (or R2)
at once; "kept" says why.

**An organization**

| | Removed |
|---|---|
| Content | docs and every version (staged, rejected and older ones included), decisions (ADRs), the feed and its tags, the org's tag list and what agents suggested for it (`org_tags`, `org_tag_suggestions`), the triage queue, the agent-ingest ledger, the roadmap plan and its versions, sprints (resources, progress), tickets (assignees, links, comments, status history — mirrored ones too), handoffs, agent links and their notes, prompts and versions, artifacts (pages, versions, links, pending uploads — soft-deleted ones too, and every file attached in Ask Trov), doc images, every member's Ask Trov conversations, write cards and Ask settings and Review's "Flagged in Ask" lines, and every search index over them |
| Captured from GitHub | pull request and issue events and their AI summaries, unmatched-login tasks, the Repo dashboard's events, snapshots and metrics, Sync runs |
| What Trov suggested | its suggestions (`ai_suggestions`), every "Wrong?" pressed (`ai_feedback`), and what the AI router marked stale (`ai_dirty`) |
| Configuration and credentials | repositories, environments, every integration secret (encrypted) and the keys that sealed them, integration settings and their change history, the GitHub App binding and its repository list, the login-to-person attribution map |
| People and access | memberships, invitations (any status), MCP tokens for it, OAuth codes and connections that could act only there (with their access and refresh tokens; a connection that can act elsewhere only loses this organization), each member's e-mail preferences for it |
| E-mail | the digest outbox for it (and the rendered bodies kept in local/dev mode), its digest policy and schedule |
| The platform's records of it | its counters, its usage metering (per day, per person), its admin audit trail, support reports sent from it |
| Billing | Trov's mirror of its Stripe subscriptions, its checkouts, the grant it was created from |
| The `orgs` row | its name, slug, image reference, plan, plan state and Stripe ids |
| R2 | its artifact files, doc images and image — each unless another organization stored the same bytes |

| Kept | Why |
|---|---|
| Members' accounts, sign-ins and other organizations | they are people, not the organization's; each can delete their own account |
| ONE audit row, `org.delete` (a platform row): who deleted it, when, the slug, how many members it had, and its Stripe customer and subscription ids | accountability for an irreversible act, and the ids are what a billing dispute or a refund is looked up by; nothing of its content or people. Never pruned today (a retention bound is the owner's decision) |
| At Stripe: the customer, invoices, payments and the cancelled subscription | Stripe's records, kept for tax and accounting law; Trov cannot delete them. An operator can delete a Stripe customer in Stripe's dashboard on request, where the law allows |
| `billing_events` (Stripe event id, type, outcome — no payload, no org or person) | webhook idempotency; pruned after 90 days |
| R2 objects another organization (or person) also references | content-addressed: the same bytes are one object, still in use |
| The GitHub App on the GitHub account | Trov cannot uninstall it; uninstall it on GitHub if no other organization uses it |
| A Message Batch request still open for it (`ai_batch_requests`, a platform row: its `custom_id` names the org, a scope and a key — no content) | Anthropic ends a batch within 24 h and the next AI pass collects it: a result for an organization that no longer exists writes NOTHING, and the request row is deleted then (`ai.md` › Batches) |

**An account**

| | Removed |
|---|---|
| Profile | name, e-mail (notification address), uploaded photo, provider picture URL, role and responsibilities, account dates — the row becomes the tombstone |
| Sign-ins | the GitHub and Google identities: login, Google subject and e-mail, every verified address, the GitHub account id |
| Sessions and agents | every session (all browsers), every MCP token in every organization, every OAuth connection with its organizations, codes and tokens |
| E-mail | digest preferences, every digest outbox row addressed to them (and local/dev rendered bodies to their addresses) |
| Memberships | every one (each organization's trail gets `member.leave` by the tombstone); the superadmin role |
| Attribution | every organization's map of a GitHub login to them |
| Invitations | the ones they accepted or declined |
| Support | the reports and messages they sent, signed in or signed out from one of their addresses |
| Grants | an unused one is revoked (a paid one's subscription cancelled); none keeps their handle, login or address |
| Rate limits | their counters (two days at most anyway) |
| What the AI router marked for them | their brief's stale mark (`ai_dirty` scope `person:<handle>`) and their GitHub sessions' (`session:<repo>:<login>`), in every organization |
| Ask Trov | their conversations in every organization (messages, write cards, attachment links, search rows), their Ask settings, and the files they attached that are still PRIVATE — every version, link and search row, referenced by a ticket or a doc or not (only they could read them). An attachment they published to the organization stays, as below (`ask.md` › Deletion and renames) |
| Organizations nobody else is in | deleted whole, as above |
| R2 | their photo and their private Ask attachments' files, each unless someone else's row points at the same bytes |
| At Stripe | open checkouts they started are expired |

| Kept | Why |
|---|---|
| What they wrote or did in organizations that carry on — docs and versions, decisions, feed entries, tickets (as requester or assignee), comments, ticket history, sprints, handoffs (sent or addressed to them), prompts, artifacts, links, plan versions, triage decisions, settings they changed, integration history, Sync runs, per-person usage counts, the admin audit trail | the team's shared record, which the other members rely on. Every handle column names the tombstone instead (`HANDLE_COLUMNS`), as does the one sentence Trov writes with a handle in it (a handoff's feed line). The tombstone carries no personal data |
| The admin audit trail's entries about them | as above: their handle as actor or target, and their handle, GitHub logins and e-mail addresses inside an entry's details, are replaced by the tombstone (exact spellings) |
| ONE audit row, `person.delete`: the tombstone, who asked (themselves, or the superadmin), the organizations deleted with it, and `ref` — a keyed hash (HMAC under `COOKIE_SECRET`) of the old handle | accountability; the hash cannot be turned back into the handle, but lets the operator find the account again in a database restored from before the deletion and delete it again (below) |
| Trov's billing mirror for a continuing organization's subscription they bought (cancelled to the period's end) | the organization's billing record; its buyer is the tombstone |
| At Stripe: their customer record for any purchase (name, e-mail, address, tax id, card fingerprint, invoices) | Stripe's, for tax and accounting law; deletable in Stripe on request where the law allows |
| Text people typed that mentions them — "@alice" in a comment, their name in a doc | other people's words (and their own prose) are never rewritten |
| Their agent links (0078_agent_links) and the notes on them — but a LIVE one ends first: a draft or a request is cancelled, an open link closed by the tombstone (`close_reason` `account deleted`) | the other side's thread, kept as the team's record; ending it stops anyone's agent writing to a side whose person is gone |
| A file they attached in Ask Trov and then published to the organization, and every answer they saved as an artifact | library items the organization may rely on, like their other artifacts (the owner's ruling covers PRIVATE attachments) |

Deleting ONE Ask Trov conversation (not an account) also deletes its attachments, except a file a ticket or a doc
still refers to or one the person published — rows at once, bytes after the commit (`ask.md` › Deletion and renames).
| Their GitHub login in activity captured from an organization's repositories (pull requests, issues, commits, checks, mirrored issues' authors) | a copy of that repository's history on GitHub, naming a GitHub account, not the Trov account; it follows GitHub (remove it there) |
| Invitations another organization sent to their address or login and they never answered | that organization's record of whom it invited; it can revoke them. If they sign up again, they see them |
| E-mails already delivered | in recipients' mailboxes and Resend's delivery logs (Resend's retention) |

**Outside the database, for both — the operator must know and the Privacy Policy should say:**

- **D1 Time Travel.** Cloudflare keeps point-in-time history of the database (documented as 30 days on
  Workers Paid, 7 on Free — **verify in the Cloudflare dashboard** for this account). Deleted rows can be
  brought back by a whole-database restore until that window passes; after it, they are gone. Trov keeps no
  other backup (docs/deploying.md). R2 has no versioning configured by Trov (verify in the dashboard): a deleted
  object is gone.
- **Cloudflare Workers Logs** (`[observability] enabled`): request URLs (which can hold a handle or a slug,
  e.g. `/api/platform/persons/<handle>/delete`) and the Worker's scrubbed log lines, kept for the plan's log
  retention (verify in the dashboard). Not deletable per person from code.
- **Stripe, Resend, Anthropic (and Google, for summaries made before 2026-10-14)** keep what they were sent under their own terms: Stripe's records above;
  Resend's sent-mail logs; PR and issue text sent for summaries earlier.
- **Elsewhere**: agents' local copies (MCP clients, `.trov/` artifact pulls), and the person's own browser
  (the last organization's slug and display preferences in local storage).

### After a restore

A Time Travel restore to a point BEFORE a deletion brings that account or organization back, and loses the
audit row that recorded it. So, before restoring:

1. Save the deletions the restore will undo: `pnpm exec wrangler d1 execute trov --remote --json --command "SELECT
   action, target, detail FROM org_admin_audit WHERE action IN ('org.delete','person.delete') AND at > '<the
   bookmark's time>'"`.
2. Restore. Delete each `org.delete` target again by slug (Platform › the organization › Delete…).
3. For `person.delete`, list every handle (`SELECT handle FROM persons`) and run
   `COOKIE_SECRET=<production secret> node scripts/deletion-refs.mjs <deletions.json> <handles.json>`: it
   prints the handles whose `ref` matches; delete each again (Platform › Admins › Accounts). It only matches
   while `COOKIE_SECRET` is the one in use when they were deleted.

**Known limits.** A write already in flight at the instant an organization's batch commits can leave an
orphaned row with that `org_id` (nothing reads it — every read is scoped to an org that no longer exists). An
upload of the SAME bytes by another organization in the few milliseconds between `sweepR2`'s check and its
delete would find its object gone (an artifact or doc image upload registers a token first, which counts as a
reference, so this needs a photo or an org image). A very large organization is one D1 batch; past D1's
per-batch limits it would be refused whole (nothing deleted) and needs deleting in parts by hand.

## 9. Exporting an organization

"Can I get my data out?" Org settings › General › **Export data**: an **owner** downloads what they can open in the
organization as one zip [`GET /api/o/:slug/export`, `src/export/`]. On every plan, a Sample workspace included. Delete
organization's confirmation offers it first (**Export your data first**: it closes the confirmation and starts it).

| Piece | Where |
|---|---|
| Routes, the refusals, the audit row | `src/export/routes.ts` |
| The archive's order and shape | `src/export/build.ts` |
| Every statement, and the columns an export may hold (`EXPORT_COLUMNS`) | `src/export/reads.ts` |
| Every other org table, and why it is left out | `src/export/tables.ts` |
| Caps, and what they cut | `src/export/budget.ts` |
| The zip format, safe names and CSV cells, README and manifest | `src/export/zip.ts`, `names.ts`, `readme.ts` |
| Screen | `web/src/org-export.ts`, the acts in `org-actions.ts` |
| Tests | `test/export.test.ts`, `test/render.org-export.test.ts` |

**Who.** An owner, by session cookie; 403 for an admin and a member, and for any request with an `Authorization`
header. Nothing reachable from `src/mcp.ts` imports `src/export/` (`test/secrets.mcp.test.ts`): it is everything in one
file, so never an agent's. It only reads, so an ARCHIVED organization's owner can still take it (§5b); a suspended one is
the usual 404. A request another site made the browser send (`Sec-Fetch-Site`) is refused, or a link there could spend
the day's allowance. 5 a day per person and 10 per organization (`abuse-limits.md`). `org.export` is recorded in the
admin audit trail BEFORE the first byte: a download stopped halfway still took what it took.

**The button** asks `GET …/export/check` first (the same refusals, nothing spent), because a download cannot show one;
then it gives the browser the address. The page never holds the zip, so it cannot see it finish: it says the browser is
downloading, and no more than that.

### What is in it

| Path | Holds | Whose rule decides |
|---|---|---|
| `docs/<space>/<parent>/<page>.md`, `docs/index.json`, `docs/spaces.json` | each approved page's live text, in its tree, named by its slug; image references point at `images/`. Archived pages in `docs/<space>/_archived/`. A page nobody has approved is in the index with `file: null` | `inLibrary`, plus the spaces' Archived pages |
| `docs-history/…/<page>.json` | every version, staged and rejected ones too, as the page's history shows them | the same pages |
| `images/<sha256>.<ext>` | the doc images those pages and versions show | the org's `doc_images` |
| `tickets.json`, `tickets.csv` | tickets by number with assignees, comments, links and history; the CSV has no description or comment text | every member reads them |
| `decisions.json` | decisions, drafts included, rejected ones not | `list_adrs` |
| `feed.json` | the whole feed, newest first (an entry the owner pressed "Wrong?" on is in it: only their own Feed hides it) | every member reads it |
| `roadmap/` | `roadmap.md`, `versions.json`, `sprints.json` | every member reads them |
| `handoffs.json` | sent by the owner, sent to them, or left for anyone | `HANDOFF_BOXES_SQL`, the boxes of the Handoffs screen |
| `prompts.json` | live prompts with every version | the Prompt Library |
| `projects.json` | details, instructions, members, pins (less a pin to an artifact they can't see) | `projectsFor` + `accessOf` |
| `artifacts/index.json`, `artifacts/<slug>/v<n>.<ext>` | every version of every artifact they can open, their own private ones included. Its project is named only when they can open that | `VISIBLE_SQL` |
| `people.json`, `tags.json` | handle, name, role, title, responsibilities, joined; the tag list | `listMembers`, the Members tab |
| `manifest.json`, `README.txt` | what is here, what is not and why, and whether it is complete | |

**Left out, on purpose** (README.txt says so): other people's private artifacts and projects; handoffs between two other
people (a member can open one by its number, but no list of theirs shows it, so it is treated as not theirs); Ask Trov
conversations, the owner's own too (each has its own Export); agent links and Unplaced; rejected decisions, deleted prompts
and artifacts; anything copied from GitHub or a host or worked out by a model; and always credentials, integration
settings, email addresses, invitations, the outbox, billing. Members' addresses are not in the Members tab, so not here.

**A new table or column.** `EXPORT_COLUMNS`, `EXPORTED_BY_READER` and `LEFT_OUT` together must be exactly `ORG_TABLES`
(a type and a test), so a migration that adds an org table has to put it in one of them. A new COLUMN is not exported until
it is added to `EXPORT_COLUMNS`. Change what is exported and change `README.txt` (`readme.ts`) with it.

### How it stays small, and honest

- **Streamed.** The archive is a generator the response pulls: D1 a page at a time (keyset; a page is bounded by its
  characters as well as its rows, 1.5 MB or one row), text deflated as it goes, one stored file at a time. A stored file
  (10 MB at most) is held whole while it is written, so a read that fails halfway writes nothing.
- **Limits** (`budget.ts`): 800 D1 statements (Workers Paid allows 1,000), 200 million characters of text (the CPU: about
  10 s per 100 MB measured locally, of the 30 s a Worker has by default), 2,000 stored files and 500 MB of them. What
  people wrote goes first, then the current version of every file, then history and older versions, so a limit cuts the
  old. A self-hosted Trov on Workers Free (`TROV_CRON_SUBREQUEST_BUDGET`) gets 8 statements under its own allowance.
- **Never a short zip that looks whole.** `manifest.json` and `README.txt` are written LAST, with every list that stopped
  early and every file left out (a cap, a missing or failing R2 object), each with its address in Trov. A D1 read that
  fails twice ERRORS the response: the browser reports a failed download, and with no central directory at its end the
  file does not open.
- **Names** are safe on every system: no separator, `..`, leading dot, control or direction mark, device name or
  case-only twin. CSV cells that a spreadsheet would run as a formula start with an apostrophe.

## Before the first outside organization

`docs/deploying.md` has the deploy runbook. The decisions that are the owner's to make, not the code's, are listed
in `abuse-limits.md` › Residual risks (mail) and `data-layer.md` › Routes and gates (raw artifacts) — chiefly that
mail goes out from one platform address under names and organization names strangers choose, and that raw
artifacts are still served from the app's own origin.
