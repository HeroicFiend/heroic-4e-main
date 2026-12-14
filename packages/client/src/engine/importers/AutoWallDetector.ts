/**
 * Auto-wall detection from map images.
 *
 * Uses edge detection (Sobel filter) on an image to find wall-like structures,
 * then converts the detected edges into WallSegment data.
 *
 * Algorithm:
 * 1. Load image, resize to grid resolution
 * 2. Convert to grayscale
 * 3. Apply Sobel edge detection
 * 4. Threshold to binary (edge / no-edge)
 * 5. Trace connected edge pixels into line segments
 * 6. Simplify lines (Douglas-Peucker) to reduce segment count
 * 7. Snap endpoints to grid intersections
 * 8. Return WallSegment[] for the store
 */

import type { WallSegment } from '../types.js';

export interface AutoWallOptions {
  /** Edge detection sensitivity (0-255). Lower = more edges detected. Default 80. */
  threshold: number;
  /** Grid width in cells */
  gridWidth: number;
  /** Grid height in cells */
  gridHeight: number;
  /** Cell size in pixels */
  cellSize: number;
  /** Minimum wall length in pixels. Walls shorter than this are discarded. Default 20. */
  minLength: number;
  /** Whether to snap wall endpoints to grid intersections. Default true. */
  snapToGrid: boolean;
  /** lane V: where the picture sits on the grid, in cells (the map's background placement — a picture lined up from
   *  one marked square). Absent = stretched over the whole grid. The walls are found in the picture's own frame and
   *  moved to where it sits, so they land on its drawn walls. */
  placement?: { x: number; y: number; w: number; h: number } | null;
}

const DEFAULT_OPTIONS: AutoWallOptions = {
  threshold: 80,
  gridWidth: 30,
  gridHeight: 20,
  cellSize: 64,
  minLength: 20,
  snapToGrid: true,
};

/**
 * Detect walls in an image and return WallSegment[].
 * @param imageUrl - Data URL or regular URL of the map image
 * @param options - Detection parameters
 */
export async function detectWalls(
  imageUrl: string,
  options: Partial<AutoWallOptions> = {},
): Promise<WallSegment[]> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const place = opts.placement ?? null;
  const worldW = Math.max(1, Math.round((place ? place.w : opts.gridWidth) * opts.cellSize));
  const worldH = Math.max(1, Math.round((place ? place.h : opts.gridHeight) * opts.cellSize));
  const shiftX = place ? place.x * opts.cellSize : 0;
  const shiftY = place ? place.y * opts.cellSize : 0;

  // 1. Load image
  const img = await loadImage(imageUrl);

  // 2. Render to canvas at grid resolution
  const canvas = document.createElement('canvas');
  canvas.width = worldW;
  canvas.height = worldH;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, worldW, worldH);

  // 3. Get pixel data and convert to grayscale
  const imageData = ctx.getImageData(0, 0, worldW, worldH);
  const gray = toGrayscale(imageData);

  // 4. Sobel edge detection
  const edges = sobelEdgeDetect(gray, worldW, worldH);

  // 5. Threshold to binary
  const binary = threshold(edges, opts.threshold);

  // 6. Trace horizontal and vertical line segments from binary edge data
  const rawSegments = traceSegments(binary, worldW, worldH, opts.minLength);

  // 7. Convert to WallSegments, optionally snapping to grid
  const walls: WallSegment[] = rawSegments.map((seg): WallSegment | null => {
    let { x1, y1, x2, y2 } = seg;
    x1 += shiftX; x2 += shiftX; y1 += shiftY; y2 += shiftY;
    if (opts.snapToGrid) {
      const cs = opts.cellSize;
      x1 = Math.round(x1 / cs) * cs;
      y1 = Math.round(y1 / cs) * cs;
      x2 = Math.round(x2 / cs) * cs;
      y2 = Math.round(y2 / cs) * cs;
    }
    // Skip zero-length
    if (x1 === x2 && y1 === y2) return null;
    return {
      id: crypto.randomUUID(),
      x1, y1, x2, y2,
      type: 'normal' as const,
    };
  }).filter((w): w is WallSegment => w !== null);

  // Deduplicate overlapping walls
  return deduplicateWalls(walls);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function toGrayscale(imageData: ImageData): Float32Array {
  const { data, width, height } = imageData;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return gray;
}

function sobelEdgeDetect(gray: Float32Array, w: number, h: number): Float32Array {
  const edges = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      // Sobel X kernel
      const gx =
        -gray[(y - 1) * w + (x - 1)] + gray[(y - 1) * w + (x + 1)]
        - 2 * gray[y * w + (x - 1)] + 2 * gray[y * w + (x + 1)]
        - gray[(y + 1) * w + (x - 1)] + gray[(y + 1) * w + (x + 1)];
      // Sobel Y kernel
      const gy =
        -gray[(y - 1) * w + (x - 1)] - 2 * gray[(y - 1) * w + x] - gray[(y - 1) * w + (x + 1)]
        + gray[(y + 1) * w + (x - 1)] + 2 * gray[(y + 1) * w + x] + gray[(y + 1) * w + (x + 1)];
      edges[i] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return edges;
}

function threshold(data: Float32Array, t: number): Uint8Array {
  const binary = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    binary[i] = data[i] > t ? 1 : 0;
  }
  return binary;
}

function traceSegments(
  binary: Uint8Array, w: number, h: number, minLength: number,
): Array<{ x1: number; y1: number; x2: number; y2: number }> {
  const segments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const step = 4; // Sample every 4 pixels for performance

  // Trace horizontal runs
  for (let y = 0; y < h; y += step) {
    let runStart = -1;
    for (let x = 0; x < w; x++) {
      if (binary[y * w + x]) {
        if (runStart < 0) runStart = x;
      } else {
        if (runStart >= 0 && (x - runStart) >= minLength) {
          segments.push({ x1: runStart, y1: y, x2: x, y2: y });
        }
        runStart = -1;
      }
    }
    if (runStart >= 0 && (w - runStart) >= minLength) {
      segments.push({ x1: runStart, y1: y, x2: w, y2: y });
    }
  }

  // Trace vertical runs
  for (let x = 0; x < w; x += step) {
    let runStart = -1;
    for (let y = 0; y < h; y++) {
      if (binary[y * w + x]) {
        if (runStart < 0) runStart = y;
      } else {
        if (runStart >= 0 && (y - runStart) >= minLength) {
          segments.push({ x1: x, y1: runStart, x2: x, y2: y });
        }
        runStart = -1;
      }
    }
    if (runStart >= 0 && (h - runStart) >= minLength) {
      segments.push({ x1: x, y1: runStart, x2: x, y2: h });
    }
  }

  return segments;
}

function deduplicateWalls(walls: WallSegment[]): WallSegment[] {
  const seen = new Set<string>();
  return walls.filter(w => {
    // Normalize direction (smaller coords first)
    const key = w.x1 <= w.x2
      ? `${w.x1},${w.y1}-${w.x2},${w.y2}`
      : `${w.x2},${w.y2}-${w.x1},${w.y1}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
