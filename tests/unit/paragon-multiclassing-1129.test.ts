/**
 * zkYg1hhH (second half) — "paragon multiclassing is not available".
 *
 * The data (mirror and prod, 2026-11-29): ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING, prerequisite "Any multiclass
 * encounter feat, Any multiclass daily feat, Any multiclass utility feat", rules:
 *   replace name="at-will paragon multiclassing swap" Level="11" optional multiclass="At-Will" requires="!Psionic First Class|Psionic Second Class"
 *   select Power Category="$$MULTICLASS,encounter,7" (requires the same)
 *   select Power Level="12" Category="$$MULTICLASS,utility,10"
 *   select Power Level="20" Category="$$MULTICLASS,daily,19"
 *   (+ psionic variants: "$$MULTICLASS,at-will,7", "$$MULTICLASS,at-will,1", +2 power points; Paragon Hybrid Talent for a hybrid)
 * The server read "any multiclass encounter feat" as a class named "encounter", so the path was refused for everyone;
 * the "$$MULTICLASS" picks surfaced as ordinary slots listing the character's OWN class.
 *
 * Run: node --import tsx --test tests/unit/paragon-multiclassing-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.ts';
import { createContext, getPowerSelectionsFromContext } from '../../packages/shared/src/interpreter/context.ts';
import { evaluatePrereqs } from '../../packages/shared/src/interpreter/prereqs.ts';
import { checkFeatEligibility, type BuildContext } from '../../packages/server/src/services/builder.js';
import { multiclassSwapUsageList } from '../../packages/client/src/composables/useEligibilityParams.ts';
import { swapQuotaByUsage } from '../../packages/client/src/utils/multiclassSwapQuota.ts';

const PMC_PREREQ = 'Any multiclass encounter feat, Any multiclass daily feat, Any multiclass utility feat';
const PMC = {
  internalId: 'ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING', name: 'Paragon Multiclassing', elementType: 'Paragon Path',
  rules: [
    { tag: 'replace', attrs: { name: 'at-will paragon multiclassing swap', Level: '11', optional: 'true', requires: '!Psionic First Class|Psionic Second Class', multiclass: 'At-Will' } },
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT', type: 'Feat', Level: '11', requires: 'ID_INTERNAL_CLASS_HYBRID' } },
    { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$MULTICLASS,encounter,7', requires: '!Psionic First Class|Psionic Second Class' } },
    { tag: 'select', attrs: { type: 'Power', Level: '12', number: '1', Category: '$$MULTICLASS,utility,10' } },
    { tag: 'select', attrs: { type: 'Power', Level: '20', number: '1', Category: '$$MULTICLASS,daily,19' } },
    { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$MULTICLASS,at-will,1', requires: 'Psionic First Class&(!Psionic Second Class)' } },
  ],
};
const swapFeat = (id: string, name: string, usage: string) => ({
  internalId: id, name, elementType: 'Feat',
  rules: [1, 2, 3].map(l => ({ tag: 'replace', attrs: { name: `${usage.toLowerCase()} swap`, Level: String(l), optional: 'true', multiclass: usage } })),
});

test('the path\'s picks are multiclass picks at the printed levels: encounter ≤7 at 11, utility ≤10 at 12, daily ≤19 at 20', () => {
  const at = (lvl: number) => { const ctx = createContext(lvl); evaluateEntry(PMC as any, ctx); return getPowerSelectionsFromContext(ctx); };
  const s11 = at(11);
  assert.deepEqual(s11.map(s => [s.usage, s.slotLevel, s.multiclassPick]), [['Encounter', 7, true]]);
  assert.deepEqual(at(12).map(s => [s.usage, s.slotLevel]), [['Encounter', 7], ['Utility', 10]]);
  const s20 = at(20);
  assert.deepEqual(s20.map(s => [s.usage, s.slotLevel]), [['Encounter', 7], ['Utility', 10], ['Daily', 19]]);
  assert.ok(s20.every(s => s.multiclassPick === true));
  // The at-will swap rides the same one-power quota as the swap feats (utils/multiclassSwapQuota).
  const ctx = createContext(11); evaluateEntry(PMC as any, ctx);
  assert.equal(swapQuotaByUsage(ctx.replacements as any).get('at-will'), 1);
  // An ordinary class pick is not a multiclass pick.
  const own = createContext(1);
  evaluateEntry({ internalId: 'C', name: 'C', elementType: 'Class', rules: [{ tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,encounter,1' } }] } as any, own);
  assert.equal(getPowerSelectionsFromContext(own)[0].multiclassPick, undefined);
});

test('the server reads "Any multiclass encounter feat" as the power-swap feat of that usage, not a class', () => {
  const ctx = (usages: string[] | undefined, targets = ['Fighter']): BuildContext => ({
    level: 11, multiclassTargets: targets, ...(usages ? { multiclassSwapUsages: usages } : {}),
  } as BuildContext);
  assert.equal(checkFeatEligibility(PMC_PREREQ, null, 11, ctx(['daily', 'encounter', 'utility'])).eligible, true);
  const noAdept = checkFeatEligibility(PMC_PREREQ, null, 11, ctx(['encounter', 'utility']));
  assert.equal(noAdept.eligible, false);
  assert.equal(noAdept.note, 'Requires a multiclass feat that swaps a daily power');
  // An older client that does not send the usages: unchecked, never refused as a class called "encounter".
  const old = checkFeatEligibility(PMC_PREREQ, null, 11, ctx(undefined));
  assert.equal(old.eligible, true);
  assert.match(old.note ?? '', /^Unchecked: /);
  // No multiclass feat at all: refused.
  assert.equal(checkFeatEligibility(PMC_PREREQ, null, 11, ctx(undefined, [])).eligible, false);
  // A class clause still reads as a class.
  assert.equal(checkFeatEligibility('Any multiclass warlord feat', null, 11, ctx(['encounter'])).eligible, false);
  assert.equal(checkFeatEligibility('Any multiclass fighter feat', null, 11, ctx(['encounter'])).eligible, true);
});

test('the shared prerequisite reader reads the same clause off the swap feats\' replace rows', () => {
  const ctx = createContext(11);
  evaluateEntry(swapFeat('ID_FMP_FEAT_339', 'Novice Power', 'Encounter') as any, ctx);
  evaluateEntry(swapFeat('ID_FMP_FEAT_340', 'Acolyte Power', 'Utility') as any, ctx);
  assert.equal(evaluatePrereqs(PMC_PREREQ, ctx).eligible, false);
  evaluateEntry(swapFeat('ID_FMP_FEAT_341', 'Adept Power', 'Daily') as any, ctx);
  assert.equal(evaluatePrereqs(PMC_PREREQ, ctx).eligible, true);
});

test('the client sends the usages its swap feats swap with every path query', () => {
  assert.deepEqual(multiclassSwapUsageList({ multiclassSwapUsages: new Set(['utility', 'Encounter', 'daily']) }), ['daily', 'encounter', 'utility']);
  assert.deepEqual(multiclassSwapUsageList({}), []);
  const src = fs.readFileSync('packages/client/src/composables/useEligibilityParams.ts', 'utf8');
  assert.match(src, /params\.set\('multiclassSwapUsages', multiclassSwapUsageList\(store\)\.join\(','\)\)/);
  const route = fs.readFileSync('packages/server/src/routes/builder.ts', 'utf8');
  assert.match(route, /multiclassSwapUsages: list\(q\.multiclassSwapUsages, true\) \?\? \[\]/);
});

test('the Powers step lists only the multiclass class in a Paragon Multiclassing pick, up to its level, outside the swap quota', () => {
  const step = fs.readFileSync('packages/client/src/components/builder/steps/PowersStep.vue', 'utf8');
  assert.match(step, /const queryNames: Array<string \| null> = pmcSlot\s*\? \(pmcName \? \[pmcName\] : \[\]\)/);
  assert.match(step, /if \(pmcSlot\) \{\s*const scoped = \(store\.paragonMulticlassClassName \?\? ''\)\.toLowerCase\(\);/);
  assert.match(step, /&& activeSlotObj\?\.pickUsage !== 'At-Will' && !pmcSlot\) \{/);
  assert.match(step, /if \(swapExemptSlot\(s\)\) exempt\.add/);
  // The at-will swap (Paragon Multiclassing's) lists the multiclass class's at-wills: the swap endpoint has no at-will.
  assert.match(step, /const mcPath = atWill \? 'powers' : 'multiclass-powers';/);
});
