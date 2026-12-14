/**
 * Roll20 campaign import (R20Exporter zips) — the pure half.
 *
 * The community's Roll20 4e games export via the R20Exporter browser
 * extension as a zip: `campaign.json` (everything, tens of MB) plus
 * per-page folders `pages/NNN - Name/page.json` and
 * `pages/NNN - Name/graphics/<graphicId>.png`. We deliberately never
 * parse campaign.json in the browser — the page list comes from zip
 * entry names, and only the CHOSEN page's page.json + images are read
 * (donor file: a user's Keep on the Shadowfell, 43 pages / 1.4GB).
 *
 * One Roll20 page becomes one Heroic4e map through the EXISTING import
 * pipeline: map-layer graphics and unnamed props composite into a single
 * background image (canvas work stays in the page layer — this module
 * only plans the draw calls), NAMED graphics on the objects/gmlayer
 * become tokens (gmlayer → DM-hidden), grid dimensions come from the
 * page's unit size (1 unit = 70px = one 5ft square).
 *
 * Kept DOM-free so `npm run test:unit` can exercise it directly.
 */
import type { ZipEntry } from './zipReader.js';
import type { CreatureSize, WallSegment, DoorSegment, LightSource } from '../engine/types.js';
import { GRID_MAX_W, GRID_MAX_H } from './mapImport.js';

/** Our editor draws at 64px per cell; Roll20 at 70 — scale between them. */
const PX_SCALE = 64 / 70;

/** Roll20 draws at 70px per grid unit; a unit is one 5ft square. */
export const R20_UNIT_PX = 70;

export interface Roll20PageRef {
  /** "pages/000 - On the Road" — the folder prefix inside the zip. */
  folder: string;
  /** Display name parsed from the folder ("On the Road"). */
  name: string;
  /** Export ordinal ("000") — keeps the picker in campaign order. */
  ordinal: string;
  pageJson: ZipEntry;
}

/** List the campaign's pages from zip entry names alone. */
export function listRoll20Pages(entries: ZipEntry[]): Roll20PageRef[] {
  const out: Roll20PageRef[] = [];
  for (const e of entries) {
    const m = e.name.match(/^pages\/((\d+) - (.*?))\/page\.json$/);
    if (!m) continue;
    out.push({ folder: `pages/${m[1]}`, ordinal: m[2], name: m[3] || `Page ${m[2]}`, pageJson: e });
  }
  return out.sort((a, b) => a.ordinal.localeCompare(b.ordinal));
}

/** Is this zip an R20Exporter campaign at all? */
export function isRoll20CampaignZip(entries: ZipEntry[]): boolean {
  return entries.some(e => e.name === 'campaign.json')
    && entries.some(e => /^pages\/.+\/page\.json$/.test(e.name));
}

interface R20Graphic {
  id?: string; _id?: string;
  left: number; top: number; width: number; height: number;
  rotation?: number;
  layer?: string;
  name?: string;
  gmnotes?: string;
  fliph?: boolean; flipv?: boolean;
  z_index?: number;
  /** Dynamic-lighting emission (torch-carrying tokens, sconce props). */
  emits_bright_light?: boolean;
  bright_light_distance?: number;
  low_light_distance?: number;
  /** Legacy (pre-UDL) light radius, page-scale units. */
  light_radius?: number;
}

interface R20Path {
  layer?: string;
  /** Absolute position of the path's first point (page px). */
  x?: number; y?: number;
  /** Points relative to (x, y), scaled by scaleX/scaleY. */
  points?: Array<[number, number]>;
  scaleX?: number; scaleY?: number;
  /** 'wall' | 'oneWay' | 'transparent' (dynamic-lighting semantics). */
  barrierType?: string;
}

interface R20Door {
  /** Door CENTER — x in page px, y in a FLIPPED axis (page y = -y). */
  x: number; y: number;
  isOpen?: boolean; isLocked?: boolean; isSecret?: boolean;
  /** Endpoint offsets from the center, same flipped space. */
  path?: { handle0?: { x: number; y: number }; handle1?: { x: number; y: number } };
}

interface R20Page {
  name?: string;
  width?: number;   // grid units
  height?: number;  // grid units
  background_color?: string;
  grid_type?: string;
  scale_number?: number;
  graphics?: R20Graphic[];
  doors?: R20Door[];
  windows?: R20Door[];
  paths?: R20Path[];
}

/** One image draw the page layer performs onto the composite canvas. */
export interface Roll20DrawOp {
  /** Zip path of the image ("<folder>/graphics/<id>.png"). */
  zipPath: string;
  /** Center-based Roll20 coords converted to top-left px. */
  x: number; y: number; w: number; h: number;
  rotation: number;
  fliph: boolean; flipv: boolean;
}

