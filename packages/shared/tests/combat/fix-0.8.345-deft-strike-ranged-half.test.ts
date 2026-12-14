/**
 * 0.8.345 — Deft Strike's move ends out of melee reach: the ranged half is used, not lost (tracker
 * gevuCris0QYNarfiORF6, room 2: "it didn't let me attack the ashbound juggernaut with deft
 * strike after moving into a square where the juggernaut had cover but i did have line of sight/effect. says it was out
 * of reach, i think it was looking for a melee version because i began the move 'adjacent' to the enemy (albeit on the
 * other side of a wall)").
 *
 * PRINTED TEXT (compendium)
 *   Deft Strike (Rogue Attack 1, At-Will, Melee or Ranged weapon): "Requirement: You must be wielding a crossbow, a light
 *     blade, or a sling. Target: One creature. Special: Before the attack, you can move up to 2 squares. Attack: Dexterity
 *     vs. AC. Hit: 1[W] + Dexterity modifier damage."
 *   PHB p.215/p.218: a "Melee or Ranged weapon" power can be used as either; a light thrown weapon (a dagger) makes a
 *     ranged weapon attack at its printed range (5/10).
 *
 * THE RUN: Bianxy stood at (11,31), the juggernaut three squares off, so the card was bound to its melee half (within
 * reach plus the card's 2-square move — throwingView, 0.8.317). She picked (13,31), the far side, to get a clear line, and
 * the engine judged the melee half from there: "Ashbound Juggernaut is still out of reach (reach 1, distance 3) (from
 * where the move ended)" — attack lost, action spent. The card's own text allows the throw; the half was the engine's
 * guess, made before the seat chose the square. runBefore now tries the ranged half from the square the move ended on
 * before losing the attack.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.345-deft-strike-ranged-half.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, Decision, EncounterSetup, MonsterSetup, PcSetup } from '../../src/combat/types.js';
import { arena, dagger, evs, monster, pc, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 18, int: 10, wis: 12, cha: 14 };

/** The card as the delve seats it: heroSetup marks a "Melee or Ranged weapon" card `dualWeapon` and binds it to the main hand. */
const deftStrike = () => ({ dualWeapon: true as const, ...compilePcPower({
  id: 'deft-strike', name: 'Deft Strike', usage: 'At-Will', actionType: 'Standard Action', type: 'Attack', level: 1,
  className: 'Rogue', keywords: ['Martial', 'Weapon'], attackType: 'Melee or Ranged weapon', rangeLine: 'Melee or Ranged weapon',
  target: 'One creature', attackLine: 'Dexterity vs. AC', targetDefense: 'AC', computedAttackBonus: 7, computedDamageExpression: '1d4+4',
  requirementLine: 'You must be wielding a crossbow, a light blade, or a sling.', specialLine: 'Before the attack, you can move up to 2 squares.',
  hitLine: '1[W] + Dexterity modifier damage.\rLevel 21: 2[W] + Dexterity modifier damage.', missLine: null, effectLine: null,
} as unknown as PcPowerInput, { level: 1, abilities: AB, weaponDieExpr: '1d4', className: 'rogue' } as never).def });

/** An open board: the rogue three squares west of the juggernaut (within reach 1 + the card's 2-square move). */
function setupOf(): EncounterSetup {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('rogue', { pos: { x: 3, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'rogue', abilities: AB, weapon: dagger, powers: [deftStrike()] }),
    monster('juggernaut', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
  ];
  return {
    seed: 3421, battlefield: arena(12, 12), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false },
  } as EncounterSetup;
}

function board(): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf();
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}

const whereTo = (r: Runner) => r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination');

describe('0.8.345 Deft Strike: the move ends out of melee reach — the dagger is thrown instead (gevuCris0QYNarfiORF6)', () => {
  it('bound to the melee half at declaration (target within reach + 2), moved AWAY: the ranged half is used, nothing is lost', () => {
    const b = board();
    assert.equal(b.r.turn(), 'rogue');
    b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'deft-strike', targetIds: ['juggernaut'] });
    const where = whereTo(b.r);
    assert.ok(where, 'the seat picks where the move ends');
    b.r.d20(15);
    // Two squares west: distance 5 from the juggernaut — beyond the dagger's reach, within its thrown range (5/10).
    const moved = b.r.do({ type: 'ChooseMoveDestination', actorId: 'rogue', decisionId: where!.id, cell: { x: 1, y: 5 } });
    assert.deepEqual({ x: b.r.at('rogue').pos.x, y: b.r.at('rogue').pos.y }, { x: 1, y: 5 });
    assert.equal(evs(moved, 'AttackLost').length, 0, JSON.stringify(evs(moved, 'AttackLost')));
    const declared = evs(moved, 'AttackDeclared');
    assert.equal(declared.length, 1);
    assert.deepEqual(declared[0].targetIds, ['juggernaut']);
    assert.equal(declared[0].kind, 'ranged', 'the throw, not the stab');
    const notes = evs(moved, 'Note').map(n => n.text);
    assert.ok(notes.some(t => /out of melee reach from where the move ended — made as a ranged attack with dagger/i.test(t)), notes.join(' | '));
    assert.equal(evs(moved, 'AttackResolved').length, 1, 'the attack is made');
    replayOk(b);
  });

  it('the seat that NAMED the melee half is held to it: moved away, the stab is still lost with the planner\'s reason', () => {
    const b = board();
    b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'deft-strike', targetIds: ['juggernaut'], options: { mode: 'melee' } });
    const where = whereTo(b.r);
    assert.ok(where, 'the seat picks where the move ends');
    const moved = b.r.do({ type: 'ChooseMoveDestination', actorId: 'rogue', decisionId: where!.id, cell: { x: 1, y: 5 } });
    const lost = evs(moved, 'AttackLost');
    assert.equal(lost.length, 1);
    assert.match(lost[0].reason, /still out of reach .*from where the move ended/);
    assert.equal(evs(moved, 'AttackDeclared').length, 0);
    replayOk(b);
  });

  it('moved INTO reach: the stab is made as before (the ranged half is never preferred when the melee half reaches)', () => {
    const b = board();
    b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'deft-strike', targetIds: ['juggernaut'] });
    const where = whereTo(b.r);
    b.r.d20(15);
    const moved = b.r.do({ type: 'ChooseMoveDestination', actorId: 'rogue', decisionId: where!.id, cell: { x: 5, y: 5 } });
    const declared = evs(moved, 'AttackDeclared');
    assert.equal(declared.length, 1);
    assert.equal(declared[0].kind, 'melee');
    assert.equal(evs(moved, 'AttackLost').length, 0);
    replayOk(b);
  });
});
