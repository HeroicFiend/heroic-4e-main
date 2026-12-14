/**
 * Forge map → engine encounter (Session B).
 *
 * The Proving Grounds delve generator (packages/client/src/proving/delve.ts)
 * emits an `EditorMapData`: a tile dictionary, pixel wall segments, doors
 * pinned to those walls, terrain markers, traps and monster tokens whose
 * statblock rides along as JSON. The 4e Encounter Engine wants none of
 * that shape — it wants a `Battlefield` of cell keys, edge `WallSegment`s,
 * `DoorDef`s, `RoomDef`s, compiled `MonsterSetup`s and `EncounterObject`s.
 *
 * This module is that translation, and it is the ONLY one: the sim battery
 * runs whole delves through it, and the live host (Session C) converts the
 * very same saved map with the very same code, so what the battery proves
 * is what the table plays.
 *
 * Shared code may never import the client, so the input is a STRUCTURAL
 * type (`ForgeMapInput`) that `EditorMapData` satisfies field-for-field.
 *
 * Pure and deterministic: no rng, no clock, inputs walked in given order.
 *
 * ── The rules, in one place ──────────────────────────────────────────────
 *
 * BLOCKED    Every in-bounds cell whose tile is missing or starts with
 *            'wall:' is solid — the live walkability rule (useAutopilot
 *            buildGrid). Plus every 'blocking' terrain marker.
 * TERRAIN    'difficult'/'challenging' → difficult; 'hindering' → hazard
 *            (+ hazardDamage); 'cover' → cover; 'concealment' →
 *            concealment. Markers with `visible === false` are skipped,
 *            mirroring the live grid.
 * WALLS      An axis-aligned pixel segment becomes ONE engine WallSegment
 *            per cell of its length, between the two cells it separates.
 *            'ethereal' walls are skipped (client: vision-only); diagonal
 *            walls are skipped with a warning.
 * DOORS      An edge door: `cells: []`, `edge: { a, b }` = the two flank
 *            cells (delve.ts flanksOf math). The wall segment underneath
 *            the door is REMOVED from `walls` — otherwise opening the door
 *            would leave the wall standing. `rooms` are the engine rooms
 *            holding flank a / flank b; a corridor flank is not a room, so
 *            a room↔corridor door reports [room, room] and a corridor↔
 *            corridor door reports no rooms at all.
 * ROOMS      Every input room becomes a held RoomDef `room-<id>`; the
 *            monsters standing in it are its members (the garrison the
 *            alert model wakes as one).
 * MONSTERS   Tokens with a statblock that are not allies/PCs and not the
 *            Ward-stone. `token.hidden` is the DM's fog flag, NOT stealth,
 *            so it never becomes engine `hidden`.
 * OBJECTS    Ward-stone → a `ward` object (an objective, never a
 *            combatant); traps carrying `proving` automation → armed,
 *            hidden `trap` objects with a compiled attack power; tokens
 *            labelled 'Delve Turret' → visible `trap` objects with hit
 *            points and an `initiative` trigger (they take turns).
 */

import type {
  Battlefield, Cell, CombatantSetup, DefenseKey, DoorDef, EncounterObject, EncounterOptions, EncounterSetup,
  Effect, MonsterSetup, PowerDef, RoomDef, WallSegment,
} from '../combat/types.js';
import { monsterSetupFrom } from '../combat/compileMonster.js';
import { buildTerrain, stepBlocked } from '../combat/geometry.js';
import { DEFAULT_ROOM_CEILING } from '../combat/engine/altitude.js';
import type { Monster } from '../monsterTypes.js';

// ── Input (structural mirror of the client's EditorMapData) ───────────────

