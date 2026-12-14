<script setup lang="ts">
/**
 * ConversationPane — one open conversation: the header (title or the other people, search, settings), the
 * messages (newest 50 first, then "Load older"; live; day separators), the typing line, the composer.
 *
 *   - marks the conversation read when it opens and when a message arrives, while the tab is visible and the
 *     window has focus (store.markRead: the receipt, the inbox row's unread → 0, the bell doc)
 *   - arriving messages are announced through an aria-live="polite" region; focus moves into the conversation
 *     when it opens (the composer on a mouse/keyboard device, the heading on touch, so no keyboard pops up)
 *   - in-conversation search keeps loading older pages until it finds the text or reaches the start
 *   - a reply chip jumps to the original, loading older pages if it isn't on screen
 *   - a handout the DM team shares here is also shared with everyone in the conversation (its sharedWith), so
 *     the existing handout notification tells them and they can open it
 *   - every name on screen is resolved from the uid (nameIn): the member row, then the thread's departedNames
 *     ("Mira (left)"), and a message's stored senderName only when nothing else knows the uid
 */
import { ref, computed, watch, nextTick, onMounted, onUnmounted, useId } from 'vue';
import {
  SEND_BLOCK_TEXT, directThreadUids, previewOf,
  type OutgoingMessage, type ReactionKey, type ReplyRef, type MessageAttachment, type MessageShare,
} from '@heroic4e/shared';
import { useAuthStore } from '../../stores/auth.js';
import { useMessagingStore } from '../../stores/messaging.js';
import { useCampaignMessaging } from '../../composables/useCampaignMessaging.js';
import { useConversation } from '../../composables/useConversation.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';
import {
  dayKey, dayLabel, departedNamesOf, findMatches, replyRefFor, replyViewFor, threadTitle,
  type ConversationMessage, type ReplyView,
} from '../../utils/messagingView.js';
import MessageItem from './MessageItem.vue';
import Composer from './Composer.vue';
import ConversationSettings from './ConversationSettings.vue';
import ReportMessageDialog from './ReportMessageDialog.vue';

const props = defineProps<{
  cid: string;
  tid: string;
  compact?: boolean;
  /** One-pane layouts: show the ← back button. */
  showBack?: boolean;
  /** Shown under the title (the /messages page, where conversations from every campaign mix). */
  campaignName?: string;
}>();

const emit = defineEmits<{
  back: [];
  /** You left, deleted or hid it. */
  closed: [];
}>();

const auth = useAuthStore();
const store = useMessagingStore();
const toast = useToast();
const uid = useId();
const ctx = useCampaignMessaging(() => props.cid);
const myUid = computed(() => auth.currentUser?.uid ?? '');

/**
 * The name shown for a uid in this conversation: the member row, then the thread's departedNames as
 * "Mira (left)", then `stored` (a message's own senderName) only when nothing else knows the uid.
 */
function nameIn(uid: string, stored?: string | null): string {
  return ctx.nameFor(uid, { departed: departedNamesOf(conv.thread.value), stored });
}

const conv = useConversation(() => ({ cid: props.cid, tid: props.tid }), {
  me: () => ({ uid: myUid.value, name: ctx.myName.value }),
  nameOf: u => nameIn(u),
  participants: () => ctx.participantsOf(conv.thread.value),
});
const thread = conv.thread;
const row = computed(() => store.rowFor(props.cid, props.tid));

/** A message's sender as shown (never its stored senderName first). */
function senderNameOf(m: ConversationMessage): string {
  return nameIn(m.senderUid, m.senderName);
}

/** The messages on screen by id, so a reply chip shows its original as it is now. */
const messagesById = computed(() => new Map(conv.messages.value.map(m => [m.id, m] as const)));
function replyOf(m: ConversationMessage): ReplyView | null {
  if (!m.replyTo) return null;
  return replyViewFor(m.replyTo, messagesById.value.get(m.replyTo.id), (u, stored) => nameIn(u, stored));
}

// ── Title ──────────────────────────────────────────────────

