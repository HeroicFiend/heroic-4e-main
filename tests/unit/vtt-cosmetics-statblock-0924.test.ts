/**
 * Three small things owed by earlier releases (0.8.317 round 2):
 *
 *   • VTT: the grid's lines were drawn ABOVE the fog, so they crossed the black of squares nobody has seen.
 *   • VTT: a dragged token pushed into a wall stepped back and forward. The pointer wobbling across the wall
 *     line flipped between a reachable square (the sprite went there) and the one past the wall, where the
 *     sprite fell back to the last square on the straight line from the ORIGIN — often a square further back.
 *   • MonsterStatBlock printed the bare ability modifier ("Str 21 (+5)"); the book prints modifier + half level
 *     ("Str 21 (+9)" on the level 8 Ogre Savage, from the compendium's own entry).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reachableFrom, lastReachableSquare } from '../../packages/client/src/engine/dragReach.js';
import { abilityMod, statblockAbilityMod } from '../../packages/client/src/engine/monsterMath.js';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ── the grid under the fog ──

test('the grid layer is added below the fog layer', () => {
  const src = read('../../packages/client/src/engine/MapEditorEngine.ts');
  const list = src.slice(src.indexOf('this.viewport.addChild('), src.indexOf(');', src.indexOf('this.viewport.addChild(')));
  const grid = list.indexOf('this.gridLayer');
  const fog = list.indexOf('this.fogLayer');
  assert.ok(grid > 0 && fog > 0, 'both layers are in the render list');
  assert.ok(grid < fog, 'first = bottom: the grid is drawn before (under) the fog');
  assert.ok(list.indexOf('this.tokenLayer') > fog, 'tokens still sit above the fog (their own line-of-sight gate hides them)');
});

// ── a drag pushed into a wall holds still ──

const CS = 64;
const grid = (walls: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }>) => ({
  width: 10, height: 10, blocked: new Set<string>(), difficult: new Set<string>(),
  diag15: false, cellSize: CS, walls, doors: [],
});
/** A sealed wall on the x=5 boundary. */
const sealed = grid([{ id: 'w1', x1: 5 * CS, y1: 0, x2: 5 * CS, y2: 10 * CS }]);

test('the pointer wobbling across the wall line no longer steps the sprite back', () => {
  const from = { x: 1, y: 3 };
  const field = reachableFrom(from, sealed as never, 14);
  // The pointer on (4,6): reachable, the sprite goes there.
  const onFace = lastReachableSquare(from, { x: 4, y: 6 }, field, undefined, { x: 3, y: 5 });
  assert.deepEqual(onFace, { x: 4, y: 6 });
  // A hair over the wall line: (5,6) cannot be reached. Without the sprite's own square, the fallback is the
  // origin line's last square — (4,5), one step BACK from where the sprite already stands.
  assert.deepEqual(lastReachableSquare(from, { x: 5, y: 6 }, field), { x: 4, y: 5 }, 'the old jump, for the record');
  assert.deepEqual(lastReachableSquare(from, { x: 5, y: 6 }, field, undefined, onFace), { x: 4, y: 6 },
    'with it, the sprite holds at the wall');
});

test('pushing along the far side of the wall still slides the sprite along it', () => {
  const from = { x: 1, y: 3 };
  const field = reachableFrom(from, sealed as never, 14);
  const at = lastReachableSquare(from, { x: 6, y: 9 }, field, undefined, { x: 4, y: 6 });
  assert.deepEqual(at, { x: 4, y: 7 }, 'the line\'s square is nearer the pointer, so the sprite moves to it');
});

test('a square the mover cannot reach is never kept, whatever the sprite says', () => {
  const from = { x: 1, y: 3 };
  const field = reachableFrom(from, sealed as never, 14);
  assert.deepEqual(lastReachableSquare(from, { x: 7, y: 3 }, field, undefined, { x: 6, y: 3 }), { x: 4, y: 3 },
    'a "previous" square past the wall is not in the field and is ignored');
});

test('the page hands the sprite\'s own square to the bound', () => {
  const vtt = read('../../packages/client/src/pages/VttPage.vue');
  assert.ok(vtt.includes('lastReachableSquare(from, cell, dragReachField, dragFloorAllows, { x: token.x, y: token.y })'));
});

// ── the statblock's ability line ──

test('the statblock prints modifier + half level, as the book does', () => {
  // Ogre Savage, level 8 (compendium d98d73c7…): Str 21 (+9), Dex 11 (+4), Int 4 (+1), Cha 6 (+2).
  assert.equal(statblockAbilityMod(21, 8), 9);
  assert.equal(statblockAbilityMod(11, 8), 4);
  assert.equal(statblockAbilityMod(4, 8), 1);
  assert.equal(statblockAbilityMod(6, 8), 2);
  assert.equal(abilityMod(21), 5, 'the bare modifier is still the sheet\'s number');
  assert.equal(statblockAbilityMod(8, 1), -1, 'a level 1 creature adds nothing');
  assert.equal(statblockAbilityMod(10, Number.NaN), 0, 'a block with no level prints the bare modifier');
});

test('MonsterStatBlock uses the book form', () => {
  const sb = read('../../packages/client/src/components/monster/MonsterStatBlock.vue');
  assert.ok(sb.includes('statblockAbilityMod(score, props.monster.level ?? 0)'));
});
