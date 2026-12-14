/**
 * pass69 (rules fidelity) — the Heal skill's First Aid in combat (RC p.145).
 *
 * Printed, from the Heal skill's First Aid entry: a STANDARD action, an
 * adjacent ally, one Heal check, three uses —
 *   "Use Second Wind: DC 10. You can allow an adjacent ally to spend a healing
 *    surge as if he or she had used second wind, but the ally doesn't gain the
 *    defense bonus from second wind." (the engine's `useSecondWind` grants that
 *    bonus; see the ADJUDICATION probe at the end.)
 *   "Stabilize the Dying: DC 15. The ally stops making death saving throws
 *    until he or she takes damage. The ally is still dying and unconscious."
 *   "Grant a Saving Throw: DC 15. The ally makes a saving throw against one
 *    effect that a save can end."
 * A failed check costs the healer the standard action and does nothing else.
 *
 * Before pass69 the engine had only `Stabilize` (the DC 15 use), which
 * gap-healing-second-wind.test.ts recorded as a NOTED-HONESTLY gap.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/first-aid.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, has, monster, pc, runner, type Runner } from './harness.js';

/** Healer at (2,2), the ally beside it at (3,2), an orc far away. */
function ward(healerOver: Parameters<typeof pc>[1] = {}, allyOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('medic', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, ...healerOver }),
    pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 15, ...allyOver }),
    monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
  ] }));
  r.start();
  return r;
}

const hurt = (r: Runner, id: string, amount: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });

describe('pass69 — First Aid: the action, the target and the check (RC p.145)', () => {
  it('it is a standard action on an adjacent ally', () => {
    const r = ward({ skills: { Heal: 9 } });
    hurt(r, 'ally', 20);
    const leg = r.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'standard');
  });

  it('a non-adjacent ally is refused, and says why', () => {
    const r = ward({ skills: { Heal: 9 } }, { pos: { x: 8, y: 2, elev: 0 } });
    hurt(r, 'ally', 20);
    const leg = r.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /adjacent/.test(x)), leg.reasons.join('; '));
  });

  it('an enemy and the healer itself are both refused', () => {
    const r = ward({ skills: { Heal: 9 }, pos: { x: 8, y: 9, elev: 0 } });
    const onOrc = r.check({ type: 'FirstAid', actorId: 'medic', targetId: 'orc', mode: 'grantSave' });
    assert.equal(onOrc.legal, false);
    assert.ok(onOrc.reasons.some(x => /not an ally/.test(x)), onOrc.reasons.join('; '));
    const onSelf = r.check({ type: 'FirstAid', actorId: 'medic', targetId: 'medic', mode: 'secondWind' });
    assert.equal(onSelf.legal, false);
    assert.ok(onSelf.reasons.some(x => /not to yourself/.test(x)), onSelf.reasons.join('; '));
  });

  it('the check is the healer\'s own Heal bonus off the sheet: trained beats untrained', () => {
    // The sheet's trained number is what `skillBonus` reads; an untrained
    // healer falls back to half level + the skill's ability.
    const trained = ward({ skills: { Heal: 11 } });
    hurt(trained, 'ally', 20);
    trained.d20(4);
    const t = ev(trained.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' }), 'RollMade');
    assert.equal(t.value, 15, '4 + 11');
    assert.match(String(t.label), /Heal/);

    const untrained = ward();
    hurt(untrained, 'ally', 20);
    untrained.d20(4);
    const u = ev(untrained.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' }), 'RollMade');
    assert.ok(u.value < t.value, `untrained ${u.value} should be under trained ${t.value}`);
  });
});

