// The instance's first superadmins, from config (`TROV_ADMINS`; docs/architecture/auth-identity-people.md ›
// Superadmins from config): a comma-separated list of GitHub logins and/or email addresses. At each sign-in a
// person who matches is ensured a row in `platform_admins` (0042_organizations) — the same row Platform › Admins
// grants — so a fresh self-hosted instance gets its operator without any SQL.
//
// What matches is what the PROVIDER vouched for at this sign-in, never a Trov handle (anyone picks their handle at
// onboarding, so `andres` in the list would go to whoever took it first):
//   • a login matches a GitHub sign-in whose login it is (case ignored; a leading `@` is dropped);
//   • an address matches the sign-in's provider-VERIFIED email (GitHub's primary verified address, Google's
//     `email_verified` one), case ignored.
// Idempotent (INSERT OR IGNORE), audited as `platform.admin.grant` by `TROV_ADMINS` only when it added the row,
// and logged. It NEVER removes anyone: taking a name out of the list leaves the admin in place (Platform › Admins
// revokes one), and an admin revoked there while still listed is granted again at their next sign-in. Unset or
// blank: nothing is read or written. A failure is logged and the sign-in carries on.
import type { Env } from "../env";
import { type PlatformContext, batch, nowIso, stmt } from "../data/platform-sql";
import type { ProviderProfile } from "./onboard";

/** Who granted a row this way (`platform_admins.granted_by`, the audit row's actor). */
export const ENV_ADMIN_GRANTOR = "TROV_ADMINS";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EnvAdmins { logins: Set<string>; emails: Set<string> }

/** The list, or null when unset or blank. */
export function envAdmins(env: Pick<Env, "TROV_ADMINS">): EnvAdmins | null {
  const raw = (env.TROV_ADMINS ?? "").trim();
  if (!raw) return null;
  const out: EnvAdmins = { logins: new Set(), emails: new Set() };
  for (const part of raw.split(",")) {
    const e = part.trim().toLowerCase();
    if (!e) continue;
    if (EMAIL.test(e)) out.emails.add(e);
    else out.logins.add(e.replace(/^@/, ""));
  }
  return out.logins.size || out.emails.size ? out : null;
}

/** Does this sign-in match the list? */
export function matchesEnvAdmins(admins: EnvAdmins, profile: Pick<ProviderProfile, "provider" | "subject" | "email">): boolean {
  if (profile.provider === "github" && admins.logins.has(profile.subject.toLowerCase())) return true;
  return !!profile.email && admins.emails.has(profile.email.toLowerCase());
}

/**
 * After a sign-in resolved to `handle` (an existing person, or one just created by onboarding): make them a
 * superadmin if `profile` matches `TROV_ADMINS`. True when this call added the row.
 */
export async function ensureEnvAdmin(p: PlatformContext, env: Pick<Env, "TROV_ADMINS">, handle: string, profile: Pick<ProviderProfile, "provider" | "subject" | "email">): Promise<boolean> {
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
