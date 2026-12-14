<script setup lang="ts">
/**
 * Update 2 (the kit): an empty place says what it is for in one line and offers the one next thing to do. An icon
 * (Lucide, decoration), a title, a sentence, and the actions in the slot.
 */
import type { Component } from 'vue';

withDefaults(defineProps<{
  icon?: Component | null;
  title: string;
  text?: string;
  /** `compact` for a side panel; the default fills the space it is given and centres itself. */
  compact?: boolean;
}>(), { icon: null, text: '', compact: false });
</script>

<template>
  <div class="ui-empty" :class="{ 'ui-empty--compact': compact }">
    <component :is="icon" v-if="icon" class="ui-empty__icon" :size="compact ? 22 : 32" :stroke-width="1.5" aria-hidden="true" />
    <h3 class="ui-empty__title">{{ title }}</h3>
    <p v-if="text" class="ui-empty__text">{{ text }}</p>
    <div v-if="$slots.default" class="ui-empty__actions"><slot /></div>
  </div>
</template>

<style scoped>
.ui-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center;
  color: var(--text-secondary); min-height: 100%;
}
.ui-empty--compact { padding: var(--space-4) var(--space-3); min-height: 0; }
.ui-empty__icon { color: var(--text-muted); }
.ui-empty__title { margin: 0; font-size: var(--text-lg); font-weight: 600; color: var(--text-primary); }
.ui-empty--compact .ui-empty__title { font-size: var(--text-base); }
.ui-empty__text { margin: 0; max-width: 46ch; font-size: var(--text-sm); line-height: 1.5; }
.ui-empty__actions { display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: center; margin-top: var(--space-2); }
</style>
