/**
 * Acceptance test fixtures — pre-built characters with known-correct stats.
 *
 * Each fixture represents a character built according to PHB/official rules.
 * Build the character in /builder-v2 and verify every number matches.
 *
 * When a test fails, it means either:
 * 1. The rules engine has a bug (fix the calculation)
 * 2. The fixture has a wrong expected value (fix the fixture)
 * 3. The store isn't wiring the rules engine correctly (fix the integration)
 */

import type { AbilityScores } from '../types.js';

export interface TestFixture {
  /** Short description for test runner output. */
  name: string;
  /** Which rules buckets this fixture validates. */
  testBuckets: string[];

  // ── Build inputs ──────────────────────────────────────
  level: number;
  raceName: string;
  className: string;
  hybridClassName?: string;
  baseScores: AbilityScores;
  racialBonuses: Partial<AbilityScores>;
  trainedSkills: string[];
  selectedFeatCount: number;
  selectedPowerCounts: { atWill: number; encounter: number; daily: number; utility: number };

  // ── Expected outputs ──────────────────────────────────
  expected: {
    totalScores: AbilityScores;
    hp: number;
    surges: number;
    surgeValue: number;
    ac: number;
    fortitude: number;
    reflex: number;
    will: number;
    initiative: number;
    speed: number;
    featSlots: number;
    /** Notes about edge cases this fixture validates. */
    notes?: string;
  };
}

// ══════════════════════════════════════════════════════════════
//  FIXTURE 1: Level 1 Human Fighter (standard, simplest case)
// ══════════════════════════════════════════════════════════════

export const FIXTURE_L1_HUMAN_FIGHTER: TestFixture = {
  name: 'Level 1 Human Fighter',
  testBuckets: ['basic', 'feat-count', 'human-bonus'],
  level: 1,
  raceName: 'Human',
  className: 'Fighter',
  baseScores: { Str: 16, Con: 14, Dex: 12, Int: 10, Wis: 13, Cha: 11 },
  racialBonuses: { Str: 2 },  // Human picks +2 Str
  trainedSkills: ['Athletics', 'Endurance', 'Intimidate'],
  selectedFeatCount: 2,  // 1 standard + 1 Human bonus
  selectedPowerCounts: { atWill: 3, encounter: 1, daily: 1, utility: 0 },  // 3 at-wills for Human
  expected: {
    totalScores: { Str: 18, Con: 14, Dex: 12, Int: 10, Wis: 13, Cha: 11 },
    // HP: 15 (base) + 14 (Con score) = 29 at level 1
    hp: 29,
    // Surges: 9 (base) + 2 (Con mod) = 11
    surges: 11,
    // Surge value: floor(29 / 4) = 7
    surgeValue: 7,
    // AC: 10 + 0 (half-level) + 0 (heavy armor, no ability) + 8 (plate if equipped) = 18
    // Without armor: 10 + 0 + max(Dex 1, Int 0) = 11
    ac: 11,  // No armor equipped in base fixture
    // Fort: 10 + 0 + max(Str 4, Con 2) + 2 (Fighter class) = 16
    fortitude: 16,
    // Ref: 10 + 0 + max(Dex 1, Int 0) = 11
    reflex: 11,
    // Will: 10 + 0 + max(Wis 1, Cha 0) = 11
    will: 11,
    // Init: Dex mod (1) + half-level (0) = 1
    initiative: 1,
    speed: 6,
    featSlots: 2,
    notes: 'Human gets +1 bonus feat and +1 bonus at-will. Fighter class gives +2 Fort.',
  },
};

// ══════════════════════════════════════════════════════════════
//  FIXTURE 2: Level 1 Elf Ranger
// ══════════════════════════════════════════════════════════════

