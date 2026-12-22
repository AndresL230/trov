// trov-sandbox (workers/sandbox, docs/architecture/sandboxes.md): the runner's POST /op against an in-memory fake of Daytona's
// REST API — the org label on every sandbox, the not_found for another org's, and the dev loop. Trov's own half (the
// switch, the limit, ownership in D1) is test/sandboxes.test.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { handle } from "../workers/sandbox/src/index";
import { bootScript, parseBootTsv, parseInspect } from "../workers/sandbox/src/ops";

const API = "https://daytona.fake/api";
const ANALYTICS = "https://analytics.fake";
const PROXY = "https://proxy.fake/toolbox";

type Call = { method: string; url: string; body?: any };

function fakeDaytona() {
  const calls: Call[] = [];
  const sandboxes = new Map<string, any>();
  const files = new Map<string, Uint8Array>();
  const sessions = new Map<string, Map<string, { output: string; exitCode: number | null }>>();
  const usage: { day: string; id: string; cpu_s: number; price: number }[] = [];
  let seq = 0;

  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });

  const fetcher = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    let body: any;
    if (typeof init.body === "string") body = JSON.parse(init.body);
    else if (init.body instanceof FormData) body = init.body;
    calls.push({ method, url: url.toString(), body });
    if (headers.get("Authorization") !== "Bearer dtn_test") return json({ message: "Unauthorized" }, 401);

    const p = url.pathname;
    // the usage API: what was billed, per sandbox and in all, for the [from, to) asked
    if (url.origin === ANALYTICS) {
      const m = p.match(/^\/organization\/([^/]+)\/usage\/(sandbox|aggregated)$/);
      if (!m || m[1] !== "dt-org") return json({ message: "Unauthorized" }, 401);
      const from = url.searchParams.get("from")!, to = url.searchParams.get("to")!;
      const rows = usage.filter((u) => u.day === from.slice(0, 10));
      if (m[2] === "sandbox") return json(rows.map((u) => ({ sandboxId: u.id, totalCPUSeconds: u.cpu_s, totalRAMGBSeconds: u.cpu_s * 2, totalDiskGBSeconds: u.cpu_s * 3, totalGPUSeconds: 0, totalPrice: u.price, firstStart: from, lastEnd: to })));
      return json({ sandboxCount: rows.length + 1, totalCPUSeconds: 0, totalRAMGBSeconds: 0, totalDiskGBSeconds: 0, totalPrice: rows.reduce((a, u) => a + u.price, 0) + 1, firstStart: from, lastEnd: to });
    }
    // control plane
    if (url.origin === new URL(API).origin) {
      const rest = p.replace(/^\/api/, "");
      if (rest === "/api-keys/current") return json({ name: "trov", organizationId: "dt-org" });
      if (rest === "/sandbox" && method === "POST") {
        const id = `sb-${++seq}`;
        const sb = { id, name: body.name ?? id, state: "creating", public: !!body.public, cpu: 1, memory: 1, disk: 3, labels: body.labels, autoStopInterval: body.autoStopInterval, toolboxProxyUrl: PROXY };
        sandboxes.set(id, sb);
        return json(sb);
      }
      if (rest === "/sandbox" && method === "GET") return json({ items: [...sandboxes.values()], nextCursor: null });
      const m = rest.match(/^\/sandbox\/([^/]+)(\/.*)?$/);
      if (m) {
        const ref = decodeURIComponent(m[1]);
        const sb = sandboxes.get(ref) ?? [...sandboxes.values()].find((s) => s.name === ref);
        if (!sb) return json({ message: "Sandbox not found" }, 404);
        const sub = m[2] ?? "";
        if (!sub && method === "GET") {
          if (sb.state === "creating") sb.state = "started"; // comes up on the first poll
          return json(sb);
        }
        if (!sub && method === "DELETE") { sandboxes.delete(sb.id); return new Response(null, { status: 200 }); }
        if (sub === "/stop") { sb.state = "stopped"; return json(sb); }
        if (sub === "/start") { sb.state = "started"; return json(sb); }
        let mm;
        if ((mm = sub.match(/^\/public\/(true|false)$/))) { sb.public = mm[1] === "true"; return new Response(null); }
        if ((mm = sub.match(/^\/autostop\/(\d+)$/))) { sb.autoStopInterval = Number(mm[1]); return new Response(null); }
        if ((mm = sub.match(/^\/ports\/(\d+)\/preview-url$/))) return json({ sandboxId: sb.id, url: `https://${mm[1]}-${sb.id}.proxy.fake`, token: "tok" });
        if ((mm = sub.match(/^\/ports\/(\d+)\/signed-preview-url$/))) return json({ sandboxId: sb.id, port: Number(mm[1]), token: "s", url: `https://${mm[1]}-s-${sb.id}.proxy.fake?exp=${url.searchParams.get("expiresInSeconds")}` });
      }
      return json({ message: `no route ${method} ${p}` }, 404);
    }

    // toolbox
    const t = p.match(/^\/toolbox\/([^/]+)(\/.*)$/);
    if (t) {
      const sub = t[2];
      if (sub === "/process/execute") {
        const cmd: string = body.command;
        if (cmd.startsWith("mkdir")) return json({ exitCode: 0, result: "" });
        if (cmd === "big") return json({ exitCode: 0, result: "x".repeat(70_000) + "END" });
        return json({ exitCode: cmd.includes("fail") ? 1 : 0, result: `ran: ${cmd} in ${body.cwd ?? "~"} t=${body.timeout}` });
      }
      if (sub === "/process/session" && method === "POST") {
        if (sessions.has(body.sessionId)) return json({ message: "session already exists" }, 409);
        sessions.set(body.sessionId, new Map());
        return new Response(null, { status: 201 });
      }
      let mm;
      if ((mm = sub.match(/^\/process\/session\/([^/]+)\/exec$/))) {
        const cmdId = `cmd-${++seq}`;
        sessions.get(mm[1])!.set(cmdId, { output: `started ${body.command} async=${body.runAsync}\nlistening on 5173\n`, exitCode: null });
        return json({ cmdId });
      }
      if ((mm = sub.match(/^\/process\/session\/([^/]+)\/command\/([^/]+)\/logs$/))) {
        const c = sessions.get(mm[1])?.get(mm[2]);
        return c ? new Response(c.output) : json({ message: "no command" }, 404);
      }
      if ((mm = sub.match(/^\/process\/session\/([^/]+)\/command\/([^/]+)$/))) {
        const c = sessions.get(mm[1])?.get(mm[2]);
        return c ? json({ id: mm[2], command: "x", exitCode: c.exitCode }) : json({ message: "no command" }, 404);
      }
      if (sub === "/files/upload-v2") {
        const f = (body as FormData).get("file") as unknown as Blob;
        files.set(url.searchParams.get("path")!, new Uint8Array(await f.arrayBuffer()));
        return json({});
      }
      if (sub === "/files/download") {
        const f = files.get(url.searchParams.get("path")!);
        return f ? new Response(f) : json({ message: "file not found" }, 404);
      }
      if (sub === "/files") {
        const dir = url.searchParams.get("path")!;
        return json([...files.keys()].filter((k) => k.startsWith(dir + "/")).map((k) => ({ name: k.slice(dir.length + 1), isDir: false, size: files.get(k)!.length, modTime: "2026-11-25" })));
      }
    }
    return json({ message: `no route ${method} ${url}` }, 404);
  };
  return { fetcher: fetcher as typeof fetch, calls, sandboxes, files, usage };
}

