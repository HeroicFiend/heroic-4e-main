import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import { BrushHelper } from './BrushHelper.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';

export class PaintTool implements EditorToolBase {
  readonly id = 'paint' as const;
  readonly label = 'Paint';
  readonly icon = '✏';
  readonly shortcut = 'p';
  readonly cursor = 'crosshair';

  private painting = false;
  private previewGraphics: Graphics | null = null;
  private paintedThisStroke = new Set<string>();

  onActivate(engine: MapEditorEngine): void {
    this.previewGraphics = new Graphics();
    engine.uiLayer.addChild(this.previewGraphics);
  }

  onDeactivate(engine: MapEditorEngine): void {
    if (this.previewGraphics) {
      engine.uiLayer.removeChild(this.previewGraphics);
      this.previewGraphics.destroy();
      this.previewGraphics = null;
    }
    this.painting = false;
    this.paintedThisStroke.clear();
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0 || !e.cell) return;
    const store = useMapEditorStore();
    store.pushUndo();
    this.painting = true;
    this.paintedThisStroke.clear();
    this.paintAt(e.cell, engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    this.updateHoverPreview(e, engine);
    if (this.painting && e.cell) {
      this.paintAt(e.cell, engine);
    }
  }

  onPointerUp(_e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.painting) return;
    this.painting = false;
    this.paintedThisStroke.clear();
    // Full terrain rebuild once at end of stroke
    const store = useMapEditorStore();
    engine.rebuildTerrain(store.tiles);
    this.previewGraphics?.clear();
  }

  private paintAt(center: { x: number; y: number }, engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    const cells = store.organicBrush
      ? BrushHelper.getOrganicCells(center, store.brushSize, engine, true)
      : BrushHelper.getCells(center, store.brushSize, engine);
    for (const cell of cells) {
      const key = `${cell.x},${cell.y}`;
      if (this.paintedThisStroke.has(key)) continue;
      this.paintedThisStroke.add(key);
      store.setTile(cell.x, cell.y, store.activeTerrainType);
    }
    // Instant visual feedback on uiLayer during drag
    this.drawStrokeOverlay(cells, engine);
  }

  private drawStrokeOverlay(cells: Array<{ x: number; y: number }>, engine: MapEditorEngine): void {
    if (!this.previewGraphics) return;
    const cs = engine.cellSize;
    for (const { x, y } of cells) {
      this.previewGraphics
        .rect(x * cs, y * cs, cs, cs)
        .fill({ color: 0xffffff, alpha: 0.15 });
    }
  }

  private updateHoverPreview(e: ToolPointerEvent, engine: MapEditorEngine): void {
    // During a paint drag, the overlay already shows stroke progress — skip hover outline
    if (!this.previewGraphics || this.painting) return;
    this.previewGraphics.clear();
    if (!e.cell) return;
    const store = useMapEditorStore();
    // Organic preview shows the deterministic footprint (no per-frame
    // jitter — a flickering outline reads as a bug).
    const cells = store.organicBrush
      ? BrushHelper.getOrganicCells(e.cell, store.brushSize, engine, false)
      : BrushHelper.getCells(e.cell, store.brushSize, engine);
    const cs = engine.cellSize;
    for (const { x, y } of cells) {
      this.previewGraphics
        .rect(x * cs, y * cs, cs, cs)
        .stroke({ width: 1, color: 0xffffff, alpha: 0.5 });
    }
  }
}
