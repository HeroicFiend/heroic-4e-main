<script setup lang="ts">
/**
 * AttachmentView — one attachment on a message.
 *   image  a thumbnail (sized from the stored width/height, so nothing jumps while it loads); activating it opens
 *          the lightbox (the parent's AttachmentLightbox).
 *   PDF    a file card with Open (new tab) and Download.
 * Every read goes through attachmentObjectUrl() — Storage getBlob(), which storage.rules checks for THIS reader
 * each time — into a local object URL. No download URL is ever made or stored.
 */
import { ref, computed, onMounted } from 'vue';
import type { MessageAttachment } from '@heroic4e/shared';
import { attachmentObjectUrl } from '../../firebaseMessaging.js';
import { formatBytes } from '../../utils/messagingFiles.js';

const props = defineProps<{ attachment: MessageAttachment }>();
const emit = defineEmits<{ open: [] }>();

const url = ref<string | null>(null);
const loading = ref(false);
const failed = ref(false);
const isImage = computed(() => props.attachment.contentType.startsWith('image/'));

async function load(): Promise<string | null> {
  if (url.value) return url.value;
  loading.value = true;
  failed.value = false;
  try {
    url.value = await attachmentObjectUrl(props.attachment.path);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
  return url.value;
}

onMounted(() => { if (isImage.value) void load(); });

/** The thumbnail box: the image's own aspect, at most 300 × 260 (it shrinks with a narrow column). */
const box = computed(() => {
  const w = props.attachment.width ?? 0;
  const h = props.attachment.height ?? 0;
  if (!w || !h) return { width: '220px', aspectRatio: '4 / 3' };
  const k = Math.min(1, 300 / w, 260 / h);
  return { width: `${Math.max(60, Math.round(w * k))}px`, aspectRatio: `${w} / ${h}` };
});

async function openFile(): Promise<void> {
  const u = await load();
  if (u) window.open(u, '_blank', 'noopener');
}

async function download(): Promise<void> {
  const u = await load();
  if (!u) return;
  const a = document.createElement('a');
  a.href = u;
  a.download = props.attachment.name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
</script>

<template>
  <div class="att" :class="isImage ? 'att--image' : 'att--file'">
    <template v-if="isImage">
      <button
        type="button"
        class="att-thumb"
        :style="box"
        :aria-label="`Open image ${attachment.name}`"
        :disabled="failed"
        @click="emit('open')"
      >
        <img v-if="url" :src="url" :alt="attachment.name" class="att-img" draggable="false" />
        <span v-else-if="failed" class="att-state">Couldn't load</span>
        <span v-else class="att-state att-state--loading" aria-hidden="true" />
      </button>
      <button v-if="failed" type="button" class="att-retry" @click="load">Try again</button>
    </template>
    <div v-else class="att-file">
      <span class="att-file-icon" aria-hidden="true"><UiGlyph name="file-text" /></span>
      <span class="att-file-body">
        <span class="att-file-name">{{ attachment.name }}</span>
        <span class="att-file-meta">PDF · {{ formatBytes(attachment.size) }}</span>
        <span v-if="failed" class="att-file-err">Couldn't open this file.</span>
      </span>
      <span class="att-file-actions">
        <button type="button" class="att-btn" :disabled="loading" @click="openFile">{{ loading ? '…' : 'Open' }}</button>
        <button type="button" class="att-btn" :disabled="loading" :aria-label="`Download ${attachment.name}`" @click="download">Download</button>
      </span>
    </div>
  </div>
</template>

<style scoped>
.att { max-width: 100%; }
.att--image { display: inline-flex; flex-direction: column; gap: 4px; max-width: 100%; }
.att-thumb {
  display: block; position: relative; overflow: hidden;
  max-width: 100%;
  padding: 0; border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
  background: var(--bg-surface); cursor: zoom-in;
}
.att-thumb:disabled { cursor: default; }
.att-img { display: block; width: 100%; height: 100%; object-fit: cover; }
.att-state {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-xs); color: var(--text-muted);
}
.att-state--loading {
  background: linear-gradient(90deg, var(--bg-surface), var(--bg-hover), var(--bg-surface));
  background-size: 200% 100%;
  animation: att-shimmer 1.2s linear infinite;
}
@keyframes att-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .att-state--loading { animation: none; } }
.att-retry { align-self: flex-start; background: none; border: none; padding: 0; color: var(--accent-gold); font: inherit; font-size: var(--text-xs); cursor: pointer; text-decoration: underline; }

.att-file {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  max-width: 100%; min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
  background: var(--bg-secondary);
}
.att-file-icon { font-size: var(--text-xl); flex-shrink: 0; }
.att-file-body { display: flex; flex-direction: column; min-width: 0; flex: 1 1 140px; }
.att-file-name { font-weight: 600; color: var(--text-primary); overflow-wrap: anywhere; }
.att-file-meta { font-size: var(--text-xs); color: var(--text-muted); }
.att-file-err { font-size: var(--text-xs); color: var(--accent-red); }
.att-file-actions { display: flex; gap: 6px; flex-shrink: 0; }
.att-btn {
  min-height: 28px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-surface); color: var(--text-primary);
  font-size: var(--text-xs); font-weight: 600; font-family: inherit; cursor: pointer;
}
.att-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--accent-gold); }
.att-btn:disabled { opacity: 0.6; cursor: default; }
@media (pointer: coarse) {
  .att-btn { min-height: 44px; padding: 0 14px; }
}
</style>