let fake: ReturnType<typeof fakeDaytona>;
// The fake brings a "creating" sandbox up on its first poll: the poll still happens, only the 1.5 s before it goes.
const noWait = async () => {};
const env = { DAYTONA_API_KEY: "dtn_test", DAYTONA_API_URL: API, DAYTONA_ANALYTICS_URL: ANALYTICS };

async function op(org: string, name: string, args: Record<string, unknown> = {}, e: any = env) {
  const res = await handle(
    new Request("https://runner/op", { method: "POST", body: JSON.stringify({ org, actor: "anya", op: name, args }) }),
    e,
    fake.fetcher,
    noWait,
  );
  return { status: res.status, body: (await res.json()) as any };
}

beforeEach(() => { fake = fakeDaytona(); });

describe("the door", () => {
  it("only POST /op", async () => {
    const r = await handle(new Request("https://runner/"), env, fake.fetcher);
    expect(r.status).toBe(404);
  });
  it("503 without a key", async () => {
    expect((await op("org_a", "list", {}, { DAYTONA_API_KEY: "" })).status).toBe(503);
  });
  it("a refused key reads as upstream, never echoes it", async () => {
    const r = await op("org_a", "list", {}, { DAYTONA_API_KEY: "wrong", DAYTONA_API_URL: API });
    expect(r.status).toBe(502);
    expect(JSON.stringify(r.body)).not.toContain("wrong");
  });
  it("unknown op and missing args are 400", async () => {
    expect((await op("org_a", "nope")).body.code).toBe("bad_request");
    expect((await op("org_a", "exec", { sandbox: "x" })).status).toBe(404); // no sandbox x
  });
});

