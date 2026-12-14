/**
 * The Implement browser's candidate POOL, not just its predicate.
 *
 * `canUseAsImplement` was unit-tested and correct, and still did nothing in
 * the real drawer: for the implement slot two untouched filters ran ahead of
 * it. `useEquipmentFilters` asks the API for `magicItemType=Implement` — a
 * Songblade is filed as a Weapon, so it was never fetched — and then keeps
 * only rows whose `inferEquipmentSlot` is 'implement', which sends anything
 * weapon-typed to 'mainHand' first. Branches 3 and 4 of the predicate were
 * unreachable, and the live screenshot showed it: twenty wands, no songblade.
 *
 * These run the real composable with the two hooks the drawer gives it.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';

const SONGBLADE = '07634ebf-9865-4752-848e-fd0df89ea029';
const LONGSWORD = '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330';

/** Rows as /api/builder/equipment returns them. */
const WAND = { id: 'w1', internalId: 'ID_FMP_MAGIC_ITEM_3', name: 'Magic Wand +1', category: 'item', magicItemType: 'Wand', itemSlot: null, level: 1, sourceBook: 'PHB', rarity: null, goldCost: 360, shortDescription: null };
const ARMOUR = { id: 'a1', internalId: 'ID_FMP_ARMOR_65', name: 'Aarakocra Feather Armor', category: 'armor', magicItemType: null, itemSlot: 'Body', level: 2, sourceBook: 'PHB', rarity: null, goldCost: 40, shortDescription: null, armorType: 'Cloth' };
const SONGBLADE_ROW = { id: SONGBLADE, internalId: 'ID_FMP_MAGIC_ITEM_4769', name: 'Harsh Songblade +2', category: 'item', magicItemType: 'Weapon', itemSlot: null, level: 8, sourceBook: 'PHB2', rarity: 'Uncommon', goldCost: 3400, shortDescription: null };
const LONGSWORD_ROW = { id: LONGSWORD, internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', category: 'weapon', magicItemType: null, itemSlot: null, level: null, sourceBook: 'PHB', rarity: null, goldCost: 15, shortDescription: null };
// The Staff-group rows as the group query returns them (0.8.304, NS9wk21sBnRdVzBWfp3B).
const QUARTERSTAFF_ROW = { id: 'qs', internalId: 'ID_FMP_WEAPON_38', name: 'Quarterstaff', category: 'weapon', magicItemType: null, itemSlot: 'Two-Hands', level: null, sourceBook: 'PHB', rarity: null, goldCost: 5, shortDescription: null, weaponGroup: 'Staff', weaponCategory: 'Simple Melee' };
const QUARTERSTAFF_END_ROW = { ...QUARTERSTAFF_ROW, id: 'qs2', internalId: 'ID_FMP_WEAPON_38_2', name: 'Quarterstaff - Secondary End', itemSlot: 'Off-hand' };

/** The API, as the two queries and the declaration service answer them. */
function serveBrowse() {
  const real = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(typeof input === 'string' ? input : input.url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (url.includes('/api/builder/equipment') && init?.method === 'POST') {
      calls.push(`equipment:${body.magicItemType ?? 'none'}${body.weaponGroup ? `:${body.weaponGroup}` : ''}`);
      // The implement query returns printed implements and the junk the
      // ticket complained about; the weapon variant returns the songblade;
      // the Staff-group variant returns the quarterstaff and its secondary-end twin.
      const items = body.weaponGroup === 'Staff' ? [QUARTERSTAFF_ROW, QUARTERSTAFF_END_ROW]
        : body.magicItemType === 'Weapon' ? [SONGBLADE_ROW] : [WAND, ARMOUR];
      return new Response(JSON.stringify({ items, total: items.length }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/api/builder/equipment?nameExact=')) {
      calls.push('nameExact');
      return new Response(JSON.stringify({ items: [LONGSWORD_ROW] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/api/builder/entry-details')) {
      calls.push('entry-details');
      return new Response(JSON.stringify({ entries: [{ ...LONGSWORD_ROW }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/api/interpreter/equipment-details')) {
      calls.push('declarations');
      const ids: string[] = body.ids ?? [];
      return new Response(JSON.stringify({
        items: ids.map(id => ({
          id, rawRules: [],
          implementEquiv: id === SONGBLADE ? 'Instrument' : null,
          implementFor: id === SONGBLADE ? ['Bard'] : null,
        })),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return real(input, init);
  }) as typeof globalThis.fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}

const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));

/**
 * The composable wired exactly as the drawer wires it: the same two hooks,
 * over the same helper, with the entitlements a given character has.
 */
async function browseImplements(entitlement: {
  implementTypes: Set<string>; classNames: string[]; grantTargets: Set<string>;
}) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { ref } = await import('vue');
  const { useEquipmentFilters } = await import('../../packages/client/src/composables/useEquipmentFilters.js');
  const {
    canUseAsImplement, fetchGrantedImplementRows, fetchRowDeclarations,
  } = await import('../../packages/client/src/utils/weaplimentRules.js');

  // A ref, exactly as the drawer holds it: the filter has to RE-RUN when the
  // declarations land, or a weapon-implement is dropped before it is known.
  const declarations = ref<Record<string, any>>({});
  const admits = (item: any) => canUseAsImplement(item, { ...entitlement, declaration: declarations.value[item.id] ?? null });

  const filters = useEquipmentFilters(() => true, {
    fetchExtra: async () => {
      // The weapon groups that are also implement types the character holds (Staff), as the drawer asks.
      const groups = filters.WEAPON_GROUPS.filter(g => entitlement.implementTypes.has(g.toLowerCase()));
      return [
        ...(await filters.fetchEquipmentVariant({ magicItemType: 'Weapon' })),
        ...(await fetchGrantedImplementRows(entitlement.grantTargets, 10)) as any[],
        ...(await Promise.all(groups.map(g => filters.fetchEquipmentVariant({ magicItemType: 'Weapon', weaponGroup: g })
          .then(rows => rows.filter(r => !/ - Secondary End$/i.test(r.name)))))).flat(),
      ];
    },
    keep: (item: any) => admits(item),
  });
  filters.typeFilter.value = 'Implement';
  await filters.loadEquipment();
  await tick();

  declarations.value = await fetchRowDeclarations(filters.equipment.value.map((i: any) => i.id));
  await tick();

  // Two layers, as the drawer has them: the POOL the composable keeps, and
  // the OFFER the drawer makes out of it.
  const pool = filters.filteredEquipment.value.map((i: any) => i.name).sort();
  const offered = filters.filteredEquipment.value.filter(admits).map((i: any) => i.name).sort();
  return { pool, offered, filters };
}

test('a Bard’s implement pool contains his Songblade, and no armour', async () => {
  const http = serveBrowse();
  try {
    const { pool, offered } = await browseImplements({
      implementTypes: new Set(['wand', 'instrument']),
      classNames: ['Bard'],
      grantTargets: new Set<string>(),
    });
    assert.ok(pool.includes('Harsh Songblade +2'),
      `the songblade must survive BOTH the query and the slot inference — got ${JSON.stringify(pool)}`);
    assert.ok(offered.includes('Harsh Songblade +2'), 'and be offered');
    assert.ok(offered.includes('Magic Wand +1'), 'and the printed implements are still there');
    assert.ok(!offered.includes('Aarakocra Feather Armor'), 'and the armour is not');
    assert.ok(http.calls.includes('equipment:Weapon'), 'the weapon query was actually made');
  } finally { http.restore(); }
});

test('a Shaman’s pool contains the blade Totem Blade names', async () => {
  const http = serveBrowse();
  try {
    const { pool, offered } = await browseImplements({
      implementTypes: new Set(['totem']),
      classNames: ['Shaman'],
      // Totem Blade grants its markers by weapon INTERNAL ID.
      grantTargets: new Set(['id_fmp_weapon_19']),
    });
    assert.ok(pool.includes('Longsword'),
      `a feature-granted weapon must be fetched and kept — got ${JSON.stringify(pool)}`);
    assert.ok(offered.includes('Longsword'), 'and be offered');
    assert.ok(!offered.includes('Aarakocra Feather Armor'));
    assert.ok(!offered.includes('Harsh Songblade +2'),
      'and a bard-scoped weapliment is not offered to a shaman');
    assert.ok(http.calls.includes('entry-details'), 'the granted rows were resolved by identity');
  } finally { http.restore(); }
});

test('a Fighter with no entitlement is offered nothing at all', async () => {
  const http = serveBrowse();
  try {
    const { offered } = await browseImplements({
      implementTypes: new Set<string>(), classNames: ['Fighter'], grantTargets: new Set<string>(),
    });
    assert.deepEqual(offered, [],
      'no proficiency, no declaration, no feature — the browser is empty, not full of armour');
  } finally { http.restore(); }
});

test('a Druid’s pool contains the quarterstaff — a staff is also a quarterstaff (RC p.274)', async () => {
  // 0.8.304 (NS9wk21sBnRdVzBWfp3B): a druid's implement browser had no quarterstaff.
  const http = serveBrowse();
  try {
    const { pool, offered } = await browseImplements({
      implementTypes: new Set(['staff', 'totem']), classNames: ['Druid'], grantTargets: new Set<string>(),
    });
    assert.ok(pool.includes('Quarterstaff'),
      `the Staff-group weapon must be fetched by group and kept — got ${JSON.stringify(pool)}`);
    assert.ok(offered.includes('Quarterstaff'), 'and be offered');
    assert.ok(!pool.includes('Quarterstaff - Secondary End'), 'the double weapon\'s secondary half is not');
    assert.ok(!offered.includes('Harsh Songblade +2'), 'a bard-scoped weapliment is not offered to a druid');
    assert.ok(http.calls.includes('equipment:Weapon:Staff'), 'the group query was actually made');
  } finally { http.restore(); }
});

test('a Bard without staff proficiency is not asked about staffs, and gets no quarterstaff', async () => {
  const http = serveBrowse();
  try {
    const { offered } = await browseImplements({
      implementTypes: new Set(['wand', 'instrument']), classNames: ['Bard'], grantTargets: new Set<string>(),
    });
    assert.ok(!offered.includes('Quarterstaff'));
    assert.ok(!http.calls.some(c => c.startsWith('equipment:Weapon:')), 'no group query for a character with no group-typed implement');
  } finally { http.restore(); }
});

test('the drawer gives the composable both hooks, and asks over the raw pool', () => {
  const src = fs.readFileSync('packages/client/src/components/builder/equipment/ItemPickerDrawer.vue', 'utf8');
  assert.match(src, /useEquipmentFilters\(isProficient, \{[\s\S]*?fetchExtra:[\s\S]*?keep:[\s\S]*?\}\)/,
    'both hooks are supplied — the pool is widened AND the inference is rescued');
  assert.match(src, /watch\(\[browsingImplements, equipment\]/,
    'declarations are fetched over the RAW pool: a row the inference drops must still be askable');
  assert.match(src, /fetchEquipmentVariant\(\{ magicItemType: 'Weapon' \}\)/);
  assert.match(src, /fetchGrantedImplementRows\(implementStore\.implementGrantTargets/);
  assert.match(src, /fetchEquipmentVariant\(\{ magicItemType: 'Weapon', weaponGroup: g \}\)/,
    'the weapon groups that are implement types are fetched by group (the quarterstaff)');
});
