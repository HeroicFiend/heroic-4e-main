/**
 * Lane O-CONJ-C (0.8.351; owed from O-CONJ-A): provocations beyond moves and ranged/area attacks, every taker of a ranged
 * attack asked, and a follow-up holder asked again later in the same move.
 *
 * Prod text (heroic4e.com/api/entries, read 2026-11-05):
 *  - Conquering Blow (6cf78ca7-66fa-400b-b83a-42c57040ef39), Cleric Attack 3, Hit: "2[W] + Wisdom modifier damage, and the target
 *    falls prone. Until the end of your next turn, the target provokes opportunity attacks whenever it stands up."
 *  - Warning Strike (721926ba-6c03-4623-8556-af338de9195a), Effect: "Until the end of your next turn, whenever the target shifts
 *    or makes an attack that does not include you as a target, it provokes an opportunity attack from you. In addititon, …"
 *  - Disabling Missile (33c7eeb0-e1b7-499d-8536-437bdd59f6fc), Hit: "… Until the end of your next turn, the target provokes
 *    opportunity attacks from your allies whenever it attacks."
 *  - Weapon Master's Strike (2d4dfe8f-98ae-4abe-9881-8a5ed51fa174), Spear or Polearm: "Until the end of your next turn, the target
 *    provokes opportunity attacks from you when it shifts."
 *  - Might of the Ogre (75c960c4…): "You knock the target prone, and if it stands up before the end of your next turn, it
 *    provokes opportunity attacks for doing so."
 *  - Fire Hawk / Fire Hawk Attack: see o-conj-a-1105-firehawk.test.ts.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-c-1105-provoke.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, monster, monsterAttack, pc, runner, type EncounterEvent, type PowerDef, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { readProvokesSentence } from '../../src/combat/readers/provokesWhen-1105.js';

const AB = { str: 16, con: 12, dex: 12, int: 10, wis: 18, cha: 10 };

function card(input: Partial<PcPowerInput> & { name: string }, level = 3): { def: PowerDef; notes: string[] } {
  const full = {
    id: `pw-${input.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, usage: 'Encounter', actionType: 'Standard action', attackType: 'Melee weapon',
    rangeLine: 'Melee weapon', keywords: ['Weapon'], className: null, level, target: 'One creature', attackLine: 'Strength vs. AC',
    hitLine: null, missLine: null, effectLine: null, computedAttackBonus: 8, ...input,
  } as PcPowerInput;
  const out = compilePcPower(full, { level, abilities: AB, weaponDieExpr: '1d8' });
  return { def: { ...out.def, attack: { ...out.def.attack!, bonus: 8 } }, notes: out.notAutomated };
}

const CONQUERING_BLOW = card({ name: 'Conquering Blow', attackLine: 'Wisdom vs. AC', hitLine: '2[W] + Wisdom modifier damage, and the target falls prone. Until the end of your next turn, the target provokes opportunity attacks whenever it stands up.' });
const WARNING_STRIKE = card({ name: 'Warning Strike', hitLine: '2[W] + Strength modifier damage.', effectLine: 'Until the end of your next turn, whenever the target shifts or makes an attack that does not include you as a target, it provokes an opportunity attack from you. In addititon, unitl the end of your next turn, you gain a +4 power bonus to the attack rolls and damage rolls of opportunity attacks against the target.' }, 7);
const DISABLING_MISSILE = card({ name: 'Disabling Missile', attackType: 'Ranged weapon', rangeLine: 'Ranged 10', hitLine: '2[W] + Strength modifier damage, and each ally adjacent to the target can shift 1 square as a free action. Until the end of your next turn, the target provokes opportunity attacks from your allies whenever it attacks.' }, 17);

const slam = monsterAttack('Slam', 6, 'ac', '1d8+3', { basic: 'melee' });
const bow = monsterAttack('Shortbow', 6, 'ac', '1d8+2', { area: { kind: 'ranged', range: 15 }, attack: { vs: 'ac', bonus: 6, kind: 'ranged' }, basic: 'ranged' } as Partial<PowerDef>);
const orc = (pos: { x: number; y: number }, over: Record<string, unknown> = {}) => monster('orc', { pos: { ...pos, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [slam, bow], ...over });
const oaBy = (events: EncounterEvent[], id: string): number => evs(events, 'OATaken').filter(o => o.attackerId === id).length;

describe('O-CONJ-C — "provokes opportunity attacks whenever it …" read from prod text', () => {
  it('Conquering Blow: prone, then a provokes-on-stand-up condition until the end of your next turn', () => {
    const cond = CONQUERING_BLOW.def.hit.find(e => e.kind === 'condition');
    assert.deepEqual(cond, { kind: 'condition', condition: 'provokes', duration: 'eont', who: 'target', data: { provokes: { acts: ['standUp'], from: 'any' } } });
    assert.ok(!CONQUERING_BLOW.notes.some(n => /stands up/.test(n)), CONQUERING_BLOW.notes.join(' | '));
  });
  it('Warning Strike (Effect line): a shift or an attack that leaves the paladin out provokes from the paladin', () => {
    const cond = WARNING_STRIKE.def.effect.find(e => e.kind === 'condition');
    assert.ok(cond && cond.kind === 'condition');
    assert.deepEqual(cond.data, { provokes: { acts: ['shift', 'attackNotSource'], from: 'source' } });
  });
  it('Disabling Missile: from your allies, whenever it attacks', () => {
    const cond = DISABLING_MISSILE.def.hit.find(e => e.kind === 'condition');
    assert.ok(cond && cond.kind === 'condition');
    assert.deepEqual(cond.data, { provokes: { acts: ['attack'], from: 'sourceAllies' } });
  });
  it('the other printed shapes (Weapon Master\'s Strike spear line, Might of the Ogre, Ponderous Strike, Hounding Beast); none without a clock', () => {
    assert.deepEqual(readProvokesSentence('Until the end of your next turn, the target provokes opportunity attacks from you when it shifts.'), { acts: ['shift'], from: 'source', duration: 'eont' });
    assert.deepEqual(readProvokesSentence('if it stands up before the end of your next turn, it provokes opportunity attacks for doing so'), { acts: ['standUp'], from: 'any', duration: 'eont' });
    assert.deepEqual(readProvokesSentence('the target provokes an opportunity attack from you if it shifts before the end of your next turn'), { acts: ['shift'], from: 'source', duration: 'eont' });
    assert.deepEqual(readProvokesSentence('the target provokes opportunity attacks from you if it shifts or attacks on its next turn'), { acts: ['shift', 'attack'], from: 'source', duration: 'eotnt' });
    assert.equal(readProvokesSentence('the target provokes opportunity attacks whenever it stands up'), null, 'no clock: stays a note');
    assert.equal(readProvokesSentence('Until the end of your next turn, the target provokes opportunity attacks when shifting or teleporting'), null, 'teleporting is not watched: stays a note');
  });
});

/** Cleric (initiative first) beside the orc, the fighter on the orc's other side, a rogue far off. */
function standBoard(): Runner {
  const r = runner(encounter({
    battlefield: arena(20, 12),
    combatants: [
      pc('cleric', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [mba(8), CONQUERING_BLOW.def] }),
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 5 }),
      pc('rogue', { pos: { x: 12, y: 8, elev: 0 }, initiativeBonus: 4 }),
      orc({ x: 6, y: 5 }),
    ],
  }));
  r.start();
  return r;
}

