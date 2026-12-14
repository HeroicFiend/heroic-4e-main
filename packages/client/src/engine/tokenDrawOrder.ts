/**
 * 0.8.369 (QkxNlS1V, "Overlapping Tokens Should Respect Altitude"): the order the token layer draws tokens in, one
 * comparator for every table (campaign table, delve, map editor).
 *
 * Before this the layer drew tokens in the order of the table's token list (roughly the order they were placed), so a
 * creature flying over another could be drawn under it, and a Medium creature in a Large one's space could vanish under
 * it. Now, back to front:
 *   1. lower before higher: a token's height is the ground under it plus how far up it is in the air (`tokenHeight`,
 *      the same measure reach and distance use), so a flier is drawn over what it flies above and a burrower under it;
 *   2. at the same height, the larger before the smaller (a creature in a bigger one's space stays in sight);
 *   3. at the same height and size, the fallen (a creature that is not a hero, at 0 hit points) before the living;
 *   4. otherwise the list's own order (later on top), so nothing else moves.
 * A token being dragged is not lifted: the layer redraws on every square of a drag, and the order above holds throughout.
 */
import { tokenHeight, type TokenSpaceLike } from '../utils/tokenHeight.js';
import { CREATURE_SIZE_CELLS, type CreatureSize } from './types.js';

export interface DrawOrderToken extends TokenSpaceLike {
  id: string;
  isPlayerControlled?: boolean;
  maxHp?: number | null;
  currentHp?: number | null;
}

/** A token's height for drawing; a value that is not a number counts as the ground. */
export function drawHeight(t: DrawOrderToken): number {
  const h = tokenHeight(t);
  return Number.isFinite(h) ? h : 0;
}

/** Squares on a side; an unknown size counts as one. */
function sideOf(t: DrawOrderToken): number {
  return CREATURE_SIZE_CELLS[(t.size ?? 'medium') as CreatureSize] ?? 1;
}

/** A creature that is not a hero, at 0 hit points (the same test the stack and the press use for a corpse). */
export function isFallen(t: DrawOrderToken): boolean {
  return !t.isPlayerControlled && !!t.maxHp && t.currentHp != null && t.currentHp <= 0;
}

/** Negative when `a` is drawn before (under) `b`. Ties (0) keep the list's order. */
export function compareTokenDraw(a: DrawOrderToken, b: DrawOrderToken): number {
  return (drawHeight(a) - drawHeight(b))
    || (sideOf(b) - sideOf(a))
    || (Number(isFallen(b)) - Number(isFallen(a)));
}

/** The tokens back to front: the list sorted by `compareTokenDraw`, ties in list order. A new array. */
export function tokenDrawOrder<T extends DrawOrderToken>(tokens: readonly T[]): T[] {
  return tokens
    .map((token, index) => ({ token, index }))
    .sort((x, y) => compareTokenDraw(x.token, y.token) || x.index - y.index)
    .map(e => e.token);
}
