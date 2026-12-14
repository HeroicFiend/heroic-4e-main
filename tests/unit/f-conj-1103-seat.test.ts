/**
 * Lane F-CONJ (0.8.348, 9nSCH171vRGEqjICQaGR "static mote never seems to react when you click where you
 * want it to go", yYCOtDZeteC35VOEXp2l "shaped consciousness doesn't seem to be acting as expected").
 *
 * One run (Nov 2) shows the seat's half: Shaped Consciousness went out as
 *   UsePower { origin: {x:27,y:-1}, cells: [ …the whole close burst 10… ] }
 * — the burst template's top-left corner, off the map — and the engine, with no square it could use, stood the
 * fragment beside the hero ("Conjured … cells ['36,8']"). Static Mote (Ranged 10, no Target line) was pressed as a
 * plain "Use" with no square at all, which the engine refuses ("needs a conjuration origin square").
 *
 * The seat now reads `ViewPower.place` (the conjuration's placement range): the button says Place, the press lights
 * the squares the engine's own placement test allows, and a tap there is the use.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { powerUseIntent, powerButtonLabel, placePickBanner, placePickHit, placementOccupied } from '../../packages/client/src/components/proving/engineUi.ts';
import { placementCells } from '../../packages/shared/src/combat/engine/conjurations.ts';
import { buildTerrain } from '../../packages/shared/src/combat/geometry.ts';

const ME = 'hero-1';

/** Static Mote as the delve view hands it (count 0 → no `targets`; the conjuration's placement → `place`). */
const staticMote = {
  id: 'e7e4e88a-599e-4c48-a6f7-8ce9382e2110', name: 'Static Mote', kind: 'utility', action: 'standard',
  usage: { kind: 'atWill', pool: 'pp' }, expended: false, usable: true,
  area: { kind: 'ranged', range: 10 }, place: { range: 10 },
} as never;
/** Shaped Consciousness: a close burst 10 that used to place its whole template. */
const shaped = {
  id: 'bd26f8a1-74d5-4068-9d9f-523424a538cb', name: 'Shaped Consciousness', kind: 'feature', action: 'minor',
  usage: { kind: 'encounter' }, expended: false, usable: true,
  area: { kind: 'closeBurst', size: 10 }, place: { range: 10 },
} as never;
/** Static Mote Attack: fired by the mote's end, never pressed. */
const moteAttack = {
  id: '788a8e9e-3476-460d-8821-6cbdd0bbbcf8', name: 'Static Mote Attack', kind: 'attack', action: 'none',
  usage: { kind: 'atWill', pool: 'pp' }, expended: false, usable: false, whyNot: "made from Static Mote's conjuration when it ends",
  area: { kind: 'closeBurst', size: 3 }, targets: { count: 'each', filter: 'creature' }, firedBy: 'Static Mote',
} as never;

test('a placed conjuration says Place and the press is a square pick — not "Use", not a burst template', () => {
  assert.equal(powerButtonLabel(staticMote).label, 'Place');
  assert.equal(powerUseIntent(staticMote, ME).action, 'placeSquare');
  assert.equal(powerButtonLabel(shaped).label, 'Place', 'the burst-10 template is gone');
  assert.equal(powerUseIntent(shaped, ME).action, 'placeSquare');
});

test('the follow-up card is greyed with the engine\'s reason', () => {
  const b = powerButtonLabel(moteAttack);
  assert.equal(b.enabled, false);
  assert.match(b.hint, /Static Mote's conjuration/);
});

test('the lit squares: inside the range, off creatures and conjurations, never through a wall', () => {
  const bf = { width: 16, height: 12, blocked: ['8,4', '8,5', '8,6'], difficult: [], doors: [], walls: [] } as never;
  const t = buildTerrain(bf);
  const occupied = placementOccupied({
    combatants: [
      { pos: { x: 3, y: 5 }, sizeCells: 1 },
      { pos: { x: 5, y: 5 }, sizeCells: 2 },
      { pos: { x: 4, y: 2 }, sizeCells: 1, wound: 'dead' },
    ],
    conjurations: [{ cells: ['2,2'] }],
  });
  assert.ok(occupied.has('6,6') && occupied.has('3,5') && occupied.has('2,2'));
  assert.ok(!occupied.has('4,2'), 'a corpse is terrain, not an occupant');
  const squares = placementCells(t, { id: 'h', pos: { x: 3, y: 5 }, sizeCells: 1 }, 3, occupied);
  const has = (x: number, y: number) => squares.some(c => c.x === x && c.y === y);
  assert.ok(has(3, 2) && has(0 + 1, 5) && has(4, 2), 'open squares within 3');
  assert.ok(!has(3, 5) && !has(6, 6) && !has(2, 2), 'occupied squares are not lit');
  assert.ok(!has(7, 5), 'four squares away is out of range 3');
  assert.ok(!has(8, 5), 'a wall square is not lit');
  const pick = { powerId: 'x', actorId: 'h', name: 'Static Mote', range: 3, squares };
  assert.equal(placePickHit(pick, { x: 3, y: 2 }), true);
  assert.equal(placePickHit(pick, { x: 7, y: 5 }), false);
  assert.match(placePickBanner(pick).title, /Static Mote: pick its square/);
  assert.match(placePickBanner({ ...pick, squares: [] }).sub, /No open square/);
});

test('VttPage wires the pick: the press, the lit squares, the tap, Esc, and the "from your fragment" toggle', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /intent\.action === 'placeSquare'\) \{ provingStartPlacePick\(power, me\.id\)/);
  assert.match(src, /provingPlacePick\.value \? provingPlacePick\.value\.squares : null/);
  assert.match(src, /if \(cell && provingTapPlace\(cell\)\) return;/);
  assert.match(src, /provingCancelPlacePick\(\);/);
  assert.match(src, /data-testid="proving-from-conj"/);
  // The toggle rides every command the marked card sends (legality, previews, the roll, a template).
  assert.ok((src.match(/\.\.\.provingFromConjOpt\(\)/g) ?? []).length >= 4);
});

test('the pick is declared before the lit-cells computed that its watch evaluates during setup (the TDZ the probe hit)', () => {
  // The first probe run blanked the table: `watch(provingLitCells, …)` evaluates during setup, and the pick's ref was
  // declared ~1000 lines later — "Cannot access 'provingPlacePick' before initialization" on every render.
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  const decl = src.indexOf('const provingPlacePick = ref<PlacePick | null>(null);');
  const lit = src.indexOf('const provingLitCells = computed<');
  assert.ok(decl > 0 && lit > 0 && decl < lit);
  const fromConj = src.indexOf('const provingFromConj = ref<string | null>(null);');
  const firstReader = src.indexOf('const provingPreviewCommands = computed<');
  assert.ok(fromConj > 0 && fromConj < firstReader, 'the from-conjuration toggle is declared before the previews that read it');
});
