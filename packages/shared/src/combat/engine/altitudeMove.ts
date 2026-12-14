/**
 * 0.8.348 (F-ALT) — a flight that climbs or dives on the way (`Move.altitude`).
 *
 * RC p.210 (Flying, Moving Up and Down): "While flying, a creature can move straight up, straight down, or diagonally up
 * or down. There is no additional cost for moving up or down." The board counts the vertical like a diagonal: a flight
 * of N squares along the floor may also climb or dive up to N squares for nothing, one per square (`altitudeSteps`), and
 * only the climb left over is paid square for square on the last step (`verticalExtraCost`). Straight up or down with no
 * square along the floor is still the `ChangeAltitude` command.
 *
 * Kept out of movement.ts so the step loop only reads `step.altitude`; the plan is checked here: a fly speed, a flight
 * (or a one-square shift while flying), the ceiling over every square of the way, a levitation's printed limit. A stat
 * block's altitude limit is NOT a ceiling (the creature may fly higher and crashes at the end of its turn — altitude.ts).
 */
import type { Combatant, MoveMode } from '../types.js';
import type { Ctx } from './ctx.js';
import type { MovePlan } from './movement.js';
import { altitudeOf, altitudeSteps, flySpeedOf, hoverLimitOf, maxAltitude, stepAltitude, verticalExtraCost } from './altitude.js';

/**
 * Check the flight's height against the rules and stamp each step with the altitude it reaches. Returns the squares the
 * climb adds to the move's cost (already added to the last step's cost); pushes the reasons it is refused.
 */
export function planFlightAltitude(ctx: Ctx, mover: Combatant, want: number, mode: MoveMode, steps: MovePlan['steps'], reasons: string[]): number {
  if (!steps.length) return 0;
  const now = altitudeOf(mover);
  const target = Math.max(0, Math.floor(want));
  if (target === now) return 0;
  if (flySpeedOf(mover) <= 0) { reasons.push(`${mover.name} has no fly speed — only a flight climbs or dives on the way`); return 0; }
  if (mode !== 'fly' && mode !== 'shift') { reasons.push(`a ${mode} keeps to the height it starts at — fly to climb or dive on the way`); return 0; }
  const extra = verticalExtraCost(steps.length, now, target);
  if (mode === 'shift' && (steps.length !== 1 || extra > 0)) { reasons.push('a shift moves 1 square — along, up or down, not more'); return 0; }
  const alts = altitudeSteps(now, target, steps.length);
  const limit = hoverLimitOf(mover);
  for (let i = 0; i < steps.length; i++) {
    const alt = alts[i];
    // Coming down is never capped; going up stops under the ceiling of every square on the way, and at a levitation's limit.
    if (alt > now || alt > (i ? alts[i - 1] : now)) {
      const cap = Math.min(maxAltitude(ctx, mover, steps[i].cell), limit);
      if (alt > cap) {
        reasons.push(`step ${i + 1} to (${steps[i].cell.x},${steps[i].cell.y}): ${mover.name} can rise ${cap === Infinity ? 'no higher' : `${cap} square${cap === 1 ? '' : 's'}`} there at most (asked for ${alt})`);
        return 0;
      }
    }
  }
  steps.forEach((s, i) => { s.altitude = alts[i]; });
  if (extra > 0) steps[steps.length - 1].cost += extra;
  return extra;
}

/** One square of a flight reached its height (the step loop calls it after the position changed). */
export function flightLanded(mover: Combatant, altitude: number): void {
  stepAltitude(mover, altitude);
}
