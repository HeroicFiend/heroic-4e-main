import { confirmDialog, promptDialog } from '../../composables/useConfirmDialog.js';
import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { useMapStamps, type MapStamp } from '../../composables/useMapStamps.js';

/**
 * StampTool — capture a rect of the map as a reusable stamp, or paste an
 * armed stamp (StampsPanel drives the mode). Capture grabs tiles, fully
 * contained walls (+ their doors), objects, terrain markers, and
 * elevations; paste merges them at the clicked cell with fresh ids.
 */
export class StampTool implements EditorToolBase {
  readonly id = 'stamp' as const;
  readonly label = 'Stamp';
  readonly icon = '⧉';
  readonly shortcut = 'y';
  readonly cursor = 'crosshair';

  private dragging = false;
  private startCell: { x: number; y: number } | null = null;
  private preview: Graphics | null = null;

  onActivate(engine: MapEditorEngine): void {
    this.preview = new Graphics();
    engine.uiLayer.addChild(this.preview);
    void useMapStamps().load();
  }

  onDeactivate(engine: MapEditorEngine): void {
    if (this.preview) {
      engine.uiLayer.removeChild(this.preview);
      this.preview.destroy();
      this.preview = null;
    }
    this.dragging = false;
    this.startCell = null;
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!e.cell || e.button !== 0) return;
    const { mode, armed } = useMapStamps();
    if (mode.value === 'paste') {
      if (armed.value) this.paste(armed.value, e.cell, engine);
      return;
    }
    this.dragging = true;
    this.startCell = e.cell;
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.preview || !e.cell) return;
    const cs = engine.cellSize;
    const { mode, armed } = useMapStamps();
    if (mode.value === 'paste' && armed.value) {
      this.preview.clear()
        .rect(e.cell.x * cs, e.cell.y * cs, armed.value.w * cs, armed.value.h * cs)
        .fill({ color: 0x4aa3df, alpha: 0.12 })
        .stroke({ width: 2, color: 0x4aa3df, alpha: 0.85 });
      return;
    }
    if (this.dragging && this.startCell) {
      const minX = Math.min(this.startCell.x, e.cell.x), maxX = Math.max(this.startCell.x, e.cell.x);
      const minY = Math.min(this.startCell.y, e.cell.y), maxY = Math.max(this.startCell.y, e.cell.y);
      this.preview.clear()
        .rect(minX * cs, minY * cs, (maxX - minX + 1) * cs, (maxY - minY + 1) * cs)
        .stroke({ width: 2, color: 0xd8a63c, alpha: 0.9 });
    }
  }

  onPointerUp(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.dragging || !this.startCell) return;
    this.dragging = false;
    this.preview?.clear();
    const endCell = e.cell ?? this.startCell;
    const minX = Math.min(this.startCell.x, endCell.x), maxX = Math.max(this.startCell.x, endCell.x);
    const minY = Math.min(this.startCell.y, endCell.y), maxY = Math.max(this.startCell.y, endCell.y);
    this.startCell = null;
    void this.capture(minX, minY, maxX - minX + 1, maxY - minY + 1, engine);
  }

  private async capture(cx: number, cy: number, w: number, h: number, engine: MapEditorEngine): Promise<void> {
    const store = useMapEditorStore();
    const cs = engine.cellSize;
    const name = await promptDialog({ title: 'Save as a stamp', message: 'A name for this piece of map.', input: { initial: 'Room' }, confirmLabel: 'Save stamp' });
    if (!name?.trim()) return;

    const inRect = (x: number, y: number) => x >= cx && x < cx + w && y >= cy && y < cy + h;
    const tiles: Record<string, string> = {};
    for (const [key, t] of Object.entries(store.tiles)) {
      const [x, y] = key.split(',').map(Number);
      if (inRect(x, y)) tiles[`${x - cx},${y - cy}`] = t;
    }
    const pxMinX = cx * cs, pxMinY = cy * cs, pxMaxX = (cx + w) * cs, pxMaxY = (cy + h) * cs;
    const wallIn = (wl: { x1: number; y1: number; x2: number; y2: number }) =>
      wl.x1 >= pxMinX && wl.x1 <= pxMaxX && wl.y1 >= pxMinY && wl.y1 <= pxMaxY
      && wl.x2 >= pxMinX && wl.x2 <= pxMaxX && wl.y2 >= pxMinY && wl.y2 <= pxMaxY;
    const walls = store.walls.filter(wallIn).map(wl => ({
      ...JSON.parse(JSON.stringify(wl)),
      x1: wl.x1 - pxMinX, y1: wl.y1 - pxMinY, x2: wl.x2 - pxMinX, y2: wl.y2 - pxMinY,
    }));
    const capturedWallIds = new Set(walls.map(wl => wl.id));
    const doors = store.doors.filter(d => capturedWallIds.has(d.wallId))
      .map(d => JSON.parse(JSON.stringify(d)));
    const objects = store.objects
      .filter(o => o.x >= pxMinX && o.x < pxMaxX && o.y >= pxMinY && o.y < pxMaxY)
      .map(o => ({ ...JSON.parse(JSON.stringify(o)), x: o.x - pxMinX, y: o.y - pxMinY }));
    const terrainMarkers = store.terrainMarkers.filter(m => {
      const [x, y] = m.cell.split(',').map(Number);
      return inRect(x, y);
    }).map(m => {
      const [x, y] = m.cell.split(',').map(Number);
      return { ...m, cell: `${x - cx},${y - cy}` };
    });
    const elevations: Record<string, number> = {};
    for (const [key, height] of Object.entries(store.elevations)) {
      const [x, y] = key.split(',').map(Number);
      if (inRect(x, y)) elevations[`${x - cx},${y - cy}`] = height;
    }

    const stamp: MapStamp = {
      name: name.trim(), w, h, tiles, walls, doors, objects, terrainMarkers, elevations,
      createdAt: Date.now(),
    };
    const api = useMapStamps();
    // 0.8.353 (O-OPS-C): a signed-out save threw "Sign in to use stamps" into an unhandled rejection (error report
    // Nov 2, /dm-tools/map-editor) and the person saw nothing. Say it instead.
    try {
      await api.save(stamp);
    } catch (e) {
      await confirmDialog({ title: 'The stamp was not saved', message: e instanceof Error && e.message ? e.message : 'Could not save the stamp.', confirmLabel: 'Close', cancelLabel: '' });
      return;
    }
    api.mode.value = 'paste';
    api.armed.value = api.stamps.value[0];
  }

  private paste(stamp: MapStamp, cell: { x: number; y: number }, engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    const cs = engine.cellSize;
    store.pushUndo();
    for (const [key, t] of Object.entries(stamp.tiles)) {
      const [x, y] = key.split(',').map(Number);
      store.setTile(cell.x + x, cell.y + y, t);
    }
    const idMap = new Map<string, string>();
    for (const wl of stamp.walls) {
      const newId = crypto.randomUUID();
      idMap.set(wl.id, newId);
      store.walls.push({
        ...JSON.parse(JSON.stringify(wl)), id: newId,
        x1: wl.x1 + cell.x * cs, y1: wl.y1 + cell.y * cs,
        x2: wl.x2 + cell.x * cs, y2: wl.y2 + cell.y * cs,
      });
    }
    for (const d of stamp.doors) {
      const wallId = idMap.get(d.wallId);
      if (!wallId) continue;
      store.doors.push({ ...JSON.parse(JSON.stringify(d)), id: crypto.randomUUID(), wallId });
    }
    for (const o of stamp.objects) {
      store.objects.push({
        ...JSON.parse(JSON.stringify(o)), id: crypto.randomUUID(),
        x: o.x + cell.x * cs, y: o.y + cell.y * cs,
      });
    }
    for (const m of stamp.terrainMarkers) {
      const [x, y] = m.cell.split(',').map(Number);
      store.setTerrainMarker(cell.x + x, cell.y + y, m.type);
    }
    for (const [key, height] of Object.entries(stamp.elevations)) {
      const [x, y] = key.split(',').map(Number);
      store.setElevation(cell.x + x, cell.y + y, height);
    }
    engine.rebuildTerrain(store.tiles);
    engine.rebuildWalls(store.walls, store.doors);
    engine.rebuildDoors(store.walls, store.doors);
    void engine.rebuildObjects(store.objects);
    engine.rebuildTerrainMarkers(store.terrainMarkers);
    engine.rebuildElevations(store.elevations);
  }
}
