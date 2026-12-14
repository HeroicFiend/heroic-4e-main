/**
 * 0.8.314 — a user's ranger Nathanähël, two tickets (ElK9g447jmD7iOh3wRTp, ugzhPd2EA9UordDzSrB6), one run.
 *
 *  A. The log carried a grip that cannot exist: "Nathanähël now wields Shortbow and Longsword" and, one event
 *     later, "Nathanähël now wields Shortbow". The seat's gear drawer moves ONE hand at a time and sends a
 *     SwapWeapon after each move, and the engine took the two-handed bow WITH an off-hand sword at its word
 *     for an event. A two-handed weapon fills both hands (RC p.270): the off hand empties in the same event.
 *
 *  B. "changed multiple times during the same turn between my longswords and my shortbow" with no action
 *     spent. `swapWeaponCost` compared the two hands as a SET of names, so a ranger already holding one
 *     longsword who drew a SECOND paid nothing — "Longsword" was in the list. Counted now, so each draw or
 *     stow is a minor unless Quick Draw / a free sheathe pays for it.
 *
 *  C. Jaws of the Wolf ("Requirement: You must be wielding two melee weapons") refused with "(not wielding
 *     offhand)" while the drawer showed two longswords. The requirement reads the ENGINE's hands; the drawer
 *     shows the SHEET's, and a swap the engine refuses (no action left, not your turn) leaves the two
 *     disagreeing. The refusal now names what the engine holds, and `PlayerView.hands` publishes it so the
 *     seat can show the table's grip beside the sheet's.
 *
 * NOT broken by any of it: a Two-Blade ranger wielding a one-handed weapon in the off hand.
 *
 * Contract: ENGINE-SEMANTICS.md (Equipment / SwapWeapon) — a two-handed main hand empties the off hand in the
 * swap itself; the swap's cost counts the hands instead of naming them; `ViewCombatant.hands` is new.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.314-weapon-swaps.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, power, runner, type PowerDef, type Runner } from './harness.js';
import { swapWeaponCost, handsAfterSwap } from '../../src/combat/engine/commands.js';
import { view as viewFor } from '../../src/combat/view.js';
import type { Command, WeaponInfo } from '../../src/combat/types.js';

const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 0, reach: 1, ranged: null };
const OFF_LONGSWORD: WeaponInfo = { ...LONGSWORD, offHand: true };
const SHORTBOW: WeaponInfo = { name: 'Shortbow', dieExpr: '1d8', groups: ['bow'], properties: ['load free'], enhancement: 0, reach: 1, ranged: { normal: 15, long: 30 }, twoHanded: true };
const SHIELD: WeaponInfo = { name: 'Light Shield', dieExpr: '1d4', groups: [], properties: [], enhancement: 0, reach: 1, ranged: null, shield: true };

/** Jaws of the Wolf as the compiler makes it — the requirement is the off-hand predicate. */
function jaws(): PowerDef {
  const base = power({
    id: 'pw-jaws', name: 'Jaws of the Wolf', kind: 'attack', action: 'standard', usage: { kind: 'daily' },
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 9, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 2, ability: 'str', type: [] } }],
  });
  return { ...base, requirement: 'You must be wielding two melee weapons.', requires: { kind: 'self.wielding', what: 'offhand' } };
}

function ranger(over: { weapon?: WeaponInfo | null; offHand?: WeaponInfo | null } = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('nath', {
        name: 'Nathanähël', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'ranger',
        weapon: over.weapon === undefined ? LONGSWORD : over.weapon,
        ...(over.offHand !== undefined ? { offHand: over.offHand } : {}),
        powers: [mba(9, '1d8+4', { id: 'pw-mba' }), jaws()],
      }),
      monster('drake', { name: 'Bloodseeker Drake', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ],
  }));
  r.start();
  return r;
}

const swap = (weapon: WeaponInfo | null, offHand: WeaponInfo | null): Extract<Command, { type: 'SwapWeapon' }> =>
  ({ type: 'SwapWeapon', actorId: 'nath', weapon, offHand });

