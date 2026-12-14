<script setup lang="ts">
/**
 * Update 2 (the kit): a large choice — one of two or three ways to go on ("Blank grid", "Let the table run the
 * rules"). A whole-card button: an icon, a name, one sentence, and optionally a "Recommended" mark, a chosen state,
 * or the reason it cannot be chosen right now.
 */
import type { Component } from 'vue';

withDefaults(defineProps<{
  icon?: Component | null;
  title: string;
  text?: string;
  /** A short mark beside the name ("Recommended"). */
  badge?: string;
  selected?: boolean;
  disabled?: boolean;
  /** Why it cannot be chosen, shown in place of nothing — a disabled choice always says why. */
  reason?: string;
}>(), { icon: null, text: '', badge: '', selected: false, disabled: false, reason: '' });

defineEmits<{ (e: 'choose'): void }>();
</script>

<template>
  <button
    type="button"
    class="ui-choice"
    :class="{ 'ui-choice--selected': selected }"
    :disabled="disabled"
    :aria-pressed="selected"
    @click="$emit('choose')"
  >
    <span v-if="icon" class="ui-choice__icon"><component :is="icon" :size="22" :stroke-width="1.75" aria-hidden="true" /></span>
    <span class="ui-choice__body">
      <span class="ui-choice__title">{{ title }}<span v-if="badge" class="ui-choice__badge">{{ badge }}</span></span>
      <span v-if="text" class="ui-choice__text">{{ text }}</span>
      <span v-if="reason" class="ui-choice__reason">{{ reason }}</span>
    </span>
  </button>
</template>

<style scoped>
.ui-choice {
  display: flex; align-items: flex-start; gap: var(--space-3);
  width: 100%; min-height: 72px; padding: var(--space-3) var(--space-4);
  text-align: left; font-family: inherit; cursor: pointer;
  background: var(--bg-surface); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  transition: border-color var(--motion-base), background var(--motion-base), transform var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.ui-choice:hover:not(:disabled) { border-color: var(--accent-gold); background: var(--bg-hover); }
.ui-choice:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.ui-choice:active:not(:disabled) { transform: translateY(1px) scale(0.99); }
.ui-choice--selected { border-color: var(--accent-gold); box-shadow: inset 0 0 0 1px var(--accent-gold); }
.ui-choice:disabled { cursor: not-allowed; opacity: 0.7; }
.ui-choice__icon {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 40px; height: 40px; border-radius: var(--border-radius);
  background: var(--bg-active); color: var(--accent-gold);
}
.ui-choice__body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ui-choice__title { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); font-size: var(--text-base); font-weight: 600; }
.ui-choice__badge {
  font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.02em;
  padding: 1px 8px; border-radius: 999px;
  color: var(--accent-gold); border: 1px solid var(--accent-gold);
}
.ui-choice__text { font-size: var(--text-sm); line-height: 1.45; color: var(--text-secondary); }
.ui-choice__reason { font-size: var(--text-sm); line-height: 1.4; color: var(--accent-red); }
@media (prefers-reduced-motion: reduce) {
  .ui-choice { transition: none; }
  .ui-choice:active:not(:disabled) { transform: none; }
}
</style>
