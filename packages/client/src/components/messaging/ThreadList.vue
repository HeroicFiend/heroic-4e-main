<script setup lang="ts">
/**
 * ThreadList — the conversation list: a filter box, one row per conversation (title, who, last message, time, the
 * unread count — or a dot when muted — the @ marker when you were mentioned, the muted icon), "New message", and a
 * "Hidden" section where hidden conversations can be seen and brought back. `grouped` (the /messages page) groups
 * rows under their campaign. ↑ ↓ move between rows.
 */
import { ref, computed, useId } from 'vue';
import { useMessagingStore } from '../../stores/messaging.js';
import { useToast } from '../../composables/useToast.js';
import {
  filterItems, groupByCampaign, listTime, unreadBadge, type ThreadListItem,
} from '../../utils/messagingView.js';

const props = defineProps<{
  items: ThreadListItem[];
  hidden: ThreadListItem[];
  grouped?: boolean;
  selectedKey?: string | null;
  loading?: boolean;
  error?: string | null;
  /** Show "New message" (off when you can't start one here). */
  canCompose?: boolean;
  compact?: boolean;
  heading?: string;
}>();

const emit = defineEmits<{
  open: [item: ThreadListItem];
  new: [];
}>();

const store = useMessagingStore();
const toast = useToast();
const uid = useId();
const filter = ref('');
const showHidden = ref(false);
const listEl = ref<HTMLElement | null>(null);

const filtered = computed(() => filterItems(props.items, filter.value));
const groups = computed(() => groupByCampaign(filtered.value));
const hiddenFiltered = computed(() => filterItems(props.hidden, filter.value));

function initials(item: ThreadListItem): string {
  if (item.kind === 'dmteam') return 'DM';
  const words = item.title.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (item.kind === 'group' ? (words[1]?.[0] ?? '') : '')).toUpperCase();
}

function previewLine(item: ThreadListItem): string {
  // no inbox row yet = the functions haven't seen a first message
  if (!item.preview) return item.hasRow ? '' : 'No messages yet';
  return item.lastSenderName ? `${item.lastSenderName}: ${item.preview}` : item.preview;
}

function srState(item: ThreadListItem): string {
  const b = unreadBadge(item);
  const parts: string[] = [];
  if (b.count) parts.push(`${b.count} unread`);
  else if (b.dot) parts.push('unread');
  if (item.mentioned) parts.push('you were mentioned');
  if (item.muted) parts.push('muted');
  if (item.readOnly) parts.push('read-only');
  return parts.length ? `, ${parts.join(', ')}` : '';
}

async function unhide(item: ThreadListItem): Promise<void> {
  try {
    await store.setHidden(item.cid, item.tid, false);
  } catch {
    toast.error("Couldn't unhide that conversation. Check your connection.");
  }
}

function onListKey(e: KeyboardEvent): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = [...(listEl.value?.querySelectorAll<HTMLElement>('.tl-row') ?? [])];
  const i = rows.indexOf(document.activeElement as HTMLElement);
  if (i === -1) return;
  e.preventDefault();
  rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
}
</script>

