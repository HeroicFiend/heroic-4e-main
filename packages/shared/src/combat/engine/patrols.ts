/**
 * 0.8.351 (lane O-GEN; Nov 5 decision 10 — "Patrols search toward the last seen hero, chase in sight, open doors,
 * resume their route after a fight, run in any room, path large monsters 2x2").
 *
 * The exploration-clock half of a patrol (`Combatant.patrol`, generator v12+ delves). `advancePatrols` (turns.ts) calls
 * `walkPatrol` for every unalerted patrol, then runs the contact check. A patrol is in one of three modes:
 *
 *   route  — walks its route back and forth (the 0.8.348 beat). A closed, unlocked, unwarded door on the route is
 *            opened and walked through (it used to turn the patrol round); a locked or warded one, a wall or a body in
 *            the way still turns it round.
 *   search — it HEARD something: a hero opening a door, a trap springing, a fight breaking out, within
 *            `PATROL_HEARING` squares. It makes for the square the sound came from (`lastSeen`) by the shortest way
 *            its body fits through, opening doors on the way, at the beat's pace.
 *   return — nothing there (or no way there): it walks back to the nearest square of its route and takes up its beat
 *            again ("resume the route").
 *
 * Contact is unchanged: a patrol that sees a hero, or is seen, wakes its home room, and the fight is the brain's — an
 * alerted patrol hunts the hero it can see, or the square it last saw one on (`patrolChaseGoal`, read by the brain).
 * `lastSeen` is written when it hears something, when it is in contact with a hero, and at the start of each of its
 * turns in a fight while it sees one (`notePatrolSighting`).
 *
 * Bodies of any size: every step moves the whole footprint (a Large patrol's 2x2), and a door is crossed only when the
 * whole footprint clears the doorway. Every choice here is deterministic (sorted ids, a fixed neighbour order, no
 * dice), so a replay walks the same squares. The search is a breadth-first walk over the map capped at
 * `PATROL_SEARCH_NODES` squares, done at most once per patrol per exploration step.
 *
 * 0.8.353 (lane O-GEN2 — OWED-0.8.351-after "a patrol does not hear through anything but distance and does not react to
 * a hero it almost sees"; "a Large walker never squeezes along a one-wide passage"):
 *   - A SOUND TRAVELS (`soundField`): it spreads square by square over the floor, never through rock or a wall; a door
 *     it passes (shut, locked or warded) muffles it by `DOOR_MUFFLE` squares, an open one not at all. Each source has a
 *     loudness in squares of travel (`PATROL_LOUDNESS`: a door 12, a trap 12, a fight 20). A patrol hears it when any
 *     square of its body lies within that travel — a fight in the next room through an open door is heard, a door
 *     opened behind three walls is not.
 *   - SOMETHING MOVED (`patrolGlimpse`): a hero who moves where an unalerted patrol ALMOST sees it — in its line of
 *     sight but hidden from it, or out of its sight on a square beside one it sees, within `PATROL_GLIMPSE` squares —
 *     turns the patrol toward that square (mode `search`, cause `glimpse`). It wakes nobody until it actually sees.
 *   - A search lasts `PATROL_SEARCH_STEPS` exploration steps; at the square it looks round for `PATROL_LOOK_STEPS`
 *     more, then it walks back and takes up its beat ("searches that way for a few turns, then resumes").
 *   - A walker with `PatrolState.squeeze` (generator v14's Large walkers on a one-wide beat) squeezes: a step its whole
 *     body cannot take but a body one size smaller can costs two squares of its pace (half speed), and while its body
 *     does not fit where it stands it has the `squeezing` condition (−5 to attack rolls, grants combat advantage).
 */
import type { Cell, Combatant, DoorDef, EncounterState, PatrolState } from '../types.js';
import type { Ctx } from './ctx.js';
import { combatantsSee, doorEdges, footprintCells, inBounds, sightToSquare, type Terrain } from '../geometry.js';
import { byCodePoint } from '../compare.js';
import { canSee, has, hiddenFrom } from '../conditions.js';
import { addCondition, endCondition } from './effects.js';
import { fullSizeCells } from '../squeezeSpace1110.js';

