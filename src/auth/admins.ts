// The instance's first superadmins, from config (`TROV_ADMINS`; docs/architecture/auth-identity-people.md ›
// Superadmins from config): a comma-separated list of STABLE identities. At each sign-in a person who matches is
// ensured a row in `platform_admins` (0042_organizations), the same row Platform › Admins grants, so a fresh
// self-hosted instance gets its operator without any SQL.
//
// An entry names what the PROVIDER vouches for and cannot change hands:
//   • `github:<numeric id>` : the GitHub account with that immutable id (`GET /user` `id`, our `profile.uid`);
//   • `google:<sub>`        : the Google account with that `sub` (our identity subject for Google);
//   • `name@example.com`    : the sign-in's provider-VERIFIED email (GitHub's primary verified address, Google's
//                             `email_verified` one; `completeSignIn`'s contract), ASCII case ignored (./ascii.ts: an
//                             entry with any non-ASCII character is refused and logged, and a profile address with
//                             one never matches, so no Unicode case folding can make two addresses equal).
// A bare GitHub LOGIN is refused and ignored (logged): a login can be renamed away and re-registered, and one that
// nobody holds yet can be registered by anyone, who would then sign in as the instance's admin. `pnpm run setup`
// turns a login it is given into `github:<id>` by asking GitHub's public API at setup time (scripts/setup/core.mjs
// `resolveAdmins`). Never a Trov handle either: anyone picks their handle at onboarding.
//
// Idempotent (INSERT OR IGNORE), audited as `platform.admin.grant` by `TROV_ADMINS` only when it added the row,
// and logged. It NEVER removes anyone: taking an entry out of the list leaves the admin in place (Platform › Admins
// revokes one), and an admin revoked there while still listed is granted again at their next sign-in. Unset or
// blank: nothing is read or written. A failure is logged and the sign-in carries on.
import type { Env } from "../env";
import { type PlatformContext, all, batch, nowIso, stmt } from "../data/platform-sql";
import type { ProviderProfile } from "./onboard";
import { asciiKey, isAscii } from "./ascii";

/** Who granted a row this way (`platform_admins.granted_by`, the audit row's actor). */
export const ENV_ADMIN_GRANTOR = "TROV_ADMINS";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GITHUB_ID = /^github:([1-9][0-9]{0,19})$/i;
// Google's `sub` is an ASCII string of at most 255 characters (in practice digits); kept exactly as written.
const GOOGLE_SUB = /^google:([A-Za-z0-9_-]{1,255})$/i;

export interface EnvAdmins {
  /** GitHub numeric account ids, as strings. */
  githubIds: Set<string>;
  /** Google `sub` values, exactly as listed. */
  googleSubs: Set<string>;
  /** Lowercased addresses. */
  emails: Set<string>;
  /** Entries that were refused (a bare login, or neither form), as written, for the log. */
  ignored: string[];
}

// Each refused entry is logged once per isolate, not at every sign-in.
const warned = new Set<string>();
function warnIgnored(entry: string): void {
  if (warned.has(entry)) return;
  warned.add(entry);
  const shown = JSON.stringify(entry.slice(0, 80));
  if (!isAscii(entry)) {
    console.error(`TROV_ADMINS: ignored ${shown}: it contains a character outside ASCII. Write the address in plain ASCII.`);
  } else if (/^@?[a-z0-9](?:[a-z0-9-]{0,38})$/i.test(entry)) {
    console.error(`TROV_ADMINS: ignored ${shown}: a GitHub login can change hands, so it never grants admin. Use github:<numeric id> (GET https://api.github.com/users/<login> gives "id"), or a verified email address; pnpm run setup converts a login for you.`);
  } else {
    console.error(`TROV_ADMINS: ignored ${shown}: use github:<numeric id>, google:<sub> or a verified email address.`);
  }
}

