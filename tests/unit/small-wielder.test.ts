/**
 * Small wielders (PH p.215) — legality authority in shared/rules/smallWielder,
 * consumed by the gear step, the 1H/2H toggle and the weapon damage math.
 * A user's halfling paladin held a longsword one-handed beside a heavy
 * shield (tracker D6ey6ecW).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canWieldAtSize, occupiesBothHands, versatileBonusApplies, versatileForcedTwoHanded, isSmallSize,
} from '../../packages/shared/src/rules/smallWielder.js';

const longsword = { name: 'Longsword', handsRequired: 'One-Handed', weaponProperties: 'Versatile' };
const fullblade = { name: 'Fullblade', handsRequired: 'Two-Handed', weaponProperties: 'High Crit' };
const smallFullblade = { name: 'Small Fullblade', handsRequired: 'Two-Handed', weaponProperties: 'High Crit, Small' };
const dagger = { name: 'Dagger', handsRequired: 'One-Handed', weaponProperties: 'Light Thrown, Off-Hand' };

test('size words: Small and Tiny count, Medium and blank do not', () => {
  assert.equal(isSmallSize('Small'), true);
  assert.equal(isSmallSize('tiny'), true);
  assert.equal(isSmallSize('Medium'), false);
  assert.equal(isSmallSize(undefined), false);
});

test('a Small character cannot wield a two-handed weapon unless it has the Small property', () => {
  const no = canWieldAtSize('Small', fullblade);
  assert.equal(no.ok, false);
  assert.match(no.reason ?? '', /two-handed/i);
  assert.equal(canWieldAtSize('Small', smallFullblade).ok, true);
  assert.equal(canWieldAtSize('Small', longsword).ok, true);
  assert.equal(canWieldAtSize('Small', dagger).ok, true);
  assert.equal(canWieldAtSize('Medium', fullblade).ok, true);
});

test('a Small character holds a versatile weapon two-handed: both hands, no +1', () => {
  assert.equal(versatileForcedTwoHanded('Small', longsword), true);
  assert.equal(versatileForcedTwoHanded('Medium', longsword), false);
  assert.equal(versatileForcedTwoHanded('Small', dagger), false);
  assert.equal(occupiesBothHands('Small', { ...longsword, versatileMode: '1h' }), true);
  assert.equal(occupiesBothHands('Medium', { ...longsword, versatileMode: '1h' }), false);
  assert.equal(occupiesBothHands('Medium', { ...longsword, versatileMode: '2h' }), true);
  assert.equal(occupiesBothHands('Medium', fullblade), true);
  assert.equal(occupiesBothHands('Small', null), false);
  assert.equal(versatileBonusApplies('Small', longsword, '2h'), false);
  assert.equal(versatileBonusApplies('Medium', longsword, '2h'), true);
  assert.equal(versatileBonusApplies('Medium', longsword, '1h'), false);
  assert.equal(versatileBonusApplies('Medium', fullblade, '2h'), false);
});

test('the Small property lifts the versatile restriction too', () => {
  const smallLongsword = { ...longsword, weaponProperties: 'Versatile, Small' };
  assert.equal(versatileForcedTwoHanded('Small', smallLongsword), false);
  assert.equal(versatileBonusApplies('Small', smallLongsword, '2h'), true);
});
