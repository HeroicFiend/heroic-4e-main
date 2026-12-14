/**
 * 0.8.351 (B-HBW2, OWED-1105 items 31 + 35's sibling 5; p3tmNC7vh9SnjbH2VKCO follow-up): what the 0.8.349 reply
 * said was still open for custom .part weapons.
 *  1. Named-weapon matching is by normalised containment: a magic weapon whose Weapon line names "Longbow" goes on an
 *     "Quillwood Longbow" (and on a custom bow tied to the Longbow by its Category id); an official Parrying Dagger is
 *     still no Dagger.
 *  2. A custom weapon with NO Weapon Category is tied to the official weapon by name ("Quillwood Longbow" → Longbow) or
 *     by a Category id (ID_FMP_WEAPON_40): it lists with Military Ranged and +2, and an elf wizard — whose only bow
 *     proficiency is "Weapon Proficiency (Longbow)" — is proficient with it on the sheet and in the Gear step. A human
 *     wizard is not (the control).
 *  3. Custom plain ARMOR from a .part is listed as plain armor and offered as a base.
 *  4. Offline (the tie's lookups fail) the weapon reads as it did before — nothing is guessed.
 *  5. The .part export / import round-trips H-GIFT2's visibility attributes together with these weapon fields.
 *
 * tests/data/homebrew/sample-weapon-tie-1105.part through the REAL parser, the harness stand-in for Firestore, the REAL
 * bridge, store, sheet math and proficiency composable; the official Longbow from recorded prod fixtures.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/homebrew-weapon-tie-1105.test.mts
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser as XmlDOMParser } from '@xmldom/xmldom';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope, ref } from 'vue';

type Any = any;
(globalThis as unknown as Record<string, unknown>).DOMParser = XmlDOMParser;

const ELF = 'ID_FMP_RACE_4';
const HUMAN = 'ID_FMP_RACE_7';
const WIZARD = 'ID_FMP_CLASS_9';
const PACK = 'packTie1105';
const PACK_NAME = 'Sample Weapons';

let drafts: Any[] = [];

before(async () => {
  const { parsePartFileXml, rawToHomebrewEntry } = await import('../../packages/client/src/utils/partFile.js');
  const xml = readFileSync(new URL('../data/homebrew/sample-weapon-tie-1105.part', import.meta.url), 'utf8');
  drafts = parsePartFileXml(xml).elements.map(rawToHomebrewEntry);
});

const entryNamed = (name: string, id: string, over: Record<string, unknown> = {}): Any => ({
  ...drafts.find(d => d.name === name), id, packId: PACK, ...over,
});
const ALL = () => [
  entryNamed('Quillwood Longbow', 'quillwood'), entryNamed('Sylvan Warbow', 'sylvan'),
  entryNamed('Stormstring Longbow +2', 'storm'), entryNamed('Wyrmhide Jerkin', 'wyrmhide'),
];

function servePack(entries: Any[]) {
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = {
    packs: { [PACK]: { pack: { name: PACK_NAME, ownerUid: 'u' }, entries } },
  };
}

async function listedRows(entries: Any[]): Promise<Any[]> {
  servePack(entries);
  const { useHomebrewBridge } = await import('../../packages/client/src/composables/useHomebrewBridge.js');
  const bridge = useHomebrewBridge(ref([PACK]), ref(new Map([[PACK, PACK_NAME]])));
  await bridge.loadHomebrewEntries();
  return bridge.mergeWithHomebrew([], 'equipment');
}

test('named-weapon matching is normalised containment for a custom base; an official base keeps the exact name', async () => {
  const { weaponNameContains, officialWeaponIdsInCategory, weaponNameCandidates } = await import('../../packages/client/src/utils/homebrewWeaponTie.js');
  assert.equal(weaponNameContains('Quillwood Longbow', 'Longbow'), true);
  assert.equal(weaponNameContains('Longbow (Large)', 'longbow'), true);
  assert.equal(weaponNameContains('Shortbowman’s Gift', 'Shortbow'), false, 'whole words only');
  assert.equal(weaponNameContains('Hand Crossbow', 'crossbow'), true);
  assert.deepEqual(officialWeaponIdsInCategory(' ID_FMP_WEAPON_40,ID_FMP_WEAPON_GROUP_32,ID_INTERNAL_CATEGORY_TWO-HANDED '), ['ID_FMP_WEAPON_40']);
  assert.deepEqual(officialWeaponIdsInCategory('ID_FMP_WEAPON_40', 'ID_FMP_WEAPON_40'), [], 'not the element’s own id');
  assert.deepEqual(weaponNameCandidates('Quillwood Longbow'), ['Quillwood Longbow', 'Quillwood', 'Longbow']);

  const { enchantmentCompatibility } = await import('../../packages/client/src/utils/enchantmentCompatibility.js');
  const rule = { type: 'Weapon', weapon: 'Longbow' };
  assert.equal(enchantmentCompatibility({ name: 'Quillwood Longbow', internalId: `homebrew:${PACK}:quillwood`, weaponGroup: 'Bow' }, rule).status, 'compatible');
  assert.equal(enchantmentCompatibility({ name: 'Sylvan Warbow', internalId: `homebrew:${PACK}:sylvan`, weaponGroup: 'Bow', countsAs: 'Longbow' }, rule).status, 'compatible',
    'a custom bow tied to the Longbow by its Category id');
  assert.equal(enchantmentCompatibility({ name: 'Sylvan Warbow', internalId: `homebrew:${PACK}:sylvan`, weaponGroup: 'Bow' }, rule).status, 'incompatible',
    'untied, a warbow is no longbow');
  assert.equal(enchantmentCompatibility({ name: 'Longbow', internalId: 'ID_FMP_WEAPON_40', weaponGroup: 'Bow' }, rule).status, 'compatible');
  assert.equal(enchantmentCompatibility({ name: 'Parrying Dagger', internalId: 'ID_FMP_WEAPON_9', weaponGroup: 'Light Blade' }, { type: 'Weapon', weapon: 'Dagger' }).status,
    'incompatible', 'an official Parrying Dagger is not a Dagger');
});

test('a custom weapon with no Weapon Category is tied to the Longbow by name or by Category id; plain armor is a base', async () => {
  const rows = await listedRows(ALL());
  const quillwood = rows.find(r => r.name === 'Quillwood Longbow');
  const sylvan = rows.find(r => r.name === 'Sylvan Warbow');
  assert.ok(quillwood && sylvan, `listed: ${rows.map(r => r.name).join(', ')}`);
  assert.equal(quillwood.weaponCategory, 'Military Ranged', 'by name: the Longbow’s category');
  assert.equal(quillwood.countsAsWeapon, 'Longbow');
  assert.equal(quillwood.fields['Proficiency Bonus'], '2', 'the Longbow’s +2 where the file states none');
  assert.equal(sylvan.weaponCategory, 'Military Ranged', 'by Category id ID_FMP_WEAPON_40');
  assert.equal(sylvan.countsAsWeapon, 'Longbow');

  const { typeFilterAdmits } = await import('../../packages/client/src/composables/useEquipmentFilters.js');
  const { isPlainBaseRow } = await import('../../packages/client/src/composables/equipmentBase.js');
  const weaponBases = rows.filter(r => typeFilterAdmits(r, 'Weapon')).filter(isPlainBaseRow).map(r => r.name).sort();
  assert.deepEqual(weaponBases, ['Quillwood Longbow', 'Sylvan Warbow']);
  const armorBases = rows.filter(r => typeFilterAdmits(r, 'Armor')).filter(isPlainBaseRow);
  assert.deepEqual(armorBases.map(r => r.name), ['Wyrmhide Jerkin'], 'custom plain armor is offered as a base');
  assert.equal(armorBases[0].category, 'armor');
  assert.equal(armorBases[0].armorCategory, 'Hide');
  assert.equal(String(armorBases[0].armorBonus), '3');

  const { homebrewItemDetail } = await import('../../packages/client/src/utils/homebrewWeapon.js');
  const jerkin: Any = homebrewItemDetail(drafts.find(d => d.name === 'Wyrmhide Jerkin'));
  assert.equal(jerkin.armorBonus, 3);
  assert.equal(jerkin.armorType, 'Light');
  assert.equal(jerkin.armorCategory, 'Hide');
  assert.equal(jerkin.checkPenalty, -1);
});

async function wizardWith(race: string) {
  servePack(ALL());
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(race);
  await store.setClass(WIZARD);
  store.recompute();
  // The Equipment step's homebrew branch: the row's numbers come from the entry detail (tied).
  const { getHomebrewEntryDetail } = await import('../../packages/client/src/utils/homebrewResolve.js');
  const { homebrewItemDetail } = await import('../../packages/client/src/utils/homebrewWeapon.js');
  const id = `homebrew:${PACK}:quillwood`;
  const { entry } = await getHomebrewEntryDetail(id);
  const detail: Any = homebrewItemDetail(entry as Any);
  store.setSelectedEquipment([{
    id, internalId: id, name: 'Quillwood Longbow', equippedSlot: 'mainHand',
    weaponGroup: detail.weaponGroup, weaponCategory: detail.weaponCategory, weaponProperties: detail.weaponProperties,
    handsRequired: detail.handsRequired, countsAsWeapon: detail.countsAsWeapon, goldCost: 30,
  }]);
  store.recompute();
  return { store, detail };
}

async function sheetWeapon(): Promise<Any> {
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  try {
    let w: Any = null;
    for (let i = 0; i < 100 && !(w = pm.weapon.value)?.damageDice; i++) await new Promise(r => setTimeout(r, 50));
    return w;
  } finally { scope.stop(); }
}

test('an elf wizard is proficient with the Quillwood Longbow through its Longbow tie; a human wizard is not', async () => {
  const elf = await wizardWith(ELF);
  assert.ok(elf.store.proficiencies.some((p: string) => /weapon proficiency \(longbow\)/i.test(p)),
    `the elf's longbow proficiency: ${elf.store.proficiencies.join(', ')}`);
  assert.equal(elf.detail.weaponCategory, 'Military Ranged');
  assert.equal(elf.detail.countsAsWeapon, 'Longbow');
  assert.equal(elf.detail.proficiencyBonus, 2);
  const { useEquipmentProficiency } = await import('../../packages/client/src/composables/useEquipmentProficiency.js');
  const scope = effectScope();
  const prof: Any = scope.run(() => useEquipmentProficiency());
  try {
    const verdict = prof.checkProficiency({ ...elf.store.selectedEquipmentList[0], category: 'weapon' });
    assert.equal(verdict.proficient, true, verdict.reason);
    assert.equal(verdict.confidence, 'full');
  } finally { scope.stop(); }
  const w = await sheetWeapon();
  assert.equal(w?.damageDice, '1d10');
  assert.equal(w?.proficient, true, 'the sheet credits the proficiency');
  assert.equal(w?.proficiencyBonus, 2);

  const human = await wizardWith(HUMAN);
  const scope2 = effectScope();
  const prof2: Any = scope2.run(() => useEquipmentProficiency());
  try {
    const verdict = prof2.checkProficiency({ ...human.store.selectedEquipmentList[0], category: 'weapon' });
    assert.equal(verdict.proficient, false, `a human wizard: ${verdict.reason}`);
  } finally { scope2.stop(); }
  const hw = await sheetWeapon();
  assert.equal(hw?.proficient, false);
});

test('offline (the lookups fail) a custom weapon reads as before: no category is guessed', async () => {
  const { withOfficialWeaponTie } = await import('../../packages/client/src/utils/homebrewWeaponTie.js');
  const failing = { byId: async () => { throw new TypeError('Failed to fetch'); }, byName: async () => { throw new TypeError('Failed to fetch'); } };
  const bow = entryNamed('Quillwood Longbow', 'quillwood');
  const out = await withOfficialWeaponTie(bow, failing);
  assert.equal(out, bow, 'the same entry back');
  assert.equal(out.fields['Weapon Category'], undefined);
  // A weapon that states its category is not looked up by name at all.
  let asked = 0;
  const counting = { byId: async () => { asked++; return null; }, byName: async () => { asked++; return null; } };
  await withOfficialWeaponTie({ ...bow, fields: { ...bow.fields, 'Weapon Category': 'Superior Ranged' } }, counting);
  assert.equal(asked, 0);
});

test('the .part export round-trips H-GIFT2’s visibility attributes with the weapon and armor fields', async () => {
  const { buildPartExport } = await import('../../packages/client/src/utils/homebrewPackTransfer.js');
  const { parsePartFileXml, rawToHomebrewEntry } = await import('../../packages/client/src/utils/partFile.js');
  const { homebrewMundaneWeapon, homebrewMundaneArmor } = await import('../../packages/client/src/utils/homebrewWeapon.js');
  const { entryVisibilityChoice } = await import('../../packages/client/src/utils/homebrewVisibility.js');
  const pack: Any = { id: PACK, name: PACK_NAME, ownerUid: 'u', hiddenFromPlayers: true };
  const entries: Any[] = [
    entryNamed('Sylvan Warbow', 'sylvan', { visibilityChoice: 'dm', visibility: 'dm' }),
    entryNamed('Quillwood Longbow', 'quillwood', { visibilityChoice: 'players', visibility: 'players' }),
    // An editor-made plain weapon: `Weapon Group`, no Category.
    { ...entryNamed('Quillwood Longbow', 'editor'), name: 'Elven Warblade', sourceInternalId: undefined, sourceXml: undefined,
      fields: { 'Element Type': 'Weapon', Damage: '1d8', 'Weapon Group': 'Heavy Blade', 'Weapon Category': 'Military Melee', 'Proficiency Bonus': '3' } },
    entryNamed('Wyrmhide Jerkin', 'wyrmhide'),
  ];
  const { xml, exported, skipped } = buildPartExport(pack, entries);
  assert.equal(exported, 4);
  assert.equal(skipped, 0);
  assert.match(xml, /<D20Rules game-system="D&amp;D4E" h4e-hidden-from-players="true">/);
  assert.match(xml, /<RulesElement name="Sylvan Warbow" type="Weapon"[^>]* h4e-visibility="dm">/);
  assert.match(xml, /<Category>ID_FMP_WEAPON_40,ID_FMP_WEAPON_GROUP_32,ID_INTERNAL_CATEGORY_TWO-HANDED<\/Category>/);
  assert.doesNotMatch(xml, /<specific name="Category">/, 'the ids go out as the element’s Category, not a specific');
  assert.match(xml, /<RulesElement name="Wyrmhide Jerkin" type="Armor"/);
  assert.match(xml, /<RulesElement name="Elven Warblade" type="Weapon"[\s\S]*?<specific name="Group">Heavy Blade<\/specific>/);
  assert.doesNotMatch(xml, /_Counts As Weapon|Element Type/, 'no in-memory or bookkeeping fields go out');

  const parsed = parsePartFileXml(xml);
  assert.equal(parsed.hiddenFromPlayers, true);
  const back = parsed.elements.map(rawToHomebrewEntry);
  const by = (n: string) => back.find((e: Any) => e.name === n) as Any;
  const sylvan = by('Sylvan Warbow');
  assert.equal(entryVisibilityChoice(sylvan), 'dm');
  assert.equal(sylvan.fields['Category'], 'ID_FMP_WEAPON_40,ID_FMP_WEAPON_GROUP_32,ID_INTERNAL_CATEGORY_TWO-HANDED');
  assert.equal(sylvan.fields['Element Type'], 'Weapon');
  assert.equal(sylvan.fields['Damage'], '1d10');
  assert.equal(sylvan.fields['Group'], 'Bow');
  assert.equal(sylvan.magicItemType, null);
  assert.equal(homebrewMundaneWeapon(sylvan), 'weapon');
  assert.equal(entryVisibilityChoice(by('Quillwood Longbow')), 'players');
  const blade = by('Elven Warblade');
  assert.equal(homebrewMundaneWeapon(blade), 'weapon');
  assert.equal(blade.fields['Group'], 'Heavy Blade');
  assert.equal(blade.fields['Proficiency Bonus'], '3');
  const jerkin = by('Wyrmhide Jerkin');
  assert.equal(homebrewMundaneArmor(jerkin), 'armor');
  assert.equal(jerkin.magicItemType, null);
  assert.equal(entryVisibilityChoice(jerkin), null, 'no choice of its own: follows the pack default');

  // And the round-tripped Sylvan Warbow ties to the Longbow again by its Category id.
  const rows = await listedRows([{ ...sylvan, id: 'sylvan2', packId: PACK }]);
  assert.equal(rows.find(r => r.name === 'Sylvan Warbow')?.countsAsWeapon, 'Longbow');
});
