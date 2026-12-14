/**
 * Gap hunt pass69 — probes 5 and 6: duration boundaries and ongoing damage.
 *
 * Every boundary is measured in a THREE-creature initiative order so the
 * attacker's turn, a bystander's turn and the target's turn are all
 * distinguishable: `tgt` (init 20) → `mid` (init 10) → `att` (init 0). The
 * effect is applied on `att`'s turn, which is the last of round 1, so each
 * clock ends on a different, nameable turn boundary.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-conditions-durations.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, has, mba, monster, pc, runner, types, type Runner } from './harness.js';
import { alwaysHits, compileSourcePower, printed } from './gap-conditions-source.js';

const ABIL = { str: 18, con: 14, dex: 16, int: 20, wis: 12, cha: 18 };

function trio(): Runner {
  const r = runner(encounter({ combatants: [
    monster('tgt', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 400 }),
    pc('mid', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
    pc('att', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, abilities: ABIL }),
  ] }));
  r.start();
  r.untilTurn('att');
  return r;
}

/** End turns until the clock drops; returns the turn that ended it. */
function turnThatEnded(r: Runner, max = 8): { owner: string | null; round: number; order: string[] } {
  for (let i = 0; i < max; i++) {
    const owner = r.turn();
    const round = r.state.round;
    const events = r.endTurn();
    if (evs(events, 'ConditionEnded').length > 0) return { owner, round, order: types(events) };
  }
  throw new Error('the clock never ran out');
}

