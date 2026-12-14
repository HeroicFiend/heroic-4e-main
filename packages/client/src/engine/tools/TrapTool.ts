import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import type { MapTrap } from '../types.js';
import { confirmDialog, promptDialog } from '../../composables/useConfirmDialog.js';

/**
 * TrapTool — drag a cell rect, name it, and it becomes a first-class 4e
 * trap (hidden from players until sprung/revealed) or hazard (visible
 * terrain danger). Right-click an existing trap to remove it.
 */
export class TrapTool implements EditorToolBase {
  readonly id = 'trap' as const;
  readonly label = 'Trap / Hazard';
  readonly icon = '☠';
  readonly shortcut = 'j';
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

  async onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): Promise<void> {
    if (!e.cell) return;
    const store = useMapEditorStore();

    // Right-click: delete the trap under the cursor
    if (e.button === 2) {
      const hit = store.traps.find(t =>
        e.cell!.x >= t.x && e.cell!.x < t.x + t.w
        && e.cell!.y >= t.y && e.cell!.y < t.y + t.h);
      if (hit && await confirmDialog({ title: `Delete ${hit.name}?`, message: `The ${hit.kind} is removed from the map.`, confirmLabel: 'Delete' })) {
        store.pushUndo();
        store.traps = store.traps.filter(t => t.id !== hit.id);
        engine.rebuildTraps(store.traps);
      }
      return;
    }
    if (e.button !== 0) return;
    this.dragging = true;
    this.startCell = e.cell;
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.dragging || !this.startCell || !e.cell) return;
    this.drawPreview(this.startCell, e.cell, engine);
  }

  async onPointerUp(e: ToolPointerEvent, engine: MapEditorEngine): Promise<void> {
    if (!this.dragging || !this.startCell) return;
    this.dragging = false;
    this.previewGraphics?.clear();

    const endCell = e.cell ?? this.startCell;
    const minX = Math.min(this.startCell.x, endCell.x);
    const maxX = Math.max(this.startCell.x, endCell.x);
    const minY = Math.min(this.startCell.y, endCell.y);
    const maxY = Math.max(this.startCell.y, endCell.y);
    this.startCell = null;

    // Update 2 (D6): asked in the site's own dialogs (they were three browser boxes in a row).
    const name = await promptDialog({ title: 'New trap or hazard', message: 'Its name.', input: { initial: 'Pit Trap' }, confirmLabel: 'Next' });
    if (!name?.trim()) return;
    const note = (await promptDialog({ title: name.trim(), message: 'What it does — shown to the table when it springs (optional).', input: {}, confirmLabel: 'Next' })) ?? '';
    const isHazard = await confirmDialog({
      title: 'A trap or a hazard?',
      message: 'A hazard is a danger in plain sight (lava, doomspores): the players always see it. A trap is hidden from them until it springs.',
      confirmLabel: 'Hazard', cancelLabel: 'Trap',
    });

    const store = useMapEditorStore();
    store.pushUndo();
    const trap: MapTrap = {
      id: crypto.randomUUID(),
      x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1,
      name: name.trim(),
      note: note.trim(),
      kind: isHazard ? 'hazard' : 'trap',
    };
    store.traps.push(trap);
    engine.rebuildTraps(store.traps);
  }

  private drawPreview(a: { x: number; y: number }, b: { x: number; y: number }, engine: MapEditorEngine): void {
    if (!this.previewGraphics) return;
    const cs = engine.cellSize;
    const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
    this.previewGraphics
      .clear()
      .rect(minX * cs, minY * cs, (maxX - minX + 1) * cs, (maxY - minY + 1) * cs)
      .fill({ color: 0xd93a2b, alpha: 0.25 })
      .stroke({ color: 0xd93a2b, width: 2, alpha: 0.9 });
  }
}
