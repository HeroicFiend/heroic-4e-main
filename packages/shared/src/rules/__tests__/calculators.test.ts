/**
 * Rules engine calculator tests.
 *
 * Tests the pure calculation functions against known-correct values.
 * These run without a database or Vue — just math.
 *
 * Run with: npx tsx --test packages/shared/src/rules/__tests__/calculators.test.ts
 * (or integrate with your test runner)
 */

import { describe, it, assert } from 'node:test';
import { strict as assertStrict } from 'node:assert';

import { modifier, halfLevel, getTier, calculatePointBuyCost, isValidPointBuy, calculateTotalScores, calculateLevelBoostTotals } from '../abilities.js';
import { resolveTypedBonuses, createBonus } from '../bonusStacking.js';
import { calculateHP, calculateBloodied, calculateSurges, calculateSurgeValue, calculateInitiative, neckEnhancementByLevel, parseArmorCalc } from '../defenses.js';
import { calculateHybridHP, calculateHybridSurges } from '../hybrid.js';
import { getFeatSlotCount, getPsionicPowerPoints, getSpellbookSlots } from '../slots.js';
import { POINT_BUY_BUDGET } from '../constants.js';
import type { AbilityScores, TypedBonus } from '../types.js';

// ── Ability Score Tests ─────────────────────────────────────

describe('modifier', () => {
  it('calculates standard modifiers', () => {
    assertStrict.equal(modifier(10), 0);
    assertStrict.equal(modifier(11), 0);
    assertStrict.equal(modifier(12), 1);
    assertStrict.equal(modifier(18), 4);
    assertStrict.equal(modifier(20), 5);
    assertStrict.equal(modifier(8), -1);
    assertStrict.equal(modifier(1), -5);
  });
});

describe('halfLevel', () => {
  it('floors correctly', () => {
    assertStrict.equal(halfLevel(1), 0);
    assertStrict.equal(halfLevel(2), 1);
    assertStrict.equal(halfLevel(5), 2);
    assertStrict.equal(halfLevel(10), 5);
    assertStrict.equal(halfLevel(11), 5);
    assertStrict.equal(halfLevel(20), 10);
    assertStrict.equal(halfLevel(30), 15);
  });
});

describe('getTier', () => {
  it('returns correct tier', () => {
    assertStrict.equal(getTier(1), 'heroic');
    assertStrict.equal(getTier(10), 'heroic');
    assertStrict.equal(getTier(11), 'paragon');
    assertStrict.equal(getTier(20), 'paragon');
    assertStrict.equal(getTier(21), 'epic');
    assertStrict.equal(getTier(30), 'epic');
  });
});

