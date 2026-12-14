/**
 * 0.8.366 (AsHNh5sL — "Campaign loot pool"): campaigns/{campaignId}/loot/{lootId}. Pure rules of the pool in
 * utils/lootPool.ts; Firestore rules in firestore.rules (`match /loot/{lootId}`), checked by
 * scripts/check-loot-rules.mjs. Members read; the DM team adds, gives, removes and sells; a member claims an item still
 * in the pool for a character on their own member row while the DM has claiming on (`settings.lootClaimsOff`).
 *
 * 0.8.367 (lane L): money leaves the pool as COIN AWARDS (utils/coinAwards.ts) — campaigns/{id}/gifts documents of
 * kind 'coins' the character's owner accepts onto the sheet's coin purse — written in the same batch as the rows they
 * empty: a sale (each character's share), a money row given to one character, the campaign treasury handed out. A
 * character the DM owns gets an award too and the DM's client accepts it at once (LootPoolCard).
 */
import {
  collection, doc, onSnapshot, runTransaction, serverTimestamp, updateDoc, deleteDoc, writeBatch,
  query, where, getDocs, type Unsubscribe, type WriteBatch,
} from 'firebase/firestore';
import { getDb } from './firebase.js';
import type { LootRow, SplitPlan, SaleRule } from './utils/lootPool.js';
import { pieces, moneyRowCoins, lootLabel } from './utils/lootPool.js';
import { coinAwardDoc, type CoinAwardTo } from './utils/coinAwards.js';
import type { CoinDelta } from './utils/coinLedger.js';

/** One coin award to write: who, how much, and the line the sheet's ledger shows. */
export interface CoinAward { to: CoinAwardTo; coins: Partial<CoinDelta>; note: string }
/** The awards a batch wrote, by character: their ids (the DM's client accepts its own characters' at once). */
export type WrittenAwards = Array<{ id: string; to: CoinAwardTo; doc: Record<string, unknown> }>;

/** Coin awards into a batch (status 'offered', the server's clock — what the gifts rules accept). */
function awardsInto(batch: WriteBatch, campaignId: string, me: { uid: string; name: string }, awards: readonly CoinAward[]): WrittenAwards {
  const out: WrittenAwards = [];
  for (const a of awards) {
    const ref = doc(collection(getDb(), 'campaigns', campaignId, 'gifts'));
    const d = coinAwardDoc({ to: a.to, coins: a.coins, fromUid: me.uid, fromName: me.name, note: a.note });
    batch.set(ref, { ...d, status: 'offered', createdAt: serverTimestamp() });
    out.push({ id: ref.id, to: a.to, doc: d });
  }
  return out;
}

export type NewLoot = Pick<LootRow, 'kind' | 'name' | 'value'>
  & Partial<Pick<LootRow, 'entryId' | 'internalId' | 'level' | 'rarity' | 'note' | 'wishOf' | 'count' | 'unit' | 'itemRef' | 'itemFields' | 'itemSnapshot'>>;

const lootCol = (campaignId: string) => collection(getDb(), 'campaigns', campaignId, 'loot');

/** Only the fields the rules know, with nulls instead of undefined. */
function clean(row: NewLoot): Record<string, unknown> {
  return {
    kind: row.kind,
    name: String(row.name).slice(0, 120),
    value: Math.max(0, Math.round((Number(row.value) || 0) * 100) / 100),
    entryId: row.entryId ?? null,
    internalId: row.internalId ?? null,
    level: row.level ?? null,
    rarity: row.rarity ?? null,
    note: row.note ? String(row.note).slice(0, 200) : null,
    wishOf: row.wishOf ?? null,
    // 0.8.367 (lane L): a counted money row ("3 gems worth 100 gp each", "300 sp"): `value` is one piece's worth.
    count: row.count != null && Math.trunc(row.count) >= 1 ? Math.trunc(row.count) : null,
    unit: row.unit ?? null,
    // 0.8.367 (lane L): a homebrew item's gift payload (only on those rows; JSON-safe — no undefined anywhere).
    ...(row.itemRef?.packId && row.itemFields && row.itemSnapshot ? JSON.parse(JSON.stringify({
      itemRef: row.itemRef, itemFields: row.itemFields, itemSnapshot: row.itemSnapshot,
    })) : {}),
  };
}

