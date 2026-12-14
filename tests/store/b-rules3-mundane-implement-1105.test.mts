/**
 * 0.8.351 (B-RULES3, B-RULES2's star probe finding): the PHB's mundane gear implements count as implements.
 *
 * Prod/local rows (Nov 5): Wand Implement ID_FMP_GEAR_14, Orb/Rod/Staff/Tome Implement, Holy Symbol ID_FMP_GEAR_27, Totem,
 * Ki Focus ID_FMP_GEAR_115 — category gear, no implementGroup, no magic item type; the type is in the name only.
 *  - isImplementCapable reads them (and not "Dowsing Rod", a gear row that merely says "rod");
 *  - a wizard holding only a mundane Wand Implement in the off hand: usePowerMath's implement is that wand (type wand,
 *    +0) — before, nothing counted as wielded and the implement context fell through;
 *  - a magic rod in the main hand + the mundane wand in the off hand: two wielded implements (a star choice), the magic
 *    rod is the one the attack goes through with no star, the wand's +0 adds nothing (Dual Implement Spellcaster).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules3-mundane-implement-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const WIZARD = 'ID_FMP_CLASS_9';
const WAND = '1795ad32-9c60-4078-8be5-5d97a6e31f5e';  // Wand Implement (ID_FMP_GEAR_14)
const ROD = '7617780d-8ad8-4c93-9efc-7669ac30a3f6';   // Rod of Corruption +1 (magicItemType Rod)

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
  assert.ok(row, `added ${id}`);
  store.setSelectedEquipment(store.selectedEquipmentList.map((e: Any) => (e === row ? { ...e, equippedSlot: slot } : e)));
  store.recompute();
  return store.selectedEquipmentList.find((e: Any) => e.id === row.id);
}
const tick = () => new Promise(r => setTimeout(r, 50));
async function eventually<T>(fn: () => T, timeoutMs = 6000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return fn();
    await tick();
  }
}

test('isImplementCapable: the PHB gear implements count; a gear row that only mentions a rod does not', async () => {
  const { isImplementCapable, mundaneImplementType } = await import('../../packages/client/src/utils/implementCapable.js');
  const gear = (n: number, name: string) => ({ internalId: `ID_FMP_GEAR_${n}`, name });
  const cases: Array<[Any, string | null]> = [
    [gear(14, 'Wand Implement'), 'wand'], [gear(3, 'Orb Implement'), 'orb'], [gear(12, 'Rod Implement'), 'rod'],
    [gear(13, 'Staff Implement'), 'staff'], [gear(101, 'Tome Implement'), 'tome'], [gear(27, 'Holy Symbol'), 'holy symbol'],
    [gear(87, 'Totem'), 'totem'], [gear(115, 'Ki Focus'), 'ki focus'],
    [gear(119, 'Dowsing Rod'), null], [gear(7, 'Sunrod'), null],
  ];
  for (const [row, type] of cases) {
    assert.equal(mundaneImplementType(row), type, row.name);
    assert.equal(isImplementCapable(row), type !== null, row.name);
  }
  // Not a gear row: a weapon named like an implement is not read by name.
  assert.equal(mundaneImplementType({ internalId: 'ID_FMP_WEAPON_1', name: 'Wand Implement' }), null);
});

test('a wizard holding only a mundane Wand Implement: it is the implement (wand, +0)', async () => {
  const store = await wizard();
  const wand = await addTo(store, WAND, 'offHand');
  assert.equal(wand.internalId, 'ID_FMP_GEAR_14');
  assert.ok(!wand.implementGroup && !wand.magicItemType, 'the stored row carries no implement field (name only)');
  const { usePowerMath, isImplementCapable } = await import('../../packages/client/src/composables/usePowerMath.js');
  assert.equal(isImplementCapable(wand), true);
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  try {
    await eventually(() => pm.implement.value ? true : null);
    assert.equal(pm.implement.value?.name, 'Wand Implement');
    assert.deepEqual(pm.implement.value?.implementTypes, ['wand']);
    assert.equal(pm.implement.value?.enhancement ?? 0, 0);
  } finally { scope.stop(); }
});

test('a magic rod in the main hand + the mundane wand in the off hand: two implements, the rod carries the attack', async () => {
  const store = await wizard();
  await addTo(store, WAND, 'offHand');
  await addTo(store, ROD, 'mainHand');
  const { usePowerMath, isImplementCapable } = await import('../../packages/client/src/composables/usePowerMath.js');
  const wielded = store.selectedEquipmentList.filter((e: Any) => ['implement', 'mainHand', 'offHand'].includes(e.equippedSlot) && isImplementCapable(e));
  assert.deepEqual(wielded.map((e: Any) => e.name).sort(), ['Rod of Corruption +1', 'Wand Implement'], 'two wielded implements — the Gear step offers a star choice');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  try {
    await eventually(() => /Rod of Corruption/.test(pm.implement.value?.name ?? '') ? true : null);
    assert.match(pm.implement.value?.name ?? '', /Rod of Corruption/, 'no star: the magic rod, not the mundane wand');
    assert.equal(pm.implement.value?.enhancement, 1);
    assert.ok(!pm.implement.value?.flatDamageBonus, "the wand's +0 adds nothing");
    // Starring the wand: the attack goes through the wand (RAW the wielder chooses).
    const wand = store.selectedEquipmentList.find((e: Any) => e.name === 'Wand Implement');
    store.setAttackImplement(wand.id);
    store.recompute();
    await eventually(() => pm.implement.value?.name === 'Wand Implement' ? true : null);
    assert.equal(pm.implement.value?.name, 'Wand Implement');
    assert.equal(pm.implement.value?.enhancement ?? 0, 0);
  } finally { scope.stop(); }
});
