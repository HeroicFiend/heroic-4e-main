<script setup lang="ts">
/**
 * UiCountStepper — a number between its own − and + buttons: `− [ 3 ] +`.
 *
 * For counts and small modifiers a person nudges more than types (item quantity, monster level, misc modifiers).
 * The buttons are the stepper, so the input doesn't also get the themed arrow column every other number input has
 * (styles/main.css, "Number inputs: themed stepper"); this component is the one place that opts out of it.
 *
 * `v-model` is the number. − and + step it by one within `min` / `max`; a typed value is taken on change, rounded and
 * clamped, and a blank or unreadable entry goes back to the current value. Pass `on-increment` when + means more than
 * "one higher" (the shop's "buy another"). Sized and coloured through custom properties on the root, so a screen
 * keeps its own proportions: --cs-btn (button size), --cs-btn-h (button height, if not square), --cs-input (input
 * width), --cs-height (input height), --cs-gap,
 * --cs-font (input text), --cs-btn-font. Colours follow `currentColor`, so it sits on any panel.
 */
import { nextTick, ref } from 'vue';

const props = withDefaults(defineProps<{
  modelValue: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  /** Accessible names: the input, and the two buttons. */
  label: string;
  decrementLabel?: string;
  incrementLabel?: string;
  inputTitle?: string;
  decrementTitle?: string;
  incrementTitle?: string;
  /** data-testid for the input (tests find the field, not the group). */
  inputTestid?: string;
  /** What + does instead of stepping, when it means something else. */
  onIncrement?: () => void;
}>(), {
  min: undefined, max: undefined, disabled: false, decrementLabel: undefined, incrementLabel: undefined,
  inputTitle: undefined, decrementTitle: undefined, incrementTitle: undefined, inputTestid: undefined,
  onIncrement: undefined,
});

const emit = defineEmits<{ (e: 'update:modelValue', v: number): void }>();

const input = ref<HTMLInputElement | null>(null);

function clamp(n: number): number {
  if (props.min != null && n < props.min) return props.min;
  if (props.max != null && n > props.max) return props.max;
  return n;
}

function step(by: 1 | -1): void {
  if (by === 1 && props.onIncrement) { props.onIncrement(); return; }
  const next = clamp(props.modelValue + by);
  if (next !== props.modelValue) emit('update:modelValue', next);
}

function typed(ev: Event): void {
  const raw = (ev.target as HTMLInputElement).value.trim();
  const n = Number(raw);
  if (raw !== '' && Number.isFinite(n)) {
    const next = clamp(Math.round(n));
    if (next !== props.modelValue) emit('update:modelValue', next);
  }
  // Show the number the owner kept: a clamped, refused or unchanged entry would otherwise stay as typed.
  void nextTick(() => { if (input.value) input.value.value = String(props.modelValue); });
}
</script>

<template>
  <span class="ui-count" role="group">
    <button
      type="button" class="ui-count-btn"
      :disabled="disabled || (min != null && modelValue <= min)"
      :aria-label="decrementLabel ?? `${label} minus 1`" :title="decrementTitle"
      @click="step(-1)"
    >−</button>
    <input
      ref="input"
      class="ui-count-input ns-off" type="number" inputmode="numeric" step="1"
      :min="min" :max="max" :value="modelValue" :disabled="disabled"
      :aria-label="label" :title="inputTitle" :data-testid="inputTestid"
      @change="typed"
    />
    <button
      type="button" class="ui-count-btn"
      :disabled="disabled || (!onIncrement && max != null && modelValue >= max)"
      :aria-label="incrementLabel ?? `${label} plus 1`" :title="incrementTitle"
      @click="step(1)"
    >+</button>
  </span>
</template>

<style scoped>
/* Defaults are var() fallbacks, not declarations on the root, so a screen's own values always win. */
.ui-count { display: inline-flex; align-items: center; gap: var(--cs-gap, 2px); flex-shrink: 0; }
.ui-count-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: var(--cs-btn, 24px); height: var(--cs-btn-h, var(--cs-btn, 24px)); padding: 0; line-height: 1; flex-shrink: 0;
  font: inherit; font-size: var(--cs-btn-font, var(--text-base)); color: inherit; cursor: pointer;
  background: color-mix(in srgb, currentColor 7%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 26%, transparent); border-radius: var(--border-radius-sm);
}
.ui-count-btn:hover:not(:disabled) { color: var(--accent-gold); border-color: var(--accent-gold); }
.ui-count-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.ui-count-input {
  width: var(--cs-input, 3.2em); height: var(--cs-height, var(--cs-btn, 24px)); padding: 0 2px; flex-shrink: 0;
  text-align: center; font: inherit; font-size: var(--cs-font, var(--text-xs)); color: inherit;
  background: color-mix(in srgb, currentColor 5%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 26%, transparent); border-radius: var(--border-radius-sm);
}
.ui-count-input:disabled { opacity: 0.6; }
</style>
