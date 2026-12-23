// What the demo's recording must never hold (docs/architecture/demo.md › What must not be in it). Run by the build
// before it writes, and by test/demo.snapshot.test.ts over the committed files. Pure: no Node, no network.

/** Addresses a made-up person may have: the reserved example domains, and their subdomains. */
const EXAMPLE_DOMAIN = /(?:^|\.)(?:example\.(?:com|org|net)|example)$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;

/** [what it is, the pattern]. */
const NEVER = [
  ["a Trov or Canopy token", /\b(?:trov|canopy)_(?:mcp|oat|ort)_[A-Za-z0-9]/],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,})/],
  ["an API key", /\b(?:sk-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{8,}|rk_live_|whsec_|AKIA[0-9A-Z]{12,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-|dtn_[a-z0-9]{10,}|re_[A-Za-z0-9]{12,}_)/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a JWT", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./],
  ["the seed's owner handle", /AnyaL512/i],
  ["a seed handle that reads as a GitHub login", /Joel-Amaro|Ruiz-Lara|lmhart|Dusky-Otter|\bsanneo\b/i],
  ["a real organization or person", /sapling|\bandres\b|andresl|recost/i],
  ["this machine's address", /127\.0\.0\.1:\d|localhost:87\d\d/],
  ["the recorder's placeholder key", /demo-recorder/],
  ["a third party's picture", /avatars\.githubusercontent\.com|googleusercontent\.com|gravatar\.com/i],
  ["a test label", /\bE2E: |dev-seed-|seed-session/],
];

/** Every problem in `texts` (`{ name: text }`), as sentences; empty = clean. */
export function snapshotProblems(texts) {
  const out = [];
  const around = (t, i) => t.slice(Math.max(0, i - 40), i + 60).replace(/\s+/g, " ");
  for (const [name, text] of Object.entries(texts)) {
    for (const m of text.matchAll(EMAIL)) if (!EXAMPLE_DOMAIN.test(m[1])) out.push(`${name}: an address outside the example domains: ${m[0]}`);
    for (const [what, re] of NEVER) { const m = re.exec(text); if (m) out.push(`${name}: ${what}: …${around(text, m.index)}…`); }
    // An epoch number would not be moved with the dates (web/src/demo-dates.ts moves ISO text only).
    const n = /[:[,](1[6-9]\d{8}(?:\d{3})?)(?=[,}\]])/.exec(text);
    if (n) out.push(`${name}: a clock reading as a number, which the date shift does not move: …${around(text, n.index)}…`);
  }
  return out;
}
