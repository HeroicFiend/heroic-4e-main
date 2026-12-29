<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch, computed, provide } from 'vue';
import {
  Hand as HandIcon, Undo2 as UndoIcon, Redo2 as RedoIcon, ZoomIn as ZoomInIcon, ZoomOut as ZoomOutIcon, Maximize as FitIcon,
  Hammer as ForgeIcon, Eye as DmViewIcon, UserRound as PlayerViewIcon,
} from 'lucide-vue-next';
import { MapEditorEngine } from '../engine/MapEditorEngine.js';
import { compressImageDataUrl } from '../utils/compressImageDataUrl.js';
import { useMapEditorStore } from '../stores/mapEditor.js';
import { TILE_TYPES } from '../data/tileTypes.js';
import { getTool } from '../engine/tools/ToolRegistry.js';
import { BrushHelper } from '../engine/tools/BrushHelper.js';
import type { EditorToolId, PlacedObject } from '../engine/types.js';
import { PLAY_TOOL_IDS } from '../engine/types.js';
import ToolPanel from '../components/mapeditor/ToolPanel.vue';
import ThemeDeck from '../components/mapeditor/ThemeDeck.vue';
import TerrainPalette from '../components/mapeditor/TerrainPalette.vue';
import WallDoorPanel from '../components/mapeditor/WallDoorPanel.vue';
import ObjectBrowser from '../components/mapeditor/ObjectBrowser.vue';
import PropertiesPanel from '../components/mapeditor/PropertiesPanel.vue';
import ScatterPanel from '../components/mapeditor/ScatterPanel.vue';
import LayerTreePanel from '../components/mapeditor/LayerTreePanel.vue';
import LightingPanel from '../components/mapeditor/LightingPanel.vue';
import FogPanel from '../components/mapeditor/FogPanel.vue';
import TemplatePanel from '../components/mapeditor/TemplatePanel.vue';
import TerrainMarkerPanel from '../components/mapeditor/TerrainMarkerPanel.vue';
import StampsPanel from '../components/mapeditor/StampsPanel.vue';
import ZoneManagerPanel from '../components/mapeditor/ZoneManagerPanel.vue';
import ForcedMovementPanel from '../components/mapeditor/ForcedMovementPanel.vue';
import TokenPlacementPanel from '../components/mapeditor/TokenPlacementPanel.vue';
import MapSaveLoadBar from '../components/mapeditor/MapSaveLoadBar.vue';
import FloorBar from '../components/mapeditor/FloorBar.vue';
import MapLoadModal from '../components/mapeditor/MapLoadModal.vue';
import MapExportModal from '../components/mapeditor/MapExportModal.vue';
import KeyboardShortcutsModal from '../components/mapeditor/KeyboardShortcutsModal.vue';
import AutoWallModal from '../components/mapeditor/AutoWallModal.vue';
import type { GridPlacement } from '../utils/gridAlign.js';
import ContextMenu from '../components/mapeditor/ContextMenu.vue';
import type { ContextMenuItem } from '../components/mapeditor/ContextMenu.vue';
import { WallTool } from '../engine/tools/WallTool.js';
import { ScatterTool } from '../engine/tools/ScatterTool.js';
import { LightTool } from '../engine/tools/LightTool.js';
import { SelectTool } from '../engine/tools/SelectTool.js';
import { TOOL_LAYER_MAP } from '../engine/tools/toolLayerMap.js';
import { getAllTools } from '../engine/tools/ToolRegistry.js';
import { useRouter } from 'vue-router';
import { ASSET_BASE } from '../data/assetManifest.js';
import { canRequestArt } from '../data/artPack.js';
import { Assets } from 'pixi.js';
import { useTutorial } from '../composables/useTutorial.js';

import { TUTORIALS } from '../data/tutorials.js';
import { useMapAutoSave } from '../composables/useMapAutoSave.js';
import SavedChip from '../components/common/SavedChip.vue';
import { useLayerTreeStore } from '../stores/layerTree.js';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import { useToast } from '../composables/useToast.js';
import { parseUvtt, isUvttPayload, UVTT_EXTENSIONS } from '../engine/importers/UvttImporter.js';
import { isNativeMapPayload } from '../utils/mapImport.js';
import { deserializeMapState, migrateV1toV2 } from '../api/editorMaps.js';
import DungeonForgeDialog from '../components/mapeditor/DungeonForgeDialog.vue';
import { generateDungeon, type DungeonSize, type DungeonStyle } from '../engine/dungeonGen.js';
import { composeDungeon, populateDungeon, type ForgeOptions } from '../engine/dungeonComposer.js';
import { getTheme, type FurnishLevel } from '../data/themes.js';
import { api } from '../api/client.js';
import { parseCompendiumMonster } from '../utils/compendiumMonster.js';
import type { Monster } from '@heroic4e/shared';

const toast = useToast();

// ── Tutorial ──────────────────────────────────────────────────────────────────
const { startTutorial, isCompleted, activeTutorial, skipTutorial } = useTutorial();
onMounted(() => {
  if (!isCompleted('map-editor')) {
    setTimeout(() => startTutorial(TUTORIALS['map-editor']), 600);
  }
});

// ── Save/Load modals ─────────────────────────────────────────────────────────
const showLoadModal       = ref(false);
const showExportModal     = ref(false);
const showShortcutsModal  = ref(false);
const showAutoWallModal   = ref(false);
const pendingBackgroundUrl = ref<string | null>(null);

// ── Auto-save ────────────────────────────────────────────────────────────────
const { restoreFromLocalStorage, clearAutoSave, lastSavedAt } = useMapAutoSave();

// ── Store + engine ────────────────────────────────────────────────────────────
const store = useMapEditorStore();
const canvasContainer = ref<HTMLDivElement>();

// engine is a plain let — NEVER a Vue ref
let engine: MapEditorEngine | null = null;

// Provide engine accessor for child panels (e.g. ForcedMovementPanel)
provide('getEngine', () => engine);

// Layer tree store
const layerTreeStore = useLayerTreeStore();

// Reactive zoom display
const zoomDisplay = ref(100);

// ── Sidebar resize + collapse ────────────────────────────────────────────────
const leftSidebarWidth = ref(212);
const rightSidebarWidth = ref(280);
// On phones the sidebars are fixed overlays covering the canvas, so they
// start collapsed there (edge tabs re-open them). Desktop starts expanded.
const isPhone = typeof window !== 'undefined' && window.innerWidth < 768;
// Bottom-sheet mode spans phones AND touch tablets (<1024) — panels start
// closed there; the bottom tool bar opens them.
const isCompact = typeof window !== 'undefined' && window.innerWidth < 1024;
const leftCollapsed = ref(isCompact);
const rightCollapsed = ref(isCompact);

// ── Mobile bottom tool bar ───────────────────────────────────────────────────
// At phone widths the editor was an empty grid: both panels collapse to
// easy-to-miss edge tabs and there was NO visible way to draw at all. The
// bottom bar carries the core tools; ⋯ opens the full tool panel, Layers
// opens the right panel. Tapping the active tool again opens its options.
const router = useRouter();
const MOBILE_TOOL_IDS = ['room', 'paint', 'erase', 'wall', 'door', 'select'] as const;
const mobileTools = MOBILE_TOOL_IDS
  .map(id => getAllTools().find(t => t.id === id))
  .filter((t): t is NonNullable<typeof t> => !!t);
function onMobileTool(id: EditorToolId): void {
  if (store.activeTool === id) {
    leftCollapsed.value = !leftCollapsed.value;
    return;
  }
  rightCollapsed.value = true;
  store.activeTool = id;
}

// Focus mode: editor takes the whole viewport (site header/footer hidden).
// Phones default to ON (screen space is everything there); any explicit
// choice is remembered either way.
const focusMode = ref(
  localStorage.getItem('editor-focus-mode') !== null
    ? localStorage.getItem('editor-focus-mode') === '1'
    : isPhone,
);
function toggleFocusMode(): void {
  focusMode.value = !focusMode.value;
  localStorage.setItem('editor-focus-mode', focusMode.value ? '1' : '0');
}
let resizingSidebar: 'left' | 'right' | null = null;
let resizeStartX = 0;
let resizeStartWidth = 0;

function startResize(side: 'left' | 'right', e: MouseEvent): void {
  e.preventDefault();
  resizingSidebar = side;
  resizeStartX = e.clientX;
  resizeStartWidth = side === 'left' ? leftSidebarWidth.value : rightSidebarWidth.value;
  document.addEventListener('mousemove', onResizeMove);
  document.addEventListener('mouseup', onResizeEnd);
}

function onResizeMove(e: MouseEvent): void {
  if (!resizingSidebar) return;
  const dx = e.clientX - resizeStartX;
  const delta = resizingSidebar === 'left' ? dx : -dx;
  const newWidth = Math.max(170, Math.min(500, resizeStartWidth + delta));
  if (resizingSidebar === 'left') leftSidebarWidth.value = newWidth;
  else rightSidebarWidth.value = newWidth;
}

function onResizeEnd(): void {
  resizingSidebar = null;
  document.removeEventListener('mousemove', onResizeMove);
  document.removeEventListener('mouseup', onResizeEnd);
}

// Lighting preview display (mirrors engine state)
const lightingPreviewOn = ref(false);

// ── Context menu state ────────────────────────────────────────────────────────
const contextMenu = ref<{ items: ContextMenuItem[]; x: number; y: number } | null>(null);

// ── Trap read-aloud banner (declarative trigger feedback) ────────────────────
const trapBanner = ref<{ name: string; note: string } | null>(null);
let trapBannerTimer: ReturnType<typeof setTimeout> | null = null;
function onTrapSprung(e: Event): void {
  trapBanner.value = (e as CustomEvent<{ name: string; note: string }>).detail;
  if (trapBannerTimer) clearTimeout(trapBannerTimer);
  trapBannerTimer = setTimeout(() => { trapBanner.value = null; }, 10000);
}

// ── Long-press (tablet) ───────────────────────────────────────────────────────
let longPressTimer: ReturnType<typeof setTimeout> | null = null;
let longPressOrigin: { x: number; y: number } | null = null;
const LONG_PRESS_MS = 500;
const LONG_PRESS_TOLERANCE = 10;

// ── Space-hold pan mode ───────────────────────────────────────────────────────
let spacePanning = false;
let prevToolBeforeSpace: EditorToolId | null = null;

// ── Init ──────────────────────────────────────────────────────────────────────
onMounted(async () => {
  const starting = new MapEditorEngine();
  engine = starting;
  await starting.init({
    container: canvasContainer.value!,
    gridWidth:  store.gridWidth,
    gridHeight: store.gridHeight,
    cellSize:   store.cellSize,
  });
  // Left the editor while the canvas was still starting (prod telemetry, a phone): the page is gone, so is the
  // container — nothing below may run against it.
  if (engine !== starting || starting.isDestroyed || !canvasContainer.value) return;

  // Register engine→Vue context menu callback
  engine.onContextMenu((x, y, items) => {
    contextMenu.value = { x, y, items: items as ContextMenuItem[] };
  });

  // Authoring view: show dashed outlines around ambient-effect regions.
  engine.weather.setEditorOutlines(true);

  // Dev-only: expose the engine for e2e drivers (precise coordinate mapping).
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__heroic4eEngine = engine;
  }

  // A VTT session drives the same store — its map + live tokens must not
  // masquerade as authored work in the editor. Reset and fall through to
  // the autosave restore, which brings back the DM's own last editor state.
  if (store.lastDrivenBy === 'vtt') {
    store.resetMap();
  }
  store.lastDrivenBy = 'editor';

  // Restore auto-saved state if no map is loaded
  if (!store.mapId) {
    const restored = restoreFromLocalStorage();
    if (restored) {
      // SAY SO — a silently restored map is indistinguishable from "how
      // did this get here" (the audit's recurring theme). Only worth
      // announcing when there's actual content.
      const hasContent = Object.keys(store.tiles).length > 0 || store.walls.length > 0
        || store.objects.length > 0 || !!store.backgroundImageUrl;
      if (hasContent) {
        toast.info(`Restored your unsaved work on "${store.mapName || 'Untitled Map'}" — use New to start fresh.`);
      }
    }
  }

  // Imported background: rebuildAll paints it on load/undo/import, but
  // the MOUNT path (incl. the autosave restore above) never did — a
  // restored imported map came back BLACK with the Map image slider
  // sitting right there ("map builder is still giving me grief,
  // loading in those custom background maps").
  engine.setBackgroundTransform(store.backgroundTransform ?? null);
  void engine.setBackgroundImage(store.backgroundImageUrl ?? null);
  engine.setBackgroundOpacity(store.backgroundOpacity ?? 1);

  // Preload textures, then render any existing tiles
  engine.preloadTerrainTextures(store.tiles).then(() => {
    engine?.rebuildTerrain(store.tiles);
  });

  // First fog render — nothing else draws fog on a fresh mount (rebuildAll
  // only runs on load/undo/import), and the fogDirty watcher's immediate
  // fire happens before the engine exists. This also consumes the initial
  // dirty flag so the watcher cycle works from the first brush stroke.
  engine.updateFog(store.gridWidth, store.gridHeight, store.fogRevealed,
    store.exploredCells, store.currentlyVisibleCells, store.fogMode, store.isDMView);
  store.fogDirty = false;

  // Start lighting animation ticker
  engine.startLightingAnimations(() => store.lights);

  // Initialize layer tree store
  layerTreeStore.setEngine(engine);
  layerTreeStore.rebuildFromStore();

  // Activate the default tool
  getTool(store.activeTool)?.onActivate?.(engine);
  canvasContainer.value!.style.cursor = getTool(store.activeTool)?.cursor ?? 'crosshair';

  // Prevent browser gesture interference on touch
  engine.getCanvas().style.touchAction = 'none';

  const canvas = engine.getCanvas();
  canvas.addEventListener('pointerdown',  onPointerDown);
  canvas.addEventListener('pointermove',  onPointerMove);
  canvas.addEventListener('pointerup',    onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerUp);
  canvas.addEventListener('contextmenu',  onContextMenu);
  canvas.addEventListener('dragover',     (e) => e.preventDefault());
  canvas.addEventListener('drop',         onCanvasDrop);

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup',   onKeyUp);
  window.addEventListener('heroic4e:trap-sprung', onTrapSprung);
  window.addEventListener('h4e:map-bg-error', onBgLoadError);
});

