import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';

const MAX_FILL_CELLS = 5000;

export class FillTool implements EditorToolBase {
  readonly id = 'fill' as const;
  readonly label = 'Fill';
  readonly icon = '◉';
  readonly shortcut = 'f';
  readonly cursor = 'crosshair';

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0 || !e.cell) return;

    const store = useMapEditorStore();
    const targetType = store.tiles[`${e.cell.x},${e.cell.y}`] ?? 'void';
    const fillType = store.activeTerrainType;

    if (targetType === fillType) return;

    store.pushUndo();

    const visited = new Set<string>();
    const queue: Array<{ x: number; y: number }> = [e.cell];
    let filled = 0;

    while (queue.length > 0 && filled < MAX_FILL_CELLS) {
      const { x, y } = queue.shift()!;
      const key = `${x},${y}`;

      if (visited.has(key)) continue;
      if (x < 0 || x >= engine.gridWidth || y < 0 || y >= engine.gridHeight) continue;

      const cellType = store.tiles[key] ?? 'void';
      if (cellType !== targetType) continue;

      visited.add(key);
      store.setTile(x, y, fillType);
      filled++;

      queue.push(
        { x: x - 1, y },
        { x: x + 1, y },
        { x, y: y - 1 },
        { x, y: y + 1 },
      );
    }

    engine.rebuildTerrain(store.tiles);
  }

  onPointerMove(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    // No hover preview for fill tool
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    // Nothing on release
  }
}
