/**
 * 0.8.353 (lane O-ITEMS2 — lIaMPYTEGukkq3SOTukQ: Bracers of Archery) — the magic item daily allowance on
 * the sheet and the campaign table, a consumable stack's partial count kept, and the plain (non-session) sheet's used toggle.
 *
 * Run: node --import tsx --test tests/unit/o-items2-1106-sheet.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { itemDailyBudgetView, overItemDailyAllowance } from '../../packages/client/src/utils/itemDailyBudgetView.ts';
import { extendedRestPatch } from '../../packages/shared/src/rules/liveState.ts';
import { itemDailyAllowance, keepConsumedMarks } from '../../packages/shared/src/rules/itemDailyBudget.ts';

const src = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('the allowance line (one rule for the delve, the sheet and the table)', () => {
  it('heroic 1, paragon 2, epic 3, one more per milestone', () => {
    assert.deepEqual([itemDailyAllowance(1, 0), itemDailyAllowance(10, 1), itemDailyAllowance(11, 0), itemDailyAllowance(26, 1)], [1, 2, 2, 4]);
  });
  it('counts the item daily cards marked used — Bracers used at level 26: 1 of 3', () => {
    const v = itemDailyBudgetView(26, 0, ['item:row-bracers:0', 'item:row-cloak:0'], { 'item:row-bracers:0': true, 'item:row-other:0': true });
    assert.deepEqual(v, { text: 'Magic item dailies: 1 of 3 used', spent: false, used: 1, allowance: 3 });
  });
  it('spent: the line says so, and one more use is warned about (not refused)', () => {
    const used = new Set(['item:a:0']);
    const v = itemDailyBudgetView(5, 0, ['item:a:0', 'item:b:0'], used)!;
    assert.equal(v.spent, true);
    assert.match(v.text, /1 of 1 used — none left/);
    assert.equal(overItemDailyAllowance(v, 'item:b:0', ['item:a:0', 'item:b:0'], false), true);
    assert.equal(overItemDailyAllowance(v, 'item:a:0', ['item:a:0', 'item:b:0'], true), false, 'un-marking is never warned about');
  });
  it('no item daily carried: no line', () => {
    assert.equal(itemDailyBudgetView(5, 0, [], {}), null);
  });
});

describe('a consumable stack keeps its count', () => {
  it('an extended rest keeps consumed:<row> marks (a drunk potion is gone) and clears the rest', () => {
    const patch = extendedRestPatch({ maxHp: 30, powersUsed: { 'consumed:potions': true, 'item:bracers:0': true, 'pw-daily': true }, powerUsesSpent: { 'consumed:potions2': 2, 'pw-two': 1 } } as never);
    assert.deepEqual(patch.powersUsed, { 'consumed:potions': true });
    assert.deepEqual(patch.powerUsesSpent, { 'consumed:potions2': 2 });
    assert.deepEqual(keepConsumedMarks({ a: 1, 'consumed:x': 2 }), { 'consumed:x': 2 });
  });
  it('the table writes the partial count to the live doc and reads it back (usePowerUsage)', () => {
    const s = src('packages/client/src/composables/usePowerUsage.ts');
    assert.match(s, /usesSpent\.value = \{ \.\.\.usesSpent\.value, \[powerId\]: n \};/);
    assert.match(s, /consumedCounts\.value = new Map\(Object\.entries\(powerUsesSpent \?\? \{\}\)\.filter\(\(\[k, v\]\) => k\.startsWith\('consumed:'\)/);
    // (merged with B-HYB3's extended-rest rule: the day's poison vials are prepared again, so their counts go.)
    assert.match(s, /usesSpent\.value = Object\.fromEntries\(Object\.entries\(usesSpent\.value\)\.filter\(\(\[k\]\) => k\.startsWith\('consumed:'\) && !k\.startsWith\('consumed:poison:'\)\)\);/);
  });
});

describe('the plain sheet\'s used toggle and the allowance line (source pins)', () => {
  const sheet = src('packages/client/src/pages/SheetResponsivePage.vue');
  it('the owner\'s plain sheet reads the live doc without a session and toggles the table\'s entry', () => {
    assert.match(sheet, /live\.watchOutsideSession\(id,/);
    assert.match(sheet, /live\.toggleUsedOutsideSession\(v3Store\.charId, p\.id\)/);
    assert.match(sheet, /data-testid="sheet-item-used-toggle"/);
    assert.match(sheet, /String\(usage\) === 'Item' && \/daily\|encounter\/i\.test/);
  });
  it('the Item group shows the allowance line in and out of a session', () => {
    assert.match(sheet, /data-testid="sheet-item-dailies"/);
  });
  it('the live doc helper writes powersUsed in a transaction, creating the doc first', () => {
    const live = src('packages/client/src/composables/useLiveState.ts');
    assert.match(live, /async function toggleUsedOutsideSession\(charId: string, powerId: string\)/);
    assert.match(live, /await initializeLiveDoc\(charId\);\s*\n\s*const db = getDb\(\);/);
  });
  it('the table: the Gear tab shows the line; a use past the allowance is told', () => {
    assert.match(src('packages/client/src/components/vtt/CharacterDrawer.vue'), /data-testid="gear-item-dailies"/);
    const vtt = src('packages/client/src/pages/VttPage.vue');
    assert.match(vtt, /:item-daily-budget="isProving \? null : tableItemDailyBudget"/);
    assert.match(vtt, /overItemDailyAllowance\(tableItemDailyBudget\.value, power\.id, tableItemDailyIds\.value/);
  });
});