describe('O-CONJ-C — standing up under Conquering Blow provokes', () => {
  it('the orc stands up: the cleric and the fighter beside it each make an opportunity attack, while it is still prone', () => {
    const r = standBoard();
    assert.equal(r.turn(), 'cleric');
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'cleric', powerId: CONQUERING_BLOW.def.id, targetIds: ['orc'] });
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'));
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'provokes'));
    r.untilTurn('orc');
    r.d20(15, 15);
    const stood = r.do({ type: 'StandUp', actorId: 'orc' });
    assert.equal(oaBy(stood, 'cleric'), 1);
    assert.equal(oaBy(stood, 'fighter'), 1);
    assert.equal(oaBy(stood, 'rogue'), 0, 'the rogue far off threatens nothing');
    const firstOa = stood.findIndex(e => e.body.type === 'OATaken');
    const up = stood.findIndex(e => e.body.type === 'StoodUp');
    assert.ok(firstOa >= 0 && up > firstOa, 'the attacks come before the orc is up');
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'prone'), 'and it stands');
  });

  it('after the clock (the end of the cleric\'s next turn) standing up provokes nothing again', () => {
    const r = standBoard();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'cleric', powerId: CONQUERING_BLOW.def.id, targetIds: ['orc'] });
    r.untilTurn('orc');
    r.untilTurn('cleric');
    r.untilTurn('orc');
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'provokes'));
    const stood = r.do({ type: 'StandUp', actorId: 'orc' });
    assert.equal(evs(stood, 'OATaken').length, 0);
  });

  it('a seat beside it is asked; the window says the act', () => {
    const r = standBoard();
    r.state.options.autoPlayerReactions = false;
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'cleric', powerId: CONQUERING_BLOW.def.id, targetIds: ['orc'] });
    r.untilTurn('orc');
    // 0.8.353 (T-LOE2, plan decision 10 — superseded: both windows used to open at once and the orc stood up before either
    // was answered): the stand-up now parks on each seat's window in turn, and the orc stays prone until the last answer.
    r.do({ type: 'StandUp', actorId: 'orc' });
    const asked: string[] = [];
    for (let i = 0; i < 2; i++) {
      const ds = r.state.pendingDecisions.filter(d => d.kind === 'opportunityAttack');
      assert.equal(ds.length, 1, 'one seat at a time');
      const d = ds[0];
      assert.ok(d.kind === 'opportunityAttack');
      assert.equal(d.provokedBy, 'act');
      assert.equal(d.provokedAct, 'standUp');
      assert.equal(r.state.suspended?.kind, 'trigger', 'the stand-up waits for the seat');
      assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'), 'still prone while the seat decides');
      asked.push(d.forId);
      if (d.forId === 'cleric') {
        r.d20(15);
        const taken = r.do({ type: 'TakeOA', actorId: 'cleric', decisionId: d.id });
        assert.equal(oaBy(taken, 'cleric'), 1);
      } else r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id });
    }
    assert.deepEqual(asked.sort(), ['cleric', 'fighter'], 'both seats are asked');
    assert.equal(r.state.suspended, null);
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'prone'), 'and then it stands');
  });
});

