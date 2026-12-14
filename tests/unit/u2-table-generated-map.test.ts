/**
 * Update 2 (W1-MAP): the generated dungeon a campaign table can start on
 * (packages/client/src/proving/tableGeneratedMap.ts) — the delve's own generator, with nothing living in it.
 *
 * Run: node --import tsx --test tests/unit/u2-table-generated-map.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { GENERATED_PLACES, GENERATED_SIZES, generatedMapName, generatedTableMap } from '../../packages/client/src/proving/tableGeneratedMap.js';

const make = (place: (typeof GENERATED_PLACES)[number]['id'], size: 'small' | 'medium' | 'large' = 'small', seed = 20261111) =>
  generatedTableMap({ seed, place, size, uid: 'dm-1' });

describe('Update 2 — a generated dungeon for the table', () => {
  for (const p of GENERATED_PLACES) {
    it(`${p.label}: rooms, floor, walls and doors — and nobody in it`, () => {
      const m = make(p.id);
      assert.ok(m.rooms >= 3, `rooms ${m.rooms}`);
      assert.ok(Object.keys(m.data.tiles).length > 60, `floor squares ${Object.keys(m.data.tiles).length}`);
      assert.ok(m.data.walls.length > 10, `walls ${m.data.walls.length}`);
      assert.ok(m.data.doors.length >= 2, `doors ${m.data.doors.length}`);
      assert.deepEqual(m.data.tokens, [], 'no monsters');
      assert.deepEqual(m.data.traps, [], 'no traps');
      assert.deepEqual(m.data.objects, [], 'no props');
      assert.ok(m.data.doors.every(d => !('isTrapped' in d)), 'no trapped doors');
    });
  }

  it('every floor square is inside the grid, and no wall-mass tile is left to outshine the floor under fog', () => {
    const m = make('keep', 'medium');
    for (const [key, tile] of Object.entries(m.data.tiles)) {
      const [x, y] = key.split(',').map(Number);
      assert.ok(x >= 0 && y >= 0 && x < m.data.grid.width && y < m.data.grid.height, key);
      assert.ok(!tile.startsWith('wall:'), `${key} ${tile}`);
    }
  });

  it('the view has somewhere to go: the entrance is a floor square', () => {
    for (const p of GENERATED_PLACES) {
      const m = make(p.id);
      assert.ok(m.entrance, p.id);
      assert.ok(m.data.tiles[`${m.entrance!.x},${m.entrance!.y}`], `${p.id} entrance ${JSON.stringify(m.entrance)} is floor`);
    }
  });

  it('no squeeze cracks (a table without the delve\'s rules would find its party blocked by one)', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) assert.ok(make('cave', 'medium', seed).data.terrainMarkers.every(t => t.type !== 'squeeze'));
  });

  it('it says what it is: the name and the tag carry "generated", the DM owns it, and it opens under line-of-sight fog', () => {
    const m = make('crypt');
    assert.equal(m.data.meta.name, 'Crypt (generated)');
    assert.deepEqual(m.data.meta.tags, ['Generated']);
    assert.equal(m.data.meta.createdBy, 'dm-1');
    assert.equal(m.data.fog.mode, 'lineOfSight');
    assert.equal(generatedMapName('cave'), 'Cave (generated)');
    assert.equal(generatedTableMap({ seed: 1, place: 'cave', size: 'small', uid: 'x', name: '  The Howling Deep ' }).data.meta.name, 'The Howling Deep');
  });

  it('the same seed lays the same dungeon; another seed lays another', () => {
    const a = make('sewer', 'small', 77); const b = make('sewer', 'small', 77); const c = make('sewer', 'small', 78);
    assert.deepEqual(Object.keys(a.data.tiles).sort(), Object.keys(b.data.tiles).sort());
    assert.notDeepEqual(Object.keys(a.data.tiles).sort(), Object.keys(c.data.tiles).sort());
  });

  it('bigger sizes are bigger', () => {
    const floor = (s: 'small' | 'medium' | 'large') => Object.keys(make('crypt', s, 5).data.tiles).length;
    assert.ok(floor('small') < floor('large'), `${floor('small')} < ${floor('large')}`);
    assert.deepEqual(GENERATED_SIZES.map(s => s.id), ['small', 'medium', 'large']);
  });

  it('the map is plain data a save can take (no undefined, no functions)', () => {
    const m = make('keep');
    assert.deepEqual(JSON.parse(JSON.stringify(m.data)), m.data);
  });
});
