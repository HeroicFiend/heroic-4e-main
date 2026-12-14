/**
 * 0.8.318 (round 4, monster heads) — a monster's move heads read its own mark, and each is fitted to its action.
 *
 * "An enemy marked by the hulk shifts", "when an adjacent enemy marked by the shardsoul avatar shifts", "An enemy
 * adjacent to Kodan and marked by him shifts away from him": the move rules read a mark only as "marked by you", so
 * these answered any enemy that shifted beside the monster, or none at all. They read the mark now (`monsterNamedHead`),
 * and the soldiers' two-event challenges ("shifts or makes an attack that doesn't include it") split whole.
 *
 * The engine asks an immediate INTERRUPT only before a shift and an immediate REACTION only after a move, so the
 * compiler fits each move head to its power's action (`withMoveTiming`): a reaction to a shift is the finished shift, an
 * opportunity action on a marked enemy's shift is the shift from beside the monster, and an interrupt on a walked step —
 * a window the engine does not open yet — is not automated, with the reason, instead of a trigger that never fires.
 *
 * Heads are quoted verbatim from the prod statblocks (the review's cache, fetched 2026-09-24).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.318-monster-moves.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, pc, runner, cell, pathTo, type TriggerDef } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

const head = (owner: string, text: string) => parseTriggerText(text, undefined, owner);
function monsterWith(name: string, powers: Array<Partial<MonsterPower> & { name: string }>): Monster {
  return {
    id: 'test', name, level: 5, role: 'soldier', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 },
    hp: 60, bloodiedValue: 30, ac: 21, fortitude: 18, reflex: 17, will: 16,
    speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 200, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({ id: `p${i + 1}`, actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: i, ...p })) as MonsterPower[],
    traits: [],
  } as Monster;
}
const triggersOf = (m: Monster, power: string): TriggerDef[] => compileMonster(m).powers.filter(p => p.name === power && p.trigger).map(p => p.trigger!);
const notesOf = (m: Monster, power: string): string => compileMonster(m).powers.filter(p => p.name === power).flatMap(p => p.notAutomated ?? []).join(' | ');
/** A marking attack, so "a marked enemy" is the monster's own mark. */
const markingClaw = { name: 'Claw', range: 'Melee 1', attackType: 'melee', attackBonus: 20, defense: 'AC', hitDamage: '1d6 + 2 damage, and the target is marked until the end of the monster\'s next turn', targets: 'One creature' } as const;
const triggered = (name: string, cost: 'interrupt' | 'reaction' | 'opportunity', triggerCondition: string) =>
  ({ name, actionType: 'triggered', triggerResponse: cost, triggerCondition, effect: 'The monster shifts 1 square.' }) as const;

describe('monster move heads — the monster\'s mark is read', () => {
  it('a shift by an enemy it marked: anywhere, or beside it', () => {
    assert.deepEqual(head('Astral Hulk', 'An enemy marked by the hulk shifts.'), { when: 'markedEnemyShifts', who: 'enemy', filter: { onlyIfMarkedByMe: true } });
    assert.deepEqual(head('Shardsoul Avatar', 'when an adjacent enemy marked by the shardsoul avatar shifts'), { when: 'markedEnemyShifts', who: 'enemy', filter: { adjacent: true, onlyIfMarkedByMe: true } });
    assert.deepEqual(head('Balaren, Captain of the Crimson Sashes', 'An enemy adjacent to Balaren and marked by him shifts away from him.'),
      { when: 'markedEnemyShifts', who: 'enemy', filter: { adjacent: true, onlyIfMarkedByMe: true } });
    assert.deepEqual(head('Death Knight', 'An enemy adjacent to and marked by the death knight shifts'), { when: 'markedEnemyShifts', who: 'enemy', filter: { adjacent: true, onlyIfMarkedByMe: true } });
    // "a marked target" names no marker: the monster's own (the compiler keeps it only if the block marks).
    assert.deepEqual(head('Drow Templar', 'when an adjacent marked target shifts'), { when: 'markedEnemyShifts', who: 'enemy', filter: { adjacent: true, onlyIfMarkedByMe: true }, ownMark: true });
  });

  it('a step out of the square beside it, and a move of either kind', () => {
    assert.deepEqual(head('Karrnathi Skeleton', 'A marked enemy willingly leaves a square adjacent to the skeleton'),
      { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true, willingOnly: true, adjacent: true }, ownMark: true });
    assert.deepEqual(head('Lord of Blades', 'when an adjacent enemy marked by the lord of blades moves or shifts'), { when: 'moved', who: 'enemy', filter: { adjacent: true, onlyIfMarkedByMe: true } });
    assert.deepEqual(head('Akadala, the Yellow Fang', 'An enemy Akadala has marked moves or shifts'), { when: 'moved', who: 'enemy', filter: { onlyIfMarkedByMe: true } });
  });

  // 0.8.351 (O-CONJ-C): the step's direction rides the walk's leave pass now (`toPos`, `filter.stepAway`) — read.
  it('"moves away from it" from farther than beside it: the marked enemy step that goes farther (0.8.351)', () => {
    assert.deepEqual(head('Braxat Juvenile', 'An enemy marked by the juvenile and within 3 squares of it moves away from it.'), { when: 'markedEnemyMoves', who: 'enemy', filter: { stepAway: 'farther', range: 3 } });
    assert.deepEqual(head('Hound of Ill Omen', 'An enemy within 3 squares of the hound and marked by it willingly moves away from it.'), { when: 'markedEnemyMoves', who: 'enemy', filter: { stepAway: 'farther', range: 3, willingOnly: true } });
  });

  it('the two-kind move whatever the subject: either kind, or the step that arrives beside it', () => {
    assert.deepEqual(head('Elder Bronze Dragon', 'when an adjacent enemy moves or shifts'), { when: 'moved', who: 'enemy', filter: { adjacent: true } });
    // It had read as a shift FROM beside the monster.
    assert.deepEqual(head('Aspect of Orcus', 'An enemy moves or shifts to a square adjacent to the aspect.'), { when: 'enemyMovesAdjacent', who: 'enemy' });
    // 0.8.353 (O-MOVE-HEADS): read — the step farther; the shift rides "a shift is a move" (RC p.314).
    assert.deepEqual(head('Duergar Blackguard', 'when an enemy adjacent to the duergar blackguard moves or shifts away from it'), { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { stepAway: 'farther' } });
  });
});

