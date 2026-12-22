// Org settings › Hosting — the HTTP surface (#97): the routes the screen (web/src/hosting.ts) calls.
//
// Mounted at `/api/o/:slug` beside the Integrations routes (src/routes.ts), behind the app's `tenantGate`
// (404 for an unknown org and for a non-member alike), like the rest of the org surface:
//
//   GET    /hosting                              admin+   HostingSetupDTO — providers, environments + parts, connections, checklist
//   GET    /hosting/providers                    member   { providers: HostingProviderDTO[] }
//   PUT    /environments/:key/parts/:part        admin+   { part: EnvironmentPartDTO, created }   (201 when created)
//   DELETE /environments/:key/parts/:part        admin+   { ok: true, removed: { env, part, provider } }
//   POST   /hosting/:provider/connect            admin+   ConnectStartDTO, + the `trov_hx` sealed-intent cookie;
//                                                         an org already connected is replaced at the callback
//   POST   /hosting/:provider/disconnect         admin+   { connection: HostingConnectionDTO, upstream }   body { scope? }
//   POST   /hosting/:provider/test               admin+   HostingTestDTO   body { scope?, env?, part? }
//   DELETE /hosting/:provider/leftovers          admin+   HostingLeftoversRemovedDTO — "Remove old tokens": the
//                                                         provider's credentials stored under a non-empty scope
//
// …and, at the app ROOT (a provider's redirect URI is fixed, so it cannot carry the org; the sealed intent in
// the `trov_hx` cookie does). A PUBLIC path (src/auth/principal.ts — the session gate's 401 JSON never answers
// a person coming back from a provider): it resolves the signed-in person from the session cookie itself, and
// no tenant gate stands in front of it:
//
//   GET    /hosting/:provider/callback           public   302 → `/<slug>/?hosting=<outcome>&provider=<p>#org/hosting`
//                                                         | `/?hosting=<outcome>` (no intent) | `/` (nobody signed in)
//   GET    /hosting/:provider/configure          public   302 → `/<slug>/#org/hosting` for a signed-in admin of the org
//          ?configurationId=<installation>                that holds that installation | `/` for everything else
//
// Cookie only, never a token: a request to the org routes that carries an `Authorization` header is refused
// outright (403), as on the Integrations routes; the callback reads the session COOKIE alone, so a bearer can
// never finish a connection. There is no MCP tool for any of this. Every refusal maps to a status with fixed
// text; nothing answers 500 with an Error's own words — and the callback answers nothing but a redirect.
import { linkOrigin } from "../instance";
import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { HOSTING_INTEGRATION_KIND, HOSTING_PROVIDERS, isHostingProvider, type HostingTestDTO } from "@shared/hosting";
import { hostingStatus, notConnectedSentence } from "@shared/hosting-status-core";
import { resolveSessionPrincipal, resolvePrincipalOrDev, type AppEnv, type Principal } from "../auth/principal";
import { RoleError, platform, requireRole } from "../data/context";
import { adminOrgForInstallation } from "../platform/jobs";
import {
  SecretAccessError, SecretConflictError, SecretDecryptError, SecretNotFoundError, SecretValueError, SecretsUnavailableError,
} from "../data/secrets";
import { testConnection } from "../integrations/probe";
import { SettingsError } from "../integrations/settings";
import {
  CONNECT_COOKIE, CONNECT_COOKIE_PATH, CONNECT_TTL_MS, checkScope, completeConnect, connectionDTO, disconnect, removeLeftovers, startConnect,
} from "./connections";
import { deletePart, putPart, type ProviderMap } from "./part-writes";
import { listAllParts } from "./parts";
import { PROVIDERS, providerDTO } from "./registry";
import { describeParts, getHostingSetup } from "./setup";

type C = Context<AppEnv>;

export interface HostingRouteOptions {
  /** The provider registry — a test stands a fake provider in; production uses `PROVIDERS`. */
  providers?: ProviderMap;
  /** The fetch a provider's exchange / revoke goes through (still wrapped in its fixed-host fetch). */
  fetchImpl?: typeof fetch;
}

const originOf = (c: C): string => linkOrigin(c.env, c.req.url);

const personOnly: MiddlewareHandler<AppEnv> = async (c, next) =>
  c.req.header("authorization")
    ? c.json({ error: "forbidden", message: "hosting settings are a signed-in person's action, never a token's" }, 403)
    : next();

/** Run a handler; map every refusal to its status. No response, and no log line, carries a thrown Error's own text. */
async function guard(c: C, fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof RoleError || e instanceof SecretAccessError) return c.json({ error: "forbidden" }, 403);
    if (e instanceof SecretsUnavailableError) return c.json({ error: "secrets_unavailable" }, 503);
    if (e instanceof SecretValueError) return c.json({ error: e.code, field: "secret", message: e.message }, 400);
    if (e instanceof SecretConflictError) return c.json({ error: e.code, message: e.message }, 409);
    if (e instanceof SecretNotFoundError) return c.json({ error: e.code, message: e.message }, 404);
    if (e instanceof SecretDecryptError) return c.json({ error: e.code, target: e.target, message: "a stored secret could not be decrypted — delete or rotate it" }, 409);
    if (e instanceof SettingsError) return c.json({ error: e.code, ...(e.field ? { field: e.field } : {}), message: e.message }, e.status);
    console.error("hosting route failed", e instanceof Error ? e.name : "error"); // the name only — never the Error
    return c.json({ error: "internal" }, 500);
  }
}

