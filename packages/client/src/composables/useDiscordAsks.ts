/**
 * 0.8.367 (lane X — bLaSAHwO): the DM's hosting tab asks a player on Discord when the fight waits on them.
 *
 * At a campaign table with no Turn Timer, a window opened for a player's hero in a fight the table runs waits for that
 * player (utils/tableAuthority `decisionsWait`), and until now a player who was not looking at the page stalled the
 * fight until the DM pressed "Answer for <hero>". With the DM's switch on (campaigns/{cid}/discord/public `askPlayers`,
 * written from the binding by the functions), this tab — the one running the fight, so the one that saw the window
 * open — writes one ask per such window:
 *
 *   campaigns/{cid}/discordAsks/{askId}   (firestore.rules: the DM team creates, reads and closes; the functions write
 *                                          `post`, the API writes `answer`; players never read or write one)
 *
 * from the PUBLISHED, masked party view (utils/discordAsk `buildAsk`), so the question says only what a player at the
 * table reads. The bot posts it (functions `discordOnAskWrite`); a press comes back as an intent this host takes like a
 * seat's (useEncounterHost: `discordAnswer`, `onIntentHandled`). When the window closes at the table the ask is closed,
 * and its message says so. The run's asks are deleted with its other documents (useTableEngine `clearTableEngineDocs`).
 *
 * A practice delve never asks (it keeps its clocks); a fight by hand has no engine windows to ask about.
 */