const others = computed(() => {
  const t = thread.value;
  if (!t) return [] as string[];
  const o = t.participantUids.filter(u => u !== myUid.value);
  if (t.kind === 'direct' && o.length === 0) return (directThreadUids(t.id) ?? []).filter(u => u !== myUid.value);
  return o;
});
const title = computed(() => {
  const t = thread.value;
  if (!t) return row.value?.title || (row.value?.kind === 'dmteam' ? 'DM team' : 'Conversation');
  return threadTitle(t.kind, t.title, others.value.map(u => nameIn(u)));
});
const subtitle = computed(() => {
  const t = thread.value;
  const parts: string[] = [];
  if (t?.kind === 'direct') {
    const other = others.value[0];
    const inCampaign = other && ctx.members.value.some(m => m.uid === other);
    if (other && !inCampaign && ctx.ready.value) parts.push('Left the campaign');
    else if (other) {
      const r = ctx.roleOf(other);
      parts.push(r === 'dm' ? 'DM' : r === 'co-dm' ? 'Co-DM' : r === 'spectator' ? 'Spectator' : 'Player');
    }
  } else if (t) {
    parts.push(t.participantUids.map(u => (u === myUid.value ? 'You' : nameIn(u))).join(', '));
  }
  if (props.campaignName) parts.push(props.campaignName);
  return parts.filter(Boolean).join(' · ');
});

// ── Who can do what ────────────────────────────────────────

const gone = computed(() => conv.threadState.value === 'gone');
const inThread = computed(() => !!thread.value?.participantUids.includes(myUid.value));
const blockText = computed<string | null>(() => {
  const t = thread.value;
  if (!t || !ctx.ready.value) return null;
  const b = ctx.sendBlockFor(t);
  return b ? SEND_BLOCK_TEXT[b] : null;
});
const composerLoading = computed(() => !ctx.ready.value || !thread.value);
const canSend = computed(() => !blockText.value && !composerLoading.value);
const canReact = computed(() => inThread.value && ctx.ready.value && !!ctx.me.value);

// ── The timeline ───────────────────────────────────────────

interface Row {
  key: string;
  day?: string;
  m?: ConversationMessage;
  showSender?: boolean;
}

const rows = computed<Row[]>(() => {
  const out: Row[] = [];
  let lastDay = '';
  let prev: ConversationMessage | null = null;
  for (const m of conv.messages.value) {
    const at = m.at ?? m.localAt ?? Date.now();
    const d = dayKey(at);
    if (d !== lastDay) {
      out.push({ key: `day-${d}`, day: dayLabel(at) });
      lastDay = d;
      prev = null;
    }
    const prevAt = prev ? (prev.at ?? prev.localAt ?? at) : at;
    const showSender = !prev || prev.senderUid !== m.senderUid || prev.kind === 'system' || at - prevAt > 5 * 60_000;
    out.push({ key: m.id, m, showSender });
    prev = m;
  }
  return out;
});

// ── Scrolling ──────────────────────────────────────────────

const listEl = ref<HTMLElement | null>(null);
const atBottom = ref(true);
const newBelow = ref(0);
/** More than a screen above the newest message: offer "Latest". */
const farUp = ref(false);
/** Load the next older page when the reader scrolls within this many pixels of the top. */
const AUTOLOAD_PX = 240;

function onScroll(): void {
  const el = listEl.value;
  if (!el) return;
  const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  atBottom.value = fromBottom < 80;
  farUp.value = fromBottom > el.clientHeight;
  if (atBottom.value) newBelow.value = 0;
  // Scrolling back up reads further back on its own: the next older page loads (and stays live) as the top nears.
  if (el.scrollTop < AUTOLOAD_PX && conv.hasOlder.value && !conv.loadingOlder.value && !searching.value) void loadOlder();
}

function scrollToBottom(smooth = false): void {
  const el = listEl.value;
  if (!el) return;
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  newBelow.value = 0;
  atBottom.value = true;
}

