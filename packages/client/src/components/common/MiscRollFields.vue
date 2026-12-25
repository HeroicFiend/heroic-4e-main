<script setup lang="ts">
/**
 * MiscRollFields — the table's "misc" number for the NEXT roll (0.8.351, F-MISC; Discord #feature-ideas
 * Nov 4: "a misc. roll modifier value for attacks and damage … that can be changed based on DM fiat for each roll").
 *
 * Two compact −/+ number fields, "Attack misc" and "Damage misc". The parent owns the numbers and resets them to 0
 * after the roll they were for. Used on the delve's Targets panel and template bar, the campaign table's template bar
 * and the sheet's play-session bar. Colours follow `currentColor`, so it sits on a dark map panel and on the sheet.
 */
import { computed } from 'vue';
import { MISC_LIMIT, clampMisc } from '@heroic4e/shared/combat/miscModifiers.js';

const props = withDefaults(defineProps<{
  attack: number;
  damage: number;
  /** Hide the damage field (a card with no damage roll). */
  noDamage?: boolean;
  disabled?: boolean;
  /** One row, smaller labels (the template bar). */
  compact?: boolean;
}>(), { noDamage: false, disabled: false, compact: false });

const emit = defineEmits<{
  (e: 'update:attack', v: number): void;
  (e: 'update:damage', v: number): void;
}>();

function step(which: 'attack' | 'damage', by: number): void {
  const now = which === 'attack' ? props.attack : props.damage;
  const v = clampMisc(now + by);
  if (which === 'attack') emit('update:attack', v); else emit('update:damage', v);
}
function typed(which: 'attack' | 'damage', ev: Event): void {
  const v = clampMisc((ev.target as HTMLInputElement).value);
  if (which === 'attack') emit('update:attack', v); else emit('update:damage', v);
}
const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);
const fields = computed<Array<'attack' | 'damage'>>(() => (props.noDamage ? ['attack'] : ['attack', 'damage']));
</script>

<template>
  <div class="mrf" :class="{ 'mrf--compact': compact }" role="group" aria-label="Misc modifier for the next roll" data-testid="misc-roll-fields">
    <template v-for="which in fields" :key="which">
      <div class="mrf-field" :class="{ 'mrf-field--on': (which === 'attack' ? attack : damage) !== 0 }">
        <span class="mrf-label"><span class="mrf-long">{{ which === 'attack' ? 'Attack misc' : 'Damage misc' }}</span><span class="mrf-short" aria-hidden="true">{{ which === 'attack' ? 'Atk misc' : 'Dmg misc' }}</span></span>
        <button
          type="button" class="mrf-btn" :disabled="disabled || (which === 'attack' ? attack : damage) <= -MISC_LIMIT"
          :aria-label="`${which === 'attack' ? 'Attack' : 'Damage'} misc minus 1`"
          @click="step(which, -1)"
        >−</button>
        <input
          class="mrf-input ns-off" type="number" inputmode="numeric" step="1" :min="-MISC_LIMIT" :max="MISC_LIMIT"
          :value="which === 'attack' ? attack : damage"
          :disabled="disabled"
          :aria-label="`${which === 'attack' ? 'Attack' : 'Damage'} misc modifier for the next roll`"
          :title="`${which === 'attack' ? 'Added to the next attack roll' : 'Added to the next damage roll'} as “by hand ${signed(which === 'attack' ? attack : damage)}” — resets after the roll`"
          :data-testid="`misc-${which}`"
          @change="typed(which, $event)"
        />
        <button
          type="button" class="mrf-btn" :disabled="disabled || (which === 'attack' ? attack : damage) >= MISC_LIMIT"
          :aria-label="`${which === 'attack' ? 'Attack' : 'Damage'} misc plus 1`"
          @click="step(which, 1)"
        >+</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.mrf { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
.mrf-field { display: inline-flex; align-items: center; gap: 3px; }
.mrf-label { font-size: var(--text-2xs); opacity: 0.7; margin-right: 2px; white-space: nowrap; }
.mrf-field--on .mrf-label { opacity: 1; font-weight: 600; }
.mrf-btn {
  width: 22px; height: 22px; padding: 0; line-height: 1;
  border-radius: var(--border-radius); cursor: pointer; font: inherit; font-size: var(--text-base); color: inherit;
  background: color-mix(in srgb, currentColor 8%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 28%, transparent);
}
.mrf-btn:disabled { opacity: 0.4; cursor: default; }
.mrf-input {
  width: 3.2em; height: 22px; padding: 0 2px; text-align: center; font: inherit; font-size: var(--text-sm); color: inherit;
  background: color-mix(in srgb, currentColor 6%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 28%, transparent); border-radius: var(--border-radius);
  -moz-appearance: textfield; appearance: textfield;
}
.mrf-input::-webkit-outer-spin-button, .mrf-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.mrf-field--on .mrf-input { border-color: #c9a24a; }
.mrf--compact .mrf-label { font-size: var(--text-3xs); }
.mrf-short { display: none; }
/* Thumb-sized on touch screens. */
@media (pointer: coarse) {
  .mrf-btn { width: 32px; height: 32px; font-size: var(--text-lg); }
  .mrf-input { height: 32px; width: 3.4em; font-size: var(--text-base); }
}
/* A phone: both fields on one row — short labels, a little less padding (the delve's Targets panel is ~350px wide). */
@media (max-width: 480px) {
  .mrf--compact .mrf-long { display: none; }
  .mrf--compact .mrf-short { display: inline; }
  .mrf--compact { gap: 4px 8px; }
  .mrf--compact .mrf-btn { width: 28px; height: 30px; }
  .mrf--compact .mrf-input { width: 2.8em; height: 30px; }
}
</style>
