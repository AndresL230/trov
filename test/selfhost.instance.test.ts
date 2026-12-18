// What a deployment says about ITSELF (src/instance.ts; docs/architecture/env.md › This instance): its origin, its
// source (AGPL-3.0 §13), who runs it and which address it mails from. Each var set changes what the Worker says;
// unset, every surface says exactly what trov.dev always has.
import { describe, it, expect } from "vitest";
import { env, createExecutionContext } from "cloudflare:test";
import type { Env } from "../src/env";
import worker from "../src/index";
import { app } from "../src/routes";
import { mcpInstructions } from "../src/mcp";
import { publicOrigin, sourceLink, sourceRepo, legalEntity, hostedLegal, mailFromAddress, contactEmail, platformFromHeader } from "../src/instance";
import { deliveryFor, platformFrom } from "../src/notifications/resend";
import { LEGAL_FOOT, forInstance, legalFoot, errorPage } from "../src/auth/oauth-pages";
import { unavailablePage, enterprisePage } from "../src/billing/pages";
import { robotsTxt, sitemapXml } from "../src/site";
import { withErrorHint } from "../src/error-hints";
import { hintAt, API_ERROR_HINTS } from "@shared/error-hints";
import { LEGAL_ENTITY, SOURCE_PATH, TROV_SOURCE_REPO, copyrightLine } from "@shared/legal-core";
import { SITE_ORIGIN } from "@shared/site-pages";
import { cookieFor } from "./helpers/persons";
import { first } from "./helpers/db";
import { systemCtx } from "./helpers/tenant";

const e = env as unknown as Env;
const ACME: Env = {
  ...e, TROV_SELF_HOSTED: "true", PUBLIC_ORIGIN: "https://trov.acme.test", TROV_SOURCE_REPO: "https://github.com/acme/trov",
  LEGAL_ENTITY: "Acme Corp", MAIL_FROM: "trov@acme.test", SUPPORT_NOTIFY_EMAIL: "",
};

describe("the instance's own values", () => {
  it("unset: trov.dev's", () => {
    const none = {} as Env;
    expect([publicOrigin(none), sourceRepo(none), legalEntity(none), hostedLegal(none), mailFromAddress(none), contactEmail(none)])
      .toEqual([SITE_ORIGIN, TROV_SOURCE_REPO, LEGAL_ENTITY, true, "hello@trov.dev", "hello@trov.dev"]);
    expect(sourceLink(none, "https://trov.dev")).toBe(`https://trov.dev${SOURCE_PATH}`);
    expect(platformFromHeader(none)).toBe("Trov <hello@trov.dev>");
  });
  it("set: the instance's, normalised; a malformed value falls back", () => {
    expect(publicOrigin({ PUBLIC_ORIGIN: "https://x.test/path/" })).toBe("https://x.test");
    expect(publicOrigin({ PUBLIC_ORIGIN: "not a url" }, "https://req.test")).toBe("https://req.test");
    expect(sourceRepo({ TROV_SOURCE_REPO: "https://git.acme.test/trov/" })).toBe("https://git.acme.test/trov");
    expect(sourceRepo({ TROV_SOURCE_REPO: "javascript:alert(1)" })).toBe(TROV_SOURCE_REPO);
    expect(sourceLink(ACME, "https://trov.acme.test")).toBe("https://github.com/acme/trov");
    expect(mailFromAddress({ MAIL_FROM: "Acme <ops@acme.test>" })).toBe("ops@acme.test");
    expect(mailFromAddress({ MAIL_FROM: "nonsense" })).toBe("hello@trov.dev");
    expect(contactEmail({ SUPPORT_NOTIFY_EMAIL: "help@acme.test", MAIL_FROM: "trov@acme.test" })).toBe("help@acme.test");
    expect([legalEntity(ACME), hostedLegal(ACME)]).toEqual(["Acme Corp", false]);
    expect(legalEntity({ TROV_SELF_HOSTED: "true" })).toBeNull();
  });
});

