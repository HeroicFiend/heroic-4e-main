/**
 * lane V (Discord): line an imported map picture up with the grid by marking ONE of its squares.
 *
 * The import asked for the number of squares across and down and stretched the picture over that many whole squares
 * from its top-left corner — but a picture's own grid often does not start at the corner, and is often 15.8 × 22.3
 * squares, so no pair of counts lines up. Mark one square on the picture (drag from one corner to the opposite one):
 * its size gives the scale, its corner gives where the picture's grid lines fall. The picture is then placed on the
 * map so those lines sit on the map's (the background placement, in squares — fractions allowed), and the map is made
 * just big enough to hold it.
 */

export interface Pt { x: number; y: number }

/** The picture's grid, in the picture's own pixels: one square's side, and where one vertical / horizontal line is. */
export interface ImageGrid { size: number; offX: number; offY: number }

export interface GridPlacement {
  gridWidth: number;
  gridHeight: number;
  /** Where the picture sits on the map, in squares (MapEditorEngine.setBackgroundTransform). */
  transform: { x: number; y: number; w: number; h: number };
  /** The picture's size in squares (e.g. 15.8 × 22.3), for the words under the preview. */
  across: number;
  down: number;
  /** The map would need more squares than a map may have — the picture's far edge is cut off. */
  clipped: boolean;
}

export const MIN_SQUARE_PX = 4;

/** A square marked by dragging from one corner to the opposite one (a slightly uneven drag is averaged). Null when
 *  the drag is too small to be a square. */
export function squareFromCorners(a: Pt, b: Pt): ImageGrid | null {
  const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  const size = (w + h) / 2;
  if (!(size >= MIN_SQUARE_PX)) return null;
  return { size, offX: Math.min(a.x, b.x), offY: Math.min(a.y, b.y) };
}

/** The first grid line at or after the picture's edge (0 ≤ result < size). */
export function lineOffset(off: number, size: number): number {
  const r = off % size;
  return r < 0 ? r + size : r;
}

/** Where the picture goes on the map so its grid lines sit on the map's. A partial square at the picture's top or left
 *  edge gets a map square of its own (so nothing of the picture is cut off there). */
export function placeImageGrid(imgW: number, imgH: number, g: ImageGrid, max: { w: number; h: number }, min = 1): GridPlacement {
  const size = Math.max(MIN_SQUARE_PX, g.size);
  const EPS = 0.02; // a line within 2% of a square of the edge counts as on it
  const fx = lineOffset(g.offX, size) / size, fy = lineOffset(g.offY, size) / size;
  const x = fx > EPS && fx < 1 - EPS ? 1 - fx : 0;
  const y = fy > EPS && fy < 1 - EPS ? 1 - fy : 0;
  const across = imgW / size, down = imgH / size;
  const needW = Math.ceil(x + across - EPS), needH = Math.ceil(y + down - EPS);
  const gridWidth = Math.min(max.w, Math.max(min, needW));
  const gridHeight = Math.min(max.h, Math.max(min, needH));
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return {
    gridWidth, gridHeight,
    transform: { x: round(x), y: round(y), w: round(across), h: round(down) },
    across: Math.round(across * 10) / 10, down: Math.round(down * 10) / 10,
    clipped: needW > max.w || needH > max.h,
  };
}

/** A starting grid for the marker from whole-square counts (the guess the import already makes). */
export function gridFromCounts(imgW: number, imgH: number, across: number, down: number): ImageGrid {
  const size = Math.max(MIN_SQUARE_PX, (imgW / Math.max(1, across) + imgH / Math.max(1, down)) / 2);
  return { size, offX: 0, offY: 0 };
}