describe('pass69 — First Aid: use second wind (DC 10)', () => {
  it('the ally spends its own second wind and its own surge, and the healer spends only the standard action', () => {
    const r = ward({ skills: { Heal: 6 } });
    hurt(r, 'ally', 20);
    const before = { hp: r.at('ally').hp, surges: r.at('ally').surges };
    r.d20(4); // 4 + 6 = 10, exactly the DC
    const events = r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    // the ally was healed by its own surge
    assert.equal(ev(events, 'SecondWind').combatantId, 'ally');
    assert.equal(r.at('ally').surges, before.surges - 1);
    assert.equal(r.at('ally').hp, before.hp + r.at('ally').surgeValue);
    assert.equal(r.at('ally').history.secondWindUsed, true, 'the ally\'s once-per-encounter use is what paid');
    // the ally spent no action of its own; the healer spent one standard
    assert.equal(r.at('ally').actions.standard, 1);
    assert.equal(r.at('medic').actions.standard, 0);
    assert.equal(r.at('medic').actions.move, 1, 'and nothing else of the healer\'s');
    assert.equal(r.at('medic').actions.minor, 1);
  });

  it('DC 10 is the boundary: 9 fails and spends the action, 10 succeeds', () => {
    const low = ward({ skills: { Heal: 6 } });
    hurt(low, 'ally', 20);
    low.d20(3); // 3 + 6 = 9
    const failed = low.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(evs(failed, 'SecondWind').length, 0, 'nothing happens on a failed check');
    assert.equal(low.at('ally').history.secondWindUsed, false);
    assert.equal(low.at('ally').surges, 11, 'and no surge is spent');
    assert.equal(low.at('medic').actions.standard, 0, 'but the action is spent');
    assert.ok(evs(failed, 'Note').some(n => /first aid fails/i.test(n.text)), JSON.stringify(evs(failed, 'Note')));

    const high = ward({ skills: { Heal: 6 } });
    hurt(high, 'ally', 20);
    high.d20(4); // 4 + 6 = 10
    assert.equal(evs(high.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' }), 'SecondWind').length, 1);
  });

  it('an ally that has already used its second wind, or has no surge, is refused up front', () => {
    const used = ward({ skills: { Heal: 9 } });
    hurt(used, 'ally', 20);
    used.do({ type: 'EndTurn', actorId: 'medic' });
    used.do({ type: 'SecondWind', actorId: 'ally' });
    const leg = used.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /already used Second Wind/i.test(x)), leg.reasons.join('; '));

    const dry = ward({ skills: { Heal: 9 } }, { surges: 0 });
    hurt(dry, 'ally', 20);
    const dryLeg = dry.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(dryLeg.legal, false);
    assert.ok(dryLeg.reasons.some(x => /no healing surges/i.test(x)), dryLeg.reasons.join('; '));
  });
});

describe('pass69 — First Aid: stabilize the dying (DC 15)', () => {
  it('a dying ally stops rolling death saves, and is still unconscious at 0 hit points', () => {
    const r = ward({ skills: { Heal: 11 } });
    hurt(r, 'ally', 35); // 31 max hp -> -4: dying, not dead (bloodied value 15)
    assert.equal(r.at('ally').status.dying, true);
    r.d20(4); // 4 + 11 = 15
    const events = r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'stabilize' });
    assert.equal(ev(events, 'Stabilized').combatantId, 'ally');
    assert.equal(r.at('ally').status.stable, true);
    // RC p.145: stabilizing is not healing.
    assert.equal(r.at('ally').status.dying, true, 'still dying');
    assert.ok(r.at('ally').hp <= 0, 'still at 0 hit points or fewer');
    assert.equal(has(r.at('ally'), 'unconscious'), true, 'still unconscious');
  });

  it('a stabilized ally rolls no death saving throw at the end of its turn', () => {
    const r = ward({ skills: { Heal: 11 } });
    hurt(r, 'ally', 35);
    r.d20(4);
    r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'stabilize' });
    const before = r.at('ally').status.deathFailures;
    r.do({ type: 'EndTurn', actorId: 'medic' });
    const events = r.do({ type: 'EndTurn', actorId: 'ally' });
    assert.equal(evs(events, 'SaveRolled').filter(x => x.combatantId === 'ally').length, 0, 'no death save is rolled');
    assert.equal(r.at('ally').status.deathFailures, before);
  });

  it('DC 15 is the boundary, and an ally that is not dying is refused', () => {
    const low = ward({ skills: { Heal: 10 } });
    hurt(low, 'ally', 35);
    low.d20(4); // 14
    const failed = low.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'stabilize' });
    assert.equal(evs(failed, 'Stabilized').length, 0);
    assert.equal(low.at('ally').status.stable, false);
    assert.equal(low.at('medic').actions.standard, 0, 'the action is still spent');

    const upright = ward({ skills: { Heal: 11 } });
    hurt(upright, 'ally', 10);
    const leg = upright.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'stabilize' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /not dying/.test(x)), leg.reasons.join('; '));
  });
});

