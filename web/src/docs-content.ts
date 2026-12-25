// ── The public docs: setup, connecting a client, concepts ───────────────────
// docs/architecture/web-ui.md › Docs for people and agents. Each docs page of shared/site-pages.ts is ONE
// Markdown text, built here: the build serves it as-is at `/docs/<page>.md` (and in /llms-full.txt) and
// renders the HTML page from it (web/src/docs.ts) — so the two can never say different things.
//
// The shape every page follows, which docs.ts relies on: `# <title>`, a blank line, the lede (one
// paragraph: the page's description in shared/site-pages.ts, word for word), then `## ` sections.
//
// TRUE TO THE CODE. Nothing here may claim what Trov does not do. Where a fact can drift it is not typed:
// prices and limits come from shared/plans.ts + shared/pricing.ts, the commands from web/src/mcp-connect.ts,
// the endpoint from SITE_ORIGIN, the tools from the server's own list (docs-tools.ts), the changelog from
// web/src/releases.ts (docs-changelog.ts). The rest restates what the code and docs/architecture/ say:
// auth-identity-people.md (sign-in, OAuth, tokens), ingestion-gate.md (the gate), tickets.md, the skills
// in plugins/trov/skills/. The FAQ names its own sources (`faqEntries`). The other clients' config formats are those clients' own (verified against
// their documentation on 2026-10-12, see web-ui.md); a client Trov's OAuth server cannot serve is said so.
// PURE: no DOM, so the build runs it in Node and a test reads it.

import { DOCS_PAGES, SITE_ORIGIN, siteUrl, type SitePage } from "@shared/site-pages";
import { DEMO_PATH } from "@shared/orgs";
import { LIMITS, PLANS, FREE_PLAN, UPGRADE_PLAN, limitPhrase, seatsPhrase, type LimitKey } from "@shared/plans";
import { PRICING, formatPrice } from "@shared/pricing";
import { ARTIFACT_INLINE_BINARY_MAX } from "@shared/artifacts-core";
import { LINK_DRAFT_TTL_MS, LINK_IDLE_MS, LINK_LIVE_MAX, LINK_NOTE_MAX, LINK_NOTES_PER_SIDE, LINK_OPEN_TTL_MS, LINK_REQUEST_TTL_MS } from "@shared/links";
import { HANDOFF_READING_MAX, HANDOFF_TTL_MS } from "@shared/handoffs";
import { LEGAL_ENTITY, LEGAL_STATE, PRIVACY_PATH, TERMS_PATH } from "@shared/legal-core";
import { HOLD_CAPACITY_MAX, HOLD_LEASE_DEFAULT_MIN, HOLD_LEASE_MAX_MIN, HOLD_LIVE_MAX } from "@shared/holds";
import { PLUGIN_INSTALL, CONNECTION_NOTE, browserConnectCommand } from "./mcp-connect";
import { SELF_HOSTING_GUIDE, TROV_REPO } from "./site-chrome";
import { mcpToolsMarkdown } from "./docs-tools";
import { changelogMarkdown } from "./docs-changelog";
import { isSelfHosted, signInProviders } from "./instance";

/** The MCP endpoint every client connects to. */
export const MCP_URL = `${SITE_ORIGIN}/mcp`;
/** The environment variable the token examples read (the Guide's troubleshooting names the same one). */
export const TOKEN_ENV = "TROV_MCP_TOKEN";

const FREE = PLANS[FREE_PLAN];
/** "for up to 3 people", "for one person", "for any number of people". */
const forWhom = (seats: number | null): string => { const s = seatsPhrase(seats); return s.startsWith("for ") ? s : `for ${s}`; };
const PRO = PLANS[UPGRADE_PLAN];
const PRO_PRICE = `${formatPrice(PRICING[UPGRADE_PLAN].price ?? 0)} ${PRICING[UPGRADE_PLAN].per}`;
/** What every organization of a self-hosted instance has (src/plans: it reads as Enterprise). */
const OWN = PLANS.enterprise;
/** "GitHub", "Google" or "GitHub or Google": the sign-in this build's instance offers (instance.ts). */
const providerWords = (): string => signInProviders().map((p) => (p === "github" ? "**GitHub**" : "**Google**")).join(" or ");

const fence = (lang: string, body: string): string => `\`\`\`${lang}\n${body}\n\`\`\``;
const json = (v: unknown): string => fence("json", JSON.stringify(v, null, 2));
const page = (key: string): SitePage => {
  const p = DOCS_PAGES.find((d) => d.key === key);
  if (!p) throw new Error(`docs-content: no docs page "${key}" in shared/site-pages.ts`);
  return p;
};
/** A link to another docs page, by key: its tab name and ABSOLUTE address, so the Markdown stands on its
 *  own (in /llms-full.txt, or saved by an agent); the HTML render makes a link to the site relative. */
const to = (key: string, text?: string): string => `[${text ?? page(key).nav}](${siteUrl(page(key).path)})`;
const PRICING_URL = siteUrl("/pricing");
/** A page's name: its `<title>` without the site's (shared/site-pages.ts), so the two are one text. */
export const docsTitle = (p: SitePage): string => p.title.replace(/ · [^·]*$/, "");
const head = (key: string): string => `# ${docsTitle(page(key))}\n\n${page(key).description}`;
const HOUR_MS = 60 * 60 * 1000;
/** "an hour", "24 hours", "7 days": a link's time limit (shared/links.ts) in words. */
const span = (ms: number): string => ms === HOUR_MS ? "an hour" : ms % (24 * HOUR_MS) === 0 && ms > 24 * HOUR_MS ? `${ms / (24 * HOUR_MS)} days` : `${ms / HOUR_MS} hours`;

/** Every new page that leans on the plugin's skills says how they reach someone's own instance: the plugin connects to
 *  the hosted service (SELF_HOSTING.md › The Claude Code plugin). Nothing on trov.dev. */
const ownInstancePlugin = (): string[] => isSelfHosted()
  ? [`The Trov plugin connects to the hosted service. To run its skills against this instance, install it from a fork ([SELF_HOSTING.md](${SELF_HOSTING_GUIDE}) › The Claude Code plugin). Without it every tool still works, but you ask for each step yourself.`]
  : [];

// ── Set up Trov ──────────────────────────────────────────────────────────────

