import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId, PlacedObject } from '../types.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';

const HANDLE_TOLERANCE = 12; // px — how close the cursor must be to the radius edge to drag it
const HIT_TOLERANCE    = 20; // px — click-on-light detection radius

export class LightTool implements EditorToolBase {
  readonly id: EditorToolId = 'light';
  readonly label = 'Light';
  readonly icon  = '💡';
  readonly shortcut = 'l';
  readonly cursor   = 'crosshair';

  private overlay: Graphics | null = null;
  private isDraggingRadius = false;

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  onActivate(engine: MapEditorEngine): void {
    this.overlay = new Graphics();
    engine.uiLayer.addChild(this.overlay);
    this.redrawOverlay(engine);
  }

  onDeactivate(engine: MapEditorEngine): void {
    if (this.overlay) {
      engine.uiLayer.removeChild(this.overlay);
      this.overlay.destroy();
      this.overlay = null;
    }
    this.isDraggingRadius = false;
    const store = useMapEditorStore();
    store.selectLight(null);
  }

  // ── Pointer events ────────────────────────────────────────────────────────

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0) return;

    const store = useMapEditorStore();
    const wx = e.worldX;
    const wy = e.worldY;

    // Check if we clicked near an existing light's center or radius edge
    const hit = this.findLightAt(wx, wy, store.lights, engine.cellSize);

    if (hit) {
      store.selectLight(hit.id);
      const radiusPx = hit.radius * engine.cellSize;
      const dist = Math.hypot(wx - hit.x, wy - hit.y);
      // If click is near the radius ring, start radius drag
      if (Math.abs(dist - radiusPx) < HANDLE_TOLERANCE) {
        this.isDraggingRadius = true;
      }
    } else {
      // Place a new light (snap to cell center, or free-place with Shift)
      // Uses the active preset if one is selected, otherwise defaults
      const cs = engine.cellSize;
      let lx: number, ly: number;
      if (e.shiftKey) {
        lx = e.worldX;
        ly = e.worldY;
      } else {
        if (!e.cell) return;
        lx = e.cell.x * cs + cs / 2;
        ly = e.cell.y * cs + cs / 2;
      }
      const preset = store.activeLightPreset;
      store.pushUndo();
      store.addLight({
        id: crypto.randomUUID(),
        x: lx,
        y: ly,
        radius: preset?.radius ?? 6,
        color: preset?.color ?? 0xffcc55,
        intensity: preset?.intensity ?? 0.8,
        animation: preset?.animation ?? 'none',
      });
      // Auto-place light fixture asset at the light position
      if (store.activeLightStyle) {
        const obj: PlacedObject = {
          id: crypto.randomUUID(),
          assetPath: `objects/lighting/${store.activeLightStyle}`,
          x: lx,
          y: ly,
          width: cs * 0.6,
          height: cs * 0.6,
          rotation: 0,
          flipX: false,
          flipY: false,
          tint: 0xffffff,
          opacity: 1,
          locked: false,
        };
        store.addObject(obj);
        void engine.rebuildObjects(store.objects);
      }

      // Select the newly placed light
      const placed = store.lights[store.lights.length - 1];
      store.selectLight(placed.id);
    }

    this.redrawOverlay(engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    const store = useMapEditorStore();

    if (this.isDraggingRadius && store.selectedLightId) {
      const light = store.lights.find(l => l.id === store.selectedLightId);
      if (light) {
        const dist = Math.hypot(e.worldX - light.x, e.worldY - light.y);
        const newRadius = Math.round(Math.max(1, Math.min(20, dist / engine.cellSize)));
        if (newRadius !== light.radius) {
          store.updateLight(store.selectedLightId, { radius: newRadius });
        }
      }
    }

    this.redrawOverlay(engine);
  }

  onPointerUp(_e: ToolPointerEvent, engine: MapEditorEngine): void {
    this.isDraggingRadius = false;
    this.redrawOverlay(engine);
  }

  // ── Keyboard: Delete removes selected light ───────────────────────────────

  deleteSelected(): void {
    const store = useMapEditorStore();
    if (!store.selectedLightId) return;
    store.pushUndo();
    store.removeLight(store.selectedLightId);
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  private findLightAt(
    wx: number, wy: number,
    lights: ReturnType<typeof useMapEditorStore>['lights'],
    cellSize: number,
  ) {
    // Prefer lights whose center is directly hit; fall back to radius edge
    for (const light of lights) {
      if (Math.hypot(wx - light.x, wy - light.y) < HIT_TOLERANCE) return light;
    }
    // Also allow clicking near the radius ring to select + drag
    for (const light of lights) {
      const radiusPx = light.radius * cellSize;
      const dist = Math.hypot(wx - light.x, wy - light.y);
      if (Math.abs(dist - radiusPx) < HANDLE_TOLERANCE) return light;
    }
    return null;
  }

  private redrawOverlay(engine: MapEditorEngine): void {
    if (!this.overlay) return;
    const store = useMapEditorStore();
    this.overlay.clear();

    for (const light of store.lights) {
      const radiusPx = light.radius * engine.cellSize;
      const isSelected = light.id === store.selectedLightId;

      // Center dot
      this.overlay
        .circle(light.x, light.y, 6)
        .fill({ color: light.color, alpha: 0.9 })
        .stroke({ width: 1.5, color: 0xffffff, alpha: 0.8 });

      // Dashed radius ring
      this.drawDashedCircle(this.overlay, light.x, light.y, radiusPx, light.color, isSelected ? 0.9 : 0.45);

      // Selection ring (solid, blue)
      if (isSelected) {
        this.overlay
          .circle(light.x, light.y, radiusPx)
          .stroke({ width: 1.5, color: 0x4a9eff, alpha: 0.5 });

        // Radius drag handle (small square at top of radius ring)
        const hx = light.x;
        const hy = light.y - radiusPx;
        this.overlay
          .rect(hx - 5, hy - 5, 10, 10)
          .fill({ color: 0x4a9eff, alpha: 0.9 })
          .stroke({ width: 1, color: 0xffffff, alpha: 1.0 });
      }
    }
  }

  private drawDashedCircle(
    g: Graphics,
    cx: number, cy: number,
    r: number,
    color: number,
    alpha: number,
  ): void {
    const segments = Math.max(32, Math.round(r * 0.3));
    const dashEvery = 2; // draw a dash every 2 segments, skip 1
    for (let i = 0; i < segments; i++) {
      if (i % 3 === 2) continue; // skip every 3rd — creates dashes
      const a1 = (i / segments) * Math.PI * 2;
      const a2 = ((i + 1) / segments) * Math.PI * 2;
      g.moveTo(cx + Math.cos(a1) * r, cy + Math.sin(a1) * r)
       .lineTo(cx + Math.cos(a2) * r, cy + Math.sin(a2) * r)
       .stroke({ width: 1.5, color, alpha });
    }
    void dashEvery; // suppress unused warning
  }
}
