/**
 * 0.8.351 (T-TOUCH, 85114FjKwyEp3VtD4ouQ): the part of the map a player can actually see and touch.
 *
 * On a phone the run screen lays its cards over the canvas: the room card at the top ("Your turn", the foes, End my
 * turn), and at the bottom the move window's banner, the "Not automated" panel, the attack result and the hero strip.
 * In a rebuild of the reporter's dungeon on a Pixel-sized screen the open strip of map between them was two or three squares tall.
 * Center put the hero in the middle of the CANVAS, so every foe more than a couple of squares away sat under the room
 * card (a finger on it touched the card, never the token), and the toolbar's "−" zoomed about the map's top-left corner,
 * which carried the hero and the foes further under the cards. Nothing hid the tokens; they were drawn behind the page.
 *
 * Pure rules here (tested in tests/unit/t-touch-1105.test.ts); VttPage samples the page and the engine moves the camera.
 */

export interface OpenBand { top: number; bottom: number }
export interface ScreenRect { x: number; y: number; w: number; h: number }

/**
 * The tallest run of open rows. `rows[i]` says whether the row at `top0 + i * step` (canvas pixels) shows the map.
 * Null when no run is at least `minHeight` tall (the caller then falls back to the whole canvas).
 */
export function largestOpenBand(rows: readonly boolean[], step: number, top0 = 0, minHeight = 0): OpenBand | null {
  let best: OpenBand | null = null;
  let start = -1;
  for (let i = 0; i <= rows.length; i++) {
    const open = i < rows.length && rows[i];
    if (open && start < 0) start = i;
    if (!open && start >= 0) {
      const band = { top: top0 + start * step, bottom: top0 + i * step };
      if (!best || band.bottom - band.top > best.bottom - best.top) best = band;
      start = -1;
    }
  }
  if (!best || best.bottom - best.top < minHeight) return null;
  return best;
}

/** A row shows the map when most of its sample points reach the canvas (one side panel does not close a row). */
export function rowIsOpen(hits: readonly boolean[]): boolean {
  if (!hits.length) return false;
  return hits.filter(Boolean).length * 2 > hits.length;
}

export interface FrameCell { x: number; y: number; size?: number }
export interface FrameOpts {
  /** The hero: always in the frame, and the centre when the others do not fit. */
  hero: FrameCell;
  /** Creatures the party sees (the foes of the fight): framed with the hero when they fit at `minScale` or more. */
  others: readonly FrameCell[];
  cellSize: number;
  /** The open rectangle, in canvas pixels. */
  rect: ScreenRect;
  /** The camera's scale now. Center never zooms IN past it, and never below `readable` to start with. */
  scale: number;
  /** The smallest scale Center will zoom out to so the foes fit (smaller and a token is a speck). */
  minScale: number;
  /** The scale a hero alone is shown at, at least (the run's start beat: 0.9). */
  readable: number;
  maxScale: number;
  /** Margin inside the rectangle, in canvas pixels. */
  pad?: number;
}
/** The camera: its scale and its position (`screen = world * scale + position`). */
export interface Camera { scale: number; x: number; y: number }

/**
 * Where Center puts the camera: the hero and every foe in sight inside the open rectangle when they fit at a usable
 * scale, otherwise the hero at the rectangle's centre at a readable scale.
 */
export function frameInRect(o: FrameOpts): Camera {
  const pad = o.pad ?? 8;
  const w = Math.max(1, o.rect.w - 2 * pad);
  const h = Math.max(1, o.rect.h - 2 * pad);
  const cs = o.cellSize;
  const clamp = (s: number) => Math.min(o.maxScale, Math.max(0.05, s));
  const box = (cells: readonly FrameCell[]) => {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const c of cells) {
      const n = Math.max(1, c.size ?? 1);
      x1 = Math.min(x1, c.x * cs); y1 = Math.min(y1, c.y * cs);
      x2 = Math.max(x2, (c.x + n) * cs); y2 = Math.max(y2, (c.y + n) * cs);
    }
    return { x1, y1, x2, y2 };
  };
  const place = (scale: number, b: { x1: number; y1: number; x2: number; y2: number }): Camera => {
    const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
    return { scale, x: o.rect.x + o.rect.w / 2 - cx * scale, y: o.rect.y + o.rect.h / 2 - cy * scale };
  };
  const start = clamp(Math.max(o.scale, o.readable));
  if (o.others.length) {
    const all = box([o.hero, ...o.others]);
    const fit = Math.min(w / (all.x2 - all.x1), h / (all.y2 - all.y1));
    const scale = clamp(Math.min(start, fit));
    if (scale >= o.minScale) return place(scale, all);
  }
  return place(start, box([o.hero]));
}

/** Zoom about a screen point: the world point under it stays under it. */
export function zoomAbout(cam: Camera, at: { x: number; y: number }, scale: number): Camera {
  const wx = (at.x - cam.x) / cam.scale;
  const wy = (at.y - cam.y) / cam.scale;
  return { scale, x: at.x - wx * scale, y: at.y - wy * scale };
}
