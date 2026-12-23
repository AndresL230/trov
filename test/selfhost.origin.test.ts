// A self-hosted instance with no PUBLIC_ORIGIN (src/instance.ts `instanceOrigin`, `linkOrigin`, `configuredOrigin`;
// docs/architecture/env.md › This instance): every surface that names an origin takes the request's own, never
// trov.dev's; a job with no request (the digest cron) never guesses and sends its mail without links. Wherever
// PUBLIC_ORIGIN is set, or the deployment is not self-hosted, every answer is what it was.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { env, createExecutionContext } from "cloudflare:test";
import type { Env } from "../src/env";
import worker from "../src/index";
import { configuredOrigin, instanceOrigin, linkOrigin, publicOrigin } from "../src/instance";
import { canonicalRedirect, isCanonicalHost } from "../src/site";
import { mailOrigin } from "../src/orgs/mail";
import { assembleMessage, appHref } from "../src/notifications/assemble";
import { SITE_ORIGIN } from "@shared/site-pages";
import { TicketCreate } from "@shared/tickets";
import { all, run } from "./helpers/db";
import { seedPerson } from "./helpers/persons";
import { ORG_A, ensureMember, systemCtx } from "./helpers/tenant";
import { create_ticket } from "../src/tools/tickets";
import { DAILY_CRON, handleNotificationCron } from "../src/notifications/cron";
import { digestsOn } from "./helpers/digests-on";

beforeEach(digestsOn);

const e = env as unknown as Env;
const SELF: Env = { ...e, TROV_SELF_HOSTED: "true", PUBLIC_ORIGIN: "" };
const HOST = "https://trov-selfhost.acme.workers.dev";
const get = (url: string, over: Env, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(url, { headers }), over, createExecutionContext());

afterEach(() => vi.restoreAllMocks());

describe("the helpers", () => {
  it("configuredOrigin: PUBLIC_ORIGIN as an origin, else null (empty, malformed, the template's placeholder)", () => {
    expect(configuredOrigin({ PUBLIC_ORIGIN: "https://trov.dev" })).toBe("https://trov.dev");
    expect(configuredOrigin({ PUBLIC_ORIGIN: "https://x.test/a/" })).toBe("https://x.test");
    for (const v of [undefined, "", "  ", "not a url", "https://REPLACE_ME"]) expect(configuredOrigin({ PUBLIC_ORIGIN: v }), String(v)).toBeNull();
  });
  it("instanceOrigin: the request's own on a self-hosted instance with none; trov.dev's anywhere else, as before", () => {
    expect(instanceOrigin({ TROV_SELF_HOSTED: "true" }, `${HOST}/x`)).toBe(HOST);
    expect(instanceOrigin({ TROV_SELF_HOSTED: "true", PUBLIC_ORIGIN: "https://trov.acme.test" }, `${HOST}/x`)).toBe("https://trov.acme.test");
    expect(instanceOrigin({}, `${HOST}/x`)).toBe(SITE_ORIGIN);
    expect(instanceOrigin({}, `${HOST}/x`)).toBe(publicOrigin({}));
    expect(instanceOrigin({ PUBLIC_ORIGIN: "https://trov.dev" }, `${HOST}/x`)).toBe("https://trov.dev");
  });
  it("linkOrigin (mail, installs, hosting callbacks): an empty PUBLIC_ORIGIN is unset, never \"\"", () => {
    expect(linkOrigin({ PUBLIC_ORIGIN: "" }, `${HOST}/api/x`)).toBe(HOST);
    expect(linkOrigin({}, `${HOST}/api/x`)).toBe(HOST);
    expect(linkOrigin({ PUBLIC_ORIGIN: "https://trov.dev" }, `${HOST}/api/x`)).toBe("https://trov.dev");
    expect(mailOrigin({ ...e, PUBLIC_ORIGIN: "" }, `${HOST}/api/x`)).toBe(HOST);
  });
});

