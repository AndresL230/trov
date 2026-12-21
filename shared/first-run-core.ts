// What a self-hosted instance still needs before anyone can use it (SELF_HOSTING.md › First run): the first-run
// page the Worker serves at `/` and the sign-in routes while no sign-in provider is configured or a required secret
// is missing (src/first-run.ts), and the same steps on the app's signed-out card (web/src/render.ts
// `firstRunCard`). One builder, so the two never disagree.
//
// Names only: a secret is listed when it is MISSING, never with a value, and nothing here says which secrets ARE set
// beyond the sign-in providers that work. Zod-free and pure: the SPA imports it as values.

/** The config file a self-hosted instance's wrangler commands name (scripts/setup: `wrangler.self-host.toml`). */
export const SELF_HOST_CONFIG = "wrangler.self-host.toml";
/** The anchor of SELF_HOSTING.md's first-run section. */
export const FIRST_RUN_ANCHOR = "first-run";

export type FirstRunProvider = "github" | "google";

export interface FirstRunInput {
  /** The instance's origin, no trailing slash: `PUBLIC_ORIGIN`, else the request's own. */
  origin: string;
  /** Where the instance's source is (`TROV_SOURCE_REPO`, else upstream): the docs link is its SELF_HOSTING.md. */
  sourceRepo: string;
  /** No sign-in provider has both its client id and secret. */
  noSignIn: boolean;
  /** Required secrets that are missing, by name (`COOKIE_SECRET`). */
  required: readonly string[];
  /** Recommended secrets that are missing, by name (`TROV_KEK`). */
  recommended: readonly string[];
}

export interface FirstRunProviderStep {
  provider: FirstRunProvider;
  name: string;
  /** Where the OAuth client is created. */
  createUrl: string;
  /** What the provider calls the callback field. */
  callbackLabel: string;
  /** The exact callback URL to register for THIS instance. */
  callbackUrl: string;
  /** The two secrets, in order. */
  secrets: [string, string];
}

export interface FirstRunSecretStep { name: string; why: string; generate: string; required: boolean }

export interface FirstRunGuide {
  title: string;
  intro: string;
  /** Empty when a provider already works. */
  providers: FirstRunProviderStep[];
  secrets: FirstRunSecretStep[];
  /** `pnpm exec wrangler secret put <NAME> -c wrangler.self-host.toml`, one per secret to set, providers first. */
  commands: string[];
  /** The dashboard path for an instance without a local checkout (the Deploy button). */
  dashboard: string;
  /** SELF_HOSTING.md › First run on the instance's own repository. */
  docsUrl: string;
}

/** `wrangler secret put NAME` against the self-host config. */
export const secretPutCommand = (name: string): string => `pnpm exec wrangler secret put ${name} -c ${SELF_HOST_CONFIG}`;

/** SELF_HOSTING.md on `repo`: its `blob/main` page on GitHub (`-/blob/main` on GitLab), else the repository itself. */
export function selfHostingDocsUrl(repo: string): string {
  const base = repo.replace(/\/+$/, "");
  try {
    const host = new URL(base).hostname;
    if (host === "github.com") return `${base}/blob/main/SELF_HOSTING.md#${FIRST_RUN_ANCHOR}`;
    if (host === "gitlab.com") return `${base}/-/blob/main/SELF_HOSTING.md#${FIRST_RUN_ANCHOR}`;
  } catch { /* not a URL: link it as given */ }
  return base;
}

const PROVIDERS: Record<FirstRunProvider, Omit<FirstRunProviderStep, "callbackUrl">> = {
  github: {
    provider: "github", name: "GitHub", createUrl: "https://github.com/settings/applications/new",
    callbackLabel: "Authorization callback URL", secrets: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
  },
  google: {
    provider: "google", name: "Google", createUrl: "https://console.cloud.google.com/apis/credentials",
    callbackLabel: "Authorized redirect URI", secrets: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  },
};
const CALLBACK_PATH: Record<FirstRunProvider, string> = { github: "/auth/callback", google: "/auth/google/callback" };

const SECRETS: Record<string, Omit<FirstRunSecretStep, "required" | "name">> = {
  COOKIE_SECRET: { why: "Signs sessions and sign-in cookies. Nobody can sign in without it.", generate: "openssl rand -hex 32" },
  TROV_KEK: { why: "Encrypts the credentials organizations store (repository tokens, hosting keys). Save a copy: losing it loses them.", generate: "openssl rand -base64 32" },
};

/** Is there anything to set up? */
export const needsFirstRun = (i: Pick<FirstRunInput, "noSignIn" | "required">): boolean => i.noSignIn || i.required.length > 0;

/** The steps for what is missing, in the order to do them: required secrets, a sign-in provider, then the
 *  recommended secrets. */
export function firstRunGuide(i: FirstRunInput): FirstRunGuide {
  const origin = i.origin.replace(/\/+$/, "");
  const providers = i.noSignIn
    ? (["github", "google"] as const).map((p) => ({ ...PROVIDERS[p], callbackUrl: `${origin}${CALLBACK_PATH[p]}` }))
    : [];
  const secret = (name: string, required: boolean): FirstRunSecretStep =>
    ({ name, required, ...(SECRETS[name] ?? { why: "Required by this instance.", generate: "" }) });
  const secrets = [...i.required.map((n) => secret(n, true)), ...i.recommended.map((n) => secret(n, false))];
  const commands = [
    ...i.required.map(secretPutCommand),
    ...providers.flatMap((p) => p.secrets.map(secretPutCommand)),
    ...i.recommended.map(secretPutCommand),
  ];
  const what = [
    i.required.length ? `the ${i.required.join(" and ")} secret` : "",
    i.noSignIn ? "a sign-in provider" : "",
  ].filter(Boolean).join(" and ");
  return {
    title: "Finish setting up this Trov instance",
    intro: `This instance is running, but nobody can sign in yet: it needs ${what || "nothing more"}. Set ${i.required.length + (i.noSignIn ? 1 : 0) > 1 ? "them" : "it"} as Worker secrets, then reload this page.`,
    providers,
    secrets,
    commands,
    dashboard: "Or in the Cloudflare dashboard: Workers & Pages, this Worker, Settings, Variables and Secrets.",
    docsUrl: selfHostingDocsUrl(i.sourceRepo),
  };
}
