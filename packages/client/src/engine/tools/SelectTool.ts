import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import type { PlacedObject, WallSegment, MapToken } from '../types.js';
import { CREATURE_SIZE_CELLS } from '../types.js';

type SelectState = 'idle' | 'box-selecting' | 'dragging' | 'resizing' | 'rotating' | 'dragging-token';

interface SelectHandle {
  position: 'nw' | 'ne' | 'sw' | 'se' | 'rotate';
  x: number;
  y: number;
}

export class SelectTool implements EditorToolBase {
  readonly id = 'select' as const;
  readonly label = 'Select';
  readonly icon = '↖';
  readonly shortcut = 'v';
  readonly cursor = 'default';

  private state: SelectState = 'idle';
  private selectionRect: Graphics | null = null;
  private handleGraphics: Graphics | null = null;
  private boxStart: { x: number; y: number } | null = null;
  private dragStart: { x: number; y: number } | null = null;
  private resizeOrig: { x: number; y: number; w: number; h: number } | null = null;
  private dragOrigPositions = new Map<string, { x: number; y: number }>();
  /** Token drag: grab offset from the token's top-left, in world px. */
  private dragTokenGrab: { id: string; dx: number; dy: number } | null = null;
  private activeHandle: SelectHandle | null = null;
  private currentHandles: SelectHandle[] = [];

  onActivate(engine: MapEditorEngine): void {
    this.selectionRect = new Graphics();
    this.handleGraphics = new Graphics();
    engine.uiLayer.addChild(this.selectionRect, this.handleGraphics);
  }

  onDeactivate(engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    store.selectedObjectIds = [];
    store.selectedWallIds = [];
    if (this.selectionRect) {
      engine.uiLayer.removeChild(this.selectionRect);
      this.selectionRect.destroy();
      this.selectionRect = null;
    }
    if (this.handleGraphics) {
      engine.uiLayer.removeChild(this.handleGraphics);
      this.handleGraphics.destroy();
      this.handleGraphics = null;
    }
    this.state = 'idle';
    this.currentHandles = [];
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0) return;
    const store = useMapEditorStore();

    // 1. Check handle hit
    const handle = this.hitTestHandles(e.worldX, e.worldY);
    if (handle) {
      this.activeHandle = handle;
      this.state = handle.position === 'rotate' ? 'rotating' : 'resizing';
      // Snapshot grab point + geometry — resize math works from these, not
      // from the live (already-mutated) object. Without this, dx was always
      // 0 and corner-resize silently did nothing (a user's rain stamp).
      this.dragStart = { x: e.worldX, y: e.worldY };
      const sel = store.selectedObjectIds.length === 1
        ? store.objects.find(o => o.id === store.selectedObjectIds[0])
        : undefined;
      this.resizeOrig = sel
        ? { x: sel.x, y: sel.y, w: sel.width, h: sel.height }
        : null;
      store.pushUndo();
      return;
    }

    // 1.5. Check token hit — tokens render ABOVE objects, so they claim
    // the click first. Dragging moves the token cell-by-cell (
    // placed tokens were unmovable outside WASD, which nobody found).
    const hitToken = this.hitTestToken(e.worldX, e.worldY, engine, store);
    if (hitToken) {
      store.selectedTokenId = hitToken.id;
      this.state = 'dragging-token';
      this.dragTokenGrab = {
        id: hitToken.id,
        dx: e.worldX - hitToken.x * engine.cellSize,
        dy: e.worldY - hitToken.y * engine.cellSize,
      };
      store.pushUndo();
      return;
    }

    // 2. Check object hit
    const hitObj = this.hitTestObject(e.worldX, e.worldY, store);
    if (hitObj) {
      if (e.shiftKey) {
        const idx = store.selectedObjectIds.indexOf(hitObj.id);
        if (idx >= 0) store.selectedObjectIds.splice(idx, 1);
        else store.selectedObjectIds.push(hitObj.id);
      } else if (!store.selectedObjectIds.includes(hitObj.id)) {
        store.selectedObjectIds = [hitObj.id];
        store.selectedWallIds = [];
      }
      this.state = 'dragging';
      this.dragStart = { x: e.worldX, y: e.worldY };
      this.dragOrigPositions.clear();
      for (const id of store.selectedObjectIds) {
        const obj = store.objects.find(o => o.id === id);
        if (obj) this.dragOrigPositions.set(id, { x: obj.x, y: obj.y });
      }
      store.pushUndo();
      this.drawHandles(engine);
      return;
    }

