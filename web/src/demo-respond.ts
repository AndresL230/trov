// The demo's answers (docs/architecture/demo.md › How a request is matched): every request the app makes on `/demo/`
// comes here from api.ts `call`, and is answered from the recording (web/src/demo-data/, written by
// scripts/demo/build.mjs). Nothing here reaches the network. The only writes that get this far are Review's verdicts
// (demo-verdicts.ts); api.ts refuses the rest.
//
// A path is matched on its suffix and its sorted query, without what belongs to the viewer (`tz`). A filter that would
// need a recording per combination (the Feed's, the queue's, search) runs here over the whole list. Anything else is the
// same path without its query, and then an ordinary 404, which every screen already shows as "not found".
import { DEMO_SLUG } from "@shared/orgs";
import { importancesFor, isFeedImportanceFilter } from "@shared/ai-core";
import { QUICK_LIMIT_DEFAULT, QUICK_LIMIT_MAX, QUICK_MIN_CHARS, QUICK_TYPES, type QuickHit, type QuickSearchResult, type QuickType } from "@shared/quick-search";
import type { FeedRow } from "@shared/rows";
import type { TicketListItem } from "@shared/tickets";
import { isDemoVerdict } from "./demo";
import { shiftDates, shiftFor, type Shift } from "./demo-dates";
import { createVerdicts } from "./demo-verdicts";

/** One item a search finds: type, id, heading, words, status, by, at, color (scripts/demo/build.mjs). */
interface SearchRow { t: QuickType; i: string; h: string; x: string; s: string | null; b: string | null; a: string | null; c?: string | null }
type Answers = Record<string, unknown>;
type Thread = { group: string; updatedAt: string };
interface Core extends Answers { "@recordedAt": string; "@day": string; "@index": Record<string, string>; "@files": Record<string, string> }

/** Query parameters that say who is looking, not what is asked for. */
const VIEWER_PARAMS = new Set(["tz", "refresh"]);
const TENANT = `/api/o/${DEMO_SLUG}`;
/** A tenant address of bytes, inside an answer. */
const BYTES = new RegExp(`${TENANT}(/(?:raw/a|img)/[^"\\\\?]+)`, "g");
const NOWHERE = "data:,";

/** `/api/o/demo/feed?tz=60&limit=5` → `{ path: "/feed", q }`, `key` = the path with what is left of the query, sorted. */
export function demoKey(url: string): { path: string; q: URLSearchParams; key: string } {
  const at = url.indexOf("?");
  let path = at < 0 ? url : url.slice(0, at);
  if (path.startsWith(`${TENANT}/`)) path = path.slice(TENANT.length);
  const q = new URLSearchParams(at < 0 ? "" : url.slice(at + 1));
  for (const p of VIEWER_PARAMS) q.delete(p);
  q.sort();
  const qs = q.toString();
  return { path, q, key: qs ? `${path}?${qs}` : path };
}

const words = (q: string): string[] => q.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, " ").trim().split(/\s+/).filter(Boolean).slice(0, 6);
/** How well a row answers the words: 0 = not at all; every word must be in it, and one in its title counts most. */
function score(r: SearchRow, toks: string[]): number {
  const h = ` ${r.h.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, " ")}`, x = ` ${r.x.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, " ")}`;
  let n = 0;
  for (const t of toks) {
    if (h.includes(` ${t}`)) n += 10;
    else if (r.t === "ticket" && r.i === t) n += 20;
    else if (x.includes(` ${t}`)) n += 1;
    else return 0;
  }
  return n;
}
/** A few words around the first match. */
function snippet(text: string, toks: string[], len = 110): string | null {
  if (!text) return null;
  const low = text.toLowerCase();
  const at = Math.max(0, Math.min(...toks.map((t) => low.indexOf(t)).filter((i) => i >= 0), text.length));
  const from = at > 40 && at < text.length ? text.lastIndexOf(" ", at - 30) + 1 : 0;
  const cut = text.slice(from, from + len);
  return `${from ? "…" : ""}${cut.trim()}${from + len < text.length ? "…" : ""}`;
}
const newest = (a: SearchRow, b: SearchRow): number => (b.a ?? "").localeCompare(a.a ?? "");

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export interface DemoResponder {
  /** The first part is in: `href` works, and the first screen's reads are answered at once. */
  ready: Promise<void>;
  respond(url: string, init?: RequestInit): Promise<Response>;
  /** Where the bytes behind a tenant URL are (an artifact's preview, an image), or null. */
  file(path: string): string | null;
  /** Requests answered with a 404 because nothing was recorded for them: what the browser check reads. */
  misses: string[];
}

