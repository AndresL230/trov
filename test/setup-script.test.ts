// scripts/setup (`pnpm run setup`, SELF_HOSTING.md): the pure parts (flags, the config file, reading wrangler's output)
// and the whole flow against a FAKE wrangler. Nothing here reaches Cloudflare.
import { describe, expect, it } from "vitest";
import EXAMPLE from "../wrangler.example.toml?raw";
import PROD from "../wrangler.toml?raw";
import {
  CLEAN_SEED_SQL, SELF_HOST_TOML, buildEnvFromToml, findD1Id, normalizeOrigin, parseArgs, parseD1CreateId, parseDeployUrl,
  parseProviders, parseWhoami, readTomlString, renderToml, runSetup, runUpgrade, setSandboxBinding, setTomlString,
  type CommandResult, type SetupDeps,
} from "../scripts/setup/core.mjs";

const DB_ID = "0b6c5f0e-1f2a-4c3d-9e8f-123456789abc";

describe("the example config", () => {
  it("names no account, no database id, no Stripe price and no sandbox binding", () => {
    expect(EXAMPLE).not.toMatch(/^account_id/m);
    expect(readTomlString(EXAMPLE, "database_id")).toBe("REPLACE_ME");
    expect(readTomlString(EXAMPLE, "PUBLIC_ORIGIN")).toBe("https://REPLACE_ME");
    expect(readTomlString(EXAMPLE, "STRIPE_PRICE_TEAM")).toBe("");
    expect(readTomlString(EXAMPLE, "NOTIFICATIONS_MODE")).toBe("local");
    expect(readTomlString(EXAMPLE, "TROV_SELF_HOSTED")).toBe("true");
    expect(EXAMPLE).not.toMatch(/^\[\[services\]\]/m);
    expect(EXAMPLE).toMatch(/^# \[\[services\]\]/m);
    expect(EXAMPLE).not.toMatch(/^\[previews|^\[env\./m);
  });
  it("keeps production's runtime settings: entry point, flags, assets and crons", () => {
    const line = (t: string, re: RegExp) => re.exec(t)?.[0];
    for (const re of [/^main = .*$/m, /^compatibility_date = .*$/m, /^compatibility_flags = .*$/m, /^run_worker_first = .*$/m, /^crons = .*$/m]) {
      expect(line(EXAMPLE, re), String(re)).toBe(line(PROD, re));
    }
  });
});

describe("parseArgs", () => {
  it("reads flags, both spellings", () => {
    const { command, opts, errors } = parseArgs(["--origin=https://trov.example.com/", "--sign-in", "both", "--admin", "octocat", "-y", "--free-plan"]);
    expect(errors).toEqual([]);
    expect(command).toBe("setup");
    expect(opts).toEqual({ origin: "https://trov.example.com/", signIn: "both", admin: "octocat", yes: true, freePlan: true });
  });
  it("takes `upgrade` as the command", () => {
    expect(parseArgs(["upgrade"]).command).toBe("upgrade");
    expect(parseArgs(["--", "upgrade"]).command).toBe("upgrade"); // what some pnpm versions pass for `pnpm run setup -- upgrade`
    expect(parseArgs(["-y", "upgrade"]).errors).toEqual(["unknown option upgrade"]); // the command comes first
  });
  it("refuses bad values, unknown flags and secrets on the command line", () => {
    const { errors } = parseArgs(["--origin", "http://trov.example.com", "--sign-in", "gitlab", "--name", "Trov!", "--github-client-secret", "x", "--what"]);
    expect(errors).toHaveLength(5);
    expect(errors.join("\n")).toMatch(/never on the command line/);
    expect(parseArgs(["--admin"]).errors).toEqual(["--admin needs a value"]);
    expect(parseArgs(["--signup-allow", "@acme.com, github-org:acme"]).errors).toEqual([]);
    expect(parseArgs(["--signup-allow", "acme.com"]).errors[0]).toMatch(/--signup-allow/);
  });
  it("normalizes origins and providers", () => {
    expect(normalizeOrigin("https://Trov.Example.com/")).toBe("https://trov.example.com");
    expect(normalizeOrigin("https://trov.example.com/app")).toBeNull();
    expect(normalizeOrigin("http://localhost:8787")).toBe("http://localhost:8787");
    expect(parseProviders("both")).toEqual(["github", "google"]);
    expect(parseProviders("google, github")).toEqual(["github", "google"]);
    expect(parseProviders("")).toBeNull();
  });
});

describe("renderToml", () => {
  it("fills the template and leaves the rest of it alone", () => {
    const out = renderToml(EXAMPLE, {
      name: "team-trov", accountId: "abc123", origin: "https://trov.example.com", dbName: "trov-selfhost", databaseId: DB_ID,
      bucket: "trov-selfhost-artifacts", selfHosted: true, admins: "octocat", signupAllow: "@example.com", cronBudget: "45",
    });
    expect(out).toMatch(/^name = "team-trov"\naccount_id = "abc123"$/m);
    expect(readTomlString(out, "database_id")).toBe(DB_ID);
    expect(readTomlString(out, "PUBLIC_ORIGIN")).toBe("https://trov.example.com");
    expect(readTomlString(out, "TROV_ADMINS")).toBe("octocat");
    expect(readTomlString(out, "TROV_SIGNUP_ALLOW")).toBe("@example.com");
    expect(readTomlString(out, "TROV_CRON_SUBREQUEST_BUDGET")).toBe("45");
    expect(out).toMatch(/^routes = \[\{ pattern = "trov\.example\.com", custom_domain = true \}\]$/m);
    expect(out.split("\n").filter((l) => !l.startsWith("#")).join("\n")).not.toContain("REPLACE_ME");
    // Every other line is the template's.
    const changed = out.split("\n").filter((l) => !EXAMPLE.split("\n").includes(l));
    expect(changed).toHaveLength(8); // name, account_id, routes, database_id and four vars
  });
  it("has no custom domain on a workers.dev origin, and keeps values it is not given", () => {
    const first = renderToml(EXAMPLE, { origin: "https://trov.me.workers.dev", databaseId: DB_ID, admins: "a@example.com" });
    expect(first).not.toMatch(/^routes/m);
    const again = renderToml(setTomlString(first, "MAIL_FROM", "trov@example.com"), { admins: "b@example.com" });
    expect(readTomlString(again, "MAIL_FROM")).toBe("trov@example.com");
    expect(readTomlString(again, "database_id")).toBe(DB_ID);
    expect(readTomlString(again, "TROV_ADMINS")).toBe("b@example.com");
  });
  it("escapes values and refuses a key the file does not have", () => {
    const out = setTomlString(EXAMPLE, "LEGAL_ENTITY", 'Acme "Labs" \\ Inc');
    expect(out).toContain('LEGAL_ENTITY = "Acme \\"Labs\\" \\\\ Inc"');
    expect(readTomlString(out, "LEGAL_ENTITY")).toBe('Acme "Labs" \\ Inc');
    expect(() => setTomlString(EXAMPLE, "NOPE", "x")).toThrow(/NOPE/);
  });
  it("turns the sandbox binding on and off", () => {
    const on = setSandboxBinding(EXAMPLE, true);
    expect(on).toMatch(/^\[\[services\]\]\nbinding = "SANDBOX"\nservice = "trov-sandbox"$/m);
    expect(setSandboxBinding(on, false)).toBe(EXAMPLE);
  });
  it("hands the web build the instance's settings", () => {
    const toml = renderToml(EXAMPLE, { origin: "https://trov.example.com", legalEntity: "Acme Inc." });
    expect(buildEnvFromToml(toml, ["google"])).toEqual({
      TROV_SELF_HOSTED: "true", TROV_PUBLIC_ORIGIN: "https://trov.example.com", TROV_SOURCE_REPO: "https://github.com/AndresL230/trov",
      TROV_LEGAL_ENTITY: "Acme Inc.", TROV_SIGN_IN: "google",
    });
    expect(buildEnvFromToml(EXAMPLE).TROV_PUBLIC_ORIGIN).toBeUndefined(); // a placeholder is never built in
  });
});

describe("reading wrangler", () => {
  it("finds ids, the deploy URL, the login", () => {
    expect(parseD1CreateId(`✅ Successfully created DB 'trov'\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "trov"\ndatabase_id = "${DB_ID}"`)).toBe(DB_ID);
    expect(parseD1CreateId(`{ "d1_databases": [{ "binding": "DB", "database_id": "${DB_ID}" }] }`)).toBe(DB_ID);
    expect(parseD1CreateId("nothing")).toBeNull();
    expect(findD1Id(JSON.stringify([{ uuid: "x", name: "other" }, { uuid: DB_ID, name: "trov" }]), "trov")).toBe(DB_ID);
    expect(findD1Id("not json", "trov")).toBeNull();
    expect(parseDeployUrl("Uploaded trov (3.2 sec)\nDeployed trov triggers (1.1 sec)\n  https://trov.acme-team.workers.dev\n")).toBe("https://trov.acme-team.workers.dev");
    expect(parseWhoami('{"loggedIn":false}')).toBeNull();
    expect(parseWhoami('{"loggedIn":true,"email":"a@b.c","accounts":[{"id":"1","name":"A"}]}')).toEqual({ email: "a@b.c", accounts: [{ id: "1", name: "A" }] });
  });
});

// ── the flow, against a fake wrangler ──────────────────────────────────────────

interface Fake {
  deps: SetupDeps;
  calls: { args: string[]; input?: string; env?: Record<string, string> }[];
  builds: Record<string, string>[];
  files: Map<string, string>;
  logs: string[];
  prompts: string[];
}

type Res = CommandResult;
interface FakeOpts {
  /** D1 databases already on the account. */
  dbs?: { name: string; uuid: string }[];
  /** R2 buckets already on the account. */
  buckets?: string[];
  /** The Worker exists (deployments list answers a list); its secrets are `secrets`. `workers`: only these names do. */
  worker?: boolean;
  workers?: string[];
  secrets?: string[];
  /** Overrides the answer of `secret list` (raw), of `deployments list`, of `r2 bucket info`. */
  secretList?: Res;
  deployments?: Res;
  bucketInfo?: Res;
  accounts?: { id: string; name: string }[];
  cleanSeed?: boolean;
  files?: Record<string, string>;
  env?: Record<string, string>;
  /** Answers for an interactive run, in order. A question with none left fails the test. */
  answers?: string[];
}

const ok = (stdout = ""): Res => ({ code: 0, stdout, stderr: "" });
const fail = (stderr: string): Res => ({ code: 1, stdout: "", stderr });
const NO_WORKER = fail("✘ [ERROR] A request to the Cloudflare API failed.\n  This Worker does not exist on your account. [code: 10007]");
const NO_BUCKET = fail("✘ [ERROR] A request to the Cloudflare API failed.\n  The specified bucket does not exist. [code: 10006]");

function fake(o: FakeOpts = {}): Fake {
  const files = new Map<string, string>([["wrangler.example.toml", EXAMPLE], ...Object.entries(o.files ?? {})]);
  if (o.cleanSeed) files.set(CLEAN_SEED_SQL, "-- clean");
  const calls: Fake["calls"] = [];
  const builds: Fake["builds"] = [];
  const logs: string[] = [];
  const prompts: string[] = [];
  const answers = [...(o.answers ?? [])];
  let dbs = [...(o.dbs ?? [])];
  const buckets = new Set(o.buckets ?? []);
  const workers = new Set(o.workers ?? []);
  let worker = Boolean(o.worker);
  const hasWorker = (args: string[]) => worker || workers.has(args[args.indexOf("--name") + 1] ?? "");
  const deps: SetupDeps = {
    async wrangler(args, opt = {}) {
      calls.push({ args, input: opt.input, env: opt.env });
      const [a, b] = args;
      if (a === "whoami") return ok(JSON.stringify({ loggedIn: true, email: "op@example.com", accounts: o.accounts ?? [{ id: "acct1", name: "Ops" }] }));
      if (a === "d1" && b === "list") return ok(JSON.stringify(dbs));
      if (a === "d1" && b === "create") { dbs = [...dbs, { uuid: DB_ID, name: args[2] }]; return ok(`database_id = "${DB_ID}"`); }
      if (a === "r2" && args[2] === "info") return o.bucketInfo ?? (buckets.has(args[3]) ? ok(JSON.stringify({ name: args[3], created: "t" })) : NO_BUCKET);
      if (a === "r2" && args[2] === "create") { buckets.add(args[3]); return ok(); }
      if (a === "deployments") return o.deployments ?? (hasWorker(args) ? ok(JSON.stringify([{ id: "d1", created_on: "t", versions: [] }])) : NO_WORKER);
      if (a === "secret" && b === "list") return o.secretList ?? (worker ? ok(JSON.stringify((o.secrets ?? []).map((name) => ({ name, type: "secret_text" })))) : NO_WORKER);
      if (a === "deploy") {
        worker = true;
        const i = args.indexOf("--secrets-file");
        if (i >= 0) calls[calls.length - 1].input = files.get(args[i + 1]);
        return ok("Uploaded trov-selfhost\n  https://trov-selfhost.ops-team.workers.dev\nCurrent Version ID: 1");
      }
      return ok();
    },
    async run(_cmd, _args, opt = {}) { builds.push(opt.env ?? {}); return ok(); },
    async prompt(q) {
      prompts.push(q);
      if (!answers.length) throw new Error(`unexpected question: ${q}`);
      return answers.shift() as string;
    },
    readFile: (p) => files.get(p) ?? null,
    writeFile: (p, t) => { files.set(p, t); },
    removeFile: (p) => { files.delete(p); },
    exists: (p) => files.has(p),
    random: (n, enc) => `${enc}-${n}`,
    env: o.env ?? {},
    log: (l) => { logs.push(l); },
  };
  return { deps, calls, builds, files, logs, prompts };
}

const cmd = (f: Fake) => f.calls.map((c) => c.args.filter((x) => x !== "-c" && x !== SELF_HOST_TOML).join(" "));
const changed = (f: Fake) => cmd(f).filter((c) => /^(d1 create|d1 migrations|d1 execute|r2 bucket create|deploy( |$)|secret (bulk|put))/.test(c));
const ORIGIN = "https://trov-selfhost.ops-team.workers.dev";
/** The config a finished setup of the default instance leaves behind. */
const FINISHED = renderToml(EXAMPLE, { origin: "https://trov.example.com", databaseId: DB_ID, admins: "octocat", accountId: "acct1" });

describe("runSetup", () => {
  it("a new instance on workers.dev: looks, creates, migrates, cleans, deploys twice, stores sign-in", async () => {
    const f = fake({ cleanSeed: true, env: { GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" } });
    const r = await runSetup({ yes: true, signIn: "github", admin: "octocat" }, f.deps);
    expect(cmd(f)).toEqual([
      "whoami --json",
      "d1 list --json",
      "r2 bucket info trov-selfhost-artifacts --json",
      "deployments list --json --name trov-selfhost",
      "d1 create trov-selfhost --binding DB",
      "r2 bucket create trov-selfhost-artifacts",
      "d1 migrations apply DB --remote",
      `d1 execute DB --remote --file ${CLEAN_SEED_SQL}`,
      "deploy --secrets-file .self-host-secrets.json",
      "deploy",
      "secret bulk",
    ]);
    // Every wrangler call reads the self-host config, never wrangler.toml, and names the account.
    for (const c of f.calls.slice(1)) {
      expect(c.args.slice(-2)).toEqual(["-c", SELF_HOST_TOML]);
      expect(c.env?.CLOUDFLARE_ACCOUNT_ID).toBe("acct1");
    }
    expect(JSON.parse(f.calls[8].input ?? "{}")).toEqual({ COOKIE_SECRET: "hex-32", TROV_KEK: "base64-32" });
    expect(f.files.has(".self-host-secrets.json")).toBe(false);
    expect(JSON.parse(f.calls[10].input ?? "{}")).toEqual({ GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" });
    const toml = f.files.get(SELF_HOST_TOML) ?? "";
    expect(toml).toMatch(/^name = "trov-selfhost"$/m);
    expect(readTomlString(toml, "database_name")).toBe("trov-selfhost");
    expect(readTomlString(toml, "bucket_name")).toBe("trov-selfhost-artifacts");
    expect(readTomlString(toml, "PUBLIC_ORIGIN")).toBe(ORIGIN);
    expect(readTomlString(toml, "database_id")).toBe(DB_ID);
    expect(readTomlString(toml, "TROV_ADMINS")).toBe("octocat");
    expect(toml).toMatch(/^account_id = "acct1"$/m);
    // The first build knew no origin; the second builds it in.
    expect(f.builds.map((b) => b.TROV_PUBLIC_ORIGIN)).toEqual([undefined, ORIGIN]);
    expect(f.builds[1]).toMatchObject({ TROV_SELF_HOSTED: "true", TROV_SIGN_IN: "github" });
    expect(r).toMatchObject({ origin: ORIGIN, createdDb: true, generated: ["COOKIE_SECRET", "TROV_KEK"], todo: [] });
    const out = f.logs.join("\n");
    expect(out).toContain(`${ORIGIN}/auth/callback`);
    expect(out).toContain("TROV_KEK=base64-32");
    expect(out).toMatch(/account +Ops \(acct1\)\n.*worker +trov-selfhost \(new\)\n.*database +trov-selfhost \(new\)\n.*bucket +trov-selfhost-artifacts \(new\)/);
  });

  it("derives every name from --name", async () => {
    const f = fake();
    await runSetup({ yes: true, name: "acme-trov", signIn: "github", origin: "https://trov.example.com", skipOauth: true }, f.deps);
    expect(cmd(f)).toContain("d1 create acme-trov --binding DB");
    expect(cmd(f)).toContain("r2 bucket create acme-trov-artifacts");
    expect(cmd(f)).toContain("deployments list --json --name acme-trov");
    expect(f.files.get(SELF_HOST_TOML)).toMatch(/^name = "acme-trov"$/m);
  });

  it("a re-run: reuses its own database, bucket and Worker, skips the clean seed, never replaces a secret", async () => {
    const f = fake({
      dbs: [{ uuid: DB_ID, name: "trov-selfhost" }], buckets: ["trov-selfhost-artifacts"], worker: true, cleanSeed: true,
      secrets: ["COOKIE_SECRET", "TROV_KEK", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"], files: { [SELF_HOST_TOML]: FINISHED },
    });
    const r = await runSetup({ yes: true, signIn: "github", admin: "octocat" }, f.deps);
    expect(cmd(f)).not.toContain("d1 create trov-selfhost --binding DB");
    expect(cmd(f).some((c) => c.startsWith("r2 bucket create"))).toBe(false);
    expect(cmd(f).some((c) => c.includes("execute"))).toBe(false);
    expect(cmd(f)).toContain("secret list --format json");
    expect(cmd(f).filter((c) => /^deploy( |$)/.test(c))).toEqual(["deploy"]); // one deploy, no secrets file
    expect(cmd(f)).not.toContain("secret bulk");
    expect(r).toMatchObject({ origin: "https://trov.example.com", createdDb: false, generated: [], todo: [] });
    expect(f.files.get(SELF_HOST_TOML)).toMatch(/^routes = \[\{ pattern = "trov\.example\.com"/m);
  });

  it("stops rather than guess when the Worker's secrets cannot be read", async () => {
    const f = fake({ worker: true, secretList: fail("Authentication error [code: 10000]") });
    await expect(runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com", useExisting: true }, f.deps)).rejects.toThrow(/changed none/);
    expect(changed(f)).toEqual([]);
  });

  it("without sign-in credentials, says which secrets are left to set", async () => {
    const f = fake();
    const r = await runSetup({ yes: true, signIn: "both", origin: "https://trov.example.com" }, f.deps);
    expect(r.todo).toEqual(["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    expect(r.generated).toEqual(["COOKIE_SECRET", "TROV_KEK"]);
    expect(f.logs.join("\n")).toContain("https://trov.example.com/auth/google/callback");
    expect(f.builds).toHaveLength(1);
  });

  it("refuses when wrangler is not logged in", async () => {
    const f = fake();
    f.deps.wrangler = async () => ({ code: 1, stdout: '{"loggedIn":false}', stderr: "" });
    await expect(runSetup({ yes: true }, f.deps)).rejects.toThrow(/wrangler login/);
  });

  it("asks, shows the summary and waits for a yes in an interactive run", async () => {
    const f = fake({ answers: ["", "", "github", "octocat", "", "y"] }); // name, origin, sign-in, admin, sign-up, go ahead
    const r = await runSetup({ skipOauth: true }, f.deps);
    expect(f.prompts[0]).toMatch(/^Instance name/);
    expect(f.prompts.at(-1)).toBe("Go ahead? (y/N)");
    expect(r.createdDb).toBe(true);
    const n = fake({ answers: ["", "", "github", "octocat", "", "n"] });
    await expect(runSetup({ skipOauth: true }, n.deps)).rejects.toThrow(/Nothing was created or deployed/);
    expect(changed(n)).toEqual([]);
  });
});

describe("runUpgrade", () => {
  it("migrates, builds and deploys from the existing config, touching no secret", async () => {
    const existing = renderToml(EXAMPLE, { origin: "https://trov.example.com", databaseId: DB_ID });
    const f = fake({ worker: true, secrets: ["COOKIE_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], files: { [SELF_HOST_TOML]: existing } });
    await runUpgrade({}, f.deps);
    expect(cmd(f)).toEqual(["secret list --format json", "d1 migrations apply DB --remote", "deploy"]);
    expect(f.builds[0]).toMatchObject({ TROV_PUBLIC_ORIGIN: "https://trov.example.com", TROV_SIGN_IN: "google" });
  });
});

