<script setup lang="ts">
/**
 * Update 2 (the kit): a placeholder that holds the shape of something still loading, so a page draws its frame at
 * once and nothing jumps when the content arrives. `lines` bars of text height, or one block of a given height.
 * Hidden from assistive technology; the region it stands in should carry `aria-busy` itself.
 */
withDefaults(defineProps<{
  lines?: number;
  /** A block's height (any CSS length). With `height`, `lines` is ignored. */
  height?: string;
  /** The last line's width, so a paragraph does not end in a full bar. */
  lastWidth?: string;
}>(), { lines: 3, height: '', lastWidth: '60%' });
</script>

<template>
  <div class="ui-skel" aria-hidden="true">
    <span v-if="height" class="kit-skeleton" :style="{ height }"></span>
    <template v-else>
      <span
        v-for="n in lines"
        :key="n"
        class="kit-skeleton ui-skel__line"
        :style="{ width: n === lines && lines > 1 ? lastWidth : '100%' }"
      ></span>
    </template>
  </div>
</template>

<style scoped>
.ui-skel { display: flex; flex-direction: column; gap: var(--space-2); width: 100%; }
.ui-skel__line { height: 0.85em; }
</style>
