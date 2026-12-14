/**
 * 0.8.342 round 2 — the seat names the half of a "Melee or Ranged weapon" card (lane attack-flow-1016:
 * "let me designate the square i move to with the special rule, then determine LoS to enemy from
 * there").
 *
 * PRINTED TEXT
 *   Deft Strike (Rogue Attack 1, At-Will, Melee or Ranged weapon): "Requirement: You must be wielding a crossbow, a light
 *     blade, or a sling. Target: One creature. Special: Before the attack, you can move up to 2 squares."
 *   PHB p.215 / p.218: a "Melee or Ranged weapon" power is a melee attack with a melee weapon or a ranged attack with a
 *     ranged weapon; a heavy or light thrown weapon can make either.
 *
 * Until now the engine chose the half: melee whenever the target was within the card's reach after its own move (here
 * 1 + 2 squares), the throw only beyond that. `AttackOptions.mode` lets the seat name it; saying nothing keeps the
 * engine's choice exactly as before. A named ranged half is planned from the square the card's move lands on — the
 * target must be in range and in sight from THERE (the 0.8.330 re-plan after the move).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.342-attack-mode.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { view as viewFor } from '../../src/combat/view.js';
import type { AbilityKey, Command, Decision, EncounterSetup, PcSetup, MonsterSetup, WeaponInfo } from '../../src/combat/types.js';
import { arena, dagger, evs, mba, monster, pc, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 18, int: 10, wis: 12, cha: 14 };

/** The card as the delve seats it: heroSetup marks a "Melee or Ranged weapon" card `dualWeapon` and binds it to the main hand. */
const deftStrike = () => ({ dualWeapon: true as const, ...compilePcPower({
  id: 'deft-strike', name: 'Deft Strike', usage: 'At-Will', actionType: 'Standard Action', type: 'Attack', level: 1,
  className: 'Rogue', keywords: ['Martial', 'Weapon'], attackType: 'Melee or Ranged weapon', rangeLine: 'Melee or Ranged weapon',
  target: 'One creature', attackLine: 'Dexterity vs. AC', targetDefense: 'AC', computedAttackBonus: 7, computedDamageExpression: null,
  requirementLine: 'You must be wielding a crossbow, a light blade, or a sling.', specialLine: 'Before the attack, you can move up to 2 squares.',
  hitLine: '1[W] + Dexterity modifier damage.\rLevel 21: 2[W] + Dexterity modifier damage.', missLine: null, effectLine: null,
} as unknown as PcPowerInput, { level: 1, abilities: AB, weaponDieExpr: '1d4', className: 'rogue' } as never).def });

const handCrossbow: WeaponInfo = { name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], properties: ['load free'], load: 'free', ranged: { normal: 10, long: 20 } } as WeaponInfo;

function board(over: Partial<PcSetup> = {}): { r: Runner; setup: EncounterSetup } {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('rogue', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'rogue', abilities: AB, weapon: dagger, powers: [deftStrike(), mba(5, '1d4+4', { id: 'r-mba' })], ...over }),
    monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } }),
  ];
  const setup = {
    seed: 3423, battlefield: arena(12, 12), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false },
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}
const deft = (options?: Command extends infer C ? (C extends { type: 'Attack'; options?: infer O } ? O : never) : never): Command =>
  ({ type: 'Attack', actorId: 'rogue', powerId: 'deft-strike', targetIds: ['orc'], ...(options ? { options } : {}) });
