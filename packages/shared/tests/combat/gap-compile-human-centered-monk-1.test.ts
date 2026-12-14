/**
 * GAP HUNT (pass69 — compiler verdict audit): human-centered-monk-1.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s `human-centered-monk-1`
 * (Monk, level 1) seats Centered Flurry of Blows (a class feature granted
 * through Class Feature:ID_FMP_CLASS_FEATURE_1543, compiled from its own
 * power card ID_FMP_POWER_7448). Full findings:
 * rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-human-centered-monk-1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourcePower, printed } from './gap-compile-source.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';

/** human-centered-monk-1's derived ability spread (Dex 16 base + the race's chosen +2 -> 18). */
const MONK = { str: 12, con: 11, dex: 18, int: 10, wis: 14, cha: 13 };
const CENTERED_FLURRY = 'ID_FMP_POWER_7448';
const CENTERED_FLURRY_HASH = '2516a83be2cea197cbc0dff8aa91c3e076ef7ea1cb15ee19a8f5931c83840f58';

describe('Centered Flurry of Blows (Monk class feature, PHB3) — the Target line is level-gated', () => {
  it('[printed] "One creature" below 11th level; "One or two" at 11th; "each enemy adjacent" only at 21st', () => {
    assert.equal(
      printed(CENTERED_FLURRY, CENTERED_FLURRY_HASH, 'Target'),
      'One creature\nLevel 11: One or two creatures\nLevel 21: Each enemy adjacent to you',
    );
  });

  // GAP-3: `targetsFrom()` (packages/shared/src/combat/compilePcPower.ts:507-528) regex-tests the
  // FULL raw multi-line Target field (`p.target`) for `count`/`filter` without stripping the higher-tier
  // "Level 11:"/"Level 21:" branches first — unlike the Hit line's OWN damage-dice scaling, which reads
  // the character's level before choosing a tier. Because the word "each" (and "enemy") appears in the
  // Level-21 branch, `/\b(?:each|all|every)\b/` and `/enem/` match the WHOLE blob and a level 1 seat's
  // Centered Flurry compiles as if it always read the level-21 line.
  it('reads the level 1 branch ("One creature"), not the level 21 branch, for a level 1 character', () => {
    const { def } = compileSourcePower(CENTERED_FLURRY, CENTERED_FLURRY_HASH, { level: 1, className: 'monk', abilities: MONK });
    assert.equal(def.targets.count, 'one');
    assert.equal(def.targets.filter, 'creature');
  });

  it('each tier is read at its own level: 1 -> one creature, 11 -> one or two, 21 -> each enemy', () => {
    const want = [
      [1, 'one', 'creature', 'One creature'],
      [10, 'one', 'creature', 'One creature'],
      [11, 'two', 'creature', 'One or two creatures'],
      [20, 'two', 'creature', 'One or two creatures'],
      [21, 'each', 'enemy', 'Each enemy adjacent to you'],
      [30, 'each', 'enemy', 'Each enemy adjacent to you'],
    ] as const;
    for (const [level, count, filter, text] of want) {
      const { def } = compileSourcePower(CENTERED_FLURRY, CENTERED_FLURRY_HASH, { level, className: 'monk', abilities: MONK });
      assert.equal(def.targets.count, count, `level ${level} count`);
      assert.equal(def.targets.filter, filter, `level ${level} filter`);
      assert.equal(def.targets.text, text, `level ${level} text — the branch the seat actually reads`);
    }
  });

  it('a Target line with no tiers is unchanged at every level', () => {
    // The tier reader is the SAME one the Hit line and the range line already use; a line with no "Level N:"
    // branch passes through it untouched, so nothing that resolved before resolves differently now.
    const { def: one } = compileSourcePower(CENTERED_FLURRY, CENTERED_FLURRY_HASH, { level: 1, className: 'monk', abilities: MONK });
    assert.equal(one.targets.text, 'One creature');
    for (const level of [1, 11, 21]) {
      const t = targetsProbe('One creature', level);
      assert.equal(t.count, 'one', `level ${level}`);
      assert.equal(t.filter, 'creature', `level ${level}`);
    }
  });
});

/** A bare Target line through the real compiler, so the tier reading is exercised without a fixture card. */
function targetsProbe(target: string, level: number): { count: string; filter: string; text?: string } {
  const { def } = compilePcPower({
    id: 'probe', name: 'Probe', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard Action',
    attackType: 'Melee 1', rangeLine: 'Melee 1', keywords: ['martial'], className: 'fighter', level: 1,
    target, attackLine: 'Strength vs. AC', hitLine: '1[W] damage.', missLine: null, effectLine: null,
    triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack',
  }, { level, abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 13, cha: 8 }, weaponDieExpr: '1d8', primaryAbility: 'str' });
  return def.targets as { count: string; filter: string; text?: string };
}

describe('a level-gated Target line on a power played through normal target selection', () => {
  // pass69 finding 10, generalised. Centered Flurry itself resolves through its own trigger, so the wrong field
  // mattered little THERE; it matters for any other card with a tiered Target line, which is what this pins.
  it('"One creature / Level 21: Two creatures" is one target until 21st level', () => {
    assert.equal(targetsProbe('One creature\nLevel 21: Two creatures', 1).count, 'one');
    assert.equal(targetsProbe('One creature\nLevel 21: Two creatures', 20).count, 'one');
    assert.equal(targetsProbe('One creature\nLevel 21: Two creatures', 21).count, 'two');
  });

  it('a tier that changes the FILTER as well as the count is read whole', () => {
    assert.equal(targetsProbe('One ally\nLevel 11: Each enemy adjacent to you', 1).filter, 'ally');
    assert.equal(targetsProbe('One ally\nLevel 11: Each enemy adjacent to you', 11).filter, 'enemy');
    assert.equal(targetsProbe('One ally\nLevel 11: Each enemy adjacent to you', 11).count, 'each');
  });
});