describe('0.8.314 A — a two-handed main hand empties the off hand in the same event', () => {
  it('the bow and the sword never coexist, and the one note says why', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: OFF_LONGSWORD });
    // The drawer moved the bow into the main hand and has not touched the off hand yet.
    const events = r.do(swap(SHORTBOW, OFF_LONGSWORD));
    assert.equal(r.at('nath').weapon?.name, 'Shortbow');
    assert.equal(r.at('nath').offHand, null, 'the off hand is empty the moment the bow is held');
    const notes = evs(events, 'Note').map(e => e.text);
    assert.equal(notes.filter(t => /now wields/.test(t)).length, 1, JSON.stringify(notes));
    assert.match(notes.find(t => /now wields/.test(t))!, /now wields Shortbow \(Shortbow takes both hands; Longsword is put away\)/);
  });

  it('a shield strapped to the arm is left alone — it is not held in a hand', () => {
    const hands = handsAfterSwap(SHORTBOW, SHIELD);
    assert.equal(hands.offHand?.name, 'Light Shield');
  });

  it('a one-handed main hand keeps its off-hand weapon: the Two-Blade ranger is untouched', () => {
    const r = ranger({ weapon: SHORTBOW, offHand: null });
    r.do(swap(LONGSWORD, OFF_LONGSWORD));
    assert.equal(r.at('nath').weapon?.name, 'Longsword');
    assert.equal(r.at('nath').offHand?.name, 'Longsword');
  });

  it('a DOUBLE weapon still carries its second end (it is not two-handed for this purpose)', () => {
    const staff: WeaponInfo = { name: 'Quarterstaff', dieExpr: '1d8', groups: ['staff'], properties: [], enhancement: 0, reach: 1, ranged: null, double: true };
    const hands = handsAfterSwap(staff, { ...staff, offHand: true });
    assert.equal(hands.offHand?.name, 'Quarterstaff');
  });
});

describe('0.8.314 B — the swap costs a minor per draw or stow, counted', () => {
  it('drawing a SECOND longsword while holding one is a draw, not a free re-grip', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: null });
    assert.equal(swapWeaponCost(r.at('nath'), swap(LONGSWORD, OFF_LONGSWORD)), 'minor',
      'the second sword has to come out of its scabbard');
    const before = r.at('nath').actions.minor;
    r.do(swap(LONGSWORD, OFF_LONGSWORD));
    assert.equal(r.at('nath').actions.minor, before - 1);
  });

  it('putting one of two identical swords away is a stow', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: OFF_LONGSWORD });
    assert.equal(swapWeaponCost(r.at('nath'), swap(LONGSWORD, null)), 'minor');
  });

  it('re-sending the hands already held is still free', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: OFF_LONGSWORD });
    assert.equal(swapWeaponCost(r.at('nath'), swap(LONGSWORD, OFF_LONGSWORD)), 'free');
    const before = { ...r.at('nath').actions };
    r.do(swap(LONGSWORD, OFF_LONGSWORD));
    assert.deepEqual(r.at('nath').actions.minor, before.minor);
  });

  it('the off hand the swap drops for a two-handed weapon is priced as the stow it is', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: OFF_LONGSWORD });
    assert.equal(swapWeaponCost(r.at('nath'), swap(SHORTBOW, OFF_LONGSWORD)), 'minor');
  });

  it('a whole turn of swapping runs out of budget, and the refusal says so', () => {
    const r = ranger({ weapon: SHORTBOW, offHand: null });
    r.do(swap(LONGSWORD, null));            // minor
    r.do(swap(LONGSWORD, OFF_LONGSWORD));   // the move action stands in for a second minor (RC p.267)
    r.do(swap(LONGSWORD, null));            // the standard stands in for a third
    const res = r.tryDo(swap(SHORTBOW, null));
    assert.equal(res.legality.legal, false);
    assert.equal(res.legality.reasons.some(x => /action/i.test(x)), true, res.legality.reasons.join('; '));
    assert.equal(r.at('nath').weapon?.name, 'Longsword', 'the table keeps the hands it had');
  });

  it('Quick Draw and a free sheathe still make their half free', () => {
    const quick = runner(encounter({ combatants: [
      pc('nath', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: LONGSWORD, features: ['quickDraw', 'freeSheathe'], powers: [mba(9, '1d8+4', { id: 'pw-mba' })] }),
      monster('drake', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    quick.start();
    assert.equal(swapWeaponCost(quick.at('nath'), { type: 'SwapWeapon', actorId: 'nath', weapon: LONGSWORD, offHand: OFF_LONGSWORD }), 'free');
  });
});

describe('0.8.314 B2 — review round: the budget refusal and the implement follow the hands', () => {
  it('a refused swap names the change it turned down and what stays in the hands', () => {
    // The seat saves the new gear to the SHEET before it asks the table, so a bare "no minor action left" is
    // the one refusal a player cannot act on: the drawer and the table are holding different things and
    // nothing says which is which.
    const r = ranger({ weapon: SHORTBOW, offHand: null });
    r.do(swap(LONGSWORD, null));            // minor
    r.do(swap(LONGSWORD, OFF_LONGSWORD));   // the move action stands in
    r.do(swap(LONGSWORD, null));            // the standard stands in
    const res = r.tryDo(swap(SHORTBOW, null));
    assert.equal(res.legality.legal, false);
    const why = res.legality.reasons.join(' | ');
    assert.match(why, /no (minor|move|standard) action left/, why);
    assert.match(why, /to draw Shortbow and put away Longsword/, why);
    assert.match(why, /in hand: Longsword/, why);
  });

  it('a refusal that is not about the budget is left exactly as it was', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: null });
    const res = r.tryDo({ type: 'SwapWeapon', actorId: 'drake', weapon: LONGSWORD, offHand: null });
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /only a party member changes hands/);
    assert.equal(/in hand:/.test(res.legality.reasons.join(' | ')), false);
  });

  it('an implement the swap takes out of a hand is not held any more', () => {
    // The seat echoes the sheet's implement back with every swap, so a wand cleared out of the off hand by a
    // two-handed main weapon used to stay on the combatant and keep paying for implement powers.
    const wand: WeaponInfo = { name: 'Wand of Fire', dieExpr: '1d4', groups: [], properties: [], enhancement: 1, reach: 1, ranged: null, offHand: true };
    const r = ranger({ weapon: LONGSWORD, offHand: wand });
    r.at('nath').implement = wand;
    r.do({ type: 'SwapWeapon', actorId: 'nath', weapon: SHORTBOW, offHand: wand, implement: wand });
    assert.equal(r.at('nath').offHand, null, 'the bow took both hands');
    assert.equal(r.at('nath').implement, null, 'and the wand went with it');
    // An implement that was never in a hand (a worn holy symbol) is left where the command put it.
    const symbol: WeaponInfo = { name: 'Holy Symbol', dieExpr: '1d4', groups: [], properties: [], enhancement: 1, reach: 1, ranged: null };
    const r2 = ranger({ weapon: LONGSWORD, offHand: OFF_LONGSWORD });
    r2.do({ type: 'SwapWeapon', actorId: 'nath', weapon: SHORTBOW, offHand: OFF_LONGSWORD, implement: symbol });
    assert.equal(r2.at('nath').implement?.name, 'Holy Symbol');
    // And a hand that survives keeps its implement.
    const r3 = ranger({ weapon: LONGSWORD, offHand: wand });
    r3.at('nath').implement = wand;
    r3.do({ type: 'SwapWeapon', actorId: 'nath', weapon: LONGSWORD, offHand: wand, implement: wand });
    assert.equal(r3.at('nath').implement?.name, 'Wand of Fire');
  });
});

