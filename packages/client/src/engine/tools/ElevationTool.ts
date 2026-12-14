import { promptDialog } from '../../composables/useConfirmDialog.js';
import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';

/** Height painted by the tool (squares). Prompted on activation. */
let activeHeight = 1;

/**
 * ElevationTool — paint per-cell elevation (authored terrain info: ledges,
 * platforms, pits as negative-free 0..n heights). Left-drag paints the
 * active height, right-click/-drag clears. The height is asked once per
 * activation.
 */
export class ElevationTool implements EditorToolBase {
  readonly id = 'elevation' as const;
  readonly label = 'Elevation';
  readonly icon = '⛰';
  readonly shortcut = 'g';
  readonly cursor = 'crosshair';

  private painting = false;
  private clearing = false;
  private undoPushed = false;
  private preview: Graphics | null = null;

  onActivate(engine: MapEditorEngine): void {
    this.preview = new Graphics();
    engine.uiLayer.addChild(this.preview);
    // Update 2 (D6): the height is asked in the site's own dialog (it was the browser's prompt box); the tool is
    // ready at once with the last height and takes the new one when the dialog is answered.
    void promptDialog({ title: 'Elevation', message: 'Height to paint, in squares (0 clears).', input: { initial: String(activeHeight) }, confirmLabel: 'Set height' }).then((raw) => {
      if (raw !== null) activeHeight = Math.max(0, Math.min(50, Math.floor(Number(raw) || 0)));
    });
  }

  onDeactivate(engine: MapEditorEngine): void {
    if (this.preview) {
      engine.uiLayer.removeChild(this.preview);
      this.preview.destroy();
      this.preview = null;
    }
    this.painting = false;
    this.clearing = false;
    this.undoPushed = false;
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!e.cell) return;
    this.painting = e.button === 0;
    this.clearing = e.button === 2;
    this.undoPushed = false;
    this.applyAt(e.cell, engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (this.preview && e.cell) {
      const cs = engine.cellSize;
      this.preview.clear()
        .rect(e.cell.x * cs, e.cell.y * cs, cs, cs)
        .stroke({ width: 2, color: 0xb9a44c, alpha: 0.8 });
    }
    if ((this.painting || this.clearing) && e.cell) this.applyAt(e.cell, engine);
  }

  onPointerUp(): void {
    this.painting = false;
    this.clearing = false;
    this.undoPushed = false;
  }

  private applyAt(cell: { x: number; y: number }, engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    if (!this.undoPushed) {
      store.pushUndo();
      this.undoPushed = true;
    }
    store.setElevation(cell.x, cell.y, this.clearing ? 0 : activeHeight);
    engine.rebuildElevations(store.elevations);
  }
}
