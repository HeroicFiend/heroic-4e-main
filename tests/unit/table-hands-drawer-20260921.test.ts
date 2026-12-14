/**
 * 0.8.314 review round — the gear drawer shows what the TABLE is holding, beside what the sheet says.
 *
 * (ugzhPd2EA9UordDzSrB6): Jaws of the Wolf refused for want of an off-hand weapon under a drawer
 * showing two longswords. The drawer lists the SHEET; the requirement reads the ENGINE. They part company
 * whenever a swap is refused (no action left, not your turn) — and nothing on screen said so.
 *
 * The engine publishes its own grip as `ViewCombatant.hands`; the drawer prints it above the gear list and
 * says when the two disagree. A two-handed main weapon emptying the off hand is the rules, not a
 * disagreement, so that case is not flagged.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const drawer = read('../../packages/client/src/components/vtt/CharacterDrawer.vue');
const vttScript = read('../../packages/client/src/pages/VttPage.vue').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const vttTemplate = read('../../packages/client/src/pages/VttPage.vue');

test('the drawer takes the table’s hands and prints them above the sheet’s gear', () => {
  // 0.8.348 (D-WEAPONS): the hands also carry the versatile two-handed grip.
  assert.match(drawer, /tableHands\?: \{ main: string \| null; off: string \| null; mainTwoHanded\?: boolean; twoHandGrip\?: boolean \} \| null;/);
  assert.match(drawer, /v-if="tableHands" class="gear-row gear-row--hands"/);
  assert.match(drawer, /At the table/);
  assert.match(drawer, /\{\{ tableHandsLabel \}\}/);
});

test('it says so when the sheet and the table disagree, and not when the rules simply took a hand', () => {
  const disagree = drawer.slice(drawer.indexOf('const handsDisagree'), drawer.indexOf('function fmtBonus'));
  // A two-handed weapon fills both hands: the engine emptying the off hand is not a mismatch to complain about.
  assert.match(disagree, /!h\.mainTwoHanded && sheet\('offHand'\) !== h\.off/);
  assert.match(disagree, /sheet\('mainHand'\) !== h\.main/);
  assert.match(drawer, /The table has not taken this change yet/);
});

test('the page only has a table grip inside a delve', () => {
  assert.match(vttScript, /const myTableHands = computed\(\(\) => \(isProving\.value \? engineClient\.me\.value\?\.hands \?\? null : null\)\)/);
  assert.match(vttTemplate, /:table-hands="myTableHands"/);
});

test('an accepted swap that drops the off hand says so, not only the refused one', () => {
  const swap = vttScript.slice(vttScript.indexOf("const res = await provingSend({ type: 'SwapWeapon'"));
  const block = swap.slice(0, swap.indexOf('} catch (err) {'));
  // The refusal still names what the table kept.
  assert.match(block, /The table kept the old hands \(\$\{kept\}\)/);
  // And the accepted one names the hand the two-handed weapon took, because the drawer's row will not.
  assert.match(block, /takes both hands — \$\{meant\} is put away/);
  assert.match(block, /if \(meant && hands && !hands\.off\)/);
});
