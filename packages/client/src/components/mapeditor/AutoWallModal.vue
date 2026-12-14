<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { detectWalls } from '../../engine/importers/AutoWallDetector.js';
import { compressImageDataUrl } from '../../utils/compressImageDataUrl.js';
import { GRID_MAX_W, GRID_MAX_H, suggestGridFromImage } from '../../utils/mapImport.js';
import { gridFromCounts, placeImageGrid, type ImageGrid, type GridPlacement } from '../../utils/gridAlign.js';
import GridAlignPicker from './GridAlignPicker.vue';
import type { WallSegment } from '../../engine/types.js';
import type { MapEditorEngine } from '../../engine/MapEditorEngine.js';

const props = defineProps<{
  preloadedImageUrl?: string | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'walls-approved', wallIds: string[]): void;
  /** Resize the editor grid so the image keeps its proportions. */
  (e: 'fit-grid', dims: { width: number; height: number }): void;
  /** lane V: size the grid AND place the picture so its own grid lines sit on the map's (one marked square). */
  (e: 'align-grid', placement: GridPlacement): void;
  /** A Universal VTT file was picked — the page owns that import flow. */
  (e: 'uvtt-file', file: File): void;
}>();

const store = useMapEditorStore();
const getEngine = inject<() => MapEditorEngine | null>('getEngine', () => null);

const fileInput = ref<HTMLInputElement>();
const status = ref('');
const detecting = ref(false);
const previewWalls = ref<WallSegment[]>([]);
const bgAlpha = ref(0.5);
const threshold = ref(80);
const minLength = ref(20);
const snapToGrid = ref(true);
const imageUrl = ref<string | null>(props.preloadedImageUrl ?? null);

// ── Fit grid to image proportions ──
// The background stretches to fill the whole grid; when the grid's aspect
// ratio doesn't match the image's, the map distorts. Offer a one-click
// resize that keeps the current width and squares the cells.
const imageDims = ref<{ w: number; h: number } | null>(null);

async function measureImage(url: string): Promise<void> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('measure failed'));
      el.src = url;
    });
    imageDims.value = { w: img.width, h: img.height };
  } catch { imageDims.value = null; }
}
if (props.preloadedImageUrl) void measureImage(props.preloadedImageUrl);

// ── Update 2 (B2): the grid is matched to the picture FIRST, in front ──
// The picture is stretched over whatever grid the editor has (30 × 20 on a new map), so a battle map of 22 × 17
// squares arrived with its own squares running off the editor's. The fix existed as one small button that kept the
// width and squared the cells; it now is the step after choosing the picture: the picture with the grid drawn over
// it, the two counts to set until the lines sit on the picture's own squares, and one button that applies them.
const fitW = ref(store.gridWidth);
const fitH = ref(store.gridHeight);
const clampFitW = computed(() => Math.min(GRID_MAX_W, Math.max(4, Math.round(Number(fitW.value)) || 4)));
const clampFitH = computed(() => Math.min(GRID_MAX_H, Math.max(4, Math.round(Number(fitH.value)) || 4)));
const fitOverlayStyle = computed(() => ({ backgroundSize: `${100 / clampFitW.value}% ${100 / clampFitH.value}%` }));
const fitGuess = computed(() => (imageDims.value ? suggestGridFromImage(imageDims.value.w, imageDims.value.h) : null));
const fitApplied = computed(() => clampFitW.value === store.gridWidth && clampFitH.value === store.gridHeight);
watch(fitGuess, (g) => { if (g) { fitW.value = g.width; fitH.value = g.height; } }, { immediate: true });
function useGuess(): void { const g = fitGuess.value; if (g) { fitW.value = g.width; fitH.value = g.height; } }
function applyFit(): void {
  emit('fit-grid', { width: clampFitW.value, height: clampFitH.value });
  status.value = `The grid is ${clampFitW.value} × ${clampFitH.value} squares now.`;
}

// lane V (Discord): or mark one of the picture's squares — the scale and where its lines fall follow, so
// the picture's grid need not start at its corner and need not be a whole number of squares (utils/gridAlign.ts).
const fitMode = ref<'mark' | 'count'>('mark');
const markGrid = ref<ImageGrid | null>(null);
const markStart = computed<ImageGrid>(() => (imageDims.value
  ? gridFromCounts(imageDims.value.w, imageDims.value.h, clampFitW.value, clampFitH.value)
  : { size: 64, offX: 0, offY: 0 }));