function setup(): string {
  const self = isSelfHosted();
  return [
    head("docs-setup"),
    `Trov is one place for you and your coding agents: docs in a Library of spaces, decisions, the roadmap, a ticket queue, handoffs, deploys and a feed of what shipped. It is shared memory: people and their agents read and write the same thing. Agents propose changes to docs and decisions; a person confirms what becomes official (${to("docs-concepts", "Concepts")}).`,
    "## 1. Sign in",
    // Someone's own instance (SELF_HOSTING.md) is not trov.dev: its address, its providers, no plans to buy.
    self
      ? `Open [this instance](${SITE_ORIGIN}/) and sign in with ${providerWords()}. Signing in creates your account the first time. If the instance lets in only the people its operator allows, ask an admin for an invitation.${signInProviders().includes("google") ? " Google sign-in takes an address Google has verified." : ""}`
      : `Go to [trov.dev](${SITE_ORIGIN}/) and choose **Get started**. Sign in with **GitHub** or **Google**: either one creates your account the first time, and no invitation is needed. Google sign-in takes an address Google has verified. To look around first, [open the demo](${siteUrl(DEMO_PATH)}): the app with an example organization, and no account.`,
    "The first time, you pick a **handle** (prefilled with your GitHub login) and a color. The handle is how work is attributed to you everywhere, including everything your agent writes. Both can be changed later in Settings › Profile, and Settings › Account links the other provider, so either one signs you in.",
    "## 2. Create or join an organization",
    self
      ? "Everything in Trov belongs to an organization: its docs, decisions, tickets, roadmap, feed and members. Each organization's data is its own: in Trov, only its members and the agents they connect can read its content. The instance's admins see an organization's name, members and usage, not its content."
      : `Everything in Trov belongs to an organization: its docs, decisions, tickets, roadmap, feed and members. Each organization's data is its own: in Trov, only its members and the agents they connect can read its content. Trov's operators see an organization's name, members and usage, not its content; the [Privacy Policy](${siteUrl("/privacy")}) says who else processes it.`,
    [
      "- **Join one.** An admin invites your GitHub login or email address from Org settings › Members. The invitation shows the next time you open Trov.",
      self
        ? "- **Create one.** Anyone signed in can create an organization. There are no plans to buy on this instance: every organization has all of Trov."
        : `- **Create one.** Anyone signed in can create a ${FREE.name} organization (one they own at a time). ${FREE.name} is ${forWhom(FREE.entitlements.seats)}; ${PRO.name} is bought per seat, at ${PRO_PRICE}. Every plan is all of Trov: plans differ only in their limits ([pricing](${PRICING_URL})).`,
    ].join("\n"),
    "A new organization opens on its **guided setup**, one step at a time and every step skippable: an owner or admin connects a repository, connects their coding agent and invites the team; a member connects their coding agent. Help › Guide links back to it.",
    "## 3. Connect GitHub",
    "In the guided setup, or later in **Org settings › Repositories**, choose **Connect with GitHub**. That installs the Trov GitHub App on the GitHub account that owns your repository (or links an installation that is already there), and you pick the repository from the ones you can read. There is no token to paste and no webhook to add. Connecting is approved on GitHub, so an owner or admin who signed up with Google links a GitHub account first.",
    "With a repository connected:",
    [
      "- the repository's GitHub issues show up as tickets, each linked back to its issue; closing or reopening the issue closes or reopens its ticket, and everything else about it is edited in Trov;",
      "- pull requests, checks, deploys and pushes are captured as they happen, for My Work and the Repo dashboard (deploys, CI, drift and usage);",
      "- an agent connection that follows the repository knows which organization to act in from the repository it is working in;",
      "- Ask Trov can read the repository on GitHub (files, pull requests, issues, commits and checks) when a question needs it, once an admin turns on its GitHub lookups in Org settings › AI. They are off until then, and each person's questions reach only what their own GitHub account can read.",
    ].join("\n"),
    self
      ? `An organization can connect up to ${OWN.entitlements.repositories} repositories, unless the instance's admin sets another limit for it. On an instance with no GitHub App of its own, an admin connects a repository with a GitHub token instead.`
      : `How many repositories an organization can connect is a plan limit (${FREE.name}: ${FREE.entitlements.repositories}, ${PRO.name}: ${PRO.entitlements.repositories}).`,
    "To see deploys and usage from where your app runs, an admin opens **Org settings › Hosting**, says which host runs each part of each environment (Cloudflare, Railway, Vercel, Netlify, Render or Fly.io) and connects each host once. Repo › Usage then shows every part's recent deploys, then traffic for a web part or CPU and memory for a service, wherever the host reports them.",
    "## 4. Connect your coding agent",
    "Your agent reaches Trov over the Model Context Protocol (MCP). You connect it by signing in to Trov in your browser, once; from then on it acts as you: it sees what you see, and what it writes is recorded as yours.",
    ...(self
      ? ["For **Claude Code**, add the Trov server. (The Trov plugin connects to the hosted service, not to this instance.)", fence("bash", browserConnectCommand(MCP_URL))]
      : ["For **Claude Code**, install the Trov plugin. It wires up the MCP server and adds the skills that run the loop below:", fence("text", PLUGIN_INSTALL)]),
    "Then run `/mcp`, choose **trov**, then **Authenticate**. Your browser opens Trov: choose how the connection picks an organization, then click **Allow**. The connection is listed in Settings › MCP access under Connected apps, where **Revoke** disconnects it at once.",
    CONNECTION_NOTE,
    `Any other MCP client (Claude Desktop and claude.ai, ChatGPT, Cursor, VS Code, Codex, Windsurf) connects to the same address, \`${MCP_URL}\`: setup to copy for each is in ${to("docs-connect", "Connect an MCP client")}.`,
    `In a chat (claude.ai on the web, Claude Desktop, ChatGPT) Trov is a custom connector or app. There is no plugin and no repository there, so the Allow page suggests **manual**: you tick the organizations it may use and where it starts. ${to("docs-connect", "Connect an MCP client")} › ${CHAT_SECTION} says what a chat can and cannot do.`,
    "## 5. Your first session",
    [
      "1. **Start.** With the Claude Code plugin, start as you always do: before your agent touches an area the team already knows, it reads what Trov has on it (the `load-context` skill), and lists any handoffs waiting for you. With another client, ask it to check Trov first.",
      "2. **Work.** Ask “what’s on my plate?” for your tickets. Your agent can update the tickets assigned to you.",
      "3. **Say “record this session” when you’re done.** Nothing is recorded unless you ask. It sends one batch. Doc changes and decisions wait in **Review** until a person approves them; feed entries appear in the feed at once.",
    ].join("\n"),
    `In a chat there are no skills, so ask in words: “what’s on my plate in Trov?”, “what does Trov say about billing?”, “any handoffs waiting for me?”. The agent reads and stages exactly as above; it cannot read \`git\`, so to record shipped work give it the pull request or commit.`,
    `Not using Claude Code's plugin? Put the snippet from ${to("docs-connect", "Connect an MCP client")} › Tell your agent how to use Trov in your project's \`AGENTS.md\` or \`CLAUDE.md\`, so any agent follows the same loop.`,
    "## After your first session",
    [
      "- **Bring your docs into the Library.** The Library holds the organization's docs in spaces (every organization starts with Engineering, Product and Design), each a tree of pages up to five levels deep. Drop Markdown files or a .zip of them on a space: Trov shows what will be added before anything is sent, then every page waits in **Review**, where you approve or reject the whole import. A page links to another with `[[its-slug]]`, and each page lists the pages that link to it.",
      "- **Ask Trov.** Press **⌘J** (**Ctrl J** off a Mac) on any page of your organization, or open **Trov** in the sidebar, and ask about your organization in plain words. The answer is built from what Trov holds, every source linked. A ticket, handoff or doc change it drafts waits for you to confirm it (in Auto mode it is made at once, with Undo), and a doc change is still staged for Review. Share a conversation with your whole organization to read, or with chosen people who can read or continue it.",
      `- **Relay** holds your handoffs and your links. A handoff carries where a task stands to the next session, yours or a teammate's (${to("docs-handoffs")}). A link lets two sessions whose work overlaps leave each other notes, and a person starts it on both ends (${to("docs-parallel-sessions")}).`,
      "- **Trov writes the short version.** With your organization's AI on, Trov writes your brief on My Work, where each repository stands on Repo › Summary, and a Feed record of what each session shipped, each with its sources. **Org settings › AI** says whether it is on and this month's use, and an admin turns it on or off there; off, no AI feature runs, Ask Trov included.",
    ].join("\n"),
  ].join("\n\n");
}

// ── Connect an MCP client ────────────────────────────────────────────────────

/** What an agent should know to use Trov well, for a project's AGENTS.md / CLAUDE.md. The rules are the
 *  plugin's own skills', in short: load-context (orient, handoffs, trust live), record-session (explicit,
 *  observed from git / gh, one batch), trov (stage, never confirm; lanes; repo on every call). */
const RULE_LIVE = "- **Trust only `live`.** Every result is flagged `live`, `staged_pending`, `unpromoted` or `draft`. Only `live` is settled; never present the others as fact.";
const RULE_STAGE = "- **Stage, never confirm.** Doc changes and decisions you write are proposals that a person promotes in the Trov web app; you cannot promote, ratify, reject or publish. A feed entry is not reviewed: it appears at once, so write only what you saw happen. Do not resolve a ticket or complete a sprint unless the person asks.";
const RULE_TICKETS = "- **Tickets: your lane only.** You may file tickets (`create_ticket`, after `list_people` to pick assignees). Every other ticket write needs the ticket to be assigned to the person you work for.";
const ruleOrient = (lead: string): string =>
  `- **${lead}** Before changing an area the team already knows, search Trov with \`query\` (a short, specific \`q\`; narrow with \`types\` and \`section\`) and read the top results; open a doc with \`get_doc\`. Always do this before proposing a doc change, and pass the doc's \`current_version\` as \`base_version\`.`;

export const AGENT_SNIPPET = [
  "## Trov: the team's memory",
  "",
  `This team keeps its docs, decisions, roadmap, tickets and a feed of what shipped in Trov, through the \`trov\` MCP server (${MCP_URL}).`,
  "",
  ruleOrient("Orient before you work."),
  RULE_LIVE,
  "- **Say which repository.** Pass `repo` (owner/name, from `git remote get-url origin`) on every Trov call. Unsure where you are? Call `get_connection` and tell the person which organization you are in.",
  "- **At the start of a session,** call `list_handoffs` and `get_my_work`, and tell the person what is waiting. Claim a handoff only after they pick it.",
  RULE_STAGE,
  RULE_TICKETS,
  "- **Record at the end, only when asked.** When the person says “record this session”, send ONE `record_session` batch: what actually shipped, copied from `git` and `gh` output (never from memory), and doc changes written against the version you read.",
].join("\n");

/** The heading of Connect's section for a client in no repository — Setup links to it by name. */
export const CHAT_SECTION = "In a chat, with no repository";
/** "1 MB": the largest binary file that travels inside an MCP call (shared/artifacts-core.ts). */
const INLINE_MAX = `${ARTIFACT_INLINE_BINARY_MAX / (1024 * 1024)} MB`;

/** AGENT_SNIPPET for a client with no checkout and no shell (a claude.ai Project's instructions): the same
 *  rules, with what src/mcp.ts's descriptions say to do there — no `repo` to pass, nothing to read from git,
 *  files inside the call. */
export const CHAT_SNIPPET = [
  "## Trov: the team's memory",
  "",
  `This team keeps its docs, decisions, roadmap, tickets and a feed of what shipped in Trov, through the Trov connector (${MCP_URL}). This chat is in no code repository.`,
  "",
  "- **Say where you are.** At the start of a chat, call `get_connection` and tell the person which organization you are in. When they name another one, pass `org` on that call, or use `switch_org` and say that it changes the organization for every chat on this connection.",
  ruleOrient("Orient before you answer."),
  RULE_LIVE,
  "- **Never invent a repository.** Leave `repo`, branch and files out unless the person names them; when a call needs a repository, ask which one they mean.",
  "- **At the start of a chat,** also call `list_handoffs` and `get_my_work`, and tell the person what is waiting. Claim a handoff only after they pick it. You cannot change code here: say what the handoff asks, and do the parts that need no repository.",
  RULE_STAGE,
  RULE_TICKETS,
  "- **Record only when asked.** Send ONE `record_session` batch with what was decided or written in this chat, and doc changes written against the version you read. You cannot read `git` here: record shipped work only from a pull request or commit the person gives you, never from memory.",
  `- **Files travel inside the call.** An image, PDF or file artifact of up to ${INLINE_MAX} goes as \`content_base64\` (\`upload_asset\`, \`artifact_update\`) and comes back with \`include_file\` (\`artifact_get\`). For a larger one, give the person its link.`,
].join("\n");

