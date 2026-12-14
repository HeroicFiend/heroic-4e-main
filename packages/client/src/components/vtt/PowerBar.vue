<script setup lang="ts">
/**
 * PowerBar — the ONE surface for a player's own powers at the table.
 *
 * 06nbmB45nFn8sdPZFevE: the same cards used to appear three
 * times — this bar, a Powers tab in the left drawer, and the right-hand Power
 * Cards panel — and none of them did anything the others did not. The drawer
 * tab is gone, the right panel now holds Power Card Studio decks only, and
 * everything a player needs lives here:
 *
 *  - a dock that collapses to a one-line handle (remembered per browser), so
 *    a phone keeps its map and a desktop keeps its table;
 *  - the action-type filter ("what can I use with the minor action I have
 *    left") that used to be on the right panel;
 *  - tap a chip → the detail sheet with the printed lines, the computed
 *    numbers, the roll/use buttons, and a Full card button that opens the
 *    book-look card.
 *
 * Phone (portrait or landscape): one horizontally swipeable strip, chips at
 * least 44px tall, the detail sheet slides up over the map. Wider screens:
 * grouped rows (At-Will | Encounter | Daily | Utility) that wrap.
 *
 * 47U38IGSYpRuvmkmXK2J (3440x1305): "go back to a side panel and
 * use vertical space for power cards instead of putting it along the bottom…"
 * So a desktop docks this same surface down the left: the chips stack in one
 * scrolling column under their usage headings, the action filters sit at the top
 * of it, and the card of the one picked is printed in the column.
 *
 * 0.8.363 (sUgDlbBY, JJfdA6mY, OWXRl7of): on a desktop the column IS the
 * Powers panel of the player's left rail (CharacterDrawer) — opened and closed like
 * Skills, Gear, Stats and Vitals, and closing it gives the width back to the map
 * (collapsing the old column left an empty column standing). The Bottom/Side
 * choice is gone: a desktop is the panel, a phone the bottom strip (which still
 * collapses to its one-line handle). A picked power is put down again by a second
 * click on it, by Escape, or by a click on empty map (the page calls `deselect`);
 * resting the pointer on a chip shows its name, action and usage in a small
 * tooltip and moves nothing — the card that used to open on hover (and pushed
 * the column about as the pointer crossed it) opens on the click only.
 */
import { ref, computed, watch, onUnmounted } from 'vue';
import type { VttPower } from '../../composables/usePowerUsage.js';
import type { PowerUseMark } from '../proving/engineUi.js';
import { foldMap } from '../../utils/powerFold.js';
import type { TableFeature } from '../../utils/tableFeatures.js';
import { BASIC_ACTIONS_GROUP, splitUniversalActions } from '../../utils/basicActions.js';
import { usePreferencesStore } from '../../stores/preferences.js';

const props = withDefaults(defineProps<{
  atWillPowers: VttPower[];
  encounterPowers: VttPower[];
  dailyPowers: VttPower[];
  utilityPowers: VttPower[];
  usedPowerIds: Set<string>;
  /**
   * arBv94a3JRySAwmpfwt6 (0.8.314): the ENGINE's own use state per power id, where there is an
   * engine (a delve). `usedPowerIds` is the hand toggle, and it decides only the cards the engine does not
   * track — otherwise the bar and the details panel could disagree about the same card, which is the bug:
   * Lay on Hands read "used" on one surface and ready on the other.
   */
  engineUse?: Record<string, PowerUseMark>;
  /** S9 (C1): a delve names the verb on each card from the engine's view; absent, the table's buttons. */
  buttonLabelFor?: (p: VttPower) => { label: string; enabled: boolean; hint: string; refusal?: string | null; poolNote?: string | null };
  /** Where this surface is docked: 'bottom' is the phone's strip, 'side' the desktop's Powers panel (the left rail's). */
  placement?: 'bottom' | 'side';
  /** 0.8.363 (rwRO9d6l, sTxamgem): the hero's features with something to do (utils/tableFeatures) — their
   *  own group, never counted as powers. */
  features?: TableFeature[];
  /** 0.8.363 (hjjxujOo): a card's per-use alternatives (Rune of Destruction / Rune of Protection) and the one
   *  picked — the card is used with the picked one. */
  riderOptionsFor?: (p: VttPower) => Array<{ feature: string; text: string }>;
  riderChoiceFor?: (p: VttPower) => string | null;
  /** 0.8.365 (c7XKR4Cp): the basic actions that are not attacks and that the table already does (charge, run,
   *  shift, squeeze, crawl, stand up, delay, ready) — listed in the Basic Actions group after the basic attacks; Use asks
   *  the page to do it (the same handlers as the strip's movement picker and the Your turn row). Absent in a delve. */
  basicMoves?: Array<{ id: string; name: string; action: string; text: string }>;
  /** 0.8.369 review (ORhjG0BD): whether a card places a zone or an aura of its own (the Decks panel's "Place zone" rule) —
   *  the hero's own cards are here, not in that panel, so the action is offered on the card here too. Absent in a delve. */
  zoneHintFor?: (p: VttPower) => { kind: 'zone' | 'aura'; shape: 'burst' | 'wall'; size: number } | null;
}>(), { placement: 'bottom', features: () => [], basicMoves: () => [] });

const emit = defineEmits<{
  (e: 'use-power', power: VttPower): void;
  (e: 'toggle-used', powerId: string): void;
  (e: 'target-power', power: VttPower): void;
  /** Open the full book-look card for this power. */
  (e: 'view-power', power: VttPower): void;
  (e: 'use-feature', feature: TableFeature): void;
  (e: 'choose-rider', power: VttPower, feature: string): void;
  (e: 'basic-move', id: string): void;
  /** 0.8.369 review: place this card's zone or aura on the map (the page arms the template with its size and name). */
  (e: 'place-zone', power: VttPower): void;
  /** 0.8.366 (KXZtkC84): the strip's card sheet opened, closed or changed height — the page measures its top so
   *  the bars that float over the map (the turn budget, the targeting and marked-target bars) stand above it. */
  (e: 'sheet', open: boolean): void;
}>();

const isSide = computed(() => props.placement === 'side');

