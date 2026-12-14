/**
 * Interpreter data service — serves raw rule node data for the client-side interpreter.
 *
 * The server does NOT interpret rules — it just serves the raw data.
 * The Vue client runs the interpreter (from packages/shared/src/interpreter/).
 *
 * Three data payloads:
 * 1. Scaffolding: Level + Internal + Grants + system entries (~300 entries, cached forever)
 * 2. Name map: 38k ID→name pairs (for requires checks, cached forever)
 * 3. Entry bundle: an entry + its full grant chain (loaded per selection)
 */

import { getPool } from '../db.js';

export interface RawEntryWithRules {
  internalId: string;
  name: string;
  elementType: string;
  rules: Array<{ tag: string; attrs: Record<string, string> }>;
  specifics?: Record<string, string>;
}

// ── Scaffolding ──────────────────────────────────────────────

const SCAFFOLDING_TYPES = [
  'Level',
  'Level1Rules',
  'Internal',
  'Grants',
  'Ability Increase (Level 4)',
  'Ability Increase (Level 8)',
  'Ability Increase (Level 14)',
  'Ability Increase (Level 18)',
  'Ability Increase (Level 24)',
  'Ability Increase (Level 28)',
  'Companion Ability Increase (Level 4)',
  'Companion Ability Increase (Level 8)',
  'Companion Ability Increase (Level 14)',
  'Companion Ability Increase (Level 18)',
  'Companion Ability Increase (Level 24)',
  'Companion Ability Increase (Level 28)',
  'Race Ability Bonus',
  'Skill Training',
  'Size',
  'Vision',
  'Proficiency',
  'Language',
  'Tier',
  'Role',
  'Power Source',
  'CountsAsClass',
  'CountsAsRace',
  'CountsAsFeature',
  'CountsAsPact',
];

let scaffoldingCache: RawEntryWithRules[] | null = null;
let scaffoldingCachedAt = 0;
let nameMapCachedAt = 0;
// "Never changes" proved false: guarded prod migrations DO touch
// scaffolding-type entries (069 added Eladrin Education to a Grants
// bundle), and a min-instances-warm process served the pre-migration
// copy indefinitely — the static-data export then republished the stale
// payload under a fresh dataVersion. A TTL keeps the memo hot for real
// traffic while letting data fixes land without an instance bounce.
const SCAFFOLDING_TTL_MS = 10 * 60 * 1000;

/**
 * Returns all structural/scaffolding entries needed by the interpreter.
 * These entries define level progression, internal flags, proficiencies,
 * size/vision grants, and the grant bundles that chain them together.
 *
 * Cached in memory on the server with a 10-minute TTL.
 */
export async function getScaffolding(): Promise<RawEntryWithRules[]> {
  if (scaffoldingCache && Date.now() - scaffoldingCachedAt < SCAFFOLDING_TTL_MS) return scaffoldingCache;

  const placeholders = SCAFFOLDING_TYPES.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await getPool().query(
    `SELECT internal_id, name, element_type, rules
     FROM raw_elements
     WHERE element_type IN (${placeholders})
     ORDER BY element_type, name`,
    SCAFFOLDING_TYPES,
  );

  scaffoldingCache = rows.map(mapRow);
  scaffoldingCachedAt = Date.now();
  return scaffoldingCache;
}

// ── Name Map ─────────────────────────────────────────────────

let nameMapCache: Record<string, string> | null = null;

/**
 * Returns all internal_id → name pairs from raw_elements.
 * The interpreter needs this to resolve `requires` checks,
 * which reference entries by human-readable name, not ID.
 *
 * Cached in memory on the server — this data never changes.
 */
export async function getNameMap(): Promise<Record<string, string>> {
  if (nameMapCache && Date.now() - nameMapCachedAt < SCAFFOLDING_TTL_MS) return nameMapCache;

  const { rows } = await getPool().query(
    `SELECT internal_id, name FROM raw_elements`,
  );

  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.internal_id] = row.name;
  }

  nameMapCache = map;
  nameMapCachedAt = Date.now();
  return nameMapCache;
}