export interface ForgeMapInput {
  width: number;
  height: number;
  cellSize: number;
  tiles: Record<string, string>;
  walls: Array<{ id: string; x1: number; y1: number; x2: number; y2: number; type?: string }>;
  /** `span` 2 = a double door (0.8.317, generator v11): one door across two squares of its wall, centred on
   *  `position`. Absent = a single door. */
  doors: Array<{ id: string; wallId: string; position: number; state?: string; isLocked?: boolean; lockDC?: number; type?: string; span?: number }>;
  terrainMarkers?: Array<{ cell: string; type: string; visible?: boolean }>;
  traps?: Array<{
    id: string; x: number; y: number; w?: number; h?: number; name: string;
    proving?: {
      level: number; defense: string; attackBonus: number; damage: string;
      rider?: string; perceptionDc: number; disarmDc: number; xp: number;
    };
  }>;
  tokens: Array<{
    id: string; name: string; x: number; y: number; size?: string; hidden?: boolean;
    monsterData?: string; alignment?: string; isPlayerControlled?: boolean; characterId?: string;
    elevation?: number; encounterLabel?: string; maxHp?: number; currentHp?: number;
    /** Turret traps ride here (client `traps.ts` TurretPayload as JSON). */
    trapData?: string | null;
    /** 0.8.348 (lane G-GEN): a patrol — the passage squares it walks (its own square first) and the plan id of the room
     *  whose garrison it belongs to (it wakes that room when it sees the party). */
    patrol?: { route: Array<{ x: number; y: number }>; homeRoomId: string | number; squeeze?: boolean } | null;
  }>;
  /** `ceiling` (0.8.317 round 2): the room's height in squares; `null` = open sky; absent = the generator's 4. */
  rooms: Array<{ id: string | number; cells: string[]; kind?: string; ceiling?: number | null }>;
  elevations?: Record<string, number>;
  /** 0.8.353 (lane O-FLOW-UX2, generator v15): the map's fog banks (`Battlefield.fogBanks`). */
  fogBanks?: Array<{ cells: string[]; band?: { low: number; high: number } }>;
  /** 0.8.317 (round 2, review): the height over the cells no room claims (corridors); `null` = open sky; absent = 4
   *  when any room has a ceiling, else open sky. */
  ceiling?: number | null;
}

export interface MapConversion {
  battlefield: Battlefield;
  monsters: MonsterSetup[];
  objects: EncounterObject[];
  warnings: string[];
  /** Plan room id (stringified) → engine room id. */
  roomIds: Record<string, string>;
}

/**
 * Places where the Forge map says more than the engine's model can hold.
 * Each is a deliberate nearest-expressible choice, not an oversight.
 */
export const MAP_CONVERSION_NOTES: string[] = [
  "Wall types: the engine's WallSegment blocks movement AND sight together. 'normal', 'terrain' and 'invisible' walls all convert; 'ethereal' walls (client: vision-only, movement-free) have no engine form and are dropped.",
  'Edge walls grant cover (0.8.330): the corner-line cover test counts a wall segment as it counts a blocked cell, so a creature behind a thin wall (the stub of wall beside a doorway) has cover from the lines it blocks. Painted "cover" markers add the cover a map\'s furniture gives.',
  "Door rooms are a pair: DoorDef.rooms is [string, string]. A door between a room and a corridor has only one room, so it is reported as [room, room] — the alert model then treats the room as both sides (open it and that room goes wary, and a wary room's garrison wakes). A corridor-to-corridor door reports no rooms.",
  'Door type is dropped: the client distinguishes regular/secret/locked doors; the engine has only state + DCs. A "secret" door converts as a plain closed door (the delve generator already strips secret doors from the map).',
  "Traps attack through the engine's own pipeline (Session D): every trap object gets a stationary attacker under its id, so its rider (slowed, prone) lands as a real condition, reaction windows open, and the roll replays. A trap never gets combat advantage for being undetected — the statblock bonus is the whole bonus.",
  "Terrain markers with no engine equivalent: 'squeeze' converts to blocked (nobody but Tiny/Small can pass, and the engine has no size gate on a cell); 'challenging' converts to difficult.",
  'Trap perception is per-object, not per-cell: a multi-cell trap is one object with one perceptionDc, spotted as a whole.',
  "Turret traps are TOKENS, not map traps (Session F): a token labelled 'Delve Turret' carrying a TurretPayload in trapData becomes a visible trap object with hit points and an initiative trigger. Its stationary attacker joins the order when its room wakes, and it leaves the order for good when the object is destroyed or disarmed.",
];

// ── Small helpers ─────────────────────────────────────────────────────────

const keyOf = (x: number, y: number): string => `${x},${y}`;
const cellKeyOf = (c: Cell): string => `${c.x},${c.y}`;
const segKey = (a: Cell, b: Cell): string => `${a.x},${a.y}|${b.x},${b.y}`;

/** Ids the engine rejects (object key order would break determinism). */
const integerLike = (id: string): boolean => /^\d+$/.test(id);

const DEFAULT_HAZARD = { amount: 5, type: 'fire' } as const;

// ── Walls ─────────────────────────────────────────────────────────────────

/** One axis-aligned pixel wall → the engine edges it seals. */
function wallSegmentsOf(
  w: { x1: number; y1: number; x2: number; y2: number }, cs: number,
): WallSegment[] {
  const out: WallSegment[] = [];
  const dx = Math.abs(w.x2 - w.x1), dy = Math.abs(w.y2 - w.y1);
  if (dy < dx) {
    // Horizontal: the wall lies ON grid line gy, sealing (cx, gy-1)|(cx, gy).
    const gy = Math.round(w.y1 / cs);
    const from = Math.floor(Math.min(w.x1, w.x2) / cs);
    const to = Math.floor(Math.max(w.x1, w.x2) / cs);
    for (let cx = from; cx < to; cx++) out.push({ a: { x: cx, y: gy - 1 }, b: { x: cx, y: gy } });
  } else {
    // Vertical: the wall lies ON grid line gx, sealing (gx-1, cy)|(gx, cy).
    const gx = Math.round(w.x1 / cs);
    const from = Math.floor(Math.min(w.y1, w.y2) / cs);
    const to = Math.floor(Math.max(w.y1, w.y2) / cs);
    for (let cy = from; cy < to; cy++) out.push({ a: { x: gx - 1, y: cy }, b: { x: gx, y: cy } });
  }
  return out;
}

