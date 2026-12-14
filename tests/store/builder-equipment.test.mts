/**
 * Headless builder-store equipment tests — the compendium → builder bridge
 * (`addEquipmentByEntryId`), which had drifted from the Equipment step's own
 * picker in three ways a legal 4e build cannot survive:
 *
 *   GAP-14  a second copy of an owned weapon was refused by CATALOGUE id, so
 *           "short sword and short sword" — the archetypal Two-Blade Ranger —
 *           was unreachable.
 *   GAP-9   a second implement REPLACED the first, silently, so a Wizard
 *           could not hold the staff and the orb Dual Implement Spellcaster
 *           is written around.
 *   GAP-1   a compound magic item (a magic weapon / armour whose printed
 *           Weapon: / Armor: field names what it is built ON) equipped with
 *           no base at all: no group, no proficiency, no armour type.
 *
 * Runs the REAL pinia store against golden-corpus interpreter data and
 * recorded HTTP fixtures (tests/store-harness/shim.mjs).
 *
 * Run: npm run test:store
 * Record new fixtures: RECORD_HTTP=1 RECORD_BASE=http://127.0.0.1:3015 npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const FIGHTER = 'ID_FMP_CLASS_3';
const WIZARD = 'ID_FMP_CLASS_9';

// Retained rows, by entry uuid — the shape `addEquipmentByEntryId` is called with.
const SHORT_SWORD = '7af894ce-5fdc-4b73-82c0-6305e80d3851';   // ID_FMP_WEAPON_20, Off-Hand light blade
const STAFF_OF_RUIN = '67d7d14a-7857-44ca-9d18-3e3514cac3ba'; // ID_FMP_MAGIC_ITEM_2983, Magic Item Type: Staff
const ORB = '02728d87-11b3-437e-bc70-67f6b63fe918';           // ID_FMP_MAGIC_ITEM_845, Magic Item Type: Orb
const AEGIS_BLADE = '1b31e6a9-d637-46fe-b769-d3c8922da0a5';   // ID_FMP_MAGIC_ITEM_5619, Weapon: Heavy Blade, Light Blade
const MAGIC_WEAPON = '4ed4ebc2-251a-4064-b3f8-9246ae82fbef';  // ID_FMP_MAGIC_ITEM_731, Weapon: Any
const LONGSWORD = '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330';     // ID_FMP_WEAPON_19, the base Aegis Blade names

/** A hand-enchanted row: any base wearing the Aegis Blade template. */
const wearingAegis = (id: string, internalId: string, name: string) => ({
  id, internalId, name, equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade',
  handsRequired: 'One-Handed',
  enchantment: { id: AEGIS_BLADE, internalId: 'ID_FMP_MAGIC_ITEM_5619', name: 'Aegis Blade +3', enhancement: 3 },
});

async function freshStore(classId: string) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setClass(classId);
  store.recompute();
  return store;
}

const slots = (store: any) =>
  store.selectedEquipmentList.map((e: any) => `${e.name}:${e.equippedSlot ?? 'carried'}`);

// ── GAP-14: two of the same weapon ────────────────────────────────────────

test('GAP-14: a two-weapon build carries two short swords, main hand and off hand', async () => {
  const store = await freshStore(FIGHTER);

  const first = await store.addEquipmentByEntryId(SHORT_SWORD);
  assert.equal(first.ok, true, `first copy refused: ${JSON.stringify(first)}`);
  const second = await store.addEquipmentByEntryId(SHORT_SWORD);
  assert.equal(second.ok, true,
    `the second copy was refused by catalogue identity — ${JSON.stringify(second)}`);

  const rows = store.selectedEquipmentList;
  assert.equal(rows.length, 2, `two inventory rows (got ${JSON.stringify(slots(store))})`);
  assert.notEqual(rows[0].id, rows[1].id, 'the two rows have distinct ids');
  assert.equal(rows[0].id, SHORT_SWORD, 'the first copy keeps the plain entry uuid');
  assert.equal(rows[1].id, `${SHORT_SWORD}#2`, 'the second takes the picker instance suffix');
  assert.equal(rows[0].internalId, rows[1].internalId, 'both rows are the same catalogue weapon');
  assert.deepEqual(slots(store).sort(), ['Short sword:mainHand', 'Short sword:offHand']);

  // Both hands are full now, so a THIRD copy is a carried spare — it must
  // never evict a twin already in hand.
  const third = await store.addEquipmentByEntryId(SHORT_SWORD);
  assert.equal(third.ok, true, JSON.stringify(third));
  assert.deepEqual(slots(store).sort(),
    ['Short sword:carried', 'Short sword:mainHand', 'Short sword:offHand']);
  assert.equal(store.equipmentWarnings.length, 0, 'a carried spare displaces nothing, so it warns about nothing');
});

