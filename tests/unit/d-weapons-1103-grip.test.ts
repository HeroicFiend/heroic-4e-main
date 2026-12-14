/**
 * 0.8.348 — lane D-WEAPONS, item 1 (#general): the versatile two-hand grip on the SHEET.
 *  - the card's damage workup carries the Versatile +1 line only in the 2H grip (usePowerMath's `versatile2h`);
 *  - the drawer's "Two hands" button model (`gripToggleFor`): offered on a versatile main-hand weapon while the off hand
 *    and the shield slot are empty, never to a Small wielder's forced grip, never on a two-handed weapon;
 *  - the grip drops when the other hand is filled (`dropGripWhenHandFilled`, run by the builder store on every gear
 *    change, so the builder's Gear step and the delve drawer share it);
 *  - normalizeBuild carries the grip and the weapon's properties to the drawer.
 *
 * Run: node --import tsx --test tests/unit/d-weapons-1103-grip.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { computePowerWorkup, type PowerMathInput, type WeaponContext } from '../../packages/shared/src/powerMath.js';
import { versatileBonusApplies } from '../../packages/shared/src/rules/smallWielder.js';
import { dropGripWhenHandFilled, gripToggleFor, setGripOnRows } from '../../packages/shared/src/rules/versatileGrip.js';
import { normalizeBuild } from '../../packages/client/src/utils/normalizeBuild.js';

const SWORD_ROW = { id: 'ls1', name: 'Longsword', equippedSlot: 'mainHand', weaponProperties: 'Versatile', handsRequired: 'One-Handed' };
const DAGGER_ROW = { id: 'dg1', name: 'Dagger', equippedSlot: 'offHand', weaponProperties: 'Off-Hand, Light Thrown', handsRequired: 'One-Handed' };
const SHIELD_ROW = { id: 'sh1', name: 'Heavy Shield', equippedSlot: 'shield' };

function workup(versatileMode: '1h' | '2h' | undefined, size = 'Medium') {
  // The same reading usePowerMath makes for the main-hand weapon context.
  const twoHands = versatileBonusApplies(size, { weaponProperties: 'Versatile' }, versatileMode);
  const weapon: WeaponContext = {
    name: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8', enhancement: 1,
    ...(twoHands ? { flatDamageBonus: 1, flatDamageLabel: 'versatile (two-handed)' } : {}),
  };
  const input: PowerMathInput = {
    level: 1, abilityMods: { str: 4, con: 2, dex: 1, int: 0, wis: 1, cha: -1 },
    statBonuses: new Map(), stats: new Map(), weapon, implement: null,
  };
  return computePowerWorkup(input, { keywords: ['weapon', 'martial'], attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.', attackType: 'melee' });
}

test('the sheet card: a 2H grip adds the "versatile (two-handed)" +1 line; 1H and never-chosen do not', () => {
  const two = workup('2h')!.damage!;
  const line = two.terms.find(t => /versatile/.test(t.label));
  assert.deepEqual(line && { label: line.label, value: line.value }, { label: 'versatile (two-handed)', value: 1 });
  assert.equal(workup('1h')!.damage!.terms.some(t => /versatile/.test(t.label)), false);
  assert.equal(workup(undefined)!.damage!.terms.some(t => /versatile/.test(t.label)), false);
  assert.equal(workup('2h', 'Small')!.damage!.terms.some(t => /versatile/.test(t.label)), false, 'Small: forced grip, no +1 (PH p.215)');
});

test('the drawer button: offered on a versatile main hand with the other hand empty, on/off from the row', () => {
  assert.deepEqual(gripToggleFor([SWORD_ROW])?.on, false);
  assert.equal(gripToggleFor([SWORD_ROW])?.itemKey, 'ls1');
  assert.equal(gripToggleFor([{ ...SWORD_ROW, versatileMode: '2h' }])?.on, true);
  assert.equal(gripToggleFor([SWORD_ROW, DAGGER_ROW]), null, 'a dagger in the off hand: no button');
  assert.equal(gripToggleFor([SWORD_ROW, SHIELD_ROW]), null, 'a shield: no button');
  assert.equal(gripToggleFor([{ ...SWORD_ROW, weaponProperties: 'High Crit', handsRequired: 'Two-Handed', name: 'Greatsword' }]), null);
  assert.equal(gripToggleFor([{ ...SWORD_ROW, equippedSlot: 'offHand' }]), null, 'only the main hand');
  assert.equal(gripToggleFor([SWORD_ROW], 'Small'), null, "a Small wielder's grip is not a choice");
  assert.match(gripToggleFor([SWORD_ROW])!.title, /\+1 damage/);
});

test('setGripOnRows sets the main-hand row only', () => {
  const rows = setGripOnRows([SWORD_ROW, { ...DAGGER_ROW, equippedSlot: undefined }], 'ls1', '2h');
  assert.equal(rows[0].versatileMode, '2h');
  assert.equal((rows[1] as { versatileMode?: string }).versatileMode, undefined);
});

test('filling the off hand or the shield slot drops the grip; nothing else changes', () => {
  const held = [{ ...SWORD_ROW, versatileMode: '2h' as const }];
  assert.equal(dropGripWhenHandFilled(held), held, 'nothing in the other hand: the same array back');
  const withDagger = dropGripWhenHandFilled([...held, DAGGER_ROW]);
  assert.equal(withDagger[0].versatileMode, '1h');
  assert.equal(dropGripWhenHandFilled([...held, SHIELD_ROW])[0].versatileMode, '1h');
  assert.equal(dropGripWhenHandFilled([...held, SHIELD_ROW], 'Small')[0].versatileMode, '2h', "a Small wielder's forced grip stays");
});

test('normalizeBuild carries the grip, the properties and the hands to the drawer', () => {
  const n = normalizeBuild({ version: 3, selectedEquipment: [{ ...SWORD_ROW, versatileMode: '2h' }, { name: 'Rope', versatileMode: 'sideways' }] })!;
  assert.equal(n.equipment[0].versatileMode, '2h');
  assert.equal(n.equipment[0].weaponProperties, 'Versatile');
  assert.equal(n.equipment[0].handsRequired, 'One-Handed');
  assert.equal(n.equipment[1].versatileMode, undefined, 'only 1h / 2h are read');
});
