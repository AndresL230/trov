import type { RepoEnvConfig } from "../../src/repo/config";

export const ENVS: RepoEnvConfig[] = [
  { key: "staging", label: "staging", note: "main", branch: "main", frontendUrl: "https://staging.mossgrove.example.com", apiUrl: "https://api.staging.mossgrove.example.com", healthPath: "/api/health" },
  { key: "production", label: "production", note: "production", branch: "production", frontendUrl: "https://mossgrove.example.com", apiUrl: "https://api.mossgrove.example.com", healthPath: "/api/health" },
];

/** A 64-character stand-in for a real `SAPLING_METRICS_TOKEN` — the length
 *  `openssl rand -hex 32` produces. A short fixture token hid a real leak once:
 *  a name cut to 40 characters still contained a 12-character token WHOLE, so
 *  the scrub matched it; it could not match 40 characters of a 64-character one.
 *  Obviously fake (a fixed arithmetic pattern), so no scanner mistakes it. */
export const LONG_TOKEN = Array.from({ length: 64 }, (_, i) => "0123456789abcdef"[(i * 7 + 3) % 16]).join("");

/** The 8-character fragments of `secret` that appear in `text` — `[]` means not
 *  even a PART of the secret got out, which is the property that matters. */
export function leakedFragments(text: string, secret: string, size = 8): string[] {
  const found: string[] = [];
  for (let i = 0; i + size <= secret.length; i++) {
    const piece = secret.slice(i, i + size);
    if (text.includes(piece) && !found.includes(piece)) found.push(piece);
  }
  return found;
}

interface GraphqlCall { query: string; variables: Record<string, unknown> }

/** A fake api.github.com keyed by path prefix. The GraphQL queries POST to the
 *  same `https://api.github.com/graphql` URL (branches, PR reviews), so a
 *  graphql call is routed by its QUERY TEXT rather than the URL: `"refsGraphql"`
 *  supplies the branches response, `"reviewsGraphql"` the reviews one, and
 *  `"graphql"` any other query — each defaults to an empty-but-valid shape so a
 *  test that cares about none doesn't have to mock them. Every call's body is
 *  parsed and recorded (a test can then assert what the query was filtered
 *  by). A `/compare/...` REST call similarly defaults to a zero-diff shape
 *  rather than the generic `"[]"`, so a test that doesn't care about drift
 *  doesn't have to mock it either.
 *
 *  Shared by `test/repo-reconcile.test.ts` and `test/repo-cron.test.ts` — never
 *  import one `.test.ts` from another, so this lives here. */
export function fakeGithub(routes: Record<string, unknown>): { fetchImpl: typeof fetch; calls: string[]; graphql: GraphqlCall[] } {
  const calls: string[] = [];
  const graphql: GraphqlCall[] = [];
  const EMPTY_REFS = { data: { repository: { refs: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } };
  const EMPTY_OTHER = { data: { repository: null } };
  const EMPTY_REVIEWS = { data: { repository: { pullRequests: { nodes: [] } } } };
  const EMPTY_TAGS = { data: { repository: { tags: { nodes: [] } } } };
  const EMPTY_COMPARE = { ahead_by: 0, behind_by: 0, commits: [] };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url.endsWith("/graphql")) {
      const call = JSON.parse(String(init?.body ?? "{}")) as GraphqlCall;
      graphql.push(call);
      // The releases arm's tags query (`"tagsGraphql"`, src/repo/releases.ts) also reads `refs(refPrefix`: routed first.
      const isTags = typeof call.query === "string" && call.query.includes('refPrefix:"refs/tags/"');
      const isRefs = !isTags && typeof call.query === "string" && call.query.includes("refs(refPrefix");
      // The PR-reviews query (`"reviewsGraphql"`) is the third to share the URL.
      const isReviews = typeof call.query === "string" && call.query.includes("pullRequests(");
      const key = isTags ? "tagsGraphql" : isRefs ? "refsGraphql" : isReviews ? "reviewsGraphql" : "graphql";
      const body = key in routes ? routes[key] : isTags ? EMPTY_TAGS : isRefs ? EMPTY_REFS : isReviews ? EMPTY_REVIEWS : EMPTY_OTHER;
      return new Response(JSON.stringify(body), { status: 200 });
    }
    const hit = Object.keys(routes).find((k) => k !== "graphql" && k !== "refsGraphql" && k !== "reviewsGraphql" && k !== "tagsGraphql" && url.includes(k));
    if (hit) return new Response(JSON.stringify(routes[hit]), { status: 200 });
    return new Response(JSON.stringify(url.includes("/compare/") ? EMPTY_COMPARE : []), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls, graphql };
}

/** Give `orgId` a primary repository and `envs` as its environments — the `org_repos` / `org_environments`
 *  rows an org's dashboard is configured by (what 0042_organizations wrote for Mossgrove; the per-test reset clears them). */
export async function seedOrgRepoConfig(db: D1Database, orgId: string, repo: string, envs: RepoEnvConfig[] = ENVS): Promise<void> {
  const at = "2026-10-06T00:00:00.000Z";
  await db.batch([
    db.prepare(`INSERT INTO org_repos (id, org_id, repo_full_name, is_primary, created_at, created_by) VALUES (?, ?, ?, 1, ?, 'seed')`)
      .bind(`hook_${orgId}`, orgId, repo, at),
    ...envs.map((e, i) => db.prepare(
      `INSERT INTO org_environments (org_id, key, position, label, note, branch, frontend_url, api_url, health_path, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'seed')`,
    ).bind(orgId, e.key, i, e.label, e.note, e.branch, e.frontendUrl, e.apiUrl, e.healthPath, at, at)),
  ]);
}