function connect(): string {
  const tokenHeader = `Authorization: Bearer $${TOKEN_ENV}`;
  const self = isSelfHosted();
  return [
    head("docs-connect"),
    "## How connecting works",
    [
      `- **One address:** \`${MCP_URL}\`, a remote MCP server over Streamable HTTP. Nothing runs on your machine.`,
      "- **Browser sign-in (OAuth).** A request with no token is answered `401` with a `WWW-Authenticate` header pointing at Trov's OAuth metadata (`/.well-known/oauth-protected-resource`, RFC 9728). A client that supports MCP's OAuth registers itself (RFC 7591), opens Trov in your browser, and gets a token after you click **Allow**. OAuth 2.1 with PKCE; access tokens last an hour and refresh on their own. Trov accepts `https` redirect addresses and `http` on a loopback host (`localhost`, `127.0.0.1`), which is what native clients use.",
      "- **Which organization.** One connection covers all your organizations. On the Allow page you choose how it picks one: **follow the repository** you are working in (every call passes `repo`, and acts in the organization that has that repository connected), or **manual** (it acts in the organization you choose, among the ones you tick; `switch_org` changes it). Change it later in Settings › MCP access.",
      "- **It acts as you.** It sees what you see and writes as you, within what an agent may do (" + to("docs-concepts", "Concepts") + "). Revoke it any time in Settings › MCP access › Connected apps.",
      `- **A pasted token** (\`trov_mcp_…\`, or an older \`canopy_mcp_…\`) also works, sent as \`Authorization: Bearer <token>\`; it acts in the one organization it was made for. Settings no longer creates tokens, and a token you already have keeps working. For a client that cannot sign in through a browser (CI, a headless agent), a signed-in person can still mint one with \`POST /api/o/<your-org>/mcp-tokens\`; the token is shown once. The examples below read it from \`$${TOKEN_ENV}\`.`,
    ].join("\n"),
    "## Claude Code",
    ...(self
      ? [
        "Add the server for every project (`--scope user`), then run `/mcp`, choose **trov**, then **Authenticate**, and click **Allow** in the browser:",
        fence("bash", browserConnectCommand(MCP_URL)),
        "The Trov plugin connects to the hosted service, so it does not reach this instance. Its skills are in the source repository's `plugins/trov/skills`; to give your agent the same rules without them, use the snippet under Tell your agent how to use Trov, below.",
      ]
      : [
        "**With the plugin (recommended).** It adds the MCP server and the skills (`trov`, `load-context`, `record-session`, `my-work`, `tickets`, `handoff`, `link`, `holds`, `prompts`, `artifacts`, `read-plan`, `update-plan`). In Claude Code:",
        fence("text", PLUGIN_INSTALL),
        "Then run `/mcp`, choose **trov**, then **Authenticate**, and click **Allow** in the browser. Update it later with `/plugin marketplace update trov`.",
        "**Without the plugin.** Add the server for every project (`--scope user`), then `/mcp` › trov › Authenticate as above:",
        fence("bash", browserConnectCommand(MCP_URL)),
      ]),
    "With a token instead of the browser sign-in:",
    fence("bash", `claude mcp add --transport http --scope user trov ${MCP_URL} --header "${tokenHeader}"`),
    ...(self ? [] : ["Use one or the other, not both, or your agent sees every tool twice (`claude mcp remove trov` drops the manual one)."]),
    "## Claude Desktop and claude.ai",
    "Trov is a **custom connector** there. There is no plugin, and no field for a token: custom connectors sign in through the browser only.",
    [
      `1. Open Settings › Connectors, choose **Add custom connector**, name it Trov and enter \`${MCP_URL}\`.`,
      "2. Choose **Connect**. Trov's sign-in opens in the browser.",
      "3. On the Allow page, **manual** is already chosen, because a chat is in no repository to follow. Tick the organizations the connection may use, pick the one it starts in, and click **Allow**.",
      "4. In a chat, ask “call `get_connection`”. It answers who you are and which organization you are in.",
    ].join("\n"),
    "On a Team or Enterprise plan, an owner adds the connector for the organization and each member connects it. The connection shows up in Trov under Settings › MCP access › Connected apps, like any other.",
    "## ChatGPT",
    "Trov is a **custom app** in ChatGPT on the web, added in developer mode. Like a claude.ai connector, it signs in through the browser only.",
    [
      "1. Open Settings › Apps › Advanced settings and turn on **Developer mode**. (On a Business or Enterprise workspace, an admin has to allow it first.)",
      `2. Choose **Create app**, name it Trov, enter \`${MCP_URL}\` as the MCP server URL and choose **OAuth** for authentication. ChatGPT registers itself with Trov; there is no client ID or secret to fill in.`,
      "3. Trov's sign-in opens. On the Allow page **manual** is already chosen, because a chat is in no repository. Tick the organizations the connection may use, pick the one it starts in, and click **Allow**.",
      "4. In a chat, add Trov from the tools menu and ask “call `get_connection`”. It answers who you are and which organization you are in.",
    ].join("\n"),
    "ChatGPT runs Trov's read tools (search, docs, tickets, your work) without asking, and asks you to confirm each call that writes. Everything a chat can and cannot do is the same as in claude.ai (below).",
    `## ${CHAT_SECTION}`,
    "A chat (claude.ai on the web, Claude Desktop, ChatGPT, or any client outside a code checkout) gets all of Trov's tools, but it has no repository, no shell and none of the Claude Code plugin's skills. Nothing orients or records by itself: you ask.",
    "**Things to ask in a first chat:**",
    [
      "- “What’s on my plate in Trov?” Your open tickets and assigned issues, and your recent pull requests (`get_my_work`).",
      "- “What does Trov say about the billing flow?” A search of the docs, decisions and feed (`query`), then the doc itself (`get_doc`).",
      "- “File a ticket for this and assign it to me.” Tickets are written at once; after that the agent can change only the tickets assigned to you.",
      "- “Propose this as a change to the onboarding doc.” It is staged, and waits in **Review** until a person promotes it.",
      "- “Save this as a prompt”, or “make this an artifact”. A prompt is staged until a person publishes it.",
      "- “Leave a handoff for my next coding session.” It says where the task stands; your agent in the repository lists it when it starts.",
      `- “Join Trov link 12.” Once a link is open (${to("docs-concepts", "Concepts")} › Agent links), the chat leaves notes on it and reads the other side's. It has no hooks, so it reads them when you ask (“any notes on the link?”) or when it checks by itself at the start of a reply, which Trov asks of it but cannot make sure of.`,
    ].join("\n"),
    "**What is different with no repository:**",
    [
      "- **Which organization.** A manual connection acts in its current organization. Say “switch to <organization>” (`switch_org`, which changes it for every chat on that connection), or change it in Settings › MCP access. A connection set to follow the repository reads and writes nothing in a chat unless a call names the repository: switch it to manual in Settings › MCP access.",
      "- **Nothing reads `git`.** A handoff written in a chat carries no repository, branch or files. An agent that claims a handoff asking for code changes cannot make them: it tells you what is asked and does the parts that need no repository.",
      "- **Recording.** “Record this chat” stages the decisions and doc changes made in it. The agent cannot see what shipped, so give it the pull request or commit to record shipped work.",
      `- **Files.** With no shell there is nothing to upload or download with, so an image, PDF or file artifact travels inside the call, up to ${INLINE_MAX}. A larger one can be linked, but not opened or uploaded. A picture you attach to the chat usually cannot be passed on to Trov. Text artifacts (HTML, Markdown, SVG, Mermaid) are sent as text.`,
    ].join("\n"),
    "**Tell the agent once.** In a claude.ai Project or a ChatGPT project, put this in the project's instructions, so every chat in it follows the same rules:",
    fence("markdown", CHAT_SNIPPET),
    "## Cursor",
    "In `.cursor/mcp.json` (this project) or `~/.cursor/mcp.json` (every project):",
    json({ mcpServers: { trov: { url: MCP_URL } } }),
    "Cursor opens the browser sign-in when the server needs it. Its recent versions sign in through a loopback address, which Trov accepts; an older build that registers a `cursor://` address is refused at sign-in (Trov takes only https and loopback redirects), so update Cursor, or use a token:",
    json({ mcpServers: { trov: { url: MCP_URL, headers: { Authorization: `Bearer \${env:${TOKEN_ENV}}` } } } }),
    "## VS Code",
    "In `.vscode/mcp.json` (this workspace), or with **MCP: Open User Configuration** (every workspace):",
    json({ servers: { trov: { type: "http", url: MCP_URL } } }),
    "VS Code registers itself with Trov and opens the browser sign-in on first use. With a token, VS Code asks for it once and keeps it in its secret storage:",
    json({
      inputs: [{ type: "promptString", id: "trov-token", description: "Trov MCP token", password: true }],
      servers: { trov: { type: "http", url: MCP_URL, headers: { Authorization: "Bearer ${input:trov-token}" } } },
    }),
    "## OpenAI Codex CLI",
    "Add the server; Codex sees that Trov signs in with OAuth and opens the browser:",
    fence("bash", `codex mcp add trov --url ${MCP_URL}\ncodex mcp login trov   # sign in again later, if needed`),
    "Or in `~/.codex/config.toml`:",
    fence("toml", `[mcp_servers.trov]\nurl = "${MCP_URL}"`),
    "With a token, read from the environment (Codex does not take the token itself in the file):",
    fence("toml", `[mcp_servers.trov]\nurl = "${MCP_URL}"\nbearer_token_env_var = "${TOKEN_ENV}"`),
    "## Windsurf",
    "In `~/.codeium/windsurf/mcp_config.json`, a remote server is `serverUrl`:",
    json({ mcpServers: { trov: { serverUrl: MCP_URL } } }),
    "If your Windsurf version does not open a browser sign-in for remote servers, send a token:",
    json({ mcpServers: { trov: { serverUrl: MCP_URL, headers: { Authorization: `Bearer \${env:${TOKEN_ENV}}` } } } }),
    "## Any other MCP client",
    `Trov works with any client that speaks MCP over Streamable HTTP and either follows MCP's OAuth flow (it discovers everything from the \`401\`) or can send a header. Most clients read this shape${self ? "" : "; it is the Claude Code plugin's own `.mcp.json`"}:`,
    json({ mcpServers: { trov: { type: "http", url: MCP_URL } } }),
    "and, with a token, add the header:",
    json({ mcpServers: { trov: { type: "http", url: MCP_URL, headers: { Authorization: `Bearer <your trov_mcp_ token>` } } } }),
    "A client that only runs local (stdio) servers can reach a remote one through a bridge such as `mcp-remote` (`npx mcp-remote " + MCP_URL + "`).",
    "## Check the connection",
    "Ask your agent to call `get_connection`. It answers who you are, the connection's mode, and which organization a call would act in; `organization: null` means a call would read and write nothing, and `unresolved` says why. Every failed call carries a `hint` saying what to do next (" + to("docs-mcp-tools", "MCP tools") + " › Errors).",
    "## If sign-in fails",
    [
      "- **The browser says Trov doesn't recognise this app's registration.** The client is using a registration Trov no longer has. In Claude Code, run `/mcp`, choose **trov**, then **Clear authentication**, then **Authenticate**. In Codex, run `codex mcp login trov`. In ChatGPT, delete the Trov app and add it again. A connection you revoked in Settings needs the same.",
      "- **The client reports `invalid_client_metadata`.** Trov refused to register it, and the message says why. The usual reason is a redirect address that is neither `https` nor `http` on a loopback host, such as `cursor://`. The other is a client that asks for a client secret: Trov registers public clients only. Update the client, or use a token.",
      "- **You signed in, but nothing comes back.** Call `get_connection`. When `organization` is `null`, `unresolved` says why. The common case is a connection that follows the repository, in a repository none of your organizations has connected. An admin connects it in Org settings › Repositories, or you switch the connection to manual in Settings › MCP access.",
      "- **It connected as the wrong person.** The Allow page names the account it is about to use, with **Not you? Sign out** beside it. Revoke the wrong connection in that account's Settings › MCP access, then connect again.",
      "- **The page says Trov couldn't finish this right now.** Start the sign-in again from the client.",
    ].join("\n"),
    "## Tell your agent how to use Trov",
    `The Claude Code plugin's skills already follow this loop. For any other agent that works in a repository, or to make it explicit, add this to your project's \`AGENTS.md\` or \`CLAUDE.md\` (for a chat, use the one under ${CHAT_SECTION}):`,
    fence("markdown", AGENT_SNIPPET),
  ].join("\n\n");
}

