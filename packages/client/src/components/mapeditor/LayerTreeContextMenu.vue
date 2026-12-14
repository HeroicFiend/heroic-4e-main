<script setup lang="ts">
import { promptDialog } from '../../composables/useConfirmDialog.js';
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue';
import { useLayerTreeStore } from '../../stores/layerTree.js';
import type { LayerTreeNode } from '../../engine/types.js';

const props = defineProps<{
  node: LayerTreeNode;
  x: number;
  y: number;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'rename'): void;
  (e: 'new-group'): void;
}>();

const treeStore = useLayerTreeStore();
const menuRef = ref<HTMLDivElement>();

interface MenuItem {
  label: string;
  icon?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  action: () => void;
}

const multiSelected = computed(() => treeStore.selectedNodeIds.size > 1 && treeStore.selectedNodeIds.has(props.node.id));

const items = computed((): MenuItem[] => {
  const list: MenuItem[] = [];

  const TAG_COLORS: Array<{ value: import('../../engine/types.js').TreeColorTag; label: string }> = [
    { value: 'red', label: '🔴 Red' }, { value: 'orange', label: '🟠 Orange' },
    { value: 'yellow', label: '🟡 Yellow' }, { value: 'green', label: '🟢 Green' },
    { value: 'blue', label: '🔵 Blue' }, { value: 'purple', label: '🟣 Purple' },
    { value: null, label: '⚪ None' },
  ];

  // Multi-select actions
  if (multiSelected.value) {
    const count = treeStore.selectedNodeIds.size;
    list.push({
      label: `Group ${count} Items`,
      icon: '📁',
      action: async () => { emit('close'); const name = await promptDialog({ title: 'Group the selection', message: 'A name for the group.', input: {}, confirmLabel: 'Group' }); if (name?.trim()) treeStore.groupSelected(name.trim()); },
    });
    list.push({
      label: `Set Opacity...`,
      action: async () => { emit('close'); const v = await promptDialog({ title: 'Opacity', message: 'From 0 (invisible) to 100 (solid).', input: { initial: '100' }, confirmLabel: 'Set' }); if (v) treeStore.setSelectedOpacity(Math.min(1, Math.max(0, parseInt(v) / 100))); },
    });
    list.push({ label: '', separator: true, action: () => {} });
    list.push({ label: `Hide ${count} Items`, action: () => { treeStore.hideSelected(); emit('close'); } });
    list.push({ label: `Lock ${count} Items`, action: () => { treeStore.lockSelected(); emit('close'); } });
    list.push({ label: '', separator: true, action: () => {} });
    for (const tag of TAG_COLORS) {
      list.push({ label: `Tag ${tag.label}`, action: () => { treeStore.setSelectedColorTag(tag.value); emit('close'); } });
    }
    list.push({ label: '', separator: true, action: () => {} });
    list.push({ label: `Delete ${count} Items`, icon: '🗑', danger: true, action: () => { treeStore.deleteSelected(); emit('close'); } });
    return list;
  }

  if (props.node.type === 'item') {
    list.push({ label: 'Focus on Canvas', icon: '🎯', action: () => { treeStore.panToItem(props.node.id); emit('close'); } });
    list.push({ label: 'Rename', icon: '✏', action: () => emit('rename') });
    list.push({ label: 'Duplicate', icon: '📋', action: () => { treeStore.duplicateItem(props.node.id); emit('close'); } });
    list.push({ label: 'Select Similar', icon: '🔍', action: () => { treeStore.selectSimilar(props.node.id); emit('close'); } });
    list.push({ label: 'Delete', icon: '🗑', danger: true, action: () => { treeStore.deleteItem(props.node.id); emit('close'); } });
    list.push({ label: '', separator: true, action: () => {} });
    list.push({
      label: props.node.visible ? 'Hide' : 'Show',
      icon: props.node.visible ? '👁' : '—',
      action: () => { treeStore.toggleNodeVisible(props.node.id); emit('close'); },
    });
    list.push({
      label: props.node.locked ? 'Unlock' : 'Lock',
      icon: props.node.locked ? '🔓' : '🔒',
      action: () => { treeStore.toggleNodeLocked(props.node.id); emit('close'); },
    });
    list.push({
      label: 'Solo',
      icon: '🔆',
      action: () => { treeStore.toggleSolo(props.node.id); emit('close'); },
    });
    list.push({ label: '', separator: true, action: () => {} });
    for (const tag of TAG_COLORS) {
      list.push({ label: `Tag ${tag.label}`, action: () => { treeStore.setColorTag(props.node.id, tag.value); emit('close'); } });
    }
  } else if (props.node.type === 'group') {
    list.push({ label: 'Rename Group', icon: '✏', action: () => emit('rename') });
    list.push({ label: 'New Subgroup', icon: '📁', action: () => emit('new-group') });
    list.push({ label: '', separator: true, action: () => {} });
    list.push({
      label: props.node.visible ? 'Hide All' : 'Show All',
      action: () => { treeStore.toggleNodeVisible(props.node.id); emit('close'); },
    });
    list.push({
      label: props.node.locked ? 'Unlock All' : 'Lock All',
      action: () => { treeStore.toggleNodeLocked(props.node.id); emit('close'); },
    });
    list.push({
      label: 'Solo',
      icon: '🔆',
      action: () => { treeStore.toggleSolo(props.node.id); emit('close'); },
    });
    list.push({ label: '', separator: true, action: () => {} });
    list.push({ label: 'Sort by Name', action: () => { treeStore.sortChildren(props.node.id, 'name'); emit('close'); } });
    list.push({ label: 'Sort by Type', action: () => { treeStore.sortChildren(props.node.id, 'type'); emit('close'); } });
    list.push({ label: 'Sort by Position', action: () => { treeStore.sortChildren(props.node.id, 'position'); emit('close'); } });
    list.push({ label: '', separator: true, action: () => {} });
    list.push({
      label: 'Delete Group (keep items)',
      action: () => { treeStore.deleteGroup(props.node.id); emit('close'); },
    });
    list.push({
      label: 'Delete Group + Items',
      icon: '🗑', danger: true,
      action: () => { treeStore.deleteGroupWithItems(props.node.id); emit('close'); },
    });
  } else if (props.node.type === 'layer') {
    list.push({ label: 'New Group', icon: '📁', action: () => emit('new-group') });
    list.push({
      label: 'Delete All Items',
      icon: '🗑', danger: true,
      action: () => { treeStore.deleteAllInLayer(props.node.id); emit('close'); },
    });
    list.push({ label: '', separator: true, action: () => {} });
    list.push({
      label: props.node.visible ? 'Hide All' : 'Show All',
      action: () => { treeStore.toggleNodeVisible(props.node.id); emit('close'); },
    });
    list.push({
      label: props.node.locked ? 'Unlock All' : 'Lock All',
      action: () => { treeStore.toggleNodeLocked(props.node.id); emit('close'); },
    });
    list.push({
      label: 'Solo',
      icon: '🔆',
      action: () => { treeStore.toggleSolo(props.node.id); emit('close'); },
    });
    list.push({ label: '', separator: true, action: () => {} });
    list.push({ label: 'Sort by Name', action: () => { treeStore.sortChildren(props.node.id, 'name'); emit('close'); } });
    list.push({ label: 'Sort by Type', action: () => { treeStore.sortChildren(props.node.id, 'type'); emit('close'); } });
    list.push({ label: '', separator: true, action: () => {} });
    list.push({
      label: props.node.expanded ? 'Collapse' : 'Expand',
      action: () => { treeStore.toggleExpanded(props.node.id); emit('close'); },
    });
  }

  return list;
});

