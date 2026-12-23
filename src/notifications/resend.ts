// Resend delivery (canopy-email.md §7) behind the env gate. NOTIFICATIONS_MODE
// absent or "local" → localDelivery (nothing ever reaches Resend); "resend"
// requires RESEND_API_KEY and is a configuration error without it — never a
// silent fallback in production.
import type { Env } from "../env";
import type { TenantContext } from "../data/sql";
import { type PlatformContext, run as platformRun, nowIso } from "../data/platform-sql";
import { type Delivery, localDelivery } from "./delivery";
import { scrubbedMessage } from "../repo/gh-http";

const RESEND_URL = "https://api.resend.com/emails";

/** What a stored mail failure is cut to (`notification_outbox.error`, `org_invites.mail_error`,
 *  `org_grants.mail_error`, `support_reports.mail_error`) — always AFTER the scrub in `resendDelivery`. */
export const MAIL_ERROR_CHARS = 500;

/** Bare address out of `Name <addr>` or `addr`. */
export function bareAddress(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim();
}

// ── the From header ──────────────────────────────────────────────────────────
// The sending domain is the PLATFORM's (one Resend account, one verified domain), and any org's admin
// can edit `notification_settings.from_address` — so an org contributes a display NAME and nothing else.
// `deliveryFor` applies this to EVERY message (digest, test send, invite, welcome): no caller can pass
// an address of its own. The name's rule is ONE definition, shared with the SPA: shared/sender.ts.
import { PLATFORM_SENDER_NAME, PLATFORM_FROM_ADDRESS, senderNamePart, senderNameProblem } from "@shared/sender";
import { mailFromAddress, platformFromHeader, selfHosted } from "../instance";
export {
  PLATFORM_SENDER_NAME, PLATFORM_FROM_ADDRESS, PLATFORM_FROM, SENDER_NAME_MAX, senderNamePart, senderNameProblem, type SenderNameProblem,
} from "@shared/sender";

/**
 * The From header for an org's mail: its display name, the platform's address (`address`: `MAIL_FROM`,
 * src/instance.ts `mailFromAddress`; hello@trov.dev by default). Whatever address the stored value carries is
 * dropped, and a name that fails `senderNameProblem` (a row written before the settings route checked it) falls
 * back to the platform's, so the header is always one of a fixed shape: `<safe name> <platform address>`.
 */
export function platformFrom(orgFrom: string, address: string = PLATFORM_FROM_ADDRESS): string {
  const name = senderNamePart(orgFrom).replace(/\s+/g, " ");
  return `${senderNameProblem(name) === null ? name : PLATFORM_SENDER_NAME} <${address}>`;
}

/** A header value on one line: control characters (CR / LF included) become spaces. */
export const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();

/**
 * The unsubscribe headers of a NOTIFICATION mail (one with an `unsubscribeUrl`; transactional mail has
 * none): RFC 8058 one-click — the https link alone, which a mail client POSTs to and which works with no
 * sign-in (src/notifications/unsubscribe.ts). There is no `mailto:` alternative on purpose: nothing reads
 * the sending mailbox for unsubscribe requests, and an advertised way out must work by itself.
 */
