/**
 * Proving Grounds — seeded delve builder (client side).
 *
 * One seed → the same three-room delve for everyone: Forge layout +
 * composition are already pure+seeded; this module adds the two pieces
 * they lacked for reproducibility, (1) per-room encounter slots budgeted
 * with the real 4e math (the composer spreads ONE budget dungeon-wide;
 * a delve wants each room to be its own tier-banded fight) and (2) SEEDED
 * monster/item population — deterministic pool queries (ORDER BY id under
 * the hood) picked with the run's rng, replacing the server-side
 * `ORDER BY random()` path the Map Editor's forge uses.
 *
 * The host builds the delve at run start, saves it as an editorMaps doc,
 * and shares it to the run campaign — the VTT then loads it through the
 * exact same door every DM-made map walks through.
 *
 * DELVE_GEN_VERSION stamps every run: verification only replays runs whose
 * generator version matches, so future Forge tweaks can't re-shape history.
 *
 * v1 scope, on purpose: no prop dressing (needs live editor textures), no
 * map traps (trap automation without a DM needs statblock wiring — noted
 * fast-follow), fog off (hidden tokens already gate room spoilers).
 */

import type { Monster, MonsterGroupRole } from '@heroic4e/shared';
import { mulberry32, seedFrom } from '@heroic4e/shared/proving/rng.js';
import { kitEligible, roomSlots, sideChamberSlots } from '@heroic4e/shared/proving/budget.js';
import { delvePlan, pickDelveTheme } from '@heroic4e/shared/proving/delveLayout.js';
import { gauntletGenVersionFor } from '@heroic4e/shared/proving/runTypes.js';
import { doorEdgesOf, mapToBattlefield } from '@heroic4e/shared/proving/mapToEncounter.js';
import { beatInEarshot, earshotOf, patrolJoinCap, PATROL_JOIN_SHARE, quietPrefix, type PatrolBudget, type PatrolBudgetRoom } from '@heroic4e/shared/proving/patrolEarshot1106.js';
import { levelBand } from '@heroic4e/shared/proving/budget.js';
import { layLedgeRoom } from '@heroic4e/shared/proving/ledgeRoom1106.js';
import { compileMonster } from '@heroic4e/shared/combat/compileMonster.js';
import { type DungeonPlan, type DungeonSetting, type DungeonStyle, type PlanRoom } from '../engine/dungeonGen.js';
import {
  composeDungeon, floorReachable, itemPrice, populateDungeon,
  type ComposedDungeon, type ForgeFetchers, type ForgeOptions,
} from '../engine/dungeonComposer.js';
import { calculateXP } from '../engine/monsterMath.js';
import { stepCrossesWall } from '../engine/measurePath.js';
import { parseCompendiumMonster } from '../utils/compendiumMonster.js';
import type { EditorMapData } from '../api/editorMaps.js';
import { CREATURE_SIZE_CELLS, type MapToken, type MapTrap } from '../engine/types.js';

/** 0.8.303: every square under a token — a Large monster covers four, not one (its anchor). */
function tokenFootprint(t: { x: number; y: number; size?: string }): string[] {
  const n = CREATURE_SIZE_CELLS[(t.size ?? 'medium') as keyof typeof CREATURE_SIZE_CELLS] ?? 1;
  const out: string[] = [];
  for (let dx = 0; dx < n; dx++) for (let dy = 0; dy < n; dy++) out.push(`${t.x + dx},${t.y + dy}`);
  return out;
}
import { tierConfig, type ProvingTier } from './tiers.js';
import {
  TRAP_ARCHETYPES, TRAPS_PER_TIER, TURRETS_PER_TIER,
  makeDelveTrap, makeDelveTurret, pickTrapArchetypes, pickTurretArchetypes, turretPayload,
} from './traps.js';
import { pickChallenge } from './challenges.js';

// v2: wall-mass band stripped (classic floors-on-black look — the bright
// brick read as hallways under LoS fog and hid the real paths).
// v3: room body floor — thin rooms pad to 4 bodies with level minions
// (solo-boss rooms exempt); a lone sight-gated guard felt like an empty
// dungeon at solo low level.
// v4: room features (wave 2) — every combat room seeds a little
// battlefield: difficult terrain that slows, cover worth standing behind,
// and sometimes hindering terrain you can be shoved into. Bare rooms were
// checkers on an empty board (SOLO-PLAY-SPEC DLV-4).
// v5: party-honest budgets (ENCOUNTER-ENGINE-PLAN §3.18) — room slots come
// from the shared budget doctrine (small-party multipliers, non-minion and
// minion caps, body floors, elite-not-solo finales for parties of 1–2,
// side chamber scaled to the party); population prefers kits the engine
// runs at 100% and refuses stun/dominate kits for parties of 1–2. The
// 0-clears-in-72h week was a partySize:4 budget served to solo heroes.
// v6: turret traps (Session F) — a veteran finale, and a legend finale +
// side chamber, gain an initiative-trap TOKEN, which also takes a floor
// cell out of the feature/hazard/plate pools, so old seeds lay out
// differently from here.
// v7: S10 — doors sit across corridor ends (dungeonGen step 5, D3); the finale is a room whose sealing keeps
// rooms 1 and 2 reachable, so its doors can be WARDED until they are cleared (D1); the generator lives in
// shared and the server regenerates the layout at submit (D8). Old seeds lay out differently from here.
// v8: door seal (hotfix 2026-09-12) — every door is a CUT or it is not a door.
// The composer now walls the mouths a door was supposed to be the only way through, merges a second leaf of
// the same mouth into wall, and drops a door it cannot make honest (a generation note says which). 12.81% of
// the doors a delve laid — 14,776 of 115,356 over a 7,200-delve sweep — sealed nothing before this; among
// them 408 warded finale doors and 936 of the locked side-chamber doors the skill surface rests on. Walls and
// door ids shift, so old seeds lay out differently from here; ROOM FLOOR does not move, which is what keeps
// v7 and v8 records replaying against the same delvePlan(seed) (provenance.ts).
// v9: door seal, second pass (hotfix 2026-09-12, after 0.8.268 shipped v8). v8 walked the doors that EXISTED,
// so a room whose whole boundary was open cave mouth was never visited. At 300 gen-net seeds (27,000 delves)
// that left 27 rooms reachable from the spawn with every door shut, 3 combat rooms the row-8 rule could not
// name a way into, and 3 finales wardRoomDoors refused for want of a door. Every CONTIGUOUS opening in a
// room's boundary now gets a door of its own before the repair ladder runs. Walls and door ids shift again for
// existing seeds; ROOM FLOOR still does not move, so v7, v8 and v9 records all replay against the same
// delvePlan(seed) (provenance.ts) and PROVENANCE_MIN_GEN_VERSION stays 7.
// v10: bigger rooms (0.8.314, "delve rooms are cramped for a ranged character"). A room
// was 3-8 by 3-6, about 22 squares, so a controller with a 10-square attack stood inside its own burst from
// anywhere in it. v10 lays 5-10 by 4-8 rooms — about 41 squares — on a 46x34 grid instead of 38x28, so the same
// 8-11 rooms fit with the same wall band (400 seeds: 9.42 rooms placed against v9's 9.47, none below 8). ROOM
// FLOOR MOVES, which v7-v9 never did, so `delvePlan` now takes the RUN's generator version and provenance.ts
// passes the record's own — every existing record still verifies against the layout its seed laid, and
// PROVENANCE_MIN_GEN_VERSION stays 7. NOT in v10: two-square doors and two-wide corridors. A door is one wall
// segment with a half-cell aperture everywhere it is read (the seal ladder, wardRoomDoors, door reach, the door
// pill, measurePath's aperture test) — widening one is a change to the door model, not to the generator.
// v11: SETTINGS and DOUBLE DOORS (0.8.317; the maintainer: "a cave … non uniform pathways that may be 1 to 4 width …
// a building thats smaller might have single to 2 wide hallways with single doors but a bigger mansion type
// setting might have only double door entrances and 2 to 4 wide hallways and much bigger rooms with more
// furniture"). The seed's theme picks a setting (`delveSettingFor`): a CAVE lays blob chambers and meandering
// passages whose width wanders between 1 and 4, each entrance a single or a double door (no open mouths — a
// DM-less delve's doors are its reveal beats and its wards); a small BUILDING lays v10-size rooms, 1–2 wide
// hallways and single doors; a MANOR lays
// rooms about twice that on a 70×52 grid, 2–4 wide hallways and a double door at every entrance, with more cover
// in its fight rooms. A double door is ONE door on a two-square wall (`DoorSegment.span` 2, the engine's
// `DoorDef.edges`). ROOM FLOOR moves again, so `delvePlan(seed, 11)` is its own layout and v7–v10 records still
// verify against theirs; PROVENANCE_MIN_GEN_VERSION stays 7.
// v12: DOORS ACROSS THEIR PASSAGES (0.8.348, lane G-GEN; the maintainer's .239 note "a corridor door placed beside the
// corridor instead of across it"). Measured over 400 v11 seeds: 3.4% of a small building's doors and 15% of a cave's
// had rock right behind them — the hallway's elbow sat against the room's wall and the door stood in the side of a
// passage running past — and 53% of a building's doors were one leaf in a two-wide hallway's end with wall beside it.
// v12 takes the L whose legs enter and leave every room straight, puts each door on a leaf the passage runs straight
// out from for two squares (carrying the passage one square further where a cave brushes a chamber), folds a cave
// passage square that touches nothing but its own chamber into the chamber, and sizes every door to the passage that
// reaches it: one wide → a single door, two or more → a double. A small building's hallways are one wide except on a
// share of the connections between two large rooms (`V12_LARGE_ROOM`, `V12_WIDE_HALL_SHARE`), so heroic maps stay
// tight. 400 seeds: 0 doors off their passage's axis (v11: 335). ROOM FLOOR moves for some seeds (the folded squares,
// the elbows), so `delvePlan(seed, 12)` is its own layout and v7–v11 records still verify against theirs;
// PROVENANCE_MIN_GEN_VERSION stays 7. A Gauntlet week takes v12 only from its row in GAUNTLET_GEN_VERSIONS.
//
// v13 (0.8.351, lane O-GEN): v12's layout with a small building's SHARED-MOUTH doors addressed — 148 of 3,410 building
// single doors over 400 v12 seeds had another passage square of the same room's mouth beside the leaf (37 of them a
// second straight run: two hallways meeting just outside the room). v13 takes, of two equally straight L routes, the one
// that runs fewer squares along a room's wall, and makes a single door whose neighbouring leaf faces straight down a run
// of its own a double door across both: 69 left (0 parallel runs) — each a hallway running along the room's wall to its
// door, a carving shape placement cannot change (`npx tsx scripts/audit-delve-gen.mjs`). Caves and manors lay exactly
// what v12 lays. New delves also spread their PATROLS over any of the three rooms and may send a Large walker down a
// hall wide enough for it (see the patrol block in `buildDelve`), and the objective is USED, not just reached.
//
// v14 (0.8.353, lane O-GEN2): v13 with a small building's hallways CARVED a square of rock clear of the rooms they pass
// (shared/proving/dungeonGen.ts `clearHall`): the 69 single doors of 3,404 whose mouth a hall running along the room's
// wall shared (400 v13 seeds) — see the lane report for the before/after audit. Caves and manors lay exactly what v13
// lays. A Large patrol walker whose room's hall is one wide now squeezes down it (`patrol.squeeze`; the engine walks it
// at half pace with the `squeezing` condition) instead of getting no beat. The objective carries its XP (a minor quest:
// one standard monster of the party's level) from v13 on. Gauntlet: v14 from W48 (GAUNTLET_GEN_VERSIONS).
//
// v15 (0.8.353, lane O-FLOW-UX2): one combat room gets a LEDGE (the two rows along one wall raised two squares) and a FOG
// BANK across its middle that blocks sight at the ground level only (shared/proving/ledgeRoom1106.ts) — the room where
// height decides what you see. Laid last, from its own stream, so every other square a v15 build lays is v14's.
// Gauntlet: v15 from W49 (GAUNTLET_GEN_VERSIONS).
export const DELVE_GEN_VERSION = 15;

