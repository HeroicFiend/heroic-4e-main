/**
 * Portrait framing (tracker BrcMoFC2vhvJuqhNZXtn): the player drags and zooms an uploaded
 * image inside a square frame, and the framed square is rendered to a canvas and uploaded as the portrait.
 * Every place a portrait shows (map token, party panel, status strip, sheet card, token PNG) is square or
 * round, so a square image needs no frame logic anywhere else — the map token used to stretch a
 * non-square portrait to its square footprint.
 *
 * Coordinates: the frame is a square of side 1. The image is drawn at `zoom` times the size that just
 * covers the frame with its short side; (cx, cy) is the image point, as a fraction of the image's width
 * and height, that sits at the centre of the frame.
 */

export interface PortraitFrame {
  /** Image point at the frame's centre, as a fraction of the image width (0 = left edge). */
  cx: number;
  /** Image point at the frame's centre, as a fraction of the image height (0 = top edge). */
  cy: number;
  /** 1 = the image's short side just fills the frame; above 1 zooms in; below 1 (down to minZoom) the
   *  whole image fits inside the frame with transparent space around it (tall full-body art). */
  zoom: number;
}

/** Largest zoom offered: five times the cover size. */
export const MAX_ZOOM = 5;
/** Output square side in pixels: the framed source pixels, kept between these bounds. */
export const OUTPUT_MIN = 128;
export const OUTPUT_MAX = 1024;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Zoom at which the whole image fits the frame (its long side spans the frame). */
export function minZoom(w: number, h: number): number {
  return Math.min(w, h) / Math.max(w, h);
}

/** The image's drawn width and height, as fractions of the frame side. */
function spans(zoom: number, w: number, h: number): { fw: number; fh: number } {
  const short = Math.min(w, h);
  return { fw: (w * zoom) / short, fh: (h * zoom) / short };
}

/** Allowed centre range on one axis. An image wider than the frame must keep covering it (no empty
 *  edge); an image narrower than the frame must stay inside it. */
function axisRange(span: number): { lo: number; hi: number } {
  const half = 0.5 / span;
  return { lo: Math.min(half, 1 - half), hi: Math.max(half, 1 - half) };
}

/** Keep a frame legal for an image of w×h pixels (zoom bounds, then the centre ranges). */
export function clampFrame(f: PortraitFrame, w: number, h: number): PortraitFrame {
  const zoom = clamp(Number.isFinite(f.zoom) ? f.zoom : 1, minZoom(w, h), MAX_ZOOM);
  const { fw, fh } = spans(zoom, w, h);
  const rx = axisRange(fw);
  const ry = axisRange(fh);
  return {
    cx: clamp(Number.isFinite(f.cx) ? f.cx : 0.5, rx.lo, rx.hi),
    cy: clamp(Number.isFinite(f.cy) ? f.cy : 0.5, ry.lo, ry.hi),
    zoom,
  };
}

/** The frame a fresh image opens with: the frame covered, centred — except a tall image starts at its
 *  top, where a character's face usually is. */
export function defaultFrame(w: number, h: number): PortraitFrame {
  const f: PortraitFrame = { cx: 0.5, cy: 0.5, zoom: 1 };
  if (h > w) f.cy = axisRange(spans(1, w, h).fh).lo;
  return clampFrame(f, w, h);
}

/** Move the image by (dx, dy), given as fractions of the frame side (a drag of the pointer). The image
 *  follows the pointer, so the centre point moves the other way. */
export function panFrame(f: PortraitFrame, dx: number, dy: number, w: number, h: number): PortraitFrame {
  const { fw, fh } = spans(f.zoom, w, h);
  return clampFrame({ cx: f.cx - dx / fw, cy: f.cy - dy / fh, zoom: f.zoom }, w, h);
}

/** Zoom about the frame's centre. */
export function zoomFrame(f: PortraitFrame, zoom: number, w: number, h: number): PortraitFrame {
  return clampFrame({ cx: f.cx, cy: f.cy, zoom }, w, h);
}

/** Where the whole image is drawn, in fractions of the frame side: CSS percentages for a preview of any
 *  size, and canvas pixels once multiplied by the output side. */
export function imageBox(f: PortraitFrame, w: number, h: number): { left: number; top: number; width: number; height: number } {
  const { fw, fh } = spans(f.zoom, w, h);
  return { left: 0.5 - f.cx * fw, top: 0.5 - f.cy * fh, width: fw, height: fh };
}

/** The framed square in source pixels (it can reach past the image when zoomed out below cover). */
export function cropRect(f: PortraitFrame, w: number, h: number): { x: number; y: number; side: number } {
  const side = Math.min(w, h) / f.zoom;
  return { x: f.cx * w - side / 2, y: f.cy * h - side / 2, side };
}

/** Output side in pixels: as many as the framed source holds, never above OUTPUT_MAX, never below
 *  OUTPUT_MIN. */
export function outputSize(f: PortraitFrame, w: number, h: number): number {
  return Math.round(clamp(cropRect(f, w, h).side, OUTPUT_MIN, OUTPUT_MAX));
}

/** Slider position (0..1) for a zoom, on a log scale so each step zooms by the same ratio. */
export function zoomToSlider(zoom: number, min: number): number {
  if (min >= MAX_ZOOM) return 0;
  return clamp(Math.log(zoom / min) / Math.log(MAX_ZOOM / min), 0, 1);
}

export function sliderToZoom(t: number, min: number): number {
  return min * Math.pow(MAX_ZOOM / min, clamp(t, 0, 1));
}

/** Four decimals: plenty for a frame, and tidy on the character document. */
export function roundFrame(f: PortraitFrame): PortraitFrame {
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  return { cx: r(f.cx), cy: r(f.cy), zoom: r(f.zoom) };
}

/** A stored frame read back from the character document, or null when it isn't one. */
export function parseFrame(raw: unknown): PortraitFrame | null {
  if (!raw || typeof raw !== 'object') return null;
  const { cx, cy, zoom } = raw as Record<string, unknown>;
  if (typeof cx !== 'number' || typeof cy !== 'number' || typeof zoom !== 'number') return null;
  if (![cx, cy, zoom].every(Number.isFinite) || zoom <= 0 || zoom > MAX_ZOOM) return null;
  return { cx, cy, zoom };
}

/** Render the framed square of a loaded image to an image Blob (WebP where the browser encodes it,
 *  PNG otherwise — both keep the transparent space of a zoomed-out frame). */
export async function renderFramedPortrait(img: HTMLImageElement, frame: PortraitFrame): Promise<Blob> {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) throw new Error('image has no size');
  const f = clampFrame(frame, w, h);
  const side = outputSize(f, w, h);
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const box = imageBox(f, w, h);
  ctx.drawImage(img, box.left * side, box.top * side, box.width * side, box.height * side);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.92));
  if (!blob) throw new Error('portrait render failed');
  return blob;
}
