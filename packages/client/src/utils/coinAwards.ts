/**
 * 0.8.367 (lane L — "sale proceeds go to the campaign treasury, not onto each sheet"): money that reaches the sheets.
 *
 * A DM cannot write a player's character (only the owner writes their own character), so money from the campaign
 * reaches a sheet the way an item gift does (utils/campaignGifts.ts, composables/useGiftInbox.ts): a COIN AWARD — a
 * document in campaigns/{id}/gifts with `kind: 'coins'` and the coins — that the character's owner accepts. Accepting
 * is the owner's own write: one entry in the sheet's coin ledger (utils/coinLedger.ts, the purse on the sheet) carrying
 * the award's id as its `ref`, so accepting twice adds nothing, and a note saying where the money came from.
 *
 * Coin awards are made by: selling the loot pool (one per character, the equal share), the DM handing a money row of the
 * pool (or a parcel's coin) to one character or splitting it among the party, and the DM handing out the campaign
 * treasury (the gold 0.8.366 sales put there). A character the DM owns (a DM-run hero) is paid at once by the DM's own
 * write — nobody else could accept it. A member who claims a money row pays their own character at once the same way.
 *
 * Coin awards carry no item: `itemRef`, `itemFields` and `itemSnapshot` are absent — read `isCoinGift` first.
 * Pure: the reducers here are what the unit tests exercise; useGiftInbox does the reads and writes.
 */
import type { FirestoreCampaignGift } from '@heroic4e/shared';
import { fromCopper, formatCoins, toCopper, type CoinDelta, type CoinTxn } from './coinLedger.js';

/** A gift document as read: an item gift, or a coin award. */
export type AnyGift = FirestoreCampaignGift & { kind?: 'item' | 'coins'; coins?: CoinDelta | null };

export function isCoinGift(g: object | null | undefined): boolean {
  return !!g && (g as { kind?: unknown }).kind === 'coins';
}

/** Whole coins only, no zero pp/ad (Firestore and the rules take integers). */
export function cleanCoins(c: Partial<CoinDelta> | null | undefined): CoinDelta {
  const i = (v: unknown) => Math.max(0, Math.trunc(Number(v) || 0));
  const pp = i(c?.pp), ad = i(c?.ad);
  return { gp: i(c?.gp), sp: i(c?.sp), cp: i(c?.cp), ...(pp ? { pp } : {}), ...(ad ? { ad } : {}) };
}

/** A gp amount (fractions to the copper) as gp/sp/cp. */
export function gpToCoins(gp: number): CoinDelta {
  return fromCopper(Math.max(0, Math.round((Number(gp) || 0) * 100)));
}

export function coinsLabel(c: Partial<CoinDelta>): string {
  return formatCoins(cleanCoins(c), { locale: 'en-US' });
}

export function coinsWorthGp(c: Partial<CoinDelta>): number {
  return toCopper(cleanCoins(c)) / 100;
}

export interface CoinAwardTo { charId: string; name: string; ownerUid: string }

/**
 * Who is paid at once (a character the payer owns: a DM-run hero, or the claimer's own) and who gets an award to accept.
 * A character whose owner is unknown gets an award addressed by what the caller fills in.
 */
export function splitAwardees<T extends CoinAwardTo>(chars: readonly T[], payerUid: string): { direct: T[]; offers: T[] } {
  return {
    direct: chars.filter(c => !!payerUid && c.ownerUid === payerUid),
    offers: chars.filter(c => !(payerUid && c.ownerUid === payerUid)),
  };
}

/** The coin award document for one character (offerGift adds status and the server's clock). */
export function coinAwardDoc(a: {
  to: CoinAwardTo; coins: Partial<CoinDelta>; fromUid: string; fromName: string; note: string;
}): Record<string, unknown> {
  const coins = cleanCoins(a.coins);
  return {
    kind: 'coins',
    coins,
    itemName: coinsLabel(coins),
    toUid: a.to.ownerUid,
    toCharId: a.to.charId,
    toCharName: a.to.name.slice(0, 80),
    fromUid: a.fromUid,
    fromName: a.fromName.slice(0, 80),
    note: a.note.slice(0, 200),
  };
}

/** The ledger entry an award puts on the sheet. */
export function coinAwardTxn(ref: string, coins: Partial<CoinDelta>, note: string, now: number = Date.now()): CoinTxn {
  const c = cleanCoins(coins);
  return { ts: now, delta: c, ...(note ? { note: note.slice(0, 200) } : {}), ref };
}

export function ledgerHasRef(ledger: unknown, ref: string): boolean {
  return Array.isArray(ledger) && ledger.some(e => !!e && typeof e === 'object' && (e as { ref?: unknown }).ref === ref);
}

/**
 * The accept reducer: the payload with the award's ledger entry and the award's id in `giftsApplied` (the same ledger
 * item gifts use: an entry the player later removes stays removed). Returns the payload unchanged when its coin ledger
 * already holds the award — accepting twice adds nothing.
 */
export function acceptCoinsIntoPayload(
  payload: Record<string, unknown>,
  ref: string,
  coins: Partial<CoinDelta>,
  note: string,
  now: number = Date.now(),
): Record<string, unknown> {
  const ledger = Array.isArray(payload.coinLedger) ? payload.coinLedger as unknown[] : [];
  const applied = Array.isArray(payload.giftsApplied) ? (payload.giftsApplied as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  if (ledgerHasRef(ledger, ref)) return applied.includes(ref) ? payload : { ...payload, giftsApplied: [...applied, ref] };
  if (toCopper(cleanCoins(coins)) <= 0) return payload;
  return {
    ...payload,
    coinLedger: [...ledger, coinAwardTxn(ref, coins, note, now)],
    giftsApplied: applied.includes(ref) ? applied : [...applied, ref],
  };
}

/** What the character document keeps of each award it accepted (`acceptedCoins[ref]`, a field no builder save writes). */
export interface AcceptedCoinsRecord { campaignId: string; coins: CoinDelta; note: string; acceptedAt: number }

/**
 * Accepted awards a payload has not seen: in `acceptedCoins` but neither in the payload's `giftsApplied` nor in its
 * coin ledger — another open tab saved an older payload over the accept, so the sheet adds the coins again.
 */
export function coinsToReapply(
  accepted: Record<string, AcceptedCoinsRecord> | null | undefined,
  payload: { coinLedger?: unknown; giftsApplied?: unknown },
): Array<{ ref: string; record: AcceptedCoinsRecord }> {
  if (!accepted || typeof accepted !== 'object') return [];
  const applied = new Set(Array.isArray(payload.giftsApplied) ? (payload.giftsApplied as unknown[]).filter((x): x is string => typeof x === 'string') : []);
  return Object.keys(accepted)
    .sort((a, b) => (accepted[a]?.acceptedAt ?? 0) - (accepted[b]?.acceptedAt ?? 0))
    .filter(ref => accepted[ref] && !applied.has(ref) && !ledgerHasRef(payload.coinLedger, ref))
    .map(ref => ({ ref, record: accepted[ref] }));
}

/** The note on the sheet's ledger line: where the money came from. */
export function awardNote(what: string, campaignName?: string | null): string {
  return campaignName ? `${what} (${campaignName})` : what;
}