let firstScrollDone = false;
watch(() => {
  const list = conv.messages.value;
  return list.length ? list[list.length - 1].id : '';
}, async (id, prevId) => {
  if (!id) return;
  const list = conv.messages.value;
  const last = list[list.length - 1];
  await nextTick();
  if (!firstScrollDone) { firstScrollDone = true; scrollToBottom(); return; }
  if (atBottom.value || last.senderUid === myUid.value) scrollToBottom(true);
  else if (id !== prevId) newBelow.value++;
});

// Stay pinned to the newest message while the content or the pane changes size (an image decoding, the "Seen"
// line landing, the composer growing to a second line) — but only when the reader was already at the bottom.
const itemsEl = ref<HTMLElement | null>(null);
watch([listEl, itemsEl], ([list, items], _prev, onCleanup) => {
  if (!list || !items || typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(() => {
    if (atBottom.value && listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight;
  });
  ro.observe(list);
  ro.observe(items);
  onCleanup(() => ro.disconnect());
});

async function loadOlder(): Promise<void> {
  const el = listEl.value;
  const prevHeight = el?.scrollHeight ?? 0;
  const prevTop = el?.scrollTop ?? 0;
  await conv.loadOlder();
  await nextTick();
  // keep the reader where they were: the new page lands above
  if (el) el.scrollTop = el.scrollHeight - prevHeight + prevTop;
}

/** "From the beginning": the whole conversation, then the first message. */
const loadingAll = ref(false);
async function fromTheBeginning(): Promise<void> {
  if (loadingAll.value) return;
  loadingAll.value = true;
  try { await conv.loadAll(); } finally { loadingAll.value = false; }
  await nextTick();
  const el = listEl.value;
  if (!el) return;
  el.scrollTo({ top: 0, behavior: 'auto' });
  el.focus({ preventScroll: true });
}

const flashId = ref<string | null>(null);

async function revealMessage(id: string): Promise<void> {
  await nextTick();
  const el = listEl.value?.querySelector<HTMLElement>(`[data-mid="${CSS.escape(id)}"]`);
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

async function jumpTo(id: string): Promise<void> {
  const found = await conv.ensureLoaded(id);
  if (!found) { toast.info("The original message isn't available any more."); return; }
  await revealMessage(id);
  flashId.value = id;
  setTimeout(() => { if (flashId.value === id) flashId.value = null; }, 2200);
}

// ── Search ─────────────────────────────────────────────────

const searchOpen = ref(false);
const searchQ = ref('');
const searchRan = ref('');
const searching = ref(false);
const matchId = ref<string | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);
const matches = computed(() => (searchRan.value ? findMatches(conv.messages.value, searchRan.value) : []));
const matchIndex = computed(() => (matchId.value ? matches.value.indexOf(matchId.value) : -1));

const searchStatus = computed(() => {
  if (searching.value) return 'Searching older messages…';
  if (!searchRan.value) return '';
  if (matches.value.length === 0) return 'No matches in this conversation.';
  return `${Math.max(1, matchIndex.value + 1)} of ${matches.value.length}${conv.reachedStart.value ? '' : '+'}`;
});

async function toggleSearch(): Promise<void> {
  if (searchOpen.value) { closeSearch(); return; }
  searchOpen.value = true;
  await nextTick();
  searchInput.value?.focus();
}

function closeSearch(): void {
  searchOpen.value = false;
  searchQ.value = '';
  searchRan.value = '';
  matchId.value = null;
}

async function runSearch(): Promise<void> {
  const q = searchQ.value.trim();
  if (!q) { searchRan.value = ''; matchId.value = null; return; }
  searching.value = true;
  searchRan.value = q;
  try {
    const found = await conv.searchOlder(q);
    matchId.value = found[0] ?? null;
  } finally {
    searching.value = false;
  }
  if (matchId.value) await revealMessage(matchId.value);
}

async function olderMatch(): Promise<void> {
  const i = matchIndex.value;
  if (i >= 0 && i < matches.value.length - 1) {
    matchId.value = matches.value[i + 1];
    await revealMessage(matchId.value);
    return;
  }
  if (conv.reachedStart.value || !searchRan.value) return;
  searching.value = true;
  try {
    const found = await conv.searchOlder(searchRan.value, new Set(matches.value));
    const next = found[i + 1];
    if (next) matchId.value = next;
  } finally {
    searching.value = false;
  }
  if (matchId.value) await revealMessage(matchId.value);
}

async function newerMatch(): Promise<void> {
  const i = matchIndex.value;
  if (i > 0) {
    matchId.value = matches.value[i - 1];
    await revealMessage(matchId.value);
  }
}

function onSearchKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(); return; }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (searchRan.value && searchRan.value === searchQ.value.trim()) void (e.shiftKey ? newerMatch() : olderMatch());
    else void runSearch();
  }
}

