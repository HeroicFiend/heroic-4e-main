/**
 * 0.8.365: "paragon multiclassing as a <class>" (Sorcerous Power, Agile Brawler, Battle Acumen, Battle Instructor,
 * Channel of Faith / Invocation / Valor / Vengeance, Courageous Shooter, First In, Healing Song, Implement Master, Walker
 * in Gloom, Wild Savant; Darkened Soul writes "as assassin.") and "paragon multiclassing in a <source> class" (Martial
 * Archetype and its four features) were never checked: the builder offered them to anyone with the multiclass feat.
 * The client now says which class the character paragon multiclasses as (its paragon path makes "$$MULTICLASS" picks —
 * useEligibilityParams.paragonMulticlassAs) and the server judges the clause (builder.ts judgeParagonMulticlassClause).
 *
 * Run: node --import tsx --test tests/unit/paragon-multiclass-prereq-1206.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility, judgeParagonMulticlassClause } from '../../packages/server/src/services/builder.ts';
import { paragonMulticlassAs } from '../../packages/client/src/composables/useEligibilityParams.ts';

const SORC = 'Any multiclass sorcerer feat, paragon multiclassing as a sorcerer';
const DARK = '11th level, Shadow Initiate feat, paragon multiclassing as assassin.';
const ARCH = '21st level, any martial class, paragon multiclassing in a martial class';
const base = { level: 12, multiclassTargets: ['sorcerer'], selectedFeatNames: ['Arcane Prodigy'], grantedFeatNames: [] };

test('the clause kinds: as a class, as a bare class name, in a source class; not this kind → null', () => {
  assert.equal(judgeParagonMulticlassClause('paragon multiclassing as a sorcerer', { ...base, paragonMulticlass: 'Sorcerer' }), 'met');
  assert.equal(judgeParagonMulticlassClause('paragon multiclassing as an invoker', { ...base, paragonMulticlass: 'Sorcerer' }) instanceof Object, true);
  assert.equal(judgeParagonMulticlassClause('paragon multiclassing as assassin', { ...base, paragonMulticlass: 'Assassin' }), 'met');
  assert.deepEqual(judgeParagonMulticlassClause('paragon multiclassing as a sorcerer', { ...base, paragonMulticlass: '' }),
    { note: 'Requires paragon multiclassing as a sorcerer' });
  assert.equal(judgeParagonMulticlassClause('paragon multiclassing in a martial class', { ...base, paragonMulticlass: 'Fighter', paragonMulticlassSource: 'Martial' }), 'met');
  assert.deepEqual(judgeParagonMulticlassClause('paragon multiclassing in a martial class', { ...base, paragonMulticlass: 'Wizard', paragonMulticlassSource: 'Arcane' }),
    { note: 'Requires paragon multiclassing in a martial class' });
  assert.equal(judgeParagonMulticlassClause('paragon multiclassing in a martial class', { ...base, paragonMulticlass: 'Homebrewer', paragonMulticlassSource: '' }), 'unchecked');
  // not told (an older client): the old reading — never blocks on its own
  assert.equal(judgeParagonMulticlassClause('paragon multiclassing as a sorcerer', base), 'met');
  assert.equal(judgeParagonMulticlassClause('paragon multiclassing as a fighter', base), 'unchecked');
  assert.equal(judgeParagonMulticlassClause('any multiclass sorcerer feat', base), null);
});

test('the printed prerequisites: offered only to a character paragon multiclassing as that class', () => {
  assert.equal(checkFeatEligibility(SORC, 'paragon', 12, { ...base, paragonMulticlass: 'Sorcerer' }).eligible, true);
  const no = checkFeatEligibility(SORC, 'paragon', 12, { ...base, paragonMulticlass: '' });
  assert.equal(no.eligible, false);
  assert.equal(no.note, 'Requires paragon multiclassing as a sorcerer');
  assert.equal(checkFeatEligibility(DARK, 'paragon', 12, { ...base, multiclassTargets: ['assassin'], selectedFeatNames: ['Shadow Initiate'], paragonMulticlass: 'Assassin' }).eligible, true);
  assert.equal(checkFeatEligibility(DARK, 'paragon', 12, { ...base, multiclassTargets: ['assassin'], selectedFeatNames: ['Shadow Initiate'], paragonMulticlass: '' }).eligible, false);
  const fighter = { level: 21, classPowerSource: 'Martial', multiclassTargets: ['rogue'], selectedFeatNames: [], grantedFeatNames: [] };
  assert.equal(checkFeatEligibility(ARCH, null, 21, { ...fighter, paragonMulticlass: 'Rogue', paragonMulticlassSource: 'Martial' }).eligible, true);
  assert.equal(checkFeatEligibility(ARCH, null, 21, { ...fighter, paragonMulticlass: 'Wizard', paragonMulticlassSource: 'Arcane' }).eligible, false);
  assert.equal(checkFeatEligibility(ARCH, null, 21, { ...fighter, paragonMulticlass: '' }).eligible, false);
});

test('the client: paragon multiclassing is the paragon path making picks from the multiclass class', () => {
  assert.equal(paragonMulticlassAs({ powerSlots: [{ usage: 'Encounter' }, { usage: 'Encounter', multiclassPick: true }], paragonMulticlassClassName: 'Sorcerer' }), 'Sorcerer');
  assert.equal(paragonMulticlassAs({ powerSlots: [{ usage: 'Encounter' }], paragonMulticlassClassName: 'Sorcerer' }), '', 'a multiclass feat alone is not paragon multiclassing');
  assert.equal(paragonMulticlassAs({ powerSlots: [], paragonMulticlassClassName: null }), '');
});
