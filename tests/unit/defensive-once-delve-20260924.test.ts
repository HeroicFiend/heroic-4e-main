/**
 * 0.8.318 (review of the sheet fixes): the delve counted a Defensive weapon twice for a dual-wielder. The seat's AC is
 * the builder's, which already carries the parrying dagger's +1; the engine then added its own `weaponPropertyModifiers`
 * +1 on top (a short sword and parrying dagger: AC 39 where the sheet and the offline Character Builder say 38). A seat
 * whose defenses the builder derived now says so, and the engine adds the +1 only to hand-set defenses
 * (packages/shared/tests/combat/s4-resources-items.test.ts covers the engine half).
 *
 * Run: node --import tsx --test tests/unit/defensive-once-delve-20260924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'hero', characterId: 'c-21', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
const char = { name: 'Assassin', level: 21, className: 'Fighter', payload: { version: 3, level: 21, selectedEquipment: [] } };
const stamp: HeroStamp = {
  maxHp: 150, surgesPerDay: 12, surgeValue: 37, speed: 6,
  abilities: { Str: 20, Con: 14, Dex: 22, Int: 10, Wis: 12, Cha: 10 },
  proficiencies: [],
};

test('a seat with the builder\'s defenses is marked as already carrying the loadout', () => {
  const built = buildHeroSetup(char, { ...stamp, defenses: { ac: 38, fortitude: 33, reflex: 36, will: 30 } }, new Map(), seat);
  assert.equal(built.setup.defenses.ac, 38);
  assert.equal(built.setup.defensesIncludeLoadout, true);
});

test('estimated defenses (no stamp) leave the engine to add the loadout\'s properties', () => {
  const built = buildHeroSetup(char, stamp, new Map(), seat);
  assert.equal(built.setup.defensesIncludeLoadout, undefined);
});
