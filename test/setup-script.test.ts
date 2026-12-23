// scripts/setup (`pnpm run setup`, SELF_HOSTING.md): the pure parts (flags, the config file, reading wrangler's output)
// and the whole flow against a FAKE wrangler. Nothing here reaches Cloudflare.
import { describe, expect, it } from "vitest";
import EXAMPLE from "../wrangler.example.toml?raw";
import PROD from "../wrangler.trov-dev.toml?raw";
import {
  DEFAULT_INSTANCE, RESERVED, SELF_HOST_TOML, USAGE, buildEnvFromToml, findD1Id, instanceNames, normalizeOrigin, parseArgs,
  parseD1CreateId, parseDeployUrl, parseProviders, parseSecretNames, parseWhoami, readTomlString, renderToml, reservedNameErrors,
  SHARING, hasVar, runSetup, runUpgrade, setSandboxBinding, setVar, varIsTrue, setTomlString, resolveAdmins, isAdminList,
  type CommandResult, type SetupDeps,
} from "../scripts/setup/core.mjs";

const DB_ID = "0b6c5f0e-1f2a-4c3d-9e8f-123456789abc";

describe("the example config", () => {
  it("names no account, no database id, no Stripe price and no sandbox binding", () => {
    expect(EXAMPLE).not.toMatch(/^account_id/m);
    expect(readTomlString(EXAMPLE, "database_id")).toBe("REPLACE_ME");
    expect(readTomlString(EXAMPLE, "PUBLIC_ORIGIN")).toBe("https://REPLACE_ME");
    expect(readTomlString(EXAMPLE, "STRIPE_PRICE_TEAM")).toBe("");
    // Empty reads as "local" (no mail is sent) until a Resend key is saved in Platform › Instance › Keys.
    expect(readTomlString(EXAMPLE, "NOTIFICATIONS_MODE")).toBe("");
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
  /** GitHub logins looked up (TROV_ADMINS). */
  lookups: string[];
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
  files?: Record<string, string>;
  env?: Record<string, string>;
  /** Answers for an interactive run, in order. A question with none left fails the test. */
  answers?: string[];
  /** GitHub's public users API: login (lowercased) → account; "down" makes every lookup a network failure.
   *  Default: octocat is 583231. */
  github?: Record<string, { id: number; type?: string }> | "down";
}
const GITHUB_USERS: Record<string, { id: number; type?: string }> = { octocat: { id: 583231 } };
/** A fake of GET https://api.github.com/users/<login>; `asked` records each login looked up. */
function githubUsers(users: Record<string, { id: number; type?: string }> | "down" = GITHUB_USERS, asked: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const m = /^https:\/\/api\.github\.com\/users\/([^/]+)$/.exec(url);
    if (!m) throw new Error(`unexpected fetch ${url}`);
    asked.push(decodeURIComponent(m[1]));
    if (users === "down") throw new TypeError("getaddrinfo ENOTFOUND api.github.com");
    const u = users[decodeURIComponent(m[1]).toLowerCase()];
    return u ? new Response(JSON.stringify({ login: decodeURIComponent(m[1]), id: u.id, type: u.type ?? "User" }), { status: 200 }) : new Response("{}", { status: 404 });
  }) as typeof fetch;
}

const ok = (stdout = ""): Res => ({ code: 0, stdout, stderr: "" });
const fail = (stderr: string): Res => ({ code: 1, stdout: "", stderr });
const NO_WORKER = fail("✘ [ERROR] A request to the Cloudflare API failed.\n  This Worker does not exist on your account. [code: 10007]");
const NO_BUCKET = fail("✘ [ERROR] A request to the Cloudflare API failed.\n  The specified bucket does not exist. [code: 10006]");

function fake(o: FakeOpts = {}): Fake {
  const files = new Map<string, string>([["wrangler.example.toml", EXAMPLE], ...Object.entries(o.files ?? {})]);
  const calls: Fake["calls"] = [];
  const builds: Fake["builds"] = [];
  const logs: string[] = [];
  const prompts: string[] = [];
  const lookups: string[] = [];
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
    fetch: githubUsers(o.github, lookups),
    log: (l) => { logs.push(l); },
  };
  return { deps, calls, builds, files, logs, prompts, lookups };
}

const cmd = (f: Fake) => f.calls.map((c) => c.args.filter((x) => x !== "-c" && x !== SELF_HOST_TOML).join(" "));
const changed = (f: Fake) => cmd(f).filter((c) => /^(d1 create|d1 migrations|d1 execute|r2 bucket create|deploy( |$)|secret (bulk|put))/.test(c));
const ORIGIN = "https://trov-selfhost.ops-team.workers.dev";
/** The config a finished setup of the default instance leaves behind. */
const FINISHED = renderToml(EXAMPLE, { origin: "https://trov.example.com", databaseId: DB_ID, admins: "octocat", accountId: "acct1" });