describe("org isolation", () => {
  it("labels every sandbox with its org and person, and a caller cannot override the org label", async () => {
    const r = await op("org_a", "create", { labels: { trov_org: "org_b", team: "web" } });
    expect(r.status).toBe(200);
    const sent = fake.calls.find((c) => c.method === "POST" && c.url === `${API}/sandbox`)!.body;
    expect(sent.labels).toEqual({ team: "web", trov_org: "org_a", trov_created_by: "anya" });
    expect(sent.autoStopInterval).toBe(60);
    expect(sent.autoDeleteInterval).toBe(10080);
    expect(r.body.result).toMatchObject({ state: "started", created_by: "anya", public: false });
  });

  it("another org's sandbox is not_found for every op, by id and by name, and list leaves it out", async () => {
    const a = (await op("org_a", "create", {})).body.result;
    await op("org_b", "create", {});
    for (const [name, args] of [
      ["get", {}], ["start", {}], ["stop", {}], ["delete", {}], ["configure", { public: true }],
      ["exec", { command: "id" }], ["run_background", { command: "x" }], ["logs", { command_id: "c" }],
      ["list_files", { path: "/" }], ["read_file", { path: "/etc/passwd" }], ["write_file", { path: "/x", content: "" }],
      ["preview_url", { port: 80 }],
    ] as const) {
      for (const ref of [a.id, a.name]) {
        const r = await op("org_b", name, { sandbox: ref, ...args });
        expect(r.status, `${name} ${ref}`).toBe(404);
        expect(r.body.error).toMatch(/No sandbox/);
      }
    }
    expect(fake.sandboxes.get(a.id).state).toBe("started"); // untouched
    const listed = (await op("org_b", "list")).body.result.sandboxes;
    expect(listed.map((s: any) => s.id)).toEqual(["sb-2"]);
  });
});