/** Answer the card's move window with `cell`, rolling `d20` for the attack that follows. */
function moveTo(r: Runner, cell: { x: number; y: number }, d20 = 15) {
  const w = r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination');
  assert.ok(w, `the seat places the card's move: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
  r.d20(d20);
  return r.do({ type: 'ChooseMoveDestination', actorId: 'rogue', decisionId: w!.id, cell });
}

describe('0.8.342 r2 the seat names the half of Deft Strike', () => {
  it('the card lists both halves for the seat (a thrown dagger in hand): melee, or a throw', () => {
    const b = board();
    const view = viewFor(b.r.state, 'party');
    const card = view.combatants.find(c => c.id === 'rogue')!.powers!.find(p => p.id === 'deft-strike')!;
    assert.deepEqual(card.attackModes, [{ mode: 'melee', label: 'Melee (Dagger)' }, { mode: 'ranged', label: 'Ranged (Dagger, thrown)' }]);
  });

  // 0.8.345 (gevuCris0QYNarfiORF6): this case pinned the LOSS until 0.8.344. A card
  // the engine bound to its melee half on its own guess, whose move then ends out of melee reach, is re-bound to the
  // ranged half when that half reaches from the square the move ended on (runBefore) — the seat that says nothing gets
  // the attack the card allows, not a lost action. A seat that NAMES melee is still held to it (the case after the next).
  it('said nothing, three squares off: a move to a square not beside the orc throws the dagger from there instead of losing the attack (0.8.345)', () => {
    const b = board();
    b.r.do(deft());
    const ev = moveTo(b.r, { x: 2, y: 7 });
    assert.equal(evs(ev, 'AttackLost').length, 0, JSON.stringify(evs(ev, 'AttackLost')));
    const declared = evs(ev, 'AttackDeclared');
    assert.equal(declared.length, 1);
    assert.equal(declared[0].kind, 'ranged', 'the thrown half, re-bound after the move');
    assert.ok(evs(ev, 'Note').some(n => /out of melee reach from where the move ended — made as a ranged attack/i.test(n.text)));
    replayOk(b);
  });

  it('named melee, three squares off: the seat is held to the stab — a move to a square not beside the orc loses the attack', () => {
    const b = board();
    b.r.do(deft({ mode: 'melee' }));
    const ev = moveTo(b.r, { x: 2, y: 7 });
    assert.equal(evs(ev, 'AttackDeclared').length, 0);
    assert.match(evs(ev, 'AttackLost')[0]?.reason ?? '', /still out of reach/);
    replayOk(b);
  });

  it('named ranged: the seat moves where it likes and throws from there — in range and in sight from the square the move ended on', () => {
    const b = board();
    b.r.do(deft({ mode: 'ranged' }));
    const ev = moveTo(b.r, { x: 2, y: 7 });
    const declared = evs(ev, 'AttackDeclared');
    assert.equal(declared.length, 1, JSON.stringify(evs(ev, 'AttackLost')));
    assert.equal(declared[0].kind, 'ranged', 'a thrown attack');
    assert.deepEqual({ x: b.r.at('rogue').pos.x, y: b.r.at('rogue').pos.y }, { x: 2, y: 7 });
    replayOk(b);
  });

  it('named ranged: a target out of sight from the square the move ends on is lost, saying so', () => {
    // Rock at (3..4, 6..8): from (2,7) — the square the move ends on — there is no line to the orc at (5,5).
    const b = (() => {
      const combatants: Array<PcSetup | MonsterSetup> = [
        pc('rogue', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'rogue', abilities: AB, weapon: dagger, powers: [deftStrike()] }),
        monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      ];
      const setup = {
        seed: 3424, battlefield: arena(12, 12, { blocked: ['3,6', '3,7', '4,6', '4,7', '3,8', '4,8'] }), combatants, objects: [],
        options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false },
      } as EncounterSetup;
      const r = runner(createEncounter(structuredClone(setup)));
      r.start();
      return { r, setup };
    })();
    b.r.do(deft({ mode: 'ranged' }));
    const ev = moveTo(b.r, { x: 2, y: 7 });
    const lost = evs(ev, 'AttackLost');
    assert.equal(lost.length, 1, JSON.stringify(evs(ev, 'AttackDeclared')));
    assert.match(lost[0].reason, /no line of sight to orc from where the move ended/);
    replayOk(b);
  });

  it('named melee: the stab, as the engine would have chosen here', () => {
    const b = board();
    b.r.do(deft({ mode: 'melee' }));
    const ev = moveTo(b.r, { x: 4, y: 5 });
    const declared = evs(ev, 'AttackDeclared');
    assert.equal(declared.length, 1);
    assert.equal(declared[0].kind, 'melee');
    replayOk(b);
  });

  it('refused, with the reason: a half the card cannot make, and a mode on a card that is made one way only', () => {
    const b = board({ weapon: { ...dagger, ranged: undefined, lightThrown: false, properties: ['off-hand'] } as WeaponInfo });
    const ranged = b.r.check(deft({ mode: 'ranged' }));
    assert.equal(ranged.legal, false);
    assert.ok(ranged.reasons.some(x => /can't be made as a ranged attack with Dagger in that hand/.test(x)), ranged.reasons.join(' | '));
    const notDual = b.r.check({ type: 'Attack', actorId: 'rogue', powerId: 'r-mba', targetIds: ['orc'], options: { mode: 'ranged' } });
    assert.equal(notDual.legal, false);
    assert.ok(notDual.reasons.some(x => /not a "Melee or Ranged weapon" power/.test(x)), notDual.reasons.join(' | '));
  });

  it('the off hand: a hand crossbow there is offered only when it can be attacked with (Two-Fisted Shooter), and the shot uses it', () => {
    const plain = board({ offHand: handCrossbow });
    const refused = plain.r.check(deft({ mode: 'ranged', weapon: 'offHand' }));
    assert.equal(refused.legal, false, 'a hand crossbow in the off hand without the feat is not attacked with');
    const view = viewFor(plain.r.state, 'party');
    assert.ok(!view.combatants.find(c => c.id === 'rogue')!.powers!.find(p => p.id === 'deft-strike')!.attackModes!.some(m => m.hand === 'offHand'));
    const feat = board({ offHand: handCrossbow, features: ['offHandWeapon:crossbow'] });
    const modes = viewFor(feat.r.state, 'party').combatants.find(c => c.id === 'rogue')!.powers!.find(p => p.id === 'deft-strike')!.attackModes ?? [];
    assert.deepEqual(modes.map(m => m.label), ['Melee (Dagger)', 'Ranged (Dagger, thrown)', 'Ranged (Hand Crossbow)'], 'with the feat the off-hand crossbow is offered');
    {
      feat.r.do(deft({ mode: 'ranged', weapon: 'offHand' }));
      const ev = moveTo(feat.r, { x: 2, y: 7 });
      const declared = evs(ev, 'AttackDeclared');
      assert.equal(declared[0]?.kind, 'ranged');
      const roll = evs(ev, 'RollMade').find(x => x.kind === 'damage');
      assert.ok(roll && /1d6/.test(roll.expr), `the crossbow's die: ${roll?.expr}`);
      replayOk(feat);
    }
  });
});