const markPlacement = computed<GridPlacement | null>(() => (imageDims.value && markGrid.value
  ? placeImageGrid(imageDims.value.w, imageDims.value.h, markGrid.value, { w: GRID_MAX_W, h: GRID_MAX_H }, 4)
  : null));
function applyMark(): void {
  const p = markPlacement.value;
  if (!p) return;
  emit('align-grid', p);
  status.value = `The picture is ${p.across} × ${p.down} squares; the map is ${p.gridWidth} × ${p.gridHeight}.`
    + (p.clipped ? ' It is larger than a map may be, so its far edge is cut off.' : '');
}

// Track original terrain layer alpha so we can restore it
let originalTerrainAlpha = 1;

// If image was pre-loaded (from canvas drop), set up the preview immediately
if (props.preloadedImageUrl) {
  const engine = getEngine();
  if (engine) {
    originalTerrainAlpha = engine.terrainLayer.alpha;
    engine.terrainLayer.alpha = bgAlpha.value;
  }
  status.value = 'Image loaded from canvas. Adjust settings and click "Detect Walls", or skip to keep just the background.';
}

function triggerUpload(): void {
  fileInput.value?.click();
}

async function onFileSelected(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  // Universal VTT files carry walls/doors/lights alongside the image —
  // that import belongs to the page, which owns the store and grid.
  if (/\.(uvtt|dd2vtt|df2vtt)$/i.test(file.name)) {
    input.value = '';
    emit('uvtt-file', file);
    emit('close');
    return;
  }
  if (!file.type.startsWith('image/')) {
    status.value = 'Please select an image file (JPG, PNG, WEBP) or a Universal VTT file (.uvtt, .dd2vtt, .df2vtt).';
    return;
  }

  status.value = 'Loading image...';
  const reader = new FileReader();
  reader.onload = async () => {
    // Compressed so the background survives map save (Firestore doc limit)
    // and the localStorage autosave.
    imageUrl.value = await compressImageDataUrl(reader.result as string);
    void measureImage(imageUrl.value);

    // Set as background with half transparency
    const engine = getEngine();
    if (engine) {
      originalTerrainAlpha = engine.terrainLayer.alpha;
      await engine.setBackgroundImage(imageUrl.value);
      engine.terrainLayer.alpha = bgAlpha.value;
    }
    store.backgroundImageUrl = imageUrl.value;

    status.value = 'Image loaded. Adjust settings and click "Detect Walls".';
  };
  reader.readAsDataURL(file);
  input.value = '';
}

async function runDetection(): Promise<void> {
  if (!imageUrl.value) {
    status.value = 'Upload an image first.';
    return;
  }

  detecting.value = true;
  status.value = 'Detecting walls...';

  try {
    const walls = await detectWalls(imageUrl.value, {
      threshold: threshold.value,
      gridWidth: store.gridWidth,
      gridHeight: store.gridHeight,
      cellSize: store.cellSize,
      minLength: minLength.value,
      snapToGrid: snapToGrid.value,
      placement: store.backgroundTransform ?? null,
    });

    previewWalls.value = walls;
    status.value = `Found ${walls.length} wall segments. Review the yellow preview on the map.`;

    // Show preview on canvas
    const engine = getEngine();
    engine?.showAutoWallPreview(walls);
  } catch (err) {
    console.error('Auto-wall detection failed:', err);
    status.value = 'Detection failed. Try adjusting the threshold.';
  } finally {
    detecting.value = false;
  }
}

function approve(): void {
  if (previewWalls.value.length === 0) return;

  store.pushUndo();
  const wallIds: string[] = [];
  for (const wall of previewWalls.value) {
    wallIds.push(wall.id);
    store.walls.push(wall);
  }

  // Clear preview
  const engine = getEngine();
  engine?.showAutoWallPreview(null);
  engine?.rebuildWalls(store.walls, store.doors);

  // Restore terrain alpha
  if (engine) engine.terrainLayer.alpha = originalTerrainAlpha;

  status.value = `Added ${previewWalls.value.length} walls!`;
  previewWalls.value = [];

  // Emit wall IDs so the page can group them in the layer tree
  emit('walls-approved', wallIds);
  setTimeout(() => emit('close'), 800);
}

function skipWalls(): void {
  // Keep the background image but skip wall detection
  const engine = getEngine();
  engine?.showAutoWallPreview(null);
  if (engine) engine.terrainLayer.alpha = originalTerrainAlpha;
  emit('close');
}

