/**
 * Proving Grounds — the trap roster (wave 2, SOLO-PLAY-SPEC DLV-5).
 *
 * Hand-authored archetypes, level-scaled with the same MM3-flavored math
 * the battery uses (attack = level+5 vs AC / level+3 vs NADs; damage in
 * the DMG's normal band).
 *
 * TWO families:
 *   PLATES  (wave 2) — triggered traps: they spring when a hero steps on
 *           the plate (auto-resolved — the dungeon is the DM), can be
 *           spotted by passive Perception on approach, and disarmed with
 *           Thievery from an adjacent square.
 *   TURRETS (Session F) — initiative traps: a statue, a wall of arrow
 *           slits, a blade housing. They are VISIBLE (no Perception gate),
 *           they roll initiative with their room and attack from their
 *           square every round, and they stop for good when they are
 *           broken (hit points, attacked like the Ward-stone) or disarmed
 *           (Thievery from an adjacent square). They are map TOKENS, not
 *           map traps, so the party can tap one as a target.
 *
 * DC curve ≈ Rules Compendium moderate/hard by level:
 * moderate 12 + level/2, hard = moderate + 5.
 */

import type { MapToken, MapTrap } from '../engine/types.js';
import type { Rng } from '@heroic4e/shared/proving/rng.js';

export interface TrapArchetype {
  key: string;
  name: string;
  note: string;
  defense: 'AC' | 'Reflex' | 'Fortitude';
  /** vs AC uses level+5; NADs level+3. */
  vsNad: boolean;
  damage: (level: number) => string;
  rider?: 'slowed' | 'prone';
  /** hard-DC traps hide better. */
  wellHidden?: boolean;
}

export const TRAP_ARCHETYPES: TrapArchetype[] = [
  {
    key: 'spears', name: 'Spear Gauntlet',
    note: 'Spring-loaded spears stab up from the floor.',
    defense: 'AC', vsNad: false, damage: l => `2d6+${l}`,
  },
  {
    key: 'darts', name: 'Poisoned Dart Wall',
    note: 'A rank of needle-darts hisses from the wall — the venom drags at your legs.',
    defense: 'Reflex', vsNad: true, damage: l => `1d6+${l}`, rider: 'slowed',
  },
  {
    key: 'blades', name: 'Scything Blade',
    note: 'A great blade sweeps across the floor at ankle height.',
    defense: 'AC', vsNad: false, damage: l => `2d8+${l}`, rider: 'prone',
  },
  {
    key: 'flame', name: 'Flame Jet',
    note: 'A gout of fire roars from a floor nozzle.',
    defense: 'Reflex', vsNad: true, damage: l => `1d10+${l}`,
  },
  {
    key: 'shock', name: 'Shock Tile',
    note: 'The plate crackles — lightning arcs up the walker.',
    defense: 'Fortitude', vsNad: true, damage: l => `1d8+${l}`, rider: 'slowed',
    wellHidden: true,
  },
  {
    key: 'snare', name: 'Snare Pit',
    note: 'The floor drops away into a netted pit.',
    defense: 'Reflex', vsNad: true, damage: l => `1d10+${l}`, rider: 'prone',
  },
];

export function moderateDc(level: number): number {
  return 12 + Math.floor(level / 2);
}

/** Traps per tier: how many rooms (from room 2 onward) get one. */
export const TRAPS_PER_TIER: Record<string, number> = {
  adventurer: 1, veteran: 1, legend: 2,
};

/** Build a placed, automated MapTrap from an archetype. */
export function makeDelveTrap(
  arch: TrapArchetype, level: number, x: number, y: number, idSeed: string,
): MapTrap {
  const mod = moderateDc(level);
  return {
    id: `proving-trap-${idSeed}`,
    x, y, w: 1, h: 1,
    name: arch.name,
    note: arch.note,
    kind: 'trap',
    proving: {
      level,
      defense: arch.defense,
      attackBonus: level + (arch.vsNad ? 3 : 5),
      damage: arch.damage(level),
      ...(arch.rider ? { rider: arch.rider } : {}),
      perceptionDc: arch.wellHidden ? mod + 5 : mod,
      disarmDc: mod,
      // XP as a standard monster of its level would be ideal; the flat
      // heroic curve below tracks DMG trap awards closely enough for a
      // delve scoreboard (100 at L1 up to 300 at L7).
      xp: 100 + (level - 1) * 33,
    },
  };
}

/** Seeded pick of archetypes (no repeats until the roster wraps). */
export function pickTrapArchetypes(rng: Rng, count: number): TrapArchetype[] {
  const pool = [...TRAP_ARCHETYPES];
  const out: TrapArchetype[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  }
  return out;
}

// ── Turrets: initiative traps (Session F) ───────────────────────────────

export interface TurretArchetype {
  key: string;
  name: string;
  note: string;
  defense: 'AC' | 'Reflex' | 'Fortitude';
  /** vs AC uses level+5; NADs level+3. */
  vsNad: boolean;
  /** Ranged N, or melee with reach N (only adjacent creatures). */
  shape: { kind: 'ranged'; range: number } | { kind: 'melee'; reach: number };
  damage: (level: number) => string;
  /** Damage keywords ('fire'), for resistances and the log. */
  damageType?: string[];
  /** Optional rider on a hit. */
  rider?: 'prone' | 'slowed';
  /** Ongoing damage (save ends) on a hit. */
  ongoing?: { amount: number; type: string };
  /** Fallback circle colour + initials for the map token. */
  color: number;
  initials: string;
}

