<script setup lang="ts">
/**
 * Composer — writing a message.
 *
 *   - Enter sends, Shift+Enter is a new line; 4,000 characters (the counter shows near the limit)
 *   - attach up to 4 files (JPEG/PNG/WebP/GIF/PDF, 10 MB each after the browser resizes images to 2,048 px on the
 *     long side; GIFs pass through): the upload starts as soon as a file is picked, with per-file progress, Retry on
 *     a failed upload, and ✕ to take one off (an uploaded one is deleted again) — also by paste and drag-and-drop
 *   - share: a handout you can see, a compendium entry (the site's search), or one of your characters here
 *   - @mention autocomplete from the conversation's people (↑ ↓ Enter/Tab, Esc)
 *   - the reply chip, the typing signal (the parent throttles it), and — when you can't send — the reason instead
 *     of the box (D1 off, muted by the DM, a one-person direct conversation, Proving Grounds)
 * The parent (ConversationPane) works out mentions and sends; this component only gathers the message.
 */
import { ref, reactive, computed, watch, nextTick, onUnmounted, useId } from 'vue';
import {
  MESSAGE_MAX_ATTACHMENTS, MESSAGE_MAX_CHARS, SHARE_TEXT_MAX, clip,
  type MessageAttachment, type MessageShare, type ReplyRef,
} from '@heroic4e/shared';
import {
  prepareAttachment, uploadAttachment, deleteUploadedAttachment, type PreparedAttachment,
} from '../../firebaseMessaging.js';
import { watchCampaignMaterials, type CampaignMaterial } from '../../firebaseCampaigns.js';
import { loadCharacter } from '../../firebase.js';
import { api } from '../../api/client.js';
import { ATTACHMENT_ACCEPT, formatBytes, isImageType, sortAttachmentPick } from '../../utils/messagingFiles.js';
import { mentionQueryAt, mentionCandidates, insertMention } from '../../utils/messagingView.js';
import { useToast } from '../../composables/useToast.js';

const props = defineProps<{
  cid: string;
  tid: string;
  myUid: string;
  /** The conversation's people (mention autocomplete). */
  participants: Array<{ uid: string; name: string }>;
  /** Why you can't send here (SEND_BLOCK_TEXT), or null. */
  blocked: string | null;
  /** The campaign context is still loading. */
  loading?: boolean;
  isDmTeam: boolean;
  /** Your characters linked to this campaign. */
  myCharacterIds: string[];
  replyTo: ReplyRef | null;
  compact?: boolean;
}>();

const emit = defineEmits<{
  send: [payload: { text: string; attachments: MessageAttachment[]; share: MessageShare | null; replyTo: ReplyRef | null }];
  typing: [];
  'stop-typing': [];
  'cancel-reply': [];
}>();

const toast = useToast();
const uid = useId();
const text = ref('');
const inputEl = ref<HTMLTextAreaElement | null>(null);
const fileEl = ref<HTMLInputElement | null>(null);

// ── Attachments ────────────────────────────────────────────

interface Staged {
  key: number;
  file: File;
  name: string;
  image: boolean;
  status: 'preparing' | 'uploading' | 'done' | 'failed';
  progress: number;
  error: string | null;
  prepared: PreparedAttachment | null;
  result: MessageAttachment | null;
  cancel: (() => void) | null;
  preview: string | null;
}

let stagedKey = 0;
const staged = ref<Staged[]>([]);

function revokePreview(s: Staged): void {
  if (s.preview) { URL.revokeObjectURL(s.preview); s.preview = null; }
}

async function run(s: Staged): Promise<void> {
  s.error = null;
  s.progress = 0;
  try {
    if (!s.prepared) {
      s.status = 'preparing';
      s.prepared = await prepareAttachment(s.file);
      if (!staged.value.includes(s)) return;
      s.name = s.prepared.name;
      if (s.image && !s.preview) s.preview = URL.createObjectURL(s.prepared.blob);
    }
    s.status = 'uploading';
    const up = uploadAttachment(props.cid, props.tid, props.myUid, s.prepared, (f) => { s.progress = f; });
    s.cancel = up.cancel;
    const att = await up.promise;
    s.cancel = null;
    if (!staged.value.includes(s)) { void deleteUploadedAttachment(att.path); return; }
    s.result = att;
    s.status = 'done';
  } catch (e) {
    s.cancel = null;
    if ((e as { code?: string })?.code === 'storage/canceled') return;
    s.status = 'failed';
    const code = (e as { code?: string })?.code ?? '';
    s.error = code === 'storage/unauthorized'
      ? "Upload refused: you can't add files here."
      : code.startsWith('storage/')
        ? 'Upload failed. Check your connection.'
        : (e as Error)?.message || 'Upload failed.';
  }
}

