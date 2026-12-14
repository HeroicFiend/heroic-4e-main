/**
 * "Granted by <feature>" on a compendium power card.
 *
 * Every fixture below is the relationship list `GET /api/entries/:id` actually
 * returns on prod today (trimmed to the rows that matter), so the rule is
 * tested against the graph it will read, not an invented one.
 *
 * The point of the rule is what it REFUSES to say: Eldritch Blast and Magic
 * Missile are picks, and the `grants` edge alone would have claimed a Master's
 * Wand or a paragon feature grants them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantedByFor, type RelatedEntryLike } from '../../packages/client/src/utils/grantedBy.js';

const rel = (relationship: string, direction: string, id: string, internalId: string, name: string, category: string): RelatedEntryLike =>
  ({ relationship, direction, entry: { id, internalId, name, category } });

// ID_FMP_POWER_13902 — the Binder's pact at-will, prints as a level-less
// "Warlock Attack" (the report that started this).
const ECHOING_DIRGE: RelatedEntryLike[] = [
  rel('belongs_to', 'from', 'u-3684', 'ID_FMP_CLASS_FEATURE_3684', 'Gloom Pact Boon (Binder)', 'class-feature'),
  rel('belongs_to', 'from', 'u-cls7', 'ID_FMP_CLASS_7', 'Warlock', 'class'),
  rel('grants', 'to', 'u-gp', 'ID_FMP_FEAT_3633_GLOOMPACT', 'Gloom Pact (Binding Initate)', 'class-feature'),
  rel('grants', 'to', 'u-3684', 'ID_FMP_CLASS_FEATURE_3684', 'Gloom Pact Boon (Binder)', 'class-feature'),
];

// ID_FMP_POWER_1452 — the Halfling's racial utility.
const SECOND_CHANCE: RelatedEntryLike[] = [
  rel('belongs_to', 'from', 'u-race5', 'ID_FMP_RACE_5', 'Halfling', 'race'),
  rel('belongs_to', 'from', 'u-rt26', 'ID_FMP_RACIAL_TRAIT_26', 'Second Chance', 'racial-trait'),
  rel('grants', 'to', 'u-f1658', 'ID_FMP_FEAT_1658', 'Halfling Soul', 'feat'),
  rel('grants', 'to', 'u-rt26', 'ID_FMP_RACIAL_TRAIT_26', 'Second Chance', 'racial-trait'),
];

// ID_FMP_POWER_1333 — a Warlock at-will you CHOOSE at level 1. Its only
// `grants` sources are a paragon feature and six Master's Wands.
const ELDRITCH_BLAST: RelatedEntryLike[] = [
  rel('belongs_to', 'from', 'u-606', 'ID_FMP_CLASS_FEATURE_606', 'Eldritch Blast', 'class-feature'),
  rel('belongs_to', 'from', 'u-cls7', 'ID_FMP_CLASS_7', 'Warlock', 'class'),
  rel('grants', 'to', 'u-1889', 'ID_FMP_CLASS_FEATURE_1889', 'Greater Study', 'class-feature'),
  rel('grants', 'to', 'u-mw', 'ID_FMP_MAGIC_ITEM_3069', "Master's Wand of Eldritch Blast +1", 'item'),
];

// ID_FMP_POWER_463 — a Wizard at-will you CHOOSE. Its parent feature (Arcane
// Fundamentals) does not grant it; a DIFFERENT class feature does.
const MAGIC_MISSILE: RelatedEntryLike[] = [
  rel('belongs_to', 'from', 'u-845', 'ID_FMP_CLASS_FEATURE_845', 'Arcane Fundamentals', 'class-feature'),
  rel('belongs_to', 'from', 'u-cls9', 'ID_FMP_CLASS_9', 'Wizard', 'class'),
  rel('grants', 'to', 'u-3037', 'ID_FMP_CLASS_FEATURE_3037', 'Magic Missile', 'class-feature'),
  rel('grants', 'to', 'u-fw', 'ID_FMP_MAGIC_ITEM_3045', 'Force Wand +1', 'item'),
];

// ID_FMP_POWER_1455 — granted by a Cleric feature AND its hybrid twin, and
// the graph names two owning classes (Cleric, Sentinel).
const HEALING_WORD: RelatedEntryLike[] = [
  rel('belongs_to', 'from', 'u-64', 'ID_FMP_CLASS_FEATURE_64', 'Healing Word', 'class-feature'),
  rel('belongs_to', 'from', 'u-64h', 'ID_FMP_CLASS_FEATURE_64H', 'Healing Word (Hybrid)', 'class-feature'),
  rel('belongs_to', 'from', 'u-cls2', 'ID_FMP_CLASS_2', 'Cleric', 'class'),
  rel('belongs_to', 'from', 'u-sent', 'ID_FMP_CLASS_SENTINEL', 'Sentinel', 'class'),
  rel('grants', 'to', 'u-64', 'ID_FMP_CLASS_FEATURE_64', 'Healing Word', 'class-feature'),
  rel('grants', 'to', 'u-64h', 'ID_FMP_CLASS_FEATURE_64H', 'Healing Word (Hybrid)', 'class-feature'),
];

test('a pact spell names the feature that hands it over', () => {
  const g = grantedByFor('power', ECHOING_DIRGE);
  assert.ok(g);
  assert.deepEqual(g.features.map(f => f.name), ['Gloom Pact Boon (Binder)']);
  assert.equal(g.features[0].id, 'u-3684');
  assert.equal(g.owner, 'Warlock');
  assert.equal(g.noun, 'class feature');
});

test('a racial power names the trait and the race', () => {
  const g = grantedByFor('power', SECOND_CHANCE);
  assert.ok(g);
  assert.deepEqual(g.features.map(f => f.name), ['Second Chance']);
  assert.equal(g.owner, 'Halfling');
  assert.equal(g.noun, 'racial trait');
});

test('a power you PICK says nothing', () => {
  // The wands and Greater Study grant it; the feature it hangs off does not.
  assert.equal(grantedByFor('power', ELDRITCH_BLAST), null);
  assert.equal(grantedByFor('power', MAGIC_MISSILE), null);
});

test('several granting features, ambiguous owner', () => {
  const g = grantedByFor('power', HEALING_WORD);
  assert.ok(g);
  assert.deepEqual(g.features.map(f => f.name), ['Healing Word', 'Healing Word (Hybrid)']);
  // Two classes claim it — better to name none than the wrong one.
  assert.equal(g.owner, null);
  assert.equal(g.noun, 'class features');
});

test('only powers, and only with a graph', () => {
  assert.equal(grantedByFor('feat', ECHOING_DIRGE), null);
  assert.equal(grantedByFor('class-feature', ECHOING_DIRGE), null);
  assert.equal(grantedByFor('power', []), null);
  assert.equal(grantedByFor('power', null), null);
  assert.equal(grantedByFor(null, ECHOING_DIRGE), null);
});
