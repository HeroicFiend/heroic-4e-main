/**
 * 0.8.367 (ohCi0atm): a saved map drawn flat on a 2D canvas, for the Encounter Builder's map of the area —
 * the same map document the Map Builder saves and the table loads (users/{uid}/editorMaps/{id}), drawn the cheap way:
 * the background picture where the Map Builder put it, the painted squares in their own textures (or colours while a
 * texture loads), the props, the walls and doors. Terrain markers, notes and creatures are drawn by the page over it.
 * Lighting, fog and the table's own state are not drawn (they are the table's).
 */
import type { EditorMapData } from '../api/editorMaps.js';
import { resolveTileType } from '../data/tileTypes.js';
import { ASSET_BASE } from '../data/assetManifest.js';
import { canRequestArt, placeholderColorFor } from '../data/artPack.js';
import type { WallSegment, DoorSegment, PlacedObject, TerrainMarker, MapLabel } from '../engine/types.js';

/** One floor of a map, as the preview draws it. */
export interface PreviewFloor {
  tiles: Record<string, string>;
  walls: WallSegment[];
  doors: DoorSegment[];
  objects: PlacedObject[];
  terrainMarkers: TerrainMarker[];
  labels: MapLabel[];
  backgroundImageUrl: string | null;
  backgroundOpacity: number;
  /** In squares; null = stretched over the whole grid. */
  backgroundTransform: { x: number; y: number; w: number; h: number } | null;
}

export interface PreviewMap {
  width: number;
  height: number;
  /** The map's own square size in world pixels (walls and props are in world pixels). */
  cellSize: number;
  floors: Array<{ id: number; name: string }>;
  floor: (id: number) => PreviewFloor;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : []);

/** A loaded map document as the preview reads it. The top-level fields are the ground floor (EditorMapData.floors). */
export function previewMap(data: EditorMapData): PreviewMap {
  const width = Math.max(1, Math.trunc(data.grid?.width ?? 20));
  const height = Math.max(1, Math.trunc(data.grid?.height ?? 20));
  const cellSize = data.grid?.cellSize || 64;
  const ground: PreviewFloor = {
    tiles: data.tiles ?? {}, walls: arr(data.walls), doors: arr(data.doors), objects: arr(data.objects),
    terrainMarkers: arr(data.terrainMarkers), labels: arr(data.labels),
    backgroundImageUrl: data.backgroundImageUrl || null, backgroundOpacity: data.backgroundOpacity ?? 1,
    backgroundTransform: data.backgroundTransform ?? null,
  };
  const many = Array.isArray(data.floors) && data.floors.length > 1 ? data.floors : null;
  const floors = many ? many.map(f => ({ id: f.id, name: f.name || `Floor ${f.id + 1}` })) : [{ id: 0, name: 'Ground floor' }];
  return {
    width, height, cellSize, floors,
    floor(id: number): PreviewFloor {
      const f = many?.find(x => x.id === id);
      if (!f || id === (many?.[0]?.id ?? 0)) return ground;
      const d = f.data;
      return {
        tiles: d.tiles ?? {}, walls: arr(d.walls), doors: arr(d.doors), objects: arr(d.objects),
        terrainMarkers: arr(d.terrainMarkers), labels: arr(d.labels),
        backgroundImageUrl: d.backgroundImageUrl || null, backgroundOpacity: d.backgroundOpacity ?? 1, backgroundTransform: null,
      };
    },
  };
}

/** Images by URL, loaded once per page; `onLoad` redraws when one arrives. */
export class PreviewImages {
  private cache = new Map<string, HTMLImageElement | null>();
  private onLoad: () => void;
  constructor(onLoad: () => void) { this.onLoad = onLoad; }
  get(url: string): HTMLImageElement | null {
    if (!url) return null;
    // An art-pack file on a copy without the pack is known to be absent: no request, the colour stands in.
    if (!canRequestArt(url)) return null;
    if (this.cache.has(url)) return this.cache.get(url) ?? null;
    this.cache.set(url, null);
    const img = new Image();
    img.onload = () => { this.cache.set(url, img); this.onLoad(); };
    img.onerror = () => { /* stays null: the colour stands in */ };
    img.src = url;
    return null;
  }
}

