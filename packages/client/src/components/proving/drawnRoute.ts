/**
 * 0.8.349 (U-ROUTE; D-SIGHT item 3's client half, owed to a user since 0.8.331 — "drawing a deliberately provoking
 * route by hand in the delve: the drag always takes the quiet way"): a seat draws its own route for an ORDINARY move,
 * square by square, and sees before it goes what the route costs and which steps provoke.
 *
 * The drag still sends `autoRoute: true` (the engine may walk another route as short that provokes less —
 * `quietWalkRoute`). A drawn route is sent WITHOUT it: the engine walks the squares as named and lets them provoke
 * (D-SIGHT tests: a Move without `autoRoute` walks the drawn squares). Every answer on the panel is the engine's own
 * `propose()` of that very command — the cost, the provoking steps (`Legality.provokes[].atStep`) and the refusal —
 * so nothing here re-judges a rule; this file only shapes the answer for the seat.
 */
import type { Command, Legality } from '@heroic4e/shared/combat/types.js';

export interface RouteCell { x: number; y: number }
/** The route the seat is drawing for its hero: the squares it will walk through, in order (its own square excluded).
 *  0.8.351 (O-FLIGHT): `altitudes` — a flier's height after each square (one per cell), the height chip's value when the
 *  square was tapped or set after; absent for a seat with no fly speed. */
export interface DrawnRoute { actorId: string; cells: RouteCell[]; altitudes?: number[] }

const same = (a: RouteCell, b: RouteCell): boolean => a.x === b.x && a.y === b.y;
const gap = (a: RouteCell, b: RouteCell): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/**
 * A tap on the map while drawing. The next square must touch the last one (or the hero), may not repeat a square or be
 * the hero's own, and the route stops at `limit` squares (a double move's worth — the engine judges the cost). A tap on
 * the route's last square takes it back. `warn` says why a tap was not taken (the route is then unchanged).
 */
export function routeTap(route: DrawnRoute, cell: RouteCell, moverPos: RouteCell, limit: number,
  /** 0.8.351 (O-FLIGHT): the height chip's value — the height this square is flown at. */
  altitude?: number): { route: DrawnRoute; warn: string | null } {
  const last = route.cells[route.cells.length - 1] ?? moverPos;
  if (route.cells.length && same(last, cell)) return { route: routeUndo(route), warn: null };
  if (gap(last, cell) !== 1) return { route, warn: 'Tap the next square along the route — one square at a time from your hero.' };
  if (same(cell, moverPos) || route.cells.some(c => same(c, cell))) return { route, warn: 'The route already crosses that square.' };
  if (route.cells.length >= limit) return { route, warn: `That is as far as you can move (${limit} squares) — press Go, or tap the last square to take it back.` };
  const cells = [...route.cells, { x: cell.x, y: cell.y }];
  if (altitude == null && !route.altitudes) return { route: { ...route, cells }, warn: null };
  const prev = route.altitudes?.[route.altitudes.length - 1] ?? 0;
  return { route: { ...route, cells, altitudes: [...(route.altitudes ?? route.cells.map(() => prev)), Math.max(0, Math.floor(altitude ?? prev))] }, warn: null };
}

/** Take the last square back (its height with it). */
export function routeUndo(route: DrawnRoute): DrawnRoute {
  if (!route.cells.length) return route;
  return { ...route, cells: route.cells.slice(0, -1), ...(route.altitudes ? { altitudes: route.altitudes.slice(0, -1) } : {}) };
}

/** 0.8.351 (O-FLIGHT): the height chip moved while the route is drawn — the leg to the LAST square flies at the new height
 *  (and every square tapped after it starts from there). No squares yet: nothing to set. */
export function routeSetHeight(route: DrawnRoute, altitude: number): DrawnRoute {
  if (!route.cells.length) return route;
  const h = Math.max(0, Math.floor(altitude));
  const alts = route.altitudes ? [...route.altitudes] : route.cells.map(() => h);
  alts[alts.length - 1] = h;
  return { ...route, altitudes: alts };
}

/** The heights of a route, said short: "flies ground → ↑2 → ↑1" with repeats folded. Null when it stays level. */
export function routeHeightsLine(route: DrawnRoute, startAltitude: number): string | null {
  if (!route.altitudes?.length) return null;
  const word = (n: number): string => (n > 0 ? `↑${n}` : 'ground');
  const out = [word(startAltitude)];
  let prev = startAltitude;
  for (const a of route.altitudes) if (a !== prev) { out.push(word(a)); prev = a; }
  return out.length > 1 ? `flies ${out.join(' → ')}` : null;
}

/** The squares the next tap may add: around the route's last square (or the hero), open (`isOpen`), not on the route. */
export function routeNextCells(route: DrawnRoute, moverPos: RouteCell, isOpen: (c: RouteCell) => boolean): RouteCell[] {
  const last = route.cells[route.cells.length - 1] ?? moverPos;
  const out: RouteCell[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const c = { x: last.x + dx, y: last.y + dy };
    if (same(c, moverPos) || route.cells.some(r => same(r, c)) || !isOpen(c)) continue;
    out.push(c);
  }
  return out;
}

/** The command a drawn route sends: the squares as drawn, and no `autoRoute` — the engine walks them and lets them provoke. */
export function routeCommand(route: DrawnRoute, mode: Extract<Command, { type: 'Move' }>['mode'],
  /** 0.8.351 (O-FLIGHT): the hero's height now — a route whose heights change from it is a flight with a height per square
   *  (`Move.altitudes`; the engine prices each leg, RC p.210). */
  startAltitude = 0): Extract<Command, { type: 'Move' }> {
  const path = route.cells.map(c => ({ x: c.x, y: c.y }));
  const alts = route.altitudes;
  if (alts && alts.length === path.length && alts.some(a => a !== startAltitude)) {
    return { type: 'Move', actorId: route.actorId, path, mode: mode === 'shift' ? 'shift' : 'fly', altitudes: [...alts] };
  }
  return { type: 'Move', actorId: route.actorId, path, mode };
}