// The theme/style pairings live in shared (delveLayout.ts, S10 D8): the server rolls the same theme and plan
// from the seed at submit to check the record's layout is the seed's.

/** v11: one line for the run log at Start — what kind of place the party walks into. */
export const DELVE_SETTING_LINES: Record<DungeonSetting, string> = {
  cave: 'A cave: the passages narrow and widen as they wind, and every chamber lies behind a door, some of them double.',
  building: 'A small building: narrow hallways and single doors.',
  manor: 'A manor: wide halls, double doors and furnished rooms.',
};

/**
 * 0.8.317: the generator version a RUN is laid out with — never simply the newest one.
 *  · a Gauntlet run takes its week's pinned version (`gauntletGenVersionFor`), so one week is one dungeon;
 *  · any other run keeps the version it was created with (stamped on the campaign at creation), so a lobby made
 *    before a release is still that release's dungeon when it starts;
 *  · a brand-new run (nothing stamped yet) takes DELVE_GEN_VERSION.
 */
export function delveGenVersionForRun(pb: { mode?: string | null; weekId?: string | null; delveGenVersion?: number | null }): number {
  if (pb.mode === 'gauntlet' && pb.weekId) {
    const pinned = gauntletGenVersionFor(pb.weekId);
    if (pinned != null) return pinned;
  }
  return pb.delveGenVersion && pb.delveGenVersion > 0 ? pb.delveGenVersion : DELVE_GEN_VERSION;
}

export interface DelveRoomPlan {
  order: 1 | 2 | 3;
  roomId: number;
  label: string;
  difficulty: 'easy' | 'standard' | 'hard';
  tokenIds: string[];
  xp: number;
  loot: Array<{ name: string; note?: string }>;
}

export interface BuiltDelve {
  mapData: EditorMapData;
  rooms: DelveRoomPlan[];
  totalXp: number;
  themeId: string;
  style: DungeonStyle;
  /** Cells the party spawns on (entrance room floor). */
  spawnCells: Array<{ x: number; y: number }>;
  delveGenVersion: number;
  /** v11+: the kind of place the delve is (cave, small building, manor). Absent on older generators. */
  setting?: DungeonSetting;
  /** Optional side chamber: bonus fight off the path (never required). */
  side: { roomId: number; tokenIds: string[]; xp: number } | null;
  /** Optional secret treasure room: its door is HELD OUT of the map and
   *  materializes on a passive-Perception find near `at`. */
  secret: {
    roomId: number; cells: string[]; door: Record<string, unknown>;
    doorId: string; at: { x: number; y: number }; dc: number; xp: number;
  } | null;
  /** 0.8.348 (v12+): the run's optional objective — a spare room to reach (see `objectiveRoom`). Null when the build
   *  had no spare room for it or the option was off; absent on builds before v12. */
  objective?: {
    roomId: number; kind: 'altar' | 'prisoner' | 'chest' | 'lever'; name: string; line: string; cells: string[]; at: { x: number; y: number };
    /** 0.8.351 (v13): used, not just reached — an engine object on `at` (`DELVE_OBJECTIVE_ID`), the treasure inside. */
    usable?: boolean;
    /** 0.8.353 (lane O-GEN2): the XP it pays when used — a minor quest, one standard monster of the party's level. */
    xp?: number;
    treasure?: Array<{ name: string; note?: string; entryId?: string | null; internalId?: string | null; level?: number | null; magicItemType?: string | null; itemSlot?: string | null }>;
  } | null;
  /** 0.8.348 (v12+): the patrol drawn from room 2's garrison — token ids and the passage squares they walk. From v13 the
   *  first of `patrols`. */
  patrol?: DelvePatrol | null;
  /** 0.8.351 (v13): every patrol of the delve — up to two rooms, any of the three — each walker on its own route. */
  patrols?: DelvePatrol[];
  /** 0.8.353 (v15, lane O-GEN3; decision 17): what the generator did to keep a patrol in earshot of room 1's fight under
   *  its share of room 1's XP (`patrolEarshot1106.ts`). Absent before v15. */
  patrolBudget?: PatrolBudget;
  /** Skill challenge barring the way to room 3 (complexity 1). */
  challenge: {
    key: string; name: string; flavor: string;
    skills: string[]; dc: number; xp: number;
  };
  /** Finale objective: destroy the Ward-stone to drop the +1 it grants. */
  ward: { tokenId: string; xp: number } | null;
  /** 0.8.353 (v15, lane O-FLOW-UX2): the room with a ledge and a ground-level fog bank (`mapData.elevations` /
   *  `mapData.fogBanks` carry them to the map and the engine). Null when no combat room fits one; absent before v15. */
  ledge?: { roomId: number; side: 'north' | 'south' | 'west' | 'east'; ledgeCells: number; fogCells: number } | null;
  /** Initiative traps (veteran/legend): they act every round and can be
   *  broken or disarmed. Tokens, never room members. */
  turrets: Array<{ tokenId: string; roomId: number; name: string; xp: number }>;
  /** Every plan room's floor cells (engine RoomDefs, population at Start,
   *  the sim's map→encounter conversion). Combat rooms, the side chamber,
   *  the entrance and spare rooms alike; `kind` is the generator's. */
  roomCells: Array<{ id: number; cells: string[]; kind: string; depth: number }>;
  /** What the generator had to say about the map it could not fix cleanly —
   *  today, doors the seal pass dropped because no honest repair made them a
   *  cut (v8). Empty on almost every seed; surfaced in the run log so a
   *  missing door reads as a decision, not a bug. */
  genNotes: string[];
}

// ── Seeded population fetchers ──────────────────────────────

// api/client reads import.meta.env at module load (Vite-coupled). The
// headless gen net (scripts/net-delve-gen.mjs) imports THIS module in
// Node with stub fetchers, so the live api loads lazily on first use.
const liveApi = () => import('../api/client.js').then(m => m.api);

interface PoolEntry { id: string; name: string; level?: number | null }

/** Deterministic monster pools: one LIST query per (band, groupRole) —
 *  server orders by name then id, both stable — then seeded picks walk the
 *  pool. Conversion + eligibility happen per candidate: a monster with no
 *  usable standard attack is skipped, stun/dominate kits are refused for
 *  parties of one or two (§3.18), and the walk prefers a kit the engine
 *  automates at 100% (compileMonster coverage), settling for the best
 *  seen when the band offers none. */
export function makeSeededFetchers(seed: number, fetchOpts: { partySize?: number } = {}): ForgeFetchers & { poolMisses: string[] } {
  const rng = mulberry32(seedFrom(seed, 'population'));
  const pools = new Map<string, Promise<PoolEntry[]>>();
  const usedIds = new Set<string>();
  const poolMisses: string[] = [];
  const partySize = fetchOpts.partySize ?? 4;

  function poolFor(levelMin: number, levelMax: number, groupRole: string): Promise<PoolEntry[]> {
    const cap = groupRole.charAt(0).toUpperCase() + groupRole.slice(1);
    const key = `${levelMin}-${levelMax}-${cap}`;
    let p = pools.get(key);
    if (!p) {
      p = liveApi().then(api => api.getEntries({
        category: 'monster',
        level_min: Math.max(1, levelMin), level_max: Math.min(40, levelMax),
        include: { groupRole: [cap] },
        limit: 60,
      })).then(res => (res.items ?? []) as PoolEntry[]).catch(() => []);
      pools.set(key, p);
    }
    return p;
  }

  function isRunnable(m: Monster | null): m is Monster {
    return !!m && kitEligible(m, partySize);
  }

  function coverageOf(m: Monster): number {
    try { return compileMonster(m).coverage.score; } catch { return 0; }
  }

  return {
    poolMisses,
    async randomMonster(levelMin, levelMax, groupRole) {
      const pool = [...await poolFor(levelMin, levelMax, groupRole)];
      // Seeded walk without replacement (delve variety), wrapping to reuse
      // only when the band is thin.
      const fresh = pool.filter(e => !usedIds.has(e.id));
      const candidates = fresh.length > 0 ? fresh : pool;
      let guard = 0;
      let best: { id: string; m: Monster; score: number } | null = null;
      while (candidates.length > 0 && guard < 8) {
        const idx = Math.floor(rng() * candidates.length);
        const picked = candidates.splice(idx, 1)[0];
        guard++;
        try {
          const detail = await (await liveApi()).getEntry(picked.id);
          const m = parseCompendiumMonster(detail.entry as Parameters<typeof parseCompendiumMonster>[0]);
          if (isRunnable(m)) {
            const score = coverageOf(m);
            if (score >= 0.999) { usedIds.add(picked.id); return m; }
            if (!best || score > best.score) best = { id: picked.id, m, score };
            continue;
          }
          poolMisses.push(picked.name);
        } catch {
          poolMisses.push(picked.name);
        }
      }
      if (best) { usedIds.add(best.id); return best.m; }
      return null; // populateDungeon falls back to generateQuickMonster (seeded)
    },
    async randomItem(level) {
      const res = await liveApi().then(api => api.getEntries({
        category: 'item', level_min: level, level_max: level, limit: 40,
      })).catch(() => null);
      const items = (res?.items ?? []) as PoolEntry[];
      if (items.length === 0) return null;
      const hit = items[Math.floor(rng() * items.length)];
      // 0.8.353 (lane O-GEN2): the entry's ids and slot come along (no extra fetch, no extra roll).
      const row = hit as PoolEntry & { internalId?: string | null; magicItemType?: string | null; itemSlot?: string | null };
      return hit?.name ? {
        name: hit.name, level: hit.level ?? level,
        ...(row.id ? { entryId: row.id } : {}), ...(row.internalId ? { internalId: row.internalId } : {}),
        ...(row.magicItemType ? { magicItemType: row.magicItemType } : {}), ...(row.itemSlot ? { itemSlot: row.itemSlot } : {}),
      } : null;
    },
  };
}

