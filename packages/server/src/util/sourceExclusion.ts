/**
 * The source filter's SQL, one place for every list that takes `excludeSources`.
 *
 * 0.8.363 (t408qZfh: "Allow cherry-picking source material"): besides book names the list may carry
 * per-entry exceptions — `@allow:<id>` (list this entry though its book is off) and `@ban:<id>` (leave it out though its
 * book is on), where <id> is the entry's internal id or its UUID. The builder sends a character's exceptions this way
 * (client utils/sourceExceptions.ts), so no route had to change: they all pass the list through `parseSourceList`.
 */

export const ALLOW_PREFIX = '@allow:';
export const BAN_PREFIX = '@ban:';

export interface SplitSourceList { books: string[]; allow: string[]; ban: string[] }

export function splitSourceList(list: readonly string[] | undefined | null): SplitSourceList {
  const out: SplitSourceList = { books: [], allow: [], ban: [] };
  for (const raw of list ?? []) {
    const s = String(raw).trim();
    if (!s) continue;
    if (s.startsWith(ALLOW_PREFIX)) { const id = s.slice(ALLOW_PREFIX.length).trim(); if (id) out.allow.push(id); }
    else if (s.startsWith(BAN_PREFIX)) { const id = s.slice(BAN_PREFIX.length).trim(); if (id) out.ban.push(id); }
    else out.books.push(s);
  }
  return out;
}

/** The book names alone (for callers that use the list for something other than this filter). */
export function sourceBooksOnly(list: readonly string[] | undefined | null): string[] {
  return splitSourceList(list).books;
}

/**
 * Push the filter's conditions for table alias `e` onto `conds`/`vals`, numbering from `idx`; returns the next index.
 * An entry is kept when one of its books is not excluded, or it is allowed by id — and never when it is banned by id.
 */
export function pushSourceExclusion(conds: string[], vals: unknown[], idx: number, list: readonly string[] | undefined | null): number {
  const { books, allow, ban } = splitSourceList(list);
  if (books.length > 0) {
    const bookCond = `EXISTS (SELECT 1 FROM unnest(string_to_array(e.source_book, ',')) AS src WHERE NOT (trim(src) = ANY($${idx})))`;
    vals.push(books); idx++;
    if (allow.length > 0) {
      conds.push(`(${bookCond} OR e.internal_id = ANY($${idx}) OR e.id::text = ANY($${idx}))`);
      vals.push(allow); idx++;
    } else {
      conds.push(bookCond);
    }
  }
  if (ban.length > 0) {
    conds.push(`NOT (COALESCE(e.internal_id, '') = ANY($${idx}) OR e.id::text = ANY($${idx}))`);
    vals.push(ban); idx++;
  }
  return idx;
}