// ── Entry Bundle ─────────────────────────────────────────────

/**
 * Returns an entry and all entries reachable through its grant chain.
 *
 * Uses iterative batch queries (IN clauses) instead of recursive CTE
 * with jsonb_array_elements — 400x faster (~3ms vs ~1200ms).
 *
 * Walks up to MAX_DEPTH levels of grant references.
 */
const MAX_GRANT_DEPTH = 6;

export async function getEntryBundle(internalId: string): Promise<RawEntryWithRules[]> {
  return getEntryBundles([internalId]);
}

/**
 * Returns entry bundles for multiple root IDs at once.
 * Used when loading race + class + paragon path simultaneously.
 */
export async function getEntryBundles(internalIds: string[]): Promise<RawEntryWithRules[]> {
  if (internalIds.length === 0) return [];

  const pool = getPool();
  const allEntries = new Map<string, RawEntryWithRules>();
  let idsToFetch = [...new Set(internalIds)];

  for (let depth = 0; depth < MAX_GRANT_DEPTH && idsToFetch.length > 0; depth++) {
    // Batch fetch this level
    const placeholders = idsToFetch.map((_, i) => `$${i + 1}`).join(', ');
    const { rows } = await pool.query(
      `SELECT internal_id, name, element_type, rules, specifics
       FROM raw_elements
       WHERE internal_id IN (${placeholders})`,
      idsToFetch,
    );

    // Collect grant target IDs for next level
    const nextIds = new Set<string>();
    for (const row of rows) {
      const entry = mapRow(row);
      allEntries.set(entry.internalId, entry);

      // Extract grant target IDs from rule nodes
      for (const rule of entry.rules) {
        if (rule.tag === 'grant' && rule.attrs.name) {
          const targetId = rule.attrs.name;
          if (!allEntries.has(targetId)) {
            nextIds.add(targetId);
          }
        }
      }
    }

    idsToFetch = [...nextIds];
  }

  return [...allEntries.values()];
}

// ── Category Options ─────────────────────────────────────────

/**
 * Returns entries that belong to a category (via category_refs).
 * Used for selections like "Eldritch Pact" where the category is a
 * parent feature ID and the options are entries that reference it.
 *
 * Example: getCategoryOptions('ID_FMP_CLASS_FEATURE_777') returns
 * Fey Pact, Infernal Pact, Star Pact, Dark Pact, etc.
 */
/** Which Class / Paragon Path / Epic Destiny GRANTS each of these features?
 *  One query over the granting entities' rule nodes; first owner wins. */
