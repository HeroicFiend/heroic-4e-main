import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId } from '../types.js';

export interface ToolPointerEvent {
  /** Original DOM event */
  raw: PointerEvent;
  /** Screen-space coordinates (relative to canvas top-left) */
  screenX: number;
  screenY: number;
  /** World-space coordinates (accounting for viewport pan/zoom) */
  worldX: number;
  worldY: number;
  /** Grid cell under cursor — null if out of bounds */
  cell: { x: number; y: number } | null;
  /** Which mouse button: 0=left, 1=middle, 2=right */
  button: number;
  /** Modifier keys */
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export interface EditorToolBase {
  /** Unique identifier matching EditorToolId */
  readonly id: EditorToolId;
  /** Display label */
  readonly label: string;
  /** Emoji / text icon for the toolbar */
  readonly icon: string;
  /** Single-key shortcut (lowercase) */
  readonly shortcut: string;
  /** CSS cursor string to apply when this tool is active */
  readonly cursor: string;

  /**
   * Called when this tool becomes active.
   * Use to set up Graphics overlays on engine.uiLayer, etc.
   */
  onActivate?(engine: MapEditorEngine): void;

  /**
   * Called when switching away from this tool.
   * Must clean up any Graphics children added in onActivate.
   */
  onDeactivate?(engine: MapEditorEngine): void;

  /** Left/middle/right pointer pressed on the canvas. */
  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void;

  /** Pointer moved (pressed or not). */
  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void;

  /** Pointer released. */
  onPointerUp(e: ToolPointerEvent, engine: MapEditorEngine): void;
}
