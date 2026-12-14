/**
 * D&D 4e Monster types — shared between client and server.
 *
 * All monster-related interfaces, enums, and constants.
 * Math formulas are in the client-side monsterMath.ts.
 */

// ── Monster Classification ──────────────────────────────────────────────────

export type MonsterRole =
  | 'artillery' | 'brute' | 'controller'
  | 'lurker' | 'skirmisher' | 'soldier';

export type MonsterGroupRole = 'standard' | 'elite' | 'solo' | 'minion';

export type MonsterOrigin =
  | 'aberrant' | 'elemental' | 'fey' | 'immortal'
  | 'natural' | 'shadow';

export type MonsterType =
  | 'animate' | 'beast' | 'humanoid' | 'magical beast'
  | 'undead' | 'dragon' | 'giant' | 'construct'
  | 'ooze' | 'plant' | 'vermin';

export type MonsterSize = 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';

export const MONSTER_ROLE_LABELS: Record<MonsterRole, string> = {
  artillery: 'Artillery',
  brute: 'Brute',
  controller: 'Controller',
  lurker: 'Lurker',
  skirmisher: 'Skirmisher',
  soldier: 'Soldier',
};

export const MONSTER_ROLE_DESCRIPTIONS: Record<MonsterRole, string> = {
  artillery: 'Ranged damage dealer. High damage from distance, lower defenses up close.',
  brute: 'High HP, high damage melee combatant. Lower AC but hits hard.',
  controller: 'Manipulates the battlefield with area attacks and conditions.',
  lurker: 'Hides and strikes with devastating single attacks. Low sustained damage.',
  skirmisher: 'Mobile melee striker. Moves around the battlefield to gain advantage.',
  soldier: 'High AC frontline defender. Locks down enemies and protects allies.',
};

export const MONSTER_GROUP_ROLE_LABELS: Record<MonsterGroupRole, string> = {
  standard: 'Standard',
  elite: 'Elite',
  solo: 'Solo',
  minion: 'Minion',
};

export const MONSTER_ORIGIN_LABELS: Record<MonsterOrigin, string> = {
  aberrant: 'Aberrant',
  elemental: 'Elemental',
  fey: 'Fey',
  immortal: 'Immortal',
  natural: 'Natural',
  shadow: 'Shadow',
};

export const MONSTER_TYPE_LABELS: Record<MonsterType, string> = {
  animate: 'Animate',
  beast: 'Beast',
  humanoid: 'Humanoid',
  'magical beast': 'Magical Beast',
  undead: 'Undead',
  dragon: 'Dragon',
  giant: 'Giant',
  construct: 'Construct',
  ooze: 'Ooze',
  plant: 'Plant',
  vermin: 'Vermin',
};

export const MONSTER_SIZE_LABELS: Record<MonsterSize, string> = {
  tiny: 'Tiny',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  huge: 'Huge',
  gargantuan: 'Gargantuan',
};

// ── Ability Scores ──────────────────────────────────────────────────────────

export interface MonsterAbilityScores {
  str: number;
  con: number;
  dex: number;
  int: number;
  wis: number;
  cha: number;
}

export const DEFAULT_ABILITY_SCORES: MonsterAbilityScores = {
  str: 14, con: 14, dex: 14, int: 10, wis: 12, cha: 10,
};

/** Suggested ability score arrays by role (primary / secondary / tertiary). */
export const SUGGESTED_ABILITIES: Record<MonsterRole, MonsterAbilityScores> = {
  artillery:   { str: 10, con: 12, dex: 16, int: 14, wis: 14, cha: 10 },
  brute:       { str: 18, con: 16, dex: 10, int: 8,  wis: 12, cha: 10 },
  controller:  { str: 10, con: 14, dex: 12, int: 16, wis: 14, cha: 12 },
  lurker:      { str: 14, con: 12, dex: 16, int: 10, wis: 14, cha: 10 },
  skirmisher:  { str: 14, con: 12, dex: 16, int: 10, wis: 14, cha: 10 },
  soldier:     { str: 16, con: 14, dex: 12, int: 10, wis: 14, cha: 10 },
};

// ── Monster Powers ──────────────────────────────────────────────────────────

export type MonsterActionType = 'standard' | 'move' | 'minor' | 'free' | 'triggered' | 'trait' | 'aura';
// 'daily' exists for DMG2 companion characters built through the monster
// builder (Reddit launch thread) — regular monsters rarely
// use it, but companions track daily attack/utility powers like PCs.
export type MonsterPowerUsage = 'at-will' | 'encounter' | 'recharge' | 'daily';
export type MonsterAttackType = 'melee' | 'ranged' | 'close' | 'area' | 'personal';
export type MonsterDefense = 'AC' | 'Fortitude' | 'Reflex' | 'Will';

/** A single component of one hit's damage, not an independently triggered hit. */
export interface MonsterDamagePart {
  expression: string;
  types: string[];
}

/** Exact additive hit clause retained at import; consumers must apply one hit's
 * mitigation/trigger semantics while retaining each component's own types.
 * Legacy hitDamage/hitEffect stay intact until the compiler opts into this field. */
