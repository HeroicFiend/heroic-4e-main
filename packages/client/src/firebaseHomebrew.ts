/**
 * Firestore helpers for homebrew content (Phase 2).
 * Handles packs at /homebrewPacks/{packId} and entries at
 * /homebrewPacks/{packId}/entries/{entryId}.
 */

import {
  doc, getDoc, setDoc, deleteDoc,
  collection, query, where, getDocs, orderBy, limit,
  serverTimestamp, updateDoc, addDoc, increment, writeBatch,
  onSnapshot, type Unsubscribe,
} from 'firebase/firestore';
import { getDb, useFirebaseAuth } from './firebase.js';
import { notifyHomebrewPackChanged, onHomebrewPackChanged } from './utils/homebrewInvalidate.js';
import { entryVisibilityChoice, hasVisibilityChoiceField, visibilityHealFor, visibilityWriteFields } from './utils/homebrewVisibility.js';
import type {
  HomebrewPack, FirestoreHomebrewPack,
  HomebrewEntry, FirestoreHomebrewEntry,
  HomebrewCategory, HiddenReaderGrant,
} from '@heroic4e/shared';

// ── Pack CRUD ────────────────────────────────────────────────

export async function createHomebrewPack(
  uid: string,
  username: string,
  data: { name: string; description: string; visibility: HomebrewPack['visibility']; tags: string[] },
): Promise<string> {
  const ref = doc(collection(getDb(), 'homebrewPacks'));
  await setDoc(ref, {
    ownerUid: uid,
    ownerUsername: username,
    name: data.name,
    description: data.description,
    visibility: data.visibility,
    sharedWith: [],
    tags: data.tags,
    categories: [],
    entryCount: 0,
    subscriberCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  } satisfies HomebrewPack);
  return ref.id;
}

export async function updateHomebrewPack(
  packId: string,
  data: Partial<Pick<HomebrewPack, 'name' | 'description' | 'visibility' | 'tags' | 'sharedWith' | 'hiddenFromPlayers'>>,
): Promise<void> {
  await updateDoc(doc(getDb(), 'homebrewPacks', packId), {
    ...data,
    updatedAt: serverTimestamp(),
  });
  // 0.8.351 (H-GIFT2): the pack's default decides the enforced `visibility` of every item that follows it, so a
  // change of default rewrites those entries (the owner's listing heals them) and the pack's hidden count.
  if (data.hiddenFromPlayers !== undefined) {
    forgetEntryReadPlans(packId);
    await listHomebrewEntries(packId);
    notifyHomebrewPackChanged(packId);
  }
}

export async function deleteHomebrewPack(packId: string): Promise<void> {
  // Delete all entries first (Firestore doesn't cascade)
  const entriesSnap = await getDocs(collection(getDb(), 'homebrewPacks', packId, 'entries'));
  await Promise.all(entriesSnap.docs.map(d => deleteDoc(d.ref)));
  await deleteDoc(doc(getDb(), 'homebrewPacks', packId));
  notifyHomebrewPackChanged(packId);
}

export async function getHomebrewPack(packId: string): Promise<FirestoreHomebrewPack | null> {
  const snap = await getDoc(doc(getDb(), 'homebrewPacks', packId));
  return snap.exists() ? { id: snap.id, ...snap.data() } as FirestoreHomebrewPack : null;
}

export async function listMyPacks(uid: string): Promise<FirestoreHomebrewPack[]> {
  const q = query(
    collection(getDb(), 'homebrewPacks'),
    where('ownerUid', '==', uid),
  );
  const snap = await getDocs(q);
  const packs = snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestoreHomebrewPack);
  // Sort client-side to avoid requiring a composite index
  return packs.sort((a, b) => {
    const at = (a.updatedAt as any)?.seconds ?? 0;
    const bt = (b.updatedAt as any)?.seconds ?? 0;
    return bt - at;
  });
}

