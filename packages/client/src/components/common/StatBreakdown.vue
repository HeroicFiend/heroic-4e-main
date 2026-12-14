<script lang="ts">
// Module-scoped: only ONE breakdown open across every instance. Per-instance
// state left two panels open at once in the collection menu (0.8.171 sweep),
// and a sheet has forty of these.
let closeOpenBreakdown: (() => void) | null = null;
let nextPanelId = 0;
</script>

<script setup lang="ts">
/**
 * "Why is this number what it is?" — wrap any computed value and the reader
 * can hover (desktop) or tap (touch) to see the math with named sources:
 * `AC 18 = 10 base + 4 armor (Chainmail) + 2 feat (Armor Specialization)`.
 *
 * A Discord warlock asked whether their Curse damage was in their VTT damage
 * rolls because nothing on screen said. The point of this component is that
 * the answer arrives before the bug report.
 *
 * One component, one term model (@heroic4e/shared/rules/statBreakdown.js).
 * It renders what an adapter hands it and never computes: a `data` with no
 * terms says "no breakdown available" rather than inventing one.
 */
import { ref, computed, onBeforeUnmount, nextTick } from 'vue';
import { useMediaQuery } from '@vueuse/core';
import {
  isEmpty, signed, termBadge, termLabel,
  type StatBreakdownData, type BonusTerm,
} from '@heroic4e/shared/rules/statBreakdown.js';

const props = withDefaults(defineProps<{
  /** The decomposition to show. Null or term-less renders the honest blank.
   *  Pass a FUNCTION to resolve it when the panel opens instead of on every
   *  render — a sheet carries four defence pools and twenty-five skill rows,
   *  and almost none of them are ever opened. */
  data: StatBreakdownData | (() => StatBreakdownData | null) | null | undefined;
  /** What the number is — "AC", "Acrobatics", "Attack". Names the panel. */
  label: string;
  /** Fill the parent box (stat tiles, defence boxes) instead of sitting
   *  inline in a line of text. Keeps the number's own layout unchanged. */
  block?: boolean;
  /** Suppress the dotted underline where the surface already signals
   *  tappability (a whole stat box with its own affordance). */
  bare?: boolean;
}>(), { block: false, bare: false });

const open = ref(false);
/** Hover opens; a click PINS, so the panel survives the pointer leaving and
 *  the reader can select a source name out of it. Without this a desktop
 *  click landed on an already-hovered-open panel and just closed it again. */
const pinned = ref(false);
const triggerEl = ref<HTMLElement | null>(null);
const panelEl = ref<HTMLElement | null>(null);
const panelPos = ref({ top: 0, left: 0, maxHeight: 320 });
const panelId = `statbd-${nextPanelId++}`;

// Desktop hover vs touch tap: a coarse pointer never fires mouseenter
// meaningfully, and a title attribute is invisible there — which is exactly
// why the old tooltips failed on phones.
const canHover = useMediaQuery('(hover: hover) and (pointer: fine)');

/** A lazy provider is called on each open, so a stale panel is impossible —
 *  re-opening after the character changes re-reads the producer. */
const lazyResolved = ref<StatBreakdownData | null>(null);
const isLazy = computed(() => typeof props.data === 'function');
const current = computed<StatBreakdownData | null>(() =>
  isLazy.value ? lazyResolved.value : ((props.data as StatBreakdownData | null | undefined) ?? null));

// Before a lazy panel has ever opened there is nothing to judge, and a
// provider is only wired where there IS something to show — so the trigger
// keeps its affordance rather than flickering into the "empty" styling.
const empty = computed(() => (isLazy.value && lazyResolved.value === null) ? false : isEmpty(current.value));
const terms = computed<BonusTerm[]>(() => current.value?.terms ?? []);
const suppressed = computed<BonusTerm[]>(() => current.value?.suppressed ?? []);

const PANEL_WIDTH = 260;

/** Anchor the panel under the number, flipping above when the space below is
 *  tighter, and clamp to the viewport — a skill row near the fold otherwise
 *  opened a panel with its terms off-screen. */
function place(): void {
  const r = triggerEl.value?.getBoundingClientRect();
  if (!r) return;
  const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - PANEL_WIDTH - 8));
  const spaceBelow = window.innerHeight - r.bottom - 12;
  const spaceAbove = r.top - 12;
  const wantBelow = spaceBelow >= 180 || spaceBelow >= spaceAbove;
  const maxHeight = Math.max(120, Math.min(320, wantBelow ? spaceBelow : spaceAbove));
  const top = wantBelow
    ? Math.min(r.bottom + 6, window.innerHeight - maxHeight - 8)
    : Math.max(8, r.top - maxHeight - 6);
  panelPos.value = { top, left, maxHeight };
}

function onDocPointerDown(e: PointerEvent): void {
  const t = e.target as Node;
  if (panelEl.value?.contains(t) || triggerEl.value?.contains(t)) return;
  close();
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') { close(); triggerEl.value?.focus(); }
}

