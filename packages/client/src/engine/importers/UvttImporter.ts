/**
 * Universal VTT importer — .uvtt / .dd2vtt / .df2vtt
 *
 * The interchange format exported by Dungeondraft, DungeonFog, and
 * Arkenforge (one JSON shape, three extensions). Carries everything that
 * matters beyond the image: grid size, wall polylines (line_of_sight +
 * objects_line_of_sight), portals (doors), and light sources — so an
 * imported map arrives with our line-of-sight fog and lighting already
 * working, no tracing required.
 *
 * Pure module: parse in, plain segments out. The page layer owns store
 * mutation, grid resize, image compression, and undo.
 *
 * Coordinates in the format are GRID UNITS (map_origin-relative);
 * we convert to world pixels via cellSize.
 */
import type { WallSegment, DoorSegment, LightSource } from '../types.js';

export interface UvttImportResult {
  gridWidth: number;
  gridHeight: number;
  /** data: URL for the embedded map image, or null when absent. */
  backgroundDataUrl: string | null;
  walls: WallSegment[];
  doors: DoorSegment[];
  lights: LightSource[];
  /** environment.ambient_light luminance (0–1), or null when absent —
   *  callers previously guessed ambient from the light COUNT. */
  ambient: number | null;
  warnings: string[];
}

interface UvttPoint { x: number; y: number }

/** Grid bounds the editor UI supports (W input 4–60, H input 4–40). */
const MAX_W = 60;
const MAX_H = 40;

/** Cheap structural sniff — is this parsed JSON a Universal VTT payload? */
export function isUvttPayload(json: unknown): boolean {
  if (!json || typeof json !== 'object') return false;
  const j = json as Record<string, unknown>;
  const res = j.resolution as Record<string, unknown> | undefined;
  if (!res || typeof res !== 'object' || !res.map_size) return false;
  return 'line_of_sight' in j || 'image' in j || 'portals' in j || 'lights' in j;
}

/** File extensions the import surfaces accept for this format. */
export const UVTT_EXTENSIONS = /\.(uvtt|dd2vtt|df2vtt)$/i;

function newId(): string {
  return (globalThis.crypto?.randomUUID?.() ?? `uvtt-${Math.random().toString(36).slice(2)}`);
}

/** 8-char hex is AARRGGBB (Dungeondraft and our own exporter both write
 *  alpha FIRST — exportUvtt.ts prepends 'ff'); 6-char is RRGGBB. The old
 *  code sliced the first 6 either way, so every 8-char color came back
 *  shifted (audit gap #2 — the round-trip of our own export was wrong,
 *  and the unit test had baked the bug in). Fail-safe warm white. */
