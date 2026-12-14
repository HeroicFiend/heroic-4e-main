/**
 * useSeatExplored — 0.8.351 (V-TABLE-B; V-SIGHT-SEAT's open gap): a player's explored squares during a campaign table
 * run with the engine survive a reload.
 *
 * At such a table each seat's fog is its own creatures' sight (V-SIGHT-SEAT), so its explored trail is that seat's own
 * and must not ride the shared fog doc (every member reads it — it lit the far side of a wall for every player). It
 * lived only in the tab, so a reload mid-fight started it again. Now it is kept per seat in
 * `campaigns/{id}/seatFog/{uid}` = { runId, cells: "x,y;x,y;…", updatedAt } (firestore.rules: the player reads and
 * writes their own; a DM reads any and deletes them when a run starts or ends). On load, a doc of THIS run is laid back
 * into the store's explored squares; while the run lasts, the trail is written again a few seconds after it grows. A
 * map load that resets the store's explored set is healed from the kept copy.
 */
import { watch } from 'vue';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { applyBrushOps, type BrushOp } from '../utils/seatSight.js';

export interface SeatExploredDeps {
  campaignId: string;
  uid: () => string | null;
  /** The run this seat is in (null = no engine run at the table). */
  runId: () => string | null;
  /** This seat keeps its own trail now: a player at an engine-run table, with the engine's view in hand. */
  active: () => boolean;
  explored: () => Set<string>;
  markDirty: () => void;
  /** Milliseconds between a change and its write (tests shorten it). */
  debounceMs?: number;
  /** 0.8.353 (V-SIGHT-SEAT2): the enemies this seat has had in its own sight (`seatSightedIds`) — kept beside the trail
   *  as `seenIds`, so a reload does not unname them again. Absent = not kept. */
  seen?: () => ReadonlySet<string>;
  /** 0.8.353 (V-SIGHT-SEAT2): put the kept sighted ids back after a reload. */
  restoreSeen?: (ids: string[]) => void;
}

/** The doc's `cells` string ↔ the store's set (a string, not an array: an array would index every square). */
export function encodeCells(cells: Iterable<string>): string { return [...cells].join(';'); }
export function decodeCells(s: string | null | undefined): string[] { return (s ?? '').split(';').filter(c => /^\d+,\d+$/.test(c)); }

