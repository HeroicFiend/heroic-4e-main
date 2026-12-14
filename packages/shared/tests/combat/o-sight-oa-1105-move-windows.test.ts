/**
 * 0.8.351 (lane O-SIGHT-OA, items 1 and 2) — interrupts on the END of a move and on a teleport's ARRIVAL, and a seat's
 * own interrupt offered mid-walk with the walk paused on it.
 *
 * Owed since D-SIGHT (0.8.348, d-sight-1103 item 6): "Interrupts on the end of a move, and anything during a teleport,
 * still aren't automated, and a hero's own interrupt mid-walk is noted for you to use by hand."
 *
 * RULES
 *   RC p.268 (Immediate Interrupt): "An immediate interrupt lets you jump in when a certain trigger condition arises,
 *     acting before the trigger resolves." — the end-of-move pass answers before the move's record and its reactions.
 *   RC p.148 (Teleportation, wording from memory): the creature disappears from its square and appears in the
 *     destination; it does not pass through the squares between — the arrival is the teleport's one moment.
 *   Prod statblocks (fetched 2026-11-05):
 *     Fox Hengeyokai Wu Jen — Fortuitous Wind: "Trigger: An enemy ends its move adjacent to the hengeyokai. Effect
 *       (Immediate Reaction): The hengeyokai pushes the triggering enemy 1 square."
 *     Larva Assassin — Insect Mimicry: "(immediate reaction, when an enemy that begins its move adjacent to the larva
 *       assassin ends its move; encounter)".
 *     Portal Drake — Catch a Ride: "(immediate reaction, when a creature within 6 squares of the portal drake teleports".
 *     Svarhilda, Frost Giant Consort — Fiery Transport: "Trigger: An enemy that Svarhilda teleported arrives in its new
 *       space."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-sight-oa-1105-move-windows.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, monster, pc, pathTo, power, runner, type Runner } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import type { Command, Decision, TriggerDef } from '../../src/combat/types.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

const head = (owner: string, text: string) => parseTriggerText(text, undefined, owner);
const pin = (label: string, when: TriggerDef['when'], extra: Partial<TriggerDef> = {}): TriggerDef => ({
  when, who: 'enemy', actionCost: 'immediateInterrupt', label,
  then: { effects: [{ kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'triggering' }] }, ...extra,
} as TriggerDef);
const orc = (x: number, y: number, over: Record<string, unknown> = {}) => ({
  kind: 'monster', id: 'orc', name: 'orc', side: 'enemy', controller: 'brain', pos: { x, y, elev: 0 }, level: 1, role: 'soldier',
  groupRole: 'standard', size: 'medium', maxHp: 40, speed: 8, defenses: { ac: 15, fort: 13, ref: 12, will: 11 }, powers: [], initiativeBonus: 20, ...over,
}) as never;
const reactionFor = (r: Runner, id: string) => r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === id) as Extract<Decision, { kind: 'reaction' }> | undefined;
const fired = (log: Runner['log'], label: string) => evs(log, 'TriggerFired').filter(e => e.label === label).length;
const at = (r: Runner, id: string) => [r.at(id).pos.x, r.at(id).pos.y];
/** Answer every window as declined (a reaction, an opportunity attack) until none is left. */
function declineAll(r: Runner): number {
  let n = 0;
  for (let g = 0; g < 12 && r.state.pendingDecisions.length; g++) {
    const d = r.state.pendingDecisions[0];
    if (d.kind === 'opportunityAttack') r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id } as Command);
    else if (d.kind === 'reaction') { n += 1; r.do({ type: 'DeclineReaction', actorId: d.forId, decisionId: d.id } as Command); }
    else r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
  }
  return n;
}
/** A statblock with the given triggered powers, compiled the way a delve seats it (`compileMonster`). */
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
const triggered = (name: string, cost: 'interrupt' | 'reaction', triggerCondition: string) =>
  ({ name, actionType: 'triggered', triggerResponse: cost, triggerCondition, effect: 'The triggering creature is immobilized (save ends).' }) as const;
/** The hero (the walker, at `heroAt`) and a compiled statblock at `monAt`. */
function withStatblock(m: Monster, monAt: { x: number; y: number }, heroAt = { x: 2, y: 2 }, hero: Record<string, unknown> = {}): Runner {
  const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
    pc('hero', { pos: { ...heroAt, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 8, ...hero } as never),
    { ...monsterSetupFrom(m, { id: 'mon', pos: { x: monAt.x, y: monAt.y, elev: 0 }, alerted: true }), initiativeBonus: 1 } as never,
  ], options: { autoPlayerReactions: true } }));
  r.start();
  return r;
}

