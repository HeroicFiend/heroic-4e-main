<script setup lang="ts">
/**
 * MessageItem — one message in a conversation.
 *
 * Text is rendered as TEXT: linkSegments() splits it into plain runs and http(s) links, each shown as a text node
 * or an <a target="_blank" rel="noopener noreferrer nofollow">. Nothing from a message is ever rendered as raw HTML.
 * Line breaks are kept (white-space: pre-wrap).
 *
 * Also: attachments (thumbnail + lightbox, PDF card), a share card, a roll card, system lines, "Message deleted",
 * "edited", the reactions row (tap toggles YOUR reaction only), the reply chip (jumps to the original), the
 * "Seen" receipt under your last message, optimistic "Sending…" / failed-with-Retry, and the actions menu:
 * reply, react, edit + delete (your own, D7), report (others'), copy text.
 *
 * The sender's name and the reply chip come from the pane (`senderName`, `reply`): the member-row name for the
 * sender's uid and the quoted message as it is now — never the senderName a message stored for itself first.
 */
import { ref, computed, nextTick, onUnmounted, useId } from 'vue';
import {
  REACTIONS, MESSAGE_MAX_CHARS, linkSegments,
  type MessageAttachment, type ReactionKey,
} from '@heroic4e/shared';
import {
  clockTime, reactionChips, splitHighlight,
  type ConversationMessage, type Receipt, type ReplyView,
} from '../../utils/messagingView.js';
import { useToast } from '../../composables/useToast.js';
import AttachmentView from './AttachmentView.vue';
import AttachmentLightbox from './AttachmentLightbox.vue';
import ShareCard from './ShareCard.vue';
import RollCard from './RollCard.vue';
import { copyText as copyToClipboard } from '../../utils/clipboard.js';

const props = defineProps<{
  message: ConversationMessage;
  myUid: string;
  cid: string;
  /** First message of a run from this sender: show the name. */
  showSender: boolean;
  /** Who sent it, as the pane resolves the uid (member row, then departedNames, then the stored name). */
  senderName: string;
  /** The reply chip: the quoted message as it is now when loaded, else the stored quote. */
  reply?: ReplyView | null;
  receipt?: Receipt | null;
  /** The in-conversation search text (hits are <mark>ed). */
  highlight?: string;
  /** The search match or reply target in focus. */
  current?: boolean;
  /** You can send here (reply). */
  canSend: boolean;
  /** You're a participant (reactions). */
  canReact: boolean;
  isDmTeam: boolean;
  showOtherCharacters: boolean;
  nameOf: (uid: string) => string;
}>();

const emit = defineEmits<{
  reply: [];
  react: [key: ReactionKey];
  save: [text: string];
  delete: [];
  report: [];
  jump: [messageId: string];
  retry: [];
  discard: [];
}>();

const toast = useToast();
const uid = useId();

const m = computed(() => props.message);
const mine = computed(() => m.value.senderUid === props.myUid);
const isSystem = computed(() => m.value.kind === 'system');
const settled = computed(() => m.value.status === 'sent' && m.value.at != null);
const segments = computed(() => linkSegments(m.value.text ?? ''));
const parts = (text: string) => splitHighlight(text, props.highlight ?? '');
const images = computed(() => (m.value.attachments ?? []).filter(a => a.contentType.startsWith('image/')));
const files = computed(() => (m.value.attachments ?? []).filter(a => !a.contentType.startsWith('image/')));
const chips = computed(() => reactionChips(m.value.reactions, props.myUid, props.nameOf));
const timeText = computed(() => (m.value.at != null ? clockTime(m.value.at) : ''));
const timeTitle = computed(() => (m.value.at != null ? new Date(m.value.at).toLocaleString() : ''));

const canReactHere = computed(() => props.canReact && settled.value && !m.value.deleted && !isSystem.value);
const canReplyHere = computed(() => props.canSend && settled.value && !m.value.deleted && !isSystem.value);
const canEdit = computed(() => mine.value && settled.value && !m.value.deleted && (m.value.kind === 'text' || m.value.kind === 'share'));
const canDelete = computed(() => mine.value && settled.value && !m.value.deleted);
const canReport = computed(() => !mine.value && settled.value && !m.value.deleted && !isSystem.value);
const canCopy = computed(() => !m.value.deleted && !!(m.value.text ?? '').trim());
const hasActions = computed(() => canReactHere.value || canReplyHere.value || canEdit.value || canDelete.value || canReport.value || canCopy.value);

// ── Actions menu ───────────────────────────────────────────

const menuOpen = ref(false);
const menuUp = ref(false);
const menuEl = ref<HTMLElement | null>(null);
const triggerEl = ref<HTMLButtonElement | null>(null);