/** The two floor cells a door on `wall` at `position` stands between —
 *  the engine mirror of delve.ts `flanksOf`. */
export function doorFlanks(
  wall: { x1: number; y1: number; x2: number; y2: number }, position: number, cs: number,
): { a: Cell; b: Cell } {
  const mx = wall.x1 + (wall.x2 - wall.x1) * position;
  const my = wall.y1 + (wall.y2 - wall.y1) * position;
  const horiz = Math.abs(wall.y2 - wall.y1) < Math.abs(wall.x2 - wall.x1);
  if (horiz) {
    const cx = Math.floor(mx / cs), gy = Math.round(my / cs);
    return { a: { x: cx, y: gy - 1 }, b: { x: cx, y: gy } };
  }
  const gx = Math.round(mx / cs), cy = Math.floor(my / cs);
  return { a: { x: gx - 1, y: cy }, b: { x: gx, y: cy } };
}

/** Every edge a door on `wall` at `position` spans (0.8.317, generator v11). A single door (`span` 1 or absent)
 *  is exactly `doorFlanks`; a double door (`span` 2) covers the `span` squares of the wall centred on its spot —
 *  on a two-square wall at 0.5, both of them — in order along the wall, each edge's `a` on the same side. */
export function doorEdgesOf(
  wall: { x1: number; y1: number; x2: number; y2: number }, position: number, cs: number, span?: number,
): Array<{ a: Cell; b: Cell }> {
  const n = Math.max(1, Math.round(span ?? 1));
  if (n === 1) return [doorFlanks(wall, position, cs)];
  const mx = wall.x1 + (wall.x2 - wall.x1) * position;
  const my = wall.y1 + (wall.y2 - wall.y1) * position;
  const horiz = Math.abs(wall.y2 - wall.y1) < Math.abs(wall.x2 - wall.x1);
  const out: Array<{ a: Cell; b: Cell }> = [];
  if (horiz) {
    const gy = Math.round(my / cs), first = Math.round(mx / cs - n / 2);
    for (let i = 0; i < n; i++) out.push({ a: { x: first + i, y: gy - 1 }, b: { x: first + i, y: gy } });
  } else {
    const gx = Math.round(mx / cs), first = Math.round(my / cs - n / 2);
    for (let i = 0; i < n; i++) out.push({ a: { x: gx - 1, y: first + i }, b: { x: gx, y: first + i } });
  }
  return out;
}

// ── Battlefield ───────────────────────────────────────────────────────────

