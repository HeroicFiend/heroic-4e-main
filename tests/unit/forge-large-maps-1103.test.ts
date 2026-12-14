/**
 * 0.8.348 (lane G-GEN) — Dungeon Forge large maps: "lots of empty rooms … content outside boundaries"
 * (j0yHpEN01OtrgrKGPOpD; no seed given).
 *
 * The sweep this file keeps a sample of (500 seeds × built and cavern × size large, offline fetchers, furnish full,
 * empty and sparse): before the fix 5,998 of 12,984 non-entrance rooms had no monster, no chest and no trap; nothing
 * the composer or the populator laid — tiles, walls, labels, traps, props, chests, tokens, terrain markers — was ever
 * outside the grid. With `fillEveryRoom` (the Map Editor's forge sets it) every non-entrance room gets a light garrison,
 * a trap or a small cache: 0 empty rooms on the same sweep. The delve does not set it, and its layouts are pinned
 * elsewhere (delve-gen-v11/v12 tests).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateDungeon } from '../../packages/client/src/engine/dungeonGen.js';
import { composeDungeon, populateDungeon, type ForgeOptions, type ComposedDungeon } from '../../packages/client/src/engine/dungeonComposer.js';
import type { MapToken } from '../../packages/client/src/engine/types.js';

const OFFLINE = { randomMonster: async () => null, randomItem: async () => null };
const SEEDS = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377, 499];

function offGrid(c: ComposedDungeon, tokens: MapToken[], cs: number): string[] {
  const W = c.gridWidth, H = c.gridHeight;
  const bad: string[] = [];
  const cell = (what: string, x: number, y: number, w = 1, h = 1): void => { if (x < 0 || y < 0 || x + w > W || y + h > H) bad.push(`${what} ${x},${y}`); };
  for (const k of Object.keys(c.tiles)) { const [x, y] = k.split(',').map(Number); cell('tile', x, y); }
  for (const w of c.walls) if ([w.x1, w.x2].some(v => v < 0 || v > W * cs) || [w.y1, w.y2].some(v => v < 0 || v > H * cs)) bad.push(`wall ${w.id}`);
  for (const l of c.labels) if (l.x < 0 || l.y < 0 || l.x > W * cs || l.y > H * cs) bad.push(`label ${l.text}`);
  for (const t of c.traps) cell('trap', t.x, t.y, t.w, t.h);
  for (const p of c.propPlans) cell('prop', p.cx, p.cy, p.sizeCells, p.sizeCells);
  for (const ch of c.chests) cell('chest', ch.cx, ch.cy);
  for (const m of c.terrainMarkers) { const [x, y] = m.cell.split(',').map(Number); cell('marker', x, y); }
  for (const t of tokens) cell(`token ${t.name}`, t.x, t.y);
  return bad;
}

function emptyRooms(c: ComposedDungeon, tokens: MapToken[]): number[] {
  return c.plan.rooms.filter(r => {
    if (r.kind === 'entrance') return false;
    const cells = new Set(r.cells);
    return !tokens.some(t => cells.has(`${t.x},${t.y}`)) && !c.chests.some(ch => cells.has(`${ch.cx},${ch.cy}`))
      && !c.traps.some(t => cells.has(`${t.x},${t.y}`));
  }).map(r => r.id);
}

for (const style of ['built', 'cavern'] as const) {
  test(`large ${style} forge maps: nothing off the grid, and with fillEveryRoom no room left empty`, async () => {
    let emptyBefore = 0, rooms = 0;
    for (const seed of SEEDS) {
      for (const furnish of ['full', 'empty'] as const) {
        const plan = generateDungeon({ seed, size: 'large', style });
        const base: ForgeOptions = { themeId: style === 'cavern' ? 'cave' : 'crypt', furnish, partyLevel: 5, partySize: 5, difficulty: 'standard', cellSize: 64 };
        const before = composeDungeon(plan, base);
        const popBefore = await populateDungeon(before, base, OFFLINE);
        emptyBefore += emptyRooms(before, popBefore.tokens).length;
        rooms += plan.rooms.length - 1;
        const opts = { ...base, fillEveryRoom: true };
        const c = composeDungeon(plan, opts);
        const pop = await populateDungeon(c, opts, OFFLINE);
        assert.deepEqual(offGrid(c, pop.tokens, 64), [], `${style} seed ${seed} ${furnish}: off the grid`);
        assert.deepEqual(emptyRooms(c, pop.tokens), [], `${style} seed ${seed} ${furnish}: rooms with nothing in them`);
        // The option only ADDS: everything the composer laid without it is still there, in the same order.
        assert.deepEqual(c.encounterSlots.slice(0, before.encounterSlots.length), before.encounterSlots);
        assert.deepEqual(c.traps.slice(0, before.traps.length), before.traps);
        assert.deepEqual(c.chests.slice(0, before.chests.length), before.chests);
        assert.deepEqual(c.walls, before.walls);
        assert.deepEqual(c.propPlans, before.propPlans);
      }
    }
    assert.ok(emptyBefore > rooms * 0.2, `without the option, large maps leave rooms empty (${emptyBefore}/${rooms}) — the report's shape`);
  });
}

// ── What the reporter saw in the editor (the headless probe of 2026-11-03, a large forge after another map) ─────
// 1. The forged monsters were invisible: the editor drew tokens as a PLAYER would (rebuildTokens' isDMView defaulted to
//    false) and the forge stamps every monster hidden — the rooms looked empty. 2. The open map's tokens survived the
//    forge (clearAll keeps tokens) and floated in the rock, or past the edge of a smaller grid. 3. The fog was emptied
//    and only the strip the old map did not cover was revealed.
import { readFileSync } from 'node:fs';
const page = readFileSync(new URL('../../packages/client/src/pages/MapEditorPage.vue', import.meta.url), 'utf8');

test('the Map Editor draws hidden tokens for its DM view — the forged garrisons are seen by the map\'s author', () => {
  const calls = page.match(/rebuildTokens\(store\.tokensOnActiveFloor\(\)[^;\n]*/g) ?? [];
  assert.ok(calls.length >= 2, 'the editor rebuilds its tokens');
  for (const c of calls) assert.match(c, /^rebuildTokens\(store\.tokensOnActiveFloor\(\), store\.isDMView\)/, `every editor token rebuild passes the DM view: ${c}`);
  assert.match(page, /\[\(\) => store\.tokens, \(\) => store\.isDMView\]/, 'and the DM / Player toggle redraws them');
});

test('a forge replaces the open map whole: its tokens go, and the new grid is fully revealed', () => {
  const at = page.indexOf('store.clearAll();');
  assert.ok(at > 0);
  const block = page.slice(at, at + 1600);
  assert.match(block, /store\.tokens = \[\];/);
  assert.match(block, /store\.gridHeight = composed\.gridHeight;[\s\S]*store\.revealAll\(\);/);
  assert.match(page, /fillEveryRoom: true/);
});