async function ownersForFeatures(
  pool: ReturnType<typeof getPool>,
  featureIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (featureIds.length === 0) return out;
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (fid) n->'attrs'->>'name' AS fid, owner.name AS owner_name
     FROM raw_elements owner, jsonb_array_elements(owner.rules) AS n
     WHERE owner.element_type IN ('Epic Destiny', 'Paragon Path', 'Class')
       AND n->>'tag' = 'grant'
       AND n->'attrs'->>'name' = ANY($1)
     ORDER BY fid, owner.element_type`,
    [featureIds],
  );
  for (const r of rows) out.set(r.fid, r.owner_name);
  return out;
}

export async function getCategoryOptions(
  categoryId: string,
  elementType?: string,
): Promise<Array<{ internalId: string; name: string; elementType: string; fields?: Record<string, unknown> }>> {
  const pool = getPool();

  // Type-only Language selects (racial bonus languages, Linguist's
  // `<select type="Language" number="3"/>`) have no category and language
  // entries carry no category_refs — the pool is every language. Fields ride
  // along for the client's restricted-language filter and core-first sort.
  // Without this branch the picker rendered with zero options (
  // Discord 2026-07-29).
  if (categoryId === 'Language') {
    const { rows } = await pool.query(
      `SELECT internal_id, name, fields FROM entries
       WHERE category = 'language' ORDER BY name`,
    );
    return rows.map(r => ({
      internalId: r.internal_id, name: r.name, elementType: 'Language',
      ...(r.fields ? { fields: r.fields } : {}),
    }));
  }

  // Type-only Familiar selects (`<select type="Familiar" number="1"/>` on the
  // familiar feats) have no category and familiars carry no category_refs —
  // the option pool is simply every Familiar element.
  if (categoryId === 'Familiar') {
    const { rows } = await pool.query(
      `SELECT re.internal_id, re.name, re.element_type
       FROM raw_elements re
       WHERE re.element_type = 'Familiar'
       ORDER BY re.name`,
    );
    return rows.map(r => ({ internalId: r.internal_id, name: r.name, elementType: r.element_type }));
  }

  // CountsAsRace selects (Revenant's Past Life: `<select type="CountsAsRace"
  // Category="!ID_INTERNAL_COUNTSASRACE_REVENANT">`). The option pool lives
  // only in raw_elements — the category_refs lookup returned nothing, so the
  // Race-step picker rendered empty and the required choice was permanently
  // pending (a user's imported Revenant). Categories here are NEGATIONS:
  // "anything except yourself".
  if (elementType === 'CountsAsRace') {
    const negated = new Set(
      categoryId.split(/[|,]/).map(s => s.trim())
        .filter(s => s.startsWith('!')).map(s => s.slice(1)),
    );
    const { rows } = await pool.query(
      `SELECT internal_id, name FROM raw_elements
       WHERE element_type = 'CountsAsRace' ORDER BY name`,
    );
    return rows
      .filter(r => !negated.has(r.internal_id))
      .map(r => ({ internalId: r.internal_id, name: r.name, elementType: 'CountsAsRace' }));
  }

  // Support comma-separated category IDs as intersection (entry must be in ALL)
  // e.g., "ID_DBB_CLASS_FEATURE_100015,ID_FMP_CLASS_5" → Ranger Wilderness Knacks
  const categoryIds = categoryId.split(',').map(s => s.trim()).filter(Boolean);

  // Power-pick convention: "ID_FMP_CLASS_104,daily,1" = a class-104 (Bard)
  // Daily power of level 1. The non-ID tokens are usage/level FILTERS on the
  // entries table, not category refs — the intersection query below matches
  // nothing for them, which left Skald (and any class whose data emits
  // inline power selects in this format) with empty, unresolvable pickers.
  const usageToken = categoryIds.find(t => /^(at-will|atwill|encounter|daily|utility)$/i.test(t));
  const levelToken = categoryIds.find(t => /^\d+$/.test(t));
  // Remaining non-ID tokens are power KEYWORD filters — e.g. Bladesinger's
  // "ID_FMP_CLASS_9,bladespell" = wizard-class powers with the Bladespell
  // keyword (keywords, not category refs, carry that tag in the data).
  const keywordTokens = categoryIds.filter(t =>
    t !== usageToken && t !== levelToken && !/^ID_/.test(t) && categoryIds.length > 1);
  // The keyword-filter convention ("ID_FMP_CLASS_9,bladespell") always
  // anchors on an ID or usage/level token. Pure-text pairs like
  // "Dragon Breath,Ability Choice" are category-ref INTERSECTIONS — this
  // branch used to swallow them as impossible keyword filters, return
  // empty, and the client's prefix fallback then served the UNION of both
  // Dragon Breath choice pools in each dropdown (2026-08-08).
  const hasAnchor = usageToken || levelToken || categoryIds.some(t => /^ID_/.test(t));
  if (hasAnchor && (usageToken || levelToken || keywordTokens.length > 0)) {
    const refTokens = categoryIds.filter(t =>
      t !== usageToken && t !== levelToken && !keywordTokens.includes(t));
    const conds: string[] = [];
    const vals: unknown[] = [];
    if (refTokens.length > 0) {
      vals.push(`{${refTokens.join(',')}}`);
      conds.push(`re.category_refs @> $${vals.length}::text[]`);
    }
    if (usageToken) {
      vals.push(usageToken.toLowerCase() === 'atwill' ? 'at-will' : usageToken.toLowerCase());
      conds.push(`LOWER(REPLACE(e.power_usage, ' ', '-')) = $${vals.length}`);
    }
    if (levelToken) {
      vals.push(parseInt(levelToken, 10));
      conds.push(`e.level = $${vals.length}`);
    }
    for (const kw of keywordTokens) {
      vals.push(kw.toLowerCase());
      conds.push(`EXISTS (SELECT 1 FROM unnest(e.keywords) k WHERE LOWER(k) = $${vals.length})`);
    }
    if (elementType) {
      vals.push(elementType);
      conds.push(`re.element_type = $${vals.length}`);
    }
    const { rows } = await pool.query(
      `SELECT re.internal_id, re.name, re.element_type, e.class_name
       FROM raw_elements re
       JOIN entries e ON e.internal_id = re.internal_id
       WHERE ${conds.join(' AND ')}
       ORDER BY re.name`,
      vals,
    );
    // Attribution: powers carry their class; class features resolve to the
    // GRANTING entity (Eternal Seeker's Seeking Destiny lists 117 level-24
    // features with no hint which epic destiny each came from).
    const owners = await ownersForFeatures(pool, rows.filter(r => r.element_type === 'Class Feature').map(r => r.internal_id));
    return rows.map(r => ({
      internalId: r.internal_id, name: r.name, elementType: r.element_type,
      ...(r.class_name ? { parentName: r.class_name }
        : owners.get(r.internal_id) ? { parentName: owners.get(r.internal_id) } : {}),
    }));
  }

  let query: string;
  const params: string[] = [];

  if (categoryIds.length === 1) {
    // Single category — original behavior
    query = `SELECT re.internal_id, re.name, re.element_type
       FROM raw_elements re
       WHERE $1 = ANY(re.category_refs)`;
    params.push(categoryIds[0]);
  } else {
    // Multi-category intersection: entry must have ALL category IDs in its category_refs
    query = `SELECT re.internal_id, re.name, re.element_type
       FROM raw_elements re
       WHERE re.category_refs @> $1::text[]`;
    params.push(`{${categoryIds.join(',')}}`);
  }

  // Filter by element type when specified — prevents duplicates where
  // an option exists as both a Power and a Class Feature (e.g., Swordmage Aegis)
  if (elementType) {
    params.push(elementType);
    query += ` AND re.element_type = $${params.length}`;
  }

  query += ` ORDER BY re.name`;

  let { rows } = await pool.query(query, params);

  // Text-category fallbacks. CB selects reference categories loosely: the
  // OPTIONS may be tagged with the ID_INTERNAL_CATEGORY_ form of the text
  // ("Versatile Expertise Weapon Group" → ID_INTERNAL_CATEGORY_VERSATILE_
  // EXPERTISE_WEAPON_GROUP) or with the internal id of the ENTRY the text
  // names ("Swordmage Aegis" → members carry ID_FMP_CLASS_FEATURE_518, the
  // id of the feature named Swordmage Aegis). The client used to chase
  // these with its own fallback chain — and chased them in the wrong order,
  // which is how Versatile Expertise lost its weapon-group choice and the
  // hybrid swordmage lost the aegis choice entirely.
  // Resolving here means every caller gets the same, correct options.
  if (rows.length === 0 && categoryIds.length === 1 && /\s/.test(categoryIds[0])) {
    // Any category containing whitespace is TEXT, even when it starts with
    // an ID ("ID_FMP_HYBRID_CLASS_359 Defense" — the hybrid defense-bonus
    // choices — normalizes to ID_INTERNAL_CATEGORY_ID_FMP_HYBRID_CLASS_359_
    // DEFENSE, which is exactly how the option entries are tagged).
    const tryRefs = async (ref: string) => {
      const vals: string[] = [ref];
      let q = `SELECT re.internal_id, re.name, re.element_type
         FROM raw_elements re WHERE $1 = ANY(re.category_refs)`;
      if (elementType) { vals.push(elementType); q += ` AND re.element_type = $${vals.length}`; }
      q += ` ORDER BY re.name`;
      return (await pool.query(q, vals)).rows;
    };
    const normalized = `ID_INTERNAL_CATEGORY_${categoryIds[0].toUpperCase().replace(/\s+/g, '_')}`;
    rows = await tryRefs(normalized);
    if (rows.length === 0) {
      const named = await pool.query(
        `SELECT internal_id FROM raw_elements
         WHERE LOWER(name) = LOWER($1)
         ORDER BY CASE WHEN element_type = 'Class Feature' THEN 0 ELSE 1 END
         LIMIT 1`,
        [categoryIds[0]],
      );
      if (named.rows[0]) rows = await tryRefs(named.rows[0].internal_id);
    }
    // "<class> class" (multiclass feats' skill training: Pact Initiate's
    // "warlock class") → the named CLASS's skill list. Skill-training
    // option entries are tagged with the class's internal id.
    const classMatch = /^(.+?) class$/i.exec(categoryIds[0]);
    if (rows.length === 0 && classMatch) {
      const cls = await pool.query(
        `SELECT internal_id FROM raw_elements
         WHERE element_type = 'Class' AND LOWER(name) = LOWER($1) LIMIT 1`,
        [classMatch[1].trim()],
      );
      if (cls.rows[0]) rows = await tryRefs(cls.rows[0].internal_id);
    }
  }

  // Single-entry category fallback: a select whose category is itself an
  // entry internal-id with NO members means "choose to gain that entry"
  // (WotC convention — e.g. Bard/Skald `select category=ID_FMP_CLASS_
  // FEATURE_4139 optional=true` offers Signs of Influence itself). Return
  // the entry as the lone option instead of an unresolvable empty picker.
  if (rows.length === 0 && categoryIds.length === 1 && /^ID_/.test(categoryIds[0])) {
    const selfResult = await pool.query(
      `SELECT re.internal_id, re.name, re.element_type
       FROM raw_elements re WHERE re.internal_id = $1`,
      [categoryIds[0]],
    );
    rows = selfResult.rows;
  }

  // Enrich with entry fields (for flags like restricted, core on languages)
  // and a one-line description — choice options used to render as bare
  // jargon names ("Battlerager Vigor") with only the (i) button for help
  // (persona audit, newcomer pass).
  const internalIds = rows.map(r => r.internal_id);
  let fieldsMap = new Map<string, Record<string, string>>();
  const descMap = new Map<string, string>();
  if (internalIds.length > 0) {
    const fieldsResult = await pool.query(
      `SELECT internal_id, fields, short_description, flavor FROM entries WHERE internal_id = ANY($1)`,
      [internalIds],
    );
    for (const fr of fieldsResult.rows) {
      if (fr.fields && Object.keys(fr.fields).length > 0) fieldsMap.set(fr.internal_id, fr.fields);
      const desc = fr.short_description || fr.flavor;
      if (desc) descMap.set(fr.internal_id, String(desc));
    }
  }

  return rows.map(r => ({
    internalId: r.internal_id,
    name: r.name,
    elementType: r.element_type,
    ...(fieldsMap.has(r.internal_id) ? { fields: fieldsMap.get(r.internal_id) } : {}),
    ...(descMap.has(r.internal_id) ? { shortDescription: descMap.get(r.internal_id) } : {}),
  }));
}