function addFiles(files: File[]): void {
  if (props.blocked || files.length === 0) return;
  const { accepted, rejected } = sortAttachmentPick(files, staged.value.length);
  for (const line of rejected) toast.error(line);
  for (const { file, contentType } of accepted) {
    staged.value.push({
      key: ++stagedKey, file, name: file.name, image: isImageType(contentType), status: 'preparing', progress: 0,
      error: null, prepared: null, result: null, cancel: null, preview: null,
    });
    void run(staged.value[staged.value.length - 1]);
  }
}

function onPick(e: Event): void {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  addFiles(files);
}

function removeStaged(s: Staged): void {
  s.cancel?.();
  if (s.result) void deleteUploadedAttachment(s.result.path);
  revokePreview(s);
  staged.value = staged.value.filter(x => x !== s);
}

function onPaste(e: ClipboardEvent): void {
  const files = [...(e.clipboardData?.files ?? [])];
  if (files.length === 0) return;
  if (!e.clipboardData?.getData('text')) e.preventDefault();
  addFiles(files);
}

const dragging = ref(false);
function onDrop(e: DragEvent): void {
  dragging.value = false;
  addFiles([...(e.dataTransfer?.files ?? [])]);
}

// ── Share ──────────────────────────────────────────────────

const share = ref<MessageShare | null>(null);
const shareOpen = ref(false);
const shareTab = ref<'material' | 'entry' | 'character'>('material');
const shareMenuEl = ref<HTMLElement | null>(null);
const shareBtnEl = ref<HTMLButtonElement | null>(null);

const materials = ref<CampaignMaterial[]>([]);
const materialsLoaded = ref(false);
let unsubMaterials: (() => void) | null = null;

const characters = ref<Array<{ id: string; name: string; sub: string }>>([]);
const charactersLoaded = ref(false);

const entryQuery = ref('');
const entryResults = ref<Array<{ id: string; name: string; sub: string }>>([]);
const entrySearching = ref(false);
const entryError = ref<string | null>(null);
let entryTimer: ReturnType<typeof setTimeout> | null = null;
let entrySeq = 0;

function categoryLabel(c: string): string {
  const s = String(c ?? '').replace(/[-_]/g, ' ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Entry';
}

function loadShareSources(): void {
  if (!unsubMaterials) {
    unsubMaterials = watchCampaignMaterials(props.cid, { isDm: props.isDmTeam, uid: props.myUid }, (list) => {
      materials.value = list;
      materialsLoaded.value = true;
    });
  }
  if (!charactersLoaded.value) {
    void Promise.all(props.myCharacterIds.map(id => loadCharacter(id).catch(() => null))).then((list) => {
      characters.value = list
        .filter((c): c is NonNullable<typeof c> => !!c)
        .map(c => ({ id: c.id, name: c.name || 'Unnamed character', sub: [`Level ${c.level ?? '?'}`, c.raceName, c.className].filter(Boolean).join(' ') }));
      charactersLoaded.value = true;
    });
  }
}

// the member row (your characters, your role) can arrive after the menu first opened
watch(() => props.myCharacterIds.join(','), () => {
  charactersLoaded.value = false;
  if (shareOpen.value) loadShareSources();
});
watch(() => props.isDmTeam, () => {
  if (!unsubMaterials) return;
  unsubMaterials();
  unsubMaterials = null;
  materialsLoaded.value = false;
  if (shareOpen.value) loadShareSources();
});

function onShareDocPointer(e: Event): void {
  const t = e.target as Node | null;
  if (t && (shareMenuEl.value?.contains(t) || shareBtnEl.value?.contains(t))) return;
  closeShare(false);
}

async function openShare(): Promise<void> {
  loadShareSources();
  shareOpen.value = true;
  document.addEventListener('pointerdown', onShareDocPointer, true);
  await nextTick();
  shareMenuEl.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
}

function closeShare(refocus = true): void {
  if (!shareOpen.value) return;
  shareOpen.value = false;
  document.removeEventListener('pointerdown', onShareDocPointer, true);
  if (refocus) shareBtnEl.value?.focus();
}

function onShareKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeShare(); }
}

