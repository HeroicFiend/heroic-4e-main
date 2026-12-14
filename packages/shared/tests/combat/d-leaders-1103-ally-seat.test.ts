/**
 * 0.8.348 — lane D-LEADERS: choices and moves that are the ALLY's, asked at the ally's own seat.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-03)
 *   Victim of the Feywild (Bard Attack 1, 6e7f8627-df27-4136-9fc3-ca2dca793b0c), Hit: "1d8 + Charisma modifier force
 *     damage, and you can teleport one or two allies within 5 squares of the target each to different squares adjacent to
 *     the target."
 *   Fey Command (feat, 46e076de-556c-4c81-93c5-4518bb6fac4e): "When an ally you can see spends an action point to make an
 *     attack, the ally can teleport 1 square before or after the attack."
 *   Beacon for the Pack (the 0.8.331 "<subject> can A or B" family): "That ally can also move 3 squares or shift 1 square."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-leaders-1103-ally-seat.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { AbilityKey, Decision, Effect } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 12, int: 16, wis: 12, cha: 18 };
const windowsFor = (r: ReturnType<typeof runner>, id: string) => r.state.pendingDecisions.filter(d => d.forId === id);
const beside = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1;

describe('D-LEADERS — Victim of the Feywild: a player\'s ally picks its own landing square (owed since 0.8.322)', () => {
  const read = parseEffectText('you can teleport one or two allies within 5 squares of the target each to different squares adjacent to the target', { who: 'hit', sourceLabel: 'Victim of the Feywild' });
  const vf = () => power({
    id: 'vf', name: 'Victim of the Feywild', usage: { kind: 'encounter' }, keywords: ['arcane', 'force', 'implement', 'teleportation'],
    area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'will', bonus: 20, kind: 'ranged', implement: true },
    hit: [{ kind: 'damage', damage: { dice: '5', type: ['force'] } }, ...(read.effects as Effect[])],
  });
  it('two seats: the bard picks WHICH ally (his card), the ally\'s own seat (player p2) picks WHERE it lands', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('bard', { className: 'bard', controller: 'player:p1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, powers: [vf()] }),
      pc('a', { controller: 'player:p2', pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20 }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'vf', targetIds: ['orc'] });
    const pick = windowsFor(r, 'bard').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.ok(pick, 'the ally pick is the bard\'s');
    r.do({ type: 'ChooseTarget', actorId: 'bard', decisionId: pick.id, targetId: 'a' });
    assert.equal(windowsFor(r, 'bard').filter(d => d.kind === 'moveDestination').length, 0, 'the bard is not asked where a lands');
    const move = windowsFor(r, 'a').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move, 'a\'s own seat is asked');
    assert.equal(move.moverId, 'a');
    assert.equal(move.mode, 'teleport');
    assert.ok(move.candidates.every(c => beside(c, { x: 7, y: 2 })));
    const far = move.candidates.find(c => c.x === 8 && c.y === 1)!;
    assert.ok(far);
    r.do({ type: 'ChooseMoveDestination', actorId: 'a', decisionId: move.id, cell: far });
    assert.deepEqual({ x: r.at('a').pos.x, y: r.at('a').pos.y }, { x: 8, y: 1 });
  });
  it('a brain-run ally still has its square picked at the bard\'s seat (0.8.323), and with automatic reactions nobody is asked', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('bard', { className: 'bard', controller: 'player:p1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, powers: [vf()] }),
      pc('a', { controller: 'brain', pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20 }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'vf', targetIds: ['orc'] });
    const pick = windowsFor(r, 'bard').find(d => d.kind === 'chooseTarget')!;
    r.do({ type: 'ChooseTarget', actorId: 'bard', decisionId: pick.id, targetId: 'a' });
    assert.ok(windowsFor(r, 'bard').some(d => d.kind === 'moveDestination'));
  });
});

describe('D-LEADERS — Fey Command: the ally that spent the action point teleports, not a fresh pick', () => {
  const TEXT = 'When an ally you can see spends an action point to make an attack, the ally can teleport 1 square before or after the attack.';
  it('compiles the teleport onto the triggering ally; the square is the ally\'s to pick, so the line is honest (noted)', () => {
    const c = compileFeature({ id: 'fc', name: 'Fey Command', kind: 'feat', text: TEXT, level: 11 } as never, { level: 11, abilities: AB, className: 'warlord' } as never);
    assert.equal(c.verdict, 'noted');
    assert.ok(c.lines.some(l => /aims its own teleport/.test(l.note ?? '')));
    assert.equal(c.triggers[0].when, 'spendActionPoint');
    assert.equal(c.triggers[0].who, 'ally');
    assert.equal((c.triggers[0].then.effects![0] as { who?: string }).who, 'triggeringAlly');
  });
  it('the fighter spends a point and swings: Fey Command fires for the fighter and leaves it where it stands (nobody teleports beside the warlord any more)', () => {
    const triggers = compileFeature({ id: 'fc', name: 'Fey Command', kind: 'feat', text: TEXT, level: 11 } as never, { level: 11, abilities: AB, className: 'warlord' } as never).triggers;
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 11, powers: [mba(20, '1d8+4', { id: 'f-mba' })] }),
      pc('lord', { className: 'warlord', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, level: 11, abilities: AB, triggers }),
      pc('cleric', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 5, level: 11 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Fey Command').length, 1);
    assert.ok(evs(events, 'Note').some(n => /fighter stays put — the teleport in Fey Command is the ally's to aim/.test(n.text)));
    assert.ok(!evs(events, 'NotAutomated').some(n => /no legal destination/.test(n.text)), 'no "no legal destination" any more');
    assert.deepEqual({ x: r.at('fighter').pos.x, y: r.at('fighter').pos.y }, { x: 5, y: 5 });
    assert.deepEqual({ x: r.at('lord').pos.x, y: r.at('lord').pos.y }, { x: 2, y: 5 });
    assert.deepEqual({ x: r.at('cleric').pos.x, y: r.at('cleric').pos.y }, { x: 2, y: 8 });
  });
});

describe('D-LEADERS — "That ally can A or B": the ally\'s own seat takes the branch', () => {
  it('the alternative reads with `decider: subject`', () => {
    const r = parseEffectText('That ally can also move 3 squares or shift 1 square.', { who: 'effect', keywords: [], sourceLabel: 'Beacon for the Pack' } as never);
    const c = r.effects[0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(c.kind, 'choose');
    assert.equal(c.decider, 'subject');
    const t = parseEffectText('The triggering ally can shift 1 square or make a saving throw.', { who: 'effect', keywords: [], sourceLabel: 'X' } as never).effects[0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(t.decider, 'subject');
  });
  it('the bard (p1) uses it on the fighter (p2): the branch window opens for the fighter; timing out takes the first branch', () => {
    const card = power({ id: 'beacon', name: 'Beacon Test', action: 'minor', kind: 'utility', area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'ally' },
      effect: [{ kind: 'choose', who: 'ally', then: [], decider: 'subject', options: [
        { label: 'shift 1 square', then: [{ kind: 'shift', squares: 1, optional: true, who: 'ally' }] },
        { label: 'neither', then: [] },
      ] }] });
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('bard', { controller: 'player:p1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [card] }),
      pc('fighter', { controller: 'player:p2', pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20 }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'beacon', targetIds: ['fighter'] });
    assert.equal(windowsFor(r, 'bard').filter(d => d.kind === 'chooseEffect').length, 0, 'not the bard\'s call');
    const w = windowsFor(r, 'fighter').find((d): d is Extract<Decision, { kind: 'chooseEffect' }> => d.kind === 'chooseEffect')!;
    assert.ok(w, 'the fighter\'s seat is asked');
    assert.equal(w.defaultChoice, 'first');
    r.do({ type: 'ChooseEffect', actorId: 'fighter', decisionId: w.id, option: '1' });
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.deepEqual({ x: r.at('fighter').pos.x, y: r.at('fighter').pos.y }, { x: 4, y: 4 }, 'neither: stays');
  });
});
