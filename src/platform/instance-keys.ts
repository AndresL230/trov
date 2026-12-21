// Platform › Instance › Keys (0096_instance_keys; docs/architecture/organizations.md › Platform › Instance): a
// superadmin's write-only store of a SELF-HOSTED instance's optional Worker keys. Mounted under the Platform gate
// (cookie only, superadmin only, everyone else 404) by ./routes.ts. Not self-hosted (trov.dev): every path here is that
// same 404 and nothing reads or writes the table.
//
//   GET    /instance/keys          per key: where its value comes from (`env` | `stored` | `none`), the stored row's
//                                  last-4 hint, when and by whom. NEVER a value: no route returns one.
//   PUT    /instance/keys/:group   `{ values: { NAME: "…" } }`: some or all of the group's keys. A key the Worker sets
//                                  is refused (409 `set_in_cloudflare`: it would never be read). Each value is
//                                  trimmed and checked (shared/instance-keys-core.ts `instanceKeyProblem`; the App's
//                                  .pem must also sign a JWT). Stored in one batch, audited `instance.key.set`.
//   DELETE /instance/keys/:group   clears the group's stored keys (the Worker's stay), audited `instance.key.clear`.
//                                  Refused (409 `last_sign_in_provider`) when it would leave no working sign-in.
//
// Superadmins are exempt from the abuse limits (./limits.ts), so these routes take none. A write needs a JSON body
// (`content-type: application/json`), which a cross-site form cannot send; the session cookie is SameSite=Lax.
import type { Context, Hono } from "hono";
import type { AppEnv } from "../auth/principal";
import type { Env } from "../env";
import { selfHosted } from "../instance";
import {
  INSTANCE_KEYS_ROUTE, INSTANCE_KEY_GROUP_SPECS, instanceKeyGroupSpec, instanceKeyHint, instanceKeyProblem, normalizeInstanceKey,
  type InstanceKeyGroupSpec, type InstanceKeyName, type InstanceKeySource, type InstanceKeysDTO,
} from "@shared/instance-keys-core";
import { clearInstanceKeys, envSet, listInstanceKeyMeta, rawEnvOf, saveInstanceKeys, type InstanceKeyMeta } from "../data/instance-keys";
import { SecretsUnavailableError, secretsAvailable } from "../data/secrets";
import { GithubAppKeyError, signAppJwt } from "../github-app/jwt";
import type { PlatformContext } from "../data/platform-sql";

const notFound = (c: Context<AppEnv>) => c.json({ error: "not_found" }, 404);
const raw = (env: Env, name: string): unknown => (rawEnvOf(env) as unknown as Record<string, unknown>)[name];

function sourceOf(env: Env, stored: ReadonlyMap<string, InstanceKeyMeta>, name: string): InstanceKeySource {
  return envSet(raw(env, name)) ? "env" : stored.has(name) ? "stored" : "none";
}

export async function instanceKeysDTO(env: Env, p: PlatformContext): Promise<InstanceKeysDTO> {
  const [meta, available] = await Promise.all([listInstanceKeyMeta(p), secretsAvailable(env)]);
  const stored = new Map(meta.map((m) => [m.name, m]));
  const mode = raw(env, "NOTIFICATIONS_MODE");
  return {
    available,
    groups: INSTANCE_KEY_GROUP_SPECS.map((g) => ({
      id: g.id,
      keys: g.keys.map((k) => {
        const source = sourceOf(env, stored, k.name);
        const row = source === "stored" ? stored.get(k.name)! : null;
        return { name: k.name, source, hint: row?.hint_last4 ?? "", updated_at: row?.updated_at ?? null, updated_by: row?.updated_by ?? null };
      }),
    })),
    mailModeVar: envSet(mode) ? String(mode).trim() : null,
  };
}

/** Would each sign-in provider work with these names stored? Both halves must be set, by the Worker or the store. */
function providersWith(env: Env, stored: ReadonlySet<string>): { github: boolean; google: boolean } {
  const has = (n: string) => envSet(raw(env, n)) || stored.has(n);
  return { github: has("GITHUB_CLIENT_ID") && has("GITHUB_CLIENT_SECRET"), google: has("GOOGLE_CLIENT_ID") && has("GOOGLE_CLIENT_SECRET") };
}

const isJson = (c: Context<AppEnv>): boolean => /^application\/json\b/i.test(c.req.header("content-type") ?? "");