/** Paladin with Warning Strike beside the orc; the fighter beside it too. */
function warningBoard(): Runner {
  const r = runner(encounter({
    battlefield: arena(20, 12),
    combatants: [
      pc('paladin', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [mba(8), WARNING_STRIKE.def] }),
      pc('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 5 }),
      orc({ x: 6, y: 5 }),
    ],
  }));
  r.start();
  r.d20(18);
  r.do({ type: 'Attack', actorId: 'paladin', powerId: WARNING_STRIKE.def.id, targetIds: ['orc'] });
  r.untilTurn('orc');
  return r;
}

describe('O-CONJ-C — Warning Strike: shifts and attacks that leave the paladin out', () => {
  it('the orc attacks the fighter: the paladin makes an opportunity attack first (the fighter does not)', () => {
    const r = warningBoard();
    r.d20(15, 15);
    const hit = r.do({ type: 'Attack', actorId: 'orc', powerId: slam.id, targetIds: ['fighter'] });
    assert.equal(oaBy(hit, 'paladin'), 1);
    assert.equal(oaBy(hit, 'fighter'), 0);
    const oa = hit.findIndex(e => e.body.type === 'OATaken');
    const slamRoll = hit.findIndex(e => e.body.type === 'AttackDeclared' && (e.body as { powerName?: string }).powerName === 'Slam');
    assert.ok(oa >= 0 && slamRoll > oa, 'the opportunity attack interrupts the slam');
  });
  it('the orc attacks the paladin: no opportunity attack', () => {
    const r = warningBoard();
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'orc', powerId: slam.id, targetIds: ['paladin'] });
    assert.equal(evs(hit, 'OATaken').length, 0);
  });
  it('the orc shifts away from both: the paladin makes an opportunity attack, the fighter does not', () => {
    const r = warningBoard();
    r.d20(15);
    const moved = r.do({ type: 'Move', actorId: 'orc', path: [cell(7, 4)], mode: 'shift' });
    assert.equal(oaBy(moved, 'paladin'), 1);
    assert.equal(oaBy(moved, 'fighter'), 0);
  });
  it('a seat\'s window parks the shift until it is answered', () => {
    const r = warningBoard();
    r.state.options.autoPlayerReactions = false;
    r.do({ type: 'Move', actorId: 'orc', path: [cell(7, 4)], mode: 'shift' });
    const d = r.state.pendingDecisions.find(x => x.kind === 'opportunityAttack');
    assert.ok(d && d.forId === 'paladin');
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 6, y: 5 }, 'the orc waits');
    r.d20(15);
    r.do({ type: 'TakeOA', actorId: 'paladin', decisionId: d!.id });
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 7, y: 4 }, 'the shift goes on');
  });
});

