/**
 * 0.8.351 (lane O-GEN; Nov 5 decision 10 — "patrols … chase in sight, search toward the last seen hero") — how an
 * alerted PATROL moves in a fight when it has nothing to attack.
 *
 * The brain's own approach (`nextCommand`'s "close on the nearest enemy") picks the reachable square nearest the enemy
 * as the crow flies, so a monster on the far side of a wall walks into the wall's corner and waits. A patrol hunts by
 * the WAY instead: a distance field over the squares its body fits on, through the doors it can open
 * (`patrolDistanceField`, the same walk it takes on the exploration clock), from
 *   - the nearest hero it can SEE (it chases), else
 *   - the last square it saw (or heard) a hero on (`PatrolState.lastSeen` — it searches there).
 * It then moves to the reachable square lowest on that field (a double move when both actions are free). It stops at
 * a closed door — the brain's door rule opens it on the next command — and, once it stands on the last-seen square
 * with nobody in sight, it leaves the turn to the brain's ordinary rules. Bounded: one field (capped at
 * `PATROL_SEARCH_NODES` squares) per command the brain plans.
 */
import type { Cell, Combatant, Command, EncounterState } from '../combat/types.js';
import { combatantsSee, footprintCells, footprintDistance, type Terrain } from '../combat/geometry.js';
import { patrolDistanceField } from '../combat/engine/patrols.js';
import { movementState, isDazed } from '../combat/conditions.js';
import { byCodePoint } from '../combat/compare.js';
import { reachableSquares, pathFromReach, type BrainStep } from './brain.js';

export interface PatrolBrainDeps {
  t: Terrain;
  /** The engine accepts the command (and the brain has not ruled it out this turn). */
  legal: (cmd: Command) => boolean;
}

/** What an alerted patrol is making for: the hero it sees, else the square it last saw one on. Null when neither. */
export function patrolChaseGoal(t: Terrain, actor: Combatant, enemies: Combatant[]): { cells: Cell[]; label: string; inSight: boolean } | null {
  if (!actor.patrol || actor.side !== 'enemy') return null;
  const seen = enemies.filter(e => e.side === 'party' && combatantsSee(t, actor, e))
    .sort((a, b) => footprintDistance(actor.pos, actor.sizeCells, a.pos, a.sizeCells) - footprintDistance(actor.pos, actor.sizeCells, b.pos, b.sizeCells) || byCodePoint(a.id, b.id))[0];
  if (seen) return { cells: footprintCells(seen.pos, seen.sizeCells), label: seen.name, inSight: true };
  const last = actor.patrol.lastSeen;
  if (!last) return null;
  // Already there, and nobody in sight: the search is over — the brain's ordinary rules take the turn.
  if (footprintCells(actor.pos, actor.sizeCells).some(c => Math.max(Math.abs(c.x - last.x), Math.abs(c.y - last.y)) <= 1)) return null;
  return { cells: [last], label: 'where it last saw the party', inSight: false };
}

export function patrolChaseStep(state: EncounterState, actor: Combatant, enemies: Combatant[], deps: PatrolBrainDeps): BrainStep | null {
  const goal = patrolChaseGoal(deps.t, actor, enemies);
  if (!goal) return null;
  return stepDownField(state, actor, goal, deps);
}

/**
 * 0.8.351 (lane O-GEN): any creature's way to an enemy it knows of when the crow-flies approach is stuck (the brain's
 * fallback after its own closing rules — a wall between the two, a passage round a corner). The same field and move as a
 * patrol's hunt. Found by the sim: a patrol woke its room from the hall, the party fought it there, and its Large
 * roommates and the heroes then stood a wall apart for thirty rounds.
 */
export function wayChaseStep(state: EncounterState, actor: Combatant, enemy: Combatant, deps: PatrolBrainDeps): BrainStep | null {
  return stepDownField(state, actor, { cells: footprintCells(enemy.pos, enemy.sizeCells), label: enemy.name, inSight: false, way: true }, deps);
}

function stepDownField(state: EncounterState, actor: Combatant, goal: { cells: Cell[]; label: string; inSight: boolean; way?: boolean }, deps: PatrolBrainDeps): BrainStep | null {
  const ms = movementState(actor);
  if (!ms.canMove || ms.mustCrawl || actor.actions.move <= 0 || actor.actions.charged) return null;
  const field = patrolDistanceField(state, deps.t, actor.sizeCells, goal.cells);
  const here = field.get(`${actor.pos.x},${actor.pos.y}`);
  if (here == null || here <= 1) return null;
  const speed = ms.speedCap != null ? Math.min(actor.speed, ms.speedCap) : actor.speed;
  const canDouble = actor.actions.standard > 0 && !isDazed(actor);
  const reach = reachableSquares(state, deps.t, actor, canDouble ? speed * 2 : speed);
  let best: { cell: Cell; v: number; cost: number } | null = null;
  for (const e of reach.values()) {
    if (!e.endOk || e.cost === 0) continue;
    const v = field.get(`${e.cell.x},${e.cell.y}`);
    if (v == null || v >= here) continue;
    if (!best || v < best.v || (v === best.v && e.cost < best.cost)) best = { cell: e.cell, v, cost: e.cost };
  }
  if (!best) return null;
  const path = pathFromReach(reach, best.cell);
  if (!path.length) return null;
  const double = best.cost > speed;
  const command: Command = { type: 'Move', actorId: actor.id, path, mode: 'walk', ...(double ? { allowDoubleMove: true } : {}) };
  if (!deps.legal(command)) return null;
  return { command, rationale: `${goal.way ? 'makes its way toward' : goal.inSight ? 'hunts' : 'searches toward'} ${goal.label}${double ? ' at a run' : ''}` };
}