/** Draw one floor at `cellPx` pixels a square. */
export function drawMapPreview(ctx: CanvasRenderingContext2D, map: PreviewMap, floor: PreviewFloor, cellPx: number, images: PreviewImages): void {
  const W = map.width * cellPx;
  const H = map.height * cellPx;
  const k = cellPx / map.cellSize;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#141418';
  ctx.fillRect(0, 0, W, H);

  if (floor.backgroundImageUrl) {
    const img = images.get(floor.backgroundImageUrl);
    if (img) {
      const t = floor.backgroundTransform;
      ctx.globalAlpha = Math.max(0, Math.min(1, floor.backgroundOpacity));
      if (t) ctx.drawImage(img, t.x * cellPx, t.y * cellPx, Math.max(1, t.w) * cellPx, Math.max(1, t.h) * cellPx);
      else ctx.drawImage(img, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  // Painted squares: each kind in its texture (a pattern), its colour until the texture is in.
  const patterns = new Map<string, CanvasPattern | string>();
  for (const [cell, kind] of Object.entries(floor.tiles)) {
    if (typeof kind !== 'string' || kind === 'void') continue;
    let fill = patterns.get(kind);
    if (fill === undefined) {
      const tt = resolveTileType(kind);
      fill = tt?.color ?? '#555';
      const img = tt?.texture ? images.get(tt.texture) : null;
      if (img) {
        const p = ctx.createPattern(img, 'repeat');
        if (p) {
          // A 512px texture over a few squares, as the Map Builder lays it (one texture tile ≈ 4 squares).
          p.setTransform(new DOMMatrix().scale((cellPx * 4) / img.width));
          fill = p;
        }
      }
      patterns.set(kind, fill);
    }
    const [x, y] = cell.split(',').map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    ctx.fillStyle = fill;
    ctx.fillRect(x * cellPx, y * cellPx, cellPx + 0.5, cellPx + 0.5);
  }

  for (const o of floor.objects) {
    if (o.visible === false) continue;
    const url = o.imageUrl || (o.assetPath ? (o.assetPath.startsWith('/') ? o.assetPath : `${ASSET_BASE}/${o.assetPath}`) : '');
    if (url && !o.imageUrl && !canRequestArt(url)) {
      // Art-pack prop on a copy without the pack: the same plain stand-in the map draws.
      ctx.save();
      ctx.globalAlpha = (o.opacity ?? 1) * 0.6;
      ctx.translate(o.x * k, o.y * k);
      ctx.rotate(o.rotation || 0);
      ctx.fillStyle = `#${placeholderColorFor(o.assetPath).toString(16).padStart(6, '0')}`;
      ctx.fillRect(-(o.width * k) / 2, -(o.height * k) / 2, o.width * k, o.height * k);
      ctx.restore();
      continue;
    }
    const img = url ? images.get(url) : null;
    if (!img) continue;
    ctx.save();
    ctx.globalAlpha = o.opacity ?? 1;
    ctx.translate(o.x * k, o.y * k);
    ctx.rotate(o.rotation || 0);
    ctx.scale(o.flipX ? -1 : 1, o.flipY ? -1 : 1);
    ctx.drawImage(img, -(o.width * k) / 2, -(o.height * k) / 2, o.width * k, o.height * k);
    ctx.restore();
  }

  // The grid.
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= map.width; x++) { ctx.moveTo(x * cellPx + 0.5, 0); ctx.lineTo(x * cellPx + 0.5, H); }
  for (let y = 0; y <= map.height; y++) { ctx.moveTo(0, y * cellPx + 0.5); ctx.lineTo(W, y * cellPx + 0.5); }
  ctx.stroke();

  // Walls, then doors on them.
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#e8e2d0';
  ctx.lineWidth = Math.max(2, cellPx / 10);
  ctx.beginPath();
  for (const w of floor.walls) {
    if (w.visible === false) continue;
    ctx.moveTo(w.x1 * k, w.y1 * k);
    ctx.lineTo(w.x2 * k, w.y2 * k);
  }
  ctx.stroke();
  const walls = new Map(floor.walls.map(w => [w.id, w]));
  ctx.strokeStyle = '#c08040';
  ctx.lineWidth = Math.max(3, cellPx / 6);
  for (const d of floor.doors) {
    const w = walls.get(d.wallId);
    if (!w) continue;
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
    const half = ((d.span ?? 1) * map.cellSize) / 2 / len;
    const a = Math.max(0, d.position - half), b = Math.min(1, d.position + half);
    ctx.beginPath();
    ctx.moveTo((w.x1 + (w.x2 - w.x1) * a) * k, (w.y1 + (w.y2 - w.y1) * a) * k);
    ctx.lineTo((w.x1 + (w.x2 - w.x1) * b) * k, (w.y1 + (w.y2 - w.y1) * b) * k);
    ctx.stroke();
  }
}
