import { type PlatformContext, first, all, run, stmt, batch, nowIso } from "../data/platform-sql";
import { type TenantContext, first as tenantFirst, all as tenantAll } from "../data/sql";
import { PERSON_COLORS, type PersonColor, type PersonRow, type IdentityRow, type IdentityProvider } from "@shared/rows";
import { avatarSrc, type PersonSummary } from "@shared/people";
import { isTombstoneHandle } from "@shared/deletion-core";
import type { OrgAuditAction } from "@shared/orgs";

export const HANDLE_RE = /^[a-z][a-z0-9-]{1,23}$/;
// "jev": who a tag-suggestion run's tags are recorded as resolved by (src/tools/tag-fit.ts JEV_ACTOR) — never a person.
export const RESERVED_HANDLES: readonly string[] = ["github-webhook", "system", "admin", "canopy", "trov", "me", "jev"];
export type HandleProblem = "invalid" | "reserved" | "taken";

export class HandleTakenError extends Error {
  constructor(handle: string) { super(`handle taken: ${handle}`); }
}

export function isValidHandle(h: string): boolean {
  return HANDLE_RE.test(h);
}

/** Stable color for a migrated/derived person: FNV-1a over the seed, mod the palette. */
export function defaultColor(seed: string): PersonColor {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return PERSON_COLORS[h % PERSON_COLORS.length];
}

export function getPerson(p: PlatformContext, handle: string): Promise<PersonRow | null> {
  return first<PersonRow>(p, `SELECT * FROM persons WHERE handle = ? COLLATE NOCASE`, handle);
}

export class PersonError extends Error {
  readonly code = "bad_request" as const;
  constructor(message: string) { super(message); this.name = "PersonError"; }
}

/** `handle` as a MEMBER of the context's org, in its canonical `persons.handle` spelling — or null:
 *  an unknown handle, a RESERVED one (a system principal is not a person) and a real person who is
 *  not in this org all read the same, so a handle is never an existence oracle across orgs. */
export async function memberHandle(ctx: TenantContext, handle: string): Promise<string | null> {
  const row = await tenantFirst<{ handle: string }>(ctx,
    `SELECT p.handle FROM persons p JOIN memberships m ON m.user_id = p.handle AND m.org_id = ?
      WHERE p.handle = ? COLLATE NOCASE`, ctx.orgId, handle);
  return row && !RESERVED_HANDLES.includes(row.handle.toLowerCase()) ? row.handle : null;
}

/** Every handle taken from input that must be a person IN THE ORG goes through this (§4.3): the
 *  canonical handle, or `bad_request` "no such person" — one refusal for all three cases above. */
export async function requireMember(ctx: TenantContext, handle: string): Promise<string> {
  const member = await memberHandle(ctx, handle);
  if (!member) throw new PersonError(`no such person: ${handle}`);
  return member;
}

/** A MEMBER's person row — `getPerson` for a tenant module, with `memberHandle`'s rule: a person who is
 *  not in the context's org (or a reserved handle) reads as null, so no name crosses an org boundary. */
export async function memberPerson(ctx: TenantContext, handle: string): Promise<PersonRow | null> {
  const row = await tenantFirst<PersonRow>(ctx,
    `SELECT p.* FROM persons p JOIN memberships m ON m.user_id = p.handle AND m.org_id = ?
      WHERE p.handle = ? COLLATE NOCASE`, ctx.orgId, handle);
  return row && !RESERVED_HANDLES.includes(row.handle.toLowerCase()) ? row : null;
}

/** The GitHub logins this org attributes to a MEMBER (what My Work joins events on): their own sign-in
 *  identity, then the logins the org's attribution map (`org_login_map`, §5.3) gives them. None for a
 *  non-member. */
