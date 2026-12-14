<script setup lang="ts">
/**
 * VttChat — Real-time VTT chat with structured message types.
 *
 * Supports: regular chat, dice roll cards, power use cards, system messages,
 * private messages (/w name msg), DM team notes (/note msg).
 * Mobile-first: compact messages, docked input, auto-scroll.
 *
 * Campaign messaging (plans/messaging/MESSAGING-PLAN.md): /w and /note no
 * longer write to the shared campaign log — the page posts them into a
 * private conversation, and this session's private lines (yours only) are
 * merged in here with a lock; clicking one opens that conversation in the
 * Messages panel. The /w chooser and error lines are local and never stored.
 */
import { ref, computed, nextTick, watch, onMounted } from 'vue';
import type { FirestoreCampaignLogEntry } from '@heroic4e/shared';
import {
  mergeChatItems, parseChatCommand, TOO_LONG,
  type ChatItem, type LocalChatLine, type PrivateChatLine,
} from './vttMessaging.js';
import { MESSAGE_MAX_CHARS } from '@heroic4e/shared';

export type ChatMessageType = 'chat' | 'dice' | 'power' | 'system' | 'whisper' | 'note'
  | 'join' | 'leave' | 'damage' | 'heal' | 'condition' | 'rest' | 'initiative' | 'level-up';

const props = defineProps<{
  entries: FirestoreCampaignLogEntry[];
  currentUserId: string;
  currentUserName: string;
  currentUserAvatar?: string | null;
  isDm?: boolean;
  /** Connected user names for whisper autocomplete. */
  connectedUsers?: string[];
  /** Private messages work here (off in Proving Grounds runs, D6): drives the /w and /note hints. */
  messaging?: boolean;
  /** This session's private conversation lines — only ever the viewer's own. */
  privateLines?: PrivateChatLine[];
  /** The chat's local lines: the /w "which one?" chooser and error lines. */
  localLines?: LocalChatLine[];
}>();

const emit = defineEmits<{
  (e: 'send', message: string): void;
  /** Quick-dice strip: roll through the shared dice pipeline. */
  (e: 'roll', expression: string): void;
  (e: 'send-whisper', recipientName: string, message: string): void;
  (e: 'send-note', message: string): void;
  /** A malformed /w or /note: show this as a local line (nothing is sent). */
  (e: 'notice', text: string, draft: string): void;
  /** A private line was clicked: open its conversation in the Messages panel. */
  (e: 'open-thread', threadId: string): void;
  /** The /w chooser: send `text` to `uid` and retire chooser line `lineId`. */
  (e: 'whisper-to', uid: string, text: string, lineId: string): void;
  (e: 'dismiss-line', lineId: string): void;
}>();

/** One timeline: the campaign log, your private lines and the local lines, by time. */
const items = computed<ChatItem[]>(() => mergeChatItems(props.entries, props.privateLines ?? [], props.localLines ?? []));

const input = ref('');

// Quick-dice strip ("the dice menu can be moved into the bottom
// of the chat bar, like Foundry"). Tap a die to roll it with the current
// modifier; rolls land in the shared log like any other roll.
const QUICK_DICE = [4, 6, 8, 10, 12, 20] as const;
const diceMod = ref(0);
function quickRoll(sides: number): void {
  const m = Math.round(diceMod.value) || 0;
  const suffix = m > 0 ? `+${m}` : m < 0 ? `${m}` : '';
  emit('roll', `1d${sides}${suffix}`);
}
const logEl = ref<HTMLDivElement | null>(null);

// ── Auto-scroll ──────────────────────────────────────────────

watch(() => items.value.length, async () => {
  await nextTick();
  if (logEl.value) {
    logEl.value.scrollTop = logEl.value.scrollHeight;
  }
});

// The panel mounts fresh each open (v-if) — land on the NEWEST messages,
// not the top of the history ("tedious to scroll all the way down").
onMounted(async () => {
  await nextTick();
  if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight;
});

// ── New message detection ────────────────────────────────────

const lastSeenCount = ref(0);
const unreadCount = computed(() => Math.max(0, items.value.length - lastSeenCount.value));

function markRead(): void {
  lastSeenCount.value = items.value.length;
}

// ── Input parsing ────────────────────────────────────────────