/** 0.8.351: squares away a patrol heard a door, a trap or a fight (Chebyshev, through walls). 0.8.353: the travel of a
 *  door's or a trap's sound (`PATROL_LOUDNESS`), kept as the name older callers read. */
export const PATROL_HEARING = 12;
/** 0.8.353 (O-GEN2): how far each sound travels, in squares of floor (`soundField`). */
export const PATROL_LOUDNESS = { door: 12, trap: 12, fight: 20 } as const;
/** 0.8.353: squares of travel a door the sound passes takes off it when it is not open. */
export const DOOR_MUFFLE = 4;
/** 0.8.353: how near (Chebyshev, from any square of its body) a patrol must be to half-see a moving hero. */
export const PATROL_GLIMPSE = 6;
/** 0.8.353: exploration steps a search lasts before the patrol gives up and walks back. */
export const PATROL_SEARCH_STEPS = 6;
/** 0.8.353: exploration steps it looks round the square it made for. */
export const PATROL_LOOK_STEPS = 2;
/** The search's ceiling, in squares looked at (a medium delve map is about 2,500 squares). */
export const PATROL_SEARCH_NODES = 6000;

const DIRS: ReadonlyArray<Cell> = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];
const key = (c: Cell): string => `${c.x},${c.y}`;
const same = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y;

/** The doors that are not open, indexed by the edges they close ("x,y|x,y", both ways) and the squares they fill.
 *  Built once per walk or per distance field (the step check runs thousands of times in a field). */
export interface DoorIndex { edges: Map<string, DoorDef>; cells: Map<string, DoorDef> }
export function doorIndexOf(state: EncounterState): DoorIndex {
  const edges = new Map<string, DoorDef>(), cells = new Map<string, DoorDef>();
  for (const door of state.battlefield.doors) {
    if (door.state === 'open') continue;
    for (const e of doorEdges(door)) { edges.set(`${key(e.a)}|${key(e.b)}`, door); edges.set(`${key(e.b)}|${key(e.a)}`, door); }
    for (const c of door.cells) cells.set(key(c), door);
  }
  return { edges, cells };
}

/** A door that is not open whose leaf (an edge, or a door square) lies across this whole-body step. */
export function doorAcrossStep(idx: DoorIndex, from: Cell, size: number, d: Cell): DoorDef | null {
  if (!idx.edges.size && !idx.cells.size) return null;
  for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
    const fx = from.x + dx, fy = from.y + dy, gx = fx + d.x, gy = fy + d.y;
    const door = idx.edges.get(`${fx},${fy}|${gx},${gy}`) ?? idx.cells.get(`${gx},${gy}`);
    if (door) return door;
  }
  return null;
}

/** Can this door be opened by a patrol (not locked, not warded)? */
function openable(door: DoorDef): boolean {
  return door.state === 'closed' && !door.warded;
}

/**
 * One orthogonal whole-body step from `from` by `d`, judged against the walls, the solid squares and the doors (a
 * closed door that `openDoors` allows is reported, not refused). Creatures are not looked at here.
 */
function terrainStep(idx: DoorIndex, t: Terrain, from: Cell, size: number, d: Cell, openDoors: boolean): { ok: boolean; door?: DoorDef } {
  const door = doorAcrossStep(idx, from, size, d);
  if (door && (!openDoors || !openable(door))) return { ok: false };
  // A wall segment that is this door's own closed leaf does not bar the step (the patrol opens it).
  const wall = (ax: number, ay: number, bx: number, by: number): boolean => {
    if (!t.walls.size) return false;
    const k = `${ax},${ay}|${bx},${by}`;
    return t.walls.has(k) && !(door && idx.edges.get(k) === door);
  };
  const tx = from.x + d.x, ty = from.y + d.y;
  for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
    const gx = tx + dx, gy = ty + dy;
    if (gx < 0 || gy < 0 || gx >= t.width || gy >= t.height) return { ok: false };
    const k = `${gx},${gy}`;
    if (t.blocked.has(k)) return { ok: false };
    if (t.closedDoors.has(k) && !(door && idx.cells.get(k) === door)) return { ok: false };
    if (wall(from.x + dx, from.y + dy, gx, gy)) return { ok: false };
    // No wall (or closed door) may run between two squares of the body where it ends.
    if (dx + 1 < size && wall(gx, gy, gx + 1, gy)) return { ok: false };
    if (dy + 1 < size && wall(gx, gy, gx, gy + 1)) return { ok: false };
  }
  return door ? { ok: true, door } : { ok: true };
}

