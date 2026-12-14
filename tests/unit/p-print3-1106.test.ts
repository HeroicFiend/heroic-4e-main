/**
 * Lane P-PRINT3 (0.8.353, everything release 1106): the plain-function halves of the print and display items.
 *
 *  5. Conditions get ONE display name everywhere (utils/conditionDisplayName.ts). P-PRINT2's live Mark of the Vigilante
 *     run showed the engine's own words: the initiative list read "MARK OF THE VIGILANTE STANCE · CUSTOM · DEFENSEBONUS"
 *     and the hero panel "Effect (Mark of the Vigilante: Mark of the Vigilante)". The card is compiled from the prod text
 *     (b3d982e1-820e-43d5-8cb5-93f92c0cc73d, checked against /api/entries on 2026-11-06), the stance is taken in a real
 *     engine run, and the strings are read from the view the panel and the tracker mirror read.
 *  3. The running head on every printed page (utils/printRunningHead.ts + the three print layouts).
 *
 * Run: node --import tsx --test tests/unit/p-print3-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { compilePcPower } from '../../packages/shared/src/combat/compilePcPower.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import { arena, encounter, mba, monster, monsterAttack, pc, runner } from '../../packages/shared/tests/combat/harness.ts';
import {
  collapseRepeatedName, conditionDisplayName, conditionIdName, trackerConditionNames,
} from '../../packages/client/src/utils/conditionDisplayName.ts';
import { actorConditionChips, targetCardConditions } from '../../packages/client/src/components/proving/engineUi.ts';

const src = (rel: string) => fs.readFileSync(path.resolve('packages/client/src', rel), 'utf8');

// ── Item 5: condition display names ──────────────────────────────────────────────────────────────────────────────────

const AB = { str: 16, con: 12, dex: 14, int: 10, wis: 12, cha: 10 };
/** The prod card's own fields (b3d982e1-820e-43d5-8cb5-93f92c0cc73d, Dragon Magazine 426, the Vigilante theme). */
const vigilante = () => compilePcPower({
  id: 'b3d982e1-820e-43d5-8cb5-93f92c0cc73d', name: 'Mark of the Vigilante', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Fear', 'Stance'],
  className: null, target: null, attackLine: null, hitLine: null, missLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Utility', level: 1,
  effectLine: 'You assume a stance, the mark of the vigilante. Until the stance ends, you gain the following benefits.\r* Whenever you hit an enemy with a melee or ranged attack, you can mark the enemy until the end of your next turn.\r* You gain a +2 power bonus to all defenses against opportunity attacks that you provoke by moving.',
} as never, { level: 1, abilities: AB } as never).def;

function inStance() {
  const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [vigilante(), mba(10, '1d8+4', { id: 'm-mba' })] }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 300, powers: [monsterAttack('Slam', 10, 'ac', '1d8+3', { basic: 'melee' })] }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'hero', powerId: 'b3d982e1-820e-43d5-8cb5-93f92c0cc73d' });
  const me = view(r.state, 'party').combatants.find(c => c.id === 'hero')!;
  return { r, me, raw: r.state.combatants.hero };
}

test('item 5: the stance\'s engine labels are the ones P-PRINT2 saw (the reproduction this fix answers)', () => {
  const { me } = inStance();
  assert.deepEqual(me.conditions.map(c => c.kind), ['stance', 'custom', 'defenseBonus']);
  assert.equal(me.conditions[0].label, 'mark of the vigilante stance');
  assert.equal(me.conditions[1].label, 'Effect (Mark of the Vigilante: Mark of the Vigilante)');
  // What the tracker mirror wrote before: the stance label, then the bare kinds.
  const before = me.conditions.map(x => (x.kind === 'stance' ? x.label : x.kind)).join(' · ').toUpperCase();
  assert.equal(before, 'MARK OF THE VIGILANTE STANCE · CUSTOM · DEFENSEBONUS');
});

test('item 5: the hero panel reads "Mark of the Vigilante", never "Effect (Mark of the Vigilante: Mark of the Vigilante)"', () => {
  const { me } = inStance();
  const chips = actorConditionChips(me.conditions, () => null);
  const labels = chips.map(c => c.label);
  assert.deepEqual(labels, [
    'Mark of the Vigilante stance',
    'Mark of the Vigilante',
    'Defense bonus against opportunity attacks provoked by moving (Mark of the Vigilante)',
  ]);
  assert.ok(!labels.some(l => /Effect \(|: Mark of the Vigilante\)/.test(l)), labels.join(' | '));
  // The target card reads the same helper.
  assert.deepEqual(targetCardConditions(me.conditions), labels);
});

