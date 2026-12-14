<script setup lang="ts">
/**
 * Update 2 (the kit): the one button. It wears the global `.btn` family (styles/main.css) and adds the three things
 * every button on the site should do the same way:
 *   - an icon and a word (the icon is a Lucide component, decoration only — the words are the label);
 *   - a pressed look at once, on mouse-down and on touch (`.btn:active`);
 *   - a busy look while its action runs, during which it cannot be pressed again. Give the work as `action` (the
 *     button waits for its promise), or drive it from outside with `busy`.
 */
import { computed, ref, type Component } from 'vue';
import { guardedRun } from '../../utils/busyAction.js';

const props = withDefaults(defineProps<{
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: Component | null;
  busy?: boolean;
  /** Words shown while busy ("Seating the table…"). Without them the label stays, dimmed, beside the spinner. */
  busyLabel?: string;
  disabled?: boolean;
  block?: boolean;
  type?: 'button' | 'submit';
  /** Run on press. While its promise is pending the button is busy; a second press does nothing. */
  action?: (() => unknown) | null;
}>(), { variant: 'secondary', size: 'md', type: 'button', icon: null, action: null, busyLabel: '' });

const emit = defineEmits<{ (e: 'click', ev: MouseEvent): void }>();

const running = ref(false);
const isBusy = computed(() => props.busy || running.value);
const run = guardedRun(running);

function press(ev: MouseEvent): void {
  if (isBusy.value || props.disabled) return;
  emit('click', ev);
  if (props.action) void run(props.action);
}
</script>

<template>
  <button
    :type="type"
    class="btn"
    :class="[
      `btn--${variant === 'quiet' ? 'ghost' : variant}`,
      size === 'sm' ? 'btn--sm' : size === 'lg' ? 'btn--large' : '',
      { 'is-busy': isBusy, 'btn--block': block },
    ]"
    :disabled="disabled"
    :aria-busy="isBusy || undefined"
    @click="press"
  >
    <span v-if="isBusy" class="btn__spinner" aria-hidden="true"></span>
    <component :is="icon" v-else-if="icon" :size="size === 'sm' ? 14 : 16" :stroke-width="2" aria-hidden="true" />
    <span class="btn__label"><template v-if="isBusy && busyLabel">{{ busyLabel }}</template><slot v-else /></span>
  </button>
</template>
