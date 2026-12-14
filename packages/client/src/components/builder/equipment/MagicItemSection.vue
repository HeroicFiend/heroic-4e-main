<script setup lang="ts">
/**
 * Magic Items section — shows magic item budget and browse buttons.
 * Only visible at level 2+ when the character has a magic item budget.
 */
import type { MagicItemSlot } from '../../../composables/useEquipmentRecommendations.js';

defineProps<{
  magicItemBudget: MagicItemSlot[];
}>();

const emit = defineEmits<{
  browse: [slot: string, level: number];
}>();
</script>

<template>
  <div class="magic-section">
    <h4 class="section-title">Magic Items</h4>
    <p class="magic-desc">Your starting equipment budget includes three magic items at these levels. The suggested slots are just suggestions — each pick can be ANY item at or below its level (armor, an implement, a Bag of Holding…).</p>
    <div class="magic-list">
      <button
        v-for="mslot in magicItemBudget"
        :key="mslot.slot + mslot.level"
        class="magic-slot-btn"
        @click="emit('browse', mslot.slot, mslot.level)"
      >
        <span class="magic-level">Lv{{ mslot.level }}</span>
        <span class="magic-label">{{ mslot.label }}</span>
        <span class="magic-browse">Browse</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.magic-section {
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.section-title {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--accent-purple);
  padding: var(--space-2) var(--space-3);
  background: rgba(155,109,217,0.06);
  border-bottom: 1px solid var(--border-subtle);
  margin: 0;
}

.magic-desc {
  font-size: var(--text-xs);
  color: var(--text-muted);
  padding: var(--space-2) var(--space-3);
  margin: 0;
  background: var(--bg-surface);
}

.magic-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--border-subtle);
}

.magic-slot-btn {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: none;
  border-left: 3px solid transparent;
  color: var(--text-primary);
  font-size: var(--text-sm);
  cursor: pointer;
  transition: all 0.15s ease;
  min-height: 44px;
  text-align: left;
  width: 100%;
}
.magic-slot-btn:hover {
  background: var(--bg-hover);
  border-left-color: var(--accent-purple);
}

.magic-level {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--accent-purple);
  padding: 1px var(--space-1);
  border: 1px solid rgba(155,109,217,0.3);
  border-radius: var(--border-radius-sm);
  background: rgba(155,109,217,0.08);
  flex-shrink: 0;
}

.magic-label {
  flex: 1;
  font-weight: 500;
}

.magic-browse {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-weight: 500;
}
.magic-slot-btn:hover .magic-browse { color: var(--accent-purple); }
</style>
