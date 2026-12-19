// A plan refusal's hint on someone's own instance (TROV_SELF_HOSTED, SELF_HOSTING.md): there are no plans to buy,
// so `plan_limit` / `plan_feature` send the person to the instance's admin instead of to trov.dev's pricing, over
// the HTTP API and in every MCP tool error. On trov.dev every hint is the text it always was, and an MCP tool
// error is passed back unread.
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildTrovMcpServer, localToolError } from "../src/mcp";
import { withErrorHint } from "../src/error-hints";
import type { Env } from "../src/env";
import { API_ERROR_HINTS, MCP_ERROR_HINTS, MCP_UNAUTHORIZED_HINT, STATUS_HINTS, instanceHint, mcpErrorHint } from "@shared/error-hints";
import { planRefusal } from "@shared/plans";
import { bearerCtx } from "./helpers/tenant";
import { seedPerson } from "./helpers/persons";

const e = env as unknown as Env;
const TROV_DEV = { origin: "https://trov.dev", selfHosted: false };
const OWN = { origin: "https://trov.example.com", selfHosted: true };
const PLAN_HINTS = [MCP_ERROR_HINTS.plan_limit, MCP_ERROR_HINTS.plan_feature, API_ERROR_HINTS.plan_limit, API_ERROR_HINTS.plan_feature, STATUS_HINTS[402]];