// ── Dock: collapsed / expanded, remembered ──────────────────────────────
const COLLAPSED_KEY = 'h4e-vtt-powers-collapsed';
const storedCollapsed = ref<boolean>((() => { try { return localStorage.getItem(COLLAPSED_KEY) === '1'; } catch { return false; } })());
/** Docked as the Powers panel the panel itself opens and closes (the rail's button); only the strip collapses. */
const collapsed = computed<boolean>({ get: () => !isSide.value && storedCollapsed.value, set: (v) => { storedCollapsed.value = v; } });
watch(storedCollapsed, (v) => { try { localStorage.setItem(COLLAPSED_KEY, v ? '1' : '0'); } catch { /* private mode */ } });
function toggleCollapsed(): void {
  collapsed.value = !collapsed.value;
  if (collapsed.value) expandedPowerId.value = null;
}

// ── Action-type filter (moved here from the Power Cards panel) ──────────
type ActionFilter = 'standard' | 'move' | 'minor' | 'free' | 'offturn';
const ACTION_FILTERS: Array<{ id: ActionFilter; label: string; title: string }> = [
  { id: 'standard', label: 'Std', title: 'Standard-action powers' },
  { id: 'move', label: 'Move', title: 'Move-action powers' },
  { id: 'minor', label: 'Minor', title: 'Minor-action powers' },
  { id: 'free', label: 'Free', title: 'Free-action powers' },
  { id: 'offturn', label: 'Off-turn', title: 'Immediate interrupts, immediate reactions, and opportunity actions' },
];
const actionFilter = ref<ActionFilter | null>(null);
function toggleActionFilter(a: ActionFilter): void {
  actionFilter.value = actionFilter.value === a ? null : a;
}
function matchesAction(p: VttPower): boolean {
  if (!actionFilter.value) return true;
  const at = (p.actionType ?? '').toLowerCase();
  if (!at) return false;
  if (actionFilter.value === 'offturn') return at.includes('immediate') || at.includes('opportunity');
  return at.startsWith(actionFilter.value);
}

// ── Detail sheet ────────────────────────────────────────────────────────
const expandedPowerId = ref<string | null>(null);

function toggleExpand(power: VttPower) {
  expandedFeatureId.value = null;
  expandedMoveId.value = null;
  // 0.8.363 (OWXRl7of): a second click on the picked chip puts it down, in the column as on the strip (the column
  // used to keep it, and nothing else could clear it).
  expandedPowerId.value = expandedPowerId.value === power.id ? null : power.id;
}
/** Put down the picked power or feature (Escape, a click on empty map). True when something was picked. */
function deselect(): boolean {
  const had = !!(expandedPowerId.value || expandedFeatureId.value || expandedMoveId.value);
  expandedPowerId.value = null;
  expandedFeatureId.value = null;
  expandedMoveId.value = null;
  return had;
}
defineExpose({ deselect });

function markOf(power: VttPower): PowerUseMark | null {
  return props.engineUse?.[power.id] ?? null;
}

function isUsed(power: VttPower): boolean {
  const mark = markOf(power);
  return mark?.engineTracked ? mark.used : props.usedPowerIds.has(power.id);
}

/** "3 left" / "used this round" — what the engine knows and the printed usage word does not. */
function useNote(power: VttPower): string | null {
  return markOf(power)?.note ?? null;
}

function onRoll(power: VttPower) {
  emit('use-power', power);
  if (!isSide.value) expandedPowerId.value = null;
}

function onTarget(power: VttPower) {
  emit('target-power', power);
  if (!isSide.value) expandedPowerId.value = null;
}

function onViewCard(power: VttPower) {
  emit('view-power', power);
}

const allPowers = computed(() => [
  ...props.atWillPowers,
  ...props.encounterPowers,
  ...props.dailyPowers,
  ...props.utilityPowers,
]);

// ── Folded children (0.8.363, rA5d7pgd) ──────────────────────────
// A card usable only while another of the character's powers is active — "Requirement: The power Form of Winter's Herald
// must be active in order to use this power", or a form's attack its form grants by name — sits under its parent's chip
// instead of in its own row (utils/powerFold reads the dependency from the data). It is offered there while the parent is
// active: used this encounter or day (a form, a stance, a summons), or an at-will whose follow-up can come any time.
// Otherwise it is one click away (the "+ N" toggle beside the parent), never gone.
const fold = computed(() => foldMap(allPowers.value.map(p => ({
  id: p.id, name: p.name, requirement: p.requirementLine ?? null,
  text: [p.effectLine, p.hitLine, p.missLine, p.specialLine].filter(Boolean).join(' '),
}))));
const openFolds = ref<Set<string>>(new Set());
function parentActive(parent: VttPower): boolean {
  return parent.usage === 'at-will' || isUsed(parent);
}
function foldedChildren(parent: VttPower): VttPower[] {
  const ids = fold.value.childrenOf.get(parent.id);
  if (!ids?.length) return [];
  return ids.map(id => allPowers.value.find(p => p.id === id)).filter((p): p is VttPower => !!p);
}
/** The children shown under this parent now: all of them while it is active or opened by hand, none otherwise. */
function shownChildren(parent: VttPower): VttPower[] {
  const kids = foldedChildren(parent);
  return kids.length && (parentActive(parent) || openFolds.value.has(parent.id)) ? kids.filter(matchesAction) : [];
}
function toggleFold(parent: VttPower): void {
  const next = new Set(openFolds.value);
  if (next.has(parent.id)) next.delete(parent.id); else next.add(parent.id);
  openFolds.value = next;
}
function foldTitle(parent: VttPower): string {
  const names = foldedChildren(parent).map(p => p.name).join(', ');
  return parentActive(parent)
    ? `${names} — usable while ${parent.name} is active`
    : openFolds.value.has(parent.id)
      ? `Hide ${names}`
      : `${names} — usable only while ${parent.name} is active. Show it anyway`;
}
const isFoldedChild = (p: VttPower) => fold.value.parentOfChild.has(p.id);

