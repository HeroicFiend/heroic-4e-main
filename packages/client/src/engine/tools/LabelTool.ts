import { confirmDialog, promptDialog } from '../../composables/useConfirmDialog.js';
import { Graphics, Text } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import type { EditorToolId, MapLabel } from '../types.js';

export class LabelTool implements EditorToolBase {
  readonly id: EditorToolId = 'label';
  readonly label = 'Text Label';
  readonly icon = 'Aa';
  readonly shortcut = 't';
  readonly cursor = 'text';

  private preview: Text | null = null;

  onActivate(engine: MapEditorEngine): void {
    // Show a faint preview text that follows the cursor
    this.preview = new Text({
      text: 'Click to place text',
      style: { fontSize: 14, fill: 0xffffff, fontWeight: 'bold' },
    });
    this.preview.alpha = 0.4;
    engine.uiLayer.addChild(this.preview);
  }

  onDeactivate(engine: MapEditorEngine): void {
    if (this.preview) {
      engine.uiLayer.removeChild(this.preview);
      this.preview.destroy();
      this.preview = null;
    }
  }

  async onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): Promise<void> {
    if (e.button !== 0) return;
    const store = useMapEditorStore();

    // Update 2 (D6): asked in the site's own dialogs (they were three browser boxes in a row).
    const text = await promptDialog({ title: 'New label', message: 'The words to put on the map.', input: {}, confirmLabel: 'Next' });
    if (!text?.trim()) return;

    // Size is per-label (default 14px unreadable zoomed out — room
    // names want big type, combat notes small). Prompt chain matches the
    // tool's existing prompt/confirm UX; blank keeps the default.
    const sizeRaw = await promptDialog({ title: 'Label size', message: 'In pixels: 14 is a small note, 32 a room name, 64 an area title.', input: { initial: '14' }, confirmLabel: 'Next' });
    if (sizeRaw === null) return;
    const fontSize = Math.max(8, Math.min(200, parseInt(sizeRaw, 10) || 14));

    const cs = engine.cellSize;
    let x: number, y: number;
    if (e.shiftKey) {
      x = e.worldX;
      y = e.worldY;
    } else {
      x = Math.floor(e.worldX / cs) * cs;
      y = Math.floor(e.worldY / cs) * cs;
    }

    const dmOnly = await confirmDialog({ title: 'Who sees this label?', message: 'A DM-only note is hidden from the players at the table.', confirmLabel: 'Only the DM', cancelLabel: 'Everyone' });

    const label: MapLabel = {
      id: crypto.randomUUID(),
      x,
      y,
      text: text.trim(),
      fontSize,
      color: 0xffffff,
      ...(dmOnly ? { dmOnly: true } : {}),
    };

    store.pushUndo();
    store.labels.push(label);
    engine.rebuildLabels(store.labels);
  }

  onPointerMove(e: ToolPointerEvent, _engine: MapEditorEngine): void {
    if (this.preview) {
      this.preview.position.set(e.worldX + 12, e.worldY - 8);
    }
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    // Click-based tool
  }
}