/** The JSON object a write was sent; `{}` for an empty body; null when it is not a JSON object. */
async function jsonBody(c: C, emptyOk: boolean): Promise<Record<string, unknown> | null> {
  const text = await c.req.text().catch(() => "");
  if (text.trim() === "") return emptyOk ? {} : null;
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const badJson = (c: C) => c.json({ error: "invalid_json", message: "the body must be a JSON object" }, 400);
const onlyKeys = (body: Record<string, unknown>, keys: string[]): boolean => Object.keys(body).every((k) => keys.includes(k));

/** The routes under `/api/o/:slug` — see the header for the list. */
export function makeHostingApp(o: HostingRouteOptions = {}): Hono<AppEnv> {
  const providers = o.providers ?? PROVIDERS;
  const r = new Hono<AppEnv>();
  for (const path of ["/hosting", "/hosting/*", "/environments/:key/parts/*"]) r.use(path, personOnly);

  r.get("/hosting", (c) => guard(c, async () => c.json(await getHostingSetup(c.var.ctx, c.env, providers))));

  // The catalogue alone, for any member: no org data, nothing secret — what the picker and the docs links show.
  r.get("/hosting/providers", (c) => guard(c, async () => c.json({ providers: HOSTING_PROVIDERS.map((id) => providerDTO(providers[id], c.env)) })));

  r.put("/environments/:key/parts/:part", (c) => guard(c, async () => {
    requireRole(c.var.ctx, "admin");
    const body = await jsonBody(c, false);
    if (!body) return badJson(c);
    const { part, created } = await putPart(c.var.ctx, c.req.param("key"), c.req.param("part"), body, providers);
    const [dto] = await describeParts(c.var.ctx, c.env, [part], providers);
    return c.json({ part: dto, created }, created ? 201 : 200);
  }));

  r.delete("/environments/:key/parts/:part", (c) => guard(c, async () => {
    const removed = await deletePart(c.var.ctx, c.req.param("key"), c.req.param("part"));
    return c.json({ ok: true, removed });
  }));

  r.post("/hosting/:provider/connect", (c) => guard(c, async () => {
    const { start, cookie } = await startConnect(c.var.ctx, c.env, c.req.param("provider"), originOf(c), c.req.param("slug") ?? null, Date.now(), providers);
    // The sealed intent: what the random `state` in `start.url` answers for. Spent by the first callback.
    setCookie(c, CONNECT_COOKIE, cookie, { httpOnly: true, secure: true, sameSite: "Lax", path: CONNECT_COOKIE_PATH, maxAge: CONNECT_TTL_MS / 1000 });
    return c.json(start);
  }));

  r.post("/hosting/:provider/disconnect", (c) => guard(c, async () => {
    requireRole(c.var.ctx, "admin");
    const body = await jsonBody(c, true);
    if (!body) return badJson(c);
    if (!onlyKeys(body, ["scope"])) return c.json({ error: "invalid", field: "body", message: "the body has a field this route does not take" }, 400);
    return c.json(await disconnect(c.var.ctx, c.env, c.req.param("provider"), body.scope, o.fetchImpl, providers));
  }));

  // Test connection for a provider (and, given env + part, against THAT part's settings). Cloudflare and
  // Railway run their Integrations probe; every other provider its own `probe` through its fixed-host fetch.
  // The outcome is recorded on the credential (`last_error` / `last_used_at`) by `testConnection`.
  r.post("/hosting/:provider/test", (c) => guard(c, async () => {
    const ctx = c.var.ctx;
    requireRole(ctx, "admin");
    const id = c.req.param("provider");
    if (!isHostingProvider(id)) return c.json({ error: "not_found", message: "no such hosting provider" }, 404);
    const p = providers[id];
    const body = await jsonBody(c, true);
    if (!body) return badJson(c);
    if (!onlyKeys(body, ["scope", "env", "part"])) return c.json({ error: "invalid", field: "body", message: "the body has a field this route does not take" }, 400);
    let scopeIn = body.scope;
    let partKey: { env: string; part: string } | undefined;
    if (body.env !== undefined || body.part !== undefined) {
      if (typeof body.env !== "string" || typeof body.part !== "string") return c.json({ error: "invalid", field: "part", message: "env and part must both be given, as strings" }, 400);
      const part = (await listAllParts(ctx)).find((x) => x.env === body.env && x.key === body.part && x.provider === p.id);
      if (!part) return c.json({ error: "not_found", message: `no such ${p.label} part` }, 404);
      partKey = { env: part.env, part: part.key };
    }
    const kind = HOSTING_INTEGRATION_KIND[p.id];
    // A provider with no credential of its own (`github`) has nothing to test here.
    if (!kind) return c.json({ error: "invalid", field: "provider", message: `${p.label} has no credential of its own: it reads through the organization's GitHub connection` }, 400);
    const scope = checkScope(p, scopeIn);
    // Not connected (the one status function — what the card and the part row say): nothing to probe, and the
    // answer says so in the card's own words — never "No secret is set".
    const before = await connectionDTO(ctx, c.env, p.id, scope, providers);
    if (!hostingStatus(before, p.label).live) return c.json({ ok: false, detail: notConnectedSentence(p.label), connection: before } satisfies HostingTestDTO);
    const result = await testConnection(ctx, c.env, kind, scope, originOf(c), Date.now(), o.fetchImpl, partKey);
    const out: HostingTestDTO = { ok: result.ok, detail: result.detail, connection: await connectionDTO(ctx, c.env, p.id, scope, providers) };
    return c.json(out);
  }));

  // "Remove old tokens": the provider's leftover scoped credentials (Railway's per-environment project tokens from
  // before 0057), deleted as this admin and audited — never the org-wide connection.
  r.delete("/hosting/:provider/leftovers", (c) => guard(c, async () => c.json(await removeLeftovers(c.var.ctx, c.env, c.req.param("provider"), providers))));

  return r;
}

/** The signed-in person on the callback (a public path, so the session gate set no principal): the session
 *  COOKIE alone — never an `Authorization` header — or the local-dev login, exactly as `sessionGate` reads them. */
async function currentPerson(c: C): Promise<Principal | null> {
  return resolvePrincipalOrDev(c); // the session, else (local dev only) DEV_LOGIN, as in `sessionGate`
}

/**
 * `GET /hosting/:provider/callback`, mounted at `/hosting` on the app root. A browser navigation back from a
 * provider, so EVERY answer is a redirect — never JSON, never a 500 (`completeConnect` never throws; anything
 * around it that does lands on `/?hosting=failed`). The `trov_hx` intent is spent whatever happened.
 */
/** Hono 5 types a query value as `string | undefined`; the provider's callback reads only the keys that arrived. */
function definedQuery(q: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(q).filter((e): e is [string, string] => e[1] !== undefined));
}

