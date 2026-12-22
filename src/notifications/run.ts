// The run assembler (canopy-email.md §4), for ONE org. Per eligible member: resolve every
// registry kind, keep the ones matching the run cadence, claim the outbox row
// FIRST (the idempotency key is the unique constraint — a conflict means this
// window already ran for them), render, drop nulls, then skip or send.
import type { NotificationKind, RunCadence, Section, Window } from "@shared/notifications";
import { type TenantContext, run, nowIso } from "../data/sql";
import { type PlatformContext, all as platformAll, first as platformFirst } from "../data/platform-sql";
import { REGISTRY } from "./registry";
import { loadOnlyWhenNeeded, loadPolicies, loadPrefs, selectKinds } from "./resolve";
import { needsMe } from "./renderers/my-work";
import { computeWindow } from "./window";
import { assembleMessage } from "./assemble";
import type { Delivery } from "./delivery";
import { MAIL_ERROR_CHARS } from "./resend";
import { loadSettings } from "./cron";

export interface DeliverOptions {
  delivery: Delivery;
  origin?: string; // absolute origin (the footer's host; the links' base when `appBase` is absent)
  appBase?: string; // `<origin>/<slug>` of the org the digest is about — what its deep links hang off
  /** The https one-click unsubscribe target for a login; defaults to the Settings deep link. */
  unsubscribeUrl?: (login: string) => Promise<string>;
  /** No absolute origin is known (a self-hosted instance's cron with no `PUBLIC_ORIGIN`, src/notifications/cron.ts):
   *  the message carries no links at all and no unsubscribe header, rather than relative ones no mail client opens. */
  noLinks?: boolean;
}

export interface RunOptions extends DeliverOptions {
  registry?: readonly NotificationKind<TenantContext>[];
}

export interface RunReport {
  window: Window;
  eligible: number;
  alreadyRan: number;
  sent: number;
  skipped: number;
  failed: number;
}

interface Recipient { github_login: string; email: string; }

async function setStatus(ctx: TenantContext, key: string, patch: { status: string; kinds?: string[]; resend_id?: string | null; error?: string | null; sent_at?: string | null }): Promise<void> {
  await run(
    ctx,
    `UPDATE notification_outbox SET status = ?, kinds = COALESCE(?, kinds), resend_id = ?, error = ?, sent_at = ?
      WHERE idempotency_key = ? AND org_id = ?`,
    patch.status,
    patch.kinds ? JSON.stringify(patch.kinds) : null,
    patch.resend_id ?? null,
    patch.error ?? null,
    patch.sent_at ?? null,
    key,
    ctx.orgId
  );
}

export interface ClaimedRow {
  key: string;
  login: string;
  email: string;
  kinds: readonly NotificationKind<TenantContext>[];
  window: Window;
  timeZone: string;
  /** The person chose "Only when something needs me" (0067): a DAILY is sent only when `needsMe` says so. The weekly,
   *  the preview and the test send always go (owner ruling Q46). */
  onlyWhenNeeded?: boolean;
}

/** Render every kind for a login/window and drop nulls. Pure read; throws on a renderer error. */
export async function renderSections(ctx: TenantContext, login: string, kinds: readonly NotificationKind<TenantContext>[], window: Window): Promise<{ sections: Section[]; rendered: string[] }> {
  const sections: Section[] = [];
  const rendered: string[] = [];
  for (const k of kinds) {
    const s = await k.render(ctx, login, window);
    if (s) {
      sections.push(s);
      rendered.push(k.id);
    }
  }
  return { sections, rendered };
}

/** Assemble the one message for a login from already-rendered sections. */
export async function buildMessage(sections: Section[], row: Pick<ClaimedRow, "login" | "window" | "timeZone">, opts: DeliverOptions) {
  const origin = opts.origin ?? "";
  if (opts.noLinks) return { unsubscribeUrl: "", ...assembleMessage({ sections, window: row.window, timeZone: row.timeZone, origin: "", login: row.login, unsubscribeUrl: "", noLinks: true }) };
  const unsubscribeUrl = opts.unsubscribeUrl ? await opts.unsubscribeUrl(row.login) : `${opts.appBase ?? origin}/#settings`;
  return { unsubscribeUrl, ...assembleMessage({ sections, window: row.window, timeZone: row.timeZone, origin, appBase: opts.appBase, login: row.login, unsubscribeUrl }) };
}

