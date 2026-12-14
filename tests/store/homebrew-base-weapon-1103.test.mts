/**
 * 0.8.349 (p3tmNC7vh9SnjbH2VKCO — "Custom Base Weapon Missing from Picker"): a user's custom longbow (here the
 * Quillwood Longbow) is a `type="Weapon"` RulesElement in a .part file. The importer filed it as homebrew category
 * "item" with a made-up Magic Item Type "Weapon"; the Weapon browse admits magic type "Weapon" OR category "weapon",
 * and the base-weapon picker then drops every row with a magic item type — so the custom MUNDANE weapon passed
 * neither, and the pack's magic bow (here Stormstring +2) had nothing of theirs to go on.
 *
 * tests/data/homebrew/sample-weapons.part (our own made-up pack with the shapes the report lists) is run through
 * the REAL parser, served by the harness stand-in for Firestore, listed by the REAL homebrew bridge, filtered by the
 * same two predicates the picker uses, read into an equipped row by the same detail helper the Equipment step uses,
 * enchanted with the pack's Stormstring +2 under the same compatibility check, and priced by the REAL sheet math:
 *  1. the longbow is listed as a plain weapon and passes the Weapon browse AND the base picker; Stormstring does not;
 *  2. a pack imported BEFORE this fix (made-up "Weapon" type, no element type kept) is read the same way;
 *  3. on a Small halfling ranger the combined weapon keeps its dice, range, Small property, group, proficiency
 *     and Stormstring's +2.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/homebrew-base-weapon-1103.test.mts
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser as XmlDOMParser } from '@xmldom/xmldom';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope, ref } from 'vue';

type Any = any;
(globalThis as unknown as Record<string, unknown>).DOMParser = XmlDOMParser;

const HALFLING = 'ID_FMP_RACE_5';
const RANGER = 'ID_FMP_CLASS_5';
const PACK = 'packSample';

let drafts: Any[] = [];

before(async () => {
  const { parsePartFileXml, rawToHomebrewEntry } = await import('../../packages/client/src/utils/partFile.js');
  const xml = readFileSync(new URL('../data/homebrew/sample-weapons.part', import.meta.url), 'utf8');
  drafts = parsePartFileXml(xml).elements.map(rawToHomebrewEntry);
});

const entryNamed = (name: string, id: string, over: Record<string, unknown> = {}): Any => ({
  ...drafts.find(d => d.name === name), id, packId: PACK, ...over,
});

function servePack(entries: Any[]) {
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = {
    packs: { [PACK]: { pack: { name: 'Sample Weapons', ownerUid: 'u' }, entries } },
  };
}

async function listedRows(entries: Any[]): Promise<Any[]> {
  servePack(entries);
  const { useHomebrewBridge } = await import('../../packages/client/src/composables/useHomebrewBridge.js');
  const bridge = useHomebrewBridge(ref([PACK]), ref(new Map([[PACK, 'Sample Weapons']])));
  await bridge.loadHomebrewEntries();
  return bridge.mergeWithHomebrew([], 'equipment');
}

async function basePickerRows(rows: Any[]): Promise<Any[]> {
  const { typeFilterAdmits } = await import('../../packages/client/src/composables/useEquipmentFilters.js');
  const { isPlainBaseRow } = await import('../../packages/client/src/composables/equipmentBase.js');
  return rows.filter(r => typeFilterAdmits(r, 'Weapon')).filter(isPlainBaseRow);
}

test('the parser keeps a type="Weapon" element a plain weapon: no made-up magic item type', () => {
  const bow = drafts.find(d => d.name === 'Quillwood Longbow');
  assert.equal(bow.category, 'item');
  assert.equal(bow.magicItemType, null);
  assert.equal(bow.fields['Element Type'], 'Weapon');
  const storm = drafts.find(d => d.name === 'Stormstring +2');
  assert.equal(storm.magicItemType, 'Weapon', 'the magic template keeps its own Magic Item Type');
});

test('the Weapon browse and the base picker both admit the Quillwood Longbow; Stormstring is no base', async () => {
  const rows = await listedRows([entryNamed('Quillwood Longbow', 'bow'), entryNamed('Stormstring +2', 'storm')]);
  const bow = rows.find(r => r.name === 'Quillwood Longbow');
  assert.ok(bow, `listed: ${rows.map(r => r.name).join(', ')}`);
  assert.equal(bow.category, 'weapon');
  assert.equal(bow.magicItemType, null);
  assert.equal(bow.weaponGroup, 'Bow');
  assert.equal(bow.weaponCategory, 'Military Ranged');
  assert.equal(bow.damage, '1d10');
  const bases = await basePickerRows(rows);
  assert.deepEqual(bases.map(r => r.name), ['Quillwood Longbow']);
});

test('a pack imported before the fix (made-up "Weapon" type, no element type kept) is read the same way', async () => {
  const old = entryNamed('Quillwood Longbow', 'bowOld', { magicItemType: 'Weapon' });
  delete old.fields;
  old.fields = Object.fromEntries(Object.entries(drafts.find(d => d.name === 'Quillwood Longbow').fields).filter(([k]) => k !== 'Element Type'));
  const bases = await basePickerRows(await listedRows([old]));
  assert.deepEqual(bases.map(r => r.name), ['Quillwood Longbow']);
});

test('on a Small halfling ranger the combined weapon keeps 1d10, 20/40, Small, Bow, proficiency and Stormstring’s +2', async () => {
  servePack([entryNamed('Quillwood Longbow', 'bow'), entryNamed('Stormstring +2', 'storm')]);
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(HALFLING);
  await store.setClass(RANGER);
  store.recompute();
  assert.equal(String(store.size).toLowerCase(), 'small');

  // The Equipment step's homebrew branch: the row's numbers come from the entry's own card.
  const { getHomebrewEntryDetail } = await import('../../packages/client/src/utils/homebrewResolve.js');
  const { homebrewItemDetail } = await import('../../packages/client/src/utils/homebrewWeapon.js');
  const bowId = `homebrew:${PACK}:bow`;
  const stormId = `homebrew:${PACK}:storm`;
  const { entry } = await getHomebrewEntryDetail(bowId);
  const detail: Any = homebrewItemDetail(entry as Any);
  assert.equal(detail.weaponGroup, 'Bow');
  assert.equal(detail.handsRequired, 'Two-Handed');
  assert.equal(detail.weaponCategory, 'Military Ranged');
  assert.match(detail.weaponProperties, /\bSmall\b/);
  assert.equal(detail.property, undefined, 'weapon properties are not magic-item property text');

  const { canWieldAtSize } = await import('../../packages/shared/src/rules/smallWielder.js');
  assert.equal(canWieldAtSize(store.size, { name: 'Quillwood Longbow', handsRequired: detail.handsRequired, weaponProperties: detail.weaponProperties }).ok, true,
    'the Small property lets a halfling wield the two-handed bow');

  store.setSelectedEquipment([{
    id: bowId, internalId: bowId, name: 'Quillwood Longbow', equippedSlot: 'mainHand',
    weaponGroup: detail.weaponGroup, weaponCategory: detail.weaponCategory, weaponProperties: detail.weaponProperties,
    handsRequired: detail.handsRequired, goldCost: 30,
  }]);

  // Stormstring +2 on it, through the same compatibility evidence the Enchant flow builds.
  const { loadCompatibilitySources, restrictionFromSource, baseFromSource } = await import('../../packages/client/src/utils/enchantmentCompatibility.js');
  const [stormSrc, bowSrc] = await Promise.all([stormId, bowId].map(async id => (await loadCompatibilitySources([id]))[0]));
  const { homebrewEnhancement } = await import('../../packages/client/src/utils/homebrewWeapon.js');
  const enhancement = homebrewEnhancement(stormSrc.specifics);
  assert.equal(enhancement, 2, 'the prose "+2 attack rolls and damage rolls" reads as +2');
  const result = store.attachEnchantment(bowId, {
    compatibility: restrictionFromSource(stormSrc.specifics), id: stormId, internalId: stormId, name: 'Stormstring +2', enhancement,
  }, baseFromSource(bowSrc.specifics, bowSrc.name, bowSrc.internalId, bowSrc.id));
  assert.equal(result.status, 'compatible', result.reason);

  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  try {
    let w: Any = null;
    for (let i = 0; i < 100 && !(w = pm.weapon.value)?.damageDice; i++) await new Promise(r => setTimeout(r, 50));
    assert.ok(w, 'the sheet has a weapon');
    assert.equal(w.damageDice, '1d10');
    assert.deepEqual(w.groups, ['bow']);
    assert.equal(w.enhancement, 2);
    assert.equal(w.proficiencyBonus, 2);
    assert.equal(w.proficient, true, 'a ranger is proficient with a military ranged weapon');
    const ctx: Any = await pm.basicContextFor(store.selectedEquipmentList[0]);
    assert.equal(ctx?.damageDice, '1d10');
  } finally { scope.stop(); }

  // The delve reads the same card (heroSetup cardFieldsFromBundleEntry): range and properties are on it.
  const { loadEntryBundles } = await import('../../packages/client/src/api/interpreter.js');
  const root = (await loadEntryBundles([bowId])).find((e: Any) => e.internalId === bowId) as Any;
  assert.equal(root?.specifics?.Range, '20/40');
  assert.match(root?.specifics?.Properties ?? '', /Small/);
});