test('GAP-14: the refusal still fires for a genuinely duplicate ROW', async () => {
  const store = await freshStore(FIGHTER);
  assert.equal((await store.addEquipmentByEntryId(SHORT_SWORD)).ok, true);
  assert.equal((await store.addEquipmentByEntryId(SHORT_SWORD)).ok, true);
  assert.equal(store.selectedEquipmentList.length, 2);

  const again = await store.addEquipmentByEntryId(`${SHORT_SWORD}#2`);
  assert.equal(again.ok, false, 'adding the SAME row twice is still refused');
  assert.match(again.error, /already on this character/);
  assert.equal(store.selectedEquipmentList.length, 2, 'and nothing was added');
});

test('GAP-14: both copies and both hands survive save → restore', async () => {
  const store = await freshStore(FIGHTER);
  await store.addEquipmentByEntryId(SHORT_SWORD);
  await store.addEquipmentByEntryId(SHORT_SWORD);
  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.equal(payload.selectedEquipment.length, 2, 'both rows are written to the payload');

  const reopened = await freshStore(FIGHTER);
  assert.equal(await reopened.restoreFromPayload(payload, 'twin blades', null), true,
    `restore failed — ${reopened.error}`);
  const rows = reopened.selectedEquipmentList;
  assert.equal(rows.length, 2, 'both rows come back');
  assert.deepEqual(rows.map((e: any) => e.id).sort(), [SHORT_SWORD, `${SHORT_SWORD}#2`]);
  assert.deepEqual(slots(reopened).sort(), ['Short sword:mainHand', 'Short sword:offHand']);
  reopened.recompute();
  assert.equal(reopened.context.equipment.mainHand?.name, 'Short sword');
  assert.equal(reopened.context.equipment.offHand?.name, 'Short sword');
  assert.equal(reopened.context.equipment.offHand?.isOffHand, true);
});

// ── GAP-9: two implements ─────────────────────────────────────────────────

test('GAP-9: a Wizard holds a staff and an orb at once, and the context carries both', async () => {
  const store = await freshStore(WIZARD);

  const staff = await store.addEquipmentByEntryId(STAFF_OF_RUIN);
  assert.equal(staff.ok, true, JSON.stringify(staff));
  const orb = await store.addEquipmentByEntryId(ORB);
  assert.equal(orb.ok, true, JSON.stringify(orb));
  assert.equal(orb.replaced, undefined, 'the staff was not replaced');
  assert.equal(store.equipmentWarnings.length, 0,
    `nothing was forced, so nothing warns (got ${JSON.stringify(store.equipmentWarnings)})`);

  assert.deepEqual(slots(store), ['Staff of Ruin +2:implement', 'Orb of Inevitable Continuance +1:offHand']);
  store.recompute();
  const eq = store.context.equipment;
  assert.equal(eq.implement?.name, 'Staff of Ruin +2', 'the main-hand implement');
  assert.equal(eq.implement?.enhancementBonus, 2);
  assert.equal(eq.offHand?.name, 'Orb of Inevitable Continuance +1', 'the OFF-HAND implement the feat reads');
  assert.equal(eq.offHand?.enhancementBonus, 1);
  assert.equal(eq.offHand?.isOffHand, true);

  // The off-hand row is an implement, by the same test the Equipment step's
  // attack-implement picker uses.
  const { isImplementCapable } = await import('../../packages/client/src/composables/usePowerMath.js');
  const offRow = store.selectedEquipmentList.find((e: any) => e.equippedSlot === 'offHand');
  assert.equal(offRow.magicItemType, 'Orb');
  assert.equal(isImplementCapable(offRow), true, 'the off-hand orb is implement-capable');

  // Same shape in either hand: the off-hand implement is not a lesser record
  // than the main one — put the orb in the implement slot and every field the
  // engine adapters read comes out identical.
  const asMain = { ...offRow, equippedSlot: 'implement' };
  store.setSelectedEquipment([asMain]);
  store.recompute();
  const solo = store.context.equipment.implement;
  const { isOffHand: _off, itemSlot: _slot, ...pairedFields } = eq.offHand as Record<string, unknown>;
  const { itemSlot: _slot2, ...soloFields } = solo as Record<string, unknown>;
  assert.deepEqual(pairedFields, soloFields, 'the off-hand implement carries the same record as a main one');
});