/** Could a body `size` wide stand with its top-left square here (on the map, on floor, no wall through it)? Closed
 *  doors are not looked at — an edge door is between squares, and a door square is crossed by `terrainStep`. */
function standable(t: Terrain, at: Cell, size: number): boolean {
  for (const f of footprintCells(at, size)) if (!inBounds(t, f) || t.blocked.has(key(f))) return false;
  return true;
}

/** Is any square of the body at `to` held by another living creature? */
function bodyBlocked(state: EncounterState, c: Combatant, to: Cell): boolean {
  // 0.8.354: the walker's WHOLE body (it may be standing in its squeezed space: squeezeSpace1110.ts).
  const mine = footprintCells(to, fullSizeCells(c));
  for (const o of Object.values(state.combatants)) {
    if (o.id === c.id || o.status.dead || o.status.removed || o.kind === 'object') continue;
    for (const f of mine) if (o.pos.x <= f.x && f.x < o.pos.x + o.sizeCells && o.pos.y <= f.y && f.y < o.pos.y + o.sizeCells) return true;
  }
  return false;
}

/**
 * Breadth-first distances (in squares) from the goal squares, over the squares a body `size` wide can stand on,
 * through doors a patrol can open. Keyed by the body's top-left square. Shared with the brain (`patrolChaseStep`).
 */
export function patrolDistanceField(state: EncounterState, t: Terrain, size: number, goals: Cell[], cap = PATROL_SEARCH_NODES): Map<string, number> {
  const idx = doorIndexOf(state);
  const dist = new Map<string, number>();
  const queue: Cell[] = [];
  for (const g of goals) {
    if (!standable(t, g, 1) || dist.has(key(g))) continue;
    dist.set(key(g), 0);
    queue.push(g);
  }
  for (let h = 0; h < queue.length && dist.size < cap; h++) {
    const cur = queue[h];
    const dc = dist.get(key(cur))!;
    for (const d of DIRS) {
      const nx = { x: cur.x + d.x, y: cur.y + d.y };
      if (dist.has(key(nx)) || !standable(t, nx, size)) continue;
      // The walk runs backwards from the goal: the step a walker takes is nx → cur.
      if (!terrainStep(idx, t, nx, size, { x: -d.x, y: -d.y }, true).ok) continue;
      dist.set(key(nx), dc + 1);
      queue.push(nx);
    }
  }
  return dist;
}

/** Open a door in a patrol's way: the leaves swing open and the record says who opened it. No noise, no alarm — the
 *  patrol belongs here (a hero's door is what wakes a wary room; `doorOpened`). */
function patrolOpens(ctx: Ctx, c: Combatant, door: DoorDef): void {
  door.state = 'open';
  ctx.invalidateTerrain();
  ctx.emit({ type: 'DoorOpened', doorId: door.id, byId: c.id });
}

/**
 * 0.8.353 (O-GEN2): how far a sound has travelled to each square, from `at`, out to `reach` squares. It spreads over the
 * floor one orthogonal square at a time; a wall or rock stops it; a door that is not open (any leaf: shut, locked, warded)
 * costs `DOOR_MUFFLE` squares more to pass. Deterministic (a bucket queue in a fixed neighbour order).
 */
