// CSP-safe Pixi: swaps the shader/uniform codegen that used `new Function`
// for precompiled paths. This was the ONLY `script-src: eval` source on the
// whole site (security runbook's 2026-07-21 sweep: 6 hits, all
// /dm-tools/map-editor) — with it gone, CSP can enforce without 'unsafe-eval'.
// Must load before any Pixi renderer initializes, hence first import here.
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Text, Assets, TilingSprite, Sprite, RenderTexture, Texture, ColorMatrixFilter } from 'pixi.js';
import { Viewport } from 'pixi-viewport';
import { TILE_TYPES, resolveTileType } from '../data/tileTypes.js';
import { ASSET_BASE } from '../data/assetManifest.js';
import { artAssetUrl, canRequestArt, placeholderColorFor } from '../data/artPack.js';
import type { ToolPointerEvent } from './tools/EditorToolBase.js';
import type {
  WallSegment, DoorSegment, DoorState, PlacedObject, LightSource,
  ZoneEffect, TerrainMarker, MapToken,
} from './types.js';
import { CREATURE_SIZE_CELLS, tokenAltitudeLabel } from './types.js';
import { badgeCode, badgeColor, tokenBadgeEntries } from '../utils/conditionTiming.js';
import { zoomAbout } from '../utils/mapOpenBand.js';
import { withTimeout } from '../utils/withTimeout.js';
import { LightingSystem } from './lighting/LightingSystem.js';
import { FogRenderer } from './fog/FogRenderer.js';
import { DrawingRenderer, type DrawingPreview } from './DrawingRenderer.js';
import type { Drawing } from '../utils/drawings.js';
import { WeatherSystem } from './weather/WeatherSystem.js';
import { FxSystem } from './fx/FxSystem.js';
import { computeChamfers, cellPolygon, roughCellPolygon, cellExposure, isNaturalTerrain } from './chamfer.js';
import { choosePlateSpot, plateLine, plateRect, plateSpots } from './nameplateLayout.js';
import { tokenConcealedFromViewer, isTokenConcealed } from '../utils/vttPermissions.js';
import { stackSlots, type StackSlot } from '../utils/stackedTokens.js';
import { planTokenRebuild, tokenDrawKey } from './tokenDrawKey.js';
import { tokenDrawOrder } from './tokenDrawOrder.js';
import { reloadTextsAfterContextRestore } from './contextRestore.js';
import { panGlides, TOUCH_GLIDE_FRICTION, TOUCH_GLIDE_MIN_SPEED } from './panInertia.js';
import { hpBarSegments, TEMP_HP_COLOR } from '../utils/hpBarSegments.js';
import { shortZoneName, zoneBounds, zoneNameFit } from '../utils/zoneLabel.js';
import { textStroke } from './textStroke.js';
import { dashSegments, moveTrailStyle, pointAlong, type LastMove } from '../utils/lastMove.js';

export interface EngineOptions {
  /** The HTML div to mount the canvas into */
  container: HTMLDivElement;
  /** Grid dimensions in cells */
  gridWidth: number;
  gridHeight: number;
  /** Pixels per grid cell (default 64) */
  cellSize?: number;
}

export class MapEditorEngine {
  private destroyed = false;
  /** True once `app.init()` has resolved. Pixi v8's Application.destroy() before its async init finished throws
   *  "this._cancelResize is not a function" (the resize plugin is not set up yet) — prod telemetry 0.8.329: a phone
   *  left the Map Editor while the canvas was still starting, the throw skipped the page's own teardown, and the
   *  init's continuation then read `.style` off the unmounted container. */
  private appReady = false;
  /** The page went away (or `destroy()` ran) — a caller awaiting `init()` must stop there. */
  get isDestroyed(): boolean { return this.destroyed; }
  private pendingDoors: { walls: WallSegment[]; doors: DoorSegment[] } | null = null;
  // PixiJS core — plain variables, NOT Vue refs
  private app!: Application;
  private viewport!: Viewport;

  // Layer containers (rendered in order — first = bottom)
  terrainLayer!: Container;
  pathLayer!: Container;
  wallLayer!: Container;
  objectLayer!: Container;
  effectLayer!: Container;
  trapLayer!: Container;
  lightingLayer!: Container;
  labelLayer!: Container;
  gridLayer!: Container;
  fogLayer!: Container;
  /** AoE targeting templates (VTT table-complete): under tokens so the
   *  affected pieces stay visible above the painted cells. */
  aoeLayer!: Container;
  /** Update 2 (B1): the table's drawings — above the fog and the area templates, under the tokens. */
  drawingLayer!: Container;
  private drawingRenderer: DrawingRenderer | null = null;
  tokenLayer!: Container;
  /** Ambient particles, three depths: low = under placed objects (ground
   *  mist), mid = over objects but under lighting/fog/tokens (hidden by
   *  fog-of-war), top = in front of tokens (rain, birds; default). All sit
   *  under uiLayer so handles stay clickable. */
  weatherLowLayer!: Container;
  weatherMidLayer!: Container;
  weatherLayer!: Container;
  /** Combat juice: fxUnderLayer (spotlight ring, below tokens) and
   *  fxOverLayer (floating numbers/flashes/bursts, above weather, below
   *  UI so handles stay clickable). */
  fxUnderLayer!: Container;
  fxOverLayer!: Container;
  uiLayer!: Container;
  weather!: WeatherSystem;
  fx!: FxSystem;

  // Grid config
  gridWidth = 30;
  gridHeight = 20;
  cellSize = 64;

  // Internal state
  private gridVisible = true;
  private gridGraphics!: Graphics;
  private resizeObserver!: ResizeObserver;

  // Wall / door rendering (per-item for layer tree addressability)
  private wallGraphicsMap = new Map<string, Graphics>();
  private wallJointGraphics: Graphics | null = null;
  private doorGraphicsMap = new Map<string, Graphics>();

  // Object sprites — keyed by PlacedObject.id
  private objectSprites = new Map<string, Sprite>();
  private objectShadowGraphics: Graphics | null = null;
  private objectRebuildGen = 0;

  // Lighting
  private lightingSystem: LightingSystem | null = null;
  private lightingPreviewEnabled = false;

  // Fog
  private fogRenderer: FogRenderer | null = null;

  // Named overlays on effectLayer (template preview, zones, measure line)
  private overlays = new Map<string, Container>();
  /** Zone/overlay label chip rects (world px) — nameplate obstacles. */
  private overlayLabelRects = new Map<string, { x1: number; x2: number; y1: number; y2: number }>();

  // Terrain markers (per-marker for layer tree addressability)
  private terrainMarkerGraphicsMap = new Map<string, Graphics>();

  // Token sprites
  private tokenContainers = new Map<string, Container>();
  /** True (final) world-px rect per token — the FxSystem's anchor for
   *  flashes/shakes/spotlight and the "from" side of movement lerps.
   *  Containers get destroyed on every rebuild; this map is the stable
   *  source of where a token IS regardless of in-flight animation. */
  private tokenBaseRects = new Map<string, { x: number; y: number; size: number }>();
  /** Tokens whose next position change must NOT animate: the local drag
   *  already showed the motion (the user dragged it there themselves). */
  private fxSuppressedMoves = new Set<string>();

  // Terrain render cache — avoids rebuilding terrain visuals every frame
  private terrainCacheTexture: RenderTexture | null = null;
  private terrainCacheSprite: Sprite | null = null;
  private terrainBuildContainer: Container | null = null;

  // Engine → Vue communication
  private contextMenuCallback: ((x: number, y: number, items: unknown[]) => void) | null = null;

  /**
   * Initialize the engine. MUST be awaited before using any other method.
   * PixiJS v8 Application.init() is async.
   */
  async init(options: EngineOptions): Promise<void> {
    this.gridWidth = options.gridWidth;
    this.gridHeight = options.gridHeight;
    this.cellSize = options.cellSize ?? 64;

    // 1. Create PixiJS Application
    this.app = new Application();
    await this.app.init({
      background: 0x141418,         // dark void
      resizeTo: options.container,  // auto-resize to container div
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
    });
    this.appReady = true;
    // Torn down while the renderer was starting: finish the teardown `destroy()` had to leave, and build nothing.
    if (this.destroyed) {
      this.app.destroy(true, { children: true, texture: true });
      return;
    }
    options.container.appendChild(this.app.canvas);

    // 2. Create Viewport (handles pan/zoom)
    const worldW = this.gridWidth * this.cellSize;
    const worldH = this.gridHeight * this.cellSize;

    this.viewport = new Viewport({
      screenWidth: options.container.clientWidth,
      screenHeight: options.container.clientHeight,
      worldWidth: worldW,
      worldHeight: worldH,
      events: this.app.renderer.events,
    });
    this.app.stage.addChild(this.viewport);

    // Configure viewport interactions
    this.viewport
      .drag({ mouseButtons: 'middle' })  // middle-click to pan
      .pinch()                            // pinch-to-zoom on touch
      .wheel()                            // scroll wheel to zoom
      // 0.8.363 (yDWy27sz): a finger's fling glides briefly; a mouse or pen drag stops where it is let go
      // (engine/panInertia.ts). The default friction (0.98) kept a quick middle-button pan sliding for screens.
      .decelerate({ friction: TOUCH_GLIDE_FRICTION, minSpeed: TOUCH_GLIDE_MIN_SPEED })
      .clampZoom({ minScale: 0.25, maxScale: 4 });
    // Each press decides whether the drag it starts may glide: the plugin records the drag's motion only while it runs,
    // so pausing it for a mouse press leaves nothing to glide on at the release. (After the viewport's own input
    // listener, which has just reset the plugin for this press.)
    this.viewport.on('pointerdown', (e: { pointerType?: string }) => {
      if (panGlides(e.pointerType)) this.viewport.plugins.resume('decelerate');
      else {
        this.viewport.plugins.pause('decelerate');
        this.viewport.plugins.get('decelerate')?.reset();
      }
    });

    // 3. Create layer containers in render order (bottom to top)
    this.terrainLayer     = new Container();
    this.pathLayer        = new Container();
    this.wallLayer        = new Container();
    this.weatherLowLayer  = new Container();
    this.objectLayer      = new Container();
    this.effectLayer      = new Container();
    this.trapLayer        = new Container();
    this.weatherMidLayer  = new Container();
    this.lightingLayer    = new Container();
    this.labelLayer       = new Container();
    this.auraLayer        = new Container();
    this.fogLayer         = new Container();
    this.gridLayer        = new Container();
    this.aoeLayer         = new Container();
    this.drawingLayer     = new Container();
    this.fxUnderLayer     = new Container();
    this.tokenLayer       = new Container();
    this.weatherLayer     = new Container();
    this.fxOverLayer      = new Container();
    this.uiLayer          = new Container();

    // The grid sits UNDER the fog: drawn above it, its lines crossed the black of squares the party has never
    // seen, tracing the map's extent through the dark. Remembered squares (a translucent veil) and the DM's
    // see-through fog still show the grid beneath.
    this.viewport.addChild(
      this.terrainLayer,
      this.pathLayer,
      this.wallLayer,
      this.weatherLowLayer,
      this.objectLayer,
      this.effectLayer,
      this.trapLayer,
      this.weatherMidLayer,
      this.lightingLayer,
      this.labelLayer,
      this.auraLayer,
      this.gridLayer,
      this.fogLayer,
      this.aoeLayer,
      this.drawingLayer,
      this.fxUnderLayer,
      this.tokenLayer,
      this.weatherLayer,
      this.fxOverLayer,
      this.uiLayer,
    );

    // 4. Draw initial grid
    this.drawGrid();

    // 5. Initialize lighting system
    this.lightingSystem = new LightingSystem(this.app, this.lightingLayer);
    // Lighting layer starts hidden in edit mode (preview off by default)
    this.lightingLayer.visible = false;

    // 6. Initialize fog renderer
    this.fogRenderer = new FogRenderer(this.fogLayer, this.cellSize);
    // 6a. The drawing layer's renderer (Update 2, B1).
    this.drawingRenderer = new DrawingRenderer(this.drawingLayer, this.cellSize);

    // 6b. Ambient weather/particles — rides the shared app ticker, culls
    // against the viewport's visible world rect.
    this.weather = new WeatherSystem(
      { low: this.weatherLowLayer, mid: this.weatherMidLayer, top: this.weatherLayer },
      ASSET_BASE,
    );
    this.weather.attachTicker(this.app.ticker);
    this.weather.setViewportBoundsGetter(() => {
      const b = this.viewport.getVisibleBounds();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    });

    // 6c. Combat juice (floating numbers, hit flash/shake, move lerps,
    // turn spotlight) — same shared-ticker discipline as weather.
    // prefers-reduced-motion starts it in 'reduced'; live changes track.
    this.fx = new FxSystem({ under: this.fxUnderLayer, over: this.fxOverLayer }, this.cellSize);
    this.fx.attachTicker(this.app.ticker);
    this.fx.setResolvers({
      getTokenContainer: (id) => this.tokenContainers.get(id),
      getTokenRect: (id) => this.tokenBaseRects.get(id),
    });
    // Token fx respect player-view line-of-sight (no-op outside LoS mode).
    this.fx.setLosGate((id) => this.tokenSeenByLos(id));
    // Initial default honors the OS setting; the VTT page then drives the
    // mode from the user-facing ambient-effects toggle (whose own default
    // also respects prefers-reduced-motion) — init-only here so the two
    // never fight over a mid-session OS change.
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      this.fx.setMode('reduced');
    }

    // 6. Auto-resize when container changes size
    // 0.8.366 lane F2 (the verifier's item 7): the map keeps its middle when its area changes size. A side panel opening
    // (Decks picking a character opens the Powers panel) used to keep the top-left corner and push the whole map aside,
    // so the creature whose turn it was went under the panels on the far side.
    this.resizeObserver = new ResizeObserver(() => {
      const oldW = this.viewport.screenWidth;
      const oldH = this.viewport.screenHeight;
      const mid = oldW > 0 && oldH > 0 ? this.viewport.center : null;
      this.app.resize();
      this.viewport.resize(
        options.container.clientWidth,
        options.container.clientHeight,
      );
      if (mid && options.container.clientWidth > 0 && options.container.clientHeight > 0) this.viewport.moveCenter(mid.x, mid.y);
    });
    this.resizeObserver.observe(options.container);
    this.flushPendingDoors();

