<script setup lang="ts">
/**
 * MapImportDialog — confirm/adjust step for importing a map directly in
 * the VTT (file picker or drag-drop). Shows what was detected, lets the
 * DM name the map, and — for bare images, where the file carries no grid
 * info — size the grid against a live overlay before anything is saved.
 * On confirm the page layer saves it to My Maps, shares it to the
 * campaign, and loads it for everyone.
 */
import { ref, computed, watch } from 'vue';
import { GRID_MAX_W, GRID_MAX_H, type MapImportPreview } from '../../utils/mapImport.js';
import { gridFromCounts, placeImageGrid, type ImageGrid } from '../../utils/gridAlign.js';
import GridAlignPicker from '../mapeditor/GridAlignPicker.vue';

type Placement = { x: number; y: number; w: number; h: number };
const props = defineProps<{ preview: MapImportPreview; busy: boolean }>();
const emit = defineEmits<{
  (e: 'confirm', v: { name: string; gridWidth: number; gridHeight: number; backgroundTransform?: Placement | null }): void;
  (e: 'cancel'): void;
}>();

const name = ref(props.preview.name);
const gridW = ref(props.preview.gridWidth);
const gridH = ref(props.preview.gridHeight);
watch(() => props.preview, (p) => {
  name.value = p.name;
  gridW.value = p.gridWidth;
  gridH.value = p.gridHeight;
});

/** Only bare images need grid sizing — UVTT/native files know their grid. */
const gridAdjustable = computed(() => props.preview.kind === 'image');

const kindLabel = computed(() =>
  props.preview.kind === 'image' ? 'Image'
    : props.preview.kind === 'uvtt' ? 'Universal VTT map'
      : props.preview.kind === 'roll20' ? 'Roll20 page'
        : 'Heroic4e map export');

const statsLine = computed(() => {
  const s = props.preview.stats;
  if (!s) return null;
  const parts = [];
  if (s.walls) parts.push(`${s.walls} wall${s.walls === 1 ? '' : 's'}`);
  if (s.doors) parts.push(`${s.doors} door${s.doors === 1 ? '' : 's'}`);
  if (s.lights) parts.push(`${s.lights} light${s.lights === 1 ? '' : 's'}`);
  if (s.tokens) parts.push(`${s.tokens} token${s.tokens === 1 ? '' : 's'}`);
  return parts.length ? parts.join(', ') : null;
});

const clampedW = computed(() => Math.min(GRID_MAX_W, Math.max(4, Math.round(gridW.value) || 4)));
const clampedH = computed(() => Math.min(GRID_MAX_H, Math.max(4, Math.round(gridH.value) || 4)));

/** CSS grid overlay: one cell = (100/W)% × (100/H)% of the image box. */
const overlayStyle = computed(() => ({
  backgroundSize: `${100 / clampedW.value}% ${100 / clampedH.value}%`,
}));

// lane V (Discord): or line the picture up by marking one of its squares (utils/gridAlign.ts) — its grid
// need not start at its corner nor be a whole number of squares.
const fitMode = ref<'mark' | 'count'>('mark');
const imageDims = ref<{ w: number; h: number } | null>(null);
watch(() => props.preview.backgroundDataUrl, (url) => {
  imageDims.value = null;
  if (!url || props.preview.kind !== 'image') return;
  const el = new Image();
  el.onload = () => { imageDims.value = { w: el.naturalWidth, h: el.naturalHeight }; };
  el.src = url;
}, { immediate: true });
const markGrid = ref<ImageGrid | null>(null);
const markStart = computed<ImageGrid>(() => (imageDims.value
  ? gridFromCounts(imageDims.value.w, imageDims.value.h, clampedW.value, clampedH.value) : { size: 64, offX: 0, offY: 0 }));
const markPlacement = computed(() => (imageDims.value && markGrid.value
  ? placeImageGrid(imageDims.value.w, imageDims.value.h, markGrid.value, { w: GRID_MAX_W, h: GRID_MAX_H }, 4) : null));
const marking = computed(() => gridAdjustable.value && fitMode.value === 'mark' && !!imageDims.value);

function confirm(): void {
  if (props.busy) return;
  const p = marking.value ? markPlacement.value : null;
  emit('confirm', {
    name: name.value.trim() || 'Imported Map',
    gridWidth: p ? p.gridWidth : clampedW.value,
    gridHeight: p ? p.gridHeight : clampedH.value,
    ...(p ? { backgroundTransform: { ...p.transform } } : {}),
  });
}
</script>

