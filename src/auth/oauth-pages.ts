// The three pages the OAuth flow renders from the Worker (not the SPA, so the flow
// never depends on the web bundle loading). Pure string templates; every dynamic
// value is escaped. They wear the landing's sign-in dialog (web/src/landing.ts
// `signInDialog`): the Trov mark and wordmark, Geist, the same card, tokens and
// buttons — copied here because the Worker cannot import from web/. Radii are the
// app's authored values at its `--corner-scale` (.4), since trov.css isn't loaded.

import { TROV_MARK_PATH, trovMark } from "@shared/mark";
import { stableFontFaceCss } from "@shared/fonts";
import { LEGAL_ENTITY, LEGAL_LINKS, SOURCE_PATH, consentHtml, copyrightLine } from "@shared/legal-core";

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

// Trov's brand, as the app's light theme has it (web/src/trov.css): the mark's purple on white. ONE
// palette, no dark variant — the app opens light by default, and its dark theme is not the brand's purple.
// The tokens are trov.css's light values, the WCAG AA ones (2026-10: --fg-40, --accent, --accent-soft and the
// banner's gradient moved with it) — change them together.
//
// The card is the app's FIRST-RUN card (web/src/trov.css `.cnpy-orgs-card` / `.cnpy-orgs-banner`): a purple
// banner — gradient, a soft highlight, a dot grid fading in from the right, the mark large and faint behind
// the title — then the body, and a quiet foot strip. These pages are steps of the same journeys (connecting
// an app, signing in to pay), so they must not look like a different product. The markup is unchanged:
// `.head` IS the banner, and the card pads its other children.
/** The mark as a CSS image (white), for the banner's large faint mark. */
const MARK_URI = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#fff" d="${TROV_MARK_PATH}"/></svg>`)}`;

// Geist (and Geist Mono, declared but not drawn here) from Trov's own origin: the build's stable copies (shared/fonts.ts), so the page's
// CSP needs only `font-src 'self'` and no third party is asked for anything.
const FONT_FACES = stableFontFaceCss();

