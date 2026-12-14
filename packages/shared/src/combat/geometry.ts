/**
 * 4e Encounter Engine — grid geometry (pure).
 *
 * Chebyshev world (RC p.201): diagonals cost 1; no cutting corners around
 * blocked tiles; footprints are size×size blocks anchored top-left; line
 * of sight and line of effect are Bresenham lines between cells that stop
 * at blocked tiles, closed doors, wall segments, and sight-blocking zones —
 * and (0.8.330) line of sight also holds when a CORNER line is open
 * (PHB p.273, `cornerLinesClear`). Cover is the corner-line test (RC p.219),
 * walls included (0.8.330). Flanking is opposite sides.
 */

import { isHelpless, traitActive } from './conditions.js';
import { combineExtra, occupantsAt, swarmSpaceExtraFor } from './swarmRules1106.js';
import { lightLayerOf, type LightLayer } from './lightVision1106.js';
import { movingBody } from './squeezeSpace1110.js';
import type { Battlefield, Cell, Combatant, DoorDef, EncounterState, Position, Zone, ZoneEffects, ZoneFilter, ZoneOnly } from './types.js';
import { zoneOnlyMatches, zoneStepCost1206 } from './zoneHolds1206.js';

export const cellKey = (x: number, y: number): string => `${x},${y}`;
export const keyOf = (c: Cell): string => cellKey(c.x, c.y);
export function parseKey(k: string): Cell {
  const [x, y] = k.split(',').map(Number);
  return { x, y };
}

export function chebyshev(a: Cell, b: Cell): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function sameCell(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

export function footprintCells(pos: Cell, size: number): Cell[] {
  const out: Cell[] = [];
  for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) out.push({ x: pos.x + dx, y: pos.y + dy });
  return out;
}

export function footprintKeys(pos: Cell, size: number): Set<string> {
  return new Set(footprintCells(pos, size).map(keyOf));
}

/** Minimum Chebyshev distance between two footprints (adjacent = 1). */
export function footprintDistance(aPos: Cell, aSize: number, bPos: Cell, bSize: number): number {
  let best = Infinity;
  for (const a of footprintCells(aPos, aSize)) {
    for (const b of footprintCells(bPos, bSize)) {
      const d = chebyshev(a, b);
      if (d < best) best = d;
    }
  }
  return best;
}

/** 0.8.317 (round 2): how high a creature is — the ground under it (`pos.elev`) plus its altitude (engine/altitude.ts).
 *  This is the square its FEET are in; `topOf` is the square its head is in. */
export function heightOf(c: { pos: { elev?: number }; altitude?: number }): number {
  return (c.pos.elev ?? 0) + Math.max(0, c.altitude ?? 0);
}

/** 0.8.317 (round 2, review): how many squares tall a creature stands. A creature's space is a cube (RC, Creature Size
 *  and Space): Tiny, Small and Medium creatures fill one square, a Large creature a 2×2×2 space, a Huge one 3×3×3, a
 *  Gargantuan one 4×4×4 or more — the side of its footprint. */
export function tallOf(c: { sizeCells?: number }): number {
  return Math.max(1, c.sizeCells ?? 1);
}

/** The square a creature's head is in (its feet are at `heightOf`). */
export function topOf(c: { pos: { elev?: number }; altitude?: number; sizeCells?: number }): number {
  return heightOf(c) + tallOf(c) - 1;
}

/** 0.8.317 (round 2, review): squares between two creatures' columns, up or down — 0 when some level of one is level
 *  with some level of the other, 1 when one stands a square above the other's head. A Large ogre (2 tall) beside a hero
 *  2 squares up is 1 square from it, not 2: the ogre's head is at level 1. */
export function verticalGap(a: { pos: { elev?: number }; altitude?: number; sizeCells?: number }, b: { pos: { elev?: number }; altitude?: number; sizeCells?: number }): number {
  return Math.max(0, heightOf(b) - topOf(a), heightOf(a) - topOf(b));
}

/** Does any square of the creature's column lie within the levels [low, high] (an area's vertical reach)? */
export function inVerticalBand(c: { pos: { elev?: number }; altitude?: number; sizeCells?: number }, low: number, high: number): boolean {
  return heightOf(c) <= high && topOf(c) >= low;
}

/** Squares between two creatures. 0.8.317 (round 2): in three dimensions — the larger of the horizontal count and the
 *  vertical one (RC), so a creature 3 squares up is 3 squares from the one standing beneath it. On a flat board with
 *  nobody aloft this is the footprint distance it always was. The vertical count runs between the two creatures'
 *  columns (`verticalGap`), so a tall creature's head counts. */
export function distanceBetween(a: Combatant, b: Combatant): number {
  return Math.max(footprintDistance(a.pos, a.sizeCells, b.pos, b.sizeCells), verticalGap(a, b));
}

/**
 * 0.8.325 (the Phase 3 attack pass's open case): what the observer's SPECIAL SENSES let it perceive of the subject
 * (MM glossary, wording from memory):
 *   - truesight N: invisible creatures within N (not darkness or fog);
 *   - blindsight N: creatures within N even if invisible or obscured — and a blinded creature with it still perceives;
 *   - tremorsense N: the same, while both stand on the ground (neither flying nor aloft).
 * A sense trait with no range recorded (`Passives.senseRanges`) reads as unlimited. `invisible` = the subject's
 * invisibility is seen through; `obscured` = concealment and the observer's own blindness are.
 */
export function specialSenseSees(observer: Combatant, subject: Combatant): { invisible: boolean; obscured: boolean } {
  const d = distanceBetween(observer, subject);
  const within = (k: 'blindsight' | 'truesight' | 'tremorsense'): boolean =>
    (observer.passives.traits.includes(k) && d <= (observer.passives.senseRanges?.[k] ?? Infinity))
    // 0.8.351 (O-ITEMS — Nightmare's Unseeing Stance: "you are blinded and gain blindsight 5"): a sense a card grants
    // for a while (`custom` condition, `data.grantsTrait` + `data.senseRange`).
    || grantedSenseRange(observer, k) >= d;
  const grounded = (c: Combatant): boolean => !traitActive(c, 'flying') && heightOf(c) <= (c.pos.elev ?? 0);
  const feel = within('blindsight') || (within('tremorsense') && grounded(observer) && grounded(subject));
  return { invisible: feel || within('truesight'), obscured: feel };
}

/** 0.8.344 (SsOeLwRvZhOICiNhVotn #3): WHICH special sense lets the observer perceive an invisible subject
 *  (the first of blindsight, tremorsense, truesight that reaches it, as `specialSenseSees` judges them) and its range
 *  (null = no range on the stat block, read as unlimited) — for the log line that says why an invisible attacker gained
 *  no combat advantage. Null when none does. */
export function senseSeeingInvisible(observer: Combatant, subject: Combatant): { sense: 'blindsight' | 'tremorsense' | 'truesight'; range: number | null } | null {
  const d = distanceBetween(observer, subject);
  const grounded = (c: Combatant): boolean => !traitActive(c, 'flying') && heightOf(c) <= (c.pos.elev ?? 0);
  for (const k of ['blindsight', 'tremorsense', 'truesight'] as const) {
    const granted = grantedSenseRange(observer, k);
    if (!observer.passives.traits.includes(k) && granted < 0) continue;
    const range = observer.passives.traits.includes(k) ? (observer.passives.senseRanges?.[k] ?? null) : granted;
    if (d > (range ?? Infinity)) continue;
    if (k === 'tremorsense' && !(grounded(observer) && grounded(subject))) continue;
    return { sense: k, range };
  }
  return null;
}

/** 0.8.351 (O-ITEMS): the longest range of a special sense a card's condition grants the creature (`custom` with
 *  `data.grantsTrait` = the sense and `data.senseRange`); -1 when none does. */
export function grantedSenseRange(c: Combatant, k: 'blindsight' | 'truesight' | 'tremorsense'): number {
  let best = -1;
  for (const x of c.conditions) if (x.kind === 'custom' && x.data?.grantsTrait === k) best = Math.max(best, x.data.senseRange ?? Infinity);
  return best;
}

/** Distance from a combatant's footprint to a single cell. */
export function distanceToCell(c: Combatant, cell: Cell): number {
  return footprintDistance(c.pos, c.sizeCells, cell, 1);
}

/** Elevation-aware adjacency (client isAdjacent mirror: >1 apart = out of melee). */
export function adjacent(a: Combatant, b: Combatant): boolean {
  if (verticalGap(a, b) > 1) return false;
  return distanceBetween(a, b) <= 1;
}

/** Within melee reach of `a` (reach ≥ 1), elevation- and (0.8.317 round 2) altitude-aware: a Medium creature 2 squares
 *  up is out of a Medium reach-1 swing, and in a Large one's (the ogre's head is a square higher). */
export function withinReach(a: Combatant, b: Combatant, reach = a.reach): boolean {
  if (verticalGap(a, b) > Math.max(1, reach)) return false;
  return distanceBetween(a, b) <= Math.max(1, reach);
}

// ── Battlefield lookups (built per call; states are small) ────────────────

export interface Terrain {
  blocked: Set<string>;
  difficult: Set<string>;
  hazard: Set<string>;
  cover: Set<string>;
  superiorCover: Set<string>;
  concealment: Set<string>;
  totalConcealment: Set<string>;
  /** Closed or locked door cells (block movement, sight, effect). */
  closedDoors: Set<string>;
  /** Any door cell (open doors are passable floor). */
  doorCells: Map<string, DoorDef>;
  /** Wall segments as "x1,y1|x2,y2" (both orders). */
  walls: Set<string>;
  /** Zone cells that block sight / are difficult. */
  sightBlockingZones: Set<string>;
  /** Cell → the creatures the obscuring ZONE on that cell does not obscure, for sight and for concealment alike
   *  (`ZoneEffects.exceptOwner`: "The cloud blocks line of sight for all creatures except you. … You are immune
   *  to these effects"). An observer named here sees straight through the cell and is not hindered by it;
   *  everyone else is. A painted totally-obscured square exempts nobody and is never listed. */
  zoneExemptAt: Map<string, Set<string>>;
  difficultZones: Set<string>;
  /** 0.8.311: per cell, the zones that make it difficult and WHO they hinder (`ZoneEffects.filters.difficult`,
   *  else `filter`; `exceptOwner` — "difficult terrain for all creatures except you"). `difficultZones` is the
   *  union for callers with no mover in hand; `zoneDifficultFor` judges a mover against the rules. */
  difficultZoneRules: Map<string, Array<{ ownerId: string | null; filter?: ZoneFilter; exceptOwner?: boolean;
    /** 0.8.318 (owed round): the levels the zone reaches (`Zone.band`); a mover whose column is wholly above or below
     *  them is not in the zone there. Absent = every height. */
    band?: { low: number; high: number };
    /** 0.8.351 (O-FLIGHT): it hinders fliers too (`ZoneEffects.aerial`); the extra squares a square costs to enter beyond
     *  1 (`ZoneEffects.extraCost`, absent = difficult terrain's 1). */
    aerial?: boolean; extra?: number;
    /** 0.8.365 (lane Z2): the creatures it hinders, when only some (`ZoneEffects.only`). */
    only?: ZoneOnly }>>;
  /** 0.8.318 (owed round): per cell, the levels each SIGHT-BLOCKING zone on it reaches (`Zone.band`; null = every
   *  height). A line of sight that passes wholly above (or below) every one of them is not blocked there
   *  (`lineClear` with heights). Absent on a terrain built by hand = every height. */
  sightBlockingBands?: Map<string, Array<{ low: number; high: number } | null>>;
  /** 0.8.318 (owed round): per totally-obscured cell, the levels each thing obscuring it reaches — a zone's band, or
   *  null for a painted square (every height). Read by `obscuredAround`. Absent = every height. */
  totalConcealmentBands?: Map<string, Array<{ low: number; high: number } | null>>;
  /** 0.8.353 (O-ITEMS2, plan decision 11): the squares NOT in bright light and their light (`lightLayerOf`: the map's
   *  dim-light and darkness squares, then the zones' own light). Absent on a terrain built by hand = all bright. */
  light?: LightLayer;
  width: number;
  height: number;
  /** 0.8.330 (performance): what the sight geometry reads, as one string — size, solid squares, closed doors, wall
   *  segments, sight-blocking zone cells and their exemptions. Every `execute`/`propose` builds a fresh Ctx and so a
   *  fresh Terrain, so a cache keyed on the object lived for one command; the corner-line answers and the open regions
   *  are kept under this key instead (`sightCacheFor`). Absent on a terrain built by hand. */
  sightKey?: string;
}

