<script setup lang="ts">
/**
 * Admin sparkline with hover readout — pure SVG, no chart lib (CSP-safe).
 * Hover/touch shows a marker dot + "label — value" tooltip for the nearest
 * data point.
 */
import { ref, computed } from 'vue';

const props = defineProps<{
  points: Array<{ label: string; value: number }>;
  color?: string;
  small?: boolean;
}>();

const hoverIndex = ref<number | null>(null);
const wrap = ref<HTMLElement | null>(null);

const max = computed(() => Math.max(...props.points.map(p => p.value), 1));

/** x% for point i in the 0-100 viewBox. */
const xAt = (i: number) => props.points.length < 2 ? 50 : (i / (props.points.length - 1)) * 100;
/** y in the 36-high viewBox (30px of amplitude + padding). */
const yAt = (i: number) => 34 - (props.points[i].value / max.value) * 30;

const polyPoints = computed(() => {
  if (props.points.length < 2) return '';
  return props.points.map((_, i) => `${xAt(i).toFixed(2)},${yAt(i).toFixed(2)}`).join(' ');
});

function onMove(e: MouseEvent | TouchEvent) {
  const el = wrap.value;
  if (!el || props.points.length < 2) return;
  const rect = el.getBoundingClientRect();
  const clientX = 'touches' in e ? e.touches[0]?.clientX ?? 0 : e.clientX;
  const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  hoverIndex.value = Math.round(frac * (props.points.length - 1));
}
function onLeave() { hoverIndex.value = null; }

const hovered = computed(() =>
  hoverIndex.value !== null ? props.points[hoverIndex.value] : null);

/** Tooltip anchor %, clamped so it doesn't overflow the edges. */
const tipStyle = computed(() => {
  if (hoverIndex.value === null) return {};
  const pct = xAt(hoverIndex.value);
  const translate = pct < 12 ? '0' : pct > 88 ? '-100%' : '-50%';
  return { left: `${pct}%`, transform: `translateX(${translate})` };
});
</script>

<template>
  <div
    ref="wrap"
    class="spark-wrap"
    :class="{ 'spark-wrap--small': small }"
    @mousemove="onMove"
    @mouseleave="onLeave"
    @touchmove.passive="onMove"
    @touchend="onLeave"
  >
    <svg class="spark-svg" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
      <polyline
        :points="polyPoints"
        fill="none"
        :stroke="color || 'var(--accent-gold, #c9a227)'"
        stroke-width="1.2"
        vector-effect="non-scaling-stroke"
      />
      <template v-if="hoverIndex !== null">
        <line
          :x1="xAt(hoverIndex)" y1="0" :x2="xAt(hoverIndex)" y2="36"
          stroke="var(--border-primary, #444)" stroke-width="1" vector-effect="non-scaling-stroke"
        />
        <circle
          :cx="xAt(hoverIndex)" :cy="yAt(hoverIndex)" r="2.4"
          :fill="color || 'var(--accent-gold, #c9a227)'"
        />
      </template>
    </svg>
    <div v-if="hovered" class="spark-tip" :style="tipStyle">
      {{ hovered.label }} — <b>{{ hovered.value.toLocaleString() }}</b>
    </div>
  </div>
</template>

<style scoped>
.spark-wrap {
  position: relative;
  width: 100%;
  height: 90px;
  padding: var(--space-2) var(--space-3) var(--space-3);
  box-sizing: border-box;
  cursor: crosshair;
}
.spark-wrap--small { height: 52px; padding: var(--space-1) 0; }
.spark-svg { display: block; width: 100%; height: 100%; overflow: visible; }
.spark-tip {
  position: absolute;
  top: -6px;
  padding: 2px var(--space-2);
  background: var(--bg-primary, #1a1a1c);
  border: 1px solid var(--border-primary, #444);
  border-radius: var(--border-radius);
  font-size: var(--text-xs);
  color: var(--text-secondary);
  white-space: nowrap;
  pointer-events: none;
  z-index: 2;
}
.spark-tip b { color: var(--text-primary); }
</style>
