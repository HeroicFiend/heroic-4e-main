/**
 * Schema 61 — a triggered close blast or burst that is not an attack answers with the power itself (War Cry).
 *
 * (tracker DamlZHYC97C52B2DIdiT): War Cry — "Trigger: your attack reduces an enemy to 0 hit points.
 * Close blast 3; each enemy in blast. Effect: you push each target 1 square." The trigger fired and the record
 * showed the window, but its push was applied to the creature that had just died and nobody in the blast moved.
 * The compiler now slots the power itself as the trigger's response (`then.power`), as a triggered attack
 * already did, so the engine resolves the blast — a free use at the best anchor.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/schema61-triggered-blast.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { encounter, evs, mba, minion, monster, pc, power, runner, type PowerDef } from './harness.js';

/** The compiled shape: a utility close blast 3 at each enemy, its trigger answering with the card itself. */
function warCry(): PowerDef {
  const base = power({
    id: 'pw-war-cry', name: 'War Cry', kind: 'utility', action: 'free', usage: { kind: 'encounter' },
    area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
    effect: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
  });
  return { ...base, trigger: { when: 'selfKills', who: 'self', actionCost: 'free', label: 'War Cry', then: { power: base } } };
}

describe('Schema 61 — a triggered blast resolves against each enemy in it', () => {
  it('the compiler slots a non-attack close blast as its own trigger response', () => {
    const { def } = compilePcPower({
      id: 'ID_FMP_POWER_9556', name: 'War Cry', usage: 'Encounter', actionType: 'Free Action', attackType: 'Close', rangeLine: 'Close blast 3',
      keywords: ['Fear', 'Primal'], className: 'Barbarian', level: 1, target: 'Each enemy in blast', attackLine: null, hitLine: null, missLine: null,
      effectLine: 'You push each target 1 square.', triggerLine: 'Your attack reduces an enemy to 0 hit points',
    } as any, { level: 1, abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 10, cha: 12 } } as any);
    assert.equal(def.trigger?.when, 'selfKills');
    assert.equal(def.trigger?.then.power?.area.kind, 'closeBlast');
    assert.equal(def.trigger?.then.effects, undefined);
  });

  it('killing a minion pushes the other enemies in the blast, not the corpse', () => {
    // Barbarian at (2,2); the minion beside it at (3,2); two enemies standing in the blast beyond, at (4,2) and (4,3).
    const r = runner(encounter({ combatants: [
      pc('barb', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'pw-mba' }), warCry()] }),
      minion('goblin', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      monster('ogre', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'barb', powerId: 'pw-mba', targetIds: ['goblin'] });
    assert.ok(evs(events, 'Died').some(d => d.combatantId === 'goblin'));
    const fired = evs(events, 'TriggerFired').find(t => t.label === 'War Cry');
    assert.ok(fired, 'War Cry fires on the kill');
    const pushed = evs(events, 'ForcedMoved').map(f => f.targetId).sort();
    assert.ok(pushed.length >= 1, `somebody in the blast is pushed: ${JSON.stringify(evs(events, 'ForcedMoved'))}`);
    assert.ok(!pushed.includes('goblin'), 'the corpse is not the target');
    assert.ok(pushed.every(id => id === 'orc' || id === 'ogre'));
    // The push moved them away from the barbarian.
    for (const id of pushed) assert.ok(Math.max(Math.abs(r.at(id).pos.x - 2), Math.abs(r.at(id).pos.y - 2)) >= 3, `${id} pushed away`);
  });
});
