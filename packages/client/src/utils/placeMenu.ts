/**
 * 0.8.354 (tracker xjItNLBcNLYw8eiZ62VC): where a pop-up menu opened at a pointer goes so that all of it is
 * on screen. It opens at the pointer (down and to the right) when it fits; otherwise it is SLID back just far enough —
 * never flipped by its whole size, which put a tall menu's first rows off the top of the window. A menu larger than the
 * window is pinned to the margin (the component scrolls it). Pure — tests/unit/r354-place-menu.test.ts.
 */
export function placeMenu(
  x: number, y: number,
  width: number, height: number,
  viewportWidth: number, viewportHeight: number,
  margin = 8,
): { left: number; top: number } {
  const fit = (at: number, size: number, limit: number): number => {
    const max = limit - size - margin;
    return Math.round(Math.max(margin, Math.min(at, max)));
  };
  return { left: fit(x, width, viewportWidth), top: fit(y, height, viewportHeight) };
}