function segKey(a: Cell, b: Cell): string { return `${a.x},${a.y}|${b.x},${b.y}`; }

/**
 * Exactly the battlefield fields buildTerrain reads.
 *
 * Declared as its own type rather than `Battlefield` so the spoiler-safe
 * PlayerView battlefield — a Pick of Battlefield plus its own doors and
 * rooms — can be passed straight in, with no cast to paper over the
 * difference. The blind `as unknown as Battlefield` this replaces would
 * have gone on compiling the day someone read a NEW field in here: the
 * view does not carry every field, so the failure would have surfaced at
 * runtime as an undefined. With TerrainSource, reading a field that is
 * not listed below fails to compile in this function, and adding it to
 * the list then fails at every call site whose shape lacks it.
 *
 * Every full Battlefield is assignable to this, so the engine's own
 * callers are unaffected.
 */
export type TerrainSource = Pick<Battlefield,
  | 'width' | 'height'
  | 'blocked' | 'difficult' | 'hazard'
  | 'cover' | 'superiorCover' | 'concealment' | 'totalConcealment'
  | 'walls' | 'doors' | 'dimLight' | 'darkness' | 'fogBanks'>;

/** Every edge an EDGE door spans (0.8.317, generator v11): a double door's two leaves, a single door's one, a
 *  door that occupies squares of its own none. The one reader of `edge` / `edges`, so nothing treats a double
 *  door as its first leaf by accident. */
export function doorEdges(d: { edge?: { a: Cell; b: Cell }; edges?: Array<{ a: Cell; b: Cell }> }): Array<{ a: Cell; b: Cell }> {
  if (d.edges && d.edges.length) return d.edges;
  return d.edge ? [d.edge] : [];
}

/** 0.8.317: the creature (living, not an object — `occupiedBy`'s rule) whose space holds BOTH squares of one of
 *  this door's edges, or a square the door itself occupies: closing the door would put a wall through it. */
export function doorStraddledBy(state: EncounterState, d: DoorDef): Combatant | null {
  const edges = doorEdges(d);
  for (const c of Object.values(state.combatants)) {
    if (c.status.dead || c.status.removed || c.kind === 'object') continue;
    const inside = (p: Cell): boolean => c.pos.x <= p.x && p.x < c.pos.x + c.sizeCells && c.pos.y <= p.y && p.y < c.pos.y + c.sizeCells;
    if (edges.some(e => inside(e.a) && inside(e.b)) || d.cells.some(inside)) return c;
  }
  return null;
}

/** 0.8.331: exactly the zone fields buildTerrain reads (`TerrainSource`'s reasoning) — every Zone is one, and the map's
 *  shading builds them from the seat's view zones (`PlayerView.zones`' sight flags) without a cast. */
export type TerrainZone = Pick<Zone, 'cells' | 'ownerId' | 'band'> & {
  effects: Pick<ZoneEffects, 'blocksSight' | 'totalConcealment' | 'exceptOwner' | 'difficult' | 'filter' | 'filters' | 'aerial' | 'extraCost' | 'light' | 'only'>;
  sides?: Array<Pick<ZoneEffects, 'exceptOwner' | 'difficult' | 'filter' | 'filters' | 'aerial' | 'extraCost' | 'only'>>;
};

export function buildTerrain(bf: TerrainSource, zones: readonly TerrainZone[] = []): Terrain {
  const closedDoors = new Set<string>();
  const doorCells = new Map<string, DoorDef>();
  const walls = new Set<string>();
  for (const w of bf.walls ?? []) { walls.add(segKey(w.a, w.b)); walls.add(segKey(w.b, w.a)); }
  for (const d of bf.doors) {
    for (const c of d.cells) {
      doorCells.set(keyOf(c), d);
      if (d.state !== 'open') closedDoors.add(keyOf(c));
    }
    // Edge doors: closed = a wall segment between the two flank cells (a double door: on each edge it spans).
    if (d.state !== 'open') for (const e of doorEdges(d)) { walls.add(segKey(e.a, e.b)); walls.add(segKey(e.b, e.a)); }
  }
  const sightBlockingZones = new Set<string>();
  const sightBlockingBands = new Map<string, Array<{ low: number; high: number } | null>>();
  const zoneExemptAt = new Map<string, Set<string>>();
  const difficultZones = new Set<string>();
  const difficultZoneRules = new Map<string, Array<{ ownerId: string | null; filter?: ZoneFilter; exceptOwner?: boolean; band?: { low: number; high: number } }>>();
  const totalConcealment = new Set<string>(bf.totalConcealment ?? []);
  // 0.8.318 (owed round): a painted totally-obscured square obscures at every height (null); a zone's only as high as it reaches.
  const totalConcealmentBands = new Map<string, Array<{ low: number; high: number } | null>>();
  for (const k of bf.totalConcealment ?? []) totalConcealmentBands.set(k, [null]);
  // 0.8.353 (O-FLOW-UX2, generator v15): the map's own fog banks read exactly as a sight-blocking zone with no owner
  // (`Battlefield.fogBanks`) — nobody is exempt, and the band says how high each reaches.
  const all: readonly TerrainZone[] = bf.fogBanks?.length
    ? [...bf.fogBanks.map(f => ({ cells: f.cells, ownerId: '', ...(f.band ? { band: f.band } : {}), effects: { blocksSight: true } })), ...zones]
    : zones;
  for (const z of all) {
    // RC p.220 "Obscured Squares": a zone that blocks line of sight, and one whose squares are totally
    // obscured, both hinder seeing. A cell stays exempt for an observer only while EVERY obscuring zone on it
    // exempts them, so two overlapping clouds from two casters blind both.
    const obscures = !!z.effects.blocksSight || !!z.effects.totalConcealment;
    if (obscures) {
      const mine = z.effects.exceptOwner && z.ownerId ? new Set<string>([z.ownerId]) : new Set<string>();
      for (const c of z.cells) {
        const prior = zoneExemptAt.get(c);
        if (!prior) zoneExemptAt.set(c, new Set(mine));
        else for (const id of [...prior]) if (!mine.has(id)) prior.delete(id);
      }
    }
    if (z.effects.blocksSight) for (const c of z.cells) {
      sightBlockingZones.add(c);
      // 0.8.318 (owed round): how high this cloud reaches over the cell (null = every height).
      const bands = sightBlockingBands.get(c);
      if (bands) bands.push(z.band ?? null); else sightBlockingBands.set(c, [z.band ?? null]);
    }
    if (z.effects.totalConcealment) for (const c of z.cells) {
      totalConcealment.add(c);
      const bands = totalConcealmentBands.get(c);
      if (bands) bands.push(z.band ?? null); else totalConcealmentBands.set(c, [z.band ?? null]);
    }
    // 0.8.365 (lane Z2): a zone's second table may be difficult terrain for some creatures only (`only` — "Shadow creatures
    // and undead treat the zone as difficult terrain").
    for (const fx of [z.effects, ...(z.sides ?? [])]) {
      if (!fx.difficult) continue;
      const rule = { ownerId: z.ownerId ?? null, filter: fx.filters?.difficult ?? fx.filter, exceptOwner: !!fx.exceptOwner, ...(z.band ? { band: z.band } : {}),
        ...(fx.aerial ? { aerial: true } : {}), ...(fx.extraCost != null ? { extra: fx.extraCost } : {}), ...(fx.only ? { only: fx.only } : {}) };
      for (const c of z.cells) { difficultZones.add(c); const prior = difficultZoneRules.get(c); if (prior) prior.push(rule); else difficultZoneRules.set(c, [rule]); }
    }
  }
  const blocked = new Set(bf.blocked);
  // Insertion order is the source's order, the same on every build of the same state — no sort needed; a key that
  // differs for equal content only misses the cache.
  const exempt: string[] = [];
  for (const [c, ids] of zoneExemptAt) exempt.push(`${c}:${[...ids].join('+')}`);
  const sightKey = `${bf.width}x${bf.height}|${[...blocked].join(' ')}|${[...closedDoors].join(' ')}|${[...walls].join(' ')}|${[...sightBlockingZones].join(' ')}|${exempt.join(' ')}`;
  return {
    blocked,
    difficult: new Set(bf.difficult),
    hazard: new Set(bf.hazard),
    cover: new Set(bf.cover),
    superiorCover: new Set(bf.superiorCover),
    concealment: new Set(bf.concealment ?? []),
    totalConcealment,
    closedDoors, doorCells, walls, sightBlockingZones, zoneExemptAt, difficultZones, difficultZoneRules, sightBlockingBands, totalConcealmentBands,
    light: lightLayerOf(bf, zones),
    width: bf.width, height: bf.height, sightKey,
  };
}

export function inBounds(t: Terrain, c: Cell): boolean {
  return c.x >= 0 && c.y >= 0 && c.x < t.width && c.y < t.height;
}

/** Solid for movement AND sight: blocked tile or a closed door. */
export function isSolid(t: Terrain, c: Cell): boolean {
  const k = keyOf(c);
  return !inBounds(t, c) || t.blocked.has(k) || t.closedDoors.has(k);
}

/** A wall segment between two orthogonally adjacent cells. */
export function wallBetween(t: Terrain, a: Cell, b: Cell): boolean {
  if (t.walls.size === 0) return false;
  return t.walls.has(segKey(a, b));
}

/** Does a single step from `a` to `b` (Chebyshev-adjacent) cross a wall
 *  or cut a corner? Diagonal steps are illegal when either orthogonal
 *  neighbour shared by the two cells is solid (RC p.201), or when a wall
 *  segment blocks either orthogonal leg. */
