/**
 * 0.8.353 (lane T-WALLS2 — T-WALLS's "heavily obscured is read as partial concealment"): the HEAVILY OBSCURED tier of the
 * obscured squares (RC p.220, PHB p.281 — heavy fog, thick smoke, the azer's Ember Wall, a Wall of Fire's flames).
 *
 *   lightly obscured  → partial concealment (unchanged: `ZoneEffects.concealment`);
 *   heavily obscured  → a creature in it has TOTAL concealment from a viewer that is not adjacent to it, and partial
 *                       concealment from one that is (`ZoneEffects.heavyObscured`, this file);
 *   totally obscured  → total concealment, sight blocked (unchanged: `ZoneEffects.totalConcealment`).
 *
 * It sits beside the light layer (lightVision1106.ts, O-ITEMS2) rather than inside it on purpose: a dark square is pierced
 * by darkvision, smoke and fog are not — "heavily obscured" obscures every viewer whatever its vision. Blindsight and
 * tremorsense perceive through it (the caller passes `senses.obscured`, as for every obscurement). A zone that exempts its
 * maker (`exceptOwner`) does not obscure for the maker; a zone with a height (`Zone.band`) obscures only the creatures in
 * its levels. Judged per square of the subject's space: the best square for the viewer counts (a Large creature with one
 * square out of the smoke is seen there).
 *
 * Read by the attack roll (`computeAttack`: −5 or −2 for melee and ranged attacks, the worse of this and every other
 * concealment). Before 0.8.353 the grammar read "heavily obscured" as `concealment` (−2 from everyone).
 */
import type { Combatant, Zone } from './types.js';
import { footprintCells, inVerticalBand, keyOf } from './geometry.js';

export type ObscuredConcealment = 'none' | 'partial' | 'total';

/** Squares between a viewer's space and one square. */
function gapTo(viewer: Pick<Combatant, 'pos' | 'sizeCells'>, x: number, y: number): number {
  let best = Infinity;
  for (const f of footprintCells(viewer.pos, viewer.sizeCells)) best = Math.min(best, Math.max(Math.abs(f.x - x), Math.abs(f.y - y)));
  return best;
}

/**
 * The concealment heavily obscured squares give `subject` against `viewer` (none when no square of the subject's space is
 * heavily obscured for that viewer).
 */
export function heavyObscuredConcealment(zones: readonly Pick<Zone, 'cells' | 'effects' | 'ownerId' | 'band'>[], viewer: Pick<Combatant, 'id' | 'pos' | 'sizeCells'>,
  subject: Pick<Combatant, 'pos' | 'sizeCells' | 'altitude'>): ObscuredConcealment {
  const heavy = zones.filter(z => z.effects.heavyObscured && !(z.effects.exceptOwner && z.ownerId === viewer.id)
    && (!z.band || inVerticalBand(subject as never, z.band.low, z.band.high)));
  if (!heavy.length) return 'none';
  const obscured = new Set<string>();
  for (const z of heavy) for (const k of z.cells) obscured.add(k);
  let worstForViewer: ObscuredConcealment = 'total';
  for (const f of footprintCells(subject.pos, subject.sizeCells)) {
    if (!obscured.has(keyOf(f))) return 'none';
    const here: ObscuredConcealment = gapTo(viewer, f.x, f.y) <= 1 ? 'partial' : 'total';
    if (here === 'partial') worstForViewer = 'partial';
  }
  return worstForViewer;
}
