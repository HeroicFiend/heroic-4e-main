<script setup lang="ts">
/**
 * ForcedMovementOverlay — Push/Pull/Slide path visualization.
 *
 * Shows the movement path as highlighted cells with direction arrows.
 * DM confirms destination, then token slides along the path.
 * Mobile: thick high-contrast lines.
 */
import { computed } from 'vue';

const props = defineProps<{
  /** Cells along the forced movement path (ordered from start to end). */
  pathCells: Array<{ x: number; y: number }>;
  /** Movement type for coloring. */
  type: 'push' | 'pull' | 'slide';
  /** Cell size in pixels (for positioning). */
  cellSize: number;
  /** Viewport offset for correct screen positioning. */
  offsetX: number;
  offsetY: number;
  scale: number;
  /** Token name being moved. */
  tokenName: string;
  /** Distance in squares. */
  distance: number;
}>();

const emit = defineEmits<{
  (e: 'confirm'): void;
  (e: 'cancel'): void;
}>();

const typeColor = computed(() => {
  switch (props.type) {
    case 'push': return 'rgba(200,100,50,0.5)';
    case 'pull': return 'rgba(100,50,200,0.5)';
    case 'slide': return 'rgba(50,150,200,0.5)';
  }
});

const typeLabel = computed(() => {
  switch (props.type) {
    case 'push': return 'Push';
    case 'pull': return 'Pull';
    case 'slide': return 'Slide';
  }
});

function cellScreenX(x: number): number {
  return x * props.cellSize * props.scale + props.offsetX;
}

function cellScreenY(y: number): number {
  return y * props.cellSize * props.scale + props.offsetY;
}

const scaledCell = computed(() => props.cellSize * props.scale);
</script>

<template>
  <div class="fm-overlay">
    <!-- Path cells -->
    <svg class="fm-svg" :style="{ position: 'absolute', inset: 0, pointerEvents: 'none' }">
      <!-- Path highlight cells -->
      <rect
        v-for="(cell, i) in pathCells"
        :key="i"
        :x="cellScreenX(cell.x)"
        :y="cellScreenY(cell.y)"
        :width="scaledCell"
        :height="scaledCell"
        :fill="typeColor"
        :stroke="typeColor.replace('0.5', '0.8')"
        stroke-width="2"
      />

      <!-- Direction line through path centers -->
      <line
        v-if="pathCells.length >= 2"
        :x1="cellScreenX(pathCells[0].x) + scaledCell / 2"
        :y1="cellScreenY(pathCells[0].y) + scaledCell / 2"
        :x2="cellScreenX(pathCells[pathCells.length - 1].x) + scaledCell / 2"
        :y2="cellScreenY(pathCells[pathCells.length - 1].y) + scaledCell / 2"
        :stroke="typeColor.replace('0.5', '0.9')"
        stroke-width="3"
        stroke-dasharray="6 4"
      />
    </svg>

    <!-- Info banner -->
    <div class="fm-banner">
      <span class="fm-type">{{ typeLabel }}</span>
      <span class="fm-name">{{ tokenName }}</span>
      <span class="fm-dist">{{ distance }} sq</span>
      <div class="fm-actions">
        <button class="fm-btn fm-btn--confirm" @click="emit('confirm')">Confirm</button>
        <button class="fm-btn fm-btn--cancel" @click="emit('cancel')">Cancel</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fm-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 25;
}

.fm-svg {
  width: 100%;
  height: 100%;
}

.fm-banner {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(0,0,0,0.88);
  border: 1px solid var(--border-color, #555);
  border-radius: var(--border-radius-md);
  padding: 6px 14px;
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: auto;
  z-index: 26;
}

.fm-type { font-weight: 700; font-size: var(--text-base); color: #c86432; text-transform: uppercase; }
.fm-name { font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); }
.fm-dist { font-size: var(--text-xs); color: var(--text-muted, #888); font-family: monospace; }

.fm-actions { display: flex; gap: 4px; margin-left: 8px; }
.fm-btn {
  padding: 4px 10px; border-radius: var(--border-radius); font-size: var(--text-xs); font-weight: 600;
  cursor: pointer; border: 1px solid; min-height: 30px;
}
.fm-btn--confirm { background: rgba(91,189,114,0.15); border-color: rgba(91,189,114,0.4); color: var(--accent-green); }
.fm-btn--confirm:hover { background: rgba(91,189,114,0.25); }
.fm-btn--cancel { background: none; border-color: var(--border-color, #555); color: var(--text-muted, #888); }
.fm-btn--cancel:hover { color: var(--text-primary, #e8e8e8); }

@media (max-width: 767px) {
  .fm-btn { min-height: 44px; padding: 6px 14px; }
  .fm-banner { padding: 8px 16px; gap: 6px; flex-wrap: wrap; justify-content: center; }
}
</style>
