<script setup lang="ts">
import { computed, ref, nextTick } from 'vue';
import { useLayerTreeStore } from '../../stores/layerTree.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import type { LayerTreeNode } from '../../engine/types.js';
import LayerTreeContextMenu from './LayerTreeContextMenu.vue';
import LayerTreeItemModal from './LayerTreeItemModal.vue';

const props = defineProps<{
  node: LayerTreeNode;
  depth: number;
  focused?: boolean;
  selected?: boolean;
}>();

const treeStore = useLayerTreeStore();
const mapStore = useMapEditorStore();

const isActiveLayer = computed(() =>
  props.node.type === 'layer' && mapStore.activeLayerId === props.node.layerId,
);

const childCount = computed(() => {
  if (props.node.type === 'item') return 0;
  return treeStore.getChildCount(props.node.id);
});

const hasChildren = computed(() =>
  props.node.type !== 'item' && childCount.value > 0,
);

function toggleExpand(): void {
  treeStore.toggleExpanded(props.node.id);
}

function toggleVisible(): void {
  treeStore.toggleNodeVisible(props.node.id);
}

function toggleLock(): void {
  treeStore.toggleNodeLocked(props.node.id);
}

function onRowClick(e: MouseEvent): void {
  if (props.node.type === 'layer') {
    mapStore.setActiveLayer(props.node.layerId);
  }
  // Multi-select support
  treeStore.selectNode(props.node.id, e.shiftKey, e.ctrlKey || e.metaKey);
}

// ── Context menu ────────────────────────────────────────────────────────────

const contextMenu = ref<{ x: number; y: number } | null>(null);

function onContextMenu(e: MouseEvent): void {
  e.preventDefault();
  contextMenu.value = { x: e.clientX, y: e.clientY };
}

function closeContextMenu(): void {
  contextMenu.value = null;
}

// ── Inline rename ───────────────────────────────────────────────────────────

const isEditing = ref(false);
const editLabel = ref('');
const editInput = ref<HTMLInputElement>();

function startRename(): void {
  closeContextMenu();
  isEditing.value = true;
  editLabel.value = props.node.label;
  nextTick(() => editInput.value?.select());
}

function commitRename(): void {
  isEditing.value = false;
  const trimmed = editLabel.value.trim();
  if (trimmed && trimmed !== props.node.label) {
    treeStore.renameNode(props.node.id, trimmed);
    // Also update underlying store data for tokens, zones, labels
    const mapStore2 = useMapEditorStore();
    if (props.node.itemType === 'token' && props.node.itemId) {
      const t = mapStore2.tokens.find(t => t.id === props.node.itemId);
      if (t) t.name = trimmed;
    } else if (props.node.itemType === 'zone' && props.node.itemId) {
      const z = mapStore2.effects.find(z => z.id === props.node.itemId);
      if (z) z.label = trimmed;
    } else if (props.node.itemType === 'label' && props.node.itemId) {
      const lb = mapStore2.labels.find(lb => lb.id === props.node.itemId);
      if (lb) lb.text = trimmed;
    }
  }
}

function cancelRename(): void {
  isEditing.value = false;
}

// ── Properties modal ────────────────────────────────────────────────────────

const showPropsModal = ref(false);

function onDoubleClick(): void {
  // Open properties modal for items and groups
  if (props.node.type === 'item' || props.node.type === 'group') {
    showPropsModal.value = true;
  }
}

// ── New group (from context menu) ───────────────────────────────────────────

const showGroupInput = ref(false);
const newGroupName = ref('');
const groupInput = ref<HTMLInputElement>();

function startNewSubgroup(): void {
  closeContextMenu();
  showGroupInput.value = true;
  newGroupName.value = '';
  nextTick(() => groupInput.value?.focus());
}

function commitSubgroup(): void {
  const name = newGroupName.value.trim();
  if (name) {
    treeStore.createGroup(props.node.id, name);
    if (!props.node.expanded) treeStore.toggleExpanded(props.node.id);
  }
  showGroupInput.value = false;
}

function cancelSubgroup(): void {
  showGroupInput.value = false;
}

// ── Drag and drop ───────────────────────────────────────────────────────────

const isDraggable = computed(() => props.node.type !== 'layer'); // layers can't be reordered
const localDropMode = ref<'before' | 'after' | 'inside' | null>(null);
const canAcceptChildren = computed(() => props.node.type === 'layer' || props.node.type === 'group');