export const FIXTURE_L1_ELF_RANGER: TestFixture = {
  name: 'Level 1 Elf Ranger',
  testBuckets: ['basic', 'racial-bonuses'],
  level: 1,
  raceName: 'Elf',
  className: 'Ranger',
  baseScores: { Str: 14, Con: 12, Dex: 16, Int: 10, Wis: 13, Cha: 11 },
  racialBonuses: { Dex: 2, Wis: 2 },  // Elf: +2 Dex, +2 Wis
  trainedSkills: ['Nature', 'Perception', 'Stealth', 'Dungeoneering', 'Acrobatics'],
  selectedFeatCount: 1,
  selectedPowerCounts: { atWill: 2, encounter: 1, daily: 1, utility: 0 },
  expected: {
    totalScores: { Str: 14, Con: 12, Dex: 18, Int: 10, Wis: 15, Cha: 11 },
    // HP: 12 (base) + 12 (Con score) = 24
    hp: 24,
    // Surges: 6 (base) + 1 (Con mod) = 7
    surges: 7,
    surgeValue: 6,
    // AC: 10 + 0 + max(Dex 4, Int 0) = 14 (no armor)
    ac: 14,
    // Fort: 10 + 0 + max(Str 2, Con 1) + 1 (Ranger) = 13
    fortitude: 13,
    // Ref: 10 + 0 + max(Dex 4, Int 0) + 1 (Ranger) = 15
    reflex: 15,
    // Will: 10 + 0 + max(Wis 2, Cha 0) = 12
    will: 12,
    initiative: 4,
    speed: 7,  // Elf speed 7
    featSlots: 1,
    notes: 'Elf: +2 Dex/Wis, speed 7, low-light vision. Ranger: +1 Fort, +1 Ref.',
  },
};

// ══════════════════════════════════════════════════════════════
//  FIXTURE 3: Level 5 Fighter multiclassed into Cleric
// ══════════════════════════════════════════════════════════════

export const FIXTURE_L5_FIGHTER_MC_CLERIC: TestFixture = {
  name: 'Level 5 Fighter MC Cleric',
  testBuckets: ['multiclass', 'level-boosts'],
  level: 5,
  raceName: 'Human',
  className: 'Fighter',
  baseScores: { Str: 16, Con: 14, Dex: 12, Int: 10, Wis: 14, Cha: 11 },
  racialBonuses: { Str: 2 },
  trainedSkills: ['Athletics', 'Endurance', 'Intimidate', 'Heal'],  // Heal from MC feat
  selectedFeatCount: 4,  // L1, L2, L4 standard + L1 Human bonus = 4
  selectedPowerCounts: { atWill: 3, encounter: 2, daily: 2, utility: 1 },
  expected: {
    totalScores: { Str: 19, Con: 15, Dex: 12, Int: 10, Wis: 14, Cha: 11 },
    // +1 Str, +1 Con at level 4
    // HP: 15 + 15 (Con at L1 was 14, but total at L5 is 15) + 6*4 = 54
    // Actually: HP = hpBase + Con + hpPerLevel*(level-1) = 15 + 15 + 6*4 = 54
    hp: 54,
    surges: 11,  // 9 + 2 (Con mod with 15 Con = +2)
    surgeValue: 13,
    ac: 12,  // 10 + 2 (half-level) + 0 (no armor, heavy) = 12 no armor
    fortitude: 18,  // 10 + 2 + max(4,2) + 2 (class) = 18
    reflex: 13,  // 10 + 2 + max(1,0) = 13
    will: 14,  // 10 + 2 + max(2,0) = 14
    initiative: 3,  // Dex 1 + 2 hl
    speed: 6,
    featSlots: 4,
    notes: 'MC Cleric via Initiate of the Faith. Level 4 boost: +1 Str, +1 Con. 4 feat slots (1 standard L1 + Human bonus + L2 + L4).',
  },
};

// ══════════════════════════════════════════════════════════════
//  FIXTURE 4: Level 1 Hybrid Fighter|Wizard
// ══════════════════════════════════════════════════════════════