const CSS = `
:root{color-scheme:light;--bg:#f6f6f7;--card:#ffffff;--fg:#16161a;--fg-70:#4f4f58;--fg-55:#6e6e78;--fg-40:#70707a;--border:rgba(20,20,30,.08);--border-strong:rgba(20,20,30,.15);--hover:rgba(20,20,30,.04);--accent:#525cc3;--mark:#616ACB;--accent-fg:#fff;--accent-soft:rgba(82,92,195,.12);--red:#c53030;--red-soft:rgba(197,48,48,.08);--shadow:0 32px 64px -24px rgba(20,20,30,.18),0 4px 12px -4px rgba(20,20,30,.08);--label:'Geist',system-ui,-apple-system,'Segoe UI',sans-serif;--code:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:radial-gradient(55% 60% at 50% 46%,rgba(97,106,203,.2) 0%,rgba(97,106,203,0) 72%),var(--bg);color:var(--fg);font-family:'Geist',system-ui,-apple-system,'Segoe UI',sans-serif;-webkit-font-smoothing:antialiased}
.card{width:min(420px,100%);border:0;border-radius:5.6px;overflow:hidden;background:var(--card);box-shadow:0 0 0 1px rgba(20,22,60,.07),0 1px 2px rgba(20,22,60,.04),0 12px 40px -12px rgba(20,22,60,.18)}
.card>:not(.head){margin-left:28px;margin-right:28px}
.card>.head+*{margin-top:22px}
.card>:last-child{margin-bottom:26px}
.head{position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:flex-start;gap:16px;padding:24px 28px 26px;color:#fff;background:radial-gradient(120% 140% at 100% 0%,rgba(255,255,255,.1) 0%,rgba(255,255,255,0) 55%),linear-gradient(135deg,#5e66c7 0%,#4d55bb 48%,#3940a2 100%)}
.head::before{content:"";position:absolute;right:-34px;top:-46px;width:190px;height:190px;opacity:.13;transform:rotate(-8deg);pointer-events:none;background:url("${MARK_URI}") center/contain no-repeat}
.head::after{content:"";position:absolute;inset:0;pointer-events:none;opacity:.5;background-image:radial-gradient(rgba(255,255,255,.22) 1px,transparent 1.2px);background-size:16px 16px;-webkit-mask-image:linear-gradient(90deg,transparent 35%,#000 100%);mask-image:linear-gradient(90deg,transparent 35%,#000 100%)}
.head>*{position:relative;z-index:1}
.head svg path{fill:#fff}
.title{font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.2}
.lede{margin:12px 0 0;font-size:14px;color:var(--fg-70);line-height:1.55}
.lede strong{color:var(--fg);font-weight:600}
.lede.sm{margin-top:8px;font-size:12.5px;color:var(--fg-55)}
.lede.sm strong{font-weight:500;color:var(--fg-70)}
.stack{margin-top:24px;display:flex;flex-direction:column;gap:18px}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;padding:12px 16px;border-radius:3.6px;font:inherit;font-size:14px;font-weight:600;text-decoration:none;cursor:pointer;border:1px solid var(--border-strong);background:transparent;color:var(--fg);transition:background .12s,filter .12s}
.btn:hover{background:var(--hover)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
.btn.primary:hover{filter:brightness(1.06)}
.btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.or{display:flex;align-items:center;gap:12px;font-family:var(--label);font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--fg-40)}
.or span{flex:1;height:1px;background:var(--border)}
.foot{text-align:center;margin-top:22px;font-size:12.5px;color:var(--fg-55);line-height:1.5}
.card>.foot:last-child{margin:22px 0 0;padding:13px 28px;border-top:1px solid var(--border);background:rgba(20,20,30,.045)}
.app{margin-top:22px;display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--border);border-radius:4px;background:var(--hover)}
.app-ic{flex:none;width:36px;height:36px;border-radius:3.6px;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent)}
.app-name{font-size:14px;font-weight:600;overflow-wrap:anywhere}
.app-sub{margin-top:2px;font-size:12px;color:var(--fg-55)}
.host{font-family:var(--label);font-size:12px;color:var(--fg);background:var(--bg);border:1px solid var(--border);border-radius:2.4px;padding:1px 6px;overflow-wrap:anywhere}
.label{margin:20px 0 10px;font-family:var(--label);font-size:10.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--fg-40)}
.perms{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:9px}
.perms li{display:flex;gap:10px;align-items:flex-start;font-size:13.5px;color:var(--fg-70);line-height:1.5}
.perms svg{flex:none;margin-top:3px;color:var(--accent)}
.orgs{margin:0;padding:0;border:0;min-width:0;display:flex;flex-direction:column;gap:8px}
.orgs .label{padding:0}
.org{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:4px;font-size:14px;cursor:pointer;transition:background .12s,border-color .12s}
.org:hover{background:var(--hover)}
.org:has(input:checked){border-color:var(--accent);background:var(--accent-soft)}
.org:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:2px}
.org input{flex:none;margin:0;accent-color:var(--accent)}
.org-name{min-width:0;font-weight:600;overflow-wrap:anywhere}
.org-slug{margin-left:auto;flex:none;font-family:var(--label);font-size:12px;color:var(--fg-55)}
.who{margin-top:20px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--accent);border-radius:4px;background:var(--accent-soft)}
.who-text{flex:1 1 180px;min-width:0;display:flex;flex-direction:column;gap:2px}
.who-label{font-family:var(--label);font-size:10.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--fg-55)}
.who-name{font-size:15px;font-weight:600;overflow-wrap:anywhere}
.who-handle{font-weight:500;color:var(--fg-70)}
.who-sub{font-size:12px;color:var(--fg-55)}
.who-form{flex:none;margin:0}
.who-out{font:inherit;font-size:12.5px;font-weight:600;color:var(--accent);background:transparent;border:0;padding:4px 0;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.who-out:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.org.mode{align-items:flex-start}
.org.mode input{margin-top:3px}
.mode-text{min-width:0;display:flex;flex-direction:column;gap:3px}
.mode-sub{font-size:12.5px;font-weight:400;line-height:1.5;color:var(--fg-55)}
.mode-sub strong{font-weight:600;color:var(--fg-70)}
.rec{margin-left:8px;font-size:12px;font-weight:500;color:var(--accent);background:var(--accent-soft);border-radius:2.4px;padding:2px 7px;vertical-align:1px}
.orgs.pick{margin-top:14px}
.card:has(input[name=mode][value=repo]:checked) .orgs.pick{display:none}
.orgs.pick .org{cursor:default;gap:12px}
.org-tick{flex:1;min-width:0;display:flex;align-items:center;gap:10px;cursor:pointer}
.org-start{flex:none;display:flex;align-items:center;gap:6px;font-size:12px;color:var(--fg-55);cursor:pointer}
.org:has(.org-tick input:not(:checked)) .org-start{display:none}
.orgs.pick .org:has(.org-tick input:not(:checked)){border-color:var(--border);background:transparent}
.orgs{margin-top:20px}
.orgs .label{margin:0 0 2px}
@media (max-width:440px){.orgs.pick .org-slug{display:none}}
.pick-note{margin:2px 0 0;font-size:12px;line-height:1.5;color:var(--fg-55)}
.row{display:flex;gap:10px;margin-top:24px}
.row .btn{flex:1}
.page{width:min(420px,100%);display:flex;flex-direction:column;align-items:center;gap:16px}
.page>.card{width:100%}
.legal{font-size:12px;line-height:1.7;color:var(--fg-55);text-align:center}
.legal a,.consent a{color:var(--fg-70);text-decoration:underline;text-underline-offset:2px}
.legal a:focus-visible,.consent a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.consent{margin:18px 0 0;font-size:12px;line-height:1.55;color:var(--fg-55);text-align:center}
.err{margin-top:20px;padding:12px 14px;border-radius:4px;background:var(--red-soft);border:1px solid var(--border);color:var(--red);font-size:13.5px;line-height:1.55;overflow-wrap:anywhere}`;

