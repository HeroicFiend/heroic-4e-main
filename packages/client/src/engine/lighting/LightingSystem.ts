import {
  Application,
  Container,
  Graphics,
  RenderTexture,
  Sprite,
} from 'pixi.js';
import type { LightSource, WallSegment, DoorSegment } from '../types.js';
import { Raycaster } from './Raycaster.js';
import { WallSpatialHash } from './WallSpatialHash.js';

// ── Animation state ───────────────────────────────────────────────────────────

interface FlickerState {
  nextChangeMs: number;
  intensityOffset: number;
  radiusOffset: number;
}

// ── LightingSystem ─────────────────────────────────────────────────────────────

export class LightingSystem {
  private app: Application;
  private lightingLayer: Container;

  // RenderTexture pipeline
  private lightTexture: RenderTexture | null = null;
  private lightSprite: Sprite | null = null;
  // The scene we render into the texture (isRenderGroup enables erase blending)
  private lightScene: Container;

  // Per-light polygon cache: lightId → polygon vertices
  private polyCache = new Map<string, { x: number; y: number }[]>();

  // Spatial hash rebuilt when walls change
  private spatialHash = new WallSpatialHash(256);
  private wallsDirty = true;

  // Dirty flag: true = needs re-render
  private dirty = true;

  // Animation state per light
  private flickerStates = new Map<string, FlickerState>();
  private tickerHandle: ((ticker: { deltaMS: number }) => void) | null = null;
  private elapsed = 0;

  constructor(app: Application, lightingLayer: Container) {
    this.app = app;
    this.lightingLayer = lightingLayer;

    // lightScene must be a render group so children can use 'erase' blend mode
    this.lightScene = new Container();
    (this.lightScene as unknown as { isRenderGroup: boolean }).isRenderGroup = true;
  }

  // ── Public API ───────────────────────────────────────────────────────────────

  markDirty(): void {
    this.dirty = true;
  }

  /** 0.8.369 (labels after a lost context): the light texture lives only on the GPU and comes back empty after a lost
   *  WebGL context (the map then showed fully lit). The last light scene is still composed: draw it into the texture again. */
  redraw(): void {
    if (!this.lightTexture || this.lightTexture.destroyed) return;
    this.app.renderer.render({ container: this.lightScene, target: this.lightTexture, clear: true });
  }

  markWallsDirty(): void {
    this.wallsDirty = true;
    this.polyCache.clear();
    this.dirty = true;
  }

  markLightDirty(lightId: string): void {
    this.polyCache.delete(lightId);
    this.dirty = true;
  }

  /**
   * Main update. Call whenever lighting state changes.
   * Respects the dirty flag — no-op if nothing changed.
   */
  update(
    worldWidth: number,
    worldHeight: number,
    ambientColor: number,
    ambientIntensity: number,
    lights: LightSource[],
    walls: WallSegment[],
    doors: DoorSegment[],
    cellSize: number,
  ): void {
    if (!this.dirty) return;
    this.dirty = false;

    // Rebuild spatial hash when walls changed
    if (this.wallsDirty) {
      this.spatialHash.rebuild(walls);
      this.wallsDirty = false;
    }

    // Recreate RenderTexture if world size changed
    if (
      !this.lightTexture ||
      this.lightTexture.width !== worldWidth ||
      this.lightTexture.height !== worldHeight
    ) {
      this.lightTexture?.destroy(true);
      this.lightTexture = RenderTexture.create({ width: worldWidth, height: worldHeight });

      if (this.lightSprite) {
        this.lightingLayer.removeChild(this.lightSprite);
        this.lightSprite.destroy();
      }
      this.lightSprite = new Sprite(this.lightTexture);
      // Multiply blend: black darkens the map, transparent holes = full brightness
      this.lightSprite.blendMode = 'multiply';
      this.lightingLayer.addChild(this.lightSprite);
    }

    // Build open-door skip set
    const openWallIds = new Set<string>();
    for (const door of doors) {
      if (door.state === 'open') openWallIds.add(door.wallId);
    }

    // Compose lightScene
    this.lightScene.removeChildren(0, this.lightScene.children.length);

    // 1. Ambient darkness base
    const darkAlpha = Math.max(0, Math.min(1, 1 - ambientIntensity));
    if (darkAlpha > 0.005) {
      const dark = new Graphics();
      dark.rect(0, 0, worldWidth, worldHeight).fill({ color: ambientColor, alpha: darkAlpha });
      this.lightScene.addChild(dark);
    }

    // 2. Each light punches through the darkness
    const now = performance.now();

    for (const light of lights) {
      // Skip lights hidden via layer tree
      if (light.visible === false) continue;
      const radiusPx = light.radius * cellSize;

      // Compute effective intensity/radius with animation
      let effectiveIntensity = light.intensity;
      let effectiveRadius = radiusPx;

      if (light.animation === 'flicker') {
        const state = this.getFlickerState(light.id, now);
        effectiveIntensity = Math.max(0.05, light.intensity + state.intensityOffset);
        effectiveRadius    = Math.max(cellSize * 0.5, radiusPx + state.radiusOffset);
      } else if (light.animation === 'pulse') {
        const t = (this.elapsed % 2000) / 2000;
        const wave = Math.sin(t * Math.PI * 2);
        effectiveIntensity = light.intensity * (0.85 + wave * 0.15);
        effectiveRadius    = radiusPx         * (0.95 + wave * 0.05);
      }

      // Get or compute visibility polygon
      let poly = this.polyCache.get(light.id);
      if (!poly || light.animation !== 'none') {
        const nearWalls = this.spatialHash.query(light.x, light.y, effectiveRadius + 64);
        const result = Raycaster.cast(light.x, light.y, effectiveRadius, nearWalls, openWallIds);
        poly = result.vertices;
        // Only cache static lights
        if (light.animation === 'none') {
          this.polyCache.set(light.id, poly);
        }
      }

      if (poly.length < 3) continue;

      // Draw radial gradient approximation using concentric polygon rings
      const lightGfx = new Graphics();
      lightGfx.blendMode = 'erase';
      this.drawRadialLight(lightGfx, light.x, light.y, light.color, effectiveIntensity, poly);
      this.lightScene.addChild(lightGfx);
    }

    // Render lightScene → RenderTexture
    this.app.renderer.render({
      container: this.lightScene,
      target: this.lightTexture,
      clear: true,
    });
  }