describe('O-SIGHT-OA 1 — the grammar reads the end of a move and a teleport', () => {
  it('"ends its move adjacent" is the END of the move (it had read as each step landing beside the owner)', () => {
    assert.deepEqual(head('Fox Hengeyokai Wu Jen', 'An enemy ends its move adjacent to the hengeyokai.'), { when: 'enemyEndsAdjacent', who: 'enemy' });
    assert.deepEqual(parseTriggerText('An enemy ends its move adjacent to you'), { when: 'enemyEndsAdjacent', who: 'enemy' });
    assert.deepEqual(head('Larva Assassin', 'when an enemy that begins its move adjacent to the larva assassin ends its move'),
      { when: 'moved', who: 'enemy', filter: { adjacent: true, willingOnly: true } });
    // Another creature named as the object is not the owner: refused, not read past.
    assert.equal(head('Fox Hengeyokai Wu Jen', 'An enemy ends its move adjacent to the larva assassin.'), null);
  });

  it('a teleport: anywhere in range, beside the owner, or one the owner made', () => {
    assert.deepEqual(head('Portal Drake', 'when a creature within 6 squares of the portal drake teleports'), { when: 'moved', who: 'any', filter: { range: 6, moveMode: ['teleport'] } });
    // 0.8.351 merge: O-ITEMS' head reader (readers/triggerHeads-1105.ts) takes this head first — the end-of-move judgement on a
    // teleport (`moved` + endAdjacent), proven by Anchoring Armor's engine test; the arrival event still serves "moves adjacent".
    assert.deepEqual(parseTriggerText('An enemy teleports to a square adjacent to you'), { when: 'moved', who: 'enemy', filter: { moveMode: ['teleport'], endAdjacent: true } });
    assert.deepEqual(head('Svarhilda, Frost Giant Consort', 'An enemy that Svarhilda teleported arrives in its new space.'), { when: 'moved', who: 'enemy', filter: { moveMode: ['teleport'], movedByMe: true } });
    // 0.8.351 (O-CONJ-C): "into or out of" is read — out of at the teleport's departure, into as it arrives (moveHeadFilters.ts).
    assert.deepEqual(head('Rust Monster Nightmare', 'when an enemy teleports into or out of a square adjacent to the rust monster nightmare'), { when: 'moved', who: 'enemy', filter: { moveMode: ['teleport'], teleportDeparture: 'adjacentFromOrTo' } });
  });
});

describe('O-SIGHT-OA 1 — an interrupt on the END of a move answers as the move ends (monsters and heroes alike)', () => {
  const wuJen = statblock('Wu Jen Warder', [triggered('Hold Fast', 'interrupt', 'An enemy ends its move adjacent to the warder.')]);

  it('compiles (an interrupt on the end of a move was not automated) and a walk that ENDS beside it is answered before the Moved record', () => {
    assert.equal(compileMonster(wuJen).powers.find(p => p.name === 'Hold Fast')?.trigger?.when, 'enemyEndsAdjacent');
    const r = withStatblock(wuJen, { x: 6, y: 3 });
    const res = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' } as Command);
    assert.equal(fired(res, 'Hold Fast'), 1);
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'immobilized'));
    const order = res.map(e => (e as unknown as { body: { type: string } }).body.type);
    assert.ok(order.indexOf('TriggerFired') < order.indexOf('Moved'), 'the interrupt answers before the move\'s record');
  });

  it('a walk that only PASSES beside it is not answered (read as "moves adjacent" it had been, mid-walk)', () => {
    const r = withStatblock(wuJen, { x: 6, y: 3 });
    const res = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(9, 2)), mode: 'walk' } as Command);
    assert.equal(fired(res, 'Hold Fast'), 0);
    assert.deepEqual(at(r, 'hero'), [9, 2]);
  });

  it('the reaction head ("Fortuitous Wind": an enemy ends its move adjacent) answers once, at the end, and not as the walk passes', () => {
    const fox = statblock('Fox Hengeyokai Wu Jen', [{ name: 'Fortuitous Wind', actionType: 'triggered', triggerResponse: 'reaction', triggerCondition: 'An enemy ends its move adjacent to the hengeyokai.', effect: 'The hengeyokai pushes the triggering enemy 1 square.' }]);
    const passing = withStatblock(fox, { x: 6, y: 3 });
    assert.equal(fired(passing.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(9, 2)), mode: 'walk' } as Command), 'Fortuitous Wind'), 0);
    const ending = withStatblock(fox, { x: 6, y: 3 });
    assert.equal(fired(ending.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' } as Command), 'Fortuitous Wind'), 1);
  });

  it('a move judged where it ENDED (`endNotAdjacent`) answers at the end pass, not before the first step', () => {
    const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
      orc(5, 3),
      pc('warden', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, triggers: [pin('Fall Back', 'moved', { filter: { endNotAdjacent: true } })] } as never),
    ], options: { autoPlayerReactions: true } }));
    r.start();
    const res = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(5, 3), cell(1, 3)), mode: 'walk' } as Command);
    assert.equal(fired(res, 'Fall Back'), 1);
    assert.deepEqual(at(r, 'orc'), [1, 3], 'answered at the end: the walk was not cut short');
  });

  it('a hero seat\'s "ends its move adjacent to you" interrupt opens a window; the move\'s record waits for the answer', () => {
    const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
      orc(2, 2),
      pc('warden', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [pin('Warden\'s Grasp', 'enemyEndsAdjacent')] } as never),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    const res = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' } as Command);
    const d = reactionFor(r, 'warden');
    assert.ok(d, 'the warden is asked');
    assert.equal(d!.moveMoment, 'end', 'the banner can say it is the end of the move');
    assert.equal(r.state.suspended?.kind, 'move', 'the move is parked on the window');
    assert.equal(evs(res, 'Moved').length, 0, 'no Moved record yet');
    const after = r.do({ type: 'Interrupt', actorId: 'warden', decisionId: d!.id, powerId: 'Warden\'s Grasp' } as Command);
    assert.equal(evs(after, 'Moved').length, 1, 'the move is recorded once answered');
    assert.equal(r.state.suspended, null);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'immobilized'));
  });
});

