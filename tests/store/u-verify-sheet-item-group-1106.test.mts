/**
 * 0.8.353 (U-VERIFY-BUILDER, found in a browser): the sheet's item power cards.
 *
 * useSheetData builds an 'Item' group from the equipped rows' item cards (S11), and O-ITEMS2 hung the plain sheet's
 * "Mark used" toggle and the "Magic item dailies: N of M used" line off that group. But useSheetPowerCards'
 * `displayPowerGroups` — what the Digital, Dense and Classic sheets render — rebuilt the groups from At-Will /
 * Encounter / Daily / Utility / Feature only, so no item power ever showed there and the toggle never rendered
 * (headless probe on a tester fighter with Bracers of Archery on the arms: 0 toggles, no Item group).
 *
 * Prod: Bracers of Archery (heroic tier) a260cb94-cb3d-49a3-87c8-a4ebf1dc8962 (ID_FMP_MAGIC_ITEM_3181), "Power (Daily):
 * Minor Action. Ignore cover on your next attack this turn when using a bow or crossbow." Fighter ID_FMP_CLASS_3.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;

const BRACERS = {
  id: 'a260cb94-cb3d-49a3-87c8-a4ebf1dc8962', internalId: 'ID_FMP_MAGIC_ITEM_3181', name: 'Bracers of Archery (heroic tier)',
  magicItemType: 'Arms Slot Item', goldCost: 1800, rawRules: [], propertyEffects: [],
};

async function eventually<T>(fn: () => T, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return fn();
    await new Promise(r => setTimeout(r, 50));
  }
}

async function cardsFor(equipped: boolean) {
  const { createPinia, setActivePinia } = await import('pinia');
  const { effectScope } = await import('vue');
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass('ID_FMP_CLASS_3');
  store.setSelectedEquipment([{ ...BRACERS, ...(equipped ? { equippedSlot: 'arms' } : {}) }]);
  store.recompute();
  const { useSheetPowerCards } = await import('../../packages/client/src/composables/useSheetPowerCards.js');
  const scope = effectScope();
  const cards: Any = scope.run(() => useSheetPowerCards({ manualLoad: true }))!;
  return { cards, scope };
}

test('an equipped item\'s daily power is in the groups the Digital/Dense/Classic sheets render (the Item group)', async () => {
  const { cards, scope } = await cardsFor(true);
  try {
    const item = await eventually(() => cards.displayPowerGroups.value['Item']?.length ? cards.displayPowerGroups.value['Item'] : null);
    assert.ok(item, `no Item group in displayPowerGroups: ${Object.keys(cards.displayPowerGroups.value).join(', ')}`);
    assert.equal(item.length, 1);
    assert.match(String(item[0].usage), /daily/i, 'the card keeps the item\'s own usage word (the toggle and the allowance read it)');
    assert.match(JSON.stringify(item[0]), /Ignore cover/);
  } finally { scope.stop(); }
});

test('an item carried but not equipped adds no Item group', async () => {
  const { cards, scope } = await cardsFor(false);
  try {
    await new Promise(r => setTimeout(r, 500));
    assert.equal(cards.displayPowerGroups.value['Item'], undefined);
  } finally { scope.stop(); }
});

// ── A paragon path feature reaches the weapon card's range line (Crossbow Savant), and the print list's helper ──────
// Found in a browser: `usageFeatures()` read `sheet.classFeatures` only, which leaves the paragon path / epic destiny
// features out, so Crossbow Savant (Cloaked Sniper, ID_FMP_PARAGON_PATH_181 → ID_FMP_CLASS_FEATURE_947) — the only
// source of O-GEAR2's "range 20/40" — never changed a card. The print sheet's compact power list printed the raw line.
test('Cloaked Sniper L11 with a crossbow: the ranged weapon line reads "range 20/40 (Crossbow Savant)" (weaponRangeLine)', async () => {
  const { createPinia, setActivePinia } = await import('pinia');
  const { effectScope } = await import('vue');
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const CROSSBOW = { id: 'caec7d38-a79e-40ed-bb9b-ecdff81bb3ce', internalId: 'ID_FMP_WEAPON_38', name: 'Crossbow', weaponGroup: 'Crossbow', handsRequired: 'Two-Handed', weaponProperties: 'Load Minor', equippedSlot: 'mainHand' };
  const ok = await store.restoreFromPayload({
    version: 3, level: 11, classInternalId: 'ID_FMP_CLASS_6', raceInternalId: 'ID_FMP_RACE_7', paragonPathInternalId: 'ID_FMP_PARAGON_PATH_181',
    baseAbilities: { Str: 12, Con: 12, Dex: 18, Int: 10, Wis: 10, Cha: 14 }, resolvedChoices: { 'Race Ability Bonus:ID_FMP_RACE_7': 'Dexterity' },
    trainedSkills: ['Stealth', 'Thievery', 'Acrobatics', 'Bluff', 'Perception', 'Insight'], selectedFeats: [], selectedPowers: {},
    selectedEquipment: [CROSSBOW], grantedEquipmentSeen: [],
  }, 'Sniper', null);
  assert.ok(ok, store.error);
  store.recompute();
  await eventually(() => (store.paragonPathGrantedIds?.size ?? 0) > 0 || null);
  const { useSheetPowerCards } = await import('../../packages/client/src/composables/useSheetPowerCards.js');
  const scope = effectScope();
  const cards: Any = scope.run(() => useSheetPowerCards({ manualLoad: true }))!;
  try {
    const SAVANT = 'You add 5 squares to the normal range of any crossbow you wield and 10 squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow that has the load minor property as having the load free property instead.';
    cards.entryDetailMap.value = new Map([
      [CROSSBOW.id, { fields: { Range: '15/30', Group: 'Crossbow' }, description: '', sourceBook: null, enhancement: null, goldCost: 25, category: 'weapon' }],
      ['ID_FMP_CLASS_FEATURE_947', { fields: {}, description: SAVANT, sourceBook: null, enhancement: null, goldCost: null, category: 'class-feature' }],
    ]);
    assert.ok([...store.paragonPathGrantedIds].includes('ID_FMP_CLASS_FEATURE_947'), `path features: ${[...store.paragonPathGrantedIds].join(', ')}`);
    assert.equal(cards.weaponRangeLine('Ranged weapon', ['Weapon']), 'Ranged weapon, range 20/40 (Crossbow Savant)');
    assert.equal(cards.weaponRangeLine('Ranged weapon', ['Implement']), 'Ranged weapon', 'not a weapon card: untouched');
    assert.equal(cards.weaponRangeLine(null, ['Weapon']), null);
  } finally { scope.stop(); }
});