describe("robots.txt, the sitemap and the canonical host", () => {
  it("self-hosted with no PUBLIC_ORIGIN: the request's own origin, indexable on its own host, no redirect", async () => {
    const robots = await (await get(`${HOST}/robots.txt`, SELF)).text();
    expect(robots).toContain(`Sitemap: ${HOST}/sitemap.xml`);
    expect(robots).not.toContain("trov.dev");
    const sitemap = await get(`${HOST}/sitemap.xml`, SELF);
    expect(await sitemap.text()).not.toContain("https://trov.dev");
    expect(sitemap.headers.get("x-robots-tag")).toBeNull();
    expect(isCanonicalHost(new URL(HOST), SELF)).toBe(true);
    expect(canonicalRedirect(new Request(`http://www.${HOST.slice(8)}/`), new URL(`http://www.${HOST.slice(8)}/`), SELF)).toBeNull();
  });
  it("behind a proxy that ends TLS, or on plain http localhost, it never redirects to itself", () => {
    const at = (url: string, over: Partial<Env>, headers: Record<string, string> = {}) =>
      canonicalRedirect(new Request(url, { headers }), new URL(url), { ...SELF, ...over } as Env)?.headers.get("location") ?? null;
    const own = { PUBLIC_ORIGIN: "https://trov.example.com" };
    expect(at("http://trov.example.com/docs", own, { "x-forwarded-proto": "https" })).toBeNull();
    expect(at("http://trov.example.com/docs", own)).toBe("https://trov.example.com/docs");
    expect(at("http://trov.example.com/docs", own, { "x-forwarded-proto": "http" })).toBe("https://trov.example.com/docs");
    expect(at("http://www.trov.example.com/docs", own, { "x-forwarded-proto": "https" })).toBe("https://trov.example.com/docs");
    expect(at("http://trov.lan/docs", { PUBLIC_ORIGIN: "http://trov.lan" })).toBeNull();
    for (const mode of ["true", ""]) expect(at("http://localhost:8787/docs", { TROV_SELF_HOSTED: mode, PUBLIC_ORIGIN: "http://localhost:8787" })).toBeNull();
    // The hosted service does not read the header.
    expect(at("http://trov.dev/a", { TROV_SELF_HOSTED: "", PUBLIC_ORIGIN: "https://trov.dev" }, { "x-forwarded-proto": "https" })).toBe("https://trov.dev/a");
  });
  it("trov.dev: unchanged", async () => {
    const td = { ...e, PUBLIC_ORIGIN: "https://trov.dev" } as Env;
    expect(await (await get("https://trov.dev/robots.txt", td)).text()).toContain("Sitemap: https://trov.dev/sitemap.xml");
    expect(isCanonicalHost(new URL(HOST), td)).toBe(false);
    expect(canonicalRedirect(new Request("https://www.trov.dev/a"), new URL("https://www.trov.dev/a"), td)?.headers.get("location")).toBe("https://trov.dev/a");
    // Not self-hosted and PUBLIC_ORIGIN unset: trov.dev's, as before.
    expect(await (await get(`${HOST}/robots.txt`, { ...e, PUBLIC_ORIGIN: undefined } as Env)).text()).toContain("Sitemap: https://trov.dev/sitemap.xml");
  });
});

describe("error hints and the MCP 401", () => {
  it("self-hosted with no PUBLIC_ORIGIN: the hint's links name the request's origin", async () => {
    const res = await get(`${HOST}/mcp`, SELF, { accept: "application/json" });
    expect(res.status).toBe(401);
    const hint = ((await res.json()) as { hint: string }).hint;
    expect(hint).toContain(`${HOST}/docs/connect`);
    expect(hint).not.toContain("trov.dev");
    const missing = await get(`${HOST}/api/nothing-here`, SELF);
    expect(((await missing.json()) as { hint?: string }).hint ?? "").not.toContain("https://trov.dev");
  });
  it("trov.dev: the hint is trov.dev's", async () => {
    const res = await get("https://trov.dev/mcp", { ...e, PUBLIC_ORIGIN: "https://trov.dev" } as Env);
    expect(((await res.json()) as { hint: string }).hint).toContain("https://trov.dev/docs/connect");
  });
});

