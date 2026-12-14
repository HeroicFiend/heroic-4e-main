/**
 * 0.8.366 (AsHNh5sL — "Campaign loot pool"): a campaign's common pool of found loot. The DM adds magic items
 * and money (coins, gems, art objects, trade goods) as the party finds them — one press from a treasure parcel, or by
 * hand; a player claims an item for one of their characters (it lands in that character's inventory); one button
 * sells what is left and splits the proceeds equally among the party's characters.
 *
 * 0.8.367 (lane L): money reaches the SHEETS. A sale's shares, a money row the DM gives, and a money row a member claims
 * go onto the characters' coin purses (utils/coinAwards.ts: a coin award the owner accepts; a character the payer owns
 * is paid at once). They no longer go into the campaign treasury, which stays the DM's own per-character note.
 *
 * Firestore: campaigns/{id}/loot/{lootId} (firebaseLoot.ts; rules in firestore.rules, checked by
 * scripts/check-loot-rules.mjs). This file is the pure part: what a row is, what it sells for, how a sale splits.
 *
 * Sale prices, as printed:
 *  - Magic items: one fifth of the market price (the Player's Handbook rule; the RC keeps it for common items). With the Rules
 *    Compendium's rarity rule switched on (RC p.277, "Magic Item Values": common 20 %, uncommon 50 %, rare 100 % of
 *    the gold piece value), by rarity.
 *  - Coins, gems, art objects and trade goods with a stated value: their full value (RC p.265, "Selling Equipment":
 *    "Art objects or fine goods that have a specific value … bring their full stated price").
 * 0.8.369 (op10g34g): the rarity rule is the default (the owner can still choose one fifth), the shares are one table
 * (SALE_SHARE, read by salePriceFor), and the DM may type a row's price before the sale (not for coin: canSetSalePrice).
 */

import type { CoinDelta } from './coinLedger.js';
import type { CampaignGift } from '@heroic4e/shared';

export type LootKind = 'item' | 'money';
/** 0.8.367 (lane L): what one piece of a counted money row is — a coin, a gem, an art object (null: goods by hand). */
export type LootUnit = 'cp' | 'sp' | 'gp' | 'pp' | 'ad' | 'gem' | 'art';
export const COIN_UNITS: readonly LootUnit[] = ['cp', 'sp', 'gp', 'pp', 'ad'];
export type LootStatus = 'pool' | 'claimed' | 'given' | 'sold';

export interface LootRow {
  id: string;
  kind: LootKind;
  name: string;
  /** Compendium entry (items): the claim lands this entry on the character. */
  entryId?: string | null;
  internalId?: string | null;
  level?: number | null;
  rarity?: string | null;
  /** Market price (items) or full value (money), in gp. 0.8.367: with `count`, what ONE piece is worth. */
  value: number;
  /** 0.8.367 (lane L): how many pieces a money row holds ("3 gems worth 100 gp each", "300 sp"). Absent = one. */
  count?: number | null;
  unit?: LootUnit | null;
  /** 0.8.367: the row a member's part-claim was split off (the claimed part), and the last part split off this one. */
  splitFrom?: string | null;
  lastSplit?: string | null;
  note?: string | null;
  /**
   * 0.8.367 (lane L): a HOMEBREW item (the DM's packs, the campaign's packs) carries what an item gift carries — the
   * pack entry it copies and the converted entries the character's homebrew snapshot keeps — so a claim or a give puts
   * it on a sheet the way a gift does, even for a player who cannot read the pack (utils/campaignGifts.ts).
   */
  itemRef?: { packId: string; entryId: string; rootId: string } | null;
  itemFields?: CampaignGift['itemFields'] | null;
  itemSnapshot?: CampaignGift['itemSnapshot'] | null;
  /** Whose wish it was, when it came from a wishlist parcel. */
  wishOf?: string | null;
  status: LootStatus;
  addedBy?: string;
  createdAt?: unknown;
  claimedBy?: string | null;
  claimedCharId?: string | null;
  claimedCharName?: string | null;
  landed?: boolean;
  soldFor?: number | null;
}

export type SaleRule = 'fifth' | 'rarity';

