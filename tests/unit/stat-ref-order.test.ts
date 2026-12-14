/**
 * Stat-ref-valued statadds must not go stale when later nodes bump the
 * referenced stat (tracker sv2dyhul0vWXXH8kzen3 — Great Fortitude / Iron
 * Will / Lightning Reflexes stayed +2 at all levels because the defense's
 * "+<accumulator>" value was snapshotted before the Paragon/Epic +1s).
 * resolveDeferredStatRefs is the finalize fixup, wired into all three
 * replay pipelines (builder recompute, parity, golden).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createContext, evaluateEntry, getStackedStat, resolveDeferredStatRefs,
  revalidateWearingConditions,
} from '../../packages/shared/src/interpreter/index.js';

// Real prod rule shape for the three feats (identical modulo names).
function tierFeatRules(acc: string, defense: string) {
  return [
    { tag: 'statadd', attrs: { name: acc, value: '+2' } },
    { tag: 'statadd', attrs: { name: defense, type: 'Feat', value: `+${acc}` } },
    { tag: 'statadd', attrs: { name: acc, value: '+1', requires: 'Paragon Tier' } },
    { tag: 'statadd', attrs: { name: acc, value: '+1', requires: 'Epic Tier' } },
  ];
}

const FEATS: Array<[string, string, string]> = [
  ['Great Fortitude', 'Fortitude Defense', 'ID_FMP_FEAT_145'],
  ['Iron Will', 'Will Defense', 'ID_FMP_FEAT_148'],
  ['Lightning Reflexes', 'Reflex Defense', 'ID_FMP_FEAT_149'],
];

for (const [acc, defense, id] of FEATS) {
  test(`${acc}: defense bonus scales +2/+3/+4 by tier (typed pool AND raw sum)`, () => {
    for (const [level, expected] of [[1, 2], [11, 3], [21, 4]] as const) {
      const ctx = createContext(level);
      evaluateEntry({ internalId: id, name: acc, rules: tierFeatRules(acc, defense) } as any, ctx, () => null);
      resolveDeferredStatRefs(ctx);
      assert.equal(getStackedStat(ctx, defense), expected, `${acc} L${level} typed pool`);
      assert.equal(ctx.stats.get(defense), expected, `${acc} L${level} raw sum`);
    }
  });
}

test('fixup is idempotent (second call is a no-op)', () => {
  const ctx = createContext(21);
  evaluateEntry({ internalId: 'ID_FMP_FEAT_145', name: 'Great Fortitude', rules: tierFeatRules('Great Fortitude', 'Fortitude Defense') } as any, ctx, () => null);
  resolveDeferredStatRefs(ctx);
  resolveDeferredStatRefs(ctx);
  assert.equal(getStackedStat(ctx, 'Fortitude Defense'), 4);
  assert.equal(ctx.stats.get('Fortitude Defense'), 4);
});

test('reference BEFORE any bump still works at L1 (no tier bumps fire)', () => {
  const ctx = createContext(1);
  evaluateEntry({ internalId: 'x', name: 'X', rules: tierFeatRules('Great Fortitude', 'Fortitude Defense') } as any, ctx, () => null);
  resolveDeferredStatRefs(ctx);
  assert.equal(getStackedStat(ctx, 'Fortitude Defense'), 2);
});

test('chained refs settle via fixed-point iteration', () => {
  // A = 1 (+1 later); B = +A (snapshot 1); C = +B (snapshot 1).
  // After fixup: A=2, B=2, C=2.
  const rules = [
    { tag: 'statadd', attrs: { name: 'Acc A', value: '+1' } },
    { tag: 'statadd', attrs: { name: 'Stat B', value: '+Acc A' } },
    { tag: 'statadd', attrs: { name: 'Stat C', value: '+Stat B' } },
    { tag: 'statadd', attrs: { name: 'Acc A', value: '+1' } },
  ];
  const ctx = createContext(1);
  evaluateEntry({ internalId: 'chain', name: 'Chain', rules } as any, ctx, () => null);
  resolveDeferredStatRefs(ctx);
  assert.equal(ctx.stats.get('Acc A'), 2);
  assert.equal(ctx.stats.get('Stat B'), 2);
  assert.equal(ctx.stats.get('Stat C'), 2);
});

test('a wearing-removed stat-ref bonus is NOT re-adjusted (Agile Tempest shape)', () => {
  // Real-data collision: 46 statadds are wearing-conditional AND stat-ref-
  // valued (Agile Tempest even adds an Epic Tier bump). If revalidate removes
  // the bonus, the fixup must skip it — else raw stats drift from the pool.
  const rules = [
    { tag: 'statadd', attrs: { name: 'Agile Tempest', value: '+2' } },
    // wearing-conditional reference — the character wears the WRONG armor.
    { tag: 'statadd', attrs: { name: 'Tempest Technique', value: '+Agile Tempest', wearing: 'armor:light' } },
    { tag: 'statadd', attrs: { name: 'Agile Tempest', value: '+1', requires: 'Epic Tier' } },
  ];
  const ctx = createContext(21);
  evaluateEntry({ internalId: 'at', name: 'Agile Tempest', rules } as any, ctx, () => null);
  // Equip heavy armor → the wearing:armor:light bonus must be removed.
  ctx.equipment.armor = { name: 'Plate', armorType: 'plate' } as any;
  revalidateWearingConditions(ctx);
  assert.equal(ctx.stats.get('Tempest Technique') ?? 0, 0, 'removed by revalidate');
  resolveDeferredStatRefs(ctx);
  // The fixup must NOT re-add the epic delta to the removed bonus.
  assert.equal(ctx.stats.get('Tempest Technique') ?? 0, 0, 'fixup skips removed bonus');
  assert.equal((ctx.statBonuses.get('Tempest Technique') ?? []).length, 0);
});

test('numeric and ABILITYMOD values are untouched (scope guard)', () => {
  const rules = [
    { tag: 'statadd', attrs: { name: 'Plain', value: '+3' } },
    { tag: 'statadd', attrs: { name: 'FromAbility', value: '+ABILITYMOD(dex)' } },
  ];
  const ctx = createContext(1, { Str: 10, Con: 10, Dex: 16, Int: 10, Wis: 10, Cha: 10 });
  evaluateEntry({ internalId: 'plain', name: 'Plain', rules } as any, ctx, () => null);
  const before = { plain: ctx.stats.get('Plain'), ab: ctx.stats.get('FromAbility') };
  resolveDeferredStatRefs(ctx);
  assert.equal(ctx.stats.get('Plain'), before.plain);
  assert.equal(ctx.stats.get('FromAbility'), before.ab);
});