describe("runSetup", () => {
  it("a new instance on workers.dev: looks, creates, migrates, deploys twice, stores sign-in", async () => {
    const f = fake({ env: { GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" } });
    const r = await runSetup({ yes: true, signIn: "github", admin: "octocat" }, f.deps);
    expect(cmd(f)).toEqual([
      "whoami --json",
      "d1 list --json",
      "r2 bucket info trov-selfhost-artifacts --json",
      "deployments list --json --name trov-selfhost",
      "d1 create trov-selfhost --binding DB",
      "r2 bucket create trov-selfhost-artifacts",
      "d1 migrations apply DB --remote",
      "deploy --secrets-file .self-host-secrets.json",
      "deploy",
      "secret bulk",
    ]);
    // Every wrangler call reads the self-host config, never wrangler.toml, and names the account.
    for (const c of f.calls.slice(1)) {
      expect(c.args.slice(-2)).toEqual(["-c", SELF_HOST_TOML]);
      expect(c.env?.CLOUDFLARE_ACCOUNT_ID).toBe("acct1");
    }
    expect(JSON.parse(f.calls[7].input ?? "{}")).toEqual({ COOKIE_SECRET: "hex-32", TROV_KEK: "base64-32" });
    expect(f.files.has(".self-host-secrets.json")).toBe(false);
    expect(JSON.parse(f.calls[9].input ?? "{}")).toEqual({ GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" });
    const toml = f.files.get(SELF_HOST_TOML) ?? "";
    expect(toml).toMatch(/^name = "trov-selfhost"$/m);
    expect(readTomlString(toml, "database_name")).toBe("trov-selfhost");
    expect(readTomlString(toml, "bucket_name")).toBe("trov-selfhost-artifacts");
    expect(readTomlString(toml, "PUBLIC_ORIGIN")).toBe(ORIGIN);
    expect(readTomlString(toml, "database_id")).toBe(DB_ID);
    // The login was looked up once and stored as its account id, which cannot change hands.
    expect(readTomlString(toml, "TROV_ADMINS")).toBe("github:583231");
    expect(f.lookups).toEqual(["octocat"]);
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

  it("a re-run: reuses its own database, bucket and Worker, runs nothing on it but the migrations, never replaces a secret", async () => {
    const f = fake({
      dbs: [{ uuid: DB_ID, name: "trov-selfhost" }], buckets: ["trov-selfhost-artifacts"], worker: true,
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

  it("another instance name takes neither the old instance's address nor its custom domain", async () => {
    const f = fake({ files: { [SELF_HOST_TOML]: FINISHED } });
    const r = await runSetup({ yes: true, name: "acme-trov", signIn: "github", admin: "octocat", skipOauth: true }, f.deps);
    expect(r.origin).toBe(ORIGIN); // what the fake's deploy printed, not https://trov.example.com
    const toml = f.files.get(SELF_HOST_TOML) ?? "";
    expect(toml).toMatch(/^# routes = /m);
    expect(toml).not.toMatch(/^PUBLIC_ORIGIN = "https:\/\/trov\.example\.com"/m);
    expect(f.builds[0].TROV_PUBLIC_ORIGIN).toBeUndefined();
  });

  it("shows a new TROV_KEK before the deploy that stores it, so a run that stops later has not lost it", async () => {
    const f = fake();
    const wrangler = f.deps.wrangler;
    let deploys = 0;
    f.deps.wrangler = async (args, opt) => (args[0] === "deploy" && ++deploys === 2 ? fail("no") : wrangler(args, opt));
    await expect(runSetup({ yes: true, signIn: "github" }, f.deps)).rejects.toThrow(/The deploy failed/);
    expect(f.logs.join("\n")).toContain("TROV_KEK=base64-32");
  });

  it("a refused answer keeps the default for the next try", async () => {
    const f = fake({ answers: ["trov", "", "", "nope", "", "octocat", "", "", "", "n"] });
    await expect(runSetup({}, f.deps)).rejects.toThrow(/Nothing was created or deployed/);
    expect(f.files.get(SELF_HOST_TOML)).toMatch(/^name = "trov-selfhost"$/m);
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
    const f = fake({ answers: ["", "", "github", "octocat", "", "", "", "y"] }); // name, origin, sign-in, admin, sign-up, the two sharing questions, go ahead
    const r = await runSetup({ skipOauth: true }, f.deps);
    expect(f.prompts[0]).toMatch(/^Instance name/);
    expect(f.prompts.at(-1)).toBe("Go ahead? (y/N)");
    expect(r.createdDb).toBe(true);
    const n = fake({ answers: ["", "", "github", "octocat", "", "", "", "n"] });
    await expect(runSetup({ skipOauth: true }, n.deps)).rejects.toThrow(/Nothing was created or deployed/);
    expect(changed(n)).toEqual([]);
  });
});

describe("what this copy tells trov.dev (TROV_SHARE_INSTANCE, TROV_SHARE_REPORTS)", () => {
  const [INSTANCE, REPORTS] = SHARING;
  /** A config from before the two vars existed. */
  const OLD = FINISHED.split("\n").filter((l) => !/TROV_SHARE_/.test(l)).join("\n");
  const RUNNING: FakeOpts = {
    dbs: [{ uuid: DB_ID, name: "trov-selfhost" }], buckets: ["trov-selfhost-artifacts"], worker: true,
    secrets: ["COOKIE_SECRET", "TROV_KEK", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
  };
  const saved = (f: Fake) => { const t = f.files.get(SELF_HOST_TOML) ?? ""; return SHARING.map((s) => readTomlString(t, s.key)); };
  const FIRST = ["", "", "github", "octocat", ""]; // name, origin, sign-in, admin, sign-up
  const RERUN = ["", "", "github", ""]; // name, origin, sign-in, admin

  it("are off in the template, and each question comes under everything it would send", () => {
    expect(SHARING.map((s) => readTomlString(EXAMPLE, s.key))).toEqual(["", ""]);
    for (const w of ["random id", "version", "Nothing else"]) expect(INSTANCE.sends).toContain(w);
    for (const w of ["kind", "subject", "message", "version", "random id", "SUPPORT_NOTIFY_EMAIL, else MAIL_FROM", "Never the name, email, organization, screen or browser", "Questions are never copied"]) expect(REPORTS.sends).toContain(w);
    for (const s of SHARING) expect(s.question + s.sends + s.short).not.toContain("\u2014");
  });

  it("a first setup asks both, one at a time; Enter is no, y is yes", async () => {
    const no = fake({ answers: [...FIRST, "", "", "y"] });
    await runSetup({ skipOauth: true }, no.deps);
    expect(no.prompts.slice(5, 7)).toEqual(SHARING.map((s) => `${s.question} (y/N)`));
    for (const s of SHARING) expect(no.logs).toContain(s.sends);
    expect(saved(no)).toEqual(["", ""]);
    expect(no.logs).toContain("  sharing   nothing is sent to trov.dev");

    const one = fake({ answers: [...FIRST, "n", "y", "y"] });
    await runSetup({ skipOauth: true }, one.deps);
    expect(saved(one)).toEqual(["", "true"]);
    expect(one.logs).toContain("  sharing   tells trov.dev bug reports and feature requests");
  });

  it("--yes asks nothing and means no, unless a flag says yes; a flag answers its own question only", async () => {
    const quiet = fake();
    await runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com", skipOauth: true }, quiet.deps);
    expect(saved(quiet)).toEqual(["", ""]);
    const parsed = parseArgs(["-y", "--share-instance", "--share-reports"]);
    expect(parsed).toMatchObject({ errors: [], opts: { yes: true, shareInstance: true, shareReports: true } });
    const both = fake();
    await runSetup({ ...parsed.opts, signIn: "github", origin: "https://trov.example.com", skipOauth: true }, both.deps);
    expect(saved(both)).toEqual(["true", "true"]);
    const half = fake({ answers: [...FIRST, "", "y"] });
    await runSetup({ skipOauth: true, shareInstance: true }, half.deps);
    expect(half.prompts.filter((q) => SHARING.some((s) => q.startsWith(s.question)))).toEqual([`${REPORTS.question} (y/N)`]);
    expect(saved(half)).toEqual(["true", ""]);
    expect(parseArgs(["--share-instance=yes"]).errors).toEqual(["--share-instance takes no value"]);
    for (const flag of ["--share-instance", "--share-reports"]) expect(USAGE).toContain(`  ${flag} `);
  });

  it("a re-run asks only when the config has no line yet, and never changes one that is there", async () => {
    const old = fake({ ...RUNNING, files: { [SELF_HOST_TOML]: OLD }, answers: [...RERUN, "y", "", "y"] });
    await runSetup({ skipOauth: true }, old.deps);
    expect(saved(old)).toEqual(["true", ""]);

    const kept = fake({ ...RUNNING, files: { [SELF_HOST_TOML]: setVar(FINISHED, REPORTS.key, "true") }, answers: [...RERUN, "y"] });
    await runSetup({ skipOauth: true }, kept.deps);
    expect(saved(kept)).toEqual(["", "true"]);
    const yes = fake({ ...RUNNING, files: { [SELF_HOST_TOML]: setVar(FINISHED, INSTANCE.key, "true") } });
    await runSetup({ yes: true, signIn: "github", skipOauth: true }, yes.deps);
    expect(saved(yes)).toEqual(["true", ""]);
    const silent = fake({ ...RUNNING, files: { [SELF_HOST_TOML]: OLD } });
    await runSetup({ yes: true, signIn: "github", skipOauth: true }, silent.deps);
    expect(saved(silent)).toEqual(["", ""]);
  });

  it("an upgrade works from a config without the lines, asks nothing and adds nothing", async () => {
    const f = fake({ worker: true, secrets: ["COOKIE_SECRET"], files: { [SELF_HOST_TOML]: OLD } });
    await runUpgrade({}, f.deps);
    expect(cmd(f)).toContain("deploy");
    expect(f.prompts).toEqual([]);
    expect(f.files.get(SELF_HOST_TOML)).not.toContain("TROV_SHARE_");
  });

  it("setVar adds a missing line inside [vars], and never writes a key twice", () => {
    expect(OLD).not.toContain("TROV_SHARE_");
    expect(() => setTomlString(OLD, INSTANCE.key, "true")).toThrow(/not in the config file/);
    const added = setVar(OLD, INSTANCE.key, "true");
    expect(added).toContain(`[vars]\n${INSTANCE.key} = "true"\n`);
    expect(added.replace(`\n${INSTANCE.key} = "true"`, "")).toBe(OLD); // nothing else moved
    expect(setVar(added, INSTANCE.key, "")).toContain(`${INSTANCE.key} = ""`);
    // A line written another way is rewritten in place, not repeated.
    for (const line of [`${INSTANCE.key} = "true" # we agreed`, `  ${INSTANCE.key}='true'`, `"${INSTANCE.key}" = true`]) {
      const t = `name = "x"\n[vars]\nA = "1"\n${line}\n\n[triggers]\ncrons = []\n`;
      expect(hasVar(t, INSTANCE.key), line).toBe(true);
      expect(varIsTrue(t, INSTANCE.key), line).toBe(true);
      const off = setVar(t, INSTANCE.key, "");
      expect(off.split(INSTANCE.key), line).toHaveLength(2);
      expect(varIsTrue(off, INSTANCE.key), line).toBe(false);
    }
    // A comment is not a line, another table's line is not this one's, and Windows line endings stay.
    const other = `[vars]\r\n# ${INSTANCE.key} = "true"\r\n[env.preview.vars]\r\n${INSTANCE.key} = "true"\r\n`;
    expect(hasVar(other, INSTANCE.key)).toBe(false);
    expect(setVar(other, INSTANCE.key, "")).toBe(other.replace("[vars]\r\n#", `[vars]\r\n${INSTANCE.key} = ""\r\n#`));
    expect(() => setVar(`name = "x"\n`, INSTANCE.key, "true")).toThrow(/\[vars\] is not in the config file/);
  });
});

describe("TROV_ADMINS: a GitHub login becomes github:<id>", () => {
  it("isAdminList / --admin take emails, logins, github:<id> and google:<sub>, nothing else", () => {
    expect(isAdminList("octocat, @Octo-Cat, ops@example.com, github:583231, google:1098765")).toBe(true);
    expect(isAdminList("")).toBe(true);
    for (const bad of ["github:abc", "-octo", "octo cat", "a@b", "google:"]) expect([bad, isAdminList(bad)]).toEqual([bad, false]);
    expect(parseArgs(["--admin", "github:abc"]).errors).toEqual([expect.stringMatching(/^--admin takes/)]);
  });
  it("resolveAdmins converts each login, keeps the rest as written, and names what failed", async () => {
    const asked: string[] = [];
    const f = githubUsers({ octocat: { id: 583231 }, "acme-inc": { id: 9, type: "Organization" } }, asked);
    expect(await resolveAdmins("@OctoCat, ops@example.com, github:1, google:g1", f)).toEqual({
      value: "github:583231,ops@example.com,github:1,google:g1", resolved: [{ login: "OctoCat", id: "583231" }], errors: [],
    });
    expect(asked).toEqual(["OctoCat"]); // only the login was looked up
    const r = await resolveAdmins("ghost-user, acme-inc", f);
    expect(r.errors).toEqual(["GitHub has no user called ghost-user", "acme-inc is a GitHub organization, not a person"]);
    expect((await resolveAdmins("octocat", githubUsers("down"))).errors[0]).toMatch(/^could not reach GitHub to look up octocat/);
  });
  it("--yes with a login GitHub does not know stops before anything is created", async () => {
    const f = fake({ github: {} });
    await expect(runSetup({ yes: true, signIn: "github", admin: "ghost-user", origin: "https://trov.example.com" }, f.deps)).rejects.toThrow(/GitHub has no user called ghost-user[\s\S]*Nothing was created or deployed/);
    expect(changed(f)).toEqual([]);
    expect(f.files.has(SELF_HOST_TOML)).toBe(false);
  });
  it("GitHub unreachable with --yes: the same stop; an email needs no lookup at all", async () => {
    const down = fake({ github: "down" });
    await expect(runSetup({ yes: true, signIn: "github", admin: "octocat", origin: "https://trov.example.com" }, down.deps)).rejects.toThrow(/could not reach GitHub/);
    expect(changed(down)).toEqual([]);
    const mail = fake({ github: "down" });
    await runSetup({ yes: true, signIn: "github", admin: "ops@example.com", origin: "https://trov.example.com", skipOauth: true }, mail.deps);
    expect(readTomlString(mail.files.get(SELF_HOST_TOML) ?? "", "TROV_ADMINS")).toBe("ops@example.com");
    expect(mail.lookups).toEqual([]);
  });
  it("an interactive run asks again after a failed lookup", async () => {
    const f = fake({ github: { octocat: { id: 583231 } }, answers: ["", "", "github", "octocta", "octocat", "", "", "", "y"] });
    await runSetup({ skipOauth: true }, f.deps);
    expect(f.logs).toContain("GitHub has no user called octocta");
    expect(readTomlString(f.files.get(SELF_HOST_TOML) ?? "", "TROV_ADMINS")).toBe("github:583231");
  });
  it("upgrade converts a login left in an older config, and carries on (unchanged) when it cannot", async () => {
    const old = renderToml(EXAMPLE, { origin: "https://trov.example.com", databaseId: DB_ID, admins: "octocat,ops@example.com" });
    const f = fake({ worker: true, secrets: ["COOKIE_SECRET"], files: { [SELF_HOST_TOML]: old } });
    await runUpgrade({}, f.deps);
    expect(readTomlString(f.files.get(SELF_HOST_TOML) ?? "", "TROV_ADMINS")).toBe("github:583231,ops@example.com");
    expect(cmd(f)).toContain("deploy");
    const down = fake({ worker: true, secrets: ["COOKIE_SECRET"], files: { [SELF_HOST_TOML]: old }, github: "down" });
    await runUpgrade({}, down.deps);
    expect(readTomlString(down.files.get(SELF_HOST_TOML) ?? "", "TROV_ADMINS")).toBe("octocat,ops@example.com");
    expect(down.logs.join("\n")).toMatch(/still lists a GitHub login, which the Worker ignores/);
    expect(cmd(down)).toContain("deploy");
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

// ── regressions: the review's repro scripts (collide.mjs, kek.mjs), ported ────────────────────────────────────────

const PROD_DB_ID = /database_id = "([^"]+)"/.exec(PROD)?.[1] ?? "";
/** Every name and id wrangler.trov-dev.toml gives trov.dev: the Worker, its `preview` env's Worker, the sandbox it binds,
 *  each database and each bucket. */
function prodNames() {
  const all = (re: RegExp) => [...PROD.matchAll(re)].map((m) => m[1]);
  const name = /^name = "([^"]+)"/m.exec(PROD)?.[1] ?? "";
  const envs = all(/^\[env\.([a-z0-9-]+)\]/gm);
  return {
    worker: [name, ...envs.map((e) => `${name}-${e}`), ...all(/^service = "([^"]+)"/gm)],
    database: all(/^database_name = "([^"]+)"/gm),
    bucket: all(/^bucket_name = "([^"]+)"/gm),
    databaseId: all(/^database_id = "([^"]+)"/gm),
  };
}

describe("never trov.dev's names (review finding 1)", () => {
  it("RESERVED covers every name and database id in wrangler.trov-dev.toml", () => {
    const prod = prodNames();
    expect(prod.worker).toContain("trov");
    expect(prod.database).toEqual(expect.arrayContaining(["trov", "trov-preview"]));
    expect(prod.bucket).toEqual(expect.arrayContaining(["trov-artifacts", "trov-preview-artifacts"]));
    for (const k of ["worker", "database", "bucket", "databaseId"] as const) {
      for (const n of prod[k]) expect(RESERVED[k], `${k} ${n}`).toContain(n);
    }
  });

  it("the defaults are not trov.dev's", () => {
    expect(DEFAULT_INSTANCE).toBe("trov-selfhost");
    const d = instanceNames(DEFAULT_INSTANCE);
    expect(d).toEqual({ name: "trov-selfhost", dbName: "trov-selfhost", bucket: "trov-selfhost-artifacts" });
    expect(reservedNameErrors(d)).toEqual([]);
    expect(/^name = "([^"]+)"/m.exec(EXAMPLE)?.[1]).toBe(d.name);
    expect(readTomlString(EXAMPLE, "database_name")).toBe(d.dbName);
    expect(readTomlString(EXAMPLE, "bucket_name")).toBe(d.bucket);
  });

  it("the flags refuse them, with no override", () => {
    expect(parseArgs(["--name", "trov"]).errors[0]).toMatch(/trov\.dev's own Worker/);
    expect(parseArgs(["--db-name", "trov-preview"]).errors[0]).toMatch(/trov\.dev's own D1 database/);
    expect(parseArgs(["--bucket", "trov-artifacts"]).errors[0]).toMatch(/trov\.dev's own R2 bucket/);
    expect(parseArgs(["--force"]).errors).toEqual(["unknown option --force"]);
  });

  it.each([
    ["the Worker", { name: "trov" }],
    ["the preview Worker", { name: "trov-preview" }],
    ["the database", { dbName: "trov" }],
    ["the preview database", { dbName: "trov-preview" }],
    ["the bucket", { bucket: "trov-artifacts" }],
    ["the preview bucket", { bucket: "trov-preview-artifacts" }],
  ])("runSetup refuses %s by name before it looks at the account's resources", async (_l, names) => {
    const f = fake();
    await expect(runSetup({ yes: true, useExisting: true, signIn: "github", origin: "https://trov.example.com", ...names }, f.deps)).rejects.toThrow(/trov\.dev's own/);
    expect(cmd(f)).toEqual(["whoami --json"]);
  });

  it("a config left by the old defaults (Worker trov) is refused by setup and by upgrade", async () => {
    const old = renderToml(EXAMPLE, { name: "trov", dbName: "trov", bucket: "trov-artifacts", databaseId: PROD_DB_ID, origin: "https://trov.example.com" });
    const f = fake({ files: { [SELF_HOST_TOML]: old } });
    await expect(runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com" }, f.deps)).rejects.toThrow(/trov\.dev's own Worker/);
    expect(cmd(f)).toEqual(["whoami --json"]);
    const u = fake({ files: { [SELF_HOST_TOML]: old }, worker: true });
    await expect(runUpgrade({}, u.deps)).rejects.toThrow(/trov\.dev's own resources/);
    expect(u.calls).toEqual([]);
    // Even renamed, a config holding production's database id never deploys.
    const renamed = renderToml(EXAMPLE, { databaseId: PROD_DB_ID, origin: "https://trov.example.com" });
    const v = fake({ files: { [SELF_HOST_TOML]: renamed }, worker: true });
    await expect(runUpgrade({}, v.deps)).rejects.toThrow(/database_id is trov\.dev's own/);
    expect(v.calls).toEqual([]);
  });

  it("collide.mjs: `-y --skip-oauth` on the account that runs trov.dev leaves trov.dev alone", async () => {
    const f = fake({
      accounts: [{ id: "acct-prod", name: "prod" }],
      dbs: [{ name: "trov", uuid: PROD_DB_ID }], buckets: ["trov-artifacts"], workers: ["trov"],
      secrets: ["COOKIE_SECRET", "TROV_KEK", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
    });
    const r = await runSetup({ yes: true, skipOauth: true }, f.deps);
    const all = cmd(f).join("\n");
    expect(all).not.toMatch(/--name trov$|--name trov\n|create trov --|create trov-artifacts|secret list/);
    expect(cmd(f)).toContain("deployments list --json --name trov-selfhost");
    expect(cmd(f)).toContain("d1 create trov-selfhost --binding DB");
    const toml = f.files.get(SELF_HOST_TOML) ?? "";
    expect(toml).toMatch(/^name = "trov-selfhost"$/m);
    expect(readTomlString(toml, "database_id")).toBe(DB_ID);
    expect(toml).not.toContain(PROD_DB_ID);
    expect(r).toMatchObject({ databaseId: DB_ID, createdDb: true });
  });

  it("a D1 database that exists is not adopted without consent", async () => {
    const other = "99999999-8888-7777-6666-555555555555";
    const base = { dbs: [{ name: "trov-selfhost", uuid: other }] };
    // --yes: stops, says what it found, changes nothing, and leaves no database id in the config.
    const f = fake(base);
    await expect(runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com" }, f.deps)).rejects.toThrow(/--use-existing/);
    expect(f.logs.join("\n")).toContain(`the D1 database "trov-selfhost" (${other})`);
    expect(changed(f)).toEqual([]);
    expect(readTomlString(f.files.get(SELF_HOST_TOML) ?? "", "database_id")).toBe("REPLACE_ME");
    // A second --yes run is not fooled by the config the first one wrote.
    const again = fake({ ...base, files: { [SELF_HOST_TOML]: f.files.get(SELF_HOST_TOML) ?? "" } });
    await expect(runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com" }, again.deps)).rejects.toThrow(/--use-existing/);
    // Interactive: asks, and no is a stop.
    const no = fake({ ...base, answers: ["", "", "n"] }); // the two sharing questions, then this one
    await expect(runSetup({ signIn: "github", origin: "https://trov.example.com", admin: "octocat", signupAllow: "", name: "trov-selfhost" }, no.deps)).rejects.toThrow(/Nothing was created/);
    expect(no.prompts.slice(2)).toEqual(["Are these this instance's, to use as they are? (y/N)"]);
    expect(changed(no)).toEqual([]);
    // With consent (--use-existing): used as it is, and nothing but the migrations runs on it.
    const yes = fake(base);
    const r = await runSetup({ yes: true, useExisting: true, signIn: "github", origin: "https://trov.example.com", skipOauth: true }, yes.deps);
    expect(r).toMatchObject({ databaseId: other, createdDb: false });
    expect(cmd(yes).some((c) => c.startsWith("d1 create") || c.includes("execute"))).toBe(false);
  });

  it("an R2 bucket or a Worker that exists is not adopted without consent either", async () => {
    const b = fake({ buckets: ["trov-selfhost-artifacts"] });
    await expect(runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com" }, b.deps)).rejects.toThrow(/--use-existing/);
    expect(b.logs.join("\n")).toContain('the R2 bucket "trov-selfhost-artifacts"');
    expect(changed(b)).toEqual([]);
    const w = fake({ worker: true, secrets: ["COOKIE_SECRET", "TROV_KEK"] });
    await expect(runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com" }, w.deps)).rejects.toThrow(/--use-existing/);
    expect(w.logs.join("\n")).toContain('the Worker "trov-selfhost" (secrets: COOKIE_SECRET, TROV_KEK)');
    expect(changed(w)).toEqual([]);
  });

  it("several accounts: --yes needs --account-id, an interactive run has no default", async () => {
    const accounts = [{ id: "acct-prod", name: "prod" }, { id: "acct-mine", name: "mine" }];
    const f = fake({ accounts });
    await expect(runSetup({ yes: true, signIn: "github" }, f.deps)).rejects.toThrow(/2 accounts\. Choose one with --account-id:\n {2}acct-prod {2}prod\n {2}acct-mine {2}mine/);
    expect(cmd(f)).toEqual(["whoami --json"]);
    // Blank is not an answer; the second pick is.
    const i = fake({ accounts, answers: ["", "2", "", "", "y"] });
    await runSetup({ signIn: "github", origin: "https://trov.example.com", admin: "a@example.com", signupAllow: "", name: "trov-selfhost", skipOauth: true }, i.deps);
    expect(i.prompts.slice(0, 2)).toEqual(["Which one should run Trov? Its number or account id", "Which one should run Trov? Its number or account id"]);
    expect(i.calls.at(-1)?.env?.CLOUDFLARE_ACCOUNT_ID).toBe("acct-mine");
    expect(i.logs.join("\n")).toMatch(/account +mine \(acct-mine\)/);
    // --account-id must be one the login can see.
    const bad = fake({ accounts });
    await expect(runSetup({ yes: true, accountId: "acct-typo" }, bad.deps)).rejects.toThrow(/not an account this login can see/);
  });

  it("CLOUDFLARE_ACCOUNT_ID is named, and confirmed in an interactive run", async () => {
    const accounts = [{ id: "acct-prod", name: "prod" }, { id: "acct-mine", name: "mine" }];
    const f = fake({ accounts, env: { CLOUDFLARE_ACCOUNT_ID: "acct-prod" }, answers: ["n"] });
    await expect(runSetup({ signIn: "github" }, f.deps)).rejects.toThrow(/--account-id/);
    expect(f.logs.join("\n")).toContain("CLOUDFLARE_ACCOUNT_ID is set in your environment. It names the account prod (acct-prod).");
    expect(f.prompts).toEqual(["Set up Trov on that account? (y/N)"]);
    expect(cmd(f)).toEqual(["whoami --json"]);
  });
});

describe("never a new TROV_KEK over a live one (review finding 2)", () => {
  const theirs = { worker: true, files: { [SELF_HOST_TOML]: FINISHED }, dbs: [{ name: "trov-selfhost", uuid: DB_ID }], buckets: ["trov-selfhost-artifacts"] };
  const run = (f: Fake) => runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com", skipOauth: true }, f.deps);
  const wroteSecret = (f: Fake) => cmd(f).some((c) => c.includes("--secrets-file") || c.startsWith("secret bulk") || c.startsWith("secret put"));

  it.each([
    ["kek.mjs: a banner before the JSON", "wrangler 4.104.0 (update available)\n" + JSON.stringify([{ name: "COOKIE_SECRET" }, { name: "TROV_KEK" }])],
    ["nothing at all", ""],
    ["an object, not a list", JSON.stringify({ secrets: [{ name: "TROV_KEK" }] })],
    ["a list of something else", JSON.stringify([{ secret: "TROV_KEK" }])],
    ["a list of strings", JSON.stringify(["TROV_KEK"])],
  ])("`secret list` exits 0 with %s: stops, writes no secret, changes nothing", async (_l, stdout) => {
    const f = fake({ ...theirs, secretList: ok(stdout) });
    await expect(run(f)).rejects.toThrow(/Could not read the secrets of the Worker "trov-selfhost"[\s\S]*Check them by hand[\s\S]*never replace it/);
    expect(wroteSecret(f)).toBe(false);
    expect(changed(f)).toEqual([]);
    expect(f.files.has(".self-host-secrets.json")).toBe(false);
  });

  it("`secret list` failing for an existing Worker stops too, even when its text says not found", async () => {
    const f = fake({ ...theirs, secretList: fail("Worker not found") });
    await expect(run(f)).rejects.toThrow(/changed none/);
    expect(changed(f)).toEqual([]);
  });

  it.each([
    ["a 'not found' message without wrangler's code", fail("Error: not found")],
    ["another error code", fail("Authentication error [code: 10000]")],
    ["exit 0 and no list", ok("Deployments: none")],
  ])("whether the Worker exists is read from a structured answer only: %s stops the run", async (_l, deployments) => {
    const f = fake({ deployments });
    await expect(run(f)).rejects.toThrow(/Could not tell whether the Worker "trov-selfhost" exists/);
    expect(changed(f)).toEqual([]);
    expect(cmd(f)).not.toContain("secret list --format json");
  });

  it("existing secrets are kept: TROV_KEK is never in what is written, whatever else is missing", async () => {
    const both = fake({ ...theirs, secrets: ["COOKIE_SECRET", "TROV_KEK"] });
    expect((await run(both)).generated).toEqual([]);
    expect(wroteSecret(both)).toBe(false);
    const onlyKek = fake({ ...theirs, secrets: ["TROV_KEK"], env: { GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "s" } });
    const r = await runSetup({ yes: true, signIn: "github", origin: "https://trov.example.com" }, onlyKek.deps);
    expect(r.generated).toEqual(["COOKIE_SECRET"]);
    const writes = onlyKek.calls.filter((c) => c.args.includes("--secrets-file") || c.args[1] === "bulk").map((c) => JSON.parse(c.input ?? "{}"));
    expect(writes).toEqual([{ COOKIE_SECRET: "hex-32" }, { GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "s" }]);
    expect(onlyKek.logs.join("\n")).not.toContain("TROV_KEK=");
  });

  it("parseSecretNames is null, never [], for anything but a list of named secrets", () => {
    expect(parseSecretNames('[{"name":"A","type":"secret_text"}]')).toEqual(["A"]);
    expect(parseSecretNames("[]")).toEqual([]);
    for (const bad of ["", "nope", "{}", "[1]", '[{"name":""}]', 'banner\n[{"name":"A"}]']) expect(parseSecretNames(bad), bad).toBeNull();
  });

  it("upgrade stops before migrating when it cannot read the secret list", async () => {
    const f = fake({ worker: true, files: { [SELF_HOST_TOML]: FINISHED }, secretList: ok("update available\n[]") });
    await expect(runUpgrade({}, f.deps)).rejects.toThrow(/nothing was migrated or deployed/);
    expect(cmd(f)).toEqual(["secret list --format json"]);
  });
});
