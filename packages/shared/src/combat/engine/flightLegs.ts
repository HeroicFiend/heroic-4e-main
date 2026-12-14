/**
 * 0.8.351 (O-FLIGHT) — a drawn flight with a height per square (`Move.altitudes`): the seat set the height chip partway
 * along its route (VttPage's drawn route keeps the chip's height with each square it taps).
 *
 * RC p.210 (Flying, Moving Up and Down): "While flying, a creature can move straight up, straight down, or diagonally up
 * or down. There is no additional cost for moving up or down." The board counts the vertical like a diagonal: each square
 * along may also climb or dive 1 for nothing; a leg that changes height by more pays the rest on that leg, square for
 * square. The same checks as `planFlightAltitude`: a fly speed, a flight (a shift may go 1 up or down), the ceiling over
 * every square and a levitation's printed limit; a stat block's altitude limit is not a ceiling.
 */
import type { Combatant, MoveMode } from '../types.js';
import type { Ctx } from './ctx.js';
import type { MovePlan } from './movement.js';
import { altitudeOf, flySpeedOf, hoverLimitOf, maxAltitude } from './altitude.js';

/** Stamp each step with its height; returns the squares the climbs add (already added to their steps' cost). */
export function planFlightLegs(ctx: Ctx, mover: Combatant, altitudes: number[], mode: MoveMode, steps: MovePlan['steps'], reasons: string[]): number {
  if (!steps.length) return 0;
  if (altitudes.length !== steps.length) { reasons.push(`a height for each square of the route: ${steps.length} squares, ${altitudes.length} heights`); return 0; }
  const now = altitudeOf(mover);
  const alts = altitudes.map(a => Math.max(0, Math.floor(a)));
  if (alts.every(a => a === now)) return 0;
  if (flySpeedOf(mover) <= 0) { reasons.push(`${mover.name} has no fly speed — only a flight climbs or dives on the way`); return 0; }
  if (mode !== 'fly' && mode !== 'shift') { reasons.push(`a ${mode} keeps to the height it starts at — fly to climb or dive on the way`); return 0; }
  const limit = hoverLimitOf(mover);
  let extra = 0;
  let prev = now;
  for (let i = 0; i < steps.length; i++) {
    const alt = alts[i];
    if (alt > prev) {
      const cap = Math.min(maxAltitude(ctx, mover, steps[i].cell), limit);
      if (alt > cap) {
        reasons.push(`step ${i + 1} to (${steps[i].cell.x},${steps[i].cell.y}): ${mover.name} can rise ${cap === Infinity ? 'no higher' : `${cap} square${cap === 1 ? '' : 's'}`} there at most (asked for ${alt})`);
        return 0;
      }
    }
    const legExtra = Math.max(0, Math.abs(alt - prev) - 1);
    if (legExtra) { steps[i].cost += legExtra; extra += legExtra; }
    prev = alt;
  }
  if (mode === 'shift' && (steps.length !== 1 || extra > 0)) { reasons.push('a shift moves 1 square — along, up or down, not more'); return 0; }
  steps.forEach((s, i) => { s.altitude = alts[i]; });
  return extra;
}
