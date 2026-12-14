/**
 * Lane E1 (after 0.8.361) — tracker UtnQLLbf item 1 ("Stamp", L25): "warding wind
 * should give a defense bonus, with mark of warding it should be +3 instead of +2".
 *
 * The run: Warding Wind DID give its bonus — the hit at seq 436 shows "AC 37 + Warding Wind 2" (39 vs a 39: a hit, ties go
 * to the attacker). What it did not do is Mark of Warding (ID_FMP_FEAT_1398): "Whenever one of your powers grants a bonus to
 * a defense, increase that bonus by 1. Whenever you mark an enemy, that enemy takes a -3 penalty to attack rolls for attacks
 * that don't target you instead of the normal -2 penalty." Both sentences were notes. Now each is a standing flag the
 * engine reads where the number is made.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e1-1129-mark-of-warding.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey, PowerDef } from '../../src/combat/index.js';

const AB = { str: 16, con: 12, dex: 14, int: 10, wis: 22, cha: 12 } as Record<AbilityKey, number>;
const MARK_OF_WARDING = compileFeature({ id: 'ID_FMP_FEAT_1398', name: 'Mark of Warding', kind: 'feat', hasBuilderRules: false, level: null,
  text: "Whenever one of your powers grants a bonus to a defense, increase that bonus by 1. Whenever you mark an enemy, that enemy takes a -3 penalty to attack rolls for attacks that don't target you instead of the normal -2 penalty. You can master and perform rituals in the warding category and the Fluid Funds, Knock, and Leomund's Secret Chest rituals as if you had the Ritual Caster feat." } as never,
{ level: 25, abilities: AB, className: 'druid' } as never);

// Warding Wind's Effect, used from the bar (its trigger body is the same effect).
const WARD: PowerDef = power({ id: 'pw-ward', name: 'Warding Wind', kind: 'utility', action: 'minor', usage: { kind: 'encounter' }, keywords: ['primal'],
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'defenseBonus', value: 2, which: 'all', duration: 'eont', who: 'self' }] });
const MARK: PowerDef = power({ id: 'pw-mark', name: 'Challenge', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['martial'],
  area: { kind: 'closeBurst', size: 3 }, targets: { count: 'one', filter: 'enemy' }, effect: [{ kind: 'mark', duration: 'encounter', who: 'target' }] });

function table(features: string[]): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { name: 'Stamp', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 90, abilities: AB, features, powers: [WARD, MARK, mba(20, '1d8+5', { id: 'mba-h' })] }),
    pc('ally', { name: 'Ally', pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 20, maxHp: 90 }),
    monster('orc', { name: 'Orc', pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}
const bonusOf = (r: Runner) => r.at('hero').conditions.filter(c => c.kind === 'defenseBonus').map(c => c.data?.value);

describe('E1 — Mark of Warding, as read', () => {
  it('both sentences are standing flags, nothing noted but the rituals', () => {
    assert.deepEqual(MARK_OF_WARDING.features, ['powerDefenseBonusUp:1', 'markPenalty:3']);
    assert.ok(!MARK_OF_WARDING.lines.some(l => l.verdict === 'noted'), JSON.stringify(MARK_OF_WARDING.lines));
  });
});

describe('E1 — Mark of Warding, in play', () => {
  it('Warding Wind: +3 to all defenses with the feat, +2 without', () => {
    const r = table(MARK_OF_WARDING.features ?? []);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-ward', targetIds: [] });
    assert.deepEqual(bonusOf(r), [3]);
    const plain = table([]);
    plain.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-ward', targetIds: [] });
    assert.deepEqual(bonusOf(plain), [2]);
  });

  it('a creature the hero marks takes -3 attacking someone else (-2 without the feat)', () => {
    for (const [features, want] of [[MARK_OF_WARDING.features ?? [], -3], [[], -2]] as const) {
      const r = table([...features]);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mark', targetIds: ['orc'] });
      r.endTurn(); r.untilTurn('orc');
      r.d20(15);
      const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
      const term = evs(events, 'AttackResolved')[0].terms.find(t => /^marked by/.test(t.label));
      assert.equal(term?.value, want);
    }
  });
});
