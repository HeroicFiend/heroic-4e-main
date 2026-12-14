/**
 * 0.8.353 (lane T-WALLS2 — T-WALLS's "the monster brain uses attack cards only"): an engine-played creature LAYS its wall and
 * zone cards — Ember Wall, Blade Barrier, Wall of Webs, Wall of Thorns, Lord Soth's Wall of Ice, a Frost Giant's Wall of
 * Frost, and any card whose use lays a zone or a conjuration on squares it places (a wall, or a non-attack area burst).
 *
 * Placements tried (deterministic: origins row by row, then column, the two straight directions; the first of equal scores
 * wins, and the brain's own `pickBest` breaks ties between candidates by its seeded rng):
 *  - a wall: every straight run (east or south) of up to the card's length from an origin square within the card's range
 *    the creature can see, cut at a solid square, a map wall, or (for a blocking wall) an occupied square;
 *  - an area burst that lays a zone (no attack): centred on each enemy within range.
 *
 * What a placement is worth:
 *  - CATCHES: each enemy standing in it takes the zone's tick (enter / start / end of turn, averaged) — or the card's hit,
 *    for a wall that attacks — and each ally of the creature in it costs the same;
 *  - BLOCKS THE CORRIDOR: for a wall that blocks movement (a blocking conjuration) or hinders it (difficult terrain, a
 *    damaging zone) the walking distance from each enemy to the creature's side (a square adjacent to it or one of its
 *    allies) with the wall standing, against the distance without it — a wall that seals a corridor scores the most;
 * A placement must be worth more than the card it spends (`usageValue`) plus a margin, so an at-will minor wall is not laid
 * for nothing. The engine judges the command (`legal`) before it is issued.
 */
import type { Cell, Combatant, Command, EncounterState, Effect, PowerDef, ZoneEffects } from '../combat/types.js';
import { footprintCells, isSolid, keyOf, sightToSquare, stepBlocked, areaBurstCells, type Terrain } from '../combat/geometry.js';
import { laysArea } from '../combat/readers/laysArea-1105.js';
import { averageOfExpression } from './dice.js';
import type { ExtraCandidate } from './brain.js';

/** The pieces of the brain this reader needs (brain.ts passes its own). */
export interface WallBrainDeps {
  usable: (p: PowerDef) => boolean;
  usageValue: (u: PowerDef['usage']['kind']) => number;
  /** The card's average damage on a hit (brain.ts `powerValue(...).avgDamage`). */
  avgHit: (p: PowerDef) => number;
}

const living = (c: Combatant): boolean => !c.status.dead && !c.status.removed && c.kind !== 'object';

/** What the card lays (the first zone / conjure in its `before` and `effect`). */
function laid(p: PowerDef): Effect | null {
  return [...(p.before ?? []), ...p.effect].find(e => e.kind === 'zone' || e.kind === 'conjure') ?? null;
}

function avgDamageOf(list: Effect[] | undefined): number {
  let n = 0;
  for (const e of list ?? []) {
    if (e.kind === 'damage') n += e.damage.dice ? averageOfExpression(e.damage.dice) : (e.damage.flat ?? 0);
    if (e.kind === 'ongoing') n += (e as { amount: number }).amount;
  }
  return n;
}

/** One enemy's expected loss for standing in the zone a turn. */
function zoneTick(fx: ZoneEffects): number {
  return Math.max(avgDamageOf(fx.onEnter), avgDamageOf(fx.onStartTurn) + avgDamageOf(fx.onEndTurn));
}

/** Does the zone's damage reach this creature (its filter, from the owner's side)? */
function zoneHurts(fx: ZoneEffects, owner: Combatant, c: Combatant): boolean {
  if (fx.exceptOwner && c.id === owner.id) return false;
  const f = fx.filter ?? 'enemy';
  if (f === 'creature') return true;
  if (f === 'enemy') return c.side !== owner.side;
  return false;
}