test('item 5: the initiative list reads "Mark of the Vigilante stance" — no CUSTOM, no DEFENSEBONUS', () => {
  const { me, raw } = inStance();
  // As useEngineMirrors.mirrorEncounter calls it: a stance's own benefits (their clock is the stance) fold into it.
  const owned = (x: { id: string }) => raw.conditions.find(r => r.id === x.id)?.duration.kind === 'stance';
  const names = trackerConditionNames(me.conditions, owned);
  assert.deepEqual(names, ['Mark of the Vigilante stance']);
  assert.equal(names.join(' · ').toUpperCase(), 'MARK OF THE VIGILANTE STANCE');
  // Unfolded, every chip still has a name (short form: no scope in a narrow list).
  assert.deepEqual(trackerConditionNames(me.conditions), ['Mark of the Vigilante stance', 'Mark of the Vigilante', 'Defense bonus (Mark of the Vigilante)']);
  const mirror = src('composables/useEngineMirrors.ts');
  assert.match(mirror, /conditions: \[\.\.\.trackerConditionNames\(c\?\.conditions \?\? \[\], x => raw\?\.conditions\.find\(r => r\.id === x\.id\)\?\.duration\.kind === 'stance'\)/,
    'the tracker mirror writes display names through the helper');
});

test('item 5: 4e condition ids stay ids in the tracker (quick toggles key on them) and display by their labels', () => {
  const conds = [
    { kind: 'dazed', label: 'Dazed' },
    { kind: 'custom', label: 'Effect', data: { tableCarry: 'flying' } },
    { kind: 'concealed', label: 'Concealed' },
    { kind: 'ongoing', label: 'Ongoing damage' },
  ];
  assert.deepEqual(trackerConditionNames(conds), ['dazed', 'flying', 'Concealed', 'Ongoing damage']);
  assert.equal(conditionIdName('dazed'), 'Dazed');
  assert.equal(conditionIdName('consciousDying'), 'Conscious (dying)');
  assert.equal(conditionIdName('defenseBonus'), 'Defense bonus');
  assert.equal(conditionIdName('custom'), 'Effect');
  assert.equal(conditionIdName('partialConcealment'), 'Partial Concealment');
  assert.equal(conditionIdName('someNewThing'), 'Some new thing', 'an unknown camelCase id reads as words');
  assert.equal(conditionIdName('Mark of the Vigilante stance'), 'Mark of the Vigilante stance', 'a name is left as it is');
  assert.equal(conditionIdName('marked'), 'Marked');
  const tracker = src('components/campaign/InitiativeTracker.vue');
  assert.match(tracker, /\{\{ conditionIdName\(cond\) \}\}<\/span>/, 'the row chips show the name');
  // 0.8.363 (lane C): the DM's quick picks became the token panel's ConditionPicker (names from utils/conditionTiming).
  assert.match(tracker, /<ConditionPicker/, 'the DM adds through the one picker');
  assert.match(src('components/vtt/TableEnginePanel.vue'), /\{\{ conditionDisplayName\(c\) \}\}/, 'the DM\'s engine panel chips');
});

test('item 5: other labels pass through unchanged (restrictions, labelled effects, scoped bonuses, nested brackets)', () => {
  assert.equal(conditionDisplayName({ kind: 'restricted', label: "Ghoul's grasp: cannot stand up" }), "Ghoul's grasp: cannot stand up");
  assert.equal(conditionDisplayName({ kind: 'custom', label: 'Affected by shade venom', data: { label: 'shade venom' } }), 'Affected by shade venom');
  assert.equal(conditionDisplayName({ kind: 'defenseBonus', label: 'Defense bonus (Shield)' }), 'Defense bonus (Shield)');
  assert.equal(conditionDisplayName({ kind: 'custom', label: 'Effect (Foo (bar))' }), 'Foo (bar)');
  assert.equal(conditionDisplayName({ kind: 'attackBonus', label: 'Attack bonus (Bless: Bless)' }), 'Attack bonus (Bless)');
  assert.equal(conditionDisplayName({ kind: 'stance', label: 'beast form', data: {} }), 'Beast form');
  assert.equal(conditionDisplayName({ kind: 'dazed' }), 'Dazed', 'no label: the kind\'s name');
  assert.equal(collapseRepeatedName('Hunter: Quarry'), 'Hunter: Quarry');
  assert.equal(collapseRepeatedName('Bless: bless'), 'Bless');
});

// ── Item 3: the running head on every printed page ───────────────────────────────────────────────────────────────────

test('item 3: the page counter is in the head of every page (top right); no margin copy of the name when none is given', async () => {
  const { runningHeadCss } = await import('../../packages/client/src/utils/printRunningHead.ts');
  const bare = runningHeadCss(null);
  assert.match(bare, /@top-right \{ content: "Page " counter\(page\) " of " counter\(pages\);/);
  assert.doesNotMatch(bare, /@top-left|@bottom-right|:first/, 'the layouts\' own band carries the name, on page 1 too');
  const named = runningHeadCss('Dagna — Level 25');
  assert.ok(named.includes('@top-left { content: "Dagna — Level 25";') && named.includes('@page :first { @top-left { content: none; } }'), named);
});

test('item 3: each of the three print layouts prints its name band as a repeating table header group', () => {
  const block = /@media print \{[\s\S]*$/;
  // The print sheet: the name row in .ps-thead, everything else in .ps-rest.
  const ps = src('pages/SheetPrintPage.vue');
  assert.match(ps, /<div class="ps-thead">\s*<div class="ps-name-row">/);
  assert.match(ps, /<div class="ps-rest">\s*<div class="ps-header">/);
  const psPrint = block.exec(ps.slice(ps.indexOf('/* ── Print media overrides')))?.[0] ?? '';
  assert.match(psPrint, /\.print-sheet \{ display: table; width: 100%; table-layout: fixed;/);
  assert.match(psPrint, /\.ps-thead \{ display: table-header-group; break-inside: avoid; \}/, 'Chrome repeats a header group only when it cannot break inside');
  assert.match(psPrint, /\.ps-rest \{ display: table-row-group; \}/);
  assert.match(ps, /usePrintRunningHead\(\(\) => null\);/, 'the counter in the page margin');
  // The custom sheet: name and identity line in .cps-thead; the sub line and its rule open the body.
  const cps = src('pages/SheetCustomPrintPage.vue');
  assert.match(cps, /<div class="cps-thead">\s*<div class="cps-runhead">\s*<div class="cps-name">/);
  assert.match(cps, /<div class="cps-rest">\s*<header class="cps-head">\s*<div v-if="subLine" class="cps-sub">/);
  assert.match(cps, /\.cps-sheet \{ display: table; width: 100%; table-layout: fixed;/);
  assert.match(cps, /\.cps-thead \{ display: table-header-group; break-inside: avoid; \}/);
  assert.match(cps, /usePrintRunningHead\(\(\) => null\);/, 'no margin copy of the name (Chrome printed it twice)');
  // The MM3 block (0.8.351) keeps its band and its counter.
  assert.match(src('components/sheet/CharacterStatBlock.vue'), /\.mm3-thead \{ display: table-header-group; break-inside: avoid; \}/);
  assert.match(src('pages/SheetStatBlockPage.vue'), /usePrintRunningHead\(\(\) => null\);/);
});

test('item 1: the inventory load line keeps "(Str N × 10)" on its line (WebKit and Firefox split it at phone and iPad widths)', () => {
  const inv = src('components/sheet/InventoryPanel.vue');
  assert.match(inv, /\{\{ formatPounds\(load\.normal\) \}\}&nbsp;\(Str&nbsp;\{\{ strength \}\}&nbsp;×&nbsp;10\)/);
  assert.doesNotMatch(inv, /\}\} \(Str /);
  const ps = src('pages/SheetPrintPage.vue');
  assert.match(ps, /\{\{ formatPounds\(printedInventory\.load\.normal\) \}\}&nbsp;\(Str&nbsp;/);
});

test('item 4: a granted power on the print sheet prints its own usage ("Encounter"), not the group word "Feature"', () => {
  const data = src('composables/useSheetData.ts');
  // 0.8.362 (H7cvmyZ4): the build's own usage for the power (Binding Initiate's pact powers as encounter powers) first.
  assert.match(data, /groups\['Feature'\] = grantedPowerItems\.value\.map\(p => \(\{ \.\.\.p, usage: 'Feature',\s+printedUsage: \(store\.powerUsageOverrides as Map<string, string> \| undefined\)\?\.get\(p\.id\.toLowerCase\(\)\) \?\? powerMeta\(p\.id\)\?\.usage \?\? null \}\)\);/);
  assert.match(src('pages/SheetPrintPage.vue'), /<span class="ps-power-usage">\{\{ p\.printedUsage \|\| p\.usage \}\}<\/span>/);
});
