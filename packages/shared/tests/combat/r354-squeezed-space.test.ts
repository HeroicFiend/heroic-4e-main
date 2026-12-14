/**
 * 0.8.354 — Nov 10, room 2 round 3 (tracker gHvMLTF6veC4YAFGjcww): "Ardentia should
 * probably not be able to hit the squeezing id fiend here."
 *
 * RECORD: the Id Fiend (Large, `squeezing`) stood with its anchor at (36,10) in a passage one square wide — (36,10) and
 *   (37,10) floor, (36,11) and (37,11) rock. Ardentia at (38,13) attacked it with Focusing Strike (melee, a reach-2
 *   weapon) at #2333: allowed, "cover −2", hit. The engine measured to (37,11), a square of the fiend's full 2×2 space
 *   that is inside the rock, two squares from her; the square the fiend was in is three away.
 * RULE: RC p.203 (Squeeze) / PHB p.292 — a Large, Huge or Gargantuan creature that squeezes "moves through or into a
 *   space as if it were one size category smaller": while it squeezes that smaller space is its space (−5 to attack
 *   rolls, grants combat advantage, half speed).
 * 0.8.353's own note (T-ENGINE-MISC): "by the rules a squeezing Large creature fills a single square, but the engine
 *   still treats it as its full 2×2 for the map and for reach."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/r354-squeezed-space.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { has } from '../../src/combat/conditions.js';
import { occupiedBy } from '../../src/combat/geometry.js';
import { enterSqueezedSpace, fullSizeCells, leaveSqueezedSpace, movingBody, narrowBody } from '../../src/combat/squeezeSpace1110.js';
import type { Command } from '../../src/combat/types.js';

const key = (x: number, y: number) => `${x},${y}`;
/** An open west room (x 1–3), a passage one square wide along y = 10 (x 4–7) with rock above and below, open floor east of x = 8. */
function passage() {
  const blocked: string[] = [];
  for (let x = 4; x <= 7; x++) for (let y = 1; y <= 18; y++) if (y !== 10) blocked.push(key(x, y));
  return arena(20, 20, { blocked });
}
const glaive = () => power({ id: 'glaive', name: 'Focusing Strike', area: { kind: 'melee', reach: 2, weapon: true }, attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d10', type: [] } }] } as never);
const SQUEEZE_IN: Command = { type: 'Move', actorId: 'fiend', path: [cell(3, 10), cell(4, 10), cell(5, 10), cell(6, 10)], mode: 'squeeze' } as Command;

/** The fiend (Large, acting first) squeezed to (6,10): its whole body would be (6..7, 10..11), and (6,11) (7,11) are rock. */
function field(heroes: Array<{ id: string; at: [number, number]; powers?: unknown[] }>): Runner {
  const r = runner(encounter({ battlefield: passage(), combatants: [
    monster('fiend', { pos: { x: 2, y: 10, elev: 0 }, size: 'large', initiativeBonus: 50, speed: 8, maxHp: 200, powers: [mba(8, '1d8+4', { id: 'claw' })] } as never),
    ...heroes.map((h, i) => pc(h.id, { pos: { x: h.at[0], y: h.at[1], elev: 0 }, initiativeBonus: 20 - i, maxHp: 100, ...(h.powers ? { powers: h.powers } : {}) } as never)),
  ] }));
  r.start();
  assert.equal(r.turn(), 'fiend');
  r.do(SQUEEZE_IN);
  return r;
}

describe('0.8.354 — the helpers', () => {
  it('a squeezed creature keeps its full size beside the space it stands in, and gets it back', () => {
    const c = { sizeCells: 2 } as { sizeCells: number; squeezedFrom?: number };
    enterSqueezedSpace(c);
    assert.deepEqual(c, { sizeCells: 1, squeezedFrom: 2 });
    enterSqueezedSpace(c);
    assert.deepEqual(c, { sizeCells: 1, squeezedFrom: 2 }, 'never narrowed twice');
    assert.equal(fullSizeCells(c), 2);
    assert.equal(movingBody(c).sizeCells, 2, 'placed with its full body');
    assert.equal(narrowBody(c).sizeCells, 1, 'squeezed with the narrowed one');
    leaveSqueezedSpace(c);
    assert.deepEqual(c, { sizeCells: 2 });
    const huge = { sizeCells: 3 } as { sizeCells: number; squeezedFrom?: number };
    enterSqueezedSpace(huge);
    assert.equal(huge.sizeCells, 2, 'Huge squeezes as Large');
    const medium = { sizeCells: 1 } as { sizeCells: number; squeezedFrom?: number };
    enterSqueezedSpace(medium);
    assert.deepEqual(medium, { sizeCells: 1 }, 'a creature one square wide has nothing to give up');
    assert.equal(narrowBody(medium), medium);
    assert.equal(movingBody(medium), medium);
  });
});

describe('0.8.354 — a squeezing creature\'s space is the one it squeezed into', () => {
  it('the squeeze narrows it to one square where it stands; rock is no part of its space', () => {
    const r = field([{ id: 'ardentia', at: [8, 13] }]);
    const f = r.at('fiend');
    assert.ok(has(f, 'squeezing'));
    assert.deepEqual([f.pos.x, f.pos.y], [6, 10]);
    assert.equal(f.sizeCells, 1);
    assert.equal(f.squeezedFrom, 2);
    assert.equal(occupiedBy(r.state, cell(6, 10))?.id, 'fiend');
    assert.equal(occupiedBy(r.state, cell(7, 10)), null, 'the next square of the passage is not its space');
  });

  it('a user\'s report: a reach-2 swing from three squares off is refused (it was measured to a square inside the rock)', () => {
    // Ardentia at (8,13): two squares from (7,11), the rock square the old 2×2 space covered; three from (6,10).
    const r = field([{ id: 'ardentia', at: [8, 13], powers: [glaive()] }]);
    r.endTurn();
    assert.equal(r.turn(), 'ardentia');
    const swing = { type: 'Attack', actorId: 'ardentia', powerId: 'glaive', targetIds: ['fiend'] } as Command;
    const chk = r.check(swing);
    assert.equal(chk.legal, false, 'out of reach');
    assert.match(chk.reasons.join('; '), /reach|range/i);
  });

  it('from two squares off the same weapon reaches it, and a reach-1 hero must stand beside the square it is in', () => {
    const r = field([{ id: 'ardentia', at: [8, 10], powers: [glaive()] }, { id: 'brawler', at: [8, 11], powers: [mba(8, '1d8+3', { id: 'fist' })] }]);
    r.endTurn();
    assert.equal(r.check({ type: 'Attack', actorId: 'ardentia', powerId: 'glaive', targetIds: ['fiend'] } as Command).legal, true, 'two squares down the passage: in reach 2');
    r.endTurn();
    assert.equal(r.turn(), 'brawler');
    // (8,11) touched the old 2×2 space at (7,10)/(7,11); the fiend is at (6,10), two squares away.
    assert.equal(r.check({ type: 'Attack', actorId: 'brawler', powerId: 'fist', targetIds: ['fiend'] } as Command).legal, false);
    // The square of the passage beside it is free to stand in — and from there the swing is legal.
    // (It passes ardentia on (8,10): an ally's square may be moved through.)
    const step = { type: 'Move', actorId: 'brawler', path: [cell(8, 10), cell(7, 10)], mode: 'walk' } as Command;
    assert.equal(r.check(step).legal, true, r.check(step).reasons.join('; '));
    r.do(step);
    for (const d of [...r.state.pendingDecisions]) r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
    assert.equal(r.check({ type: 'Attack', actorId: 'brawler', powerId: 'fist', targetIds: ['fiend'] } as Command).legal, true);
  });

  it('its own reach is measured from the square it is in', () => {
    const r = field([{ id: 'near', at: [7, 10] }, { id: 'far', at: [8, 10] }]);
    assert.equal(r.turn(), 'fiend');
    assert.equal(r.check({ type: 'Attack', actorId: 'fiend', powerId: 'claw', targetIds: ['near'] } as Command).legal, true);
    assert.equal(r.check({ type: 'Attack', actorId: 'fiend', powerId: 'claw', targetIds: ['far'] } as Command).legal, false, 'two squares off: it was "adjacent" to the old 2×2');
  });
});

describe('0.8.354 — how a squeezing creature MOVES is unchanged', () => {
  it('it cannot walk the passage as a smaller creature: any move but a squeeze is made with its whole body', () => {
    const r = field([{ id: 'hero', at: [12, 12] }]);
    r.endTurn(); r.endTurn();
    assert.equal(r.turn(), 'fiend');
    assert.equal(r.check({ type: 'Move', actorId: 'fiend', path: [cell(7, 10)], mode: 'walk' } as Command).legal, false, 'the whole body does not fit (7,10)');
    assert.equal(r.check({ type: 'Move', actorId: 'fiend', path: [cell(7, 10)], mode: 'shift' } as Command).legal, false);
    assert.equal(r.check({ type: 'Move', actorId: 'fiend', path: [cell(7, 10)], mode: 'squeeze' } as Command).legal, true);
  });

  it('squeezing on does not narrow it again, and where the whole body fits the squeeze ends and the full space is back', () => {
    const r = field([{ id: 'hero', at: [14, 14] }]);
    r.endTurn(); r.endTurn();
    r.do({ type: 'Move', actorId: 'fiend', path: [cell(7, 10)], mode: 'squeeze' } as Command);
    let f = r.at('fiend');
    assert.equal(f.sizeCells, 1);
    assert.equal(f.squeezedFrom, 2);
    assert.ok(has(f, 'squeezing'), '(7,10): the whole body still lies on rock');
    r.endTurn(); r.endTurn();
    r.do({ type: 'Move', actorId: 'fiend', path: [cell(8, 10)], mode: 'squeeze' } as Command);
    f = r.at('fiend');
    assert.ok(!has(f, 'squeezing'), 'out of the passage: the whole body fits at (8,10)');
    assert.equal(f.sizeCells, 2);
    assert.equal(f.squeezedFrom, undefined);
    assert.equal(occupiedBy(r.state, cell(9, 11))?.id, 'fiend');
  });

  it('a creature in the square its whole body would need keeps it squeezed: no creature is ever covered', () => {
    const r = field([{ id: 'hero', at: [9, 11] }]);
    r.endTurn(); r.endTurn();
    r.do({ type: 'Move', actorId: 'fiend', path: [cell(7, 10), cell(8, 10)], mode: 'squeeze' } as Command);
    const f = r.at('fiend');
    assert.deepEqual([f.pos.x, f.pos.y], [8, 10]);
    assert.ok(has(f, 'squeezing'), 'the whole body at (8,10) would lie on the hero at (9,11)');
    assert.equal(f.sizeCells, 1);
    assert.equal(occupiedBy(r.state, cell(9, 11))?.id, 'hero');
  });

  it('a creature that was squeezing before this build (no `squeezedFrom`) keeps its full space until that squeeze ends', () => {
    const r = field([{ id: 'hero', at: [14, 14] }]);
    const f = r.state.combatants.fiend;
    // The state an older record holds: the condition, the full size, no marker.
    f.sizeCells = 2; delete f.squeezedFrom;
    r.endTurn(); r.endTurn();
    r.do({ type: 'Move', actorId: 'fiend', path: [cell(7, 10)], mode: 'squeeze' } as Command);
    assert.equal(r.at('fiend').sizeCells, 2, 'not narrowed in mid-squeeze, and never below its size');
    r.endTurn(); r.endTurn();
    r.do({ type: 'Move', actorId: 'fiend', path: [cell(8, 10)], mode: 'squeeze' } as Command);
    assert.ok(!has(r.at('fiend'), 'squeezing'));
    assert.equal(r.at('fiend').sizeCells, 2);
  });
});