export function mapToBattlefield(
  map: ForgeMapInput,
  opts: { hazardDamage?: { amount: number; type: string } } = {},
): { battlefield: Battlefield; warnings: string[] } {
  const warnings: string[] = [];
  const cs = map.cellSize || 64;
  const width = map.width, height = map.height;

  // Rooms first: doors need the room lookup.
  const rooms: RoomDef[] = [];
  const roomOfCell = new Map<string, string>();
  for (const r of map.rooms ?? []) {
    const id = `room-${r.id}`;
    if (rooms.some(x => x.id === id)) { warnings.push(`room: duplicate room id ${id} — the later one is dropped`); continue; }
    const cells = [...r.cells];
    // 0.8.317 (round 2): how high the room is (engine/altitude.ts) — the generator's rooms are dungeon rooms, 4 squares
    // (20 feet) unless the map says otherwise. Review: a map's `null` is OPEN SKY and is kept as `null` on the room,
    // so the battlefield's corridor ceiling does not close it back in (`ceilingAt` reads a room's own null first).
    const ceiling = r.ceiling === null ? null : typeof r.ceiling === 'number' && r.ceiling > 0 ? r.ceiling : DEFAULT_ROOM_CEILING;
    rooms.push({ id, cells, status: 'held', members: [], ceiling });
    for (const k of cells) if (!roomOfCell.has(k)) roomOfCell.set(k, id);
  }

  // Blocked: no tile (or a 'wall:' tile) is solid — the live rule.
  const blocked: string[] = [];
  const blockedSet = new Set<string>();
  const hasTiles = Object.keys(map.tiles ?? {}).length > 0;
  if (hasTiles) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const k = keyOf(x, y);
        const t = map.tiles[k];
        if (!t || t.startsWith('wall:')) { blocked.push(k); blockedSet.add(k); }
      }
    }
  } else {
    warnings.push('tiles: the map has no tile dictionary — every cell is treated as open floor');
  }

  // Terrain markers.
  const difficult: string[] = [];
  const hazard: string[] = [];
  const cover: string[] = [];
  const concealment: string[] = [];
  const hazardDamage: Record<string, { amount: number; type: string }> = {};
  const hd = opts.hazardDamage ?? DEFAULT_HAZARD;
  const seenMarkerWarn = new Set<string>();
  for (const m of map.terrainMarkers ?? []) {
    if (m.visible === false) continue;
    const k = m.cell;
    switch (m.type) {
      case 'difficult': case 'challenging':
        if (!difficult.includes(k)) difficult.push(k);
        break;
      case 'hindering':
        if (!hazard.includes(k)) hazard.push(k);
        hazardDamage[k] = { amount: hd.amount, type: hd.type };
        break;
      case 'blocking': case 'squeeze':
        if (!blockedSet.has(k)) { blocked.push(k); blockedSet.add(k); }
        break;
      case 'cover':
        if (!cover.includes(k)) cover.push(k);
        break;
      case 'concealment':
        if (!concealment.includes(k)) concealment.push(k);
        break;
      default:
        if (!seenMarkerWarn.has(m.type)) {
          seenMarkerWarn.add(m.type);
          warnings.push(`terrain: unknown marker type '${m.type}' — ignored`);
        }
    }
  }

  // Walls → edge segments (deduped; door apertures removed below).
  const wallById = new Map<string, ForgeMapInput['walls'][number]>();
  const segments = new Map<string, WallSegment>();
  for (const w of map.walls ?? []) {
    wallById.set(w.id, w);
    if (w.type === 'ethereal') continue;
    const dx = Math.abs(w.x2 - w.x1), dy = Math.abs(w.y2 - w.y1);
    if (dx === 0 && dy === 0) { warnings.push(`wall ${w.id}: zero length — skipped`); continue; }
    if (dx !== 0 && dy !== 0) { warnings.push(`wall ${w.id}: not axis-aligned (${w.x1},${w.y1})→(${w.x2},${w.y2}) — skipped`); continue; }
    for (const seg of wallSegmentsOf(w, cs)) {
      const inA = seg.a.x >= 0 && seg.a.y >= 0 && seg.a.x < width && seg.a.y < height;
      const inB = seg.b.x >= 0 && seg.b.y >= 0 && seg.b.x < width && seg.b.y < height;
      if (!inA && !inB) continue;
      const k = segKey(seg.a, seg.b);
      if (!segments.has(k)) segments.set(k, seg);
    }
  }

  // Doors: edge doors that OWN their edge (the wall under them is removed).
  const doors: DoorDef[] = [];
  const doorIds = new Set<string>();
  for (const d of map.doors ?? []) {
    const wall = wallById.get(d.wallId);
    if (!wall) { warnings.push(`door ${d.id}: wall ${d.wallId} is not on the map — skipped`); continue; }
    if (wall.type === 'ethereal') { warnings.push(`door ${d.id}: sits on an ethereal wall — skipped`); continue; }
    if (Math.abs(wall.x2 - wall.x1) !== 0 && Math.abs(wall.y2 - wall.y1) !== 0) {
      warnings.push(`door ${d.id}: sits on a non-axis-aligned wall — skipped`);
      continue;
    }
    if (doorIds.has(d.id)) { warnings.push(`door ${d.id}: duplicate id — the later one is dropped`); continue; }
    if (integerLike(d.id)) warnings.push(`door ${d.id}: integer-like id (the engine rejects these)`);
    doorIds.add(d.id);
    // 0.8.317 (generator v11): a double door spans two edges of its wall — one DoorDef, both apertures.
    const leaves = doorEdgesOf(wall, d.position, cs, d.span);
    const edge = leaves[0];
    // The door is the aperture: its edges stop being plain wall.
    for (const e of leaves) {
      segments.delete(segKey(e.a, e.b));
      segments.delete(segKey(e.b, e.a));
    }
    const roomA = leaves.map(e => roomOfCell.get(cellKeyOf(e.a))).find(x => x != null) ?? null;
    const roomB = leaves.map(e => roomOfCell.get(cellKeyOf(e.b))).find(x => x != null) ?? null;
    const found = [roomA, roomB].filter((x): x is string => x != null);
    const state: DoorDef['state'] = d.isLocked ? 'locked' : d.state === 'open' ? 'open' : 'closed';
    doors.push({
      id: d.id,
      cells: [],
      edge,
      ...(leaves.length > 1 ? { edges: leaves } : {}),
      state,
      lockDc: d.lockDC ?? 20,
      forceDc: d.lockDC ?? 20,
      ...(found.length === 2 ? { rooms: [found[0], found[1]] as [string, string] }
        : found.length === 1 ? { rooms: [found[0], found[0]] as [string, string] }
          : {}),
    });
  }

  const battlefield: Battlefield = {
    width, height,
    blocked,
    difficult,
    hazard,
    ...(Object.keys(hazardDamage).length ? { hazardDamage } : {}),
    cover,
    superiorCover: [],
    ...(concealment.length ? { concealment } : {}),
    ...(segments.size ? { walls: [...segments.values()] } : {}),
    doors,
    rooms,
    ...(map.elevations && Object.keys(map.elevations).length ? { elevation: { ...map.elevations } } : {}),
    ...(map.fogBanks?.length ? { fogBanks: map.fogBanks.map(f => ({ cells: [...f.cells], ...(f.band ? { band: { ...f.band } } : {}) })) } : {}),
    // 0.8.317 (round 2): a corridor has the same stone over it as the rooms it joins. Review: the map's own `ceiling`
    // decides when it names one (`null` = open sky); otherwise the corridors are indoors — 4 squares — when any room
    // is, and open sky when every room is (an outdoor map whose rooms all say `null`, or a map with no rooms).
    ceiling: corridorCeiling(map, rooms),
  };
  return { battlefield, warnings };
}

