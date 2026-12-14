<script setup lang="ts">
/**
 * Update 2 (D7): "this is loading", said one way everywhere. 33 places wrote a bare "Loading…" (some with three
 * dots, some with an ellipsis) in their own grey; a list page showed that one word where its list would be.
 *
 *   <UiLoading />                      a spinner and the word, in a line of text
 *   <UiLoading :rows="5" />            the shape of a list that is on its way: five blocks, no jump when it lands
 *   <UiLoading label="Reading the log…" />
 *
 * Registered on the app (main.ts), so a template needs no import.
 */
withDefaults(defineProps<{
  /** Blocks of a list still loading. 0 = the one-line form. */
  rows?: number;
  /** A row's height (any CSS length). */
  rowHeight?: string;
  label?: string;
}>(), { rows: 0, rowHeight: '56px', label: 'Loading…' });
</script>

<template>
  <span v-if="rows <= 0" class="ui-loading" role="status">
    <span class="btn__spinner" aria-hidden="true"></span>
    <span>{{ label }}</span>
  </span>
  <div v-else class="ui-loading-rows" role="status" aria-busy="true">
    <span class="sr-only">{{ label }}</span>
    <span v-for="n in rows" :key="n" class="kit-skeleton ui-loading-row" :style="{ height: rowHeight }" aria-hidden="true"></span>
  </div>
</template>

<style>
.ui-loading { display: inline-flex; align-items: center; gap: var(--space-2); color: var(--text-secondary); font-size: var(--text-sm); }
.ui-loading-rows { display: flex; flex-direction: column; gap: var(--space-2); width: 100%; }
.ui-loading-row { display: block; width: 100%; border-radius: var(--border-radius); }
</style>