export function watchLoot(campaignId: string, cb: (rows: LootRow[]) => void, onError?: (e: unknown) => void): Unsubscribe {
  return onSnapshot(lootCol(campaignId), snap => {
    const rows = snap.docs.map(d => ({ ...(d.data() as Omit<LootRow, 'id'>), id: d.id }));
    const t = (r: LootRow) => (r.createdAt as { seconds?: number } | null)?.seconds ?? Number.MAX_SAFE_INTEGER;
    rows.sort((a, b) => t(a) - t(b));
    cb(rows);
  }, e => onError?.(e));
}

/** The DM team adds rows (one batch: a parcel's coin and its potions land together). */
export async function addLoot(campaignId: string, uid: string, rows: NewLoot[]): Promise<string[]> {
  const batch = writeBatch(getDb());
  const ids: string[] = [];
  for (const r of rows) {
    const ref = doc(lootCol(campaignId));
    ids.push(ref.id);
    batch.set(ref, { ...clean(r), status: 'pool', addedBy: uid, createdAt: serverTimestamp() });
  }
  await batch.commit();
  return ids;
}

export async function removeLoot(campaignId: string, lootId: string): Promise<void> {
  await deleteDoc(doc(lootCol(campaignId), lootId));
}

/** The DM team puts a claimed or given row back in the pool. */
export async function returnLoot(campaignId: string, lootId: string): Promise<void> {
  await updateDoc(doc(lootCol(campaignId), lootId), {
    status: 'pool', claimedBy: null, claimedCharId: null, claimedCharName: null, landed: false,
  });
}

/** The DM team marks a row given (after offering it as a gift to a character). */
export async function markLootGiven(campaignId: string, lootId: string, to: { uid: string; charId: string; charName: string }): Promise<void> {
  await updateDoc(doc(lootCol(campaignId), lootId), {
    status: 'given', claimedBy: to.uid, claimedCharId: to.charId, claimedCharName: to.charName,
  });
}

/**
 * A member claims an item for one of their characters. A transaction, so two players pressing at once cannot both
 * win: the rules accept the claim only while the row is still in the pool.
 */
export async function claimLoot(
  campaignId: string,
  lootId: string,
  me: { uid: string; charId: string; charName: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ref = doc(lootCol(campaignId), lootId);
  try {
    return await runTransaction(getDb(), async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return { ok: false as const, error: 'That item is no longer in the pool.' };
      const d = snap.data() as LootRow;
      if (d.status !== 'pool') return { ok: false as const, error: d.claimedCharName ? `${d.claimedCharName} already has it.` : 'Someone already has it.' };
      tx.update(ref, {
        status: 'claimed', claimedBy: me.uid, claimedCharId: me.charId, claimedCharName: me.charName.slice(0, 80),
        claimedAt: serverTimestamp(),
      });
      return { ok: true as const };
    });
  } catch (e) {
    const code = (e as { code?: string })?.code;
    return { ok: false, error: code === 'permission-denied'
      ? 'The DM has switched claiming off, or that character is not on your row in this campaign.'
      : 'Could not claim it — check your connection.' };
  }
}

/**
 * 0.8.367 (lane L): a member claims PART of a counted money row ("two of the five gems", "100 of the 300 sp"): one
 * transaction leaves the rest in the pool (`count` lowered, `lastSplit` naming the part) and writes the part as a row
 * of its own, claimed for the member's character (`splitFrom` naming the row). The rules check each against the other.
 * Claiming every piece is the plain claim.
 */
