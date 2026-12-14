<script setup lang="ts">
/**
 * DrawerBase — Side-sliding drawer panel.
 *
 * Usage:
 *   <DrawerBase v-model:open="showDrawer" side="right" title="Entry Details">
 *     <p>Drawer content</p>
 *   </DrawerBase>
 */
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogClose,
  DialogTitle,
} from 'reka-ui'

const props = withDefaults(defineProps<{
  open: boolean
  title: string
  side?: 'left' | 'right'
  /** Width at desktop. On mobile (<768), always 100%. */
  width?: string
  /** If true, no backdrop — content stays interactive behind */
  inline?: boolean
  /** Screen reader only title (no visual header) */
  srOnlyTitle?: boolean
}>(), {
  side: 'right',
  width: '380px',
  inline: false,
  srOnlyTitle: false,
})

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

function handleOpenChange(val: boolean) {
  emit('update:open', val)
}
</script>

<template>
  <DialogRoot :open="open" :modal="!inline" @update:open="handleOpenChange">
    <DialogPortal>
      <Transition name="drawer-fade" appear>
        <DialogOverlay v-if="open && !inline" class="drawer-overlay" />
      </Transition>

      <Transition :name="`drawer-slide-${side}`" appear>
        <DialogContent
          v-if="open"
          class="drawer-content"
          :class="[`drawer--${side}`, { 'drawer--inline': inline }]"
          :style="{ '--drawer-width': width }"
        >
          <div class="drawer-header" v-if="!srOnlyTitle">
            <DialogTitle class="drawer-title">{{ title }}</DialogTitle>
            <div class="drawer-header-actions" v-if="$slots['header-actions']">
              <slot name="header-actions" />
            </div>
            <DialogClose class="drawer-close" aria-label="Close drawer">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
              </svg>
            </DialogClose>
          </div>
          <DialogTitle v-else class="sr-only">{{ title }}</DialogTitle>

          <div class="drawer-body">
            <slot />
          </div>

          <div class="drawer-footer" v-if="$slots.footer">
            <slot name="footer" />
          </div>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.drawer-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  z-index: 999;
}

.drawer-content {
  position: fixed;
  top: 0;
  bottom: 0;
  z-index: 1000;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  box-shadow: var(--shadow-md);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  width: var(--drawer-width, 380px);
  max-width: 100vw;
  overflow: hidden;
}

.drawer--right {
  right: 0;
  border-left: 1px solid var(--border-primary);
  border-right: none;
}
.drawer--left {
  left: 0;
  border-right: 1px solid var(--border-primary);
  border-left: none;
}

.drawer--inline {
  position: relative;
  z-index: auto;
  border: 1px solid var(--border-primary);
}

@media (max-width: 767px) {
  .drawer-content:not(.drawer--inline) {
    width: 100vw;
  }
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.drawer-title {
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--text-primary);
}

.drawer-header-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-left: auto;
}

.drawer-close {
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
}
.drawer-close:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-2) var(--space-3);
}

.drawer-footer {
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

/* .sr-only is defined globally in main.css */

.drawer-slide-right-enter-active,
.drawer-slide-right-leave-active,
.drawer-slide-left-enter-active,
.drawer-slide-left-leave-active {
  transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.drawer-slide-right-enter-from,
.drawer-slide-right-leave-to {
  transform: translateX(100%);
}

.drawer-slide-left-enter-from,
.drawer-slide-left-leave-to {
  transform: translateX(-100%);
}

.drawer-fade-enter-active,
.drawer-fade-leave-active {
  transition: opacity 0.2s ease;
}
.drawer-fade-enter-from,
.drawer-fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .drawer-slide-right-enter-active,
  .drawer-slide-right-leave-active,
  .drawer-slide-left-enter-active,
  .drawer-slide-left-leave-active,
  .drawer-fade-enter-active,
  .drawer-fade-leave-active {
    transition: none;
  }
}
</style>
