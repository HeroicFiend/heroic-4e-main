/**
 * Combat log — structured table record (plans/combat-log).
 *
 * One writer (`record`) called from every resolution path; a paginated
 * live watch (newest page live, older pages loaded on demand — retention
 * is keep-everything, so the panel must never fetch unbounded).
 *
 * Privacy: `record` writes the PUBLIC entry, and, when DM math is
 * present, a `private/dm` subdoc in the same batch. Player clients never
 * read the private doc (rules deny); DM/co-DM clients fetch it lazily
 * per expanded entry.
 *
 * 0.8.363 (Discord Dec 1; utils/logAudience): an entry has an audience. `route` (the DM's screen at a table
 * run by hand) sends an entry about a creature hidden from the players to `dmCombatLog` only — a collection only the
 * DM team reads, so a player's client never receives it — and an entry naming a creature the players know by its
 * label to both: the players' copy masked, the DM's full copy under the same id. The DM's screen reads both
 * (`readsDm`) and shows the full one.
 */
import { computed, ref, type Ref } from 'vue';
import {
  collection, doc, query, orderBy, limit, startAfter, getDocs, getDoc,
  onSnapshot, writeBatch, type QueryDocumentSnapshot, type Unsubscribe, type Query,
} from 'firebase/firestore';
import { getDb, useFirebaseAuth } from '../firebase.js';
import type { CombatLogEntry, CombatLogDmPrivate } from '@heroic4e/shared';
import { mergeAudienceCombat, type CombatRoute } from '../utils/logAudience.js';

const PAGE = 50;

type DmCombatEntry = CombatLogEntry & { replaces?: string | null; dmPrivate?: CombatLogDmPrivate | null };

export interface CombatLogOptions {
  /** 0.8.363: where an entry goes (null = everyone, as before). */
  route?: (entry: Omit<CombatLogEntry, 'id' | 'ts' | 'createdBy'>) => CombatRoute<Omit<CombatLogEntry, 'id' | 'ts' | 'createdBy'>> | null;
  /** 0.8.363: this screen reads the DM's entries too (the DM team). */
  readsDm?: () => boolean;
}

