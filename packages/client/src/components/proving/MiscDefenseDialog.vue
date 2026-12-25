<script setup lang="ts">
/**
 * MiscDefenseDialog — "Misc defense…" on a creature (0.8.351, F-MISC; a misc modifier "for attacks and
 * damage and sometimes defenses … based on DM fiat"). Four −/+ fields, one per defence; Save sends the whole set (a 0
 * clears that defence), Clear all sends zeros. The page decides who may open it and sends the command.
 */
import { ref, watch } from 'vue';
import type { DefenseKey } from '@heroic4e/shared/combat/types.js';
import { DEFENSE_KEYS, MISC_LIMIT, clampMisc } from '@heroic4e/shared/combat/miscModifiers.js';

const props = defineProps<{
  name: string;
  values: Record<DefenseKey, number>;
  /** "as the DM" / "your own" — said under the title. */
  who?: string | null;
  busy?: boolean;
}>();
const emit = defineEmits<{
  (e: 'save', values: Record<DefenseKey, number>): void;
  (e: 'close'): void;
}>();

const LABEL: Record<DefenseKey, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };
const draft = ref<Record<DefenseKey, number>>({ ...props.values });
watch(() => props.values, v => { draft.value = { ...v }; });

function step(k: DefenseKey, by: number): void { draft.value = { ...draft.value, [k]: clampMisc(draft.value[k] + by) }; }
function typed(k: DefenseKey, ev: Event): void { draft.value = { ...draft.value, [k]: clampMisc((ev.target as HTMLInputElement).value) }; }
function clearAll(): void { emit('save', { ac: 0, fort: 0, ref: 0, will: 0 }); }
</script>

<template>
  <div class="mdd-back" @click.self="emit('close')">
    <div class="mdd" role="dialog" aria-modal="true" :aria-label="`Misc defense for ${name}`" data-testid="misc-defense-dialog" @keydown.esc="emit('close')">
      <div class="mdd-head">
        <span class="mdd-title">Misc defense — {{ name }}</span>
        <button type="button" class="mdd-x" aria-label="Close" @click="emit('close')">✕</button>
      </div>
      <p class="mdd-sub">A standing bonus or penalty by hand, added to every attack against it until you change it (0 clears).<template v-if="who"> {{ who }}</template></p>
      <div class="mdd-rows">
        <div v-for="k in DEFENSE_KEYS" :key="k" class="mdd-row" :class="{ 'mdd-row--on': draft[k] !== 0 }">
          <span class="mdd-label">{{ LABEL[k] }}</span>
          <button type="button" class="mdd-btn" :disabled="busy || draft[k] <= -MISC_LIMIT" :aria-label="`${LABEL[k]} minus 1`" @click="step(k, -1)">−</button>
          <input
            class="mdd-input ns-off" type="number" inputmode="numeric" step="1" :min="-MISC_LIMIT" :max="MISC_LIMIT"
            :value="draft[k]" :aria-label="`${LABEL[k]} misc`" :data-testid="`misc-def-${k}`" :disabled="busy"
            @change="typed(k, $event)"
          />
          <button type="button" class="mdd-btn" :disabled="busy || draft[k] >= MISC_LIMIT" :aria-label="`${LABEL[k]} plus 1`" @click="step(k, 1)">+</button>
        </div>
      </div>
      <div class="mdd-foot">
        <button type="button" class="mdd-act mdd-act--primary" :disabled="busy" data-testid="misc-def-save" @click="emit('save', { ...draft })">Save</button>
        <button type="button" class="mdd-act" :disabled="busy" @click="clearAll">Clear all</button>
        <button type="button" class="mdd-act mdd-act--ghost" @click="emit('close')">Cancel</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mdd-back { position: fixed; inset: 0; z-index: 400; background: rgba(0, 0, 0, 0.45); display: flex; align-items: center; justify-content: center; padding: 16px; }
.mdd {
  width: 300px; max-width: 100%; padding: 12px 14px; border-radius: var(--border-radius-md);
  background: rgba(20, 22, 28, 0.98); color: #e8e6df; border: 1px solid rgba(255, 255, 255, 0.16);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5); font-size: var(--text-base);
}
.mdd-head { display: flex; align-items: center; gap: 8px; }
.mdd-title { font-weight: 700; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mdd-x { background: none; border: none; color: inherit; opacity: 0.7; cursor: pointer; padding: 4px 6px; }
.mdd-sub { margin: 6px 0 8px; font-size: var(--text-xs); opacity: 0.7; line-height: 1.35; }
.mdd-rows { display: flex; flex-direction: column; gap: 6px; }
.mdd-row { display: flex; align-items: center; gap: 6px; }
.mdd-label { flex: 1; }
.mdd-row--on .mdd-label { font-weight: 700; color: #e0c27a; }
.mdd-btn { width: 30px; height: 30px; border-radius: var(--border-radius); border: 1px solid rgba(255, 255, 255, 0.2); background: rgba(255, 255, 255, 0.06); color: inherit; cursor: pointer; font-size: var(--text-lg); }
.mdd-btn:disabled { opacity: 0.4; cursor: default; }
.mdd-input { width: 3.6em; height: 30px; text-align: center; border-radius: var(--border-radius); border: 1px solid rgba(255, 255, 255, 0.2); background: rgba(255, 255, 255, 0.05); color: inherit; font: inherit; -moz-appearance: textfield; appearance: textfield; }
.mdd-input::-webkit-outer-spin-button, .mdd-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.mdd-foot { display: flex; gap: 8px; margin-top: 12px; }
.mdd-act { flex: 1; padding: 7px 10px; border-radius: var(--border-radius); border: 1px solid rgba(255, 255, 255, 0.18); background: rgba(255, 255, 255, 0.08); color: inherit; cursor: pointer; font-weight: 600; min-height: 36px; }
.mdd-act:disabled { opacity: 0.45; cursor: default; }
.mdd-act--primary { background: #3f6fae; border-color: var(--accent-blue); }
.mdd-act--ghost { background: none; border-color: transparent; font-weight: 400; flex: none; }
</style>