// 0.8.363 (mKZD36FJ): the six actions every character has (the five basic attacks and Second Wind) get their own
// group, listed first and closed until the player opens it — the same group, and the same remembered choice
// (preferences.basicActionsOpen), as on the Digital, Dense and Classic sheets (utils/basicActions). They used to sit among
// the class's at-wills and encounter powers and push the powers that differ from character to character along the bar.
const prefs = usePreferencesStore();
const basicOpen = computed(() => prefs.basicActionsOpen);
function toggleBasic(): void { prefs.basicActionsOpen = !prefs.basicActionsOpen; }
const USAGE_GROUPS = [
  { key: 'atwill', label: 'At-Will', cls: 'group-label--atwill' },
  { key: 'encounter', label: 'Encounter', cls: 'group-label--encounter' },
  { key: 'daily', label: 'Daily', cls: 'group-label--daily' },
  { key: 'utility', label: 'Utility', cls: 'group-label--utility' },
] as const;
/** 0.8.365 (lane TB, after lane TA's c7XKR4Cp): the basic actions that are not attacks follow the action-type filter by
 *  their own action (Charge and Ready under Std, Run, Shift, Squeeze, Crawl and Stand Up under Move); with no filter, all. */
const shownMoves = computed(() => props.basicMoves.filter(m => matchesAction({ actionType: m.action } as VttPower)));
const groups = computed(() => {
  const split = splitUniversalActions<VttPower>({
    atwill: props.atWillPowers, encounter: props.encounterPowers, daily: props.dailyPowers, utility: props.utilityPowers,
  });
  const keep = (list: VttPower[]) => list.filter(p => !isFoldedChild(p) && (matchesAction(p) || shownChildren(p).length > 0));
  const out: Array<{ key: string; label: string; cls: string; powers: VttPower[]; basic?: boolean }> = [];
  const basics = keep(split[BASIC_ACTIONS_GROUP] ?? []);
  // 0.8.365 (lane TB): the group stays while its moves match the filter (Move: Run, Shift … with no basic attack left).
  if (basics.length || shownMoves.value.length) out.push({ key: 'basic', label: BASIC_ACTIONS_GROUP, cls: 'group-label--basic', powers: basics, basic: true });
  for (const g of USAGE_GROUPS) {
    const powers = keep(split[g.key] ?? []);
    if (powers.length) out.push({ ...g, powers });
  }
  return out;
});

// A folded child counts as ready only while its parent is active (it cannot be used otherwise).
const readyCount = computed(() => allPowers.value.filter((p) => {
  const parentId = fold.value.parentOfChild.get(p.id);
  const parent = parentId ? allPowers.value.find(x => x.id === parentId) : null;
  if (parent && !parentActive(parent)) return false;
  return p.usage === 'at-will' || !isUsed(p);
}).length);

// ── The tooltip on a chip ───────────────────────────────────────────────
// 0.8.363 (OWXRl7of): a user (2026-09-12) asked for a preview on hover and got the whole card, which in the column
// pushed the chips below it about as the pointer crossed the list. A chip now says what it is in the browser's own
// small tooltip (it covers nothing and moves nothing); the card is the click's.
function chipTitle(p: VttPower): string {
  const usage = p.usage === 'at-will' ? 'At-Will' : p.usage === 'encounter' ? 'Encounter' : p.usage === 'daily' ? 'Daily' : 'Utility';
  return [p.name, p.actionType, usage, p.attackType].filter(Boolean).join(' · ');
}

// ── The basic actions that are not attacks (0.8.365, c7XKR4Cp) ─────────────
const expandedMoveId = ref<string | null>(null);
function toggleMove(id: string): void {
  expandedMoveId.value = expandedMoveId.value === id ? null : id;
  if (expandedMoveId.value) { expandedPowerId.value = null; expandedFeatureId.value = null; }
}
const detailMove = computed(() => (expandedMoveId.value ? props.basicMoves.find(m => m.id === expandedMoveId.value) ?? null : null));
function onUseMove(id: string): void {
  emit('basic-move', id);
  expandedMoveId.value = null;
}

// ── What the card region prints ─────────────────────────────────────────
// The chip you clicked, and nothing until you click one — on the strip a sheet over the map, in the column its foot.
// ── Features (0.8.363) ──────────────────────────────────────────────────
const expandedFeatureId = ref<string | null>(null);
function toggleFeature(f: TableFeature): void {
  expandedFeatureId.value = expandedFeatureId.value === f.id ? null : f.id;
  if (expandedFeatureId.value) { expandedPowerId.value = null; expandedMoveId.value = null; }
}
const detailFeature = computed<TableFeature | null>(() =>
  expandedFeatureId.value ? props.features.find(f => f.id === expandedFeatureId.value) ?? null : null);
const featureGroup = computed(() => props.features.filter(f => !actionFilter.value || matchesAction({ actionType: f.action } as VttPower)));
function onUseFeature(f: TableFeature): void {
  emit('use-feature', f);
  if (!isSide.value) expandedFeatureId.value = null;
}
function featureButtonLabel(f: TableFeature): string {
  if (f.dice && !f.effects.length) return `Roll +${f.dice}`;
  if (f.effects.length) return 'Use';
  return 'Use (log it)';
}
function riderOpts(p: VttPower): Array<{ feature: string; text: string }> {
  const o = props.riderOptionsFor?.(p) ?? [];
  return o.length >= 2 ? o : [];
}

const detailPower = computed<VttPower | null>(() => {
  if (expandedFeatureId.value || expandedMoveId.value) return null;
  const id = expandedPowerId.value;
  return id ? allPowers.value.find(p => p.id === id) ?? null : null;
});

// 0.8.366 (KXZtkC84 — "the targeting and roll buttons for powers are blocked by the action tracker on mobile"):
// on the strip the card is a sheet over the map, rising from the strip's top edge — the same edge the page's floating bars
// stand on (`--vtt-map-bottom`, 0.8.351), so the bars sat on the sheet's buttons. The sheet says when it opens, closes or
// changes height, and the page counts its top as the map's bottom while it is open. (Below the detail computeds: the
// watch reads them at once.)
let sheetRo: ResizeObserver | null = null;
let sheetOn: Element | null = null;
/** The sheet's element (`:ref` on each of the three sheets; a null from the one leaving is ignored when another came). */
function sheetRef(el: unknown): void {
  if (el instanceof Element) sheetOn = el;
  else if (sheetOn && !sheetOn.isConnected) sheetOn = null;
}
const sheetShown = computed(() => !isSide.value && !collapsed.value && !!(detailPower.value || detailFeature.value || detailMove.value));
watch(() => [sheetShown.value, expandedPowerId.value, expandedFeatureId.value, expandedMoveId.value], () => {
  sheetRo?.disconnect();
  sheetRo = null;
  if (isSide.value) return;
  emit('sheet', sheetShown.value);
  if (sheetShown.value && sheetOn && typeof ResizeObserver === 'function') {
    sheetRo = new ResizeObserver(() => emit('sheet', true));
    sheetRo.observe(sheetOn);
  }
}, { flush: 'post' });
onUnmounted(() => { sheetRo?.disconnect(); sheetRo = null; if (sheetShown.value) emit('sheet', false); });

