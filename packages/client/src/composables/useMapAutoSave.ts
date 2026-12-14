/**
 * localStorage auto-save for the map editor.
 * Saves every 5 seconds when changes are detected.
 * Works for both signed-in and anonymous users.
 */

import { ref, onMounted, onUnmounted } from 'vue';
import { useMapEditorStore } from '../stores/mapEditor.js';
import { useLayerTreeStore } from '../stores/layerTree.js';
import { serializeMapState, deserializeMapState } from '../api/editorMaps.js';
import type { EditorMapData } from '../api/editorMaps.js';

const STORAGE_KEY = 'heroic4e_map_editor_autosave';
const AUTOSAVE_INTERVAL_MS = 5000;

export function useMapAutoSave() {
  const store = useMapEditorStore();
  const treeStore = useLayerTreeStore();
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let lastSaveHash = '';

  /** When the editor state was last confirmed persisted — drives the
   *  "✓ Saved" chip. Updated on clean checks too: unchanged state is
   *  still saved state. */
  const lastSavedAt = ref<number | null>(null);

  /**
   * Save current state to localStorage.
   * Only writes if state has changed since last save.
   */
  function saveToLocalStorage(): void {
    try {
      const data = serializeMapState(store, treeStore.nodes);
      const json = JSON.stringify(data);

      // Compare full JSON length as a change proxy — catches all mutations
      if (json.length === lastSaveHash.length && json === lastSaveHash) {
        lastSavedAt.value = Date.now();
        return;
      }

      localStorage.setItem(STORAGE_KEY, json);
      lastSaveHash = json;
      lastSavedAt.value = Date.now();
    } catch (err) {
      // localStorage might be full or disabled
      console.warn('Auto-save to localStorage failed:', err);
    }
  }

  /**
   * Restore state from localStorage if available.
   * Returns true if state was restored.
   */
  function restoreFromLocalStorage(): boolean {
    try {
      const json = localStorage.getItem(STORAGE_KEY);
      if (!json) return false;

      const data = JSON.parse(json) as EditorMapData;
      if (!data.version || !data.meta) return false;

      deserializeMapState(store, data);
      // Tree state rides the same snapshot — custom groups and item names
      // (renamed lights) previously vanished on autosave restore.
      treeStore.rebuildFromStore();
      treeStore.restoreGroups(
        data.layerTreeGroups ?? undefined,
        data.layerTreeItemGroups ?? undefined,
        data.layerTreeItemLabels ?? undefined,
      );
      return true;
    } catch (err) {
      console.warn('Failed to restore from localStorage:', err);
      return false;
    }
  }

  /** Clear the auto-save (e.g., after loading a new map or explicit discard). */
  function clearAutoSave(): void {
    localStorage.removeItem(STORAGE_KEY);
    lastSaveHash = '';
  }

  onMounted(() => {
    intervalId = setInterval(saveToLocalStorage, AUTOSAVE_INTERVAL_MS);
  });

  onUnmounted(() => {
    if (intervalId) clearInterval(intervalId);
  });

  return {
    saveToLocalStorage,
    restoreFromLocalStorage,
    clearAutoSave,
    lastSavedAt,
  };
}