/** 0.8.317 (round 2, review): the ceiling over the cells no room claims (see `mapToBattlefield`). */
function corridorCeiling(map: ForgeMapInput, rooms: RoomDef[]): number | null {
  if (map.ceiling === null) return null;
  if (typeof map.ceiling === 'number' && map.ceiling > 0) return map.ceiling;
  return rooms.some(r => typeof r.ceiling === 'number') ? DEFAULT_ROOM_CEILING : null;
}

// ── Traps ─────────────────────────────────────────────────────────────────

function defenseKeyOf(defense: string): DefenseKey | null {
  switch (defense.toLowerCase()) {
    case 'ac': return 'ac';
    case 'reflex': case 'ref': return 'ref';
    case 'fortitude': case 'fort': return 'fort';
    case 'will': return 'will';
    default: return null;
  }
}

function trapPower(
  trapId: string, p: NonNullable<NonNullable<ForgeMapInput['traps']>[number]['proving']>,
  warnings: string[],
): PowerDef {
  let vs = defenseKeyOf(p.defense);
  if (!vs) { warnings.push(`trap ${trapId}: unknown defense '${p.defense}' — attacking AC instead`); vs = 'ac'; }
  const hit: Effect[] = [{ kind: 'damage', damage: { dice: p.damage, type: [] } }];
  if (p.rider === 'slowed') hit.push({ kind: 'condition', condition: 'slowed', duration: 'saveEnds' });
  else if (p.rider === 'prone') hit.push({ kind: 'knockProne' });
  else if (p.rider) warnings.push(`trap ${trapId}: unknown rider '${p.rider}' — dropped`);
  return {
    id: `trap-${trapId}`,
    name: 'trap attack',
    action: 'none',
    usage: { kind: 'atWill' },
    keywords: [],
    kind: 'attack',
    area: { kind: 'melee', reach: 1 },
    targets: { count: 'one', filter: 'creature' },
    attack: { vs, bonus: p.attackBonus, kind: 'melee' },
    hit,
    miss: [],
    effect: [],
  };
}

// ── Turrets (initiative traps, Session F) ─────────────────────────────────

/**
 * The payload a delve turret token carries in `MapToken.trapData` — the
 * structural mirror of the client's `proving/traps.ts` `TurretPayload`.
 */
export interface TurretPayloadInput {
  turret: true;
  key?: string;
  name?: string;
  note?: string;
  level: number;
  defense: string;
  attackBonus: number;
  damage: string;
  damageType?: string[];
  rider?: string;
  ongoing?: { amount: number; type: string };
  /** Ranged N, or melee reach N (exactly one of the two). */
  range?: number;
  reach?: number;
  hp: number;
  defenses: { ac: number; fort: number; ref: number; will: number };
  initiativeBonus: number;
  disarmDc: number;
  xp: number;
}

/** Parse a token's `trapData` into a turret payload (null when it is not one). */
export function turretPayloadOf(
  raw: string | null | undefined, id: string, warnings: string[],
): TurretPayloadInput | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch (e) {
    warnings.push(`turret ${id}: unreadable trapData — ${(e as Error).message}`);
    return null;
  }
  const p = parsed as Partial<TurretPayloadInput> | null;
  if (!p || p.turret !== true) return null;
  if (typeof p.level !== 'number' || typeof p.hp !== 'number' || !p.defenses || typeof p.damage !== 'string') {
    warnings.push(`turret ${id}: incomplete trapData — skipped`);
    return null;
  }
  return p as TurretPayloadInput;
}

