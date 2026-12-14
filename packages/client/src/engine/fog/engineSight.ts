/**
 * The map's sight shading, read from the ENGINE's own sight rule.
 *
 * Since 0.8.330 the engine sees by corner lines (`hasLineOfSight` → `cornerLinesClear`, PHB p.273: "Pick a corner of
 * your space and trace an imaginary line from that corner to any part of the target's space"): a rogue beside the end
 * of a wall sees past it, a lone pillar gives cover instead of a shadow. The map kept shading with its own raycaster
 * from the token's centre, so a square the engine let you target could be drawn dark, and a monster the engine had
 * put in the seat's view stood hidden in that dark (the fog hides tokens on unseen squares). A delve now shades from
 * the same Terrain the engine builds out of the view's battlefield and its sight-blocking zones, square by square.
 *
 * Cost. `hasLineOfSight` is the centre lines (cheap) and, where none is clear, the corner lines (`cornerLinesClear`,
 * up to 36 traced lines before it can say no). Asked of every square of a 70 × 52 delve with its doors open that was
 * 100–250 ms per hero step. So:
 *   - only squares a sight line could get to, or end on, are asked (`reachFrom`, and any square beside it) — the
 *     engine's answer still decides every square asked;
 *   - the centre lines are judged at once (`engineSightNow`), the corner lines in slices between frames
 *     (`advanceEngineSight`), and the map is re-shaded when they finish;
 *   - a step to a neighbouring square keeps what that viewer was drawn with, wherever it is still to be asked (`held`):
 *     those squares are asked first and dropped the moment the engine says no, so a goblin seen only by a corner line
 *     does not blink out for the quarter second each step takes. Every other square only ever grows towards the
 *     engine's answer;
 *   - each finished answer is kept per terrain content (`Terrain.sightKey`, the key the engine's own sight caches use)
 *     and viewer square, so a recompute with nobody moved, or a hero back on a square it stood on, is a lookup; the
 *     store is capped by the squares it holds and emptied when the table is left (`clearEngineSight`).
 * `hasLineOfSight` without heights is exactly "a centre line of any footprint pair is clear, else the corner lines"; the
 * unit tests compare every square with it, in hand-built rooms and a few hundred random ones.
 *
 * 0.8.349 (U-ROUTE; D-SIGHT's owed client half): heights. A cloud that reaches only so high (`Zone.band`) hides by the
 * levels its centre lines pass through, so a viewer flying above it, and a creature flying above it, are judged as the
 * engine judges them: each square at its ground by `sightToSquare`'s rule (the viewer's column, the square's ground
 * level), and each creature the view places (`SightTarget`) by `combatantsSee`'s (both columns) - a creature seen
 * over the cloud has its squares lit, so the fog does not hide a token the engine lets the seat see. With no banded
 * cloud on the board heights change no line, and nothing is asked twice.
 */
import {
  buildTerrain, columnOf, cornerLinesClear, footprintCells, hasLineOfSight, heightOf, isSolid, lineClear, wallBetween,
  type Terrain, type TerrainSource, type TerrainZone, type VerticalSpan,
} from '@heroic4e/shared/combat/geometry.js';
import type { PlayerView } from '@heroic4e/shared/combat/types.js';

/** One creature (or light) the party sees from: its committed square, its size in squares, how far its sight is drawn. */
export interface SightViewer {
  id: string;
  x: number;
  y: number;
  /** Squares per side (Medium 1, Large 2 …). */
  size: number;
  /** Squares, counted the 4e way (the larger of the two axis gaps from its space). `Infinity` = as far as it sees. */
  radius: number;
  /** 0.8.349 (U-ROUTE): the level its feet stand at (`heightOf`: the square's elevation plus its flight); absent = 0. */
  altitude?: number;
}

/** 0.8.349 (U-ROUTE): a creature on the board (either side) whose own squares are lit when a party viewer sees it the
 *  way the engine's `combatantsSee` does - at the heights both stand at. */