function menuItems(): HTMLElement[] {
  return [...(menuEl.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
}

function onDocPointer(e: Event): void {
  const t = e.target as Node | null;
  if (t && (menuEl.value?.contains(t) || triggerEl.value?.contains(t))) return;
  closeMenu(false);
}

async function openMenu(): Promise<void> {
  const r = triggerEl.value?.getBoundingClientRect();
  menuUp.value = !!r && r.bottom + 260 > window.innerHeight;
  menuOpen.value = true;
  document.addEventListener('pointerdown', onDocPointer, true);
  await nextTick();
  menuItems()[0]?.focus();
}

function closeMenu(refocus = true): void {
  if (!menuOpen.value) return;
  menuOpen.value = false;
  document.removeEventListener('pointerdown', onDocPointer, true);
  if (refocus) triggerEl.value?.focus();
}

function onMenuKey(e: KeyboardEvent): void {
  const items = menuItems();
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
  if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  if (e.key === 'Tab') closeMenu(false);
}

onUnmounted(() => document.removeEventListener('pointerdown', onDocPointer, true));

function act(fn: () => void): void {
  closeMenu(false);
  fn();
}

async function copyText(): Promise<void> {
  // 0.8.351: utils/clipboard (timeout + fallback; a failure is a toast, never a throw).
  await copyToClipboard(m.value.text ?? '', { success: 'Copied.' });
}

// ── Editing ────────────────────────────────────────────────

const editing = ref(false);
const draft = ref('');
const editEl = ref<HTMLTextAreaElement | null>(null);
const canSave = computed(() => {
  const t = draft.value.trim();
  if (draft.value.length > MESSAGE_MAX_CHARS) return false;
  // a text message needs words unless it carries attachments (delete it instead)
  if (!t && m.value.kind === 'text' && (m.value.attachments ?? []).length === 0) return false;
  return t !== (m.value.text ?? '').trim();
});

async function startEdit(): Promise<void> {
  draft.value = m.value.text ?? '';
  editing.value = true;
  await nextTick();
  const el = editEl.value;
  if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
}

function cancelEdit(): void {
  editing.value = false;
  nextTick(() => triggerEl.value?.focus());
}

function saveEdit(): void {
  if (!canSave.value) return;
  emit('save', draft.value.trim());
  editing.value = false;
}

function onEditKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); return; }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); saveEdit(); }
}

// ── Lightbox, receipt names ────────────────────────────────

const lightboxOpen = ref(false);
const lightboxIndex = ref(0);
function openImage(a: MessageAttachment): void {
  lightboxIndex.value = Math.max(0, images.value.indexOf(a));
  lightboxOpen.value = true;
}

const showSeenNames = ref(false);
const seenIsGroup = computed(() => !!props.receipt && props.receipt.label !== 'Seen');
</script>

