/**
 * Compound conditional bonuses ("wearing:X; not-wearing:Y") activate when
 * ALL parts hold — regression for a user's Berserker Arid Desert
 * report: resolveTypedBonuses matched the conditional string EXACTLY
 * against the active-conditions set, so every compound-conditional bonus
 * in the data was dead in the stacking path (the +3 AC worked unarmored
 * only because that variant rides a single-part rule).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { resolveTypedBonuses } from '../../packages/shared/src/rules/bonusStacking.js';
import { createContext, getStackedStat } from '../../packages/shared/src/interpreter/context.js';
import { handleStatadd } from '../../packages/shared/src/interpreter/handlers/statadd.js';

const bonus = (value: number, conditional: string | null) =>
  ({ value, type: 'untyped' as const, source: 'test', conditional });

test('compound conditional applies when every part is active', () => {
  const r = resolveTypedBonuses(
    [bonus(3, 'wearing:armor:cloth; not-wearing:armor:shield')],
    new Set(['wearing:armor:cloth', 'wearing:armor:light', 'not-wearing:armor:shield']),
  );
  assert.equal(r.total, 3);
});

test('compound conditional fails when any part is missing (shield equipped)', () => {
  const r = resolveTypedBonuses(
    [bonus(3, 'wearing:armor:cloth; not-wearing:armor:shield')],
    new Set(['wearing:armor:cloth', 'wearing:armor:light']), // shield on → no not-wearing key
  );
  assert.equal(r.total, 0);
});

test('single-part conditionals unchanged', () => {
  const r = resolveTypedBonuses(
    [bonus(2, 'not-wearing:armor:')],
    new Set(['not-wearing:armor:']),
  );
  assert.equal(r.total, 2);
});

test('narrative conditionals stay reminder-only (never activate)', () => {
  const r = resolveTypedBonuses(
    [bonus(2, 'against poison')],
    new Set(['wearing:armor:light', 'not-wearing:armor:shield']),
  );
  assert.equal(r.total, 0);
});

test('narrative part inside a compound also deactivates it', () => {
  const r = resolveTypedBonuses(
    [bonus(2, 'wearing:armor:light; when bloodied')],
    new Set(['wearing:armor:light']),
  );
  assert.equal(r.total, 0);
});

// End-to-end through the interpreter: the exact Arid Desert rules against
// real equipment states (the data's own compound shape).
const ARID_RULES = [
  { tag: 'statadd', attrs: { name: 'AC', value: '+3', 'not-wearing': 'armor:' } },
  { tag: 'statadd', attrs: { name: 'AC', value: '+3', wearing: 'armor:cloth', 'not-wearing': 'armor:shield' } },
];

function aridCtx(armorType: string | null, shield: boolean) {
  const ctx = createContext(1);
  ctx.equipment = {
    armor: armorType ? { internalId: 'a', name: 'Test', itemSlot: 'armor', armorType } : null,
    shield: shield ? { internalId: 's', name: 'Light Shield', itemSlot: 'shield', shieldBonus: 1 } : null,
    mainHand: null, offHand: null, implement: null,
  } as any;
  for (const node of ARID_RULES) {
    const eff = handleStatadd(node as any, ctx, 'Arid Desert');
    if (eff.type === 'stat_bonus') {
      const list = ctx.statBonuses.get(eff.stat) || [];
      list.push(eff.bonus);
      ctx.statBonuses.set(eff.stat, list);
    }
  }
  return ctx;
}

test('Arid Desert: +3 AC unarmored', () => {
  assert.equal(getStackedStat(aridCtx(null, false), 'AC'), 3);
});

test('Arid Desert: +3 AC in cloth without shield (the reported miss)', () => {
  assert.equal(getStackedStat(aridCtx('Cloth', false), 'AC'), 3);
});

test('Arid Desert: no bonus in cloth WITH shield', () => {
  assert.equal(getStackedStat(aridCtx('Cloth', true), 'AC'), 0);
});

test('Arid Desert: no bonus in leather', () => {
  assert.equal(getStackedStat(aridCtx('Leather', false), 'AC'), 0);
});

// ── Multi-part not-wearing grammar ("armor:; armor:shield" = no armor AND
// no shield — the Arid Desert unarmored clause, migration 066) ──────────
const ARID_FIXED = [
  { tag: 'statadd', attrs: { name: 'AC', value: '+3', 'not-wearing': 'armor:; armor:shield' } },
  { tag: 'statadd', attrs: { name: 'AC', value: '+3', wearing: 'armor:cloth', 'not-wearing': 'armor:shield' } },
];

function aridFixedCtx(armorType: string | null, shield: boolean) {
  const ctx = createContext(1);
  ctx.equipment = {
    armor: armorType ? { internalId: 'a', name: 'Test', itemSlot: 'armor', armorType } : null,
    shield: shield ? { internalId: 's', name: 'Light Shield', itemSlot: 'shield', shieldBonus: 1 } : null,
    mainHand: null, offHand: null, implement: null,
  } as any;
  for (const node of ARID_FIXED) {
    const eff = handleStatadd(node as any, ctx, 'Arid Desert');
    if (eff.type === 'stat_bonus') {
      const list = ctx.statBonuses.get(eff.stat) || [];
      list.push(eff.bonus);
      ctx.statBonuses.set(eff.stat, list);
    }
  }
  return ctx;
}

test('multi-part not-wearing: +3 unarmored without shield', () => {
  assert.equal(getStackedStat(aridFixedCtx(null, false), 'AC'), 3);
});

test('multi-part not-wearing: NO bonus unarmored WITH shield (the fixed edge)', () => {
  assert.equal(getStackedStat(aridFixedCtx(null, true), 'AC'), 0);
});

test('multi-part not-wearing: cloth clause still works alongside', () => {
  assert.equal(getStackedStat(aridFixedCtx('Cloth', false), 'AC'), 3);
  assert.equal(getStackedStat(aridFixedCtx('Cloth', true), 'AC'), 0);
});
