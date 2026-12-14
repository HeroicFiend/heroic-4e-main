<script setup lang="ts">
/**
 * NotificationBell — header bell with unread badge and dropdown.
 *
 * Live-follows users/{uid}/notifications (newest 20). Clicking an item marks
 * it read and navigates to its link (issue, campaign, …). Notifications are
 * written server-side (Cloud Functions / API) — see functions/index.js.
 */
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  collection, query, orderBy, limit, onSnapshot, doc, updateDoc, writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { useAuthStore } from '../stores/auth.js';
import { isSafeInAppLink } from '../utils/pushNotifications.js';

interface Notification {
  id: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  read: boolean;
  createdAt?: { seconds: number };
}

const router = useRouter();
const auth = useAuthStore();

const open = ref(false);
const items = ref<Notification[]>([]);
let unsub: Unsubscribe | null = null;

const unreadCount = computed(() => items.value.filter(n => !n.read).length);

const TYPE_ICONS: Record<string, string> = {
  'issue-comment': '💬',
  'issue-status': '🛠',
  'issue-vote': '▲',
  'campaign-join': '🛡',
  'handout': '📄',
  'session': '📅',
  'recap': '📜',
  'homebrew-pack': '🧪',
  // Campaign messaging: one grouped doc per conversation (msg__{cid}__{tid}), updated in place by the functions
  // ("3 new messages from Kael in Curse of Strahd"); its link opens the conversation.
  'message': '✉️',
};

function start(uid: string) {
  stop();
  const q = query(
    collection(getDb(), 'users', uid, 'notifications'),
    orderBy('createdAt', 'desc'),
    limit(20),
  );
  unsub = onSnapshot(q, (snap) => {
    items.value = snap.docs.map(d => ({ id: d.id, ...d.data() } as Notification));
  }, () => { items.value = []; });
}
function stop() { unsub?.(); unsub = null; }

watch(() => auth.currentUser?.uid, (uid) => { uid ? start(uid) : (stop(), items.value = []); }, { immediate: true });
onUnmounted(stop);

async function openItem(n: Notification) {
  open.value = false;
  const uid = auth.currentUser?.uid;
  if (uid && !n.read) {
    updateDoc(doc(getDb(), 'users', uid, 'notifications', n.id), { read: true }).catch(() => {});
  }
  // A stored notification may only route inside the site.
  if (isSafeInAppLink(n.link)) router.push(n.link);
}

async function markAllRead() {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const batch = writeBatch(getDb());
  for (const n of items.value.filter(n => !n.read)) {
    batch.update(doc(getDb(), 'users', uid, 'notifications', n.id), { read: true });
  }
  await batch.commit().catch(() => {});
}

