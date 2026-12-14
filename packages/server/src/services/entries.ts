/**
 * Entry query service.
 *
 * Every query here is designed to hit indexed columns only on the
 * entries table. No JSONB extraction in WHERE clauses.
 *
 * The list query builds a dynamic WHERE clause from filters,
 * then uses cursor-based pagination for stable paging.
 */

import { getPool } from '../db.js';
import { attachSubPowerFields } from './subPowers.js';
import { attachFeatItemTraits } from './featTraits.js';
import { pushSourceExclusion } from '../util/sourceExclusion.js';
import { typeaheadMatchSql } from './nameMatch.js';
import type {
  CompendiumListItem, CompendiumEntry,
  ListEntriesParams, ListEntriesResponse, ActiveFilters,
  EntryDetailResponse, RelatedEntry,
  FacetKey, FacetCountsRequest, FacetCountsResponse, MonsterMatrixResponse,
} from '@heroic4e/shared';

// ── Column sets ──────────────────────────────────────────────
// List queries select only these columns (no description, fields, rules_text).
// This keeps list payloads small for mobile and reduces I/O.

// P7 display fallback (wave-2): 32 community-authored feats carry a plain-
// English `prereqs` but a NULL `print_prereqs`, so their prereq line showed
// blank. Fall back to `prereqs` ONLY when it reads as English — rows made
// of internal tokens (~, !, ID_, Unselectable, CountsAs) stay blank.
export const PRINT_PREREQS_SQL = `COALESCE(e.print_prereqs,
  CASE WHEN e.prereqs !~ '(~|!|ID_|Unselectable|CountsAs)' THEN e.prereqs END) AS print_prereqs`;

const LIST_COLUMNS = `
  e.id, e.internal_id, e.category, e.name, e.level, e.tier,
  e.source_book, e.keywords, e.action_type, e.power_usage,
  e.power_type, e.attack_type, e.attack_type_base, e.class_name, e.display_text,
  e.magic_item_type, e.rarity, e.item_slot, e.gold_cost,
  e.short_description, ${PRINT_PREREQS_SQL}, e.flavor,
  e.is_homebrew, e.homebrew_source,
  e.combat_role, e.group_role
`;

const DETAIL_COLUMNS = `
  e.id, e.internal_id, e.category, e.name, e.level, e.tier,
  e.source_book, e.keywords, e.action_type, e.power_usage,
  e.power_type, e.attack_type, e.attack_type_base, e.class_name, e.display_text,
  e.magic_item_type, e.rarity, e.item_slot, e.gold_cost,
  e.short_description, e.prereqs, ${PRINT_PREREQS_SQL},
  e.fields, e.flavor, e.description, e.rules_text,
  -- 0.8.367 (RITQlUX3): the stored printed order of a power's lines (migration 105). Read through to_jsonb so the
  -- query works before and after the column exists: no column reads as NULL.
  to_jsonb(e)->'field_order' AS field_order
`;

// ── Facet dimensions ─────────────────────────────────────────
// Whitelist of facet → SQL. 'keyword' (array column), 'source' (composite
// comma-joined values) and 'keySkill' (composite "Arcana or Thievery (no
// check)") get special SQL in both filtering and counting; everything else
// is an expression over the `e` row — usually a plain indexed column, a
// few read the JSONB `fields` blob.
//
// Values are FULLY QUALIFIED (they carry their own `e.`): a COALESCE over
// two JSONB keys can't be written as a suffix.

/** Facets whose value is one scalar SQL expression over the `e` row. */
export type ScalarFacet = Exclude<FacetKey, 'keyword' | 'source' | 'keySkill'>;

