/**
 * useMapRuntime — persists and syncs a map's session runtime overlay.
 *
 * The map DOCUMENT is authored state (tiles, walls, doors as built). The
 * runtime overlay is what happens during play on top of it: doors opened or
 * closed, traps sprung, zones placed, the current round. It lives at
 * /campaigns/{campaignId}/mapRuntime/{mapId} and syncs via onSnapshot, so:
 *   - a DM reload resumes mid-fight (doors/zones/round intact)
 *   - door toggles and trap springs propagate live to every screen
 *
 * Loop protection: applying a remote snapshot records its serialized form;
 * the local watcher skips persisting when state matches the last applied
 * snapshot.
 */
import {
  doc, getDoc, setDoc, onSnapshot, serverTimestamp, type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { useMapEditorStore } from '../stores/mapEditor.js';
import type { ZoneEffect } from '../engine/types.js';
import type { TableMark } from '../utils/tableMarks.js';

export interface MapRuntimeState {
  /** doorId → runtime override. */
  doors: Record<string, { state: 'open' | 'closed'; trapSprung?: boolean }>;
  /** Session-placed zones (trap bursts, templates). Replaces store.effects. */
  effects: ZoneEffect[];
  currentRound: number;
  /** objectId → item names taken from that container. */
  containersTaken?: Record<string, string[]>;
  /** trapId → area trap/hazard runtime state. */
  traps?: Record<string, { sprung?: boolean; revealed?: boolean }>;
  /** Active floor at the table (DM-controlled; every client follows). */
  activeFloor?: number;
  /** Free-form session flags (member-writable): proving challenge
   *  progress, found-secret markers, and friends. */
  runFlags?: Record<string, number | boolean | string>;
  /** 0.8.366 (Discord Dec 7; utils/tableMarks): squares the DM marked at the table — difficult terrain,
   *  cover, concealment, blocking, a note. Absent on records written before (none). */
  marks?: TableMark[];
}

export function useMapRuntime(campaignId: string, opts: {
  /** Rebuild visuals after a remote snapshot is applied. */
  onApplied: () => void;
  /** 0.8.366 (utils/tableMarks): the table's marks on the map, as this tab holds them (written with the record)… */
  marks?: () => TableMark[];
  /** …and as a snapshot brings them (every record applied, [] when it has none). */
  onMarks?: (marks: unknown) => void;
}) {
  const store = useMapEditorStore();
  const DOC = (mapId: string) => doc(getDb(), 'campaigns', campaignId, 'mapRuntime', mapId);

  let activeMapId: string | null = null;
  let unsubscribe: Unsubscribe | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let lastApplied = '';
  /** Last remote snapshot — door/trap overrides for OTHER floors live here
   *  (localState only sees the active floor's elements) and re-apply when
   *  that floor becomes active. */
  let lastRemote: MapRuntimeState | null = null;
  /** When THIS client last switched floors deliberately. Server echoes of
   *  our own earlier writes arrive out of order with rapid switches and
   *  would ping-pong the floor back — ignore remote floor state briefly
   *  after a local switch. */
  let localFloorSwitchAt = 0;

  function localState(): MapRuntimeState {
    // MERGE with the last remote: the live refs only hold the ACTIVE
    // floor's doors/traps — persisting without the merge would drop every
    // other floor's runtime overrides (multi-floor, 2026-08-04).
    const doors: MapRuntimeState['doors'] = { ...(lastRemote?.doors ?? {}) };
    for (const d of store.doors) {
      doors[d.id] = { state: d.state, ...(d.trapSprung ? { trapSprung: true } : {}) };
    }
    const traps: NonNullable<MapRuntimeState['traps']> = { ...(lastRemote?.traps ?? {}) };
    for (const t of store.traps) {
      if (t.sprung || t.revealed) {
        traps[t.id] = { ...(t.sprung ? { sprung: true } : {}), ...(t.revealed ? { revealed: true } : {}) };
      }
    }
    return {
      doors,
      effects: JSON.parse(JSON.stringify(store.effects)) as ZoneEffect[],
      currentRound: store.currentRound,
      containersTaken: JSON.parse(JSON.stringify(store.containersTaken)) as Record<string, string[]>,
      traps,
      activeFloor: store.currentFloor ?? 0,
      runFlags: { ...store.runFlags },
      ...(opts.marks ? { marks: JSON.parse(JSON.stringify(opts.marks())) as TableMark[] } : {}),
    };
  }

  function serialize(s: MapRuntimeState): string {
    return JSON.stringify(s);
  }

  function apply(remote: MapRuntimeState): void {
    lastRemote = remote;
    // Floor follows the table (DM writes it; every client applies) BEFORE
    // element overrides so they land on the newly loaded floor's refs.
    if (typeof remote.activeFloor === 'number' && remote.activeFloor !== store.currentFloor
        && Date.now() - localFloorSwitchAt > 3000) {
      (store as unknown as { switchFloor?: (id: number) => void }).switchFloor?.(remote.activeFloor);
    }
    for (const d of store.doors) {
      const o = remote.doors[d.id];
      if (o) {
        d.state = o.state;
        if (o.trapSprung) d.trapSprung = true;
      }
    }
    store.effects = remote.effects ?? [];
    store.currentRound = remote.currentRound ?? 1;
    store.containersTaken = remote.containersTaken ?? {};
    for (const t of store.traps) {
      const o = remote.traps?.[t.id];
      if (o?.sprung) t.sprung = true;
      if (o?.revealed) t.revealed = true;
    }
    store.runFlags = { ...(remote.runFlags ?? {}) };
    opts.onMarks?.(remote.marks ?? []);
    lastApplied = serialize(localState());
    opts.onApplied();
  }

  /** Start syncing runtime for a map (call after the map document loads). Resolves true when the map already had a
   *  runtime record (it has been on this campaign's table before) — 0.8.366: the table seeds a map's own tokens only
   *  the first time (utils/tokenMaps.seedMapTokens); an unreadable record counts as known. */
  async function start(mapId: string): Promise<boolean> {
    stop();
    activeMapId = mapId;
    try {
      const snap = await getDoc(DOC(mapId));
      // 0.8.366: a newer start (another map went up meanwhile) owns the overlay now.
      if (activeMapId !== mapId) return true;
      const existed = snap.exists();
      if (snap.exists()) {
        apply(snap.data() as MapRuntimeState);
      } else {
        lastApplied = serialize(localState());
        await setDoc(DOC(mapId), { ...localState(), updatedAt: serverTimestamp() });
      }
      unsubscribe = onSnapshot(DOC(mapId), (s) => {
        if (!s.exists() || s.metadata.hasPendingWrites) return;
        const remote = s.data() as MapRuntimeState;
        const remoteKey = serialize({
          doors: remote.doors ?? {},
          effects: remote.effects ?? [],
          currentRound: remote.currentRound ?? 1,
        });
        if (remoteKey === serialize(localState())) return; // already in sync
        apply(remote);
      });
      return existed;
    } catch (err) {
      console.warn('Map runtime sync unavailable:', err);
      return true;
    }
  }

  function stop(): void {
    unsubscribe?.();
    unsubscribe = null;
    activeMapId = null;
    if (persistTimer) clearTimeout(persistTimer);
  }

  /** Persist local runtime state (debounced). Call after door/zone changes. `now` writes at once (0.8.367: an
   *  encounter's notes laid the moment its map goes up — a debounced write lost them to the record's first snapshot,
   *  which arrived inside the 600 ms and was applied over them). */
  function persist(now = false): void {
    if (!activeMapId) return;
    if (persistTimer) clearTimeout(persistTimer);
    const write = () => {
      persistTimer = null;
      if (!activeMapId) return;
      const s = localState();
      const key = serialize(s);
      if (key === lastApplied) return; // nothing changed since last apply
      lastApplied = key;
      setDoc(DOC(activeMapId), { ...s, updatedAt: serverTimestamp() })
        .catch((err) => console.warn('Map runtime persist failed:', err));
    };
    if (now) write();
    else persistTimer = setTimeout(write, 600);
  }

  /** After a LOCAL floor switch (DM clicked the switcher): re-apply the
   *  last remote overrides to the newly loaded floor's elements, then
   *  persist so every other client follows. */
  function onLocalFloorSwitch(): void {
    localFloorSwitchAt = Date.now();
    if (lastRemote) {
      for (const d of store.doors) {
        const o = lastRemote.doors?.[d.id];
        if (o) { d.state = o.state; if (o.trapSprung) d.trapSprung = true; }
      }
      for (const t of store.traps) {
        const o = lastRemote.traps?.[t.id];
        if (o?.sprung) t.sprung = true;
        if (o?.revealed) t.revealed = true;
      }
    }
    persist();
  }

  return { start, stop, persist, onLocalFloorSwitch };
}
