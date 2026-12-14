/**
 * 0.8.317 round 2 (lane G review) — two engine rules the double door made common.
 *
 * 1. A creature's space is one open space. `canOccupy` (the end of a move, a teleport, a placement) and
 *    `canPassThrough` (every square mid-path) refuse a footprint with a wall segment or a closed door's edge running
 *    BETWEEN two of its own squares. Before, a Large creature standing in an open two-square doorway could step
 *    along the wall line with half its body on each side of the wall (review repro: v11 manor seed 3, L5, party 4,
 *    veteran, door d-3-1v; 108 or more of 249 double doors in manor and cave seeds 1–60).
 *    And a door does not close through a creature: CloseDoor is refused, naming it, while a creature's space holds
 *    both squares of one of the door's edges (or a square a cell-door occupies).
 *
 * 2. A push, pull or slide obeys `checkStep`'s wall rule on every square it moves (`forcedStepOk`): it stops at a
 *    plain wall segment and at a closed door, single or double, and it does not cut a wall's corner. Before, the
 *    forced step only asked `canOccupy`, so a push crossed segment walls and closed doors (pre-existing; v11's
 *    double doors made it common).
 *
 * Run: npx tsx --test packages/shared/tests/combat/footprint-walls-forced-0924.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildTerrain, canOccupy, doorStraddledBy, forcedStepOk, wallThroughFootprint } from '../../src/combat/geometry.js';
import { arena, encounter, evs, monster, pc, power, rect, runner } from './harness.js';
import type { Battlefield, DoorDef, WallSegment } from '../../src/combat/index.js';

type Cell = { x: number; y: number };
const c = (x: number, y: number): Cell => ({ x, y });
const LEAF_A = { a: c(5, 5), b: c(6, 5) };
const LEAF_B = { a: c(5, 6), b: c(6, 6) };

/** Hall (x 1..5) | lair (x 6..10): an edge wall between them the whole height, bar the doorway rows. */
function field(state: DoorDef['state'], door: 'double' | 'single' | 'none' = 'double'): Battlefield {
  const rows = door === 'double' ? [5, 6] : door === 'single' ? [5] : [];
  const walls: WallSegment[] = [];
  for (let y = 0; y < 12; y++) if (!rows.includes(y)) walls.push({ a: c(5, y), b: c(6, y) });
  const doors: DoorDef[] = door === 'double'
    ? [{ id: 'dd', cells: [], edge: LEAF_A, edges: [LEAF_A, LEAF_B], state, lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] }]
    : door === 'single' ? [{ id: 'dd', cells: [], edge: LEAF_A, state, lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] }] : [];
  return arena(12, 12, {
    walls,
    doors,
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(6, 1, 10, 10), status: 'cleared', members: [] },
    ],
  });
}

const shove = (move: 'push' | 'pull' | 'slide', squares = 2) => power({
  id: `pw-${move}`, name: `Shove ${move}`, keywords: ['martial'],
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 60, kind: 'melee' },
  hit: [{ kind: 'forcedMove', move, squares, who: 'target' }],
});

function fight(bf: Battlefield, hero: Cell, foe: Cell, foeOver: Parameters<typeof monster>[1] = {}, heroPowers = [shove('push')]) {
  const r = runner(encounter({
    battlefield: bf,
    combatants: [
      pc('hero', { pos: { ...hero, elev: 0 }, initiativeBonus: 40, powers: heroPowers }),
      monster('orc', { pos: { ...foe, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200, ...foeOver }),
    ],
  }));
  r.start();
  return r;
}
const at = (r: ReturnType<typeof fight>, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });

