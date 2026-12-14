/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss — "hide a homebrew item from players and not DMs … in either the item,
 * homebrew pack, or campaign … an override for campaign … gift players with an item they cannot see").
 *
 *  1. the visibility predicate (utils/homebrewVisibility.ts): entry setting over pack default, items only; who sees a
 *     DM-only item (owner, the DM team of a campaign it is attached to, a campaign's reveal, a gift);
 *  2. the accept reducer (utils/campaignGifts.ts): the row lands carried and free with the gift's id, the entries go
 *     into the homebrew snapshot (deduplicated), the pack joins the snapshot's pack list, a second accept adds
 *     nothing; and the saved snapshot serves the item to the headless derivation (homebrewSnapshotSources).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  entryIsDmOnly, effectiveVisibility, canViewHomebrewEntry, canViewHomebrewListItem, visibilityContextFrom,
  emptyVisibilityContext,
} from '../../packages/client/src/utils/homebrewVisibility.ts';
import { acceptGiftIntoPayload, giftInventoryRow, payloadHoldsGift, freeRowId, homebrewItemDetail } from '../../packages/client/src/utils/campaignGifts.ts';
import { homebrewSnapshotSources, checkHomebrewReferences } from '../../packages/client/src/utils/homebrewSnapshotSources.ts';

// ── 1. visibility ────────────────────────────────────────────────────────────────────────────

test('an item is DM-only by its own setting first, then by the pack default; other kinds by their own setting only', () => {
  assert.equal(entryIsDmOnly({ category: 'item', visibility: 'dm' }, null), true);
  assert.equal(entryIsDmOnly({ category: 'item', visibility: 'players' }, { hiddenFromPlayers: true }), false, 'the entry overrides the pack');
  assert.equal(entryIsDmOnly({ category: 'item' }, { hiddenFromPlayers: true }), true, 'absent → the pack default');
  assert.equal(entryIsDmOnly({ category: 'item', visibility: null }, { hiddenFromPlayers: true }), true, 'null → the pack default');
  assert.equal(entryIsDmOnly({ category: 'item' }, { hiddenFromPlayers: false }), false);
  assert.equal(entryIsDmOnly({ category: 'item' }, null), false, 'legacy items stay visible');
  // 0.8.351 (H-GIFT2): any kind can be DM only now; the pack DEFAULT still covers items only.
  assert.equal(entryIsDmOnly({ category: 'power', visibility: 'dm' }, { hiddenFromPlayers: true }), true, 'any kind by its own setting');
  assert.equal(entryIsDmOnly({ category: 'power' }, { hiddenFromPlayers: true }), false, 'the pack default covers items only');
  assert.equal(effectiveVisibility({ category: 'item' }, { hiddenFromPlayers: true }), 'dm');
});

const T = { packId: 'pk', entryId: 'e1', ownerUid: 'dm', dmOnly: true };

test('who sees a DM-only item: the owner, the DM team of an attached campaign, a reveal, a gift — nobody else', () => {
  assert.equal(canViewHomebrewEntry({ ...T, dmOnly: false }, emptyVisibilityContext('p1')), true, 'an ordinary item shows to everyone');
  assert.equal(canViewHomebrewEntry(T, emptyVisibilityContext('p1')), false, 'a player outside any campaign');
  assert.equal(canViewHomebrewEntry(T, emptyVisibilityContext('dm')), true, 'the pack owner');
  assert.equal(canViewHomebrewEntry(T, emptyVisibilityContext(null)), false, 'signed out');

  const camp = (myRole: string, settings: Record<string, unknown> = {}) => [{ id: 'c1', dmUid: 'dm', myRole, settings: { allowedPackIds: ['pk'], ...settings } }];
  assert.equal(canViewHomebrewEntry(T, visibilityContextFrom('co', camp('co-dm'))), true, 'a co-DM of a campaign the pack is attached to');
  assert.equal(canViewHomebrewEntry({ ...T, packId: 'other' }, visibilityContextFrom('co', camp('co-dm'))), true, "a co-DM sees the campaign DM's other packs too");
  assert.equal(canViewHomebrewEntry(T, visibilityContextFrom('p1', camp('player'))), false, 'a player of that campaign, nothing revealed');
  assert.equal(canViewHomebrewEntry(T, visibilityContextFrom('p1', camp('player', { revealHomebrew: { all: true } }))), true, 'reveal all');
  assert.equal(canViewHomebrewEntry({ ...T, packId: 'dmOther' }, visibilityContextFrom('p1', camp('player', { revealHomebrew: { all: true } }))), true, "reveal all covers the DM's own packs");
  assert.equal(canViewHomebrewEntry({ ...T, ownerUid: 'someoneElse', packId: 'x' }, visibilityContextFrom('p1', camp('player', { revealHomebrew: { all: true } }))), false, "…not a stranger's unattached pack");
  assert.equal(canViewHomebrewEntry(T, visibilityContextFrom('p1', camp('player', { revealHomebrew: { packIds: ['pk'] } }))), true, 'reveal the pack');
  assert.equal(canViewHomebrewEntry(T, visibilityContextFrom('p1', camp('player', { revealHomebrew: { entryIds: ['homebrew:pk:e1'] } }))), true, 'reveal the entry');
  assert.equal(canViewHomebrewEntry({ ...T, entryId: 'e2' }, visibilityContextFrom('p1', camp('player', { revealHomebrew: { entryIds: ['homebrew:pk:e1'] } }))), false, 'only that entry');
  assert.equal(canViewHomebrewEntry(T, visibilityContextFrom('p1', [], ['homebrew:pk:e1'])), true, 'a gift the player accepted');
  assert.equal(canViewHomebrewEntry(T, visibilityContextFrom('p1', camp('spectator', {}))), false, 'a spectator');
});

