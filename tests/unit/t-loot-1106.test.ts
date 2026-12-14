/**
 * 0.8.353 (lane T-LOOT; Nov 6 decision 2 — sMrkz4pD43ACU10q7P00: "How do I give my fighter the Belt of Vigor he
 * found in the strongbox?") — the client's side of the run's loot list:
 *  - proving/delveLoot.ts: which finds the host still has to list, a name → the compendium item and its slot, the free
 *    slot, the room card's rows (Give / Equip / Take off / Keep on sheet), the end summary;
 *  - proving/lootEquip.ts: what wearing it changes (the stamp before and after), carried when the slot is taken, the
 *    hero's own item replaced on Equip;
 *  - the wiring, pinned in source: the HUD's Loot panel, the page's handlers, Keep on sheet = the owner's own write.
 *
 * Run: node --import tsx --test tests/unit/t-loot-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import type { LootView } from '@heroic4e/shared/combat/types.js';
import { freeSlotFor, foundKeyFor, foundNoteFor, isWearableFind, lootFindFrom, lootFindsFrom, lootRows, lootSummaryLines, pendingLootSources } from '../../packages/client/src/proving/delveLoot.js';
import { abilitiesOf, occupiedSlots, planLootEquip, stampDelta, type EquipHero, type StampNumbers } from '../../packages/client/src/proving/lootEquip.js';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// The compendium's answer for the strongbox's item (prod /api/builder/equipment?nameExact=…, Nov 6).
const BELT_ROW = { id: 'a27cc6ca-8877-455f-9854-0b2ef9fe58b3', internalId: 'ID_FMP_MAGIC_ITEM_1110', name: 'Belt of Vigor (heroic tier)', level: 2, magicItemType: 'Waist Slot Item', itemSlot: 'Waist', category: 'item' };
const BELT_FIELDS = { Gold: '520', Level: '2', Rarity: 'Common', Property: 'You gain a +1 item bonus to your healing surge value.', 'Item Slot': 'Waist', 'Magic Item Type': 'Waist Slot Item' };

const view = (over: Partial<LootView> = {}): LootView => ({
  id: 'loot-1', name: BELT_ROW.name, source: { kind: 'objective', key: 'objective', label: 'the strongbox' },
  entryId: BELT_ROW.id, internalId: BELT_ROW.internalId, level: 2, slot: 'waist', itemType: 'Waist Slot Item',
  heldBy: null, equipped: false, keptBy: [], ...over,
});

describe('delveLoot — what the host lists', () => {
  const pb = {
    engineRooms: ['r1', 'r2', 'r3'],
    rooms: [
      { order: 1 as const, label: 'Room 1', difficulty: 'easy' as const, tokenIds: [], xp: 0, loot: [{ name: 'Healing Potion (one each)', note: 'minor action' }] },
      { order: 2 as const, label: 'Room 2', difficulty: 'standard' as const, tokenIds: [], xp: 0, loot: [{ name: 'Amulet of Protection +1', note: 'Level 5 magic item' }, { name: '140 gp in mixed coin' }] },
      { order: 3 as const, label: 'Room 3', difficulty: 'hard' as const, tokenIds: [], xp: 0, loot: [] },
    ],
    objective: { roomId: 8, kind: 'chest' as const, name: 'the strongbox', line: '', cells: [], at: { x: 1, y: 1 }, usable: true,
      treasure: [{ name: 'Belt of Vigor (heroic tier)', note: 'Level 2 magic item' }, { name: '720 gp in mixed coin' }] },
  };
  const state = (used: boolean, cleared: string[], keys: string[] = []) => ({
    objects: { 'proving-objective': { data: { objective: 'chest', ...(used ? { used: true } : {}) } } },
    history: { thisEncounter: { roomsCleared: cleared } },
    loot: keys.map(k => ({ id: k, name: k, source: { kind: 'other' as const, key: k, label: k } })),
  }) as never;

  it('the objective\'s treasure once used; a cleared room\'s chest (its share of potions is already on every belt); once each', () => {
    assert.deepEqual(pendingLootSources(pb, state(false, []), 'proving-objective'), []);
    const p = pendingLootSources(pb, state(true, ['r1', 'r2']), 'proving-objective');
    assert.deepEqual(p.map(x => x.source.key), ['room-2', 'objective'], 'room 1 held only the potions; room 2 and the strongbox');
    assert.equal(p[1].source.label, 'the strongbox');
    assert.deepEqual(p[1].items.map(i => i.name), ['Belt of Vigor (heroic tier)', '720 gp in mixed coin']);
    assert.deepEqual(pendingLootSources(pb, state(true, ['r1', 'r2'], ['room-2', 'objective']), 'proving-objective'), [], 'listed already');
  });

  it('a name → the compendium item, worn in the slot the Gear step reads; coin is gold; an unknown name stays a name', async () => {
    const belt = lootFindFrom({ name: 'Belt of Vigor (heroic tier)', note: 'Level 2 magic item' }, BELT_ROW);
    assert.deepEqual(belt, { name: BELT_ROW.name, entryId: BELT_ROW.id, internalId: BELT_ROW.internalId, level: 2, slot: 'waist', itemType: 'Waist Slot Item', note: 'Level 2 magic item' });
    assert.deepEqual(lootFindFrom({ name: '720 gp in mixed coin' }, null), { name: '720 gp in mixed coin', gp: 720 });
    assert.deepEqual(lootFindFrom({ name: 'Unidentified magic item (level 3)' }, null), { name: 'Unidentified magic item (level 3)' });
    const looked: string[] = [];
    const finds = await lootFindsFrom(pb.objective.treasure, async n => { looked.push(n); return n === BELT_ROW.name ? BELT_ROW : null; });
    assert.deepEqual(looked, [BELT_ROW.name], 'coin is never looked up');
    assert.equal(finds[0].slot, 'waist');
    assert.equal(finds[1].gp, 720);
    // A build that already carries the compendium ids (O-GEN2's real-item treasure) is listed without a lookup.
    const pre = await lootFindsFrom([{ name: BELT_ROW.name, entryId: BELT_ROW.id, internalId: BELT_ROW.internalId, level: 2, magicItemType: 'Waist Slot Item', itemSlot: 'Waist' }], async () => { throw new Error('no lookup expected'); });
    assert.equal(pre[0].entryId, BELT_ROW.id);
    assert.equal(pre[0].slot, 'waist');
  });

  it('the free slot: a ring takes either ring slot; a taken slot or a hand item is not worn', () => {
    assert.equal(freeSlotFor('waist', new Set()), 'waist');
    assert.equal(freeSlotFor('waist', new Set(['waist'])), null);
    assert.equal(freeSlotFor('ring', new Set(['ring'])), 'ring2');
    assert.equal(freeSlotFor('ring', new Set(['ring', 'ring2'])), null);
    assert.equal(freeSlotFor('mainHand', new Set()), null);
    assert.equal(isWearableFind({ slot: 'armor' }), false);
    assert.equal(isWearableFind({ slot: 'neck' }), true);
  });
});

describe('delveLoot — the room card\'s rows', () => {
  const heroes = [{ id: 'f', name: 'Core Shield Fighter', mine: true }, { id: 'r', name: 'Rainjar', mine: false }, { id: 'w', name: 'Core Warlord', mine: true }];
  it('on the list: anyone gives it, to any hero; coin is the party\'s', () => {
    const [belt, coin] = lootRows([view(), view({ id: 'loot-2', name: '720 gp in mixed coin', gp: 720, entryId: null, internalId: null, slot: null, itemType: null, level: null })], heroes, { exploring: true, ended: false });
    assert.deepEqual(belt.giveTo.map(h => h.id), ['f', 'r', 'w']);
    assert.equal(belt.state, 'On the list — nobody has it yet');
    assert.match(belt.detail, /Waist · level 2 · the strongbox/);
    assert.equal(belt.canKeep, false, 'nobody holds it yet');
    assert.equal(coin.coin, true);
    assert.deepEqual(coin.giveTo, []);
  });
  it('worn by my fighter: Take off and Keep on sheet are mine; handed on to the others; nothing handed out in a fight', () => {
    const [r] = lootRows([view({ heldBy: 'f', equipped: true, equippedSlot: 'waist' })], heroes, { exploring: true, ended: false });
    assert.equal(r.state, 'Worn by Core Shield Fighter');
    assert.deepEqual(r.giveTo.map(h => h.id), ['r', 'w']);
    assert.equal(r.canTakeOff, true);
    assert.equal(r.canEquip, false);
    assert.equal(r.canKeep, true);
    const [inFight] = lootRows([view({ heldBy: 'f', equipped: true })], heroes, { exploring: false, ended: false });
    assert.deepEqual(inFight.giveTo, []);
    assert.equal(inFight.canTakeOff, false);
    assert.equal(inFight.canKeep, true, 'keeping writes the sheet, not the fight');
  });
  it('carried by someone else\'s hero: I may not Equip or Keep it; kept says so; a name with no card cannot be kept', () => {
    const [theirs] = lootRows([view({ heldBy: 'r' })], heroes, { exploring: true, ended: false });
    assert.equal(theirs.state, 'Carried by Rainjar');
    assert.equal(theirs.canEquip, false);
    assert.equal(theirs.canKeep, false);
    const [kept] = lootRows([view({ heldBy: 'f', keptBy: ['f'] })], heroes, { exploring: true, ended: false });
    assert.equal(kept.kept, true);
    assert.equal(kept.canKeep, false);
    assert.match(kept.state, /kept on the sheet/);
    const [noCard] = lootRows([view({ heldBy: 'f', entryId: null, internalId: null, name: 'Unidentified magic item (level 3)' })], heroes, { exploring: true, ended: false });
    assert.equal(noCard.canKeep, false);
    assert.match(noCard.keepHint ?? '', /Not a compendium item/);
  });
  it('the run\'s end lists what was found and what was kept', () => {
    const lines = lootSummaryLines([view({ heldBy: 'f', keptBy: ['f'] }), view({ id: 'loot-2', name: '720 gp in mixed coin', gp: 720 })], id => (id === 'f' ? 'Core Shield Fighter' : id));
    assert.deepEqual(lines, ['Found: Belt of Vigor (heroic tier), 720 gp in mixed coin.', 'Kept on a sheet: Belt of Vigor (heroic tier) (Core Shield Fighter).']);
    assert.match(lootSummaryLines([view()], x => x)[1], /nothing yet/);
    assert.deepEqual(lootSummaryLines([], x => x), []);
  });
  it('the note and the key a kept find carries', () => {
    assert.equal(foundNoteFor('Run12345abcdefghijkl', new Date('2026-11-06T15:00:00Z')), 'Found in Proving Grounds run Run12345 on 6 Nov 2026');
    assert.equal(foundKeyFor('run1', 'loot-1', 'hero-a'), 'proving:run1:loot-1:hero-a');
  });
});

describe('lootEquip — what wearing it changes, through the sheet\'s own math', () => {
  const stamp = (over: Partial<StampNumbers> = {}): StampNumbers => ({
    maxHp: 31, surgesPerDay: 11, surgeValue: 7, speed: 5, initiative: 1, savingThrowBonus: 0,
    defenses: { ac: 18, fortitude: 15, reflex: 12, will: 12 }, skillMods: { Perception: 1, Athletics: 6 },
    abilities: { Str: 18, Con: 14, Dex: 12, Int: 10, Wis: 12, Cha: 10 }, ...over,
  });
  it('stampDelta: after − before, in the engine\'s keys, zeros left out', () => {
    assert.deepEqual(stampDelta(stamp(), stamp({ surgeValue: 8 })), { surgeValue: 1 });
    assert.deepEqual(stampDelta(stamp(), stamp({ defenses: { ac: 18, fortitude: 16, reflex: 13, will: 12 }, skillMods: { Perception: 3, Athletics: 6 } })),
      { defenses: { fort: 1, ref: 1 }, skills: { Perception: 2 } });
    assert.deepEqual(abilitiesOf(stamp()), { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 10 });
  });

  const fighter = (waist: boolean): EquipHero => ({
    id: 'f', name: 'Core Shield Fighter', level: 1, className: 'Fighter', powerIds: ['f-item-0-rope-belt-power', 'f-cleave'],
    payload: { level: 1, selectedEquipment: [
      { id: 'longsword', internalId: 'ID_FMP_WEAPON_1', name: 'Longsword', equippedSlot: 'mainHand' },
      ...(waist ? [{ id: 'rope-uuid', internalId: 'ID_ROPE', name: 'Rope Belt', equippedSlot: 'waist' }] : []),
    ] },
    worn: [],
  });
  // The derivation stands in for deriveCharacterSnapshot: a waist row named Belt of Vigor adds +1 surge value.
  const derived: Array<Record<string, unknown>> = [];
  const deps = {
    derive: async (p: Record<string, unknown>) => {
      derived.push(p);
      const rows = p.selectedEquipment as Array<Record<string, unknown>>;
      const belt = rows.some(r => r.internalId === BELT_ROW.internalId && r.equippedSlot === 'waist');
      const rope = rows.some(r => r.name === 'Rope Belt' && r.equippedSlot === 'waist');
      return stamp({ surgeValue: 7 + (belt ? 1 : 0), defenses: { ac: 18, fortitude: 15 + (rope ? 1 : 0), reflex: 12, will: 12 } });
    },
    cards: async (ids: string[]) => [
      ...(ids.includes(BELT_ROW.id) ? [{ id: BELT_ROW.id, internalId: BELT_ROW.internalId, name: BELT_ROW.name, level: 2, fields: BELT_FIELDS }] : []),
      ...(ids.includes('rope-uuid') ? [{ id: 'rope-uuid', internalId: 'ID_ROPE', name: 'Rope Belt', level: 1, fields: { Power: 'Power (Daily): Minor Action. You gain 5 temporary hit points.' } }] : []),
    ],
  };

  it('the fighter\'s waist is free: Give wears it — +1 healing surge value, no power, nothing left unapplied', async () => {
    derived.length = 0;
    const p = await planLootEquip(fighter(false), view(), false, deps);
    assert.equal(p.kind, 'wear');
    if (p.kind !== 'wear') return;
    assert.equal(p.equip.slot, 'waist');
    assert.deepEqual(p.equip.delta, { surgeValue: 1 });
    assert.equal(p.equip.powers, undefined, 'the belt prints no power');
    assert.equal(p.equip.notes, undefined, `the belt's property is the number: ${JSON.stringify(p.equip.notes)}`);
    const after = derived.find(d => (d.selectedEquipment as Array<Record<string, unknown>>).some(r => r.internalId === BELT_ROW.internalId))!;
    const row = (after.selectedEquipment as Array<Record<string, unknown>>).find(r => r.internalId === BELT_ROW.internalId)!;
    assert.deepEqual(row, { id: BELT_ROW.id, internalId: BELT_ROW.internalId, name: BELT_ROW.name, magicItemType: 'Waist Slot Item', equippedSlot: 'waist', acquiredFree: true }, 'a compendium row, as the Gear step keys one');
  });

  it('the waist is taken: Give carries it; Equip replaces the hero\'s own belt (its numbers out, its card put away)', async () => {
    const carry = await planLootEquip(fighter(true), view(), false, deps);
    assert.equal(carry.kind, 'carry');
    if (carry.kind === 'carry') assert.match(carry.why, /waist slot is taken \(Rope Belt\)/);
    const p = await planLootEquip(fighter(true), view(), true, deps);
    assert.equal(p.kind, 'wear');
    if (p.kind !== 'wear') return;
    assert.deepEqual(p.equip.delta, { surgeValue: 1, defenses: { fort: -1 } });
    assert.equal(p.equip.replaces, 'Rope Belt');
    assert.deepEqual(p.equip.stowPowerIds, ['f-item-0-rope-belt-power'], 'the rope belt\'s own card (as the Start ids it), never a class power');
  });

  it('a weapon, armour or a name with no card is carried, and says why', async () => {
    const sword = await planLootEquip(fighter(false), view({ slot: 'mainHand', name: 'Flaming Longsword +1' }), false, deps);
    assert.equal(sword.kind, 'carry');
    if (sword.kind === 'carry') assert.match(sword.why, /worn items only/);
    const unknown = await planLootEquip(fighter(false), view({ entryId: null, internalId: null }), false, deps);
    assert.equal(unknown.kind, 'carry');
    assert.deepEqual([...occupiedSlots(fighter(true).payload, [{ equippedSlot: 'neck' }])].sort(), ['mainHand', 'neck', 'waist']);
  });
});

describe('the wiring (source)', () => {
  const hud = src('packages/client/src/components/proving/ProvingRunHud.vue');
  const panel = src('packages/client/src/components/proving/ProvingLootPanel.vue');
  const page = src('packages/client/src/pages/VttPage.vue');
  const seat = src('packages/client/src/composables/useDelveLoot.ts');
  const host = src('packages/client/src/composables/useDelveRun.ts');
  const inbox = src('packages/client/src/composables/useGiftInbox.ts');
  const inv = src('packages/client/src/components/sheet/InventoryPanel.vue');

  it('the room card carries the Loot list while running and at the end (Keep on sheet stays at the end)', () => {
    assert.equal((hud.match(/<ProvingLootPanel/g) ?? []).length, 2);
    assert.match(hud, /:ended="true" :summary="lootSummary \?\? \[\]"/);
    assert.match(panel, /data-testid="delve-loot-keep"[\s\S]*?Keep on sheet/);
    assert.match(panel, /data-testid="delve-loot-give"/);
    assert.match(panel, /data-testid="delve-loot-equip"/);
  });
  it('the page hands the controls to useDelveLoot', () => {
    for (const ev of ['@loot-give="delveLoot.give"', '@loot-equip="delveLoot.equip"', '@loot-take-off="delveLoot.takeOff"', '@loot-keep="delveLoot.keep"', ':loot-rows="delveLoot.rows.value"']) assert.ok(page.includes(ev), ev);
  });
  it('Keep on sheet: the owner\'s own client writes the character the run copy came from, then records it', () => {
    assert.match(seat, /clone\.ownerUid !== uid/);
    assert.match(seat, /clone\.sourceCharId/);
    const keep = seat.slice(seat.indexOf('async function keep('));
    assert.ok(keep.indexOf('addFoundItem(charId') > 0 && keep.indexOf("type: 'KeepLoot'") > keep.indexOf('addFoundItem(charId'), 'the sheet first, then the record');
    // No other path in the seat composable writes a character.
    assert.equal((seat.match(/addFoundItem\(/g) ?? []).length, 1);
    assert.doesNotMatch(seat, /updateDoc|setDoc/);
    assert.match(inbox, /opts: \{ key\?: string; note\?: string \} = \{\}/);
    assert.match(inbox, /rowExtra: \{ foundNote: opts\.note \}/);
    assert.match(inv, /data-testid="inv-found-note"/);
  });
  it('the host lists a find the engine does not hold yet after every applied batch', () => {
    assert.match(host, /pendingLootSources\(deps\.proving\.value, deps\.host\.state\.value, DELVE_OBJECTIVE_ID\)/);
    assert.match(host, /type: 'AddLoot', actorId: 'host', source: p\.source, items/);
    assert.match(host, /await reconcileLoot\(\)/);
  });
});