<template>
  <div class="tl" :class="{ 'tl--compact': compact }">
    <div class="tl-head">
      <h2 class="tl-heading">{{ heading ?? 'Messages' }}</h2>
      <button v-if="canCompose" type="button" class="tl-new" @click="emit('new')">
        <span aria-hidden="true"><UiGlyph name="pencil" /></span> New message
      </button>
    </div>
    <div class="tl-filter">
      <label class="sr-only" :for="`${uid}-filter`">Filter conversations</label>
      <input
        :id="`${uid}-filter`"
        v-model="filter"
        type="search"
        class="tl-filter-input"
        placeholder="Filter conversations"
        autocomplete="off"
      />
    </div>

    <div ref="listEl" class="tl-scroll" @keydown="onListKey">
      <p v-if="loading" class="tl-note">Loading conversations…</p>
      <p v-else-if="error" class="tl-note tl-note--err" role="alert">{{ error }}</p>
      <p v-else-if="items.length === 0" class="tl-note">
        No conversations yet.<template v-if="canCompose"> Start one with <strong>New message</strong>.</template>
      </p>
      <p v-else-if="filtered.length === 0" class="tl-note">Nothing matches “{{ filter }}”.</p>

      <template v-if="!loading">
        <section v-for="g in (grouped ? groups : [{ campaignId: '', campaignName: '', items: filtered, unread: 0 }])" :key="g.campaignId" class="tl-group">
          <h3 v-if="grouped" class="tl-group-head">
            <span class="tl-group-name">{{ g.campaignName }}</span>
            <span v-if="g.unread" class="tl-badge" :aria-label="`${g.unread} unread`">{{ g.unread > 99 ? '99+' : g.unread }}</span>
          </h3>
          <ul class="tl-list">
            <li v-for="item in g.items" :key="item.key">
              <button
                type="button"
                class="tl-row"
                :class="{ 'tl-row--selected': item.key === selectedKey, 'tl-row--unread': item.unread > 0 }"
                :aria-current="item.key === selectedKey ? 'true' : undefined"
                @click="emit('open', item)"
              >
                <span class="tl-avatar" :class="`tl-avatar--${item.kind}`" aria-hidden="true">{{ initials(item) }}</span>
                <span class="tl-main">
                  <span class="tl-top">
                    <span class="tl-title">{{ item.title }}</span>
                    <span v-if="item.muted" class="tl-muted" title="Muted" aria-hidden="true"><UiGlyph name="bell-off" /></span>
                    <span class="tl-time">{{ listTime(item.lastAt) }}</span>
                  </span>
                  <span v-if="item.subtitle" class="tl-sub">{{ item.subtitle }}</span>
                  <span class="tl-bottom">
                    <span class="tl-preview">{{ previewLine(item) }}</span>
                    <span v-if="item.mentioned" class="tl-mention" title="You were mentioned" aria-hidden="true">@</span>
                    <span v-if="unreadBadge(item).count" class="tl-badge" aria-hidden="true">{{ unreadBadge(item).count > 99 ? '99+' : unreadBadge(item).count }}</span>
                    <span v-else-if="unreadBadge(item).dot" class="tl-dot" aria-hidden="true" />
                  </span>
                  <span class="sr-only">{{ srState(item) }}</span>
                </span>
              </button>
            </li>
          </ul>
        </section>

        <div v-if="hidden.length" class="tl-hidden">
          <button type="button" class="tl-hidden-toggle" :aria-expanded="showHidden" @click="showHidden = !showHidden">
            {{ showHidden ? '▾' : '▸' }} Hidden conversations ({{ hidden.length }})
          </button>
          <ul v-if="showHidden" class="tl-list tl-list--hidden">
            <li v-for="item in hiddenFiltered" :key="item.key" class="tl-hidden-row">
              <button type="button" class="tl-row tl-row--hidden" @click="emit('open', item)">
                <span class="tl-avatar" aria-hidden="true">{{ initials(item) }}</span>
                <span class="tl-main">
                  <span class="tl-top"><span class="tl-title">{{ item.title }}</span></span>
                  <span class="tl-sub">{{ grouped ? item.campaignName : 'Hidden' }}</span>
                </span>
              </button>
              <button type="button" class="tl-unhide" :aria-label="`Unhide ${item.title}`" @click="unhide(item)">Unhide</button>
            </li>
          </ul>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.tl { display: flex; flex-direction: column; min-height: 0; height: 100%; background: var(--bg-secondary); }
.tl-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px 6px; }
.tl-heading { margin: 0; font-size: var(--text-base); font-weight: 700; color: var(--text-primary); }
.tl-new {
  display: inline-flex; align-items: center; gap: 6px;
  min-height: 32px; padding: 0 12px;
  border: none; border-radius: var(--border-radius);
  background: var(--accent-gold); color: var(--accent-ink);
  font-size: var(--text-xs); font-weight: 700; font-family: inherit; cursor: pointer; white-space: nowrap;
}
.tl-new:hover { filter: brightness(1.1); }
.tl-filter { padding: 0 12px 8px; }
.tl-filter-input {
  width: 100%; min-height: 32px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary);
  font: inherit; font-size: var(--text-sm);
}
.tl-scroll { flex: 1; min-height: 0; overflow-y: auto; padding-bottom: 8px; }
.tl-note { margin: 12px; font-size: var(--text-sm); color: var(--text-muted); }
.tl-note--err { color: var(--accent-red); }