function turretPower(turretId: string, p: TurretPayloadInput, warnings: string[]): PowerDef {
  let vs = defenseKeyOf(p.defense);
  if (!vs) { warnings.push(`turret ${turretId}: unknown defense '${p.defense}' — attacking AC instead`); vs = 'ac'; }
  const type = p.damageType ?? [];
  const hit: Effect[] = [{ kind: 'damage', damage: { dice: p.damage, type: [...type] } }];
  if (p.rider === 'slowed') hit.push({ kind: 'condition', condition: 'slowed', duration: 'saveEnds' });
  else if (p.rider === 'prone') hit.push({ kind: 'knockProne' });
  else if (p.rider) warnings.push(`turret ${turretId}: unknown rider '${p.rider}' — dropped`);
  if (p.ongoing) hit.push({ kind: 'ongoing', amount: p.ongoing.amount, type: p.ongoing.type });
  const ranged = typeof p.range === 'number';
  return {
    id: `turret-${turretId}`,
    name: 'turret attack',
    action: 'standard',
    usage: { kind: 'atWill' },
    keywords: [...type],
    kind: 'attack',
    area: ranged ? { kind: 'ranged', range: p.range as number } : { kind: 'melee', reach: Math.max(1, p.reach ?? 1) },
    targets: { count: 'one', filter: 'enemy' },
    attack: { vs, bonus: p.attackBonus, kind: ranged ? 'ranged' : 'melee' },
    hit,
    miss: [],
    effect: [],
  };
}

/** Turret token → the engine object the attacker is built from. */
export function turretObject(
  t: { id: string; name: string; x: number; y: number }, p: TurretPayloadInput,
  roomId: string | null, warnings: string[],
): EncounterObject {
  return {
    id: t.id,
    kind: 'trap',
    label: p.name ?? t.name,
    cells: [{ x: t.x, y: t.y }],
    // A statue, a housing of arrow slits: nothing to spot, no Perception gate.
    hidden: false,
    hp: p.hp, maxHp: p.hp,
    defenses: { ...p.defenses },
    roomId,
    xp: p.xp,
    data: { level: p.level, initiativeBonus: p.initiativeBonus, turret: true },
    trap: {
      power: turretPower(t.id, p, warnings),
      trigger: 'initiative',
      disarmDc: p.disarmDc,
      disarmSkill: 'Thievery',
      armed: true,
      attackBonus: p.attackBonus,
    },
  };
}

// ── The conversion ────────────────────────────────────────────────────────

const WARD_LABEL = 'Delve Ward';
const WARD_NAME = 'Ward-stone';
const TURRET_LABEL = 'Delve Turret';

