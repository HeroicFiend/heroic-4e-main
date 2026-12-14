/**
 * 0.8.362 (7FwMjqsL — "No way to activate elemental converters"): which items' own text offers a damage-type
 * switch, and which powers a switched item retypes. The printed lines are prod's (Frost / Lightning / Flaming / Acidic
 * Weapon +1).
 *
 * Run: node --import tsx --test tests/unit/damage-type-switch-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { damageTypeSwitches, switchedDamageType, rowDamageTypeSwitches } from '../../packages/client/src/utils/damageTypeSwitch.ts';

const FROST = { Power: 'Power (At-Will • Cold): Free Action.  All damage dealt by this weapon is cold damage. Another free action returns the damage to normal.\rPower (Daily • Cold): Free Action. Use this power when you hit with the weapon. The target takes an extra 1d8 cold damage and is slowed until the end of your next turn.', Critical: '+1d6 cold damage' };
const LIGHTNING = { Power: 'Power (At-Will • Lightning): Free Action. All damage dealt by this weapon is lightning damage. Another free action returns the damage to normal.' };
const FLAMING = { Power: 'Power (At-Will • Fire): Free Action. All untyped damage dealt by this weapon changes to fire damage. Another free action returns the damage to normal.' };
const ACIDIC = { Power: 'Power (Encounter • Acid): Standard Action. Make a melee basic attack with the weapon against a target within 5 squares of you. All damage dealt by this basic attack is acid damage.' };

test('the item\'s own words offer the switch: Frost, Lightning, Flaming (untyped only); a one-attack conversion does not', () => {
  assert.deepEqual(damageTypeSwitches(FROST), [{ type: 'cold' }]);
  assert.deepEqual(damageTypeSwitches(LIGHTNING), [{ type: 'lightning' }]);
  assert.deepEqual(damageTypeSwitches(FLAMING), [{ type: 'fire', untypedOnly: true }]);
  assert.deepEqual(damageTypeSwitches(ACIDIC), []);
  assert.deepEqual(damageTypeSwitches({ Critical: '+1d6 cold damage' }), [], 'a critical line is no switch');
  assert.deepEqual(damageTypeSwitches(null), []);
  // A choice of types, as some implements print it.
  assert.deepEqual(damageTypeSwitches({ Property: 'All damage dealt by this implement is your choice of acid, cold, or fire damage.' }).map(o => o.type), ['acid', 'cold', 'fire']);
});

test('which powers a switched item retypes', () => {
  assert.equal(switchedDamageType({ type: 'cold' }, ['Weapon', 'Martial']), 'cold');
  assert.equal(switchedDamageType({ type: 'cold' }, ['Weapon', 'Radiant']), 'cold', '"all damage … is cold damage" covers typed damage too');
  assert.equal(switchedDamageType({ type: 'fire', untypedOnly: true }, ['Weapon']), 'fire');
  assert.equal(switchedDamageType({ type: 'fire', untypedOnly: true }, ['weapon', 'radiant']), null, 'Flaming changes untyped damage only');
  assert.equal(switchedDamageType(null, ['Weapon']), null);
});

test('a row\'s switch comes from its own card or from its enchantment\'s (a dagger carrying Frost Weapon +1)', async () => {
  const cards: Record<string, Record<string, string>> = { dagger: { Damage: '1d4', Group: 'Light Blade' }, frost: FROST };
  const opts = await rowDamageTypeSwitches({ id: 'dagger', enchantment: { id: 'frost' } }, async id => cards[id]);
  assert.deepEqual(opts, [{ type: 'cold' }]);
  assert.deepEqual(await rowDamageTypeSwitches({ id: 'dagger' }, async id => cards[id]), []);
  assert.deepEqual(await rowDamageTypeSwitches({ id: 'x', enchantment: { id: 'frost' } }, async () => { throw new Error('offline'); }), []);
});
