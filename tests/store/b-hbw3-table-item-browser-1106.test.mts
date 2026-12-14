/**
 * 0.8.353 (B-HBW3; H-GIFT2's not-reached line): the table's item browser browses FOR the character picked in it. The
 * Gear step's composables (useEquipmentFilters, useEquipmentProficiency — the ItemPickerDrawer's) read the provided
 * character's level, proficiencies and race (composables/itemBrowserCharacter) instead of the builder store, which at
 * the table holds whatever was last opened, or nothing (level 1, so the server's level + 4 cap listed level 1–5 only).
 *
 * The REAL composables run inside a component tree rendered with Vue's server renderer (setup + provide/inject, no
 * DOM); the equipment request is captured from fetch. Builder store empty (no character open), as at the table.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-hbw3-table-item-browser-1106.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { createSSRApp, defineComponent, h, provide, ref } from 'vue';
import { renderToString } from 'vue/server-renderer';

type Any = any;

async function browseAs(character: Any | undefined) {
  const { useEquipmentFilters } = await import('../../packages/client/src/composables/useEquipmentFilters.js');
  const { useEquipmentProficiency } = await import('../../packages/client/src/composables/useEquipmentProficiency.js');
  const { ITEM_BROWSER_CHARACTER } = await import('../../packages/client/src/composables/itemBrowserCharacter.js');
  let filters: Any; let prof: Any;
  const Drawer = defineComponent({ setup() {
    prof = useEquipmentProficiency();
    filters = useEquipmentFilters(prof.isProficient);
    return () => h('div');
  } });
  const Table = defineComponent({ setup() {
    if (character !== undefined) provide(ITEM_BROWSER_CHARACTER, ref(character));
    return () => h(Drawer);
  } });
  const pinia = createPinia();
  setActivePinia(pinia);
  const app = createSSRApp(Table);
  app.use(pinia);
  await renderToString(app);
  const bodies: Any[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: Any) => {
    if (String(url).includes('/api/builder/equipment')) { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 }); }
    return realFetch(url as never, init);
  }) as typeof fetch;
  try { await filters.loadEquipment(); } finally { globalThis.fetch = realFetch; }
  return { body: bodies[0], prof, filters };
}

const LONGSWORD = { id: 'ls', internalId: 'ID_FMP_WEAPON_32', name: 'Longsword', category: 'weapon', weaponCategory: 'Military Melee', weaponGroup: 'Heavy Blade' };
const CHAINMAIL = { id: 'cm', internalId: 'ID_FMP_ARMOR_4', name: 'Chainmail', category: 'armor', armorType: 'Heavy', armorCategory: 'Chain' };

test('a picked character: its level drives the level + 4 cap, its stamp\'s proficiencies the filter, its race the request', async () => {
  const { itemBrowserCharacterFromDoc } = await import('../../packages/client/src/composables/itemBrowserCharacter.js');
  const fighter = itemBrowserCharacterFromDoc({
    id: 'c1', name: 'Borin', level: 9, raceName: 'Dwarf',
    cachedStats: { proficiencies: ['Weapon Proficiency (Military Melee)', 'Armor Proficiency (Chainmail)', 'Armor Proficiency (Leather)'], size: 'Medium' },
    payload: { level: 9, selectedFeats: [{ id: 'f', name: 'Weapon Focus' }] },
  });
  assert.deepEqual({ level: fighter.level, race: fighter.raceName, feats: fighter.featNames }, { level: 9, race: 'Dwarf', feats: ['Weapon Focus'] });
  const { body, prof } = await browseAs(fighter);
  assert.equal(body.level, '9', 'the server soft-caps at 9 + 4, not 1 + 4');
  assert.equal(body.raceName, 'Dwarf');
  assert.match(String(body.classWeaponProf), /Military Melee/);
  assert.match(String(body.classArmorProf), /Chainmail/);
  assert.equal(prof.isProficient(LONGSWORD), true, 'the fighter is proficient with a longsword');
  assert.equal(prof.isProficient(CHAINMAIL), true);
});

test('a wizard picked instead: not proficient with the longsword or chainmail', async () => {
  const { itemBrowserCharacterFromDoc } = await import('../../packages/client/src/composables/itemBrowserCharacter.js');
  const wizard = itemBrowserCharacterFromDoc({ id: 'c2', name: 'Zel', level: 3, cachedStats: { proficiencies: ['Weapon Proficiency (Dagger)', 'Weapon Proficiency (Quarterstaff)', 'Armor Proficiency (Cloth)'] } });
  const { body, prof } = await browseAs(wizard);
  assert.equal(body.level, '3');
  assert.equal(prof.isProficient(LONGSWORD), false);
  assert.equal(prof.isProficient(CHAINMAIL), false);
});

test('the table with nobody picked: every level, no proficiencies; the builder (nothing provided) still reads the store', async () => {
  const { NO_CHARACTER_LEVEL } = await import('../../packages/client/src/composables/itemBrowserCharacter.js');
  const nobody = await browseAs(null);
  assert.equal(nobody.body.level, String(NO_CHARACTER_LEVEL));
  assert.equal(nobody.body.classWeaponProf, undefined);
  const builder = await browseAs(undefined);
  assert.equal(builder.body.level, '1', 'no character open in the builder store: level 1 (the old table behaviour, now builder-only)');
});

test('a character document with no stamp reads as level from the doc and no proficiencies (never throws)', async () => {
  const { itemBrowserCharacterFromDoc, tableSubject } = await import('../../packages/client/src/composables/itemBrowserCharacter.js');
  const c = itemBrowserCharacterFromDoc({ id: 'c3', name: null, level: 40 });
  assert.deepEqual({ level: c.level, profs: c.proficiencies, name: c.name }, { level: 30, profs: [], name: 'Character' });
  assert.equal(itemBrowserCharacterFromDoc({ id: 'c4', payload: { level: 7 } }).level, 7);
  assert.equal(tableSubject(null).atTable, true);
  assert.equal(tableSubject(c).name, 'Character');
});