async function save(c: Context<AppEnv>, spec: InstanceKeyGroupSpec): Promise<Response> {
  if (!isJson(c)) return c.json({ error: "invalid payload", message: "Send the keys as JSON." }, 400);
  const body: unknown = await c.req.json().catch(() => null);
  const values = body && typeof body === "object" && !Array.isArray(body) ? (body as { values?: unknown }).values : undefined;
  if (!values || typeof values !== "object" || Array.isArray(values)) return c.json({ error: "invalid payload" }, 400);
  const out: { name: InstanceKeyName; value: string; hint: string }[] = [];
  for (const [name, v] of Object.entries(values as Record<string, unknown>)) {
    const key = spec.keys.find((k) => k.name === name);
    if (!key) return c.json({ error: "unknown_key", message: `${name} is not a key of ${spec.title}.` }, 400);
    if (typeof v !== "string") return c.json({ error: "invalid_key", field: name, message: `${key.label} must be text.` }, 400);
    if (v.trim() === "") continue; // an input left empty keeps what is stored
    if (envSet(raw(c.env, name))) {
      return c.json({ error: "set_in_cloudflare", field: name, message: `${name} is set as a Worker secret or var, which always wins. Change it in Cloudflare.` }, 409);
    }
    const value = normalizeInstanceKey(key.name, v);
    const problem = instanceKeyProblem(key.name, value);
    if (problem) return c.json({ error: "invalid_key", field: name, message: `${key.label} ${problem}.` }, 400);
    if (key.name === "GITHUB_APP_PRIVATE_KEY") {
      try { await signAppJwt("1", value); } catch (e) {
        if (e instanceof GithubAppKeyError) return c.json({ error: "invalid_key", field: name, message: `${key.label} could not be read as an RSA private key.` }, 400);
        throw e;
      }
    }
    out.push({ name: key.name, value, hint: instanceKeyHint(key.name, value) });
  }
  if (!out.length) return c.json({ error: "invalid payload", message: "Paste at least one key." }, 400);
  if (!(await secretsAvailable(c.env))) return c.json({ error: "secrets_unavailable", message: "Set TROV_KEK first: keys are stored encrypted with it." }, 503);
  try {
    await saveInstanceKeys(c.var.p, spec.id, out);
  } catch (e) {
    if (e instanceof SecretsUnavailableError) return c.json({ error: "secrets_unavailable", message: "Set TROV_KEK first: keys are stored encrypted with it." }, 503);
    throw e;
  }
  return c.json({ ok: true, keys: await instanceKeysDTO(c.env, c.var.p) });
}

async function clear(c: Context<AppEnv>, spec: InstanceKeyGroupSpec): Promise<Response> {
  const meta = await listInstanceKeyMeta(c.var.p);
  const stored = new Set(meta.map((m) => m.name));
  const names = spec.keys.map((k) => k.name).filter((n) => stored.has(n));
  if (!names.length) return c.json({ error: "not_configured", message: "Nothing is saved here for it." }, 404);
  if (spec.id === "github_signin" || spec.id === "google_signin") {
    const provider = spec.id === "github_signin" ? "github" : "google";
    const now = providersWith(c.env, stored);
    const after = providersWith(c.env, new Set([...stored].filter((n) => !names.includes(n as InstanceKeyName))));
    if (now[provider] && !after.github && !after.google) {
      return c.json({ error: "last_sign_in_provider", message: "This is the only way anyone can sign in. Add another sign-in provider first." }, 409);
    }
  }
  await clearInstanceKeys(c.var.p, spec.id, names);
  return c.json({ ok: true, keys: await instanceKeysDTO(c.env, c.var.p) });
}

/** Mount the routes on the Platform app (behind its superadmin and cookie-only gates). */
export function registerInstanceKeyRoutes(app: Hono<AppEnv>): void {
  app.use(`${INSTANCE_KEYS_ROUTE}`, async (c, next) => (selfHosted(c.env) ? next() : notFound(c)));
  app.use(`${INSTANCE_KEYS_ROUTE}/*`, async (c, next) => (selfHosted(c.env) ? next() : notFound(c)));
  app.get(INSTANCE_KEYS_ROUTE, async (c) => c.json(await instanceKeysDTO(c.env, c.var.p), 200, { "cache-control": "no-store" }));
  app.put(`${INSTANCE_KEYS_ROUTE}/:group`, async (c) => {
    const spec = instanceKeyGroupSpec(c.req.param("group"));
    return spec ? save(c, spec) : notFound(c);
  });
  app.delete(`${INSTANCE_KEYS_ROUTE}/:group`, async (c) => {
    const spec = instanceKeyGroupSpec(c.req.param("group"));
    return spec ? clear(c, spec) : notFound(c);
  });
}
