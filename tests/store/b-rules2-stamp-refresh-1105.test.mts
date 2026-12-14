/**
 * 0.8.351 (B-RULES2, owed 27 — "old stamps keep old numbers until re-derived"): a saved stamp (`cachedStats`) derived
 * by an older version is re-derived when its owner loads the character, and written back (the stamp only).
 *
 * Scenario: a wizard in chainmail saved before 0.8.349 — the stamp's Reflex has no non-proficiency -2 and carries no
 * `stampVersion`. The store re-derives (its own recompute) and hands the writer a stamp with the -2 and the version.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules2-stamp-refresh-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const WIZARD = 'ID_FMP_CLASS_9';
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};
const statadd = (attrs: Record<string, string>) => ({ tag: 'statadd', attrs, children: [] });
const CHAIN = {
  id: '9e47a6e0-07d2-487f-88f2-14b8d919030f', internalId: 'ID_FMP_ARMOR_4', name: 'Chainmail',
  armorType: 'Heavy', armorCategory: 'Chain', armorBonus: 6, checkPenalty: -1, speedPenalty: -1, equippedSlot: 'armor',
  rawRules: [
    statadd({ name: 'Armor Class', type: 'Armor', value: '6' }),
    statadd({ name: 'Armor Penalty', type: 'Chain', value: '-1' }),
    statadd({ name: 'Speed', type: 'Armor', value: '-1' }),
    statadd({ name: 'attack rolls', value: '-2', requires: '!Armor Proficiency (Chainmail)' }),
    statadd({ name: 'Reflex Defense', value: '-2', requires: '!Armor Proficiency (Chainmail)' }),
  ],
};

test("an outdated stamp is re-derived on the owner's load and written back with today's numbers and version", async () => {
  (globalThis as Any).__APP_VERSION__ = '0.8.351';
  try {
    const { stampIsOutdated } = await import('../../packages/client/src/utils/stampVersion.js');
    setActivePinia(createPinia());
    localStorage.clear();
    const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
    const store: Any = useBuilderV3Store();
    await store.init();
    const ok = await store.restoreFromPayload({
      version: 3, level: 5, classInternalId: WIZARD,
      baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 18, Wis: 12, Cha: 10 },
      resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: [CHAIN],
    }, 'Stamped', 'char-1');
    assert.equal(ok, true, store.error);
    for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
    store.recompute();
    const today = store.cachedStatsSnapshot();
    assert.equal(today.stampVersion, '0.8.351', 'a fresh stamp says which version derived it');
    // The stamp as saved before 0.8.349: no armor penalty on Reflex, no version.
    const old: Any = { ...today, defenses: { ...today.defenses, reflex: today.defenses.reflex + 2 } };
    delete old.stampVersion;
    assert.equal(stampIsOutdated(old), true);
    assert.equal(stampIsOutdated(today), false);

    const writes: Array<[string, Any]> = [];
    const refreshed = await store.refreshOutdatedStamp('char-1', async (id: string, s: Any) => { writes.push([id, s]); });
    assert.equal(refreshed, true);
    assert.equal(writes.length, 1);
    assert.equal(writes[0][0], 'char-1');
    assert.equal(writes[0][1].defenses.reflex, old.defenses.reflex - 2, 'the re-derived Reflex carries the -2');
    assert.equal(writes[0][1].stampVersion, '0.8.351');
    assert.equal(stampIsOutdated(writes[0][1]), false);
    // A different character id (the user switched away) writes nothing.
    assert.equal(await store.refreshOutdatedStamp('other', async () => { writes.push(['x', null]); }), false);
    assert.equal(writes.length, 1);
  } finally {
    delete (globalThis as Any).__APP_VERSION__;
  }
});
