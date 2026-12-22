// Type surface for core.mjs so test/setup-script.test.ts type-checks under tsconfig.worker.json without allowJs.
export const SELF_HOST_TOML: string;
export const EXAMPLE_TOML: string;
export const CLEAN_SEED_SQL: string;
export const DEFAULT_SOURCE_REPO: string;
export const FREE_PLAN_CRON_BUDGET: string;
export const PLACEHOLDER: string;
export const USAGE: string;
export const DEFAULT_INSTANCE: string;
export const RESERVED: { readonly worker: readonly string[]; readonly database: readonly string[]; readonly bucket: readonly string[]; readonly databaseId: readonly string[] };
export const SHARING: readonly { readonly key: string; readonly opt: "shareInstance" | "shareReports"; readonly short: string; readonly question: string; readonly sends: string }[];
export function instanceNames(instance: string): { name: string; dbName: string; bucket: string };
export function reservedNameErrors(n: { name?: string; dbName?: string; bucket?: string }): string[];

export interface SetupOptions {
  name?: string; origin?: string; signIn?: string; admin?: string; signupAllow?: string; accountId?: string;
  dbName?: string; bucket?: string; location?: string; sourceRepo?: string; legalEntity?: string;
  githubClientId?: string; googleClientId?: string;
  shareInstance?: boolean; shareReports?: boolean;
  freePlan?: boolean; skipOauth?: boolean; useExisting?: boolean; yes?: boolean; help?: boolean;
}
export function parseArgs(argv: string[]): { command: "setup" | "upgrade"; opts: SetupOptions; errors: string[] };
export function isWorkerName(s: string): boolean;
export function isSignupAllow(s: string): boolean;
export function isAdminList(s: string): boolean;
export function adminLogin(entry: string): string | null;
export function resolveAdmins(raw: string, fetchImpl: typeof fetch): Promise<{ value: string; resolved: { login: string; id: string }[]; errors: string[] }>;
export function parseProviders(s: string): ("github" | "google")[] | null;
export function normalizeOrigin(s: string): string | null;
export function isWorkersDev(origin: string): boolean;

export function tomlString(v: string): string;
export function readTomlString(text: string, key: string): string | null;
export function setTomlString(text: string, key: string, value: string): string;
export function hasVar(text: string, key: string): boolean;
export function varIsTrue(text: string, key: string): boolean;
export function setVar(text: string, key: string, value: string): string;
export function setTopLevelString(text: string, key: string, value: string): string;
export function setCustomDomain(text: string, host: string | null): string;
export function setSandboxBinding(text: string, on: boolean): string;
export interface TomlValues {
  name?: string; accountId?: string; origin?: string; dbName?: string; databaseId?: string; bucket?: string;
  selfHosted?: boolean; admins?: string; signupAllow?: string; sourceRepo?: string; legalEntity?: string;
  cronBudget?: string; sandbox?: boolean; shareInstance?: boolean; shareReports?: boolean;
}
export function renderToml(base: string, v: TomlValues): string;
export function buildEnvFromToml(text: string, signIn?: string[]): Record<string, string>;

export function parseD1CreateId(out: string): string | null;
export function findD1Id(json: string, name: string): string | null;
export function parseD1List(json: string): { name: string; id: string | null }[] | null;
export function parseDeployUrl(out: string): string | null;
export function parseSecretNames(json: string): string[] | null;
export function parseWhoami(json: string): { email: string | null; accounts: { id: string; name: string }[] } | null;
export function callbackUrls(origin: string): { github: string; google: string };

export class SetupError extends Error {}

export interface CommandResult { code: number; stdout: string; stderr: string }
export function wranglerErrorCode(r: CommandResult): number | null;
export const WORKER_NOT_FOUND: number;
export const BUCKET_NOT_FOUND: number;
export function workerExists(r: CommandResult): boolean | null;
export function bucketExists(r: CommandResult, name: string): boolean | null;
export interface SetupDeps {
  wrangler(args: string[], o?: { input?: string; env?: Record<string, string> }): Promise<CommandResult>;
  run(cmd: string, args: string[], o?: { env?: Record<string, string> }): Promise<CommandResult>;
  prompt(question: string, o?: { default?: string; secret?: boolean }): Promise<string>;
  readFile(path: string): string | null;
  writeFile(path: string, text: string, o?: { mode?: number }): void;
  removeFile(path: string): void;
  exists(path: string): boolean;
  random(bytes: number, encoding: "hex" | "base64"): string;
  env: Record<string, string | undefined>;
  /** GitHub's public API only (a TROV_ADMINS login → its account id). Absent: the global fetch. */
  fetch?: typeof fetch;
  log(line: string): void;
}
export interface SetupResult {
  origin: string; databaseId: string; createdDb: boolean; generated: string[]; oauthSet: string[]; todo: string[];
}
export function runSetup(opts: SetupOptions, deps: SetupDeps): Promise<SetupResult>;
export function runUpgrade(opts: SetupOptions, deps: SetupDeps): Promise<void>;
