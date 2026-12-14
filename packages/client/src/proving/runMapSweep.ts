/**
 * 0.8.360 — a practice run's map goes when its run has gone.
 *
 * A Proving Grounds run and the character copies made for it delete themselves 14 days after they are made
 * (`expiresAt`, Firestore TTL — useProvingRun.ts). The run's MAP did not: it is saved among the host's own maps
 * (`users/<uid>/editorMaps`, tagged "Proving Grounds" by delve.ts) and nothing removed it, so every run a player
 * ever hosted left a map behind in their Load Map lists (which show the newest 100) and in My Content. The QA
 * account held 590 of them.
 *
 * Nothing on the server may delete a user's documents on a schedule here, so the owner's own browser does it, on
 * the Proving Grounds page, at most once a day and a page of maps at a time. A map is removed only when ALL of
 * these hold (`isLeftoverRunMap`):
 *   - it is the signed-in player's own map (the only collection this reads);
 *   - it carries the "Proving Grounds" tag AND still has the name its run gave it ("Proving Grounds — …",
 *     "Gauntlet …") — a map the player renamed to keep is theirs;
 *   - it was last written more than 15 days ago — past any run's 14 days;
 *   - no campaign or run the player belongs to still names it (`sharedMapIds`, `proving.mapId`).
 * If the list of campaigns cannot be read, nothing is deleted.
 */
import { collection, deleteDoc, doc, documentId, getDocs, limit, orderBy, query, startAfter, where } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { RUN_MAP_TAG, isLeftoverRunMap, type RunMapMeta } from './runMapLeftover.js';

export { RUN_MAP_TAG, isLeftoverRunMap } from './runMapLeftover.js';

const SWEEP_EVERY_MS = 24 * 60 * 60 * 1000;
const PAGE = 20;

interface SweepState { at: number; cursor: string | null }
const stateKey = (uid: string) => `h4e_run_map_sweep_${uid}`;
function readState(uid: string): SweepState {
  try {
    const s = JSON.parse(localStorage.getItem(stateKey(uid)) ?? 'null') as SweepState | null;
    if (s && typeof s.at === 'number') return { at: s.at, cursor: typeof s.cursor === 'string' ? s.cursor : null };
  } catch { /* unreadable: start over */ }
  return { at: 0, cursor: null };
}
function writeState(uid: string, s: SweepState): void {
  try { localStorage.setItem(stateKey(uid), JSON.stringify(s)); } catch { /* private mode: sweep again next visit */ }
}

export interface SweepResult { ran: boolean; looked: number; removed: number; kept: number }

/**
 * One page of the player's run maps: remove the leftovers, remember where the next visit continues.
 * `force` skips the once-a-day gate and `dryRun` deletes nothing (both for the QA probe).
 */
export async function sweepLeftoverRunMaps(uid: string, opts: { force?: boolean; dryRun?: boolean; now?: number } = {}): Promise<SweepResult> {
  const now = opts.now ?? Date.now();
  const state = readState(uid);
  const result: SweepResult = { ran: false, looked: 0, removed: 0, kept: 0 };
  if (!opts.force && now - state.at < SWEEP_EVERY_MS) return result;
  const db = getDb();

  // Every campaign and run this player belongs to, and the maps they still name. A failed read deletes nothing.
  const named = new Set<string>();
  const camps = await getDocs(query(collection(db, 'campaigns'), where('memberUids', 'array-contains', uid)));
  for (const d of camps.docs) {
    const c = d.data() as { sharedMapIds?: unknown; proving?: { mapId?: unknown } };
    if (Array.isArray(c.sharedMapIds)) for (const id of c.sharedMapIds) if (typeof id === 'string') named.add(id);
    if (typeof c.proving?.mapId === 'string') named.add(c.proving.mapId);
  }

  const maps = collection(db, 'users', uid, 'editorMaps');
  const tagged = where('meta.tags', 'array-contains', RUN_MAP_TAG);
  const page = await getDocs(state.cursor
    ? query(maps, tagged, orderBy(documentId()), startAfter(state.cursor), limit(PAGE))
    : query(maps, tagged, orderBy(documentId()), limit(PAGE)));
  result.ran = true;
  result.looked = page.size;
  for (const d of page.docs) {
    const meta = (d.data() as { meta?: RunMapMeta }).meta;
    if (!isLeftoverRunMap(d.id, meta, named, now)) { result.kept += 1; continue; }
    if (!opts.dryRun) await deleteDoc(doc(maps, d.id));
    result.removed += 1;
  }
  // A full page: the next visit goes on from its last map. A short one: the list is done, start over tomorrow.
  const cursor = page.size === PAGE ? page.docs[page.docs.length - 1].id : null;
  if (!opts.dryRun) writeState(uid, { at: cursor ? state.at : now, cursor });
  if (result.removed && !opts.dryRun) console.info(`[proving] removed ${result.removed} map${result.removed === 1 ? '' : 's'} left by practice runs that have ended`);
  return result;
}
