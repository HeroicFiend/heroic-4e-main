import { Graphics } from 'pixi.js';
import { v4 as uuid } from 'uuid';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import type { WallSegment } from '../types.js';
import { getTheme, type MapTheme } from '../../data/themes.js';
import { dressRoom, type RoomRect } from '../autoDress.js';

/** Deterministic seed from a room's position and size (same room → same dressing). */
function roomSeed(r: RoomRect): number {
  return (
    Math.imul(r.minX, 73856093) ^
    Math.imul(r.minY, 19349663) ^
    Math.imul(r.maxX, 83492791) ^
    Math.imul(r.maxY, 0xb1234567)
  ) >>> 0;
}

export class RoomTool implements EditorToolBase {
  readonly id = 'room' as const;
  readonly label = 'Room';
  readonly icon = '⌂';
  readonly shortcut = 'o';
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

    const minX = Math.min(this.startCell.x, endCell.x);
    const maxX = Math.max(this.startCell.x, endCell.x);
    const minY = Math.min(this.startCell.y, endCell.y);
    const maxY = Math.max(this.startCell.y, endCell.y);
    const rect: RoomRect = { minX, minY, maxX, maxY };

    const theme = store.activeThemeId ? getTheme(store.activeThemeId) : undefined;

    // Create 4 wall segments along the room perimeter (in world pixels).
    // Open-air themes (outdoor clearings) get no walls at all.
    if (!theme?.openAir) {
      const left   = minX * cs;
      const right  = (maxX + 1) * cs;
      const top    = minY * cs;
      const bottom = (maxY + 1) * cs;
      const wallType = theme?.wallType ?? store.activeWallType;

      const newWalls: WallSegment[] = [
        { id: uuid(), x1: left,  y1: top,    x2: right, y2: top,    type: wallType },
        { id: uuid(), x1: right, y1: top,    x2: right, y2: bottom, type: wallType },
        { id: uuid(), x1: right, y1: bottom, x2: left,  y2: bottom, type: wallType },
        { id: uuid(), x1: left,  y1: bottom, x2: left,  y2: top,    type: wallType },
      ];
      store.walls.push(...newWalls);
    }
    this.previewGraphics?.clear();

    if (theme) {
      // Smart-assisted: floor material + scattered props for the theme.
      void this.dressRoomWithTheme(theme, rect, engine);
    } else {
      // Plain fill with the currently selected terrain.
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          store.setTile(x, y, store.activeTerrainType);
        }
      }
      engine.rebuildTerrain(store.tiles);
    }

    engine.rebuildWalls(store.walls, store.doors);
    this.startCell = null;
  }

  /** Apply a theme's floor, wall band, and composed props to a freshly drawn room. */
  private async dressRoomWithTheme(
    theme: MapTheme,
    rect: RoomRect,
    engine: MapEditorEngine,
  ): Promise<void> {
    const store = useMapEditorStore();
    const result = dressRoom(theme, rect, {
      seed: roomSeed(rect),
      furnish: store.furnishLevel,
      gridW: store.gridWidth,
      gridH: store.gridHeight,
    });

    for (const t of result.floor) {
      store.setTile(t.x, t.y, t.type);
    }
    // Wall band: only claim cells that are still void, so adjacent rooms'
    // floors are never overwritten.
    for (const t of result.wallRing) {
      if (!store.tiles[`${t.x},${t.y}`]) store.setTile(t.x, t.y, t.type);
    }
    await engine.preloadTerrainTextures(store.tiles);
    engine.rebuildTerrain(store.tiles);

    const objs = await engine.buildDressingObjects(result.props);
    for (const o of objs) store.addObject(o);
    await engine.rebuildObjects(store.objects);

    // Lit props (braziers, campfires) emit real light so lighting preview
    // and VTT fog work on dressed rooms out of the box.
    const cs = engine.cellSize;
    for (const p of result.props) {
      if (p.category !== 'lighting' || !/fire|campfire|bonfire|candelabra/.test(p.assetPath)) continue;
      store.addLight({
        id: crypto.randomUUID(),
        x: (p.cx + p.sizeCells / 2) * cs,
        y: (p.cy + p.sizeCells / 2) * cs,
        radius: 4,
        color: 0xffb066,
        intensity: 0.85,
        animation: 'flicker',
      });
    }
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

    const rx = minX * cs;
    const ry = minY * cs;
    const rw = (maxX - minX + 1) * cs;
    const rh = (maxY - minY + 1) * cs;

    // Interior fill
    this.previewGraphics
      .rect(rx, ry, rw, rh)
      .fill({ color: 0xffffff, alpha: 0.08 });

    // Wall border (gold)
    this.previewGraphics
      .rect(rx, ry, rw, rh)
      .stroke({ width: 3, color: 0xdaa520, alpha: 0.8 });
  }
}