export async function listPublicPacks(
  sortBy: 'subscribers' | 'recent' = 'recent',
  maxResults = 30,
): Promise<FirestoreHomebrewPack[]> {
  const q = query(
    collection(getDb(), 'homebrewPacks'),
    where('visibility', '==', 'public'),
    orderBy(sortBy === 'subscribers' ? 'subscriberCount' : 'updatedAt', 'desc'),
    limit(maxResults),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestoreHomebrewPack);
}

export async function listPublicPacksByUser(ownerUid: string): Promise<FirestoreHomebrewPack[]> {
  const q = query(
    collection(getDb(), 'homebrewPacks'),
    where('ownerUid', '==', ownerUid),
    where('visibility', '==', 'public'),
    orderBy('updatedAt', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestoreHomebrewPack);
}

export async function listSubscribedPacks(packIds: string[]): Promise<FirestoreHomebrewPack[]> {
  if (packIds.length === 0) return [];
  // Firestore doesn't support __name__ in `in` — fetch individually.
  // A subscribed pack its owner has since made private (or deleted) reads as
  // permission-denied — the pack rule reads the document — and one refusal
  // used to fail the whole list: the Subscribed tab went empty and every
  // "Subscribed" button read "Subscribe". Skip the unreadable ones.
  const results = await Promise.all(packIds.map(id => getHomebrewPack(id).catch(() => null)));
  return results.filter((p): p is FirestoreHomebrewPack => p !== null);
}

export function watchHomebrewPack(packId: string, cb: (pack: FirestoreHomebrewPack | null) => void): Unsubscribe {
  return onSnapshot(doc(getDb(), 'homebrewPacks', packId), (snap) => {
    cb(snap.exists() ? { id: snap.id, ...snap.data() } as FirestoreHomebrewPack : null);
  });
}

// ── Entry CRUD ───────────────────────────────────────────────

export async function saveHomebrewEntry(
  packId: string,
  entryId: string | null,
  data: Omit<HomebrewEntry, 'createdAt' | 'updatedAt'>,
): Promise<string> {
  // 0.8.351 (H-GIFT2): every write carries the resolved, enforced `visibility` (and the editor's choice). An update
  // that names neither field (Power Card Studio, the monster builder) leaves both as they are.
  const touchesVisibility = hasVisibilityChoiceField(data) || data.visibility !== undefined;
  const vis = !entryId || touchesVisibility
    ? visibilityWriteFields(entryVisibilityChoice(data), data.category, await packDefaultsOf(packId))
    : null;
  if (entryId) {
    await updateDoc(doc(getDb(), 'homebrewPacks', packId, 'entries', entryId), {
      ...data,
      ...(vis ?? {}),
      updatedAt: serverTimestamp(),
    });
    // Bump the pack's updatedAt too — "pack changed since character saved"
    // detection compares against it (creates/deletes already bump it).
    await updateDoc(doc(getDb(), 'homebrewPacks', packId), {
      updatedAt: serverTimestamp(),
    });
    // Update pack's categories list
    await _refreshPackCategories(packId);
    // Drop every cache the builder reads this pack through, so an edit shows
    // up on the next picker load instead of at the next hard reload.
    notifyHomebrewPackChanged(packId);
    return entryId;
  }
  // Create new entry
  const ref = await addDoc(collection(getDb(), 'homebrewPacks', packId, 'entries'), {
    ...data,
    ...(vis ?? {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  // Increment entryCount and refresh categories
  await updateDoc(doc(getDb(), 'homebrewPacks', packId), {
    entryCount: increment(1),
    updatedAt: serverTimestamp(),
  });
  await _refreshPackCategories(packId);
  notifyHomebrewPackChanged(packId);
  return ref.id;
}

/**
 * 0.8.342 (Discord #homebrew — large .part files failed to import): create many entries in one pack.
 *
 * The import used to call saveHomebrewEntry once per element, and each call also rewrote the pack document and
 * re-read EVERY entry of the pack to refresh its category list — a 900-element file cost about 400,000 document reads
 * and 900 back-to-back writes to one document, which is slow, costly, and past Firestore's sustained write rate for a
 * single document. Here the entries go in batched writes (at most 400 documents and about 6 MB of data per batch,
 * inside Firestore's 500-write and 10 MiB request limits), and the pack's count and categories are refreshed once at
 * the end. `onProgress` is told how many are written so far. Returns the new entry ids in order.
 */
export async function saveHomebrewEntriesBulk(
  packId: string,
  drafts: Array<Omit<HomebrewEntry, 'createdAt' | 'updatedAt'>>,
  onProgress?: (written: number, total: number) => void,
): Promise<string[]> {
  const MAX_DOCS = 400;
  const MAX_BYTES = 6_000_000;
  const ids: string[] = [];
  const entriesCol = collection(getDb(), 'homebrewPacks', packId, 'entries');
  let batch = writeBatch(getDb());
  let docs = 0;
  let bytes = 0;
  let written = 0;
  const flush = async () => {
    if (docs === 0) return;
    await batch.commit();
    written += docs;
    onProgress?.(written, drafts.length);
    batch = writeBatch(getDb());
    docs = 0;
    bytes = 0;
  };
  const packDefaults = await packDefaultsOf(packId);
  for (const data of drafts) {
    const size = JSON.stringify(data).length;
    if (docs > 0 && (docs >= MAX_DOCS || bytes + size > MAX_BYTES)) await flush();
    const ref = doc(entriesCol);
    const vis = visibilityWriteFields(entryVisibilityChoice(data), data.category, packDefaults);
    batch.set(ref, { ...data, ...vis, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    ids.push(ref.id);
    docs++;
    bytes += size;
  }
  await flush();
  await updateDoc(doc(getDb(), 'homebrewPacks', packId), { updatedAt: serverTimestamp() });
  await _refreshPackCategories(packId);
  notifyHomebrewPackChanged(packId);
  return ids;
}

/** Copy an entry into another pack you own (new id in the target).
 *  Move = copy + delete original (a user saved a companion statblock to
 *  the wrong pack with no way out short of rebuilding it by hand). */
export async function copyHomebrewEntry(
  fromPackId: string,
  entryId: string,
  toPackId: string,
): Promise<string> {
  const snap = await getDoc(doc(getDb(), 'homebrewPacks', fromPackId, 'entries', entryId));
  if (!snap.exists()) throw new Error('Entry not found');
  const { createdAt: _c, updatedAt: _u, ...data } = snap.data() as Record<string, unknown>;
  // The copy keeps the entry's own choice; a "pack default" choice follows the TARGET pack's default.
  const vis = visibilityWriteFields(entryVisibilityChoice(data as Parameters<typeof entryVisibilityChoice>[0]),
    data.category as string, await packDefaultsOf(toPackId));
  const ref = await addDoc(collection(getDb(), 'homebrewPacks', toPackId, 'entries'), {
    ...data,
    ...vis,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await updateDoc(doc(getDb(), 'homebrewPacks', toPackId), {
    entryCount: increment(1),
    updatedAt: serverTimestamp(),
  });
  await _refreshPackCategories(toPackId);
  notifyHomebrewPackChanged(toPackId);
  return ref.id;
}

export async function moveHomebrewEntry(
  fromPackId: string,
  entryId: string,
  toPackId: string,
): Promise<string> {
  const newId = await copyHomebrewEntry(fromPackId, entryId, toPackId);
  await deleteHomebrewEntry(fromPackId, entryId);
  return newId;
}

export async function deleteHomebrewEntry(packId: string, entryId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'homebrewPacks', packId, 'entries', entryId));
  await updateDoc(doc(getDb(), 'homebrewPacks', packId), {
    entryCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  await _refreshPackCategories(packId);
  // A deleted entry must leave the builder's picker lists and the
  // interpreter's bundle caches in the same session, not at the next reload.
  notifyHomebrewPackChanged(packId);
}

// ── Reading entries (0.8.351, H-GIFT2: the visibility lock) ─────────────────────────────
// firestore.rules refuses a DM-only entry (`visibility: 'dm'`) to everyone but the pack's owner and the holders of a
// reader document (homebrewPacks/{pack}/hiddenReaders/{uid}); a list by anyone else must filter
// `visibility == 'players'` or it is refused whole. So a read first works out who is asking:
//  - the owner, or a reader with `all`: the whole collection, in name order, as before;
//  - anyone else: the players' entries (sorted here — an equality filter plus orderBy would need a composite index),
//    plus each single entry their reader document names, read one by one.
// The plan is cached a minute per viewer and pack, and dropped when the pack changes.

export interface EntryReadPlan {
  /** The whole collection may be listed (owner, or a reader with `all`). */
  full: boolean;
  /** The viewer owns the pack. */
  owner: boolean;
  /** Hidden entries a narrower reader document opens one by one. */
  entryIds: string[];
  /** The pack document, when readable. */
  pack: FirestoreHomebrewPack | null;
}

const PLAN_TTL_MS = 60_000;
const planCache = new Map<string, { at: number; plan: Promise<EntryReadPlan> }>();
onHomebrewPackChanged(packId => forgetEntryReadPlans(packId));

/** Drop the cached read plans (one pack, or all — a reveal or a grant changed). */
export function forgetEntryReadPlans(packId?: string): void {
  if (!packId) { planCache.clear(); return; }
  for (const k of [...planCache.keys()]) if (k.endsWith(`|${packId}`)) planCache.delete(k);
}

function currentUid(): string | null {
  try { return useFirebaseAuth().currentUser.value?.uid ?? null; } catch { return null; }
}

/** How this viewer may read a pack's entries. */
export function entryReadPlan(packId: string): Promise<EntryReadPlan> {
  const uid = currentUid();
  const key = `${uid ?? ''}|${packId}`;
  const hit = planCache.get(key);
  if (hit && Date.now() - hit.at < PLAN_TTL_MS) return hit.plan;
  const plan = (async (): Promise<EntryReadPlan> => {
    const pack = await getHomebrewPack(packId).catch(() => null);
    if (uid && pack?.ownerUid === uid) return { full: true, owner: true, entryIds: [], pack };
    if (uid) {
      const grant = await readMyHiddenReaderGrant(packId, uid);
      if (grant) return { full: grant.all === true, owner: false, entryIds: grant.all ? [] : [...grant.entryIds], pack };
    }
    return { full: false, owner: false, entryIds: [], pack };
  })();
  planCache.set(key, { at: Date.now(), plan });
  plan.catch(() => planCache.delete(key));
  return plan;
}

const byName = (a: { name?: string }, b: { name?: string }) => String(a.name ?? '').localeCompare(String(b.name ?? ''));

export async function listHomebrewEntries(packId: string): Promise<FirestoreHomebrewEntry[]> {
  const plan = await entryReadPlan(packId);
  const col = collection(getDb(), 'homebrewPacks', packId, 'entries');
  if (plan.full) {
    const snap = await getDocs(query(col, orderBy('name', 'asc')));
    const entries = snap.docs.map(d => ({ id: d.id, packId, ...d.data() }) as FirestoreHomebrewEntry);
    if (plan.owner) return healEntryVisibility(packId, entries, plan.pack);
    return entries;
  }
  const snap = await getDocs(query(col, where('visibility', '==', 'players')));
  const entries = snap.docs.map(d => ({ id: d.id, packId, ...d.data() }) as FirestoreHomebrewEntry);
  for (const id of plan.entryIds) {
    if (entries.some(e => e.id === id)) continue;
    const one = await getHomebrewEntry(packId, id).catch(() => null);
    if (one) entries.push(one);
  }
  return entries.sort(byName);
}

/**
 * The owner's heal: an entry whose stored `visibility` / `visibilityChoice` disagree with its choice and the pack's
 * default (a 0.8.349 entry, one an older client wrote, a default that just changed) is rewritten — only those two
 * fields, so no "pack updated" banner fires — and the pack's `hiddenEntryCount` follows. Returns the entries as healed.
 */
async function healEntryVisibility(
  packId: string,
  entries: FirestoreHomebrewEntry[],
  pack: FirestoreHomebrewPack | null,
): Promise<FirestoreHomebrewEntry[]> {
  const fixes: Array<[string, ReturnType<typeof visibilityWriteFields>]> = [];
  const out = entries.map(e => {
    const fix = visibilityHealFor(e, pack);
    if (!fix) return e;
    fixes.push([e.id, fix]);
    return { ...e, ...fix };
  });
  const hidden = out.filter(e => e.visibility === 'dm').length;
  try {
    for (let i = 0; i < fixes.length; i += 400) {
      const batch = writeBatch(getDb());
      for (const [id, fix] of fixes.slice(i, i + 400)) batch.update(doc(getDb(), 'homebrewPacks', packId, 'entries', id), fix);
      await batch.commit();
    }
    if (pack && (pack.hiddenEntryCount ?? 0) !== hidden) {
      await updateDoc(doc(getDb(), 'homebrewPacks', packId), { hiddenEntryCount: hidden });
    }
  } catch (e) {
    console.warn('[homebrew] could not stamp entry visibility', e);
  }
  return out;
}

/** One entry. A DM-only entry the viewer may not read reads as not found (null), the same as a deleted one. */
export async function getHomebrewEntry(packId: string, entryId: string): Promise<FirestoreHomebrewEntry | null> {
  try {
    const snap = await getDoc(doc(getDb(), 'homebrewPacks', packId, 'entries', entryId));
    return snap.exists() ? { id: snap.id, packId, ...snap.data() } as FirestoreHomebrewEntry : null;
  } catch (e) {
    if ((e as { code?: string })?.code === 'permission-denied') return null;
    throw e;
  }
}

export function watchHomebrewEntries(packId: string, cb: (entries: FirestoreHomebrewEntry[]) => void): Unsubscribe {
  let stopped = false;
  let unsub: Unsubscribe | null = null;
  void entryReadPlan(packId).then(plan => {
    if (stopped) return;
    const col = collection(getDb(), 'homebrewPacks', packId, 'entries');
    if (plan.full) {
      unsub = onSnapshot(query(col, orderBy('name', 'asc')), (snap) => {
        const entries = snap.docs.map(d => ({ id: d.id, packId, ...d.data() }) as FirestoreHomebrewEntry);
        if (!plan.owner) { cb(entries); return; }
        // The owner sees the stored fields as they will be once healed.
        cb(entries.map(e => { const fix = visibilityHealFor(e, plan.pack); return fix ? { ...e, ...fix } : e; }));
      });
      return;
    }
    let extra: FirestoreHomebrewEntry[] = [];
    let latest: FirestoreHomebrewEntry[] = [];
    const emit = () => cb([...latest, ...extra.filter(x => !latest.some(e => e.id === x.id))].sort(byName));
    unsub = onSnapshot(query(col, where('visibility', '==', 'players')), (snap) => {
      latest = snap.docs.map(d => ({ id: d.id, packId, ...d.data() }) as FirestoreHomebrewEntry);
      emit();
    }, () => { /* the pack is unreadable to this viewer — nothing to show */ });
    if (plan.entryIds.length) {
      void Promise.all(plan.entryIds.map(id => getHomebrewEntry(packId, id).catch(() => null))).then(rows => {
        extra = rows.filter((r): r is FirestoreHomebrewEntry => !!r);
        if (!stopped) emit();
      });
    }
  });
  return () => { stopped = true; unsub?.(); };
}

// ── Hidden readers (0.8.351, H-GIFT2) ───────────────────────────────────────────────────

/** The viewer's own reader document for a pack, or null (none, or unreadable). */
export async function readMyHiddenReaderGrant(packId: string, uid: string): Promise<HiddenReaderGrant | null> {
  try {
    const snap = await getDoc(doc(getDb(), 'homebrewPacks', packId, 'hiddenReaders', uid));
    if (!snap.exists()) return null;
    const d = snap.data() as Partial<HiddenReaderGrant>;
    return {
      all: d.all === true,
      entryIds: Array.isArray(d.entryIds) ? d.entryIds.filter((x): x is string => typeof x === 'string') : [],
      campaignIds: Array.isArray(d.campaignIds) ? d.campaignIds.filter((x): x is string => typeof x === 'string') : [],
    };
  } catch {
    return null;
  }
}

/** Every reader document of a pack (the owner only). */
export async function listHiddenReaders(packId: string): Promise<Map<string, HiddenReaderGrant>> {
  const snap = await getDocs(collection(getDb(), 'homebrewPacks', packId, 'hiddenReaders'));
  return new Map(snap.docs.map(d => {
    const x = d.data() as Partial<HiddenReaderGrant>;
    return [d.id, { all: x.all === true, entryIds: [...(x.entryIds ?? [])], campaignIds: [...(x.campaignIds ?? [])] }];
  }));
}

/** Write and delete a pack's reader documents (the owner only), in batches. */
export async function applyHiddenReaders(
  packId: string,
  writes: ReadonlyArray<[string, HiddenReaderGrant]>,
  deletes: readonly string[],
): Promise<void> {
  type Batch = ReturnType<typeof writeBatch>;
  const ops: Array<(b: Batch) => void> = [
    ...writes.map(([uid, g]) => (b: Batch) => { b.set(
      doc(getDb(), 'homebrewPacks', packId, 'hiddenReaders', uid),
      { all: g.all, entryIds: g.entryIds.slice(0, 500), campaignIds: g.campaignIds, updatedAt: serverTimestamp() },
    ); }),
    ...deletes.map(uid => (b: Batch) => { b.delete(doc(getDb(), 'homebrewPacks', packId, 'hiddenReaders', uid)); }),
  ];
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(getDb());
    for (const op of ops.slice(i, i + 400)) op(batch);
    await batch.commit();
  }
}

/** Set one entry's choice ('players' | 'dm' | null = the pack's default) — the pack page's per-entry toggle. */
export async function setHomebrewEntryVisibility(
  packId: string,
  entry: { id: string; category: string },
  choice: 'players' | 'dm' | null,
): Promise<void> {
  await setHomebrewEntriesVisibility(packId, [entry], choice);
}

/** Set many entries' choice at once (the pack page's toggles and its "Hide all" / "Show all"). */
export async function setHomebrewEntriesVisibility(
  packId: string,
  entries: ReadonlyArray<{ id: string; category: string }>,
  choice: 'players' | 'dm' | null,
): Promise<void> {
  const defaults = await packDefaultsOf(packId);
  for (let i = 0; i < entries.length; i += 400) {
    const batch = writeBatch(getDb());
    for (const e of entries.slice(i, i + 400)) {
      batch.update(doc(getDb(), 'homebrewPacks', packId, 'entries', e.id), visibilityWriteFields(choice, e.category, defaults));
    }
    await batch.commit();
  }
  await _refreshPackCategories(packId);
  notifyHomebrewPackChanged(packId);
}

async function packDefaultsOf(packId: string): Promise<{ hiddenFromPlayers?: boolean } | null> {
  try {
    const snap = await getDoc(doc(getDb(), 'homebrewPacks', packId));
    return snap.exists() ? { hiddenFromPlayers: (snap.data() as HomebrewPack).hiddenFromPlayers === true } : null;
  } catch {
    return null;
  }
}

// ── Subscriptions ────────────────────────────────────────────
// Subscribed pack IDs are stored in the user's Firestore profile
// under `subscribedPackIds: string[]`. We manage them here alongside
// pack subscriber counts.
//
// The subscription IS the users/{uid} write. The pack's `subscriberCount` is
// a denormalized count on somebody else's document: firestore.rules had no
// arm for it before 0.8.317 round 2, so every subscribe to another user's pack
// threw permission-denied AFTER the subscription had landed (telemetry:
// HomebrewPackDetailPage and /homebrew, "Missing or insufficient
// permissions") and the button never flipped.
//
// Now three writes go in ONE batch: the reader's list, their subscriber
// document (homebrewPacks/{packId}/subscribers/{uid} — what the count
// counts), and the count itself. The rules let the count move by one only
// when that document appears (+1) or goes (-1) in the same batch, so toggling
// the list alone never moves it and a reader counts once. A batch is
// all-or-nothing: when the rules refuse it — the rules live before that
// release, a pack the reader can no longer read, or a subscription made
// before the subscriber documents existed — the list is written alone and the
// count stays where it was.

async function writeSubscription(uid: string, packId: string, nextIds: string[], by: 1 | -1): Promise<void> {
  const userRef = doc(getDb(), 'users', uid);
  const subRef = doc(getDb(), 'homebrewPacks', packId, 'subscribers', uid);
  const batch = writeBatch(getDb());
  batch.update(userRef, { subscribedPackIds: nextIds });
  if (by === 1) batch.set(subRef, { uid, createdAt: serverTimestamp() });
  else batch.delete(subRef);
  batch.update(doc(getDb(), 'homebrewPacks', packId), { subscriberCount: increment(by) });
  try {
    await batch.commit();
  } catch (e) {
    if ((e as { code?: string })?.code !== 'permission-denied') throw e;
    await updateDoc(userRef, { subscribedPackIds: nextIds });
  }
}

export async function subscribeToHomebrewPack(uid: string, packId: string): Promise<void> {
  // Add packId to user's subscribedPackIds array
  const userSnap = await getDoc(doc(getDb(), 'users', uid));
  if (userSnap.exists()) {
    const current: string[] = userSnap.data()?.subscribedPackIds ?? [];
    if (!current.includes(packId)) await writeSubscription(uid, packId, [...current, packId], 1);
  }
}

export async function unsubscribeFromHomebrewPack(uid: string, packId: string): Promise<void> {
  const userSnap = await getDoc(doc(getDb(), 'users', uid));
  if (userSnap.exists()) {
    const current: string[] = userSnap.data()?.subscribedPackIds ?? [];
    if (current.includes(packId)) await writeSubscription(uid, packId, current.filter(id => id !== packId), -1);
  }
}

export async function getSubscribedPackIds(uid: string): Promise<string[]> {
  const snap = await getDoc(doc(getDb(), 'users', uid));
  return snap.exists() ? (snap.data()?.subscribedPackIds ?? []) : [];
}

// ── Internal helpers ─────────────────────────────────────────

async function _refreshPackCategories(packId: string): Promise<void> {
  const snap = await getDocs(collection(getDb(), 'homebrewPacks', packId, 'entries'));
  const categories = [...new Set(
    snap.docs.map(d => d.data().category as HomebrewCategory).filter(Boolean),
  )];
  // 0.8.351 (H-GIFT2): readers count `entryCount - hiddenEntryCount` (they cannot read the hidden ones).
  const hiddenEntryCount = snap.docs.filter(d => d.data().visibility === 'dm').length;
  await updateDoc(doc(getDb(), 'homebrewPacks', packId), { categories, entryCount: snap.size, hiddenEntryCount });
}
