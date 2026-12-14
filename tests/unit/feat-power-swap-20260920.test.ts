/**
 * 0.8.314 (report #5): "Improved Razor Storm should be a close burst 2."
 *
 * Glint, a bladeling fighter holding the feat, played the RACIAL Razor Storm all delve — burst 1, 1d6 + ability
 * — where the feat's own power (ID_FMP_POWER_5600, Display "Feat Power") is a close burst 2 for 1d8 + ability
 * with ongoing 5. The compendium links the two by prose alone: ID_FMP_FEAT_1059's description reads "Replace
 * your razor storm power with the following power", the feat has no grant relationship, and the replacement
 * entry has no class and no feat of its own. So nothing seats it.
 *
 * `featPowerSwaps.ts` names those pairs, and Hero Setup reads the replacement's card in place of the printed
 * one whenever the feat is on the sheet. The whole point is that this is a NAMED list, not a guess: a build
 * without the feat is untouched, and a replacement whose fields never arrived leaves the printed power alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEAT_POWER_SWAPS, featPowerSwapFields, featPowerSwapFor, featPowerSwapsFrom,
} from '../../packages/client/src/proving/featPowerSwaps.js';

/** 0.8.315: the swap list a build carrying these feature NAMES resolves to (no printed text, so these rows
 *  come from the named registry rather than the sentence reader — which is exactly what the fallback is for). */
const swapsFor = (names: string[]) => featPowerSwapsFrom(names.map(name => ({ name })));

/** ID_FMP_POWER_5600 exactly as /api/entries returns it. */
const IMPROVED_RAZOR_STORM: Record<string, string> = {
  Hit: '1d8 + Dexterity modifier damage, and ongoing 5 damage (save ends).',
  Attack: 'Strength + 2 vs. Reflex, Constitution +2 vs. Reflex, or Dexterity + 2 vs. Reflex',
  Display: 'Feat Power',
  Special: 'When you create your character, choose Strength, Constitution, or Dexterity as the ability score you use when making attack rolls with this power.',
  Targets: 'Each creature in burst',
  'Action Type': 'Minor Action',
  'Attack Type': 'Close burst 2',
  'Power Usage': 'Encounter',
};

test('the registry names the feat, the power it replaces and the replacement', () => {
  const row = FEAT_POWER_SWAPS.find(s => s.feat === 'improved razor storm');
  assert.ok(row, 'Improved Razor Storm is on the list');
  assert.equal(row!.replaces, 'razor storm');
  assert.equal(row!.powerId, 'ID_FMP_POWER_5600');
  for (const s of FEAT_POWER_SWAPS) {
    assert.equal(s.feat, s.feat.toLowerCase(), 'feat names are stored lowercase');
    assert.equal(s.replaces, s.replaces.toLowerCase(), 'so are the power names');
  }
});

test('the replacement card is fetched only for a build that carries the feat', () => {
  assert.deepEqual(swapsFor(['Improved Razor Storm', 'Toughness']).map(s => s.powerId), ['ID_FMP_POWER_5600']);
  assert.deepEqual(swapsFor(['Toughness', 'Weapon Focus (Heavy Blade)']), []);
});

test('the swap applies to the printed power, and only with the feat in hand', () => {
  assert.ok(featPowerSwapFor('Razor Storm', swapsFor(['Improved Razor Storm'])));
  assert.ok(featPowerSwapFor('razor storm ', swapsFor([' improved razor storm'])), 'case and whitespace do not decide it');
  assert.equal(featPowerSwapFor('Razor Storm', swapsFor(['Toughness'])), null, 'no feat, no swap');
  assert.equal(featPowerSwapFor('Twin Strike', swapsFor(['Improved Razor Storm'])), null, 'a different card is untouched');
});

test('the replacement hands the compiler its OWN area, attack line and hit line', () => {
  const swap = featPowerSwapFor('Razor Storm', swapsFor(['Improved Razor Storm']))!;
  const f = featPowerSwapFields(swap, IMPROVED_RAZOR_STORM);
  assert.ok(f);
  assert.equal(f!.name, 'Improved Razor Storm');
  assert.equal(f!.attackType, 'Close burst 2', 'burst 2, not the racial power’s burst 1');
  assert.equal(f!.target, 'Each creature in burst');
  assert.match(f!.hitLine!, /1d8 \+ Dexterity modifier damage, and ongoing 5/);
  assert.match(f!.attackLine!, /vs\. Reflex/);
  assert.equal(f!.actionType, 'Minor Action');
  assert.equal(f!.usage, 'Encounter');
});

test('with no card to read, the printed power stands', () => {
  const swap = featPowerSwapFor('Razor Storm', swapsFor(['Improved Razor Storm']))!;
  assert.equal(featPowerSwapFields(swap, undefined), null);
  assert.equal(featPowerSwapFields(swap, {}), null);
});

test('a card with fields but nothing to DO is not seated either', () => {
  // A row that came back with a range and a usage but neither a Hit nor an Effect line is not a playable
  // card; seating it would trade the racial power for one that does nothing at all.
  const swap = featPowerSwapFor('Razor Storm', swapsFor(['Improved Razor Storm']))!;
  assert.equal(featPowerSwapFields(swap, { 'Attack Type': 'Close burst 2', 'Power Usage': 'Encounter' }), null);
  // Either line on its own is enough.
  assert.ok(featPowerSwapFields(swap, { 'Attack Type': 'Close burst 2', Hit: '1d8 damage.' }));
  assert.ok(featPowerSwapFields(swap, { 'Attack Type': 'Close burst 2', Effect: 'You shift 1 square.' }));
});