function onDragStart(e: DragEvent): void {
  if (props.node.type === 'layer') { e.preventDefault(); return; }
  e.dataTransfer!.effectAllowed = 'move';
  e.dataTransfer!.setData('text/plain', props.node.id);
  treeStore.dragNodeId = props.node.id;
}

function onDragOver(e: DragEvent): void {
  if (!treeStore.dragNodeId) return;
  // Can't drop on itself
  if (treeStore.dragNodeId === props.node.id) return;
  // Can't cross layers
  const dragNode = treeStore.nodes.get(treeStore.dragNodeId);
  if (dragNode && dragNode.layerId !== props.node.layerId) return;

  e.preventDefault();
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const y = e.clientY - rect.top;
  const h = rect.height;

  if (canAcceptChildren.value && y > h * 0.25 && y < h * 0.75) {
    localDropMode.value = 'inside';
  } else if (y < h * 0.5) {
    localDropMode.value = 'before';
  } else {
    localDropMode.value = 'after';
  }
  treeStore.dropTarget = { nodeId: props.node.id, mode: localDropMode.value };
}

function onDragLeave(): void {
  localDropMode.value = null;
  if (treeStore.dropTarget?.nodeId === props.node.id) {
    treeStore.dropTarget = null;
  }
}

function onDrop(e: DragEvent): void {
  e.preventDefault();
  localDropMode.value = null;
  treeStore.executeDrop();
}

function onDragEnd(): void {
  localDropMode.value = null;
  treeStore.dragNodeId = null;
  treeStore.dropTarget = null;
}
</script>

<template>
  <div
    class="tree-row"
    :class="{
      'tree-row--layer': node.type === 'layer',
      'tree-row--group': node.type === 'group',
      'tree-row--item': node.type === 'item',
      'tree-row--hidden': !node.visible,
      'tree-row--active': isActiveLayer,
      'tree-row--focused': focused,
      'tree-row--selected': selected,
      'tree-row--dragging': treeStore.dragNodeId === node.id,
      'drop-before': localDropMode === 'before',
      'drop-after': localDropMode === 'after',
      'drop-inside': localDropMode === 'inside',
    }"
    :style="{ paddingLeft: (depth * 16 + 4) + 'px' }"
    :draggable="isDraggable"
    @click="onRowClick($event)"
    @dragstart="onDragStart"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @dragend="onDragEnd"
    @contextmenu.prevent="onContextMenu"
    @dblclick="onDoubleClick"
  >
    <!-- Expand chevron -->
    <button
      v-if="node.type !== 'item'"
      class="expand-btn"
      :class="{ 'has-children': hasChildren }"
      @click.stop="toggleExpand"
    >
      {{ hasChildren ? (node.expanded ? '▾' : '▸') : ' ' }}
    </button>
    <span v-else class="expand-spacer" />

    <!-- Visibility eye -->
    <button
      class="eye-btn"
      :class="{ dim: !node.visible }"
      :title="node.visible ? 'Hide' : 'Show'"
      @click.stop="toggleVisible"
    >
      <UiGlyph :name="node.visible ? 'eye' : 'eye-off'" />
    </button>

    <!-- Lock -->
    <button
      class="lock-btn"
      :class="node.locked ? 'is-locked' : 'is-unlocked'"
      :title="node.locked ? 'Unlock' : 'Lock'"
      @click.stop="toggleLock"
    >
      <UiGlyph :name="node.locked ? 'lock' : 'lock-open'" />
    </button>

    <!-- Color tag dot -->
    <span v-if="node.colorTag" class="color-tag" :class="'tag-' + node.colorTag" />

    <!-- Icon -->
    <span class="node-icon"><UiGlyph v-if="node.icon" :glyph="node.icon" /></span>

    <!-- Label (inline edit or display) -->
    <input
      v-if="isEditing"
      ref="editInput"
      v-model="editLabel"
      class="node-edit-input"
      @blur="commitRename"
      @keydown.enter="commitRename"
      @keydown.escape="cancelRename"
      @click.stop
    />
    <span v-else class="node-label">{{ node.label }}</span>

    <!-- Child count badge -->
    <span v-if="childCount > 0" class="child-count">{{ childCount }}</span>
  </div>

  <!-- Inline subgroup input (shown after context menu "New Subgroup") -->
  <div v-if="showGroupInput" class="subgroup-input-row" :style="{ paddingLeft: ((depth + 1) * 16 + 4) + 'px' }">
    <span class="subgroup-icon"><UiGlyph name="folder" /></span>
    <input
      ref="groupInput"
      v-model="newGroupName"
      class="node-edit-input"
      placeholder="Group name..."
      @keydown.enter="commitSubgroup"
      @keydown.escape="cancelSubgroup"
      @blur="commitSubgroup"
    />
  </div>

  <!-- Context menu -->
  <LayerTreeContextMenu
    v-if="contextMenu"
    :node="node"
    :x="contextMenu.x"
    :y="contextMenu.y"
    @close="closeContextMenu"
    @rename="startRename"
    @new-group="startNewSubgroup"
  />

  <!-- Properties modal (double-click) -->
  <LayerTreeItemModal
    v-if="showPropsModal"
    :node="node"
    @close="showPropsModal = false"
  />