/** The Trov mark (shared/mark.ts), in the page's own `--mark`. */
const MARK = trovMark(26);
export const GITHUB = `<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.19 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"></path></svg>`;
export const GOOGLE = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5c-.3 1.5-1.1 2.7-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.2v3.1C3.2 21.3 7.3 24 12 24z"/><path fill="#FBBC05" d="M5.3 14.3c-.5-1.5-.5-3.1 0-4.6V6.6H1.2c-1.6 3.3-1.6 7.3 0 10.6l4.1-2.9z"/><path fill="#EA4335" d="M12 4.7c1.7 0 3.3.6 4.5 1.7l3.4-3.4C17.9 1.1 15.1 0 12 0 7.3 0 3.2 2.7 1.2 6.6l4.1 3.1c.9-2.9 3.6-5 6.7-5z"/></svg>`;
const APP = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="m7 9 3 3-3 3M13 15h4"></path></svg>`;
const CHECK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>`;

/** Under the card on every page the Worker renders itself (these, and the billing notices): the legal pages
 *  and the source of the version running (AGPL-3.0 §13 — `/source` is the deployed commit), as plain links
 *  on Trov's own origin. Nothing here asks anyone for anything. */
export const LEGAL_FOOT = `<nav class="legal" aria-label="Legal and source">${LEGAL_LINKS.map((l) => `<a href="${l.path}">${esc(l.label)}</a>`).join(" · ")}<br>${esc(copyrightLine())}</nav>`;

