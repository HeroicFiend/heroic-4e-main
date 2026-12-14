import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId } from '../types.js';

/**
 * Forced Movement Tool — no canvas painting; activates the ForcedMovementPanel sidebar.
 * The panel handles computation and calls engine.renderOverlay via injected getEngine().
 */
export class ForcedMovementTool implements EditorToolBase {
  readonly id: EditorToolId = 'forcedMovement';
  readonly label = 'Forced Movement';
  readonly icon  = '↗';
  readonly shortcut = 'u';
  readonly cursor   = 'default';

  onActivate(_engine: MapEditorEngine): void { /* panel does the work */ }

  onDeactivate(engine: MapEditorEngine): void {
    engine.clearOverlay('fm-target');
    engine.clearOverlay('fm-destinations');
    engine.clearOverlay('fm-source');
  }

  onPointerDown(_e: ToolPointerEvent, _engine: MapEditorEngine): void {}
  onPointerMove(_e: ToolPointerEvent, _engine: MapEditorEngine): void {}
  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {}
}
