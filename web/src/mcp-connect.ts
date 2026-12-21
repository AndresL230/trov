// Connecting a coding agent to Trov — the ONE copy of the commands and the three sign-in steps.
// Settings › MCP access (render.ts `mcpAccessSection`), the Get Started guide and the first-run
// wizard (welcome.ts) all show exactly this, so the instructions cannot drift apart.
// They are Claude Code's steps; `otherClientsLink` sends everyone else (a chat on claude.ai, Cursor, …)
// to the public Connect page, which has each client's own.
// Pure markup; the Copy buttons' acts (`copyPluginInstall`, `copyBrowserConnect`) are main.ts's.

import { pagePath } from "@shared/site-pages";
import { COPY_BTN_LOOK, COPY_GLYPH, esc } from "./ui";
import { isSelfHosted } from "./instance";

/** This Trov's own MCP endpoint — the origin the SPA is served from, so a local
 *  `wrangler dev` hands out a local URL and prod hands out prod's. */
export const mcpEndpoint = (): string =>
  `${typeof location !== "undefined" && location.origin ? location.origin : "https://trov.dev"}/mcp`;

/** The two Claude Code commands that install the Trov plugin — Settings › MCP access,
 *  the Get Started guide and the first-run wizard all show exactly this. */
export const PLUGIN_INSTALL = `/plugin marketplace add AndresL230/trov
/plugin install trov@trov`;

/** The by-hand setup: the server with no header — Claude Code then signs in through the
 *  browser on `/mcp` → Authenticate, exactly as the plugin does. Mints nothing. */
export function browserConnectCommand(url: string = mcpEndpoint()): string {
  return `claude mcp add --transport http --scope user trov ${url}`;
}

export const mcpCode = (t: string) => `<code style="font-family:var(--code);font-size:11.5px;color:var(--fg)">${t}</code>`;
export const mcpStrong = (t: string) => `<strong style="font-weight:600;color:var(--fg)">${t}</strong>`;
/** A command with a small Copy icon in its corner, so the text keeps the box's full width —
 *  the MCP tile's install commands and the by-hand setup's `claude mcp add`. */
export function copyBox(text: string, act: string, label: string): string {
  return `<div style="position:relative;margin-top:7px;background:var(--bg-sunken);border:1px solid var(--border);border-radius:8px;padding:7px 36px 7px 11px">
        <pre style="margin:0;font-family:var(--code);font-size:11.5px;line-height:1.6;color:var(--fg);white-space:pre-wrap;overflow-wrap:anywhere">${esc(text)}</pre>
        <button data-act="${act}" class="cnpy-copybtn" title="Copy" aria-label="${label}" style="position:absolute;top:5px;right:5px;${COPY_BTN_LOOK}">${COPY_GLYPH}</button>
      </div>`;
}

/** The plugin's `.mcp.json` names trov.dev (plugins/trov), so on someone's own instance (instance.ts) the first
 *  step adds the server by hand instead, with this instance's address, and there is no by-hand alternative to offer. */
export const connectsByHand = (): boolean => isSelfHosted();

/** The browser sign-in as three steps: install the plugin (on a self-hosted instance, add the server by hand),
 *  `/mcp` → Authenticate, approve in the browser. `orgName` = the org on screen (the consent page asks which one); `lands` = where the
 *  connection shows up once allowed, in the words of the screen showing these steps. */
export function connectSteps(orgName = "", lands = "it shows up under Connected apps"): string {
  // The steps read in order on their own — no number badges (the owner's call, 2026-09-27).
  const step = (body: string) => `<li style="min-width:0;font-size:13px;line-height:1.55;color:var(--fg-70)">${body}</li>`;
  return `<ol aria-label="Connect Claude Code" style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px;min-width:0">
        ${connectsByHand()
          ? step(`Add the Trov server to Claude Code:${copyBox(browserConnectCommand(), "copyBrowserConnect", "Copy the command")}`)
          : step(`Install the Trov plugin in Claude Code:${copyBox(PLUGIN_INSTALL, "copyPluginInstall", "Copy the install commands")}`)}
        ${step(`Run ${mcpCode("/mcp")}, choose ${mcpStrong("trov")}, then ${mcpStrong("Authenticate")}.`)}
        ${step(`Your browser opens Trov. ${orgName ? `Choose how the connection picks an organization (you're in ${mcpStrong(esc(orgName))} now)` : "Choose how the connection picks an organization"}, then click ${mcpStrong("Allow")} &mdash; ${lands}.`)}
      </ol>`;
}
/** What a connection reaches — said under the steps wherever they are shown. */
export const CONNECTION_NOTE = "One connection covers all your organizations. When you allow it you choose how it picks one: follow the repository you are working in, or the organizations you tick, one at a time. You can change that later in Settings.";

/** For a person whose agent is not Claude Code: the public Connect page (every client's setup, and
 *  what a chat with no repository can do), in a new tab so the app keeps its place. */
export function otherClientsLink(): string {
  return `<a href="${pagePath("docs-connect")}" target="_blank" rel="noopener" data-mcp-other-clients class="cnpy-mutelink" style="font-weight:500;color:var(--fg-55);text-decoration:none;white-space:nowrap">Claude on the web, Cursor and other clients &rarr;</a>`;
}