// ── Skill Training Options ───────────────────────────────────

/**
 * Returns skill training entries available for a given class category.
 * Used when the interpreter produces a Skill Training selection with
 * a class-specific category (e.g., Category="ID_FMP_CLASS_3" for Fighter).
 */
export async function getSkillTrainingOptions(
  categoryId: string,
): Promise<Array<{ internalId: string; name: string }>> {
  const { rows } = await getPool().query(
    `SELECT re.internal_id, re.name
     FROM raw_elements re
     WHERE re.element_type = 'Skill Training'
       AND $1 = ANY(re.category_refs)
     ORDER BY re.name`,
    [categoryId],
  );
  return rows.map(r => ({ internalId: r.internal_id, name: r.name }));
}

// ── Item Sets ────────────────────────────────────────────────

export interface ItemSetBenefit extends RawEntryWithRules {
  pieceCount: number;
}

export interface ItemSetBundle {
  setInternalId: string;
  setName: string;
  setTier: string | null;
  benefits: ItemSetBenefit[];
}

export interface ItemSetsResponse {
  /** Map of item internalId → set internalId (only items that belong to a set). */
  membership: Record<string, string>;
  /** Set entries (with their benefits and raw rules) for every set referenced in membership. */
  sets: ItemSetBundle[];
}