export async function memberGithubLogins(ctx: TenantContext, handle: string): Promise<string[]> {
  const rows = await tenantAll<{ subject: string }>(ctx,
    `SELECT i.subject, i.linked_at AS at FROM identities i JOIN memberships m ON m.user_id = i.person AND m.org_id = ?
      WHERE i.person = ? COLLATE NOCASE AND i.provider = 'github'
      UNION ALL
     SELECT l.github_login AS subject, l.mapped_at AS at FROM org_login_map l JOIN memberships m ON m.user_id = l.person AND m.org_id = ?
      WHERE l.org_id = ? AND l.person = ? COLLATE NOCASE
      ORDER BY at ASC`, ctx.orgId, handle, ctx.orgId, ctx.orgId, handle);
  const out: string[] = [];
  for (const r of rows) if (!out.some((s) => s.toLowerCase() === r.subject.toLowerCase())) out.push(r.subject);
  return out;
}

export function findIdentity(p: PlatformContext, provider: IdentityProvider, subject: string): Promise<IdentityRow | null> {
  return first<IdentityRow>(p, `SELECT * FROM identities WHERE provider = ? AND subject = ?`, provider, subject);
}

/**
 * The person THIS ORG attributes a GitHub login to (§5.3, C-1), or null. The org's own attribution map
 * (`org_login_map` — Maintenance › Identity) is read first; failing that, the global GitHub sign-in
 * identity counts ONLY when its person is a member of the org — so a member's own login attributes their
 * PRs with no manual map, and a stranger's identity never names anyone inside an org they are not in.
 * A mapped person who has since left the org reads as unmapped.
 */
export async function resolvePersonForLogin(ctx: TenantContext, login: string): Promise<PersonRow | null> {
  const mapped = await tenantFirst<PersonRow>(ctx,
    `SELECT p.* FROM org_login_map l JOIN persons p ON p.handle = l.person
       JOIN memberships m ON m.user_id = p.handle AND m.org_id = ?
      WHERE l.org_id = ? AND l.github_login = ?`, ctx.orgId, ctx.orgId, login);
  if (mapped) return mapped;
  return tenantFirst<PersonRow>(ctx,
    `SELECT p.* FROM identities i JOIN persons p ON p.handle = i.person
       JOIN memberships m ON m.user_id = p.handle AND m.org_id = ?
      WHERE i.provider = 'github' AND i.subject = ?`, ctx.orgId, login);
}

/** The person whose `persons.email` this is — the NOTIFICATION address, which the person (and, while they
 *  are in one org, its admin) can edit. It is NOT an auth matcher: sign-in links on
 *  `findPersonByVerifiedEmail` below. Ambiguous (more than one person sharing the address, e.g. via the
 *  admin-edit path bypassing the self-service guard) returns null rather than guessing — the callers
 *  (the email-guard checks) then treat the address as free. */
export async function findPersonByEmail(p: PlatformContext, email: string): Promise<PersonRow | null> {
  const rows = await all<PersonRow>(p, `SELECT * FROM persons WHERE lower(email) = lower(?) LIMIT 2`, email);
  return rows.length === 1 ? rows[0] : null;
}

/**
 * The person a PROVIDER-VERIFIED email belongs to: the one person with an identity whose
 * `verified_email` (what GitHub / Google asserted at that identity's last sign-in) is this address.
 * This — never `persons.email`, which is editable — is what the sign-in fork links a new identity on
 * (§5.1): with sign-in open to anyone, an editable address there would let whoever can write it take
 * the account over, or park an address and capture its owner's first sign-in. Ambiguous → null.
 */
export async function findPersonByVerifiedEmail(p: PlatformContext, email: string): Promise<PersonRow | null> {
  const rows = await all<PersonRow>(p,
    `SELECT pe.* FROM persons pe
      WHERE pe.handle IN (SELECT person FROM identities WHERE verified_email IS NOT NULL AND lower(verified_email) = lower(?))
      LIMIT 2`, email);
  return rows.length === 1 ? rows[0] : null;
}

/** Record the email the provider VERIFIED at this sign-in on the identity (Q1) — what an email invite is
 *  matched against, and what `findPersonByVerifiedEmail` reads. A sign-in that asserts none keeps the last one. */