export function mapToEncounter(
  map: ForgeMapInput,
  opts: {
    hazardDamage?: { amount: number; type: string };
    wardBuff?: number;
    alerted?: boolean;
    skipTokenIds?: string[];
  } = {},
): MapConversion {
  const { battlefield, warnings } = mapToBattlefield(map, opts);
  const skip = new Set(opts.skipTokenIds ?? []);
  const roomIds: Record<string, string> = {};
  for (const r of map.rooms ?? []) roomIds[String(r.id)] = `room-${r.id}`;

  const roomOfCell = new Map<string, string>();
  for (const r of battlefield.rooms) for (const k of r.cells) if (!roomOfCell.has(k)) roomOfCell.set(k, r.id);
  const roomById = new Map(battlefield.rooms.map(r => [r.id, r]));

  const monsters: MonsterSetup[] = [];
  const objects: EncounterObject[] = [];
  const seenIds = new Set<string>();

  // ── Tokens: monsters, and the Ward-stone objective ──
  for (const t of map.tokens ?? []) {
    if (skip.has(t.id)) continue;
    const isWard = t.encounterLabel === WARD_LABEL || t.name === WARD_NAME;
    // Turret traps carry no statblock: their whole shape rides in trapData.
    if (t.encounterLabel === TURRET_LABEL) {
      const p = turretPayloadOf(t.trapData, t.id, warnings);
      if (!p) { warnings.push(`turret ${t.id} (${t.name}): no turret payload — skipped`); continue; }
      if (seenIds.has(t.id)) { warnings.push(`turret ${t.id}: duplicate id — skipped`); continue; }
      if (integerLike(t.id)) warnings.push(`turret ${t.id}: integer-like id (the engine rejects these)`);
      seenIds.add(t.id);
      objects.push(turretObject(t, p, roomOfCell.get(keyOf(t.x, t.y)) ?? null, warnings));
      continue;
    }
    if (!isWard) {
      if (t.alignment === 'ally' || t.isPlayerControlled || t.characterId) continue;
    }
    if (!t.monsterData) {
      if (!isWard) warnings.push(`token ${t.id} (${t.name}): no statblock — skipped`);
      continue;
    }
    if (seenIds.has(t.id)) { warnings.push(`token ${t.id}: duplicate id — skipped`); continue; }
    let parsed: Monster;
    try {
      parsed = JSON.parse(t.monsterData) as Monster;
    } catch (e) {
      warnings.push(`token ${t.id} (${t.name}): unreadable statblock — ${(e as Error).message}`);
      continue;
    }
    // 0.8.348: a patrol stands in a passage, but it is its home room's garrison (the room's credit waits on it, and
    // the room wakes with it).
    const home = t.patrol ? `room-${t.patrol.homeRoomId}` : null;
    const roomId = home && roomById.has(home) ? home : (roomOfCell.get(keyOf(t.x, t.y)) ?? null);

    if (isWard) {
      const maxHp = t.maxHp ?? parsed.hp ?? 1;
      const hp = t.currentHp ?? maxHp;
      seenIds.add(t.id);
      if (integerLike(t.id)) warnings.push(`ward ${t.id}: integer-like id (the engine rejects these)`);
      objects.push({
        id: t.id,
        kind: 'ward',
        label: t.name,
        cells: [{ x: t.x, y: t.y }],
        hidden: false,
        hp, maxHp,
        defenses: {
          ac: parsed.ac ?? 10,
          fort: parsed.fortitude ?? 10,
          ref: parsed.reflex ?? 10,
          will: parsed.will ?? 10,
        },
        buff: { attack: opts.wardBuff ?? 1, side: 'enemy' },
        roomId,
        xp: 0,
      });
      continue;
    }

    let setup: MonsterSetup;
    try {
      setup = monsterSetupFrom(parsed, {
        id: t.id,
        name: t.name,
        pos: { x: t.x, y: t.y, elev: t.elevation ?? 0 },
        roomId,
        alerted: opts.alerted ?? false,
        // token.hidden is the DM's fog flag, not stealth.
        hidden: false,
      });
    } catch (e) {
      warnings.push(`token ${t.id} (${t.name}): statblock would not compile — ${(e as Error).message}`);
      continue;
    }
    if (integerLike(t.id)) warnings.push(`token ${t.id}: integer-like id (the engine rejects these)`);
    if (t.patrol && t.patrol.route.length >= 2) {
      const route = t.patrol.route.map(c => ({ x: c.x, y: c.y }));
      const i = route.findIndex(c => c.x === t.x && c.y === t.y);
      setup.patrol = { route, i: i < 0 ? 0 : i, dir: 1, ...(t.patrol.squeeze ? { squeeze: true } : {}) };
      if (i < 0) warnings.push(`token ${t.id} (${t.name}): patrol route does not start on its square`);
    }
    seenIds.add(t.id);
    monsters.push(setup);
    if (roomId) {
      const room = roomById.get(roomId);
      if (room && !room.members.includes(t.id)) room.members.push(t.id);
    }
  }

  // ── Traps ──
  for (const tr of map.traps ?? []) {
    if (!tr.proving) {
      warnings.push(`trap ${tr.id} (${tr.name}): no proving automation — skipped`);
      continue;
    }
    if (seenIds.has(tr.id)) { warnings.push(`trap ${tr.id}: duplicate id — skipped`); continue; }
    if (integerLike(tr.id)) warnings.push(`trap ${tr.id}: integer-like id (the engine rejects these)`);
    seenIds.add(tr.id);
    const w = Math.max(1, tr.w ?? 1), h = Math.max(1, tr.h ?? 1);
    const cells: Cell[] = [];
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) cells.push({ x: tr.x + dx, y: tr.y + dy });
    objects.push({
      id: tr.id,
      kind: 'trap',
      label: tr.name,
      cells,
      hidden: true,
      perceptionDc: tr.proving.perceptionDc,
      roomId: roomOfCell.get(keyOf(tr.x, tr.y)) ?? null,
      xp: tr.proving.xp,
      data: { level: tr.proving.level },
      trap: {
        power: trapPower(tr.id, tr.proving, warnings),
        trigger: 'plate',
        disarmDc: tr.proving.disarmDc,
        disarmSkill: 'Thievery',
        armed: true,
        oneShot: true,
        attackBonus: tr.proving.attackBonus,
      },
    });
  }

  return { battlefield, monsters, objects, warnings, roomIds };
}

// ── Playability diagnostics ───────────────────────────────────────────────

/**
 * Every cell a walker can reach from `from` over the CONVERTED terrain,
 * using the engine's own step rule (blocked tiles, wall segments, no
 * corner-cutting). Doors count as passable by default — a delve party can
 * open, pick or force one — pass `doorsOpen: false` to respect their
 * current state instead. Creatures are ignored: this is terrain only.
 *
 * The sim battery and the live host both need this BEFORE a run starts: a
 * generated map whose fight rooms are walled off from the entrance is a
 * softlock, and better caught here than by a party that cannot advance.
 */
