/**
 * Delve generator — turret traps (Session F, POLISH-PLAN §3, lane E).
 *
 * Adventurer meets none; Veteran gets one in the finale; Legend gets one
 * in the finale and one in the side chamber. A turret is a TOKEN (the
 * Ward-stone pattern) so the map renders it and the party can tap it, it
 * never stands on a feature, a monster or a doorway, it is never part of
 * a room's tokenIds (a room clears on its monsters alone), and the same
 * seed always puts it in the same square.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDelve, DELVE_GEN_VERSION } from '../../packages/client/src/proving/delve.ts';
import { TURRET_TOKEN_LABEL } from '../../packages/client/src/proving/traps.ts';
import type { ProvingTier } from '../../packages/client/src/proving/tiers.ts';

const stubFetchers = {
  async randomMonster() { return null; },   // → the seeded quick-monster fallback
  async randomItem() { return null; },
};

const build = (tier: ProvingTier, seed: number, level = 3, partySize = 4) =>
  buildDelve({ seed, level, partySize, tier, hostUid: 'unit', name: `unit-${tier}-${seed}`, fetchers: stubFetchers });

const turretTokens = (delve: Awaited<ReturnType<typeof build>>) =>
  delve.mapData.tokens.filter(t => t.encounterLabel === TURRET_TOKEN_LABEL);

test('the generator version was bumped for the new layout', () => {
  assert.ok(DELVE_GEN_VERSION >= 6, `generator version ${DELVE_GEN_VERSION}`);
});

test('adventurer delves never field a turret', async () => {
  for (const seed of [11, 202, 3003]) {
    const delve = await build('adventurer', seed);
    assert.equal(delve.turrets.length, 0, `seed ${seed}`);
    assert.equal(turretTokens(delve).length, 0, `seed ${seed}`);
  }
});

test('a veteran delve fields exactly one turret, in the finale room', async () => {
  for (const seed of [11, 202, 3003]) {
    const delve = await build('veteran', seed);
    assert.equal(delve.turrets.length, 1, `seed ${seed}`);
    const finaleRoomId = delve.rooms[2].roomId;
    assert.equal(delve.turrets[0].roomId, finaleRoomId, `seed ${seed}: the turret guards the finale`);
    assert.equal(turretTokens(delve).length, 1);
  }
});

test('a legend delve fields one in the finale and one in the side chamber', async () => {
  // The side chamber's turret is best effort: a chamber with no square
  // two clear of its own doors gets none. Every finale gets one.
  let sawBoth = 0;
  for (const seed of [11, 202, 3003, 40004]) {
    const delve = await build('legend', seed);
    const finaleRoomId = delve.rooms[2].roomId;
    assert.ok(delve.turrets.length >= 1, `seed ${seed}: at least the finale turret`);
    assert.ok(delve.turrets.length <= 2, `seed ${seed}: never more than two`);
    assert.equal(delve.turrets[0].roomId, finaleRoomId, `seed ${seed}`);
    if (delve.turrets.length === 2) {
      assert.ok(delve.side, `seed ${seed}: the second turret needs a side chamber`);
      assert.equal(delve.turrets[1].roomId, delve.side?.roomId, `seed ${seed}`);
      // Two turrets are never the same machine twice.
      assert.notEqual(delve.turrets[0].name, delve.turrets[1].name);
      sawBoth++;
    }
    assert.equal(turretTokens(delve).length, delve.turrets.length);
  }
  assert.ok(sawBoth > 0, 'legend delves do field the side-chamber turret');
});

test('a turret token carries its whole statblock and no monster data', async () => {
  const delve = await build('veteran', 202, 5);
  const tok = turretTokens(delve)[0];
  assert.ok(tok, 'a turret token exists');
  assert.equal(tok.monsterData ?? null, null, 'never a monster token');
  assert.ok(tok.trapData, 'the payload rides in trapData');
  const p = JSON.parse(tok.trapData as string);
  assert.equal(p.turret, true);
  assert.equal(p.level, 5);
  assert.equal(p.hp, 15 + 5 * 5);
  assert.deepEqual(p.defenses, { ac: 19, fort: 17, ref: 15, will: 30 });
  assert.equal(p.initiativeBonus, 2 + 2);
  assert.equal(p.disarmDc, 12 + 2);
  assert.equal(p.attackBonus, p.defense === 'AC' ? 10 : 8);
  assert.equal(tok.currentHp, p.hp);
  assert.equal(tok.maxHp, p.hp);
  assert.equal(tok.id, `proving-turret-${202}-0`);
});

test('a turret never stands on a feature, a monster, a hazard or a doorway', async () => {
  for (const tier of ['veteran', 'legend'] as ProvingTier[]) {
    for (const seed of [11, 202, 3003, 40004]) {
      const delve = await build(tier, seed);
      const md = delve.mapData;
      const floor = (k: string): boolean => !!md.tiles[k] && !md.tiles[k].startsWith('wall:');
      const markers = new Set((md.terrainMarkers ?? []).map(m => m.cell));
      const trapCells = new Set(md.traps.map(t => `${t.x},${t.y}`));
      const doorCells = new Set<string>();
      for (const d of md.doors) {
        const w = md.walls.find(x => x.id === d.wallId);
        if (!w) continue;
        const mx = w.x1 + (w.x2 - w.x1) * d.position;
        const my = w.y1 + (w.y2 - w.y1) * d.position;
        const horiz = Math.abs(w.y2 - w.y1) < Math.abs(w.x2 - w.x1);
        const flanks = horiz
          ? [{ x: Math.floor(mx / 64), y: Math.round(my / 64) - 1 }, { x: Math.floor(mx / 64), y: Math.round(my / 64) }]
          : [{ x: Math.round(mx / 64) - 1, y: Math.floor(my / 64) }, { x: Math.round(mx / 64), y: Math.floor(my / 64) }];
        for (const f of flanks) doorCells.add(`${f.x},${f.y}`);
      }
      for (const t of turretTokens(delve)) {
        const k = `${t.x},${t.y}`;
        const tag = `${tier} seed ${seed} at ${k}`;
        assert.ok(floor(k), `${tag}: on real floor`);
        assert.ok(!markers.has(k), `${tag}: no terrain marker under it`);
        assert.ok(!trapCells.has(k), `${tag}: no pressure plate under it`);
        assert.equal(md.tokens.filter(x => `${x.x},${x.y}` === k).length, 1, `${tag}: nothing shares its square`);
        for (const dc of doorCells) {
          const [dx, dy] = dc.split(',').map(Number);
          assert.ok(Math.max(Math.abs(dx - t.x), Math.abs(dy - t.y)) >= 2, `${tag}: two squares clear of every door flank`);
        }
      }
    }
  }
});

test('a turret is never a room member: the room still clears on its monsters', async () => {
  const delve = await build('legend', 202);
  const ids = new Set(turretTokens(delve).map(t => t.id));
  for (const room of delve.rooms) {
    for (const id of room.tokenIds) assert.ok(!ids.has(id), `room ${room.label} lists a turret`);
  }
  for (const id of delve.side?.tokenIds ?? []) assert.ok(!ids.has(id), 'the side chamber lists a turret');
});

test('the same seed always puts the turret in the same square', async () => {
  for (const tier of ['veteran', 'legend'] as ProvingTier[]) {
    const a = await build(tier, 3003);
    const b = await build(tier, 3003);
    assert.deepEqual(
      turretTokens(a).map(t => `${t.name}@${t.x},${t.y}#${t.trapData}`),
      turretTokens(b).map(t => `${t.name}@${t.x},${t.y}#${t.trapData}`),
    );
    const c = await build(tier, 40004);
    assert.notDeepEqual(
      turretTokens(a).map(t => `${t.x},${t.y}`),
      turretTokens(c).map(t => `${t.x},${t.y}`),
      'a different seed is a different dungeon',
    );
  }
});
