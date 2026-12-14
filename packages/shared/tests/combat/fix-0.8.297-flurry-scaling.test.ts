/**
 * 0.8.297 — Flurry of Blows × Starblade Flurry, third pass (tracker zlVSYJBqxS533QqiXXga):
 * "At 15th level I should be hitting 3 enemies with FoB. 2 from being 11th level, and 1 from Starblade Flurry."
 * The override had only ever hit the triggering attack's target; the L11 "one or two creatures" and L21 "each enemy
 * adjacent to you" scaling were notes, and the not-targeted bonus was paid flat on the Starblade packet.
 *
 * 0.8.301 (schema 68) reshaped the packets: each creature the Target line allows is a nested `choose` over the
 * monk's adjacent enemies (the attack's own target leads the first; the second skips what the first damaged), so
 * the flurry can finish a neighbour when the attack killed its target — the shape assertions below read through
 * that nesting.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.297-flurry-scaling.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import type { AbilityKey, Decision, Effect, PowerDef, TriggerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 14, dex: 22, int: 10, wis: 18, cha: 10 };

function flurryTrigger(level: number): TriggerDef {
  const data = classFeaturesFor('monk', level, ['Stone Fist Flurry of Blows'], { abilities: AB });
  const t = (data.triggers ?? []).find(x => x.feature === 'flurry');
  assert.ok(t, 'the flurry trigger compiles');
  return t!;
}

type Pick = Extract<Effect, { kind: 'choose' }>;
type Dmg = Extract<Effect, { kind: 'damage' }>;
const asPick = (e: Effect | undefined): Pick => { assert.ok(e && e.kind === 'choose', `a pick, saw ${e?.kind}`); return e as Pick; };
const firstDamage = (effects: Effect[]): Dmg | undefined => {
  for (const e of effects) { if (e.kind === 'damage') return e; if (e.kind === 'choose') { const d = firstDamage(e.then); if (d) return d; } }
  return undefined;
};

describe('0.8.297 — the flurry\'s printed target scaling', () => {
  it('below 11: one adjacent enemy, the attack\'s target first, with the not-targeted bonus of +2 on the packet', () => {
    const fx = flurryTrigger(5).then.effects ?? [];
    assert.equal(fx.length, 1);
    const p = asPick(fx[0]);
    assert.equal(p.who, 'oneAdjacentEnemy');
    assert.equal(p.prefer, 'target');
    assert.deepEqual(p.then.map(e => [e.kind, (e as { who?: string }).who]), [['damage', 'target']]);
    assert.equal((p.then[0] as Dmg).damage.notAttackTargetBonus, 2);
  });
  it('11 to 20: one or two adjacent enemies — the second pick nested in the first and skipping what it hit, +4', () => {
    const fx = flurryTrigger(15).then.effects ?? [];
    assert.equal(fx.length, 1);
    const p1 = asPick(fx[0]);
    assert.equal(p1.prefer, 'target');
    assert.deepEqual(p1.then.map(e => e.kind), ['damage', 'choose']);
    const p2 = asPick(p1.then[1]);
    assert.equal(p2.except, 'hitThisList');
    assert.equal(p2.prefer, undefined);
    assert.deepEqual(p2.then.map(e => [e.kind, (e as { who?: string }).who]), [['damage', 'target']]);
    for (const d of [p1.then[0] as Dmg, p2.then[0] as Dmg]) assert.equal(d.damage.notAttackTargetBonus, 4);
  });
  it('21+: each enemy adjacent to the monk, +6', () => {
    const fx = flurryTrigger(25).then.effects ?? [];
    assert.deepEqual(fx.map(e => [e.kind, (e as { who?: string }).who]), [['damage', 'eachAdjacentEnemy']]);
    assert.equal((fx[0] as Dmg).damage.notAttackTargetBonus, 6);
  });
  it('Centered Flurry slides each creature its packet hits', () => {
    const data = classFeaturesFor('monk', 15, ['Centered Flurry of Blows'], { abilities: AB });
    const fx = (data.triggers ?? []).find(x => x.feature === 'flurry')!.then.effects ?? [];
    const p1 = asPick(fx[0]);
    assert.deepEqual(p1.then.map(e => [e.kind, (e as { who?: string }).who]), [['damage', 'target'], ['forcedMove', 'target'], ['choose', 'oneAdjacentEnemy']]);
    const p2 = asPick(p1.then[2]);
    assert.deepEqual(p2.then.map(e => [e.kind, (e as { who?: string }).who]), [['damage', 'target'], ['forcedMove', 'target']]);
  });
});

/** The seat's flurry card as heroSetup builds it: the compiled trigger on the Flurry power, plus Starblade's packet. */
function flurryPower(level: number, starblade: boolean): PowerDef {
  const trigger = flurryTrigger(level);
  const base = firstDamage(trigger.then.effects ?? [])!;
  const flat = parseInt(String(base.damage.dice), 10);
  const bonus = level >= 21 ? 6 : level >= 11 ? 4 : 2;
  const effects = [...(trigger.then.effects ?? [])];
  if (starblade) effects.push({ kind: 'damage', damage: { dice: String(flat), type: [], auto: true, notAttackTargetBonus: bonus }, who: 'oneEnemyWithin5', except: 'target' });
  return power({
    id: 'pw-flurry', name: 'Stone Fist Flurry of Blows', kind: 'feature', action: 'none', usage: { kind: 'atWill' },
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    trigger: { ...trigger, then: { ...trigger.then, effects } },
  });
}