export function makeHostingCallbackApp(o: HostingRouteOptions = {}): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  r.get("/:provider/callback", async (c) => {
    let location = "/?hosting=failed";
    try {
      const me = await currentPerson(c);
      const out = await completeConnect(c.env, {
        handle: me?.handle ?? null, provider: c.req.param("provider"), query: definedQuery(c.req.query()), cookie: getCookie(c, CONNECT_COOKIE) ?? null,
        origin: originOf(c), fetchImpl: o.fetchImpl, providers: o.providers,
      });
      location = out.location;
    } catch (e) {
      console.error("hosting callback failed", e instanceof Error ? e.name : "error");
    }
    deleteCookie(c, CONNECT_COOKIE, { path: CONNECT_COOKIE_PATH, secure: true, httpOnly: true, sameSite: "Lax" });
    c.header("cache-control", "no-store");
    c.header("referrer-policy", "no-referrer"); // the callback URL carried a code
    return c.redirect(location, 302);
  });

  // The provider's "Configuration URL": where its own dashboard sends an admin who presses Configure on the
  // installed integration — `?configurationId=<the installation>` (Vercel). It opens Org settings › Hosting of
  // the org that holds that installation, for a signed-in admin of it. EVERYTHING else — nobody signed in, an
  // unknown provider or installation, an installation another org holds, a member who is not an admin — is the
  // SAME redirect to `/` (sign-in, or the person's own landing / the org picker): never an error page, and
  // nothing that tells a stranger whether an installation is connected. Reads only; never a 500.
  r.get("/:provider/configure", async (c) => {
    let location = "/";
    try {
      const me = await currentPerson(c);
      const id = c.req.param("provider");
      const externalId = c.req.query("configurationId") ?? "";
      const p = isHostingProvider(id) ? (o.providers ?? PROVIDERS)[id] : null;
      if (me && p?.install && /^[A-Za-z0-9_-]{1,128}$/.test(externalId)) {
        const slug = await adminOrgForInstallation(platform(c.env, me.handle), p.id, externalId, me.handle);
        if (slug) location = `/${encodeURIComponent(slug)}/#org/hosting`;
      }
    } catch (e) {
      console.error("hosting configure failed", e instanceof Error ? e.name : "error");
    }
    c.header("cache-control", "no-store");
    c.header("referrer-policy", "no-referrer");
    return c.redirect(location, 302);
  });
  return r;
}

export const hostingApp = makeHostingApp();
export const hostingCallbackApp = makeHostingCallbackApp();