/**
 * Render the claimed kinds for one outbox row, drop nulls, then skip or send,
 * recording the outcome on the row. Shared by the run, the retry job and the
 * admin test send. `presetSections` skips rendering (the sample preview).
 */
export async function deliverRow(ctx: TenantContext, row: ClaimedRow, opts: DeliverOptions, presetSections?: Section[]): Promise<"sent" | "skipped" | "failed"> {
  let sections: Section[];
  let rendered: string[];
  try {
    // "Only when something needs me" (the daily only, Q46): no Next item and nothing notable or breaking touched
    // their work → skipped.
    if (row.onlyWhenNeeded && row.window.cadence === "daily" && !presetSections && !(await needsMe(ctx, row.login, row.window))) {
      await setStatus(ctx, row.key, { status: "skipped", kinds: [] });
      return "skipped";
    }
    if (presetSections) {
      sections = presetSections;
      rendered = row.kinds.map((k) => k.id);
    } else {
      ({ sections, rendered } = await renderSections(ctx, row.login, row.kinds, row.window));
    }
  } catch (e) {
    await setStatus(ctx, row.key, { status: "failed", error: `render: ${String((e as Error)?.message ?? e)}`.slice(0, MAIL_ERROR_CHARS) });
    return "failed";
  }

  if (sections.length === 0) {
    await setStatus(ctx, row.key, { status: "skipped", kinds: [] });
    return "skipped";
  }

  const { unsubscribeUrl, ...msg } = await buildMessage(sections, row, opts);
  try {
    const { id } = await opts.delivery.send({ idempotencyKey: row.key, userId: row.login, to: row.email, unsubscribeUrl, ...msg });
    await setStatus(ctx, row.key, { status: "sent", kinds: rendered, resend_id: id, sent_at: nowIso() });
    return "sent";
  } catch (e) {
    // The delivery has already scrubbed the provider key out of what it throws (resend.ts `resendDelivery`): the
    // cut comes second (invariant 12), as on an invitation's `mail_error`.
    await setStatus(ctx, row.key, { status: "failed", kinds: rendered, error: `send: ${String((e as Error)?.message ?? e)}`.slice(0, MAIL_ERROR_CHARS) });
    return "failed";
  }
}

/** The outbox key for one (org, person, cadence, window): the claim that makes a window run once. */
export const outboxKey = (ctx: TenantContext, login: string, cadence: string, windowId: string): string =>
  `${ctx.orgId}:${login}:${cadence}:${windowId}`;


/**
 * WHERE one org's mail for a person goes — the digest, its retry, a test send, and what Settings shows as the
 * address. A SQL expression over `persons p`, with the org bound ONCE where it stands (0093_email_provenance):
 *   · `persons.email`, when it is the person's OWN (they typed it, or a sign-in provider gave it:
 *     `email_set_by_org IS NULL`) or THIS org's admin typed it (`email_set_by_org` is this org);
 *   · otherwise — another org's admin typed it, or one of an org that is gone or unknown (`''`) — the person's
 *     newest provider-VERIFIED address (`identities.verified_email`, what the welcome mail goes to), or none.
 * So the address an org's admin typed for a member only ever receives THAT org's mail: the rule
 * `PUT …/persons/:handle` checks when the address is written ("one org's admin could redirect another org's mail")
 * is held here at every send, whatever orgs the person joined or left since (security audit 1203, AUD-T3-03).
 */
export const ORG_ADDRESS = `CASE WHEN p.email_set_by_org IS NULL OR p.email_set_by_org = ? THEN p.email
         ELSE (SELECT d.verified_email FROM identities d WHERE d.person = p.handle AND d.verified_email IS NOT NULL ORDER BY d.linked_at DESC LIMIT 1) END`;

/** `handle`'s address for THIS org's mail (`ORG_ADDRESS`) and their unsubscribe flag — null when they are not a
 *  member of the org. `email` is null when the org's mail has nowhere to go. */
