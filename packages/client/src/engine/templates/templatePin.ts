/**
 * 0.8.363 (yZ7aEull: "The zone marker attached itself to the mouse, and didn't stay put when I clicked on
 * the map — when I moved the mouse to click on the 'place zone' button, the zone would move").
 *
 * The area template used to recompute its squares from the cursor on every pointer move, and a click changed nothing —
 * so the squares "Place as Zone" took were wherever the pointer last crossed the map on its way to the button. Now:
 *
 *   - hovering shows a GHOST of the template under the pointer (nothing is staged);
 *   - a click or tap PINS it (a burst's centre, a blast's aim once its origin is set, a wall's next square);
 *   - a press on the map moves the pin there and dragging carries it (the same with a finger);
 *   - the staged squares (`previewCells`) change only on a pin, so the button and Enter place exactly what is shown;
 *   - Escape drops it.
 *
 * Pure: the tool keeps the state, this says what each press, drag and release does to it and which squares follow.
 */
import {
  computeCloseBurst, computeCloseBlast, computeAreaBurst, blastDirectionFromCells,
} from './AreaTemplates.js';
import type { TemplateType } from '../types.js';

export type Cell = { x: number; y: number };

export interface PinnableTemplate {
  type: TemplateType;
  size: number;
  creatureSize: number;
  originCell: Cell | null;
  wallCells: Cell[];
  /** The pinned aim: a burst's centre, a blast's aim square. Null while nothing is pinned (the ghost follows the pointer). */
  aimCell: Cell | null;
}

export interface PinStep {
  originCell: Cell | null;
  wallCells: Cell[];
  aimCell: Cell | null;
  /** A drag from this press carries the pin. */
  dragging: boolean;
}

const same = (a: Cell | null, b: Cell | null): boolean => !!a && !!b && a.x === b.x && a.y === b.y;
const footprint = (at: Cell, n: number): Cell[] =>
  Array.from({ length: n }, (_, dy) => Array.from({ length: n }, (_, dx) => ({ x: at.x + dx, y: at.y + dy }))).flat();

/** A press on the map. */
export function pinPress(s: PinnableTemplate, cell: Cell): PinStep {
  const base = { originCell: s.originCell, wallCells: s.wallCells, aimCell: s.aimCell };
  switch (s.type) {
    case 'closeBurst':
    case 'areaBurst':
      return { ...base, aimCell: { ...cell }, dragging: true };
    case 'closeBlast':
      // The first press sets where the blast comes from; every press after aims it (and a drag re-aims).
      if (!s.originCell) return { ...base, originCell: { ...cell }, aimCell: null, dragging: false };
      return { ...base, aimCell: { ...cell }, dragging: true };
    case 'wall': {
      const last = s.wallCells[s.wallCells.length - 1];
      if (!last) return { ...base, wallCells: [{ ...cell }], dragging: false };
      const adjacent = Math.max(Math.abs(cell.x - last.x), Math.abs(cell.y - last.y)) <= 1;
      const fresh = !s.wallCells.some(c => same(c, cell));
      if (adjacent && fresh && s.wallCells.length < s.size * 2) return { ...base, wallCells: [...s.wallCells, { ...cell }], dragging: false };
      return { ...base, dragging: false };
    }
  }
}

/** The pointer moving while a press that pins is held: the pin follows it. Null = nothing changes. */
export function pinDrag(s: PinnableTemplate, cell: Cell, dragging: boolean): Cell | null {
  if (!dragging || !s.aimCell || same(s.aimCell, cell)) return null;
  if (s.type === 'closeBurst' || s.type === 'areaBurst' || (s.type === 'closeBlast' && s.originCell)) return { ...cell };
  return null;
}

/** The template's squares aimed at `aim` (a wall's are its placed squares, whatever the aim). */
export function templateCellsAt(s: PinnableTemplate, aim: Cell | null): Cell[] {
  switch (s.type) {
    case 'closeBurst': return aim ? computeCloseBurst(aim.x, aim.y, s.size, s.creatureSize, true) : [];
    case 'areaBurst': return aim ? computeAreaBurst(aim.x, aim.y, s.size) : [];
    case 'closeBlast':
      return s.originCell && aim ? computeCloseBlast(s.originCell.x, s.originCell.y, blastDirectionFromCells(s.originCell, aim), s.size, s.creatureSize) : [];
    case 'wall': return [...s.wallCells];
  }
}

/** What "Place as Zone" (or Enter) would place: the pinned template, never the pointer's. */
export function stagedCells(s: PinnableTemplate): Cell[] {
  return templateCellsAt(s, s.aimCell);
}

/** The ghost under the pointer while nothing is pinned (a wall's next square; a blast's origin footprint before it has one). */
export function ghostCells(s: PinnableTemplate, hover: Cell | null): Cell[] {
  if (!hover) return [];
  switch (s.type) {
    case 'closeBurst':
    case 'areaBurst':
      return s.aimCell ? [] : templateCellsAt(s, hover);
    case 'closeBlast':
      if (!s.originCell) return footprint(hover, s.creatureSize);
      return s.aimCell ? [] : templateCellsAt(s, hover);
    case 'wall': {
      const last = s.wallCells[s.wallCells.length - 1];
      if (!last) return [{ ...hover }];
      const adjacent = Math.max(Math.abs(hover.x - last.x), Math.abs(hover.y - last.y)) <= 1;
      return adjacent && !s.wallCells.some(c => same(c, hover)) ? [{ ...hover }] : [];
    }
  }
}
