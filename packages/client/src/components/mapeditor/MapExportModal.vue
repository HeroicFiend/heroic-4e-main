<script setup lang="ts">
import { ref, inject } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { useLayerTreeStore } from '../../stores/layerTree.js';
import type { MapEditorEngine } from '../../engine/MapEditorEngine.js';
import { buildUvtt } from '../../export/exportUvtt.js';
import { serializeMapState } from '../../api/editorMaps.js';
import { ART_CREDIT } from '@site-art/credits.js';
import { artPackInstalled } from '../../data/artPack.js';
import { siteLabel } from '../../site.js';

// The map art's credit comes with the licensed art pack (site-art/credits.ts). A copy without the pack draws no art
// of theirs, so its exports carry no credit to them and the licence note below is not shown.
const artCredit = artPackInstalled ? ART_CREDIT : null;

defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();

const store = useMapEditorStore();
const getEngine = inject<() => MapEditorEngine | null>('getEngine', () => null);

const status = ref('');
const working = ref(false);

// PNG export options
const includeGrid     = ref(true);
const includeFog      = ref(false);
const includeLighting = ref(true);
const includeZones    = ref(true);
const includeTokens   = ref(true);

// Image resolution (pixels per grid square). 0 = the map's native render
// size — which on Retina displays is DOUBLE the on-screen size, the cause
// of surprise 10 MB exports. 70 matches what Dungeondraft-family tools ship.
const RESOLUTIONS = [
  { value: 70, label: 'Compact — 70 px/square (Roll20-ready: upload and set grid 70px, squares align 1:1)' },
  { value: 100, label: 'Standard — 100 px/square' },
  { value: 140, label: 'High — 140 px/square' },
  { value: 0, label: 'Original render size (largest)' },
];
const pngResolution = ref(100);
const uvttResolution = ref(70);
// JPEG plate is ~10× smaller for painterly art; the importing VTT doesn't care.
const uvttSmallFile = ref(true);

function close(): void {
  emit('update:modelValue', false);
  status.value = '';
}

async function exportPNG(): Promise<void> {
  const engine = getEngine();
  if (!engine) { status.value = 'Engine not ready.'; return; }

  working.value = true;
  status.value = 'Rendering...';

  try {
    const dataUrl = await engine.exportToPng({
      includeGrid: includeGrid.value,
      includeFog: includeFog.value,
      includeLighting: includeLighting.value,
      includeZones: includeZones.value,
      includeTokens: includeTokens.value,
      pixelsPerGrid: pngResolution.value || undefined,
    });

    // Add watermark to the exported image
    const watermarked = await addWatermark(dataUrl);

    const a = document.createElement('a');
    a.href = watermarked;
    a.download = `${store.mapName || 'heroic4e-map'}.png`;
    a.click();

    status.value = 'PNG downloaded!';
  } catch (err) {
    console.error('PNG export failed:', err);
    status.value = 'PNG export failed.';
  } finally {
    working.value = false;
  }
}

/**
 * Export as Universal VTT (.dd2vtt): embedded map image plus real wall,
 * door, and light data. Imports into Foundry (Universal Battlemap Importer),
 * Arkenforge, and other UVTT-aware tools as live VTT entities.
 */