describe('1 — a creature\'s space has no wall through it', () => {
  it('wallThroughFootprint sees a plain wall, a closed door and nothing across an open door', () => {
    assert.equal(wallThroughFootprint(buildTerrain(field('open')), c(5, 3), 2), true, 'the plain wall at rows 3–4');
    assert.equal(wallThroughFootprint(buildTerrain(field('closed')), c(5, 5), 2), true, 'a closed double door');
    assert.equal(wallThroughFootprint(buildTerrain(field('open')), c(5, 5), 2), false, 'an open double door: one space');
    assert.equal(wallThroughFootprint(buildTerrain(field('open')), c(5, 5), 1), false, 'a 1×1 footprint has no inside edge');
  });

  it('a Large creature walks straight through an open double doorway', () => {
    const r = fight(field('open'), c(1, 1), c(3, 5), { size: 'large', speed: 6 });
    r.endTurn();
    const mv = r.tryDo({ type: 'Move', actorId: 'orc', path: [c(4, 5), c(5, 5), c(6, 5), c(7, 5)], mode: 'walk' });
    assert.equal(mv.legality.legal, true, mv.legality.reasons.join('; '));
    assert.deepEqual(at(r, 'orc'), { x: 7, y: 5 });
  });

  it('…but may not end a move, or pass mid-path, with the wall line through its space', () => {
    const r = fight(field('open'), c(1, 1), c(5, 5), { size: 'large', speed: 6 });
    r.endTurn();
    // In the doorway its space is one open space; one step north along the wall line is not.
    const end = r.check({ type: 'Move', actorId: 'orc', path: [c(5, 4)], mode: 'walk' });
    assert.equal(end.legal, false);
    assert.match(end.reasons.join('; '), /a wall or a closed door runs through that space/);
    const through = r.check({ type: 'Move', actorId: 'orc', path: [c(5, 4), c(5, 3), c(4, 2)], mode: 'walk' });
    assert.equal(through.legal, false, 'mid-path too');
    assert.match(through.reasons.join('; '), /a wall or a closed door runs through that space/);
  });

  it('canOccupy names the reason; a Medium creature beside the same wall is unaffected', () => {
    const r = fight(field('open'), c(1, 1), c(5, 3), {});
    const t = buildTerrain(r.state.battlefield);
    const large = { ...r.at('orc'), sizeCells: 2 };
    assert.deepEqual(canOccupy(r.state, t, large, c(5, 2)), { ok: false, reason: 'a wall or a closed door runs through that space' });
    assert.deepEqual(canOccupy(r.state, t, r.at('orc'), c(5, 2)), { ok: true });
  });

  it('a door does not close through a creature: CloseDoor names it, and closes once it steps out', () => {
    const r = fight(field('open'), c(1, 1), c(5, 5), { size: 'large', speed: 6 });
    r.endTurn();
    assert.equal(doorStraddledBy(r.state, r.state.battlefield.doors[0])?.id, 'orc');
    const refused = r.check({ type: 'CloseDoor', actorId: 'orc', doorId: 'dd' });
    assert.equal(refused.legal, false);
    assert.ok(refused.reasons.includes('the door cannot close: orc is standing in the doorway'), refused.reasons.join('; '));
    // One square east — both of its squares on one side of the double doorway, its west column still in reach.
    r.do({ type: 'Move', actorId: 'orc', path: [c(6, 5)], mode: 'walk' });
    assert.equal(doorStraddledBy(r.state, r.state.battlefield.doors[0]), null);
    const events = r.do({ type: 'CloseDoor', actorId: 'orc', doorId: 'dd' });
    assert.equal(evs(events, 'DoorClosed').length, 1);
  });

  it('a Medium creature in a doorway square does not hold an edge door open', () => {
    const r = fight(field('open'), c(5, 5), c(9, 9));
    assert.equal(doorStraddledBy(r.state, r.state.battlefield.doors[0]), null);
    assert.equal(r.check({ type: 'CloseDoor', actorId: 'hero', doorId: 'dd' }).legal, true);
  });

  it('a creature standing IN a cell door keeps it from closing', () => {
    const wall: string[] = [];
    for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(`6,${y}`);
    const bf = arena(12, 12, { blocked: wall, doors: [{ id: 'cd', cells: [c(6, 5)], state: 'open' }] });
    const r = runner(encounter({ battlefield: bf, combatants: [pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10 }), monster('orc', { pos: { x: 10, y: 10, elev: 0 } })] }));
    r.start();
    const res = r.check({ type: 'CloseDoor', actorId: 'hero', doorId: 'cd' });
    assert.equal(res.legal, false);
    assert.ok(res.reasons.includes('the door cannot close: hero is standing in the doorway'), res.reasons.join('; '));
  });
});

