/**
 * Update 2 (B1; a user's request — "a rudimentary draw tool: circles, lines, freehand, with a color wheel"): the
 * table's drawings.
 *
 * A drawing is a mark someone at the table made on the map: a freehand stroke, a line, an arrow, a rectangle, a
 * circle or a few words. It is stored in SQUARES (the map's own units, two decimals), so it sits on the same place
 * of the map on every screen and at every zoom, and it belongs to one map and one floor of the campaign's session.
 * A drawing is never edited: it is made, and it is removed (by its maker, or by a DM).
 *
 * This file is the model and its arithmetic — pure, no Vue, no renderer, no Firestore. The renderer is
 * engine/DrawingRenderer.ts, the sync is composables/useDrawings.ts, the rule is firestore.rules (`/drawings`).
 * Tested in tests/unit/u2-drawings.test.ts.
 */

export type DrawShape = 'freehand' | 'line' | 'arrow' | 'rectangle' | 'circle' | 'text';
export type DrawTool = DrawShape | 'eraser';
export type DrawWidth = 1 | 2 | 3;

export interface Drawing {
  id: string;
  tool: DrawShape;
  /** Flat x,y pairs in squares. freehand: the path. line / arrow: start, end. rectangle: two opposite corners.
   *  circle: centre, a point on the rim. text: where the words start (one pair, written twice — a path needs two). */
  points: number[];
  text?: string;
  /** #rrggbb */
  color: string;
  width: DrawWidth;
  by: string;
  byName?: string;
  mapId: string;
  floor: number;
}

/** The limits the rule holds too (firestore.rules `/drawings`): keep the two in step. */
export const DRAW_LIMITS = { maxNumbers: 800, maxText: 80, maxName: 60, maxPerMap: 400, minCoord: -200, maxCoord: 1200 } as const;
export const DRAW_SHAPES: ReadonlyArray<DrawShape> = ['freehand', 'line', 'arrow', 'rectangle', 'circle', 'text'];
/** Line width in screen pixels at 100% zoom for a 64 px square. */
export const DRAW_WIDTH_PX: Record<DrawWidth, number> = { 1: 3, 2: 6, 3: 11 };
export const DRAW_COLORS: ReadonlyArray<{ value: string; name: string }> = [
  { value: '#e05252', name: 'Red' }, { value: '#e8943a', name: 'Orange' }, { value: '#e5c84a', name: 'Yellow' },
  { value: '#5bbd72', name: 'Green' }, { value: '#4fb7c9', name: 'Teal' }, { value: '#5b8dd9', name: 'Blue' },
  { value: '#a56de0', name: 'Purple' }, { value: '#ffffff', name: 'White' }, { value: '#1b1b1b', name: 'Black' },
];

const round2 = (n: number): number => Math.round(n * 100) / 100;
export const isHexColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);

/** Distance from point p to the segment a–b. */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax; const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * A freehand path with the points a straight run does not need taken out (Ramer–Douglas–Peucker): a stroke drawn
 * with a mouse arrives as hundreds of points; what is stored is the few that keep its shape to within `tolerance`
 * squares. The ends are always kept.
 */
export function simplifyPath(points: ReadonlyArray<number>, tolerance = 0.05): number[] {
  const n = Math.floor(points.length / 2);
  if (n <= 2) return points.slice(0, n * 2).map(round2);
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1; let worstD = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(points[i * 2], points[i * 2 + 1], points[a * 2], points[a * 2 + 1], points[b * 2], points[b * 2 + 1]);
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst > 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(round2(points[i * 2]), round2(points[i * 2 + 1]));
  return out;
}

/** A path cut down to the rule's size by keeping every k-th point (and the last): a very long scribble still saves. */
export function capPath(points: ReadonlyArray<number>, maxNumbers: number = DRAW_LIMITS.maxNumbers): number[] {
  if (points.length <= maxNumbers) return [...points];
  const n = Math.floor(points.length / 2); const want = Math.floor(maxNumbers / 2);
  const out: number[] = [];
  for (let i = 0; i < want - 1; i++) { const k = Math.floor((i * (n - 1)) / (want - 1)); out.push(points[k * 2], points[k * 2 + 1]); }
  out.push(points[(n - 1) * 2], points[(n - 1) * 2 + 1]);
  return out;
}

/**
 * The finished drawing for a stroke from `start` through `path` (the pointer's squares, flat). null = nothing worth
 * keeping (a click with a line tool, a dot with a shape tool). Freehand keeps a dot — a tap marks a square.
 */
export function finishStroke(tool: DrawShape, path: ReadonlyArray<number>): number[] | null {
  if (path.length < 2) return null;
  const ax = path[0]; const ay = path[1];
  const bx = path[path.length - 2]; const by = path[path.length - 1];
  if (tool === 'text') return [round2(ax), round2(ay), round2(ax), round2(ay)];
  if (tool === 'freehand') {
    if (path.length === 2 || (path.length === 4 && ax === bx && ay === by)) return [round2(ax), round2(ay), round2(ax), round2(ay)];
    return capPath(simplifyPath(path));
  }
  if (Math.hypot(bx - ax, by - ay) < 0.08) return null;
  return [round2(ax), round2(ay), round2(bx), round2(by)];
}