const FACET_COLUMNS: Record<ScalarFacet, string> = {
  className: 'e.class_name',
  powerUsage: 'e.power_usage',
  powerType: 'e.power_type',
  actionType: 'e.action_type',
  attackType: 'e.attack_type_base',
  magicItemType: 'e.magic_item_type',
  rarity: 'e.rarity',
  itemSlot: 'e.item_slot',
  tier: 'e.tier',
  combatRole: 'e.combat_role',
  groupRole: 'e.group_role',
  // Expression, not a bare column: feat sub-type lives in the JSONB fields
  // ("Multiclass Ranger", "Divinity", "Dragonmark" — a user couldn't find
  // multiclass feats without knowing names).
  featType: "e.fields->>'type'",
  // Weapon handedness (corpus ask, 3+ independent requests across years)
  hands: "e.fields->>'Hands Required'",
  creatureType: 'e.creature_type',
  creatureSize: 'e.creature_size',
  // Monster origin (natural/fey/shadow/elemental/immortal/aberrant) —
  // backfilled from the statblock type line by migration 062.
  creatureOrigin: 'e.creature_origin',
  // Ritual school ("Divination", "Exploration", "Warding", "Scrying"…).
  // Measured on prod 2026-09-21: 394 of the 395 ritual rows carry
  // fields->>'Category' (362 of the 363 the default, non-homebrew listing
  // shows). An earlier "294 of 363" here was a digit typo and sent people
  // hunting ~70 blank categories that were never there; migration 076 fills
  // the one real blank (Foaming Plaster) and folds 7 off-canon values from
  // the community Martial Power III rows onto the printed category words.
  ritualCategory: "e.fields->>'Category'",
  // Ritual / Alchemical Formula / Martial Practice. The corpus carries BOTH
  // key casings ('Type' on 33 rows, 'type' on 262) — checking only the
  // capital one made Change Self vanish from the builder's picker
  // (tracker R4XhoBNh), so both are read here too.
  ritualType: "COALESCE(e.fields->>'Type', e.fields->>'type')",
};

/** True for facets that need their own composite SQL rather than FACET_COLUMNS. */
export function isScalarFacet(facet: FacetKey): facet is ScalarFacet {
  return facet !== 'keyword' && facet !== 'source' && facet !== 'keySkill';
}

/** SQL for one scalar facet dimension, qualified to the `e` alias. */
export function facetSql(facet: ScalarFacet): string {
  return FACET_COLUMNS[facet];
}

/** Facets that read the JSONB `fields` blob through a regexp or a COALESCE
 *  and cannot use an index. Only rituals carry them, so they're answered
 *  only when a category scopes the scan — unscoped they cost ~124 ms
 *  seq-scanning 26k rows to return ritual data. */
const COMPOSITE_FACET_CATEGORIES = new Set(['ritual']);

/** The ritual-only JSONB facets. The browse page offers these chips on the
 *  ritual category alone, so gating them costs nothing there and keeps an
 *  unscoped request off a full-table regexp scan. */
export const CATEGORY_SCOPED_FACETS = new Set<FacetKey>(['ritualCategory', 'ritualType', 'keySkill']);

export function compositeFacetsAllowed(params: { category?: string }): boolean {
  return !!params.category && COMPOSITE_FACET_CATEGORIES.has(params.category);
}

// A ritual's Key Skill prints as one free-text line that may name several
// skills and a parenthetical: "Arcana or Thievery (no check)",
// "Arcana, Religion", "Nature / Streetwise", "Heal (no check)". Faceting
// the raw string gives ~40 near-duplicate chips, so the parenthetical is
// dropped and the rest split on "," / "/" / " or " / " and " — one chip per
// skill, the same composite treatment source_book already gets.
//
// The corpus then spells some of them wrong or long: "Theiving"/"Thieving"
// for Thievery, "Healing" for Heal, "Intimidation" for Intimidate. Those
// are curation typos, not different skills, so they're folded onto the
// real skill name here rather than shown as their own chips. "None" is
// dropped outright — it is the absence of a key skill, not one.
// KEEP IN SYNC with KEY_SKILL_CANON in tests/unit/compendium-facets.test.ts.
export const KEY_SKILL_CANON: Record<string, string> = {
  theiving: 'Thievery', thieving: 'Thievery', thievary: 'Thievery',
  healing: 'Heal', intimidation: 'Intimidate',
  acrobatic: 'Acrobatics', athletic: 'Athletics',
};
const KEY_SKILL_DROP = ['none', 'n/a', '-'];

/** CASE expression folding the corpus's typos onto the real skill name. */
function keySkillCanonSql(expr: string): string {
  const arms = Object.entries(KEY_SKILL_CANON)
    .map(([wrong, right]) => `WHEN lower(${expr}) = '${wrong}' THEN '${right}'`)
    .join(' ');
  return `(CASE ${arms} ELSE ${expr} END)`;
}

