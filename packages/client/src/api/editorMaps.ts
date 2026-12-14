/**
 * Map editor persistence — Firestore CRUD + serialization.
 *
 * EditorMapData is the canonical wire format for saving/loading maps.
 * It uses JSON-compatible types only (no Map, Set, or class instances).
 */

import {
  collection, collectionGroup, doc, addDoc, updateDoc, deleteDoc,
  getDocs, getDoc, query, where, orderBy, limit, deleteField,
} from 'firebase/firestore';
import { getDb, useFirebaseAuth } from '../firebase.js';
import { forgetDeletedMap } from '../firebaseCampaigns.js';
import type {
  WallSegment, DoorSegment, PlacedObject, LightSource,
  ZoneEffect, MapLabel, TerrainMarker, MapTrap, MapToken, LayerTreeNode,
} from '../engine/types.js';

// ── Wire format ──────────────────────────────────────────────────────────────

export interface EditorMapMeta {
  id?: string;
  name: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  thumbnailDataUrl?: string;
  /** Visibility: private (default), shared, campaign, public */
  visibility?: 'private' | 'shared' | 'campaign' | 'public';
  /** UIDs of specific users who can view this map (when visibility='shared') */
  sharedWith?: string[];
  /** 0.8.351 (V-PERM): campaigns this map is shared with — firestore.rules lets any current member of one read it. */
  campaignIds?: string[];
  /** Discoverable tags (e.g. "Tavern", "Dungeon", "Forest", "Forgotten Realms") */
  tags?: string[];
}

export interface EditorMapGrid {
  width: number;
  height: number;
  cellSize: number;
  feetPerSquare: number;
  showGrid: boolean;
}

export interface EditorMapFog {
  mode: 'manual' | 'lineOfSight';
  revealedCells: string[];
  exploredCells: string[];
}

export interface EditorMapLayerConfig {
  id: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
}

