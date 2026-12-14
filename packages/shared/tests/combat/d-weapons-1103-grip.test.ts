/**
 * 0.8.348 — lane D-WEAPONS, item 1 (#general Oct 31: "How do you equip a versatile weapon with two hands in
 * the proving grounds engine?"). The versatile grip is the sheet's 1H/2H choice, stamped on the weapon as
 * `WeaponInfo.grip` (combat/weaponGrip.ts):
 *   - 'two' pays the Versatile +1 (PH p.218) on every weapon damage roll with it, while the other hand is empty;
 *   - 'one' pays nothing;
 *   - no grip at all (a setup recorded before 0.8.348) keeps the old rule, so a recorded run replays as played;
 *   - a Small wielder pays nothing without the Small property (PH p.215);
 *   - filling the other hand drops a 'two' grip (SwapWeapon), and the table's hands view says "both hands".
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-weapons-1103-grip.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter } from '../../src/combat/setup.js';
import { view as viewFor } from '../../src/combat/view.js';
import { gripAfterHands, mainHeldInBothHands, seatGripFor, versatileGripBonus } from '../../src/combat/weaponGrip.js';
import type { CreatureSize, EncounterSetup, MonsterSetup, PcSetup, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, monster, pc, power, runner, type Runner } from './harness.js';

const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], versatile: true, enhancement: 0, reach: 1, ranged: null };
const DAGGER: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], offHand: true, lightThrown: true, enhancement: 0, reach: 1, ranged: { normal: 5, long: 10 } };
const SHIELD: WeaponInfo = { name: 'Light Shield', dieExpr: '', groups: [], properties: [], shield: true };
const GREATSWORD: WeaponInfo = { name: 'Greatsword', dieExpr: '1d10', groups: ['heavy blade'], properties: [], twoHanded: true, enhancement: 0, reach: 1, ranged: null };

/** A plain 1[W] + 3 weapon power, so the weapon die is the only roll. */
const strike = () => power({
  id: 'strike', name: 'Steel Strike', kind: 'attack', action: 'standard', usage: { kind: 'atWill' }, keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 3, type: [] } }],
});

function board(weapon: WeaponInfo | null, offHand: WeaponInfo | null = null, size: CreatureSize = 'medium'): Runner {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, size, weapon, offHand, powers: [strike()] }),
    monster('ogre', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 500 }),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(10, 10), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('hero');
  return r;
}

/** One Steel Strike on the ogre with the weapon die forced to 5: the damage dealt. */
function swing(r: Runner): number {
  r.d20(15);
  r.die(8, 5); r.die(10, 5);
  const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'strike', targetIds: ['ogre'] });
  const hit = evs(ev, 'DamageApplied').find(d => d.targetId === 'ogre');
  assert.ok(hit, `the strike lands: ${ev.map(e => e.body.type).join(', ')}`);
  return hit!.amount;
}