<template>
  <Teleport to="body">
    <div class="mi-backdrop" @click.self="emit('cancel')">
      <div class="mi-modal" role="dialog" aria-label="Import map">
        <div class="mi-header">
          <h3>Import map</h3>
          <button class="mi-close" aria-label="Close" @click="emit('cancel')">✕</button>
        </div>

        <div class="mi-body">
          <div class="mi-kind">{{ kindLabel }}<template v-if="statsLine"> — {{ statsLine }}</template></div>

          <div v-if="gridAdjustable && imageDims" class="mi-modes" role="tablist" aria-label="How to match the grid">
            <button type="button" role="tab" class="mi-mode" :class="{ 'mi-mode--on': fitMode === 'mark' }" :aria-selected="fitMode === 'mark'" @click="fitMode = 'mark'">Mark one square</button>
            <button type="button" role="tab" class="mi-mode" :class="{ 'mi-mode--on': fitMode === 'count' }" :aria-selected="fitMode === 'count'" @click="fitMode = 'count'">Count the squares</button>
          </div>
          <template v-if="marking && preview.backgroundDataUrl && imageDims">
            <GridAlignPicker :image-url="preview.backgroundDataUrl" :img-w="imageDims.w" :img-h="imageDims.h" :initial="markStart" @update="markGrid = $event" />
            <p class="mi-hint">
              Drag across one square of the picture, corner to corner (zoom in for a closer mark), then nudge until the gold
              lines sit on the picture's own.
              <template v-if="markPlacement"><br />The picture is {{ markPlacement.across }} × {{ markPlacement.down }} squares — the map will be {{ markPlacement.gridWidth }} × {{ markPlacement.gridHeight }}.</template>
            </p>
          </template>
          <div v-else-if="preview.backgroundDataUrl" class="mi-preview">
            <img :src="preview.backgroundDataUrl" alt="Map preview" />
            <div v-if="gridAdjustable" class="mi-grid-overlay" :style="overlayStyle"></div>
          </div>

          <label class="mi-field">
            <span>Map name</span>
            <input v-model="name" type="text" maxlength="60" @keydown.enter="confirm" />
          </label>

          <div v-if="gridAdjustable && !marking" class="mi-field mi-grid-fields">
            <span>Grid size (squares)</span>
            <div class="mi-grid-inputs">
              <input v-model.number="gridW" type="number" :min="4" :max="GRID_MAX_W" aria-label="Grid width" />
              <span class="mi-x">×</span>
              <input v-model.number="gridH" type="number" :min="4" :max="GRID_MAX_H" aria-label="Grid height" />
            </div>
            <p class="mi-hint">Line the overlay up with the squares drawn on the map.</p>
          </div>
          <div v-else class="mi-field">
            <span>Grid size</span>
            <div class="mi-static">{{ preview.gridWidth }} × {{ preview.gridHeight }} squares (from the file)</div>
          </div>

          <ul v-if="preview.warnings.length" class="mi-warnings">
            <li v-for="(w, i) in preview.warnings" :key="i"><UiGlyph name="triangle-alert" /> {{ w }}</li>
          </ul>

          <p class="mi-note">
            The map is saved to <strong>My Maps</strong>, added to this campaign, and loaded for
            everyone. You can refine walls, doors, and lighting later in the Map Editor.
          </p>
        </div>

        <div class="mi-actions">
          <button class="mi-btn" :disabled="busy" @click="emit('cancel')">Cancel</button>
          <button class="mi-btn mi-btn--primary" :disabled="busy" @click="confirm">
            {{ busy ? 'Importing…' : 'Import & load' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.mi-modes { display: inline-flex; gap: 2px; align-self: flex-start; }
.mi-mode {
  padding: 4px 10px; border: 1px solid var(--border-primary); background: none; color: var(--text-secondary);
  font-size: var(--text-sm); cursor: pointer; border-radius: var(--border-radius-sm);
}
.mi-mode--on { color: var(--accent-gold); border-color: var(--accent-gold); }
.mi-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
}

.mi-modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: min(480px, 100%);
  max-height: min(88vh, 760px);
  display: flex;
  flex-direction: column;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}

.mi-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}

.mi-header h3 { margin: 0; font-size: var(--text-lg); }

.mi-close {
  background: none;
  border: none;
  color: var(--text-secondary);
  font-size: var(--text-lg);
  cursor: pointer;
  padding: var(--space-1);
}

.mi-body {
  padding: var(--space-3) var(--space-4);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.mi-kind {
  font-size: var(--text-base);
  color: var(--text-secondary);
}

.mi-preview {
  position: relative;
  align-self: center;
  max-width: 100%;
  line-height: 0;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  overflow: hidden;
}

.mi-preview img {
  max-width: 100%;
  max-height: 240px;
  display: block;
}

.mi-grid-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(to right, rgba(255, 255, 255, 0.55) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(255, 255, 255, 0.55) 1px, transparent 1px);
}

.mi-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-base);
}

.mi-field > span { color: var(--text-secondary); }

.mi-field input[type='text'] {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-2);
  font-size: var(--text-base);
}

.mi-grid-inputs {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.mi-grid-inputs input {
  width: 4.5rem;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-2);
  font-size: var(--text-base);
}

.mi-x { color: var(--text-secondary); }

.mi-hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.mi-static { color: var(--text-primary); }

.mi-warnings {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-sm);
  color: var(--accent-amber);
}

.mi-note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.mi-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border-primary);
}

.mi-btn {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-2) var(--space-3);
  cursor: pointer;
  font-size: var(--text-base);
}

.mi-btn--primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-ink);
}

.mi-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
