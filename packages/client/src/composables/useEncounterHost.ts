/**
 * useEncounterHost — the lease holder OWNS the engine (§3.16).
 *
 * One tab runs the 4e Encounter Engine for a delve: it executes every
 * command (its own player's locally, other seats' through the intents
 * channel, the brain's for monsters and companions), publishes the state
 * and the events, and hands the results to the mirrors (tokens, doors,
 * clone live docs, the encounter doc, the combat log). Nothing else
 * writes anything combat-related.
 *
 * Firestore (rules: host writes, see firestore.rules `engine`):
 *   campaigns/{id}/engine/state       { v, json }   full state, host/DM read
 *   campaigns/{id}/engine/setup       { json, meta } the EncounterSetup
 *   campaigns/{id}/engine/view        { v, json, acting } party view, members
 *   campaigns/{id}/engine/feed/batches/{seq}   { from, to, json } redacted events
 *   campaigns/{id}/engine/events/batches/{seq} { from, to, json } full events (DM)
 *   campaigns/{id}/intents/{id}       seats → host (validated here)
 *
 * The turn driver (`pump`) is single-flight: after every dispatch it asks
 * `nextHostStep` what to do — answer a bot's decision, run a brain turn
 * (with readable beats), end a turn nobody can take, arm a seat's
 * decision deadline, or wait for a human.
 */

import { ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import {
  addDoc, collection, doc, getDocFromServer, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where, writeBatch,
  type DocumentSnapshot, type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import type {
  Command, Decision, EncounterEvent, EncounterSetup, EncounterState, EngineRng, ExecuteResult, Legality, PlayerView,
} from '@heroic4e/shared/combat/types.js';
import { ENGINE_SCHEMA, createEncounter, execute, propose } from '@heroic4e/shared/combat/engine.js';
import { view as engineView } from '@heroic4e/shared/combat/view.js';
import { redactEventForSide, redactEventsForSide } from '@heroic4e/shared/combat/redact.js';
import { seededRng } from '@heroic4e/shared/combat/rng.js';
import { mulberry32, seedFrom, type Rng } from '@heroic4e/shared/proving/rng.js';
import { answerDecision, commandSignature, nextCommand, monsterPlaybook, type Playbook } from '@heroic4e/shared/proving/brain.js';
import { heroPlaybookFor } from '@heroic4e/shared/proving/heroBot.js';
import { nextHostStep, type HostStep } from '@heroic4e/shared/proving/hostLoop.js';
import { REST_WINDOW_MS } from '../components/proving/engineUi.js';
import type { BannerBeat } from '../components/proving/engineUi.js';
import { redactLegalityForParty } from '../components/proving/partnerPreview.js';
import { isHandyEffect, isHelpfulEffect } from '@heroic4e/shared/combat/noteSuggestions.js';

export interface IntentDoc {
  uid: string;
  clientId: string;
  ts?: unknown;
  command?: Command;
  /** A seat freezing / releasing a decision deadline. */
  hold?: { decisionId: string; held: boolean };
  /** A seat's own play preferences (its reaction window). */
  prefs?: { reactionWindowMs?: number };
  /** Session F: a read-only `propose()` for a seat's Target panel. The host
   *  answers in `previewJson` (a `Legality` with enemy defenses stripped)
   *  and executes nothing. */
  preview?: Command;
  handled?: boolean;
  accepted?: boolean;
  reasons?: string[];
  /** The host's answer to `preview`: `JSON.stringify(Legality)`. */
  previewJson?: string;
  /** 0.8.367 (lane X): the API wrote this intent for a press on a Discord question the table asked
   *  (campaigns/{id}/discordAsks/{askId}); see `EncounterHostDeps.discordAnswer`. */
  askId?: string;
}

export interface EncounterHostDeps {
  campaignId: string;
  uid: () => string;
  clientId: () => string;
  /** Only the lease holder drives the engine. Re-checked before every action. */
  hasLease: () => boolean;
  /** Pace: scales beat holds (the player's delve-pace preference). */
  holdMs: (ms: number) => number;
  /** Show a readable beat before a brain attack; resolves when it is over. */
  beat: (beat: BannerBeat) => Promise<void>;
  /** Every applied result, unredacted (mirrors, the combat log, dice on the host). */
  onApplied: (events: EncounterEvent[], state: EncounterState, changed: Set<string>) => void;
  /** Host-side reactions to the redacted feed (banners, floats) — same as every seat. */
  onFeed?: (events: EncounterEvent[], view: PlayerView) => void;
  /** Does the seat sitting at THIS tab read the DM's roll math? (the session log
   *  already shows it the defence a monster was measured against). When it does,
   *  this tab's own feed keeps the defence the published feed withholds —
   *  x0AMu1rdl0YRm3GoLaqX, "the target AC says 0 on the toast". Never changes
   *  what is published: every other seat still gets the redaction. */
  seesDmMath?: () => boolean;
  telemetry?: (event: string, data: Record<string, unknown>) => void;
  /** 0.8.314: a line for the table when the host does something on its own (the idle backstop ending a
   *  seat's turn). A turn that ends itself with nothing beside it is what the reporter could not explain. */
  announce?: (text: string) => void;
  /** Seat decision deadline for seats that stated no preference — the host's
   *  pace-scaled window (Session F: Relaxed 13 s / Normal 8 s / Brisk 5 s);
   *  indefinite while held. */
  reactionWindowMs?: () => number;
  /** 0.8.366 (fix lane F1, utils/tableAuthority `decisionsWait`): true = no clock answers for anybody — every decision
   *  waits for its person (a campaign table with the Turn Timer off). Read when a window is armed AND when its timer
   *  fires, so a timer switched off mid-fight never answers a window armed before. A seat's own pace (its `prefs`
   *  intent) does not override it. */
  decisionsWait?: () => boolean;
  /** Co-op AFK skip on another seat's turn; null = never. */
  afkSeconds?: () => number | null;
  /** Names for beats. */
  nameOf?: (id: string) => string;
  /** Delve-level gates on seat commands (a skill challenge barring
   *  exploration): a reason blocks the command. */
  blockCommand?: (cmd: Command, state: EncounterState) => string | null;
  /** Extra HUD fields published with the party view (room foe counts). */
  viewExtras?: (state: EncounterState) => Record<string, unknown>;
  /** 0.8.363 (lane T1, utils/engineViewMask): at a campaign table, what is WRITTEN for the other seats (the party view,
   *  the acting name, the extras, the feed) names each creature as the players are shown it. Null = write it as it is
   *  (a delve, or nothing to hide). This tab's own listeners keep the true view. */
  partyMask?: () => (<T>(value: T) => T) | null;
  /** 0.8.351 (V-TABLE-A): the command that answers a window whose deadline ran out, instead of its default — at a
   *  campaign table, the brain's answer for a monster the DM runs by hand. Null = the default, as ever. */
  timeoutAnswer?: (decision: Decision, state: EncounterState) => Command | null;
  /** 0.8.353 (F-SCHED2, F-MISC's gap): the brain's command as it goes out — at a campaign table, with the DM's misc
   *  numbers for that creature's attack (useTableEngine.brainCommand). `settle` hears whether the engine took it (a
   *  one-shot number is used up only by an accepted attack). Absent = the command as planned. */
  brainCommand?: (cmd: Command, state: EncounterState) => { command: Command; settle?: (legal: boolean) => void };
  /** 0.8.367 (lane X — bLaSAHwO): an intent carrying an `askId` is a press on a Discord question the table asked
   *  a player (composables/useDiscordAsks). True when that ask's SERVER-written answer names this intent's uid, its
   *  decision and its hero: then a DM's press answers for the hero, as the DM's "Answer for <hero>" does. A player's own
   *  press needs nothing from this (it is the seat's own window). Absent (a delve) = never. */
  discordAnswer?: (intent: IntentDoc) => Promise<boolean>;
  /** 0.8.367 (lane X): every command intent the host ruled on, and the ruling (the Discord question says how it ended). */
  onIntentHandled?: (intent: IntentDoc, ruling: { accepted: boolean; reasons: string[] }) => void;
}

const FLUSH_MS = 120;
const MAX_BRAIN_COMMANDS = 40;

function changedCombatants(a: EncounterState | null, b: EncounterState): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(b.combatants)) {
    const x = a?.combatants[id];
    const y = b.combatants[id];
    if (!x || x !== y) out.add(id);
  }
  return out;
}