/** A background that fails to load must SAY so — the silent black canvas
 *  produced three rounds of "still not fixed" reports while the real
 *  failure was the image fetch on that client. */
function onBgLoadError(): void {
  toast.warn('The map background image could not be loaded, even through the site proxy. Check the browser console for details, and try Save to re-store the image.');
}

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup',   onKeyUp);
  window.removeEventListener('heroic4e:trap-sprung', onTrapSprung);
  window.removeEventListener('h4e:map-bg-error', onBgLoadError);
  if (trapBannerTimer) clearTimeout(trapBannerTimer);
  if (longPressTimer) clearTimeout(longPressTimer);
  const leaving = engine;
  engine = null;
  leaving?.destroy();
});

// ── Watchers ──────────────────────────────────────────────────────────────────

watch(() => store.activeTool, (newId, oldId) => {
  if (!engine) return;
  // Deactivate old tool
  if (oldId) getTool(oldId)?.onDeactivate?.(engine);
  // Activate new tool
  getTool(newId)?.onActivate?.(engine);
  const cursor = getTool(newId)?.cursor ?? 'crosshair';
  if (canvasContainer.value) canvasContainer.value.style.cursor = cursor;
});

watch(() => store.showGrid, (val) => {
  engine?.setLayerVisible('grid', val);
});

// Smooth diagonals (Map Diagonals ticket): the engine recomputes chamfers
// and repaints on flip; the flag saves with the map.
watch(() => store.smoothDiagonals, (val) => {
  engine?.setSmoothDiagonals(val);
});

// Sync all layer properties (visible, locked, opacity) to engine on any change
watch(() => store.layers, (layers) => {
  if (!engine) return;
  for (const layer of layers) {
    // Lighting layer visibility is managed by applyLightingVisibility(), not the store.
    // Setting it here would overwrite the preview toggle and darken the editor.
    if (layer.id !== 'lighting') {
      engine.setLayerVisible(layer.id, layer.visible);
    }
    engine.setLayerLocked(layer.id, layer.locked);
    engine.setLayerOpacity(layer.id, layer.opacity);
  }
}, { deep: true });

// Auto-switch active layer when tool changes
watch(() => store.activeTool, (toolId) => {
  const targetLayer = TOOL_LAYER_MAP[toolId];
  if (!targetLayer) return;
  store.setActiveLayer(targetLayer);
  // Auto-show the layer if it's hidden
  const layer = store.layers.find(l => l.id === targetLayer);
  if (layer && !layer.visible) {
    layer.visible = true;
    engine?.setLayerVisible(targetLayer, true);
  }
});

watch(
  () => [store.walls, store.doors],
  () => {
    if (!engine) return;
    engine.rebuildWalls(store.walls, store.doors);
    engine.rebuildDoors(store.walls, store.doors);
  },
  { deep: true },
);

// Lighting: update when lights, walls, doors, or ambient settings change
watch(
  () => [store.lights, store.walls, store.doors, store.ambientColor, store.ambientIntensity] as const,
  () => {
    if (!engine) return;
    engine.markLightingWallsDirty();
    engine.updateLighting(store.lights, store.walls, store.doors, store.ambientColor, store.ambientIntensity);
  },
  { deep: true },
);

// Single light moved/edited — dirty only that polygon
watch(
  () => store.lights,
  (lights, prev) => {
    if (!engine) return;
    // Find changed lights
    for (const light of lights) {
      const old = prev?.find(l => l.id === light.id);
      if (!old || old.x !== light.x || old.y !== light.y || old.radius !== light.radius) {
        engine.markLightDirty(light.id);
      }
    }
    engine.updateLighting(store.lights, store.walls, store.doors, store.ambientColor, store.ambientIntensity);
  },
  { deep: true },
);

// Objects: full rebuild when array structure changes (add/remove/undo)
watch(
  () => store.objects.length,
  () => { if (engine) void engine.rebuildObjects(store.objects); },
);

// Objects: sync existing sprites when properties change (tint, opacity, pos, size, rotation, flip)
watch(
  () => store.objects,
  (objects) => {
    if (!engine) return;
    for (const obj of objects) {
      const sprite = engine.findSpriteById(obj.id);
      if (!sprite) continue;
      sprite.x = obj.x;
      sprite.y = obj.y;
      sprite.width = obj.width;
      sprite.height = obj.height;
      sprite.rotation = obj.rotation;
      sprite.scale.x = obj.flipX ? -Math.abs(sprite.scale.x) : Math.abs(sprite.scale.x);
      sprite.scale.y = obj.flipY ? -Math.abs(sprite.scale.y) : Math.abs(sprite.scale.y);
      engine.applyObjectLook(sprite, obj); // tint + opacity (a stand-in for missing art keeps its plain colour)
    }
    // Weather regions have no sprite — sync their emitters (position,
    // size, config sliders) on the same deep watcher.
    engine.weather.setEmitters(objects, engine.cellSize);
  },
  { deep: true },
);

// Terrain markers
watch(
  () => store.terrainMarkers,
  () => { if (engine) engine.rebuildTerrainMarkers(store.terrainMarkers); },
  { deep: true },
);

// Tokens
// 0.8.348 (lane G-GEN, j0yHpEN0 — "large forge maps have lots of empty rooms"): the editor drew its tokens as a PLAYER
// would see them (rebuildTokens' isDMView defaults to false), so every hidden token — and the Dungeon Forge stamps
// every monster it places hidden, for the DM to reveal at the table — was invisible to the map's own author. The
// editor's DM view (the "DM / Player" toggle) now decides, as it already did for the fog.
watch(
  [() => store.tokens, () => store.isDMView],
  () => { if (engine) void engine.rebuildTokens(store.tokensOnActiveFloor(), store.isDMView); },
  { deep: true },
);

// Zones / effects
watch(
  () => store.effects,
  () => { if (engine) engine.rebuildZones(store.effects); },
  { deep: true },
);

// Labels / text annotations
watch(
  () => store.labels,
  () => { if (engine) engine.rebuildLabels(store.labels); },
  { deep: true },
);

// Traps / hazards
watch(
  () => store.traps,
  () => { if (engine) engine.rebuildTraps(store.traps); },
  { deep: true },
);

// Elevation
watch(
  () => store.elevations,
  () => { if (engine) engine.rebuildElevations(store.elevations); },
  { deep: true },
);

// Fog dirty watcher — rebuild fog overlay whenever store marks it dirty.
// MUST be immediate: fogDirty initializes true, and without the first
// fire it is never consumed back to false, so every later `fogDirty =
// true` write is a true→true no-op that triggers nothing — Hide All /
// Reveal All / both fog brushes rendered NOTHING until an unrelated full
// rebuild happened by ("no discernible difference between Hide
// All and Reveal All", and fog changes appearing later "with no idea how
// it got there").
watch(() => store.fogDirty, (dirty) => {
  if (!dirty || !engine) return;
  engine.updateFog(
    store.gridWidth, store.gridHeight,
    store.fogRevealed, store.exploredCells, store.currentlyVisibleCells,
    store.fogMode, store.isDMView,
  );
  store.fogDirty = false;
}, { immediate: true });

// Sidebar width depends on active tool
const sidebarWide = computed(() =>
  ['object', 'scatter', 'light', 'fogReveal', 'fogHide', 'token', 'forcedMovement', 'room', 'corridor'].includes(store.activeTool),
);

// Tools whose sidebar shows a panel below the tool list. When one is active
// the panel region owns most of the sidebar height (see .sidebar-panel).
const PANEL_TOOLS = new Set([
  'paint', 'erase', 'rect', 'room', 'corridor', 'fill',
  'wall', 'door', 'object', 'scatter', 'light', 'fogReveal', 'fogHide',
  'template', 'terrainMarker', 'forcedMovement', 'token',
]);
const hasSidebarPanel = computed(() => PANEL_TOOLS.has(store.activeTool));

// Right panel: show when select tool is active or objects are selected
const showRightPanel = computed(() =>
  store.activeTool === 'select' || store.selectedObjectIds.length > 0,
);

// ── Layer panel handlers ──────────────────────────────────────────────────────

function onLayerVisibilityChange(layerId: string, visible: boolean): void {
  const layer = store.layers.find(l => l.id === layerId);
  if (layer) layer.visible = visible;
  engine?.setLayerVisible(layerId, visible);
}

function onLayerLockChange(layerId: string, locked: boolean): void {
  const layer = store.layers.find(l => l.id === layerId);
  if (layer) layer.locked = locked;
  engine?.setLayerLocked(layerId, locked);
}

function onLayerOpacityChange(layerId: string, opacity: number): void {
  const layer = store.layers.find(l => l.id === layerId);
  if (layer) layer.opacity = opacity;
  engine?.setLayerOpacity(layerId, opacity);
}

function onLayerSelect(layerId: string): void {
  store.setActiveLayer(layerId);
}

function onLayerReorder(fromIndex: number, toIndex: number): void {
  store.reorderLayer(fromIndex, toIndex);
  syncLayerOrder();
}

function syncLayerOrder(): void {
  if (!engine) return;
  const viewport = engine.getViewport();
  const layerContainers: Record<string, unknown> = {
    terrain:  engine.terrainLayer,
    paths:    engine.pathLayer,
    walls:    engine.wallLayer,
    objects:  engine.objectLayer,
    effects:  engine.effectLayer,
    lighting: engine.lightingLayer,
    labels:   engine.labelLayer,
    fog:      engine.fogLayer,
    grid:     engine.gridLayer,
    tokens:   engine.tokenLayer,
  };
  for (let i = 0; i < store.layers.length; i++) {
    const container = layerContainers[store.layers[i].id];
    if (container) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      viewport.setChildIndex(container as any, i);
    }
  }
  // uiLayer must always be on top
  viewport.setChildIndex(engine.uiLayer, viewport.children.length - 1);
}

// ── Lighting preview toggle ───────────────────────────────────────────────────

function toggleLightingPreview(): void {
  if (!engine) return;
  engine.toggleLightingPreview(store.editorMode === 'play');
  lightingPreviewOn.value = engine.isLightingPreviewOn();
  // Ensure lighting is up to date when toggled on
  if (lightingPreviewOn.value || store.editorMode === 'play') {
    engine.updateLighting(store.lights, store.walls, store.doors, store.ambientColor, store.ambientIntensity);
  }
}

// ── Mode toggle ───────────────────────────────────────────────────────────────

let toolBeforePlay: EditorToolId | null = null;

function toggleEditorMode(): void {
  const newMode = store.editorMode === 'edit' ? 'play' : 'edit';
  store.setMode(newMode);
  // Build tools have no play-mode surface — land on Select, the tool that
  // moves tokens (F8: entering play used to leave you silently holding a
  // paintbrush). Remember the tool so returning to edit restores it and
  // its side panel instead of dumping the user on Select.
  if (newMode === 'play' && !PLAY_TOOL_IDS.has(store.activeTool)) {
    toolBeforePlay = store.activeTool;
    store.activeTool = 'select';
  } else if (newMode === 'edit' && toolBeforePlay) {
    store.activeTool = toolBeforePlay;
    toolBeforePlay = null;
  }
  // Sync all layer states to engine after mode switch
  for (const layer of store.layers) {
    engine?.setLayerVisible(layer.id, layer.visible);
    engine?.setLayerLocked(layer.id, layer.locked);
  }
  // Lighting comes on with play mode — but only when the map HAS lights
  // or a tuned ambient; forcing it on an unlit map just turned the whole
  // canvas near-black (audit 3 note).
  if (engine) {
    const hasLighting = store.lights.length > 0 || store.ambientIntensity > 0.3;
    engine.applyLightingVisibility(newMode === 'play' && hasLighting);
    lightingPreviewOn.value = engine.isLightingPreviewOn();
    if (newMode === 'play' && hasLighting) {
      engine.updateLighting(store.lights, store.walls, store.doors, store.ambientColor, store.ambientIntensity);
    }
  }
}