describe('monster move heads — fitted to the power\'s action', () => {
  it('a REACTION to a shift is the finished shift (Ash Remnant, Kodan); an INTERRUPT keeps the shift\'s own window', () => {
    const ash = monsterWith('Ash Remnant', [markingClaw, triggered('Haunting Shift', 'reaction', 'when an adjacent target marked by the ash remnant shifts')]);
    assert.deepEqual(triggersOf(ash, 'Haunting Shift').map(t => [t.when, t.filter]), [['moved', { adjacent: true, onlyIfMarkedByMe: true, moveMode: ['shift'] }]]);
    const avatar = monsterWith('Shardsoul Avatar', [markingClaw, triggered('Focused Killer', 'interrupt', 'when an adjacent enemy marked by the shardsoul avatar shifts')]);
    assert.deepEqual(triggersOf(avatar, 'Focused Killer').map(t => [t.when, t.filter]), [['markedEnemyShifts', { adjacent: true, onlyIfMarkedByMe: true }]]);
  });

  it('an OPPORTUNITY action on a marked enemy\'s shift is the shift from beside it (Drider)', () => {
    const drider = monsterWith('Drider', [markingClaw, triggered('Servant\'s Rebuke', 'opportunity', 'An enemy marked by the drider shifts or makes an attack that doesn\'t include it as a target.')]);
    assert.deepEqual(triggersOf(drider, 'Servant\'s Rebuke').map(t => [t.when, t.filter]), [
      ['enemyShiftsFrom', { onlyIfMarkedByMe: true }],
      ['enemyAttacksOther', { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true }],
    ]);
  });

  it('an INTERRUPT on a walked step answers now (0.8.348, D-SIGHT — `walkInterrupts`): Sword Guardian, Phase Spider', () => {
    // 0.8.318 left these not automated ("no interrupt window on a walked step"); the walk now has its interrupt passes.
    const guardian = monsterWith('Sword Guardian', [markingClaw, triggered('Blade Flurry', 'interrupt', 'A creature marked by the guardian moves or shifts.')]);
    assert.deepEqual(triggersOf(guardian, 'Blade Flurry').map(t => [t.when, t.filter]), [['moved', { onlyIfMarkedByMe: true }]]);
    const spider = monsterWith('Phase Spider', [markingClaw, triggered('Ethereal Repulsion', 'interrupt', 'when an enemy moves adjacent to the phase spider')]);
    assert.deepEqual(triggersOf(spider, 'Ethereal Repulsion').map(t => t.when), ['enemyMovesAdjacent']);
    // The same head as a reaction answers, as before.
    const reacting = monsterWith('Phase Spider', [markingClaw, triggered('Ethereal Repulsion', 'reaction', 'when an enemy moves adjacent to the phase spider')]);
    assert.deepEqual(triggersOf(reacting, 'Ethereal Repulsion').map(t => t.when), ['enemyMovesAdjacent']);
  });
});