export function orgAddressOf(p: PlatformContext, orgId: string, handle: string): Promise<{ handle: string; email: string | null; email_unsubscribed: number } | null> {
  return platformFirst<{ handle: string; email: string | null; email_unsubscribed: number }>(
    p,
    `SELECT p.handle, NULLIF(${ORG_ADDRESS}, '') AS email, p.email_unsubscribed
       FROM persons p JOIN memberships m ON p.handle = m.user_id AND m.org_id = ?
      WHERE p.handle = ?`,
    orgId, orgId, handle
  );
}

/** A digest's recipients — the org's MEMBERS with an address for this org's mail (`ORG_ADDRESS`) who have not
 *  unsubscribed — in handle order. */
function recipientRows(p: PlatformContext, orgId: string): Promise<Recipient[]> {
  return platformAll<Recipient>(
    p,
    `SELECT github_login, email FROM (
       SELECT p.handle AS github_login, ${ORG_ADDRESS} AS email
         FROM persons p JOIN memberships m ON p.handle = m.user_id AND m.org_id = ?
        WHERE p.email_unsubscribed = 0)
      WHERE email IS NOT NULL AND email != '' ORDER BY github_login`,
    orgId, orgId
  );
}

/** The handles this org's digest of `cadence` goes to: a recipient who (or whose org) chose something for it. With
 *  `kind`, only those whose digest carries it. What the pre-warm marks (./cron.ts `prewarmDigests`). */
export async function digestRecipients(ctx: TenantContext, p: PlatformContext, cadence: RunCadence, kind?: string): Promise<string[]> {
  const [policies, rows] = await Promise.all([loadPolicies(ctx), recipientRows(p, ctx.orgId)]);
  const out: string[] = [];
  for (const r of rows) {
    const kinds = selectKinds(REGISTRY, policies, await loadPrefs(ctx, r.github_login), cadence);
    if (kind ? kinds.some((k) => k.id === kind) : kinds.length) out.push(r.github_login);
  }
  return out;
}

/**
 * `p` reads the people:the org's MEMBERS with an address for this org's mail (`ORG_ADDRESS`) who have not
 * unsubscribed (the unsubscribe is global — one click stops every org's mail). Everything else is `ctx`'s org.
 */
export async function runDigest(ctx: TenantContext, p: PlatformContext, cadence: RunCadence, now: Date, opts: RunOptions): Promise<RunReport> {
  const registry = opts.registry ?? REGISTRY;
  const settings = await loadSettings(ctx);
  const timeZone = settings.timezone;
  const window = computeWindow(cadence, now, timeZone);
  const report: RunReport = { window, eligible: 0, alreadyRan: 0, sent: 0, skipped: 0, failed: 0 };

  const policies = await loadPolicies(ctx);
  // Eligibility is a hard gate above resolution: a member, an address for this org's mail, not unsubscribed.
  const recipients = await recipientRows(p, ctx.orgId);

  for (const who of recipients) {
    report.eligible++;
    const prefs = await loadPrefs(ctx, who.github_login);
    const selected = selectKinds(registry, policies, prefs, cadence);
    if (selected.length === 0) continue; // digests are opt-in (0099): someone who chose none leaves no row at all

    // The claim: the key is unique, so a second run of this window inserts nothing.
    const key = outboxKey(ctx, who.github_login, cadence, window.id);
    const claim = await run(
      ctx,
      `INSERT OR IGNORE INTO notification_outbox (org_id, idempotency_key, user_id, cadence, window_id, kinds, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      ctx.orgId,
      key,
      who.github_login,
      cadence,
      window.id,
      JSON.stringify(selected.map((k) => k.id)),
      nowIso()
    );
    if ((claim.meta.changes ?? 0) === 0) {
      report.alreadyRan++;
      continue;
    }

    const onlyWhenNeeded = await loadOnlyWhenNeeded(ctx, who.github_login);
    const outcome = await deliverRow(ctx, { key, login: who.github_login, email: who.email, kinds: selected, window, timeZone, onlyWhenNeeded }, opts);
    report[outcome]++;
  }
  return report;
}