// ── Marking read ───────────────────────────────────────────

const pageVisible = ref(typeof document === 'undefined' || document.visibilityState === 'visible');
const windowFocused = ref(typeof document === 'undefined' || document.hasFocus());
function onVisibility(): void { pageVisible.value = document.visibilityState === 'visible'; }
function onFocus(): void { windowFocused.value = true; }
function onBlur(): void { windowFocused.value = false; }
onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onBlur);
});
onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('blur', onBlur);
});

/** On screen at all (a host that hides this pane with display:none must not mark anything read). */
function shown(): boolean {
  return !!listEl.value && listEl.value.getClientRects().length > 0;
}

let lastMarked = '';
function maybeMarkRead(): void {
  const last = conv.lastServerMessage.value;
  if (!last || !pageVisible.value || !windowFocused.value || !inThread.value || !shown()) return;
  const unread = store.unreadFor(props.cid, props.tid);
  if (last.id === lastMarked && unread === 0) return;
  if (lastMarked && last.senderUid === myUid.value && unread === 0) return; // your own send: nothing new to read
  lastMarked = last.id;
  store.markRead(props.cid, props.tid, last.id).catch(() => { lastMarked = ''; });
}
watch(
  [() => conv.lastServerMessage.value?.id, pageVisible, windowFocused, inThread, () => store.unreadFor(props.cid, props.tid)],
  () => { void nextTick(maybeMarkRead); },
  { immediate: true },
);

// ── Announcing arrivals, focusing on open ──────────────────

const announcement = ref('');
let newestSeenAt = 0;
let announcerPrimed = false;
watch(conv.messages, (list) => {
  const latest = list.reduce((mx, m) => Math.max(mx, m.at ?? 0), 0);
  if (!announcerPrimed) {
    if (conv.liveLoaded.value) { announcerPrimed = true; newestSeenAt = latest; }
    return;
  }
  const fresh = list.filter(m => (m.at ?? 0) > newestSeenAt && m.senderUid !== myUid.value);
  newestSeenAt = Math.max(newestSeenAt, latest);
  if (fresh.length) {
    announcement.value = fresh
      .map(m => (m.kind === 'system' ? m.text : `${senderNameOf(m)}: ${previewOf(m)}`))
      .join('. ');
  }
});

const headingEl = ref<HTMLElement | null>(null);
const composerRef = ref<InstanceType<typeof Composer> | null>(null);
let focusedOnOpen = false;
watch(() => conv.liveLoaded.value && ctx.ready.value, async (ok) => {
  if (!ok || focusedOnOpen) return;
  focusedOnOpen = true;
  await nextTick();
  const finePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches;
  if (finePointer && canSend.value && composerRef.value) composerRef.value.focus();
  else headingEl.value?.focus();
}, { immediate: true });

// ── Actions ────────────────────────────────────────────────

const replyTo = ref<ReplyRef | null>(null);

function startReply(m: ConversationMessage): void {
  replyTo.value = replyRefFor(m, senderNameOf(m));
  composerRef.value?.focus();
}

