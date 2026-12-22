// Exporting an organization — the two routes, mounted under `/api/o/:slug` (docs/architecture/organizations.md › 9.):
//   GET /export         the zip, streamed
//   GET /export/check   would it start? — what the button asks first, because a download cannot show a refusal
//
// An OWNER's, session cookie only, never an agent's: it is everything the organization holds in one file. Nothing
// reachable from src/mcp.ts imports src/export/ (test/secrets.mcp.test.ts). Reads only, so an ARCHIVED organization's
// owner can still take it (src/orgs/archive-guard.ts refuses writes); a suspended one is the tenant gate's 404.
import { Hono, type Context } from "hono";
import type { AppEnv } from "../auth/principal";
import { hasRole } from "../data/context";
import { batch } from "../data/platform-sql";
import { auditStmt } from "../orgs/audit";
import { orgMe } from "../orgs/repo";
import { cookieOnly } from "../orgs/routes";
import { limitWait, rateLimited, type LimitedAction } from "../platform/limits";
import type { OrgExportCheck } from "@shared/orgs";
import { Budget, exportCaps } from "./budget";
import { entries } from "./build";
import { streamOf, zip } from "./zip";

export const exportApp = new Hono<AppEnv>();
for (const path of ["/export", "/export/*"]) exportApp.use(path, cookieOnly);

/** What refuses the caller before anything is counted: not an owner, or a request another site made their browser send
 *  (a link there would start a download nobody asked for and spend the day's allowance). */
function refusal(c: Context<AppEnv>): Response | null {
  if (!hasRole(c.var.ctx, "owner")) return c.json({ error: "forbidden", message: "Only an owner can export this organization." }, 403);
  if (["cross-site", "same-site"].includes(c.req.header("sec-fetch-site") ?? "")) return c.json({ error: "forbidden", message: "Start the export from Org settings." }, 403);
  return null;
}

/** The two allowances an export takes one of: the person's, and the organization's (its other owners' too). */
const limits = (c: Context<AppEnv>): [LimitedAction, string][] => [["org_export", c.get("principal").handle], ["org_export_all", `org:${c.var.ctx.orgId}`]];

exportApp.get("/export/check", async (c) => {
  const no = refusal(c);
  if (no) return no;
  for (const [action, subject] of limits(c)) {
    const wait = await limitWait(c, action, subject);
    if (wait !== null) return c.json({ error: "rate_limited", retry_after: wait }, 429, { "retry-after": String(wait) });
  }
  return c.json({ ok: true } satisfies OrgExportCheck, 200, { "cache-control": "no-store" });
});

exportApp.get("/export", async (c) => {
  const no = refusal(c);
  if (no) return no;
  const { p, ctx } = c.var;
  const org = (await orgMe(p, ctx))?.org;
  if (!org) return c.json({ error: "not_found" }, 404);
  for (const [action, subject] of limits(c)) {
    const limited = await rateLimited(c, action, subject);
    if (limited) return limited;
  }
  // Recorded before the first byte: a download stopped halfway has still taken what it took.
  await batch(p, [auditStmt(p, ctx.orgId, "org.export", ctx.orgId)]);
  const at = new Date();
  const body = streamOf(zip(entries({
    p, ctx, bucket: c.env.ARTIFACTS_BUCKET, org: { slug: org.slug, name: org.name },
    origin: new URL(c.req.url).origin, at, budget: new Budget(exportCaps(c.env)),
  }), at));
  return new Response(body, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="trov-${org.slug}-${at.toISOString().slice(0, 10)}.zip"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
});
