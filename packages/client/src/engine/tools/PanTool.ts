import type { EditorToolBase } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId } from '../types.js';

/**
 * Pan (hand) Tool — left-click drag moves the map view. Middle-click drag
 * and Space-hold pan always work regardless of tool; this makes panning
 * DISCOVERABLE for mouse users who never find those ("the weird
 * zoom in/zoom out thing I've been doing"). No canvas painting: the
 * viewport's own drag plugin does the work while this tool is active.
 */
export class PanTool implements EditorToolBase {
  readonly id: EditorToolId = 'pan';
  readonly label = 'Pan';
  readonly icon  = '✋';
  readonly shortcut = 'h';
  readonly cursor   = 'grab';

  onActivate(engine: MapEditorEngine): void {
    engine.enablePanMode();
  }
  onDeactivate(engine: MapEditorEngine): void {
    engine.disablePanMode();
  }
  onPointerDown(): void {}
  onPointerMove(): void {}
  onPointerUp(): void {}
}