/** 0.8.367: how many pieces a row holds (at least one). */
export function pieces(row: Pick<LootRow, 'count'>): number {
  const n = Math.trunc(Number(row.count ?? 1));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/** 0.8.367: what a row (or `n` of its pieces) is worth, in gp to the copper. */
export function rowWorth(row: Pick<LootRow, 'value' | 'count'>, n: number = pieces(row)): number {
  return Math.round(Math.max(0, Number(row.value) || 0) * n * 100) / 100;
}

const COUNT_WORD: Record<number, string> = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten' };

/** 0.8.367: a row as a person reads it — "300 sp", "3 gems worth 100 gp each", "2 × silver idol, 50 gp each". */
export function lootLabel(row: Pick<LootRow, 'name' | 'value' | 'count' | 'unit' | 'kind'>, n: number = pieces(row)): string {
  const u = row.unit;
  if (row.kind === 'money' && u && COIN_UNITS.includes(u)) return `${n.toLocaleString('en-US')} ${u}`;
  if (row.kind === 'money' && (u === 'gem' || u === 'art')) {
    const what = u === 'gem' ? (n === 1 ? 'gem' : 'gems') : (n === 1 ? 'art object' : 'art objects');
    return n === 1 ? `${COUNT_WORD[1]} ${what} worth ${gp(row.value)}` : `${COUNT_WORD[n] ?? n.toLocaleString('en-US')} ${what} worth ${gp(row.value)} each`;
  }
  return n > 1 ? `${n} × ${row.name}, ${gp(row.value)} each` : row.name;
}

/** 0.8.367: the coins `n` pieces of a money row pay into a purse — a coin row in its own coin, anything else its worth. */
export function moneyRowCoins(row: Pick<LootRow, 'value' | 'count' | 'unit'>, n: number = pieces(row)): CoinDelta {
  const u = row.unit;
  if (u && COIN_UNITS.includes(u)) return { gp: 0, sp: 0, cp: 0, [u]: n } as CoinDelta;
  const copper = Math.round(rowWorth(row, n) * 100);
  return { gp: Math.floor(copper / 100), sp: Math.floor((copper % 100) / 10), cp: copper % 10 };
}

/**
 * 0.8.367: sharing one money row among the party — each character the same whole number of pieces; the rest stays in
 * the pool. Null when there are fewer pieces than characters (give it to one, or sell it).
 */
export function planShare(row: Pick<LootRow, 'count'>, characters: number): { each: number; left: number } | null {
  const n = pieces(row);
  if (characters < 1 || n < characters) return null;
  const each = Math.floor(n / characters);
  return { each, left: n - each * characters };
}

/**
 * 0.8.369 (op10g34g — "Could the loot pool allow GM to adjust sale price?"): the default sale price of every kind of
 * row, as one table, read only by `salePriceFor`. Shares of the row's price (an item's market price, money's worth):
 *  - A magic item with a rarity, under the rarity rule: Rules Compendium p.277 ("Magic Item Values") — common 20 %,
 *    uncommon 50 %, rare the full gold piece value.
 *  - An item with no rarity (older entries, mundane gear), and every item under the owner's "one fifth" choice: one
 *    fifth — the original magic item rule, and RC p.265 ("Selling Equipment") for mundane armor, weapons and gear
 *    (sold only where the DM allows it).
 *  - Gems, art objects and goods with a stated value: their full stated price (RC p.265).
 *  - Coins: their face value (RC p.263, "Coins and Other Currency"). The rules say nothing of "selling" coin; this is
 *    what the pool already did.
 * The DM can set a row's price by hand before the sale (LootPoolCard); this is only the default.
 */
export const SALE_SHARE: {
  /** By rarity (RC p.277), lower-case rarity → share. */
  readonly byRarity: Readonly<Record<string, number>>;
  /** An item with no rarity listed above, or any item under the "one fifth" rule. */
  readonly item: number;
  /** Coins, gems, art objects, goods by hand. */
  readonly money: number;
} = {
  byRarity: { common: 0.2, uncommon: 0.5, rare: 1 },
  item: 0.2,
  money: 1,
};

/** The campaign's sale rule: the rarity rule unless its owner chose one fifth for every item (0.8.369: by rarity by default). */
export function lootSaleRuleOf(settings: unknown): SaleRule {
  return (settings as { lootSaleRule?: unknown } | null | undefined)?.lootSaleRule === 'fifth' ? 'fifth' : 'rarity';
}

/** The share of its price a row sells for by default (SALE_SHARE). */
export function saleShareFor(row: Pick<LootRow, 'kind' | 'rarity'>, rule: SaleRule = 'fifth'): number {
  if (row.kind === 'money') return SALE_SHARE.money;
  if (rule !== 'rarity') return SALE_SHARE.item;
  const r = String(row.rarity ?? '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(SALE_SHARE.byRarity, r) ? SALE_SHARE.byRarity[r] : SALE_SHARE.item;
}

/** What one row brings at market by default, in gp (an item's rounded down to the copper; money its worth). */
export function salePriceFor(row: Pick<LootRow, 'kind' | 'value' | 'rarity'> & Partial<Pick<LootRow, 'count'>>, rule: SaleRule = 'fifth'): number {
  const v = Math.max(0, Number(row.value) || 0);
  if (row.kind === 'money') return Math.round(rowWorth({ value: v, count: row.count }) * SALE_SHARE.money * 100) / 100;
  return Math.floor(v * saleShareFor(row, rule) * 100) / 100;
}

/** The name the pool has used since 0.8.366. */
export const saleValue = salePriceFor;

/** The highest price the DM may type for one row (gp) — far above any printed item (level 30: 3,125,000 gp). */
export const MAX_SALE_PRICE = 100_000_000;

/** Digits with an optional decimal part ("250", "12.5", ".5"), and the same with thousands grouped the way the pool prints gp ("1,300"). */
const PLAIN_PRICE = /^(?:[0-9]+\.?[0-9]*|\.[0-9]+)$/;
const GROUPED_PRICE = /^[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]*)?$/;

/**
 * A price the DM typed, in gp to the copper (the pool's own money: `value` and `soldFor` are gp numbers); null when it
 * is not a plain number of gp ("250", "12.5", "1,300"), is negative, or is above MAX_SALE_PRICE. Empty means "no price
 * of your own". Other spellings a computer reads as numbers ("1e3", "0x10") are refused: a typing slip is not a price.
 */
export function parseSalePrice(raw: unknown): number | null {
  let n: number;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string') {
    let s = raw.trim();
    if (GROUPED_PRICE.test(s)) s = s.split(',').join('');
    if (!PLAIN_PRICE.test(s)) return null;
    n = Number(s);
  } else return null;
  if (!Number.isFinite(n) || n < 0 || n > MAX_SALE_PRICE) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Whether the DM may type a sale price for this row: items, gems, art objects and goods by hand. Not coin — coin is
 * split at face value, and a "price" on it would only make or lose money by a typing slip.
 */
export function canSetSalePrice(row: Pick<LootRow, 'kind' | 'unit'>): boolean {
  return row.kind === 'item' || !(row.unit && COIN_UNITS.includes(row.unit));
}

export interface SplitPlan {
  /** Rows sold, with what each brought and what it would have brought by default (they differ for a DM's own price). */
  sold: Array<{ id: string; name: string; brought: number; default: number }>;
  total: number;
  /** Whole gp each character gets. */
  each: number;
  /** What does not split evenly into whole gp: stays in the pool as money. */
  left: number;
  characters: Array<{ charId: string; name: string }>;
}

/**
 * Sell every row still in the pool and split the proceeds equally, in whole gold pieces, among `characters`.
 * 0.8.369 (op10g34g): `prices` holds the DM's own price for a row, by row id; a price that is not a valid one
 * (parseSalePrice) is not used — the caller refuses the sale while one is on screen — and coin takes none (canSetSalePrice).
 */
export function planSale(
  rows: readonly LootRow[],
  characters: ReadonlyArray<{ charId: string; name: string }>,
  rule: SaleRule = 'fifth',
  prices: Readonly<Record<string, unknown>> = {},
): SplitPlan {
  const sold = rows.filter(r => r.status === 'pool').map(r => {
    const def = salePriceFor(r, rule);
    const own = canSetSalePrice(r) ? parseSalePrice(prices[r.id]) : null;
    return { id: r.id, name: r.name, brought: own ?? def, default: def };
  });
  const total = Math.round(sold.reduce((s, r) => s + r.brought, 0) * 100) / 100;
  const n = characters.length;
  const each = n > 0 ? Math.floor(total / n) : 0;
  const left = Math.round((total - each * n) * 100) / 100;
  return { sold, total, each, left, characters: characters.map(c => ({ charId: c.charId, name: c.name })) };
}

/** Rows a member may claim, while claiming is on: items still in the pool with an entry to land, and money (0.8.367). */
export function claimable(row: LootRow, claimsOff: boolean): boolean {
  if (claimsOff || row.status !== 'pool') return false;
  return row.kind === 'money' || !!row.entryId || isHomebrewLoot(row);
}

/** 0.8.367 (lane L): a homebrew item row (it lands through its gift payload, not a compendium entry). */
export function isHomebrewLoot(row: Pick<LootRow, 'itemRef' | 'itemFields' | 'itemSnapshot'>): boolean {
  return !!row.itemRef?.packId && !!row.itemFields && !!row.itemSnapshot;
}

/** gp written for a person: "1,500 gp", "12.5 gp". */
export function gp(n: number): string {
  return `${(Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} gp`;
}