function timeAgo(n: Notification): string {
  const s = n.createdAt?.seconds;
  if (!s) return '';
  const diff = Date.now() / 1000 - s;
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

// Close on outside click
function onDocClick(e: MouseEvent) {
  if (open.value && !(e.target as HTMLElement).closest('.notif-bell-wrap')) open.value = false;
}
onMounted(() => document.addEventListener('click', onDocClick));
onUnmounted(() => document.removeEventListener('click', onDocClick));
</script>

<template>
  <div v-if="auth.isSignedIn" class="notif-bell-wrap">
    <button
      class="notif-bell"
      :class="{ 'notif-bell--unread': unreadCount > 0 }"
      :title="unreadCount > 0 ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}` : 'Notifications'"
      aria-label="Notifications"
      @click="open = !open"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/>
        <path d="M13.7 21a2 2 0 0 1-3.4 0"/>
      </svg>
      <span v-if="unreadCount > 0" class="notif-badge">{{ unreadCount > 9 ? '9+' : unreadCount }}</span>
    </button>

    <div v-if="open" class="notif-dropdown">
      <div class="notif-head">
        <span>Notifications</span>
        <button v-if="unreadCount > 0" class="notif-mark-all" @click="markAllRead">Mark all read</button>
      </div>
      <div v-if="items.length === 0" class="notif-empty">
        Nothing yet — game invites, new messages, replies to your bug reports, and status updates will land here.
      </div>
      <button
        v-for="n in items"
        :key="n.id"
        class="notif-item"
        :class="{ 'notif-item--unread': !n.read }"
        @click="openItem(n)"
      >
        <span class="notif-icon"><UiGlyph :glyph="TYPE_ICONS[n.type] ?? 'bell'" /></span>
        <span class="notif-text">
          <span class="notif-title">{{ n.title }}</span>
          <span v-if="n.body" class="notif-body">{{ n.body }}</span>
        </span>
        <span class="notif-time">{{ timeAgo(n) }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.notif-bell-wrap { position: relative; }
/* Matches the header's .hdr-btn rail: 34px, quiet chrome, gold = state,
   badge INSET so it never clips at the header edge. */
.notif-bell {
  position: relative;
  display: flex; align-items: center; justify-content: center;
  width: 34px; height: 34px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--border-radius);
  color: var(--text-secondary, #999);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.notif-bell:hover { color: var(--text-primary, #eee); background: var(--bg-hover, #26262a); }
.notif-bell--unread {
  color: var(--accent-gold, #c9a227);
  background: rgba(196, 163, 90, 0.1);
  border-color: rgba(196, 163, 90, 0.3);
}
.notif-badge {
  position: absolute; top: 1px; right: 1px;
  min-width: 15px; height: 15px; padding: 0 4px;
  background: var(--accent-gold, #c9a227); color: var(--accent-ink);
  border-radius: var(--border-radius-md);
  font-size: var(--text-3xs); font-weight: 700; line-height: 15px;
  text-align: center;
}
@media (pointer: coarse) { .notif-bell { width: 42px; height: 42px; } }
.notif-dropdown {
  position: absolute; right: 0; top: calc(100% + 8px);
  width: min(360px, 92vw);
  max-height: 60vh; overflow-y: auto;
  background: var(--bg-secondary, #1c1c1e);
  border: 1px solid var(--border-primary, #333);
  border-radius: var(--border-radius-md);
  box-shadow: 0 12px 32px rgba(0,0,0,0.5);
  z-index: 300;
}
/* Phones: the bell sits ~130px from the right edge, so a bell-anchored
   92vw panel hangs off the LEFT of the viewport and clips the message
   text. Anchor to the viewport instead. */
@media (max-width: 600px) {
  .notif-dropdown {
    position: fixed;
    left: 10px; right: 10px;
    top: calc(var(--header-height, 56px) + 6px);
    width: auto;
    max-height: 70vh;
  }
  .notif-body { -webkit-line-clamp: 3; }
}
.notif-head {
  display: flex; justify-content: space-between; align-items: center;
  padding: 10px 12px;
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #999);
  border-bottom: 1px solid var(--border-primary, #2a2a2e);
}
.notif-mark-all {
  background: none; border: none; color: var(--accent-gold, #c9a227);
  font-size: var(--text-xs); cursor: pointer; text-transform: none; letter-spacing: 0;
}
.notif-empty { padding: 18px 14px; font-size: var(--text-sm); color: var(--text-muted, #999); }
.notif-item {
  display: flex; gap: 10px; align-items: flex-start;
  width: 100%; text-align: left;
  padding: 10px 12px;
  background: none; border: none;
  border-bottom: 1px solid var(--border-primary, #232326);
  cursor: pointer;
}
.notif-item:hover { background: var(--bg-hover, #26262a); }
.notif-item--unread { background: color-mix(in srgb, var(--accent-gold, #c9a227) 7%, transparent); }
.notif-icon { flex-shrink: 0; }
.notif-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.notif-title { font-size: var(--text-sm); color: var(--text-primary, #e8e6e1); }
.notif-body {
  font-size: var(--text-xs); color: var(--text-muted, #999);
  overflow: hidden; text-overflow: ellipsis;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
}
.notif-time { font-size: var(--text-2xs); color: var(--text-muted, #777); flex-shrink: 0; }
</style>
