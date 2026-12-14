/**
 * Lane O-CONJ-A (0.8.351, ticket 9nSCH171vRGEqjICQaGR; owed from 0.8.348 F-CONJ): Fire Hawk's follow-up.
 *
 * Prod text (heroic4e.com/api/entries, read 2026-11-05):
 *  - Fire Hawk (847bc339-0daa-414f-beaf-8056278dcce9), Druid Attack 1, Standard, Ranged 10, Wisdom vs. Reflex. Hit: "1d8 +
 *    Wisdom modifier fire damage. Until the start of your next turn, you can use the Fire Hawk Attack against the target."
 *  - Fire Hawk Attack (0d43f0ef-d80f-470e-b6e9-de083c906930), Opportunity Action, Ranged 10, Wisdom vs. Reflex, Hit "1d8 +
 *    Wisdom modifier fire damage." Trigger: "The target takes any action that can provoke opportunity attacks".
 *    Requirement: "The power Fire Hawk must be activated for you to use this power."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-a-1105-firehawk.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, monster, monsterAttack, pc, runner, type EncounterEvent, type PowerDef, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';

const AB = { str: 10, con: 12, dex: 12, int: 10, wis: 18, cha: 10 };
const CTX = { level: 1, abilities: AB };

const FIRE_HAWK: PcPowerInput = {
  id: '847bc339-0daa-414f-beaf-8056278dcce9', name: 'Fire Hawk', usage: 'At-Will', actionType: 'Standard action',
  attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Fire', 'Implement', 'Primal'], className: 'Druid', level: 1,
  target: 'One creature', attackLine: 'Wisdom vs. Reflex',
  hitLine: '1d8 + Wisdom modifier fire damage. Until the start of your next turn, you can use the Fire Hawk Attack against the target.\rLevel 21: 2d8 + Wisdom modifier fire damage.',
  missLine: null, effectLine: null,
};
const FIRE_HAWK_ATTACK: PcPowerInput = {
  id: '0d43f0ef-d80f-470e-b6e9-de083c906930', name: 'Fire Hawk Attack', usage: 'At-Will', actionType: 'Opportunity Action',
  attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Fire', 'Implement', 'Primal'], className: null, level: null,
  target: null, attackLine: 'Wisdom vs. Reflex', hitLine: '1d8 + Wisdom modifier fire damage.', missLine: null, effectLine: null,
  triggerLine: 'The target takes any action that can provoke opportunity attacks',
  requirementLine: 'The power Fire Hawk must be activated for you to use this power.',
};

/** The cards as compiled, with a sheet's attack bonus (+6) the builder would have computed. */
function cards(): PowerDef[] {
  return [FIRE_HAWK, FIRE_HAWK_ATTACK].map(p => {
    const def = compilePcPower(p, CTX).def;
    return { ...def, attack: { ...def.attack!, bonus: 6 } };
  });
}

const orcBow = monsterAttack('Shortbow', 6, 'ac', '1d8+2', { area: { kind: 'ranged', range: 15 }, attack: { vs: 'ac', bonus: 6, kind: 'ranged' }, basic: 'ranged' } as Partial<PowerDef>);

/** Druid at 2,5 (initiative first), fighter at 7,5 beside the orc at 8,5, a second orc far off. */
function board(opts: { seat?: boolean; extraOrc?: boolean } = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(20, 12),
    combatants: [
      pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: cards(), className: 'druid', ...(opts.seat ? { controller: 'player:u1' } : {}) }),
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [monsterAttack('Slam', 6, 'ac', '1d8+3', { basic: 'melee' }), orcBow] }),
      ...(opts.extraOrc ? [monster('orc2', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: -1, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } })] : []),
    ],
  }));
  if (opts.seat) r.state.options.autoPlayerReactions = false;
  r.start();
  return r;
}

/** The druid hits the orc with Fire Hawk; play passes to the orc's turn. */
function hawkThenOrcTurn(r: Runner): void {
  assert.equal(r.turn(), 'druid');
  r.d20(18);
  r.do({ type: 'Attack', actorId: 'druid', powerId: FIRE_HAWK.id, targetIds: ['orc'] });
  r.untilTurn('orc');
}

