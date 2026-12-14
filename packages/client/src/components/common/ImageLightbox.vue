<script setup lang="ts">
/**
 * ImageLightbox — one image at the size of the window (0.8.354, x9Lj8dFfKcZtDoZxi1G0: "for the monster image
 * be able to be expanded to show a bigger version of the image"). The same dialog the messages' attachment viewer uses
 * (reka-ui: focus trapped and returned, Escape or a click on the backdrop closes), for an image this page already has
 * a URL for.
 */
import { computed } from 'vue';
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogClose, DialogTitle, DialogDescription } from 'reka-ui';
import { safeImageUrl, safeLinkUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  open: boolean;
  src: string;
  /** What the image is of — the dialog's title and the image's alt text. */
  title: string;
}>();
const emit = defineEmits<{ 'update:open': [value: boolean] }>();
// The picture can come from a stored document (a homebrew monster's portrait): only picture addresses are shown,
// and the "open" link only when the address is an ordinary web link.
const imgSrc = computed(() => safeImageUrl(props.src));
const openHref = computed(() => (imgSrc.value ? safeLinkUrl(imgSrc.value) : null));
</script>

<template>
  <DialogRoot :open="open" @update:open="v => emit('update:open', v)">
    <DialogPortal>
      <DialogOverlay class="ilb-overlay" />
      <DialogContent class="ilb" data-testid="image-lightbox">
        <div class="ilb-bar">
          <DialogTitle class="ilb-title">{{ title }}</DialogTitle>
          <DialogDescription class="sr-only">The image at full size. Escape closes it.</DialogDescription>
          <a v-if="openHref" class="ilb-btn" :href="openHref" target="_blank" rel="noopener noreferrer">Open in a new tab <UiGlyph name="arrow-up-right" /></a>
          <DialogClose class="ilb-btn" aria-label="Close">✕</DialogClose>
        </div>
        <!-- A click on the empty stage closes, like the backdrop it covers. -->
        <div class="ilb-stage" @click.self="emit('update:open', false)">
          <img v-if="imgSrc" :src="imgSrc" :alt="title" class="ilb-img" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.ilb-overlay { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.85); z-index: 1100; }
.ilb {
  position: fixed; inset: 0; z-index: 1101;
  display: flex; flex-direction: column;
  color: var(--text-primary);
}
.ilb-bar {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 12px; min-height: 52px;
  background: rgba(0, 0, 0, 0.55);
}
.ilb-title { flex: 1; min-width: 0; margin: 0; font-size: var(--text-sm); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); }
.ilb-btn {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 44px; min-height: 36px; padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, 0.25); border-radius: var(--border-radius);
  background: rgba(255, 255, 255, 0.08); color: #f2f2f2;
  font-size: var(--text-sm); font-family: inherit; text-decoration: none; cursor: pointer;
  flex-shrink: 0;
}
.ilb-btn:hover { background: rgba(255, 255, 255, 0.16); color: #fff; text-decoration: none; }
.ilb-stage { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 12px; }
.ilb-img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: var(--border-radius-sm); }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@media (pointer: coarse) { .ilb-btn { min-height: 44px; } }
@media print { .ilb, .ilb-overlay { display: none; } }
</style>