function usageClass(power: VttPower): string {
  if (power.usage === 'at-will') return 'pw--atwill';
  if (power.usage === 'encounter') return 'pw--encounter';
  if (power.usage === 'daily') return 'pw--daily';
  return 'pw--utility';
}

function usageLabel(power: VttPower): string {
  if (power.usage === 'at-will') return 'At-Will';
  if (power.usage === 'encounter') return 'Enc';
  if (power.usage === 'daily') return 'Daily';
  return 'Util';
}

function actionIcon(power: VttPower): string {
  const a = power.actionType?.toLowerCase() ?? '';
  if (a.includes('standard')) return '⚔';
  if (a.includes('move')) return '🏃';
  if (a.includes('minor')) return '⚡';
  if (a.includes('free')) return '✦';
  if (a.includes('immediate')) return '⚡';
  return '•';
}
</script>

<template>
  <div class="power-bar" :class="{ 'power-bar--collapsed': collapsed, 'power-bar--side': isSide }">
    <!-- Dock handle: always visible, the only row when collapsed -->
    <div class="power-dock">
      <button
        v-if="!isSide"
        class="dock-toggle"
        type="button"
        :aria-expanded="!collapsed"
        :title="collapsed ? 'Show your powers' : 'Hide your powers (the map gets the room)'"
        @click="toggleCollapsed"
      >
        <span class="dock-chevron" aria-hidden="true">{{ collapsed ? '▴' : '▾' }}</span>
        <span class="dock-title"><UiGlyph name="swords" /> Powers</span>
        <span class="dock-count">{{ readyCount }} ready</span>
      </button>
      <span v-else class="dock-count dock-count--side">{{ readyCount }} ready</span>
      <div v-if="!collapsed && allPowers.length" class="dock-filters" role="group" aria-label="Filter by action type">
        <button
          v-for="a in ACTION_FILTERS" :key="a.id"
          class="dock-filter"
          type="button"
          :class="{ active: actionFilter === a.id }"
          :aria-pressed="actionFilter === a.id"
          :title="actionFilter === a.id ? 'Show every action type' : a.title"
          @click="toggleActionFilter(a.id)"
        >{{ a.label }}</button>
      </div>
      <!-- 0.8.351 (F-MISC): the page's own controls for the next roll (the misc numbers) sit on the dock. -->
      <div v-if="!collapsed && $slots.dock" class="dock-extra"><slot name="dock" /></div>
    </div>

    <!-- Chips, grouped by usage -->
    <div v-if="!collapsed" class="power-groups">
      <div
        v-if="!atWillPowers.length && !encounterPowers.length && !dailyPowers.length && !utilityPowers.length"
        class="power-empty"
      >
        No powers on this character yet — pick powers in the Character Builder, then re-share it to the campaign.
      </div>
      <div v-else-if="groups.length === 0" class="power-empty">
        No powers of that action type.
        <button class="power-clear" type="button" @click="actionFilter = null">Show all</button>
      </div>
      <div v-for="g in groups" :key="g.key" class="power-group" :class="{ 'power-group--basic': g.basic }">
        <button
          v-if="g.basic"
          class="group-label group-toggle"
          :class="g.cls"
          type="button"
          :aria-expanded="basicOpen"
          :title="basicOpen ? 'Hide the basic actions every character has' : 'Show the basic attacks, bull rush, grab, opportunity attack and Second Wind'"
          data-testid="basic-actions-toggle"
          @click="toggleBasic"
        ><UiGlyph :name="basicOpen ? 'chevron-down' : 'chevron-right'" /> {{ g.label }} <span class="group-count">{{ g.powers.length + shownMoves.length }}</span></button>
        <div v-else class="group-label" :class="g.cls">{{ g.label }}</div>
        <div v-if="!g.basic || basicOpen" class="group-cards">
          <template v-for="p in g.powers" :key="p.id">
            <button
              class="power-card"
              type="button"
              :class="[usageClass(p), { 'power-card--used': isUsed(p) && p.usage !== 'at-will', 'power-card--expanded': expandedPowerId === p.id }]"
              :aria-expanded="expandedPowerId === p.id"
              :title="chipTitle(p)"
              @click="toggleExpand(p)"
            >
              <span class="pc-icon" aria-hidden="true"><UiGlyph :glyph="actionIcon(p)" /></span>
              <span class="pc-name">{{ p.name }}</span>
              <span v-if="isUsed(p) && p.usage !== 'at-will'" class="pc-used">Used</span>
              <span v-else-if="useNote(p)" class="pc-left">{{ useNote(p) }}</span>
            </button>
            <!-- 0.8.363 (rA5d7pgd): the cards this one makes usable, folded under it. -->
            <button
              v-if="foldedChildren(p).length && !parentActive(p)"
              class="power-fold"
              type="button"
              :aria-expanded="openFolds.has(p.id)"
              :title="foldTitle(p)"
              :aria-label="foldTitle(p)"
              data-testid="power-fold"
              @click="toggleFold(p)"
            ><UiGlyph :name="openFolds.has(p.id) ? 'chevron-left' : 'chevron-right'" />{{ foldedChildren(p).length }}</button>
            <button
              v-for="c in shownChildren(p)"
              :key="c.id"
              class="power-card power-card--child"
              type="button"
              :class="[usageClass(c), { 'power-card--used': isUsed(c) && c.usage !== 'at-will', 'power-card--expanded': expandedPowerId === c.id, 'power-card--inactive': !parentActive(p) }]"
              :aria-expanded="expandedPowerId === c.id"
              :title="parentActive(p) ? `Usable while ${p.name} is active` : `Usable only while ${p.name} is active`"
              data-testid="power-child"
              @click="toggleExpand(c)"
            >
              <span class="pc-icon" aria-hidden="true"><UiGlyph name="chevrons-right" /></span>
              <span class="pc-name">{{ c.name }}</span>
              <span v-if="isUsed(c) && c.usage !== 'at-will'" class="pc-used">Used</span>
              <span v-else-if="useNote(c)" class="pc-left">{{ useNote(c) }}</span>
            </button>
          </template>
          <!-- 0.8.365 (c7XKR4Cp): the basic actions that are not attacks, after the basic attacks. -->
          <template v-if="g.basic">
            <button
              v-for="m in shownMoves"
              :key="m.id"
              class="power-card power-card--move"
              type="button"
              :class="{ 'power-card--expanded': expandedMoveId === m.id }"
              :aria-expanded="expandedMoveId === m.id"
              :title="`${m.name} · ${m.action}`"
              data-testid="basic-move-chip"
              @click="toggleMove(m.id)"
            >
              <span class="pc-icon" aria-hidden="true"><UiGlyph :glyph="actionIcon({ actionType: m.action } as VttPower)" /></span>
              <span class="pc-name">{{ m.name }}</span>
            </button>
          </template>
        </div>
      </div>
      <!-- 0.8.363 (rwRO9d6l, sTxamgem): class features, racial traits, feats and path features with something to do. -->
      <div v-if="featureGroup.length" class="power-group power-group--features" data-testid="feature-group">
        <div class="group-label group-label--feature">Features</div>
        <div class="group-cards">
          <button
            v-for="f in featureGroup"
            :key="f.id"
            class="power-card feature-card"
            type="button"
            :class="{ 'power-card--expanded': expandedFeatureId === f.id }"
            :aria-expanded="expandedFeatureId === f.id"
            :title="`${f.name} — ${f.action}${f.usage ? ', ' + f.usage : ''} (a feature, not a power)`"
            data-testid="feature-chip"
            @click="toggleFeature(f)"
          >
            <span class="pc-icon" aria-hidden="true"><UiGlyph :glyph="actionIcon({ actionType: f.action } as VttPower)" /></span>
            <span class="pc-name">{{ f.name }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 0.8.365 (c7XKR4Cp): a basic action's card -->
    <div v-if="detailMove && !collapsed" :ref="sheetRef" class="power-detail" data-testid="basic-move-detail">
      <div class="detail-content">
        <div class="detail-header">
          <span class="detail-name">{{ detailMove.name }}</span>
          <span class="detail-usage detail-usage--feature">Basic action</span>
          <button class="detail-close" type="button" aria-label="Close" @click="expandedMoveId = null">×</button>
        </div>
        <div class="detail-meta"><span>{{ detailMove.action }}</span></div>
        <dl class="detail-fields"><dt>Text</dt><dd>{{ detailMove.text }}</dd></dl>
        <div class="detail-actions">
          <button class="roll-btn" type="button" data-testid="basic-move-use" @click="onUseMove(detailMove.id)">{{ detailMove.name }}</button>
        </div>
      </div>
    </div>

    <!-- The feature's card -->
    <div v-if="detailFeature && !collapsed" :ref="sheetRef" class="power-detail" data-testid="feature-detail">
      <div class="detail-content">
        <div class="detail-header">
          <span class="detail-name">{{ detailFeature.name }}</span>
          <span class="detail-usage detail-usage--feature">Feature</span>
          <button class="detail-close" type="button" aria-label="Close" @click="expandedFeatureId = null">×</button>
        </div>
        <div class="detail-meta">
          <span>{{ detailFeature.action }}</span>
          <span v-if="detailFeature.usage">{{ detailFeature.usage }}</span>
          <span v-if="detailFeature.ownTurnOnly">Your turn only</span>
        </div>
        <dl class="detail-fields">
          <template v-if="detailFeature.when"><dt>When</dt><dd>{{ detailFeature.when }}</dd></template>
          <template v-if="detailFeature.text"><dt>Text</dt><dd>{{ detailFeature.text }}</dd></template>
          <template v-if="detailFeature.source !== detailFeature.name"><dt>From</dt><dd>{{ detailFeature.source }}</dd></template>
        </dl>
        <div class="detail-actions">
          <button class="roll-btn" type="button" data-testid="feature-use" @click="onUseFeature(detailFeature)">{{ featureButtonLabel(detailFeature) }}</button>
        </div>
      </div>
    </div>

    <!-- The card: a sheet that slides up over the map (bottom), or the foot of the column (side) -->
    <div v-if="detailPower && !collapsed" :ref="sheetRef" class="power-detail" data-testid="power-detail">
      <template v-for="p in [detailPower]" :key="p.id">
        <div class="detail-content">
          <div class="detail-header">
            <span class="detail-name">{{ p.name }}</span>
            <span class="detail-usage" :class="usageClass(p)">{{ usageLabel(p) }}</span>
            <button class="detail-close" type="button" :aria-label="`Put down ${p.name}`" title="Put this power down (Esc, or click it again)" @click="expandedPowerId = null">×</button>
          </div>

          <div v-if="p.displayText" class="detail-display">{{ p.displayText }}</div>

          <div class="detail-meta">
            <span v-if="p.actionType">{{ p.actionType }}</span>
            <span v-if="p.attackType">{{ p.attackType }}</span>
            <span v-for="kw in p.keywords" :key="kw" class="detail-kw">{{ kw }}</span>
          </div>

          <!-- Power fields -->
          <dl class="detail-fields">
            <!-- An effect-first card (8bu0EkOA) prints its Effect above the attack it hands over, as the book does. -->
            <template v-if="p.effectLine && p.followUp">
              <dt>Effect</dt><dd>{{ p.effectLine }}</dd>
            </template>
            <template v-if="p.target">
              <dt>Target</dt><dd>{{ p.target }}</dd>
            </template>
            <template v-if="p.triggerLine">
              <dt>Trigger</dt><dd>{{ p.triggerLine }}</dd>
            </template>
            <template v-if="p.attackLine">
              <dt>Attack</dt><dd>{{ p.attackLine }}</dd>
            </template>
            <template v-if="p.hitLine">
              <dt>Hit</dt><dd>{{ p.hitLine }}</dd>
            </template>
            <template v-if="p.missLine">
              <dt>Miss</dt><dd>{{ p.missLine }}</dd>
            </template>
            <template v-if="p.effectLine && !p.followUp">
              <dt>Effect</dt><dd>{{ p.effectLine }}</dd>
            </template>
            <!-- 0.8.363 (8bu0EkOA): what the card prints under its follow-up attack (a build's rider — Earthstrength). -->
            <template v-for="ln in p.extraLines ?? []" :key="`x-${ln.label}`">
              <dt>{{ ln.label }}</dt><dd>{{ ln.text }}</dd>
            </template>
            <template v-if="p.specialLine">
              <dt>Special</dt><dd>{{ p.specialLine }}</dd>
            </template>
          </dl>

          <!-- Computed rolls -->
          <div v-if="p.computedAttackExpression || p.computedDamageExpression" class="detail-computed">
            <div v-if="p.computedAttackExpression" class="computed-line">
              <span class="computed-label">Attack:</span>
              <span class="computed-expr">{{ p.computedAttackExpression }}</span>
            </div>
            <div v-if="p.computedDamageExpression" class="computed-line">
              <span class="computed-label">Damage:</span>
              <span class="computed-expr">{{ p.computedDamageExpression }}</span>
            </div>
          </div>
          <!-- 0.8.362 (C1KXpVa5): the weapon a Requirement names — carried, or not carried at all. 0.8.369 (zscinBIK): or
               a weapon that meets it through a feature (Versatile Duelist's broadsword for "a light blade"). -->
          <div v-if="p.requiredWeaponNote || p.requiredWeaponName" class="detail-computed">
            <div class="computed-line"><span class="computed-label">Weapon:</span>
              <span class="computed-expr">{{ p.requiredWeaponNote ?? (p.requiredWeaponVia
                ? `${p.requiredWeaponName}, which meets the Requirement through ${p.requiredWeaponVia}`
                : `${p.requiredWeaponName}, the weapon the Requirement names`) }}</span></div>
          </div>

          <div v-if="p.flavor" class="detail-flavor">{{ p.flavor }}</div>

          <!-- 0.8.363 (hjjxujOo): the rune (or other per-use alternative) this use is made with. -->
          <div v-if="riderOpts(p).length" class="rider-choice" role="group" aria-label="Choose one for this use" data-testid="rider-choice">
            <span class="computed-label">Use with:</span>
            <button
              v-for="o in riderOpts(p)" :key="o.feature"
              class="dock-filter" type="button"
              :class="{ active: riderChoiceFor?.(p) === o.feature }"
              :aria-pressed="riderChoiceFor?.(p) === o.feature"
              :title="o.text"
              @click="emit('choose-rider', p, o.feature)"
            >{{ o.feature }}</button>
            <span v-if="!riderChoiceFor?.(p)" class="card-why card-why--info" role="note">Pick one before you use the power.</span>
          </div>

          <!-- Action buttons -->
          <div class="detail-actions">
            <!-- S9 (C1): in a delve ONE button, the engine's verb; the table keeps Target + Roll Attack. -->
            <button
              v-if="buttonLabelFor"
              class="roll-btn"
              type="button"
              :disabled="!buttonLabelFor(p).enabled"
              :title="buttonLabelFor(p).hint"
              @click="onRoll(p)"
            >{{ buttonLabelFor(p).label }}</button>
            <!-- 0.8.353 (T-ATWILL): a greyed verb says why on the card (a phone has no hover title); an augmentable card
                 with an empty pool says it is offered as printed. -->
            <span v-if="buttonLabelFor && buttonLabelFor(p).refusal" class="card-why" role="note">{{ buttonLabelFor(p).refusal }}</span>
            <span v-else-if="buttonLabelFor && buttonLabelFor(p).poolNote" class="card-why card-why--info" role="note">{{ buttonLabelFor(p).poolNote }}</span>
            <button
              v-if="!buttonLabelFor"
              class="roll-btn"
              type="button"
              :disabled="isUsed(p) && p.usage !== 'at-will'"
              title="Aim on the map — the power's own burst, blast, or range template highlights everyone it can hit"
              @click="onTarget(p)"
            ><UiGlyph name="target" /> Target</button>
            <button
              v-if="!buttonLabelFor && zoneHintFor?.(p)"
              class="roll-btn"
              type="button"
              data-testid="bar-place-zone"
              title="Drop this power's zone or aura on the map, named for the power — it tracks duration and sustain in the Zone Manager"
              @click="emit('place-zone', p)"
            ><UiGlyph name="circle-dashed" /> Place {{ zoneHintFor?.(p)?.kind === 'aura' ? 'aura' : 'zone' }}</button>
            <button
              v-if="!buttonLabelFor && p.computedAttackExpression"
              class="roll-btn"
              type="button"
              :disabled="isUsed(p) && p.usage !== 'at-will'"
              @click="onRoll(p)"
            >
              {{ isUsed(p) && p.usage !== 'at-will' ? 'Used' : 'Roll Attack' }}
            </button>
            <button
              class="undo-btn"
              type="button"
              title="Open the full power card"
              @click="onViewCard(p)"
            ><UiGlyph name="wallet-cards" /> Full card</button>
            <button
              v-if="(p.usage === 'encounter' || p.usage === 'daily') && isUsed(p) && !markOf(p)?.engineTracked"
              class="undo-btn"
              type="button"
              @click="emit('toggle-used', p.id)"
            >Undo Used</button>
          </div>
        </div>
      </template>
    </div>
    <!-- The column with nothing picked: a line saying how, never an empty region. -->
    <p v-else-if="isSide && !detailFeature && !detailMove && allPowers.length" class="power-pick-hint">Pick a power or a feature for its card and its roll.</p>
  </div>
</template>

<style scoped>
.power-empty {
  padding: 8px 14px;
  font-size: var(--text-xs);
  color: var(--text-muted, #a2a2a0);
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
}
.power-clear {
  background: none; border: 1px solid var(--border-color, #444); border-radius: var(--border-radius);
  color: var(--text-secondary, #bbb); font-size: var(--text-2xs); padding: 3px 8px; cursor: pointer; min-height: 28px;
}
.power-bar {
  background: var(--bg-card, #1a1d24);
  border-top: 1px solid var(--border-color, #333);
  flex-shrink: 0;
  position: relative;
}

/* Dock handle */
.power-dock {
  display: flex; align-items: center; gap: 6px;
  padding: 2px 8px 0;
  min-height: 30px;
  overflow-x: auto;
  scrollbar-width: none;
}
.power-dock::-webkit-scrollbar { display: none; }
.dock-extra { flex: none; margin-left: auto; color: var(--text-secondary, #bbb); }
.power-bar--collapsed .power-dock { padding-bottom: 2px; }
.dock-toggle {
  display: inline-flex; align-items: center; gap: 6px;
  background: none; border: none; color: var(--text-secondary, #bbb);
  font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;
  padding: 4px 6px; cursor: pointer; min-height: 30px; white-space: nowrap; flex: none;
}
.dock-toggle:hover { color: var(--text-primary, #e8e8e8); }
.dock-chevron { font-size: var(--text-sm); color: var(--text-muted, #888); }
.dock-count {
  font-size: var(--text-3xs); font-weight: 600; text-transform: none; letter-spacing: 0;
  color: var(--text-muted, #888); padding: 1px 6px; border-radius: var(--border-radius-md);
  background: var(--bg-hover, #22252f);
}
.dock-filters { display: flex; gap: 3px; margin-left: auto; flex: none; }
.dock-filter {
  background: none; border: 1px solid var(--border-color, #3a3d47); border-radius: var(--border-radius-lg);
  color: var(--text-muted, #999); font-size: var(--text-2xs); font-weight: 600;
  padding: 3px 8px; cursor: pointer; min-height: 26px; white-space: nowrap;
}
.dock-filter:hover { color: var(--text-primary, #e8e8e8); }
.dock-filter.active { color: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); background: rgba(123,94,167,0.14); }

.power-groups {
  display: flex;
  gap: 2px;
  padding: 2px 8px 6px;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

.power-group { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.group-label {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
  padding: 0 4px; color: var(--text-muted, #888);
  /* 0.8.365 (izyMnKSI): every group's heading is one height, the Basic Actions button included — on a phone
     the button stood taller than AT-WILL's line and its cards sat lower than the others'. */
  display: flex; align-items: center; height: 20px; box-sizing: border-box; line-height: 1; white-space: nowrap;
}
.group-label--atwill { color: var(--accent-green); }
.group-label--encounter { color: var(--accent-red); }
.group-label--daily { color: var(--power-daily); }
.group-label--utility { color: var(--accent-blue); }
/* 0.8.363 (mKZD36FJ): the Basic Actions heading is its own open/close button. */
.group-toggle {
  display: inline-flex; align-items: center; gap: 3px;
  background: none; border: none; cursor: pointer; text-align: left;
  font-family: inherit; min-height: 0; margin: 0; align-self: flex-start;
}
.group-toggle:hover { color: var(--text-primary, #e8e8e8); }
.group-toggle:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: var(--border-radius-sm); }
.group-count { font-weight: 600; opacity: 0.8; }

.group-cards { display: flex; gap: 3px; flex-wrap: wrap; }

.power-card {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: var(--border-radius);
  border: 1px solid var(--border-color, #444);
  background: var(--bg-hover, #22252f);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  min-height: 32px;
  transition: background 0.12s, border-color 0.12s;
}
.power-card:hover { background: var(--bg-active, #333); }
.power-card--expanded { border-color: var(--accent, #7b5ea7); background: rgba(123,94,167,0.12); }

.pw--atwill { border-left: 3px solid var(--accent-green); }
.pw--encounter { border-left: 3px solid var(--accent-red); }
.pw--daily { border-left: 3px solid var(--power-daily); }
.pw--utility { border-left: 3px solid var(--accent-blue); }

.power-card--used { opacity: 0.4; }
.power-card--used .pc-name { text-decoration: line-through; }
/* 0.8.363 (rA5d7pgd): a card folded under the power that makes it usable, and the toggle that shows it. */
.power-card--child { border-style: dashed; border-left-style: solid; }
.power-card--inactive { opacity: 0.6; }
.group-label--feature { color: var(--accent-gold, #c9a227); }
.feature-card { border-left: 3px solid var(--accent-gold, #c9a227); border-style: dotted; border-left-style: solid; }
.detail-usage--feature { color: var(--accent-gold, #c9a227); }
.rider-choice { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 6px 0; }
.power-fold {
  display: inline-flex; align-items: center; gap: 1px;
  padding: 2px 5px; min-height: 32px;
  border-radius: var(--border-radius);
  border: 1px dashed var(--border-color, #444);
  background: transparent;
  color: var(--text-secondary, #b8b8b8);
  font-size: var(--text-2xs); font-weight: 700;
  cursor: pointer;
}
.power-fold:hover, .power-fold[aria-expanded="true"] { background: var(--bg-hover, #22252f); color: var(--text-primary, #e8e8e8); }

.pc-icon { font-size: var(--text-sm); }
.pc-name { overflow: hidden; text-overflow: ellipsis; }
.pc-left {
  margin-left: auto;
  font-size: var(--text-2xs);
  opacity: 0.75;
  white-space: nowrap;
}
.pc-used {
  font-size: var(--text-3xs); font-weight: 800; text-transform: uppercase; padding: 0 3px;
  border-radius: 2px; background: rgba(200,50,50,0.2); color: var(--accent-red);
}

/* Expanded detail panel */
.power-detail {
  position: absolute;
  bottom: 100%;
  left: 0; right: 0;
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-bottom: none;
  border-radius: 8px 8px 0 0;
  max-height: 50vh;
  overflow-y: auto;
  box-shadow: 0 -4px 16px rgba(0,0,0,0.4);
  /* (2026-09-12): the delve's hero card (EngineActorPanel, z-index 40) sat over this sheet and had
     to be dragged aside every time; the sheet is the thing you just asked for, so it stacks above the card
     and below the turn prompts (50). */
  z-index: 45;
}

.detail-content { padding: 12px 14px; }

.detail-header {
  display: flex; align-items: center; gap: 8px; margin-bottom: 6px;
}
.detail-name { font-weight: 700; font-size: var(--text-lg); flex: 1; }
.detail-usage {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; padding: 1px 6px; border-radius: var(--border-radius-sm);
  border: 1px solid;
}
.detail-usage.pw--atwill { color: var(--accent-green); border-color: rgba(91,189,114,0.3); }
.detail-usage.pw--encounter { color: var(--accent-red); border-color: rgba(200,50,50,0.3); }
.detail-usage.pw--daily { color: var(--power-daily); border-color: var(--border-color); }
.detail-usage.pw--utility { color: var(--accent-blue); border-color: rgba(91,141,217,0.3); }
.detail-close { background: none; border: none; color: var(--text-muted, #888); font-size: var(--text-lg2); cursor: pointer; padding: 0 8px; min-height: 32px; }

.detail-display { font-size: var(--text-xs); color: var(--text-muted, #888); font-style: italic; margin-bottom: 6px; }

.detail-meta { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
.detail-meta > span {
  font-size: var(--text-3xs); padding: 1px 5px; border-radius: var(--border-radius-sm);
  background: var(--bg-hover, #2a2d35); color: var(--text-secondary, #bbb);
}
.detail-kw { background: rgba(91,141,217,0.1) !important; color: var(--accent-blue) !important; }

.detail-fields { margin: 0 0 8px; padding: 0; display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; }
.detail-fields dt { font-size: var(--text-2xs); font-weight: 700; color: var(--text-muted, #888); text-transform: uppercase; }
.detail-fields dd { margin: 0; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); line-height: 1.4; }

.detail-computed {
  padding: 6px 8px; background: rgba(123,94,167,0.08); border: 1px solid rgba(123,94,167,0.2);
  border-radius: var(--border-radius); margin-bottom: 8px;
}
.computed-line { display: flex; gap: 6px; align-items: baseline; }
.computed-label { font-size: var(--text-2xs); font-weight: 700; color: var(--accent, #7b5ea7); }
.computed-expr { font-size: var(--text-base); font-weight: 600; color: var(--text-primary, #e8e8e8); font-family: monospace; }

.detail-flavor { font-size: var(--text-xs); color: var(--text-muted, #888); font-style: italic; margin-bottom: 8px; }

.detail-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.card-why { flex-basis: 100%; font-size: var(--text-xs); color: var(--accent-amber); }
.card-why--info { color: var(--text-muted, #a9a3b8); }
.roll-btn {
  flex: 1 1 140px; padding: 8px; border: none; border-radius: var(--border-radius);
  background: var(--accent, #7b5ea7); color: #fff; font-size: var(--text-base); font-weight: 700;
  cursor: pointer; min-height: 44px;
}
.roll-btn:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.roll-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.undo-btn {
  padding: 8px 12px; border: 1px solid var(--border-color, #444); border-radius: var(--border-radius);
  background: none; color: var(--text-muted, #888); font-size: var(--text-xs); cursor: pointer; min-height: 44px;
}
.undo-btn:hover { color: var(--text-primary, #e8e8e8); background: var(--bg-hover, #2a2d35); }

/* ── Side column (desktop; 47U38IGSYpRuvmkmXK2J) ───────────────────────
   0.8.363: the Powers panel of the left rail (CharacterDrawer), which docks beside the map — so the canvas, the hero
   card and the targeting controls give up the width instead of sitting under it, and take it back when the panel
   closes. The column fills the panel (its width is the panel's, which scales down on a tablet); the chips stack, the
   column scrolls, and the card is printed at its foot. */
.power-bar--side {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  border-top: none;
}
.dock-count--side { margin-right: auto; }
.power-pick-hint { flex: none; margin: 0; padding: 10px 12px; border-top: 1px solid var(--border-color, #333); font-size: var(--text-xs); color: var(--text-muted, #888); }
.power-bar--side .power-dock {
  flex-wrap: wrap;
  overflow: visible;
  padding: 4px 8px;
  border-bottom: 1px solid var(--border-color, #2b2e36);
}
/* The action-type filters sit at the TOP of the column, on their own row. */
.power-bar--side .dock-filters { margin-left: 0; flex-basis: 100%; flex-wrap: wrap; padding-bottom: 2px; }
.power-bar--side .power-groups {
  flex: 1 1 auto;
  flex-direction: column;
  flex-wrap: nowrap;
  min-height: 0;
  gap: 8px;
  padding: 6px 8px 8px;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: thin;
}
.power-bar--side .group-cards { flex-direction: column; flex-wrap: nowrap; gap: 4px; }
.power-bar--side .power-card {
  width: 100%;
  min-height: 34px;
  white-space: normal;
  text-align: left;
  align-items: flex-start;
}
.power-bar--side .pc-name { white-space: normal; overflow: visible; text-overflow: clip; }
.power-bar--side .power-detail {
  position: static;
  flex: 0 0 auto;
  max-height: 46%;
  border: none;
  border-top: 1px solid var(--border-color, #333);
  border-radius: 0;
  box-shadow: none;
  overflow-y: auto;
  scrollbar-width: thin;
}
/* A long card scrolls inside its region; its buttons stay on the floor of it, never below the fold. */
.power-bar--side .detail-actions {
  position: sticky;
  bottom: -12px;
  background: var(--bg-card, #1e2228);
  padding: 8px 0 12px;
  margin-bottom: -12px;
}

/* Phone (any orientation): one swipeable strip, thumb-sized chips */
@media (max-width: 767px) {
  .power-groups { flex-wrap: nowrap; }
  .power-group { flex-shrink: 0; }
  .group-cards { flex-wrap: nowrap; }
  .power-card { min-height: 44px; padding: 6px 10px; font-size: var(--text-sm); }
  .dock-toggle, .dock-filter { min-height: 32px; }
  .power-detail { max-height: 60vh; }
}
/* Short viewports (a phone held sideways): the detail sheet may not eat the whole map */
@media (max-height: 480px) {
  .power-detail { max-height: 72vh; }
  .power-groups { padding-bottom: 3px; }
}
</style>
