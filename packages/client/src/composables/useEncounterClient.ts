/**
 * useEncounterClient — what every seat sees and sends (§3.16/§3.17).
 *
 * One composable for every tab. When this tab holds the lease it reads
 * the host's state directly (solo is the common case: no round trip) and
 * commands execute locally; otherwise it subscribes to the party view and
 * the redacted feed the host publishes, and commands travel as intents
 * that the host validates and stamps.
 *
 * Both paths render the SAME spoiler-safe view: the host plays as a
 * player too, so its own UI reads `view(state, 'party')`, never the state.
 */

import { computed, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import {
  addDoc, collection, doc, getDocFromServer, onSnapshot, orderBy, query, serverTimestamp, where, type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import type {
  Command, Decision, EncounterEvent, Legality, PlayerView, ViewCombatant,
} from '@heroic4e/shared/combat/types.js';
import { view as engineView } from '@heroic4e/shared/combat/view.js';
import { previewSignatureForCommand, putPreview } from '../components/proving/partnerPreview.js';
import type { EncounterHost } from './useEncounterHost.js';

export interface EncounterClientDeps {
  campaignId: string;
  uid: () => string;
  clientId: () => string;
  /** The host composable when this tab is the host (may not hold the lease). */
  host?: EncounterHost | null;
  hasLease: () => boolean;
  /** True only when this tab's USER is the delve host (dmUid). Every tab builds
   *  a host composable, so a truthy host is not that: a partner's tab would
   *  claim the host's hero as its own (tester B, 2026-09-02). */
  hostSeat?: () => boolean;
  /** JAM6xcDQc3UFK9WYWYG0: a player may seat several heroes. The one this tab is acting as; absent or
   *  not mine, the first of my player characters (the solo default). */
  preferredId?: () => string | null;
  /** 0.8.351 (V-TABLE-A): windows this tab answers that the party view does not carry — at a campaign table, the
   *  pending decisions of the monsters the DM runs by hand (read from the host's own state). They join
   *  `decisionsForMe`, so the DM gets the same banner (use / decline / pick) a seat's hero gets. */
  extraDecisions?: () => Decision[];
  /** 0.8.363 (lane T1): a DM team's screen that is not the host (a co-DM, the DM's second device) at a campaign table —
   *  the published view names creatures as the players are shown them (utils/engineViewMask); this puts each
   *  creature's true name back by its id. Null = keep the view as published (a player, a delve). */
  trueNames?: () => ReadonlyMap<string, string> | null;
}

export interface SendResult { accepted: boolean; reasons: string[] }

/** 0.8.351 (V-TABLE-A): a creature a seat plays on its own turn that is not a hero — a monster ally the DM handed to
 *  that player (`player:<uid>` controller, no owning hero). A hero's companion (`ownerId`) is not one. */
export function isSeatCreature(c: Pick<ViewCombatant, 'kind' | 'ownerId'>): boolean {
  return c.kind === 'monster' && !c.ownerId;
}

export function useEncounterClient(deps: EncounterClientDeps) {
  const db = () => getDb();
  const remoteView: ShallowRef<PlayerView | null> = shallowRef(null);
  /** 0.8.353 (T-FOG): the state version of the view the listener last delivered (the doc's `v`); null = unknown. */
  let remoteVersion: number | null = null;
  const remoteActing: Ref<string | null> = ref(null);
  const remoteExtras: Ref<Record<string, unknown>> = ref({});
  const connected = ref(false);
  /** S10 (D6, iQ5o8OcYRDm51ssnXawp): what this tab knows about its link to the table. 'offline' = the last view
   *  snapshot came from the SDK's cache (the network is down or the Listen channel is failing, a user's tab); after
   *  OFFLINE_RESUBSCRIBE_MS of that the listeners are torn down and re-created, and a server read of the view
   *  doc is forced so a stale phase is never rendered as live for long. */
  const connection = ref<'live' | 'reconnecting' | 'offline'>('live');
  const OFFLINE_RESUBSCRIBE_MS = 8_000;
  let offlineSince: number | null = null;
  let offlineTimer: ReturnType<typeof setTimeout> | null = null;
  let viewUnsub: Unsubscribe | null = null;
  let feedUnsub: Unsubscribe | null = null;
  let hostFeedUnsub: (() => void) | null = null;
  let lastFeedTo = 0;
  let feedBaselineReady = false;
  let remoteEpoch = 0;
  const listeners = new Set<(events: EncounterEvent[], v: PlayerView) => void>();

  const local = computed(() => !!deps.host && deps.hasLease() && !!deps.host.state.value);

  /** The party view: local when we host, else the published one. */
  const view = computed<PlayerView | null>(() => {
    if (local.value && deps.host?.state.value) return engineView(deps.host.state.value, 'party');
    const remote = remoteView.value;
    // Old published views remain readable while the host resumes the run.
    return remote && remote.conjurations == null ? { ...remote, conjurations: [] } : remote;
  });

  const actingName = computed<string | null>(() => (local.value ? deps.host?.actingName.value ?? null : remoteActing.value));

  const myCombatants = computed<ViewCombatant[]>(() => {
    const v = view.value;
    if (!v) return [];
    const uid = deps.uid();
    const hostSeat = deps.hostSeat ? deps.hostSeat() : !!deps.host;
    // F-TABLE (0.8.348): at a campaign table the DM's monsters are 'host'-controlled too, but they are not the host's
    // SEAT — the DM plays them from the DM panel (`TableEnginePanel`). A delve never seats an enemy as 'host'.
    return v.combatants.filter(c => c.controller === `player:${uid}` || (hostSeat && c.controller === 'host' && c.side !== 'enemy'));
  });
  const myCombatantIds = computed(() => new Set(myCombatants.value.map(c => c.id)));
  const me = computed<ViewCombatant | null>(() => {
    const mine = myCombatants.value;
    const want = deps.preferredId?.() ?? null;
    // 0.8.351 (V-TABLE-A): a creature handed to this seat (a monster ally the DM gave the player — no owner) may be
    // the one the seat acts as, like a second hero; a hero's own companion still acts through its owner.
    return (want ? mine.find(c => c.id === want && (c.kind === 'pc' || isSeatCreature(c))) : undefined)
      ?? mine.find(c => c.kind === 'pc') ?? mine[0] ?? null;
  });
  const isMyTurn = computed(() => {
    const v = view.value;
    return !!v && (v.phase === 'combat' || v.phase === 'surprise') && !!v.turnId && myCombatantIds.value.has(v.turnId);
  });
  const decisionsForMe = computed<Decision[]>(() => {
    const mine = (view.value?.decisions ?? []).filter(d => myCombatantIds.value.has(d.forId));
    const extra = deps.extraDecisions?.() ?? [];
    if (!extra.length) return mine;
    const seen = new Set(mine.map(d => d.id));
    return [...mine, ...extra.filter(d => !seen.has(d.id))];
  });

  // ── Feed ───────────────────────────────────────────────────────────

  function emit(events: EncounterEvent[], v: PlayerView): void {
    // Anything the engine did invalidates every exact preview a seat is
    // holding: a step, a swing, a condition all move cover, CA and marks.
    invalidatePreviews();
    for (const cb of listeners) { try { cb(events, v); } catch (e) { console.warn('[engine-client] listener', e); } }
  }

  function onEvents(cb: (events: EncounterEvent[], v: PlayerView) => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  }

  let remoteAttempt = 0;
  let remoteRetry: ReturnType<typeof setTimeout> | null = null;
  /** A listener that dies (a token/rules race right after a reload shows
   *  as permission-denied) is re-created with backoff — onSnapshot errors
   *  are terminal. */
  function retryRemote(err: { code?: string } | undefined): void {
    connection.value = 'reconnecting';
    if (remoteRetry) return;
    // S10 (D6): the fifth failure used to be the last — a tab whose Listen channel kept failing (a user's) was left
    // deaf for good. The retries go on with a capped backoff instead; the banner says so the whole time.
    remoteAttempt += 1;
    console.warn('[engine-client] listener ended:', err?.code ?? err, `— retry ${remoteAttempt}`);
    remoteRetry = setTimeout(() => { remoteRetry = null; startRemote(); }, Math.min(15_000, 1500 * remoteAttempt));
  }

  /** S10 (D6): a view served from cache for too long → tear the listeners down, re-create them, and read the
   *  view doc from the server once so whatever is shown is the table's, not the cache's. */
  function noteFromCache(fromCache: boolean): void {
    if (!fromCache) {
      offlineSince = null;
      if (offlineTimer) { clearTimeout(offlineTimer); offlineTimer = null; }
      connection.value = 'live';
      return;
    }
    if (offlineSince == null) offlineSince = Date.now();
    connection.value = 'offline';
    if (!offlineTimer) {
      offlineTimer = setTimeout(() => {
        offlineTimer = null;
        if (connection.value !== 'offline') return;
        console.warn('[engine-client] view served from cache for', OFFLINE_RESUBSCRIBE_MS, 'ms — re-subscribing');
        connection.value = 'reconnecting';
        startRemote();
        void getDocFromServer(doc(db(), 'campaigns', deps.campaignId, 'engine', 'view')).then((snap) => {
          const data = snap.data() as { json?: string; v?: number } | undefined;
          // 0.8.353 (T-FOG): this read races the listener re-created above — a newer view that listener already
          // delivered is never replaced by this older answer (the fog, the tokens and the windows would step back).
          if (typeof data?.v === 'number' && remoteVersion != null && data.v < remoteVersion) return;
          if (data?.json) { try { remoteView.value = JSON.parse(data.json) as PlayerView; if (typeof data.v === 'number') remoteVersion = data.v; connection.value = 'live'; } catch { /* the listener will */ } }
        }).catch(() => { /* still offline: the next cached snapshot re-arms this */ });
      }, OFFLINE_RESUBSCRIBE_MS);
    }
  }

  function startRemote(): void {
    stopRemote();
    const epoch = remoteEpoch;
    viewUnsub = onSnapshot(doc(db(), 'campaigns', deps.campaignId, 'engine', 'view'), { includeMetadataChanges: true }, (snap) => {
      if (epoch !== remoteEpoch) return;
      connected.value = true;
      noteFromCache(snap.metadata.fromCache);
      if (!snap.exists()) { remoteView.value = null; return; }
      const data = snap.data() as { json?: string; v?: number; acting?: string | null; extras?: Record<string, unknown> };
      remoteActing.value = data.acting ?? null;
      remoteExtras.value = data.extras ?? {};
      if (!data.json) return;
      try {
        const parsed = JSON.parse(data.json) as PlayerView;
        const names = deps.trueNames?.() ?? null;
        remoteView.value = names && Array.isArray(parsed.combatants)
          ? { ...parsed, combatants: parsed.combatants.map(c => (names.has(c.id) ? { ...c, name: names.get(c.id)! } : c)) }
          : parsed;
        remoteVersion = typeof data.v === 'number' ? data.v : null;
      } catch (e) { console.warn('[engine-client] bad view json', e); }
      remoteAttempt = 0;
    }, (err) => { if (epoch === remoteEpoch) retryRemote(err); });
    const feedCol = collection(db(), 'campaigns', deps.campaignId, 'engine', 'feed', 'batches');
    feedUnsub = onSnapshot(query(feedCol, where('to', '>', lastFeedTo), orderBy('to')), { includeMetadataChanges: true }, (snap) => {
      if (epoch !== remoteEpoch) return;
      // Initial stored history is a baseline, not live animation. Wait for
      // the server snapshot so a partial cache cannot replay the remainder.
      const baseline = !feedBaselineReady;
      if (baseline && !snap.metadata.fromCache) feedBaselineReady = true;
      const batches: EncounterEvent[] = [];
      for (const change of snap.docChanges()) {
        if (change.type !== 'added') continue;
        const data = change.doc.data() as { from: number; to: number; json: string };
        if (data.to <= lastFeedTo) continue;
        try {
          const events = JSON.parse(data.json) as EncounterEvent[];
          batches.push(...events.filter(e => e.seq > lastFeedTo));
          lastFeedTo = Math.max(lastFeedTo, data.to);
        } catch (e) { console.warn('[engine-client] bad feed json', e); }
      }
      // The host already heard these from its own engine (onFeed): the
      // echo only advances the cursor, so a host that later loses the lease
      // picks the remote stream up from the right seq without replaying.
      if (baseline || local.value) return;
      if (batches.length && remoteView.value) emit(batches, remoteView.value);
      else if (batches.length) {
        // The view lands right after the feed: deliver on the next tick.
        setTimeout(() => { if (epoch === remoteEpoch && remoteView.value && !local.value) emit(batches, remoteView.value); }, 50);
      }
    }, (err) => { if (epoch === remoteEpoch) retryRemote(err); });
  }

  function stopRemote(): void {
    remoteEpoch += 1;
    viewUnsub?.(); viewUnsub = null;
    feedUnsub?.(); feedUnsub = null;
    if (remoteRetry) { clearTimeout(remoteRetry); remoteRetry = null; }
  }

  /** S10 (D6): drop and re-create the listeners now (the banner's "Reconnect" button, a probe). */
  function resubscribe(): void {
    remoteAttempt = 0;
    connection.value = 'reconnecting';
    startRemote();
  }

  function start(): void {
    if (deps.host) {
      hostFeedUnsub?.();
      hostFeedUnsub = deps.host.onFeed((events, v) => { if (local.value) emit(events, v); });
    }
    // Always subscribe remotely too: a host tab that loses the lease keeps
    // seeing the table, and the seats never had a local engine.
    startRemote();
  }

  function stop(): void {
    stopRemote();
    hostFeedUnsub?.(); hostFeedUnsub = null;
  }

  /** F-TABLE (0.8.348): a campaign table runs the engine more than once in the same `engine/*` docs. A seat that
   *  watched the last run holds a feed cursor past the next run's first events; forget it (call between stop and
   *  start). A delve runs once per campaign and never calls this. */
  function resetFeed(): void {
    lastFeedTo = 0;
    feedBaselineReady = false;
    remoteView.value = null;
    invalidatePreviews();
  }

  // ── Sending ────────────────────────────────────────────────────────

  // A host whose engine never (re)started — a resume that found no state
  // doc — still shows its buttons; dispatch throws "engine not running" and
  // the throw escaped a click handler (prod error, 2026-09-02). Refuse
  // with the same words the door log uses instead.
  const NOT_RUNNING = 'the delve is not running here — retreat and start a fresh run';
  async function send(cmd: Command): Promise<SendResult> {
    if (local.value && deps.host) {
      if (!deps.host.state.value) return { accepted: false, reasons: [NOT_RUNNING] };
      try {
        const res = await deps.host.dispatch(cmd);
        return { accepted: res.legality.legal, reasons: res.legality.reasons };
      } catch (e) {
        console.warn('[engine-client] host dispatch failed:', e);
        return { accepted: false, reasons: [e instanceof Error && /engine not running/.test(e.message) ? NOT_RUNNING : String(e).slice(0, 120)] };
      }
    }
    return sendIntent({ command: cmd });
  }

  async function hold(decisionId: string, held: boolean): Promise<SendResult> {
    if (local.value && deps.host) {
      if (!deps.host.state.value) return { accepted: false, reasons: [NOT_RUNNING] };
      deps.host.hold(decisionId, held);
      return { accepted: true, reasons: [] };
    }
    return sendIntent({ hold: { decisionId, held } });
  }

  /** The seat's own play preferences (the reaction window) travel to the host
   *  the same way commands do; the host reads its own directly. */
  async function sendPrefs(prefs: { reactionWindowMs: number }): Promise<SendResult> {
    if (local.value) return { accepted: true, reasons: [] };
    return sendIntent({ prefs });
  }

  async function sendIntent(body: {
    command?: Command;
    hold?: { decisionId: string; held: boolean };
    prefs?: { reactionWindowMs?: number };
  }): Promise<SendResult> {
    const col = collection(db(), 'campaigns', deps.campaignId, 'intents');
    const ref = await addDoc(col, { uid: deps.uid(), clientId: deps.clientId(), handled: false, ts: serverTimestamp(), ...body });
    return new Promise<SendResult>((resolve) => {
      let done = false;
      const finish = (r: SendResult) => { if (done) return; done = true; unsub(); clearTimeout(to); resolve(r); };
      const unsub = onSnapshot(ref, (snap) => {
        const d = snap.data() as { handled?: boolean; accepted?: boolean; reasons?: string[] } | undefined;
        if (d?.handled) finish({ accepted: !!d.accepted, reasons: d.reasons ?? [] });
      }, () => finish({ accepted: false, reasons: ['could not reach the host'] }));
      const to = setTimeout(() => finish({ accepted: false, reasons: ['the host did not answer — is the host still connected?'] }), 12_000);
    });
  }

  /** Exact legality (host with the lease) or null (a seat: the engine rules on the intent). */
  function proposeLocal(cmd: Command): Legality | null {
    if (local.value && deps.host) return deps.host.propose(cmd);
    return null;
  }

  // ── Exact previews for a seat (Session F) ──────────────────────────
  //
  // A seat has no engine, so it asks the host: a *preview intent* is a
  // read-only `propose()` the host runs on its own state and stamps back
  // as a redacted `Legality`. The panel keeps its range/side guess (and
  // says so) until the answer lands, so nothing ever waits on the network.

  const previews = ref<Map<string, Legality | null>>(new Map());
  const previewInFlight = new Set<string>();
  /** Bumped on every feed batch: answers from an older table are dropped,
   *  and a watcher on this asks again for what it still wants. */
  const previewEpoch = ref(0);

  function invalidatePreviews(): void {
    previewEpoch.value += 1;
    previewInFlight.clear();
    if (previews.value.size) previews.value = new Map();
  }

  function previewKey(cmd: Command): string | null {
    const v = view.value;
    return previewSignatureForCommand(cmd, v?.round ?? 0, v?.turnId ?? null);
  }

  /**
   * Ask the host to rule on a command without executing it. Resolves with
   * the host's `Legality` (enemy defenses already stripped), or null when
   * the host does not answer inside `timeoutMs` — the panel stays
   * approximate rather than showing an error.
   */
  async function previewRemote(cmd: Command, timeoutMs = 4000): Promise<Legality | null> {
    if (local.value && deps.host) return proposeLocal(cmd);
    let ref;
    try {
      const col = collection(db(), 'campaigns', deps.campaignId, 'intents');
      // Round-trip through JSON: Firestore rejects `undefined` fields, and a
      // Command built from optional view data is full of them.
      const preview = JSON.parse(JSON.stringify(cmd)) as Command;
      ref = await addDoc(col, { uid: deps.uid(), clientId: deps.clientId(), handled: false, ts: serverTimestamp(), preview });
    } catch (e) {
      console.warn('[engine-client] preview intent', e);
      return null;
    }
    return new Promise<Legality | null>((resolve) => {
      let done = false;
      const finish = (r: Legality | null) => { if (done) return; done = true; unsub(); clearTimeout(to); resolve(r); };
      const unsub = onSnapshot(ref, (snap) => {
        const d = snap.data() as { handled?: boolean; previewJson?: string } | undefined;
        if (!d?.handled) return;
        if (!d.previewJson) { finish(null); return; }
        try { finish(JSON.parse(d.previewJson) as Legality); } catch (e) { console.warn('[engine-client] bad preview json', e); finish(null); }
      }, () => finish(null));
      const to = setTimeout(() => finish(null), timeoutMs);
    });
  }

  /** Fire-and-forget: fill the cache for this command if it is not already
   *  asked or answered. Safe to call from a watcher on every change. */
  function requestPreview(cmd: Command): void {
    if (local.value) return;
    const key = previewKey(cmd);
    if (!key || previewInFlight.has(key) || previews.value.has(key)) return;
    const gen = previewEpoch.value;
    previewInFlight.add(key);
    void previewRemote(cmd).then((leg) => {
      previewInFlight.delete(key);
      if (gen !== previewEpoch.value) return; // the table moved on while we waited
      previews.value = putPreview(previews.value, key, leg);
    }).catch(() => { previewInFlight.delete(key); });
  }

  /**
   * The exact preview for a command: `undefined` while nobody has answered
   * (show the approximation), a `Legality` once the host has, `null` when
   * the host did not answer or refused.
   */
  function previewCached(cmd: Command): Legality | null | undefined {
    if (local.value && deps.host) return proposeLocal(cmd) ?? undefined;
    const key = previewKey(cmd);
    return key ? previews.value.get(key) : undefined;
  }

  return {
    view, actingName, connected, connection, resubscribe, local, remoteExtras,
    me, myCombatants, myCombatantIds, isMyTurn, decisionsForMe,
    onEvents, start, stop, resetFeed, send, hold, sendPrefs, propose: proposeLocal,
    previewRemote, requestPreview, previewCached, invalidatePreviews, previewEpoch,
  };
}

export type EncounterClient = ReturnType<typeof useEncounterClient>;