describe('point buy', () => {
  it('validates standard PHB default (all 10s + Str 8) costs 0', () => {
    const scores: AbilityScores = { Str: 8, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
    assertStrict.equal(calculatePointBuyCost(scores, 'Str'), 0);
    assertStrict.equal(isValidPointBuy(scores, 'Str'), true);
  });

  it('rejects over-budget allocation', () => {
    const scores: AbilityScores = { Str: 18, Con: 18, Dex: 18, Int: 18, Wis: 18, Cha: 18 };
    assertStrict.equal(isValidPointBuy(scores, 'Str'), false);
  });

  it('accepts a reasonable build at exactly 22 points', () => {
    // 16, 14, 14, 10, 10, 8 with Str as low
    // Str(8)=0, Con(14)=5, Dex(14)=5, Int(10)=0, Wis(10)=0, Cha(16)=9 → total=19? Let me recalculate
    // Actually: Str low cost table: 8=0. Others normal: 14=5, 14=5, 10=0, 10=0, 16=9 → 19. Not 22.
    // Let's do: Str=8(0), Con=16(9), Dex=14(5), Int=11(1), Wis=14(5), Cha=12(2) = 22
    const scores: AbilityScores = { Str: 8, Con: 16, Dex: 14, Int: 11, Wis: 14, Cha: 12 };
    assertStrict.equal(calculatePointBuyCost(scores, 'Str'), 22);
    assertStrict.equal(isValidPointBuy(scores, 'Str'), true);
  });
});

describe('calculateTotalScores', () => {
  it('sums base + racial + level boosts', () => {
    const base: AbilityScores = { Str: 16, Con: 14, Dex: 12, Int: 10, Wis: 13, Cha: 11 };
    const racial: Partial<AbilityScores> = { Str: 2 };
    const boosts: Partial<AbilityScores> = { Str: 1, Con: 1 };
    const total = calculateTotalScores(base, racial, boosts);
    assertStrict.equal(total.Str, 19);
    assertStrict.equal(total.Con, 15);
    assertStrict.equal(total.Dex, 12);
  });
});

// ── Bonus Stacking Tests ────────────────────────────────────

describe('typed bonus stacking', () => {
  it('stacks untyped bonuses', () => {
    const bonuses: TypedBonus[] = [
      createBonus(1, 'untyped', 'Source A'),
      createBonus(2, 'untyped', 'Source B'),
    ];
    const result = resolveTypedBonuses(bonuses);
    assertStrict.equal(result.total, 3);
    assertStrict.equal(result.active.length, 2);
    assertStrict.equal(result.suppressed.length, 0);
  });

  it('does NOT stack same-type bonuses (takes highest)', () => {
    const bonuses: TypedBonus[] = [
      createBonus(1, 'feat', 'Weapon Focus'),
      createBonus(2, 'feat', 'Weapon Specialization'),
    ];
    const result = resolveTypedBonuses(bonuses);
    assertStrict.equal(result.total, 2);  // NOT 3
    assertStrict.equal(result.active.length, 1);
    assertStrict.equal(result.suppressed.length, 1);
    assertStrict.equal(result.active[0].source, 'Weapon Specialization');
  });

  it('stacks different-type bonuses', () => {
    const bonuses: TypedBonus[] = [
      createBonus(2, 'feat', 'Weapon Focus'),
      createBonus(1, 'enhancement', 'Magic Weapon +1'),
      createBonus(1, 'untyped', 'Misc'),
    ];
    const result = resolveTypedBonuses(bonuses);
    assertStrict.equal(result.total, 4);  // 2 feat + 1 enhancement + 1 untyped
  });

  // Ability-type bonuses: "higher of two ability modifiers" for defenses
  // From XML statadd type="Ability" — e.g., Will = max(Wis mod, Cha mod)
  it('ability type: takes higher of positive and negative (Will: Wis+3, Cha-1)', () => {
    const bonuses: TypedBonus[] = [
      createBonus(3, 'ability', 'Wisdom'),
      createBonus(-1, 'ability', 'Charisma'),
    ];
    const result = resolveTypedBonuses(bonuses);
    assertStrict.equal(result.total, 3);  // max(+3, -1) = +3, NOT +3 + (-1) = +2
    assertStrict.equal(result.active.length, 1);
    assertStrict.equal(result.suppressed.length, 1);
    assertStrict.equal(result.active[0].source, 'Wisdom');
  });

  it('ability type: both negative takes least-negative (Fort: Str-1, Con-2)', () => {
    const bonuses: TypedBonus[] = [
      createBonus(-1, 'ability', 'Strength'),
      createBonus(-2, 'ability', 'Constitution'),
    ];
    const result = resolveTypedBonuses(bonuses);
    assertStrict.equal(result.total, -1);  // max(-1, -2) = -1
    assertStrict.equal(result.active.length, 1);
    assertStrict.equal(result.active[0].source, 'Strength');
  });

  it('ability type: single bonus passes through', () => {
    const bonuses: TypedBonus[] = [
      createBonus(2, 'ability', 'Intelligence'),
    ];
    const result = resolveTypedBonuses(bonuses);
    assertStrict.equal(result.total, 2);
    assertStrict.equal(result.active.length, 1);
  });

  it('ability type: both zero takes one (suppresses other)', () => {
    const bonuses: TypedBonus[] = [
      createBonus(0, 'ability', 'Wisdom'),
      createBonus(0, 'ability', 'Charisma'),
    ];
    const result = resolveTypedBonuses(bonuses);
    assertStrict.equal(result.total, 0);
    assertStrict.equal(result.active.length, 1);
    assertStrict.equal(result.suppressed.length, 1);
  });
});

// ── HP / Defense Tests ──────────────────────────────────────

describe('calculateHP', () => {
  it('Fighter L1: 15 + 14 (Con) = 29', () => {
    assertStrict.equal(calculateHP(15, 6, 14, 1), 29);
  });

  it('Fighter L5: 15 + 15 (Con) + 6*4 = 54', () => {
    assertStrict.equal(calculateHP(15, 6, 15, 5), 54);
  });

  it('Wizard L1: 10 + 12 (Con) = 22', () => {
    assertStrict.equal(calculateHP(10, 4, 12, 1), 22);
  });
});

describe('calculateSurges', () => {
  it('Fighter with Con 14 (+2): 9 + 2 = 11', () => {
    assertStrict.equal(calculateSurges(9, 2), 11);
  });
});

describe('hybrid HP', () => {
  it('averages base and per-level HP', () => {
    // Fighter(15,6) + Wizard(10,4) → avg base=12, avg per-level=5
    const hp = calculateHybridHP(
      { hpBase: 15, hpPerLevel: 6 },
      { hpBase: 10, hpPerLevel: 4 },
      12, 1  // Con 12, level 1
    );
    assertStrict.equal(hp, 24);  // 12 + 12 + 5*0
  });
});

describe('hybrid surges', () => {
  it('averages surge base', () => {
    // Fighter(9) + Wizard(6) → avg = 7
    const surges = calculateHybridSurges(9, 6, 12);  // Con 12, mod +1
    assertStrict.equal(surges, 8);  // 7 + 1
  });
});

describe('neck enhancement', () => {
  it('calculates enhancement by item level', () => {
    assertStrict.equal(neckEnhancementByLevel(1), 1);
    assertStrict.equal(neckEnhancementByLevel(5), 1);
    assertStrict.equal(neckEnhancementByLevel(6), 2);
    assertStrict.equal(neckEnhancementByLevel(11), 3);
    assertStrict.equal(neckEnhancementByLevel(16), 4);
    assertStrict.equal(neckEnhancementByLevel(21), 5);
    assertStrict.equal(neckEnhancementByLevel(26), 6);
    assertStrict.equal(neckEnhancementByLevel(null), 0);
  });
});

describe('armor parsing', () => {
  it('parses plate armor', () => {
    const result = parseArmorCalc('Plate Armor +2');
    assertStrict.equal(result.baseAC, 8);
    assertStrict.equal(result.enhancement, 2);
    assertStrict.equal(result.heavy, true);
  });

  it('parses leather armor', () => {
    const result = parseArmorCalc('Leather Armor');
    assertStrict.equal(result.baseAC, 2);
    assertStrict.equal(result.enhancement, 0);
    assertStrict.equal(result.heavy, false);
  });

  it('returns zero for no armor', () => {
    const result = parseArmorCalc(null);
    assertStrict.equal(result.baseAC, 0);
    assertStrict.equal(result.heavy, false);
  });
});

// ── Slot Tests ──────────────────────────────────────────────

describe('feat slots', () => {
  it('L1 standard: 1 feat', () => {
    assertStrict.equal(getFeatSlotCount(1), 1);
  });

  it('L1 Human: 2 feats', () => {
    assertStrict.equal(getFeatSlotCount(1, 'Human'), 2);
  });

  it('L30: 18 feats', () => {
    assertStrict.equal(getFeatSlotCount(30), 18);
  });

  it('L30 Human: 19 feats', () => {
    assertStrict.equal(getFeatSlotCount(30, 'Human'), 19);
  });
});

describe('psionic power points', () => {
  it('L1: 2 PP', () => {
    assertStrict.equal(getPsionicPowerPoints(1), 2);
  });

  it('L3: 4 PP', () => {
    assertStrict.equal(getPsionicPowerPoints(3), 4);
  });

  it('L7: 6 PP', () => {
    assertStrict.equal(getPsionicPowerPoints(7), 6);
  });
});

describe('spellbook slots', () => {
  it('L1 Wizard: 2 daily learned, 1 prepared', () => {
    const slots = getSpellbookSlots(1, 'Wizard');
    assertStrict.equal(slots.dailyLearned, 2);
    assertStrict.equal(slots.dailyPrepared, 1);
  });

  it('L5 Wizard: 4 daily learned, 2 prepared', () => {
    const slots = getSpellbookSlots(5, 'Wizard');
    assertStrict.equal(slots.dailyLearned, 4);
    assertStrict.equal(slots.dailyPrepared, 2);
  });
});

// ── Initiative ─────────────────────────────────────────────

describe('calculateInitiative', () => {
  it('base: Dex mod + half level', () => {
    assertStrict.equal(calculateInitiative(14, 4), 4); // +2 dex, +2 half-level
    assertStrict.equal(calculateInitiative(10, 1), 0);
  });

  it('typed misc bonuses stack across types, not within', () => {
    const bonuses: TypedBonus[] = [
      createBonus(2, 'feat', 'Battle Intuition'),
      createBonus(2, 'power', 'Combat Leader'),
    ];
    assertStrict.equal(calculateInitiative(14, 4, bonuses), 8);
    // Two feat bonuses: only the higher applies
    const sameType: TypedBonus[] = [
      createBonus(2, 'feat', 'Battle Intuition'),
      createBonus(4, 'feat', 'Improved Initiative'),
    ];
    assertStrict.equal(calculateInitiative(14, 4, sameType), 8); // 2+2+4
  });

  it('ability substitution replaces Dex when better (Battle Intuition)', () => {
    // Eben repro: level 4, Dex 12 (+1), Wis 18 (+4), +2 feat +2 power → +10
    const bonuses: TypedBonus[] = [
      createBonus(2, 'feat', 'Battle Intuition'),
      createBonus(2, 'power', 'Combat Leader'),
    ];
    assertStrict.equal(calculateInitiative(12, 4, bonuses, 4), 10);
    // Substitution never LOWERS: high Dex, low substitute → Dex wins
    assertStrict.equal(calculateInitiative(18, 4, bonuses, 1), 10); // +4 dex
    // No substitution arg behaves as before
    assertStrict.equal(calculateInitiative(12, 4, bonuses), 7);
  });
});
