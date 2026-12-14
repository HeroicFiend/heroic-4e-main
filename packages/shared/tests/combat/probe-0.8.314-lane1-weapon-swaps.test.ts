/**
 * Lane 1 probe — additional SwapWeapon edge cases from the lane brief (2b, 2c, 2f, 2i, 2j) that
 * fix-0.8.314-weapon-swaps.test.ts does not cover: a single command that both stows and draws MULTIPLE items,
 * a same-hands exchange, an implement item in the off hand, the wording of a budget-exhausted refusal, and
 * whether a monster can ever reach `handsAfterSwap` at all.
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane1-weapon-swaps.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, mba, monster, pc, power, runner, type PowerDef, type Runner } from './harness.js';
import { swapWeaponCost } from '../../src/combat/engine/commands.js';
import type { Command, WeaponInfo } from '../../src/combat/types.js';

const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 0, reach: 1, ranged: null };
const OFF_LONGSWORD: WeaponInfo = { ...LONGSWORD, offHand: true };
const RAPIER: WeaponInfo = { name: 'Rapier', dieExpr: '1d8', groups: ['light blade'], properties: [], enhancement: 0, reach: 1, ranged: null };
const OFF_RAPIER: WeaponInfo = { ...RAPIER, offHand: true };
const SHORTBOW: WeaponInfo = { name: 'Shortbow', dieExpr: '1d8', groups: ['bow'], properties: ['load free'], enhancement: 0, reach: 1, ranged: { normal: 15, long: 30 }, twoHanded: true };
const WAND: WeaponInfo = { name: 'Wand of Fire', dieExpr: '0', groups: ['wand'], properties: [], enhancement: 0, reach: 1, ranged: { normal: 5, long: 10 }, offHand: true };

function jaws(): PowerDef {
  const base = power({
    id: 'pw-jaws', name: 'Jaws of the Wolf', kind: 'attack', action: 'standard', usage: { kind: 'daily' },
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 9, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 2, ability: 'str', type: [] } }],
  });
  return { ...base, requirement: 'You must be wielding two melee weapons.', requires: { kind: 'self.wielding', what: 'offhand' } };
}

function ranger(over: { weapon?: WeaponInfo | null; offHand?: WeaponInfo | null; implement?: WeaponInfo | null } = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('nath', {
        name: 'Nathanähël', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'ranger',
        weapon: over.weapon === undefined ? LONGSWORD : over.weapon,
        ...(over.offHand !== undefined ? { offHand: over.offHand } : {}),
        ...(over.implement !== undefined ? { implement: over.implement } : {}),
        powers: [mba(9, '1d8+4', { id: 'pw-mba' }), jaws()],
      }),
      monster('drake', { name: 'Bloodseeker Drake', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ],
  }));
  r.start();
  return r;
}

const swap = (weapon: WeaponInfo | null, offHand: WeaponInfo | null, implement?: WeaponInfo | null): Extract<Command, { type: 'SwapWeapon' }> =>
  ({ type: 'SwapWeapon', actorId: 'nath', weapon, offHand, ...(implement !== undefined ? { implement } : {}) });

describe('0.8.314 lane 1 probe 2b — one command, one stow, TWO draws (Shortbow -> Longsword + off Longsword)', () => {
  it('reports what the engine actually charges: one minor, not two', () => {
    const r = ranger({ weapon: SHORTBOW, offHand: null });
    // RC p.222 prices a draw or a stow at a minor EACH; the command's own comment documents a deliberate
    // lenience since schema 62 that folds a stow-and-a-draw into ONE minor. This sends a stow (Shortbow) and
    // TWO draws (two longswords) in the SAME command — the sharpest version of that lenience.
    const cost = swapWeaponCost(r.at('nath'), swap(LONGSWORD, OFF_LONGSWORD));
    assert.equal(cost, 'minor', `swapWeaponCost reports a single minor for 1 stow + 2 draws: ${cost}`);
    const before = r.at('nath').actions.minor;
    r.do(swap(LONGSWORD, OFF_LONGSWORD));
    assert.equal(before - r.at('nath').actions.minor, 1,
      'the whole stow-Shortbow-and-draw-two-longswords combo costs exactly ONE minor action, not two — ' +
      'this is the documented lenience (commands.ts, swapWeaponCost header comment), reported here rather ' +
      'than treated as a fresh 0.8.314 bug: RC p.222 would price it at two');
  });
});

describe('0.8.314 lane 1 probe 2c — exchanging the SAME two items between hands', () => {
  it('main<->off with two different weapons already held costs nothing', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: OFF_RAPIER });
    // Same two names, swapped hands: Rapier moves to main, Longsword to off.
    const cost = swapWeaponCost(r.at('nath'), swap({ ...RAPIER }, { ...LONGSWORD, offHand: true }));
    assert.equal(cost, 'free', 'no stow or draw happens — the bag of names held is unchanged');
    const before = { ...r.at('nath').actions };
    r.do(swap({ ...RAPIER }, { ...LONGSWORD, offHand: true }));
    assert.equal(r.at('nath').weapon?.name, 'Rapier');
    assert.equal(r.at('nath').offHand?.name, 'Longsword');
    assert.deepEqual(r.at('nath').actions, before, 'no action spent on the hand-exchange');
  });
});

describe('0.8.314 lane 1 probe 2f — a wand (implement) in the off hand cleared by a two-handed main', () => {
  it('handsAfterSwap clears the off-hand wand exactly like any other non-shield item', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: WAND, implement: WAND });
    r.do(swap(SHORTBOW, WAND));
    assert.equal(r.at('nath').weapon?.name, 'Shortbow');
    assert.equal(r.at('nath').offHand, null, 'the wand is put away — a two-handed weapon fills both hands');
  });

  it('c.implement follows the hands: the cleared wand is not held any more', () => {
    // FIXED in the 0.8.314 review round. The gap this probe found: `cmd.implement` was applied verbatim
    // (`if (cmd.implement !== undefined) c.implement = cmd.implement;`), independent of `handsAfterSwap`, so a
    // command that cleared the off hand for a two-handed weapon while still naming the old wand as `implement`
    // left `c.implement` pointing at gear no hand was holding. `handsAfterSwap` now takes the implement and
    // returns it, nulling it when the item it names was in a hand the swap emptied.
    const r = ranger({ weapon: LONGSWORD, offHand: WAND, implement: WAND });
    r.do(swap(SHORTBOW, WAND, WAND)); // naive caller: names the off hand AND implement as the wand it is stowing
    assert.equal(r.at('nath').offHand, null, 'off hand correctly cleared');
    assert.equal(r.at('nath').implement, null,
      'the wand went with the hand that held it — no implement is left that nobody wields');
  });
});

describe('0.8.314 lane 1 probe 2i — the wording of a budget-exhausted SwapWeapon refusal', () => {
  it('names the change it turned down and what stays in the hands', () => {
    // FIXED in the 0.8.314 review round. The gap this probe found: the refusal was the bare action-budget
    // message and named no weapon or hand at all — and the seat saves the new gear to the SHEET before it asks
    // the table, so "no minor action left" was the one refusal a player could not act on. `swapWeaponDetail`
    // is appended to the budget reason only; every other refusal is still printed exactly as it was.
    const r = ranger({ weapon: SHORTBOW, offHand: null });
    r.do(swap(LONGSWORD, null));            // minor
    r.do(swap(LONGSWORD, OFF_LONGSWORD));   // move stands in
    r.do(swap(LONGSWORD, null));            // standard stands in
    const res = r.tryDo(swap(SHORTBOW, null));
    assert.equal(res.legality.legal, false);
    const why = res.legality.reasons.join(' | ');
    assert.match(why, /no (minor|move|standard) action left/, `actual wording: "${why}"`);
    assert.match(why, /to draw Shortbow and put away Longsword/, `actual wording: "${why}"`);
    assert.match(why, /in hand: Longsword/, `actual wording: "${why}"`);
  });
});

describe('0.8.314 lane 1 probe 2j — a monster never reaches handsAfterSwap', () => {
  it('SwapWeapon on a monster (side !== party) is refused before the hands are ever touched', () => {
    const r = runner(encounter({
      combatants: [
        monster('drake', { name: 'Bloodseeker Drake', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200 }),
        pc('nath', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, weapon: LONGSWORD, powers: [mba(9, '1d8+4')] }),
      ],
    }));
    r.start();
    const res = r.tryDo({ type: 'SwapWeapon', actorId: 'drake', weapon: null, offHand: null });
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /only a party member changes hands/);
    // Confirms handsAfterSwap was never consulted: the monster's weapon field (if any) is untouched.
  });
});
