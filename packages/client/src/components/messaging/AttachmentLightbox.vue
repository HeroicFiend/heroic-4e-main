<script setup lang="ts">
/**
 * AttachmentLightbox — a message's images full size, one at a time (← → between them, Escape closes, focus is
 * trapped and returned by the dialog primitive). Images come from the same getBlob() object-URL cache as the
 * thumbnails; Download saves the local copy.
 */
import { ref, computed, watch } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogClose, DialogTitle, DialogDescription } from 'reka-ui';
import type { MessageAttachment } from '@heroic4e/shared';
import { attachmentObjectUrl } from '../../firebaseMessaging.js';

const props = defineProps<{
  open: boolean;
  images: MessageAttachment[];
  index: number;
}>();
const emit = defineEmits<{
  'update:open': [value: boolean];
  'update:index': [value: number];
}>();

const current = computed(() => props.images[Math.min(Math.max(0, props.index), props.images.length - 1)] ?? null);
const url = ref<string | null>(null);
const failed = ref(false);

watch(() => [props.open, current.value?.path] as const, async ([open, path]) => {
  url.value = null;
  failed.value = false;
  if (!open || !path) return;
  try {
    const u = await attachmentObjectUrl(path);
    if (current.value?.path === path) url.value = u;
  } catch {
    failed.value = true;
  }
}, { immediate: true });

function step(d: number): void {
  if (props.images.length < 2) return;
  emit('update:index', (props.index + d + props.images.length) % props.images.length);
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
}
</script>

<template>
  <DialogRoot :open="open" @update:open="v => emit('update:open', v)">
    <DialogPortal>
      <DialogOverlay class="lb-overlay" />
      <DialogContent class="lb" @keydown="onKey">
        <div class="lb-bar">
          <DialogTitle class="lb-title">{{ current?.name ?? 'Image' }}</DialogTitle>
          <DialogDescription class="sr-only">
            The image at full size.{{ images.length > 1 ? ' The left and right arrow keys move between this message\'s images.' : '' }}
          </DialogDescription>
          <span v-if="images.length > 1" class="lb-count">{{ index + 1 }} / {{ images.length }}</span>
          <a v-if="url && current" class="lb-btn" :href="url" :download="current.name">Download</a>
          <DialogClose class="lb-btn lb-close" aria-label="Close">✕</DialogClose>
        </div>
        <div class="lb-stage">
          <button v-if="images.length > 1" type="button" class="lb-nav lb-nav--prev" aria-label="Previous image" @click="step(-1)">‹</button>
          <img v-if="url" :src="url" :alt="current?.name ?? ''" class="lb-img" />
          <p v-else-if="failed" class="lb-msg">Couldn't load this image.</p>
          <p v-else class="lb-msg"><UiLoading /></p>
          <button v-if="images.length > 1" type="button" class="lb-nav lb-nav--next" aria-label="Next image" @click="step(1)">›</button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.lb-overlay { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.85); z-index: 1100; }
.lb {
  position: fixed; inset: 0; z-index: 1101;
  display: flex; flex-direction: column;
  color: var(--text-primary);
}
.lb-bar {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 12px; min-height: 52px;
  background: rgba(0, 0, 0, 0.55);
}
.lb-title { flex: 1; min-width: 0; margin: 0; font-size: var(--text-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); }
.lb-count { font-size: var(--text-xs); color: var(--text-primary); flex-shrink: 0; }
.lb-btn {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 44px; min-height: 36px; padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, 0.25); border-radius: var(--border-radius);
  background: rgba(255, 255, 255, 0.08); color: #f2f2f2;
  font-size: var(--text-sm); font-family: inherit; text-decoration: none; cursor: pointer;
  flex-shrink: 0;
}
.lb-btn:hover { background: rgba(255, 255, 255, 0.16); color: #fff; text-decoration: none; }
.lb-stage { position: relative; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 12px; }
.lb-img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: var(--border-radius-sm); }
.lb-msg { color: var(--text-primary); }
.lb-nav {
  position: absolute; top: 50%; transform: translateY(-50%);
  width: 48px; height: 64px;
  border: none; border-radius: var(--border-radius-md);
  background: rgba(0, 0, 0, 0.45); color: #fff; font-size: var(--text-3xl); cursor: pointer;
}
.lb-nav:hover { background: rgba(0, 0, 0, 0.7); }
.lb-nav--prev { left: 8px; }
.lb-nav--next { right: 8px; }
@media (pointer: coarse) { .lb-btn { min-height: 44px; } }
</style>
