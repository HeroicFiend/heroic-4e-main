/**
 * 0.8.348 (F-ALT) — what a flying monster does with its height.
 *
 * Until now the brain used a fly speed only to climb into reach of a hero who was up in the air (`climbIntoReach`) and
 * to fly the approach to one. A harpy, a stirge or a dragon fought from the floor like any walker. Two habits now:
 *
 *  - RISE (`riseOutOfReach`): a flier that fights from range (artillery or controller with a ranged or area attack it
 *    can use again) and has spent its standard action climbs, with its move action, to one square above the reach of
 *    the walking enemies that could get to it next turn — so a fighter on the floor cannot swing at it. Never past the
 *    ceiling, a levitation's printed limit or its stat block's altitude limit (it would crash at the end of its turn),
 *    and never when the climb is out of its fly speed or no height under the ceiling is out of reach.
 *  - DIVE (`diveIntoReach`): a flier up in the air with a melee attack and nothing to hit from where it is flies at the
 *    nearest enemy it can reach and comes down on the way — one square down per square along costs nothing (RC p.210)
 *    — ending as high as it can while the enemy is still in its reach, so it swings on its next command.
 *
 * The planner stays the engine's word: every command goes through `legal` before it is returned.
 */
import type { Cell, Combatant, Command, EncounterState, PowerDef } from '../combat/types.js';
import type { Ctx } from '../combat/engine/ctx.js';
import { footprintDistance, keyOf, topOf, heightOf, type Terrain } from '../combat/geometry.js';
import { altitudeLimitOf, altitudeOf, flySpeedOf, hoverLimitOf, maxAltitude, verticalExtraCost } from '../combat/engine/altitude.js';
import { canAct, movementState } from '../combat/conditions.js';
import { byCodePoint } from '../combat/compare.js';
import { reachableSquares, pathFromReach, type BrainStep } from './brain.js';

export interface AltitudeBrainDeps {
  t: Terrain;
  /** The engine accepts the command (and the brain has not ruled it out this turn). */
  legal: (cmd: Command) => boolean;
  /** The reach a melee power swings at for this actor. */
  meleeReach: (p: PowerDef) => number;
  /** The power can be used for the standard action now. */
  usable: (p: PowerDef) => boolean;
}

/** The ceilings read the battlefield only; the brain has a state, not a Ctx. */
function stateCtx(state: EncounterState): Ctx {
  return { s: state } as unknown as Ctx;
}

function groundAt(state: EncounterState, cell: Cell, actor: Combatant): number {
  return cell.x === actor.pos.x && cell.y === actor.pos.y ? (actor.pos.elev ?? 0) : (state.battlefield.elevation?.[keyOf(cell)] ?? 0);
}

/** A walking enemy's reach, up: the altitude (over `ground`) at which a creature is one square beyond it. */
function outOfReachAltitude(e: Combatant, ground: number): number {
  return topOf(e) + Math.max(1, e.reach) + 1 - ground;
}

/** RANGED and AREA attacks it can use again from up there (at-will, or a recharge/encounter power not yet spent). */
function fightsFromRange(actor: Combatant): boolean {
  return actor.powers.some(p => !p.expended && p.def.kind === 'attack' && !!p.def.attack
    && (p.def.area.kind === 'ranged' || p.def.area.kind === 'areaBurst' || p.def.area.kind === 'wall'));
}

export function riseOutOfReach(state: EncounterState, actor: Combatant, enemies: Combatant[], deps: AltitudeBrainDeps): BrainStep | null {
  const fly = flySpeedOf(actor);
  if (fly <= 0 || actor.actions.move <= 0 || actor.actions.standard > 0) return null;
  if (actor.role !== 'artillery' && actor.role !== 'controller') return null;
  if (!fightsFromRange(actor)) return null;
  const now = altitudeOf(actor);
  const ground = actor.pos.elev ?? 0;
  // The walkers that could close and swing next turn: no fly speed of their own, within a move and a reach.
  const threats = enemies.filter(e => canAct(e) && flySpeedOf(e) <= 0
    && footprintDistance(actor.pos, actor.sizeCells, e.pos, e.sizeCells) <= e.speed + Math.max(1, e.reach) + 1);
  if (!threats.length) return null;
  const need = Math.max(...threats.map(e => outOfReachAltitude(e, ground)));
  if (need <= now) return null;
  const cap = Math.min(maxAltitude(stateCtx(state), actor), hoverLimitOf(actor), altitudeLimitOf(actor));
  if (need > cap || need - now > fly) return null;
  const cmd: Command = { type: 'ChangeAltitude', actorId: actor.id, altitude: need };
  return deps.legal(cmd) ? { command: cmd, rationale: `${actor.name} rises out of reach (↑${need})` } : null;
}

export function diveIntoReach(state: EncounterState, actor: Combatant, enemies: Combatant[], deps: AltitudeBrainDeps): BrainStep | null {
  const now = altitudeOf(actor);
  const fly = flySpeedOf(actor);
  if (now <= 0 || fly <= 0 || actor.actions.move <= 0 || actor.actions.standard <= 0) return null;
  const melee = actor.powers.map(p => p.def).filter(p => p.kind === 'attack' && !!p.attack && p.area.kind === 'melee' && deps.usable(p));
  if (!melee.length) return null;
  const ms = movementState(actor);
  if (!ms.canMove) return null;
  const budget = ms.speedCap != null ? Math.min(fly, ms.speedCap) : fly;
  const reach = reachableSquares(state, deps.t, actor, budget, { flying: true });
  let best: { cell: Cell; alt: number; total: number; enemy: Combatant } | null = null;
  const targets = enemies.filter(e => !e.status.dead && !e.status.removed).sort((a, b) => byCodePoint(a.id, b.id));
  for (const e of targets) {
    for (const p of melee) {
      const r = deps.meleeReach(p);
      for (const entry of reach.values()) {
        if (!entry.endOk || entry.cost === 0) continue;
        const d = footprintDistance(entry.cell, actor.sizeCells, e.pos, e.sizeCells);
        if (d < 1 || d > r) continue;
        const ground = groundAt(state, entry.cell, actor);
        // As high as it can stay while the enemy is still in its reach (never higher than it is now).
        const alt = Math.max(0, Math.min(now, topOf(e) + r - ground));
        const low = ground + alt;
        const gap = Math.max(0, heightOf(e) - (low + Math.max(1, actor.sizeCells) - 1), low - topOf(e));
        if (gap > r) continue;
        const steps = pathFromReach(reach, entry.cell).length;
        const total = entry.cost + verticalExtraCost(steps, now, alt);
        if (total > budget) continue;
        if (!best || total < best.total) best = { cell: entry.cell, alt, total, enemy: e };
      }
    }
  }
  if (!best) return null;
  const cmd: Command = { type: 'Move', actorId: actor.id, path: pathFromReach(reach, best.cell), mode: 'fly', altitude: best.alt };
  return deps.legal(cmd) ? { command: cmd, rationale: `${actor.name} dives at ${best.enemy.name}${best.alt > 0 ? ` (to ↑${best.alt})` : ''}` } : null;
}
