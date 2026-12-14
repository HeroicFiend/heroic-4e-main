import { defineStore } from 'pinia';
import { ref, reactive, watch } from 'vue';
import { doorWorldPosition } from '../engine/WallGeometry.js';
import type {
  EditorToolId,
  WallType,
  DoorType,
  WallSegment,
  DoorSegment,
  PlacedObject,
  LightSource,
  ZoneEffect,
  MapLabel,
  TerrainMarker,
  MapTrap,
  LayerConfig,
  MapSnapshot,
  EditorMode,
  MapToken,
  TemplateState,
  TemplateType,
} from '../engine/types.js';

export const useMapEditorStore = defineStore('mapEditor', () => {
  // ── Active tool ──────────────────────────────────────────────────────────
  // Room is the landing tool: the primary flow is pick a theme → draw a room.
  const activeTool        = ref<EditorToolId>('room');
  const activeTerrainType = ref<string>('stone');
  const activeWallType    = ref<WallType>('normal');
  const activeDoorType    = ref<DoorType>('regular');
  // Trap authoring: applied to newly placed doors (declarative trigger)
  const activeDoorTrap    = ref<{ enabled: boolean; name: string; note: string }>({
    enabled: false,
    name: 'Poison Needle Trap',
    note: 'A needle springs from the lock! +8 vs. Reflex; 1d6 poison and ongoing 5 poison (save ends).',
  });
  const brushSize         = ref(1); // 1, 2, 3, 5
  /** Organic brush (Map Diagonals ticket): paint/erase lay down blobby
   *  rounds with ragged edges instead of squares/diamonds. */
  const organicBrush      = ref(false);
  const selectedAssetPath = ref<string | null>(null); // currently selected object asset
  const activeWallStyle   = ref<string | null>(null); // wall visual asset (from WALL_ASSETS)
  const activeDoorStyle   = ref<string | null>(null); // door visual asset (from structure-door)
  const activeLightStyle  = ref<string | null>(null); // light fixture asset (from lighting category)
  const activeThemeId     = ref<string | null>('crypt'); // active auto-dressing theme (null = plain fill); crypt default so the first drag dresses itself
  const furnishLevel      = ref<'empty' | 'sparse' | 'full'>('full'); // how much a themed room gets dressed

  // ── Background image ───────────────────────────────────────────────────────
  const backgroundImageUrl = ref<string | null>(null); // data URL or asset URL for floor background
  /** Background placement in grid cells; null = stretch to the full grid.
   *  Lets one map image sit anywhere on a larger grid so multiple map
   *  sections can compose (a user's overlay workflow). */
  const backgroundTransform = ref<{ x: number; y: number; w: number; h: number } | null>(null);
  const backgroundOpacity  = ref(1); // persistent display opacity for the imported background

  // ── Multi-floor support ────────────────────────────────────────────────────
  // Architecture: the flat refs below (tiles/walls/doors/…) always hold the
  // ACTIVE floor — every tool, engine rebuild, and serializer keeps reading
  // them unchanged. Floor switching stashes the live refs into
  // floorSnapshots and loads the target's. Only switchFloor, the map
  // serializer, and the VTT floor sync know floors exist.
  const currentFloor = ref(0);
  const floors = ref<Array<{ id: number; name: string }>>([{ id: 0, name: 'Ground Floor' }]);
  const activeLightPreset = ref<{ color: number; intensity: number; radius: number; animation: 'none' | 'flicker' | 'pulse' } | null>(null);

  // ── Grid settings ────────────────────────────────────────────────────────
  const gridWidth  = ref(30);
  const gridHeight = ref(20);
  const cellSize   = ref(64);
  const showGrid   = ref(true);
  const snapToGrid = ref(true);
  /** Smooth diagonals (public ticket Map Diagonals): staircase corners
   *  render with midpoint chamfers. Computed at render time, saved as a
   *  map-level flag — old maps stay blocky until the DM opts in. */
  const smoothDiagonals = ref(false);

  // ── Map data ─────────────────────────────────────────────────────────────
  // tiles: "x,y" → terrain type string ("void" key is absent = transparent)
  const tiles          = reactive<Record<string, string>>({});
  const walls          = ref<WallSegment[]>([]);
  const doors          = ref<DoorSegment[]>([]);
  const objects        = ref<PlacedObject[]>([]);
  const lights         = ref<LightSource[]>([]);
  const effects        = ref<ZoneEffect[]>([]);
  const labels         = ref<MapLabel[]>([]);
  const terrainMarkers = ref<TerrainMarker[]>([]);
  /** Session-runtime flags synced through the map runtime overlay
   *  (member-writable) — proving uses it for skill-challenge progress
   *  and found-secret markers. Not part of authored map state or undo. */
  const runFlags = ref<Record<string, number | boolean | string>>({});
  const traps          = ref<MapTrap[]>([]);
  // "x,y" -> height in squares (authored terrain info; 0/absent = ground)
  const elevations     = reactive<Record<string, number>>({});
  const tokens         = ref<MapToken[]>([]);
  // objectId → item names already taken from that container (session runtime)
  const containersTaken = ref<Record<string, string[]>>({});
  /** Cells the players can see. Empty set = FULLY FOGGED, so a fresh map
   *  starts fully revealed instead — fog is something a DM adds (Hide All
   *  or the fog brush), not a default covering the canvas while building.
   *  (This mattered less while the fog pipeline was broken; once fog
   *  actually rendered, empty-by-default meant every new map opened under
   *  a full fog blanket.) */
  const fogRevealed         = ref<Set<string>>(allCells(gridWidth.value, gridHeight.value));
  const exploredCells       = ref<Set<string>>(new Set());
  const currentlyVisibleCells = ref<Set<string>>(new Set());

  function allCells(w: number, h: number): Set<string> {
    const s = new Set<string>();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) s.add(`${x},${y}`);
    return s;
  }

  // Growing the grid reveals the NEW area — freshly-added border cells
  // shouldn't materialize pre-fogged around an otherwise-revealed map.
  watch([gridWidth, gridHeight], ([w, h], [ow, oh]) => {
    if (w <= ow && h <= oh) return;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x >= ow || y >= oh) fogRevealed.value.add(`${x},${y}`);
      }
    }
    fogDirty.value = true;
  });

  // ── Layers panel ─────────────────────────────────────────────────────────
  const layers = ref<LayerConfig[]>([
    { id: 'terrain',  label: 'Terrain',        visible: true,  locked: false, opacity: 1 },
    { id: 'paths',    label: 'Paths',          visible: true,  locked: false, opacity: 1 },
    { id: 'walls',    label: 'Walls & Doors',  visible: true,  locked: false, opacity: 1 },
    { id: 'objects',  label: 'Objects',        visible: true,  locked: false, opacity: 1 },
    { id: 'weather',  label: 'Ambient Effects',visible: true,  locked: false, opacity: 1 },
    { id: 'effects',  label: 'Effects & Zones',visible: true,  locked: false, opacity: 1 },
    { id: 'lighting', label: 'Lighting',       visible: true,  locked: false, opacity: 1 },
    { id: 'labels',   label: 'Labels',         visible: true,  locked: false, opacity: 1 },
    { id: 'fog',      label: 'Fog of War',     visible: true,  locked: false, opacity: 1 },
    { id: 'grid',     label: 'Grid',           visible: true,  locked: true,  opacity: 1 },
    { id: 'tokens',   label: 'Tokens',         visible: true,  locked: false, opacity: 1 },
  ]);

  // Active layer (highlighted in panel)
  const activeLayerId = ref<string>('terrain');

  // Editor mode: 'edit' (map building) or 'play' (live VTT)
  const editorMode = ref<EditorMode>('edit');

  // ── Fog ───────────────────────────────────────────────────────────────────
  const fogMode     = ref<'manual' | 'lineOfSight'>('manual');
  const isDMView    = ref<boolean>(true);
  const fogDirty    = ref<boolean>(true);
  const fogBrushSize = ref<number>(1); // 1-5 cells

  // ── Lighting ──────────────────────────────────────────────────────────────
  const ambientColor     = ref<number>(0x000000); // darkness color
  const ambientIntensity = ref<number>(0.15);     // 0 = pitch black, 1 = full daylight
  const selectedLightId  = ref<string | null>(null);
  const lightingPreview  = ref<boolean>(false);   // show lighting overlay in edit mode

  // ── Template tool state (Phase 8) ────────────────────────────────────────
  const templateState = ref<TemplateState>({
    type: 'closeBurst',
    size: 1,
    creatureSize: 1,
    color: 0xff4444,
    originCell: null,
    wallCells: [],
    aimCell: null,
    previewCells: [],
  });

  /** Zone metadata staged by "Place zone" on a power card — consumed (and
   *  cleared) by the next placeAsZone so the placed zone arrives with its
   *  power name, owner, and 4e duration attached. Transient, never saved. */
  const pendingZoneMeta = ref<{
    label?: string; powerName?: string; description?: string;
    durationType?: ZoneEffect['durationType']; sustainAction?: 'minor' | 'move' | 'standard';
    ownerCombatantId?: string; ownerName?: string;
    /** 0.8.369 (ORhjG0BD): the placing creature's token (the zone card names it as each viewer is shown it). */
    ownerTokenId?: string;
    /** 0.8.369 review (F1): a hero's card or a creature's. */
    ownerKind?: 'hero' | 'creature';
    /** 0.8.363 (T2): the encounter's round when placed (the store's own round counter does not follow initiative). */
    roundPlaced?: number;
    /** 0.8.365 (lane R2 item 5): the power's Sustain line. */
    sustainLine?: string;
    /** 0.8.365 (lane Z3): "As a move action, you can move the zone 3 squares" — the template re-aimed moves this zone (at
     *  most `moveSquares` squares toward where it is pinned) instead of placing a new one. */
    moveZoneId?: string;
    moveSquares?: number;
  } | null>(null);

  // ── Round tracking (Phase 8) ──────────────────────────────────────────────
  const currentRound   = ref<number>(1);
  const feetPerSquare  = ref<number>(5);

  // ── Selected token (Phase 8) ──────────────────────────────────────────────
  const selectedTokenId = ref<string | null>(null);

  // ── Selection ────────────────────────────────────────────────────────────
  const selectedObjectIds = ref<string[]>([]);
  // Wall segments selectable directly on the map (Select tool). Kept separate
  // from selectedObjectIds — walls are line segments, not PlacedObjects.
  const selectedWallIds   = ref<string[]>([]);
  const clipboard         = ref<PlacedObject[]>([]);

  // ── Undo / Redo ──────────────────────────────────────────────────────────
  const undoStack = ref<MapSnapshot[]>([]);
  const redoStack = ref<MapSnapshot[]>([]);
  const MAX_UNDO  = 50;

  // ── Map metadata ─────────────────────────────────────────────────────────
  const mapName   = ref('Untitled Map');
  const mapId     = ref<string | null>(null);
  const createdBy = ref('');
  const createdAt = ref(Date.now());
  const lastSavedAt = ref<number | null>(null);
  /** Which surface last loaded this (shared) store — the VTT and the map
   *  editor both drive it, and the editor must not inherit a VTT session's
   *  map + live tokens as if they were authored work (2026-08-11). */
  const lastDrivenBy = ref<'editor' | 'vtt' | null>(null);

  // ── Actions ──────────────────────────────────────────────────────────────

  function snapshot(): MapSnapshot {
    return {
      tiles:          { ...tiles },
      walls:          JSON.parse(JSON.stringify(walls.value)),
      doors:          JSON.parse(JSON.stringify(doors.value)),
      objects:        JSON.parse(JSON.stringify(objects.value)),
      lights:         JSON.parse(JSON.stringify(lights.value)),
      effects:        JSON.parse(JSON.stringify(effects.value)),
      labels:         JSON.parse(JSON.stringify(labels.value)),
      terrainMarkers: JSON.parse(JSON.stringify(terrainMarkers.value)),
      traps:          JSON.parse(JSON.stringify(traps.value)),
      elevations:     { ...elevations },
      fogRevealed:    [...fogRevealed.value],
      exploredCells:  [...exploredCells.value],
      tokens:         JSON.parse(JSON.stringify(tokens.value)),
      backgroundImageUrl: backgroundImageUrl.value,
      backgroundOpacity:  backgroundOpacity.value,
      backgroundTransform: backgroundTransform.value ? { ...backgroundTransform.value } : null,
      // Map-level context: the Dungeon Forge (and future map-wide ops)
      // replace ALL of these at once — undoing the geometry while the
      // title/grid/diagonals kept the new values left a frankenstate
      // (the maintainer's screenshot, 2026-08-22: crypt canvas under a cavern
      // title with Diagonals stuck on).
      gridWidth: gridWidth.value,
      gridHeight: gridHeight.value,
      smoothDiagonals: smoothDiagonals.value,
      mapName: mapName.value,
      mapId: mapId.value,
    };
  }

  // ── Undo grouping ─────────────────────────────────────────
  // One physical GESTURE must be one undo step. Mobile browsers split a
  // single drag into several pointer down/up cycles (palm jitter, gesture
  // takeover), and tap-painting goes cell by cell — each cycle minted its
  // own snapshot, so undoing a room peeled it back one tile or prop at a
  // time (the maintainer, 2026-08-07). Two defenses, both tool-agnostic:
  //  1. Explicit groups: the page brackets pointer-down→up/cancel with
  //     beginUndoGroup/endUndoGroup; pushes inside collapse to the first.
  //  2. Time coalescing: pushes within 300ms of the previous one merge —
  //     the earlier snapshot already captures the pre-change state.
  let undoGroupDepth = 0;
  let groupPushed = false;
  let lastPushAt = 0;
  const UNDO_COALESCE_MS = 300;

  function beginUndoGroup(): void { undoGroupDepth++; }
  function endUndoGroup(): void {
    undoGroupDepth = Math.max(0, undoGroupDepth - 1);
    if (undoGroupDepth === 0) groupPushed = false;
  }

  function pushUndo(): void {
    const now = Date.now();
    if (undoGroupDepth > 0) {
      if (groupPushed) { lastPushAt = now; return; }
      groupPushed = true;
    } else if (now - lastPushAt < UNDO_COALESCE_MS) {
      lastPushAt = now;
      return;
    }
    lastPushAt = now;
    undoStack.value.push(snapshot());
    if (undoStack.value.length > MAX_UNDO) undoStack.value.shift();
    redoStack.value = [];
  }

  function undo(): void {
    const prev = undoStack.value.pop();
    if (!prev) return;
    redoStack.value.push(snapshot());
    restoreSnapshot(prev);
  }

  function redo(): void {
    const next = redoStack.value.pop();
    if (!next) return;
    undoStack.value.push(snapshot());
    restoreSnapshot(next);
  }

  function restoreSnapshot(snap: MapSnapshot): void {
    Object.keys(tiles).forEach(k => delete tiles[k]);
    Object.assign(tiles, snap.tiles);
    // Every array defaults — older/partial snapshots (autosaves from prior
    // versions, imports) can miss fields, and an undefined here surfaced as
    // "Cannot read properties of undefined (reading 'filter')" in the
    // engine rebuilds after restore (map-roundtrip audit console catch).
    walls.value          = snap.walls ?? [];
    doors.value          = snap.doors ?? [];
    objects.value        = snap.objects ?? [];
    lights.value         = snap.lights ?? [];
    effects.value        = snap.effects ?? [];
    labels.value         = snap.labels ?? [];
    terrainMarkers.value = snap.terrainMarkers ?? [];
    traps.value          = snap.traps ?? [];
    Object.keys(elevations).forEach(k => delete elevations[k]);
    Object.assign(elevations, snap.elevations ?? {});
    fogRevealed.value    = new Set(snap.fogRevealed);
    exploredCells.value  = new Set(snap.exploredCells ?? []);
    tokens.value         = snap.tokens ?? [];
    // Older snapshots (pre-background-tracking) leave the background as-is.
    if (snap.backgroundImageUrl !== undefined) backgroundImageUrl.value = snap.backgroundImageUrl;
    if (snap.backgroundTransform !== undefined) backgroundTransform.value = snap.backgroundTransform;
    if (snap.backgroundOpacity !== undefined) backgroundOpacity.value = snap.backgroundOpacity;
    // Map-level context (guarded: absent on pre-Forge snapshots).
    if (snap.gridWidth !== undefined) gridWidth.value = snap.gridWidth;
    if (snap.gridHeight !== undefined) gridHeight.value = snap.gridHeight;
    if (snap.smoothDiagonals !== undefined) smoothDiagonals.value = snap.smoothDiagonals;
    if (snap.mapName !== undefined) mapName.value = snap.mapName;
    if (snap.mapId !== undefined) mapId.value = snap.mapId;
    fogDirty.value       = true;
  }

  function setTile(x: number, y: number, type: string): void {
    const key = `${x},${y}`;
    if (type === 'void') {
      delete tiles[key];
    } else {
      tiles[key] = type;
    }
  }

  function floodFill(startX: number, startY: number, fillType: string): void {
    const key = `${startX},${startY}`;
    const targetType = tiles[key] ?? 'void';
    if (targetType === fillType) return;

    const queue: Array<{ x: number; y: number }> = [{ x: startX, y: startY }];
    const visited = new Set<string>();
    visited.add(key);

    while (queue.length > 0) {
      const { x, y } = queue.shift()!;
      setTile(x, y, fillType);

      const neighbors = [
        { x: x + 1, y }, { x: x - 1, y },
        { x, y: y + 1 }, { x, y: y - 1 },
      ];
      for (const n of neighbors) {
        const nKey = `${n.x},${n.y}`;
        if (
          n.x >= 0 && n.x < gridWidth.value &&
          n.y >= 0 && n.y < gridHeight.value &&
          !visited.has(nKey) &&
          (tiles[nKey] ?? 'void') === targetType
        ) {
          visited.add(nKey);
          queue.push(n);
        }
      }
    }
  }

  // ── Layer actions ────────────────────────────────────────────────────────

  function setActiveLayer(layerId: string): void {
    activeLayerId.value = layerId;
  }

  function reorderLayer(fromIndex: number, toIndex: number): void {
    const [layer] = layers.value.splice(fromIndex, 1);
    layers.value.splice(toIndex, 0, layer);
  }

  function setMode(mode: EditorMode): void {
    editorMode.value = mode;
    if (mode === 'edit') {
      for (const layer of layers.value) {
        layer.locked = layer.id === 'grid';
      }
      activeLayerId.value = 'terrain';
    } else {
      // Play mode: lock structural layers
      const lockInPlay = ['terrain', 'paths', 'walls', 'objects', 'lighting', 'grid'];
      for (const layer of layers.value) {
        layer.locked = lockInPlay.includes(layer.id);
      }
      activeLayerId.value = 'tokens';
      const fogLayer = layers.value.find(l => l.id === 'fog');
      if (fogLayer) fogLayer.visible = true;
      const tokenLayer = layers.value.find(l => l.id === 'tokens');
      if (tokenLayer) tokenLayer.visible = true;
    }
  }

  // ── Object actions ───────────────────────────────────────────────────────

  function addObject(obj: PlacedObject): void {
    objects.value.push(obj);
  }

  function removeObjects(ids: string[]): void {
    const idSet = new Set(ids);
    objects.value = objects.value.filter(o => !idSet.has(o.id));
  }

  function updateObject(id: string, updates: Partial<PlacedObject>): void {
    const idx = objects.value.findIndex(o => o.id === id);
    if (idx !== -1) Object.assign(objects.value[idx], updates);
  }

  function groupSelected(): void {
    if (selectedObjectIds.value.length < 2) return;
    const groupId = crypto.randomUUID();
    for (const id of selectedObjectIds.value) {
      updateObject(id, { groupId });
    }
  }

  function ungroupSelected(): void {
    for (const id of selectedObjectIds.value) {
      updateObject(id, { groupId: undefined });
    }
  }

  function deleteSelected(): void {
    if (selectedObjectIds.value.length === 0) return;
    pushUndo();
    removeObjects(selectedObjectIds.value);
    selectedObjectIds.value = [];
  }

  /** Delete everything selected on the map — objects AND wall segments — in
   *  ONE undo step. Doors live on walls, so they go with their wall. */
  function deleteSelection(): void {
    if (selectedObjectIds.value.length === 0 && selectedWallIds.value.length === 0) return;
    pushUndo();
    if (selectedObjectIds.value.length > 0) {
      removeObjects(selectedObjectIds.value);
      selectedObjectIds.value = [];
    }
    if (selectedWallIds.value.length > 0) {
      const ids = new Set(selectedWallIds.value);
      walls.value = walls.value.filter(w => !ids.has(w.id));
      doors.value = doors.value.filter(d => !ids.has(d.wallId));
      selectedWallIds.value = [];
    }
  }

  function selectAll(): void {
    selectedObjectIds.value = objects.value
      .filter(o => !o.locked)
      .map(o => o.id);
  }

  function duplicateSelected(): void {
    if (selectedObjectIds.value.length === 0) return;
    pushUndo();
    const originals = objects.value.filter(o => selectedObjectIds.value.includes(o.id));
    const newIds: string[] = [];
    for (const obj of originals) {
      const newObj: PlacedObject = {
        ...obj,
        id: crypto.randomUUID(),
        x: obj.x + 16,
        y: obj.y + 16,
        groupId: undefined,
      };
      objects.value.push(newObj);
      newIds.push(newObj.id);
    }
    selectedObjectIds.value = newIds;
  }

  function clearAll(): void {
    pushUndo();
    Object.keys(tiles).forEach(k => delete tiles[k]);
    walls.value          = [];
    doors.value          = [];
    objects.value        = [];
    lights.value         = [];
    effects.value        = [];
    labels.value         = [];
    terrainMarkers.value = [];
    traps.value          = [];
    Object.keys(elevations).forEach(k => delete elevations[k]);
    fogRevealed.value    = new Set();
    // Background image is map content too — leaving it made an accidentally
    // imported image immortal across Clear/New (tracker 6GFq2ONb: "giant
    // graphic won't go away", autosave resurrected it on every refresh).
    backgroundImageUrl.value = null;
    backgroundOpacity.value  = 1;
    backgroundTransform.value = null;
  }

  // ── Fog actions ───────────────────────────────────────────────────────────

  function revealCell(x: number, y: number): void {
    fogRevealed.value.add(`${x},${y}`);
    fogDirty.value = true;
  }

  function hideCell(x: number, y: number): void {
    fogRevealed.value.delete(`${x},${y}`);
    fogDirty.value = true;
  }

  function revealAll(): void {
    for (let y = 0; y < gridHeight.value; y++) {
      for (let x = 0; x < gridWidth.value; x++) {
        fogRevealed.value.add(`${x},${y}`);
      }
    }
    fogDirty.value = true;
  }

  function hideAll(): void {
    fogRevealed.value.clear();
    fogDirty.value = true;
  }

  function revealRect(x1: number, y1: number, x2: number, y2: number): void {
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        fogRevealed.value.add(`${x},${y}`);
      }
    }
    fogDirty.value = true;
  }

  function hideRect(x1: number, y1: number, x2: number, y2: number): void {
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        fogRevealed.value.delete(`${x},${y}`);
      }
    }
    fogDirty.value = true;
  }

  function resetExploration(): void {
    exploredCells.value.clear();
    currentlyVisibleCells.value.clear();
    fogDirty.value = true;
  }

  function toggleView(): void {
    isDMView.value = !isDMView.value;
    fogDirty.value = true;
  }

  // ── Light actions ─────────────────────────────────────────────────────────

  function addLight(light: LightSource): void {
    lights.value.push(light);
  }

  function updateLight(id: string, updates: Partial<LightSource>): void {
    const idx = lights.value.findIndex(l => l.id === id);
    if (idx !== -1) Object.assign(lights.value[idx], updates);
  }

  function removeLight(id: string): void {
    lights.value = lights.value.filter(l => l.id !== id);
    if (selectedLightId.value === id) selectedLightId.value = null;
  }

  function selectLight(id: string | null): void {
    selectedLightId.value = id;
  }

  // ── Declarative triggers ──────────────────────────────────────────────────

  /**
   * Spring a door's trap (first open). Marks it sprung, drops a hazard zone
   * on the 3×3 cells around the door, and returns the trap info for the
   * read-aloud banner — or null if the door isn't trapped / already sprung.
   */
  /** Spring an area trap/hazard (once): marks it sprung + revealed and
   *  returns its banner payload, or null if unknown / already sprung. */
  function springAreaTrap(trapId: string): { name: string; note: string } | null {
    const trap = traps.value.find(t => t.id === trapId);
    if (!trap || trap.sprung) return null;
    trap.sprung = true;
    trap.revealed = true;
    return { name: trap.name, note: trap.note };
  }

  /** The unsprung trap (not hazard) covering a cell, if any. */
  function trapAtCell(cx: number, cy: number): MapTrap | null {
    return traps.value.find(t =>
      !t.sprung && t.kind === 'trap'
      && cx >= t.x && cx < t.x + t.w && cy >= t.y && cy < t.y + t.h,
    ) ?? null;
  }

  function setElevation(x: number, y: number, height: number): void {
    const key = `${x},${y}`;
    if (height <= 0) delete elevations[key];
    else elevations[key] = height;
  }

  function springDoorTrap(doorId: string): { name: string; note: string } | null {
    const door = doors.value.find(d => d.id === doorId);
    if (!door || !door.isTrapped || door.trapSprung) return null;
    door.trapSprung = true;

    const pos = doorWorldPosition(door, walls.value);
    if (pos) {
      const cx = Math.floor(pos.x / cellSize.value);
      const cy = Math.floor(pos.y / cellSize.value);
      const cells: string[] = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          cells.push(`${cx + dx},${cy + dy}`);
        }
      }
      effects.value.push({
        id: crypto.randomUUID(),
        cells,
        color: 0xd93a2b,
        opacity: 0.4,
        label: door.trapName || 'Trap!',
        description: door.trapNote,
        sourceType: 'manual',
        duration: null,
        roundPlaced: currentRound.value,
      });
    }
    return { name: door.trapName || 'Trap!', note: door.trapNote || '' };
  }

  // ── Zone (effect) actions ─────────────────────────────────────────────────

  function addZone(zone: ZoneEffect): void {
    effects.value.push(zone);
  }

  function removeZone(id: string): void {
    effects.value = effects.value.filter(z => z.id !== id);
  }

  function updateZone(id: string, updates: Partial<ZoneEffect>): void {
    const idx = effects.value.findIndex(z => z.id === id);
    if (idx !== -1) Object.assign(effects.value[idx], updates);
  }

  // ── Terrain marker actions ────────────────────────────────────────────────

  function setTerrainMarker(x: number, y: number, type: TerrainMarker['type']): void {
    const key = `${x},${y}`;
    const idx = terrainMarkers.value.findIndex(m => m.cell === key);
    if (idx !== -1) {
      terrainMarkers.value[idx] = { cell: key, type };
    } else {
      terrainMarkers.value.push({ cell: key, type });
    }
  }

  function removeTerrainMarker(x: number, y: number): void {
    const key = `${x},${y}`;
    terrainMarkers.value = terrainMarkers.value.filter(m => m.cell !== key);
  }

  // ── Token actions ─────────────────────────────────────────────────────────

  function addToken(token: MapToken): void {
    // New tokens stand on the floor being edited/played.
    if (token.floor === undefined) token.floor = currentFloor.value;
    // Defensive default: panels dereference statusEffects unguarded, and
    // tokens arriving from imports/probes/older docs may omit it.
    if (!token.statusEffects) token.statusEffects = [];
    tokens.value.push(token);
  }

  /** 0.8.330 (WsWmnyiuDTrt46rdx9X6 #5 — "might be nice to clear the dead from the battlefield? can be hard to
   *  click on the living enemy standing over the corpse"): token ids the table has chosen not to draw (a delve's
   *  "Hide the fallen"). Render-only: the tokens stay in the store, the record and the engine. Empty = draw everything. */
  const renderHiddenIds = ref<Set<string>>(new Set());

  /** Tokens standing on the ACTIVE floor — what render + hit-tests use. `withRenderHidden` (0.8.351, V-SIGHT-SEAT): the
   *  tokens this viewer does not draw too — for bookkeeping that must reach every token (a table run's End write-back),
   *  never for drawing or taps. */
  function tokensOnActiveFloor(opts?: { withRenderHidden?: boolean }): MapToken[] {
    // Dead tokens render FIRST so the living draw on top — a corpse was
    // covering live enemies on the same square. Stable
    // within each group, so existing overlap order is otherwise kept.
    const hidden = opts?.withRenderHidden ? new Set<string>() : renderHiddenIds.value;
    const list = tokens.value.filter(t => (t.floor ?? 0) === currentFloor.value && !hidden.has(t.id));
    const dead = (t: MapToken) => (t.maxHp ?? 0) > 0 && (t.currentHp ?? 1) <= 0;
    return [...list.filter(dead), ...list.filter(t => !dead(t))];
  }

  function removeToken(id: string): void {
    tokens.value = tokens.value.filter(t => t.id !== id);
    if (selectedTokenId.value === id) selectedTokenId.value = null;
  }

  /** Add or update a token (used by real-time sync from Firestore). */
  function upsertToken(token: MapToken): void {
    const idx = tokens.value.findIndex(t => t.id === token.id);
    if (idx >= 0) {
      Object.assign(tokens.value[idx], token);
    } else {
      tokens.value.push(token);
    }
  }

  function updateToken(id: string, updates: Partial<MapToken>): void {
    const idx = tokens.value.findIndex(t => t.id === id);
    if (idx !== -1) Object.assign(tokens.value[idx], updates);
  }

  function selectToken(id: string | null): void {
    selectedTokenId.value = id;
  }

  // ── Round tracking ────────────────────────────────────────────────────────

  function advanceRound(): void {
    currentRound.value++;
    // Auto-dismiss expired zones
    const now = currentRound.value;
    effects.value = effects.value.filter(z => {
      if (z.duration == null || z.roundPlaced == null) return true;
      return now <= z.roundPlaced + z.duration;
    });
  }

  // ── Template state helpers ─────────────────────────────────────────────────

  function setTemplateType(type: TemplateType): void {
    templateState.value.type = type;
    templateState.value.originCell = null;
    templateState.value.wallCells  = [];
    templateState.value.aimCell = null;
    templateState.value.previewCells = [];
  }

  function clearTemplatePreview(): void {
    templateState.value.previewCells = [];
    templateState.value.originCell   = null;
    templateState.value.wallCells    = [];
    templateState.value.aimCell      = null;
  }

  /** Reset to a blank map. */
  function resetMap(): void {
    resetFloors();
    mapName.value = 'Untitled Map';
    mapId.value   = null;
    createdBy.value = '';
    createdAt.value = Date.now();
    lastSavedAt.value = null;

    Object.keys(tiles).forEach(k => delete tiles[k]);
    walls.value          = [];
    doors.value          = [];
    objects.value        = [];
    lights.value         = [];
    effects.value        = [];
    labels.value         = [];
    terrainMarkers.value = [];
    traps.value          = [];
    Object.keys(elevations).forEach(k => delete elevations[k]);
    tokens.value         = [];
    // Fresh map = fully revealed (fog is added deliberately, never a
    // default blanket over the build canvas).
    fogRevealed.value    = allCells(gridWidth.value, gridHeight.value);
    exploredCells.value  = new Set();
    currentlyVisibleCells.value = new Set();
    backgroundImageUrl.value = null;
    backgroundOpacity.value  = 1;
    backgroundTransform.value = null;
    undoStack.value      = [];
    redoStack.value      = [];
    fogDirty.value       = true;
  }

  // ── Floor snapshot plumbing ────────────────────────────────────────────
  /** Everything that is PER-FLOOR. Tokens are global (they carry a `floor`
   *  field instead — creatures move between floors); grid dims are shared. */
  interface FloorPayload {
    tiles: Record<string, string>;
    walls: WallSegment[]; doors: DoorSegment[]; objects: PlacedObject[];
    lights: LightSource[]; effects: ZoneEffect[]; labels: MapLabel[];
    terrainMarkers: TerrainMarker[]; traps: MapTrap[];
    elevations: Record<string, number>;
    fogRevealed: string[]; exploredCells: string[];
    backgroundImageUrl: string | null; backgroundOpacity: number;
    backgroundTransform?: { x: number; y: number; w: number; h: number } | null;
  }
  /** Stashed payloads for every floor EXCEPT the active one. */
  const floorSnapshots = new Map<number, FloorPayload>();

  function captureFloorPayload(): FloorPayload {
    return {
      tiles: { ...tiles },
      walls: JSON.parse(JSON.stringify(walls.value)),
      doors: JSON.parse(JSON.stringify(doors.value)),
      objects: JSON.parse(JSON.stringify(objects.value)),
      lights: JSON.parse(JSON.stringify(lights.value)),
      effects: JSON.parse(JSON.stringify(effects.value)),
      labels: JSON.parse(JSON.stringify(labels.value)),
      terrainMarkers: JSON.parse(JSON.stringify(terrainMarkers.value)),
      traps: JSON.parse(JSON.stringify(traps.value)),
      elevations: { ...elevations },
      fogRevealed: [...fogRevealed.value],
      exploredCells: [...exploredCells.value],
      backgroundImageUrl: backgroundImageUrl.value,
      backgroundOpacity: backgroundOpacity.value,
      backgroundTransform: backgroundTransform.value ? { ...backgroundTransform.value } : null,
    };
  }

  function loadFloorPayload(p: FloorPayload | null): void {
    Object.keys(tiles).forEach(k => delete tiles[k]);
    if (p) Object.assign(tiles, p.tiles);
    walls.value          = p?.walls ?? [];
    doors.value          = p?.doors ?? [];
    objects.value        = p?.objects ?? [];
    lights.value         = p?.lights ?? [];
    effects.value        = p?.effects ?? [];
    labels.value         = p?.labels ?? [];
    terrainMarkers.value = p?.terrainMarkers ?? [];
    traps.value          = p?.traps ?? [];
    Object.keys(elevations).forEach(k => delete elevations[k]);
    Object.assign(elevations, p?.elevations ?? {});
    fogRevealed.value    = p ? new Set(p.fogRevealed) : allCells(gridWidth.value, gridHeight.value);
    exploredCells.value  = p ? new Set(p.exploredCells) : new Set();
    currentlyVisibleCells.value = new Set();
    backgroundImageUrl.value = p?.backgroundImageUrl ?? null;
    backgroundOpacity.value  = p?.backgroundOpacity ?? 1;
    backgroundTransform.value = p?.backgroundTransform ?? null;
    fogDirty.value = true;
  }

  /** Switch the active floor: stash the live refs, load the target's (a
   *  brand-new floor loads blank). Undo/redo clear — the stacks hold
   *  snapshots of the PREVIOUS floor and restoring them onto this one
   *  would cross-contaminate. Callers must rebuild the engine after. */
  function switchFloor(id: number): void {
    if (id === currentFloor.value) return;
    if (!floors.value.some(f => f.id === id)) return;
    floorSnapshots.set(currentFloor.value, captureFloorPayload());
    loadFloorPayload(floorSnapshots.get(id) ?? null);
    currentFloor.value = id;
    undoStack.value = [];
    redoStack.value = [];
  }

  function addFloor(name?: string): number {
    const id = Math.max(...floors.value.map(f => f.id)) + 1;
    floors.value.push({ id, name: name?.trim() || `Floor ${id + 1}` });
    return id;
  }

  function renameFloor(id: number, name: string): void {
    const f = floors.value.find(x => x.id === id);
    if (f && name.trim()) f.name = name.trim();
  }

  function removeFloor(id: number): boolean {
    if (floors.value.length <= 1) return false;
    if (id === currentFloor.value) {
      const other = floors.value.find(f => f.id !== id);
      if (!other) return false;
      switchFloor(other.id);
    }
    floors.value = floors.value.filter(f => f.id !== id);
    floorSnapshots.delete(id);
    return true;
  }

  /** Every floor's payload, ACTIVE FLOOR CAPTURED LIVE — the serializer's
   *  view. Ordered by the floors list. */
  function allFloorPayloads(): Array<{ id: number; name: string; data: FloorPayload }> {
    return floors.value.map(f => ({
      id: f.id, name: f.name,
      data: f.id === currentFloor.value ? captureFloorPayload() : (floorSnapshots.get(f.id) ?? captureBlankFloor()),
    }));
  }
  function captureBlankFloor(): FloorPayload {
    return {
      tiles: {}, walls: [], doors: [], objects: [], lights: [], effects: [],
      labels: [], terrainMarkers: [], traps: [], elevations: {},
      fogRevealed: [...allCells(gridWidth.value, gridHeight.value)], exploredCells: [],
      backgroundImageUrl: null, backgroundOpacity: 1, backgroundTransform: null,
    };
  }

  /** Deserializer entry: install floors + payloads, activate `activeId`.
   *  The caller has already reset the store. */
  function installFloors(
    meta: Array<{ id: number; name: string }>,
    payloads: Map<number, FloorPayload>,
    activeId: number,
  ): void {
    floors.value = meta.length > 0 ? meta.map(f => ({ ...f })) : [{ id: 0, name: 'Ground Floor' }];
    floorSnapshots.clear();
    for (const [id, p] of payloads) floorSnapshots.set(id, p);
    const active = floors.value.some(f => f.id === activeId) ? activeId : floors.value[0].id;
    currentFloor.value = active;
    loadFloorPayload(floorSnapshots.get(active) ?? null);
    floorSnapshots.delete(active); // live refs own it now
  }

  /** Single-floor housekeeping for clears/new maps. */
  function resetFloors(): void {
    floors.value = [{ id: 0, name: 'Ground Floor' }];
    currentFloor.value = 0;
    floorSnapshots.clear();
  }

  return {
    // Tool state
    activeTool, activeTerrainType, activeWallType, activeDoorType, activeDoorTrap, brushSize, organicBrush,
    selectedAssetPath, activeWallStyle, activeDoorStyle, activeLightStyle, activeThemeId, furnishLevel, backgroundImageUrl, backgroundOpacity, backgroundTransform,
    currentFloor, floors, activeLightPreset,
    switchFloor, addFloor, renameFloor, removeFloor, allFloorPayloads, installFloors, resetFloors,
    // Grid
    gridWidth, gridHeight, cellSize, showGrid, snapToGrid, smoothDiagonals,
    // Map data
    tiles, walls, doors, objects, lights, effects, labels, terrainMarkers, traps, elevations, setElevation, containersTaken,
    fogRevealed, exploredCells, currentlyVisibleCells,
    tokens,
    // Fog
    fogMode, isDMView, fogDirty, fogBrushSize,
    revealCell, hideCell, revealAll, hideAll, revealRect, hideRect, resetExploration, toggleView,
    // Layers
    layers, activeLayerId, editorMode,
    setActiveLayer, reorderLayer, setMode,
    // Lighting
    ambientColor, ambientIntensity, selectedLightId, lightingPreview,
    addLight, updateLight, removeLight, selectLight,
    // Zones / effects
    addZone, removeZone, updateZone,
    // Declarative triggers
    springDoorTrap,
    springAreaTrap,
    trapAtCell,
    // Terrain markers
    setTerrainMarker, removeTerrainMarker,
    // Tokens
    addToken, removeToken, upsertToken, updateToken, selectToken, selectedTokenId, tokensOnActiveFloor, renderHiddenIds,
    // Template tool
    templateState, setTemplateType, clearTemplatePreview, pendingZoneMeta,
    // Round tracking
    currentRound, feetPerSquare, advanceRound,
    // Session-runtime flags (map runtime overlay)
    runFlags,
    // Selection
    selectedObjectIds, selectedWallIds, clipboard,
    // Undo / Redo
    undoStack, redoStack, pushUndo, beginUndoGroup, endUndoGroup, undo, redo,
    // Metadata
    mapName, mapId, createdBy, createdAt, lastSavedAt, lastDrivenBy,
    // Actions
    setTile, floodFill, clearAll, snapshot, restoreSnapshot,
    addObject, removeObjects, updateObject,
    groupSelected, ungroupSelected, deleteSelected, deleteSelection, selectAll, duplicateSelected,
    resetMap,
  };
});
