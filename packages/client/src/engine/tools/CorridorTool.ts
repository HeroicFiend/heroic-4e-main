import { Graphics } from 'pixi.js';
import { v4 as uuid } from 'uuid';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { getTheme } from '../../data/themes.js';
import { corridorPath, planCorridor } from '../autoDress.js';
import type { WallSegment, DoorSegment } from '../types.js';

/**
 * Corridor tool: drag between two points to carve an L-shaped hallway.
 * With a theme active it lays the theme floor and wall band; it always
 * walls its open sides, keeps junctions into existing rooms open, and
 * drops an open door wherever it passes through an existing wall.
 */
export class CorridorTool implements EditorToolBase {
  readonly id = 'corridor' as const;
  readonly label = 'Corridor';
  readonly icon = '⌇';
  readonly shortcut = 'n';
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
    const cs = engine.cellSize;

    store.pushUndo();

    const path = corridorPath(this.startCell, endCell)
      .filter((c) => c.x >= 0 && c.y >= 0 && c.x < store.gridWidth && c.y < store.gridHeight);
    this.previewGraphics?.clear();
    this.startCell = null;
    if (path.length === 0) return;

    const theme = store.activeThemeId ? getTheme(store.activeThemeId) : undefined;
    const floorType = theme?.floor ?? store.activeTerrainType;
    const bandType = theme?.wallTexture && !theme.openAir ? `wall:${theme.wallTexture}` : null;
    const isWalkable = (x: number, y: number): boolean => {
      const t = store.tiles[`${x},${y}`];
      return !!t && !t.startsWith('wall:');
    };

    const plan = planCorridor(path, floorType, bandType, isWalkable, store.walls, cs);

    for (const t of plan.floor) store.setTile(t.x, t.y, t.type);
    for (const t of plan.band) {
      if (t.x < 0 || t.y < 0 || t.x >= store.gridWidth || t.y >= store.gridHeight) continue;
      if (!store.tiles[`${t.x},${t.y}`]) store.setTile(t.x, t.y, t.type);
    }

    if (!theme?.openAir) {
      const wallType = theme?.wallType ?? store.activeWallType;
      const newWalls: WallSegment[] = plan.walls.map((w) => ({
        id: uuid(), x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, type: wallType,
      }));
      store.walls.push(...newWalls);
    }

    for (const c of plan.crossings) {
      const door: DoorSegment = {
        id: uuid(),
        wallId: c.wallId,
        position: Math.max(0.05, Math.min(0.95, c.position)),
        type: 'regular',
        state: 'open',
      };
      store.doors.push(door);
    }

    void (async () => {
      await engine.preloadTerrainTextures(store.tiles);
      engine.rebuildTerrain(store.tiles);
      engine.rebuildWalls(store.walls, store.doors);
      engine.rebuildDoors(store.walls, store.doors);
    })();
  }

  private drawPreview(
    start: { x: number; y: number },
    end: { x: number; y: number },
    engine: MapEditorEngine,
  ): void {
    if (!this.previewGraphics) return;
    this.previewGraphics.clear();
    const cs = engine.cellSize;
    for (const c of corridorPath(start, end)) {
      this.previewGraphics
        .rect(c.x * cs, c.y * cs, cs, cs)
        .fill({ color: 0xdaa520, alpha: 0.18 })
        .stroke({ width: 1, color: 0xdaa520, alpha: 0.6 });
    }
  }
}
