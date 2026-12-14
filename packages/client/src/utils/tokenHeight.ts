/**
 * 0.8.367 (lane C, item 4 of the 0.8.366 "still not right" list — Fly by hand was a log line only): how high a token is
 * at the campaign table, measured the way the engine measures a creature (shared combat/geometry `heightOf`,
 * `verticalGap`, `distanceBetween`), so a fight by hand counts a flier's height where it measures reach, adjacency
 * (opportunity attacks, flanking) and distance.
 *
 * A token's height is the ground under it (`elevation`: a delve's terrain height, or the old by-hand "Set altitude"
 * number, positive up and negative burrowing) plus how far up in the air it is (`altitude`: the engine mirror's number in
 * a fight the table runs, and from 0.8.367 the by-hand Fly's number — one field, one "↑N" badge on the token).
 */
import { footprintDistance, heightOf, verticalGap } from '@heroic4e/shared/combat/geometry.js';
import { CREATURE_SIZE_CELLS, type CreatureSize } from '../engine/types.js';

export interface TokenSpaceLike { x?: number; y?: number; size?: CreatureSize | string; elevation?: number | null; altitude?: number | null }

function space(t: TokenSpaceLike) {
  return {
    pos: { x: t.x ?? 0, y: t.y ?? 0, elev: t.elevation ?? 0 },
    altitude: Math.max(0, t.altitude ?? 0),
    sizeCells: CREATURE_SIZE_CELLS[(t.size ?? 'medium') as CreatureSize] ?? 1,
  };
}

/** The square a token's feet are in, counting the ground and its height in the air. */
export function tokenHeight(t: TokenSpaceLike): number {
  return heightOf(space(t));
}

/** Squares between two tokens' columns, up or down (0 when some level of one is level with the other). */
export function tokenVerticalGap(a: TokenSpaceLike, b: TokenSpaceLike): number {
  return verticalGap(space(a), space(b));
}

/** Squares between two tokens in three dimensions — the larger of the count across the board and the count up (RC). */
export function tokenDistance(a: TokenSpaceLike, b: TokenSpaceLike): number {
  const sa = space(a); const sb = space(b);
  return Math.max(footprintDistance(sa.pos, sa.sizeCells, sb.pos, sb.sizeCells), verticalGap(sa, sb));
}

/** The vertical gap between two footprints given their heights and sizes (the by-hand adjacency test's numbers). */
export function heightGap(aHeight: number, aSize: number, bHeight: number, bSize: number): number {
  return verticalGap({ pos: { elev: aHeight }, sizeCells: aSize }, { pos: { elev: bHeight }, sizeCells: bSize });
}

/** The words the table uses for a token's height in the air ("2 squares up"), or null on the ground. */
export function heightWords(altitude: number | null | undefined): string | null {
  const n = Math.max(0, Math.round(altitude ?? 0));
  return n > 0 ? `${n} square${n === 1 ? '' : 's'} up` : null;
}

/** A by-hand drag that lands a flier: every move but a fly, a teleport, a forced move or a card's granted move. */
export function handMoveLands(mode: string): boolean {
  return mode !== 'fly' && mode !== 'teleport' && mode !== 'forced' && mode !== 'granted';
}

/** What the table says about height, said once in the UI: it shows height and does not enforce flight. */
export const HEIGHT_NOT_ENFORCED = 'The table shows height and counts it in reach and distance; it does not enforce flying, hovering or falling.';
