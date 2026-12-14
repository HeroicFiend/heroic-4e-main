<script setup lang="ts">
import { ref, computed, onMounted, watch, inject } from 'vue';
import { storeToRefs } from 'pinia';
import { useLayerTreeStore } from '../../stores/layerTree.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { useLayerTreeSearch } from '../../composables/useLayerTreeSearch.js';
import { useLayerTreeKeyboard } from '../../composables/useLayerTreeKeyboard.js';
import type { MapEditorEngine } from '../../engine/MapEditorEngine.js';
import LayerTreeNode from './LayerTreeNode.vue';

const treeStore = useLayerTreeStore();
const mapStore = useMapEditorStore();
const getEngine = inject<() => MapEditorEngine | null>('getEngine', () => null);

// Search — pass a real Ref: treeStore.nodes is the UNWRAPPED Map on the store
// instance, and the composable reads nodes.value (undefined on a raw Map).
const { nodes: treeNodesRef } = storeToRefs(treeStore);
const { searchQuery, filteredNodeIds } = useLayerTreeSearch(treeNodesRef);

// Keyboard navigation
const { focusedNodeId, onKeyDown } = useLayerTreeKeyboard(treeStore);

// Filtered flat list (respects search + item type filters)
const displayList = computed(() => {
  let list = treeStore.flatList;

  // Apply search filter
  const fids = filteredNodeIds.value;
  if (fids) {
    list = list.filter(entry => fids.has(entry.node.id));
  }

  // Apply item type filter (tree-only, doesn't affect canvas)
  const hidden = treeStore.hiddenItemTypes;
  if (hidden.size > 0) {
    list = list.filter(entry => {
      if (entry.node.type === 'item' && entry.node.itemType && hidden.has(entry.node.itemType)) return false;
      return true;
    });
  }

  return list;
});

const ITEM_TYPE_FILTERS = [
  { type: 'wall', icon: '│', label: 'Walls' },
  { type: 'door', icon: '🚪', label: 'Doors' },
  { type: 'object', icon: '📦', label: 'Objects' },
  { type: 'light', icon: '💡', label: 'Lights' },
  { type: 'token', icon: '🎭', label: 'Tokens' },
  { type: 'zone', icon: '◈', label: 'Zones' },
  { type: 'marker', icon: '◆', label: 'Markers' },
];

onMounted(() => {
  treeStore.rebuildFromStore();
});

// Sync tree selection → canvas highlights
watch(
  () => [...treeStore.selectedNodeIds],
  (selectedIds) => {
    const engine = getEngine();
    if (!engine) return;

    const items: Array<{ layerId: string; itemId: string }> = [];
    for (const nodeId of selectedIds) {
      const node = treeStore.nodes.get(nodeId);
      if (!node) continue;

      if (node.type === 'item' && node.itemId) {
        items.push({ layerId: node.layerId, itemId: node.itemId });
      } else if (node.type === 'group') {
        // Highlight all items in the group
        for (const desc of treeStore.getDescendants(nodeId)) {
          if (desc.type === 'item' && desc.itemId) {
            items.push({ layerId: desc.layerId, itemId: desc.itemId });
          }
        }
      }
    }
    engine.highlightItems(items);
  },
  { deep: true },
);

// Rebuild tree whenever item arrays change (add/remove/undo)
watch(
  () => [
    mapStore.walls.length, mapStore.doors.length, mapStore.objects.length,
    mapStore.lights.length, mapStore.effects.length, mapStore.labels.length,
    mapStore.terrainMarkers.length, mapStore.tokens.length,
  ],
  () => treeStore.rebuildFromStore(),
);

// ── New Group ───────────────────────────────────────────────────────────────

const showGroupInput = ref(false);
const newGroupName = ref('');
const groupInputRef = ref<HTMLInputElement>();

// Determine which layer to add the group to (the active layer)
const activeLayerNodeId = computed(() => `layer:${mapStore.activeLayerId}`);

function startNewGroup(): void {
  showGroupInput.value = true;
  newGroupName.value = '';
  setTimeout(() => groupInputRef.value?.focus(), 50);
}

function commitNewGroup(): void {
  const name = newGroupName.value.trim();
  if (name) {
    treeStore.createGroup(activeLayerNodeId.value, name);
    // Auto-expand the parent layer so the new group is visible
    const layerNode = treeStore.nodes.get(activeLayerNodeId.value);
    if (layerNode && !layerNode.expanded) {
      treeStore.toggleExpanded(activeLayerNodeId.value);
    }
  }
  showGroupInput.value = false;
  newGroupName.value = '';
}

function cancelNewGroup(): void {
  showGroupInput.value = false;
  newGroupName.value = '';
}
</script>

