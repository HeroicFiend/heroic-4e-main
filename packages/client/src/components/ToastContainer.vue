<script setup lang="ts">
/**
 * The toasts. Update 2 (A6): they are drawn at the TOP centre of the page, under the header — the bottom-right
 * corner they used to take is where a dialog's buttons, the chat box and the builder's Continue button are, and a
 * toast sat on whichever one you were about to press. A toast under the pointer stays; a long one has a Close button
 * and stays until it is used. Icons are Lucide's.
 */
import { Check, X, TriangleAlert, Info } from 'lucide-vue-next';
import { useToast } from '../composables/useToast.js';

const { toasts, dismiss, pause, resume } = useToast();
const ICON = { success: Check, error: X, warning: TriangleAlert, info: Info } as const;
</script>

<template>
  <Teleport to="body">
    <div v-if="toasts.length > 0" class="toast-container" aria-live="polite">
      <TransitionGroup name="toast">
        <div
          v-for="toast in toasts"
          :key="toast.id"
          class="toast-item"
          :class="[`toast--${toast.type}`, { 'toast--sticky': toast.duration === 0 }]"
          :role="toast.type === 'error' ? 'alert' : 'status'"
          @mouseenter="pause(toast.id)"
          @mouseleave="resume(toast.id)"
          @touchstart.passive="pause(toast.id)"
          @click="dismiss(toast.id)"
        >
          <component :is="ICON[toast.type]" class="toast-icon" :size="16" :stroke-width="2.25" aria-hidden="true" />
          <span class="toast-msg">{{ toast.message }}</span>
          <button
            v-if="toast.action"
            type="button"
            class="toast-action"
            @click.stop="toast.action.handler(); dismiss(toast.id)"
          >{{ toast.action.label }}</button>
          <button
            v-if="toast.duration === 0"
            type="button"
            class="toast-close"
            aria-label="Close this message"
            @click.stop="dismiss(toast.id)"
          ><X :size="14" :stroke-width="2.25" aria-hidden="true" /></button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-container {
  position: fixed;
  top: var(--toast-top, calc(var(--header-height, 52px) + 12px));
  left: 50%;
  transform: translateX(-50%);
  z-index: 1300;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  pointer-events: none;
  width: max-content;
  max-width: min(520px, calc(100vw - 24px));
}

.toast-item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--border-radius);
  font-size: var(--text-sm);
  color: var(--text-primary);
  cursor: pointer;
  pointer-events: auto;
  box-shadow: 0 6px 22px rgba(0,0,0,0.4);
  max-width: 100%;
}

.toast--info { background: var(--bg-surface); border: 1px solid var(--border-primary); }
.toast--success { background: color-mix(in srgb, var(--accent-green) 14%, var(--bg-surface)); border: 1px solid color-mix(in srgb, var(--accent-green) 45%, transparent); }
.toast--warning { background: color-mix(in srgb, var(--accent-gold) 14%, var(--bg-surface)); border: 1px solid color-mix(in srgb, var(--accent-gold) 45%, transparent); }
.toast--error { background: color-mix(in srgb, var(--accent-red) 14%, var(--bg-surface)); border: 1px solid color-mix(in srgb, var(--accent-red) 45%, transparent); }

.toast-icon { flex-shrink: 0; margin-top: 2px; color: var(--text-secondary); }
.toast--success .toast-icon { color: var(--accent-green); }
.toast--warning .toast-icon { color: var(--accent-gold); }
.toast--error .toast-icon { color: var(--accent-red); }

.toast-msg { flex: 1; line-height: 1.45; overflow-wrap: anywhere; }

.toast-action {
  flex-shrink: 0;
  padding: 3px 12px;
  background: none;
  border: 1px solid var(--accent-gold);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-family: inherit;
  font-size: var(--text-xs);
  font-weight: 700;
  cursor: pointer;
}
.toast-action:hover { background: color-mix(in srgb, var(--accent-gold) 15%, transparent); }
.toast-action:focus-visible, .toast-close:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.toast-close {
  flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; margin: -2px -6px -2px 0; border-radius: var(--border-radius-sm);
  background: none; border: none; color: var(--text-secondary); cursor: pointer;
}
.toast-close:hover { background: var(--bg-hover); color: var(--text-primary); }
@media (pointer: coarse) { .toast-close { width: 36px; height: 36px; } .toast-action { min-height: 36px; } }

/* They slide down from the top; still for anyone who asks for less motion. */
.toast-enter-active { transition: opacity var(--motion-base, 160ms) ease-out, transform var(--motion-base, 160ms) var(--ease-out, ease-out); }
.toast-leave-active { transition: opacity 140ms ease-in, transform 140ms ease-in; }
.toast-enter-from { opacity: 0; transform: translateY(-10px) scale(0.97); }
.toast-leave-to { opacity: 0; transform: translateY(-6px); }
@media (prefers-reduced-motion: reduce) {
  .toast-enter-active, .toast-leave-active { transition: none; }
}
</style>