export function stepBlocked(t: Terrain, a: Cell, b: Cell): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (dx === 0 && dy === 0) return false;
  if (isSolid(t, b)) return true;
  if (dx === 0 || dy === 0) return wallBetween(t, a, b);
  const c1 = { x: a.x + dx, y: a.y };
  const c2 = { x: a.x, y: a.y + dy };
  if (isSolid(t, c1) || isSolid(t, c2)) return true;
  // Segment walls: a diagonal must be able to go around via either leg.
  if (t.walls.size > 0) {
    const via1 = !wallBetween(t, a, c1) && !wallBetween(t, c1, b);
    const via2 = !wallBetween(t, a, c2) && !wallBetween(t, c2, b);
    if (!via1 && !via2) return true;
  }
  return false;
}

/** Bresenham cells strictly between a and b (exclusive). */
export function lineBetween(a: Cell, b: Cell): Cell[] {
  const out: Cell[] = [];
  let x = a.x, y = a.y;
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1, sy = a.y < b.y ? 1 : -1;
  let err = dx - dy;
  let guard = 0;
  while ((x !== b.x || y !== b.y) && guard++ < 10000) {
    const e2 = 2 * err;
    let nx = x, ny = y;
    if (e2 > -dy) { err -= dy; nx += sx; }
    if (e2 < dx) { err += dx; ny += sy; }
    x = nx; y = ny;
    if (x !== b.x || y !== b.y) out.push({ x, y });
  }
  return out;
}

/** 0.8.318 (owed round): the levels a creature's column spans — its feet (`heightOf`) to its head (`topOf`). */
export interface VerticalSpan { low: number; high: number }
export function columnOf(c: { pos: { elev?: number }; altitude?: number; sizeCells?: number }): VerticalSpan {
  return { low: heightOf(c), high: topOf(c) };
}

/** Is the straight line from a to b clear of solids, walls and sight
 *  blockers (endpoints excluded)? `forSight` also honours sight-blocking
 *  zones; `forEffect` ignores them (a fog zone blocks sight, not effect).
 *
 *  0.8.318 (owed round): with `vertical` — the levels each end's column spans — a sight-blocking zone that reaches only
 *  so high (`Zone.band`, `Terrain.sightBlockingBands`) blocks only a line that passes through its levels over that
 *  square. Two lines are tried, head to head and feet to feet (a creature sees from, and is seen at, any level of its
 *  column): one that passes wholly above — or wholly below — every such zone on the way sees. Solid squares, walls and
 *  closed doors block at every height (the maps carry no wall heights), and so does a zone with no band. Without
 *  `vertical` every zone blocks at every height, as before. */
export function lineClear(t: Terrain, a: Cell, b: Cell, mode: 'sight' | 'effect', observerId?: string | null, vertical?: { a: VerticalSpan; b: VerticalSpan }): boolean {
  if (sameCell(a, b)) return true;
  const cells = lineBetween(a, b);
  const steps = cells.length + 1;
  const lines: Array<[number, number] | null> = mode === 'sight' && vertical && t.sightBlockingBands
    ? [[vertical.a.high + 0.5, vertical.b.high + 0.5], [vertical.a.low + 0.5, vertical.b.low + 0.5]]
    : [null];
  line: for (const z of lines) {
    let prev = a;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (isSolid(t, c)) return false;
      // A zone that blocks sight for everyone but its own maker does not block ITS maker's line
      // (Cloud of Darkness, FRPG: "blocks line of sight for all creatures except you").
      if (mode === 'sight' && t.sightBlockingZones.has(keyOf(c)) && !zoneExempt(t, c, observerId)
        && !(z && lineMissesBands(t.sightBlockingBands?.get(keyOf(c)), z, (i + 1) / steps, 0.5 / steps))) continue line;
      if (t.walls.size > 0 && crossesWall(t, prev, c)) return false;
      prev = c;
    }
    if (t.walls.size > 0 && crossesWall(t, prev, b)) return false;
    return true;
  }
  return false;
}

/** 0.8.318 (owed round): does the sight line `z` (its level at each end, a column's centre) pass wholly above or wholly
 *  below every band over the square at fraction `f` of the way (± `half` — the square's own width along the line)?
 *  A square with no band recorded, or a band of null (every height), is never passed. */
function lineMissesBands(bands: Array<VerticalSpan | null> | undefined, z: [number, number], f: number, half: number): boolean {
  if (!bands || !bands.length) return false;
  const at = (x: number): number => z[0] + Math.min(1, Math.max(0, x)) * (z[1] - z[0]);
  const lo = Math.min(at(f - half), at(f + half));
  const hi = Math.max(at(f - half), at(f + half));
  return bands.every(band => !!band && (lo >= band.high + 1 || hi <= band.low));
}

/** 0.8.318 (owed round): is the square's total concealment around this creature's column? A zone that makes it totally
 *  obscured reaches as high as its area did (`Terrain.totalConcealmentBands`); a creature wholly above or below every
 *  such zone there is not in it. A painted square, and one with no band recorded, obscures at every height. */
export function obscuredAround(t: Terrain, k: string, c: { pos: { elev?: number }; altitude?: number; sizeCells?: number }): boolean {
  if (!t.totalConcealment.has(k)) return false;
  const bands = t.totalConcealmentBands?.get(k);
  if (!bands || !bands.length) return true;
  const col = columnOf(c);
  return bands.some(band => !band || (col.low <= band.high && col.high >= band.low));
}

function crossesWall(t: Terrain, a: Cell, b: Cell): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (dx === 0 || dy === 0) return wallBetween(t, a, b);
  // A diagonal line squeezes past a wall segment only when one orthogonal
  // leg is open: a solid leg cell counts as walled (the same corner rule
  // movement uses), so sight cannot cut past a closed door through rock.
  const c1 = { x: a.x + dx, y: a.y }, c2 = { x: a.x, y: a.y + dy };
  const via1 = !isSolid(t, c1) && !wallBetween(t, a, c1) && !wallBetween(t, c1, b);
  const via2 = !isSolid(t, c2) && !wallBetween(t, a, c2) && !wallBetween(t, c2, b);
  return !via1 && !via2;
}

/** Is this creature exempt from the obscuring zone standing on that cell? (`Terrain.zoneExemptAt`.) */
export function zoneExempt(t: Terrain, cell: Cell, observerId: string | null | undefined): boolean {
  if (!observerId) return false;
  return t.zoneExemptAt.get(keyOf(cell))?.has(observerId) ?? false;
}

/** Line of sight between two footprints: any cell of A to any cell of B. `observerId` is the creature doing the
 *  looking, for the zones whose text exempts their own maker; omitting it blocks for everyone, as before.
 *
 *  0.8.330 (WsWmnyiuDTrt46rdx9X6 — "Bianxy hidden around the corner should be able to shoot at the id fiend
 *  … without having to move first"): the centre-to-centre line below is stricter than the printed rule, which traces
 *  from a CORNER of your square — PHB p.273: "Pick a corner of your space and trace an imaginary line from that corner
 *  to any part of the target's space" (RC, Line of Sight, the same procedure). A rogue standing beside the end of a
 *  wall, her corner at the doorway's jamb, sees past it into the room; the square-centre line never did. When no
 *  centre line is clear the corner lines are traced (`cornerLinesClear`); every pair a centre line already saw is
 *  judged exactly as before. */
export function hasLineOfSight(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number, observerId?: string | null,
  /** 0.8.318 (owed round): the levels each end's column spans, so a sight-blocking zone is judged by how high it reaches. */
  vertical?: { a: VerticalSpan; b: VerticalSpan }): boolean {
  for (const a of footprintCells(aPos, aSize)) {
    for (const b of footprintCells(bPos, bSize)) {
      if (lineClear(t, a, b, 'sight', observerId, vertical)) return true;
    }
  }
  return cornerLinesClear(t, aPos, aSize, bPos, bSize, 'sight', observerId);
}

// ── Corner lines (0.8.330) ────────────────────────────────────────────────
//
// The printed procedure for line of sight and for cover traces lines between POINTS — a corner of a square the
// viewer occupies, and any part of the target's square (sight) or every corner of one of its squares (cover):
//   - PHB p.273 / RC "Line of Sight": "Pick a corner of your space and trace an imaginary line from that corner to
//     any part of the target's space."
//   - RC p.219 "Determining Cover": "Choose a corner of a square you occupy (or a corner of your attack's origin
//     square) and trace imaginary lines from that corner to every corner of any one square the target occupies. If
//     one or two of those lines are blocked by an obstacle or an enemy, the target has cover."
//   - RC p.219 (same section): "A line isn't blocked if it runs along the edge of an obstacle's or an enemy's
//     square"; DMG p.43: "A line that runs parallel right along a wall isn't blocked."
// The maps carry two kinds of obstacle: solid squares (rock, a closed door's square, a painted blocking square) and
// WALL SEGMENTS on the edges between squares (every delve wall, a closed edge door). Read as geometry:
//   - a line is stopped by passing through the inside of a solid square, or by crossing a wall segment;
//   - a line running ALONG an edge is not stopped when there is open ground on at least one side of it (the face of
//     a wall or a pillar: the RC sentence above). It is stopped when both sides are solid (inside the rock), and
//     along a wall segment with open ground on BOTH sides (a thin wall between two rooms) — a line lying on such a
//     wall would otherwise slide along it from one room into the other;
//   - where a line passes exactly through a grid corner it may graze the corner of a solid square or the end of a
//     wall, but not squeeze through a point where solids or walls meet on both sides of it (a diagonal pinch);
//   - the line's own corner may be leaned around: it starts in the viewer's square and may leave through any side of
//     that corner it can reach without crossing a wall or entering a solid square. A rogue whose corner is the end of
//     a wall stub sees into the room beside it; one whose corner lies in the middle of a wall sees nothing through it.
// The printed line-of-sight sentence also says the line must not "touch" an obstacle; read literally, every corner of
// a square beside a wall touches it and could never be used, which no table plays — the cover sentences above are the
// grazing rule this follows for both.

type Pt = readonly [number, number];
type CornerMode = 'sight' | 'effect' | 'cover';
interface CornerCtx {
  t: Terrain;
  mode: CornerMode;
  /** The viewer's squares and the target's: a creature stands there, so they never stop a line. */
  viewer: ReadonlySet<string>;
  target: ReadonlySet<string>;
  observerId?: string | null;
  /** Cover: the squares of the attacker's enemies standing between (they block a cover line like an obstacle). */
  blockers?: ReadonlySet<string>;
}

/** Does this square stop a line through it? Solid squares for every mode; a cloud that blocks this observer's sight
 *  for sight; an enemy standing between for cover. */
function cornerCellStops(L: CornerCtx, cx: number, cy: number): boolean {
  const k = cellKey(cx, cy);
  if (L.viewer.has(k) || L.target.has(k)) return false;
  if (cx < 0 || cy < 0 || cx >= L.t.width || cy >= L.t.height || L.t.blocked.has(k) || L.t.closedDoors.has(k)) return true;
  if (L.mode === 'cover') return !!L.blockers?.has(k);
  return L.mode === 'sight' && L.t.sightBlockingZones.has(k) && !zoneExempt(L.t, { x: cx, y: cy }, L.observerId);
}

const isWhole = (n: number): boolean => Math.abs(n - Math.round(n)) < 1e-9;

/** The eight sectors around grid corner (k, m), clockwise on screen (y grows downward): even = the edge leaving the
 *  corner (0 east, 2 south, 4 west, 6 north), odd = the square between two edges (1 SE, 3 SW, 5 NW, 7 NE). */