/** The list, or null when unset, blank, or with no usable entry (refused entries are logged). */
export function envAdmins(env: Pick<Env, "TROV_ADMINS">): EnvAdmins | null {
  const raw = (env.TROV_ADMINS ?? "").trim();
  if (!raw) return null;
  const out: EnvAdmins = { githubIds: new Set(), googleSubs: new Set(), emails: new Set(), ignored: [] };
  for (const part of raw.split(",")) {
    const e = part.trim();
    if (!e) continue;
    const gh = GITHUB_ID.exec(e);
    const g = gh ? null : GOOGLE_SUB.exec(e);
    if (gh) out.githubIds.add(gh[1]);
    else if (g) out.googleSubs.add(g[1]);
    else if (EMAIL.test(e) && isAscii(e)) out.emails.add(asciiKey(e)!);
    else { out.ignored.push(e); warnIgnored(e); }
  }
  return out.githubIds.size || out.googleSubs.size || out.emails.size ? out : null;
}

/** Does this sign-in match the list? `profile.email` is provider-verified or null (`completeSignIn`'s contract). */
export function matchesEnvAdmins(admins: EnvAdmins, profile: Pick<ProviderProfile, "provider" | "subject" | "email" | "uid">): boolean {
  if (profile.provider === "github" && profile.uid && admins.githubIds.has(String(profile.uid))) return true;
  if (profile.provider === "google" && admins.googleSubs.has(profile.subject)) return true;
  const email = asciiKey(profile.email);
  return !!email && admins.emails.has(email);
}

/**
 * After a sign-in resolved to `handle` (an existing person, or one just created by onboarding): make them a
 * superadmin if `profile` matches `TROV_ADMINS`. True when this call added the row.
 */
export async function ensureEnvAdmin(p: PlatformContext, env: Pick<Env, "TROV_ADMINS">, handle: string, profile: Pick<ProviderProfile, "provider" | "subject" | "email" | "uid">): Promise<boolean> {
  const admins = envAdmins(env);
  if (!admins || !matchesEnvAdmins(admins, profile)) return false;
  try {
    const at = nowIso();
    const [res] = await batch(p, [
      stmt(p, `INSERT OR IGNORE INTO platform_admins (person, granted_at, granted_by) VALUES (?, ?, ?)`, handle, at, ENV_ADMIN_GRANTOR),
      stmt(p, `INSERT INTO org_admin_audit (org_id, actor, action, target, detail, at) SELECT NULL, ?, 'platform.admin.grant', ?, '{"via":"TROV_ADMINS"}', ? WHERE changes() > 0`,
        ENV_ADMIN_GRANTOR, handle, at),
    ]);
    const added = (res.meta?.changes ?? 0) > 0;
    if (added) console.log(`TROV_ADMINS: ${handle} is now a superadmin (signed in with ${profile.provider})`);
    return added;
  } catch (e) {
    console.error("TROV_ADMINS: could not grant superadmin", handle, e instanceof Error ? e.message : String(e));
    return false;
  }
}

/**
 * Is the person `handle` one of the instance's OPERATORS: matched by `TROV_ADMINS` through an identity linked to them
 * (a GitHub identity's bound account id, a Google identity's `sub`, or a provider-verified email one of them carries)?
 * The same rule as at sign-in (`matchesEnvAdmins`), read from what `identities` holds. Unset or blank: nobody is.
 * What Platform › Instance › Keys asks before a superadmin may change a key: a key can route the instance's mail or its
 * GitHub App through an account its holder controls, so only those the Worker's own config names may (organizations.md
 * › 7). A superadmin granted in Platform › Admins alone is not an operator.
 */
export async function isEnvAdminPerson(p: PlatformContext, env: Pick<Env, "TROV_ADMINS">, handle: string): Promise<boolean> {
  const admins = envAdmins(env);
  if (!admins) return false;
  const ids = await all<{ provider: "github" | "google"; subject: string; provider_uid: string | null; verified_email: string | null }>(p,
    `SELECT provider, subject, provider_uid, verified_email FROM identities WHERE person = ? COLLATE NOCASE`, handle);
  return ids.some((i) => matchesEnvAdmins(admins, { provider: i.provider, subject: i.subject, uid: i.provider_uid, email: i.verified_email }));
}