export function useSeatExplored(deps: SeatExploredDeps) {
  const mine = new Set<string>();
  let restoredFor: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastWritten = 0;
  // 0.8.353 (V-SIGHT-SEAT2): the DM's brush ops this seat has folded into its trail (`seatBrush` on the fog doc), the last
  // ops the fog doc carried (applied once the kept trail is back), and what was last written of the sighted ids.
  let brushSeq = 0;
  let lastWrittenSeq = 0;
  let lastWrittenSeen = 0;
  let restoreDone = false;
  let pendingOps: readonly BrushOp[] = [];

  const ref = (uid: string) => doc(getDb(), 'campaigns', deps.campaignId, 'seatFog', uid);

  async function restore(runId: string, uid: string): Promise<void> {
    restoredFor = runId;
    restoreDone = false;
    brushSeq = 0;
    lastWrittenSeq = 0;
    lastWrittenSeen = 0;
    mine.clear();
    try {
      const snap = await getDoc(ref(uid));
      const data = snap.exists() ? (snap.data() as { runId?: string; cells?: string; brushSeq?: number; seenIds?: string }) : null;
      if (!data || data.runId !== runId) return;
      for (const c of decodeCells(data.cells)) mine.add(c);
      brushSeq = typeof data.brushSeq === 'number' ? data.brushSeq : 0;
      lastWrittenSeq = brushSeq;
      const seen = (data.seenIds ?? '').split(';').filter(Boolean);
      if (seen.length) deps.restoreSeen?.(seen);
      heal();
    } catch (e) { console.warn('[seat-explored] read', e); }
    finally {
      if (restoredFor === runId) { restoreDone = true; replayBrush(); }
    }
  }

  /** 0.8.353 (V-SIGHT-SEAT2): fold the DM's brush ops newer than the last applied into this seat's trail — a reveal adds
   *  the squares, a hide takes them out of the kept copy AND the store's set (`applyBrushOps`). */
  function replayBrush(): void {
    const runId = deps.runId();
    const uid = deps.uid();
    if (!restoreDone || !deps.active() || !runId || !uid || restoredFor !== runId) return;
    const set = deps.explored();
    for (const c of set) mine.add(c);
    const r = applyBrushOps(mine, pendingOps, brushSeq);
    if (r.seq === brushSeq) return;
    brushSeq = r.seq;
    for (const k of r.removed) set.delete(k);
    for (const k of r.added) set.add(k);
    if (r.changed) deps.markDirty();
    schedule(runId, uid);
  }
  /** The fog doc's `seatBrush` ops of this run, as they arrive (the caller checks the run). */
  function applyBrush(ops: readonly BrushOp[] | null | undefined): void {
    pendingOps = ops ?? [];
    replayBrush();
  }

  /** Put back what this seat has explored this run (after a map load replaced the store's set). */
  function heal(): void {
    if (!mine.size) return;
    const set = deps.explored();
    let added = 0;
    for (const c of mine) if (!set.has(c)) { set.add(c); added += 1; }
    if (added) deps.markDirty();
  }

  function schedule(runId: string, uid: string): void {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (!deps.active() || deps.runId() !== runId) return;
      const set = deps.explored();
      for (const c of set) mine.add(c);
      const seen = deps.seen ? [...deps.seen()] : null;
      if (mine.size === lastWritten && brushSeq === lastWrittenSeq && (seen?.length ?? 0) === lastWrittenSeen) return;
      lastWritten = mine.size;
      lastWrittenSeq = brushSeq;
      lastWrittenSeen = seen?.length ?? 0;
      void setDoc(ref(uid), {
        runId, cells: encodeCells(mine), updatedAt: serverTimestamp(),
        // 0.8.353 (V-SIGHT-SEAT2): the brush ops folded in, and the enemies this seat has sighted.
        ...(brushSeq ? { brushSeq } : {}),
        ...(seen?.length ? { seenIds: seen.join(';').slice(0, 20000) } : {}),
      }).catch((e) => { lastWritten = 0; console.warn('[seat-explored] write', e); });
    }, deps.debounceMs ?? 3000);
  }

  watch(() => [deps.active(), deps.runId(), deps.uid()] as const, ([on, runId, uid]) => {
    if (!on || !runId || !uid) return;
    if (restoredFor !== runId) { lastWritten = 0; void restore(runId, uid); }
  }, { immediate: true });

  watch(() => deps.explored().size, (size, before) => {
    const runId = deps.runId();
    const uid = deps.uid();
    if (!deps.active() || !runId || !uid || restoredFor !== runId) return;
    if (before != null && size < before) heal();
    schedule(runId, uid);
  });

  // 0.8.353 (V-SIGHT-SEAT2): a newly sighted enemy is written too (its name stays after a reload).
  if (deps.seen) {
    watch(() => deps.seen!().size, () => {
      const runId = deps.runId();
      const uid = deps.uid();
      if (!deps.active() || !runId || !uid || restoredFor !== runId) return;
      schedule(runId, uid);
    });
  }

  function stop(): void { if (timer) { clearTimeout(timer); timer = null; } }
  return { stop, heal, applyBrush, kept: () => mine.size, brushSeq: () => brushSeq, has: (cell: string) => mine.has(cell) };
}

/**
 * 0.8.353 (V-SIGHT-SEAT2): a DM's live read of one player's kept trail and sighted ids (the DM's "see as <player>"; the
 * rules let a DM read any seat's doc). A doc of another run reads as nothing kept yet. Returns the unsubscribe.
 */
export function watchSeatFogDoc(campaignId: string, uid: string, runId: string,
  onData: (cells: Set<string>, seen: Set<string>) => void): () => void {
  return onSnapshot(doc(getDb(), 'campaigns', campaignId, 'seatFog', uid), (snap) => {
    const data = snap.exists() ? (snap.data() as { runId?: string; cells?: string; seenIds?: string }) : null;
    if (!data || data.runId !== runId) { onData(new Set(), new Set()); return; }
    onData(new Set(decodeCells(data.cells)), new Set((data.seenIds ?? '').split(';').filter(Boolean)));
  }, (e) => { console.warn('[seat-explored] see-as read', e); });
}
