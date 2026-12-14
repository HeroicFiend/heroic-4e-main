import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import { BrushHelper } from './BrushHelper.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';

export class EraseTool implements EditorToolBase {
  readonly id = 'erase' as const;
  readonly label = 'Erase';
  readonly icon = '◻';
  readonly shortcut = 'e';
  readonly cursor = 'crosshair';

  private erasing = false;
  private previewGraphics: Graphics | null = null;
  private erasedThisStroke = new Set<string>();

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
    this.erasing = false;
    this.erasedThisStroke.clear();
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0 || !e.cell) return;
    const store = useMapEditorStore();
    store.pushUndo();
    this.erasing = true;
    this.erasedThisStroke.clear();
    this.eraseAt(e.cell, engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    this.updateHoverPreview(e, engine);
    if (this.erasing && e.cell) {
      this.eraseAt(e.cell, engine);
    }
  }

  onPointerUp(_e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.erasing) return;
    this.erasing = false;
    this.erasedThisStroke.clear();
    const store = useMapEditorStore();
    engine.rebuildTerrain(store.tiles);
    this.previewGraphics?.clear();
  }

  private eraseAt(center: { x: number; y: number }, engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    // Organic erase carves ragged bites — the other half of sculpting
    // natural caverns (paint the mass, carve the voids).
    const cells = store.organicBrush
      ? BrushHelper.getOrganicCells(center, store.brushSize, engine, true)
      : BrushHelper.getCells(center, store.brushSize, engine);
    for (const cell of cells) {
      const key = `${cell.x},${cell.y}`;
      if (this.erasedThisStroke.has(key)) continue;
      this.erasedThisStroke.add(key);
      store.setTile(cell.x, cell.y, 'void');
    }
  }

  private updateHoverPreview(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.previewGraphics || this.erasing) return;
    this.previewGraphics.clear();
    if (!e.cell) return;
    const store = useMapEditorStore();
    const cells = store.organicBrush
      ? BrushHelper.getOrganicCells(e.cell, store.brushSize, engine, false)
      : BrushHelper.getCells(e.cell, store.brushSize, engine);
    const cs = engine.cellSize;
    for (const { x, y } of cells) {
      this.previewGraphics
        .rect(x * cs, y * cs, cs, cs)
        .stroke({ width: 1, color: 0xff4444, alpha: 0.5 });
    }
  }
}