describe('monster move heads — the soldiers\' two-event challenges split whole', () => {
  it('"shifts or makes an attack …", "… or shifts", "shifts or uses an attack power …": every half keeps the mark', () => {
    const tanarukk = monsterWith('Tanarukk Steel Warrior', [markingClaw, triggered('Combat Awareness', 'opportunity', 'An enemy marked by the steel warrior shifts or makes an attack that does not include the steel warrior as a target.')]);
    assert.deepEqual(triggersOf(tanarukk, 'Combat Awareness').map(t => t.when), ['enemyShiftsFrom', 'enemyAttacksOther']);
    assert.ok(triggersOf(tanarukk, 'Combat Awareness').every(t => t.filter?.onlyIfMarkedByMe));
    const rolain = monsterWith('Rolain, Vampire', [markingClaw, triggered('Lethal Guard', 'opportunity', 'when an adjacent creature marked by rolain makes an attack that does not include him or shifts')]);
    assert.deepEqual(triggersOf(rolain, 'Lethal Guard').map(t => [t.when, t.filter]), [
      ['enemyAttacksOther', { adjacent: true, onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true }],
      ['enemyShiftsFrom', { adjacent: true, onlyIfMarkedByMe: true }],
    ]);
    const centurion = monsterWith('Iron Circle Centurion', [markingClaw, triggered('Centurion Challenge', 'interrupt', 'An adjacent creature marked by the centurion shifts or uses an attack power that does not include the centurion as a target.')]);
    assert.deepEqual(triggersOf(centurion, 'Centurion Challenge').map(t => t.when), ['markedEnemyShifts', 'enemyAttacksOther']);
  });

  it('an interrupt whose move half is a walk splits whole now that a walk has its interrupt pass (0.8.348; Akadala)', () => {
    const akadala = monsterWith('Akadala, the Yellow Fang', [markingClaw, triggered('Swift Bite', 'interrupt', 'An enemy Akadala has marked moves, shifts, or makes an attack that does not include her as a target.')]);
    assert.deepEqual(triggersOf(akadala, 'Swift Bite').map(t => t.when), ['moved', 'enemyAttacksOther']);
  });

  it('"moves or shifts out of a square adjacent to it" is a walk out and a shift out (Torrian Guard, a reaction)', () => {
    const torrian = monsterWith('Torrian Guard', [markingClaw, triggered('Sudden Strike', 'reaction', 'when an enemy moves or shifts out of a square adjacent to the torrian')]);
    assert.deepEqual(triggersOf(torrian, 'Sudden Strike').map(t => [t.when, t.filter]), [
      ['enemyLeavesAdjacent', { adjacent: true }],
      ['moved', { adjacent: true, moveMode: ['shift'] }],
    ]);
  });
});

describe('monster move heads — at the table', () => {
  /** Kodan (reaction): "An enemy adjacent to Kodan and marked by him shifts away from him." */
  const kodan = monsterWith('Kodan, Hobgoblin Conqueror', [markingClaw, triggered('Redeploy', 'reaction', 'An enemy adjacent to Kodan and marked by him shifts away from him.')]);
  const run = (marked: boolean, mode: 'shift' | 'walk'): number => {
    const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
      pc('hero', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200 }),
      { ...monsterSetupFrom(kodan, { id: 'kodan', pos: { x: 2, y: 2, elev: 0 }, alerted: true }), initiativeBonus: 1 } as never,
    ] }));
    if (marked) r.state.combatants.hero.marks.markedBy = 'kodan';
    r.start();
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 2), cell(mode === 'shift' ? 4 : 5, 2)), mode } as never);
    for (let i = 0; i < 6 && r.state.pendingDecisions.length; i++) {
      const d = r.state.pendingDecisions[0];
      r.tryDo({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: d.kind === 'opportunityAttack' ? 'decline' : 'default' } as never);
    }
    assert.ok(res.legality.legal, res.legality.reasons.join('; '));
    return evs(r.log, 'TriggerFired').filter(e => e.label === 'Redeploy').length;
  };

  it('Kodan\'s reaction answers his marked enemy shifting away — it never did (a reaction on the shift\'s interrupt window)', () => {
    assert.equal(run(true, 'shift'), 1);
  });
  it('and not an enemy he did not mark, nor a walk', () => {
    assert.equal(run(false, 'shift'), 0);
    assert.equal(run(true, 'walk'), 0);
  });
});
