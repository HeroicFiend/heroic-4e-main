<script setup lang="ts">
/**
 * Update 2 (A1): the table's panel tabs — full names with icons; what does not fit the row goes under "More" by
 * itself, so nothing runs off the edge and nothing is named by an abbreviation. The row takes the space it is given
 * and measures a hidden copy of the tabs to know how many fit. Names, order and the fitting rule: utils/panelTabs.ts.
 *
 * 0.8.363 (YbaNIY5m, JJfdA6mY, sUgDlbBY): the same row stands on its end as the table's two EDGE RAILS — the
 * right-hand panels' buttons down the right edge, beside the panels they open (they were in the top bar, across the
 * screen from them), and the player's own panels (Powers, Vitals, Skills, Gear, Stats) down the left edge
 * (`vertical`). One component, one way to open a panel: press a button, the panel opens beside it; press it again and
 * it closes and the map gets the room back. A vertical rail fits as many buttons as its height allows, the rest under
 * More, by the same rule.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import {
  ListOrdered, Users, WalletCards, Dices, MessageSquare, Mail, ScrollText, Swords, CircleDot, ClipboardList,
  Target, Lightbulb, FolderOpen, Ellipsis, PanelRight, Zap, HeartPulse, Backpack, ChartColumn,
} from 'lucide-vue-next';
import UiMenu, { type UiMenuEntry } from '../ui/UiMenu.vue';
import { fitCount, splitTabs, PANEL_GROUP_LABEL, type PanelGroup, type PanelTabDef } from '../../utils/panelTabs.js';

const props = withDefaults(defineProps<{
  tabs: PanelTabDef[];
  /** Ids of the panels that are open. */
  open: string[];
  /** A count beside a tab (unread messages). */
  badges?: Record<string, number | string | null | undefined>;
  /** 0.8.363: a rail down an edge of the table (icon over word) instead of a row. */
  vertical?: boolean;
  /** The toolbar's accessible name. */
  label?: string;
  /** Test ids: `${prefix}-<id>` for each button, `${prefix}-more` for More. */
  idPrefix?: string;
}>(), { badges: undefined, vertical: false, label: 'Panels', idPrefix: 'ptab' });
const emit = defineEmits<{ (e: 'toggle', id: string): void }>();

const ICONS: Record<string, Component> = {
  initiative: ListOrdered, party: Users, cards: WalletCards, dice: Dices, chat: MessageSquare, messages: Mail,
  log: ScrollText, encounters: Swords, tokens: CircleDot, plan: ClipboardList, challenge: Target,
  improvise: Lightbulb, files: FolderOpen,
  // 0.8.363: the player's own panels (the left rail).
  powers: Zap, vitals: HeartPulse, skills: Target, gear: Backpack, stats: ChartColumn,
};
const iconOf = (t: PanelTabDef): Component => ICONS[t.icon] ?? CircleDot;
/** A rail's button shows the short word (the full name is its accessible name and tooltip). */
const wordOf = (t: PanelTabDef): string => (props.vertical ? t.short ?? t.label : t.label);

const root = ref<HTMLElement | null>(null);
const measure = ref<HTMLElement | null>(null);
const count = ref(props.tabs.length);
const GAP = computed(() => (props.vertical ? 2 : 4));
const MORE_SIZE = computed(() => (props.vertical ? 52 : 92));