<template>
  <!-- System line ("Kael joined the conversation") -->
  <div v-if="isSystem" class="msg-system" :data-mid="message.id" role="listitem">
    <span>{{ message.text }}</span>
    <time v-if="timeText" class="msg-system-time" :datetime="message.at ? new Date(message.at).toISOString() : undefined" :title="timeTitle">{{ timeText }}</time>
  </div>

  <div
    v-else
    class="msg"
    :class="{ 'msg--mine': mine, 'msg--current': current, 'msg--failed': message.status === 'failed', 'msg--run': !showSender }"
    :data-mid="message.id"
    role="listitem"
  >
    <div class="msg-col">
      <div v-if="showSender" class="msg-head">
        <span class="msg-sender">{{ mine ? 'You' : senderName }}</span>
        <time v-if="timeText" class="msg-time" :datetime="message.at ? new Date(message.at).toISOString() : undefined" :title="timeTitle">{{ timeText }}</time>
      </div>

      <div class="msg-bubble-row">
        <div class="msg-bubble">
          <span v-if="message.legacy" class="msg-legacy" title="Moved here from the table chat, where this used to be stored">from the table chat</span>

          <!-- Reply chip: jumps to the original (shown as it is now when it's loaded) -->
          <button
            v-if="reply && !message.deleted"
            type="button"
            class="msg-reply"
            :aria-label="`Replying to ${reply.senderName}: ${reply.preview}. Go to that message.`"
            @click="emit('jump', reply.id)"
          >
            <span class="msg-reply-name"><UiGlyph name="undo-2" /> {{ reply.senderName }}</span>
            <span class="msg-reply-text" :class="{ 'msg-reply-text--deleted': reply.deleted }">{{ reply.preview }}</span>
          </button>

          <p v-if="message.deleted" class="msg-deleted">Message deleted</p>

          <template v-else>
            <!-- Editing in place -->
            <div v-if="editing" class="msg-edit">
              <label class="sr-only" :for="`${uid}-edit`">Edit your message</label>
              <textarea
                :id="`${uid}-edit`"
                ref="editEl"
                v-model="draft"
                class="msg-edit-input"
                rows="3"
                :maxlength="MESSAGE_MAX_CHARS"
                @keydown="onEditKey"
              />
              <div class="msg-edit-bar">
                <span class="msg-edit-hint">Enter saves · Esc cancels</span>
                <button type="button" class="msg-btn" @click="cancelEdit">Cancel</button>
                <button type="button" class="msg-btn msg-btn--primary" :disabled="!canSave" @click="saveEdit">Save</button>
              </div>
            </div>

            <p v-else-if="segments.length && (message.text ?? '').length" class="msg-text"><template v-for="(seg, i) in segments" :key="i"><a v-if="seg.type === 'link'" :href="seg.href" target="_blank" rel="noopener noreferrer nofollow" class="msg-link"><template v-for="(p, j) in parts(seg.text)" :key="j"><mark v-if="p.hit" class="msg-hit">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template></a><template v-else><template v-for="(p, j) in parts(seg.text)" :key="j"><mark v-if="p.hit" class="msg-hit">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template></template></template></p>

            <RollCard v-if="message.roll" :roll="message.roll" />

            <ShareCard
              v-if="message.share"
              :share="message.share"
              :cid="cid"
              :sender-uid="message.senderUid"
              :my-uid="myUid"
              :is-dm-team="isDmTeam"
              :show-other-characters="showOtherCharacters"
            />

            <div v-if="images.length" class="msg-images">
              <AttachmentView v-for="a in images" :key="a.path" :attachment="a" @open="openImage(a)" />
            </div>
            <div v-if="files.length" class="msg-files">
              <AttachmentView v-for="a in files" :key="a.path" :attachment="a" />
            </div>
          </template>

          <span v-if="message.editedAt && !message.deleted" class="msg-edited">edited</span>
        </div>

        <!-- Actions -->
        <div v-if="hasActions && !editing" class="msg-actions">
          <button
            ref="triggerEl"
            type="button"
            class="msg-act"
            :aria-label="`Actions for ${mine ? 'your' : `${senderName}'s`} message`"
            aria-haspopup="menu"
            :aria-expanded="menuOpen"
            @click="menuOpen ? closeMenu() : openMenu()"
          >⋯</button>
          <div
            v-if="menuOpen"
            ref="menuEl"
            class="msg-menu"
            :class="{ 'msg-menu--up': menuUp, 'msg-menu--mine': mine }"
            role="menu"
            :aria-label="'Message actions'"
            @keydown="onMenuKey"
          >
            <div v-if="canReactHere" class="msg-menu-reacts">
              <button
                v-for="r in REACTIONS"
                :key="r.key"
                type="button"
                role="menuitem"
                class="msg-menu-react"
                :aria-label="`React: ${r.label}`"
                :title="r.label"
                @click="act(() => emit('react', r.key))"
              ><UiGlyph :glyph="r.emoji" /></button>
            </div>
            <button v-if="canReplyHere" type="button" role="menuitem" class="msg-menu-item" @click="act(() => emit('reply'))">Reply</button>
            <button v-if="canCopy" type="button" role="menuitem" class="msg-menu-item" @click="act(copyText)">Copy text</button>
            <button v-if="canEdit" type="button" role="menuitem" class="msg-menu-item" @click="act(startEdit)">Edit</button>
            <button v-if="canDelete" type="button" role="menuitem" class="msg-menu-item msg-menu-item--danger" @click="act(() => emit('delete'))">Delete</button>
            <button v-if="canReport" type="button" role="menuitem" class="msg-menu-item" @click="act(() => emit('report'))">Report…</button>
          </div>
        </div>
      </div>

      <!-- Reactions -->
      <div v-if="chips.length && !message.deleted" class="msg-reactions">
        <button
          v-for="c in chips"
          :key="c.key"
          type="button"
          class="msg-chip"
          :class="{ 'msg-chip--mine': c.mine }"
          :aria-pressed="c.mine"
          :disabled="!canReactHere"
          :title="`${c.label}: ${c.names.join(', ')}`"
          :aria-label="`${c.label}, ${c.count}: ${c.names.join(', ')}${canReactHere ? (c.mine ? '. Remove yours' : '. Add yours') : ''}`"
          @click="emit('react', c.key)"
        >
          <span aria-hidden="true"><UiGlyph :glyph="c.emoji" /></span>
          <span class="msg-chip-count" aria-hidden="true">{{ c.count }}</span>
        </button>
      </div>

      <!-- Send state and receipt -->
      <div v-if="message.status === 'sending'" class="msg-status">Sending…</div>
      <div v-else-if="message.status === 'failed'" class="msg-status msg-status--failed" role="alert">
        <span>{{ message.error || 'Not sent.' }}</span>
        <button type="button" class="msg-btn" @click="emit('retry')">Retry</button>
        <button type="button" class="msg-btn" @click="emit('discard')">Discard</button>
      </div>
      <div v-else-if="receipt" class="msg-receipt">
        <button
          v-if="seenIsGroup"
          type="button"
          class="msg-seen"
          :title="receipt.names.join(', ')"
          :aria-expanded="showSeenNames"
          @click="showSeenNames = !showSeenNames"
        >{{ receipt.label }}</button>
        <span v-else>{{ receipt.label }}</span>
        <span v-if="showSeenNames && seenIsGroup" class="msg-seen-names">{{ receipt.names.join(', ') }}</span>
      </div>
    </div>

    <AttachmentLightbox
      v-if="images.length"
      v-model:open="lightboxOpen"
      v-model:index="lightboxIndex"
      :images="images"
    />
  </div>
</template>

<style scoped>
.msg { display: flex; padding: 6px 12px 2px; min-width: 0; }
.msg--run { padding-top: 1px; }
.msg--mine { justify-content: flex-end; }
.msg-col { display: flex; flex-direction: column; gap: 3px; max-width: min(88%, 620px); min-width: 0; }
.msg--mine .msg-col { align-items: flex-end; }

.msg-head { display: flex; align-items: baseline; gap: 8px; padding: 0 4px; }
.msg-sender { font-size: var(--text-xs); font-weight: 700; color: var(--text-secondary); }
.msg--mine .msg-sender { color: var(--accent-gold); }
.msg-time { font-size: var(--text-2xs); color: var(--text-muted); }

.msg-bubble-row { display: flex; align-items: flex-start; gap: 4px; min-width: 0; max-width: 100%; }
.msg--mine .msg-bubble-row { flex-direction: row-reverse; }

.msg-bubble {
  display: flex; flex-direction: column; gap: 6px;
  min-width: 0; max-width: 100%;
  padding: 7px 11px;
  border: 1px solid var(--border-primary);
  border-radius: 12px 12px 12px 4px;
  background: var(--bg-surface);
  color: var(--text-primary);
}
.msg--mine .msg-bubble {
  border-radius: 12px 12px 4px 12px;
  background: color-mix(in srgb, var(--accent-gold) 13%, var(--bg-surface));
  border-color: color-mix(in srgb, var(--accent-gold) 30%, var(--border-primary));
}
.msg--current .msg-bubble { outline: 2px solid var(--accent-blue); outline-offset: 2px; }
.msg--failed .msg-bubble { border-color: var(--accent-red); opacity: 0.85; }

.msg-text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: var(--text-base);
  line-height: 1.45;
}
.msg-link { color: var(--accent-blue); text-decoration: underline; overflow-wrap: anywhere; }
.msg-hit { background: color-mix(in srgb, var(--accent-gold) 45%, transparent); color: inherit; border-radius: 2px; }
.msg-deleted { margin: 0; font-style: italic; color: var(--text-muted); font-size: var(--text-sm); }
.msg-edited { align-self: flex-end; font-size: var(--text-3xs); color: var(--text-muted); }
.msg-legacy {
  align-self: flex-start;
  font-size: var(--text-3xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--text-muted);
}

