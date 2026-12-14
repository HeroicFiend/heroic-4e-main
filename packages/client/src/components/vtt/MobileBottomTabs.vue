<script setup lang="ts">
/**
 * MobileBottomTabs — the phone's tab bar for the table (hidden on a tablet and a desktop, whose panel tabs are in
 * the top bar).
 *
 * Update 2 (A3): at most five things in the bar. It used to hold up to ten emoji tabs with names like Enc, Init and
 * Msgs, scrolled sideways under a fading edge. The first four tabs a seat has are in the bar; the rest are under
 * "More", by their full names. A tab from More that is open takes the More button's place and name, so the bar
 * always says what is on screen. Icons are Lucide's, keyed by `icon`.
 *
 * 0.8.363: the phone's rail for BOTH edges of the desktop's table — the right-hand panels and the player's own (Vitals,
 * Skills, Gear, Stats; Powers is the strip over this bar), which open as the same bottom sheet.
 */
import { computed, type Component } from 'vue';
import {
  Zap, Users, ListOrdered, WalletCards, Dices, MessageSquare, Mail, ScrollText, FolderOpen, Swords, CircleDot,
  Ellipsis, HeartPulse, Target, Backpack, ChartColumn,
} from 'lucide-vue-next';
import UiMenu, { type UiMenuEntry } from '../ui/UiMenu.vue';

export interface MobileTab {
  id: string;
  /** The word under the icon: one short word. */
  label: string;
  /** The full name, for More's list and for a screen reader. */
  name?: string;
  icon: string;
  badge?: number;
}

const props = withDefaults(defineProps<{
  activeTab: string;
  tabs: MobileTab[];
  /** How many tabs the bar holds before the rest go under More. */
  slots?: number;
}>(), { slots: 5 });

const emit = defineEmits<{ (e: 'update:activeTab', tab: string): void }>();

const ICONS: Record<string, Component> = {
  powers: Zap, party: Users, initiative: ListOrdered, cards: WalletCards, dice: Dices, chat: MessageSquare,
  messages: Mail, log: ScrollText, files: FolderOpen, encounters: Swords, tokens: CircleDot,
  vitals: HeartPulse, skills: Target, gear: Backpack, stats: ChartColumn,
};
const iconOf = (t: MobileTab): Component => ICONS[t.icon] ?? CircleDot;

const overflowing = computed(() => props.tabs.length > props.slots);
const inBar = computed(() => (overflowing.value ? props.tabs.slice(0, props.slots - 1) : props.tabs));
const inMore = computed(() => (overflowing.value ? props.tabs.slice(props.slots - 1) : []));
/** The tab from More that is open, if any: it shows in the More slot. */
const openFromMore = computed(() => inMore.value.find(t => t.id === props.activeTab) ?? null);
const moreBadge = computed(() => {
  const n = inMore.value.reduce((sum, t) => sum + (t.badge ?? 0), 0);
  return n > 0 ? (n > 99 ? '99+' : n) : null;
});
const moreEntries = computed<UiMenuEntry[]>(() => inMore.value.map(t => ({
  id: t.id, label: t.name ?? t.label, icon: iconOf(t), checked: t.id === props.activeTab, badge: t.badge && t.badge > 0 ? t.badge : null,
})));
</script>

<template>
  <nav class="mobile-tabs" aria-label="Panels">
    <button
      v-for="tab in inBar"
      :key="tab.id"
      type="button"
      class="mobile-tab"
      :class="{ 'mobile-tab--active': activeTab === tab.id }"
      :aria-pressed="activeTab === tab.id"
      :aria-label="tab.badge && tab.badge > 0 ? `${tab.name ?? tab.label}, ${tab.badge} unread` : (tab.name ?? undefined)"
      :data-testid="`mtab-${tab.id}`"
      @click="emit('update:activeTab', tab.id)"
    >
      <component :is="iconOf(tab)" class="mobile-tab-icon" :size="20" :stroke-width="1.9" aria-hidden="true" />
      <span class="mobile-tab-label">{{ tab.label }}</span>
      <span v-if="tab.badge && tab.badge > 0" class="mobile-tab-badge" aria-hidden="true">{{ tab.badge > 99 ? '99+' : tab.badge }}</span>
    </button>
    <UiMenu
      v-if="overflowing"
      :label="openFromMore ? openFromMore.label : 'More'"
      :icon="openFromMore ? iconOf(openFromMore) : Ellipsis"
      :entries="moreEntries"
      :badge="moreBadge"
      :trigger-class="`mobile-tab mobile-tab--more${openFromMore ? ' mobile-tab--active' : ''}`"
      align="end"
      title="More panels"
      testid="mtab-more"
      @select="emit('update:activeTab', $event)"
    />
  </nav>
</template>

<style>
/* Not scoped: the More button is rendered by UiMenu and wears the tab's classes. */
.mobile-tabs {
  display: none; /* a phone only */
  background: var(--bg-card);
  border-top: 1px solid var(--border-color);
  flex-shrink: 0;
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
.mobile-tab {
  flex: 1 1 0; min-width: 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  padding: 6px 2px; min-height: 52px;
  background: none; border: none; border-radius: 0;
  color: var(--text-muted); cursor: pointer; position: relative;
  font-family: inherit; font-size: var(--text-2xs); font-weight: 600;
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
  transition: color var(--motion-base, 160ms), background var(--motion-base, 160ms);
}
.mobile-tab:active { background: var(--bg-hover); }
.mobile-tab:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--accent-gold); }
.mobile-tab--active { color: var(--accent-gold); }
.mobile-tab--active::before {
  content: ''; position: absolute; top: 0; left: 22%; right: 22%; height: 2px; border-radius: 0 0 2px 2px; background: var(--accent-gold);
}
.mobile-tab-label, .mobile-tab .ui-menu__trigger-label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mobile-tab--more { flex-direction: column; }
.mobile-tab--more .ui-menu__chevron { display: none; }
.mobile-tab--more .ui-menu__badge, .mobile-tab-badge {
  position: absolute; top: 5px; left: calc(50% + 6px);
  display: flex; align-items: center; justify-content: center;
  min-width: 15px; height: 15px; padding: 0 4px; border-radius: var(--border-radius-md);
  background: var(--accent-gold); color: var(--accent-ink); font-size: var(--text-3xs); font-weight: 800; line-height: 1;
}
@media (max-width: 767px) { .mobile-tabs { display: flex; } }
@media (prefers-reduced-motion: reduce) { .mobile-tab { transition: none; } }
</style>
