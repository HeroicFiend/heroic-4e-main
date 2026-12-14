/**
 * Matching a NAME by any part of it (1Dm8zXtV).
 *
 * Name matching used to be a PREFIX test (`name ILIKE q || '%'`), so
 * "word of e" found Word of Exchange and "exchange" found it only as a
 * rules-text hit, alphabetised after 90-odd powers that mention the word.
 * Every name search now reads the same four tiers, in this order:
 *
 *   exact      — the name is the query           ("Word of Exchange")
 *   prefix     — the name starts with it         ("word of e")
 *   word       — a word inside the name starts with it ("exchange", "exch")
 *   words      — a query of two or more words, each starting a word of the
 *                name, in any order               ("exchange word"; 0.8.365)
 *   contains   — the name holds it anywhere      ("change")
 *
 * `contains` is the match predicate (it covers the other three); the
 * idx_entries_name_trgm GIN (gin_trgm_ops) index serves `ILIKE '%q%'`
 * for queries of three or more characters, so no new index is needed.
 *
 * `col` is a SQL expression for the name, `p` a SQL expression for the
 * query (a placeholder such as `$1`). Both are spliced as written.
 */
export interface NameTierSql {
  exact: string;
  prefix: string;
  word: string;
  words: string;
  contains: string;
}

export function nameTierSql(col: string, p: string): NameTierSql {
  return {
    exact: `lower(${col}) = lower(${p})`,
    prefix: `${col} ILIKE ${p} || '%'`,
    // A word starts after a space, hyphen, slash or opening bracket:
    // "Orb of Unlucky Exchanges", "Half-Elf", "Shield/Weapon", "Bolt (Arcane)".
    word: `(${col} ILIKE '% ' || ${p} || '%' OR ${col} ILIKE '%-' || ${p} || '%'`
      + ` OR ${col} ILIKE '%/' || ${p} || '%' OR ${col} ILIKE '%(' || ${p} || '%')`,
    // 0.8.365: every word of a two-or-more-word query starts a word of the name, in any order ("exchange word",
    // "power sorcerous"). A ranking tier only: the typeahead's full-text match already finds such a name when the
    // words are whole, and a per-row word split has no index to serve it as a filter.
    words: `(array_length(regexp_split_to_array(btrim(${p}), '[[:space:]]+'), 1) > 1 AND NOT EXISTS (`
      + `SELECT 1 FROM unnest(regexp_split_to_array(lower(btrim(${p})), '[[:space:]]+')) AS qw(t)`
      + ` WHERE strpos(' ' || regexp_replace(lower(${col}), '[-/(]', ' ', 'g'), ' ' || qw.t) = 0))`,
    contains: `${col} ILIKE '%' || ${p} || '%'`,
  };
}

/** The ORDER BY head that ranks name tiers first (exact, prefix, word,
 *  words, contains), each a boolean DESC. Ends with ", " so it prefixes the rest. */
export function nameTierOrderSql(col: string, p: string): string {
  const t = nameTierSql(col, p);
  return `(${t.exact}) DESC, (${t.prefix}) DESC, (${t.word}) DESC, (${t.words}) DESC, (${t.contains}) DESC, `;
}

/**
 * The typeahead match: rules text, a fuzzy name (typo rescue) or a name
 * that holds the query anywhere. Facet counts under search read the same
 * predicate (entries.ts addSearchPredicate) so they agree with the list.
 */
export function typeaheadMatchSql(p: string): string {
  return `(e.search_vector @@ websearch_to_tsquery('english', ${p})
    OR e.name % ${p} OR ${nameTierSql('e.name', p).contains})`;
}