export interface EditorMapData {
  version: 2;
  meta: EditorMapMeta;
  grid: EditorMapGrid;
  tiles: Record<string, string>;
  walls: WallSegment[];
  doors: DoorSegment[];
  objects: PlacedObject[];
  lights: LightSource[];
  effects: ZoneEffect[];
  labels: MapLabel[];
  terrainMarkers: TerrainMarker[];
  traps?: MapTrap[];
  elevations?: Record<string, number>;
  /** 0.8.353 (lane O-FLOW-UX2, delve generator v15): fog banks that are part of the map — each blocks line of sight only
   *  as high as its band (`Battlefield.fogBanks`). Written by the delve generator; the engine reads them at Start. */
  fogBanks?: Array<{ cells: string[]; band?: { low: number; high: number } }>;
  tokens: MapToken[];
  fog: EditorMapFog;
  /** Multi-floor payloads. Absent (or length 1) = single-floor map; the
   *  top-level flat fields always mirror the GROUND floor so pre-floor
   *  readers degrade to a sensible view. */
  floors?: Array<{ id: number; name: string; data: EditorFloorData }>;
  activeFloor?: number;
  layers?: EditorMapLayerConfig[];
  /** Custom groups in the layer tree panel (null when empty — Firestore rejects undefined) */
  layerTreeGroups?: Array<{
    id: string;
    layerId: string;
    parentId: string | null;
    label: string;
    order: number;
    expanded: boolean;
    visible: boolean;
    locked: boolean;
  }> | null;
  /** Maps item IDs to their group node IDs (null when empty — Firestore rejects undefined) */
  layerTreeItemGroups?: Record<string, string> | null;
  /** User-given names for tree items with no store-side name field
   *  (renamed lights/walls/objects — a user's "NW"/"NE" lights). */
  layerTreeItemLabels?: Record<string, string> | null;
  /** Ambient lighting the DM tuned in the Lighting panel — was silently
   *  dropped on save, so every load reset the map to default darkness
   *  (audit find, 2026-08-01). Optional: absent on older saves. */
  lighting?: { ambientColor: number; ambientIntensity: number };
  /** Smooth diagonals (Map Diagonals ticket): staircase corners render
   *  with midpoint chamfers. Absent on older saves = off. */
  smoothDiagonals?: boolean;
  /** Background image data URL */
  backgroundImageUrl?: string;
  backgroundTransform?: { x: number; y: number; w: number; h: number } | null;
  /** Display opacity for the background image (default 1). */
  backgroundOpacity?: number;
  /** Multi-background images with alignment transforms (Phase 8). */
  backgroundImages?: Array<{
    id: string;
    url: string;
    offsetX: number;
    offsetY: number;
    scale: number;
    rotation: number;
    imageGridWidth: number;
    imageGridHeight: number;
    opacity: number;
    locked: boolean;
    visible: boolean;
    wallGroupId?: string;
  }>;
  /** @deprecated pre-2026-08 scaffolding — real multi-floor data lives in
   *  the typed `floors` array above (id/name/data payloads + activeFloor). */
  currentFloor?: number;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function getUserMapsRef() {
  const { currentUser } = useFirebaseAuth();
  const uid = currentUser.value?.uid;
  if (!uid) throw new Error('Must be signed in to save maps');
  return { ref: collection(getDb(), 'users', uid, 'editorMaps'), uid };
}

// ── CRUD ─────────────────────────────────────────────────────────────────────

export async function createEditorMap(data: EditorMapData): Promise<string> {
  const { ref: mapsRef } = getUserMapsRef();
  const docRef = await addDoc(mapsRef, data);
  return docRef.id;
}

export async function updateEditorMap(mapId: string, data: EditorMapData): Promise<void> {
  const { ref: mapsRef } = getUserMapsRef();
  // 0.8.311 (GBSkIRuEwkv9dNzy7dOu): `updateDoc` replaces a nested map WHOLE, so writing `meta` here
  // with the fresh build's `visibility: 'private', sharedWith: []` wiped the sharing a delve had granted its
  // party (rebuildDelveForParty re-saves the map for the seated party size) — every player who reloaded after
  // that read "Failed to load map: Missing or insufficient permissions". The meta fields are written by
  // dot-path, and who may read the map is never this call's to change.
  const { meta, ...rest } = data as unknown as Record<string, unknown> & { meta?: Record<string, unknown> };
  const patch: Record<string, unknown> = { ...rest };
  for (const [k, v] of Object.entries(meta ?? {})) {
    if (k === 'visibility' || k === 'sharedWith' || k === 'campaignIds' || v === undefined) continue;
    patch[`meta.${k}`] = v;
  }
  await updateDoc(doc(mapsRef, mapId), patch);
}

/**
 * 0.8.351 (V-PERM-B): My Content's Public/Private toggle. Writes `meta.visibility` — the field firestore.rules and the
 * community browse read (updateEditorMap never writes it, by design) — and clears the top-level `visibility` the old
 * toggle wrote, which nothing reads.
 */
export async function setEditorMapVisibility(mapId: string, visibility: NonNullable<EditorMapMeta['visibility']>): Promise<void> {
  const { ref: mapsRef } = getUserMapsRef();
  await updateDoc(doc(mapsRef, mapId), { 'meta.visibility': visibility, visibility: deleteField() });
}

export async function deleteEditorMap(mapId: string): Promise<void> {
  const { ref: mapsRef, uid } = getUserMapsRef();
  await deleteDoc(doc(mapsRef, mapId));
  // (18sijPIC2fniL8nJN9P2): a campaign kept the deleted map's id in
  // sharedMapIds (and its live session the mapId), so the table's first load
  // asked for a document that no longer exists and the whole VTT showed
  // "Failed to load map". The campaigns this user runs forget the map here;
  // VttPage.loadMap tolerates a dangling id for campaigns pruned before this.
  await forgetDeletedMap(uid, mapId);
}

export async function listEditorMaps(): Promise<(EditorMapMeta & { id: string })[]> {
  const { ref: mapsRef } = getUserMapsRef();
  const q = query(mapsRef, orderBy('meta.updatedAt', 'desc'), limit(100));
  const snapshot = await getDocs(q);
  return snapshot.docs.map(d => ({
    id: d.id,
    ...(d.data() as EditorMapData).meta,
  }));
}

export async function loadEditorMap(mapId: string): Promise<EditorMapData> {
  const { ref: mapsRef } = getUserMapsRef();
  const snap = await getDoc(doc(mapsRef, mapId));
  if (!snap.exists()) throw new Error(`Map ${mapId} not found`);
  const data = snap.data() as EditorMapData;
  data.meta.id = mapId;
  return data;
}

/** lane V (ET5feUeG): a shared map's name and thumbnail for the campaign Library's map cards — null when
 *  the map is gone, `{ unreadable: true }` when the read is refused (never thrown). */
export async function getEditorMapCard(ownerUid: string, mapId: string): Promise<{ name: string | null; thumbnailDataUrl: string | null; unreadable?: boolean } | null> {
  try {
    const snap = await getDoc(doc(getDb(), 'users', ownerUid, 'editorMaps', mapId));
    if (!snap.exists()) return null;
    const meta = (snap.data() as EditorMapData).meta;
    return { name: meta?.name ?? null, thumbnailDataUrl: meta?.thumbnailDataUrl ?? null };
  } catch {
    return { name: null, thumbnailDataUrl: null, unreadable: true };
  }
}

/** Fetch just the name of a map (lightweight — avoids loading full map data). */
export async function getEditorMapName(ownerUid: string, mapId: string): Promise<string | null> {
  try {
    const snap = await getDoc(doc(getDb(), 'users', ownerUid, 'editorMaps', mapId));
    if (!snap.exists()) return null;
    return (snap.data() as EditorMapData).meta?.name ?? null;
  } catch {
    return null;
  }
}

/** One floor's authored content (fog as arrays for Firestore). */
export interface EditorFloorData {
  tiles: Record<string, string>;
  walls: WallSegment[]; doors: DoorSegment[]; objects: PlacedObject[];
  lights: LightSource[]; effects: ZoneEffect[]; labels: MapLabel[];
  terrainMarkers: TerrainMarker[]; traps: MapTrap[];
  elevations?: Record<string, number>;
  fogRevealed: string[]; exploredCells: string[];
  backgroundImageUrl: string | null; backgroundOpacity: number;
}

/** A public map card for the community browser. */
export interface PublicMapListing {
  id: string;
  ownerUid: string;
  name: string;
  thumbnailDataUrl?: string;
  tags?: string[];
  updatedAt: number;
  gridSize?: string;
}

/**
 * Browse public maps across all users (collection-group query — backed by
 * the editorMaps COLLECTION_GROUP index and the public-only group rule).
 */
export async function listPublicMaps(max = 30): Promise<PublicMapListing[]> {
  const q = query(
    collectionGroup(getDb(), 'editorMaps'),
    where('meta.visibility', '==', 'public'),
    orderBy('meta.updatedAt', 'desc'),
    limit(max),
  );
  const snapshot = await getDocs(q);
  return snapshot.docs.map(d => {
    const data = d.data() as EditorMapData;
    return {
      id: d.id,
      // Path is users/{uid}/editorMaps/{mapId} — the owner is two levels up.
      ownerUid: d.ref.parent.parent?.id ?? '',
      name: data.meta?.name ?? 'Untitled map',
      thumbnailDataUrl: data.meta?.thumbnailDataUrl,
      tags: data.meta?.tags,
      updatedAt: data.meta?.updatedAt ?? 0,
      gridSize: data.grid ? `${data.grid.width}×${data.grid.height}` : undefined,
    };
  });
}

/**
 * Copy a public map into the signed-in user's own library ("Save a copy").
 * Returns the new map id.
 */
export async function duplicatePublicMap(ownerUid: string, mapId: string): Promise<string> {
  const source = await loadEditorMapByOwner(ownerUid, mapId);
  const { ref: mapsRef, uid } = getUserMapsRef();
  const copy: EditorMapData = {
    ...source,
    meta: {
      ...source.meta,
      name: `${source.meta.name} (copy)`,
      createdBy: uid,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      visibility: 'private',
      sharedWith: [],
      campaignIds: [],
    },
  };
  // Firestore rejects undefined field values — strip the loaded doc id.
  delete copy.meta.id;
  const docRef = await addDoc(mapsRef, copy);
  return docRef.id;
}

/** Load an editor map owned by a specific user (for VTT — players load the DM's maps). */
/** A map document that is no longer there — deleted from My Content after a
 *  campaign or session kept its id. Callers tell it from a permissions or
 *  network failure, which stay ordinary errors. */
export class MapMissingError extends Error {
  constructor(ownerUid: string, mapId: string) {
    super(`Map ${mapId} not found for user ${ownerUid}`);
    this.name = 'MapMissingError';
  }
}

export async function loadEditorMapByOwner(ownerUid: string, mapId: string): Promise<EditorMapData> {
  const ref = doc(getDb(), 'users', ownerUid, 'editorMaps', mapId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new MapMissingError(ownerUid, mapId);
  const data = snap.data() as EditorMapData;
  data.meta.id = mapId;
  return data;
}

// ── Serialize (store → wire) ─────────────────────────────────────────────────

export function serializeMapState(store: {
  mapName: string;
  mapId: string | null;
  createdBy: string;
  createdAt: number;
  gridWidth: number;
  gridHeight: number;
  cellSize: number;
  feetPerSquare: number;
  showGrid: boolean;
  tiles: Record<string, string>;
  walls: WallSegment[];
  doors: DoorSegment[];
  objects: PlacedObject[];
  lights: LightSource[];
  effects: ZoneEffect[];
  labels: MapLabel[];
  terrainMarkers: TerrainMarker[];
  traps?: MapTrap[];
  tokens: MapToken[];
  fogMode: 'manual' | 'lineOfSight';
  fogRevealed: Set<string>;
  exploredCells: Set<string>;
  layers: Array<{ id: string; visible: boolean; locked: boolean; opacity: number }>;
  ambientColor: number;
  ambientIntensity: number;
  backgroundImageUrl?: string | null;
  backgroundOpacity?: number;
}, treeNodes?: Map<string, LayerTreeNode>): EditorMapData {
  return {
    version: 2,
    meta: {
      name: store.mapName,
      createdBy: store.createdBy,
      createdAt: store.createdAt,
      updatedAt: Date.now(),
    },
    grid: {
      width: store.gridWidth,
      height: store.gridHeight,
      cellSize: store.cellSize,
      feetPerSquare: store.feetPerSquare,
      showGrid: store.showGrid,
    },
    tiles: { ...store.tiles },
    walls: JSON.parse(JSON.stringify(store.walls)),
    doors: JSON.parse(JSON.stringify(store.doors)),
    objects: JSON.parse(JSON.stringify(store.objects)),
    lights: JSON.parse(JSON.stringify(store.lights)),
    effects: JSON.parse(JSON.stringify(store.effects)),
    labels: JSON.parse(JSON.stringify(store.labels)),
    terrainMarkers: JSON.parse(JSON.stringify(store.terrainMarkers)),
    // Authored traps only — sprung/revealed are session runtime, never baked
    traps: (JSON.parse(JSON.stringify(store.traps ?? [])) as MapTrap[])
      .map(({ sprung: _s, revealed: _r, ...t }) => t),
    elevations: { ...((store as unknown as { elevations?: Record<string, number> }).elevations ?? {}) },
    tokens: JSON.parse(JSON.stringify(store.tokens)),
    fog: {
      mode: store.fogMode,
      revealedCells: [...store.fogRevealed],
      exploredCells: [...store.exploredCells],
    },
    layers: store.layers.map(l => ({
      id: l.id, visible: l.visible, locked: l.locked, opacity: l.opacity,
    })),
    lighting: {
      ambientColor: store.ambientColor,
      ambientIntensity: store.ambientIntensity,
    },
    // Smooth diagonals (Map Diagonals ticket) — map-level render flag.
    smoothDiagonals: (store as unknown as { smoothDiagonals?: boolean }).smoothDiagonals === true,
    // Imported background (data URL, compressed at import time). Spread-
    // guarded: Firestore rejects undefined field values.
    ...(store.backgroundImageUrl
      ? {
          backgroundImageUrl: store.backgroundImageUrl,
          backgroundOpacity: store.backgroundOpacity ?? 1,
          ...((store as { backgroundTransform?: { x: number; y: number; w: number; h: number } | null }).backgroundTransform
            ? { backgroundTransform: { ...(store as { backgroundTransform?: { x: number; y: number; w: number; h: number } }).backgroundTransform! } }
            : {}),
        }
      : {}),
    // Persist custom groups from layer tree
    ...(treeNodes ? serializeTreeGroups(treeNodes) : {}),
    // Multi-floor: real stores expose the floor API; probe-built literals
    // don't and stay single-floor. Trap session flags never bake.
    ...(() => {
      const s = store as unknown as {
        allFloorPayloads?: () => Array<{ id: number; name: string; data: EditorFloorData }>;
        currentFloor?: number;
      };
      const floorList = s.allFloorPayloads?.();
      if (!floorList || floorList.length <= 1) return {};
      const stripTraps = (t: MapTrap[]) =>
        (JSON.parse(JSON.stringify(t)) as MapTrap[]).map(({ sprung: _s, revealed: _r, ...rest }) => rest);
      const floors = floorList.map(f => ({
        id: f.id, name: f.name,
        data: { ...JSON.parse(JSON.stringify(f.data)), traps: stripTraps(f.data.traps) } as EditorFloorData,
      }));
      // Legacy view (top-level flat fields) = GROUND floor, whichever floor
      // happens to be active at save time.
      const g = floors[0].data;
      return {
        floors,
        activeFloor: s.currentFloor ?? floors[0].id,
        tiles: { ...g.tiles }, walls: g.walls, doors: g.doors, objects: g.objects,
        lights: g.lights, effects: g.effects, labels: g.labels,
        terrainMarkers: g.terrainMarkers, traps: g.traps,
        fog: {
          mode: store.fogMode,
          revealedCells: [...g.fogRevealed],
          exploredCells: [...g.exploredCells],
        },
      };
    })(),
  };
}

function serializeTreeGroups(nodes: Map<string, LayerTreeNode>): {
  layerTreeGroups: EditorMapData['layerTreeGroups'];
  layerTreeItemGroups: EditorMapData['layerTreeItemGroups'];
  layerTreeItemLabels: EditorMapData['layerTreeItemLabels'];
} {
  const groups: NonNullable<EditorMapData['layerTreeGroups']> = [];
  const itemGroups: Record<string, string> = {};
  const itemLabels: Record<string, string> = {};

  for (const [, node] of nodes) {
    if (node.type === 'group') {
      groups.push({
        id: node.id,
        layerId: node.layerId,
        parentId: node.parentId,
        label: node.label,
        order: node.order,
        expanded: node.expanded,
        visible: node.visible,
        locked: node.locked,
      });
    } else if (node.type === 'item' && node.itemId) {
      if (node.parentId && !node.parentId.startsWith('layer:')) {
        // Item is in a custom group (not directly under a layer)
        itemGroups[node.itemId] = node.parentId;
      }
      // Custom names persisted separately — they were tree-only state and
      // silently vanished on save/load (a user's renamed lights).
      if (node.customLabel) itemLabels[node.itemId] = node.customLabel;
    }
  }

  return {
    layerTreeGroups: groups.length > 0 ? groups : null,
    layerTreeItemGroups: Object.keys(itemGroups).length > 0 ? itemGroups : null,
    layerTreeItemLabels: Object.keys(itemLabels).length > 0 ? itemLabels : null,
  };
}

// ── Deserialize (wire → store) ───────────────────────────────────────────────

export function deserializeMapState(
  store: {
    mapName: string;
    mapId: string | null;
    createdBy: string;
    createdAt: number;
    gridWidth: number;
    gridHeight: number;
    cellSize: number;
    feetPerSquare: number;
    showGrid: boolean;
    tiles: Record<string, string>;
    walls: WallSegment[];
    doors: DoorSegment[];
    objects: PlacedObject[];
    lights: LightSource[];
    effects: ZoneEffect[];
    labels: MapLabel[];
    terrainMarkers: TerrainMarker[];
    traps: MapTrap[];
    tokens: MapToken[];
    fogMode: 'manual' | 'lineOfSight';
    fogRevealed: Set<string>;
    exploredCells: Set<string>;
    currentlyVisibleCells: Set<string>;
    undoStack: unknown[];
    redoStack: unknown[];
    fogDirty: boolean;
    layers: Array<{ id: string; visible: boolean; locked: boolean; opacity: number }>;
    ambientColor: number;
    ambientIntensity: number;
    backgroundImageUrl?: string | null;
    backgroundOpacity?: number;
    setTile: (x: number, y: number, type: string) => void;
  },
  data: EditorMapData,
): void {
  // Metadata
  store.mapName    = data.meta.name;
  store.mapId      = data.meta.id ?? null;
  store.createdBy  = data.meta.createdBy;
  store.createdAt  = data.meta.createdAt;

  // Grid
  store.gridWidth     = data.grid.width;
  store.gridHeight    = data.grid.height;
  store.cellSize      = data.grid.cellSize;
  store.feetPerSquare = data.grid.feetPerSquare;
  store.showGrid      = data.grid.showGrid;

  // Multi-floor payloads: install every floor and activate the saved one;
  // the flat per-floor fields below are then owned by installFloors and
  // must not be overwritten. Single-floor maps take the legacy path.
  const floorApi = store as unknown as {
    installFloors?: (
      meta: Array<{ id: number; name: string }>,
      payloads: Map<number, EditorFloorData>,
      activeId: number,
    ) => void;
    resetFloors?: () => void;
  };
  const multiFloor = !!(data.floors && data.floors.length > 1 && floorApi.installFloors);

  if (multiFloor) {
    const payloads = new Map<number, EditorFloorData>();
    for (const f of data.floors!) payloads.set(f.id, JSON.parse(JSON.stringify(f.data)));
    floorApi.installFloors!(
      data.floors!.map(({ id, name }) => ({ id, name })),
      payloads,
      data.activeFloor ?? data.floors![0].id,
    );
    store.tokens = data.tokens ?? [];
    store.fogMode = data.fog.mode;
  } else {
    floorApi.resetFloors?.();

    // Clear existing tiles and apply loaded ones
    for (const key of Object.keys(store.tiles)) {
      delete store.tiles[key];
    }
    Object.assign(store.tiles, data.tiles);

    // Arrays — direct assignment
    store.walls          = data.walls;
    store.doors          = data.doors;
    store.objects        = data.objects;
    store.lights         = data.lights;
    store.effects        = data.effects;
    store.labels         = data.labels;
    store.terrainMarkers = data.terrainMarkers;
    store.traps          = data.traps ?? [];
    const elev = (store as unknown as { elevations?: Record<string, number> }).elevations;
    if (elev) {
      Object.keys(elev).forEach(k => delete elev[k]);
      Object.assign(elev, data.elevations ?? {});
    }
    store.tokens         = data.tokens ?? [];

    // Fog — convert arrays back to Sets. Legacy compat: maps saved while
    // the editor's fog pipeline was broken all carry an EMPTY revealed set
    // (= fully fogged); loading them under working fog would open every old
    // map beneath a full fog blanket. An empty set loads as fully revealed —
    // the rare deliberately-everything-hidden map costs one Hide All click.
    store.fogMode     = data.fog.mode;
    const revealed = new Set(data.fog.revealedCells);
    if (revealed.size === 0) {
      for (let y = 0; y < data.grid.height; y++) {
        for (let x = 0; x < data.grid.width; x++) revealed.add(`${x},${y}`);
      }
    }
    store.fogRevealed = revealed;
    store.exploredCells = new Set(data.fog.exploredCells);
    store.currentlyVisibleCells = new Set();
  }

  // Ambient lighting — absent on saves made before it was persisted;
  // keep the editor defaults in that case.
  if (data.lighting) {
    store.ambientColor = data.lighting.ambientColor;
    store.ambientIntensity = data.lighting.ambientIntensity;
  }

  // Smooth diagonals — absent on older saves = off (no look changes
  // without the DM opting in).
  (store as unknown as { smoothDiagonals?: boolean }).smoothDiagonals = data.smoothDiagonals === true;

  // Imported background image (null when the map never had one — also
  // clears a leftover background from a previously-open map). Multi-floor
  // maps carry backgrounds per floor — installFloors already set them.
  if (!multiFloor) {
    store.backgroundImageUrl = data.backgroundImageUrl ?? null;
    store.backgroundOpacity = data.backgroundOpacity ?? 1;
    (store as { backgroundTransform?: { x: number; y: number; w: number; h: number } | null }).backgroundTransform =
      (data as { backgroundTransform?: { x: number; y: number; w: number; h: number } | null }).backgroundTransform ?? null;
  }

  // Clear undo/redo after load
  store.undoStack = [];
  store.redoStack = [];

  // Restore layer config if present
  if (data.layers) {
    for (const saved of data.layers) {
      const layer = store.layers.find(l => l.id === saved.id);
      if (layer) {
        layer.visible = saved.visible;
        layer.locked  = saved.locked;
        layer.opacity = saved.opacity;
      }
    }
  }

  // Mark everything dirty for re-render
  store.fogDirty = true;
}

// ── V1 → V2 migration ───────────────────────────────────────────────────────

export function migrateV1toV2(raw: Record<string, unknown>): EditorMapData {
  const tiles: Record<string, string> = {};

  // V1 stored tiles as an array of { x, y, type }
  if (Array.isArray(raw.tiles)) {
    for (const t of raw.tiles) {
      if (t && typeof t === 'object' && 'x' in t && 'y' in t && 'type' in t) {
        tiles[`${t.x},${t.y}`] = String(t.type);
      }
    }
  }

  return {
    version: 2,
    meta: {
      name: typeof raw.name === 'string' ? raw.name : 'Imported Map',
      createdBy: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    grid: {
      width: typeof raw.width === 'number' ? raw.width : 30,
      height: typeof raw.height === 'number' ? raw.height : 20,
      cellSize: 64,
      feetPerSquare: 5,
      showGrid: true,
    },
    tiles,
    walls: Array.isArray(raw.walls) ? raw.walls : [],
    doors: Array.isArray(raw.doors) ? raw.doors : [],
    objects: Array.isArray(raw.objects) ? raw.objects : [],
    lights: Array.isArray(raw.lights) ? raw.lights : [],
    effects: [],
    labels: Array.isArray(raw.labels) ? raw.labels : [],
    terrainMarkers: [],
    traps: [],
    tokens: [],
    fog: { mode: 'manual', revealedCells: [], exploredCells: [] },
  };
}