function cancel(): void {
  // Clear preview, remove background, and restore
  const engine = getEngine();
  engine?.showAutoWallPreview(null);
  if (engine) engine.terrainLayer.alpha = originalTerrainAlpha;
  // Remove the background image since user cancelled
  store.backgroundImageUrl = null;
  void engine?.setBackgroundImage(null);
  previewWalls.value = [];
  emit('close');
}

// Update background transparency live
watch(bgAlpha, (val) => {
  const engine = getEngine();
  if (engine) engine.terrainLayer.alpha = val;
});

// Cleanup on unmount
onUnmounted(() => {
  const engine = getEngine();
  engine?.showAutoWallPreview(null);
  if (engine) engine.terrainLayer.alpha = originalTerrainAlpha;
});
</script>

<template>
  <Teleport to="body">
    <!-- ✕ and click-away KEEP the imported image (skipWalls) — the natural
         "dismiss" instinct must never destroy the user's import. Removing
         the background is only the explicitly-labeled button (a user's
         session: imports kept "disappearing"). -->
    <div class="modal-backdrop" @click.self="skipWalls">
      <div class="autowall-modal">
        <div class="modal-header">
          <h3>Auto-Detect Walls from Image</h3>
          <button class="modal-close" @click="skipWalls">✕</button>
        </div>

        <div class="modal-body">
          <!-- Step 1: Upload image -->
          <div class="step">
            <div class="step-num">1</div>
            <div class="step-content">
              <div class="step-title">Upload a map image</div>
              <button class="upload-btn" @click="triggerUpload">
                {{ imageUrl ? '✓ Image loaded — Change' : 'Choose Image (JPG, PNG, WEBP)' }}
              </button>
              <input
                ref="fileInput"
                type="file"
                accept="image/*,.uvtt,.dd2vtt,.df2vtt"
                style="display:none"
                @change="onFileSelected"
              />
              <p class="uvtt-note">
                Dungeondraft / DungeonFog / Arkenforge export? Pick the
                <strong>.uvtt / .dd2vtt / .df2vtt</strong> file instead — walls,
                doors, and lights import along with the map.
              </p>
            </div>
          </div>

          <p class="alignment-note">
            Best results when the image grid matches the editor grid. If walls don't align well,
            try adjusting edge sensitivity or use the image as a background to trace walls manually.
          </p>

          <!-- Step 2 (Update 2, B2): match the grid to the picture — in front, not a small button after a note. -->
          <div v-if="imageUrl" class="step" data-testid="fit-grid-step">
            <div class="step-num">2</div>
            <div class="step-content">
              <div class="step-title">Match the grid to the picture</div>
              <div class="fit-modes" role="tablist" aria-label="How to match the grid">
                <button type="button" role="tab" class="fit-mode" :class="{ 'fit-mode--on': fitMode === 'mark' }" :aria-selected="fitMode === 'mark'" data-testid="fit-mode-mark" @click="fitMode = 'mark'">Mark one square</button>
                <button type="button" role="tab" class="fit-mode" :class="{ 'fit-mode--on': fitMode === 'count' }" :aria-selected="fitMode === 'count'" data-testid="fit-mode-count" @click="fitMode = 'count'">Count the squares</button>
              </div>
              <template v-if="fitMode === 'mark' && imageDims">
                <GridAlignPicker :image-url="imageUrl" :img-w="imageDims.w" :img-h="imageDims.h" :initial="markStart" @update="markGrid = $event" />
                <p class="fit-hint">
                  Drag across one square of the picture, corner to corner (zoom in for a closer mark), then nudge until the gold
                  lines sit on the picture's own. The picture's grid need not start at its edge.
                  <template v-if="markPlacement"><br />The picture is {{ markPlacement.across }} × {{ markPlacement.down }} squares — the map will be {{ markPlacement.gridWidth }} × {{ markPlacement.gridHeight }}.</template>
                </p>
                <button type="button" class="btn btn--primary" :disabled="!markPlacement" data-testid="fit-mark-apply" @click="applyMark">Line the map up with this grid</button>
              </template>
              <template v-else>
              <div class="fit-preview">
                <img :src="imageUrl" alt="The picture with the grid over it" />
                <div class="fit-overlay" :style="fitOverlayStyle" aria-hidden="true"></div>
              </div>
              <div class="fit-row">
                <label class="fit-field">
                  <span>Squares across</span>
                  <input v-model.number="fitW" type="number" :min="4" :max="GRID_MAX_W" inputmode="numeric" data-testid="fit-grid-w" />
                </label>
                <span class="fit-x" aria-hidden="true">×</span>
                <label class="fit-field">
                  <span>Squares down</span>
                  <input v-model.number="fitH" type="number" :min="4" :max="GRID_MAX_H" inputmode="numeric" data-testid="fit-grid-h" />
                </label>
                <button v-if="fitGuess && (fitGuess.width !== clampFitW || fitGuess.height !== clampFitH)" type="button" class="btn btn--ghost btn--sm" @click="useGuess">Guess from the picture ({{ fitGuess.width }} × {{ fitGuess.height }})</button>
              </div>
              <p class="fit-hint">Change the two numbers until the gold lines sit on the picture's own squares. The map is {{ store.gridWidth }} × {{ store.gridHeight }} now.</p>
              <button type="button" class="btn btn--primary" :disabled="fitApplied" data-testid="fit-grid-apply" @click="applyFit">
                {{ fitApplied ? 'The grid matches' : `Make the grid ${clampFitW} × ${clampFitH}` }}
              </button>
              </template>
            </div>
          </div>

          <!-- Step 3: Settings -->
          <div class="step">
            <div class="step-num">{{ imageUrl ? 3 : 2 }}</div>
            <div class="step-content">
              <div class="step-title">Adjust detection settings</div>
              <div class="setting">
                <label>Background Opacity</label>
                <input v-model.number="bgAlpha" type="range" min="0.1" max="1" step="0.05" />
                <span class="setting-val">{{ Math.round(bgAlpha * 100) }}%</span>
              </div>
              <div class="setting">
                <label>Edge Sensitivity</label>
                <input v-model.number="threshold" type="range" min="20" max="200" step="5" />
                <span class="setting-val">{{ threshold }}</span>
              </div>
              <div class="setting">
                <label>Min Wall Length (px)</label>
                <input v-model.number="minLength" type="range" min="5" max="60" step="5" />
                <span class="setting-val">{{ minLength }}</span>
              </div>
              <div class="setting">
                <label>
                  <input v-model="snapToGrid" type="checkbox" />
                  Snap to grid intersections
                </label>
              </div>
            </div>
          </div>

          <!-- Step 3: Detect -->
          <div class="step">
            <div class="step-num">{{ imageUrl ? 4 : 3 }}</div>
            <div class="step-content">
              <div class="step-title">Detect & preview</div>
              <button
                class="detect-btn"
                :disabled="!imageUrl || detecting"
                @click="runDetection"
              >
                {{ detecting ? 'Detecting...' : 'Detect Walls' }}
              </button>
              <p v-if="previewWalls.length > 0" class="preview-count">
                {{ previewWalls.length }} walls detected — shown as yellow lines on the map.
              </p>
            </div>
          </div>

          <div v-if="status" class="status-msg">{{ status }}</div>
        </div>

        <div class="modal-actions">
          <button class="action-btn" @click="cancel">Remove Background & Cancel</button>
          <button class="action-btn" @click="skipWalls">Keep Background Only</button>
          <button
            class="action-btn action-btn--primary"
            :disabled="previewWalls.length === 0"
            @click="approve"
          >
            Approve & Add {{ previewWalls.length }} Walls
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed; inset: 0; background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center; z-index: 2000;
}
.autowall-modal {
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  width: min(460px, 94vw);
  box-shadow: 0 8px 32px rgba(0,0,0,0.5);
  /* lane V: the import box ran off the top and bottom of a maximised 1080p window (a user zoomed the page
     to 60% to reach its buttons). It is capped to the window: the header and the buttons stay put, the steps scroll. */
  max-height: calc(100dvh - 24px);
  display: flex; flex-direction: column;
}
.modal-header {
  flex-shrink: 0;
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 18px; border-bottom: 1px solid var(--border-color, #333);
}
.modal-header h3 { margin: 0; font-size: var(--text-lg); }
.modal-close {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; border-radius: var(--border-radius-sm);
}
.modal-close:hover { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }

.modal-body { padding: 16px 18px; display: flex; flex-direction: column; gap: 14px; flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }

.step {
  display: flex; gap: 12px;
}
.step-num {
  width: 24px; height: 24px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  background: var(--accent, #7b5ea7); color: #fff;
  border-radius: 50%; font-size: var(--text-2xs); font-weight: 700;
}
.step-content { flex: 1; }
.step-title { font-size: var(--text-base); font-weight: 600; margin-bottom: 6px; }

.alignment-note {
  margin: 0; padding: 6px 10px; font-size: var(--text-2xs); line-height: 1.4;
  color: var(--text-muted, #888); background: var(--bg-surface, #191c22);
  border-radius: var(--border-radius); border-left: 3px solid var(--accent, #7b5ea7);
}

.upload-btn {
  padding: 6px 14px;
  background: none; border: 1px dashed var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-secondary, #aaa);
  font-size: var(--text-sm); cursor: pointer;
}
.upload-btn:hover { border-color: var(--accent, #7b5ea7); color: var(--accent-light, #9e7fcb); }

.fit-preview { position: relative; margin: 6px 0 10px; border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow: hidden; line-height: 0; background: #000; }
.fit-preview img { display: block; width: 100%; height: auto; max-height: min(38vh, 320px); object-fit: fill; }
.fit-overlay {
  position: absolute; inset: 0; pointer-events: none;
  background-image: linear-gradient(to right, rgba(196, 163, 90, 0.85) 1px, transparent 1px), linear-gradient(to bottom, rgba(196, 163, 90, 0.85) 1px, transparent 1px);
  box-shadow: inset -1px -1px 0 rgba(196, 163, 90, 0.85);
}
.fit-modes { display: inline-flex; gap: 2px; margin-bottom: 8px; }
.fit-mode {
  padding: 4px 10px; border: 1px solid var(--border-primary); background: none; color: var(--text-secondary);
  font-size: var(--text-sm); cursor: pointer; border-radius: var(--border-radius-sm);
}
.fit-mode--on { color: var(--accent-gold); border-color: var(--accent-gold); }
.fit-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; }
.fit-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary); }
.fit-field input {
  width: 6rem; min-height: 36px; padding: 0 8px; border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary); border: 1px solid var(--border-primary); font-family: inherit; font-size: var(--text-sm);
}
.fit-field input:focus-visible { outline: none; border-color: var(--accent-gold); box-shadow: var(--focus-ring); }
.fit-x { padding-bottom: 8px; color: var(--text-muted); }
.fit-hint { margin: 8px 0 10px; font-size: var(--text-sm); color: var(--text-secondary); line-height: 1.45; }
@media (pointer: coarse) { .fit-field input { min-height: 44px; font-size: var(--text-lg); } }

.uvtt-note {
  margin: 8px 0 0; font-size: var(--text-2xs); line-height: 1.45;
  color: var(--text-muted, #888);
}
.uvtt-note strong { color: var(--text-secondary, #aaa); }

.setting {
  display: flex; align-items: center; gap: 8px;
  margin-bottom: 6px; font-size: var(--text-xs); color: var(--text-secondary, #aaa);
}
.setting label { min-width: 120px; }
.setting input[type="range"] { flex: 1; accent-color: var(--accent, #7b5ea7); }
.setting input[type="checkbox"] { accent-color: var(--accent, #7b5ea7); }
.setting-val { min-width: 32px; text-align: right; font-size: var(--text-2xs); color: var(--text-muted, #666); }

.detect-btn {
  padding: 8px 20px;
  background: var(--accent, #7b5ea7); border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius); color: #fff; font-size: var(--text-base); font-weight: 500; cursor: pointer;
}
.detect-btn:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.detect-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.preview-count {
  margin: 6px 0 0; font-size: var(--text-xs); color: #ffdd00; font-weight: 500;
}

.status-msg {
  padding: 8px 12px; background: rgba(123,94,167,0.12);
  border: 1px solid rgba(123,94,167,0.3); border-radius: var(--border-radius);
  font-size: var(--text-sm); color: var(--accent-light, #9e7fcb); text-align: center;
}

.modal-actions {
  flex-shrink: 0; flex-wrap: wrap;
  display: flex; gap: 8px; padding: 12px 18px; justify-content: flex-end;
  border-top: 1px solid var(--border-color, #333);
}
.action-btn {
  padding: 6px 16px; border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); background: none; color: var(--text-secondary, #aaa);
  font-size: var(--text-sm); cursor: pointer;
}
.action-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.action-btn--primary {
  background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff;
}
.action-btn--primary:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.action-btn--primary:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