describe("the dev loop", () => {
  it("exec, files, background, logs, preview, configure, stop/start, delete", async () => {
    const sb = (await op("org_a", "create", {})).body.result;
    const ex = (await op("org_a", "exec", { sandbox: sb.id, command: "node -v", cwd: "/w", timeout_seconds: 9999 })).body.result;
    expect(ex).toEqual({ exit_code: 0, output: "ran: node -v in /w t=600" });

    expect((await op("org_a", "write_file", { sandbox: sb.id, path: "/w/a b/x.ts", content: "hi\n" })).body.result).toEqual({ path: "/w/a b/x.ts", bytes: 3 });
    expect(fake.calls.some((c) => c.body?.command === "mkdir -p -- '/w/a b'")).toBe(true);
    expect((await op("org_a", "read_file", { sandbox: sb.id, path: "/w/a b/x.ts" })).body.result).toEqual({ path: "/w/a b/x.ts", content: "hi\n", truncated: false, size: 3 });
    expect((await op("org_a", "list_files", { sandbox: sb.id, path: "/w/a b" })).body.result.entries[0].name).toBe("x.ts");
    fake.files.set("/bin/b", new Uint8Array([1, 0, 2]));
    expect((await op("org_a", "read_file", { sandbox: sb.id, path: "/bin/b" })).body.result).toEqual({ path: "/bin/b", binary: true, size: 3 });

    const bg = (await op("org_a", "run_background", { sandbox: sb.id, command: "npm run dev -- --host 0.0.0.0" })).body.result;
    expect(bg.session).toBe("main");
    expect((await op("org_a", "run_background", { sandbox: sb.id, command: "again" })).status).toBe(200);
    expect((await op("org_a", "run_background", { sandbox: sb.id, command: "x", session: "../bad" })).status).toBe(400);
    const logs = (await op("org_a", "logs", { sandbox: sb.id, command_id: bg.command_id })).body.result;
    expect(logs).toMatchObject({ running: true, exit_code: null });
    expect(logs.output).toMatch(/listening on 5173/);

    expect((await op("org_a", "preview_url", { sandbox: sb.id, port: 5173 })).body.result).toEqual({ url: "https://5173-s-sb-1.proxy.fake?exp=3600", expires_in_seconds: 3600 });
    expect((await op("org_a", "preview_url", { sandbox: sb.id, port: 5173, signed: false })).body.result.token).toBe("tok");
    const conf = (await op("org_a", "configure", { sandbox: sb.id, auto_stop_minutes: 0, public: true })).body.result;
    expect(conf).toMatchObject({ public: true, auto_stop_minutes: 0 });
    expect((await op("org_a", "preview_url", { sandbox: sb.id, port: 5173 })).body.result).toEqual({ url: "https://5173-sb-1.proxy.fake", public: true });

    expect((await op("org_a", "stop", { sandbox: sb.id })).body.result.state).toBe("stopped");
    const blocked = await op("org_a", "exec", { sandbox: sb.id, command: "ls" });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatch(/stopped, not started/);
    expect((await op("org_a", "start", { sandbox: sb.id })).body.result.state).toBe("started");

    expect((await op("org_a", "delete", { sandbox: sb.id })).body.result).toEqual({ deleted: "sb-1", name: "sb-1" });
    expect(fake.sandboxes.size).toBe(0);
  });

  it("long output keeps the end", async () => {
    const sb = (await op("org_a", "create", {})).body.result;
    const r = (await op("org_a", "exec", { sandbox: sb.id, command: "big" })).body.result;
    expect(r.output.endsWith("END")).toBe(true);
    expect(r.output).toMatch(/^\[\.\.\.\d+ earlier chars cut/);
  });
});

describe("profile boots (pure)", () => {
  it("the script deletes itself, numbers its steps and waits for the port", () => {
    const sh = bootScript({
      clone: { url: "https://github.com/a/b.git", branch: "main" },
      setup: ["npm ci", "echo 'it''s'"], start: { cmd: "npm run dev", port: 5173 },
    });
    const lines = sh.trim().split("\n");
    expect(lines[1]).toBe('rm -f -- "$0"');
    expect(lines.filter((l) => l.startsWith("step ")).map((l) => l.split(" ")[1])).toEqual(["0", "1", "2", "3"]);
    expect(sh).toContain("nohup bash -lc 'npm run dev'");
    expect(sh).toContain("/dev/tcp/127.0.0.1/5173");
    expect(lines.at(-1)).toBe('echo ready > "$T/boot.done"');
  });

  // Security audit 1203, AUD-T1-02: `ps` shows every process's arguments, and Refresh relays them to every member.
  describe("a clone with a token (AUD-T1-02)", () => {
    const TOKEN = "ghs_FAKE_runner_test_0123456789abcdef";
    const REVOKE = "https://api.github.fake/installation/token";
    const plan = { clone: { url: "https://github.com/a/b.git", branch: "main", token: TOKEN, revoke_url: REVOKE }, setup: ["npm ci"], start: { cmd: "npm run dev", port: 5173 } };

    it("the token is never an argument of a command or part of a URL: it is in the script's environment, and git asks GIT_ASKPASS", () => {
      const lines = bootScript(plan).trim().split("\n");
      // The ONE line that holds it: a shell builtin assigning a variable (no process, so no arguments to list).
      expect(lines.filter((l) => l.includes(TOKEN))).toEqual([`export TROV_GIT_TOKEN='${TOKEN}' GIT_ASKPASS="$T/askpass"`]);
      // The clone names the clean URL — what `.git/config` and the reflog then hold — and nothing resets a remote.
      const clone = lines.find((l) => l.startsWith("step 0 "))!;
      expect(clone).toBe(`step 0 'GIT_TERMINAL_PROMPT=0 git clone --depth 1 --branch '\\''main'\\'' -- '\\''https://github.com/a/b.git'\\'' repo'`);
      expect(lines.join("\n")).not.toMatch(/x-access-token:|remote set-url/);
      // git gets it from the askpass program, which reads the environment (its own arguments are git's prompt).
      expect(lines.find((l) => l.includes('> "$GIT_ASKPASS"'))).toContain(`printf '\\''%s\\n'\\'' "$TROV_GIT_TOKEN"`);
    });

    it("once the clone is over, worked or not, the script ends the token at its issuer and drops it before any other step", () => {
      const lines = bootScript(plan).trim().split("\n");
      const at = (starts: string) => lines.findIndex((l) => l.startsWith(starts));
      const forget = lines[at("forget() ")];
      // The token goes to curl on stdin (`-K -`), not in its arguments.
      expect(forget).toContain(`printf 'header = "Authorization: Bearer %s"\\n' "$TROV_GIT_TOKEN" | curl -s -m 10 -o /dev/null -X DELETE -K - '${REVOKE}'`);
      expect(forget).toContain('rm -f "$T/askpass"; unset TROV_GIT_TOKEN GIT_ASKPASS; }');
      // A failing step exits inside `step`, so the trap covers a failed clone; a clone that worked forgets right after.
      expect(at("trap forget EXIT")).toBeLessThan(at("step 0 "));
      expect(lines[at("step 0 ") + 1]).toBe("trap - EXIT; forget");
      expect(at("trap - EXIT; forget")).toBeLessThan(at("step 1 "));
      expect(at("step 1 ")).toBeLessThan(at("nohup bash -lc "));
    });

    it("a credential handed over inside the URL (a Trov from before `token`) is moved out of it the same way", async () => {
      const old = bootScript({ clone: { url: `https://x-access-token:${TOKEN}@github.com/a/b.git`, branch: "main" }, setup: [], start: null });
      expect(old.split("\n").filter((l) => l.includes(TOKEN))).toEqual([`export TROV_GIT_TOKEN='${TOKEN}' GIT_ASKPASS="$T/askpass"`]);
      expect(old).toContain(`-- '\\''https://github.com/a/b.git'\\'' repo`);
      expect(old).not.toContain("curl"); // no revoke address came with it
      // Through the op: the uploaded script is the same, and what is not a token or an https address is refused.
      const sb = (await op("org_a", "create", {})).body.result;
      const r = await op("org_a", "boot", { sandbox: sb.id, clone: { url: `https://x-access-token:${TOKEN}@github.com/a/b.git`, clean_url: "https://github.com/a/b.git", branch: "main" }, setup: [], start: null });
      expect(r.status).toBe(200);
      const uploaded = new TextDecoder().decode([...fake.files.entries()].find(([k]) => k.endsWith("/.trov/boot.sh"))![1]);
      expect(uploaded).toBe(old);
      for (const bad of [{ token: "a b" }, { token: `x"\nurl = "https://evil.example` }, { token: TOKEN, revoke_url: "http://api.github.fake/installation/token" }, { token: TOKEN, revoke_url: "https://a.example/'; id; '" }]) {
        const refused = await op("org_a", "boot", { sandbox: sb.id, clone: { url: "https://github.com/a/b.git", branch: "main", ...bad }, setup: [], start: null });
        expect(refused.status, JSON.stringify(bad)).toBe(400);
      }
    });

    it("without a token the clone runs as it is, never prompts, and says so when it fails", () => {
      const sh = bootScript({ clone: { url: "https://github.com/a/b.git", branch: "main" }, setup: [], start: null });
      expect(sh).not.toMatch(/TROV_GIT_TOKEN|GIT_ASKPASS|curl/);
      const clone = sh.split("\n").find((l) => l.startsWith("step 0 "))!;
      expect(clone).toContain("GIT_TERMINAL_PROMPT=0 git clone --depth 1");
      expect(clone).toContain("No GitHub credential was sent with this clone.");
    });
  });

  it("no repository and no start command: just the setup steps", () => {
    const sh = bootScript({ clone: null, setup: ["make"], start: null });
    expect(sh).not.toContain("git clone");
    expect(sh.split("\n").filter((l) => l.startsWith("step "))).toHaveLength(1);
  });
  it("parses the step lines and the inspect output", () => {
    expect(parseBootTsv("0\t0\t812\n1\t2\t40\njunk\n")).toEqual([{ i: 0, exit: 0, ms: 812 }, { i: 1, exit: 2, ms: 40 }]);
    expect(parseInspect("1048576\n@@\n0.0.0.0:5173\n*:2280\n[::]:8080\n@@\nnode /app/vite\n")).toEqual({ disk_used_gib: 1, ports: [5173, 8080], processes: ["node /app/vite"] });
  });
});

describe("costs: the two account-wide ops (0091_sandbox_costs)", () => {
  const today = new Date().toISOString().slice(0, 10);
  it("usage: each day's account total and each sandbox's bill, today's window ending now", async () => {
    fake.usage.push({ day: "2026-11-30", id: "sb-a", cpu_s: 3600, price: 0.07 }, { day: today, id: "sb-b", cpu_s: 60, price: 0.001 });
    const r = await op("*", "usage", { days: ["2026-11-30", today] });
    expect(r.status).toBe(200);
    const [old, now] = r.body.result.days;
    expect(old).toEqual({
      day: "2026-11-30",
      account: { sandboxes: 2, cpu_s: 0, ram_gib_s: 0, disk_gib_s: 0, price_usd: 1.07 },
      sandboxes: [{ id: "sb-a", cpu_s: 3600, ram_gib_s: 7200, disk_gib_s: 10800, price_usd: 0.07 }],
    });
    expect(now.sandboxes.map((s: { id: string }) => s.id)).toEqual(["sb-b"]);
    // The analytics API is addressed by the key's Daytona organization; a past day is the whole day, today ends now.
    const asked = fake.calls.filter((c) => c.url.startsWith(`${ANALYTICS}/organization/dt-org/usage/sandbox`)).map((c) => new URL(c.url).searchParams);
    expect(asked[0].get("from")).toBe("2026-11-30T00:00:00.000Z");
    expect(asked[0].get("to")).toBe("2026-12-01T00:00:00.000Z");
    expect(Date.parse(asked[1].get("to")!)).toBeLessThanOrEqual(Date.now());
    // The organization is read once.
    expect(fake.calls.filter((c) => c.url.endsWith("/api-keys/current"))).toHaveLength(1);
  });
  it("usage refuses bad days and more than ten", async () => {
    for (const days of [[], ["2026-13"], ["2099-01-01"], Array.from({ length: 11 }, () => today), "2026-11-30"]) {
      expect((await op("*", "usage", { days })).body.code).toBe("bad_request");
    }
  });
  it("fleet: every Trov-labelled sandbox with its org, state and size — no name, no env, no other sandbox", async () => {
    await op("org_a", "create", {});
    fake.sandboxes.set("other", { id: "other", name: "someone-elses", state: "started", cpu: 2, memory: 4, disk: 8, labels: {} });
    const r = await op("*", "fleet");
    expect(r.body.result).toEqual({ sandboxes: [{ id: "sb-1", org: "org_a", state: "started", cpu: 1, memory_gib: 1, disk_gib: 3 }], complete: true });
  });
  it("an org can't ask for an account-wide op, nor the account for an org's", async () => {
    expect((await op("org_a", "usage", { days: [today] })).body).toMatchObject({ ok: false, code: "bad_request" });
    expect((await op("org_a", "fleet")).body).toMatchObject({ ok: false, code: "bad_request" });
    expect((await op("*", "list")).body).toMatchObject({ ok: false, code: "bad_request" });
    expect((await op("*", "exec", { sandbox: "sb-1", command: "id" })).body).toMatchObject({ ok: false, code: "bad_request" });
  });
});