test('GAP-9: a two-handed implement refuses the second one, out loud', async () => {
  const store = await freshStore(WIZARD);
  // A two-handed staff already in the implement slot: both hands are on it.
  store.setSelectedEquipment([{
    id: 'two-handed-staff', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_110', name: 'Mindwarp staff',
    implementGroup: 'Staff', handsRequired: 'Two-Handed', equippedSlot: 'implement',
  }]);
  store.recompute();

  const orb = await store.addEquipmentByEntryId(ORB);
  assert.equal(orb.ok, true, JSON.stringify(orb));
  assert.equal(orb.replaced, 'Mindwarp staff', 'the staff had to go');
  assert.ok(orb.warning && /two-handed/i.test(orb.warning), `the caller is told why: ${orb.warning}`);
  assert.equal(store.equipmentWarnings.length, 1, JSON.stringify(store.equipmentWarnings));
  assert.match(store.equipmentWarnings[0], /Mindwarp staff/);

  // Displaced, not deleted: the staff is still owned, just not in hand.
  assert.deepEqual(slots(store).sort(),
    ['Mindwarp staff:carried', 'Orb of Inevitable Continuance +1:implement']);
});

test('GAP-9: the same forced replacement is said once, however often it happens', async () => {
  // Swapping the same two-handed implement in and out over an orb repeats the
  // identical sentence; the summary renders the list as it stands, so without
  // a guard the player reads the same warning twice.
  const store = await freshStore(WIZARD);
  const staff = {
    id: 'two-handed-staff', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_110', name: 'Mindwarp staff',
    implementGroup: 'Staff', handsRequired: 'Two-Handed', equippedSlot: 'implement',
  };
  for (const pass of [1, 2, 3]) {
    store.setSelectedEquipment([staff]);
    store.recompute();
    const orb = await store.addEquipmentByEntryId(ORB);
    assert.equal(orb.ok, true, `pass ${pass}: ${JSON.stringify(orb)}`);
    assert.ok(orb.warning, `pass ${pass}: the caller is told every time`);
  }
  assert.equal(store.equipmentWarnings.length, 1,
    `the builder says it once (got ${JSON.stringify(store.equipmentWarnings)})`);
  assert.equal(new Set(store.builderNotices.map((n: { message: string }) => n.message)).size,
    store.builderNotices.length, 'and the rendered list holds no repeats');
});

test('GAP-9: a shield still competes with the off-hand implement', async () => {
  const store = await freshStore(WIZARD);
  store.setSelectedEquipment([
    { id: 'shield-row', internalId: 'ID_FMP_ARMOR_8', name: 'Heavy Shield', shieldBonus: 2, equippedSlot: 'shield' },
  ]);
  store.recompute();
  assert.equal((await store.addEquipmentByEntryId(STAFF_OF_RUIN)).ok, true);

  const orb = await store.addEquipmentByEntryId(ORB);
  assert.equal(orb.ok, true, JSON.stringify(orb));
  assert.equal(orb.replaced, 'Staff of Ruin +2', 'with the shield hand busy the orb replaces the staff');
  assert.ok(orb.warning && /Heavy Shield/.test(orb.warning), `the reason names the shield: ${orb.warning}`);

  store.recompute();
  assert.equal(store.context.equipment.shield?.name, 'Heavy Shield', 'the shield keeps its slot');
  assert.equal(store.context.equipment.implement?.name, 'Orb of Inevitable Continuance +1');
  assert.equal(store.context.equipment.offHand, undefined, 'no off-hand implement while a shield is carried');
  assert.deepEqual(slots(store).sort(),
    ['Heavy Shield:shield', 'Orb of Inevitable Continuance +1:implement', 'Staff of Ruin +2:carried']);
});

// ── GAP-1: compound magic items arrive on their base ──────────────────────

test('GAP-1: a compound magic weapon added as an item arrives on its base', async () => {
  const store = await freshStore(FIGHTER);
  const added = await store.addEquipmentByEntryId(AEGIS_BLADE);
  assert.equal(added.ok, true, JSON.stringify(added));

  const rows = store.selectedEquipmentList;
  assert.equal(rows.length, 1, 'one composite row, not a base-less half item');
  const row = rows[0];
  assert.equal(row.name, 'Longsword', 'the row IS the base weapon');
  assert.equal(row.internalId, 'ID_FMP_WEAPON_19');
  assert.equal(row.weaponGroup, 'Heavy Blade', 'the group the base-less item had none of');
  assert.equal(row.equippedSlot, 'mainHand');
  assert.equal(row.enchantment?.name, 'Aegis Blade +3', 'the magic item rides on top as its enchantment');
  assert.equal(row.enchantment?.enhancement, 3);
  assert.equal(row.enchantment?.goldCost, 17000, 'the player still paid for the magic item');
  assert.equal(row.goldCost, 0, 'and is not charged twice for the base it names');

  store.recompute();
  const mh = store.context.equipment.mainHand;
  assert.equal(mh?.name, 'Aegis Blade Longsword +3', 'the composite display name both assembly paths produce');
  assert.deepEqual(mh?.weaponGroups, ['heavy blade']);
  assert.equal(mh?.enhancementBonus, 3);
});

