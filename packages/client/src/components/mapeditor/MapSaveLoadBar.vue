<script setup lang="ts">
import { ref, computed, inject } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { useLayerTreeStore } from '../../stores/layerTree.js';
import { useFirebaseAuth, uploadMapBackground } from '../../firebase.js';
import {
  serializeMapState, createEditorMap, updateEditorMap,
} from '../../api/editorMaps.js';
import type { MapEditorEngine } from '../../engine/MapEditorEngine.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';

const store = useMapEditorStore();
const treeStore = useLayerTreeStore();
const { currentUser } = useFirebaseAuth();
const getEngine = inject<() => MapEditorEngine | null>('getEngine', () => null);

const emit = defineEmits<{
  (e: 'show-load'): void;
  (e: 'show-export'): void;
  (e: 'show-help'): void;
  (e: 'new-map'): void;
}>();

const saving = ref(false);
const saveStatus = ref('');

const isSignedIn = computed(() => !!currentUser.value);

const timeSinceSave = computed(() => {
  if (!store.lastSavedAt) return '';
  const diff = Date.now() - store.lastSavedAt;
  if (diff < 60_000) return 'Saved just now';
  const mins = Math.floor(diff / 60_000);
  return `Saved ${mins}m ago`;
});

async function save(): Promise<void> {
  if (!isSignedIn.value) {
    saveStatus.value = 'Sign in to save to cloud';
    return;
  }

  saving.value = true;
  saveStatus.value = '';

  try {
    // Set creator if not set
    if (!store.createdBy) {
      store.createdBy = currentUser.value!.uid;
    }

    // Imported backgrounds move to Storage on first cloud save — inline
    // data URLs count against Firestore's 1MiB doc limit and a big map
    // plus its walls can make the save itself fail. The store keeps the
    // download URL afterward, so later saves skip the upload. Upload
    // failure is non-fatal: the compressed inline fallback still fits.
    if (store.backgroundImageUrl?.startsWith('data:')) {
      try {
        store.backgroundImageUrl = await uploadMapBackground(store.backgroundImageUrl);
      } catch (e) {
        console.warn('Background upload failed — saving inline:', e);
      }
    }
    // Overlay objects with user images get the same treatment — several
    // inline map fragments could push the doc past the limit on their own.
    for (const obj of store.objects) {
      if (obj.imageUrl?.startsWith('data:')) {
        try {
          obj.imageUrl = await uploadMapBackground(obj.imageUrl);
        } catch (e) {
          console.warn('Object image upload failed — saving inline:', e);
        }
      }
    }

    const data = serializeMapState(store, treeStore.nodes);

    // Generate thumbnail
    const engine = getEngine();
    if (engine) {
      try {
        data.meta.thumbnailDataUrl = await engine.generateThumbnail(200, 150);
      } catch {
        // Thumbnail failure is non-fatal
      }
    }

    if (store.mapId) {
      await updateEditorMap(store.mapId, data);
    } else {
      const id = await createEditorMap(data);
      store.mapId = id;
    }

    store.lastSavedAt = Date.now();
    saveStatus.value = 'Saved!';
    setTimeout(() => { saveStatus.value = ''; }, 2000);
  } catch (err) {
    console.error('Save failed:', err);
    saveStatus.value = 'Save failed';
  } finally {
    saving.value = false;
  }
}

async function newMap(): Promise<void> {
  if (Object.keys(store.tiles).length > 0) {
    if (!(await confirmDialog({ title: 'Start a new map?', message: 'The current map is discarded unless it was saved.', confirmLabel: 'Discard' }))) return;
  }
  emit('new-map');
}
</script>

<template>
  <div class="save-load-bar">
    <button
      class="sl-btn sl-btn--save"
      :disabled="saving"
      title="Save map (Ctrl+S)"
      @click="save"
    >
      {{ saving ? 'Saving...' : 'Save' }}
    </button>

    <button
      class="sl-btn"
      title="Load a saved map"
      @click="$emit('show-load')"
    >
      Load
    </button>

    <button
      class="sl-btn"
      title="Export map"
      @click="$emit('show-export')"
    >
      Export
    </button>

    <button
      class="sl-btn"
      title="New blank map"
      @click="newMap"
    >
      New
    </button>

    <!-- Next to the map actions, not the far corner — a user found it only
         by accident there ("no one looks once they've entered Focus Mode"). -->
    <button
      class="sl-btn"
      title="Every tool and keyboard shortcut, in one place"
      @click="$emit('show-help')"
    >
      ? Help
    </button>

    <span v-if="saveStatus" class="save-status">{{ saveStatus }}</span>
    <span v-else-if="timeSinceSave" class="save-status save-status--dim">{{ timeSinceSave }}</span>
  </div>
</template>

<style scoped>
.save-load-bar {
  display: flex;
  align-items: center;
  gap: 4px;
}

.sl-btn {
  padding: 3px 10px;
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  background: none;
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted, #888);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
}
.sl-btn:hover:not(:disabled) {
  border-color: var(--text-secondary, #aaa);
  color: var(--text-primary, #e8e8e8);
}
.sl-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.sl-btn--save {
  background: var(--accent, #7b5ea7);
  border-color: var(--accent, #7b5ea7);
  color: #fff;
}
.sl-btn--save:hover:not(:disabled) {
  background: var(--accent-light, #9e7fcb);
  border-color: var(--accent-light, #9e7fcb);
  color: #fff;
}

.save-status {
  font-size: var(--text-2xs);
  color: var(--accent-light, #9e7fcb);
  white-space: nowrap;
  margin-left: 4px;
}
.save-status--dim {
  color: var(--text-muted, #666);
}
</style>
