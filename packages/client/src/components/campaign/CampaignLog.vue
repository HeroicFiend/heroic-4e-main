<script setup lang="ts">
import { ref, computed, nextTick, watch, onMounted, onUnmounted } from 'vue';
import type { FirestoreCampaignLogEntry, CampaignLogType } from '@heroic4e/shared';
import { useCampaignLog } from '../../composables/useCampaignLog.js';
import { useAuthStore } from '../../stores/auth.js';
import { useCampaignWiki } from '../../composables/useCampaignWiki.js';
import { useWikiOpen } from '../../composables/useWikiOpen.js';
import WikiText from '../common/WikiText.vue';
import EntryDetailModal from '../common/EntryDetailModal.vue';

const props = defineProps<{
  campaignId: string;
  isDm: boolean;
}>();

const auth = useAuthStore();
const campaignLog = useCampaignLog(props.campaignId);
const { entries, start, stop, chat, LOG_COLORS, setDmLines } = campaignLog;

const chatInput = ref('');
const chatInputRef = ref<HTMLInputElement | null>(null);
const logContainer = ref<HTMLElement | null>(null);
const sending = ref(false);

// [[Wiki links]] in chat: journal pages, subscribed homebrew, and
// compendium terms all resolve — same vocabulary as the journal.
const wiki = useCampaignWiki(props.campaignId, props.isDm);
const { compendiumEntryId, onWikiOpen } = useWikiOpen();

onMounted(() => {
  start(50);
  void wiki.ensureLoaded();
});
// 0.8.363 (lane T1): the DM team reads their own lines here too, badged "DM only" as at the table; players never do.
watch(() => props.isDm, (dm) => setDmLines(dm), { immediate: true });
onUnmounted(() => stop());

// Auto-scroll to bottom when new entries arrive
watch(entries, async () => {
  await nextTick();
  if (logContainer.value) {
    logContainer.value.scrollTop = logContainer.value.scrollHeight;
  }
}, { deep: true });

