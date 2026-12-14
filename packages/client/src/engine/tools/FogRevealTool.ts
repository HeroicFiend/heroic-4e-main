import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId } from '../types.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';

export class FogRevealTool implements EditorToolBase {
  readonly id: EditorToolId = 'fogReveal';
  readonly label = 'Fog Reveal';
  readonly icon  = '👁';
  readonly shortcut = 'q';
  readonly cursor   = 'crosshair';

  private preview: Graphics | null = null;
  private isDrawing = false;
  private undoPushed = false;

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  onActivate(engine: MapEditorEngine): void {
    this.preview = new Graphics();
    engine.uiLayer.addChild(this.preview);
  }

  onDeactivate(engine: MapEditorEngine): void {
    if (this.preview) {
      engine.uiLayer.removeChild(this.preview);
      this.preview.destroy();
      this.preview = null;
    }
    this.isDrawing = false;
    this.undoPushed = false;
  }

  // ── Pointer events ────────────────────────────────────────────────────────

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0) return;
    this.isDrawing = true;
    this.undoPushed = false;
    this.revealAt(e, engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    this.updatePreview(e, engine);
    if (this.isDrawing) {
      this.revealAt(e, engine);
    }
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    this.isDrawing = false;
    this.undoPushed = false;
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  private revealAt(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!e.cell) return;
    const store = useMapEditorStore();

    // Push undo once per stroke (before first change)
    if (!this.undoPushed) {
      store.pushUndo();
      this.undoPushed = true;
    }

    const brushSize = store.fogBrushSize;
    const half = Math.floor(brushSize / 2);

    for (let dy = -half; dy < brushSize - half; dy++) {
      for (let dx = -half; dx < brushSize - half; dx++) {
        const cx = e.cell.x + dx;
        const cy = e.cell.y + dy;
        if (cx < 0 || cx >= store.gridWidth || cy < 0 || cy >= store.gridHeight) continue;
        store.revealCell(cx, cy);
      }
    }

    void engine; // engine available if needed for future extension
  }

  private updatePreview(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.preview) return;
    this.preview.clear();
    if (!e.cell) return;

    const store = useMapEditorStore();
    const cs = engine.cellSize;
    const brushSize = store.fogBrushSize;
    const half = Math.floor(brushSize / 2);
    const px = (e.cell.x - half) * cs;
    const py = (e.cell.y - half) * cs;
    const size = brushSize * cs;

    this.preview
      .rect(px, py, size, size)
      .fill({ color: 0x00ff00, alpha: 0.20 })
      .stroke({ width: 1.5, color: 0x00ff00, alpha: 0.7 });
  }
}
