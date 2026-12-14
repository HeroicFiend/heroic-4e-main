/**
 * 0.8.353 T-TOUCH2 — 85114FjKwyEp3VtD4ouQ, T-TOUCH's leftovers and plan decision 5.
 *
 * 1. A stroke the engine outran: a finger held on the hero while the move window timed out (the engine picked (9,25))
 *    left the hero drawn on (10,26), the stroke's start, once the stroke ended — its release was a Move from a square the
 *    engine no longer had, refused, and the refusal parked the token on that start. The drawn token now follows the
 *    engine's square the moment the engine moves it (the stroke is put down), and every delve put-down / snap-back
 *    goes to the engine's square.
 * 3. Phones in a fight: the bottom stack is at most two rows (the hero strip + one); desktop Center is the pre-0.8.351
 *    one (the hero in the middle, never a zoom-out); the phone keeps T-TOUCH's framing.
 *
 * Run: node --import tsx --test tests/unit/t-touch2-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { enginePinFor, putDownSquare, strokeOutrunByEngine } from '../../packages/client/src/utils/strokeLatch.ts';
import { bottomRowCount, centerFramesFoes, phoneBottomStack, type BottomStackIn } from '../../packages/client/src/utils/phoneCombatLayout.ts';

const VTT = fs.readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const SYNC = fs.readFileSync(new URL('../../packages/client/src/composables/useTokenSync.ts', import.meta.url), 'utf8');
const NOTES = fs.readFileSync(new URL('../../packages/client/src/components/proving/PlayableNotesPanel.vue', import.meta.url), 'utf8');

// ── 1. The drawn token follows the engine ─────────────────────────────────────────────────────────────────────────

test('a stroke is outrun when the engine has the token somewhere other than where the stroke began', () => {
  // The reported moment: the stroke began on (10,26); the window timed out and the engine put the hero on (9,25).
  assert.equal(strokeOutrunByEngine({ x: 10, y: 26 }, { x: 9, y: 25 }), true);
  assert.equal(strokeOutrunByEngine({ x: 10, y: 26 }, { x: 10, y: 26 }), false, 'a live drag: the engine has not moved it');
  assert.equal(strokeOutrunByEngine(null, { x: 9, y: 25 }), false, 'no stroke');
  assert.equal(strokeOutrunByEngine({ x: 10, y: 26 }, null), false, 'a token the engine does not place (a table, a conjuration)');
});

test('a put-down goes to the engine square when there is one, else to the fallback', () => {
  assert.deepEqual(putDownSquare({ x: 9, y: 25 }, { x: 10, y: 26 }), { x: 9, y: 25 });
  assert.deepEqual(putDownSquare(null, { x: 10, y: 26 }), { x: 10, y: 26 });
});

test('source: the engine moving a live stroke\'s token puts the stroke down at once (a watch on the view)', () => {
  assert.match(VTT, /function provingPutDownOutrunStroke\(\): void \{\s*\n\s*if \(!isProving\.value \|\| dragTokenId === null\) return;\s*\n\s*if \(strokeOutrunByEngine\(dragStartWorld, provingEngineSquareOf\(dragTokenId\)\)\) cancelTokenDrag\(\);/);
  assert.match(VTT, /watch\(\(\) => engineClient\.view\.value, provingPutDownOutrunStroke\);/);
  // The watch reads engineClient at setup: it must come after the client is made (a TDZ read crashes the page).
  assert.ok(VTT.indexOf('const engineClient = useEncounterClient(') < VTT.indexOf('watch(() => engineClient.view.value, provingPutDownOutrunStroke);'));
});

test('source: a release of an outrun stroke is put down, before any move window answer or Move is sent', () => {
  const up = VTT.slice(VTT.indexOf('function onPointerUp('));
  const guard = up.indexOf('strokeOutrunByEngine(dragStartWorld, provingEngineSquareOf(token.id))');
  assert.ok(guard > 0, 'the release checks the engine square');
  assert.match(up.slice(guard, guard + 200), /\)\) \{\s*\n\s*cancelTokenDrag\(\);\s*\n\s*return;/);
  assert.ok(guard > up.indexOf('settleDragDrop('), 'after the 0.8.350 settle (a tap rests on the engine square first)');
  assert.ok(guard < up.indexOf('provingDropAnswersMoveWindow('), 'before the move window answer');
  assert.ok(guard < up.indexOf('provingCommitMove('), 'before the Move');
});

test('source: a refused delve Move snaps back to the engine square, and a cancelled stroke too', () => {
  assert.match(VTT, /const back = putDownSquare\(provingEngineSquareOf\(token\.id\), dragFrom\);\s*\n\s*if \(live\) \{ live\.x = back\.x; live\.y = back\.y;/);
  assert.match(VTT, /const back = putDownSquare\(isProving\.value \? provingEngineSquareOf\(token\.id\) : null, dragStartWorld\);/);
});

test('a snapshot in the engine tab lands on the engine square, unless the token is away, removed, an object or under the finger', () => {
  // The desktop rebuild: the engine had the hero on (10,26); a late echo of the walk said (15,28).
  assert.deepEqual(enginePinFor({ pos: { x: 10, y: 26 }, status: {} }, false), { x: 10, y: 26 });
  assert.equal(enginePinFor({ pos: { x: 10, y: 26 }, status: {} }, true), null, "the finger's own live stroke");
  assert.equal(enginePinFor({ pos: { x: 10, y: 26 }, status: { away: 2 } }, false), null, "on another floor: that floor's token");
  assert.equal(enginePinFor({ pos: { x: 10, y: 26 }, status: { removed: true } }, false), null);
  assert.equal(enginePinFor({ pos: { x: 10, y: 26 }, kind: 'object' }, false), null);
  assert.equal(enginePinFor(undefined, false), null, 'a token the engine does not place');
});

test('source: the token listener pins a snapshot; the page pins only in the delve tab that runs the engine', () => {
  assert.match(SYNC, /const pin = opts\.pinSquare\?\.\(tokenId\) \?\? null;\s*if \(pin\) \{ token\.x = pin\.x; token\.y = pin\.y; \}\s*(?:arrivedNames\.set\([^;]*\);\s*)?store\.upsertToken\((?:viewed\(token\)|token)\);/);
  assert.match(VTT, /pinSquare: \(id\) => \(isDelve\.value && isProvingHost\.value && provingHasLease\.value\s*\? enginePinFor\(engineHost\.state\.value\?\.combatants\[id\], dragTokenId === id\) : null\),/);
});

// ── 3. The phone's bottom stack ───────────────────────────────────────────────────────────────────────────────────

const base: BottomStackIn = { phone: true, combat: true, bannerBottom: false, targetsLine: false, notesLine: false };

test('a phone in a fight: everything up at once is still two rows (the banner wins, the lines step aside)', () => {
  const i = { ...base, bannerBottom: true, targetsLine: true, notesLine: true };
  const s = phoneBottomStack(i);
  assert.equal(s.second, 'banner');
  assert.deepEqual(s.yielded, ['targets', 'notes']);
  assert.equal(bottomRowCount(s, i), 2);
  // Before 0.8.353 the same moment stacked four rows: hero strip, notes line, Targets line, banner.
  assert.equal(bottomRowCount({ on: false, second: null, yielded: [], notesChip: false }, i), 4);
});

test('a card primed with notes waiting: the Targets line takes the row and the notes ride as a chip on it', () => {
  const i = { ...base, targetsLine: true, notesLine: true };
  const s = phoneBottomStack(i);
  assert.deepEqual([s.second, s.notesChip, s.yielded], ['targets', true, []]);
  assert.equal(bottomRowCount(s, i), 2);
});

test('only the notes, or nothing: one or two rows; the notes are never hidden when nothing else needs the row', () => {
  assert.equal(phoneBottomStack({ ...base, notesLine: true }).second, 'notes');
  assert.equal(phoneBottomStack(base).second, null);
  assert.equal(bottomRowCount(phoneBottomStack(base), base), 1);
});

test('the rule is phones in a fight only: a desktop and exploring keep the 0.8.351 stacking', () => {
  const all = { bannerBottom: true, targetsLine: true, notesLine: true };
  assert.equal(phoneBottomStack({ ...base, ...all, phone: false }).on, false);
  assert.equal(phoneBottomStack({ ...base, ...all, combat: false }).on, false);
  assert.deepEqual(phoneBottomStack({ ...base, ...all, phone: false }).yielded, []);
});

test('Center frames the foes only on a phone; a desktop keeps the old Center', () => {
  assert.equal(centerFramesFoes(true), true);
  assert.equal(centerFramesFoes(false), false);
});

test('source: desktop Center is the pre-0.8.351 focusOn (hero in the middle at no less than 0.9, never a zoom-out)', () => {
  const fn = VTT.slice(VTT.indexOf('function provingCenterOnHero('), VTT.indexOf('function mapOpenRect('));
  assert.match(fn, /if \(!centerFramesFoes\(isPhoneViewport\.value\)\) \{ engine\.focusOn\(\(mine\.x \+ 0\.5\) \* store\.cellSize, \(mine\.y \+ 0\.5\) \* store\.cellSize, 0\.9\); return; \}/);
  assert.ok(fn.indexOf('centerFramesFoes(') < fn.indexOf('frameInRect('), 'the desktop branch returns before the phone framing');
});

test('source: the stack drives the page — classes on the canvas, the yielded rows hidden, the notes chip', () => {
  assert.match(VTT, /'vtt-canvas-wrap--stack-banner': phoneStack\.second === 'banner', 'vtt-canvas-wrap--notes-chip': phoneStack\.notesChip/);
  assert.match(VTT, /:class="\{ 'stack-yield': phoneStack\.yielded\.includes\('targets'\) \}"/);
  assert.match(VTT, /'stack-yield': phoneStack\.yielded\.includes\('notes'\)/);
  assert.match(VTT, /:chip="phoneStack\.notesChip"/);
  assert.match(VTT, /\.vtt-canvas-wrap\.vtt-canvas-wrap--stack-banner \{ --delve-notes-h: 0px; --delve-targets-h: 0px; \}/);
  assert.match(VTT, /\.stack-yield \{ visibility: hidden; pointer-events: none; \}/);
  assert.match(VTT, /'sidebar-panel--notes-line': isPhoneViewport && playableNotesFolded/);
  assert.match(VTT, /\.sidebar-panel--notes-line:not\(\.sidebar-panel--floating\)::before \{ display: none; \}/);
  // The banner's place: a map pick docked at the top edge is not in the bottom stack.
  assert.match(VTT, /bannerBottom: !!beat && !\(bannerDocks\(beat, false\) && pickDockPlace\(isPhoneViewport\.value, provingPickDock\.value\) === 'top'\)/);
  assert.match(NOTES, /\(e: 'folded', folded: boolean\): void;/);
  assert.match(NOTES, /watch\(folded, \(f\) => emit\('folded', f\), \{ immediate: true \}\);/);
  assert.match(NOTES, /<span v-if="chip" class="pnp-fold-text"/);
});
