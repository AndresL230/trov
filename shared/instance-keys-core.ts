// Instance keys (docs/architecture/env.md › Keys saved in the app; organizations.md › Platform › Instance): on a
// SELF-HOSTED instance a superadmin may paste the OPTIONAL Worker keys in Platform › Instance instead of setting each
// one with `wrangler secret put`. They are stored encrypted under TROV_KEK (`instance_keys`, 0096_instance_keys) and
// read by ONE resolver (src/data/instance-keys.ts `withInstanceKeys`). A Worker secret or var that is set always wins;
// a stored key fills in only a name the Worker leaves empty, and only while TROV_SELF_HOSTED is on. On trov.dev the
// store is never read and its routes are the Platform 404.
//
// What is NOT here, and stays a Worker secret only: COOKIE_SECRET, TROV_KEK (it encrypts these), anything Stripe,
// and Daytona (the trov-sandbox Worker's own secret).
//
// Zod-free and pure: the SPA imports it as values, and so does the Worker.

/** Under `/api/platform`: `GET` lists, `PUT …/:group` saves, `DELETE …/:group` clears, `POST …/rewrap` re-encrypts. */
export const INSTANCE_KEYS_ROUTE = "/instance/keys";
export const INSTANCE_KEYS_REWRAP_ROUTE = `${INSTANCE_KEYS_ROUTE}/rewrap`;

/** A write (save, clear, re-encrypt) needs a sign-in no older than this many minutes. */
export const INSTANCE_KEYS_FRESH_SIGNIN_MINUTES = 15;

/** Every Worker name a superadmin may save here, in the order the panel shows them. */
export const INSTANCE_KEY_NAMES = [
  "ANTHROPIC_API_KEY",
  "RESEND_API_KEY", "MAIL_FROM",
  "GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_WEBHOOK_SECRET",
  "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET",
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
] as const;
export type InstanceKeyName = (typeof INSTANCE_KEY_NAMES)[number];

export const INSTANCE_KEY_GROUPS = ["ai", "mail", "github_app", "github_signin", "google_signin"] as const;
export type InstanceKeyGroup = (typeof INSTANCE_KEY_GROUPS)[number];

export interface InstanceKeySpec {
  name: InstanceKeyName;
  /** What the panel calls the field. */
  label: string;
  /** A credential: its input is a password field and its hint is shown only for a long value. A non-secret (an id, a
   *  slug, an address) shows its last 4 characters. */
  secret: boolean;
  /** Pasted as several lines (the App's .pem). */
  multiline?: boolean;
  /** The group works without it. */
  optional?: boolean;
}

export interface InstanceKeyGroupSpec {
  id: InstanceKeyGroup;
  title: string;
  /** One line: what it turns on. */
  blurb: string;
  keys: InstanceKeySpec[];
}

export const INSTANCE_KEY_GROUP_SPECS: readonly InstanceKeyGroupSpec[] = [
  { id: "ai", title: "Anthropic", blurb: "AI summaries, briefs and Ask Trov.", keys: [
    { name: "ANTHROPIC_API_KEY", label: "API key", secret: true },
  ] },
  { id: "mail", title: "Email (Resend)", blurb: "Sends invitations, digests and notices through Resend.", keys: [
    { name: "RESEND_API_KEY", label: "API key", secret: true },
    { name: "MAIL_FROM", label: "From address", secret: false, optional: true },
  ] },
  { id: "github_app", title: "GitHub App", blurb: "Lets an organization connect its repositories by installing your App.", keys: [
    { name: "GITHUB_APP_ID", label: "App ID", secret: false },
    { name: "GITHUB_APP_SLUG", label: "App slug", secret: false },
    { name: "GITHUB_APP_PRIVATE_KEY", label: "Private key (.pem)", secret: true, multiline: true },
    { name: "GITHUB_APP_WEBHOOK_SECRET", label: "Webhook secret", secret: true },
  ] },
  { id: "github_signin", title: "GitHub sign-in", blurb: "Sign in with GitHub.", keys: [
    { name: "GITHUB_CLIENT_ID", label: "Client ID", secret: false },
    { name: "GITHUB_CLIENT_SECRET", label: "Client secret", secret: true },
  ] },
  { id: "google_signin", title: "Google sign-in", blurb: "Sign in with Google.", keys: [
    { name: "GOOGLE_CLIENT_ID", label: "Client ID", secret: false },
    { name: "GOOGLE_CLIENT_SECRET", label: "Client secret", secret: true },
  ] },
];

export const instanceKeyGroupSpec = (id: string): InstanceKeyGroupSpec | null => INSTANCE_KEY_GROUP_SPECS.find((g) => g.id === id) ?? null;
export const instanceKeySpec = (name: string): InstanceKeySpec | null => {
  for (const g of INSTANCE_KEY_GROUP_SPECS) for (const k of g.keys) if (k.name === name) return k;
  return null;
};
export const isInstanceKeyName = (name: string): name is InstanceKeyName => (INSTANCE_KEY_NAMES as readonly string[]).includes(name);

/** Where a name's value comes from: the Worker (`env`, a secret or var that is set), this store (`stored`), a stored row
 *  that the current TROV_KEK (or TROV_KEK_PREVIOUS) cannot open (`unreadable`: it is not used; paste it again), or
 *  nowhere. A row is judged by whether it OPENS, never by its metadata. */
