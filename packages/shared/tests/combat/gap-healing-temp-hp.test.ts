/**
 * GAP HUNT (pass69) — probe group 2: temporary hit points.
 *
 * Printed rule, quoted verbatim from the retained compendium entry
 * "Temporary Hit Points" (sheepy_glossary_glossary340, PHB p.293 / RC p.258),
 * fetched 2026-09-11 from the read-only API:
 *
 *   "Not Real Hit Points: Temporary hit points aren't healing, but rather a
 *    layer of 'insulation' ... Don't add temporary hit points to a creature's
 *    current hit points (if an adventurer has 0 hit points or fewer, he or she
 *    still has 0 or fewer after receiving temporary hit points)."
 *   "Don't Count toward Maximum: ... or when determining whether the creature
 *    is bloodied."
 *   "Lose Temporary Hit Points First: When a creature takes damage, first
 *    subtract its temporary hit points from the damage."
 *   "Not Cumulative: If a creature receives temporary hit points multiple
 *    times, use the highest value as its temporary hit point total."
 *   "Until a Rest: A creature's temporary hit points last until they're
 *    reduced to 0 or until the creature takes a short rest or an extended rest."
 *
 * Setups are DIRECT ENGINE SETUPS (labelled): the temp-hp rules are engine
 * rules, not card wording. The source-backed temp-hp receipt that is already
 * accepted is rules-compiler/pass58-battlerager-temp-hp.md (Battlerager Vigor);
 * it is cited, not re-proved.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-healing-temp-hp.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, minion, monster, pc, power, runner, type Runner } from './harness.js';

function arena1(heroOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, ...heroOver }),
  ] }));
  r.start();
  return r;
}

const hurt = (r: Runner, id: string, amount: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });
const temp = (r: Runner, id: string, amount: number, label = 'temp') =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'heal', tempHp: amount }, label });

describe('pass69 probe 2 — temporary hit points (PHB p.293 / RC p.258)', () => {
  it('two grants do not stack: the higher value is kept ("Not Cumulative")', () => {
    // DIRECT SETUP.
    const r = arena1();
    temp(r, 'hero', 5, 'first');
    temp(r, 'hero', 8, 'second');
    assert.equal(r.at('hero').tempHp, 8);
    temp(r, 'hero', 3, 'third');
    assert.equal(r.at('hero').tempHp, 8, 'a smaller later grant never adds and never lowers');
  });

  it("the compendium's own worked example: 10 temp, take 8, then gain 5 leaves 5 (not 7)", () => {
    // DIRECT SETUP — the printed example, run through the engine verbatim.
    const r = arena1();
    temp(r, 'hero', 10);
    hurt(r, 'hero', 8);
    assert.equal(r.at('hero').tempHp, 2);
    assert.equal(r.at('hero').hp, 31, 'no real hit points were lost');
    temp(r, 'hero', 5);
    assert.equal(r.at('hero').tempHp, 5);
  });

  it('damage comes off temporary hit points first, then off real hit points', () => {
    // DIRECT SETUP.
    const r = arena1();
    temp(r, 'hero', 6);
    const events = hurt(r, 'hero', 10);
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.intake.tempAbsorbed, 6);
    assert.equal(dmg.tempAfter, 0);
    assert.equal(r.at('hero').hp, 27); // 31 - 4
  });

  it('temporary hit points do not count when deciding whether a creature is bloodied', () => {
    // DIRECT SETUP. hero 31 max, bloodied value 15.
    const r = arena1();
    const drop = hurt(r, 'hero', 16); // -> 15, bloodied
    assert.equal(ev(drop, 'Bloodied').first, true);
    temp(r, 'hero', 10);
    assert.equal(r.at('hero').hp, 15, 'temp hp are a separate pool, never added to current hp');
    const again = hurt(r, 'hero', 1);
    assert.equal(ev(again, 'DamageApplied').bloodied, true, 'still bloodied with 10 temp hp up');
  });

  it('a dying creature that receives temporary hit points is still dying and still at or below 0 hit points', () => {
    // DIRECT SETUP. RC: "if an adventurer has 0 hit points or fewer, he or she
    // still has 0 or fewer after receiving temporary hit points."
    const r = arena1();
    hurt(r, 'hero', 41); // -> -10, dying
    assert.equal(r.at('hero').status.dying, true);
    const events = temp(r, 'hero', 6);
    assert.equal(ev(events, 'TempHpGranted').tempAfter, 6);
    assert.equal(r.at('hero').hp, -10);
    assert.equal(r.at('hero').status.dying, true, 'temporary hit points are not healing and do not wake the dying');
    assert.equal(evs(events, 'ConditionEnded').filter(e => e.kind === 'dying').length, 0);
  });

  it('a dying creature with temporary hit points still absorbs damage with them, and still rolls its death save', () => {
    // DIRECT SETUP. ADJUDICATION note in the report: the printed rules do not
    // spell out the interaction; this records the engine's choice.
    const r = arena1();
    hurt(r, 'hero', 41); // -> -10, dying; hero is next in the order
    temp(r, 'hero', 6);
    hurt(r, 'hero', 4);
    assert.equal(r.at('hero').tempHp, 2);
    assert.equal(r.at('hero').hp, -10, 'the temporary pool took the whole hit');
    r.untilTurn('hero');
    r.d20(12);
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'nothing', 'the death save is still rolled');
  });

  it('temporary hit points survive the end of an encounter and end at a short rest ("Until a Rest")', () => {
    // DIRECT SETUP. RC p.258 says the pool lasts "until they're reduced to 0 or
    // until the creature takes a short rest or an extended rest" — NOT at the
    // end of the encounter, which is the common table assumption.
    const r = arena1();
    temp(r, 'hero', 7);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
    assert.equal(r.at('hero').tempHp, 7, 'the encounter ending does not clear the pool (RC: until a rest)');
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('hero').tempHp, 0);
  });

  it('an extended rest also clears temporary hit points', () => {
    // DIRECT SETUP.
    const r = arena1();
    temp(r, 'hero', 7);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    assert.equal(r.at('hero').tempHp, 0);
  });

  it('a minion with temporary hit points should lose them first, like any other creature', () => {
    // DIRECT SETUP. RC p.258 "Lose Temporary Hit Points First" carves out no
    // exception for minions; the minion rule is "any damage kills", and damage
    // fully absorbed by a temporary pool is no damage at all.
    // OBSERVED: effects.ts resolveDamageIntake passes
    //   tempHp: target.groupRole === 'minion' ? 0 : target.tempHp
    // so the 4 damage lands on the minion's 1 hp and it dies with 6 temp hp up.
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10 }),
      minion('mook', { side: 'party', pos: { x: 2, y: 3, elev: 0 }, controller: 'host' }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'mook', effect: { kind: 'heal', tempHp: 6 }, label: 'temp' });
    assert.equal(r.at('mook').tempHp, 6);
    const events = hurt(r, 'mook', 4);
    assert.equal(ev(events, 'DamageApplied').intake.tempAbsorbed, 4, 'the temporary pool should take the hit');
    assert.equal(r.at('mook').status.dead, false, 'a minion whose temp hp ate the damage took no damage');
    assert.equal(r.at('mook').tempHp, 2, 'and the pool is spent down by what it absorbed');
  });

  it('damage that gets past the pool still kills the minion outright', () => {
    // RC: the minion rule is unchanged — ANY damage that reaches its hit
    // points kills it, however small. The pool only stops what it covers.
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10 }),
      minion('mook', { side: 'party', pos: { x: 2, y: 3, elev: 0 }, controller: 'host' }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'mook', effect: { kind: 'heal', tempHp: 3 }, label: 'temp' });
    const events = hurt(r, 'mook', 4);
    const applied = ev(events, 'DamageApplied');
    assert.equal(applied.intake.tempAbsorbed, 3);
    assert.equal(applied.amount, 1, 'the single point that got through');
    assert.equal(applied.killed, true);
    assert.equal(r.at('mook').status.dead, true);
    assert.equal(r.at('mook').tempHp, 0);
  });

  it('a real missed attack still takes nothing from a minion, and does not spend its pool', () => {
    // The minion carve-out that DOES belong: "Damage generated by a missed
    // attack cannot damage a minion" (RC). Nothing in the temp-hp change
    // touches it — the miss returns before intake is even resolved — and the
    // point of this probe is that a miss must not spend the pool either.
    // (`gap-healing-dying.test.ts:171` proves the same rule from Fireball's
    // printed "Miss: Half damage."; this one adds the temporary pool.)
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20,
        powers: [power({ id: 'pw-swing', name: 'Wild Swing', keywords: ['weapon'],
          area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
          attack: { vs: 'ac', bonus: -20, kind: 'melee', weapon: true },
          hit: [{ kind: 'damage', damage: { flat: 5, type: [], halfOnMiss: true } }] })] }),
      minion('mook', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'mook', effect: { kind: 'heal', tempHp: 3 }, label: 'temp' });
    r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['mook'] });
    assert.ok(['miss', 'autoMiss'].includes(ev(events, 'AttackResolved').outcome), ev(events, 'AttackResolved').outcome);
    const onMook = evs(events, 'DamageApplied').filter(d => d.targetId === 'mook');
    assert.ok(onMook.every(d => d.amount === 0), 'a miss does not damage a minion');
    assert.equal(r.at('mook').status.dead, false);
    assert.equal(r.at('mook').tempHp, 3, 'and does not spend its temporary hit points');
  });

  it('the grant is reported honestly even when a bigger pool is already up', () => {
    // DIRECT SETUP — the seat log must not claim a total the sheet does not hold.
    const r = arena1();
    temp(r, 'hero', 9, 'big');
    const events = temp(r, 'hero', 4, 'small');
    const granted = ev(events, 'TempHpGranted');
    assert.equal(granted.amount, 4, 'the grant that was offered');
    assert.equal(granted.tempAfter, 9, 'the pool that actually stands');
  });
});
