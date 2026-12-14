/**
 * 0.8.353 (T-TARGET — 3Nz2LHGDRanB1AD3kLCs, Split the Tree): the engine's side of the counted-pick rules.
 *
 * - `mutualTargetsProblem`: the card's "within N squares of each other" / "adjacent to each other" / "adjacent to at
 *   least one other target" rule on the whole pick (`TargetSpec.mutual`), measured the way range is (footprints, height).
 * - `sharedAttackRoll`: "Make two attack rolls, take the higher result, and apply it to both targets" — the dice are rolled
 *   once for the use and the kept die serves every target (`attack.rolls.shared`); a per-target card rolls its own.
 */
import type { Combatant, PowerDef } from '../types.js';
import { mutualPickProblem } from '../readers/targetCount-1106.js';

export function mutualTargetsProblem(power: PowerDef, targets: readonly Combatant[]): string | null {
  const m = power.targets.mutual;
  if (!m || targets.length < 2) return null;
  return mutualPickProblem(
    targets.map(c => ({ id: c.id, name: c.name, pos: c.pos, sizeCells: c.sizeCells, altitude: c.altitude })),
    m, power.name,
  );
}

/** The d20s an attack line's "two attack rolls" asks for, and which to keep. `rollDie` is the engine's own die (the
 *  rng log records each). Returns the kept natural and every die rolled (for the log). */
export function rollKept(dice: number, keep: 'higher' | 'lower', rollDie: () => number): { natural: number; dice: number[] } {
  const all: number[] = [];
  for (let i = 0; i < Math.max(1, dice); i++) all.push(rollDie());
  return { natural: keep === 'lower' ? Math.min(...all) : Math.max(...all), dice: all };
}
