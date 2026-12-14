/**
 * 0.8.351 (B-RULES2, owed 27 — armor with no category): a barding worn in the armor slot is judged by its own data.
 *
 * Heavy Barding (ID_FMP_ARMOR_52, prod 2026-11-05): Armor Type "Light", NO Armor Category, Check -2, Speed -1, Armor
 * Bonus 2; its rules gate "-2 attack rolls / -2 Reflex Defense" on `!Armor Proficiency ()` — a proficiency nobody
 * holds. Before, the missing category read as "cannot say" and no non-proficiency penalty applied. The check and speed
 * penalties ride the row's own Check/Speed columns (they always did — asserted here so the barding is covered).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules2-barding-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { getStackedStatBreakdown } from '../../packages/shared/src/interpreter/context.js';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';

const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

const statadd = (attrs: Record<string, string>) => ({ tag: 'statadd', attrs, children: [] });
// The prod row (fields + the entry-bundle's rule nodes).
const HEAVY_BARDING = {
  id: '9e4a4ba7-5a7f-4356-9a51-cb76f2759a49', internalId: 'ID_FMP_ARMOR_52', name: 'Heavy Barding',
  armorType: 'Light', armorBonus: 2, checkPenalty: -2, speedPenalty: -1,
  rawRules: [
    statadd({ name: 'Armor Class', type: 'Armor', value: '2' }),
    statadd({ name: 'Armor Penalty', type: '', value: '-2' }),
    statadd({ name: 'Speed', type: 'Armor', value: '-1' }),
    statadd({ name: 'attack rolls', value: '-2', requires: '!Armor Proficiency ()' }),
    statadd({ name: 'Reflex Defense', value: '-2', requires: '!Armor Proficiency ()' }),
  ],
};

async function seat(rows: Any[]) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 5, classInternalId: FIGHTER,
    baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 10 },
    resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {},
    selectedEquipment: rows,
  }, 'b-rules2 barding', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

const terms = (store: Any, stat: string) =>
  getStackedStatBreakdown(store.context, stat).active.map((b: Any) => `${b.source}|${b.value}`);
const allAttack = (store: Any) => (store.context.statBonuses.get(':attack') ?? []).map((b: Any) => `${b.source}|${b.value}`);

test('a fighter in heavy barding: +2 AC, -2 Reflex and -2 to attack rolls (no proficiency covers it), check -2, speed -1', async () => {
  const f = await seat([{ ...HEAVY_BARDING, equippedSlot: 'armor' }]);
  const bare = await seat([]);
  assert.ok(terms(f, 'AC').includes('Heavy Barding|2'), terms(f, 'AC').join(' '));
  assert.equal(f.defenses.reflex, bare.defenses.reflex - 2, 'Reflex -2 once');
  assert.deepEqual(allAttack(f), ['Heavy Barding (not proficient)|-2']);
  const stamp = f.cachedStatsSnapshot();
  assert.equal(stamp.speed, bare.cachedStatsSnapshot().speed - 1, 'speed -1');
  assert.equal(stamp.skillMods.Athletics, bare.cachedStatsSnapshot().skillMods.Athletics - 2, 'check -2 on a Str skill');
  assert.equal(stamp.skillMods.Insight, bare.cachedStatsSnapshot().skillMods.Insight, 'no check penalty on a Wis skill');
});

test('the uncategorised rule reads only the data\'s empty-proficiency gate: a light armor without one stays unjudged', async () => {
  const { uncategorisedArmorProficient } = await import('../../packages/shared/src/rules/equipmentProficiency.js');
  const lookup = { grantedIds: new Set(['ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CLOTH)']), grantedNames: new Set<string>() };
  assert.equal(uncategorisedArmorProficient(HEAVY_BARDING.rawRules, lookup), false);
  assert.equal(uncategorisedArmorProficient([statadd({ name: 'Armor Class', type: 'Armor', value: '2' })], lookup), null);
  assert.equal(uncategorisedArmorProficient(HEAVY_BARDING.rawRules, { grantedIds: new Set(), grantedNames: new Set() }), null,
    'no armor proficiency loaded at all: unknown, never a penalty');
});