export interface Roll20TokenPlan {
  name: string;
  /** Top-left grid cell. */
  x: number; y: number;
  size: CreatureSize;
  hidden: boolean;
  gmNotes: string;
  zipPath: string;
  /** Carried light radius in cells (Roll20 emitter on this token) — rides
   *  the token so the glow follows it, via the existing carried-light
   *  feature. 0 = unlit. */
  lightRadius: number;
}

export interface Roll20PagePlan {
  name: string;
  gridWidth: number;
  gridHeight: number;
  backgroundColor: string;
  /** Canvas size in px (grid * 70, after clamping). */
  canvasWidth: number;
  canvasHeight: number;
  drawOps: Roll20DrawOp[];
  tokens: Roll20TokenPlan[];
  /** Dynamic-lighting walls + doors in OUR world px (64/cell). */
  walls: WallSegment[];
  doors: DoorSegment[];
  /** Light emitters (radius in cells) — torch-carrying tokens, sconces. */
  lights: LightSource[];
  warnings: string[];
}

let segId = 0;
const nextId = (prefix: string) => `r20-${prefix}-${(segId++).toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function sizeFromUnits(units: number): CreatureSize {
  if (units >= 4) return 'gargantuan';
  if (units >= 3) return 'huge';
  if (units >= 2) return 'large';
  return 'medium';
}

/** Decode HTML-ish Roll20 gmnotes into plain text (best effort, DOM-free).
 *  Token gmnotes arrive URI-encoded ("%3Cp%3E...") in real exports —
 *  decode first, tolerating already-decoded strings. */
export function stripRoll20Notes(html: string): string {
  let decoded = html;
  if (/%[0-9a-f]{2}/i.test(html)) {
    try { decoded = decodeURIComponent(html); } catch { /* keep raw */ }
  }
  return decoded
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .trim()
    .slice(0, 2000);
}

/**
 * Plan the conversion of one page. `availablePaths` guards against
 * graphics whose image never made it into the export (Roll20 marketplace
 * assets R20Exporter couldn't fetch) — those become warnings, not holes
 * the canvas throws on.
 */
export function planRoll20Page(
  pageRef: Roll20PageRef,
  page: R20Page,
  availablePaths: Set<string>,
): Roll20PagePlan {
  const warnings: string[] = [];
  const rawW = Math.round(page.width || 0) || 25;
  const rawH = Math.round(page.height || 0) || 25;
  const gridWidth = Math.min(GRID_MAX_W, Math.max(4, rawW));
  const gridHeight = Math.min(GRID_MAX_H, Math.max(4, rawH));
  if (rawW > GRID_MAX_W || rawH > GRID_MAX_H) {
    warnings.push(`Page is ${rawW}×${rawH} squares — larger than the ${GRID_MAX_W}×${GRID_MAX_H} editor maximum, so it's cropped to the top-left ${gridWidth}×${gridHeight}.`);
  }

  if (page.grid_type && page.grid_type !== 'square') {
    warnings.push(`This page uses a ${page.grid_type} grid — it imports onto our square grid, so alignment will be off.`);
  }

  const drawOps: Roll20DrawOp[] = [];
  const tokens: Roll20TokenPlan[] = [];
  const lights: LightSource[] = [];
  const scaleFt = page.scale_number || 5;
  let missingImages = 0;

  const graphics = [...(page.graphics ?? [])].sort((a, b) => (a.z_index ?? 0) - (b.z_index ?? 0));
  for (const g of graphics) {
    const id = g._id ?? g.id;
    if (!id || !(g.width > 0) || !(g.height > 0)) continue;
    const zipPath = `${pageRef.folder}/graphics/${id}.png`;
    const layer = g.layer ?? 'objects';
    const named = !!(g.name && g.name.trim());
    const isTokenLayer = layer === 'objects' || layer === 'gmlayer';

    // Light emission (torch-carrying tokens, sconce props). GM-layer
    // emitters stay unimported — a hidden ambusher's torch glow would
    // give away the ambush. Distances are in page-scale feet.
    const emits = layer !== 'gmlayer'
      && (g.emits_bright_light === true || (g.light_radius && Number(g.light_radius) > 0));
    const emitRadius = emits
      ? Math.min(30, Math.max(0.5, Number(g.bright_light_distance ?? g.light_radius ?? 25) / scaleFt))
      : 0;

    if (isTokenLayer && named) {
      // Roll20 left/top are the graphic's CENTER.
      const cellX = Math.round((g.left - g.width / 2) / R20_UNIT_PX);
      const cellY = Math.round((g.top - g.height / 2) / R20_UNIT_PX);
      if (cellX >= gridWidth || cellY >= gridHeight || cellX < -1 || cellY < -1) continue;
      tokens.push({
        name: g.name!.trim().slice(0, 60),
        x: Math.max(0, Math.min(gridWidth - 1, cellX)),
        y: Math.max(0, Math.min(gridHeight - 1, cellY)),
        size: sizeFromUnits(Math.round(g.width / R20_UNIT_PX)),
        hidden: layer === 'gmlayer',
        gmNotes: g.gmnotes ? stripRoll20Notes(g.gmnotes) : '',
        zipPath: availablePaths.has(zipPath) ? zipPath : '',
        // A token's emitter rides the TOKEN (carried light follows the
        // mini as it moves) instead of pinning a static light to the
        // import position — the gate test caught the static version
        // rendering nothing while the token read "No light".
        lightRadius: Math.round(emitRadius),
      });
      continue;
    }

    if (emits) {
      // Non-token emitter (sconce prop, unnamed brazier): a static light.
      lights.push({
        id: nextId('l'),
        x: g.left * PX_SCALE,
        y: g.top * PX_SCALE,
        radius: emitRadius,
        color: 0xffc880,
        intensity: 0.8,
        animation: 'none',
      });
    }

    if (layer === 'map' || (layer === 'objects' && !named)) {
      // Background art and unnamed props both composite into the image.
      if (!availablePaths.has(zipPath)) { missingImages++; continue; }
      drawOps.push({
        zipPath,
        x: g.left - g.width / 2,
        y: g.top - g.height / 2,
        w: g.width,
        h: g.height,
        rotation: g.rotation ?? 0,
        fliph: !!g.fliph,
        flipv: !!g.flipv,
      });
    }
    // walls/dynamic-lighting layers: not graphics we composite.
  }

  if (missingImages > 0) {
    warnings.push(`${missingImages} background image${missingImages === 1 ? " wasn't" : "s weren't"} in the export (usually marketplace assets Roll20 doesn't let the exporter download).`);
  }

  // ── Dynamic lighting: walls + doors ──────────────────────────
  // Wall paths: absolute (x, y) origin + relative scaled points; consecutive
  // pairs become segments. Doors/windows use a FLIPPED y axis (page y = -y)
  // with center + handle offsets — calibrated against every doored KotS
  // page (all ranges land inside their pages only under the flip).
  const maxX = gridWidth * R20_UNIT_PX;
  const maxY = gridHeight * R20_UNIT_PX;
  const inPage = (x: number, y: number) =>
    x >= -R20_UNIT_PX && y >= -R20_UNIT_PX && x <= maxX + R20_UNIT_PX && y <= maxY + R20_UNIT_PX;
  const walls: WallSegment[] = [];
  const doors: DoorSegment[] = [];
  let skippedTransparent = 0;
  let skippedOffPage = 0;

  for (const path of page.paths ?? []) {
    if (path.layer !== 'walls') continue;
    if (path.barrierType === 'transparent') { skippedTransparent++; continue; }
    const pts = path.points ?? [];
    const ox = path.x ?? 0, oy = path.y ?? 0;
    const sx = path.scaleX ?? 1, sy = path.scaleY ?? 1;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = ox + pts[i][0] * sx, ay = oy + pts[i][1] * sy;
      const bx = ox + pts[i + 1][0] * sx, by = oy + pts[i + 1][1] * sy;
      if (ax === bx && ay === by) continue;
      if (!inPage(ax, ay) && !inPage(bx, by)) { skippedOffPage++; continue; }
      walls.push({
        id: nextId('w'),
        x1: ax * PX_SCALE, y1: ay * PX_SCALE,
        x2: bx * PX_SCALE, y2: by * PX_SCALE,
        type: 'normal',
      });
    }
  }

  const doorLike: Array<{ d: R20Door; window: boolean }> = [
    ...(page.doors ?? []).map(d => ({ d, window: false })),
    ...(page.windows ?? []).map(d => ({ d, window: true })),
  ];
  for (const { d, window } of doorLike) {
    const h0 = d.path?.handle0 ?? { x: -R20_UNIT_PX / 2, y: 0 };
    const h1 = d.path?.handle1 ?? { x: R20_UNIT_PX / 2, y: 0 };
    const ax = d.x + h0.x, ay = -(d.y + h0.y);
    const bx = d.x + h1.x, by = -(d.y + h1.y);
    if (!inPage(ax, ay) && !inPage(bx, by)) { skippedOffPage++; continue; }
    const wallId = nextId('dw');
    walls.push({
      id: wallId,
      x1: ax * PX_SCALE, y1: ay * PX_SCALE,
      x2: bx * PX_SCALE, y2: by * PX_SCALE,
      type: 'normal',
    });
    if (!window) {
      doors.push({
        id: nextId('d'), wallId, position: 0.5,
        type: d.isSecret ? 'secret' : d.isLocked ? 'locked' : 'regular',
        state: d.isOpen ? 'open' : 'closed',
        ...(d.isLocked ? { isLocked: true } : {}),
      });
    }
  }

  if (walls.length > 0) {
    warnings.push(`${walls.length} dynamic-lighting wall segment${walls.length === 1 ? '' : 's'} and ${doors.length} door${doors.length === 1 ? '' : 's'} imported — review them in the Map Editor's wall layer.`);
  }
  const litTokens = tokens.filter(t => t.lightRadius > 0).length;
  if (lights.length > 0 || litTokens > 0) {
    const parts = [];
    if (litTokens) parts.push(`${litTokens} token${litTokens === 1 ? '' : 's'} carrying light`);
    if (lights.length) parts.push(`${lights.length} fixed light${lights.length === 1 ? '' : 's'}`);
    warnings.push(`${parts.join(' and ')} imported — the map arrives dim so they matter; adjust with the 💡 controls.`);
  }
  if (skippedTransparent > 0 || skippedOffPage > 0) {
    const parts = [];
    if (skippedTransparent) parts.push(`${skippedTransparent} see-through barrier${skippedTransparent === 1 ? '' : 's'}`);
    if (skippedOffPage) parts.push(`${skippedOffPage} off-page segment${skippedOffPage === 1 ? '' : 's'}`);
    warnings.push(`Skipped ${parts.join(' and ')}.`);
  }

  const hiddenCount = tokens.filter(t => t.hidden).length;

  return {
    name: (page.name || pageRef.name).slice(0, 60),
    gridWidth,
    gridHeight,
    backgroundColor: page.background_color || '#ffffff',
    canvasWidth: gridWidth * R20_UNIT_PX,
    canvasHeight: gridHeight * R20_UNIT_PX,
    drawOps,
    tokens,
    walls,
    doors,
    lights,
    warnings: hiddenCount > 0
      ? [...warnings, `${hiddenCount} GM-layer token${hiddenCount === 1 ? '' : 's'} import hidden (DM-only).`]
      : warnings,
  };
}