function onTabKey(e: KeyboardEvent): void {
  const tabs: Array<typeof shareTab.value> = ['material', 'entry', 'character'];
  const i = tabs.indexOf(shareTab.value);
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    shareTab.value = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    nextTick(() => shareMenuEl.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());
  }
}

watch(entryQuery, (q) => {
  if (entryTimer) clearTimeout(entryTimer);
  entryError.value = null;
  if (q.trim().length < 2) { entryResults.value = []; entrySearching.value = false; return; }
  entrySearching.value = true;
  const seq = ++entrySeq;
  entryTimer = setTimeout(async () => {
    try {
      const res = await api.search(q.trim(), { limit: 8 });
      if (seq !== entrySeq) return;
      entryResults.value = res.items.map(r => ({
        id: r.entry.id,
        name: r.entry.name,
        sub: [categoryLabel(r.entry.category), r.entry.level != null ? `Level ${r.entry.level}` : null, r.entry.sourceBook || null].filter(Boolean).join(' · '),
      }));
    } catch {
      if (seq === entrySeq) { entryResults.value = []; entryError.value = "The compendium search didn't answer. Try again."; }
    } finally {
      if (seq === entrySeq) entrySearching.value = false;
    }
  }, 250);
});

function pickShare(s: MessageShare): void {
  share.value = { type: s.type, id: s.id, title: clip(s.title, SHARE_TEXT_MAX), sub: s.sub ? clip(s.sub, SHARE_TEXT_MAX) : null };
  closeShare(false);
  nextTick(() => inputEl.value?.focus());
}

function materialKind(m: CampaignMaterial): string {
  if (m.contentType.startsWith('image/')) return 'Image';
  if (m.contentType === 'application/pdf') return 'PDF';
  return 'File';
}

// ── Mentions ───────────────────────────────────────────────

const mention = reactive<{ open: boolean; start: number; items: Array<{ uid: string; name: string }>; active: number }>({
  open: false, start: 0, items: [], active: 0,
});

function updateMention(): void {
  const el = inputEl.value;
  if (!el) return;
  const q = mentionQueryAt(text.value, el.selectionStart ?? text.value.length);
  const items = q ? mentionCandidates(props.participants, q.query, props.myUid) : [];
  mention.open = !!q && items.length > 0;
  mention.start = q?.start ?? 0;
  mention.items = items;
  if (mention.active >= items.length) mention.active = 0;
}

function chooseMention(i: number): void {
  const el = inputEl.value;
  const p = mention.items[i];
  if (!el || !p) return;
  const next = insertMention(text.value, mention.start, el.selectionStart ?? text.value.length, p.name);
  text.value = next.text;
  mention.open = false;
  nextTick(() => { el.focus(); el.setSelectionRange(next.caret, next.caret); autoSize(); });
}

// ── Typing, sizing, sending ────────────────────────────────