// ── Drop handler (drag-from-ObjectBrowser onto canvas) ────────────────────────

async function onCanvasDrop(e: DragEvent): Promise<void> {
  e.preventDefault();
  if (!engine) return;
  // A drop while the first-run tutorial overlay is up used to run the
  // whole import flow UNDERNEATH it (background set, auto-wall modal
  // fighting the tour for attention). A drop is a clear intent signal:
  // dismiss the tour and proceed with the import.
  if (activeTutorial.value) skipTutorial();

  // Check if a file (image) was dropped — set as background + offer auto-wall detection
  const files = e.dataTransfer?.files;
  if (files && files.length > 0) {
    const file = files[0];
    // Universal VTT (.uvtt/.dd2vtt/.df2vtt — Dungeondraft/DungeonFog/
    // Arkenforge exports): image + walls + doors + lights in one file.
    if (UVTT_EXTENSIONS.test(file.name) || file.name.toLowerCase().endsWith('.json')) {
      void importUvttFile(file);
      return;
    }
    if (file.type.startsWith('image/')) {
      const dropX = e.clientX; const dropY = e.clientY;
      const reader = new FileReader();
      reader.onload = async () => {
        // Compressed so the background survives map save (Firestore doc
        // limit) and the localStorage autosave.
        const dataUrl = await compressImageDataUrl(reader.result as string);
        // A map with a backdrop already: the second image OVERLAYS as an
        // object instead of silently replacing the background (
        // a user wanted layered map pieces). Replacing stays explicit: remove
        // the background or use Import Map.
        if (store.backgroundImageUrl) {
          await addImageAsObject(dataUrl, dropX, dropY);
          toast.info('Added as an overlay object — select it to move or resize. Remove the background first if you meant to replace it.');
          return;
        }
        // Set as background immediately (undoable)
        store.pushUndo();
        store.backgroundImageUrl = dataUrl;
        await engine!.setBackgroundImage(dataUrl);
        // Store the URL for the auto-wall modal and open it
        pendingBackgroundUrl.value = dataUrl;
        showAutoWallModal.value = true;
      };
      reader.readAsDataURL(file);
      return;
    }
  }

  const assetPath = e.dataTransfer?.getData('application/x-map-asset');
  if (!assetPath) return;

  const url = `${ASSET_BASE}/${assetPath}`;
  if (!canRequestArt(url)) return; // no art pack on this copy
  let texture;
  try {
    texture = await Assets.load(url);
  } catch {
    return;
  }

  const rect = engine.getCanvas().getBoundingClientRect();
  const world = engine.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
  const cs = engine.cellSize;
  const x = Math.floor(world.x / cs) * cs + cs / 2;
  const y = Math.floor(world.y / cs) * cs + cs / 2;

  const naturalW = texture.width;
  const naturalH = texture.height;
  const maxDim = Math.max(naturalW, naturalH);
  const scale = cs / maxDim;

  const obj: PlacedObject = {
    id: crypto.randomUUID(),
    assetPath,
    x,
    y,
    width: naturalW * scale,
    height: naturalH * scale,
    rotation: 0,
    flipX: false,
    flipY: false,
    tint: 0xffffff,
    opacity: 1,
    locked: false,
  };

  store.pushUndo();
  store.addObject(obj);
  store.selectedObjectIds = [obj.id];
  store.selectedAssetPath = assetPath;
  await engine.rebuildObjects(store.objects);
}

/** Place a user image as an overlay OBJECT at the drop point — sized 1:1
 *  world pixels (map fragments export near grid scale), capped to fit the
 *  grid. Selectable/movable/resizable like any object. */
async function addImageAsObject(dataUrl: string, clientX: number, clientY: number): Promise<void> {
  if (!engine) return;
  const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve({ w: el.naturalWidth, h: el.naturalHeight });
    el.onerror = () => reject(new Error('image failed to decode'));
    el.src = dataUrl;
  }).catch(() => null as never);
  if (!dims) { toast.warn('That image could not be read.'); return; }

  const cs = engine.cellSize;
  const maxW = store.gridWidth * cs;
  const maxH = store.gridHeight * cs;
  const fit = Math.min(1, maxW / dims.w, maxH / dims.h);
  const width = Math.max(cs, dims.w * fit);
  const height = Math.max(cs, dims.h * fit);

  const rect = engine.getCanvas().getBoundingClientRect();
  const world = engine.screenToWorld(clientX - rect.left, clientY - rect.top);
  // Center on the drop point, nudged so the object stays on the grid.
  const x = Math.min(Math.max(world.x, width / 2), maxW - width / 2);
  const y = Math.min(Math.max(world.y, height / 2), maxH - height / 2);

  const obj: PlacedObject = {
    id: crypto.randomUUID(),
    assetPath: '',
    imageUrl: dataUrl,
    x, y, width, height,
    rotation: 0, flipX: false, flipY: false,
    tint: 0xffffff, opacity: 1, locked: false,
  };
  store.pushUndo();
  store.addObject(obj);
  store.selectedObjectIds = [obj.id];
  store.activeTool = 'select';
  await engine.rebuildObjects(store.objects);
}

// ── Scatter tool config passthrough ──────────────────────────────────────────

function onScatterConfigChange(config: Parameters<ScatterTool['setConfig']>[0]): void {
  const tool = getTool('scatter') as ScatterTool | undefined;
  tool?.setConfig(config);
}

// ── Pointer events ────────────────────────────────────────────────────────────

// ── Touch choreography ────────────────────────────────────────
// One finger draws with the active tool; two fingers navigate (pinch
// zoom/pan). Without this, pixi-viewport pans on ANY touch drag (its
// mouseButtons filter is mouse-only) while the tool draws with the same
// finger — the mobile "trail of tiny rooms while the view scrolls" bug.
const activeTouchIds = new Set<number>();
let touchStrokeSuppressed = false;

/** Abandon a half-drawn stroke without committing (deactivate resets tool state). */
function cancelToolStroke(): void {
  if (!engine) return;
  const t = getTool(store.activeTool);
  t?.onDeactivate?.(engine);
  t?.onActivate?.(engine);
}

function onPointerCancel(e: PointerEvent): void {
  if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  if (e.pointerType === 'touch') {
    activeTouchIds.delete(e.pointerId);
    if (activeTouchIds.size === 0) {
      engine?.resumeViewportDrag();
      touchStrokeSuppressed = false;
    }
  }
  // Never commit on cancel — the browser took the gesture away.
  cancelToolStroke();
  store.endUndoGroup();
}

function onPointerDown(e: PointerEvent): void {
  if (!engine) return;

  if (e.pointerType === 'touch') {
    activeTouchIds.add(e.pointerId);
    if (activeTouchIds.size === 1) {
      // The finger belongs to the tool — freeze one-finger viewport panning.
      engine.pauseViewportDrag();
      touchStrokeSuppressed = false;
    } else {
      // Second finger = navigation. Abandon the half-drawn stroke and let
      // pinch (still active) pan/zoom; ignore tool events until fingers lift.
      if (!touchStrokeSuppressed) {
        cancelToolStroke();
        touchStrokeSuppressed = true;
      }
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      return;
    }
  }

  // Keep the stroke alive if the pointer wanders off the canvas mid-drag.
  try { engine.getCanvas().setPointerCapture(e.pointerId); } catch { /* unsupported */ }

  // Long-press tracking (tablet context menu)
  if (e.pointerType === 'touch') {
    longPressOrigin = { x: e.clientX, y: e.clientY };
    longPressTimer = setTimeout(() => {
      onContextMenu(e as unknown as MouseEvent);
      longPressTimer = null;
    }, LONG_PRESS_MS);
  }

  // Middle button handled by pixi-viewport
  if (e.button === 1) return;

  // Layer guard: block drawing on hidden or locked layers. Exception: the
  // door tool in play mode — opening/closing doors IS play interaction
  // (and how door traps spring), not map editing.
  const targetLayerId = TOOL_LAYER_MAP[store.activeTool];
  if (targetLayerId) {
    const layerConfig = store.layers.find(l => l.id === targetLayerId);
    const doorPlay = store.activeTool === 'door' && store.editorMode === 'play';
    if (layerConfig && (!layerConfig.visible || (layerConfig.locked && !doorPlay))) return;
  }

  // One gesture = one undo step: pushes between down and up/cancel collapse
  // (mobile splits a single drag into several down/up cycles — undoing a
  // room peeled back one tile at a time, the maintainer 2026-08-07).
  store.beginUndoGroup();
  const toolEvent = engine.buildToolEvent(e);
  getTool(store.activeTool)?.onPointerDown(toolEvent, engine);
}

function onPointerMove(e: PointerEvent): void {
  if (!engine) return;

  // Multi-touch navigation in progress — the tool sits this one out.
  if (e.pointerType === 'touch' && (touchStrokeSuppressed || activeTouchIds.size > 1)) return;

  // Cancel long-press if finger moved too far
  if (longPressOrigin && longPressTimer) {
    const dx = e.clientX - longPressOrigin.x;
    const dy = e.clientY - longPressOrigin.y;
    if (Math.hypot(dx, dy) > LONG_PRESS_TOLERANCE) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  const toolEvent = engine.buildToolEvent(e);
  getTool(store.activeTool)?.onPointerMove(toolEvent, engine);
}

function onPointerUp(e: PointerEvent): void {
  if (!engine) return;

  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }

  if (e.pointerType === 'touch') {
    activeTouchIds.delete(e.pointerId);
    if (activeTouchIds.size === 0) {
      engine.resumeViewportDrag();
      const wasSuppressed = touchStrokeSuppressed;
      touchStrokeSuppressed = false;
      if (wasSuppressed) {
        // Stroke was abandoned for two-finger navigation — nothing to commit.
        store.endUndoGroup();
        zoomDisplay.value = engine.getZoomPercent();
        return;
      }
    } else {
      // Other fingers still down (navigation) — don't forward to the tool.
      return;
    }
  }

  if (e.button === 1) { store.endUndoGroup(); return; }

  const toolEvent = engine.buildToolEvent(e);
  getTool(store.activeTool)?.onPointerUp(toolEvent, engine);
  // Close the gesture's undo group AFTER the tool's commit (RoomTool pushes
  // on pointer-up) so the whole gesture stays one step.
  store.endUndoGroup();

  // Sync zoom display after any interaction (pixi-viewport may have changed it)
  zoomDisplay.value = engine.getZoomPercent();
}

// Selection handles are drawn by SelectTool and only refresh on its own
// pointer events — deselecting or deleting from outside the tool (keyboard,
// context menu, Escape) must ask it to redraw or the handles linger over
// nothing. No-ops unless the select tool is active.
function refreshSelectionHandles(): void {
  if (!engine) return;
  (getTool('select') as SelectTool | undefined)?.drawHandles(engine);
}

// ── Context menu ──────────────────────────────────────────────────────────────

function onContextMenu(e: MouseEvent): void {
  e.preventDefault();
  if (!engine) return;
  // Wall and door tools handle their own context menus via engine.emitContextMenu()
  // (triggered in WallTool.onPointerDown before this event fires)
  if (store.activeTool === 'wall' || store.activeTool === 'door') return;
  const toolEvent = engine.buildToolEvent(e as unknown as PointerEvent);
  contextMenu.value = {
    x: e.clientX,
    y: e.clientY,
    items: buildContextItems(toolEvent),
  };
}