import { computed, ref, watch, type Ref } from 'vue';
import {
  collection, doc, getDoc, onSnapshot, query, runTransaction, serverTimestamp, updateDoc, where, type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import type { EncounterState, PlayerView } from '@heroic4e/shared/combat/types.js';
import { view as engineView } from '@heroic4e/shared/combat/view.js';
import type { IntentDoc } from './useEncounterHost.js';
import { askIdFor, askPanelLine, buildAsk, type AskDraft } from '../utils/discordAsk.js';

export interface DiscordAskDoc extends AskDraft {
  state: 'open' | 'answered' | 'closed';
  closedHow?: 'table' | 'ended';
  post?: { state?: string; channelId?: string; messageId?: string } | null;
  answer?: { uid?: string; discordId?: string; label?: string; index?: number; byDm?: boolean } | null;
  result?: { accepted: boolean; reason?: string | null } | null;
}

export interface DiscordAsksDeps {
  campaignId: string;
  uid: () => string;
  /** This tab runs a fight the table runs at a campaign table (never a delve) and the site's Discord link is live. */
  active: () => boolean;
  runId: () => string | null;
  /** The engine state this tab hosts. */
  state: () => EncounterState | null;
  /** The table's name mask for what is published to the other seats (useEncounterHost `partyMask`); null = none. */
  mask: () => (<T>(value: T) => T) | null;
}

const asksCol = (cid: string) => collection(getDb(), 'campaigns', cid, 'discordAsks');

/**
 * The pure decision of what to write: the asks to create (a player's window of a kind Discord can answer that has no
 * ask yet) and the asks to close (open ones whose window the engine no longer has).
 */
export function askPlan(r: {
  on: boolean; runId: string | null; state: Pick<EncounterState, 'pendingDecisions'> | null; view: PlayerView | null;
  asks: ReadonlyMap<string, Pick<DiscordAskDoc, 'state' | 'decisionId' | 'runId'>>; tried: ReadonlySet<string>;
}): { create: Array<{ id: string; draft: AskDraft }>; close: string[] } {
  const create: Array<{ id: string; draft: AskDraft }> = [];
  const close: string[] = [];
  if (!r.runId || !r.state) return { create, close };
  const open = new Set(r.state.pendingDecisions.map(d => d.id));
  if (r.on && r.view) {
    for (const d of r.view.decisions ?? []) {
      if (!open.has(d.id)) continue;
      const id = askIdFor(r.runId, d.id);
      if (r.asks.has(id) || r.tried.has(id)) continue;
      const draft = buildAsk(d, r.view, r.runId);
      if (draft) create.push({ id, draft });
    }
  }
  for (const [id, a] of r.asks) {
    if (a.runId === r.runId && a.state === 'open' && !open.has(a.decisionId)) close.push(id);
  }
  return { create, close };
}

export function useDiscordAsks(deps: DiscordAsksDeps) {
  const askOn = ref(false);
  const asks: Ref<Map<string, DiscordAskDoc>> = ref(new Map());
  const tried = new Set<string>();
  const closing = new Set<string>();
  let pubUnsub: Unsubscribe | null = null;
  let asksUnsub: Unsubscribe | null = null;
  let listeningRun: string | null = null;

  function stop(): void {
    pubUnsub?.(); pubUnsub = null;
    asksUnsub?.(); asksUnsub = null;
    listeningRun = null;
    askOn.value = false;
    asks.value = new Map();
  }

  function start(runId: string): void {
    if (listeningRun === runId) return;
    stop();
    listeningRun = runId;
    pubUnsub = onSnapshot(doc(getDb(), 'campaigns', deps.campaignId, 'discord', 'public'),
      (s) => { askOn.value = s.exists() && (s.data() as { askPlayers?: boolean }).askPlayers === true; },
      (e) => { console.warn('[discord-asks] public listener ended:', e?.code ?? e); askOn.value = false; });
    asksUnsub = onSnapshot(query(asksCol(deps.campaignId), where('runId', '==', runId)),
      (snap) => { const m = new Map<string, DiscordAskDoc>(); for (const d of snap.docs) m.set(d.id, d.data() as DiscordAskDoc); asks.value = m; },
      (e) => { console.warn('[discord-asks] asks listener ended:', e?.code ?? e); });
  }

  watch(() => (deps.active() ? deps.runId() : null), (runId) => { if (runId) start(runId); else stop(); }, { immediate: true });

  async function createAsk(id: string, draft: AskDraft): Promise<void> {
    tried.add(id);
    const ref = doc(asksCol(deps.campaignId), id);
    try {
      await runTransaction(getDb(), async (tx) => {
        const s = await tx.get(ref);
        if (s.exists()) return; // a reload, or another of the DM's tabs, asked already
        tx.set(ref, { ...draft, state: 'open', createdAt: serverTimestamp(), createdBy: deps.uid() });
      });
    } catch (e) { console.warn('[discord-asks] ask not written', e); }
  }

  async function closeAsk(id: string): Promise<void> {
    if (closing.has(id)) return;
    closing.add(id);
    const ref = doc(asksCol(deps.campaignId), id);
    try {
      await runTransaction(getDb(), async (tx) => {
        const s = await tx.get(ref);
        if (!s.exists() || (s.data() as DiscordAskDoc).state !== 'open') return;
        tx.update(ref, { state: 'closed', closedHow: 'table', updatedAt: serverTimestamp() });
      });
    } catch (e) { console.warn('[discord-asks] ask not closed', e); }
    finally { closing.delete(id); }
  }

  /** The party view exactly as this host publishes it for the players' pages (useEncounterHost `publishPending`). */
  function publishedView(): PlayerView | null {
    const s = deps.state();
    if (!s) return null;
    const v = engineView(s, 'party');
    const m = deps.mask();
    return m ? m(v) : v;
  }

  // Every change of the board's open windows (and of the switch, and of what the asks say).
  watch(
    () => [askOn.value, deps.active(), deps.runId(), (deps.state()?.pendingDecisions ?? []).map(d => d.id).join('|'), asks.value] as const,
    () => {
      if (!deps.active() || listeningRun == null) return;
      const plan = askPlan({ on: askOn.value, runId: deps.runId(), state: deps.state(), view: askOn.value ? publishedView() : null, asks: asks.value, tried });
      for (const c of plan.create) void createAsk(c.id, c.draft);
      for (const id of plan.close) void closeAsk(id);
    },
  );

  /** useEncounterHost `discordAnswer`: is this intent the answer the API wrote down for the ask it names? */
  async function discordAnswer(intent: IntentDoc): Promise<boolean> {
    if (!intent.askId || !intent.command || !('decisionId' in intent.command)) return false;
    let a: DiscordAskDoc | null = asks.value.get(intent.askId) ?? null;
    // The intent and the ask's answer land in one transaction; this tab's ask listener may not have heard it yet.
    if (!a?.answer?.uid) {
      try { const s = await getDoc(doc(asksCol(deps.campaignId), intent.askId)); a = s.exists() ? (s.data() as DiscordAskDoc) : null; }
      catch { a = null; }
    }
    return askAnswerMatches(a, intent);
  }

  /** useEncounterHost `onIntentHandled`: a Discord press's ruling goes on its ask (the message then says how it ended). */
  function onIntentHandled(intent: IntentDoc, ruling: { accepted: boolean; reasons: string[] }): void {
    if (!intent.askId) return;
    void updateDoc(doc(asksCol(deps.campaignId), intent.askId), {
      result: { accepted: ruling.accepted, reason: ruling.accepted ? null : (ruling.reasons[0] ?? null) }, updatedAt: serverTimestamp(),
    }).catch((e) => console.warn('[discord-asks] result not written', e));
  }

  /** The Monsters panel's line under a player's open window: whether Discord was asked, and if not, why. */
  const lineFor = computed(() => (forId: string, decisionIds: readonly string[] | null = null): string | null => {
    if (!askOn.value) return null;
    for (const a of asks.value.values()) {
      if (a.forId !== forId || a.state !== 'open') continue;
      if (decisionIds && !decisionIds.includes(a.decisionId)) continue;
      return askPanelLine(a.post, a.heroName);
    }
    return null;
  });

  return { askOn, asks, discordAnswer, onIntentHandled, lineFor, stop };
}

/** The ask names this intent: its server-written answer is this uid's, for this decision and this hero. */
export function askAnswerMatches(a: Pick<DiscordAskDoc, 'answer' | 'decisionId' | 'forId'> | null, intent: IntentDoc): boolean {
  const cmd = intent.command as { decisionId?: string; actorId?: string } | undefined;
  return !!a && !!a.answer?.uid && a.answer.uid === intent.uid && !!cmd && cmd.decisionId === a.decisionId && cmd.actorId === a.forId;
}

export type DiscordAsks = ReturnType<typeof useDiscordAsks>;