export function useCombatLog(campaignId: string, opts: CombatLogOptions = {}) {
  const auth = useFirebaseAuth();
  const publicEntries: Ref<CombatLogEntry[]> = ref([]);
  const dmEntries: Ref<DmCombatEntry[]> = ref([]);
  const entries = computed<CombatLogEntry[]>(() => mergeAudienceCombat(publicEntries.value, dmEntries.value));
  const hasMore = ref(true);
  const loadingMore = ref(false);
  let oldest: QueryDocumentSnapshot | null = null;
  let oldestDm: QueryDocumentSnapshot | null = null;
  let unsub: Unsubscribe | null = null;
  let unsubDm: Unsubscribe | null = null;

  const colRef = () => collection(getDb(), 'campaigns', campaignId, 'combatLog');
  const dmColRef = () => collection(getDb(), 'campaigns', campaignId, 'dmCombatLog');

  /** 0.8.363: the DM's own entries, live, while this screen is the DM team's (a co-DM's role can land after start). */
  function syncDmWatch(): void {
    const want = !!unsub && !!opts.readsDm?.();
    if (want && !unsubDm) {
      unsubDm = onSnapshot(query(dmColRef(), orderBy('ts', 'desc'), limit(PAGE)), (snap) => {
        const live = snap.docs.map(d => ({ ...(d.data() as DmCombatEntry), id: d.id }));
        const liveIds = new Set<string>(live.map(e => e.id ?? ''));
        const pageOldest = live.length ? live[live.length - 1].ts : -Infinity;
        dmEntries.value = [...live, ...dmEntries.value.filter(e => !liveIds.has(e.id ?? '') && snap.docs.length >= PAGE && e.ts < pageOldest)];
        if (snap.docs.length > 0) {
          const last = snap.docs[snap.docs.length - 1];
          if (!oldestDm || (last.data() as CombatLogEntry).ts < (oldestDm.data() as CombatLogEntry).ts) oldestDm = last;
        }
      }, (err) => console.warn('[combat-log] DM watch failed:', err));
    } else if (!want && unsubDm) {
      unsubDm(); unsubDm = null; dmEntries.value = []; oldestDm = null;
    }
  }

  /** Newest page stays live; older entries append below (prepend in time). */
  function start(): void {
    stop();
    unsub = onSnapshot(query(colRef(), orderBy('ts', 'desc'), limit(PAGE)), (snap) => {
      const live = snap.docs.map(d => ({ ...(d.data() as CombatLogEntry), id: d.id }));
      const liveIds = new Set<string>(live.map(e => e.id));
      // A deleted entry leaves the newest page: anything newer than the page's oldest that is gone from it is gone.
      const pageOldest = live.length ? live[live.length - 1].ts : -Infinity;
      const older = publicEntries.value.filter(e => !liveIds.has(e.id ?? '') && (snap.docs.length < PAGE ? false : e.ts < pageOldest));
      publicEntries.value = [...live, ...older];
      if (snap.docs.length > 0) {
        const last = snap.docs[snap.docs.length - 1];
        if (!oldest || (last.data() as CombatLogEntry).ts < (oldest.data() as CombatLogEntry).ts) oldest = last;
      }
      if (snap.docs.length < PAGE) hasMore.value = false;
    }, (err) => console.warn('[combat-log] watch failed:', err));
    syncDmWatch();
  }

  async function loadMore(): Promise<void> {
    if (!hasMore.value || loadingMore.value || !oldest) return;
    loadingMore.value = true;
    try {
      const snap = await getDocs(query(colRef(), orderBy('ts', 'desc'), startAfter(oldest), limit(PAGE)));
      const more = snap.docs.map(d => ({ ...(d.data() as CombatLogEntry), id: d.id }));
      const seen = new Set(publicEntries.value.map(e => e.id));
      publicEntries.value = [...publicEntries.value, ...more.filter(e => !seen.has(e.id))];
      if (snap.docs.length > 0) oldest = snap.docs[snap.docs.length - 1];
      if (snap.docs.length < PAGE) hasMore.value = false;
      if (unsubDm && oldestDm) {
        const dmSnap = await getDocs(query(dmColRef(), orderBy('ts', 'desc'), startAfter(oldestDm), limit(PAGE)));
        const dmMore = dmSnap.docs.map(d => ({ ...(d.data() as DmCombatEntry), id: d.id }));
        const dmSeen = new Set(dmEntries.value.map(e => e.id));
        dmEntries.value = [...dmEntries.value, ...dmMore.filter(e => !dmSeen.has(e.id))];
        if (dmSnap.docs.length > 0) oldestDm = dmSnap.docs[dmSnap.docs.length - 1];
      }
    } catch (err) {
      console.warn('[combat-log] loadMore failed:', err);
    } finally {
      loadingMore.value = false;
    }
  }

  function stop(): void { unsub?.(); unsub = null; unsubDm?.(); unsubDm = null; }

  /** Append an entry (+ optional DM-only math) in one batch. Fire-and-
   *  forget from resolution code — a log failure must never block play. */
  async function record(entry: Omit<CombatLogEntry, 'id' | 'ts' | 'createdBy'> & { ts?: number },
    dmPrivate?: CombatLogDmPrivate | null): Promise<void> {
    try {
      const db = getDb();
      const entryRef = doc(colRef());
      const batch = writeBatch(db);
      const ts = entry.ts ?? Date.now();
      const createdBy = auth.currentUser.value?.uid ?? '';
      // strip undefined — Firestore rejects it
      const clean = (e: object) => JSON.parse(JSON.stringify({ ...e, ts, createdBy }));
      const route = opts.route?.(entry) ?? null;
      if (route?.audience === 'dm') {
        // 0.8.363: the DM's eyes only — the players' collection never sees it (the DM math rides inline).
        batch.set(doc(dmColRef(), entryRef.id), clean({ ...entry, ...(dmPrivate?.targets.length ? { dmPrivate } : {}) }));
        await batch.commit();
        return;
      }
      batch.set(entryRef, clean(route?.audience === 'pair' ? route.publicEntry : entry));
      if (route?.audience === 'pair') batch.set(doc(dmColRef(), entryRef.id), clean({ ...entry, replaces: entryRef.id }));
      if (dmPrivate && dmPrivate.targets.length > 0) {
        batch.set(doc(db, 'campaigns', campaignId, 'combatLog', entryRef.id, 'private', 'dm'),
          JSON.parse(JSON.stringify(dmPrivate)));
      }
      await batch.commit();
    } catch (err) {
      console.warn('[combat-log] record failed:', err);
    }
  }

  /** DM/co-DM: fetch the private math for one entry (lazy, per expand). */
  async function fetchPrivate(entryId: string): Promise<CombatLogDmPrivate | null> {
    const inline = dmEntries.value.find(e => e.id === entryId && !e.replaces)?.dmPrivate;
    if (inline) return inline;
    try {
      const snap = await getDoc(doc(getDb(), 'campaigns', campaignId, 'combatLog', entryId, 'private', 'dm'));
      return snap.exists() ? (snap.data() as CombatLogDmPrivate) : null;
    } catch {
      return null; // players: permission denied — expected
    }
  }

  /** Export: fetch ALL entries oldest-first (paged; exports only). */
  async function fetchAll(): Promise<CombatLogEntry[]> {
    const out: CombatLogEntry[] = [];
    let cursor: QueryDocumentSnapshot | null = null;
    for (;;) {
      const pageQuery: Query = cursor
        ? query(colRef(), orderBy('ts', 'desc'), startAfter(cursor), limit(500))
        : query(colRef(), orderBy('ts', 'desc'), limit(500));
      const page = await getDocs(pageQuery);
      out.push(...page.docs.map(d => ({ ...(d.data() as CombatLogEntry), id: d.id })));
      if (page.docs.length < 500) break;
      cursor = page.docs[page.docs.length - 1];
    }
    return out.reverse();
  }

  return { entries, hasMore, loadingMore, start, stop, loadMore, record, fetchPrivate, fetchAll, syncDmWatch };
}
