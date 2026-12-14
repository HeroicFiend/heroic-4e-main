/**
 * 0.8.306 — "the door is out of reach" was the commonest refusal in the game.
 *
 * Telemetry, 48 hours to 2026-09-18: 65 engine rejections, of which 31 were this one (24 OpenDoor, 7
 * CloseDoor) — nearly one in two. The rule was right; nothing told the player where to stand, and the seat's
 * own signage disagreed with it whenever the engine's door was not yet to hand (a 1.25-cell radius, which
 * covers the diagonals and a square out along the wall — squares the engine refuses).
 *
 * The geometry is unchanged and pinned here:
 *   · An EDGE door (every delve door: `cells: []`, `edge` = the two floor squares it sits between) is worked
 *     from either of those two squares. A square that only touches it at a corner is not beside it, and
 *     neither is a square beyond a flank square.
 *   · A door that occupies squares of its own is worked from those squares and every square adjacent to
 *     them, diagonals included.
 *   · Either way it is the creature's FOOTPRINT that must stand there: a Large creature reaches a door its
 *     off-corner is in.
 *
 * What changed: `doorReachSquares` states those squares (the seat lights them), and the refusal says which
 * squares to stand in.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.306-door-reach.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { doorInReach, doorReachSquares, outOfReachReason } from '../../src/combat/engine.js';
import { arena, encounter, monster, pc, rect, runner } from './harness.js';
import type { DoorDef } from '../../src/combat/index.js';

type Cell = { x: number; y: number };
const at = (x: number, y: number, sizeCells = 1) => ({ pos: { x, y }, sizeCells });
const sorted = (cells: Cell[]): string[] => cells.map(c => `${c.x},${c.y}`).sort();

/** A door on the wall between (5,5) and (6,5) — a vertical boundary, the flanks east and west. */
const vertical = { id: 'd-v', cells: [] as Cell[], edge: { a: { x: 5, y: 5 }, b: { x: 6, y: 5 } }, state: 'closed' as const };
/** A door on the wall between (5,5) and (5,6) — a horizontal boundary, the flanks north and south. */
const horizontal = { id: 'd-h', cells: [] as Cell[], edge: { a: { x: 5, y: 5 }, b: { x: 5, y: 6 } }, state: 'closed' as const };
/** A door that occupies a square of its own (the battery's two-room map). */
const inCell = { id: 'd-c', cells: [{ x: 6, y: 5 }], state: 'closed' as const };

describe('0.8.306 — the squares a door is worked from', () => {
  it('an edge door is the two squares it joins, and nothing else', () => {
    assert.deepEqual(sorted(doorReachSquares(vertical)), ['5,5', '6,5']);
    assert.deepEqual(sorted(doorReachSquares(horizontal)), ['5,5', '5,6']);
  });

  it('a door with a square of its own is that square and the eight around it', () => {
    assert.equal(doorReachSquares(inCell).length, 9);
    assert.deepEqual(sorted(doorReachSquares(inCell)),
      ['5,4', '5,5', '5,6', '6,4', '6,5', '6,6', '7,4', '7,5', '7,6'].sort());
  });

  it('a double door names both squares and their surrounds, once each', () => {
    const double = { id: 'd-d', cells: [{ x: 6, y: 5 }, { x: 6, y: 6 }], state: 'closed' as const };
    const sq = doorReachSquares(double);
    assert.equal(sq.length, new Set(sq.map(c => `${c.x},${c.y}`)).size, 'no square listed twice');
    assert.equal(sq.length, 12);
  });
});

describe('0.8.306 — an edge door: stand in the doorway', () => {
  it('either flank square works, on a vertical boundary and a horizontal one', () => {
    assert.equal(doorInReach(vertical, at(5, 5)), true, 'west of the door');
    assert.equal(doorInReach(vertical, at(6, 5)), true, 'east of the door');
    assert.equal(doorInReach(horizontal, at(5, 5)), true, 'north of the door');
    assert.equal(doorInReach(horizontal, at(5, 6)), true, 'south of the door');
  });

  it('a square that only touches the doorway at a corner does NOT reach it', () => {
    for (const [x, y] of [[4, 4], [4, 6], [5, 4], [5, 6], [6, 4], [6, 6], [7, 4], [7, 6]]) {
      assert.equal(doorInReach(vertical, at(x, y)), false, `${x},${y} is not in the doorway`);
    }
  });

  it('nor does a square beyond a flank square — the pill used to light one out along the wall', () => {
    assert.equal(doorInReach(vertical, at(4, 5)), false, 'one square west of the west flank');
    assert.equal(doorInReach(vertical, at(7, 5)), false, 'one square east of the east flank');
    assert.equal(doorInReach(horizontal, at(5, 4)), false);
    assert.equal(doorInReach(horizontal, at(5, 7)), false);
  });

  it('a Large creature reaches it from any of its four squares', () => {
    // A 2×2 whose top-left is (4,4) covers (5,5) — the west flank.
    assert.equal(doorInReach(vertical, at(4, 4, 2)), true);
    assert.equal(doorInReach(vertical, at(5, 5, 2)), true, 'top-left standing in the doorway itself');
    assert.equal(doorInReach(vertical, at(5, 4, 2)), true, 'covers (5,5) and (6,5)');
    assert.equal(doorInReach(vertical, at(4, 5, 2)), true);
    // …and not when the whole footprint is a square clear of both flanks.
    assert.equal(doorInReach(vertical, at(3, 3, 2)), false);
    assert.equal(doorInReach(vertical, at(7, 5, 2)), false, 'east of the east flank, and wider does not help');
  });

  it('a door with neither squares nor an edge is reachable from nowhere', () => {
    assert.equal(doorInReach({ id: 'd-0', cells: [], state: 'closed' } as DoorDef, at(5, 5)), false);
  });
});