/** The panel is teleported to the end of the body, so Tab from the trigger
 *  walks the rest of the page instead of entering it — which put the power
 *  card's attack-ability lock out of keyboard reach. On a keyboard open, move
 *  into the panel; its first control, or the panel itself. */
function focusPanel(): void {
  const el = panelEl.value;
  if (!el) return;
  const first = el.querySelector<HTMLElement>(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  (first ?? el).focus();
}

function doOpen(moveFocus = false): void {
  if (open.value) return;
  if (isLazy.value) lazyResolved.value = (props.data as () => StatBreakdownData | null)();
  closeOpenBreakdown?.();
  open.value = true;
  closeOpenBreakdown = close;
  void nextTick(() => { place(); if (moveFocus) focusPanel(); });
  window.addEventListener('keydown', onKeydown);
  document.addEventListener('pointerdown', onDocPointerDown);
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
}

/** `restoreFocus` is false only when focus is already on its way somewhere
 *  else (tabbing out of the panel) — pulling it back would fight the Tab. */
function close(restoreFocus = true): void {
  if (!open.value) return;
  // Only hand focus back if we took it. A hover-opened panel never did, and
  // yanking the caret out of whatever the reader was doing would be rude.
  const heldFocus = !!panelEl.value?.contains(document.activeElement);
  open.value = false;
  pinned.value = false;
  if (closeOpenBreakdown === close) closeOpenBreakdown = null;
  window.removeEventListener('keydown', onKeydown);
  document.removeEventListener('pointerdown', onDocPointerDown);
  window.removeEventListener('scroll', place, true);
  window.removeEventListener('resize', place);
  if (restoreFocus && heldFocus) void nextTick(() => triggerEl.value?.focus());
}

/** Tabbing past the panel's last control closes it, without dragging focus
 *  back to the trigger the reader just left. */
function onPanelFocusOut(e: FocusEvent): void {
  const next = e.relatedTarget as Node | null;
  if (!next) return;
  if (panelEl.value?.contains(next) || triggerEl.value?.contains(next)) return;
  close(false);
}

/** Enter and Space arrive here as a native button click, which is the whole
 *  keyboard story — an @focus that opened the panel made the very next Enter
 *  close it again (caught in the harness screenshots). */
function toggle(e: MouseEvent): void {
  if (pinned.value) { close(); return; }
  // A click synthesised by Enter or Space carries detail 0; a real pointer
  // click carries 1+. Only the keyboard opener should move focus.
  doOpen(e.detail === 0);
  pinned.value = true;
}

// Hover on a fine pointer only. A short close delay lets the pointer travel
// from the number to the panel without the panel vanishing underneath it.
let hoverTimer: ReturnType<typeof setTimeout> | null = null;
function clearHoverTimer(): void { if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; } }
function onEnter(): void {
  if (!canHover.value) return;
  clearHoverTimer();
  doOpen();
}
function onLeave(): void {
  if (!canHover.value || pinned.value) return;
  clearHoverTimer();
  hoverTimer = setTimeout(close, 180);
}

// A stale teleported panel must not outlive its row.
onBeforeUnmount(() => { clearHoverTimer(); close(); });

/** The value column: dice terms print their expression, everything else a
 *  signed number. */
function head(t: BonusTerm): string {
  return t.dice ? t.dice : signed(t.value);
}
</script>