describe('O-SIGHT-OA 2 — a seat\'s interrupt on a walked step is offered; the walk parks and resumes', () => {
  const setup = (trigger: TriggerDef, wardenAt = { x: 7, y: 3 }) => {
    const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
      orc(3, 2),
      pc('warden', { pos: { ...wardenAt, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [trigger] } as never),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    return r;
  };

  it('"an enemy moves adjacent to you": the walk stops on the square beside the warden for the answer; taken, it ends there', () => {
    const r = setup(pin('Warden\'s Grasp', 'enemyMovesAdjacent'));
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(10, 2)), mode: 'walk' } as Command);
    const d = reactionFor(r, 'warden');
    assert.ok(d, 'the warden is asked mid-walk (0.8.348 only noted it)');
    const parkedAt = at(r, 'orc');
    assert.equal(Math.max(Math.abs(parkedAt[0] - 7), Math.abs(parkedAt[1] - 3)), 1, 'parked on the square beside the warden');
    r.do({ type: 'Interrupt', actorId: 'warden', decisionId: d!.id, powerId: 'Warden\'s Grasp' } as Command);
    assert.deepEqual(at(r, 'orc'), parkedAt, 'immobilized: the rest of the walk is lost');
    assert.equal(r.state.suspended, null);
  });

  it('declined, the walk goes on to the square it was drawn to, and the warden is not asked again for that step', () => {
    const r = setup(pin('Warden\'s Grasp', 'enemyMovesAdjacent'));
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(10, 2)), mode: 'walk' } as Command);
    assert.ok(reactionFor(r, 'warden'));
    // Each square that lands beside the warden is a moment of its own (asked again); the warden's opportunity attack on
    // the step out of one is its own window too. Decline them all: the walk reaches its last square.
    const asked = declineAll(r);
    assert.deepEqual(at(r, 'orc'), [10, 2]);
    assert.equal(r.state.suspended, null);
    const opened = evs(r.log, 'DecisionOpened').map(e => e.decision).filter(d => d.kind === 'reaction');
    assert.equal(opened.length, asked, 'one window per landing beside the warden, none repeated for the same step');
    assert.equal(new Set(evs(r.log, 'MoveStep').map(e => `${e.to.x},${e.to.y}`)).size, evs(r.log, 'MoveStep').length, 'no square walked twice');
  });

  it('"an enemy leaves a square adjacent to you": asked before the step out, the decline lets the step go', () => {
    const r = setup(pin('Hold the Line', 'enemyLeavesAdjacent'), { x: 3, y: 3 });
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(8, 2)), mode: 'walk' } as Command);
    // The opportunity attack window (the warden is a seat) comes first: decline it.
    const oa = r.state.pendingDecisions.find(x => x.kind === 'opportunityAttack');
    if (oa) r.do({ type: 'DeclineOA', actorId: 'warden', decisionId: oa.id } as Command);
    const d = reactionFor(r, 'warden');
    assert.ok(d, 'the leave interrupt is asked');
    assert.deepEqual(at(r, 'orc'), [3, 2], 'before the step out');
    r.do({ type: 'DeclineReaction', actorId: 'warden', decisionId: d!.id } as Command);
    // 0.8.353 (T-LOE2, plan decision 10 — superseded: "leaving (4,2), still beside the warden, is a new moment" and asked
    // again): a seat that lets a move's interrupt window go is not asked again during that move (walkSeatAsks.ts).
    declineAll(r);
    assert.deepEqual(at(r, 'orc'), [8, 2]);
    const leaves = evs(r.log, 'DecisionOpened').map(e => e.decision).filter(x => x.kind === 'reaction' && x.trigger === 'enemyLeavesAdjacent');
    assert.equal(leaves.length, 1, 'asked once in this move — the "no" holds');
  });

  it('"an enemy within 5 squares moves" (before the first step): taken, the orc never leaves its square', () => {
    const r = setup(pin('Glare', 'moved', { filter: { range: 5 } }), { x: 6, y: 3 });
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(1, 5)), mode: 'walk' } as Command);
    const d = reactionFor(r, 'warden');
    assert.ok(d);
    r.do({ type: 'Interrupt', actorId: 'warden', decisionId: d!.id, powerId: 'Glare' } as Command);
    assert.deepEqual(at(r, 'orc'), [3, 2]);
  });

  it('a lapsed window (the host default) resumes the walk too', () => {
    const r = setup(pin('Warden\'s Grasp', 'enemyMovesAdjacent'));
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(10, 2)), mode: 'walk' } as Command);
    let guard = 0;
    while (r.state.pendingDecisions.length && guard++ < 12) {
      const d = r.state.pendingDecisions[0];
      // The opportunity attack's default is to take it — declined here so the orc keeps walking; the reactions lapse.
      if (d.kind === 'opportunityAttack') r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id } as Command);
      else r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
    }
    assert.deepEqual(at(r, 'orc'), [10, 2]);
    assert.equal(r.state.suspended, null);
  });
});

