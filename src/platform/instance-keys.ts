// Platform › Instance › Keys (0096_instance_keys; docs/architecture/organizations.md › Platform › Instance): a
// superadmin's write-only store of a SELF-HOSTED instance's optional Worker keys. Mounted under the Platform gate
// (cookie only, superadmin only, everyone else 404) by ./routes.ts. Not self-hosted (trov.dev): every path here is that
// same 404 and nothing reads or writes the table.
//
//   GET    /instance/keys          per key: where its value comes from (`env` | `stored` | `unreadable` | `none`),
//                                  the stored row's last-4 hint, when and by whom, whether it still needs re-encrypting
//                                  after a TROV_KEK rotation; and whether THIS superadmin may write. NEVER a value.
//   PUT    /instance/keys/:group   `{ values: { NAME: "…" } }`: some or all of the group's keys. A key the Worker sets
//                                  is refused (409 `set_in_cloudflare`: it would never be read). Each value is
//                                  trimmed and checked (shared/instance-keys-core.ts `instanceKeyProblem`; the App's
//                                  .pem must also sign a JWT; a sign-in pair is checked WITH THE PROVIDER,
//                                  src/auth/client-check.ts). Stored in one batch, audited `instance.key.set`.
//   DELETE /instance/keys/:group   clears the group's stored keys (the Worker's stay), audited `instance.key.clear`.
//                                  Refused (409 `last_sign_in_provider`) when it would leave no WORKING sign-in.
//   POST   /instance/keys/rewrap   re-encrypts every stored key sealed under TROV_KEK_PREVIOUS with the current
//                                  TROV_KEK, audited `instance.key.rewrap`.
//
// WHO MAY WRITE (organizations.md › 7): a key can route the instance's mail, its GitHub App or its sign-in through an
// account its holder controls, so a write needs (1) a superadmin MATCHED BY TROV_ADMINS (the operator list in the
// Worker's own config, src/auth/admins.ts `isEnvAdminPerson`): 403 `not_operator` for any other superadmin, who
// still sees the list; and (2) a sign-in from the last INSTANCE_KEYS_FRESH_SIGNIN_MINUTES (15): 403 `sign_in_again`.
//
// "Working" is judged by what RESOLVES, never by row metadata: a name works when the Worker sets it or its stored row
// opens (the resolver's own answer, read fresh). A row that does not open lists as `unreadable`.
//
// Superadmins are exempt from the abuse limits (./limits.ts), so these routes take none. A write needs a JSON body
// (`content-type: application/json`), which a cross-site form cannot send; the session cookie is SameSite=Lax.
import type { Context, Hono } from "hono";
import type { AppEnv } from "../auth/principal";
import type { Env } from "../env";
import { selfHosted } from "../instance";
import {
  INSTANCE_KEYS_FRESH_SIGNIN_MINUTES, INSTANCE_KEYS_REWRAP_ROUTE, INSTANCE_KEYS_ROUTE, INSTANCE_KEY_GROUP_SPECS, instanceKeyGroupSpec,
  instanceKeyHint, instanceKeyProblem, normalizeInstanceKey,
  type InstanceKeyGroupSpec, type InstanceKeyName, type InstanceKeySource, type InstanceKeysDTO, type InstanceKeysWriteBlock,
} from "@shared/instance-keys-core";
import {
  clearInstanceKeys, envSet, instanceKeysUnread, listInstanceKeyMeta, rawEnvOf, rewrapInstanceKeys, saveInstanceKeys,
  unreadableInstanceKeys, withInstanceKeys, type InstanceKeyMeta,
} from "../data/instance-keys";
import { SecretsUnavailableError, currentKekFingerprint, secretsAvailable } from "../data/secrets";
import { GithubAppKeyError, signAppJwt } from "../github-app/jwt";
import { isEnvAdminPerson } from "../auth/admins";
import { sessionIssuedWithin } from "../auth/session";
import { callbackUrl } from "../auth/tx";
import { checkSignInClient } from "../auth/client-check";
import type { PlatformContext } from "../data/platform-sql";

const notFound = (c: Context<AppEnv>) => c.json({ error: "not_found" }, 404);
const raw = (env: Env, name: string): unknown => (rawEnvOf(env) as unknown as Record<string, unknown>)[name];
const val = (env: Env, name: string): unknown => (env as unknown as Record<string, unknown>)[name];

/** The Env as the resolver gives it NOW (the isolate cache skipped): what each route judges by. */
const resolved = (c: Context<AppEnv>): Promise<Env> => withInstanceKeys(rawEnvOf(c.env), { fresh: true });