// ── Per-room slot budgeting ─────────────────────────────────
// The slot plan is the shared doctrine (`roomSlots` in
// @heroic4e/shared/proving/budget.ts): party-honest budgets, the
// small-party caps and floors, elite finales. The sim battery builds its
// delves from the SAME function, so the clear rates it measures are the
// shapes a tester meets.

/** The three combat rooms: spread by depth, deepest last (the finale —
 *  prefer the lair when the layout grew one). */
function pickCombatRooms(plan: DungeonPlan, partySize: number, composed?: ComposedDungeon): [PlanRoom, PlanRoom, PlanRoom] {
  // A fight room must hold its garrison: a party of four at hard budgets
  // fields five standards plus a minion pack, and populateDungeon drops
  // what does not fit. Prefer rooms with floor for the bodies; fall back
  // to every room when the layout is all closets.
  const minCells = Math.max(12, 8 + 4 * Math.max(1, partySize));
  const all = [...plan.rooms].filter(r => r.kind !== 'entrance');
  const roomy = all.filter(r => r.cells.length >= minCells);
  // Too few roomy rooms: take the three largest instead of the closets.
  const pool = roomy.length >= 3 ? roomy : [...all].sort((a, b) => b.cells.length - a.cells.length || a.id - b.id).slice(0, Math.max(3, roomy.length));
  const rooms = pool.sort((a, b) => a.depth - b.depth || a.id - b.id);
  const pickAround = (finale: PlanRoom): [PlanRoom, PlanRoom, PlanRoom] => {
    const rest = rooms.filter(r => r.id !== finale.id);
    const first = rest[Math.floor((rest.length - 1) * 0.25)] ?? rest[0] ?? finale;
    const midPool = rest.filter(r => r.id !== first.id);
    const second = midPool[Math.floor((midPool.length - 1) * 0.6)] ?? midPool[0] ?? finale;
    return [first, second, finale];
  };
  const lair = rooms.find(r => r.kind === 'lair');
  const preferred = lair ?? rooms[rooms.length - 1];
  if (!composed) return pickAround(preferred);
  // S10 (D1, decision 1a): the finale's doors are WARDED until rooms 1 and 2 are cleared, so the finale must
  // not be the way to either — with the finale's floor sealed, both must still be reachable from the entrance.
  // The lair first, then the deepest rooms, until one qualifies; the original pick stands when none does
  // (Start then skips the ward and says so).
  const entrance = plan.rooms.find(r => r.kind === 'entrance') ?? plan.rooms[0];
  const walkable = Object.keys(composed.tiles).filter(k => !composed.tiles[k].startsWith('wall:'));
  const wallById = new Map(composed.walls.map(w => [w.id, w]));
  const doorsOf = (room: PlanRoom): Set<string> => {
    const cells = new Set(room.cells);
    const out = new Set<string>();
    for (const d of composed.doors) {
      const w = wallById.get(d.wallId);
      if (!w) continue;
      // v11: every leaf of a double door (a single door is exactly the old flank math).
      const flanks = doorEdgesOf(w, d.position, 64, d.span).flatMap(e => [`${e.a.x},${e.a.y}`, `${e.b.x},${e.b.y}`]);
      if (flanks.some(k => cells.has(k))) out.add(d.wallId);
    }
    return out;
  };
  const sealable = (finale: PlanRoom): boolean => {
    const [first, second] = pickAround(finale);
    if (first.id === finale.id || second.id === finale.id) return false;
    const doorWalls = doorsOf(finale);
    if (!doorWalls.size) return false;
    // Seal exactly the finale's DOORS (their walls stay walls): the finale must drop out of reach — an open cave
    // mouth would keep it reachable and unwardable — while rooms 1 and 2 stay reachable.
    const doorsSealed = composed.doors.filter(d => !doorWalls.has(d.wallId));
    const seen = floorReachable({ walkable, walls: composed.walls, doors: doorsSealed, cellSize: 64, from: entrance.cells[0] });
    if (finale.cells.some(c => seen.has(c))) return false;
    return [first, second].every(room => room.cells.some(c => seen.has(c)));
  };
  const candidates = [preferred, ...[...rooms].reverse().filter(r => r.id !== preferred.id)];
  const finale = candidates.find(sealable) ?? preferred;
  return pickAround(finale);
}

// ── Composed → EditorMapData (no editor store required) ─────

function toEditorMapData(
  composed: ComposedDungeon,
  tokens: MapToken[],
  traps: MapTrap[],
  name: string,
  hostUid: string,
): EditorMapData {
  return {
    version: 2,
    meta: {
      name,
      createdBy: hostUid,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      visibility: 'shared',
      sharedWith: [],
      tags: ['Proving Grounds'],
    },
    grid: {
      width: composed.gridWidth,
      height: composed.gridHeight,
      cellSize: 64,
      feetPerSquare: 5,
      showGrid: true,
    },
    tiles: { ...composed.tiles },
    walls: JSON.parse(JSON.stringify(composed.walls)),
    // Trapped doors are OUT of v1 delves like every other trap surface —
    // with no DM the spring prompt had a player-clickable "skip" that
    // dodged the damage entirely (week 0).
    doors: (JSON.parse(JSON.stringify(composed.doors)) as ComposedDungeon['doors'])
      .map(({ isTrapped: _t, trapName: _n, trapNote: _o, ...door }) => door),
    objects: [],
    lights: [],
    effects: [],
    labels: JSON.parse(JSON.stringify(composed.labels)),
    terrainMarkers: JSON.parse(JSON.stringify(composed.terrainMarkers)),
    traps: JSON.parse(JSON.stringify(traps)),
    elevations: {},
    tokens: JSON.parse(JSON.stringify(tokens)),
    // Line-of-sight fog: the delve reveals itself as the party walks it —
    // layout, rooms, and monsters alike (a user could read the whole
    // dungeon and its first pack from the entrance). Closed doors block
    // sight, so opening one IS the reveal beat.
    fog: { mode: 'lineOfSight', revealedCells: [], exploredCells: [] },
    layers: [],
    lighting: { ambientColor: 0xffffff, ambientIntensity: 1 },
    smoothDiagonals: composed.smoothDiagonals,
  };
}

// ── The builder ─────────────────────────────────────────────

export interface BuildDelveOptions {
  seed: number;
  level: number;
  partySize: number;
  tier: ProvingTier;
  hostUid: string;
  name: string;
  fetchers?: ForgeFetchers;
  /** Weekly twist key (gauntlet, server-gated): each maps to a real knob
   *  here — 'teeming' (+2 minions per room), 'hardened' (+2×level HP);
   *  'lean-rations' rides the tier config at run creation. */
  twist?: string;
  /** 0.8.314: build the layout an OLDER generator laid. Live delves leave it alone and take
   *  DELVE_GEN_VERSION; the pinned layout regressions name the version their reported seed ran under, since
   *  v10 moved the room floor and their coordinates are that run's. */
  genVersion?: number;
  /** 0.8.348 (lane G-GEN, Session G roadmap): flag a spare room as the run's OPTIONAL OBJECTIVE — an altar, a
   *  prisoner or a chest the party reaches for the run card's "objective reached". Default: on from generator v12
   *  (practice delves and v12+ Gauntlet weeks), off before it so a recorded week keeps its map. Pass false to switch
   *  it off. Its own seeded stream: nothing else the build rolls moves with it. */
  objectiveRoom?: boolean;
  /** 0.8.348 (lane G-GEN, Session G roadmap): one or two of room 2's garrison PATROL the passage toward room 1 on
   *  the exploration clock and wake their room when they see the party. Default as `objectiveRoom` (v12+). */
  patrols?: boolean;
}

/** A delve patrol: its home room, its walkers and the route each walks (its own square first). */
export interface DelvePatrol {
  roomId: number;
  tokenIds: string[];
  route: Array<{ x: number; y: number }>;
  /** v13: each walker's own route (a second walker starts further along; a Large one walks its top-left square). */
  walkers?: Array<{ tokenId: string; route: Array<{ x: number; y: number }>; squeeze?: boolean }>;
}

/** 0.8.348: the optional objective a delve may carry (a room to reach; nothing to fight). */
export const DELVE_OBJECTIVES = [
  { kind: 'altar', name: 'the defiled altar', line: 'Reach the defiled altar.' },
  { kind: 'prisoner', name: 'the captive', line: 'Find the captive the garrison is holding.' },
  { kind: 'chest', name: 'the strongbox', line: 'Find the strongbox the garrison guards.' },
] as const;

/** 0.8.351 (generator v13, lane O-GEN; Nov 5 decision 10): an objective the party USES — a lever, an altar, a chest (and
 *  the captive's chains). Picked on the same seeded stream as v12's list, which v12 keeps. */
export const DELVE_OBJECTIVES_V13 = [
  { kind: 'altar', name: 'the defiled altar', line: 'Cleanse the defiled altar (stand beside it and Use it while exploring).' },
  { kind: 'prisoner', name: 'the captive', line: "Free the captive the garrison is holding (stand beside the chains and Use them while exploring)." },
  { kind: 'chest', name: 'the strongbox', line: 'Open the strongbox the garrison guards (stand beside it and Use it while exploring).' },
  { kind: 'lever', name: 'the old lever', line: 'Pull the old lever (stand beside it and Use it while exploring).' },
] as const;