export function unsubscribeHeaders(unsubscribeUrl: string): Record<string, string> {
  return { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

/**
 * THE one place a failed send's text is built — and so the one place it is scrubbed. The key is the PLATFORM's
 * (one Resend account for every org) and what this throws is stored and shown to an org's admin (the outbox, the
 * invite row, a test send's answer), so every message leaves here with the key replaced by `[redacted]`: a
 * provider's refusal, or a thrown `fetch`, may quote the request (and so the `authorization` header) back. A
 * caller CUTS what it stores (`MAIL_ERROR_CHARS`) — after this, never before (invariant 12: scrub before any cut).
 */
export function resendDelivery(opts: { apiKey: string; from: string; fetchImpl?: typeof fetch }): Delivery {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const failure = (e: unknown, name?: string): Error => {
    const err = new Error(scrubbedMessage(e, opts.apiKey));
    if (name) err.name = name; // `TimeoutError` and the like stay tellable; the thrown object itself is never kept
    return err;
  };
  return {
    mode: "resend",
    async send(msg) {
      const headers = msg.unsubscribeUrl ? unsubscribeHeaders(msg.unsubscribeUrl) : undefined;
      // The caller's idempotency key (a digest's outbox key) rides as Resend's `Idempotency-Key`: a retry of a row whose
      // first send DID reach Resend (the Worker died before it recorded `sent`) is answered from that first send, never
      // delivered twice. Resend keeps a key for 24 hours and allows 256 characters.
      let res: Response;
      try {
        res = await fetchImpl(RESEND_URL, {
          method: "POST",
          headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json", "idempotency-key": msg.idempotencyKey.slice(0, 256) },
          body: JSON.stringify({
            from: opts.from,
            to: [msg.to],
            subject: msg.subject,
            html: msg.html,
            text: msg.text,
            ...(msg.replyTo ? { reply_to: oneLine(msg.replyTo) } : {}),
            ...(headers ? { headers } : {}),
          }),
        });
      } catch (e) {
        throw failure(e, e instanceof Error ? e.name : undefined);
      }
      if (!res.ok) {
        let detail = "";
        let name = "";
        try {
          const j = (await res.json()) as { message?: string; name?: string };
          detail = j.message ?? "";
          name = j.name ?? "";
        } catch {
          /* non-JSON error body */
        }
        // 409 `invalid_idempotent_request`: this key was already accepted with a different body — the retry re-rendered a
        // message Resend already has from the first attempt. That first send is the delivery; don't send it again.
        if (res.status === 409 && name === "invalid_idempotent_request") return { id: null };
        throw failure(`resend ${res.status}${detail ? `: ${detail}` : ""}`);
      }
      const data = (await res.json()) as { id?: string };
      return { id: data.id ?? null };
    },
  };
}

/** Why a self-hosted instance's mail did not go, in the words an admin reads. Local mode is its default (SELF_HOSTING.md ›
 *  Email): the body is kept and nothing leaves, so recording "sent" would tell the admin a person was mailed. */
export const MAIL_OFF = "email is not set up on this instance, so tell them its address yourself";
export const mailIsOff = (env: Env, delivery: { mode: "local" | "resend" }): boolean => delivery.mode === "local" && selfHosted(env);

/**
 * The ONE way mail leaves the Worker. `ctx` is the org the mail is sent for: local mode writes its
 * bodies to that org's dev table. `opts.from` is the org's `from_address` SETTING — only its display
 * name survives (`platformFrom`) — and every subject is flattened to one line.
 */
export function deliveryFor(ctx: TenantContext, env: Env, opts: { from: string; fetchImpl?: typeof fetch }): Delivery & { mode: "local" | "resend" } {
  const mode = env.NOTIFICATIONS_MODE ?? "local";
  const safe = (inner: Delivery): Delivery => ({ ...inner, send: (msg) => inner.send({ ...msg, subject: oneLine(msg.subject) }) });
  if (mode !== "resend") return { ...safe(localDelivery(ctx)), mode: "local" };
  if (!env.RESEND_API_KEY) throw new Error("NOTIFICATIONS_MODE=resend requires the RESEND_API_KEY secret");
  return { ...safe(resendDelivery({ apiKey: env.RESEND_API_KEY, from: platformFrom(opts.from, mailFromAddress(env)), fetchImpl: opts.fetchImpl })), mode: "resend" };
}

/**
 * The same gate for mail that belongs to NO org — the platform's own (0044_plans: the notice that a
 * person was granted an organization, sent before any org exists). The From header is the platform's,
 * whole; local mode writes the body to the global `platform_outbox_bodies`, and never touches Resend.
 */
export function platformDeliveryFor(p: PlatformContext, env: Env, opts: { fetchImpl?: typeof fetch } = {}): Delivery & { mode: "local" | "resend" } {
  const mode = env.NOTIFICATIONS_MODE ?? "local";
  if (mode !== "resend") {
    return {
      mode: "local",
      async send(msg) {
        await platformRun(p, `INSERT INTO platform_outbox_bodies (idempotency_key, to_address, subject, html, text, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
          msg.idempotencyKey, msg.to, oneLine(msg.subject), msg.html, msg.text, nowIso());
        return { id: null };
      },
    };
  }
  if (!env.RESEND_API_KEY) throw new Error("NOTIFICATIONS_MODE=resend requires the RESEND_API_KEY secret");
  const inner = resendDelivery({ apiKey: env.RESEND_API_KEY, from: platformFromHeader(env), fetchImpl: opts.fetchImpl });
  return { ...inner, send: (msg) => inner.send({ ...msg, subject: oneLine(msg.subject) }), mode: "resend" };
}
