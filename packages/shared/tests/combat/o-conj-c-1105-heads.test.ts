/**
 * Lane O-CONJ-C (0.8.351; O-SIGHT-OA's leftovers): the unread monster movement heads and the three hero heads read, the
 * stand-up's interrupt pass, and a teleport's DEPARTURE moment ("the teleport fails").
 *
 * Heads are the prod statblock lines (heroic4e.com/api/entries, cache read 2026-11-05 by o-sight-heads-fetch-1105.mjs):
 * Aspect of Moradin 6d1ea992…, Braxat Juvenile 78610692…, Grayspawn Fleshtearer bbc3babb…, Hejkin Sparker f3ed5cd4…, Hippogriff
 * Dreadmount 13c440d6…, Hound of Ill Omen 03c00b32…, Id Fiend c4bb88f7…, Lolth fc0a300f…, Mahin'drazal Guard 3f73433c…, Pennel
 * b941c7ce…, Rust Monster Nightmare f6f5b868…, Sahuagin Raider 0c405369…, Turaglas 3fd64e87…, Ulruun 0fc419cb…; hero cards
 * Engaging Pursuit 3f30489c…, Spirit Steed 1da63037…, Warden's Refusal dfa9156a….
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-c-1105-heads.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, pc, runner, type Runner } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import type { Command } from '../../src/combat/types.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

const head = (owner: string, text: string) => parseTriggerText(text, undefined, owner);

function statblock(name: string, powers: Array<Partial<MonsterPower> & { name: string }>): Monster {
  return {
    id: 'test', name, level: 5, role: 'controller', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 },
    hp: 200, bloodiedValue: 100, ac: 21, fortitude: 18, reflex: 17, will: 16,
    speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 200, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({ id: `p${i + 1}`, actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: i, ...p })) as MonsterPower[],
    traits: [],
  } as Monster;
}
const triggered = (name: string, cost: 'interrupt' | 'reaction', triggerCondition: string, effect = 'The triggering creature is immobilized (save ends).') =>
  ({ name, actionType: 'triggered', triggerResponse: cost, triggerCondition, effect }) as const;
function withStatblock(m: Monster, monAt: { x: number; y: number }, heroAt = { x: 2, y: 2 }, hero: Record<string, unknown> = {}, extra: unknown[] = []): Runner {
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('hero', { pos: { ...heroAt, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 8, ...hero } as never),
    { ...monsterSetupFrom(m, { id: 'mon', pos: { x: monAt.x, y: monAt.y, elev: 0 }, alerted: true }), initiativeBonus: 1 } as never,
    ...(extra as never[]),
  ], options: { autoPlayerReactions: true } }));
  r.start();
  return r;
}
const fired = (log: Runner['log'], label: string) => evs(log, 'TriggerFired').filter(e => e.label === label).length;
const markedBy = (r: Runner, id: string, by: string) => { r.state.combatants[id].marks.markedBy = by; };

describe('O-CONJ-C — the heads read (prod text)', () => {
  it('the 12 monster interrupt heads O-SIGHT-OA left unread that the grammar can hold', () => {
    assert.deepEqual(head('Aspect of Moradin', 'when an adjacent enemy uses the stand up action'), { when: 'enemyStandsAdjacent', who: 'enemy' });
    assert.deepEqual(head('Ulruun', 'An enemy marked by Ulruun shifts away from a square that is adjacent to Ulruun.'), { when: 'markedEnemyShifts', who: 'enemy', filter: { adjacent: true } });
    assert.deepEqual(head('Sahuagin Raider', 'An enemy flanked by the sahuagin shifts.'), { when: 'enemyShiftsFrom', who: 'enemy', filter: { flankedByOwner: true } });
    assert.deepEqual(head('Id Fiend', 'An enemy moves without teleporting to a square within 2 squares of the id fiend.'), { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithin: 2, notTeleport: true } });
    assert.deepEqual(head('Lolth the Spider Queen', 'An enemy enters a square within 3 squares of Lolth.'), { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithin: 3 } });
    assert.equal(head('Hippogriff Dreadmount', 'While the hippogriff is not flying, an adjacent enemy willingly moves without teleporting to a square that is not adjacent to the dreadmount.')?.filter?.stepAway, 'notAdjacent');
    assert.deepEqual(head('Braxat Juvenile', 'An enemy marked by the juvenile and within 3 squares of it moves away from it.'), { when: 'markedEnemyMoves', who: 'enemy', filter: { stepAway: 'farther', range: 3 } });
    assert.deepEqual(head('Hound of Ill Omen', 'An enemy within 3 squares of the hound and marked by it willingly moves away from it.'), { when: 'markedEnemyMoves', who: 'enemy', filter: { stepAway: 'farther', range: 3, willingOnly: true } });
    assert.deepEqual(head('Hejkin Sparker', 'An enemy marked by the hejkin moves away from it'), { when: 'markedEnemyMoves', who: 'enemy', filter: { stepAway: 'farther' } });
    assert.deepEqual(head('Rust Monster Nightmare', 'when an enemy teleports into or out of a square adjacent to the rust monster nightmare'), { when: 'moved', who: 'enemy', filter: { moveMode: ['teleport'], teleportDeparture: 'adjacentFromOrTo' } });
    // 0.8.353 (O-MOVE-HEADS): Pennel's Telicanthus half is read (`also` + `nearNamedAlly`); Turaglas is read as a step out of its
    // own space, partial (readers/moveHeads-1106.ts; o-move-heads-1106.test.ts pins both).
    assert.equal(head('Pennel', 'when a target pennel has marked leaves a square adjacent to pennel or enters a square adjacent to telicanthus')?.also?.[0]?.filter?.nearNamedAlly, 'telicanthus');
    assert.equal(head('Turaglas', "when an enemy leaves turaglas' space")?.filter?.leaveWithin, 0, 'Turaglas: a step out of its own space');
  });
  it('the three hero heads: Engaging Pursuit and Warden\'s Refusal read; Spirit Steed\'s Worthy Foe stays unread', () => {
    assert.deepEqual(parseTriggerText('An enemy that started its turn adjacent to your spirit companion ends its movement no longer adjacent to your spirit companion'), { when: 'moved', who: 'enemy', filter: { companionLeft: true } });
    assert.deepEqual(parseTriggerText('An enemy marked by you ends its movement within 5 squares of you and is flanking your ally'), { when: 'moved', who: 'enemy', filter: { onlyIfMarkedByMe: true, endWithin: 5, flankingOwnersAlly: true } });
    assert.equal(parseTriggerText('The enemy designated by your Worthy Foe feature ends its movement within 6 squares of you'), null);
  });
  it('compiled: the stand-up interrupt is no longer refused; "the teleport fails" stops the movement on a hit', () => {
    const moradin = compileMonster(statblock('Aspect of Moradin', [triggered('Bonecrusher Strike', 'interrupt', 'when an adjacent enemy uses the stand up action')]));
    assert.equal(moradin.powers.find(p => p.name === 'Bonecrusher Strike')?.trigger?.when, 'enemyStandsAdjacent');
    const rust = compileMonster(statblock('Rust Monster Nightmare', [{ name: 'Extradimensional Lock', actionType: 'triggered', triggerResponse: 'interrupt', triggerCondition: 'when an enemy teleports into or out of a square adjacent to the rust monster nightmare', range: 'Melee 1', targets: 'the triggering creature', attackBonus: 27, defense: 'Will', hitEffect: 'the teleport fails and the rust monster gains 20 temporary hit points.' }]));
    const lock = rust.powers.find(p => p.name === 'Extradimensional Lock' && p.trigger);
    assert.equal(lock?.trigger?.interruptEffect, 'stopMovement');
    assert.ok(!(lock?.notAutomated ?? []).some(n => /teleport fails/.test(n)), (lock?.notAutomated ?? []).join(' | '));
  });
});

describe('O-CONJ-C — the stand-up interrupt (Aspect of Moradin)', () => {
  const moradin = statblock('Aspect of Moradin', [triggered('Bonecrusher Strike', 'interrupt', 'when an adjacent enemy uses the stand up action', 'The triggering enemy cannot stand up (save ends).')]);
  it('a prone hero beside it stands up: the interrupt answers first and the hero stays down', () => {
    const r = withStatblock(moradin, { x: 3, y: 2 });
    r.state.combatants.hero.conditions.push({ id: 'fx-prone', kind: 'prone', sourceId: null, duration: { kind: 'permanent' } } as never);
    const res = r.do({ type: 'StandUp', actorId: 'hero' } as Command);
    assert.equal(fired(res, 'Bonecrusher Strike'), 1);
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'prone'), 'still prone');
  });
  it('not adjacent: nothing answers and the hero stands', () => {
    const r = withStatblock(moradin, { x: 6, y: 2 });
    r.state.combatants.hero.conditions.push({ id: 'fx-prone', kind: 'prone', sourceId: null, duration: { kind: 'permanent' } } as never);
    const res = r.do({ type: 'StandUp', actorId: 'hero' } as Command);
    assert.equal(fired(res, 'Bonecrusher Strike'), 0);
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'prone'));
  });
});

describe('O-CONJ-C — a teleport\'s departure (Rust Monster Nightmare)', () => {
  const rust = statblock('Rust Monster Nightmare', [{ name: 'Extradimensional Lock', actionType: 'triggered', triggerResponse: 'interrupt', triggerCondition: 'when an enemy teleports into or out of a square adjacent to the rust monster nightmare', range: 'Melee 1', targets: 'the triggering creature', attackBonus: 27, defense: 'Will', hitEffect: 'the teleport fails and the rust monster gains 20 temporary hit points.' }]);
  it('out of a square beside it: on a hit the teleport fails, the hero stays, the monster gains 20 temporary hit points', () => {
    const r = withStatblock(rust, { x: 3, y: 2 });
    r.d20(15);
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(8, 6)], mode: 'teleport' } as Command);
    assert.equal(fired(res, 'Extradimensional Lock'), 1);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [2, 2], 'the teleport failed');
    assert.equal(r.at('mon').tempHp, 20);
  });
  it('a miss: the teleport goes on', () => {
    const r = withStatblock(rust, { x: 3, y: 2 });
    r.d20(1);
    r.do({ type: 'Move', actorId: 'hero', path: [cell(8, 6)], mode: 'teleport' } as Command);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [8, 6]);
  });
  it('into a square beside it from afar: answered before the hero arrives', () => {
    const r = withStatblock(rust, { x: 9, y: 6 }, { x: 2, y: 2 });
    r.d20(15);
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(8, 6)], mode: 'teleport' } as Command);
    assert.equal(fired(res, 'Extradimensional Lock'), 1);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [2, 2]);
  });
  it('a walk beside it is not a teleport: nothing answers', () => {
    const r = withStatblock(rust, { x: 3, y: 2 });
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3), cell(2, 4)], mode: 'walk' } as Command);
    assert.equal(fired(res, 'Extradimensional Lock'), 0);
  });
});

describe('O-CONJ-C — the step, the range and flanking on the board', () => {
  it('Braxat Juvenile: the marked hero within 3 steps away — answered; a step toward it is not', () => {
    const braxat = statblock('Braxat Juvenile', [triggered('Telekinetic Barrier', 'interrupt', 'An enemy marked by the juvenile and within 3 squares of it moves away from it.')]);
    const away = withStatblock(braxat, { x: 4, y: 2 });
    markedBy(away, 'hero', 'mon');
    const res = away.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'walk' } as Command);
    assert.equal(fired(res, 'Telekinetic Barrier'), 1);
    const toward = withStatblock(braxat, { x: 6, y: 2 });
    markedBy(toward, 'hero', 'mon');
    const res2 = toward.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' } as Command);
    assert.equal(fired(res2, 'Telekinetic Barrier'), 0);
  });
  it('Id Fiend: a walk into a square within 2 is answered; a teleport there is not', () => {
    const fiend = statblock('Id Fiend', [triggered('Whipping Tail', 'interrupt', 'An enemy moves without teleporting to a square within 2 squares of the id fiend.')]);
    const walk = withStatblock(fiend, { x: 7, y: 2 });
    const res = walk.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2), cell(4, 2), cell(5, 2)], mode: 'walk' } as Command);
    assert.equal(fired(res, 'Whipping Tail'), 1);
    assert.equal(walk.at('hero').pos.x, 5, 'immobilized on the square within 2');
    const tele = withStatblock(fiend, { x: 7, y: 2 });
    const res2 = tele.do({ type: 'Move', actorId: 'hero', path: [cell(5, 2)], mode: 'teleport' } as Command);
    assert.equal(fired(res2, 'Whipping Tail'), 0);
  });
  it('Sahuagin Raider: a hero flanked by it and an ally shifts — answered; not flanked — not', () => {
    const raider = statblock('Sahuagin Raider', [triggered('Opportunistic Strike', 'interrupt', 'An enemy flanked by the sahuagin shifts.')]);
    const buddy = { kind: 'monster', id: 'buddy', name: 'buddy', side: 'enemy', controller: 'brain', pos: { x: 1, y: 3, elev: 0 }, level: 1, role: 'soldier', groupRole: 'standard', size: 'medium', maxHp: 40, speed: 6, defenses: { ac: 15, fort: 13, ref: 12, will: 11 }, powers: [], initiativeBonus: 0 };
    const flanked = withStatblock(raider, { x: 3, y: 3 }, { x: 2, y: 3 }, {}, [buddy]);
    const res = flanked.do({ type: 'Move', actorId: 'hero', path: [cell(2, 4)], mode: 'shift' } as Command);
    assert.equal(fired(res, 'Opportunistic Strike'), 1);
    const alone = withStatblock(raider, { x: 3, y: 3 }, { x: 2, y: 3 });
    const res2 = alone.do({ type: 'Move', actorId: 'hero', path: [cell(2, 4)], mode: 'shift' } as Command);
    assert.equal(fired(res2, 'Opportunistic Strike'), 0);
  });
  it('Hippogriff Dreadmount: a step to a square still beside it is not answered; the step away is', () => {
    const hippo = statblock('Hippogriff Dreadmount', [triggered('Wing Slam', 'interrupt', 'While the hippogriff is not flying, an adjacent enemy willingly moves without teleporting to a square that is not adjacent to the dreadmount.')]);
    const r = withStatblock(hippo, { x: 3, y: 3 }, { x: 2, y: 2 });
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3), cell(1, 3)], mode: 'walk' } as Command);
    assert.equal(fired(res, 'Wing Slam'), 1);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [2, 3], 'answered as the hero stepped off the last square beside it');
  });
});

describe('O-CONJ-C — Warden\'s Refusal on the board', () => {
  it('a marked orc ends its move within 5 flanking the ally: the warden\'s reaction answers; not flanking: no', () => {
    const refusal = { when: 'moved', who: 'enemy', actionCost: 'immediateReaction', label: 'Warden\'s Refusal', filter: parseTriggerText('An enemy marked by you ends its movement within 5 squares of you and is flanking your ally')!.filter,
      then: { effects: [{ kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'triggering' }] } };
    const build = () => {
      const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
        { kind: 'monster', id: 'orc', name: 'orc', side: 'enemy', controller: 'brain', pos: { x: 8, y: 5, elev: 0 }, level: 1, role: 'soldier', groupRole: 'standard', size: 'medium', maxHp: 40, speed: 6, defenses: { ac: 15, fort: 13, ref: 12, will: 11 }, powers: [], initiativeBonus: 20 } as never,
        { kind: 'monster', id: 'gob', name: 'gob', side: 'enemy', controller: 'brain', pos: { x: 4, y: 5, elev: 0 }, level: 1, role: 'soldier', groupRole: 'standard', size: 'medium', maxHp: 40, speed: 6, defenses: { ac: 15, fort: 13, ref: 12, will: 11 }, powers: [], initiativeBonus: 0 } as never,
        pc('warden', { pos: { x: 5, y: 8, elev: 0 }, initiativeBonus: 0, powers: [mba(6)], triggers: [refusal] } as never),
        pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ] }));
      r.start();
      markedBy(r, 'orc', 'warden');
      return r;
    };
    const r = build();
    const res = r.do({ type: 'Move', actorId: 'orc', path: [cell(7, 5), cell(6, 5)], mode: 'walk' } as Command);
    assert.equal(fired(res, 'Warden\'s Refusal'), 1);
    const r2 = build();
    const res2 = r2.do({ type: 'Move', actorId: 'orc', path: [cell(7, 6), cell(6, 6)], mode: 'walk' } as Command);
    assert.equal(fired(res2, 'Warden\'s Refusal'), 0, 'beside the ally but not opposite the goblin');
  });
});