const flurryDamage = (events: ReturnType<typeof runner>['log']) => evs(events, 'DamageApplied').filter(e => /Flurry/.test(e.label ?? '')).map(e => [e.targetId, e.amount] as const);
const openWindows = (events: ReturnType<typeof runner>['log']) => evs(events, 'DecisionOpened').map(e => e.decision).filter(x => x.kind === 'chooseTarget') as Array<Extract<Decision, { kind: 'chooseTarget' }>>;

describe('0.8.297 — at 15th level the flurry reaches three enemies with Starblade Flurry', () => {
  // Monk at (4,4); a (5,4) is the attack's target, b (4,5) adjacent, d (7,4) three squares off — the thrown target.
  const board = (auto: boolean) => {
    const r = runner(encounter({ combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 15, abilities: AB, powers: [mba(12, '1d8+6', { id: 'pw-mba' }), flurryPower(15, true)] }),
      monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('b', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('d', { pos: { x: 7, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ], options: { autoPlayerReactions: auto } }));
    r.start();
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['a'] });
    return { r, events };
  };

  it('the seat picks: the first adjacent window leads with the target; the second creature is the other neighbour; then the thrown window', () => {
    const { r, events } = board(false);
    // Pick 1 has two candidates (a, b) with the target first; the second pick and Starblade's queue behind it.
    const w1 = openWindows(events);
    assert.equal(w1.length, 1, `one window at a time; saw ${[...new Set(events.map(e => e.type))].join(',')}`);
    assert.deepEqual(w1[0].candidates, ['a', 'b']);
    const after1 = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: w1[0].id, targetId: 'a' });
    // Pick 2 has one candidate left (b), so the engine takes it; Starblade's window (d, with b already hit) opens.
    const w2 = openWindows(after1);
    assert.equal(w2.length, 1, 'the thrown-target window opens after the adjacent picks resolve');
    assert.ok(w2[0].candidates.includes('d'), JSON.stringify(w2[0].candidates));
    const after2 = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: w2[0].id, targetId: 'd' });
    const dmg = [...flurryDamage(events), ...flurryDamage(after1), ...flurryDamage(after2)].sort();
    // 3 + Str 3 = 6 on the target; +4 for the two creatures the basic attack did not target.
    assert.deepEqual(dmg, [['a', 6], ['b', 10], ['d', 10]]);
    assert.equal(r.state.pendingDecisions.length, 0, 'nothing left hanging');
  });

  it('with automatic reactions the engine picks three DIFFERENT enemies (the target first, then a fresh neighbour, then a fresh thrown target)', () => {
    const { events } = board(true);
    const dmg = [...flurryDamage(events)].sort();
    assert.deepEqual(dmg, [['a', 6], ['b', 10], ['d', 10]]);
  });

  it('a burst that targeted both adjacent enemies pays the bonus to neither', () => {
    const burst = power({
      id: 'pw-burst', name: 'Five Storms', kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
      area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'ref', bonus: 12, kind: 'close' },
      hit: [{ kind: 'damage', damage: { dice: '1d8+6', type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 15, abilities: AB, powers: [burst, flurryPower(15, false)] }),
      monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('b', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(19); r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-burst', targetIds: ['a', 'b'] });
    const dmg = flurryDamage(events).sort();
    assert.deepEqual(dmg, [['a', 6], ['b', 6]], 'both were targets of the burst: no not-targeted bonus');
  });
});

describe('0.8.298 — the picks of one flurry open one window at a time (fourth report)', () => {
  it('adjacent pick one, then adjacent pick two (skipping the first), then the thrown target; three different enemies', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 15, abilities: AB, controller: 'player:lx', powers: [mba(12, '1d8+6', { id: 'pw-mba' }), flurryPower(15, true)] }),
      monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('b', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('c', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('d', { pos: { x: 7, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(19);
    const first = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['a'] });
    const w1 = openWindows(first);
    assert.equal(w1.length, 1, 'exactly one window opens');
    assert.equal(w1[0].candidates[0], 'a', 'the attack\'s target leads the first pick');
    assert.equal(r.state.pendingDecisions.length, 1);
    // The seat flurries a neighbour the attack did not target instead of the target.
    const second = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: w1[0].id, targetId: 'c' });
    const w2 = openWindows(second);
    assert.equal(w2.length, 1, 'the second adjacent pick opens only after the first answer');
    assert.deepEqual(w2[0].candidates.sort(), ['a', 'b'], 'c is out: it was hit by the first pick');
    const third = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: w2[0].id, targetId: 'a' });
    const w3 = openWindows(third);
    assert.equal(w3.length, 1, 'the thrown-target window opens after the adjacent picks');
    assert.ok(w3[0].candidates.includes('d'));
    const fourth = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: w3[0].id, targetId: 'd' });
    const dmg = [...evs(first, 'DamageApplied'), ...evs(second, 'DamageApplied'), ...evs(third, 'DamageApplied'), ...evs(fourth, 'DamageApplied')].filter(e => /Flurry/.test(e.label ?? '')).map(e => [e.targetId, e.amount]).sort();
    assert.deepEqual(dmg, [['a', 6], ['c', 10], ['d', 10]]);
    assert.equal(r.state.pendingDecisions.length, 0, 'nothing left hanging');
  });
});
