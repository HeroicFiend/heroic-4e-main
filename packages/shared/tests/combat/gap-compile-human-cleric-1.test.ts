/**
 * GAP HUNT (pass69 — compiler verdict audit): human-cleric-1.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s `human-cleric-1`
 * (Cleric leader, level 1) seats Astral Seal (At-Will:0, ID_FMP_POWER_8286).
 * Full findings: rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-human-cleric-1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourcePower, printed } from './gap-compile-source.js';

/** human-cleric-1's derived ability spread (Wis 16 base + the race's chosen +2 -> 18). */
const CLERIC = { str: 14, con: 13, dex: 10, int: 11, wis: 18, cha: 12 };
const ASTRAL_SEAL = 'ID_FMP_POWER_8286';
const ASTRAL_SEAL_HASH = '09933fc1dd8ed0ad1d06d9dd060402a3cfaf7732acb55daeeeaa30f8fe7f96cc';
/** A SECOND card printing the same future-conditional subject, added by the compiler-fix lane from the same
 *  read-only source API (`ID_FMP_POWER_11105`, Rewarding Strike, Paladin Attack 1). Rows added after the audit
 *  carry `sourceHash` = sha256 of the canonical JSON of the retained `source` object; the guard is the same —
 *  a probe fails loudly if the printed card ever drifts. */
const REWARDING_STRIKE = 'ID_FMP_POWER_11105';
const REWARDING_STRIKE_HASH = '64647bfadc088697f5114ac88a0c7266a445d007ada2fbe413f9171fa6e5aa7b';

describe('Astral Seal (Cleric Attack 1, Divine Power) — the heal is conditional on a FUTURE ally hit, not immediate', () => {
  it('[printed] "The NEXT ally who HITS it before the end of your next turn" regains the hit points — not an ally chosen now', () => {
    assert.match(
      printed(ASTRAL_SEAL, ASTRAL_SEAL_HASH, 'Hit'),
      /The next ally who hits it before the end of your next turn regains hit points equal to 2 \+ your Charisma modifier/i,
    );
  });

  // GAP-4: the "(regains|heals) hit points equal to ... modifier" pattern (packages/shared/src/combat/
  // effectText.ts:2201-2231) extracts the amount and calls `whoFrom(subjectBefore(i), ctx)` on the FULL
  // preceding clause ("The next ally who hits it before the end of your next turn"); `whoFrom` has no
  // branch for a "the next X who VERBs" future-conditional subject (the file's own comment at line
  // 2242-2243 flags exactly this phrasing as needing "its own trigger", but only guards a DIFFERENT,
  // narrower pattern), so it falls through to the bare "ally" match and returns the generic `'ally'`
  // selector. The heal fires IMMEDIATELY on this hit, to a generically-chosen ally, with NO condition
  // that an ally actually go on to hit the marked target — and `notAutomated` is EMPTY: the sheet calls
  // this power fully "automated".
  it('does not heal an ally immediately on this hit (the heal is contingent on a later hit against the marked target)', () => {
    const { def, notAutomated } = compileSourcePower(ASTRAL_SEAL, ASTRAL_SEAL_HASH, {
      level: 1, className: 'cleric', abilities: CLERIC, attackBonus: 6,
    });
    const immediateHeal = def.hit.some(e => e.kind === 'heal');
    if (immediateHeal) {
      assert.notDeepEqual(notAutomated, [], 'an immediate heal here must at least be honestly noted as not matching the conditional print');
    }
  });

  // The shape the fix compiles instead: a STANDING trigger on the granting character, offered once, for the
  // printed clock, whose body pays the ALLY who hit — `filter.onlyOther: 'target'` binds the event's
  // counterpart (the creature the ally hit) to this power's own target, which is what "hits IT" names.
  it('compiles a standing trigger: the next ally who hits the marked target, once, until the end of your next turn', () => {
    const { def, notAutomated } = compileSourcePower(ASTRAL_SEAL, ASTRAL_SEAL_HASH, {
      level: 1, className: 'cleric', abilities: CLERIC, attackBonus: 6,
    });
    assert.deepEqual(notAutomated, []);
    const grant = def.hit.find(e => e.kind === 'grantTrigger') as
      { trigger: { when: string; filter?: Record<string, unknown>; then: { effects?: Array<{ kind: string }> } }; duration?: string } | undefined;
    assert.ok(grant, 'no standing trigger compiled');
    assert.equal(grant?.trigger.when, 'allyHits');
    assert.equal(grant?.trigger.filter?.onlyOther, 'target');
    assert.equal(grant?.trigger.filter?.oncePerEncounter, true, '"the NEXT ally" is one payout, not one per hit');
    assert.equal(grant?.duration, 'eont', '"before the end of your next turn"');
    const heal = grant?.trigger.then.effects?.find(e => e.kind === 'heal') as { amount?: number; who?: string } | undefined;
    // 2 + Charisma modifier (+1), baked to 3 by `substituteAbilityCounts` before the clause grammar runs — the
    // SAME number the old, wrongly-immediate heal carried; only when and to whom it is paid has changed.
    assert.equal(heal?.amount, 3);
    assert.equal(heal?.who, 'triggeringAlly', 'the ally who hit is paid, not a generically-chosen one');
    // …and nothing heals on this hit.
    assert.equal(def.hit.some(e => e.kind === 'heal'), false);
  });
});