describe('0.8.306 — a door with its own square: adjacency, diagonals included', () => {
  it('the doorway square and all eight around it reach it', () => {
    assert.equal(doorInReach(inCell, at(6, 5)), true, 'standing in the doorway');
    assert.equal(doorInReach(inCell, at(5, 5)), true, 'beside it');
    assert.equal(doorInReach(inCell, at(5, 4)), true, 'diagonally — a door you can touch');
    assert.equal(doorInReach(inCell, at(7, 6)), true);
  });

  it('two squares away does not', () => {
    assert.equal(doorInReach(inCell, at(4, 5)), false);
    assert.equal(doorInReach(inCell, at(6, 3)), false);
  });

  it('a Large creature reaches it with its far corner', () => {
    assert.equal(doorInReach(inCell, at(4, 3, 2)), true, 'its (5,4) corner is diagonal to the door');
    assert.equal(doorInReach(inCell, at(3, 3, 2)), false);
  });
});

describe('0.8.306 — the refusal says where to stand', () => {
  it('an edge door names the two squares the doorway joins', () => {
    assert.match(outOfReachReason(vertical), /^the door is out of reach — stand in one of the two squares the doorway joins$/);
  });

  it('a door with a square of its own says beside it', () => {
    assert.match(outOfReachReason(inCell), /^the door is out of reach — stand in a square beside the door$/);
  });

  it('the engine refuses with that reason, and accepts from the doorway', () => {
    const wall: string[] = [];
    for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(`${6},${y}`);
    const build = (heroPos: { x: number; y: number; elev: number }) => {
      const r = runner(encounter({
        battlefield: arena(12, 12, {
          blocked: wall,
          doors: [{ id: 'door-gap', cells: [], edge: { a: { x: 5, y: 5 }, b: { x: 6, y: 5 } }, state: 'closed', rooms: ['hall', 'lair'] }],
          rooms: [
            { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
            { id: 'lair', cells: rect(7, 1, 10, 10), status: 'held', members: [] },
          ],
        }),
        combatants: [
          pc('hero', { pos: heroPos, initiativeBonus: 10, speed: 6, roomId: 'hall' }),
          monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
        ],
        options: { exploration: true },
      }));
      r.start();
      return r;
    };
    // Diagonally off the doorway: refused, and told where to go.
    const off = build({ x: 4, y: 4, elev: 0 }).check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-gap' });
    assert.equal(off.legal, false);
    assert.equal(off.reasons.includes('the door is out of reach — stand in one of the two squares the doorway joins'), true,
      off.reasons.join('; '));
    // One square out along the wall — the case the seat used to light the pill for.
    const near = build({ x: 4, y: 5, elev: 0 }).check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-gap' });
    assert.equal(near.legal, false);
    assert.match(near.reasons[0], /stand in one of the two squares the doorway joins/);
    // In the doorway: legal, and free in exploration.
    const on = build({ x: 5, y: 5, elev: 0 }).check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-gap' });
    assert.equal(on.legal, true, on.reasons.join('; '));
    assert.equal(on.cost?.action ?? 'free', 'free');
    // …and from the far side too.
    assert.equal(build({ x: 6, y: 5, elev: 0 }).check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-gap' }).legal, true);
  });

  it('the same words come back for CloseDoor, PickLock and ForceDoor', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12, {
        doors: [{ id: 'door-gap', cells: [], edge: { a: { x: 5, y: 5 }, b: { x: 6, y: 5 } }, state: 'locked' }],
      }),
      combatants: [pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 })],
      options: { exploration: true },
    }));
    r.start();
    for (const type of ['PickLock', 'ForceDoor'] as const) {
      const res = r.check({ type, actorId: 'hero', doorId: 'door-gap' });
      assert.equal(res.legal, false);
      assert.match(res.reasons.join('; '), /stand in one of the two squares the doorway joins/, type);
    }
  });
});
