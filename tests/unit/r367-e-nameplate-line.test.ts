/**
 * 0.8.367 fix round (ohCi0atm) — the verifier's shot of an encounter set up on its map: two kobolds side by
 * side, "Kobold Skirmisher 2" drawn into "Kobold Skirmisher 1". The second name was moved one line up, but a line was a
 * fixed 15 px and a name at the table's size is about 19 px tall, so the two still overlapped — at every table. A line is
 * now as tall as the names drawn (engine/nameplateLayout.ts `plateLine`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { choosePlateSpot, plateLine, plateRect, plateSpots, type Rect } from '../../packages/client/src/engine/nameplateLayout.ts';

const CELL = 64;
const TEXT_H = 19; // a 14 px name with its 2 px outline, as Pixi measures it at a 64 px square
const touch = (a: Rect, b: Rect): boolean => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
/** The box a name really covers when its bottom edge is at `bottom` (the drawn text, not the line it was given). */
const drawn = (cx: number, bottom: number, w: number): Rect => ({ x1: cx - w / 2, x2: cx + w / 2, y1: bottom - TEXT_H, y2: bottom });

function lay(line: number, tokens: Array<{ col: number; row: number; w: number }>): Rect[] {
  const bodies = tokens.map(t => ({ x1: t.col * CELL, x2: t.col * CELL + CELL, y1: t.row * CELL, y2: t.row * CELL + CELL }));
  const plates: Rect[] = [];
  const out: Rect[] = [];
  for (const t of tokens) {
    const spots = plateSpots({ left: t.col * CELL, top: t.row * CELL, size: CELL }, t.w, line);
    const s = choosePlateSpot(spots, t.w, line, bodies.concat(plates));
    plates.push(plateRect(s, t.w, line));
    out.push(drawn(s.cx, s.bottom, t.w));
  }
  return out;
}

test('a line is as tall as the tallest name, a pixel apart, never under the old 15', () => {
  assert.equal(plateLine([TEXT_H, 17.4]), 20);
  assert.equal(plateLine([]), 15);
  assert.equal(plateLine([9, Number.NaN]), 15);
});

test('two kobolds side by side, names wider than a square: the names drawn do not overlap', () => {
  const kobolds = [{ col: 2, row: 3, w: 140 }, { col: 3, row: 3, w: 140 }];
  const [a, b] = lay(plateLine([TEXT_H, TEXT_H]), kobolds);
  assert.equal(touch(a, b), false);
  const [c, d] = lay(15, kobolds);
  assert.equal(touch(c, d), true, 'the fixed 15 px line drew them into each other (the shot)');
});

test('a row of four same-name creatures: no two names drawn over each other', () => {
  const row = [0, 1, 2, 3].map(i => ({ col: 4 + i, row: 5, w: 140 }));
  const r = lay(plateLine(row.map(() => TEXT_H)), row);
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) assert.equal(touch(r[i], r[j]), false, `${i} and ${j}`);
});

test('the engine takes its line from the names it drew', () => {
  const src = readFileSync(new URL('../../packages/client/src/engine/MapEditorEngine.ts', import.meta.url), 'utf8');
  assert.match(src, /const LINE = plateLine\(/);
  assert.doesNotMatch(src, /const LINE = 15;/);
});