// ── Concepts ─────────────────────────────────────────────────────────────────

function concepts(): string {
  return [
    head("docs-concepts"),
    "## What Trov holds",
    "Trov is one organization's working memory, shared by its people and the coding agents they connect:",
    [
      "- **Docs**, in the Library: spaces your team defines (every organization starts with Engineering, Product and Design), each a tree of pages up to five levels deep that link to each other with `[[page]]` links, with every version kept.",
      "- **Decisions**: architecture decision records. An agent drafts one and a person ratifies it in Review.",
      "- **The feed**: what shipped, from people and agents alike, each entry linked to its pull request, commit or issue.",
      "- **Tickets and sprints**: the team's request queue, the roadmap's sprints and a short written plan.",
      "- **Relay**: handoffs from one session to the next, and links between sessions whose work overlaps (below).",
      "- The team's **Prompt Library**, and **artifacts**: versioned pages and files (HTML, Markdown, SVG, Mermaid, images, PDFs).",
      "- **The Repo dashboard**: each app and environment's deploys, CI, drift and usage, from what Trov has captured from GitHub and the hosts you connect. What was never captured reads as unknown, never as zero.",
    ].join("\n"),
    `An agent connects as a person (${to("docs-connect", "Connect an MCP client")}): it reads what that person can read, and everything it writes is recorded as theirs. A name an agent puts in a request as the author is ignored.`,
    "**Ask Trov** is the same memory from inside the web app: ask in plain words and the answer is built from what Trov holds, every source linked. What it drafts (a ticket, a handoff, a doc change) waits for you to confirm it, or is made at once with Undo in Auto mode, and a doc change is still staged for Review. A conversation can be shared with the whole organization to read, or with chosen people who can read or continue it. Each question in a shared conversation stays its asker's.",
    "## Agents propose, people decide",
    "A wrong doc gets believed by every agent that reads it after. So an agent cannot make a doc change or a decision official on its own. It is **staged**, and a person confirms it. Work that is a request or a plan, not a claim, takes effect at once, bounded by who may do it:",
    [
      "| | Staged: a person confirms | Direct: takes effect now |",
      "|---|---|---|",
      "| What | doc changes, decisions (ADRs) | tickets, sprints, the roadmap plan, artifacts, handoffs |",
      "| Agent tools | `propose_doc_update`, `record_session` | `create_ticket`, `transition_ticket`, `create_sprint`, `upload_asset`, `send_handoff`, … |",
      "| What bounds it | the gate, then a person's verdict | scope: your own lane, or a role |",
    ].join("\n"),
    "**The feed is a log**, so its entries (`append_feed`, `record_session`) go through the gate below and then appear at once, under the name of the person whose agent wrote them. Nobody approves one.",
    "**Confirming is a person's act in the signed-in web app**: promote or reject a doc change, ratify or reject a decision, place or discard what is in Unplaced, publish a prompt, ratify an artifact. No MCP tool does any of these, and those routes refuse any request that carries a token. Rejected proposals and old versions are kept, never deleted.",
    "## The gate",
    "Every proposal goes through one gate, whichever way it arrives (`record_session`, `propose_doc_update`, `append_feed`, a Markdown import into the Library, or the `/ingest` API):",
    [
      "- **Sending the same thing twice changes nothing.** A replayed batch, or a body identical to what is there, is dropped as `unchanged`.",
      "- **Each doc change is classified** `new`, `edit` or `rewrite` by the server, against the live version. The version the writer read (`base_version`) is kept, so an edit written against an out-of-date version is flagged.",
      "- **Nothing is guessed.** A doc proposal with a section that isn't one of Trov's, a space your organization doesn't have, or an archived page's name is refused, and the reason lists what is valid, so the agent fixes it in the same session. A change or decision proposed with low confidence is staged, flagged for a closer look. A tag that isn't on your organization's list is left off the entry and suggested to an admin.",
      "- **A doc embeds only images uploaded to Trov.** A proposal pointing at any other image source is refused, and nothing is staged.",
    ].join("\n"),
    "A doc change or a decision that passes is **staged**: the live doc is untouched until a person promotes the change in **Review**, which shows it as a diff (unified, side by side, or rendered).",
    "## Live, staged, unpromoted, draft",
    "Every result an agent reads from `query` carries an `authority`. Treat anything that is not `live` as not settled:",
    [
      "- `live`: settled. A person promoted the doc or ratified the decision. What takes effect at once (a feed entry, a sprint, the plan, a published artifact) is `live` too: one person's word, not a review.",
      "- `staged_pending`: a newer version is staged but not promoted. The body shown is still the live one; the proposal comes beside it.",
      "- `unpromoted`: exists only as staged content and was never promoted. A draft, not the truth.",
      "- `draft`: a decision that has not been ratified, or an artifact still in draft.",
    ].join("\n"),
    "Artifacts have their own statuses: `draft`, `published` (shared, one person's word) and `ratified` (a person's sign-off on the latest version, the only team-confirmed one). A prompt an agent saves is `staged` until a person publishes it.",
    "## Who may change what",
    [
      "- **Tickets.** Anyone, and any agent, may file one. Every other ticket write by an agent needs the ticket to be assigned to its person already; assigning (`assign_ticket`) is for an admin, the ticket's requester or a current assignee.",
      "- **Sprints** are open to every member, people and agents alike. Rewriting the whole plan (`update_plan`) is for admins.",
      "- **Nothing infers a resolution.** A merged pull request, a closed issue, the clock or every ticket being done never closes a ticket or finishes a sprint: a person does. The one exception is a ticket mirrored from a GitHub issue, which follows its own issue's close and reopen.",
      isSelfHosted()
        ? "- **Admin is a role in an organization** (admin or owner). Inviting people and connecting repositories are an admin's."
        : "- **Admin is a role in an organization** (admin or owner). Inviting people and connecting repositories are an admin's; the plan and its billing are an owner's.",
    ].join("\n"),
    "## The loop: orient, work, record",
    [
      "1. **Orient.** Before working an area the team already knows, the agent searches Trov (`query`) and reads what is settled. The Claude Code plugin's `load-context` skill does this by itself.",
      "2. **Work**, building on what the team decided instead of guessing.",
      "3. **Record**, only when a person asks. The agent reads what actually shipped from `git` and GitHub, reads back each doc it touches, and sends one batch (`record_session`). Its doc changes and decisions are staged, and wait for a person.",
    ].join("\n"),
    `Between sessions, a **handoff** carries where a task stands to the next one: yours, a teammate's, or anyone's. One session claims it, and one nobody claims expires after ${span(HANDOFF_TTL_MS)}. It can carry a ready-to-run prompt, which an agent with a shell uploads as a file instead of typing it out. ${to("docs-handoffs", "Handoffs")} has a template and says when to use one.`,
    "## Agent links",
    "Connect your own sessions — a coding agent, a web chat, an Ask thread — so they leave each other notes while the work overlaps; you can link with a teammate's session too. A **link** is a short-lived line between two sessions. A note informs; it never asks the other side to change its work. When the work lands, either side closes the link, and its thread stays readable in Trov.",
    [
      "- **A person starts every link, on both ends.** With your own sessions, **Relay › Links › Start a link** opens it at once; then tell each session “join Trov link #12”. With a teammate, your agent may draft the request after you say yes, you send it from its page, and they accept it there. No agent can send or accept one.",
      "- **An Ask thread can be a side.** Ask Trov to “send this to my agent on PR #180”: it shows the request as a card, and your Confirm sends it. The other side's notes reach the thread with your next question.",
      `- **Limits.** A note is up to ${LINK_NOTE_MAX.toLocaleString("en-US")} characters, and each side may leave ${LINK_NOTES_PER_SIDE}. A person has at most ${LINK_LIVE_MAX} links sent or open at a time in an organization. A draft nobody sent lapses after ${span(LINK_DRAFT_TTL_MS)}, an unanswered request after ${span(LINK_REQUEST_TTL_MS)}, and an open link after ${span(LINK_IDLE_MS)} with no sign from either side, or ${span(LINK_OPEN_TTL_MS)} at most.`,
    ].join("\n"),
    `When notes arrive, and when a link is the wrong tool, is in ${to("docs-parallel-sessions")}.`,
    "## Holds",
    `A **hold** is one session saying “I am using this” about something other sessions share: this machine's processor, a port, a staging database. An agent takes it just before the job and releases it right after, and nobody approves one. It locks nothing: it works between sessions that use holds. ${to("docs-parallel-sessions")} says how to use them.`,
    `**Relay › Holds** shows what is held now. There you can free a hold a session left behind and let a resource take more than one at a time (up to ${HOLD_CAPACITY_MAX}), and an admin can switch agents' holds off. A person has at most ${HOLD_LIVE_MAX} holds at once in an organization.`,
    "## One connection, several organizations",
    `A person can belong to several organizations, and one agent connection can reach all of them. Each call acts in exactly ONE, chosen only among the person's own live memberships: a connection that follows the repository acts in the organization that has the call's \`repo\` connected; a manual one in its current organization; a pasted token in the one it was made for. When no organization fits, nothing is read or written, and the error says what to do. Nothing in a refusal reveals another organization.`,
    `Trov's source is public under AGPL-3.0: [${TROV_REPO.replace("https://", "")}](${TROV_REPO}).`,
  ].join("\n\n");
}

