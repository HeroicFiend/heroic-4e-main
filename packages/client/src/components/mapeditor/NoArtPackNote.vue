<script setup lang="ts">
/**
 * The map editor's empty state for an art panel on a copy without the
 * licensed art pack (data/artPack.ts): shown in place of the thumbnails,
 * which would only be broken images.
 */
import { NO_ART_PACK_MESSAGE } from '../../data/artPack.js';

defineProps<{ detail?: string }>();
</script>

<template>
  <div class="no-art-pack" role="note">
    <p class="no-art-pack-title">{{ NO_ART_PACK_MESSAGE }}</p>
    <p v-if="detail" class="no-art-pack-detail">{{ detail }}</p>
  </div>
</template>

<style scoped>
.no-art-pack {
  margin: 6px 0;
  padding: 8px 10px;
  border: 1px dashed var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted, #888);
  font-size: var(--text-2xs);
  line-height: 1.4;
}
.no-art-pack-title {
  margin: 0;
  font-weight: 600;
  color: var(--text-secondary, #aab);
}
.no-art-pack-detail {
  margin: 4px 0 0;
}
</style>
