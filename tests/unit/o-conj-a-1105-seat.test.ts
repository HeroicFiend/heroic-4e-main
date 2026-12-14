/**
 * Lane O-CONJ-A (0.8.351; owed from 0.8.348 F-CONJ, 9nSCH171vRGEqjICQaGR): the seat's half.
 *
 *  - the conjuration square pick lights only squares the engine's sight reaches, sight-blocking zones included (a square
 *    behind a cloud used to be lit and then refused);
 *  - a several-conjuration card picks one square per conjuration (Guardian Archons: three) and sends them in order — the
 *    first as the use's origin, the rest as `options.placements`; a picked square leaves the lit set; Take back returns it;
 *  - the pick is a pane (`ProvingPlacePanel`), not a toast;
 *  - Fire Hawk Attack's window (a follow-up with no opportunity attack of its own) offers the card and Let it go, never
 *    the basic attack.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { followUpWindowBanner, placePickBanner } from '../../packages/client/src/components/proving/engineUi.ts';
import { placeCommandOf, placePickTap, placePickUndo, startPlacePick } from '../../packages/client/src/components/proving/placePick.ts';

const bf = { width: 16, height: 12, blocked: [], difficult: [], doors: [], walls: [] };
/** The hero at 3,5; a Cloud of Darkness (blocks sight) in a column at x 5, y 4–6. */
const view = (zones: unknown[] = []) => ({
  battlefield: bf,
  zones,
  combatants: [{ id: 'hero', pos: { x: 3, y: 5, elev: 0 }, sizeCells: 1 }],
  conjurations: [],
}) as never;
const cloud = { id: 'z1', label: 'Cloud of Darkness', cells: ['5,4', '5,5', '5,6'], ownerId: 'drow', blocksSight: true };

test('the lit squares stop at a sight-blocking zone (the engine\'s sight, zones included)', () => {
  const open = startPlacePick(view(), { id: 'p', name: 'Static Mote' }, 'hero', { range: 5 })!;
  const clouded = startPlacePick(view([cloud]), { id: 'p', name: 'Static Mote' }, 'hero', { range: 5 })!;
  const lit = (p: { squares: Array<{ x: number; y: number }> }, x: number, y: number) => p.squares.some(c => c.x === x && c.y === y);
  assert.equal(lit(open, 7, 5), true, 'no cloud: the square four east is lit');
  assert.equal(lit(clouded, 7, 5), false, 'behind the cloud it is not');
  assert.equal(lit(clouded, 3, 2), true, 'squares the cloud does not hide stay lit');
});

test('Guardian Archons: three squares, one tap each, in order; a picked square leaves the lit set; Take back returns it', () => {
  let pick = startPlacePick(view(), { id: 'ga', name: 'Guardian Archons' }, 'hero', { range: 5, count: 3 })!;
  assert.equal(pick.count, 3);
  assert.match(placePickBanner(pick).title, /Guardian Archons: pick square 1 of 3/);
  const t1 = placePickTap(pick, { x: 4, y: 5 })!;
  assert.equal(t1.done, false);
  pick = t1.pick;
  assert.ok(!pick.squares.some(c => c.x === 4 && c.y === 5), 'the first square is no longer lit');
  assert.equal(placePickTap(pick, { x: 4, y: 5 }), null, 'a second tap on it is the map\'s, not the pick\'s');
  assert.match(placePickBanner(pick).title, /square 2 of 3/);
  pick = placePickTap(pick, { x: 4, y: 6 })!.pick;
  pick = placePickUndo(pick);
  assert.deepEqual(pick.picked, [{ x: 4, y: 5 }]);
  assert.ok(pick.squares.some(c => c.x === 4 && c.y === 6), 'taken back: lit again');
  pick = placePickTap(pick, { x: 4, y: 6 })!.pick;
  const last = placePickTap(pick, { x: 2, y: 5 })!;
  assert.equal(last.done, true);
  assert.deepEqual(placeCommandOf(last.pick, 'UsePower'), {
    type: 'UsePower', actorId: 'hero', powerId: 'ga', targetIds: [], origin: { x: 4, y: 5 }, cells: [{ x: 4, y: 5 }],
    options: { placements: [{ x: 4, y: 6 }, { x: 2, y: 5 }] },
  });
});

test('a one-square card is done on its first tap and sends no placements', () => {
  const pick = startPlacePick(view(), { id: 'sm', name: 'Static Mote' }, 'hero', { range: 5 })!;
  const t = placePickTap(pick, { x: 4, y: 4 })!;
  assert.equal(t.done, true);
  assert.equal('options' in placeCommandOf(t.pick, 'UsePower'), false);
  assert.match(placePickBanner(pick).title, /Static Mote: pick its square/);
});

test('Fire Hawk Attack\'s window: the card and Let it go — never the basic attack', () => {
  const b = followUpWindowBanner({ forId: 'druid', againstId: 'orc', provokedBy: 'move', options: [{ powerId: 'fha', label: 'Fire Hawk Attack' }] }, id => (id === 'druid' ? 'Ilsa' : 'Orc'));
  assert.match(b.title, /Ilsa: Fire Hawk Attack against Orc\?/);
  assert.match(b.sub, /left a threatened square/);
  assert.deepEqual(b.options.map(o => o.key), ['power:fha', 'decline']);
  const shot = followUpWindowBanner({ forId: 'druid', againstId: 'orc', provokedBy: 'ranged', options: [{ powerId: 'fha', label: 'Fire Hawk Attack' }] }, () => 'x');
  assert.match(shot.sub, /made a ranged attack/);
});

test('VttPage: the pick is a pane, the toast is gone, and the follow-up window uses its banner', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  // 0.8.351 (O-CONJ-B): the pane also takes the card's augment tiers (`:augment`, `@pick-augment`).
  assert.match(src, /<ProvingPlacePanel v-if="isProving && provingPlacePick" :pick="provingPlacePick"[^\n]*@undo="provingPlaceUndo" @cancel="provingCancelPlacePick"[^\n]*\/>/);
  assert.doesNotMatch(src, /toast\.info\(`\$\{b\.title\} — \$\{b\.sub\}`\)/, 'the pick prompt is no longer a toast');
  assert.match(src, /if \(d\.responsesOnly\) return \{ \.\.\.base, \.\.\.followUpWindowBanner\(d, nameOf\) \};/);
  assert.match(src, /startPlacePick\(v, \{ id: vp\.id, name: power\.name \}, actorId, vp\.place\)/);
  // The answer keys the banner gives are the ones the OA window's handler already reads ('power:<id>', 'decline').
  assert.match(src, /key\.startsWith\('power:'\)/);
});
