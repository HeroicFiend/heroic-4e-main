/**
 * GAP HUNT (pass69 — compiler verdict audit): hybrid-sentinel-ranger-3.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s `hybrid-sentinel-ranger-3`
 * (Ranger/Sentinel hybrid, level 3) seats Thwarting Shot (Encounter:1,
 * ID_FMP_POWER_4389). Full findings: rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-hybrid-sentinel-ranger-3.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourcePower, printed } from './gap-compile-source.js';
import { parseEffectText } from '../../src/combat/effectText.js';

/** hybrid-sentinel-ranger-3's derived ability spread (Dex 16 base + the race's chosen +2 -> 18). */
const HYBRID = { str: 11, con: 13, dex: 18, int: 10, wis: 14, cha: 12 };
const THWARTING_SHOT = 'ID_FMP_POWER_4389';
const THWARTING_SHOT_HASH = '48ee5e3b724286cd98fae3ab65d99eb9364e73a2c14f5606b18d584850d557dc';

describe('Thwarting Shot (Ranger Attack 3, Martial Power) — TWO riders joined by a bare "and", not one', () => {
  it('[printed] the target is BOTH slowed AND takes the attack-roll penalty, until the end of your next turn', () => {
    assert.match(
      printed(THWARTING_SHOT, THWARTING_SHOT_HASH, 'Hit'),
      /the target is slowed and takes a [–-]2 penalty to attack rolls until the end of your next turn/i,
    );
  });

  // GAP-9: `subjectBefore()` (packages/shared/src/combat/effectText.ts:1575-1579) walks back only to the
  // nearest COMMA or semicolon. "the target is slowed and takes a –2 penalty to attack rolls" joins its
  // two riders with a bare "and" and no comma, so when the attack-roll-penalty pattern (effectText.ts:
  // 2455-2462) calls `subjectBefore` on its match, there is no comma to stop at and the WHOLE preceding
  // clause — "the target is slowed and" — comes back as the "subject". `cover(i - subj.length, ...)`
  // then marks that entire span (condition included) as already spoken for, so the separate condition-
  // word matcher never sees "is slowed" as live text: it is not compiled AND it never reaches
  // `notAutomated` either, because coverage treats "already matched" as "already handled". The sheet
  // shows Thwarting Shot as a clean "automated" verdict with half its Hit line silently missing.
  it('compiles a slowed condition alongside the attack-roll penalty', () => {
    const { def, notAutomated } = compileSourcePower(THWARTING_SHOT, THWARTING_SHOT_HASH, {
      level: 3, className: 'ranger', abilities: HYBRID, attackBonus: 7, weaponDieExpr: '1d10',
    });
    const slowed = def.hit.some(e => e.kind === 'condition' && (e as { condition?: string }).condition === 'slowed');
    if (!slowed) {
      assert.notDeepEqual(notAutomated, [], 'if slowed is not compiled, it must at minimum be honestly noted as dropped');
    }
    assert.equal(slowed, true, 'the printed Hit line applies slowed AND the attack-roll penalty, not just the penalty');
  });

  it('both riders take the printed clock, in the printed order', () => {
    const { def } = compileSourcePower(THWARTING_SHOT, THWARTING_SHOT_HASH, {
      level: 3, className: 'ranger', abilities: HYBRID, attackBonus: 7, weaponDieExpr: '1d10',
    });
    const slowed = def.hit.find(e => e.kind === 'condition') as { condition?: string; duration?: string } | undefined;
    const penalty = def.hit.find(e => e.kind === 'attackPenalty') as { value?: number; duration?: string } | undefined;
    assert.equal(slowed?.condition, 'slowed');
    assert.equal(slowed?.duration, 'eont', 'the one printed clock scopes the conjoined PAIR, not just the penalty');
    assert.equal(penalty?.value, -2);
    assert.equal(penalty?.duration, 'eont');
    assert.ok(def.hit.indexOf(slowed as never) < def.hit.indexOf(penalty as never), 'the card prints the slow first');
  });
});

