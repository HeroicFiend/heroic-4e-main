/**
 * Healing Surges Con-mod single-count — persona-audit finding (2026-08-08).
 *
 * The Con modifier on surges comes from the DATA: CB's Level-1 scaffolding
 * writes "Healing Surges +ABILITYMOD(Constitution)". The store's `surges`
 * computed must NOT add Con again — the old manual add double-counted Con
 * on the live path (Balin Cleric 8 Con 13 + Durable showed 11, CB-true 10;
 * hybrid F|C Con 16 showed 14, CB-true 11), while harness/replay paths
 * stayed single-counted (their context Con is still base at compute time),
 * hiding it from golden and parity.
 *
 * The store-side contract is enforced by the golden corpus (surges are
 * hard-checked per fixture, incl. L5_halfelf_warlord Con 12 → 8). This
 * unit test pins the HANDLER contract: Healing Surges statadds keep
 * applying — flat class bases, feat bonuses, and ability-mod values alike.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createContext } from '../../packages/shared/src/interpreter/context.js';
import { handleStatadd } from '../../packages/shared/src/interpreter/handlers/statadd.js';

function ctx(con = 16, wis = 18) {
  const c = createContext(1);
  c.abilities = { Str: 10, Con: con, Dex: 10, Int: 10, Wis: wis, Cha: 10 };
  return c;
}

const surgeAdd = (value: string) => ({
  tag: 'statadd',
  attrs: { name: 'Healing Surges', type: 'Level 1', value },
  children: [],
}) as any;

test('flat Healing Surges values apply (class bases, Durable)', () => {
  const r = handleStatadd(surgeAdd('+2'), ctx()) as any;
  assert.strictEqual(r.type, 'stat_bonus');
  assert.strictEqual(r.bonus.value, 2);
});

test('the Level-1 "+ABILITYMOD(Constitution)" rule applies — it IS the Con add', () => {
  const r = handleStatadd(surgeAdd('+ABILITYMOD(Constitution)'), ctx(16)) as any;
  assert.strictEqual(r.type, 'stat_bonus');
  assert.strictEqual(r.bonus.value, 3);
});

test('non-Con ability mods apply too (Zuoken\'s Centering +Wis modifier)', () => {
  const r = handleStatadd(surgeAdd('+Wisdom modifier'), ctx(16, 18)) as any;
  assert.strictEqual(r.type, 'stat_bonus');
  assert.strictEqual(r.bonus.value, 4);
});