    // 2.5. Check wall segment hit — walls are line segments, not objects, so
    // they never appear in hitTestObject. Selecting them here is what lets
    // Delete work straight from the map instead of via the layer tree.
    const hitWall = this.hitTestWall(e.worldX, e.worldY, store, engine);
    if (hitWall) {
      if (e.shiftKey) {
        const idx = store.selectedWallIds.indexOf(hitWall.id);
        if (idx >= 0) store.selectedWallIds.splice(idx, 1);
        else store.selectedWallIds.push(hitWall.id);
      } else {
        store.selectedWallIds = [hitWall.id];
        store.selectedObjectIds = [];
      }
      this.drawHandles(engine);
      return;
    }

    // 3. Box select start
    if (!e.shiftKey) { store.selectedObjectIds = []; store.selectedWallIds = []; }
    this.state = 'box-selecting';
    this.boxStart = { x: e.worldX, y: e.worldY };
    this.drawHandles(engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    switch (this.state) {
      case 'box-selecting':
        if (this.boxStart) this.drawSelectionBox(this.boxStart, { x: e.worldX, y: e.worldY });
        break;
      case 'dragging':
        if (this.dragStart) this.moveSelected(e.worldX, e.worldY, engine, store);
        break;
      case 'dragging-token':
        this.moveDraggedToken(e.worldX, e.worldY, engine, store);
        break;
      case 'resizing':
        this.resizeSelected(e.worldX, e.worldY, engine, store);
        break;
      case 'rotating':
        this.rotateSelected(e.worldX, e.worldY, engine, store);
        break;
    }
  }

  onPointerUp(e: ToolPointerEvent, engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    switch (this.state) {
      case 'box-selecting':
        if (this.boxStart) this.finishBoxSelect(this.boxStart, { x: e.worldX, y: e.worldY }, store);
        this.selectionRect?.clear();
        break;
      case 'dragging':
        // Shift held = free-place (skip grid snap)
        if (store.snapToGrid && !e.shiftKey) this.snapSelectedToGrid(engine, store);
        break;
    }
    this.state = 'idle';
    this.boxStart = null;
    this.dragStart = null;
    this.resizeOrig = null;
    this.dragTokenGrab = null;
    this.activeHandle = null;
    this.drawHandles(engine);
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  private hitTestToken(
    worldX: number, worldY: number,
    engine: MapEditorEngine,
    store: ReturnType<typeof useMapEditorStore>,
  ): MapToken | null {
    const cs = engine.cellSize;
    for (let i = store.tokens.length - 1; i >= 0; i--) {
      const t = store.tokens[i];
      const cells = CREATURE_SIZE_CELLS[t.size] ?? 1;
      const px = t.x * cs; const py = t.y * cs; const span = cells * cs;
      if (worldX >= px && worldX <= px + span && worldY >= py && worldY <= py + span) return t;
    }
    return null;
  }

  private moveDraggedToken(
    worldX: number, worldY: number,
    engine: MapEditorEngine,
    store: ReturnType<typeof useMapEditorStore>,
  ): void {
    const grab = this.dragTokenGrab;
    if (!grab) return;
    const token = store.tokens.find(t => t.id === grab.id);
    if (!token) return;
    const cs = engine.cellSize;
    const cells = CREATURE_SIZE_CELLS[token.size] ?? 1;
    // Tokens live on grid cells — snap the dragged top-left to the cell
    // under the cursor (minus grab offset), clamped to the grid.
    const nx = Math.round((worldX - grab.dx) / cs);
    const ny = Math.round((worldY - grab.dy) / cs);
    const cx = Math.min(Math.max(nx, 0), Math.max(0, store.gridWidth - cells));
    const cy = Math.min(Math.max(ny, 0), Math.max(0, store.gridHeight - cells));
    if (cx !== token.x || cy !== token.y) {
      // The dragger is watching this motion happen under their pointer —
      // replaying it as a lerp would make the token trail the cursor.
      // Other clients still get the glide when the move syncs to them.
      engine.suppressNextMoveFx(token.id);
      store.updateToken(token.id, { x: cx, y: cy });
    }
  }

  private hitTestObject(worldX: number, worldY: number, store: ReturnType<typeof useMapEditorStore>): PlacedObject | null {
    for (let i = store.objects.length - 1; i >= 0; i--) {
      const obj = store.objects[i];
      if (obj.locked) continue;
      // obj.x/y is the CENTER point (anchor 0.5)
      const halfW = obj.width / 2;
      const halfH = obj.height / 2;
      if (worldX >= obj.x - halfW && worldX <= obj.x + halfW &&
          worldY >= obj.y - halfH && worldY <= obj.y + halfH) {
        return obj;
      }
    }
    return null;
  }

  private hitTestWall(worldX: number, worldY: number, store: ReturnType<typeof useMapEditorStore>, engine: MapEditorEngine): WallSegment | null {
    // Screen-constant tolerance: a fixed 8 WORLD px shrank to ~4 clickable
    // screen px zoomed out — walls felt unselectable (audit; DoorTool
    // already divides by scale). Clamped so extreme zoom-out doesn't make
    // every click a wall click.
    const tol = 8 / Math.min(Math.max(engine.getScale(), 0.35), 2);
    for (let i = store.walls.length - 1; i >= 0; i--) {
      const w = store.walls[i];
      if (w.locked || w.visible === false) continue;
      if (this.distToSegment(worldX, worldY, w.x1, w.y1, w.x2, w.y2) <= tol) return w;
    }
    return null;
  }

  private distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    const dx = x2 - x1, dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    const cx = x1 + t * dx, cy = y1 + t * dy;
    return Math.hypot(px - cx, py - cy);
  }

