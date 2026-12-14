import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';

export class RectTool implements EditorToolBase {
  readonly id = 'rect' as const;
  readonly label = 'Rectangle';
  readonly icon = '▭';
  readonly shortcut = 'r';
  readonly cursor = 'crosshair';

  private dragging = false;
  private startCell: { x: number; y: number } | null = null;
  private previewGraphics: Graphics | null = null;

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
    this.dragging = false;
    this.startCell = null;
  }

  onPointerDown(e: ToolPointerEvent, _engine: MapEditorEngine): void {
    if (e.button !== 0 || !e.cell) return;
    this.dragging = true;
    this.startCell = e.cell;
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.dragging || !this.startCell || !e.cell) return;
    this.drawPreview(this.startCell, e.cell, engine);
  }

  onPointerUp(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.dragging || !this.startCell) return;
    this.dragging = false;

    const endCell = e.cell ?? this.startCell;
    const store = useMapEditorStore();
    store.pushUndo();

    const minX = Math.min(this.startCell.x, endCell.x);
    const maxX = Math.max(this.startCell.x, endCell.x);
    const minY = Math.min(this.startCell.y, endCell.y);
    const maxY = Math.max(this.startCell.y, endCell.y);

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        store.setTile(x, y, store.activeTerrainType);
      }
    }

    this.previewGraphics?.clear();
    engine.rebuildTerrain(store.tiles);
    this.startCell = null;
  }

  private drawPreview(
    start: { x: number; y: number },
    end: { x: number; y: number },
    engine: MapEditorEngine,
  ): void {
    if (!this.previewGraphics) return;
    this.previewGraphics.clear();

    const cs = engine.cellSize;
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);

    this.previewGraphics
      .rect(minX * cs, minY * cs, (maxX - minX + 1) * cs, (maxY - minY + 1) * cs)
      .fill({ color: 0xffffff, alpha: 0.1 })
      .stroke({ width: 2, color: 0xffffff, alpha: 0.6 });
  }
}