/** The foot for an instance run by someone other than the hosted service (src/instance.ts `legalEntity`): the
 *  hosted service's Terms, Privacy and Refunds are not its own, so only the source link (AGPL-3.0 §13) stays, and
 *  its own name when it set one. The hosted entity gets `LEGAL_FOOT` itself. */
export function legalFoot(entity: string | null): string {
  if (entity === LEGAL_ENTITY) return LEGAL_FOOT;
  const source = LEGAL_LINKS.filter((l) => l.path === SOURCE_PATH).map((l) => `<a href="${l.path}">${esc(l.label)}</a>`).join("");
  return `<nav class="legal" aria-label="Source">${source}${entity ? `<br>${esc(copyrightLine(undefined, entity))}` : ""}</nav>`;
}

/** A page built on `shell`, as THIS instance sends it: its foot names who runs the instance. Byte-identical on a
 *  hosted deployment. What every route that answers with one of these pages passes it through. */
export const forInstance = (html: string, entity: string | null): string => (entity === LEGAL_ENTITY ? html : html.replace(LEGAL_FOOT, legalFoot(entity)));

export function shell(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<title>${esc(title)} · Trov</title><style>${FONT_FACES}${CSS}</style></head><body><div class="page"><main class="card">${body}</main>${LEGAL_FOOT}</div></body></html>`;
}

export const head = (title: string) => `<div class="head">${MARK}<span class="title">${esc(title)}</span></div>`;

export function errorPage(message: string): string {
  return shell("Can't connect", head("Can't connect this app")
    + `<div class="err" role="alert">${esc(message)}</div>`
    + `<div class="foot">You can close this tab.</div>`);
}

/** `providers`: which sign-in providers this deployment has configured (src/instance.ts `signInProviders`); only
 *  those are offered. Both, by default (trov.dev). `consent`: the hosted service's Terms and Privacy apply here
 *  (src/instance.ts `hostedLegal`); a self-hosted instance's page does not ask anyone to agree to them. */
export function signInPage(clientName: string, providers: { github: boolean; google: boolean } = { github: true, google: true }, consent = true): string {
  const buttons = [
    providers.github ? `<a class="btn primary" href="/auth/login">${GITHUB}Sign in with GitHub</a>` : "",
    providers.google ? `<a class="btn${providers.github ? "" : " primary"}" href="/auth/google/login">${GOOGLE}Continue with Google</a>` : "",
  ].filter(Boolean);
  return shell("Sign in", head("Sign in to Trov")
    + `<p class="lede">to connect <strong>${esc(clientName)}</strong></p>`
    + `<div class="stack">`
    + (buttons.length ? buttons.join(`<div class="or"><span></span>or<span></span></div>`) : `<div class="err" role="alert">No sign-in provider is configured on this Trov instance. Ask its operator.</div>`)
    + `</div>`
    // Signing in here can create the account (onboarding follows, with its own checkbox): say what it agrees to.
    + (consent ? `<p class="consent" data-consent>${consentHtml()}</p>` : "")
    + `<div class="foot">After you sign in, Trov asks you to confirm before anything is connected.</div>`);
}

/** Signed in, but a member of no organization: a connection acts inside the person's organizations, so
 *  there is nothing to approve yet. No form — the person joins or creates an org in the app and starts again. */
export function noOrgPage(clientName: string, handle: string): string {
  return shell("Join an organization first", head("Join an organization first")
    + `<p class="lede"><strong>${esc(clientName)}</strong> works inside your organizations, and <strong>@${esc(handle)}</strong> isn't a member of one yet.</p>`
    + `<div class="stack"><a class="btn primary" href="/">Open Trov</a></div>`
    + `<div class="foot">Create an organization or accept an invite there, then start the connection again from the app.</div>`);
}

/** How many organizations a person can have and still get them ALL ticked on the consent page. */
export const CONSENT_TICK_ALL_MAX = 4;

export interface ConsentChoice { mode: "manual" | "repo"; orgs: string[]; current: string }

