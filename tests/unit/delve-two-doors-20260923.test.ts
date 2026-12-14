/**
 * Two doors in reach — each gets its own verbs (0.8.317).
 *
 * ZnnnCBkFOOjJwfbNAOUf + quf5LHPZo9uttOvfWkoI (seed 1197831994, gen v10,
 * adventurer L3, party 1): "a locked door but no pick the lock or force the door option … it happened in a one
 * square room between two doors. It gives me the close door option for the door I entered through."
 *
 * The actor panel took `doors.find(inReach)` — the first door in reach — and offered only its verb. The seed's
 * own layout has one-square corridors with a door on each side; standing there, the open door behind won.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDelve } from '../../packages/client/src/proving/delve.ts';
import { mapToBattlefield } from '../../packages/shared/src/proving/mapToEncounter.ts';
import { doorInReach } from '../../packages/shared/src/combat/engine/commands.ts';
import { doorControls, doorBearing } from '../../packages/client/src/components/proving/engineUi.ts';
import type { DoorDef } from '../../packages/shared/src/combat/types.ts';

const stubFetchers = {
  async randomMonster() { return null; },
  async randomItem() { return null; },
};

test('the reported seed lays squares that reach two doors, and every one of them offers both doors', async () => {
  const delve = await buildDelve({ seed: 1197831994, level: 3, partySize: 1, tier: 'adventurer', hostUid: 'unit', name: 'two-doors', fetchers: stubFetchers, genVersion: 10 });
  const md = delve.mapData;
  const { battlefield } = mapToBattlefield({
    width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
    tiles: md.tiles, walls: md.walls, doors: md.doors,
    terrainMarkers: md.terrainMarkers, traps: [], tokens: [],
    rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
  });
  // Every floor square that reaches two or more doors.
  const squares = new Map<string, DoorDef[]>();
  for (let y = 0; y < battlefield.height; y++) for (let x = 0; x < battlefield.width; x++) {
    const me = { pos: { x, y }, sizeCells: 1 };
    const near = battlefield.doors.filter(d => doorInReach(d, me));
    if (near.length > 1) squares.set(`${x},${y}`, near);
  }
  assert.ok(squares.size > 0, 'the seed has a square between two doors');
  // The live run's engine state has Grunk at (11,25): door 5r (open, behind him) and 5t (locked, ahead).
  const reported = squares.get('11,25')!;
  assert.deepEqual(reported.map(d => d.id).sort(), ['d-jt5p2y-5r', 'd-jt5p2y-5t']);
  assert.equal(reported.find(d => d.id === 'd-jt5p2y-5t')!.state, 'locked');
  for (const [key, near] of squares) {
    const [x, y] = key.split(',').map(Number);
    const me = { pos: { x, y }, sizeCells: 1 };
    // The reported shape: the door behind open, the one ahead locked.
    const staged = near.map((d, i) => ({ ...d, state: i === 0 ? 'open' as const : 'locked' as const }));
    const got = doorControls(staged, me, d => doorInReach(d as DoorDef, me));
    for (const d of staged) {
      const kinds = got.filter(c => c.doorId === d.id).map(c => c.kind);
      assert.deepEqual(kinds, d.state === 'open' ? ['closeDoor'] : ['pickLock', 'forceDoor'], `${key} door ${d.id}`);
    }
    // Two doors → each label says which way it lies, and no two labels read the same.
    const labels = got.map(c => c.label);
    assert.equal(new Set(labels).size, labels.length, `${key}: ${labels.join(' / ')}`);
  }
});

test('one door in reach keeps the plain labels and the DCs', () => {
  const me = { pos: { x: 2, y: 2 }, sizeCells: 1 };
  const door = { id: 'd1', state: 'locked', cells: [], edge: { a: { x: 2, y: 2 }, b: { x: 2, y: 3 } }, lockDc: 17, forceDc: 22 };
  const got = doorControls([door], me, () => true);
  assert.deepEqual(got.map(c => [c.kind, c.label, c.command, c.hint]), [
    ['pickLock', 'Pick the lock', 'PickLock', 'Thievery vs DC 17.'],
    ['forceDoor', 'Force the door', 'ForceDoor', 'Athletics vs DC 22.'],
  ]);
});

test('a door out of reach offers nothing', () => {
  const me = { pos: { x: 0, y: 0 }, sizeCells: 1 };
  const door = { id: 'd1', state: 'closed', cells: [], edge: { a: { x: 5, y: 5 }, b: { x: 5, y: 6 } } };
  assert.deepEqual(doorControls([door], me, () => false), []);
});

test('the bearing names the side of the square the door stands on', () => {
  const me = { pos: { x: 4, y: 4 }, sizeCells: 1 };
  const edge = (bx: number, by: number) => ({ id: 'e', state: 'closed', cells: [], edge: { a: { x: 4, y: 4 }, b: { x: bx, y: by } } });
  assert.equal(doorBearing(edge(4, 3), me), 'north');
  assert.equal(doorBearing(edge(4, 5), me), 'south');
  assert.equal(doorBearing(edge(3, 4), me), 'west');
  assert.equal(doorBearing(edge(5, 4), me), 'east');
  const labels = doorControls([{ ...edge(4, 3), id: 'n' }, { ...edge(4, 5), id: 's', state: 'locked' }], me, () => true).map(c => c.label);
  assert.deepEqual(labels, ['Open the door (north)', 'Pick the lock (south)', 'Force the door (south)']);
});

test('a Large hero with two doors on the same side gets two different labels', () => {
  const me = { pos: { x: 4, y: 4 }, sizeCells: 2 };
  const door = (id: string, ax: number) => ({ id, state: 'closed', cells: [], edge: { a: { x: ax, y: 3 }, b: { x: ax, y: 4 } } });
  const labels = doorControls([door('w', 4), door('e', 5)], me, () => true).map(c => c.label);
  assert.deepEqual(labels, ['Open the door (north-west)', 'Open the door (north-east)']);
});

test('doors that still read alike on both axes are numbered', () => {
  const me = { pos: { x: 4, y: 4 }, sizeCells: 1 };
  const d = (id: string) => ({ id, state: 'open', cells: [], edge: { a: { x: 4, y: 4 }, b: { x: 4, y: 3 } } });
  const labels = doorControls([d('a'), d('b')], me, () => true).map(c => c.label);
  assert.deepEqual(labels, ['Close the door (north 1)', 'Close the door (north 2)']);
});
