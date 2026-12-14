/**
 * 0.8.348 (lane D-SIGHT, item 6) — immediate interrupts on a walked step.
 * Owed since 0.8.318 (round 4, monster heads): "an immediate interrupt on moved, enemyLeavesAdjacent, markedEnemyMoves,
 * enemyMovesAdjacent … → not automated (interrupts are asked only before a shift; there is no window on a walked step)".
 * The engine now runs an interrupt pass before a walk's first step (`moved`), before each step out of a square
 * (`enemyLeavesAdjacent`, `markedEnemyMoves`) and as each step lands (`enemyMovesAdjacent`) — movement.ts
 * `walkInterrupts`. Readied actions on "an enemy moves adjacent" already got their window per step (0.8.342).
 *
 * RULES
 *   RC p.268 (Immediate Interrupt): "An immediate interrupt lets you jump in when a certain trigger condition arises,
 *     acting before the trigger resolves. If an interrupt invalidates a triggering action, that action is lost."
 *   Sword Guardian (Tomb of Horrors / MM3, prod b83cb801…): "Blade Flurry — Trigger: A creature marked by the guardian
 *     moves or shifts. Attack (Immediate Interrupt): Melee 2 (the triggering creature); +23 vs. Fortitude. Hit: 2d10 + 12
 *     damage, and the target is dazed (save ends)."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-sight-1103-walk-interrupts.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, pc, runner, pathTo, type Runner } from './harness.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

function monsterWith(name: string, powers: Array<Partial<MonsterPower> & { name: string }>): Monster {
  return {
    id: 'test', name, level: 5, role: 'soldier', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 },
    hp: 200, bloodiedValue: 100, ac: 21, fortitude: 18, reflex: 17, will: 16,
    speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 200, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({ id: `p${i + 1}`, actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: i, ...p })) as MonsterPower[],
    traits: [],
  } as Monster;
}
const markingClaw = { name: 'Claw', range: 'Melee 1', attackType: 'melee', attackBonus: 20, defense: 'AC', hitDamage: '1d6 + 2 damage, and the target is marked until the end of the monster\'s next turn', targets: 'One creature' } as const;
/** An interrupt that immobilizes the triggering creature (save ends) — the clearest "the move is interrupted". */
const pin = (name: string, triggerCondition: string) =>
  ({ name, actionType: 'triggered', triggerResponse: 'interrupt', triggerCondition, effect: 'The triggering creature is immobilized (save ends).' }) as const;

/** The hero at (3,2) walks east; the monster (the brain) stands per test. */
function field(m: Monster, at: { x: number; y: number }, marked: boolean, opts: { auto?: boolean } = {}): Runner {
  const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
    pc('hero', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 8 }),
    { ...monsterSetupFrom(m, { id: 'mon', pos: { x: at.x, y: at.y, elev: 0 }, alerted: true }), initiativeBonus: 1 } as never,
  ], options: { autoPlayerReactions: opts.auto ?? true } }));
  if (marked) r.state.combatants.hero.marks.markedBy = 'mon';
  r.start();
  return r;
}
const walk = (r: Runner, to: { x: number; y: number }, mode: 'walk' | 'shift' = 'walk') => {
  const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(r.at('hero').pos.x, r.at('hero').pos.y), cell(to.x, to.y)), mode } as never);
  for (let i = 0; i < 6 && r.state.pendingDecisions.length; i++) {
    const d = r.state.pendingDecisions[0];
    r.tryDo({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: d.kind === 'opportunityAttack' ? 'decline' : 'default' } as never);
  }
  assert.ok(res.legality.legal, res.legality.reasons.join('; '));
  return res;
};
const fired = (r: Runner, label: string) => evs(r.log, 'TriggerFired').filter(e => e.label === label).length;