export const TURRET_ARCHETYPES: TurretArchetype[] = [
  {
    key: 'arrow', name: 'Arrow Turret',
    note: 'A slitted housing in the wall tracks the room and looses shaft after shaft.',
    defense: 'AC', vsNad: false, shape: { kind: 'ranged', range: 10 },
    damage: l => `1d8+${l}`,
    color: 0x9a7b4f, initials: 'AT',
  },
  {
    key: 'blades', name: 'Whirling Blades',
    note: 'A drum of spinning blades grinds in its socket — stay out of its reach.',
    defense: 'AC', vsNad: false, shape: { kind: 'melee', reach: 1 },
    damage: l => `1d10+${l}`, rider: 'prone',
    color: 0xa0a6ad, initials: 'WB',
  },
  {
    key: 'flame', name: 'Flame Statue',
    note: 'A soot-black idol turns its open mouth on the nearest living thing.',
    defense: 'Reflex', vsNad: true, shape: { kind: 'ranged', range: 5 },
    damage: l => `1d6+${l}`, damageType: ['fire'],
    ongoing: { amount: 5, type: 'fire' },
    color: 0xd2622a, initials: 'FS',
  },
];

/** Turrets per tier, in placement order (finale first). */
export const TURRETS_PER_TIER: Record<string, Array<'finale' | 'side'>> = {
  adventurer: [], veteran: ['finale'], legend: ['finale', 'side'],
};

export function turretHp(level: number): number { return 15 + 5 * level; }

export function turretDefenses(level: number): { ac: number; fort: number; ref: number; will: number } {
  // Will 30: a turret has no mind to work on. Untargetable in practice
  // rather than a special case in the rules.
  return { ac: 14 + level, fort: 12 + level, ref: 10 + level, will: 30 };
}

export function turretInitiativeBonus(level: number): number { return 2 + Math.floor(level / 2); }

/**
 * The payload a turret token carries in `MapToken.trapData` — the shape
 * `@heroic4e/shared/proving/mapToEncounter.ts` parses into an engine
 * `EncounterObject` + its stationary attacker. Structural contract: keep
 * the two in step.
 */
export interface TurretPayload {
  turret: true;
  key: string;
  name: string;
  note: string;
  level: number;
  defense: 'AC' | 'Reflex' | 'Fortitude';
  attackBonus: number;
  damage: string;
  damageType?: string[];
  rider?: 'prone' | 'slowed';
  ongoing?: { amount: number; type: string };
  range?: number;
  reach?: number;
  hp: number;
  defenses: { ac: number; fort: number; ref: number; will: number };
  initiativeBonus: number;
  disarmDc: number;
  xp: number;
}

export function turretPayload(arch: TurretArchetype, level: number): TurretPayload {
  return {
    turret: true,
    key: arch.key,
    name: arch.name,
    note: arch.note,
    level,
    defense: arch.defense,
    attackBonus: level + (arch.vsNad ? 3 : 5),
    damage: arch.damage(level),
    ...(arch.damageType ? { damageType: [...arch.damageType] } : {}),
    ...(arch.rider ? { rider: arch.rider } : {}),
    ...(arch.ongoing ? { ongoing: { ...arch.ongoing } } : {}),
    ...(arch.shape.kind === 'ranged' ? { range: arch.shape.range } : { reach: arch.shape.reach }),
    hp: turretHp(level),
    defenses: turretDefenses(level),
    initiativeBonus: turretInitiativeBonus(level),
    disarmDc: moderateDc(level),
    xp: 100 + (level - 1) * 33,
  };
}

/** The label that marks a delve turret token for the engine converter. */
export const TURRET_TOKEN_LABEL = 'Delve Turret';

/**
 * Build a placed turret as a map TOKEN (the Ward-stone pattern): the map
 * renders it and the party can tap it as a target. It carries NO
 * `monsterData` — nothing but the delve converter should read it as a
 * creature — and its whole statblock rides in `trapData`.
 */
export function makeDelveTurret(
  arch: TurretArchetype, level: number, x: number, y: number, idSeed: string, hostUid: string,
): MapToken {
  const p = turretPayload(arch, level);
  return {
    id: `proving-turret-${idSeed}`,
    name: arch.name,
    x, y,
    size: 'medium',
    color: arch.color,
    initials: arch.initials,
    statusEffects: [],
    elevation: 0,
    hidden: true,                    // the mirror un-hides it once seen
    ownerId: hostUid,
    visionRange: 0,
    isPlayerControlled: false,
    alignment: 'enemy',
    encounterLabel: TURRET_TOKEN_LABEL,
    currentHp: p.hp, maxHp: p.hp,
    initiativeModifier: p.initiativeBonus,
    trapData: JSON.stringify(p),
  };
}

/** Seeded pick of turret archetypes (no repeats until the roster wraps). */
export function pickTurretArchetypes(rng: Rng, count: number): TurretArchetype[] {
  const pool = [...TURRET_ARCHETYPES];
  const out: TurretArchetype[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  }
  return out;
}
