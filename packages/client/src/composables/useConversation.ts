/**
 * useConversation — one open conversation (plans/messaging/MESSAGING-PLAN.md, "Messages" / "Reading and presence").
 *
 *   - the thread doc (live; null once you're out of it or it was deleted)
 *   - EVERY message on screen is live (0.8.329): the conversation is a chain of live ranges. The newest range is
 *     anchored at the oldest message of the first page and grows as messages arrive (nothing slides out of it);
 *     each older page, loaded as the reader scrolls up, is a fixed range between two messages. So an edit, a
 *     deletion or a reaction on a message from months ago shows at once. Past MAX_LIVE_PAGES older pages they are
 *     folded into one range, which keeps the number of listeners small; "from the beginning" loads every older
 *     message as one range
 *   - optimistic sends: the row shows at once as "Sending…"; a failed send shows its error with Retry (same message
 *     id, so a send that did land is never written twice) — kept per signed-in account and conversation for the
 *     page's life, so a failure is still there if you switched away and come back; signing out (or another
 *     account signing in to the tab) forgets them
 *   - edit, soft delete and reactions (your own only)
 *   - read receipts ("Seen" / "Seen by N"), the typing line, and the search / reply-jump pager that keeps loading
 *     older pages until it finds a message or reaches the start
 * Marking read is the pane's (it knows about focus and visibility); this composable only reads and writes the
 * conversation.
 */
import { ref, shallowRef, reactive, computed, watch, toValue, onScopeDispose, type MaybeRefOrGetter } from 'vue';
import type { Unsubscribe } from 'firebase/firestore';
import {
  TYPING_WRITE_MS, parseMentions,
  type FirestoreMessageThread, type FirestoreThreadMessage, type OutgoingMessage, type ReactionKey,
} from '@heroic4e/shared';
import {
  watchThread, watchNewestMessages, watchMessageRange, fetchPageBefore, newMessageId, sendMessage, editMessage,
  deleteMessage, setReaction, watchThreadReads, watchTyping, signalTyping, clearTyping, deleteDiscardedUploads,
  type MessageCursor, type SendOptions,
} from '../firebaseMessaging.js';
import {
  mergeConversation, mergeOlder, receiptFor, nextTypingState, typingLabel, typingActive, reactionToggle,
  findMatches, loadUntil, createPendingSends, pendingSendKey,
  type ConversationMessage, type PendingSend, type ReceiptRead, type TypingState,
} from '../utils/messagingView.js';

export interface ConversationTarget { cid: string; tid: string }

/** Older pages kept as separate live ranges before they're folded into one (bounds the listener count). */
export const MAX_LIVE_PAGES = 12;

/** One live range of the conversation: messages from `from` (inclusive; null = the first) to `to` (exclusive). */
interface LiveRange {
  from: MessageCursor | null;
  to: MessageCursor | null;
  messages: FirestoreThreadMessage[];
  unsub: Unsubscribe | null;
  /** Its listener has answered at least once (a fold keeps the old ranges until then). */
  ready: boolean;
}

/**
 * Optimistic sends per signed-in account and conversation (`uid|cid/tid`), for the page's life. Keyed by the uid
 * so another account in the same tab never sees someone else's unsent text, and cleared outright when the
 * signed-in account changes (resetPendingSends).
 */
const pendingSends = createPendingSends(reactive(new Map<string, PendingSend[]>()));
const pendingByThread = pendingSends.map;

/**
 * Forget every optimistic send when the signed-in account changes (sign-out, or another account signing in to this
 * tab). The messaging store calls it on every auth change; every open conversation does too.
 */
export function resetPendingSends(uid: string | null | undefined): void {
  pendingSends.reset(uid);
}

function sendErrorText(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (code === 'permission-denied') return "Not sent: you can't post in this conversation right now.";
  if (code === 'unavailable' || code === 'deadline-exceeded') return 'Not sent: no connection.';
  return 'Not sent.';
}