function buildContextItems(
  e: ReturnType<MapEditorEngine['buildToolEvent']>,
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [];

  if (e.cell) {
    const key = `${e.cell.x},${e.cell.y}`;
    const hasTile = key in store.tiles;

    if (hasTile) {
      items.push({
        label: `Erase cell (${e.cell.x}, ${e.cell.y})`,
        icon: '◻',
        action: () => {
          store.pushUndo();
          store.setTile(e.cell!.x, e.cell!.y, 'void');
          engine?.rebuildTerrain(store.tiles);
        },
      });
    } else {
      items.push({
        label: `Paint cell (${e.cell.x}, ${e.cell.y})`,
        icon: '✏',
        action: () => {
          store.pushUndo();
          store.setTile(e.cell!.x, e.cell!.y, store.activeTerrainType);
          engine?.rebuildTerrain(store.tiles);
        },
      });
      items.push({
        label: 'Fill from here',
        icon: '◉',
        action: () => {
          store.pushUndo();
          store.floodFill(e.cell!.x, e.cell!.y, store.activeTerrainType);
          engine?.rebuildTerrain(store.tiles);
        },
      });
    }
    items.push({ label: '', separator: true, action: () => {} });
  }

  // Right-click picks up the object under the cursor even if it wasn't
  // selected first (same hit rules as SelectTool: topmost unlocked wins),
  // so the copy/duplicate/delete items below act on what was clicked.
  if (e.worldX !== undefined && e.worldY !== undefined) {
    for (let i = store.objects.length - 1; i >= 0; i--) {
      const obj = store.objects[i];
      if (obj.locked) continue;
      const halfW = obj.width / 2;
      const halfH = obj.height / 2;
      if (e.worldX >= obj.x - halfW && e.worldX <= obj.x + halfW &&
          e.worldY >= obj.y - halfH && e.worldY <= obj.y + halfH) {
        if (!store.selectedObjectIds.includes(obj.id)) {
          store.selectedObjectIds = [obj.id];
          refreshSelectionHandles();
        }
        break;
      }
    }
  }

  if (store.selectedObjectIds.length > 0) {
    const count = store.selectedObjectIds.length;
    items.push({
      label: `Copy${count > 1 ? ` (${count} objects)` : ''}`,
      icon: '📋',
      shortcut: 'Ctrl+C',
      action: () => {
        store.clipboard = store.objects
          .filter(o => store.selectedObjectIds.includes(o.id))
          .map(o => JSON.parse(JSON.stringify(o)));
      },
    });
    items.push({
      label: `Duplicate${count > 1 ? ` (${count} objects)` : ''}`,
      icon: '📌',
      shortcut: 'Ctrl+D',
      action: () => {
        store.duplicateSelected();
        void engine?.rebuildObjects(store.objects);
      },
    });
    items.push({ label: '', separator: true, action: () => {} });
  }

  // Delete covers objects and on-map-selected wall segments alike.
  const deletableCount = store.selectedObjectIds.length + store.selectedWallIds.length;
  if (deletableCount > 0) {
    items.push({
      label: `Delete${deletableCount > 1 ? ` ${deletableCount} items` : ' selected'}`,
      icon: '🗑',
      shortcut: 'Del',
      danger: true,
      action: () => {
        const hadWalls = store.selectedWallIds.length > 0;
        store.deleteSelection();
        void engine?.rebuildObjects(store.objects);
        if (hadWalls) {
          engine?.rebuildWalls(store.walls, store.doors);
          engine?.rebuildDoors(store.walls, store.doors);
        }
        refreshSelectionHandles();
      },
    });
    items.push({ label: '', separator: true, action: () => {} });
  }

  items.push({
    label: 'Select All',
    shortcut: 'Ctrl+A',
    action: () => {
      store.selectedObjectIds = store.objects.filter(o => !o.locked).map(o => o.id);
    },
  });
  items.push({
    label: 'Paste',
    icon: '📌',
    shortcut: 'Ctrl+V',
    disabled: store.clipboard.length === 0,
    action: () => {
      store.pushUndo();
      const pasted = store.clipboard.map(o => ({
        ...JSON.parse(JSON.stringify(o)),
        id: crypto.randomUUID(),
        x: o.x + 32,
        y: o.y + 32,
      }));
      store.objects.push(...pasted);
      store.selectedObjectIds = pasted.map(o => o.id);
    },
  });

  return items;
}

// ── Dungeon Forge ─────────────────────────────────────────────────────────────
// One click, one dungeon: layout (dungeonGen) → composition onto the real
// map systems (dungeonComposer) → furnishing via the engine's dressing
// pipeline → monsters/loot from the compendium (offline fallback keeps it
// working without the API). Replaces the canvas content; clearAll's undo
// entry brings the previous map back.

const showForge = ref(false);
const forging = ref(false);
const forgeProgress = ref('');

const forgeFetchers = {
  async randomMonster(levelMin: number, levelMax: number, groupRole: string): Promise<Monster | null> {
    const cap = groupRole.charAt(0).toUpperCase() + groupRole.slice(1);
    const res = await api.getEntries({
      category: 'monster', random: true, limit: 1,
      level_min: Math.max(1, levelMin), level_max: Math.min(40, levelMax),
      include: { groupRole: [cap] },
    });
    const hit = res.items?.[0];
    if (!hit?.id) return null;
    const detail = await api.getEntry(hit.id);
    return parseCompendiumMonster(detail.entry as Parameters<typeof parseCompendiumMonster>[0]);
  },
  async randomItem(level: number): Promise<{ name: string; level: number } | null> {
    const res = await api.getEntries({
      category: 'item', random: true, limit: 1,
      level_min: level, level_max: level,
    });
    const hit = res.items?.[0] as { name?: string; level?: number } | undefined;
    return hit?.name ? { name: hit.name, level: hit.level ?? level } : null;
  },
};

async function forgeDungeon(opts: {
  themeId: string; style: DungeonStyle; size: DungeonSize;
  furnish: FurnishLevel; partyLevel: number; partySize: number;
  difficulty: 'easy' | 'standard' | 'hard'; seed: number;
}): Promise<void> {
  if (!engine || forging.value) return;
  forging.value = true;
  try {
    forgeProgress.value = 'Laying out rooms and corridors…';
    const plan = generateDungeon({ seed: opts.seed, size: opts.size, style: opts.style });
    const forgeOpts: ForgeOptions = {
      themeId: opts.themeId, furnish: opts.furnish,
      partyLevel: opts.partyLevel, partySize: opts.partySize,
      difficulty: opts.difficulty, cellSize: store.cellSize,
      // 0.8.348 (j0yHpEN0): every room but the entrance gets a garrison, a trap or a cache of its own.
      fillEveryRoom: true,
    };
    const composed = composeDungeon(plan, forgeOpts);

    // Replace the canvas content (clearAll pushes the undo entry that
    // restores whatever was open). Forged maps are NEW maps — never
    // silently overwrite the map that happened to be open.
    store.clearAll();
    // 0.8.348 (lane G-GEN, j0yHpEN0 — "content outside the boundaries"): clearAll keeps TOKENS (they are global,
    // across floors), so every token of the map that was open stayed on the canvas and floated in the forged map's
    // rock — or past its edge when the old map was bigger. A forged map is a new map: the old tokens go too (the
    // undo entry clearAll pushed brings them back).
    store.tokens = [];
    store.mapId = null;
    const themeLabel = getTheme(opts.themeId)?.label ?? opts.themeId;
    store.mapName = `Forged ${themeLabel} (L${opts.partyLevel}, seed ${plan.seed})`;
    store.gridWidth = composed.gridWidth;
    store.gridHeight = composed.gridHeight;
    // clearAll emptied the fog; growing the grid then revealed only the strip the old map did not cover. A fresh
    // map is fully revealed (`resetMap`'s rule) — fog is the DM's to add.
    store.revealAll();
    store.smoothDiagonals = composed.smoothDiagonals;
    for (const [k, v] of Object.entries(composed.tiles)) store.tiles[k] = v;
    store.walls.push(...composed.walls);
    store.doors.push(...composed.doors);
    store.labels.push(...composed.labels);
    store.traps.push(...composed.traps);
    store.terrainMarkers.push(...composed.terrainMarkers);

    forgeProgress.value = 'Furnishing rooms…';
    await engine.preloadTerrainTextures(store.tiles);
    const props = await engine.buildDressingObjects(composed.propPlans);
    for (const o of props) store.addObject(o);
    // Lit props emit real light — same rule as the room tool.
    const cs = store.cellSize;
    for (const p of composed.propPlans) {
      if (p.category !== 'lighting' || !/fire|campfire|bonfire|candelabra/.test(p.assetPath)) continue;
      store.addLight({
        id: crypto.randomUUID(),
        x: (p.cx + p.sizeCells / 2) * cs, y: (p.cy + p.sizeCells / 2) * cs,
        radius: 4, color: 0xffb066, intensity: 0.85, animation: 'flicker',
      });
    }

    forgeProgress.value = 'Rolling monsters and treasure…';
    const populated = await populateDungeon(composed, forgeOpts, forgeFetchers);
    for (const t of populated.tokens) store.addToken(t);
    // Treasure chests: materialize + attach the loot manifest.
    const chestProps = await engine.buildDressingObjects(composed.chests.map(c => ({
      assetPath: c.assetPath, cx: c.cx, cy: c.cy, sizeCells: 1,
      category: 'furniture-container', role: 'perimeter' as const,
      rotation: 0, renderScale: 0.9,
    })));
    composed.chests.forEach((c, i) => {
      const obj = chestProps[i];
      if (!obj) {
        // Texture failed to load — never let treasure vanish silently
        // (the first browser pass lost the chest to a bad asset path).
        console.warn('[forge] chest art failed to load:', c.assetPath);
        toast.warn('The treasure chest art failed to load — loot listed in the map notes instead.');
        store.labels.push({
          id: crypto.randomUUID(),
          x: (c.cx + 0.5) * store.cellSize, y: (c.cy + 0.5) * store.cellSize,
          text: `Treasure: ${(populated.chestItems.get(c.roomId) ?? []).map(it => it.name).join(', ')}`,
          fontSize: 11, color: 0xd8b866, dmOnly: true,
        });
        return;
      }
      obj.containerItems = populated.chestItems.get(c.roomId) ?? [];
      store.addObject(obj);
    });

    forgeProgress.value = 'Raising the walls…';
    rebuildAll();
    engine.fitToScreen();
    const monsterCount = populated.tokens.length;
    toast.success(`Dungeon forged: ${plan.rooms.length} rooms, ${monsterCount} monsters (${populated.totalXp} XP), `
      + `${composed.traps.length} trap${composed.traps.length === 1 ? '' : 's'}. Seed ${plan.seed} — save it if it's a keeper.`);
    showForge.value = false;
  } catch (e) {
    console.error('Dungeon Forge failed:', e);
    toast.error(`The forge sputtered: ${String((e as Error).message ?? e).slice(0, 120)}`);
  } finally {
    forging.value = false;
    forgeProgress.value = '';
  }
}

// ── Rebuild all engine layers (after undo/redo) ───────────────────────────────

function rebuildAll(): void {
  if (!engine) return;
  // Engine grid dims were set once at init and never synced — loading a map
  // with different dimensions (or resizing the grid) left the engine's world
  // at the old size: stale grid draw, brush/fill clamps, background bounds.
  if (engine.gridWidth !== store.gridWidth || engine.gridHeight !== store.gridHeight) {
    engine.gridWidth = store.gridWidth;
    engine.gridHeight = store.gridHeight;
    engine.drawGrid();
  }
  engine.setSmoothDiagonals(store.smoothDiagonals);
  engine.rebuildTerrain(store.tiles);
  engine.rebuildWalls(store.walls, store.doors);
  engine.rebuildDoors(store.walls, store.doors);
  void engine.rebuildObjects(store.objects);
  engine.rebuildTerrainMarkers(store.terrainMarkers);
  void engine.rebuildTokens(store.tokensOnActiveFloor(), store.isDMView);
  engine.rebuildZones(store.effects);
  engine.rebuildLabels(store.labels);
  engine.rebuildTraps(store.traps);
  engine.rebuildElevations(store.elevations);
  engine.updateFog(store.gridWidth, store.gridHeight, store.fogRevealed,
    store.exploredCells, store.currentlyVisibleCells, store.fogMode, store.isDMView);
  // Fog is now current — consume the dirty flag so the next fog action's
  // `fogDirty = true` is a real false→true transition the watcher sees.
  // (The immediate watcher fire happens before the engine exists and
  // bails, so THIS is what primes the cycle on mount/load/new-map.)
  store.fogDirty = false;
  // Re-render lighting so undo/redo of light changes takes effect immediately
  engine.markLightingWallsDirty();
  engine.updateLighting(store.lights, store.walls, store.doors, store.ambientColor, store.ambientIntensity);
  // Imported background image (now persisted with the map) — applied here so
  // load, new-map (null clears), and autosave restore all repaint it.
  engine.setBackgroundTransform(store.backgroundTransform ?? null);
  void engine.setBackgroundImage(store.backgroundImageUrl ?? null);
  engine.setBackgroundOpacity(store.backgroundOpacity ?? 1);
}

// ── Keyboard shortcuts ────────────────────────────────────────────────────────

const TOOL_SHORTCUTS: Record<string, EditorToolId> = {
  p: 'paint',   e: 'erase',  r: 'rect',  o: 'room',  n: 'corridor',  f: 'fill',
  w: 'wall',    d: 'door',   b: 'object', c: 'scatter', v: 'select',
  l: 'light',   m: 'measure', t: 'label',
  q: 'fogReveal', x: 'fogHide',
  a: 'template', k: 'terrainMarker', u: 'forcedMovement', i: 'token',
  h: 'pan',
};