describe("instanceHint", () => {
  it("is every hint as it was on trov.dev", () => {
    for (const h of [...Object.values(MCP_ERROR_HINTS), ...Object.values(API_ERROR_HINTS), MCP_UNAUTHORIZED_HINT]) expect(instanceHint(h, TROV_DEV)).toBe(h);
    expect(instanceHint(MCP_ERROR_HINTS.plan_limit, {})).toBe(MCP_ERROR_HINTS.plan_limit);
  });
  it("on a self-hosted instance: plan refusals name its admin and no trov.dev page", () => {
    for (const h of PLAN_HINTS) {
      const own = instanceHint(h, OWN);
      expect(own).not.toBe(h);
      expect(own).not.toMatch(/trov\.dev|pricing|upgrade|\bplans?\b/i);
      expect(own).toMatch(/instance's admin/);
    }
    // Retrying still does not help, and nothing was written.
    expect(instanceHint(MCP_ERROR_HINTS.plan_limit, OWN)).toMatch(/retrying will not help and nothing was written/);
    expect(instanceHint(API_ERROR_HINTS.plan_limit, OWN)).toMatch(/`message` names the limit/);
  });
  it("on a self-hosted instance: every other hint only has its links moved to the instance", () => {
    expect(instanceHint(MCP_UNAUTHORIZED_HINT, OWN)).toBe(MCP_UNAUTHORIZED_HINT.replace("https://trov.dev", "https://trov.example.com"));
    expect(instanceHint(MCP_ERROR_HINTS.not_found, OWN)).toBe(MCP_ERROR_HINTS.not_found);
  });
  it("on a hosted copy at another address: plan hints keep their words, their link moves", () => {
    expect(instanceHint(MCP_ERROR_HINTS.plan_limit, { origin: "https://trov.example.com", selfHosted: false }))
      .toBe(MCP_ERROR_HINTS.plan_limit.replace("https://trov.dev/pricing", "https://trov.example.com/pricing"));
  });
});

describe("HTTP: a 402 plan_limit", () => {
  const refusal = planRefusal({ plan: "free", overrides: {}, status: "active" }, "repositories", 1)!;
  const req = new Request("https://trov.example.com/x");
  it("keeps trov.dev's hint on trov.dev", async () => {
    const r = await withErrorHint(req, Response.json(refusal, { status: 402 }), "https://trov.dev");
    expect(await r.json()).toEqual({ ...refusal, hint: API_ERROR_HINTS.plan_limit });
  });
  it("names the instance's admin on a self-hosted one, and keeps the refusal whole", async () => {
    const r = await withErrorHint(req, Response.json(refusal, { status: 402 }), "https://trov.example.com", true);
    expect(r.status).toBe(402);
    const body = await r.json() as Record<string, unknown>;
    expect(body).toEqual({ ...refusal, hint: instanceHint(API_ERROR_HINTS.plan_limit, OWN) });
    expect(JSON.stringify(body)).not.toMatch(/trov\.dev/);
  });
});

describe("MCP: localToolError", () => {
  const out = (code: string) => ({ content: [{ type: "text" as const, text: JSON.stringify({ error: "x", code, hint: mcpErrorHint(code) }) }], isError: true as const });
  it("returns trov.dev's output itself, unread", () => {
    const o = out("plan_limit");
    expect(localToolError(o, TROV_DEV)).toBe(o);
  });
  it("swaps a plan refusal's hint on a self-hosted instance and keeps every other field", () => {
    for (const code of ["plan_limit", "plan_feature"]) {
      const got = localToolError(out(code), OWN);
      expect(got.isError).toBe(true);
      expect(JSON.parse(got.content[0].text)).toEqual({ error: "x", code, hint: instanceHint(MCP_ERROR_HINTS[code], OWN) });
      expect(got.content[0].text).not.toMatch(/trov\.dev/);
    }
  });
  it("leaves a success, a hint with nothing to swap and a non-JSON text alone", () => {
    const ok = { content: [{ type: "text" as const, text: JSON.stringify({ hint: MCP_ERROR_HINTS.plan_limit }) }] };
    expect(localToolError(ok, OWN)).toBe(ok);
    const nf = out("not_found");
    expect(localToolError(nf, OWN)).toBe(nf);
    const plain = { content: [{ type: "text" as const, text: "no notes" }], isError: true as const };
    expect(localToolError(plain, OWN)).toBe(plain);
  });
});

describe("MCP: a refused call on a self-hosted instance, end to end", () => {
  it("a tool's plan_limit carries the instance's hint, and no sandbox tool is listed without the runner", async () => {
    // Every organization of a self-hosted instance reads as Enterprise; its admin can still cap one (Platform › Access).
    await seedPerson("arti-author");
    await env.DB.prepare(`UPDATE orgs SET plan_overrides = '{"artifact_bytes":0}' WHERE id = 'org_saplinglearn'`).run();
    const own: Env = { ...e, TROV_SELF_HOSTED: "true", PUBLIC_ORIGIN: "https://trov.example.com", SANDBOX: undefined };
    const server = buildTrovMcpServer(own, await bearerCtx("arti-author"), { origin: "https://trov.example.com", orgSlug: null, sandboxes: true });
    const client = new Client({ name: "test", version: "1.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);
    try {
      const { tools } = await client.listTools();
      expect(tools.some((t) => t.name.startsWith("sandbox_"))).toBe(false);
      const res = await client.callTool({ name: "upload_asset", arguments: { title: "Auth flow", kind: "markdown", content: "# Auth", area: "auth", repo: "", visibility: "org" } }) as { content: { text: string }[]; isError?: boolean };
      expect(res.isError).toBe(true);
      const body = JSON.parse(res.content[0].text) as { code?: string; hint?: string };
      expect(body.code).toBe("plan_limit");
      expect(body.hint).toBe(instanceHint(MCP_ERROR_HINTS.plan_limit, OWN));
      expect(res.content[0].text).not.toMatch(/trov\.dev/);
    } finally {
      await client.close();
      await server.close();
    }
  });
  it("the same refusal on trov.dev keeps trov.dev's hint", async () => {
    await seedPerson("arti-author");
    await env.DB.prepare(`UPDATE orgs SET plan_overrides = '{"artifact_bytes":0}' WHERE id = 'org_saplinglearn'`).run();
    const hosted: Env = { ...e, PUBLIC_ORIGIN: "https://trov.dev" };
    const server = buildTrovMcpServer(hosted, await bearerCtx("arti-author"), { origin: "https://trov.dev", orgSlug: null });
    const client = new Client({ name: "test", version: "1.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);
    try {
      const res = await client.callTool({ name: "upload_asset", arguments: { title: "Auth flow", kind: "markdown", content: "# Auth", area: "auth", repo: "", visibility: "org" } }) as { content: { text: string }[] };
      expect(JSON.parse(res.content[0].text)).toMatchObject({ code: "plan_limit", hint: MCP_ERROR_HINTS.plan_limit });
    } finally {
      await client.close();
      await server.close();
    }
  });
});