describe('pass69 — First Aid: grant a saving throw (DC 15)', () => {
  it('the ally makes one saving throw against a save-ends effect', () => {
    const r = ward({ skills: { Heal: 11 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    assert.equal(has(r.at('ally'), 'dazed'), true);
    r.d20(4, 18); // the Heal check (15), then the ally's save (a success)
    const events = r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'grantSave' });
    const save = ev(events, 'SaveRolled');
    assert.equal(save.combatantId, 'ally');
    assert.equal(save.success, true);
    assert.equal(has(r.at('ally'), 'dazed'), false, 'the effect ended');
  });

  it('a failed save leaves the effect, and a failed Heal check rolls no save at all', () => {
    const missed = ward({ skills: { Heal: 11 } });
    missed.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    missed.d20(4, 3); // Heal 15, then a failed save
    const events = missed.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'grantSave' });
    assert.equal(ev(events, 'SaveRolled').success, false);
    assert.equal(has(missed.at('ally'), 'dazed'), true);

    const failedCheck = ward({ skills: { Heal: 10 } });
    failedCheck.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    failedCheck.d20(4); // 14 vs DC 15
    const none = failedCheck.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'grantSave' });
    assert.equal(evs(none, 'SaveRolled').length, 0, 'no save on a failed check');
    assert.equal(has(failedCheck.at('ally'), 'dazed'), true);
    assert.equal(failedCheck.at('medic').actions.standard, 0, 'the action is still spent');
  });

  it('an ally with nothing a save can end is refused', () => {
    const r = ward({ skills: { Heal: 11 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'dazed', duration: 'eont' } });
    const leg = r.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'grantSave' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /nothing to save against/.test(x)), leg.reasons.join('; '));
  });

  it('a named effect is the one saved against when the ally carries two', () => {
    const r = ward({ skills: { Heal: 11 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds' } });
    const slowed = r.at('ally').conditions.find(x => x.kind === 'slowed')!;
    r.d20(4, 18);
    const events = r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'grantSave', effectId: slowed.id });
    assert.equal(ev(events, 'SaveRolled').effectId, slowed.id);
    assert.equal(has(r.at('ally'), 'slowed'), false, 'the named effect ended');
    assert.equal(has(r.at('ally'), 'dazed'), true, 'and the other one did not');
  });
});

describe('pass69 — First Aid: what it does not change', () => {
  it('an unconscious ally is a legal target: it is still on the board', () => {
    const r = ward({ skills: { Heal: 11 } });
    hurt(r, 'ally', 35);
    assert.equal(has(r.at('ally'), 'unconscious'), true);
    assert.equal(r.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'stabilize' }).legal, true);
  });

  it('the older Stabilize verb still works and still costs a standard action', () => {
    // First Aid does not replace it; the client and the hero bot both still
    // reach for `Stabilize`, and the two share the DC 15 stabilize use.
    const r = ward({ skills: { Heal: 11 } });
    hurt(r, 'ally', 35);
    const leg = r.check({ type: 'Stabilize', actorId: 'medic', targetId: 'ally' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'standard');
    r.d20(4);
    assert.equal(ev(r.do({ type: 'Stabilize', actorId: 'medic', targetId: 'ally' }), 'Stabilized').combatantId, 'ally');
  });

  it('ADJUDICATION — the engine\'s second wind grants its defence bonus here too', () => {
    // RC p.145's First Aid says the ally "doesn't gain the defense bonus from
    // second wind". The engine routes this through the one `useSecondWind`
    // path, which adds the `secondWindDefense` condition, so the bonus IS
    // granted. Recorded here rather than special-cased: splitting the second
    // wind into two code paths to withhold a +2 would put the surge event, the
    // once-per-encounter flag and the triggers on two clocks, which is the
    // class of bug pass69 has been closing all day. ENGINE-SEMANTICS.md
    // records it; flip this probe if the +2 is ever withheld.
    const r = ward({ skills: { Heal: 9 } });
    hurt(r, 'ally', 20);
    r.d20(4);
    r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(has(r.at('ally'), 'secondWindDefense'), true, 'the engine grants the bonus (adjudication)');
  });
});

