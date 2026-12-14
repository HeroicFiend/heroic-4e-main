/**
 * 0.8.351 (lane O-SIGHT-OA, item 5) — Enmity's Eye's two attack rolls and +1d6 radiant, owed since D-SIGHT (0.8.348
 * item 2: "Still notes: Enmity's Eye's 'two attack rolls if no other enemy is adjacent' and '+1d6 radiant'").
 *
 * RULES (texts as on prod, 2026-11-05)
 *   Enmity's Eye (Dragon 380, ID_FMP_FEAT_2028, prod 76d688c9-7380-4476-8399-63f4a3909ed0): "When you use evil eye of the
 *     Vistani against your oath of enmity target, you do not provoke opportunity attacks from that target. If no other
 *     enemy is adjacent to you when you do so, you make two attack rolls, taking either result. If you hit, you deal 1d6
 *     radiant damage in addition to the power's normal hit effect."
 *   Evil Eye of the Vistani (ID_FMP_POWER_10111, prod a2f3eb02-0059-4520-8185-c6634c03a189): Minor Action, Ranged 10,
 *     One creature, Intelligence, Wisdom, or Charisma + 3 vs. Will. Hit: "Until the end of your next turn, the target
 *     grants combat advantage to you and cannot willingly move closer to you."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-sight-oa-1105-enmitys-eye.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { evalPredicate } from '../../src/combat/modifiers.js';

const ENMITY = "When you use evil eye of the Vistani against your oath of enmity target, you do not provoke opportunity attacks from that target. If no other enemy is adjacent to you when you do so, you make two attack rolls, taking either result. If you hit, you deal 1d6 radiant damage in addition to the power's normal hit effect.";
const feat = () => compileFeature({ id: 'ee', name: "Enmity's Eye", kind: 'feat', text: ENMITY, hasBuilderRules: false, level: 5, owner: null } as never,
  { level: 5, abilities: { str: 10, con: 12, dex: 14, int: 10, wis: 18, cha: 16 } } as never);

const EVIL_EYE = power({
  name: 'Evil Eye of the Vistani', action: 'minor', usage: { kind: 'encounter' }, keywords: ['charm'],
  area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'will', bonus: 7, kind: 'ranged' }, hit: [],
});
const OTHER = power({
  name: 'Sacred Glare', action: 'standard', keywords: ['radiant'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'will', bonus: 7, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1d4', type: ['radiant'] } }],
});

/** The avenger at (4,4); the oath target `oathed` at (6,4) (not adjacent); `guard` adjacent when `crowded`. */
function field(opts: { crowded?: boolean; oath?: boolean; oathedAdjacent?: boolean } = {}): Runner {
  const f = feat();
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, className: 'avenger', powers: [EVIL_EYE, OTHER, mba(8)], modifiers: f.modifiers, triggers: f.triggers, noProvokeAttacks: f.noProvokeAttacks } as never),
      monster('oathed', { pos: { x: opts.oathedAdjacent ? 5 : 6, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80, defenses: { ac: 17, fort: 15, ref: 13, will: 15 } }),
      monster('guard', { pos: opts.crowded ? { x: 4, y: 5, elev: 0 } : { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ],
  }));
  r.start();
  if (opts.oath !== false) r.state.combatants.oathed.designations.oathOf = 'hero';
  return r;
}
const eye = (r: Runner) => r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['oathed'] } as never);
const naturalOf = (res: ReturnType<Runner['do']>) => evs(res, 'AttackResolved').find(e => e.attackerId === 'hero')?.natural;
const radiant = (res: ReturnType<Runner['do']>) => evs(res, 'DamageApplied').filter(e => e.targetId === 'oathed' && (e.damageType ?? []).includes('radiant')).reduce((n, e) => n + e.amount, 0);

describe('O-SIGHT-OA 5 — Enmity\'s Eye compiles all three sentences', () => {
  it('the exemption, a roll-twice and a +1d6 radiant rider, each held to evil eye against the oath target', () => {
    const f = feat();
    assert.equal(f.noProvokeAttacks?.length, 1);
    const twice = f.modifiers.find(m => m.applies === 'rollTwice');
    const extra = f.triggers.find(t => t.when === 'hit');
    assert.ok(twice && extra, JSON.stringify({ m: f.modifiers, t: f.triggers }));
    assert.deepEqual(twice!.predicate, { kind: 'and', all: [{ kind: 'power.name', any: ['evil eye of the vistani'] }, { kind: 'target.designated', which: 'oath' }, { kind: 'self.adjacentTo', who: 'enemy', min: 0, max: 0, exceptTarget: true }] });
    assert.deepEqual(extra!.filter, { powerName: ['evil eye of the vistani'], designated: 'oath' });
    assert.deepEqual(extra!.then.extraDamage, { dice: '1d6', type: ['radiant'] });
    assert.ok(f.lines.every(l => l.verdict === 'automated'), f.lines.map(l => `${l.verdict}: ${l.text}`).join(' | '));
  });

  it('`self.adjacentTo` with exceptTarget counts every adjacent enemy but the target', () => {
    const r = field({ oathedAdjacent: true });
    const ec = (target: string) => ({ state: r.state, terrain: undefined as never, attacker: r.at('hero'), target: r.at(target), power: null, attackKind: null, weapon: null, charging: false, isOpportunityAttack: false, ca: false, flanking: false });
    assert.equal(evalPredicate({ kind: 'self.adjacentTo', who: 'enemy', min: 0, max: 0, exceptTarget: true }, ec('oathed') as never).applies, true);
    assert.equal(evalPredicate({ kind: 'self.adjacentTo', who: 'enemy', min: 0, max: 0 }, ec('oathed') as never).applies, false);
  });
});

describe('O-SIGHT-OA 5 — at the table', () => {
  it('evil eye at the oath target, no other enemy adjacent: two d20s, the higher kept, and +1d6 radiant on the hit', () => {
    const r = field();
    r.d20(2, 17); r.die(6, 5);
    const res = eye(r);
    assert.equal(naturalOf(res), 17, 'the higher of the two rolls');
    assert.equal(evs(res, 'AttackResolved')[0]?.outcome, 'hit');
    assert.equal(radiant(res), 5, 'the 1d6 radiant');
  });

  it('another enemy adjacent: one roll (the 1d6 still rides a hit — "if you hit")', () => {
    const r = field({ crowded: true });
    // The guard's opportunity attack against the ranged attack rolls first (a natural 1), then the one evil-eye roll.
    r.d20(1, 17, 2); r.die(6, 4);
    const res = eye(r);
    assert.equal(naturalOf(res), 17, 'the first roll stands alone');
    assert.equal(radiant(res), 4);
  });

  it('a miss deals nothing', () => {
    const r = field();
    r.d20(2, 3);
    const res = eye(r);
    assert.equal(evs(res, 'AttackResolved')[0]?.outcome, 'miss');
    assert.equal(radiant(res), 0);
  });

  it('not the oath target: neither applies', () => {
    const r = field({ oath: false });
    r.d20(2, 17); r.die(6, 5);
    const res = eye(r);
    assert.equal(naturalOf(res), 2);
    assert.equal(radiant(res), 0);
  });

  it('another power at the oath target: neither applies', () => {
    const r = field();
    r.d20(2, 17); r.die(4, 1); r.die(6, 6);
    const res = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[1].def.id, targetIds: ['oathed'] } as never);
    assert.equal(naturalOf(res), 2);
  });
});