describe('Rewarding Strike (Paladin Attack 1, Divine Power) — the same future-conditional subject on a second card', () => {
  it('[printed] "The next ally who hits the target before the START of your next turn regains hit points equal to your Constitution modifier"', () => {
    assert.match(
      printed(REWARDING_STRIKE, REWARDING_STRIKE_HASH, 'Hit'),
      /The next ally who hits the target before the start of your next turn regains hit points equal to your Constitution modifier/i,
    );
  });

  // Source-backed second witness for the same grammar rule: a different class, a different ability on the
  // amount, a different clock word ("start", not "end"), and the subject sitting in a trailing clause after the
  // damage expression rather than in a sentence of its own. 23 corpus elements print a "the next X who/that
  // VERBs" subject; 13 of them name an ally hitting this power's own target.
  it('compiles the same standing trigger, with the printed clock read as the start of your next turn', () => {
    // Con 20 (+5) so the amount is unmistakably the Constitution modifier: `substituteAbilityCounts` resolves a
    // BARE "your Constitution modifier" to its number before the clause grammar runs (unlike Astral Seal's
    // "2 + your Charisma modifier", which keeps the ability word), so the heal carries `amount`, not `ability`.
    const { def, notAutomated } = compileSourcePower(REWARDING_STRIKE, REWARDING_STRIKE_HASH, {
      level: 1, className: 'paladin', abilities: { ...CLERIC, con: 20 }, attackBonus: 6, weaponDieExpr: '1d8',
    });
    assert.deepEqual(notAutomated, []);
    assert.equal(def.hit.some(e => e.kind === 'heal'), false, 'nothing heals on this hit');
    const grant = def.hit.find(e => e.kind === 'grantTrigger') as
      { trigger: { when: string; filter?: Record<string, unknown>; then: { effects?: Array<{ kind: string }> } }; duration?: string } | undefined;
    assert.ok(grant, 'no standing trigger compiled');
    assert.equal(grant?.trigger.when, 'allyHits');
    assert.equal(grant?.trigger.filter?.onlyOther, 'target');
    assert.equal(grant?.duration, 'sont', '"before the START of your next turn"');
    const heal = grant?.trigger.then.effects?.find(e => e.kind === 'heal') as { amount?: number; who?: string } | undefined;
    assert.equal(heal?.amount, 5, 'Constitution 20 -> +5');
    assert.equal(heal?.who, 'triggeringAlly');
  });
});