/**
 * Given a list of item internal IDs, returns which sets they belong to
 * and the full benefit entries (with RuleNode rules) for those sets.
 *
 * Benefits are attached to the set as raw entries — the client runs
 * the interpreter over them when enough pieces are equipped.
 */
export async function getItemSetsForItems(itemInternalIds: string[]): Promise<ItemSetsResponse> {
  if (itemInternalIds.length === 0) {
    return { membership: {}, sets: [] };
  }

  const pool = getPool();

  // Step 1: find set memberships by joining item internal IDs through entries + entry_relationships.
  // item (raw_elements.internal_id) → entries.id → entry_relationships.from_entry_id
  //   → entry_relationships.to_entry_id → entries.internal_id (the set)
  const membershipResult = await pool.query(
    `SELECT
       from_e.internal_id AS item_internal_id,
       to_e.internal_id   AS set_internal_id,
       to_e.name          AS set_name,
       to_e.tier          AS set_tier
     FROM entry_relationships r
     JOIN entries from_e ON from_e.id = r.from_entry_id
     JOIN entries to_e   ON to_e.id   = r.to_entry_id
     WHERE r.relationship = 'part_of_set'
       AND to_e.category = 'item-set'
       AND from_e.internal_id = ANY($1::text[])`,
    [itemInternalIds],
  );

  const membership: Record<string, string> = {};
  const setMeta = new Map<string, { name: string; tier: string | null }>();
  for (const row of membershipResult.rows) {
    membership[row.item_internal_id] = row.set_internal_id;
    if (!setMeta.has(row.set_internal_id)) {
      setMeta.set(row.set_internal_id, { name: row.set_name, tier: row.set_tier });
    }
  }

  if (setMeta.size === 0) {
    return { membership: {}, sets: [] };
  }

  // Step 2: for each unique set, fetch all its benefit entries (with rules).
  // benefits point at the set via entry_relationships.to_entry_id = set, category = 'item-set-benefit'.
  const setIds = [...setMeta.keys()];
  const benefitsResult = await pool.query(
    `SELECT
       to_e.internal_id              AS set_internal_id,
       benefit_re.internal_id        AS benefit_internal_id,
       benefit_re.name               AS benefit_name,
       benefit_re.element_type       AS benefit_element_type,
       benefit_re.rules              AS benefit_rules,
       benefit_e.fields->>'Piece Count' AS piece_count
     FROM entry_relationships r
     JOIN entries from_e       ON from_e.id = r.from_entry_id
     JOIN entries to_e         ON to_e.id   = r.to_entry_id
     JOIN raw_elements benefit_re ON benefit_re.internal_id = from_e.internal_id
     JOIN entries benefit_e    ON benefit_e.internal_id = from_e.internal_id
     WHERE r.relationship = 'part_of_set'
       AND from_e.category = 'item-set-benefit'
       AND to_e.internal_id = ANY($1::text[])
     ORDER BY to_e.internal_id,
              CASE WHEN benefit_e.fields->>'Piece Count' ~ '^[0-9]+$'
                   THEN (benefit_e.fields->>'Piece Count')::int
              END NULLS LAST,
              benefit_re.name`,
    [setIds],
  );

  const setsById = new Map<string, ItemSetBundle>();
  for (const setId of setIds) {
    const meta = setMeta.get(setId)!;
    setsById.set(setId, {
      setInternalId: setId,
      setName: meta.name,
      setTier: meta.tier,
      benefits: [],
    });
  }

  for (const row of benefitsResult.rows) {
    const bundle = setsById.get(row.set_internal_id);
    if (!bundle) continue;
    const pieceCount = parseInt(row.piece_count, 10);
    bundle.benefits.push({
      internalId: row.benefit_internal_id,
      name: row.benefit_name,
      elementType: row.benefit_element_type,
      rules: row.benefit_rules || [],
      pieceCount: isNaN(pieceCount) ? 2 : pieceCount,
    });
  }

  return {
    membership,
    sets: [...setsById.values()],
  };
}