test('the bridge’s list items: an unstamped row passes, a stamped one answers to the context', () => {
  const ctx = visibilityContextFrom('p1', []);
  assert.equal(canViewHomebrewListItem({ internalId: 'homebrew:pk:e1' }, ctx), true);
  assert.equal(canViewHomebrewListItem({ internalId: 'homebrew:pk:e1', dmOnly: true, packOwnerUid: 'dm' }, ctx), false);
  assert.equal(canViewHomebrewListItem({ internalId: 'homebrew:pk:e1', dmOnly: true, packOwnerUid: 'p1' }, ctx), true, 'own pack');
  assert.equal(canViewHomebrewListItem({ internalId: 'homebrew:pk:e1#2', dmOnly: true, packOwnerUid: 'dm' }, visibilityContextFrom('p1', [], ['homebrew:pk:e1'])), true, 'instance suffix');
});

// ── 2. the accept reducer ────────────────────────────────────────────────────────────────────

const SNAP_ENTRY = { internalId: 'homebrew:pk:e1', name: 'Blade of Secrets', category: 'item', rules: [], specifics: { 'Enhancement Bonus': '2', '_Homebrew Pack': 'Secrets' } };
const GIFT = {
  id: 'g1',
  itemRef: { packId: 'pk', entryId: 'e1', rootId: 'homebrew:pk:e1' },
  itemName: 'Blade of Secrets',
  itemFields: {
    category: 'item', magicItemType: 'Weapon', itemSlot: null, rarity: 'Rare', level: 5, goldCost: 1000,
    fields: { 'Enhancement Bonus': '2', Property: 'You gain a +1 item bonus to Stealth checks.' }, description: '',
  },
  itemSnapshot: { entries: [SNAP_ENTRY], packName: 'Secrets' },
};

test('the gift row: carried, taken free, the gift id stamped, the editor numbers read like the Gear step', () => {
  const row = giftInventoryRow(GIFT, []);
  assert.equal(row.id, 'homebrew:pk:e1');
  assert.equal(row.internalId, 'homebrew:pk:e1');
  assert.equal(row.name, 'Blade of Secrets');
  assert.equal((row as { equippedSlot?: string }).equippedSlot, undefined, 'carried');
  assert.equal(row.acquiredFree, true, 'outside the gold budget');
  assert.equal(row.giftId, 'g1');
  assert.equal(row.enhancement, 2);
  assert.ok(Array.isArray(row.propertyEffects) && (row.propertyEffects as unknown[]).length > 0, 'the property text is parsed into effects');
  assert.ok(!Object.values(row).includes(undefined), 'no undefined (Firestore refuses it)');
  assert.equal(giftInventoryRow(GIFT, [{ id: 'homebrew:pk:e1' }]).id, 'homebrew:pk:e1#2', 'a second copy gets an instance id');
  assert.equal(freeRowId('x', [{ id: 'x' }, { id: 'x#2' }]), 'x#3');
  assert.equal(homebrewItemDetail({ 'Armor Bonus': '7' }, null).armorBonus, 7);
});

