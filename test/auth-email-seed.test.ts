/**
 * canopy-email.md §7 (Addresses): the teammate email is seeded at first login
 * from GET /user/emails (primary + verified), written only when the row has no
 * address yet, never overwriting a user- or admin-edited value.
 */
import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { getPrimaryEmail } from "../src/auth/github";
import { recordSignIn, getPerson } from "../src/auth/persons";
import { seedPerson } from "./helpers/persons";

import { platformCtx } from "./helpers/tenant";
const jsonFetch = (status: number, body: unknown): typeof fetch =>
  (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;

describe("getPrimaryEmail", () => {
  it("returns the primary + verified address even when the profile email is private (noreply alias present)", async () => {
    const f = jsonFetch(200, [
      { email: "12345+joel@users.noreply.github.com", primary: false, verified: true, visibility: null },
      { email: "joel@example.com", primary: true, verified: true, visibility: "private" },
    ]);
    expect(await getPrimaryEmail("tok", f)).toBe("joel@example.com");
  });
  it("ignores a primary address that is not verified", async () => {
    const f = jsonFetch(200, [{ email: "x@example.com", primary: true, verified: false }]);
    expect(await getPrimaryEmail("tok", f)).toBeNull();
  });
  it("returns null on a non-2xx response", async () => {
    expect(await getPrimaryEmail("tok", jsonFetch(403, { message: "scope" }))).toBeNull();
  });
});

describe("recordSignIn — email written on first sign-in only", () => {
  it("first sign-in seeds a non-null email", async () => {
    await seedPerson("joel", { email: null });
    await recordSignIn(platformCtx(), "joel", { provider: "github", avatar_url: "https://a/img.png", email: "joel@example.com" });
    expect((await getPerson(platformCtx(), "joel"))!.email).toBe("joel@example.com");
  });
  it("a later sign-in never overwrites an existing address, even if the provider now reports a different one", async () => {
    await seedPerson("joel", { email: null });
    await recordSignIn(platformCtx(), "joel", { provider: "github", avatar_url: "https://a/img.png", email: "joel@example.com" });
    await env.DB.prepare(`UPDATE persons SET email = 'edited@example.com' WHERE handle = 'joel'`).run();
    await recordSignIn(platformCtx(), "joel", { provider: "github", avatar_url: "https://a/img.png", email: "new@github.example" });
    const r = (await getPerson(platformCtx(), "joel"))!;
    expect(r.email).toBe("edited@example.com");
    expect(r.name).toBe("joel"); // and a sign-in never writes the name (0036 PART B)
  });
  it("a sign-in with no address available leaves the column null, and a later sign-in with one fills it", async () => {
    await seedPerson("joel", { email: null });
    await recordSignIn(platformCtx(), "joel", { provider: "github", avatar_url: null, email: null });
    expect((await getPerson(platformCtx(), "joel"))!.email).toBeNull();
    await recordSignIn(platformCtx(), "joel", { provider: "github", avatar_url: null, email: "joel@example.com" });
    expect((await getPerson(platformCtx(), "joel"))!.email).toBe("joel@example.com");
  });
});
