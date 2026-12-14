/**
 * 0.8.366 lane F2 (the verifier's item 6, a player seat at 1280 × 800): the "Your hero" card opened over the map on top of
 * the player's own token, and a drag meant for the token selected the card's text instead. When the card covers the
 * token, the map moves so the token stands in the open part of the map beside the card. Pure: screen rectangles in,
 * the screen distance the token must move out (null = it is not covered).
 */
export interface Box { left: number; top: number; right: number; bottom: number }

const overlaps = (a: Box, b: Box, pad: number): boolean =>
  a.left < b.right + pad && b.left < a.right + pad && a.top < b.bottom + pad && b.top < a.bottom + pad;

export function moveOutFromUnderCard(card: Box, token: Box, map: Box, pad = 12): { dx: number; dy: number } | null {
  if (!overlaps(card, token, pad)) return null;
  const tw = token.right - token.left;
  const th = token.bottom - token.top;
  const cx = (token.left + token.right) / 2;
  const cy = (token.top + token.bottom) / 2;
  const clamp = (v: number, lo: number, hi: number): number => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  // The open strips of the map beside the card, widest first; the token goes to the middle of one it fits in.
  const strips = [
    { w: card.left - map.left, x: (map.left + card.left) / 2, y: clamp(cy, map.top + th, map.bottom - th), dir: 'x' as const },
    { w: map.right - card.right, x: (card.right + map.right) / 2, y: clamp(cy, map.top + th, map.bottom - th), dir: 'x' as const },
    { w: card.top - map.top, x: clamp(cx, map.left + tw, map.right - tw), y: (map.top + card.top) / 2, dir: 'y' as const },
    { w: map.bottom - card.bottom, x: clamp(cx, map.left + tw, map.right - tw), y: (card.bottom + map.bottom) / 2, dir: 'y' as const },
  ].filter(s => s.w >= (s.dir === 'x' ? tw : th) + 2 * pad).sort((a, b) => b.w - a.w);
  const best = strips[0];
  if (!best) return null;
  return { dx: Math.round(best.x - cx), dy: Math.round(best.y - cy) };
}
