import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.ts';
import {
  createContext,
  getPowerSelectionsFromContext,
} from '../../packages/shared/src/interpreter/context.ts';

// The Druid's three at-will selects carry keyword filters INSIDE the select
// category ("$$CLASS,beast form,at-will,1"). The positional parser read
// "beast form" as the usage and "at-will" as the level (NaN), silently
// dropping two of the three slots — a Druid showed ONE at-will pick instead
// of three (Discord: 2026-07-23). Same shape order-shuffled on
// the Sentinel's at-will ("$$CLASS,ID_INTERNAL_CATEGORY_AT-WILL,
// !ID_FMP_CATEGORY_50,1"). Prod category shapes surveyed by
// scripts/survey-keyword-power-selects.mjs.

test('Druid: three at-will slots with beast-form filters (live prod rules shape)', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_FMP_CLASS_126', name: 'Druid', elementType: 'Class',
    rules: [
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,beast form,at-will,1' } },
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,!beast form,at-will,1' } },
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,at-will,1' } },
    ],
  } as any, ctx);
  const atWills = getPowerSelectionsFromContext(ctx).filter(s => s.usage === 'At-Will');
  assert.equal(atWills.length, 3);
  assert.deepEqual(atWills[0].keywordFilters, [{ keyword: 'beast form', negate: false }]);
  assert.deepEqual(atWills[1].keywordFilters, [{ keyword: 'beast form', negate: true }]);
  assert.equal(atWills[2].keywordFilters, undefined);
  assert.ok(atWills.every(s => s.slotLevel === 1));
});

test('Sentinel: filter-in-middle at-will restored, trailing-filter daily keeps filter', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_WOG_SENTINEL_CLASS_FEATURE_5', name: 'Level 1 Sentinel At-Will Power', elementType: 'Class Feature',
    rules: [{ tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,ID_INTERNAL_CATEGORY_AT-WILL,!ID_FMP_CATEGORY_50,1' } }],
  } as any, ctx);
  evaluateEntry({
    internalId: 'ID_WOG_SENTINEL_CLASS_FEATURE_6', name: 'Level 1 Sentinel Daily Power', elementType: 'Class Feature',
    rules: [{ tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,daily,1,!ID_FMP_CATEGORY_50' } }],
  } as any, ctx);
  const slots = getPowerSelectionsFromContext(ctx);
  const atWill = slots.find(s => s.usage === 'At-Will');
  const daily = slots.find(s => s.usage === 'Daily');
  // Previously the at-will was dropped outright (NaN level).
  assert.ok(atWill, 'Sentinel at-will slot must surface');
  assert.deepEqual(atWill!.keywordFilters, [{ keyword: 'Beast Form', negate: true }]);
  assert.ok(daily);
  assert.equal(daily!.slotLevel, 1);
  assert.deepEqual(daily!.keywordFilters, [{ keyword: 'Beast Form', negate: true }]);
});

test('feature/item-bound picks stay non-slots', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_TEST_FEATURE_BOUND', name: 'Feature-bound picks', elementType: 'Class Feature',
    rules: [
      // Wizard tome extra daily (Book of Undeniable Fire family)
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: 'ID_FMP_CLASS_9,daily,fire,10' } },
      // Martial Adaptation family — $$CLASS-prefixed but no numeric level
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,$$LEVEL,martial,daily' } },
      // Half-Elf Dilettante family
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$NOT_CLASS,at-will,1' } },
    ],
  } as any, ctx);
  assert.equal(getPowerSelectionsFromContext(ctx).length, 0);
});

test('FEAT-sourced cross-class picks DO surface (Initiate of the Old Faith)', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_FMP_FEAT_666', name: 'Initiate of the Old Faith', elementType: 'Feat',
    rules: [
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: 'ID_FMP_CLASS_126,1,at-will,beast form' } },
      { tag: 'modify', attrs: { Field: 'Power Usage', value: 'Encounter' } },
    ],
  } as any, ctx);
  const slots = getPowerSelectionsFromContext(ctx);
  assert.equal(slots.length, 1);
  assert.equal(slots[0].usage, 'Encounter');       // sibling modify applied
  assert.equal(slots[0].pickUsage, 'At-Will');     // picker lists at-wills
  assert.equal(slots[0].slotLevel, 1);
  assert.equal((slots[0] as any).classIdFilter, 'ID_FMP_CLASS_126');
  assert.ok(slots[0].keywordFilters?.some(f => f.keyword.toLowerCase() === 'beast form'));
});

test('positional shapes unchanged: standard, Essentials, role-list prefixes', () => {
  const ctx = createContext(1);
  evaluateEntry({
    internalId: 'ID_TEST_POSITIONAL', name: 'Positional shapes', elementType: 'Level',
    rules: [
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,encounter,3' } },
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$CLASS,ID_INTERNAL_CATEGORY_UTILITY,2' } },
      // ID_WOG role features carry an explicit class-id list prefix
      { tag: 'select', attrs: { type: 'Power', number: '1', Category: 'ID_FMP_CLASS_9|ID_FMP_CLASS_126,at-will,1' } },
    ],
  } as any, ctx);
  const slots = getPowerSelectionsFromContext(ctx);
  assert.equal(slots.length, 3);
  assert.deepEqual(slots.map(s => s.usage), ['Encounter', 'Utility', 'At-Will']);
  assert.ok(slots.every(s => !s.keywordFilters));
});
