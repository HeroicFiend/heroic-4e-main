import { Assets } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { ASSET_BASE } from '../../data/assetManifest.js';
import { canRequestArt } from '../../data/artPack.js';
import type { PlacedObject } from '../types.js';

export interface ScatterConfig {
  assetPaths: string[];
  minScale: number;
  maxScale: number;
  randomRotation: boolean;
  randomFlip: boolean;
  density: number;
  minSpacing: number;
}

export const DEFAULT_SCATTER_CONFIG: ScatterConfig = {
  assetPaths: [],
  minScale: 0.5,
  maxScale: 1.5,
  randomRotation: true,
  randomFlip: true,
  density: 2,
  minSpacing: 16,
};

export class ScatterTool implements EditorToolBase {
  readonly id = 'scatter' as const;
  readonly label = 'Scatter';
  readonly icon = '✦';
  readonly shortcut = 'c';
  readonly cursor = 'crosshair';

  private config: ScatterConfig = { ...DEFAULT_SCATTER_CONFIG };
  private isDragging = false;
  private placedPositions: Array<{ x: number; y: number }> = [];
  private pendingObjects: PlacedObject[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private textureCache = new Map<string, any>();

  setConfig(config: Partial<ScatterConfig>): void {
    Object.assign(this.config, config);
    // Auto-preload textures when asset paths change
    if (config.assetPaths) {
      void this.preloadAssets();
    }
  }

  getConfig(): ScatterConfig {
    return { ...this.config };
  }

  async preloadAssets(): Promise<void> {
    for (const assetPath of this.config.assetPaths) {
      if (!this.textureCache.has(assetPath) && canRequestArt(`${ASSET_BASE}/${assetPath}`)) {
        try {
          const texture = await Assets.load(`${ASSET_BASE}/${assetPath}`);
          this.textureCache.set(assetPath, texture);
        } catch {
          // Skip missing assets
        }
      }
    }
  }

  onActivate(_engine: MapEditorEngine): void {
    // Nothing to set up
  }

  onDeactivate(_engine: MapEditorEngine): void {
    this.isDragging = false;
    this.pendingObjects = [];
    this.placedPositions = [];
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0) return;
    if (this.config.assetPaths.length === 0) return;

    this.isDragging = true;
    this.placedPositions = [];
    this.pendingObjects = [];
    this.scatterAt(e.worldX, e.worldY, engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.isDragging) return;
    this.scatterAt(e.worldX, e.worldY, engine);
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    if (!this.isDragging) return;
    this.isDragging = false;

    if (this.pendingObjects.length === 0) return;

    const store = useMapEditorStore();
    store.pushUndo();
    for (const obj of this.pendingObjects) {
      store.addObject(obj);
    }

    void _engine.rebuildObjects(store.objects);

    this.pendingObjects = [];
    this.placedPositions = [];
  }

  private scatterAt(worldX: number, worldY: number, engine: MapEditorEngine): void {
    const { density, minSpacing, minScale, maxScale, randomRotation, randomFlip, assetPaths } = this.config;
    const cs = engine.cellSize;
    const attempts = Math.ceil(density * 0.5);

    for (let i = 0; i < attempts; i++) {
      const ox = (Math.random() - 0.5) * cs;
      const oy = (Math.random() - 0.5) * cs;
      const px = worldX + ox;
      const py = worldY + oy;

      const tooClose = this.placedPositions.some(
        p => Math.hypot(p.x - px, p.y - py) < minSpacing,
      );
      if (tooClose) continue;

      const assetPath = assetPaths[Math.floor(Math.random() * assetPaths.length)];
      const texture = this.textureCache.get(assetPath);
      if (!texture) continue;

      const naturalW = texture.width;
      const naturalH = texture.height;
      const maxDim = Math.max(naturalW, naturalH);
      const baseScale = cs / maxDim;
      const scale = baseScale * (minScale + Math.random() * (maxScale - minScale));

      const obj: PlacedObject = {
        id: crypto.randomUUID(),
        assetPath,
        x: px,
        y: py,
        width: naturalW * scale,
        height: naturalH * scale,
        rotation: randomRotation ? Math.random() * Math.PI * 2 : 0,
        flipX: randomFlip ? Math.random() > 0.5 : false,
        flipY: false,
        tint: 0xffffff,
        opacity: 1,
        locked: false,
      };

      this.pendingObjects.push(obj);
      this.placedPositions.push({ x: px, y: py });
    }
  }
}
