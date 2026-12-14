/**
 * Layer Tree Store — Photoshop-style tree panel state.
 *
 * Manages a tree of LayerTreeNode objects computed from the mapEditor store.
 * Layers are the root nodes; items (walls, objects, tokens, etc.) are children.
 * Users can create groups to organize items within a layer.
 */

import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { useMapEditorStore } from './mapEditor.js';
import type { LayerTreeNode, TreeColorTag } from '../engine/types.js';
import { WEATHER_TYPE_LABELS } from '../engine/weather/WeatherSystem.js';
import type { MapEditorEngine } from '../engine/MapEditorEngine.js';

// ── Layer metadata ──────────────────────────────────────────────────────────

const LAYER_ORDER: string[] = [
  'weather', 'tokens', 'grid', 'fog', 'labels', 'lighting',
  'effects', 'objects', 'walls', 'paths', 'terrain',
];

const LAYER_LABELS: Record<string, string> = {
  terrain: 'Terrain', paths: 'Paths', walls: 'Walls & Doors',
  objects: 'Objects', effects: 'Effects & Zones', lighting: 'Lighting',
  labels: 'Labels', fog: 'Fog of War', grid: 'Grid', tokens: 'Tokens',
  weather: 'Ambient Effects',
};

const LAYER_ICONS: Record<string, string> = {
  terrain: '🗺', paths: '🛤', walls: '🧱', objects: '🪑',
  effects: '✦', lighting: '💡', labels: 'Aa', fog: '🌫',
  grid: '⊞', tokens: '🎭', weather: '🌦',
};

