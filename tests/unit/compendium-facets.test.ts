import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FACETABLE, FACET_LABELS, CATEGORY_FACETS, DEFAULT_FACETS, facetsForCategory,
} from '../../packages/client/src/utils/compendiumFacets.ts';
import {
  buildFilterConds, facetSql, compositeFacetsAllowed, KEY_SKILL_CANON,
} from '../../packages/server/src/services/entries.ts';

/**
 * The browse page's facet mapping.
 *
 * The point of these is the wiring, not the data: the 'hands' facet once
 * shipped as a gold chip that filtered nothing because its key was in
 * CATEGORY_FACETS but not in the FACETABLE/server whitelists. Anything a
 * chip group offers has to round-trip through the URL and the request body.
 */

test('every chip group key is URL-round-trippable (FACETABLE)', () => {
  const facetable = new Set<string>(FACETABLE);
  for (const [category, groups] of Object.entries(CATEGORY_FACETS)) {
    for (const g of groups) {
      assert.ok(facetable.has(g.key),
        `${category} offers a "${g.key}" chip group that FACETABLE does not read back`);
    }
  }
  for (const g of DEFAULT_FACETS) {
    assert.ok(facetable.has(g.key), `default group "${g.key}" missing from FACETABLE`);
  }
});

test('every chip group key has an active-filter pill label', () => {
  for (const [category, groups] of Object.entries(CATEGORY_FACETS)) {
    for (const g of groups) {
      assert.ok(FACET_LABELS[g.key],
        `${category}'s "${g.key}" chip has no label for its filter pill`);
    }
  }
});

test('rituals offer Category, Kind and Key Skill (asked for on the 4e Discord)', () => {
  const keys = facetsForCategory('ritual').map(g => g.key);
  assert.deepEqual(keys, ['ritualCategory', 'ritualType', 'keySkill', 'keyword', 'source']);
  // The ask in their words: find the divination ritual you half-remember.
  const cat = CATEGORY_FACETS.ritual.find(g => g.key === 'ritualCategory');
  assert.equal(cat?.label, 'Category');
});

test('alchemical formulas and martial practices ride the same category', () => {
  // They are not separate compendium categories — they are `fields.Type`
  // values inside `ritual`, so the Kind chip is what separates them.
  const kind = CATEGORY_FACETS.ritual.find(g => g.key === 'ritualType');
  assert.ok(kind, 'ritual has no Kind chip group');
  assert.equal(kind!.label, 'Kind');
});

test('an unknown category falls back to keywords + sources', () => {
  assert.deepEqual(facetsForCategory('glossary'), DEFAULT_FACETS);
  assert.deepEqual(facetsForCategory(''), DEFAULT_FACETS);
});

test('no chip group repeats a key within one category', () => {
  for (const [category, groups] of Object.entries(CATEGORY_FACETS)) {
    const keys = groups.map(g => g.key);
    assert.equal(new Set(keys).size, keys.length, `${category} repeats a facet key`);
  }
});

// ── Server side: the SQL each facet key actually produces ────

test('every chip group key is filterable server-side', () => {
  for (const [category, groups] of Object.entries(CATEGORY_FACETS)) {
    for (const g of groups) {
      if (g.key === 'keyword' || g.key === 'source' || g.key === 'keySkill') continue;
      assert.ok(facetSql(g.key as never),
        `${category}'s "${g.key}" chip has no column in FACET_COLUMNS — it would filter nothing`);
    }
  }
});

test('ritual Category filters on the JSONB field, not a column', () => {
  const b = buildFilterConds({ category: 'ritual', include: { ritualCategory: ['Divination'] } });
  const where = b.conds.join(' AND ');
  assert.match(where, /e\.fields->>'Category' = ANY\(\$\d\)/);
  assert.ok(b.values.some(v => Array.isArray(v) && (v as string[])[0] === 'Divination'));
});

test('ritual Kind reads BOTH key casings (R4XhoBNh)', () => {
  // 262 rows carry fields->>'type', 33 carry fields->>'Type'. Reading only
  // the capital one made Change Self vanish from the builder's picker.
  assert.equal(facetSql('ritualType'), `COALESCE(e.fields->>'Type', e.fields->>'type')`);
  const b = buildFilterConds({ category: 'ritual', include: { ritualType: ['Alchemical Formula'] } });
  assert.match(b.conds.join(' AND '), /COALESCE\(e\.fields->>'Type', e\.fields->>'type'\) = ANY/);
});

