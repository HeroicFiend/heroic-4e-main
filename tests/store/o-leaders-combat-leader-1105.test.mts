/**
 * 0.8.351 lane O-LEADERS (7WcnrZqHDahRkqzHIV0U / WaAyQCMNDjHQzH3krCr7 — the D-RUNS A1 gap): Combat Leader's
 * initiative bucket with Combat Commander, through the REAL store.
 *
 * Prod text (read 2026-11-05):
 *   Combat Leader (a245fe0b-e5ef-4f2e-ae1b-2973ec75477d): "You and each ally within 10 squares who can see and hear you
 *     gain a +2 power bonus to initiative." Rules: statadd "Combat Leader" +2 type="Combat Leader"; statadd "Initiative
 *     Misc" +Combat Leader type="Power".
 *   Combat Commander (266f9bff-a953-4a2a-90d3-e5f544360c50): "The bonus to initiative granted by your Combat Leader class
 *     feature is now equal to your Charisma modifier or your Intelligence modifier, whichever is higher." Rules: statadd
 *     "Combat Leader" +Charisma modifier type="Combat Leader"; statadd "Combat Leader" +Intelligence modifier
 *     type="Combat Leader".
 * The three rows share the XML type "Combat Leader" — the original Character Builder's way of saying they do not stack
 * (the highest counts). The interpreter mapped the unknown type to untyped, and untyped stacks.
 *
 * A level-11 Half-Elf Warlord (no names; a build trimmed to the rules): Cha 20 (+5), Int 16 (+3).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/o-leaders-combat-leader-1105.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const payload = (feats: Array<{ name: string; internalId: string }>): Any => ({
  version: 3, level: 11,
  raceInternalId: 'ID_FMP_RACE_6', classInternalId: 'ID_FMP_CLASS_8',
  baseAbilities: { Str: 16, Con: 12, Dex: 10, Int: 16, Wis: 10, Cha: 18 },
  resolvedChoices: { 'Race Ability Bonus:ID_FMP_RACE_6': 'Charisma', 'Language:ID_FMP_RACE_6': 'ID_FMP_LANGUAGE_2', 'Class Feature:ID_FMP_CLASS_FEATURE_2286_FIX': 'ID_FMP_CLASS_FEATURE_443' },
  trainedSkills: [], selectedPowers: {},
  selectedFeats: feats.map((f, i) => ({ ...f, id: `feat-${i}` })),
  selectedEquipment: [],
});

async function seat(p: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload(JSON.parse(JSON.stringify(p)), 'o-leaders combat leader', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

const hybrid = (feats: Array<{ name: string; internalId: string }>): Any => ({
  version: 3, level: 11, classInternalId: 'ID_INTERNAL_CLASS_HYBRID', raceInternalId: 'ID_FMP_RACE_7',
  baseAbilities: { Str: 16, Con: 12, Dex: 10, Int: 15, Wis: 10, Cha: 17 },
  resolvedChoices: { 'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0': 'ID_FMP_HYBRID_CLASS_354', 'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:1': 'ID_FMP_HYBRID_CLASS_359', 'Race Ability Bonus:ID_FMP_RACE_7': 'Charisma', 'Class Feature:ID_FMP_CLASS_FEATURE_2427': 'ID_FMP_CLASS_FEATURE_2464',
    'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:0': 'Str', 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:1': 'Cha', 'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:0': 'Str', 'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:1': 'Cha' },
  trainedSkills: [], selectedPowers: {}, acquiredRituals: [],
  selectedFeats: feats.map((f, i) => ({ ...f, id: `feat-${i}` })),
  selectedEquipment: [],
});
test('a level-11 warlord (Cha +5, Int +3) with Combat Commander: Combat Leader is the higher modifier, 5', async () => {
  const cc = await seat(payload([{ name: 'Combat Commander', internalId: 'ID_FMP_FEAT_311' }]));
  assert.equal(cc.stats.get('Charisma modifier'), 5);
  assert.equal(cc.stats.get('Combat Leader'), 5);
  assert.equal(cc.stats.get('Initiative Misc'), 5);
});

test('the same warlord without the feat: Combat Leader is 2', async () => {
  const plain = await seat(payload([]));
  assert.equal(plain.stats.get('Combat Leader'), 2);
  assert.equal(plain.stats.get('Initiative Misc'), 2);
});

test('a hybrid paladin|warlord whose Cha and Int modifiers grew after 1st level (Cha +4 → +6, Int +2 → +3): Combat Leader is 6, not 7', async () => {
  const store = await seat(hybrid([{ name: 'Combat Commander', internalId: 'ID_FMP_FEAT_311' }]));
  assert.equal(store.stats.get('Charisma modifier'), 6);
  assert.equal(store.stats.get('Intelligence modifier'), 3);
  assert.equal(store.stats.get('Combat Leader'), 6, 'max(2, Cha 6, Int 3) — the rows share the type "Combat Leader"');
  assert.equal(store.stats.get('Initiative Misc'), 6);
  const stamp = store.cachedStatsSnapshot();
  assert.ok((stamp.initiativeMisc ?? []).some((r: Any) => /Combat Leader/.test(r.source) && r.value === 6), JSON.stringify(stamp.initiativeMisc));
});