const KEY_SKILL_SPLIT_SQL = String.raw`regexp_split_to_table(regexp_replace(COALESCE(e.fields->>'Key Skill', ''), '\s*\([^)]*\)', '', 'g'), '\s*(,|/|\sor\s|\sand\s)\s*')`;
const KEY_SKILL_PARTS_SQL = KEY_SKILL_SPLIT_SQL;
/** One canonical skill name per row, with the non-skills dropped. */
const KEY_SKILL_VALUE_SQL = keySkillCanonSql('btrim(sk)');
const KEY_SKILL_KEEP_SQL = `lower(btrim(sk)) NOT IN (${KEY_SKILL_DROP.map(d => `'${d}'`).join(', ')}) AND btrim(sk) <> ''`;

interface WhereBuilder {
  conds: string[];
  values: unknown[];
  idx: number;
}

/** Build the WHERE conditions for a filter set. `skipFacet` omits that
 *  facet's OWN include/exclude constraints — used by facet counting so a
 *  group's other options stay visible once one is selected. */
export function buildFilterConds(params: ListEntriesParams, skipFacet?: FacetKey, includeAugments = false): WhereBuilder {
  const b: WhereBuilder = { conds: [], values: [], idx: 1 };

  /** `expr` is fully qualified SQL (it carries its own `e.`). */
  function addFilter(expr: string, value: unknown) {
    if (value === undefined || value === null || value === '') return;
    b.conds.push(`${expr} = $${b.idx}`);
    b.values.push(value);
    b.idx++;
  }

  addFilter('e.category', params.category);
  // Psionic augment sub-entries ("Mind Thrust (Augment 2)") are synthesized
  // per-augment card entries, not browsable powers — every augmentable power
  // rendered four near-identical rows (Discord 2026-07-29). They stay
  // reachable via the base power's Related list, direct links, and search;
  // they're just not list rows. Applies to facet counts too via this shared
  // builder, so totals agree with what's shown.
  if (params.category === 'power' && !includeAugments) {
    b.conds.push(String.raw`e.name !~ '\(Augment [0-9]+\)$'`);
  }
  // Single-value params stay for back-compat; the multi-value include map
  // supersedes a facet's single param when both are present.
  const inc = params.include ?? {};
  const exc = params.exclude ?? {};
  const compositesOn = compositeFacetsAllowed(params);
  for (const [facet, expr] of Object.entries(FACET_COLUMNS) as Array<[FacetKey, string]>) {
    // Ritual-only JSONB dimensions: unscoped they seq-scan 26k rows to
    // answer a ritual question. The chips only exist on that category.
    if (CATEGORY_SCOPED_FACETS.has(facet) && !compositesOn) continue;
    const skip = facet === skipFacet;
    const incVals = (inc[facet] ?? []).filter(Boolean);
    if (!skip && incVals.length > 0) {
      b.conds.push(`${expr} = ANY($${b.idx})`);
      b.values.push(incVals);
      b.idx++;
    } else if (!skip) {
      addFilter(expr, (params as Record<string, unknown>)[facet]);
    }
    const excVals = (exc[facet] ?? []).filter(Boolean);
    if (!skip && excVals.length > 0) {
      // NULL-safe: entries without the attribute are not "the excluded value".
      b.conds.push(`(${expr} IS NULL OR NOT (${expr} = ANY($${b.idx})))`);
      b.values.push(excVals);
      b.idx++;
    }
  }

  // Key Skill (composite): include = the ritual names any of these skills,
  // exclude = it names none of them. Rituals with no Key Skill line are not
  // "the excluded skill", so the exclude arm stays NULL-safe.
  //
  // Gated on a category: the split is a regexp over a JSONB field, so with
  // no category it seq-scans all 26k entries for ~124 ms to answer a
  // question only rituals can answer.
  if (skipFacet !== 'keySkill' && compositeFacetsAllowed(params)) {
    const ksInc = (inc.keySkill ?? []).filter(Boolean);
    if (ksInc.length > 0) {
      b.conds.push(`EXISTS (SELECT 1 FROM ${KEY_SKILL_PARTS_SQL} AS sk WHERE ${KEY_SKILL_VALUE_SQL} = ANY($${b.idx}))`);
      b.values.push(ksInc);
      b.idx++;
    }
    const ksExc = (exc.keySkill ?? []).filter(Boolean);
    if (ksExc.length > 0) {
      b.conds.push(`NOT EXISTS (SELECT 1 FROM ${KEY_SKILL_PARTS_SQL} AS sk WHERE ${KEY_SKILL_VALUE_SQL} = ANY($${b.idx}))`);
      b.values.push(ksExc);
      b.idx++;
    }
  }

  // Keywords (array column): include = overlap with any, exclude = no overlap.
  if (skipFacet !== 'keyword') {
    const kwInc = (inc.keyword ?? []).filter(Boolean);
    if (kwInc.length > 0) {
      b.conds.push(`e.keywords && $${b.idx}`);
      b.values.push(kwInc);
      b.idx++;
    } else if (params.keyword) {
      b.conds.push(`$${b.idx} = ANY(e.keywords)`);
      b.values.push(params.keyword);
      b.idx++;
    }
    const kwExc = (exc.keyword ?? []).filter(Boolean);
    if (kwExc.length > 0) {
      b.conds.push(`(e.keywords IS NULL OR NOT (e.keywords && $${b.idx}))`);
      b.values.push(kwExc);
      b.idx++;
    }
  }

  // Sources (composite "A,B" values split on comma).
  if (skipFacet !== 'source') {
    addFilter('e.source_book', params.source);
    const srcInc = (inc.source ?? []).filter(Boolean);
    if (srcInc.length > 0) {
      b.conds.push(`EXISTS (SELECT 1 FROM unnest(string_to_array(e.source_book, ',')) AS src WHERE trim(src) = ANY($${b.idx}))`);
      b.values.push(srcInc);
      b.idx++;
    }
    const srcExc = [...(params.excludeSources ?? []), ...((exc.source ?? []).filter(Boolean))];
    // For composite source_book values like "Arcane Power,Player's Handbook 3", an entry is excluded only if ALL its
    // sources are excluded. 0.8.363 (t408qZfh): per-entry @allow:/@ban: exceptions ride in the same list (util/sourceExclusion).
    b.idx = pushSourceExclusion(b.conds, b.values, b.idx, srcExc);
    if (params.includeSources && params.includeSources.length > 0) {
      b.conds.push(`e.source_book = ANY($${b.idx})`);
      b.values.push(params.includeSources);
      b.idx++;
    }
  }

  // Base-role match for the monster matrix: 'Controller' also catches
  // 'Controller, Leader' and 'Leader, Controller' composites, so a grid
  // cell's count always equals the list its click opens.
  if (params.combatRoleBase) {
    // Case-insensitive: the corpus has 'No Role' AND 'No role' rows.
    b.conds.push(`(lower(e.combat_role) = lower($${b.idx}) OR e.combat_role ILIKE $${b.idx} || ',%' OR e.combat_role ILIKE '%, ' || $${b.idx})`);
    b.values.push(params.combatRoleBase);
    b.idx++;
  }

  // Prerequisite substring (class hub lists). Seq-scans the category
  // subset — acceptable at 581 paths / 3.7k feats, always paired with a
  // category filter in practice.
  if (params.prereq) {
    b.conds.push(`(e.print_prereqs ILIKE $${b.idx} OR e.prereqs ILIKE $${b.idx})`);
    b.values.push(`%${params.prereq}%`);
    b.idx++;
  }

  // Homebrew filter — exclude homebrew by default
  if (!params.includeHomebrew) {
    b.conds.push(`(e.is_homebrew = false OR e.is_homebrew IS NULL)`);
  }

  if (params.level_min !== undefined) {
    b.conds.push(`e.level >= $${b.idx}`);
    b.values.push(params.level_min);
    b.idx++;
  }
  if (params.level_max !== undefined) {
    b.conds.push(`e.level <= $${b.idx}`);
    b.values.push(params.level_max);
    b.idx++;
  }
  if (params.goldMax !== undefined) {
    b.conds.push(`e.gold_cost <= $${b.idx}`);
    b.values.push(params.goldMax);
    b.idx++;
  }

  return b;
}