/** Where a client that runs in a browser tab sends the person back: claude.ai's custom connectors, and
 *  ChatGPT's apps (`chatgpt.com/connector/oauth/<id>`, the older `chatgpt.com/connector_platform_oauth_redirect`,
 *  and OpenAI's own review tool on `platform.openai.com`). Such an app has no code checkout, so "the
 *  repository you are in" means nothing to it. */
const WEB_CLIENT_HOSTS = ["claude.ai", "claude.com", "chatgpt.com", "openai.com"];
export const isWebClient = (redirectHost: string): boolean => {
  const host = redirectHost.toLowerCase();
  return WEB_CLIENT_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
};

/** One of the person's organizations, as the page lists it. `sample`: their Sample workspace (0087_sample_orgs). */
export interface ConsentOrg { slug: string; name: string; sample?: boolean }

/** What the page preselects: follow the repository for a person in several organizations (one
 *  connection then works in each of their repositories), manual for a person in one — and for a `web`
 *  client (`isWebClient`), which has no repository to follow; every organization ticked when there are
 *  few, only the starting one when there are many; starting in the first.
 *  A Sample workspace is not an organization to work in: one REAL organization beside it is a person in one (manual,
 *  that one ticked and starting; "follow the repository" would leave their agent with nothing until a repository is
 *  connected), and no connection starts in the sample while there is a real one. */
export function defaultConsentChoice(orgs: Pick<ConsentOrg, "slug" | "sample">[], web = false): ConsentChoice {
  const real = orgs.filter((o) => o.sample !== true);
  const start = real[0] ?? orgs[0];
  if (real.length === 1) return { mode: "manual", orgs: [start.slug], current: start.slug };
  return {
    mode: orgs.length > 1 && !web ? "repo" : "manual",
    orgs: (orgs.length <= CONSENT_TICK_ALL_MAX ? orgs : [start]).map((o) => o.slug),
    current: start?.slug ?? "",
  };
}

/**
 * The consent page. `orgs` are the signed-in person's organizations (never empty — `noOrgPage` is that
 * case). It asks ONE question the old page did not: how the connection chooses among them (0051).
 *
 *   Follow the repository — it works in whichever of the person's organizations has the repository the
 *     agent is in connected, and reads and writes nothing anywhere else. Nothing more to pick.
 *   Manual — it works in the organizations the person TICKS, one at a time, starting in the one marked
 *     "starts here". With one organization there is nothing to tick: it is named and sent hidden.
 *
 * No script runs on this page (its CSP allows none): the organization list is shown or hidden by which
 * mode radio is checked (`:has`), and every control belongs to the form below through `form="consent"`.
 * What is posted is only a REQUEST — the server binds each organization through a live membership check.
 * `choice` is what to preselect (the defaults, or what the person sent when the page comes back with `error`).
 */