<template>
  <div class="layer-tree-panel" tabindex="0" @keydown="onKeyDown">
    <div class="panel-header">
      <span>Layers</span>
      <div class="header-actions">
        <button class="hdr-btn" title="Collapse all" @click="treeStore.collapseAll()">⊟</button>
        <button class="hdr-btn" title="Expand all" @click="treeStore.expandAll()">⊞</button>
        <button class="hdr-btn" title="New group" @click="startNewGroup">+</button>
      </div>
    </div>

    <!-- Search -->
    <div class="tree-search-row">
      <input
        v-model="searchQuery"
        class="tree-search-input"
        placeholder="Search items..."
      />
      <button v-if="searchQuery" class="search-clear" @click="searchQuery = ''">✕</button>
    </div>

    <!-- Item type filter buttons -->
    <div class="type-filter-row">
      <button
        v-for="f in ITEM_TYPE_FILTERS"
        :key="f.type"
        class="type-filter-btn"
        :class="{ dimmed: treeStore.hiddenItemTypes.has(f.type) }"
        :title="(treeStore.hiddenItemTypes.has(f.type) ? 'Show ' : 'Hide ') + f.label + ' in tree'"
        @click="treeStore.toggleItemTypeFilter(f.type)"
      ><UiGlyph :glyph="f.icon" /></button>
    </div>

    <!-- New group input -->
    <div v-if="showGroupInput" class="new-group-row">
      <span class="new-group-icon"><UiGlyph name="folder" /></span>
      <input
        ref="groupInputRef"
        v-model="newGroupName"
        class="new-group-input"
        placeholder="Group name..."
        @keydown.enter="commitNewGroup"
        @keydown.escape="cancelNewGroup"
        @blur="commitNewGroup"
      />
    </div>

    <div class="tree-scroll">
      <LayerTreeNode
        v-for="entry in displayList"
        :key="entry.node.id"
        :node="entry.node"
        :depth="entry.depth"
        :focused="focusedNodeId === entry.node.id"
        :selected="treeStore.selectedNodeIds.has(entry.node.id)"
      />
      <div v-if="displayList.length === 0 && searchQuery" class="empty-hint">
        No items match "{{ searchQuery }}"
      </div>
      <div v-else-if="displayList.length === 0" class="empty-hint">
        No layers loaded.
      </div>
    </div>

    <!-- Status bar -->
    <div class="tree-status">
      <span>{{ treeStore.selectionStatus }}</span>
      <span v-if="treeStore.soloNodeId" class="solo-badge" @click="treeStore.toggleSolo(treeStore.soloNodeId!)">SOLO</span>
    </div>
  </div>
</template>

<style scoped>
.layer-tree-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  /* Never collapse to 0 when a sibling panel (Properties) wants the whole
     sidebar — a 0-height flex item still paints its overflow on top of it. */
  min-height: 160px;
  overflow: hidden;
}
.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px 4px;
  font-size: var(--text-xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted, #666);
  flex-shrink: 0;
}
.tree-search-row {
  display: flex;
  align-items: center;
  padding: 2px 8px 4px;
  gap: 4px;
  flex-shrink: 0;
}
.tree-search-input {
  flex: 1;
  min-height: var(--editor-control-h, 28px);
  box-sizing: border-box;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 3px 6px;
  font-size: var(--text-xs);
 
}
.tree-search-input:focus { border-color: var(--accent, #7b5ea7); }
.tree-search-input::placeholder { color: var(--text-muted, #555); }
.search-clear {
  background: none; border: none; color: var(--text-muted, #666);
  cursor: pointer; font-size: var(--text-3xs); padding: 2px 4px; border-radius: var(--border-radius-sm);
}
.search-clear:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }

.header-actions { display: flex; gap: 2px; }
.hdr-btn {
  width: var(--editor-control-h, 28px); height: var(--editor-control-h, 28px);
  display: flex; align-items: center; justify-content: center;
  background: none; border: 1px solid transparent;
  border-radius: var(--border-radius-sm); color: var(--text-muted, #666);
  font-size: var(--text-xs); cursor: pointer; line-height: 1;
}
.hdr-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); border-color: var(--border-color, #2a2d35); }

.type-filter-row {
  display: flex; gap: 1px; padding: 0 8px 4px; flex-shrink: 0;
}
.type-filter-btn {
  flex: 1; height: var(--editor-control-h, 28px);
  display: flex; align-items: center; justify-content: center;
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm); font-size: var(--text-2xs); cursor: pointer;
  color: var(--text-secondary, #aaa);
}
.type-filter-btn:hover { background: var(--bg-hover, #252830); }
.type-filter-btn.dimmed { opacity: 0.25; }

.tree-status {
  display: flex; align-items: center; justify-content: space-between;
  padding: 4px 10px; flex-shrink: 0;
  font-size: var(--text-2xs); color: var(--text-muted, #555);
  border-top: 1px solid var(--border-color, #2a2d35);
}
.solo-badge {
  padding: 1px 6px; background: var(--accent-amber); color: #000;
  border-radius: var(--border-radius-sm); font-size: var(--text-3xs); font-weight: 700;
  cursor: pointer; letter-spacing: 0.05em;
}
.solo-badge:hover { background: #f0c040; }

.new-group-btn {
  width: 24px; height: 24px;
  display: flex; align-items: center; justify-content: center;
  background: none; border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-sm); color: var(--text-muted, #666);
  font-size: var(--text-base); cursor: pointer; line-height: 1;
}
.new-group-btn:hover {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
  border-color: var(--accent, #7b5ea7);
}
.new-group-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px 4px;
  flex-shrink: 0;
}
.new-group-icon { font-size: var(--text-xs); }
.new-group-input {
  flex: 1;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 3px 6px;
  font-size: var(--text-2xs);
 
}
.tree-scroll {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}
.empty-hint {
  padding: 16px 10px;
  font-size: var(--text-xs);
  color: var(--text-muted, #666);
  text-align: center;
}
</style>
