/**
 * 0.8.363 (f2hg2QAF, leD8SvPg): the table's one-shot prompts this player has dismissed or answered, kept in
 * `campaigns/{id}/promptsSeen/{uid}` (across devices) and in this browser (for the first paint and offline). Until the
 * document has answered (`ready`), a prompt is held back rather than shown and then taken away.
 *
 * The DM team reads every player's document (`watchAnswers`): the answers to a roll request — who rolled what — are
 * shown to the DM as they land. The pure parts live in utils/rememberedPrompts.ts.
 */
import { ref, type Ref } from 'vue';
import { collection, doc, FieldPath, onSnapshot, setDoc, serverTimestamp, type Unsubscribe } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { mergeSeen, rememberId, SEEN_CAP, type RollAnswer, type SeenMap } from '../utils/rememberedPrompts.js';

export function useRememberedPrompts(campaignId: string, uid: () => string | null | undefined) {
  const seen: Ref<SeenMap> = ref({});
  const ready = ref(false);
  let unsub: Unsubscribe | null = null;
  let startedFor: string | null = null;

  const localKey = (u: string) => `h4e-prompts-seen:${campaignId}:${u}`;
  function readLocal(u: string): SeenMap {
    try { return JSON.parse(localStorage.getItem(localKey(u)) ?? '{}') as SeenMap; } catch { return {}; }
  }
  function writeLocal(u: string, m: SeenMap): void {
    try { localStorage.setItem(localKey(u), JSON.stringify(m)); } catch { /* private mode: the server copy only */ }
  }
  const docRef = (u: string) => doc(getDb(), 'campaigns', campaignId, 'promptsSeen', u);

  /** Follow this player's document (call again when the signed-in user is known or changes). */
  function start(): void {
    const u = uid();
    if (!campaignId || !u || startedFor === u) return;
    stop();
    startedFor = u;
    seen.value = readLocal(u);
    unsub = onSnapshot(docRef(u), (snap) => {
      const server = (snap.exists() ? (snap.data() as { seen?: SeenMap }).seen : null) ?? {};
      seen.value = mergeSeen(seen.value, server);
      writeLocal(u, seen.value);
      ready.value = true;
    }, () => { ready.value = true; /* refused or offline: this browser's copy stands */ });
  }
  function stop(): void {
    unsub?.(); unsub = null; startedFor = null; ready.value = false;
  }

  function has(key: string): boolean {
    return key in seen.value;
  }

  /** Remember a prompt dealt with — here at once, on the server for the player's other devices. */
  async function remember(key: string, extra: Record<string, unknown> = {}): Promise<void> {
    const u = uid();
    if (!u) return;
    const before = Object.keys(seen.value).length;
    seen.value = rememberId(seen.value, key, Date.now());
    writeLocal(u, seen.value);
    try {
      // Past the cap the whole map is written (the oldest dropped); otherwise only this key merges in. Any `extra` field
      // (a roll answer) replaces what was there: the DM reads the answer to the request on the table now.
      const pruned = before >= SEEN_CAP;
      await setDoc(docRef(u), {
        seen: pruned ? seen.value : { [key]: seen.value[key] },
        ...extra,
        updatedAt: serverTimestamp(),
      }, { mergeFields: [pruned ? 'seen' : new FieldPath('seen', key), ...Object.keys(extra), 'updatedAt'] });
    } catch (err) {
      console.warn('[prompts] not remembered on the server:', (err as { code?: string })?.code ?? err);
    }
  }

  /** A roll request answered: remembered, and the answer left where the DM reads it. */
  function answer(key: string, requestId: string, a: RollAnswer): Promise<void> {
    return remember(key, { answers: { [requestId]: a } });
  }

  return { seen, ready, start, stop, has, remember, answer };
}

/** The DM team: every player's answers, live (the DM's banner for a roll request). */
export function watchPromptAnswers(
  campaignId: string,
  cb: (docs: Array<{ uid: string; answers?: Record<string, RollAnswer> | null }>) => void,
): Unsubscribe {
  return onSnapshot(collection(getDb(), 'campaigns', campaignId, 'promptsSeen'), (snap) => {
    cb(snap.docs.map(d => ({ uid: d.id, answers: (d.data() as { answers?: Record<string, RollAnswer> }).answers ?? null })));
  }, (err) => console.warn('[prompts] answers watch ended:', (err as { code?: string })?.code ?? err));
}