describe('2 — a push, pull or slide stops at the wall', () => {
  it('a push stops at a plain wall segment', () => {
    const r = fight(field('open', 'none'), c(4, 8), c(5, 8));
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-push', targetIds: ['orc'] });
    assert.deepEqual(at(r, 'orc'), { x: 5, y: 8 }, 'the wall between (5,8) and (6,8) holds');
  });

  it('a push stops at a CLOSED single door, and goes through it open', () => {
    const shut = fight(field('closed', 'single'), c(4, 5), c(5, 5));
    shut.d20(19);
    shut.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-push', targetIds: ['orc'] });
    assert.deepEqual(at(shut, 'orc'), { x: 5, y: 5 });
    const open = fight(field('open', 'single'), c(4, 5), c(5, 5));
    open.d20(19);
    open.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-push', targetIds: ['orc'] });
    assert.deepEqual(at(open, 'orc'), { x: 7, y: 5 });
  });

  it('a push stops at a CLOSED double door (either leaf), and goes through it open', () => {
    for (const row of [5, 6]) {
      const shut = fight(field('closed'), c(4, row), c(5, row));
      shut.d20(19);
      shut.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-push', targetIds: ['orc'] });
      assert.deepEqual(at(shut, 'orc'), { x: 5, y: row }, `leaf at row ${row}`);
      const open = fight(field('open'), c(4, row), c(5, row));
      open.d20(19);
      open.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-push', targetIds: ['orc'] });
      assert.deepEqual(at(open, 'orc'), { x: 7, y: row }, `leaf at row ${row}, open`);
    }
  });

  it('a pull stops at a closed door too', () => {
    // Hero east of the door pulls the orc from the far side: the step toward the hero crosses the closed door.
    const r = fight(field('closed', 'single'), c(7, 5), c(4, 5), {}, [power({
      id: 'pw-pull', name: 'Yank', keywords: ['arcane', 'implement'],
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 60, kind: 'ranged' },
      hit: [{ kind: 'forcedMove', move: 'pull', squares: 3, who: 'target' }],
    })]);
    // (The closed door blocks sight as well; the hero sees and pulls through an OPEN door, then it is shut.)
    r.state.battlefield.doors[0].state = 'open';
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-pull', targetIds: ['orc'] });
    assert.deepEqual(at(r, 'orc'), { x: 6, y: 5 }, 'open: pulled through the doorway to the hero');
    const t = buildTerrain(field('closed', 'single'));
    const orc = r.at('orc');
    assert.equal(forcedStepOk(r.state, t, { ...orc, pos: { x: 5, y: 5, elev: 0 } }, c(5, 5), c(6, 5)), false, 'shut: the step across is refused');
  });

  it('a seat choosing a slide is never offered a square past a wall or a closed door', () => {
    for (const [bf, label] of [[field('open', 'none'), 'plain wall'], [field('closed'), 'closed double door'], [field('closed', 'single'), 'closed single door']] as const) {
      const r = runner(encounter({
        battlefield: bf,
        combatants: [
          pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 40, powers: [shove('slide', 3)] }),
          monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
        ],
        options: { autoPlayerReactions: false },
      }));
      r.start();
      r.d20(19);
      r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-slide', targetIds: ['orc'] });
      const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination') as { candidates: Cell[] } | undefined;
      assert.ok(d && d.candidates.length > 0, `${label}: the seat is offered squares`);
      assert.deepEqual(d.candidates.filter(q => q.x >= 6), [], `${label}: nothing on the far side`);
    }
  });

  it('a forced step cannot cut the corner of a wall', () => {
    const r = fight(field('open', 'none'), c(3, 3), c(5, 4));
    const t = buildTerrain(r.state.battlefield);
    assert.equal(forcedStepOk(r.state, t, r.at('orc'), c(5, 4), c(6, 5)), false, 'diagonally through the wall line');
    assert.equal(forcedStepOk(r.state, t, r.at('orc'), c(5, 4), c(4, 5)), true, 'along its own side');
  });

  it('a phasing target is carried across a segment wall, as its own walk would be', () => {
    const r = fight(field('open', 'none'), c(4, 8), c(5, 8), { passives: { traits: ['phasing'] } } as Parameters<typeof monster>[1]);
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-push', targetIds: ['orc'] });
    assert.deepEqual(at(r, 'orc'), { x: 7, y: 8 });
  });
});