export function soundField(state: EncounterState, t: Terrain, at: Cell, reach: number): Map<string, number> {
  const idx = doorIndexOf(state);
  const dist = new Map<string, number>();
  if (!inBounds(t, at) || t.blocked.has(key(at))) return dist;
  const buckets: Cell[][] = [[{ x: at.x, y: at.y }]];
  dist.set(key(at), 0);
  for (let d = 0; d <= reach; d++) {
    const list = buckets[d];
    if (!list) continue;
    for (const cur of list) {
      if (dist.get(key(cur)) !== d) continue;
      for (const dir of DIRS) {
        const nx = { x: cur.x + dir.x, y: cur.y + dir.y };
        if (!inBounds(t, nx) || t.blocked.has(key(nx))) continue;
        const door = doorAcrossStep(idx, cur, 1, dir);
        let cost = 1;
        if (door) cost += DOOR_MUFFLE;
        else if (t.walls.has(`${cur.x},${cur.y}|${nx.x},${nx.y}`)) continue;
        const nd = d + cost;
        if (nd > reach) continue;
        const old = dist.get(key(nx));
        if (old != null && old <= nd) continue;
        dist.set(key(nx), nd);
        (buckets[nd] ??= []).push(nx);
      }
    }
  }
  return dist;
}

/** Does the sound reach any square of this body? */
function bodyHears(field: Map<string, number>, c: Combatant): boolean {
  for (const f of footprintCells(c.pos, c.sizeCells)) if (field.has(key(f))) return true;
  return false;
}

/** Point a patrol at a square to search (a sound heard, or something it half saw). */
function startSearch(c: Combatant, at: Cell, cause: NonNullable<PatrolState['cause']>): void {
  const p = c.patrol!;
  p.lastSeen = { x: at.x, y: at.y };
  p.mode = 'search';
  p.cause = cause;
  p.searchLeft = PATROL_SEARCH_STEPS;
  delete p.lookLeft;
}

/** Back on its beat (or walking back to it): the search's own clocks are gone. */
function endSearch(p: PatrolState): void {
  delete p.cause;
  delete p.searchLeft;
  delete p.lookLeft;
}

/** Can a body `size` wide stand with its top-left square here with no wall running between two of its squares? */
function bodyFits(t: Terrain, at: Cell, size: number): boolean {
  if (!standable(t, at, size)) return false;
  if (size <= 1 || !t.walls.size) return true;
  for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
    const x = at.x + dx, y = at.y + dy;
    if (dx + 1 < size && t.walls.has(`${x},${y}|${x + 1},${y}`)) return false;
    if (dy + 1 < size && t.walls.has(`${x},${y}|${x},${y + 1}`)) return false;
  }
  return true;
}

/**
 * 0.8.353 (O-GEN2): a squeezing walker has the `squeezing` condition while its whole body does not fit where it stands
 * (RC: −5 to attack rolls, grants combat advantage), and loses it once it does — the same condition a Move in 'squeeze'
 * mode gives. Only walkers the generator marked `squeeze` are looked at.
 */
export function syncPatrolSqueeze(ctx: Ctx, c: Combatant): void {
  // 0.8.354: the WHOLE body, whatever space it stands in now (squeezeSpace1110.ts).
  const full = fullSizeCells(c);
  if (!c.patrol?.squeeze || full <= 1) return;
  const fits = bodyFits(ctx.terrain(), c.pos, full);
  const squeezing = has(c, 'squeezing');
  if (!fits && !squeezing) addCondition(ctx, c, 'squeezing', 'permanent', { sourceId: c.id, sourceLabel: 'squeezing' });
  else if (fits && squeezing) for (const inst of c.conditions.filter(x => x.kind === 'squeezing')) endCondition(ctx, c, inst.id, 'moved');
}

/** The index of the route square nearest the patrol's body (by squares), ties to the lower index. */
function nearestRouteIndex(p: PatrolState, at: Cell): number {
  let best = 0, bd = Infinity;
  p.route.forEach((r, i) => { const d = Math.max(Math.abs(r.x - at.x), Math.abs(r.y - at.y)); if (d < bd) { bd = d; best = i; } });
  return best;
}