/** Walking distance (squares, diagonals 1) from every square to the nearest goal, with `extra` squares closed. */
function distanceField(t: Terrain, goals: Cell[], extraBlocked: Set<string>): Map<string, number> {
  const dist = new Map<string, number>();
  const queue: Cell[] = [];
  for (const g of goals) {
    const k = keyOf(g);
    if (isSolid(t, g) || extraBlocked.has(k) || dist.has(k)) continue;
    dist.set(k, 0);
    queue.push(g);
  }
  for (let i = 0; i < queue.length; i++) {
    const a = queue[i];
    const d = dist.get(keyOf(a))!;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const b = { x: a.x + dx, y: a.y + dy };
        const k = keyOf(b);
        if (dist.has(k) || extraBlocked.has(k) || stepBlocked(t, a, b)) continue;
        // A diagonal past a closed square is no step either.
        if (dx && dy && (extraBlocked.has(keyOf({ x: a.x + dx, y: a.y })) || extraBlocked.has(keyOf({ x: a.x, y: a.y + dy })))) continue;
        dist.set(k, d + 1);
        queue.push(b);
      }
    }
  }
  return dist;
}

/** The squares the enemies are walking to: those beside the creature and beside each ally of its side. */
function goalSquares(state: EncounterState, actor: Combatant): Cell[] {
  const out: Cell[] = [];
  const seen = new Set<string>();
  for (const c of Object.values(state.combatants)) {
    if (!living(c) || c.side !== actor.side) continue;
    for (const f of footprintCells(c.pos, c.sizeCells)) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const g = { x: f.x + dx, y: f.y + dy };
        const k = keyOf(g);
        if (!seen.has(k)) { seen.add(k); out.push(g); }
      }
    }
  }
  return out;
}

function distOf(field: Map<string, number>, c: Combatant): number {
  let best = Infinity;
  for (const f of footprintCells(c.pos, c.sizeCells)) best = Math.min(best, field.get(keyOf(f)) ?? Infinity);
  return best;
}

function occupied(state: EncounterState, k: string): boolean {
  return Object.values(state.combatants).some(c => living(c) && footprintCells(c.pos, c.sizeCells).some(f => keyOf(f) === k));
}

function within(actor: Combatant, cell: Cell, n: number): boolean {
  return footprintCells(actor.pos, actor.sizeCells).some(f => Math.max(Math.abs(f.x - cell.x), Math.abs(f.y - cell.y)) <= n);
}

/** Straight runs of up to `length` squares from each origin in range (east, then south). */
function wallRuns(state: EncounterState, t: Terrain, actor: Combatant, length: number, range: number, blocking: boolean): Cell[][] {
  const runs: Cell[][] = [];
  const x0 = actor.pos.x - range, x1 = actor.pos.x + actor.sizeCells - 1 + range;
  const y0 = actor.pos.y - range, y1 = actor.pos.y + actor.sizeCells - 1 + range;
  for (let y = Math.max(0, y0); y <= Math.min(t.height - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(t.width - 1, x1); x++) {
      const o = { x, y };
      if (isSolid(t, o) || (blocking && occupied(state, keyOf(o)))) continue;
      if (!within(actor, o, range) || !sightToSquare(t, actor, o, 0)) continue;
      for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
        const run: Cell[] = [o];
        for (let i = 1; i < length; i++) {
          const prev = run[run.length - 1];
          const next = { x: prev.x + dx, y: prev.y + dy };
          if (isSolid(t, next) || stepBlocked(t, prev, next) || (blocking && occupied(state, keyOf(next)))) break;
          run.push(next);
        }
        runs.push(run);
      }
    }
  }
  return runs;
}

interface Placement { cells: Cell[]; origin: Cell; score: number; caught: Combatant[]; why: string }

