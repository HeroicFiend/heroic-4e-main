<script setup lang="ts">
/**
 * 0.8.363 (lane T2 item 4 — rwRO9d6l, sTxamgem): the Features group on the Digital, Classic and Dense sheets — the
 * table's list (composables/useSheetFeatures → useTableFeatures → utils/tableFeatures), read-only: action type, use
 * limit, moment and text, without the table's Use button. Each sheet passes its own header class so the group sits in
 * its own style beside the power groups.
 */
import type { TableFeature } from '../../utils/tableFeatures.js';

defineProps<{
  features: TableFeature[];
  collapsed: boolean;
  variant: 'digital' | 'classic' | 'dense';
}>();
defineEmits<{ (e: 'toggle'): void }>();

function effectWords(f: TableFeature): string {
  const who = { self: 'you', eachAdjacentEnemy: 'each adjacent enemy', target: 'the target' } as const;
  const dur = { untilEndOfNextTurn: 'until the end of your next turn', untilStartOfNextTurn: 'until the start of your next turn', encounter: 'until the end of the encounter', saveEnds: 'save ends' } as const;
  return f.effects.map(e => `${e.customLabel ?? e.conditionId} on ${who[e.who]} (${dur[e.duration]})`).join('; ');
}
</script>

<template>
  <div v-if="features.length" class="sfg" :class="`sfg--${variant}`" data-testid="sheet-feature-group">
    <component
      :is="variant === 'digital' ? 'h3' : 'div'"
      class="sfg-title"
      role="button"
      tabindex="0"
      :aria-expanded="!collapsed"
      @click="$emit('toggle')"
      @keydown.enter.prevent="$emit('toggle')"
      @keydown.space.prevent="$emit('toggle')"
    >
      <span class="sfg-arrow" aria-hidden="true">{{ collapsed ? '▸' : '▾' }}</span>
      Features
      <span class="sfg-count">{{ features.length }}</span>
    </component>
    <ul v-if="!collapsed" class="sfg-list">
      <li v-for="f in features" :key="f.id" class="sfg-row" data-testid="sheet-feature">
        <div class="sfg-head">
          <span class="sfg-name">{{ f.name }}</span>
          <span class="sfg-tag">{{ f.action }}</span>
          <span v-if="f.usage" class="sfg-tag">{{ f.usage }}</span>
          <span v-if="f.ownTurnOnly" class="sfg-tag">Your turn only</span>
          <span v-if="f.dice" class="sfg-tag">+{{ f.dice }}</span>
        </div>
        <div v-if="f.when" class="sfg-when">When: {{ f.when }}</div>
        <div v-if="f.effects.length" class="sfg-when">Lays: {{ effectWords(f) }}</div>
        <div class="sfg-text">{{ f.text }}</div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.sfg { margin: var(--space-2, 8px) 0; }
.sfg-title {
  display: flex; align-items: center; gap: var(--space-1, 4px);
  cursor: pointer; user-select: none;
  font-weight: 600;
  border-left: 3px solid var(--accent);
  padding-left: var(--space-2, 8px);
}
.sfg--digital .sfg-title { font-size: var(--text-base); margin: 0 0 var(--space-2, 8px); }
.sfg--classic .sfg-title { font-size: var(--text-sm, 0.875rem); text-transform: uppercase; letter-spacing: 0.04em; }
.sfg--dense .sfg-title { font-size: var(--text-xs, 0.75rem); text-transform: uppercase; }
.sfg-count { margin-left: auto; opacity: 0.7; font-weight: 400; }
.sfg-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2, 8px); }
.sfg--dense .sfg-list { gap: var(--space-1, 4px); }
.sfg-row { padding: var(--space-2, 8px); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); }
.sfg--dense .sfg-row { padding: var(--space-1, 4px) var(--space-2, 8px); }
.sfg-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1, 4px) var(--space-2, 8px); }
.sfg-name { font-weight: 600; }
.sfg-tag { font-size: var(--text-xs, 0.75rem); opacity: 0.8; padding: 0 var(--space-1, 4px); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); }
.sfg-when { font-size: var(--text-sm, 0.875rem); font-style: italic; margin-top: 2px; }
.sfg-text { font-size: var(--text-sm, 0.875rem); margin-top: var(--space-1, 4px); white-space: pre-line; }
.sfg--dense .sfg-text { font-size: var(--text-xs, 0.75rem); }
</style>
