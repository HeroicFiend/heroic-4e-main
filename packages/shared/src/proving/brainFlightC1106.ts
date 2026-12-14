/**
 * 0.8.353 (O-FLIGHT-C) — the flight brain's leftovers from O-FLIGHT / O-FLIGHT-B (OWED-0.8.351-after.md):
 *
 *  - HOVER AND BREATHE, WAITING (`breathSpent`, `holdForBreath`, `descendToBreathe`): a breather (a recharge close blast or
 *    burst — the dragons) whose breath is spent stays out of the walkers' reach until it recharges: it does not dive or fly
 *    down into melee (`holdForBreath`), and after its standard action it climbs all the way out of reach rather than only
 *    to the height its breath still reaches the floor from (brainFlight.ts `riseFromMelee` reads `breathSpent`). When the
 *    breath is back and it hangs too high for the blast to reach the floor (a close blast N reaches N − 1 squares down), it
 *    comes down to that height with its move action first (`descendToBreathe`), so the planner's blast candidates see it.
 *  - A MID-FLIGHT ATTACK WITH AN ENEMY IN REACH (`pickFlyby`): O-FLIGHT-B's flyby at any point was tried only when nobody
 *    was in reach; with someone in reach the bite came at the start. Both plans are made now and the one aimed at the
 *    weaker enemy is used (the start of the flight on a tie — the same target, less to go wrong).
 *
 * The first legs of any legal length (a route through an aerial zone costs more than its floor distance) are planned in
 * brainFlightB1105.ts `flybyAnyPoint`, with `AttackOptions.flight.attackLegSquares` for the engine.
 *
 * Every command goes through the engine (`legal`) before it is returned.
 */
import type { Combatant, Command, EncounterState } from '../combat/types.js';
import { altitudeOf, flySpeedOf } from '../combat/engine/altitude.js';
import { footprintDistance, topOf } from '../combat/geometry.js';
import type { BrainStep } from './brain.js';
import type { AltitudeBrainDeps } from './brainAltitude.js';
import { beyondReach, capAt } from './brainFlight.js';

/** The breath (a recharge close blast / burst attack) is spent and waits on its recharge roll. Its size, or 0. */
export function breathSpent(actor: Combatant): number {
  let size = 0;
  let ready = false;
  for (const p of actor.powers) {
    const d = p.def;
    if (d.kind !== 'attack' || !d.attack || d.usage.kind !== 'recharge') continue;
    if (d.area.kind !== 'closeBlast' && d.area.kind !== 'closeBurst') continue;
    if (p.expended) size = Math.max(size, d.area.size);
    else ready = true;
  }
  return ready ? 0 : size;
}

/** Up in the air, out of reach of every walker that is still up (no fly speed of its own), its breath spent: it waits. */
export function holdForBreath(actor: Combatant, enemies: Combatant[]): boolean {
  if (flySpeedOf(actor) <= 0 || altitudeOf(actor) <= 0 || !breathSpent(actor)) return false;
  const ground = actor.pos.elev ?? 0;
  const walkers = enemies.filter(e => !e.status.dead && !e.status.removed && flySpeedOf(e) <= 0);
  if (!walkers.length) return false;
  return walkers.every(e => altitudeOf(actor) >= beyondReach(e, ground));
}

/** The breath is back and the breather hangs too high for it to reach the floor: down to blast size − 1 (move action). */
export function descendToBreathe(state: EncounterState, actor: Combatant, enemies: Combatant[], deps: AltitudeBrainDeps): BrainStep | null {
  if (flySpeedOf(actor) <= 0 || actor.actions.move <= 0 || actor.actions.standard <= 0) return null;
  const now = altitudeOf(actor);
  if (now <= 0 || breathSpent(actor)) return null;
  let size = 0;
  for (const p of actor.powers) {
    const d = p.def;
    if (p.expended || d.kind !== 'attack' || !d.attack || d.usage.kind !== 'recharge' || !deps.usable(d)) continue;
    if (d.area.kind === 'closeBlast' || d.area.kind === 'closeBurst') size = Math.max(size, d.area.size);
  }
  if (!size) return null;
  const ground = actor.pos.elev ?? 0;
  // The nearest enemy's top must be within the blast's reach below it (N − 1 squares under its own square).
  // Only when an enemy stands within the blast along the floor from here — the move is not spent on a breath with nobody under it.
  const foes = enemies.filter(e => !e.status.dead && !e.status.removed && footprintDistance(actor.pos, actor.sizeCells, e.pos, e.sizeCells) <= size);
  if (!foes.length) return null;
  const lowestTop = Math.min(...foes.map(e => topOf(e)));
  const want = Math.max(0, Math.min(capAt(state, actor, actor.pos), lowestTop + size - 1 - ground));
  if (want >= now) return null;
  const cmd: Command = { type: 'ChangeAltitude', actorId: actor.id, altitude: want };
  return deps.legal(cmd) ? { command: cmd, rationale: `${actor.name} swoops down to breathe (↑${want})` } : null;
}

/** With an enemy in reach: the flyby aimed at the weaker enemy — mid-flight when that one is only reached on the way. */
export function pickFlyby(state: EncounterState, atStart: BrainStep | null, anyPoint: BrainStep | null): BrainStep | null {
  if (!atStart || !anyPoint) return atStart ?? anyPoint;
  const hpOf = (s: BrainStep): number => {
    const id = s.command.type === 'UsePower' ? s.command.targetIds?.[0] : undefined;
    const c = id ? state.combatants[id] : undefined;
    return c ? c.hp : Infinity;
  };
  return hpOf(anyPoint) < hpOf(atStart) ? anyPoint : atStart;
}

