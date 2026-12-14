/**
 * 0.8.342 — Deft Strike beside a wall (lane attack-flow-1016; room 2: "Captain
 * Andrezhej was able to see me after moving with Deft Strike, causing me to lose cover, however I still didn't have line of
 * sight to him to shoot.").
 *
 * PRINTED TEXT (compendium)
 *   Deft Strike (Rogue Attack 1, At-Will, Melee or Ranged weapon): "Requirement: You must be wielding a crossbow, a light
 *     blade, or a sling. Target: One creature. Special: Before the attack, you can move up to 2 squares. Attack: Dexterity
 *     vs. AC. Hit: 1[W] + Dexterity modifier damage."
 *   RC p.219 (Determining Cover): "Choose a corner of a square you occupy … and trace imaginary lines from that corner to
 *     every corner of any one square the target occupies. If one or two of those lines are blocked by an obstacle or an
 *     enemy, the target has cover. … A line isn't blocked if it runs along the edge of an obstacle's or an enemy's square."
 *   RC (Stealth, Remain Hidden): you stay hidden while you keep cover or concealment from the creature.
 *
 * THE GEOMETRY (the run's room 2, reduced). The captain stood at (31,15) inside the room; a wall ran down the room's west
 * edge — the segments between columns 30 and 31 at rows 13, 14 and 15 — and ended at the grid corner (31,16), where the
 * corridor (column 30) opened into the room through (31,16). The rogue was hidden in the corridor two or three squares
 * north of him ((30,12)/(30,13)), under cover from the wall. Three squares or fewer from her target, her Deft Strike was
 * bound to its MELEE half (a "Melee or Ranged weapon" card held with a thrown dagger stabs when its own move brings the
 * target into reach), and she moved two squares south to (30,15) — or (30,14) — right beside the captain but on the
 * corridor side of that wall.
 *   - The engine's cover rule skipped every pair of neighbouring squares ("nothing stands between them"), so the wall
 *     between (30,15) and (31,15) was never traced: the captain — who can see past the wall's end at (31,16), as she can
 *     see him — had a clear view, and she lost her hiding ("lost cover").
 *   - Her stab was lost to the same wall (a melee attack needs a clear line through the shared edge; the centre line from
 *     (30,15) to (31,15) crosses the wall), and the log said "still out of reach after the move".
 * Sight was symmetric all along (each sees the other around the wall's end). The asymmetry was the cover shortcut. Now a
 * wall on the boundary two neighbouring squares share is traced: from (31,16), the captain's best corner, the line to the
 * corner (31,15) runs along the wall — blocked — so she has cover from him (one line of four) and stays hidden; the lost
 * stab names the wall.
 *
 * Below, the same shape on a small board: the wall between columns 5 and 6 at rows 1–4 (its south end at the corner
 * (6,5)); the captain at (6,4); the rogue hidden at (5,2).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.342-deft-strike-sight.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { buildTerrain, combatantsSee, coverFor } from '../../src/combat/geometry.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { clearViewOf } from '../../src/combat/engine/movement.js';
import type { AbilityKey, Decision, EncounterSetup, MonsterSetup, PcSetup } from '../../src/combat/types.js';
import { arena, dagger, evs, monster, pc, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 18, int: 10, wis: 12, cha: 14 };

const deftStrike = () => compilePcPower({
  id: 'deft-strike', name: 'Deft Strike', usage: 'At-Will', actionType: 'Standard Action', type: 'Attack', level: 1,
  className: 'Rogue', keywords: ['Martial', 'Weapon'], attackType: 'Melee or Ranged weapon', rangeLine: 'Melee or Ranged weapon',
  target: 'One creature', attackLine: 'Dexterity vs. AC', targetDefense: 'AC', computedAttackBonus: 7, computedDamageExpression: '1d4+4',
  requirementLine: 'You must be wielding a crossbow, a light blade, or a sling.', specialLine: 'Before the attack, you can move up to 2 squares.',
  hitLine: '1[W] + Dexterity modifier damage.\rLevel 21: 2[W] + Dexterity modifier damage.', missLine: null, effectLine: null,
} as unknown as PcPowerInput, { level: 1, abilities: AB, weaponDieExpr: '1d4', className: 'rogue' } as never).def;

/** The wall down the room's west edge: the edges between columns 5 and 6 at rows 1–4. Its south end is the corner (6,5). */
const WALL = [1, 2, 3, 4].map(y => ({ a: { x: 5, y }, b: { x: 6, y } }));

function setupOf(rogueAt = { x: 5, y: 2 }, walls = WALL): EncounterSetup {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('rogue', { pos: { ...rogueAt, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'rogue', abilities: AB, weapon: dagger, hidden: true, powers: [deftStrike()] }),
    monster('captain', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
  ];
  return {
    seed: 3421, battlefield: arena(10, 10, { walls }), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false },
  } as EncounterSetup;
}

