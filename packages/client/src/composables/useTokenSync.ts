/**
 * useTokenSync — Real-time token sync via Firestore.
 *
 * Tokens live at /campaigns/{cid}/session/current/tokens/{tokenId}.
 * Each token is its own document so individual moves don't rewrite the whole map.
 *
 * - startSync(): subscribe to onSnapshot for all tokens
 * - pushTokenMove(): write position update to Firestore
 * - addToken(): DM creates a new token document
 * - removeToken(): DM deletes a token document
 * - pushTokenUpdate(): write arbitrary field updates (HP, conditions, hidden)
 * - stopSync(): unsubscribe all listeners
 */

import { ref } from 'vue';
import {
  collection, doc, setDoc, deleteDoc, onSnapshot, serverTimestamp, query, where,
  type Query, type QuerySnapshot,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { useMapEditorStore } from '../stores/mapEditor.js';
import type { MapToken } from '../engine/types.js';
import { tokenWriteAllowed, isPermissionDenied, type TokenWriteOp } from '../utils/vttPermissions.js';
import { cleanClocks } from '../utils/heroPublicState.js';
import { cleanRevealSteps } from '../utils/creatureView.js';

/**
 * 0.8.349 (lane C-PERM): who is writing, so a write the rules would refuse is not attempted. Without these the
 * composable writes whatever it is asked to (the map editor and older callers).
 */
export interface TokenSyncOptions {
  /** The viewer's uid. */
  uid?: () => string | null | undefined;
  /** The viewer runs the table (owner DM, or a 'dm'/'co-dm' member row) — every token write is theirs. */
  runsTable?: () => boolean;
  /** A write that did not happen: `role` = not attempted (this role cannot make it), `rules` = the rules refused it,
   *  `error` = anything else (offline, a missing document). The local store keeps the change either way. */
  onRefused?: (info: { op: TokenWriteOp; tokenId: string; reason: 'role' | 'rules' | 'error'; error?: unknown }) => void;
  /** 0.8.353 (T-TOUCH2): the square a snapshot of this token must land on regardless of the snapshot's x/y (a delve
   *  host's engine square), or null to take the snapshot as it is. */
  pinSquare?: (tokenId: string) => { x: number; y: number } | null;
  /** 0.8.363 (ItSEXW7T; utils/creatureView): the name and initials this viewer is shown for a token as it arrives (a
   *  player's screen: an unnamed creature's label or alias), or null to keep the token's own. Every surface that prints
   *  a token's name then prints the shown one. */
  viewToken?: (token: MapToken) => { name: string; initials: string } | null;
  /** 0.8.366 (1lD3s05x; utils/tokenMaps): the campaign map this tab shows tokens for (null = every token:
   *  no map up yet, the Map Builder, a delve). A token of another map is kept out of the store, on every seat. */
  viewMapId?: () => string | null;
  /** 0.8.366: the session's map — the map an older token document (no `mapId`) stands on. */
  sessionMapId?: () => string | null;
  /** 0.8.366: the map a token this tab creates is put on (the map in view). Null = the field is not written. */
  newTokenMapId?: () => string | null;
}

/** 0.8.363 (lane T1): how this tab listens to the token documents — the DM team's one full listener, or a player's
 *  two (shown tokens, and their own) — and the listeners themselves. */
export type TokenSyncMode = 'table' | 'player';
export type TokenListener = 'all' | 'shown' | 'own';

/** 0.8.366 (1lD3s05x): a token document that only a partial write made — every whole one carries a name
 *  (toFirestoreToken; of the partial writes only a rename sends one). Such a stub is what a merge leaves when it lands after its token was
 *  deleted. */
export function isStubDoc(data: Record<string, unknown>): boolean {
  return typeof data.name !== 'string';
}

/** Firestore-safe token data (no undefined values, serverTimestamp for updatedAt). */
function toFirestoreToken(token: MapToken): Record<string, unknown> {
  return {
    id: token.id,
    name: token.name,
    x: token.x,
    y: token.y,
    floor: token.floor ?? 0,
    size: token.size,
    imageUrl: token.imageUrl ?? null,
    color: token.color ?? 0,
    initials: token.initials ?? '',
    currentHp: token.currentHp ?? null,
    maxHp: token.maxHp ?? null,
    statusEffects: token.statusEffects ?? [],
    characterId: token.characterId ?? null,
    elevation: token.elevation ?? 0,
    altitude: token.altitude ?? 0,
    // 0.8.363 (lane T1): always a boolean — a player's listener asks for `hidden == false`, which a missing field fails.
    hidden: token.hidden === true,
    // 0.8.351 (V-PERM): the flag that says `hidden` came from the character being hidden (not the DM's own toggle).
    hiddenWithCharacter: token.hiddenWithCharacter ?? false,
    // 0.8.351 (V-PERM): a monster's / NPC's temporary hit points (0.8.347) were written but never carried in either
    // direction of this whitelist, so every other screen read none.
    tempHp: token.tempHp ?? 0,
    // 0.8.366: a map file's own token (placed in the Map Builder, or in an imported map) may lack these, and one undefined
    // value made the whole write throw ("Failed to load map" as the map went up).
    ownerId: token.ownerId ?? '',
    visionRange: token.visionRange ?? 0,
    isPlayerControlled: token.isPlayerControlled ?? false,
    locked: token.locked ?? false,
    // These four were silently STRIPPED on every remote snapshot before the
    // 2026-08-03 effects work — marks and allegiance never replicated.
    alignment: token.alignment ?? null,
    markedBy: token.markedBy ?? null,
    markSource: token.markSource ?? null,
    initiativeModifier: token.initiativeModifier ?? null,
    // Durable encounter grouping — dropped by this whitelist, so
    // groups never survived the Firestore round-trip (gate catch).
    encounterLabel: token.encounterLabel ?? null,
    activeConditions: token.activeConditions ?? [],
    ongoingDamage: token.ongoingDamage ?? [],
    monsterData: token.monsterData ?? null,
    gmNotes: token.gmNotes ?? null,
    trapData: token.trapData ?? null,
    lightRadius: token.lightRadius ?? null,
    usedPowers: token.usedPowers ?? {},
    miscDefense: token.miscDefense ?? null,
    // 0.8.353 (V-PERM-C, decision 8): a hero's public state (the wound word and its conditions) for the other players.
    heroState: token.heroState ?? null,
    // 0.8.363 (utils/creatureView): what the players are shown of a creature.
    reveal: cleanReveal(token.reveal),
    alias: token.alias ?? null,
    label: token.label ?? null,
    // 0.8.366 (1lD3s05x): the map the token stands on (absent outside a campaign table's per-map tokens).
    ...(token.mapId ? { mapId: token.mapId } : {}),
    // 0.8.367 (ohCi0atm): the encounter whose set-up placed it; (utils/strayTokens) a pre-0.8.366 token not yet reviewed.
    ...(token.fromEncounter ? { fromEncounter: token.fromEncounter } : {}),
    ...(typeof token.stray === 'boolean' ? { stray: token.stray } : {}),
    // 0.8.367 (lane S): a by-hand summon's summoner (the rules let its player create and remove it).
    ...(token.summonOf ? { summonOf: token.summonOf } : {}),
    updatedAt: serverTimestamp(),
  };
}

/** 0.8.353 (V-PERM-C): a token document's `heroState`, or null when absent or not the mirror's shape (explicit: upsertToken
 *  merges, so an absent key would keep a stale local one). */
function heroStateFromDoc(v: unknown): MapToken['heroState'] {
  if (!v || typeof v !== 'object') return null;
  const o = v as { wound?: unknown; conditions?: unknown };
  const wounds = ['healthy', 'bloodied', 'dying', 'stable', 'unconscious', 'dead'];
  if (typeof o.wound !== 'string' || !wounds.includes(o.wound)) return null;
  const conditions = Array.isArray(o.conditions) ? o.conditions.filter((c): c is string => typeof c === 'string') : [];
  // 0.8.363: each condition's clock, when the mirror carries one.
  const clocks = cleanClocks((v as { clocks?: unknown }).clocks, conditions);
  return { wound: o.wound as NonNullable<MapToken['heroState']>['wound'], conditions, ...(clocks ? { clocks } : {}) };
}

/** Convert Firestore document data back to a MapToken. */
function fromFirestoreToken(id: string, data: Record<string, unknown>): MapToken {
  return {
    id,
    name: (data.name as string) ?? '',
    x: (data.x as number) ?? 0,
    y: (data.y as number) ?? 0,
    floor: (data.floor as number) ?? 0,
    size: (data.size as MapToken['size']) ?? 'medium',
    imageUrl: (data.imageUrl as string) ?? undefined,
    color: (data.color as number) ?? 0xcc4444,
    initials: (data.initials as string) ?? '',
    currentHp: (data.currentHp as number) ?? undefined,
    maxHp: (data.maxHp as number) ?? undefined,
    statusEffects: (data.statusEffects as MapToken['statusEffects']) ?? [],
    characterId: (data.characterId as string) ?? undefined,
    elevation: (data.elevation as number) ?? 0,
    // 0.8.317: the delve engine's altitude reaches every seat's token badge, not just the host's.
    altitude: (data.altitude as number | undefined) ?? 0,
    hidden: (data.hidden as boolean) ?? false,
    // Explicit values: upsertToken merges, so an absent key would keep a stale local one.
    hiddenWithCharacter: data.hiddenWithCharacter === true,
    tempHp: typeof data.tempHp === 'number' ? data.tempHp : 0,
    ownerId: (data.ownerId as string) ?? '',
    visionRange: (data.visionRange as number) ?? 0,
    isPlayerControlled: (data.isPlayerControlled as boolean) ?? false,
    locked: (data.locked as boolean) ?? false,
    alignment: (data.alignment as MapToken['alignment']) ?? undefined,
    markedBy: (data.markedBy as string | null) ?? null,
    markSource: (data.markSource as string | null) ?? null,
    initiativeModifier: (data.initiativeModifier as number | undefined) ?? undefined,
    encounterLabel: (data.encounterLabel as string | undefined) ?? undefined,
    activeConditions: (data.activeConditions as MapToken['activeConditions']) ?? [],
    ongoingDamage: (data.ongoingDamage as MapToken['ongoingDamage']) ?? [],
    monsterData: (data.monsterData as string | null) ?? null,
    gmNotes: (data.gmNotes as string | null) ?? null,
    trapData: (data.trapData as string | null) ?? null,
    lightRadius: (data.lightRadius as number | null) ?? null,
    usedPowers: (data.usedPowers as Record<string, boolean>) ?? {},
    miscDefense: (data.miscDefense as MapToken['miscDefense']) ?? null,
    heroState: heroStateFromDoc(data.heroState),
    reveal: cleanReveal(data.reveal),
    alias: typeof data.alias === 'string' && data.alias.trim() ? data.alias.slice(0, 60) : null,
    label: typeof data.label === 'string' && data.label.trim() ? data.label.slice(0, 40) : null,
    mapId: typeof data.mapId === 'string' && data.mapId ? data.mapId : null,
    fromEncounter: typeof data.fromEncounter === 'string' && data.fromEncounter ? data.fromEncounter : null,
    stray: typeof data.stray === 'boolean' ? data.stray : null,
    updatedAtMs: typeof (data.updatedAt as { toMillis?: () => number } | null)?.toMillis === 'function' ? (data.updatedAt as { toMillis: () => number }).toMillis() : 0,
    // 0.8.366 (aU27VzgN): the creature's last turn of movement (a by-hand table writes it with the drop); checked where
    // it is read (VttPage lastMoveOf → utils/lastMove cleanLastMove), so this composable's harnesses need no new import.
    lastMove: data.lastMove && typeof data.lastMove === 'object' ? (data.lastMove as MapToken['lastMove']) : null,
    summonOf: typeof data.summonOf === 'string' && data.summonOf ? data.summonOf : null,
  };
}

const cleanReveal = cleanRevealSteps;

/** 0.8.366 (1lD3s05x): utils/tokenMaps.tokenOnMap, kept here so this composable's test harnesses need no new import
 *  (tests/unit/r366-m-maps.test.ts holds the two to the same answers). */
function tokenOnMap(token: { mapId?: string | null }, viewMapId: string | null, sessionMapId: string | null): boolean {
  if (!viewMapId) return true;
  const m = typeof token.mapId === 'string' && token.mapId ? token.mapId : (sessionMapId || null);
  return m == null || m === viewMapId;
}

export function useTokenSync(campaignId: string, opts: TokenSyncOptions = {}) {
  const store = useMapEditorStore();
  const unsubscribers: (() => void)[] = [];
  const isSyncing = ref(false);
  /** 0.8.365 (lane TB, qa8hyEIR): every listener of this mode has delivered the server's tokens (false while
   *  only this device's cached copy has come — a phone opened later or offline; the DM's screen does not work the fight
   *  from it). */
  const live = ref(false);
  const fromServer = new Map<TokenListener, boolean>();
  function noteSource(which: TokenListener, fromCache: boolean): void {
    fromServer.set(which, !fromCache);
    live.value = !!mode && listenersOf(mode).every(l => fromServer.get(l) === true);
  }
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let restarts = 0;
  // Each token's ownerId as the SERVER last sent it (the field firestore.rules reads), so a player's client can tell
  // its own token from the DM's before it writes. A token absent here has never come from the server.
  const remoteOwners = new Map<string, string | null>();

  // Tracks whether we should suppress the next snapshot echo
  // (when WE wrote a change, the onSnapshot fires back — we skip the store update)
  let suppressNextIds = new Set<string>();

  // 0.8.363 (ItSEXW7T; utils/creatureView): each token's name and initials as they arrived, so a change to what this
  // viewer is shown (the campaign's Show Monster Names) can be applied again without waiting for the token to change.
  const arrivedNames = new Map<string, { name: string; initials: string }>();
  function viewed(token: MapToken): MapToken {
    const v = opts.viewToken?.(token);
    return v ? { ...token, name: v.name, initials: v.initials } : token;
  }
  /** Apply what this viewer is shown again (a setting changed). Only the name and initials move. */
  function reviewNames(): void {
    for (const t of store.tokens) {
      const raw = arrivedNames.get(t.id);
      if (!raw) continue;
      const v = viewed({ ...t, name: raw.name, initials: raw.initials });
      if (v.name !== t.name || v.initials !== t.initials) store.upsertToken({ ...t, name: v.name, initials: v.initials });
    }
  }

  function tokensCollectionRef() {
    return collection(getDb(), 'campaigns', campaignId, 'session', 'current', 'tokens');
  }

  function tokenDocRef(tokenId: string) {
    return doc(getDb(), 'campaigns', campaignId, 'session', 'current', 'tokens', tokenId);
  }

  // 0.8.363 (lane T1): which listener holds each token. The DM team reads every token on one listener ('all'); a player
  // reads on two the rules can prove (`hidden == false` → 'shown', `ownerId == uid` → 'own'), so a token the DM has
  // hidden never reaches a player's browser (firestore.rules /tokens). A token leaves the store only when no listener
  // holds it: a player's own token the DM hides stays (the 'own' listener keeps it), and a hide drops anyone else's.
  const held = new Map<string, Set<TokenListener>>();
  /** 0.8.366 (1lD3s05x): each token document as the server last sent it, on every map this tab may read. */
  const serverTokens = new Map<string, MapToken>();
  /**
   * 0.8.366 (1lD3s05x, "enemies that had been marked as defeated and removed" came back): tokens removed from the table —
   * deleted by this tab, or gone from the DM's full list. Every write below is a merge, and a merge to a deleted document
   * creates it again: a write already on its way when the DM removed the creature (an engine-run fight's mirror queues
   * them; a player's drag; a condition tick) left a stub on the table that the DM's tab then filled (`hidden`, `mapId`)
   * and every seat showed. A removed token takes no more partial writes; a full write (add, undo) brings it back.
   */
  const removedIds = new Set<string>();
  function onViewMap(token: MapToken): boolean {
    if (!opts.viewMapId) return true;
    return tokenOnMap(token, opts.viewMapId(), opts.sessionMapId?.() ?? null);
  }
  /**
   * 0.8.366 (1lD3s05x): put the store's tokens in step with the map in view — the server's tokens of that map, and none
   * of any other (a token placed here but not yet answered by the server stays). Call when the map in view changes.
   */
  function showViewMap(): void {
    const keep = new Set<string>();
    for (const raw of serverTokens.values()) {
      if (!onViewMap(raw)) continue;
      keep.add(raw.id);
      const token = { ...raw };
      const pin = opts.pinSquare?.(token.id) ?? null;
      if (pin) { token.x = pin.x; token.y = pin.y; }
      arrivedNames.set(token.id, { name: token.name, initials: token.initials });
      store.upsertToken(viewed(token));
    }
    for (const t of [...store.tokens]) {
      if (keep.has(t.id)) continue;
      // Never answered by the server: a token this tab has just placed on the map in view (its write is on the way).
      if (!serverTokens.has(t.id) && (!opts.viewMapId || t.mapId === opts.viewMapId())) continue;
      arrivedNames.delete(t.id);
      store.removeToken(t.id);
    }
  }
  /** 0.8.366: the server's tokens standing on one map (any listener of this tab), e.g. to count or clear them. */
  function tokensOnMapId(mapId: string): MapToken[] {
    const legacy = opts.sessionMapId?.() ?? null;
    return [...serverTokens.values()].filter(t => (t.mapId || legacy) === mapId);
  }
  /** lane F2: every token the server holds for this campaign (any map), less those removed here. */
  function allTokens(): MapToken[] {
    return [...serverTokens.values()].filter(t => !removedIds.has(t.id));
  }
  let mode: TokenSyncMode | null = null;
  /** Listeners of the current mode that have delivered their first snapshot (the prune after a mode change waits). */
  let firstSeen = new Set<TokenListener>();
  /** Token ids the store held from the server when the mode changed — any no listener of the new mode holds go. */
  let pruneAfterFirst: Set<string> | null = null;

  /** What this viewer listens with: everything for the DM team, the two provable queries for anyone else. */
  function wantedMode(): TokenSyncMode {
    return opts.runsTable?.() ? 'table' : 'player';
  }

  function listenersOf(m: TokenSyncMode): TokenListener[] {
    return m === 'table' ? ['all'] : ['shown', 'own'];
  }

  function onChanges(which: TokenListener, snapshot: QuerySnapshot): void {
    for (const change of snapshot.docChanges()) {
      const tokenId = change.doc.id;
      const holders = held.get(tokenId) ?? new Set<TokenListener>();
      if (change.type === 'removed') holders.delete(which); else holders.add(which);
      if (holders.size) held.set(tokenId, holders); else held.delete(tokenId);
      const gone = change.type === 'removed' && holders.size === 0;

      if (gone) remoteOwners.delete(tokenId);
      else if (change.type !== 'removed') remoteOwners.set(tokenId, ((change.doc.data() as { ownerId?: unknown }).ownerId as string | undefined) ?? null);

      const data = change.doc.data() as Record<string, unknown>;
      // 0.8.366 (1lD3s05x): a token removed from the table that comes back as a stub — a partial write (another seat's,
      // another tab's) that landed after the delete. Not a creature: the DM's tab deletes it again, and no seat shows it.
      if (change.type !== 'removed' && removedIds.has(tokenId) && isStubDoc(data)) {
        if (which === 'all') void guarded('delete', tokenId, () => deleteDoc(tokenDocRef(tokenId)));
        serverTokens.delete(tokenId);
        suppressNextIds.delete(tokenId);
        arrivedNames.delete(tokenId);
        if (store.tokens.some(t => t.id === tokenId)) store.removeToken(tokenId);
        continue;
      }
      if (change.type !== 'removed') removedIds.delete(tokenId);
      else if (gone && which === 'all') removedIds.add(tokenId);
      // 0.8.366 (1lD3s05x): every token the server holds for this tab, on any map — the store holds only the map in view.
      if (change.type !== 'removed') serverTokens.set(tokenId, fromFirestoreToken(tokenId, data));
      else if (gone) serverTokens.delete(tokenId);

      // Skip echoes from our own writes (the first listener to bring one back takes the mark).
      if (change.type !== 'removed' && suppressNextIds.has(tokenId)) {
        suppressNextIds.delete(tokenId);
        continue;
      }

      if (change.type === 'added' || change.type === 'modified') {
        // The DM's tab fills a missing `hidden` (a document older than this rule, or one a merge wrote): a player's
        // `hidden == false` listener does not match a document without the field, so the token would vanish for them.
        if (which === 'all' && typeof data.hidden !== 'boolean') {
          void guarded('update', tokenId, () => setDoc(tokenDocRef(tokenId), { hidden: data.hidden === true }, { merge: true }));
        }
        // 0.8.366 (1lD3s05x): …and a missing `mapId` — an older document stands on the session's map.
        const legacyMap = opts.sessionMapId?.() ?? null;
        if (which === 'all' && opts.viewMapId && legacyMap && !(typeof data.mapId === 'string' && data.mapId)) {
          // 0.8.367 (utils/strayTokens): marked, so the DM can review where each such token belongs.
          void guarded('update', tokenId, () => setDoc(tokenDocRef(tokenId), { mapId: legacyMap, stray: true }, { merge: true }));
        }
        const token = fromFirestoreToken(tokenId, data);
        if (!onViewMap(token)) {
          // A token of another map: not on this screen (it may have been moved off this map's list by a write).
          arrivedNames.delete(tokenId);
          if (store.tokens.some(t => t.id === tokenId)) store.removeToken(tokenId);
          continue;
        }
        // 0.8.353 (T-TOUCH2): a late echo of an earlier walk must not move a token the host's engine places.
        const pin = opts.pinSquare?.(tokenId) ?? null;
        if (pin) { token.x = pin.x; token.y = pin.y; }
        arrivedNames.set(tokenId, { name: token.name, initials: token.initials });
        store.upsertToken(viewed(token));
      } else if (gone) {
        suppressNextIds.delete(tokenId);
        arrivedNames.delete(tokenId);
        store.removeToken(tokenId);
      }
    }
    if (!firstSeen.has(which)) {
      firstSeen.add(which);
      if (pruneAfterFirst && mode && listenersOf(mode).every(l => firstSeen.has(l))) {
        for (const id of pruneAfterFirst) {
          if (held.has(id)) continue;
          remoteOwners.delete(id);
          arrivedNames.delete(id);
          store.removeToken(id);
        }
        pruneAfterFirst = null;
      }
    }
  }

  function listen(m: TokenSyncMode): void {
    mode = m;
    firstSeen = new Set();
    fromServer.clear();
    live.value = false;
    const uid = opts.uid?.() ?? null;
    const queries: Array<[TokenListener, Query]> = m === 'table'
      ? [['all', tokensCollectionRef()]]
      : [
          ['shown', query(tokensCollectionRef(), where('hidden', '==', false))],
          ...(uid ? [['own', query(tokensCollectionRef(), where('ownerId', '==', uid))] as [TokenListener, Query]] : []),
        ];
    if (m === 'player' && !uid) { firstSeen.add('own'); fromServer.set('own', true); }
    for (const [which, q] of queries) {
      // includeMetadataChanges: the move from the cached copy to the server's is heard even when nothing changed
      // (`docChanges()` still lists only real changes, so the store sees no extra writes).
      unsubscribers.push(onSnapshot(q, { includeMetadataChanges: true }, (snap) => { onChanges(which, snap); noteSource(which, snap.metadata.fromCache); restarts = 0; }, (err) => {
        const code = (err as { code?: string })?.code ?? err;
        // A tab that thought it ran the table but the rules say otherwise (a role taken away mid-session): listen as a
        // player instead of showing no tokens at all.
        if (which === 'all' && isPermissionDenied(err) && mode === 'table') {
          console.warn('[token-sync] the full token list was refused — listening as a player');
          relisten('player');
          return;
        }
        console.warn(`[token-sync] token listener (${which}) ended:`, code);
        // 0.8.365 (lane TB): the SDK never restarts a listener that ended — the map froze where it was until a reload.
        // Listen again the way this tab should, backing off.
        noteSource(which, true);
        if (restartTimer || restarts >= 6 || !isSyncing.value) return;
        restarts += 1;
        restartTimer = setTimeout(() => { restartTimer = null; if (isSyncing.value) relisten(wantedMode()); }, Math.min(30_000, 1500 * 2 ** restarts));
      }));
    }
  }

  function relisten(m: TokenSyncMode): void {
    unsubscribers.forEach(u => u());
    unsubscribers.length = 0;
    pruneAfterFirst = new Set(arrivedNames.keys());
    held.clear();
    serverTokens.clear();
    listen(m);
  }

  /**
   * Start listening to Firestore token changes.
   * On initial load, replaces all store tokens with Firestore state.
   * After that, applies incremental changes.
   */
  function startSync(): void {
    if (isSyncing.value) return;
    isSyncing.value = true;
    listen(wantedMode());
  }

  /** 0.8.363 (lane T1): the viewer's role changed (it loaded late, or the DM promoted or demoted them): listen the way
   *  the new role may. Tokens the new role may not read leave the store once the new listeners have answered. */
  function syncRoleChanged(): void {
    if (!isSyncing.value) return;
    const want = wantedMode();
    if (want !== mode) relisten(want);
  }

  /** May this client make this write? (No options = the old behaviour: always try.) */
  function mayWrite(op: TokenWriteOp, tokenId: string, summon?: { ownerId: string | null | undefined } | null): boolean {
    if (!opts.uid && !opts.runsTable) return true;
    return tokenWriteAllowed(op, {
      runsTable: opts.runsTable?.() ?? false,
      uid: opts.uid?.() ?? null,
      remote: remoteOwners.has(tokenId) ? { ownerId: remoteOwners.get(tokenId) } : null,
      ...(summon ? { summon } : {}),
    });
  }

  /**
   * Run one token write: skipped when the role cannot make it, and NEVER rejected — every caller of these four writes
   * fires and forgets (`void tokenSync.pushTokenUpdate(…)`, useTokenEffects' deps), so a refused write used to surface
   * as an unhandled "Missing or insufficient permissions" on the players' side. Resolves true when the write landed.
   */
  async function guarded(op: TokenWriteOp, tokenId: string, write: () => Promise<void>, summon?: { ownerId: string | null | undefined } | null): Promise<boolean> {
    if (!mayWrite(op, tokenId, summon)) {
      opts.onRefused?.({ op, tokenId, reason: 'role' });
      return false;
    }
    suppressNextIds.add(tokenId);
    try {
      await write();
      return true;
    } catch (error) {
      // The echo we were waiting for will not come — let the server's own snapshot through.
      suppressNextIds.delete(tokenId);
      if (opts.onRefused) opts.onRefused({ op, tokenId, reason: isPermissionDenied(error) ? 'rules' : 'error', error });
      else console.warn(`[token-sync] ${op} ${tokenId} failed:`, error);
      return false;
    }
  }

  /**
   * Push a token position update to Firestore.
   * Called after a drag-and-drop completes.
   */
  async function pushTokenMove(tokenId: string, x: number, y: number, lastMove?: MapToken['lastMove']): Promise<boolean> {
    if (removedIds.has(tokenId)) return false;
    // 0.8.366 (aU27VzgN): a by-hand drop writes the creature's turn of movement in the same write as its square.
    const body: Record<string, unknown> = { x, y, updatedAt: serverTimestamp() };
    if (lastMove !== undefined) body.lastMove = lastMove;
    return guarded('update', tokenId,
      () => setDoc(tokenDocRef(tokenId), body, { merge: true }));
  }

  /**
   * Push arbitrary token field updates (HP, conditions, hidden, etc.).
   */
  async function pushTokenUpdate(tokenId: string, updates: Partial<MapToken>): Promise<boolean> {
    if (removedIds.has(tokenId)) return false;
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(updates)) {
      clean[k] = v ?? null; // Convert undefined → null for Firestore
    }
    clean.updatedAt = serverTimestamp();
    return guarded('update', tokenId, () => setDoc(tokenDocRef(tokenId), clean, { merge: true }));
  }

  /**
   * DM adds a new token to the session (creates Firestore document).
   */
  async function addToken(token: MapToken): Promise<boolean> {
    // 0.8.366 (1lD3s05x): a new token stands on the map in view (the store's copy says so too).
    if (!token.mapId) { const m = opts.newTokenMapId?.() ?? null; if (m) token.mapId = m; }
    removedIds.delete(token.id);
    return guarded('create', token.id, () => setDoc(tokenDocRef(token.id), toFirestoreToken(token)), token.summonOf ? { ownerId: token.ownerId } : null);
  }

  /**
   * DM removes a token from the session (deletes Firestore document).
   */
  async function removeToken(tokenId: string): Promise<boolean> {
    // 0.8.367 (lane S): a by-hand summon's own player may remove it (firestore.rules).
    const had = store.tokens.find(t => t.id === tokenId);
    const summon = had?.summonOf ? { ownerId: had.ownerId } : null;
    store.removeToken(tokenId);
    if (mayWrite('delete', tokenId, summon)) removedIds.add(tokenId);
    const ok = await guarded('delete', tokenId, () => deleteDoc(tokenDocRef(tokenId)), summon);
    if (!ok) removedIds.delete(tokenId);
    return ok;
  }

  /**
   * Write these tokens to Firestore as new documents (a map's own tokens put on the table the first time it goes up;
   * the delve's spawns). Default: every token in the store.
   * 0.8.366 (1lD3s05x): this said "Clears existing tokens first" from the first commit (2a1832561) and never did — at a
   * campaign table the last map's documents stayed and came back on the next open. It clears nothing still: tokens now
   * name their map, and the table shows one map's.
   */
  async function syncAllTokensToFirestore(tokens: MapToken[] = store.tokens): Promise<void> {
    const promises = tokens.map(t => {
      if (!t.mapId) { const m = opts.newTokenMapId?.() ?? null; if (m) t.mapId = m; }
      removedIds.delete(t.id);
      suppressNextIds.add(t.id);
      return setDoc(tokenDocRef(t.id), toFirestoreToken(t));
    });
    await Promise.all(promises);
  }

  /**
   * 0.8.366: move one token to another map (the party following the table): the same document — its id, hit points and
   * conditions — with `mapId` and the patch (its square there) written on it. The store follows the map in view.
   */
  async function moveTokenToMap(tokenId: string, mapId: string, patch: Partial<MapToken> = {}): Promise<boolean> {
    if (removedIds.has(tokenId)) return false;
    const src = serverTokens.get(tokenId) ?? store.tokens.find(t => t.id === tokenId);
    if (!src) return false;
    const next: MapToken = { ...src, ...patch, mapId };
    serverTokens.set(tokenId, next);
    if (onViewMap(next)) { arrivedNames.set(tokenId, { name: next.name, initials: next.initials }); store.upsertToken(viewed({ ...next })); }
    else if (store.tokens.some(t => t.id === tokenId)) store.removeToken(tokenId);
    return pushTokenUpdate(tokenId, { ...patch, mapId });
  }

  /** 0.8.366 (1lD3s05x): write `mapId` on every older token document (no field) this tab holds — the DM's tab, before
   *  the session's map changes, so they stay on the map they were on. Resolves to how many were written. */
  async function claimUnmappedTokens(mapId: string): Promise<number> {
    const unmapped = [...serverTokens.values()].filter(t => !t.mapId && !removedIds.has(t.id));
    await Promise.all(unmapped.map(t => {
      t.mapId = mapId;
      t.stray = true;
      const local = store.tokens.find(s => s.id === t.id);
      if (local) { local.mapId = mapId; local.stray = true; }
      // 0.8.367 (utils/strayTokens): `stray` says the map was given here, not chosen — the DM reviews these once.
      return guarded('update', t.id, () => setDoc(tokenDocRef(t.id), { mapId, stray: true }, { merge: true }));
    }));
    return unmapped.length;
  }

  /**
   * Stop all Firestore listeners.
   */
  function stopSync(): void {
    unsubscribers.forEach(u => u());
    unsubscribers.length = 0;
    isSyncing.value = false;
    live.value = false;
    fromServer.clear();
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
    suppressNextIds.clear();
    remoteOwners.clear();
    arrivedNames.clear();
    held.clear();
    serverTokens.clear();
    removedIds.clear();
    mode = null;
    pruneAfterFirst = null;
  }

  return {
    isSyncing,
    live,
    reviewNames,
    startSync,
    stopSync,
    syncRoleChanged,
    /** 0.8.363 (lane T1): how this tab is listening (null = not listening). */
    syncMode: () => mode,
    pushTokenMove,
    pushTokenUpdate,
    addToken,
    removeToken,
    syncAllTokensToFirestore,
    /** 0.8.366 (1lD3s05x): the map in view changed — the store now holds that map's tokens and no other's. */
    showViewMap,
    tokensOnMapId,
    allTokens,
    claimUnmappedTokens,
    moveTokenToMap,
    mayWrite,
    /** 0.8.363: the token has come from the server (a merge-write to one that has not would create a stub document). */
    isRemote: (tokenId: string) => remoteOwners.has(tokenId),
  };
}
