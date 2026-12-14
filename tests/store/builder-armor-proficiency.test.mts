/**
 * "Proficient only" for ARMOR rows as the shop delivers them (AEXp7Zhza5FsQAAbuh7F — reopened twice):
 * the equipment API's armor rows carry the CATEGORY ("Light" / "Heavy" / "Shield") in `armorType`, not the type.
 * 0.8.298 fixed the weapon half; 0.8.303 stops "Heavy" matching "Shield Proficiency (Heavy)" so a fighter no longer
 * sees plate. Real store, real class grants, rows shaped like the live API.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const FIGHTER = 'ID_FMP_CLASS_3';
const WIZARD = 'ID_FMP_CLASS_9';

async function freshStore() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  return store;
}

/** Base armor rows exactly as /api/builder/equipment?slot=armor returns them (category word, no type). */
const ROWS = [
  { id: 'r-cloth', name: 'Cloth Armor (Basic Clothing)', category: 'armor', armorType: 'Light', goldCost: 1 },
  { id: 'r-leather', name: 'Leather Armor', category: 'armor', armorType: 'Light', goldCost: 25 },
  { id: 'r-hide', name: 'Hide Armor', category: 'armor', armorType: 'Light', goldCost: 30 },
  { id: 'r-chain', name: 'Chainmail', category: 'armor', armorType: 'Heavy', goldCost: 40 },
  { id: 'r-scale', name: 'Scale Armor', category: 'armor', armorType: 'Heavy', goldCost: 45 },
  { id: 'r-plate', name: 'Plate Armor', category: 'armor', armorType: 'Heavy', goldCost: 50 },
];

/**
 * 0.8.304 (reopened a THIRD time — Banded Mail and Splint Mail still offered): rows as the API returns them
 * since 0.8.304, carrying the compendium's 'Armor Category'. The category is the six PHB words for most
 * rows and the armor's own name for the Mordenkainen's armors, each of which needs its own feat (MME p.10).
 * The names deliberately defeat the keyword fallback: "Forgemail" says nothing, "Full Plate" says "plate".
 */
const CATEGORY_ROWS = [
  { id: 'c-feyweave', name: 'Feyweave Armor', category: 'armor', armorType: 'Light', armorCategory: 'Cloth', goldCost: 1 },
  { id: 'c-drowmesh', name: 'Drowmesh', category: 'armor', armorType: 'Light', armorCategory: 'Leather', goldCost: 1 },
  { id: 'c-forgemail', name: 'Forgemail', category: 'armor', armorType: 'Heavy', armorCategory: 'Chain', goldCost: 1 },
  { id: 'c-banded', name: 'Banded Mail', category: 'armor', armorType: 'Heavy', armorCategory: 'Banded Mail', goldCost: 55 },
  { id: 'c-splint', name: 'Splint Mail', category: 'armor', armorType: 'Heavy', armorCategory: 'Splint Mail', goldCost: 55 },
  { id: 'c-full', name: 'Full Plate', category: 'armor', armorType: 'Heavy', armorCategory: 'Full Plate', goldCost: 60 },
  { id: 'c-studded', name: 'Studded Leather', category: 'armor', armorType: 'Light', armorCategory: 'Studded Leather', goldCost: 30 },
];

async function verdicts(classId: string, opts: { rows?: typeof ROWS | typeof CATEGORY_ROWS; customProficiencies?: string[] } = {}): Promise<Record<string, boolean>> {
  const store = await freshStore();
  await store.setClass(classId);
  if (opts.customProficiencies) store.customProficiencies = [...opts.customProficiencies];
  store.recompute();
  assert.ok(store.proficiencies.some(p => /armor proficiency/i.test(p)), `class grants armor proficiencies: ${store.proficiencies.join(' | ')}`);
  const { useEquipmentProficiency } = await import('../../packages/client/src/composables/useEquipmentProficiency.js');
  const { isProficient } = useEquipmentProficiency();
  const out: Record<string, boolean> = {};
  for (const r of opts.rows ?? ROWS) out[r.name] = isProficient(r as never);
  return out;
}

test('a level 1 fighter is offered every base armor but plate', async () => {
  const v = await verdicts(FIGHTER);
  assert.deepStrictEqual(v, {
    'Cloth Armor (Basic Clothing)': true, 'Leather Armor': true, 'Hide Armor': true,
    'Chainmail': true, 'Scale Armor': true, 'Plate Armor': false,
  });
});

test('a level 1 wizard is offered cloth only', async () => {
  const v = await verdicts(WIZARD);
  assert.deepStrictEqual(v, {
    'Cloth Armor (Basic Clothing)': true, 'Leather Armor': false, 'Hide Armor': false,
    'Chainmail': false, 'Scale Armor': false, 'Plate Armor': false,
  });
});

test('with the Armor Category on the row, a fighter is offered chain and cloth by category and no Mordenkainen\'s armor', async () => {
  const v = await verdicts(FIGHTER, { rows: CATEGORY_ROWS });
  assert.deepStrictEqual(v, {
    'Feyweave Armor': true, 'Drowmesh': true, 'Forgemail': true,
    'Banded Mail': false, 'Splint Mail': false, 'Full Plate': false, 'Studded Leather': false,
  });
});

test('a wizard is offered Feyweave (cloth) and nothing heavier, whatever the name says', async () => {
  const v = await verdicts(WIZARD, { rows: CATEGORY_ROWS });
  assert.deepStrictEqual(v, {
    'Feyweave Armor': true, 'Drowmesh': false, 'Forgemail': false,
    'Banded Mail': false, 'Splint Mail': false, 'Full Plate': false, 'Studded Leather': false,
  });
});

test('the Mordenkainen\'s feat unlocks exactly its own armor', async () => {
  const v = await verdicts(FIGHTER, { rows: CATEGORY_ROWS, customProficiencies: ['Armor Proficiency (Banded Mail)'] });
  assert.equal(v['Banded Mail'], true, 'Armor Proficiency (Banded Mail) is the feat\'s grant');
  assert.equal(v['Splint Mail'], false);
  assert.equal(v['Full Plate'], false, 'plate proficiency is not full plate proficiency');
});

test('a stored row without the category (saved before 0.8.304) still reads the two-word names', async () => {
  const OLD_ROWS = [
    { id: 'o-banded', name: 'Banded Mail', category: 'armor', armorType: 'Heavy', goldCost: 55 },
    { id: 'o-full', name: 'Full Plate', category: 'armor', armorType: 'Heavy', goldCost: 60 },
    { id: 'o-studded', name: 'Studded Leather', category: 'armor', armorType: 'Light', goldCost: 30 },
    { id: 'o-chain', name: 'Chainmail', category: 'armor', armorType: 'Heavy', goldCost: 40 },
  ];
  const v = await verdicts(FIGHTER, { rows: OLD_ROWS as never });
  assert.deepStrictEqual(v, { 'Banded Mail': false, 'Full Plate': false, 'Studded Leather': false, 'Chainmail': true });
});