describe('D-WEAPONS 1 — the versatile two-hand grip', () => {
  it("'two' grip, nothing in the other hand: 1d8 (5) + 3 + 1 Versatile = 9, and the log says why", () => {
    const r = board({ ...LONGSWORD, grip: 'two' });
    r.d20(15); r.die(8, 5);
    const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'strike', targetIds: ['ogre'] });
    assert.equal(evs(ev, 'DamageApplied').find(d => d.targetId === 'ogre')?.amount, 9);
    assert.ok(evs(ev, 'Note').some(n => /Longsword in two hands: \+1 damage/.test(n.text)));
  });

  it("'one' grip: no extra damage (8)", () => {
    assert.equal(swing(board({ ...LONGSWORD, grip: 'one' })), 8);
  });

  it('no grip on the weapon (a setup recorded before 0.8.348): the old rule — both hands while nothing else is held', () => {
    assert.equal(swing(board({ ...LONGSWORD })), 9);
    assert.equal(swing(board({ ...LONGSWORD }, DAGGER)), 8, 'a dagger in the off hand: one hand on the sword');
  });

  it('a shield in the other hand pays nothing even with a two grip', () => {
    assert.equal(versatileGripBonus({ offHand: SHIELD }, { ...LONGSWORD, grip: 'two' }), 0);
    assert.equal(versatileGripBonus({ offHand: null, shield: 'light' }, { ...LONGSWORD, grip: 'two' }), 0);
  });

  it("a Small wielder's versatile weapon pays nothing (PH p.215) unless it has the Small property", () => {
    assert.equal(swing(board({ ...LONGSWORD, grip: 'two' }, null, 'small')), 8);
    assert.equal(versatileGripBonus({ size: 'small' }, { ...LONGSWORD, grip: 'two', small: true }), 1);
  });

  it('a two-handed weapon is not versatile: no grip, no +1', () => {
    assert.equal(versatileGripBonus({}, { ...GREATSWORD, grip: 'two' }), 0);
    assert.equal(seatGripFor(GREATSWORD, { versatileMode: '2h' }, false), null);
  });
});

describe('D-WEAPONS 1 — the grip on the table: seat stamp, SwapWeapon, hands view', () => {
  it('the seat stamps the sheet row: 2h with the off hand empty is two; anything else is one', () => {
    assert.equal(seatGripFor(LONGSWORD, { versatileMode: '2h' }, false), 'two');
    assert.equal(seatGripFor(LONGSWORD, { versatileMode: '2h' }, true), 'one', 'an off-hand row drops the grip');
    assert.equal(seatGripFor(LONGSWORD, { versatileMode: '1h' }, false), 'one');
    assert.equal(seatGripFor(LONGSWORD, {}, false), 'one', 'never chosen = one hand, as the sheet shows it');
    assert.equal(seatGripFor({ ...DAGGER }, { versatileMode: '2h' }, false), null, 'not versatile: no grip');
  });

  it('SwapWeapon to the two-hand grip is free (nothing drawn or stowed) and the note says both hands', () => {
    const r = board({ ...LONGSWORD, grip: 'one' });
    const minorBefore = r.at('hero').actions.minor;
    const ev = r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: { ...LONGSWORD, grip: 'two' }, offHand: null });
    assert.equal(r.at('hero').actions.minor, minorBefore, 'a change of grip draws nothing');
    assert.equal(r.at('hero').weapon?.grip, 'two');
    assert.ok(evs(ev, 'Note').some(n => /now wields Longsword in both hands/.test(n.text)), JSON.stringify(evs(ev, 'Note')));
    const hands = viewFor(r.state, 'hero').combatants.find(c => c.id === 'hero')?.hands;
    assert.deepEqual(hands, { main: 'Longsword', off: null, twoHandGrip: true });
    assert.equal(swing(r), 9);
  });

  it('drawing a dagger into the off hand drops the two grip in the same event, and the +1 with it', () => {
    const r = board({ ...LONGSWORD, grip: 'two' });
    r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: { ...LONGSWORD, grip: 'two' }, offHand: DAGGER });
    assert.equal(r.at('hero').weapon?.grip, 'one');
    assert.equal(r.at('hero').offHand?.name, 'Dagger');
    const hands = viewFor(r.state, 'hero').combatants.find(c => c.id === 'hero')?.hands;
    assert.equal(hands?.twoHandGrip, undefined);
    assert.equal(swing(r), 8);
  });

  it('gripAfterHands leaves a weapon without a grip untouched (a replayed swap is byte-identical)', () => {
    const w = { ...LONGSWORD };
    assert.equal(gripAfterHands(w, DAGGER), w);
    assert.equal(mainHeldInBothHands({ weapon: w, offHand: null }), false, 'legacy: the view does not claim a grip nobody chose');
    assert.equal(mainHeldInBothHands({ weapon: GREATSWORD, offHand: null }), true);
  });
});