export function reachableFrom(
  bf: Battlefield, from: Cell, opts: { doorsOpen?: boolean } = {},
): Set<string> {
  const scan: Battlefield = opts.doorsOpen === false
    ? bf
    : { ...bf, doors: bf.doors.map(d => ({ ...d, state: 'open' as const })) };
  const t = buildTerrain(scan);
  const start = keyOf(from.x, from.y);
  const seen = new Set<string>([start]);
  const queue: Cell[] = [{ x: from.x, y: from.y }];
  while (queue.length) {
    const c = queue.shift() as Cell;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const n = { x: c.x + dx, y: c.y + dy };
        const k = keyOf(n.x, n.y);
        if (seen.has(k)) continue;
        if (stepBlocked(t, c, n)) continue;
        seen.add(k);
        queue.push(n);
      }
    }
  }
  return seen;
}

/**
 * S10 (D1, decision 1a): ward every door of `roomId` (the finale) until `untilCleared` (the main rooms) are
 * cleared — but only when sealing those doors keeps every one of those rooms reachable from `from`, so a
 * finale that happens to be a through-room never bars the way to a room the ward waits on. Mutates the doors
 * in place; returns the warded door ids, or none with the reason.
 */
export function wardRoomDoors(
  bf: Battlefield, roomId: string, untilCleared: string[], from: Cell,
): { warded: string[]; reason: string | null } {
  const doors = bf.doors.filter(d => d.rooms?.includes(roomId) && d.state !== 'open');
  if (!doors.length) return { warded: [], reason: `no door of ${roomId} to ward` };
  const sealed = new Set(doors.map(d => d.id));
  // The reachability scan with the finale's doors as walls and every other door open.
  const scan: Battlefield = { ...bf, doors: bf.doors.map(d => ({ ...d, state: sealed.has(d.id) ? 'locked' as const : 'open' as const })) };
  const cut = new Set(unreachableRooms(scan, from, { doorsOpen: false }));
  const barred = untilCleared.filter(r => r !== roomId && cut.has(r));
  if (barred.length) return { warded: [], reason: `sealing ${roomId} would bar ${barred.join(', ')}` };
  for (const d of doors) d.warded = { untilCleared: untilCleared.filter(r => r !== roomId) };
  return { warded: doors.map(d => d.id), reason: null };
}

/** Engine room ids with not one cell reachable from `from` (softlock check). */
export function unreachableRooms(
  bf: Battlefield, from: Cell, opts: { doorsOpen?: boolean } = {},
): string[] {
  const seen = reachableFrom(bf, from, opts);
  return bf.rooms.filter(r => !r.cells.some(k => seen.has(k))).map(r => r.id);
}

// ── EncounterSetup ────────────────────────────────────────────────────────

/** Delve defaults (Proving Grounds): the dungeon is the DM. */
export function delveOptions(over: Partial<EncounterOptions> = {}): EncounterOptions {
  return {
    mode: 'delve',
    exploration: true,
    knockOutPolicy: 'kill',
    reactionWindowMs: 0,
    autoPlayerReactions: true,
    autoWipe: true,
    stalemateRounds: 6,
    maxRounds: 200,
    ...over,
    autoRolls: {
      saves: true, deathSaves: true, recharge: true, initiative: true,
      ...(over.autoRolls ?? {}),
    },
  };
}

export function mapToEncounterSetup(
  map: ForgeMapInput,
  opts: {
    seed: number;
    /** Heroes and party-side companions (MonsterSetups with side 'party'). */
    party: CombatantSetup[];
    options?: Partial<EncounterOptions>;
    hazardDamage?: { amount: number; type: string };
    wardBuff?: number;
    alerted?: boolean;
    skipTokenIds?: string[];
    /** Delve objects the map does not carry (the hidden-door spot). */
    extraObjects?: EncounterObject[];
  },
): EncounterSetup {
  const conv = mapToEncounter(map, {
    ...(opts.hazardDamage ? { hazardDamage: opts.hazardDamage } : {}),
    ...(opts.wardBuff != null ? { wardBuff: opts.wardBuff } : {}),
    ...(opts.alerted != null ? { alerted: opts.alerted } : {}),
    ...(opts.skipTokenIds ? { skipTokenIds: opts.skipTokenIds } : {}),
  });
  return {
    seed: opts.seed,
    battlefield: conv.battlefield,
    combatants: [...opts.party, ...conv.monsters],
    objects: [...conv.objects, ...(opts.extraObjects ?? [])],
    options: delveOptions(opts.options ?? {}),
  };
}
