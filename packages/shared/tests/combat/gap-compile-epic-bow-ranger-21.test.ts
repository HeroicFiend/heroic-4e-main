/**
 * GAP HUNT (pass69 — compiler verdict audit): epic-bow-ranger-21.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s `epic-bow-ranger-21`
 * (Bow Ranger epic, level 21) seats Careful Attack (At-Will:1,
 * ID_FMP_POWER_917) — the SAME power human-bow-ranger-1 (level 1) seats,
 * compiling correctly there. Full findings:
 * rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-epic-bow-ranger-21.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourcePower, printed } from './gap-compile-source.js';

/** epic-bow-ranger-21's derived ability spread (Dex/Wis raised at 4/8/14/18; pass67-character-panel-fixtures.json). */
const EPIC_RANGER = { str: 13, con: 14, dex: 26, int: 12, wis: 22, cha: 15 };
const CAREFUL_ATTACK = 'ID_FMP_POWER_917';
const CAREFUL_ATTACK_HASH = '5347df49a8d6e32000ab0c1ebefe59b61e140e3b059e0b3de196e6311b6f1346';

describe('Careful Attack (Ranger Attack 1, PHB) at 21st level — the dual melee/ranged scaling tail corrupts the ability used', () => {
  it('[printed] the 21st-level tail restates BOTH branches: "...(melee) or 2[W] + Dexterity modifier damage (ranged) at 21st level"', () => {
    assert.match(
      printed(CAREFUL_ATTACK, CAREFUL_ATTACK_HASH, 'Hit'),
      /Increase damage to 2\[W\] \+ Strength modifier damage \(melee\) or 2\[W\] \+ Dexterity modifier damage \(ranged\) at 21st level/i,
    );
  });

  it('[control] the SAME power compiles Dexterity correctly for a level 1 ranged-mode ranger (no scaling tail reached yet)', () => {
    // heroSetup.ts resolves a dual "Melee or Ranged weapon" card's attackType to the WIELDED mode before
    // compiling (a bow ranger -> 'Ranged'); a raw, unresolved "Melee or Ranged weapon" string is not what
    // the real pipeline ever hands the compiler, so the probe passes the same resolved value it would.
    const { def } = compileSourcePower(CAREFUL_ATTACK, CAREFUL_ATTACK_HASH, {
      level: 1, className: 'ranger', abilities: { str: 11, con: 12, dex: 18, int: 10, wis: 14, cha: 13 }, attackBonus: 8, weaponDieExpr: '1d10', attackType: 'Ranged',
    });
    const dmg = def.hit.find(e => e.kind === 'damage') as { damage: { ability?: string } } | undefined;
    assert.equal(dmg?.damage.ability, 'dex');
  });

  // GAP-8: `applyLevelScaling()`'s `INCREASE_RE` handling (packages/shared/src/combat/effectText.ts:
  // 486-502) replaces the Hit line's leading damage expression wholesale with whatever text sits between
  // "Increase damage to" and "at Nth level" once the tail applies. For Careful Attack the tail is not a
  // single dice expression but the ENTIRE dual "2[W] + Strength modifier damage (melee) or 2[W] +
  // Dexterity modifier damage (ranged)" clause; `strip()` (line 491) only trims a expression that ends
  // in the bare word "damage", which this compound clause does not (it ends "(ranged)"), so the
  // template's own appended " damage." (line 500-501) collides with it. The corrupted text then defeats
  // whatever downstream step normally picks the ranged-mode ability for a dual-mode Hit line, and the
  // compiler falls back to the FIRST-listed ability (Strength) regardless of the character's actual
  // equipped weapon. A level 21 archer (Dex +8, Str +1 here) gets Strength-based damage on an AT-WILL
  // power fired every turn.
  it('uses Dexterity, not Strength, for a level 21 ranged-mode ranger', () => {
    const { def } = compileSourcePower(CAREFUL_ATTACK, CAREFUL_ATTACK_HASH, {
      level: 21, className: 'ranger', abilities: EPIC_RANGER, attackBonus: 22, weaponDieExpr: '1d10', attackType: 'Ranged',
    });
    const dmg = def.hit.find(e => e.kind === 'damage') as { damage: { ability?: string; weaponDice?: number } } | undefined;
    assert.equal(dmg?.damage.ability, 'dex', 'Dex +8 vs. Str +1 on this build: the wrong ability changes real damage output by 7 per hit');
    assert.equal(dmg?.damage.weaponDice, 2, '2[W] at 21st level (the dice-count scaling is correct)');
  });

  // Both forms, at both tiers: level scaling raises the dice count and never touches which ability the
  // attack-form uses. The melee form is the same card wielded in melee (the sheet resolves a dual "Melee or
  // Ranged weapon" attackType to the wielded mode before compiling, so a probe passes what the seat would).
  it('the level tail changes the dice count only — the ability follows the attack form, at level 1 and at 21', () => {
    for (const [form, ability] of [['Melee', 'str'], ['Ranged', 'dex']] as const) {
      for (const [level, dice] of [[1, 1], [21, 2]] as const) {
        const { def, notAutomated } = compileSourcePower(CAREFUL_ATTACK, CAREFUL_ATTACK_HASH, {
          level, className: 'ranger', abilities: EPIC_RANGER, attackBonus: 22, weaponDieExpr: '1d10', attackType: form,
        });
        const dmg = def.hit.find(e => e.kind === 'damage') as { damage: { ability?: string; weaponDice?: number } } | undefined;
        assert.equal(dmg?.damage.ability, ability, `${form} at level ${level}: ability`);
        assert.equal(dmg?.damage.weaponDice, dice, `${form} at level ${level}: [W]`);
        assert.deepEqual(notAutomated, [], `${form} at level ${level}: the other delivery's branch must not be stranded`);
      }
    }
  });
});
