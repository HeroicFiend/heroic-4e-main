<script setup lang="ts">
/**
 * ModalBase — Shared centered dialog.
 *
 * Usage:
 *   <ModalBase v-model:open="showModal" title="Edit Character" size="md">
 *     <template #default>
 *       <p>Your content here</p>
 *     </template>
 *     <template #footer>
 *       <button @click="showModal = false">Close</button>
 *     </template>
 *   </ModalBase>
 */
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogClose,
  DialogTitle,
  DialogDescription,
} from 'reka-ui'
import { computed } from 'vue'
import { useBreakpoints } from '../../composables/useBreakpoints.js'

const props = withDefaults(defineProps<{
  open: boolean
  title: string
  description?: string
  /** sm: 400px, md: 560px, lg: 720px, full: 100% viewport */
  size?: 'sm' | 'md' | 'lg' | 'full'
  /** If true, clicking overlay does NOT close */
  persistent?: boolean
  /** If true, hide the visual title (still announced to screen readers) */
  srOnlyTitle?: boolean
  /** lane V: the stacking layer of the content (the overlay sits one below). The app-wide confirm box is
   *  opened from inside other dialogs — the Map Builder's Load list (z-index 2000) and a dozen more — and drew behind
   *  them at 1000, so a delete's "Are you sure?" could not be reached. Absent = 1000. */
  zIndex?: number
}>(), {
  size: 'md',
  persistent: false,
  srOnlyTitle: false,
})

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const bp = useBreakpoints()

// On mobile, all modals go full-width
const effectiveSize = computed(() => {
  if (bp.isMobile.value) return 'full'
  return props.size
})

const maxWidthMap: Record<string, string> = {
  sm: '400px',
  md: '560px',
  lg: '720px',
  full: '100%',
}

function handleOpenChange(val: boolean) {
  if (!val && props.persistent) return
  emit('update:open', val)
}

function handleOverlayClick() {
  if (!props.persistent) {
    emit('update:open', false)
  }
}
</script>

<template>
  <DialogRoot :open="open" @update:open="handleOpenChange">
    <DialogPortal>
      <Transition name="modal-fade" appear>
        <DialogOverlay v-if="open" class="modal-overlay" :style="zIndex ? { zIndex: zIndex - 1 } : undefined" @click.self="handleOverlayClick" />
      </Transition>
      <Transition name="modal-scale" appear>
        <DialogContent
          v-if="open"
          class="modal-content"
          :class="[`modal--${effectiveSize}`]"
          :style="{ '--modal-max-width': maxWidthMap[effectiveSize], ...(zIndex ? { zIndex } : {}) }"
          v-bind="description ? {} : { 'aria-describedby': undefined }"
        >
          <div class="modal-header" v-if="!srOnlyTitle || $slots.header">
            <slot name="header">
              <DialogTitle class="modal-title" :class="{ 'sr-only': srOnlyTitle }">
                {{ title }}
              </DialogTitle>
            </slot>
            <!-- 0.8.340 (rSQLD7FGAy61Wa8hGCGf): the X is an explicit close. `persistent` keeps an overlay click
                 and Escape from closing a modal that must be answered; it was also swallowing this button, so the
                 sign-in modal (persistent) could not be closed at all. -->
            <button type="button" class="modal-close" aria-label="Close" @click="emit('update:open', false)">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
              </svg>
            </button>
          </div>

          <DialogDescription v-if="description" class="modal-description">
            {{ description }}
          </DialogDescription>

          <div class="modal-body">
            <slot />
          </div>

          <div class="modal-footer" v-if="$slots.footer">
            <slot name="footer" />
          </div>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(2px);
  z-index: 999;
}

.modal-content {
  position: fixed;
  z-index: 1000;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  box-shadow: var(--shadow-md);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  max-height: 90vh;
  width: calc(100% - 32px);
  max-width: var(--modal-max-width, 560px);
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
}

.modal--full {
  width: 100%;
  height: 100%;
  max-height: 100vh;
  border-radius: 0;
  top: 0;
  left: 0;
  transform: none;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4) var(--space-4) var(--space-2);
  flex-shrink: 0;
}

.modal-title {
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--text-primary);
}

.modal-close {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  padding: var(--space-2);
  border-radius: var(--border-radius-sm);
  min-width: 44px;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: color 0.15s, background 0.15s;
}
.modal-close:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.modal-description {
  padding: 0 var(--space-4);
  color: var(--text-secondary);
  font-size: var(--text-sm);
}

.modal-body {
  padding: var(--space-4);
  overflow-y: auto;
  flex: 1;
}

.modal-footer {
  padding: var(--space-3) var(--space-4) var(--space-4);
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  flex-shrink: 0;
  border-top: 1px solid var(--border-subtle);
}

.modal-fade-enter-active,
.modal-fade-leave-active {
  transition: opacity 0.2s ease;
}
.modal-fade-enter-from,
.modal-fade-leave-to {
  opacity: 0;
}

.modal-scale-enter-active,
.modal-scale-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.modal-scale-enter-from {
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.96);
}
.modal-scale-leave-to {
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.96);
}
.modal--full .modal-scale-enter-from,
.modal--full .modal-scale-leave-to {
  transform: none;
  opacity: 0;
}

/* .sr-only is defined globally in main.css */

@media (prefers-reduced-motion: reduce) {
  .modal-fade-enter-active,
  .modal-fade-leave-active,
  .modal-scale-enter-active,
  .modal-scale-leave-active {
    transition: none;
  }
}
</style>