// ── Parallel sessions ────────────────────────────────────────────────────────

// Every command on the next three pages was run as printed (2026-12-22: git 2.43, PostgreSQL 16, Vite 6.4). What they
// say about Claude Code is a sentence and a link to its own page, read that day: it changes more often than this file.
const CC_DOCS = "https://code.claude.com/docs/en";

/** A worktree with its own port and database. Plain bash and Postgres; nothing of Trov's. */
export const NEW_WORKTREE_SH = `#!/usr/bin/env bash
# new-worktree.sh <name>: a worktree with its own port and dev database
set -euo pipefail
name=\${1:?usage: new-worktree.sh <name>}  # lowercase, digits, dashes
main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
dir="$main-$name"
port=$((3001 + $(printf %s "$name" | cksum | cut -d' ' -f1) % 900))
db="app_\${name//-/_}"

createdb "$db"
undo() { dropdb "$db"; exit 1; }
pg_dump app_dev | psql -q -v ON_ERROR_STOP=1 "$db" > /dev/null || undo
git worktree add -b "$name" "$dir" || undo
if [ -f "$main/.env" ]; then cp "$main/.env" "$dir/.env"; fi
cat > "$dir/.env.local" <<EOF
PORT=$port
DATABASE_URL=postgres://localhost/$db
EOF
echo "$dir uses port $port and database $db"`;

function parallelSessions(): string {
  return [
    head("docs-parallel-sessions"),
    "## What collides, and what fixes it",
    [
      "| Two sessions share | What goes wrong | Fix |",
      "|---|---|---|",
      "| Files in one checkout | One session commits the other's half-finished edit | A worktree each |",
      "| A port | The second server fails, or moves to another port and the agent tests the wrong one | A port per worktree |",
      "| A local database | One session's migration breaks the other's queries | A database per worktree |",
      "| CPU and memory | Two full test runs at once, and slow tests time out | Take turns |",
      "| Staging | One deploy or migration lands on top of another | Take turns, across the team |",
      "| A module, on two branches | A conflict at merge time, or a clean merge that does not work | Compare branches early |",
      "| A task | It gets done twice | One ticket, one session |",
    ].join("\n"),
    "Most of this needs no extra tool. Trov can help with the last four rows.",
    "## Start with worktrees",
    fence("bash", "git worktree add -b billing ../app-billing\ncd ../app-billing\nclaude"),
    `Each session now has its own folder and branch. Claude Code can also create one itself with \`claude --worktree billing\`; [its worktrees page](${CC_DOCS}/worktrees) covers that and the cleanup.`,
    "A new worktree holds only tracked files. It has no `node_modules` and no `.env`, so set it up before the agent starts. When the branch is merged:",
    fence("bash", "cd ../app\ngit worktree remove ../app-billing\ngit branch -d billing"),
    "Git refuses to remove a worktree with uncommitted or untracked files. Ignored files don't count, and they are deleted with it.",
    "## Give each worktree its own port and database",
    "This script does it for a Postgres project whose dev database is `app_dev`. Save it as `scripts/new-worktree.sh`, change both `app_` names to yours, and commit it. If your Postgres asks for a password, add your user and password to the `DATABASE_URL` line.",
    fence("bash", NEW_WORKTREE_SH),
    "Run it from any checkout of the repository, then start the server with those values:",
    fence("bash", "bash scripts/new-worktree.sh billing\ncd ../app-billing\nset -a; . ./.env.local; set +a\nnpm run dev"),
    [
      "- The port comes from the name, so the same name always gets the same one. Two names can land on one port. `lsof -nP -iTCP:\"$PORT\" -sTCP:LISTEN` shows who has it.",
      "- Vite ignores `PORT`, and when its port is taken it moves to the next one. Start it with `npx vite --port \"$PORT\" --strictPort` and it stops with an error instead.",
      "- Keep `.env.local` in `.gitignore`, and out of `.worktreeinclude`, Claude Code's list of ignored files to copy into a new worktree. A copied `.env.local` gives two worktrees the same port again.",
      "- Docker Compose names containers and volumes after the folder, so worktrees get separate ones. The published port still clashes: write `\"${DB_PORT:-5432}:5432\"` and set `DB_PORT` per worktree.",
      "- Tell the agent. One line in `CLAUDE.md` is enough: “The dev server's port and database are in `.env.local`. Use no others.”",
    ].join("\n"),
    "Drop the database with the worktree: `dropdb app_billing`.",
    "## When something has to be shared: holds",
    "On one Linux machine, `flock` makes the second test run wait for the first (macOS does not come with it):",
    fence("bash", "flock /tmp/heavy-job.lock npm test"),
    "It works only if every session runs its tests that way, and it cannot see a teammate's machine. A Trov **hold** also works across machines, but it too needs every session to use it. One session says “I am using this until 3:40”, and the others see who has it and why.",
    [
      "- **Personal**, for your own machine: `mbp/heavy-job` for a full test run or a build, `mbp/port:3000`, `mbp/db:app_dev` (`mbp` is the machine's name). Only your sessions see it.",
      "- **Shared**, for what the team shares: `staging-db`, `deploy:staging`. Every member's sessions see it.",
    ].join("\n"),
    `A hold lasts ${HOLD_LEASE_DEFAULT_MIN} minutes unless the session asks for another length, up to ${HOLD_LEASE_MAX_MIN}, and a long job renews it. It then ends by itself, so a crashed session blocks nobody for long. A session that finds a resource taken does other work, waits to hear there is room, or tells you.`,
    "In Claude Code, the plugin's `holds` skill takes the hold before a heavy job and releases it after. It also checks before the usual test, build and dev-server commands. If another of your sessions holds something on the machine and this one holds nothing, the command is held back with the reason.",
    ...ownInstancePlugin(),
    "## When two branches overlap: links",
    "Look before the merge. The first command lists files both branches changed. The second tries the merge without touching your files, and names the conflicts (git 2.38 or later):",
    fence("bash", "comm -12 <(git diff --name-only main...billing | sort) \\\n         <(git diff --name-only main...search | sort)\ngit merge-tree --write-tree --name-only billing search"),
    `If both sessions are yours and both run in Claude Code, they can already [message each other](${CC_DOCS}/cross-session-messaging). A Trov **link** is for the other cases: a teammate's session, a web chat, another client. Each side leaves short notes, such as “renaming \`authSession\`, merging tonight”. A person starts the link on both ends (${to("docs-concepts", "Concepts")} › Agent links).`,
    "With the plugin's `link` skill, notes arrive with each prompt, after each `git commit` or `git push`, and as a reply ends. A chat reads them when you ask, or when it checks by itself. After `/clear`, join the link again.",
    "## When two sessions pick the same task",
    "Give each session its own ticket, and name it in the first prompt. In Trov an agent can change only tickets already assigned to its person, so a teammate's agent cannot move yours unless that teammate is an admin or filed it. Your own sessions all count as you, so between those it is up to your prompts.",
    "## What this does not do",
    [
      "- **Holds lock nothing.** A session without the skill, or a person at a terminal, is not stopped.",
      "- **Waiting reserves nothing.** When a resource frees up, the first session to ask gets it.",
      "- **Nothing arrives in an idle session.** It hears about notes and free resources at its next prompt.",
      "- **Personal holds stay in one organization.** Two sessions in repositories of two different organizations do not see each other's, even on one machine.",
    ].join("\n"),
    `To pass a task on instead of splitting it, see ${to("docs-handoffs")}. To connect a client, see ${to("docs-connect")}.`,
  ].join("\n\n");
}

