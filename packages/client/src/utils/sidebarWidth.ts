/**
 * Update 2 (A5): the table's side panel column can be widened. It was a fixed 280 px (clamped narrower on a tablet):
 * a stat block, the log and the chat all wrapped inside it, on screens with a thousand pixels to spare.
 *
 * The width is the user's, kept in their browser. It never takes more than 45% of the window, so the map keeps the
 * larger share, and never goes under 240 px, where a stat block stops being readable. Pure; tests/unit/u2-sidebar-width.test.ts.
 */
export const SIDEBAR_DEFAULT = 280;
export const SIDEBAR_MIN = 240;
export const SIDEBAR_MAX = 640;
export const SIDEBAR_STEP = 24;
export const SIDEBAR_KEY = 'heroic4e_vtt_sidebar_width';

/** The width to draw for a wanted width in a window `viewportWidth` wide. */
export function clampSidebarWidth(wanted: number, viewportWidth: number): number {
  const w = Number.isFinite(wanted) ? wanted : SIDEBAR_DEFAULT;
  const cap = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.floor(viewportWidth * 0.45)));
  return Math.round(Math.max(SIDEBAR_MIN, Math.min(cap, w)));
}

/** The width after a drag of the column's left edge: dragging LEFT (dx negative) widens it. */
export function draggedSidebarWidth(startWidth: number, dx: number, viewportWidth: number): number {
  return clampSidebarWidth(startWidth - dx, viewportWidth);
}

/** A stored value read back: a number in range, or the default. */
export function readSidebarWidth(raw: string | null | undefined): number {
  const n = raw == null ? NaN : Number(raw);
  return Number.isFinite(n) && n >= SIDEBAR_MIN && n <= SIDEBAR_MAX ? Math.round(n) : SIDEBAR_DEFAULT;
}