describe('O-CONJ-C — Disabling Missile: from your allies whenever it attacks', () => {
  it('the orc attacks the ranger: the fighter beside it makes an opportunity attack, the ranger (the source) does not', () => {
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('ranger', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [mba(8), DISABLING_MISSILE.def] }),
        pc('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 5 }),
        orc({ x: 6, y: 5 }),
      ],
    }));
    r.start();
    // The ranger's shot provokes the orc beside it (18), then hits (15).
    r.d20(18, 15);
    r.do({ type: 'Attack', actorId: 'ranger', powerId: DISABLING_MISSILE.def.id, targetIds: ['orc'] });
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'provokes'));
    // The hit let the fighter shift away (each ally adjacent to the target can shift 1 square); put it back beside the orc.
    r.state.combatants.fighter.pos = { x: 6, y: 6, elev: 0 };
    r.untilTurn('orc');
    r.d20(15, 15);
    const hit = r.do({ type: 'Attack', actorId: 'orc', powerId: slam.id, targetIds: ['ranger'] });
    assert.equal(oaBy(hit, 'fighter'), 1);
    assert.equal(oaBy(hit, 'ranger'), 0);
  });
});

describe('O-CONJ-C — a ranged attack asks every taker, not only the first seat', () => {
  function rangedBoard(secondBrain: boolean): Runner {
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
        pc('warden', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 9, ...(secondBrain ? { controller: 'brain' } : {}) }),
        pc('wizard', { pos: { x: 14, y: 5, elev: 0 }, initiativeBonus: 8 }),
        orc({ x: 6, y: 5 }),
      ],
    }));
    r.state.options.autoPlayerReactions = false;
    r.start();
    r.untilTurn('orc');
    return r;
  }
  it('two seats: the fighter declines, then the warden is asked and takes it; then the shot is made', () => {
    const r = rangedBoard(false);
    r.do({ type: 'Attack', actorId: 'orc', powerId: bow.id, targetIds: ['wizard'] });
    const first = r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack');
    assert.equal(first?.forId, 'fighter');
    const after1 = r.do({ type: 'DeclineOA', actorId: 'fighter', decisionId: first!.id });
    assert.equal(evs(after1, 'AttackDeclared').filter(a => a.attackerId === 'orc').length, 0, 'the shot still waits');
    const second = r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack');
    assert.equal(second?.forId, 'warden', 'the warden is asked');
    r.d20(15, 12);
    const after2 = r.do({ type: 'TakeOA', actorId: 'warden', decisionId: second!.id });
    assert.equal(oaBy(after2, 'warden'), 1);
    assert.equal(evs(after2, 'AttackDeclared').filter(a => a.attackerId === 'orc' && a.powerName === 'Shortbow').length, 1, 'then the shot');
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'opportunityAttack').length, 0);
  });
  it('a seat then a brain taker: the brain\'s attack comes once the seat has answered', () => {
    const r = rangedBoard(true);
    r.do({ type: 'Attack', actorId: 'orc', powerId: bow.id, targetIds: ['wizard'] });
    const first = r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack');
    assert.equal(first?.forId, 'fighter');
    r.d20(15, 12);
    const after = r.do({ type: 'DeclineOA', actorId: 'fighter', decisionId: first!.id });
    assert.equal(oaBy(after, 'warden'), 1, 'the warden (brain) takes its opportunity attack');
    assert.equal(evs(after, 'AttackDeclared').filter(a => a.attackerId === 'orc' && a.powerName === 'Shortbow').length, 1);
  });
});

