/**
 * Keyboard navigation composable for the layer tree panel.
 * Arrow keys navigate, Space toggles visibility, Delete removes, F2 renames.
 */

import { ref } from 'vue';
import type { useLayerTreeStore } from '../stores/layerTree.js';

export function useLayerTreeKeyboard(store: ReturnType<typeof useLayerTreeStore>) {
  const focusedNodeId = ref<string | null>(null);

  function onKeyDown(e: KeyboardEvent): void {
    // Only handle keys when the tree panel is focused
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (!focusedNodeId.value) {
      // If nothing focused, focus the first node on any arrow key
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const flat = store.flatList;
        if (flat.length > 0) {
          focusedNodeId.value = flat[0].node.id;
          e.preventDefault();
        }
      }
      return;
    }

    const flat = store.flatList;
    const idx = flat.findIndex(f => f.node.id === focusedNodeId.value);
    if (idx < 0) return;

    const node = flat[idx].node;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (idx < flat.length - 1) focusedNodeId.value = flat[idx + 1].node.id;
        break;

      case 'ArrowUp':
        e.preventDefault();
        if (idx > 0) focusedNodeId.value = flat[idx - 1].node.id;
        break;

      case 'ArrowRight':
        e.preventDefault();
        if (node.type !== 'item' && !node.expanded) {
          store.toggleExpanded(node.id);
        } else if (node.type !== 'item' && node.expanded) {
          // Move to first child
          const nextIdx = idx + 1;
          if (nextIdx < flat.length && flat[nextIdx].node.parentId === node.id) {
            focusedNodeId.value = flat[nextIdx].node.id;
          }
        }
        break;

      case 'ArrowLeft':
        e.preventDefault();
        if (node.type !== 'item' && node.expanded) {
          store.toggleExpanded(node.id);
        } else if (node.parentId) {
          focusedNodeId.value = node.parentId;
        }
        break;

      case ' ':
        e.preventDefault();
        store.toggleNodeVisible(focusedNodeId.value);
        break;

      case 'Delete':
        e.preventDefault();
        if (node.type === 'item') {
          // Move focus before deleting
          const nextFocus = idx < flat.length - 1 ? flat[idx + 1].node.id
            : idx > 0 ? flat[idx - 1].node.id : null;
          store.deleteItem(focusedNodeId.value);
          focusedNodeId.value = nextFocus;
        } else if (node.type === 'group') {
          store.deleteGroup(node.id);
          focusedNodeId.value = node.parentId;
        }
        break;

      case 'F2':
        e.preventDefault();
        // Emit a custom event — the panel will handle triggering rename on the focused node
        break;
    }
  }

  return { focusedNodeId, onKeyDown };
}