// ── List entries ─────────────────────────────────────────────

export async function listEntries(params: ListEntriesParams): Promise<ListEntriesResponse> {
  const built = buildFilterConds(params);
  const filterConds = built.conds;
  const filterValues = built.values;
  const idx = built.idx;

  const filterWhere = filterConds.length > 0 ? `WHERE ${filterConds.join(' AND ')}` : '';

  // Random pick: one uniformly-random row under the current filters — the
  // DM's "roll on this table" button. ORDER BY random() over the filtered
  // subset is milliseconds at this corpus size.
  if (params.random) {
    const r = await getPool().query(
      `SELECT ${LIST_COLUMNS} FROM entries e ${filterWhere} ORDER BY random() LIMIT 1`,
      filterValues,
    );
    return {
      items: r.rows.map(mapListItem),
      total: r.rows.length,
      cursor: null,
      filters: { category: params.category ?? null } as ActiveFilters,
    };
  }

  // Sort
  const sortCol = params.sort === 'level' ? 'e.level' : params.sort === 'source' ? 'e.source_book' : 'e.name';
  const sortDir = params.order === 'desc' ? 'DESC' : 'ASC';
  const nullsLast = params.sort === 'level' ? 'NULLS LAST' : '';
  const limit = Math.min(Math.max(params.limit || 50, 1), 200);

  // Count total (filter conditions only, no cursor — for "showing X of Y")
  const countResult = await getPool().query(
    `SELECT COUNT(*)::int as total FROM entries e ${filterWhere}`,
    filterValues,
  );
  const total = countResult.rows[0].total;

  // Build data query: filter conditions + cursor condition
  const dataConds = [...filterConds];
  const dataValues = [...filterValues];
  let dataIdx = idx;

  if (params.cursor) {
    const decoded = decodeCursor(params.cursor);
    if (decoded) {
      dataConds.push(`(${sortCol}, e.id) > ($${dataIdx}, $${dataIdx + 1})`);
      dataValues.push(decoded.sortValue, decoded.id);
      dataIdx += 2;
    }
  }

  const dataWhere = dataConds.length > 0 ? `WHERE ${dataConds.join(' AND ')}` : '';

  // Fetch page (one extra row to detect if there's a next page)
  const dataResult = await getPool().query(
    `SELECT ${LIST_COLUMNS} FROM entries e ${dataWhere}
     ORDER BY ${sortCol} ${sortDir} ${nullsLast}, e.id ASC
     LIMIT $${dataIdx}`,
    [...dataValues, limit + 1],
  );

  const hasMore = dataResult.rows.length > limit;
  const items = dataResult.rows.slice(0, limit).map(mapListItem);

  let nextCursor: string | null = null;
  if (hasMore && items.length > 0) {
    const lastItem = items[items.length - 1];
    const lastSortValue = params.sort === 'level' ? lastItem.level : params.sort === 'source' ? lastItem.sourceBook : lastItem.name;
    nextCursor = encodeCursor(lastSortValue, lastItem.id);
  }

  const filters: ActiveFilters = {
    category: params.category ?? null,
    className: params.className ?? null,
    powerUsage: params.powerUsage ?? null,
    attackType: params.attackType ?? null,
    magicItemType: params.magicItemType ?? null,
    rarity: params.rarity ?? null,
    itemSlot: params.itemSlot ?? null,
    tier: params.tier ?? null,
    source: params.source ?? null,
    levelRange: [params.level_min ?? null, params.level_max ?? null],
    keyword: params.keyword ?? null,
  };

  return { items, total, cursor: nextCursor, filters };
}

