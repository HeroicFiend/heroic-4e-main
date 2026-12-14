/**
 * 0.8.353 (U-VERIFY-TABLE): the small breakages the campaign-table verification pass fixed in place.
 *
 *   1. V-CTABLE2's found-not-fixed: the monster panel never opened for a DM during "Run with the engine" — the press
 *      handler gated it on `!isProving`, and `isProving` is true at an engine-run table too. The gate is now
 *      utils/monsterPanelGate `pressOpensMonsterPanel` (not a delve), and VttPage's press calls it.
 *      Browser: scripts/check-u-verify-table-1106.mjs, "the monster panel opens for the HOSTING DM …" and "… for the
 *      NEW host".
 * Run: node --import tsx --test tests/unit/u-verify-table-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pressOpensMonsterPanel, type MonsterPanelPress } from '../../packages/client/src/utils/monsterPanelGate.ts';

const VTT = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const base: MonsterPanelPress = { isDm: true, isDelve: false, tool: 'select', isPlayerControlled: false, hasStatBlock: true };

test('1. a DM\'s press on a monster opens the panel at a by-hand table AND during an engine run (not a delve)', () => {
  assert.equal(pressOpensMonsterPanel(base), true, 'by hand / engine run: a table that is not a delve');
  assert.equal(pressOpensMonsterPanel({ ...base, isDelve: true }), false, 'a delve keeps the old rule');
  assert.equal(pressOpensMonsterPanel({ ...base, isDm: false }), false, 'a player never');
  assert.equal(pressOpensMonsterPanel({ ...base, tool: 'pan' }), false, 'only the pointer');
});

test('1. companions and DM-run PC-side creatures with a stat block still open it; a plain player hero does not', () => {
  assert.equal(pressOpensMonsterPanel({ ...base, isPlayerControlled: true, hasStatBlock: true }), true);
  assert.equal(pressOpensMonsterPanel({ ...base, isPlayerControlled: true, hasStatBlock: false }), false);
  assert.equal(pressOpensMonsterPanel({ ...base, isPlayerControlled: false, hasStatBlock: false }), true, 'unchanged: a non-player token');
});

test('1. VttPage\'s token press reads the gate with isDelve, not the old `!isProving` test', () => {
  const at = VTT.indexOf('// DM clicking any token with a stat block opens the monster panel');
  assert.ok(at > 0, 'the press block is where it was');
  const block = VTT.slice(at, at + 1200);
  assert.match(block, /pressOpensMonsterPanel\(\{\s*isDm: isDm\.value, isDelve: isDelve\.value, tool: activeTool\.value,/);
  assert.doesNotMatch(block.slice(0, block.indexOf('ensurePanel(\'monster\')')), /isDm\.value && !isProving\.value && activeTool\.value === 'select'/);
  assert.match(VTT, /import \{ (pressOpensHeroCard, )?pressOpensMonsterPanel(, touchTapOpensPopup)? \} from '\.\.\/utils\/monsterPanelGate\.js';/);
});

// 2. The Party panel's 📍 (place the token) sat in the head's flex column with the default stretch, so its hit area
//    was the panel's full width: a DM's press on that line — meant to open the character (the unlinked surge −1/+1 lives
//    there) — spawned a second token instead (V-PERM-C's probe step 5 on the merged tree, scripts/qa-tmp/out).
const PARTY = readFileSync(new URL('../../packages/client/src/components/vtt/PartyPanel.vue', import.meta.url), 'utf8');
test('2. the Party panel pin is only as wide as the pin', () => {
  // 0.8.354: the head is a grid now — portrait, names and pin share its first row — and the pin sits in the last, `auto`
  // column: as wide as the pin, as before (it had stretched across a flex column until 0.8.353 pinned it to its start).
  assert.match(PARTY, /\.pp-head \{\s*display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  assert.match(PARTY, /\.pp-head > \.pp-place \{ grid-column: 3; grid-row: 1;/);
});

test('1. at an engine table the target-tap branch (a non-hosting DM tab, an engine-played creature) also opens the panel', () => {
  const at = VTT.indexOf('// 0.8.353 (U-VERIFY-TABLE): at an engine-run table a DM\'s tap that lands here');
  assert.ok(at > 0);
  const block = VTT.slice(at - 200, at + 600);
  assert.match(block, /toggleTokenSelected\(token\.id\);/, 'the mark is kept');
  assert.match(block, /if \(isEngineTable\.value && pressOpensMonsterPanel\(/);
  assert.match(block, /ensurePanel\('monster'\);/);
});

// 3. The table item browser was look-up only during "Run with the engine" at a campaign TABLE, with the delve's text
//    ("A delve plays copies of the characters … the Loot list on the room card") — it read isProving.
test('3. the table item browser is look-up only in a delve, not at an engine-run table', () => {
  assert.match(VTT, /<TableItemBrowser[\s\S]{0,200}:lookup-only="isDelve"/);
  assert.doesNotMatch(VTT, /:lookup-only="isProving"/);
  // Update 2 (A2): the browser's button is a line of the Table menu; its words still follow the delve, not the engine.
  assert.match(VTT, /hint: isDelve\.value \? 'Look up any item \(a delve plays copies, so nothing is added mid-run\)'/);
});
