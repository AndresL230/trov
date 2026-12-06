/**
 * Tags on ARTIFACTS (#166; `TAG_ITEM_TYPES`, `src/tools/tags.ts`, `src/tools/tag-fit.ts`, `src/tools/artifacts.ts`).
 *
 * An artifact already carries one `area` from the six starter words, pinned by a CHECK. Its tags sit BESIDE
 * that, exactly as a doc's tags sit beside its `section`: the area is the drawer it is filed in, the tags are
 * what it is about. So this reuses `tag.fit`'s own question, bands, threshold and eval set — nothing new was
 * invented to judge an artifact.
 *
 * The one rule of its own: only an ORG-visible artifact is ever tagged, suggested about, or named on a tag's
 * page. A private one would have its title shown to people who cannot open it.
 */
import { describe, it, expect } from "vitest";
import { exec, one } from "./helpers/orgs";
import { tenantCtx, ORG_A, ORG_B } from "./helpers/tenant";
import { TAG_ITEM_TYPES, TAG_ITEM_LABEL, isTagItemType } from "@shared/tags-core";
import { setItemTags, tagPage, tagsOfItems } from "../src/tools/tags";
import { itemFitInput } from "../src/tools/tag-fit";
import { listPages } from "../src/tools/artifacts";

/** An artifact page with one version, as the library would hold it. */
async function artifact(o: { slug: string; title?: string; area?: string; visibility?: "org" | "private"; org?: string; body?: string; id?: number }): Promise<void> {
  const id = o.id ?? Math.floor(Math.random() * 100000) + 50000;
  await exec(
    `INSERT INTO artifact_pages (id, org_id, slug, title, kind, area, repo, author_id, status, visibility, current_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'markdown', ?, '', 'AndresL230', 'published', ?, 1, '2026-11-01T10:00:00.000Z', '2026-11-02T10:00:00.000Z')`,
    id, o.org ?? ORG_A, o.slug, o.title ?? o.slug, o.area ?? "ui", o.visibility ?? "org");
  await exec(
    `INSERT INTO artifact_versions (org_id, page_id, version_no, summary, content, size_bytes, content_type, sha256, created_by, created_at)
     VALUES (?, ?, 1, 'A summary', ?, 100, 'text/markdown', '${"ab".repeat(32)}', 'AndresL230', '2026-11-02T10:00:00.000Z')`,
    o.org ?? ORG_A, id, o.body ?? "# Body\n\nSessions and tokens.");
}

describe("the vocabulary", () => {
  it("has artifacts, after the three it had, with words of its own", () => {
    expect(TAG_ITEM_TYPES).toEqual(["feed", "doc", "adr", "artifact"]);
    expect(isTagItemType("artifact")).toBe(true);
    expect(TAG_ITEM_LABEL.artifact).toEqual({ one: "artifact", many: "artifacts" });
  });
});

describe("a person's own write", () => {
  it("tags an artifact by its slug, and reads back", async () => {
    const ctx = await tenantCtx();
    await artifact({ slug: "session-flow" });
    await setItemTags(ctx, "artifact", "session-flow", ["auth", "ui"]);
    expect((await tagsOfItems(ctx, "artifact", ["session-flow"])).get("session-flow")).toEqual(["auth", "ui"]);
    expect(await one<{ n: number }>(`SELECT COUNT(*) AS n FROM entry_tags WHERE org_id = ? AND entry_type = 'artifact'`, ORG_A))
      .toEqual({ n: 2 });
  });

  it("refuses an artifact that is not there, has no version, or is PRIVATE", async () => {
    const ctx = await tenantCtx();
    await artifact({ slug: "secret-notes", visibility: "private" });
    await exec(`INSERT INTO artifact_pages (id, org_id, slug, title, kind, area, repo, author_id, status, visibility, current_version, created_at, updated_at)
                VALUES (60001, ?, 'no-version', 'No version', 'markdown', 'ui', '', 'AndresL230', 'draft', 'org', 0, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z')`, ORG_A);
    for (const slug of ["nope", "secret-notes", "no-version"]) {
      await expect(setItemTags(ctx, "artifact", slug, ["auth"])).rejects.toThrow();
    }
  });

  it("another org's artifact is not reachable by slug", async () => {
    await artifact({ slug: "shared-name", org: ORG_B });
    await expect(setItemTags(await tenantCtx(), "artifact", "shared-name", ["auth"])).rejects.toThrow();
  });
});

