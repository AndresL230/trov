# Trov docs

Start here. The overview and glossary below are short; the files in `architecture/` are the detailed,
per-area references. When code and a doc disagree, the code wins: fix the doc in the same pull request.

## Architecture overview

- **One Worker, one origin.** `src/index.ts` is a Cloudflare Worker. Its `fetch` serves the HTTP API (Hono,
  `src/routes.ts`), the MCP endpoint at `/mcp` (`src/mcp.ts`), the GitHub webhooks, and the web app's static
  files through the `ASSETS` binding. Its `scheduled` handler runs three crons: the repo dashboard every ten
  minutes, and the daily and weekly email digests.
- **Storage.** D1 (SQLite) holds everything; it is reached only through `src/data/`. R2 holds artifacts,
  doc images and avatars. The schema is the append-only SQL files in `migrations/`.
- **Web app.** `web/` is a TypeScript SPA with no framework, built by Vite into `web/dist`. Code both sides
  import lives in `shared/`.
- **Three ways in.** A session cookie for people (GitHub or Google sign-in), a bearer token on `/mcp` for
  agents (OAuth, or a pasted `trov_mcp_` token), and an HMAC signature on webhooks.
- **Tenancy.** Every row belongs to one organization, and every tenant query binds its `org_id`. A
  superadmin runs the platform but has no access to an organization's content.
- **The write model.** Knowledge an agent sends (doc changes, decisions, feed entries) goes through the
  gate in `src/consumer.ts`. Doc changes and decisions then wait for a person to confirm them in the web app (MCP
  cannot); feed entries appear at once. Authored work (tickets, plans,
  handoffs, artifacts) and computed data (progress, summaries, repo metrics) are written directly.
- **Optional services.** GitHub App, Stripe, Resend, Anthropic and the Daytona sandbox Worker
  (`workers/sandbox/`) each turn a feature on. Without them the app still runs; see
  [`architecture/env.md`](architecture/env.md).

## Glossary

| Term | Meaning |
| --- | --- |
| Organization (org) | A team's workspace. Everything belongs to one; people join by membership with a role (owner, admin, member). |
| Gate | `src/consumer.ts`. Every agent-proposed write passes it: replay-safe, deduplicated by content hash, typed `new` / `edit` / `rewrite`, refused when it cannot be placed. |
| Staged | A doc change or decision written by an agent but not yet official. Reads flag it (`staged_pending`, `unpromoted`, `draft`); only `live` is settled. |
| Review | The web screen where people act on what is staged. |
| Promote | Make a staged doc version the live doc. People only, never MCP. |
| Ratify | Accept a decision (ADR) draft, or an artifact, as official. People only. |
| Reject | Decline a staged doc version or a draft decision. Soft: the row stays. |
| Triage / Unplaced | The queue for items that could not be placed (from older plugins). A person places or discards each one. The gate now refuses instead of sending items here. |
| Feed | The activity log: what agents and people shipped, in short entries with tags. |
| Space | A section of the Docs Library (for example `engineering`, `product`). Every doc lives in one. |
| Artifact | A stored, versioned page an agent or person made (HTML, markdown, diagram, image, PDF, file), linked to the work it came from. |
| Handoff | An addressed message from one session or person to another, so the next session can pick up the work. Claimed by the receiver; not knowledge, never staged. |
| Agent link | A short-lived line between two live agent sessions to exchange notes. |
| Hold | One session's lease on a named resource (a port, a build slot, a shared database), so other sessions know it is in use. |
| Sprint, ticket, plan | The team's authored work: the roadmap plan, sprints, and tickets. Written directly, never staged. |
| Superadmin | The platform operator role. Manages organizations and plans; no implicit access to their content. |
| Scenario | A named local seed (`team`, `empty`, `free-at-cap`, `pro`, `hosting`) for development. |

## Area references (`architecture/`)

