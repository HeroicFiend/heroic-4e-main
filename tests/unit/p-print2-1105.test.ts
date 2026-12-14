/**
 * Lane P-PRINT2 (0.8.351, everything release 1105): the print / sheet items that are plain functions.
 *
 *  1. A parenthetical stays on the line of the number or word it qualifies (the 0.8.318 owed note "damage
 *     parentheticals print on their own line"). Reproduced headless (scripts/qa-tmp/print-probe-1105.mjs) in
 *     Chromium, WebKit and Firefox: "ongoing 10 acid damage" ⏎ "(save ends).", "lightning damage" ⏎ "(3d6+8).",
 *     "your Intelligence modifier" ⏎ "(18) poison damage", "Perception 24" ⏎ "(passive)". The display formatter glues
 *     the "(" to what comes before it with a no-break space, and a short parenthetical whole.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepParentheticals, NBSP } from '../../packages/client/src/utils/keepParentheticals.ts';

const show = (s: string) => s.replace(/ /g, '·');

test('item 1: the space before a parenthetical becomes a no-break space (damage, modifiers, save ends)', () => {
  assert.equal(show(keepParentheticals('2d8 + 7 lightning damage (3d6+8).')), '2d8 + 7 lightning damage·(3d6+8).');
  assert.equal(show(keepParentheticals('ongoing 10 acid damage (save ends).')), 'ongoing 10 acid damage·(save·ends).');
  assert.equal(show(keepParentheticals('10 + your Intelligence modifier (18) poison damage')), '10 + your Intelligence modifier·(18) poison damage');
  assert.equal(show(keepParentheticals('2d12+9 damage (brutal 1)')), '2d12+9 damage·(brutal·1)');
  assert.equal(show(keepParentheticals('+4 damage (+2 vs. bloodied)')), '+4 damage·(+2·vs.·bloodied)');
});

test('item 1: a long parenthetical keeps its "(" and first word with what it qualifies, and still wraps inside', () => {
  const out = keepParentheticals('you gain 7 temporary hit points (Con modifier; requires Endurance training, see the feat).');
  assert.ok(out.startsWith(`you gain 7 temporary hit points${NBSP}(Con modifier; requires`), show(out));
  assert.ok(/requires Endurance training, see the feat\)\.$/.test(out), 'inner spaces of a long parenthetical stay breakable');
});

test('item 1: newlines, text with no parenthetical, and a leading parenthetical are left alone', () => {
  assert.equal(keepParentheticals('Hit: 1d8 damage.\nEffect: (none)'), `Hit: 1d8 damage.\nEffect:${NBSP}(none)`);
  assert.equal(keepParentheticals('no brackets here'), 'no brackets here');
  assert.equal(keepParentheticals('(save ends)'), `(save${NBSP}ends)`);
  assert.equal(keepParentheticals(null), '');
  assert.equal(keepParentheticals(undefined), '');
  // A line break before the "(" is the text's own; only spaces and tabs are glued.
  assert.equal(keepParentheticals('damage\n(save ends)'), `damage\n(save${NBSP}ends)`);
});

test('item 1: nested brackets are not glued whole, but the opening "(" still sticks', () => {
  const out = keepParentheticals('a burst (2 squares (3 if bloodied)) here');
  assert.ok(out.startsWith(`a burst${NBSP}(2 squares${NBSP}(3${NBSP}if${NBSP}bloodied))`), show(out));
});

// ── Item 1: every card template prints its lines through the formatter ──────────────────────────────────────────────
import { readFileSync } from 'node:fs';
import { cardText } from '../../packages/client/src/utils/keepParentheticals.ts';
const src = (rel: string) => readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8');

test('item 1 + 4: cardText turns the compendium\'s bare CR into a space before gluing (Firefox and WebKit drew it as nothing)', () => {
  assert.equal(show(cardText('equal to your Constitution\rmodifier (+6).')), 'equal to your Constitution modifier·(+6).');
  assert.equal(cardText('a\r\nb'), 'a\r\nb', 'a CRLF pair is a real line break, left alone');
});

test('item 1: the sheet card, the Studio cards, the session card, the MM3 block, the custom and print sheets use it', () => {
  for (const [rel, re] of [
    ['components/cards/PowerCardV3.vue', /kp\(power\.computedHit\.replace/],
    ['components/powercards/PowerCardClassic.vue', /kp\(card\.hit\)/],
    ['components/powercards/PowerCardModern.vue', /kp\(card\.hit\)/],
    ['components/session/PowerCardInteractive.vue', /kp\(row\.text\)/],
    ['components/sheet/CharacterStatBlock.vue', /kp\(line\.text\)/],
    ['pages/SheetCustomPrintPage.vue', /kp\(line\.text\)/],
    ['pages/SheetPrintPage.vue', /kp\(p\.displayText\)/],
  ] as const) assert.match(src(rel), re, rel);
  assert.match(src('components/sheet/CharacterStatBlock.vue'), /passivePerception \}\}&nbsp;\(passive\)/);
});

// ── Item 2: a print-sheet power row and a table row never split across a page ──────────────────────────────────────
test('item 2: the print sheet keeps a power row and a table row whole in print', () => {
  const css = src('pages/SheetPrintPage.vue');
  assert.match(css, /\.ps-power, \.ps-skill-table tr, \.ps-loadout-table tr, \.ps-ab-table tr \{ break-inside: avoid; page-break-inside: avoid; \}/);
  // Firefox's own PDF sliced a power row through a text line inside the 280px | 1fr grid: on paper the halves are
  // floats in every engine now, not only where WebKit was detected.
  const print = css.slice(css.indexOf('@media print'));
  assert.match(print, /\n  \.ps-columns \{ display: block; \}/);
  assert.match(print, /\n  \.ps-left \{ float: left; width: 280px; \}/);
  assert.match(print, /\n  \.ps-right \{ margin-left: 286px; \}/);
  assert.doesNotMatch(print, /\.ps--split \.ps-left/, 'no longer WebKit-only');
});

// ── Item 3: the MM3 block's name band is a print table header group; the margin copy of the name is gone ───────────
test('item 3: the MM3 name band repeats as a table header group in print, and the page counter stays', async () => {
  const sb = src('components/sheet/CharacterStatBlock.vue');
  assert.match(sb, /<div class="mm3-thead">\s*<div class="mm3-head">/, 'the name band sits in the header group');
  assert.match(sb, /<div class="mm3-rest">/, 'everything after it sits in the row group');
  assert.match(sb, /\.mm3 \{ display: table; width: 100%; table-layout: fixed;/);
  assert.match(sb, /\.mm3-thead \{ display: table-header-group;/);
  assert.match(sb, /\.mm3-rest \{ display: table-row-group; \}/);
  const page = src('pages/SheetStatBlockPage.vue');
  assert.match(page, /usePrintRunningHead\(\(\) => null\);/, 'the stat block page no longer puts the name in the page margin');
  const { runningHeadCss } = await import('../../packages/client/src/utils/printRunningHead.ts');
  const css = runningHeadCss(null);
  assert.match(css, /@top-right \{ content: "Page " counter\(page\) " of " counter\(pages\)/, 'Page N of M stays');
  assert.doesNotMatch(css, /@top-left/, 'no margin copy of the name');
});

// ── Item 4: the Mage's Spellbook grid on the MM3 block (a modify value, not a field) reads as a line ────────────────
test('item 4: the Mage\'s Spellbook card\'s only field (not a known line) reads as a line, not <table> markup', async () => {
  const { collectExtraLines } = await import('../../packages/client/src/components/powercards/types.ts');
  // The prod card (9374e29c-76cd-46b0-96af-062f1a1820ce) as /api/entries prints it, cut to three rows.
  const fields = {
    Level: '1', Display: 'Mage Spellbook', 'Power Usage': 'At-Will',
    Spellbook: '<table>Level\tEncounter\tDaily\tUtility\r   1            1           1         0\r   2            1           1         1\r  3-4          2           1         1</table>',
  };
  const consumed = new Set(['Hit', 'Miss', 'Effect', 'Special', 'Trigger', 'Requirement', 'Prerequisite', 'Prerequisites', 'Attack', 'Target']);
  assert.deepEqual(collectExtraLines(fields, consumed), [
    { key: 'Spellbook', label: 'Spellbook', text: 'Encounter / Daily / Utility by level: 1: 1/1/0; 2: 1/1/1; 3-4: 2/1/1' },
  ]);
});

// ── Item 6: an area attack's numbers on the sheet card are per target ───────────────────────────────────────────────
test('item 6: close/area attack types are recognised; the expected-damage line says per target', async () => {
  const { isAreaAttackType, formatDprLine, dprEstimate } = await import('../../packages/client/src/utils/dpr.ts');
  for (const t of ['Close burst 1', 'Area burst 2 within 10', 'Close blast 3', 'Area wall 8 within 10', 'close burst 5']) assert.ok(isAreaAttackType(t), t);
  for (const t of ['Melee weapon', 'Ranged 10', 'Personal', 'Melee touch', null, undefined, '']) assert.ok(!isAreaAttackType(t), String(t));
  const e = dprEstimate({ attackTotal: 12, defense: 'Reflex', damageExpr: '2d6+5', level: 5 })!;
  assert.match(formatDprLine(e, { perTarget: true }), /~[\d.]+ expected damage per target$/);
  assert.doesNotMatch(formatDprLine(e), /per target/, 'a single-target card is unchanged');
  const pm = src('composables/usePowerMath.ts');
  assert.match(pm, /formatDprLine\(est, \{ perTarget: isAreaAttackType\(opts\.attackType\) \}\)/);
  assert.match(src('composables/useSheetPowerCards.ts'), /\{ attackType: d\.attackTypeDetail \?\? powerArg\.attackType \}\);/);
  const ipc = src('components/session/PowerCardInteractive.vue');
  assert.match(ipc, /<template v-if="isArea"> to each target<\/template>/, 'the session card\'s rolled damage says it is each target\'s');
  assert.match(ipc, /damage\$\{isArea\.value \? ' \(each target\)' : ''\}/, 'and the roll\'s label (the log) does too');
});

// ── Item 4: the differences between the three engines' prints that were ours ───────────────────────────────────────
test('item 4: powers list in slot order, whatever order the saved picks came back in', () => {
  // The comparator from useSheetData.powersByUsage, run on a scrambled pick map.
  const code = src('composables/useSheetData.ts');
  assert.match(code, /const picks = Object\.entries\(store\.activePowerSelections\)\s*\.sort\(/);
  const slotIndex = (k: string): number => { const n = Number(k.slice(k.lastIndexOf(':') + 1)); return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER; };
  const cmp = ([a]: [string, unknown], [b]: [string, unknown]) => {
    const ua = a.slice(0, a.lastIndexOf(':')), ub = b.slice(0, b.lastIndexOf(':'));
    return ua === ub ? slotIndex(a) - slotIndex(b) : (ua < ub ? -1 : 1);
  };
  assert.ok(code.includes('return ua === ub ? slotIndex(a) - slotIndex(b) : (ua < ub ? -1 : 1);'), 'the test runs the page\'s own comparator');
  const scrambled = Object.entries({ 'Encounter:2': 'c', 'Daily:1': 'y', 'Encounter:0': 'a', 'Daily:0': 'x', 'Encounter:10': 'd', 'Encounter:1': 'b' });
  const order = scrambled.sort(cmp).map(([k]) => k);
  assert.deepEqual(order.filter(k => k.startsWith('Encounter')), ['Encounter:0', 'Encounter:1', 'Encounter:2', 'Encounter:10']);
  assert.deepEqual(order.filter(k => k.startsWith('Daily')), ['Daily:0', 'Daily:1']);
});

test('item 4: the MM3 power glyph asks for text presentation (WebKit drew the crossed swords as a colour emoji)', () => {
  const sb = src('components/sheet/CharacterStatBlock.vue');
  assert.match(sb, /\{\{ iconOf\(p\) \}\}&#xFE0E;<\/span>/);
  assert.match(sb, /\.mm3-icon \{[^}]*font-variant-emoji: text;/);
});
