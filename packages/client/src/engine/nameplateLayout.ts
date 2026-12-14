/**
 * Where a token's name goes, so that names do not run into each other or over a neighbour's token.
 *
 * 0.8.357 (P1): the pass in MapEditorEngine tried five places — on the token's top edge, one and two lines higher, one
 * and two lines below — and when all five were taken it left the name where it started. In a tight group (four
 * heroes standing in a plus) every one of the five is a neighbour's square, so two names were drawn on the same line,
 * one over the other ("MaMatrix Paladin"). This adds the token's two SIDES and a third line above and below, and when
 * nothing at all is clear it takes the place that covers the least, never just the first.
 *
 * Pure: world pixels in, a place out. The engine moves the Pixi text.
 */
export interface Rect { x1: number; x2: number; y1: number; y2: number }
/** A place for a name: the x of its middle and the y of its bottom edge, in world pixels. */
export interface PlateSpot { cx: number; bottom: number }

/** The name's box at a place. `line` is the height of one line of names. */
export function plateRect(spot: PlateSpot, width: number, line: number): Rect {
  return { x1: spot.cx - width / 2, x2: spot.cx + width / 2, y1: spot.bottom - line + 1, y2: spot.bottom };
}

/** The places to try for a token, best first: its top edge, higher lines, below it, its right side, its left side. */
export function plateSpots(token: { left: number; top: number; size: number }, width: number, line: number): PlateSpot[] {
  const cx = token.left + token.size / 2;
  const mid = token.top + token.size / 2 + line / 2;
  return [
    { cx, bottom: token.top - 2 },
    { cx, bottom: token.top - 2 - line },
    { cx, bottom: token.top - 2 - 2 * line },
    { cx, bottom: token.top + token.size + line + 2 },
    { cx, bottom: token.top + token.size + 2 * line + 2 },
    { cx: token.left + token.size + 4 + width / 2, bottom: mid },
    { cx: token.left - 4 - width / 2, bottom: mid },
    { cx, bottom: token.top - 2 - 3 * line },
    { cx, bottom: token.top + token.size + 3 * line + 2 },
  ];
}

/**
 * The height of one line of names: the tallest name drawn, and a pixel apart (never less than `min`).
 * 0.8.367 fix round (the verifier's shot of two kobolds set up side by side: "Kobold Skirmisher 2" drawn into
 * "Kobold Skirmisher 1"): the line was a fixed 15 px while a name at the table's size is about 19 px tall (14 px type
 * and its 2 px outline), so a name moved one line up still lay over the one below it, at every table.
 */
export function plateLine(heights: number[], min = 15): number {
  let tallest = 0;
  for (const h of heights) if (Number.isFinite(h) && h > tallest) tallest = h;
  return Math.max(min, Math.ceil(tallest) + 1);
}

const overlapArea = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));

/** The first place that touches nothing; with none clear, the place that covers the least (the earlier on a tie). */
export function choosePlateSpot(spots: PlateSpot[], width: number, line: number, obstacles: Rect[]): PlateSpot {
  let best = spots[0];
  let bestArea = Infinity;
  for (const s of spots) {
    const r = plateRect(s, width, line);
    let area = 0;
    for (const o of obstacles) area += overlapArea(r, o);
    if (area === 0) return s;
    if (area < bestArea) { best = s; bestArea = area; }
  }
  return best;
}