describe('pass69 S5 — First Aid: use second wind on a DYING ally (RC p.145)', () => {
  it('a dying ally is a legal target, regains hit points from 0 and stops dying', () => {
    // RULE (RC p.145): first aid lets an adjacent ally "spend a healing surge as
    // if he or she had used second wind", and the ally spends no action of its
    // own — so being unable to act is no bar. The surge heals it from 0, which
    // is what stops the dying. (The self-`SecondWind` command still refuses a
    // dying creature: that one is an action the dying creature would take.)
    const r = ward({ skills: { Heal: 9 } });
    hurt(r, 'ally', 35); // 31 max hp -> -4: dying, not dead
    assert.equal(r.at('ally').status.dying, true);
    assert.equal(has(r.at('ally'), 'unconscious'), true);
    const leg = r.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    // WHEN the Heal check makes the DC 10
    r.d20(4); // 4 + 9 = 13
    const events = r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    // THEN the ally's own surge brought it back up
    assert.equal(ev(events, 'SecondWind').combatantId, 'ally');
    assert.equal(r.at('ally').surges, 10);
    assert.equal(r.at('ally').history.secondWindUsed, true);
    assert.equal(r.at('ally').hp, r.at('ally').surgeValue, 'healed from 0, not from -4');
    assert.equal(r.at('ally').status.dying, false, 'and it is no longer dying');
    assert.equal(has(r.at('ally'), 'unconscious'), false);
  });

  it('the self-SecondWind command still refuses a dying creature', () => {
    // The contrast that makes the rule above a rule and not an oversight.
    const r = ward();
    hurt(r, 'medic', 35);
    const leg = r.check({ type: 'SecondWind', actorId: 'medic' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /dying/.test(x)), leg.reasons.join('; '));
  });

  it('a dying ally with no surge, or one that has spent its second wind, is refused with the honest reason', () => {
    const dry = ward({ skills: { Heal: 9 } }, { surges: 0 });
    hurt(dry, 'ally', 35);
    const dryLeg = dry.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(dryLeg.legal, false);
    assert.ok(dryLeg.reasons.some(x => /no healing surges/.test(x)), dryLeg.reasons.join('; '));

    const spent = ward({ skills: { Heal: 9 } });
    hurt(spent, 'ally', 20);
    spent.do({ type: 'EndTurn', actorId: 'medic' });
    spent.do({ type: 'SecondWind', actorId: 'ally' });
    // Down again, but not past the negative bloodied value: dying, not dead.
    hurt(spent, 'ally', spent.at('ally').hp + 2);
    spent.untilTurn('medic');
    assert.equal(spent.at('ally').status.dying, true);
    const leg = spent.check({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /already used Second Wind/i.test(x)), leg.reasons.join('; '));
  });

  it('a failed Heal check leaves the ally dying, with the surge and the second wind intact', () => {
    const r = ward({ skills: { Heal: 4 } });
    hurt(r, 'ally', 35);
    r.d20(3); // 3 + 4 = 7 vs DC 10
    const events = r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'ally', mode: 'secondWind' });
    assert.equal(evs(events, 'SecondWind').length, 0);
    assert.equal(r.at('ally').status.dying, true);
    assert.equal(r.at('ally').surges, 11);
    assert.equal(r.at('ally').history.secondWindUsed, false);
    assert.equal(r.at('medic').actions.standard, 0, 'the healer still spent the action');
  });
});