/** 0.8.351 (O-FLIGHT): the drawn Move with its per-square heights — a flight (`Move.altitudes`; a single `altitude` the
 *  chip put on it is dropped, the last height is where it ends). */
export function withRouteHeights(cmd: Extract<Command, { type: 'Move' }>, altitudes: number[]): Extract<Command, { type: 'Move' }> {
  const { altitude: _end, ...rest } = cmd;
  return { ...rest, mode: cmd.mode === 'shift' ? 'shift' : 'fly', altitudes: [...altitudes] };
}

export interface RouteProvoke {
  /** The square the provoking step lands on (where the map rings it — the drag preview's marker). */
  cell: RouteCell;
  /** The square that step leaves — the one in the enemy's reach. */
  from: RouteCell;
  step: number;
  by: string;
  text: string;
}

export interface RouteBanner {
  title: string;
  /** What the route costs, or how to start one. */
  sub: string;
  provokes: RouteProvoke[];
  /** The engine's refusal (the first reason), when it refuses for a reason the Go flow cannot ask about. */
  problem: string | null;
  /** True while a seat's host has not yet answered (a guest seat): the panel says the engine rules on Go. */
  pending: boolean;
  canGo: boolean;
  goLabel: string;
  /** The squares for `renderPathPreview`: each tinted by its cost, ringed where its step provokes. */
  painted: Array<{ x: number; y: number; difficult?: boolean; hazard?: boolean; over?: boolean; provoke?: boolean }>;
  /** The map label at the route's end. */
  label: string | null;
}

/**
 * The panel for the route so far, from the engine's answer to `routeCommand` (`leg`): undefined = not answered yet,
 * null = no answer (a guest seat whose host did not reply) — the route can still be sent and the engine rules then.
 * `budget` = the squares the move action has left (the drag preview's reading).
 */
export function routeBanner(route: DrawnRoute, moverPos: RouteCell, leg: Legality | null | undefined,
  opts: { nameOf: (id: string) => string; budget: number; startAltitude?: number }): RouteBanner {
  const n = route.cells.length;
  if (!n) {
    return {
      title: 'Draw your route', sub: 'Tap the squares you walk through, one at a time from your hero — tap the last one again to take it back. Esc cancels.',
      provokes: [], problem: null, pending: false, canGo: false, goLabel: 'Go', painted: [], label: null,
    };
  }
  const costs = leg?.preview?.pathCosts;
  let cum = 0;
  let difficult = 0;
  const atStep = new Map<number, string[]>();
  for (const p of leg?.provokes ?? []) {
    if (p.atStep == null) continue;
    const list = atStep.get(p.atStep) ?? [];
    list.push(opts.nameOf(p.by));
    atStep.set(p.atStep, list);
  }
  const painted = route.cells.map((c, i) => {
    const pc = costs?.[i];
    if (pc?.difficult) difficult += 1;
    cum += pc?.cost ?? 1;
    return { x: c.x, y: c.y, difficult: !!pc?.difficult, hazard: !!pc?.hazard, over: cum > opts.budget, provoke: atStep.has(i) };
  });
  const provokes: RouteProvoke[] = [...atStep.entries()].sort((a, b) => a[0] - b[0]).map(([i, names]) => {
    const from = i === 0 ? moverPos : route.cells[i - 1];
    const cell = route.cells[i];
    return { cell, from, step: i + 1, by: names.join(', '), text: `Step ${i + 1} (out of ${from.x},${from.y}) provokes ${names.join(', ')}` };
  });
  const squares = leg?.cost.squares || cum;
  const doubleMove = !!leg?.preview?.needsDoubleMove;
  const parts = [`${squares} square${squares === 1 ? '' : 's'} of ${opts.budget}`];
  if (difficult) parts.push(`${difficult} difficult`);
  if (doubleMove) parts.push('needs a double move');
  if (leg?.preview?.entersHazard) parts.push('enters a hazard');
  // 0.8.351 (O-FLIGHT): the heights the chip set along the way.
  const heights = routeHeightsLine(route, opts.startAltitude ?? 0);
  if (heights) parts.push(heights);
  parts.push(provokes.length ? `provokes ${provokes.length === 1 ? 'once' : `${provokes.length} times`}` : (leg ? 'provokes nothing' : 'provokes: the engine rules on Go'));
  // A double move or a hazard is asked about on Go (as a drag asks); any other refusal is the route's problem.
  const askable = doubleMove || !!leg?.preview?.entersHazard;
  const problem = leg && !leg.legal && !askable ? (leg.reasons[0] ?? 'The engine refuses that route.') : null;
  const end = route.cells[n - 1];
  const endHeight = route.altitudes?.[route.altitudes.length - 1] ?? 0;
  return {
    title: `Your route: ${n} square${n === 1 ? '' : 's'}`,
    sub: parts.join(' · '),
    provokes,
    problem,
    pending: leg === undefined,
    canGo: !problem,
    goLabel: `Go to ${end.x},${end.y}${provokes.length ? ' and provoke' : ''}`,
    painted,
    label: `${squares} sq${doubleMove ? ' · ×2' : ''}${endHeight > 0 ? ` · ↑${endHeight}` : ''}`,
  };
}