test('Key Skill splits the printed line into single skills', () => {
  // "Arcana or Thievery (no check)" has to answer to both Arcana and
  // Thievery, or the chip means nothing on the 100+ multi-skill rituals.
  const b = buildFilterConds({ category: 'ritual', include: { keySkill: ['Arcana'] } });
  const where = b.conds.join(' AND ');
  assert.match(where, /EXISTS \(SELECT 1 FROM regexp_split_to_table/);
  assert.match(where, /btrim\(sk\)/);
  // The parenthetical is stripped before splitting, and the separators are
  // a comma or the word "or" — the two forms the corpus actually prints.
  assert.ok(where.includes(String.raw`\([^)]*\)`), 'parenthetical not stripped');
  assert.ok(where.includes(String.raw`(,|/|\sor\s|\sand\s)`), 'separators wrong');
});

test('Key Skill exclude is NULL-safe (a ritual with no skill line is not excluded)', () => {
  const b = buildFilterConds({ category: 'ritual', exclude: { keySkill: ['Arcana'] } });
  assert.match(b.conds.join(' AND '), /NOT EXISTS \(SELECT 1 FROM regexp_split_to_table/);
});

test('Key Skill folds the corpus typos onto the real skill name', () => {
  // "Theiving", "Thieving", "Healing" and "Intimidation" are curation
  // typos, not skills — as their own chips they split a skill's rituals
  // across two entries that both look right.
  const b = buildFilterConds({ category: 'ritual', include: { keySkill: ['Thievery'] } });
  const where = b.conds.join(' AND ');
  assert.match(where, /CASE\s+WHEN lower\(btrim\(sk\)\)/);
  for (const [wrong, right] of Object.entries(KEY_SKILL_CANON)) {
    assert.ok(where.includes(`= '${wrong}' THEN '${right}'`), `${wrong} → ${right} not folded`);
  }
});

// ── Category scoping (the ritual JSONB facets are not free) ──

test('ritual-only facets are ignored without a category', () => {
  // They read the JSONB blob through a regexp/COALESCE and cannot use an
  // index — unscoped, a keySkill filter seq-scans all 26k entries.
  for (const facet of ['keySkill', 'ritualType', 'ritualCategory'] as const) {
    const b = buildFilterConds({ include: { [facet]: ['Arcana'] } });
    assert.deepEqual(b.conds.filter(c => /fields|regexp_split_to_table/.test(c)), [],
      `${facet} built JSONB SQL with no category`);
  }
});

test('a different category does not get the ritual facets either', () => {
  const b = buildFilterConds({ category: 'power', include: { keySkill: ['Arcana'] } });
  assert.ok(!b.conds.join(' ').includes('regexp_split_to_table'));
  assert.equal(compositeFacetsAllowed({ category: 'power' }), false);
  assert.equal(compositeFacetsAllowed({ category: 'ritual' }), true);
  assert.equal(compositeFacetsAllowed({}), false);
});

test('a facet counting its own group ignores its own selections', () => {
  // Standard faceted search: picking "Divination" must not blank the other
  // Category chips, but it MUST still narrow the Key Skill counts.
  const params = {
    category: 'ritual',
    include: { ritualCategory: ['Divination'], keySkill: ['Arcana'] },
  };
  const own = buildFilterConds(params, 'ritualCategory').conds.join(' AND ');
  assert.ok(!own.includes(`e.fields->>'Category'`), 'own include leaked into its own count');
  assert.match(own, /regexp_split_to_table/);

  const skill = buildFilterConds(params, 'keySkill').conds.join(' AND ');
  assert.ok(!skill.includes('regexp_split_to_table'), 'own Key Skill include leaked into its own count');
  assert.match(skill, /e\.fields->>'Category'/);
});

test('the existing scalar facets still qualify to the e alias', () => {
  // The FACET_COLUMNS values became fully-qualified expressions so COALESCE
  // could be one of them; a value that forgot its `e.` would produce
  // `class_name = $1`, which is ambiguous the moment a join appears.
  for (const key of ['className', 'featType', 'hands', 'creatureOrigin'] as const) {
    assert.match(facetSql(key), /^(e\.|COALESCE\(e\.)/, `${key} lost its e. prefix`);
  }
});
