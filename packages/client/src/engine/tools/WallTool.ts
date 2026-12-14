import { Graphics, Text } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import {
  snapToIntersection,
  findNearestWall,
  findNearestEndpoint,
  splitWall,
} from '../WallGeometry.js';
import type { WallSegment, PlacedObject } from '../types.js';
import { wallAngle, wallLength } from '../WallGeometry.js';

export class WallTool implements EditorToolBase {
  readonly id = 'wall' as const;
  readonly label = 'Wall';
  readonly icon = '│';
  readonly shortcut = 'w';
  readonly cursor = 'crosshair';

  // ── Drawing state ──────────────────────────────────────────────────────────
  private startPoint: { x: number; y: number } | null = null;
  private previewGraphics: Graphics | null = null;
  private endpointDots: Graphics | null = null;
  private hint: Text | null = null;

  // Walls snap to HALF-cell points: full grid intersections plus edge
  // midpoints, so a chamfer can cut across the middle of a square's sides —
  // the exact diagonal geometry a user asked for (tracker l61hr8aP). The
  // whole rules stack (ruler crossing, LoS raycast, door apertures) is
  // geometric and angle-agnostic, so any-angle walls Just Work.
  private snapStep(cs: number): number { return cs / 2; }

  // ── Selection / editing state ──────────────────────────────────────────────
  private selectedWallId: string | null = null;
  private draggingEndpoint: { wallId: string; endpoint: 'start' | 'end' } | null = null;
  private selectedWallGraphics: Graphics | null = null;

  private readonly WALL_HIT_DISTANCE = 8;
  private readonly ENDPOINT_HIT_DISTANCE = 10;

  onActivate(engine: MapEditorEngine): void {
    this.previewGraphics = new Graphics();
    this.endpointDots = new Graphics();
    this.selectedWallGraphics = new Graphics();
    engine.uiLayer.addChild(this.previewGraphics, this.endpointDots, this.selectedWallGraphics);
    // Faint cursor hint (same idiom as the label tool's preview) — walls
    // going any angle was invisible before this existed.
    this.hint = new Text({
      text: 'any angle · half-square snap · Ctrl chains · Shift free',
      style: { fontSize: 12, fill: 0xffffff, fontWeight: 'bold' },
    });
    this.hint.alpha = 0.45;
    engine.uiLayer.addChild(this.hint);
    this.drawEndpointDots(engine);
  }

  onDeactivate(engine: MapEditorEngine): void {
    this.cancel();
    this.selectedWallId = null;
    for (const g of [this.previewGraphics, this.endpointDots, this.selectedWallGraphics]) {
      if (g) {
        engine.uiLayer.removeChild(g);
        g.destroy();
      }
    }
    this.previewGraphics = null;
    this.endpointDots = null;
    this.selectedWallGraphics = null;
    if (this.hint) {
      engine.uiLayer.removeChild(this.hint);
      this.hint.destroy();
      this.hint = null;
    }
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button === 2) {
      // Right-click: show context menu for selected wall, or cancel drawing
      if (this.selectedWallId) {
        this.showWallContextMenu(e, engine);
      } else {
        this.cancel();
        this.previewGraphics?.clear();
      }
      return;
    }

    if (e.button !== 0) return;

    const store = useMapEditorStore();
    const cs = engine.cellSize;

    // If not currently drawing, check for endpoint/wall hit first
    if (!this.startPoint) {
      const endpointHit = findNearestEndpoint(
        e.worldX, e.worldY, store.walls, this.ENDPOINT_HIT_DISTANCE / engine.getScale(),
      );
      if (endpointHit) {
        this.draggingEndpoint = { wallId: endpointHit.wall.id, endpoint: endpointHit.endpoint };
        store.pushUndo();
        this.selectedWallId = endpointHit.wall.id;
        this.highlightWall(engine);
        return;
      }

      const wallHit = findNearestWall(
        e.worldX, e.worldY, store.walls, this.WALL_HIT_DISTANCE / engine.getScale(),
      );
      if (wallHit) {
        this.selectedWallId = wallHit.wall.id;
        this.highlightWall(engine);
        return;
      }
    }

    // Not hitting existing wall: proceed with wall drawing
    let px = e.worldX;
    let py = e.worldY;
    if (!e.shiftKey) {
      px = snapToIntersection(px, this.snapStep(cs));
      py = snapToIntersection(py, this.snapStep(cs));
    }

    // Deselect any selected wall
    this.selectedWallId = null;
    this.highlightWall(engine);

