import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId, TerrainMarker } from '../types.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';

/** Active terrain type selected in TerrainMarkerPanel. Module-level so ToolPanel.vue can set it. */
export let activeTerrainMarkerType: TerrainMarker['type'] = 'difficult';
export function setActiveTerrainMarkerType(t: TerrainMarker['type']): void {
  activeTerrainMarkerType = t;
}

export class TerrainMarkerTool implements EditorToolBase {
  readonly id: EditorToolId = 'terrainMarker';
  readonly label = 'Terrain Marker';
  readonly icon  = '⬦';
  readonly shortcut = 'k';
  readonly cursor   = 'crosshair';

  private preview: Graphics | null = null;
  private isDrawing = false;
  private undoPushed = false;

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

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!e.cell || e.button !== 0) return;
    this.isDrawing = true;
    this.undoPushed = false;
    this.applyAt(e.cell, engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    this.updatePreview(e, engine);
    if (this.isDrawing && e.cell) {
      this.applyAt(e.cell, engine);
    }
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    this.isDrawing = false;
    this.undoPushed = false;
  }

  private applyAt(cell: { x: number; y: number }, engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    if (!this.undoPushed) {
      store.pushUndo();
      this.undoPushed = true;
    }

    const key = `${cell.x},${cell.y}`;
    const existing = store.terrainMarkers.find(m => m.cell === key);

    if (existing && existing.type === activeTerrainMarkerType) {
      // Right-click or re-click same type: remove marker
      store.removeTerrainMarker(cell.x, cell.y);
    } else {
      store.setTerrainMarker(cell.x, cell.y, activeTerrainMarkerType);
    }

    engine.rebuildTerrainMarkers(store.terrainMarkers);
  }

  private updatePreview(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.preview) return;
    this.preview.clear();
    if (!e.cell) return;

    const cs = engine.cellSize;
    const COLORS: Record<string, number> = {
      difficult: 0xe67e22, blocking: 0xe74c3c,
      hindering: 0x2ecc71, challenging: 0x3498db,
      cover: 0x8e6f3e, concealment: 0x9b8ec4,
    };
    const color = COLORS[activeTerrainMarkerType] ?? 0xffffff;

    this.preview
      .rect(e.cell.x * cs, e.cell.y * cs, cs, cs)
      .stroke({ width: 2, color, alpha: 0.8 });
  }
}