function refit(): void {
  const el = root.value; const m = measure.value;
  if (!el || !m) return;
  const sizes = [...m.querySelectorAll<HTMLElement>('[data-measure]')].map((b) => {
    const r = b.getBoundingClientRect();
    return Math.ceil(props.vertical ? r.height : r.width);
  });
  if (sizes.length !== props.tabs.length || sizes.some(w => w === 0)) return;
  const pad = props.vertical ? 12 : 0;
  count.value = fitCount(sizes, (props.vertical ? el.clientHeight : el.clientWidth) - pad, MORE_SIZE.value, GAP.value);
}
let ro: ResizeObserver | null = null;
onMounted(() => {
  refit();
  if (typeof ResizeObserver !== 'undefined' && root.value) { ro = new ResizeObserver(() => refit()); ro.observe(root.value); }
  // Web fonts change the widths once they arrive.
  void (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts?.ready?.then(() => refit());
});
onBeforeUnmount(() => { ro?.disconnect(); ro = null; });
watch(() => props.tabs.map(t => `${t.id}:${t.label}`).join('|'), () => { void nextTick(refit); });

const openSet = computed(() => new Set(props.open));
const split = computed(() => splitTabs(props.tabs, count.value, openSet.value));
const badgeOf = (id: string): string | number | null => { const b = props.badges?.[id]; return b == null || b === 0 || b === '' ? null : b; };
const badgeText = (id: string): string | number | null => { const b = badgeOf(id); return typeof b === 'number' && b > 99 ? '99+' : b; };

/** A thin divider before the first tab of each new group in the row. */
const rowWithBreaks = computed(() => split.value.row.map((t, i, a) => ({ tab: t, breakBefore: i > 0 && a[i - 1].group !== t.group })));

const moreEntries = computed<UiMenuEntry[]>(() => {
  const out: UiMenuEntry[] = [];
  const groups: PanelGroup[] = ['run', 'talk', 'prepare'];
  // One group under More needs no heading (the player's own panels are one group).
  const several = new Set(split.value.more.map(t => t.group)).size > 1;
  for (const g of groups) {
    const items = split.value.more.filter(t => t.group === g);
    if (!items.length) continue;
    if (several) out.push({ heading: PANEL_GROUP_LABEL[g] });
    for (const t of items) out.push({ id: t.id, label: t.label, icon: iconOf(t), hint: t.hint, checked: openSet.value.has(t.id), badge: badgeOf(t.id) });
  }
  return out;
});
const moreBadge = computed(() => {
  const n = split.value.more.reduce((sum, t) => sum + (typeof badgeOf(t.id) === 'number' ? (badgeOf(t.id) as number) : 0), 0);
  return n > 0 ? (n > 99 ? '99+' : n) : null;
});
const rootTestid = computed(() => (props.idPrefix === 'ptab' ? 'panel-tabs' : `${props.idPrefix}-tabs`));
</script>

<template>
  <div
    ref="root"
    class="ptabs"
    :class="{ 'ptabs--vertical': vertical }"
    role="toolbar"
    :aria-label="label"
    :aria-orientation="vertical ? 'vertical' : 'horizontal'"
    :data-testid="rootTestid"
  >
    <template v-for="{ tab, breakBefore } in rowWithBreaks" :key="tab.id">
      <span v-if="breakBefore" class="ptabs__break" aria-hidden="true"></span>
      <button
        type="button"
        class="ptab panel-toggle"
        :class="{ 'ptab--on': openSet.has(tab.id) }"
        :aria-pressed="openSet.has(tab.id)"
        :aria-label="badgeOf(tab.id) != null ? `${tab.label}, ${badgeOf(tab.id)} unread` : tab.label"
        :title="`${tab.label} — ${tab.hint}`"
        :data-testid="`${idPrefix}-${tab.id}`"
        @click="emit('toggle', tab.id)"
      >
        <component :is="iconOf(tab)" :size="vertical ? 18 : 14" :stroke-width="vertical ? 1.9 : 2" aria-hidden="true" />
        <span class="ptab__word">{{ wordOf(tab) }}</span>
        <span v-if="badgeOf(tab.id) != null" class="ptab__badge" aria-hidden="true">{{ badgeText(tab.id) }}</span>
      </button>
    </template>
    <!-- With no room for any tab in the row (a narrow tablet), the menu is the whole list and says so. -->
    <UiMenu
      v-if="split.more.length"
      :label="split.row.length ? 'More' : 'Panels'"
      :icon="split.row.length ? Ellipsis : PanelRight"
      :entries="moreEntries"
      :badge="moreBadge"
      trigger-class="ptab ptab--more"
      align="end"
      :title="vertical ? `More: ${split.more.map(t => t.label).join(', ')}` : 'More panels'"
      :testid="`${idPrefix}-more`"
      @select="emit('toggle', $event)"
    />
    <!-- A hidden copy of every tab, to measure how many fit. -->
    <div ref="measure" class="ptabs__measure" aria-hidden="true">
      <span v-for="t in tabs" :key="t.id" class="ptab" data-measure>
        <component :is="iconOf(t)" :size="vertical ? 18 : 14" :stroke-width="2" />
        <span class="ptab__word">{{ wordOf(t) }}</span>
        <span v-if="badgeOf(t.id) != null" class="ptab__badge">{{ badgeOf(t.id) }}</span>
      </span>
    </div>
  </div>
</template>

<style>
/* Not scoped: the More button is rendered by UiMenu and wears these classes too. */
.ptabs { position: relative; flex: 1 1 0; min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 4px; overflow: hidden; }
.ptabs__break { flex: none; width: 1px; height: 18px; margin: 0 2px; background: var(--border-primary); }
.ptabs__measure { position: absolute; left: 0; top: 0; height: 0; overflow: hidden; visibility: hidden; display: flex; gap: 4px; pointer-events: none; white-space: nowrap; }
.ptab {
  flex: none; display: inline-flex; align-items: center; gap: 5px;
  height: 28px; padding: 0 9px; border-radius: var(--border-radius);
  font-family: inherit; font-size: var(--text-xs); font-weight: 600; white-space: nowrap; cursor: pointer;
  background: none; color: var(--text-secondary); border: 1px solid transparent;
  transition: background var(--motion-base, 160ms), color var(--motion-base, 160ms), border-color var(--motion-base, 160ms), transform var(--motion-fast, 120ms) var(--ease-out, ease-out);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.ptab:hover { background: var(--bg-hover); color: var(--text-primary); }
.ptab:active { transform: translateY(1px) scale(0.985); }
.ptab:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.ptab--on, .ptab--on:hover { background: rgba(196, 163, 90, 0.14); border-color: var(--accent-gold); color: var(--accent-gold); }
.ptab--more { border-color: var(--border-primary); color: var(--text-primary); }
.ptab__badge {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 16px; height: 16px; padding: 0 4px; border-radius: var(--border-radius-md);
  background: var(--accent-gold); color: var(--accent-ink); font-size: var(--text-3xs); font-weight: 800; line-height: 1;
}
/* 0.8.363: an edge rail — a column of icon-over-word buttons the width of the rail. */
.ptabs--vertical {
  flex: none; width: 66px; min-width: 66px; min-height: 0;
  flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 2px;
  padding: 6px 3px; box-sizing: border-box;
  background: var(--bg-card);
}
.ptabs--vertical .ptab {
  position: relative; flex-direction: column; justify-content: center; gap: 3px;
  width: 100%; height: auto; min-height: 50px; padding: 6px 0;
  /* Whole words only ("Encounters", "Challenge" fit the 60px button; a word is never broken in the middle). */
  font-size: var(--text-3xs); line-height: 1.15; white-space: normal; text-align: center; overflow-wrap: normal; word-break: keep-all; letter-spacing: -0.01em;
}
.ptabs--vertical .ptab--more { border-color: transparent; color: var(--text-secondary); }
.ptabs--vertical .ptab--more .ui-menu__chevron { display: none; }
.ptabs--vertical .ptab__badge, .ptabs--vertical .ptab--more .ui-menu__badge { position: absolute; top: 3px; right: 5px; }
.ptabs--vertical .ptabs__break { width: 28px; height: 1px; margin: 3px auto; }
.ptabs--vertical .ptabs__measure { flex-direction: column; width: 60px; height: 0; gap: 2px; white-space: normal; }
@media (pointer: coarse) { .ptabs--vertical .ptab { min-height: 52px; } }
@media (prefers-reduced-motion: reduce) { .ptab { transition: none; } .ptab:active { transform: none; } }
</style>
