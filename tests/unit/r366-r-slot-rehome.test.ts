/**
 * 0.8.366 (Mz5dNTdx — "Initiate of the Old Faith … seemed to be forcing beast form powers whenever I would
 * have received an encounter power"). Picks are saved by slot position; the feat's druid beast-form slot sits after the
 * class's encounter slots, so each level-up put a new class slot in front of it: the feat's pick (Savage Rend) became
 * the new class slot's pick and the empty slot to fill was the feat's (druid beast form only). Reproduced on the reported saved
 * build (level 2 -> 3) in the real store; these pin the two repairs (utils/slotRehome) with the slot shapes the store
 * lists for it.
 *
 * Run: node --import tsx --test tests/unit/r366-r-slot-rehome.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { healScopedSlotPicks, rehomeMovedSlotPicks, type SlotLike } from '../../packages/client/src/utils/slotRehome.js';

const cls = (lvl: number): SlotLike => ({ usage: 'Encounter', slotLevel: lvl, source: String(lvl) });
const OLD_FAITH: SlotLike = { usage: 'Encounter', slotLevel: 1, source: 'Initiate of the Old Faith', classIdFilter: 'ID_FMP_CLASS_126', pickUsage: 'At-Will' };
const AW: SlotLike = { usage: 'At-Will', slotLevel: 1, source: 'Bard' };
const SHOUT = { name: 'Shout of Triumph', className: 'Bard' };
const REND = { name: 'Savage Rend', className: 'Druid' };
const RALLY = { name: 'Rally the Spectral Host', className: 'Bard' };
const names = (id: string) => (id === 'ID_FMP_CLASS_126' ? 'Druid' : null);

describe('Mz5dNTdx — a pick follows its slot through a level-up', () => {
  it('level 2 -> 3: the feat\'s Savage Rend moves with the feat\'s slot; the new class slot is the empty one', () => {
    const before = [AW, cls(1), OLD_FAITH];
    const after = [AW, cls(1), cls(3), OLD_FAITH];
    const picks = { 'At-Will:0': { name: 'War Song Strike', className: 'Bard' }, 'Encounter:0': SHOUT, 'Encounter:1': REND };
    const out = rehomeMovedSlotPicks(picks, before, after);
    assert.deepEqual(out, { 'At-Will:0': picks['At-Will:0'], 'Encounter:0': SHOUT, 'Encounter:2': REND });
  });
  it('nothing moves when no slot moved (the same object back)', () => {
    const picks = { 'Encounter:0': SHOUT, 'Encounter:1': REND };
    assert.equal(rehomeMovedSlotPicks(picks, [cls(1), OLD_FAITH], [cls(1), OLD_FAITH]), picks);
  });
  it('down a level and back up: every pick comes back to its own slot', () => {
    const seven = [cls(1), cls(3), cls(7), OLD_FAITH];
    const two = [cls(1), OLD_FAITH];
    const picks = { 'Encounter:0': SHOUT, 'Encounter:1': RALLY, 'Encounter:3': REND };
    const down = rehomeMovedSlotPicks(picks, seven, two);
    assert.equal(down['Encounter:1'], REND, 'the feat slot holds its pick at level 2');
    assert.ok(Object.values(down).includes(RALLY), 'the level-3 pick is kept');
    const up = rehomeMovedSlotPicks(down, two, seven);
    assert.deepEqual(up, picks);
  });
});

describe('Mz5dNTdx — a build saved shifted heals on load', () => {
  it('the feat slot empty and the one druid pick in a class slot: it moves back', () => {
    const slots = [cls(1), cls(3), OLD_FAITH];
    const out = healScopedSlotPicks({ 'Encounter:0': SHOUT, 'Encounter:1': REND }, slots, names, new Set());
    assert.deepEqual(out, { 'Encounter:0': SHOUT, 'Encounter:2': REND });
  });
  it('a multiclass swap into that usage (Novice Power) makes a druid encounter pick in a class slot legal: left alone', () => {
    const picks = { 'Encounter:0': SHOUT, 'Encounter:1': REND };
    assert.equal(healScopedSlotPicks(picks, [cls(1), cls(3), OLD_FAITH], names, new Set(['encounter'])), picks);
  });
  it('the feat slot already filled: nothing moves', () => {
    const picks = { 'Encounter:0': SHOUT, 'Encounter:1': RALLY, 'Encounter:2': REND };
    assert.equal(healScopedSlotPicks(picks, [cls(1), cls(3), OLD_FAITH], names, new Set()), picks);
  });
  it('the store runs both: on a level change, a feat change, and the load heal', () => {
    const src = fs.readFileSync(new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url), 'utf8');
    assert.equal((src.match(/rehomePowerPicks\(slotsBefore\)/g) ?? []).length, 2);
    assert.match(src, /healScopedSlotPicks\(relocated, powerSlots\.value/);
  });
});
