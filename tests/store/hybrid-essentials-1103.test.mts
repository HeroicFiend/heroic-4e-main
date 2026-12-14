/**
 * 0.8.349 (B-HYB): the Essentials subclass hybrids through the REAL builder store.
 *
 *  - a user (q3x1XcOywpW4uTX0gTuE), a Vryloka Hybrid Blackguard|Warlord: with the level-3 encounter slot still
 *    empty, the level-7 pick (On My Mark) came back from a save in the level-3 slot. Picks now load in the slot they
 *    were saved in.
 *  - a user (RFacxYZDQIPg6sgB6tak), a Hybrid Blackguard|Executioner: the halves' granted features (Dread Smite
 *    (Hybrid), Assassin's Strike (Hybrid), Attack Finesse (Hybrid Executioner) and its tier rider, Poison Use
 *    (Hybrid)) are on the character; a Hybrid Poison Use row taken in a daily slot asks for its poison recipe; the
 *    picker context names the halves so the server's "Hybrid <class>" rows open (tests/unit/hybrid-subclass-*.ts).
 *
 * Fixtures: the class bundles (ID_CDJ_HYBRID_CLASS_40003 / _40001, ID_FMP_HYBRID_CLASS_359) and Vryloka
 * (ID_FMP_RACE_53) recorded from production with RECORD_HTTP=1.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/hybrid-essentials-1103.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const HYBRID = 'ID_INTERNAL_CLASS_HYBRID';
const H_BLACKGUARD = 'ID_CDJ_HYBRID_CLASS_40003';
const H_EXECUTIONER = 'ID_CDJ_HYBRID_CLASS_40001';
const H_WARLORD = 'ID_FMP_HYBRID_CLASS_359';
const VRYLOKA = 'ID_FMP_RACE_53';
const HUMAN = 'ID_FMP_RACE_7';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function eventually<T>(fn: () => T | null | undefined, timeoutMs = 8000): Promise<T | null | undefined> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return v;
    await sleep(50);
  }
}

async function freshStore() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  return store;
}

const power = (internalId: string, name: string, className: string) => ({ id: `uuid-${internalId}`, internalId, name, className });
const POWERFUL_WARNING = power('ID_FMP_POWER_10893', 'Powerful Warning', 'Warlord');
const ON_MY_MARK = power('ID_FMP_POWER_10942', 'On My Mark', 'Warlord');
const DREAD_SMITE = power('ID_FMP_POWER_13815', 'Dread Smite', 'Paladin');

function payload(over: Record<string, unknown>) {
  return {
    version: 3, level: 7, classInternalId: HYBRID, raceInternalId: VRYLOKA,
    baseAbilities: { Str: 16, Con: 12, Dex: 10, Int: 10, Wis: 11, Cha: 16 },
    trainedSkills: [], selectedEquipment: [], selectedFeats: [], acquiredRituals: [],
    ...over,
  };
}

const BG_WARLORD_CHOICES = {
  [`Hybrid Class:${HYBRID}:0`]: H_BLACKGUARD,
  [`Hybrid Class:${HYBRID}:1`]: H_WARLORD,
};

async function restored(p: Record<string, unknown>, label: string) {
  const store = await freshStore();
  assert.equal(await store.restoreFromPayload(p, label, null), true, `restore failed — ${store.error}`);
  await eventually(() => store.powerSlots.length > 0 && store.hybridClassNames ? true : null);
  // The load-time heals run once every source bundle has landed.
  await eventually(() => store.payloadHealedAt > 0 || store.powerSlots.length > 0 ? true : null);
  await sleep(400);
  store.recompute();
  return store;
}

const encounterLevels = (store: Any) => store.powerSlots
  .filter((s: { usage: string }) => s.usage === 'Encounter').map((s: { slotLevel: number }) => s.slotLevel);

test('a Hybrid Blackguard|Warlord’s level-7 encounter stays in the level-7 slot across a save and load', async () => {
  const store = await restored(payload({
    resolvedChoices: { ...BG_WARLORD_CHOICES },
    selectedPowers: { 'Encounter:0': POWERFUL_WARNING, 'Encounter:2': ON_MY_MARK },
  }), 'Vryloka Blackguard|Warlord');
  assert.deepEqual(store.hybridClassNames, ['Blackguard', 'Warlord']);
  assert.deepEqual(store.hybridQueryClassNames, ['Paladin', 'Warlord'], 'a blackguard half’s powers are filed as Paladin');
  assert.deepEqual(encounterLevels(store), [1, 3, 7], 'three encounter slots, earned at 1, 3 and 7');

  assert.equal(store.selectedPowerMap['Encounter:2']?.name, 'On My Mark', 'the level-7 pick is still the level-7 slot’s');
  assert.equal(store.selectedPowerMap['Encounter:1'], undefined, 'the level-3 slot is still open');
  const saved = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.equal(saved.selectedPowers['Encounter:2']?.name, 'On My Mark');
  assert.equal(saved.selectedPowers['Encounter:1'], undefined);

  // …and a second round trip changes nothing.
  const again = await restored(saved, 'round trip');
  assert.equal(again.selectedPowerMap['Encounter:2']?.name, 'On My Mark');
  assert.equal(again.selectedPowerMap['Encounter:1'], undefined);
});

test('the level-3 slot must be the Blackguard’s — a Paladin-filed power (Dread Smite) counts for it', async () => {
  const store = await restored(payload({
    resolvedChoices: { ...BG_WARLORD_CHOICES },
    selectedPowers: { 'Encounter:0': POWERFUL_WARNING, 'Encounter:2': ON_MY_MARK },
  }), 'pairing');
  const { pairingVerdictForPicks, pairingRefuses, hybridHalfOf } =
    await import('../../packages/client/src/utils/hybridPowerPairing.js');
  const slots = store.powerSlots.filter((s: { usage: string }) => s.usage === 'Encounter');
  const v = pairingVerdictForPicks({
    halves: store.hybridClassNames, queryClasses: store.hybridQueryClassNames, usage: 'Encounter',
    slotLevels: slots.map((s: { slotLevel: number }) => s.slotLevel),
    picks: slots.map((_: unknown, i: number) => store.selectedPowerMap[`Encounter:${i}`] ?? null),
    activeIndex: 1,
  });
  assert.equal(v.requiredHalf, 'blackguard');
  const half = (c: string) => hybridHalfOf(c, store.hybridClassNames, store.hybridQueryClassNames);
  assert.equal(pairingRefuses(v, half('Paladin')), false, 'Dread Smite (Paladin) may fill it');
  assert.equal(pairingRefuses(v, half('Warlord')), true, 'a third warlord power may not');

  // Dread Smite is a PICK for the hybrid (a blackguard is granted it): the feature that allows it is on the
  // character, the power itself is not granted — so the picker's "already granted" filter does not hide it.
  assert.ok(store.grantedIds.has('ID_CDJ_CLASS_FEATURE_HYBRID_DREAD_SMITE'), 'Dread Smite (Hybrid) feature');
  assert.ok(!store.grantedIds.has(DREAD_SMITE.internalId), 'Dread Smite itself is not granted');

  // The picker context the server reads.
  const { buildCharacterCtxParams } = await import('../../packages/client/src/composables/useEligibilityParams.js');
  const ctx = buildCharacterCtxParams(store);
  assert.equal(ctx.ctxClassName, 'Hybrid');
  assert.equal(ctx.hybridClassNames, 'Blackguard,Warlord');
  assert.ok(ctx.hybridClassIds.split(',').includes(H_BLACKGUARD));

  await store.setSelectedPower('Encounter:1', DREAD_SMITE);
  store.recompute();
  const saved = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.deepEqual(Object.keys(saved.selectedPowers).filter(k => k.startsWith('Encounter')).sort(),
    ['Encounter:0', 'Encounter:1', 'Encounter:2']);
  assert.equal(saved.selectedPowers['Encounter:1'].name, 'Dread Smite');
  assert.equal(saved.selectedPowers['Encounter:2'].name, 'On My Mark');
});

test('a pick saved past the slots the build earns still moves into an EMPTY earned slot (Sariel)', async () => {
  const store = await restored(payload({
    level: 3,
    resolvedChoices: { ...BG_WARLORD_CHOICES },
    // Level 3: two encounter slots; the pick at index 4 has none of its own, slot 1 is open.
    selectedPowers: { 'Encounter:0': POWERFUL_WARNING, 'Encounter:4': ON_MY_MARK },
  }), 'stranded');
  await eventually(() => store.selectedPowerMap['Encounter:1'] ? true : null);
  assert.deepEqual(encounterLevels(store), [1, 3]);
  assert.equal(store.selectedPowerMap['Encounter:1']?.name, 'On My Mark');
  assert.equal(store.selectedPowerMap['Encounter:4'], undefined);
  assert.equal(store.selectedPowerMap['Encounter:0']?.name, 'Powerful Warning', 'the in-range pick never moves');
});

test('a Hybrid Blackguard|Executioner carries both halves’ features; a Hybrid Poison Use daily asks for its recipe', async () => {
  const store = await restored(payload({
    level: 5, raceInternalId: HUMAN,
    baseAbilities: { Str: 14, Con: 12, Dex: 16, Int: 10, Wis: 10, Cha: 16 },
    resolvedChoices: {
      [`Hybrid Class:${HYBRID}:0`]: H_BLACKGUARD,
      [`Hybrid Class:${HYBRID}:1`]: H_EXECUTIONER,
      [`Race Ability Bonus:${HUMAN}`]: 'Dexterity',
    },
    selectedPowers: {},
  }), 'Blackguard|Executioner');
  assert.deepEqual(store.hybridQueryClassNames, ['Paladin', 'Assassin']);
  for (const [id, what] of [
    ['ID_CDJ_CLASS_FEATURE_HYBRID_DREAD_SMITE', 'Dread Smite (Hybrid)'],
    ['ID_CDJ_CLASS_FEATURE_HYBRID_DARK_MENACE', 'Dark Menace (Hybrid)'],
    ['ID_CDJ_CLASS_FEATURE_HYBRID_ASSASSINS_STRIKE', 'Assassin’s Strike (Hybrid) feature'],
    ['ID_CDJ_CLASS_FEATURE_40004', 'Attack Finesse (Hybrid Executioner)'],
    ['ID_ATTACK_FINESSE_HYBRID_HEROIC_TIER', 'its heroic-tier extra damage'],
    ['ID_CDJ_CLASS_FEATURE_40012', 'Poison Use (Hybrid)'],
  ] as const) assert.ok(store.grantedIds.has(id), `${what} is on the character`);
  assert.ok(!store.grantedIds.has('ID_ATTACK_FINESSE_HYBRID_PARAGON_TIER'), 'not the paragon tier at level 5');
  assert.match(String(store.context.textProperties.get('melee basic:key ability') ?? ''), /Dexterity/,
    'Attack Finesse’s Dexterity melee basic reaches the sheet channel the seat reads');
  // Each half's defense pick is offered.
  const defensePicks = store.pendingSelections.filter((s: Any) => /_DEFENSE$/.test(String(s.category ?? '')));
  assert.deepEqual(defensePicks.map((s: Any) => s.category).sort(),
    [`${H_EXECUTIONER}_DEFENSE`, `${H_BLACKGUARD}_DEFENSE`].sort());

  // The level-5 daily slot from the Executioner half: Hybrid Poison Use 5 → learn a level-1 recipe.
  const dailyLevels = store.powerSlots.filter((s: Any) => s.usage === 'Daily').map((s: Any) => s.slotLevel);
  assert.deepEqual(dailyLevels, [1, 5]);
  await store.setSelectedPower('Daily:1', power('ID_CDJ_POWER_40006', 'Hybrid Poison Use 5', 'Assassin'));
  await eventually(() => store.pendingSelections.some((s: Any) => s.sourceEntryId === 'ID_CDJ_POWER_40006') ? true : null);
  const recipe = store.pendingSelections.find((s: Any) => s.sourceEntryId === 'ID_CDJ_POWER_40006');
  assert.ok(recipe, 'the poison recipe pick is offered');
  assert.equal(recipe.category, 'Assassin Poison,1');
});
