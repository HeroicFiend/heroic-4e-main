/**
 * 0.8.314 — (Discord): confirm the shipped Centered Flurry of Blows matches the printed Effect line.
 *
 * ID_FMP_POWER_7448, Effect: "The target takes damage equal to 2 + your Wisdom modifier, and you slide it 1
 * square to a square adjacent to you, or 1 square in any direction if the target wasn't targeted by the
 * triggering attack."
 *
 * ENGINE_SCHEMA 75 added `forcedMove.destinationOnlyIfTargeted` for exactly this clause. No change is
 * expected here: this file is the confirmation, at the compiled shape AND at the table.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import type { AbilityKey, Effect, PowerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 14, dex: 22, int: 10, wis: 18, cha: 10 };

function centeredPower(level: number): PowerDef {
  const data = classFeaturesFor('monk', level, ['Centered Flurry of Blows'], { abilities: AB });
  const trigger = (data.triggers ?? []).find(x => x.feature === 'flurry');
  assert.ok(trigger, 'the Centered Flurry trigger compiles');
  return power({
    id: 'pw-flurry', name: 'Centered Flurry of Blows', kind: 'feature', action: 'none', usage: { kind: 'atWill' },
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, trigger: trigger!,
  });
}

type Move = Extract<Effect, { kind: 'forcedMove' }>;
const firstMove = (effects: Effect[]): Move | undefined => {
  for (const e of effects) {
    if (e.kind === 'forcedMove') return e;
    if (e.kind === 'choose') { const m = firstMove(e.then); if (m) return m; }
  }
  return undefined;
};

describe('Centered Flurry of Blows matches its printed line (0.8.314)', () => {
  it('compiles as a 1-square slide to a square adjacent to the monk, bound only to the attack\'s own target', () => {
    const trigger = classFeaturesFor('monk', 5, ['Centered Flurry of Blows'], { abilities: AB })
      .triggers!.find(x => x.feature === 'flurry')!;
    const move = firstMove(trigger.then.effects ?? []);
    assert.ok(move, 'the slide is in the packet');
    assert.equal(move!.move, 'slide');
    assert.equal(move!.squares, 1);
    assert.equal(move!.destination, 'adjacentToSelf');
    assert.equal(move!.destinationOnlyIfTargeted, true);
  });

  it('a creature the triggering attack DID target is slid to a square adjacent to the monk', () => {
    // GIVEN — the monk at (4,4); the only adjacent enemy is the basic attack's target.
    const r = runner(encounter({ combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 5, abilities: AB,
        powers: [mba(12, '1d8+6', { id: 'pw-mba' }), centeredPower(5)] }),
      monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['a'] });
    // THEN — no waiver note, and the target is still adjacent to the monk.
    assert.equal(evs(events, 'Note').filter(n => /any direction/.test(n.text)).length, 0,
      evs(events, 'Note').map(n => n.text).join(' | '));
    const a = r.at('a');
    assert.ok(Math.max(Math.abs(a.pos.x - 4), Math.abs(a.pos.y - 4)) <= 1, `a ended at ${a.pos.x},${a.pos.y}`);
  });

  it('a creature the triggering attack did NOT target may be slid 1 square in any direction', () => {
    // GIVEN — the monk hits `a` at range; `b` stands adjacent and was never a target of that attack.
    const ranged = power({
      id: 'pw-dart', name: 'Dart', kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 12, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1d8+6', type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 5, abilities: AB,
        powers: [ranged, centeredPower(5)] }),
      monster('a', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('b', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    // `b` is adjacent, so the ranged attack provokes: the first d20 is its opportunity attack.
    r.d20(2, 19);
    const events = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-dart', targetIds: ['a'] });
    // THEN — the flurry lands on `b` (the only adjacent enemy) and the destination clause is waived out loud.
    const flurried = evs(events, 'DamageApplied').filter(e => /Flurry/.test(e.label ?? '')).map(e => e.targetId);
    assert.deepEqual(flurried, ['b'], JSON.stringify(flurried));
    const waiver = evs(events, 'Note').find(n => /the slide may go in any direction/.test(n.text));
    assert.ok(waiver, evs(events, 'Note').map(n => n.text).join(' | '));
    assert.match(waiver!.text, /was not a target of the triggering attack/);
    // …and the not-targeted damage bonus of the base flurry is paid on the same creature.
    assert.ok(evs(events, 'Note').some(n => /b was not a target of the triggering attack: \+2/.test(n.text)));
  });
});