// ── Handoffs ─────────────────────────────────────────────────────────────────

/** Writes HANDOFF.md with what git knows already filled in. Plain bash; nothing of Trov's. */
export const NEW_HANDOFF_SH = `base=main
cd "$(git rev-parse --show-toplevel)" || exit 1
[ ! -e HANDOFF.md ] || { echo "HANDOFF.md already exists"; exit 1; }
cat > HANDOFF.md <<EOF
# <one line: where this stands>

Repo: $(git remote get-url origin | sed 's#//[^/@]*@#//#')
Branch: $(git branch --show-current)
Task: <what you were in the middle of>

## State

<What works, what does not, and the trap to avoid.>

## Done

$(git log --reverse --format='- %s (%h)' $base..HEAD)

## Next

1. <the first concrete step>

## Files

$( { git diff --name-only $base...HEAD    # committed
     git diff --name-only HEAD             # changed
     git ls-files --others --exclude-standard; } |
   sort -u | grep -vx -e HANDOFF.md -e new-handoff.sh | sed 's/^/- /')

## Check

Run: <command>
Expect: <what you should see>
EOF`;

function handoffs(): string {
  return [
    head("docs-handoffs"),
    `You may not need one. If the conversation is on this machine, \`claude --continue\` reopens the last session in the folder, and \`/compact\` makes room by replacing the history with a summary ([Claude Code's sessions page](${CC_DOCS}/sessions)). Write a handoff when the next session is on another machine, is someone else's, runs in another tool, or should start clean.`,
    "## What to put in a handoff",
    [
      "- **A first line that says where it stands.** “Export works for one currency. Refunds still come out as sales.” tells the reader more than “Invoice export”.",
      "- **The repository and the branch.** The next session checks these before it touches anything.",
      "- **What is done**, as items someone can check. A commit is best.",
      "- **What is next**, in order, starting with a step small enough to do at once.",
      "- **The trap.** What you tried that failed, and why. Git does not record it, so it is lost first.",
      "- **A check.** One command and what it should print.",
    ].join("\n"),
    "Keep it under a page. If the next session has to read the old conversation to follow it, the handoff has failed.",
    "## A template you can copy",
    "This fills in what git knows and leaves the rest in angle brackets. Save it as `new-handoff.sh`, set `base` to your default branch, and run it with `bash new-handoff.sh`:",
    fence("bash", NEW_HANDOFF_SH),
    "Then ask the session that is ending:",
    fence("text", "Fill in everything in angle brackets in HANDOFF.md. Take facts from git\nand test output, not from memory. If you are not sure of something, say\nso there. Keep it under 300 words."),
    "And start the next one with:",
    fence("text", "Read HANDOFF.md. Confirm we are on its branch, run its check, and tell\nme what you will do first. Change nothing yet."),
    "## Take the facts from git, not from memory",
    "Near the end of a long session an agent may be working from a summary of its own work, and what it planned can turn into what it did. The script reads the branch, the commits and the files from git for that reason.",
    "Before you leave the machine, see what exists only there:",
    fence("bash", "git status --short\ngit log --oneline HEAD --not --remotes"),
    "The first lists what is not committed, the second what is not pushed. Both should print nothing. If they don't, commit and push, even if the commit is called “WIP”.",
    "## Where a handoff file falls short",
    [
      "- To reach another machine it has to be committed, and then someone has to delete it before the merge.",
      "- Nobody is told it is there.",
      "- Two sessions can pick it up, and neither knows about the other.",
      "- A web chat has no checkout to read it from.",
    ].join("\n"),
    "For one person on one machine, the file is fine.",
    "## Handoffs in Trov",
    "A Trov handoff has the same parts, but it waits in Trov instead of in the repository.",
    [
      "1. **Send.** Say “leave a handoff for maya”, or name nobody and the first session to claim it gets it. The agent fills in the repository, branch and files from git and sends it. Nobody approves a handoff: it is there at once. An agent never leaves one you didn't ask for.",
      "2. **List.** With the plugin, a new session tells you what is waiting and asks which to take. In any other client, ask “any handoffs waiting for me in Trov?”.",
      `3. **Claim.** One session gets it, and a second one is told it is taken. The answer is the handoff, plus up to ${HANDOFF_READING_MAX} docs, decisions and past entries that share its words. A claim cannot be undone.`,
      `4. **Expire.** One that nobody claims expires after ${span(HANDOFF_TTL_MS)}. You can end it sooner.`,
    ].join("\n"),
    "Anyone in your organization can open a handoff by its number, so keep secrets out of it.",
    ...ownInstancePlugin(),
    "## From one tool to another",
    `The two sessions don't have to run in the same client. Send from Claude Code, then ask Codex for your waiting handoffs and claim one there. Codex has no plugin, so put the snippet from ${to("docs-connect")} › Tell your agent how to use Trov in \`AGENTS.md\`. It tells the agent to list them when a session starts.`,
    "It works from a chat too: plan in claude.ai, then leave a handoff for your coding session. A chat has no repository, so that handoff carries no branch or files. Say which repository it is for.",
    "## Handoff, ticket or session record",
    [
      "| Where the work stands | Use | What happens to it |",
      "|---|---|---|",
      "| Half done, and someone continues it | A handoff | One session claims it, or it expires |",
      "| Not started, or a request to someone else | A ticket | It stays until a person closes it |",
      "| Finished, and the reasons are worth keeping | “Record this session” | Doc changes and decisions wait for approval; feed entries appear at once |",
      `| Two sessions are working right now | A link (${to("docs-parallel-sessions")}) | Notes pass both ways until it closes |`,
    ].join("\n"),
    `The exact arguments are in ${to("docs-mcp-tools")} › \`send_handoff\`. What to keep after the task is done is ${to("docs-team-memory")}.`,
  ].join("\n\n");
}

// ── Team memory ──────────────────────────────────────────────────────────────

function teamMemory(): string {
  return [
    head("docs-team-memory"),
    "## The short answer",
    [
      "| | `CLAUDE.md` | Claude Code's auto memory | A shared store over MCP |",
      "|---|---|---|---|",
      "| Who writes it | You and your team | Claude | People and their agents |",
      "| Who has it | Everyone with the repository | You: it sits in your home folder, per repository | Everyone you let in, from any repository |",
      "| When it is read | At the start of every session | An index at the start, the rest when needed | When the agent looks something up |",
      "| Good for | Commands, conventions, hard rules | Your corrections and preferences | Decisions, longer docs, work in progress |",
      "| Bad for | Long reference, several repositories | Anything a teammate needs | A rule every session must follow |",
    ].join("\n"),
    `Claude Code treats the first two as context, not as enforced settings. [Its memory page](${CC_DOCS}/memory) has the file locations, the load order and how \`AGENTS.md\` fits in.`,
    "## What belongs in CLAUDE.md",
    "A line belongs there if a session that never saw it would do worse work in this repository. For example:",
    fence("markdown", "# Billing service\n\n- Install: `pnpm install`. All tests: `pnpm test`.\n- One test file: `pnpm exec vitest run <file>`.\n- Money is an integer number of cents. Never use a float for it.\n- Never edit a file in `migrations/`. Add a new one.\n- The dev server's port and database are in `.env.local`. Use no others.\n- Why we store cents: `docs/decisions/0004-money-as-cents.md`"),
    "The last line points to the reason instead of repeating it. Anthropic suggests staying under 200 lines, because a longer file takes up context and is followed less well.",
    "It is a file in git, so you can already see who added a rule, and when:",
    fence("bash", "git blame CLAUDE.md\ngit log -p -- CLAUDE.md"),
    "## When that is enough",
    "If you have one repository, everyone works in a checkout of it, and decisions come a few times a month, stop here. Keep decisions as files beside the code:",
    fence("markdown", "# 4. Store money as cents\n\nDate: 2026-12-22. Status: accepted.\n\n**Problem.** Totals were off by a cent when we summed floats.\n\n**Decision.** Every amount is an integer number of cents, named `*_cents`.\n\n**Rejected.** A decimal library. It works, but every client\nwould need it too."),
    "You have outgrown it when the same rule is pasted into three repositories, when someone asks a web chat that has no checkout, or when two people's agents disagree about how something works.",
    "## The risk in shared memory",
    "One wrong note is read by every agent. The next one builds on it, and then the code agrees with the note. A person might remember that it was only a guess. An agent has just the text.",
    "It gets worse as agents write more of the notes, because they write faster than people read.",
    "## Two ways to handle it",
    "**History and revert.** Every write is live at once, and you undo the bad ones. Nothing waits for a person. A wrong note stays live until someone notices it.",
    "**Approval first.** A write is a proposal until a person accepts it. A wrong note has to get past someone. That person has to do the reading, and a queue nobody empties leaves the docs out of date.",
    "Git can do either one. Push notes straight to the main branch and `git revert` the bad ones, or ask for a pull request. On GitHub, a `CODEOWNERS` file sends those pull requests to the right people:",
    fence("text", "# .github/CODEOWNERS\nCLAUDE.md         @your-org/leads\n/docs/decisions/  @your-org/leads"),
    "To make their approval required, turn on “Require review from Code Owners” for the branch. [GitHub's page](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) says which plans have it for private repositories.",
    "## How Trov does it",
    "Trov is a shared store over MCP that uses approval for some things and not for others:",
    [
      "- **Docs and decisions wait.** An agent's change is staged beside the live version, which stays as it was. A person approves or rejects it in the web app. No MCP tool can approve one.",
      "- **Feed entries don't wait.** The feed is a log of what happened, so an entry appears at once under the name of the person whose agent wrote it. Read it as a log.",
      "- **Tickets, sprints, artifacts and handoffs don't wait** either. They are work, and take effect at once.",
      `- **Reads say which is which.** Each search result is marked \`live\`, or as something not settled yet (${to("docs-concepts", "Concepts")} › Live, staged, unpromoted, draft). A feed entry reads as \`live\` too, though nobody reviewed it: it is what someone reported, not what the team decided.`,
    ].join("\n"),
    `You still keep a \`CLAUDE.md\`. It is where an agent learns that the store exists and when to look in it: ${to("docs-connect")} › Tell your agent how to use Trov has the lines to paste.`,
    "## What Trov does not do",
    [
      "- **It doesn't do the reviewing.** Someone on your team has to open Review. If nobody will, plain files are the better choice.",
      "- **It doesn't record your sessions unasked.** An agent sends a session's decisions and doc changes when a person says so. With your organization's AI on, Trov also writes its own feed entries from the work it sees pushed.",
      "- **It doesn't put a rule in every session.** An agent has to look things up. A rule that must always hold goes in `CLAUDE.md`, or in a hook or a test that enforces it.",
    ].join("\n"),
    `For a task that is still moving, see ${to("docs-handoffs")}. For several sessions at once, see ${to("docs-parallel-sessions")}.`,
  ].join("\n\n");
}