    if (!this.startPoint) {
      this.startPoint = { x: px, y: py };
    } else {
      const wall: WallSegment = {
        id: crypto.randomUUID(),
        x1: this.startPoint.x,
        y1: this.startPoint.y,
        x2: px,
        y2: py,
        type: store.activeWallType,
      };

      // Don't create zero-length walls
      if (wall.x1 === wall.x2 && wall.y1 === wall.y2) return;

      store.pushUndo();
      store.walls.push(wall);

      // Auto-place wall style asset along the segment
      if (store.activeWallStyle) {
        const midX = (wall.x1 + wall.x2) / 2;
        const midY = (wall.y1 + wall.y2) / 2;
        const angle = wallAngle(wall);
        const len = wallLength(wall);
        const obj: PlacedObject = {
          id: crypto.randomUUID(),
          assetPath: `walls/${store.activeWallStyle}`,
          x: midX,
          y: midY,
          width: len,
          height: engine.cellSize * 0.35,
          rotation: angle,
          flipX: false,
          flipY: false,
          tint: 0xffffff,
          opacity: 1,
          locked: false,
        };
        store.addObject(obj);
        void engine.rebuildObjects(store.objects);
      }

      engine.rebuildWalls(store.walls, store.doors);

      if (e.ctrlKey) {
        // Chain mode: end point becomes start of next segment
        this.startPoint = { x: px, y: py };
      } else {
        this.startPoint = null;
      }

      this.drawEndpointDots(engine);
    }
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    // Endpoint dragging
    if (this.draggingEndpoint) {
      const store = useMapEditorStore();
      const cs = engine.cellSize;
      const wall = store.walls.find(w => w.id === this.draggingEndpoint!.wallId);
      if (!wall) return;

      let px = e.worldX;
      let py = e.worldY;
      if (!e.shiftKey) {
        px = snapToIntersection(px, this.snapStep(cs));
        py = snapToIntersection(py, this.snapStep(cs));
      }

      if (this.draggingEndpoint.endpoint === 'start') {
        wall.x1 = px;
        wall.y1 = py;
      } else {
        wall.x2 = px;
        wall.y2 = py;
      }

      engine.rebuildWalls(store.walls, store.doors);
      this.highlightWall(engine);
      return;
    }

    // Preview line while drawing
    if (!this.previewGraphics) return;
    this.previewGraphics.clear();

    const store = useMapEditorStore();
    const cs = engine.cellSize;

    let px = e.worldX;
    let py = e.worldY;
    if (!e.shiftKey) {
      px = snapToIntersection(px, this.snapStep(cs));
      py = snapToIntersection(py, this.snapStep(cs));
    }

    if (this.startPoint) {
      const color = this.getWallColor(store.activeWallType);
      const isDashed = store.activeWallType === 'invisible' || store.activeWallType === 'ethereal';

      if (isDashed) {
        this.drawDashedLine(
          this.previewGraphics,
          this.startPoint.x, this.startPoint.y,
          px, py,
          color, 0.6,
        );
      } else {
        this.previewGraphics
          .moveTo(this.startPoint.x, this.startPoint.y)
          .lineTo(px, py)
          .stroke({ width: 3, color, alpha: 0.6 });
      }

      // Start point dot
      this.previewGraphics
        .circle(this.startPoint.x, this.startPoint.y, 4)
        .fill({ color: 0xffffff });
    }

    // Cursor snap indicator
    this.previewGraphics
      .circle(px, py, 3)
      .fill({ color: 0xffffff, alpha: 0.8 });