export function consentPage(p: {
  clientName: string; redirectHost: string; handle: string; name?: string | null; orgs: ConsentOrg[];
  hidden: Record<string, string>; csrf: string; choice?: ConsentChoice; error?: string;
}): string {
  const one = p.orgs.length === 1 ? p.orgs[0] : null;
  const web = isWebClient(p.redirectHost);
  const suggested = defaultConsentChoice(p.orgs, web);
  const choice = p.choice ?? suggested;
  // Beside the mode the page preselects, so the badge and the choice cannot disagree. With one organization there is
  // nothing to recommend.
  const recOn = (mode: ConsentChoice["mode"]): string => (!one && suggested.mode === mode ? rec : "");
  const rec = `<span class="rec">Recommended</span>`;
  const inputs = Object.entries({ ...p.hidden, csrf: p.csrf, ...(one ? { org: one.slug, current: one.slug } : {}) })
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
  const modeRow = (value: "repo" | "manual", title: string, sub: string, badge = "") =>
    `<label class="org mode"><input type="radio" name="mode" value="${value}" form="consent"${choice.mode === value ? " checked" : ""}>`
    + `<span class="mode-text"><span class="org-name">${title}${badge}</span><span class="mode-sub">${sub}</span></span></label>`;
  const modes = `<fieldset class="orgs"><legend class="label">How it picks an organization</legend>`
    + modeRow("repo", "Follow the repository",
      web ? "For an agent working inside a code repository. This app is not in one, so it would have to be told the repository each time."
        : "Works in whichever of your organizations has the repository you are in connected; anywhere else it reads and writes nothing.",
      recOn("repo"))
    + modeRow("manual", "Manual",
      one ? `Works in <strong>${esc(one.name)}</strong>. If you join another organization, you add it in Settings.`
        : "Works in the organizations you tick, one at a time. You, or the agent, switch between them.",
      recOn("manual"))
    + `</fieldset>`;
  const picker = one ? "" : `<fieldset class="orgs pick"><legend class="label">It may use</legend>`
    + p.orgs.map((o) => `<div class="org"><label class="org-tick"><input type="checkbox" name="org" value="${esc(o.slug)}" form="consent"${choice.orgs.includes(o.slug) ? " checked" : ""}>`
      + `<span class="org-name">${esc(o.name)}</span><span class="org-slug">${esc(o.slug)}</span></label>`
      + `<label class="org-start"><input type="radio" name="current" value="${esc(o.slug)}" form="consent"${choice.current === o.slug ? " checked" : ""}>starts here</label></div>`).join("")
    + `<p class="pick-note">Tick at least one. You can add or remove organizations later in Settings › MCP access.</p>`
    + `</fieldset>`;
  return shell("Connect an app", head("Connect an app")
    // WHO is approving, first and plainly: the browser an app opens may be signed in to another
    // account than the one the person expects, and the connection then lands under that one. "Not
    // you?" is a form of its own (a POST: signing out is never a link) that signs this browser out and
    // comes back to the same request, which then asks for a sign-in.
    + `<div class="who"><div class="who-text"><span class="who-label">Signed in as</span>`
    + `<span class="who-name">${p.name && p.name.trim() && p.name.trim().toLowerCase() !== p.handle.toLowerCase() ? `${esc(p.name.trim())} <span class="who-handle">(@${esc(p.handle)})</span>` : `@${esc(p.handle)}`}</span>`
    + `<span class="who-sub">The app will act as this account.</span></div>`
    + `<form method="post" action="/oauth/switch-account" class="who-form">${Object.entries({ ...p.hidden, csrf: p.csrf }).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("")}`
    + `<button class="who-out" type="submit">Not you? Sign out</button></form></div>`
    + `<div class="app"><div class="app-ic">${APP}</div><div style="min-width:0">`
    + `<div class="app-name">${esc(p.clientName)}</div>`
    + `<div class="app-sub">Returns you to <span class="host">${esc(p.redirectHost)}</span></div>`
    + `</div></div>`
    + (p.error ? `<div class="err" role="alert">${esc(p.error)}</div>` : "")
    + modes
    + picker
    + `<div class="label">It can</div>`
    + `<ul class="perms">`
    + `<li>${CHECK}<span>Read what you can read in the organization it is working in: docs, decisions, the roadmap, tickets and your work</span></li>`
    + `<li>${CHECK}<span>Write as you through MCP: file and update tickets, stage docs and decisions, and create, change and delete sprints</span></li>`
    + `<li>${CHECK}<span>If you're an admin there, edit the roadmap plan</span></li>`
    + `</ul>`
    + `<form id="consent" method="post" action="/oauth/authorize">${inputs}<div class="row">`
    + `<button class="btn" type="submit" name="decision" value="deny" formnovalidate>Deny</button>`
    + `<button class="btn primary" type="submit" name="decision" value="allow">Allow</button></div></form>`
    + `<div class="foot">The app's name is supplied by the app. You can change this or disconnect it any time in Settings › MCP access.</div>`);
}
