<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue';
import { placeMenu } from '../../utils/placeMenu.js';

export interface ContextMenuItem {
  label: string;
  icon?: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  /** If true, renders a visual divider line instead of a clickable item. */
  separator?: boolean;
  /** Required for clickable items; separators omit it (guarded in handleClick). */
  action?: () => void;
  /** 0.8.366 (aO0FAtH7 — "a list of options all saying 'Assign to <player>' … one per player … could be
   *  compressed to a single menu item … a sub-menu"): an entry that opens a list of its own. Pressing it shows that
   *  list in the menu's place, with a Back row at its head (the same on a phone, where there is no hover). */
  children?: ContextMenuItem[];
}

const props = defineProps<{
  items: ContextMenuItem[];
  x: number;
  y: number;
}>();

const emit = defineEmits<{ close: [] }>();

const menuRef = ref<HTMLDivElement>();
/** 0.8.366 (aO0FAtH7): the sub-menus opened, deepest last; the rows shown are the last one's (or the menu's own). */
const trail = ref<ContextMenuItem[]>([]);
const shown = computed<ContextMenuItem[]>(() => trail.value.length ? trail.value[trail.value.length - 1].children ?? [] : props.items);

onMounted(async () => {
  await nextTick();
  place();
  document.addEventListener('pointerdown', onOutsideClick);
  document.addEventListener('keydown', onKeyDown);
});

function place(): void {
  // Keep the menu fully on screen.
  // 0.8.354 (xjItNLBcNLYw8eiZ62VC — "When the token is too far up on the screen, the menu to select the options
  // displays out of reach. I cannot for example choose to 'reveal' a token"): a menu that ran past the bottom was
  // FLIPPED to open upward by its whole height — and a DM's token menu is taller than the space above a token in the
  // upper part of the map, so its first rows (Show to Players among them) went off the top of the window. The menu is
  // now slid just far enough to fit (`placeMenu`), and one taller than the window scrolls inside it (max-height).
  if (menuRef.value) {
    const rect = menuRef.value.getBoundingClientRect();
    const at = placeMenu(props.x, props.y, rect.width, rect.height, window.innerWidth, window.innerHeight);
    menuRef.value.style.left = `${at.left}px`;
    menuRef.value.style.top = `${at.top}px`;
  }
}

onUnmounted(() => {
  document.removeEventListener('pointerdown', onOutsideClick);
  document.removeEventListener('keydown', onKeyDown);
});

function onOutsideClick(e: PointerEvent): void {
  if (menuRef.value && !menuRef.value.contains(e.target as Node)) {
    emit('close');
  }
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  // Escape in a sub-menu goes back one level; at the top it closes the menu.
  if (trail.value.length) { back(); return; }
  emit('close');
}

function handleClick(item: ContextMenuItem): void {
  if (item.disabled || item.separator) return;
  if (item.children?.length) {
    trail.value = [...trail.value, item];
    void nextTick(place);
    return;
  }
  if (!item.action) return;
  item.action();
  emit('close');
}
function back(): void {
  trail.value = trail.value.slice(0, -1);
  void nextTick(place);
}
</script>

<template>
  <div
    ref="menuRef"
    class="context-menu"
    :style="{ left: `${x}px`, top: `${y}px` }"
  >
    <template v-if="trail.length">
      <button class="context-item context-back" data-testid="context-back" @click="back">
        <span class="context-icon"><UiGlyph name="chevron-left" /></span>
        <span class="context-label">{{ trail[trail.length - 1].label }}</span>
      </button>
      <div class="context-sep" />
    </template>
    <template v-for="(item, i) in shown" :key="`${trail.length}-${i}`">
      <div v-if="item.separator" class="context-sep" />
      <button
        v-else
        class="context-item"
        :class="{ disabled: item.disabled, danger: item.danger }"
        :aria-haspopup="item.children?.length ? 'menu' : undefined"
        @click="handleClick(item)"
      >
        <span v-if="item.icon" class="context-icon"><UiGlyph :glyph="item.icon" /></span>
        <span class="context-label">{{ item.label }}</span>
        <span v-if="item.shortcut" class="context-shortcut">{{ item.shortcut }}</span>
        <span v-if="item.children?.length" class="context-more" aria-hidden="true"><UiGlyph name="chevron-right" /></span>
      </button>
    </template>
  </div>
</template>

<style scoped>
.context-menu {
  position: fixed;
  z-index: 9999;
  min-width: 190px;
  background: var(--bg-surface);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-md);
  padding: 4px 0;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.4);
}

.context-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 14px;
  border: none;
  background: transparent;
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-sm);
  cursor: pointer;
  text-align: left;
  transition: background 0.1s;
}
.context-item:hover:not(.disabled) {
  background: var(--bg-hover, #2a2d35);
}
.context-item.disabled {
  opacity: 0.35;
  cursor: default;
}
.context-item.danger { color: var(--accent-red); }
.context-item.danger:hover:not(.disabled) { background: rgba(180, 40, 40, 0.15); }

.context-icon {
  font-size: var(--text-base);
  width: 18px;
  text-align: center;
  flex-shrink: 0;
}
.context-label { flex: 1; }
.context-more { flex: none; color: var(--text-muted, #666); display: inline-flex; }
.context-back { color: var(--text-secondary); font-weight: 600; }
.context-shortcut {
  font-size: var(--text-2xs);
  color: var(--text-muted, #666);
  white-space: nowrap;
}

.context-sep {
  height: 1px;
  background: var(--border-color, #2a2d35);
  margin: 4px 0;
}

/* Viewport boundary clamping */
.context-menu {
  max-width: calc(100vw - 16px);
  /* 0.8.354: a menu taller than the window scrolls inside it instead of losing its ends. */
  max-height: calc(100vh - 16px);
  max-height: calc(100dvh - 16px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

@media (pointer: coarse) {
  .context-item {
    min-height: 44px;
    padding: var(--space-2, 8px) var(--space-3, 12px);
  }
}
</style>