// ── Facet counts ─────────────────────────────────────────────

// Keywords have a long tail and chips only need the head, but the sources
// modal wants EVERY book counted — the corpus has ~90 source books.
// Return every distinct facet value; the client collapses long groups.

/** Append the text-search predicate a SearchResponse's result list used —
 *  facet counts under search must match the SAME mode or they disagree
 *  with the visible results (the set_limit lesson). */
function addSearchPredicate(b: WhereBuilder, q: string, mode: 'typeahead' | 'full'): void {
  if (mode === 'full') {
    b.conds.push(`e.search_vector @@ websearch_to_tsquery('english', $${b.idx})`);
  } else {
    b.conds.push(typeaheadMatchSql(`$${b.idx}`));
  }
  b.values.push(q);
  b.idx++;
}

/**
 * Option counts for facet chip groups. Each facet's counts respect every
 * OTHER active filter but ignore that facet's own include/exclude, so
 * selecting "Wizard" doesn't blank the rest of the class group.
 *
 * With `q` set, every count is additionally scoped to the text-search
 * result set. Typeahead's % operator depends on connection-scoped
 * set_limit(0.3), so that path pins ONE pooled client (node-postgres
 * serializes queued queries on a client, so Promise.all stays safe).
 */
export async function facetCounts(req: FacetCountsRequest): Promise<FacetCountsResponse> {
  const pool = getPool();
  const counts: FacetCountsResponse['counts'] = {};

  const q = req.q && req.q.trim().length >= 2 ? req.q.trim() : undefined;
  const searchMode: 'typeahead' | 'full' = req.searchMode === 'full' ? 'full' : 'typeahead';
  const pinned = q && searchMode === 'typeahead' ? await pool.connect() : null;
  const run = (sql: string, vals: unknown[]) => (pinned ? pinned.query(sql, vals) : pool.query(sql, vals));
  if (pinned) await pinned.query(`SELECT set_limit(0.3)`);

  try {
  const compositesOn = compositeFacetsAllowed(req);
  const queries = req.facets.map(async (facet) => {
    // Same gate the filter side uses: counting a ritual-only JSONB
    // dimension across every category is a seq scan for nothing.
    if (CATEGORY_SCOPED_FACETS.has(facet) && !compositesOn) return;
    const b = buildFilterConds(req, facet, !!q);
    if (q) addSearchPredicate(b, q, searchMode);
    const where = b.conds.length > 0 ? `WHERE ${b.conds.join(' AND ')}` : '';
    let sql: string;
    if (facet === 'keyword') {
      sql = `SELECT unnest(e.keywords) AS value, COUNT(*)::int AS count
             FROM entries e ${where}
             GROUP BY value ORDER BY count DESC, value ASC`;
    } else if (facet === 'source') {
      // Composite "A,B" rows count toward both books.
      sql = `SELECT trim(src) AS value, COUNT(*)::int AS count
             FROM entries e, unnest(string_to_array(e.source_book, ',')) AS src
             ${where}
             GROUP BY value ORDER BY count DESC, value ASC`;
    } else if (facet === 'keySkill') {
      // "Arcana or Thievery (no check)" counts toward Arcana AND Thievery,
      // with the corpus's spellings folded onto the real skill name and
      // "None" dropped. DISTINCT because a canonicalised row can now
      // collide with its own correctly-spelled twin on the same ritual.
      sql = `SELECT value, COUNT(*)::int AS count FROM (
               SELECT DISTINCT e.id, ${KEY_SKILL_VALUE_SQL} AS value
               FROM entries e, ${KEY_SKILL_PARTS_SQL} AS sk
               ${where ? `${where} AND` : 'WHERE'} ${KEY_SKILL_KEEP_SQL}
             ) t
             GROUP BY value ORDER BY count DESC, value ASC`;
    } else {
      if (!isScalarFacet(facet)) return;
      const expr = facetSql(facet);
      if (!expr) return;
      const conds = [...b.conds, `${expr} IS NOT NULL`];
      sql = `SELECT ${expr} AS value, COUNT(*)::int AS count
             FROM entries e WHERE ${conds.join(' AND ')}
             GROUP BY value ORDER BY count DESC, value ASC`;
    }
    const { rows } = await run(sql, b.values);
    counts[facet] = Object.fromEntries(rows.filter(r => r.value !== '').map(r => [r.value, r.count]));
  });

  // Receipt numbers: filtered total + category-scoped total.
  const filteredB = buildFilterConds(req, undefined, !!q);
  if (q) addSearchPredicate(filteredB, q, searchMode);
  const filteredWhere = filteredB.conds.length > 0 ? `WHERE ${filteredB.conds.join(' AND ')}` : '';
  const baseB = buildFilterConds({ category: req.category, includeHomebrew: req.includeHomebrew }, undefined, !!q);
  if (q) addSearchPredicate(baseB, q, searchMode);
  const baseWhere = baseB.conds.length > 0 ? `WHERE ${baseB.conds.join(' AND ')}` : '';

  let filteredTotal = 0;
  let categoryTotal = 0;
  await Promise.all([
    ...queries,
    run(`SELECT COUNT(*)::int AS n FROM entries e ${filteredWhere}`, filteredB.values)
      .then(r => { filteredTotal = r.rows[0].n; }),
    run(`SELECT COUNT(*)::int AS n FROM entries e ${baseWhere}`, baseB.values)
      .then(r => { categoryTotal = r.rows[0].n; }),
  ]);

  return { counts, filteredTotal, categoryTotal };
  } finally {
    pinned?.release();
  }
}

