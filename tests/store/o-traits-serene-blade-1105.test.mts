/**
 * 0.8.351 (O-TRAITS, owed from 0.8.348 D-TRAITS — a user's runepriest, GtGarLP8tZItqOh86twy): Serene Blade (Dragon 404,
 * ID_FMP_CLASS_FEATURE_4261) prints "While you are not wearing heavy armor, you can use your Wisdom modifier in place of
 * your Dexterity or Intelligence modifier to determine your AC." Its builder rule (prod bundle, Nov 5):
 * `statadd name="AC" type="Ability" value="+Wisdom modifier" not-wearing="armor:heavy"`.
 *
 * The SHAPE of a runepriest (no player's save): a level-1 human runepriest, Serene Blade picked for Runic Artistry,
 * Wisdom high, Dexterity and Intelligence low.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;

const RUNEPRIEST = 'ID_FMP_CLASS_602';
const SERENE_BLADE = 'ID_FMP_CLASS_FEATURE_4261';
const HUMAN = 'ID_FMP_RACE_7';

function runepriest(opts: { serene?: boolean; dex?: number; int?: number; wis?: number; armor?: Any[] } = {}) {
  return {
    version: 3, level: 1, classInternalId: RUNEPRIEST, raceInternalId: HUMAN,
    baseAbilities: { Str: 16, Con: 12, Dex: opts.dex ?? 10, Int: opts.int ?? 10, Wis: opts.wis ?? 18, Cha: 8 },
    resolvedChoices: {
      'Race Ability Bonus:ID_FMP_RACE_7': 'Strength',
      ...(opts.serene !== false ? { 'Class Feature:ID_FMP_CLASS_FEATURE_2388': SERENE_BLADE } : {}),
    },
    trainedSkills: ['Religion', 'Heal', 'Endurance', 'Athletics'], selectedFeats: [], selectedPowers: {},
    selectedEquipment: opts.armor ?? [], grantedEquipmentSeen: [],
  };
}

async function restoredStore(payload: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  assert.ok(await store.restoreFromPayload(structuredClone(payload), 'runepriest-shape', null), store.error ?? 'restore failed');
  store.recompute();
  return store;
}

const statadd = (attrs: Record<string, string>) => ({ tag: 'statadd', attrs, children: [] });
// Retained armour rows, as /api/interpreter/equipment-details returns them (builder-masterwork-armour.test.mts).
const LEATHER = {
  id: 'fb68aabd-39bc-4be6-b516-3722a65215cc', internalId: 'ID_FMP_ARMOR_2', name: 'Leather Armor', armorType: 'Light', armorCategory: 'Leather', armorBonus: 2,
  rawRules: [statadd({ name: 'Armor Class', type: 'Armor', value: '2' })], equippedSlot: 'armor',
};
const CHAINMAIL = {
  id: '9e47a6e0-07d2-487f-88f2-14b8d919030f', internalId: 'ID_FMP_ARMOR_4', name: 'Chainmail', armorType: 'Heavy', armorCategory: 'Chain', armorBonus: 6,
  checkPenalty: -1, speedPenalty: -1,
  rawRules: [statadd({ name: 'Armor Class', type: 'Armor', value: '6' }), statadd({ name: 'Armor Penalty', type: 'Chain', value: '-1' }), statadd({ name: 'Speed', type: 'Armor', value: '-1' })],
  equippedSlot: 'armor',
};

test("Serene Blade: the builder's AC uses Wisdom in place of Dexterity or Intelligence when not in heavy armor", async () => {
  const store = await restoredStore(runepriest());
  assert.ok(Object.values(store.resolvedChoices).includes(SERENE_BLADE), 'Serene Blade is the Runic Artistry pick');
  const plain = await restoredStore(runepriest({ serene: false }));
  // Wis 18 (+4) against Dex/Int 10 (+0): 10 + 0 + 4 against 10.
  assert.equal(plain.defenses.ac, 10);
  assert.equal(store.defenses.ac, 14);
  // Leather (light): +2 armour and the Wisdom modifier.
  const leather = await restoredStore(runepriest({ armor: [LEATHER] }));
  assert.equal(leather.defenses.ac, 16);
});

test('…not in heavy armor (chainmail: no ability modifier at all), and never on top of a higher Dexterity or Intelligence', async () => {
  const chain = await restoredStore(runepriest({ armor: [CHAINMAIL] }));
  const chainPlain = await restoredStore(runepriest({ serene: false, armor: [CHAINMAIL] }));
  assert.equal(chain.defenses.ac, chainPlain.defenses.ac, 'heavy armour: Serene Blade adds nothing');
  // Dex 20 (+5) beats Wis 18 (+4): the higher one, once (an ability-typed bonus, not a stack).
  const dex = await restoredStore(runepriest({ dex: 20 }));
  assert.equal(dex.defenses.ac, 15);
  const intel = await restoredStore(runepriest({ int: 20, wis: 12 }));
  assert.equal(intel.defenses.ac, 15);
});

test("the save's stamp and the delve seat carry the same AC, and the seat's line says the builder did it", async () => {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const seat: Any = { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Rune' };
  const derived: Any = await deriveCharacterSnapshot(runepriest({ armor: [LEATHER] }));
  assert.equal(derived.stamp.defenses.ac, 16);
  const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 1)]);
  const built = buildHeroSetup({ name: 'Rune', level: 1, className: 'Runepriest', payload: derived.payload }, derived.stamp, details, seat, sources);
  assert.equal(built.setup.defenses.ac, 16);
  const line = built.lines.find((l: Any) => l.source === 'Serene Blade' && /to determine your AC/.test(l.text));
  assert.ok(line, 'the AC sentence has a line');
  assert.equal(line.verdict, 'automated', JSON.stringify(line));
  assert.equal(line.via, 'builder');
  assert.match(line.note ?? '', /Wisdom/);
});