const hawkAttacks = (events: EncounterEvent[]): number =>
  evs(events, 'AttackDeclared').filter(a => a.attackerId === 'druid' && a.powerName === 'Fire Hawk Attack').length;

describe('O-CONJ-A Fire Hawk — compile from prod text', () => {
  it('Fire Hawk: the hit unlocks Fire Hawk Attack against the target until the start of your next turn', () => {
    const { def, notAutomated } = compilePcPower(FIRE_HAWK, CTX);
    const grant = def.hit.find(e => e.kind === 'grantTrigger');
    assert.ok(grant && grant.kind === 'grantTrigger');
    assert.equal(grant.fromCard, 'Fire Hawk Attack');
    assert.equal(grant.duration, 'sont');
    assert.ok(!notAutomated.some(n => /against the target/.test(n)), notAutomated.join(' | '));
  });
  it('Fire Hawk Attack: an opportunity action on the target\'s provocation (understood, bound by the parent)', () => {
    const { def, notAutomated } = compilePcPower(FIRE_HAWK_ATTACK, CTX);
    assert.equal(def.trigger?.when, 'enemyProvokes');
    assert.equal(def.trigger?.actionCost, 'opportunity');
    assert.equal(def.trigger?.filter?.onlySubject, 'target');
    assert.ok(!notAutomated.some(n => /trigger not understood/.test(n)), notAutomated.join(' | '));
  });
});

