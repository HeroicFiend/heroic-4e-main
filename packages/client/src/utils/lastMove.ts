/**
 * 0.8.366 (aU27VzgN — "an option for the DM to show a selected token's movement on its most recent turn"):
 * a creature's last turn of movement, kept so the DM can retrace it on the map as a dashed line coloured by how it
 * moved (a shift reads apart from a walk by its dotted line as well as its colour).
 *
 * Where it comes from:
 *  - a table the rules engine runs (a delve, an engine-run campaign fight) — the engine's own `Moved` events carry the
 *    path and the mode; the page keeps the latest turn's legs per creature while it is open;
 *  - a by-hand table — nothing kept a path (a drop wrote x and y only), so the drop now writes `lastMove` on the token
 *    beside its square: the legs of the creature's current turn, replaced when its next turn starts.
 *
 * Nothing here draws on its own: the DM turns it on for one token (the token's pop-up or its right-click menu).
 */

export interface MoveCell { x: number; y: number }

/** One leg of a turn's movement: how it moved, and the squares from where it started to where it stopped. */
export interface MoveLeg {
  mode: string;
  path: MoveCell[];
}

/** A creature's latest turn of movement. `turn` keys the turn it belongs to (`r<round>:<turn holder>`), null outside a
 *  fight (then it is the last move alone). `at` = when the last leg landed (ms). */
export interface LastMove {
  legs: MoveLeg[];
  turn: string | null;
  at: number;
}

/** Caps, so a token document stays small: legs per turn, squares per leg. */
export const LAST_MOVE_LIMITS = { legs: 8, cells: 64 } as const;

export interface MoveTrailStyle {
  color: number;
  /** Dash and gap lengths in pixels at a 50 px square. */
  dash: readonly [number, number];
  word: string;
}

const STYLE: Record<string, MoveTrailStyle> = {
  walk: { color: 0x8fc7ff, dash: [12, 7], word: 'Walk' },
  shift: { color: 0xffd257, dash: [3, 5], word: 'Shift' },
  run: { color: 0xff9f43, dash: [18, 6], word: 'Run' },
  charge: { color: 0xff6b6b, dash: [18, 6], word: 'Charge' },
  fly: { color: 0x7be0d6, dash: [12, 7], word: 'Fly' },
  climb: { color: 0xc9a46b, dash: [8, 6], word: 'Climb' },
  swim: { color: 0x5aa9e6, dash: [8, 6], word: 'Swim' },
  crawl: { color: 0xb8b8b8, dash: [6, 6], word: 'Crawl' },
  squeeze: { color: 0xb8b8b8, dash: [6, 6], word: 'Squeeze' },
  teleport: { color: 0xc59bff, dash: [2, 9], word: 'Teleport' },
  forced: { color: 0xff6b6b, dash: [6, 4], word: 'Moved by force' },
  granted: { color: 0xa3e07b, dash: [12, 7], word: 'Moved' },
};

/** How a leg of this mode is drawn and named. An unknown mode draws as a walk, under its own name. */
export function moveTrailStyle(mode: string): MoveTrailStyle {
  const s = STYLE[mode];
  if (s) return s;
  const word = mode ? mode.charAt(0).toUpperCase() + mode.slice(1) : 'Walk';
  return { ...STYLE.walk, word };
}

/** The turn a move belongs to: `r<round>:<turn holder>`, or null outside a fight. */
export function moveTurnKey(round: number | null | undefined, turnHolder: string | null | undefined): string | null {
  if (round == null || !turnHolder) return null;
  return `r${round}:${turnHolder}`;
}

function sameCell(a: MoveCell | undefined, b: MoveCell | undefined): boolean {
  return !!a && !!b && a.x === b.x && a.y === b.y;
}

/** A leg from where the creature stood and the squares it went through (the start is added when the path leaves it
 *  out, a repeated square is dropped, and a long path keeps its first and last squares). Null for no movement. */
export function makeLeg(mode: string, from: MoveCell, path: readonly MoveCell[]): MoveLeg | null {
  const cells: MoveCell[] = [{ x: from.x, y: from.y }];
  for (const c of path) {
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
    if (!sameCell(cells[cells.length - 1], c)) cells.push({ x: c.x, y: c.y });
  }
  if (cells.length < 2) return null;
  if (cells.length > LAST_MOVE_LIMITS.cells) {
    const keep = cells.slice(0, LAST_MOVE_LIMITS.cells - 1);
    keep.push(cells[cells.length - 1]);
    return { mode: mode || 'walk', path: keep };
  }
  return { mode: mode || 'walk', path: cells };
}