function onKeyDown(e: KeyboardEvent): void {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  // ? = keyboard shortcuts modal
  if (e.key === '?' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    showShortcutsModal.value = !showShortcutsModal.value;
    return;
  }

  // Space = temporary pan mode (left-click drag)
  if (e.key === ' ' && !e.ctrlKey && !spacePanning) {
    e.preventDefault();
    spacePanning = true;
    prevToolBeforeSpace = store.activeTool;
    engine?.enablePanMode();
    if (canvasContainer.value) canvasContainer.value.style.cursor = 'grab';
    return;
  }

  // Token movement: ARROW keys whenever a token is selected (no shortcut
  // collisions); WASD only while the Token tool is active — with a token
  // selected under any other tool, W/A/S/D stole the wall/template/snap/
  // door shortcuts and "pressing W moved my token" (audit find; the
  // fiddliness class a user reported).
  if (!e.ctrlKey && !e.metaKey && !e.altKey && store.selectedTokenId) {
    const wasdActive = store.activeTool === 'token';
    const moves: Record<string, { dx: number; dy: number }> = {
      ...(wasdActive ? {
        w: { dx: 0, dy: -1 }, a: { dx: -1, dy: 0 },
        s: { dx: 0, dy: 1 },  d: { dx: 1, dy: 0 },
      } : {}),
      arrowup: { dx: 0, dy: -1 }, arrowleft: { dx: -1, dy: 0 },
      arrowdown: { dx: 0, dy: 1 }, arrowright: { dx: 1, dy: 0 },
    };
    const dir = moves[e.key.toLowerCase()];
    if (dir) {
      e.preventDefault();
      const token = store.tokens.find(t => t.id === store.selectedTokenId);
      if (token) {
        store.updateToken(token.id, { x: token.x + dir.dx, y: token.y + dir.dy });
      }
      return;
    }
  }

  // Tool shortcuts (no modifier keys). Build tools are inert in Play Mode
  // — their rail is hidden, and a stray P mid-session must not put a
  // paintbrush in the DM's hand.
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const tool = TOOL_SHORTCUTS[e.key.toLowerCase()];
    if (tool && (store.editorMode !== 'play' || PLAY_TOOL_IDS.has(tool))) {
      e.preventDefault(); store.activeTool = tool; return;
    }
  }

  // Grid toggle
  if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault(); store.showGrid = !store.showGrid; return;
  }

  // Snap toggle
  if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault(); store.snapToGrid = !store.snapToGrid; return;
  }

  // Home = reset view
  if (e.key === 'Home') {
    e.preventDefault(); resetView(); return;
  }

  // Fit to screen (Ctrl+F)
  if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
    e.preventDefault();
    fitToScreen();
    return;
  }

  // Save (Ctrl+S) — trigger save-load-bar save via DOM click
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    // Find and click the save button
    const saveBtn = document.querySelector('.sl-btn--save') as HTMLButtonElement | null;
    saveBtn?.click();
    return;
  }

  // Undo
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
    e.preventDefault();
    store.undo();
    rebuildAll();
    return;
  }

  // Redo
  if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
    e.preventDefault();
    store.redo();
    rebuildAll();
    return;
  }

  // Brush size
  if (e.key === '[') { store.brushSize = BrushHelper.prevSize(store.brushSize); return; }
  if (e.key === ']') { store.brushSize = BrushHelper.nextSize(store.brushSize); return; }

  // Escape — cancel wall drawing, close context menu, deselect
  if (e.key === 'Escape') {
    e.preventDefault();
    contextMenu.value = null;
    if (store.activeTool === 'wall') {
      (getTool('wall') as WallTool | undefined)?.cancel();
    }
    store.selectedObjectIds = [];
    store.selectedWallIds = [];
    refreshSelectionHandles();
    return;
  }

  // Shift+L — toggle lighting preview
  if (e.shiftKey && e.key.toLowerCase() === 'l' && !e.ctrlKey) {
    e.preventDefault();
    toggleLightingPreview();
    return;
  }

  // Shift+V — toggle DM / Player view
  if (e.shiftKey && e.key.toLowerCase() === 'v' && !e.ctrlKey) {
    e.preventDefault();
    store.toggleView();
    return;
  }

  // Delete selected objects AND wall segments (works in any tool mode).
  // One undo step covers the whole selection; doors go with their wall.
  if ((e.key === 'Delete' || e.key === 'Backspace') &&
      (store.selectedObjectIds.length > 0 || store.selectedWallIds.length > 0)) {
    e.preventDefault();
    const hadWalls = store.selectedWallIds.length > 0;
    store.deleteSelection();
    void engine?.rebuildObjects(store.objects);
    if (hadWalls) {
      engine?.rebuildWalls(store.walls, store.doors);
      engine?.rebuildDoors(store.walls, store.doors);
    }
    refreshSelectionHandles();
    return;
  }

  // Delete selected light (when light tool is active)
  if ((e.key === 'Delete' || e.key === 'Backspace') && store.activeTool === 'light') {
    e.preventDefault();
    (getTool('light') as LightTool | undefined)?.deleteSelected();
    return;
  }

  // Group / Ungroup (Ctrl+G / Ctrl+Shift+G)
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
    e.preventDefault();
    if (e.shiftKey) {
      store.ungroupSelected();
    } else {
      store.groupSelected();
    }
    return;
  }

  // Select-tool-specific shortcuts
  if (store.activeTool === 'select') {
    // Copy
    if ((e.ctrlKey || e.metaKey) && e.key === 'c') {
      e.preventDefault();
      store.clipboard = store.objects
        .filter(o => store.selectedObjectIds.includes(o.id))
        .map(o => JSON.parse(JSON.stringify(o)));
      return;
    }
    // Paste
    if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
      e.preventDefault();
      store.pushUndo();
      const pasted = store.clipboard.map(o => ({
        ...JSON.parse(JSON.stringify(o)),
        id: crypto.randomUUID(),
        x: o.x + 32,
        y: o.y + 32,
      }));
      store.objects.push(...pasted);
      store.selectedObjectIds = pasted.map(o => o.id);
      return;
    }
    // Duplicate (Ctrl+D)
    if ((e.ctrlKey || e.metaKey) && e.key === 'd') {
      e.preventDefault();
      store.duplicateSelected();
      void engine?.rebuildObjects(store.objects);
      return;
    }
    // Select all (Ctrl+A)
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
      e.preventDefault();
      store.selectAll();
      return;
    }
    // Flip horizontal
    if (e.key === 'h' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      for (const id of store.selectedObjectIds) {
        const obj = store.objects.find(o => o.id === id);
        if (obj) obj.flipX = !obj.flipX;
      }
      return;
    }
    // Flip vertical
    if (e.key === 'j' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      for (const id of store.selectedObjectIds) {
        const obj = store.objects.find(o => o.id === id);
        if (obj) obj.flipY = !obj.flipY;
      }
      return;
    }
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.key === ' ' && spacePanning) {
    spacePanning = false;
    engine?.disablePanMode();
    if (prevToolBeforeSpace) {
      store.activeTool = prevToolBeforeSpace;
      prevToolBeforeSpace = null;
    }
  }
}

// ── Zoom controls ─────────────────────────────────────────────────────────────

function zoomIn(): void {
  engine?.zoomIn();
  zoomDisplay.value = engine?.getZoomPercent() ?? 100;
}

function zoomOut(): void {
  engine?.zoomOut();
  zoomDisplay.value = engine?.getZoomPercent() ?? 100;
}

function resetView(): void {
  engine?.resetView();
  zoomDisplay.value = 100;
}

/** Update 2 (B2): the top bar's Hand — into the pan tool, and back to the tool that was in hand before it. */
let toolBeforeHand: typeof store.activeTool | null = null;
function toggleHandTool(): void {
  if (store.activeTool === 'pan') { store.activeTool = toolBeforeHand && toolBeforeHand !== 'pan' ? toolBeforeHand : 'select'; toolBeforeHand = null; return; }
  toolBeforeHand = store.activeTool;
  store.activeTool = 'pan';
}

function fitToScreen(): void {
  engine?.fitToScreen();
  zoomDisplay.value = engine?.getZoomPercent() ?? 100;
}

// ── Save/Load handlers ───────────────────────────────────────────────────────

function onNewMap(): void {
  store.resetMap();
  clearAutoSave();
  rebuildAll();
  engine?.drawGrid();
}

// ── Universal VTT import (.uvtt/.dd2vtt/.df2vtt) ─────────────────────────────

/** Restore a dropped Heroic4e map file — the full map replaces the canvas
 *  (confirmed first when there's work on it). Same apply path as the Load
 *  modal, minus the cloud. */
async function importNativeMapFile(fileName: string, json: Record<string, unknown>): Promise<void> {
  const hasWork = Object.keys(store.tiles).length > 0 || store.walls.length > 0
    || store.objects.length > 0 || store.tokens.length > 0 || !!store.backgroundImageUrl;
  if (hasWork) {
    const ok = await confirmDialog({
      title: `Load "${(json.meta as { name?: string })?.name ?? fileName}"?`,
      message: 'This replaces the map currently on the canvas. Save or export first if you want to keep it.',
      confirmLabel: 'Load map',
    });
    if (!ok) return;
  }
  try {
    // V2 payloads (today's export format) load as-is — migrateV1toV2
    // REBUILDS assuming V1 shapes and would drop object-form tiles, fog,
    // tokens, and the name (round-trip validation caught exactly that).
    const data = (json as { version?: number }).version === 2
      ? (json as unknown as Parameters<typeof deserializeMapState>[1])
      : migrateV1toV2(json);
    deserializeMapState(store, data);
    // A restored file is a NEW local copy — never silently overwrite the
    // cloud save it was exported from.
    store.mapId = null;
    store.lastSavedAt = null;
    onMapLoaded(data);
    toast.info(`Loaded "${data.meta.name}" from file — use Save to keep it.`);
  } catch (err) {
    console.error('Map file import failed:', err);
    toast.warn(`${fileName} couldn't be restored — is it a Heroic4e map export?`);
  }
}

async function importUvttFile(file: File): Promise<void> {
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch {
    toast.warn(`${file.name} isn't valid JSON`);
    return;
  }
  // Native Heroic4e map file (the Export modal's full-fidelity backup)?
  // Restore it whole instead of treating it as a UVTT.
  if (isNativeMapPayload(json)) {
    await importNativeMapFile(file.name, json);
    return;
  }
  if (!isUvttPayload(json)) {
    toast.warn(`${file.name} doesn't look like a map file (Universal VTT or Heroic4e map export)`);
    return;
  }
  const res = parseUvtt(json, store.cellSize);
  store.pushUndo();

  store.gridWidth = res.gridWidth;
  store.gridHeight = res.gridHeight;
  await applyGridSize();

  store.walls.push(...res.walls);
  store.doors.push(...res.doors);
  store.lights.push(...res.lights);
  // environment.ambient_light (or baked_lighting → 1) from the file — the
  // editor previously kept whatever ambient the current map had.
  if (typeof res.ambient === 'number') {
    store.ambientIntensity = Math.min(1, Math.max(0.05, res.ambient));
  }

  if (res.backgroundDataUrl) {
    // Embedded PNGs are full-resolution (often 10MB+ as base64) — compress
    // to the same budget as image imports so the map still saves.
    const compressed = await compressImageDataUrl(res.backgroundDataUrl);
    store.backgroundImageUrl = compressed;
    await engine?.setBackgroundImage(compressed);
  }

  rebuildAll();
  // Group the imported walls in the layer tree (same flow as auto-walls).
  onAutoWallsApproved(res.walls.map(w => w.id));

  const bits = [
    `${res.gridWidth}×${res.gridHeight}`,
    `${res.walls.length} walls`,
    res.doors.length ? `${res.doors.length} doors` : null,
    res.lights.length ? `${res.lights.length} lights` : null,
  ].filter(Boolean).join(', ');
  toast.info(`Imported ${file.name}: ${bits}`);
  for (const w of res.warnings) toast.warn(w);
}

// ── Imported background controls ─────────────────────────────────────────────

function onBackgroundOpacity(v: number): void {
  if (!Number.isFinite(v)) return;
  store.backgroundOpacity = v;
  engine?.setBackgroundOpacity(v);
}

function removeBackground(): void {
  // Undoable — and therefore NO immediate Storage deletion: undoing the
  // remove must bring the image back, so the stored file survives until
  // the map is saved without it (orphans are small; a cleanup sweep can
  // reap them later).
  store.pushUndo();
  store.backgroundImageUrl = null;
  store.backgroundOpacity = 1;
  engine?.setBackgroundOpacity(1);
  void engine?.setBackgroundImage(null);
}

/** Resize the grid so the imported image keeps its proportions (square
 *  cells) instead of stretching to whatever the grid happened to be. */
/** Background placement (cells). Editing any field creates/updates the
 *  transform; clearing all four returns to full-grid stretch. Defaults
 *  seed from the current grid so editing one number doesn't collapse
 *  the image (composite maps need the image movable). */