export interface MonsterDamagePacket {
  parts: MonsterDamagePart[];
  /** Printed TOTAL critical components; these are not extra dice to maximize. */
  criticalParts?: MonsterDamagePart[];
  /** An ATTACK-roll qualifier printed ahead of the damage ("+15 on opportunity
   *  attacks", "with a +1 bonus to the attack roll for each adjacent ally").
   *  Consumed so the damage behind it can be read; the consumer must carry or
   *  diagnose it, never drop it. */
  leadQualifier?: string;
  sourceText: string;
  /** Unconsumed suffix, including any unrecognized critical clause. */
  remainder: string;
}

export interface MonsterPower {
  id: string;
  name: string;
  actionType: MonsterActionType;
  usage: MonsterPowerUsage;
  rechargeValue?: number;        // 2-6 for recharge powers
  /** A printed recharge condition ("when first bloodied") — the kit reads a recharge with no die as recharge-when-bloodied. */
  rechargeCondition?: string;
  keywords: string[];
  attackType?: MonsterAttackType;
  range?: string;                // "Melee 1", "Ranged 10", "Close burst 3"
  targets?: string;              // "One creature", "Each enemy in burst"
  /** The printed target phrase when the kit is not given it ("a dazed humanoid" — a restriction the engine cannot
   *  check); the stat block prints it, the kit keeps its default target. */
  targetText?: string;
  /** Printed text before the attack clause in an old-format block ("Make two attacks"). */
  attackPreamble?: string;
  /** A printed use condition ("usable only while bloodied"); 0.8.330: also the MM3 "Requirement:" line ("The hengeyokai
   *  must be in badger or hybrid form."), the two joined by "; " when a block prints both. */
  requirement?: string;
  attackBonus?: number;          // Override auto-calculated
  bloodiedAttackBonus?: number;  // Explicit alternate total printed on the attack
  defense?: MonsterDefense;      // "AC", "Fortitude", "Reflex", "Will"
  hitDamagePacket?: MonsterDamagePacket; // Source-preserving additive damage; optional for old saves
  hitDamage?: string;            // "2d8 + 5 damage"
  hitEffect?: string;            // Additional effects on hit
  missEffect?: string;           // Half damage, etc.
  /** 0.8.340 (rIfnIlKMjK16hZ7r8Y0A): the MM3 save-progression lines, printed after the Hit. */
  firstFailedSave?: string;      // "First Failed Saving Throw: …"
  secondFailedSave?: string;     // "Second Failed Saving Throw: …"
  aftereffect?: string;          // "Aftereffect: …"
  effect?: string;               // Non-attack effect text
  triggerCondition?: string;     // For triggered actions
  triggerResponse?: 'reaction' | 'interrupt' | 'opportunity';
  /** MM3 triggered powers whose response is not an immediate/opportunity
   *  action: "Effect (Free Action):" / "(No Action):". The engine's
   *  TriggerDef.actionCost needs the distinction (a free-action response
   *  never competes with the one-immediate-per-round budget). */
  triggerAction?: 'free' | 'none';
  /** The raw Attack line ("Melee 2 (one creature); +9 vs. AC. If the
   *  dragon targets only one creature, it can make this attack twice…").
   *  The kit compiler reads the tail for per-target attack counts. */
  attackText?: string;
  auraRange?: number;            // For auras (1-10)
  auraEffect?: string;
  sustainAction?: MonsterActionType;
  isBasicAttack?: boolean;
  sortOrder: number;
}

// ── Monster Traits ──────────────────────────────────────────────────────────

export interface MonsterTrait {
  id: string;
  name: string;
  description: string;
  keywords?: string[];
}

// ── Resistances ─────────────────────────────────────────────────────────────

export const DAMAGE_TYPES = [
  'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic',
  'poison', 'psychic', 'radiant', 'thunder', 'all',
] as const;

export type DamageType = typeof DAMAGE_TYPES[number];

export interface MonsterResistance {
  type: DamageType | string;
  value: number;
  /** 0.8.351 (O-ITEMS): a "variable" resistance's printed uses per encounter ("Resist 15 variable (2/encounter)"). */
  uses?: number;
  /** 0.8.351 (O-ITEMS): a "variable" resistance's own type list ("… acid, cold, fire, lightning, or poison only"). */
  types?: string[];
}

// ── Senses ──────────────────────────────────────────────────────────────────

export const MONSTER_SENSES = [
  'blindsight', 'darkvision', 'low-light vision', 'tremorsense', 'truesight',
] as const;

// ── Languages ───────────────────────────────────────────────────────────────

export const COMMON_LANGUAGES = [
  'Common', 'Abyssal', 'Deep Speech', 'Draconic', 'Dwarven',
  'Elven', 'Giant', 'Goblin', 'Primordial', 'Supernal', 'telepathy',
] as const;

// ── Alignments ──────────────────────────────────────────────────────────────

export const MONSTER_ALIGNMENTS = [
  'Unaligned', 'Good', 'Lawful Good', 'Evil', 'Chaotic Evil',
] as const;