const ITEM_ICONS: Record<string, string> = {
  wall: '│', door: '🚪', object: '📦', light: '💡',
  zone: '◈', label: 'Aa', marker: '◆', token: '🎭', weatherfx: '🌦',
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function deriveObjectLabel(assetPath: string): string {
  const filename = assetPath.split('/').pop() ?? assetPath;
  return filename
    .replace('.webp', '')
    .split('_')
    .map(s => s.charAt(0).toUpperCase() + s.slice(1))
    .join(' ');
}

function shortId(id: string): string {
  return id.slice(0, 6);
}

// ── Store ────────────────────────────────────────────────────────────────────

export const useLayerTreeStore = defineStore('layerTree', () => {
  const nodes = ref<Map<string, LayerTreeNode>>(new Map());

  // Track which items already have tree nodes (for efficient diffing)
  const knownItemIds = new Set<string>();

  // Engine reference (set via setEngine, NOT reactive)
  let _engine: MapEditorEngine | null = null;

  function setEngine(engine: MapEditorEngine): void {
    _engine = engine;
  }

  function getEngine(): MapEditorEngine | null {
    return _engine;
  }

  // ── Root layer nodes ──────────────────────────────────────────────────────

  function ensureLayerNodes(): void {
    for (let i = 0; i < LAYER_ORDER.length; i++) {
      const layerId = LAYER_ORDER[i];
      const nodeId = `layer:${layerId}`;
      if (!nodes.value.has(nodeId)) {
        nodes.value.set(nodeId, {
          id: nodeId,
          type: 'layer',
          label: LAYER_LABELS[layerId] ?? layerId,
          parentId: null,
          layerId,
          visible: true,
          locked: layerId === 'grid',
          expanded: false,
          order: i,
          icon: LAYER_ICONS[layerId],
        });
      }
    }
  }

  // ── Rebuild from mapEditor store ──────────────────────────────────────────

  function rebuildFromStore(): void {
    const store = useMapEditorStore();
    ensureLayerNodes();

    // Sync layer-level visibility/lock from store.layers
    for (const lc of store.layers) {
      const node = nodes.value.get(`layer:${lc.id}`);
      if (node) {
        node.visible = lc.visible;
        node.locked = lc.locked;
      }
    }

    const currentItemIds = new Set<string>();

    // Helper: ensure an item node exists
    function ensureItem(
      layerId: string, itemId: string, itemType: string,
      label: string, visible: boolean, locked: boolean,
    ): void {
      currentItemIds.add(itemId);
      const nodeId = `item:${itemId}`;
      const existing = nodes.value.get(nodeId);
      if (existing) {
        // Update label and visible/locked from source data — but a
        // user-given name always wins over the derived default (every
        // sync was resetting "NW" back to "Light 01fe7d").
        existing.label = existing.customLabel ?? label;
        existing.visible = visible;
        existing.locked = locked;
        return;
      }
      // Create new node
      const parentId = `layer:${layerId}`;
      const siblings = getChildren(parentId);
      nodes.value.set(nodeId, {
        id: nodeId,
        type: 'item',
        label,
        parentId,
        layerId,
        itemId,
        itemType,
        visible,
        locked,
        expanded: false,
        order: siblings.length,
        icon: ITEM_ICONS[itemType],
      });
    }

    // Walls
    for (const w of store.walls) {
      ensureItem('walls', w.id, 'wall',
        `Wall ${shortId(w.id)} (${w.type})`,
        w.visible !== false, w.locked === true);
    }

    // Doors
    for (const d of store.doors) {
      ensureItem('walls', d.id, 'door',
        `Door ${shortId(d.id)} (${d.type})`,
        d.visible !== false, d.locked === true);
    }

    // Objects — ambient-effect regions get their own layer group below
    for (const o of store.objects) {
      if (o.emitter) {
        ensureItem('weather', o.id, 'weatherfx',
          WEATHER_TYPE_LABELS[o.emitter.type] ?? o.emitter.type,
          o.visible !== false, o.locked === true);
        continue;
      }
      ensureItem('objects', o.id, 'object',
        deriveObjectLabel(o.assetPath),
        o.visible !== false, o.locked === true);
    }

    // Lights
    for (const l of store.lights) {
      ensureItem('lighting', l.id, 'light',
        `Light ${shortId(l.id)}`,
        l.visible !== false, l.locked === true);
    }

    // Zones
    for (const z of store.effects) {
      ensureItem('effects', z.id, 'zone',
        z.label || `Zone ${shortId(z.id)}`,
        z.hidden !== true, z.locked === true);
    }

    // Labels
    for (const lb of store.labels) {
      ensureItem('labels', lb.id, 'label',
        lb.text || `Label ${shortId(lb.id)}`,
        lb.visible !== false, lb.locked === true);
    }

    // Terrain markers
    for (const tm of store.terrainMarkers) {
      const markerId = `tm:${tm.cell}`;
      ensureItem('effects', markerId, 'marker',
        `${tm.type} @ ${tm.cell}`,
        tm.visible !== false, tm.locked === true);
    }

    // Tokens
    for (const t of store.tokens) {
      ensureItem('tokens', t.id, 'token',
        t.name || `Token ${shortId(t.id)}`,
        !t.hidden, t.locked === true);
    }

    // Remove nodes for items that no longer exist in the store
    for (const [nodeId, node] of nodes.value) {
      if (node.type === 'item' && node.itemId && !currentItemIds.has(node.itemId)) {
        nodes.value.delete(nodeId);
      }
    }

    knownItemIds.clear();
    for (const id of currentItemIds) knownItemIds.add(id);
  }

  // ── Tree traversal ────────────────────────────────────────────────────────

  function getChildren(parentId: string): LayerTreeNode[] {
    const result: LayerTreeNode[] = [];
    for (const node of nodes.value.values()) {
      if (node.parentId === parentId) result.push(node);
    }
    return result.sort((a, b) => a.order - b.order);
  }

  function getDescendants(nodeId: string): LayerTreeNode[] {
    const result: LayerTreeNode[] = [];
    const queue = [nodeId];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const child of getChildren(id)) {
        result.push(child);
        if (child.type !== 'item') queue.push(child.id);
      }
    }
    return result;
  }

  const rootNodes = computed(() =>
    [...nodes.value.values()]
      .filter(n => n.parentId === null)
      .sort((a, b) => a.order - b.order),
  );

  /** Flat list for rendering (DFS traversal respecting expanded state) */
  const flatList = computed(() => {
    const result: Array<{ node: LayerTreeNode; depth: number }> = [];
    function walk(parentId: string | null, depth: number): void {
      const children = [...nodes.value.values()]
        .filter(n => n.parentId === parentId)
        .sort((a, b) => a.order - b.order);
      for (const child of children) {
        result.push({ node: child, depth });
        if (child.expanded && child.type !== 'item') {
          walk(child.id, depth + 1);
        }
      }
    }
    walk(null, 0);
    return result;
  });

  // ── Actions ───────────────────────────────────────────────────────────────

  function toggleExpanded(nodeId: string): void {
    const node = nodes.value.get(nodeId);
    if (node && node.type !== 'item') {
      node.expanded = !node.expanded;
    }
  }

  function toggleNodeVisible(nodeId: string): void {
    const node = nodes.value.get(nodeId);
    if (!node) return;
    node.visible = !node.visible;

    const engine = _engine;
    const mapStore = useMapEditorStore();

    if (node.type === 'item' && node.itemId) {
      // Sync single item to engine + store
      engine?.setItemVisible(node.layerId, node.itemId, node.visible);
      syncVisibleToStore(mapStore, node);
    } else if (node.type === 'layer') {
      // Toggle engine layer container (skip lighting — managed separately)
      if (node.layerId !== 'lighting') {
        engine?.setLayerVisible(node.layerId, node.visible);
      }
      // Update mapEditor store layer config
      const lc = mapStore.layers.find(l => l.id === node.layerId);
      if (lc) lc.visible = node.visible;
      // Cascade to all children
      for (const desc of getDescendants(nodeId)) {
        desc.visible = node.visible;
        if (desc.type === 'item' && desc.itemId) {
          engine?.setItemVisible(desc.layerId, desc.itemId, desc.visible);
          syncVisibleToStore(mapStore, desc);
        }
      }
    } else if (node.type === 'group') {
      // Cascade to group children only
      for (const desc of getDescendants(nodeId)) {
        desc.visible = node.visible;
        if (desc.type === 'item' && desc.itemId) {
          engine?.setItemVisible(desc.layerId, desc.itemId, desc.visible);
          syncVisibleToStore(mapStore, desc);
        }
      }
    }
  }

  function toggleNodeLocked(nodeId: string): void {
    const node = nodes.value.get(nodeId);
    if (!node) return;
    node.locked = !node.locked;

    const engine = _engine;
    const mapStore = useMapEditorStore();

    if (node.type === 'item' && node.itemId) {
      engine?.setItemLocked(node.layerId, node.itemId, node.locked);
      syncLockedToStore(mapStore, node);
    } else if (node.type === 'layer') {
      engine?.setLayerLocked(node.layerId, node.locked);
      const lc = mapStore.layers.find(l => l.id === node.layerId);
      if (lc) lc.locked = node.locked;
      for (const desc of getDescendants(nodeId)) {
        desc.locked = node.locked;
        if (desc.type === 'item' && desc.itemId) {
          engine?.setItemLocked(desc.layerId, desc.itemId, desc.locked);
          syncLockedToStore(mapStore, desc);
        }
      }
    } else if (node.type === 'group') {
      for (const desc of getDescendants(nodeId)) {
        desc.locked = node.locked;
        if (desc.type === 'item' && desc.itemId) {
          engine?.setItemLocked(desc.layerId, desc.itemId, desc.locked);
          syncLockedToStore(mapStore, desc);
        }
      }
    }
  }

  // ── Store sync helpers ────────────────────────────────────────────────────

  function syncVisibleToStore(
    mapStore: ReturnType<typeof useMapEditorStore>,
    node: LayerTreeNode,
  ): void {
    if (!node.itemId) return;
    switch (node.itemType) {
      case 'object': {
        const obj = mapStore.objects.find(o => o.id === node.itemId);
        if (obj) obj.visible = node.visible;
        break;
      }
      case 'wall': {
        const w = mapStore.walls.find(w => w.id === node.itemId);
        if (w) w.visible = node.visible;
        break;
      }
      case 'door': {
        const d = mapStore.doors.find(d => d.id === node.itemId);
        if (d) d.visible = node.visible;
        break;
      }
      case 'token': {
        const t = mapStore.tokens.find(t => t.id === node.itemId);
        if (t) t.hidden = !node.visible;
        break;
      }
      case 'zone': {
        const z = mapStore.effects.find(z => z.id === node.itemId);
        if (z) z.hidden = !node.visible;
        break;
      }
      case 'light': {
        const l = mapStore.lights.find(l => l.id === node.itemId);
        if (l) l.visible = node.visible;
        break;
      }
      case 'label': {
        const lb = mapStore.labels.find(lb => lb.id === node.itemId);
        if (lb) lb.visible = node.visible;
        break;
      }
      case 'marker': {
        const cell = node.itemId.replace('tm:', '');
        const m = mapStore.terrainMarkers.find(m => m.cell === cell);
        if (m) m.visible = node.visible;
        break;
      }
    }
  }

  function syncLockedToStore(
    mapStore: ReturnType<typeof useMapEditorStore>,
    node: LayerTreeNode,
  ): void {
    if (!node.itemId) return;
    switch (node.itemType) {
      case 'object': {
        const obj = mapStore.objects.find(o => o.id === node.itemId);
        if (obj) obj.locked = node.locked;
        break;
      }
      case 'wall': {
        const w = mapStore.walls.find(w => w.id === node.itemId);
        if (w) w.locked = node.locked;
        break;
      }
      case 'door': {
        const d = mapStore.doors.find(d => d.id === node.itemId);
        if (d) d.locked = node.locked;
        break;
      }
      case 'token': {
        const t = mapStore.tokens.find(t => t.id === node.itemId);
        if (t) t.locked = node.locked;
        break;
      }
      case 'zone': {
        const z = mapStore.effects.find(z => z.id === node.itemId);
        if (z) z.locked = node.locked;
        break;
      }
      case 'light': {
        const l = mapStore.lights.find(l => l.id === node.itemId);
        if (l) l.locked = node.locked;
        break;
      }
      case 'label': {
        const lb = mapStore.labels.find(lb => lb.id === node.itemId);
        if (lb) lb.locked = node.locked;
        break;
      }
      case 'marker': {
        const cell = node.itemId.replace('tm:', '');
        const m = mapStore.terrainMarkers.find(m => m.cell === cell);
        if (m) m.locked = node.locked;
        break;
      }
    }
  }

  // ── Reindex helper ─────────────────────────────────────────────────────────

  function reindexChildren(parentId: string): void {
    const children = getChildren(parentId);
    children.forEach((child, i) => { child.order = i; });
  }

  // ── Group management ──────────────────────────────────────────────────────

  function createGroup(parentId: string, label: string): string {
    const parent = nodes.value.get(parentId);
    const layerId = parent?.layerId ?? parentId.replace('layer:', '');
    const id = `group:${crypto.randomUUID()}`;
    const siblings = getChildren(parentId);
    nodes.value.set(id, {
      id,
      type: 'group',
      label,
      parentId,
      layerId,
      visible: true,
      locked: false,
      expanded: true,
      order: siblings.length,
      icon: '📁',
    });
    return id;
  }

  function deleteGroup(groupId: string): void {
    const group = nodes.value.get(groupId);
    if (!group || group.type !== 'group') return;
    const parentId = group.parentId;
    // Move children back to group's parent
    for (const child of getChildren(groupId)) {
      child.parentId = parentId;
    }
    nodes.value.delete(groupId);
    if (parentId) reindexChildren(parentId);
  }

  function moveNode(nodeId: string, newParentId: string, newOrder: number): void {
    const node = nodes.value.get(nodeId);
    if (!node) return;
    const newParent = nodes.value.get(newParentId);
    if (newParent && newParent.layerId !== node.layerId) return; // can't cross layers
    node.parentId = newParentId;
    node.order = newOrder;
  }

  function renameNode(nodeId: string, newLabel: string): void {
    const node = nodes.value.get(nodeId);
    if (!node) return;
    node.label = newLabel;
    if (node.type !== 'item' || !node.itemId) return;
    const store = useMapEditorStore();
    // Write through to the item's OWN name field when it has one — those
    // drive the on-map display and re-derive the tree label every sync,
    // so a tree-only rename silently reverted (tokens, zones, labels).
    const t = store.tokens.find(x => x.id === node.itemId);
    if (t) { t.name = newLabel; return; }
    const z = store.effects.find(x => x.id === node.itemId);
    if (z) { z.label = newLabel; return; }
    const lb = store.labels.find(x => x.id === node.itemId);
    if (lb) { lb.text = newLabel; return; }
    // No store-side name (lights, walls, doors, objects, markers): keep
    // the custom label on the node; sync + save/load respect it.
    node.customLabel = newLabel;
  }

  /** Restore groups, item-group assignments, and custom item names from
   *  saved data. Call after rebuildFromStore(). */
  function restoreGroups(
    groups?: Array<{ id: string; layerId: string; parentId: string | null; label: string; order: number; expanded: boolean; visible: boolean; locked: boolean }>,
    itemGroups?: Record<string, string>,
    itemLabels?: Record<string, string>,
  ): void {
    // Custom item names (renamed lights/walls/objects) restore even when
    // the map has no custom groups.
    if (itemLabels) {
      for (const [itemId, label] of Object.entries(itemLabels)) {
        const node = nodes.value.get(`item:${itemId}`);
        if (node) { node.customLabel = label; node.label = label; }
      }
    }
    if (!groups) return;

    // Recreate group nodes
    for (const g of groups) {
      nodes.value.set(g.id, {
        id: g.id,
        type: 'group',
        label: g.label,
        parentId: g.parentId,
        layerId: g.layerId,
        visible: g.visible,
        locked: g.locked,
        expanded: g.expanded,
        order: g.order,
        icon: '📁',
      });
    }

    // Move items into their saved groups
    if (itemGroups) {
      for (const [itemId, groupNodeId] of Object.entries(itemGroups)) {
        // Find the tree node for this item
        const nodeId = `item:${itemId}`;
        const node = nodes.value.get(nodeId);
        if (node && nodes.value.has(groupNodeId)) {
          node.parentId = groupNodeId;
        }
      }
    }
  }

  // ── Item operations (delete, duplicate) ────────────────────────────────────

  function deleteItem(nodeId: string): void {
    const node = nodes.value.get(nodeId);
    if (!node?.itemId) return;
    const mapStore = useMapEditorStore();
    mapStore.pushUndo();

    switch (node.itemType) {
      case 'object': mapStore.removeObjects([node.itemId]); break;
      // Ambient-effect regions are PlacedObjects too — this case was
      // missing, so tree-deleting one removed the tree node but left the
      // emitter on the map.
      case 'weatherfx': mapStore.removeObjects([node.itemId]); break;
      case 'token':  mapStore.removeToken(node.itemId); break;
      case 'wall':   mapStore.walls = mapStore.walls.filter(w => w.id !== node.itemId); break;
      case 'door':   mapStore.doors = mapStore.doors.filter(d => d.id !== node.itemId); break;
      case 'light':  mapStore.removeLight(node.itemId); break;
      case 'zone':   mapStore.removeZone(node.itemId); break;
      case 'label':  mapStore.labels = mapStore.labels.filter(l => l.id !== node.itemId); break;
      case 'marker': {
        const cell = node.itemId.replace('tm:', '');
        mapStore.terrainMarkers = mapStore.terrainMarkers.filter(m => m.cell !== cell);
        break;
      }
    }
    nodes.value.delete(nodeId);
  }

  function duplicateItem(nodeId: string): void {
    const node = nodes.value.get(nodeId);
    if (!node?.itemId) return;
    const mapStore = useMapEditorStore();
    mapStore.pushUndo();

    switch (node.itemType) {
      case 'object': {
        const obj = mapStore.objects.find(o => o.id === node.itemId);
        if (!obj) return;
        mapStore.addObject({
          ...JSON.parse(JSON.stringify(obj)),
          id: crypto.randomUUID(),
          x: obj.x + 16, y: obj.y + 16,
        });
        break;
      }
      case 'token': {
        const t = mapStore.tokens.find(t => t.id === node.itemId);
        if (!t) return;
        mapStore.addToken({
          ...JSON.parse(JSON.stringify(t)),
          id: crypto.randomUUID(),
          x: t.x + 1, y: t.y + 1,
          name: t.name + ' copy',
        });
        break;
      }
      case 'wall': {
        const w = mapStore.walls.find(w => w.id === node.itemId);
        if (!w) return;
        mapStore.walls.push({
          ...JSON.parse(JSON.stringify(w)),
          id: crypto.randomUUID(),
          x1: w.x1 + 16, y1: w.y1 + 16,
          x2: w.x2 + 16, y2: w.y2 + 16,
        });
        break;
      }
      case 'light': {
        const l = mapStore.lights.find(l => l.id === node.itemId);
        if (!l) return;
        mapStore.addLight({
          ...JSON.parse(JSON.stringify(l)),
          id: crypto.randomUUID(),
          x: l.x + 32, y: l.y + 32,
        });
        break;
      }
    }
    // Tree will auto-rebuild via the watcher in LayerTreePanel
  }

  function deleteGroupWithItems(groupId: string): void {
    const group = nodes.value.get(groupId);
    if (!group || group.type !== 'group') return;
    const mapStore = useMapEditorStore();
    mapStore.pushUndo();
    // Delete all item descendants first
    for (const desc of getDescendants(groupId)) {
      if (desc.type === 'item') deleteItem(desc.id);
    }
    nodes.value.delete(groupId);
  }

  /** Delete every ITEM under a built-in layer, keeping the layer itself.
   *  "Delete Group + Items" only existed on user groups; right-clicking a
   *  layer like Ambient Effects had no way to clear it. */
  function deleteAllInLayer(layerId: string): void {
    const layer = nodes.value.get(layerId);
    if (!layer || layer.type !== 'layer') return;
    const mapStore = useMapEditorStore();
    mapStore.pushUndo();
    for (const desc of getDescendants(layerId)) {
      if (desc.type === 'item') deleteItem(desc.id);
    }
  }

  // ── Drag state ─────────────────────────────────────────────────────────────

  const dragNodeId = ref<string | null>(null);
  const dropTarget = ref<{ nodeId: string; mode: 'before' | 'after' | 'inside' } | null>(null);

  function executeDrop(): void {
    const dragId = dragNodeId.value;
    const target = dropTarget.value;
    if (!dragId || !target) return;

    const dragNode = nodes.value.get(dragId);
    const targetNode = nodes.value.get(target.nodeId);
    if (!dragNode || !targetNode) return;

    // Can't cross layers
    if (dragNode.layerId !== targetNode.layerId) {
      dragNodeId.value = null;
      dropTarget.value = null;
      return;
    }

    // Can't drop a node into itself or its own descendants
    if (dragId === target.nodeId) return;
    const descendants = getDescendants(dragId);
    if (descendants.some(d => d.id === target.nodeId)) return;

    const oldParentId = dragNode.parentId;

    if (target.mode === 'inside') {
      // Drop into a group/layer
      dragNode.parentId = target.nodeId;
      dragNode.order = getChildren(target.nodeId).length;
    } else {
      // Drop before/after a sibling
      const newParentId = targetNode.parentId ?? `layer:${targetNode.layerId}`;
      dragNode.parentId = newParentId;
      // Set order relative to target
      dragNode.order = target.mode === 'before'
        ? targetNode.order
        : targetNode.order + 1;
    }

    // Reindex both old and new parents
    if (oldParentId) reindexChildren(oldParentId);
    if (dragNode.parentId && dragNode.parentId !== oldParentId) {
      reindexChildren(dragNode.parentId);
    }

    dragNodeId.value = null;
    dropTarget.value = null;
  }

  // ── Multi-select ──────────────────────────────────────────────────────────

  const selectedNodeIds = ref<Set<string>>(new Set());
  const lastSelectedId = ref<string | null>(null);

  function selectNode(nodeId: string, shiftKey: boolean, ctrlKey: boolean): void {
    if (ctrlKey) {
      if (selectedNodeIds.value.has(nodeId)) {
        selectedNodeIds.value.delete(nodeId);
      } else {
        selectedNodeIds.value.add(nodeId);
      }
    } else if (shiftKey && lastSelectedId.value) {
      const flat = flatList.value;
      const lastIdx = flat.findIndex(f => f.node.id === lastSelectedId.value);
      const thisIdx = flat.findIndex(f => f.node.id === nodeId);
      if (lastIdx >= 0 && thisIdx >= 0) {
        const [start, end] = lastIdx < thisIdx ? [lastIdx, thisIdx] : [thisIdx, lastIdx];
        for (let i = start; i <= end; i++) {
          selectedNodeIds.value.add(flat[i].node.id);
        }
      }
    } else {
      selectedNodeIds.value.clear();
      selectedNodeIds.value.add(nodeId);
    }
    lastSelectedId.value = nodeId;
  }

  function clearSelection(): void {
    selectedNodeIds.value.clear();
    lastSelectedId.value = null;
  }

  function hideSelected(): void {
    for (const id of selectedNodeIds.value) {
      const node = nodes.value.get(id);
      if (node && node.visible) toggleNodeVisible(id);
    }
  }

  function lockSelected(): void {
    for (const id of selectedNodeIds.value) {
      const node = nodes.value.get(id);
      if (node && !node.locked) toggleNodeLocked(id);
    }
  }

  function deleteSelected(): void {
    const mapStore = useMapEditorStore();
    mapStore.pushUndo();
    for (const id of [...selectedNodeIds.value]) {
      const node = nodes.value.get(id);
      if (!node) continue;
      if (node.type === 'item') {
        deleteItem(id);
      } else if (node.type === 'group') {
        deleteGroup(id);
      }
    }
    selectedNodeIds.value.clear();
  }

  function groupSelected(label: string): void {
    // Find common layer
    const itemNodes = [...selectedNodeIds.value]
      .map(id => nodes.value.get(id))
      .filter((n): n is LayerTreeNode => !!n && n.type === 'item');
    if (itemNodes.length === 0) return;
    const layerId = itemNodes[0].layerId;
    if (!itemNodes.every(n => n.layerId === layerId)) return; // mixed layers

    const parentId = `layer:${layerId}`;
    const groupId = createGroup(parentId, label);
    for (const node of itemNodes) {
      node.parentId = groupId;
    }
    reindexChildren(groupId);
  }

  // ── Solo mode ─────────────────────────────────────────────────────────────

  const soloNodeId = ref<string | null>(null);
  const presoloVisibility = ref<Map<string, boolean>>(new Map());

  function toggleSolo(nodeId: string): void {
    if (soloNodeId.value === nodeId) {
      // Exit solo — restore all previous visibility
      for (const [id, wasVisible] of presoloVisibility.value) {
        const node = nodes.value.get(id);
        if (node) {
          node.visible = wasVisible;
          if (node.type === 'item' && node.itemId) {
            _engine?.setItemVisible(node.layerId, node.itemId, wasVisible);
          } else if (node.type === 'layer' && node.layerId !== 'lighting') {
            _engine?.setLayerVisible(node.layerId, wasVisible);
          }
        }
      }
      soloNodeId.value = null;
      presoloVisibility.value.clear();
    } else {
      // Enter solo — save current visibility, hide everything except target
      soloNodeId.value = nodeId;
      presoloVisibility.value.clear();

      const soloNode = nodes.value.get(nodeId);
      if (!soloNode) return;
      const soloDescendants = new Set([nodeId, ...getDescendants(nodeId).map(d => d.id)]);
      // Also include ancestors so the solo node's layer is visible
      let ancestor = soloNode.parentId;
      while (ancestor) {
        soloDescendants.add(ancestor);
        const a = nodes.value.get(ancestor);
        ancestor = a?.parentId ?? null;
      }

      for (const [id, node] of nodes.value) {
        presoloVisibility.value.set(id, node.visible);
        const shouldBeVisible = soloDescendants.has(id);
        node.visible = shouldBeVisible;
        if (node.type === 'item' && node.itemId) {
          _engine?.setItemVisible(node.layerId, node.itemId, shouldBeVisible);
        } else if (node.type === 'layer' && node.layerId !== 'lighting') {
          _engine?.setLayerVisible(node.layerId, shouldBeVisible);
        }
      }
    }
  }

  // ── Color tags ────────────────────────────────────────────────────────────

  function setColorTag(nodeId: string, color: TreeColorTag): void {
    const node = nodes.value.get(nodeId);
    if (node) node.colorTag = color;
  }

  function setSelectedColorTag(color: TreeColorTag): void {
    for (const id of selectedNodeIds.value) {
      const node = nodes.value.get(id);
      if (node) node.colorTag = color;
    }
  }

  // ── Select similar ────────────────────────────────────────────────────────

  function selectSimilar(nodeId: string): void {
    const node = nodes.value.get(nodeId);
    if (!node || node.type !== 'item') return;
    const mapStore = useMapEditorStore();
    selectedNodeIds.value.clear();

    if (node.itemType === 'wall') {
      const wall = mapStore.walls.find(w => w.id === node.itemId);
      if (!wall) return;
      for (const [id, n] of nodes.value) {
        if (n.itemType === 'wall' && n.itemId) {
          const w = mapStore.walls.find(w2 => w2.id === n.itemId);
          if (w && w.type === wall.type) selectedNodeIds.value.add(id);
        }
      }
    } else if (node.itemType === 'object') {
      const obj = mapStore.objects.find(o => o.id === node.itemId);
      if (!obj) return;
      for (const [id, n] of nodes.value) {
        if (n.itemType === 'object' && n.itemId) {
          const o = mapStore.objects.find(o2 => o2.id === n.itemId);
          if (o && o.assetPath === obj.assetPath) selectedNodeIds.value.add(id);
        }
      }
    } else if (node.itemType === 'token') {
      // Select all tokens
      for (const [id, n] of nodes.value) {
        if (n.itemType === 'token') selectedNodeIds.value.add(id);
      }
    } else if (node.itemType === 'marker') {
      const cell = node.itemId?.replace('tm:', '');
      const marker = mapStore.terrainMarkers.find(m => m.cell === cell);
      if (!marker) return;
      for (const [id, n] of nodes.value) {
        if (n.itemType === 'marker' && n.itemId) {
          const c = n.itemId.replace('tm:', '');
          const m = mapStore.terrainMarkers.find(m2 => m2.cell === c);
          if (m && m.type === marker.type) selectedNodeIds.value.add(id);
        }
      }
    } else {
      // Generic: select all of same itemType
      for (const [id, n] of nodes.value) {
        if (n.itemType === node.itemType) selectedNodeIds.value.add(id);
      }
    }
  }

  // ── Sort children ─────────────────────────────────────────────────────────

  type SortMode = 'name' | 'type' | 'position';

  function sortChildren(parentId: string, mode: SortMode): void {
    const children = getChildren(parentId);
    const mapStore = useMapEditorStore();

    children.sort((a, b) => {
      if (mode === 'name') return a.label.localeCompare(b.label);
      if (mode === 'type') return (a.itemType ?? '').localeCompare(b.itemType ?? '');
      if (mode === 'position' && a.itemId && b.itemId) {
        const posA = getItemPosition(mapStore, a);
        const posB = getItemPosition(mapStore, b);
        return (posA.y - posB.y) || (posA.x - posB.x);
      }
      return 0;
    });
    children.forEach((c, i) => { c.order = i; });
  }

  function getItemPosition(mapStore: ReturnType<typeof useMapEditorStore>, node: LayerTreeNode): { x: number; y: number } {
    if (!node.itemId) return { x: 0, y: 0 };
    switch (node.itemType) {
      case 'object': { const o = mapStore.objects.find(o2 => o2.id === node.itemId); return o ? { x: o.x, y: o.y } : { x: 0, y: 0 }; }
      case 'token':  { const t = mapStore.tokens.find(t2 => t2.id === node.itemId);  return t ? { x: t.x, y: t.y } : { x: 0, y: 0 }; }
      case 'light':  { const l = mapStore.lights.find(l2 => l2.id === node.itemId);  return l ? { x: l.x, y: l.y } : { x: 0, y: 0 }; }
      default: return { x: 0, y: 0 };
    }
  }

  // ── Bulk set opacity ──────────────────────────────────────────────────────

  function setSelectedOpacity(opacity: number): void {
    const mapStore = useMapEditorStore();
    for (const id of selectedNodeIds.value) {
      const node = nodes.value.get(id);
      if (!node?.itemId || node.itemType !== 'object') continue;
      const obj = mapStore.objects.find(o => o.id === node.itemId);
      if (obj) obj.opacity = opacity;
    }
  }

  // ── Collapse / expand all ─────────────────────────────────────────────────

  function collapseAll(): void {
    for (const node of nodes.value.values()) {
      if (node.type !== 'item') node.expanded = false;
    }
  }

  function expandAll(): void {
    for (const node of nodes.value.values()) {
      if (node.type !== 'item') node.expanded = true;
    }
  }

  // ── Pan to item ───────────────────────────────────────────────────────────

  function panToItem(nodeId: string): void {
    const node = nodes.value.get(nodeId);
    if (!node?.itemId || !_engine) return;
    _engine.panToItem(node.layerId, node.itemId);
  }

  // ── Status counts ─────────────────────────────────────────────────────────

  const totalItemCount = computed(() => {
    let count = 0;
    for (const node of nodes.value.values()) {
      if (node.type === 'item') count++;
    }
    return count;
  });

  const selectionStatus = computed(() => {
    const sel = selectedNodeIds.value.size;
    if (sel === 0) return `${totalItemCount.value} items`;
    return `${sel} of ${totalItemCount.value} selected`;
  });

  // ── Tree item type filter (visual only — doesn't affect canvas) ───────────

  const hiddenItemTypes = ref<Set<string>>(new Set());

  function toggleItemTypeFilter(itemType: string): void {
    if (hiddenItemTypes.value.has(itemType)) {
      hiddenItemTypes.value.delete(itemType);
    } else {
      hiddenItemTypes.value.add(itemType);
    }
  }

  // ── Utility ───────────────────────────────────────────────────────────────

  function getChildCount(nodeId: string): number {
    let count = 0;
    for (const node of nodes.value.values()) {
      if (node.parentId === nodeId) count++;
    }
    return count;
  }

  return {
    nodes,
    rootNodes,
    flatList,
    setEngine,
    getEngine,
    rebuildFromStore,
    getChildren,
    getDescendants,
    getChildCount,
    toggleExpanded,
    toggleNodeVisible,
    toggleNodeLocked,
    createGroup,
    deleteGroup,
    moveNode,
    renameNode,
    restoreGroups,
    deleteItem,
    duplicateItem,
    deleteGroupWithItems,
    deleteAllInLayer,
    selectedNodeIds,
    selectNode,
    clearSelection,
    hideSelected,
    lockSelected,
    deleteSelected,
    groupSelected,
    soloNodeId,
    toggleSolo,
    setColorTag,
    setSelectedColorTag,
    selectSimilar,
    sortChildren,
    setSelectedOpacity,
    collapseAll,
    expandAll,
    panToItem,
    totalItemCount,
    selectionStatus,
    hiddenItemTypes,
    toggleItemTypeFilter,
    dragNodeId,
    dropTarget,
    executeDrop,
    reindexChildren,
  };
});
