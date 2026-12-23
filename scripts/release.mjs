// The GitHub release for the newest version in web/src/releases.ts. Run by .github/workflows/release.yml after CI
// passes on main; needs only Node and the `gh` CLI.
//
//   node scripts/release.mjs --notes     print the notes, and do nothing
//   node scripts/release.mjs <commit>    publish them for <commit>, when there is something new to publish
//
// The first commit that carries version 0.N is tagged v0.N. When a later commit adds a line to the same version, the
// notes differ from the last release's, so that commit gets v0.N.1, then v0.N.2: a tag never moves, and a release never
// claims a change its code does not have. Same notes: nothing to do.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { newest, nextTag } from "./release-core.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function main(arg) {
  const entry = newest(readFileSync(join(ROOT, "CHANGELOG.md"), "utf8"));
  if (!entry) return console.log("The newest entry is Unreleased: nothing to publish.");
  if (arg === "--notes") return console.log(entry.body);
  if (!/^[0-9a-f]{40}$/.test(arg ?? "")) throw new Error("usage: node scripts/release.mjs --notes | <full commit sha>");
  const gh = (args, input) => execFileSync("gh", args, { encoding: "utf8", input });
  const releases = JSON.parse(gh(["api", "repos/{owner}/{repo}/releases?per_page=100"])).map((r) => ({ tag: r.tag_name, body: r.body ?? "" }));
  const tag = nextTag(entry, releases);
  if (!tag) return console.log(`v${entry.version} is out and says all of this: nothing to publish.`);
  gh(["release", "create", tag, "--target", arg, "--title", `${tag.slice(1)}: ${entry.title}`, "--notes-file", "-"], entry.body);
  console.log(`Published ${tag}.`);
}

main(process.argv[2]);