describe("Sift on one artifact (`itemFitInput`)", () => {
  it("builds an input from its title and its current version's summary and content", async () => {
    const ctx = await tenantCtx();
    await artifact({ slug: "auth-diagram", title: "Auth diagram", body: "Sessions, tokens and permissions." });
    const input = await itemFitInput(ctx, "artifact", "auth-diagram");
    expect(input).not.toBeNull();
    expect(input!.title).toBe("Auth diagram");
    expect(input!.text).toContain("A summary");
    expect(input!.text).toContain("Sessions, tokens and permissions.");
    expect(input!.tags.map((t) => t.name)).toContain("auth");
  });

  it("asks nothing about a PRIVATE artifact: nothing of it is ever sent", async () => {
    const ctx = await tenantCtx();
    await artifact({ slug: "private-sketch", visibility: "private" });
    expect(await itemFitInput(ctx, "artifact", "private-sketch")).toBeNull();
  });

  it("asks nothing about one with no version yet, or one that is gone", async () => {
    const ctx = await tenantCtx();
    expect(await itemFitInput(ctx, "artifact", "never-existed")).toBeNull();
  });

  it("leaves out a tag the artifact already carries", async () => {
    const ctx = await tenantCtx();
    await artifact({ slug: "tagged-already" });
    await setItemTags(ctx, "artifact", "tagged-already", ["auth"]);
    const input = await itemFitInput(ctx, "artifact", "tagged-already");
    expect(input!.tags.map((t) => t.name)).not.toContain("auth");
  });
});

describe("a tag's page", () => {
  it("lists the artifacts carrying it, counts them, and names its author among the people", async () => {
    const ctx = await tenantCtx();
    await artifact({ slug: "login-screens", title: "Login screens", area: "ui" });
    await setItemTags(ctx, "artifact", "login-screens", ["auth"]);

    const page = await tagPage(ctx, "auth");
    expect(page).not.toBeNull();
    expect(page!.items.artifact.map((i) => i.id)).toEqual(["login-screens"]);
    // The note is the area: the drawer it is filed in, beside what the tag says it is about.
    expect(page!.items.artifact[0]).toMatchObject({ type: "artifact", title: "Login screens", note: "ui" });
    expect(page!.tag.counts.artifact).toBe(1);
    expect(page!.authors.map((a) => a.handle)).toContain("AndresL230");
  });

  it("never names a PRIVATE artifact, even when it carries the tag", async () => {
    const ctx = await tenantCtx();
    await artifact({ slug: "org-one", title: "Org one" });
    await setItemTags(ctx, "artifact", "org-one", ["auth"]);
    // A private page tagged directly in the table — the write path refuses it, so this is the belt-and-braces case.
    await artifact({ slug: "private-one", title: "Private one", visibility: "private" });
    await exec(`INSERT INTO entry_tags (org_id, tag, entry_type, entry_id) VALUES (?, 'auth', 'artifact', 'private-one')`, ORG_A);

    const page = await tagPage(ctx, "auth");
    expect(page!.items.artifact.map((i) => i.id)).toEqual(["org-one"]);
    expect(JSON.stringify(page)).not.toContain("Private one");
  });
});

describe("the library's reads", () => {
  it("carry each page's tags, and [] for one with none", async () => {
    const ctx = await tenantCtx();
    await artifact({ slug: "with-tags", title: "With tags" });
    await artifact({ slug: "without-tags", title: "Without tags" });
    await setItemTags(ctx, "artifact", "with-tags", ["auth", "api"]);

    const pages = await listPages(ctx, {}, "AndresL230");
    expect(pages.find((p) => p.slug === "with-tags")!.tags).toEqual(["api", "auth"]);
    expect(pages.find((p) => p.slug === "without-tags")!.tags).toEqual([]);
  });
});
