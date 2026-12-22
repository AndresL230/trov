// What a SELF-HOSTED instance sends trov.dev, each only when its operator turned it on (src/instance.ts
// `sharesInstance` / `sharesReports`; docs/architecture/self-host-sharing.md). The two bodies are the whole of it
// (shared/instance-sharing-core.ts): never the reporter, an organization, a screen, a browser or this instance's address.
//
// Neither function throws, waits longer than TIMEOUT_MS on trov.dev or logs what it sent. On the hosted service, and on
// an instance that opted into nothing, both return before touching D1 or the network, so no instance id is ever made.
import type { Env } from "../env";
import { type PlatformContext, nowIso } from "../data/platform-sql";
import { contactAddress, sharesInstance, sharesReports } from "../instance";
import { recordReportForward } from "../platform/support";
import { instanceIdentity, recordPingSent } from "./store";
import { SITE_ORIGIN } from "@shared/site-pages";
import { LATEST_VERSION } from "@shared/version-core";
import { isSupportEmail, type SupportKind } from "@shared/support-core";
import {
  INSTANCE_PING_PATH, INSTANCE_REPORT_PATH, isSharedReportKind,
  type ForwardStatus, type InstancePingBody, type InstanceReportBody,
} from "@shared/instance-sharing-core";

const TIMEOUT_MS = 5000;
/** Once a day off an HOURLY cron: half an hour short of a day, so a tick that comes a little early still counts. */
export const PING_EVERY_MS = 23.5 * 3_600_000;

/** POST one body to trov.dev. True only for a 2xx: a redirect is not followed (the body goes to trov.dev or nowhere). */
async function post(path: string, body: InstancePingBody | InstanceReportBody, fetchImpl: typeof fetch): Promise<boolean> {
  const res = await fetchImpl(`${SITE_ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await res.body?.cancel().catch(() => undefined);
  if (!res.ok) console.error("trov.dev refused", path, res.status);
  return res.ok;
}

/** The hourly cron: "this copy exists, and runs this version", at most once a day. A ping that failed is tried again on
 *  the next tick; only an accepted one starts the day. */
export async function sendInstancePing(env: Env, p: PlatformContext, now: number = Date.now(), fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!sharesInstance(env)) return;
  try {
    const me = await instanceIdentity(p);
    if (me.last_ping_at && now - Date.parse(me.last_ping_at) < PING_EVERY_MS) return;
    if (await post(INSTANCE_PING_PATH, { instance_id: me.instance_id, version: LATEST_VERSION }, fetchImpl)) await recordPingSent(p, new Date(now).toISOString());
  } catch (e) {
    console.error("instance ping", e instanceof Error ? e.name : "error");
  }
}

/** What `forwardReport` is given of a stored report: nothing about who sent it, so it cannot send that. */
export interface ForwardableReport { id: number; kind: SupportKind; subject: string; message: string }

/** Copy one stored bug or feature report to trov.dev and record what became of it. Tried once: a failed copy stays
 *  `failed` on the row, and the report itself is on this instance either way. */
export async function forwardReport(env: Env, p: PlatformContext, r: ForwardableReport, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!sharesReports(env) || !isSharedReportKind(r.kind)) return;
  let status: ForwardStatus = "failed";
  try {
    const { instance_id } = await instanceIdentity(p);
    const contact = contactAddress(env);
    const body: InstanceReportBody = {
      instance_id, version: LATEST_VERSION, kind: r.kind, subject: r.subject, message: r.message,
      contact: isSupportEmail(contact) ? contact : null, // one trov.dev would refuse must not cost the report
    };
    if (await post(INSTANCE_REPORT_PATH, body, fetchImpl)) status = "sent";
  } catch (e) {
    console.error("report forward", e instanceof Error ? e.name : "error");
  }
  await recordReportForward(p, r.id, { status, at: nowIso() }).catch(() => undefined);
}
