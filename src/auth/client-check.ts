// Does a sign-in client's id and secret belong together? Asked by Platform › Instance › Keys BEFORE a GitHub or Google
// sign-in pair is saved (src/platform/instance-keys.ts), so a mistyped secret, or a client id pasted from another app,
// cannot lock everyone out once their sessions end. A save route, never a render path (CLAUDE.md invariant 7).
//
// The provider is asked to exchange a code that does not exist. With a good pair it says the CODE is bad; with a bad
// pair it says the CLIENT is:
//   • GitHub: `POST https://github.com/login/oauth/access_token` answers `bad_verification_code` for a good pair and
//     `incorrect_client_credentials` for a bad one (both with HTTP 200);
//   • Google: `POST https://oauth2.googleapis.com/token` answers `invalid_grant` (400) for a good pair and
//     `invalid_client` / `unauthorized_client` (401) for a bad one; `redirect_uri_mismatch` means the client is real
//     but this instance's callback URL is not one of its authorized redirect URIs.
// Anything else (a timeout, a network failure, a 5xx, an answer that is neither) is `unreachable`, and the caller
// refuses the save rather than store a pair nobody checked. Nothing here logs; no value leaves but in the request body
// to the provider itself.

export type ClientCheck =
  | { ok: true }
  | { ok: false; why: "mismatch" | "callback" | "unreachable" };

export const CLIENT_CHECK_TIMEOUT_MS = 5000;
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
/** Not a code either provider ever issued. */
const DUMMY_CODE = "trov-client-check-not-a-code";

export interface ClientCheckOpts {
  /** This instance's callback for the provider (Google checks it against the client's authorized redirect URIs). */
  redirectUri: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function checkSignInClient(provider: "github" | "google", clientId: string, clientSecret: string, o: ClientCheckOpts): Promise<ClientCheck> {
  const f = o.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const body = new URLSearchParams(provider === "github"
    ? { client_id: clientId, client_secret: clientSecret, code: DUMMY_CODE, redirect_uri: o.redirectUri }
    : { client_id: clientId, client_secret: clientSecret, code: DUMMY_CODE, grant_type: "authorization_code", redirect_uri: o.redirectUri });
  let res: Response;
  try {
    res = await f(provider === "github" ? GITHUB_TOKEN_URL : GOOGLE_TOKEN_URL, {
      method: "POST", body, redirect: "manual",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded", "user-agent": "trov" },
      signal: AbortSignal.timeout(o.timeoutMs ?? CLIENT_CHECK_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, why: "unreachable" };
  }
  if (res.status >= 500 || (res.status >= 300 && res.status < 400)) return { ok: false, why: "unreachable" };
  const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const error = typeof j?.error === "string" ? j.error : null;
  if (provider === "github") {
    if (error === "bad_verification_code") return { ok: true };
    if (error === "incorrect_client_credentials") return { ok: false, why: "mismatch" };
    if (error === "redirect_uri_mismatch") return { ok: false, why: "callback" };
    return { ok: false, why: "unreachable" };
  }
  if (error === "invalid_grant") return { ok: true };
  if (error === "invalid_client" || error === "unauthorized_client") return { ok: false, why: "mismatch" };
  if (error === "redirect_uri_mismatch") return { ok: false, why: "callback" };
  return { ok: false, why: "unreachable" };
}
