// trov.dev's side of self-host sharing (docs/architecture/self-host-sharing.md):
//
//   POST /api/instances/ping      PUBLIC: a self-hosted instance that opted in says it exists, and its version
//   POST /api/instances/report    PUBLIC: …or copies a bug / feature report into Platform › Support
//   GET  /api/platform/instances  superadmin: the counts (registered on `platformApp`, behind its gate)
//
// Not a fourth auth class: the two POSTs are unauthenticated public routes (`PUBLIC_PATHS`, src/auth/principal.ts), like
// the Contact form. The caller is a machine nobody vouched for, so everything it says is self-reported: no session is
// read (a cookie names no one here), nothing is mailed, and the answer is `{ ok: true }` with no id.
// All three are 404 on a self-hosted copy: only trov.dev collects.
import { Hono } from "hono";
import type { Context } from "hono";
import type { AppEnv } from "../auth/principal";
import { selfHosted } from "../instance";
import { cookieOnly } from "../orgs/routes";
import { rawBody } from "../hosting/webhook";
import { takeLimit, type LimitedAction } from "../platform/limits";
import { createReport } from "../platform/support";
import { nowIso } from "../data/platform-sql";
import { instanceCounts, recordPing } from "./store";
import { INSTANCE_PING_PATH, INSTANCE_REPORT_PATH, InstancePing, InstanceReport } from "@shared/instance-sharing";
import { supportSubjectFrom } from "@shared/support-core";
import type { z } from "zod";

/** The most either body may be: a full report (5,000 characters, each up to 6 bytes once escaped) fits. */
export const INSTANCE_BODY_MAX_BYTES = 32 * 1024;
/** The ONE subject everyone's requests count against. Not a possible handle, so no rename or deletion touches it. */
export const ALL_INSTANCES = "instance:*";
export const instanceSubject = (id: string): string => `instance:${id}`;

export const instancesApp = new Hono<AppEnv>();
for (const path of [INSTANCE_PING_PATH, INSTANCE_REPORT_PATH]) {
  instancesApp.use(path, async (c, next) => (selfHosted(c.env) ? c.json({ error: "not_found" }, 404) : next()));
  instancesApp.use(path, cookieOnly); // a bearer-shaped caller is refused, as on the support routes
}

/** The parsed body, or the refusal. The size is counted as it is read: a declared length proves nothing. */
async function read<S extends z.ZodTypeAny>(c: Context<AppEnv>, schema: S): Promise<{ body: z.output<S> } | { refused: Response }> {
  const invalid = () => ({ refused: c.json({ error: "invalid payload" }, 400) });
  if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) return invalid();
  const text = await rawBody(c.req.raw, INSTANCE_BODY_MAX_BYTES);
  if (text === null) return { refused: c.json({ error: "too_large" }, 413) };
  let json: unknown;
  try { json = JSON.parse(text); } catch { return invalid(); }
  const parsed = schema.safeParse(json);
  return parsed.success ? { body: parsed.data } : invalid();
}

/** Everyone's cap FIRST: past it an invented id gets no counter row of its own. Null = both had room. */
async function limited(c: Context<AppEnv>, id: string, everyone: LimitedAction, each: LimitedAction): Promise<Response | null> {
  const wait = (await takeLimit(c.var.p, ALL_INSTANCES, everyone)) ?? (await takeLimit(c.var.p, instanceSubject(id), each));
  return wait === null ? null : c.json({ error: "rate_limited", retry_after: wait }, 429, { "retry-after": String(wait) });
}

instancesApp.post(INSTANCE_PING_PATH, async (c) => {
  const r = await read(c, InstancePing);
  if ("refused" in r) return r.refused;
  const refused = await limited(c, r.body.instance_id, "instance_ping_all", "instance_ping");
  if (refused) return refused;
  await recordPing(c.var.p, r.body, nowIso());
  return c.json({ ok: true });
});

instancesApp.post(INSTANCE_REPORT_PATH, async (c) => {
  const r = await read(c, InstanceReport);
  if ("refused" in r) return r.refused;
  const b = r.body;
  const refused = await limited(c, b.instance_id, "instance_report_all", "instance_report");
  if (refused) return refused;
  // Read in Platform › Support, never mailed: `mail_status` stays null.
  await createReport(c.var.p, {
    from: { instance: b.instance_id, contact: b.contact },
    kind: b.kind, subject: b.subject || supportSubjectFrom(b.message), message: b.message,
    org: null, route: null, appVersion: b.version, userAgent: null,
  });
  return c.json({ ok: true });
});

/** `GET /api/platform/instances`. The Platform gate has already answered 404 to anyone but a superadmin. */
export const platformInstancesRoute = async (c: Context<AppEnv>): Promise<Response> =>
  selfHosted(c.env)
    ? c.json({ error: "not_found" }, 404)
    : c.json(await instanceCounts(c.var.p), 200, { "cache-control": "no-store" });