/**
 * Walk one patrol up to `steps` squares on the exploration clock (opening a door costs the square it would have
 * walked; a squeezed step costs two). Returns true when it moved or opened a door. 0.8.353: each call is one step of
 * the clock for the search's own timers (`searchLeft`, `lookLeft`).
 */
export function walkPatrol(ctx: Ctx, c: Combatant, steps: number): boolean {
  const p = c.patrol!;
  if (p.route.length < 2) return false;
  let acted = false;
  let field: Map<string, number> | null = null;
  const flip = (): void => { p.dir = p.dir === 1 ? -1 : 1; };
  // 0.8.354: sizes are the FULL body's — a walker that is squeezing right now stands in its narrowed space (squeezeSpace1110.ts).
  const fullSize = fullSizeCells(c);
  const squeezer = !!p.squeeze && fullSize > 1;
  // The body the walk is planned for: a squeezer's field runs over the squares a body one size smaller stands on.
  const planSize = squeezer ? fullSize - 1 : fullSize;
  // 0.8.353: the search's clocks tick once per step of the clock.
  if ((p.mode ?? 'route') === 'search') {
    if (p.lookLeft != null) {
      // Looking round the square it made for: it stands, then walks back.
      p.lookLeft -= 1;
      if (p.lookLeft > 0) return false;
      p.mode = 'return';
      endSearch(p);
    } else if (p.searchLeft != null) {
      p.searchLeft -= 1;
      if (p.searchLeft < 0) { p.mode = 'return'; endSearch(p); }
    }
  }
  /** One step by `d`: the whole body, else (a squeezer) the body one size smaller at two squares' cost. */
  const stepBy = (d: Cell, t: Terrain): { ok: boolean; door?: DoorDef; cost: number } => {
    const idx = doorIndexOf(ctx.s);
    const r = terrainStep(idx, t, c.pos, fullSize, d, true);
    if (r.ok) {
      // A squeezer whose body does not fit where it stands still pays the squeeze for the step out.
      const cost = squeezer && !bodyFits(t, c.pos, fullSize) ? 2 : 1;
      return { ...r, cost };
    }
    if (!squeezer) return { ok: false, cost: 0 };
    const q = terrainStep(idx, t, c.pos, planSize, d, true);
    return q.ok ? { ...q, cost: 2 } : { ok: false, cost: 0 };
  };
  // 0.8.353 (T-ENGINE-MISC, a user's camel): a squeezer stands on each square it walks to, and every other reader counts
  // its whole space there — so its whole body must be clear of creatures, not only the narrowed one (squeezeEnd1106.ts).
  const occupied = (to: Cell): boolean => bodyBlocked(ctx.s, c, to);
  // `budget` is the squares left this step of the clock (a door costs one); switching modes costs nothing, and the
  // guard bounds the loop whatever the map does.
  let budget = steps;
  for (let guard = 0; budget > 0 && guard < steps * 4 + 8; guard++) {
    const mode = p.mode ?? 'route';
    const t = ctx.terrain();
    if (mode === 'route') {
      // A patrol knocked off its beat (it searched, or something moved it) walks back first.
      if (!same(c.pos, p.route[p.i])) { p.mode = 'return'; field = null; continue; }
      if (p.i + p.dir < 0 || p.i + p.dir >= p.route.length) flip();
      const next = p.route[p.i + p.dir];
      const d = { x: next.x - c.pos.x, y: next.y - c.pos.y };
      if (Math.abs(d.x) + Math.abs(d.y) !== 1) { flip(); break; }
      const r = stepBy(d, t);
      if (!r.ok) { flip(); break; }
      if (r.door) { patrolOpens(ctx, c, r.door); acted = true; budget--; continue; }
      if (occupied(next)) { flip(); break; }
      if (r.cost > budget) break;   // a squeezed step waits for the next step of the clock
      c.pos = { x: next.x, y: next.y, elev: c.pos.elev };
      p.i += p.dir;
      acted = true;
      budget -= r.cost;
      continue;
    }
    // search / return: down the distance field toward the goal.
    const goals: Cell[] = mode === 'search' && p.lastSeen
      ? [p.lastSeen, ...DIRS.map(d => ({ x: p.lastSeen!.x + d.x, y: p.lastSeen!.y + d.y }))]
      : p.route;
    const arrived = mode === 'search' ? goals.some(g => same(g, c.pos)) : p.route.some(r => same(r, c.pos));
    if (arrived) {
      if (mode === 'search') {
        // 0.8.353: it looks round the square before it walks back (a search started before 0.8.353 has no clock and
        // walks back at once, as it did).
        if (p.searchLeft != null) { p.lookLeft = PATROL_LOOK_STEPS; delete p.searchLeft; break; }
        p.mode = 'return'; field = null; endSearch(p); continue;
      }
      // Back on the beat: take it up from this square.
      p.mode = 'route';
      p.i = p.route.findIndex(r => same(r, c.pos));
      endSearch(p);
      field = null;
      continue;
    }
    if (!field) field = patrolDistanceField(ctx.s, t, planSize, goals);
    const here = field.get(key(c.pos));
    if (here == null) {
      // No way there: a search gives up and heads home; a patrol that cannot get home takes up the beat where it is.
      if (mode === 'search') { p.mode = 'return'; endSearch(p); field = null; continue; }
      p.mode = 'route';
      p.i = nearestRouteIndex(p, c.pos);
      endSearch(p);
      break;
    }
    let best: { d: Cell; v: number } | null = null;
    for (const d of DIRS) {
      const v = field.get(`${c.pos.x + d.x},${c.pos.y + d.y}`);
      if (v == null || v >= here) continue;
      if (!best || v < best.v) best = { d, v };
    }
    if (!best) break;
    const r = stepBy(best.d, t);
    if (!r.ok) break;
    if (r.door) { patrolOpens(ctx, c, r.door); acted = true; field = null; budget--; continue; }
    const to = { x: c.pos.x + best.d.x, y: c.pos.y + best.d.y };
    if (occupied(to)) break;   // someone stands in the way: it waits for the next step of the clock
    if (r.cost > budget) break;
    c.pos = { x: to.x, y: to.y, elev: c.pos.elev };
    acted = true;
    budget -= r.cost;
  }
  if (squeezer) syncPatrolSqueeze(ctx, c);
  return acted;
}