function board(rogueAt?: { x: number; y: number }, walls?: typeof WALL): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf(rogueAt, walls);
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}

/** The predicates on a state with the rogue standing at `at`. */
function judge(b: { r: Runner }, at: { x: number; y: number }) {
  const s = structuredClone(b.r.state);
  s.combatants.rogue.pos = { x: at.x, y: at.y, elev: 0 };
  const ctx = new Ctx(s, { die: () => 1 }, s.lastCmd + 1);
  const t = buildTerrain(s.battlefield, s.zones);
  const rogue = s.combatants.rogue, captain = s.combatants.captain;
  return {
    captainSeesRogue: combatantsSee(t, captain, rogue), rogueSeesCaptain: combatantsSee(t, rogue, captain),
    coverFromCaptain: coverFor(t, captain, rogue), coverFromRogue: coverFor(t, rogue, captain),
    clearView: clearViewOf(ctx, captain, rogue),
  };
}

describe('0.8.342 #3 the cover rule traces a wall between neighbouring squares (Deft Strike, room 2)', () => {
  it('beside the captain across the wall: each sees the other around the wall\'s end, and each has COVER from the other (it was none)', () => {
    const b = board();
    const beside = judge(b, { x: 5, y: 4 });
    assert.deepEqual(beside, { captainSeesRogue: true, rogueSeesCaptain: true, coverFromCaptain: 'cover', coverFromRogue: 'cover', clearView: false });
    // Diagonal through the wall's middle (the run's (30,14)): the same.
    const diagonal = judge(b, { x: 5, y: 3 });
    assert.equal(diagonal.coverFromCaptain, 'cover');
    assert.equal(diagonal.clearView, false);
  });

  it('at the wall\'s end (the run\'s (30,16)) nothing stands between them — no cover, a clear view, as before', () => {
    const b = board();
    const end = judge(b, { x: 5, y: 5 });
    assert.equal(end.coverFromCaptain, 'none');
    assert.equal(end.clearView, true);
  });

  it('neighbours with no wall on their shared boundary keep the shortcut: no cover', () => {
    const b = board(undefined, []);
    const open = judge(b, { x: 5, y: 4 });
    assert.deepEqual([open.coverFromCaptain, open.coverFromRogue, open.clearView], ['none', 'none', true]);
  });

  it('Deft Strike moved beside the captain across the wall: she stays hidden from him, and the lost stab names the wall', () => {
    const b = board();
    assert.equal(b.r.turn(), 'rogue');
    assert.equal(b.r.at('rogue').status.hidden, true);
    const used = b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'deft-strike', targetIds: ['captain'] });
    const where = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination');
    assert.ok(where, `the seat picks where the move ends: ${JSON.stringify(evs(used, 'Note').map(n => n.text))}`);
    const moved = b.r.do({ type: 'ChooseMoveDestination', actorId: 'rogue', decisionId: where!.id, cell: { x: 5, y: 4 } });
    assert.deepEqual({ x: b.r.at('rogue').pos.x, y: b.r.at('rogue').pos.y }, { x: 5, y: 4 });
    // 0.8.353 (orchestrator, after T-LOE2): melee line of effect is the corner rule now (meleeLine.ts), BUT a wall that covers
    // the shared edge between two adjacent creatures still stops the swing — you cannot stab through the wall you stand
    // against, even when its end is your own corner (Session E's pin). So the 0.8.342 reading stands: the lost stab names the
    // wall, the move does not reveal her. Reaching AROUND a wall's end into a diagonal square is the next test.
    assert.equal(evs(moved, 'Revealed').filter(e => e.combatantId === 'rogue').length, 0, 'the wall still covers her: not revealed');
    assert.equal(b.r.at('rogue').status.hidden, true);
    const lost = evs(moved, 'AttackLost');
    assert.equal(lost.length, 1);
    assert.equal(lost[0].reason, 'a wall is between rogue and captain (from where the move ended)');
    assert.equal(evs(moved, 'AttackDeclared').length, 0, 'no swing through the wall');
    replayOk(b);
  });

  it('Deft Strike moved to the wall\'s end: the stab is made (and the attack reveals her, as any attack from hiding does)', () => {
    // From (5,3) the 2-square move reaches the wall's end square (5,5), diagonal to the captain through the corner (6,5).
    const c = board({ x: 5, y: 3 });
    c.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'deft-strike', targetIds: ['captain'] });
    const w2 = c.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    c.r.d20(18);
    const moved = c.r.do({ type: 'ChooseMoveDestination', actorId: 'rogue', decisionId: w2.id, cell: { x: 5, y: 5 } });
    assert.equal(evs(moved, 'AttackLost').length, 0, JSON.stringify(evs(moved, 'AttackLost')));
    const declared = evs(moved, 'AttackDeclared');
    assert.equal(declared.length, 1);
    assert.deepEqual(declared[0].targetIds, ['captain']);
    replayOk(c);
  });
});
