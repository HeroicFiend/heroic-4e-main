/**
 * Search/filter composable for the layer tree panel.
 * Filters nodes by label, auto-includes ancestor path for matching nodes.
 */

import { ref, computed } from 'vue';
import type { Ref } from 'vue';
import type { LayerTreeNode } from '../engine/types.js';

export function useLayerTreeSearch(nodes: Ref<Map<string, LayerTreeNode>>) {
  const searchQuery = ref('');

  /**
   * Set of node IDs that match the search (or are ancestors of matches).
   * Returns null when search is empty (show all).
   */
  const filteredNodeIds = computed((): Set<string> | null => {
    const q = searchQuery.value.trim().toLowerCase();
    if (!q) return null;

    const matching = new Set<string>();
    for (const [id, node] of nodes.value) {
      if (node.label.toLowerCase().includes(q)) {
        matching.add(id);
        // Include all ancestors so the tree path is visible
        let current: LayerTreeNode | undefined = node;
        while (current?.parentId) {
          matching.add(current.parentId);
          current = nodes.value.get(current.parentId);
        }
      }
    }
    return matching;
  });

  function clearSearch(): void {
    searchQuery.value = '';
  }

  return { searchQuery, filteredNodeIds, clearSearch };
}
