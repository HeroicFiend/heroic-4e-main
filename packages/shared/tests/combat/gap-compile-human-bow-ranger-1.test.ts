/**
 * GAP HUNT (pass69 — compiler verdict audit): human-bow-ranger-1.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s `human-bow-ranger-1`
 * (Bow Ranger, level 1) seats Commanding Confrontation (Daily:0,
 * ID_FMP_POWER_10599) and Twin Strike (At-Will:0, ID_FMP_POWER_87). Full
 * findings: rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-human-bow-ranger-1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourcePower, printed } from './gap-compile-source.js';

/** human-bow-ranger-1's derived ability spread (Dex 16 base + the race's chosen +2 -> 18). */
const BOW_RANGER = { str: 11, con: 12, dex: 18, int: 10, wis: 14, cha: 13 };
const COMMANDING_CONFRONTATION = 'ID_FMP_POWER_10599';
const COMMANDING_CONFRONTATION_HASH = '75b05987e84af264f6bc44fa579b1bb338cc47db64e0e8d5ba1aba0ed1d11d75';
const TWIN_STRIKE = 'ID_FMP_POWER_87';
const TWIN_STRIKE_HASH = '44dad5f6c2b1e0dd6542171427f2da3a66e49006dc94d4ff44ee41b2c0a10327';

describe('Commanding Confrontation (Ranger Attack 1, Martial Power 2) — a STANDING quarry bonus, not a same-attack rider', () => {
  it('[printed] the bonus damage is for FUTURE melee attacks against the quarry, until it stops being the quarry', () => {
    assert.match(
      printed(COMMANDING_CONFRONTATION, COMMANDING_CONFRONTATION_HASH, 'Effect'),
      /Until the target is no longer your quarry, your melee attacks against it deal extra damage equal to 2 \+ your Wisdom modifier/i,
    );
  });

  // GAP-2: the "(takes|deals) (extra|additional) ... damage equal to ... modifier" pattern
  // (packages/shared/src/combat/effectText.ts, ~line 2007-2025) has no guard for a leading "Until
  // <condition>, " durational/persistent scope — it extracts the number and marks `extra: true` (a
  // same-SWING rider, per its own doc comment: "the engine folds it into THAT ATTACK's damage roll")
  // regardless of whether the sentence describes the power's OWN attack or a standing effect on FUTURE
  // ones. The result: Commanding Confrontation's daily RANGED attack gets +2/+Wis bonus damage added to
  // ITSELF, immediately, instead of setting up a melee-only bonus against the quarry for later turns.
  // The dropped "Until..." qualifier lands in `notAutomated`, which reads as "nothing happened" when in
  // fact the wrong thing did.
  it('does not add the quarry’s standing melee bonus to this (ranged) daily attack’s own damage', () => {
    const { def } = compileSourcePower(COMMANDING_CONFRONTATION, COMMANDING_CONFRONTATION_HASH, {
      level: 1, className: 'ranger', abilities: BOW_RANGER, attackBonus: 6, weaponDieExpr: '1d10',
    });
    const extraOnThisAttack = def.effect.some(e => e.kind === 'damage' && (e.damage as { extra?: boolean }).extra);
    assert.equal(extraOnThisAttack, false, 'the +2+Wis bonus must not land on Commanding Confrontation\'s own attack');
  });

  it('compiles a standing melee damage modifier against the quarry, for the printed clock', () => {
    const { def, notAutomated } = compileSourcePower(COMMANDING_CONFRONTATION, COMMANDING_CONFRONTATION_HASH, {
      level: 1, className: 'ranger', abilities: BOW_RANGER, attackBonus: 6, weaponDieExpr: '1d10',
    });
    assert.deepEqual(notAutomated, [], 'the clause now reads whole — the clock is no longer a leftover');
    const mod = def.effect.find(e => e.kind === 'modifier') as
      { modifier: { applies: string; value: number; against?: { attackType?: string[]; from?: string } }; duration?: unknown; who?: string } | undefined;
    assert.ok(mod, 'no standing modifier compiled');
    assert.equal(mod?.modifier.applies, 'damage');
    assert.equal(mod?.modifier.value, 4, '2 + Wisdom modifier (+2) on this build');
    assert.deepEqual(mod?.modifier.against?.attackType, ['melee'], 'the printed scope: MELEE attacks only');
    assert.equal(mod?.modifier.against?.from, 'target', 'and only against this power\u2019s own target — resolved to the condition\u2019s vsId when it lands');
    assert.equal(mod?.who, 'self', 'the bonus is the ranger\u2019s, not the quarry\u2019s');
    assert.deepEqual(mod?.duration, { kind: 'while', state: 'designatedBy', who: 'subject', label: 'quarry' },
      '"until the target is no longer your quarry" is a clock, not a missing duration');
  });
});

describe('guard — Twin Strike (Ranger Attack 1, PHB): "One or two creatures", two attacks', () => {
  it('[source] one target gets two swings; two targets get one swing each — the printed "one or two" branch', () => {
    assert.match(printed(TWIN_STRIKE, TWIN_STRIKE_HASH, 'Targets'), /One or two creatures/i);
    const { def, notAutomated } = compileSourcePower(TWIN_STRIKE, TWIN_STRIKE_HASH, {
      level: 1, className: 'ranger', abilities: BOW_RANGER, attackBonus: 6, weaponDieExpr: '1d10',
    });
    assert.deepEqual(notAutomated, []);
    assert.equal(def.targets.count, 'two');
    assert.equal(def.targets.attacksPerTarget, 2, 'two swings when only one target is chosen (attack.ts: attacksPerTarget resets to 1 once a SECOND target is picked)');
  });
});