// ── Journal handouts → campaign journal ──────────────────────

export interface Roll20HandoutRef {
  /** Zip folder ("journal/000 - DM/000 - Book About Badgers"). */
  folder: string;
  /** Leaf name ("Book About Badgers"). */
  name: string;
  /** Folder trail above the leaf, ordinals stripped ("DM"). */
  path: string;
  handoutJson: ZipEntry;
  notesHtml?: ZipEntry;
  gmnotesHtml?: ZipEntry;
  /** Image files in the handout's folder (avatar + embedded art). */
  images: ZipEntry[];
}

/** List the campaign's handouts from zip entry names alone. */
export function listRoll20Handouts(entries: ZipEntry[]): Roll20HandoutRef[] {
  const byFolder = new Map<string, Roll20HandoutRef>();
  const ensure = (folder: string, leaf: string): Roll20HandoutRef => {
    let ref = byFolder.get(folder);
    if (!ref) {
      const trail = folder.split('/').slice(1, -1)
        .map(seg => seg.replace(/^\d+ - /, '')).filter(Boolean).join(' / ');
      ref = { folder, name: leaf, path: trail, handoutJson: undefined as unknown as ZipEntry, images: [] };
      byFolder.set(folder, ref);
    }
    return ref;
  };
  for (const e of entries) {
    const m = e.name.match(/^(journal\/(?:.*\/)?(\d+) - ([^/]+))\/(handout\.json|notes\.html|gmnotes\.html)$/);
    if (m) {
      const ref = ensure(m[1], m[3]);
      if (m[4] === 'handout.json') ref.handoutJson = e;
      else if (m[4] === 'notes.html') ref.notesHtml = e;
      else ref.gmnotesHtml = e;
      continue;
    }
    const im = e.name.match(/^(journal\/(?:.*\/)?(\d+) - ([^/]+))\/[^/]+\.(png|jpe?g|webp|gif)$/i);
    if (im) ensure(im[1], im[3]).images.push(e);
  }
  return [...byFolder.values()]
    .filter(r => r.handoutJson)
    .sort((a, b) => a.folder.localeCompare(b.folder));
}

/** Roll20 handout HTML → readable plain text for the campaign journal.
 *  Keeps paragraph and list structure; drops tags, images, styling. */
export function handoutHtmlToText(html: string): string {
  return html
    .replace(/<\s*(p|div|h[1-6]|tr)[^>]*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<td[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
    .replace(/[ \t ]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 20000);
}

/** True when converted handout text has no real content — whitespace,
 *  NBSPs, and stray dashes don't count (gate-test D3: a handout whose
 *  HTML boiled down to entity residue still created a blank entry). */
export function isBlankHandoutText(text: string): boolean {
  return text.replace(/[\s ​—–-]+/g, '') === '';
}