<template>
  <span class="sb">
    <button
      ref="triggerEl"
      type="button"
      class="sb-trigger"
      :class="{ 'sb-trigger--block': block, 'sb-trigger--bare': bare || empty, 'sb-trigger--empty': empty }"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-controls="open ? panelId : undefined"
      :aria-label="`${label} — show where this number comes from`"
      @click.stop="toggle"
      @pointerdown.stop
      @mouseenter="onEnter"
      @mouseleave="onLeave"
    ><slot /></button>

    <Teleport to="body">
      <div
        v-if="open"
        :id="panelId"
        ref="panelEl"
        class="sb-panel"
        role="dialog"
        tabindex="-1"
        :aria-label="`${label} breakdown`"
        :style="{ top: `${panelPos.top}px`, left: `${panelPos.left}px`, maxHeight: `${panelPos.maxHeight}px` }"
        @pointerdown.stop
        @mouseenter="clearHoverTimer"
        @mouseleave="onLeave"
        @focusout="onPanelFocusOut"
      >
        <div class="sb-head">
          <span class="sb-head-label">{{ label }}</span>
          <span v-if="current && current.total !== ''" class="sb-head-total">{{ current.total }}</span>
        </div>

        <!-- A caption with no terms is a producer that publishes prose but
             not rows (an older card's workup title) — show the prose rather
             than claiming nothing is known. -->
        <p v-if="empty && !current?.caption" class="sb-blank">
          No breakdown available — this number does not carry its sources yet.
        </p>

        <template v-else>
          <div v-for="(t, i) in terms" :key="`a${i}`" class="sb-row">
            <span class="sb-val" :class="{ 'sb-val--dice': !!t.dice, 'sb-val--neg': !t.dice && t.value < 0 }">{{ head(t) }}</span>
            <span class="sb-label">
              {{ termLabel(t) }}
              <span v-if="t.source && t.source !== t.label" class="sb-src">({{ t.source }})</span>
              <span v-if="t.note" class="sb-note">{{ t.note }}</span>
            </span>
            <span v-if="termBadge(t)" class="sb-badge">{{ termBadge(t) }}</span>
          </div>

          <div v-for="(t, i) in suppressed" :key="`s${i}`" class="sb-row sb-row--off">
            <span class="sb-val">{{ head(t) }}</span>
            <span class="sb-label">
              {{ termLabel(t) }}
              <span v-if="t.source && t.source !== t.label" class="sb-src">({{ t.source }})</span>
              <span class="sb-note">{{ t.note ?? 'does not stack' }}</span>
            </span>
            <span v-if="termBadge(t)" class="sb-badge">{{ termBadge(t) }}</span>
          </div>

          <div v-if="current && current.total !== ''" class="sb-row sb-row--total">
            <span class="sb-val">{{ current.total }}</span>
            <span class="sb-label">Total</span>
          </div>
        </template>

        <p v-if="current?.caption" class="sb-caption">{{ current.caption }}</p>

        <!-- Controls that belong with the math (a power card's attack-ability
             lock) ride in the panel instead of a second pop of their own. -->
        <slot name="extra" />
      </div>
    </Teleport>
  </span>
</template>

<style scoped>
/* The wrapper must not exist as far as layout is concerned — these sit
   inside grids, flex rows and stat tiles that were laid out without it. */
.sb { display: contents; }

.sb-trigger {
  font: inherit;
  font-family: inherit;
  color: inherit;
  background: none;
  border: 0;
  padding: 0;
  margin: 0;
  text-align: inherit;
  cursor: help;
  display: inline-flex;
  align-items: baseline;
  gap: 2px;
  /* The repo's established "hover or tap for the workup" affordance. */
  text-decoration: underline dotted var(--text-muted);
  text-underline-offset: 3px;
}
/* Fills a stat tile / defence box: the box keeps its own look, the button
   just becomes the thing you press. */
.sb-trigger--block {
  display: flex;
  flex-direction: column;
  align-items: inherit;
  justify-content: inherit;
  gap: inherit;
  width: 100%;
  height: 100%;
  text-decoration: none;
}
.sb-trigger--bare { text-decoration: none; }
.sb-trigger--empty { cursor: default; }
.sb-trigger:hover:not(.sb-trigger--empty),
.sb-trigger[aria-expanded="true"] { text-decoration-color: var(--accent-gold); }
.sb-trigger:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: var(--border-radius-sm); }

@media (pointer: coarse) {
  /* WCAG 2.5.8 — a number in a skill row is a small target otherwise. */
  .sb-trigger { min-height: var(--touch-target-sm); align-items: center; }
  .sb-trigger--block { min-height: var(--touch-target); }
}

.sb-panel:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.sb-panel {
  position: fixed;
  z-index: 1300;
  width: 260px;
  overflow-y: auto;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  box-shadow: var(--shadow-md);
  padding: var(--space-2);
  font-size: var(--text-xs);
  color: var(--text-secondary);
  text-align: left;
}

.sb-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: var(--space-2);
  padding-bottom: 3px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border-subtle);
}
.sb-head-label { font-weight: 700; color: var(--text-primary); }
.sb-head-total { font-weight: 700; color: var(--accent-gold); font-variant-numeric: tabular-nums; }

.sb-row {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  padding: 2px 0;
}
.sb-val {
  flex: 0 0 auto;
  min-width: 2.4em;
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: var(--text-primary);
}
.sb-val--dice { color: var(--accent-gold); }
.sb-val--neg { color: var(--text-secondary); }
.sb-label { flex: 1 1 auto; min-width: 0; }
.sb-src { color: var(--text-muted); }
.sb-note { display: block; color: var(--text-muted); font-style: italic; }
.sb-badge {
  flex: 0 0 auto;
  font-size: 0.85em;
  color: var(--text-muted);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  padding: 0 4px;
  white-space: nowrap;
}

.sb-row--off { opacity: 0.55; }
.sb-row--off .sb-val { text-decoration: line-through; }

.sb-row--total {
  border-top: 1px dashed var(--border-subtle);
  margin-top: 4px;
  padding-top: 4px;
  font-weight: 700;
  color: var(--text-primary);
}
.sb-row--total .sb-val { color: var(--accent-gold); }

.sb-blank { margin: 4px 0; color: var(--text-muted); font-style: italic; }
.sb-caption {
  margin: 6px 0 0;
  padding-top: 4px;
  border-top: 1px solid var(--border-subtle);
  color: var(--text-muted);
}
</style>