const WRITE_BLOCK_MESSAGE: Record<InstanceKeysWriteBlock, string> = {
  not_operator: "Only an operator listed in TROV_ADMINS can change these keys.",
  sign_in_again: `Changing keys needs a sign-in from the last ${INSTANCE_KEYS_FRESH_SIGNIN_MINUTES} minutes. Sign out, sign in again, then come back.`,
};

/** Why the signed-in superadmin may not write here, or null when they may (see the header). */
async function writeBlock(c: Context<AppEnv>): Promise<InstanceKeysWriteBlock | null> {
  if (!(await isEnvAdminPerson(c.var.p, c.env, c.get("principal").handle))) return "not_operator";
  if (!(await sessionIssuedWithin(c, c.var.p, c.env.COOKIE_SECRET, INSTANCE_KEYS_FRESH_SIGNIN_MINUTES * 60_000))) return "sign_in_again";
  return null;
}

function sourceOf(merged: Env, stored: ReadonlyMap<string, InstanceKeyMeta>, name: string): InstanceKeySource {
  if (envSet(raw(merged, name))) return "env";
  if (!stored.has(name)) return "none";
  return envSet(val(merged, name)) && !unreadableInstanceKeys(merged).includes(name) ? "stored" : "unreadable";
}

export async function instanceKeysDTO(merged: Env, p: PlatformContext, block: InstanceKeysWriteBlock | null): Promise<InstanceKeysDTO> {
  const [meta, available, current] = await Promise.all([listInstanceKeyMeta(p), secretsAvailable(merged), currentKekFingerprint(merged)]);
  const stored = new Map(meta.map((m) => [m.name, m]));
  const mode = raw(merged, "NOTIFICATIONS_MODE");
  return {
    available,
    groups: INSTANCE_KEY_GROUP_SPECS.map((g) => ({
      id: g.id,
      keys: g.keys.map((k) => {
        const source = sourceOf(merged, stored, k.name);
        const row = source === "stored" || source === "unreadable" ? stored.get(k.name)! : null;
        return {
          name: k.name, source, hint: source === "stored" ? row!.hint_last4 : "", updated_at: row?.updated_at ?? null, updated_by: row?.updated_by ?? null,
          rewrap: source === "stored" && !!current && row!.kek_fingerprint !== current,
        };
      }),
    })),
    mailModeVar: envSet(mode) ? String(mode).trim() : null,
    write: { allowed: block === null, blocked: block },
  };
}

const PAIRS = {
  github_signin: { provider: "github", id: "GITHUB_CLIENT_ID", secret: "GITHUB_CLIENT_SECRET", name: "GitHub" },
  google_signin: { provider: "google", id: "GOOGLE_CLIENT_ID", secret: "GOOGLE_CLIENT_SECRET", name: "Google" },
} as const;

/** Would each sign-in provider work, given what resolves now, with `clearing` gone? Both halves must RESOLVE: set by
 *  the Worker, or stored in a row that opens. */
function providersWith(merged: Env, clearing: ReadonlySet<string> = new Set()): { github: boolean; google: boolean } {
  const has = (n: string) => envSet(raw(merged, n)) || (!clearing.has(n) && envSet(val(merged, n)) && !unreadableInstanceKeys(merged).includes(n));
  return { github: has("GITHUB_CLIENT_ID") && has("GITHUB_CLIENT_SECRET"), google: has("GOOGLE_CLIENT_ID") && has("GOOGLE_CLIENT_SECRET") };
}

const isJson = (c: Context<AppEnv>): boolean => /^application\/json\b/i.test(c.req.header("content-type") ?? "");

/** Refuse a write by a superadmin who may not make one (403, the reason and its sentence). */
async function refuseWrite(c: Context<AppEnv>): Promise<Response | null> {
  const block = await writeBlock(c);
  return block ? c.json({ error: block, message: WRITE_BLOCK_MESSAGE[block] }, 403) : null;
}