// ── Fire Hawk's follow-up: a holder who let a step go; a stand-up that provokes ──────────────────────────────────────
const FIRE_HAWK = card({ name: 'Fire Hawk', usage: 'At-Will', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Fire', 'Implement', 'Primal'], target: 'One creature', attackLine: 'Wisdom vs. Reflex', hitLine: '1d8 + Wisdom modifier fire damage. Until the start of your next turn, you can use the Fire Hawk Attack against the target.' }, 1);
const FIRE_HAWK_ATTACK = card({ name: 'Fire Hawk Attack', usage: 'At-Will', actionType: 'Opportunity Action', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Fire', 'Implement', 'Primal'], target: null, attackLine: 'Wisdom vs. Reflex', hitLine: '1d8 + Wisdom modifier fire damage.', triggerLine: 'The target takes any action that can provoke opportunity attacks', requirementLine: 'The power Fire Hawk must be activated for you to use this power.' }, 1);
const hawkAttacks = (events: EncounterEvent[]): number => evs(events, 'AttackDeclared').filter(a => a.attackerId === 'druid' && a.powerName === 'Fire Hawk Attack').length;

describe('O-CONJ-C — Fire Hawk Attack: asked again later in the same move; answers a stand-up that provokes', () => {
  it('the druid lets the first step go; the next square the orc leaves provokes again and the druid is asked again', () => {
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [FIRE_HAWK.def, FIRE_HAWK_ATTACK.def], controller: 'player:u1' }),
        pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 5, controller: 'brain' }),
        orc({ x: 8, y: 5 }),
      ],
    }));
    r.state.options.autoPlayerReactions = false;
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'druid', powerId: FIRE_HAWK.def.id, targetIds: ['orc'] });
    r.untilTurn('orc');
    // Step 1 leaves (8,5) beside the fighter (the fighter swings, 5 misses); step 2 leaves (8,6), still beside it.
    r.d20(5);
    r.do({ type: 'Move', actorId: 'orc', path: [cell(8, 6), cell(9, 7)], mode: 'walk' });
    const first = r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack');
    assert.equal(first?.forId, 'druid');
    r.do({ type: 'DeclineOA', actorId: 'druid', decisionId: first!.id });
    const second = r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack');
    assert.equal(second?.forId, 'druid', 'asked again at the next square that provokes');
    assert.notEqual(second?.id, first?.id);
    r.d20(15);
    const taken = r.do({ type: 'TakeOA', actorId: 'druid', decisionId: second!.id, powerId: FIRE_HAWK_ATTACK.def.id });
    assert.equal(hawkAttacks(taken), 1);
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 9, y: 7 }, 'the walk finishes');
  });

  it('standing up under Conquering Blow sets off Fire Hawk Attack from 6 squares away', () => {
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [FIRE_HAWK.def, FIRE_HAWK_ATTACK.def] }),
        pc('cleric', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 9, abilities: AB, powers: [mba(8), CONQUERING_BLOW.def] }),
        orc({ x: 8, y: 5 }),
      ],
    }));
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'druid', powerId: FIRE_HAWK.def.id, targetIds: ['orc'] });
    r.untilTurn('cleric');
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'cleric', powerId: CONQUERING_BLOW.def.id, targetIds: ['orc'] });
    r.untilTurn('orc');
    r.d20(15, 15);
    const stood = r.do({ type: 'StandUp', actorId: 'orc' });
    assert.equal(oaBy(stood, 'cleric'), 1);
    assert.equal(hawkAttacks(stood), 1);
  });

  it('a plain stand-up (no card making it provoke) sets off nothing', () => {
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [FIRE_HAWK.def, FIRE_HAWK_ATTACK.def] }),
        orc({ x: 8, y: 5 }),
      ],
    }));
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'druid', powerId: FIRE_HAWK.def.id, targetIds: ['orc'] });
    r.untilTurn('orc');
    r.state.combatants.orc.conditions.push({ id: 'fx-prone', kind: 'prone', sourceId: null, duration: { kind: 'permanent' } } as never);
    const stood = r.do({ type: 'StandUp', actorId: 'orc' });
    assert.equal(hawkAttacks(stood), 0);
  });
});
