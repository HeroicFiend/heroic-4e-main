/**
 * 0.8.362 (rDFVv6dE — a user's pack magic bow was missing from their custom longbow's enchantment picker and
 * imported separately). A v1.2 pack like theirs (tests/data/homebrew/sample-weapons-v1.2.part, our own made-up pack
 * with the shapes the report lists) defines a custom base weapon, Quillwood Longbow, and a level 9 magic weapon,
 * Stormstring +2, whose Weapon field names that bow. Four faults, each checked through the real code:
 *  1. the Enchant picker offered a homebrew item only when the EDITOR's "Applies as an enchantment" flag was set — a
 *     .part magic weapon never is — so Stormstring was not listed (and a search did not narrow the homebrew rows);
 *  2. the compatibility check read "Quillwood Longbow" as an unknown weapon word: unresolved, so Apply was refused;
 *  3. the .dnd4e import looked loot up by name on the official server only: both came in as bare name-only rows,
 *     unpaired ("Couldn't pair … imported separately"), with no id, so clicking them showed nothing;
 *  4. (the overlapping rows were the picker's CSS — ItemPickerDrawer.vue `.picker-item { flex-shrink: 0 }` — not
 *     testable here.)
 * After the import, the one enchanted bow gives the sheet's weapon math Stormstring's +2.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/homebrew-enchant-part-1129.test.mts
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
const PACK = 'packSample12';
const BOW_ID = 'ID_TEST_SAMPLE_WEAPON_QUILLWOOD';
const STORM_ID = 'ID_TEST_SAMPLE_MAGIC_ITEM_STORMSTRING_2';

let drafts: Any[] = [];
before(async () => {
  const { parsePartFileXml, rawToHomebrewEntry } = await import('../../packages/client/src/utils/partFile.js');
  const xml = readFileSync(new URL('../data/homebrew/sample-weapons-v1.2.part', import.meta.url), 'utf8');
  drafts = parsePartFileXml(xml).elements.map(rawToHomebrewEntry);
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = {
    packs: { [PACK]: { pack: { name: 'Sample Weapons', ownerUid: 'u' }, entries: [
      { ...drafts.find(d => d.name === 'Quillwood Longbow'), id: 'bow', packId: PACK },
      { ...drafts.find(d => d.name === 'Stormstring +2'), id: 'storm', packId: PACK },
    ] } },
  };
});

async function bridgeRows(): Promise<{ rows: Any[]; bridge: Any }> {
  const { useHomebrewBridge } = await import('../../packages/client/src/composables/useHomebrewBridge.js');
  const bridge = useHomebrewBridge(ref([PACK]), ref(new Map([[PACK, 'Sample Weapons']])));
  await bridge.loadHomebrewEntries();
  return { rows: bridge.mergeWithHomebrew([], 'equipment'), bridge };
}

test('the Enchant picker offers Stormstring +2 (a .part magic weapon) and not the bow; a search narrows homebrew rows', async () => {
  const { rows } = await bridgeRows();
  const { homebrewIsTemplate, homebrewRowMatches } = await import('../../packages/client/src/utils/homebrewWeapon.js');
  // ItemPickerDrawer.vue displayEquipment, enchant mode on a weapon.
  const offered = rows.filter(i => i.magicItemType === 'Weapon'
    && (!String(i.internalId ?? '').startsWith('homebrew:') || homebrewIsTemplate(i)));
  assert.deepEqual(offered.map(r => r.name), ['Stormstring +2']);
  assert.deepEqual(rows.filter(r => homebrewRowMatches(r, { search: 'st' })).map(r => r.name), ['Stormstring +2']);
  assert.deepEqual(rows.filter(r => homebrewRowMatches(r, { minLevel: 10, maxLevel: 30 })).map(r => r.name), ['Quillwood Longbow'],
    'a level band drops the level 9 item; the bow has no level and stays');
});

test('Stormstring +2 is compatible with the Quillwood Longbow it names, and with nothing else', async () => {
  const { loadCompatibilitySources, restrictionFromSource, baseFromSource, enchantmentCompatibility } =
    await import('../../packages/client/src/utils/enchantmentCompatibility.js');
  const storm = (await loadCompatibilitySources([`homebrew:${PACK}:storm`]))[0];
  const bow = (await loadCompatibilitySources([`homebrew:${PACK}:bow`]))[0];
  const rule = restrictionFromSource(storm.specifics);
  assert.equal(rule.weapon, 'Quillwood Longbow');
  assert.deepEqual(enchantmentCompatibility(baseFromSource(bow.specifics, bow.name, bow.internalId, bow.id), rule).status, 'compatible');
  const longbow = baseFromSource({ Group: 'Bow', 'Weapon Category': 'Military Ranged' }, 'Longbow', 'ID_FMP_WEAPON_17');
  assert.notEqual(enchantmentCompatibility(longbow, rule).status, 'compatible', 'an ordinary longbow is not the Quillwood Longbow');
});

function dnd4eFile(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<D20Character game-system="D&amp;D4E">
 <CharacterSheet>
  <Details><name>Eryndor Oakshaft</name><Level>5</Level></Details>
  <AbilityScores>
   <Strength score="10" /><Constitution score="13" /><Dexterity score="21" />
   <Intelligence score="12" /><Wisdom score="14" /><Charisma score="8" />
  </AbilityScores>
  <StatBlock></StatBlock>
  <RulesElementTally>
   <RulesElement name="5" type="Level" internal-id="ID_INTERNAL_LEVEL_5" charelem="8" />
  </RulesElementTally>
  <LootTally>
   <loot count="1" equip-count="1" ShowPowerCard="1">
    <RulesElement name="Quillwood Longbow" type="Weapon" internal-id="${BOW_ID}" charelem="100" />
    <RulesElement name="Stormstring +2" type="Magic Item" internal-id="${STORM_ID}" charelem="101" />
   </loot>
  </LootTally>
 </CharacterSheet>
</D20Character>`;
}

test('the .dnd4e import keeps one Quillwood Longbow carrying Stormstring +2, in the main hand, and the sheet reads +2', async () => {
  const { bridge } = await bridgeRows();
  const { parseDnd4eFile, buildImportPayload } = await import('../../packages/client/src/utils/importDnd4e.js');
  // The official server knows neither (every lookup misses), as on prod for a pack's own items.
  const realFetch = globalThis.fetch;
  (globalThis as { fetch: unknown }).fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  let result: Any;
  try {
    // BuilderPage.vue onImportFile's fallback: the pack's entries by the id the .part gave them.
    result = await buildImportPayload(parseDnd4eFile(dnd4eFile()), (internalId: string) => {
      const item = bridge.findBySourceInternalId(internalId);
      return item ? {
        id: item.id, internalId: item.internalId, name: item.name, level: item.level ?? null,
        category: item.category ?? null, magicItemType: item.magicItemType ?? null, itemSlot: item.itemSlot ?? null,
        goldCost: item.goldCost ?? null, fields: item.fields ?? null,
      } : null;
    });
  } finally { (globalThis as { fetch: unknown }).fetch = realFetch; }
  assert.ok(!result.report.warnings.some((w: string) => /Couldn't pair/.test(w)), result.report.warnings.join(' | '));
  const rows = result.payload.selectedEquipment as Any[];
  assert.equal(rows.length, 1, JSON.stringify(rows.map(r => r.name)));
  const row = rows[0];
  assert.equal(row.name, 'Quillwood Longbow');
  assert.equal(row.id, `homebrew:${PACK}:bow`, 'the row has the pack id, so its details open');
  assert.equal(row.equippedSlot, 'mainHand');
  assert.equal(row.weaponGroup, 'Bow');
  assert.equal(row.enchantment?.name, 'Stormstring +2');
  assert.equal(row.enchantment?.internalId, `homebrew:${PACK}:storm`);
  assert.equal(row.enchantment?.enhancement, 2);
  assert.equal(row.acquiredFree, true);

  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(HALFLING);
  await store.setClass(RANGER);
  store.setSelectedEquipment(rows);
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  try {
    let w: Any = null;
    for (let i = 0; i < 100 && !(w = pm.weapon.value)?.damageDice; i++) await new Promise(r => setTimeout(r, 50));
    assert.equal(w?.damageDice, '1d10');
    assert.equal(w?.enhancement, 2);
  } finally { scope.stop(); }
});