export interface SightTarget { x: number; y: number; size: number; altitude?: number }

/** The banded sight-blocking clouds on the board, as a key ('' = none). Only a cloud that reaches so high (`Zone.band`)
 *  makes heights change a line (`lineClear` with `vertical`). */
function bandsSignature(t: Terrain): string {
  if (!t.sightBlockingBands) return '';
  const out: string[] = [];
  for (const [k, bands] of t.sightBlockingBands) {
    if (bands.some(b => !!b)) out.push(`${k}:${bands.map(b => (b ? `${b.low}-${b.high}` : '*')).join('/')}`);
  }
  return out.join(' ');
}

/** The levels a viewer's (or target's) column spans - the engine's `columnOf`. */
const columnFor = (at: { altitude?: number }, size: number): VerticalSpan =>
  columnOf({ pos: {}, altitude: Math.max(0, at.altitude ?? 0), sizeCells: size });

interface Job {
  t: Terrain;
  v: SightViewer;
  /** Squares no centre line reaches, still to be asked of the corner lines — the held ones first. */
  rest: Array<{ x: number; y: number }>;
  next: number;
  out: Set<string>;
  /** Squares this viewer was drawn with a step ago that are still to be asked: drawn until the engine answers. */
  held: Set<string>;
}

/** The finished answers kept, counted in squares (a fully open 70 × 52 hall is ~3,600 a viewer square). */
const MEMO_CELL_CAP = 200_000;
/** How far (squares, either axis) a viewer may have gone and still keep what it was drawn with — one step of a move,
 *  with room for two steps landing in one recompute. A teleport starts from the centre lines. */
const HOLD_STEP = 2;
const memo = new Map<string, ReadonlySet<string>>();
let memoCells = 0;
const jobs = new Map<string, Job>();
/** The viewer keys the last `engineSightNow` asked for — a job nobody wants any more is dropped. */
let wanted = new Set<string>();
/** What each viewer (by id) was last drawn with: its square and the answer or job behind it. */
const lastDrawn = new Map<string, { x: number; y: number; size: number; from: ReadonlySet<string> | Job }>();

/** The zones of a seat's view that hinder sight (`PlayerView.zones`' sight flags), as the engine's terrain reads them;
 *  a zone that does neither is left out (it changes no line). */
export function sightZonesOf(zones: ReadonlyArray<PlayerView['zones'][number]> | null | undefined): TerrainZone[] {
  const out: TerrainZone[] = [];
  for (const z of zones ?? []) {
    // 0.8.353 (O-ITEMS2, plan decision 11): a zone of light or darkness rides along (`Terrain.light` — it changes no line of
    // sight, so `sightKey` and the kept answers are untouched; placePick/routeUx terrains read the light too).
    if (!z.blocksSight && !z.totalConcealment && !z.light) continue;
    out.push({
      cells: z.cells, ownerId: z.ownerId, ...(z.band ? { band: z.band } : {}),
      effects: { ...(z.blocksSight ? { blocksSight: true } : {}), ...(z.totalConcealment ? { totalConcealment: true } : {}), ...(z.exceptOwner ? { exceptOwner: true } : {}), ...(z.light ? { light: z.light } : {}) },
    });
  }
  return out;
}

const keyFor = (t: Terrain, v: SightViewer, bands: string): string =>
  `${t.sightKey ?? ''}#${v.x},${v.y},${v.size},${v.radius}${bands ? `@${v.altitude ?? 0}|${bands}` : ''}`;

/** Forget every kept answer and every job — the table was left (`useFogSync.stopSync`). */
export function clearEngineSight(): void {
  memo.clear();
  memoCells = 0;
  jobs.clear();
  lastDrawn.clear();
  wanted = new Set();
}

/** How much is kept: finished answers and the squares they hold (for the tests and a memory probe). */
export function engineSightKept(): { answers: number; cells: number } {
  return { answers: memo.size, cells: memoCells };
}

/** One of the eight squares around this one is in reach. */
function besideReach(reach: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const nx = x + dx, ny = y + dy;
    if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h && reach[ny * w + nx]) return true;
  }
  return false;
}

