<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { useFirebaseAuth } from '../../firebase.js';
import {
  listEditorMaps, loadEditorMap, deleteEditorMap,
  deserializeMapState, migrateV1toV2,
} from '../../api/editorMaps.js';
import type { EditorMapMeta, EditorMapData } from '../../api/editorMaps.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { isUvttPayload } from '../../engine/importers/UvttImporter.js';

const store = useMapEditorStore();
const { currentUser } = useFirebaseAuth();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'loaded', data: EditorMapData): void;
  (e: 'uvtt-file', file: File): void;
}>();

const maps = ref<(EditorMapMeta & { id: string })[]>([]);
const loading = ref(false);
const loadingMap = ref(false);
const error = ref('');
const status = ref('');

onMounted(async () => {
  if (!currentUser.value) {
    error.value = 'Sign in to load saved maps.';
    return;
  }
  loading.value = true;
  try {
    maps.value = await listEditorMaps();
  } catch (err) {
    console.error('Failed to list maps:', err);
    error.value = 'Failed to load map list.';
  } finally {
    loading.value = false;
  }
});

async function loadMap(mapId: string): Promise<void> {
  loadingMap.value = true;
  status.value = '';
  try {
    const data = await loadEditorMap(mapId);
    deserializeMapState(store, data);
    store.lastSavedAt = data.meta.updatedAt;
    emit('loaded', data);
    emit('close');
  } catch (err) {
    console.error('Failed to load map:', err);
    status.value = 'Failed to load map.';
  } finally {
    loadingMap.value = false;
  }
}

async function removeMap(mapId: string, name: string): Promise<void> {
  if (!(await confirmDialog({ title: `Delete "${name}"?`, message: 'This cannot be undone.', confirmLabel: 'Delete' }))) return;
  try {
    await deleteEditorMap(mapId);
    maps.value = maps.value.filter(m => m.id !== mapId);
    status.value = `Deleted "${name}"`;
  } catch (err) {
    console.error('Failed to delete map:', err);
    status.value = 'Failed to delete map.';
  }
}

