<script setup lang="ts">
/**
 * lane V (Discord): line an imported picture up with the grid by marking one of its squares
 * (utils/gridAlign.ts). Drag on the picture from one corner of a square to the opposite corner; the gold grid redraws
 * from that square at once. The arrows nudge the lines a pixel at a time, − / + change the square's size, and the zoom
 * shows the picture larger for a precise mark. No counting, and the picture's grid need not start at its corner.
 */
import { ref, computed, watch } from 'vue';
import { squareFromCorners, lineOffset, MIN_SQUARE_PX, type ImageGrid, type Pt } from '../../utils/gridAlign.js';

const props = defineProps<{
  imageUrl: string;
  imgW: number;
  imgH: number;
  /** The grid to start from (the count-based guess). */
  initial: ImageGrid;
}>();
const emit = defineEmits<{ (e: 'update', g: ImageGrid): void }>();

const grid = ref<ImageGrid>({ ...props.initial });
const marked = ref(false);
watch(() => props.initial, (g) => { if (!marked.value) grid.value = { ...g }; });
watch(grid, (g) => emit('update', { ...g }), { deep: true });

const zoom = ref(1);
const svgEl = ref<SVGSVGElement>();
const drag = ref<{ a: Pt; b: Pt; pointerId: number } | null>(null);

function toImage(e: PointerEvent): Pt {
  const r = svgEl.value!.getBoundingClientRect();
  return {
    x: Math.min(props.imgW, Math.max(0, ((e.clientX - r.left) / r.width) * props.imgW)),
    y: Math.min(props.imgH, Math.max(0, ((e.clientY - r.top) / r.height) * props.imgH)),
  };
}
function onDown(e: PointerEvent): void {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const p = toImage(e);
  try { svgEl.value?.setPointerCapture(e.pointerId); } catch { /* inactive pointer */ }
  drag.value = { a: p, b: p, pointerId: e.pointerId };
  e.preventDefault();
}
function onMove(e: PointerEvent): void {
  if (!drag.value || e.pointerId !== drag.value.pointerId) return;
  drag.value = { ...drag.value, b: toImage(e) };
}
function onUp(e: PointerEvent): void {
  const d = drag.value;
  if (!d || e.pointerId !== d.pointerId) return;
  drag.value = null;
  const sq = squareFromCorners(d.a, toImage(e));
  if (sq) { grid.value = sq; marked.value = true; }
}

const markRect = computed(() => {
  const d = drag.value;
  if (!d) return null;
  return { x: Math.min(d.a.x, d.b.x), y: Math.min(d.a.y, d.b.y), w: Math.abs(d.b.x - d.a.x), h: Math.abs(d.b.y - d.a.y) };
});
const patternX = computed(() => lineOffset(grid.value.offX, grid.value.size));
const patternY = computed(() => lineOffset(grid.value.offY, grid.value.size));

/** One step of a nudge, in the picture's pixels: about one screen pixel at the current preview size. */
const step = computed(() => Math.max(0.25, props.imgW / 800 / zoom.value));
function nudge(dx: number, dy: number): void {
  grid.value = { ...grid.value, offX: grid.value.offX + dx * step.value, offY: grid.value.offY + dy * step.value };
  marked.value = true;
}
function resize(d: number): void {
  const size = Math.max(MIN_SQUARE_PX, grid.value.size + d * step.value / 2);
  // Grow / shrink about the marked square's corner so the lines near it stay put.
  grid.value = { ...grid.value, size };
  marked.value = true;
}
</script>

<template>
  <div class="ga" data-testid="grid-align">
    <div class="ga-scroll" :class="{ 'ga-scroll--zoomed': zoom > 1 }">
      <div class="ga-frame" :style="{ width: `${zoom * 100}%` }">
        <img :src="imageUrl" alt="" class="ga-img" draggable="false" />
        <svg
          ref="svgEl"
          class="ga-svg"
          :viewBox="`0 0 ${imgW} ${imgH}`"
          preserveAspectRatio="none"
          @pointerdown="onDown"
          @pointermove="onMove"
          @pointerup="onUp"
          @pointercancel="drag = null"
        >
          <defs>
            <pattern id="ga-grid" patternUnits="userSpaceOnUse" :x="patternX" :y="patternY" :width="grid.size" :height="grid.size">
              <path :d="`M ${grid.size} 0 L 0 0 0 ${grid.size}`" fill="none" stroke="rgba(214, 175, 90, 0.95)" stroke-width="1.25" vector-effect="non-scaling-stroke" />
            </pattern>
          </defs>
          <rect x="0" y="0" :width="imgW" :height="imgH" fill="url(#ga-grid)" />
          <rect v-if="markRect" :x="markRect.x" :y="markRect.y" :width="markRect.w" :height="markRect.h"
            fill="rgba(80, 200, 255, 0.18)" stroke="#5cc8ff" stroke-width="2" vector-effect="non-scaling-stroke" />
        </svg>
      </div>
    </div>
    <div class="ga-tools">
      <div class="ga-group" role="group" aria-label="Zoom">
        <button v-for="z in [1, 2, 4]" :key="z" type="button" class="ga-btn" :class="{ 'ga-btn--on': zoom === z }" @click="zoom = z">{{ z }}×</button>
      </div>
      <div class="ga-group" role="group" aria-label="Move the grid">
        <button type="button" class="ga-btn" title="Move the grid left" aria-label="Move the grid left" @click="nudge(-1, 0)">←</button>
        <button type="button" class="ga-btn" title="Move the grid up" aria-label="Move the grid up" @click="nudge(0, -1)">↑</button>
        <button type="button" class="ga-btn" title="Move the grid down" aria-label="Move the grid down" @click="nudge(0, 1)">↓</button>
        <button type="button" class="ga-btn" title="Move the grid right" aria-label="Move the grid right" @click="nudge(1, 0)">→</button>
      </div>
      <div class="ga-group" role="group" aria-label="Square size">
        <button type="button" class="ga-btn" title="Smaller squares" aria-label="Smaller squares" @click="resize(-1)">−</button>
        <button type="button" class="ga-btn" title="Larger squares" aria-label="Larger squares" @click="resize(1)">+</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ga { display: flex; flex-direction: column; gap: 8px; }
.ga-scroll {
  max-height: min(38vh, 320px); overflow: auto; border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: #000; overscroll-behavior: contain;
}
.ga-frame { position: relative; line-height: 0; min-width: 100%; }
.ga-img { display: block; width: 100%; height: auto; user-select: none; pointer-events: none; }
.ga-svg { position: absolute; inset: 0; width: 100%; height: 100%; cursor: crosshair; touch-action: none; }
.ga-scroll--zoomed .ga-svg { touch-action: pan-x pan-y; }
.ga-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ga-group { display: inline-flex; gap: 2px; }
.ga-btn {
  min-width: 32px; min-height: 30px; padding: 0 8px; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  background: var(--bg-primary); color: var(--text-secondary); font-size: var(--text-sm); cursor: pointer;
}
.ga-btn:hover { color: var(--text-primary); border-color: var(--accent-gold); }
.ga-btn--on { color: var(--accent-gold); border-color: var(--accent-gold); }
@media (pointer: coarse) { .ga-btn { min-height: 40px; min-width: 40px; } }
</style>