async function exportUVTT(): Promise<void> {
  const engine = getEngine();
  if (!engine) { status.value = 'Engine not ready.'; return; }

  working.value = true;
  status.value = 'Rendering...';
  try {
    // Clean plate: no grid/fog/tokens — the importing VTT draws its own.
    const ppg = uvttResolution.value || store.cellSize;
    const dataUrl = await engine.exportToPng({
      includeGrid: false,
      includeFog: false,
      includeLighting: false,
      includeZones: false,
      includeTokens: false,
      pixelsPerGrid: ppg,
      format: uvttSmallFile.value ? 'jpeg' : 'png',
    });
    const watermarked = await addWatermark(dataUrl, uvttSmallFile.value ? 'jpeg' : 'png');
    const imageBase64 = watermarked.replace(/^data:image\/(png|jpeg);base64,/, '');

    const doc = buildUvtt({
      gridWidth: store.gridWidth,
      gridHeight: store.gridHeight,
      cellSize: store.cellSize,
      walls: store.walls,
      doors: store.doors,
      lights: store.lights,
      imageBase64,
      pixelsPerGrid: ppg,
    });

    const blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${store.mapName || 'heroic4e-map'}.dd2vtt`;
    a.click();
    URL.revokeObjectURL(a.href);

    status.value = 'Universal VTT file downloaded!';
  } catch (err) {
    console.error('UVTT export failed:', err);
    status.value = 'UVTT export failed.';
  } finally {
    working.value = false;
  }
}

/** Full-fidelity backup: the exact save-format JSON (terrain, walls,
 *  objects incl. overlays, tokens, fog, zones, labels, ambient lighting,
 *  background). Drop it back onto the canvas to restore — works across
 *  accounts, no cloud save needed. */
function exportMapJson(): void {
  try {
    const treeStore = useLayerTreeStore();
    const data = serializeMapState(store, treeStore.nodes);
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${store.mapName || 'heroic4e-map'}.heroic4e-map.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    status.value = 'Map file downloaded — drop it on any map canvas to restore.';
  } catch (err) {
    console.error('Map JSON export failed:', err);
    status.value = 'Map export failed.';
  }
}

/**
 * Add a watermark to an exported image.
 * Draws attribution text in the bottom-right corner.
 */
async function addWatermark(dataUrl: string, format: 'png' | 'jpeg' = 'png'): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = reject; });

  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d')!;

  // Draw the map
  ctx.drawImage(img, 0, 0);

  // Watermark background strip
  const stripHeight = 22;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(0, canvas.height - stripHeight, canvas.width, stripHeight);

  // Watermark text
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    artCredit ? `Made with Heroic4e  •  ${artCredit.line}` : 'Made with Heroic4e',
    8,
    canvas.height - stripHeight / 2,
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.font = '10px sans-serif';
  ctx.fillText(
    siteLabel(),
    canvas.width - 8,
    canvas.height - stripHeight / 2,
  );

  // Preserve the source encoding — re-encoding a JPEG plate as PNG would
  // silently undo the whole small-file option.
  return format === 'jpeg' ? canvas.toDataURL('image/jpeg', 0.85) : canvas.toDataURL('image/png');
}
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue" class="modal-backdrop" @click.self="close">
      <div class="export-modal">
        <div class="modal-header">
          <h3>Export Map</h3>
          <button class="modal-close" @click="close">✕</button>
        </div>

        <div class="modal-body">
          <!-- PNG -->
          <div class="export-section">
            <h4 class="section-title">PNG Image</h4>
            <p class="section-desc">
              Export your map as an image for sharing in Discord, session recaps, or printing.
              Includes an attribution watermark.
            </p>

            <div class="checkbox-group">
              <label><input type="checkbox" v-model="includeGrid" /> Grid lines</label>
              <label><input type="checkbox" v-model="includeFog" /> Fog of war</label>
              <label><input type="checkbox" v-model="includeLighting" /> Lighting</label>
              <label><input type="checkbox" v-model="includeZones" /> Zone overlays</label>
              <label><input type="checkbox" v-model="includeTokens" /> Tokens</label>
            </div>

            <label class="res-row">
              <span>Resolution</span>
              <select v-model.number="pngResolution" class="res-select">
                <option v-for="r in RESOLUTIONS" :key="r.value" :value="r.value">{{ r.label }}</option>
              </select>
            </label>
            <div class="res-guide">
              <span class="res-guide-title">Picking for a specific tool?</span>
              <span><strong>Roll20:</strong> Compact 70 — matches Roll20's 70 px grid exactly</span>
              <span><strong>Owlbear Rodeo:</strong> High 140 — close to its 150 px grid</span>
              <span><strong>Discord / recaps:</strong> Standard 100</span>
              <span><strong>Printing:</strong> Original render size</span>
            </div>

            <button class="export-btn" :disabled="working" @click="exportPNG">
              {{ working ? 'Rendering...' : 'Download PNG' }}
            </button>
          </div>

          <!-- Universal VTT -->
          <div class="export-section">
            <h4 class="section-title">Universal VTT (.dd2vtt)</h4>
            <p class="section-desc">
              Map image plus real walls, doors, and lights. Import into Foundry
              (Universal Battlemap Importer module), Arkenforge, and other
              UVTT-aware tools — line of sight works out of the box.
            </p>

            <label class="res-row">
              <span>Map image resolution</span>
              <select v-model.number="uvttResolution" class="res-select">
                <option v-for="r in RESOLUTIONS" :key="r.value" :value="r.value">{{ r.label }}</option>
              </select>
            </label>
            <label class="res-check">
              <input type="checkbox" v-model="uvttSmallFile" />
              Smaller file (JPEG map image) — recommended; some importers reject very large files
            </label>
            <div class="res-guide">
              <span class="res-guide-title">Picking for a specific tool?</span>
              <span><strong>Foundry (Universal Battlemap Importer):</strong> Compact 70 + smaller file — imports fastest, walls and lights carry over</span>
              <span><strong>Arkenforge / other UVTT tools:</strong> Compact 70 or Standard 100</span>
              <span><strong>Zoomed-in play on large screens:</strong> Standard 100 or High 140</span>
            </div>

            <button class="export-btn" :disabled="working" @click="exportUVTT">
              {{ working ? 'Rendering...' : 'Download .dd2vtt' }}
            </button>
          </div>

          <!-- Native full-fidelity backup -->
          <div class="export-section">
            <h4 class="section-title">Heroic4e Map File (.json)</h4>
            <p class="section-desc">
              The complete map, exactly as saved — terrain, walls, doors, objects
              and overlays, tokens, fog, zones, labels, and lighting. Drop the
              file onto any map canvas to restore it: your backup, or a map you
              hand to another DM.
            </p>
            <button class="export-btn" :disabled="working" @click="exportMapJson">
              Download map file
            </button>
          </div>

          <div v-if="artCredit" class="asset-notice">
            <p>
              Map assets are provided by
              <a :href="artCredit.href" target="_blank" rel="noopener noreferrer">{{ artCredit.name }}</a>
              under a special license for Heroic4e. Exported images include attribution
              and may not be used to extract or redistribute individual assets.
            </p>
          </div>

          <div v-if="status" class="export-status">{{ status }}</div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed; inset: 0; background: rgba(0,0,0,0.7);
  display: flex; align-items: center; justify-content: center; z-index: 2000;
}
.export-modal {
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  width: min(440px, 92vw);
  box-shadow: 0 8px 32px rgba(0,0,0,0.5);
  /* Taller than the phone viewport with no scroll = trapped modal
     ("no scroll bar so the only way to exit is reload").
     Cap to the dynamic viewport and let the body scroll. */
  max-height: 88dvh;
  display: flex;
  flex-direction: column;
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 18px; border-bottom: 1px solid var(--border-color, #333);
}
.modal-header h3 { margin: 0; font-size: var(--text-lg); }
.modal-close {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; border-radius: var(--border-radius-sm);
}
.modal-close:hover { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }

.modal-body { padding: 18px; display: flex; flex-direction: column; gap: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; }

.export-section { padding: 2px 0 12px; }
.section-title { margin: 0 0 4px; font-size: var(--text-base); font-weight: 600; }
.section-desc { margin: 0 0 10px; font-size: var(--text-sm); color: var(--text-muted, #888); line-height: 1.4; }

.checkbox-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-bottom: 12px;
}
.checkbox-group label {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--text-sm);
  color: var(--text-secondary, #aaa);
  cursor: pointer;
}
.checkbox-group input[type="checkbox"] {
  accent-color: var(--accent, #7b5ea7);
}

.res-row {
  display: flex; align-items: center; gap: 10px;
  margin: 10px 0 8px; font-size: var(--text-sm); color: var(--text-secondary, #bbb);
}
.res-select {
  flex: 1; min-width: 0;
  background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  padding: 5px 8px; font-size: var(--text-sm);
}
.res-check {
  display: flex; align-items: center; gap: 8px;
  margin: 0 0 10px; font-size: var(--text-xs); color: var(--text-secondary, #bbb);
}
.res-check input { accent-color: var(--accent-gold, #c9a227); }
.res-guide {
  display: flex; flex-direction: column; gap: 3px;
  margin: 0 0 12px; padding: 8px 10px;
  background: var(--bg-primary, #131315);
  border: 1px solid var(--border-primary, #2a2a2e);
  border-radius: var(--border-radius);
  font-size: var(--text-xs); color: var(--text-muted, #999); line-height: 1.45;
}
.res-guide-title { font-weight: 700; color: var(--text-secondary, #bbb); }
.res-guide strong { color: var(--text-secondary, #ccc); font-weight: 600; }

.export-btn {
  padding: 8px 20px;
  background: var(--accent, #7b5ea7); border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius); color: #fff; font-size: var(--text-base); cursor: pointer;
  font-weight: 500; transition: background 0.15s;
}
.export-btn:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.export-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.asset-notice {
  margin-top: 12px;
  padding: 10px 12px;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius);
}
.asset-notice p {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--text-muted, #777);
  line-height: 1.5;
}
.asset-notice a {
  color: var(--accent-light, #9e7fcb);
  text-decoration: underline;
}

.export-status {
  margin-top: 8px;
  padding: 8px 12px;
  background: rgba(123, 94, 167, 0.12);
  border: 1px solid rgba(123, 94, 167, 0.3);
  border-radius: var(--border-radius);
  font-size: var(--text-sm);
  color: var(--accent-light, #9e7fcb);
  text-align: center;
}

@media (max-width: 767px) {
  .export-modal {
    width: 95vw;
  }
  .export-btn { min-height: 44px; }
}
</style>