function onBgPlace(field: 'x' | 'y' | 'w' | 'h', ev: Event): void {
  const raw = (ev.target as HTMLInputElement).value.trim();
  const cur = store.backgroundTransform ?? { x: 0, y: 0, w: store.gridWidth, h: store.gridHeight };
  if (raw === '') {
    store.backgroundTransform = null; // any cleared field = back to full-grid
  } else {
    // lane V: fractions allowed — a picture lined up from one marked square sits at e.g. 0.717 of a square.
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) return;
    store.backgroundTransform = { ...cur, [field]: field === 'w' || field === 'h' ? Math.max(1, n) : n };
  }
  engine?.setBackgroundTransform(store.backgroundTransform);
}

async function onFitGridToImage(dims: { width: number; height: number }): Promise<void> {
  store.gridWidth = dims.width;
  store.gridHeight = dims.height;
  // Whole-square counts stretch the picture over the whole grid (lane V: a placement from a marked square is dropped).
  store.backgroundTransform = null;
  engine?.setBackgroundTransform(null);
  await applyGridSize();
  // Re-apply so the sprite rescales to the new grid bounds.
  const url = store.backgroundImageUrl;
  if (url && engine) {
    await engine.setBackgroundImage(null);
    await engine.setBackgroundImage(url);
  }
  engine?.fitToScreen();
  zoomDisplay.value = engine?.getZoomPercent() ?? 100;
}

/** lane V (Discord): the grid sized and the picture placed from one marked square (utils/gridAlign.ts) —
 *  its own grid lines on the map's, even when they do not start at its corner or it is 15.8 squares across. */
async function onAlignGridToImage(p: GridPlacement): Promise<void> {
  store.pushUndo();
  store.gridWidth = p.gridWidth;
  store.gridHeight = p.gridHeight;
  store.backgroundTransform = { ...p.transform };
  await applyGridSize();
  engine?.setBackgroundTransform(store.backgroundTransform);
  const url = store.backgroundImageUrl;
  if (url && engine) {
    await engine.setBackgroundImage(null);
    await engine.setBackgroundImage(url);
  }
  engine?.fitToScreen();
  zoomDisplay.value = engine?.getZoomPercent() ?? 100;
}

function onAutoWallsApproved(wallIds: string[]): void {
  // Create a group in the layer tree containing all the auto-detected walls
  if (wallIds.length > 0) {
    layerTreeStore.rebuildFromStore();
    const groupId = layerTreeStore.createGroup('layer:walls', 'Imported Map Walls');
    // Move each wall node into the group
    for (const wallId of wallIds) {
      const nodeId = `item:${wallId}`;
      const node = layerTreeStore.nodes.get(nodeId);
      if (node) {
        node.parentId = groupId;
      }
    }
    // Expand the walls layer so the group is visible
    const wallsLayer = layerTreeStore.nodes.get('layer:walls');
    if (wallsLayer && !wallsLayer.expanded) {
      layerTreeStore.toggleExpanded('layer:walls');
    }
  }
}

function onMapLoaded(data?: { layerTreeGroups?: unknown[] | null; layerTreeItemGroups?: Record<string, string> | null; layerTreeItemLabels?: Record<string, string> | null }): void {
  clearAutoSave();
  rebuildAll();
  engine?.drawGrid();
  // Rebuild tree and restore groups + custom item names from loaded data
  layerTreeStore.rebuildFromStore();
  if (data?.layerTreeGroups || data?.layerTreeItemLabels) {
    layerTreeStore.restoreGroups(
      (data.layerTreeGroups ?? undefined) as Parameters<typeof layerTreeStore.restoreGroups>[0],
      data.layerTreeItemGroups ?? undefined,
      data.layerTreeItemLabels ?? undefined,
    );
  }
}

// ── Grid size ─────────────────────────────────────────────────────────────────

async function applyGridSize(): Promise<void> {
  const w = store.gridWidth;
  const h = store.gridHeight;

  // Check if shrinking would remove content
  let itemsOutside = 0;
  for (const key of Object.keys(store.tiles)) {
    const [x, y] = key.split(',').map(Number);
    if (x >= w || y >= h) itemsOutside++;
  }
  for (const obj of store.objects) {
    if (obj.x > w * store.cellSize || obj.y > h * store.cellSize) itemsOutside++;
  }

  if (itemsOutside > 0) {
    if (!(await confirmDialog({ title: 'Shrink the grid?', message: `${itemsOutside} tile(s) and object(s) outside the new bounds are removed.`, confirmLabel: 'Shrink' }))) {
      return;
    }
    store.pushUndo();
  }

  for (const key of Object.keys(store.tiles)) {
    const [x, y] = key.split(',').map(Number);
    if (x >= w || y >= h) store.setTile(x, y, 'void');
  }
  // Remove objects outside bounds
  store.objects = store.objects.filter(o => o.x <= w * store.cellSize && o.y <= h * store.cellSize);

  // Reconcile fog with the new bounds — resizes (incl. map-image imports)
  // kept the OLD grid's revealed set, so the status bar could read
  // "Fog: 224/80" and freshly exposed area sat fogged black.
  // Out-of-bounds cells drop; if nothing in-bounds is revealed, reveal
  // everything (same posture as the legacy-load guard).
  const inBounds = (key: string) => {
    const [x, y] = key.split(',').map(Number);
    return x >= 0 && y >= 0 && x < w && y < h;
  };
  const prunedRevealed = new Set([...store.fogRevealed].filter(inBounds));
  if (prunedRevealed.size === 0) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) prunedRevealed.add(`${x},${y}`);
  }
  store.fogRevealed = prunedRevealed;
  store.exploredCells = new Set([...store.exploredCells].filter(inBounds));
  store.fogDirty = true;

  // Sync the engine's world to the new dims (they were only ever set at init)
  if (engine) { engine.gridWidth = w; engine.gridHeight = h; }
  engine?.drawGrid();
  engine?.rebuildTerrain(store.tiles);
  void engine?.rebuildObjects(store.objects);
}
</script>

