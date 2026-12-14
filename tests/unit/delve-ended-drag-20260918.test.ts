/**
 * v9MKQkbepepSFuFnJDVu: "I can click and drag my PC over walls I shouldn't be able to cross and
 * thereby explore rooms I haven't reached yet." Filed on one run at "Room 3/3 · phase
 * ended · round 3" — the run had WIPED.
 *
 * The record does not bear out a crossing. Replayed on this tree: 1342 events, rng 108/108, two rejections,
 * neither of them movement (an off-turn UsePower and a beast-form Thorn Spray). 73 accepted movement
 * commands, 243 recorded steps, every one of them a single square; the phase log ends `combat -> ended
 * (wipe)` at seq 1341 and the only event after it is `EncounterEnded`. Nothing moved after the delve ended,
 * and the engine accepted no wall-crossing move. Live on the dev server, a real pointer drag across a wall
 * during exploration snaps back with "a wall or blocking terrain is in the way" and the engine's square
 * never changes; line of sight is suspended for the whole drag (`suspendLoS`), so fog cannot follow the
 * dragged sprite — that is 0.8.267 still holding.
 *
 * What was wrong is the ENDED state: the drag was refused in silence, while the strip still offered a
 * movement mode and the room card still said to find the next room. A finished run looked like a live board
 * you were being cheated out of. These rows pin the two things that changed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const vttSrc = read('../../packages/client/src/pages/VttPage.vue');
const vttScript = vttSrc.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const stripSrc = read('../../packages/client/src/components/vtt/PlayerStatusStrip.vue');

test('a finished delve still refuses the drag — the guard is on the phase the engine publishes', () => {
  const gate = vttScript.slice(vttScript.indexOf('const delveOver = isProving.value'),
    vttScript.indexOf('if (canDrag && activeTool.value'));
  assert.match(gate, /const delveOver = isProving\.value && engineClient\.view\.value\?\.phase === 'ended';/);
  // 0.8.351 re-anchor (T-PINS). V-TABLE-B (lanes/v-table-b-1105.md §1): "The hosting co-DM could not drag the
  // owner's monsters … Fix: `canDrag` also allows `tableEngine.dmRunsToken(token.id)`. It is written with `typeof`
  // because bug-wave-3 evaluates the gate as source." The third arm joins the ownership disjunction; the whole
  // disjunction is still ANDed with `!delveOver`, so an ended delve refuses every drag — that is what this row proves.
  // 0.8.366 (lane A, Dec 10): the DM arm is now `dmTable` (utils/tableAuthority dmRunsTheTable: the DM
  // of a campaign table, never a delve host), so the DM drags at a fight the table runs; a delve is unchanged.
  assert.match(gate, /const canDrag = \(dmTable\.value \|\| token\.ownerId === currentUserId\.value\s*\n\s*\|\| \(typeof tableEngine !== 'undefined' && tableEngine\.dmRunsToken\(token\.id\)\)\)\s*\n\s*&& !delveOver;/);
});

test('…and it says so, once, for a token you could otherwise have dragged', () => {
  const gate = vttScript.slice(vttScript.indexOf('const delveOver = isProving.value'),
    vttScript.indexOf('if (canDrag && activeTool.value'));
  assert.match(gate, /if \(delveOver && token\.ownerId === currentUserId\.value && activeTool\.value === 'select'\)/,
    'not for a monster, not for the measure tool, not for somebody else’s hero');
  assert.match(gate, /This delve is over — the map is the record of it now\./);
});

test('the strip stops offering a movement mode once the run is over', () => {
  assert.match(vttSrc, /:movement-over="isProving && engineClient\.view\.value\?\.phase === 'ended'"/);
  assert.match(stripSrc, /movementOver\?: boolean;/);
  assert.match(stripSrc, /<div v-if="movementOver" class="strip-resource strip-resource--move"/);
  assert.match(stripSrc, /<span class="strip-over">delve over<\/span>/);
  // The speed is still printed — the sheet is still the sheet, only the picker goes.
  const over = stripSrc.slice(stripSrc.indexOf('<div v-if="movementOver"'), stripSrc.indexOf('<div v-else class="strip-resource strip-resource--move"'));
  assert.match(over, /\{\{ speed \}\}/);
  assert.doesNotMatch(over, /<select/);
});

test('the drag still never moves the map on its own: sight is suspended for its whole length', () => {
  // 0.8.267 (4f2c1777). If this goes, the dragged sprite starts lighting rooms again.
  assert.match(vttScript, /suspendLoS: \(\) => dragTokenId !== null,/);
});

test('a player drag in a delve is still bounded by a walkable path', () => {
  // The drop is measured before anything is sent; a blocked path snaps back and says why.
  assert.match(vttScript, /if \(\(!isDm\.value \|\| isProving\.value\) && !token\.passWalls\)/,
    'the delve host plays as a player: their drags collide like everyone else’s');
  assert.match(vttScript, /can't reach that square — a wall or blocking terrain is in the way\./);
  // …and a delve also refuses anything off the painted floor.
  assert.match(vttScript, /There is nothing out there — stay on the dungeon floor\./);
});

test('and the send path refuses an ended run even if a drag ever started', () => {
  // 0.8.366 (lane U, item 9): a campaign table's engine fight says "fight", not "delve".
  assert.match(vttScript, /if \(v\.phase === 'ended'\) \{ toast\.info\(isDelve\.value \? 'This delve has ended\.' : 'This fight has ended\.'\); return false; \}/);
});