/**
 * Adds a leg to a creature's record. In a fight a leg of the same turn is added to the turn's legs; a leg of a later
 * turn starts the record again. Outside a fight (turn null) the record is the last leg alone.
 */
export function recordMove(prev: LastMove | null | undefined, leg: MoveLeg | null, turn: string | null, at: number): LastMove | null {
  if (!leg) return prev ?? null;
  if (turn != null && prev && prev.turn === turn) {
    const legs = [...prev.legs, leg].slice(-LAST_MOVE_LIMITS.legs);
    return { legs, turn, at };
  }
  return { legs: [leg], turn, at };
}

/** Squares a leg covers (a teleport counts as one jump). */
export function legSquares(leg: MoveLeg): number {
  return Math.max(0, leg.path.length - 1);
}

/** The words for a record: "Walk 4 squares, then Shift 1". */
export function lastMoveSummary(lm: LastMove | null | undefined): string {
  if (!lm || lm.legs.length === 0) return 'No movement kept yet';
  return lm.legs.map((l, i) => {
    const s = moveTrailStyle(l.mode);
    const n = legSquares(l);
    const what = l.mode === 'teleport' ? `${s.word}` : `${s.word} ${n}${i === 0 ? (n === 1 ? ' square' : ' squares') : ''}`;
    return i === 0 ? what : `then ${what}`;
  }).join(', ');
}

/** A token document's `lastMove`, checked (anything malformed reads as none). */
export function cleanLastMove(raw: unknown): LastMove | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { legs?: unknown; turn?: unknown; at?: unknown };
  if (!Array.isArray(r.legs)) return null;
  const legs: MoveLeg[] = [];
  for (const l of r.legs.slice(-LAST_MOVE_LIMITS.legs)) {
    if (!l || typeof l !== 'object') continue;
    const leg = l as { mode?: unknown; path?: unknown };
    if (!Array.isArray(leg.path)) continue;
    const path = leg.path
      .filter((c): c is MoveCell => !!c && typeof (c as MoveCell).x === 'number' && typeof (c as MoveCell).y === 'number')
      .slice(0, LAST_MOVE_LIMITS.cells)
      .map(c => ({ x: c.x, y: c.y }));
    if (path.length < 2) continue;
    legs.push({ mode: typeof leg.mode === 'string' ? leg.mode.slice(0, 20) : 'walk', path });
  }
  if (!legs.length) return null;
  return { legs, turn: typeof r.turn === 'string' ? r.turn.slice(0, 120) : null, at: typeof r.at === 'number' ? r.at : 0 };
}

/**
 * A dashed polyline as plain segments: the dash pattern runs on across the corners (a leg that turns does not start
 * its dashes again at each square). Points are in pixels.
 */
export function dashSegments(points: readonly MoveCell[], dash: readonly [number, number]): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  const [on, off] = dash;
  if (points.length < 2 || on <= 0) return out;
  let drawing = true;
  let left = on;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const nx = (b.x - a.x) / len;
    const ny = (b.y - a.y) / len;
    let pos = 0;
    while (pos < len) {
      const step = Math.min(left, len - pos);
      if (drawing) out.push([a.x + nx * pos, a.y + ny * pos, a.x + nx * (pos + step), a.y + ny * (pos + step)]);
      pos += step;
      left -= step;
      if (left <= 1e-9) {
        drawing = !drawing;
        left = drawing ? on : Math.max(off, 0.0001);
      }
    }
  }
  return out;
}

/** The point a fraction of the way along a polyline (by length). */
export function pointAlong(points: readonly MoveCell[], t: number): MoveCell {
  if (points.length === 0) return { x: 0, y: 0 };
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  let want = total * Math.min(1, Math.max(0, t));
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (want <= len && len > 0) return { x: a.x + (b.x - a.x) * (want / len), y: a.y + (b.y - a.y) * (want / len) };
    want -= len;
  }
  return { ...points[points.length - 1] };
}
