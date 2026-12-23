// Who the demo's example is about, and the words that must not reach it (docs/architecture/demo.md › The people).
//
// The dev seed's handles look like real GitHub logins, and one organization id is a real one's name. The demo is public,
// so the recording swaps them for plain first names before anything is written.
export const SEED_ORG = "org_saplinglearn", SEED_SLUG = "mossgrove", DEMO_SLUG = "demo";
/** Who the visitor is. An ordinary MEMBER: every working screen, and none of the admin's (keys, invites, billing). */
export const SEED_VIEWER = "AnyaL512";
export const SEED_OWNER = "Joel-Amaro-Ruiz-Lara";

/** seed handle or login → the demo's. */
export const DEMO_HANDLES = {
  "AnyaL512": "anya", "Joel-Amaro-Ruiz-Lara": "joel", "lmhart-dev": "leah", "Dusky-Otter": "jasper",
  "sanneo": "sanne", "priya-n": "priya", "omar-h": "omar", "priya-example": "priya", "omar-example": "omar",
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SWAPS = [
  // The four that read as logins, wherever they are (a slug, a session's name, an encoded ref); the short ones only as
  // a whole word (`priya-n` is also the start of a name).
  ...Object.entries(DEMO_HANDLES).map(([from, to], i) => [new RegExp(i < 4 ? esc(from) : `(?:(?<![A-Za-z0-9-])|(?<=%[0-9A-F]{2}))${esc(from)}(?![A-Za-z0-9-])`, "gi"), to]),
  // The seed links some of its pull requests to Trov's own repository.
  [/AndresL230\/trov/g, "Mossgrove/mossgrove"],
  [new RegExp(SEED_ORG, "g"), "org_demo"],
  // The organization's own address: `/demo/`. (`mossgrove-architecture` and `Mossgrove/mossgrove` are a page and a repository.)
  [new RegExp(`"slug":"${SEED_SLUG}"`, "g"), `"slug":"${DEMO_SLUG}"`],
  [new RegExp(`/api/o/${SEED_SLUG}(?=/)`, "g"), `/api/o/${DEMO_SLUG}`],
  // A hold's id is hexadecimal everywhere but in the seed; the app ignores a click on any other (main.ts `holdRelease`).
  [/"id":"seed-([a-z0-9-]+)"/g, (_all, name) => `"id":"${Array.from(name, (c) => c.charCodeAt(0).toString(16)).join("")}"`],
  // The seed's own labels, where a screen shows them (a session's name, a sandbox's).
  [/\bseed-session-/g, "a41f-"], [/\be2e-(?=(?:priya|anya|joel|sana)-)/g, ""], [/\bdev-seed-/g, ""],
  [/http:\/\/(?:127\.0\.0\.1|localhost):\d+\/mossgrove\//g, `/${DEMO_SLUG}/`],
];
/** Recorded text with the seed's people and addresses replaced. */
export const cleanText = (text) => SWAPS.reduce((t, [re, to]) => t.replace(re, to), text);

/** The last rows: the viewer is a member and somebody else owns the organization; the test names in the agent-links
 *  layer become titles a person would write. */
export function viewerStatements() {
  const role = (handle, r) => `UPDATE memberships SET role = '${r}' WHERE org_id = '${SEED_ORG}' AND user_id = '${handle}'`;
  const title = (id, t) => `UPDATE chat_threads SET title = '${t}' WHERE org_id = '${SEED_ORG}' AND id = ${id}`;
  return [
    // Home's "Docs promoted": the seeded versions carry no promotion time (scripts/seed-dev.mjs does the same).
    "UPDATE doc_versions SET promoted_at = created_at WHERE status = 'promoted' AND promoted_at IS NULL",
    "UPDATE orgs SET promotions_timed_at = '2000-01-01T00:00:00.000Z'",
    role(SEED_VIEWER, "member"), role(SEED_OWNER, "owner"),
    title(6401, "Following the export work"), title(6402, "Does the export pass on staging?"), title(6403, "Join the link about PR #185"),
    title(6404, "Link me with Melina about the rate limit"), title(6405, "What is link #1 about?"), title(6406, "Where the class-code fix stands"), title(6407, "Join Priya on ticket #41"),
  ];
}