function parseColor(raw: unknown): number {
  if (typeof raw !== 'string') return 0xffdd99;
  const hex = raw.replace(/^#/, '');
  const rgb = hex.length === 8 ? hex.slice(2) : hex.slice(0, 6);
  const n = parseInt(rgb, 16);
  return Number.isFinite(n) ? n : 0xffdd99;
}

/** Sniff the embedded image's real type from its base64 head — a JPEG
 *  labeled image/png still decodes in most browsers, but not all, and
 *  WebP labeled PNG fails outright (audit gap #8). */
function imageMime(b64: string): string {
  if (b64.startsWith('/9j/')) return 'image/jpeg';
  if (b64.startsWith('UklGR')) return 'image/webp';
  return 'image/png';
}

export function parseUvtt(json: unknown, cellSize: number): UvttImportResult {
  const j = json as Record<string, any>;
  const warnings: string[] = [];
  const res = j.resolution ?? {};
  const origin: UvttPoint = res.map_origin ?? { x: 0, y: 0 };
  const size: UvttPoint = res.map_size ?? { x: 0, y: 0 };

  let gridWidth = Math.round(Number(size.x) || 0);
  let gridHeight = Math.round(Number(size.y) || 0);
  if (gridWidth < 4 || gridHeight < 4) {
    warnings.push(`Unusual map size ${size.x}×${size.y} — using 30×20.`);
    gridWidth = 30; gridHeight = 20;
  }
  if (gridWidth > MAX_W || gridHeight > MAX_H) {
    warnings.push(`Map is ${gridWidth}×${gridHeight}; the editor grid caps at ${MAX_W}×${MAX_H} — content beyond that is clipped.`);
    gridWidth = Math.min(gridWidth, MAX_W);
    gridHeight = Math.min(gridHeight, MAX_H);
  }

  const px = (p: UvttPoint): { x: number; y: number } => ({
    x: (Number(p.x) - Number(origin.x ?? 0)) * cellSize,
    y: (Number(p.y) - Number(origin.y ?? 0)) * cellSize,
  });

  const walls: WallSegment[] = [];
  const doors: DoorSegment[] = [];
  const lights: LightSource[] = [];

  // Wall polylines: consecutive point pairs become segments. Both the room
  // walls (line_of_sight) and blocking objects (objects_line_of_sight, e.g.
  // pillars/furniture) block sight identically here.
  const polylineSets: unknown[] = [
    ...(Array.isArray(j.line_of_sight) ? j.line_of_sight : []),
    ...(Array.isArray(j.objects_line_of_sight) ? j.objects_line_of_sight : []),
  ];
  for (const line of polylineSets) {
    if (!Array.isArray(line) || line.length < 2) continue;
    for (let i = 0; i < line.length - 1; i++) {
      const a = px(line[i]); const b = px(line[i + 1]);
      if (a.x === b.x && a.y === b.y) continue;
      walls.push({ id: newId(), x1: a.x, y1: a.y, x2: b.x, y2: b.y, type: 'normal' });
    }
  }

  // Portals: a standalone two-point segment that opens. Our doors live ON a
  // wall (wallId + 0–1 position), so each portal becomes a wall spanning its
  // bounds with a door across it. UVTT `closed` is the portal's current
  // blocking state.
  for (const p of Array.isArray(j.portals) ? j.portals : []) {
    const bounds = p?.bounds;
    if (!Array.isArray(bounds) || bounds.length < 2) continue;
    const a = px(bounds[0]); const b = px(bounds[1]);
    if (a.x === b.x && a.y === b.y) continue;
    const wallId = newId();
    walls.push({ id: wallId, x1: a.x, y1: a.y, x2: b.x, y2: b.y, type: 'normal' });
    doors.push({
      id: newId(), wallId, position: 0.5,
      type: 'regular',
      state: p.closed === false ? 'open' : 'closed',
    });
  }

  // Lights: range is in grid units (matches our radius-in-cells), intensity
  // can exceed 1 in Dungeondraft exports — clamp for our 0–1 model.
  // Zero range/intensity means the light is OFF in the source: skip it
  // instead of coercing it back on (audit gap #11); only ABSENT values
  // take the defaults.
  let offLights = 0;
  for (const l of Array.isArray(j.lights) ? j.lights : []) {
    if (!l?.position) continue;
    const range = l.range == null ? 4 : Number(l.range);
    const intensity = l.intensity == null ? 1 : Number(l.intensity);
    if (range <= 0 || intensity <= 0) { offLights++; continue; }
    const pos = px(l.position);
    lights.push({
      id: newId(), x: pos.x, y: pos.y,
      radius: Math.max(0.5, range),
      color: parseColor(l.color),
      intensity: Math.min(1, Math.max(0.1, intensity)),
      animation: 'none',
    });
  }
  if (offLights > 0) warnings.push(`${offLights} light(s) were off in the source (zero range/intensity) — skipped.`);

  // Geometry beyond the clamped grid used to be imported anyway at
  // out-of-bounds coordinates, where it still blocked sight invisibly
  // (audit gap #5). Drop it and say so.
  const maxX = gridWidth * cellSize;
  const maxY = gridHeight * cellSize;
  const inBounds = (x: number, y: number) => x >= -cellSize && y >= -cellSize && x <= maxX + cellSize && y <= maxY + cellSize;
  const wallsBefore = walls.length;
  const keptWalls = walls.filter(w => inBounds(w.x1, w.y1) || inBounds(w.x2, w.y2));
  const keptWallIds = new Set(keptWalls.map(w => w.id));
  const keptDoors = doors.filter(d => keptWallIds.has(d.wallId));
  const lightsBefore = lights.length;
  const keptLights = lights.filter(l => inBounds(l.x, l.y));
  const droppedGeo = (wallsBefore - keptWalls.length) + (lightsBefore - keptLights.length);
  if (droppedGeo > 0) warnings.push(`${droppedGeo} wall/light element(s) beyond the ${gridWidth}×${gridHeight} grid were dropped.`);

  // environment.ambient_light: hex color → luminance 0–1. baked_lighting
  // means the artwork already contains its lighting — full ambient so we
  // don't double-light it.
  let ambient: number | null = null;
  const env = j.environment ?? {};
  if (env.baked_lighting === true) {
    ambient = 1;
    if (keptLights.length > 0) warnings.push('Map image has baked-in lighting — imported lights kept, ambient set to full so the art is not double-darkened.');
  } else if (typeof env.ambient_light === 'string' && env.ambient_light.length >= 6) {
    const c = parseColor(env.ambient_light);
    const r = (c >> 16) & 0xff, g = (c >> 8) & 0xff, b = c & 0xff;
    ambient = Math.round(((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * 100) / 100;
  }

  const backgroundDataUrl = typeof j.image === 'string' && j.image.length > 0
    ? `data:${imageMime(j.image)};base64,${j.image}`
    : null;
  if (!backgroundDataUrl) warnings.push('File carries no embedded image — walls, doors, and lights imported without a background.');

  return { gridWidth, gridHeight, backgroundDataUrl, walls: keptWalls, doors: keptDoors, lights: keptLights, ambient, warnings };
}