// ── Monster matrix ───────────────────────────────────────────

/** Level × combat-role pivot for the DM's monster grid — every cell links
 *  to the filtered list. Respects sources/homebrew and any other filters
 *  in the request (category is forced to monster). */
export async function monsterMatrix(params: ListEntriesParams): Promise<MonsterMatrixResponse> {
  const b = buildFilterConds({ ...params, category: 'monster' });
  b.conds.push(`e.level IS NOT NULL`, `e.combat_role IS NOT NULL`);
  const where = `WHERE ${b.conds.join(' AND ')}`;
  const { rows } = await getPool().query(
    `SELECT e.level, e.combat_role AS role, e.group_role AS group_role, COUNT(*)::int AS count
     FROM entries e ${where}
     GROUP BY e.level, e.combat_role, e.group_role
     ORDER BY e.level ASC`,
    b.values,
  );
  // Fold composite roles onto their base column ('Controller, Leader' and
  // 'Leader, Controller' → Controller) and merge the 'No role' case dupe —
  // 20 raw values would sprawl the grid to 20 columns. Leader-ness is
  // reported per cell so the client can note it in the breakdown.
  const folded = new Map<string, { level: number; role: string; groupRole: string | null; count: number; leaders: number }>();
  for (const r of rows) {
    const raw: string = r.role;
    const isLeader = /(^|, )Leader(,|$)/.test(raw) || raw.includes('Leader');
    let base = raw.split(',').map((p: string) => p.trim()).find((p: string) => p !== 'Leader') ?? raw;
    if (/^no role$/i.test(base)) base = 'No Role';
    const key = `${r.level}|${base}|${r.group_role ?? ''}`;
    const cell = folded.get(key) ?? { level: r.level, role: base, groupRole: r.group_role, count: 0, leaders: 0 };
    cell.count += r.count;
    if (isLeader) cell.leaders += r.count;
    folded.set(key, cell);
  }
  return { cells: [...folded.values()] };
}