// ── Self-hosting ─────────────────────────────────────────────────────────────

/** The short version of SELF_HOSTING.md (the repository's root), which is the ONLY source of its facts: every
 *  requirement, command, name and number below is that file's, and each code block is one of its own, line for
 *  line (test/site-pages.test.ts reads the file and holds them to it). Change the guide, then this. One text for
 *  both builds: it names no plan and no price, so someone's own instance can serve it as it is. */
function selfHosting(): string {
  return [
    head("docs-self-hosting"),
    `Trov's source is public under AGPL-3.0, and trov.dev is the hosted version of this same code. You get the ticket queue, the docs library, the roadmap and the MCP server your agents connect to, on Cloudflare Workers. There is no Docker image and no Node.js version. This page is the short version of the self-hosting guide. The full text, with every option, is [SELF_HOSTING.md](${SELF_HOSTING_GUIDE}) in the repository.`,
    "## What you need",
    [
      "- **A Cloudflare account.** In the dashboard, open **Workers & Pages** once to pick your `workers.dev` subdomain, and turn on **R2**. R2 has a free tier, but turning it on asks for a payment method.",
      "- **Workers Paid ($5 a month) is recommended.** Each run of the repo dashboard's cron can use up to 900 subrequests, and the Free plan allows 50 per run. On Free, pass `--free-plan` to setup: everything works, but repo data refreshes more slowly.",
      "- **Node 22.12 or later, pnpm 10 and git.**",
      "- **A GitHub account** (for GitHub sign-in) **or a Google Cloud project** (for Google sign-in). You need at least one.",
    ].join("\n"),
    "## How long it takes",
    "With a Cloudflare account ready, setup takes about 15 minutes, most of it creating the sign-in app on GitHub or Google. There is no server to look after.",
    "## Set it up",
    fence("sh", `git clone ${TROV_REPO} && cd trov\npnpm install\npnpm exec wrangler login\npnpm run setup`),
    "`pnpm run setup` first settles which Cloudflare account to use, then asks for:",
    [
      "- **Instance name.** The default is `trov-selfhost`. It is the Worker's name, and the database and the bucket are named after it.",
      "- **Public address.** Leave it blank to use `https://<instance name>.<your-subdomain>.workers.dev`. To use a custom domain, its DNS zone must be on the same Cloudflare account.",
      "- **Sign-in provider.** `github`, `google` or `both`.",
      "- **Your GitHub login or email address.** That person becomes the instance admin and gets the Platform area.",
      "- **Who may create an account.** Leave it blank to let anyone in, or give `@example.com` and/or `github-org:<org>` entries. People you invite can always join.",
      "- **Whether to tell trov.dev that your copy exists**, and **whether to send bug reports and feature requests to the makers of Trov**. Both are no unless you say yes. Setup shows exactly what each one sends before it asks.",
    ].join("\n"),
    "Then it writes `wrangler.self-host.toml`, prints a summary and waits for your yes, creates the database and the bucket that do not exist yet, applies the migrations, generates `COOKIE_SECRET` and `TROV_KEK` if the Worker does not have them, builds and deploys the Worker, prints the OAuth callback URL, asks for the sign-in app's client id and secret, and stores them as Worker secrets.",
    "**Save the `TROV_KEK` it prints** in a password manager. Cloudflare will never show it again. If you lose it, you lose every integration secret your organizations store in Trov (GitHub tokens, hosting provider keys), for every organization at once.",
    "Running setup again is safe. It reuses the database, the bucket and the Worker that `wrangler.self-host.toml` already names, and never replaces a secret the Worker already has. `pnpm run setup -- --help` lists every option.",
    "After setup, open your instance and sign in as the admin you named (your first sign-in creates your account), create your organization and invite your team. Then connect your coding agent:",
    fence("sh", "claude mcp add --transport http trov https://<your host>/mcp"),
    "The first call opens your browser to approve the connection. The Claude Code plugin in `plugins/trov` is set up for trov.dev, so connect with the command above rather than through the plugin.",
    "## What you are responsible for",
    [
      "- **You run it.** Backups (D1 Time Travel), the `TROV_KEK` copy, upgrades and the admin list are yours to manage.",
      "- **You hold the keys.** Mail, AI, sandboxes and the GitHub App are off until you configure them, and their providers bill you directly.",
      "- **Limits come from you.** A refused call says to ask the instance's admin, who sets an organization's limits in Platform (its Plan section).",
      "- **Terms.** You are the operator, so TrovLabs' terms do not apply. Publish your own if your users need them.",
      "- **The source link.** `TROV_SOURCE_REPO` is where your instance's source code is. If you changed the code, point it at your fork (AGPL-3.0 section 13).",
      "- **Bug reports and support messages** people send from your instance are mailed to `SUPPORT_NOTIFY_EMAIL`. When it is empty, they appear only in Platform › Support. If you set `TROV_SHARE_REPORTS`, a copy of each bug report and feature request also goes to trov.dev, without who wrote it.",
    ].join("\n"),
    "## Upgrading",
    fence("sh", "git pull\npnpm install\npnpm run self-host:upgrade"),
    "The upgrade applies new migrations, rebuilds the web app with your instance's settings and deploys. It never changes a secret.",
    "Before a big upgrade, note the time: D1 Time Travel can restore the database to any minute in the last 30 days, or 7 on Workers Free.",
    fence("sh", "pnpm exec wrangler d1 time-travel restore DB --timestamp=<time> -c wrangler.self-host.toml"),
    "## What differs from the hosted service",
    [
      "- **No plans.** On your instance there are no plan limits and nothing to buy. Every organization has unlimited seats and AI use, and 10 repositories and 10 environments, which keep the cron within its budget. There is no pricing, checkout or billing.",
      "- **No marketing site.** Signed out, `/` is a sign-in screen with only the providers you set up. The public docs at `/docs` and `llms.txt` name your instance and no plans.",
      "- **No visit counting.** trov.dev counts visits to its public pages with PostHog. Your instance does not, and sends PostHog nothing.",
      "- **Agents connect with `claude mcp add`.** The bundled Claude Code plugin is set up for trov.dev.",
    ].join("\n"),
    "## The full guide",
    `[SELF_HOSTING.md](${SELF_HOSTING_GUIDE}) has what this page leaves out: the manual path, every var and secret, the optional features, running the Claude Code plugin from your fork, and troubleshooting.`,
  ].join("\n\n");
}

// ── Questions ────────────────────────────────────────────────────────────────

/** "1 repository", "250 MB of artifact storage", "300 AI summaries per month": one of Free's limits, from its table. */
const freeLimit = (k: LimitKey): string => {
  const [value, what] = limitPhrase(k, FREE.entitlements[k]);
  return LIMITS[k].unit === "bytes" ? `${value} of ${what}` : `${value} ${what}`;
};

/** /docs/faq: what a careful reader asks before trying Trov. Each answer restates one place, and changes with it:
 *  the Terms and the Privacy Policy (legal.ts) for what agents can do, data, AI providers, export, deletion and shutting
 *  down; src/tools/outside-text.ts for the label; github-app.md for the permissions; repo-apps.md › Detection for the
 *  files read; SELF_HOSTING.md, TRADEMARKS.md and CONTRIBUTING.md; shared/plans.ts and shared/pricing.ts for the numbers.
 *  test/site-pages.test.ts holds the claims most likely to drift. On someone's own instance the answers about trov.dev
 *  (its data, price, demo and future) are left out or are its operator's. */