/**
 * The open squares a sight line from this viewer could pass through — a generous superset, never the answer itself.
 * A line enters a square across an edge with no wall on it (it enters no solid square and crosses no wall), or passes
 * exactly through a grid corner into the diagonal square. There the engine's two lines differ:
 *   - a corner line (`aroundCorner`) and a centre line on a map with walls (`crossesWall`) pass a corner only where one
 *     side of the line there is clear (no solid square, no wall running from that corner) — the "diagonal pinch";
 *   - a centre line on a map with no wall segments at all checks no corner (`lineClear` skips `crossesWall`), so it
 *     slips between two solid squares that meet only at a corner.
 * The walk follows the more generous of the two, so it refuses nothing the engine allows; every square outside it, and
 * not beside it (a line may END on a square's corner or edge without passing it — `besideReach`), is one the engine
 * would also say no to.
 */
function reachFrom(t: Terrain, v: SightViewer, inBox: (x: number, y: number) => boolean): Uint8Array {
  const W = t.width, H = t.height;
  const reach = new Uint8Array(W * H);
  const noWalls = t.walls.size === 0;
  const open = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && !isSolid(t, { x, y });
  const wall = (ax: number, ay: number, bx: number, by: number): boolean => wallBetween(t, { x: ax, y: ay }, { x: bx, y: by });
  const queue: number[] = [];
  for (let y = v.y; y < v.y + v.size; y++) for (let x = v.x; x < v.x + v.size; x++) {
    if (x >= 0 && y >= 0 && x < W && y < H) { reach[y * W + x] = 1; queue.push(y * W + x); }
  }
  while (queue.length) {
    const i = queue.pop()!;
    const x = i % W, y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (!open(nx, ny) || !inBox(nx, ny) || reach[ny * W + nx]) continue;
      if (dx === 0 || dy === 0) { if (wall(x, y, nx, ny)) continue; }
      else if (!noWalls) {
        // The grid corner the diagonal passes and the two squares beside the line there: (x+dx, y) and (x, y+dy).
        // Side A holds the square (x+dx, y) and the two walls from the corner along its edges; side B the other.
        const a = !open(x + dx, y) || wall(x, y, x + dx, y) || wall(x + dx, y, nx, ny);
        const b = !open(x, y + dy) || wall(x, y, x, y + dy) || wall(x, y + dy, nx, ny);
        if (a && b) continue;
      }
      reach[ny * W + nx] = 1;
      queue.push(ny * W + nx);
    }
  }
  return reach;
}

/** The centre-line pass: every square a centre line reaches goes in at once, the rest of the reachable ones wait —
 *  those `hold` names (what the viewer was drawn with a step ago) first, drawn until they are asked. */
function startJob(t: Terrain, v: SightViewer, hold: ReadonlySet<string> | null, ground: ((x: number, y: number) => number) | null): Job {
  const out = new Set<string>();
  const first: Job['rest'] = [];
  const later: Job['rest'] = [];
  const held = new Set<string>();
  const r = v.radius;
  const x0 = Number.isFinite(r) ? Math.max(0, v.x - r) : 0;
  const y0 = Number.isFinite(r) ? Math.max(0, v.y - r) : 0;
  const x1 = Number.isFinite(r) ? Math.min(t.width - 1, v.x + v.size - 1 + r) : t.width - 1;
  const y1 = Number.isFinite(r) ? Math.min(t.height - 1, v.y + v.size - 1 + r) : t.height - 1;
  const inBox = (x: number, y: number): boolean => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const reach = reachFrom(t, v, inBox);
  const feet = footprintCells({ x: v.x, y: v.y }, v.size);
  // 0.8.349: with a banded cloud on the board, the centre lines run at the heights `sightToSquare` judges them at.
  const eye = ground ? columnFor(v, v.size) : null;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (x >= v.x && x < v.x + v.size && y >= v.y && y < v.y + v.size) { out.add(`${x},${y}`); continue; }
      if (!reach[y * t.width + x] && !besideReach(reach, t.width, t.height, x, y)) continue;
      const b = { x, y };
      const k = `${x},${y}`;
      const level = eye && ground ? ground(x, y) : 0;
      const vertical = eye ? { a: eye, b: { low: level, high: level } } : undefined;
      if (feet.some(a => lineClear(t, a, b, 'sight', v.id, vertical))) out.add(k);
      else if (hold?.has(k)) { first.push(b); held.add(k); }
      else later.push(b);
    }
  }
  return { t, v, rest: first.length ? first.concat(later) : later, next: 0, out, held };
}