async function onSend(p: { text: string; attachments: MessageAttachment[]; share: MessageShare | null; replyTo: ReplyRef | null }): Promise<void> {
  const t = thread.value;
  if (!t) return;
  // A DM's handout share gives the recipients access IN THE SAME transaction as the message (0.8.349): the card
  // opens for them the moment it lands, and a send that fails shares nothing.
  const grantMaterialTo = p.share?.type === 'material' && ctx.isDmTeam.value
    ? t.participantUids.filter(u => u !== myUid.value)
    : [];
  const draft: OutgoingMessage = {
    kind: p.share ? 'share' : 'text',
    text: p.text,
    attachments: p.attachments,
    share: p.share,
    replyTo: p.replyTo,
  };
  const sending = conv.send(draft, grantMaterialTo.length ? { grantMaterialTo } : {});
  await nextTick();
  scrollToBottom(true);
  await sending;
}

async function onSave(m: ConversationMessage, text: string): Promise<void> {
  try { await conv.edit(m.id, text); } catch { toast.error("Couldn't save the edit. Check your connection."); }
}

async function onDelete(m: ConversationMessage): Promise<void> {
  const ok = await confirmDialog({
    title: 'Delete this message?',
    message: 'It shows as "Message deleted" for everyone, and its attachments are removed. This cannot be undone.',
    confirmLabel: 'Delete',
  });
  if (!ok) return;
  try { await conv.remove(m.id); } catch { toast.error("Couldn't delete it. Check your connection."); }
}

async function onReact(m: ConversationMessage, key: ReactionKey): Promise<void> {
  try { await conv.react(m.id, key); } catch { toast.error("Couldn't change your reaction."); }
}

const reportOpen = ref(false);
const reportTarget = ref<ConversationMessage | null>(null);
function onReport(m: ConversationMessage): void {
  reportTarget.value = m;
  reportOpen.value = true;
}

const settingsOpen = ref(false);
</script>

