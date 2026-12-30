# Changelog

Generated from `web/src/releases.ts` by `pnpm run changelog`; do not edit by hand. The same notes are in the
app under Help › What's new. Upgrade notes are for whoever deploys Trov.

## 0.25 (2026-12-23): A clearer start for new people

Home shows what is left to set up, a short tour shows how Trov works, and the first steps say what to do next.

- Home has a Getting started list: connect a repository, load its history, connect your agent, record a session and approve something. It ticks itself.
- Take the tour from the Help menu: four stops in a sample workspace, from what an agent recorded to a decision you approve yourself.
- Setup can load your repository's history, and shows when your agent has really made its first call.
- The Guide now covers Ask Trov, Projects, Sandboxes and Holds, and explains the words Trov uses.

**Heads up**

- The setup checklist in Org settings is gone. Getting started on Home replaces it; open it anytime from the Help menu.

**Upgrade notes**

- Merging applies `0101_getting_started`: two columns on `memberships`, and the new list starts closed for everyone who is already a member.

**Added**

- Home: a Getting started list that ticks itself, with the prompts to copy ([#274](https://github.com/AndresL230/trov/pull/274))
- A four-stop tour in the Sample workspace, from the Help menu or quick search ([#274](https://github.com/AndresL230/trov/pull/274))
- Setup: load a repository's history right after connecting it ([#274](https://github.com/AndresL230/trov/pull/274))
- Platform › Usage: how far new people get in their first days ([#274](https://github.com/AndresL230/trov/pull/274))
- Demo: approve or reject an agent's change and see the page go live, until you reload ([#275](https://github.com/AndresL230/trov/pull/275))
- Agents can upload a large web page or document from a file, up to 750 KB, and it opens in Trov ([#282](https://github.com/AndresL230/trov/pull/282))

**Changed**

- Choosing an organization: someone new is shown Create organization first, and the sample last ([#274](https://github.com/AndresL230/trov/pull/274))
- Setup: an agent counts as connected once it has made its first call ([#274](https://github.com/AndresL230/trov/pull/274))
- Connecting an agent: with one organization of your own, the approval page picks it for you ([#274](https://github.com/AndresL230/trov/pull/274))
- trov.dev counts visits to its public pages, without cookies; the Privacy Policy says what is counted ([#276](https://github.com/AndresL230/trov/pull/276))
- Guide: entries for Ask Trov, Projects, Sandboxes and Holds, and the words explained ([#274](https://github.com/AndresL230/trov/pull/274))

**Fixed**

- Home no longer says all clear while setup is unfinished or no data has arrived ([#274](https://github.com/AndresL230/trov/pull/274))
- An expired sign-up says so instead of silently showing the sign-in page ([#274](https://github.com/AndresL230/trov/pull/274))
- Artifacts: an uploaded file shows its own name, where an .html file used to show as .bin ([#282](https://github.com/AndresL230/trov/pull/282))

**Removed**

- Org settings: the setup checklist, now on Home ([#274](https://github.com/AndresL230/trov/pull/274))

## 0.24 (2026-12-22): Try it without an account, and take your data with you

A demo with example data, an export of everything in your organization, and a clear choice about AI.

- The demo at trov.dev/demo is the real app with a made-up team. It needs no account, and nothing you do in it is saved.
- An owner can download the organization as one zip: docs, tickets, roadmap, decisions, handoffs, prompts and files. It is in Org settings › General.
- When you create an organization, you choose whether Trov uses AI in it, and see what is sent and to whom.
- A FAQ answers what people ask first: what agents can do without you, where your data is, and when not to use Trov.

**Heads up**

- The Terms now say exactly what an agent can delete for good: a sprint, or a sandbox. They used to say it could delete nothing.

**Added**

- Demo: look around Trov with example data and no account ([#272](https://github.com/AndresL230/trov/pull/272))
- Org settings: an owner can export the organization's content as one zip ([#272](https://github.com/AndresL230/trov/pull/272))
- New organizations: an AI switch in the create dialog, on unless you turn it off ([#272](https://github.com/AndresL230/trov/pull/272))
- Docs: a FAQ on data, code, agents and self-hosting ([#272](https://github.com/AndresL230/trov/pull/272))

**Changed**

- MCP: the tool list takes about 45% less of your agent's context ([#272](https://github.com/AndresL230/trov/pull/272))
- MCP: recording a session and sending a handoff say they are only for when a person asks ([#272](https://github.com/AndresL230/trov/pull/272))
- Terms and Privacy Policy: what agents can delete, and the export ([#272](https://github.com/AndresL230/trov/pull/272))
- Connecting an agent: the approval page says any member's agent can change and delete sprints ([#272](https://github.com/AndresL230/trov/pull/272))

**Fixed**

- Self-hosting: setup no longer shows a secret again when you press backspace, and prints the encryption key before it deploys ([#272](https://github.com/AndresL230/trov/pull/272))
- Self-hosting: Trov works behind a proxy that handles https, instead of redirecting for ever ([#272](https://github.com/AndresL230/trov/pull/272))
- Self-hosting: with email off, invitations and reports are no longer said to be emailed ([#272](https://github.com/AndresL230/trov/pull/272))
- Self-hosting: stopping setup partway stops it cleanly, and renaming a copy no longer keeps the old address ([#272](https://github.com/AndresL230/trov/pull/272))

## 0.23 (2026-12-22): Ask for a feature, and sharing from self-hosted copies

Request a feature from the Help menu. If you run your own Trov, choose whether it tells us anything.

- Request a feature is in the Help menu, beside Report a bug, and in quick search.
- If you run your own Trov, setup now asks whether to tell us your copy exists and whether to send us its bug reports and feature requests. Both are off unless you say yes.
- On a self-hosted Trov, the form links to our public issues on GitHub. If your copy sends us reports, it says exactly what we get before anyone sends one.

**Heads up**

- Email digests are off unless you turn them on in Settings. If you had picked your own schedule, it hasn't changed.

**Upgrade notes**

- Merging #268 applies `0099_digests_opt_in`: every organization's default digest schedule becomes off. Platform › Email can stop all digests.
- Merging applies `0100_org_led_capture_indexes`: five indexes built and four dropped on `repo_events`. Merge at a quiet hour.
- Publish the Trov plugin 0.14.1: a README, a shorter description, and skills that say what waits for a person.
- Merging applies `0098_self_host_sharing`: two new, empty tables and three empty columns on support reports.
- Self-hosted: `TROV_SHARE_INSTANCE` and `TROV_SHARE_REPORTS` are new and off when missing. Run `pnpm run setup` again to be asked, or set them by hand. On trov.dev they do nothing.

**Added**

- Self-hosting: choose whether your copy tells us it exists, and whether bug reports and feature requests reach us too ([#267](https://github.com/AndresL230/trov/pull/267))
- Help: Request a feature, beside Report a bug and in quick search ([#267](https://github.com/AndresL230/trov/pull/267))
- Self-hosting: the bug and feature form links to Trov's issues on GitHub ([#267](https://github.com/AndresL230/trov/pull/267))

**Changed**

- Email digests are off by default: turn on the ones you want in Settings ([#268](https://github.com/AndresL230/trov/pull/268))
- Home and Repo read only your organization's activity, so they load faster ([#269](https://github.com/AndresL230/trov/pull/269))
- MCP: every tool has a readable title and says whether it only reads, adds or changes something ([#269](https://github.com/AndresL230/trov/pull/269))
- MCP: text that came from GitHub is labelled as data for your agent ([#269](https://github.com/AndresL230/trov/pull/269))
- You can create up to 5 organizations a day ([#269](https://github.com/AndresL230/trov/pull/269))
- New docs guides on parallel sessions, handoffs and team memory, clearer page titles, and an entry for the MCP registry ([#243](https://github.com/AndresL230/trov/pull/243))
- Shared links to Trov's public pages show a preview in the look of the landing page ([#271](https://github.com/AndresL230/trov/pull/271))

**Fixed**

- Signing up goes on to choosing or creating an organization and then setup, instead of the Guide ([#269](https://github.com/AndresL230/trov/pull/269))
- The Sample workspace shows real-looking commit ids, in new workspaces ([#269](https://github.com/AndresL230/trov/pull/269))

## 0.22 (2026-12-22): One place to decide, and a calmer Trov

Review now holds every verdict, and the sidebar and the public site are redrawn.

- Review is one queue for doc changes, decisions, prompts and artifacts, and the buttons stay in view while you read a long change.
- Home's count of what needs you now includes prompts to publish and artifacts to ratify, so nothing waits unseen.
- The sidebar is grouped into Plan, Knowledge and Operate. Guide, What's new, the theme and reporting a bug are in one Help menu at its foot.
- Quick search also opens Ask Trov, Projects, Relay, Holds and Sandboxes.

**Heads up**

- The bug and theme buttons left the top of each screen: both are in the Help menu at the foot of the sidebar.
- My Work no longer repeats the repository and the review list. Those live on Repo and Review.

**Added**

- Help: one menu for the Guide, What's new, docs, reporting a bug and the theme ([#251](https://github.com/AndresL230/trov/pull/251))
- Landing page: the app itself on the first screen, and a picker with a real picture of twelve parts of it ([#251](https://github.com/AndresL230/trov/pull/251))

**Changed**

- Review: doc changes, decisions, prompts and artifacts wait in one queue, with the verdict buttons pinned ([#251](https://github.com/AndresL230/trov/pull/251))
- Home: what needs you now counts prompts and artifacts waiting too ([#251](https://github.com/AndresL230/trov/pull/251))
- Sidebar: Monitor is now Operate, and the rows are regrouped ([#251](https://github.com/AndresL230/trov/pull/251))
- Landing page: a new headline, a shorter page, and running Trov yourself beside letting us run it ([#251](https://github.com/AndresL230/trov/pull/251))
- Public pages: one top bar and one footer on every page, and Questions in their own section ([#251](https://github.com/AndresL230/trov/pull/251))
- Pricing: every plan and limit on one screen, and a team size to see what each costs ([#251](https://github.com/AndresL230/trov/pull/251))
- Public pages: a shorter top bar, and the terms, docs and not-found pages match the landing page ([#266](https://github.com/AndresL230/trov/pull/266))

**Fixed**

- Org settings: the Archive card is full width again ([#266](https://github.com/AndresL230/trov/pull/266))
- Pricing on a phone: Pro's tax and renewal terms sit under its button ([#266](https://github.com/AndresL230/trov/pull/266))

## 0.21 (2026-12-21): Holds: agents stay off what another is using

Agent sessions now tell each other what they are using, so two of them never run the heavy thing at once.

- A session takes a short hold before a full test run, a build or a dev server on your machine, and other sessions of yours wait their turn instead of slowing everything down.
- The same works for what the team shares, such as a staging database: every member's agents see who holds it, what for and until when.
- A hold ends when the session releases it or its time runs out, so a session that stops never blocks anyone for long. A waiting session is told when there is room.
- Relay › Holds shows what is held right now. You can free a hold, let a resource take more than one at a time, and an admin can stop agents from taking holds at all.

**Heads up**

- Holds only work between sessions that use them. A session without the Trov plugin's new skill is not stopped by anything.
- A hold on your own machine is kept per organization: sessions working in repositories of two different organizations do not see each other's.

**Upgrade notes**

- Merging applies `0095_resource_holds`. Nothing changes for an existing organization: agents' holds start switched on, and nothing is held.
- Publish the Trov plugin 0.14.0: the new `holds` skill, with its hooks before test, build and dev-server commands.
- After the deploy, run `scripts/maintenance/event-repo-default.read.sql` on production, review the counts, then the `.write.sql` beside it. The new self-host vars stay unset on trov.dev.
- Merging applies `0096_instance_keys`: one new, empty table. trov.dev never reads or writes it (it is for self-hosted instances only).
- Merging applies `0097_no_tenant_defaults`: 42 tables rebuilt with the same rows, with no default naming one org and every org_id a reference to its org. It removes the org older migrations seed only where nobody ever used it; trov.dev keeps its own.

**Added**

- Holds: an agent session takes a short lease on a machine or team resource, and others are told it is taken ([#245](https://github.com/AndresL230/trov/pull/245))
- Holds: a waiting session hears when the resource has room, and a session hears when its own hold ran out ([#245](https://github.com/AndresL230/trov/pull/245))
- Relay › Holds: see what is held, free a hold, set how many a resource takes at once ([#245](https://github.com/AndresL230/trov/pull/245))
- Relay › Holds: an admin's switch for whether agents take holds on their own ([#245](https://github.com/AndresL230/trov/pull/245))
- Trov plugin: a `holds` skill that checks for another session's hold before a heavy command ([#245](https://github.com/AndresL230/trov/pull/245))
- Artifacts: text, JSON, CSV, Excel and Word files show in the page instead of only a download, and office files download with their real extension ([#246](https://github.com/AndresL230/trov/pull/246))
- Self-hosting: run your own Trov on your own Cloudflare account with `pnpm run setup` ([#248](https://github.com/AndresL230/trov/pull/248))
- Self-hosting: an operator listed in TROV_ADMINS can paste the optional keys (AI, email, GitHub App, a second sign-in) in Platform › Instance ([#250](https://github.com/AndresL230/trov/pull/250))

**Changed**

- Design cleanup: a warm light theme, a quieter sidebar tone, and one scale for text sizes and spacing across the app and the site ([#249](https://github.com/AndresL230/trov/pull/249))

**Fixed**

- Repo: pull requests and issues from an organization's own repository now show in digests, the week recap and the Repo dashboard ([#248](https://github.com/AndresL230/trov/pull/248))
- Self-hosting: a new instance starts with no organization in it, instead of a demo one that had to be removed by hand ([#263](https://github.com/AndresL230/trov/pull/263))

## 0.20 (2026-12-06): Filter and order the Feed by importance

The Feed can now show only what Sift rated notable or breaking, and lead with it.

- Filter › Importance: Everything, Notable or breaking, or Breaking only. Each one but the first shows only entries Sift has rated, so an unrated entry is never swept in as routine.
- Filter › Order: Newest first, as before, or Breaking and notable first — which leads with the rated ones and leaves routine and unrated entries together after them, in time order.
- Both work with your organization's AI switch off: a rating is a record of what Sift found, not something recomputed when you read it.
- Platform › Usage now shows what people did with each kind of suggestion: accepted, dismissed, and the share that was taken — or a dash where nobody has decided one yet.

**Heads up**

- Ordering by importance is not a to-do list: most entries are unrated, and an unrated entry is unknown rather than unimportant. Clearing the filters leaves the order as you set it.

**Upgrade notes**

- Publish the Trov plugin 0.13.0: a linked coding session's `link` skill also checks a link for new notes as a reply ends.

**Added**

- Feed: filter by importance — notable or breaking, or breaking only ([#237](https://github.com/AndresL230/trov/pull/237))
- Feed: order by importance, leading with breaking and notable entries ([#237](https://github.com/AndresL230/trov/pull/237))
- Platform › Usage: how many of Trov's suggestions people took, per kind ([#239](https://github.com/AndresL230/trov/pull/239))
- Review: order the queue with the riskiest proposals first ([#240](https://github.com/AndresL230/trov/pull/240))
- Artifacts carry tags, suggested by Sift like a doc's ([#241](https://github.com/AndresL230/trov/pull/241))

**Changed**

- A linked coding session reads new notes on a link as it finishes a reply, not only at your next prompt ([#238](https://github.com/AndresL230/trov/pull/238))

## 0.19 (2026-12-06): Archive an organization

An owner can put an organization away without deleting it: everything stays readable, nothing more can be written, and Restore brings it back.

- An owner can archive their organization in Org settings › General. Everything in it stays exactly as it is and everyone in it can still read all of it.
- An archived organization takes no changes: no docs, tickets, feed entries or settings, and its agent connections and tokens stop working.
- It leaves the organization switcher and waits under Archived on the organization picker, so the switcher only lists the teams you are working in.
- Restore is one press, in the same place, and the organization carries on where it left off. Nothing is ever deleted by archiving.

**Heads up**

- An organization that pays for Pro can't be archived until its subscription is cancelled in Manage billing: an archived organization is read-only, so it should not go on being charged.
- While an organization is archived, its digests and its repository updates stop, and invitations into it can't be accepted.

**Upgrade notes**

- Merging applies `0094_org_archive`. Nothing changes for an existing organization: they all read as live until an owner archives one.

**Added**

- Org settings › General: Archive organization, an owner's, with Restore in the same place ([#236](https://github.com/AndresL230/trov/pull/236))
- An archived organization is read-only for everyone and its agent connections stop ([#236](https://github.com/AndresL230/trov/pull/236))
- The organization picker keeps archived organizations under Archived; the switcher leaves them out ([#236](https://github.com/AndresL230/trov/pull/236))
- Platform shows an archived organization as Archived beside its suspended and active ones ([#236](https://github.com/AndresL230/trov/pull/236))

## 0.18 (2026-12-03): Security fixes from a full code audit

A code audit's 23 findings are fixed: what an agent writes can't act for you, sandboxes hold no lasting credential, and limits hold under load.

- Text an agent writes in a doc, proposal, ticket or artifact can no longer carry one of Trov's own buttons, so a click on its words never approves or changes anything.
- A sandbox only ever gets a short-lived GitHub credential for the one repository it clones, never your organization's stored token, and it is ended once the clone is over.
- Sandbox and Ask Trov limits hold when many requests arrive at the same moment.
- Upload links stop working when their creator leaves the organization, and an address an admin typed for you only receives that organization's mail.

**Heads up**

- An SVG artifact styled only by an embedded style sheet or inline styles shows without that styling in the viewer; the downloaded file and the card preview are unchanged.
- If an admin typed your digest address and you belong to several organizations, the others now mail your sign-in address until you save an address in Settings.
- A plain file keeps its type only when it is a common text, document or archive type; anything else downloads as a generic file.

**Upgrade notes**

- Merging applies `0092_sandbox_reservations` and `0093_email_provenance`. Run the check query in 0093's header: it lists people in several organizations whose digests move to their verified address.
- Redeploy trov-sandbox (`pnpm run deploy:sandbox`) with this merge: until then a private repository's sandbox boot fails. Its image needs `curl` for a clone token to be ended early.
- `DEV_LOGIN` now signs in only on `localhost` / `127.0.0.1` and never beside a live Stripe key.

**Changed**

- A file artifact keeps its type only for common text, document and archive types ([#235](https://github.com/AndresL230/trov/pull/235))
- Someone continuing a shared Ask Trov thread no longer gets the owner's link notes ([#235](https://github.com/AndresL230/trov/pull/235))
- Labels are in sentence case instead of capitals: the sidebar's sections, section headings, field labels and table headers

**Fixed**

- Text written by an agent can't carry Trov's own buttons, styles or forms, in docs, proposals, tickets and SVG artifacts ([#235](https://github.com/AndresL230/trov/pull/235))
- Sandboxes: a boot gets a one-repository GitHub token that is ended after the clone, never the organization's stored token ([#235](https://github.com/AndresL230/trov/pull/235))
- Sandboxes: Refresh no longer shows a clone credential, and a password in a command's URL isn't kept in the record ([#235](https://github.com/AndresL230/trov/pull/235))
- Sandbox and Ask Trov limits can't be passed by sending requests at the same moment ([#235](https://github.com/AndresL230/trov/pull/235))
- Home shows Ask Trov's answer the way Ask does, and Trov's own digests publish plain text only ([#235](https://github.com/AndresL230/trov/pull/235))
- Upload links stop working once their creator leaves the organization, and a refused upload keeps nothing ([#235](https://github.com/AndresL230/trov/pull/235))
- A person who left an organization is no longer named on its Repo dashboard, and a rename carries doc image uploads ([#235](https://github.com/AndresL230/trov/pull/235))
- An email address an admin typed for a member only receives that organization's digests ([#235](https://github.com/AndresL230/trov/pull/235))
- The health check no longer follows a redirect to an address Trov refuses, and mail errors never show a provider key ([#235](https://github.com/AndresL230/trov/pull/235))

## 0.17 (2026-11-06): Steadier Trov: no lost, doubled or stuck changes

Approvals, moves, payments, Ask's changes and background work now refuse a stale or doubled change instead of overwriting it, repeating it or getting stuck.

- Approving an older doc proposal can no longer roll a page back, and a rejected decision can't be ratified by mistake.
- When two people change the same ticket, sprint, plan or prompt at once, the second is told it changed meanwhile instead of overwriting it.
- A double click, a slow answer or a lost connection no longer creates something twice or leaves a screen stuck.
- Ask Trov never reports a change that ran as failed, and an interrupted answer keeps every Undo.

**Heads up**

- The Tickets badge, Home's Triage and the daily sprint line now count tickets the same way the Roadmap does, so some numbers change.

**Upgrade notes**

- Before merging, check production has no duplicate doc versions — `SELECT org_id, slug, version, COUNT(*) n FROM doc_versions GROUP BY 1, 2, 3 HAVING n > 1` must return nothing — then apply `0088_state_machines` (merging applies it).
- Publish the Trov plugin 0.12.1: the handoff and trov skills drop the one-handoff-per-session rule.
- A duplicate Pro subscription is cancelled automatically but not refunded: refund it by hand in Stripe — Platform's `billing.duplicate` audit row names both subscriptions.
- Sandboxes (#227): `npm run deploy:sandbox` and set that Worker's `DAYTONA_API_KEY` secret, then uncomment the `SANDBOX` service binding in wrangler.toml — a binding to a missing Worker fails the deploy.
- Apply `0089_sandboxes` and `0090_sandbox_monitor` (merging applies them). Pro then has 3 sandboxes and Enterprise no limit; a Platform override of 0 turns them off.
- Redeploy trov-sandbox (`pnpm run deploy:sandbox`) for profile boots and Refresh (#230).
- Sandbox costs (#233): merging applies `0091_sandbox_costs` and Workers Builds redeploys trov-sandbox with its usage ops (else `pnpm run deploy:sandbox`); figures arrive at the next hour.

**Added**

- Tickets: GitHub issues are off the board until the Filter's Source shows them, and the Open / Closed / All pick is remembered ([#226](https://github.com/AndresL230/trov/pull/226))
- Agents in an organization with sandboxes turned on can run code in cloud sandboxes and open what they serve in a browser ([#227](https://github.com/AndresL230/trov/pull/227))
- Pro has three sandboxes, Enterprise any number; agents boot them from your org's profiles at any size, several at once, and Trov records each call (#230, #232)
- Monitor › Sandboxes shows each sandbox, what its agent did and how long it ran, and Org settings › Sandboxes edits profiles and who can act (#231, #233)

**Changed**

- A sprint finished long ago no longer shows as finished this week, and agents read a prompt's published version ([#225](https://github.com/AndresL230/trov/pull/225))
- An agent can leave as many handoffs in one session as you ask for; only a retry of the same one is folded into it ([#225](https://github.com/AndresL230/trov/pull/225))
- Ask Trov's change cards can't be confirmed while AI is off for the organization ([#225](https://github.com/AndresL230/trov/pull/225))
- GitHub deployments show Removed once the App is uninstalled, and My Work and the Overview agree on an environment's state ([#225](https://github.com/AndresL230/trov/pull/225))

**Fixed**

- Docs: approving an older proposal no longer rolls a page back; a rejected new page frees its name; Approve all skips a page it can't ([#225](https://github.com/AndresL230/trov/pull/225))
- Tickets, sprints, the plan and prompts refuse a change made at the same moment instead of overwriting it; expired handoffs can't be claimed ([#225](https://github.com/AndresL230/trov/pull/225))
- Billing: an organization can no longer pay for Pro twice; a second paid upgrade is cancelled at once ([#225](https://github.com/AndresL230/trov/pull/225))
- Invitations revoked while being accepted no longer add the person; app connections never finished stop counting against your limit ([#225](https://github.com/AndresL230/trov/pull/225))
- Ask Trov answers one question at a time per chat, never marks a change that ran as failed, and keeps Undo after an interrupted answer ([#225](https://github.com/AndresL230/trov/pull/225))
- AI background work never runs or bills twice, and turning AI off drops what was queued ([#225](https://github.com/AndresL230/trov/pull/225))
- Trov no longer looks signed out when it can't be reached or a page fails to open; it says so and offers Try again ([#225](https://github.com/AndresL230/trov/pull/225))
- Back closes an open person card, dialog or menu, and Escape closes one layer at a time ([#225](https://github.com/AndresL230/trov/pull/225))
- A double click no longer files two tickets, handoffs, sprints or prompt versions, and a late answer no longer pulls you back ([#225](https://github.com/AndresL230/trov/pull/225))
- Ask's ⌘J Open as thread keeps an answer that is still coming, and a failed undo in Tags no longer freezes its dialog ([#225](https://github.com/AndresL230/trov/pull/225))
- Repo: deploys never slip back to building, reopened PRs don't count as closed, and deleted releases stay deleted ([#225](https://github.com/AndresL230/trov/pull/225))
- A suspended GitHub App recovers on its own, and a digest that failed mid-send is retried without being sent twice ([#225](https://github.com/AndresL230/trov/pull/225))

## 0.16 (2026-11-05): A Sample workspace to try Trov with

Every new account starts with a Sample workspace full of made-up docs, tickets, a roadmap and a repository, so every tool can be tried at once.

- Signing up gives you a Sample workspace: a small made-up team's docs, decisions, sprints, tickets, feed, prompts, roadmap and repository.
- Your coding agent can try every Trov tool against it right away, with nothing to connect first.
- It never sends mail, calls a model or connects to GitHub, and it doesn't use up your one Free organization.
- Already have an account? Create one from the organization menu; delete it anytime in Org settings.

**Upgrade notes**

- Apply migration `0087_sample_orgs` (`npm run db:migrate:remote`): adds `orgs.sample`. Existing organizations are not samples; no backfill.

**Added**

- Organizations: every new account gets a Sample workspace of made-up content, and anyone can create one from the organization menu ([#210](https://github.com/AndresL230/trov/pull/210))

## 0.15 (2026-11-05): Projects

A project is a home for one piece of work: its instructions, the tickets, docs and PRs it rests on, and the Ask chats and artifacts made in it.

- Start a project for one piece of work, give it instructions, and pin the tickets, docs, pull requests and artifacts it rests on.
- Ask Trov inside a project and every answer reads its instructions and pinned items, only those you can see.
- Keep a project to yourself, share it with chosen people as editors or viewers, or open it to the whole team.
- Move a conversation into a project or out of it from its menu; archive a project when the work is done and restore it later.

**Upgrade notes**

- Apply migration `0086_projects` (new tables for projects, their members and pins; merging to main applies it). Its header has the rollback.

**Added**

- Projects: a home for one piece of work, with its instructions, pinned tickets and docs, its chats and artifacts ([#209](https://github.com/AndresL230/trov/pull/209))
- Ask Trov: a conversation can be moved into a project or out of it from its menu ([#209](https://github.com/AndresL230/trov/pull/209))
- Plans: Free and Personal include 2 live projects with 20 pinned items each; Pro has unlimited projects ([#209](https://github.com/AndresL230/trov/pull/209))

**Fixed**

- Dialogs: the first click after closing a confirmation is no longer lost while it fades out ([#209](https://github.com/AndresL230/trov/pull/209))

## 0.14 (2026-11-02): One service, set up in one step

A repository that is one service is recognised and set up in one step, a Worker shows its R2 buckets, and code in Ask answers copies with one click.

- A repository that is one service, like a single Worker, is recognised and set up in one step: the host, the production URL, then its key.
- A Cloudflare Worker's Usage shows its R2 buckets beside its D1 databases: objects, stored size and operations per day.
- Every code block in an Ask Trov answer has a Copy button, even while the answer is still coming.
- Asking Claude Code in plain words to send a handoff, record the session, file a ticket or update the plan now works.

**Upgrade notes**

- Publish the Trov plugin 0.12.0: handoff, record-session, tickets and update-plan load when a person asks in words and still never fire on their own. Installed copies update on `/plugin marketplace update trov`.

**Added**

- Repositories: a repository that is one service is offered as one, pre-filled, and set up in one step on its Apps page ([#208](https://github.com/AndresL230/trov/pull/208))
- Repo: a Cloudflare Worker shows its R2 buckets (objects, stored size, daily operations) beside its D1 databases ([#208](https://github.com/AndresL230/trov/pull/208))
- Ask Trov: every code block in an answer has a Copy button, while the answer streams and after you reopen it ([#208](https://github.com/AndresL230/trov/pull/208))

**Changed**

- Hosting: the Cloudflare token form says exactly which read-only permissions cover each figure ([#208](https://github.com/AndresL230/trov/pull/208))
- Claude Code plugin: asking in plain words for a handoff, a session record, a ticket or a plan update loads that skill ([#208](https://github.com/AndresL230/trov/pull/208))

**Fixed**

- Repo: a service that is the whole app is health-checked at its URL plus its health path ([#208](https://github.com/AndresL230/trov/pull/208))
- Repo: on a phone the tab bar fits the screen, with shorter CI and Planning labels, instead of hiding its last tab ([#208](https://github.com/AndresL230/trov/pull/208))
- Site: the feature tour's position and dots stay centred as you step through it ([#208](https://github.com/AndresL230/trov/pull/208))

## 0.13 (2026-10-18): Home: where the team stands, at a glance

A new Home shows what needs you, your repositories, sprints and tickets, the team's week and what everyone is on, with one bar to search or ask.

- Home opens on what needs you: a failed deploy, red checks, Review, handoffs left for you, an overdue sprint, tickets nobody picked up.
- One bar searches tickets, docs, decisions and people, or asks Trov and shows the answer right under it, with its sources.
- See the week at a glance: tickets done, handoffs claimed, docs promoted and sessions recorded, against the week before.
- Unplaced is part of Review now: one switch moves between what to review and what an agent couldn't place.

**Heads up**

- Unplaced moved into Review, and the sidebar has new icons with Review under Knowledge. My Work is still there, beside Home.
- Docs promoted starts counting from this release, so it reads “—” until a full week has been counted.

**Upgrade notes**

- Apply migration `0077_home` (it times doc promotions from now on; merging to main applies it). Its header has the rollback.
- Apply migration `0085_drop_legacy_invites_hook` only after #206 is live (merging this applies it); its header has the rollback.
- After #206 is live, delete the retired Worker secrets: `GITHUB_SERVICE_TOKEN`, `GITHUB_WEBHOOK_SECRET`, `CF_ANALYTICS_TOKEN`, `CF_ANALYTICS_ACCOUNT_ID`, `SAPLING_METRICS_TOKEN` (`wrangler secret delete`).

**Added**

- Home: what needs you, your repositories, sprints and tickets, the team's activity and what everyone is on, refreshed while it is open ([#201](https://github.com/AndresL230/trov/pull/201))
- Home's bar searches as you type, or asks Trov and shows the answer under it with its sources, Wrong? and Continue in Trov ([#201](https://github.com/AndresL230/trov/pull/201))

**Changed**

- Unplaced is part of Review: a switch at the top of Review moves between the two, and Review's sidebar count includes Unplaced ([#201](https://github.com/AndresL230/trov/pull/201))
- The sidebar has new icons, Home first, and Review under Knowledge; every screen's title and buttons sit at the window's edges ([#201](https://github.com/AndresL230/trov/pull/201))
- What's new and the Guide share one page width ([#201](https://github.com/AndresL230/trov/pull/201))
- A PDF's card in Artifacts shows its first page instead of an icon ([#203](https://github.com/AndresL230/trov/pull/203))

**Removed**

- The pre-organization leftovers: every address names its organization, and the old shared credentials and GitHub webhook address are retired (#206, #207)

## 0.12 (2026-10-17): The Docs Library, and sharing Ask conversations

Docs become a Library of spaces you can import into, an Ask conversation can be shared, and Ask Trov can read your GitHub repositories.

- Docs are now a Library of spaces, each with a home and a tree of pages you rearrange by dragging. Every organization starts with Engineering, Product and Design.
- Bring your docs in: drop Markdown files or a .zip on a space, check what will be added, then approve or reject the whole import in Review.
- Share an Ask conversation with your whole organization to read, or with chosen people who can read or continue it; each question stays its asker's.
- Ask Trov can read your connected GitHub repositories when a question needs it, as far as your own GitHub access goes, once an admin turns it on.

**Heads up**

- Docs moved into the Library in the sidebar. Technical docs are now in Engineering; Product docs stay in Product.
- Files attached to a shared Ask conversation stay private to whoever attached them: others see each file's name and size, and what Trov quoted from it, never the file.
- Deleting a shared conversation deletes it for everyone it is shared with, and the confirmation says so.

**Upgrade notes**

- Apply migration `0076_10_17_staging` (one file for Ask sharing, handoff uploads, the switch for Ask's GitHub lookups, off for every org, agent links and the Docs Library; merging to main applies it). Each part's header has its rollback.
- No new secret, var or GitHub App permission: Ask's GitHub lookups read through the org's existing GitHub connection.
- Its Docs Library part gives every organization the three starter spaces and moves every doc not in Product to Engineering; its agent links part rebuilds `org_counters` so links get their own numbers (ticket and handoff numbering carries on).
- Publish the Trov plugin 0.10.1 (the handoff skill uploads long prompts; the new link skill; docs are placed by space): `claude plugin marketplace update trov`, then `claude plugin update trov@trov`. An older plugin keeps working.
- Publish the Trov plugin 0.11.0 (record-session stops sending items to Unplaced; update-plan writes Now / Next / Later). An older plugin's free-text plan write is refused until it updates.

**Added**

- Ask: share a conversation with your organization or with chosen people, each able to read or continue it ([#193](https://github.com/AndresL230/trov/pull/193))
- Handoffs: an agent with a shell uploads a long prompt as a file instead of typing it; the handoff is created when the file lands ([#194](https://github.com/AndresL230/trov/pull/194))
- Agent links: overlapping sessions leave each other notes; Handoffs is now Relay, a page with Handoffs, Links and your connected agents ([#196](https://github.com/AndresL230/trov/pull/196))
- Ask Trov reads your connected repositories on GitHub when a question needs it, as far as your own GitHub access goes; an admin turns it on ([#195](https://github.com/AndresL230/trov/pull/195))
- Prompt Library: a copy button on each card copies its slug for an agent; cards that open something show the pointer on hover ([#195](https://github.com/AndresL230/trov/pull/195))
- The Docs Library: spaces with a home each, a page tree you drag to rearrange, [[page]] links, templates, Markdown or .zip import, and archiving a page ([#197](https://github.com/AndresL230/trov/pull/197))
- Library: spaces are in A to Z order; pick up to five for your own sidebar, drag them into your order, and pin or hide cards on Library home ([#195](https://github.com/AndresL230/trov/pull/195))

**Changed**

- Ask Trov: an artifact, or a file attached to a question, opens in a narrower side panel; a width you drag to is kept ([#195](https://github.com/AndresL230/trov/pull/195))
- Roadmap: a Now / Next / Later box, accepted suggestions show at once; Unplaced restyled and agents stop landing there; Ask holds still ([#200](https://github.com/AndresL230/trov/pull/200))
- Dark mode uses the same purple accent as light mode, lifted to read on dark, in place of the green; the logo, tab icon and site banners follow ([#195](https://github.com/AndresL230/trov/pull/195))
- On a big monitor, lists, the board, My Work, the Repo dashboard and Review use the wider window; laptops look the same ([#195](https://github.com/AndresL230/trov/pull/195))
- On a 4K monitor, Trov scales itself up past a 3000px-wide window, to 1.3x at 3840; menus, tooltips, dragged cards and dialogs stay in place ([#195](https://github.com/AndresL230/trov/pull/195))
- Site: Get started and the front page describe the Library, Relay's links, Ask Trov and sharing, Trov's AI and hosts; the hero shows today's sidebar ([#198](https://github.com/AndresL230/trov/pull/198))

**Fixed**

- Sync GitHub: the menu opens again when a past sync's failure has no recorded cause; that part reads as not recorded ([#195](https://github.com/AndresL230/trov/pull/195))
- Prompt Library: after you copy a slug from the keyboard, focus stays on the copy button ([#195](https://github.com/AndresL230/trov/pull/195))
- Tickets board: a dropped card lands where the slot showed, in its own column or another, instead of at the top ([#195](https://github.com/AndresL230/trov/pull/195))
- Tickets board: a card you drag stays under the pointer instead of jumping below the window ([#195](https://github.com/AndresL230/trov/pull/195))
- Ask: if you're turned from Can continue to Can read, a change waiting for you says you can only read now ([#195](https://github.com/AndresL230/trov/pull/195))
- Ask on a phone: Delete in the threads list closes the list first, so its confirmation is not hidden under it ([#195](https://github.com/AndresL230/trov/pull/195))
- Library: a page's sub-pages fold open and shut, a dropped page lands in place, and rows highlight from their title ([#199](https://github.com/AndresL230/trov/pull/199))

## 0.11 (2026-10-16): Trov writes for you, and the Repo screen fits every setup

Trov reads what your team captures and writes the short version, the Repo screen takes the shape of your repository, and every page loads faster.

- Ask Trov: ask about your organization in plain words and get an answer built from what Trov holds, every source linked, with drafts of tickets, handoffs and doc changes for you to confirm.
- Trov writes the short version for you: your brief on My Work, where each repository stands on Repo › Summary, and a Feed record of what each session shipped, each with its sources.
- The Repo screen takes the shape of your repository, its apps and environments, opens with what needs attention, and shows the commit every deploy shipped.
- Digest e-mails are shorter and lead with your brief, and with your organization's AI on, Trov suggests a ticket's category and priority and sets filters from words you type.

**Heads up**

- Org settings › AI says whether Trov's AI is on, each provider's key and this month's use; turning it off also stops Sift and new pull request and issue summaries.
- Hosting tokens moved from Integrations to Hosting, and each environment's app metrics token to its part's editor (Org settings › Repositories › a repository › Apps). Nothing was reset.
- Tickets no longer shows declined tickets in All, on the board or in the table; pick Closed to see them.

**Upgrade notes**

- Apply migration `0058_server_ai` (one file for the whole AI build; merging to main applies it; `0070`–`0075` already shipped with #186 and #187). All additive; each part's header has its rollback.
- No new secret, var or trigger: Ask, briefs, digests and Roadmap notes run on `ANTHROPIC_API_KEY`, ratings and card suggestions on `TYPESAFE_API_KEY`; unsent Ask files are swept on the existing hourly trigger.
- Publish the Trov plugin 0.9.0 (skill text only): `claude plugin marketplace update trov`, then `claude plugin update trov@trov`. An older plugin keeps working.
- Subscribe the GitHub App to the deployment, release, create and workflow_job events (Developer settings › GitHub Apps › trov-by-trovlabs › Permissions & events). Installations need not re-approve.
- Optional, for Cloudflare deploys' commits: give the Cloudflare user API token Account › Workers CI › Read as well. Without it the commit is matched from GitHub when it can be.
- Optional, Trov's own Product block: set the Production environment's API URL to Trov's origin and paste a member's `trov_mcp_` token as its app metrics token in that part's editor.
- Smart Placement, a minified Worker and uploaded source maps (`wrangler.toml`) ship with the normal deploy; the extra GitHub and host requests fit the `:20` and `:40` budgets.
- After the deploy, check that a hashed script is served `public, max-age=31536000, immutable` and HTML is not, and compare Workers Observability wall time for the Repo dashboard and `/auth/me`.

**Added**

- Ask Trov (⌘J on any org page): answers with linked sources, charts and diagrams, file attachments, saved conversations and Save as artifact ([#178](https://github.com/AndresL230/trov/pull/178))
- Ask's write cards: confirm, edit, cancel or undo the tickets, handoffs and doc changes it drafts; Auto mode makes them at once, with Undo ([#178](https://github.com/AndresL230/trov/pull/178))
- My Work › Your brief and Repo › Summary: what you're in the middle of and where each repository stands, with sources and Wrong? ([#178](https://github.com/AndresL230/trov/pull/178))
- Suggestions on tickets, Unplaced docs and risky Review items; the Feed marks notable and breaking changes ([#178](https://github.com/AndresL230/trov/pull/178))
- Describe a filter on Tickets, the Feed and Artifacts: type what you want and Trov sets the filters, with Undo ([#178](https://github.com/AndresL230/trov/pull/178))
- The Roadmap: a sprint forecast, a note on each active sprint, a drift line, and themes for where the work went ([#178](https://github.com/AndresL230/trov/pull/178))
- Org settings › AI and Settings › Trov: the switch, each provider's key, this month's use, and how Trov answers you ([#178](https://github.com/AndresL230/trov/pull/178))
- Repo › Overview from your apps and environments: what needs attention first, each environment's state, a release view ([#186](https://github.com/AndresL230/trov/pull/186))
- An App menu and a repository menu narrow the Repo screen; Org settings › Repositories › Apps accepts the apps Trov detects ([#186](https://github.com/AndresL230/trov/pull/186))
- GitHub deployments as a host; Render, Railway and Fly.io detected from GitHub; Repo › Usage has a card per app ([#186](https://github.com/AndresL230/trov/pull/186))

**Changed**

- Digests lead with your brief, the weekly adds This week, and you can get them only when something needs you ([#178](https://github.com/AndresL230/trov/pull/178))
- Every deploy shows its commit or says it doesn't know, a failed one says why, and a rollback is marked as one ([#186](https://github.com/AndresL230/trov/pull/186))
- Faster pages and a smaller first download: far fewer database round trips, and less used screens load when opened ([#187](https://github.com/AndresL230/trov/pull/187))
- Help › What's new: 35 releases folded into 12, each with a few highlights and a short list of changes ([#190](https://github.com/AndresL230/trov/pull/190))
- Terms and Privacy cover Ask Trov and the AI features, and say exactly what each AI provider receives ([#178](https://github.com/AndresL230/trov/pull/178))
- Trov plugin 0.9.0: record-session records decisions, findings and incidents; load-context reads the repository's state first ([#178](https://github.com/AndresL230/trov/pull/178))

**Fixed**

- What's new: a release's notes run beside the whole page, so its changes start right under the title ([#188](https://github.com/AndresL230/trov/pull/188))
- Deploys reported by GitHub, and a GitHub-hosted app's earlier deploys, now show on the Repo dashboard ([#186](https://github.com/AndresL230/trov/pull/186))
- On a phone the navigation button is a full 44×44 target, and a switch keeps keyboard focus on the picked option ([#192](https://github.com/AndresL230/trov/pull/192))

**Removed**

- The digest's per-PR What / Why / Impact cards, its assigned-issue rows and the Roadmap's plan diff ([#178](https://github.com/AndresL230/trov/pull/178))

## 0.10 (2026-10-15): Hosting providers

Connect Vercel, Netlify, Render or Fly.io, and the Repo dashboard shows every part of every environment, whoever hosts it.

- Org settings has a Hosting tab: say which host runs each part of each environment and connect it once, whether Cloudflare, Railway, Vercel, Netlify, Render or Fly.io.
- Connect with Vercel and Connect with Netlify take one click; other hosts take a pasted token, and Trov says what it can do and where it is sent.
- Repo › Usage has one Hosting section for every part: its recent deploys, then traffic for a web part or CPU and memory for a service, and a dash with its reason when a host can't say.
- Trov looks for your host on your repository and suggests it when you add a part, and Vercel deploys show up as they happen.

**Upgrade notes**

- Migration `0057_hosting_providers` rebuilds `org_secrets`, moves the Cloudflare and Railway columns into parts and drops them; rollback is `scripts/hosting/0057_hosting_providers.down.sql`, run before 0042's.
- Connect Railway once on Org settings › Hosting with a workspace token, then remove the `RAILWAY_TOKEN_*` secrets; give the Cloudflare token Account › Workers Scripts › Read too, for its deploys.
- Optional, Connect with Vercel: a Vercel Integration (Redirect `<origin>/hosting/vercel/callback`, Configuration `<origin>/hosting/vercel/configure`, Webhook `<origin>/webhook/hosting/vercel`) and `VERCEL_INTEGRATION_CLIENT_ID`, `VERCEL_INTEGRATION_CLIENT_SECRET`, `VERCEL_INTEGRATION_SLUG`.
- Optional, Connect with Netlify: an OAuth application (Redirect `<origin>/hosting/netlify/callback`) and `NETLIFY_OAUTH_CLIENT_ID` / `NETLIFY_OAUTH_CLIENT_SECRET`. No trigger change: the hosting job runs on the `:40` tick.

**Added**

- Org settings › Hosting: a card per host with Connect or Manage (Test connection, Rotate, Disconnect) and a part editor per environment ([#185](https://github.com/AndresL230/trov/pull/185))
- Vercel, Netlify, Render and Fly.io join Cloudflare and Railway as hosts; AWS is listed as coming later ([#185](https://github.com/AndresL230/trov/pull/185))
- Repo › Usage › Hosting: every part's recent deploys and its traffic, or its CPU and memory, from any host ([#185](https://github.com/AndresL230/trov/pull/185))
- Detected: Trov names the host your repository's checks and deploys show, and says where its search stands ([#185](https://github.com/AndresL230/trov/pull/185))
- Vercel deploy events refresh that project straight away ([#185](https://github.com/AndresL230/trov/pull/185))
- Preview with sample data on Org settings › Hosting ([#185](https://github.com/AndresL230/trov/pull/185))

**Changed**

- Cloudflare and Railway are ordinary hosts, each connected once for the whole organization ([#185](https://github.com/AndresL230/trov/pull/185))
- Form errors float in a box under their input, and every Where to get it is numbered steps ([#185](https://github.com/AndresL230/trov/pull/185))
- Deleting an environment also deletes its parts and their deploy history ([#185](https://github.com/AndresL230/trov/pull/185))

## 0.9 (2026-10-14): Your own tags, sorted by Sift, and calmer status

Each organization keeps its own tag list that Sift helps fill, and every state is a small shape and a plain word instead of a coloured tag.

- Tags are your organization's own list in Org settings › Tags: an admin can add, rename, merge or retire a tag and give it a description and a colour.
- With Sift turned on, Trov tags the feed entries, docs and decisions that fit a new tag, suggests the ones it is less sure of, and an admin can undo a run.
- Click a tag to open its page: every item that carries it, who writes about it, what it is often seen with, and what Sift added or suggests.
- A state is now a small shape and a plain word, such as a ticket's filling circle or a priority's signal bars, and hovering one says what it means.

**Heads up**

- A feed entry with a tag that is not on your list is posted without it; the tag waits in Org settings › Tags for an admin to add, map or dismiss.
- A tag list holds up to 30 tags on Free and 50 on Pro, and states read in sentence case, for example "In progress" instead of "IN PROGRESS".
- Pull request and issue summaries are now written by Anthropic's Claude, and the Terms and Privacy Policy name Anthropic in place of Google.

**Upgrade notes**

- Migrations `0055_ai` and `0056_org_tags` (applied on merge). Before `0056`, check every stored tag is one of the six starter tags; the rollback is in its header.
- Set the new secrets `ANTHROPIC_API_KEY` (summaries) and `TYPESAFE_API_KEY` (Sift); delete `GEMINI_API_KEY` once summaries land with the Claude model.
- Trov plugin 0.8.2 (skill text only): feed tags come from the organization's list. Update it from the marketplace.

**Added**

- Org settings › Tags: the organization's own tag list, with New tag, Rename, Merge into… and Retire ([#179](https://github.com/AndresL230/trov/pull/179))
- A tag's page, a doc's Tags row, and a To review tab for the tags Sift suggests ([#179](https://github.com/AndresL230/trov/pull/179))
- Sift, automatic tagging, off until an admin turns it on, with a live progress bar and Undo for a run ([#179](https://github.com/AndresL230/trov/pull/179))
- Agents can read the organization's tags through the new list_tags tool ([#179](https://github.com/AndresL230/trov/pull/179))
- Docs for Claude on the web: add Trov as a custom connector, and use it in a chat with no repository ([#174](https://github.com/AndresL230/trov/pull/174))
- Every state shows what it means in a tooltip when you hover it ([#173](https://github.com/AndresL230/trov/pull/173))

**Changed**

- A feed entry's unknown tag becomes a suggestion for an admin instead of sending the entry to Unplaced ([#179](https://github.com/AndresL230/trov/pull/179))
- Tickets, Review, Search, the Roadmap, handoffs, artifacts, the Repo screen, Settings and the digests draw states as marks, not pills ([#173](https://github.com/AndresL230/trov/pull/173))
- Roles, "(you)", a plan's name and other plain facts are plain text instead of coloured chips ([#173](https://github.com/AndresL230/trov/pull/173))
- Pull request and issue summaries are written by Anthropic's Claude instead of Google's Gemini ([#176](https://github.com/AndresL230/trov/pull/176))

**Fixed**

- A tag page's people and related-tag bars now take each one's own colour ([#180](https://github.com/AndresL230/trov/pull/180))
- The header's breadcrumb no longer sets the page you are on smaller and lighter than the title before it ([#180](https://github.com/AndresL230/trov/pull/180))
- To review: adding or dismissing a suggestion moves only that row, at once, and confirms it like every other write (#182, #184)
- The public docs' page tabs no longer reload the whole page ([#174](https://github.com/AndresL230/trov/pull/174))
- Email digests coloured ticket statuses differently from the app ([#173](https://github.com/AndresL230/trov/pull/173))

## 0.8 (2026-10-12): Public docs, deleting your data, and plain terms

The public site and new docs are readable by search engines and AI assistants, and you can delete your account or organization yourself.

- New public docs at trov.dev/docs cover setup, connecting each agent, how Trov decides what is settled and every MCP tool, each also as plain Markdown.
- You can delete your account in Settings, and an organization's owner can delete it in Org settings, without writing to us.
- Trov loads nothing from anyone else: its fonts and diagrams come from trov.dev, and text and focus rings meet WCAG AA contrast in both themes.
- New Terms of Service and Privacy Policy, and a Refund and Cancellation Policy, say plainly who runs Trov, what is kept and how Pro renews.

**Heads up**

- Creating an account asks you to agree to the Terms and the Privacy Policy and to confirm you are 16 or older.
- Before you pay for Pro, Trov shows the per-seat total, that tax is added at checkout, and that Pro renews monthly until you cancel.
- A deletion can't be undone; signing in again afterwards starts a new, empty account, and what you wrote in other organizations stays as "Deleted user".

**Upgrade notes**

- No migration and no new secret. Before deploying, check no organization uses a newly reserved slug: `og`, `404`, `fonts`, `source`, `refunds`.
- One-time in Cloudflare: Always Use HTTPS on, a www → apex redirect, and AI Crawl Control and the managed robots.txt off for the search and assistant crawlers (`docs/deploying.md` › 10).
- Stripe dashboard, test and live: set the Terms, Privacy and refund policy URLs, cancel at the end of the period in the Customer Portal, and turn on payment receipts.
- After a dependency change, run `node scripts/licenses/notices.mjs` and commit `THIRD-PARTY-NOTICES.txt`.

**Added**

- The public pages open with their words already there, with one canonical address, share cards, a sitemap and robots.txt ([#172](https://github.com/AndresL230/trov/pull/172))
- Public docs at /docs, each page also as Markdown, plus llms.txt for AI assistants and a generated MCP tools reference ([#172](https://github.com/AndresL230/trov/pull/172))
- Errors an agent gets now carry a hint saying what to do next ([#172](https://github.com/AndresL230/trov/pull/172))
- Settings › Delete account, Org settings › Delete organization (owners), and deletion from Platform ([#172](https://github.com/AndresL230/trov/pull/172))
- A Refund and Cancellation Policy at /refunds, and a link to the source code of the version you are using ([#172](https://github.com/AndresL230/trov/pull/172))
- The email Unsubscribe link opens a page that says whose mail it stops, and changes nothing until you confirm ([#172](https://github.com/AndresL230/trov/pull/172))
- A Skip to content link on every page, labelled form fields, and screenshots that describe themselves ([#172](https://github.com/AndresL230/trov/pull/172))

**Changed**

- Fonts and the diagram renderer are served from trov.dev instead of Google Fonts and a CDN; emails use your device's fonts ([#172](https://github.com/AndresL230/trov/pull/172))
- Quiet text, links and the status colours are a little deeper to meet WCAG AA; every control shows keyboard focus ([#172](https://github.com/AndresL230/trov/pull/172))
- Rewritten Terms and Privacy Policy, consent at sign-up, and Pro's billing terms shown before checkout ([#172](https://github.com/AndresL230/trov/pull/172))
- The welcome email says digests are on from the start and has an Unsubscribe link ([#172](https://github.com/AndresL230/trov/pull/172))
- Every footer names TrovLabs, Inc. and links the Terms, Privacy, Refunds, the source and the licences ([#172](https://github.com/AndresL230/trov/pull/172))

**Fixed**

- A digest's Unsubscribe link needed a sign-in and then stopped mail for whoever was signed in ([#172](https://github.com/AndresL230/trov/pull/172))
- An address that does not exist shows Page not found instead of asking you to sign in ([#172](https://github.com/AndresL230/trov/pull/172))
- The dark theme no longer flashes white, and the home page no longer shows "Signing you in…" when signed out ([#172](https://github.com/AndresL230/trov/pull/172))
- The landing's sign-in dialog now keeps the keyboard inside it ([#172](https://github.com/AndresL230/trov/pull/172))

**Removed**

- The in-app unsubscribe screen: the old address now opens Settings and changes nothing ([#172](https://github.com/AndresL230/trov/pull/172))

## 0.7 (2026-10-11): A new front page, and one account across organizations

A new site that works on a phone, a faster Review, and GitHub and Claude Code connections shared across your organizations.

- Several organizations can connect the same GitHub account and track the same repository, each with its own copy, connecting exactly the repositories you can read.
- One Claude Code connection now covers every organization you belong to: it follows the repository you are in, or works in the organizations you tick.
- A new front page, laid out for a phone, with a tour where every screen opens at full size, and a bug button and Contact form that show exactly what they send.
- Review shows a proposed doc as it will read, with what changed marked in the text, and a card you decide folds away as the next one opens.

**Heads up**

- The Terms of Service and Privacy Policy changed on October 9, 2026: they now cover paid plans, billing, cancelling and refunds, and what a bug report stores.
- Existing Claude Code connections keep working in their one organization; add organizations, or make one follow the repository, in Settings › MCP access.
- What an organization can read on GitHub is checked when its admin connects; to drop access someone no longer has, disconnect and connect again.

**Upgrade notes**

- Migrations `0049_support_reports`, `0051_mcp_connection_orgs` (before the Worker that reads it) and `0053_installation_repos`.
- Vars: `SUPPORT_NOTIFY_EMAIL` (the inbox for bug reports; mail only with `NOTIFICATIONS_MODE = "resend"`) and `STRIPE_TAX = "on"`.
- Embedded checkout is off until `STRIPE_PUBLISHABLE_KEY` (var) is set to the publishable key of the same mode as `STRIPE_SECRET_KEY`; empty it to turn it off.
- Trov plugin 0.8.0 (needed for a connection that follows the repository), then 0.8.1 (skill text only).

**Added**

- A bug button in the top bar, Contact support in Settings and Contact on the site open one report form; Platform › Support lists the reports ([#134](https://github.com/AndresL230/trov/pull/134))
- The front page opens on Trov's banner with a live Review screen, and every tour screen opens full size with Previous and Next ([#134](https://github.com/AndresL230/trov/pull/134))
- Empty screens draw their own layout with one sentence and one action; ?preview=empty and ?preview=loading show every screen's empty or loading state ([#134](https://github.com/AndresL230/trov/pull/134))
- A Claude Code connection follows the repository or works in the organizations you tick; change it in Settings › MCP access ([#134](https://github.com/AndresL230/trov/pull/134))
- The site on a phone: a Menu sheet, forms that rise from the bottom and stay above the keyboard, swipe through the tour ([#139](https://github.com/AndresL230/trov/pull/139))
- Pay for Pro on a Trov page, in the same card as signing up; if the form cannot load, Stripe's own page is offered ([#136](https://github.com/AndresL230/trov/pull/136))
- Agents with no shell can open and add image, PDF and file artifacts up to 1 MB ([#171](https://github.com/AndresL230/trov/pull/171))

**Changed**

- Sign in and Get started are one dialog; Get started opens on a choice of plan, and choosing Pro carries on to payment ([#134](https://github.com/AndresL230/trov/pull/134))
- Terms and Privacy: a new section on plans, payment and cancellation, and pages with an In short box and contents beside the text ([#134](https://github.com/AndresL230/trov/pull/134))
- Review › Rendered shows the doc as it will read in Docs, with additions and removals marked inside paragraphs, list items and table cells ([#138](https://github.com/AndresL230/trov/pull/138))
- Review: a decided card shows its verdict and folds away, the counts drop with it, and the list keeps its scroll position ([#138](https://github.com/AndresL230/trov/pull/138))
- Several organizations can connect one GitHub account and track one repository; disconnecting in one leaves the others connected ([#171](https://github.com/AndresL230/trov/pull/171))
- Connecting GitHub takes the repositories you can read instead of refusing; Repositories says whose access it is, and Connect again adds more ([#171](https://github.com/AndresL230/trov/pull/171))
- Connecting from claude.ai preselects Manual, and handoffs, prompts and artifacts no longer assume a code repository ([#171](https://github.com/AndresL230/trov/pull/171))

**Fixed**

- A new account that signed up to buy Pro went through setup and never reached checkout ([#168](https://github.com/AndresL230/trov/pull/168))
- The first-run card snapped from a short loading card to full height when moving to the organization picker ([#134](https://github.com/AndresL230/trov/pull/134))
- On a phone, the front page's Review picture was cut off and the tour's Tickets board overflowed its cards ([#139](https://github.com/AndresL230/trov/pull/139))
- Picking a card in Review rebuilt the screen and jumped a long list back to the top ([#138](https://github.com/AndresL230/trov/pull/138))

## 0.6 (2026-10-08): Plans, the GitHub App and a guided setup

Connect GitHub by installing the Trov App, start Free or pay per seat for Pro, and a new organization opens on a guided setup.

- Connect your repositories by installing the Trov App on GitHub from Org settings › Repositories: no token to paste, no webhook to set up, and a repository is tracked with one click.
- Anyone can sign in with GitHub or Google and start a Free organization; Pro is $10 per seat a month with no minimum, bought and managed by its owner from Org settings.
- Sync GitHub opens a panel that says what it will do, shows its progress while it runs, and leaves a result everyone in the organization can read.
- A new organization opens on a guided setup: connect the repository, connect your coding agent, invite your team, one skippable step at a time.

**Heads up**

- An organization's address is shorter: trov.dev/your-org/ instead of trov.dev/o/your-org/. Old links and bookmarks still work and take you to the new address.
- AI summaries of pull requests and issues come with a monthly allowance on each plan; once it is used, new items show a short excerpt until the next month.
- If a Pro subscription ends, the organization moves to Free when the paid period ends: nothing is deleted, but adding more over a Free limit is refused.

**Upgrade notes**

- Migrations `0043_github_app`, `0044_plans`, `0045_billing`, `0046_sync_runs`, `0047_billing_seats`, `0048_plan_gifts` (all additive; the merge applies them).
- GitHub App: secrets `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`, var `GITHUB_APP_SLUG`; the App's webhook at `https://trov.dev/webhook/github/app` (checklist in `docs/architecture/github-app.md`).
- Billing: secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, var `STRIPE_PRICE_TEAM` (one per-seat Pro price; optional `STRIPE_PRICE_TEAM_YEARLY`), webhook `https://trov.dev/webhook/stripe`, portal quantities 1–50 (`docs/architecture/billing.md`).
- Secrets `GEMINI_API_KEY` (AI summaries) and `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (Google sign-in). Trov plugin 0.7.1 points at `https://trov.dev/mcp`. No trigger change.

**Added**

- Connect with GitHub on Org settings › Repositories: install the Trov App, then track the repositories it can see with one click ([#103](https://github.com/AndresL230/trov/pull/103))
- Plans: Org settings › General shows the plan, its limits and what you use, and Members shows the seats in use ([#104](https://github.com/AndresL230/trov/pull/104))
- A public pricing page at /pricing, and a pricing section on the landing page ([#105](https://github.com/AndresL230/trov/pull/105))
- Buy a plan on Stripe's page and set the organization up yourself; Manage billing opens Stripe's portal ([#106](https://github.com/AndresL230/trov/pull/106))
- The Sync panel: what a sync will do, its progress while it runs, and a result everyone can read ([#109](https://github.com/AndresL230/trov/pull/109))
- Free organizations for anyone signed in; Pro (was Team) is sold per seat and Personal is no longer offered ([#117](https://github.com/AndresL230/trov/pull/117))
- While a screen loads it shows the outline of what is coming, so pages no longer jump when the data lands ([#119](https://github.com/AndresL230/trov/pull/119))
- The guided setup at first run: repository, coding agent, team, each step skippable, with Back always there (#121, #124)
- Trov can gift an organization a plan for a set time; it moves to Free when the gift ends, with nothing deleted ([#123](https://github.com/AndresL230/trov/pull/123))
- Personal Settings shows the organization's plan and limits, your organizations, and a Session tile ([#126](https://github.com/AndresL230/trov/pull/126))
- Cancel plan opens Stripe's cancel flow directly and comes back to Trov ([#134](https://github.com/AndresL230/trov/pull/134))

**Changed**

- Google sign-up is open: any verified Google account can create an account, no invitation needed ([#120](https://github.com/AndresL230/trov/pull/120))
- An organization's address is /your-org/ (was /o/your-org/); old links redirect ([#111](https://github.com/AndresL230/trov/pull/111))
- Connecting a different GitHub App installation replaces the current one, with no Disconnect first ([#110](https://github.com/AndresL230/trov/pull/110))
- Help › Get Started is now Help › Guide, a reference on how Trov works ([#124](https://github.com/AndresL230/trov/pull/124))
- Emails take the shape of the app's first-run card, and Org settings › Members is a table (#127, #128)

**Fixed**

- Emails fit a phone's width instead of staying 680px wide ([#130](https://github.com/AndresL230/trov/pull/130))
- The app behind the guided setup no longer flashes or replays its entrance on each step ([#124](https://github.com/AndresL230/trov/pull/124))
- A GitHub App on an account that does not own the repository is named, with a Connect link, instead of failing silently ([#110](https://github.com/AndresL230/trov/pull/110))
- Tracking a repository past the plan's limit says which limit, instead of an internal error ([#106](https://github.com/AndresL230/trov/pull/106))

## 0.5 (2026-10-06): Trov, with organizations

Canopy is now Trov, and it runs for any number of teams: each has its own organization, invites its own people, and you switch between them.

- Canopy is now called Trov, with a new logo, in the app, on the site, in every email and in the Claude Code plugin; everything you had is where it was.
- Trov holds more than one organization, each with its own docs, tickets, roadmap, feed and the rest; the switcher at the top of the sidebar moves between them.
- Org settings is where an organization is run: invite people by GitHub login or email, set roles and titles, and set its repositories, environments and credentials.
- Connecting Claude Code is per organization: you pick the organization when you allow the connection, and Settings › MCP access shows which one each app reaches.

**Heads up**

- The Claude Code plugin is now called Trov: remove the old Canopy plugin, install Trov with the commands in Settings › MCP access, then sign in again.
- Page addresses start with your organization, and old links still open. Maintenance is split: Unplaced is in Triage, people and digest settings are in Org settings.
- Admin now means admin or owner of the organization you're in; if you lost an action you had, ask an owner to make you an admin in Org settings › Members.

**Upgrade notes**

- Migrations `0041_trov_name` and `0042_organizations` (one all-or-nothing file): export the database and run `node scripts/mt/verify-migration.mjs` first; rollback is `scripts/mt/rollback/0042_organizations.down.sql`.
- Set the `TROV_KEK` secret (32 random bytes, base64) before deploying: it encrypts every stored credential, so keep a copy. Then re-enter the old Worker secrets per org in Org settings › Integrations.
- Verify trov.dev as a Resend sending domain before `0041_trov_name`: all mail goes from `hello@trov.dev`. Run the Worker on Workers Paid (the cron spends up to 900 subrequests).
- Trov plugin 0.7.0 renames the plugin and its MCP server to `trov`: everyone reinstalls (`/plugin install trov@trov`) and authenticates again.

**Added**

- Organizations, each with its own content and its own ticket and handoff numbers, and the switcher in the sidebar
- Org settings: Members, Repositories, Environments, Integrations, Notifications, General and a setup checklist
- Invitations by GitHub login or email, sent by Trov and naming the organization, with Resend in Members
- Write-only credentials per organization: once saved, only the last four characters show
- An organization image, uploaded in Org settings › General or taken from the main repository owner's GitHub picture
- Platform, for whoever runs Trov: add, suspend and audit organizations
- Terms of Service and Privacy Policy pages, linked from the site's footer
- The Trov mark in the app, on the site, in the tab icon and in emails

**Changed**

- Canopy is renamed Trov everywhere; your theme and sidebar settings carry over, and tokens already issued keep working
- Page addresses start with the organization; old links open in your organization
- Maintenance is split: Unplaced moves to Triage, People to Org settings › Members, digest settings to Notifications
- Admin is a role in the organization you're in, set by an owner in Members
- Signing in with GitHub no longer requires being in a particular GitHub organization
- Connecting Claude Code picks an organization, and Settings › MCP access shows each app's
- The digest's sender is a name your admin picks; mail goes out from Trov's own address
- A few actions have a daily limit per person, and Trov says when you can try again

**Fixed**

- Switching tabs in Org settings or Platform no longer replays the screen's entrance
- Artifact previews and downloads work for a person in several organizations
- Settings › Account no longer cuts off "Signed in as …" on a narrow tile

## 0.4 (2026-09-27): The board, My Work tiles and person cards

Tickets open on a board, My Work becomes tiles, the Roadmap gets a timeline, and every name opens that person's card.

- Tickets open on a board: drag a card to another column or a new spot in its column, and the order is saved for everyone.
- My Work is a set of tiles (tickets for you, what needs your review, your sessions, the repo, your library), and the Roadmap gains a Timeline of every sprint.
- Search everything from the sidebar as you type, and feed entries carry a short brief, so the Feed reads as a list for people.
- Click anyone's name to see their card with photo, role and GitHub, and upload your own photo in Settings › Profile.

**Heads up**

- The Roadmap's plan narrative is limited to 800 characters, so it stays a short Now / Next / Later; the detail lives in each sprint.
- Trov opens in the Light theme until you pick one, and the Midnight theme is gone (if you had picked it, you get Dark).
- Settings no longer makes MCP tokens: agents connect by signing in in the browser. Tokens you already use keep working.

**Upgrade notes**

- Migrations `0033_ticket_testing_rank`, `0034_feed_brief_artifact_cap`, `0035_library_and_sprint_dates` and `0036_person_profiles`.
- Plugin 0.6.3 → 0.6.8 over these versions (0.6.8 is the last).

**Added**

- A ticket board with saved drag order, and an optional Testing status between In progress and Done ([#78](https://github.com/AndresL230/trov/pull/78))
- Search and a Filter menu on the ticket queue: assignee, category, priority and sprint ([#78](https://github.com/AndresL230/trov/pull/78))
- A short brief on every feed entry; the Feed opens For reading, with For agents for the full record ([#83](https://github.com/AndresL230/trov/pull/83))
- New version on an artifact's page: edit its text or upload a replacement file ([#82](https://github.com/AndresL230/trov/pull/82))
- My Work's tiles, and This week and Waiting on review beside the Feed ([#84](https://github.com/AndresL230/trov/pull/84))
- Roadmap › Timeline, and real sprint start dates picked from a calendar ([#84](https://github.com/AndresL230/trov/pull/84))
- Search from the sidebar, with results grouped by kind as you type ([#84](https://github.com/AndresL230/trov/pull/84))
- Delete a prompt or an artifact you made, after a confirmation, with Undo ([#84](https://github.com/AndresL230/trov/pull/84))
- Person cards, photo upload, and roles that admins set in Maintenance › People ([#89](https://github.com/AndresL230/trov/pull/89))
- Delete a ticket filed in Trov, and discard a GitHub login that isn't on the team ([#89](https://github.com/AndresL230/trov/pull/89))
- Agents can add or remove a ticket's assignees ([#89](https://github.com/AndresL230/trov/pull/89))

**Changed**

- Tickets move freely between statuses, so a done or declined ticket can be reopened ([#88](https://github.com/AndresL230/trov/pull/88))
- One card look across the app, a new light theme, and Geist type outside the sidebar (#84, #86)
- Maintenance, Roadmap and Repo sections are tab bars at the top of the page ([#89](https://github.com/AndresL230/trov/pull/89))
- Settings is one even grid, and MCP access walks you through the browser sign-in ([#89](https://github.com/AndresL230/trov/pull/89))

**Fixed**

- The Feed's time range now filters ([#83](https://github.com/AndresL230/trov/pull/83))
- Your picture and name no longer change with the way you signed in ([#89](https://github.com/AndresL230/trov/pull/89))

## 0.3 (2026-09-25): Artifacts, browser sign-in and GitHub issues

Agents keep their pages as artifacts, connect by signing in through the browser, and every GitHub issue becomes a ticket.

- Artifacts: Trov stores, versions and shares the pages agents produce, and you can compare two versions and ratify the one you stand behind.
- Agents connect by signing in through the browser, with no token to paste, and you can revoke any connected app.
- Docs can carry images, shown in Review as added or removed.
- Every GitHub issue shows up as a ticket that follows its issue's close and reopen, and any member can create, complete or delete a sprint.

**Upgrade notes**

- Migrations `0029_oauth`, `0030_artifacts`, `0031_doc_images` and `0032_ticket_source`; create the R2 bucket `canopy-artifacts` before the first deploy with its binding.
- After 0032, run Sync GitHub once to mirror the issues already open.
- Plugin 0.4.0 → 0.6.1; `artifact_create` is renamed `upload_asset` with no alias, so agents must update the plugin.

**Added**

- Knowledge › Artifacts: browse, open, compare and ratify pages; agents publish and link them to tickets and sprints ([#72](https://github.com/AndresL230/trov/pull/72))
- A ticket's page lists its artifacts, and a page can be kept private to its author ([#72](https://github.com/AndresL230/trov/pull/72))
- Get Started as an onboarding path with an On this page list, and figures that open full size ([#73](https://github.com/AndresL230/trov/pull/73))
- Browser sign-in for agents, and Connected apps in Settings with Revoke
- Images in docs, uploaded by agents, opening full size on a click ([#74](https://github.com/AndresL230/trov/pull/74))
- GitHub issues mirrored as tickets, with a locked link back to the issue ([#75](https://github.com/AndresL230/trov/pull/75))
- Edit any ticket's title and description ([#75](https://github.com/AndresL230/trov/pull/75))
- Delete a sprint from its page; its tickets move to the backlog ([#65](https://github.com/AndresL230/trov/pull/65))

**Changed**

- The ticket page is laid out like the sprint page, with the properties rail beside the title ([#71](https://github.com/AndresL230/trov/pull/71))
- Agents can create, complete and delete sprints for every member; only the plan rewrite stays admin-only ([#65](https://github.com/AndresL230/trov/pull/65))
- The ticket queue's filters are themed menus, not the browser's dropdowns ([#76](https://github.com/AndresL230/trov/pull/76))

**Fixed**

- A page or SVG opened in its own tab could run script on Trov's address ([#72](https://github.com/AndresL230/trov/pull/72))
- A mirrored issue is never created twice, whatever case GitHub spells the repository in ([#75](https://github.com/AndresL230/trov/pull/75))

## 0.2 (2026-09-23): Tickets, the Repo dashboard and handoffs

Tickets and sprints, a Repo dashboard, handoffs between sessions, Google sign-in and email digests.

- Tickets: file, assign, link and discuss work in one queue, as a table or a board, grouped into sprints a person confirms done.
- Monitor › Repo shows code, CI, deploys and usage, and says "not connected" instead of guessing when a source is missing.
- Handoffs pass a task's context to the next session, and the Prompt Library keeps reusable prompts a person publishes.
- Sign in with Google or GitHub, pick your handle, and get daily or weekly email digests you can turn off in one click.

**Heads up**

- Your GitHub login became your handle; you can pick a different one in Settings › Profile.
- Milestones became sprints, and agents can no longer propose roadmap items.

**Upgrade notes**

- Migrations `0021_notifications`, `0022_notification_bodies`, `0023_persons` (one-way: migrate, then deploy), `0024_tickets`, `0025_sprints` (renames milestones; migrate and deploy together).
- Migrations `0026_token_hint`, `0027_repo_capture`, `0028_handoffs_prompts`; the GitHub OAuth scope adds `user:email`.
- Usage source secrets `CF_ANALYTICS_*`, `RAILWAY_TOKEN_*`, `SAPLING_METRICS_TOKEN`; subscribe the repo webhook to deployment statuses, check runs, workflow runs, reviews and statuses.
- Crons: two hourly digest triggers and the `*/10 * * * *` repo cron — run `wrangler triggers deploy` after the merge.

**Added**

- Handoffs and the Prompt Library, on the web and for agents; unclaimed handoffs expire after 7 days ([#69](https://github.com/AndresL230/trov/pull/69))
- Settings › Get connection command: a token plus the exact setup for Claude Code, Codex or .mcp.json ([#66](https://github.com/AndresL230/trov/pull/66))
- Remove a link from a ticket, and propose a new doc from Docs › New doc (#67, #69)
- The Repo dashboard: Overview, Code, CI, Usage and Planning tabs, with Poll now for admins (#53, #56, #62, #63)
- Agents can read the Repo dashboard ([#62](https://github.com/AndresL230/trov/pull/62))
- A new sidebar with sections, a ⌘K search box and a collapsing rail ([#53](https://github.com/AndresL230/trov/pull/53))
- A landing page for signed-out visitors, with sign-in as a dialog ([#49](https://github.com/AndresL230/trov/pull/49))
- Settings lists your MCP tokens with last-used times, and each can be revoked ([#50](https://github.com/AndresL230/trov/pull/50))
- Tickets and sprints, and the Ticket queue email digest ([#44](https://github.com/AndresL230/trov/pull/44))
- Agents can file tickets and work the ones assigned to their person ([#48](https://github.com/AndresL230/trov/pull/48))
- A welcome email and a Get Started landing for new members ([#47](https://github.com/AndresL230/trov/pull/47))
- Sign in with Google for invited teammates; link GitHub and Google to one account ([#41](https://github.com/AndresL230/trov/pull/41))
- Email digests for My Work, Review and roadmap changes, with one-click unsubscribe and admin previews (#34, #37)

**Changed**

- Settings is one bento screen; emails share one banner and support dark mode (#43, #50, #39)
- Tighter corners across the app, and feed entries render as formatted text (#62, #63)

**Fixed**

- Clicking a button low on a long screen no longer jumps the page to the top ([#38](https://github.com/AndresL230/trov/pull/38))
- The weekly digest trigger used weekday 0, which Cloudflare rejects ([#35](https://github.com/AndresL230/trov/pull/35))
- A real DOWN health reading from a manual ping is no longer dropped ([#62](https://github.com/AndresL230/trov/pull/62))

**Removed**

- The agent-proposed roadmap (milestone proposals) ([#44](https://github.com/AndresL230/trov/pull/44))

## 0.1 (2026-07-10): Foundations

The first Canopy: agents propose context through a gate, people confirm it, and the team reads it on My Work, Docs and the Roadmap.

- Agents connect over MCP to search, add to the feed, propose doc changes and record a whole session; a person promotes or rejects.
- Install Canopy into Claude Code as one plugin: the skills arrive and the connection is set up for you.
- My Work shows your assigned issues and merged pull requests as short summaries; the Roadmap is an admin-written plan.
- Review is one queue for proposals and draft decisions, and Docs has Technical and Product spaces with an outline.

**Upgrade notes**

- Migrations `0008_fts` through `0020_docs_space_vocab`.
- Secrets `GITHUB_WEBHOOK_SECRET`, `GITHUB_SERVICE_TOKEN` and `GEMINI_API_KEY`; add the GitHub webhook (pull requests and issues).

**Added**

- Feed, Docs, Roadmap, Search and Triage, with GitHub sign-in and light, dark and Midnight themes ([#1](https://github.com/AndresL230/trov/pull/1))
- Search with authority flags, and Triage to reject, discard or assign what agents staged ([#2](https://github.com/AndresL230/trov/pull/2))
- Agents record a whole session in one call ([#3](https://github.com/AndresL230/trov/pull/3))
- The Canopy plugin for Claude Code ([#5](https://github.com/AndresL230/trov/pull/5))
- Admins sync PRs and issues from GitHub, with a progress bar (#9, #14)
- Review with unified, side-by-side and rendered diffs; Maintenance for unplaced items and unknown logins (#15, #16, #17)
- Issue summaries on My Work ([#18](https://github.com/AndresL230/trov/pull/18))
- Get Started is a tour of every screen ([#32](https://github.com/AndresL230/trov/pull/32))

**Changed**

- My Work and the Roadmap read captured GitHub activity instead of calling GitHub live ([#8](https://github.com/AndresL230/trov/pull/8))
- PR cards read as What changed / Why / Impact, summarized by Gemini (#27, #28)
- Docs pages expand to their headings, and the outline follows your scroll (#25, #29)
- The screen you are on is in the URL, so a reload stays there ([#29](https://github.com/AndresL230/trov/pull/29))

**Fixed**

- A stored XSS through an agent-controlled doc slug in Triage ([#2](https://github.com/AndresL230/trov/pull/2))
- Searching from an agent failed in production ([#7](https://github.com/AndresL230/trov/pull/7))
- Sync GitHub could hang or report 0 of 0 on a bad token (#19, #26)
- Feed chips show `#321` and a short SHA instead of a full URL ([#31](https://github.com/AndresL230/trov/pull/31))

**Removed**

- The four-tab Triage screen, replaced by Review and Maintenance ([#15](https://github.com/AndresL230/trov/pull/15))