  private hitTestHandles(worldX: number, worldY: number): SelectHandle | null {
    for (const handle of this.currentHandles) {
      const radius = 8;
      if (Math.abs(worldX - handle.x) <= radius && Math.abs(worldY - handle.y) <= radius) {
        return handle;
      }
    }
    return null;
  }

  private drawSelectionBox(start: { x: number; y: number }, end: { x: number; y: number }): void {
    if (!this.selectionRect) return;
    this.selectionRect.clear();
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x);
    const h = Math.abs(end.y - start.y);
    this.selectionRect
      .rect(x, y, w, h)
      .fill({ color: 0x4488ff, alpha: 0.1 })
      .stroke({ width: 1, color: 0x4488ff, alpha: 0.6 });
  }

  private finishBoxSelect(
    start: { x: number; y: number },
    end: { x: number; y: number },
    store: ReturnType<typeof useMapEditorStore>,
  ): void {
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);
    const selected = store.objects.filter(obj => {
      if (obj.locked) return false;
      const halfW = obj.width / 2;
      const halfH = obj.height / 2;
      return (obj.x + halfW) >= minX && (obj.x - halfW) <= maxX &&
             (obj.y + halfH) >= minY && (obj.y - halfH) <= maxY;
    });
    store.selectedObjectIds = selected.map(o => o.id);
    // Walls join the box selection when both endpoints fall inside the box.
    store.selectedWallIds = store.walls
      .filter(w => !w.locked && w.visible !== false &&
        w.x1 >= minX && w.x1 <= maxX && w.y1 >= minY && w.y1 <= maxY &&
        w.x2 >= minX && w.x2 <= maxX && w.y2 >= minY && w.y2 <= maxY)
      .map(w => w.id);
  }

  private moveSelected(
    worldX: number,
    worldY: number,
    engine: MapEditorEngine,
    store: ReturnType<typeof useMapEditorStore>,
  ): void {
    if (!this.dragStart) return;
    const dx = worldX - this.dragStart.x;
    const dy = worldY - this.dragStart.y;
    for (const id of store.selectedObjectIds) {
      const obj = store.objects.find(o => o.id === id);
      const orig = this.dragOrigPositions.get(id);
      if (obj && orig) {
        obj.x = orig.x + dx;
        obj.y = orig.y + dy;
      }
    }
    this.drawHandles(engine);
  }

  private snapSelectedToGrid(engine: MapEditorEngine, store: ReturnType<typeof useMapEditorStore>): void {
    const cs = engine.cellSize;
    for (const id of store.selectedObjectIds) {
      const obj = store.objects.find(o => o.id === id);
      if (obj) {
        obj.x = Math.round(obj.x / cs) * cs;
        obj.y = Math.round(obj.y / cs) * cs;
      }
    }
  }

  private resizeSelected(
    worldX: number,
    worldY: number,
    engine: MapEditorEngine,
    store: ReturnType<typeof useMapEditorStore>,
  ): void {
    if (!this.activeHandle || !this.dragStart || !this.resizeOrig) return;
    const handle = this.activeHandle;
    // Only resize when a single object is selected (multi-object resize via drag)
    if (store.selectedObjectIds.length !== 1) return;

    const obj = store.objects.find(o => o.id === store.selectedObjectIds[0]);
    if (!obj) return;

    // All math from the grab-time snapshot: live obj values mutate every
    // move, so deriving from them compounds per-frame.
    const orig = this.resizeOrig;
    const dx = worldX - this.dragStart.x;
    const dy = worldY - this.dragStart.y;
    const pos = handle.position;

    let newW = orig.w;
    let newH = orig.h;
    if (pos.includes('e')) newW = Math.max(8, orig.w + dx);
    if (pos.includes('w')) newW = Math.max(8, orig.w - dx);
    if (pos.includes('s')) newH = Math.max(8, orig.h + dy);
    if (pos.includes('n')) newH = Math.max(8, orig.h - dy);

    obj.width = newW;
    obj.height = newH;

    // x/y is the CENTER: the grabbed edge follows the cursor while the
    // opposite edge stays put, so the center shifts by half the delta
    // toward the grabbed side.
    obj.x = orig.x
      + (pos.includes('e') ? (newW - orig.w) / 2 : pos.includes('w') ? -(newW - orig.w) / 2 : 0);
    obj.y = orig.y
      + (pos.includes('s') ? (newH - orig.h) / 2 : pos.includes('n') ? -(newH - orig.h) / 2 : 0);

    this.drawHandles(engine);
  }

  private rotateSelected(
    worldX: number,
    worldY: number,
    engine: MapEditorEngine,
    store: ReturnType<typeof useMapEditorStore>,
  ): void {
    if (store.selectedObjectIds.length !== 1) return;
    const obj = store.objects.find(o => o.id === store.selectedObjectIds[0]);
    if (!obj) return;

    // Angle from object center to cursor
    const angle = Math.atan2(worldY - obj.y, worldX - obj.x) + Math.PI / 2;
    obj.rotation = angle;
    this.drawHandles(engine);
  }

  drawHandles(engine: MapEditorEngine): void {
    if (!this.handleGraphics) return;
    this.handleGraphics.clear();
    this.currentHandles = [];

    const store = useMapEditorStore();

    // Selected wall segments: thick highlight along the segment (no
    // resize/rotate handles — walls are select + delete only for now).
    for (const id of store.selectedWallIds) {
      const w = store.walls.find(x => x.id === id);
      if (!w) continue;
      this.handleGraphics
        .moveTo(w.x1, w.y1)
        .lineTo(w.x2, w.y2)
        .stroke({ width: 6, color: 0x4488ff, alpha: 0.5 });
    }

    if (store.selectedObjectIds.length === 0) return;

    // Compute bounding box of selected objects
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const id of store.selectedObjectIds) {
      const obj = store.objects.find(o => o.id === id);
      if (!obj) continue;
      // obj.x/y is CENTER — compute corners
      minX = Math.min(minX, obj.x - obj.width / 2);
      minY = Math.min(minY, obj.y - obj.height / 2);
      maxX = Math.max(maxX, obj.x + obj.width / 2);
      maxY = Math.max(maxY, obj.y + obj.height / 2);
    }
    if (!isFinite(minX)) return;

    // Bounding box outline
    this.handleGraphics
      .rect(minX, minY, maxX - minX, maxY - minY)
      .stroke({ width: 1.5, color: 0x4488ff, alpha: 0.8 });

    // Corner handles
    const hs = 8;
    const corners: Array<{ pos: SelectHandle['position']; x: number; y: number }> = [
      { pos: 'nw', x: minX, y: minY },
      { pos: 'ne', x: maxX, y: minY },
      { pos: 'sw', x: minX, y: maxY },
      { pos: 'se', x: maxX, y: maxY },
    ];
    for (const c of corners) {
      this.handleGraphics
        .rect(c.x - hs / 2, c.y - hs / 2, hs, hs)
        .fill({ color: 0xffffff })
        .stroke({ width: 1, color: 0x4488ff });
      this.currentHandles.push({ position: c.pos, x: c.x, y: c.y });
    }

    // Rotation handle
    const cx = (minX + maxX) / 2;
    this.handleGraphics
      .moveTo(cx, minY)
      .lineTo(cx, minY - 20)
      .stroke({ width: 1, color: 0x4488ff, alpha: 0.6 });
    this.handleGraphics
      .circle(cx, minY - 20, 5)
      .fill({ color: 0xffffff })
      .stroke({ width: 1, color: 0x4488ff });
    this.currentHandles.push({ position: 'rotate', x: cx, y: minY - 20 });
  }
}