// ── Entry detail ─────────────────────────────────────────────

export async function getEntryDetail(id: string): Promise<EntryDetailResponse | null> {
  const entryResult = await getPool().query(
    `SELECT ${DETAIL_COLUMNS} FROM entries e WHERE e.id = $1`,
    [id],
  );
  if (entryResult.rows.length === 0) return null;

  const entry = mapDetailEntry(entryResult.rows[0]);

  // Monk sub-powers (Full Discipline techniques, stance attacks) fold into
  // the fields here too — this path feeds the builder's detail drawer, the
  // review pane, and compendium power pages ("showing up in the
  // selection screen, but not in the screen where you review your choices").
  if (entry.category === 'power') {
    const adapter = { id: entry.id, name: entry.name, keywords: entry.keywords ?? null, fields: (entry.fields ?? null) as Record<string, string> | null };
    await attachSubPowerFields(getPool(), [adapter]);
    if (adapter.fields) entry.fields = adapter.fields;
  }

  // Proficiency feats show what they unlock — the item's real stats and
  // its REAL source book (the per-item feats all say PHB3 while
  // the item may be Dragon 385/MME).
  if (entry.category === 'feat') {
    const adapter = { id: entry.id, name: entry.name, fields: (entry.fields ?? null) as Record<string, string> | null };
    await attachFeatItemTraits(getPool(), [adapter]);
    if (adapter.fields) entry.fields = adapter.fields;
  }

  // Fetch relationships with related entry summaries.
  // Single query: UNION ALL wrapped in a subquery so ORDER BY applies to the full result.
  // Uses rel.* aliased columns to avoid ambiguity with the relationship metadata columns.
  const REL_COLUMNS = LIST_COLUMNS.replace(/e\./g, 'rel.');
  const relResult = await getPool().query(
    `SELECT * FROM (
       SELECT
         r.relationship, 'from' as direction,
         ${REL_COLUMNS}
       FROM entry_relationships r
       JOIN entries rel ON rel.id = r.to_entry_id
       WHERE r.from_entry_id = $1
       UNION ALL
       SELECT
         r.relationship, 'to' as direction,
         ${REL_COLUMNS}
       FROM entry_relationships r
       JOIN entries rel ON rel.id = r.from_entry_id
       WHERE r.to_entry_id = $1
     ) sub
     ORDER BY sub.relationship, sub.name`,
    [id],
  );

  const relationships: RelatedEntry[] = relResult.rows.map(row => ({
    relationship: row.relationship,
    direction: row.direction as 'from' | 'to',
    entry: mapListItem(row),
  }));

  // Fetch enrichments
  const enrichResult = await getPool().query(
    `SELECT id, field, value, source, confidence, reason
     FROM enrichments WHERE entry_id = $1`,
    [id],
  );

  // For class previews, resolve the CORE class features (ones explicitly
  // granted by this class's `ID_INTERNAL_GRANTS_<CLASS>` entry, NOT variant-
  // class features that share belongs_to=parentClass). One CTE-driven query
  // walks: class -> its <grant type=Grants> target -> that target's
  // <grant type='Class Feature'> targets -> entry rows.
  let coreClassFeatures: Array<{
    internalId: string;
    name: string;
    level: number | null;
    shortDescription: string | null;
  }> | undefined;
  if (entry.category === 'class' && entry.internalId) {
    const cfResult = await getPool().query(
      `WITH grants_target AS (
         SELECT rule->'attrs'->>'name' AS grants_iid
         FROM raw_elements re, jsonb_array_elements(re.rules) AS rule
         WHERE re.internal_id = $1
           AND rule->>'tag' = 'grant'
           AND rule->'attrs'->>'type' = 'Grants'
         LIMIT 1
       ),
       core_feature_ids AS (
         SELECT rule->'attrs'->>'name' AS feature_iid
         FROM raw_elements re, jsonb_array_elements(re.rules) AS rule
         WHERE re.internal_id = (SELECT grants_iid FROM grants_target)
           AND rule->>'tag' = 'grant'
           AND rule->'attrs'->>'type' = 'Class Feature'
       )
       SELECT e.internal_id, e.name, e.level, e.short_description
       FROM entries e
       WHERE e.internal_id IN (SELECT feature_iid FROM core_feature_ids)
       ORDER BY e.level NULLS FIRST, e.name`,
      [entry.internalId],
    );
    coreClassFeatures = cfResult.rows.map(r => ({
      internalId: r.internal_id,
      name: r.name,
      level: r.level,
      shortDescription: r.short_description,
    }));
  }

  return {
    entry,
    relationships,
    enrichments: enrichResult.rows.map(r => ({
      id: r.id,
      entryId: id,
      field: r.field,
      value: r.value,
      source: r.source,
      confidence: r.confidence,
      reason: r.reason,
    })),
    ...(coreClassFeatures ? { coreClassFeatures } : {}),
  };
}

