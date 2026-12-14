<script setup lang="ts">
import { ref, computed, inject } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import {
  computeForcedMovementDestinations,
  type ForcedMovementType,
} from '../../engine/templates/ForcedMovement.js';
import type { MapEditorEngine } from '../../engine/MapEditorEngine.js';

const store = useMapEditorStore();
// Engine accessor injected from MapEditorPage
const getEngine = inject<() => MapEditorEngine | null>('getEngine', () => null);

const movementType = ref<ForcedMovementType>('push');
const distance     = ref(1);
const targetX      = ref(0);
const targetY      = ref(0);
const targetSize   = ref(1);
const sourceX      = ref(0);
const sourceY      = ref(0);

const MOVEMENT_TYPES: { type: ForcedMovementType; label: string; icon: string; rule: string }[] = [
  {
    type: 'push',
    label: 'Push',
    icon: '↗',
    rule: 'Target moves away from source. Each step must increase Chebyshev distance from the pusher.',
  },
  {
    type: 'pull',
    label: 'Pull',
    icon: '↙',
    rule: 'Target moves toward source. Each step must decrease Chebyshev distance from the puller.',
  },
  {
    type: 'slide',
    label: 'Slide',
    icon: '↔',
    rule: 'Target moves in any direction, ignoring relationship to source. BFS flood-fill.',
  },
];

const showSource = computed(() => movementType.value !== 'slide');

const destinationCount = ref(0);
const hasPreview = ref(false);

function computeBlockedCells(): Set<string> {
  const blocked = new Set<string>();
  for (const marker of store.terrainMarkers) {
    if (marker.type === 'blocking') blocked.add(marker.cell);
  }
  return blocked;
}

function computeOccupiedCells(): Set<string> {
  const occupied = new Set<string>();
  for (const token of store.tokens) {
    const size = token.size === 'large' ? 2
      : token.size === 'huge' ? 3
      : token.size === 'gargantuan' ? 4 : 1;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        occupied.add(`${token.x + dx},${token.y + dy}`);
      }
    }
  }
  return occupied;
}

function showDestinations(): void {
  const e = getEngine();
  if (!e) return;

  const destinations = computeForcedMovementDestinations({
    type: movementType.value,
    targetX: targetX.value,
    targetY: targetY.value,
    targetSize: targetSize.value,
    sourceX: sourceX.value,
    sourceY: sourceY.value,
    distance: distance.value,
    blockedCells: computeBlockedCells(),
    occupiedCells: computeOccupiedCells(),
  });

  destinationCount.value = destinations.length;
  hasPreview.value = true;

  // Highlight target cell in blue, destinations in green
  const targetCells = Array.from({ length: targetSize.value }, (_, dy) =>
    Array.from({ length: targetSize.value }, (_, dx) =>
      ({ x: targetX.value + dx, y: targetY.value + dy })
    )
  ).flat();

  e.renderOverlay('fm-target', targetCells, 0x3399ff, 0.45);
  e.renderOverlay('fm-destinations', destinations, 0x33cc66, 0.40);

  if (showSource.value) {
    e.renderOverlay('fm-source', [{ x: sourceX.value, y: sourceY.value }], 0xff8800, 0.45);
  } else {
    e.clearOverlay('fm-source');
  }
}

function clearPreview(): void {
  const e = getEngine();
  if (e) {
    e.clearOverlay('fm-target');
    e.clearOverlay('fm-destinations');
    e.clearOverlay('fm-source');
  }
  hasPreview.value = false;
  destinationCount.value = 0;
}
</script>

