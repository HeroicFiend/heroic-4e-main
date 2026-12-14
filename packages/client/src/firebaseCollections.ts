/**
 * Collections: named, annotated, shareable lists of compendium entries.
 *
 * collections/{id} — root-collection docs (the homebrewPacks visibility
 * pattern): private by default, readable by anyone with the link once
 * visibility is 'unlisted'. Entries live as an array on the doc — one
 * read per collection, atomic updates, and the 300-entry cap keeps the
 * doc far under Firestore's 1MB.
 *
 * Pins are the quick shortlist (usePins); collections are the permanent,
 * organized, shareable layer on top. An entry can live in any number of
 * collections — labels, not folders.
 */

import {
  doc, getDoc, addDoc, updateDoc, deleteDoc,
  collection, query, where, onSnapshot,
  serverTimestamp, type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from './firebase.js';

export const COLLECTION_ENTRY_CAP = 300;

export interface CollectionEntry {
  /** Compendium entry UUID (or homebrew: id) — links to /entry/:id. */
  id: string;
  name: string;
  category: string;
  level: number | null;
  /** Owner's annotation — the "why this rocks" line shown in shared views. */
  note?: string;
}

export interface UserCollection {
  id: string;
  ownerUid: string;
  ownerUsername: string;
  name: string;
  description: string;
  visibility: 'private' | 'unlisted';
  entries: CollectionEntry[];
  entryCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

function clean(entries: CollectionEntry[]): CollectionEntry[] {
  return entries.slice(0, COLLECTION_ENTRY_CAP).map(e => {
    const out: CollectionEntry = {
      id: e.id,
      name: String(e.name).slice(0, 120),
      category: String(e.category).slice(0, 40),
      level: typeof e.level === 'number' ? e.level : null,
    };
    if (e.note) out.note = String(e.note).slice(0, 500);
    return out;
  });
}

export function watchMyCollections(
  uid: string,
  cb: (collections: UserCollection[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(getDb(), 'collections'), where('ownerUid', '==', uid)),
    (snap) => cb(snap.docs.map(d => ({ id: d.id, ...d.data() }) as UserCollection)),
    () => cb([]),
  );
}

export async function createCollection(
  uid: string,
  username: string,
  name: string,
  entries: CollectionEntry[] = [],
  description = '',
): Promise<string> {
  const cleaned = clean(entries);
  const ref = await addDoc(collection(getDb(), 'collections'), {
    ownerUid: uid,
    ownerUsername: username.slice(0, 60),
    name: name.trim().slice(0, 80) || 'Untitled collection',
    description: description.slice(0, 500),
    visibility: 'private',
    entries: cleaned,
    entryCount: cleaned.length,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateCollectionMeta(
  id: string,
  meta: Partial<Pick<UserCollection, 'name' | 'description' | 'visibility'>>,
): Promise<void> {
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (meta.name !== undefined) patch.name = meta.name.trim().slice(0, 80) || 'Untitled collection';
  if (meta.description !== undefined) patch.description = meta.description.slice(0, 500);
  if (meta.visibility !== undefined) patch.visibility = meta.visibility;
  await updateDoc(doc(getDb(), 'collections', id), patch);
}

export async function updateCollectionEntries(
  id: string,
  entries: CollectionEntry[],
): Promise<void> {
  const cleaned = clean(entries);
  await updateDoc(doc(getDb(), 'collections', id), {
    entries: cleaned,
    entryCount: cleaned.length,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteCollection(id: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'collections', id));
}

/** One-shot read for the shared view — rules allow it for 'unlisted'. */
export async function getSharedCollection(id: string): Promise<UserCollection | null> {
  try {
    const snap = await getDoc(doc(getDb(), 'collections', id));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as UserCollection) : null;
  } catch {
    return null; // permission-denied: private or gone — caller shows not-found
  }
}
