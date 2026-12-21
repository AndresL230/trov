// The first-run page of a self-hosted instance (SELF_HOSTING.md › First run; docs/architecture/env.md › This
// instance). Served by src/index.ts, ONLY when `TROV_SELF_HOSTED` is on, in two cases:
//   • a required secret is missing (`COOKIE_SECRET`): every request but robots.txt, the sitemap, `/source` and the
//     webhooks answers 503 with this page (HTML to a browser, JSON otherwise), since a session cannot be read or
//     made without it. Before this, Web Crypto refused the empty HMAC key and the request was a bare 500;
//   • no sign-in provider has both halves of its client: `/` signed out and the provider login routes answer it
//     (`/` with 200, the login routes with 503), in place of a sign-in screen with no way in.
// The steps come from shared/first-run-core.ts, the same as the app's signed-out card. Names only: a missing
// secret is named, nothing says which ARE set, and no value is ever read into the page or the log.
//
// On any other deployment (trov.dev) nothing here runs.
import type { Env } from "./env";
import { firstRunGuide, needsFirstRun, type FirstRunGuide, type FirstRunInput } from "@shared/first-run-core";
import { esc, forInstance, head, shell } from "./auth/oauth-pages";
import { configuredOrigin, legalEntity, missingSecrets, publicOrigin, selfHosted, signInProviders, sourceRepo } from "./instance";

/** The paths the provider sign-in starts at (src/auth/routes.ts): with no provider, they answer this page. */
export const SIGN_IN_PATHS: readonly string[] = ["/auth/login", "/auth/google/login"];

/** What is missing on this instance, or null when nothing is (or it is not self-hosted). `keysUnread`: the keys saved
 *  in Platform › Instance could not be read for this request (src/data/instance-keys.ts `instanceKeysUnread`), so a
 *  provider that may be saved there is not reported missing: everyone keeps the sign-in screen, and sign-in goes on
 *  with whatever the Worker itself sets, rather than the whole instance turning into the setup page while D1 hiccups. */
export function firstRunState(env: Env, requestUrl: string, o: { keysUnread?: boolean } = {}): FirstRunInput | null {
  if (!selfHosted(env)) return null;
  const sign = signInProviders(env);
  const { required, recommended } = missingSecrets(env);
  const input: FirstRunInput = {
    origin: publicOrigin(env, new URL(requestUrl).origin),
    sourceRepo: sourceRepo(env),
    noSignIn: !sign.github && !sign.google && !o.keysUnread,
    required, recommended,
  };
  return needsFirstRun(input) ? input : null;
}

/** Logged once per isolate and per set of missing names: what is missing, never a value. */
let logged = "";
export function logFirstRun(i: FirstRunInput): void {
  const key = [...i.required, i.noSignIn ? "sign-in" : "", ...i.recommended].join(",");
  if (key === logged) return;
  logged = key;
  const parts = [
    i.required.length ? `missing required secret ${i.required.join(", ")}` : "",
    i.noSignIn ? "no sign-in provider configured (GITHUB_CLIENT_ID/GITHUB_CLIENT_SECRET or GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET)" : "",
    i.recommended.length ? `missing recommended secret ${i.recommended.join(", ")}` : "",
  ].filter(Boolean);
  console.error(`trov first run: ${parts.join("; ")}. See SELF_HOSTING.md, First run.`);
}

/** Logged once per isolate: `TROV_KEK` is missing on an instance that otherwise runs. Its features answer 503
 *  `secrets_unavailable` (src/data/secrets.ts), which the app words for the person; this names the cause for the
 *  operator. Self-hosted only. */
let kekLogged = false;
export function logMissingKek(env: Env): void {
  if (kekLogged || !selfHosted(env) || missingSecrets(env).recommended.length === 0) return;
  kekLogged = true;
  console.error("trov: TROV_KEK is not set. Connecting a repository with a token or adding a hosting provider fails until it is. See SELF_HOSTING.md, First run.");
}

/** A self-hosted instance answering on its `*.workers.dev` name with no PUBLIC_ORIGIN: links, OAuth callbacks and mail
 *  follow whichever host each request came in on. Platform › Instance shows the same advice (`workersDevOrigin`). */
export const workersDevOrigin = (env: Pick<Env, "PUBLIC_ORIGIN" | "TROV_SELF_HOSTED">, url: URL): boolean =>
  selfHosted(env) && !configuredOrigin(env) && url.hostname.toLowerCase().endsWith(".workers.dev");