describe('probe 5 — duration boundaries (RC p.226–227)', () => {
  it('[direct] "until the end of your next turn" ends at the end of the ATTACKER\'s next turn, not the target\'s', () => {
    const r = trio();
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', effect: { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }, sourceId: 'att' });
    // The target's own turn comes first, and does not end it.
    assert.equal(r.turn(), 'att');
    const ended = turnThatEnded(r);
    assert.equal(ended.owner, 'att', 'the attacker\'s next turn ends it');
    assert.equal(ended.round, 2);
    const i = ended.order.indexOf('ConditionEnded'), j = ended.order.indexOf('TurnEnded');
    assert.ok(i >= 0 && j > i, `ended before TurnEnded: ${ended.order.join(',')}`);
  });

  it('[direct] "until the start of your next turn" ends at the START of the attacker\'s next turn', () => {
    const r = trio();
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', effect: { kind: 'condition', condition: 'dazed', duration: 'sont', who: 'target' }, sourceId: 'att' });
    const ended = turnThatEnded(r);
    assert.equal(ended.owner, 'mid', 'the turn before the attacker\'s is the one that hands over');
    const i = ended.order.indexOf('TurnStarted'), j = ended.order.indexOf('ConditionEnded');
    assert.ok(i >= 0 && j > i, `ended after the next TurnStarted: ${ended.order.join(',')}`);
  });

  it('[direct] "until the end of the target\'s next turn" ends at the end of the TARGET\'s next turn', () => {
    const r = trio();
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', effect: { kind: 'condition', condition: 'dazed', duration: 'eotnt', who: 'target' }, sourceId: 'att' });
    const ended = turnThatEnded(r);
    assert.equal(ended.owner, 'tgt');
    assert.equal(ended.round, 2, 'the target\'s next turn is its round-2 turn');
  });

  it('[direct] "until the end of this turn" ends with the turn it was applied on, whoever owns it', () => {
    const r = trio();
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', effect: { kind: 'condition', condition: 'dazed', duration: 'thisTurn', who: 'target' }, sourceId: 'att' });
    const ended = turnThatEnded(r);
    assert.equal(ended.owner, 'att');
    assert.equal(ended.round, 1);
  });

  it('[direct] "until the end of the encounter" outlives a full round', () => {
    const r = trio();
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter', who: 'target' }, sourceId: 'att' });
    for (let i = 0; i < 6; i++) r.endTurn();
    assert.equal(has(r.at('tgt'), 'dazed'), true);
  });

  it('[source] Eyebite\'s "until the start of your next turn" is measured against the warlock, not the target', () => {
    // GIVEN — Warlock Attack 1 (at-will): "Hit: 1d6 + Charisma modifier psychic
    // damage, and you are invisible to the target until the start of your next turn."
    assert.match(printed('ID_FMP_POWER_1456', 'Hit'), /you are invisible to the target until the start of your next turn/i);
    const card = compileSourcePower('ID_FMP_POWER_1456', { attackBonus: 60, abilities: ABIL });
    assert.deepEqual(card.notAutomated, []);
    const r = runner(encounter({ combatants: [
      monster('tgt', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 400 }),
      pc('mid', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
      pc('lock', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, abilities: ABIL, powers: [alwaysHits(card.def)] }),
    ] }));
    r.start();
    r.untilTurn('lock');
    r.d20(15); r.die(6, 4);
    r.do({ type: 'Attack', actorId: 'lock', powerId: card.def.id, targetIds: ['tgt'] });
    assert.equal(has(r.at('lock'), 'invisible'), true);
    const ended = turnThatEnded(r);
    assert.equal(ended.owner, 'mid', 'it runs out when the warlock\'s next turn starts');
    assert.equal(has(r.at('lock'), 'invisible'), false);
  });

  it('[source] Excruciating Shot\'s "(save ends)" is saved at the end of the AFFECTED creature\'s turn (RC p.227)', () => {
    // GIVEN — Ranger Attack 5 (daily): "Hit: 3[W] + Dexterity modifier damage,
    // and the target is weakened (save ends)."
    assert.match(printed('ID_FMP_POWER_921', 'Hit'), /the target is weakened \(save ends\)/i);
    const card = compileSourcePower('ID_FMP_POWER_921', { attackBonus: 60, weaponDieExpr: '1d10', abilities: ABIL, level: 5 });
    assert.deepEqual(card.notAutomated, []);
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: ABIL, powers: [alwaysHits(card.def)] }),
      monster('tgt', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.d20(15); r.die(10, 5, 5, 5);
    r.do({ type: 'Attack', actorId: 'ranger', powerId: card.def.id, targetIds: ['tgt'] });
    assert.equal(has(r.at('tgt'), 'weakened'), true);
    // WHEN — the ranger's own turn ends: no save is rolled for the target.
    const rangerEnd = r.endTurn();
    assert.equal(evs(rangerEnd, 'SaveRolled').length, 0, 'nobody saves at the end of somebody else\'s turn');
    // THEN — the target's own turn ends with a save; a 9 fails, a 10 succeeds.
    r.d20(9);
    assert.equal(ev(r.endTurn(), 'SaveRolled').success, false);
    assert.equal(has(r.at('tgt'), 'weakened'), true);
    r.endTurn();
    r.d20(10);
    assert.equal(ev(r.endTurn(), 'SaveRolled').success, true);
    assert.equal(has(r.at('tgt'), 'weakened'), false);
  });

  it('[direct] an aftereffect lands on the successful save and never on the failure (RC p.227)', () => {
    const r = runner(encounter({ combatants: [
      pc('att', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20 }),
      monster('tgt', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', sourceId: 'att', effect: {
      kind: 'condition', condition: 'stunned', who: 'target',
      duration: { kind: 'saveEnds', aftereffect: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }] },
    } });
    r.endTurn();
    r.d20(5);
    r.endTurn();                                     // failed save
    assert.deepEqual(r.at('tgt').conditions.map(c => c.kind), ['stunned']);
    r.endTurn();
    r.d20(15);
    r.endTurn();                                     // successful save
    assert.deepEqual(r.at('tgt').conditions.map(c => c.kind), ['dazed']);
  });
});

