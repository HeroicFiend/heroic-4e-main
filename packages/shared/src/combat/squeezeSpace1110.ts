/**
 * 0.8.354 — Nov 10, room 2 round 3 (tracker gHvMLTF6veC4YAFGjcww): "Ardentia should
 * probably not be able to hit the squeezing id fiend here."
 *
 * The Id Fiend (Large) had squeezed along a passage one square wide: its anchor square (36,10) and (37,10) were floor,
 * (36,11) and (37,11) solid rock. Ardentia stood at (38,13) with a reach-2 weapon and made a melee attack on it (#2333):
 * the engine measured to (37,11) — a square of the fiend's full 2×2 space that is inside the rock — two squares away, and
 * allowed it (with cover). From the square the fiend was really in, she was three squares away.
 *
 * RULE (RC p.203, Squeeze; PHB p.292): "When a Large, Huge, or Gargantuan creature squeezes, it moves through or into a
 * space as if it were one size category smaller" — while it squeezes its space IS the smaller one (Large → 1 square,
 * Huge → 2×2, Gargantuan → 3×3), with −5 to attack rolls and combat advantage granted. 0.8.353 (T-ENGINE-MISC) wrote
 * this down as its one known gap: "by the rules a squeezing Large creature fills a single square, but the engine still
 * treats it as its full 2×2 for the map and for reach."
 *
 * THE MODEL NOW. While a creature has the `squeezing` condition its `sizeCells` is its SQUEEZED space and `squeezedFrom`
 * keeps its full size; both are set and unset where the condition is put on and taken off (conditions.ts), so no path
 * can leave them apart. Every reader of `sizeCells` — reach, adjacency, flanking, line of sight and effect, areas, who
 * stands on a square, the map — therefore sees the space the creature is in. Its anchor square (`pos`) is the square the
 * squeezed body stands on, as it always was.
 *
 * WHAT DID NOT CHANGE: how it MOVES. A squeezing creature that walks, runs, shifts, charges, teleports or is pushed is
 * placed with its FULL body, exactly as before (`movingBody`, read by the two placement tests every mover goes through,
 * geometry.ts `checkStep` and `canOccupy`); only a move in 'squeeze' mode, and a walker the generator marked as a
 * squeezer, uses the narrowed body (`narrowBody`, an explicit copy). So the brain's plans, the patrol clock, forced
 * movement and the end of a squeeze (the whole body must fit, and cover no creature: squeezeEnd1106.ts) are as they
 * were. A creature that was already squeezing in a run started before this build has no `squeezedFrom` and keeps its
 * full space until that squeeze ends.
 */

type Sized = { sizeCells: number; squeezedFrom?: number };

/** The creature's full size in squares, squeezing or not. */
export function fullSizeCells(c: Sized): number {
  return c.squeezedFrom ?? c.sizeCells;
}

/** The body a placement test moves: a squeezing creature's FULL body (a copy), anyone else as it is. */
export function movingBody<T extends Sized>(c: T): T {
  return c.squeezedFrom != null && c.squeezedFrom !== c.sizeCells ? { ...c, sizeCells: c.squeezedFrom, squeezedFrom: undefined } : c;
}

/** The body a squeeze is made with: one size narrower than the full body (a copy the placement tests take as given). A
 *  creature one square wide squeezes at its own size. */
export function narrowBody<T extends Sized>(c: T): T {
  const full = fullSizeCells(c);
  if (full <= 1) return c;
  return { ...c, sizeCells: full - 1, squeezedFrom: undefined };
}

/** The squeezing condition went on: the creature's space is one size smaller from here. */
export function enterSqueezedSpace(c: Sized): void {
  if (c.squeezedFrom != null || c.sizeCells <= 1) return;
  c.squeezedFrom = c.sizeCells;
  c.sizeCells -= 1;
}

/** The last squeezing condition came off: the creature's space is its full one again. */
export function leaveSqueezedSpace(c: Sized): void {
  if (c.squeezedFrom == null) return;
  c.sizeCells = c.squeezedFrom;
  delete c.squeezedFrom;
}