/** Is the point within `radius` squares of the drawing's ink? (The eraser's test.) */
export function hitsDrawing(d: Pick<Drawing, 'tool' | 'points' | 'text' | 'width'>, x: number, y: number, radius: number): boolean {
  const p = d.points;
  if (p.length < 4) return false;
  const reach = radius + DRAW_WIDTH_PX[d.width] / 64 / 2;
  if (d.tool === 'freehand' || d.tool === 'line' || d.tool === 'arrow') {
    for (let i = 0; i + 3 < p.length; i += 2) if (distToSegment(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= reach) return true;
    return false;
  }
  if (d.tool === 'rectangle') {
    const x0 = Math.min(p[0], p[2]); const x1 = Math.max(p[0], p[2]); const y0 = Math.min(p[1], p[3]); const y1 = Math.max(p[1], p[3]);
    return distToSegment(x, y, x0, y0, x1, y0) <= reach || distToSegment(x, y, x1, y0, x1, y1) <= reach
      || distToSegment(x, y, x1, y1, x0, y1) <= reach || distToSegment(x, y, x0, y1, x0, y0) <= reach;
  }
  if (d.tool === 'circle') {
    const r = Math.hypot(p[2] - p[0], p[3] - p[1]);
    return Math.abs(Math.hypot(x - p[0], y - p[1]) - r) <= reach;
  }
  // text: a box from its start, about 0.3 squares a letter wide and 0.6 tall at the middle width.
  const scale = textSquares(d.width);
  const w = Math.max(1, (d.text ?? '').length) * scale * 0.55; const h = scale * 1.2;
  return x >= p[0] - radius && x <= p[0] + w + radius && y >= p[1] - radius && y <= p[1] + h + radius;
}

/** How tall a drawing's words are, in squares. */
export function textSquares(width: DrawWidth): number { return width === 1 ? 0.4 : width === 2 ? 0.6 : 0.9; }

/** The head of an arrow at b, coming from a: two points either side, `size` squares back. */
export function arrowHead(ax: number, ay: number, bx: number, by: number, size: number): [number, number, number, number] {
  const ang = Math.atan2(by - ay, bx - ax);
  const spread = Math.PI / 7;
  return [
    bx - size * Math.cos(ang - spread), by - size * Math.sin(ang - spread),
    bx - size * Math.cos(ang + spread), by - size * Math.sin(ang + spread),
  ];
}

/** What is written to the session for a new drawing (the server stamps `at`). null = it would be refused. */
export function drawingDoc(d: Omit<Drawing, 'id'>): Record<string, unknown> | null {
  if (!DRAW_SHAPES.includes(d.tool) || !isHexColor(d.color) || ![1, 2, 3].includes(d.width)) return null;
  if (!Array.isArray(d.points) || d.points.length < 4 || d.points.length % 2 !== 0 || d.points.length > DRAW_LIMITS.maxNumbers) return null;
  if (d.points.some(n => typeof n !== 'number' || !Number.isFinite(n) || n < DRAW_LIMITS.minCoord || n > DRAW_LIMITS.maxCoord)) return null;
  if (!d.by || !d.mapId || !Number.isInteger(d.floor) || d.floor < 0) return null;
  const text = d.tool === 'text' ? (d.text ?? '').trim().slice(0, DRAW_LIMITS.maxText) : '';
  if (d.tool === 'text' && !text) return null;
  return {
    tool: d.tool, points: d.points.map(round2), color: d.color.toLowerCase(), width: d.width,
    by: d.by, ...(d.byName ? { byName: d.byName.slice(0, DRAW_LIMITS.maxName) } : {}),
    mapId: d.mapId, floor: d.floor, ...(text ? { text } : {}),
  };
}

/** A drawing read back from the session: what does not fit the model is dropped rather than drawn wrong. */
export function drawingFromDoc(id: string, data: Record<string, unknown> | null | undefined): Drawing | null {
  if (!data) return null;
  const tool = data.tool as DrawShape;
  const points = data.points;
  if (!DRAW_SHAPES.includes(tool) || !Array.isArray(points) || points.length < 4 || points.length % 2 !== 0) return null;
  if (points.some(n => typeof n !== 'number' || !Number.isFinite(n))) return null;
  const width = ([1, 2, 3] as const).includes(data.width as DrawWidth) ? (data.width as DrawWidth) : 2;
  return {
    id, tool, points: points as number[],
    ...(typeof data.text === 'string' && data.text ? { text: data.text.slice(0, DRAW_LIMITS.maxText) } : {}),
    color: isHexColor(data.color) ? data.color : '#e05252', width,
    by: typeof data.by === 'string' ? data.by : '',
    ...(typeof data.byName === 'string' ? { byName: data.byName } : {}),
    mapId: typeof data.mapId === 'string' ? data.mapId : '',
    floor: typeof data.floor === 'number' ? data.floor : 0,
  };
}

/** Who may make a mark: a DM always; a player when the table lets players draw. */
export function mayDraw(isDm: boolean, tablePolicy: string | null | undefined): boolean { return isDm || tablePolicy !== 'dm'; }
/** Who may remove a mark: its maker, or a DM. */
export function mayErase(d: Pick<Drawing, 'by'>, uid: string | null | undefined, isDm: boolean): boolean { return isDm || (!!uid && d.by === uid); }