// ── Row mappers ──────────────────────────────────────────────

function mapListItem(row: any): CompendiumListItem {
  return {
    id: row.id,
    internalId: row.internal_id,
    category: row.category,
    name: row.name,
    level: row.level,
    tier: row.tier,
    combatRole: row.combat_role ?? null,
    groupRole: row.group_role ?? null,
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
    isHomebrew: row.is_homebrew ?? false,
    homebrewSource: row.homebrew_source ?? null,
  };
}

function mapDetailEntry(row: any): CompendiumEntry {
  return {
    ...mapListItem(row),
    attackTypeDetail: row.attack_type,
    prereqs: row.prereqs,
    printPrereqs: row.print_prereqs,
    fields: row.fields ?? {},
    ...(Array.isArray(row.field_order) && row.field_order.length ? { fieldOrder: row.field_order as string[] } : {}),
    description: row.description ?? '',
    rulesText: row.rules_text,
  };
}

// ── Cursor encoding ──────────────────────────────────────────
// Cursor is base64-encoded JSON: { sortValue, id }
// Opaque to the client — implementation can change freely.

function encodeCursor(sortValue: unknown, id: string): string {
  return Buffer.from(JSON.stringify({ s: sortValue, i: id })).toString('base64url');
}

function decodeCursor(cursor: string): { sortValue: unknown; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    return { sortValue: parsed.s, id: parsed.i };
  } catch {
    return null;
  }
}