/**
 * A sound the patrols may hear: a hero opening a door, a trap springing, a fight breaking out (or ending). 0.8.353: the
 * sound TRAVELS (`soundField`) — every unalerted patrol it reaches, by the floor and muffled by the doors on the way,
 * makes for the square it came from (mode `search`). Nothing is said in the log — the party learns of it when the patrol
 * turns up. `cause` picks the loudness (`PATROL_LOUDNESS`); absent = a door's.
 */
export function patrolsHear(ctx: Ctx, at: Cell, cause: 'door' | 'trap' | 'fight' = 'door'): void {
  const walkers = Object.values(ctx.s.combatants).sort((a, b) => byCodePoint(a.id, b.id))
    .filter(c => c.patrol && c.side === 'enemy' && !c.status.alerted && !c.status.dead && !c.status.removed && c.kind !== 'object');
  if (!walkers.length) return;
  const reach = PATROL_LOUDNESS[cause];
  const field = soundField(ctx.s, ctx.terrain(), at, reach);
  for (const c of walkers) if (bodyHears(field, c)) startSearch(c, at, cause);
}

/**
 * 0.8.353 (O-GEN2): a fight that ends with the party still exploring is heard to its end — the patrols the sound of the
 * last of it reaches (from where each hero stands) make for the nearest hero's square. A patrol already searching keeps
 * its own goal when this one is farther by the sound's travel.
 */
