/**
 * Item wishlists (roadmap A3 MVP).
 *
 * wishlists/{uid}/items/{entryId} — a player stars items in the
 * compendium; the DM's campaign dashboard aggregates the party's lists
 * so treasure parcels can be seeded with things people actually want
 * (the DMG's wish-list advice, DMG p.125). Readable by any signed-in
 * user — a wishlist is a wish, not a secret — writable only by its owner.
 */

import {
  doc, getDoc, setDoc, deleteDoc,
  collection, getDocs, query, orderBy, limit,
  serverTimestamp,
} from 'firebase/firestore';
import { getDb } from './firebase.js';

export interface WishlistItem {
  /** Compendium entry UUID (links to /entry/:id). */
  id: string;
  internalId: string;
  name: string;
  category: string;
  level: number | null;
  goldCost: number | null;
  addedAt: unknown;
}

export async function addWishlistItem(
  uid: string,
  item: Omit<WishlistItem, 'addedAt'>,
): Promise<void> {
  await setDoc(doc(getDb(), 'wishlists', uid, 'items', item.id), {
    ...item,
    name: item.name.slice(0, 120),
    addedAt: serverTimestamp(),
  });
}

export async function removeWishlistItem(uid: string, entryId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'wishlists', uid, 'items', entryId));
}

export async function isWishlisted(uid: string, entryId: string): Promise<boolean> {
  return (await getDoc(doc(getDb(), 'wishlists', uid, 'items', entryId))).exists();
}

export async function getWishlist(uid: string, max = 100): Promise<WishlistItem[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'wishlists', uid, 'items'),
    orderBy('addedAt', 'desc'),
    limit(max),
  ));
  return snap.docs.map(d => d.data() as WishlistItem);
}

/** DM aggregation: every member's wishlist, keyed by uid. Loads in
 *  parallel; a member with nothing starred simply maps to []. */
export async function getPartyWishlists(
  uids: string[],
): Promise<Record<string, WishlistItem[]>> {
  const results = await Promise.all(uids.map(async uid => {
    try {
      return [uid, await getWishlist(uid, 50)] as const;
    } catch {
      return [uid, []] as const;
    }
  }));
  return Object.fromEntries(results);
}