<template>
  <div class="fm-panel">
    <!-- Movement type -->
    <div class="panel-section">
      <label class="section-label">Movement Type</label>
      <div class="type-grid">
        <button
          v-for="mt in MOVEMENT_TYPES"
          :key="mt.type"
          class="type-btn"
          :class="{ active: movementType === mt.type }"
          :title="mt.rule"
          @click="movementType = mt.type"
        >
          <span class="type-icon"><UiGlyph :glyph="mt.icon" /></span>
          <span class="type-label">{{ mt.label }}</span>
        </button>
      </div>
    </div>

    <!-- Active rule -->
    <div class="rule-text">
      {{ MOVEMENT_TYPES.find(m => m.type === movementType)!.rule }}
    </div>

    <!-- Distance -->
    <div class="panel-section">
      <label class="section-label">Distance (squares)</label>
      <input
        type="number"
        class="num-input"
        min="1"
        max="20"
        v-model.number="distance"
      />
    </div>

    <!-- Target cell -->
    <div class="panel-section">
      <label class="section-label">Target Cell (top-left)</label>
      <div class="coord-row">
        <label class="coord-label">X
          <input type="number" class="coord-input" v-model.number="targetX" min="0" />
        </label>
        <label class="coord-label">Y
          <input type="number" class="coord-input" v-model.number="targetY" min="0" />
        </label>
        <label class="coord-label">Size
          <input type="number" class="coord-input" v-model.number="targetSize" min="1" max="4" />
        </label>
      </div>
    </div>

    <!-- Source cell (push/pull only) -->
    <div v-if="showSource" class="panel-section">
      <label class="section-label">Source Cell (attacker)</label>
      <div class="coord-row">
        <label class="coord-label">X
          <input type="number" class="coord-input" v-model.number="sourceX" min="0" />
        </label>
        <label class="coord-label">Y
          <input type="number" class="coord-input" v-model.number="sourceY" min="0" />
        </label>
      </div>
    </div>

    <!-- Actions -->
    <div class="actions-row">
      <button class="action-btn show-btn" @click="showDestinations">
        Show Destinations
      </button>
      <button class="action-btn clear-btn" :disabled="!hasPreview" @click="clearPreview">
        Clear
      </button>
    </div>

    <!-- Results -->
    <div v-if="hasPreview" class="result-text">
      <span class="result-count">{{ destinationCount }}</span> valid destination{{ destinationCount !== 1 ? 's' : '' }}
      shown in green · Target in blue{{ showSource ? ' · Source in orange' : '' }}
    </div>
  </div>
</template>

<style scoped>
.fm-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 8px;
}
.panel-section { display: flex; flex-direction: column; gap: 5px; }
.section-label {
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--text-muted, #666);
}

.type-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 3px;
}
.type-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 5px 3px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  background: transparent;
  color: var(--text-secondary, #aaa);
  cursor: pointer;
  font-size: var(--text-2xs);
  transition: all 0.1s;
}
.type-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.type-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 22%, transparent);
  border-color: var(--accent, #7b5ea7);
  color: var(--accent, #7b5ea7);
}
.type-icon { font-size: var(--text-lg); }
.type-label { font-size: var(--text-3xs); font-weight: 600; }

.rule-text {
  font-size: var(--text-2xs);
  color: var(--text-muted, #888);
  line-height: 1.4;
  padding: 4px 6px;
  background: var(--bg-hover, #1e2028);
  border-radius: var(--border-radius-sm);
  border-left: 2px solid var(--accent, #7b5ea7);
}

.num-input {
  width: 60px;
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 3px 6px;
  font-size: var(--text-base);
  text-align: center;
}

.coord-row { display: flex; gap: 6px; }
.coord-label {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: var(--text-2xs);
  color: var(--text-muted, #888);
}
.coord-input {
  width: 44px;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 2px 4px;
  font-size: var(--text-sm);
  text-align: center;
}

.actions-row { display: flex; gap: 4px; }
.action-btn {
  flex: 1;
  padding: 6px 4px;
  border-radius: var(--border-radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  font-size: var(--text-2xs);
  font-weight: 600;
  transition: all 0.1s;
}
.action-btn:disabled { opacity: 0.35; cursor: default; }
.show-btn {
  background: color-mix(in srgb, #3a9f5a 18%, transparent);
  border-color: #3a9f5a;
  color: var(--accent-green);
}
.show-btn:hover { background: color-mix(in srgb, #3a9f5a 30%, transparent); }
.clear-btn {
  background: color-mix(in srgb, #666 14%, transparent);
  border-color: var(--border-primary);
  color: #aaa;
}
.clear-btn:hover:not(:disabled) { background: color-mix(in srgb, #666 25%, transparent); color: #e8e8e8; }

.result-text {
  font-size: var(--text-2xs);
  color: var(--text-muted, #888);
  line-height: 1.4;
  padding: 4px 6px;
  background: var(--bg-hover, #1e2028);
  border-radius: var(--border-radius-sm);
}
.result-count {
  font-weight: 700;
  color: var(--accent-green);
}
</style>
