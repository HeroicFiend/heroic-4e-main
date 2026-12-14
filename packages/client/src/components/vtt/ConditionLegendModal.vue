<script setup lang="ts">
/**
 * ConditionLegendModal — what the token condition icons mean, with the
 * 4e math for each. Doubles as a table-time rules crib ("what does dazed
 * do again?").
 */
import { CONDITIONS_4E } from '../../data/conditions4e.js';

defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();

const conditions = Object.values(CONDITIONS_4E);
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue" class="cl-backdrop" @click.self="emit('update:modelValue', false)">
      <div class="cl-modal" role="dialog" aria-label="Condition legend">
        <div class="cl-header">
          <h3>Conditions</h3>
          <button class="cl-close" aria-label="Close" @click="emit('update:modelValue', false)">✕</button>
        </div>
        <div class="cl-list">
          <div v-for="c in conditions" :key="c.id" class="cl-row">
            <span class="cl-icon" :style="{ background: c.color + '33', borderColor: c.color }"><UiGlyph :glyph="c.icon" /></span>
            <div class="cl-text">
              <div class="cl-label">{{ c.label }}</div>
              <div class="cl-effect">{{ c.effect }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.cl-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
}

.cl-modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: min(520px, 100%);
  max-height: min(80vh, 720px);
  display: flex;
  flex-direction: column;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}

.cl-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-primary);
}
.cl-header h3 { margin: 0; font-size: var(--text-base); color: var(--text-primary); }
.cl-close {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-base);
  cursor: pointer;
  padding: 4px 8px;
}
.cl-close:hover { color: var(--text-primary); }

.cl-list {
  overflow-y: auto;
  padding: 8px;
}

.cl-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--border-radius-sm);
}
.cl-row:hover { background: var(--bg-hover); }

.cl-icon {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--text-lg);
  border: 1px solid;
  border-radius: var(--border-radius-md);
}

.cl-text { min-width: 0; }
.cl-label { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.cl-effect { font-size: var(--text-xs); color: var(--text-secondary); line-height: 1.45; margin-top: 1px; }
</style>
