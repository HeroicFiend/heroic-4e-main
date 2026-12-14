<script setup lang="ts">
/**
 * RollCard — a dice roll posted into a conversation ("Roll to DM" from the VTT's dice roller): the label, the
 * expression, each kept die and the total. Rendered as text; nothing here is HTML from the message.
 */
import { computed } from 'vue';
import type { RollPayload } from '@heroic4e/shared';

const props = defineProps<{ roll: RollPayload }>();

const modText = computed(() => {
  const m = Number(props.roll.modifier) || 0;
  if (!m) return '';
  return m > 0 ? `+ ${m}` : `− ${Math.abs(m)}`;
});
const summary = computed(() => `${props.roll.label ? `${props.roll.label}: ` : ''}${props.roll.expression}, total ${props.roll.total}`);
</script>

<template>
  <div class="roll-card" role="group" :aria-label="`Dice roll. ${summary}`">
    <div class="roll-head">
      <span class="roll-icon" aria-hidden="true"><UiGlyph name="dices" /></span>
      <span class="roll-label">{{ roll.label || 'Roll' }}</span>
      <span class="roll-expr">{{ roll.expression }}</span>
    </div>
    <div class="roll-body">
      <span class="roll-dice" aria-hidden="true">
        <span v-for="(d, i) in roll.dice" :key="i" class="roll-die">{{ d }}</span>
        <span v-if="modText" class="roll-mod">{{ modText }}</span>
      </span>
      <span class="roll-total">{{ roll.total }}</span>
    </div>
  </div>
</template>

<style scoped>
.roll-card {
  display: flex; flex-direction: column; gap: 6px;
  min-width: 180px; max-width: 100%;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--accent-gold) 35%, var(--border-primary));
  border-radius: var(--border-radius-md);
  background: color-mix(in srgb, var(--accent-gold) 7%, var(--bg-secondary));
}
.roll-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; min-width: 0; }
.roll-icon { flex-shrink: 0; }
.roll-label { font-weight: 700; color: var(--text-primary); overflow-wrap: anywhere; }
.roll-expr { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--text-muted); overflow-wrap: anywhere; }
.roll-body { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.roll-dice { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; min-width: 0; }
.roll-die {
  min-width: 24px; height: 24px; padding: 0 4px;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-surface); color: var(--text-primary);
  font-family: var(--font-mono); font-size: var(--text-xs); font-weight: 600;
}
.roll-mod { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--text-secondary); }
.roll-total {
  font-size: var(--text-2xl); font-weight: 800; line-height: 1;
  color: var(--accent-gold); flex-shrink: 0;
}
</style>