describe("digest mail with no origin (src/notifications/run.ts `noLinks`)", () => {
  const base = {
    window: { cadence: "daily", start: new Date("2026-12-01T00:00:00Z"), end: new Date("2026-12-02T00:00:00Z"), id: "2026-12-01" },
    timeZone: "UTC", login: "melina",
  } as const;
  const sections = [
    { kind: "my_work", heading: "My work", summary: "2 tickets", deepLink: "/#mywork", html: `<p><a href="${appHref("#tickets/4")}">Fix it</a> today</p>`, text: `  - Fix it <${appHref("#tickets/4")}>` },
    { kind: "review", heading: "Review", summary: "1 waiting", deepLink: "/#review", layout: "line", html: "1 doc", text: "Review: 1 doc" },
  ] as never;
  it("has no link of any kind, and says how to stop it in words", () => {
    const m = assembleMessage({ ...base, sections, origin: "", unsubscribeUrl: "", noLinks: true } as never);
    expect(m.html).not.toMatch(/<a\b/);
    expect(m.html).not.toContain("{{trov-app}}");
    expect(m.html).toContain("Fix it");
    expect(m.text).not.toContain("{{trov-app}}");
    expect(m.text).not.toContain("->");
    expect(m.text).toContain("To stop it, turn it off in Trov, Settings.");
  });
  it("with an origin: the links, as before", () => {
    const m = assembleMessage({ ...base, sections, origin: "https://trov.dev", appBase: "https://trov.dev/acme", unsubscribeUrl: "https://trov.dev/u/t" } as never);
    expect(m.html).toContain('href="https://trov.dev/acme/#tickets/4"');
    expect(m.html).toContain('href="https://trov.dev/u/t"');
    expect(m.text).toContain("Unsubscribe: https://trov.dev/u/t");
  });
});

describe("the digest cron end to end", () => {
  const FRI_8_ET = new Date("2026-09-11T12:00:00.000Z");
  async function oneRecipient(): Promise<void> {
    await seedPerson("dana", { name: "dana", email: "dana@example.com", member: false });
    await run(env.DB, `UPDATE persons SET email = 'dana@example.com' WHERE handle = 'dana'`);
    await ensureMember("dana", "member", ORG_A);
    await seedPerson("filer", { github: false, member: false });
    await ensureMember("filer", "member", ORG_A);
    await create_ticket(systemCtx(ORG_A), TicketCreate.parse({ title: "CANARY assigned", assignees: ["dana"] }), "filer");
  }
  const bodies = () => all<{ html: string; text: string }>(env.DB,
    `SELECT b.html, b.text FROM notification_outbox o JOIN notification_outbox_bodies b ON b.idempotency_key = o.idempotency_key AND b.org_id = o.org_id WHERE o.user_id = 'dana'`);

  it("self-hosted with no PUBLIC_ORIGIN: sent without links, with one warning that names the var", async () => {
    await oneRecipient();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await handleNotificationCron({ ...SELF, NOTIFICATIONS_MODE: undefined } as Env, DAILY_CRON, FRI_8_ET);
    const [b] = await bodies();
    expect(b.html).toContain("CANARY assigned");
    expect(b.html).not.toMatch(/href="\//);
    expect(b.html).not.toContain("{{trov-app}}");
    expect(b.text).not.toContain("/#");
    expect(warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("PUBLIC_ORIGIN"))).toHaveLength(1);
  });
  it("PUBLIC_ORIGIN set: absolute links, as on trov.dev", async () => {
    await oneRecipient();
    await handleNotificationCron({ ...SELF, PUBLIC_ORIGIN: "https://trov.acme.test", NOTIFICATIONS_MODE: undefined } as Env, DAILY_CRON, FRI_8_ET);
    const [b] = await bodies();
    expect(b.html).toContain('href="https://trov.acme.test/');
  });
});