    if (this.hint) this.hint.position.set(e.worldX + 14, e.worldY + 14);
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    if (this.draggingEndpoint) {
      this.draggingEndpoint = null;
    }
  }

  /** Cancel the current wall being drawn. */
  cancel(): void {
    this.startPoint = null;
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private getWallColor(type: string): number {
    switch (type) {
      case 'normal':    return 0xdaa520;
      case 'terrain':   return 0x40a040;
      case 'invisible': return 0x4060d0;
      case 'ethereal':  return 0xa040d0;
      default:          return 0xdaa520;
    }
  }

  private drawDashedLine(
    g: Graphics,
    x1: number, y1: number,
    x2: number, y2: number,
    color: number, alpha: number,
    dashLength = 8, gapLength = 6,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.sqrt(dx * dx + dy * dy);
    if (length === 0) return;

    const nx = dx / length;
    const ny = dy / length;
    let drawn = 0;
    let drawing = true;

    while (drawn < length) {
      const segLen = drawing ? dashLength : gapLength;
      const end = Math.min(drawn + segLen, length);

      if (drawing) {
        g.moveTo(x1 + nx * drawn, y1 + ny * drawn)
         .lineTo(x1 + nx * end, y1 + ny * end)
         .stroke({ width: 2, color, alpha });
      }

      drawn = end;
      drawing = !drawing;
    }
  }

  private drawEndpointDots(engine: MapEditorEngine): void {
    if (!this.endpointDots) return;
    this.endpointDots.clear();

    const store = useMapEditorStore();
    const points = new Set<string>();

    for (const wall of store.walls) {
      points.add(`${wall.x1},${wall.y1}`);
      points.add(`${wall.x2},${wall.y2}`);
    }

    for (const key of points) {
      const [x, y] = key.split(',').map(Number);
      this.endpointDots
        .circle(x, y, 3)
        .fill({ color: 0xffffff, alpha: 0.4 });
    }
  }

  private highlightWall(engine: MapEditorEngine): void {
    if (!this.selectedWallGraphics) return;
    this.selectedWallGraphics.clear();
    if (!this.selectedWallId) return;

    const store = useMapEditorStore();
    const wall = store.walls.find(w => w.id === this.selectedWallId);
    if (!wall) return;

    // Blue glow behind selected wall
    this.selectedWallGraphics
      .moveTo(wall.x1, wall.y1)
      .lineTo(wall.x2, wall.y2)
      .stroke({ width: 8, color: 0x4488ff, alpha: 0.3 });

    // Endpoint circles
    this.selectedWallGraphics
      .circle(wall.x1, wall.y1, 5)
      .fill({ color: 0x4488ff })
      .stroke({ width: 1, color: 0xffffff });
    this.selectedWallGraphics
      .circle(wall.x2, wall.y2, 5)
      .fill({ color: 0x4488ff })
      .stroke({ width: 1, color: 0xffffff });
  }

  private showWallContextMenu(e: ToolPointerEvent, engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    const wall = store.walls.find(w => w.id === this.selectedWallId);
    if (!wall) return;

    const items = [
      {
        label: 'Normal Wall',
        action: () => {
          store.pushUndo();
          wall.type = 'normal';
          engine.rebuildWalls(store.walls, store.doors);
        },
      },
      {
        label: 'Terrain Wall',
        action: () => {
          store.pushUndo();
          wall.type = 'terrain';
          engine.rebuildWalls(store.walls, store.doors);
        },
      },
      {
        label: 'Invisible Wall',
        action: () => {
          store.pushUndo();
          wall.type = 'invisible';
          engine.rebuildWalls(store.walls, store.doors);
        },
      },
      {
        label: 'Ethereal Wall',
        action: () => {
          store.pushUndo();
          wall.type = 'ethereal';
          engine.rebuildWalls(store.walls, store.doors);
        },
      },
      { label: '', separator: true, action: () => {} },
      {
        label: 'Split Wall Here',
        action: () => {
          const hit = findNearestWall(e.worldX, e.worldY, [wall], Infinity);
          if (!hit) return;
          store.pushUndo();
          const [a, b] = splitWall(wall, hit.t);
          const idx = store.walls.findIndex(w => w.id === wall.id);
          store.walls.splice(idx, 1, a, b);
          engine.rebuildWalls(store.walls, store.doors);
          this.selectedWallId = null;
          this.highlightWall(engine);
        },
      },
      {
        label: 'Place Door Here',
        action: () => {
          const hit = findNearestWall(e.worldX, e.worldY, [wall], Infinity);
          if (!hit) return;
          store.pushUndo();
          store.doors.push({
            id: crypto.randomUUID(),
            wallId: wall.id,
            position: Math.max(0.1, Math.min(0.9, hit.t)),
            type: store.activeDoorType,
            state: 'closed',
          });
          engine.rebuildWalls(store.walls, store.doors);
          engine.rebuildDoors(store.walls, store.doors);
        },
      },
      { label: '', separator: true, action: () => {} },
      {
        label: 'Delete Wall',
        danger: true,
        action: () => {
          store.pushUndo();
          store.walls = store.walls.filter(w => w.id !== wall.id);
          store.doors = store.doors.filter(d => d.wallId !== wall.id);
          engine.rebuildWalls(store.walls, store.doors);
          engine.rebuildDoors(store.walls, store.doors);
          this.selectedWallId = null;
          this.highlightWall(engine);
        },
      },
    ];

    engine.emitContextMenu(e.raw.clientX, e.raw.clientY, items);
  }
}