function formatDate(ts: number): string {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

// ── JSON Import ──────────────────────────────────────────────────────────────

const fileInput = ref<HTMLInputElement>();

function triggerImport(): void {
  fileInput.value?.click();
}

async function onFileSelected(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  status.value = 'Importing...';
  try {
    const text = await file.text();
    const raw = JSON.parse(text);

    let data: EditorMapData;
    if (raw.version === 2 && raw.meta) {
      data = raw as EditorMapData;
    } else if (isUvttPayload(raw)) {
      // DungeonDraft & friends: hand the FILE to the page's canonical
      // UVTT importer — this modal used to run a second, divergent
      // reader (wrong 8-char light colors, no grid clamp; import audit).
      emit('uvtt-file', file);
      emit('close');
      return;
    } else if (raw.version === 1 || (raw.tiles && Array.isArray(raw.tiles))) {
      data = migrateV1toV2(raw);
    } else {
      status.value = 'Unrecognized map format.';
      return;
    }

    // Push undo before import
    store.pushUndo();
    deserializeMapState(store, data);
    store.mapId = null; // Don't overwrite an existing Firestore map

    status.value = `Imported "${data.meta.name}"`;
    setTimeout(() => {
      emit('loaded', data);
      emit('close');
    }, 600);
  } catch (err) {
    console.error('Import failed:', err);
    status.value = 'Failed to parse map file.';
  } finally {
    input.value = ''; // Reset file input
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @click.self="$emit('close')">
      <div class="load-modal">
        <div class="modal-header">
          <h3>Load Map</h3>
          <button class="modal-close" @click="$emit('close')">✕</button>
        </div>

        <div class="modal-body">
          <!-- Error state -->
          <div v-if="error" class="empty-state">{{ error }}</div>

          <!-- Loading spinner -->
          <div v-else-if="loading" class="empty-state">Loading saved maps...</div>

          <!-- Empty state -->
          <div v-else-if="maps.length === 0" class="empty-state">
            No saved maps yet. Create your first map!
          </div>

          <!-- Map list -->
          <div v-else class="map-list">
            <div
              v-for="map in maps"
              :key="map.id"
              class="map-item"
            >
              <div class="map-thumb">
                <img
                  v-if="map.thumbnailDataUrl"
                  :src="map.thumbnailDataUrl"
                  class="thumb-img"
                />
                <div v-else class="thumb-placeholder"><UiGlyph name="map" /></div>
              </div>
              <div class="map-info">
                <span class="map-name">{{ map.name || 'Untitled Map' }}</span>
                <span class="map-date">{{ formatDate(map.updatedAt) }}</span>
              </div>
              <div class="map-actions">
                <button
                  class="action-btn action-btn--load"
                  :disabled="loadingMap"
                  @click="loadMap(map.id)"
                >
                  Open
                </button>
                <button
                  class="action-btn action-btn--delete"
                  @click="removeMap(map.id, map.name)"
                >
                  ✕
                </button>
              </div>
            </div>
          </div>

          <!-- Import section -->
          <div class="import-section">
            <div class="section-divider" />
            <h4 class="section-title">Import from File</h4>
            <div class="import-row">
              <button class="import-btn" @click="triggerImport">
                Import map (.json / .uvtt / .dd2vtt)
              </button>
              <input
                ref="fileInput"
                type="file"
                accept=".json,.heroic4e.json,.uvtt,.dd2vtt,.df2vtt"
                style="display: none"
                @change="onFileSelected"
              />
            </div>
          </div>

          <div v-if="status" class="status-msg">{{ status }}</div>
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
.load-modal {
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  width: min(520px, 92vw);
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 32px rgba(0,0,0,0.5);
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 18px; border-bottom: 1px solid var(--border-color, #333);
  flex-shrink: 0;
}
.modal-header h3 { margin: 0; font-size: var(--text-lg); }
.modal-close {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; border-radius: var(--border-radius-sm);
}
.modal-close:hover { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }

.modal-body {
  padding: 14px 18px;
  overflow-y: auto;
  flex: 1;
}

.empty-state {
  padding: 28px 0;
  text-align: center;
  color: var(--text-muted, #888);
  font-size: var(--text-base);
}

.map-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 340px;
  overflow-y: auto;
}

.map-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius);
  transition: background 0.12s;
}
.map-item:hover { background: var(--bg-hover, #252830); }

.map-thumb {
  width: 56px; height: 40px;
  border-radius: var(--border-radius-sm);
  overflow: hidden;
  background: var(--bg-surface, #1a1d24);
  flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
}
.thumb-img { width: 100%; height: 100%; object-fit: cover; }
.thumb-placeholder { font-size: var(--text-lg2); opacity: 0.4; }

.map-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.map-name {
  font-size: var(--text-base);
  font-weight: 500;
  color: var(--text-primary, #e8e8e8);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.map-date {
  font-size: var(--text-2xs);
  color: var(--text-muted, #666);
}

.map-actions {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.action-btn {
  padding: 4px 12px;
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  background: none;
  color: var(--text-secondary, #aaa);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: all 0.12s;
}
.action-btn:hover:not(:disabled) {
  background: var(--bg-hover, #2a2d35);
  color: var(--text-primary, #e8e8e8);
}
.action-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.action-btn--load {
  background: var(--accent, #7b5ea7);
  border-color: var(--accent, #7b5ea7);
  color: #fff;
}
.action-btn--load:hover:not(:disabled) {
  background: var(--accent-light, #9e7fcb);
  border-color: var(--accent-light, #9e7fcb);
}

.action-btn--delete {
  width: 28px;
  padding: 4px;
  text-align: center;
}
.action-btn--delete:hover {
  background: rgba(220, 60, 60, 0.15);
  border-color: var(--accent-red);
  color: var(--accent-red);
}

/* Import section */
.import-section {
  margin-top: 8px;
}
.section-divider {
  height: 1px;
  background: var(--border-color, #333);
  margin: 10px 0 12px;
}
.section-title {
  margin: 0 0 8px;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary, #aaa);
}
.import-row {
  display: flex;
  gap: 8px;
}
.import-btn {
  padding: 6px 14px;
  background: none;
  border: 1px dashed var(--border-color, #444);
  border-radius: var(--border-radius);
  color: var(--text-secondary, #aaa);
  font-size: var(--text-sm);
  cursor: pointer;
  transition: all 0.15s;
}
.import-btn:hover {
  border-color: var(--accent, #7b5ea7);
  color: var(--accent-light, #9e7fcb);
  background: rgba(123, 94, 167, 0.08);
}

.status-msg {
  margin-top: 10px;
  padding: 8px 12px;
  background: rgba(123, 94, 167, 0.12);
  border: 1px solid rgba(123, 94, 167, 0.3);
  border-radius: var(--border-radius);
  font-size: var(--text-sm);
  color: var(--accent-light, #9e7fcb);
  text-align: center;
}

@media (max-width: 767px) {
  .load-modal {
    width: 95vw;
    max-height: 85vh;
    overflow-y: auto;
  }
  .map-item { min-height: 44px; }
  .action-btn { min-height: 44px; }
}
</style>