function autoSize(): void {
  const el = inputEl.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, props.compact ? 140 : 200)}px`;
}

function onInput(): void {
  autoSize();
  updateMention();
  if (text.value.trim()) emit('typing');
}

const uploading = computed(() => staged.value.some(s => s.status === 'preparing' || s.status === 'uploading'));
const uploadFailed = computed(() => staged.value.some(s => s.status === 'failed'));
const over = computed(() => text.value.length > MESSAGE_MAX_CHARS);
const canSend = computed(() => !props.blocked && !props.loading && !uploading.value && !uploadFailed.value && !over.value
  && (text.value.trim().length > 0 || staged.value.length > 0 || !!share.value));
const sendHint = computed(() => {
  if (uploading.value) return 'Waiting for uploads…';
  if (uploadFailed.value) return 'Retry or remove the failed upload first.';
  return '';
});

function submit(): void {
  if (!canSend.value) return;
  emit('send', {
    text: text.value.trim(),
    attachments: staged.value.map(s => s.result!).filter(Boolean),
    share: share.value,
    replyTo: props.replyTo,
  });
  for (const s of staged.value) revokePreview(s);
  staged.value = [];
  text.value = '';
  share.value = null;
  mention.open = false;
  emit('cancel-reply');
  emit('stop-typing');
  nextTick(autoSize);
}

function onKeydown(e: KeyboardEvent): void {
  if (mention.open) {
    if (e.key === 'ArrowDown') { e.preventDefault(); mention.active = (mention.active + 1) % mention.items.length; return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); mention.active = (mention.active - 1 + mention.items.length) % mention.items.length; return; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); chooseMention(mention.active); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); mention.open = false; return; }
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    submit();
    return;
  }
  if (e.key === 'Escape' && props.replyTo) { e.preventDefault(); emit('cancel-reply'); }
}

/** The caret moved without typing (arrows, Home/End): the @mention suggestions follow it. */
function onKeyup(e: KeyboardEvent): void {
  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) updateMention();
}

function onBlur(): void {
  emit('stop-typing');
  // let a click on a mention option land first
  setTimeout(() => { mention.open = false; }, 150);
}

onUnmounted(() => {
  document.removeEventListener('pointerdown', onShareDocPointer, true);
  unsubMaterials?.();
  if (entryTimer) clearTimeout(entryTimer);
  // anything uploaded but never sent is deleted again
  for (const s of staged.value) {
    s.cancel?.();
    if (s.result) void deleteUploadedAttachment(s.result.path);
    revokePreview(s);
  }
});

defineExpose({ focus: () => inputEl.value?.focus() });
</script>

<template>
  <div v-if="blocked" class="composer-blocked" role="note">
    <span aria-hidden="true"><UiGlyph name="lock" /></span> {{ blocked }}
  </div>

  <div
    v-else
    class="composer"
    :class="{ 'composer--compact': compact, 'composer--drag': dragging }"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.prevent="onDrop"
  >
    <!-- Reply chip -->
    <div v-if="replyTo" class="cmp-chip">
      <span class="cmp-chip-text"><UiGlyph name="undo-2" /> Replying to <strong>{{ replyTo.senderName }}</strong>: {{ replyTo.preview }}</span>
      <button type="button" class="cmp-x" aria-label="Cancel the reply" @click="emit('cancel-reply')">✕</button>
    </div>

    <!-- Share chip -->
    <div v-if="share" class="cmp-chip cmp-chip--share">
      <span class="cmp-chip-text">
        {{ share.type === 'material' ? '📄 Handout' : share.type === 'entry' ? '📖 Compendium' : '🛡 Character' }}:
        <strong>{{ share.title }}</strong>
        <template v-if="share.type === 'material' && isDmTeam"> · everyone here gets access to it</template>
      </span>
      <button type="button" class="cmp-x" aria-label="Remove the share" @click="share = null">✕</button>
    </div>

    <!-- Attachment tray -->
    <ul v-if="staged.length" class="cmp-tray" aria-label="Attachments">
      <li v-for="s in staged" :key="s.key" class="cmp-att" :class="`cmp-att--${s.status}`">
        <img v-if="s.preview" :src="s.preview" alt="" class="cmp-att-thumb" />
        <span v-else class="cmp-att-icon" aria-hidden="true"><UiGlyph :name="s.image ? 'image' : 'file-text'" /></span>
        <span class="cmp-att-body">
          <span class="cmp-att-name">{{ s.name }}</span>
          <span v-if="s.status === 'preparing'" class="cmp-att-meta">Preparing…</span>
          <span v-else-if="s.status === 'uploading'" class="cmp-att-meta">
            <span class="cmp-progress" role="progressbar" :aria-valuenow="Math.round(s.progress * 100)" aria-valuemin="0" aria-valuemax="100" :aria-label="`Uploading ${s.name}`">
              <span class="cmp-progress-bar" :style="{ width: `${Math.round(s.progress * 100)}%` }" />
            </span>
          </span>
          <span v-else-if="s.status === 'failed'" class="cmp-att-meta cmp-att-meta--err">{{ s.error }}</span>
          <span v-else class="cmp-att-meta">{{ formatBytes(s.result?.size ?? 0) }}</span>
        </span>
        <button v-if="s.status === 'failed'" type="button" class="cmp-mini" @click="run(s)">Retry</button>
        <button type="button" class="cmp-x" :aria-label="`Remove ${s.name}`" @click="removeStaged(s)">✕</button>
      </li>
    </ul>

    <div class="cmp-input-wrap">
      <label class="sr-only" :for="`${uid}-text`">Message</label>
      <textarea
        :id="`${uid}-text`"
        ref="inputEl"
        v-model="text"
        class="cmp-input"
        rows="1"
        :placeholder="loading ? 'Loading…' : 'Write a message…'"
        :disabled="loading"
        :aria-describedby="`${uid}-hint`"
        :aria-controls="mention.open ? `${uid}-mentions` : undefined"
        :aria-activedescendant="mention.open ? `${uid}-mention-${mention.active}` : undefined"
        aria-autocomplete="list"
        @input="onInput"
        @keydown="onKeydown"
        @click="updateMention"
        @keyup="onKeyup"
        @blur="onBlur"
        @paste="onPaste"
      />
      <ul v-if="mention.open" :id="`${uid}-mentions`" class="cmp-mentions" role="listbox" aria-label="People to mention">
        <li
          v-for="(p, i) in mention.items"
          :id="`${uid}-mention-${i}`"
          :key="p.uid"
          role="option"
          class="cmp-mention"
          :class="{ active: i === mention.active }"
          :aria-selected="i === mention.active"
          @mousedown.prevent="chooseMention(i)"
        >@{{ p.name }}</li>
      </ul>
    </div>

    <div class="cmp-bar">
      <input ref="fileEl" type="file" :accept="ATTACHMENT_ACCEPT" multiple hidden @change="onPick" />
      <button
        type="button"
        class="cmp-tool"
        :disabled="loading || staged.length >= MESSAGE_MAX_ATTACHMENTS"
        :title="staged.length >= MESSAGE_MAX_ATTACHMENTS ? `${MESSAGE_MAX_ATTACHMENTS} attachments at most` : 'Attach images or PDFs (10 MB each)'"
        aria-label="Attach files"
        @click="fileEl?.click()"
      ><UiGlyph name="paperclip" /><span class="cmp-tool-label">Attach</span></button>

      <div class="cmp-share-wrap">
        <button
          ref="shareBtnEl"
          type="button"
          class="cmp-tool"
          :disabled="loading"
          aria-haspopup="dialog"
          :aria-expanded="shareOpen"
          aria-label="Share a handout, compendium entry or character"
          @click="shareOpen ? closeShare() : openShare()"
        ><UiGlyph name="share-2" /><span class="cmp-tool-label">Share</span></button>

        <div v-if="shareOpen" ref="shareMenuEl" class="cmp-share" role="dialog" aria-label="Share" @keydown="onShareKey">
          <div class="cmp-share-tabs" role="tablist" aria-label="What to share" @keydown="onTabKey">
            <button
              v-for="t in (['material', 'entry', 'character'] as const)"
              :key="t"
              type="button"
              role="tab"
              class="cmp-share-tab"
              :aria-selected="shareTab === t"
              :tabindex="shareTab === t ? 0 : -1"
              @click="shareTab = t"
            >{{ t === 'material' ? 'Handout' : t === 'entry' ? 'Compendium' : 'Character' }}</button>
          </div>

          <div v-if="shareTab === 'material'" class="cmp-share-body" role="tabpanel">
            <p v-if="!materialsLoaded" class="cmp-share-note">Loading handouts…</p>
            <p v-else-if="materials.length === 0" class="cmp-share-note">
              {{ isDmTeam ? 'No handouts yet. Upload them on the Materials tab.' : 'No handouts are shared with you yet.' }}
            </p>
            <template v-else>
              <button
                v-for="mat in materials"
                :key="mat.id"
                type="button"
                class="cmp-share-item"
                @click="pickShare({ type: 'material', id: mat.id, title: mat.name, sub: `${materialKind(mat)} · ${formatBytes(mat.size)}` })"
              >
                <span class="cmp-share-name">{{ mat.name }}</span>
                <span class="cmp-share-sub">{{ materialKind(mat) }} · {{ formatBytes(mat.size) }}</span>
              </button>
            </template>
            <p v-if="isDmTeam && materials.length" class="cmp-share-note">Sharing one here also gives everyone in this conversation access to it.</p>
          </div>

          <div v-else-if="shareTab === 'entry'" class="cmp-share-body" role="tabpanel">
            <label class="sr-only" :for="`${uid}-entry-q`">Search the compendium</label>
            <input
              :id="`${uid}-entry-q`"
              v-model="entryQuery"
              class="cmp-share-search"
              type="search"
              placeholder="Search powers, feats, items, monsters…"
              autocomplete="off"
            />
            <p v-if="entrySearching" class="cmp-share-note">Searching…</p>
            <p v-else-if="entryError" class="cmp-share-note">{{ entryError }}</p>
            <p v-else-if="entryQuery.trim().length >= 2 && entryResults.length === 0" class="cmp-share-note">Nothing found.</p>
            <button
              v-for="r in entryResults"
              :key="r.id"
              type="button"
              class="cmp-share-item"
              @click="pickShare({ type: 'entry', id: r.id, title: r.name, sub: r.sub })"
            >
              <span class="cmp-share-name">{{ r.name }}</span>
              <span class="cmp-share-sub">{{ r.sub }}</span>
            </button>
          </div>

          <div v-else class="cmp-share-body" role="tabpanel">
            <p v-if="!charactersLoaded" class="cmp-share-note">Loading your characters…</p>
            <p v-else-if="characters.length === 0" class="cmp-share-note">You have no characters in this campaign. Share one from the campaign's overview first.</p>
            <button
              v-for="c in characters"
              :key="c.id"
              type="button"
              class="cmp-share-item"
              @click="pickShare({ type: 'character', id: c.id, title: c.name, sub: c.sub })"
            >
              <span class="cmp-share-name">{{ c.name }}</span>
              <span class="cmp-share-sub">{{ c.sub }}</span>
            </button>
          </div>
        </div>
      </div>

      <span :id="`${uid}-hint`" class="cmp-hint">
        <template v-if="text.length > MESSAGE_MAX_CHARS - 500">
          <span :class="{ 'cmp-over': over }">{{ text.length.toLocaleString() }} / {{ MESSAGE_MAX_CHARS.toLocaleString() }}</span>
        </template>
        <template v-else-if="sendHint">{{ sendHint }}</template>
        <template v-else><span class="cmp-keys">Enter to send · Shift+Enter for a new line</span></template>
      </span>

      <button type="button" class="cmp-send" :disabled="!canSend" @click="submit">Send</button>
    </div>
  </div>
</template>

<style scoped>
.composer {
  display: flex; flex-direction: column; gap: 6px;
  padding: 8px 10px;
  border-top: 1px solid var(--border-primary);
  background: var(--bg-secondary);
  position: relative;
}
.composer--drag { outline: 2px dashed var(--accent-gold); outline-offset: -4px; }
.composer-blocked {
  padding: 12px 14px;
  border-top: 1px solid var(--border-primary);
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: var(--text-sm);
}

.cmp-chip {
  display: flex; align-items: center; gap: 6px;
  padding: 4px 4px 4px 10px;
  border-left: 3px solid var(--accent-gold); border-radius: var(--border-radius-sm);
  background: var(--bg-surface);
  font-size: var(--text-xs); color: var(--text-secondary);
  min-width: 0;
}
.cmp-chip--share { border-left-color: var(--accent-blue); }
.cmp-chip-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmp-x {
  flex-shrink: 0; width: 28px; height: 28px;
  border: none; border-radius: var(--border-radius); background: none;
  color: var(--text-muted); cursor: pointer; font-size: var(--text-base);
}
.cmp-x:hover { background: var(--bg-hover); color: var(--text-primary); }

.cmp-tray { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.cmp-att {
  display: flex; align-items: center; gap: 8px; min-width: 0;
  padding: 4px 4px 4px 6px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-surface);
}
.cmp-att--failed { border-color: var(--accent-red); }
.cmp-att-thumb { width: 36px; height: 36px; object-fit: cover; border-radius: var(--border-radius-sm); flex-shrink: 0; }
.cmp-att-icon { width: 36px; text-align: center; flex-shrink: 0; }
.cmp-att-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.cmp-att-name { font-size: var(--text-xs); font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmp-att-meta { font-size: var(--text-2xs); color: var(--text-muted); }
.cmp-att-meta--err { color: var(--accent-red); }
.cmp-progress { display: block; height: 4px; border-radius: 2px; background: var(--bg-active); overflow: hidden; }
.cmp-progress-bar { display: block; height: 100%; background: var(--accent-gold); transition: width 0.15s; }
.cmp-mini {
  flex-shrink: 0; min-height: 28px; padding: 0 8px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-secondary); color: var(--text-primary);
  font-size: var(--text-2xs); font-weight: 600; font-family: inherit; cursor: pointer;
}

.cmp-input-wrap { position: relative; }
.cmp-input {
  display: block; width: 100%;
  min-height: 40px; max-height: 200px;
  padding: 9px 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
  background: var(--bg-primary); color: var(--text-primary);
  font: inherit; font-size: var(--text-base); line-height: 1.4;
  resize: none; overflow-y: auto;
}
.cmp-input:focus { border-color: var(--accent-gold); outline: none; box-shadow: 0 0 0 1px var(--accent-gold); }
.cmp-mentions {
  position: absolute; left: 0; bottom: calc(100% + 4px); z-index: 30;
  list-style: none; margin: 0; padding: 4px;
  min-width: 200px; max-width: 100%;
  background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}
.cmp-mention { padding: 7px 10px; border-radius: var(--border-radius); font-size: var(--text-sm); color: var(--text-primary); cursor: pointer; }
.cmp-mention.active, .cmp-mention:hover { background: var(--bg-hover); color: var(--accent-gold); }

.cmp-bar { display: flex; align-items: center; gap: 6px; min-width: 0; }
.cmp-tool {
  display: inline-flex; align-items: center; gap: 4px;
  min-height: 34px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-surface); color: var(--text-secondary);
  font-size: var(--text-xs); font-weight: 600; font-family: inherit; cursor: pointer;
  flex-shrink: 0;
}
.cmp-tool:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.cmp-tool:disabled { opacity: 0.5; cursor: default; }
.composer--compact .cmp-tool-label { display: none; }
.cmp-hint { flex: 1; min-width: 0; font-size: var(--text-2xs); color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; }
.cmp-over { color: var(--accent-red); font-weight: 700; }
.cmp-send {
  min-height: 34px; padding: 0 16px;
  border: none; border-radius: var(--border-radius);
  background: var(--accent-gold); color: var(--accent-ink);
  font-size: var(--text-sm); font-weight: 700; font-family: inherit; cursor: pointer;
  flex-shrink: 0;
}
.cmp-send:hover:not(:disabled) { filter: brightness(1.1); }
.cmp-send:disabled { opacity: 0.45; cursor: default; }

.cmp-share-wrap { position: relative; }
.cmp-share {
  position: absolute; left: 0; bottom: calc(100% + 6px); z-index: 30;
  width: min(340px, calc(100vw - 32px));
  max-height: min(360px, 60vh);
  display: flex; flex-direction: column;
  background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.4);
}
.cmp-share-tabs { display: flex; border-bottom: 1px solid var(--border-primary); }
.cmp-share-tab {
  flex: 1; min-height: 36px;
  border: none; border-bottom: 2px solid transparent; background: none;
  color: var(--text-muted); font-size: var(--text-xs); font-weight: 600; font-family: inherit; cursor: pointer;
}
.cmp-share-tab[aria-selected="true"] { color: var(--text-primary); border-bottom-color: var(--accent-gold); }
.cmp-share-body { overflow-y: auto; padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.cmp-share-note { margin: 4px 6px; font-size: var(--text-xs); color: var(--text-muted); }
.cmp-share-search {
  width: 100%; min-height: 34px; padding: 0 10px; margin-bottom: 4px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary); font: inherit; font-size: var(--text-sm);
}
.cmp-share-item {
  display: flex; flex-direction: column; align-items: flex-start; gap: 1px;
  width: 100%; padding: 7px 8px;
  border: none; border-radius: var(--border-radius); background: none; text-align: left;
  color: var(--text-primary); font-family: inherit; cursor: pointer;
}
.cmp-share-item:hover, .cmp-share-item:focus-visible { background: var(--bg-hover); }
.cmp-share-name { font-size: var(--text-sm); font-weight: 600; overflow-wrap: anywhere; }
.cmp-share-sub { font-size: var(--text-2xs); color: var(--text-muted); }

@media (max-width: 480px) {
  .cmp-keys { display: none; }
  .cmp-tool-label { display: none; }
}
@media (pointer: coarse) {
  .cmp-x, .cmp-mini { min-width: 44px; min-height: 44px; }
  .cmp-tool, .cmp-send, .cmp-share-tab { min-height: 44px; }
  .cmp-share-item, .cmp-mention { min-height: 44px; }
  .cmp-input { font-size: var(--text-lg); } /* iOS zooms into inputs under 16px */
}
</style>
