/**
 * The sheet inventory (0.8.326, sSclOPFjd44LMUl2oEyb + DPmiPArptqCjRY7UO1xg): sections, containers,
 * weight, the player's order, and the saved layout read defensively.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  sectionOf, isContainerName, isWeightlessContainer, parseWeight, coinWeight, carryingCapacity,
  buildInventory, normalizeLayout, serializeLayout, moveInOrder, emptyLayout, inventoryRows, hasOwnLayout,
  type InventoryRow,
} from '../../packages/client/src/utils/inventory.js';

const row = (id: string, over: Partial<InventoryRow> = {}): InventoryRow => ({
  id, name: id, quantity: 1, unitWeight: null, unitValue: null, section: 'gear',
  equipped: false, custom: false, container: false, weightless: false, ...over,
});

test('sections: weapons, armor, implements, magic, consumables, gear', () => {
  assert.equal(sectionOf({ name: 'Longsword', weaponGroup: 'Heavy Blade' }), 'weapons');
  assert.equal(sectionOf({ name: 'Hide Armor', armorType: 'Hide' }), 'armor');
  assert.equal(sectionOf({ name: 'Heavy Shield', shieldBonus: 2 }), 'armor');
  assert.equal(sectionOf({ name: 'Farseeing totem', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_116' }), 'implements');
  assert.equal(sectionOf({ name: 'Rod of Divinity +2', magicItemType: 'Rod' }), 'implements');
  assert.equal(sectionOf({ name: 'Amulet of Mental Resolve +3', magicItemType: 'Neck' }), 'magic');
  assert.equal(sectionOf({ name: 'Potion of Healing (heroic tier)', magicItemType: 'Potion' }), 'consumables');
  assert.equal(sectionOf({ name: 'Trail Rations' }), 'consumables');
  assert.equal(sectionOf({ name: 'Arrows (30)' }), 'consumables');
  assert.equal(sectionOf({ name: 'Adventurer\'s Kit' }), 'gear');
  assert.equal(sectionOf({ name: 'Belt Pouch (empty)' }), 'gear');
});

test('containers: packs, pouches, bags of holding — not kits', () => {
  assert.equal(isContainerName('Backpack (empty)'), true);
  assert.equal(isContainerName('Belt Pouch (empty)'), true);
  assert.equal(isContainerName('Bag of Holding'), true);
  assert.equal(isContainerName('Adventurer\'s Kit'), false);
  assert.equal(isContainerName('Longsword'), false);
  assert.equal(isWeightlessContainer('Bag of Holding'), true);
  assert.equal(isWeightlessContainer('Handy Haversack'), true);
  assert.equal(isWeightlessContainer('Backpack (empty)'), false);
});

test('weights: printed forms, coins at fifty to the pound, carrying capacity', () => {
  assert.equal(parseWeight('2 lb.'), 2);
  assert.equal(parseWeight('1/2 lb'), 0.5);
  assert.equal(parseWeight('1-1/2 lb.'), 1.5);
  assert.equal(parseWeight('0.25'), 0.25);
  assert.equal(parseWeight('—'), null);
  assert.equal(parseWeight(''), null);
  assert.equal(coinWeight({ gp: 100, sp: 0, cp: 0, pp: 0 }), 2);
  assert.equal(coinWeight({ gp: 25, sp: 20, cp: 5, pp: 0 }), 1);
  assert.deepEqual(carryingCapacity(14), { normal: 140, heavy: 280, drag: 700 });
});

test('contents sit under their container, add their weight, and a bag of holding carries them weightless', () => {
  const rows = [
    row('pack', { name: 'Backpack', container: true, unitWeight: 2 }),
    row('boh', { name: 'Bag of Holding', container: true, weightless: true, unitWeight: 1, section: 'magic' }),
    row('rope', { name: 'Hempen Rope', unitWeight: 10 }),
    row('rations', { name: 'Trail Rations', unitWeight: 1, quantity: 10, section: 'consumables' }),
    row('sword', { name: 'Longsword', unitWeight: 4, section: 'weapons', equipped: true }),
  ];
  const layout = { ...emptyLayout(), placement: { rope: 'pack', rations: 'boh' } };
  const v = buildInventory(rows, layout, { coinPounds: 2 });
  const gear = v.groups.find(g => g.section === 'gear')!;
  assert.deepEqual(gear.entries.map(e => e.row.id), ['pack']);
  assert.deepEqual(gear.entries[0].children.map(c => c.id), ['rope']);
  const magic = v.groups.find(g => g.section === 'magic')!;
  assert.deepEqual(magic.entries[0].children.map(c => c.id), ['rations']);
  assert.equal(v.groups.some(g => g.section === 'consumables'), false, 'contained rows leave their own section');
  // pack 2 + rope 10 + bag 1 + sword 4 + coins 2 — the rations ride weightless.
  assert.equal(v.carried, 19);
  assert.equal(v.weightlessHeld, 10);
});

test('a placement that points nowhere (item sold, container gone) leaves the row loose', () => {
  const rows = [row('rope', { unitWeight: 10 })];
  const v = buildInventory(rows, { ...emptyLayout(), placement: { rope: 'gone' } });
  assert.deepEqual(v.groups[0].entries.map(e => e.row.id), ['rope']);
  assert.equal(v.carried, 10);
});

test('search keeps a container that holds a match; the section filter keeps what was asked', () => {
  const rows = [
    row('pack', { name: 'Backpack', container: true }),
    row('letter', { name: 'Sealed letter', custom: true, section: 'custom' }),
    row('sword', { name: 'Longsword', section: 'weapons' }),
  ];
  const layout = { ...emptyLayout(), placement: { letter: 'pack' } };
  const found = buildInventory(rows, layout, { search: 'letter' });
  assert.deepEqual(found.groups.map(g => g.entries.map(e => [e.row.id, e.children.map(c => c.id)])), [[['pack', ['letter']]]]);
  const weapons = buildInventory(rows, layout, { sections: ['weapons'] });
  assert.deepEqual(weapons.groups.map(g => g.section), ['weapons']);
});

test('your own order: moves, then sorting by name and weight', () => {
  const rows = [row('a', { name: 'Chalk', unitWeight: 0 }), row('b', { name: 'Anvil', unitWeight: 50 }), row('c', { name: 'Bell', unitWeight: 1 })];
  const order = moveInOrder([], ['a', 'b', 'c'], 'c', -1);
  assert.deepEqual(order, ['a', 'c', 'b']);
  const yours = buildInventory(rows, { ...emptyLayout(), order }, { grouped: false });
  assert.deepEqual(yours.groups[0].entries.map(e => e.row.id), ['a', 'c', 'b']);
  assert.deepEqual(buildInventory(rows, emptyLayout(), { grouped: false, sort: 'name' }).groups[0].entries.map(e => e.row.id), ['b', 'c', 'a']);
  assert.deepEqual(buildInventory(rows, emptyLayout(), { grouped: false, sort: 'weight' }).groups[0].entries.map(e => e.row.id), ['b', 'c', 'a']);
  assert.deepEqual(moveInOrder(order, ['a', 'c', 'b'], 'a', -1), order, 'the top row cannot move up');
});

test('0.8.327: one row builder for every layout — shown names, printed weights, prices, then your own items', () => {
  const rows = inventoryRows([
    { id: 'm1', name: 'Mace', weaponGroup: 'Mace', goldCost: 5, quantity: 1, equippedSlot: 'mainHand', enchantment: { goldCost: 360 } },
    { id: 'p1#2', name: 'Backpack (empty)', goldCost: 2 },
    { id: 'r1', name: 'Trail Rations (10 days)', quantity: 3 },
  ], [{ id: 'custom:a', name: 'Sealed letter', quantity: 1, note: 'for the duke' }, { id: 'custom:b', name: 'Chest', quantity: 1, weight: 25, container: true }], {
    shownName: id => (id === 'm1' ? 'Mace of Healing +1' : undefined),
    weightOf: id => ({ m1: '6 lb.', 'p1#2': '2 lb.' } as Record<string, string>)[id],
  });
  assert.deepEqual(rows.map(r => [r.id, r.name, r.section, r.unitWeight, r.unitValue, r.quantity, r.container, r.equipped, r.custom]), [
    ['m1', 'Mace of Healing +1', 'weapons', 6, 365, 1, false, true, false],
    ['p1#2', 'Backpack (empty)', 'gear', 2, 2, 1, true, false, false],
    ['r1', 'Trail Rations (10 days)', 'consumables', null, null, 3, false, false, false],
    ['custom:a', 'Sealed letter', 'custom', null, null, 1, false, false, true],
    ['custom:b', 'Chest', 'custom', 25, null, 1, true, false, true],
  ]);
  assert.equal(hasOwnLayout(emptyLayout()), false, 'an untouched inventory prints the flat list');
  assert.equal(hasOwnLayout({ ...emptyLayout(), placement: { r1: 'p1#2' } }), true);
  assert.equal(hasOwnLayout({ ...emptyLayout(), order: ['r1'] }), true);
  assert.equal(hasOwnLayout({ ...emptyLayout(), custom: [{ id: 'custom:a', name: 'Letter', quantity: 1 }] }), true);
});

test('the saved layout is read defensively and saved without undefined', () => {
  const l = normalizeLayout({
    custom: [
      { id: 'custom:1', name: ' Sealed letter ', quantity: '2', weight: 'x', note: '' },
      { id: '', name: 'no id' },
      { id: 'custom:2', name: 'Chest', quantity: -3, weight: 25, container: true },
      'junk',
    ],
    placement: { 'custom:1': 'custom:2', self: 'self', bad: 3 },
    order: ['custom:2', 7],
  });
  assert.deepEqual(l.custom, [
    { id: 'custom:1', name: 'Sealed letter', quantity: 2 },
    { id: 'custom:2', name: 'Chest', quantity: 1, weight: 25, container: true },
  ]);
  assert.deepEqual(l.placement, { 'custom:1': 'custom:2' });
  assert.deepEqual(l.order, ['custom:2']);
  assert.equal(JSON.stringify(serializeLayout({ ...l, custom: [{ id: 'c', name: 'N', quantity: 1, weight: undefined, note: undefined }] })).includes('undefined'), false);
  assert.deepEqual(normalizeLayout(null), emptyLayout());
});
