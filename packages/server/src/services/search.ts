/**
 * Search service.
 *
 * Two modes:
 * - typeahead: fast trigram similarity on name (pg_trgm index)
 * - full: ranked full-text search via tsvector (GIN index)
 *
 * Both hit dedicated indexes and avoid sequential scans.
 */

/** Mobile keyboards auto-curl straight quotes into “” (and
 *  apostrophes into ‘’). websearch_to_tsquery only treats
 *  ASCII double quotes as phrase delimiters, so smart-quoted phrase
 *  searches silently degraded to plain AND (mobile Firefox).
 *  Normalize before any tsquery sees the string. */
export function normalizeSearchQuotes(q: string): string {
  return q
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’‚]/g, "'");
}


import { getPool } from '../db.js';
import { buildFilterConds, PRINT_PREREQS_SQL } from './entries.js';
import { nameTierSql, typeaheadMatchSql } from './nameMatch.js';
import type {
  SearchParams, SearchResponse, CompendiumListItem, ListEntriesParams,
} from '@heroic4e/shared';

/** Fold the faceted filters (include/exclude/level/gold/sources) into a
 *  search query's conditions, shifting the builder's $N placeholders past
 *  the ones the search itself already claimed. includeHomebrew:true skips
 *  the builder's homebrew cond — search adds its own. */
function appendFacetConds(
  conditions: string[], values: unknown[], params: SearchParams, nextIdx: number,
): number {
  const fb = buildFilterConds({
    include: params.include,
    exclude: params.exclude,
    level_min: params.level_min,
    level_max: params.level_max,
    goldMax: params.goldMax,
    excludeSources: params.excludeSources,
    includeHomebrew: true,
  } as ListEntriesParams);
  const offset = nextIdx - 1;
  for (const c of fb.conds) {
    conditions.push(c.replace(/\$(\d+)/g, (_m, n) => `$${Number(n) + offset}`));
  }
  values.push(...fb.values);
  return nextIdx + fb.values.length;
}

const LIST_COLUMNS = `
  e.id, e.internal_id, e.category, e.name, e.level, e.tier,
  e.source_book, e.keywords, e.action_type, e.power_usage,
  e.power_type, e.attack_type, e.attack_type_base, e.class_name, e.display_text,
  e.magic_item_type, e.rarity, e.item_slot, e.gold_cost,
  e.short_description, ${PRINT_PREREQS_SQL}, e.flavor
`;

/** Community shorthand → full names. Veterans type these reflexively and
 *  got zero results (persona audit). Whole-query matches only. */
const QUERY_ALIASES: Record<string, string> = {
  'mba': 'melee basic attack',
  'rba': 'ranged basic attack',
  'cagi': 'come and get it',
  'twf': 'two-weapon fighting',
  'oa': 'opportunity attack',
};

export async function search(params: SearchParams): Promise<SearchResponse> {
  const alias = QUERY_ALIASES[params.q?.trim().toLowerCase() ?? ''];
  if (alias) params = { ...params, q: alias };
  const limit = Math.min(Math.max(params.limit || 20, 1), 200);
  const mode = params.mode || 'typeahead';

  if (mode === 'typeahead') {
    return typeaheadSearch(params, limit);
  }
  return fullTextSearch(params, limit);
}

/**
 * Typeahead: BLENDED name + content search (2026-08-12 relevance fix).
 *
 * Name-only trigram matching made "Repeat" return the Retreat family as
 * its TOP hits while the 60-odd powers whose rules text actually says
 * "repeat" never appeared (the client only fell back to full-text on
 * ZERO results — IWS comparison). One query now matches:
 *   - exact name            → score 100        (typed the thing itself)
 *   - name prefix           → 50 + similarity  (search-as-you-type)
 *   - a word in the name starts with it → 30 + similarity ("exchange")
 *   - each of two+ words starts a word in the name, any order → 20 + similarity ("exchange word")
 *   - name contains it      → 10 + similarity  ("change"; 1Dm8zXtV)
 *   - full-text on content  → flat 2           (real mentions, highlighted)
 *   - fuzzy name            → similarity 0..1  (typo rescue, ranked LAST)
 * so typo rescue still works but never outranks a genuine text match.
 * Content matches score a FLAT 2 (no ts_rank) on purpose: equal scores fall
 * through to the name ASC tiebreak, so keyword hits read alphabetically
 * instead of in opaque rank order (a user's "repeat" search).
 */