export async function buildDelve(opts: BuildDelveOptions): Promise<BuiltDelve> {
  // 0.8.317: a tab older than the run cannot lay the run's dungeon — say so instead of laying another one.
  if ((opts.genVersion ?? DELVE_GEN_VERSION) > DELVE_GEN_VERSION) {
    throw new Error(`This delve is laid out by a newer version of the site (dungeon generator v${opts.genVersion}) — reload the page and try again.`);
  }
  const cfg = tierConfig(opts.tier);
  const themePick = pickDelveTheme(opts.seed);

  // S10 (D1, D8): the plan comes from shared — every crossing gets a door (the delve's doors are its reveal
  // beats under fog and, for the finale, its ward; a cave with open mouths could not be warded), and the server
  // regenerates this same plan from the seed at submit.
  const genVersion = opts.genVersion ?? DELVE_GEN_VERSION;
  const plan = delvePlan(opts.seed, genVersion);
  const forgeOpts: ForgeOptions = {
    themeId: themePick.themeId,
    furnish: 'sparse',
    partyLevel: opts.level,
    partySize: opts.partySize,
    difficulty: cfg.forgeDifficulty,
    cellSize: 64,
    // v9: the plan asks for a door at every crossing (delvePlan's `allDoors`),
    // but blob dilation grows mouths the plan never recorded a crossing for.
    // The composer closes that gap — every opening in a room's boundary gets a
    // door — because a DM-less delve has nobody to notice that a room's third
    // cave mouth was never doored.
    allRoomsDoored: true,
  };
  const composed = composeDungeon(plan, forgeOpts);

  // Strip the decorative wall-mass band. Under LoS fog the bright brick
  // tiles OUTSHONE the floors — the eye read solid rock as hallways and
  // couldn't find the real paths (the maintainer: "I'm not understanding how the
  // layout is working... confusing visually for human eyes"). The classic
  // crawl look instead: lit floors, gold wall outlines, door planks,
  // black rock everywhere else. Real walls are WallSegments — untouched.
  for (const key of Object.keys(composed.tiles)) {
    if (composed.tiles[key].startsWith('wall:')) delete composed.tiles[key];
  }
  // Cavern squeeze cracks (Tiny/Small only) are DM-table flavour: with no
  // DM to rule on them they block a Medium party, and the sim found a
  // lair reachable only through one. Delves keep their corridors open.
  composed.terrainMarkers = composed.terrainMarkers.filter(m => m.type !== 'squeeze');

  // Replace the composer's dungeon-wide slots with per-room delve budgets.
  const slotRng = mulberry32(seedFrom(opts.seed, 'slots', opts.tier, opts.partySize, opts.level));
  const [r1, r2, r3] = pickCombatRooms(plan, opts.partySize, composed);
  const roomOrder: Array<{ room: PlanRoom; difficulty: 'easy' | 'standard' | 'hard'; finale: boolean }> = [
    { room: r1, difficulty: cfg.roomDifficulties[0], finale: false },
    { room: r2, difficulty: cfg.roomDifficulties[1], finale: false },
    { room: r3, difficulty: cfg.roomDifficulties[2], finale: true },
  ];
  composed.encounterSlots = roomOrder.flatMap(({ room }, i) =>
    roomSlots({ level: opts.level, partySize: opts.partySize, tier: opts.tier, room: (i + 1) as 1 | 2 | 3, rng: slotRng })
      .map(s => ({ roomId: room.id, ...s })));
  // Twist: Teeming Week — every combat room crawls with two extra minions.
  if (opts.twist === 'teeming') {
    for (const { room } of roomOrder) {
      composed.encounterSlots.push({
        roomId: room.id, groupRole: 'minion',
        levelMin: opts.level, levelMax: opts.level + 1, count: 2,
      });
    }
  }

  // ── Side chamber + secret room picks (wave 2, DLV-3): the delve's
  // spare rooms become CHOICES. The side chamber is a small bonus fight
  // off the path (standard + minions, easy money, never required); the
  // secret room is a treasure closet whose door won't exist until found.
  const extraRng = mulberry32(seedFrom(opts.seed, 'extras'));
  const spareRooms = plan.rooms
    .filter(r => r.kind !== 'entrance' && r.id !== r1.id && r.id !== r2.id && r.id !== r3.id)
    .sort((a, b) => a.depth - b.depth || a.id - b.id);
  // The side chamber gets the delve's one lock, so it must never be a room
  // the path to a combat room runs THROUGH (its lock would bar the delve).
  const entranceRoomForGuard = plan.rooms.find(r => r.kind === 'entrance') ?? plan.rooms[0];
  const walkableForGuard = Object.keys(composed.tiles).filter(k => !composed.tiles[k].startsWith('wall:'));
  const offThePath = (r: PlanRoom): boolean => {
    const seen = floorReachable({ walkable: walkableForGuard, walls: composed.walls, doors: composed.doors, cellSize: 64, from: entranceRoomForGuard.cells[0], blocked: r.cells });
    return [r1, r2, r3].every(room => room.cells.some(c => seen.has(c)));
  };
  const sidePool = spareRooms.filter(offThePath);
  const sideRoom = sidePool.length > 0
    ? sidePool[Math.floor(extraRng() * sidePool.length)]
    : null;
  if (sideRoom) {
    composed.encounterSlots.push(
      ...sideChamberSlots({ level: opts.level, partySize: opts.partySize }).map(s => ({ roomId: sideRoom.id, ...s })),
    );
  }
  // Chests: keep only chests in combat rooms so loot rides room clears.
  const combatIds = new Set(roomOrder.map(r => r.room.id));
  composed.chests = composed.chests.filter(c => combatIds.has(c.roomId));

  // ── Room features (v4): every combat room seeds a little battlefield —
  // difficult terrain that slows (rubble, muck), cover worth standing
  // behind (the attack pipeline already applies its -2 both ways), and —
  // placed after monsters land, below — hindering terrain you can be
  // shoved into. Interior cells only, so doorways stay clean; a solo-boss
  // arena keeps its floor open except one difficult patch.
  const featRng = mulberry32(seedFrom(opts.seed, 'features'));
  const takenFeatureCells = new Set<string>();
  const interiorCells = (room: PlanRoom): string[] => {
    const inRoom = new Set(room.cells);
    return [...room.cells].filter(k => {
      if (!composed.tiles[k]) return false;
      const [x, y] = k.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (!inRoom.has(`${x + dx},${y + dy}`)) return false;
        }
      }
      return true;
    });
  };
  const placeBlob = (cells: string[], size: number, type: 'difficult' | 'cover' | 'hindering'): void => {
    const free = cells.filter(k => !takenFeatureCells.has(k));
    if (free.length === 0) return;
    const anchor = free[Math.floor(featRng() * free.length)];
    const blob = [anchor];
    const [ax, ay] = anchor.split(',').map(Number);
    const growth = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]
      .map(([dx, dy]) => `${ax + dx},${ay + dy}`)
      .filter(k => free.includes(k) && k !== anchor);
    while (blob.length < size && growth.length > 0) {
      blob.push(growth.splice(Math.floor(featRng() * growth.length), 1)[0]);
    }
    for (const k of blob) {
      takenFeatureCells.add(k);
      composed.terrainMarkers.push({ cell: k, type, visible: true });
    }
  };
  const soloArenas = new Set(
    composed.encounterSlots.filter(s => s.groupRole === 'solo').map(s => s.roomId));
  for (const { room } of roomOrder) {
    const cells = interiorCells(room);
    if (cells.length < 6) continue;                       // tiny rooms stay bare
    if (plan.setting === 'manor') {
      // v11: a manor's rooms are FURNISHED — a spill of toppled furniture, and a piece of cover (a table, a
      // shelf, a statue) for about every forty squares of open floor, two to five of them. A solo arena keeps
      // its floor open apart from the spill, as it always has.
      placeBlob(cells, 2 + Math.floor(featRng() * 2), 'difficult');
      if (!soloArenas.has(room.id)) {
        const pieces = Math.min(5, 2 + Math.floor(cells.length / 40));
        for (let i = 0; i < pieces; i++) placeBlob(cells, 1 + Math.floor(featRng() * 2), 'cover');
      }
      continue;
    }
    if (plan.setting === 'cave') {
      // v11: rubble and scree underfoot in two patches, and now and then a rock outcrop to hide behind.
      placeBlob(cells, 2 + Math.floor(featRng() * 2), 'difficult');
      placeBlob(cells, 1 + Math.floor(featRng() * 3), 'difficult');
      if (!soloArenas.has(room.id) && featRng() < 0.6) placeBlob(cells, 1 + Math.floor(featRng() * 2), 'cover');
      continue;
    }
    placeBlob(cells, 2 + Math.floor(featRng() * 3), 'difficult');
    if (!soloArenas.has(room.id) && featRng() < 0.75) {
      placeBlob(cells, 1 + Math.floor(featRng() * 2), 'cover');
    }
  }

  const fetchers = opts.fetchers ?? makeSeededFetchers(opts.seed, { partySize: opts.partySize });
  const populated = await populateDungeon(composed, forgeOpts, fetchers);

  // Room bookkeeping: assign each spawned token to its room by position.
  // Potion rooms (tier-set) add a Healing Potion to the spoils — treasure
  // the party USES this run (granted per hero at room clear).
  const rooms: DelveRoomPlan[] = roomOrder.map(({ room, difficulty }, i) => ({
    order: (i + 1) as 1 | 2 | 3,
    roomId: room.id,
    label: `Room ${i + 1}`,
    difficulty,
    tokenIds: [],
    xp: 0,
    loot: [
      ...(populated.chestItems.get(room.id) ?? []),
      ...(cfg.potionRooms.includes(i + 1)
        ? [{ name: 'Healing Potion (one each)', note: 'minor action — spend a surge to regain 10 hp' }]
        : []),
    ],
  }));
  const roomByCell = new Map<string, DelveRoomPlan>();
  for (let i = 0; i < roomOrder.length; i++) {
    for (const cell of roomOrder[i].room.cells) roomByCell.set(cell, rooms[i]);
  }
  const sideCells = new Set(sideRoom?.cells ?? []);
  const sideTokenIds: string[] = [];
  let sideXp = 0;
  for (const tok of populated.tokens) {
    const cellKey = `${tok.x},${tok.y}`;
    const room = roomByCell.get(cellKey);
    const inSide = !room && sideCells.has(cellKey);
    if (!room && !inSide) continue;
    tok.ownerId = opts.hostUid;
    try {
      const m = JSON.parse(tok.monsterData ?? '{}') as {
        level?: number; groupRole?: string; initiative?: number; portraitUrl?: string;
      };
      const xp = calculateXP(m.level ?? opts.level, (m.groupRole ?? 'standard') as MonsterGroupRole);
      // populateDungeon's token literal doesn't stamp these — without the
      // modifier every delve monster rolled initiative at +0.
      tok.initiativeModifier = m.initiative ?? 0;
      if (!tok.imageUrl && m.portraitUrl) tok.imageUrl = m.portraitUrl;
      if (room) {
        room.tokenIds.push(tok.id);
        room.xp += xp;
        tok.encounterLabel = `Delve ${room.label}`;
      } else {
        sideTokenIds.push(tok.id);
        sideXp += xp;
        tok.encounterLabel = 'Delve Side Chamber';
      }
    } catch { /* quick-monster tokens always parse; belt and braces */ }
  }
  // Tokens outside the delve's rooms (composer spillover) don't belong.
  const keptTokens = populated.tokens.filter(t =>
    roomByCell.has(`${t.x},${t.y}`) || sideCells.has(`${t.x},${t.y}`));

  // Twist: Hardened Foes — +2×level HP on every monster (minions stay 1).
  if (opts.twist === 'hardened') {
    for (const tok of keptTokens) {
      if (!tok.monsterData) continue;
      try {
        const m = JSON.parse(tok.monsterData) as { hp?: number; groupRole?: string; bloodiedValue?: number };
        if (/minion/i.test(m.groupRole ?? '') || (m.hp ?? 0) <= 1) continue;
        m.hp = (m.hp ?? 1) + 2 * opts.level;
        m.bloodiedValue = Math.floor((m.hp ?? 1) / 2);
        tok.monsterData = JSON.stringify(m);
        tok.maxHp = m.hp;
        tok.currentHp = m.hp;
      } catch { /* leave the statblock alone */ }
    }
  }

  // Finale objective (wave 2, DLV-10): veteran/legend delves sometimes
  // raise a WARD-STONE in room 3 — the monsters fight at +1 while it
  // stands, and shattering it (it's just a token with HP) pays bonus XP.
  // Kept OUT of the room's tokenIds: the room still clears on monsters
  // alone; the stone never joins initiative (label 'Delve Ward').
  let wardOut: BuiltDelve['ward'] = null;
  if ((opts.tier === 'veteran' || opts.tier === 'legend') && extraRng() < 0.5) {
    const finaleRoom = roomOrder[2].room;
    const cells = interiorCells(finaleRoom)
      .filter(k => !takenFeatureCells.has(k)
        && !keptTokens.some(t => `${t.x},${t.y}` === k));
    if (cells.length > 0) {
      const cell = cells[Math.floor(extraRng() * cells.length)];
      const [wx, wy] = cell.split(',').map(Number);
      const hp = 24 + 6 * opts.level;
      const wardId = `proving-ward-${opts.seed}`;
      takenFeatureCells.add(cell);
      keptTokens.push({
        id: wardId,
        name: 'Ward-stone',
        x: wx, y: wy,
        size: 'medium',
        color: 0x8a6bd1,
        initials: 'W',
        statusEffects: [],
        elevation: 0,
        hidden: true,
        ownerId: opts.hostUid,
        visionRange: 0,
        isPlayerControlled: false,
        encounterLabel: 'Delve Ward',
        currentHp: hp, maxHp: hp,
        monsterData: JSON.stringify({
          id: wardId, name: 'Ward-stone', level: opts.level,
          role: 'controller', groupRole: 'standard',
          origin: 'elemental', type: 'animate', size: 'medium', keywords: [],
          abilities: { str: 1, con: 10, dex: 1, int: 1, wis: 1, cha: 1 },
          hp, bloodiedValue: Math.floor(hp / 2),
          ac: 12 + opts.level, fortitude: 14 + opts.level,
          reflex: 10 + opts.level, will: 14 + opts.level,
          initiative: 0, actionPoints: 0, savingThrows: 0, xp: 0,
          perception: 0, speed: 0, speedModifiers: [],
          resistances: [], immunities: [], vulnerabilities: [],
          senses: [], languages: [], skills: {}, powers: [], traits: [],
          equipment: [], alignment: 'Unaligned',
          description: 'A humming stone that hardens the resolve of everything near it.',
          tags: [], createdBy: '', createdAt: 0, updatedAt: 0,
        }),
      });
      wardOut = { tokenId: wardId, xp: calculateXP(opts.level, 'standard') };
    }
  }

  // ── Turret traps (Session F, POLISH-PLAN §3, lane E): initiative traps
  // that fire from their square every round and can be broken or disarmed.
  // Adventurer never meets one; Veteran gets one in the finale; Legend
  // gets one in the finale AND one in the side chamber. They are TOKENS
  // (the Ward-stone pattern) so the map renders them and a hero can tap
  // one as a target — kept OUT of every room's tokenIds, so a room still
  // clears on its monsters alone.
  const turretsOut: BuiltDelve['turrets'] = [];
  {
    const turretRng = mulberry32(seedFrom(opts.seed, 'turrets'));
    const spots = TURRETS_PER_TIER[opts.tier] ?? [];
    const archetypes = pickTurretArchetypes(turretRng, spots.length);
    // Squares within 1 of a door's flank cells: a turret standing in the
    // doorway would shoot the party before they ever entered the room.
    const doorGuard = new Set<string>();
    for (const d of composed.doors) {
      const w = composed.walls.find(x => x.id === d.wallId);
      if (!w) continue;
      const flanks = doorEdgesOf(w, d.position, 64, d.span).flatMap(e => [e.a, e.b]);
      for (const f of flanks) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) doorGuard.add(`${f.x + dx},${f.y + dy}`);
    }
    const monsterCells = new Set(keptTokens.flatMap(tokenFootprint));
    for (let i = 0; i < archetypes.length; i++) {
      const home = spots[i] === 'side' ? sideRoom : roomOrder[2].room;
      if (!home) continue;
      const free = (k: string): boolean =>
        !!composed.tiles[k] && !takenFeatureCells.has(k) && !monsterCells.has(k) && !doorGuard.has(k);
      // Interior floor first; a small chamber falls back to any free cell
      // that still keeps its two squares of clearance from the doors.
      const cells = interiorCells(home).filter(free);
      const pool = cells.length > 0 ? cells : [...home.cells].filter(free);
      if (pool.length === 0) continue;
      const cell = pool[Math.floor(turretRng() * pool.length)];
      const [tx, ty] = cell.split(',').map(Number);
      takenFeatureCells.add(cell);
      monsterCells.add(cell);
      const token = makeDelveTurret(archetypes[i], opts.level, tx, ty, `${opts.seed}-${i}`, opts.hostUid);
      keptTokens.push(token);
      turretsOut.push({ tokenId: token.id, roomId: home.id, name: token.name, xp: turretPayload(archetypes[i], opts.level).xp });
    }
  }

  // Hindering terrain lands AFTER the monsters so nobody spawns standing
  // in the fire. Free interior floor only; solo arenas stay clean; ~60%
  // of eligible rooms get one 1–2 cell hazard.
  const tokenCells = new Set(keptTokens.flatMap(tokenFootprint));
  for (const { room } of roomOrder) {
    if (soloArenas.has(room.id)) continue;
    const roll = featRng();
    const cells = interiorCells(room)
      .filter(k => !takenFeatureCells.has(k) && !tokenCells.has(k));
    if (cells.length < 10 || roll >= 0.6) continue;
    placeBlob(cells, featRng() < 0.4 ? 2 : 1, 'hindering');
  }

  // Traps (wave 2): tier-counted, hidden on interior floor of rooms 2+ —
  // never the entrance fight, never a solo arena, never on a feature or
  // a monster. Spotted by passive Perception, sprung by a footfall,
  // disarmed by Thievery (VttPage's proving hooks own the runtime).
  const delveTraps: MapTrap[] = [];
  {
    const trapRng = mulberry32(seedFrom(opts.seed, 'traps'));
    const count = TRAPS_PER_TIER[opts.tier] ?? 1;
    const archetypes = pickTrapArchetypes(trapRng, count);
    // Preferred homes: rooms 2+ that aren't a solo arena. Fallback: any
    // combat room — a delve must never gen trapless (CHR-1's two-skill-
    // surfaces floor counts on it).
    const preferred = roomOrder.slice(1).filter(r => !soloArenas.has(r.room.id));
    const anyRoom = roomOrder;
    for (let i = 0; i < archetypes.length; i++) {
      const homes = preferred.length > 0 ? preferred : anyRoom;
      let placed = false;
      for (let attempt = 0; attempt < homes.length && !placed; attempt++) {
        const slot = homes[(i + attempt) % homes.length];
        const cells = interiorCells(slot.room)
          .filter(k => !takenFeatureCells.has(k) && !tokenCells.has(k));
        if (cells.length === 0) continue;
        const cell = cells[Math.floor(trapRng() * cells.length)];
        const [tx, ty] = cell.split(',').map(Number);
        takenFeatureCells.add(cell);
        delveTraps.push(makeDelveTrap(archetypes[i], opts.level, tx, ty, `${opts.seed}-${i}`));
        placed = true;
      }
      // Last resort: any free floor cell of any combat room (non-interior).
      if (!placed) {
        for (const slot of anyRoom) {
          const cells = [...slot.room.cells]
            .filter(k => composed.tiles[k] && !takenFeatureCells.has(k) && !tokenCells.has(k));
          if (cells.length === 0) continue;
          const cell = cells[Math.floor(trapRng() * cells.length)];
          const [tx, ty] = cell.split(',').map(Number);
          takenFeatureCells.add(cell);
          delveTraps.push(makeDelveTrap(archetypes[i], opts.level, tx, ty, `${opts.seed}-${i}`));
          break;
        }
      }
    }
  }

  // ── Door policy + the secret room (wave 2). A delve has no DM to open
  // a stuck path: locks come OFF every door except the side chamber's
  // own (optional content behind a pickable lock), the composer's random
  // 'secret' doors become regular — and ONE small spare room's door is
  // held out of the map entirely, to materialize on a Perception find.
  let secretOut: BuiltDelve['secret'] = null;
  {
    const cs = 64;
    const wallById = new Map(composed.walls.map(w => [w.id, w]));
    const flanksOf = (door: (typeof composed.doors)[number]) => {
      const w = wallById.get(door.wallId);
      if (!w) return null;
      return doorEdgesOf(w, door.position, cs, door.span)[0];
    };
    const touches = (door: (typeof composed.doors)[number], cells: Set<string>) => {
      const w = wallById.get(door.wallId);
      if (!w) return false;
      // v11: any leaf of a double door.
      return doorEdgesOf(w, door.position, cs, door.span).some(f => cells.has(`${f.a.x},${f.a.y}`) || cells.has(`${f.b.x},${f.b.y}`));
    };
    const sideSet = new Set(sideRoom?.cells ?? []);
    // Secret candidates: spare rooms (not the side chamber) with EXACTLY
    // one door — a closet, not a corridor junction.
    // A closet with exactly one door — and never a room the path to a
    // combat room runs THROUGH: holding its door out would seal the lair
    // (sim battery finding, Session B: a lair behind the treasure closet).
    const entranceRoom = plan.rooms.find(r => r.kind === 'entrance') ?? plan.rooms[0];
    const walkableKeys = Object.keys(composed.tiles).filter(k => !composed.tiles[k].startsWith('wall:'));
    const keepsCombatRoomsReachable = (r: PlanRoom): boolean => {
      const seen = floorReachable({ walkable: walkableKeys, walls: composed.walls, doors: composed.doors, cellSize: cs, from: entranceRoom.cells[0], blocked: r.cells });
      return [r1, r2, r3, ...(sideRoom ? [sideRoom] : [])].every(room => room.cells.some(c => seen.has(c)));
    };
    // v11: the room must drop out of reach once its one door is held out (every other door open) — a door the seal
    // pass had to drop leaves an open arch, and a closet behind one would hide nothing.
    const hiddenWithoutItsDoor = (r: PlanRoom): boolean => {
      if (genVersion < 11) return true;
      const cells = new Set(r.cells);
      const others = composed.doors.filter(d => !touches(d, cells));
      const seen = floorReachable({ walkable: walkableKeys, walls: composed.walls, doors: others, cellSize: cs, from: entranceRoom.cells[0] });
      return !r.cells.some(c => seen.has(c));
    };
    const secretPool = spareRooms.filter(r => r.id !== sideRoom?.id).filter(r => {
      const cells = new Set(r.cells);
      return composed.doors.filter(d => touches(d, cells)).length === 1;
    }).filter(keepsCombatRoomsReachable).filter(hiddenWithoutItsDoor);
    const secretRoom = secretPool.length > 0
      ? secretPool[Math.floor(extraRng() * secretPool.length)]
      : null;
    const secretSet = new Set(secretRoom?.cells ?? []);

    const keptDoors: typeof composed.doors = [];
    let sideLockPlaced = false;                     // a side room can have
    for (const door of composed.doors) {            // two doors — lock ONE
      if (secretRoom && touches(door, secretSet) && !secretOut) {
        const f = flanksOf(door)!;
        const outside = secretSet.has(`${f.a.x},${f.a.y}`) ? f.b : f.a;
        secretOut = {
          roomId: secretRoom.id,
          cells: [...secretRoom.cells],
          door: JSON.parse(JSON.stringify({
            ...door, id: 'proving-secret-door', type: 'regular', state: 'closed',
            isLocked: false,
          })) as Record<string, unknown>,
          doorId: 'proving-secret-door',
          at: outside,
          dc: 12 + Math.floor(opts.level / 2) + 5,   // hard DC by level
          xp: 50 + opts.level * 25,
        };
        continue; // held out of the map
      }
      const isSideDoor = !sideLockPlaced && sideRoom && touches(door, sideSet);
      if (isSideDoor) sideLockPlaced = true;
      keptDoors.push({
        ...door,
        type: 'regular',
        ...(isSideDoor
          ? { isLocked: true, lockDC: 12 + Math.floor(opts.level / 2) }
          : { isLocked: false, lockDC: undefined }),
      });
    }
    composed.doors = keptDoors;

    // Two-skill-surfaces floor (CHR-1): trap + (secret OR lock) is the
    // normal spread. When geometry denied both the hidden door and the
    // side lock (corridor-end doors don't touch the room's cells), a
    // second trap keeps every delve feeding at least two skills.
    const hasLock = keptDoors.some(d => d.isLocked);
    if (!secretOut && !hasLock) {
      const t2Rng = mulberry32(seedFrom(opts.seed, 'traps2'));
      const arch = pickTrapArchetypes(t2Rng, TRAP_ARCHETYPES.length)
        .find(a => !delveTraps.some(t => t.name === a.name)) ?? TRAP_ARCHETYPES[0];
      for (const slot of roomOrder) {
        const cells = [...slot.room.cells]
          .filter(k => composed.tiles[k] && !takenFeatureCells.has(k) && !tokenCells.has(k));
        if (cells.length === 0) continue;
        const cell = cells[Math.floor(t2Rng() * cells.length)];
        const [tx, ty] = cell.split(',').map(Number);
        takenFeatureCells.add(cell);
        delveTraps.push(makeDelveTrap(arch, opts.level, tx, ty, `${opts.seed}-extra`));
        break;
      }
    }
  }

  // ── 0.8.348 (lane G-GEN): the PATROL. One of room 2's garrison (two from a garrison of four or more) — standard or
  // minion, one square — leaves the room to walk the passage toward room 1: up to 8 squares from room 2's door, back
  // and forth, on the exploration clock (engine `advancePatrols`). It is still room 2's garrison (its token carries
  // the home room), so the room is not cleared until it falls and it wakes the room when it sees the party.
  let patrolOut: BuiltDelve['patrol'] = null;
  let patrolsOut: NonNullable<BuiltDelve['patrols']> = [];
  let patrolBudgetOut: PatrolBudget | null = null;
  const wantPatrol = opts.patrols ?? genVersion >= 12;
  if (wantPatrol && genVersion >= 13) {
    patrolsOut = layPatrolsV13();
    patrolOut = patrolsOut[0] ?? null;
  } else if (wantPatrol && roomOrder.length >= 2) {
    const home = roomOrder[1].room, from = roomOrder[0].room;
    const corridorSet = new Set(plan.corridorCells.filter(k => composed.tiles[k] && !composed.tiles[k].startsWith('wall:')));
    const wallOpts = { walls: composed.walls, doors: composed.doors, cellSize: 64, width: composed.gridWidth, height: composed.gridHeight, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false };
    const doorSquares = (roomId: number): string[] => plan.doors.filter(d => d.roomId === roomId).flatMap(d => {
      const out = [`${d.x},${d.y}`];
      if (d.span === 2) out.push(d.orient === 'h' ? `${d.x + 1},${d.y}` : `${d.x},${d.y + 1}`);
      return out;
    }).filter(k => corridorSet.has(k));
    const starts = doorSquares(home.id);
    const toRoom1 = new Set(doorSquares(from.id));
    const homeSquares = new Set(starts);
    const toAny = new Set(plan.rooms.filter(r => r.id !== home.id).flatMap(r => doorSquares(r.id)).filter(k => !homeSquares.has(k)));
    // Shortest passage walk from room 2's door to room 1's — or, where the way to room 1 runs through another room,
    // to the nearest other room's door — passage squares only, no wall crossed.
    const prev = new Map<string, string | null>(starts.map(k => [k, null] as const));
    const queue = [...starts];
    let reached: string | null = null, nearest: string | null = null;
    for (let h = 0; h < queue.length && !reached; h++) {
      const cur = queue[h];
      if (toRoom1.has(cur)) { reached = cur; break; }
      if (!nearest && toAny.has(cur)) nearest = cur;
      const [x, y] = cur.split(',').map(Number);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = `${x + dx},${y + dy}`;
        if (prev.has(k) || !corridorSet.has(k) || stepCrossesWall({ x, y }, { x: x + dx, y: y + dy }, wallOpts)) continue;
        prev.set(k, cur);
        queue.push(k);
      }
    }
    const walk: string[] = [];
    for (let k: string | null | undefined = reached ?? nearest; k; k = prev.get(k)) walk.push(k);
    walk.reverse();   // room 2's door first
    const trapCells = new Set(delveTraps.map(t => `${t.x},${t.y}`));
    const route = walk.slice(0, 8).filter(k => !trapCells.has(k));
    const contiguous = route.every((k, i) => {
      if (i === 0) return true;
      const [ax, ay] = route[i - 1].split(',').map(Number), [bx, by] = k.split(',').map(Number);
      return Math.abs(ax - bx) + Math.abs(ay - by) === 1;
    });
    const homeRoom = rooms.find(r => r.roomId === home.id);
    const members = (homeRoom?.tokenIds ?? []).map(id => keptTokens.find(t => t.id === id)).filter((t): t is MapToken => {
      if (!t || (t.size ?? 'medium') !== 'medium' || !t.monsterData) return false;
      try { return /^(standard|minion)$/i.test((JSON.parse(t.monsterData) as { groupRole?: string }).groupRole ?? 'standard'); } catch { return false; }
    }).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (route.length >= 3 && contiguous && members.length && (homeRoom?.tokenIds.length ?? 0) >= 2) {
      const n = Math.min(members.length, (homeRoom?.tokenIds.length ?? 0) >= 4 ? 2 : 1);
      const cells = route.map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; });
      const walkers = members.slice(0, n);
      walkers.forEach((tok, j) => {
        tokenCells.delete(`${tok.x},${tok.y}`);
        tok.x = cells[j].x; tok.y = cells[j].y;
        tokenCells.add(`${tok.x},${tok.y}`);
        tok.patrol = { route: cells, homeRoomId: home.id };
        tok.encounterLabel = `${tok.encounterLabel ?? 'Delve Room 2'} (patrol)`;
      });
      patrolOut = { roomId: home.id, tokenIds: walkers.map(t => t.id), route: cells };
    }
  }

  /**
   * 0.8.351 (generator v13, lane O-GEN — Nov 5 decision 10: "patrols … run in any room, path large monsters 2x2"): a
   * patrol may leave ANY of the three rooms — each walks the passage from its room's door toward the room before it
   * (room 1's toward the entrance), up to 8 squares, the way v12's room-2 patrol did. A walker is a standard or a minion
   * of that room, Medium or Large; a Large walker needs a passage its 2x2 body fits along (every square of the footprint
   * passage, no wall between two of them, no trap under it), which in practice means a manor's or a cave's wide halls.
   * One walker per patrol, two from a garrison of four or more (the second starts a body's width further along); at most
   * two rooms patrol, picked on their own seeded stream (`seedFrom(seed, 'patrols')`) so nothing else the build rolls
   * moves with them. Each walker's route starts on its own square (Large: its top-left square).
   */
  function layPatrolsV13(): NonNullable<BuiltDelve['patrols']> {
    const out: NonNullable<BuiltDelve['patrols']> = [];
    const patrolRng = mulberry32(seedFrom(opts.seed, 'patrols'));
    const corridorSet = new Set(plan.corridorCells.filter(k => composed.tiles[k] && !composed.tiles[k].startsWith('wall:')));
    const wallOpts = { walls: composed.walls, doors: composed.doors, cellSize: 64, width: composed.gridWidth, height: composed.gridHeight, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false };
    const trapCells = new Set(delveTraps.map(t => `${t.x},${t.y}`));
    const doorSquares = (roomId: number): string[] => plan.doors.filter(d => d.roomId === roomId).flatMap(d => {
      const o = [`${d.x},${d.y}`];
      if (d.span === 2) o.push(d.orient === 'h' ? `${d.x + 1},${d.y}` : `${d.x},${d.y + 1}`);
      return o;
    }).filter(k => corridorSet.has(k));
    const foot = (x: number, y: number, n: number): Array<{ x: number; y: number }> => {
      const cells: Array<{ x: number; y: number }> = [];
      for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) cells.push({ x: x + dx, y: y + dy });
      return cells;
    };
    /** An anchor square a body `n` wide may stand on in the passage. */
    const fits = (x: number, y: number, n: number): boolean => {
      const cells = foot(x, y, n);
      if (!cells.every(c => corridorSet.has(`${c.x},${c.y}`) && !trapCells.has(`${c.x},${c.y}`))) return false;
      for (const c of cells) {
        if (c.x + 1 < x + n && stepCrossesWall(c, { x: c.x + 1, y: c.y }, wallOpts)) return false;
        if (c.y + 1 < y + n && stepCrossesWall(c, { x: c.x, y: c.y + 1 }, wallOpts)) return false;
      }
      return true;
    };
    /** Shortest passage walk of a body `n` wide from `homeId`'s door toward `towardId`'s (else the nearest other door). */
    const routeFor = (homeId: number, towardId: number, n: number): Array<{ x: number; y: number }> => {
      const touches = (k: string, set: Set<string>): boolean => { const [x, y] = k.split(',').map(Number); return foot(x, y, n).some(c => set.has(`${c.x},${c.y}`)); };
      const homeDoor = new Set(doorSquares(homeId));
      const towardDoor = new Set(doorSquares(towardId));
      const otherDoor = new Set(plan.rooms.filter(r => r.id !== homeId).flatMap(r => doorSquares(r.id)).filter(k => !homeDoor.has(k)));
      const starts: string[] = [];
      for (const k of corridorSet) {
        const [x, y] = k.split(',').map(Number);
        if (fits(x, y, n) && touches(k, homeDoor)) starts.push(k);
      }
      starts.sort((a, b) => { const [ax, ay] = a.split(',').map(Number), [bx, by] = b.split(',').map(Number); return ay - by || ax - bx; });
      const prev = new Map<string, string | null>(starts.map(k => [k, null] as const));
      const queue = [...starts];
      let reached: string | null = null, nearest: string | null = null;
      for (let h = 0; h < queue.length; h++) {
        const cur = queue[h];
        if (touches(cur, towardDoor) && !touches(cur, homeDoor)) { reached = cur; break; }
        if (!nearest && touches(cur, otherDoor) && !touches(cur, homeDoor)) nearest = cur;
        const [x, y] = cur.split(',').map(Number);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy, k = `${nx},${ny}`;
          if (prev.has(k) || !fits(nx, ny, n)) continue;
          if (foot(x, y, n).some(c => stepCrossesWall(c, { x: c.x + dx, y: c.y + dy }, wallOpts))) continue;
          prev.set(k, cur);
          queue.push(k);
        }
      }
      const walk: string[] = [];
      for (let k: string | null | undefined = reached ?? nearest; k; k = prev.get(k)) walk.push(k);
      walk.reverse();
      return walk.slice(0, 8).map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; });
    };
    const sizeOf = (t: MapToken): number => CREATURE_SIZE_CELLS[t.size ?? 'medium'] ?? 1;
    const entranceRoom = plan.rooms.find(r => r.kind === 'entrance') ?? plan.rooms[0];
    const candidates: NonNullable<BuiltDelve['patrols']> = [];
    roomOrder.forEach(({ room }, i) => {
      const toward = i === 0 ? entranceRoom : roomOrder[i - 1].room;
      const rec = rooms.find(r => r.roomId === room.id);
      if (!rec || rec.tokenIds.length < 2) return;
      const members = rec.tokenIds.map(id => keptTokens.find(t => t.id === id)).filter((t): t is MapToken => {
        if (!t || !t.monsterData || !['medium', 'large'].includes(t.size ?? 'medium')) return false;
        try { return /^(standard|minion)$/i.test((JSON.parse(t.monsterData) as { groupRole?: string }).groupRole ?? 'standard'); } catch { return false; }
      }).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const want = rec.tokenIds.length >= 4 ? 2 : 1;
      const walkers: Array<{ tokenId: string; route: Array<{ x: number; y: number }>; squeeze?: boolean }> = [];
      const routes = new Map<number, Array<{ x: number; y: number }>>();
      /** The body width each walker's route was planned for (a squeezer's is one less than its body). */
      const planned = new Map<string, number>();
      for (const tok of members) {
        if (walkers.length >= want) break;
        const n = sizeOf(tok);
        if (!routes.has(n)) routes.set(n, routeFor(room.id, toward.id, n));
        let route = routes.get(n)!;
        let pn = n;
        // A second walker of the same size starts a body's width further along, so the two never share a square.
        let ahead = walkers.filter(w => planned.get(w.tokenId) === pn).length * pn;
        let own = route.slice(ahead);
        let squeeze = false;
        if (own.length < 3 && n > 1 && genVersion >= 14) {
          // 0.8.353 (v14, lane O-GEN2): no hall wide enough for its body — a Large walker SQUEEZES down the one-wide
          // hall (RC: a space one size smaller, half speed, −5 to attack rolls, grants combat advantage; the engine's
          // `PatrolState.squeeze`). Its route is the smaller body's.
          pn = n - 1;
          if (!routes.has(pn)) routes.set(pn, routeFor(room.id, toward.id, pn));
          route = routes.get(pn)!;
          ahead = walkers.filter(w => planned.get(w.tokenId) === pn).length * pn;
          own = route.slice(ahead);
          squeeze = true;
        }
        if (own.length < 3) continue;
        planned.set(tok.id, pn);
        walkers.push({ tokenId: tok.id, route: own, ...(squeeze ? { squeeze: true } : {}) });
      }
      if (walkers.length) candidates.push({ roomId: room.id, tokenIds: walkers.map(w => w.tokenId), route: walkers[0].route, walkers });
    });
    // At most two rooms patrol: a seeded pick among the rooms that can.
    const picked = [...candidates];
    for (let i = picked.length - 1; i > 0; i--) { const j = Math.floor(patrolRng() * (i + 1)); [picked[i], picked[j]] = [picked[j], picked[i]]; }
    const order = (roomId: number): number => roomOrder.findIndex(r => r.room.id === roomId);
    // 0.8.353 (v15, lane O-GEN3): a patrol whose beat lies in earshot of room 1's fight brings its whole room into that
    // fight — kept under its share of room 1's XP (moved, thinned or kept home); v13/v14 take the first two as they did.
    const chosen = genVersion >= 15 ? budgetPatrols(picked) : picked.slice(0, 2);
    for (const p of chosen.sort((a, b) => order(a.roomId) - order(b.roomId))) {
      const placed: Array<{ tokenId: string; route: Array<{ x: number; y: number }>; squeeze?: boolean }> = [];
      for (const w of p.walkers ?? []) {
        const tok = keptTokens.find(t => t.id === w.tokenId)!;
        const n = sizeOf(tok);
        // A squeezer stands squeezed: the squares of the smaller body are the ones it holds.
        const cells = foot(w.route[0].x, w.route[0].y, w.squeeze ? n - 1 : n).map(c => `${c.x},${c.y}`);
        const mine = new Set(foot(tok.x, tok.y, n).map(c => `${c.x},${c.y}`));
        if (cells.some(k => tokenCells.has(k) && !mine.has(k))) continue;   // another body already stands there
        for (const k of mine) tokenCells.delete(k);
        tok.x = w.route[0].x; tok.y = w.route[0].y;
        for (const k of cells) tokenCells.add(k);
        tok.patrol = { route: w.route, homeRoomId: p.roomId, ...(w.squeeze ? { squeeze: true } : {}) };
        tok.encounterLabel = `${tok.encounterLabel ?? 'Delve room'} (patrol${w.squeeze ? ', squeezing' : ''})`;
        placed.push(w);
      }
      if (placed.length) out.push({ roomId: p.roomId, tokenIds: placed.map(w => w.tokenId), route: placed[0].route, walkers: placed });
    }
    return out;

    /**
     * 0.8.353 (v15, lane O-GEN3; GoPke1AXj3i6Sx4in7qG, Nov 6 decision 17): room 1 must not become a double
     * encounter. A patrol whose beat (any square of its body, anywhere along it) lies in earshot of room 1's fight —
     * the engine's sound rule: 20 squares of floor, each shut door −4 — brings its WHOLE home room when it joins (its
     * alarm wakes its garrison). Taken in the seeded pick's order, at most two patrols, while the XP in earshot stays
     * within `PATROL_JOIN_SHARE` of room 1's planned XP (25% heroic, 50% paragon/epic). A patrol over it walks a new
     * beat out of earshot (toward a later room, then any other room, then the quiet end of its own beat by its door);
     * a walker with no such beat stays home ("thinned"); a patrol with no walker left stays home and the next room in
     * the pick may patrol instead. No rng is drawn, so nothing else the build lays moves.
     */
    function budgetPatrols(list: NonNullable<BuiltDelve['patrols']>): NonNullable<BuiltDelve['patrols']> {
      const room1 = roomOrder[0].room;
      const room1Xp = rooms.find(r => r.roomId === room1.id)?.xp ?? 0;
      const cap = patrolJoinCap(opts.level, room1Xp);
      const report: PatrolBudgetRoom[] = [];
      patrolBudgetOut = { room1Xp, cap, share: PATROL_JOIN_SHARE[levelBand(opts.level)], rooms: report };
      let ear: Map<string, number> | null = null;
      const earshot = (): Map<string, number> => {
        if (ear) return ear;
        // The map as the engine will have it at Start: every door shut, the held-out secret door among them.
        const held = secretOut?.door as ({ id: string; wallId: string; position: number } & Record<string, unknown>) | undefined;
        const { battlefield } = mapToBattlefield({
          width: composed.gridWidth, height: composed.gridHeight, cellSize: 64, tiles: composed.tiles,
          walls: composed.walls, doors: [...composed.doors, ...(held?.wallId ? [held] : [])],
          terrainMarkers: composed.terrainMarkers, traps: [], tokens: [],
          rooms: plan.rooms.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
        } as Parameters<typeof mapToBattlefield>[0]);
        ear = earshotOf(battlefield, room1.cells.map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; }));
        return ear;
      };
      const bodyOf = (w: { tokenId: string; squeeze?: boolean }): number => {
        const tok = keptTokens.find(t => t.id === w.tokenId)!;
        return sizeOf(tok) - (w.squeeze ? 1 : 0);
      };
      const kept: NonNullable<BuiltDelve['patrols']> = [];
      let heard = 0;
      for (const p of list) {
        if (kept.length >= 2) break;
        const homeXp = rooms.find(r => r.roomId === p.roomId)?.xp ?? 0;
        const walkers = p.walkers ?? [];
        // Room 1's own patrol is room 1's encounter.
        if (p.roomId === room1.id) { kept.push(p); report.push({ roomId: p.roomId, xp: homeXp, action: 'kept' }); continue; }
        const inEar = walkers.some(w => beatInEarshot(w.route, bodyOf(w), earshot()));
        if (!inEar || heard + homeXp <= cap) {
          if (inEar) heard += homeXp;
          kept.push(p); report.push({ roomId: p.roomId, xp: homeXp, action: 'kept' });
          continue;
        }
        const home = order(p.roomId);
        const towards = [
          ...roomOrder.slice(home + 1).map(r => r.room.id),
          ...plan.rooms.filter(r => r.id !== p.roomId && r.id !== room1.id && !roomOrder.some(o => o.room.id === r.id)).map(r => r.id).sort((a, b) => a - b),
        ];
        const placedW: typeof walkers = [];
        let moved = false;
        for (const w of walkers) {
          const pn = bodyOf(w);
          let own: Array<{ x: number; y: number }> | null = null;
          if (!beatInEarshot(w.route, pn, earshot())) own = w.route;
          else {
            const ahead = placedW.filter(x => bodyOf(x) === pn).length * pn;
            for (const tid of towards) {
              const r = routeFor(p.roomId, tid, pn).slice(ahead);
              if (r.length >= 3 && !beatInEarshot(r, pn, earshot())) { own = r; break; }
            }
            if (!own) {
              const q = quietPrefix(w.route, pn, earshot());
              if (q.length >= 3) own = q;
            }
            if (own) moved = true;
          }
          if (own) placedW.push({ ...w, route: own });
        }
        if (!placedW.length) { report.push({ roomId: p.roomId, xp: homeXp, action: 'dropped' }); continue; }
        kept.push({ roomId: p.roomId, tokenIds: placedW.map(w => w.tokenId), route: placedW[0].route, walkers: placedW });
        report.push({ roomId: p.roomId, xp: homeXp, action: placedW.length < walkers.length ? 'thinned' : moved ? 'moved' : 'kept' });
      }
      return kept;
    }
  }

  // ── 0.8.348 (lane G-GEN): the optional objective room — the deepest spare room that is neither the side chamber
  // nor the secret closet, with a marker the party can see on the map. Its own stream (`seedFrom(seed, 'objective')`).
  let objective: BuiltDelve['objective'] = null;
  const wantObjective = opts.objectiveRoom ?? genVersion >= 12;
  if (wantObjective) {
    const objRng = mulberry32(seedFrom(opts.seed, 'objective'));
    const taken = new Set<number>([sideRoom?.id ?? -1, secretOut?.roomId ?? -1]);
    const pool = spareRooms.filter(r => !taken.has(r.id)).sort((a, b) => b.depth - a.depth || a.id - b.id);
    const room = pool[0];
    if (room) {
      const list = genVersion >= 13 ? DELVE_OBJECTIVES_V13 : DELVE_OBJECTIVES;
      const pick = list[Math.floor(objRng() * list.length)];
      const open = room.cells.filter(k => composed.tiles[k] && !takenFeatureCells.has(k) && !tokenCells.has(k));
      const spot = open.length ? open[Math.floor(objRng() * open.length)] : room.cells[0];
      const [ax, ay] = spot.split(',').map(Number);
      objective = { roomId: room.id, kind: pick.kind, name: pick.name, line: pick.line, cells: [...room.cells], at: { x: ax, y: ay } };
      composed.labels.push({ id: `proving-objective-${opts.seed}`, x: (ax + 0.5) * 64, y: (ay + 0.5) * 64, text: `Objective: ${pick.name}`, fontSize: 12, color: 0xf0c060, dmOnly: false });
      if (genVersion >= 13) {
        // 0.8.351 (lane O-GEN): the TREASURE ROLL — the delve's chest model (`populateDungeon`'s: a magic item a level
        // above the party's and the chest's coin), rolled from the seed's fetchers after every room's own, so every party
        // of a Gauntlet week finds the same thing and nothing else the build rolled moves.
        const item = await fetchers.randomItem(Math.min(30, opts.level + 1)).catch(() => null);
        objective.usable = true;
        // 0.8.353 (lane O-GEN2): the XP of a minor quest (DMG p.121: a monster of the quest's level) — no roll, so nothing
        // the build lays moves.
        objective.xp = calculateXP(opts.level, 'standard');
        objective.treasure = [
          // 0.8.353 (lane O-GEN2, with T-LOOT): the item's compendium ids, level and slot are stamped on the find, so the
          // host's AddLoot (source key 'objective') lists it without a name lookup.
          item ? {
            name: item.name, note: `Level ${item.level} magic item`, level: item.level,
            ...(item.entryId ? { entryId: item.entryId } : {}), ...(item.internalId ? { internalId: item.internalId } : {}),
            ...(item.magicItemType ? { magicItemType: item.magicItemType } : {}), ...(item.itemSlot ? { itemSlot: item.itemSlot } : {}),
          } : { name: `Unidentified magic item (level ${Math.min(30, opts.level + 1)})` },
          { name: `${Math.round(itemPrice(opts.level) * 2 / 10) * 10} gp in mixed coin` },
        ];
      }
    }
  }

  // 0.8.353 (v14, lane O-GEN2; WHPqRE6JY5tX1MzHbTER — "I can't tell when I'm entering the boss room"): the
  // finale's room is labelled on the map, as the objective is — no roll, so nothing else the build lays moves. v13 builds
  // stay as they were (the room card names the boss room on every version).
  if (genVersion >= 14 && roomOrder.length) {
    const fin = roomOrder[roomOrder.length - 1].room;
    const pts = fin.cells.map(k => k.split(',').map(Number));
    const cx = pts.reduce((sum, p) => sum + p[0], 0) / pts.length, cy = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
    composed.labels.push({ id: `proving-boss-${opts.seed}`, x: (cx + 0.5) * 64, y: (cy + 0.5) * 64, text: 'Boss room — clearing it wins the delve', fontSize: 12, color: 0xe07070, dmOnly: false });
  }

  // 0.8.353 (v15, lane O-FLOW-UX2): the ledge room — laid last, from its own stream ('ledge'), so nothing above moves.
  let ledgeOut: BuiltDelve['ledge'] = null;
  let ledgeElevations: Record<string, number> | null = null;
  let ledgeFog: { cells: string[]; band: { low: number; high: number } } | null = null;
  if (genVersion >= 15) {
    const flanks = new Set<string>();
    const held = secretOut?.door as { wallId?: string; position?: number; span?: number } | undefined;
    const doorsAll = [...composed.doors, ...(held?.wallId && typeof held.position === 'number' ? [held as { wallId: string; position: number; span?: number }] : [])];
    for (const d of doorsAll) {
      const w = composed.walls.find(x => x.id === d.wallId);
      if (!w) continue;
      for (const e of doorEdgesOf(w, d.position, 64, d.span)) { flanks.add(`${e.a.x},${e.a.y}`); flanks.add(`${e.b.x},${e.b.y}`); }
    }
    if (secretOut?.at) flanks.add(`${secretOut.at.x},${secretOut.at.y}`);
    const l = layLedgeRoom({ seed: opts.seed, rooms: roomOrder.map(r => ({ id: r.room.id, cells: r.room.cells })), doorFlanks: flanks });
    if (l) {
      ledgeElevations = l.elevations;
      ledgeFog = l.fogBank;
      ledgeOut = { roomId: l.roomId, side: l.side, ledgeCells: Object.keys(l.elevations).length, fogCells: l.fogBank.cells.length };
      // A creature starts on the ledge's top: its token stands at the square's height (the engine's `pos.elev`).
      for (const tok of keptTokens) {
        const h = l.elevations[`${tok.x},${tok.y}`];
        if (h) tok.elevation = h;
      }
    }
  }

  const entrance = plan.rooms.find(r => r.kind === 'entrance') ?? plan.rooms[0];
  const spawnCells = entrance.cells.slice(0, 8).map(c => {
    const [x, y] = c.split(',').map(Number);
    return { x, y };
  });

  return {
    mapData: (() => {
      const md = toEditorMapData(composed, keptTokens, delveTraps, opts.name, opts.hostUid);
      if (ledgeElevations) md.elevations = { ...ledgeElevations };
      if (ledgeFog) md.fogBanks = [{ cells: [...ledgeFog.cells], band: { ...ledgeFog.band } }];
      return md;
    })(),
    rooms,
    totalXp: rooms.reduce((s, r) => s + r.xp, 0),
    themeId: themePick.themeId,
    style: themePick.style,
    spawnCells,
    delveGenVersion: genVersion,
    ...(plan.setting ? { setting: plan.setting } : {}),
    side: sideRoom && sideTokenIds.length > 0
      ? { roomId: sideRoom.id, tokenIds: sideTokenIds, xp: sideXp }
      : null,
    secret: secretOut,
    ...(wantObjective ? { objective } : {}),
    ...(wantPatrol ? { patrol: patrolOut } : {}),
    ...(wantPatrol && genVersion >= 13 ? { patrols: patrolsOut } : {}),
    ...(wantPatrol && genVersion >= 15 && (patrolBudgetOut as PatrolBudget | null) ? { patrolBudget: patrolBudgetOut as unknown as PatrolBudget } : {}),
    challenge: (() => {
      const c = pickChallenge(themePick.themeId, extraRng());
      return {
        key: c.key, name: c.name, flavor: c.flavor, skills: [...c.skills],
        dc: 12 + Math.floor(opts.level / 2),
        xp: calculateXP(opts.level, 'standard'),
      };
    })(),
    ward: wardOut,
    ...(genVersion >= 15 ? { ledge: ledgeOut } : {}),
    turrets: turretsOut,
    roomCells: plan.rooms.map(r => ({ id: r.id, cells: [...r.cells], kind: r.kind, depth: r.depth })),
    genNotes: [...composed.sealNotes],
  };
}