| File | What it covers |
| --- | --- |
| [`abuse-limits.md`](architecture/abuse-limits.md) | Rate limits, the mail sender, what a stranger with an account can and cannot do. |
| [`ai.md`](architecture/ai.md) | Server-side AI: where a model may be called, the AI pass, its kinds and evals, the AI switch. |
| [`artifacts.md`](architecture/artifacts.md) | Artifacts and doc images, stored in R2. See also [`artifact-contract.md`](artifact-contract.md). |
| [`ask.md`](architecture/ask.md) | Ask Trov, the chat: routes, streaming contract, tables, the screen. |
| [`auth-identity-people.md`](architecture/auth-identity-people.md) | Sign-in, MCP OAuth, identities, persons, avatars, roles. |
| [`billing.md`](architecture/billing.md) | Stripe checkout and Pro per-seat billing. |
| [`data-layer.md`](architecture/data-layer.md) | Tenant and platform contexts, how a bearer call picks its org, background jobs. |
| [`docs-library.md`](architecture/docs-library.md) | The Docs Library: spaces, the page tree, links, Markdown import. |
| [`env.md`](architecture/env.md) | Every secret, var and binding the Worker reads, and what happens without it. |
| [`feed-and-search.md`](architecture/feed-and-search.md) | The feed brief, the FTS `query` engine, quick search, tags. |
| [`github-app.md`](architecture/github-app.md) | The GitHub App: install flow, installation tokens, its webhook. |
| [`handoffs-prompts.md`](architecture/handoffs-prompts.md) | Handoffs, the Prompt Library, agent links and resource holds. |
| [`hosting-providers.md`](architecture/hosting-providers.md) | One interface over hosting providers (Cloudflare, Vercel, Netlify, Fly.io, Render, Railway, AWS). |
| [`ingestion-gate.md`](architecture/ingestion-gate.md) | The gate and the staged-write model: what is refused, staged, promoted. |
| [`layout.md`](architecture/layout.md) | Where every file and migration lives. |
| [`local-dev.md`](architecture/local-dev.md) | The local seed, its scenarios, and signing in as anyone locally. |
| [`notifications.md`](architecture/notifications.md) | Email: digests, invites, welcome mail, the outbox. |
| [`organizations.md`](architecture/organizations.md) | The operator's guide: orgs, memberships, roles, invites, deleting an account or org. |
| [`plans.md`](architecture/plans.md) | Plans, limits and grants. |
| [`projects.md`](architecture/projects.md) | Projects: pins, instructions, members, Ask in a project. |
| [`repo-apps.md`](architecture/repo-apps.md) | Apps on the Repo screen, detection, environments, releases. |
| [`repo-dashboard.md`](architecture/repo-dashboard.md) | The Repo dashboard: capture, the repo cron, pollers. |
| [`roadmap-my-work.md`](architecture/roadmap-my-work.md) | The roadmap plan, sprints, progress, My Work and Home. |
| [`sandboxes.md`](architecture/sandboxes.md) | Sandboxes over MCP and the trov-sandbox Worker (Daytona). |
| [`security-range.md`](architecture/security-range.md) | The disposable local stack to attack instead of production. |
| [`support.md`](architecture/support.md) | Bug reports and the Contact form, Platform › Support. |
| [`sync.md`](architecture/sync.md) | The Sync GitHub button and its record. |
| [`tickets.md`](architecture/tickets.md) | Tickets, the board, agent ticket writes, the GitHub issue mirror. |
| [`web-ui.md`](architecture/web-ui.md) | Web UI rules (sidebar, tabs, marks, motion, corners) and the public pages. |

## Other folders

- [`deploying.md`](deploying.md): how trov.dev is deployed, verified and rolled back.
- `history/`: build specs and audits from before the rename to Trov. Historical; the code wins.
- `superpowers/`: dated design specs and implementation plans from past builds. Historical.
- `security/`: a past internal security audit and its fixes.
- `testing/`: manual test logs and screenshots from past builds.
- `design/`: a design prompt.
