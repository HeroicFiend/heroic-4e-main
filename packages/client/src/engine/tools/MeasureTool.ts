import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId } from '../types.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { chebyshevDistance } from '../templates/AreaTemplates.js';

export class MeasureTool implements EditorToolBase {
  readonly id: EditorToolId = 'measure';
  readonly label = 'Measure';
  readonly icon  = '📏';
  readonly shortcut = 'm';
  readonly cursor   = 'crosshair';

  private startCell: { x: number; y: number } | null = null;
  private measuring = false;
  private startDot: Graphics | null = null;

  onActivate(engine: MapEditorEngine): void {
    this.startDot = new Graphics();
    engine.uiLayer.addChild(this.startDot);
  }

  onDeactivate(engine: MapEditorEngine): void {
    if (this.startDot) {
      engine.uiLayer.removeChild(this.startDot);
      this.startDot.destroy();
      this.startDot = null;
    }
    engine.clearOverlay('measure');
    this.startCell = null;
    this.measuring = false;
  }

  onPointerDown(e: ToolPointerEvent, _engine: MapEditorEngine): void {
    if (!e.cell || e.button !== 0) return;
    this.startCell = { x: e.cell.x, y: e.cell.y };
    this.measuring = true;
    this.drawStartDot(e.cell, _engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.measuring || !this.startCell || !e.cell) return;

    const store = useMapEditorStore();
    const dist = chebyshevDistance(this.startCell.x, this.startCell.y, e.cell.x, e.cell.y);
    const feet = dist * store.feetPerSquare;
    const label = `${dist} sq (${feet} ft)`;

    engine.renderMeasureLine(this.startCell, e.cell, label);
  }

  onPointerUp(_e: ToolPointerEvent, engine: MapEditorEngine): void {
    // Keep the last measurement visible until next click
    this.measuring = false;
    if (this.startDot) this.startDot.clear();
  }

  private drawStartDot(cell: { x: number; y: number }, engine: MapEditorEngine): void {
    if (!this.startDot) return;
    const cs = engine.cellSize;
    this.startDot.clear();
    this.startDot
      .circle(cell.x * cs + cs / 2, cell.y * cs + cs / 2, 5)
      .fill({ color: 0xffffff, alpha: 0.9 })
      .stroke({ width: 1, color: 0x000000, alpha: 0.7 });
  }
}
