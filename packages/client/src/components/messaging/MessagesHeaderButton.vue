<script setup lang="ts">
/**
 * MessagesHeaderButton — the site header's Messages button (beside the bell): an envelope with the unread total
 * (muted conversations don't count unless you were mentioned; hidden ones don't count), and a dropdown of your
 * recent conversations across every campaign plus "Open all messages" (/messages).
 * Mounting it starts the messaging store's one inbox listener for the signed-in user.
 */
import { ref, computed, nextTick, onMounted, onUnmounted, useId } from 'vue';
import { useRouter } from 'vue-router';
import { conversationLink } from '@heroic4e/shared';
import { useAuthStore } from '../../stores/auth.js';
import { useMessagingStore } from '../../stores/messaging.js';
import { itemsFromInbox, listTime, unreadBadge } from '../../utils/messagingView.js';

const router = useRouter();
const auth = useAuthStore();
const store = useMessagingStore();
const uid = useId();

const open = ref(false);
const wrapEl = ref<HTMLElement | null>(null);
const triggerEl = ref<HTMLButtonElement | null>(null);
const panelEl = ref<HTMLElement | null>(null);

const total = computed(() => store.totalUnread);
const recent = computed(() => itemsFromInbox(store.recentRows(8), auth.currentUser?.uid ?? ''));

async function toggle(): Promise<void> {
  open.value = !open.value;
  if (open.value) {
    await nextTick();
    panelEl.value?.querySelector<HTMLElement>('.mh-item, .mh-all')?.focus();
  }
}

function close(refocus = false): void {
  if (!open.value) return;
  open.value = false;
  if (refocus) triggerEl.value?.focus();
}

function go(path: string): void {
  close();
  void router.push(path);
}

function onDocPointer(e: Event): void {
  if (open.value && wrapEl.value && !wrapEl.value.contains(e.target as Node)) close();
}

function onKey(e: KeyboardEvent): void {
  if (!open.value) return;
  if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const items = [...(panelEl.value?.querySelectorAll<HTMLElement>('.mh-item, .mh-all') ?? [])];
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (i === -1) return;
  e.preventDefault();
  items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
}

onMounted(() => document.addEventListener('pointerdown', onDocPointer, true));
onUnmounted(() => document.removeEventListener('pointerdown', onDocPointer, true));
</script>

<template>
  <div v-if="auth.isSignedIn" ref="wrapEl" class="mh-wrap" @keydown="onKey">
    <button
      ref="triggerEl"
      type="button"
      class="mh-btn"
      :class="{ 'mh-btn--unread': total > 0 }"
      :aria-label="total > 0 ? `Messages, ${total} unread` : 'Messages'"
      :title="total > 0 ? `${total} unread message${total === 1 ? '' : 's'}` : 'Messages'"
      aria-haspopup="true"
      :aria-expanded="open"
      :aria-controls="`${uid}-panel`"
      @click="toggle"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3.5 6.5l8.5 6.5 8.5-6.5" />
      </svg>
      <span v-if="total > 0" class="mh-badge" aria-hidden="true">{{ total > 9 ? '9+' : total }}</span>
    </button>

    <div v-if="open" :id="`${uid}-panel`" ref="panelEl" class="mh-panel" role="region" aria-label="Recent conversations">
      <div class="mh-head">
        <span>Messages</span>
        <button type="button" class="mh-all mh-all--head" @click="go('/messages')">Open all messages</button>
      </div>
      <p v-if="!store.ready" class="mh-empty"><UiLoading /></p>
      <p v-else-if="recent.length === 0" class="mh-empty">
        No conversations yet. Open a campaign's Messages tab to message your DM or your party.
      </p>
      <button
        v-for="item in recent"
        :key="item.key"
        type="button"
        class="mh-item"
        :class="{ 'mh-item--unread': item.unread > 0 }"
        @click="go(conversationLink(item.cid, item.tid))"
      >
        <span class="mh-item-main">
          <span class="mh-item-top">
            <span class="mh-item-title">{{ item.title }}</span>
            <span v-if="item.muted" class="mh-muted" aria-label="muted"><UiGlyph name="bell-off" /></span>
            <span class="mh-item-time">{{ listTime(item.lastAt) }}</span>
          </span>
          <span class="mh-item-camp">{{ item.campaignName }}</span>
          <span class="mh-item-preview">{{ item.lastSenderName ? `${item.lastSenderName}: ` : '' }}{{ item.preview }}</span>
        </span>
        <span v-if="item.mentioned" class="mh-mention" aria-label="you were mentioned">@</span>
        <span v-if="unreadBadge(item).count" class="mh-count" :aria-label="`${unreadBadge(item).count} unread`">{{ unreadBadge(item).count > 99 ? '99+' : unreadBadge(item).count }}</span>
        <span v-else-if="unreadBadge(item).dot" class="mh-dot" aria-label="unread" />
      </button>
      <button v-if="recent.length" type="button" class="mh-all mh-all--foot" @click="go('/messages')">Open all messages →</button>
    </div>
  </div>