/** Score one placement of `p`'s laid effect. */
function scorePlacement(state: EncounterState, t: Terrain, actor: Combatant, p: PowerDef, fx: Effect, cells: Cell[],
  base: { field: Map<string, number>; goals: Cell[] }, deps: WallBrainDeps): Placement {
  const keys = new Set(cells.map(keyOf));
  const inside = Object.values(state.combatants).filter(c => living(c) && footprintCells(c.pos, c.sizeCells).some(f => keys.has(keyOf(f))));
  const enemies = Object.values(state.combatants).filter(c => living(c) && c.side !== actor.side);
  let score = 0;
  const why: string[] = [];
  const caught = inside.filter(c => c.side !== actor.side);
  // The card's own hit on the creatures in it (a wall that attacks — Wall of Thorns).
  if (p.attack) {
    const hit = deps.avgHit(p) * 0.6;
    score += caught.length * hit - inside.filter(c => c.side === actor.side && c.id !== actor.id && p.targets.filter === 'creature').length * hit;
  }
  let hinders = false;
  if (fx.kind === 'zone') {
    const tick = zoneTick(fx.effects);
    for (const c of inside) if (zoneHurts(fx.effects, actor, c)) score += (c.side === actor.side ? -1 : 1) * Math.max(tick, 2);
    hinders = tick > 0 || !!fx.effects.difficult || !!fx.effects.blocksSight;
  } else if (fx.kind === 'conjure') {
    hinders = !!fx.blocks;
  }
  if (caught.length) why.push(`catches ${caught.map(c => c.name).join(', ')}`);
  if (hinders && enemies.length) {
    // A blocking wall closes its squares; a damaging or difficult one is worth half a closed square per enemy who must cross.
    const closed = fx.kind === 'conjure' && fx.blocks === 'all' ? keys : fx.kind === 'conjure' && fx.blocks === 'enemies' ? keys : new Set<string>();
    if (closed.size) {
      const field = distanceField(t, base.goals, closed);
      let gain = 0;
      for (const e of enemies) {
        const d0 = distOf(base.field, e);
        if (!Number.isFinite(d0)) continue;
        const d1 = distOf(field, e);
        gain += Number.isFinite(d1) ? Math.min(8, d1 - d0) : 10;
      }
      if (gain > 0) { score += gain * 1.5; why.push(gain >= 10 ? 'seals the way' : `adds ${gain} squares to the enemies' walk`); }
    } else {
      // Enemies whose way to the creature's side crosses the wall (a square of it lies closer to the goal than they do).
      const crossing = enemies.filter(e => !caught.includes(e) && cells.some(c => (base.field.get(keyOf(c)) ?? Infinity) < distOf(base.field, e) && distOf(base.field, e) - (base.field.get(keyOf(c)) ?? 0) <= 6));
      if (crossing.length) { score += crossing.length * 2; why.push(`stands in ${crossing.length === 1 ? `${crossing[0].name}'s` : `${crossing.length} enemies'`} way`); }
    }
  }
  return { cells, origin: cells[0], score, caught, why: why.join('; ') };
}

/**
 * The candidates for laying each usable wall or zone card of `actor` (an `Attack` or `UsePower` with the placed squares).
 * `need` is the action the card takes (standard or minor).
 */
export function wallCandidates(state: EncounterState, t: Terrain, actor: Combatant, deps: WallBrainDeps): ExtraCandidate[] {
  const out: ExtraCandidate[] = [];
  const enemies = Object.values(state.combatants).filter(c => living(c) && c.side !== actor.side);
  if (!enemies.length) return out;
  const cards = actor.powers.map(p => p.def).filter(p => laysArea(p) && (p.area.kind === 'wall' || (!p.attack && (p.area.kind === 'areaBurst'))) && deps.usable(p));
  if (!cards.length) return out;
  const goals = goalSquares(state, actor);
  const base = { field: distanceField(t, goals, new Set()), goals };
  for (const p of cards) {
    const fx = laid(p)!;
    let best: Placement | null = null;
    if (p.area.kind === 'wall') {
      const blocking = fx.kind === 'conjure' && !!fx.blocks;
      for (const run of wallRuns(state, t, actor, p.area.length, p.area.within, blocking)) {
        const pl = scorePlacement(state, t, actor, p, fx, run, base, deps);
        if (!best || pl.score > best.score + 1e-9) best = pl;
      }
    } else if (p.area.kind === 'areaBurst') {
      for (const e of enemies) {
        const origin = { x: e.pos.x, y: e.pos.y };
        if (!within(actor, origin, p.area.within) || !sightToSquare(t, actor, origin, 0)) continue;
        const pl = scorePlacement(state, t, actor, p, fx, areaBurstCells(t, origin, p.area.size), base, deps);
        pl.origin = origin;
        if (!best || pl.score > best.score + 1e-9) best = pl;
      }
    }
    if (!best) continue;
    const cost = deps.usageValue(p.usage.kind);
    // Worth the card it spends, and worth something on its own.
    if (best.score < 4 || best.score <= cost * 0.5) continue;
    const counted = p.targets.count !== 'each' && p.targets.filter !== 'self';
    const pick = p.attack && counted && best.caught.length ? [best.caught[0].id] : null;
    const command: Command = {
      type: p.kind === 'attack' ? 'Attack' : 'UsePower', actorId: actor.id, powerId: p.id,
      origin: best.origin, cells: best.cells.map(c => ({ x: c.x, y: c.y })),
      ...(pick ? { targetIds: pick } : {}),
    } as Command;
    out.push({ command, score: cost + best.score, rationale: `lays ${p.name}${best.why ? ` — ${best.why}` : ''}` });
  }
  return out;
}