async function sendChat() {
  const msg = chatInput.value.trim();
  if (!msg) return;
  sending.value = true;
  chatInput.value = '';
  try {
    await chat(msg);
  } finally {
    sending.value = false;
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') { acOpen.value = false; return; }
  if (e.key === 'Enter' && !e.shiftKey) {
    // With the [[ autocomplete open, Enter picks the top match.
    if (acOpen.value && acMatches.value.length > 0) {
      e.preventDefault();
      acPick(acMatches.value[0].name);
      return;
    }
    e.preventDefault();
    sendChat();
  }
}

// ── [[ autocomplete in the chat input (journal's pattern) ────
const acOpen = ref(false);
const acFragment = ref('');
const acStart = ref(0); // index just after '[['

const acMatches = computed(() => {
  if (!acOpen.value) return [];
  const frag = acFragment.value.toLowerCase();
  return wiki.suggestions.value
    .filter(s => s.name.toLowerCase().includes(frag))
    .slice(0, 6);
});

function onChatInput() {
  const el = chatInputRef.value;
  if (!el) return;
  const caret = el.selectionStart ?? 0;
  const before = chatInput.value.slice(0, caret);
  const openIdx = before.lastIndexOf('[[');
  if (openIdx === -1 || before.slice(openIdx).includes(']]')) {
    acOpen.value = false;
    return;
  }
  const frag = before.slice(openIdx + 2);
  if (frag.length > 60) { acOpen.value = false; return; }
  acStart.value = openIdx + 2;
  acFragment.value = frag;
  acOpen.value = true;
}

function acPick(name: string) {
  const el = chatInputRef.value;
  const caret = el?.selectionStart ?? acStart.value + acFragment.value.length;
  chatInput.value = chatInput.value.slice(0, acStart.value) + name + ']]' + chatInput.value.slice(caret);
  acOpen.value = false;
  void nextTick(() => {
    el?.focus();
    const pos = acStart.value + name.length + 2;
    el?.setSelectionRange(pos, pos);
  });
}

function formatTime(ts: unknown): string {
  if (!ts) return '';
  const date = (ts as { toDate(): Date }).toDate?.();
  if (!date) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function entryColor(type: CampaignLogType): string {
  return LOG_COLORS[type] ?? 'var(--text-secondary)';
}

function entryIcon(type: CampaignLogType): string {
  // Partial: only common types get icons; the rest fall back to '·' below.
  const icons: Partial<Record<CampaignLogType, string>> = {
    join: '→',
    leave: '←',
    damage: '⚔',
    heal: '♥',
    condition: '◈',
    rest: '◎',
    initiative: '⟳',
    'level-up': '★',
    xp: '🏆',
    note: '✎',
    chat: '💬',
  };
  return icons[type] ?? '·';
}

function isMine(entry: FirestoreCampaignLogEntry): boolean {
  return entry.actorUid === auth.currentUser?.uid;
}
</script>

<template>
  <div class="campaign-log">
    <div ref="logContainer" class="log-entries">
      <div v-if="entries.length === 0" class="log-empty">
        No activity yet. Start the session!
      </div>

      <template v-for="entry in entries" :key="entry.id">
        <!-- Chat messages get bubble style -->
        <div
          v-if="entry.type === 'chat'"
          class="log-chat"
          :class="{ 'log-chat--mine': isMine(entry) }"
        >
          <div class="chat-author">{{ entry.actorName }}</div>
          <div class="chat-bubble">
            <WikiText
              :text="entry.message ?? ''"
              :resolver="wiki.resolver"
              :auto-rules="wiki.autoRules.value"
              @open="onWikiOpen"
            />
          </div>
          <div class="chat-time">{{ formatTime(entry.timestamp) }}</div>
        </div>

        <!-- System events get compact inline style -->
        <div v-else class="log-event">
          <span class="log-event-icon" :style="{ color: entryColor(entry.type) }">
            <UiGlyph :glyph="entryIcon(entry.type)" />
          </span>
          <span class="log-event-text">{{ entry.message }}</span>
          <span v-if="isDm && entry.audience === 'dm'" class="log-dm-badge" data-testid="log-dm-only" title="Only the DM team reads this line">DM only</span>
          <span v-else-if="isDm && entry.audience === 'pair'" class="log-dm-badge" data-testid="log-masked" title="The players read this line with the creature's label in place of its name">masked for players</span>
          <span class="log-event-time">{{ formatTime(entry.timestamp) }}</span>
        </div>
      </template>
    </div>

    <div class="log-input-row">
      <div class="log-input-wrap">
        <div v-if="acOpen && acMatches.length > 0" class="log-ac">
          <button
            v-for="s in acMatches" :key="s.id + s.name"
            class="log-ac-item" type="button"
            @mousedown.prevent="acPick(s.name)"
          >{{ s.name }}</button>
        </div>
        <input
          ref="chatInputRef"
          v-model="chatInput"
          class="log-input"
          placeholder="Send a message… [[Name]] links wiki, homebrew, and compendium"
          :disabled="sending"
          @keydown="onKeydown"
          @input="onChatInput"
          @blur="acOpen = false"
        />
      </div>
      <button
        class="log-send-btn"
        :disabled="sending || !chatInput.trim()"
        @click="sendChat"
      >
        Send
      </button>
    </div>

    <!-- [[Compendium Thing]] in chat → the real stat block -->
    <EntryDetailModal
      v-if="compendiumEntryId"
      :entry-id="compendiumEntryId"
      @close="compendiumEntryId = null"
      @navigate="id => compendiumEntryId = id"
    />
  </div>
</template>

<style scoped>
.campaign-log {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.log-entries {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  margin-bottom: var(--space-2);
}

.log-empty {
  color: var(--text-muted);
  font-size: var(--text-sm);
  text-align: center;
  padding: var(--space-6);
}

/* Chat bubbles */
.log-chat {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}
.log-chat--mine {
  align-items: flex-end;
}
.chat-author {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  font-weight: 600;
}
.chat-bubble {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: 5px 10px;
  font-size: var(--text-sm);
  color: var(--text-primary);
  max-width: 80%;
  word-break: break-word;
}
/* WikiText inside a bubble: single-message scale — kill block margins,
   inherit the bubble's text color for plain runs. */
.chat-bubble :deep(.wt) { font-size: var(--text-sm); color: var(--text-primary); line-height: 1.4; }
.chat-bubble :deep(.wt-block) { margin: 0; }
.log-chat--mine .chat-bubble {
  background: rgba(91,141,217,0.12);
  border-color: rgba(91,141,217,0.3);
}
.chat-time {
  font-size: var(--text-3xs);
  color: var(--text-muted);
}

/* System events */
.log-event {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  font-size: var(--text-sm);
  padding: 2px 0;
}
.log-event-icon {
  font-size: var(--text-2xs);
  flex-shrink: 0;
  width: 14px;
  text-align: center;
}
.log-event-text {
  flex: 1;
  color: var(--text-secondary);
}
.log-event-time {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  flex-shrink: 0;
}

/* 0.8.363: the DM team's own lines (the table's session log wears the same badge) */
.log-dm-badge {
  flex-shrink: 0; white-space: nowrap; font-size: var(--text-3xs); color: var(--accent, #c4a35a);
  border: 1px solid var(--accent, #c4a35a); border-radius: var(--border-radius-md); padding: 0 5px;
}

/* Input row */
.log-input-wrap { position: relative; flex: 1; display: flex; min-width: 0; }
.log-input-wrap .log-input { flex: 1; }
.log-ac {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 0;
  right: 0;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  box-shadow: 0 -4px 16px rgba(0,0,0,0.25);
  overflow: hidden;
  z-index: 5;
}
.log-ac-item {
  display: block;
  width: 100%;
  text-align: left;
  padding: 6px 10px;
  background: none;
  border: none;
  color: var(--text-primary);
  font-size: var(--text-sm);
  cursor: pointer;
}
.log-ac-item:hover { background: var(--bg-hover); }

.log-input-row {
  display: flex;
  gap: var(--space-2);
}
.log-input {
  flex: 1;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: 6px 10px;
  color: var(--text-primary);
  font-size: var(--text-sm);
 
}
.log-input:focus {
  border-color: var(--accent);
}
.log-send-btn {
  background: var(--accent-blue);
  color: #fff;
  border: none;
  border-radius: var(--border-radius);
  padding: 6px 14px;
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
}
.log-send-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