describe('O-SIGHT-OA 1 — a teleport\'s arrival answers interrupts and reactions', () => {
  const snarer = statblock('Snarer', [triggered('Snare', 'interrupt', 'An enemy teleports to a square adjacent to the snarer.')]);
  it('a monster\'s "an enemy teleports to a square adjacent to it" interrupt answers the hero\'s teleport (Move command)', () => {
    assert.deepEqual(compileMonster(snarer).powers.find(p => p.name === 'Snare')?.trigger?.filter, { moveMode: ['teleport'] });
    const r = withStatblock(snarer, { x: 6, y: 2 });
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(5, 2)], mode: 'teleport' } as Command);
    assert.equal(fired(res, 'Snare'), 1);
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'immobilized'));
  });

  it('a WALK beside the monster does not answer the teleport head', () => {
    const r = withStatblock(snarer, { x: 6, y: 2 });
    const res = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' } as Command);
    assert.equal(fired(res, 'Snare'), 0);
  });

  it('an Effect line\'s teleport answers it too (an interrupt, then "whenever you teleport" and the reactions)', () => {
    const step = power({ id: 'pw-step', name: 'Fey Step', action: 'move', usage: { kind: 'encounter' }, area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      effect: [{ kind: 'teleport', squares: 5, who: 'self', destination: 'adjacentToTarget' }] } as never);
    const r = withStatblock(statblock('Warder', [triggered('Snare', 'interrupt', 'An enemy ends its move adjacent to the warder.')]), { x: 6, y: 2 }, { x: 2, y: 2 }, { powers: [step, mba(6)] });
    const res = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-step', targetIds: ['mon'] } as Command);
    const h = r.at('hero');
    assert.notDeepEqual([h.pos.x, h.pos.y], [2, 2], 'the hero teleported');
    assert.equal(Math.max(Math.abs(h.pos.x - 6), Math.abs(h.pos.y - 2)), 1, 'beside the warder');
    assert.equal(fired(res, 'Snare'), 1);
  });

  it('a hero seat\'s interrupt on an enemy\'s teleport arrival opens a window and parks the Move command', () => {
    const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
      orc(2, 2, { speeds: { teleport: 6 } }),
      pc('warden', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [pin('Warden\'s Grasp', 'enemyMovesAdjacent', { filter: { moveMode: ['teleport'] } })] } as never),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    const res = r.do({ type: 'Move', actorId: 'orc', path: [cell(5, 3)], mode: 'teleport' } as Command);
    const d = reactionFor(r, 'warden');
    assert.ok(d);
    assert.equal(d!.moveMoment, 'arrival');
    assert.equal(evs(res, 'Moved').length, 0);
    const after = r.do({ type: 'DeclineReaction', actorId: 'warden', decisionId: d!.id } as Command);
    assert.equal(evs(after, 'Moved').length, 1);
    assert.equal(r.state.suspended, null);
  });

  it('a "creature within 6 squares teleports" reaction (Portal Drake) answers a teleport, not a walk', () => {
    const drake = (r: Runner) => fired(r.log, 'Catch a Ride');
    const portal = statblock('Portal Drake', [{ name: 'Catch a Ride', actionType: 'triggered', triggerResponse: 'reaction', triggerCondition: 'when a creature within 6 squares of the portal drake teleports', effect: 'The triggering creature is immobilized (save ends).' }]);
    const mk = () => withStatblock(portal, { x: 6, y: 5 });
    const a = mk();
    a.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(4, 2)), mode: 'walk' } as Command);
    assert.equal(drake(a), 0);
    const b = mk();
    b.do({ type: 'Move', actorId: 'hero', path: [cell(4, 2)], mode: 'teleport' } as Command);
    assert.equal(drake(b), 1);
  });
});