function finish(key: string, job: Job): void {
  jobs.delete(key);
  if (memo.has(key)) return;
  memo.set(key, job.out);
  memoCells += job.out.size;
  while (memoCells > MEMO_CELL_CAP && memo.size > 1) {
    const [oldest, cells] = memo.entries().next().value!;
    memo.delete(oldest);
    memoCells -= cells.size;
  }
}

/** What this viewer was drawn with a step ago, if it was a step ago (`HOLD_STEP`); null otherwise. */
function holdFor(v: SightViewer): ReadonlySet<string> | null {
  const last = lastDrawn.get(v.id);
  if (!last || last.size !== v.size || Math.max(Math.abs(last.x - v.x), Math.abs(last.y - v.y)) > HOLD_STEP) return null;
  if (!('out' in last.from)) return last.from as ReadonlySet<string>;
  const job = last.from as Job;
  return job.held.size ? new Set([...job.out, ...job.held]) : job.out;
}

/**
 * What the viewers see now: every finished answer, plus the centre lines (and the held squares) of any still being
 * worked out. `pending` says corner lines are still to be traced (`advanceEngineSight`). `zones` = the sight-blocking
 * zones on the board (a Cloud of Darkness), as the view carries them.
 */
export function engineSightNow(source: TerrainSource, viewers: readonly SightViewer[], zones: readonly TerrainZone[] = [],
  targets: readonly SightTarget[] = []): { visible: Set<string>; pending: boolean } {
  const visible = new Set<string>();
  const t = buildTerrain(source, zones);
  const bands = bandsSignature(t);
  const elevation = (source as { elevation?: Record<string, number> }).elevation;
  const ground = bands ? (x: number, y: number): number => elevation?.[`${x},${y}`] ?? 0 : null;
  const keys = new Set<string>();
  let pending = false;
  for (const v of viewers) {
    const key = keyFor(t, v, bands);
    keys.add(key);
    const hit = memo.get(key);
    if (hit) {
      memo.delete(key); memo.set(key, hit); // most recent last
      for (const k of hit) visible.add(k);
      lastDrawn.set(v.id, { x: v.x, y: v.y, size: v.size, from: hit });
      continue;
    }
    let job = jobs.get(key);
    if (!job) { job = startJob(t, v, holdFor(v), ground); jobs.set(key, job); }
    lastDrawn.set(v.id, { x: v.x, y: v.y, size: v.size, from: job });
    if (job.next >= job.rest.length) { finish(key, job); for (const k of job.out) visible.add(k); continue; }
    pending = true;
    for (const k of job.out) visible.add(k);
    for (const k of job.held) visible.add(k);
  }
  wanted = keys;
  for (const key of [...jobs.keys()]) if (!wanted.has(key)) jobs.delete(key);
  if (bands) litSeenTargets(t, viewers, targets, visible);
  return { visible, pending };
}

/** 0.8.349 (U-ROUTE): a creature a party viewer sees by `combatantsSee`'s rule - both columns - has its squares lit,
 *  though its square at the ground is hidden (a flyer above a fog bank). Only asked with a banded cloud on the board:
 *  without one a creature's squares are seen exactly when the creature is. */
