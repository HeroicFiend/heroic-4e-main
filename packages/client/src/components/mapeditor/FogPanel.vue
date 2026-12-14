<script setup lang="ts">
import { computed } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';

const store = useMapEditorStore();

const totalCells = computed(() => store.gridWidth * store.gridHeight);
const revealedCount = computed(() => store.fogRevealed.size);

function revealAll(): void {
  store.pushUndo();
  store.revealAll();
}

function hideAll(): void {
  store.pushUndo();
  store.hideAll();
}
</script>

<template>
  <div class="fog-panel">
    <div class="panel-section">
      <label class="section-label">Fog Mode</label>
      <div class="mode-row">
        <button
          class="mode-btn"
          :class="{ active: store.fogMode === 'manual' }"
          @click="store.fogMode = 'manual'"
        >Manual</button>
        <button
          class="mode-btn"
          :class="{ active: store.fogMode === 'lineOfSight' }"
          @click="store.fogMode = 'lineOfSight'"
        >Line of Sight</button>
      </div>
    </div>

    <div class="panel-section">
      <label class="section-label">Brush Size</label>
      <div class="brush-row">
        <input
          type="range"
          min="1"
          max="5"
          step="1"
          class="brush-slider"
          :value="store.fogBrushSize"
          @input="store.fogBrushSize = +($event.target as HTMLInputElement).value"
        />
        <span class="brush-value">{{ store.fogBrushSize }}</span>
      </div>
    </div>

    <div class="panel-section">
      <label class="section-label">Actions</label>
      <div class="action-row">
        <button class="action-btn reveal" @click="revealAll" title="Reveal the entire map">
          Reveal All
        </button>
        <button class="action-btn hide" @click="hideAll" title="Cover the entire map in fog">
          Hide All
        </button>
      </div>
    </div>

    <div class="panel-section">
      <label class="section-label">View</label>
      <button
        class="view-btn"
        :class="{ dm: store.isDMView, player: !store.isDMView }"
        @click="store.toggleView()"
      >
        <UiGlyph :name="store.isDMView ? 'map' : 'user-round'" /> {{ store.isDMView ? 'DM View' : 'Player View' }}
      </button>
    </div>

    <div class="fog-stats">
      {{ revealedCount }} / {{ totalCells }} cells revealed
    </div>
  </div>
</template>

<style scoped>
.fog-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 10px 8px;
}

.panel-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.section-label {
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--text-muted, #666);
}

/* Mode toggle */
.mode-row {
  display: flex;
  gap: 4px;
}

.mode-btn {
  flex: 1;
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  padding: 5px 4px;
  font-size: var(--text-2xs);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  background: transparent;
  color: var(--text-secondary, #aaa);
  cursor: pointer;
  transition: all 0.1s;
}
.mode-btn:hover {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
}
.mode-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 20%, transparent);
  border-color: var(--accent, #7b5ea7);
  color: var(--accent, #7b5ea7);
}

/* Brush size */
.brush-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.brush-slider {
  flex: 1;
  accent-color: var(--accent, #7b5ea7);
}
.brush-value {
  width: 16px;
  text-align: center;
  font-size: var(--text-base);
  color: var(--text-primary, #e8e8e8);
  font-weight: 700;
}

/* Action buttons */
.action-row {
  display: flex;
  gap: 4px;
}
.action-btn {
  flex: 1;
  padding: 6px 4px;
  font-size: var(--text-2xs);
  border-radius: var(--border-radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  transition: all 0.1s;
  font-weight: 600;
}
.action-btn.reveal {
  background: color-mix(in srgb, #3a9f5a 18%, transparent);
  border-color: #3a9f5a;
  color: var(--accent-green);
}
.action-btn.reveal:hover {
  background: color-mix(in srgb, #3a9f5a 30%, transparent);
}
.action-btn.hide {
  background: color-mix(in srgb, #8a3a3a 18%, transparent);
  border-color: #8a3a3a;
  color: #cf6d6d;
}
.action-btn.hide:hover {
  background: color-mix(in srgb, #8a3a3a 30%, transparent);
}

/* View toggle */
.view-btn {
  width: 100%;
  padding: 6px 8px;
  font-size: var(--text-xs);
  border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-color, #2a2d35);
  background: transparent;
  color: var(--text-secondary, #aaa);
  cursor: pointer;
  text-align: left;
  transition: all 0.1s;
}
.view-btn:hover {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
}
.view-btn.dm {
  border-color: #5a8a5a;
  color: #8ac88a;
  background: color-mix(in srgb, #5a8a5a 12%, transparent);
}
.view-btn.player {
  border-color: #5a6a8a;
  color: #8a9ec8;
  background: color-mix(in srgb, #5a6a8a 12%, transparent);
}

/* Stats */
.fog-stats {
  font-size: var(--text-2xs);
  color: var(--text-muted, #666);
  text-align: center;
  padding-top: 2px;
}

@media (pointer: coarse) {
  .mode-btn { min-height: 44px; }
  .action-btn { min-height: 44px; }
  .view-btn { min-height: 44px; }
}
</style>
