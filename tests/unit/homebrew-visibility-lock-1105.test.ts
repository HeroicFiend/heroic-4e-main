/**
 * 0.8.351 (H-GIFT2, OWED-1105 item 36; NdH8swQOtLS0NNu8FLss's follow-up): DM-only homebrew as a LOCK.
 *
 *  1. the visibility model (utils/homebrewVisibility.ts): every entry kind can be DM only; the resolved `visibility`
 *     the rules enforce vs the editor's `visibilityChoice`; the 0.8.349 field read as a choice; the owner's heal;
 *  2. the reader grants (shared/homebrewReaders.ts): who the owner's campaigns let read hidden entries, and the diff
 *     the owner's sync writes; the server's join merge and its public-page filter;
 *  3. the backfill's plan (scripts/backfill-homebrew-visibility-1105.mjs) agrees with the client's heal and is
 *     idempotent;
 *  4. the gift version stamp (utils/campaignGifts.ts): the payload ledger, the re-apply rule, compendium gifts;
 *  5. the table browser's gift items (utils/giftOffer.ts);
 *  6. JSON and .part round-trips of `visibility` / `hiddenFromPlayers`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import {
  entryIsDmOnly, entryVisibilityChoice, resolveEntryVisibility, visibilityWriteFields, visibilityHealFor,
  packDefaultHides, hasVisibilityChoiceField,
} from '../../packages/client/src/utils/homebrewVisibility.ts';
import { computeHiddenReaders, diffHiddenReaders, runsCampaign, campaignPacksOf } from '../../packages/shared/src/homebrewReaders.ts';
import { entryHiddenFromPublic, mergeReaderGrant } from '../../packages/server/src/services/homebrewVisibility.ts';
import { planEntryVisibility } from '../../scripts/backfill-homebrew-visibility-1105.mjs';
import {
  acceptGiftIntoPayload, giftInventoryRow, giftsToReapply, acceptedGiftRecord, isCompendiumGift,
} from '../../packages/client/src/utils/campaignGifts.ts';
import { compendiumGiftItem, homebrewGiftItem, homebrewRowIds } from '../../packages/client/src/utils/giftOffer.ts';
import { packNeedsReaderSync } from '../../packages/client/src/utils/homebrewReaderSync.ts';
import { buildPackExport, parsePackExport, buildPartExport } from '../../packages/client/src/utils/homebrewPackTransfer.ts';
import { parsePartFileXml, rawToHomebrewEntry } from '../../packages/client/src/utils/partFile.ts';

// ── 1. the visibility model ─────────────────────────────────────────────────────────────────

test('any entry kind can be DM only; the pack default covers items only', () => {
  for (const category of ['power', 'feat', 'monster', 'race', 'class', 'item', 'companion', 'theme']) {
    assert.equal(entryIsDmOnly({ category, visibilityChoice: 'dm', visibility: 'dm' }, { hiddenFromPlayers: false }), true, category);
    assert.equal(entryIsDmOnly({ category, visibilityChoice: 'players', visibility: 'players' }, { hiddenFromPlayers: true }), false, category);
  }
  assert.equal(packDefaultHides('item', { hiddenFromPlayers: true }), true);
  assert.equal(packDefaultHides('monster', { hiddenFromPlayers: true }), false, 'a hiding pack does not hide its monsters by default');
  assert.equal(entryIsDmOnly({ category: 'item', visibilityChoice: null, visibility: 'dm' }, { hiddenFromPlayers: true }), true);
  assert.equal(entryIsDmOnly({ category: 'power', visibilityChoice: null, visibility: 'players' }, { hiddenFromPlayers: true }), false);
});

test('the 0.8.349 field (the choice kept in `visibility`, null = pack default) reads as the choice', () => {
  assert.equal(hasVisibilityChoiceField({ visibility: 'dm' }), false);
  assert.equal(entryVisibilityChoice({ visibility: 'dm' }), 'dm');
  assert.equal(entryVisibilityChoice({ visibility: null }), null);
  assert.equal(entryVisibilityChoice({ visibility: 'dm', visibilityChoice: null }), null, 'the new field wins');
  assert.equal(entryIsDmOnly({ category: 'power', visibility: 'dm' }, null), true, '0.8.349 power marked dm (any kind now)');
  assert.equal(entryIsDmOnly({ category: 'item' }, { hiddenFromPlayers: true }), true, 'legacy item following a hiding pack');
});

test('without the pack document the stored, resolved value decides (a reader who cannot read the pack)', () => {
  assert.equal(entryIsDmOnly({ category: 'item', visibilityChoice: null, visibility: 'dm' }, null), true);
  assert.equal(entryIsDmOnly({ category: 'item', visibilityChoice: null, visibility: 'players' }, null), false);
});

test('writes carry the resolved value and the choice', () => {
  assert.deepEqual(visibilityWriteFields(null, 'item', { hiddenFromPlayers: true }), { visibility: 'dm', visibilityChoice: null });
  assert.deepEqual(visibilityWriteFields(null, 'monster', { hiddenFromPlayers: true }), { visibility: 'players', visibilityChoice: null });
  assert.deepEqual(visibilityWriteFields('dm', 'race', null), { visibility: 'dm', visibilityChoice: 'dm' });
  assert.deepEqual(visibilityWriteFields('bogus', 'item', null), { visibility: 'players', visibilityChoice: null });
  assert.equal(resolveEntryVisibility('players', 'item', { hiddenFromPlayers: true }), 'players', 'the entry beats the pack');
});

test('the owner heal rewrites only what is out of step', () => {
  assert.deepEqual(visibilityHealFor({ category: 'item' }, { hiddenFromPlayers: true }), { visibility: 'dm', visibilityChoice: null }, 'never stamped');
  assert.deepEqual(visibilityHealFor({ category: 'item', visibility: 'dm' }, null), { visibility: 'dm', visibilityChoice: 'dm' }, '0.8.349 dm → choice moved');
  assert.equal(visibilityHealFor({ category: 'item', visibility: 'dm', visibilityChoice: 'dm' }, null), null, 'in step');
  assert.deepEqual(visibilityHealFor({ category: 'item', visibility: 'dm', visibilityChoice: null }, { hiddenFromPlayers: false }),
    { visibility: 'players', visibilityChoice: null }, 'the pack default was switched off');
});

// ── 2. reader grants ────────────────────────────────────────────────────────────────────────

const members = (...rows: Array<[string, string]>) => rows.map(([uid, role]) => ({ uid, role }));

test('reader grants: co-DMs get every hidden entry of the campaign’s packs; players only what a reveal opens', () => {
  const camp = {
    id: 'c1', dmUid: 'dm', allowedPackIds: ['pA'],
    members: members(['dm', 'dm'], ['co', 'co-dm'], ['p1', 'player'], ['p2', 'player']),
  };
  let g = computeHiddenReaders('dm', ['pA', 'pB'], [camp]);
  assert.deepEqual(g.get('pA')?.get('co'), { all: true, entryIds: [], campaignIds: ['c1'] }, 'co-DM: all of an attached pack');
  assert.equal(g.get('pB')?.get('co')?.all, true, "co-DM: the DM's unattached packs too (the DM runs the campaign)");
  assert.equal(g.get('pA')?.has('p1'), false, 'no reveal, no grant');
  assert.equal(g.get('pA')?.has('dm'), false, 'the owner never needs one');

  g = computeHiddenReaders('dm', ['pA', 'pB'], [{ ...camp, revealHomebrew: { all: true } }]);
  assert.equal(g.get('pA')?.get('p1')?.all, true);
  assert.equal(g.get('pB')?.get('p1')?.all, true, "reveal all opens the DM's own packs");

  g = computeHiddenReaders('dm', ['pA', 'pB'], [{ ...camp, revealHomebrew: { packIds: ['pB', 'strangerPack'] } }]);
  assert.equal(g.get('pB')?.get('p1')?.all, true);
  assert.equal(g.has('strangerPack'), false, "a campaign cannot open somebody else's pack");
  assert.equal(g.get('pA')?.has('p1'), false);

  g = computeHiddenReaders('dm', ['pA'], [{ ...camp, revealHomebrew: { entryIds: ['homebrew:pA:e2', 'homebrew:pA:e1#2', 'homebrew:zz:e9'] } }]);
  assert.deepEqual(g.get('pA')?.get('p2'), { all: false, entryIds: ['e1', 'e2'], campaignIds: ['c1'] }, 'single entries, sorted, instance suffix dropped');
  assert.equal(g.has('zz'), false);
});

test('reader grants: only campaigns the owner runs count; a co-DM owner opens only the attached packs', () => {
  const playerCamp = { id: 'c2', dmUid: 'other', allowedPackIds: ['pA'], revealHomebrew: { all: true }, members: members(['other', 'dm'], ['me', 'player'], ['p1', 'player']) };
  assert.equal(computeHiddenReaders('me', ['pA'], [playerCamp]).size, 0, "the owner only plays there — the campaign's reveal is not the owner's say");
  const coCamp = { ...playerCamp, members: members(['other', 'dm'], ['me', 'co-dm'], ['p1', 'player']) };
  const g = computeHiddenReaders('me', ['pA', 'pB'], [coCamp]);
  assert.equal(runsCampaign(coCamp, 'me'), true);
  assert.deepEqual(campaignPacksOf('me', ['pA', 'pB'], coCamp), ['pA']);
  assert.equal(g.get('pA')?.get('other')?.all, true, 'the campaign’s DM sees the co-DM’s attached pack');
  assert.equal(g.get('pA')?.get('p1')?.all, true, 'reveal all, attached pack');
  assert.equal(g.has('pB'), false, 'an unattached pack of a co-DM stays theirs');
});

test('reader grants merge across campaigns (all wins) and the diff writes only changes', () => {
  const a = { id: 'a', dmUid: 'dm', revealHomebrew: { entryIds: ['homebrew:pA:e1'] }, members: members(['p1', 'player']) };
  const b = { id: 'b', dmUid: 'dm', revealHomebrew: { all: true }, members: members(['p1', 'player']) };
  const g = computeHiddenReaders('dm', ['pA'], [a, b]).get('pA')!;
  assert.deepEqual(g.get('p1'), { all: true, entryIds: [], campaignIds: ['a', 'b'] });
  const existing = new Map([
    ['p1', { all: true, entryIds: [], campaignIds: ['b', 'a'] }],
    ['gone', { all: true, entryIds: [], campaignIds: ['a'] }],
  ]);
  assert.deepEqual(diffHiddenReaders(existing, g), { writes: [], deletes: ['gone'] }, 'same grant in another order is no write; a reader no campaign names goes');
  assert.deepEqual(diffHiddenReaders(new Map(), g).writes.map(([u]) => u), ['p1']);
  assert.deepEqual(diffHiddenReaders(existing, undefined).deletes.sort(), ['gone', 'p1']);
});

test('the server: a joining player’s grant only widens; the share page never titles a DM-only entry', () => {
  assert.deepEqual(mergeReaderGrant({ all: false, entryIds: ['e1'], campaignIds: ['a'] }, { all: false, entryIds: ['e2'], campaignIds: ['b'] }),
    { all: false, entryIds: ['e1', 'e2'], campaignIds: ['a', 'b'] });
  assert.deepEqual(mergeReaderGrant({ all: true, entryIds: [], campaignIds: ['a'] }, { all: false, entryIds: ['e2'], campaignIds: ['b'] }),
    { all: true, entryIds: [], campaignIds: ['a', 'b'] });
  assert.equal(entryHiddenFromPublic({ visibility: 'dm' }, null), true);
  assert.equal(entryHiddenFromPublic({ visibility: 'players' }, { hiddenFromPlayers: true }), false);
  assert.equal(entryHiddenFromPublic({ category: 'item' }, { hiddenFromPlayers: true }), true, 'pre-backfill item of a hiding pack');
  assert.equal(entryHiddenFromPublic({ category: 'monster' }, { hiddenFromPlayers: true }), false);
});

test('the owner sync skips packs that hide nothing (a known zero count and no default)', () => {
  assert.equal(packNeedsReaderSync({ hiddenEntryCount: 0, hiddenFromPlayers: false }), false);
  assert.equal(packNeedsReaderSync({ hiddenEntryCount: 2 }), true);
  assert.equal(packNeedsReaderSync({ hiddenFromPlayers: true, hiddenEntryCount: 0 }), true);
  assert.equal(packNeedsReaderSync({}), true, 'never counted yet');
});

// ── 3. the backfill ─────────────────────────────────────────────────────────────────────────

test('the backfill plans what the owner heal does, and a second pass writes nothing', () => {
  const cases: Array<[Record<string, unknown>, { hiddenFromPlayers?: boolean } | null]> = [
    [{ category: 'item' }, { hiddenFromPlayers: true }],
    [{ category: 'item' }, null],
    [{ category: 'power', visibility: 'dm' }, null],
    [{ category: 'item', visibility: null }, { hiddenFromPlayers: true }],
    [{ category: 'item', visibility: 'players' }, { hiddenFromPlayers: true }],
    [{ category: 'monster', visibility: 'dm', visibilityChoice: 'dm' }, null],
  ];
  for (const [entry, pack] of cases) {
    const plan = planEntryVisibility(entry, pack);
    assert.deepEqual(plan.update, visibilityHealFor(entry as never, pack), JSON.stringify(entry));
    const after = { ...entry, ...(plan.update ?? {}) };
    assert.equal(planEntryVisibility(after, pack).update, null, `idempotent: ${JSON.stringify(entry)}`);
  }
});

// ── 4. the gift version stamp ───────────────────────────────────────────────────────────────

const GIFT = {
  id: 'g1', campaignId: 'c1',
  itemRef: { packId: 'pk', entryId: 'e1', rootId: 'homebrew:pk:e1' },
  itemName: 'Blade of Secrets',
  itemFields: { category: 'item', magicItemType: 'Wondrous Item', itemSlot: null, rarity: 'Rare', level: 5, goldCost: 1000, fields: {}, description: '' },
  itemSnapshot: { entries: [{ internalId: 'homebrew:pk:e1', name: 'Blade of Secrets' }], packName: 'Vault' },
};

test('an accept writes the ledger; the row and the ledger travel together in the payload', () => {
  const p = acceptGiftIntoPayload({ selectedEquipment: [] }, GIFT, giftInventoryRow(GIFT, []));
  assert.deepEqual(p.giftsApplied, ['g1']);
  assert.equal(acceptGiftIntoPayload(p, GIFT, giftInventoryRow(GIFT, [])), p, 'a second accept is a no-op');
  const oldRowNoLedger = { selectedEquipment: [{ id: 'x', giftId: 'g1' }] };
  assert.deepEqual(acceptGiftIntoPayload(oldRowNoLedger, GIFT, giftInventoryRow(GIFT, [])).giftsApplied, ['g1'], 'a 0.8.349 row gets its ledger entry');
});

test('the re-apply rule: a stale tab’s payload gets the gift back; a removed one stays removed', () => {
  const record = acceptedGiftRecord(GIFT, 1000);
  assert.equal(record.campaignId, 'c1');
  const accepted = { g1: record, g2: { ...record, itemName: 'Ring', acceptedAt: 500 } };
  // The other tab saved a payload that never saw either accept.
  const stale = { selectedEquipment: [], giftsApplied: [] };
  const r = giftsToReapply(accepted, stale);
  assert.deepEqual(r.reapply.map(x => x.id), ['g2', 'g1'], 'both, oldest first');
  // The player sold g1 (row gone, ledger kept) and the row of g2 exists without a ledger entry.
  const later = { selectedEquipment: [{ id: 'r', giftId: 'g2' }], giftsApplied: ['g1'] };
  const r2 = giftsToReapply(accepted, later);
  assert.deepEqual(r2.reapply, [], 'a gift the payload saw and lost on purpose is not put back');
  assert.deepEqual(r2.ledgerOnly, ['g2']);
  assert.deepEqual(giftsToReapply(undefined, stale), { reapply: [], ledgerOnly: [] });
});

test('a compendium item gift: a plain row keyed by the entry UUID, no homebrew snapshot', () => {
  const gift = { ...GIFT, id: 'g3', ...compendiumGiftItem({
    id: 'uuid-1', internalId: 'ID_FMP_MAGIC_ITEM_100', name: 'Cloak of Resistance +1', category: 'item', magicItemType: 'Neck Slot Item',
    rarity: 'Uncommon', itemSlot: 'Neck', goldCost: 680, level: 2, shortDescription: 'A cloak.',
  }) };
  assert.equal(isCompendiumGift(gift), true);
  const row = giftInventoryRow(gift, []);
  assert.equal(row.id, 'uuid-1');
  assert.equal(row.internalId, 'ID_FMP_MAGIC_ITEM_100');
  assert.equal(row.acquiredFree, true);
  assert.equal((row as Record<string, unknown>).giftId, 'g3');
  const p = acceptGiftIntoPayload({ selectedEquipment: [], homebrewSnapshot: { entries: [], packs: [] } }, gift, row);
  assert.deepEqual((p.homebrewSnapshot as { packs: unknown[] }).packs, [], 'no empty pack joins the snapshot');
  assert.deepEqual(p.giftsApplied, ['g3']);
});

// ── 5. the table browser's items ────────────────────────────────────────────────────────────

test('the table browser tells homebrew rows from compendium rows and builds both gift items', () => {
  assert.deepEqual(homebrewRowIds({ id: 'homebrew:pk:e1#2', internalId: '' }), { packId: 'pk', entryId: 'e1', rootId: 'homebrew:pk:e1' });
  assert.equal(homebrewRowIds({ id: 'uuid', internalId: 'ID_FMP_X' }), null);
  const hb = homebrewGiftItem({ packId: 'pk', entryId: 'e1', rootId: 'homebrew:pk:e1' },
    { name: 'Blade', category: 'item', magicItemType: null, itemSlot: null, rarity: null, level: 3, goldCost: null, fields: { Property: 'x' }, description: 'd' },
    'Vault', [{ internalId: 'homebrew:pk:e1' }]);
  assert.equal(hb.itemSnapshot.packName, 'Vault');
  assert.equal(hb.itemSnapshot.entries.length, 1);
  assert.deepEqual(hb.itemFields.fields, { Property: 'x' });
});

// ── 6. round-trips ──────────────────────────────────────────────────────────────────────────

const now = new Date();
const ENTRY = {
  level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null, className: null,
  displayText: null, magicItemType: null, rarity: null, itemSlot: null, goldCost: null, shortDescription: null, printPrereqs: null,
  flavor: null, fields: {}, description: '', rulesText: null, createdAt: now, updatedAt: now,
};

test('the JSON export keeps the pack default and every entry’s choice; the import keeps them', () => {
  const pack = { id: 'p', name: 'Secrets', description: '', tags: [], ownerUid: 'u', hiddenFromPlayers: true } as never;
  const data = buildPackExport(pack, [
    { ...ENTRY, id: 'a', packId: 'p', name: 'Hidden Power', category: 'power', visibility: 'dm', visibilityChoice: 'dm' },
    { ...ENTRY, id: 'b', packId: 'p', name: 'Loot', category: 'item', visibility: 'dm', visibilityChoice: null },
    { ...ENTRY, id: 'c', packId: 'p', name: 'Shop Item', category: 'item', visibility: 'players', visibilityChoice: 'players' },
  ] as never);
  assert.equal(data.pack.hiddenFromPlayers, true);
  const back = parsePackExport(JSON.stringify(data));
  assert.equal(back.pack.hiddenFromPlayers, true);
  assert.deepEqual(back.entries.map(e => [e.name, e.visibilityChoice, e.visibility]),
    [['Hidden Power', 'dm', 'dm'], ['Loot', null, 'dm'], ['Shop Item', 'players', 'players']]);
  // What the importer's Firestore layer writes for each, into a pack created with the file's default.
  assert.deepEqual(back.entries.map(e => visibilityWriteFields(entryVisibilityChoice(e), e.category, back.pack).visibility), ['dm', 'dm', 'players']);
  const bad = JSON.parse(JSON.stringify(data));
  bad.entries[0].visibility = 'everyone';
  assert.equal('visibility' in parsePackExport(JSON.stringify(bad)).entries[0], false, 'an unknown value is dropped');
});

test('the .part export carries h4e-visibility and the pack default; the .part import reads them back', () => {
  (globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
  const pack = { id: 'p', name: 'Secrets', ownerUid: 'u', hiddenFromPlayers: true } as never;
  const { xml } = buildPartExport(pack, [
    { ...ENTRY, id: 'a', packId: 'p', name: 'Hidden Power', category: 'power', visibility: 'dm', visibilityChoice: 'dm' },
    { ...ENTRY, id: 'b', packId: 'p', name: 'Loot', category: 'item', magicItemType: 'Wondrous Item', visibility: 'dm', visibilityChoice: null },
    { ...ENTRY, id: 'c', packId: 'p', name: 'Shop Item', category: 'item', magicItemType: 'Wondrous Item', visibility: 'players', visibilityChoice: 'players' },
  ] as never);
  assert.match(xml, /<D20Rules game-system="D&amp;D4E" h4e-hidden-from-players="true">/);
  assert.match(xml, /name="Hidden Power"[^>]* h4e-visibility="dm"/);
  assert.doesNotMatch(xml, /name="Loot"[^>]* h4e-visibility=/, 'a pack-default choice writes no attribute');
  assert.match(xml, /name="Shop Item"[^>]* h4e-visibility="players"/);
  const parsed = parsePartFileXml(xml);
  assert.equal(parsed.hiddenFromPlayers, true);
  const drafts = parsed.elements.map(rawToHomebrewEntry);
  assert.deepEqual(drafts.map(d => [d.name, (d as { visibilityChoice?: string }).visibilityChoice ?? null]),
    [['Hidden Power', 'dm'], ['Loot', null], ['Shop Item', 'players']]);
  const plain = parsePartFileXml('<D20Rules game-system="D&amp;D4E"><RulesElement name="X" type="Feat" internal-id="ID_X_1" /></D20Rules>');
  assert.equal(plain.hiddenFromPlayers, undefined, 'a CBLoader file says nothing');
  assert.equal('visibilityChoice' in rawToHomebrewEntry(plain.elements[0]), false);
});