/** Logged once per isolate (`workersDevOrigin`): the operator should set PUBLIC_ORIGIN. Self-hosted only. */
let workersDevLogged = false;
export function logWorkersDevOrigin(env: Env, url: URL): void {
  if (workersDevLogged || !workersDevOrigin(env, url)) return;
  workersDevLogged = true;
  console.warn("trov: PUBLIC_ORIGIN is not set and this request came in on a workers.dev address, so links and sign-in callbacks follow the host of each request. Set PUBLIC_ORIGIN to the instance's address. See SELF_HOSTING.md, Your address.");
}

/** For tests: forget what was logged. */
export function resetFirstRunLog(): void { logged = ""; kekLogged = false; workersDevLogged = false; }

const CSS = `<style>
.fr h2{margin:22px 0 8px;font-size:14px;font-weight:600}
.fr p{margin:6px 0 0;font-size:13.5px;line-height:1.55;color:var(--fg-70)}
.fr ol{margin:8px 0 0;padding-left:20px;font-size:13.5px;line-height:1.55;color:var(--fg-70)}
.fr li+li{margin-top:6px}
.fr code,.fr pre{font-family:var(--code);font-size:12px}
.fr code{background:var(--bg);border:1px solid var(--border);border-radius:2.4px;padding:1px 5px;overflow-wrap:anywhere;color:var(--fg)}
.fr pre{margin:10px 0 0;padding:10px 12px;background:var(--bg);border:1px solid var(--border);border-radius:4px;overflow-x:auto;line-height:1.6;color:var(--fg)}
.fr a{color:var(--accent)}
.fr .req{font-weight:600;color:var(--fg)}
</style>`;

/** The page's body: what is missing and how to set it, for this instance's origin. */
export function firstRunHtml(g: FirstRunGuide): string {
  const secrets = g.secrets.map((s) => `<li><code>${esc(s.name)}</code> <span class="${s.required ? "req" : ""}">${s.required ? "Required." : "Recommended."}</span> ${esc(s.why)}${s.generate ? ` Generate one with <code>${esc(s.generate)}</code>.` : ""}</li>`).join("");
  const providers = g.providers.map((p) => `<li><strong>${esc(p.name)}</strong>: create an OAuth client at <a href="${esc(p.createUrl)}" rel="noopener">${esc(p.createUrl.replace(/^https:\/\//, ""))}</a> with this ${esc(p.callbackLabel.toLowerCase())}: <code data-callback="${esc(p.provider)}">${esc(p.callbackUrl)}</code>. Then set <code>${esc(p.secrets[0])}</code> and <code>${esc(p.secrets[1])}</code>.</li>`).join("");
  return `${CSS}<div class="fr" data-first-run>
    <p>${esc(g.intro)}</p>
    ${g.secrets.length ? `<h2>Secrets</h2><ol>${secrets}</ol>` : ""}
    ${g.providers.length ? `<h2>A sign-in provider (one is enough)</h2><ol>${providers}</ol>` : ""}
    <h2>Set them</h2>
    <pre>${g.commands.map(esc).join("\n")}</pre>
    <p>${esc(g.dashboard)}</p>
    <p>Step by step: <a href="${esc(g.docsUrl)}" rel="noopener">SELF_HOSTING.md, First run</a>.</p>
  </div>`;
}

/** The whole page, with the instance's own foot (no hosted Terms on a self-hosted instance). */
export function firstRunPage(env: Env, i: FirstRunInput): string {
  const g = firstRunGuide(i);
  return forInstance(shell("Set up", head(g.title) + firstRunHtml(g)), legalEntity(env));
}

/** The answer: the page to a browser (GET / HEAD that accepts HTML), JSON naming what is missing otherwise. */
export function firstRunResponse(request: Request, env: Env, i: FirstRunInput, status: 200 | 503): Response {
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
  const wantsHtml = (request.method === "GET" || request.method === "HEAD") && (request.headers.get("accept") ?? "").includes("text/html");
  if (!wantsHtml) {
    return Response.json({
      error: "instance_not_configured",
      missing: [...i.required, ...(i.noSignIn ? ["sign-in provider"] : [])],
      message: "This Trov instance is not set up yet. See SELF_HOSTING.md, First run.",
    }, { status: status === 200 ? 503 : status, headers });
  }
  return new Response(request.method === "HEAD" ? null : firstRunPage(env, i), { status, headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
}