function sectorOfDir(dx: number, dy: number): number {
  const sx = Math.sign(Math.abs(dx) < 1e-12 ? 0 : dx), sy = Math.sign(Math.abs(dy) < 1e-12 ? 0 : dy);
  if (sy === 0) return sx > 0 ? 0 : 4;
  if (sx === 0) return sy > 0 ? 2 : 6;
  if (sx > 0) return sy > 0 ? 1 : 7;
  return sy > 0 ? 3 : 5;
}
const QUADRANT_CELL: Record<number, [number, number]> = { 1: [0, 0], 3: [-1, 0], 5: [-1, -1], 7: [0, -1] };
const EDGE_CELLS: Record<number, [[number, number], [number, number]]> = {
  0: [[0, -1], [0, 0]], 2: [[-1, 0], [0, 0]], 4: [[-1, -1], [-1, 0]], 6: [[-1, -1], [0, -1]],
};

/** Does sector `s` at corner (k, m) stop a line swinging past it — a wall on that edge, a solid square there? */
function sectorStops(L: CornerCtx, k: number, m: number, s: number): boolean {
  if (s % 2 === 1) { const [ox, oy] = QUADRANT_CELL[s]; return cornerCellStops(L, k + ox, m + oy); }
  const [[ax, ay], [bx, by]] = EDGE_CELLS[s];
  return wallBetween(L.t, { x: k + ax, y: m + ay }, { x: k + bx, y: m + by });
}

/** Can a line pass the corner (k, m) from sector `a` to sector `b` — round it one way or the other without crossing a
 *  wall or entering a solid square? */
function aroundCorner(L: CornerCtx, k: number, m: number, a: number, b: number): boolean {
  if (a === b) return true;
  let cw = true;
  for (let s = (a + 1) % 8; s !== b; s = (s + 1) % 8) if (sectorStops(L, k, m, s)) { cw = false; break; }
  if (cw) return true;
  for (let s = (a + 7) % 8; s !== b; s = (s + 7) % 8) if (sectorStops(L, k, m, s)) return false;
  return true;
}

/** The sectors at corner (k, m) that are squares of `cells`. */
function ownSectors(cells: ReadonlySet<string>, k: number, m: number): number[] {
  const out: number[] = [];
  for (const s of [1, 3, 5, 7]) { const [ox, oy] = QUADRANT_CELL[s]; if (cells.has(cellKey(k + ox, m + oy))) out.push(s); }
  return out;
}

/** A line running along one unit edge, between squares a and b: stopped inside the rock (both solid) and along a thin
 *  wall with open ground on both sides; free along the face of a wall or an obstacle. */
function edgeRunStops(L: CornerCtx, a: Cell, b: Cell): boolean {
  const sa = cornerCellStops(L, a.x, a.y), sb = cornerCellStops(L, b.x, b.y);
  if (sa && sb) return true;
  return !sa && !sb && wallBetween(L.t, a, b);
}

/** Is the line from point P (a corner of a viewer square) to point Q (a point of a target square) open? */
function cornerLineOpen(L: CornerCtx, P: Pt, Q: Pt): boolean {
  const dx = Q[0] - P[0], dy = Q[1] - P[1];
  const pLattice = isWhole(P[0]) && isWhole(P[1]);
  const qLattice = isWhole(Q[0]) && isWhole(Q[1]);
  if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) {
    // A corner the two spaces share: one side must reach the other around it.
    if (!pLattice) return true;
    const k = Math.round(P[0]), m = Math.round(P[1]);
    return ownSectors(L.viewer, k, m).some(a => ownSectors(L.target, k, m).some(b => aroundCorner(L, k, m, a, b)));
  }
  const out = sectorOfDir(dx, dy), back = sectorOfDir(-dx, -dy);
  // The start: leaning out of the viewer's corner.
  if (pLattice) {
    const k = Math.round(P[0]), m = Math.round(P[1]);
    if (!ownSectors(L.viewer, k, m).some(a => aroundCorner(L, k, m, a, out))) return false;
  }
  // The end: into the target's square at its corner, or onto one of its edges from outside.
  if (qLattice) {
    const k = Math.round(Q[0]), m = Math.round(Q[1]);
    if (!ownSectors(L.target, k, m).some(b => aroundCorner(L, k, m, back, b))) return false;
  }
  const alongX = Math.abs(dy) < 1e-12 && isWhole(P[1]);   // running along a horizontal grid line
  const alongY = Math.abs(dx) < 1e-12 && isWhole(P[0]);   // … along a vertical one
  // Every whole x and y the line crosses strictly between its ends, as fractions of the way.
  const events: number[] = [];
  const push = (from: number, to: number, d: number): void => {
    if (Math.abs(d) < 1e-12) return;
    const lo = Math.min(from, to), hi = Math.max(from, to);
    for (let n = Math.floor(lo) + 1; n < hi - 1e-9; n++) if (n > lo + 1e-9) events.push((n - from) / d);
  };
  push(P[0], Q[0], dx);
  push(P[1], Q[1], dy);
  events.sort((a, b) => a - b);
  const stops: number[] = [0];
  for (const e of events) if (e - stops[stops.length - 1] > 1e-9) stops.push(e);
  if (1 - stops[stops.length - 1] > 1e-9) stops.push(1); else stops[stops.length - 1] = 1;
  const at = (f: number): [number, number] => [P[0] + dx * f, P[1] + dy * f];
  for (let i = 0; i + 1 < stops.length; i++) {
    const f1 = stops[i + 1], mid = (stops[i] + f1) / 2;
    const [mx, my] = at(mid);
    if (alongX) {
      const y = Math.round(P[1]), x = Math.floor(mx);
      if (edgeRunStops(L, { x, y: y - 1 }, { x, y })) return false;
    } else if (alongY) {
      const x = Math.round(P[0]), y = Math.floor(my);
      if (edgeRunStops(L, { x: x - 1, y }, { x, y })) return false;
    } else if (cornerCellStops(L, Math.floor(mx), Math.floor(my))) return false;
    // The point the piece ends at (not the line's own end): a grid corner, or a crossing of one grid line.
    if (i + 2 < stops.length) {
      const [ex, ey] = at(f1);
      const wx = isWhole(ex), wy = isWhole(ey);
      if (wx && wy) { if (!aroundCorner(L, Math.round(ex), Math.round(ey), back, out)) return false; }
      else if (wx && !alongY) { const x = Math.round(ex), y = Math.floor(ey); if (wallBetween(L.t, { x: x - 1, y }, { x, y })) return false; }
      else if (wy && !alongX) { const y = Math.round(ey), x = Math.floor(ex); if (wallBetween(L.t, { x, y: y - 1 }, { x, y })) return false; }
    }
  }
  // A line arriving on the middle of one of the target's edges from outside it: a wall on that edge stops it.
  if (!qLattice && !alongX && !alongY) {
    const [lx, ly] = at(1 - Math.min(0.5, (1 - stops[stops.length - 2]) / 2));
    const from = { x: Math.floor(lx), y: Math.floor(ly) };
    if (!L.target.has(keyOf(from))) {
      const qx = isWhole(Q[0]), qy = isWhole(Q[1]);
      if (qx) { const x = Math.round(Q[0]), y = Math.floor(Q[1]); if (wallBetween(L.t, { x: x - 1, y }, { x, y })) return false; }
      else if (qy) { const y = Math.round(Q[1]), x = Math.floor(Q[0]); if (wallBetween(L.t, { x, y: y - 1 }, { x, y })) return false; }
    }
  }
  return true;
}

/** The grid corners of a footprint's squares (the viewer's points). */
function footprintCorners(pos: Cell, size: number): Pt[] {
  const out: Pt[] = [];
  for (let y = 0; y <= size; y++) for (let x = 0; x <= size; x++) out.push([pos.x + x, pos.y + y]);
  return out;
}

/** "Any part of the target's space": every corner, every edge's midpoint and the centre of each of its squares. */
function footprintSamples(pos: Cell, size: number): Pt[] {
  const out: Pt[] = [];
  for (let y = 0; y <= 2 * size; y++) for (let x = 0; x <= 2 * size; x++) out.push([pos.x + x / 2, pos.y + y / 2]);
  return out;
}

/** 0.8.330: is any corner line open between two footprints (`hasLineOfSight`'s fallback; `mode` 'effect' ignores
 *  what blocks vision alone)?
 *
 *  Two limits keep it to what the corner rule adds — sight around the corners of walls and obstacles:
 *   - a cloud is judged at every height here (`vertical` is not read): how high a cloud reaches is judged by the centre
 *     lines of `hasLineOfSight` (0.8.318), whose head-to-head and feet-to-feet lines are what those heights were set
 *     against; a corner line starts half a square from the centre, and reading the same heights along it would let a
 *     line clear a cloud that the centre lines, correctly, do not;
 *   - a target square that is itself inside a cloud that blocks this observer's sight is not seen by grazing the
 *     cloud's edge to its corner: every point of such a square touches the cloud. (A creature in fog that a centre line
 *     reaches is seen as before, with the cloud's total concealment.) */