describe('O-CONJ-A Fire Hawk — the follow-up on the board', () => {
  it('the hit grants the druid the bound trigger on a start-of-next-turn clock', () => {
    const r = board();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'druid', powerId: FIRE_HAWK.id, targetIds: ['orc'] });
    const grant = r.at('druid').conditions.find(c => (c.data as { trigger?: { label?: string } } | undefined)?.trigger?.label === 'Fire Hawk Attack');
    assert.ok(grant, 'the druid holds the Fire Hawk Attack trigger');
    const t = (grant!.data as { trigger: { filter?: { subjectId?: string }; then: { usePower?: string } } }).trigger;
    assert.equal(t.filter?.subjectId, 'orc');
    assert.equal(t.then.usePower, FIRE_HAWK_ATTACK.id);
  });

  it('a miss grants nothing', () => {
    const r = board();
    r.d20(2);
    r.do({ type: 'Attack', actorId: 'druid', powerId: FIRE_HAWK.id, targetIds: ['orc'] });
    assert.ok(!r.at('druid').conditions.some(c => (c.data as { trigger?: unknown } | undefined)?.trigger));
  });

  it('the orc walks out of the fighter\'s reach: the druid, six squares off, makes Fire Hawk Attack (and the fighter its OA)', () => {
    const r = board();
    hawkThenOrcTurn(r);
    r.d20(15, 15);
    const moved = r.do({ type: 'Move', actorId: 'orc', path: [cell(9, 5), cell(10, 5)], mode: 'walk' });
    assert.equal(hawkAttacks(moved), 1, 'one Fire Hawk Attack');
    assert.ok(evs(moved, 'OATaken').some(o => o.attackerId === 'fighter'), 'the fighter\'s opportunity attack still happens');
    assert.ok(r.at('druid').actions.oaUsedThisTurnAgainst.length > 0, 'the druid\'s opportunity action is spent');
  });

  it('a walk that leaves no threatened square provokes nothing — no Fire Hawk Attack', () => {
    const r = board();
    hawkThenOrcTurn(r);
    // First a shift out of the fighter's reach (a shift never provokes), then a walk in open ground.
    r.do({ type: 'Move', actorId: 'orc', path: [cell(9, 5)], mode: 'shift' });
    const walked = r.do({ type: 'Move', actorId: 'orc', path: [cell(10, 5), cell(11, 5)], mode: 'walk' });
    assert.equal(hawkAttacks(walked), 0);
  });

  it('a ranged attack provokes: Fire Hawk Attack, though nobody stands beside the orc', () => {
    const r = board();
    hawkThenOrcTurn(r);
    r.do({ type: 'Move', actorId: 'orc', path: [cell(9, 5)], mode: 'shift' });
    r.d20(15, 15);
    const shot = r.do({ type: 'Attack', actorId: 'orc', powerId: orcBow.id, targetIds: ['druid'] });
    assert.equal(hawkAttacks(shot), 1);
  });

  it('once per turn: a second provocation in the same turn finds the opportunity action spent', () => {
    const r = board();
    hawkThenOrcTurn(r);
    r.d20(15, 15);
    r.do({ type: 'Move', actorId: 'orc', path: [cell(9, 5)], mode: 'walk' });
    r.d20(15, 15);
    const shot = r.do({ type: 'Attack', actorId: 'orc', powerId: orcBow.id, targetIds: ['druid'] });
    assert.equal(hawkAttacks(shot), 0);
  });

  it('only against the target: another orc leaving the fighter provokes no Fire Hawk Attack', () => {
    const r = board({ extraOrc: true });
    hawkThenOrcTurn(r);
    r.untilTurn('orc2');
    r.d20(15);
    const moved = r.do({ type: 'Move', actorId: 'orc2', path: [cell(9, 3), cell(10, 3)], mode: 'walk' });
    assert.equal(hawkAttacks(moved), 0);
  });

  it('the clock: at the start of the druid\'s next turn the follow-up is gone', () => {
    const r = board();
    hawkThenOrcTurn(r);
    r.untilTurn('druid');
    assert.ok(!r.at('druid').conditions.some(c => (c.data as { trigger?: { label?: string } } | undefined)?.trigger?.label === 'Fire Hawk Attack'));
  });

  it('a seat is asked: the window offers Fire Hawk Attack and no basic attack; taking it attacks, the walk goes on', () => {
    const r = board({ seat: true });
    hawkThenOrcTurn(r);
    // The fighter is host-controlled too, so its own window opens first; it lets the attack go.
    r.do({ type: 'Move', actorId: 'orc', path: [cell(9, 5), cell(10, 5)], mode: 'walk' });
    let asked = false;
    for (let guard = 0; guard < 4; guard++) {
      const d = r.state.pendingDecisions.find(x => x.kind === 'opportunityAttack');
      if (!d || d.kind !== 'opportunityAttack') break;
      if (d.forId === 'fighter') { r.do({ type: 'DeclineOA', actorId: 'fighter', decisionId: d.id }); continue; }
      assert.equal(d.forId, 'druid');
      asked = true;
      assert.equal(d.responsesOnly, true);
      assert.deepEqual(d.options?.map(o => o.label), ['Fire Hawk Attack']);
      r.d20(15);
      const taken = r.do({ type: 'TakeOA', actorId: 'druid', decisionId: d.id, powerId: FIRE_HAWK_ATTACK.id });
      assert.equal(hawkAttacks(taken), 1);
    }
    assert.ok(asked, 'the druid was asked');
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 10, y: 5 }, 'the orc finishes its walk');
  });

  it('a seat that lets it go makes no attack and keeps its opportunity action', () => {
    const r = board({ seat: true });
    hawkThenOrcTurn(r);
    r.do({ type: 'Move', actorId: 'orc', path: [cell(9, 5), cell(10, 5)], mode: 'walk' });
    let declined = false;
    for (let guard = 0; guard < 4; guard++) {
      const d = r.state.pendingDecisions.find(x => x.kind === 'opportunityAttack');
      if (!d || d.kind !== 'opportunityAttack') break;
      const ev2 = r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id });
      if (d.forId === 'druid') { declined = true; assert.equal(hawkAttacks(ev2), 0); }
    }
    assert.ok(declined, 'the druid was asked');
    assert.equal(r.at('druid').actions.oaUsedThisTurnAgainst.length, 0);
  });
});