export async function claimPart(
  campaignId: string,
  lootId: string,
  n: number,
  me: { uid: string; charId: string; charName: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const ref = doc(lootCol(campaignId), lootId);
  const part = doc(lootCol(campaignId));
  try {
    return await runTransaction(getDb(), async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return { ok: false as const, error: 'That is no longer in the pool.' };
      const d = snap.data() as LootRow;
      const have = pieces(d);
      const take = Math.trunc(n);
      if (d.status !== 'pool' || d.kind !== 'money') return { ok: false as const, error: 'Someone already has it.' };
      if (!(take >= 1 && take < have)) return { ok: false as const, error: `There are ${have} — claim between 1 and ${have}.` };
      tx.update(ref, { count: have - take, lastSplit: part.id });
      tx.set(part, {
        kind: 'money', name: d.name, value: d.value, count: take, unit: d.unit ?? null,
        entryId: null, internalId: null, level: null, rarity: null, note: d.note ?? null, wishOf: d.wishOf ?? null,
        status: 'claimed', addedBy: d.addedBy, createdAt: serverTimestamp(),
        claimedBy: me.uid, claimedCharId: me.charId, claimedCharName: me.charName.slice(0, 80), claimedAt: serverTimestamp(),
        splitFrom: lootId,
      });
      return { ok: true as const, id: part.id };
    });
  } catch (e) {
    const code = (e as { code?: string })?.code;
    return { ok: false, error: code === 'permission-denied'
      ? 'The DM has switched claiming off, or that character is not on your row in this campaign.'
      : 'Could not claim it — check your connection.' };
  }
}

/** 0.8.367 (lane L): the DM team splits a counted row in two: `n` pieces become a row of their own in the pool. */
export async function splitLoot(campaignId: string, uid: string, row: LootRow, n: number): Promise<void> {
  const have = pieces(row);
  const take = Math.trunc(n);
  if (!(take >= 1 && take < have)) return;
  const batch = writeBatch(getDb());
  batch.update(doc(lootCol(campaignId), row.id), { count: have - take });
  batch.set(doc(lootCol(campaignId)), {
    ...clean({ ...row, count: take }), status: 'pool', addedBy: uid, createdAt: serverTimestamp(),
  });
  await batch.commit();
}

/**
 * 0.8.367 (lane L): the DM team shares a money row among the party — a coin award of the same number of pieces to each
 * character (coins in their own coin; gems and art objects at their worth), the rest left in the pool. One batch.
 */
export async function shareAmongParty(
  campaignId: string,
  me: { uid: string; name: string },
  row: LootRow,
  characters: readonly CoinAwardTo[],
  plan: { each: number; left: number },
): Promise<WrittenAwards> {
  const batch = writeBatch(getDb());
  const written = awardsInto(batch, campaignId, me, characters.map(to => ({
    to, coins: moneyRowCoins(row, plan.each), note: `${lootLabel(row, plan.each)}, from the loot pool`,
  })));
  batch.update(doc(lootCol(campaignId), row.id), plan.left > 0
    ? { count: plan.left }
    : { status: 'given', claimedBy: null, claimedCharId: null, claimedCharName: 'the party' });
  await batch.commit();
  return written;
}

/** The claimer records that the item is on the character's sheet. */
export async function markLootLanded(campaignId: string, lootId: string): Promise<void> {
  await updateDoc(doc(lootCol(campaignId), lootId), { landed: true });
}

/**
 * Sell what is left and split: every row in the plan marked sold with what it brought, a coin award of the same whole-gp
 * share to each character (0.8.367: onto the sheets, accepted by each owner — no longer into the campaign treasury),
 * and what did not split evenly put back as one money row. One batch.
 */
export async function sellAndSplit(
  campaignId: string,
  me: { uid: string; name: string },
  plan: SplitPlan,
  characters: readonly CoinAwardTo[],
): Promise<WrittenAwards> {
  const db = getDb();
  const batch = writeBatch(db);
  for (const s of plan.sold) {
    // 0.8.369 (op10g34g): `brought` is the DM's own price when one was typed, else the default. Nothing else on the row
    // changes: a note someone wrote on it stays as written.
    batch.update(doc(lootCol(campaignId), s.id), { status: 'sold', soldFor: s.brought, soldAt: serverTimestamp() });
  }
  const written = plan.each > 0
    ? awardsInto(batch, campaignId, me, characters
      .filter(c => plan.characters.some(p => p.charId === c.charId))
      .map(to => ({ to, coins: { gp: plan.each }, note: 'Share of the loot pool sale' })))
    : [];
  if (plan.left > 0) {
    batch.set(doc(lootCol(campaignId)), {
      ...clean({ kind: 'money', name: 'Left over from the last sale', value: plan.left, note: 'did not split evenly into whole gold pieces' }),
      status: 'pool', addedBy: me.uid, createdAt: serverTimestamp(),
    });
  }
  await batch.commit();
  return written;
}

