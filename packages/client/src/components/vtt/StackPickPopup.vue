<script setup lang="ts">
/**
 * 0.8.353 (T-STACK, V7japyTXATsjT8aTcaEB): "which one?" — a press on a square two or more creatures share, with a
 * card primed that could be meant for more than one of them. Each creature by its portrait (or its initials) and name;
 * the number is its place in the stack. A pick marks it as the card's target; Esc or a press elsewhere closes it.
 */
import { onMounted, onUnmounted } from 'vue';
import { safeImageUrl } from '../../utils/safeUrl.js';

export interface StackPickCandidate { id: string; name: string; imageUrl?: string | null; wound?: string | null; side?: 'party' | 'enemy' | null }

defineProps<{ candidates: StackPickCandidate[]; x: number; y: number; prompt?: string }>();
const emit = defineEmits<{ (e: 'pick', id: string): void; (e: 'close'): void }>();

const initials = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('');
function onKey(e: KeyboardEvent): void { if (e.key === 'Escape') emit('close'); }
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div
    class="stack-pick"
    role="dialog"
    aria-label="Which creature on this square?"
    data-testid="stack-pick"
    :style="{ left: `${x}px`, top: `${y}px` }"
    @pointerdown.stop
  >
    <div class="stack-pick-head">{{ prompt ?? 'Which one?' }}</div>
    <button
      v-for="(c, i) in candidates"
      :key="c.id"
      type="button"
      class="stack-pick-row"
      :class="{ 'stack-pick-row--foe': c.side === 'enemy', 'stack-pick-row--ally': c.side === 'party' }"
      :data-testid="`stack-pick-${c.id}`"
      @click="emit('pick', c.id)"
    >
      <span class="stack-pick-num">{{ i + 1 }}</span>
      <img v-if="c.imageUrl" class="stack-pick-face" :src="safeImageUrl(c.imageUrl) ?? undefined" alt="" />
      <span v-else class="stack-pick-face stack-pick-face--blank" aria-hidden="true">{{ initials(c.name) }}</span>
      <span class="stack-pick-name">{{ c.name }}<span v-if="c.wound" class="stack-pick-wound"> ({{ c.wound }})</span></span>
    </button>
    <button type="button" class="stack-pick-cancel" @click="emit('close')">Cancel</button>
  </div>
</template>

<style scoped>
.stack-pick {
  position: absolute; z-index: 60; min-width: 190px; max-width: min(300px, calc(100vw - 32px));
  background: var(--bg-surface); border: 1px solid var(--border-color, #444); border-radius: var(--border-radius-md);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45); padding: 6px; display: flex; flex-direction: column; gap: 4px;
  color: var(--text-primary, #e8e8e8); font-size: var(--text-base);
}
.stack-pick-head { font-weight: 600; padding: 2px 4px 4px; color: var(--text-secondary, #b8b8c0); }
.stack-pick-row {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px; min-height: 40px; border-radius: var(--border-radius); text-align: left;
  background: var(--bg-hover, #2a2d35); border: 1px solid transparent; color: inherit; cursor: pointer;
}
.stack-pick-row:hover, .stack-pick-row:focus-visible { border-color: var(--accent, #7b5ea7); }
.stack-pick-row--foe { border-left: 3px solid #c2564b; }
.stack-pick-row--ally { border-left: 3px solid #4b9fc2; }
.stack-pick-num { font-weight: 700; width: 1.2em; text-align: center; color: var(--text-secondary, #b8b8c0); }
.stack-pick-face { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; flex: none; }
.stack-pick-face--blank { display: inline-flex; align-items: center; justify-content: center; background: #444a58; font-size: var(--text-2xs); font-weight: 700; }
.stack-pick-name { flex: 1; }
.stack-pick-wound { color: var(--text-secondary, #b8b8c0); font-weight: 400; }
.stack-pick-cancel { align-self: flex-end; background: none; border: none; color: var(--text-secondary, #b8b8c0); padding: 4px 8px; cursor: pointer; }
</style>