describe('probe 6 — ongoing damage (RC p.227–229: "you take ongoing damage at the start of your turn… you can make a saving throw against it at the end of your turn… if you are subject to ongoing damage of the same type from more than one source, only the highest amount applies")', () => {
  it('[source] Acid Arrow\'s printed ongoing ticks at the start of the target\'s turn, before it acts', () => {
    // GIVEN — Wizard Attack 1 (daily): "Hit: 2d8 + Intelligence modifier acid
    // damage, and ongoing 5 acid damage (save ends)."
    assert.match(printed('ID_FMP_POWER_464', 'Hit'), /ongoing 5 acid damage \(save ends\)/i);
    const card = compileSourcePower('ID_FMP_POWER_464', { attackBonus: 60, abilities: ABIL });
    // pass69 finding 9 (expectation corrected, with that fix): the secondary stage now reads its OWN
    // " Secondary Attack Type" line ("Area burst 1 centered on the primary target") instead of inheriting the
    // primary's Ranged 20, and the burst's ORIGIN SQUARE is noted rather than claimed — the engine places an
    // area burst by its own origin choice. The ongoing clause this probe is about is unchanged.
    // pass69 residual 2 (expectation corrected, with that fix): the burst's ORIGIN is placed now — the square is
    // the creature the primary attack hit, known at resolution time — so it is no longer a refused clause. The
    // ongoing clause this probe is about is unchanged.
    // 0.8.330 (expectation corrected, with that fix): the Miss line's "ongoing 2 acid damage to primary target" names
    // its recipient, which is read now — nothing on the card is refused.
    assert.deepEqual(card.notAutomated, [],
      'no refused clause is left');
    const r = runner(encounter({ combatants: [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: ABIL, powers: [alwaysHits(card.def)] }),
      monster('tgt', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.d20(15); r.die(8, 4, 4);
    r.do({ type: 'Attack', actorId: 'wiz', powerId: card.def.id, targetIds: ['tgt'] });
    const hp = r.at('tgt').hp;
    // WHEN — the wizard ends its turn and the target's begins.
    const events = r.endTurn();
    // THEN
    const order = types(events);
    const started = order.indexOf('TurnStarted'), ticked = order.indexOf('OngoingTicked');
    assert.ok(started >= 0 && ticked > started, `the tick belongs to the turn start: ${order.join(',')}`);
    assert.equal(ev(events, 'OngoingTicked').amount, 5);
    assert.equal(r.at('tgt').hp, hp - 5);
    // AND — the target still has its whole budget for the turn it just lost 5 in.
    assert.deepEqual(
      { standard: r.at('tgt').actions.standard, move: r.at('tgt').actions.move, minor: r.at('tgt').actions.minor },
      { standard: 1, move: 1, minor: 1 },
    );
  });

  it('[direct] only the highest ongoing of a damage type ticks; a different type ticks beside it', () => {
    const r = runner(encounter({ combatants: [
      pc('att', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20 }),
      monster('tgt', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    for (const [amount, type] of [[5, 'fire'], [10, 'fire'], [3, 'cold']] as const) {
      r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', effect: { kind: 'ongoing', amount, type, who: 'target' }, sourceId: 'att' });
    }
    const hp = r.at('tgt').hp;
    const events = r.endTurn();
    const ticks = evs(events, 'OngoingTicked').map(t => `${t.amount} ${t.damageType}`);
    assert.deepEqual(ticks, ['10 fire', '3 cold']);
    assert.equal(r.at('tgt').hp, hp - 13, 'the 5 fire never lands beside the 10');
    // AND — each instance still gets its own saving throw (RC p.227: the two
    // fire effects are not identical, so they are not folded together).
    r.d20(9, 9, 9);
    assert.equal(evs(r.endTurn(), 'SaveRolled').length, 3);
  });

  it('[direct] ongoing damage keeps running while its victim is unconscious, and can finish it', () => {
    const r = runner(encounter({ combatants: [
      pc('att', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20 }),
      pc('victim', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 20 }),
      monster('foe', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'victim', effect: { kind: 'ongoing', amount: 5, type: 'fire', who: 'target' }, sourceId: 'att' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'victim', effect: { kind: 'damage', damage: { flat: 25, type: [] } } });
    assert.equal(r.at('victim').status.dying, true);
    assert.equal(has(r.at('victim'), 'unconscious'), true);
    assert.equal(r.at('victim').hp, -5);
    // WHEN — the unconscious victim's turn starts.
    const events = r.endTurn();
    // THEN — the ongoing still applies, and −10 is its bloodied value below 0.
    assert.equal(ev(events, 'OngoingTicked').amount, 5);
    assert.equal(r.at('victim').hp, -10);
    assert.equal(ev(events, 'Died').reason, 'negativeBloodied');
  });

  it('[direct] ongoing damage is not halved by the weakened creature that caused it (RC p.233)', () => {
    const r = runner(encounter({ combatants: [
      pc('att', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20 }),
      monster('tgt', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'att', effect: { kind: 'condition', condition: 'weakened', duration: 'encounter' } });
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', effect: { kind: 'ongoing', amount: 5, type: 'fire', who: 'target' }, sourceId: 'att' });
    assert.equal(ev(r.endTurn(), 'OngoingTicked').amount, 5);
  });
});