    // 0.8.369 (labels after a lost context): the renderer's own announcement of a restored WebGL context (its
    // `contextChange` runner; added after init, so only a restore reaches it, after Pixi's systems have reset).
    this.app.renderer.runners.contextChange.add(this.contextRestoreListener);
  }

  /** Context restores seen, and the texts reset by the last one (the probe reads these). */
  readonly contextRestoreStats = { restores: 0, texts: 0 };
  private readonly contextRestoreListener = { contextChange: (): void => this.onContextRestored() };

  /**
   * 0.8.369 (labels after a lost context): after a lost WebGL context comes back, Pixi uploads images again by itself;
   * texts and render textures it cannot (engine/contextRestore.ts says why). Every text on the stage draws its picture
   * again, and the painted terrain and the lighting are drawn again into their textures — the map looks as it did,
   * with no reload.
   */
  private onContextRestored(): void {
    if (this.destroyed) return;
    this.contextRestoreStats.restores++;
    this.contextRestoreStats.texts = reloadTextsAfterContextRestore(this.app.stage, (n): n is Text => n instanceof Text);
    // Drawn into their textures before the next frame (in the ticker, ahead of the frame's own render).
    this.app.ticker.addOnce(() => {
      if (this.destroyed || !this.app?.renderer) return;
      if (this.latestTilesForRebuild) this.rebuildTerrain(this.latestTilesForRebuild);
      this.lightingSystem?.redraw();
    });
  }

  /** Draw grid lines on the gridLayer. */
  drawGrid(): void {
    if (this.gridGraphics) {
      this.gridLayer.removeChild(this.gridGraphics);
      this.gridGraphics.destroy();
    }

    this.gridGraphics = new Graphics();
    const w = this.gridWidth * this.cellSize;
    const h = this.gridHeight * this.cellSize;

    // Vertical lines
    for (let x = 0; x <= this.gridWidth; x++) {
      this.gridGraphics
        .moveTo(x * this.cellSize, 0)
        .lineTo(x * this.cellSize, h)
        .stroke({ width: 0.5, color: 0xffffff, alpha: 0.08 });
    }

    // Horizontal lines
    for (let y = 0; y <= this.gridHeight; y++) {
      this.gridGraphics
        .moveTo(0, y * this.cellSize)
        .lineTo(w, y * this.cellSize)
        .stroke({ width: 0.5, color: 0xffffff, alpha: 0.08 });
    }

    // Outer border
    this.gridGraphics
      .rect(0, 0, w, h)
      .stroke({ width: 1, color: 0xffffff, alpha: 0.15 });

    this.gridLayer.addChild(this.gridGraphics);
  }

  /**
   * Preload all terrain textures so they're ready for rebuildTerrain().
   * Call once after init().
   */
  async preloadTerrainTextures(tiles?: Record<string, string>): Promise<void> {
    const paths: string[] = [];
    // Preset textures
    for (const tileType of Object.values(TILE_TYPES)) {
      if (tileType.texture) paths.push(tileType.texture);
    }
    // Custom terrain and wall-band textures used in the current tile map
    if (tiles) {
      for (const type of new Set(Object.values(tiles))) {
        // A map document half-written or from an old save can hold a non-string square; it has no texture to load.
        if (typeof type !== 'string') continue;
        if (type.startsWith('custom:') || type.startsWith('wall:') || type.startsWith('pattern:')) {
          const resolved = resolveTileType(type);
          if (resolved?.texture) paths.push(resolved.texture);
        }
      }
    }
    if (paths.length > 0) {
      // One bad texture must not sink the batch: Assets.load(paths) rejects
      // WHOLESALE, the caller's .then(rebuildTerrain) never ran, and an
      // imported map referencing a single missing/corrupt file rendered
      // NOTHING (unhandledrejection "[Loader.load] … source image
      // could not be decoded" in the error log, 2026-08-03). Load each path
      // independently; failures keep their solid-color fallback.
      const results = await Promise.allSettled(paths.map(p => Assets.load(p)));
      const failed = results.filter(r => r.status === 'rejected').length;
      if (failed > 0) {
        console.warn(`[map] ${failed}/${paths.length} terrain texture(s) failed to load — solid-color fallback in use`);
      }
    }
  }

  /**
   * Rebuild all terrain visuals from the tiles map.
   * Call after any tile change (paint, erase, fill, undo/redo, load).
   * Each terrain type gets a TilingSprite covering the whole world + a mask
   * that reveals only the painted cells.
   *
   * Uses render-to-texture caching: terrain is rendered into a RenderTexture
   * once and displayed as a single sprite, drastically reducing per-frame
   * draw calls for large maps.
   */
  /** Texture paths queued for on-demand load (first paint of a drawer
   *  texture that preload never saw). */
  private pendingTerrainTextures = new Set<string>();
  private latestTilesForRebuild: Record<string, string> | null = null;

  /** First-time paints of "All Textures" drawer types were never
   *  preloaded, so Assets.get() missed and the tile stayed a SOLID COLOR
   *  fallback forever (sandstone/volcanic/pool-of-blood all
   *  rendered grey). Load the texture now and repaint when it lands. */
  private queueTerrainTextureLoad(path: string): void {
    if (this.pendingTerrainTextures.has(path)) return;
    this.pendingTerrainTextures.add(path);
    void Assets.load(path)
      .then(() => {
        if (this.latestTilesForRebuild) this.rebuildTerrain(this.latestTilesForRebuild);
      })
      .catch(() => {
        // Missing asset — the solid-color fallback stays; keep it in the
        // set so we don't hammer a 404 on every stroke.
      });
  }

  /** Map-level "smooth diagonals" toggle (public ticket Map Diagonals):
   *  staircase corners render as midpoint chamfers. Computed per rebuild,
   *  never stored — old maps unaffected until the DM opts in. */
  private smoothDiagonals = false;

  setSmoothDiagonals(on: boolean): void {
    if (this.smoothDiagonals === on) return;
    this.smoothDiagonals = on;
    if (this.latestTilesForRebuild) this.rebuildTerrain(this.latestTilesForRebuild);
  }

  rebuildTerrain(tiles: Record<string, string>): void {
    this.latestTilesForRebuild = tiles;
    // 0.8.361 (telemetry, two phones on 0.8.360 — "Cannot read properties of null (reading 'render')"): a rebuild asked
    // for after the canvas was torn down has nothing to draw into. The Room tool waits on its textures before it asks,
    // and leaving the map editor in that wait destroyed the renderer under it. The tiles are kept for the next engine.
    if (this.destroyed || !this.app?.renderer) return;
    const worldW = this.gridWidth * this.cellSize;
    const worldH = this.gridHeight * this.cellSize;

    // Build terrain into a temporary container
    if (!this.terrainBuildContainer) {
      this.terrainBuildContainer = new Container();
    }
    this.terrainBuildContainer.removeChildren();

    // Diagonal chamfers (midpoint cuts on staircase corners) — one shared
    // draw helper so texture masks and color fallbacks stay identical.
    // Natural terrain (cave/dirt/water families) additionally roughens
    // its void-facing edges: deterministic jitter, so a cavern reads as
    // hewn rock instead of graph paper. Architecture keeps clean lines.
    const cuts = this.smoothDiagonals ? computeChamfers(tiles) : null;
    const cs = this.cellSize;
    const drawCell = (g: Graphics, x: number, y: number, type?: string): void => {
      const cut = cuts?.get(`${x},${y}`) ?? 0;
      if (cuts && type && isNaturalTerrain(type)) {
        const exp = cellExposure(tiles, x, y);
        if (exp.n || exp.e || exp.s || exp.w || cut) {
          g.poly(roughCellPolygon(x, y, cs, cut, exp));
          return;
        }
      }
      if (cut) g.poly(cellPolygon(x, y, cs, cut));
      else g.rect(x * cs, y * cs, cs, cs);
    };

    // Group painted cells by terrain type
    const cellsByType = new Map<string, Array<{ x: number; y: number }>>();
    for (const [key, type] of Object.entries(tiles)) {
      const [x, y] = key.split(',').map(Number);
      if (!cellsByType.has(type)) cellsByType.set(type, []);
      cellsByType.get(type)!.push({ x, y });
    }

    for (const [type, cells] of cellsByType) {
      const tileType = resolveTileType(type);
      if (!tileType) continue;

      if (tileType.texture) {
        const texture = Assets.get(tileType.texture);
        if (!texture) this.queueTerrainTextureLoad(tileType.texture);
        if (texture) {
          const tilingSprite = new TilingSprite({
            texture,
            width: worldW,
            height: worldH,
          });

          const mask = new Graphics();
          for (const { x, y } of cells) {
            drawCell(mask, x, y, type);
          }
          mask.fill({ color: 0xffffff });

          tilingSprite.mask = mask;
          this.terrainBuildContainer.addChild(mask, tilingSprite);
          continue;
        }
      }

      // Fallback: solid color rectangles
      const colorHex = parseInt(tileType.color.replace('#', '0x'), 16);
      const g = new Graphics();
      for (const { x, y } of cells) {
        drawCell(g, x, y, type);
      }
      g.fill({ color: colorHex });
      this.terrainBuildContainer.addChild(g);
    }

    // Ambient-occlusion shading: floor cells darken toward adjacent walls
    // and void, so rooms read as sunken spaces instead of flat cutouts.
    // Baked into the same cached texture — zero per-frame cost.
    const isOpenFloor = (x: number, y: number): boolean => {
      const t = tiles[`${x},${y}`];
      return !!t && !t.startsWith('wall:');
    };
    const shade = new Graphics();
    // [start offset, end offset, alpha] — three fading bands = soft gradient
    const bands: Array<[number, number, number]> = [[0, 9, 0.2], [9, 18, 0.1], [18, 27, 0.045]];
    for (const [cellKey, type] of Object.entries(tiles)) {
      if (type.startsWith('wall:')) continue;
      const [x, y] = cellKey.split(',').map(Number);
      const top = !isOpenFloor(x, y - 1);
      const bottom = !isOpenFloor(x, y + 1);
      const left = !isOpenFloor(x - 1, y);
      const right = !isOpenFloor(x + 1, y);
      if (!top && !bottom && !left && !right) continue;
      for (const [s0, s1, a] of bands) {
        const bw = s1 - s0;
        if (top)    shade.rect(x * cs, y * cs + s0, cs, bw).fill({ color: 0x000000, alpha: a });
        if (bottom) shade.rect(x * cs, (y + 1) * cs - s1, cs, bw).fill({ color: 0x000000, alpha: a });
        if (left)   shade.rect(x * cs + s0, y * cs, bw, cs).fill({ color: 0x000000, alpha: a });
        if (right)  shade.rect((x + 1) * cs - s1, y * cs, bw, cs).fill({ color: 0x000000, alpha: a });
      }
    }
    // With chamfers on, the straight AO bands would spill into the cut
    // void triangles — clip the whole shade pass to the floor's real
    // (chamfered) silhouette.
    if (cuts) {
      const floorClip = new Graphics();
      for (const [cellKey, type] of Object.entries(tiles)) {
        if (type.startsWith('wall:')) continue;
        const [x, y] = cellKey.split(',').map(Number);
        drawCell(floorClip, x, y, type);
      }
      floorClip.fill({ color: 0xffffff });
      shade.mask = floorClip;
      this.terrainBuildContainer.addChild(floorClip);
    }
    this.terrainBuildContainer.addChild(shade);

    // Render into a cached texture (single draw call per frame)
    if (this.terrainCacheTexture) {
      this.terrainCacheTexture.destroy(true);
    }
    this.terrainCacheTexture = RenderTexture.create({ width: worldW, height: worldH });
    this.app.renderer.render({
      container: this.terrainBuildContainer,
      target: this.terrainCacheTexture,
    });

    // Display as a single sprite on the terrain layer
    this.terrainLayer.removeChildren();
    if (this.terrainCacheSprite) {
      this.terrainCacheSprite.destroy();
    }
    this.terrainCacheSprite = new Sprite(this.terrainCacheTexture);
    this.terrainLayer.addChild(this.terrainCacheSprite);
    // Re-seat the imported background under the terrain cache —
    // removeChildren() above stripped it while appliedBackgroundUrl still
    // marked it applied, so the setBackgroundImage guard refused to
    // restore it and the first paint stroke "deleted" the map image
    // (Discord 2026-08-01).
    if (this.backgroundSprite && !this.backgroundSprite.destroyed) {
      this.terrainLayer.addChildAt(this.backgroundSprite, 0);
    }

    // Clean up the build container children (masks, tiling sprites)
    this.terrainBuildContainer.removeChildren();
  }

  /**
   * Draw a semi-transparent preview cell on the uiLayer.
   * Used during drag to show where paint/erase will apply.
   */
  drawPreviewCells(
    cells: Array<{ x: number; y: number; type: string }>,
  ): void {
    this.uiLayer.removeChildren();
    if (cells.length === 0) return;

    const g = new Graphics();
    for (const { x, y, type } of cells) {
      const tileType = resolveTileType(type);
      const colorStr = tileType?.color ?? '#888888';
      const colorHex = parseInt(colorStr.replace('#', '0x'), 16);
      g.rect(x * this.cellSize, y * this.cellSize, this.cellSize, this.cellSize);
      g.fill({ color: colorHex, alpha: 0.5 });
    }
    this.uiLayer.addChild(g);
  }

  /**
   * Paint an AoE targeting template (VTT table-complete phase 1).
   * `cells` in grid coordinates; `affectedTokenIds` get a ring so the
   * table sees exactly who's in it. Out-of-grid cells are skipped.
   */
  showAoeTemplate(
    cells: Array<{ x: number; y: number }>,
    opts: { color?: number; affectedTokenIds?: string[]; valid?: boolean } = {},
  ): void {
    this.aoeLayer.removeChildren();
    const color = opts.valid === false ? 0xd95b5b : (opts.color ?? 0xc4a35a);
    const g = new Graphics();
    const cs = this.cellSize;
    for (const { x, y } of cells) {
      if (x < 0 || y < 0 || x >= this.gridWidth || y >= this.gridHeight) continue;
      g.rect(x * cs, y * cs, cs, cs).fill({ color, alpha: 0.28 });
      g.rect(x * cs + 1, y * cs + 1, cs - 2, cs - 2).stroke({ color, width: 2, alpha: 0.85 });
    }
    this.aoeLayer.addChild(g);
    for (const id of opts.affectedTokenIds ?? []) {
      const c = this.tokenContainers.get(id);
      if (!c) continue;
      const ring = new Graphics();
      const b = c.getBounds();
      const local = this.aoeLayer.toLocal({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
      ring.circle(local.x, local.y, Math.max(b.width, b.height) / 2 + 4)
        .stroke({ color, width: 3, alpha: 1 });
      this.aoeLayer.addChild(ring);
    }
  }

  clearAoeTemplate(): void {
    this.aoeLayer.removeChildren();
  }

  /** Clear the uiLayer (preview, selection handles, etc.). */
  clearUI(): void {
    this.uiLayer.removeChildren();
  }

  /** Convert screen coordinates to grid cell. Returns null if out of bounds. */
  screenToCell(screenX: number, screenY: number): { x: number; y: number } | null {
    const worldPos = this.viewport.toWorld(screenX, screenY);
    const x = Math.floor(worldPos.x / this.cellSize);
    const y = Math.floor(worldPos.y / this.cellSize);
    if (x < 0 || x >= this.gridWidth || y < 0 || y >= this.gridHeight) return null;
    return { x, y };
  }

  /** Convert screen coordinates to world coordinates (for non-snapped placement). */
  screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    const pos = this.viewport.toWorld(screenX, screenY);
    return { x: pos.x, y: pos.y };
  }

  auraLayer!: Container;
  private auraGfx: Graphics | null = null;

  /** Draw monster aura rings (world coords). Idempotent full redraw. */
  renderAuras(data: Array<{ centerX: number; centerY: number; radiusPx: number; color?: number }>): void {
    if (!this.auraLayer) return;
    if (!this.auraGfx) { this.auraGfx = new Graphics(); this.auraLayer.addChild(this.auraGfx); }
    this.auraGfx.clear();
    for (const a of data) {
      this.auraGfx.circle(a.centerX, a.centerY, a.radiusPx)
        .fill({ color: a.color ?? 0xd97706, alpha: 0.07 })
        .stroke({ width: 2, color: a.color ?? 0xd97706, alpha: 0.4 });
    }
  }

  /** Viewport transform for DOM overlays that draw in cell space. */
  getViewTransform(): { offsetX: number; offsetY: number; scale: number } {
    const p = this.viewport.toScreen(0, 0);
    return { offsetX: p.x, offsetY: p.y, scale: this.viewport.scale.x };
  }

  /** Canvas-relative screen position of a cell's center (overlay anchoring). */
  cellToScreen(cellX: number, cellY: number): { x: number; y: number } {
    const p = this.viewport.toScreen((cellX + 0.5) * this.cellSize, (cellY + 0.5) * this.cellSize);
    return { x: p.x, y: p.y };
  }

  /** Update 2 (B1): the table's saved drawings (utils/drawings.ts), redrawn whole. */
  rebuildDrawings(list: ReadonlyArray<Pick<Drawing, 'tool' | 'points' | 'color' | 'width' | 'text'>>): void {
    if (this.destroyed || !this.drawingRenderer) return;
    this.drawingRenderer.setCellSize(this.cellSize);
    this.drawingRenderer.setDrawings(list);
  }

  /** Update 2 (B1): the mark being made right now (null = none). */
  setDrawingPreview(p: DrawingPreview | null): void {
    if (this.destroyed || !this.drawingRenderer) return;
    this.drawingRenderer.setCellSize(this.cellSize);
    this.drawingRenderer.setPreview(p);
  }

  /** A canvas point as a position in squares, with fractions (drawing wants where in the square, not which one). */
  screenToSquares(offsetX: number, offsetY: number): { x: number; y: number } {
    const w = this.screenToWorld(offsetX, offsetY);
    return { x: w.x / this.cellSize, y: w.y / this.cellSize };
  }

  /** Get current zoom as an integer percentage. */
  getZoomPercent(): number {
    if (!this.viewport) return 100;
    return Math.round(this.viewport.scale.x * 100);
  }

  /** Reset zoom to 100% and center the map. */
  resetView(): void {
    this.viewport.scale.set(1);
    this.viewport.position.set(0, 0);
  }

  /** Fit the entire map into the viewport. */
  fitToScreen(): void {
    const worldW = this.gridWidth * this.cellSize;
    const worldH = this.gridHeight * this.cellSize;
    const screenW = this.viewport.screenWidth;
    const screenH = this.viewport.screenHeight;
    const scaleX = screenW / worldW;
    const scaleY = screenH / worldH;
    const scale = Math.min(scaleX, scaleY) * 0.95; // 5% padding
    this.viewport.scale.set(scale);
    this.viewport.position.set(
      (screenW - worldW * scale) / 2,
      (screenH - worldH * scale) / 2,
    );
  }

  /** Zoom in by one step. */
  /** Center the camera on a world-space point (e.g. the player's token). */
  centerOn(worldX: number, worldY: number): void {
    this.viewport.moveCenter(worldX, worldY);
  }

  /** Center on a point at a readable zoom — the Proving Grounds start
   *  beat: fit-to-screen leaves a LoS-fogged hero as a speck in a black
   *  map, so snap to them at at least `minScale`. */
  focusOn(worldX: number, worldY: number, minScale = 0.9): void {
    if (this.viewport.scale.x < minScale) this.viewport.scale.set(minScale);
    this.viewport.moveCenter(worldX, worldY);
  }

  /** Pan the camera by a screen-space delta (keyboard navigation). */
  panBy(dx: number, dy: number): void {
    this.viewport.x -= dx;
    this.viewport.y -= dy;
  }

  /** 0.8.351 (T-TOUCH): a step zooms about a screen point — the middle of the canvas, or the open strip of
   *  map the caller names — so what you were looking at stays put. It used to set the scale alone, which zooms about the
   *  map's top-left corner: on a phone "−" carried the hero and the foes away under the run's cards. */
  zoomIn(at?: { x: number; y: number }): void {
    this.zoomStep(Math.min(4, this.viewport.scale.x + 0.1), at);
  }

  /** Zoom out by one step (about `at`, or the canvas's middle). */
  zoomOut(at?: { x: number; y: number }): void {
    this.zoomStep(Math.max(0.25, this.viewport.scale.x - 0.1), at);
  }

  private zoomStep(scale: number, at?: { x: number; y: number }): void {
    const point = at ?? { x: this.viewport.screenWidth / 2, y: this.viewport.screenHeight / 2 };
    this.setCamera(zoomAbout(this.getCamera(), point, scale));
  }

  /** The camera: `screen = world * scale + (x, y)`, in canvas pixels. */
  getCamera(): { scale: number; x: number; y: number } {
    return { scale: this.viewport.scale.x, x: this.viewport.x, y: this.viewport.y };
  }

  setCamera(cam: { scale: number; x: number; y: number }): void {
    this.viewport.scale.set(cam.scale);
    this.viewport.position.set(cam.x, cam.y);
  }

  /** The canvas's size in CSS pixels (the viewport's screen). */
  getScreenSize(): { w: number; h: number } {
    return { w: this.viewport.screenWidth, h: this.viewport.screenHeight };
  }

  /** Toggle grid visibility. */
  toggleGrid(): void {
    this.gridVisible = !this.gridVisible;
    this.gridLayer.visible = this.gridVisible;
  }

  /** Set a specific layer's visibility. */
  /** 'weather' spans three depth containers — apply layer ops to all. */
  private layerContainersFor(layerId: string): Container[] {
    if (layerId === 'weather') {
      return [this.weatherLowLayer, this.weatherMidLayer, this.weatherLayer];
    }
    const one = this.getLayerContainer(layerId);
    return one ? [one] : [];
  }

  setLayerVisible(layerId: string, visible: boolean): void {
    for (const layer of this.layerContainersFor(layerId)) layer.visible = visible;
  }

  /** Lock or unlock a layer. Locked layers ignore pointer events. */
  setLayerLocked(layerId: string, locked: boolean): void {
    for (const layer of this.layerContainersFor(layerId)) {
      layer.eventMode = locked ? 'none' : 'passive';
      layer.interactiveChildren = !locked;
    }
  }

  /** Set a layer's opacity (0-1). */
  setLayerOpacity(layerId: string, alpha: number): void {
    for (const layer of this.layerContainersFor(layerId)) layer.alpha = alpha;
  }

  /** Expose viewport for z-order manipulation. */
  getViewport(): Viewport {
    return this.viewport;
  }

  /** Helper: get the Container for a named layer. */
  private getLayerContainer(layerId: string): Container | undefined {
    const layerMap: Record<string, Container> = {
      terrain:  this.terrainLayer,
      paths:    this.pathLayer,
      walls:    this.wallLayer,
      objects:  this.objectLayer,
      effects:  this.effectLayer,
      lighting: this.lightingLayer,
      labels:   this.labelLayer,
      fog:      this.fogLayer,
      grid:     this.gridLayer,
      tokens:   this.tokenLayer,
    };
    return layerMap[layerId];
  }

  /** Get the PixiJS canvas element (for PNG export). */
  getCanvas(): HTMLCanvasElement {
    return this.app.canvas;
  }

  /** Get the renderer (for extract/export). */
  getRenderer() {
    return this.app.renderer;
  }

  // ── Tool system helpers ──────────────────────────────────────────────────

  /**
   * Build a ToolPointerEvent from a raw DOM PointerEvent.
   * The canvas must already be appended; call after init().
   */
  buildToolEvent(e: PointerEvent): ToolPointerEvent {
    const rect = this.app.canvas.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;
    const world = this.screenToWorld(screenX, screenY);
    const cell  = this.screenToCell(screenX, screenY);
    return {
      raw: e,
      screenX,
      screenY,
      worldX:   world.x,
      worldY:   world.y,
      cell,
      button:   e.button,
      ctrlKey:  e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey:   e.altKey,
    };
  }

  /**
   * Pause one-finger viewport panning. pixi-viewport's `mouseButtons` filter
   * only applies to mice — touch ALWAYS drags — so on phones a drawing tool
   * and the viewport would otherwise fight over the same finger.
   * Two-finger pinch (zoom + pan) stays active.
   */
  pauseViewportDrag(): void {
    this.viewport.plugins.pause('drag');
  }

  /** Resume viewport drag panning after a touch stroke ends. */
  resumeViewportDrag(): void {
    this.viewport.plugins.resume('drag');
  }

  /** Enable left-click panning (for Space-hold pan mode). */
  enablePanMode(): void {
    this.viewport.drag({ mouseButtons: 'all' });
  }

  /** Restore default middle-click-only panning. */
  disablePanMode(): void {
    this.viewport.drag({ mouseButtons: 'middle' });
  }

  /** Get current viewport scale (for hit-distance scaling in tools). */
  getScale(): number {
    return this.viewport.scale.x;
  }

  /** Register a callback for engine→Vue context menu events. */
  onContextMenu(callback: (x: number, y: number, items: unknown[]) => void): void {
    this.contextMenuCallback = callback;
  }

  /** Emit a context menu request to the Vue layer. */
  emitContextMenu(x: number, y: number, items: unknown[]): void {
    this.contextMenuCallback?.(x, y, items);
  }

  /**
   * Rebuild all wall visuals from wall and door data.
   * Call after any wall or door change.
   */
  rebuildWalls(walls: WallSegment[], doors: DoorSegment[]): void {
    // Destroy all existing per-wall graphics
    for (const g of this.wallGraphicsMap.values()) {
      this.wallLayer.removeChild(g);
      g.destroy();
    }
    this.wallGraphicsMap.clear();
    if (this.wallJointGraphics) {
      this.wallLayer.removeChild(this.wallJointGraphics);
      this.wallJointGraphics.destroy();
      this.wallJointGraphics = null;
    }

    // Corner fillets: where exactly two solid same-type walls share
    // an endpoint at a real angle, trim each a little short of the corner and
    // bridge with a curve. VISUAL ONLY — collision/LoS still use the true
    // segments, so cover and movement are unchanged.
    const trims = this.computeWallFillets(walls);

    for (const wall of walls) {
      const g = new Graphics();
      g.label = wall.id;
      if (wall.visible === false) g.visible = false;
      this.renderWallSegment(g, wall, doors, trims.trimByWall.get(wall.id));
      this.wallLayer.addChild(g);
      this.wallGraphicsMap.set(wall.id, g);
    }

    if (trims.joints.length > 0) {
      const jg = new Graphics();
      // Shadow pass then color pass, matching strokeWallLine's style.
      for (const j of trims.joints) {
        jg.moveTo(j.ax + 2, j.ay + 3)
          .quadraticCurveTo(j.px + 2, j.py + 3, j.bx + 2, j.by + 3)
          .stroke({ width: j.width + 3, color: 0x000000, alpha: 0.28, cap: 'round' });
      }
      for (const j of trims.joints) {
        jg.moveTo(j.ax, j.ay)
          .quadraticCurveTo(j.px, j.py, j.bx, j.by)
          .stroke({ width: j.width, color: j.color, alpha: 1.0, cap: 'round' });
      }
      this.wallLayer.addChild(jg);
      this.wallJointGraphics = jg;
    }
  }

  /** Find two-wall corners eligible for a visual fillet. Returns per-wall
   *  endpoint trim distances and the curve list to draw. */
  private computeWallFillets(walls: WallSegment[]): {
    trimByWall: Map<string, { t1: number; t2: number }>;
    joints: Array<{ ax: number; ay: number; px: number; py: number; bx: number; by: number; color: number; width: number }>;
  } {
    const trimByWall = new Map<string, { t1: number; t2: number }>();
    const joints: Array<{ ax: number; ay: number; px: number; py: number; bx: number; by: number; color: number; width: number }> = [];
    const byPoint = new Map<string, Array<{ wall: WallSegment; end: 1 | 2 }>>();
    const key = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;

    for (const w of walls) {
      if (w.visible === false) continue;
      if (w.type === 'invisible' || w.type === 'ethereal') continue; // dashed styles keep sharp ends
      (byPoint.get(key(w.x1, w.y1)) ?? byPoint.set(key(w.x1, w.y1), []).get(key(w.x1, w.y1))!).push({ wall: w, end: 1 });
      (byPoint.get(key(w.x2, w.y2)) ?? byPoint.set(key(w.x2, w.y2), []).get(key(w.x2, w.y2))!).push({ wall: w, end: 2 });
    }

    for (const ends of byPoint.values()) {
      if (ends.length !== 2) continue;
      const [a, b] = ends;
      if (a.wall.id === b.wall.id) continue;
      if (a.wall.type !== b.wall.type) continue;

      const px = a.end === 1 ? a.wall.x1 : a.wall.x2;
      const py = a.end === 1 ? a.wall.y1 : a.wall.y2;
      // Unit vectors from the corner toward each wall's far end.
      const far = (e: { wall: WallSegment; end: 1 | 2 }) => e.end === 1
        ? { x: e.wall.x2, y: e.wall.y2 } : { x: e.wall.x1, y: e.wall.y1 };
      const fa = far(a), fb = far(b);
      const la = Math.hypot(fa.x - px, fa.y - py);
      const lb = Math.hypot(fb.x - px, fb.y - py);
      if (la < 8 || lb < 8) continue;
      const ua = { x: (fa.x - px) / la, y: (fa.y - py) / la };
      const ub = { x: (fb.x - px) / lb, y: (fb.y - py) / lb };
      // Skip near-straight joints (no visible corner) and near-zero angles.
      const dot = ua.x * ub.x + ua.y * ub.y;
      if (dot < -0.985 || dot > 0.985) continue;

      const r = Math.min(this.cellSize * 0.3, la * 0.45, lb * 0.45);
      const setTrim = (e: { wall: WallSegment; end: 1 | 2 }) => {
        const t = trimByWall.get(e.wall.id) ?? { t1: 0, t2: 0 };
        if (e.end === 1) t.t1 = Math.max(t.t1, r); else t.t2 = Math.max(t.t2, r);
        trimByWall.set(e.wall.id, t);
      };
      setTrim(a); setTrim(b);
      joints.push({
        ax: px + ua.x * r, ay: py + ua.y * r,
        px, py,
        bx: px + ub.x * r, by: py + ub.y * r,
        color: this.getWallColor(a.wall.type),
        width: 3,
      });
    }
    return { trimByWall, joints };
  }

  /**
   * Rebuild all door visuals from wall and door data.
   * Call after any wall or door change.
   */
  /** Door badges (proving runs): 'action' = the OPEN/CLOSE pill, shown only
   *  when the player stands NEXT TO the door (you walk up to a door to open
   *  it); 'label' = a muted "Door" tag on seen doors at range — signage,
   *  not a control. Purely visual: the whole-cell tap threshold routes the
   *  click, and the click handler enforces reach. */
  private doorBadges: Map<string, { kind: 'action' | 'label' | 'warded'; ox: number; oy: number }> = new Map();

  setDoorBadges(
    entries: Array<{ id: string; kind: 'action' | 'label' | 'warded'; ox: number; oy: number }>,
    walls: WallSegment[], doors: DoorSegment[],
  ): void {
    if (this.destroyed) return;
    const next = new Map(entries.map(e => [e.id, { kind: e.kind, ox: e.ox, oy: e.oy }] as const));
    if (next.size === this.doorBadges.size
      && [...next].every(([id, b]) => {
        const cur = this.doorBadges.get(id);
        return !!cur && cur.kind === b.kind && cur.ox === b.ox && cur.oy === b.oy;
      })) return;
    this.doorBadges = next;
    this.rebuildDoors(walls, doors);
  }

  /** Above-fog overlay for door badges: they're UI signage, not map
   *  geometry — drawn in wallLayer they sat UNDER the fog overlay and
   *  vanished into explored dim / never-seen black. */
  private doorBadgeLayer: Container | null = null;

  /** World-space bounds of each rendered ACTION pill (OPEN/CLOSE), by door
   *  id. The page hit-tests these BEFORE tokens: a monster standing at the
   *  threshold swallowed the pill's click and opened its own inspector
   *  instead of the door. Label badges are signage, not targets. */
  private actionBadgeBounds: Map<string, { x: number; y: number; w: number; h: number }> = new Map();

  /** Door id whose OPEN/CLOSE pill contains this world point, or null.
   *  Padded a bit for fat fingers — the pill is the smallest tap target
   *  on the board. */
  actionDoorBadgeAt(worldX: number, worldY: number): string | null {
    const pad = this.cellSize * 0.12;
    for (const [id, b] of this.actionBadgeBounds) {
      if (worldX >= b.x - pad && worldX <= b.x + b.w + pad
        && worldY >= b.y - pad && worldY <= b.y + b.h + pad) return id;
    }
    return null;
  }

  private flushPendingDoors(): void {
    const pending = this.pendingDoors;
    this.pendingDoors = null;
    if (pending && !this.destroyed) this.rebuildDoors(pending.walls, pending.doors);
  }

  rebuildDoors(walls: WallSegment[], doors: DoorSegment[]): void {
    if (this.destroyed || this.wallLayer?.destroyed) return;
    // Reactive badge updates can arrive while Application.init is still awaiting.
    if (!this.wallLayer) {
      this.pendingDoors = { walls: walls.map(w => ({ ...w })), doors: doors.map(d => ({ ...d })) };
      return;
    }
    this.pendingDoors = null;
    // Destroy all existing per-door graphics
    for (const g of this.doorGraphicsMap.values()) {
      this.wallLayer.removeChild(g);
      g.destroy();
    }
    this.doorGraphicsMap.clear();
    if (!this.doorBadgeLayer) this.doorBadgeLayer = new Container();
    // (Re)attach ABOVE FOG but BELOW the ui layer (measurement readouts,
    // selection handles must stay on top) — parent can be null on a
    // rebuild that runs before the engine is fully mounted.
    if (!this.doorBadgeLayer.parent) {
      const parent = this.wallLayer.parent;
      if (parent) {
        try { parent.addChildAt(this.doorBadgeLayer, parent.getChildIndex(this.uiLayer)); }
        catch { parent.addChild(this.doorBadgeLayer); }
      }
    }
    for (const child of [...this.doorBadgeLayer.children]) {
      this.doorBadgeLayer.removeChild(child);
      child.destroy({ children: true });
    }
    this.actionBadgeBounds.clear();

    for (const door of doors) {
      const wall = walls.find(w => w.id === door.wallId);
      if (!wall) continue;
      const g = new Graphics();
      g.label = door.id;
      if (door.visible === false) g.visible = false;
      this.renderDoor(g, door, wall);
      this.wallLayer.addChild(g);
      this.doorGraphicsMap.set(door.id, g);
    }
  }

  // ── Object rendering ─────────────────────────────────────────────────────

  /**
   * Rebuild all object sprites from the placed objects array.
   * Full-rebuild approach: destroy all existing sprites and recreate.
   * Async because asset loading may be needed.
   */
  /** Sprites drawn as plain stand-ins because their art-pack file is not on this copy. */
  private standInSprites = new WeakSet<Sprite>();

  /** A placed object's tint and opacity on its sprite. A stand-in keeps its plain colour, a little see-through. */
  applyObjectLook(sprite: Sprite, obj: PlacedObject): void {
    const standIn = this.standInSprites.has(sprite);
    sprite.tint = standIn ? placeholderColorFor(obj.assetPath) : obj.tint;
    sprite.alpha = standIn ? obj.opacity * 0.6 : obj.opacity;
  }

  async rebuildObjects(objects: PlacedObject[]): Promise<void> {
    // Rebuilds arrive from both direct call sites and the objects-length
    // watcher, and this function suspends at Assets.load — so two runs can
    // interleave. A superseded run must never add sprites after a newer run
    // cleared the layer: that orphans sprites no later rebuild (e.g. a
    // delete) can remove. Generation counter: stale runs stop at the next
    // await; the layer-wide sweep below also destroys any orphans that
    // slipped in before this guard existed (persisted maps from old builds).
    const gen = ++this.objectRebuildGen;
    for (const child of [...this.objectLayer.children]) {
      this.objectLayer.removeChild(child);
      child.destroy();
    }
    this.objectSprites.clear();
    this.objectShadowGraphics = null;

    // Soft contact shadows under props so they sit on the floor instead of
    // floating. One Graphics for all shadows, drawn beneath every sprite.
    // Weather-region objects are invisible emitters — no shadow, no sprite.
    const shadows = new Graphics();
    for (const obj of objects) {
      if (obj.visible === false || obj.opacity < 0.5 || obj.emitter) continue;
      const rx = (obj.width / 2) * 0.82;
      const ry = (obj.height / 2) * 0.5;
      shadows.ellipse(obj.x + 3, obj.y + obj.height * 0.28, rx, ry)
        .fill({ color: 0x000000, alpha: 0.18 });
    }
    this.objectShadowGraphics = shadows;
    this.objectLayer.addChild(shadows);

    for (const obj of objects) {
      if (obj.emitter) continue;
      let texture;
      // Art-pack prop on a copy without the pack: a plain stand-in shape at the
      // prop's size and place (still selectable and movable), and no request
      // for a file that is not there.
      let standIn = false;
      try {
        if (!obj.imageUrl && obj.assetPath && !canRequestArt(artAssetUrl(obj.assetPath))) {
          texture = Texture.WHITE;
          standIn = true;
        } else if (obj.imageUrl) {
          // User-supplied overlay image — data:/https URLs need the same
          // HTMLImageElement decode path as backgrounds (Assets.load picks
          // its parser from a file extension these URLs don't have).
          texture = await this.decodeImageTexture(obj.imageUrl);
        } else {
          // Asset paths are stored relative (e.g. "objects/furniture/cage.webp" or "walls/wall_basalt.webp").
          // Prepend ASSET_BASE to get the full public URL for loading.
          const url = obj.assetPath.startsWith('/') ? obj.assetPath : `${ASSET_BASE}/${obj.assetPath}`;
          texture = await Assets.load(url);
        }
      } catch {
        continue; // skip objects with missing textures
      }
      // 0.8.354 (telemetry, /campaign/<id>: "Cannot read properties of null (reading 'clear')" — drawOutlines ← setEmitters
      // ← rebuildObjects): the page can go away while a texture is still loading. A run that outlived its engine adds
      // nothing and tells the weather system nothing (its outline graphics are destroyed with it).
      if (this.destroyed || gen !== this.objectRebuildGen) return; // torn down, or superseded, while awaiting

      const sprite = new Sprite(texture);
      sprite.label = obj.id;
      sprite.anchor.set(0.5);
      sprite.x = obj.x;
      sprite.y = obj.y;
      sprite.width = obj.width;
      sprite.height = obj.height;
      sprite.rotation = obj.rotation;
      sprite.scale.x = obj.flipX ? -Math.abs(sprite.scale.x) : Math.abs(sprite.scale.x);
      sprite.scale.y = obj.flipY ? -Math.abs(sprite.scale.y) : Math.abs(sprite.scale.y);
      if (standIn) this.standInSprites.add(sprite);
      this.applyObjectLook(sprite, obj);
      if (obj.visible === false) sprite.visible = false;

      this.objectLayer.addChild(sprite);
      this.objectSprites.set(obj.id, sprite);
    }

    // Ambient effects + animated props track the same objects array.
    if (this.destroyed || gen !== this.objectRebuildGen) return;
    this.weather.setEmitters(objects, this.cellSize);
    this.weather.setAnimatedProps(objects, id => this.objectSprites.get(id));
  }

  /** Find a sprite by the associated PlacedObject id. */
  findSpriteById(id: string): Sprite | undefined {
    return this.objectSprites.get(id);
  }

  /**
   * Load textures for a set of auto-dressing prop placements and return
   * fully-formed PlacedObjects (sized to their grid footprint, centered on
   * their cells). Does NOT add them to the store — the caller owns that.
   * Props whose textures fail to load are skipped.
   */
  async buildDressingObjects(
    props: Array<{
      assetPath: string; cx: number; cy: number; sizeCells: number;
      rotation?: number; renderScale?: number;
    }>,
  ): Promise<PlacedObject[]> {
    const cs = this.cellSize;
    const out: PlacedObject[] = [];
    for (const p of props) {
      const url = `${ASSET_BASE}/${p.assetPath}`;
      let texture: { width: number; height: number };
      if (!canRequestArt(url)) {
        // No art pack: a square stand-in on the prop's footprint (rebuildObjects draws it plain).
        texture = { width: 1, height: 1 };
      } else {
        try {
          texture = await Assets.load(url);
        } catch {
          continue;
        }
      }
      // renderScale shrinks the sprite within its footprint (organic clutter);
      // the prop stays centered on its footprint cells either way.
      const footprint = p.sizeCells * cs * (p.renderScale ?? 1);
      const maxDim = Math.max(texture.width, texture.height) || 1;
      const scale = footprint / maxDim;
      out.push({
        id: crypto.randomUUID(),
        assetPath: p.assetPath,
        x: (p.cx + p.sizeCells / 2) * cs,
        y: (p.cy + p.sizeCells / 2) * cs,
        width: texture.width * scale,
        height: texture.height * scale,
        rotation: p.rotation ?? 0,
        flipX: false,
        flipY: false,
        tint: 0xffffff,
        opacity: 1,
        locked: false,
      });
    }
    return out;
  }

  // ── Private wall/door rendering ───────────────────────────────────────────

  private renderWallSegment(
    g: Graphics,
    wall: WallSegment,
    doors: DoorSegment[],
    trim?: { t1: number; t2: number },
  ): void {
    const color = this.getWallColor(wall.type);
    const isDashed = wall.type === 'invisible' || wall.type === 'ethereal';
    const lineWidth = isDashed ? 2 : 3;
    const t1 = trim?.t1 ?? 0;
    const t2 = trim?.t2 ?? 0;

    const wallDoors = doors.filter(d => d.wallId === wall.id);

    if (wallDoors.length === 0) {
      // Fillet trims pull the drawn line short of a shared corner; the
      // joint curve (rebuildWalls) bridges the gap. Geometry unchanged.
      const len = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) || 1;
      const ux = (wall.x2 - wall.x1) / len;
      const uy = (wall.y2 - wall.y1) / len;
      this.strokeWallLine(
        g,
        wall.x1 + ux * t1, wall.y1 + uy * t1,
        wall.x2 - ux * t2, wall.y2 - uy * t2,
        isDashed, color, lineWidth,
      );
    } else {
      // Draw wall segments around open door gaps
      const sorted = [...wallDoors].sort((a, b) => a.position - b.position);
      const wallLen = Math.sqrt((wall.x2 - wall.x1) ** 2 + (wall.y2 - wall.y1) ** 2);
      const nx = (wall.x2 - wall.x1) / wallLen;
      const ny = (wall.y2 - wall.y1) / wallLen;

      let segments: Array<{ start: number; end: number }> = [{ start: t1, end: wallLen - t2 }];

      for (const door of sorted) {
        if (door.state === 'closed') continue;
        // 0.8.317: a double door opens both of its squares (0.4 cell each side for a single, 0.9 for a double).
        const doorHalfWidth = this.cellSize * (0.5 * Math.max(1, door.span ?? 1) - 0.1);
        const doorCenter = door.position * wallLen;
        const gapStart = doorCenter - doorHalfWidth;
        const gapEnd = doorCenter + doorHalfWidth;

        segments = segments.flatMap(seg => {
          if (seg.end <= gapStart || seg.start >= gapEnd) return [seg];
          const result: Array<{ start: number; end: number }> = [];
          if (seg.start < gapStart) result.push({ start: seg.start, end: gapStart });
          if (seg.end > gapEnd) result.push({ start: gapEnd, end: seg.end });
          return result;
        });
      }

      for (const seg of segments) {
        const sx = wall.x1 + nx * seg.start;
        const sy = wall.y1 + ny * seg.start;
        const ex = wall.x1 + nx * seg.end;
        const ey = wall.y1 + ny * seg.end;

        this.strokeWallLine(g, sx, sy, ex, ey, isDashed, color, lineWidth);
      }
    }
  }

  /**
   * Stroke one wall segment. Solid walls get a soft drop shadow (offset toward
   * bottom-right, as if lit from the top-left) so walls read as raised off the
   * floor instead of flat lines. Dashed (invisible/ethereal) walls skip it.
   */
  private strokeWallLine(
    g: Graphics,
    x1: number, y1: number, x2: number, y2: number,
    isDashed: boolean, color: number, lineWidth: number,
  ): void {
    if (isDashed) {
      this.drawDashedLine(g, x1, y1, x2, y2, color, 1.0);
      return;
    }
    g.moveTo(x1 + 2, y1 + 3)
     .lineTo(x2 + 2, y2 + 3)
     .stroke({ width: lineWidth + 3, color: 0x000000, alpha: 0.28, cap: 'round' });
    g.moveTo(x1, y1)
     .lineTo(x2, y2)
     .stroke({ width: lineWidth, color, alpha: 1.0, cap: 'round', join: 'round' });
  }

  private getWallColor(type: string): number {
    switch (type) {
      case 'normal':    return 0xdaa520;
      case 'terrain':   return 0x40a040;
      case 'invisible': return 0x4060d0;
      case 'ethereal':  return 0xa040d0;
      default:          return 0xdaa520;
    }
  }

  private drawDashedLine(
    g: Graphics,
    x1: number, y1: number,
    x2: number, y2: number,
    color: number, alpha: number,
    dashLength = 8, gapLength = 6,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.sqrt(dx * dx + dy * dy);
    if (length === 0) return;

    const nx = dx / length;
    const ny = dy / length;
    let drawn = 0;
    let drawing = true;

    while (drawn < length) {
      const segLen = drawing ? dashLength : gapLength;
      const end = Math.min(drawn + segLen, length);

      if (drawing) {
        g.moveTo(x1 + nx * drawn, y1 + ny * drawn)
         .lineTo(x1 + nx * end, y1 + ny * end)
         .stroke({ width: 2, color, alpha });
      }

      drawn = end;
      drawing = !drawing;
    }
  }

  private renderDoor(g: Graphics, door: DoorSegment, wall: WallSegment): void {
    const dx = wall.x2 - wall.x1;
    const dy = wall.y2 - wall.y1;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len === 0) return;

    const px = wall.x1 + dx * door.position;
    const py = wall.y1 + dy * door.position;
    const angle = Math.atan2(dy, dx);
    // 0.8.317 (delve generator v11): a double door is ONE door two squares wide — two leaves meeting in the middle.
    const span = Math.max(1, Math.round(door.span ?? 1));
    const doorWidth = this.cellSize * (span > 1 ? span - 0.2 : 0.7);

    switch (door.type) {
      case 'regular':
        if (span > 1) this.renderDoubleDoor(g, px, py, angle, doorWidth, door.state);
        else this.renderRegularDoor(g, px, py, angle, doorWidth, door.state);
        break;
      case 'secret':
        this.renderSecretDoor(g, px, py, angle, doorWidth, door.state);
        break;
      case 'locked':
        this.renderLockedDoor(g, px, py, angle, doorWidth, door.state);
        break;
    }

    const badge = this.doorBadges.get(door.id);
    if (badge && door.type !== 'secret') {
      const action = badge.kind === 'action';
      // S10 (D1): a warded door says so instead of offering OPEN — the ward lifts when every other room is cleared.
      const warded = badge.kind === 'warded';
      const label = warded ? 'WARDED' : action ? (door.state === 'closed' ? 'OPEN' : 'CLOSE') : 'Door';
      const text = new Text({
        text: label,
        style: {
          fontFamily: 'Arial',
          fontSize: action || warded ? 13 : 10,
          fontWeight: action || warded ? 'bold' : 'normal',
          fill: warded ? 0xd9b8ff : action ? 0xffe08a : 0xbfa878,
          align: 'center',
        },
      });
      text.anchor.set(0.5, 0.5);
      // Offset AWAY from the viewer's hero (VttPage computes it) — drawn
      // "up" by default, the pill hid behind the player's own token.
      const bx = px + badge.ox * this.cellSize;
      const by = py + badge.oy * this.cellSize;
      const w = text.width + (action || warded ? 14 : 10), h = text.height + (action || warded ? 8 : 5);
      // 0.8.317: the pill is a Container holding its background and its label. The label used to be added to
      // the background Graphics itself, which PixiJS v8 reports as a deprecation ("addChild: Only Containers
      // will be allowed to add children") — the warning a fresh practice delve printed from renderDoor, by way
      // of the engine mirror's door re-render ("[engine-mirror] doors" in the 0.8.304 notes).
      const badgeG = new Container();
      const pillBg = new Graphics();
      pillBg.roundRect(bx - w / 2, by - h / 2, w, h, h / 2)
       .fill({ color: 0x14161c, alpha: action || warded ? 0.92 : 0.6 })
       .stroke({ width: action || warded ? 1.5 : 1, color: warded ? 0x9b6be0 : action ? 0xffd257 : 0x8a744a });
      text.position.set(bx, by);
      badgeG.addChild(pillBg, text);
      this.doorBadgeLayer?.addChild(badgeG);
      if (action) this.actionBadgeBounds.set(door.id, { x: bx - w / 2, y: by - h / 2, w, h });
    }
  }

  private renderRegularDoor(
    g: Graphics,
    x: number, y: number,
    wallAngle: number,
    width: number,
    state: DoorState,
  ): void {
    const halfW = width / 2;

    if (state === 'closed') {
      // A 3px gold tick on a gold wall was invisible at a glance (the maintainer:
      // "I do not see a door clearly") — closed doors are now a wood plank
      // with jamb posts and a handle, legible on dark floors AND gold walls.
      const perpAngle = wallAngle + Math.PI / 2;
      const cosW = Math.cos(wallAngle), sinW = Math.sin(wallAngle);
      const cosP = Math.cos(perpAngle), sinP = Math.sin(perpAngle);
      const thick = Math.max(6, this.cellSize * 0.14);
      const jamb = thick + 4;

      g.poly([
        { x: x - cosW * halfW - cosP * (thick / 2), y: y - sinW * halfW - sinP * (thick / 2) },
        { x: x + cosW * halfW - cosP * (thick / 2), y: y + sinW * halfW - sinP * (thick / 2) },
        { x: x + cosW * halfW + cosP * (thick / 2), y: y + sinW * halfW + sinP * (thick / 2) },
        { x: x - cosW * halfW + cosP * (thick / 2), y: y - sinW * halfW + sinP * (thick / 2) },
      ]).fill({ color: 0x7a4a21 }).stroke({ width: 2, color: 0xffd257 });

      for (const dir of [-1, 1]) {
        const jx = x + cosW * halfW * dir;
        const jy = y + sinW * halfW * dir;
        g.moveTo(jx - cosP * (jamb / 2), jy - sinP * (jamb / 2))
         .lineTo(jx + cosP * (jamb / 2), jy + sinP * (jamb / 2))
         .stroke({ width: 3, color: 0xffd257 });
      }
      // Handle dot, offset toward one jamb
      g.circle(x + cosW * halfW * 0.45, y + sinW * halfW * 0.45, Math.max(2, thick * 0.22))
       .fill({ color: 0xffe9a8 });
    } else {
      // Open: arc showing door swing
      const arcRadius = width * 0.8;
      const startAngle = wallAngle - Math.PI / 2;
      const endAngle = wallAngle;

      const hx = x - Math.cos(wallAngle) * halfW;
      const hy = y - Math.sin(wallAngle) * halfW;

      g.arc(hx, hy, arcRadius, startAngle, endAngle)
       .stroke({ width: 1.5, color: 0xc8a000, alpha: 0.6 });

      const doorEndX = hx + Math.cos(endAngle) * arcRadius;
      const doorEndY = hy + Math.sin(endAngle) * arcRadius;
      g.moveTo(hx, hy).lineTo(doorEndX, doorEndY)
       .stroke({ width: 2, color: 0xc8a000, alpha: 0.8 });
    }
  }

  /** A double door (0.8.317): one plank per leaf, a seam and two handles in the middle while shut; open, both
   *  leaves stand back against the jambs with their swing arcs — read at a glance as ONE two-square door. */
  private renderDoubleDoor(
    g: Graphics,
    x: number, y: number,
    wallAngle: number,
    width: number,
    state: DoorState,
  ): void {
    const halfW = width / 2;
    const cosW = Math.cos(wallAngle), sinW = Math.sin(wallAngle);
    const perpAngle = wallAngle + Math.PI / 2;
    const cosP = Math.cos(perpAngle), sinP = Math.sin(perpAngle);
    const thick = Math.max(6, this.cellSize * 0.14);
    if (state === 'closed') {
      for (const side of [-1, 1]) {
        // Each leaf runs from its jamb to the seam, a hair short so the seam reads.
        const a = side * halfW, b = side * 1.5;
        g.poly([
          { x: x + cosW * a - cosP * (thick / 2), y: y + sinW * a - sinP * (thick / 2) },
          { x: x + cosW * b - cosP * (thick / 2), y: y + sinW * b - sinP * (thick / 2) },
          { x: x + cosW * b + cosP * (thick / 2), y: y + sinW * b + sinP * (thick / 2) },
          { x: x + cosW * a + cosP * (thick / 2), y: y + sinW * a + sinP * (thick / 2) },
        ]).fill({ color: 0x7a4a21 }).stroke({ width: 2, color: 0xffd257 });
        // Jamb post.
        const jx = x + cosW * halfW * side, jy = y + sinW * halfW * side;
        const jamb = thick + 4;
        g.moveTo(jx - cosP * (jamb / 2), jy - sinP * (jamb / 2))
         .lineTo(jx + cosP * (jamb / 2), jy + sinP * (jamb / 2))
         .stroke({ width: 3, color: 0xffd257 });
        // Handle beside the seam.
        g.circle(x + cosW * side * this.cellSize * 0.14, y + sinW * side * this.cellSize * 0.14, Math.max(2, thick * 0.22))
         .fill({ color: 0xffe9a8 });
      }
    } else {
      const r = halfW * 0.9;
      for (const side of [-1, 1]) {
        // Hinge at the jamb; the leaf swung square to the wall, its arc back to the seam.
        const hx = x + cosW * halfW * side, hy = y + sinW * halfW * side;
        // Left leaf: from square-to-the-wall (θ − 90°) back to the seam (θ). Right leaf: from the seam (θ + 180°)
        // round to square-to-the-wall (θ + 270°). A quarter turn each.
        const [from, to] = side < 0 ? [wallAngle - Math.PI / 2, wallAngle] : [wallAngle + Math.PI, wallAngle + 1.5 * Math.PI];
        g.arc(hx, hy, r, from, to).stroke({ width: 1.5, color: 0xc8a000, alpha: 0.6 });
        const open = wallAngle - Math.PI / 2;
        g.moveTo(hx, hy).lineTo(hx + Math.cos(open) * r, hy + Math.sin(open) * r)
         .stroke({ width: 2.5, color: 0xc8a000, alpha: 0.85 });
      }
    }
  }

  private renderSecretDoor(
    g: Graphics,
    x: number, y: number,
    wallAngle: number,
    width: number,
    _state: DoorState,
  ): void {
    const halfW = width / 2;
    const sx = x - Math.cos(wallAngle) * halfW;
    const sy = y - Math.sin(wallAngle) * halfW;
    const ex = x + Math.cos(wallAngle) * halfW;
    const ey = y + Math.sin(wallAngle) * halfW;

    // Dotted orange line along wall
    const segCount = 6;
    for (let i = 0; i < segCount; i += 2) {
      const t1 = i / segCount;
      const t2 = (i + 1) / segCount;
      g.moveTo(sx + (ex - sx) * t1, sy + (ey - sy) * t1)
       .lineTo(sx + (ex - sx) * t2, sy + (ey - sy) * t2)
       .stroke({ width: 2, color: 0xff8800, alpha: 0.6 });
    }

    // "S" marker: small orange circle offset perpendicular to wall
    const perpAngle = wallAngle + Math.PI / 2;
    const labelX = x + Math.cos(perpAngle) * 8;
    const labelY = y + Math.sin(perpAngle) * 8;
    g.circle(labelX, labelY, 6)
     .fill({ color: 0xff8800, alpha: 0.3 })
     .stroke({ width: 1, color: 0xff8800, alpha: 0.6 });
  }

  private renderLockedDoor(
    g: Graphics,
    x: number, y: number,
    wallAngle: number,
    width: number,
    state: DoorState,
  ): void {
    // Same as regular door + padlock indicator
    this.renderRegularDoor(g, x, y, wallAngle, width, state);

    const perpAngle = wallAngle + Math.PI / 2;
    const lockX = x + Math.cos(perpAngle) * 10;
    const lockY = y + Math.sin(perpAngle) * 10;

    // Padlock body
    g.rect(lockX - 4, lockY - 2, 8, 7)
     .fill({ color: 0xdd4444 })
     .stroke({ width: 1, color: 0xffffff, alpha: 0.8 });

    // Padlock shackle arc
    g.arc(lockX, lockY - 2, 3, Math.PI, 0)
     .stroke({ width: 1.5, color: 0xffffff, alpha: 0.8 });
  }

  // ── Lighting ─────────────────────────────────────────────────────────────

  /**
   * Update the lighting composite.
   * Call whenever lights, walls, doors, or ambient settings change.
   */
  updateLighting(
    lights: LightSource[],
    walls: WallSegment[],
    doors: DoorSegment[],
    ambientColor: number,
    ambientIntensity: number,
  ): void {
    if (!this.lightingSystem) return;
    const worldW = this.gridWidth * this.cellSize;
    const worldH = this.gridHeight * this.cellSize;
    this.lightingSystem.update(
      worldW, worldH,
      ambientColor, ambientIntensity,
      lights, walls, doors,
      this.cellSize,
    );
    // Force a render so lighting changes are visible immediately
    // (without waiting for the next pointer event or ticker frame)
    this.app.renderer.render(this.app.stage);
  }

  /** Mark lighting dirty without re-running raycasting (e.g., wall changed). */
  markLightingWallsDirty(): void {
    this.lightingSystem?.markWallsDirty();
  }

  /** Mark a single light's polygon cache stale (it moved or changed). */
  markLightDirty(lightId: string): void {
    this.lightingSystem?.markLightDirty(lightId);
  }

  /**
   * Start the lighting animation ticker.
   * Pass a getter so the ticker always reads the current lights array.
   */
  startLightingAnimations(getLights: () => LightSource[]): void {
    this.lightingSystem?.startAnimations(getLights);
  }

  /**
   * Toggle lighting preview in edit mode.
   * In play mode the overlay is always visible at full opacity.
   */
  toggleLightingPreview(isPlayMode: boolean): void {
    this.lightingPreviewEnabled = !this.lightingPreviewEnabled;
    this.applyLightingVisibility(isPlayMode);
  }

  /** Sync lighting layer visibility after mode switch. */
  applyLightingVisibility(isPlayMode: boolean): void {
    if (isPlayMode) {
      this.lightingLayer.visible = true;
      this.lightingLayer.alpha   = 1.0;
    } else {
      this.lightingLayer.visible = this.lightingPreviewEnabled;
      this.lightingLayer.alpha   = this.lightingPreviewEnabled ? 0.8 : 1.0;
    }
  }

  /** Whether lighting preview is currently active. */
  isLightingPreviewOn(): boolean {
    return this.lightingPreviewEnabled;
  }

  // ── Overlay rendering (templates, zones, measure) ────────────────────────

  /**
   * Render (or re-render) a named colored cell overlay on the effectLayer.
   * Calling with the same name replaces any existing overlay of that name.
   */
  renderOverlay(
    name: string,
    cells: { x: number; y: number }[],
    color: number,
    alpha: number,
    label?: string,
  ): void {
    // 0.8.358 (telemetry, Firefox, the table: "can't access property addChild, this.effectLayer is undefined"):
    // the page's watchers hold the engine from the moment it is made, and its layers arrive when its start-up
    // (which waits on the renderer) is through. An overlay asked for before that, or after the table is torn
    // down, is not drawn; the watcher that asked draws it again the next time what it watches changes.
    if (this.destroyed || !this.effectLayer) return;
    this.clearOverlay(name);
    if (cells.length === 0) return;

    const cs = this.cellSize;
    const container = new Container();
    const gfx = new Graphics();

    for (const cell of cells) {
      gfx.rect(cell.x * cs, cell.y * cs, cs, cs);
    }
    gfx.fill({ color, alpha });
    gfx.stroke({ color, alpha: Math.min(1, alpha + 0.25), width: 1.5 });

    container.addChild(gfx);

    if (label && cells.length > 0) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity;
      for (const c of cells) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
      }
      const cx = ((minX + maxX + 1) / 2) * cs;
      const ty = minY * cs - 4;

      // White-on-dark chip: zone-colored text disappears against its own
      // fill (dark red on red) once zoomed out.
      const text = new Text({
        text: label,
        style: {
          fontFamily: 'Arial',
          fontSize: 14,
          fill: 0xffffff,
          stroke: textStroke(0x000000, 4),
          align: 'center',
        },
      });
      text.anchor.set(0.5, 1);
      text.position.set(cx, ty);
      const pad = 4;
      const b = text.getLocalBounds();
      const chip = new Graphics();
      chip.roundRect(cx - b.width / 2 - pad, ty - b.height - pad, b.width + pad * 2, b.height + pad * 2, 4);
      chip.fill({ color: 0x000000, alpha: 0.55 });
      chip.stroke({ color, alpha: 0.9, width: 1.5 });
      container.addChild(chip);
      container.addChild(text);
      // Nameplates treat overlay label chips as obstacles (a plate sat
      // straight across "Poison Cloud"'s description in the grand soak).
      this.overlayLabelRects.set(name, {
        x1: cx - b.width / 2 - pad, x2: cx + b.width / 2 + pad,
        y1: ty - b.height - pad, y2: ty + pad,
      });
    }

    this.effectLayer.addChild(container);
    this.overlays.set(name, container);
  }

  /** Remove a named overlay from the effectLayer. */
  clearOverlay(name: string): void {
    const existing = this.overlays.get(name);
    if (existing) {
      this.effectLayer?.removeChild(existing);
      if (!existing.destroyed) existing.destroy({ children: true });
      this.overlays.delete(name);
    }
    this.overlayLabelRects.delete(name);
  }

  /** Remove all overlays (e.g., on tool deactivate). */
  clearAllOverlays(): void {
    for (const name of [...this.overlays.keys()]) {
      this.clearOverlay(name);
    }
  }

  /**
   * Draw a dashed measurement line between two cell centers with a label.
   * Uses the 'measure' overlay slot.
   */
  renderMeasureLine(
    fromCell: { x: number; y: number },
    toCell: { x: number; y: number },
    label: string,
  ): void {
    this.clearOverlay('measure');
    const cs = this.cellSize;
    const container = new Container();
    const gfx = new Graphics();

    const fx = (fromCell.x + 0.5) * cs;
    const fy = (fromCell.y + 0.5) * cs;
    const tx = (toCell.x + 0.5) * cs;
    const ty = (toCell.y + 0.5) * cs;

    // Dashed white line
    const len = Math.hypot(tx - fx, ty - fy);
    const nx = (tx - fx) / len;
    const ny = (ty - fy) / len;
    const dash = 8, gap = 5;
    let drawn = 0;
    let drawing = true;
    while (drawn < len) {
      const segLen = drawing ? dash : gap;
      const end = Math.min(drawn + segLen, len);
      if (drawing) {
        gfx.moveTo(fx + nx * drawn, fy + ny * drawn)
           .lineTo(fx + nx * end,   fy + ny * end)
           .stroke({ width: 2, color: 0xffffff, alpha: 0.85 });
      }
      drawn = end;
      drawing = !drawing;
    }

    // Endpoint dots
    gfx.circle(fx, fy, 3).fill({ color: 0xffffff, alpha: 0.9 });
    gfx.circle(tx, ty, 3).fill({ color: 0xffffff, alpha: 0.9 });

    container.addChild(gfx);

    // Label at midpoint
    const text = new Text({
      text: label,
      style: {
        fontFamily: 'Arial',
        fontSize: 14,
        fill: 0xffffff,
        stroke: textStroke(0x000000, 3),
      },
    });
    text.anchor.set(0.5, 0.5);
    text.position.set((fx + tx) / 2, (fy + ty) / 2 - 14);
    container.addChild(text);

    this.effectLayer.addChild(container);
    this.overlays.set('measure', container);
  }

  /**
   * 0.8.366 (aU27VzgN): a creature's last turn of movement retraced (utils/lastMove) — each leg a dashed
   * line through the squares it went, coloured and dashed by how it moved (a shift dotted, a walk dashed, a teleport a
   * sparse jump), on a dark under-line so it reads on any floor; a ring where the turn began, an arrowhead where it
   * stopped, and the mode at the end of each leg. `span` = the creature's width in squares (a Large creature's line
   * runs through its middle). Uses the 'lastMove' overlay slot; pass null to clear.
   */
  renderMoveTrail(lm: LastMove | null, span = 1): void {
    if (this.destroyed || !this.effectLayer) return;
    this.clearOverlay('lastMove');
    if (!lm || lm.legs.length === 0) return;
    const cs = this.cellSize;
    const k = cs / 50;
    const half = (span * cs) / 2;
    const container = new Container();
    const under = new Graphics();
    const gfx = new Graphics();
    for (const leg of lm.legs) {
      const st = moveTrailStyle(leg.mode);
      const pts = leg.path.map(c => ({ x: c.x * cs + half, y: c.y * cs + half }));
      const dash: [number, number] = [st.dash[0] * k, st.dash[1] * k];
      for (const [x1, y1, x2, y2] of dashSegments(pts, dash)) {
        under.moveTo(x1, y1).lineTo(x2, y2);
        gfx.moveTo(x1, y1).lineTo(x2, y2);
      }
      gfx.stroke({ width: 3.5 * k, color: st.color, alpha: 0.95, cap: 'round' });
      const end = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const ang = Math.atan2(end.y - prev.y, end.x - prev.x);
      const ah = 11 * k;
      gfx.moveTo(end.x, end.y)
        .lineTo(end.x - ah * Math.cos(ang - 0.45), end.y - ah * Math.sin(ang - 0.45))
        .lineTo(end.x - ah * Math.cos(ang + 0.45), end.y - ah * Math.sin(ang + 0.45))
        .closePath()
        .fill({ color: st.color, alpha: 0.95 })
        .stroke({ width: 1.5 * k, color: 0x000000, alpha: 0.8 });
      const n = Math.max(0, leg.path.length - 1);
      const text = new Text({
        text: leg.mode === 'teleport' ? st.word : `${st.word} ${n}`,
        style: { fontFamily: 'Arial', fontSize: 12, fontWeight: '700', fill: st.color, stroke: textStroke(0x000000, 3) },
      });
      // At the middle of the leg (its end is under the creature's own token).
      const mid = pointAlong(pts, 0.5);
      text.anchor.set(0.5, 1);
      text.position.set(mid.x, mid.y - 6 * k);
      container.addChild(text);
    }
    under.stroke({ width: 7 * k, color: 0x000000, alpha: 0.55, cap: 'round' });
    const first = lm.legs[0].path[0];
    gfx.circle(first.x * cs + half, first.y * cs + half, 6 * k).stroke({ width: 3 * k, color: moveTrailStyle(lm.legs[0].mode).color, alpha: 0.95 });
    container.addChildAt(gfx, 0);
    container.addChildAt(under, 0);
    this.effectLayer.addChild(container);
    this.overlays.set('lastMove', container);
  }

  /**
   * Drag path preview (delves, Session F): every square of the path the
   * engine was asked about, tinted by what it costs — plain, difficult
   * (amber), hazard (red), or past the budget (red, hatched) — with a cost
   * label at the end. Uses the 'pathPreview' overlay slot; pass an empty
   * list to clear.
   */
  renderPathPreview(
    steps: Array<{ x: number; y: number; difficult?: boolean; hazard?: boolean; over?: boolean; provoke?: boolean }>,
    label: string | null,
  ): void {
    this.clearOverlay('pathPreview');
    if (!steps.length) return;
    const cs = this.cellSize;
    const container = new Container();
    const gfx = new Graphics();
    for (const s of steps) {
      const color = s.over ? 0xe05252 : s.hazard ? 0xe05252 : s.difficult ? 0xe0a350 : 0x8fc7ff;
      const alpha = s.over ? 0.22 : 0.28;
      gfx.rect(s.x * cs + 2, s.y * cs + 2, cs - 4, cs - 4).fill({ color, alpha });
      if (s.over) {
        // Hatch the squares the budget does not cover.
        gfx.moveTo(s.x * cs + 2, s.y * cs + cs - 2).lineTo(s.x * cs + cs - 2, s.y * cs + 2).stroke({ width: 2, color: 0xe05252, alpha: 0.7 });
      }
      if (s.provoke) {
        gfx.circle(s.x * cs + cs / 2, s.y * cs + cs / 2, cs * 0.16).stroke({ width: 2, color: 0xffd257, alpha: 0.9 });
      }
    }
    container.addChild(gfx);
    if (label) {
      const last = steps[steps.length - 1];
      const text = new Text({
        text: label,
        style: { fontFamily: 'Arial', fontSize: 13, fontWeight: '700', fill: 0xffffff, stroke: textStroke(0x000000, 3) },
      });
      text.anchor.set(0.5, 1);
      text.position.set((last.x + 0.5) * cs, last.y * cs - 4);
      container.addChild(text);
    }
    this.effectLayer.addChild(container);
    this.overlays.set('pathPreview', container);
  }

  /**
   * Tappable candidate squares (a forced-move destination decision, Session
   * F): a ringed highlight per cell. Uses the 'candidates' overlay slot;
   * pass an empty list to clear.
   */
  renderCellHighlights(cells: Array<{ x: number; y: number }>, color = 0xffd257): void {
    this.clearOverlay('candidates');
    if (!cells.length) return;
    const cs = this.cellSize;
    const container = new Container();
    const gfx = new Graphics();
    for (const c of cells) {
      gfx.rect(c.x * cs + 3, c.y * cs + 3, cs - 6, cs - 6).fill({ color, alpha: 0.18 }).stroke({ width: 2, color, alpha: 0.9 });
    }
    container.addChild(gfx);
    this.effectLayer.addChild(container);
    this.overlays.set('candidates', container);
  }

  // ── Zone rendering ────────────────────────────────────────────────────────

  /**
   * Rebuild all persistent zone overlays from the zones array.
   * Call after any zone add/remove/update or on initial load.
   */
  rebuildZones(zones: ZoneEffect[]): void {
    // Clear all zone overlays
    for (const key of [...this.overlays.keys()]) {
      if (key.startsWith('zone-')) this.clearOverlay(key);
    }

    for (const zone of zones) {
      if (zone.hidden) continue;
      // 0.8.369 review (F5): only the squares on the map — an aura around a token near the edge reaches past it, and its
      // name was drawn on its top row off the map. The record keeps every square (the token may walk back in).
      const cells = this.cellsOnMap(zone.cells.map(k => {
        const [x, y] = k.split(',').map(Number);
        return { x, y };
      }));
      if (!cells.length) continue;
      // 0.8.363 (yZ7aEull): the name only, inside the zone — its effect text was printed under the name in a
      // chip above the zone, across everyone's map and off its sides. What it does is on the hover / tap card and in the
      // zone list (utils/zoneLabel).
      this.renderOverlay(`zone-${zone.id}`, cells, zone.color, zone.opacity);
      if (zone.label) this.addZoneNameLabel(`zone-${zone.id}`, cells, zone.color, zone.label);
    }
  }

  /** 0.8.369 (ORhjG0BD): an area the engine runs (a delve's or an engine-run table's zone, a wall conjuration), drawn with
   *  its name the way a table zone's is — inside its squares, cut and sized by the same fitting — instead of a chip above
   *  it at full length. */
  renderNamedArea(name: string, cells: Array<{ x: number; y: number }>, color: number, alpha: number, label: string): void {
    const on = this.cellsOnMap(cells);
    this.renderOverlay(name, on, color, alpha);
    if (label && on.length) this.addZoneNameLabel(name, on, color, label);
  }

  /** The squares of an area that lie on the map (an area drawn past the map's edge is cut to it). */
  private cellsOnMap(cells: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
    return cells.filter(c => c.x >= 0 && c.y >= 0 && c.x < this.gridWidth && c.y < this.gridHeight);
  }

  /** A zone's name drawn inside its squares: cut to what fits across them, sized to the grid (so it zooms with the map),
   *  on a dark chip along the zone's top row. Nameplates treat the chip as an obstacle. */
  private addZoneNameLabel(name: string, cells: Array<{ x: number; y: number }>, color: number, label: string): void {
    const overlay = this.overlays.get(name);
    const box = zoneBounds(cells);
    if (!overlay || !box) return;
    const cs = this.cellSize;
    const widthSq = box.maxX - box.minX + 1;
    const text = new Text({
      text: shortZoneName(label, zoneNameFit(widthSq)),
      style: {
        fontFamily: 'Arial', fontSize: Math.max(9, Math.round(cs * 0.24)), fontWeight: 'bold',
        fill: 0xffffff, stroke: textStroke(0x000000, 3),
      },
    });
    text.label = 'zone-name';
    const maxW = widthSq * cs - 8;
    if (text.width > maxW) text.scale.set(maxW / text.width);
    const cx = ((box.minX + box.maxX + 1) / 2) * cs;
    const top = box.minY * cs + 3;
    text.anchor.set(0.5, 0);
    text.position.set(cx, top + 2);
    const pad = 3;
    const chip = new Graphics();
    chip.roundRect(cx - text.width / 2 - pad, top, text.width + pad * 2, text.height + 4, 3)
      .fill({ color: 0x000000, alpha: 0.5 })
      .stroke({ color, alpha: 0.85, width: 1 });
    overlay.addChild(chip, text);
    this.overlayLabelRects.set(name, { x1: cx - text.width / 2 - pad, x2: cx + text.width / 2 + pad, y1: top, y2: top + text.height + 4 });
  }

  // ── Terrain markers ───────────────────────────────────────────────────────

  /** Terrain marker visual patterns, keyed by type. */
  private static readonly TERRAIN_COLORS: Record<string, number> = {
    difficult:   0xe67e22,
    blocking:    0xe74c3c,
    hindering:   0x2ecc71,
    challenging: 0x3498db,
    cover:       0x8e6f3e,
    concealment: 0x9b8ec4,
    squeeze:     0xd8b866,
  };

  /**
   * Rebuild all terrain marker visuals on the effectLayer.
   * Call after any terrain marker change.
   */
  rebuildTerrainMarkers(markers: TerrainMarker[]): void {
    // Destroy all existing per-marker graphics
    for (const g of this.terrainMarkerGraphicsMap.values()) {
      this.effectLayer.removeChild(g);
      g.destroy();
    }
    this.terrainMarkerGraphicsMap.clear();

    if (markers.length === 0) return;

    const cs = this.cellSize;

    for (const marker of markers) {
      const [cx, cy] = marker.cell.split(',').map(Number);
      const px = cx * cs;
      const py = cy * cs;
      const color = MapEditorEngine.TERRAIN_COLORS[marker.type] ?? 0xffffff;

      const g = new Graphics();
      g.label = `tm:${marker.cell}`;
      if (marker.visible === false) g.visible = false;

      switch (marker.type) {
        case 'difficult':
          // Diagonal hatch CLIPPED to the marked cell — the old unclipped
          // stripes bled a full square into every neighbor, reading as
          // ~3.5 squares of difficult terrain (2026-08-11).
          for (let off = 10; off <= cs; off += 10) {
            g.moveTo(px, py + off).lineTo(px + off, py)
             .stroke({ width: 1.5, color, alpha: 0.55 });
            if (off < cs) {
              g.moveTo(px + off, py + cs).lineTo(px + cs, py + off)
               .stroke({ width: 1.5, color, alpha: 0.55 });
            }
          }
          break;

        case 'blocking': {
          const m = cs * 0.18;
          g.moveTo(px + m, py + m).lineTo(px + cs - m, py + cs - m)
           .stroke({ width: 2.5, color, alpha: 0.75 });
          g.moveTo(px + cs - m, py + m).lineTo(px + m, py + cs - m)
           .stroke({ width: 2.5, color, alpha: 0.75 });
          break;
        }

        case 'hindering': {
          const rowCount = 3;
          for (let r = 1; r <= rowCount; r++) {
            const ry = py + (cs * r) / (rowCount + 1);
            let firstPt = true;
            for (let sx = 0; sx <= cs; sx += 3) {
              const sy = ry + Math.sin((sx / cs) * Math.PI * 2.5) * 3;
              if (firstPt) { g.moveTo(px + sx, sy); firstPt = false; }
              else g.lineTo(px + sx, sy);
            }
            g.stroke({ width: 1.5, color, alpha: 0.5 });
          }
          break;
        }

        case 'challenging': {
          const half = cs * 0.28;
          const dcx = px + cs / 2;
          const dcy = py + cs / 2;
          g.moveTo(dcx, dcy - half)
           .lineTo(dcx + half, dcy)
           .lineTo(dcx, dcy + half)
           .lineTo(dcx - half, dcy)
           .closePath()
           .stroke({ width: 2, color, alpha: 0.65 });
          break;
        }

        case 'cover': {
          // Crenellation: a low-wall silhouette along the cell bottom
          const bh = cs * 0.22;
          g.moveTo(px + cs * 0.1, py + cs - 4)
           .lineTo(px + cs * 0.1, py + cs - 4 - bh)
           .lineTo(px + cs * 0.3, py + cs - 4 - bh)
           .lineTo(px + cs * 0.3, py + cs - 4 - bh * 0.4)
           .lineTo(px + cs * 0.55, py + cs - 4 - bh * 0.4)
           .lineTo(px + cs * 0.55, py + cs - 4 - bh)
           .lineTo(px + cs * 0.78, py + cs - 4 - bh)
           .lineTo(px + cs * 0.78, py + cs - 4)
           .stroke({ width: 2, color, alpha: 0.7 });
          break;
        }

        case 'concealment': {
          // Drifting haze: three offset dashes
          for (let r = 0; r < 3; r++) {
            const ry = py + cs * (0.3 + r * 0.2);
            g.moveTo(px + cs * (0.15 + r * 0.08), ry)
             .lineTo(px + cs * (0.55 + r * 0.08), ry)
             .stroke({ width: 2.5, color, alpha: 0.45 });
          }
          break;
        }

        case 'squeeze': {
          // A narrowing crack: two jaws pinching toward the middle —
          // reads as "tight passage" at a glance (Map Diagonals ticket).
          const inset = cs * 0.14;
          g.moveTo(px + inset, py + inset)
           .lineTo(px + cs * 0.42, py + cs * 0.5)
           .lineTo(px + inset, py + cs - inset)
           .stroke({ width: 2.5, color, alpha: 0.75 });
          g.moveTo(px + cs - inset, py + inset)
           .lineTo(px + cs * 0.58, py + cs * 0.5)
           .lineTo(px + cs - inset, py + cs - inset)
           .stroke({ width: 2.5, color, alpha: 0.75 });
          break;
        }
      }

      // Small corner indicator dot
      g.circle(px + 4, py + 4, 3).fill({ color, alpha: 0.9 });

      this.effectLayer.addChild(g);
      this.terrainMarkerGraphicsMap.set(`tm:${marker.cell}`, g);
    }
  }

  // ── Elevation overlay ─────────────────────────────────────────────────────

  private elevationContainers = new Map<string, Container>();

  /** Per-cell elevation badges ("x,y" → height in squares). Authored
   *  terrain info: a corner chip with the height, tinted by band. */
  rebuildElevations(elevations: Record<string, number>): void {
    for (const c of this.elevationContainers.values()) {
      this.effectLayer.removeChild(c);
      c.destroy({ children: true });
    }
    this.elevationContainers.clear();
    const cs = this.cellSize;
    for (const [cell, height] of Object.entries(elevations)) {
      if (!height) continue;
      const [cx, cy] = cell.split(',').map(Number);
      const px = cx * cs, py = cy * cs;
      const container = new Container();
      container.label = `elev:${cell}`;
      const color = height >= 4 ? 0xd08a3c : height >= 2 ? 0xb9a44c : 0x8fa65a;
      const g = new Graphics();
      g.rect(px + 1, py + 1, cs - 2, cs - 2).stroke({ width: 1.5, color, alpha: 0.5 });
      g.roundRect(px + cs - 22, py + 2, 20, 14, 3).fill({ color, alpha: 0.85 });
      container.addChild(g);
      const text = new Text({
        text: `${height}`,
        style: { fontSize: 10, fill: 0x111111, fontWeight: 'bold' },
      });
      text.position.set(px + cs - 22 + (height >= 10 ? 4 : 7), py + 3);
      container.addChild(text);
      this.effectLayer.addChild(container);
      this.elevationContainers.set(cell, container);
    }
  }

  // ── Token rendering ───────────────────────────────────────────────────────

  /**
   * Rebuild all token visuals on the tokenLayer.
   * Async because token images may need loading.
   */
  private tokenRebuildGen = 0;
  private playerHiddenTokenIds = new Set<string>();
  /**
   * The signed-in viewer, so a hidden token's OWN player keeps seeing it.
   * A DM hiding a PLAYER's character (0.8.315) means "the rest of the table
   * doesn't see it" — taking the token away from the person running it
   * leaves them with no piece on the board. Null in the map editor and in
   * solo play, where there is nobody to hide from.
   */
  private viewerUid: string | null = null;

  setViewerUid(uid: string | null): void { this.viewerUid = uid; }

  /**
   * 0.8.349 (C-PERM): the characters the DM has hidden from the players (campaign.hiddenCharacterIds). Their tokens
   * are concealed exactly like a hidden token — a hidden character's token on the map was still a reveal. Empty in the
   * map editor and in a delve.
   */
  private hiddenCharacterIds: ReadonlySet<string> = new Set();
  setHiddenCharacterIds(ids: ReadonlySet<string>): void { this.hiddenCharacterIds = new Set(ids); }

  /** Hidden FROM THIS VIEWER: hidden (the token, or its character), not the DM view, not their own token. */
  private hiddenFromViewer(token: MapToken, isDMView: boolean): boolean {
    return tokenConcealedFromViewer(token, { isDMView, viewerUid: this.viewerUid, hiddenCharacterIds: this.hiddenCharacterIds });
  }

  /** 0.8.363 (NehLY8Ak): each token sprite's `tokenDrawKey` as it was built — a rebuild keeps a sprite whose key holds. */
  private tokenDrawKeys = new Map<string, string>();
  /** Sprites built and kept since the engine started (the probe's measure of what one move tears down). */
  readonly tokenRenderStats = { rebuilds: 0, built: 0, kept: 0 };

  /** What the viewer's settings make of every token sprite: a change here builds them all again. */
  private tokenDrawContext(isDMView: boolean): string {
    return JSON.stringify([this.cellSize, isDMView, this.viewerUid, this.playerViewPolicy, this.nameplateStyle]);
  }

  /** 0.8.363 (NehLY8Ak): one decoded picture per token art URL, shared by every sprite that shows it and kept across
   *  rebuilds (the art used to be fetched, decoded and uploaded again on every change to any token). A load that fails
   *  is forgotten, so the next build of that token tries again. */
  private tokenTextures = new Map<string, Promise<Texture>>();
  private tokenTexture(url: string): Promise<Texture> {
    const cached = this.tokenTextures.get(url);
    if (cached) return cached;
    const load: Promise<Texture> = url.startsWith('data:') || url.startsWith('http')
      ? this.decodeImageTexture(url, 2, MapEditorEngine.TOKEN_IMAGE_TIMEOUT_MS)
      : withTimeout(Assets.load(url), MapEditorEngine.TOKEN_IMAGE_TIMEOUT_MS);
    this.tokenTextures.set(url, load);
    load.catch(() => { if (this.tokenTextures.get(url) === load) this.tokenTextures.delete(url); });
    return load;
  }

  async rebuildTokens(tokenList: MapToken[], isDMView = false): Promise<void> {
    // Token snapshots can arrive before init() finishes (player joining a
    // busy session) — tokenLayer is still undefined then and the sweep
    // below crashed the page (multiplayer smoke, 2026-08-03). The post-init
    // rebuild covers these tokens.
    if (!this.tokenLayer) return;
    // Generation guard — same interleave bug rebuildObjects fixed: this
    // suspends at buildTokenContainer (image loads), and cell-by-cell
    // token DRAGGING fires overlapping rebuilds. A superseded run adding
    // containers after a newer run cleared the layer orphans them — the
    // "ghost token left at its original position" (tracker
    // yPgjFguFKX9Npk1lpCvj: status bar said 1 token, canvas showed 2).
    const gen = ++this.tokenRebuildGen;

    // Roll20's ambush idiom stacks a hidden GM copy on a visible token with
    // the same name — both nameplates rendered overlapping for the DM (r20
    // QA sweep). The hidden twin keeps its dimmed art but drops its plate.
    const visiblePlates = new Set(
      tokenList.filter(t => !t.hidden).map(t => `${t.name}|${t.x}|${t.y}`),
    );

    // 0.8.363 (NehLY8Ak: "every token on the screen flickers when I move my token"): this used to destroy every
    // token's sprite FIRST and then wait for every token's art to load again before adding any back — so each change to
    // any token (each cell of a drag, a hit point, a condition, a remote move) left the whole layer empty for a frame or
    // more, longer on a phone. Now a sprite whose picture is unchanged is kept and only moved (`tokenDrawKey` says what
    // its picture is made of), the ones that changed are built off-screen, and the old ones stay drawn until the new ones
    // replace them in one step. Token art is decoded once per picture (`tokenTexture`), not on every rebuild.
    const context = this.tokenDrawContext(isDMView);
    const keyed = tokenList.map(token => {
      const suppressPlate = token.hidden && visiblePlates.has(`${token.name}|${token.x}|${token.y}`);
      const key = tokenDrawKey(context, {
        suppressPlate,
        selected: this.vttSelectedTokenIds.has(token.id),
        flanked: this.flankedTokenIds.has(token.id),
        concealed: isTokenConcealed(token, this.hiddenCharacterIds),
        hiddenFromViewer: this.hiddenFromViewer(token, isDMView),
      }, token);
      return { id: token.id, token, key, suppressPlate };
    });
    const kept = new Set(planTokenRebuild(keyed, this.tokenDrawKeys).keep);
    const plans = keyed.map(k => {
      const existing = this.tokenContainers.get(k.id);
      return { ...k, keep: kept.has(k.id) && existing && !existing.destroyed ? existing : null };
    });

    // 0.8.351 (T-TOUCH, 85114FjKwyEp3VtD4ouQ): every token's art loads at once, and each load gives up after
    // `TOKEN_IMAGE_TIMEOUT_MS` (a circle stands in). The loads used to run one after another with no time limit, so one
    // image that never answered (a phone's stalled request) left every LATER token in the list undrawn and untappable,
    // with the hero first and the monsters after him.
    const toBuild = plans.filter(p => !p.keep);
    const built = toBuild.length === 0 ? [] : await Promise.all(toBuild.map(p => this.buildTokenContainer(p.token, isDMView, p.suppressPlate)));
    if (gen !== this.tokenRebuildGen || !this.tokenLayer) { for (const c of built) c.destroy({ children: true }); return; }
    this.tokenRenderStats.built += built.length;
    this.tokenRenderStats.kept += plans.length - toBuild.length;
    this.tokenRenderStats.rebuilds++;

    this.playerHiddenTokenIds = new Set(
      tokenList.filter(token => this.hiddenFromViewer(token, isDMView)).map(token => token.id),
    );

    // Snapshot previous base rects BEFORE updating them: a token whose
    // cell changed since the last rebuild gets a movement lerp from its
    // old spot (remote syncs + programmatic moves feel like movement, not
    // teleportation). Local drags call suppressNextMoveFx() on commit —
    // the user already watched that motion happen under their pointer.
    const prevRects = new Map(this.tokenBaseRects);

    // The swap, in one step (nothing renders between these lines): the new sprites take their places in the list's
    // order, the replaced and the removed ones go.
    const nextContainers = new Map<string, Container>();
    const nextKeys = new Map<string, string>();
    let bi = 0;
    for (const p of plans) {
      const container = p.keep ?? built[bi++];
      if (p.keep) {
        // A kept sprite: back to its plain shape (the stack's scale and the plate's place are worked out again below),
        // and moved when its square changed (left alone otherwise — a shake or a glide in flight owns its position).
        container.scale.set(1);
        container.pivot.set(0, 0);
        const plate = container.getChildByLabel?.('nameplate') as Text | null;
        if (plate) plate.position.set(CREATURE_SIZE_CELLS[p.token.size] * this.cellSize / 2, -2);
        const prev = prevRects.get(p.token.id);
        if (!prev || prev.x !== p.token.x * this.cellSize || prev.y !== p.token.y * this.cellSize) {
          container.position.set(p.token.x * this.cellSize, p.token.y * this.cellSize);
        }
      }
      // Out of the party's sight from its first frame (BleMi2ZlES5rzj0Q31wF: "the character icons flicker
      // … causing me to see where the enemies are").
      if (!this.tokenSeenForToken(p.token)) container.visible = false;
      nextContainers.set(p.token.id, container);
      nextKeys.set(p.token.id, p.key);
    }
    const nextSet = new Set(nextContainers.values());
    // Sweep everything else on the layer: replaced and removed sprites, and orphans stranded by pre-guard interleaves.
    for (const child of [...this.tokenLayer.children]) {
      if (nextSet.has(child as Container)) continue;
      this.tokenLayer.removeChild(child);
      child.destroy({ children: true });
    }
    // 0.8.369 (QkxNlS1V): back to front by `tokenDrawOrder` (a flier over what it flies above, the smaller over the
    // larger, the living over the fallen) — every rebuild, so a height that changes in play, here or at another seat,
    // re-stacks the layer. It used to be the token list's own order.
    let index = 0;
    const placed = new Set<Container>();
    for (const token of tokenDrawOrder(tokenList)) {
      const container = nextContainers.get(token.id);
      if (!container || placed.has(container)) continue;
      placed.add(container);
      if (this.tokenLayer.children[index] !== container) this.tokenLayer.addChildAt(container, index);
      index++;
    }
    this.tokenContainers = nextContainers;
    this.tokenDrawKeys = nextKeys;

    // 0.8.353 (T-STACK, V7japyTXATsjT8aTcaEB): creatures on the same space (a swarm over a dying hero) are drawn
    // side by side at a smaller scale, so each can be seen — and told apart for the tap that cycles them. Only tokens this
    // viewer is shown count (a hidden one never shrinks the token it hides under), and a corpse never shrinks the living.
    this.stackSlotById = stackSlots(tokenList,
      t => !this.hiddenFromViewer(t, isDMView) && !(!t.isPlayerControlled && !!t.maxHp && t.currentHp != null && t.currentHp <= 0),
      this.cellSize);
    for (const [id, slot] of this.stackSlotById) {
      const c = this.tokenContainers.get(id);
      if (c) this.applyStackSlot(c, slot);
    }

    // Base rects reflect the NEW truth; stale ids drop out.
    this.tokenBaseRects.clear();
    for (const token of tokenList) {
      this.tokenBaseRects.set(token.id, {
        x: token.x * this.cellSize,
        y: token.y * this.cellSize,
        size: CREATURE_SIZE_CELLS[token.size] * this.cellSize,
      });
    }
    // Freshly built sprites must respect the current LoS fog immediately —
    // without this, every rebuild flashed the whole map's tokens until the
    // next fog update.
    this.applyTokenLosVisibility();
    for (const token of tokenList) {
      const prev = prevRects.get(token.id);
      const now = this.tokenBaseRects.get(token.id)!;
      if (!prev) continue;
      if (prev.x === now.x && prev.y === now.y) continue;
      if (this.fxSuppressedMoves.delete(token.id)) continue;
      this.fx?.moveLerp(token.id, { x: prev.x, y: prev.y }, { x: now.x, y: now.y });
    }

    // Nameplate collision pass: adjacent tokens' plates ran together
    // ("Briar Troll 4Hill Giant" — seen again in the scale
    // playtest). Plates avoid BOTH other plates and token bodies: try
    // the base line, then one/two lines higher, then below the token —
    // first clear spot wins, worst case stays put.
    const cs2 = this.cellSize;
    // 0.8.367 fix round: a line is as tall as the names drawn (it was a fixed 15 px, under a name's own height).
    const LINE = plateLine(tokenList.map(t => (this.tokenContainers.get(t.id)?.getChildByLabel?.('nameplate') as Text | null)?.height ?? 0));
    type Rect = { x1: number; x2: number; y1: number; y2: number };
    const bodies: Rect[] = tokenList.map(t => {
      const s = CREATURE_SIZE_CELLS[t.size] * cs2;
      return { x1: t.x * cs2, x2: t.x * cs2 + s, y1: t.y * cs2, y2: t.y * cs2 + s };
    });
    const plates: Rect[] = [];
    const zoneLabels = [...this.overlayLabelRects.values()];
    // 0.8.357 (P1): the places and the choice are in nameplateLayout.ts — the token's two sides as well as the lines
    // above and below it, and the least-covering place when none is clear (it had stayed put, one name over another).
    for (const token of tokenList) {
      const container = this.tokenContainers.get(token.id);
      const plate = container?.getChildByLabel?.('nameplate') as Text | null;
      if (!container || !plate) continue;
      const w = plate.width;
      const fpPx = CREATURE_SIZE_CELLS[token.size] * cs2;
      const left = token.x * cs2;
      const top = token.y * cs2;
      const spots = plateSpots({ left, top, size: fpPx }, w, LINE);
      const chosen = choosePlateSpot(spots, w, LINE, bodies.concat(plates, zoneLabels));
      if (chosen !== spots[0]) plate.position.set(chosen.cx - left, chosen.bottom - top);
      plates.push(plateRect(chosen, w, LINE));
    }
  }

  /** 0.8.353 (T-STACK): the stacked tokens' places (`stackSlots`), from the last full rebuild. */
  private stackSlotById = new Map<string, StackSlot>();

  /** Draw a stacked token at its slot: scaled about its own corner, shifted inside its space. The container's POSITION
   *  stays the square's corner (the fx lerp and shake set it), so the shift lives in the pivot. */
  private applyStackSlot(container: Container, slot: StackSlot): void {
    container.scale.set(slot.scale);
    container.pivot.set(-slot.dx / slot.scale, -slot.dy / slot.scale);
  }

  private async buildTokenContainer(token: MapToken, isDMView = false, suppressPlate = false): Promise<Container> {
    const cs = this.cellSize;
    const sizeCells = CREATURE_SIZE_CELLS[token.size];
    const pixelSize = sizeCells * cs;
    const container = new Container();
    container.label = token.id;

    if (token.imageUrl) {
      try {
        // data:/https token art needs the HTMLImageElement decode path —
        // Assets.load picks its parser from a file extension those URLs
        // don't carry, so uploaded/imported token images silently fell
        // back to plain circles (a user's "token artifacting").
        const texture = await this.tokenTexture(token.imageUrl);
        if (texture.destroyed) throw new Error('token art was released');
        const sprite = new Sprite(texture);
        sprite.width = pixelSize;
        sprite.height = pixelSize;
        // S9 (C10, 8gANn6Jm): the art is clipped to a disc INSIDE its footprint — a square sprite's corners
        // and a round token's rim used to sit on the wall drawn along the grid line, and a Large creature in
        // a corner read as standing in the wall.
        const inset = Math.max(1.5, cs * 0.04);
        const clip = new Graphics();
        clip.circle(pixelSize / 2, pixelSize / 2, pixelSize / 2 - inset).fill({ color: 0xffffff });
        sprite.mask = clip;
        container.addChild(clip, sprite);
      } catch {
        this.addFallbackCircle(container, token, pixelSize);
      }
    } else {
      this.addFallbackCircle(container, token, pixelSize);
    }

    // HP bar — players only see monster HP when the campaign allows it
    // (their own/party tokens always show; bloodied still telegraphs via
    // the condition icon path).
    const hideMonsterHp = !isDMView && !token.isPlayerControlled && !this.playerViewPolicy.showMonsterHp;
    // 0.8.353 (V-PERM-C, decision 8): another player's hero shows its state, not its numbers — no exact bar unless the
    // campaign shows party HP; a pip says bloodied (red), down (dark) or not (green), as a tabletop would.
    const pol = this.playerViewPolicy;
    const hideHeroHp = !isDMView && !!token.isPlayerControlled && pol.hideOtherHeroHp
      && token.ownerId !== pol.viewerUid && !(token.characterId && pol.viewerCharacterIds.includes(token.characterId));
    if (hideHeroHp && token.maxHp && token.maxHp > 0 && token.currentHp != null) {
      const down = token.currentHp <= 0;
      const pipColor = down ? 0x3a0d0d : token.currentHp <= Math.floor(token.maxHp / 2) ? 0xcc2222 : 0x2ecc71;
      const r = Math.max(3.5, cs * 0.09);
      const pip = new Graphics();
      pip.circle(pixelSize - r - 3, r + 3, r)
        .fill({ color: pipColor })
        .stroke({ color: down ? 0xcc2222 : 0x000000, width: 1.5, alpha: 0.8 });
      container.addChild(pip);
    }
    // Wound pip: when the exact bar is policy-hidden, a three-state
    // dot still tells the table their attacks are landing — green fresh,
    // yellow wounded, red bloodied. RAW-friendly: state, not numbers.
    if (hideMonsterHp && this.playerViewPolicy.woundPips
        && token.maxHp && token.maxHp > 0 && token.currentHp != null && token.currentHp > 0) {
      const ratio = token.currentHp / token.maxHp;
      const pipColor = ratio <= 0.5 ? 0xcc2222 : ratio < 1 ? 0xe8b93e : 0x2ecc71;
      const r = Math.max(3.5, cs * 0.09);
      const pip = new Graphics();
      pip.circle(pixelSize - r - 3, r + 3, r)
        .fill({ color: pipColor })
        .stroke({ color: 0x000000, width: 1.5, alpha: 0.7 });
      container.addChild(pip);
    }
    if (token.maxHp && token.maxHp > 0 && !hideMonsterHp && !hideHeroHp) {
      const barW = pixelSize - 4;
      const barH = Math.max(3, cs * 0.06);
      // 0.8.363 (liqqmrZq): temporary hit points are a blue segment right after the hit points
      // (utils/hpBarSegments — the same rule as the status strip's bar). Drawn only inside this bar, so only those who
      // see this creature's exact hit points see them.
      const seg = hpBarSegments(token.currentHp, token.maxHp, token.tempHp);
      const ratio = seg.ratio;
      const barY = pixelSize - barH - 2;

      const bg = new Graphics();
      bg.rect(2, barY, barW, barH).fill({ color: 0x000000, alpha: 0.55 });
      container.addChild(bg);

      let barColor = 0x27ae60;
      if (ratio <= 0.25) barColor = 0xc0392b;
      else if (ratio <= 0.5) barColor = 0xe74c3c;
      else if (ratio <= 0.75) barColor = 0xf39c12;

      const fill = new Graphics();
      fill.rect(2, barY, barW * seg.hp, barH).fill({ color: barColor });
      container.addChild(fill);
      if (seg.temp > 0) {
        const tx = 2 + barW * seg.hp;
        const tw = Math.max(3, barW * seg.temp);
        const temp = new Graphics();
        // 0.8.365 (NnqkYsRn): no outline — the hit points and the temporary hit points read as one bar.
        const sx = Math.min(tx, 2 + barW - tw);
        temp.rect(sx, barY, tw, barH).fill({ color: TEMP_HP_COLOR });
        // 0.8.366 (NnqkYsRn): a dark divider at the join — the two read apart without telling green from blue.
        temp.rect(sx, barY, Math.max(1.5, barH * 0.35), barH).fill({ color: 0x000000, alpha: 0.85 });
        temp.label = 'temp-hp';
        container.addChild(temp);
      }
    }

    // Elevation indicator (typeof guard: tokens created before the field
    // existed have elevation undefined, which !== 0 — rendered a literal
    // "undefined" label on every such token)
    if (typeof token.elevation === 'number' && token.elevation !== 0) {
      const elText = new Text({
        text: token.elevation > 0 ? `+${token.elevation}` : `${token.elevation}`,
        style: { fontFamily: 'Arial', fontSize: 10, fill: 0x00bfff,
                 stroke: textStroke(0x000000, 2) },
      });
      elText.anchor.set(0, 0);
      elText.position.set(2, 2);
      container.addChild(elText);
    }

    // Altitude (delves, 0.8.317): squares this creature is up in the air — flying, hovering, levitating. Reach and
    // distance count it, so the board says it: "↑2", under the ground-elevation label when both show.
    const altitude = tokenAltitudeLabel(token.altitude);
    if (altitude) {
      const upText = new Text({
        text: altitude,
        style: { fontFamily: 'Arial', fontSize: 11, fontWeight: 'bold', fill: 0x9fe3ff,
                 stroke: textStroke(0x000000, 3) },
      });
      upText.anchor.set(0, 0);
      upText.position.set(2, typeof token.elevation === 'number' && token.elevation !== 0 ? 14 : 2);
      container.addChild(upText);
    }

    // Size label for Large+
    if (sizeCells > 1) {
      const sLabel = new Text({
        text: `${sizeCells}×${sizeCells}`,
        style: { fontFamily: 'Arial', fontSize: 9, fill: 0xffffff,
                 stroke: textStroke(0x000000, 2) },
      });
      sLabel.anchor.set(1, 1);
      sLabel.position.set(pixelSize - 2, pixelSize - 2);
      container.addChild(sLabel);
    }

    // Condition badges (bottom-left row) — conditions were tracked but INVISIBLE on the battlefield before 2026-08-03.
    // 0.8.363 (EozU0So1): they were each condition's emoji drawn as text, so every system drew its
    // own font's picture — a colour shield on a phone, a faint one-colour outline on Windows Chrome and Firefox (the
    // glyph in text style, in the default black), next to nothing on a dark map. Each is now a pill drawn here: the
    // condition's colour, a dark rim and a light edge (it reads on a pale map and a dark one), its one or two letters in
    // bold white (utils/conditionTiming badgeCode) — the same picture on every system. As many as fit the token's width,
    // then "+N"; the mouse resting on the token (a tap on a phone) names them all with how long each lasts.
    this.drawConditionBadges(container, token, pixelSize, cs);

    // Bloodied ring — automatic at half HP, Monster Vault style.
    // Reads HP directly so it needs no condition bookkeeping; the dying
    // (0 hp) state keeps its own treatment.
    const bloodyMax = token.maxHp ?? 0;
    if (bloodyMax > 0 && token.currentHp != null && token.currentHp > 0
        && token.currentHp <= Math.floor(bloodyMax / 2)) {
      const ring = new Graphics();
      ring.rect(4, 4, pixelSize - 8, pixelSize - 8)
        .stroke({ color: 0xcc2222, width: 2.5, alpha: 0.9 });
      container.addChild(ring);
      // Juice pack: the wound reads on the art too — a soft red cast on
      // the portrait (fallback circles keep their allegiance color).
      const art = container.children[0];
      if (art instanceof Sprite) art.tint = 0xffb4a8;
    }
    // Down at 0 HP: gray out the token and cross it out — the tracker
    // said DEFEATED but the map token looked untouched (grand soak).
    // Grayscale (juice pack) reads at a glance even zoomed way out.
    if (bloodyMax > 0 && token.currentHp != null && token.currentHp <= 0
        && !token.isPlayerControlled) {
      container.alpha = Math.min(container.alpha, 0.55);
      // Filter the ART child only — a container-level filter would gray
      // out the red X drawn below too.
      const art = container.children[0];
      if (art) {
        const desat = new ColorMatrixFilter();
        desat.desaturate();
        art.filters = [desat];
      }
      const x = new Graphics();
      x.moveTo(pixelSize * 0.2, pixelSize * 0.2).lineTo(pixelSize * 0.8, pixelSize * 0.8)
        .stroke({ color: 0xdd3333, width: 3, alpha: 0.9 });
      x.moveTo(pixelSize * 0.8, pixelSize * 0.2).lineTo(pixelSize * 0.2, pixelSize * 0.8)
        .stroke({ color: 0xdd3333, width: 3, alpha: 0.9 });
      container.addChild(x);
    }

    // Defender mark badge (zones/auras phase 2): the mark is tracked on
    // the token but was invisible on the battlefield — a flag glyph at
    // the top-right corner reads at a glance.
    if (token.markedBy) {
      const mk = new Text({
        text: '⚑',
        style: { fontSize: Math.max(11, cs * 0.26), fill: 0xff8844,
                 stroke: textStroke(0x000000, 2) },
      });
      mk.anchor.set(1, 0);
      mk.position.set(pixelSize - 2, 1);
      container.addChild(mk);
    }

    // Flanking badge: this token is currently FLANKED (set fed by the VTT's
    // side-aware flanking detection each encounter tick). Gold chip,
    // top-right, left of the mark flag when both show.
    // 0.8.344 (SsOeLwRvZhOICiNhVotn #6): the chip read "CA", as if
    // every attacker had combat advantage against the token. Flanking gives
    // it only to the two flankers' melee attacks (a ranged attacker needs
    // Distant Advantage, which the delve reads from the feat), so it says
    // what it is: flanked.
    if (this.flankedTokenIds.has(token.id)) {
      const chipH = Math.max(11, cs * 0.2);
      const caText = new Text({
        text: 'FLANKED',
        style: { fontFamily: 'Arial', fontSize: chipH * 0.62, fontWeight: 'bold', fill: 0x1a1a1a },
      });
      const chipW = Math.min(pixelSize - 4, caText.width + chipH * 0.5);
      // 0.8.366 (UGtxEUIl): centred over the flanked token's own art. In the top-right corner it sat on the
      // seam with the next token east — at a user's table a hobgoblin flanked by Halvard and Wharton wore its chip against
      // Wharton's portrait, and read as "Wharton is flanked". (Beside a mark flag it keeps clear of the flag.)
      const chipX = token.markedBy
        ? Math.max(2, pixelSize - 2 - chipW - cs * 0.24)
        : Math.max(2, (pixelSize - chipW) / 2);
      const chip = new Graphics();
      chip.roundRect(chipX, 2, chipW, chipH, 3).fill({ color: 0xffd34d, alpha: 0.92 });
      container.addChild(chip);
      caText.anchor.set(0.5, 0.5);
      caText.position.set(chipX + chipW / 2, 2 + chipH / 2);
      container.addChild(caText);
    }

    // Multi-select ring (DM group effects)
    if (this.vttSelectedTokenIds.has(token.id)) {
      const ring = new Graphics();
      ring.rect(1.5, 1.5, pixelSize - 3, pixelSize - 3)
        .stroke({ color: 0xffcc44, width: 3 });
      container.addChild(ring);
    }

    // Floating nameplate above the token (VTT QoL, the maintainer 2026-08-03).
    // Rides the token CONTAINER, so the hidden-token rule below covers it:
    // players who can't see a token can't see its name either, while the
    // DM (dimmed container) still can. Style is session-synced DM config.
    if (this.nameplateStyle.show && token.name && !suppressPlate) {
      const plate = new Text({
        text: token.name,
        style: {
          fontFamily: 'Arial', fontSize: Math.max(9, cs * 0.22),
          fill: this.nameplateStyle.color,
          stroke: textStroke(0x000000, 2),
        },
      });
      plate.label = 'nameplate';
      plate.anchor.set(0.5, 1);
      plate.position.set(pixelSize / 2, -2);
      plate.alpha = 0.92;
      container.addChild(plate);
    }

    // Hidden tokens: the DM — and the token's own player — see them dimmed;
    // everybody else doesn't see them at all (nameplate included, it lives
    // in this container).
    if (isTokenConcealed(token, this.hiddenCharacterIds)) {
      if (!this.hiddenFromViewer(token, isDMView)) {
        container.alpha = 0.4;
      } else {
        container.visible = false;
      }
    }

    container.position.set(token.x * cs, token.y * cs);
    return container;
  }

  /** Session-synced nameplate config (show + DM-chosen color). */
  private nameplateStyle: { show: boolean; color: number } = { show: true, color: 0xffd88a };

  /** Campaign-settings enforcement for PLAYER views (DM views ignore it):
   *  mask monster names as "???" and hide monster HP bars. */
  private playerViewPolicy = {
    maskMonsterNames: false, showMonsterHp: true, woundPips: false,
    // 0.8.353 (V-PERM-C, decision 8): hide other players' heroes' exact HP bars; the viewer's own heroes keep theirs.
    hideOtherHeroHp: false, viewerUid: null as string | null, viewerCharacterIds: [] as string[],
  };

  setPlayerViewPolicy(policy: {
    maskMonsterNames?: boolean; showMonsterHp?: boolean; woundPips?: boolean;
    hideOtherHeroHp?: boolean; viewerUid?: string | null; viewerCharacterIds?: readonly string[];
  }): void {
    if (typeof policy.maskMonsterNames === 'boolean') this.playerViewPolicy.maskMonsterNames = policy.maskMonsterNames;
    if (typeof policy.showMonsterHp === 'boolean') this.playerViewPolicy.showMonsterHp = policy.showMonsterHp;
    if (typeof policy.woundPips === 'boolean') this.playerViewPolicy.woundPips = policy.woundPips;
    if (typeof policy.hideOtherHeroHp === 'boolean') this.playerViewPolicy.hideOtherHeroHp = policy.hideOtherHeroHp;
    if (policy.viewerUid !== undefined) this.playerViewPolicy.viewerUid = policy.viewerUid;
    if (policy.viewerCharacterIds) this.playerViewPolicy.viewerCharacterIds = [...policy.viewerCharacterIds];
  }

  /** Tokens the DM has multi-selected for group effects (gold ring). */
  private vttSelectedTokenIds = new Set<string>();

  setVttSelectedTokens(ids: Iterable<string>): void {
    this.vttSelectedTokenIds = new Set(ids);
  }

  /** Tokens currently flanked (side-aware detection in the VTT) — they
   *  wear the gold CA chip. Returns true when membership actually
   *  changed so the caller knows a token rebuild is warranted. */
  private flankedTokenIds = new Set<string>();

  setFlankedTokens(ids: Iterable<string>): boolean {
    const next = new Set(ids);
    if (next.size === this.flankedTokenIds.size
        && [...next].every(id => this.flankedTokenIds.has(id))) return false;
    this.flankedTokenIds = next;
    return true;
  }

  setNameplateStyle(style: { show?: boolean; color?: string | null }): void {
    if (typeof style.show === 'boolean') this.nameplateStyle.show = style.show;
    if (style.color) {
      const parsed = parseInt(style.color.replace('#', ''), 16);
      if (!Number.isNaN(parsed)) this.nameplateStyle.color = parsed;
    }
  }

  /** 0.8.363 (lane C): a token's condition pills — see the call in the token build. The mark laid through the mark fields
   *  keeps its flag. 0.8.365 (jPz2xiJH): Bloodied is a pill again, first, on every seat (`tokenBadgeEntries`) —
   *  left to the red ring alone it vanished on a red token. */
  private drawConditionBadges(container: Container, token: MapToken, pixelSize: number, cs: number): void {
    const entries = tokenBadgeEntries(token);
    if (entries.length === 0) return;
    const h = Math.max(12, Math.round(cs * 0.3));
    const fontSize = Math.max(8, Math.round(h * 0.64));
    const gap = Math.max(2, Math.round(h * 0.15));
    // The row may overhang the token a little on each side (a 1-square token holds two or three codes, not one).
    const maxW = pixelSize - 4 + Math.round(cs * 0.4);
    const barClear = (token.maxHp ?? 0) > 0 ? Math.max(3, cs * 0.06) + 3 : 2;
    const y = pixelSize - barClear - h;
    const makeText = (text: string): Text => new Text({
      text,
      style: { fontFamily: 'Arial, Helvetica, sans-serif', fontSize, fontWeight: 'bold', fill: 0xffffff,
               stroke: textStroke(0x000000, Math.max(1.5, fontSize * 0.18)) },
    });
    const pill = (x: number, w: number, color: number): void => {
      const g = new Graphics();
      g.roundRect(x - 1, y - 1, w + 2, h + 2, (h + 2) / 2).fill({ color: 0x000000, alpha: 0.85 });
      g.roundRect(x, y, w, h, h / 2).fill({ color }).stroke({ color: 0xffffff, width: 1, alpha: 0.75 });
      container.addChild(g);
    };
    // Lay out as many as fit, keeping room for a "+N" pill when some do not.
    const texts = entries.map(c => makeText(badgeCode(c)));
    const widths = texts.map(t => Math.max(h, Math.ceil(t.width + h * 0.4)));
    const moreText = makeText(`+${entries.length}`);
    const moreW = Math.max(h, Math.ceil(moreText.width + h * 0.4));
    let shown = 0;
    let used = 0;
    for (let i = 0; i < entries.length; i++) {
      const next = used + (shown ? gap : 0) + widths[i];
      const restNeedsMore = i < entries.length - 1;
      const room = restNeedsMore ? maxW - moreW - gap : maxW;
      if (next > room && !(i === entries.length - 1 && next <= maxW)) break;
      used = next;
      shown++;
    }
    // At least one code is always named; the rest go to "+N".
    if (shown === 0) { shown = 1; used = widths[0]; }
    const moreFinalW = shown < entries.length
      ? (() => { moreText.text = `+${entries.length - shown}`; return Math.max(h, Math.ceil(moreText.width + h * 0.4)); })()
      : 0;
    const total = used + (moreFinalW ? gap + moreFinalW : 0);
    let x = Math.round((pixelSize - total) / 2);
    for (let i = 0; i < shown; i++) {
      pill(x, widths[i], parseInt(badgeColor(entries[i].conditionId).slice(1), 16) || 0x7a5fa8);
      texts[i].anchor.set(0.5, 0.5);
      texts[i].position.set(x + widths[i] / 2, y + h / 2);
      container.addChild(texts[i]);
      x += widths[i] + gap;
    }
    for (let i = shown; i < texts.length; i++) texts[i].destroy();
    if (shown < entries.length) {
      const w = moreFinalW;
      pill(x, w, 0x2b2d36);
      moreText.anchor.set(0.5, 0.5);
      moreText.position.set(x + w / 2, y + h / 2);
      container.addChild(moreText);
    } else moreText.destroy();
  }

  private addFallbackCircle(container: Container, token: MapToken, pixelSize: number): void {
    const g = new Graphics();
    g.circle(pixelSize / 2, pixelSize / 2, pixelSize / 2 - 2)
     .fill({ color: token.color })
     .stroke({ color: 0x000000, width: 2 });
    container.addChild(g);

    const initText = new Text({
      text: token.initials || token.name.slice(0, 2).toUpperCase(),
      style: {
        fontFamily: 'Arial',
        fontSize: Math.max(10, pixelSize * 0.35),
        fill: 0xffffff,
        fontWeight: 'bold',
      },
    });
    initText.anchor.set(0.5, 0.5);
    initText.position.set(pixelSize / 2, pixelSize / 2);
    container.addChild(initText);
  }

  /** Update a single token's container (position, HP, status, etc.). */
  async updateTokenDisplay(token: MapToken): Promise<void> {
    const existing = this.tokenContainers.get(token.id);
    if (existing) {
      this.tokenLayer.removeChild(existing);
      existing.destroy({ children: true });
      this.tokenContainers.delete(token.id);
    }
    const container = await this.buildTokenContainer(token);
    this.tokenLayer.addChild(container);
    this.tokenContainers.set(token.id, container);
    // Built without the viewer's view: the next rebuild draws it again rather than keeping it.
    this.tokenDrawKeys.delete(token.id);
    const prev = this.tokenBaseRects.get(token.id);
    // 0.8.353 (T-STACK): a token redrawn where it stood keeps its stack place; one that moved waits for the next rebuild.
    const slot = this.stackSlotById.get(token.id);
    if (slot && prev && prev.x === token.x * this.cellSize && prev.y === token.y * this.cellSize) this.applyStackSlot(container, slot);
    else this.stackSlotById.delete(token.id);
    const now = {
      x: token.x * this.cellSize,
      y: token.y * this.cellSize,
      size: CREATURE_SIZE_CELLS[token.size] * this.cellSize,
    };
    this.tokenBaseRects.set(token.id, now);
    if (prev && (prev.x !== now.x || prev.y !== now.y)) {
      if (this.fxSuppressedMoves.delete(token.id)) return;
      this.fx?.moveLerp(token.id, { x: prev.x, y: prev.y }, { x: now.x, y: now.y });
    }
  }

  /** The local drag/keyboard-move path calls this on commit so the
   *  following rebuild doesn't replay motion the user just performed. */
  suppressNextMoveFx(tokenId: string): void {
    this.fxSuppressedMoves.add(tokenId);
    // Never let a stale suppression eat a FUTURE remote move.
    setTimeout(() => this.fxSuppressedMoves.delete(tokenId), 1500);
  }

  // ── Fog ──────────────────────────────────────────────────────────────────

  /**
   * Rebuild the fog overlay from current store state.
   * Call whenever fogDirty is true (watched in MapEditorPage).
   */
  updateFog(
    gridWidth: number,
    gridHeight: number,
    fogRevealed: Set<string>,
    exploredCells: Set<string>,
    currentlyVisible: Set<string>,
    fogMode: 'manual' | 'lineOfSight',
    isDMView: boolean,
  ): void {
    this.fogRenderer?.update(
      gridWidth, gridHeight,
      fogRevealed, exploredCells, currentlyVisible,
      fogMode, isDMView,
    );
    // The token layer sits ABOVE fog (visible tokens must show through the
    // clear cells) — so under player-view line-of-sight fog, tokens the
    // party can't see have to be hidden explicitly or they float on the
    // darkness (a user saw a whole room's pack through unexplored fog).
    this.losHideTokens = fogMode === 'lineOfSight' && !isDMView;
    this.losVisibleCells = currentlyVisible;
    this.applyTokenLosVisibility();
  }

  private losHideTokens = false;
  private losVisibleCells: Set<string> = new Set();

  /** Is this token inside the party's current sight? (True whenever LoS
   *  hiding is inactive.) Shared by sprite visibility AND the fx gate —
   *  damage floats/hit flashes for unseen fights leaked through the fog
   *  (the maintainer, week-1 playtest: "a name or damage number here and there"). */
  tokenSeenByLos(id: string): boolean {
    // Explicit hiding wins over fog refreshes, including manual fog and FX.
    if (this.playerHiddenTokenIds.has(id)) return false;
    if (!this.losHideTokens) return true;
    const rect = this.tokenBaseRects.get(id);
    if (!rect) return true;
    const cs = this.cellSize;
    const x0 = Math.round(rect.x / cs);
    const y0 = Math.round(rect.y / cs);
    const span = Math.max(1, Math.round(rect.size / cs));
    for (let dx = 0; dx < span; dx++) {
      for (let dy = 0; dy < span; dy++) {
        if (this.losVisibleCells.has(`${x0 + dx},${y0 + dy}`)) return true;
      }
    }
    return false;
  }

  /** `tokenSeenByLos` read from the token itself, for a sprite being built before its base rect is recorded. */
  private tokenSeenForToken(token: MapToken): boolean {
    if (this.playerHiddenTokenIds.has(token.id)) return false;
    if (!this.losHideTokens) return true;
    const span = Math.max(1, CREATURE_SIZE_CELLS[token.size] ?? 1);
    for (let dx = 0; dx < span; dx++) {
      for (let dy = 0; dy < span; dy++) {
        if (this.losVisibleCells.has(`${token.x + dx},${token.y + dy}`)) return true;
      }
    }
    return false;
  }

  /** Hide token sprites outside the party's current sight when player-view
   *  LoS fog is active; restore them the moment the mode/view changes. */
  private applyTokenLosVisibility(): void {
    for (const [id, container] of this.tokenContainers) {
      container.visible = this.tokenSeenByLos(id);
    }
  }

  // ── Auto-wall preview overlay ───────────────────────────────────────────

  private autoWallPreview: Graphics | null = null;

  /**
   * Render proposed auto-detected walls as yellow dashed lines on the uiLayer.
   * Pass empty array or null to clear.
   */
  showAutoWallPreview(walls: Array<{ x1: number; y1: number; x2: number; y2: number }> | null): void {
    if (this.autoWallPreview) {
      this.uiLayer.removeChild(this.autoWallPreview);
      this.autoWallPreview.destroy();
      this.autoWallPreview = null;
    }
    if (!walls || walls.length === 0) return;

    const g = new Graphics();
    for (const w of walls) {
      // Yellow dashed line
      const dx = w.x2 - w.x1;
      const dy = w.y2 - w.y1;
      const len = Math.sqrt(dx * dx + dy * dy);
      const dashLen = 6;
      const gapLen = 4;
      const steps = Math.ceil(len / (dashLen + gapLen));
      for (let i = 0; i < steps; i++) {
        const t0 = (i * (dashLen + gapLen)) / len;
        const t1 = Math.min(1, (i * (dashLen + gapLen) + dashLen) / len);
        g.moveTo(w.x1 + dx * t0, w.y1 + dy * t0)
         .lineTo(w.x1 + dx * t1, w.y1 + dy * t1)
         .stroke({ width: 2.5, color: 0xffdd00, alpha: 0.85 });
      }
      // Endpoint dots
      g.circle(w.x1, w.y1, 3).fill({ color: 0xffdd00, alpha: 0.9 });
      g.circle(w.x2, w.y2, 3).fill({ color: 0xffdd00, alpha: 0.9 });
    }
    this.autoWallPreview = g;
    this.uiLayer.addChild(g);
  }

  // ── Token drag measurement overlay ──────────────────────────────────────

  private dragMeasureGraphics: Graphics | null = null;
  private dragMeasureText: Text | null = null;

  /**
   * Show a distance measurement from a start cell to end cell.
   * Uses 4e Chebyshev distance. Pass null to clear.
   */
  showDragMeasurement(
    startCell: { x: number; y: number } | null,
    endCell: { x: number; y: number } | null,
    feetPerSquare: number,
  ): void {
    // Clear previous
    if (this.dragMeasureGraphics) {
      this.uiLayer.removeChild(this.dragMeasureGraphics);
      this.dragMeasureGraphics.destroy();
      this.dragMeasureGraphics = null;
    }
    if (this.dragMeasureText) {
      this.uiLayer.removeChild(this.dragMeasureText);
      this.dragMeasureText.destroy();
      this.dragMeasureText = null;
    }

    if (!startCell || !endCell) return;
    if (startCell.x === endCell.x && startCell.y === endCell.y) return;

    const cs = this.cellSize;
    const sx = startCell.x * cs + cs / 2;
    const sy = startCell.y * cs + cs / 2;
    const ex = endCell.x * cs + cs / 2;
    const ey = endCell.y * cs + cs / 2;

    // Chebyshev distance
    const dist = Math.max(Math.abs(endCell.x - startCell.x), Math.abs(endCell.y - startCell.y));
    const feet = dist * feetPerSquare;

    // Dashed line
    const g = new Graphics();
    g.moveTo(sx, sy).lineTo(ex, ey).stroke({ width: 2, color: 0x44aaff, alpha: 0.7 });
    // Start dot
    g.circle(sx, sy, 4).fill({ color: 0x44aaff, alpha: 0.8 });
    this.uiLayer.addChild(g);
    this.dragMeasureGraphics = g;

    // Distance label
    const label = new Text({
      text: `${dist} sq (${feet} ft)`,
      style: { fontSize: 13, fill: 0xffffff, fontWeight: 'bold',
        dropShadow: { color: 0x000000, blur: 3, distance: 1 } },
    });
    label.position.set((sx + ex) / 2 + 8, (sy + ey) / 2 - 10);
    this.uiLayer.addChild(label);
    this.dragMeasureText = label;
  }

  // ── Label / text annotation rendering ────────────────────────────────────

  private labelContainers = new Map<string, Container>();

  /**
   * Rebuild all text labels/annotations from the labels array.
   */
  /** Rebuild trap/hazard overlays. Player views only see hazards and
   *  traps that are sprung or revealed; the DM sees everything (hidden
   *  ones hatched + ☠-marked so it's obvious the table can't). */
  rebuildTraps(traps: import('./types.js').MapTrap[], isDMView = true): void {
    this.trapLayer.removeChildren().forEach(c => c.destroy({ children: true }));
    const cs = this.cellSize;
    for (const trap of traps) {
      const playerVisible = trap.kind === 'hazard' || trap.sprung || trap.revealed;
      if (!isDMView && !playerVisible) continue;

      const g = new Graphics();
      const color = trap.kind === 'hazard' ? 0xe67e22 : 0xd93a2b;
      const px = trap.x * cs, py = trap.y * cs, pw = trap.w * cs, ph = trap.h * cs;
      g.rect(px, py, pw, ph)
        .fill({ color, alpha: trap.sprung ? 0.3 : playerVisible ? 0.18 : 0.1 })
        .stroke({ color, width: 2, alpha: playerVisible ? 0.9 : 0.45 });

      const container = new Container();
      container.label = `trap-${trap.id}`;
      container.addChild(g);

      if (isDMView || playerVisible) {
        const text = new Text({
          text: `${playerVisible ? '⚠' : '☠'} ${trap.name}`,
          style: {
            fontSize: 12, fill: 0xffffff, fontWeight: 'bold',
            dropShadow: { color: 0x000000, blur: 2, distance: 1 },
          },
        });
        text.position.set(px + 4, py + 2);
        container.addChild(text);
      }
      this.trapLayer.addChild(container);
    }
  }

  rebuildLabels(labels: import('./types.js').MapLabel[], isDMView = true): void {
    for (const c of this.labelContainers.values()) {
      this.labelLayer.removeChild(c);
      c.destroy({ children: true });
    }
    this.labelContainers.clear();

    for (const label of labels) {
      // DM-only notes never render in player views; the DM sees them
      // marked with a lock so it's obvious the table can't.
      if (label.dmOnly && !isDMView) continue;
      const container = new Container();
      container.label = label.id;
      if (label.visible === false) container.visible = false;
      if (label.dmOnly) container.alpha = 0.8;

      const text = new Text({
        text: label.dmOnly ? `🔒 ${label.text}` : label.text,
        style: {
          fontSize: label.fontSize || 14,
          fill: label.color || 0xffffff,
          wordWrap: true,
          wordWrapWidth: 200,
          dropShadow: {
            color: 0x000000,
            blur: 2,
            distance: 1,
          },
        },
      });
      text.position.set(label.x, label.y);
      container.addChild(text);

      this.labelLayer.addChild(container);
      this.labelContainers.set(label.id, container);
    }
  }

  // ── Background image ────────────────────────────────────────────────────

  private backgroundSprite: Sprite | null = null;

  /**
   * Set a background image on the terrain layer (behind all tiles).
   * Pass null to clear. The image is scaled to fill the entire grid area.
   */
  /** Last-applied background URL — rebuildAll repaints on every undo/redo;
   *  re-decoding an unchanged (potentially multi-MB) data URL each time
   *  would stutter the editor. */
  private appliedBackgroundUrl: string | null = null;

  /** Persistent background opacity (imported-map workflow) — kept as a
   *  field so a sprite created later (async decode) picks it up. */
  private backgroundAlpha = 1;
  /** Background placement in GRID CELLS; null = stretch to the full grid
   *  (legacy behavior). Lets a map image sit anywhere on a larger grid so
   *  multiple map sections can compose (a user's overlay workflow). */
  private backgroundTransform: { x: number; y: number; w: number; h: number } | null = null;

  setBackgroundTransform(t: { x: number; y: number; w: number; h: number } | null): void {
    this.backgroundTransform = t;
    if (this.backgroundSprite) this.applyBackgroundPlacement(this.backgroundSprite);
  }

  private applyBackgroundPlacement(sprite: Sprite): void {
    const t = this.backgroundTransform;
    if (t) {
      sprite.x = t.x * this.cellSize;
      sprite.y = t.y * this.cellSize;
      sprite.width = Math.max(1, t.w) * this.cellSize;
      sprite.height = Math.max(1, t.h) * this.cellSize;
    } else {
      sprite.x = 0;
      sprite.y = 0;
      sprite.width = this.gridWidth * this.cellSize;
      sprite.height = this.gridHeight * this.cellSize;
    }
  }

  setBackgroundOpacity(alpha: number): void {
    this.backgroundAlpha = alpha;
    if (this.backgroundSprite) this.backgroundSprite.alpha = alpha;
  }

  /** Decode an image URL into a Texture. data:/https URLs go through an
   *  HTMLImageElement (Assets.load picks its parser from a file extension
   *  those URLs don't carry; cross-origin WebGL upload needs the
   *  crossOrigin handshake); bundled asset paths use Assets.load.
   *
   *  RETRIES: Storage-hosted map images died permanently on one flaky
   *  fetch — a loaded map rendered black with only object shadows
   *  (tracker yPgjFguFKX9Npk1lpCvj; their diagnostics
   *  showed network failures at load time). Three attempts with backoff;
   *  http retries cache-bust so a poisoned cache entry can't re-fail. */
  /** Set once the proxy fallback rescues a load: this client can't reach
   *  Storage directly (Adblocker Ultimate), so later loads go
   *  proxy-FIRST instead of burning ~2.5s of doomed retries + backoff
   *  ("takes a second to load, still"). Cleared when a direct load works. */
  private static readonly PROXY_FIRST_KEY = 'heroic4e_bg_proxy_first';

  private proxiedUrl(url: string): string {
    const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL || '';
    return `${base}/api/map-image?u=${encodeURIComponent(url)}`;
  }

  private loadImageEl(src: string, crossOrigin: boolean, timeoutMs?: number): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const el = new Image();
      // 0.8.351 (T-TOUCH): with `timeoutMs` (token art), a request that never answers is a failure, not a wait for ever.
      // Map backgrounds pass none: a large picture on a slow phone may take long and still arrive.
      const timer = timeoutMs ? setTimeout(() => { el.onload = null; el.onerror = null; reject(new Error('image load timed out')); }, timeoutMs) : undefined;
      if (crossOrigin) el.crossOrigin = 'anonymous';
      el.onload = () => { clearTimeout(timer); resolve(el); };
      el.onerror = () => { clearTimeout(timer); reject(new Error('image failed to decode')); };
      el.src = src;
    });
  }
  /** How long one image may take before a token (or a prop, or the map) gives up on it and draws its stand-in. */
  static readonly TOKEN_IMAGE_TIMEOUT_MS = 12_000;

  private async decodeImageTexture(url: string, attempts = 3, timeoutMs?: number): Promise<Texture> {
    const isStorageUrl = /^https:\/\/firebasestorage\.googleapis\.com\//.test(url);

    if (isStorageUrl) {
      let proxyFirst = false;
      try { proxyFirst = localStorage.getItem(MapEditorEngine.PROXY_FIRST_KEY) === '1'; } catch { /* private mode */ }
      if (proxyFirst) {
        try {
          return Texture.from(await this.loadImageEl(this.proxiedUrl(url), true, timeoutMs));
        } catch { /* proxy hiccup — fall through to direct attempts */ }
      }
    }

    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        if (url.startsWith('data:') || url.startsWith('http')) {
          const attemptUrl = i > 0 && url.startsWith('http')
            ? `${url}${url.includes('?') ? '&' : '?'}h4eretry=${i}`
            : url;
          const img = await this.loadImageEl(attemptUrl, url.startsWith('http'), timeoutMs);
          if (isStorageUrl) {
            try { localStorage.removeItem(MapEditorEngine.PROXY_FIRST_KEY); } catch { /* private mode */ }
          }
          return Texture.from(img);
        }
        return await Assets.load(url);
      } catch (e) {
        lastErr = e;
        if (i < attempts - 1) await new Promise(r => setTimeout(r, 800 * (i + 1)));
      }
    }
    // Last resort for Storage-hosted backgrounds: fetch through the site's
    // own /api/map-image proxy. Some clients (content blockers, filtered
    // networks) can't reach firebasestorage.googleapis.com AT ALL — for
    // them the direct retries above always fail, which read as "the fix
    // didn't work" three releases running. The proxy is
    // same-origin: if the site loads, this loads.
    if (isStorageUrl) {
      try {
        const img = await this.loadImageEl(this.proxiedUrl(url), true, timeoutMs);
        // The proxy rescued it — remember, and lead with it next time.
        try { localStorage.setItem(MapEditorEngine.PROXY_FIRST_KEY, '1'); } catch { /* private mode */ }
        return Texture.from(img);
      } catch {
        throw lastErr instanceof Error ? lastErr : new Error('image failed to decode (direct and proxied)');
      }
    }
    throw lastErr;
  }

  async setBackgroundImage(url: string | null): Promise<void> {
    if (url === this.appliedBackgroundUrl && (url === null) === !this.backgroundSprite) return;
    this.appliedBackgroundUrl = url;
    if (this.backgroundSprite) {
      this.terrainLayer.removeChild(this.backgroundSprite);
      this.backgroundSprite.destroy();
      this.backgroundSprite = null;
    }
    if (!url) return;

    try {
      // Uploaded images arrive as data: URLs — Assets.load picks its parser
      // from the URL's file extension, which a base64 data URL doesn't have,
      // so every imported JPG/PNG threw and the silent catch ate it: the
      // walls prompt appeared but the map never rendered (
      // tracker 2026-07-30). Decode via an HTMLImageElement instead.
      // Storage-hosted backgrounds (https, tokened download URLs with query
      // strings) take the same path: Assets.load can't pick a parser from
      // "….jpg?alt=media&token=…", and WebGL texture upload from a cross-
      // origin image needs the crossOrigin handshake.
      const texture = await this.decodeImageTexture(url);
      this.backgroundSprite = new Sprite(texture);
      this.applyBackgroundPlacement(this.backgroundSprite);
      this.backgroundSprite.alpha = this.backgroundAlpha;
      this.backgroundSprite.label = '__background__';
      // Insert at index 0 so it's behind all terrain tiles
      this.terrainLayer.addChildAt(this.backgroundSprite, 0);
    } catch (err) {
      console.error('Background image failed to load:', err);
      // Un-mark it as applied so the NEXT rebuild retries — otherwise one
      // failed load blanked the background for the whole session.
      this.appliedBackgroundUrl = null;
      // Tell the page — a silently black map generated three rounds of
      // "the fix didn't work" reports when the real failure was the
      // image fetch on that specific client.
      window.dispatchEvent(new CustomEvent('h4e:map-bg-error', {
        detail: { url, message: err instanceof Error ? err.message : String(err) },
      }));
    }
  }

  // ── Pan to item (for layer tree "Focus" action) ─────────────────────────

  /**
   * Smoothly pan the viewport to center on a specific item.
   */
  panToItem(layerId: string, itemId: string): void {
    const pos = this.getItemWorldCenter(layerId, itemId);
    if (!pos) return;
    this.viewport.animate({
      position: pos,
      time: 300,
      ease: 'easeInOutSine',
    });
  }

  /**
   * Get the world-space center position of an item.
   */
  getItemWorldCenter(layerId: string, itemId: string): { x: number; y: number } | null {
    switch (layerId) {
      case 'objects': {
        const s = this.objectSprites.get(itemId);
        return s ? { x: s.x, y: s.y } : null;
      }
      case 'walls': {
        const g = this.wallGraphicsMap.get(itemId);
        if (!g) return null;
        const b = g.getBounds();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
      case 'tokens': {
        const c = this.tokenContainers.get(itemId);
        if (!c) return null;
        const b = c.getBounds();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
      case 'effects': {
        const o = this.overlays.get(`zone-${itemId}`);
        if (o) { const b = o.getBounds(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }
        const tm = this.terrainMarkerGraphicsMap.get(itemId);
        if (tm) { const b = tm.getBounds(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }
        return null;
      }
      default: {
        const dg = this.doorGraphicsMap.get(itemId);
        if (dg) { const b = dg.getBounds(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }
        return null;
      }
    }
  }

  // ── Tree selection highlights (rendered on uiLayer above everything) ─────

  private selectionHighlights: Graphics | null = null;

  /**
   * Draw bright yellow outlines around the specified items on the uiLayer.
   * Items are identified by layerId + itemId. Pass empty array to clear.
   */
  highlightItems(items: Array<{ layerId: string; itemId: string }>): void {
    // Clear previous highlights
    if (this.selectionHighlights) {
      this.uiLayer.removeChild(this.selectionHighlights);
      this.selectionHighlights.destroy();
      this.selectionHighlights = null;
    }
    if (items.length === 0) return;

    const g = new Graphics();
    const HIGHLIGHT_COLOR = 0xffdd00;
    const HIGHLIGHT_ALPHA = 0.8;
    const STROKE_WIDTH = 2.5;

    for (const { layerId, itemId } of items) {
      let bounds: { x: number; y: number; w: number; h: number } | null = null;

      switch (layerId) {
        case 'objects': {
          const sprite = this.objectSprites.get(itemId);
          if (sprite) {
            bounds = {
              x: sprite.x - sprite.width / 2,
              y: sprite.y - sprite.height / 2,
              w: sprite.width,
              h: sprite.height,
            };
          }
          break;
        }
        case 'walls': {
          const wg = this.wallGraphicsMap.get(itemId);
          if (wg) {
            const b = wg.getBounds();
            bounds = { x: b.x - 4, y: b.y - 4, w: b.width + 8, h: b.height + 8 };
          }
          break;
        }
        case 'tokens': {
          const tc = this.tokenContainers.get(itemId);
          if (tc) {
            const b = tc.getBounds();
            bounds = { x: b.x, y: b.y, w: b.width, h: b.height };
          }
          break;
        }
        case 'effects': {
          const overlay = this.overlays.get(`zone-${itemId}`);
          if (overlay) {
            const b = overlay.getBounds();
            bounds = { x: b.x, y: b.y, w: b.width, h: b.height };
          }
          const tmg = this.terrainMarkerGraphicsMap.get(itemId);
          if (tmg) {
            const b = tmg.getBounds();
            bounds = { x: b.x, y: b.y, w: b.width, h: b.height };
          }
          break;
        }
        case 'lighting': {
          // Lights don't have individual display objects — highlight by position
          break;
        }
        default: {
          // Doors
          const dg = this.doorGraphicsMap.get(itemId);
          if (dg) {
            const b = dg.getBounds();
            bounds = { x: b.x - 4, y: b.y - 4, w: b.width + 8, h: b.height + 8 };
          }
          break;
        }
      }

      if (bounds) {
        // Bright yellow glow outline
        g.rect(bounds.x, bounds.y, bounds.w, bounds.h)
         .stroke({ width: STROKE_WIDTH, color: HIGHLIGHT_COLOR, alpha: HIGHLIGHT_ALPHA });
        // Subtle fill
        g.rect(bounds.x, bounds.y, bounds.w, bounds.h)
         .fill({ color: HIGHLIGHT_COLOR, alpha: 0.1 });
      }
    }

    this.selectionHighlights = g;
    this.uiLayer.addChild(g);
  }

  // ── Per-item visibility/lock (for layer tree panel) ─────────────────────

  /** Show or hide an individual item on a specific layer. */
  setItemVisible(layerId: string, itemId: string, visible: boolean): void {
    switch (layerId) {
      case 'objects': {
        const sprite = this.objectSprites.get(itemId);
        if (sprite) sprite.visible = visible;
        break;
      }
      case 'walls': {
        const g = this.wallGraphicsMap.get(itemId);
        if (g) g.visible = visible;
        break;
      }
      case 'tokens': {
        const c = this.tokenContainers.get(itemId);
        if (c) c.visible = visible;
        break;
      }
      case 'effects': {
        // Zones use overlay keyed as "zone-{id}", terrain markers as "tm:{cell}"
        const overlay = this.overlays.get(`zone-${itemId}`);
        if (overlay) { overlay.visible = visible; break; }
        const tmg = this.terrainMarkerGraphicsMap.get(itemId);
        if (tmg) tmg.visible = visible;
        break;
      }
      case 'lighting': {
        // Lights are rendered via LightingSystem RenderTexture.
        // The `light.visible` field is checked in LightingSystem.update().
        // Mark lighting dirty to trigger a re-render with the light excluded/included.
        this.lightingSystem?.markDirty();
        break;
      }
      default: {
        // Doors are on the walls layer
        const dg = this.doorGraphicsMap.get(itemId);
        if (dg) dg.visible = visible;
        break;
      }
    }
  }

  /** Lock or unlock an individual item (prevents interaction). */
  setItemLocked(layerId: string, itemId: string, locked: boolean): void {
    // Locking is primarily a store/tree concern (layer guard blocks interaction).
    // For PixiJS objects, we disable pointer events on locked items.
    let target: { eventMode: string; interactiveChildren: boolean } | undefined;
    switch (layerId) {
      case 'objects': target = this.objectSprites.get(itemId) as unknown as typeof target; break;
      case 'tokens':  target = this.tokenContainers.get(itemId) as unknown as typeof target; break;
    }
    if (target) {
      target.eventMode = locked ? 'none' : 'passive';
      target.interactiveChildren = !locked;
    }
  }

  /** Get a token container by ID (for layer tree). */
  getTokenContainer(tokenId: string): Container | undefined {
    return this.tokenContainers.get(tokenId);
  }

  /** Get a wall Graphics by ID (for layer tree). */
  getWallGraphics(wallId: string): Graphics | undefined {
    return this.wallGraphicsMap.get(wallId);
  }

  /** Get a door Graphics by ID (for layer tree). */
  getDoorGraphics(doorId: string): Graphics | undefined {
    return this.doorGraphicsMap.get(doorId);
  }

  /** Get a terrain marker Graphics by key (for layer tree). */
  getTerrainMarkerGraphics(key: string): Graphics | undefined {
    return this.terrainMarkerGraphicsMap.get(key);
  }

  // ── Export ───────────────────────────────────────────────────────────────

  /**
   * Generate a small PNG thumbnail for save previews.
   * Renders the current viewport content to an offscreen canvas.
   */
  async generateThumbnail(maxWidth = 200, maxHeight = 150): Promise<string> {
    // Render current frame
    this.app.renderer.render(this.app.stage);

    // Extract the full canvas as an image
    const extract = this.app.renderer.extract;
    const canvas = extract.canvas(this.viewport) as HTMLCanvasElement;

    // Scale down to thumbnail size
    const aspect = canvas.width / canvas.height;
    let thumbW = maxWidth;
    let thumbH = Math.round(maxWidth / aspect);
    if (thumbH > maxHeight) {
      thumbH = maxHeight;
      thumbW = Math.round(maxHeight * aspect);
    }

    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    const ctx = thumbCanvas.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0, thumbW, thumbH);
    return thumbCanvas.toDataURL('image/png', 0.8);
  }

  /**
   * Export the full map as an image data URL.
   * Temporarily hides/shows layers based on options.
   */
  async exportToPng(options: {
    includeGrid?: boolean;
    includeFog?: boolean;
    includeLighting?: boolean;
    includeZones?: boolean;
    includeTokens?: boolean;
    /** Normalize output to this many pixels per grid square. Without it the
     *  export inherits the renderer resolution — on Retina displays that
     *  silently DOUBLES the pixel dimensions (4× the file size). */
    pixelsPerGrid?: number;
    /** 'jpeg' is far smaller for painterly map art (the plate is opaque,
     *  so losing alpha costs nothing). Default 'png'. */
    format?: 'png' | 'jpeg';
    /** JPEG quality 0–1 (default 0.85). */
    quality?: number;
  } = {}): Promise<string> {
    // Save layer visibility
    const savedGrid     = this.gridLayer.visible;
    const savedFog      = this.fogLayer.visible;
    const savedLighting = this.lightingLayer.visible;
    const savedEffects  = this.effectLayer.visible;
    const savedTokens   = this.tokenLayer.visible;
    const savedWeather  = [this.weatherLowLayer.visible, this.weatherMidLayer.visible, this.weatherLayer.visible];

    // Apply options (default: include everything)
    if (options.includeGrid === false)     this.gridLayer.visible = false;
    if (options.includeFog === false)      this.fogLayer.visible = false;
    if (options.includeLighting === false) this.lightingLayer.visible = false;
    if (options.includeZones === false)    this.effectLayer.visible = false;
    if (options.includeTokens === false)   this.tokenLayer.visible = false;
    // A static export must not bake a random mid-frame of particles into
    // the plate — ambient effects live only in the interactive views.
    this.weatherLowLayer.visible = this.weatherMidLayer.visible = this.weatherLayer.visible = false;

    // Render and extract
    this.app.renderer.render(this.app.stage);
    const extract = this.app.renderer.extract;
    let canvas = extract.canvas(this.viewport) as HTMLCanvasElement;

    // Rescale to the requested pixels-per-grid. The extracted canvas spans
    // exactly the world rect, so the horizontal ratio is the true scale —
    // this also cancels out any renderer-resolution multiplier.
    if (options.pixelsPerGrid) {
      const targetW = Math.round(this.gridWidth * options.pixelsPerGrid);
      if (canvas.width !== targetW && targetW > 0) {
        const scale = targetW / canvas.width;
        const scaled = document.createElement('canvas');
        scaled.width = targetW;
        scaled.height = Math.round(canvas.height * scale);
        const ctx = scaled.getContext('2d')!;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, scaled.width, scaled.height);
        canvas = scaled;
      }
    }

    let dataUrl: string;
    if (options.format === 'jpeg') {
      // JPEG has no alpha — composite onto black so transparent padding
      // doesn't decode as garbage.
      const flat = document.createElement('canvas');
      flat.width = canvas.width;
      flat.height = canvas.height;
      const ctx = flat.getContext('2d')!;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, flat.width, flat.height);
      ctx.drawImage(canvas, 0, 0);
      dataUrl = flat.toDataURL('image/jpeg', options.quality ?? 0.85);
    } else {
      dataUrl = canvas.toDataURL('image/png');
    }

    // Restore visibility
    this.gridLayer.visible     = savedGrid;
    this.fogLayer.visible      = savedFog;
    this.lightingLayer.visible = savedLighting;
    this.effectLayer.visible   = savedEffects;
    this.tokenLayer.visible    = savedTokens;
    [this.weatherLowLayer.visible, this.weatherMidLayer.visible, this.weatherLayer.visible] =
      savedWeather as [boolean, boolean, boolean];

    return dataUrl;
  }

  // ── Cleanup ──────────────────────────────────────────────────────────────

  /** Clean up everything. MUST be called in Vue's onUnmounted. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.pendingDoors = null;
    this.actionBadgeBounds.clear();
    this.tokenTextures.clear();
    this.fx?.destroy();
    this.weather?.destroy();
    this.lightingSystem?.destroy();
    this.fogRenderer?.destroy();
    this.drawingRenderer?.destroy();
    this.drawingRenderer = null;
    this.clearAllOverlays();
    this.terrainCacheTexture?.destroy(true);
    this.terrainCacheSprite?.destroy();
    this.terrainBuildContainer?.destroy({ children: true });
    this.resizeObserver?.disconnect();
    if (this.appReady) this.app.renderer?.runners.contextChange.remove(this.contextRestoreListener);
    // Before init resolves there is nothing built to destroy and Pixi's destroy would throw; init() finishes it.
    if (this.appReady) this.app.destroy(true, { children: true, texture: true });
  }
}
