/**
 * 0.8.351 (T-HEXBLADE — gJcDgpSVemcIsXq3p9QW): "Hexblade is normally supposed to get an additional use of
 * their level 1 attack power but it still is stuck at 1 use per encounter."
 *
 * The character's SHAPE (not the player's save): a level-5 drow Hexblade, Fey Pact of the White Well (Dragon
 * magazine's pact, trait package 4). Improved Pact Weapon (Hexblade, level 3) prints "You gain one more use per
 * encounter of the pact weapon encounter attack power that you gained at 1st level, but you can still use it only once
 * per turn." and carries one `modify Field="Special"` per pact — for White Well, on Well of Light (ID_FMP_POWER_13747),
 * gated `requires="ID_WOG_HEXBLADE_TRAIT_PACKAGE_4"`. The prod bundle carries the rule (checked Nov 5); three readers lost it:
 *   1. the delve seat read `modify` rules from the build's roots only and skipped every gated one;
 *   2. the sheet's card looked the build's power modifications up by NAME, and this one is keyed by the card's id;
 *   3. the sheet's session "Use" button was a single used/unused switch for every card.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;

const WELL_OF_LIGHT = 'ID_FMP_POWER_13747';
const WHITE_WELL = 'ID_WOG_HEXBLADE_TRAIT_PACKAGE_4';

function hexblade(level: number, pact = WHITE_WELL) {
  return {
    version: 3, level, classInternalId: 'ID_FMP_CLASS_793', raceInternalId: 'ID_FMP_RACE_16',
    baseAbilities: { Str: 11, Con: 10, Dex: 14, Int: 10, Wis: 8, Cha: 18 },
    resolvedChoices: {
      'Race Ability Bonus:ID_FMP_RACE_16': 'Charisma',
      'Trait Package:ID_WOG_HEXBLADE_CLASS_FEATURE_0': pact,
      ...(level >= 4 ? { 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:0': 'Dex', 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:1': 'Cha' } : {}),
    },
    trainedSkills: ['Arcana', 'Thievery', 'Stealth', 'Intimidate'], selectedFeats: [], selectedPowers: {},
    selectedEquipment: [], grantedEquipmentSeen: [],
  };
}

async function restoredStore(payload: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  assert.ok(await store.restoreFromPayload(structuredClone(payload), 'reported-shape', null), store.error ?? 'restore failed');
  store.recompute();
  return store;
}

test('the builder holds Improved Pact Weapon\'s rule for the White Well pact at level 5 (keyed by the card\'s id)', async () => {
  const store = await restoredStore(hexblade(5));
  const mods = store.powerModifications.get(WELL_OF_LIGHT.toLowerCase()) ?? [];
  assert.deepEqual(mods.map((m: Any) => [m.field, m.value, m.source]), [
    ['Special', 'You can use this power twice per encounter, but only once per turn.', 'ID_WOG_HEXBLADE_CLASS_FEATURE_7'],
  ]);
  // …and not at level 2: the feature is granted at level 3.
  const low = await restoredStore(hexblade(2));
  assert.equal((low.powerModifications.get(WELL_OF_LIGHT.toLowerCase()) ?? []).length, 0);
});

test('the sheet counts two uses of Well of Light per encounter, once per turn, and names Improved Pact Weapon', async () => {
  const { encounterUsesFor } = await import('../../packages/client/src/utils/encounterUses.js');
  const store = await restoredStore(hexblade(5));
  const mods = store.powerModifications.get(WELL_OF_LIGHT.toLowerCase()) ?? [];
  const uses = encounterUsesFor('Well of Light', null, 5, [], mods, (id: string) => store.nameMap[id] ?? null);
  assert.ok(uses, 'a count is returned');
  assert.equal(uses!.uses, 2);
  assert.equal(uses!.oncePer, 'turn');
  assert.match(uses!.line!.text, /^2 \(1 on the card at level 5, Improved Pact Weapon: twice per encounter\), only once per turn\.$/);
});

test('the delve seat compiles Well of Light with two uses per encounter, once per turn (level 5), and one at level 2', async () => {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const seat: Any = { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Hex' };
  for (const [level, uses] of [[5, 2], [2, 1]] as const) {
    const derived: Any = await deriveCharacterSnapshot(hexblade(level));
    assert.equal(derived.status !== 'unresolved', true);
    const [details, sources] = await Promise.all([
      fetchPowerDetails(derived.payload, derived.stamp.grantedPowers),
      loadHeroSources(derived.payload, level),
    ]);
    const built = buildHeroSetup({ name: 'Hex', level, className: 'Hexblade', payload: derived.payload }, derived.stamp, details, seat, sources);
    // 0.8.351: the seat holds this pact's boon, reward and weapon — never another pact's (the walk took all six).
    const pactLines = [...new Set(built.lines.map((l: Any) => l.source).filter((n: string) => /Pact (?:of the White Well )?(?:Boon|Reward|Weapon)\b/.test(n) && !/^(?:Pact|Improved) /.test(n)))].sort();
    assert.deepEqual(pactLines, ['Fey Pact of the White Well Boon', 'Fey Pact of the White Well Reward', 'Fey Pact of the White Well Weapon'].filter(n => built.lines.some((l: Any) => l.source === n)), pactLines.join(', '));
    assert.ok(!pactLines.some((n: string) => /^(?:Fey Pact|Infernal|Star|Gloom|Elemental) (?:Pact )?(?:Boon|Reward|Weapon)/.test(n)), pactLines.join(', '));
    const well = built.setup.powers.find((p: Any) => p.name === 'Well of Light');
    assert.ok(well, `Well of Light is on the level-${level} seat: ${built.setup.powers.map((p: Any) => p.name).join(', ')}`);
    assert.equal(well.usage.kind, 'encounter');
    assert.equal(well.usage.uses ?? 1, uses, `level ${level}: ${JSON.stringify(well.usage)}`);
    if (uses > 1) assert.equal(!!(well.oncePerTurn || well.trigger?.filter?.oncePerAnyTurn), true, 'still only once per turn');
  }
});

test('another pact\'s rule never lands: an Infernal Pact hexblade has no White Well modify, and its own lands on Blazing Doom of the Void', async () => {
  const store = await restoredStore(hexblade(5, 'ID_WOG_HEXBLADE_TRAIT_PACKAGE_2'));
  assert.equal((store.powerModifications.get(WELL_OF_LIGHT.toLowerCase()) ?? []).length, 0);
  assert.equal((store.powerModifications.get('id_fmp_power_13681') ?? []).length, 1);
});
