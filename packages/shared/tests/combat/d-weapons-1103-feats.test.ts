/**
 * 0.8.348 — lane D-WEAPONS, items 4 and 5, compiled from the prod text (description field):
 *   Crossbow Savant (ID_FMP_CLASS_FEATURE_947, Cloaked Sniper 11): "You add 5 squares to the normal range of any crossbow
 *     you wield and 10 squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow
 *     that has the load minor property as having the load free property instead." — all three clauses were noted.
 *   Whirling Slayer (ID_FMP_CLASS_FEATURE_1956, barbarian): "You gain the whirling lunge power, and you can wield a
 *     one-handed weapon in your off hand and treat it as an off-hand weapon. In addition, once per round when your attack
 *     bloodies an enemy, you can shift 2 squares as a free action, and each enemy adjacent to you at the end of the shift
 *     grants combat advantage to you until the end of your next turn." — both sentences were noted, and "when your
 *     attack bloodies an enemy" alone compiled to an enemy's ATTACK on the owner.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-weapons-1103-feats.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { applyWeaponFeatureFlags, budgetHeadComma, weaponFeatureFlags } from '../../src/combat/weaponFeatureRules.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { offHandAttackRefusal } from '../../src/combat/setup.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, mba, monster, pc, rba, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 18, con: 14, dex: 16, int: 10, wis: 12, cha: 10 };
const SAVANT = 'You add 5 squares to the normal range of any crossbow you wield and 10 squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow that has the load minor property as having the load free property instead.';
const SLAYER = 'You gain the whirling lunge power, and you can wield a one-handed weapon in your off hand and treat it as an off-hand weapon. In addition, once per round when your attack bloodies an enemy, you can shift 2 squares as a free action, and each enemy adjacent to you at the end of the shift grants combat advantage to you until the end of your next turn.';

const CROSSBOW: WeaponInfo = { name: 'Crossbow', dieExpr: '1d8', groups: ['crossbow'], properties: ['load minor'], load: 'minor', enhancement: 0, reach: 1, ranged: { normal: 15, long: 30 }, twoHanded: true };
const HAND_XBOW: WeaponInfo = { name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], properties: ['load free'], load: 'free', enhancement: 0, reach: 1, ranged: { normal: 10, long: 20 } };
const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], versatile: true, enhancement: 0, reach: 1, ranged: null };
const SHORTBOW: WeaponInfo = { name: 'Shortbow', dieExpr: '1d8', groups: ['bow'], properties: ['load free'], load: 'free', enhancement: 0, reach: 1, ranged: { normal: 15, long: 30 }, twoHanded: true };

const savant = () => compileFeature({ id: 'ID_FMP_CLASS_FEATURE_947', name: 'Crossbow Savant', kind: 'classFeature', text: SAVANT } as never, { level: 11, abilities: AB, className: 'rogue' } as never);
const slayer = () => compileFeature({ id: 'ID_FMP_CLASS_FEATURE_1956', name: 'Whirling Slayer', kind: 'classFeature', text: SLAYER } as never, { level: 1, abilities: AB, className: 'barbarian' } as never);

describe('D-WEAPONS 4 — Crossbow Savant', () => {
  it('compiles whole: three flags, nothing noted', () => {
    const c = savant();
    assert.equal(c.verdict, 'automated', JSON.stringify(c.notAutomated));
    assert.deepEqual(c.features, ['weaponRange:crossbow:5:10', 'offHandWeapon:hand crossbow', 'weaponLoad:crossbow:free']);
  });

  it('the seat applies them to a crossbow: 20/40, load free; a bow and a sword are untouched', () => {
    const flags = savant().features;
    const x = applyWeaponFeatureFlags(CROSSBOW, flags);
    assert.deepEqual(x.ranged, { normal: 20, long: 40 });
    assert.equal(x.load, 'free');
    assert.deepEqual(CROSSBOW.ranged, { normal: 15, long: 30 }, 'the input is not mutated');
    assert.equal(applyWeaponFeatureFlags(SHORTBOW, flags), SHORTBOW);
    assert.equal(applyWeaponFeatureFlags(LONGSWORD, flags), LONGSWORD);
    assert.equal(applyWeaponFeatureFlags(null, flags), null);
    assert.deepEqual(applyWeaponFeatureFlags(HAND_XBOW, flags).ranged, { normal: 15, long: 30 }, 'a hand crossbow is a crossbow');
  });

  it('the hand crossbow is an off-hand weapon under the flag (the Off-Hand property rule)', () => {
    assert.notEqual(offHandAttackRefusal(LONGSWORD, HAND_XBOW, []), null);
    assert.equal(offHandAttackRefusal(LONGSWORD, HAND_XBOW, savant().features), null);
  });

  it('at the table: with no minor or move action left, a load-minor crossbow cannot shoot; under Savant it can', () => {
    const shoot = (weapon: WeaponInfo): boolean => {
      const r = board([pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, weapon, powers: [rba(9, '1d8+3', { id: 'rba', weaponBound: true })] })], 8);
      const hero = r.at('hero');
      hero.actions.minor = 0; hero.actions.move = 0;
      const res = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'rba', targetIds: ['ogre'] });
      if (!res.legal) assert.ok(res.reasons.some(x => /reload/.test(x)), res.reasons.join('; '));
      return res.legal;
    };
    assert.equal(shoot(CROSSBOW), false);
    assert.equal(shoot(applyWeaponFeatureFlags(CROSSBOW, savant().features)), true);
  });

  it('a clause the reader does not know leaves the whole sentence to the grammar', () => {
    assert.equal(weaponFeatureFlags('You add 5 squares to the normal range of any crossbow you wield and 10 squares to the long range, and you gain a +1 bonus to attack rolls.'), null);
  });
});

function board(heroes: PcSetup[], ogreAt: number, ogreHp = 200, auto = true): Runner {
  const combatants: Array<PcSetup | MonsterSetup> = [
    ...heroes,
    monster('ogre', { pos: { x: ogreAt, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: ogreHp }),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(30, 10), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('hero');
  return r;
}

describe('D-WEAPONS 5 — Whirling Slayer', () => {
  it('compiles whole: the one-handed off-hand flag and a once-per-round bloodies trigger (shift 2, adjacent enemies grant CA)', () => {
    const c = slayer();
    assert.equal(c.verdict, 'automated', JSON.stringify(c.notAutomated));
    assert.deepEqual(c.features, ['offHandWeapon:one-handed']);
    const t = c.triggers[0];
    assert.equal(t.when, 'bloodiesEnemy');
    assert.equal(t.who, 'self');
    assert.equal(t.filter?.oncePerRound, true);
    assert.equal(t.actionCost, 'free');
    assert.deepEqual(t.then.effects.map(e => e.kind), ['shift', 'grantCA']);
  });

  it('"when your attack bloodies an enemy" is the owner bloodying, never an attack on the owner', () => {
    assert.equal(parseTriggerText('When your attack bloodies an enemy')?.when, 'bloodiesEnemy');
    assert.equal(budgetHeadComma('In addition, once per round when your attack bloodies an enemy, you can shift'), 'once per round, when your attack bloodies an enemy, you can shift');
  });

  it('a longsword in the off hand can attack under the flag (it has no Off-Hand property)', () => {
    assert.notEqual(offHandAttackRefusal(LONGSWORD, LONGSWORD, []), null);
    assert.equal(offHandAttackRefusal(LONGSWORD, LONGSWORD, slayer().features), null);
  });

  it('at the table: the hit that bloodies the ogre offers the free shift; the ogre still adjacent after it grants combat advantage', () => {
    const c = slayer();
    const hero = pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, weapon: LONGSWORD, powers: [mba(30, '1d8+30', { id: 'mba' })], triggers: c.triggers, features: c.features });
    const r = board([hero], 3, 60, false);
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'mba', targetIds: ['ogre'] });
    assert.ok(r.at('ogre').hp <= r.at('ogre').bloodiedValue, 'the ogre is bloodied');
    const offer = r.state.pendingDecisions.find(d => d.forId === 'hero' && d.kind === 'reaction') as unknown as { id: string; trigger: string; options: Array<{ powerId: string }> };
    assert.equal(offer?.trigger, 'bloodiesEnemy');
    r.do({ type: 'React', actorId: 'hero', decisionId: offer.id, powerId: offer.options[0].powerId } as never);
    const where = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as unknown as { id: string; squares: number; mode: string };
    assert.equal(where.squares, 2);
    assert.equal(where.mode, 'shift');
    const ev = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: where.id, cell: { x: 4, y: 2 } });
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [4, 2]);
    assert.ok(evs(ev, 'Shifted').length === 1);
    assert.ok(r.at('ogre').conditions.length > 0, `the adjacent ogre grants combat advantage: ${JSON.stringify(r.at('ogre').conditions)}`);
  });
});
