/**
 * useFogSync — Real-time fog synchronization for VTT.
 *
 * DM reveals/hides fog cells → pushes to Firestore → all clients update.
 * Token-based LoS is computed client-side from token positions + walls.
 *
 * Firestore path: /campaigns/{cid}/session/current/mapState/fog
 * Document: { revealedCells: string[], exploredCells: string[], fogMode: string }
 */

import { effectScope, ref, watch, type Ref } from 'vue';
import { doc, getDoc, getDocFromServer, setDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { useMapEditorStore } from '../stores/mapEditor.js';
import { LineOfSightSystem, blockingTerrainWalls, type TokenVision } from '../engine/fog/LineOfSightSystem.js';
import { CREATURE_SIZE_CELLS, type MapToken } from '../engine/types.js';
import { advanceEngineSight, clearEngineSight, engineSightNow, type SightTarget, type SightViewer } from '../engine/fog/engineSight.js';
import type { TerrainSource, TerrainZone } from '@heroic4e/shared/combat/geometry.js';
import type { FogSightSource } from '../utils/seatVisibility.js';
import { appendBrushOp, brushCells, type SeatBrush } from '../utils/seatSight.js';
import { fogTerrainKey, type FogPassInfo } from '../utils/fogWatchdog.js';

export type { FogSightSource };

export function useFogSync(campaignId: string, isDm: Ref<boolean>, opts?: {
  /** While true, all LoS recomputes are deferred — a drag in
   *  flight must not reveal (or stamp explored) squares the move may be
   *  snapped back from (dragging past a closed door
   *  flashed the room AND left it permanently explored-unseen). The
   *  drag's commit/snap-back calls recomputeLoS() itself. */
  suspendLoS?: () => boolean;
  /** DELVE ONLY: the engine's COMMITTED square for every creature the seat's
   *  view places, by combatant id — null in an ordinary campaign, where the
   *  drop IS the commit and the sprite is the truth.
   *
   *  Sight in a delve is computed from these and never from the sprite. The
   *  sprite is a PREVIEW while a drag is in flight: it follows the cursor
   *  across rooms nobody has entered and out over the void beyond the
   *  dungeon floor, and a refused drop snaps it back. Vision used to read
   *  it — only `suspendLoS` and a restore-before-you-clear-the-flag dance
   *  repeated in every drop branch held the leak back — so any writer of a
   *  sprite position that was not that one guarded drag lit the whole map,
   *  and `updateExplored` stamped it permanently: the reveal outlived the
   *  snap-back and rode `pushFogState` into Firestore for every seat
   *  (0.8.266, owner). The engine's square is the only square that reveals.
   *
   *  A token the view does not place (a map light; a creature this seat
   *  cannot see) keeps its sprite — a drag only ever moves a token this seat
   *  owns, and an owned token is always in its owner's own view. */
  committedPositions?: () => Map<string, { x: number; y: number; altitude?: number }> | null;
  /** DELVE ONLY (0.8.349, U-ROUTE): the creatures the view places, at the heights they stand at - one seen over a cloud
   *  that reaches only so high has its squares lit (`engineSight.ts`, `SightTarget`). */
  sightTargets?: () => readonly SightTarget[] | null;
  /** DELVE ONLY: the battlefield the engine sees by — the seat's view (`PlayerView.battlefield`: its walls, doors and
   *  solid squares). When given, the shading is the engine's own line of sight (`engineVisibleCells`: corner lines,
   *  pillars give cover, not shadow) from each seeing token's square, as far as the engine sees; null in an ordinary
   *  campaign, which keeps the raycaster and each token's vision radius. */
  sightSource?: () => TerrainSource | null;
  /** DELVE ONLY: the zones on the board that hinder sight (`PlayerView.zones` with `blocksSight` / `totalConcealment`),
   *  so a Cloud of Darkness shades the way the engine sees through it — dark beyond it, clear for its own maker. */
  sightZones?: () => readonly TerrainZone[] | null;
  /** 0.8.349 (C-PERM): a token this viewer is not shown (a hidden token, a hidden character's token) does not see for
   *  them either — its sight circle drew where the invisible token stood. */
  concealed?: (token: { id: string; hidden?: boolean; ownerId?: string; characterId?: string }) => boolean;
  /** 0.8.351 (V-SIGHT-SEAT, Phase C): the fog's source, plugged in — the engine's sight (`kind: 'engine'`: a delve, or
   *  a campaign table while "Run with the engine" is on, seen from the seat's own creatures) or the map's own line of
   *  sight (`kind: 'client'`). When given it replaces `committedPositions` / `sightTargets` / `sightSource` /
   *  `sightZones`, which remain as the older spelling of the same engine source. */
  source?: () => FogSightSource | null;
  /** 0.8.351 (V-SIGHT-SEAT): the fog mode this viewer shades with — an engine-run table shades by sight whatever the
   *  DM's own mode is (`fogModeFor`). Absent = the table's mode (`store.fogMode`). Never written back to the fog doc. */
  mode?: () => 'manual' | 'lineOfSight';
  /** 0.8.353 (V-SIGHT-SEAT2): the table run a DM's brush belongs to — with `seatOwnsExplored`, each reveal / hide is also
   *  written as a delta (`seatBrush`, the last few ops of this run) that every player folds into their own kept trail. */
  brushRunId?: () => string | null;
  /** 0.8.353 (V-SIGHT-SEAT2): the fog doc's `seatBrush` as it arrives (a player's tab folds the ops into its trail). */
  onSeatBrush?: (brush: SeatBrush) => void;
  /** 0.8.351 (V-TABLE-B): a campaign table while the engine runs it — each seat's explored trail is its own (its own
   *  creatures' sight, kept per seat in `seatFog/{uid}`). The DM's reveal / hide brush then writes the reveals only and
   *  leaves the fog doc's explored squares as they were (it pushed the DM tab's party-wide trail over every seat's), and
   *  a fog doc arriving at a seat ADDS its explored squares to the seat's own trail instead of replacing it. */
  seatOwnsExplored?: () => boolean;
  /** 0.8.353 (T-FOG): a delve — the fog doc's explored squares are only ever ADDED to this tab's trail, never put in its
   *  place. The doc is written by the lease host from the same trail a few seconds behind it (the 4 s push), and the
   *  host's own write comes back as a second snapshot once the server stamps `updatedAt` (`suppressNextSnapshot` eats
   *  only the first): replacing the trail with it dropped every square remembered since that push, so a room the party
   *  had just looked into and stepped away from fell back to never-seen black. */
  exploredOnlyGrows?: () => boolean;
  /** 0.8.366 (ohCi0atm): the DM is setting up a map the table is not on — the fog doc is the players' map's,
   *  so this tab does not write it (the fog of the map being set up is written when the table moves to it).
   *  0.8.367: what the DM paints there is kept in that map's own fog record (`mapFog`, below) meanwhile. */
  holdWrites?: () => boolean;
  /** 0.8.367 (the 0.8.366 owed item): a campaign table keeps each map's fog in its own record as well as the session's
   *  one fog doc, so fog painted on a map set up ahead — or on a map the table left — is there when the table goes to it.
   *  Absent / false = the session doc only (a delve, the Map Builder). */
  perMapFog?: () => boolean;
}) {
  const store = useMapEditorStore();
  /** The mode this viewer shades with (`opts.mode`, else the table's). */
  const modeNow = (): 'manual' | 'lineOfSight' => opts?.mode?.() ?? store.fogMode;
  /** The fog's source now: the plugged one, else the older options read as the same engine source, else the map's own. */
  function sourceNow(): FogSightSource {
    const plugged = opts?.source?.();
    if (plugged) return plugged;
    const committed = opts?.committedPositions?.() ?? null;
    const bf = opts?.sightSource?.() ?? null;
    if (bf) {
      return { kind: 'engine', battlefield: bf, zones: opts?.sightZones?.() ?? [], targets: opts?.sightTargets?.() ?? [],
        committed: committed ?? new Map(), viewerIds: null };
    }
    return { kind: 'client', committed };
  }
  let unsub: (() => void) | null = null;
  let losSystem: LineOfSightSystem | null = null;
  /** 0.8.353 (T-FOG2): this instance's watchers (`watchTokensForLoS`) and whether `stopSync` has ended it. */
  const watchScope = effectScope(true);
  let stopped = false;

  // Suppress echoes from our own writes
  let suppressNextSnapshot = false;

  // Last fog doc seen — loadMap's deserialize resets fog from the MAP's
  // baked (usually empty) fog block, clobbering session fog that already
  // arrived; reapplyFogDoc() restores it after a map load. (Proving: the
  // explored trail persists via the fog doc and must survive a reload.)
  let lastFogDoc: { revealedCells?: string[]; exploredCells?: string[]; fogMode?: string; mapId?: string | null } | null = null;
  /** The map this table has loaded (setMapId, below). */
  let currentMapId: string | null = null;

  function fogDocRef() {
    return doc(getDb(), 'campaigns', campaignId, 'session', 'current', 'mapState', 'fog');
  }
  /** 0.8.367: one map's own fog record — beside the session's fog doc (members read, the DM team writes: the same rule). */
  function mapFogRef(mapId: string) {
    return doc(getDb(), 'campaigns', campaignId, 'session', 'current', 'mapState', `fog-${mapId}`);
  }
  /** Write the map in view's own fog record (the DM's tab at a campaign table). Never throws. */
  async function writeMapFog(withExplored: boolean): Promise<void> {
    if (!opts?.perMapFog?.() || !currentMapId || !isDm.value) return;
    try {
      await setDoc(mapFogRef(currentMapId), {
        mapId: currentMapId,
        revealedCells: [...store.fogRevealed],
        ...(withExplored ? { exploredCells: [...store.exploredCells] } : {}),
        updatedAt: serverTimestamp(),
      }, { merge: true });
    } catch (err) {
      console.warn('[fog-sync] the map\'s own fog was not kept:', (err as { code?: string })?.code ?? err);
    }
  }
  /**
   * 0.8.367: put a map's own kept fog back as it goes up on the DM's screen (a map set up ahead, a map the table goes
   * back to). Resolves true when the map had fog kept. The caller writes the session's fog doc after (the table moving
   * there), so every seat gets it.
   */
  async function restoreMapFog(mapId: string): Promise<boolean> {
    if (!opts?.perMapFog?.() || !isDm.value) return false;
    try {
      const snap = await getDoc(mapFogRef(mapId));
      if (!snap.exists() || currentMapId !== mapId) return false;
      const d = snap.data() as { revealedCells?: unknown; exploredCells?: unknown };
      if (!Array.isArray(d.revealedCells)) return false;
      store.fogRevealed = new Set(d.revealedCells.filter((c): c is string => typeof c === 'string'));
      if (Array.isArray(d.exploredCells)) for (const c of d.exploredCells) if (typeof c === 'string') store.exploredCells.add(c);
      store.fogDirty = true;
      return true;
    } catch (err) {
      console.warn('[fog-sync] the map\'s own fog could not be read:', (err as { code?: string })?.code ?? err);
      return false;
    }
  }

  // ── Initialize LoS system ─────────────────────────────────

  function initLoS(): void {
    losSystem = new LineOfSightSystem(store.cellSize, store.gridWidth, store.gridHeight);
  }

  // ── Start listening ───────────────────────────────────────

  function startSync(): void {
    unsub?.();
    unsub = onSnapshot(fogDocRef(), (snap) => {
      if (suppressNextSnapshot) {
        suppressNextSnapshot = false;
        return;
      }
      if (!snap.exists()) { fogDocAnswer(null, snap.metadata.fromCache); return; }

      const data = snap.data() as {
        revealedCells?: string[];
        exploredCells?: string[];
        fogMode?: string;
      };
      noteSeatBrush((snap.data() as { seatBrush?: SeatBrush }).seatBrush);
      fogDocAnswer(data, snap.metadata.fromCache);
    });
  }

  // ── 0.8.367 (lane E fix round): a player's map is covered until its fog is known ──────────────────────────────────
  // The verifier's slow-device run: the DM moved the table to a map with fog painted on it; the player's listener never
  // brought the session's fog doc (created by that move), so the player's screen kept the new map's own load — every
  // square open — until a reload. Whatever the listener does, a player's map at a campaign table is now covered from the
  // moment it is loaded until its fog doc is known: from the listener or from a read of the server that this tab makes
  // itself, whichever comes first, and whichever of "map loaded" / "fog doc arrived" comes second lays it. A table whose
  // session has no fog doc at all (or one from before docs named their map) shows the map's own fog, as before. The DM's
  // screen is unchanged.
  /** The server's last word on the session's fog doc: 'none' = there is none, 'doc' = `lastFogDoc`, null = not heard. */
  let fogDocState: 'none' | 'doc' | null = null;
  /** A player's map waiting for its fog: which map, the map file's own fog (shown if the session has no fog doc), and
   *  whether the table MOVED here (then the DM's move is writing this map's doc, and "no doc" is only "not yet"). */
  let awaiting: { mapId: string; own: Set<string>; moved: boolean; tries: number; timer: ReturnType<typeof setTimeout> | null } | null = null;
  /** The table moved off another map in this tab (setMapId saw a different map before). */
  let movedHere = false;
  /** "No doc" answers to accept after a move before the map's own fog is shown (~2.5 s of reads). */
  const NONE_AFTER_MOVE = 3;
  /** The reads of the server while a map waits for its fog (ms); then every 10 s, until it is known. */
  const PULL_MS = [250, 750, 1500, 3000, 6000, 10_000];
  /** How many reads that find the doc naming another map before the map's own fog is shown (~20 s: the DM has not
   *  put fog on this map, so the DM's screen shows the map's own too). */
  const PULLS_BEFORE_OWN = 6;

  function stopAwaiting(): void {
    if (awaiting?.timer) clearTimeout(awaiting.timer);
    awaiting = null;
  }
  /** The waiting map gets its own fog back (the session has no fog for it). */
  function showOwnFog(): void {
    const a = awaiting;
    stopAwaiting();
    if (!a || a.mapId !== currentMapId) return;
    store.fogRevealed = a.own;
    store.fogDirty = true;
  }
  /** A word on the session's fog doc — the listener's snapshot, or this tab's read of the server. */
  function fogDocAnswer(data: Parameters<typeof applyFogDoc>[0] | null, fromCache: boolean): void {
    if (!data) {
      if (fromCache) return;
      fogDocState = 'none';
      if (awaiting && !awaiting.moved) showOwnFog();
      return;
    }
    fogDocState = 'doc';
    applyFogDoc(data);
  }
  function schedulePull(): void {
    const a = awaiting;
    if (!a || stopped) return;
    a.timer = setTimeout(() => { void pull(a); }, PULL_MS[Math.min(a.tries, PULL_MS.length - 1)]);
    (a.timer as unknown as { unref?: () => void }).unref?.();
  }
  async function pull(a: NonNullable<typeof awaiting>): Promise<void> {
    if (awaiting !== a || stopped || currentMapId !== a.mapId) { if (awaiting === a) stopAwaiting(); return; }
    a.tries++;
    try {
      const snap = await getDocFromServer(fogDocRef());
      if (awaiting !== a) return;
      fogDocAnswer(snap.exists() ? snap.data() as Parameters<typeof applyFogDoc>[0] : null, false);
      if (awaiting === a && !snap.exists() && a.tries >= NONE_AFTER_MOVE) { showOwnFog(); return; }
      if (awaiting === a && a.tries >= PULLS_BEFORE_OWN) { showOwnFog(); return; }
    } catch { /* offline or refused: stay covered, ask again */ }
    if (awaiting === a) schedulePull();
  }
  /**
   * A campaign table (not a delve) has just put map `currentMapId` up (call right after `setMapId`, before anything is
   * drawn). Its fog doc already here: laid now. The DM: as before. A player whose map's fog is not known yet: covered
   * (nothing revealed) until it is.
   */
  function placeTableFog(): void {
    stopAwaiting();
    const mapId = currentMapId;
    if (!mapId) return;
    if (lastFogDoc?.mapId === mapId) { reapplyFogDoc({ table: true }); return; }
    if (isDm.value) return;
    if ((fogDocState === 'none' && !movedHere) || (fogDocState === 'doc' && lastFogDoc && !lastFogDoc.mapId)) return;
    awaiting = { mapId, own: new Set(store.fogRevealed), moved: movedHere, tries: 0, timer: null };
    store.fogRevealed = new Set();
    store.fogDirty = true;
    schedulePull();
  }
  /** Is a player's map covered waiting for its fog (the probe and the tests read it)? */
  const waitingForFog = (): string | null => awaiting?.mapId ?? null;

  /** A fog doc as it arrived (the listener; exported for the tests). */
  function applyFogDoc(data: { revealedCells?: string[]; exploredCells?: string[]; fogMode?: string; mapId?: string | null }): void {
    lastFogDoc = data;
    // 0.8.366 (ohCi0atm): a fog doc that names another map is not this map's fog (the DM's tab setting up a map ahead
    // sees the players' map's doc arrive) — kept for reapplyFogDoc, not laid over the map in view.
    if (data.mapId && currentMapId && data.mapId !== currentMapId) return;
    // 0.8.367: the map that waited for its fog has it.
    if (awaiting && (!data.mapId || awaiting.mapId === data.mapId)) stopAwaiting();
    // Update store from Firestore
    if (data.revealedCells) {
      store.fogRevealed = new Set(data.revealedCells);
    }
    if (data.exploredCells) {
      if (opts?.seatOwnsExplored?.() || opts?.exploredOnlyGrows?.()) { for (const c of data.exploredCells) store.exploredCells.add(c); }
      else store.exploredCells = new Set(data.exploredCells);
    }
    if (data.fogMode === 'manual' || data.fogMode === 'lineOfSight') {
      store.fogMode = data.fogMode;
    }

    store.fogDirty = true;
  }

  function stopSync(): void {
    unsub?.();
    unsub = null;
    stopAwaiting();
    // 0.8.353 (T-FOG2): the token / door / view watchers too (`watchScope`), and no shading after this (a queued refine,
    // a stroke retry or a late snapshot must not write the next table's fog).
    stopped = true;
    watchScope.stop();
    if (refineTimer) { clearTimeout(refineTimer); refineTimer = null; settleSight(); }
    if (heldTimer) { clearTimeout(heldTimer); heldTimer = null; }
    heldSince = null;
    // The kept sight answers belong to this table (review 0.8.331: they outlived it, up to ~100 MB in an open hall).
    clearEngineSight();
  }

  /** Re-apply the last-seen fog doc after a map load wiped session fog.
   *  Explored is UNIONED (never dropped) — locally-computed cells that
   *  postdate the doc survive alongside the persisted trail.
   *  `table` (a campaign table rejoining its session's map): an empty revealed list is the DM's "hide the whole map"
   *  and is kept, not read as "no doc" (the map's own load had opened every square); the fog MODE stays the map's —
   *  a table never sets one (the Map Builder does), so the doc's is only an echo and may be older than the map. */
  /** The map this table has loaded (VttPage.loadMap says so). The map store's own `mapId` is the Map Builder's — the
   *  table never sets it — so the fog doc's map is kept here. */
  function setMapId(id: string | null): void {
    if (currentMapId && id && id !== currentMapId) movedHere = true;
    currentMapId = id || null;
  }

  function reapplyFogDoc(opts2: { table?: boolean } = {}): void {
    if (!lastFogDoc) return;
    // 0.8.362 (orchestrator's review of lane VB's fix): the fog doc was map-agnostic, and a table that changed maps
    // before this release still holds the LAST map's fog in it — laying that over the map being rejoined would hide or
    // open the wrong squares for a DM who never touched fog. From this release every write names its map (`mapId`,
    // below), and a table only puts the doc back when it is this map's. A doc written before (no `mapId`) is left to
    // the listener, exactly as it was; the DM's next fog write names the map and the reload is right from then on.
    if (opts2.table && (!lastFogDoc.mapId || lastFogDoc.mapId !== currentMapId)) return;
    if (lastFogDoc.revealedCells?.length || (opts2.table && lastFogDoc.revealedCells)) {
      store.fogRevealed = new Set(lastFogDoc.revealedCells);
    }
    for (const c of lastFogDoc.exploredCells ?? []) store.exploredCells.add(c);
    if (!opts2.table && (lastFogDoc.fogMode === 'manual' || lastFogDoc.fogMode === 'lineOfSight')) {
      store.fogMode = lastFogDoc.fogMode;
    }
    store.fogDirty = true;
  }

  // ── Push fog state to Firestore (DM only) ─────────────────

  async function pushFogState(op?: { reveal?: Iterable<string>; hide?: Iterable<string> }): Promise<void> {
    if (!isDm.value) return;
    // 0.8.367: a map set up ahead keeps its fog in its own record (the session's doc is the players' map's).
    if (opts?.holdWrites?.()) { await writeMapFog(!opts?.seatOwnsExplored?.()); return; }
    suppressNextSnapshot = true;
    // 0.8.349 (C-PERM): fire-and-forget callers (the delve host's explored-cell push) — never an unhandled rejection.
    try {
      if (opts?.seatOwnsExplored?.()) {
        // 0.8.351 (V-TABLE-B): the reveals and the mode only — the doc's explored squares stay the table's own.
        // 0.8.353 (V-SIGHT-SEAT2): plus the brush action itself as a delta for every player's own trail.
        const seatBrush = nextSeatBrush(op);
        await setDoc(fogDocRef(), { revealedCells: [...store.fogRevealed], fogMode: store.fogMode, mapId: currentMapId, ...(seatBrush ? { seatBrush } : {}), updatedAt: serverTimestamp() }, { merge: true });
        await writeMapFog(false);
        return;
      }
      await setDoc(fogDocRef(), {
        revealedCells: [...store.fogRevealed],
        exploredCells: [...store.exploredCells],
        fogMode: store.fogMode,
        mapId: currentMapId,
        updatedAt: serverTimestamp(),
      });
      // 0.8.367: and the map's own record, so the fog is still this map's after the table goes elsewhere and back.
      await writeMapFog(true);
    } catch (err) {
      suppressNextSnapshot = false;
      console.warn('[fog-sync] fog state not written:', (err as { code?: string })?.code ?? err);
    }
  }

  // 0.8.353 (V-SIGHT-SEAT2): the DM's brush as a delta every player folds into their own trail (`seatSight.ts`).
  let lastSeatBrush: SeatBrush | null = null;
  function noteSeatBrush(brush: SeatBrush | null | undefined): void {
    if (!brush || typeof brush.runId !== 'string' || !Array.isArray(brush.ops)) return;
    lastSeatBrush = brush;
    opts?.onSeatBrush?.(brush);
  }
  /** The `seatBrush` field for one more brush action of this run (null when the brush is not a seat delta now). */
  function nextSeatBrush(op: { reveal?: Iterable<string>; hide?: Iterable<string> } | undefined): SeatBrush | null {
    const runId = opts?.brushRunId?.() ?? null;
    if (!op || !runId || !opts?.seatOwnsExplored?.()) return null;
    const reveal = op.reveal ? brushCells(op.reveal) : '';
    const hide = op.hide ? brushCells(op.hide) : '';
    if (!reveal && !hide) return null;
    lastSeatBrush = appendBrushOp(lastSeatBrush, runId, { reveal, hide }, Date.now());
    return lastSeatBrush;
  }

  // ── Recompute LoS from token positions ────────────────────

  // 0.8.353 (T-FOG): what the last shading pass was drawn from (the fog watchdog compares it with the view), and a
  // recompute a live stroke held back. A skipped recompute used to be dropped: every drag-end path calls recomputeLoS
  // itself, so nothing retried it — one path that cleared the stroke without that call would leave the shading on the
  // squares of before the stroke until something else moved. It is now retried the moment no stroke holds the fog.
  let lastPassInfo: FogPassInfo | null = null;
  /** 0.8.367 (lane N, 85114FjK): why the shading last ran — the run screen's Report line says it. */
  let passReason = 'the page asked';
  let heldSince: number | null = null;
  let heldTimer: ReturnType<typeof setTimeout> | null = null;
  function retryWhenReleased(): void {
    if (heldSince == null) heldSince = Date.now();
    if (heldTimer) return;
    heldTimer = setTimeout(function tick() {
      heldTimer = null;
      if (opts?.suspendLoS?.()) { heldTimer = setTimeout(tick, 300); return; }
      if (heldSince != null) recomputeLoS('a stroke let go');
    }, 300);
  }
  function notePass(info: Omit<FogPassInfo, 'at' | 'painted' | 'reason'>): void {
    heldSince = null;
    // 0.8.353 (T-FOG2): the very set this pass wrote — the watchdog tells a lit set some other writer put there.
    lastPassInfo = { at: Date.now(), ...info, painted: store.currentlyVisibleCells, reason: passReason };
  }

  function recomputeLoS(reason = 'the page asked'): void {
    passReason = reason;
    if (stopped) return; // 0.8.353 (T-FOG2): a table left behind never shades the next one
    // Check at execution time: door/mode changes and queued callbacks must
    // never consume preview positions, including during a subsequent drag.
    if (opts?.suspendLoS?.()) { retryWhenReleased(); return; }
    if (!losSystem) return;
    if (modeNow() !== 'lineOfSight') { heldSince = null; return; }

    const src = sourceNow();

    // 0.8.353 (T-FOG2, En8Z3glh): a delve with no engine view yet (Start before the first view, a reload, a resume). The
    // map's own raycaster lit squares behind walls from wherever the sprites stood, against whatever walls the page held,
    // and stamped them explored for good. Keep what was drawn, remember nothing; the view's arrival re-shades.
    if (src.kind === 'wait') return;

    // The engine's own sight, square by square, from the committed squares (a delve; a campaign table while the engine
    // runs it). The seeing tokens are the source's (`viewerIds`: a table seat's own creatures) or, without a list, every
    // party token with vision; a lit token lights its radius for everyone. 0.8.351 (V-SIGHT-SEAT, Phase C): one path for
    // the delve's engine-matched fog and a table's engine-run fog.
    if (src.kind === 'engine') {
      const ids = src.viewerIds;
      const sees = (t: MapToken): boolean => (ids ? ids.has(t.id) : t.isPlayerControlled && t.visionRange > 0);
      const viewers: SightViewer[] = store.tokens
        .filter(t => sees(t) || (t.lightRadius ?? 0) > 0)
        .filter(t => !opts?.concealed?.(t))
        .map(t => {
          const at = src.committed.get(t.id) ?? { x: t.x, y: t.y };
          return { id: t.id, x: at.x, y: at.y, size: CREATURE_SIZE_CELLS[t.size] ?? 1,
            radius: sees(t) ? Infinity : (t.lightRadius ?? 0),
            // 0.8.349 (U-ROUTE): the height the viewer stands at (a flyer sees over a low fog bank, as the engine judges).
            ...('altitude' in at && at.altitude ? { altitude: at.altitude } : {}) };
        });
      const terrainKey = fogTerrainKey(src.battlefield, src.zones);
      if (viewers.length === 0) {
        store.currentlyVisibleCells = new Set();
        store.fogDirty = true;
        notePass({ kind: 'none', settled: true, viewers: new Map(), terrainKey, visible: 0 });
        return;
      }
      // The centre lines now, the corner lines in slices between frames, then once more from the finished answer
      // (`engineSight.ts`): what is shaded only ever grows towards the engine's sight, except the squares a step ago's
      // shading held until they are asked — already seen, so stamping any of it explored is safe.
      const { visible, pending } = engineSightNow(src.battlefield, viewers, src.zones, src.targets);
      store.currentlyVisibleCells = visible;
      notePass({ kind: 'engine', settled: !pending, viewers: new Map(viewers.map(v => [v.id, `${v.x},${v.y}`])), terrainKey, visible: visible.size });
      losSystem.updateExplored(store.exploredCells, visible);
      store.fogDirty = true;
      if (pending) refineSight();
      else settleSight();
      return;
    }

    // The map's own line of sight. PC tokens see; ANY lit token (torch, sunrod, floating lantern token) illuminates for
    // everyone — light is public, walls still block it (token light sources). A run without a battlefield
    // still sees from the engine's committed squares; an ordinary campaign from the sprite, whose drop committed it.
    const committed = src.committed ?? null;
    const tokenVisions: TokenVision[] = store.tokens
      .filter(t => (t.isPlayerControlled && t.visionRange > 0) || (t.lightRadius ?? 0) > 0)
      .filter(t => !opts?.concealed?.(t))
      .map(t => {
        const at = committed?.get(t.id) ?? { x: t.x, y: t.y };
        return {
          id: t.id,
          // Convert grid cell to world-pixel center
          x: at.x * store.cellSize + store.cellSize / 2,
          y: at.y * store.cellSize + store.cellSize / 2,
          isPlayerControlled: t.isPlayerControlled,
          visionRange: Math.max(t.isPlayerControlled ? t.visionRange : 0, t.lightRadius ?? 0),
        };
      });

    if (tokenVisions.length === 0) {
      store.currentlyVisibleCells = new Set();
      store.fogDirty = true;
      notePass({ kind: 'none', settled: true, viewers: new Map(), terrainKey: '', visible: 0 });
      return;
    }

    // Compute visibility polygon union. Blocking terrain markers join the
    // wall list as opaque cell edges (a stone pillar blocks sight).
    const losWalls = [...store.walls, ...blockingTerrainWalls(store.terrainMarkers, store.cellSize)];
    const visible = losSystem.computeVisibility(tokenVisions, losWalls, store.doors);
    store.currentlyVisibleCells = visible;
    notePass({ kind: 'client', settled: true, terrainKey: '', visible: visible.size,
      viewers: new Map(tokenVisions.map(v => [v.id, `${Math.floor(v.x / store.cellSize)},${Math.floor(v.y / store.cellSize)}`])) });

    // Merge into explored
    losSystem.updateExplored(store.exploredCells, visible);

    store.fogDirty = true;
  }

  // ── Engine sight, finished between frames (delve) ─────────

  let refineTimer: ReturnType<typeof setTimeout> | null = null;
  let settledWaiters: Array<() => void> = [];
  function refineSight(): void {
    if (refineTimer) return;
    refineTimer = setTimeout(() => {
      refineTimer = null;
      // ~8 ms of corner lines per slice keeps a frame free between slices; the last slice re-shades from the answer.
      if (advanceEngineSight(8)) { refineSight(); return; }
      recomputeLoS(passReason); // the corner lines finish the pass the first reason started
      if (!refineTimer) settleSight(); // also when the recompute stood down (a drag in flight, fog mode changed)
    }, 0);
  }
  function settleSight(): void {
    const waiting = settledWaiters;
    settledWaiters = [];
    for (const done of waiting) done();
  }
  /** Resolves once the delve's shading is the engine's whole answer (no corner lines left to trace). */
  function whenSightSettled(): Promise<void> {
    if (!refineTimer) return Promise.resolve();
    return new Promise(resolve => { settledWaiters.push(resolve); });
  }

  // ── Watch token changes for LoS recompute ─────────────────

  /**
   * 0.8.353 (T-FOG2; En8Z3glh "I can see through walls", bUzuAMIr "lost sight of the ogre"): the watchers live in
   * this instance's own scope and die with `stopSync`. VttPage calls this after several awaits in onMounted, where Vue
   * has no component to tie a `watch` to — so every table a tab had left kept its fog watchers on the shared map store,
   * and on the next run they re-shaded from the OLD run's view (its battlefield, from the new hero's squares) and wrote
   * that into the new map's lit squares and explored trail: squares behind this map's walls lit and remembered, most of
   * a room going dark when the stale pass landed last. The reported run's trail holds exactly such a ghost of the player's previous delve.
   */
  /** Call this after setting up the watcher in VttPage. */
  function watchTokensForLoS(): void {
    if (stopped) return;
    watchScope.run(() => watchTokensForLoSNow());
  }
  function watchTokensForLoSNow(): void {
    watch(
      // lightRadius is in the key so toggling a torch recomputes LoS the
      // moment it's lit — not on the next move.
      () => store.tokens.map(t => `${t.id}:${t.x},${t.y}:${t.lightRadius ?? 0}`).join('|'),
      () => {
        if (modeNow() === 'lineOfSight') {
          recomputeLoS('a token moved');
        }
      },
    );
    // The engine's own squares. A delve's sight follows the COMMITTED move —
    // and when the engine walks a leg one square at a time, each step it
    // reports moves the view row and reveals from THAT square, never from
    // where the cursor was. The token watcher above fires too (the mirror
    // writes the same square into the store), but this one does not wait on
    // that mirror landing.
    watch(
      () => {
        const at = sourceNow().committed;
        // 0.8.351 (O-ROUTE-UX, OWED-1105 item 9): and the height each one stands at — a hero flying up over a low fog
        // bank changes no square (ChangeAltitude), and the shading kept the ground's answer until the next step.
        return at ? [...at].map(([id, p]) => `${id}:${p.x},${p.y}${p.altitude ? `^${p.altitude}` : ''}`).join('|') : '';
      },
      () => {
        if (modeNow() === 'lineOfSight') {
          recomputeLoS('the engine moved a creature');
        }
      },
    );
    // A delve's battlefield as the engine has it: a door the engine opened (or a wall it raised), or a cloud raised or
    // moved, re-shades at once.
    watch(
      () => {
        const src = sourceNow();
        if (src.kind !== 'engine') return '';
        const bf = src.battlefield;
        const zs = src.zones;
        // 0.8.351 (V-SIGHT-SEAT): and who sees for this seat — a hero joining or leaving the seat re-shades at once.
        const who = src.viewerIds ? [...src.viewerIds].sort().join(',') : '*';
        // 0.8.351 (O-ROUTE-UX): a cloud's band (how high it reaches) and the ground's heights change lines too.
        const elev = (bf as { elevation?: Record<string, number> }).elevation;
        const heights = elev ? Object.keys(elev).length : 0;
        return `${bf.width}x${bf.height}|${bf.blocked.length}|${bf.walls?.length ?? 0}|${bf.doors.map(d => `${d.id}:${d.state}`).join(',')}|${zs.map(z => `${z.cells.join(' ')}${z.band ? `@${z.band.low}-${z.band.high}` : ''}`).join(';')}|${heights}|${who}`;
      },
      () => {
        if (modeNow() === 'lineOfSight') {
          recomputeLoS('a door, wall or cloud changed');
        }
      },
    );
    watch(
      // Door states too: sight extends through a door the moment it opens —
      // not on the next move (the maintainer: "I can open the door but it doesn't
      // seem to connect to anything"). Covers local toggles AND remote
      // echoes, since both land in store.doors.
      () => store.doors.map(d => `${d.id}:${d.state}`).join('|'),
      () => {
        if (modeNow() === 'lineOfSight') {
          recomputeLoS('a door changed on the map');
        }
      },
    );
    // 0.8.351 (V-SIGHT-SEAT, Phase C): the mode this viewer shades with — an engine run starting at a table whose DM
    // fogs by hand shades by sight from that moment (and back at End), with no move needed first.
    watch(modeNow, (mode) => {
      if (mode === 'lineOfSight') recomputeLoS('the fog mode changed');
      store.fogDirty = true;
    });
  }

  // ── DM fog actions ────────────────────────────────────────

  /** DM reveals cells and pushes to Firestore. */
  async function revealCells(cells: Array<{ x: number; y: number }>): Promise<void> {
    for (const { x, y } of cells) {
      store.fogRevealed.add(`${x},${y}`);
    }
    store.fogDirty = true;
    await pushFogState({ reveal: cells.map(({ x, y }) => `${x},${y}`) });
  }

  /** DM hides cells and pushes to Firestore. */
  async function hideCells(cells: Array<{ x: number; y: number }>): Promise<void> {
    // lane V (cHJ1f77j): under the map's own line-of-sight fog "Hide squares" also forgets the party's explored trail
    // there, so the squares go dark until a hero sees them again (a table the engine runs keeps each seat's trail in
    // its own document, and the brush reaches it as a seat delta instead).
    const forgetExplored = modeNow() === 'lineOfSight' && !opts?.seatOwnsExplored?.();
    for (const { x, y } of cells) {
      store.fogRevealed.delete(`${x},${y}`);
      if (forgetExplored) store.exploredCells.delete(`${x},${y}`);
    }
    store.fogDirty = true;
    await pushFogState({ hide: cells.map(({ x, y }) => `${x},${y}`) });
  }

  /** DM reveals all cells. */
  async function revealAll(): Promise<void> {
    const newRevealed = new Set<string>();
    for (let y = 0; y < store.gridHeight; y++) {
      for (let x = 0; x < store.gridWidth; x++) {
        newRevealed.add(`${x},${y}`);
      }
    }
    store.fogRevealed = newRevealed;
    store.fogDirty = true;
    await pushFogState({ reveal: newRevealed });
  }

  /** DM hides all cells. */
  async function hideAll(): Promise<void> {
    store.fogRevealed = new Set();
    store.fogDirty = true;
    // 0.8.353 (V-SIGHT-SEAT2): during a table run, "hide all" takes every square out of every player's trail.
    const all: string[] = [];
    if (opts?.seatOwnsExplored?.() && opts?.brushRunId?.()) for (let y = 0; y < store.gridHeight; y++) for (let x = 0; x < store.gridWidth; x++) all.push(`${x},${y}`);
    await pushFogState(all.length ? { hide: all } : undefined);
  }

  /** DM toggles fog mode between manual and lineOfSight. */
  async function setFogMode(mode: 'manual' | 'lineOfSight'): Promise<void> {
    store.fogMode = mode;
    if (mode === 'lineOfSight') {
      recomputeLoS('the fog mode changed');
    }
    store.fogDirty = true;
    await pushFogState();
  }

  return {
    initLoS,
    startSync,
    stopSync,
    pushFogState,
    reapplyFogDoc, setMapId, restoreMapFog, placeTableFog, fogDocAnswer, waitingForFog,
    applyFogDoc,
    recomputeLoS,
    whenSightSettled,
    /** 0.8.353 (T-FOG): the last shading pass's inputs and size (null before the first). */
    lastPass: (): FogPassInfo | null => lastPassInfo,
    /** 0.8.353 (T-FOG): since when a stroke has held a recompute back (null = none waiting). */
    heldSince: (): number | null => heldSince,
    watchTokensForLoS,
    revealCells,
    hideCells,
    revealAll,
    hideAll,
    setFogMode,
  };
}