<template>
  <div class="map-editor" :class="{ 'map-editor--focus': focusMode }" role="application" aria-label="Map Editor">

    <!-- Topbar -->
    <div class="editor-topbar">
      <!-- Phone: focus mode hides the site header, leaving no way back to
           the site — this is the exit. -->
      <button class="topbar-back" aria-label="Back to Heroic 4e" title="Back to Heroic 4e" @click="router.push('/')">←</button>
      <div class="topbar-title">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" class="topbar-icon">
          <rect x="3" y="3" width="18" height="18" rx="2" stroke="currentColor" stroke-width="1.5"/>
          <path d="M3 9h18M3 15h18M9 3v18M15 3v18" stroke="currentColor" stroke-width="1" opacity=".5"/>
        </svg>
        Map Editor
      </div>

      <input
        v-model="store.mapName"
        class="map-name-input"
        placeholder="Untitled Map"
        aria-label="Map name"
      />
      <SavedChip :saved-at="lastSavedAt" />

      <FloorBar @switched="rebuildAll" />

      <div class="topbar-grid-controls">
        <label>W
          <input v-model.number="store.gridWidth" type="number" min="4" max="60" class="grid-input" @change="applyGridSize" />
        </label>
        <span class="topbar-sep">×</span>
        <label>H
          <input v-model.number="store.gridHeight" type="number" min="4" max="40" class="grid-input" @change="applyGridSize" />
        </label>
      </div>

      <div class="topbar-toggles">
        <button class="topbar-toggle" :class="{ active: store.showGrid }" @click="store.showGrid = !store.showGrid" title="Toggle grid (G)">Grid</button>
        <button class="topbar-toggle" :class="{ active: store.smoothDiagonals }" @click="store.smoothDiagonals = !store.smoothDiagonals" title="Smooth diagonals: staircase floor edges render as 45° chamfers — real 90° corners stay square (they still give cover)">Diagonals</button>
        <button class="topbar-toggle topbar-toggle--icon" title="Dungeon Forge: generate a complete themed dungeon — rooms, doors, furnishings, monsters, traps, treasure" @click="showForge = true"><ForgeIcon :size="14" :stroke-width="2" aria-hidden="true" /> Forge</button>
        <button class="topbar-toggle" :class="{ active: store.snapToGrid }" @click="store.snapToGrid = !store.snapToGrid" title="Toggle snap (S)">Snap</button>
        <button class="topbar-toggle" :class="{ active: lightingPreviewOn }" @click="toggleLightingPreview" title="Toggle lighting preview (Shift+L)">Lighting</button>
        <button
          class="topbar-toggle topbar-toggle--icon"
          :class="{ active: !store.isDMView }"
          title="Toggle DM / Player view (Shift+V)"
          @click="store.toggleView()"
        >
          <component :is="store.isDMView ? DmViewIcon : PlayerViewIcon" :size="14" :stroke-width="2" aria-hidden="true" /> {{ store.isDMView ? 'DM view' : 'Player view' }}
        </button>
      </div>

      <div class="zoom-controls">
        <button class="zoom-btn" :disabled="store.undoStack.length === 0" @click="store.undo()" title="Undo (Ctrl+Z)" aria-label="Undo"><UndoIcon :size="15" :stroke-width="2" aria-hidden="true" /></button>
        <button class="zoom-btn" :disabled="store.redoStack.length === 0" @click="store.redo()" title="Redo (Ctrl+Y)" aria-label="Redo"><RedoIcon :size="15" :stroke-width="2" aria-hidden="true" /></button>
        <span class="topbar-sep" aria-hidden="true"></span>
        <!-- Update 2 (B2): the hand, where the eye is. It was the last tool of the last group in the left panel (and
             Space-drag, for those who knew). Pressed again, it gives back the tool you had. -->
        <button
          class="zoom-btn zoom-btn--hand"
          :class="{ active: store.activeTool === 'pan' }"
          :aria-pressed="store.activeTool === 'pan'"
          title="Hand: drag to move around the map (H, or hold Space with any tool). Press again for the tool you had."
          data-testid="editor-hand"
          @click="toggleHandTool"
        ><HandIcon :size="15" :stroke-width="2" aria-hidden="true" /><span class="zoom-btn__word">Hand</span></button>
        <button class="zoom-btn" @click="zoomOut" title="Zoom out" aria-label="Zoom out"><ZoomOutIcon :size="15" :stroke-width="2" aria-hidden="true" /></button>
        <span class="zoom-display" @click="resetView" title="Reset to 100% (Home)">{{ zoomDisplay }}%</span>
        <button class="zoom-btn" @click="zoomIn" title="Zoom in" aria-label="Zoom in"><ZoomInIcon :size="15" :stroke-width="2" aria-hidden="true" /></button>
        <button class="zoom-btn zoom-btn--fit" @click="fitToScreen" title="Fit map to screen" aria-label="Fit map to screen"><FitIcon :size="15" :stroke-width="2" aria-hidden="true" /></button>
      </div>

      <MapSaveLoadBar
        @show-load="showLoadModal = true"
        @show-export="showExportModal = true"
        @show-help="showShortcutsModal = true"
        @new-map="onNewMap"
      />

      <div class="topbar-actions">
        <!-- Imported-background controls: visible once a map image is set -->
        <div v-if="store.backgroundImageUrl" class="bg-controls" title="Imported map image">
          <span class="bg-controls-label">Map image</span>
          <input
            type="range" min="0.1" max="1" step="0.05"
            :value="store.backgroundOpacity"
            class="bg-opacity-slider"
            title="Background image opacity"
            aria-label="Background image opacity"
            @input="onBackgroundOpacity(($event.target as HTMLInputElement).valueAsNumber)"
          />
          <div class="bg-place" title="Place the image on the grid (cells): X, Y, width, height. Blank = fill the whole grid.">
            <input type="number" class="bg-place-input" placeholder="X" :value="store.backgroundTransform?.x ?? ''" @change="onBgPlace('x', $event)" aria-label="Image X (cells)" />
            <input type="number" class="bg-place-input" placeholder="Y" :value="store.backgroundTransform?.y ?? ''" @change="onBgPlace('y', $event)" aria-label="Image Y (cells)" />
            <input type="number" class="bg-place-input" placeholder="W" :value="store.backgroundTransform?.w ?? ''" @change="onBgPlace('w', $event)" aria-label="Image width (cells)" />
            <input type="number" class="bg-place-input" placeholder="H" :value="store.backgroundTransform?.h ?? ''" @change="onBgPlace('h', $event)" aria-label="Image height (cells)" />
          </div>
          <button
            class="bg-remove-btn"
            title="Remove the imported map image"
            aria-label="Remove the imported map image"
            @click="removeBackground"
          >✕</button>
        </div>
        <button
          class="topbar-btn topbar-btn--ghost"
          title="Import a map image (JPG/PNG) as the background, with optional wall auto-detection"
          @click="showAutoWallModal = true"
        >
          Import Map
        </button>
        <button
          class="topbar-btn"
          :class="store.editorMode === 'play' ? 'topbar-btn--play' : 'topbar-btn--ghost'"
          :title="store.editorMode === 'edit' ? 'Switch to Play Mode' : 'Switch to Edit Mode'"
          @click="toggleEditorMode"
        >
          {{ store.editorMode === 'edit' ? 'Edit Mode' : 'Play Mode' }}
        </button>
        <button
          class="topbar-btn topbar-btn--ghost"
          :class="{ 'topbar-btn--active': focusMode }"
          :title="focusMode ? 'Exit focus mode — show site navigation' : 'Focus mode — editor fills the screen'"
          @click="toggleFocusMode"
        >⛶ Focus</button>
      </div>
    </div>

    <!-- Play Mode banner: the mode announces itself (F8 — it used to change
         nothing but the button label). -->
    <div v-if="store.editorMode === 'play'" class="play-banner">
      <span class="play-banner-dot"><UiGlyph name="play" /></span>
      <span class="play-banner-text">
        <strong>Play Mode</strong> — drag tokens, click doors to open them (traps spring!),
        brush fog, and drop templates. Build tools are paused.
      </span>
      <button class="play-banner-exit" @click="toggleEditorMode">Back to editing</button>
    </div>

    <!-- Editor body -->
    <div class="editor-body">

      <!-- Left sidebar -->
      <aside
        v-if="!leftCollapsed"
        class="editor-sidebar"
        :style="{ width: (sidebarWide ? Math.max(leftSidebarWidth, 260) : leftSidebarWidth) + 'px' }"
      >
        <!-- Phone bottom-sheet grab handle (hidden on desktop) -->
        <button class="sheet-grab" aria-label="Close tools panel" @click="leftCollapsed = true">
          <span class="sheet-grab-bar"></span>
        </button>
        <!-- Two independently-scrolling regions: tools on top, the active
             tool's panel below. The panel region is guaranteed the majority
             of the height — previously the browser panels sat below ~600px
             of tools inside one big scroll, so on laptop screens the object
             browser (and its search box) was invisible below the fold. -->
        <div class="sidebar-tools" :class="{ 'has-panel': hasSidebarPanel }">
          <!-- Theme deck leads: the primary flow is pick a theme → draw -->
          <template v-if="['room','corridor'].includes(store.activeTool)">
            <ThemeDeck />
            <div class="sidebar-divider" />
          </template>
          <ToolPanel />
        </div>
        <div v-if="hasSidebarPanel" class="sidebar-panel">
          <TerrainPalette
            v-if="['paint','erase','rect','room','corridor','fill'].includes(store.activeTool)"
          />
          <WallDoorPanel
            v-if="['wall','door'].includes(store.activeTool)"
          />
          <ObjectBrowser
            v-if="['object','scatter'].includes(store.activeTool)"
          />
          <ScatterPanel
            v-if="store.activeTool === 'scatter'"
            @config-change="onScatterConfigChange"
          />
          <LightingPanel v-if="store.activeTool === 'light'" />
          <FogPanel v-if="['fogReveal','fogHide'].includes(store.activeTool)" />
          <TemplatePanel v-if="store.activeTool === 'template'" />
          <ZoneManagerPanel v-if="store.activeTool === 'template'" />
          <TerrainMarkerPanel v-if="store.activeTool === 'terrainMarker'" />
          <StampsPanel v-if="store.activeTool === 'stamp'" />
          <ForcedMovementPanel v-if="store.activeTool === 'forcedMovement'" />
          <TokenPlacementPanel v-if="store.activeTool === 'token'" />
        </div>
        <!-- Resize handle (right edge) -->
        <div class="resize-handle resize-handle--right" @mousedown="startResize('left', $event)" />
      </aside>
      <!-- Left collapse toggle -->
      <button
        class="sidebar-collapse-btn sidebar-collapse-btn--left"
        :class="{ collapsed: leftCollapsed }"
        :title="leftCollapsed ? 'Expand tools panel' : 'Collapse tools panel'"
        :aria-label="leftCollapsed ? 'Expand tools panel' : 'Collapse tools panel'"
        @click="leftCollapsed = !leftCollapsed"
      >
        {{ leftCollapsed ? '▸' : '◂' }}
      </button>

      <!-- Canvas -->
      <div ref="canvasContainer" class="editor-canvas" />

      <!-- Mobile bottom tool bar (phone only, see script note) -->
      <nav class="mobile-toolbar" aria-label="Map tools">
        <button
          v-for="t in mobileTools"
          :key="t.id"
          class="mtb-btn"
          :class="{ active: store.activeTool === t.id }"
          :aria-label="t.label"
          @click="onMobileTool(t.id as EditorToolId)"
        >
          <span class="mtb-icon"><UiGlyph :glyph="t.icon" /></span>
          <span class="mtb-label">{{ t.label }}</span>
        </button>
        <button
          class="mtb-btn"
          :class="{ active: !leftCollapsed }"
          aria-label="All tools and options"
          @click="rightCollapsed = true; leftCollapsed = !leftCollapsed"
        >
          <span class="mtb-icon">⋯</span>
          <span class="mtb-label">Tools</span>
        </button>
        <button
          class="mtb-btn"
          :class="{ active: !rightCollapsed }"
          aria-label="Layers panel"
          @click="leftCollapsed = true; rightCollapsed = !rightCollapsed"
        >
          <span class="mtb-icon">☰</span>
          <span class="mtb-label">Layers</span>
        </button>
      </nav>

      <!-- Trap read-aloud banner -->
      <div
        v-if="trapBanner"
        class="trap-banner"
        role="alert"
        @click="trapBanner = null"
      >
        <div class="trap-banner-title"><UiGlyph name="triangle-alert" /> {{ trapBanner.name }}</div>
        <div v-if="trapBanner.note" class="trap-banner-note">{{ trapBanner.note }}</div>
        <div class="trap-banner-dismiss">click to dismiss</div>
      </div>

      <!-- Right collapse toggle -->
      <button
        class="sidebar-collapse-btn sidebar-collapse-btn--right"
        :class="{ collapsed: rightCollapsed }"
        :title="rightCollapsed ? 'Expand layers panel' : 'Collapse layers panel'"
        :aria-label="rightCollapsed ? 'Expand layers panel' : 'Collapse layers panel'"
        @click="rightCollapsed = !rightCollapsed"
      >
        {{ rightCollapsed ? '◂' : '▸' }}
      </button>
      <!-- Right sidebar (layers + properties) -->
      <aside
        v-if="!rightCollapsed"
        class="editor-sidebar editor-sidebar--right"
        :style="{ width: rightSidebarWidth + 'px' }"
      >
        <!-- Phone bottom-sheet grab handle (hidden on desktop) -->
        <button class="sheet-grab" aria-label="Close layers panel" @click="rightCollapsed = true">
          <span class="sheet-grab-bar"></span>
        </button>
        <!-- Resize handle (left edge) -->
        <div class="resize-handle resize-handle--left" @mousedown="startResize('right', $event)" />
        <LayerTreePanel />
        <div v-if="showRightPanel" class="sidebar-divider" />
        <PropertiesPanel v-if="showRightPanel" />
      </aside>

    </div>

    <!-- Status bar -->
    <div class="editor-status">
      <span>{{ store.gridWidth }}×{{ store.gridHeight }} · {{ store.cellSize }}px · {{ Object.keys(store.tiles).length }} tiles · {{ store.lights.length }} lights · Fog: {{ store.fogRevealed.size }}/{{ store.gridWidth * store.gridHeight }}</span>
      <span>{{ TILE_TYPES[store.activeTerrainType]?.label ?? store.activeTerrainType }} · {{ store.activeTool }} · Lighting: {{ lightingPreviewOn ? 'ON' : 'OFF' }} · View: {{ store.isDMView ? 'DM' : 'Player' }}</span>
    </div>

    <!-- Context menu -->
    <ContextMenu
      v-if="contextMenu"
      :items="contextMenu.items"
      :x="contextMenu.x"
      :y="contextMenu.y"
      @close="contextMenu = null"
    />

    <!-- Save/Load/Export modals -->
    <MapLoadModal
      v-if="showLoadModal"
      @close="showLoadModal = false"
      @loaded="onMapLoaded($event)"
      @uvtt-file="importUvttFile"
    />

    <MapExportModal
      v-model="showExportModal"
    />

    <DungeonForgeDialog
      v-model="showForge"
      :busy="forging"
      :progress="forgeProgress"
      @forge="forgeDungeon"
    />

    <KeyboardShortcutsModal
      v-if="showShortcutsModal"
      @close="showShortcutsModal = false"
    />

    <AutoWallModal
      v-if="showAutoWallModal"
      :preloaded-image-url="pendingBackgroundUrl"
      @close="showAutoWallModal = false; pendingBackgroundUrl = null"
      @walls-approved="onAutoWallsApproved"
      @fit-grid="onFitGridToImage"
      @align-grid="onAlignGridToImage"
      @uvtt-file="importUvttFile"
    />

  </div>
</template>

<style scoped>
.map-editor {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-primary, #12141a);
  overflow: hidden;
}

/* Focus mode: cover the site chrome entirely (same pattern as the VTT). */
.map-editor--focus {
  position: fixed;
  inset: 0;
  z-index: 100;
  height: auto;
}

/* ── Topbar ───────────────────────────────────────────────────────────────── */
.topbar-back { display: none; }
.mobile-toolbar { display: none; }

/* 0.8.358 (K2): the editor's small controls are one height. They were 16 to 27px, a different number in each
   panel (75 of the 111 on screen under 28px); the top bar, the floor bar and the layer panel's own bars use this one,
   and a row of the layer tree keeps a smaller one that still fits its 30px line. Set on the editor's root so the
   panels' own stylesheets read the same value. */