export async function recordVerifiedEmail(p: PlatformContext, provider: IdentityProvider, subject: string, email: string | null): Promise<void> {
  if (!email) return;
  await run(p, `UPDATE identities SET verified_email = ? WHERE provider = ? AND subject = ?`, email.trim().toLowerCase(), provider, subject);
}


export async function handleAvailable(p: PlatformContext, handle: string): Promise<{ available: boolean; reason?: HandleProblem }> {
  if (!isValidHandle(handle)) return { available: false, reason: "invalid" };
  // `deleted-…` is a deleted account's tombstone (src/deletion/person.ts): never a new person's handle, so no
  // one can take one and inherit the work it is credited with.
  if (RESERVED_HANDLES.includes(handle) || isTombstoneHandle(handle)) return { available: false, reason: "reserved" };
  if (await getPerson(p, handle)) return { available: false, reason: "taken" };
  return { available: true };
}

/** Every sign-in: write email ONLY when the row has none (0021 rule), and the provider
 *  picture ONLY from the provider that owns it (`avatar_source`, 0036 PART B) — a NULL
 *  picture is claimed by whichever provider brings one first, the owner may refresh it,
 *  and a sign-in with the OTHER provider never touches it, so a person's picture never
 *  flips with how they signed in. The name is never written here: it is seeded at
 *  onboarding and edited in Settings (`updateProfile`), and a sign-in must not clobber
 *  it. An uploaded avatar (`avatar_sha`, 0036) is never touched and keeps outranking all
 *  of it. (SQLite evaluates every SET against the OLD row, so both CASEs see the old owner.) */
export async function recordSignIn(p: PlatformContext, handle: string, s: { provider: IdentityProvider; avatar_url: string | null; email: string | null }): Promise<void> {
  await run(p, `UPDATE persons SET
      avatar_url = CASE WHEN ? IS NOT NULL AND (avatar_source IS NULL OR avatar_source = ?) THEN ? ELSE avatar_url END,
      avatar_source = CASE WHEN ? IS NOT NULL AND avatar_source IS NULL THEN ? ELSE avatar_source END,
      email = COALESCE(email, ?)
    WHERE handle = ? COLLATE NOCASE`,
    s.avatar_url, s.provider, s.avatar_url, s.avatar_url, s.provider, s.email, handle);
}

/** `avatar_source` names the provider `avatar_url` came from (onboarding passes its own);
 *  it is stored only beside a picture, so a person with none is claimable at sign-in. */