function litSeenTargets(t: Terrain, viewers: readonly SightViewer[], targets: readonly SightTarget[], visible: Set<string>): void {
  const seers = viewers.filter(v => v.radius === Infinity);
  if (!seers.length) return;
  for (const g of targets) {
    const cells = footprintCells({ x: g.x, y: g.y }, g.size);
    if (cells.every(c => visible.has(`${c.x},${c.y}`))) continue;
    const col = columnFor(g, g.size);
    if (seers.some(v => hasLineOfSight(t, { x: v.x, y: v.y }, v.size, { x: g.x, y: g.y }, g.size, v.id, { a: columnFor(v, v.size), b: col }))) {
      for (const c of cells) visible.add(`${c.x},${c.y}`);
    }
  }
}

/** Trace corner lines for up to `budgetMs`; true while work remains. */
export function advanceEngineSight(budgetMs: number): boolean {
  const until = performance.now() + budgetMs;
  for (const [key, job] of jobs) {
    if (!wanted.has(key)) { jobs.delete(key); continue; }
    const { t, v } = job;
    const pos = { x: v.x, y: v.y };
    while (job.next < job.rest.length) {
      const b = job.rest[job.next++];
      const k = `${b.x},${b.y}`;
      if (cornerLinesClear(t, pos, v.size, b, 1, 'sight', v.id)) job.out.add(k);
      job.held.delete(k);
      if ((job.next & 3) === 0 && performance.now() > until) return true;
    }
    finish(key, job);
  }
  return jobs.size > 0;
}

/** The engine's sight for these viewers, all at once — what the map settles on. */
export function engineVisibleCells(source: TerrainSource, viewers: readonly SightViewer[], zones: readonly TerrainZone[] = [],
  targets: readonly SightTarget[] = []): Set<string> {
  let now = engineSightNow(source, viewers, zones, targets);
  while (now.pending) {
    advanceEngineSight(Infinity);
    now = engineSightNow(source, viewers, zones, targets);
  }
  return now.visible;
}

/**
 * 0.8.353 (T-FOG): the engine's sight for these viewers WITHOUT touching what the fog is working on — no job started or
 * dropped, no answer kept, nothing recorded as drawn (the fog watchdog asks it beside the fog, from the view's squares).
 * `cachedOnly`: answer only from finished answers already kept (cheap; null when any viewer's is not), else trace what is
 * missing here and now (a full answer, up to a few hundred ms on a big open map — the watchdog does it only when it
 * raises a breadcrumb).
 */
export function engineSightReadOnly(source: TerrainSource, viewers: readonly SightViewer[], zones: readonly TerrainZone[] = [],
  targets: readonly SightTarget[] = [], opts: { cachedOnly?: boolean } = {}): Set<string> | null {
  const t = buildTerrain(source, zones);
  const bands = bandsSignature(t);
  const elevation = (source as { elevation?: Record<string, number> }).elevation;
  const ground = bands ? (x: number, y: number): number => elevation?.[`${x},${y}`] ?? 0 : null;
  const visible = new Set<string>();
  for (const v of viewers) {
    const hit = memo.get(keyFor(t, v, bands));
    if (hit) { for (const k of hit) visible.add(k); continue; }
    if (opts.cachedOnly) return null;
    const job = startJob(t, v, null, ground);
    const pos = { x: v.x, y: v.y };
    for (const b of job.rest) if (cornerLinesClear(t, pos, v.size, b, 1, 'sight', v.id)) job.out.add(`${b.x},${b.y}`);
    for (const k of job.out) visible.add(k);
  }
  if (bands) litSeenTargets(t, viewers, targets, visible);
  return visible;
}

/** 0.8.349 (U-ROUTE): the view's creatures as sight targets, each at the height it stands at (`heightOf`). */
export function sightTargetsOf(combatants: ReadonlyArray<{ pos: { x: number; y: number; elev?: number }; sizeCells?: number; altitude?: number }> | null | undefined): SightTarget[] {
  return (combatants ?? []).map(c => ({ x: c.pos.x, y: c.pos.y, size: Math.max(1, c.sizeCells ?? 1), altitude: heightOf(c) }));
}