describe('0.8.314 C — the refusal names the hands the engine is judging', () => {
  it("Jaws of the Wolf says what is in hand when the off hand is empty", () => {
    const r = ranger({ weapon: LONGSWORD, offHand: null });
    const leg = r.check({ type: 'Attack', actorId: 'nath', powerId: 'pw-jaws', targetIds: ['drake'] });
    assert.equal(leg.legal, false);
    const why = leg.reasons.join(' | ');
    assert.equal(/not wielding offhand/.test(why), false, `the predicate's own token is not a sentence: ${why}`);
    assert.match(why, /not wielding a weapon in each hand/);
    assert.match(why, /in hand: Longsword/);
    assert.match(why, /the off hand is empty/);
  });

  it('with the second sword actually in the engine\'s hand it goes through', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: OFF_LONGSWORD });
    const leg = r.check({ type: 'Attack', actorId: 'nath', powerId: 'pw-jaws', targetIds: ['drake'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('the seat can read the table\'s grip: PlayerView publishes the hands', () => {
    const r = ranger({ weapon: LONGSWORD, offHand: OFF_LONGSWORD });
    const me = viewFor(r.state, 'party').combatants.find(c => c.id === 'nath')!;
    assert.deepEqual(me.hands, { main: 'Longsword', off: 'Longsword' });
    r.do(swap(SHORTBOW, OFF_LONGSWORD));
    const after = viewFor(r.state, 'party').combatants.find(c => c.id === 'nath')!;
    assert.deepEqual(after.hands, { main: 'Shortbow', off: null, mainTwoHanded: true });
    // The other side is told nothing about anyone's hands.
    assert.equal(viewFor(r.state, 'enemy').combatants.find(c => c.id === 'nath')?.hands, undefined);
  });
});