// ── Helpers ──────────────────────────────────────────────────

function mapRow(row: any): RawEntryWithRules {
  const entry: RawEntryWithRules = {
    internalId: row.internal_id,
    name: row.name,
    elementType: row.element_type,
    rules: row.rules || [],
  };
  // Include specifics for Build entries — they contain suggested powers/feats/skills
  if (row.element_type === 'Build' && row.specifics) {
    entry.specifics = row.specifics;
  }
  // Include _ParentClass for variant/Essentials classes (e.g., Protector → Druid)
  // This comes from the XML and enables data-driven power lookups for variant classes.
  // Role rides along so saves can stamp the party role (0.8.6 readiness card)
  // for ANY class — including homebrew — without a client-side class map.
  // 'Hybrid Class' rides the same whitelist: the Essentials hybrid halves
  // (Hybrid Sentinel/Cavalier/Blackguard/Executioner/Binder) carry
  // _ParentClass too, and the store's hybridQueryClassNames needs it to map
  // each half to the class its powers are stored under (wave-2 H1/H3 —
  // the first fix pass failed verification purely because this branch
  // dropped specifics for that element type).
  if (row.element_type === 'Class' || row.element_type === 'Hybrid Class') {
    const classSpecifics: Record<string, string> = {};
    if (row.specifics?.['_ParentClass']) classSpecifics['_ParentClass'] = row.specifics['_ParentClass'];
    if (row.specifics?.['Role']) classSpecifics['Role'] = row.specifics['Role'];
    // 0.8.365 (lane K): a Hybrid Class half's base class rides too ("Hybrid Fighter" → ID_FMP_CLASS_3). Without it the
    // table derived the base client-side (heroSetup hybridBaseClassesFrom: _ParentClass, else the class of the same name)
    // so a hybrid fighter's Combat Challenge could fire; that derivation is now the fallback.
    if (row.element_type === 'Hybrid Class' && row.specifics?.['_BaseClass']) classSpecifics['_BaseClass'] = row.specifics['_BaseClass'];
    if (Object.keys(classSpecifics).length) entry.specifics = classSpecifics;
  }
  // A feat's "Associated Powers" names the powers its "<feat id>
  // association:damage" bonus reaches (every Divine Power domain feat —
  // Power of Poison's +2 to Grasping Shards). Without the list the sheet's
  // math could never match the bucket (0.8.326).
  if (row.element_type === 'Feat' && row.specifics?.['Associated Powers']) {
    entry.specifics = { 'Associated Powers': row.specifics['Associated Powers'] };
  }
  return entry;
}
