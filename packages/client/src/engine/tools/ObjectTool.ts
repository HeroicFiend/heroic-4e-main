import { Assets, Sprite } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { ASSET_BASE } from '../../data/assetManifest.js';
import { canRequestArt } from '../../data/artPack.js';
import type { PlacedObject, WeatherEmitterType } from '../types.js';
import { WEATHER_DEFAULT_COLORS, defaultAnimatedFor } from '../weather/WeatherSystem.js';

export class ObjectTool implements EditorToolBase {
  readonly id = 'object' as const;
  readonly label = 'Object';
  readonly icon = '🪨';
  readonly shortcut = 'b';
  readonly cursor = 'crosshair';

  private previewSprite: Sprite | null = null;
  private loadedAssetPath: string | null = null;

  onActivate(engine: MapEditorEngine): void {
    // Preview sprite will be created lazily when an asset is selected
    void this.syncPreview(engine);
  }

  onDeactivate(engine: MapEditorEngine): void {
    this.clearPreview(engine);
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0) return;
    const store = useMapEditorStore();
    if (!store.selectedAssetPath) return;

    const cs = engine.cellSize;
    let x: number, y: number;
    if (e.shiftKey) {
      x = e.worldX;
      y = e.worldY;
    } else {
      x = Math.floor(e.worldX / cs) * cs + cs / 2;
      y = Math.floor(e.worldY / cs) * cs + cs / 2;
    }

    // Ambient-effect region ('weather:snow') — no texture; place a 5×5-cell
    // emitter rect, then hand off to Select for move/corner-drag resize.
    if (store.selectedAssetPath.startsWith('weather:')) {
      const type = store.selectedAssetPath.slice('weather:'.length) as WeatherEmitterType;
      const obj: PlacedObject = {
        id: crypto.randomUUID(),
        assetPath: store.selectedAssetPath,
        x, y,
        width: cs * 5,
        height: cs * 5,
        rotation: 0, flipX: false, flipY: false,
        tint: 0xffffff, opacity: 1, locked: false,
        emitter: {
          type,
          density: 0.6,
          particleScale: 1,
          windDeg: type === 'rain' ? 100 : type === 'smoke' ? 280 : 0,
          color: WEATHER_DEFAULT_COLORS[type] ?? 0xffffff,
          // Ground-hugging types start under the minis; the rest overlay.
          layer: (type === 'fog' || type === 'dust') ? 'belowTokens' : 'above',
        },
      };
      store.pushUndo();
      store.addObject(obj);
      store.selectedObjectIds = [obj.id];
      void engine.rebuildObjects(store.objects);
      return;
    }

    const url = `${ASSET_BASE}/${store.selectedAssetPath}`;
    const texture = Assets.get(url);
    if (!texture) return;

    const naturalW = texture.width;
    const naturalH = texture.height;
    const maxDim = Math.max(naturalW, naturalH);
    const scale = cs / maxDim;

    const obj: PlacedObject = {
      id: crypto.randomUUID(),
      assetPath: store.selectedAssetPath,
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
      // Fire flipbooks / portals / wards come alive on NEW placements;
      // legacy saved maps stay static until their author opts in.
      ...(defaultAnimatedFor(store.selectedAssetPath) ? { animated: true } : {}),
    };

    store.pushUndo();
    store.addObject(obj);
    store.selectedObjectIds = [obj.id];

    void engine.rebuildObjects(store.objects);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    const store = useMapEditorStore();

    // If selected asset changed, reload preview
    if (store.selectedAssetPath !== this.loadedAssetPath) {
      void this.syncPreview(engine);
      return;
    }

    if (!this.previewSprite) return;

    const cs = engine.cellSize;
    if (e.shiftKey) {
      this.previewSprite.position.set(e.worldX, e.worldY);
    } else {
      const sx = Math.floor(e.worldX / cs) * cs + cs / 2;
      const sy = Math.floor(e.worldY / cs) * cs + cs / 2;
      this.previewSprite.position.set(sx, sy);
    }
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    // Click-based tool; nothing to do on release
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  private async syncPreview(engine: MapEditorEngine): Promise<void> {
    const store = useMapEditorStore();
    const assetPath = store.selectedAssetPath;

    this.clearPreview(engine);
    this.loadedAssetPath = assetPath;

    if (!assetPath) return;
    // Ambient-effect regions have no texture — 'weather:<type>' is a
    // pseudo asset (WeatherSystem owns the visuals). Asking Pixi Assets
    // for it logs a parse warning and leaks an unhandled rejection from
    // its internal cache promise even though we catch here (QA console
    // sweep). No preview sprite for emitters; the drag rectangle is the
    // preview.
    if (assetPath.startsWith('weather:')) return;

    const url = `${ASSET_BASE}/${assetPath}`;
    if (!canRequestArt(url)) return; // no art pack on this copy: nothing to preview
    let texture;
    try {
      texture = await Assets.load(url);
    } catch {
      return;
    }

    // Tool may have been deactivated while awaiting
    const currentStore = useMapEditorStore();
    if (currentStore.activeTool !== 'object') return;

    const cs = engine.cellSize;
    const naturalW = texture.width;
    const naturalH = texture.height;
    const maxDim = Math.max(naturalW, naturalH);
    const scale = cs / maxDim;

    this.previewSprite = new Sprite(texture);
    this.previewSprite.anchor.set(0.5);
    this.previewSprite.alpha = 0.5;
    this.previewSprite.scale.set(scale);

    engine.uiLayer.addChild(this.previewSprite);
  }

  private clearPreview(engine: MapEditorEngine): void {
    if (this.previewSprite) {
      engine.uiLayer.removeChild(this.previewSprite);
      this.previewSprite.destroy();
      this.previewSprite = null;
    }
    this.loadedAssetPath = null;
  }
}
