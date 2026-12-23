import { describe, expect, it } from "vitest";
import { newest, nextTag } from "../scripts/release-core.mjs";

const LOG = `# Changelog

Generated.

## 0.24 (2026-12-22): Try it without an account

A demo.

**Added**

- Demo (#272)

## 0.23 (2026-12-22): Older

Old words.
`;

describe("the GitHub release for the newest version", () => {
  it("is the newest entry only", () => {
    const e = newest(LOG)!;
    expect(e).toMatchObject({ version: "0.24", title: "Try it without an account" });
    expect(e.body).toContain("Demo (#272)");
    expect(e.body).not.toContain("Old words");
  });

  it("is nothing while the newest entry is Unreleased", () => {
    expect(newest(LOG.replace("## 0.24 (", "## Unreleased ("))).toBeNull();
  });

  it("tags a new version, does nothing for the same notes, and gives later lines a patch number", () => {
    const e = newest(LOG)!;
    const old = { tag: "v0.2", body: e.body }; // not a release of 0.24
    expect(nextTag(e, [old])).toBe("v0.24");
    expect(nextTag(e, [old, { tag: "v0.24", body: e.body.replace(/\n/g, "\r\n") }])).toBeNull();
    const more = { ...e, body: `${e.body}\n- One more` };
    expect(nextTag(more, [{ tag: "v0.24", body: e.body }])).toBe("v0.24.1");
    expect(nextTag(more, [{ tag: "v0.24", body: e.body }, { tag: "v0.24.1", body: more.body }])).toBeNull();
    expect(nextTag(e, [{ tag: "v0.24.9", body: "x" }, { tag: "v0.24.10", body: "y" }])).toBe("v0.24.11");
  });
});
