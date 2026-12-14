import { Text } from 'pixi.js';
import { watch } from 'vue';
import type { EditorToolBase, ToolPointerEvent } from './EditorToolBase.js';
import type { MapEditorEngine } from '../MapEditorEngine.js';
import type { EditorToolId } from '../types.js';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { generateStraightWall, chebyshevDistance } from '../templates/AreaTemplates.js';
import { ghostCells, pinDrag, pinPress, stagedCells, type Cell } from '../templates/templatePin.js';

/**
 * The area template (bursts, blasts, walls) — measuring an area and staging a zone.
 *
 * 0.8.363 (yZ7aEull): a click or tap PINS the template; hovering only shows a ghost of it. The squares
 * "Place as Zone" (or Enter) takes are the pinned ones, so moving to the button no longer drags the zone away. A press
 * on the map moves the pin there, and a drag carries it — the same with a finger. The rules are in templatePin.ts.
 */
export class TemplateTool implements EditorToolBase {
  readonly id: EditorToolId = 'template';
  readonly label = 'Area Template';
  readonly icon  = '◈';
  readonly shortcut = 'a';
  readonly cursor   = 'crosshair';

  private distanceLabel: Text | null = null;
  /** The square under the pointer (null off the grid, and for a finger between presses). */
  private hover: Cell | null = null;
  /** A press that pins is held: the pin follows the pointer until the release. */
  private dragging = false;
  /** Redraws when the panel or a placement changes the template (size, type, colour, pin, cleared) — on either page. */
  private stopWatch: (() => void) | null = null;

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  onActivate(engine: MapEditorEngine): void {
    const store = useMapEditorStore();
    store.clearTemplatePreview();
    this.hover = null;
    this.dragging = false;
    this.clearDrawn(engine);
    this.stopWatch?.();
    this.stopWatch = watch(() => {
      const t = store.templateState;
      return JSON.stringify([t.type, t.size, t.creatureSize, t.color, t.originCell, t.aimCell ?? null, t.wallCells]);
    }, () => this.render(engine));
  }

  onDeactivate(engine: MapEditorEngine): void {
    this.stopWatch?.();
    this.stopWatch = null;
    const store = useMapEditorStore();
    store.clearTemplatePreview();
    this.hover = null;
    this.dragging = false;
    this.clearDrawn(engine);
  }

  // ── Pointer events ────────────────────────────────────────────────────────

  onPointerDown(e: ToolPointerEvent, engine: MapEditorEngine): void {
    if (!e.cell || e.button !== 0) return;
    const state = useMapEditorStore().templateState;
    const step = pinPress({ ...state, aimCell: state.aimCell ?? null }, e.cell);
    state.originCell = step.originCell;
    state.wallCells = step.wallCells;
    state.aimCell = step.aimCell;
    this.dragging = step.dragging;
    this.hover = { ...e.cell };
    this.render(engine);
  }

  onPointerMove(e: ToolPointerEvent, engine: MapEditorEngine): void {
    const state = useMapEditorStore().templateState;
    this.hover = e.cell ? { ...e.cell } : null;
    // A release we never saw (it happened off the map): no button held, no drag.
    if (this.dragging && e.raw && e.raw.buttons === 0 && e.raw.pointerType !== 'touch') this.dragging = false;
    if (e.cell) {
      const moved = pinDrag({ ...state, aimCell: state.aimCell ?? null }, e.cell, this.dragging);
      if (moved) state.aimCell = moved;
    }
    this.render(engine);
  }

  onPointerUp(_e: ToolPointerEvent, _engine: MapEditorEngine): void {
    // The pin stays where the press (or its drag) left it; "Place as Zone" or Enter places it.
    this.dragging = false;
  }

  /** Draw again from the store (the panel changed the size, the type or the colour). */
  refresh(engine: MapEditorEngine): void {
    this.render(engine);
  }

  // ── Private ───────────────────────────────────────────────────────────────

  private clearDrawn(engine: MapEditorEngine): void {
    for (const name of ['template', 'template-origin', 'template-hint', 'template-ghost']) engine.clearOverlay(name);
    if (this.distanceLabel) {
      engine.uiLayer?.removeChild(this.distanceLabel);
      this.distanceLabel.destroy();
      this.distanceLabel = null;
    }
  }

  private render(engine: MapEditorEngine): void {
    // A page torn down without switching tools leaves nothing to draw on: stop listening.
    if (engine.isDestroyed) { this.stopWatch?.(); this.stopWatch = null; return; }
    const store = useMapEditorStore();
    const state = store.templateState;
    const s = { ...state, aimCell: state.aimCell ?? null };
    const { type, size, color, originCell, wallCells, creatureSize } = state;

    // What would be placed: only ever the pinned template.
    const staged = stagedCells(s);
    state.previewCells = staged;
    engine.renderOverlay('template', staged, color, 0.35);
    // The ghost under the pointer, while nothing is pinned.
    engine.renderOverlay('template-ghost', ghostCells(s, this.hover), color, 0.16);

    // Where a close template comes from: the blast's origin footprint, the close burst's own square.
    if (type === 'closeBlast' && originCell) {
      engine.renderOverlay('template-origin', Array.from({ length: creatureSize }, (_, dy) =>
        Array.from({ length: creatureSize }, (_, dx) => ({ x: originCell.x + dx, y: originCell.y + dy }))).flat(), color, 0.35);
    } else if (type === 'closeBurst' && (s.aimCell ?? this.hover)) {
      engine.renderOverlay('template-origin', [s.aimCell ?? this.hover!], color, s.aimCell ? 0.5 : 0.25);
    } else {
      engine.clearOverlay('template-origin');
    }
    // A wall's straight-line helper from its first square to the pointer.
    if (type === 'wall' && wallCells.length > 0 && this.hover) {
      engine.renderOverlay('template-hint', generateStraightWall(wallCells[0].x, wallCells[0].y, this.hover.x, this.hover.y, size), color, 0.15);
    } else {
      engine.clearOverlay('template-hint');
    }

    // The size label, at the pin (or the pointer while nothing is pinned).
    if (this.distanceLabel) {
      engine.uiLayer.removeChild(this.distanceLabel);
      this.distanceLabel.destroy();
      this.distanceLabel = null;
    }
    const at = s.aimCell ?? this.hover;
    if (!at || !engine.uiLayer) return;
    const fps = store.feetPerSquare;
    const pinned = type === 'wall' ? wallCells.length > 0 : !!s.aimCell;
    let distText = '';
    if (type === 'closeBurst' || type === 'areaBurst') {
      distText = `Burst ${size} (${size * fps} ft radius)`;
    } else if (type === 'closeBlast') {
      if (originCell) {
        const dist = chebyshevDistance(originCell.x, originCell.y, at.x, at.y);
        distText = `Blast ${size} — ${dist} sq (${dist * fps} ft) from origin`;
      } else distText = `Blast ${size} — click where it comes from`;
    } else if (type === 'wall') {
      distText = `Wall ${wallCells.length} cells`;
    }
    if (!distText) return;
    if (!pinned && type !== 'closeBlast') distText += ' — click to pin';
    const cs = engine.cellSize;
    this.distanceLabel = new Text({
      text: distText,
      style: { fontSize: 12, fill: 0xffffff, fontWeight: 'bold', dropShadow: { color: 0x000000, blur: 3, distance: 1 } },
    });
    this.distanceLabel.position.set(at.x * cs + cs + 4, at.y * cs - 16);
    engine.uiLayer.addChild(this.distanceLabel);
  }
}
