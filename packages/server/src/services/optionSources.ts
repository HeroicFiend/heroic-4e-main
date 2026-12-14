/**
 * 0.8.351 (T-CORE, wUohtD6UvuwZeHzU1jrQ): the source book of each choice option.
 *
 * The builder's Sources filter ("Core books only") reached the class list, powers, feats, paths and destinies, but a
 * class feature's own choice list (Psion's Discipline Focus, Monk's Monastic Tradition, Battlemind's Psionic Study…)
 * came from /api/interpreter/category-options with no source on the rows, so the client could not apply it — Shaper
 * Focus (Psionic Power) and Desert Wind (Heroes of the Elemental Chaos) showed with only the core books on.
 *
 * Every option the endpoint returns now carries `sourceBook` (the entries row's book, else the raw element's; `null`
 * when neither has one). The response stays one cacheable URL per category — the CLIENT applies the filter with the
 * same rule the list endpoints use (an option printed in several books stays while any of them is on), so it can count
 * what the filter hid, offer "show them", and keep a pick already made.
 */
import type { getPool } from '../db.js';

export async function sourceBooksFor(
  pool: ReturnType<typeof getPool>,
  internalIds: readonly string[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const ids = [...new Set(internalIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const { rows } = await pool.query<{ internal_id: string; source_book: string | null }>(
    `SELECT DISTINCT ON (re.internal_id) re.internal_id,
            COALESCE(NULLIF(e.source_book, ''), NULLIF(re.source_book, '')) AS source_book
       FROM raw_elements re
       LEFT JOIN entries e ON e.internal_id = re.internal_id
      WHERE re.internal_id = ANY($1)
      ORDER BY re.internal_id, e.source_book NULLS LAST`,
    [ids],
  );
  for (const r of rows) out.set(r.internal_id, r.source_book ?? null);
  return out;
}

/** Adds `sourceBook` to every option (null when the data names no book). */
export async function withSourceBooks<T extends { internalId: string }>(
  pool: ReturnType<typeof getPool>,
  options: T[],
): Promise<Array<T & { sourceBook: string | null }>> {
  let books = new Map<string, string | null>();
  try {
    books = await sourceBooksFor(pool, options.map(o => o.internalId));
  } catch {
    // The annotation is advisory: without it the client looks the books up itself (entry-details).
    return options as Array<T & { sourceBook: string | null }>;
  }
  return options.map(o => ({ ...o, sourceBook: books.get(o.internalId) ?? null }));
}