describe('O-SIGHT-OA 2 — a power\'s walk (the 0.8.341 route) pauses for the WALKER\'s own interrupt against an opportunity attack', () => {
  // RC p.268: no immediate action on your own turn — so the walker's interrupt is a walk made on ANOTHER creature's turn:
  // the warlord's power moves the hero, the route past the orc is drawn, the orc's opportunity attack comes.
  const field = () => {
    const rally = power({ id: 'pw-rally', name: 'Rallying Step', action: 'standard', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'ally' },
      effect: [{ kind: 'move', squares: 5, who: 'target' }, { kind: 'heal', amount: 0, tempHp: 4, who: 'target' }] } as never);
    const r = runner(encounter({
      options: { mode: 'table' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false },
      battlefield: arena(12, 10),
      combatants: [
        pc('lord', { pos: { x: 1, y: 8, elev: 0 }, initiativeBonus: 40, controller: 'player:b', powers: [rally, mba(8)], maxHp: 200 } as never),
        pc('hero', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 30, controller: 'player:a', powers: [mba(8)], maxHp: 200,
          triggers: [{ when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Shield Ward', then: { effects: [{ kind: 'damage', damage: { flat: 3, type: [] }, who: 'triggering' }] } }] } as never),
        monster('orc', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 5 }),
      ],
    }));
    r.start();
    r.state.combatants.orc.status.alerted = true;
    const opened = r.do({ type: 'UsePower', actorId: 'lord', powerId: 'pw-rally', targetIds: ['hero'] } as Command);
    const d = evs(opened, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'moveDestination')!;
    assert.ok(d, `the move asks where (opened: ${evs(opened, 'DecisionOpened').map(e => e.decision.kind).join(',')})`);
    const route = [cell(3, 4), cell(4, 4), cell(5, 4), cell(6, 4), cell(7, 4)];
    r.do({ type: 'ChooseMoveDestination', actorId: d.forId, decisionId: d.id, path: route } as Command);
    return r;
  };

  it('the orc\'s opportunity attack waits for the hero\'s window; the walk and the power go on after the answer', () => {
    const r = field();
    const w = reactionFor(r, 'hero');
    assert.ok(w, `the hero is asked against the orc's opportunity attack (pending: ${r.state.pendingDecisions.map(x => x.kind).join(',')})`);
    assert.equal(w!.trigger, 'attacked');
    assert.ok(at(r, 'hero')[0] < 7, 'the walk is paused, not finished');
    r.do({ type: 'Interrupt', actorId: 'hero', decisionId: w!.id, powerId: 'Shield Ward' } as Command);
    assert.deepEqual(at(r, 'hero'), [7, 4], 'the walk went on to the end of its route');
    assert.equal(r.state.suspended, null, 'the power finished');
    assert.ok(r.at('hero').tempHp >= 4, 'the line after the walk ran');
    assert.ok(r.at('orc').hp < r.at('orc').maxHp, 'the ward answered the opportunity attack');
  });

  it('declined, the same: the attack is rolled, the walk and the power go on', () => {
    const r = field();
    const w = reactionFor(r, 'hero')!;
    assert.ok(w);
    r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: w.id } as Command);
    declineAll(r);
    assert.deepEqual(at(r, 'hero'), [7, 4]);
    assert.equal(r.state.suspended, null);
    assert.equal(evs(r.log, 'OATaken').length, 1);
  });
});
