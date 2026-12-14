/**
 * 0.8.351 (B-RULES2, owed 27; qewUw6Zj0nWbsbU5zYrm): Versatile Master through the REAL store (0.8.349 tested
 * it at the helper level only), and Chilling Cloud's 21st-level tier on the reporter's build.
 *
 * The reporter's half-elf bard (tests/store/b-rules-dilettante-1103.test.mts's payload, levelled): the Dilettante pick
 * is Chilling Cloud (ID_FMP_POWER_7406), with Adept Dilettante (ID_FMP_FEAT_2871).
 *   - level 11 + Versatile Master (ID_FMP_FEAT_1082, prod: `modify Field="Power Usage" value="At-Will"
 *     select="Dilettante"`): the pick is an at-will again on the sheet and in the stamp the table/delve read;
 *   - level 21: the sheet's workup reads "Increase damage to twice Intelligence modifier at 21st level" from the Effect,
 *     widened by Adept Dilettante — twice the Con modifier.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules2-versatile-master-1105.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';
import { readFileSync } from 'node:fs';

type Any = any;
// The 0.8.349 test's payload, read from its file so the two stay one build.
const SRC = readFileSync(new URL('./b-rules-dilettante-1103.test.mts', import.meta.url), 'utf8');
const BASE: Any = JSON.parse(SRC.slice(SRC.indexOf('const PAYLOAD: Any = ') + 'const PAYLOAD: Any = '.length, SRC.indexOf('\n};', SRC.indexOf('const PAYLOAD: Any = ')) + 2));

const VERSATILE_MASTER = { internalId: 'ID_FMP_FEAT_1082', name: 'Versatile Master', id: 'ID_FMP_FEAT_1082' };

/** Chilling Cloud as prod serves it (d7f89158-3311-4f2c-b670-d32b95b7332c), Effect included. */
const CHILLING_CLOUD = {
  id: 'ID_FMP_POWER_7406', name: 'Chilling Cloud', keywords: ['Arcane', 'Cold', 'Evocation', 'Implement'],
  attackType: 'Area burst 1 within 10 squares', className: 'Wizard', usage: 'At-Will',
  fields: {
    Attack: 'Intelligence vs. Fortitude', Hit: 'Intelligence modifier cold damage.', Keywords: 'Arcane, Cold, Evocation, Implement',
    Effect: "Until the end of your next turn, any enemy in the power's area takes a -2 penalty to attack rolls. Increase damage to twice Intelligence modifier at 21st level.",
    'Power Usage': 'At-Will', 'Attack Type': 'Area burst 1 within 10 squares', Class: 'ID_FMP_CLASS_9',
  },
};

const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

async function seat(payload: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload(JSON.parse(JSON.stringify(payload)), 'b-rules2 versatile master', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

test('level 11 with Versatile Master: the Dilettante pick is at-will again on the sheet and in the stamp', async () => {
  const without = await seat({ ...BASE, level: 11 });
  assert.equal(without.powerUsageOverrides.get('id_fmp_power_7406'), 'Encounter', 'the trait alone: encounter');
  const store = await seat({ ...BASE, level: 11, selectedFeats: [...BASE.selectedFeats, VERSATILE_MASTER] });
  // The feat's bundle lands after the restore; wait for its grant before reading.
  for (let i = 0; i < 100 && !store.grantedIds.has('ID_FMP_FEAT_1082'); i++) { await new Promise(r => setTimeout(r, 50)); store.recompute(); }
  assert.ok(store.grantedIds.has('ID_FMP_FEAT_1082'), 'Versatile Master is held');
  assert.equal(store.powerUsageOverrides.get('id_fmp_power_7406'), 'At-Will');
  assert.equal(store.powerUsageOverrides.get('chilling cloud'), 'At-Will');
  const stamp = store.cachedStatsSnapshot();
  assert.equal(stamp.powerUsages?.['id_fmp_power_7406'], 'At-Will', 'the table and the delve read the stamp');
  assert.deepEqual(stamp.powerAbilities?.['id_fmp_power_7406'], ['Constitution', 'Wisdom', 'Charisma'], 'Adept Dilettante still applies');
});

test('level 21: the sheet reads Chilling Cloud\'s tier — twice the Con modifier through Adept Dilettante', async () => {
  const store = await seat({ ...BASE, level: 21, selectedFeats: [...BASE.selectedFeats, VERSATILE_MASTER] });
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  try {
    for (let i = 0; i < 40 && !pm.implement.value; i++) await new Promise(r => setTimeout(r, 50));
    const wu = pm.workupFor(CHILLING_CLOUD);
    const con = Math.floor(((store.totalAbilities.Con ?? 10) - 10) / 2);
    const base = (wu.damage?.terms ?? []).filter((t: Any) => t.type === 'base').map((t: Any) => `${t.label}=${t.value}`);
    assert.deepEqual(base, [`twice Con mod=${con * 2}`], JSON.stringify(wu.damage));
  } finally { scope.stop(); }
});
