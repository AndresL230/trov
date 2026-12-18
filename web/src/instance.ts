// What this deployment of Trov is: trov.dev, or someone's own instance (SELF_HOSTING.md). ONE place the web app asks,
// `getInstanceConfig()`, so every screen that differs between the two reads the same answer.
//
// Where the answer comes from, latest wins:
//   1. HOSTED_INSTANCE_CONFIG: trov.dev as it is today. With nothing else known, every screen is unchanged.
//   2. The build: `pnpm run setup` builds the web app with TROV_SELF_HOSTED, TROV_PUBLIC_ORIGIN, … in its environment
//      (web/instance-build.ts turns them into `__TROV_BUILD_INSTANCE__`), so the prerendered pages are already the
//      instance's. A build with none of them set is trov.dev's.
//   3. The Worker: `GET /api/instance` (public, no session), read once at boot (`loadInstanceConfig`). It knows what
//      the build cannot: which sign-in providers have credentials. Any failure keeps what 1 and 2 said.
//
// The type below MIRRORS shared/instance-config.ts (the Worker's contract, branch oss/phase2-worker). Once that file
// is on this branch, replace the interface and the two constants with:
//   export { type InstanceConfig, INSTANCE_CONFIG_PATH, HOSTED_INSTANCE_CONFIG } from "@shared/instance-config";

export interface InstanceConfig {
  /** TROV_SELF_HOSTED: no pricing, billing, upgrade or trov.dev marketing pages. */
  selfHosted: boolean;
  /** Which sign-in buttons to show: a provider is true only when its client id and secret are both set. */
  signIn: { github: boolean; google: boolean };
  /** "restricted" when TROV_SIGNUP_ALLOW is set. */
  signup: "open" | "restricted";
  /** Stripe billing is configured. */
  billing: boolean;
  /** The SANDBOX service binding is present. */
  sandboxes: boolean;
  /** The instance's public origin, no trailing slash. */
  publicOrigin: string;
  /** Where this instance's source is (AGPL-3.0 section 13). */
  sourceRepo: string;
  /** Who runs this instance, for the footer; null shows no company line. */
  legalEntity: string | null;
  /** trov.dev's Terms, Privacy and Refunds apply here. False: no links to them, no consent sentence. */
  legalPages: boolean;
  /** The address mail is sent from (MAIL_FROM). */
  mailFrom: string;
  /** The address people write to. */
  contactEmail: string;
}

export const INSTANCE_CONFIG_PATH = "/api/instance";

export const HOSTED_INSTANCE_CONFIG: InstanceConfig = {
  selfHosted: false,
  signIn: { github: true, google: true },
  signup: "open",
  billing: true,
  sandboxes: true,
  publicOrigin: "https://trov.dev",
  sourceRepo: "https://github.com/AndresL230/trov",
  legalEntity: "TrovLabs, Inc.",
  legalPages: true,
  mailFrom: "hello@trov.dev",
  contactEmail: "hello@trov.dev",
};

/** Set by the build (vite `define`, web/instance-build.ts): the instance settings it was given, or null. */
declare const __TROV_BUILD_INSTANCE__: Partial<InstanceConfig> | null | undefined;
const BUILD: Partial<InstanceConfig> | null = typeof __TROV_BUILD_INSTANCE__ !== "undefined" ? __TROV_BUILD_INSTANCE__ : null;

/** What the build says, over trov.dev's. */
export function buildInstanceConfig(build: Partial<InstanceConfig> | null = BUILD): InstanceConfig {
  if (!build) return HOSTED_INSTANCE_CONFIG;
  const selfHosted = build.selfHosted ?? HOSTED_INSTANCE_CONFIG.selfHosted;
  const out: InstanceConfig = {
    ...HOSTED_INSTANCE_CONFIG,
    // A self-hosted instance runs no billing and, until it says otherwise, no sandboxes and no company.
    ...(selfHosted ? { billing: false, sandboxes: false, legalEntity: null } : {}),
    ...build,
    signIn: { ...HOSTED_INSTANCE_CONFIG.signIn, ...(build.signIn ?? {}) },
  };
  // trov.dev's terms are this deployment's only when trov.dev's company runs it (the Worker's rule, src/instance.ts).
  if (build.legalPages === undefined) out.legalPages = out.legalEntity === HOSTED_INSTANCE_CONFIG.legalEntity;
  return out;
}

let current: InstanceConfig = buildInstanceConfig();
let loaded: Promise<InstanceConfig> | null = null;

/** This deployment, as far as it is known now. */
export function getInstanceConfig(): InstanceConfig {
  return current;
}

/** Replace it (the boot's answer from the Worker; a test). */
export function setInstanceConfig(next: InstanceConfig): void {
  current = next;
}

/** A body of `GET /api/instance`, checked field by field; null when it is not one. */
export function parseInstanceConfig(raw: unknown): InstanceConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const sign = r.signIn as Record<string, unknown> | undefined;
  const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
  if (typeof r.selfHosted !== "boolean" || !sign || typeof sign.github !== "boolean" || typeof sign.google !== "boolean") return null;
  if (!str(r.publicOrigin) || !/^https?:\/\//.test(r.publicOrigin) || !str(r.sourceRepo) || !/^https:\/\//.test(r.sourceRepo)) return null;
  if (!(r.legalEntity === null || str(r.legalEntity)) || !str(r.contactEmail)) return null;
  if (r.legalPages !== undefined && typeof r.legalPages !== "boolean") return null;
  return {
    selfHosted: r.selfHosted,
    signIn: { github: sign.github, google: sign.google },
    signup: r.signup === "restricted" ? "restricted" : "open",
    billing: r.billing === true,
    sandboxes: r.sandboxes === true,
    publicOrigin: r.publicOrigin.replace(/\/+$/, ""),
    sourceRepo: r.sourceRepo,
    legalEntity: r.legalEntity as string | null,
    // The two fields the contract added later: an older Worker's answer reads as it would have meant them.
    legalPages: typeof r.legalPages === "boolean" ? r.legalPages : r.legalEntity === HOSTED_INSTANCE_CONFIG.legalEntity,
    mailFrom: str(r.mailFrom) ? r.mailFrom : HOSTED_INSTANCE_CONFIG.mailFrom,
    contactEmail: r.contactEmail,
  };
}

/** Ask the Worker, once per page load; resolves with the config in force afterwards (never rejects). */
export function loadInstanceConfig(fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<InstanceConfig> {
  loaded ??= fetchImpl(INSTANCE_CONFIG_PATH, { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then(async (res) => (res.ok ? parseInstanceConfig(await res.json()) : null))
    .catch(() => null)
    .then((cfg) => {
      if (cfg) current = cfg;
      return current;
    });
  return loaded;
}

// ── what screens ask ─────────────────────────────────────────────────────────

/** Someone's own instance: no pricing, billing, upgrade or trov.dev marketing. */
export const isSelfHosted = (): boolean => current.selfHosted;

/** The sign-in providers to offer, in their usual order. Never empty: with neither configured, both are offered,
 *  and the Worker's 503 says what is missing (better than a sign-in screen with no way in). */
export function signInProviders(): ("github" | "google")[] {
  const list = (["github", "google"] as const).filter((p) => current.signIn[p]);
  return list.length ? list : ["github", "google"];
}

/** trov.dev's Terms, Privacy and Refunds are this deployment's: link them, and ask for consent at sign-up. */
export const showsLegalPages = (): boolean => current.legalPages;
