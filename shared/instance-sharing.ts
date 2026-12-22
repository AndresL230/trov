// The zod side of what a self-hosted instance may tell trov.dev (docs/architecture/self-host-sharing.md), on top of the
// zod-free core (`./instance-sharing-core`, the *-core.ts rule). `@shared/instance-sharing` is the server's import path.
//
// trov.dev parses both bodies with these. They come from machines it knows nothing about: every field is refused past
// its cap, what a person typed is cleaned exactly as `POST /api/support` cleans it, and unknown keys are dropped.
import { z } from "zod";
import { supportTyped } from "./support";
import { SUPPORT_EMAIL_MAX, SUPPORT_EMAIL_RE } from "./support-core";
import { INSTANCE_ID_RE, INSTANCE_VERSION_RE, SHARED_REPORT_KINDS, type InstancePingBody, type InstanceReportBody } from "./instance-sharing-core";

export * from "./instance-sharing-core";

const sender = {
  instance_id: z.string().max(36).regex(INSTANCE_ID_RE),
  version: z.string().max(32).regex(INSTANCE_VERSION_RE),
};

export const InstancePing = z.object(sender) satisfies z.ZodType<InstancePingBody>;

export const InstanceReport = z.object({
  ...sender,
  kind: z.enum(SHARED_REPORT_KINDS),
  subject: supportTyped.subject,
  message: supportTyped.message,
  contact: z.string().max(SUPPORT_EMAIL_MAX).regex(SUPPORT_EMAIL_RE).nullable(),
}) satisfies z.ZodType<InstanceReportBody>;
