/**
 * The headless host loop — arena fights and synthetic delves through the
 * real engine: legal by construction, terminating, deterministic, and the
 * exploration driver actually walks the party into rooms.
 *
 *   npx tsx --test packages/shared/tests/combat/sim.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { mba, pc, rba } from './harness.js';
import { arenaSetup, buildSyntheticDelve, runDelve, runEncounter } from '../../src/proving/sim.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import type { PcSetup, Position } from '../../src/combat/types.js';

function hero(id: string, pos: Position, role: PcSetup['role'] = 'defender', level = 1): PcSetup {
  return pc(id, {
    pos, role, controller: 'brain', level,
    maxHp: 31 + (level - 1) * 6, surges: 11, surgeValue: 7 + Math.floor((level - 1) * 1.5),
    powers: [mba(4 + 3 + Math.floor(level / 2), '1d8+4', { id: `${id}-mba` }), rba(4 + 2 + Math.floor(level / 2), '1d6+3', { id: `${id}-rba` })],
    consumables: [{ id: 'potion-0', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1 }],
  });
}

describe('sim — arena fights', () => {
  it('a 2v3 arena fight ends legally and deterministically', () => {
    const party = [hero('h1', { x: 3, y: 4, elev: 0 }, 'defender'), hero('h2', { x: 3, y: 6, elev: 0 }, 'striker')];
    const monsters = [
      quickMonsterSetup(1, 'brute', 'standard', { id: 'm1', pos: { x: 19, y: 3, elev: 0 } }),
      quickMonsterSetup(1, 'artillery', 'standard', { id: 'm2', pos: { x: 19, y: 6, elev: 0 } }),
      quickMonsterSetup(1, 'skirmisher', 'minion', { id: 'm3', pos: { x: 16, y: 4, elev: 0 } }),
    ];
    const a = runEncounter(arenaSetup(5, party, monsters), { seed: 5 });
    const b = runEncounter(arenaSetup(5, party, monsters), { seed: 5 });
    assert.equal(a.rejected, 0, a.commands.filter(c => !c.legal).map(c => c.signature).join('\n'));
    assert.equal(a.unalertedTurns, 0);
    assert.ok(a.outcome === 'victory' || a.outcome === 'wipe', `outcome ${a.outcome}: ${a.notes.join('; ')}`);
    assert.ok(a.rounds >= 1 && a.rounds <= 30, `rounds ${a.rounds}`);
    assert.equal(a.digest, b.digest, 'same seed, same fight');
    for (const c of Object.values(a.state.combatants)) assert.ok(Number.isFinite(c.hp));
  });
});

describe('sim — synthetic delves', () => {
  it('a solo adventurer delve explores, fights room by room, and ends', () => {
    const delve = buildSyntheticDelve({
      seed: 3, level: 1, partySize: 1, tier: 'adventurer',
      party: (spawn) => spawn.map((p, i) => hero(`hero-${i + 1}`, p, 'striker')),
    });
    assert.equal(delve.rooms.length, 3);
    for (const r of delve.rooms) assert.ok(r.monsters.length >= 2, `${r.id} has ${r.monsters.length} bodies (solo floor is 2)`);
    const res = runDelve(delve, { seed: 3, trace: true });
    assert.equal(res.rejected, 0, res.commands.filter(c => !c.legal).map(c => `${c.actorId} ${c.signature}`).join('\n'));
    assert.equal(res.unalertedTurns, 0);
    assert.ok(res.explorationTicks > 0, 'the party explored');
    assert.ok(res.outcome === 'victory' || res.outcome === 'wipe', `outcome ${res.outcome}: ${res.notes.join('; ')}`);
    if (res.outcome === 'victory') assert.equal(res.roomsCleared, 3);
    assert.ok(res.rounds >= 1, 'combat happened');
  });

  it('a party of four at veteran runs to an outcome with the same seed twice', () => {
    const build = () => buildSyntheticDelve({
      seed: 9, level: 3, partySize: 4, tier: 'veteran',
      party: (spawn) => spawn.map((p, i) => hero(`hero-${i + 1}`, p, (['defender', 'striker', 'leader', 'controller'] as const)[i], 3)),
    });
    const a = runDelve(build(), { seed: 9 });
    const b = runDelve(build(), { seed: 9 });
    assert.equal(a.rejected, 0, a.commands.filter(c => !c.legal).map(c => `${c.actorId} ${c.signature}`).join('\n'));
    assert.equal(a.digest, b.digest);
    assert.ok(a.outcome === 'victory' || a.outcome === 'wipe', `outcome ${a.outcome}: ${a.notes.join('; ')}`);
    const finale = build().rooms[2];
    assert.ok(finale.monsters.length >= 1);
  });
});