.msg-reply {
  display: flex; flex-direction: column; align-items: flex-start; gap: 1px;
  max-width: 100%; min-width: 0;
  padding: 4px 8px;
  border: none; border-left: 3px solid var(--accent-gold); border-radius: var(--border-radius-sm);
  background: color-mix(in srgb, var(--text-primary) 6%, transparent);
  color: inherit; font: inherit; text-align: left; cursor: pointer;
}
.msg-reply:hover { background: color-mix(in srgb, var(--text-primary) 10%, transparent); }
.msg-reply-name { font-size: var(--text-2xs); font-weight: 700; color: var(--text-secondary); }
.msg-reply-text {
  font-size: var(--text-xs); color: var(--text-muted);
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.msg-reply-text--deleted { font-style: italic; }

.msg-images { display: flex; flex-wrap: wrap; gap: 6px; max-width: 100%; }
.msg-files { display: flex; flex-direction: column; gap: 6px; max-width: 100%; }

.msg-edit { display: flex; flex-direction: column; gap: 6px; min-width: min(420px, 70vw); max-width: 100%; }
.msg-edit-input {
  width: 100%; min-height: 64px; resize: vertical;
  padding: 6px 8px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary);
  font: inherit; font-size: var(--text-base);
}
.msg-edit-bar { display: flex; align-items: center; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
.msg-edit-hint { font-size: var(--text-2xs); color: var(--text-muted); margin-right: auto; }

.msg-btn {
  min-height: 28px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-secondary); color: var(--text-primary);
  font-size: var(--text-xs); font-weight: 600; font-family: inherit; cursor: pointer;
}
.msg-btn:hover:not(:disabled) { background: var(--bg-hover); }
.msg-btn:disabled { opacity: 0.5; cursor: default; }
.msg-btn--primary { background: var(--accent-gold); border-color: var(--accent-gold); color: var(--accent-ink); }
.msg-btn--primary:hover:not(:disabled) { background: var(--accent-gold); filter: brightness(1.1); }

