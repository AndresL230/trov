// Sandboxes — the typed client for the screens' cookie routes (src/sandboxes/routes.ts, under /api/o/:slug;
// shared/sandboxes-core.ts names them). Every call goes through api.ts's ONE sender (`apiFetch`: the org prefix, the
// session cookie, a 401 as `Unauthorized`, the preview's write block). A refusal is an `OrgApiError` — its `message`
// the error CODE (`forbidden`, `not_found`, `conflict`, `bad_request`, `not_enabled`, `unavailable`), `detail` the
// server's sentence — said in words with `sandboxErrorText`.
import { apiFetch, ApiError, OrgApiError, PreviewBlocked, rateLimitText } from "./api";
import {
  SANDBOXES_ROUTE, SANDBOXES_REFRESH_ROUTE, SANDBOX_SETTINGS_ROUTE, SANDBOX_RULES_ROUTE, SANDBOX_PROFILES_ROUTE,
  type SandboxesPage, type SandboxRefreshAnswer, type SandboxRules, type SandboxSettingsPage, type SandboxProfileInput, type SandboxProfileView,
} from "@shared/sandboxes-core";

async function refusal(res: Response): Promise<OrgApiError> {
  let j: { error?: unknown; message?: unknown; field?: unknown } = {};
  try { j = (await res.json()) as typeof j; } catch { /* not JSON */ }
  return new OrgApiError(res.status, typeof j.error === "string" ? j.error : String(res.status), typeof j.message === "string" ? j.message : null, null);
}

async function send<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers = { "content-type": "application/json" }; }
  const res = await apiFetch(path, init);
  if (!res.ok) throw await refusal(res);
  return res.json() as Promise<T>;
}

const one = (id: string) => `${SANDBOXES_ROUTE}/${encodeURIComponent(id)}`;

/** `GET /sandboxes` — the Sandboxes screen, from D1 only. */
export const getSandboxesPage = (): Promise<SandboxesPage> => send("GET", SANDBOXES_ROUTE);

/** `POST /sandboxes/refresh` — the explicit Refresh. A runner that cannot answer is a 503 whose body still says so
 *  (`degraded`, `error`): that answer is returned, not thrown, so the screen can say it. */
export async function refreshSandboxes(): Promise<SandboxRefreshAnswer> {
  const res = await apiFetch(SANDBOXES_REFRESH_ROUTE, { method: "POST" });
  if (res.ok || res.status === 503) {
    const j = (await res.json().catch(() => null)) as SandboxRefreshAnswer | null;
    if (j && typeof j.at === "string" && j.live && typeof j.live === "object") return j;
  }
  throw await refusal(res);
}

export interface SandboxLifecycleAnswer { id: string; name: string; state: string | null; public?: boolean }
export const startSandbox = (id: string): Promise<SandboxLifecycleAnswer> => send("POST", `${one(id)}/start`, {});
export const stopSandbox = (id: string): Promise<SandboxLifecycleAnswer> => send("POST", `${one(id)}/stop`, {});
export const deleteSandbox = (id: string): Promise<{ deleted: string; name: string }> => send("DELETE", one(id));
/** A signed preview link for one port, an hour. */
export const sandboxPreview = (id: string, port: number): Promise<{ url: string; expires_at?: string | null }> => send("POST", `${one(id)}/preview`, { port });

/** `GET /sandbox-settings` — rules, profiles with their recent boots, the org's repositories. */
export const getSandboxSettings = (): Promise<SandboxSettingsPage> => send("GET", SANDBOX_SETTINGS_ROUTE);
export const putSandboxRules = (body: Partial<SandboxRules>): Promise<SandboxRules> => send("PUT", SANDBOX_RULES_ROUTE, body);
export const putSandboxProfile = (key: string, body: Omit<SandboxProfileInput, "key">): Promise<SandboxProfileView | null> =>
  send("PUT", `${SANDBOX_PROFILES_ROUTE}/${encodeURIComponent(key)}`, body);
export const deleteSandboxProfile = (key: string): Promise<{ deleted: string }> => send("DELETE", `${SANDBOX_PROFILES_ROUTE}/${encodeURIComponent(key)}`);

const sentence = (s: string): string => {
  const t = s.trim();
  return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}` : t;
};

/** A refusal in words that say what to do next. The server's own sentence wins where it sent one: it names the rule
 *  (a profile field, the plan, the runner), never a value someone typed. */
export function sandboxErrorText(e: unknown, fallback: string): string {
  if (e instanceof PreviewBlocked) return e.words ?? "This is a preview: nothing was sent.";
  if (!(e instanceof ApiError)) return `${fallback} Check your connection and try again.`;
  const limited = rateLimitText(e);
  if (limited) return limited;
  const detail = e instanceof OrgApiError ? e.detail : null;
  if (detail) return sentence(detail);
  switch (e.message) {
    case "forbidden": return "Only an admin or an owner of this organization can do that.";
    case "not_found": return "That sandbox is gone. Refresh the page.";
    case "unavailable": return "The sandbox service didn't answer. Try again in a minute.";
    case "not_enabled": return "Sandboxes aren't on for this organization.";
    default: return `${fallback} Try again.`;
  }
}