.tl-group-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin: 8px 12px 2px; font-size: var(--text-2xs); font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase;
  color: var(--text-muted);
}
.tl-group-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl-list { list-style: none; margin: 0; padding: 0 6px; display: flex; flex-direction: column; gap: 1px; }

.tl-row {
  display: flex; align-items: flex-start; gap: 10px;
  width: 100%; min-width: 0;
  padding: 8px; border: none; border-radius: var(--border-radius-md);
  background: none; color: var(--text-primary); text-align: left;
  font-family: inherit; cursor: pointer;
}
.tl-row:hover { background: var(--bg-hover); }
.tl-row--selected { background: var(--bg-active); }
.tl-row--selected:hover { background: var(--bg-active); }
.tl-avatar {
  width: 34px; height: 34px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 50%;
  background: color-mix(in srgb, var(--accent-blue) 22%, var(--bg-surface));
  color: var(--text-primary); font-size: var(--text-xs); font-weight: 700;
}
.tl-avatar--group { background: color-mix(in srgb, var(--accent-purple) 24%, var(--bg-surface)); }
.tl-avatar--dmteam { background: color-mix(in srgb, var(--accent-gold) 30%, var(--bg-surface)); font-size: var(--text-2xs); }
.tl-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.tl-top { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.tl-title { flex: 1; min-width: 0; font-size: var(--text-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl-row--unread .tl-title { font-weight: 800; }
.tl-muted { font-size: var(--text-2xs); opacity: 0.8; }
.tl-time { flex-shrink: 0; font-size: var(--text-2xs); color: var(--text-muted); }
.tl-sub { font-size: var(--text-2xs); color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl-bottom { display: flex; align-items: center; gap: 6px; min-width: 0; }
.tl-preview { flex: 1; min-width: 0; font-size: var(--text-xs); color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl-row--unread .tl-preview { color: var(--text-primary); }
.tl-mention {
  flex-shrink: 0; width: 18px; height: 18px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--accent-blue); color: #fff; font-size: var(--text-2xs); font-weight: 800;
}
.tl-badge {
  flex-shrink: 0; min-width: 18px; height: 18px; padding: 0 5px; border-radius: var(--border-radius-md);
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--accent-gold); color: var(--accent-ink); font-size: var(--text-2xs); font-weight: 800;
}
.tl-dot { flex-shrink: 0; width: 8px; height: 8px; border-radius: 50%; background: var(--text-muted); }

.tl-hidden { margin: 8px 6px 0; padding-top: 6px; border-top: 1px solid var(--border-primary); }
.tl-hidden-toggle {
  width: 100%; min-height: 32px; padding: 0 8px;
  border: none; border-radius: var(--border-radius); background: none; text-align: left;
  color: var(--text-muted); font-size: var(--text-xs); font-weight: 600; font-family: inherit; cursor: pointer;
}
.tl-hidden-toggle:hover { background: var(--bg-hover); color: var(--text-primary); }
.tl-list--hidden { padding: 0; }
.tl-hidden-row { display: flex; align-items: center; gap: 4px; }
.tl-row--hidden { opacity: 0.75; }
.tl-unhide {
  flex-shrink: 0; min-height: 30px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-surface); color: var(--text-primary);
  font-size: var(--text-2xs); font-weight: 600; font-family: inherit; cursor: pointer;
}
.tl-unhide:hover { background: var(--bg-hover); }

@media (pointer: coarse) {
  .tl-new, .tl-filter-input, .tl-hidden-toggle, .tl-unhide { min-height: 44px; }
  .tl-row { min-height: 56px; }
  .tl-filter-input { font-size: var(--text-lg); }
}
</style>