<template>
  <section class="cp" :class="{ 'cp--compact': compact }" :aria-labelledby="`${uid}-title`">
    <header class="cp-head">
      <button v-if="showBack" type="button" class="cp-icon" aria-label="Back to conversations" @click="emit('back')">←</button>
      <div class="cp-titles">
        <h2 :id="`${uid}-title`" ref="headingEl" class="cp-title" tabindex="-1">{{ title }}</h2>
        <p v-if="subtitle" class="cp-sub">{{ subtitle }}</p>
      </div>
      <!-- Read the whole conversation from its first message (always reachable: the top of the list auto-loads). -->
      <button
        v-if="!gone && conv.hasOlder.value"
        type="button"
        class="cp-icon cp-from-start"
        aria-label="From the beginning"
        title="From the beginning: load the whole conversation and go to its first message"
        :disabled="loadingAll"
        @click="fromTheBeginning"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14" /><path d="M12 20V9" /><path d="M7 13l5-5 5 5" /></svg>
      </button>
      <button
        type="button"
        class="cp-icon"
        :aria-pressed="searchOpen"
        aria-label="Search this conversation"
        title="Search this conversation"
        :disabled="gone"
        @click="toggleSearch"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" /></svg>
      </button>
      <button
        v-if="thread"
        type="button"
        class="cp-icon"
        aria-label="Conversation settings"
        title="Conversation settings"
        @click="settingsOpen = true"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
      </button>
    </header>

    <div v-if="searchOpen" class="cp-search" role="search">
      <label class="sr-only" :for="`${uid}-search`">Search this conversation</label>
      <input
        :id="`${uid}-search`"
        ref="searchInput"
        v-model="searchQ"
        type="search"
        class="cp-search-input"
        placeholder="Search messages"
        autocomplete="off"
        @keydown="onSearchKey"
      />
      <span class="cp-search-status" aria-live="polite">{{ searchStatus }}</span>
      <button type="button" class="cp-icon cp-icon--sm" aria-label="Older match" title="Older match" :disabled="searching || !searchRan" @click="olderMatch">↑</button>
      <button type="button" class="cp-icon cp-icon--sm" aria-label="Newer match" title="Newer match" :disabled="searching || matchIndex <= 0" @click="newerMatch">↓</button>
      <button type="button" class="cp-icon cp-icon--sm" aria-label="Close search" @click="closeSearch">✕</button>
    </div>

    <div v-if="gone" class="cp-gone" role="status">
      This conversation isn't available — it was deleted, or you're no longer in it.
      <button v-if="showBack" type="button" class="cp-link" @click="emit('back')">Back to conversations</button>
    </div>

    <template v-else>
      <div
        ref="listEl"
        class="cp-list"
        tabindex="-1"
        role="region"
        :aria-label="`Messages: ${title}`"
        @scroll.passive="onScroll"
      >
        <div class="cp-top">
          <button v-if="conv.hasOlder.value" type="button" class="cp-older" :disabled="conv.loadingOlder.value" @click="loadOlder">
            {{ conv.loadingOlder.value ? 'Loading…' : 'Load older messages' }}
          </button>
          <p v-else-if="conv.liveLoaded.value && conv.messages.value.length" class="cp-start">The start of the conversation</p>
        </div>

        <p v-if="!conv.liveLoaded.value" class="cp-note">Loading messages…</p>
        <p v-else-if="conv.error.value" class="cp-note cp-note--err" role="alert">{{ conv.error.value }}</p>
        <p v-else-if="conv.messages.value.length === 0" class="cp-note">No messages yet.</p>

        <div ref="itemsEl" class="cp-items" role="list">
          <template v-for="r in rows" :key="r.key">
            <div v-if="r.day" class="cp-day" role="listitem"><span>{{ r.day }}</span></div>
            <MessageItem
              v-else-if="r.m"
              :message="r.m"
              :my-uid="myUid"
              :cid="cid"
              :show-sender="!!r.showSender"
              :sender-name="senderNameOf(r.m)"
              :reply="replyOf(r.m)"
              :receipt="conv.receipt.value && conv.receipt.value.messageId === r.m.id ? conv.receipt.value : null"
              :highlight="searchRan"
              :current="r.m.id === flashId || r.m.id === matchId"
              :can-send="canSend"
              :can-react="canReact"
              :is-dm-team="ctx.isDmTeam.value"
              :show-other-characters="ctx.showOtherCharacters.value"
              :name-of="nameIn"
              @reply="startReply(r.m)"
              @react="key => onReact(r.m!, key)"
              @save="text => onSave(r.m!, text)"
              @delete="onDelete(r.m)"
              @report="onReport(r.m)"
              @jump="jumpTo"
              @retry="conv.retry(r.m.id)"
              @discard="conv.discard(r.m.id)"
            />
          </template>
        </div>
      </div>

      <div class="cp-foot">
        <button v-if="newBelow" type="button" class="cp-newpill" @click="scrollToBottom(true)">
          {{ newBelow }} new message{{ newBelow === 1 ? '' : 's' }} ↓
        </button>
        <button v-else-if="farUp" type="button" class="cp-newpill cp-newpill--quiet" @click="scrollToBottom(false)">
          Latest ↓
        </button>
        <div class="cp-typing">{{ conv.typingText.value ?? '' }}</div>
      </div>

      <Composer
        ref="composerRef"
        :cid="cid"
        :tid="tid"
        :my-uid="myUid"
        :participants="ctx.participantsOf(thread)"
        :blocked="blockText"
        :loading="composerLoading"
        :is-dm-team="ctx.isDmTeam.value"
        :my-character-ids="ctx.myCharacterIds.value"
        :reply-to="replyTo"
        :compact="compact"
        @send="onSend"
        @typing="conv.noteTyping()"
        @stop-typing="conv.stopTyping()"
        @cancel-reply="replyTo = null"
      />
    </template>

    <div class="sr-only" aria-live="polite" aria-atomic="true">{{ announcement }}</div>

    <ConversationSettings
      v-if="thread && settingsOpen"
      v-model:open="settingsOpen"
      :cid="cid"
      :tid="tid"
      :thread="thread"
      :title="title"
      @closed="emit('closed')"
    />
    <ReportMessageDialog
      v-if="reportOpen"
      v-model:open="reportOpen"
      :cid="cid"
      :tid="tid"
      :message="reportTarget"
      :sender-name="reportTarget ? senderNameOf(reportTarget) : ''"
    />
  </section>