export function useConversation(
  target: MaybeRefOrGetter<ConversationTarget | null | undefined>,
  opts: {
    /** Who is sending (uid and the name messages go out under). */
    me: () => { uid: string; name: string };
    /** A member's name in this campaign. */
    nameOf: (uid: string) => string;
    /** The conversation's people, for @mentions in sends and edits. */
    participants: () => Array<{ uid: string; name: string }>;
  },
) {
  const thread = ref<FirestoreMessageThread | null>(null);
  /** 'gone' = deleted, or you're no longer in it (the rules answer both the same way). */
  const threadState = ref<'loading' | 'ready' | 'gone'>('loading');
  const live = shallowRef<FirestoreThreadMessage[]>([]);
  const older = shallowRef<FirestoreThreadMessage[]>([]);
  const liveLoaded = ref(false);
  const reachedStart = ref(false);
  const loadingOlder = ref(false);
  const error = ref<string | null>(null);
  const reads = shallowRef<ReceiptRead[]>([]);
  const typing = shallowRef<TypingState>({});
  const now = ref(Date.now());

  let current: ConversationTarget | null = null;
  let generation = 0;
  let unsubs: Unsubscribe[] = [];
  let ticker: ReturnType<typeof setInterval> | null = null;
  let olderInflight: Promise<void> | null = null;
  /**
   * The server has answered the first page, so where the conversation starts is known and the newest range is
   * open. With the persistent cache the first snapshot comes from the cache BEFORE this — paging (and its buttons)
   * waits for it, or a click in that window would do nothing.
   */
  const startKnown = ref(false);
  let lastTypingWrite = 0;
  /** The first paint (the newest page, a sliding window) until the anchored newest range takes over. */
  let bootUnsub: Unsubscribe | null = null;
  /** The newest range: from the first page's oldest message on, open-ended. */
  let newest: LiveRange | null = null;
  /** The older ranges, newest first (ranges[0] ends where the newest range starts). */
  let ranges: LiveRange[] = [];
  /** A fold of several older ranges into one, until its listener answers. */
  let folding: LiveRange | null = null;
  /** The oldest loaded position (null = everything is loaded, or nothing yet). */
  let lowerBound: MessageCursor | null = null;

  /** The optimistic-send key: the signed-in account AND the conversation. */
  const keyOf = (t: ConversationTarget | null) => (t ? pendingSendKey(opts.me().uid, t.cid, t.tid) : '');
  const currentKey = ref('');
  const pending = computed<PendingSend[]>(() => (currentKey.value ? pendingByThread.get(currentKey.value) ?? [] : []));

  function setPending(key: string, list: PendingSend[]) {
    if (!key) return;
    if (list.length) pendingByThread.set(key, list); else pendingByThread.delete(key);
  }

  // Another account in this tab (or signed out): forget every unsent message, and re-key this conversation's.
  watch(() => opts.me().uid, (uid) => {
    resetPendingSends(uid);
    currentKey.value = keyOf(current);
  }, { immediate: true });
  function patchPending(key: string, id: string, patch: Partial<PendingSend>) {
    setPending(key, (pendingByThread.get(key) ?? []).map(p => (p.id === id ? { ...p, ...patch } : p)));
  }
  /** Drop optimistic rows the server now has (with its time). */
  function settlePending() {
    const key = currentKey.value;
    const list = pendingByThread.get(key);
    if (!list?.length) return;
    const landed = new Set(live.value.filter(m => m.createdAt != null).map(m => m.id));
    for (const m of older.value) landed.add(m.id);
    const next = list.filter(p => !landed.has(p.id));
    if (next.length !== list.length) setPending(key, next);
  }

  function stopTicker() { if (ticker) { clearInterval(ticker); ticker = null; } }
  function ensureTicker() {
    if (ticker) return;
    ticker = setInterval(() => {
      now.value = Date.now();
      if (!typingActive(typing.value, now.value, opts.me().uid)) stopTicker();
    }, 1000);
  }

  function stopRanges() {
    bootUnsub?.(); bootUnsub = null;
    newest?.unsub?.(); newest = null;
    for (const r of ranges) r.unsub?.();
    ranges = [];
    folding?.unsub?.(); folding = null;
    lowerBound = null;
  }

  function stop() {
    for (const u of unsubs) u();
    unsubs = [];
    stopRanges();
    stopTicker();
  }

  /** The older ranges' messages (the fold's too while it takes over), de-duplicated, oldest first. */
  function recomputeOlder() {
    const all: FirestoreThreadMessage[] = [];
    for (const r of ranges) all.push(...r.messages);
    if (folding) all.push(...folding.messages);
    older.value = mergeOlder([], all);
  }

  /**
   * The newest range: from `anchor` (the first page's oldest message; null = the whole conversation, when it fits
   * on one page) on, open-ended and live. It replaces the first-paint window once it answers, so a message never
   * slides out of view (or out of live updates) as new ones arrive.
   */
  function openNewest(t: ConversationTarget, gen: number, anchor: MessageCursor | null) {
    const r: LiveRange = { from: anchor, to: null, messages: [], unsub: null, ready: false };
    newest = r;
    lowerBound = anchor;
    r.unsub = watchMessageRange(t.cid, t.tid, anchor, null, (msgs, meta) => {
      if (gen !== generation || newest !== r) return;
      r.messages = msgs;
      if (!r.ready && (!meta.fromCache || msgs.length > 0)) {
        r.ready = true;
        bootUnsub?.(); bootUnsub = null;
      }
      if (r.ready) live.value = msgs;
      error.value = null;
      settlePending();
    }, rangeError(gen));
  }

  /** Keep an older range live; it replaces its messages on every answer. */
  function watchRange(t: ConversationTarget, gen: number, r: LiveRange, onFirst?: () => void, onFail?: () => void) {
    r.unsub = watchMessageRange(t.cid, t.tid, r.from, r.to, (msgs, meta) => {
      if (gen !== generation) return;
      r.messages = msgs;
      if (!r.ready && (!meta.fromCache || msgs.length > 0)) { r.ready = true; onFirst?.(); }
      recomputeOlder();
      settlePending();
    }, (e) => { rangeError(gen)(e); onFail?.(); });
  }

  /**
   * Fold every older range into one [oldest start, newest range's start) once there are more than MAX_LIVE_PAGES
   * (or on "from the beginning", with `from` null). The old ranges stay on screen and live until the fold answers.
   */
  function fold(t: ConversationTarget, gen: number, from: MessageCursor | null) {
    if (!newest) return;
    folding?.unsub?.();
    const f: LiveRange = { from, to: newest.from, messages: [...older.value], unsub: null, ready: false };
    folding = f;
    watchRange(t, gen, f, () => {
      if (folding !== f) return;
      for (const r of ranges) r.unsub?.();
      ranges = [f];
      folding = null;
      recomputeOlder();
    });
  }

  function rangeError(gen: number) {
    return (e: { code?: string; message: string }) => {
      if (gen !== generation) return;
      error.value = e.code === 'permission-denied'
        ? "You can't read this conversation."
        : "Couldn't load messages. Check your connection.";
    };
  }

  function reset() {
    thread.value = null;
    threadState.value = 'loading';
    live.value = [];
    older.value = [];
    liveLoaded.value = false;
    reachedStart.value = false;
    loadingOlder.value = false;
    error.value = null;
    reads.value = [];
    typing.value = {};
    olderInflight = null;
    startKnown.value = false;
    lastTypingWrite = 0;
  }

  function start(t: ConversationTarget, gen: number) {
    unsubs.push(watchThread(t.cid, t.tid, (th) => {
      if (gen !== generation) return;
      thread.value = th;
      threadState.value = th ? 'ready' : 'gone';
    }));
    // The first paint: the newest page. Once the server has answered, the anchored newest range takes over.
    bootUnsub = watchNewestMessages(t.cid, t.tid, (msgs, meta) => {
      if (gen !== generation) return;
      if (!newest?.ready) live.value = msgs;
      if (!meta.fromCache || msgs.length > 0) liveLoaded.value = true;
      // "the start" is only known from the server: the cache may hold fewer messages than exist
      if (!startKnown.value && !meta.fromCache) {
        const anchor = meta.full ? meta.oldest : null;
        if (!anchor) reachedStart.value = true;
        openNewest(t, gen, anchor);
        startKnown.value = true;
      }
      error.value = null;
      settlePending();
    }, (e) => {
      if (gen !== generation) return;
      liveLoaded.value = true;
      rangeError(gen)(e);
    });
    unsubs.push(watchThreadReads(t.cid, t.tid, (r) => { if (gen === generation) reads.value = r; }));
    unsubs.push(watchTyping(t.cid, t.tid, (docs) => {
      if (gen !== generation) return;
      const n = Date.now();
      typing.value = nextTypingState(typing.value, docs, n);
      now.value = n;
      if (typingActive(typing.value, n, opts.me().uid)) ensureTicker();
    }));
  }

  watch(() => {
    const t = toValue(target);
    return t && t.cid && t.tid ? `${t.cid}/${t.tid}` : '';
  }, (key) => {
    stopTypingFor(current);
    stop();
    generation++;
    reset();
    if (!key) { current = null; currentKey.value = ''; return; }
    const i = key.indexOf('/');
    current = { cid: key.slice(0, i), tid: key.slice(i + 1) };
    currentKey.value = keyOf(current);
    start(current, generation);
  }, { immediate: true });

  onScopeDispose(() => {
    stopTypingFor(current);
    stop();
  });

  /** The whole timeline on screen, oldest first. */
  const messages = computed<ConversationMessage[]>(() => mergeConversation(older.value, live.value, pending.value));
  /** The newest message the server has (what "mark read" points at). */
  const lastServerMessage = computed<ConversationMessage | null>(() => {
    const list = messages.value;
    for (let i = list.length - 1; i >= 0; i--) if (list[i].at != null) return list[i];
    return null;
  });
  // Paging needs the server's answer (startKnown): until then the buttons and the scroll auto-load stay off.
  const hasOlder = computed(() => liveLoaded.value && startKnown.value && !reachedStart.value);

  // ── Paging ────────────────────────────────────────────────

  /** Load the page of messages before the oldest one on screen, and keep it live. */
  function loadOlder(): Promise<void> {
    if (olderInflight) return olderInflight;
    const t = current;
    if (!t || reachedStart.value || !startKnown.value) return Promise.resolve();
    const before = lowerBound;
    if (!before) { reachedStart.value = true; return Promise.resolve(); }
    const gen = generation;
    loadingOlder.value = true;
    const run = fetchPageBefore(t.cid, t.tid, before).then((res) => {
      if (gen !== generation) return;
      // At the start the range is open-ended downwards: everything before `before`.
      const from = res.reachedStart ? null : res.oldest;
      const r: LiveRange = { from, to: before, messages: res.messages, unsub: null, ready: false };
      ranges = [...ranges, r];
      lowerBound = from;
      if (res.reachedStart) reachedStart.value = true;
      recomputeOlder();
      watchRange(t, gen, r);
      if (ranges.length > MAX_LIVE_PAGES) fold(t, gen, from);
    }).catch(() => {
      if (gen === generation) error.value = "Couldn't load older messages. Check your connection.";
    }).finally(() => {
      if (gen === generation) { loadingOlder.value = false; olderInflight = null; }
    });
    olderInflight = run;
    return run;
  }

  /**
   * "From the beginning": every older message as one live range, down to the first message. Resolves once it's on
   * screen (the old pages stay until then).
   */
  /** Resolves once the server has answered this conversation's first page (or the conversation changes / 20 s). */
  function whenStartKnown(): Promise<void> {
    if (startKnown.value) return Promise.resolve();
    const gen = generation;
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => { stopWatch(); resolve(); }, 20_000);
      const stopWatch = watch(() => startKnown.value || gen !== generation, (done) => {
        if (!done) return;
        clearTimeout(timer);
        stopWatch();
        resolve();
      });
    });
  }

  async function loadAll(): Promise<void> {
    await whenStartKnown();
    if (olderInflight) await olderInflight;
    const t = current;
    if (!t || !startKnown.value || !newest) return;
    if (reachedStart.value && ranges.every(r => r.ready)) return;
    if (!newest.from) { reachedStart.value = true; return; }
    const gen = generation;
    loadingOlder.value = true;
    await new Promise<void>((resolve) => {
      if (!newest) { resolve(); return; }
      folding?.unsub?.();
      const f: LiveRange = { from: null, to: newest.from, messages: [...older.value], unsub: null, ready: false };
      folding = f;
      const done = () => { if (gen === generation) loadingOlder.value = false; resolve(); };
      watchRange(t, gen, f, () => {
        if (folding === f) {
          for (const r of ranges) r.unsub?.();
          ranges = [f];
          folding = null;
          lowerBound = null;
          reachedStart.value = true;
          recomputeOlder();
        }
        done();
      }, done);
    });
  }

  const pager = {
    atStart: () => reachedStart.value,
    loadOlder,
    count: () => older.value.length + live.value.length,
  };

  /** Make sure a message is on screen (a reply chip's original), loading older pages as needed. */
  function ensureLoaded(messageId: string): Promise<boolean> {
    return loadUntil(() => messages.value.some(m => m.id === messageId), pager);
  }

  /**
   * In-conversation search: keep loading older pages until a match that isn't in `known` turns up, or the start is
   * reached. Resolves to every match on screen, newest first.
   */
  async function searchOlder(query: string, known: ReadonlySet<string> = new Set()): Promise<string[]> {
    await loadUntil(() => findMatches(messages.value, query).some(id => !known.has(id)), pager);
    return findMatches(messages.value, query);
  }

  // ── Sending and changing messages ─────────────────────────

  function mentionsIn(text: string): string[] {
    const me = opts.me().uid;
    return parseMentions(text, opts.participants()).filter(u => u !== me);
  }

  async function attempt(key: string, t: ConversationTarget, id: string): Promise<void> {
    const p = (pendingByThread.get(key) ?? []).find(x => x.id === id);
    if (!p) return;
    patchPending(key, id, { status: 'sending', error: null });
    try {
      await sendMessage(t.cid, t.tid, id, { uid: p.message.senderUid, name: p.message.senderName }, p.draft, p.options ?? {});
      patchPending(key, id, { status: 'sent' });
      if (key === currentKey.value) settlePending();
    } catch (e) {
      patchPending(key, id, { status: 'failed', error: sendErrorText(e) });
    }
  }

  /**
   * Send a message (optimistic). Mentions are worked out from the text when the draft has none. `options` ride with
   * the pending row, so a retry repeats them (a handout share's access goes with the message, never before it).
   */
  async function send(draft: OutgoingMessage, options: SendOptions = {}): Promise<string | null> {
    const t = current;
    const me = opts.me();
    if (!t || !me.uid) return null;
    const key = keyOf(t);
    const full: OutgoingMessage = { ...draft, mentions: draft.mentions ?? mentionsIn(draft.text) };
    const id = newMessageId(t.cid, t.tid);
    const message: FirestoreThreadMessage = {
      id, senderUid: me.uid, senderName: me.name.slice(0, 80), createdAt: null,
      kind: full.kind, text: full.text, attachments: full.attachments ?? [], share: full.share ?? null,
      roll: full.roll ?? null, replyTo: full.replyTo ?? null, mentions: full.mentions ?? [],
      reactions: {}, editedAt: null, deleted: false,
    };
    setPending(key, [...(pendingByThread.get(key) ?? []), { id, message, draft: full, options, status: 'sending', error: null, queuedAt: Date.now() }]);
    stopTypingFor(t);
    await attempt(key, t, id);
    return id;
  }

  /** Retry a failed send with the same message id. */
  function retry(id: string): void {
    const t = current;
    if (t) void attempt(keyOf(t), t, id);
  }

  /**
   * Give up on a failed send. Its uploaded files are deleted again (0.8.349), unless the server turns out to have the
   * message after all; the daily sweep catches anything this misses (offline, a closed tab).
   */
  function discard(id: string): void {
    const key = currentKey.value;
    const t = current;
    const p = (pendingByThread.get(key) ?? []).find(x => x.id === id);
    setPending(key, (pendingByThread.get(key) ?? []).filter(x => x.id !== id));
    if (t && p && p.status === 'failed' && p.draft.attachments?.length) {
      void deleteDiscardedUploads(t.cid, t.tid, id, p.draft.attachments).catch(() => { /* the sweep has it */ });
    }
  }

  // Every loaded range is live, so these need no local copy-editing: the SDK shows your change in the listening
  // range at once (latency compensation) and everyone else's when it lands.
  async function edit(messageId: string, text: string): Promise<void> {
    const t = current;
    if (!t) return;
    await editMessage(t.cid, t.tid, messageId, text, mentionsIn(text));
  }

  async function remove(messageId: string): Promise<void> {
    const t = current;
    if (!t) return;
    await deleteMessage(t.cid, t.tid, messageId);
  }

  /** Toggle YOUR reaction under `key`. */
  async function react(messageId: string, key: ReactionKey): Promise<void> {
    const t = current;
    const uid = opts.me().uid;
    const m = messages.value.find(x => x.id === messageId);
    if (!t || !uid || !m) return;
    await setReaction(t.cid, t.tid, messageId, key, uid, reactionToggle(m.reactions, key, uid));
  }

  // ── Receipts and typing ───────────────────────────────────

  const receipt = computed(() => (thread.value
    ? receiptFor({
      kind: thread.value.kind,
      myUid: opts.me().uid,
      messages: messages.value,
      reads: reads.value,
      participantUids: thread.value.participantUids,
      nameOf: opts.nameOf,
    })
    : null));

  const typingText = computed(() => typingLabel(typing.value, now.value, opts.me().uid, opts.nameOf));

  /** Call on every composer change: writes the typing signal at most every TYPING_WRITE_MS. */
  function noteTyping(): void {
    const t = current;
    const uid = opts.me().uid;
    if (!t || !uid) return;
    const n = Date.now();
    if (n - lastTypingWrite < TYPING_WRITE_MS) return;
    lastTypingWrite = n;
    signalTyping(t.cid, t.tid, uid).catch(() => { /* not a participant any more, or offline */ });
  }

  function stopTypingFor(t: ConversationTarget | null): void {
    const uid = opts.me().uid;
    if (!t || !uid || !lastTypingWrite) return;
    lastTypingWrite = 0;
    void clearTyping(t.cid, t.tid, uid);
  }

  /** Composer sent or lost focus: clear the typing signal. */
  function stopTyping(): void { stopTypingFor(current); }

  return {
    thread, threadState, messages, lastServerMessage, liveLoaded, reachedStart, hasOlder, loadingOlder, error,
    loadOlder, loadAll, ensureLoaded, searchOlder,
    send, retry, discard, edit, remove, react,
    reads, receipt, typingText, noteTyping, stopTyping,
  };
}
