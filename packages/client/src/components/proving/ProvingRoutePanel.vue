<script setup lang="ts">
/**
 * 0.8.349 (U-ROUTE): the drawn route's panel — what the route the seat is drawing costs and which steps provoke (the
 * engine's own answer, `drawnRoute.ts` `routeBanner`), with Go, take back the last square, and cancel. It docks just
 * above the bottom bar where the drag readout sits; the map's squares carry the same rings (`renderPathPreview`).
 * 0.8.351 (O-ROUTE-UX): it moves to the top edge when the route's squares sit under it, folds to a one-line strip while
 * a finger is held on the map, and names who threatens the red squares.
 */
import { computed } from 'vue';
import type { RouteBanner } from './drawnRoute';

const props = defineProps<{
  banner: RouteBanner;
  busy?: boolean;
  /** 0.8.351 (O-ROUTE-UX): who threatens the red squares on the map ("Threatened by Orc, Goblin"), or null. */
  threat?: string | null;
  /** 0.8.351 (O-ROUTE-UX): 'top' when the route's squares sit where the panel would (VttPage's `pickRoutePanelDock`). */
  dock?: 'bottom' | 'top';
  /** Page pixels from the top for the top dock (under the room card). */
  top?: number;
  /** Page pixels from the foot for the bottom dock (above the map's bottom edge / the phone's hero strip); unset = CSS. */
  bottom?: number | null;
  /** The map's middle, page pixels (the panel centres on it); unset = the viewport's middle. */
  centerX?: number | null;
  /** A finger is held on the map: the panel is a one-line strip until it lifts. */
  collapsed?: boolean;
}>();
const emit = defineEmits<{ (e: 'go'): void; (e: 'undo'): void; (e: 'cancel'): void }>();
/** 0.8.353 (O-FLOW-UX2): the "Red squares" lead only when some square is red (a shift that provokes from nobody, or every
 *  threatening foe already spent along the route, leaves none). */
const threatRed = computed(() => /^Threatened by /.test(props.threat ?? ''));
</script>

<template>
  <div
    class="prp" :class="{ 'prp--top': props.dock === 'top', 'prp--strip': props.collapsed }"
    :style="{
      ...(props.dock === 'top' ? { top: `${props.top ?? 56}px`, bottom: 'auto' } : props.bottom != null ? { bottom: `${props.bottom}px` } : {}),
      ...(props.centerX != null ? { left: `${props.centerX}px` } : {}),
    }"
    role="region" aria-label="Draw route" data-testid="route-panel" :data-dock="props.dock ?? 'bottom'"
  >
    <div class="prp-title">{{ banner.title }}<span v-if="props.collapsed" class="prp-strip-sub"> · {{ banner.sub }}</span></div>
    <template v-if="!props.collapsed">
    <div class="prp-sub">{{ banner.sub }}</div>
    <div v-if="props.threat" class="prp-threat" data-testid="route-threat">{{ threatRed ? 'Red squares: leaving one provokes. ' : '' }}{{ props.threat }}.</div>
    <ul v-if="banner.provokes.length" class="prp-provokes">
      <li v-for="p in banner.provokes" :key="p.step" class="prp-provoke" data-testid="route-provoke"><UiGlyph name="triangle-alert" /> {{ p.text }}</li>
    </ul>
    <div v-if="banner.problem" class="prp-problem">{{ banner.problem }}</div>
    <div v-else-if="banner.pending && banner.painted.length" class="prp-dim">Asking the table's engine about this route…</div>
    <div class="prp-actions">
      <button v-if="banner.painted.length" type="button" class="prp-btn prp-btn--go" :disabled="!banner.canGo || busy" data-testid="route-go" @click="emit('go')">{{ banner.goLabel }}</button>
      <button v-if="banner.painted.length" type="button" class="prp-btn" :disabled="busy" @click="emit('undo')">Take back a square</button>
      <button type="button" class="prp-btn" :disabled="busy" @click="emit('cancel')">Cancel</button>
    </div>
    </template>
  </div>
</template>

<style scoped>
.prp {
  position: fixed;
  left: 50%;
  bottom: 96px;
  transform: translateX(-50%);
  z-index: 90;
  width: min(460px, calc(100vw - 32px));
  padding: 8px 12px;
  border-radius: var(--border-radius-md);
  background: rgba(16, 18, 24, 0.94);
  border: 1px solid rgba(143, 199, 255, 0.45);
  color: #e8e6df;
  font-size: var(--text-xs);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
}
.prp-title { font-weight: 700; font-size: var(--text-sm); }
.prp-sub { margin-top: 2px; opacity: 0.85; }
.prp-provokes { list-style: none; margin: 6px 0 0; padding: 0; }
.prp-provoke { color: #ffd257; margin-top: 2px; }
.prp-problem { margin-top: 6px; color: #f0b3a6; }
/* 0.8.351 (O-ROUTE-UX): the red squares' line; the top dock (away from the route); the strip while a finger is down. */
.prp-threat { margin-top: 4px; color: #f0a0a0; }
.prp--strip { padding: 4px 10px; opacity: 0.8; pointer-events: none; }
.prp--strip .prp-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: var(--text-xs); }
.prp-strip-sub { font-weight: 400; opacity: 0.8; }
.prp-dim { margin-top: 6px; opacity: 0.7; font-style: italic; }
.prp-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.prp-btn {
  min-height: 32px;
  padding: 4px 10px;
  border-radius: var(--border-radius);
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.prp-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.prp-btn--go { border-color: rgba(143, 199, 255, 0.7); background: rgba(80, 140, 220, 0.3); font-weight: 600; }
@media (max-width: 767px) {
  .prp { bottom: 168px; }
}
</style>