describe('conjoined riders — the three joiners the corpus writes for one condition + one modifier', () => {
  // pass69 finding 4, generalised. `subjectBefore` walks back only to the nearest comma or semicolon, so a pair
  // joined by a BARE "and" reached ONE matcher, which took the condition for part of its own subject and
  // `cover()`d it: the condition neither compiled nor reached `notAutomated`. `expandConjoinedRiders` now
  // restates the condition half as a clause of its own, carrying the shared clock. Corpus: 420 elements print
  // "<subject> is <condition> [,] and (takes|gains|suffers|receives|grants) …", 388 of them with the bare "and".
  const ABIL = { str: 18, con: 13, dex: 18, int: 10, wis: 14, cha: 12 };
  const shapes: Array<[string, string]> = [
    ['bare "and"', '1[W] + Dexterity modifier damage, and the target is slowed and takes a -2 penalty to attack rolls until the end of your next turn.'],
    ['", and"', '1[W] + Dexterity modifier damage, and the target is slowed, and takes a -2 penalty to attack rolls until the end of your next turn.'],
    ['"and also"', '1[W] + Dexterity modifier damage, and the target is slowed and also takes a -2 penalty to attack rolls until the end of your next turn.'],
  ];
  for (const [label, line] of shapes) {
    it(`${label}: the condition and the penalty both compile, both on the printed clock`, () => {
      const r = parseEffectText(line, { who: 'hit', abilities: ABIL, sourceLabel: 'probe' });
      assert.deepEqual(r.notAutomated, []);
      const slowed = r.effects.find(e => e.kind === 'condition') as { condition?: string; duration?: string } | undefined;
      const penalty = r.effects.find(e => e.kind === 'attackPenalty') as { value?: number; duration?: string } | undefined;
      assert.equal(slowed?.condition, 'slowed', `${label}: the condition`);
      assert.equal(slowed?.duration, 'eont', `${label}: the shared clock reaches the condition`);
      assert.equal(penalty?.value, -2, `${label}: the penalty`);
      assert.equal(penalty?.duration, 'eont');
    });
  }

  it('the same split for a condition joined to a BONUS and to a DAMAGE rider, not only to a penalty', () => {
    const ca = parseEffectText('The target is dazed and grants combat advantage until the end of your next turn.', { who: 'hit', abilities: ABIL });
    assert.deepEqual(ca.notAutomated, []);
    assert.equal((ca.effects.find(e => e.kind === 'condition') as { condition?: string } | undefined)?.condition, 'dazed');
    assert.ok(ca.effects.some(e => e.kind === 'grantCA'));
    const dmg = parseEffectText('1[W] + Strength modifier damage, and the target is immobilized and takes 5 fire damage until the end of your next turn.', { who: 'hit', abilities: ABIL });
    assert.deepEqual(dmg.notAutomated, []);
    assert.equal((dmg.effects.find(e => e.kind === 'condition') as { condition?: string } | undefined)?.condition, 'immobilized');
  });

  it('what the split must NOT touch: a bare condition LIST, a condition with its own save-ends clock, and a tail under a predicate', () => {
    // "dazed and weakened" is one list under one clock, not a condition plus a verb phrase — still one saveGroup.
    const list = parseEffectText('The target is dazed and weakened (save ends both).', { who: 'hit', abilities: ABIL });
    assert.deepEqual(list.notAutomated, []);
    assert.equal(list.effects.length, 1);
    assert.equal(list.effects[0].kind, 'saveGroup');
    // A condition carrying its own "(save ends)" keeps it; the tail's absence of a clock does not overwrite it.
    const own = parseEffectText('The target is dazed (save ends) and takes 5 fire damage.', { who: 'hit', abilities: ABIL });
    assert.equal((own.effects.find(e => e.kind === 'condition') as { duration?: string } | undefined)?.duration, 'saveEnds');
    // A tail under a predicate the grammar cannot read is left exactly as printed — reported, never half-applied.
    const guarded = parseEffectText('The target is slowed and takes a -2 penalty to attack rolls if it is bloodied.', { who: 'hit', abilities: ABIL });
    assert.notDeepEqual(guarded.notAutomated, []);
  });
});