test('GAP-1 + GAP-14: the same compound item added twice does not evict the first', async () => {
  // The composed row's own id is the BASE's, so counting row ids alone made a
  // second "Aegis Blade +3" look like a first copy and it replaced the first
  // in the main hand — the eviction GAP-14 exists to prevent, reintroduced
  // through the compound path.
  const store = await freshStore(FIGHTER);
  assert.equal((await store.addEquipmentByEntryId(AEGIS_BLADE)).ok, true);
  const firstId = store.selectedEquipmentList[0].id;

  const second = await store.addEquipmentByEntryId(AEGIS_BLADE);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.replaced, undefined, 'the first copy was not displaced');

  const rows = store.selectedEquipmentList;
  assert.equal(rows.length, 2, `two composite rows (got ${JSON.stringify(slots(store))})`);
  assert.notEqual(rows[0].id, rows[1].id, 'distinct row ids');
  assert.equal(rows[0].id, firstId, 'the first row is untouched');
  assert.equal(rows[0].equippedSlot, 'mainHand', 'and keeps the main hand');
  for (const row of rows) {
    assert.equal(row.name, 'Longsword');
    assert.equal(row.enchantment?.name, 'Aegis Blade +3');
  }
  // One-handed, and the off hand was free, so the twin takes it.
  assert.deepEqual(slots(store).sort(), ['Longsword:mainHand', 'Longsword:offHand']);
  assert.equal(store.equipmentWarnings.length, 0, 'nothing was displaced, so nothing warns');

  // A third has nowhere to go and is carried, still without evicting a twin.
  assert.equal((await store.addEquipmentByEntryId(AEGIS_BLADE)).ok, true);
  assert.deepEqual(slots(store).sort(), ['Longsword:carried', 'Longsword:mainHand', 'Longsword:offHand']);
});

test('GAP-1: a copy is the same BASE wearing the same template, not the template alone', async () => {
  // Matching on the template alone counted every weapon wearing "Aegis Blade
  // +3" as a copy of every other, whatever it was built on — so a Battleaxe
  // already wearing one made a fresh Aegis Blade (a LONGSWORD, per its printed
  // base) look like a second copy and it was mis-slotted or left carried.
  const cross = await freshStore(FIGHTER);
  cross.setSelectedEquipment([wearingAegis('99999999-9999-4999-8999-999999999999', 'ID_FMP_WEAPON_1', 'Battleaxe')]);
  cross.recompute();

  const added = await cross.addEquipmentByEntryId(AEGIS_BLADE);
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.equal(added.replaced, 'Battleaxe',
    'a different base is a different item: normal slot competition, not a duplicate');
  assert.deepEqual(slots(cross).sort(), ['Battleaxe:carried', 'Longsword:mainHand'],
    'and the displaced axe steps back to inventory rather than being deleted');

  // Control: the SAME base wearing the SAME template really is a second copy.
  const same = await freshStore(FIGHTER);
  same.setSelectedEquipment([wearingAegis(LONGSWORD, 'ID_FMP_WEAPON_19', 'Longsword')]);
  same.recompute();

  const twin = await same.addEquipmentByEntryId(AEGIS_BLADE);
  assert.equal(twin.ok, true, JSON.stringify(twin));
  assert.equal(twin.replaced, undefined, 'a twin never evicts the copy already in hand');
  assert.deepEqual(slots(same).sort(), ['Longsword:mainHand', 'Longsword:offHand']);
});

test('GAP-1: a magic weapon that names no single base is refused, with what to do instead', async () => {
  const store = await freshStore(FIGHTER);
  const added = await store.addEquipmentByEntryId(MAGIC_WEAPON);   // Weapon: Any
  assert.equal(added.ok, false, `"Any" names no base, so the add cannot silently pick one: ${JSON.stringify(added)}`);
  assert.match(added.error, /Magic Weapon \+2/);
  assert.match(added.error, /Add the weapon it is printed on first/);
  assert.equal(store.selectedEquipmentList.length, 0, 'and no half item was seated');
});