export async function createPerson(p: PlatformContext, n: { handle: string; name: string | null; color: PersonColor; avatar_url: string | null; avatar_source?: IdentityProvider | null; email: string | null }): Promise<PersonRow> {
  const now = nowIso();
  try {
    await run(p, `INSERT INTO persons (handle, name, color, avatar_url, avatar_source, email, email_unsubscribed, created_at, onboarded_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      n.handle, n.name, n.color, n.avatar_url, n.avatar_url ? n.avatar_source ?? null : null, n.email, now, now);
  } catch (e) {
    if (/UNIQUE constraint failed/i.test(e instanceof Error ? e.message : String(e))) throw new HandleTakenError(n.handle);
    throw e;
  }
  return (await getPerson(p, n.handle))!;
}

type IdentityLink = { provider: IdentityProvider; subject: string; label: string; person: string; linkedBy: string; verifiedEmail?: string | null; providerUid?: string | null };
const linkIdentityStmt = (p: PlatformContext, i: IdentityLink) =>
  stmt(p, `INSERT INTO identities (provider, subject, label, person, linked_at, linked_by, verified_email, provider_uid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    i.provider, i.subject, i.label, i.person, nowIso(), i.linkedBy, i.verifiedEmail ? i.verifiedEmail.trim().toLowerCase() : null, i.providerUid ?? null);

/** `verifiedEmail` is the address the provider asserted as verified at this sign-in, or absent / null;
 *  `providerUid` the account's immutable id where the subject is not one (GitHub — 0042_organizations). */
export async function linkIdentity(p: PlatformContext, i: IdentityLink): Promise<void> {
  await batch(p, [linkIdentityStmt(p, i)]);
}

/** The sign-in this onboarding was sealed for is linked to a person already (a replayed onboard cookie). */
export class IdentityTakenError extends Error {
  constructor() { super("identity already linked"); }
}

/**
 * Onboarding (POST /auth/onboard): the new person AND the sign-in that names them, in ONE batch — a person row
 * with no identity (nobody could ever sign in as it) cannot be left behind by a replay racing this one. A
 * collision on either is told apart afterwards: the identity is linked already → `IdentityTakenError`; else the
 * handle was taken → `HandleTakenError`.
 */
export async function createPersonWithIdentity(p: PlatformContext, n: Parameters<typeof createPerson>[1], i: Omit<IdentityLink, "person" | "linkedBy">): Promise<void> {
  const now = nowIso();
  try {
    await batch(p, [
      stmt(p, `INSERT INTO persons (handle, name, color, avatar_url, avatar_source, email, email_unsubscribed, created_at, onboarded_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        n.handle, n.name, n.color, n.avatar_url, n.avatar_url ? n.avatar_source ?? null : null, n.email, now, now),
      linkIdentityStmt(p, { ...i, person: n.handle, linkedBy: n.handle }),
    ]);
  } catch (e) {
    if (!/UNIQUE constraint failed/i.test(e instanceof Error ? e.message : String(e))) throw e;
    if (await findIdentity(p, i.provider, i.subject)) throw new IdentityTakenError();
    throw new HandleTakenError(n.handle);
  }
}

/** Pin an identity to the provider account that just signed in with it (0042_organizations) — once: a row that already
 *  names an account keeps it, so a later holder of the same login can never re-bind it. */
export async function bindProviderUid(p: PlatformContext, provider: IdentityProvider, subject: string, uid: string | null | undefined): Promise<void> {
  if (!uid) return;
  await run(p, `UPDATE identities SET provider_uid = ? WHERE provider = ? AND subject = ? AND provider_uid IS NULL`, uid, provider, subject);
}

export async function unlinkIdentity(p: PlatformContext, person: string, provider: IdentityProvider): Promise<"ok" | "last_identity" | "not_found"> {
  const mine = await listIdentities(p, person);
  const target = mine.find((i) => i.provider === provider);
  if (!target) return "not_found";
  if (mine.length <= 1) return "last_identity";
  // Unlinking the provider that owns the picture releases it (0036 PART B): the picture
  // stays, and the remaining provider claims — and from then on refreshes — it at its next
  // sign-in, rather than the picture freezing with no owner left to refresh it.
  await batch(p, [
    stmt(p, `DELETE FROM identities WHERE provider = ? AND subject = ?`, target.provider, target.subject),
    stmt(p, `UPDATE persons SET avatar_source = NULL WHERE handle = ? COLLATE NOCASE AND avatar_source = ?`, person, target.provider),
  ]);
  return "ok";
}

export function listIdentities(p: PlatformContext, person: string): Promise<IdentityRow[]> {
  return all<IdentityRow>(p, `SELECT * FROM identities WHERE person = ? COLLATE NOCASE ORDER BY linked_at ASC`, person);
}

export async function updateProfile(p: PlatformContext, handle: string, patch: { name?: string | null; color?: PersonColor }): Promise<PersonRow | null> {
  const row = await getPerson(p, handle);
  if (!row) return null;
  await run(p, `UPDATE persons SET name = ?, color = ? WHERE handle = ? COLLATE NOCASE`,
    patch.name === undefined ? row.name : patch.name, patch.color ?? row.color, handle);
  return getPerson(p, handle);
}

/** The org's people directory (pickers, avatars): its MEMBERS, with the title each holds in it
 *  (`memberships.title`, Q9 — it travels as `role`). A RESERVED handle is a system principal,
 *  not a person — `github-webhook` has a row only because the GitHub mirror files
 *  tickets as it (0032) — so it is never listed and never offered as an assignee. */
export async function listPersons(ctx: TenantContext): Promise<PersonSummary[]> {
  const rows = await tenantAll<Pick<PersonRow, "handle" | "name" | "color" | "avatar_url" | "avatar_sha" | "role">>(ctx,
    `SELECT p.handle, p.name, p.color, p.avatar_url, p.avatar_sha, m.title AS role FROM persons p
       JOIN memberships m ON m.user_id = p.handle AND m.org_id = ?
      WHERE p.handle NOT IN (${RESERVED_HANDLES.map(() => "?").join(", ")})
      ORDER BY p.handle COLLATE NOCASE ASC`, ctx.orgId, ...RESERVED_HANDLES);
  // `avatar_url` goes out RESOLVED: an uploaded avatar (0036) outranks the provider's.
  return rows.map((r) => ({ handle: r.handle, name: r.name, color: r.color, avatar_url: avatarSrc(r), role: r.role }));
}

/** Every (table, column) that stores a person handle. A rename rewrites all of them. */
export const HANDLE_COLUMNS: ReadonlyArray<readonly [table: string, column: string]> = [
  ["identities", "person"], ["identities", "linked_by"],
  ["sessions", "person"], ["mcp_tokens", "person"],
  ["feed", "author"],
  ["docs", "updated_by"], ["docs", "owner"], ["docs", "archived_by"], ["doc_versions", "created_by"],
  ["adrs", "created_by"],
  // Sprints (0025 renamed the table in place; `lead` is new there).
  ["sprints", "created_by"], ["sprints", "lead"],
  ["needs_triage", "source_author"], ["needs_triage", "resolved_by"], ["identity_tasks", "resolved_by"],
  ["events", "recorded_by"],
  // Tickets (0024). `ticket_assignees.login` keeps the brief's column name but
  // stores a person HANDLE, like every other column in this block.
  ["tickets", "requester"], ["ticket_assignees", "login"], ["ticket_links", "created_by"],
  ["ticket_comments", "author"], ["ticket_events", "actor"],
  ["plan", "updated_by"], ["plan_versions", "created_by"],
  ["notification_policy", "updated_by"], ["notification_prefs", "user_id"], ["notification_outbox", "user_id"],
  // Artifacts (0030): plain TEXT handles, no FK.
  ["artifact_pages", "author_id"], ["artifact_pages", "ratified_by"], ["artifact_pages", "deleted_by"], ["artifact_versions", "created_by"],
  ["artifact_links", "created_by"], ["artifact_upload_tokens", "principal"],
  // Doc images (0031_doc_images): who uploaded an image, and who minted an upload URL for one.
  ["doc_images", "uploaded_by"], ["doc_image_upload_tokens", "principal"],
  // Handoffs + Prompt Library (0028). `handoffs.recipient` may hold the literal
  // 'anyone'; the rename's WHERE only ever matches a real handle.
  ["handoffs", "sender"], ["handoffs", "recipient"], ["handoffs", "claimed_by"],
  // A handoff whose prompt is being uploaded (0080_handoff_upload_tokens): its sender, and its recipient
  // (a handle or 'anyone', like handoffs.recipient).
  ["handoff_upload_tokens", "principal"], ["handoff_upload_tokens", "recipient"],
  ["prompts", "author"], ["prompts", "deleted_by"], ["prompt_versions", "author"],
  // MCP OAuth (0029): a rename carries a person's connections and in-flight codes.
  ["oauth_grants", "person"], ["oauth_codes", "person"], ["oauth_grant_orgs", "person"],
  // Multitenancy (0042_organizations): a handle is ONE person across every org, so a rename spans them all.
  ["memberships", "user_id"], ["memberships", "created_by"], ["orgs", "created_by"],
  ["org_invites", "invited_by"], ["org_invites", "responded_by"],
  ["org_login_map", "person"], ["org_login_map", "mapped_by"],
  ["org_repos", "created_by"], ["org_environments", "updated_by"],
  ["org_secrets", "created_by"], ["org_integration_config", "updated_by"], ["org_audit", "actor"],
  ["platform_admins", "person"], ["platform_admins", "granted_by"],
  // The org + platform backend (0042_organizations).
  ["orgs", "suspended_by"], ["org_usage_daily", "actor"], ["org_admin_audit", "actor"],
  // A self-hosted instance's keys saved in Platform › Instance (0096_instance_keys): who saved each last.
  ["instance_keys", "updated_by"],
  // Platform › Email (0099_digests_opt_in): who last moved the digests switch.
  ["platform_settings", "updated_by"],
  // The org's image (0042_organizations): who uploaded it.
  ["orgs", "logo_by"],
  // Sandboxes (0089_sandboxes): who created and who deleted each.
  ["org_sandboxes", "created_by"], ["org_sandboxes", "deleted_by"],
  // 0090_sandbox_monitor: who did what in a sandbox, and who made, changed and removed each profile.
  ["sandbox_events", "actor"],
  ["sandbox_profiles", "created_by"], ["sandbox_profiles", "updated_by"], ["sandbox_profiles", "deleted_by"],
  // Plans and grants (0044_plans): who changed an org's plan; a grant's person, granter, user and revoker.
  ["orgs", "plan_changed_by"],
  ["org_grants", "person"], ["org_grants", "granted_by"], ["org_grants", "used_by"], ["org_grants", "revoked_by"],
  // Billing (0045_billing): who started a checkout, and who a subscription was bought by — a payment
  // made under the old handle still grants the renamed person.
  ["billing_checkouts", "person"], ["billing_subscriptions", "person"],
  // The GitHub App (0043_github_app): who connected the org's installation.
  ["org_github_installations", "connected_by"],
  // Hosting (0057_hosting_providers). `revoked_by` is a handle, or the reserved `system` when the provider's side
  // ended the connection (an uninstall notice, a 401 at Test connection) — never a provider id.
  ["org_environment_parts", "updated_by"], ["org_hosting_connections", "connected_by"], ["org_hosting_connections", "revoked_by"],
  // Sync GitHub runs (0046_sync_runs): who started one.
  ["sync_runs", "started_by"],
  // Support reports (0049_support_reports): who sent one, and the superadmin who resolved it.
  ["support_reports", "reporter"], ["support_reports", "resolved_by"],
  // AI (0055_ai): who accepted or dismissed a suggestion, and who pressed "Wrong?".
  ["ai_suggestions", "decided_by"], ["ai_feedback", "handle"],
  // Session digests (0061_ai_digests): the member a digest Trov wrote is FOR (its author is the reserved `trov`).
  ["feed", "subject"],
  // My Work's brief (0063_person_brief): who it was written for.
  ["person_brief", "handle"],
  // The person's own e-mail options (0067_digest_email).
  ["notification_person_prefs", "user_id"],
  // The org's tag list (0056_org_tags): who added, changed and retired a tag; who sent and settled a suggestion.
  ["org_tags", "created_by"], ["org_tags", "updated_by"], ["org_tags", "retired_by"],
  ["org_tag_suggestions", "suggested_by"], ["org_tag_suggestions", "resolved_by"],
  // Jev tagging: who turned the org's switch on or off, and who started a run.
  ["org_ai_settings", "updated_by"], ["org_tag_runs", "started_by"], ["org_tag_runs", "undone_by"],
  // Ask Trov (0066_ask): a thread's owner, and a person's Ask settings.
  ["chat_threads", "handle"], ["person_ask_settings", "handle"],
  // Sharing by name (0077_ask_people_sharing): who a thread is shared with, and who asked each turn and its cards.
  ["chat_thread_people", "handle"], ["chat_messages", "asked_by"], ["chat_actions", "asked_by"],
  // Repo themes (0064_repo_themes): who proposed (`trov`) and who decided a theme; who set a PR's theme by hand.
  ["repo_themes", "created_by"], ["repo_themes", "decided_by"], ["pr_themes", "set_by"],
  // Apps (0070_repo_apps): who created an app and who last changed it.
  ["repo_apps", "created_by"], ["repo_apps", "updated_by"],
  // The repo scan (0072_repo_scans): who accepted or ignored a suggestion.
  ["repo_app_suggestions", "decided_by"],
  // The Repo screen's per-repository defaults (0071_repo_settings): who set one.
  ["repo_settings", "updated_by"],
  // The Docs Library (0081_docs_library): who created and archived a space, a space's owners and who added them,
  // who started an import.
  ["doc_spaces", "created_by"], ["doc_spaces", "archived_by"], ["doc_space_owners", "handle"], ["doc_space_owners", "added_by"],
  ["library_prefs", "handle"],
  ["doc_imports", "started_by"],
  // Agent links (0078_agent_links): a link's two sides and who closed it; who wrote a note.
  ["agent_links", "requester"], ["agent_links", "recipient"], ["agent_links", "closed_by"],
  ["agent_link_notes", "author"],
  // Resource holds (0095_resource_holds): who holds or waits and who released it; whose a personal capacity is and who set it.
  ["resource_holds", "holder"], ["resource_holds", "ended_by"], ["resource_capacities", "owner"], ["resource_capacities", "set_by"],
  // Projects (0086_projects): a project's owner and who archived it; its members and who added them; who pinned what.
  ["projects", "owner"], ["projects", "archived_by"], ["project_members", "handle"], ["project_members", "added_by"],
  ["project_pins", "added_by"],
];

/** The `org_admin_audit` actions whose `target` is a person's handle (shared/orgs.ts `ORG_AUDIT_ACTIONS`). */
const PERSON_TARGET_ACTIONS: readonly OrgAuditAction[] = [
  "member.add", "member.update", "member.remove", "member.leave",
  "platform.org_limit", "platform.admin.grant", "platform.admin.revoke",
];

export type RenameResult = { ok: true } | { ok: false; reason: HandleProblem | "same" | "not_found" };

/**
 * Rename `from` → `to` everywhere, in ONE D1 batch (atomic). FK checks are deferred for the
 * batch because identities/sessions/mcp_tokens reference persons(handle) with no ON UPDATE CASCADE.
 * Validation: unknown `from` → "not_found"; `to` equal to `from` (case-insensitively) → "same";
 * otherwise `to` must pass handleAvailable (regex, reserved, case-insensitive uniqueness).
 */
export async function renamePerson(p: PlatformContext, from: string, to: string): Promise<RenameResult> {
  if (!(await getPerson(p, from))) return { ok: false, reason: "not_found" };
  if (from.toLowerCase() === to.toLowerCase()) return { ok: false, reason: "same" };
  const avail = await handleAvailable(p, to);
  if (!avail.available) return { ok: false, reason: avail.reason! };
  await batch(p, [
    stmt(p, "PRAGMA defer_foreign_keys = true"),
    stmt(p, "UPDATE persons SET handle = ? WHERE handle = ? COLLATE NOCASE", to, from),
    ...HANDLE_COLUMNS.map(([t, c]) => stmt(p, `UPDATE ${t} SET ${c} = ? WHERE ${c} = ? COLLATE NOCASE`, to, from)),
    // The abuse counters (0042_organizations) follow the person, so a rename does not hand out a fresh allowance. Not
    // in HANDLE_COLUMNS: `subject` is a primary-key column, so a counter a previous holder of `to` left
    // behind is cleared first.
    stmt(p, `DELETE FROM abuse_counters WHERE subject = ? COLLATE NOCASE`, to),
    stmt(p, `UPDATE abuse_counters SET subject = ? WHERE subject = ? COLLATE NOCASE`, to, from),
    // The admin trail's TARGET (`org_admin_audit`, 0042_organizations) is a handle only in the entries ABOUT a person
    // (a member added, changed, removed or gone; a superadmin grant) — elsewhere it is an org slug, a repository, an
    // environment key, and a handle may spell the same. So it is not in HANDLE_COLUMNS: the rename rewrites it for
    // those actions alone. `neverJoined` (src/orgs/repo.ts) reads `member.add` by it.
    stmt(p, `UPDATE org_admin_audit SET target = ? WHERE target = ? COLLATE NOCASE AND action IN (${PERSON_TARGET_ACTIONS.map(() => "?").join(", ")})`,
      to, from, ...PERSON_TARGET_ACTIONS),
  ]);
  return { ok: true };
}
