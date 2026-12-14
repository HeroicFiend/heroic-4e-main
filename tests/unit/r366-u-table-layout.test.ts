// 0.8.366 lane U — the campaign table's layout, phone first. Each check fails if its fault comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { touchTapOpensPopup } from '../../packages/client/src/utils/monsterPanelGate.ts';
import { followTurnRows } from '../../packages/client/src/utils/initiativeFollow.ts';
import { textStroke } from '../../packages/client/src/engine/textStroke.ts';
import { makeLeg, recordMove, moveTurnKey, moveTrailStyle, lastMoveSummary, cleanLastMove, dashSegments, pointAlong } from '../../packages/client/src/utils/lastMove.ts';

const read = (p: string) => readFileSync(p, 'utf8');
const VTT = 'packages/client/src/pages/VttPage.vue';

test('KXZtkC84: the floating bars stand on the top of the open power card sheet, and are centred on the map', () => {
  const vtt = read(VTT);
  const bar = read('packages/client/src/components/vtt/PowerBar.vue');
  // the sheet says when it opens / closes / changes height, and the page measures its top as the map's bottom
  assert.match(bar, /\(e: 'sheet', open: boolean\): void;/);
  assert.match(bar, /sheetRo = new ResizeObserver\(\(\) => emit\('sheet', true\)\);/);
  assert.match(vtt, /@sheet="\(\) => nextTick\(measureVttMapBottom\)"/);
  assert.match(vtt, /edge = Math\.min\(edge, powerSheetTop\(edge\)\);/);
  assert.match(vtt, /querySelectorAll\('\.power-bar:not\(\.power-bar--side\) > \.power-detail'\)/);
  // every bar that floats over the map stands on --vtt-map-bottom and is centred on the map
  for (const sel of ['.econ-bar', '.aoe-bar', '.sel-bar']) {
    const i = vtt.indexOf(`\n${sel} {\n  position: fixed;`);
    assert.ok(i > 0, sel);
    const rule = vtt.slice(i, vtt.indexOf('}', i));
    assert.match(rule, /left: var\(--vtt-map-cx, 50%\);/, sel);
    assert.match(rule, /bottom: calc\(var\(--vtt-map-bottom/, sel);
  }
});

test('6pbV63WI: a finger on a creature at a campaign table opens its pop-up; the mouse and the engine tables keep their tap', () => {
  assert.equal(touchTapOpensPopup({ isProving: false, pointerType: 'touch' }), true);
  assert.equal(touchTapOpensPopup({ isProving: false, pointerType: 'mouse' }), false);
  assert.equal(touchTapOpensPopup({ isProving: false, pointerType: 'pen' }), false);
  assert.equal(touchTapOpensPopup({ isProving: true, pointerType: 'touch' }), false);
  const vtt = read(VTT);
  // the gate sits before the mark, and the release opens the pop-up
  assert.match(vtt, /if \(touchTapOpensPopup\(\{ isProving: isProving\.value, pointerType: e\.pointerType \}\)\) \{\s*touchTapPopup = \{ id: token\.id, at: Date\.now\(\) \};\s*return;\s*\}\s*toggleTokenSelected\(token\.id\);/);
  assert.match(vtt, /if \(tp && Date\.now\(\) - tp\.at < 500 && engine\) \{/);
  // the marked-targets line is one short row; the explanation is its title and hidden on a phone
  assert.match(vtt, /@media \(max-width: 767px\) \{ \.sel-why \{ display: none; \} \}/);
});

test('wDgRX80n: every stroked text on the map is drawn with round joins (a miter stood up as spikes on the M)', () => {
  assert.deepEqual(textStroke(0, 2), { color: 0, width: 2, join: 'round' });
  for (const f of ['packages/client/src/engine/MapEditorEngine.ts', 'packages/client/src/engine/DrawingRenderer.ts',
    'packages/client/src/engine/fx/FxSystem.ts', VTT]) {
    assert.doesNotMatch(read(f), /stroke: \{ color:/, `${f}: a text stroke without textStroke()`);
  }
});

test('IHIJlJ9x: Decks is last on the Your turn row, shown only for a seat with saved decks, and a seat can hide it', () => {
  const hud = read('packages/client/src/components/vtt/PlayerHud.vue');
  const ready = hud.indexOf("@click=\"emit('ready')\">Ready</button>");
  const decks = hud.indexOf('data-testid="hud-decks"');
  assert.ok(ready > 0 && decks > ready, 'Decks after Ready');
  assert.match(hud, /data-testid="hud-decks-hide"/);
  const vtt = read(VTT);
  assert.doesNotMatch(vtt, /getItem\('heroic4e_powercard_deck'\)/, 'the studio board (the sheet\'s own powers) does not count as decks');
  assert.match(vtt, /:show-cards="isPhoneViewport && seatHasDecks && powerBarVisible && !hudDecksHidden"/);
  assert.match(vtt, /case 'hud-decks': hudDecksHidden\.value = !hudDecksHidden\.value; break;/);
});

test('v7bm3hyz: the initiative list keeps the turn in view — scrolled to by default, or read from the creature up now', () => {
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  assert.deepEqual(followTurnRows(rows, 'c', false).map(r => `${r.c.id}${r.idx}`), ['a0', 'b1', 'c2', 'd3']);
  assert.deepEqual(followTurnRows(rows, 'c', true).map(r => `${r.c.id}${r.idx}`), ['c2', 'd3', 'a0', 'b1']);
  assert.deepEqual(followTurnRows(rows, null, true).map(r => r.c.id), ['a', 'b', 'c', 'd']);
  const tr = read('packages/client/src/components/campaign/InitiativeTracker.vue');
  assert.match(tr, /watch\(\(\) => \[currentTurnId\.value, turnView\.value\], \(\) => \{ void showCurrentRow\(\); \}\);/);
  assert.match(tr, /v-for="\{ c, idx \} in shownRows"/);
});

test('NnqkYsRn: the hit point / temporary hit point join has a divider that does not rely on colour, in all four bars', () => {
  for (const [f, sel] of [['HpTracker', '.hp-bar-temp {'], ['PlayerStatusStrip', '.strip-hp-temp {'], ['TokenInfoPopup', '.popup-hp-temp {']]) {
    const src = read(`packages/client/src/components/vtt/${f}.vue`);
    const i = src.indexOf(sel);
    const rule = src.slice(i, src.indexOf('}', i));
    assert.match(rule, /box-shadow: inset 2px 0 0 rgba\(0, 0, 0, 0\.85\)/, f);
    assert.match(rule, /repeating-linear-gradient/, f);
  }
  assert.match(read('packages/client/src/engine/MapEditorEngine.ts'), /temp\.rect\(sx, barY, Math\.max\(1\.5, barH \* 0\.35\), barH\)\.fill\(\{ color: 0x000000, alpha: 0\.85 \}\);/);
});

test('item 9: a fight the engine runs at a CAMPAIGN table is worded as a fight at a table, not a delve', () => {
  const tr = read('packages/client/src/components/campaign/InitiativeTracker.vue');
  assert.match(tr, /<template v-else-if="engineDriven && inDelve">No fight yet\. Find the next room/);
  assert.match(tr, /<template v-else-if="engineDriven">No fight yet\. The order fills when the DM starts the fight\.<\/template>/);
  const vtt = read(VTT);
  assert.match(vtt, /:engine-driven="isProving"\s*:in-delve="isDelve"/);
  assert.match(vtt, /const engineName = computed\(\(\) => \(isDelve\.value \? 'The delve' : 'The table'\)\);/);
  // no bare "the delve" sentence left where an engine-run campaign table reaches it
  for (const s of ["'The delve refused it.'", "'the delve refused it'", "the delve enforces these'", "'Opening the delve…' : 'Setting up the table…'\" />",
    "by hand: the delve applies them", "'That is a wall to the delve"]) {
    assert.ok(!vtt.includes(s) || vtt.includes(`isDelve ? ${s}`), s);
  }
  assert.match(vtt, /:label="isDelve \? 'Opening the delve…' : 'Setting up the table…'"/);
});

test('aU27VzgN: the DM can retrace a creature\'s movement on its latest turn, coloured and dashed by how it moved', () => {
  // a turn's legs build up; the creature's next turn starts again; outside a fight the record is the last move alone
  const walk = makeLeg('walk', { x: 1, y: 1 }, [{ x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 2 }]);
  const shift = makeLeg('shift', { x: 4, y: 2 }, [{ x: 5, y: 2 }]);
  assert.deepEqual(walk?.path[0], { x: 1, y: 1 });
  const t1 = moveTurnKey(2, 'orc');
  let lm = recordMove(null, walk, t1, 1);
  lm = recordMove(lm, shift, t1, 2);
  assert.equal(lm?.legs.length, 2);
  assert.equal(lastMoveSummary(lm), 'Walk 3 squares, then Shift 1');
  assert.equal(recordMove(lm, walk, moveTurnKey(3, 'orc'), 3)?.legs.length, 1);
  assert.equal(recordMove(lm, walk, null, 3)?.legs.length, 1);
  assert.equal(makeLeg('walk', { x: 1, y: 1 }, [{ x: 1, y: 1 }]), null);
  // a shift does not rest on colour alone: its dash differs from a walk's
  assert.notEqual(moveTrailStyle('shift').color, moveTrailStyle('walk').color);
  assert.notDeepEqual(moveTrailStyle('shift').dash, moveTrailStyle('walk').dash);
  // the dashes run on round a corner, and never draw in a gap
  const segs = dashSegments([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], [4, 2]);
  assert.ok(segs.length >= 3 && segs.every(([x1, y1, x2, y2]) => Math.hypot(x2 - x1, y2 - y1) <= 4 + 1e-6));
  assert.deepEqual(pointAlong([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 0.5), { x: 10, y: 0 });
  // a token document's record is read safely
  assert.equal(cleanLastMove({ legs: 'x' }), null);
  assert.equal(cleanLastMove({ legs: [{ mode: 'walk', path: [{ x: 1, y: 1 }, { x: 2, y: 1 }] }], turn: 'r1:a', at: 5 })?.legs[0].path.length, 2);
  // the by-hand drop writes it with the square; the engine's own Moved events feed an engine-run table
  const vtt = read(VTT);
  assert.match(vtt, /const movedTurn = byHandLastMove\(token, dragFrom, provingDragPath, moveMode\.value\);[\s\S]{0,120}pushTokenMove\(token\.id, token\.x, token\.y, movedTurn\)/);
  assert.match(vtt, /if \(b\.type === 'Moved'\) \{ id = b\.combatantId; leg = makeLeg\(b\.mode, b\.from, b\.path\); \}/);
  assert.match(read('packages/client/src/composables/useTokenSync.ts'), /lastMove: data\.lastMove && typeof data\.lastMove === 'object' \? \(data\.lastMove as MapToken\['lastMove'\]\) : null,/);
  assert.match(vtt, /lastMoveChecked\.set\(key, cleanLastMove\(key\)\)/);
  // never drawn on its own: the DM turns it on for one creature (pop-up, right-click), not a player or a delve
  assert.match(vtt, /const lastMoveShownId = ref<string \| null>\(null\);/);
  assert.match(vtt, /if \(!t \|\| !isDm\.value \|\| isDelve\.value\) return null;/);
  assert.match(vtt, /:last-move="lastMoveOffer\(infoPopupToken\)"/);
  assert.match(read('packages/client/src/components/vtt/TokenInfoPopup.vue'), /data-testid="popup-last-move-toggle"/);
});
