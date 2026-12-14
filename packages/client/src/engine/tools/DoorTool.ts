import { Graphics } from 'pixi.js';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { findNearestWall, doorWorldPosition, wallAngle } from '../WallGeometry.js';
import { punchWallBand } from '../autoDress.js';
import type { DoorSegment, PlacedObject } from '../types.js';

export class DoorTool implements EditorToolBase {
  readonly id = 'door' as const;
  readonly label = 'Door';
  readonly icon = '🚪';
  readonly shortcut = 'd';
  readonly cursor = 'crosshair';

  private previewGraphics: Graphics | null = null;

  private readonly DOOR_HIT_DISTANCE = 12;
  private readonly WALL_HIT_DISTANCE = 8;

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
  }

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (e.button !== 0) return;
    const store = useMapEditorStore();

    // 1. Check if clicking an existing door (toggle open/closed)
    const doorHit = this.hitTestDoor(e.worldX, e.worldY, engine);
    if (doorHit) {
      store.pushUndo();
      doorHit.state = doorHit.state === 'open' ? 'closed' : 'open';

      // Declarative trigger: opening a trapped door in play mode springs it.
      if (doorHit.state === 'open' && store.editorMode === 'play') {
        const trap = store.springDoorTrap(doorHit.id);
        if (trap) {
          engine.rebuildZones(store.effects);
          window.dispatchEvent(new CustomEvent('heroic4e:trap-sprung', { detail: trap }));
        }
      }

      engine.rebuildWalls(store.walls, store.doors);
      engine.rebuildDoors(store.walls, store.doors);
      return;
    }

    // 2. Check if clicking near a wall (place new door)
    const wallHit = findNearestWall(
      e.worldX, e.worldY,
      store.walls,
      this.WALL_HIT_DISTANCE / engine.getScale(),
    );
    if (!wallHit) return;

    // Clamp door position away from endpoints
    const clampedT = Math.max(0.1, Math.min(0.9, wallHit.t));

    store.pushUndo();
    const door: DoorSegment = {
      id: crypto.randomUUID(),
      wallId: wallHit.wall.id,
      position: clampedT,
      type: store.activeDoorType,
      state: 'closed',
    };
    // A door placed as TYPE 'locked' must also be locked in play — the VTT
    // gates opening on `isLocked`, a separate field nothing set (audit
    // 2026-08-03: "locked" doors opened freely).
    if (store.activeDoorType === 'locked') door.isLocked = true;
    // Trap authoring: apply the panel's trap config to newly placed doors.
    if (store.activeDoorTrap.enabled) {
      door.isTrapped = true;
      door.trapName = store.activeDoorTrap.name;
      door.trapNote = store.activeDoorTrap.note;
    }
    store.doors.push(door);

    // Punch the doorway through any textured wall band so it isn't bricked
    // over — carries the room floor through the gap.
    const doorPos = doorWorldPosition(door, store.walls);
    if (doorPos) {
      const punch = punchWallBand(store.tiles, wallHit.wall, doorPos.x, doorPos.y, engine.cellSize);
      if (punch) {
        store.setTile(punch.x, punch.y, punch.type);
        engine.rebuildTerrain(store.tiles);
      }
    }

    // Auto-place door style asset at the door position
    if (store.activeDoorStyle) {
      const pos = doorWorldPosition(door, store.walls);
      if (pos) {
        const angle = wallAngle(wallHit.wall);
        const cs = engine.cellSize;
        const obj: PlacedObject = {
          id: crypto.randomUUID(),
          assetPath: `objects/structure/structure-door/${store.activeDoorStyle}`,
          x: pos.x,
          y: pos.y,
          width: cs,
          height: cs,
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
    }

    engine.rebuildWalls(store.walls, store.doors);
    engine.rebuildDoors(store.walls, store.doors);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!this.previewGraphics) return;
    this.previewGraphics.clear();

    const store = useMapEditorStore();

    // Hovering over existing door: blue highlight circle
    const doorHit = this.hitTestDoor(e.worldX, e.worldY, engine);
    if (doorHit) {
      const pos = doorWorldPosition(doorHit, store.walls);
      if (pos) {
        this.previewGraphics
          .circle(pos.x, pos.y, 10)
          .stroke({ width: 2, color: 0x4488ff, alpha: 0.6 });
      }
      return;
    }

    // Hovering near wall: placement preview circle
    const wallHit = findNearestWall(
      e.worldX, e.worldY,
      store.walls,
      this.WALL_HIT_DISTANCE / engine.getScale(),
    );
    if (!wallHit) return;

    const clampedT = Math.max(0.1, Math.min(0.9, wallHit.t));
    const wall = wallHit.wall;
    const px = wall.x1 + (wall.x2 - wall.x1) * clampedT;
    const py = wall.y1 + (wall.y2 - wall.y1) * clampedT;

    this.previewGraphics
      .circle(px, py, 6)
      .fill({ color: 0xffffff, alpha: 0.5 })
      .stroke({ width: 1, color: 0xffffff, alpha: 0.8 });
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    // Click-based tool, nothing to do on release
  }

  private hitTestDoor(
    worldX: number,
    worldY: number,
    engine: MapEditorEngine,
  ): DoorSegment | null {
    const store = useMapEditorStore();
    const threshold = this.DOOR_HIT_DISTANCE / engine.getScale();

    for (const door of store.doors) {
      const pos = doorWorldPosition(door, store.walls);
      if (!pos) continue;
      const dist = Math.sqrt((worldX - pos.x) ** 2 + (worldY - pos.y) ** 2);
      if (dist <= threshold) return door;
    }
    return null;
  }
}