  /**
   * Start the animation ticker. Call once after init.
   */
  startAnimations(lights: () => LightSource[]): void {
    if (this.tickerHandle) return;

    this.tickerHandle = (ticker: { deltaMS: number }) => {
      this.elapsed += ticker.deltaMS;
      const ls = lights();
      const hasAnimated = ls.some(l => l.animation !== 'none');
      if (hasAnimated) {
        this.dirty = true;
        // Update flicker states
        const now = performance.now();
        for (const light of ls) {
          if (light.animation === 'flicker') {
            this.getFlickerState(light.id, now);
          }
        }
      }
    };

    this.app.ticker.add(this.tickerHandle as (ticker: unknown) => void);
  }

  stopAnimations(): void {
    if (this.tickerHandle) {
      this.app.ticker.remove(this.tickerHandle as (ticker: unknown) => void);
      this.tickerHandle = null;
    }
  }

  destroy(): void {
    this.stopAnimations();
    this.lightTexture?.destroy(true);
    this.lightSprite?.destroy();
    this.lightScene.destroy({ children: true });
  }

  // ── Private helpers ───────────────────────────────────────────────────────────

  private drawRadialLight(
    gfx: Graphics,
    cx: number, cy: number,
    color: number,
    intensity: number,
    polygon: { x: number; y: number }[],
  ): void {
    // Concentric scaled rings from outer edge to center
    // Each ring fills the polygon at a fraction of its size with increasing alpha
    const STEPS = 8;
    for (let i = STEPS; i >= 0; i--) {
      const t = i / STEPS;                    // 1.0 = outer, 0.0 = center
      const alpha = (1 - t) * intensity;      // 0 at edge, intensity at center
      const scale = i === 0 ? 0.01 : t;

      const pts = polygon.map(p => ({
        x: cx + (p.x - cx) * scale,
        y: cy + (p.y - cy) * scale,
      }));

      if (pts.length < 3) continue;

      gfx.moveTo(pts[0].x, pts[0].y);
      for (let j = 1; j < pts.length; j++) gfx.lineTo(pts[j].x, pts[j].y);
      gfx.closePath();
      gfx.fill({ color, alpha });
    }
  }

  private getFlickerState(lightId: string, now: number): FlickerState {
    let state = this.flickerStates.get(lightId);
    if (!state) {
      state = { nextChangeMs: 0, intensityOffset: 0, radiusOffset: 0 };
      this.flickerStates.set(lightId, state);
    }
    if (now >= state.nextChangeMs) {
      state.nextChangeMs      = now + 80 + Math.random() * 40; // 80-120ms
      state.intensityOffset   = (Math.random() - 0.5) * 0.3;   // ±15%
      state.radiusOffset      = (Math.random() - 0.5) * 32;    // ±½ cell
    }
    return state;
  }
}