async function typeaheadSearch(
  params: SearchParams,
  limit: number,
): Promise<SearchResponse> {
  const query = params.q;
  const category = params.category;

  const conditions: string[] = [];
  const values: unknown[] = [query];
  let paramIdx = 2;

  // A name matches by ANY part of it, not only its start (
  // 1Dm8zXtV: "exchange" must find Word of Exchange as a name hit).
  const NAME = nameTierSql('e.name', '$1');
  const MATCH = typeaheadMatchSql('$1');
  conditions.push(MATCH);
  conditions.push(`(e.is_homebrew = false OR e.is_homebrew IS NULL)`);

  if (category) {
    conditions.push(`e.category = $${paramIdx}`);
    values.push(category);
    paramIdx++;
  }
  paramIdx = appendFacetConds(conditions, values, params, paramIdx);

  const where = `WHERE ${conditions.join(' AND ')}`;

  // Exact-name TIES get a category priority: "Magic Missile" is both the
  // wizard power and an Essentials class feature, and with equal scores
  // the class feature won arbitrarily (the maintainer, first live /lookup).
  // Users searching an exact name almost always mean the power/monster/
  // item, not the internal scaffolding that grants it. Fractional so it
  // can never cross scoring tiers, and applied ONLY on exact matches so
  // the content tier keeps its deliberate alphabetical order.
  const SCORE = `(GREATEST(
    CASE WHEN lower(e.name) = lower($1) THEN 100.0 ELSE 0 END,
    CASE WHEN ${NAME.prefix} THEN 50.0 + similarity(e.name, $1) ELSE 0 END,
    CASE WHEN ${NAME.word} THEN 30.0 + similarity(e.name, $1) ELSE 0 END,
    CASE WHEN ${NAME.words} THEN 20.0 + similarity(e.name, $1) ELSE 0 END,
    CASE WHEN ${NAME.contains} THEN 10.0 + similarity(e.name, $1) ELSE 0 END,
    CASE WHEN e.search_vector @@ websearch_to_tsquery('english', $1)
         THEN 2.0 ELSE 0 END,
    CASE WHEN e.name % $1 THEN similarity(e.name, $1)::float8 ELSE 0 END
  ) + CASE WHEN lower(e.name) = lower($1) THEN
        CASE e.category
          WHEN 'power' THEN 0.9 WHEN 'monster' THEN 0.8 WHEN 'item' THEN 0.7
          WHEN 'feat' THEN 0.6 WHEN 'ritual' THEN 0.5 WHEN 'class' THEN 0.45
          WHEN 'race' THEN 0.4 WHEN 'theme' THEN 0.35 WHEN 'glossary' THEN 0.2
          ELSE 0.1 END
      ELSE 0 END)`;

  // set_limit() is CONNECTION-scoped — every query relying on the 0.15
  // threshold must run on the SAME pooled client, or the % operator
  // silently reverts to the 0.3 default (the category counts disagreed
  // with the result list until this was pinned).
  const client = await getPool().connect();
  let result, catResult;
  try {
    // 0.3 (the pg_trgm default): the fuzzy tier exists for TYPO RESCUE
    // ("raksa" → Rakshasa, sim ~0.55). At 0.15 it dredged noise for
    // content-ish queries — "minion" matched Mindressa/Minotaur/Dominion
    // on a shared trigram or two, appending a snippetless junk tail after
    // the real results. Real typo rescues clear 0.3 comfortably.
    await client.query(`SELECT set_limit(0.3)`);
    result = await client.query(
      `SELECT ${LIST_COLUMNS}, COUNT(*) OVER()::int AS full_count, ${SCORE} as score,
         CASE WHEN e.search_vector @@ websearch_to_tsquery('english', $1)
              THEN ts_headline('english', coalesce(e.search_text, ''), websearch_to_tsquery('english', $1),
                'MaxWords=30, MinWords=10, StartSel=<mark>, StopSel=</mark>')
              ELSE NULL END as highlight
       FROM entries e ${where}
       ORDER BY ${params.sort === 'level' ? 'e.level ASC NULLS LAST, score DESC, e.name ASC'
         : params.sort === 'source' ? 'e.source_book ASC NULLS LAST, score DESC, e.name ASC'
         : params.sort === 'name' ? 'e.name ASC, score DESC'
         : 'score DESC, e.name ASC'}, e.id ASC
       LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
      [...values, limit, Math.max(0, Math.trunc(params.offset || 0))],
    );
    // Per-category hits WITHOUT the category scope — the tiles/chips use
    // these to say "also 12 in Items" when a scoped search comes up short.
    catResult = await client.query(
      `SELECT e.category, COUNT(*)::int as n FROM entries e
       WHERE ${MATCH}
         AND (e.is_homebrew = false OR e.is_homebrew IS NULL)
       GROUP BY e.category`,
      [query],
    );
  } finally {
    client.release();
  }

  return {
    items: result.rows.map(row => ({
      entry: mapListItem(row),
      score: parseFloat(row.score),
      highlight: row.highlight ?? null,
    })),
    // Honest total: window count over the SAME filtered predicate — the old
    // items-length 'total' read as "100 entries" and a user believed it.
    total: result.rows.length ? Number(result.rows[0].full_count) : 0,
    categoryCounts: Object.fromEntries(catResult.rows.map(r => [r.category, r.n])),
  };
}

/**
 * Full-text search using tsvector ranking.
 * Returns entries matching the query, ranked by ts_rank.
 * Uses the GIN tsvector index (idx_entries_search).
 * Optimal for: "find all powers that mention 'prone'" — deep content search.
 */
async function fullTextSearch(
  params: SearchParams,
  limit: number,
): Promise<SearchResponse> {
  // Convert user query to tsquery — handle simple search terms
  // websearch_to_tsquery: safe on unstructured input like plainto was,
  // and adds "quoted phrases", -exclusion, and OR (a user searched the
  // literal phrase "1 hit point" — now quotable).
  const query = params.q;
  const category = params.category;
  const conditions: string[] = [
    'e.search_vector @@ websearch_to_tsquery(\'english\', $1)',
    '(e.is_homebrew = false OR e.is_homebrew IS NULL)',
  ];
  const values: unknown[] = [query];
  let paramIdx = 2;

  if (category) {
    conditions.push(`e.category = $${paramIdx}`);
    values.push(category);
    paramIdx++;
  }
  paramIdx = appendFacetConds(conditions, values, params, paramIdx);

  const where = `WHERE ${conditions.join(' AND ')}`;

  const result = await getPool().query(
    `SELECT ${LIST_COLUMNS},
       1.0 as score,
       ts_headline('english', coalesce(e.search_text, ''), websearch_to_tsquery('english', $1),
         'MaxWords=30, MinWords=10, StartSel=<mark>, StopSel=</mark>') as highlight
     FROM entries e ${where}
     ORDER BY ${params.sort === 'level' ? 'e.level ASC NULLS LAST, e.name ASC'
       : params.sort === 'source' ? 'e.source_book ASC NULLS LAST, e.name ASC'
       : 'e.name ASC' /* default AND sort === 'name': name order */}, e.id ASC
     LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
    [...values, limit, Math.max(0, Math.trunc(params.offset || 0))],
  );

  const [countResult, catResult] = await Promise.all([
    getPool().query(
      `SELECT COUNT(*)::int as total FROM entries e ${where}`,
      values,
    ),
    getPool().query(
      `SELECT e.category, COUNT(*)::int as n FROM entries e
       WHERE e.search_vector @@ websearch_to_tsquery('english', $1)
         AND (e.is_homebrew = false OR e.is_homebrew IS NULL)
       GROUP BY e.category`,
      [query],
    ),
  ]);

  return {
    items: result.rows.map(row => ({
      entry: mapListItem(row),
      score: parseFloat(row.score),
      highlight: row.highlight,
    })),
    total: countResult.rows[0].total,
    categoryCounts: Object.fromEntries(catResult.rows.map(r => [r.category, r.n])),
  };
}

function mapListItem(row: any): CompendiumListItem {
  return {
    id: row.id,
    internalId: row.internal_id,
    category: row.category,
    name: row.name,
    level: row.level,
    tier: row.tier,
    sourceBook: row.source_book ?? '',
    keywords: row.keywords ?? [],
    actionType: row.action_type,
    powerUsage: row.power_usage,
    powerType: row.power_type,
    attackType: row.attack_type_base ?? null,
    className: row.class_name,
    displayText: row.display_text,
    magicItemType: row.magic_item_type,
    rarity: row.rarity,
    itemSlot: row.item_slot,
    goldCost: row.gold_cost,
    shortDescription: row.short_description,
    printPrereqs: row.print_prereqs,
    flavor: row.flavor,
  };
}