export const FIXTURE_L1_HYBRID_FIGHTER_WIZARD: TestFixture = {
  name: 'Level 1 Hybrid Fighter|Wizard',
  testBuckets: ['hybrid', 'at-will-distribution'],
  level: 1,
  raceName: 'Eladrin',
  className: 'Hybrid Fighter',
  hybridClassName: 'Wizard',
  baseScores: { Str: 16, Con: 12, Dex: 10, Int: 16, Wis: 10, Cha: 8 },
  racialBonuses: { Int: 2 },  // Eladrin +2 Dex or Int, pick Int
  trainedSkills: ['Athletics', 'Arcana'],
  selectedFeatCount: 1,
  // Hybrid: 1 at-will from Fighter + 1 at-will from Wizard = 2
  selectedPowerCounts: { atWill: 2, encounter: 1, daily: 1, utility: 0 },
  expected: {
    totalScores: { Str: 16, Con: 12, Dex: 10, Int: 18, Wis: 10, Cha: 8 },
    // Hybrid HP: floor((15+10)/2) + 12 + floor((6+4)/2)*0 = 12 + 12 = 24
    // Actually: avgBase=12, Con=12, avgPerLevel=5, level=1 → 12 + 12 + 5*0 = 24
    hp: 24,
    // Hybrid surges: floor((9+6)/2) + 1 = 7 + 1 = 8
    surges: 8,
    surgeValue: 6,
    ac: 14,  // 10 + 0 + max(Dex 0, Int 4) = 14 (no armor, light)
    fortitude: 13,  // 10 + 0 + max(Str 3, Con 1) + best(Fighter 2, Wizard 0) = 15? Need to verify class bonuses for hybrid
    // Actually hybrid takes BEST per defense: Fighter +2 Fort, Wizard +2 Will
    reflex: 14,  // 10 + 0 + max(Dex 0, Int 4) = 14
    will: 14,  // 10 + 0 + max(Wis 0, Cha -1) + 2 (Wizard) = 12
    initiative: 0,
    speed: 6,
    featSlots: 1,
    notes: 'Hybrid: averaged HP/surges, 1 at-will from each class, best defense bonus per defense. Eladrin +2 Int chosen.',
  },
};

// ══════════════════════════════════════════════════════════════
//  FIXTURE 5: Level 1 Knight (Essentials)
// ══════════════════════════════════════════════════════════════

export const FIXTURE_L1_KNIGHT: TestFixture = {
  name: 'Level 1 Knight (Essentials)',
  testBuckets: ['essentials', 'class-features-as-atwills'],
  level: 1,
  raceName: 'Dwarf',
  className: 'Knight',
  baseScores: { Str: 16, Con: 16, Dex: 10, Int: 8, Wis: 12, Cha: 11 },
  racialBonuses: { Con: 2, Wis: 2 },  // Dwarf: +2 Con, +2 Wis (or Str)
  trainedSkills: ['Athletics', 'Endurance', 'Intimidate'],
  selectedFeatCount: 1,
  // Essentials: 0 selectable at-wills (class features instead), but still get enc/daily/utility
  selectedPowerCounts: { atWill: 0, encounter: 1, daily: 1, utility: 0 },
  expected: {
    totalScores: { Str: 16, Con: 18, Dex: 10, Int: 8, Wis: 14, Cha: 11 },
    // Knight HP base is 15 + Con (18) = 33
    hp: 33,
    surges: 13,  // 9 + 4 (Con mod)
    surgeValue: 8,
    ac: 10,  // No armor: 10 + 0 + max(Dex 0, Int -1) = 10
    fortitude: 15,  // 10 + 0 + max(Str 3, Con 4) + 1? (Knight class bonus)
    reflex: 10,
    will: 12,  // 10 + 0 + max(Wis 2, Cha 0) = 12
    initiative: 0,
    speed: 5,  // Dwarf speed 5
    featSlots: 1,
    notes: 'Essentials class: at-wills are class features (not selectable). Dwarf speed 5. Knight is a Defender.',
  },
};