describe('D-SIGHT 6 — "a marked creature moves" (interrupt) answers before the first step', () => {
  const guardian = monsterWith('Sword Guardian', [markingClaw, pin('Blade Flurry', 'A creature marked by the guardian moves or shifts.')]);

  it('compiles (it was not automated) and the marked hero walking away is pinned on its starting square', () => {
    assert.equal(compileMonster(guardian).powers.find(p => p.name === 'Blade Flurry')?.trigger?.when, 'moved');
    const r = field(guardian, { x: 2, y: 5 }, true);
    walk(r, { x: 7, y: 2 });
    assert.equal(fired(r, 'Blade Flurry'), 1);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [3, 2], 'immobilized before it took a step');
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'immobilized'));
  });

  it('a shift by the marked hero is answered too (the head says "moves or shifts")', () => {
    const r = field(guardian, { x: 2, y: 5 }, true);
    walk(r, { x: 4, y: 2 }, 'shift');
    assert.equal(fired(r, 'Blade Flurry'), 1);
  });

  it('an unmarked hero walks on', () => {
    const r = field(guardian, { x: 2, y: 5 }, false);
    walk(r, { x: 7, y: 2 });
    assert.equal(fired(r, 'Blade Flurry'), 0);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [7, 2]);
  });
});

describe('D-SIGHT 6 — "an enemy moves adjacent" (interrupt) answers as the step lands beside the monster', () => {
  const spider = monsterWith('Phase Spider', [markingClaw, pin('Ethereal Repulsion', 'when an enemy moves adjacent to the phase spider')]);

  it('the walk stops on the first square beside the spider', () => {
    const r = field(spider, { x: 7, y: 3 }, false);
    walk(r, { x: 10, y: 2 });
    assert.equal(fired(r, 'Ethereal Repulsion'), 1);
    const h = r.at('hero');
    assert.equal(Math.max(Math.abs(h.pos.x - 7), Math.abs(h.pos.y - 3)), 1, `stopped beside it at ${h.pos.x},${h.pos.y}`);
    assert.ok(h.pos.x < 10, 'it did not finish the walk');
  });

  it('a walk that never comes beside the spider is not answered', () => {
    const r = field(spider, { x: 7, y: 6 }, false);
    walk(r, { x: 10, y: 2 });
    assert.equal(fired(r, 'Ethereal Repulsion'), 0);
  });
});

describe('D-SIGHT 6 — "a marked enemy leaves a square adjacent" (interrupt) answers before the step out', () => {
  const skeleton = monsterWith('Karrnathi Skeleton', [markingClaw, pin('Hold the Line', 'A marked enemy willingly leaves a square adjacent to the skeleton')]);

  it('the marked hero beside it is pinned before it leaves; the reaction pass does not answer a second time', () => {
    assert.equal(compileMonster(skeleton).powers.find(p => p.name === 'Hold the Line')?.trigger?.when, 'enemyLeavesAdjacent');
    const r = field(skeleton, { x: 2, y: 2 }, true);
    walk(r, { x: 7, y: 2 });
    assert.equal(fired(r, 'Hold the Line'), 1);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [3, 2]);
  });
});

describe('D-SIGHT 6 — a seat asked mid-walk (superseded in 0.8.351, O-SIGHT-OA: the walk now parks on the window)', () => {
  it('a hero\'s interrupt on "an enemy moves adjacent" opens its window and the orc\'s walk waits for the answer', () => {
    const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
      { kind: 'monster', id: 'orc', name: 'orc', side: 'enemy', controller: 'brain', pos: { x: 3, y: 2, elev: 0 }, level: 1, role: 'soldier', groupRole: 'standard', size: 'medium', maxHp: 40, speed: 8,
        defenses: { ac: 15, fort: 13, ref: 12, will: 11 }, powers: [], initiativeBonus: 20 } as never,
      pc('warden', { pos: { x: 7, y: 3, elev: 0 }, initiativeBonus: 0, controller: 'player:u1',
        triggers: [{ when: 'enemyMovesAdjacent', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Warden\'s Grasp', then: { effects: [{ kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'subject' }] } } as never] }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    const res = r.tryDo({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(10, 2)), mode: 'walk' } as never);
    assert.ok(res.legality.legal, res.legality.reasons.join('; '));
    assert.ok(!evs(res.events, 'Note').some(n => /would be asked mid-walk/.test(n.text)), 'no longer only noted');
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'reaction').length, 1);
    assert.equal(r.state.suspended?.kind, 'move');
  });
});
