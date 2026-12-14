/**
 * 0.8.353 (B-RULES4 item 5; owed from B-RULES3 item 2): mundane PHB implements in the DELVE SEAT's own implement
 * reading. B-RULES3 made the sheet's power math (usePowerMath implItem) count a mundane Wand Implement and prefer a magic
 * implement with no star; the resolver the table and the seat read (usePowerUsage selectHeldImplement → heroSetup) still
 * took the implement slot first. Now both rank with utils/implementTiebreak.
 *
 * Wizard L5 (Implement Proficiency: Orb, Staff, Wand), prod rows Wand Implement (ID_FMP_GEAR_14) and Staff of the War
 * Mage +1 (a magic staff the wizard is proficient with — a ROD is not a wizard implement, and the table/seat resolver
 * rightly leaves an unproficient rod out; the sheet's pick does not check proficiency — reported, not changed):
 *   - the wand alone in the implement slot: the seat's implement is the wand, +0 (as the sheet);
 *   - the wand in the IMPLEMENT SLOT + the staff in the main hand, no star: the seat goes through the staff, +1 (the
 *     sheet does; the seat used the wand before);
 *   - the wand starred: the seat goes through the wand, +0.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules4-mundane-implement-seat-1106.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const WIZARD = 'ID_FMP_CLASS_9';
const WAND = '1795ad32-9c60-4078-8be5-5d97a6e31f5e';  // Wand Implement (ID_FMP_GEAR_14)
const STAFF = 'd88815c2-2339-43af-93ca-8debb9f3f99a'; // Staff of the War Mage +1 (ID_FMP_MAGIC_ITEM_922, Staff — a wizard implement)
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

async function wizard() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass(WIZARD);
  store.setLevel(5);
  store.recompute();
  return store;
}
async function addTo(store: Any, id: string, slot: string) {
  const r = await store.addEquipmentByEntryId(id);
  assert.equal(r.ok, true, JSON.stringify(r));
  const row = store.selectedEquipmentList.find((e: Any) => e.id === id || String(e.id ?? '').startsWith(id));
  store.setSelectedEquipment(store.selectedEquipmentList.map((e: Any) => (e === row ? { ...e, equippedSlot: slot } : e)));
  store.recompute();
  return store.selectedEquipmentList.find((e: Any) => e.id === row.id);
}
const tick = () => new Promise(r => setTimeout(r, 50));
async function eventually<T>(fn: () => T, timeoutMs = 6000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > timeoutMs) return fn(); await tick(); }
}

/** The sheet's implement (usePowerMath) and the seat's (the delve's headless derivation → buildHeroSetup). */
async function sheetAndSeat(store: Any): Promise<{ sheet: Any; seat: Any; held: Any }> {
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  await eventually(() => pm.implement.value ? true : null);
  await tick();
  const sheet = { name: pm.implement.value?.name, enhancement: pm.implement.value?.enhancement ?? 0 };
  scope.stop();
  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const { selectHeldImplement } = await import('../../packages/client/src/composables/usePowerUsage.js');
  const derived: Any = await deriveCharacterSnapshot(payload);
  assert.equal(derived.status, 'resolved', JSON.stringify({ ...derived, payload: undefined }).slice(0, 600));
  const held = selectHeldImplement(derived.payload, derived.stamp.proficiencies, derived.stamp.implementInternalId);
  const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 5)]);
  const built: Any = buildHeroSetup({ name: 'Wiz', level: 5, className: 'Wizard', payload: derived.payload }, derived.stamp, details,
    { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Wiz' } as Any, sources);
  return { sheet, seat: { name: built.setup.implement?.name, enhancement: built.setup.implement?.enhancement ?? 0 }, held };
}

test('the wand alone in the implement slot: sheet and seat both use it, +0', async () => {
  const store = await wizard();
  await addTo(store, WAND, 'implement');
  const { sheet, seat } = await sheetAndSeat(store);
  assert.deepEqual(sheet, { name: 'Wand Implement', enhancement: 0 });
  assert.deepEqual(seat, sheet, 'the seat agrees with the sheet');
});

test('the wand in the implement slot + a magic staff in the main hand, no star: both go through the staff (+1)', async () => {
  const store = await wizard();
  await addTo(store, WAND, 'implement');
  await addTo(store, STAFF, 'mainHand');
  const { sheet, seat, held } = await sheetAndSeat(store);
  assert.match(sheet.name ?? '', /Staff of the War Mage/);
  assert.equal(sheet.enhancement, 1);
  assert.match(held?.name ?? '', /Staff of the War Mage/, 'selectHeldImplement (the table and the seat) picks the staff');
  assert.match(seat.name ?? '', /Staff of the War Mage/, 'the seat goes through the staff, as the sheet does');
  assert.equal(seat.enhancement, 1);
});

test('the wand starred: both go through the wand (+0)', async () => {
  const store = await wizard();
  const wand = await addTo(store, WAND, 'implement');
  await addTo(store, STAFF, 'mainHand');
  store.setAttackImplement(wand.id);
  store.recompute();
  const { sheet, seat } = await sheetAndSeat(store);
  assert.deepEqual(sheet, { name: 'Wand Implement', enhancement: 0 });
  assert.deepEqual(seat, sheet);
});

test('the ranking: superior 0, magic or weapliment 1, mundane gear 2', async () => {
  const { implementTiebreak } = await import('../../packages/client/src/utils/implementTiebreak.js');
  assert.equal(implementTiebreak({ internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_3', name: 'Accurate orb' }), 0);
  assert.equal(implementTiebreak({ internalId: 'ID_FMP_WEAPON_77', name: 'Dagger', weaponProperties: 'Accurate' }), 0);
  assert.equal(implementTiebreak({ internalId: 'ID_FMP_MAGIC_ITEM_9', name: 'Rod of Corruption +1', magicItemType: 'Rod' }), 1);
  assert.equal(implementTiebreak({ internalId: 'ID_FMP_WEAPON_9', name: 'Quarterstaff' }), 1);
  assert.equal(implementTiebreak({ internalId: 'ID_FMP_GEAR_14', name: 'Wand Implement' }), 2);
  assert.equal(implementTiebreak({ internalId: 'ID_FMP_GEAR_27', name: 'Holy Symbol' }), 2);
});
