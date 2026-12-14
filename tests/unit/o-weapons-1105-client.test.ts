/**
 * 0.8.351 — lane O-WEAPONS, the client halves:
 *   - item 6: a save from before the builder stored a row's Properties gets them derived on load, so the drawer offers the
 *     "Two hands" button without a re-save (utils/weaponRowProps.ts + rules/versatileGrip.ts `gripToggleFor`);
 *   - item 2: the drawer's damage-type switch finds the item's own card for a Gear row (utils/retypeSwitch.ts);
 *   - item 5: Crossbow Savant's flags read from its prod text and applied to a printed range (utils/weaponRangeFlags.ts);
 *   - item 6 (Scrappy): the sheet's "versatile:damage" bucket needs the two-hand grip (powerMath `twoHandGrip`).
 *
 * Run: node --import tsx --test tests/unit/o-weapons-1105-client.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveWeaponRowProps, rowsMissingWeaponProps, withDerivedWeaponProps } from '../../packages/client/src/utils/weaponRowProps.ts';
import { retypeSwitches, switchForRow, switchLabel } from '../../packages/client/src/utils/retypeSwitch.ts';
import { rangeWithWeaponFlags, weaponFlagsFromTexts } from '../../packages/client/src/utils/weaponRangeFlags.ts';
import { gripToggleFor } from '../../packages/shared/src/rules/versatileGrip.ts';
import { computePowerWorkup, type PowerMathInput, type WeaponContext } from '../../packages/shared/src/powerMath.ts';

// Prod Longsword (ID_FMP_WEAPON_19): Properties "Versatile", Hands Required "One-Handed".
const LONGSWORD_FIELDS = { Properties: 'Versatile', 'Hands Required': 'One-Handed', Group: 'Heavy Blade' };

test('an old save\'s longsword row gets its Properties on load, and the Two hands button appears', async () => {
  const rows = [{ id: '01d29196-3929-4e19-a65b-379f026be569#1', name: 'Longsword', weaponGroup: 'Heavy Blade', equippedSlot: 'mainHand' }];
  assert.equal(gripToggleFor(rows), null, 'before: no Properties on the row, no button');
  assert.equal(rowsMissingWeaponProps(rows).length, 1);
  const asked: string[] = [];
  const derived = await deriveWeaponRowProps(rows, async id => { asked.push(id); return LONGSWORD_FIELDS; });
  assert.deepEqual(asked, ['01d29196-3929-4e19-a65b-379f026be569'], 'the base entry id (the #instance suffix stripped)');
  const filled = withDerivedWeaponProps(rows, derived);
  assert.equal(filled[0].weaponProperties, 'Versatile');
  assert.equal(filled[0].handsRequired, 'One-Handed');
  const t = gripToggleFor(filled);
  assert.ok(t, 'after: the button is offered');
  assert.equal(t!.on, false);
});

test('a row saved with no weapon group at all (Kaeltor\'s Longsword) gets its group, so the hand buttons show; worn gear is never fetched', async () => {
  const rows = [
    { id: 'ls', name: 'Longsword' },
    { id: 'kit', name: "Adventurer's Kit" },
    { id: 'armor', name: 'Leather Armor', equippedSlot: 'armor' },
  ];
  assert.deepEqual(rowsMissingWeaponProps(rows).map(r => r.id), ['ls', 'kit'], 'armor is worn, not looked up');
  const derived = await deriveWeaponRowProps(rows, async id => (id === 'ls' ? { ...LONGSWORD_FIELDS, Damage: '1d8' } : {}));
  const filled = withDerivedWeaponProps(rows, derived);
  assert.equal(filled[0].weaponGroup, 'Heavy Blade');
  assert.equal(filled[1].weaponGroup, undefined, 'a kit is no weapon');
});

test('a saved value always wins over a derived one; a row with Properties is never fetched', async () => {
  const rows = [{ id: 'x', name: 'Spear', weaponGroup: 'Spear', weaponProperties: 'Versatile', equippedSlot: 'mainHand' }];
  assert.equal(rowsMissingWeaponProps(rows).length, 0);
  assert.equal(withDerivedWeaponProps(rows, { x: { weaponProperties: 'Reach' } })[0].weaponProperties, 'Versatile');
});

test('the drawer switch: the card that belongs to a row (its name or its enchantment), and its words', () => {
  const switches = retypeSwitches([
    { id: 'seat-item-0-lightning-weapon-1-power', retype: { item: 'Lightning Weapon +1', to: ['lightning'], on: false } },
    { id: 'seat-item-1-blazing-arc-ki-focus-1-power', retype: { item: 'Blazing Arc Ki Focus +1', to: ['fire'], on: true } },
    { id: 'other' },
  ]);
  assert.equal(switches.length, 2);
  assert.equal(switchForRow({ name: 'Longsword', enchantment: { name: 'Lightning Weapon +1' } }, switches)?.cardId, 'seat-item-0-lightning-weapon-1-power');
  assert.equal(switchForRow({ name: 'Blazing Arc Ki Focus +1' }, switches)?.on, true);
  assert.equal(switchForRow({ name: 'Dagger' }, switches), null);
  assert.equal(switchLabel(switches[1]), 'Fire damage: on');
});

test('Crossbow Savant (prod text): the flags, and the printed range they make', () => {
  const flags = weaponFlagsFromTexts(['You add 5 squares to the normal range of any crossbow you wield and 10 squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow that has the load minor property as having the load free property instead.']);
  assert.deepEqual(flags, ['weaponRange:crossbow:5:10', 'offHandWeapon:hand crossbow', 'weaponLoad:crossbow:free']);
  assert.equal(rangeWithWeaponFlags('15/30', ['Crossbow'], flags), '20/40');
  assert.equal(rangeWithWeaponFlags('10/20', ['Crossbow'], flags), '15/30', 'a hand crossbow too');
  assert.equal(rangeWithWeaponFlags('20/40', ['Bow'], flags), '20/40', 'a bow is not a crossbow');
  assert.equal(rangeWithWeaponFlags(null, ['Crossbow'], flags), null);
});

test("Scrappy's versatile:damage bucket: in the two-hand grip only", () => {
  const sword = (grip: boolean): WeaponContext => ({ name: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8', enhancement: 0, properties: ['versatile'], ...(grip ? { twoHandGrip: true } : {}) });
  const input = (w: WeaponContext): PowerMathInput => ({ level: 1, abilityMods: { str: 4, con: 0, dex: 0, int: 0, wis: 0, cha: 0 }, statBonuses: new Map([['versatile:damage', [{ value: 1, type: 'untyped' as const, source: 'Scrappy', conditional: null }]]]), stats: new Map(), weapon: w, implement: null });
  const mba = { keywords: ['weapon'], attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.', attackType: 'melee' };
  const has = (w: WeaponContext) => computePowerWorkup(input(w), mba).damage!.terms.some(t => t.label === 'Scrappy');
  assert.equal(has(sword(true)), true, 'two hands');
  assert.equal(has(sword(false)), false, 'one hand');
});
