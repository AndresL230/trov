// The rules of scripts/release.mjs, with no Node or network in them, so a test can hold them.

/** The newest entry of CHANGELOG.md: its version, title and text. Null for an "Unreleased" one. */
export function newest(changelog) {
  const at = changelog.search(/^## /m);
  if (at < 0) throw new Error("CHANGELOG.md has no version");
  const rest = changelog.slice(at + 3);
  const end = rest.search(/^## /m);
  const section = end < 0 ? rest : rest.slice(0, end);
  const head = /^(\d+\.\d+) \((\d{4}-\d{2}-\d{2})\): (.+)$/m.exec(section.slice(0, section.indexOf("\n")));
  if (!head) return null;
  const body = section.slice(section.indexOf("\n")).trim();
  return { version: head[1], title: head[3], body: `${body}\n\nSelf-hosting? Check out this tag and run \`pnpm run self-host:upgrade\`.` };
}

const same = (a, b) => a.replace(/\r/g, "").trim() === b.replace(/\r/g, "").trim();

/** The tag to publish `entry` under, given the releases there are, or null when the last one already says all of it. */
export function nextTag(entry, releases) {
  const base = `v${entry.version}`;
  const own = releases
    .map((r) => ({ ...r, patch: r.tag === base ? 0 : r.tag.startsWith(`${base}.`) ? Number(r.tag.slice(base.length + 1)) : NaN }))
    .filter((r) => Number.isInteger(r.patch))
    .sort((a, b) => b.patch - a.patch);
  if (!own.length) return base;
  return same(own[0].body, entry.body) ? null : `${base}.${own[0].patch + 1}`;
}