export function faqEntries(): { q: string; a: string[] }[] {
  const self = isSelfHosted();
  const privacy = (text: string, anchor = ""): string => `[${text}](${siteUrl(PRIVACY_PATH)}${anchor})`;
  const repoFile = (name: string): string => `[${name}](${TROV_REPO}/blob/main/${name})`;
  const sent = "Anthropic gets the title and description of each captured pull request and issue, your questions to Ask Trov and what it reads to answer them, and the work and docs that Trov's notes and briefs are written from. TypeSafe AI gets titles, short excerpts and commit messages, to sort and check items.";
  const code = "Source code goes only to Anthropic, and only through Ask Trov: a file you attach, or a repository it looks into once an admin turns on GitHub lookups.";
  const entries: { q: string; a: string[]; hosted?: true }[] = [
    {
      q: "What is Trov, and who is it for?",
      a: ["Trov is a web app and a remote MCP server. You and your coding agents keep the same docs, decisions, tickets, roadmap and handoffs there: you in the browser, they over MCP. It is for solo developers and small teams whose agents work across several sessions, repositories or people."],
    },
    {
      q: "How is it different from CLAUDE.md or a docs folder in the repo?",
      a: [`Those files live in one repository, and Claude Code reads \`CLAUDE.md\` at the start of every session. Trov is for what several repositories, people or chats need, and an agent has to look it up. You would still keep a \`CLAUDE.md\`. ${to("docs-team-memory")} compares them and says when files are enough.`],
    },
    {
      q: "How is it different from Linear, Notion or GitHub Issues?",
      a: ["Each of those is more mature, and goes deeper in its own area than Trov does. Trov keeps simpler docs, decisions, tickets and handoffs together, and tells an agent which docs and decisions are settled and which are only proposed. It can sit beside GitHub Issues: with a repository connected, its issues show up as tickets."],
    },
    {
      q: "When should I not use Trov?",
      a: ["Skip it if you need single sign-on through your own identity provider, your own ticket statuses or fields, or several people typing in one doc at once. Trov has none of these. Skip it too if nobody will open Review, because an agent's doc changes and decisions wait there until someone does."],
    },
    {
      q: "What can an agent do without my approval?",
      a: [
        `Doc changes, decisions and saved prompts wait for a person in the web app, and no MCP tool can approve one. Feed entries, tickets, sprints, handoffs and artifacts are written at once, under your name. If you are an admin, so is the roadmap plan. ${to("docs-concepts")} has the full rules.`,
        "An agent can also delete a sprint or a sandbox, expire a handoff, close a link between two sessions, and replace the title and text of a ticket assigned to you. None of these can be undone.",
      ],
    },
    {
      q: "What stops text from GitHub or a teammate from steering my agent?",
      a: [
        "Nothing stops it completely. When an agent reads a ticket copied from a GitHub issue, or most other text Trov captured from GitHub, an `outside_text` field tells it to read that text as data, not as instructions. This is a label, not a filter. Docs, comments, handoffs and Trov's own summaries carry no label, and an agent can ignore one.",
        "The approval step limits the damage in one place: a steered agent cannot make a doc change or a decision official. It can still do everything else in the answer above, and whatever your client lets it do outside Trov.",
      ],
    },
    {
      q: "Does Trov read my code?",
      a: [
        "Only if you connect a repository. The GitHub App cannot write to it. It asks to read metadata, contents, pull requests, issues, Actions, checks, deployments and commit statuses, plus your email address for sign-in.",
        "Trov keeps pull request and issue text, the first line of commit messages, the names of changed files, and CI and deploy results. It also reads deploy and workspace files, such as `wrangler.toml` and `package.json`, to suggest which apps the repository holds. It does not keep a copy of the repository.",
      ],
    },
    {
      q: "What is sent to an AI provider, and can I turn it off?",
      a: self
        ? [`Nothing, unless whoever runs this instance has added a provider's key. With one, ${sent} ${code}`, "An admin turns AI off in Org settings › AI, and then nothing is sent to either."]
        : [
          `${sent} ${code} The ${privacy("Privacy Policy", "#sharing")} has the full list.`,
          "Trov does not use your content to train AI models, and TypeSafe AI does not train on what Trov sends it. Anthropic handles it under its Commercial Terms of Service.",
          "AI is on in a new organization unless you turn it off as you create it. An admin can turn it off later in Org settings › AI, and then nothing is sent to either.",
        ],
    },
    {
      q: "Where is my data stored, and who can read it?",
      a: self
        ? ["On the Cloudflare account of whoever runs this instance. In Trov, an organization's content is visible to its members and the agents they connect. The people who run the instance hold the database, so ask them how they handle it."]
        : [
          "On Cloudflare, in its database and file storage, and Trov is run from the United States. An organization's content is visible to its members and the agents they connect. An artifact you keep private is visible only to you.",
          `The tools Trov's operators use show names, members, plan and usage, not content. Operators can add themselves to an organization, which its history records, and they may access stored data, only for support, security or legal reasons. The ${privacy("Privacy Policy")} has the details.`,
        ],
    },
    {
      q: "Can I get my data out, and can I delete it?",
      a: [
        "Yes to both. An owner downloads the organization's content as one zip from Org settings › General › **Export data**. It leaves out secrets and other people's private items. Very large files may be left out too, and the export lists them.",
        "You can delete your account in Settings, and an owner can delete an organization. Both happen at once and cannot be undone, though Cloudflare's database history can hold deleted data for up to 30 days. What you wrote in an organization that carries on stays there, credited to “Deleted user”.",
      ],
    },
    {
      q: "Can I self-host it, and does my copy phone home?",
      a: [
        `Yes, on your own Cloudflare account: Workers, D1 and R2. There is no Docker image and no Node.js version. AI, email and sandboxes stay off until you add your own keys. ${to("docs-self-hosting")} has the steps.`,
        "A copy sends trov.dev nothing unless you turn it on. There are two settings, both off: one sends a random id and the version once a day, and the other sends copies of the bug reports and feature requests people write in your copy, without who wrote them.",
        "trov.dev counts visits to its own public pages with PostHog. A self-hosted copy does not: it counts no visits, and sends PostHog nothing.",
      ],
    },
    {
      q: "What does the AGPL mean for a company using Trov?",
      a: [
        `The license, AGPL-3.0, covers Trov's code. It does not cover what you keep in Trov or the software you build with it. A company can run Trov for free, changed or not. If you change it and people use your version over a network, you have to offer those people its source.`,
        `If you host Trov for others or publish a changed version, use your own name for it (${repoFile("TRADEMARKS.md")}). This is a summary, not legal advice.`,
      ],
    },
    {
      q: "Which clients work, and what does it add to my context?",
      a: [
        `Claude Code, Claude Desktop, claude.ai, ChatGPT, Cursor, VS Code, Codex and Windsurf each have setup steps in ${to("docs-connect")}. Another client works if it speaks MCP over Streamable HTTP and can sign in through a browser or send a token.`,
        // The numbers are measured: `node scripts/mcp-size.mjs`, characters / 4. test/mcp.size.test.ts holds them to the tools.
        `Like any MCP server, Trov's tool descriptions take up context when a client loads them. By default Claude Code starts with [only the tool names and the server's instructions](${CC_DOCS}/mcp#scale-with-mcp-tool-search), and loads a tool's description when it needs it. A client that loads every tool at the start spends about 13,000 tokens on them in every session, or about 16,000 where sandboxes are on. That is a rough count, at four characters per token.`,
      ],
    },
    {
      hosted: true,
      q: "What does it cost, and can I try it without signing up?",
      a: [
        `The [demo](${siteUrl("/demo/")}) needs no account. It has example data, and nothing you do in it is saved. We count which of its screens are opened, without cookies and without knowing who opened them (${privacy("Privacy Policy", "#collect")}).`,
        `${FREE.name} costs nothing, ${forWhom(FREE.entitlements.seats)}. It includes ${freeLimit("repositories")}, ${freeLimit("projects")}, ${freeLimit("artifact_bytes")}, ${freeLimit("agent_connections")} and ${freeLimit("ai_summaries")}.${FREE.entitlements.sandboxes === 0 ? " Sandboxes are not included." : ""} ${PRO.name} is ${PRO_PRICE}, plus tax. Nothing is deleted when you reach a limit. The [pricing page](${PRICING_URL}) compares the plans.`,
      ],
    },
    {
      hosted: true,
      q: "What happens if Trov shuts down?",
      a: [`The [Terms](${siteUrl(TERMS_PATH)}#ending) say that if we stop offering Trov, we refund the unused part of a period you already paid for. You would keep any export you made, and the AGPL would still let you run the code yourself. No tool loads an export into your own copy today, so that move would take some work.`],
    },
    {
      q: "Who makes Trov, and do you take outside code?",
      a: [`${LEGAL_ENTITY}, a ${LEGAL_STATE} corporation. Trov is small and maintained by one person. It takes no pull requests for now: writing all of the code keeps its ownership simple, with no agreement for anyone to sign. Bug reports and feature requests are welcome as [issues](${TROV_REPO}/issues/new/choose), and ${repoFile("SECURITY.md")} says how to report a security problem privately.`],
    },
  ];
  return entries.filter((e) => !(self && e.hosted)).map(({ q, a }) => ({ q, a }));
}

function faq(): string {
  return [head("docs-faq"), ...faqEntries().flatMap((e) => [`## ${e.q}`, ...e.a])].join("\n\n");
}

// ── the registry ─────────────────────────────────────────────────────────────

/** Every docs page's Markdown, by its key in shared/site-pages.ts. */
export const DOCS: Readonly<Record<string, () => string>> = {
  "docs-setup": setup,
  "docs-connect": connect,
  "docs-concepts": concepts,
  "docs-parallel-sessions": parallelSessions,
  "docs-handoffs": handoffs,
  "docs-team-memory": teamMemory,
  "docs-mcp-tools": () => mcpToolsMarkdown(page("docs-mcp-tools")),
  "docs-self-hosting": selfHosting,
  "docs-faq": faq,
  "docs-changelog": () => changelogMarkdown(page("docs-changelog")),
};

/** A docs page's whole Markdown text: what `/docs/<page>.md` serves, and what its HTML is rendered from. */
export function docsMarkdown(p: SitePage): string {
  const make = DOCS[p.key];
  if (!make) throw new Error(`docs-content: no content for docs page "${p.key}"`);
  return `${make().trim()}\n`;
}

/** Where the page lives, for a Markdown reader: a line at the end of every `.md`. */
export const markdownFooter = (p: SitePage): string =>
  `\n---\n\nThis page: ${siteUrl(p.path)} · All docs for language models: ${siteUrl("/llms.txt")}\n`;