// ── Solo Phases (boss fight stages) ─────────────────────────────────────────

/**
 * A solo monster phase represents a stage of a boss fight.
 * At different HP thresholds, the monster's abilities change.
 * Typical: Phase 1 (100-50%), Phase 2 (50-25% bloodied), Phase 3 (25-0% critical).
 */
export interface SoloPhase {
  id: string;
  name: string;                   // "Fury Unleashed", "Desperate Rage", etc.
  hpThresholdPercent: number;     // 100 = start, 50 = bloodied, 25 = critical
  /** Powers that activate or change in this phase */
  powers: MonsterPower[];
  /** Traits that activate in this phase */
  traits: MonsterTrait[];
  /** Description of what changes ("The dragon's eyes glow red...") */
  description?: string;
  /** Stat modifiers for this phase (e.g., +2 attack when bloodied) */
  attackModifier?: number;
  damageModifier?: number;
  acModifier?: number;
  speedModifier?: number;
}

// ── Complete Monster ────────────────────────────────────────────────────────

export interface Monster {
  id: string;
  name: string;
  /** Compendium entry UUID when parsed from a compendium statblock —
   *  links roster rows back to the printable entry (/print/statblocks). */
  entryUuid?: string;
  /** Custom portrait (Firebase Storage URL) — statblock + spawned tokens. */
  portraitUrl?: string;
  level: number;                // 1-40
  role: MonsterRole;
  groupRole: MonsterGroupRole;
  origin: MonsterOrigin;
  type: MonsterType;
  size: MonsterSize;
  keywords: string[];

  // Ability scores
  abilities: MonsterAbilityScores;

  // Defenses (auto-calculated, can be overridden)
  hp: number;
  bloodiedValue: number;        // hp / 2
  ac: number;
  fortitude: number;
  reflex: number;
  will: number;

  // Overrides — if set, replace auto-calculated values
  hpOverride?: number;
  acOverride?: number;
  fortOverride?: number;
  refOverride?: number;
  willOverride?: number;

  // Movement
  speed: number;
  speedModifiers: string[];     // "fly 6", "swim 4", "teleport 3"

  // Combat
  initiative: number;           // auto: level/2 + dex mod
  initiativeOverride?: number;
  actionPoints: number;         // 0 standard, 1 elite, 2 solo
  defenseScopes?: Array<{defense:MonsterDefense; value:number; when:'bloodied'|'opportunity'|'ranged'}>;
  defenseNotes?: string[];
  savingThrowScopes?: Array<{value:number; against:string[]}>;
  savingThrowNotes?: string[];
  savingThrows: number;         // +0 standard, +2 elite, +5 solo
  /** HP regained at the start of the monster's turn (0 = none). */
  regeneration?: number;

  // Resistances & immunities
  resistances: MonsterResistance[];
  immunities: string[];
  vulnerabilities: MonsterResistance[];

  // Senses
  perception: number;
  senses: string[];
  /** 0.8.325: the special senses' printed ranges ("blindsight 10" → { blindsight: 10 }). `senses` keeps the bare names
   *  (the monster builder's checkboxes read them); absent = no range printed. */
  senseRanges?: Partial<Record<'blindsight' | 'truesight' | 'tremorsense', number>>;

  // Languages
  languages: string[];

  // Skills (only trained skills with bonus)
  skills: Record<string, number>;

  // Powers, traits, equipment
  powers: MonsterPower[];
  traits: MonsterTrait[];
  equipment: string[];

  // Solo phases (boss fight stages — only for solo monsters)
  soloPhases?: SoloPhase[];

  // ── Companion Characters (DMG2 p.27) ──
  /** True = this is a Companion Character, not a monster: always standard
   *  (never elite/solo/minion), has healing surges, levels with the
   *  party. Saved under the 'companion' homebrew category. */
  isCompanion?: boolean;
  /** Healing surges per day (from the printed statblock or the DMG2
   *  class table — entered by the DM, never invented). */
  healingSurges?: number;
  /** Surge value; defaults to floor(hp / 4) when unset. */
  surgeValue?: number;

  // Alignment & description
  alignment: string;
  description?: string;
  flavor?: string;

  // XP (auto-calculated from level + groupRole)
  xp: number;

  // Tags for community discoverability
  tags: string[];

  // Metadata
  sourcePackId?: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/** Create a blank monster with sensible defaults. */
export function createDefaultMonster(createdBy: string): Partial<Monster> {
  return {
    id: '',
    name: '',
    level: 1,
    role: 'brute',
    groupRole: 'standard',
    origin: 'natural',
    type: 'humanoid',
    size: 'medium',
    keywords: [],
    abilities: { ...DEFAULT_ABILITY_SCORES },
    speed: 6,
    speedModifiers: [],
    resistances: [],
    immunities: [],
    vulnerabilities: [],
    senses: [],
    languages: ['Common'],
    skills: {},
    powers: [],
    traits: [],
    equipment: [],
    alignment: 'Unaligned',
    tags: [],
    createdBy,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}
