// What a SELF-HOSTED instance may tell trov.dev, and only if its operator turned it on
// (docs/architecture/self-host-sharing.md). Two separate choices, both OFF unless the var is exactly "true":
//
//   TROV_SHARE_INSTANCE  once a day: "this copy exists, and runs this version". Nothing else.
//   TROV_SHARE_REPORTS   a bug report or a feature request sent in the app also goes to trov.dev's Platform › Support.
//
// The two bodies below are EVERYTHING that is sent. Adding a field means changing this file, the setup's question,
// SELF_HOSTING.md, the Privacy Policy and the doc above. Never sent: the instance's address, an organization, a
// person's name, handle or email, a screen, a browser, a count of anything.
//
// Zod-free and pure: the SPA, the Worker and the tests import it as values (`shared/instance-sharing.ts` is the zod side).
import type { SupportKind } from "./support-core";

/** Where a self-hosted instance sends (on `SITE_ORIGIN`). Served by trov.dev only: a self-hosted copy answers 404. */
export const INSTANCE_PING_PATH = "/api/instances/ping";
export const INSTANCE_REPORT_PATH = "/api/instances/report";

/** `POST /api/instances/ping`. `instance_id` is a random UUID made on the instance: it names no one and nothing. */
export interface InstancePingBody { instance_id: string; version: string }

/** `POST /api/instances/report`. `contact` is the address the INSTANCE's operator configured
 *  (`SUPPORT_NOTIFY_EMAIL`, else `MAIL_FROM`), never the reporter's; null when there is none. */
export interface InstanceReportBody {
  instance_id: string;
  version: string;
  kind: SharedReportKind;
  subject: string;
  message: string;
  contact: string | null;
}

/** The kinds that go to Trov. A `question` is for whoever runs the instance, and never leaves it. */
export const SHARED_REPORT_KINDS = ["bug", "feedback"] as const satisfies readonly SupportKind[];
export type SharedReportKind = (typeof SHARED_REPORT_KINDS)[number];
export const isSharedReportKind = (k: SupportKind): k is SharedReportKind => (SHARED_REPORT_KINDS as readonly string[]).includes(k);

export const INSTANCE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** `0.22`, `Unreleased`, or a fork's own: one short plain token. */
export const INSTANCE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/;

/** What became of a report's copy to trov.dev (`support_reports.forward_status`); null = it was never to be sent. */
export type ForwardStatus = "sent" | "failed";

/** `GET /api/platform/instances` (superadmin, trov.dev only; 404 on a self-hosted copy). Self-reported and unverified. */
export const PLATFORM_INSTANCES_ROUTE = "/instances";
export interface PlatformInstancesResponse {
  /** Seen in the last 7 and 30 days, and ever. */
  active_7d: number;
  active_30d: number;
  total: number;
  /** Seen in the last 30 days, by version, most first (at most 20). */
  versions: { version: string; count: number }[];
}
