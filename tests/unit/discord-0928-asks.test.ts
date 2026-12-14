/**
 * 0.8.325 — the Sep 28 Discord asks:
 *   1. On a phone, tapping an item in the browser opened the full card OVER the list, so every item meant
 *      open, read, close. A tap now unfolds the row; the unfolded text has a "Full card" button.
 *   2. "having all the currency of 4e would be nice" — platinum pieces and astral diamonds beside
 *      gold, silver and copper, never invented out of gold, broken to make change, and "Change coins".
 *   3. "the ability for characters to be in campaign, but not in party" — the DM benches a character: it
 *      stays on the roster, the party leaves it out.
 *
 * Run: node --import tsx --test tests/unit/discord-0928-asks.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computePurse, exchangeDelta, formatCoins, carriedMoneyLine, parseCoinLine, normalizeLedger, sumLedger, toCopper,
} from '../../packages/client/src/utils/coinLedger.ts';
import { activeParty, benchedCharacterSet, visibleRoster } from '../../packages/client/src/utils/campaignRoster.ts';
import { defaultTier, foldTiers, tierOf } from '../../packages/client/src/utils/itemTiers.ts';

const src = (p: string): string => readFileSync(`packages/client/src/${p}`, 'utf8');

// ── 1. The item browser unfolds first ────────────────────────────
test('item browser: below the desktop breakpoint a tap unfolds the row and does not open the full card', () => {
  const drawer = src('components/builder/equipment/ItemPickerDrawer.vue');
  assert.match(drawer, /window\.matchMedia\('\(max-width: 1023px\)'\)/, 'the page overlay\'s own breakpoint');
  assert.match(drawer, /async function toggleDetail\(item: EquipmentItem, ev\?: Event\): Promise<void> \{\s*if \(!narrow\.value\) emit\('preview', item\);/);
  assert.match(drawer, /<button v-if="narrow" type="button" class="picker-detail-full" @click\.stop="openFullCard\(item\)"/);
  assert.match(drawer, /function openFullCard\(item: EquipmentItem\): void \{ emit\('preview', item\); \}/);
  // the page overlay the card opens in still breaks at 1023px
  const page = src('pages/BuilderPage.vue');
  assert.match(page, /@media \(min-width: 768px\) and \(max-width: 1023px\)/);
});

// ── 1b. A user (owed from 0.8.323): an item's tiers are one row ─────────
const row = (id: string, name: string, level: number, extra: Record<string, string | null> = {}) =>
  ({ id, name, level, category: 'item', magicItemType: 'Weapon', itemSlot: null, ...extra });

test('item tiers: +N and (heroic|paragon|epic tier) are read off the name', () => {
  assert.deepEqual(tierOf('Flaming Weapon +3'), { base: 'Flaming Weapon', rank: 3, label: '+3' });
  assert.deepEqual(tierOf('Command Circlet (heroic tier)'), { base: 'Command Circlet', rank: 1, label: 'Heroic tier' });
  assert.deepEqual(tierOf('Command Circlet (Paragon Tier)'), { base: 'Command Circlet', rank: 2, label: 'Paragon tier' });
  assert.equal(tierOf('Longsword'), null);
  assert.equal(tierOf('+2'), null, 'a bare suffix is not an item');
});

test('item tiers: rows of one item fold at the first one\'s place, lowest tier first; other rows stay put', () => {
  const list = [
    row('mw1', 'Magic Weapon +1', 1), row('ls', 'Longsword', 0, { magicItemType: null, category: 'weapon' }),
    row('mw3', 'Magic Weapon +3', 11), row('mw2', 'Magic Weapon +2', 6),
    row('fw1', 'Flaming Weapon +1', 5),
    row('cc1', 'Command Circlet (heroic tier)', 5, { magicItemType: 'Head', itemSlot: 'Head' }),
    row('cc2', 'Command Circlet (paragon tier)', 15, { magicItemType: 'Head', itemSlot: 'Head' }),
  ];
  const rows = foldTiers(list);
  assert.deepEqual(rows.map(r => [r.base, r.members.map(m => m.id)]), [
    ['Magic Weapon', ['mw1', 'mw2', 'mw3']],
    [null, ['ls']],
    [null, ['fw1']],
    ['Command Circlet', ['cc1', 'cc2']],
  ]);
  // a pinned tier stays a row of its own
  const pinned = foldTiers(list, id => id === 'mw2');
  assert.deepEqual(pinned.map(r => r.members.map(m => m.id)).slice(0, 3), [['mw1', 'mw3'], ['ls'], ['mw2']]);
  // same base, different kind: not folded (a "+1" weapon and a "+1" armor of one name are different items)
  const kinds = foldTiers([row('a', 'Resplendent +1', 3), row('b', 'Resplendent +2', 8, { magicItemType: 'Armor' })]);
  assert.equal(kinds.length, 2);
});

test('item tiers: the row shows the highest tier at or below the character level, else the lowest', () => {
  const members = [row('mw1', 'Magic Weapon +1', 1), row('mw2', 'Magic Weapon +2', 6), row('mw3', 'Magic Weapon +3', 11)];
  assert.equal(defaultTier(members, 10).id, 'mw2');
  assert.equal(defaultTier(members, 11).id, 'mw3');
  assert.equal(defaultTier([row('x3', 'X +3', 13), row('x4', 'X +4', 18)], 5).id, 'x3');
  const drawer = src('components/builder/equipment/ItemPickerDrawer.vue');
  assert.match(drawer, /const tierRows = computed<TierRow\[\]>\(\(\) => foldTiers\(shownEquipment\.value, isPinned\)\);/);
  assert.match(drawer, /<template v-for="row in tierRows" :key="row\.key">\s*<template v-for="item in \[tierItem\(row\)\]" :key="item\.id">/);
  assert.match(drawer, /const starved = tierRows\.value\.length < MIN_SHOWN;/, 'paging counts drawn rows');
});

// ── 2. All five coins ───────────────────────────────────────────
test('coins: platinum and diamonds are worth their PHB rates and print largest first', () => {
  assert.equal(toCopper({ gp: 0, sp: 0, cp: 0, pp: 1 }), 10000);
  assert.equal(toCopper({ gp: 0, sp: 0, cp: 0, ad: 1 }), 1000000);
  assert.equal(formatCoins({ gp: 480, sp: 3, cp: 0, pp: 12, ad: 2 }), `2 ad 12 pp ${(480).toLocaleString()} gp 3 sp`);
  assert.equal(carriedMoneyLine({ gp: 40, sp: 0, cp: 0, pp: 81, ad: 8 }), '8 ad; 81 pp; 40 gp');
  assert.deepEqual(parseCoinLine('8 ad; 81 pp; 40 gp'), { gp: 40, sp: 0, cp: 0, pp: 81, ad: 8 });
  assert.deepEqual(parseCoinLine(carriedMoneyLine({ gp: 7, sp: 1, cp: 2, pp: 3, ad: 4 })), { gp: 7, sp: 1, cp: 2, pp: 3, ad: 4 }, 'round trip');
});

test('coins: gold is never turned into platinum on its own; a purse without pp or ad reads as before', () => {
  const purse = computePurse({ startingGold: 125000, spentGold: 0 });
  assert.equal(purse.gp, 125000);
  assert.equal('pp' in purse, false);
  assert.equal('ad' in purse, false);
  assert.equal(purse.totalGp, 125000);
});

test('coins: platinum from play is held as platinum; gear bought past the gold breaks it to make change', () => {
  const loot = [{ ts: 1, delta: { gp: 0, sp: 0, cp: 0, pp: 5 }, note: 'hoard' }];
  const flush = computePurse({ startingGold: 100, spentGold: 40, entries: loot });
  assert.deepEqual({ gp: flush.gp, pp: flush.pp }, { gp: 60, pp: 5 });
  assert.equal(flush.totalGp, 560);
  const broke = computePurse({ startingGold: 100, spentGold: 250, entries: loot });
  assert.deepEqual({ gp: broke.gp, pp: broke.pp }, { gp: 50, pp: 3 }, '150 gp owed: two platinum pieces broken, 50 gp change');
  assert.equal(broke.totalGp, 350);
  const diamond = computePurse({ startingGold: 0, spentGold: 30, entries: [{ ts: 1, delta: { gp: 0, sp: 0, cp: 0, ad: 1 } }] });
  assert.deepEqual({ gp: diamond.gp, pp: diamond.pp, ad: diamond.ad }, { gp: 70, pp: 99, ad: undefined }, 'a diamond breaks into platinum, then one pp into gold');
  assert.equal(diamond.totalGp, 9970);
  const debt = computePurse({ startingGold: 0, spentGold: 0, entries: [{ ts: 1, delta: { gp: 0, sp: 0, cp: 0, pp: -2 } }] });
  assert.deepEqual({ gp: debt.gp, pp: debt.pp }, { gp: -200, pp: undefined }, 'platinum spent that was never held is a gold debt');
});

test('coins: Change coins trades whole coins and keeps the remainder', () => {
  assert.deepEqual(exchangeDelta(250, 'gp', 'pp'), { gp: -200, pp: 2 });
  assert.deepEqual(exchangeDelta(1, 'ad', 'pp'), { ad: -1, pp: 100 });
  assert.deepEqual(exchangeDelta(3, 'pp', 'gp'), { pp: -3, gp: 300 });
  assert.equal(exchangeDelta(99, 'gp', 'pp'), null, 'too little for one platinum piece');
  assert.equal(exchangeDelta(10, 'gp', 'gp'), null);
  assert.equal(exchangeDelta(0, 'gp', 'pp'), null);
  // the purse's worth never changes on an exchange
  const before = computePurse({ startingGold: 1234, spentGold: 0 });
  const after = computePurse({ startingGold: 1234, spentGold: 0, entries: [{ ts: 1, delta: { gp: 0, sp: 0, cp: 0, ...exchangeDelta(1234, 'gp', 'pp') } }] });
  assert.equal(after.totalGp, before.totalGp);
  assert.deepEqual({ gp: after.gp, pp: after.pp }, { gp: 34, pp: 12 });
});

test('coins: the ledger keeps pp and ad through a save, and never writes a zero or undefined one', () => {
  const rows = normalizeLedger([{ ts: 3, delta: { gp: 0, sp: 0, cp: 0, pp: 7 } }, { ts: 4, delta: { gp: 5, pp: 0, ad: 0 } }, { ts: 5, delta: { ad: 0 } }]);
  assert.deepEqual(rows, [{ ts: 3, delta: { gp: 0, sp: 0, cp: 0, pp: 7 } }, { ts: 4, delta: { gp: 5, sp: 0, cp: 0 } }]);
  assert.deepEqual(sumLedger(rows), { gp: 5, sp: 0, cp: 0, pp: 7 });
  const store = src('stores/builder-v3.ts');
  assert.match(store, /\.\.\.\(pp \? \{ pp \} : \{\}\),\s*\.\.\.\(ad \? \{ ad \} : \{\}\),/, 'addCoinTxn spread-omits a zero pp/ad (Firestore)');
  const purse = src('components/sheet/CoinPurse.vue');
  assert.match(purse, /<option value="ad"/);
  assert.match(purse, /<option value="pp"/);
  assert.match(purse, /const EXCHANGE_COINS: readonly CoinDenom\[\] = \['gp', 'pp', 'ad'\];/);
  const foundry = src('export/exportFoundryVtt.ts');
  assert.match(foundry, /ad: purse\.ad \?\? 0, pp: purse\.pp \?\? 0,/);
});

// ── 3. In the campaign, not in the party ────────────────────────
const MEMBERS = [
  { uid: 'dm', role: 'dm', characterIds: ['npc'] },
  { uid: 'p1', role: 'player', characterIds: ['rogue', 'retired-cleric'] },
];

test('bench: the set reads defensively; the party is the roster less the benched', () => {
  assert.equal(benchedCharacterSet(null).size, 0);
  assert.equal(benchedCharacterSet({}).size, 0);
  assert.equal(benchedCharacterSet({ benchedCharacterIds: null }).size, 0);
  const benched = benchedCharacterSet({ benchedCharacterIds: ['retired-cleric', ''] });
  assert.deepEqual([...benched], ['retired-cleric']);
  const roster = visibleRoster(MEMBERS, new Set(), false);
  assert.deepEqual(roster.map(r => r.charId), ['npc', 'rogue', 'retired-cleric'], 'the roster keeps the benched character');
  assert.deepEqual(activeParty(roster, benched).map(r => r.charId), ['npc', 'rogue']);
});

test('bench: the party state, the dashboard and the table read the bench', () => {
  const party = src('composables/usePartyState.ts');
  assert.match(party, /const partyChars = computed\(\(\) => rosterView\.value\.filter\(c => !c\.benched\)\);/);
  assert.match(party, /benched: benched\.has\(charId\),/);
  const dash = src('pages/CampaignDashboardPage.vue');
  assert.match(dash, /watchMembers\(\[\.\.\.members\.value\], \{ hidden: hiddenCharIds\.value, isDm: canDm\(\), benched: benchedCharIds\.value(?:, viewerUid: auth\.currentUser\?\.uid \?\? null)? \}\);/); // 0.8.353 (B-RULES4): + viewerUid
  assert.match(dash, /:party-chars="rosterChars"[\s\S]{0,600}:benched-char-ids="benchedCharIds"\s*:can-bench="isDm\(\)"/);
  assert.match(dash, /<PartyReadiness :party-chars="partyChars" \/>/, 'readiness (and XP, treasury) read the party, not the roster');
  const vtt = src('pages/VttPage.vue');
  assert.match(vtt, /if \(hidden\.has\(charId\) && !isDm\.value\) continue;\s*if \(benched\.has\(charId\)\) continue;/);
  assert.match(vtt, /\(c\.benchedCharacterIds \?\? \[\]\)\.join\(','\) !== benchBefore\) void loadPartyCharacters\(\);/);
  const api = src('firebaseCampaigns.ts');
  assert.match(api, /export async function setCharacterBenched\([\s\S]{0,200}benchedCharacterIds: benched \? arrayUnion\(charId\) : arrayRemove\(charId\),/);
});
