// Who may create a NEW account on this instance (`TROV_SIGNUP_ALLOW`; docs/architecture/auth-identity-people.md ›
// Who may sign up). Unset: anyone, as on trov.dev, and nothing here runs. Set: a comma-separated list of
//   • `@acme.com`        : a person whose provider-VERIFIED email is at exactly that domain (not a subdomain, not a
//                          longer name that ends in it);
//   • `github-org:acme`  : a person signing in with GitHub who is an ACTIVE member of that GitHub organization.
// A person who already has an account signs in whatever the list says (`completeSignIn` answers them before it
// gets here). A new person may also come in on an INVITATION, which counts only while it is pending, from an org that
// is working (not suspended, not archived, not a Sample workspace), and younger than `TROV_INVITE_MAX_AGE_DAYS`
// (default 14; this check only, an invitation stays acceptable in the app as before). An email invitation counts
// for the sign-in whose verified email is that address (case ignored). A GitHub-login invitation counts only for a
// GitHub account created BEFORE the invitation was sent: a login nobody held when it was invited, or a typo, cannot
// be registered afterwards and used to get in. (A login renamed to the invited one after the account was created
// still passes inside that window; the invitation has no account id to bind to without a migration.)
// Anyone else is refused at the sign-in fork (`/?denied=signup`) and nothing is written.
//
// The GitHub-org check asks GitHub with the person's own sign-in token. First `GET /user/memberships/orgs/{org}`,
// which shows a PRIVATE membership when the token can read it (an OAuth App's token with `read:org`, which sign-in
// asks for while a `github-org:` entry is set, src/auth/github.ts `buildAuthorizeUrl`; a GitHub App's user token
// when the App has the "Members: read" organization permission and is installed on that org). Only `state:
// "active"` counts: an invitation to the GitHub org that was not accepted does not. If that call does not say yes,
// `GET /orgs/{org}/public_members/{login}` (204 = a PUBLIC member) is asked. Anything else, an error, a redirect or
// a network failure, is "no": the check fails closed.
import type { Env } from "../env";
import { type PlatformContext, first } from "../data/platform-sql";
import { orgActive } from "../data/archive";
import type { ProviderProfile } from "./onboard";
import { asciiKey, asciiLower, isAscii } from "./ascii";

export interface SignupRules {
  /** Lowercased domains, no `@`. */
  domains: string[];
  /** Lowercased GitHub organization logins. */
  githubOrgs: string[];
  /** How old (in days) an invitation may be and still let a new person in. 0: invitations never do. */
  inviteMaxAgeDays: number;
}

export const DEFAULT_INVITE_MAX_AGE_DAYS = 14;
const MAX_INVITE_MAX_AGE_DAYS = 3650;
const DAY_MS = 86_400_000;

const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const GITHUB_ORG = /^[a-z0-9](?:[a-z0-9-]{0,38})$/;

/** `TROV_INVITE_MAX_AGE_DAYS`: a whole number of days from 0 to 3650, else the default (logged when set but bad). */
export function inviteMaxAgeDays(env: Pick<Env, "TROV_INVITE_MAX_AGE_DAYS">): number {
  const raw = (env.TROV_INVITE_MAX_AGE_DAYS ?? "").trim();
  if (!raw) return DEFAULT_INVITE_MAX_AGE_DAYS;
  if (/^\d{1,4}$/.test(raw) && Number(raw) <= MAX_INVITE_MAX_AGE_DAYS) return Number(raw);
  console.warn(`TROV_INVITE_MAX_AGE_DAYS: ${JSON.stringify(raw.slice(0, 20))} is not a whole number of days from 0 to ${MAX_INVITE_MAX_AGE_DAYS}; using ${DEFAULT_INVITE_MAX_AGE_DAYS}`);
  return DEFAULT_INVITE_MAX_AGE_DAYS;
}

/** The rules, or null when sign-up is open (the var is unset or blank). Entries that are neither form are ignored
 *  (and logged): a set var never reads as open, so a typo can only let in fewer people. */
export function signupRules(env: Pick<Env, "TROV_SIGNUP_ALLOW" | "TROV_INVITE_MAX_AGE_DAYS">): SignupRules | null {
  const raw = (env.TROV_SIGNUP_ALLOW ?? "").trim();
  if (!raw) return null;
  const rules: SignupRules = { domains: [], githubOrgs: [], inviteMaxAgeDays: inviteMaxAgeDays(env) };
  for (const part of raw.split(",")) {
    const written = part.trim();
    if (!written) continue;
    if (!isAscii(written)) {
      console.warn("TROV_SIGNUP_ALLOW: ignored an entry with a character outside ASCII; write domains and org logins in plain ASCII", JSON.stringify(written.slice(0, 80)));
      continue;
    }
    const e = asciiLower(written);
    if (e.startsWith("github-org:") && GITHUB_ORG.test(e.slice("github-org:".length))) rules.githubOrgs.push(e.slice("github-org:".length));
    else if (e.startsWith("@") && DOMAIN.test(e.slice(1))) rules.domains.push(e.slice(1));
    else console.warn("TROV_SIGNUP_ALLOW: ignored an entry that is neither @domain nor github-org:<org>", JSON.stringify(e.slice(0, 80)));
  }
  return rules;
}