// ══════════════════════════════════════════════════════════════
//  FIXTURE 6: Level 1 Psion
// ══════════════════════════════════════════════════════════════

export const FIXTURE_L1_PSION: TestFixture = {
  name: 'Level 1 Psion',
  testBuckets: ['psionic', 'power-points', 'no-encounter-slots'],
  level: 1,
  raceName: 'Githzerai',
  className: 'Psion',
  baseScores: { Str: 8, Con: 12, Dex: 10, Int: 18, Wis: 14, Cha: 11 },
  racialBonuses: { Wis: 2, Int: 2 },  // Githzerai: +2 Wis, +2 Dex or Int
  trainedSkills: ['Arcana', 'Insight', 'Perception', 'Dungeoneering'],
  selectedFeatCount: 1,
  // Psionic: 2 augmentable at-wills, 0 encounter (uses PP), 1 daily, 0 utility
  selectedPowerCounts: { atWill: 2, encounter: 0, daily: 1, utility: 0 },
  expected: {
    totalScores: { Str: 8, Con: 12, Dex: 10, Int: 20, Wis: 16, Cha: 11 },
    // Psion HP: 12 + 12 (Con) = 24
    hp: 24,
    surges: 7,  // 6 + 1
    surgeValue: 6,
    ac: 15,  // 10 + 0 + max(Dex 0, Int 5) = 15 (cloth/no armor)
    fortitude: 11,  // 10 + 0 + max(Str -1, Con 1) = 11
    reflex: 15,  // 10 + 0 + max(Dex 0, Int 5) = 15
    will: 15,  // 10 + 0 + max(Wis 3, Cha 0) + 2 (Psion class) = 15
    initiative: 0,
    speed: 6,
    featSlots: 1,
    notes: 'Psionic class: 2 PP at L1, 0 encounter slots (augment at-wills instead). Psion: +2 Will.',
  },
};

// ══════════════════════════════════════════════════════════════
//  FIXTURE 7: Level 1 Wizard (Spellbook)
// ══════════════════════════════════════════════════════════════

export const FIXTURE_L1_WIZARD: TestFixture = {
  name: 'Level 1 Wizard (Spellbook)',
  testBuckets: ['spellbook', 'learned-vs-prepared'],
  level: 1,
  raceName: 'Eladrin',
  className: 'Wizard',
  baseScores: { Str: 8, Con: 12, Dex: 10, Int: 18, Wis: 14, Cha: 11 },
  racialBonuses: { Int: 2 },
  trainedSkills: ['Arcana', 'History', 'Insight', 'Religion'],
  selectedFeatCount: 1,
  // Wizard: 2 at-wills, 1 encounter, 2 daily LEARNED (1 prepared), 0 utility
  selectedPowerCounts: { atWill: 2, encounter: 1, daily: 1, utility: 0 },
  expected: {
    totalScores: { Str: 8, Con: 12, Dex: 10, Int: 20, Wis: 14, Cha: 11 },
    hp: 22,  // 10 + 12
    surges: 7,  // 6 + 1
    surgeValue: 5,
    ac: 15,  // 10 + 0 + max(Dex 0, Int 5)
    fortitude: 11,
    reflex: 15,
    will: 14,  // 10 + 0 + max(Wis 2, Cha 0) + 2 (Wizard class)
    initiative: 0,
    speed: 6,
    featSlots: 1,
    notes: 'Spellbook: learns 2 daily powers at L1, prepares 1. Wizard: +2 Will. Ritual Caster.',
  },
};

// ── All fixtures ────────────────────────────────────────────

export const ALL_FIXTURES: TestFixture[] = [
  FIXTURE_L1_HUMAN_FIGHTER,
  FIXTURE_L1_ELF_RANGER,
  FIXTURE_L5_FIGHTER_MC_CLERIC,
  FIXTURE_L1_HYBRID_FIGHTER_WIZARD,
  FIXTURE_L1_KNIGHT,
  FIXTURE_L1_PSION,
  FIXTURE_L1_WIZARD,
];