/** `load(part)` gives a part's recorded text; `now` is when the page opened (the dates are moved once). */
export function createDemoResponder(load: (part: string) => Promise<string>, now: Date = new Date()): DemoResponder {
  let shift: Shift | null = null;
  const parts = new Map<string, Promise<Answers>>();
  const part = (name: string): Promise<Answers> => {
    let p = parts.get(name);
    if (!p) {
      p = load(name).then((text) => {
        // Core comes first (every other part is asked for through its index), and it says when it was recorded.
        shift ??= shiftFor(/"@recordedAt":"([^"]+)"/.exec(text)?.[1] ?? now.toISOString(), now, /"@day":"([^"]+)"/.exec(text)?.[1]);
        // A few answers carry a file's whole address (an attachment's thumbnail): it becomes the static file's.
        const local = text.replace(BYTES, (_all, path: string) => files[path] ?? files[decodeURIComponent(path)] ?? NOWHERE);
        return JSON.parse(shiftDates(local, shift)) as Answers;
      });
      p.catch(() => parts.delete(name)); // a chunk that failed to load is asked for again next time
      parts.set(name, p);
    }
    return p;
  };
  const core = (): Promise<Core> => part("core") as Promise<Core>;
  let files: Record<string, string> = {};
  const misses: string[] = [];
  const opened = Date.now();
  const verdicts = createVerdicts({ part, at: () => new Date(now.getTime() + Date.now() - opened).toISOString() });

  /** Ask's thread list says Today / This week by the visitor's clock (src/ai/ask/routes.ts `threadGroup`, on the server's). */
  const regroup = (t: Thread): Thread => {
    if (t.group === "pinned") return t;
    const at = new Date(t.updatedAt);
    return { ...t, group: at.toDateString() === now.toDateString() ? "today" : now.getTime() - at.getTime() < 7 * 86_400_000 ? "week" : "earlier" };
  };
  /** A recorded answer by its exact key, or undefined. */
  async function recorded(key: string): Promise<unknown> {
    const c = await core();
    if (!key.startsWith("@") && Object.prototype.hasOwnProperty.call(c, key)) return c[key];
    const where = Object.prototype.hasOwnProperty.call(c["@index"], key) ? c["@index"][key] : null;
    if (!where) return undefined;
    const body = (await part(where))[key] as { $like?: string; $set?: Answers } | undefined;
    if (key === "/ask/threads" || key === "/ask/shared") return { threads: (body as unknown as { threads: Thread[] }).threads.map(regroup) };
    // A Repo scope is kept as what it changes in the whole repository's answer.
    return body?.$like ? { ...((await recorded(body.$like)) as Answers), ...body.$set } : body;
  }
  const rows = async (): Promise<SearchRow[]> => ((await recorded("/search")) as SearchRow[] | undefined) ?? [];

  async function quick(q: string, types: readonly string[], limit: number, recent = false): Promise<QuickSearchResult> {
    const toks = words(q);
    const out: QuickSearchResult = { q, groups: [] };
    if (!recent && (q.trim().length < QUICK_MIN_CHARS || !toks.length)) return out;
    const all = await rows();
    for (const type of QUICK_TYPES) {
      if (types.length && !types.includes(type)) continue;
      const of = all.filter((r) => r.t === type);
      const found = toks.length ? of.map((r) => ({ r, n: score(r, toks) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || newest(a.r, b.r)).map((x) => x.r) : [...of].sort(newest);
      const hits = found.slice(0, limit).map((r): QuickHit => ({ type, id: r.i, title: r.h, snippet: snippet(r.x, toks), status: r.s, by: r.b, at: r.a, ...(type === "person" ? { color: r.c ?? null, avatar_url: null } : {}) }));
      if (hits.length) out.groups.push({ type, hits });
    }
    return out;
  }

  /** The Search screen: the best few with their words, the rest as pointers (src/tools/reads.ts `query`). */
  async function search(q: URLSearchParams): Promise<unknown> {
    const toks = words(q.get("q") ?? ""), types = (q.get("types") ?? "doc,decision,feed,sprint,artifact").split(",");
    const found = toks.length ? (await rows()).filter((r) => types.includes(r.t)).map((r) => ({ r, n: score(r, toks) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || newest(a.r, b.r)) : [];
    return { result: {
      primary: found.slice(0, 3).map(({ r, n }) => ({ type: r.t, id: r.i, title: r.h, section: null, space: null, body: r.x, authority: "live", current_version: null, pending_version: null, staged_body: null, confidence: null, updated_at: r.a, updated_by: r.b, score: n })),
      pointers: found.slice(3, 20).map(({ r, n }) => ({ type: r.t, id: r.i, title: r.h, snippet: snippet(r.x, toks) ?? "", authority: "live", score: n })),
      meta: { engine: "fts5", total: found.length },
    } };
  }

  /** The Feed's filters, as src/tools/reads.ts `get_feed` runs them. */
  async function feed(q: URLSearchParams): Promise<unknown> {
    const all = (await recorded("/feed?limit=500")) as { feed: (FeedRow & { importance?: string; tags?: string[] })[] };
    const author = q.get("author"), about = q.get("about") === "1", want = q.get("importance");
    const tags = (q.get("tags") ?? "").split(",").filter(Boolean);
    const rated = isFeedImportanceFilter(want) ? importancesFor(want) : null;
    let list = all.feed.filter((f) => (!author || f.author === author || (about && f.ai?.subject === author))
      && (!tags.length || tags.some((t) => f.tags?.includes(t))) && (!rated || (rated as string[]).includes(f.importance ?? "")));
    if (q.get("order") === "importance") {
      const rank = (f: { importance?: string }): number => (f.importance === "breaking" ? 0 : f.importance === "notable" ? 1 : 2);
      list = [...list].sort((a, b) => rank(a) - rank(b)); // stable: time stays the tiebreak
    }
    return { ...all, feed: list.slice(0, Math.min(500, Math.max(1, Number(q.get("limit")) || 50))) };
  }

  /** The queue's filters, as src/tools/reads.ts `list_tickets` runs them. */
  async function tickets(q: URLSearchParams): Promise<unknown> {
    const all = (await recorded("/tickets?seg=all")) as { tickets: TicketListItem[] };
    const me = ((await recorded("/auth/me")) as { handle: string }).handle;
    const seg = q.get("seg") ?? "open", who = q.get("assignee") ?? "anyone", category = q.get("category");
    const closed = (t: TicketListItem): boolean => t.status === "done" || t.status === "declined";
    return { tickets: all.tickets.filter((t) => (seg === "all" || closed(t) === (seg === "closed")) && (!category || category === "all" || t.category === category)
      && (who === "anyone" || (who === "me" ? t.assignees.includes(me) : t.assignees.length === 0))) };
  }

  /** The conversations whose title or words hold `q`. */
  async function threads(q: string): Promise<unknown> {
    const mine = (await recorded("/ask/threads")) as { threads: { id: number; title: string }[] };
    const toks = words(q);
    const hits: unknown[] = [];
    for (const t of toks.length ? mine.threads : []) {
      const d = (await recorded(`/ask/threads/${t.id}`)) as { messages?: { text?: string }[] } | undefined;
      const text = (d?.messages ?? []).map((m) => m.text ?? "").join(" ");
      const n = score({ t: "feed", i: "", h: t.title, x: text, s: null, b: null, a: null }, toks);
      if (n) { const s = snippet(text, toks); hits.push({ thread: t, snippet: s ? { text: s, matches: [] } : null, matchCount: toks.length }); }
    }
    return { hits };
  }

  async function answer(url: string, init: RequestInit): Promise<Response> {
    const { path, q, key } = demoKey(url);
    if (init.method === "POST" && isDemoVerdict(path)) {
      const v = await verdicts.give(path, String(init.body ?? ""));
      return json(v.body, v.status);
    }
    // Two reads the app sends as a POST or asks about something typed.
    if (path === "/ask/peek") {
      const all = (await recorded("/ask/peek")) as Record<string, unknown>;
      let refs: string[] = [];
      try { refs = (JSON.parse(String(init.body)) as { refs?: string[] }).refs ?? []; } catch { /* no refs */ }
      return json({ items: refs.map((ref) => all[ref] ?? { ref, hidden: true }) });
    }
    if (path === "/api/orgs/slug-check" || path === "/auth/handle-check") return json({ available: true });
    if (path === "/search/quick") return json({ result: await quick(q.get("q") ?? "", (q.get("types") ?? "").split(",").filter(Boolean), Math.min(QUICK_LIMIT_MAX, Number(q.get("limit")) || QUICK_LIMIT_DEFAULT)) });
    if (/^\/projects\/[^/]+\/candidates$/.test(path)) {
      const type = q.get("type"), pinnable = ["ticket", "doc", "decision", "sprint", "artifact"];
      const text = q.get("q") ?? "";
      return json({ result: await quick(text, type && pinnable.includes(type) ? [type] : pinnable, QUICK_LIMIT_MAX, text.trim().length < QUICK_MIN_CHARS) });
    }
    if (path === "/search") return json(await search(q));
    if (path === "/feed") return json(await feed(q));
    if (path === "/tickets") return json(await tickets(q));
    if (path === "/ask/threads" && q.has("q")) return json(await threads(q.get("q") ?? ""));
    // No artifact hangs from a ticket the recording has none for.
    const body = (await recorded(key)) ?? (path === "/artifacts" && q.has("ticket") ? { artifacts: [] } : undefined) ?? (key !== path ? await recorded(path) : undefined);
    if (body !== undefined) return json(body);
    misses.push(key);
    return json({ error: "not_found" }, 404);
  }

  return {
    ready: core().then((c) => { files = c["@files"]; }),
    respond: async (url, init = {}) => {
      if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const res = await answer(url, init);
      if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return res;
    },
    file: (path) => files[path] ?? null,
    misses,
  };
}