onMounted(async () => {
  await nextTick();
  if (menuRef.value) {
    const rect = menuRef.value.getBoundingClientRect();
    if (rect.right > window.innerWidth) menuRef.value.style.left = `${props.x - rect.width}px`;
    if (rect.bottom > window.innerHeight) menuRef.value.style.top = `${props.y - rect.height}px`;
  }
  document.addEventListener('pointerdown', onOutsideClick);
  document.addEventListener('keydown', onKeyDown);
});

onUnmounted(() => {
  document.removeEventListener('pointerdown', onOutsideClick);
  document.removeEventListener('keydown', onKeyDown);
});

function onOutsideClick(e: PointerEvent): void {
  if (menuRef.value && !menuRef.value.contains(e.target as Node)) emit('close');
}
function onKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div
      ref="menuRef"
      class="tree-context-menu"
      :style="{ left: x + 'px', top: y + 'px' }"
    >
      <template v-for="(item, i) in items" :key="i">
        <div v-if="item.separator" class="ctx-sep" />
        <button
          v-else
          class="ctx-item"
          :class="{ 'ctx-item--danger': item.danger, 'ctx-item--disabled': item.disabled }"
          :disabled="item.disabled"
          @click="item.action()"
        >
          <span v-if="item.icon" class="ctx-icon"><UiGlyph :glyph="item.icon" /></span>
          <span class="ctx-label">{{ item.label }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.tree-context-menu {
  position: fixed;
  z-index: 3000;
  min-width: 180px;
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  box-shadow: 0 6px 20px rgba(0,0,0,0.5);
  padding: 4px;
}
.ctx-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 10px;
  background: none;
  border: none;
  border-radius: var(--border-radius);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-sm);
  cursor: pointer;
  text-align: left;
}
.ctx-item:hover:not(:disabled) { background: var(--bg-hover, #252830); }
.ctx-item--danger { color: var(--accent-red); }
.ctx-item--danger:hover:not(:disabled) { background: rgba(220,60,60,0.12); }
.ctx-item--disabled { opacity: 0.35; cursor: default; }
.ctx-icon { width: 18px; text-align: center; font-size: var(--text-base); }
.ctx-label { flex: 1; }
.ctx-sep { height: 1px; background: var(--border-color, #333); margin: 3px 6px; }
</style>