/** The domain of a verified address, exactly (ASCII-lowercased; the part after the LAST `@`), or null. An address
 *  with any character outside ASCII has no domain here (./ascii.ts): it never matches an `@domain` entry. */
export function emailDomain(email: string | null): string | null {
  const key = asciiKey(email);
  if (!key) return null;
  const at = key.lastIndexOf("@");
  if (at <= 0 || at === key.length - 1) return null;
  return key.slice(at + 1);
}

/** An ISO timestamp, or null when `s` does not parse. */
const iso = (s: string | null | undefined): string | null => {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/**
 * A pending invitation that lets this sign-in in: from a working, non-sample org, sent within `maxAgeDays`, and
 * addressed to its verified email, or (GitHub) to its login when the account is older than the invitation.
 * Timestamps compare through julianday() so a stored `…Z` and a `….000Z` agree.
 */
async function invited(p: PlatformContext, profile: ProviderProfile, maxAgeDays: number, now: number, githubCreatedAt: string | null): Promise<boolean> {
  if (maxAgeDays <= 0) return false;
  const cutoff = new Date(now - maxAgeDays * DAY_MS).toISOString();
  const login = profile.provider === "github" && githubCreatedAt ? profile.subject : null;
  const row = await first<{ x: number }>(p,
    `SELECT 1 AS x FROM org_invites i JOIN orgs o ON o.id = i.org_id
      WHERE i.status = 'pending' AND ${orgActive("o")} AND o.sample = 0
        AND julianday(i.created_at) >= julianday(?3)
        AND ((?1 IS NOT NULL AND i.email = ?1 COLLATE NOCASE)
          OR (?2 IS NOT NULL AND i.github_login = ?2 COLLATE NOCASE AND julianday(i.created_at) >= julianday(?4)))
      LIMIT 1`,
    profile.email, login, cutoff, githubCreatedAt);
  return !!row;
}

const ghHeaders = (token: string) => ({ authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "trov" });

/** Is this GitHub account an ACTIVE member of `org`, privately or publicly? Any failure, refusal or redirect is "no". */
export async function githubMember(org: string, login: string, token: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`https://api.github.com/user/memberships/orgs/${encodeURIComponent(org)}`, { headers: ghHeaders(token), redirect: "manual" });
    if (res.status === 200) {
      const m = (await res.json().catch(() => null)) as { state?: unknown; organization?: { login?: unknown } } | null;
      const orgLogin = typeof m?.organization?.login === "string" ? asciiLower(m.organization.login) : null;
      if (m?.state === "active" && orgLogin === asciiLower(org)) return true;
    } else if (res.status === 403) {
      // The token cannot read this org's memberships (no `read:org`, an OAuth App the org has not approved, or a
      // GitHub App without "Members: read" on it). Only a public membership can still be seen.
      console.warn(`TROV_SIGNUP_ALLOW: GitHub would not show membership of ${org} to this sign-in's token (403); only public members of it can sign up`);
    }
  } catch { /* fall through to the public check */ }
  try {
    const res = await fetchImpl(`https://api.github.com/orgs/${encodeURIComponent(org)}/public_members/${encodeURIComponent(login)}`, { headers: ghHeaders(token), redirect: "manual" });
    return res.status === 204;
  } catch { return false; }
}

/**
 * May this NEW person create an account? `profile.email` is provider-verified (`completeSignIn`'s contract).
 * `githubToken` is the sign-in's own token, for a `github-org:` entry; without one no org entry matches.
 * `githubCreatedAt` is the GitHub account's `created_at` (`GET /user`); without it no GitHub-login invitation counts.
 */
export async function signupAllowed(
  p: PlatformContext, rules: SignupRules, profile: ProviderProfile,
  deps: { githubToken?: string | null; githubCreatedAt?: string | null; fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<boolean> {
  const domain = emailDomain(profile.email);
  if (domain && rules.domains.includes(domain)) return true;
  const createdAt = profile.provider === "github" ? iso(deps.githubCreatedAt) : null;
  if (await invited(p, profile, rules.inviteMaxAgeDays, (deps.now ?? Date.now)(), createdAt)) return true;
  if (profile.provider === "github" && deps.githubToken && rules.githubOrgs.length) {
    const f = deps.fetchImpl ?? fetch;
    for (const org of rules.githubOrgs) if (await githubMember(org, profile.subject, deps.githubToken, f)) return true;
  }
  return false;
}