/** The DM team gives one money row to one character: a coin award of its worth, the row marked given. One batch. */
export async function giveMoneyRow(
  campaignId: string, me: { uid: string; name: string }, lootId: string, award: CoinAward,
): Promise<WrittenAwards> {
  const batch = writeBatch(getDb());
  const written = awardsInto(batch, campaignId, me, [award]);
  batch.update(doc(lootCol(campaignId), lootId), {
    status: 'given', claimedBy: award.to.ownerUid, claimedCharId: award.to.charId, claimedCharName: award.to.name.slice(0, 80),
  });
  await batch.commit();
  return written;
}

/**
 * The DM team hands out the campaign treasury (the per-character gold kept with the campaign — 0.8.366 sales put their
 * shares there): a coin award of each character's gold, and that gold set to 0. One batch, so nothing is paid twice
 * or lost.
 */
export async function handOutTreasury(
  campaignId: string, me: { uid: string; name: string }, rows: ReadonlyArray<{ to: CoinAwardTo; gold: number }>,
): Promise<WrittenAwards> {
  const db = getDb();
  const batch = writeBatch(db);
  const paying = rows.filter(r => Math.trunc(r.gold) > 0);
  const written = awardsInto(batch, campaignId, me, paying.map(r => ({ to: r.to, coins: { gp: Math.trunc(r.gold) }, note: 'From the campaign treasury' })));
  for (const r of paying) {
    batch.set(doc(db, 'campaigns', campaignId, 'characterState', r.to.charId), { gold: 0, updatedAt: serverTimestamp() }, { merge: true });
  }
  await batch.commit();
  return written;
}

/**
 * The DM team takes back a coin award nobody has accepted yet: the award deleted and its coins put back in the pool as
 * one money row. One batch.
 */
export async function takeBackCoinAward(
  campaignId: string, uid: string, award: { id: string; itemName: string; worthGp: number; toCharName: string },
): Promise<void> {
  const batch = writeBatch(getDb());
  batch.delete(doc(getDb(), 'campaigns', campaignId, 'gifts', award.id));
  batch.set(doc(lootCol(campaignId)), {
    ...clean({ kind: 'money', name: award.itemName, value: award.worthGp, note: `taken back from ${award.toCharName}` }),
    status: 'pool', addedBy: uid, createdAt: serverTimestamp(),
  });
  await batch.commit();
}

/** 0.8.367 (lane L): the homebrew items `uid` claimed from this campaign's pool (their `homebrew:` root ids). */
export async function listMyClaimedHomebrew(campaignId: string, uid: string): Promise<string[]> {
  const snap = await getDocs(query(lootCol(campaignId), where('claimedBy', '==', uid)));
  return snap.docs
    .map(d => (d.data() as { itemRef?: { packId?: string; rootId?: string } }).itemRef)
    .filter((r): r is { packId: string; rootId: string } => !!r?.packId && !!r.rootId)
    .map(r => r.rootId);
}

/** The campaign owner switches player claiming on or off, and picks the sale rule. */
export async function setLootSettings(campaignId: string, patch: { claimsOff?: boolean; saleRule?: SaleRule }): Promise<void> {
  const data: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.claimsOff !== undefined) data['settings.lootClaimsOff'] = patch.claimsOff;
  if (patch.saleRule !== undefined) data['settings.lootSaleRule'] = patch.saleRule;
  await updateDoc(doc(getDb(), 'campaigns', campaignId), data);
}
