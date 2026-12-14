/**
 * 0.8.363 (lane V1): the conditions a character's token carries at its campaign tables, live, for the sheet
 * (utils/tableTokenConditions.ts says why). Reads the character's `campaignIds`, then each table's tokens for this
 * character with queries the rules can prove: the member's own tokens (ownerId) and the shown ones (hidden == false).
 * Read only; a read the rules refuse (not a member) shows nothing.
 * 0.8.366 (1lD3s05x): a token belongs to one of the campaign's maps, and a hero can have one on a map the table has left
 * (or on one the DM is setting up). Only the token on the map the table is on (the session's map) counts.
 */
import { ref, watch, onBeforeUnmount, type Ref } from 'vue';
import { collection, doc, getDoc, onSnapshot, query, where, type Unsubscribe } from 'firebase/firestore';
import { getDb, useFirebaseAuth } from '../firebase.js';
import type { TableTokenLike } from '../utils/tableTokenConditions.js';
import { tokenMapOf } from '../utils/tokenMaps.js';

const MAX_TABLES = 3;

export function useTableTokenConditions(charId: Ref<string | null | undefined>) {
  const tokens = ref<TableTokenLike[]>([]);
  const { currentUser } = useFirebaseAuth();
  let unsubs: Unsubscribe[] = [];
  const stop = () => { for (const u of unsubs) u(); unsubs = []; };

  watch([() => charId.value ?? null, () => currentUser.value?.uid ?? null], async ([id, uid]) => {
    stop();
    tokens.value = [];
    if (!id || !uid) return;
    let campaignIds: string[] = [];
    try {
      const snap = await getDoc(doc(getDb(), 'characters', id));
      const ids = snap.data()?.campaignIds;
      campaignIds = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string').slice(0, MAX_TABLES) : [];
    } catch { return; }
    if (charId.value !== id) return;
    const byKey = new Map<string, TableTokenLike & { cid: string; mapId: string | null }>();
    const sessionMap = new Map<string, string | null>();
    const publish = () => {
      tokens.value = [...byKey.values()]
        .filter(t => { const at = sessionMap.get(t.cid) ?? null; return !at || tokenMapOf(t, at) === at; })
        .map(({ cid: _c, mapId: _m, ...t }) => t);
    };
    for (const cid of campaignIds) {
      unsubs.push(onSnapshot(doc(getDb(), 'campaigns', cid, 'session', 'current'), (s) => {
        const m = s.data()?.mapId;
        sessionMap.set(cid, typeof m === 'string' && m ? m : null);
        publish();
      }, () => { /* not a member of that table */ }));
      const col = collection(getDb(), 'campaigns', cid, 'session', 'current', 'tokens');
      for (const [tag, q] of [
        ['own', query(col, where('characterId', '==', id), where('ownerId', '==', uid))],
        ['shown', query(col, where('characterId', '==', id), where('hidden', '==', false))],
      ] as const) {
        unsubs.push(onSnapshot(q, (s) => {
          for (const k of [...byKey.keys()]) if (k.startsWith(`${cid}/${tag}/`)) byKey.delete(k);
          for (const d of s.docs) {
            const data = d.data() as Omit<TableTokenLike, 'id'>;
            const mapId = (d.data() as { mapId?: unknown }).mapId;
            byKey.set(`${cid}/${tag}/${d.id}`, { id: d.id, name: data.name ?? null, activeConditions: data.activeConditions ?? [], cid, mapId: typeof mapId === 'string' && mapId ? mapId : null });
          }
          publish();
        }, () => { /* not a member of that table: nothing to show */ }));
      }
    }
  }, { immediate: true });

  onBeforeUnmount(stop);
  return { tokens };
}
