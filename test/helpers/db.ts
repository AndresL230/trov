// Raw D1 helpers for FIXTURES and assertions: a test may read and write `env.DB` directly (production
// code may not — it goes through a context, src/data/). These are what src/db.ts exported before the
// data layer; they live here so no production module keeps a query helper that takes a bare D1 handle.
export { nowIso } from "../../src/db";

export type DB = D1Database;

/** First row of a query, or null. */
export async function first<T>(db: DB, query: string, ...params: unknown[]): Promise<T | null> {
  return (await db.prepare(query).bind(...params).first<T>()) ?? null;
}

/** All rows of a query (empty array if none). */
export async function all<T>(db: DB, query: string, ...params: unknown[]): Promise<T[]> {
  const { results } = await db.prepare(query).bind(...params).all<T>();
  return results ?? [];
}

/** Run a write and return the D1 result. */
export async function run(db: DB, query: string, ...params: unknown[]): Promise<D1Result> {
  return db.prepare(query).bind(...params).run();
}

/**
 * Run a seed's statements in order, a few hundred to a round trip (`db.batch`), instead of one round trip each: a seed
 * of a few thousand statements took seconds one at a time. A batch is one transaction, so a failing statement rolls
 * back only its own chunk; the chunk is then re-run one statement at a time so the error names the statement.
 */
export async function runStatements(db: DB, statements: readonly string[], chunk = 250): Promise<void> {
  for (let i = 0; i < statements.length; i += chunk) {
    const part = statements.slice(i, i + chunk);
    try {
      await db.batch(part.map((s) => db.prepare(s)));
    } catch {
      for (const s of part) {
        try { await db.prepare(s).run(); } catch (e) { throw new Error(`${(e as Error).message} in: ${s.slice(0, 200)}`); }
      }
    }
  }
}
