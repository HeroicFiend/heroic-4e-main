/**
 * 0.8.353 — lane O-GEAR2: the client halves.
 *   - The ranged weapon card's range line on every sheet view (utils/weaponRangeFlags.ts `rangeLineWithFeatures`, called by
 *     useSheetPowerCards — the one composable behind Classic, Dense, Responsive, the print pages and the stat block).
 *   - The drawer's damage-type switch ends Hellfire Staff / Sun Shield at their printed price (utils/retypeSwitch.ts).
 *   - The seat hands the engine its weapon grants and lays a superior implement's properties as modifiers (heroSetup).
 *
 * Run: node --import tsx --test tests/unit/o-gear2-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { rangeLineWithFeatures } from '../../packages/client/src/utils/weaponRangeFlags.ts';
import { retypeSwitches, switchAction, switchLabel, switchTitle } from '../../packages/client/src/utils/retypeSwitch.ts';

const SAVANT = { name: 'Crossbow Savant', text: 'You add 5 squares to the normal range of any crossbow you wield and 10 squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow that has the load minor property as having the load free property instead.' };
const CROSSBOW = { name: 'Crossbow', range: '15/30', groups: ['Crossbow'] };

describe('O-GEAR2 6 — a ranged weapon card prints the range a feature gives the weapon in hand', () => {
  it('Crossbow Savant: "Ranged weapon" → "Ranged weapon, range 20/40 (Crossbow Savant)"', () => {
    assert.equal(rangeLineWithFeatures('Ranged weapon', CROSSBOW, [SAVANT]), 'Ranged weapon, range 20/40 (Crossbow Savant)');
  });

  it('a feature that names another group, or none at all: the line as printed', () => {
    assert.equal(rangeLineWithFeatures('Ranged weapon', { name: 'Longbow', range: '20/40', groups: ['Bow'] }, [SAVANT]), 'Ranged weapon');
    assert.equal(rangeLineWithFeatures('Ranged weapon', CROSSBOW, []), 'Ranged weapon');
  });

  it('only a "Ranged weapon" line: melee, area and a line that already prints a range are left alone', () => {
    assert.equal(rangeLineWithFeatures('Melee weapon', CROSSBOW, [SAVANT]), 'Melee weapon');
    assert.equal(rangeLineWithFeatures('Area burst 1 within 10', CROSSBOW, [SAVANT]), 'Area burst 1 within 10');
    assert.equal(rangeLineWithFeatures('Ranged weapon, range 20/40 (Crossbow Savant)', CROSSBOW, [SAVANT]), 'Ranged weapon, range 20/40 (Crossbow Savant)');
  });

  it('a property grant with its own range (Halfling Short Bow Hunter: "its range increases to 20/40 squares")', () => {
    const grant = { source: 'Short Bow Hunter', weapons: ['short bow'], property: 'brutal', value: 2, range: { normal: 20, long: 40 } };
    assert.equal(rangeLineWithFeatures('Ranged weapon', { name: 'Shortbow', range: '15/30', groups: ['Bow'] }, [], [grant]), 'Ranged weapon, range 20/40 (Short Bow Hunter)');
  });

  it('useSheetPowerCards calls it beside the reach (every sheet view shares the card)', () => {
    const src = readFileSync('packages/client/src/composables/useSheetPowerCards.ts', 'utf8');
    assert.match(src, /rangeLine = rangeLineWithFeatures\(rangeLine, heldRangedWeapon\(\), usageFeatures\(\), weaponGrants\(\)\)/);
  });
});

describe('O-GEAR2 4 — the drawer switch of Hellfire Staff / Sun Shield ends at its printed price', () => {
  const powers = [
    { id: 'hf', retype: { item: 'Hellfire Staff +1', to: ['fire'], on: true, endAs: 'free' as const, effectId: 'fx-9' } },
    { id: 'lw', retype: { item: 'Lightning Weapon +1', to: ['lightning'], on: true } },
    { id: 'off', retype: { item: 'Sun Shield', to: ['radiant'], on: false, endAs: 'minor' as const, effectId: 'stale' } },
  ];
  it('on, with its own end: the End (EndEffect on the effect), titled with its price', () => {
    const [hf, lw, off] = retypeSwitches(powers);
    assert.deepEqual(switchAction(hf), { kind: 'end', effectId: 'fx-9', cost: 'free' });
    assert.equal(switchTitle(hf), "End Hellfire Staff +1's fire damage (a free action)");
    assert.equal(switchLabel(hf), 'Fire damage: on');
    assert.deepEqual(switchAction(lw), { kind: 'card', cardId: 'lw' }, 'Lightning Weapon: its card is its own off switch');
    assert.deepEqual(switchAction(off), { kind: 'card', cardId: 'off' }, 'off: the card switches it on');
    assert.equal(off.effectId, undefined, 'an end is never carried while the switch is off');
  });

  it('VttPage presses the End through provingEndEffect (outside the feed case arms)', () => {
    const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
    const fn = src.slice(src.indexOf('function onSwitchDamageType'), src.indexOf('function onToggleItemUse'));
    assert.match(fn, /switchAction\(sw\)/);
    assert.match(fn, /provingEndEffect\(act\.effectId\)/);
  });
});

describe('O-GEAR2 1/5 — the seat hands the engine what follows the hands', () => {
  const src = readFileSync('packages/client/src/proving/heroSetup.ts', 'utf8');
  it('the weapon grants (Bladestorm) and the empty hand\'s brutal / reach ride the setup', () => {
    assert.match(src, /weaponGrants: weaponPropertyGrants\.map\(g => \(\{ \.\.\.g \}\)\)/);
    assert.match(src, /unarmedBrutal: unarmedBrutalN/);
    assert.match(src, /unarmedReach: unarmedReachN/);
  });
  it('a superior implement\'s properties are modifiers through the item, behind its training gate', () => {
    assert.match(src, /if \(gateOpen\) modifiers\.push\(\.\.\.superiorImplementModifiers\(implementItem\.name, props\.properties, level\)\)/);
    assert.doesNotMatch(src, /applies: 'attack', type: 'item', value: 1, predicate: \{ kind: 'implement' \} \}\)/, 'the old any-implement Accurate is gone');
  });
});