export function patrolsHearFightEnd(ctx: Ctx): void {
  const walkers = Object.values(ctx.s.combatants).sort((a, b) => byCodePoint(a.id, b.id))
    .filter(c => c.patrol && c.side === 'enemy' && !c.status.alerted && !c.status.dead && !c.status.removed && c.kind !== 'object');
  if (!walkers.length) return;
  const t = ctx.terrain();
  const heroes = Object.values(ctx.s.combatants).filter(h => h.side === 'party' && h.kind !== 'object' && !h.status.dead && !h.status.removed)
    .sort((a, b) => byCodePoint(a.id, b.id));
  const best = new Map<string, { at: Cell; d: number }>();
  for (const h of heroes) {
    const field = soundField(ctx.s, t, h.pos, PATROL_LOUDNESS.fight);
    for (const c of walkers) {
      let d = Infinity;
      for (const f of footprintCells(c.pos, c.sizeCells)) { const v = field.get(key(f)); if (v != null && v < d) d = v; }
      if (d === Infinity) continue;
      const cur = best.get(c.id);
      if (!cur || d < cur.d) best.set(c.id, { at: { x: h.pos.x, y: h.pos.y }, d });
    }
  }
  for (const c of walkers) { const b = best.get(c.id); if (b) startSearch(c, b.at, 'fight'); }
}

/**
 * 0.8.353 (O-GEN2): "something moved". A hero who has just moved where an unalerted patrol almost sees it turns the
 * patrol toward its square: the patrol has line of sight to the hero but the hero is hidden from it, or the patrol does
 * not see the hero but sees a square beside the hero's body, within `PATROL_GLIMPSE` squares. Called by the contact check
 * for the mover only, after the patrol did NOT see the hero. True when it turned the patrol.
 */
export function patrolGlimpse(ctx: Ctx, t: Terrain, e: Combatant, h: Combatant): boolean {
  if (!e.patrol || e.side !== 'enemy' || e.status.alerted || h.side !== 'party' || !canSee(e)) return false;
  if (e.patrol.mode === 'search' && e.patrol.lastSeen && same(e.patrol.lastSeen, h.pos)) return false;
  const near = footprintCells(e.pos, e.sizeCells).some(f => footprintCells(h.pos, h.sizeCells)
    .some(g => Math.max(Math.abs(f.x - g.x), Math.abs(f.y - g.y)) <= PATROL_GLIMPSE));
  if (!near) return false;
  let half = false;
  if (combatantsSee(t, e, h)) half = hiddenFrom(h, e);
  else {
    const mine = new Set(footprintCells(h.pos, h.sizeCells).map(key));
    for (const f of footprintCells(h.pos, h.sizeCells)) {
      for (const d of DIRS) {
        const n = { x: f.x + d.x, y: f.y + d.y };
        if (mine.has(key(n)) || !inBounds(t, n) || t.blocked.has(key(n))) continue;
        // The square beside the hero must be on the hero's side of any wall (a glimpse through a wall is no glimpse).
        if (t.walls.has(`${f.x},${f.y}|${n.x},${n.y}`) || t.closedDoors.has(key(n))) continue;
        if (sightToSquare(t, e, n)) { half = true; break; }
      }
      if (half) break;
    }
  }
  if (!half) return false;
  startSearch(e, h.pos, 'glimpse');
  return true;
}

/** At the start of a patrol's turn in a fight: the square of the nearest hero it can see becomes the one it hunts. */
export function notePatrolSighting(ctx: Ctx, c: Combatant): void {
  if (!c.patrol || c.side !== 'enemy') return;
  const t = ctx.terrain();
  const seen = Object.values(ctx.s.combatants)
    .filter(h => h.side === 'party' && !h.status.dead && !h.status.removed && h.kind !== 'object' && combatantsSee(t, c, h))
    .sort((a, b) => Math.max(Math.abs(a.pos.x - c.pos.x), Math.abs(a.pos.y - c.pos.y)) - Math.max(Math.abs(b.pos.x - c.pos.x), Math.abs(b.pos.y - c.pos.y)) || byCodePoint(a.id, b.id))[0];
  if (seen) c.patrol.lastSeen = { x: seen.pos.x, y: seen.pos.y };
}