</template>

<style scoped>
.tree-row {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 30px;
  padding-right: 6px;
  cursor: pointer;
  transition: background 0.1s;
  user-select: none;
}
.tree-row--layer,
.tree-row--group {
  height: 30px;
  font-weight: 600;
}
.tree-row:hover {
  background: var(--bg-hover, #252830);
}
.tree-row--active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 12%, transparent);
  border-left: 3px solid var(--accent, #7b5ea7);
}
.tree-row--selected {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 18%, transparent);
}
.tree-row--focused {
  outline: 1px solid color-mix(in srgb, var(--accent, #7b5ea7) 50%, transparent);
  outline-offset: -1px;
}
.tree-row--hidden {
  opacity: 0.4;
}
.tree-row--dragging {
  opacity: 0.3;
}
.tree-row.drop-before {
  border-top: 2px solid var(--accent, #7b5ea7);
}
.tree-row.drop-after {
  border-bottom: 2px solid var(--accent, #7b5ea7);
}
.tree-row.drop-inside {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 18%, transparent);
}

/* Expand button */
.expand-btn {
  width: 20px;
  height: var(--editor-row-control, 24px);
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: none;
  color: var(--text-muted, #666);
  font-size: var(--text-xs);
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  border-radius: var(--border-radius-sm);
}
.expand-btn.has-children:hover {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
}
.expand-spacer {
  width: 16px;
  flex-shrink: 0;
}

/* Eye toggle */
.eye-btn {
  width: 24px;
  height: var(--editor-row-control, 24px);
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: none;
  font-size: var(--text-xs);
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary, #aaa);
}
.eye-btn:hover { background: var(--bg-hover, #252830); }
.eye-btn.dim { opacity: 0.3; }

/* Lock toggle */
.lock-btn {
  width: 24px;
  height: var(--editor-row-control, 24px);
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: none;
  font-size: var(--text-xs);
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  border-radius: var(--border-radius-sm);
}
.lock-btn:hover { background: var(--bg-hover, #252830); }
.lock-btn.is-unlocked { opacity: 0.2; }
.lock-btn.is-locked { color: var(--accent-amber); opacity: 1; }

/* Color tag dot */
.color-tag {
  width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0;
}
.tag-red { background: var(--accent-red); }
.tag-orange { background: var(--accent-amber); }
.tag-yellow { background: #ed0; }
.tag-green { background: #4c4; }
.tag-blue { background: #48f; }
.tag-purple { background: #a6f; }

/* Icon */
.node-icon {
  font-size: var(--text-xs);
  width: 16px;
  text-align: center;
  flex-shrink: 0;
}

/* Label */
.node-label {
  flex: 1;
  font-size: var(--text-sm);
  color: var(--text-primary, #e8e8e8);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.tree-row--item .node-label {
  font-weight: 400;
  color: var(--text-secondary, #aaa);
  font-size: var(--text-xs);
}

/* Inline edit input */
.node-edit-input {
  flex: 1;
  min-width: 0;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 1px 4px;
  font-size: var(--text-xs);
 
}

/* Subgroup input row */
.subgroup-input-row {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding-right: 6px;
}
.subgroup-icon { font-size: var(--text-2xs); }

/* Child count badge */
.child-count {
  margin-left: auto;
  padding: 0 5px;
  font-size: var(--text-3xs);
  font-weight: 600;
  color: var(--text-muted, #555);
  background: var(--bg-surface, #191c22);
  border-radius: var(--border-radius-md);
  line-height: 1.4;
  flex-shrink: 0;
}
</style>