.map-editor { --editor-control-h: 28px; --editor-row-control: 24px; }
.editor-topbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 14px;
  background: var(--bg-secondary, #1a1d24);
  border-bottom: 1px solid var(--border-color, #2a2d35);
  flex-shrink: 0;
  flex-wrap: wrap;
}
.play-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 14px;
  background: color-mix(in srgb, #3f7d46 22%, var(--bg-secondary, #1a1d24));
  border-bottom: 1px solid color-mix(in srgb, #58a862 45%, transparent);
  font-size: var(--text-xs);
  color: var(--text-secondary, #cbcbc9);
  flex-shrink: 0;
}
.play-banner-dot { color: #6fc47a; font-size: var(--text-2xs); }
.play-banner-text strong { color: #8fd699; font-weight: 700; }
.play-banner-exit {
  margin-left: auto;
  background: none;
  border: 1px solid color-mix(in srgb, #6fc47a 50%, transparent);
  border-radius: var(--border-radius);
  color: #8fd699;
  font-size: var(--text-2xs);
  padding: 2px 10px;
  cursor: pointer;
  white-space: nowrap;
}
.play-banner-exit:hover { background: color-mix(in srgb, #6fc47a 15%, transparent); }

.topbar-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: var(--text-base);
  color: var(--text-primary, #e8e8e8);
  white-space: nowrap;
}
.topbar-icon { color: var(--accent, #7b5ea7); flex-shrink: 0; }
.map-name-input {
  flex: 1;
  min-width: 120px;
  max-width: 200px;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 3px 8px;
  font-size: var(--text-sm);
  min-height: var(--editor-control-h);
  box-sizing: border-box;
}
.topbar-grid-controls {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--text-sm);
  color: var(--text-secondary, #aaa);
}
.topbar-grid-controls label { display: flex; align-items: center; gap: 4px; }
.grid-input {
  width: 48px;
  background: var(--bg-surface, #1a1d24);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  padding: 2px 4px;
  font-size: var(--text-sm);
  text-align: center;
  min-height: var(--editor-control-h);
  box-sizing: border-box;
}
.topbar-sep { color: var(--text-muted, #888); font-weight: 700; }
.topbar-toggles { display: flex; gap: 4px; }
.topbar-toggle {
  padding: 3px 10px;
  min-height: var(--editor-control-h);
  box-sizing: border-box;
  background: none;
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted, #888);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: all 0.15s;
}
.topbar-toggle.active { background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff; }
.topbar-toggle:hover:not(.active) { border-color: var(--text-secondary, #aaa); color: var(--text-primary, #e8e8e8); }
.zoom-controls { display: flex; align-items: center; }
.zoom-btn {
  width: var(--editor-control-h); height: var(--editor-control-h);
  background: none;
  border: 1px solid var(--border-color, #444);
  color: var(--text-secondary, #aaa);
  cursor: pointer;
  font-size: var(--text-lg);
  display: flex; align-items: center; justify-content: center;
}
.zoom-btn:first-child { border-radius: 4px 0 0 4px; }
.zoom-btn:nth-child(2)  { border-radius: 0 4px 4px 0; border-left: none; }
.zoom-btn--fit { border-radius: var(--border-radius-sm); margin-left: 3px; font-size: var(--text-sm); }
.zoom-btn:hover:not(:disabled) { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }
.zoom-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.zoom-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); position: relative; z-index: 1; }
/* Update 2 (B2): the Hand has a word, and shows when it is the tool in hand. */
.zoom-btn--hand { width: auto; padding: 0 9px; gap: 6px; border-radius: var(--border-radius-sm); margin-right: 6px; font-family: inherit; font-size: var(--text-xs); font-weight: 600; }
.zoom-btn--hand.active, .zoom-btn--hand.active:hover { background: var(--accent-gold); border-color: var(--accent-gold); color: var(--accent-ink); }
.zoom-btn--hand + .zoom-btn { border-radius: 4px 0 0 4px; }
.topbar-toggle--icon { display: inline-flex; align-items: center; gap: 5px; }
@media (pointer: coarse) { .zoom-btn { width: 40px; height: 40px; } .zoom-btn--hand { width: auto; } }
.zoom-display {
  padding: 0 8px; height: var(--editor-control-h); line-height: calc(var(--editor-control-h) - 2px); box-sizing: border-box;
  background: none;
  border-top: 1px solid var(--border-color, #444);
  border-bottom: 1px solid var(--border-color, #444);
  color: var(--text-secondary, #aaa);
  font-size: var(--text-xs); cursor: pointer; user-select: none;
  min-width: 46px; text-align: center;
}
.zoom-display:hover { color: var(--text-primary, #e8e8e8); }
.topbar-actions { margin-left: auto; display: flex; gap: 6px; align-items: center; }

/* Imported-background controls */
.bg-controls {
  display: flex; align-items: center; gap: 6px;
  padding: 2px 8px; border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius); background: var(--bg-surface, #191c22);
}
.bg-controls-label { font-size: var(--text-2xs); color: var(--text-muted, #888); white-space: nowrap; }
.bg-opacity-slider { width: 70px; accent-color: var(--accent, #7b5ea7); }
.bg-place { display: flex; gap: 2px; }
.bg-place-input {
  /* Room for "100" or "12.5" beside the stepper column. */
  width: 44px; background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius-sm); padding: 2px 4px;
  font-size: var(--text-2xs);
}

.bg-remove-btn {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-sm); padding: 0 2px; line-height: 1;
}
.bg-remove-btn:hover { color: var(--accent-red); }
.topbar-btn {
  padding: 4px 12px;
  min-height: var(--editor-control-h);
  box-sizing: border-box;
  background: var(--accent, #7b5ea7);
  border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius);
  color: #fff; font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  transition: background 0.15s;
}
.topbar-btn:hover { background: var(--accent-light, #9e7fcb); }
.topbar-btn--ghost { background: none; border-color: var(--border-color, #444); color: var(--text-muted, #888); }
.topbar-btn--ghost:hover { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }
.topbar-btn--active { border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); }

/* ── Body ─────────────────────────────────────────────────────────────────── */
.editor-body { display: flex; flex: 1; min-height: 0; overflow: hidden; }

.sheet-grab { display: none; }

/* ── Left sidebar ─────────────────────────────────────────────────────────── */
.editor-sidebar {
  flex-shrink: 0;
  background: var(--bg-secondary, #1a1d24);
  border-right: 1px solid var(--border-color, #2a2d35);
  overflow: hidden; /* the two regions below scroll independently */
  display: flex;
  flex-direction: column;
  position: relative;
}
/* Panel readability: the site-wide muted/secondary text colors are too dark
   against the sidebar background at these small sizes. Locally brighten the
   tokens — every child panel inherits them. DARK THEME ONLY (0.8.357): in the
   light theme the same two greys were near-white on a white panel, and the
   tools' names could not be read. There the site's own inks are dark enough. */
:root:not(.theme-light) .editor-sidebar {
  --text-muted: #a2a2a0;
  --text-secondary: #cbcbc9;
}

/* Tools scroll in their own strip; when a tool panel is open the tools give
   up the space so the panel (asset browser etc.) is actually usable on
   short laptop screens. Collapse tool groups to reclaim more. */
.sidebar-tools {
  flex: 0 1 auto;
  overflow-y: auto;
  min-height: 0;
}
.sidebar-tools.has-panel {
  max-height: 55%;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-color, #2a2d35);
}
.sidebar-panel {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
/* ObjectBrowser sizes itself to fill and scrolls internally. The floor
   keeps it usable when it shares the region (scatter tool adds its
   config panel below). */
.sidebar-panel > :deep(.object-browser) {
  height: auto;
  flex: 1;
  min-height: 160px;
}
/* Scatter settings must never squeeze the asset grid into a sliver:
   fixed share, own scrollbar past that (picking Scatter cut
   the object list off mid-row). */
.sidebar-panel > :deep(.scatter-panel) {
  flex: 0 0 auto;
  max-height: 42%;
  overflow-y: auto;
}
.editor-sidebar--right {
  border-right: none;
  border-left: 1px solid var(--border-color, #2a2d35);
  /* Children (layer tree / properties) scroll internally; the rail itself
     must not scroll or the flex height split between them breaks. */
  overflow: hidden;
}
.sidebar-divider { height: 1px; background: var(--border-color, #2a2d35); }

/* Resize handles */
.resize-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 5px;
  cursor: col-resize;
  z-index: 5;
}
.resize-handle:hover,
.resize-handle:active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 30%, transparent);
}
.resize-handle--right { right: 0; }
.resize-handle--left { left: 0; }

/* Collapse toggle buttons */
.sidebar-collapse-btn {
  width: 16px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-secondary, #1a1d24);
  border: none;
  border-top: none;
  border-bottom: none;
  color: var(--text-muted, #555);
  font-size: var(--text-3xs);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
  padding: 0;
}
.sidebar-collapse-btn:hover {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
}
.sidebar-collapse-btn--left {
  border-right: 1px solid var(--border-color, #2a2d35);
}
.sidebar-collapse-btn--right {
  border-left: 1px solid var(--border-color, #2a2d35);
}


/* ── Canvas ───────────────────────────────────────────────────────────────── */
.editor-canvas {
  flex: 1;
  min-width: 0; min-height: 0;
  overflow: hidden;
  position: relative;
}
.editor-canvas :deep(canvas) {
  display: block;
  width: 100% !important;
  height: 100% !important;
}

/* ── Trap read-aloud banner ──────────────────────────────────────────────── */
.trap-banner {
  position: fixed;
  top: 130px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 60;
  max-width: min(560px, 82%);
  background: linear-gradient(170deg, #d8cdb4 0%, #c9bb9c 100%);
  color: #3a3226;
  border: 1px solid #8f2f2b;
  border-left: 5px solid #d93a2b;
  border-radius: var(--border-radius-md);
  padding: 12px 16px 8px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.6);
  cursor: pointer;
}
.trap-banner-title {
  font-family: Georgia, 'Palatino Linotype', serif;
  font-size: var(--text-lg);
  font-weight: 700;
  color: #8f2f2b;
  margin-bottom: 4px;
}
.trap-banner-note {
  font-size: var(--text-base);
  line-height: 1.45;
}
.trap-banner-dismiss {
  margin-top: 6px;
  font-size: var(--text-3xs);
  opacity: 0.55;
  text-align: right;
}

/* ── Status bar ───────────────────────────────────────────────────────────── */
.editor-status {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 3px 14px;
  background: var(--bg-secondary, #1a1d24);
  border-top: 1px solid var(--border-color, #2a2d35);
  font-size: var(--text-2xs);
  color: var(--text-muted, #888);
  flex-shrink: 0;
}

/* ── Responsive: Tablet (768–1023px) ─────────────────────────────────────── */
@media (max-width: 1023px) {
  .editor-topbar {
    gap: 6px;
    padding: 4px 8px;
  }
  .topbar-title { font-size: var(--text-sm); }
  .topbar-grid-controls { display: none; }
  .topbar-toggles { gap: 2px; }
  .topbar-toggle { padding: 4px 8px; min-height: 36px; font-size: var(--text-xs); }
  .topbar-btn { padding: 4px 10px; min-height: 36px; font-size: var(--text-xs); }
  .zoom-btn { width: 36px; height: 36px; }
  .zoom-display { height: 36px; line-height: 36px; }

  /* The old 56px hover-to-expand rail is gone: hover doesn't exist on
     touch tablets, so iPad DMs got crushed slivers with clipped labels
     (persona audit). 768–1023 now shares the phone treatment below —
     bottom tool bar + bottom-sheet panels. */
  .resize-handle { display: none; }
  .sidebar-collapse-btn { display: none; }

  .editor-body { position: relative; }
}

/* ── Responsive: Phone + touch tablet (<1024px) ──────────────────────────
   One treatment for every below-desktop width: single-row scrollable
   topbar, bottom tool bar, bottom-sheet panels. ── */
@media (max-width: 1023px) {
  .editor-topbar {
    gap: 4px;
    padding: 4px 6px;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    -webkit-mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 28px), transparent);
    mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 28px), transparent);
    /* One swipeable row. The base style wraps (fine on desktop) but on a
       phone the wrap stacked four rows of controls over half the screen. */
    flex-wrap: nowrap;
  }
  .editor-topbar::-webkit-scrollbar { display: none; }
  /* Children keep their natural width and scroll off-edge instead of
     shrinking or wrapping. */
  .editor-topbar > *,
  .editor-topbar :deep(.save-load-bar),
  .editor-topbar :deep(.save-load-bar) > * {
    flex-shrink: 0;
    flex-wrap: nowrap;
  }
  .map-name-input { flex: 0 0 auto; }
  .topbar-title { display: none; }
  .editor-topbar .saved-chip { display: none; }
  .topbar-back {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    min-height: 36px;
    flex-shrink: 0;
    background: var(--bg-active);
    border: 1px solid var(--border-primary);
    border-radius: var(--border-radius-sm);
    color: var(--text-secondary);
    font-size: var(--text-lg);
    cursor: pointer;
  }

  .mobile-toolbar {
    display: flex;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 900;
    background: var(--bg-secondary);
    border-top: 1px solid var(--border-primary);
    padding: 4px 4px calc(4px + env(safe-area-inset-bottom, 0px));
    overflow-x: auto;
    scrollbar-width: none;
  }
  .mobile-toolbar::-webkit-scrollbar { display: none; }
  .mtb-btn {
    flex: 1 0 44px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-height: 50px;
    padding: 4px 2px;
    background: none;
    border: none;
    border-radius: var(--border-radius-md);
    color: var(--text-secondary);
    cursor: pointer;
  }
  .mtb-btn.active { color: var(--accent-gold); background: var(--bg-active); }
  .mtb-icon { font-size: var(--text-lg2); line-height: 1; }
  .mtb-label { font-size: var(--text-3xs); font-weight: 600; letter-spacing: 0.02em; }
  .topbar-grid-controls { display: none; }
  .topbar-toggles { display: flex; gap: 2px; }
  .topbar-toggle { padding: 2px 6px; font-size: var(--text-2xs); min-height: 36px; }
  .map-name-input { max-width: 220px; min-width: 60px; }
  @media (max-width: 767px) { .map-name-input { max-width: 100px; } }
  .topbar-actions { gap: 4px; }
  .topbar-btn { padding: 4px 6px; font-size: var(--text-2xs); min-height: 36px; }

  /* Edge tabs retired on phones: the bottom tool bar's Tools/Layers
     buttons open the panels and the grab handle closes them. */
  .sidebar-collapse-btn { display: none; }

  /* Sidebars → BOTTOM SHEETS docked above the tool bar. The top of the
     map stays visible AND interactive: pick a texture, paint, pick
     another — no dismiss round-trips. */
  .editor-sidebar {
    position: fixed;
    top: auto;
    left: 0;
    right: 0;
    bottom: calc(58px + env(safe-area-inset-bottom, 0px));
    width: 100% !important;
    max-height: 56vh;
    z-index: 950;
    border-right: none;
    border-top: 1px solid var(--border-primary, #2a2d35);
    border-radius: 14px 14px 0 0;
    box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.5);
  }
  .editor-sidebar--right {
    left: 0;
    right: 0;
    border-left: none;
  }

  .sheet-grab {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 100%;
    min-height: 26px;
    padding: 6px 0 4px;
    background: none;
    border: none;
    cursor: pointer;
  }
  .sheet-grab-bar {
    width: 40px;
    height: 4px;
    border-radius: 999px;
    background: var(--border-primary, #3a3d45);
  }

  .resize-handle { display: none; }
  .editor-status { display: none; }
}

/* ── Touch target enforcement (coarse pointer = touch device) ────────────── */
@media (pointer: coarse) {
  .topbar-toggle { min-height: 44px; min-width: 44px; }
  .topbar-btn { min-height: 44px; }
  .zoom-btn { width: 44px; height: 44px; }
  .zoom-display { height: 44px; line-height: 44px; }
  .grid-input { min-height: 44px; }
}

@media (prefers-reduced-motion: reduce) {
  .editor-sidebar {
    transition: none;
  }
}

/* Short viewports (phone landscape): the viewport-locked shell squeezed the
 * canvas to ~80px. Give the editor a real working height and let the shell
 * scroll to it (AppLayout releases is-map-editor at the same breakpoint). */
@media (max-height: 520px) {
  .map-editor { height: auto; }
  .editor-body { min-height: 280px; }
}
</style>
