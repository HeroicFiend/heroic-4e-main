/**
 * Firestore helpers for homebrew pack ratings and reviews.
 *
 * Ratings: /homebrewPacks/{packId}/ratings/{uid}
 * The pack's ratingCount / ratingAverage are recounted from the ratings by a Cloud Function
 * (functions/packRatings.js) a moment after each rating is written; clients never write them (firestore.rules).
 */

import {
  doc, getDoc, setDoc, deleteDoc,
  collection, getDocs, query, where, orderBy, limit,
  serverTimestamp, updateDoc, increment, writeBatch,
} from 'firebase/firestore';
import { getDb } from './firebase.js';

export interface PackRating {
  uid: string;
  username: string;
  stars: number;           // 1-5
  review: string;          // Optional text review (empty string = no review)
  createdAt: unknown;
  updatedAt: unknown;
}

export interface FirestorePackRating extends PackRating {
  id: string; // same as uid
}

// ── Rate a pack ─────────────────────────────────────────────────────────────

export async function ratePack(
  packId: string,
  uid: string,
  username: string,
  stars: number,
  review: string = '',
): Promise<void> {
  const clampedStars = Math.max(1, Math.min(5, Math.round(stars)));
  const ratingRef = doc(getDb(), 'homebrewPacks', packId, 'ratings', uid);

  await setDoc(ratingRef, {
    uid,
    username: String(username ?? '').slice(0, 40),
    stars: clampedStars,
    // The rules take a review of at most 2,000 characters.
    review: review.trim().slice(0, 2000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }, { merge: true });
  // The pack's count and average follow on their own (functions/packRatings.js).
}

// ── Remove rating ───────────────────────────────────────────────────────────

export async function removeRating(packId: string, uid: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'homebrewPacks', packId, 'ratings', uid));
}

// ── Get user's rating ───────────────────────────────────────────────────────

export async function getUserRating(packId: string, uid: string): Promise<PackRating | null> {
  const snap = await getDoc(doc(getDb(), 'homebrewPacks', packId, 'ratings', uid));
  return snap.exists() ? (snap.data() as PackRating) : null;
}

// ── List all ratings/reviews ────────────────────────────────────────────────

export async function listPackRatings(
  packId: string,
  maxResults = 50,
): Promise<FirestorePackRating[]> {
  const q = query(
    collection(getDb(), 'homebrewPacks', packId, 'ratings'),
    orderBy('createdAt', 'desc'),
    limit(maxResults),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestorePackRating);
}

// ── "Worked at my table" endorsements (roadmap C3) ──────────────────────────
// The structured trust signal: one per user, no free text (cheap to
// moderate by construction). Denormalized endorseCount on the pack doc moves by one in the SAME batch as the
// reader's endorsement document appearing or going — the rules allow it no other way (the subscriber count's
// pattern), so one reader counts once.

export interface PackEndorsement {
  uid: string;
  username: string;
  createdAt: unknown;
}

export async function endorsePack(packId: string, uid: string, username: string): Promise<void> {
  const ref = doc(getDb(), 'homebrewPacks', packId, 'endorsements', uid);
  if ((await getDoc(ref)).exists()) return; // already endorsed — count stays true
  const batch = writeBatch(getDb());
  batch.set(ref, { uid, username, createdAt: serverTimestamp() });
  batch.update(doc(getDb(), 'homebrewPacks', packId), { endorseCount: increment(1) });
  await batch.commit();
}

export async function unendorsePack(packId: string, uid: string): Promise<void> {
  const ref = doc(getDb(), 'homebrewPacks', packId, 'endorsements', uid);
  if (!(await getDoc(ref)).exists()) return;
  const packRef = doc(getDb(), 'homebrewPacks', packId);
  // A count that already reads 0 (an old pack whose count fell out of step) stays at 0; the rules let the
  // endorsement go without the count moving only then.
  const current = Number((await getDoc(packRef)).data()?.endorseCount ?? 0);
  const batch = writeBatch(getDb());
  batch.delete(ref);
  if (current > 0) batch.update(packRef, { endorseCount: increment(-1) });
  await batch.commit();
}

export async function getUserEndorsement(packId: string, uid: string): Promise<boolean> {
  return (await getDoc(doc(getDb(), 'homebrewPacks', packId, 'endorsements', uid))).exists();
}

export async function listPackEndorsements(packId: string, maxResults = 50): Promise<PackEndorsement[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'homebrewPacks', packId, 'endorsements'),
    orderBy('createdAt', 'desc'),
    limit(maxResults),
  ));
  return snap.docs.map(d => d.data() as PackEndorsement);
}

// ── Featured packs (roadmap C3, site-owner curation) ────────────────────────

export async function setPackFeatured(packId: string, featured: boolean): Promise<void> {
  await updateDoc(doc(getDb(), 'homebrewPacks', packId), { featured });
}

export interface FeaturedPackRow {
  id: string;
  name: string;
  ownerUsername: string;
  entryCount: number;
  /** 0.8.351 (H-GIFT2): DM-only entries, left out of the count readers see. */
  hiddenEntryCount: number;
  endorseCount: number;
}

/** Site-owner-curated packs for the Community sidebar. Equality-only
 *  query — no composite index needed. */
export async function listFeaturedPacks(maxResults = 6): Promise<FeaturedPackRow[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'homebrewPacks'),
    where('featured', '==', true),
    where('visibility', '==', 'public'),
    limit(maxResults),
  ));
  return snap.docs.map(d => {
    const data = d.data();
    return {
      id: d.id,
      name: String(data.name ?? 'Untitled pack'),
      ownerUsername: String(data.ownerUsername ?? ''),
      entryCount: Number(data.entryCount ?? 0),
      hiddenEntryCount: Number(data.hiddenEntryCount ?? 0),
      endorseCount: Number(data.endorseCount ?? 0),
    };
  });
}
