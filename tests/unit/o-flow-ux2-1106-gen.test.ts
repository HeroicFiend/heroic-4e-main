/**
 * 0.8.353 (lane O-FLOW-UX2, item 6): delve generator v15 — one combat room with a ledge two squares up and a fog bank
 * across it that blocks sight at the ground level only (shared/proving/ledgeRoom1106.ts, `Battlefield.fogBanks`).
 *
 *   · a v15 build is its v14 build plus the ledge room: rooms, tiles, walls, doors, tokens' squares, every other field;
 *     v14 builds carry no heights and no fog bank (v14's seeds unchanged);
 *   · the ledge is two rows along one wall, kept off door mouths; the fog bank two rows across the room's middle;
 *   · sight: on the floor the fog bank hides the far floor; from the ledge's top you see over it; from the floor you see
 *     the ledge's top over it — by the engine's own `sightToSquare`/`combatantsSee` on the converted battlefield;
 *   · the map's card for the fog bank says how high it reaches; the view carries the fog banks;
 *   · W49 is v15; W48 stays v14.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDelve, DELVE_GEN_VERSION } from '../../packages/client/src/proving/delve.ts';
import { delveSettingFor } from '../../packages/shared/src/proving/delveLayout.ts';
import { gauntletGenVersionFor } from '../../packages/shared/src/proving/runTypes.ts';
import { layLedgeRoom, ledgeFor, LEDGE_HEIGHT } from '../../packages/shared/src/proving/ledgeRoom1106.ts';
import { buildTerrain, sightToSquare, combatantsSee } from '../../packages/shared/src/combat/geometry.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import { arena, encounter, monster, pc, runner } from '../../packages/shared/tests/combat/harness.ts';
import { mapAreas } from '../../packages/client/src/components/proving/delveFlowUi.ts';

const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };
const tokenFetchers = {
  async randomMonster(level: number) {
    return { name: 'Unit Guard', level, size: 'medium', groupRole: 'standard', role: 'soldier', hp: 10 + level * 8, ac: 14 + level, fortitude: 13 + level, reflex: 12 + level, will: 12 + level, speed: 6, initiative: 0, perception: 0, powers: [] } as never;
  },
  async randomItem() { return null; },
};
const build = (seed: number, genVersion: number, fetchers: Parameters<typeof buildDelve>[0]['fetchers'] = stubFetchers) => buildDelve({
  seed, level: 4, partySize: 3, tier: 'veteran', hostUid: 'unit', name: `v15-${seed}`, fetchers, genVersion,
});
// 0.8.353 (lane O-GEN3, merged after this lane): v15 also budgets the patrols in earshot of room 1's fight
// (`patrolEarshot1106.ts`) — the patrols, the budget report and the walkers' squares/labels are that rule's, checked in
// tests/unit/o-gen3-1106.test.ts; everything else is still v14's plus the ledge.
const strip = (d: Awaited<ReturnType<typeof buildDelve>>, walkers: Set<string> = new Set()): unknown => {
  const { ledge: _l, delveGenVersion: _v, mapData, patrol: _p, patrols: _ps, patrolBudget: _pb, ...rest } = d as typeof d & { ledge?: unknown };
  const { elevations: _e, fogBanks: _f, meta: _m, tokens, ...md } = mapData as typeof mapData & { fogBanks?: unknown };
  return { ...rest, mapData: { ...md, tokens: tokens.map(t => walkers.has(t.id) ? { ...t, elevation: 0, x: 0, y: 0, patrol: null, encounterLabel: '' } : { ...t, elevation: 0 }) } };
};
const walkersOf = (...ds: Array<Awaited<ReturnType<typeof buildDelve>>>): Set<string> => new Set(ds.flatMap(d => (d.patrols ?? []).flatMap(p => p.tokenIds)));

test('v15 is the newest generator; W48 stays v14, W49 is v15', () => {
  assert.equal(DELVE_GEN_VERSION, 15);
  assert.equal(gauntletGenVersionFor('2026-W48'), 14);
  assert.equal(gauntletGenVersionFor('2026-W49'), 15);
});

test('a v15 build is its v14 build plus the ledge room; a v14 build has no heights or fog bank (40 seeds, every setting)', async () => {
  let withLedge = 0;
  const settings: Record<string, number> = {};
  for (let seed = 1; seed <= 40; seed++) {
    const d14 = await build(seed, 14, tokenFetchers);
    const d15 = await build(seed, 15, tokenFetchers);
    assert.deepEqual(d14.mapData.elevations ?? {}, {}, `seed ${seed}: v14 lays no heights`);
    assert.equal((d14.mapData as { fogBanks?: unknown }).fogBanks, undefined);
    assert.equal((d14 as { ledge?: unknown }).ledge, undefined);
    assert.deepEqual(strip(d15, walkersOf(d14, d15)), strip(d14, walkersOf(d14, d15)), `seed ${seed}: everything else is v14's`);
    if (d15.ledge) {
      withLedge++;
      settings[delveSettingFor(seed)] = (settings[delveSettingFor(seed)] ?? 0) + 1;
      const heights = Object.values(d15.mapData.elevations ?? {});
      assert.ok(heights.length >= 4 && heights.every(h => h === LEDGE_HEIGHT));
      const fog = d15.mapData.fogBanks ?? [];
      assert.equal(fog.length, 1);
      assert.deepEqual(fog[0].band, { low: 0, high: 0 });
      const room = d15.roomCells.find(r => r.id === d15.ledge!.roomId)!;
      assert.ok(d15.rooms.some(r => r.roomId === d15.ledge!.roomId), 'a combat room');
      for (const k of [...Object.keys(d15.mapData.elevations ?? {}), ...fog[0].cells]) assert.ok(room.cells.includes(k), `${k} in the room`);
      // A token standing on the ledge stands at its height.
      for (const t of d15.mapData.tokens) {
        const h = d15.mapData.elevations?.[`${t.x},${t.y}`] ?? 0;
        assert.equal(t.elevation ?? 0, h, `${t.name} at ${t.x},${t.y}`);
      }
    } else assert.equal(d15.ledge, null);
  }
  console.log(`  v15 ledge rooms: ${withLedge} of 40 seeds (${JSON.stringify(settings)})`);
  assert.ok(withLedge >= 30, `most delves have a room big enough (${withLedge}/40)`);
});

test('ledgeFor: two rows along the wall at height 2, a row of floor, two rows of fog, the rest floor; door mouths stay flat', () => {
  const cells: string[] = [];
  for (let y = 10; y < 20; y++) for (let x = 4; x < 11; x++) cells.push(`${x},${y}`);
  const l = ledgeFor({ id: 7, cells }, 'north', new Set(['7,9']))!;
  const rows = (ks: string[]): number[] => [...new Set(ks.map(k => Number(k.split(',')[1])))].sort((a, b) => a - b);
  assert.deepEqual(rows(Object.keys(l.elevations)), [10, 11]);
  assert.deepEqual(rows(l.fogBank.cells), [15, 16]);
  for (let x = 5; x <= 9; x++) for (const y of [10, 11]) assert.equal(l.elevations[`${x},${y}`], undefined, `${x},${y} in the door's mouth stays floor`);
  assert.equal(l.elevations['4,10'], 2);
  assert.equal(ledgeFor({ id: 7, cells: cells.filter(k => Number(k.split(',')[1]) < 16) }, 'north', new Set()), null, 'six rows deep: too shallow');
  assert.equal(layLedgeRoom({ seed: 1, rooms: [], doorFlanks: new Set() }), null);
});

test('sight: the fog bank hides the far floor from the floor, not from the ledge\'s top; the floor sees the ledge\'s top over it', () => {
  // A 9-wide, 12-deep room (inside a rock border): ledge rows y=1–2, floor 3–5, fog 6–7, floor 8–10.
  const cells: string[] = [];
  for (let y = 1; y <= 10; y++) for (let x = 1; x <= 9; x++) cells.push(`${x},${y}`);
  const l = ledgeFor({ id: 1, cells }, 'north', new Set())!;
  const bf = arena(11, 12, { elevation: l.elevations, fogBanks: [l.fogBank] });
  const t = buildTerrain(bf);
  const floorViewer = { id: 'a', pos: { x: 5, y: 10, elev: 0 }, sizeCells: 1, altitude: 0 };
  const ledgeViewer = { id: 'b', pos: { x: 5, y: 1, elev: 2 }, sizeCells: 1, altitude: 0 };
  assert.equal(sightToSquare(t, floorViewer, { x: 5, y: 4 }, 0), false, 'the floor beyond the fog: hidden');
  assert.equal(sightToSquare(t, floorViewer, { x: 5, y: 2 }, 2), true, 'the ledge\'s top: seen over the fog');
  assert.equal(sightToSquare(t, ledgeViewer, { x: 5, y: 10 }, 0), true, 'from the ledge: the far floor, over the fog');
  // Without the band the same bank hides the far floor from the ledge as well.
  const flat = buildTerrain(arena(11, 12, { elevation: l.elevations, fogBanks: [{ cells: l.fogBank.cells }] }));
  assert.equal(sightToSquare(flat, ledgeViewer, { x: 5, y: 10 }, 0), false);
  // Creatures: a guard on the ledge and a hero on the far floor see each other; two on the floor either side do not.
  const r = runner(encounter({ battlefield: bf, combatants: [
    pc('hero', { pos: { x: 5, y: 10, elev: 0 } }),
    monster('up', { pos: { x: 3, y: 1, elev: 2 } }),
    monster('low', { pos: { x: 6, y: 4, elev: 0 } }),
  ] }));
  const tt = buildTerrain(r.state.battlefield);
  assert.equal(combatantsSee(tt, r.at('hero'), r.at('up')), true);
  assert.equal(combatantsSee(tt, r.at('hero'), r.at('low')), false);
});

test('the view carries the fog banks; the map\'s card says how high one reaches', () => {
  const r = runner(encounter({ battlefield: arena(10, 10, { fogBanks: [{ cells: ['4,4', '5,4'], band: { low: 0, high: 0 } }], elevation: { '2,2': 2 } }), combatants: [
    pc('hero', { pos: { x: 2, y: 7, elev: 0 } }),
  ] }));
  const v = view(r.state, 'party');
  assert.deepEqual(v.battlefield.fogBanks, [{ cells: ['4,4', '5,4'], band: { low: 0, high: 0 } }]);
  const areas = mapAreas(v);
  const fog = areas.find(a => a.id.startsWith('fog:'));
  assert.ok(fog, 'a card for the fog bank');
  assert.equal(fog!.title, 'Fog bank');
  assert.match(fog!.detail, /Blocks sight at ground level only — from a ledge or flying higher you see over it/);
  assert.deepEqual(fog!.cells, [{ x: 4, y: 4 }, { x: 5, y: 4 }]);
});

test('source pins: the delve passes the fog banks to the engine at Start; the ledge is laid last from its own stream', () => {
  const run = readFileSync(new URL('../../packages/client/src/composables/useDelveRun.ts', import.meta.url), 'utf8');
  assert.match(run, /\.\.\.\(md\.fogBanks\?\.length \? \{ fogBanks: md\.fogBanks \} : \{\}\)/);
  const gen = readFileSync(new URL('../../packages/shared/src/proving/ledgeRoom1106.ts', import.meta.url), 'utf8');
  assert.match(gen, /mulberry32\(seedFrom\(i\.seed, 'ledge'\)\)/);
});
