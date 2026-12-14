/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss): DM-only homebrew items and campaign gifts, through the real modules.
 *
 *  1. the homebrew bridge (the merge every item browser goes through — the builder's Gear step, the sheet's add-item
 *     search, the compendium) with packs served by the harness stand-in for Firestore: a DM-only item (the entry's
 *     own setting, or the pack's default) is gone for a player, there for the pack's owner, there for a co-DM, there
 *     once the campaign reveals it or a gift was accepted — and the change of context needs no reload;
 *  2. the REAL builder store reopens a character a gift was accepted into while the pack is unreadable (no pack
 *     served at all): the row is in the inventory, the item's bundle comes from the save's snapshot, and the next
 *     save keeps the snapshot entry, so the item survives without pack access.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { ref, shallowRef, nextTick } from 'vue';

type Any = any;

const ENTRY_DEFAULTS = {
  level: 5, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null,
  className: null, displayText: null, magicItemType: 'Weapon', rarity: 'Rare', itemSlot: null, goldCost: 1000,
  shortDescription: null, printPrereqs: null, flavor: null, description: '', rulesText: null, fields: {},
};
const item = (packId: string, id: string, name: string, over: Record<string, unknown> = {}) =>
  ({ ...ENTRY_DEFAULTS, id, packId, name, category: 'item', ...over });

function servePacks() {
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = {
    packs: {
      // The DM's pack: one item marked DM only, one marked for players, one following the pack default (players).
      pkDM: { pack: { name: 'Vault', ownerUid: 'dm' }, entries: [
        item('pkDM', 'secret', 'Blade of Secrets', { visibility: 'dm' }),
        item('pkDM', 'open', 'Plain Charm', { visibility: 'players' }),
        item('pkDM', 'legacy', 'Old Ring'),
      ] },
      // A pack whose default hides its items; one item opts back in.
      pkHidden: { pack: { name: 'Loot Table', ownerUid: 'dm', hiddenFromPlayers: true }, entries: [
        item('pkHidden', 'h1', 'Crown of Whispers'),
        item('pkHidden', 'h2', 'Shop Potion', { visibility: 'players' }),
        { ...item('pkHidden', 'pw', 'Pack Power'), category: 'power', magicItemType: null },
      ] },
    },
  };
}

async function bridgeFor(viewerUid: string) {
  servePacks();
  const { useHomebrewBridge } = await import('../../packages/client/src/composables/useHomebrewBridge.js');
  const { visibilityContextFrom } = await import('../../packages/client/src/utils/homebrewVisibility.js');
  const meta = ref(new Map([
    ['pkDM', { ownerUid: 'dm', hiddenFromPlayers: false }],
    ['pkHidden', { ownerUid: 'dm', hiddenFromPlayers: true }],
  ]));
  const ctx = shallowRef(visibilityContextFrom(viewerUid, []));
  const bridge = useHomebrewBridge(ref(['pkDM', 'pkHidden']), ref(new Map([['pkDM', 'Vault'], ['pkHidden', 'Loot Table']])), meta, ctx);
  await bridge.loadHomebrewEntries();
  const names = () => bridge.mergeWithHomebrew([], 'equipment').map(i => i.name).sort();
  return { bridge, ctx, names, visibilityContextFrom };
}

test('a player sees only the items meant for players; the pack owner sees every one', async () => {
  const player = await bridgeFor('p1');
  assert.deepEqual(player.names(), ['Old Ring', 'Plain Charm', 'Shop Potion'],
    'the DM-only item, and the hidden pack’s item that follows its default, are out');
  assert.deepEqual(player.bridge.getHomebrewByCategory('power').map(i => i.name), ['Pack Power'], 'powers are never hidden');
  const owner = await bridgeFor('dm');
  assert.deepEqual(owner.names(), ['Blade of Secrets', 'Crown of Whispers', 'Old Ring', 'Plain Charm', 'Shop Potion']);
});

test('a co-DM of a campaign the pack is attached to sees the hidden items', async () => {
  const co = await bridgeFor('co');
  co.ctx.value = co.visibilityContextFrom('co', [{ id: 'c1', dmUid: 'dm', myRole: 'co-dm', settings: { allowedPackIds: ['pkDM'] } }]);
  await nextTick();
  assert.deepEqual(co.names(), ['Blade of Secrets', 'Crown of Whispers', 'Old Ring', 'Plain Charm', 'Shop Potion']);
});

test('the campaign’s reveal and an accepted gift show the item to the player, without reloading the packs', async () => {
  const p = await bridgeFor('p1');
  const camp = (revealHomebrew: Record<string, unknown>) => [{ id: 'c1', dmUid: 'dm', myRole: 'player', settings: { allowedPackIds: ['pkDM'], revealHomebrew } }];
  p.ctx.value = p.visibilityContextFrom('p1', camp({ entryIds: ['homebrew:pkHidden:h1'] }));
  assert.ok(p.names().includes('Crown of Whispers') && !p.names().includes('Blade of Secrets'), 'one item revealed');
  p.ctx.value = p.visibilityContextFrom('p1', camp({ packIds: ['pkDM'] }));
  assert.ok(p.names().includes('Blade of Secrets') && !p.names().includes('Crown of Whispers'), 'one pack revealed');
  p.ctx.value = p.visibilityContextFrom('p1', camp({ all: true }));
  assert.equal(p.names().length, 5, "reveal all: every hidden item of the DM's packs");
  p.ctx.value = p.visibilityContextFrom('p1', [], ['homebrew:pkDM:secret']);
  assert.ok(p.names().includes('Blade of Secrets'), 'the item given to one of their characters');
  assert.ok(!p.names().includes('Crown of Whispers'));
});

test('the builder reopens a character holding a gifted item from a pack it cannot read, and the save keeps it', async () => {
  // No pack served: the stand-in answers "no such entry" for every read, like a private pack the player cannot read.
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = { packs: {} };
  setActivePinia(createPinia());
  localStorage.clear();
  const { acceptGiftIntoPayload, giftInventoryRow } = await import('../../packages/client/src/utils/campaignGifts.js');
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const { __clearHomebrewCache } = await import('../../packages/client/src/utils/homebrewResolve.js');
  __clearHomebrewCache();
  const gift = {
    id: 'g1',
    itemRef: { packId: 'pkDM', entryId: 'secret', rootId: 'homebrew:pkDM:secret' },
    itemName: 'Blade of Secrets',
    itemFields: { category: 'item', magicItemType: 'Wondrous Item', itemSlot: null, rarity: 'Rare', level: 5, goldCost: 1000, fields: { Property: 'You gain a +2 item bonus to Stealth checks.' }, description: '' },
    itemSnapshot: {
      entries: [{ internalId: 'homebrew:pkDM:secret', name: 'Blade of Secrets', category: 'item', rules: [], specifics: { Property: 'You gain a +2 item bonus to Stealth checks.', '_Homebrew Pack': 'Vault' } }],
      packName: 'Vault',
    },
  };
  const base = {
    version: 3, level: 1, classInternalId: 'ID_FMP_CLASS_7',
    baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 12, Wis: 10, Cha: 18 },
    resolvedChoices: {}, trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
  };
  const accepted = acceptGiftIntoPayload(base, gift, giftInventoryRow(gift, []));
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload(accepted, 'gifted', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  const row = store.selectedEquipmentList.find((r: Any) => r.giftId === 'g1');
  assert.ok(row, 'the gifted row is in the inventory');
  assert.equal(row.name, 'Blade of Secrets');
  assert.equal(row.equippedSlot, undefined, 'carried');
  assert.equal(row.acquiredFree, true);
  const saved = store.serializePayload();
  const entries = (saved.homebrewSnapshot?.entries ?? []) as Array<{ internalId: string }>;
  assert.ok(entries.some(e => e.internalId === 'homebrew:pkDM:secret'), 'the next save keeps the gifted entry in its snapshot');
  assert.ok((saved.homebrewSnapshot?.packs ?? []).some((p: Any) => p.id === 'pkDM' && p.name === 'Vault'), 'and its pack, by name');
  assert.ok((saved.selectedEquipment as Any[]).some(r => r.giftId === 'g1'), 'the row keeps its gift id');
});
