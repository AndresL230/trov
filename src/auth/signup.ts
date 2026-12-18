// Who may create a NEW account on this instance (`TROV_SIGNUP_ALLOW`; docs/architecture/auth-identity-people.md ›
// Who may sign up). Unset: anyone, as on trov.dev. Set: a comma-separated list of
//   • `@acme.com`        : a person whose provider-VERIFIED email is at exactly that domain (not a subdomain);
//   • `github-org:acme`  : a person signing in with GitHub who is a member of that GitHub organization.
// A person who already has an account signs in whatever the list says (`completeSignIn` answers them before it
// gets here), and so does anyone with a PENDING invitation addressed to their verified email or GitHub login.
// Anyone else is refused at the sign-in fork (`/?denied=signup`) and nothing is written.
//
// The GitHub-org check asks GitHub with the person's own sign-in token (`GET /orgs/{org}/members/{login}`, 204 = a
// member): a PUBLIC member always passes; a private one passes when the token can see the org's members, which is
// why sign-in asks for `read:org` while a `github-org:` entry is set (src/auth/github.ts `buildAuthorizeUrl`).
// A GitHub App's user token ignores scopes: there it is the App's "Members: read" organization permission.
import type { Env } from "../env";
import { type PlatformContext, first } from "../data/platform-sql";
import type { ProviderProfile } from "./onboard";

export interface SignupRules {
  /** Lowercased domains, no `@`. */
  domains: string[];
  /** Lowercased GitHub organization logins. */
  githubOrgs: string[];
}

const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const GITHUB_ORG = /^[a-z0-9](?:[a-z0-9-]{0,38})$/;

/** The rules, or null when sign-up is open (the var is unset or blank). Entries that are neither form are ignored
 *  (and logged): a set var never reads as open, so a typo can only let in fewer people. */
export function signupRules(env: Pick<Env, "TROV_SIGNUP_ALLOW">): SignupRules | null {
  const raw = (env.TROV_SIGNUP_ALLOW ?? "").trim();
  if (!raw) return null;
  const rules: SignupRules = { domains: [], githubOrgs: [] };
  for (const part of raw.split(",")) {
    const e = part.trim().toLowerCase();
    if (!e) continue;
    if (e.startsWith("github-org:") && GITHUB_ORG.test(e.slice("github-org:".length))) rules.githubOrgs.push(e.slice("github-org:".length));
    else if (e.startsWith("@") && DOMAIN.test(e.slice(1))) rules.domains.push(e.slice(1));
    else console.warn("TROV_SIGNUP_ALLOW: ignored an entry that is neither @domain nor github-org:<org>", JSON.stringify(e.slice(0, 80)));
  }
  return rules;
}

/** A pending invitation addressed to this sign-in: its verified email, or (GitHub) its login. */
async function invited(p: PlatformContext, profile: ProviderProfile): Promise<boolean> {
  const login = profile.provider === "github" ? profile.subject : null;
  const row = await first<{ x: number }>(p,
    `SELECT 1 AS x FROM org_invites WHERE status = 'pending' AND ((?1 IS NOT NULL AND email = ?1 COLLATE NOCASE) OR (?2 IS NOT NULL AND github_login = ?2 COLLATE NOCASE)) LIMIT 1`,
    profile.email, login);
  return !!row;
}

/** Is this GitHub account a member of `org`? A failed or refused call is "no". */
async function githubMember(org: string, login: string, token: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`https://api.github.com/orgs/${encodeURIComponent(org)}/members/${encodeURIComponent(login)}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "trov" },
    });
    return res.status === 204;
  } catch { return false; }
}

/**
 * May this NEW person create an account? `profile.email` is provider-verified (`completeSignIn`'s contract).
 * `githubToken` is the sign-in's own token, for a `github-org:` entry; without one no org entry matches.
 */
export async function signupAllowed(
  p: PlatformContext, rules: SignupRules, profile: ProviderProfile, deps: { githubToken?: string | null; fetchImpl?: typeof fetch } = {},
): Promise<boolean> {
  const email = profile.email?.toLowerCase() ?? null;
  const domain = email && email.includes("@") ? email.slice(email.lastIndexOf("@") + 1) : null;
  if (domain && rules.domains.includes(domain)) return true;
  if (await invited(p, profile)) return true;
  if (profile.provider === "github" && deps.githubToken && rules.githubOrgs.length) {
    const f = deps.fetchImpl ?? fetch;
    for (const org of rules.githubOrgs) if (await githubMember(org, profile.subject, deps.githubToken, f)) return true;
  }
  return false;
}