.msg-actions { position: relative; flex-shrink: 0; }
.msg-act {
  width: 28px; height: 28px;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid transparent; border-radius: var(--border-radius);
  background: transparent; color: var(--text-muted);
  font-size: var(--text-lg2); line-height: 1; cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s, background 0.12s;
}
.msg:hover .msg-act, .msg:focus-within .msg-act, .msg-act[aria-expanded="true"] { opacity: 1; }
.msg-act:hover { background: var(--bg-hover); color: var(--text-primary); }
@media (hover: none), (pointer: coarse) {
  .msg-act { opacity: 0.7; width: 44px; height: 44px; }
}
.msg-menu {
  position: absolute; top: calc(100% + 4px); left: 0; z-index: 40;
  min-width: 190px;
  display: flex; flex-direction: column; padding: 4px;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}
.msg-menu--mine { left: auto; right: 0; }
.msg-menu--up { top: auto; bottom: calc(100% + 4px); }
.msg-menu-reacts { display: grid; grid-template-columns: repeat(6, 1fr); gap: 2px; padding: 2px 2px 6px; border-bottom: 1px solid var(--border-primary); margin-bottom: 4px; }
.msg-menu-react {
  min-height: 32px; border: none; border-radius: var(--border-radius); background: none;
  font-size: var(--text-lg2); cursor: pointer;
}
.msg-menu-react:hover, .msg-menu-react:focus-visible { background: var(--bg-hover); }
.msg-menu-item {
  display: block; width: 100%; text-align: left;
  padding: 8px 10px; border: none; border-radius: var(--border-radius);
  background: none; color: var(--text-primary);
  font-size: var(--text-sm); font-family: inherit; cursor: pointer;
}
.msg-menu-item:hover, .msg-menu-item:focus-visible { background: var(--bg-hover); color: var(--accent-gold); }
.msg-menu-item--danger { color: var(--accent-red); }
@media (pointer: coarse) {
  .msg-menu-react, .msg-menu-item { min-height: 44px; }
}

.msg-reactions { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 2px; }
.msg-chip {
  display: inline-flex; align-items: center; gap: 4px;
  min-height: 26px; padding: 0 8px;
  border: 1px solid var(--border-primary); border-radius: 999px;
  background: var(--bg-secondary); color: var(--text-primary);
  font-size: var(--text-xs); font-family: inherit; cursor: pointer;
}
.msg-chip:disabled { cursor: default; }
.msg-chip--mine { border-color: var(--accent-gold); background: color-mix(in srgb, var(--accent-gold) 16%, var(--bg-secondary)); }
.msg-chip-count { font-weight: 700; }
@media (pointer: coarse) { .msg-chip { min-height: 36px; padding: 0 10px; } }

.msg-status { font-size: var(--text-2xs); color: var(--text-muted); padding: 0 4px; }
.msg-status--failed { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--accent-red); }
.msg-receipt { display: flex; flex-direction: column; align-items: flex-end; font-size: var(--text-2xs); color: var(--text-muted); padding: 0 4px; }
.msg-seen { background: none; border: none; padding: 0; color: inherit; font: inherit; cursor: pointer; text-decoration: underline dotted; }
.msg-seen-names { color: var(--text-secondary); max-width: 280px; text-align: right; }

.msg-system {
  display: flex; justify-content: center; align-items: baseline; gap: 6px; flex-wrap: wrap;
  padding: 6px 16px;
  font-size: var(--text-xs); font-style: italic; color: var(--text-muted); text-align: center;
}
.msg-system-time { font-style: normal; font-size: var(--text-3xs); }
</style>