test('a gift printed on a compendium base becomes that base with the gift as its enchantment', () => {
  const base = { row: { id: 'uuid-longsword', internalId: 'ID_FMP_WEAPON_LONGSWORD', name: 'Longsword', magicItemType: null }, detail: { weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed' } };
  const row = giftInventoryRow({ ...GIFT, itemFields: { ...GIFT.itemFields, fields: { ...GIFT.itemFields.fields, 'Weapon Base': 'Longsword' } } }, [], base);
  assert.equal(row.internalId, 'ID_FMP_WEAPON_LONGSWORD');
  assert.equal(row.weaponGroup, 'Heavy Blade');
  assert.equal(row.giftId, 'g1');
  const ench = row.enchantment as { internalId: string; enhancement?: number; acquiredFree?: boolean };
  assert.equal(ench.internalId, 'homebrew:pk:e1');
  assert.equal(ench.enhancement, 2);
  assert.equal(ench.acquiredFree, true);
});

test('accepting adds the row and the snapshot entries; the save then serves the item without the pack', () => {
  const before = {
    version: 3, raceInternalId: 'ID_FMP_RACE_1', classInternalId: 'ID_FMP_CLASS_1',
    selectedEquipment: [{ id: 'uuid-dagger', internalId: 'ID_FMP_WEAPON_DAGGER', name: 'Dagger', equippedSlot: 'mainHand' }],
    homebrewSnapshot: { entries: [{ internalId: 'homebrew:other:r1', name: 'Race', rules: [] }], packs: [{ id: 'other', name: 'Other' }], snapshotAt: 111 },
  };
  const row = giftInventoryRow(GIFT, before.selectedEquipment);
  const after = acceptGiftIntoPayload(before, GIFT, row, 999);
  const rows = after.selectedEquipment as Array<Record<string, unknown>>;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].equippedSlot, 'mainHand', 'the dagger is untouched');
  assert.equal(rows[1].giftId, 'g1');
  const snap = after.homebrewSnapshot as { entries: Array<{ internalId: string }>; packs: Array<{ id: string; name: string }>; snapshotAt: number };
  assert.deepEqual(snap.entries.map(e => e.internalId), ['homebrew:other:r1', 'homebrew:pk:e1']);
  assert.deepEqual(snap.packs, [{ id: 'other', name: 'Other' }, { id: 'pk', name: 'Secrets' }]);
  assert.equal(snap.snapshotAt, 111, "the save's own stamp stands");
  assert.equal(payloadHoldsGift(after, 'g1'), true);
  assert.equal(acceptGiftIntoPayload(after, GIFT, row), after, 'a second accept adds nothing');
  assert.deepEqual(before.selectedEquipment.length, 1, 'the input is not mutated');

  // The headless derivation (the delve, the table) finds the gifted item in the snapshot, not the pack.
  const { roots } = homebrewSnapshotSources(after);
  assert.ok(roots.has('homebrew:pk:e1'));
  assert.doesNotThrow(() => checkHomebrewReferences(after), 'the gifted row references nothing the save lacks');
});

test('accepting into a character with no snapshot yet starts one; an entry the save already holds stands', () => {
  const fresh = acceptGiftIntoPayload({ version: 3, selectedEquipment: [] }, GIFT, giftInventoryRow(GIFT, []), 555);
  const snap = fresh.homebrewSnapshot as { entries: unknown[]; packs: unknown[]; snapshotAt: number };
  assert.equal(snap.entries.length, 1);
  assert.equal(snap.snapshotAt, 555);
  const held = { ...SNAP_ENTRY, name: 'Blade of Secrets (live copy)' };
  const kept = acceptGiftIntoPayload({ selectedEquipment: [], homebrewSnapshot: { entries: [held], packs: [{ id: 'pk', name: 'Secrets' }] } }, GIFT, giftInventoryRow(GIFT, []));
  const ks = kept.homebrewSnapshot as { entries: Array<{ name: string }>; packs: unknown[] };
  assert.equal(ks.entries.length, 1);
  assert.equal(ks.entries[0].name, 'Blade of Secrets (live copy)');
  assert.equal(ks.packs.length, 1);
});