describe("AGPL-3.0 §13 and the terms", () => {
  it("the MCP instructions are unchanged by default, and name the instance's own source and no Terms when self-hosted", () => {
    expect(mcpInstructions("https://trov.dev")).toBe(mcpInstructions("https://trov.dev", { source: `https://trov.dev${SOURCE_PATH}`, terms: true }));
    const self = mcpInstructions("https://trov.acme.test", { source: sourceLink(ACME, "https://trov.acme.test"), terms: hostedLegal(ACME) });
    expect(self).toContain("the source of this version is at https://github.com/acme/trov.");
    expect(self).not.toContain("Terms");
    expect(self).not.toContain("trov.dev");
  });
  it("/source, should the build's rule be missing, goes to TROV_SOURCE_REPO", async () => {
    const res = await worker.fetch(new Request(`https://trov.acme.test${SOURCE_PATH}`), ACME, createExecutionContext());
    expect([res.status, res.headers.get("location")]).toEqual([302, "https://github.com/acme/trov"]);
  });
  it("the Worker's own pages: the hosted foot by default; the source link and the instance's name otherwise", () => {
    const page = errorPage("x");
    expect(forInstance(page, LEGAL_ENTITY)).toBe(page);
    const acme = forInstance(page, "Acme Corp");
    expect(acme).not.toContain(LEGAL_FOOT);
    expect(acme).toContain(`href="${SOURCE_PATH}"`);
    expect(acme).not.toContain(`href="/terms"`);
    expect(acme).toContain(copyrightLine(undefined, "Acme Corp"));
    expect(copyrightLine(2027, "Acme Corp")).toBe("© 2027 Acme Corp");
    expect(legalFoot(null)).not.toContain("©");
  });
  it("the MCP sign-in page served on a self-hosted instance carries its foot", async () => {
    const res = await app.request("/oauth/authorize?response_type=code", {}, ACME);
    const html = await res.text();
    expect(html).not.toContain(LEGAL_ENTITY);
  });
});

describe("mail", () => {
  it("the From header keeps the org's name and uses MAIL_FROM's address", () => {
    expect(platformFrom("Sapling Digest <hello@trov.dev>")).toBe("Sapling Digest <hello@trov.dev>");
    expect(platformFrom("Sapling Digest <hello@trov.dev>", "trov@acme.test")).toBe("Sapling Digest <trov@acme.test>");
  });
  it("a Resend send goes out from MAIL_FROM", async () => {
    const sent: { from?: string }[] = [];
    const fetchImpl = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "m1" });
    }) as typeof fetch;
    const d = deliveryFor(systemCtx(), { ...ACME, NOTIFICATIONS_MODE: "resend", RESEND_API_KEY: "re_test" }, { from: "Acme Digest <hello@trov.dev>", fetchImpl });
    await d.send({ idempotencyKey: "k", userId: "u", to: "a@b.test", subject: "s", html: "h", text: "t" });
    expect(sent[0].from).toBe("Acme Digest <trov@acme.test>");
  });
  it("Org settings › Notifications: the sender is stored with the instance's address; the SPA's default address is accepted", async () => {
    const cookie = await cookieFor("admin-user");
    const put = (from_address: string) => app.request("/api/o/saplinglearn/notifications/settings", {
      method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ from_address }),
    }, ACME);
    expect((await put("Acme Digest <hello@trov.dev>")).status).toBe(200);
    expect((await first<{ from_address: string }>(env.DB, `SELECT from_address FROM notification_settings WHERE org_id = 'org_saplinglearn'`))!.from_address).toBe("Acme Digest <trov@acme.test>");
    expect((await put("Acme <trov@acme.test>")).status).toBe(200);
    const bad = await put("Acme <other@acme.test>");
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toContain("mail is sent from trov@acme.test");
  });
});

describe("billing notices and contact", () => {
  it("name the instance's contact address", () => {
    expect(unavailablePage()).toContain("write to hello@trov.dev");
    expect(unavailablePage("help@acme.test")).toContain("write to help@acme.test");
    expect(enterprisePage("help@acme.test")).toContain(`href="mailto:help@acme.test"`);
  });
  it("GET /api/billing/config's contact is the instance's", async () => {
    const hosted = (await (await app.request("/api/billing/config", {}, e)).json()) as { contact: string };
    const acme = (await (await app.request("/api/billing/config", {}, ACME)).json()) as { contact: string };
    expect([hosted.contact, acme.contact]).toEqual(["mailto:hello@trov.dev", "mailto:trov@acme.test"]);
  });
});

describe("crawlers and hints", () => {
  it("robots.txt and the sitemap name the instance's origin", () => {
    expect(robotsTxt()).toBe(robotsTxt(undefined, SITE_ORIGIN));
    expect(robotsTxt(undefined, "https://trov.acme.test")).toContain("Sitemap: https://trov.acme.test/sitemap.xml");
    expect(sitemapXml("https://trov.acme.test")).toContain("<loc>https://trov.acme.test/");
    expect(sitemapXml("https://trov.acme.test")).not.toContain("trov.dev");
  });
  it("an error hint's trov.dev links point at the instance; unchanged on trov.dev", async () => {
    const hint = API_ERROR_HINTS.unauthorized;
    expect(hintAt(hint, SITE_ORIGIN)).toBe(hint);
    expect(hintAt(hint, "https://trov.acme.test")).toContain("signing in at https://trov.acme.test/");
    const res = await withErrorHint(new Request("https://trov.acme.test/api/x"), Response.json({ error: "unauthorized" }, { status: 401 }), "https://trov.acme.test");
    expect(((await res.json()) as { hint: string }).hint).not.toContain("trov.dev");
  });
});