async function save(c: Context<AppEnv>, spec: InstanceKeyGroupSpec): Promise<Response> {
  if (!isJson(c)) return c.json({ error: "invalid payload", message: "Send the keys as JSON." }, 400);
  const refused = await refuseWrite(c);
  if (refused) return refused;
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
  const pair = spec.id === "github_signin" || spec.id === "google_signin" ? PAIRS[spec.id] : null;
  if (pair) {
    // The pair as it would be after this save: what was pasted, else what resolves now. Both halves: ask the provider.
    const merged = await resolved(c);
    const pasted = (n: string) => out.find((o) => o.name === n)?.value;
    const usable = (n: string) => (envSet(val(merged, n)) && !unreadableInstanceKeys(merged).includes(n) ? String(val(merged, n)) : null);
    const id = pasted(pair.id) ?? usable(pair.id);
    const secret = pasted(pair.secret) ?? usable(pair.secret);
    if (id && secret) {
      const check = await checkSignInClient(pair.provider, id, secret, { redirectUri: callbackUrl(c.req.url, pair.provider) });
      if (!check.ok) {
        if (check.why === "unreachable") {
          return c.json({ error: "client_check_failed", message: `Couldn't reach ${pair.name} to check this client ID and secret, so nothing was saved. Try again in a minute.` }, 502);
        }
        return c.json({
          error: "client_rejected",
          message: check.why === "callback"
            ? `${pair.name} knows this client, but not this instance's callback URL ${callbackUrl(c.req.url, pair.provider)}. Add it to the client, then save again. Nothing was saved.`
            : `${pair.name} says this client ID and secret don't belong together. Check both and paste them again. Nothing was saved.`,
        }, 400);
      }
    }
  }
  try {
    await saveInstanceKeys(c.var.p, spec.id, out);
  } catch (e) {
    if (e instanceof SecretsUnavailableError) return c.json({ error: "secrets_unavailable", message: "Set TROV_KEK first: keys are stored encrypted with it." }, 503);
    throw e;
  }
  return c.json({ ok: true, keys: await instanceKeysDTO(await resolved(c), c.var.p, null) });
}

async function clear(c: Context<AppEnv>, spec: InstanceKeyGroupSpec): Promise<Response> {
  const refused = await refuseWrite(c);
  if (refused) return refused;
  const meta = await listInstanceKeyMeta(c.var.p);
  const stored = new Set(meta.map((m) => m.name));
  const names = spec.keys.map((k) => k.name).filter((n) => stored.has(n));
  if (!names.length) return c.json({ error: "not_configured", message: "Nothing is saved here for it." }, 404);
  if (spec.id === "github_signin" || spec.id === "google_signin") {
    const provider = PAIRS[spec.id].provider;
    const merged = await resolved(c);
    if (instanceKeysUnread(merged)) return c.json({ error: "degraded", degraded: true, message: "The saved keys can't be read right now, so nothing was cleared. Try again." }, 503);
    const now = providersWith(merged);
    const after = providersWith(merged, new Set(names));
    if (now[provider] && !after.github && !after.google) {
      return c.json({ error: "last_sign_in_provider", message: "This is the only way anyone can sign in. Add another sign-in provider first." }, 409);
    }
  }
  await clearInstanceKeys(c.var.p, spec.id, names);
  return c.json({ ok: true, keys: await instanceKeysDTO(await resolved(c), c.var.p, null) });
}

async function rewrap(c: Context<AppEnv>): Promise<Response> {
  if (!isJson(c)) return c.json({ error: "invalid payload", message: "Send the request as JSON." }, 400);
  const refused = await refuseWrite(c);
  if (refused) return refused;
  if (!(await secretsAvailable(c.env))) return c.json({ error: "secrets_unavailable", message: "Set TROV_KEK first: keys are stored encrypted with it." }, 503);
  const r = await rewrapInstanceKeys(c.var.p);
  return c.json({ ok: true, rewrapped: r.rewrapped, unreadable: r.unreadable, keys: await instanceKeysDTO(await resolved(c), c.var.p, null) });
}

/** Mount the routes on the Platform app (behind its superadmin and cookie-only gates). */
export function registerInstanceKeyRoutes(app: Hono<AppEnv>): void {
  app.use(`${INSTANCE_KEYS_ROUTE}`, async (c, next) => (selfHosted(c.env) ? next() : notFound(c)));
  app.use(`${INSTANCE_KEYS_ROUTE}/*`, async (c, next) => (selfHosted(c.env) ? next() : notFound(c)));
  app.get(INSTANCE_KEYS_ROUTE, async (c) => {
    const merged = await resolved(c);
    // A screen's read degrades, never a 500 (CLAUDE.md invariant 7): the store could not be read.
    if (instanceKeysUnread(merged)) return c.json({ error: "degraded", degraded: true }, 503, { "cache-control": "no-store" });
    try {
      return c.json(await instanceKeysDTO(merged, c.var.p, await writeBlock(c)), 200, { "cache-control": "no-store" });
    } catch {
      return c.json({ error: "degraded", degraded: true }, 503, { "cache-control": "no-store" });
    }
  });
  app.post(INSTANCE_KEYS_REWRAP_ROUTE, rewrap);
  app.put(`${INSTANCE_KEYS_ROUTE}/:group`, async (c) => {
    const spec = instanceKeyGroupSpec(c.req.param("group"));
    return spec ? save(c, spec) : notFound(c);
  });
  app.delete(`${INSTANCE_KEYS_ROUTE}/:group`, async (c) => {
    const spec = instanceKeyGroupSpec(c.req.param("group"));
    return spec ? clear(c, spec) : notFound(c);
  });
}