</template>

<style scoped>
.cp { display: flex; flex-direction: column; min-height: 0; height: 100%; background: var(--bg-primary); position: relative; }
.cp-head {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-primary);
  background: var(--bg-secondary);
}
.cp-titles { flex: 1; min-width: 0; }
.cp-title {
  margin: 0; font-size: var(--text-base); font-weight: 700; color: var(--text-primary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.cp-title:focus { outline: none; }
.cp-title:focus-visible { outline: 2px solid var(--accent-gold); outline-offset: 2px; }
.cp-sub { margin: 0; font-size: var(--text-2xs); color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-icon {
  flex-shrink: 0; width: 34px; height: 34px;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid transparent; border-radius: var(--border-radius);
  background: none; color: var(--text-secondary); font-size: var(--text-lg); cursor: pointer;
}
.cp-icon:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.cp-icon[aria-pressed="true"] { color: var(--accent-gold); border-color: color-mix(in srgb, var(--accent-gold) 35%, transparent); }
.cp-icon:disabled { opacity: 0.4; cursor: default; }
.cp-icon--sm { width: 30px; height: 30px; font-size: var(--text-base); }

.cp-search {
  display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-primary);
  background: var(--bg-secondary);
}
.cp-search-input {
  flex: 1 1 160px; min-width: 0; min-height: 32px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary); font: inherit; font-size: var(--text-sm);
}
.cp-search-status { font-size: var(--text-2xs); color: var(--text-muted); min-width: 60px; }

.cp-gone { padding: 24px 16px; color: var(--text-secondary); font-size: var(--text-sm); display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
.cp-link { background: none; border: none; padding: 0; color: var(--accent-gold); font: inherit; cursor: pointer; text-decoration: underline; }

.cp-list { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 6px 0 4px; overscroll-behavior: contain; }
.cp-list:focus { outline: none; }
.cp-top { display: flex; justify-content: center; padding: 6px 0; }
.cp-older {
  min-height: 30px; padding: 0 14px;
  border: 1px solid var(--border-primary); border-radius: 999px;
  background: var(--bg-secondary); color: var(--text-secondary);
  font-size: var(--text-xs); font-weight: 600; font-family: inherit; cursor: pointer;
}
.cp-older:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.cp-start { margin: 0; font-size: var(--text-2xs); color: var(--text-muted); }
.cp-note { margin: 16px; text-align: center; font-size: var(--text-sm); color: var(--text-muted); }
.cp-note--err { color: var(--accent-red); }
.cp-items { display: flex; flex-direction: column; }
.cp-day { display: flex; align-items: center; gap: 10px; margin: 10px 16px 4px; font-size: var(--text-2xs); font-weight: 600; color: var(--text-muted); }
.cp-day::before, .cp-day::after { content: ''; flex: 1; height: 1px; background: var(--border-primary); }

.cp-foot { position: relative; min-height: 18px; padding: 0 14px; }
.cp-typing { font-size: var(--text-2xs); font-style: italic; color: var(--text-muted); min-height: 16px; }
.cp-newpill {
  position: absolute; left: 50%; bottom: calc(100% + 6px); transform: translateX(-50%);
  min-height: 30px; padding: 0 14px;
  border: none; border-radius: 999px;
  background: var(--accent-gold); color: var(--accent-ink);
  font-size: var(--text-xs); font-weight: 700; font-family: inherit; cursor: pointer;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
  z-index: 5;
}
.cp-newpill--quiet { background: var(--bg-secondary); color: var(--text-primary); border: 1px solid var(--border-primary); }

@media (pointer: coarse) {
  .cp-icon { width: 44px; height: 44px; }
  .cp-icon--sm { width: 44px; height: 44px; }
  .cp-older, .cp-newpill { min-height: 44px; }
  .cp-search-input { min-height: 44px; font-size: var(--text-lg); }
}
</style>
