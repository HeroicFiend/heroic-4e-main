import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId } from '../types.js';

/**
 * Token Tool — no canvas painting; activates the TokenPlacementPanel sidebar.
 * Token placement and management are handled entirely by the panel.
 */
export class TokenTool implements EditorToolBase {
  readonly id: EditorToolId = 'token';
  readonly label = 'Tokens';
  readonly icon  = '⬟';
  readonly shortcut = 'i';
  readonly cursor   = 'default';

  onActivate(_engine: MapEditorEngine): void {}
  onDeactivate(_engine: MapEditorEngine): void {}
  onPointerDown(_e: ToolPointerEvent, _engine: MapEditorEngine): void {}
  onPointerMove(_e: ToolPointerEvent, _engine: MapEditorEngine): void {}
  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {}
}
