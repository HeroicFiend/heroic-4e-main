/**
 * 0.8.296 — Swarm of Shadows (tracker P0WO3eU4hfstY8KN3PEh): "hit one target but did not seem to do half
 * damage to other two, or at least did not indicate that it did." The engine halves the misses (the log line says
 * "halved"); what the card had LOST was its "You teleport to a square in the blast" — dropped without a note.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.296-swarm-of-shadows.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, monster, pc, runner, type PowerDef } from './harness.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, Decision } from '../../src/combat/types.js';

const VAMP: Record<AbilityKey, number> = { str: 10, con: 14, dex: 18, int: 10, wis: 12, cha: 16 };

function swarm(): PowerDef {
  const { def, notAutomated } = compilePcPower({
    id: 'pw-swarm', name: 'Swarm of Shadows', usage: 'Daily', usageRaw: 'Daily', actionType: 'Standard Action', attackType: 'Close blast 3', rangeLine: 'Close blast 3',
    keywords: ['Implement', 'Shadow', 'Teleportation'], className: 'Vampire', level: 1, target: 'Each enemy in the blast', attackLine: 'Dexterity vs. Fortitude',
    hitLine: '3d6 + Dexterity modifier damage, and ongoing 5 damage (save ends).', missLine: 'Half damage.',
    effectLine: 'You teleport to a square in the blast and are invisible until the end of your next turn.', triggerLine: null, specialLine: null,
    computedAttackBonus: 4, computedDamageExpression: null, targetDefense: 'Fortitude', type: 'Attack',
  } as Parameters<typeof compilePcPower>[0], { level: 1, abilities: VAMP });
  assert.deepEqual(notAutomated, []);
  return def;
}

describe('0.8.296 — Swarm of Shadows', () => {
  it('compiles the half damage on a miss and the teleport to a square in the blast', () => {
    const def = swarm();
    assert.equal((def.hit[0] as Extract<PowerDef['hit'][number], { kind: 'damage' }>).damage.halfOnMiss, true);
    assert.ok(def.effect.some(e => e.kind === 'teleport' && e.destination === 'inArea'), JSON.stringify(def.effect));
    assert.ok(def.effect.some(e => e.kind === 'condition' && e.condition === 'invisible'));
  });

  const board = (auto: boolean) => {
    const r = runner(encounter({ combatants: [
      pc('vamp', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: null, powers: [swarm()], abilities: VAMP }),
      monster('a', { pos: { x: 3, y: 1, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      monster('b', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      monster('c', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ], options: { autoPlayerReactions: auto } }));
    r.start();
    r.d20(20); r.d20(1); r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'vamp', powerId: 'pw-swarm', targetIds: ['a', 'b', 'c'], origin: { x: 3, y: 1 } });
    return { r, events };
  };

  it('one hit, two misses: the misses take half, and the log line says so', () => {
    const { events } = board(true);
    const dmg = evs(events, 'DamageApplied');
    const hit = dmg.find(d => d.targetId === 'a')!, missB = dmg.find(d => d.targetId === 'b')!, missC = dmg.find(d => d.targetId === 'c')!;
    assert.ok(hit && missB && missC, JSON.stringify(dmg));
    // The hit is a crit (maximum dice); the misses halve a rolled amount of their own, so only the halving is asserted.
    assert.ok(missB.amount > 0 && missC.amount > 0, 'the misses still take damage');
    assert.ok(missB.intake.halved > 0 && missC.intake.halved > 0, 'the intake records the halving (the log prints "halved")');
    assert.match(missB.label ?? '', /half damage/);
  });

  it('the engine teleports the vampire into the blast when nobody asks', () => {
    const { r } = board(true);
    const p = r.at('vamp').pos;
    assert.ok(p.x >= 3 && p.x <= 5 && p.y >= 1 && p.y <= 3, `landed in the blast: ${JSON.stringify(p)}`);
  });

  it('a seat is offered only squares of the blast', () => {
    const { r, events } = board(false);
    const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
    assert.ok(d, `the teleport asks where; saw ${[...new Set(events.map(e => e.type))].join(',')}`);
    assert.ok(d!.candidates.length > 0);
    for (const c of d!.candidates) assert.ok(c.x >= 3 && c.x <= 5 && c.y >= 1 && c.y <= 3, `candidate outside the blast: ${JSON.stringify(c)}`);
    const pick = d!.candidates.find(c => !['a', 'b', 'c'].some(id => r.at(id).pos.x === c.x && r.at(id).pos.y === c.y))!;
    r.do({ type: 'ChooseMoveDestination', actorId: 'vamp', decisionId: d!.id, cell: pick });
    assert.deepEqual({ x: r.at('vamp').pos.x, y: r.at('vamp').pos.y }, pick);
  });
});