export function useEncounterHost(deps: EncounterHostDeps) {
  const db = () => getDb();
  const state: ShallowRef<EncounterState | null> = shallowRef(null);
  const setup: ShallowRef<EncounterSetup | null> = shallowRef(null);
  const actingName: Ref<string | null> = ref(null);
  /** Whose name `actingName` is (the published name is masked by the creature, not by matching its words). */
  let actingId: string | null = null;
  const busy = ref(false);
  const running = ref(false);
  const resumeError = ref<string | null>(null);
  /** S10 (D6): 'failing' while the host's publishes are not landing (the party sees an old table). */
  const publishing = ref<'ok' | 'failing'>('ok');
  let engineRng: EngineRng = seededRng((Math.random() * 0xffffffff) >>> 0);
  let brainRng: Rng = mulberry32(seedFrom(Date.now(), 'brain'));
  let pending: EncounterEvent[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let feedSeq = 0;
  let intentsUnsub: Unsubscribe | null = null;
  const handledIntents = new Set<string>();
  /** Playable notes (step 3): the creatures each combatant's last few powers targeted — a seat may apply a noted
   *  line's offer by hand to them. Rebuilt from the events the host executes; a reloaded host starts empty and the
   *  seat's next use fills it again (until then the DM applies it). */
  const recentTargets = new Map<string, Array<Set<string>>>();
  function noteRecentTargets(events: EncounterEvent[]): void {
    for (const e of events) {
      const b = e.body;
      const who = b.type === 'PowerUsed' ? b.combatantId : b.type === 'AttackDeclared' ? b.attackerId : null;
      if (!who || !('targetIds' in b) || !b.targetIds.length) continue;
      recentTargets.set(who, [new Set(b.targetIds), ...(recentTargets.get(who) ?? [])].slice(0, 4));
    }
  }
  /** 0.8.314: an intent that arrived before the host had state is retried, not dropped (see `handleIntent`). */
  const intentRetries = new Map<string, number>();
  const intentRetryTimers = new Set<ReturnType<typeof setTimeout>>();
  /** A DECISION answer is worth waiting for — its window is still open on the seat's screen. An ordinary
   *  command is not: replaying an Attack or a Move eight seconds late lands on a board that has moved on,
   *  which is worse than refusing it. One try, then the seat is told to press again. */
  const INTENT_RETRIES = 20;
  const INTENT_RETRIES_PLAIN = 1;
  const INTENT_RETRY_MS = 400;
  const deadlines = new Map<string, ReturnType<typeof setTimeout>>();
  const held = new Set<string>();
  let afkTimer: ReturnType<typeof setTimeout> | null = null;
  let afkKey = '';
  let pumpPromise: Promise<void> | null = null;
  let pumpAgain = false;
  let stopped = false;
  let lifecycle = 0;
  let publishFailures = 0;
  /** Highest event seq handed to the feed listeners (each seq once). */
  let lastEmitted = 0;
  const feedListeners = new Set<(events: EncounterEvent[], v: PlayerView) => void>();

  const nameOf = (id: string): string => deps.nameOf?.(id) ?? state.value?.combatants[id]?.name ?? id;
  const playbookFor = (c: NonNullable<EncounterState['combatants'][string]>): Playbook =>
    (c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role));

  // ── Firestore refs ───────────────────────────────────────────────────

  const engineDoc = (id: string) => doc(db(), 'campaigns', deps.campaignId, 'engine', id);
  // Batches are a subcollection UNDER the engine doc of their kind
  // (campaigns/{id}/engine/feed/batches/{seq}): Firestore paths alternate
  // collection/document, so `engine/feed/{seq}` is not a document path.
  const batchDoc = (sub: 'feed' | 'events', seq: number) => doc(db(), 'campaigns', deps.campaignId, 'engine', sub, 'batches', String(seq).padStart(8, '0'));
  const intentsCol = () => collection(db(), 'campaigns', deps.campaignId, 'intents');

  // ── Publishing ───────────────────────────────────────────────────────

  function scheduleFlush(): void {
    if (flushTimer) return;
    flushTimer = setTimeout(() => { flushTimer = null; void flush(); }, FLUSH_MS);
  }

  // A later publish must not finish before an older state write. Each caller
  // waits for its own queued flush, which snapshots the latest state when run.
  let flushQueue: Promise<void> = Promise.resolve();
  function flush(): Promise<void> {
    const epoch = lifecycle;
    const next = flushQueue.then(() => {
      if (!stopped && epoch === lifecycle) return publishPending();
    });
    flushQueue = next.catch(() => {});
    return next;
  }

  async function publishPending(): Promise<void> {
    const s = state.value;
    if (!s) return;
    const events = pending;
    pending = [];
    const partyView = engineView(s, 'party');
    const fresh = events.filter(e => e.seq > lastEmitted);
    if (fresh.length) lastEmitted = fresh[fresh.length - 1].seq;
    // This tab's own listeners. A DM seat (the delve's host is the DM of its own
    // run) keeps the roll math it already reads in the session log; the PUBLISHED
    // feed below is redacted for everyone, this seat included.
    const dmMath = !!deps.seesDmMath?.();
    const feed: EncounterEvent[] = [];
    for (const e of fresh) {
      const r = redactEventForSide(s, e, 'party');
      if (!r) continue;
      feed.push(dmMath && e.body.type === 'AttackResolved' ? e : r);
    }
    if (feed.length) for (const cb of feedListeners) { try { cb(feed, partyView); } catch (e) { console.warn('[engine-host] feed listener', e); } }
    if (feed.length && deps.onFeed) { try { deps.onFeed(feed, partyView); } catch (e) { console.warn('[engine-host] onFeed', e); } }
    if (!deps.hasLease()) {
      // Not ours to publish right now: keep the events for the next flush
      // (a lease that comes back, or a heartbeat's pending timestamp).
      if (events.length) { pending = [...events, ...pending]; setTimeout(() => { if (!stopped) scheduleFlush(); }, 1000); }
      return;
    }
    // At most four documents: keep the checkpoint and its replay/feed atomic.
    const batch = writeBatch(db());
    try {
      batch.set(engineDoc('state'), { v: s.version, json: JSON.stringify(s), clientId: deps.clientId(), updatedAt: serverTimestamp() });
      const mask = deps.partyMask?.() ?? null;
      const extras = deps.viewExtras ? deps.viewExtras(s) : {};
      batch.set(engineDoc('view'), {
        v: s.version,
        json: JSON.stringify(mask ? mask(partyView) : partyView),
        acting: mask && actingName.value ? mask({ id: actingId, name: actingName.value }).name : actingName.value,
        extras: mask ? mask(extras) : extras,
        updatedAt: serverTimestamp(),
      });
      if (events.length) {
        feedSeq += 1;
        const from = events[0].seq, to = events[events.length - 1].seq;
        batch.set(batchDoc('events', feedSeq), { from, to, json: JSON.stringify(events), updatedAt: serverTimestamp() });
        // The seats' feed: every event of this batch, redacted (a re-queued
        // batch re-sends what the host's own listeners already heard).
        const feedAll = redactEventsForSide(s, events, 'party');
        if (feedAll.length) batch.set(batchDoc('feed', feedSeq), { from, to, json: JSON.stringify(mask ? mask(feedAll) : feedAll), updatedAt: serverTimestamp() });
      }
      await batch.commit();
      publishFailures = 0;
      publishing.value = 'ok';
    } catch (e) {
      console.warn('[engine-host] publish failed:', e);
      deps.telemetry?.('engine_publish_failed', { message: String(e).slice(0, 200) });
      // The record must stay complete for the server's replay-verify: the
      // events that failed to land go back to the front of the queue and
      // ride a later flush (the state doc is always the latest anyway).
      publishFailures += 1;
      if (publishFailures >= 2) publishing.value = 'failing';
      if (events.length) {
        pending = [...events, ...pending];
        setTimeout(() => { if (!stopped) scheduleFlush(); }, Math.min(5000, 1500 * publishFailures));
      }
    }
  }

  async function publishSetup(s: EncounterSetup, meta: Record<string, unknown>): Promise<void> {
    try {
      await setDoc(engineDoc('setup'), { json: JSON.stringify(s), meta, updatedAt: serverTimestamp() });
    } catch (e) {
      // S10 (D5): a setup that never lands is the dead-on-arrival run's first symptom — say so in the telemetry.
      console.warn('[engine-host] setup publish failed:', e);
      deps.telemetry?.('engine_publish_failed', { what: 'setup', message: String(e).slice(0, 200) });
      throw e;
    }
  }

  // ── Execute ──────────────────────────────────────────────────────────

  function apply(res: ExecuteResult, prev: EncounterState | null): void {
    state.value = res.state;
    pending.push(...res.events);
    noteRecentTargets(res.events);
    const changed = changedCombatants(prev, res.state);
    try { deps.onApplied(res.events, res.state, changed); } catch (e) { console.warn('[engine-host] onApplied', e); }
    scheduleFlush();
  }

  /** Execute one command now. Illegal commands return the rejection (the
   *  state is untouched apart from the CommandRejected event). */
  async function dispatch(cmd0: Command, opts: { rationale?: string } = {}): Promise<ExecuteResult> {
    const s = state.value;
    if (!s) throw new Error('engine not running');
    // SB2: a command built from reactive UI state is a Proxy; the engine keeps a paused attack's command in its
    // state and clones the state on every step, and a Proxy there threw DataCloneError and froze the seat
    // (3ZFngmGe). Commands are plain JSON: hand the engine a plain copy.
    const cmd = JSON.parse(JSON.stringify(cmd0)) as Command;
    if (cmd.actorId !== 'host' && deps.blockCommand) {
      // Delve-level gates (the warded way) bind the host's own seat too.
      const why = deps.blockCommand(cmd, s);
      if (why) {
        // 0.8.363 (E, SVo3WfPA): a delve gate's refusal leaves no event in the run; the telemetry says it happened.
        deps.telemetry?.('engine_blocked', { type: cmd.type, actor: cmd.actorId, reason: why.slice(0, 200) });
        return { state: s, events: [], legality: { legal: false, reasons: [why], cost: { action: 'none' }, provokes: [] } };
      }
    }
    // `import.meta.env` is absent under Node's unit tests — read it safely (still statically DEV-only in Vite builds).
    let res: ExecuteResult;
    try {
      res = execute(s, cmd, import.meta.env?.DEV ? devQueuedDice(engineRng) : engineRng);
    } catch (e) {
      // 0.8.363 (E, SVo3WfPA "can't end turn"): an engine throw left nothing in the run or the telemetry —
      // the seat's toast was the only trace. Say which command threw, then let the caller turn it into a reason.
      deps.telemetry?.('engine_threw', { type: cmd.type, actor: cmd.actorId, message: String(e instanceof Error ? e.message : e).slice(0, 200), stack: e instanceof Error ? (e.stack ?? '').split('\n').slice(0, 4).join(' | ').slice(0, 400) : null });
      throw e;
    }
    if (!res.legality.legal) {
      deps.telemetry?.('engine_rejected', { type: cmd.type, actor: cmd.actorId, reasons: res.legality.reasons.slice(0, 3).join(' | '), rationale: opts.rationale ?? null });
      // Keep the rejection in the log for honesty; the state is a clone.
      apply(res, s);
      return res;
    }
    apply(res, s);
    schedulePump();
    return res;
  }

  function proposeNow(cmd: Command): Legality | null {
    const s = state.value;
    return s ? propose(s, cmd) : null;
  }

  // ── Decisions: deadlines and holds ───────────────────────────────────

  /** Per-seat reaction-window preferences (ticket HQw8nAXv): a seat states
   *  its window through a `prefs` intent; the host arms that seat's
   *  decisions with it. The host's own seat reads its preference directly. */
  const seatPrefs = new Map<string, { reactionWindowMs: number }>();
  function setSeatPrefs(uid: string, prefs: { reactionWindowMs?: number }): void {
    const ms = Number(prefs?.reactionWindowMs);
    if (!Number.isFinite(ms)) return;
    // 0.8.337: 0 is "Wait for me" — no deadline is armed for that seat's windows (`armDeadline` returns on ms <= 0).
    seatPrefs.set(uid, { reactionWindowMs: ms <= 0 ? 0 : Math.max(3000, Math.min(60_000, Math.round(ms))) });
  }
  function windowFor(d: Decision): number {
    if (deps.decisionsWait?.()) return 0;
    const c = state.value?.combatants[d.forId];
    const uid = c && c.controller.startsWith('player:') ? c.controller.slice('player:'.length) : null;
    const pref = uid ? seatPrefs.get(uid)?.reactionWindowMs : undefined;
    const ms = pref ?? deps.reactionWindowMs?.() ?? 8000;
    // pass69 (the party's short rest): a rest prompt is not a reaction window. It is read between rooms with
    // nothing in flight, it holds the whole party until every seat answers, and the numbers on it are worth
    // reading, so a seat gets at least REST_WINDOW_MS however short its reaction window is set.
    // 0.8.317 (round 2): a dominator choosing its thrall's whole action reads a list — the same floor as a rest.
    return d.kind === 'restSurges' || d.kind === 'dominatedAction' ? Math.max(ms, REST_WINDOW_MS) : ms;
  }

  function armDeadline(d: Decision): void {
    if (deadlines.has(d.id) || held.has(d.id)) return;
    const ms = windowFor(d);
    if (ms <= 0) return;
    deadlines.set(d.id, setTimeout(() => {
      deadlines.delete(d.id);
      const s = state.value;
      if (!s || !deps.hasLease() || held.has(d.id)) return;
      if (!s.pendingDecisions.some(x => x.id === d.id)) return;
      if (deps.decisionsWait?.()) return;
      deps.telemetry?.('decision_timeout', { kind: d.kind });
      // 0.8.351 (V-TABLE-A): a window the DM left unanswered for a monster it runs by hand goes to the brain (the
      // creature's own AI), not to the window's bare default; anything the brain cannot answer still defaults.
      const timeoutCmd = deps.timeoutAnswer?.(d, s) ?? null;
      if (timeoutCmd) {
        void dispatch(timeoutCmd, { rationale: `timed out: ${d.kind}` }).then((res) => {
          if (!res.legality.legal && state.value?.pendingDecisions.some(x => x.id === d.id)) void dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
        });
        return;
      }
      void dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    }, ms));
  }

  function hold(decisionId: string, isHeld: boolean): void {
    if (isHeld) {
      held.add(decisionId);
      const t = deadlines.get(decisionId);
      if (t) { clearTimeout(t); deadlines.delete(decisionId); }
    } else {
      held.delete(decisionId);
      const d = state.value?.pendingDecisions.find(x => x.id === decisionId);
      if (d) armDeadline(d);
    }
  }

  function clearDeadlines(): void {
    for (const t of deadlines.values()) clearTimeout(t);
    deadlines.clear();
    held.clear();
  }

  // ── AFK guard (co-op only) ───────────────────────────────────────────

  // GApIPzRcZfoYiKwtETve: the key used to be `round:turnIndex:actorId`, which does not change
  // while the seat is playing — so the guard was a TOTAL BUDGET for the turn, not an idle timer, and the
  // guest's turn ended mid-play. `lastSeq` moves with every event the engine emits, so anything the seat
  // does re-arms the clock, which is what "away from keyboard" is supposed to mean.
  /** "ten minutes" / "45 seconds" — the wait in the words a player would use. */
  function idleWord(secs: number): string {
    if (secs < 90) return `${secs} seconds`;
    const mins = Math.round(secs / 60);
    return `${mins} minute${mins === 1 ? '' : 's'}`;
  }

  function armAfk(actorId: string): void {
    const s = state.value;
    const key = s ? `${s.round}:${s.turnIndex}:${actorId}:${s.lastSeq}` : '';
    if (key === afkKey) return;
    if (afkTimer) { clearTimeout(afkTimer); afkTimer = null; }
    afkKey = key;
    const secs = deps.afkSeconds?.() ?? null;
    if (!secs || !s) return;
    afkTimer = setTimeout(() => {
      afkTimer = null;
      const now = state.value;
      if (!now || !deps.hasLease()) return;
      const cur = now.turnIndex >= 0 ? now.order[now.turnIndex] : null;
      if (cur !== actorId || (now.phase !== 'combat' && now.phase !== 'surprise')) return;
      // A seat that is being ASKED something is not away: its window has its own clock (`armDeadline`).
      if (now.pendingDecisions.some(d => d.forId === actorId)) return;
      deps.telemetry?.('afk_skip', { actor: nameOf(actorId), seconds: secs });
      // The table is told WHY a turn just ended: a turn that ends itself with no line beside it is exactly
      // what the reporter could not explain ("as if there were some sort of timer that ran out").
      deps.announce?.(`${nameOf(actorId)}'s seat has been idle ${idleWord(secs)} — the host moves on.`);
      void dispatch({ type: 'EndTurn', actorId });
    }, secs * 1000);
  }

  function clearAfk(): void {
    if (afkTimer) { clearTimeout(afkTimer); afkTimer = null; }
    afkKey = '';
  }

  // ── The brain's turn, with beats ─────────────────────────────────────

  /** S10 (D9): the turn a brain loop was started for — a loop that outlives it (a beat that resolved a round
   *  late) must never dispatch. Round and order slot together name one turn. */
  const turnKeyOf = (s: EncounterState): string => `${s.round}:${s.turnIndex}:${s.history.thisEncounter.roomsCleared.length}`;

  async function brainTurn(actorId: string): Promise<void> {
    const avoid = new Set<string>();
    busy.value = true;
    actingId = actorId;
    actingName.value = nameOf(actorId);
    const turnKey = state.value ? turnKeyOf(state.value) : '';
    try {
      for (let i = 0; i < MAX_BRAIN_COMMANDS; i++) {
        const s = state.value;
        if (!s || stopped || !deps.hasLease()) return;
        if (s.phase !== 'combat' && s.phase !== 'surprise') return;
        const cur = s.turnIndex >= 0 ? s.order[s.turnIndex] : null;
        if (cur !== actorId) return;
        if (turnKeyOf(s) !== turnKey) return; // the same creature's NEXT turn: that turn's own loop plays it
        const actor = s.combatants[actorId];
        if (!actor || actor.status.dead || actor.status.removed) { await dispatch({ type: 'EndTurn', actorId }); return; }
        // A decision opened mid-turn: bots answer, seats wait (the pump
        // re-enters this turn once the seat has spoken).
        if (s.pendingDecisions.length) {
          const step = nextHostStep(s);
          if (step.kind === 'brainDecision') {
            const cmd = answerDecision(s, step.decision, brainRng);
            const res = await dispatch(cmd, { rationale: `answers ${step.decision.kind}` });
            if (!res.legality.legal) await dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: step.decision.id, choice: 'default' });
            continue;
          }
          return;
        }
        const step = nextCommand(s, actorId, brainRng, { playbook: playbookFor(actor), avoid });
        if (!step) { await dispatch({ type: 'EndTurn', actorId }); return; }
        const cmd = step.command;
        const isAttack = cmd.type === 'Attack' || cmd.type === 'Charge' || (cmd.type === 'UsePower' && !!actor.powers.find(p => p.def.id === cmd.powerId)?.def.attack);
        if (isAttack && actor.status.seenBy.includes('party')) {
          const targets = 'targetIds' in cmd ? (cmd.targetIds ?? []) : cmd.type === 'Charge' ? [cmd.targetId] : [];
          const powerName = cmd.type === 'Charge' ? 'Charge' : actor.powers.find(p => p.def.id === (cmd as { powerId: string }).powerId)?.def.name ?? 'attack';
          await deps.beat({
            kind: 'declare',
            id: `beat-${s.lastCmd + 1}`,
            title: `${actor.name} → ${targets.map(nameOf).join(', ') || 'the area'}`,
            sub: powerName,
            intent: step.rationale || null,
            holdMs: deps.holdMs(1800),
          });
          // The beat can hold; re-check the world before swinging.
          const now = state.value;
          if (!now || stopped || !deps.hasLease()) return;
          const still = now.turnIndex >= 0 ? now.order[now.turnIndex] : null;
          if (still !== actorId) return;
          // S10 (D9, the matrix's barbarian record, seq 189): a beat that resolved a round
          // late woke this loop on the creature's NEXT turn, and the command planned a round earlier — a charge
          // from a square it no longer stood on — went out and was refused; the .239 "spent power / no
          // standard" re-proposals were the same wake-up. Anything the engine did while we held means the plan
          // is stale: re-plan from the state as it is now, never dispatch the old command.
          if (turnKeyOf(now) !== turnKey) return;
          if (now.lastCmd !== s.lastCmd) { deps.telemetry?.('brain_replanned', { actor: actor.name, why: 'moved during the beat' }); continue; }
        }
        const out = deps.brainCommand && state.value ? deps.brainCommand(cmd, state.value) : { command: cmd };
        const res = await dispatch(out.command, { rationale: step.rationale });
        out.settle?.(res.legality.legal);
        if (!res.legality.legal) avoid.add(commandSignature(cmd));
        // A small breath between a monster's commands so the table can read.
        if (res.legality.legal && cmd.type !== 'EndTurn') await new Promise(r => setTimeout(r, deps.holdMs(280)));
      }
      // Runaway turn: end it.
      const s = state.value;
      if (s && (s.turnIndex >= 0 ? s.order[s.turnIndex] : null) === actorId) await dispatch({ type: 'EndTurn', actorId });
    } finally {
      busy.value = false;
      actingName.value = null;
      actingId = null;
    }
  }

  // ── The pump ─────────────────────────────────────────────────────────

  function schedulePump(): void {
    if (pumpPromise) { pumpAgain = true; return; }
    pumpPromise = pumpLoop().finally(() => {
      pumpPromise = null;
      if (pumpAgain) { pumpAgain = false; schedulePump(); }
    });
  }

  /** 0.8.317 (round 2, review): end a turn the brain could not play — through a parked command's windows if it must
   *  (each defaulted, as the autoEndTurn step does). False when even that is refused (the stall is reported). */
  async function endStuckTurn(actorId: string): Promise<boolean> {
    const s = state.value;
    const cur = s && s.turnIndex >= 0 ? s.order[s.turnIndex] : null;
    if (!s || cur !== actorId) return true;
    const res = await dispatch({ type: 'EndTurn', actorId }, { rationale: 'the brain could not act' });
    if (res.legality.legal) return true;
    for (const d of [...state.value?.pendingDecisions ?? []]) await dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    const again = await dispatch({ type: 'EndTurn', actorId });
    if (!again.legality.legal) { deps.telemetry?.('engine_stalled', { actor: actorId, reasons: again.legality.reasons.join('|') }); return false; }
    return true;
  }

  async function pumpLoop(): Promise<void> {
    for (let guard = 0; guard < 500; guard++) {
      const s = state.value;
      if (!s || stopped || !deps.hasLease()) return;
      const step: HostStep = nextHostStep(s);
      switch (step.kind) {
        case 'setup': return;
        case 'ended': clearDeadlines(); clearAfk(); return;
        case 'between': clearDeadlines(); clearAfk(); return;
        case 'brainDecision': {
          const cmd = answerDecision(s, step.decision, brainRng);
          const res = await dispatch(cmd, { rationale: `answers ${step.decision.kind}` });
          if (!res.legality.legal) await dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: step.decision.id, choice: 'default' });
          continue;
        }
        case 'seatDecision':
          // pass69 (the party's short rest): a rest opens ONE window per seat at once, and `nextHostStep`
          // reports only the first. Arm every seat's window, or three of four heroes would sit with no clock
          // and their defaults would cascade one window at a time. `armDeadline` is idempotent.
          for (const d of s.pendingDecisions) armDeadline(d);
          return;
        case 'brainTurn': {
          // 0.8.317 (round 2, review): a brain that throws (a dominated hero's turn, say — the brain plays it now) used
          // to escape the pump with nothing to end the turn, and the delve stalled. It is logged and that creature's
          // turn ends cleanly; the next step goes on from there.
          try { await brainTurn(step.actorId); }
          catch (e) {
            console.warn('[engine-host] brain turn failed', e);
            deps.telemetry?.('brain_error', { actor: nameOf(step.actorId), error: String((e as Error)?.message ?? e).slice(0, 240) });
            deps.announce?.(`${nameOf(step.actorId)} could not act (an engine error) — its turn ends.`);
            if (!(await endStuckTurn(step.actorId))) return;
          }
          continue;
        }
        case 'autoEndTurn': {
          const res = await dispatch({ type: 'EndTurn', actorId: step.actorId }, { rationale: step.reason });
          if (!res.legality.legal) {
            // Cannot even end it (a suspended command): default every decision, then end.
            for (const d of [...state.value?.pendingDecisions ?? []]) await dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
            const again = await dispatch({ type: 'EndTurn', actorId: step.actorId });
            if (!again.legality.legal) { deps.telemetry?.('engine_stalled', { actor: step.actorId, reasons: again.legality.reasons.join('|') }); return; }
          }
          continue;
        }
        case 'seatTurn': {
          if (step.controller !== 'host') armAfk(step.actorId); else clearAfk();
          return;
        }
        case 'stalled': {
          deps.telemetry?.('engine_stalled', { reason: step.reason });
          for (const d of [...s.pendingDecisions]) await dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
          return;
        }
      }
    }
  }

  // ── Intents from the seats ───────────────────────────────────────────

  /** `asDm` (0.8.367, lane X): a DM's Discord press on a window of this creature (`discordAnswer`) — the creature need not
   *  be the presser's, but the command must answer a window the engine still has open for it (checked below). */
  function seatMayIssue(s: EncounterState, uid: string, cmd: Command, asDm = false): string | null {
    if (cmd.actorId === 'host') return 'host commands are the host\'s';
    const c = s.combatants[cmd.actorId];
    if (!c) return 'no such combatant';
    const mine = c.controller === `player:${uid}` || (c.controller === 'host' && uid === deps.uid())
      || (asDm && 'decisionId' in cmd && !!cmd.decisionId);
    if (!mine) return `${c.name} is not your seat`;
    // A decision belongs to one combatant: the engine refuses a foreign
    // decisionId too, but a seat must never get to try.
    if ('decisionId' in cmd && cmd.decisionId) {
      const d = s.pendingDecisions.find(x => x.id === cmd.decisionId);
      if (!d) return 'no such decision';
      if (d.forId !== c.id) return 'that decision is not yours';
    } else if (c.conditions.some(x => x.kind === 'dominated') && (s.phase === 'combat' || s.phase === 'surprise')
      // 0.8.318 (review): its own saving throw and the end of its turn are the engine's to rule on (`dominatedSelfReason`:
      // a save is always its own; the turn ends once its dominator has chosen), as they are for the host's own seat.
      && cmd.type !== 'RollSave' && cmd.type !== 'EndTurn') {
      // 0.8.317 (round 2): RC p.230 — a dominated creature takes no action of its own; its dominator names its one
      // action (engine/dominated.ts), and the host plays a monster dominator's part. Its seat answers its own
      // windows (a saving throw) and nothing else.
      return `${c.name} is dominated — its dominator chooses its action`;
    }
    switch (cmd.type) {
      case 'ApplyEffect': {
        // A seat may spend its own surges out of combat (rests).
        const ok = cmd.targetId === c.id && cmd.effect.kind === 'heal' && cmd.effect.surge === true
          && (s.phase === 'exploration' || s.phase === 'cleared' || s.phase === 'ended');
        if (ok) return null;
        // Playable notes (step 3): a line the delve did not automate, applied by hand from its offer — on the seat
        // itself, on a creature one of its own recent powers targeted, or (a helpful effect only) on its own side.
        // Everything else is the DM's to apply.
        if (cmd.label?.startsWith('by hand') && isHandyEffect(cmd.effect) && (cmd.sourceId == null || cmd.sourceId === c.id)) {
          const t = s.combatants[cmd.targetId];
          const targeted = (recentTargets.get(c.id) ?? []).some(set => set.has(cmd.targetId));
          if (t && (t.id === c.id || targeted || (t.side === c.side && isHelpfulEffect(cmd.effect)))) return null;
          return 'by hand, a seat applies to itself, to its own power\'s targets, or a helpful effect to its side — ask the DM for the rest';
        }
        return 'only a surge spend on yourself between fights';
      }
      // Phase 3 (saves): a seat's saving throw answers a save prompt the engine opened (the end of its turn, a power's
      // "can make a saving throw") — the decision checks above make it the seat's own. A bare RollSave with no prompt is
      // an extra save the rules never grant; the DM's manual adjudication (the host's own commands) keeps it.
      case 'RollSave':
        return cmd.decisionId ? null : 'a saving throw comes from a save prompt (the end of your turn, or a power)';
      case 'SetHp': case 'GrantItem': case 'AddCombatant': case 'RemoveCombatant': case 'RollInitiative': case 'Alert': case 'SetController': case 'SetAway': case 'SwitchFloor': case 'TableCarry':
      case 'SpringTrap': case 'StartEncounter': case 'EndEncounter': case 'ShortRest': case 'ExtendedRest': case 'Milestone':
      case 'RemoveCondition':
        return 'host only';
      default:
        return null;
    }
  }

  /** Is this intent one the seat is still waiting on a window for? A decision answer, a hold and the
   *  seat's own preferences are; an ordinary command has a board that will have moved on. */
  function intentWaitsForHost(intent: IntentDoc): boolean {
    if (intent.hold || intent.prefs || intent.preview) return true;
    const cmd = intent.command;
    return !!cmd && 'decisionId' in cmd && !!(cmd as { decisionId?: string }).decisionId;
  }

  async function handleIntent(id: string, intent: IntentDoc): Promise<void> {
    if (handledIntents.has(id)) return;
    handledIntents.add(id);
    const s = state.value;
    const stamp = async (patch: Record<string, unknown>) => {
      try { await updateDoc(doc(intentsCol(), id), { handled: true, ...patch, handledAt: serverTimestamp() }); } catch (e) { console.warn('[engine-host] intent stamp', e); }
    };
    // EGKysUogBIiqltiAmDmk ("I did see the buttons, they just didn't do anything"): a guest's
    // click IS an intent doc, and this line used to drop it on the floor — no stamp, no retry — whenever
    // the host had no engine state yet (a reload, a lease handover, the seconds after Start). The guest's
    // promise then sat until its own 12-second timeout, by which time the window had lapsed. Retry while
    // the host comes back; only a dead lease gives up, and it says so instead of going quiet.
    if (stopped) { handledIntents.delete(id); return; }
    if (!s || !deps.hasLease()) {
      handledIntents.delete(id);
      const tries = (intentRetries.get(id) ?? 0) + 1;
      intentRetries.set(id, tries);
      const limit = intentWaitsForHost(intent) ? INTENT_RETRIES : INTENT_RETRIES_PLAIN;
      if (tries > limit) {
        intentRetries.delete(id);
        handledIntents.add(id);
        await stamp({ accepted: false, reasons: ['the host was not ready — try again'] });
        return;
      }
      const timer = setTimeout(() => {
        intentRetryTimers.delete(timer);
        if (stopped) return;
        void handleIntent(id, intent);
      }, INTENT_RETRY_MS);
      intentRetryTimers.add(timer);
      return;
    }
    intentRetries.delete(id);
    if (intent.hold) {
      hold(intent.hold.decisionId, intent.hold.held);
      await stamp({ accepted: true });
      return;
    }
    if (intent.prefs) {
      setSeatPrefs(intent.uid, intent.prefs);
      await stamp({ accepted: true });
      return;
    }
    // A preview intent is read-only: the seat's Target panel asking the
    // engine what it would say. Same seat rule as a command (a seat may
    // only ask about its own hero), but no delve gate — `blockCommand`
    // bars *doing* things, and nothing is done here.
    if (intent.preview) {
      const cmd = intent.preview;
      const why = seatMayIssue(s, intent.uid, cmd);
      if (why) { await stamp({ accepted: false, reasons: [why] }); return; }
      const leg = proposeNow(cmd);
      if (!leg) { await stamp({ accepted: false, reasons: ['the engine is not running'] }); return; }
      // §19: never an enemy's defense number. Own-side targets keep theirs.
      const safe = redactLegalityForParty(leg, id => s.combatants[id]?.side === 'party');
      await stamp({ accepted: true, reasons: [], previewJson: JSON.stringify(safe) });
      return;
    }
    if (!intent.command) { await stamp({ accepted: false, reasons: ['no command'] }); return; }
    // 0.8.367 (lane X): a Discord press — is it a DM's answer the API wrote down? (Read once; the board is re-read after.)
    let asDm = false;
    if (intent.askId && deps.discordAnswer) {
      try { asDm = await deps.discordAnswer(intent); } catch (e) { console.warn('[engine-host] discord answer check', e); }
    }
    const cur = state.value;
    if (!cur || stopped) {
      await stamp({ accepted: false, reasons: ['the host was not ready — try again'] });
      deps.onIntentHandled?.(intent, { accepted: false, reasons: ['the host was not ready — try again'] });
      return;
    }
    const why = seatMayIssue(cur, intent.uid, intent.command, asDm) ?? deps.blockCommand?.(intent.command, cur) ?? null;
    if (why) {
      await stamp({ accepted: false, reasons: [why] });
      deps.onIntentHandled?.(intent, { accepted: false, reasons: [why] });
      return;
    }
    const res = await dispatch(intent.command, { rationale: `seat ${intent.uid}` });
    await stamp({ accepted: res.legality.legal, reasons: res.legality.reasons.slice(0, 4) });
    deps.onIntentHandled?.(intent, { accepted: res.legality.legal, reasons: res.legality.reasons.slice(0, 4) });
  }

  let intentsAttempt = 0;
  function listenIntents(): void {
    intentsUnsub?.();
    intentsUnsub = onSnapshot(query(intentsCol(), where('handled', '==', false)), (snap) => {
      intentsAttempt = 0;
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') continue;
        const data = change.doc.data() as IntentDoc;
        if (data.handled) continue;
        void handleIntent(change.doc.id, data);
      }
    }, (err) => {
      // Terminal listener error (a token race after a reload): re-listen with backoff.
      console.warn('[engine-host] intents listener:', err?.code ?? err);
      intentsUnsub = null;
      if (intentsAttempt < 5 && !stopped) { intentsAttempt += 1; setTimeout(() => { if (!intentsUnsub && !stopped && deps.hasLease()) listenIntents(); }, 1500 * intentsAttempt); }
    });
  }

  // ── Lifecycle ────────────────────────────────────────────────────────

  function onFeed(cb: (events: EncounterEvent[], v: PlayerView) => void): () => void {
    feedListeners.add(cb);
    return () => { feedListeners.delete(cb); };
  }

  /** Create + StartEncounter, publish, and start driving. */
  async function start(s: EncounterSetup, meta: Record<string, unknown> = {}): Promise<void> {
    stop();
    const epoch = lifecycle;
    await flushQueue;
    if (epoch !== lifecycle) throw new Error('Delve start cancelled.');
    state.value = null;
    setup.value = null;
    pending = [];
    lastEmitted = 0;
    resumeError.value = null;
    const initial = createEncounter(s);
    // Stage locally: neither dispatch nor the caller may see a running table
    // until its replay setup is durable. Failure stays stopped and rejects.
    await publishSetup(s, { ...meta, engineSchema: ENGINE_SCHEMA });
    if (epoch !== lifecycle) throw new Error('Delve start cancelled.');
    engineRng = seededRng((crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0);
    brainRng = mulberry32(seedFrom(s.seed, 'brain', Date.now() & 0xffff));
    setup.value = s;
    state.value = initial;
    feedSeq = 0;
    stopped = false;
    running.value = true;
    listenIntents();
    const res = execute(initial, { type: 'StartEncounter', actorId: 'host' }, engineRng);
    apply(res, initial);
    await flush();
    schedulePump();
  }

  /** Resume from the published state (reload, lease takeover). */
  async function resume(): Promise<boolean> {
    // Recovery owns a stopped lifecycle until storage has been read successfully.
    // Retire prior listeners/timers just as start does, including on read failure.
    stop();
    const epoch = lifecycle;
    resumeError.value = null;
    state.value = null;
    setup.value = null;
    try {
      // Already-issued writes cannot be cancelled; settle them before reading.
      await flushQueue;
      if (epoch !== lifecycle) return false;
      // 0.8.365 (lane TB, qa8hyEIR): from the SERVER, never this device's cache. `getDoc` answers from the
      // cache when the connection is slow or down, and a tab taking the run back after its device slept resumed the
      // board it remembered and published it over the turns the other tab had played. A failed read is tried again
      // (the connection usually comes back within seconds of waking) before giving up with the run untouched.
      let st: DocumentSnapshot | null = null;
      let su: DocumentSnapshot | null = null;
      for (let attempt = 0; ; attempt += 1) {
        try {
          [st, su] = await Promise.all([getDocFromServer(engineDoc('state')), getDocFromServer(engineDoc('setup'))]);
          break;
        } catch (err) {
          if (epoch !== lifecycle) return false;
          const code = (err as { code?: string })?.code;
          if (attempt >= 7 || (code !== 'unavailable' && code !== 'deadline-exceeded')) throw err;
          await new Promise(r => setTimeout(r, 2000 + attempt * 1000));
          if (epoch !== lifecycle) return false;
        }
      }
      if (epoch !== lifecycle || !st || !su) return false;
      if (!st.exists()) { resumeError.value = 'The saved delve state is unavailable. Your run has not been changed; try reloading.'; return false; }
      const data = st.data() as { json: string; v: number };
      const parsed = JSON.parse(data.json) as EncounterState;
      const setupData = su.exists() ? su.data() as { json: string; meta?: { engineSchema?: unknown } } : null;
      if (!setupData?.json) { resumeError.value = 'This saved delve is incomplete and cannot resume. Your saved run has not been changed.'; return false; }
      // Persisted definitions belong to their original engine schema. Never
      // silently run them through different semantics or rewrite the old run.
      if (parsed.schema !== ENGINE_SCHEMA || (setupData?.meta?.engineSchema !== undefined && setupData.meta.engineSchema !== ENGINE_SCHEMA)) {
        resumeError.value = 'This delve was saved with a different game version and cannot resume here. Your saved run has not been changed. Start a new delve to use this update.';
        return false;
      }
      // Runs saved before conjurations existed have no field to deserialize.
      parsed.conjurations ??= [];
      setup.value = JSON.parse(setupData.json) as EncounterSetup;
      stopped = false;
      engineRng = seededRng((crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0);
      brainRng = mulberry32(seedFrom(parsed.seed, 'brain', Date.now() & 0xffff));
      state.value = parsed;
      feedSeq = parsed.lastCmd;
      running.value = true;
      listenIntents();
      // Whatever mirrors missed while nobody held the lease.
      try { deps.onApplied([], parsed, new Set(Object.keys(parsed.combatants))); } catch (e) { console.warn('[engine-host] resume mirrors', e); }
      // Stale decision deadlines restart from now.
      clearDeadlines();
      schedulePump();
      return true;
    } catch (e) {
      if (epoch === lifecycle) resumeError.value = 'The saved delve could not be loaded. Your run has not been changed; try reloading.';
      console.warn('[engine-host] resume failed:', e);
      return false;
    }
  }

  /** Adopt a state computed elsewhere (tests / probes). */
  function adopt(s: EncounterState, su: EncounterSetup | null = null): void {
    state.value = s;
    if (su) setup.value = su;
    running.value = true;
  }

  /** Drop the engine this tab was running. A tab that is not running the engine must not keep
   *  answering from a state that has stopped advancing: `useEncounterClient`'s `local` is
   *  `hasLease() && !!host.state.value`, so while the state stayed behind, a stopped or demoted tab
   *  still reported itself local — `propose()` ruled from a frozen board, `view` was projected from
   *  it, and reads like `passives` and `actions` were whatever they had been at the moment the
   *  lease went. Nulling it is what puts such a tab back on the published view, like any seat. */
  function releaseEngine(): void {
    state.value = null;
    setup.value = null;
  }

  function stop(): void {
    lifecycle += 1;
    stopped = true;
    running.value = false;
    intentsUnsub?.();
    intentsUnsub = null;
    clearDeadlines();
    clearAfk();
    for (const t of intentRetryTimers) clearTimeout(t);
    intentRetryTimers.clear();
    intentRetries.clear();
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    releaseEngine();
  }

  /** The lease changed hands: re-kick the pump when we now hold it, and let the engine go when we
   *  do not. Losing the lease is a real handover — another tab owns the board now and ours would
   *  only get staler — so the state goes, and a later promotion resumes it from the run's own
   *  record rather than from what this tab happened to remember. */
  function leaseChanged(): void {
    if (deps.hasLease()) {
      if (!state.value) return;   // nothing to pump yet; `resume()` is what sets it
      if (!intentsUnsub) listenIntents();
      schedulePump();
      return;
    }
    intentsUnsub?.(); intentsUnsub = null; clearDeadlines(); clearAfk();
    releaseEngine();
  }

  return {
    state, setup, actingName, busy, running, publishing, resumeError,
    start, resume, adopt, stop, leaseChanged,
    dispatch, propose: proposeNow, hold, onFeed, flush, setSeatPrefs, windowFor,
    /** For tests: run the pump to quiescence. */
    pump: schedulePump,
    /** For tests: hand the host an intent as its listener would (0.8.367, lane X — the Discord press chain). */
    takeIntent: handleIntent,
  };
}

export type EncounterHost = ReturnType<typeof useEncounterHost>;

/** 0.8.351 (O-TRAITS, DEV only — stripped from builds): a headless probe forces the next die results of a given size by
 *  pushing `{ sides, value }` onto `window.__h4eDiceQueue` (a death save's natural 20, say). Anything else, and every
 *  build, rolls the host's own dice. */
function devQueuedDice(rng: EngineRng): EngineRng {
  return {
    die(sides: number): number {
      const q = (globalThis as unknown as { __h4eDiceQueue?: Array<{ sides: number; value: number }> }).__h4eDiceQueue;
      const i = q ? q.findIndex(x => x.sides === sides) : -1;
      if (q && i >= 0) return q.splice(i, 1)[0].value;
      return rng.die(sides);
    },
  };
}