</template>

<style scoped>
.mh-wrap { position: relative; }
/* Same rail as the bell: 34px, quiet chrome, gold = state, badge inset. */
.mh-btn {
  position: relative;
  display: flex; align-items: center; justify-content: center;
  width: 34px; height: 34px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--border-radius);
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.mh-btn:hover { color: var(--text-primary); background: var(--bg-hover); }
.mh-btn--unread {
  color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.1);
  border-color: rgba(196, 163, 90, 0.3);
}
.mh-badge {
  position: absolute; top: 1px; right: 1px;
  min-width: 15px; height: 15px; padding: 0 4px;
  background: var(--accent-gold); color: var(--accent-ink);
  border-radius: var(--border-radius-md);
  font-size: var(--text-3xs); font-weight: 700; line-height: 15px; text-align: center;
}
@media (pointer: coarse) { .mh-btn { width: 42px; height: 42px; } }
@media (min-width: 768px) and (max-width: 1023px) { .mh-btn { width: 30px; } }

.mh-panel {
  position: absolute; right: 0; top: calc(100% + 8px);
  width: min(380px, 92vw);
  max-height: 70vh; overflow-y: auto;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
  z-index: 300;
}
/* Phones: anchor to the viewport (as the bell does), so the panel never hangs off the left edge. */
@media (max-width: 600px) {
  .mh-panel {
    position: fixed;
    left: 10px; right: 10px;
    top: calc(var(--header-height, 56px) + 6px);
    width: auto;
  }
}
.mh-head {
  display: flex; justify-content: space-between; align-items: center; gap: 8px;
  padding: 10px 12px;
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border-primary);
}
.mh-all {
  background: none; border: none; cursor: pointer; font-family: inherit;
  color: var(--accent-gold); font-size: var(--text-xs); font-weight: 600; text-transform: none; letter-spacing: 0;
}
.mh-all--foot { display: block; width: 100%; padding: 10px 12px; text-align: center; }
.mh-all:hover { text-decoration: underline; }
.mh-empty { margin: 0; padding: 18px 14px; font-size: var(--text-sm); color: var(--text-muted); }
.mh-item {
  display: flex; gap: 8px; align-items: center;
  width: 100%; text-align: left;
  padding: 10px 12px;
  background: none; border: none; border-bottom: 1px solid var(--border-primary);
  cursor: pointer; font-family: inherit; color: var(--text-primary);
}
.mh-item:hover, .mh-item:focus-visible { background: var(--bg-hover); }
.mh-item--unread { background: color-mix(in srgb, var(--accent-gold) 7%, transparent); }
.mh-item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.mh-item-top { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.mh-item-title { flex: 1; min-width: 0; font-size: var(--text-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mh-item--unread .mh-item-title { font-weight: 800; }
.mh-muted { font-size: var(--text-2xs); }
.mh-item-time { font-size: var(--text-2xs); color: var(--text-muted); flex-shrink: 0; }
.mh-item-camp { font-size: var(--text-2xs); color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mh-item-preview { font-size: var(--text-xs); color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mh-mention {
  flex-shrink: 0; width: 18px; height: 18px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--accent-blue); color: #fff; font-size: var(--text-2xs); font-weight: 800;
}
.mh-count {
  flex-shrink: 0; min-width: 18px; height: 18px; padding: 0 5px; border-radius: var(--border-radius-md);
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--accent-gold); color: var(--accent-ink); font-size: var(--text-2xs); font-weight: 800;
}
.mh-dot { flex-shrink: 0; width: 8px; height: 8px; border-radius: 50%; background: var(--text-muted); }
@media (pointer: coarse) {
  .mh-item { min-height: 56px; }
  .mh-all { min-height: 44px; }
}
</style>
