/**
 * Update 2 (B1): the table's drawings, live for everyone at it.
 *
 * Each drawing is a document under the campaign's session (`campaigns/{id}/session/current/drawings/{drawingId}`),
 * tagged with the map and the floor it is on. Members read them; a member adds one as themselves (when the table
 * lets players draw — the session's `drawing` field, set by a DM); its maker or a DM removes it; nothing edits one
 * (firestore.rules). The model and its limits are utils/drawings.ts.
 *
 * A mark shows the moment it is made (the local list is written first); if the save is refused it is taken back and
 * the reason is said once.
 */
import { computed, ref, watch, onUnmounted } from 'vue';
import { collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { DRAW_LIMITS, drawingDoc, drawingFromDoc, hitsDrawing, mayDraw, mayErase, type Drawing } from '../utils/drawings.js';

export interface DrawingsDeps {
  uid: () => string | null;
  name: () => string;
  isDm: () => boolean;
  /** The map on the table (null = none) and the floor being looked at. */
  mapId: () => string | null;
  floor: () => number;
  /** The session's `drawing` field: 'dm' = only DMs draw; anything else = everyone. */
  policy: () => string | null | undefined;
  /** Drawing is offered at this table at all (never in a delve). */
  enabled: () => boolean;
  say: (message: string) => void;
}

export function useDrawings(campaignId: string, deps: DrawingsDeps) {
  /** Every drawing on the current map (all floors), oldest first. */
  const all = ref<Drawing[]>([]);
  /** Ids this screen has made and not yet seen back, so a snapshot that lags does not make them flicker away. */
  const pending = new Set<string>();
  /** This screen's own marks in the order made, for Undo. */
  const mine: string[] = [];
  let unsub: (() => void) | null = null;
  let warned = false;
  /** The table's drawings can be read here. False until the first answer, and after a refusal — the site's pages and
   *  its database rules are deployed separately, and a page that is ahead of the rules must not offer a tool whose
   *  every stroke would be refused. The Draw tool is shown only while this holds. */
  const available = ref(false);
  // A probe's seam, dev client only: with `h4e_drawings_local` set the marks stay on this screen and nothing is read
  // from or written to the session — so the tools and the ink can be exercised before the rule for `/drawings` is
  // live. A released build has no such switch.
  const localOnly = !!(import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
    && (() => { try { return localStorage.getItem('h4e_drawings_local') === '1'; } catch { return false; } })();

  const col = () => collection(getDb(), 'campaigns', campaignId, 'session', 'current', 'drawings');
  const onFloor = computed(() => { const f = deps.floor(); return all.value.filter(d => d.floor === f); });
  const canDraw = computed(() => available.value && deps.enabled() && !!deps.uid() && !!deps.mapId() && mayDraw(deps.isDm(), deps.policy()));
  const mineCount = computed(() => { const u = deps.uid(); return onFloor.value.filter(d => d.by === u).length; });

  function stop(): void { if (unsub) { unsub(); unsub = null; } }
  function start(mapId: string | null): void {
    stop();
    all.value = []; pending.clear(); mine.length = 0;
    available.value = localOnly && !!mapId && deps.enabled();
    if (!mapId || !deps.enabled() || localOnly) return;
    unsub = onSnapshot(query(col(), where('mapId', '==', mapId)), (snap) => {
      available.value = true;
      const fromServer: Array<Drawing & { at: number }> = [];
      snap.forEach((s) => {
        const data = s.data() as Record<string, unknown>;
        const d = drawingFromDoc(s.id, data);
        if (!d) return;
        const at = (data.at as { toMillis?: () => number } | null | undefined)?.toMillis?.() ?? Date.now();
        fromServer.push({ ...d, at });
        pending.delete(s.id);
      });
      fromServer.sort((a, b) => a.at - b.at);
      const seen = new Set(fromServer.map(d => d.id));
      // What this screen made and the server has not echoed yet stays on top.
      const waiting = all.value.filter(d => pending.has(d.id) && !seen.has(d.id));
      all.value = [...fromServer.map(({ at: _at, ...d }) => d), ...waiting];
    }, (err) => {
      // The SDK has already dropped a listener that errors: forget it, so nothing unsubscribes it a second time.
      unsub = null;
      available.value = false;
      if (!warned) { warned = true; console.warn('[drawings] the listener stopped:', err); }
    });
  }
  // One listener per map. The source is the map's id (or null while drawing is off) — a plain value, so the listener
  // is replaced only when that changes. (It was an array, a new one on every read: every change to the campaign's
  // document — a fight's lease is rewritten every few seconds — tore the listener down, emptied the marks and
  // listened again.)
  watch(() => (deps.enabled() ? deps.mapId() : null), (mapId) => start(mapId), { immediate: true });
  onUnmounted(stop);

  /** Add a finished mark. Returns false when it was not kept (and says why, once per reason). */
  async function add(d: Pick<Drawing, 'tool' | 'points' | 'color' | 'width' | 'text'>): Promise<boolean> {
    const uid = deps.uid(); const mapId = deps.mapId();
    if (!uid || !mapId || !canDraw.value) { deps.say(deps.policy() === 'dm' && !deps.isDm() ? 'The DM has drawing set to DMs only at this table.' : 'Drawing is not available here.'); return false; }
    if (all.value.length >= DRAW_LIMITS.maxPerMap) { deps.say(`This map already holds ${DRAW_LIMITS.maxPerMap} drawings — clear some first.`); return false; }
    const full: Omit<Drawing, 'id'> = { ...d, by: uid, byName: deps.name(), mapId, floor: deps.floor() };
    const body = drawingDoc(full);
    if (!body) return false;
    const id = crypto.randomUUID();
    pending.add(id); mine.push(id);
    all.value = [...all.value, { ...full, id, points: body.points as number[] }];
    if (localOnly) return true;
    try {
      await setDoc(doc(col(), id), { ...body, at: serverTimestamp() });
      return true;
    } catch (err) {
      pending.delete(id);
      all.value = all.value.filter(x => x.id !== id);
      const i = mine.indexOf(id); if (i >= 0) mine.splice(i, 1);
      console.warn('[drawings] a mark was not saved:', err);
      deps.say('That mark could not be saved, so it was taken off. If drawing is set to DMs only, ask the DM.');
      return false;
    }
  }

  async function removeIds(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const gone = new Set(ids);
    const before = all.value;
    all.value = before.filter(d => !gone.has(d.id));
    for (const id of ids) { pending.delete(id); const i = mine.indexOf(id); if (i >= 0) mine.splice(i, 1); }
    if (localOnly) return;
    try {
      if (ids.length === 1) await deleteDoc(doc(col(), ids[0]));
      else {
        // Firestore takes 500 writes a batch; a map holds 400 at most.
        const batch = writeBatch(getDb());
        for (const id of ids) batch.delete(doc(col(), id));
        await batch.commit();
      }
    } catch (err) {
      console.warn('[drawings] could not remove:', err);
      all.value = before;
      deps.say('Those marks could not be removed.');
    }
  }

  /** The eraser at a point (squares): every mark under it that this seat may remove. */
  function eraseAt(x: number, y: number, radius: number): void {
    const uid = deps.uid(); const dm = deps.isDm();
    const hit = onFloor.value.filter(d => mayErase(d, uid, dm) && hitsDrawing(d, x, y, radius)).map(d => d.id);
    if (hit.length) void removeIds(hit);
  }
  /** Take back this screen's most recent mark that is still there. */
  function undo(): void {
    for (let i = mine.length - 1; i >= 0; i--) {
      if (all.value.some(d => d.id === mine[i])) { void removeIds([mine[i]]); return; }
    }
    // Nothing made this visit: the newest of mine on this floor.
    const uid = deps.uid();
    const last = [...onFloor.value].reverse().find(d => d.by === uid);
    if (last) void removeIds([last.id]);
  }
  function clearMine(): void { const uid = deps.uid(); void removeIds(onFloor.value.filter(d => d.by === uid).map(d => d.id)); }
  /** A DM clears the floor being looked at. */
  function clearAll(): void { if (deps.isDm()) void removeIds(onFloor.value.map(d => d.id)); }

  return { all, onFloor, canDraw, available, mineCount, add, eraseAt, undo, clearMine, clearAll };
}
