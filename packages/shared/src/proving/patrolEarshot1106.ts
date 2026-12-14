/**
 * 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG — "an unusually difficult first room. Are monsters from the 2nd
 * room wandering in?"; Nov 6 decision 17): a patrol that joins a fight is part of the dungeon's total budget, but a first
 * room must not become a double encounter at heroic levels.
 *
 * What can join room 1's fight from the start: a patrol whose beat lies where room 1's fight can be HEARD — the engine's
 * own sound rule (`soundField`, engine/patrols.ts): a fight carries `PATROL_LOUDNESS.fight` (20) squares of floor, rock
 * and walls stop it, and every door it passes (all of them shut when the delve starts) muffles it by `DOOR_MUFFLE` (4).
 * And what a patrol brings when it joins is its WHOLE home room: a patrol that sees a hero, or is seen, wakes its room
 * (`alertRoomOf` — the patrol is a member of its home garrison), and a room woken mid-fight joins that fight. So the XP a
 * patrol in earshot adds to room 1's fight is its home room's garrison, not just the walker.
 *
 * Generator v15 (client delve.ts `layPatrolsV13`) keeps that under `PATROL_JOIN_SHARE` of room 1's planned XP — 25% at
 * heroic tier, 50% at paragon and epic — by moving the beat out of earshot, else thinning the patrol (dropping walkers
 * whose beat cannot leave earshot; a patrol with none left stays home as an ordinary garrison). A patrol of room 1 itself
 * is room 1's own encounter and is never counted. Pure and deterministic: no rng is drawn.
 */
import type { Battlefield, Cell, EncounterState } from '../combat/types.js';
import { buildTerrain } from '../combat/geometry.js';
import { PATROL_LOUDNESS, soundField } from '../combat/engine/patrols.js';
import { levelBand, type LevelBand } from './budget.js';

/** Of room 1's planned XP, how much a patrol in earshot of its fight may bring (decision 17). */
export const PATROL_JOIN_SHARE: Record<LevelBand, number> = { heroic: 0.25, paragon: 0.5, epic: 0.5 };

/** The XP a patrol in earshot of room 1 may bring into its fight at this level. */
export function patrolJoinCap(level: number, room1Xp: number): number {
  return Math.floor(Math.max(0, room1Xp) * PATROL_JOIN_SHARE[levelBand(level)]);
}

type SoundMap = Pick<Battlefield, 'width' | 'height' | 'blocked' | 'walls' | 'doors'> & Partial<Battlefield>;

/**
 * How far room 1's fight carries, square by square: the smallest sound travel from any of `cells` (the fight can break
 * out anywhere in the room), out to `reach` (a fight's loudness). The engine's `soundField`, one source per square.
 */
export function earshotOf(bf: SoundMap, cells: Cell[], reach: number = PATROL_LOUDNESS.fight): Map<string, number> {
  const full = { difficult: [], hazard: [], cover: [], superiorCover: [], rooms: [], ...bf } as unknown as Battlefield;
  const t = buildTerrain(full);
  const state = { battlefield: full } as unknown as EncounterState;
  const out = new Map<string, number>();
  for (const c of cells) {
    for (const [k, d] of soundField(state, t, c, reach)) {
      const old = out.get(k);
      if (old == null || d < old) out.set(k, d);
    }
  }
  return out;
}

/** Does any square of a body `size` wide, anywhere along this beat, lie in earshot? */
export function beatInEarshot(route: Cell[], size: number, earshot: Map<string, number>): boolean {
  for (const r of route) {
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) if (earshot.has(`${r.x + dx},${r.y + dy}`)) return true;
  }
  return false;
}

/** The longest stretch of a beat from its first square that stays out of earshot (its home door end). */
export function quietPrefix(route: Cell[], size: number, earshot: Map<string, number>): Cell[] {
  const out: Cell[] = [];
  for (const r of route) {
    if (beatInEarshot([r], size, earshot)) break;
    out.push(r);
  }
  return out;
}

/** What the generator did about one patrol (the build's `patrolBudget.rooms`). */
export interface PatrolBudgetRoom {
  /** Plan id of the patrol's home room. */
  roomId: number;
  /** Its home room's whole garrison XP — what joins with it. */
  xp: number;
  /** 'kept' (out of earshot, or within the share), 'moved' (a new beat out of earshot), 'thinned' (some walkers stayed
   *  home), 'dropped' (no beat left out of earshot — the room keeps its garrison and sends nobody out). */
  action: 'kept' | 'moved' | 'thinned' | 'dropped';
}

export interface PatrolBudget {
  /** Room 1's planned XP and the cap a patrol in earshot of its fight may bring. */
  room1Xp: number;
  cap: number;
  share: number;
  rooms: PatrolBudgetRoom[];
}
