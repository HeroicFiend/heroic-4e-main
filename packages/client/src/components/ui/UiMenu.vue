<script setup lang="ts">
/**
 * Update 2 (the kit): a menu — a labelled button that opens a list of labelled things. It replaces rows of icon-only
 * buttons whose meaning had to be learned by hovering (the table's top bar had ten). Built on reka-ui's dropdown:
 * arrow keys move, Enter chooses, Escape closes, focus returns to the button; a touch screen gets 44 px rows.
 *
 * An entry is an item (an icon, a name, optionally a line of help, a checked state, a badge), a heading, or a
 * separator. Choosing an item emits its id; a `keepOpen` item does not close the menu (a setting you cycle).
 */
import type { Component } from 'vue';
import {
  DropdownMenuRoot, DropdownMenuTrigger, DropdownMenuPortal, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator,
} from 'reka-ui';
import { Check, ChevronDown } from 'lucide-vue-next';

export interface UiMenuItem {
  id: string;
  label: string;
  icon?: Component | null;
  /** A second, quieter line: what it does, or its current value. */
  hint?: string;
  /** A tick in place of the icon column's end: this thing is on / open. */
  checked?: boolean;
  badge?: string | number | null;
  disabled?: boolean;
  danger?: boolean;
  keepOpen?: boolean;
}
export type UiMenuEntry = UiMenuItem | { heading: string } | { separator: true };

withDefaults(defineProps<{
  label: string;
  icon?: Component | null;
  entries: UiMenuEntry[];
  /** Classes for the button (the caller's own button family). */
  triggerClass?: string;
  /** Show the label's words on the button (false = icon only; the label is then the accessible name). */
  showLabel?: boolean;
  badge?: string | number | null;
  align?: 'start' | 'center' | 'end';
  title?: string;
  /** A test hook on the button. */
  testid?: string;
}>(), { icon: null, triggerClass: 'btn btn--secondary', showLabel: true, badge: null, align: 'start', title: undefined, testid: undefined });

const emit = defineEmits<{ (e: 'select', id: string): void }>();

const isItem = (e: UiMenuEntry): e is UiMenuItem => 'id' in e;
const isHeading = (e: UiMenuEntry): e is { heading: string } => 'heading' in e;

function choose(item: UiMenuItem, ev: Event): void {
  if (item.keepOpen) ev.preventDefault();
  emit('select', item.id);
}
</script>

<template>
  <DropdownMenuRoot :modal="false">
    <DropdownMenuTrigger :class="['ui-menu__trigger', triggerClass]" :aria-label="showLabel ? undefined : label" :title="title" :data-testid="testid">
      <component :is="icon" v-if="icon" :size="15" :stroke-width="2.25" aria-hidden="true" />
      <span v-if="showLabel" class="ui-menu__trigger-label">{{ label }}</span>
      <span v-if="badge != null && badge !== ''" class="ui-menu__badge" aria-hidden="true">{{ badge }}</span>
      <ChevronDown class="ui-menu__chevron" :size="13" :stroke-width="2.25" aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent class="ui-menu" :align="align" :side-offset="6" :collision-padding="8">
        <template v-for="(e, i) in entries" :key="i">
          <DropdownMenuSeparator v-if="!isItem(e) && !isHeading(e)" class="ui-menu__sep" />
          <DropdownMenuLabel v-else-if="isHeading(e)" class="ui-menu__heading">{{ e.heading }}</DropdownMenuLabel>
          <DropdownMenuItem
            v-else
            class="ui-menu__item"
            :class="{ 'ui-menu__item--danger': e.danger, 'ui-menu__item--on': e.checked }"
            :disabled="e.disabled"
            :data-testid="`menu-${e.id}`"
            @select="choose(e, $event)"
          >
            <span class="ui-menu__icon"><component :is="e.icon" v-if="e.icon" :size="16" :stroke-width="2" aria-hidden="true" /></span>
            <span class="ui-menu__text">
              <span class="ui-menu__label">{{ e.label }}</span>
              <span v-if="e.hint" class="ui-menu__hint">{{ e.hint }}</span>
            </span>
            <span v-if="e.badge != null && e.badge !== ''" class="ui-menu__badge">{{ e.badge }}</span>
            <Check v-if="e.checked" class="ui-menu__check" :size="15" :stroke-width="2.5" aria-hidden="true" />
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

<style>
/* Not scoped: the menu is portalled to the body. Every class is prefixed. */
.ui-menu__trigger { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.ui-menu__trigger[data-state='open'] { border-color: var(--accent-gold); color: var(--text-primary); }
.ui-menu__chevron { opacity: 0.7; flex: none; transition: transform var(--motion-fast, 120ms) ease-out; }
.ui-menu__trigger[data-state='open'] .ui-menu__chevron { transform: rotate(180deg); }
.ui-menu {
  z-index: 1200;
  min-width: 220px; max-width: min(340px, calc(100vw - 16px));
  max-height: min(70vh, var(--reka-dropdown-menu-content-available-height, 70vh));
  overflow-y: auto; overscroll-behavior: contain;
  padding: 6px;
  background: var(--bg-surface); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
  transform-origin: var(--reka-dropdown-menu-content-transform-origin);
  animation: ui-menu-in var(--motion-base, 160ms) var(--ease-out, ease-out);
}
@keyframes ui-menu-in { from { opacity: 0; transform: translateY(-4px) scale(0.98); } to { opacity: 1; transform: none; } }
.ui-menu__heading { padding: 8px 10px 4px; font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-muted); }
.ui-menu__sep { height: 1px; margin: 6px 4px; background: var(--border-primary); }
.ui-menu__item {
  display: flex; align-items: center; gap: 10px;
  min-height: 36px; padding: 6px 10px; border-radius: var(--border-radius-sm);
  font-size: var(--text-sm); cursor: pointer; outline: none; user-select: none;
}
.ui-menu__item[data-highlighted] { background: var(--bg-hover); }
.ui-menu__item[data-disabled] { opacity: 0.45; cursor: not-allowed; }
.ui-menu__item--danger { color: var(--accent-red); }
.ui-menu__icon { flex: none; width: 18px; display: inline-flex; justify-content: center; color: var(--text-secondary); }
.ui-menu__item--on .ui-menu__icon, .ui-menu__item--on .ui-menu__label { color: var(--accent-gold); }
.ui-menu__item--danger .ui-menu__icon { color: inherit; }
.ui-menu__text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.ui-menu__label { font-weight: 600; }
.ui-menu__hint { font-size: var(--text-xs); color: var(--text-secondary); line-height: 1.35; white-space: normal; }
.ui-menu__check { flex: none; color: var(--accent-gold); }
.ui-menu__badge {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  min-width: 18px; height: 18px; padding: 0 5px; border-radius: var(--border-radius-md);
  background: var(--accent-gold); color: var(--accent-ink); font-size: var(--text-2xs); font-weight: 800; line-height: 1;
}
@media (pointer: coarse) { .ui-menu__item { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) { .ui-menu { animation: none; } .ui-menu__chevron { transition: none; } }
</style>
