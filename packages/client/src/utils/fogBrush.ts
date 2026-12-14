/**
 * The DM's fog brush at the table (cHJ1f77j): "Reveal squares" / "Hide squares" in the Fog menu.
 *
 * The table's pointer handlers had no branch for the two brush tools — a press with either in hand fell through to the
 * token code and did nothing (the map editor's FogRevealTool works on the editor's own store, never the table's). A
 * stroke now paints square by square under the pointer, shown at once, and is written to the fog document once, on
 * the release.
 */

export interface Cell { x: number; y: number }

/** Every square on the straight line from `a` to `b`, both ends included — a fast drag skips squares between two
 *  pointer events, and the brush must not leave gaps. */
export function cellsOnLine(a: Cell, b: Cell): Cell[] {
  const out: Cell[] = [];
  let x = a.x, y = a.y;
  const dx = Math.abs(b.x - a.x), dy = -Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1, sy = a.y < b.y ? 1 : -1;
  let err = dx + dy;
  for (let guard = 0; guard < 10000; guard++) {
    out.push({ x, y });
    if (x === b.x && y === b.y) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return out;
}

export interface FogStroke {
  reveal: boolean;
  pointerId: number;
  last: Cell;
  /** The squares this stroke touched, by "x,y". */
  cells: Map<string, Cell>;
}

export function startFogStroke(reveal: boolean, pointerId: number, at: Cell): FogStroke {
  return { reveal, pointerId, last: at, cells: new Map() };
}

/** Extend a stroke to `to` (inside a `width` × `height` grid). Returns the squares new to the stroke, already applied
 *  to `revealed` (added for a reveal, removed for a hide) so the DM sees them at once. */
export function extendFogStroke(stroke: FogStroke, to: Cell, revealed: Set<string>, width: number, height: number): Cell[] {
  const added: Cell[] = [];
  const path = stroke.cells.size === 0 ? [to] : cellsOnLine(stroke.last, to);
  for (const c of path) {
    if (c.x < 0 || c.y < 0 || c.x >= width || c.y >= height) continue;
    const key = `${c.x},${c.y}`;
    if (stroke.cells.has(key)) continue;
    stroke.cells.set(key, c);
    if (stroke.reveal) revealed.add(key); else revealed.delete(key);
    added.push(c);
  }
  stroke.last = to;
  return added;
}

/** The squares a finished stroke writes. */
export function fogStrokeCells(stroke: FogStroke): Cell[] {
  return [...stroke.cells.values()];
}

/** What the brush does under the fog the table is in, for the Fog menu. Under line-of-sight fog a revealed square
 *  shows the map dimmed (as explored) while creatures there stay unseen until a hero sees them; a hidden one goes back
 *  to dark, the party's explored trail there forgotten. */
export function fogBrushHint(tool: 'fog-reveal' | 'fog-hide', mode: 'manual' | 'lineOfSight'): string {
  if (mode === 'lineOfSight') {
    return tool === 'fog-reveal'
      ? 'Drag over the map. Line-of-sight fog: the squares show dimmed, creatures there stay unseen'
      : 'Drag over the map. Line-of-sight fog: the squares go dark until a hero sees them again';
  }
  return tool === 'fog-reveal' ? 'Drag over the map to show squares to the players' : 'Drag over the map to cover squares again';
}