export type InstanceKeySource = "env" | "stored" | "unreadable" | "none";

export interface InstanceKeyDTO {
  name: InstanceKeyName;
  source: InstanceKeySource;
  /** The last 4 characters, when the store holds it and showing them is safe; "" otherwise. Never more. */
  hint: string;
  /** The stored row's, or null when the store has none (a value set in the Worker has no date here). */
  updated_at: string | null;
  updated_by: string | null;
  /** A stored key sealed under TROV_KEK_PREVIOUS: it works now, and stops when that secret is removed. Re-encrypt it. */
  rewrap: boolean;
}

/** Why this superadmin may not change keys here, or null when they may. */
export type InstanceKeysWriteBlock = "not_operator" | "sign_in_again";

export interface InstanceKeyGroupDTO {
  id: InstanceKeyGroup;
  keys: InstanceKeyDTO[];
}

export interface InstanceKeysDTO {
  /** TROV_KEK is set and usable: a key can be saved. False: nothing can be saved or read here (503 on a save). */
  available: boolean;
  groups: InstanceKeyGroupDTO[];
  /** `NOTIFICATIONS_MODE` as the Worker sets it, or null when it leaves it empty (a saved Resend key then sends). */
  mailModeVar: string | null;
  /** May the signed-in superadmin save, clear or re-encrypt? Only one matched by TROV_ADMINS (the operator list in the
   *  Worker's config), on a sign-in from the last INSTANCE_KEYS_FRESH_SIGNIN_MINUTES. Everyone else reads. */
  write: { allowed: boolean; blocked: InstanceKeysWriteBlock | null };
}

/** The longest value accepted (the App's .pem is the longest by far). */
export const INSTANCE_KEY_MAX_CHARS = 8192;
/** A secret's last 4 characters are shown only from this length on (the same rule as an org's stored secrets). */
export const INSTANCE_KEY_HINT_MIN_CHARS = 16;

const EMAIL = /^[^\s<>@",;:]+@[^\s<>@",;:]+\.[^\s<>@",;:]+$/;
const NO_SPACE = /^[^\s\u0000-\u001f\u007f]+$/;
const PEM = /^-----BEGIN (RSA )?PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END (RSA )?PRIVATE KEY-----$/;
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,98}[A-Za-z0-9])?$/;

/** A pasted value as it is stored: trimmed, and a .pem's line ends made `\n`. */
export function normalizeInstanceKey(name: InstanceKeyName, raw: string): string {
  const v = raw.replace(/\r\n?/g, "\n").trim();
  return name === "GITHUB_APP_PRIVATE_KEY" ? v.split("\n").map((l) => l.trim()).filter(Boolean).join("\n") : v;
}

/** Why a value (already normalized) is refused, or null. Fixed text naming the rule, never the value. */
export function instanceKeyProblem(name: InstanceKeyName, v: string): string | null {
  if (!v) return "is empty";
  if (v.length > INSTANCE_KEY_MAX_CHARS) return `is longer than ${INSTANCE_KEY_MAX_CHARS} characters`;
  if (name === "GITHUB_APP_PRIVATE_KEY") {
    return PEM.test(v) ? null : "is not a PEM private key (it starts with -----BEGIN RSA PRIVATE KEY-----)";
  }
  if (!NO_SPACE.test(v)) return "contains a space, a line break or a control character";
  if (v.length > 512) return "is longer than 512 characters";
  switch (name) {
    case "ANTHROPIC_API_KEY": return v.startsWith("sk-ant-") && v.length >= 20 ? null : "is not an Anthropic API key (it starts with sk-ant-)";
    case "RESEND_API_KEY": return v.startsWith("re_") && v.length >= 10 ? null : "is not a Resend API key (it starts with re_)";
    case "MAIL_FROM": return EMAIL.test(v) ? null : "is not an email address";
    case "GITHUB_APP_ID": return /^[1-9][0-9]{0,14}$/.test(v) ? null : "is not a number (the App ID on the App's settings page)";
    case "GITHUB_APP_SLUG": return SLUG.test(v) ? null : "is not an App slug (the name in https://github.com/apps/<slug>)";
    case "GITHUB_APP_WEBHOOK_SECRET": return v.length >= 16 ? null : "needs at least 16 characters";
    case "GOOGLE_CLIENT_ID": return v.endsWith(".apps.googleusercontent.com") ? null : "is not a Google client ID (it ends with .apps.googleusercontent.com)";
    case "GITHUB_CLIENT_ID": return v.length >= 8 ? null : "needs at least 8 characters";
    case "GITHUB_CLIENT_SECRET":
    case "GOOGLE_CLIENT_SECRET": return v.length >= 16 ? null : "needs at least 16 characters";
  }
}

/** The hint stored beside a value: a non-secret's last 4 characters, a secret's only from 16 characters on, never a .pem's. */
export function instanceKeyHint(name: InstanceKeyName, v: string): string {
  const spec = instanceKeySpec(name);
  if (!spec || spec.multiline) return "";
  if (spec.secret && v.length < INSTANCE_KEY_HINT_MIN_CHARS) return "";
  return v.length > 4 ? v.slice(-4) : "";
}