function send(): void {
  const raw = input.value.trim();
  const cmd = parseChatCommand(raw, { isDm: !!props.isDm });
  if (!cmd) return;
  // /w and /note are private even when malformed: a half-typed whisper is a
  // local notice, never a line in the public chat.
  if (cmd.kind === 'usage') {
    emit('notice', cmd.text, raw);
  } else if ((cmd.kind === 'whisper' || cmd.kind === 'note') && cmd.text.length > MESSAGE_MAX_CHARS) {
    emit('notice', TOO_LONG, raw);
  } else if (cmd.kind === 'whisper') {
    emit('send-whisper', cmd.name, cmd.text);
  } else if (cmd.kind === 'note') {
    emit('send-note', cmd.text);
  } else {
    emit('send', cmd.text);
  }
  input.value = '';
}

const inputEl = ref<HTMLInputElement | null>(null);
/** An error line's "Edit" puts the typed line back in the box. */
function restoreDraft(line: LocalChatLine): void {
  if (line.kind === 'error' && line.draft) input.value = line.draft;
  emit('dismiss-line', line.id);
  void nextTick(() => inputEl.value?.focus());
}

function privateLineTime(line: PrivateChatLine): string {
  return line.at ? new Date(line.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

function privateLineAria(line: PrivateChatLine): string {
  const who = line.kind === 'direct' ? line.label : `${line.label}, ${line.direction === 'to' ? 'you' : line.senderName}`;
  return `Private message ${who}: ${line.text}. Open the conversation.`;
}

function choiceLabel(c: { username: string; characterNames: string[] }): string {
  return c.characterNames.length ? `${c.characterNames.join(', ')} (${c.username})` : c.username;
}

function pickWhisperTarget(line: LocalChatLine, uid: string): void {
  if (line.kind !== 'choose') return;
  emit('whisper-to', uid, line.message, line.id);
}

// ── Message display helpers ──────────────────────────────────

const SYSTEM_TYPES = new Set([
  'join', 'leave', 'damage', 'heal', 'condition', 'rest',
  'initiative', 'level-up', 'system',
]);

function isSystem(entry: FirestoreCampaignLogEntry): boolean {
  return SYSTEM_TYPES.has(entry.type);
}

function isWhisper(entry: FirestoreCampaignLogEntry): boolean {
  // 'whisper' is not a CampaignLogType — legacy/heuristic check, message prefix is the real signal.
  // Legacy only: whispers written to the shared log before campaign messaging. New ones are private
  // conversation lines; the step-9 migration moves the old ones out of the log after the deploy.
  return (entry.type as string) === 'whisper' || (entry.message?.startsWith('[Whisper') ?? false);
}

function isNote(entry: FirestoreCampaignLogEntry): boolean {
  return entry.type === 'note';
}

function isDiceRoll(entry: FirestoreCampaignLogEntry): boolean {
  // Dice rolls have a distinctive pattern in the message
  // 'dice' is not a CampaignLogType — legacy/heuristic check, message pattern is the real signal.
  return (entry.type as string) === 'dice' || /\d+d\d+/.test(entry.message ?? '');
}

function entryIcon(type: string): string {
  const icons: Record<string, string> = {
    join: '👋', leave: '🚪', damage: '⚔', heal: '💚',
    condition: '⚡', rest: '💤', initiative: '⚡', 'level-up': '⭐',
    note: '📝', chat: '💬', whisper: '🔒', dice: '🎲',
    power: '⚔', system: '⚙',
  };
  return icons[type] ?? '•';
}

function entryColor(type: string): string {
  const colors: Record<string, string> = {
    damage: '#e07070', heal: '#70c870', condition: '#c8a84b',
    join: '#7aabdf', leave: '#888', 'level-up': '#c8a84b',
    whisper: '#9e7fcb', note: '#888', dice: '#d4a017',
  };
  return colors[type] ?? '';
}

function isOwn(entry: FirestoreCampaignLogEntry): boolean {
  return entry.actorUid === props.currentUserId;
}

function msgTime(entry: FirestoreCampaignLogEntry): string {
  const t = entry.timestamp as { toMillis?: () => number; seconds?: number } | null;
  const ms = typeof t?.toMillis === 'function' ? t.toMillis() : typeof t?.seconds === 'number' ? t.seconds * 1000 : 0;
  return ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

function senderInitial(entry: FirestoreCampaignLogEntry): string {
  return (entry.actorName ?? '?').charAt(0).toUpperCase();
}
</script>

<template>
  <div class="vtt-chat" @click="markRead">
    <div class="chat-header">
      <span class="chat-title">Chat</span>
      <span v-if="unreadCount > 0" class="chat-unread">{{ unreadCount }} new</span>
    </div>

    <div class="chat-log" ref="logEl">
      <div v-if="items.length === 0" class="log-empty">No activity yet</div>

      <template v-for="item in items" :key="item.key">
        <!-- Campaign log lines (public chat, dice, events) -->
        <div
          v-if="item.type === 'log'"
          class="msg"
          :class="{
            'msg--chat': item.entry.type === 'chat',
            'msg--own': isOwn(item.entry) && item.entry.type === 'chat',
            'msg--system': isSystem(item.entry),
            'msg--whisper': isWhisper(item.entry),
            'msg--note': isNote(item.entry),
            'msg--dice': isDiceRoll(item.entry),
          }"
        >
          <!-- System messages (centered, compact) -->
          <template v-if="isSystem(item.entry)">
            <div class="msg-system">
              <span class="msg-system-icon" :style="{ color: entryColor(item.entry.type) }"><UiGlyph :glyph="entryIcon(item.entry.type)" /></span>
              <span class="msg-system-text">{{ item.entry.message }}</span>
            </div>
          </template>

          <!-- DM notes (only visible to DM). Legacy: new /note lines go to the DM team conversation. -->
          <template v-else-if="isNote(item.entry)">
            <div class="msg-note" v-if="isDm">
              <span class="msg-note-icon"><UiGlyph name="notebook-pen" /></span>
              <span class="msg-note-text">{{ item.entry.message }}</span>
            </div>
          </template>

          <!-- Legacy whispers (written to the shared log before campaign messaging) -->
          <template v-else-if="isWhisper(item.entry)">
            <div class="msg-whisper">
              <span class="msg-whisper-badge">Whisper</span>
              <span class="msg-sender">{{ item.entry.actorName }}</span>
              <span class="msg-text">{{ item.entry.message }}</span>
            </div>
          </template>

          <!-- Regular chat / dice / power messages -->
          <template v-else>
            <div class="msg-bubble" :class="{ 'msg-bubble--own': isOwn(item.entry) }">
              <div class="msg-avatar" :style="{ background: isOwn(item.entry) ? 'var(--accent, #7b5ea7)' : '#555' }">
                <img v-if="isOwn(item.entry) && currentUserAvatar" :src="currentUserAvatar" class="avatar-img" alt="" />
                <span v-else>{{ senderInitial(item.entry) }}</span>
              </div>
              <div class="msg-content">
                <span class="msg-sender" :class="{ 'msg-sender--own': isOwn(item.entry) }">
                  {{ isOwn(item.entry) ? 'You' : item.entry.actorName }}
                  <!-- Timestamp so chat lines up with the combat log. -->
                  <span class="msg-time">{{ msgTime(item.entry) }}</span>
                </span>
                <span class="msg-text">{{ item.entry.message }}</span>
              </div>
            </div>
          </template>
        </div>

        <!-- Your private conversation lines from this session: click to open the conversation -->
        <div v-else-if="item.type === 'private'" class="msg msg--private">
          <button
            type="button"
            class="msg-pm"
            :class="{
              'msg-pm--own': item.line.direction === 'to',
              'msg-pm--failed': item.line.state === 'failed',
              'msg-pm--deleted': item.line.deleted,
            }"
            :aria-label="privateLineAria(item.line)"
            @click="emit('open-thread', item.line.threadId)"
          >
            <span class="msg-pm-head">
              <span class="msg-pm-lock" aria-hidden="true"><UiGlyph name="lock" /></span>
              <span class="msg-pm-label">{{ item.line.label }}</span>
              <span v-if="item.line.kind !== 'direct'" class="msg-sender">{{ item.line.direction === 'to' ? 'You' : item.line.senderName }}</span>
              <span v-if="item.line.state === 'sending'" class="msg-pm-state">sending…</span>
              <span v-else-if="item.line.state === 'failed'" class="msg-pm-state msg-pm-state--failed">not sent</span>
              <span v-else class="msg-time">{{ privateLineTime(item.line) }}</span>
            </span>
            <span class="msg-text msg-pm-text" :class="{ 'msg-pm-text--roll': item.line.isRoll }">{{ item.line.text }}</span>
          </button>
        </div>

        <!-- Local lines: the /w chooser and errors (only on this screen, never stored) -->
        <div v-else class="msg msg--local">
          <div v-if="item.line.kind === 'choose'" class="msg-local msg-local--choose" role="group" :aria-label="item.line.text">
            <span class="msg-local-text">{{ item.line.text }}</span>
            <div class="msg-local-actions">
              <button
                v-for="c in item.line.candidates"
                :key="c.uid"
                type="button"
                class="msg-local-btn"
                :disabled="!!c.blockText"
                :title="c.blockText ?? `Send it to ${choiceLabel(c)}`"
                @click="pickWhisperTarget(item.line, c.uid)"
              >{{ choiceLabel(c) }}</button>
              <button type="button" class="msg-local-btn msg-local-btn--ghost" @click="emit('dismiss-line', item.line.id)">Cancel</button>
            </div>
          </div>
          <div v-else class="msg-local msg-local--error" role="status">
            <span class="msg-local-text">{{ item.line.text }}</span>
            <div class="msg-local-actions">
              <button v-if="item.line.draft" type="button" class="msg-local-btn msg-local-btn--ghost" @click="restoreDraft(item.line)">Edit</button>
              <button type="button" class="msg-local-btn msg-local-btn--ghost" aria-label="Dismiss" @click="emit('dismiss-line', item.line.id)">✕</button>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- Input area -->
    <div class="chat-input-area">
      <div v-if="messaging" class="chat-hint">
        /w name message = private message{{ isDm ? ', /note message = DM team' : ' (/w DM message reaches the DM)' }}
      </div>
      <div class="chat-input-row">
        <input
          ref="inputEl"
          v-model="input"
          class="chat-input"
          :placeholder="messaging ? (isDm ? 'Chat, /w name, /note…' : 'Say something, or /w name…') : 'Say something...'"
          aria-label="Chat message"
          @keydown.enter="send"
        />
        <button class="chat-send" @click="send" :disabled="!input.trim()">Send</button>
      </div>
      <div class="chat-dice-row">
        <button
          v-for="d in QUICK_DICE" :key="d"
          class="chat-die" :title="`Roll 1d${d}`"
          @click="quickRoll(d)"
        >d{{ d }}</button>
        <input
          v-model.number="diceMod" type="number" class="chat-dice-mod"
          aria-label="Roll modifier" title="Modifier added to quick rolls"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.vtt-chat {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.chat-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 10px; border-bottom: 1px solid var(--border-color, #333); flex-shrink: 0;
}
.chat-title { font-weight: 600; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted, #888); }
.chat-unread {
  font-size: var(--text-3xs); font-weight: 700; padding: 1px 6px; border-radius: var(--border-radius-md);
  background: var(--accent, #7b5ea7); color: #fff;
}

.chat-dice-row { display: flex; gap: 4px; align-items: center; padding-top: 6px; }
.chat-die {
  flex: 1; background: var(--bg-primary, #1a1a1a); border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); padding: 3px 0;
  font-size: var(--text-2xs); cursor: pointer; font-variant-numeric: tabular-nums;
}
.chat-die:hover { border-color: var(--accent, #7b5ea7); }
.chat-dice-mod {
  width: 3rem; background: var(--bg-primary, #1a1a1a); border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); padding: 3px 4px; font-size: var(--text-2xs);
}

.chat-log {
  flex: 1; overflow-y: auto; padding: 6px 8px;
  display: flex; flex-direction: column; gap: 4px;
}

.log-empty { color: var(--text-muted, #888); font-size: var(--text-sm); text-align: center; padding: 16px; }

/* Message types */
.msg { font-size: var(--text-sm); }

/* System messages */
.msg-system {
  display: flex; gap: 4px; align-items: center; justify-content: center;
  padding: 2px 0; font-size: var(--text-2xs); color: var(--text-muted, #888);
}
.msg-system-icon { font-size: var(--text-2xs); }
.msg-system-text { font-style: italic; }

/* DM notes */
.msg-note {
  display: flex; gap: 4px; align-items: flex-start; padding: 4px 8px;
  background: rgba(136,136,136,0.06); border: 1px dashed var(--border-color, #444);
  border-radius: var(--border-radius); font-size: var(--text-xs); color: var(--text-muted, #888);
}
.msg-note-icon { font-size: var(--text-2xs); flex-shrink: 0; }
.msg-note-text { font-style: italic; }

/* Whispers */
.msg-whisper {
  display: flex; flex-direction: column; gap: 1px; padding: 4px 8px;
  background: rgba(158,127,203,0.08); border-left: 2px solid var(--accent, #7b5ea7);
  border-radius: 0 5px 5px 0; font-size: var(--text-xs);
}
.msg-whisper-badge {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; color: var(--accent, #7b5ea7);
}

/* Private conversation lines (campaign messaging): whisper-styled, with a
   lock; the whole line is a button that opens the conversation. */
.msg-pm {
  display: flex; flex-direction: column; gap: 1px; width: 100%; min-width: 0;
  padding: 4px 8px; text-align: left; font: inherit; font-size: var(--text-xs); color: inherit;
  background: rgba(158,127,203,0.08); border: none; border-left: 2px solid var(--accent, #7b5ea7);
  border-radius: 0 5px 5px 0; cursor: pointer;
}
.msg-pm:hover { background: rgba(158,127,203,0.16); }
.msg-pm:focus-visible { outline: 2px solid var(--accent, #7b5ea7); outline-offset: 1px; }
.msg-pm--own { border-left-style: dashed; }
.msg-pm--failed { border-left-color: var(--accent-red, #d95b5b); }
.msg-pm--deleted .msg-pm-text { font-style: italic; color: var(--text-muted, #888); }
.msg-pm-head { display: flex; align-items: baseline; gap: 5px; flex-wrap: wrap; min-width: 0; }
.msg-pm-lock { font-size: var(--text-3xs); }
.msg-pm-label {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em;
  color: var(--accent, #7b5ea7); overflow-wrap: anywhere;
}
.msg-pm-state { font-size: var(--text-3xs); color: var(--text-muted, #888); }
.msg-pm-state--failed { color: var(--accent-red, #d95b5b); font-weight: 700; }
.msg-pm-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.msg-pm-text--roll { font-family: monospace; font-weight: 600; }

/* Local lines: the /w chooser and error lines (this screen only) */
.msg-local {
  display: flex; flex-direction: column; gap: 4px; padding: 5px 8px;
  border: 1px dashed var(--border-color, #444); border-radius: var(--border-radius); font-size: var(--text-xs);
  color: var(--text-secondary, #aaa);
}
.msg-local--error { border-color: color-mix(in srgb, var(--accent-red, #d95b5b) 55%, transparent); }
.msg-local-text { overflow-wrap: anywhere; }
.msg-local-actions { display: flex; flex-wrap: wrap; gap: 4px; }
.msg-local-btn {
  padding: 3px 10px; min-height: 28px; font: inherit; font-size: var(--text-xs); cursor: pointer;
  background: var(--bg-hover, #22252f); color: var(--text-primary, #e8e8e8);
  border: 1px solid var(--accent, #7b5ea7); border-radius: var(--border-radius); max-width: 100%; overflow-wrap: anywhere; text-align: left;
}
.msg-local-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--accent, #7b5ea7) 18%, transparent); }
.msg-local-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.msg-local-btn--ghost { border-color: var(--border-color, #444); background: none; }
.msg-local-btn:focus-visible { outline: 2px solid var(--accent, #7b5ea7); outline-offset: 1px; }
@media (pointer: coarse) {
  .msg-local-btn { min-height: 44px; }
  .msg-pm { min-height: 44px; }
}

/* Regular chat bubbles */
.msg-bubble {
  display: flex; gap: 6px; align-items: flex-start;
}
.msg-bubble--own { flex-direction: row-reverse; }

.msg-avatar {
  width: 24px; height: 24px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  color: #fff; font-size: var(--text-3xs); font-weight: 700; flex-shrink: 0; overflow: hidden;
}
.avatar-img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }

.msg-content { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.msg-sender { font-weight: 600; font-size: var(--text-2xs); color: var(--text-muted, #888); }
.msg-time { font-weight: 400; font-size: var(--text-3xs); color: var(--text-muted, #888); opacity: 0.75; margin-left: 5px; }
.msg-sender--own { color: var(--accent, #7b5ea7); }
.msg-text { color: var(--text-primary, #e8e8e8); line-height: 1.4; word-break: break-word; }

.msg--own .msg-content { align-items: flex-end; }
.msg--own .msg-text {
  background: rgba(123,94,167,0.15); padding: 3px 8px; border-radius: var(--border-radius-md); display: inline-block;
}

/* Dice roll styling */
.msg--dice .msg-text { font-family: monospace; font-weight: 600; color: var(--accent-gold); }

/* Input area */
.chat-input-area {
  border-top: 1px solid var(--border-color, #333); flex-shrink: 0; padding: 6px 8px;
  display: flex; flex-direction: column; gap: 3px;
}
.chat-hint { font-size: var(--text-3xs); color: var(--text-muted, #666); padding: 0 2px; }

.chat-input-row { display: flex; gap: 4px; }
.chat-input {
  flex: 1; padding: 6px 8px; background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444); border-radius: var(--border-radius);
  color: var(--text-primary, #e8e8e8); font-size: var(--text-sm);
  min-height: 36px;
}
.chat-input:focus { border-color: var(--accent, #7b5ea7); }
.chat-send {
  padding: 6px 12px; background: var(--accent, #7b5ea7); border: none; color: white;
  border-radius: var(--border-radius); font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  min-height: 36px; min-width: 52px;
}
.chat-send:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.chat-send:disabled { opacity: 0.35; cursor: not-allowed; }

@media (max-width: 767px) {
  .chat-input { min-height: 44px; font-size: var(--text-base); }
  .chat-send { min-height: 44px; min-width: 60px; }
}
</style>
