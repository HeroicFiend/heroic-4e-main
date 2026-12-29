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
import UiCountStepper from '../ui/UiCountStepper.vue';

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

function set(which: 'attack' | 'damage', n: number): void {
  const v = clampMisc(n);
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
        <UiCountStepper
          class="mrf-count"
          :model-value="which === 'attack' ? attack : damage"
          :min="-MISC_LIMIT" :max="MISC_LIMIT" :disabled="disabled"
          :label="`${which === 'attack' ? 'Attack' : 'Damage'} misc modifier for the next roll`"
          :decrement-label="`${which === 'attack' ? 'Attack' : 'Damage'} misc minus 1`"
          :increment-label="`${which === 'attack' ? 'Attack' : 'Damage'} misc plus 1`"
          :input-title="`${which === 'attack' ? 'Added to the next attack roll' : 'Added to the next damage roll'} as “by hand ${signed(which === 'attack' ? attack : damage)}” — resets after the roll`"
          :input-testid="`misc-${which}`"
          @update:model-value="set(which, $event)"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.mrf { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
.mrf-field { display: inline-flex; align-items: center; gap: 3px; }
.mrf-label { font-size: var(--text-2xs); opacity: 0.7; margin-right: 2px; white-space: nowrap; }
.mrf-field--on .mrf-label { opacity: 1; font-weight: 600; }
.mrf-count { --cs-btn: 22px; --cs-input: 3.2em; --cs-font: var(--text-sm); --cs-gap: 3px; }
.mrf-field--on .mrf-count :deep(.ui-count-input) { border-color: #c9a24a; }
.mrf--compact .mrf-label { font-size: var(--text-3xs); }
.mrf-short { display: none; }
/* Thumb-sized on touch screens. */
@media (pointer: coarse) {
  .mrf-count { --cs-btn: 32px; --cs-input: 3.4em; --cs-font: var(--text-base); --cs-btn-font: var(--text-lg); }
}
/* A phone: both fields on one row — short labels, a little less padding (the delve's Targets panel is ~350px wide). */
@media (max-width: 480px) {
  .mrf--compact .mrf-long { display: none; }
  .mrf--compact .mrf-short { display: inline; }
  .mrf--compact { gap: 4px 8px; }
  .mrf--compact .mrf-count { --cs-btn: 28px; --cs-btn-h: 30px; --cs-input: 2.8em; --cs-height: 30px; }
}
</style>