export function cornerLinesClear(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number, mode: 'sight' | 'effect' = 'sight',
  observerId?: string | null): boolean {
  // 0.8.330 (performance, see `openRegions`): the same pair is asked again and again — every step of a move asks who
  // sees whom (`checkContact`), the brain asks for every square it weighs — and a terrain is never edited, only rebuilt,
  // so the answer for a pair of footprints is kept on the terrain. The observer matters only where a zone exempts
  // someone from its own obscurement (`zoneExemptAt`); elsewhere every observer shares one answer.
  const memo = sightCacheFor(t).memo;
  const key = `${mode}|${aPos.x},${aPos.y},${aSize}|${bPos.x},${bPos.y},${bSize}${mode === 'sight' && (t.zoneExemptAt?.size ?? 0) > 0 ? `|${observerId ?? ''}` : ''}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const result = cornerLinesClearUncached(t, aPos, aSize, bPos, bSize, mode, observerId);
  if (memo.size >= CORNER_MEMO_CAP) memo.clear();
  memo.set(key, result);
  return result;
}

function cornerLinesClearUncached(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number, mode: 'sight' | 'effect',
  observerId: string | null | undefined): boolean {
  // Two cheap exact refusals before any line is traced: footprints in different open regions, and footprints with no
  // chain of open squares between them inside their own rectangle (`connectedWithinRect`).
  if (!mayShareOpenRegion(t, aPos, aSize, bPos, bSize)) return false;
  if (!connectedWithinRect(t, aPos, aSize, bPos, bSize)) return false;
  const viewer = footprintKeys(aPos, aSize), target = footprintKeys(bPos, bSize);
  const L: CornerCtx = { t, mode, viewer, target, observerId: observerId ?? null };
  const fogged = (c: Cell): boolean => mode === 'sight' && t.sightBlockingZones.has(keyOf(c)) && !zoneExempt(t, c, observerId);
  const samples: Pt[] = [];
  const seen = new Set<string>();
  for (const c of footprintCells(bPos, bSize)) {
    if (fogged(c)) continue;
    for (const q of footprintSamples(c, 1)) { const k = `${q[0]},${q[1]}`; if (!seen.has(k)) { seen.add(k); samples.push(q); } }
  }
  if (!samples.length) return false;
  for (const P of footprintCorners(aPos, aSize)) for (const Q of samples) if (cornerLineOpen(L, P, Q)) return true;
  return false;
}

/**
 * 0.8.330 (performance): the corner rule made the simulation battery about 2.5× slower — a creature in another room
 * traced every corner line to every hero before finding them all blocked, and the brain asks that question for every
 * creature, every square it weighs and every turn. The terrain's OPEN REGIONS answer it first, as generously as any
 * corner line can travel: two squares share a region when a chain of steps joins them, each step either across an
 * edge with no wall on it or diagonally between two open squares whatever stands beside them. A corner line crosses an
 * edge only where no wall is, enters no solid square, and passes a grid corner only into an open square (`cornerLineOpen`,
 * `aroundCorner`), so it never leaves its region: footprints in different regions (another room behind walls or a closed
 * door) have no open corner line and none is traced. A footprint on a square that is not open floor (a creature in a
 * closed door's square) skips the shortcut. Built once per terrain — a terrain is rebuilt, never edited, when a door or
 * a zone changes (`Ctx.invalidateTerrain`); zones are not walls here, so a cloud never splits a region.
 */
/** 0.8.330 (performance): the sight caches of one terrain CONTENT (`Terrain.sightKey`) — the open regions and the
 *  corner-line answers — kept across the fresh Terrain every command builds. A bounded, least-recently-used store
 *  (a delve holds a handful of door states at a time); a terrain with no key (built by hand) gets caches of its own. */
interface SightCache { regions?: Int32Array; memo: Map<string, boolean> }
const sightCaches = new Map<string, SightCache>();
const sightCachesByObject = new WeakMap<Terrain, SightCache>();
const SIGHT_CACHE_TERRAINS = 24;
function sightCacheFor(t: Terrain): SightCache {
  if (!t.sightKey) {
    let own = sightCachesByObject.get(t);
    if (!own) { own = { memo: new Map() }; sightCachesByObject.set(t, own); }
    return own;
  }
  let c = sightCaches.get(t.sightKey);
  if (c) { sightCaches.delete(t.sightKey); sightCaches.set(t.sightKey, c); return c; } // most recent last
  c = { memo: new Map() };
  sightCaches.set(t.sightKey, c);
  if (sightCaches.size > SIGHT_CACHE_TERRAINS) sightCaches.delete(sightCaches.keys().next().value!);
  return c;
}

function openRegions(t: Terrain): Int32Array {
  const cache = sightCacheFor(t);
  if (cache.regions) return cache.regions;
  const W = t.width, H = t.height;
  const region = new Int32Array(Math.max(0, W * H)).fill(-1);
  const open = (x: number, y: number): boolean => !isSolid(t, { x, y });
  let next = 0;
  const queue: number[] = [];
  for (let start = 0; start < W * H; start++) {
    if (region[start] !== -1) continue;
    const sx = start % W, sy = (start - sx) / W;
    if (!open(sx, sy)) continue;
    region[start] = next;
    queue.length = 0;
    queue.push(start);
    while (queue.length) {
      const i = queue.pop()!;
      const x = i % W, y = (i - x) / W;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (region[j] !== -1 || !open(nx, ny)) continue;
        if ((dx === 0 || dy === 0) && wallBetween(t, { x, y }, { x: nx, y: ny })) continue;
        region[j] = next;
        queue.push(j);
      }
    }
    next++;
  }
  cache.regions = region;
  return region;
}

/** False only when no square of one footprint shares an open region with a square of the other (see `openRegions`). */
function mayShareOpenRegion(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number): boolean {
  if (t.width <= 0 || t.height <= 0) return true;
  const region = openRegions(t);
  const ids = (pos: Cell, size: number): Set<number> | null => {
    const out = new Set<number>();
    for (const c of footprintCells(pos, size)) {
      if (!inBounds(t, c)) return null;
      const r = region[c.y * t.width + c.x];
      if (r < 0) return null;
      out.add(r);
    }
    return out;
  };
  const a = ids(aPos, aSize), b = ids(bPos, bSize);
  if (!a || !b) return true;
  for (const r of a) if (b.has(r)) return true;
  return false;
}

/**
 * 0.8.330 (performance): the second exact refusal, for footprints in ONE region with a wall between them — the common
 * case the open regions cannot refuse (a creature in the next room, joined by a corridor somewhere else). Every open
 * corner line stays inside the rectangle the two footprints span, with one square of margin (a line may run along the
 * rectangle's own edge and touch the squares beyond it), and the squares it passes form a chain of steps a corner line
 * can take: across an edge with no wall on it, or diagonally between two open squares (`cornerLineOpen` demands more of
 * a diagonal pass, never less). So when no such chain joins the footprints inside that rectangle, no corner line is
 * open and none is traced. Zones are not walls here; a footprint square that is not open floor is passed over.
 */
function connectedWithinRect(t: Terrain, aPos: Cell, aSize: number, bPos: Cell, bSize: number): boolean {
  const x0 = Math.max(0, Math.min(aPos.x, bPos.x) - 1), y0 = Math.max(0, Math.min(aPos.y, bPos.y) - 1);
  const x1 = Math.min(t.width - 1, Math.max(aPos.x + aSize, bPos.x + bSize)), y1 = Math.min(t.height - 1, Math.max(aPos.y + aSize, bPos.y + bSize));
  if (x1 < x0 || y1 < y0) return true;
  const W = x1 - x0 + 1;
  const seen = new Uint8Array(W * (y1 - y0 + 1));
  const target = footprintKeys(bPos, bSize);
  const stack: number[] = [];
  for (const c of footprintCells(aPos, aSize)) {
    if (c.x < x0 || c.x > x1 || c.y < y0 || c.y > y1) continue;
    const i = (c.y - y0) * W + (c.x - x0);
    if (!seen[i]) { seen[i] = 1; stack.push(i); }
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = x0 + (i % W), y = y0 + Math.floor(i / W);
    if (target.has(cellKey(x, y))) return true;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
      const j = (ny - y0) * W + (nx - x0);
      if (seen[j]) continue;
      const next = { x: nx, y: ny };
      if (isSolid(t, next) && !target.has(cellKey(nx, ny))) continue;
      if ((dx === 0 || dy === 0) && wallBetween(t, { x, y }, next)) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  return false;
}

/** 0.8.330 (performance): the most corner-line answers one terrain's cache holds before it is cleared. */
const CORNER_MEMO_CAP = 250_000;

/** Line of effect from an origin cell to any cell of a footprint. */
export function hasLineOfEffect(t: Terrain, origin: Cell, bPos: Cell, bSize: number): boolean {
  for (const b of footprintCells(bPos, bSize)) {
    if (lineClear(t, origin, b, 'effect')) return true;
  }
  return false;
}

/**
 * 0.8.348 (D-SIGHT; owed since 0.8.318 — "line of sight to a square … is still flat"): line of sight from a creature to
 * a SQUARE (an area burst's origin, a conjuration's, a teleport's destination, a placement offered to a seat) by the
 * same rule as sight to a creature (`combatantsSee`): the centre lines at the heights each end stands at, then the corner
 * lines (`hasLineOfSight`). `level` is the height of the point aimed at — the square's ground, or the creature a burst is
 * centred on (attack.ts `burstOriginLevel`). A cloud that reaches only so high (`Zone.band`) no longer hides a square
 * from a flyer above it, as it already did not hide a creature; with no banded zone on the map the answer is unchanged.
 */
export function sightToSquare(t: Terrain, viewer: Pick<Combatant, 'id' | 'pos' | 'sizeCells' | 'altitude'>, cell: Cell, level = 0): boolean {
  return hasLineOfSight(t, viewer.pos, viewer.sizeCells, cell, 1, viewer.id, { a: columnOf(viewer), b: { low: level, high: level } });
}

export function combatantsSee(t: Terrain, a: Combatant, b: Combatant): boolean {
  // 0.8.318 (owed round): at the heights they are — a fog bank on the ground does not hide two fliers above it.
  return hasLineOfSight(t, a.pos, a.sizeCells, b.pos, b.sizeCells, a.id, { a: columnOf(a), b: columnOf(b) });
}

// ── Areas ─────────────────────────────────────────────────────────────────

/** Close burst N around a footprint: every cell within N of any footprint
 *  cell, minus the footprint itself, filtered by line of effect from the
 *  nearest footprint cell. */
export function closeBurstCells(t: Terrain, pos: Cell, size: number, n: number): Cell[] {
  const own = footprintKeys(pos, size);
  const out: Cell[] = [];
  for (let y = pos.y - n; y < pos.y + size + n; y++) {
    for (let x = pos.x - n; x < pos.x + size + n; x++) {
      const c = { x, y };
      if (own.has(keyOf(c))) continue;
      if (!inBounds(t, c) || isSolid(t, c)) continue;
      // LoE from the closest footprint cell.
      const from = footprintCells(pos, size).reduce((best, f) => chebyshev(f, c) < chebyshev(best, c) ? f : best);
      if (lineClear(t, from, c, 'effect')) out.push(c);
    }
  }
  return out;
}

/** Area burst N centred on `origin`, filtered by LoE from the origin. */
export function areaBurstCells(t: Terrain, origin: Cell, n: number): Cell[] {
  const out: Cell[] = [];
  for (let y = origin.y - n; y <= origin.y + n; y++) {
    for (let x = origin.x - n; x <= origin.x + n; x++) {
      const c = { x, y };
      if (!inBounds(t, c) || isSolid(t, c)) continue;
      if (lineClear(t, origin, c, 'effect')) out.push(c);
    }
  }
  return out;
}

/** Close blast N: the N×N square whose top-left is `anchor`; legal when at
 *  least one of its cells is adjacent to the attacker's footprint and none
 *  overlaps it. Cells need LoE from the nearest attacker cell. */
export function closeBlastCells(t: Terrain, pos: Cell, size: number, anchor: Cell, n: number): { cells: Cell[]; legal: boolean; reason?: string } {
  const own = footprintKeys(pos, size);
  const raw: Cell[] = [];
  for (let y = anchor.y; y < anchor.y + n; y++) for (let x = anchor.x; x < anchor.x + n; x++) raw.push({ x, y });
  if (raw.some(c => own.has(keyOf(c)))) return { cells: [], legal: false, reason: 'blast overlaps the attacker' };
  const touching = raw.some(c => footprintDistance(c, 1, pos, size) === 1);
  if (!touching) return { cells: [], legal: false, reason: 'blast must be adjacent to the attacker' };
  const cells = raw.filter(c => inBounds(t, c) && !isSolid(t, c)).filter(c => {
    const from = footprintCells(pos, size).reduce((best, f) => chebyshev(f, c) < chebyshev(best, c) ? f : best);
    return lineClear(t, from, c, 'effect');
  });
  return { cells, legal: true };
}

/** Combatants whose footprint touches any of the cells. */
export function combatantsInCells(state: EncounterState, cells: Cell[]): Combatant[] {
  const set = new Set(cells.map(keyOf));
  const out: Combatant[] = [];
  for (const c of Object.values(state.combatants)) {
    if (c.status.dead || c.status.removed || c.kind === 'object') continue;
    if (footprintCells(c.pos, c.sizeCells).some(f => set.has(keyOf(f)))) out.push(c);
  }
  return out;
}

// ── Occupancy ─────────────────────────────────────────────────────────────

export function occupiedBy(state: EncounterState, cell: Cell, except?: string): Combatant | null {
  for (const c of Object.values(state.combatants)) {
    if (c.id === except || c.status.dead || c.status.removed || c.kind === 'object') continue;
    if (c.pos.x <= cell.x && cell.x < c.pos.x + c.sizeCells && c.pos.y <= cell.y && cell.y < c.pos.y + c.sizeCells) return c;
  }
  return null;
}

const SIZE_RANK: Record<string, number> = { tiny: 0, small: 1, medium: 2, large: 3, huge: 4, gargantuan: 5 };

/** RC p.201: a swarm shares squares with other creatures (and they with it). */
function sharesSquares(a: Combatant, b: Combatant): boolean {
  return traitActive(a, 'swarm') || traitActive(b, 'swarm');
}

/** Can `mover` end its move (any footprint cell) at `pos`? Not on a solid,
 *  not on another creature — except that swarms share squares (RC p.201). */
/** S7 (summon.conjuration): a conjuration that bars the way — "Enemies cannot move through its space, but allies
 *  can" (the spirit companion: `blocks 'enemies'`), "creatures can't enter" (`all`). */
function conjurationBlocking(state: EncounterState, mover: Combatant, f: Cell): string | null {
  const k = keyOf(f);
  for (const cj of state.conjurations) {
    if (!cj.blocks || !cj.cells.includes(k)) continue;
    // 0.8.353 (T-WALLS2): a wall "up to N squares high" — a mover whose column is wholly above it passes over it.
    if (cj.height && heightOf(mover) > (state.battlefield.elevation?.[k] ?? 0) + cj.height - 1) continue;
    if (cj.blocks === 'all' || state.combatants[cj.ownerId]?.side !== mover.side) return `${cj.label} is in the way`;
  }
  return null;
}

/** 0.8.317: does a wall segment — or a closed door's edge, which `buildTerrain` lays as one — run BETWEEN two
 *  squares of one footprint? A Large or bigger creature cannot stand across a wall line: every square of its space
 *  is one open space. (Delve generator v11's two-square doorways made the gap common: a Large creature stepping
 *  out of an open double doorway along the wall kept half its body on each side of the wall.) A 1×1 footprint has
 *  no inside edge. */
export function wallThroughFootprint(t: Terrain, pos: Cell, size: number): boolean {
  if (size < 2 || t.walls.size === 0) return false;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const a = { x: pos.x + dx, y: pos.y + dy };
      if (dx + 1 < size && wallBetween(t, a, { x: a.x + 1, y: a.y })) return true;
      if (dy + 1 < size && wallBetween(t, a, { x: a.x, y: a.y + 1 })) return true;
    }
  }
  return false;
}

const WALL_THROUGH_SPACE = 'a wall or a closed door runs through that space';

export function canOccupy(state: EncounterState, t: Terrain, mover0: Combatant, pos: Cell): { ok: boolean; reason?: string } {
  // 0.8.354 (squeezeSpace1110.ts): a squeezing creature is placed with its FULL body unless the caller hands the narrowed one.
  const mover = movingBody(mover0);
  for (const f of footprintCells(pos, mover.sizeCells)) {
    if (!inBounds(t, f)) return { ok: false, reason: 'that square is off the map' };
    if (isSolid(t, f)) return { ok: false, reason: t.closedDoors.has(keyOf(f)) ? 'the door is closed' : 'that square is blocked' };
    // 0.8.353 (T-STACK): every creature on the square is asked — a swarm sharing a hero's square no longer lets a third
    // creature that is not a swarm end there too (the swarm was found first and "swarms share" answered for both).
    // Altitude does not enter: a flier ends on no creature's square either (a prone or dying creature still occupies it).
    for (const occ of occupantsAt(state, f, mover.id)) {
      if (!sharesSquares(mover, occ)) return { ok: false, reason: `that square is occupied by ${occ.name}${occ.side !== mover.side ? ' (an enemy)' : ''}` };
    }
    const cj = conjurationBlocking(state, mover, f);
    if (cj) return { ok: false, reason: cj };
  }
  // 0.8.317: and never across a wall or a closed door (`wallThroughFootprint`).
  if (wallThroughFootprint(t, pos, mover.sizeCells)) return { ok: false, reason: WALL_THROUGH_SPACE };
  return { ok: true };
}

/** Can `mover` pass THROUGH `pos` mid-path? Allies yes; enemies only when
 *  helpless, two or more size categories apart, or Tiny (RC p.201); swarms
 *  share squares either way. */
export function canPassThrough(state: EncounterState, t: Terrain, mover: Combatant, pos: Cell, shifting = false): { ok: boolean; reason?: string } {
  for (const f of footprintCells(pos, mover.sizeCells)) {
    if (!inBounds(t, f)) return { ok: false, reason: 'that square is off the map' };
    if (isSolid(t, f)) return { ok: false, reason: t.closedDoors.has(keyOf(f)) ? 'the door is closed' : 'that square is blocked' };
    const cjBlock = conjurationBlocking(state, mover, f);
    if (cjBlock) return { ok: false, reason: cjBlock };
    // 0.8.353 (T-STACK): every creature on the square (see canOccupy) — a swarm on an enemy's square does not open it.
    for (const occ of occupantsAt(state, f, mover.id)) {
      if (occ.side === mover.side || sharesSquares(mover, occ)) continue;
      if (isHelpless(occ)) continue;
      if (occ.size === 'tiny' || mover.size === 'tiny') continue;
      if (Math.abs((SIZE_RANK[occ.size] ?? 2) - (SIZE_RANK[mover.size] ?? 2)) >= 2) continue;
      // Schema 61: a creature under `passThroughEnemies` (Thunder Hooves Rage) crosses an enemy's square mid-path;
      // the per-turn budget of distinct enemies is the move planner's to enforce.
      if (mover.conditions.some(c => c.kind === 'passThroughEnemies')) continue;
      // 0.8.342 (Pitted Flowstone: "You can shift through enemies' spaces"): on a shift only.
      if (shifting && traitActive(mover, 'shiftThroughEnemies')) continue;
      return { ok: false, reason: `that square is occupied by ${occ.name} (an enemy)` };
    }
  }
  // 0.8.317: not across a wall mid-path either — a Large creature does not slide along a wall line.
  if (wallThroughFootprint(t, pos, mover.sizeCells)) return { ok: false, reason: WALL_THROUGH_SPACE };
  return { ok: true };
}

/** Cost to enter `pos` with a footprint: 1, +1 if any footprint cell is
 *  difficult (terrain or zone), +1 when climbing one square of elevation,
 *  +1 for a diagonal that the 1-2-1 house rule prices at 2 (`diagonalSurcharge`;
 *  pass69 movement GAP-2 — see `checkStep`, which decides when that applies). */
export function entryCost(t: Terrain, bf: Battlefield, from: Cell, pos: Cell, size: number, flying: boolean, ignoreDifficult = false, diagonalSurcharge = false, zoneDifficult?: (k: string) => boolean,
  /** 0.8.318 (owed round): the mover is in the air (altitude above 0) — the ground's own difficult squares are under it,
   *  not around it (a zone's are judged by its reach, `zoneDifficultFor`). */
  aloft = false,
  /** 0.8.351 (O-FLIGHT): the extra squares the zones at a cell charge THIS mover moving this way (`zoneExtraFor`) — a
   *  flier pays only an aerial zone, and a zone may charge more than difficult terrain's 1 (Primal Morass). */
  zoneExtra?: (k: string, flying: boolean) => number): { cost: number; difficult: boolean; hazard: boolean } {
  let difficult = false, hazard = false;
  for (const f of footprintCells(pos, size)) {
    const k = keyOf(f);
    if ((t.difficult.has(k) && !aloft) || (zoneDifficult ? zoneDifficult(k) : t.difficultZones.has(k))) difficult = true;
    if (t.hazard.has(k)) hazard = true;
  }
  // S5 (move.speedAndModes): a creature that ignores difficult terrain pays the plain square (the terrain is
  // still reported as difficult, so the map and the log say what it is).
  let cost = 1 + (difficult && !flying && !ignoreDifficult ? 1 : 0);
  if (zoneExtra && !ignoreDifficult) {
    let extra = 0;
    for (const f of footprintCells(pos, size)) extra = Math.max(extra, zoneExtra(keyOf(f), flying));
    if (extra > 0) { cost = Math.max(cost, 1 + extra); difficult = true; }
  }
  if (!flying && bf.elevation) {
    const e0 = bf.elevation[keyOf(from)] ?? 0, e1 = bf.elevation[keyOf(pos)] ?? 0;
    if (e1 > e0) cost += 1;
  }
  // pass69 (movement GAP-2): `options.houseRules.diagonals15` — the 1-2-1 alternate, where every SECOND
  // diagonal of a move costs 2. The rule is path-stateful, so this function cannot decide it on its own;
  // `checkStep` counts the diagonals taken so far and passes the answer in.
  if (diagonalSurcharge && pos.x !== from.x && pos.y !== from.y) cost += 1;
  return { cost, difficult, hazard };
}

// ── Cover (RC p.219) ──────────────────────────────────────────────────────

/** Corner-line cover test from one attacker cell to a target cell:
 *  0 lines blocked → none; 1–2 → cover; 3 → superior; 4 → no line of effect.
 *
 *  0.8.330 (WsWmnyiuDTrt46rdx9X6): the lines are the corner lines of `cornerLineOpen` — RC p.219, "Choose a
 *  corner of a square you occupy … and trace imaginary lines from that corner to every corner of any one square the
 *  target occupies. If one or two of those lines are blocked by an obstacle or an enemy, the target has cover." They
 *  used to count solid squares and closed door squares only, so a wall SEGMENT — every delve wall, and the stub of
 *  wall beside a doorway — gave no cover at all (MAP_CONVERSION_NOTES said so): a rogue hidden behind the stub was
 *  "revealed (lost cover)" the moment an enemy had any line to her, and a creature behind a thin wall stood in the
 *  open. A wall now blocks a cover line as a solid square does; grazing an edge or a corner still does not.
 *  `own` = the whole spaces of a Large attacker and target (their squares never block their own lines). */
export function coverBetween(t: Terrain, attackerCell: Cell, targetCell: Cell, blockers?: ReadonlySet<string>,
  own?: { attacker: ReadonlySet<string>; target: ReadonlySet<string> }): 'none' | 'cover' | 'superior' | 'blocked' {
  // 0.8.342 (Deft Strike: "Captain was able to see me after moving, causing me to
  // lose cover, however I still didn't have line of sight to him"): two neighbouring squares share an edge or a corner,
  // and every corner line between them runs along that shared boundary — nothing stands between them, so no cover. That
  // shortcut also answered for a pair a WALL SEGMENT separates: the rogue who stepped beside the captain on the far side
  // of the wall that runs between them was "in the open" to him (the wall was never traced), lost her hiding, and then
  // could not reach him through that same wall. A wall on the shared boundary is traced like any other obstacle now.
  if (chebyshev(attackerCell, targetCell) <= 1 && !wallOnSharedBoundary(t, attackerCell, targetCell)) return 'none';
  const blockedLines = cornerLinesBlocked(t, attackerCell, targetCell, blockers, own);
  if (blockedLines === 0) return 'none';
  if (blockedLines <= 2) return 'cover';
  if (blockedLines === 3) return 'superior';
  return 'blocked';
}

/** 0.8.342: does a wall segment touch the boundary two neighbouring squares share — the edge between them (and its two
 *  end points), or the one corner two diagonal squares share? Each grid point's four edges are checked. */
function wallOnSharedBoundary(t: Terrain, a: Cell, b: Cell): boolean {
  if (t.walls.size === 0 || (a.x === b.x && a.y === b.y)) return false;
  const points: Array<[number, number]> = [];
  if (a.x === b.x) { const y = Math.max(a.y, b.y); points.push([a.x, y], [a.x + 1, y]); }
  else if (a.y === b.y) { const x = Math.max(a.x, b.x); points.push([x, a.y], [x, a.y + 1]); }
  else points.push([Math.max(a.x, b.x), Math.max(a.y, b.y)]);
  for (const [k, m] of points) {
    // The four edges leaving grid point (k, m): east, south, west, north (each as the pair of squares it separates).
    if (wallBetween(t, { x: k, y: m - 1 }, { x: k, y: m }) || wallBetween(t, { x: k - 1, y: m }, { x: k, y: m })
      || wallBetween(t, { x: k - 1, y: m - 1 }, { x: k - 1, y: m }) || wallBetween(t, { x: k - 1, y: m - 1 }, { x: k, y: m - 1 })) return true;
  }
  return false;
}

/** Count of the four attacker-corner→target-corner lines that are blocked, using the attacker's best corner (RC:
 *  "choose a corner of a square you occupy"). */
function cornerLinesBlocked(t: Terrain, a: Cell, b: Cell, blockers?: ReadonlySet<string>,
  own?: { attacker: ReadonlySet<string>; target: ReadonlySet<string> }): number {
  const L: CornerCtx = {
    t, mode: 'cover', viewer: own?.attacker ?? new Set([keyOf(a)]), target: own?.target ?? new Set([keyOf(b)]),
    ...(blockers ? { blockers } : {}),
  };
  const aCorners = squareCorners(a);
  const bCorners = squareCorners(b);
  let best = 4;
  for (const ac of aCorners) {
    let blocked = 0;
    for (const bc of bCorners) {
      if (!cornerLineOpen(L, ac, bc)) blocked++;
      if (blocked >= best) break;
    }
    if (blocked < best) best = blocked;
    if (best === 0) break;
  }
  return best;
}

function squareCorners(c: Cell): Array<[number, number]> {
  return [[c.x, c.y], [c.x + 1, c.y], [c.x, c.y + 1], [c.x + 1, c.y + 1]];
}

/** Best (least) cover for the target considering every attacker cell and
 *  every target footprint cell. */
export function coverFor(t: Terrain, attacker: Combatant, target: Combatant, blockers?: ReadonlySet<string>): 'none' | 'cover' | 'superior' | 'blocked' {
  const rank = { none: 0, cover: 1, superior: 2, blocked: 3 } as const;
  const own = { attacker: footprintKeys(attacker.pos, attacker.sizeCells), target: footprintKeys(target.pos, target.sizeCells) };
  let best: keyof typeof rank = 'blocked';
  for (const ac of footprintCells(attacker.pos, attacker.sizeCells)) {
    for (const tc of footprintCells(target.pos, target.sizeCells)) {
      const c = coverBetween(t, ac, tc, blockers, own);
      if (rank[c] < rank[best]) best = c;
      if (best === 'none') return 'none';
    }
  }
  return best;
}

// ── Flanking (RC p.??) ────────────────────────────────────────────────────

/** `a` and `ally` flank `target` when they are on opposite sides: for
 *  each pair of cells (one from each footprint) adjacent to the target,
 *  the target footprint lies strictly between them along the line joining
 *  their centres (the line's midpoint falls inside the target footprint
 *  and both are on opposite sides of it). */
export function flanks(a: Combatant, ally: Combatant, target: Combatant): boolean {
  for (const ac of footprintCells(a.pos, a.sizeCells)) {
    if (footprintDistance(ac, 1, target.pos, target.sizeCells) !== 1) continue;
    for (const bc of footprintCells(ally.pos, ally.sizeCells)) {
      if (footprintDistance(bc, 1, target.pos, target.sizeCells) !== 1) continue;
      const mx = (ac.x + bc.x) / 2, my = (ac.y + bc.y) / 2;
      // The midpoint of the two attacker cells must lie within the target's
      // footprint (a 1×1 target: exactly its square) — opposite sides or
      // opposite corners of the space (RC p.221).
      const x0 = target.pos.x, y0 = target.pos.y, x1 = x0 + target.sizeCells - 1, y1 = y0 + target.sizeCells - 1;
      if (mx < x0 || mx > x1 || my < y0 || my > y1) continue;
      const dx1 = ac.x - mx, dy1 = ac.y - my, dx2 = bc.x - mx, dy2 = bc.y - my;
      const opposite = dx1 * dx2 <= 0 && dy1 * dy2 <= 0 && (dx1 !== 0 || dy1 !== 0);
      if (!opposite) continue;
      // Exactly opposite: same magnitude on both axes.
      if (Math.abs(dx1) === Math.abs(dx2) && Math.abs(dy1) === Math.abs(dy2)) return true;
    }
  }
  return false;
}

// ── Paths ─────────────────────────────────────────────────────────────────

export interface StepCheck { ok: boolean; reason?: string; cost: number; difficult: boolean; hazard: boolean }

/** Validate one step of a voluntary move. Does not check budget. */
/**
 * pass69 (movement GAP-2) — the 1-2-1 diagonal house rule, `EncounterOptions.houseRules.diagonals15`.
 *
 * 4e RAW costs every diagonal 1 (PHB p.284 / RC p.202) and that is the default; the product also OFFERS the
 * 3.5-style alternate as a campaign setting (`diagonalsCost15` in CampaignSettingsPanel.vue), and the VTT's
 * measure tool already honours it. The engine accepted the flag and read it nowhere, so a campaign that turned
 * it on had a ruler that counted 1-2-1 and an engine that counted 1: a path the ruler called too long was
 * accepted, and vice versa. The Proving Grounds run sets it false, so PG play is RAW either way.
 *
 * The rule is path-stateful — every SECOND diagonal costs 2 — so the caller says how many diagonals the path has
 * taken before this step:
 *   - a number: the exact count, so diagonals 2, 4, 6 … cost 2 (the same parity the measure tool searches on);
 *   - `'pessimistic'`: charge every diagonal 2. Used by the reachability searches, whose state is keyed by cell
 *     and cannot carry parity; costing high there can only make a plan shorter than it needed to be, never
 *     produce a path the authoritative `planMove` then refuses;
 *   - omitted: RAW, one per diagonal — the behaviour every caller had before this change.
 */
export type DiagonalCount = number | 'pessimistic';

export function checkStep(
  state: EncounterState, t: Terrain, mover0: Combatant, from: Cell, to: Cell, flying: boolean, last: boolean, shifting = false,
  diagonalsBefore?: DiagonalCount,
): StepCheck {
  // 0.8.354 (squeezeSpace1110.ts): a squeezing creature steps with its FULL body unless the caller hands the narrowed one.
  const mover = movingBody(mover0);
  if (chebyshev(from, to) !== 1) return { ok: false, reason: 'path must move one square at a time', cost: 0, difficult: false, hazard: false };
  const diagonalSurcharge = state.options.houseRules?.diagonals15 === true
    && (diagonalsBefore === 'pessimistic' || (typeof diagonalsBefore === 'number' && diagonalsBefore % 2 === 1));
  // SC1: the elf's Wild Step — difficult terrain is ignored on a shift only (`shifting` is the move's mode).
  const ignoreDifficult = traitActive(mover, 'ignoreDifficultTerrain') || (shifting && traitActive(mover, 'ignoreDifficultTerrainWhenShifting'));
  const zoneDifficult = zoneDifficultFor(t, state, mover);
  // Phasing (RC p.??): moves through solid obstacles and closed doors but
  // cannot end inside one; only the map's edge stops it.
  const phasing = traitActive(mover, 'phasing');
  if (phasing && !last) {
    for (const f of footprintCells(to, mover.sizeCells)) if (!inBounds(t, f)) return { ok: false, reason: 'that square is off the map', cost: 0, difficult: false, hazard: false };
    const pass = canPassThroughPhasing(state, mover, to);
    if (!pass.ok) return { ok: false, reason: pass.reason, cost: 0, difficult: false, hazard: false };
    return { ok: true, ...entryCost(t, state.battlefield, from, to, mover.sizeCells, flying, ignoreDifficult, diagonalSurcharge, zoneDifficult, (mover.altitude ?? 0) > 0, combineExtra(zoneExtraFor(t, state, mover), swarmSpaceExtraFor(state, mover))) };
  }
  // Every footprint cell must be able to step (corner rule per cell).
  for (const f of footprintCells(from, mover.sizeCells)) {
    const g = { x: f.x + (to.x - from.x), y: f.y + (to.y - from.y) };
    if (stepBlocked(t, f, g) && !(phasing && inBounds(t, g) && !isSolid(t, g))) {
      const diag = to.x !== from.x && to.y !== from.y;
      return { ok: false, reason: !inBounds(t, g) ? 'that square is off the map' : isSolid(t, g) ? (t.closedDoors.has(keyOf(g)) ? 'the door is closed' : 'that square is blocked') : diag ? 'cannot cut the corner of a wall' : 'a wall is in the way', cost: 0, difficult: false, hazard: false };
    }
  }
  const pass = last ? canOccupy(state, t, mover, to) : canPassThrough(state, t, mover, to, shifting);
  if (!pass.ok) return { ok: false, reason: pass.reason, cost: 0, difficult: false, hazard: false };
  // 0.8.353 (T-STACK): "an enemy can enter its space, which is difficult terrain" — an enemy swarm's squares cost 1 more.
  // 0.8.365 (lane Z3): what a zone charges this step at its edge (enter, leave, closer to its maker), and a zone whose
  // difficult terrain this creature ignores (zoneHolds1206 `zoneStepCost1206`).
  const zc = state.zones?.length ? zoneStepCost1206(state, mover, from, to) : { extra: 0, ignoreDifficult: false };
  const e = entryCost(t, state.battlefield, from, to, mover.sizeCells, flying, ignoreDifficult || zc.ignoreDifficult, diagonalSurcharge, zoneDifficult, (mover.altitude ?? 0) > 0, combineExtra(zoneExtraFor(t, state, mover), swarmSpaceExtraFor(state, mover)));
  return { ok: true, ...e, cost: e.cost + zc.extra };
}

/** 0.8.311 (Nature's Growth under Circle of Shelter): is a zone's difficult terrain this mover's to pay?
 *  "The zone is difficult terrain for all creatures except you" exempts its maker; a Protector druid's growth
 *  (filters.difficult 'enemy') hinders enemies alone. A cell under two zones is difficult when either hinders. */
export function zoneDifficultFor(t: Terrain, state: EncounterState, mover: Combatant): (k: string) => boolean {
  const judge = zoneRulesFor(t, state, mover);
  return judge ? (k: string) => judge(k).length > 0 : () => false;
}

/**
 * 0.8.351 (O-FLIGHT): the extra squares the zones at a cell charge this mover beyond the plain square, or null when no
 * zone has a charge of its own to make — a zone of difficult terrain that is not aerial charges a flier nothing (RC
 * p.210, "Terrain on the ground does not affect a flying creature"; `entryCost` already charges a walker its 1), an aerial
 * one charges fliers too (Swarming Bats), and `extra` charges more than 1 (Primal Morass's 2).
 */
export function zoneExtraFor(t: Terrain, state: EncounterState, mover: Combatant): ((k: string, flying: boolean) => number) | undefined {
  const rules = t.difficultZoneRules;
  if (!rules || rules.size === 0) return undefined;
  let special = false;
  for (const list of rules.values()) if (list.some(r => r.aerial || r.extra != null)) { special = true; break; }
  if (!special) return undefined;
  const judge = zoneRulesFor(t, state, mover)!;
  return (k: string, flying: boolean): number => {
    let extra = 0;
    for (const r of judge(k)) {
      if (flying && !r.aerial) continue;
      extra = Math.max(extra, r.extra ?? 1);
    }
    return extra;
  };
}

/** The zone rules at a cell that hinder this mover (its side, its height, the maker's exemption). */
function zoneRulesFor(t: Terrain, state: EncounterState, mover: Combatant): ((k: string) => Array<{ aerial?: boolean; extra?: number }>) | null {
  const rules = t.difficultZoneRules;
  if (!rules || rules.size === 0) return null;
  // 0.8.318 (owed round): a zone reaches as far up and down as its area did (`Zone.band`) — a creature flying (or hovering)
  // wholly above it, or below it, is not in its difficult terrain there. The mover's column over that square: the
  // ground there plus its altitude, as tall as it is.
  const alt = Math.max(0, mover.altitude ?? 0);
  const inBand = (k: string, band: { low: number; high: number }): boolean => {
    const feet = (state.battlefield.elevation?.[k] ?? 0) + alt;
    return feet <= band.high && feet + tallOf(mover) - 1 >= band.low;
  };
  return (k: string) => {
    const list = rules.get(k);
    if (!list) return [];
    return list.filter(r => {
      if (r.band && !inBand(k, r.band)) return false;
      if (r.exceptOwner && r.ownerId === mover.id) return false;
      const owner = r.ownerId ? state.combatants[r.ownerId] ?? null : null;
      if (r.only && !zoneOnlyMatches(r.only, owner, mover)) return false;
      switch (r.filter) {
        case 'enemy': return owner ? mover.side !== owner.side : true;
        case 'ally': return owner ? mover.side === owner.side && mover.id !== owner.id : true;
        case 'allyOrSelf': return owner ? mover.side === owner.side : true;
        case 'self': return mover.id === r.ownerId;
        default: return true;
      }
    });
  };
}

/** Straight-line cells toward/away for forced movement (one step). */
/** Phasing mid-path occupancy: creatures still block (an enemy's square is
 *  not passable by phasing alone); solids are ignored. */
function canPassThroughPhasing(state: EncounterState, mover: Combatant, pos: Cell): { ok: boolean; reason?: string } {
  for (const f of footprintCells(pos, mover.sizeCells)) {
    for (const occ of occupantsAt(state, f, mover.id)) {
      if (occ.side !== mover.side && !isHelpless(occ) && !sharesSquares(mover, occ)) return { ok: false, reason: `that square is occupied by ${occ.name} (an enemy)` };
    }
  }
  return { ok: true };
}

/** 0.8.317: can a push, pull or slide carry `mover` one square, `from` → `to`? The square must hold it (`canOccupy`)
 *  and the step must obey `checkStep`'s wall rule: every square of the footprint steps without crossing a wall or a
 *  closed door and without cutting a wall's corner (RC p.211 "Clear Path": forced movement cannot move a target into
 *  a space it could not enter by walking — a push stops at the wall). A phasing target crosses a segment wall as its
 *  own walk does (`checkStep`); it still cannot land in a solid square. Difficult terrain costs a forced move nothing. */
export function forcedStepOk(state: EncounterState, t: Terrain, mover: Combatant, from: Cell, to: Cell): boolean {
  if (chebyshev(from, to) !== 1 || !canOccupy(state, t, mover, to).ok) return false;
  const phasing = traitActive(mover, 'phasing');
  for (const f of footprintCells(from, mover.sizeCells)) {
    const g = { x: f.x + (to.x - from.x), y: f.y + (to.y - from.y) };
    if (stepBlocked(t, f, g) && !(phasing && inBounds(t, g) && !isSolid(t, g))) return false;
  }
  return true;
}

/** 0.8.318 (tracker zzHnKIXHDUoC6OVLSFlw — Shout of Triumph could not slide Rahk out of a corridor with
 *  the bard standing in its mouth): the same step onto a square the target only PASSES THROUGH. "Clear Path" is "a
 *  space it could enter by walking", and a creature walks through its allies' squares (`canPassThrough`, RC p.201),
 *  so a slide may carry it across one; it may not END there — a path's last square is `forcedStepOk`'s. */
export function forcedPassOk(state: EncounterState, t: Terrain, mover: Combatant, from: Cell, to: Cell): boolean {
  if (chebyshev(from, to) !== 1 || !canPassThrough(state, t, mover, to).ok) return false;
  const phasing = traitActive(mover, 'phasing');
  for (const f of footprintCells(from, mover.sizeCells)) {
    const g = { x: f.x + (to.x - from.x), y: f.y + (to.y - from.y) };
    if (stepBlocked(t, f, g) && !(phasing && inBounds(t, g) && !isSolid(t, g))) return false;
  }
  return true;
}

/** One step of a push, pull or slide from `from` (the mover's top-left square). Phase 3 forced-movement pass: "farther
 *  from" and "closer to" the source (RC p.211) are distances between SPACES, counted to the nearest square of each, so
 *  a Large mover (`moverSize`) or a Large source (`sourceSize`) is measured by its whole footprint — read from its
 *  top-left square, a Large ogre "pushed" a creature along its own side and "pulled" one no closer. */
export function forcedStepCandidates(from: Cell, source: Cell, move: 'push' | 'pull' | 'slide', moverSize = 1, sourceSize = 1): Cell[] {
  const out: Cell[] = [];
  const dist = (c: Cell) => footprintDistance(c, moverSize, source, sourceSize);
  const d0 = dist(from);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const c = { x: from.x + dx, y: from.y + dy };
      const d = dist(c);
      if (move === 'push' && d <= d0) continue;
      if (move === 'pull' && d >= d0) continue;
      out.push(c);
    }
  }
  if (move === 'slide') return out;
  // Straight line first: continue the source→target line (push) or head
  // straight back along it (pull); then by deviation from that ideal.
  const ax = Math.sign(from.x - source.x), ay = Math.sign(from.y - source.y);
  const ideal = move === 'push' ? { x: from.x + ax, y: from.y + ay } : { x: from.x - ax, y: from.y - ay };
  const dev = (c: Cell) => Math.hypot(c.x - ideal.x, c.y - ideal.y);
  out.sort((p, q) => dev(p) - dev(q) || p.y - q.y || p.x - q.x);
  return out;
}

/** Nearest free cell adjacent to `target` for a mover of `size` (teleport-
 *  adjacent effects). Deterministic clockwise scan from the mover's side. */
export function nearestAdjacentCell(state: EncounterState, t: Terrain, mover: Combatant, target: Combatant): Cell | null {
  const cands: Cell[] = [];
  for (let y = target.pos.y - mover.sizeCells; y <= target.pos.y + target.sizeCells; y++) {
    for (let x = target.pos.x - mover.sizeCells; x <= target.pos.x + target.sizeCells; x++) {
      const c = { x, y };
      if (footprintDistance(c, mover.sizeCells, target.pos, target.sizeCells) !== 1) continue;
      if (canOccupy(state, t, mover, c).ok) cands.push(c);
    }
  }
  cands.sort((p, q) => chebyshev(p, mover.pos) - chebyshev(q, mover.pos) || p.y - q.y || p.x - q.x);
  return cands[0] ?? null;
}

/** Cells of a room containing a position. */
export function roomAt(bf: Battlefield, pos: Cell): string | null {
  const k = keyOf(pos);
  for (const r of bf.rooms) if (r.cells.includes(k)) return r.id;
  return null;
}

export function positionOf(c: Combatant): Position { return { ...c.pos }; }

/** 0.8.331 (lane sight-oa-1003): does what FILLS this square of `subject`'s space hide it from `viewerId` — the square
 *  totally obscured (`obscuredAround`), or inside a zone that blocks this viewer's sight, at the subject's height? A zone
 *  that exempts the viewer ("You are immune to these effects": `zoneExemptAt`) hides nothing from it. RC p.219/220: a
 *  creature in such a square has total concealment, and a cloud that blocks line of sight hides what is inside it even
 *  from the square next door — a line to "any part of the target's space" ends inside the cloud. */
export function squareObscuredFor(t: Terrain, cell: Cell, subject: { pos: { elev?: number }; altitude?: number; sizeCells?: number }, viewerId: string | null | undefined): boolean {
  if (zoneExempt(t, cell, viewerId)) return false;
  const k = keyOf(cell);
  if (obscuredAround(t, k, subject)) return true;
  if (!t.sightBlockingZones.has(k)) return false;
  const bands = t.sightBlockingBands?.get(k);
  if (!bands || !bands.length) return true;
  const col = columnOf(subject);
  return bands.some(band => !band || (col.low <= band.high && col.high >= band.low));
}

/** 0.8.331: the squares of `subject`'s space `viewer` can see — in its line of sight (corner lines included) and not
 *  hidden by what fills them (`squareObscuredFor`), unless `throughObscurement` (blindsight, "gains no benefit from
 *  concealment"). PHB p.273 / RC p.219: line of sight is traced to any square of the target's space. */
export function visibleSquaresOf(t: Terrain, viewer: Combatant, subject: Combatant, throughObscurement = false): Cell[] {
  const vertical = { a: columnOf(viewer), b: columnOf(subject) };
  return footprintCells(subject.pos, subject.sizeCells).filter(cell =>
    (throughObscurement || !squareObscuredFor(t, cell, subject, viewer.id))
    && hasLineOfSight(t, viewer.pos, viewer.sizeCells, cell, 1, viewer.id, vertical));
}

/** 0.8.331 (5q7iSrscb83CUyYVhOXR #5 — a Large creature half inside a cloud had total concealment): is
 *  `subject` totally concealed from `viewer` by obscured SQUARES — some square of its space obscured, and no square of
 *  it both clear and in the viewer's line of sight? A creature with one square outside the cloud in plain view is
 *  targeted normally there. A creature whose squares are all clear is never concealed here (no line of sight at all is
 *  the callers' own case, as before). */
export function obscuredFrom(t: Terrain, viewer: Combatant, subject: Combatant): boolean {
  const cells = footprintCells(subject.pos, subject.sizeCells);
  if (!cells.some(cell => squareObscuredFor(t, cell, subject, viewer.id))) return false;
  return visibleSquaresOf(t, viewer, subject).length === 0;
}
